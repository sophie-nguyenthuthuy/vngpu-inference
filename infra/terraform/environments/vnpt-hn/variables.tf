variable "cloudflare_api_token" { type = string; sensitive = true }
variable "cloudflare_zone_id"   { type = string }
variable "gateway_public_ip"    { type = string }
variable "cluster_vip"          { type = string }
variable "control_plane_nodes" {
  type = list(object({ name = string, mac = string, ipmi = string }))
}
variable "cpu_worker_nodes" {
  type = list(object({ name = string, mac = string, ipmi = string }))
}
variable "gpu_worker_nodes" {
  type = list(object({
    name      = string
    mac       = string
    ipmi      = string
    gpu_model = string # h100 | l40s
    gpu_count = number
  }))
}
