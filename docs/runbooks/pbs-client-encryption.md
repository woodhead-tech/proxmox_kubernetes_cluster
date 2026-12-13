# PBS Client-Side Backup Encryption (Kanboard #298)

Client-side encryption was enabled on Proxmox VE storage `pbs-tc3` on 2026-12-13. Every backup written to `pbs-tc3` from
this point onward is encrypted on the Proxmox node before leaving for PBS (`CT 223`). Existing unencrypted snapshots remain
readable without the key.

## Key details
- **Proxmox cluster path:** `/etc/pve/priv/storage/pbs-tc3.enc` (`-rw-------`, replicated across all 4 Proxmox nodes via pmxcfs)
- **Fingerprint:** `4a:bc:fd:59:bb:97:0d:9e:ff:4b:21:19:1e:c6:d0:5c:55:df:d6:34:f3:4e:f8:02:16:84:d1:fa:41:11:8e:c7`
- **Vaultwarden copy:** Secure note `PBS client encryption key (pbs-tc3)`
- **Nightly offsite kit:** Automatically included in `/etc/pve` inside the GPG-encrypted nightly rebuild kit on `pve1`.
- **Offline USB copy:** Staged locally at `~/PROJECT_PLANS/backup-offsite/usb-staging/3-pbs-client-encryption-key.enc` (mode `0600`)
  to be copied onto the LUKS2 `OFFLINE-SECRETS` USB stick (shred the staging file after copying).

> Without this key, any encrypted PBS backup taken on or after 2026-12-13 cannot be decrypted or restored.

## Restoring the key on a fresh Proxmox cluster
```bash
# Copy the key file from Vaultwarden or the OFFLINE-SECRETS USB stick to /tmp/pbs-tc3.enc (mode 600), then:
pvesm set pbs-tc3 --encryption-key "$(cat /tmp/pbs-tc3.enc)"
shred -u /tmp/pbs-tc3.enc
```

## Verification
Inspect the newest backup manifest on PBS (`CT 223`):
```bash
pct exec 223 -- bash -c 'ls -dt /mnt/pbs-backup/pbs/ct/228/* | head -n 1 | xargs -I{} grep -oE "\"crypt-mode\":\"[^\"]+\"" {}/index.json | sort -u'
# Expect: "crypt-mode":"encrypt"
```

## Rollback (stop encrypting future backups)
```bash
# Does NOT delete the key file unless removed manually; existing encrypted backups still need the key to restore.
pvesm set pbs-tc3 --delete encryption-key
```
Backup of pre-encryption storage config: `pve1:/root/patch-backups/storage.cfg.pre-pbs-enc-20261213`.
