"""Usage event aggregator.

Consumes ``vngpu.usage.v1`` from Kafka and decrements the tenant's credit
balance in Postgres. We process in small batches with at-least-once semantics:

  - The gateway already wrote the event to Postgres synchronously (its source
    of truth). Kafka is the durable stream for *us*.
  - We commit Kafka offsets only after the Postgres update succeeds, so a
    crash mid-batch causes a replay rather than a missed charge.
  - The tenant balance update is idempotent against a single event id —
    we track processed event ids in ``billing_processed_events``. A duplicate
    delivery is a no-op.

The math:

  ``UPDATE tenants SET credit_balance_vnd = credit_balance_vnd - $cost WHERE id = $tenant_id``

This is a hot row per tenant. If we ever see contention we'll move to a
ledger model (one INSERT per debit, periodic compaction).
"""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Any

import asyncpg
import structlog
from aiokafka import AIOKafkaConsumer
from prometheus_client import Counter
from tenacity import (
    AsyncRetrying,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from .settings import Settings

log = structlog.get_logger()

EVENTS_PROCESSED = Counter(
    "vngpu_billing_events_processed_total",
    "Usage events successfully applied.",
    ["model", "region"],
)
EVENTS_DUPLICATE = Counter(
    "vngpu_billing_events_duplicate_total",
    "Usage events ignored as duplicates.",
)
EVENTS_FAILED = Counter(
    "vngpu_billing_events_failed_total",
    "Usage events that failed to apply after retries.",
)


@dataclass(slots=True)
class UsageEvent:
    id: str
    tenant_id: str
    api_key_id: str
    worker_id: str
    region: str
    model: str
    priority: str
    input_tokens: int
    output_tokens: int
    audio_minutes_x1000: int
    cost_vnd: int
    ttft_ms: int | None
    total_ms: int
    status_code: int
    error_code: str | None
    created_at: str

    @classmethod
    def from_kafka(cls, raw: bytes) -> "UsageEvent":
        d = json.loads(raw)
        return cls(
            id=d["id"],
            tenant_id=d["tenantId"],
            api_key_id=d["apiKeyId"],
            worker_id=d["workerId"],
            region=d["region"],
            model=d["model"],
            priority=d["priority"],
            input_tokens=int(d["inputTokens"]),
            output_tokens=int(d["outputTokens"]),
            audio_minutes_x1000=int(d.get("audioMinutesX1000", 0)),
            cost_vnd=int(d["costVnd"]),
            ttft_ms=d.get("ttftMs"),
            total_ms=int(d["totalMs"]),
            status_code=int(d["statusCode"]),
            error_code=d.get("errorCode"),
            created_at=d["createdAt"],
        )


class Aggregator:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._pool: asyncpg.Pool | None = None
        self._consumer: AIOKafkaConsumer | None = None
        self._stopped = asyncio.Event()

    async def start(self) -> None:
        self._pool = await asyncpg.create_pool(
            dsn=self._settings.database_url,
            min_size=2,
            max_size=10,
        )
        await self._ensure_table()
        self._consumer = AIOKafkaConsumer(
            self._settings.kafka_usage_topic,
            bootstrap_servers=self._settings.kafka_brokers,
            group_id=self._settings.kafka_group_id,
            enable_auto_commit=False,  # we commit only after DB write
            auto_offset_reset="earliest",
            value_deserializer=lambda v: v,  # keep bytes; parse later
            max_poll_records=200,
            isolation_level="read_committed",
        )
        await self._consumer.start()
        log.info("aggregator started")

    async def stop(self) -> None:
        self._stopped.set()
        if self._consumer:
            await self._consumer.stop()
        if self._pool:
            await self._pool.close()

    async def run_forever(self) -> None:
        assert self._consumer is not None
        while not self._stopped.is_set():
            batch = await self._consumer.getmany(timeout_ms=1_000, max_records=200)
            if not batch:
                continue
            events: list[UsageEvent] = []
            for tp_records in batch.values():
                for rec in tp_records:
                    try:
                        events.append(UsageEvent.from_kafka(rec.value))
                    except (KeyError, json.JSONDecodeError) as e:
                        log.warning("malformed usage event", error=str(e))
                        EVENTS_FAILED.inc()
            if events:
                async for attempt in AsyncRetrying(
                    stop=stop_after_attempt(5),
                    wait=wait_exponential(multiplier=0.1, max=2.0),
                    retry=retry_if_exception_type(
                        (asyncpg.PostgresConnectionError, asyncpg.exceptions.DeadlockDetectedError)
                    ),
                    reraise=True,
                ):
                    with attempt:
                        await self._apply(events)
            await self._consumer.commit()

    async def _ensure_table(self) -> None:
        assert self._pool is not None
        async with self._pool.acquire() as conn:
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS billing_processed_events (
                  event_id text PRIMARY KEY,
                  applied_at timestamptz NOT NULL DEFAULT now()
                );
                CREATE INDEX IF NOT EXISTS billing_processed_events_applied_idx
                  ON billing_processed_events (applied_at);
                """
            )

    async def _apply(self, events: list[UsageEvent]) -> None:
        assert self._pool is not None
        async with self._pool.acquire() as conn, conn.transaction():
            for ev in events:
                inserted = await conn.fetchrow(
                    """
                    INSERT INTO billing_processed_events (event_id) VALUES ($1)
                    ON CONFLICT (event_id) DO NOTHING
                    RETURNING event_id
                    """,
                    ev.id,
                )
                if inserted is None:
                    EVENTS_DUPLICATE.inc()
                    continue
                if ev.cost_vnd > 0 and ev.status_code < 400:
                    await conn.execute(
                        """
                        UPDATE tenants
                           SET credit_balance_vnd = credit_balance_vnd - $1,
                               updated_at = now()
                         WHERE id = $2
                        """,
                        ev.cost_vnd,
                        ev.tenant_id,
                    )
                EVENTS_PROCESSED.labels(model=ev.model, region=ev.region).inc()
