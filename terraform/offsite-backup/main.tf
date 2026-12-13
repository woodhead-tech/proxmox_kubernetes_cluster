data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.bucket_prefix}-${data.aws_caller_identity.current.account_id}"
}

# ---------------------------------------------------------------------------------------------------------------------
# The bucket: private, versioned, encrypted, TLS only
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_s3_bucket" "offsite" {
  bucket              = local.bucket_name
  object_lock_enabled = var.enable_object_lock

  # Never destroy a backup bucket by accident: emptying and deleting it must be a deliberate manual act.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "offsite" {
  bucket                  = aws_s3_bucket.offsite.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "offsite" {
  bucket = aws_s3_bucket.offsite.id
  rule {
    object_ownership = "BucketOwnerEnforced" # no ACLs at all
  }
}

# Versioning keeps the previous copy when a key is overwritten or deleted, so a bad run can be rolled back for
# noncurrent_retention_days. It is also the reason the writer identity can be allowed to overwrite.
resource "aws_s3_bucket_versioning" "offsite" {
  bucket = aws_s3_bucket.offsite.id
  versioning_configuration {
    status = "Enabled"
  }
}

# Server-side encryption with S3-managed keys. The backups are ALSO encrypted client-side (rclone crypt) before upload,
# so this is a second layer, not the protection that matters.
resource "aws_s3_bucket_server_side_encryption_configuration" "offsite" {
  bucket = aws_s3_bucket.offsite.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "offsite" {
  bucket = aws_s3_bucket.offsite.id

  # Versioning must exist before lifecycle rules that reference noncurrent versions.
  depends_on = [aws_s3_bucket_versioning.offsite]

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_retention_days
    }
    # A failed or interrupted upload leaves invisible, billable parts behind; sweep them.
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  rule {
    id     = "remove-orphaned-delete-markers"
    status = "Enabled"
    filter {}

    expiration {
      expired_object_delete_marker = true
    }
  }
}

# Refuse any request that is not TLS. (Everything else is controlled by the identities below.)
data "aws_iam_policy_document" "bucket" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.offsite.arn,
      "${aws_s3_bucket.offsite.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "offsite" {
  bucket     = aws_s3_bucket.offsite.id
  policy     = data.aws_iam_policy_document.bucket.json
  depends_on = [aws_s3_bucket_public_access_block.offsite]
}

# ---------------------------------------------------------------------------------------------------------------------
# Identities. Access keys are NOT created here on purpose: a key created by Terraform would sit in the state file.
# Create them with the AWS CLI after apply (see README.md) and store them in Vaultwarden.
# ---------------------------------------------------------------------------------------------------------------------

# The nightly uploader (runs on the PBS container). It can add data and nothing else: no delete, no policy or lifecycle
# changes, no reading of object contents. If the lab is compromised, the attacker cannot wipe or read the offsite copy.
resource "aws_iam_user" "writer" {
  name = "homelab-offsite-writer"
  path = "/homelab/"
}

data "aws_iam_policy_document" "writer" {
  statement {
    sid       = "ListAndLocate"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketMultipartUploads"]
    resources = [aws_s3_bucket.offsite.arn]
  }
  statement {
    sid       = "UploadOnly"
    actions   = ["s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
    resources = ["${aws_s3_bucket.offsite.arn}/*"]
  }
  # Explicit denies as a belt-and-braces guard against a later, too-generous policy being attached by mistake.
  statement {
    sid    = "NeverDeleteOrReconfigure"
    effect = "Deny"
    actions = [
      "s3:DeleteObject",
      "s3:DeleteObjectVersion",
      "s3:DeleteBucket",
      "s3:PutBucketPolicy",
      "s3:PutLifecycleConfiguration",
      "s3:PutBucketVersioning",
      "s3:PutBucketObjectLockConfiguration",
      "s3:PutObjectRetention",
      "s3:BypassGovernanceRetention",
    ]
    resources = [
      aws_s3_bucket.offsite.arn,
      "${aws_s3_bucket.offsite.arn}/*",
    ]
  }
}

resource "aws_iam_user_policy" "writer" {
  name   = "offsite-write-only"
  user   = aws_iam_user.writer.name
  policy = data.aws_iam_policy_document.writer.json
}

# The disaster-recovery identity: read-only, used for restore tests and a real restore. It has no access key until
# the day it is needed (create one with the AWS CLI, use it, then delete the key again).
resource "aws_iam_user" "restore" {
  name = "homelab-offsite-restore"
  path = "/homelab/"
}

data "aws_iam_policy_document" "restore" {
  statement {
    sid       = "ListAndLocate"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketVersions"]
    resources = [aws_s3_bucket.offsite.arn]
  }
  statement {
    sid       = "ReadAndThaw"
    actions   = ["s3:GetObject", "s3:GetObjectVersion", "s3:RestoreObject"]
    resources = ["${aws_s3_bucket.offsite.arn}/*"]
  }
}

resource "aws_iam_user_policy" "restore" {
  name   = "offsite-read-only"
  user   = aws_iam_user.restore.name
  policy = data.aws_iam_policy_document.restore.json
}

# ---------------------------------------------------------------------------------------------------------------------
# The cost ceiling: email at 80% of the budget (actual) and when the forecast reaches 100%.
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_budgets_budget" "monthly" {
  name         = "homelab-offsite-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # Filter on the S3 service, not on a tag: a tag filter only works after cost-allocation tags are activated in the billing
  # console, and until then the budget would show 0 USD and never alert. Service filtering works immediately. It also counts
  # any other S3 buckets in the account, which is fine for a ceiling alarm.
  cost_filter {
    name   = "Service"
    values = ["Amazon Simple Storage Service"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}
