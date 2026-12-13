variable "region" {
  description = "AWS region for the bucket. us-west-2 (Oregon) is closest to the lab (Pacific Northwest) and one of the cheapest."
  type        = string
  default     = "us-west-2"
}

variable "bucket_prefix" {
  description = "Prefix of the bucket name; the account id is appended because bucket names are global."
  type        = string
  default     = "woodhead-homelab-offsite"
}

variable "alert_email" {
  description = <<-EOT
    Where AWS Budgets sends cost alerts: the budget is how the monthly ceiling is enforced.
    Brandon chose his own mailcow mailbox (2026-12-13) because it can be monitored from the lab with doveadm;
    bwoodwar@gmail.com is the accepted alternative. Mail from AWS arrives over the public MX (mail.woodhead.tech, port 25).
  EOT
  type        = string
  default     = "bwoodwar@woodhead.tech"
}

variable "monthly_budget_usd" {
  description = "Monthly cost ceiling for the whole account section tagged by this module (Brandon's ceiling is 20 USD)."
  type        = number
  default     = 20
}

variable "noncurrent_retention_days" {
  description = "How long overwritten or deleted object versions are kept. This is the safety net against a bad sync or a compromised writer."
  type        = number
  default     = 30
}

variable "enable_object_lock" {
  description = <<-EOT
    Turn on S3 Object Lock (WORM). Off by default: with the write-only identity plus versioning you already cannot lose data by accident,
    and Object Lock makes clean-up and key rotation more awkward. Must be decided now: it can only be set when the bucket is created here.
  EOT
  type        = bool
  default     = false
}
