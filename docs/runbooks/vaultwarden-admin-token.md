# Vaultwarden admin token (Argon2id)

`ADMIN_TOKEN` in `/opt/vaultwarden/.env` is an **Argon2id PHC hash**, not the plaintext token (hashed 2026-12-17;
Vaultwarden logs a warning when it is plaintext). You still type the **plaintext** token at `https://vault.woodhead.tech/admin`.

Vaultwarden items (secure notes):
- `Vaultwarden Admin Token`: the plaintext token (what you type at `/admin`). Never deployed.
- `Vaultwarden admin hash (Argon2id)`: the PHC hash that `make vaultwarden` deploys (`VAULTWARDEN_ADMIN_TOKEN_HASH`).
  Keep the names distinct: `bw get` matches by substring, so a name that contains the other one makes the lookup ambiguous.

## Rotate the token
```bash
tok=$(openssl rand -base64 48)                       # new plaintext token
salt=$(openssl rand -base64 16 | tr -d '/+=' | cut -c1-16)
hash=$(printf '%s' "$tok" | argon2 "$salt" -id -k 19456 -t 2 -p 1 -l 32 -e)   # OWASP preset; password via stdin, not argv
# 1. save BOTH to Vaultwarden first (plaintext note + hash note), 2. then deploy:
BW_SESSION=$(bw unlock --raw) make vaultwarden
```
`vaultwarden hash --preset owasp` inside the container does the same but prompts for the password on a tty.

## Gotchas
- The hash contains `$`, so `.env` must keep it **single-quoted** (`ADMIN_TOKEN='$argon2id$...'`); unquoted, compose
  interpolates it and the admin login silently fails. Verify with
  `docker exec vaultwarden printenv ADMIN_TOKEN | sha256sum` against the vault note.
- Repeated wrong tokens hit the admin rate limit (HTTP 429) for a few minutes.
- The playbook refuses a value that does not start with `$argon2id$`, so a plaintext token cannot be deployed by accident.
