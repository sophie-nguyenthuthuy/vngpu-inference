"""Billing HTTP API.

  GET  /healthz                       liveness
  GET  /metrics                       prometheus
  POST /admin/invoices/run            issue invoices for previous month (cron target)
  GET  /tenants/{id}/balance          current credit balance
  POST /tenants/{id}/credits          top up (operator/admin only)
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated

import asyncpg
from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from .aggregator import Aggregator
from .invoices import issue_for_period, previous_month_bounds
from .settings import Settings


def create_app(settings: Settings, aggregator: Aggregator) -> FastAPI:
    app = FastAPI(title="vngpu-billing", version="0.1.0")
    app.state.settings = settings
    app.state.aggregator = aggregator

    async def get_pool() -> asyncpg.Pool:
        # We reuse the aggregator's pool. The billing API is low-QPS so it
        # doesn't need its own connection limits.
        assert aggregator._pool is not None
        return aggregator._pool

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/metrics")
    async def metrics() -> StreamingResponse:
        return StreamingResponse(iter([generate_latest()]), media_type=CONTENT_TYPE_LATEST)

    @app.get("/tenants/{tenant_id}/balance")
    async def balance(tenant_id: str) -> dict[str, int | str]:
        pool = await get_pool()
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT credit_balance_vnd, monthly_limit_vnd, status
                  FROM tenants
                 WHERE id = $1 AND deleted_at IS NULL
                """,
                tenant_id,
            )
        if row is None:
            raise HTTPException(404, "tenant not found")
        return {
            "tenant_id": tenant_id,
            "credit_balance_vnd": int(row["credit_balance_vnd"]),
            "monthly_limit_vnd": int(row["monthly_limit_vnd"]),
            "status": row["status"],
        }

    @app.post("/tenants/{tenant_id}/credits")
    async def add_credits(
        tenant_id: str,
        amount_vnd: int = Body(..., embed=True, ge=1),
        memo: str = Body("", embed=True),
        request: Request | None = None,
    ) -> dict[str, int]:
        _require_admin(request)
        pool = await get_pool()
        async with pool.acquire() as conn, conn.transaction():
            updated = await conn.fetchrow(
                """
                UPDATE tenants
                   SET credit_balance_vnd = credit_balance_vnd + $1,
                       updated_at = now()
                 WHERE id = $2
             RETURNING credit_balance_vnd
                """,
                amount_vnd,
                tenant_id,
            )
            if updated is None:
                raise HTTPException(404, "tenant not found")
            # Audit
            await conn.execute(
                """
                INSERT INTO audit_log (id, tenant_id, action, target, metadata)
                VALUES (
                  'aud_' || encode(gen_random_bytes(8), 'hex'),
                  $1, 'credits.add', $1, jsonb_build_object('amount_vnd', $2::bigint, 'memo', $3)
                )
                """,
                tenant_id,
                amount_vnd,
                memo,
            )
        return {"credit_balance_vnd": int(updated["credit_balance_vnd"])}

    @app.post("/admin/invoices/run")
    async def run_invoices(
        period_start: Annotated[datetime | None, Body()] = None,
        period_end: Annotated[datetime | None, Body()] = None,
        request: Request | None = None,
    ) -> dict[str, int]:
        _require_admin(request)
        pool = await get_pool()
        if period_start is None or period_end is None:
            period_start, period_end = previous_month_bounds()
        issued = await issue_for_period(pool, settings, period_start, period_end)
        return {"issued": len(issued)}

    return app


def _require_admin(request: Request | None) -> None:
    if request is None:
        return
    # In production, mTLS to billing is restricted by NetworkPolicy and the
    # caller must present a SPIFFE identity with the `admin` SAN. Here we
    # accept a shared header set by the dashboard reverse proxy.
    if request.headers.get("x-vngpu-admin") != "yes":
        raise HTTPException(403, "admin only")
