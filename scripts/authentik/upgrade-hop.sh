#!/bin/sh
# hop.sh <tag>   (runs INSIDE the authentik CT; no nested quoting)
# One Authentik upgrade hop. Exit codes: 11 dump failed, 12 pull failed, 13 wrong architecture (compose untouched),
# 14 server crash-looping after recreate, 15 not ready in time. Nothing secret is printed.
tag="$1"
[ -n "$tag" ] || { echo "usage: hop.sh <tag>"; exit 2; }
cd /opt/authentik || exit 2
mkdir -p /root/patch-backups; chmod 700 /root/patch-backups
# The dump holds the whole authentik database (users, tokens, hashed passwords): never create it world-readable, even for the
# instant between the redirect creating the file and the chmod below.
umask 077

echo "[1] dump"
docker exec authentik-postgres pg_dump -U authentik -Fc authentik > "/root/patch-backups/authentik-before-${tag}.dump" || { echo "dump failed"; exit 11; }
chmod 600 "/root/patch-backups/authentik-before-${tag}.dump"
echo "    $(du -h "/root/patch-backups/authentik-before-${tag}.dump" | cut -f1)"
cp -a docker-compose.yml "/root/patch-backups/authentik-compose-before-${tag}.yml"

echo "[2] pull amd64 and verify architecture BEFORE changing anything"
docker pull --platform linux/amd64 "ghcr.io/goauthentik/server:${tag}" >/dev/null 2>&1 || { echo "pull failed"; exit 12; }
arch=$(docker image inspect "ghcr.io/goauthentik/server:${tag}" --format '{{.Architecture}}')
[ "$arch" = "amd64" ] || { echo "WRONG ARCHITECTURE: $arch (compose untouched)"; exit 13; }
echo "    arch ok: $arch, disk free $(df -h / | awk 'NR==2{print $4}')"

echo "[3] set tag on server+worker and recreate"
sed -i -E "s#(ghcr.io/goauthentik/server:)[0-9]+[.][0-9]+[.][0-9]+#\1$tag#g" docker-compose.yml
echo "    lines on $tag: $(grep -c "server:$tag" docker-compose.yml)"
docker compose up -d --remove-orphans >/dev/null 2>&1

echo "[4] wait for ready (bails early if the server crash-loops)"
i=0
while [ $i -lt 72 ]; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 http://127.0.0.1:9000/-/health/ready/)
  if [ "$code" = 200 ] || [ "$code" = 204 ]; then break; fi
  rc=$(docker inspect -f '{{.RestartCount}}' authentik-server 2>/dev/null)
  if [ "${rc:-0}" -ge 3 ]; then echo "SERVER CRASH-LOOPING (restarts=$rc)"; docker logs --tail 12 authentik-server 2>&1 | cut -c1-200; exit 14; fi
  i=$((i+1)); sleep 10
done
if [ "$code" != 200 ] && [ "$code" != 204 ]; then echo "NOT READY after 12 min (last code $code)"; docker logs --tail 12 authentik-server 2>&1 | cut -c1-200; exit 15; fi

echo "[5] verify"
echo "    server image: $(docker inspect authentik-server --format '{{.Config.Image}}') | version label: $(docker inspect authentik-server --format '{{index .Config.Labels "org.opencontainers.image.version"}}')"
echo "    ready: $code | worker: $(docker ps --filter name=authentik-worker --format '{{.Status}}')"
echo "    error-level log lines in last 10m: $(docker logs --since 10m authentik-server 2>&1 | grep -ciE '"level": ?"(error|critical)"|migration inconsistency|traceback')"
docker image prune -af >/dev/null 2>&1
echo "    disk free after prune: $(df -h / | awk 'NR==2{print $4}')"
echo "HOP $tag OK"
