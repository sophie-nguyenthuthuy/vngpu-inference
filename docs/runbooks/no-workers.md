# Runbook: `NoHealthyWorkers`

**Severity:** page · **First on-call action:** within 5 min

## What fired

`vngpu_gateway_workers_healthy` is 0 for at least one `(model, region)` pair
for 1 minute. The gateway is returning `503 no_worker_available` for any
request hitting that model in that region.

## Customer impact

- Realtime calls fail immediately with `503`. OpenAI SDKs retry up to 3 times;
  if the outage is short the customer may not notice.
- A region failure (every model down in one region) shifts load to the other
  region via Cloudflare; the surviving region's gateway HPA scales up.

## Diagnose

```bash
# 1. Confirm the alert is real.
kubectl -n vngpu get pods -l app.kubernetes.io/name=worker
# Are any pods Running but not Ready? Check the readiness probe.

# 2. Heartbeats reaching the DB?
kubectl -n vngpu exec -it deploy/gateway -- \
  curl -s localhost:8080/readyz
# Check the workers row count.
psql "$DATABASE_URL" -c \
  "SELECT region, model, count(*) FROM workers
     WHERE last_heartbeat_at > now() - interval '30 seconds'
     GROUP BY 1, 2;"

# 3. Worker logs.
kubectl -n vngpu logs sts/worker-llama8b -c worker --tail=200

# 4. GPU pressure (nvidia-smi via DCGM exporter).
# Grafana: Cluster > GPU > Memory used %.
```

## Common causes and fixes

| Cause                                  | Signal                                                  | Fix                                                          |
| -------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| OOM during model load                  | `CUDA out of memory` in worker logs                     | Lower `WORKER_GPU_MEMORY_UTILIZATION`, redeploy.            |
| GPU driver mismatch after node upgrade | `nvidia-smi` fails in pod                               | Drain node; have the IDC NOC re-flash driver.               |
| Heartbeat blocked                      | Workers Running but rows in `workers` are stale         | Check the gateway service DNS; check NetworkPolicy.         |
| All workers stuck in startup probe     | Pods never become Ready; pulling image takes 10 min     | Pre-pull on GPU nodes; check IDC egress.                    |
| Bad image rolled out                   | Workers CrashLoopBackoff after a recent release         | `kubectl rollout undo sts/worker-llama8b` in both regions.  |

## After resolution

- Post in `#vngpu-incidents`. Include: when fired, customer-visible
  duration, root cause one-liner, link to graphs.
- File an incident doc in `docs/incidents/YYYY-MM-DD-<slug>.md` within 24h.
- If this is the second time the same cause hits, schedule a follow-up to
  add a regression test or alert before the next sprint.
