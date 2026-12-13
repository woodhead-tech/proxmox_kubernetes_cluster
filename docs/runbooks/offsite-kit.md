# Offsite rebuild kit

A small encrypted bundle (about 6 MB) uploaded nightly to the offsite S3 bucket, holding what is needed to rebuild the lab
if the house and every disk in it are lost. It is separate from the big PBS datastore copy (offsite-backup plan, phase 3).

- **Runs:** pve1, `offsite-kit.timer`, 03:15 (+ up to 10 min), script `/usr/local/sbin/offsite-kit.sh`
  (repo `ansible/files/offsite-kit/`, deploy with `ansible/playbooks/setup-offsite-kit.yml`).
- **Bucket:** `s3://woodhead-homelab-offsite-487054650176/kit/<year>/kit-<UTC stamp>.tar.gpg` (us-west-2, versioned,
  30-day retention of replaced versions, SSE-S3). Terraform: `terraform/offsite-backup`.
- **Uploader:** IAM user `homelab-offsite-writer` can PutObject and ListBucket only. It cannot read or delete, so a
  compromised node cannot destroy or read the offsite copy. Its key is in Vaultwarden ("AWS offsite writer ...") and in
  `/etc/offsite-kit/writer.env` (mode 600) on pve1.
- **Encryption:** GPG to the public key `DA83ED4FD1CE22DF13D181ACB45CD08724F56155` only. The node holds no private key
  (the playbook asserts that). The private key is the Vaultwarden note "Offsite kit GPG private key (homelab-offsite-kit)"
  and **must also exist offline** (print or USB). Without it the kits cannot be read.

## What is inside
`pve-etc.tgz` (/etc/pve incl. priv keys, /etc/corosync, hosts, network config), `pbs-config.tgz` (/etc/proxmox-backup),
`traefik.tgz` (/etc/traefik incl. acme.json), `authentik-db.sql.gz` + `authentik-opt.tgz` (database dump and /opt/authentik
incl. `.env` secret key), `vaultwarden.tgz` (online SQLite backup, rsa_key.pem, compose, ssl), `kanboard-*.tgz` (the backlog
database, compose, plugins), `MANIFEST.txt` (hashes, sizes, failed sources).

**Not in the kit (gaps):** Terraform state and tfvars (live on the laptop; copied by hand, see below), the Talos/Kubernetes
etcd snapshot (configs are in Vaultwarden), TrueNAS configuration, Home Assistant, Immich/photos (separate job), PBS chunks.

## Restore (needs the private key)
```bash
# 1. fetch (owner or restore credentials; the writer key cannot read)
aws s3 cp s3://woodhead-homelab-offsite-487054650176/kit/2026/kit-<stamp>.tar.gpg .
# 2. import the private key from the Vaultwarden note into a scratch GPG home, then
export GNUPGHOME=$(mktemp -d); gpg --import key.asc
gpg --decrypt kit-<stamp>.tar.gpg | tar -x -C ./kit
# 3. read MANIFEST.txt first (it lists failed sources), then extract the piece you need, e.g.
tar -tzf kit/vaultwarden.tgz | head
```
Vaultwarden: extract, point the container's `data/` at `data/db_<stamp>.sqlite3` renamed to `db.sqlite3`, plus `rsa_key.pem`.
Authentik: `zcat authentik-db.sql.gz | psql` into a fresh database and keep the original `.env` (secret key).
The restore was tested on 2026-12-13: decrypted, every archive listed, Vaultwarden backup opened (integrity ok, 1 user,
37 items), Authentik dump had 396 tables.

## Troubleshooting
- Status: `systemctl status offsite-kit.timer`, `journalctl -u offsite-kit -n 50`, run by hand `/usr/local/sbin/offsite-kit.sh`
  (prints `upload_ok=1 failed_sources=none` when healthy).
- Metrics: `/var/lib/prometheus/node-exporter/offsite_kit.prom` (must be mode 644: the exporter runs as another user).
- `upload failed: http=403`: the writer key was rotated or deleted; update `/etc/offsite-kit/writer.env` from Vaultwarden.
- `failed_sources=<file>`: a collector failed; run the matching command from the script by hand. Typical causes: a CT moved
  to another node (the script looks it up), a container renamed (`authentik-postgres`, `vaultwarden`), ssh between nodes.
- Manual one-off for the laptop-only items: encrypt with `gpg -e -r DA83ED4F...` and upload under `kit-manual/` with the owner profile.
- To rotate the writer key: create a new key for `homelab-offsite-writer` with the AWS CLI, update Vaultwarden and `writer.env`, delete the old key.
