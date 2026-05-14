"""Inference engine abstraction.

Two implementations:
  * ``StubEngine`` — returns deterministic Vietnamese tokens with realistic
    inter-token timing. Used for local dev, CI, and integration tests where
    a real GPU isn't available.
  * ``VLLMEngine`` — wraps ``vllm.AsyncLLMEngine`` and adapts it to the same
    interface. Loaded lazily so we don't import torch / vllm in stub mode.

The interface is intentionally tiny: ``generate(request) -> AsyncIterator``
emitting ``DeltaChunk`` objects. The route layer composes these into OpenAI
SSE frames.
"""
from __future__ import annotations

import asyncio
import json
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Protocol


@dataclass(slots=True)
class GenerationRequest:
    request_id: str
    model: str
    messages: list[dict[str, Any]]
    max_tokens: int = 256
    temperature: float = 0.7
    top_p: float = 0.9
    stop: list[str] | None = None
    stream: bool = True


@dataclass(slots=True)
class DeltaChunk:
    """Single token (or token group) emitted by the engine."""

    text: str
    finish_reason: str | None = None  # set on the final chunk
    prompt_tokens: int | None = None  # set on the final chunk
    completion_tokens: int | None = None  # set on the final chunk


class Engine(Protocol):
    # NB: not `async def`. An ``async def`` that yields is an async generator
    # and its return type is ``AsyncIterator[X]``, NOT
    # ``Coroutine[..., AsyncIterator[X]]``. The Protocol must match that.
    def generate(self, req: GenerationRequest) -> AsyncIterator[DeltaChunk]: ...

    async def aclose(self) -> None: ...


# ─── Stub engine ──────────────────────────────────────────────────────────
class StubEngine:
    """Deterministic, GPU-free engine for local dev.

    Emits a fixed Vietnamese reply, tokenised by word, with ~20ms between
    tokens — close enough to a real ~50 tok/s decode that integration tests
    exercise streaming code paths properly.
    """

    _CANNED = (
        "Chào bạn! Tôi là trợ lý ảo chạy trên hạ tầng GPU đặt tại Việt Nam, "
        "nên độ trễ rất thấp. Hôm nay bạn cần giúp gì?"
    )

    async def generate(self, req: GenerationRequest) -> AsyncIterator[DeltaChunk]:
        tokens = self._CANNED.split(" ")
        prompt_tokens = sum(len(m.get("content", "").split()) for m in req.messages)
        completion_tokens = 0
        # Emulate ~50 ms TTFT
        await asyncio.sleep(0.05)
        for i, tok in enumerate(tokens):
            if i >= req.max_tokens:
                yield DeltaChunk(
                    text="",
                    finish_reason="length",
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                )
                return
            completion_tokens += 1
            suffix = "" if i == len(tokens) - 1 else " "
            yield DeltaChunk(text=tok + suffix)
            await asyncio.sleep(0.02)
        yield DeltaChunk(
            text="",
            finish_reason="stop",
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
        )

    async def aclose(self) -> None:  # pragma: no cover
        return None


# ─── vLLM engine (lazy) ───────────────────────────────────────────────────
class VLLMEngine:
    """Wraps vllm.AsyncLLMEngine.

    We import vllm only when this class is instantiated, so the stub path
    has no torch dep. The vLLM API has changed shape several times; this
    wrapper isolates that churn.
    """

    def __init__(
        self,
        model: str,
        gpu_memory_utilization: float,
        max_batch: int,
        tensor_parallel_size: int,
    ) -> None:
        # Local imports so stub mode doesn't drag in 6 GB of CUDA deps.
        from vllm import (  # type: ignore[import-not-found]
            AsyncEngineArgs,
            AsyncLLMEngine,
        )

        args = AsyncEngineArgs(
            model=model,
            gpu_memory_utilization=gpu_memory_utilization,
            max_num_seqs=max_batch,
            tensor_parallel_size=tensor_parallel_size,
            # Vietnamese fine-tunes often share tokenizers with the base model;
            # keep this conservative.
            trust_remote_code=False,
        )
        self._engine = AsyncLLMEngine.from_engine_args(args)
        # ``_engine`` is typed Any here because vllm is missing; access is fine.
        self._tokenizer = self._engine.engine.tokenizer

    async def generate(self, req: GenerationRequest) -> AsyncIterator[DeltaChunk]:
        from vllm import SamplingParams

        prompt = self._format_chat(req.messages)
        sampling = SamplingParams(
            max_tokens=req.max_tokens,
            temperature=req.temperature,
            top_p=req.top_p,
            stop=req.stop or None,
        )
        prev_text = ""
        prompt_tokens = 0
        completion_tokens = 0
        async for output in self._engine.generate(prompt, sampling, request_id=req.request_id):
            # vllm yields cumulative output; we emit deltas.
            out0 = output.outputs[0]
            new_text = out0.text[len(prev_text):]
            prev_text = out0.text
            prompt_tokens = len(output.prompt_token_ids)
            completion_tokens = len(out0.token_ids)
            if new_text:
                yield DeltaChunk(text=new_text)
            if out0.finish_reason:
                yield DeltaChunk(
                    text="",
                    finish_reason=out0.finish_reason,
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                )
                return

    async def aclose(self) -> None:
        # vllm doesn't expose a clean async shutdown; rely on process exit.
        return None

    def _format_chat(self, messages: list[dict[str, Any]]) -> str:
        """Apply the tokenizer's chat template if present, else minimal format."""
        try:
            return self._tokenizer.apply_chat_template(  # type: ignore[no-any-return]
                messages,
                tokenize=False,
                add_generation_prompt=True,
            )
        except (AttributeError, ValueError):
            # Fallback minimal template — fine for raw base models.
            parts = [f"{m['role']}: {m['content']}" for m in messages]
            parts.append("assistant:")
            return "\n".join(parts)


# ─── Factory ──────────────────────────────────────────────────────────────
def make_engine(
    model: str,
    *,
    gpu_memory_utilization: float = 0.9,
    max_batch: int = 32,
    tensor_parallel_size: int = 1,
) -> Engine:
    if model == "stub":
        return StubEngine()
    return VLLMEngine(
        model=model,
        gpu_memory_utilization=gpu_memory_utilization,
        max_batch=max_batch,
        tensor_parallel_size=tensor_parallel_size,
    )


# ─── OpenAI SSE framing ───────────────────────────────────────────────────
def sse_frame(payload: dict[str, Any]) -> bytes:
    return f"data: {json.dumps(payload, separators=(',', ':'))}\n\n".encode()


def sse_done() -> bytes:
    return b"data: [DONE]\n\n"


def now_unix() -> int:
    return int(time.time())
