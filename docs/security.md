# Security

## Reporting a vulnerability

Email `security@vngpu.vn` with details. Please do **not** open public
issues for security bugs. We will acknowledge within 24 hours, ship a
fix within 7 days for critical issues, and publish a post-mortem.

Bug bounty: case-by-case. Anything that lets an attacker (a) read another
tenant's prompts, (b) charge another tenant, or (c) reach a worker without
gateway auth is in scope.

## Threat model (summary)

| Asset                                | Threat                                                | Control                                                                          |
| ------------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| Customer API key                     | Theft from CI logs, browser, GitHub                   | Argon2id at rest; plaintext shown once; prefix-only in logs.                     |
| Customer prompt content              | Stored or leaked                                      | Not persisted by default. Opt-in logs are tenant-schema-scoped.                  |
| Cross-tenant access in vLLM          | One tenant reads KV cache of another                  | One model per pod; KV cache is per-request inside vLLM.                          |
| Worker reachable without gateway     | Skips auth, RL, billing                               | NetworkPolicy denies pod-to-pod by default; only gateway pods can dial port 9000. |
| Gateway secret extraction            | Compromise of one gateway pod reveals JWT signing key | Pods are non-root, read-only fs, no shell. Secrets via projected SA tokens.      |
| Postgres credential leak             | Reading production data                               | mTLS auth to Postgres; Patroni RBAC; daily snapshot to S3 (client-side encrypted). |
| Supply chain (dependency)            | Malicious package                                     | Dependabot + npm audit + pip-audit in CI; lockfile freeze in production builds.  |
| Public ingress DDoS                  | Service overload                                      | Cloudflare in front, automated rules, anycast absorbs L4 floods.                 |

## Cryptographic choices

- **Passwords / API keys**: argon2id, `m=19456,t=2,p=1` (~30 ms on a
  modern Xeon). Periodic rehash on login as parameters tighten.
- **TLS**: TLS 1.3 only on public ingress. mTLS internally with SPIFFE IDs
  issued by step-ca, 24h rotation.
- **At rest**: Postgres pages encrypted on LUKS volumes. Object-storage
  backups encrypted with age client-side before upload.
- **Secrets**: Sealed Secrets controller; private key never leaves the
  cluster.

## Data handling and Vietnamese law

- We are subject to the Personal Data Protection Decree (Decree 13/2023).
  Customer prompts may contain personal data; we treat them as such even
  when not persisted.
- Data localisation: All inference workloads run in Vietnam by design. The
  cross-border DR replica in Singapore stores only operational metadata
  (tenant ids, usage counts, invoice headers) — no prompt content.
- Data subject requests: per-tenant deletion is `DELETE FROM` cascading
  from `tenants.id`. SLA: 30 days.
