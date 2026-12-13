# Consulting business decommission (2026-12-13)

Decision (Brandon): shut down all live consulting infrastructure to save money, keep every line of code so it can be
redeployed. AWS spend was about 7.5 USD/month, all from the stopped ShopStack demo server.

## What was removed (live)
- AWS (us-east-1): EC2 `tshirts-demo-shopstack` (t3.large, 40 GB gp3), its Elastic IP, security group and key pair; the skypups demo
  (CloudFront distribution, origin access control, S3 bucket `skypups-demo-woodhead`, ACM certificate, Lambda@Edge `skypups-demo-basic-auth`, IAM role, log groups).
- Cloudflare: Pages projects `consulting-site` (woodhead.tech + www) and `bladesbygio`; DNS for apex and www web CNAMEs, `tshirts-demo`
  (+ wildcard), `skypups` (+ ACM validation CNAME). Kept: MX, SPF and every homelab record.
- Homelab: Traefik routes `consulting.woodhead.tech`, `help.woodhead.tech`, `skypups.woodhead.tech`; containers `consulting-site` and `help-site` on
  the static-sites LXC 228 (images and build dirs removed); WireGuard `wg1` ShopStack hub config and keys on LXC 208 (hub was not running; `wg0` personal VPN untouched).
- GitHub: the consulting Pages deploy workflow is disabled (moved to `.github/workflows-disabled/`).

## What was kept (code)
`consulting-site/`, `help-site/`, `SHOPSTACK.md`, playbooks (`setup-consulting-site.yml`, `setup-wireguard-shopstack.yml`, `add-shopstack-peer.yml`,
`setup-shopstack-rotator.yml`), role `shopstack-rotator`, `ansible/files/wireguard/wg1.conf.j2`, Makefile targets, the disabled skypups route
(`ansible/files/traefik/disabled/skypups.yml`) and the skypups demo build (`archive/skypups-demo-site/`).

## Redeploy
1. Public site: create a Cloudflare Pages project `consulting-site`, move the workflow back to `.github/workflows/`, add repo secrets
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, add custom domains (apex + www), push to `consulting-site/**`.
2. consulting/help hostnames: re-add the services to `ansible/files/static-sites/docker-compose.yml` and routes to
   `ansible/files/traefik/dynamic/static-sites.yml` (see git history before this change), then `make` the static-sites and traefik targets.
3. ShopStack hub: `setup-wireguard-shopstack.yml` (regenerates the wg1 keys), router port-forward UDP 51821, then `make shopstack-add-peer`.
4. Demo server: recreate with the ShopStack playbooks (Elastic IP and 40 GB disk cost about 7 USD/month while it exists).
