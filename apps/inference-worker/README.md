# vngpu inference worker

GPU-side process. Hosts a model with vLLM (or a deterministic stub for dev),
exposes OpenAI-compatible HTTP, registers itself with the gateway, and emits
Prometheus metrics. Auth and billing live in the gateway — the worker trusts
the gateway because mTLS pins them.

## Run

```bash
# CPU stub (no GPU)
WORKER_ID=worker-local-0 \
WORKER_REGION=hn-vnpt \
WORKER_GATEWAY_REGISTER_URL=http://localhost:8080/internal/workers/register \
WORKER_GATEWAY_TOKEN=dev-worker-shared-secret-change-me \
WORKER_MODEL=stub \
python -m vngpu_worker.main

# Real GPU
python -m vngpu_worker.main --model meta-llama/Llama-3.1-8B-Instruct
```

## Layout

```
vngpu_worker/
  settings.py   # env config
  engine.py    # Engine protocol + StubEngine + VLLMEngine
  server.py    # FastAPI app + register/heartbeat/drain loops
  main.py     # entrypoint, signal handling
```
