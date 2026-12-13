# Proxmox VE single sign-on with Authentik (OpenID Connect)

Set up 2026-12-12 following https://integrations.goauthentik.io/hypervisors-orchestrators/proxmox-ve/.
Before this, `proxmox.woodhead.tech` was only wrapped in Authentik *forward auth* (proxy outpost) and Proxmox itself still asked for a local `root@pam` password.
Now Proxmox has a real OpenID realm `authentik`; `root@pam` and `monitoring@pve` are untouched.

## Authentik side (declarative, in git)
`ansible/files/authentik/blueprints/proxmox.yaml` creates, and the worker applies from `/blueprints/custom` (host `/opt/authentik/blueprints/`):
- OAuth2/OpenID provider **Proxmox VE**: confidential, client ID `proxmox`, redirect URI `https://proxmox.woodhead.tech` (strict), scopes `openid email profile`, signing key `authentik Self-signed Certificate`, **grant type `authorization_code` only**.
- Application slug `proxmox`, restricted by a policy binding to the group `authentik Admins`.
- The client secret is NOT in git: it is read with `!Env PROXMOX_OIDC_CLIENT_SECRET`, set in `/opt/authentik/.env` (mode 600), passed to the **worker only** by `docker-compose.yml`, and stored in Vaultwarden as the secure note **"Authentik OIDC client secret (Proxmox)"**.
- Gotcha: a provider created from a blueprint has an **empty `grant_types`** (the UI wizard fills defaults). Every authorize request then fails with `error=invalid_request` ("The request is otherwise malformed") and the log line `Invalid grant_type for provider`. Always set `grant_types` in blueprints.

## Proxmox side (cluster-wide, stored in `/etc/pve/domains.cfg`)
```
pveum realm add authentik --type openid \
  --issuer-url https://auth.woodhead.tech/application/o/proxmox/ \
  --client-id proxmox --client-key "<secret from Vaultwarden>" \
  --username-claim username --autocreate 1 --default 1 --comment "Authentik SSO"
pveum user add akadmin@authentik --email bwoodwar@gmail.com
pveum acl modify / --users akadmin@authentik --roles Administrator
pveum user add bwoodwar@authentik --email bwoodwar@gmail.com
pveum acl modify / --users bwoodwar@authentik --roles Administrator
```
The issuer must match the discovery document exactly (trailing slash included). On 2026-12-13 `authentik` was set as the **default** realm (`pveum realm modify authentik --default 1`) so the login dialog opens directly on Authentik SSO (`root@pam` remains selectable via the realm dropdown). `akadmin@authentik` (the account used for Authentik logins) and `bwoodwar@authentik` both have the `Administrator` role on `/`.
Users are created as `<authentik username>@authentik`; auto-created users have no permissions until you grant a role (`pveum user add ...` first, then `pveum acl modify`).

## Verification that was done
- Discovery document reachable from the node, issuer matches, claims include `preferred_username`.
- Proxmox's own `POST /api2/json/access/openid/auth-url` returns an Authentik URL with `client_id=proxmox`; Authentik sends an anonymous request into its login flow (page loads); a wrong `redirect_uri` is refused with "Redirect URI Error"; the token endpoint rejects a wrong secret.
- The client secret hash matches in Vaultwarden, the Authentik database and Proxmox's realm.
- Not verifiable without a browser session: the actual password login. Log in once as `bwoodwar` via the **authentik** realm.

## Forward auth on the route
The Traefik route `proxmox.yml` still has the `authentik@file` forward-auth middleware, so the hypervisor UI is gated by Authentik even before Proxmox's own login (and SSO makes this one extra redirect, not a second password). Removing it would expose Proxmox's login page to the internet with only a password-based realm; if you remove it, keep `lan-only` or require the OIDC realm only.
API clients (Terraform, pve-exporter, scripts) use the node IPs directly with API tokens and are not affected.

## Rollback
`pveum realm delete authentik` (the user and ACL entries for `@authentik` can be deleted with `pveum user delete` / `pveum acl delete`). In Authentik, delete the file `blueprints/proxmox.yaml` on the host and the application/provider in the admin UI. `root@pam` is never touched.
