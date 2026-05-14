"""Monthly invoice generation.

Run on the 1st of each month at 02:00 ICT, with idempotency: if an invoice
for (tenant, period) already exists it is not reissued. The cron lives in
``infra/k8s/base/billing-cronjob.yaml``.

VAT (10%) is applied to the subtotal. Vietnamese e-invoice integration
(VNPT-Invoice, Misa, etc.) is out of scope for the MVP — we emit a PDF and
the operator uploads to the e-invoice provider manually.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import asyncpg
import structlog

from .settings import Settings

log = structlog.get_logger()


@dataclass(slots=True)
class LineItem:
    model: str
    input_tokens: int
    output_tokens: int
    request_count: int
    subtotal_vnd: int


@dataclass(slots=True)
class Invoice:
    number: str
    tenant_id: str
    period_start: datetime
    period_end: datetime
    line_items: list[LineItem]
    subtotal_vnd: int
    vat_vnd: int
    total_vnd: int


async def issue_for_period(
    pool: asyncpg.Pool, settings: Settings, period_start: datetime, period_end: datetime
) -> list[Invoice]:
    """Generate invoices for all active tenants for [period_start, period_end)."""
    issued: list[Invoice] = []
    async with pool.acquire() as conn:
        tenants = await conn.fetch(
            "SELECT id FROM tenants WHERE status IN ('active', 'suspended')"
        )
        for row in tenants:
            tenant_id: str = row["id"]
            try:
                inv = await _issue_one(conn, settings, tenant_id, period_start, period_end)
                if inv is not None:
                    issued.append(inv)
            except Exception:  # noqa: BLE001
                log.exception("invoice generation failed", tenant_id=tenant_id)
    return issued


async def _issue_one(
    conn: asyncpg.Connection,
    settings: Settings,
    tenant_id: str,
    period_start: datetime,
    period_end: datetime,
) -> Invoice | None:
    # Idempotency: skip if an invoice already exists for the period.
    existing = await conn.fetchval(
        """
        SELECT 1 FROM invoices
         WHERE tenant_id = $1 AND period_start = $2 AND period_end = $3
        """,
        tenant_id,
        period_start,
        period_end,
    )
    if existing is not None:
        return None

    rows = await conn.fetch(
        """
        SELECT model,
               sum(input_tokens)::bigint  AS input_tokens,
               sum(output_tokens)::bigint AS output_tokens,
               count(*)::bigint           AS request_count,
               sum(cost_vnd)::bigint      AS subtotal_vnd
          FROM usage_events
         WHERE tenant_id = $1
           AND created_at >= $2
           AND created_at <  $3
           AND status_code < 400
         GROUP BY model
         ORDER BY model
        """,
        tenant_id,
        period_start,
        period_end,
    )
    if not rows:
        return None

    line_items = [
        LineItem(
            model=r["model"],
            input_tokens=int(r["input_tokens"]),
            output_tokens=int(r["output_tokens"]),
            request_count=int(r["request_count"]),
            subtotal_vnd=int(r["subtotal_vnd"]),
        )
        for r in rows
    ]
    subtotal = sum(li.subtotal_vnd for li in line_items)
    # Decimal so 10% of an odd subtotal rounds the same way every time.
    vat = int((Decimal(subtotal) * Decimal(str(settings.vat_rate))).quantize(Decimal("1")))
    total = subtotal + vat

    number = await _next_invoice_number(conn, settings, period_start)

    await conn.execute(
        """
        INSERT INTO invoices (
            id, tenant_id, number, period_start, period_end,
            subtotal_vnd, vat_vnd, total_vnd, status, line_items, issued_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, now())
        """,
        f"inv_{number.replace('-', '_')}",
        tenant_id,
        number,
        period_start,
        period_end,
        subtotal,
        vat,
        total,
        # JSONB
        [li.__dict__ for li in line_items],
    )
    log.info(
        "invoice issued",
        tenant_id=tenant_id,
        number=number,
        total_vnd=total,
    )
    return Invoice(
        number=number,
        tenant_id=tenant_id,
        period_start=period_start,
        period_end=period_end,
        line_items=line_items,
        subtotal_vnd=subtotal,
        vat_vnd=vat,
        total_vnd=total,
    )


async def _next_invoice_number(
    conn: asyncpg.Connection, settings: Settings, period_start: datetime
) -> str:
    """VNGPU-YYYY-MM-NNNNNN, monotonic per month."""
    prefix = f"{settings.invoice_prefix}-{period_start:%Y-%m}-"
    last = await conn.fetchval(
        """
        SELECT number FROM invoices
         WHERE number LIKE $1
         ORDER BY number DESC
         LIMIT 1
        """,
        prefix + "%",
    )
    next_n = 1 if last is None else int(last.rsplit("-", 1)[1]) + 1
    return f"{prefix}{next_n:06d}"


def previous_month_bounds(now: datetime | None = None) -> tuple[datetime, datetime]:
    """Inclusive start, exclusive end, in UTC. Caller decides on ICT translation."""
    now = now or datetime.now(UTC)
    first_of_this = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    last_of_prev = first_of_this - timedelta(seconds=1)
    first_of_prev = last_of_prev.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return first_of_prev, first_of_this
