"""Billing service entrypoint."""
from __future__ import annotations

import asyncio
import signal

import structlog
import uvicorn

from .aggregator import Aggregator
from .server import create_app
from .settings import load

log = structlog.get_logger()


async def _amain() -> None:
    settings = load()
    log.info("starting billing service", port=settings.port)

    aggregator = Aggregator(settings)
    await aggregator.start()
    agg_task = asyncio.create_task(aggregator.run_forever())

    app = create_app(settings, aggregator)
    config = uvicorn.Config(app, host="0.0.0.0", port=settings.port, log_config=None)  # noqa: S104
    server = uvicorn.Server(config)

    stop_event = asyncio.Event()
    loop = asyncio.get_event_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop_event.set)

    serve_task = asyncio.create_task(server.serve())
    await stop_event.wait()
    log.info("shutdown requested")
    server.should_exit = True
    await aggregator.stop()
    agg_task.cancel()
    await serve_task


def cli() -> None:
    asyncio.run(_amain())


if __name__ == "__main__":
    cli()
