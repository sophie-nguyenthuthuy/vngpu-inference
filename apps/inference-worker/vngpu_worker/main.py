"""Worker entrypoint.

Run with:
    python -m vngpu_worker.main
or (CPU stub for dev):
    WORKER_MODEL=stub python -m vngpu_worker.main
"""
from __future__ import annotations

import argparse
import asyncio
import signal

import structlog
import uvicorn

from .engine import make_engine
from .server import create_app, drain, register_loop
from .settings import load

log = structlog.get_logger()


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser()
    p.add_argument("--model", default=None, help="Override WORKER_MODEL")
    p.add_argument("--gpu-memory-utilization", type=float, default=None)
    p.add_argument("--port", type=int, default=None)
    return p.parse_args()


async def _amain() -> None:
    args = _parse_args()
    settings = load()
    if args.model is not None:
        settings.model = args.model
    if args.gpu_memory_utilization is not None:
        settings.gpu_memory_utilization = args.gpu_memory_utilization
    if args.port is not None:
        settings.port = args.port

    log.info("starting worker", id=settings.id, model=settings.model, region=settings.region)
    engine = make_engine(
        settings.model,
        gpu_memory_utilization=settings.gpu_memory_utilization,
        max_batch=settings.max_batch,
        tensor_parallel_size=settings.tensor_parallel_size,
    )
    app = create_app(settings, engine)

    config = uvicorn.Config(
        app,
        host="0.0.0.0",  # noqa: S104 - intended; runs inside the cluster network
        port=settings.port,
        log_config=None,
        # 0 = no time limit; we rely on the gateway's bodyTimeout.
        timeout_keep_alive=120,
    )
    server = uvicorn.Server(config)

    register_task = asyncio.create_task(register_loop(settings))

    loop = asyncio.get_event_loop()
    stop_event = asyncio.Event()

    def _stop() -> None:
        log.info("shutdown signal received")
        stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, _stop)

    serve_task = asyncio.create_task(server.serve())

    await stop_event.wait()
    # 1. Tell the gateway to take us out of rotation.
    await drain(settings)
    # 2. Stop registering / heartbeating.
    register_task.cancel()
    # 3. Stop serving new requests; uvicorn finishes in-flight ones.
    server.should_exit = True
    await serve_task
    await engine.aclose()
    log.info("worker stopped")


def cli() -> None:
    asyncio.run(_amain())


if __name__ == "__main__":
    cli()
