terraform {
  required_version = ">= 1.9"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
    talos = {
      source  = "siderolabs/talos"
      version = "~> 0.6"
    }
  }
  backend "s3" {
    bucket         = "vngpu-tf-state"
    key            = "vnpt-hn/terraform.tfstate"
    region         = "ap-southeast-1"
    encrypt        = true
    dynamodb_table = "vngpu-tf-locks"
  }
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# ── DNS / Anycast ───────────────────────────────────────────────────────
module "dns" {
  source  = "../../modules/cloudflare-zone"
  zone_id = var.cloudflare_zone_id
  records = [
    { name = "hn.api", type = "A",     value = var.gateway_public_ip,    proxied = true  },
    { name = "api",    type = "CNAME", value = "hn.api.vngpu.vn",        proxied = true  }, # weighted to hcm in failover
  ]
}

# ── Talos cluster ────────────────────────────────────────────────────────
module "cluster" {
  source            = "../../modules/talos-cluster"
  cluster_name      = "vnpt-hn"
  control_planes    = var.control_plane_nodes
  workers_cpu       = var.cpu_worker_nodes
  workers_gpu       = var.gpu_worker_nodes
  pod_cidr          = "10.244.0.0/16"
  service_cidr      = "10.96.0.0/16"
  vip               = var.cluster_vip
}

output "kubeconfig" {
  value     = module.cluster.kubeconfig
  sensitive = true
}
