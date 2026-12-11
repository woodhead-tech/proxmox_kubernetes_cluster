# lxc-waaagh.tf - Waaagh 40k army tracker web UI (MkDocs Material)
#
# Single LXC running the mkdocs-material container via Compose. The army markdown
# repo is synced into /opt/waaagh/docs by rsync (see ansible/playbooks/setup-waaagh.yml).
# Routed via Traefik at waaagh.woodhead.tech, protected by Authentik SSO.
#
# Disk lives on Ceph (vmdata) to stay off the tower1 thin pool; nesting enabled for Docker-in-LXC.

resource "proxmox_virtual_environment_container" "waaagh" {
  node_name   = lookup(var.node_assignments, "waaagh", var.proxmox_node)
  vm_id       = var.waaagh_vmid
  description = "Waaagh 40k army tracker (MkDocs Material)"
  tags        = ["service", "waaagh"]

  unprivileged  = true
  started       = true
  start_on_boot = true

  operating_system {
    template_file_id = var.debian_template
    type             = "debian"
  }

  cpu {
    cores = 1
    units = 512
  }

  memory {
    dedicated = 1024
  }

  disk {
    datastore_id = var.datastore
    size         = 12
  }

  network_interface {
    name   = "eth0"
    bridge = var.network_bridge
  }

  initialization {
    hostname = "waaagh"

    ip_config {
      ipv4 {
        address = "${var.waaagh_ip}/${var.network_subnet}"
        gateway = var.network_gateway
      }
    }

    dns {
      servers = var.nameservers
    }

    user_account {
      keys = var.ssh_public_key != "" ? [var.ssh_public_key] : []
    }
  }

  features {
    nesting = true
  }

  lifecycle {
    ignore_changes = [
      initialization[0].dns[0].domain,
    ]
  }
}
