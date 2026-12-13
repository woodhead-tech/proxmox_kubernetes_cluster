# Offsite backup bucket (AWS S3)

Terraform for the offsite copy of the homelab backups (PBS datastore, Immich photos, and a small "rebuild kit").
Plan and reasoning: `~/PROJECT_PLANS/backup-offsite/offsite-backup-plan.md`. Nothing here is applied yet.

## What it creates
- One private S3 bucket in `us-west-2`: versioned, SSE-S3 encrypted, TLS only, no ACLs, no public access, `prevent_destroy`.
- Lifecycle: overwritten/deleted versions are kept 30 days, orphaned multipart uploads are swept after 7 days.
- `homelab-offsite-writer`: **write-only** (put and list, explicit deny on delete, policy changes, versioning and lifecycle changes). This is the identity the nightly job on the PBS container uses.
- `homelab-offsite-restore`: read-only plus `RestoreObject`. No access key exists until a restore is needed.
- An AWS Budget at 20 USD/month on S3 (email at 80% actual and 100% forecast).
- No access keys and no secrets: keys created by Terraform would be stored in the state file.

## Cost (about 220 GB: 173 GB PBS + 45 GB photos)
At about 0.004 USD per GB-month (S3 Glacier Instant Retrieval, storage class set at upload) the storage is **about 1 USD/month**; with growth and the 30-day version safety net expect 1 to 3 USD. Requests are pennies. A full restore costs roughly 25 to 30 USD once (retrieval plus data transfer). Always check the AWS pricing page before relying on these figures.

## Apply (Brandon, with his own AWS credentials)
```bash
cd terraform/offsite-backup
export AWS_PROFILE=<your profile>          # an identity allowed to create S3, IAM and Budgets resources
terraform init
terraform plan
terraform apply
# Budget alerts go to bwoodwar@woodhead.tech (the default of var.alert_email; override with -var alert_email=... if needed).
# That mailbox is on the lab's mailcow, so alerts can be checked from the lab, e.g. inside CT 212:
#   docker compose exec -T dovecot-mailcow doveadm search -u bwoodwar@woodhead.tech mailbox INBOX from "AWS"
```
Then create the writer's access key and put it straight into Vaultwarden (never into a file in the repo):
```bash
aws iam create-access-key --user-name homelab-offsite-writer
# store AccessKeyId + SecretAccessKey as the Vaultwarden item "AWS offsite writer (homelab-offsite-writer)"
```
The state file stays local (`terraform.tfstate` is git-ignored here); keep a copy with the other rebuild-kit files.

## Use from the PBS container (next phase, not built yet)
`rclone` remote of type `s3` (provider `AWS`, region and bucket from the outputs, `storage_class = GLACIER_IR`) with an `rclone crypt` remote on top.
Use `rclone copy` with `--size-only` (the writer cannot read objects back, so size comparison from the listing is the right check) and never `sync`. Keep the crypt password and salt in Vaultwarden AND on an offline copy.

## Switching to Google Cloud instead
The design maps one to one (bucket with versioning and soft delete, a service account with only `storage.objects.create`, a budget alert). Prices are within a few percent of AWS at this size, so it is a preference, not a saving.
