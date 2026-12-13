# Sign in with Google (Authentik login source)

Authentik stays the broker (forwardAuth on the Traefik routes, Proxmox OIDC, groups and policies unchanged); Google only
replaces the password step. Local login stays enabled, `akadmin` (placeholder email) is the break-glass account.

## One-time Google setup (console.cloud.google.com, done by the owner)
1. APIs & Services > OAuth consent screen: user type External, app name `woodhead SSO`, authorized domain `woodhead.tech`,
   scopes `openid`, `email`, `profile` only. Leave publishing status **Testing** and add each allowed person's Google address as a
   test user: that is a second allowlist on Google's side.
2. Credentials > Create credentials > OAuth client ID > Web application, name `Authentik`, authorized redirect URI exactly
   `https://auth.woodhead.tech/source/oauth/callback/google/` (trailing slash). Copy the client id and secret.
3. Store them in Vaultwarden as a secure note `Google OAuth client (Authentik login)` with lines `client_id=...` and `client_secret=...`.
   Turn on 2-step verification (a passkey ideally) on every Google account that may sign in.

## Enable on the server
1. Add `GOOGLE_OAUTH_CLIENT_ID=` and `GOOGLE_OAUTH_CLIENT_SECRET=` to `/opt/authentik/.env` (mode 600, never git).
2. Deploy the compose change (worker gets the two variables) and copy `blueprints-optional/google.yaml` to `/opt/authentik/blueprints/`;
   the worker applies it within a minute (`docker compose logs worker | grep -i blueprint`).
3. Test in a private window: the login page shows "Sign in with Google"; sign in with a Google account whose email matches an Authentik user.
   A Google account with no matching Authentik user must be refused (no enrollment flow).

## Allowlist and lockout
- Matching is by email (`email_link`): a person can sign in only if an Authentik user exists with the same email as their Google account.
  Check the emails of the Authentik users (Directory > Users) before enabling. `akadmin` has a placeholder email so it never matches Google.
- Keep: local password for `akadmin`, SSH keys, Proxmox root. A Google lockout must not lock you out of the lab.
- Not covered by Google SSO (no OIDC support): Vaultwarden, TrueNAS, Plex, Home Assistant. They keep their own logins (most sit behind Authentik forwardAuth anyway).

## Rollback
Delete `/opt/authentik/blueprints/google.yaml`, remove the Google source in the Authentik admin UI (Directory > Federation & Social login), and detach it from the identification stage.
