# Wired-side LAN ping logger (pinglog)

Runs on the monitoring LXC (205, 192.168.86.25), deployed by `make monitoring`.
Pings the router, Traefik, pve1-3 and tower1 once a second and logs only loss and
replies slower than 50 ms to `/var/log/pinglog.log` (UTC). The file does not exist
until the first event.

## Use
- `ssh root@192.168.86.25 tail /var/log/pinglog.log`
- Compare timestamps to loop bursts: Prometheus `nest_lan_reflected_frames_total`
  (query_range, step 60). Loop bursts with no logged loss = harmless; logged loss with
  no burst = look elsewhere (client wifi, switch port, corosync link flaps).
- A client-side timeout with a clean log here = the client's own path (laptop wifi).

## Why
2026-12-14: pve1/tower1 timed out from a wifi laptop while the wired monitoring LXC saw
0% loss and the L2 loop counter was flat. This logger catches the next real drop with
timestamps. Related: Kanboard #262 (Nest MoCA L2 loop).
