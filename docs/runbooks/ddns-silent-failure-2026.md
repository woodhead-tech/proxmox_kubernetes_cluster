# Postmortem: DDNS updater failed silently (Jul to Nov 2026)

Blameless. Status: root cause very likely identified, detection and prevention added.

## Impact
The Cloudflare DDNS cron on pve1 (`cloudflare-ddns`, every 5 minutes) stopped updating DNS for
roughly four months. Nothing alerted. Public names kept pointing at whatever IP was last written,
so any change of the ISP-assigned address would have taken `*.woodhead.tech`, mail and WireGuard
offline with no warning.

## Detection
Found by hand, not by monitoring. There was no alert, no metric, no heartbeat and no external
check that the DNS record matched the public IP.

## Root cause (likely)
`debug()` in `scripts/ddns/cloudflare-ddns.sh` was written as:

    debug() { [[ "${VERBOSE}" == "true" ]] && log "DEBUG: $*"; }

With `VERBOSE=false` (how cron runs it) the test is false, so the function returns 1. The script
runs under `set -euo pipefail`, so the first bare `debug ...` call terminated it with exit 1, after
the public IP lookup and before any DNS work or logging. Output was piped to `logger`, and the
script printed nothing, so syslog stayed empty too.

Evidence:
- Reproduced in isolation: the function exits a `set -e` script with status 1 and no output.
- The copy deployed on pve1 has the fixed form with a comment describing exactly this failure;
  its state file was last written 2026-11-25. The fix was applied on the host and never committed.
- The committed script still contained the bug until this change, so a `make ddns` would have
  reinstalled it.

Not established: what changed in July to make the job stop working (the bug had been in the
repository since the first commit), and which version was deployed when it stopped.

## Contributing factors
- No heartbeat: a job that does nothing looks identical to a job with nothing to do.
- Success was silent by design, so "no log lines" could not be told apart from "not running".
- Fix applied on the host only; deployed and committed scripts drifted apart.
- `make ddns` and cron on a single host (pve1) with no failover.

## What went well
The deployed fix carried a clear comment explaining the failure, which made this reconstruction possible.

## Action items
- [x] Commit the `debug()` fix so a redeploy cannot reintroduce it.
- [x] Add an optional healthchecks.io heartbeat to the script (`HC_PING_URL`): `/start`, success on
      every exit 0 including the "IP unchanged" path, `/fail` on any error. Heartbeat failures never change
      the script's exit status.
- [x] Create the healthchecks.io check (`cloudflare-ddns`: 5 minute period, 10 minute grace), store the
      ping URL in Vaultwarden, and deploy it: `make ddns` reads the URL from Vaultwarden and writes
      `HC_PING_URL` into `/etc/ddns/cloudflare.env`. Done 2026-12-12; the check reports up from the cron's pings.
- [ ] Add a drift check: compare the Cloudflare record to the public IP, not just the local state file.
- [ ] Consider running the updater somewhere that survives pve1 being down.

## Lesson
Monitor for the absence of success, not only for the presence of errors. A quiet script is not a
healthy script.
