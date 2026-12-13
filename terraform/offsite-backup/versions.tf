# Offsite backup bucket (AWS S3). Separate root module on purpose: it has its own state and its own credentials,
# so it never mixes with the Proxmox/Talos stack in ../ . Plan and apply it with the AWS CLI profile of the account owner.
terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "homelab-offsite-backup"
      ManagedBy = "terraform"
      Owner     = "woodhead.tech"
    }
  }
}
