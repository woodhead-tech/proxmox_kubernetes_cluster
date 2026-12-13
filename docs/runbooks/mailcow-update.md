# Mailcow update (CT 212, pve3, 192.168.86.34)

## 2026-12-13: 2026-10-2 -> 2026-11b

Mailcow checkout: `/opt/mailcow-dockerized` inside CT 212 (branch `master`).
Before: `2026-10-2-g57dd411a`. After: `2026-11b-4-gba1e885b` (app_info: 2026-11b).

Image changes: acme 1.98->1.99, dockerapi 2.12->2.16, dovecot 2.3.21.1-2->-5,
netfilter 1.64->1.67, nginx 1.30.6-1->1.30.7-1, olefy 1.15->1.16, phpfpm 8.2.35-1->8.2.36-1,
postfix 3.10.12-1->3.10.13-1, postfix-tlspol 1.14.0->1.14.5, redis 7.4.11->7.4.12,
rspamd 4.2.1-1->4.2.3-2, sogo 5.12.12-1->5.12.13-1, unbound 1.26.1->1.26.2-1, watchdog 2.11->2.13.

## How it was driven
1. PBS backup from pve3: `vzdump 212 --storage pbs-tc3 --mode snapshot` (detached).
2. Mailcow native backup: `MAILCOW_BACKUP_LOCATION=<dir> ./helper-scripts/backup_and_restore.sh backup all`.
   The target directory must be world-writable (script refuses otherwise); we used
   `/root/patch-backups/<date>/native` (chmod 777) under a 700 parent. Also copied mailcow.conf,
   the override file, main.cf, data/assets/ssl and the DKIM redis keys.
3. `nohup ./update.sh -f > /root/mailcow-update.log` (`-f` = no questions). update.sh first
   refreshes `_modules` and exits 2 asking for a restart if they changed; run it a second time.
   (Running `--check` also refreshes `_modules`, so it can trigger this.)
4. Downtime of the mail containers was about 3-4 minutes.

## Gotchas
- **Local edit to a tracked file**: `data/conf/postfix/main.cf` carries extra `zen.spamhaus.org`
  postscreen_dnsbl_sites lines. update.sh commits local changes and merges with strategy `theirs`
  on conflict, so an upstream change in that hunk would silently drop them. They survived this
  update (verify with `grep -c spamhaus data/conf/postfix/main.cf`, expect 4). Back up main.cf first.
  Better long term: move into `data/conf/postfix/extra.cf`.
- **ClamAV is intentionally disabled** by `docker-compose.override.yml` (old `mailcow/clamd:latest`
  image with `sleep infinity`); update.sh pulled the new `ghcr.io/mailcow/clamd` image but the
  override still wins, and the old image cannot be removed while in use (harmless error in log).
- The override also caps dovecot `nproc`/`nofile` for the unprivileged LXC. The repo copy had lost
  this block; it was resynced to the deployed file.
- Web ports are 8080/8443 (Traefik/router front it); test locally with
  `curl -sk https://127.0.0.1:8443/ -H 'Host: mail.woodhead.tech'`.
- DKIM keys are redis keys `DKIM_PRIV_KEYS_woodhead.tech` / `DKIM_SELECTORS_woodhead.tech` (not a SQL table).
- Untracked `mailcow.conf.fresh` in the checkout is old and harmless.
- Do not change the CT's network config or reboot it (router forwards by MAC).

## Verification used
18 containers up, unbound healthy; SMTP banner on 25; verified TLS on 465/587/993; SOGo/UI/API
200 on 8443, public https://mail.woodhead.tech 301; queue empty; 4 mailboxes / 1 domain / 5 aliases
unchanged; cert (expires 2027-02-22) and DKIM keys byte-identical; local test mail
alerts@ -> clawbot-0@ delivered via LMTP to INBOX.

## Rollback
Restore CT 212 from the PBS backup taken 2026-12-13 07:38 UTC (`pbs-tc3`), done from the Proxmox
host (not while the router forward depends on the MAC changing: restore keeps the MAC from pct.conf).
Alternative inside the CT: `git reset --hard 57dd411a` in the checkout, `docker compose pull`,
`docker compose up -d`, then restore from `/root/patch-backups/mailcow-2026-12-13/native` if data
is affected. Update.sh itself keeps a diff backup in `update_diffs/`.
