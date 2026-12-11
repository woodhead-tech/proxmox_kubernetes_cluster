# alertmind decommission (2026-12-11)

## What it was
AI alert triage service on the monitoring LXC (192.168.86.25, container `alertmind`,
port 8086, `alertmind.woodhead.tech` behind Authentik). Alertmanager posted warning and
critical alerts to it; it triaged them with the Claude API and notified via Discord and
Twilio WhatsApp. It was deployed separately with `make alertmind` and was not part of
`make monitoring`.

## Why it was removed
- Anthropic API credits were exhausted and no further API tokens are being provided, so
  every alert failed triage (`credit balance is too low`).
- The Twilio WhatsApp notifier was returning HTTP 400 on every alert.
- Alertmanager routed to alertmind as a side channel, but at the time of removal it was the
  only receiver Alertmanager had besides `null`; Discord delivery is now direct from
  Alertmanager (see commit 8f0f989).

## What was removed
- `alertmind` service from `ansible/files/monitoring/docker-compose.yml`
- alertmind route and receiver from `alertmanager.yml.j2`
- `make alertmind` target and `ansible/playbooks/setup-alertmind.yml`
- Traefik route `ansible/files/traefik/dynamic/alertmind.yml`
- references in `CLAUDE.md`, `docs/RUNBOOK.md`, `docs/DOMAIN-MAP.md`, `docs/ARCHITECTURE.md`

Kept on purpose: `twilio-relay` (used by the glucose alert path, separate from alertmind)
and the portfolio/blog content that describes alertmind as a project.

## Manual cleanup that the deploy does not do
`make traefik` only copies route files, it never deletes them, so removing
`alertmind.yml` from the repo leaves it live on the Traefik host. It was removed by hand on
2026-12-11 (backup at `/root/decom-backup/alertmind.yml.2026-12-11` on the Traefik host).
`alertmind.woodhead.tech` now behaves like any unknown host.

## Left on the monitoring LXC
`/opt/monitoring/alertmind/` (Go source and build context) and `/opt/monitoring/alertmind.env`
(credentials) were not deleted by the deploy. Remove them when the credentials are no
longer wanted.

## Restoring it
`git revert` the decommission commit, then `make alertmind ANTHROPIC_API_KEY=...`, then
`make traefik` to bring the route back. The Go source lives in the separate alertmind repo.
