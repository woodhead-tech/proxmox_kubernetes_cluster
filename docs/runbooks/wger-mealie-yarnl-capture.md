# wger, Mealie and Yarnl: compose files captured into git (2026-12-13, Kanboard #291)

## What was wrong

wger (CT 231, .58), Mealie (CT 232, .61) and Yarnl (CT 233, .62) ran from Docker Compose files that
existed only on their hosts, with floating tags (`:latest`, `:stable`, `postgres:16-alpine`). They
were not in git, not pinned and not reproducible.

## What was captured

The deployed files were copied unchanged except that every image is now pinned by index digest
(`name:tag@sha256:...  # version`). The digests are the images that were already running, so no image
changed; only the image reference in the compose file did (containers were recreated once).

| Stack | Repo path | Running images (digest pinned) |
|-------|-----------|--------------------------------|
| wger | `ansible/files/wger/` (compose, `services/`, `config/nginx.conf`, `config/redis.conf`, `config/prod.env.example`) | wger/server 2.7.0a2 (web, celery_worker, celery_beat), nginx 1.30.4, powersync-service 1.24.0, redis 8.10.1, postgres 15.19 |
| Mealie | `ansible/files/mealie/docker-compose.yml` | mealie v3.33.0 |
| Yarnl | `ansible/files/yarnl/docker-compose.yml`, `env.example` | yarnl 0.11.6, postgres 16 (alpine, built 2026-12-08) |

Playbooks: `ansible/playbooks/setup-wger.yml`, `setup-mealie.yml`, `setup-yarnl.yml`.

## Secrets (never in git)

No compose file contained an inline secret; all three already read secrets from files on the host.

- wger: `/opt/wger/config/prod.env` (mode 0600 recommended). Needs `SECRET_KEY`, `JWT_PUBLIC_KEY`,
  `JWT_PRIVATE_KEY`, `CELERY_FLOWER_PASSWORD`, `POSTGRES_PASSWORD`, and the passwords embedded in
  `PS_STORAGE_PG_URI` and `PS_DATABASE_URI`. Template with all non-secret values:
  `ansible/files/wger/config/prod.env.example`.
- Yarnl: `/opt/yarnl/.env` with `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `ADMIN_USERNAME`,
  `ADMIN_PASSWORD`, `TZ`. Template: `ansible/files/yarnl/env.example`.
- Mealie: none.

The real values currently exist only on the CTs (and in the PBS backups). Copy them into Vaultwarden;
the playbooks fail early if the file is missing and never overwrite it.

## wger version warning

The running image is `wger/server` revision `f03c1dd9b267` (2026-08-20), which reports wger
**2.7.0a2** (`pip show wger`). It is a snapshot of upstream `master`: 203 commits after the `2.6` tag
and 193 commits before the `2.7` release tag (2026-09-06). No Docker Hub tag corresponds to it
(`2.7.0-alpha1` is 2026-08-11, `2.7.0-alpha2` 2026-09-02), so the digest is the only exact reference.
The image label `org.opencontainers.image.version=latest` is meaningless.

`wger/server:latest` now points at a **2.8.0-dev** build (`2.8.0-dev.6`, 2026-12-10). Never pull or
`make patch-docker` this stack on `:latest`. Moving to the stable `2.7` release is a separate,
deliberate upgrade (back up first; migrations run on start with `DJANGO_PERFORM_MIGRATIONS=True`).
`ansible/playbooks/patch-docker.yml` pulls `latest` images: exclude these stacks or it will undo the pin.

## Verification done on 2026-12-13

Each stack was backed up with it stopped, recreated from the pinned file, and checked. Container
image IDs after were identical to before for all 7 + 1 + 2 containers.

- wger: all containers healthy; `/api/v2/version/` returns `2.7.0a2` through nginx on port 80;
  102 tables, 1 user, 227 migrations, 986 exercises, same as before and as in the dump; powersync
  liveness 200; celery `inspect ping` 1 node online; no migrations applied; no errors in logs.
- Mealie: `GET /api/app/about` 200 (v3.33.0); sqlite 70 tables, 1 user, 0 recipes, unchanged.
- Yarnl: `GET /` 200; 16 tables, unchanged; "Admin user already exists" in the log.

## Redeploy

```
cd ansible
ansible-playbook -i inventory/hosts.yml playbooks/setup-wger.yml
ansible-playbook -i inventory/hosts.yml playbooks/setup-mealie.yml
ansible-playbook -i inventory/hosts.yml playbooks/setup-yarnl.yml
```

Prerequisite: inventory groups `wger`, `mealie`, `yarnl` (see the PR description for the lines to add).
Probes: wger `http://localhost:80/api/v2/version/`, Mealie `http://localhost:80/api/app/about`
(container port 9000), Yarnl `http://localhost:80/`.

## Rollback

Images did not change, so rolling back is restoring the old compose files and, if data was damaged,
the backups in `/root/patch-backups` inside each CT (all taken with the stack stopped):

- wger: `wger-db-2026-12-13.sql` (pg_dump), `wger-volumes-2026-12-13.tgz` (media, static, celery-beat
  volumes), `wger-opt-2026-12-13.tgz` (the old `/opt/wger`, including the old compose files),
  `wger-images-before-2026-12-13.txt` (old image IDs).
  The wger dump is 2.0 GB (the DB is 3.1 GB, mostly ingredients): CT 231 has ~6.8 GB free on `/`, so
  prune old dumps before taking the next one.
- Mealie: `mealie-data-2026-12-13.tgz` (volume dir), `mealie-opt-2026-12-13.tgz`,
  `mealie-images-before-2026-12-13.txt`.
- Yarnl: `yarnl-dbfull-2026-12-13.sql` (pg_dumpall), `yarnl-users-2026-12-13-full.tgz`,
  `yarnl-opt-2026-12-13.tgz`, `yarnl-images-before-2026-12-13.txt`.
- A PBS snapshot of each CT (storage `pbs-tc3`) was taken on 2026-12-13 before the change.

To restore only the compose files: `tar -xzf <name>-opt-2026-12-13.tgz -C /opt` then `docker compose up -d`.
