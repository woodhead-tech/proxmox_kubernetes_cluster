# Immich upgrade runbook (v2.7.5 -> v3.4.2, 2026-12-13)

CT 230 on tower1 (192.168.86.55, immich.woodhead.tech). Compose: `/opt/immich/docker-compose.yml`
(repo: `ansible/files/immich/docker-compose.yml`). Library: NFS bind mount `/opt/immich/photos` (never touch).

## Path taken (two hops, each verified)
Sources: docs.immich.app/install/upgrading (VectorChord section), release notes v3.0.0, immich.app/blog/v3-migration.

1. Prep: PBS backup (`vzdump 230 --storage pbs-tc3 --mode snapshot`, finished 07:43 PST), stop server+ML containers
   (CT and NFS mount stay up), `pg_dumpall` + `pg_dump -Fc` to `/root/patch-backups/` in the CT, old image IDs saved there.
2. Hop 1 (still on v2.7.5, the last 2.x): v3 DROPS pgvecto.rs (`DB_VECTOR_EXTENSION=pgvecto.rs` errors), so first swap the
   DB image `tensorchord/pgvecto-rs:pg14-v0.2.0` -> `ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0`
   (same PG14, same `pgdata` volume, no dump/restore needed). Server migrates on start: creates the vchord extension and
   reindexes `clip_index` / `face_index` (about 1 min for 15k assets; logs say "do not restart").
3. Hop 2: server + ML to v3.4.2. v3 migrations run on start (~20 s) and the old `vectors` extension disappears.
4. No intermediate version needed; 2.7.5 -> 3.x is the supported path.

## Changes / gotchas
- Images are pinned by digest in the compose file; `IMMICH_VERSION` in `.env` is no longer read (it was `release`-style
  floating before, which would have jumped majors). Update tags AND digests together.
- `shm_size: 128mb` added for Postgres (matches upstream). The DB container is recreated once by this change.
- Removed env vars in v3 (not used here): `IMMICH_MACHINE_LEARNING_PING_TIMEOUT`, `MACHINE_LEARNING_PRELOAD__CLIP`,
  `MACHINE_LEARNING_PRELOAD__FACIAL_RECOGNITION`. ML needs an x86-64-v2 CPU (fine on tower1).
- Redis stays on 6.2-alpine (upstream moved to valkey 9; not required).
- Mobile app: compatible with current and prior major only, so upgrade the apps to a v3-era release. Legacy mobile timeline removed.
- Immich does not support downgrades, and after VectorChord do not go below v1.133.0.
- Pre-existing, unrelated: a nightly thumbnail job logs `Failed to decode DCT block` for one corrupt JPEG
  (asset id 0f4ff1e5-...); logged before the upgrade too.
- Do not stop/restart CT 230 or touch the NFS mount (TrueNAS nfsd deadlock). Compose stop/up inside the CT is fine.
- `make patch-docker-wednesday` runs `compose up -d --pull always`; digest pins keep it from moving versions.

## Verified (before -> after)
assets 15475, users 1, albums 3, faces 16366, people 976, smart_search 15473: identical. Extensions: `vectors 0.2.0` ->
`vchord 0.4.3` + `vector 0.8.1`. `/api/server/ping` ok and `/api/server/version` = 3.4.2 inside the CT and via https.

## Rollback
- Quick (DB not yet changed by v3 usage): not possible in place once v3 migrated the schema; restore instead.
- Restore from dump: `docker compose stop`; restore the old compose/env from `/root/patch-backups/*.v2.7.5`; start only the
  database (old pgvecto-rs image, or the vectorchord image which still contains pgvecto.rs) on an EMPTY volume; then
  `psql -U immich < immich-pgdumpall-v2.7.5.sql` (or `pg_restore -Fc`); start v2.7.5 images (IDs in `old-image-ids.txt`).
  Do not `docker volume rm` the existing pgdata: rename/keep it.
- Full: restore the CT from the PBS backup of 2026-12-13 (07:4x PST) via Proxmox (coordinate; the CT holds the NFS mount).
