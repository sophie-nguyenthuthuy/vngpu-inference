SHELL := /bin/bash
.DEFAULT_GOAL := help

COMPOSE := docker compose -f docker-compose.yml
PROJECT := vngpu

# ── Help ────────────────────────────────────────────────────────────────────
help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
	  awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2}'

# ── Bootstrap ───────────────────────────────────────────────────────────────
bootstrap: ## Install all deps + generate dev TLS + DB schema
	pnpm install --frozen-lockfile
	cd apps/inference-worker && python3.11 -m venv .venv && \
	  .venv/bin/pip install -e '.[dev]'
	cd apps/billing && python3.11 -m venv .venv && \
	  .venv/bin/pip install -e '.[dev]'
	./scripts/gen-dev-tls.sh
	@echo "✓ Bootstrap complete. Run 'make dev' next."

# ── Dev stack ───────────────────────────────────────────────────────────────
dev: ## Start full local stack (postgres, redis, kafka, gateway, worker-stub, dashboard)
	$(COMPOSE) up -d postgres redis kafka
	./scripts/wait-for-postgres.sh
	$(MAKE) db-migrate
	$(COMPOSE) up gateway worker-stub billing dashboard

dev-bg: ## Same as dev but detached
	$(COMPOSE) up -d
	./scripts/wait-for-postgres.sh
	$(MAKE) db-migrate

down: ## Stop local stack
	$(COMPOSE) down

clean: ## Stop local stack and delete volumes
	$(COMPOSE) down -v
	rm -rf apps/*/dist apps/*/.next packages/*/dist

# ── Database ────────────────────────────────────────────────────────────────
db-migrate: ## Apply migrations
	pnpm --filter @vngpu/db migrate

db-generate: ## Generate new migration from schema diff
	pnpm --filter @vngpu/db generate

db-reset: ## Drop and recreate the dev database (destructive)
	$(COMPOSE) exec postgres psql -U vngpu -d postgres -c "DROP DATABASE IF EXISTS vngpu;"
	$(COMPOSE) exec postgres psql -U vngpu -d postgres -c "CREATE DATABASE vngpu;"
	$(MAKE) db-migrate

seed: ## Insert demo tenant + API key, print the key
	pnpm --filter @vngpu/db seed

# ── Smoke / load tests ──────────────────────────────────────────────────────
smoke: ## Hit /v1/chat/completions against the local stub worker
	./scripts/smoke.sh

load: ## Run k6 throughput scenario against local gateway
	docker run --rm --network host -v $$PWD/load-tests:/scripts \
	  grafana/k6:0.51.0 run /scripts/throughput.js

# ── GPU worker (host-side, not in compose) ──────────────────────────────────
worker-gpu: ## Run vLLM worker against a real GPU. Override with MODEL=...
	@: $${MODEL:?MODEL is required, e.g. MODEL=meta-llama/Llama-3.1-8B-Instruct}
	cd apps/inference-worker && .venv/bin/python -m vngpu_worker.main \
	  --model "$$MODEL" --gpu-memory-utilization 0.90

# ── Lint / test ─────────────────────────────────────────────────────────────
lint: ## Lint everything
	pnpm lint
	cd apps/inference-worker && .venv/bin/ruff check vngpu_worker tests
	cd apps/billing && .venv/bin/ruff check vngpu_billing tests

test: ## Run all unit tests
	pnpm test
	cd apps/inference-worker && .venv/bin/pytest -q
	cd apps/billing && .venv/bin/pytest -q

typecheck: ## TS + mypy
	pnpm typecheck
	cd apps/inference-worker && .venv/bin/mypy vngpu_worker
	cd apps/billing && .venv/bin/mypy vngpu_billing

# ── Build / release ─────────────────────────────────────────────────────────
build: ## Build all production images
	docker build -t vngpu/gateway:dev -f apps/gateway/Dockerfile .
	docker build -t vngpu/dashboard:dev -f apps/dashboard/Dockerfile .
	docker build -t vngpu/worker:dev -f apps/inference-worker/Dockerfile apps/inference-worker
	docker build -t vngpu/billing:dev -f apps/billing/Dockerfile apps/billing

.PHONY: help bootstrap dev dev-bg down clean db-migrate db-generate db-reset seed \
        smoke load worker-gpu lint test typecheck build
