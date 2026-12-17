# TrueNAS SMB for Libby's laptop (Kanboard #305)

Set up 2026-12-17. TrueNAS (VM 300, 192.168.86.40) has no SSH, so everything is done through the
REST API. Re-apply or repair with `BW_SESSION=... scripts/truenas/setup-smb-libby.sh` (idempotent).

## What exists
- User `libby` (SMB only, nologin). Password only in Vaultwarden item "TrueNAS SMB - libby".
- User `bwoodwar` (Brandon, same SMB-only setup; password in Vaultwarden item "TrueNAS SMB - bwoodwar"). Both users are in `family`.
- Group `family` (libby and bwoodwar are members). Add other SMB users here for `family-shared` write access.
- Datasets `tank/libby` (0700 libby) and `tank/family-shared` (0770 family).
- Shares, all restricted to 192.168.86.0/24, no guest, access-based enumeration on:

| Share | Path | Mode |
|-------|------|------|
| libby | /mnt/tank/libby | read/write, private |
| family-shared | /mnt/tank/family-shared | read/write |
| photos | /mnt/tank/media/immich | read-only (raw Immich storage, includes thumbs/) |
| media-movies, media-tv, media-music, media-books | /mnt/tank/media/<name> | read-only |

Deliberately not shared: `adult`, `downloads`, `pxe`, `booth`, `.remux-backup`, `STLs`.

## Gotchas
- A share with `purpose: DEFAULT_SHARE` silently resets `ro` and `hostsallow` on every save. Use `NO_PRESET`.
- `setperm` rejects a 4-digit mode like `2770` (valid range 000-777).
- `*.woodhead.tech` does not resolve on the LAN yet (router DNS gap), so clients use `192.168.86.40`.
- `family-shared` has no setgid bit (setperm rejects it), so the share sets `valid users = @family`,
  `force group = +family` and forced 0660/0770 modes. Without that, files libby creates would be
  `libby:libby` and other `family` members could not edit them. Only `family` members can connect;
  the `+` matters: a plain `force group` would hand the group to non-members too.
- The script sends credentials via a curl config fd and stdin, so they never appear in process arguments.
- SMB does not touch nfsd, so enabling it does not interact with the NFSv4 client-disconnect hands-off rule.

## Verify
```bash
smbclient -L 192.168.86.40 -A <authfile> -g | grep ^Disk        # lists the 7 shares
smbclient //192.168.86.40/media-movies -A <authfile> -c 'mkdir t'  # must be NT_STATUS_ACCESS_DENIED
```

## Roll back
Stop and disable `cifs` (`PUT /service/id/cifs {"enable":false}` + `POST /service/stop {"service":"cifs"}`), delete the shares
in Shares > SMB, then optionally delete `tank/libby`, `tank/family-shared`, user `libby` and group `family`.

## Client side
Libby's Windows laptop is bootstrapped from `~/Workspace/libby_configs` (not in this repo); see its
`bootstrap/CLAUDE-SETUP-PROMPT.md`.
