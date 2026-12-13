# Offsite push of the PBS datastore

Encrypted copy of `/mnt/pbs-backup/pbs` (PBS CT 223) to `s3://woodhead-homelab-offsite-487054650176/pbs/` (us-west-2,
Glacier Instant Retrieval). Script `/usr/local/sbin/offsite-pbs.sh`, timer `offsite-pbs.timer` daily 06:45, repo
`ansible/files/offsite-pbs/`, playbook `setup-offsite-pbs.yml`. Started 2026-12-13.

- **Timezone:** the container clock is UTC, so the env file exports `TZ=America/Los_Angeles`; the bandwidth timetable below is Pacific time (found 2026-12-13: it had been running 8 hours off).
- **Throttle:** `/etc/offsite-pbs/env` `BWLIMIT="07:00,1M 22:00,3M"` (MiB/s: about 8 Mbit by day, 24 Mbit overnight). Edit and it
  applies from the next batch. The seed (about 170 GB, 152k files) takes roughly 1.5 days at these rates.
- **Encryption:** rclone crypt (file and directory names too). Password and salt: Vaultwarden note "Offsite PBS rclone crypt
  (password + salt)". **Keep an offline copy: without them the offsite copy is unreadable.**
- **Writer cannot read or delete:** so the job never compares with the remote. A local ledger `/var/lib/offsite-pbs/ledger.txt`
  (path|size|mtime) records what was sent; new or changed files are sent with `--no-check-dest --s3-no-head`. Chunks go first, indexes
  last. Nothing is ever deleted remotely, so the bucket only grows until the planned monthly cleanup.
- **Watch it:** `journalctl -u offsite-pbs -f`, `cat /var/lib/offsite-pbs/metrics.prom`, `wc -l /var/lib/offsite-pbs/ledger.txt` against about 152k.
- **Monitoring & alerts:** the script writes `/var/lib/prometheus/node-exporter/offsite_pbs.prom` (mode 644, atomic replace) after each batch and on exit, scraped by `prometheus-node-exporter` on CT 223 (`192.168.86.49:9100`). Alerts in `offsite_backup`: `OffsitePbsStale` (>36h without progress), `OffsitePbsMetricMissing` (absent 2h), `OffsitePbsBatchesFailing` (failed batches >0 for 2h).
- **Stop / pause:** `systemctl stop offsite-pbs` (safe: the ledger is written only after a finished batch). Restart resumes.
- **If the ledger is lost** the job re-uploads everything (wasteful, not harmful: same keys, versioned).
- **Restore (needs the crypt secrets + a read identity):** create an access key for `homelab-offsite-restore`, configure the same crypt
  remote on a scratch machine, `rclone copy offsite: /mnt/restore/pbs`, point a PBS datastore at it, run a verify job, then restore one VM.
  Not yet tested: do this in the next step (phase 4).
- **Cost:** about 152k PUTs once (about 3 USD) plus storage about 0.004 USD/GB-month; GIR bills 90 days minimum per object.
