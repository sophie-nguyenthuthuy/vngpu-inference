"""Stub engine tests — verify TTFT, token accounting, and finish_reason."""
from __future__ import annotations

import time

import pytest

from vngpu_worker.engine import GenerationRequest, StubEngine


async def _collect(engine: StubEngine, req: GenerationRequest) -> list:
    return [d async for d in engine.generate(req)]


async def test_stub_emits_first_chunk_quickly() -> None:
    engine = StubEngine()
    req = GenerationRequest(
        request_id="t",
        model="stub",
        messages=[{"role": "user", "content": "xin chao"}],
        max_tokens=256,
    )
    started = time.perf_counter()
    first_text = ""
    async for delta in engine.generate(req):
        if delta.text:
            first_text = delta.text
            break
    elapsed = time.perf_counter() - started
    assert first_text != ""
    # Stub simulates 50ms TTFT; allow generous slack for slow CI.
    assert elapsed < 0.5


async def test_stub_reports_finish_reason_and_tokens() -> None:
    engine = StubEngine()
    req = GenerationRequest(
        request_id="t",
        model="stub",
        messages=[{"role": "user", "content": "abc def"}],
        max_tokens=256,
    )
    chunks = await _collect(engine, req)
    # Last chunk has finish_reason set.
    assert chunks[-1].finish_reason in ("stop", "length")
    assert chunks[-1].completion_tokens is not None
    assert chunks[-1].completion_tokens > 0
    # Prompt tokens reflect the input.
    assert chunks[-1].prompt_tokens == 2  # "abc def"


async def test_stub_respects_max_tokens() -> None:
    engine = StubEngine()
    req = GenerationRequest(
        request_id="t",
        model="stub",
        messages=[{"role": "user", "content": "hi"}],
        max_tokens=3,
    )
    chunks = await _collect(engine, req)
    assert chunks[-1].finish_reason == "length"


@pytest.mark.parametrize("max_tokens", [1, 5, 50])
async def test_stub_finishes(max_tokens: int) -> None:
    engine = StubEngine()
    req = GenerationRequest(
        request_id="t",
        model="stub",
        messages=[{"role": "user", "content": "hi"}],
        max_tokens=max_tokens,
    )
    chunks = await _collect(engine, req)
    assert chunks[-1].finish_reason is not None
