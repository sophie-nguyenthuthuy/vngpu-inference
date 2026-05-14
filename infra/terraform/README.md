# Terraform — VNPT / Viettel IDC

We don't use a hyperscaler. The provider stack is:

- **Bare-metal**: provisioned by VNPT / Viettel against a signed catalog. We
  PXE-boot via the IDC's iPXE chain into a Talos image. Talos config is
  baked from `modules/talos-config`.
- **DNS / Anycast**: Cloudflare. We use Cloudflare for the public ingress
  (`api.vngpu.vn`) which steers traffic to the geographically closest IDC
  by Anycast. Cloudflare Tunnel terminates TLS so we never expose origin
  IPs.
- **Backups**: Vultr Object Storage (S3-compatible) in Singapore — chosen
  because it's outside Vietnam (cross-border DR) and cheap. Backups are
  encrypted client-side before upload.

## Layout

```
modules/
  cloudflare-zone/      # DNS + Anycast records
  talos-cluster/        # Talos cluster bootstrap (control plane + workers)
  postgres-ha/          # Patroni + pgBackRest for the primary cluster
environments/
  vnpt-hn/              # Hanoi cluster
  viettel-hcm/          # HCMC cluster
```

State lives in a private GitHub backend bucket (also in Singapore), locked
through the `vngpu-tf-locks` DynamoDB table.

## Bootstrap a new region

```bash
cd environments/vnpt-hn
terraform init
terraform plan -out tfplan
terraform apply tfplan
```

The first apply takes ~25 minutes (Talos boot + etcd quorum + k8s addons).
After that, the cluster is ready for `kubectl apply -k ../../../k8s/overlays/vnpt-hn`.
