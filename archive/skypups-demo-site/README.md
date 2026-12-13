# Sky Pups Treats demo site (archived 2026-12-13)

Static Astro build output of the consulting demo for Sky Pups Treats. It was served from S3 behind CloudFront
(`skypups.woodhead.tech`); the AWS resources (CloudFront distribution E1V3H04DHFW2IZ, bucket `skypups-demo-woodhead`,
origin access control, ACM certificate) and the DNS records were deleted on 2026-12-13 because the engagement is over.
Only this build output exists (no source repo), so it is kept here. To redeploy: upload the contents to a bucket,
front it with CloudFront or Cloudflare Pages, and restore `ansible/files/traefik/disabled/skypups.yml` if a redirect is wanted.
The proposal page source stays in `consulting-site/src/pages/proposals/skypups.astro`.
