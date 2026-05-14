# Runbook: `TTFTSloBreach`

**Severity:** page · **First on-call action:** within 10 min

## What fired

TTFT p99 for realtime requests exceeded 180 ms for 5 minutes in at least
one `(region, model)` pair. This is our top customer-facing SLO; voice
agents on our platform are noticeably degraded.

## Diagnose

```bash
# 1. Is this all models or one?
# Grafana: vngpu — SLO overview. Look at p50 / p95 / p99 per region+model.

# 2. Queue depth at the worker.
kubectl -n vngpu exec -it sts/worker-llama8b-0 -- \
  curl -s localhost:9000/metrics | grep vngpu_worker

# 3. Is throughput (output tokens/s) up too? If yes → real load spike.
#    If TTFT is up but throughput is flat → a worker is stuck.

# 4. GPU saturation.
# DCGM dashboard, look for sm_utilization pinned to 100%.
```

## Common causes and fixes

| Cause                              | Signal                                                                       | Fix                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Load spike                         | RPS up 2×+ on `vngpu:gateway:rps:5m`                                         | HPA should be scaling gateway; ensure GPU StatefulSet has headroom. Page on-call to add capacity. |
| One slow worker dragging tail      | TTFT p50 fine, p99 bad. One pod has higher inflight in `/metrics`.           | `kubectl delete pod` the slow one. K8s recreates.                 |
| KV cache exhaustion in vLLM        | vLLM logs `waiting list size > 0` for sustained periods.                     | Drop `WORKER_MAX_BATCH`. Long-term: split traffic across more pods. |
| Network blip carrier-side          | Latency from gateway → worker > 5 ms (normally < 1 ms).                      | Open ticket with VNPT/Viettel NOC. Failover the region via Cloudflare if it persists. |
| Bad prompt distribution (long ctx) | p99 prompt length spike.                                                     | Customer change — contact their account manager.                  |

## Mitigations available immediately

- **Drain a slow worker**: `curl -X POST /internal/workers/drain` (or
  delete the pod).
- **Shift traffic**: temporarily reduce gateway weight in Cloudflare for
  the bad region; the surviving region absorbs load.
- **Throttle batch tier**: temporarily set
  `vngpu.vn/batch-multiplier: 0` (via configmap) to free GPUs for realtime.
