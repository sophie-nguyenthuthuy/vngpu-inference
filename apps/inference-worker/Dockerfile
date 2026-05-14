# syntax=docker/dockerfile:1.7
#
# Two stages:
#   - `cpu`  : python:3.11-slim, stub engine only. ~150 MB. Used in CI and dev.
#   - `gpu`  : nvidia/cuda:12.4.1-runtime-ubuntu22.04 + vllm + torch. ~6 GB.
#
# `make build` builds the cpu image. The gpu image is built in a separate
# pipeline (the build takes 25 minutes due to torch / vllm wheels).

ARG PYTHON_VERSION=3.11

# ─── cpu (stub mode) ───────────────────────────────────────────────────────
FROM python:${PYTHON_VERSION}-slim AS cpu
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN useradd --create-home --uid 10001 worker
WORKDIR /app

COPY pyproject.toml ./
RUN pip install --no-cache-dir -e .

COPY vngpu_worker vngpu_worker
USER worker
EXPOSE 9000
ENTRYPOINT ["python", "-m", "vngpu_worker.main"]

# ─── gpu (real vLLM) ───────────────────────────────────────────────────────
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04 AS gpu
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3.11 python3.11-dev python3-pip ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    ln -sf /usr/bin/python3.11 /usr/local/bin/python
RUN useradd --create-home --uid 10001 worker
WORKDIR /app

COPY pyproject.toml ./
RUN python -m pip install --no-cache-dir -e '.[gpu]'

COPY vngpu_worker vngpu_worker
USER worker
EXPOSE 9000
ENTRYPOINT ["python", "-m", "vngpu_worker.main"]
