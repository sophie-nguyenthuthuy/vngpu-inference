# Talos-based Kubernetes cluster bootstrap.
# This module is a skeleton; real PXE / IPMI provisioning lives in our private
# operator repo (vngpu/idc-ops). Surfaced here for clarity, not for production
# use directly.
variable "cluster_name"   { type = string }
variable "control_planes" { type = list(object({ name = string, mac = string, ipmi = string })) }
variable "workers_cpu"    { type = list(object({ name = string, mac = string, ipmi = string })) }
variable "workers_gpu" {
  type = list(object({
    name = string, mac = string, ipmi = string, gpu_model = string, gpu_count = number
  }))
}
variable "pod_cidr"     { type = string }
variable "service_cidr" { type = string }
variable "vip"          { type = string }

# Real implementation: siderolabs/talos provider issues machine configs,
# pxe-server module renders iPXE chain, ipmitool boots each host.
# Stubbed output so root module typechecks.
output "kubeconfig" {
  value = "PLACEHOLDER — see vngpu/idc-ops for the full implementation."
}
