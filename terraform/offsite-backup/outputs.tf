output "bucket" {
  description = "Bucket name to put into the rclone remote."
  value       = aws_s3_bucket.offsite.bucket
}

output "region" {
  description = "Region of the bucket."
  value       = var.region
}

output "writer_user" {
  description = "IAM user for the nightly upload. Create its access key with the AWS CLI (see README.md); never with Terraform."
  value       = aws_iam_user.writer.name
}

output "restore_user" {
  description = "IAM user for restores. No access key exists until a restore is needed."
  value       = aws_iam_user.restore.name
}

output "rclone_remote_hint" {
  description = "Non-secret settings for the rclone S3 remote on the PBS container."
  value = {
    type          = "s3"
    provider      = "AWS"
    region        = var.region
    storage_class = "GLACIER_IR"
    bucket        = aws_s3_bucket.offsite.bucket
    note          = "Add an rclone 'crypt' remote on top; keep the crypt password and salt in Vaultwarden AND offline."
  }
}
