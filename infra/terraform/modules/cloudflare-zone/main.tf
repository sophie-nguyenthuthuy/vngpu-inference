terraform {
  required_providers {
    cloudflare = { source = "cloudflare/cloudflare" }
  }
}

variable "zone_id" { type = string }
variable "records" {
  type = list(object({
    name    = string
    type    = string
    value   = string
    proxied = bool
  }))
}

resource "cloudflare_record" "this" {
  for_each = { for r in var.records : "${r.type}-${r.name}" => r }
  zone_id  = var.zone_id
  name     = each.value.name
  type     = each.value.type
  content  = each.value.value
  proxied  = each.value.proxied
  ttl      = each.value.proxied ? 1 : 300
}
