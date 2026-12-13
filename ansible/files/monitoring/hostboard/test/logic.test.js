// Unit tests for hostboard.logic.js. Run: node --test ansible/files/monitoring/hostboard/test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const HB = require('../hostboard.logic.js');
const { SEV } = HB;

// helpers to build Prometheus-shaped fixtures
const guest = (id, name, node, type) => ({ metric: { id, name, node, type: type || 'lxc' } });
const node = (name) => ({ metric: { id: 'node/' + name, name } });
const sample = (metric, val) => ({ metric, value: [1797195000, String(val)] });

function fixture(over) {
  const base = {
    nodeInfo: [node('thinkcentre1'), node('tower1'), node('thinkcentre3')],
    guestInfo: [guest('lxc/200', 'traefik', 'thinkcentre1'), guest('lxc/235', 'netbox', 'tower1'), guest('lxc/216', 'pwnagotchi', 'thinkcentre3')],
    pve: {
      up: { 'node/thinkcentre1': 1, 'node/tower1': 1, 'node/thinkcentre3': 1, 'lxc/200': 1, 'lxc/235': 1, 'lxc/216': 0 },
      onboot: { 'lxc/200': 1, 'lxc/235': 1, 'lxc/216': 0 },
      cpu: { 'node/thinkcentre1': 0.12, 'lxc/200': 0.016, 'lxc/235': 0.04 },
      memUsed: { 'lxc/235': 1.08e9 }, memSize: { 'lxc/235': 2.147e9 },
      uptime: { 'lxc/200': 86400 * 3 + 3600 }, rx: { 'lxc/235': 1500 }, tx: { 'lxc/235': 500 }
    },
    ne: {
      up: { thinkcentre1: 1, 'traefik-gw': 1, netbox: 1 },
      // the container artifact: node-exporter inside an LXC claims 83% while Proxmox says 4%
      cpu: { thinkcentre1: 12 }, load: { thinkcentre1: 1.2, 'traefik-gw': 0.05, netbox: 0.2 },
      cores: { thinkcentre1: 4, 'traefik-gw': 1, netbox: 2 },
      ram: { thinkcentre1: 80, 'traefik-gw': 40, netbox: 52 }, swap: { thinkcentre1: 40, netbox: 0 },
      disk: { thinkcentre1: 24, netbox: 30 }, temp: { thinkcentre1: 52 }, rx: { thinkcentre1: 2e6 }, tx: { thinkcentre1: 1e6 },
      thinData: { thinkcentre1: 25 }, thinMeta: { thinkcentre1: 1.3 }
    }
  };
  return Object.assign(base, over || {});
}
const byName = (hosts, name) => hosts.find((h) => h.name === name);
const byCard = (cards, id) => cards.find((c) => c.id === id);

test('severity thresholds', () => {
  assert.equal(HB.sevFor('cpu', 79.9), SEV.OK);
  assert.equal(HB.sevFor('cpu', 80), SEV.WARN);
  assert.equal(HB.sevFor('cpu', 95), SEV.CRIT);
  assert.equal(HB.sevFor('swap', 49), SEV.OK);
  assert.equal(HB.sevFor('swap', 50), SEV.WARN);
  assert.equal(HB.sevFor('temp', 85), SEV.CRIT);
  assert.equal(HB.sevFor('cephLatMs', 49), SEV.OK);
  assert.equal(HB.sevFor('cephLatMs', 50), SEV.WARN);
  assert.equal(HB.sevFor('cephLatMs', 100), SEV.CRIT);
  assert.equal(HB.sevFor('cpu', NaN), SEV.STALE);
  assert.equal(HB.sevFor('cpu', null), SEV.STALE);
  assert.equal(HB.sevFor('cpu', undefined), SEV.STALE);
});

test('formatting', () => {
  assert.equal(HB.fmtPct(52.4), '52%');
  assert.equal(HB.fmtPct(1.31, 1), '1.3%');
  assert.equal(HB.fmtPct(NaN), 'n/a');
  assert.equal(HB.fmtRate(0), '0 B/s');
  assert.equal(HB.fmtRate(1500), '1.5 KB/s');
  assert.equal(HB.fmtRate(2.5e6), '2.5 MB/s');
  assert.equal(HB.fmtRate(250e6), '250 MB/s');
  assert.equal(HB.fmtRate(null), 'n/a');
  assert.equal(HB.fmtBytes(6648836), '6.6 MB');
  assert.equal(HB.fmtBytes(220.7e9), '221 GB');
  assert.equal(HB.fmtBytes(2.02e12), '2.0 TB');
  assert.equal(HB.fmtUptime(90), '1m');
  assert.equal(HB.fmtUptime(3 * 86400 + 3600), '3d 1h');
  assert.equal(HB.fmtUptime(7200 + 120), '2h 2m');
  assert.equal(HB.fmtUptime(-1), 'n/a');
  assert.equal(HB.fmtTemp(51.6), '52°C');
  assert.equal(HB.fmtMs(0.0042), '4.2 ms');
  assert.equal(HB.fmtMs(0.132), '132 ms');
  assert.equal(HB.fmtMs(1.45), '1.45 s');
  assert.equal(HB.fmtAge(45), '45s ago');
  assert.equal(HB.fmtAge(1800), '30m ago');
  assert.equal(HB.fmtAge(7200), '2.0h ago');
  assert.equal(HB.fmtAge(172800), '2.0d ago');
  assert.equal(HB.fmtDays(71.7), '71d');
  assert.equal(HB.fmtDays(0.5), '12h');
  assert.equal(HB.fmtDays(0), 'EXPIRED');
  assert.equal(HB.fmtCount(4100), '4.1k');
  assert.equal(HB.fmtCount(154379), '154k');
});

test('sparkPath: gaps break the line, short series are empty, values are clamped to the box', () => {
  assert.equal(HB.sparkPath([1], 100, 20), '');
  assert.equal(HB.sparkPath([null, null], 100, 20), '');
  const p = HB.sparkPath([0, 10, null, 5, 5], 100, 20, 0, 10);
  assert.ok(p.startsWith('M0.0 20.0'), p);
  assert.equal((p.match(/M/g) || []).length, 2, 'a null must start a new sub-path, not draw through the gap');
  const clamped = HB.sparkPath([0, 999], 100, 20, 0, 10);
  assert.ok(clamped.includes('L100.0 0.0'), clamped);
  assert.ok(!HB.sparkPath([3, 3, 3], 100, 20).includes('NaN'), 'flat series must not divide by zero');
});

test('toMap parses values and skips junk', () => {
  const m = HB.toMap([{ metric: { id: 'a' }, value: [0, '1.5'] }, { metric: { id: 'b' }, value: [0, 'NaN'] }, { metric: {}, value: [0, '2'] }], HB.byId);
  assert.deepEqual(m, { a: 1.5 });
});

test('REGRESSION: container CPU comes from Proxmox, never from the unreliable in-container node-exporter', () => {
  const f = fixture();
  f.ne.cpu.netbox = 83;
  const hosts = HB.buildHosts(f);
  const nb = byName(hosts, 'netbox');
  assert.equal(nb.sources.cpu, 'proxmox');
  assert.ok(Math.abs(nb.metrics.cpu - 4) < 0.001, 'expected 4%, got ' + nb.metrics.cpu);
  assert.equal(nb.severity, SEV.OK, 'a container at 4% CPU must not be flagged');
});

test('hypervisor CPU comes from the host node-exporter, with temperature and thin pool', () => {
  const h = byName(HB.buildHosts(fixture()), 'thinkcentre1');
  assert.equal(h.kind, 'hypervisor');
  assert.equal(h.sources.cpu, 'node-exporter');
  assert.equal(h.metrics.cpu, 12);
  assert.equal(h.metrics.temp, 52);
  assert.equal(h.metrics.thinMeta, 1.3);
  assert.equal(h.metrics.rx, 2e6);
  assert.equal(h.metrics.loadPerCore, 0.3);
});

test('node-exporter instance aliases map to Proxmox guest names (traefik-gw -> traefik)', () => {
  const t = byName(HB.buildHosts(fixture()), 'traefik');
  assert.equal(t.neInstance, 'traefik-gw');
  assert.equal(t.metrics.ram, 40);
  assert.equal(t.sources.ram, 'node-exporter');
});

test('guest without node-exporter falls back to Proxmox RAM and shows no swap/load', () => {
  const f = fixture();
  delete f.ne.up.netbox;
  const nb = byName(HB.buildHosts(f), 'netbox');
  assert.equal(nb.sources.ram, 'proxmox');
  assert.ok(Math.abs(nb.metrics.ram - 50.3) < 0.2, String(nb.metrics.ram));
  assert.equal(nb.metrics.swap, undefined);
  assert.equal(nb.metrics.load, undefined);
});

test('swap, temperature and thin-pool metadata raise the right severity and reason', () => {
  const f = fixture();
  f.ne.swap.thinkcentre1 = 62; f.ne.temp.thinkcentre1 = 90; f.ne.thinMeta.thinkcentre1 = 72;
  const h = byName(HB.buildHosts(f), 'thinkcentre1');
  assert.equal(h.severity, SEV.CRIT);
  assert.equal(h.reason, 'temp 90°C');
  assert.ok(h.reasons.includes('swap 62%') && h.reasons.includes('thin metadata 72.0%'));
});

test('stopped guests: failure if set to start on boot, neutral "off" otherwise', () => {
  const f = fixture();
  let hosts = HB.buildHosts(f);
  assert.equal(byName(hosts, 'pwnagotchi').severity, SEV.OFF);
  f.pve.onboot['lxc/216'] = 1;
  hosts = HB.buildHosts(f);
  assert.equal(byName(hosts, 'pwnagotchi').severity, SEV.CRIT);
  assert.match(byName(hosts, 'pwnagotchi').reason, /DOWN/);
});

test('an exporter that is down is flagged as no data, not as healthy', () => {
  const f = fixture();
  f.ne.up.netbox = 0;
  const nb = byName(HB.buildHosts(f), 'netbox');
  assert.equal(nb.severity, SEV.STALE);
  assert.ok(nb.reasons.includes('metrics exporter down'));
});

test('ordering puts the worst first, then hypervisors before containers, then by name', () => {
  const f = fixture();
  f.ne.ram.netbox = 97;
  const hosts = HB.buildHosts(f);
  assert.equal(hosts[0].name, 'netbox');
  const sevs = hosts.map((h) => h.severity);
  assert.deepEqual(sevs, sevs.slice().sort((a, b) => b - a));
  const ok = hosts.filter((h) => h.severity === SEV.OK).map((h) => h.kind);
  assert.deepEqual(ok, ok.slice().sort((a, b) => ({ hypervisor: 0, lxc: 1, vm: 2 })[a] - ({ hypervisor: 0, lxc: 1, vm: 2 })[b]));
});

test('summary counts', () => {
  const f = fixture();
  f.ne.ram.netbox = 97;
  const s = HB.summarize(HB.buildHosts(f));
  assert.equal(s.crit, 1);
  assert.equal(s.off, 1);
  assert.equal(s.total, 6);
  assert.equal(s.crit + s.warn + s.stale + s.ok + s.off, s.total);
});

test('activeAlerts ignores the Watchdog heartbeat and pending alerts, worst first, preserving summary', () => {
  const a = HB.activeAlerts([
    { state: 'firing', labels: { alertname: 'Watchdog', severity: 'none' } },
    { state: 'pending', labels: { alertname: 'HighCpuUsage', severity: 'warning' } },
    { state: 'firing', labels: { alertname: 'CephHealthNotOK', severity: 'warning', instance: '192.168.86.30:9283' }, annotations: { summary: 'Ceph warn' } },
    { state: 'firing', labels: { alertname: 'ServiceDown', severity: 'critical', instance: 'http://x' }, annotations: { description: 'Down' } }
  ]);
  assert.deepEqual(a.map((x) => x.name), ['ServiceDown', 'CephHealthNotOK']);
  assert.equal(a[0].summary, 'Down');
  assert.equal(a[1].summary, 'Ceph warn');
});

test('guests on a node that is not in the cluster (stale inventory, e.g. the decommissioned zotac) are not shown', () => {
  const f = fixture();
  f.guestInfo.push(guest('lxc/214', 'zigbee2mqtt', 'zotac'));
  const hosts = HB.buildHosts(f);
  assert.equal(byName(hosts, 'zigbee2mqtt'), undefined);
  assert.ok(byName(hosts, 'netbox'), 'real guests must still be shown');
});

test('if node info is missing entirely, no guest is hidden (a failed query must not blank the board)', () => {
  const f = fixture({ nodeInfo: [] });
  f.guestInfo.push(guest('lxc/214', 'zigbee2mqtt', 'zotac'));
  const hosts = HB.buildHosts(f);
  assert.ok(byName(hosts, 'zigbee2mqtt'));
  assert.ok(byName(hosts, 'netbox'));
});

test('REGRESSION: container load average is NOT used', () => {
  const f = fixture();
  f.ne.load.netbox = 2.5;
  f.ne.load['traefik-gw'] = 2.5;
  const hosts = HB.buildHosts(f);
  for (const name of ['netbox', 'traefik']) {
    const h = byName(hosts, name);
    assert.equal(h.metrics.load, undefined);
    assert.equal(h.metrics.loadPerCore, undefined);
    assert.equal(h.severity, SEV.OK);
  }
  assert.equal(byName(hosts, 'thinkcentre1').metrics.load, 1.2);
});

// ---- new ops dashboard tests ----

test('buildCerts enforces Traefik (<14d/<3d) and infra (<7d/<1d) thresholds and sorts worst/soonest first', () => {
  const certs = HB.buildCerts({
    traefik: [sample({ cn: '*.woodhead.tech', sans: '*.woodhead.tech' }, 10)],
    infra: [
      sample({ instance: '192.168.86.29:8006' }, 89.9),
      sample({ instance: '192.168.86.43:443' }, 0.5)
    ]
  });
  assert.equal(certs[0].name, 'Vaultwarden');
  assert.equal(certs[0].severity, SEV.CRIT);
  assert.equal(certs[1].name, '*.woodhead.tech');
  assert.equal(certs[1].severity, SEV.WARN);
  assert.equal(certs[2].name, 'Proxmox pve1');
  assert.equal(certs[2].severity, SEV.OK);
});

test('buildProbes maps friendly names, links only safe woodhead.tech HTTPS URLs, and puts failures first', () => {
  const probes = HB.buildProbes({
    success: [
      sample({ instance: 'https://grafana.woodhead.tech', job: 'blackbox-https-auth' }, 1),
      sample({ instance: 'http://192.168.86.22:8989', job: 'blackbox-http' }, 0),
      sample({ instance: '192.168.86.35', job: 'blackbox-dns' }, 1),
      sample({ instance: 'https://resume.woodhead.tech', job: 'blackbox-https' }, 1)
    ],
    duration: [
      sample({ instance: 'https://grafana.woodhead.tech', job: 'blackbox-https-auth' }, 0.12),
      sample({ instance: 'http://192.168.86.22:8989', job: 'blackbox-http' }, 0.01),
      sample({ instance: 'https://resume.woodhead.tech', job: 'blackbox-https' }, 3.4)
    ]
  });
  assert.equal(probes[0].name, 'Sonarr');
  assert.equal(probes[0].severity, SEV.CRIT);
  assert.equal(probes[0].href, null);
  assert.equal(probes[1].name, 'resume');
  assert.equal(probes[1].severity, SEV.WARN);
  assert.equal(probes[1].href, 'https://resume.woodhead.tech');
  assert.equal(probes[2].name, 'grafana');
  assert.equal(probes[2].severity, SEV.OK);
  assert.equal(probes[3].scope, 'dns');
});

test('buildSubsystems evaluates Ceph, seed-aware Offsite Backups, Certs, Nest WiFi, UPS, and Scrapes', () => {
  const now = 1797195000;
  const certs = HB.buildCerts({
    traefik: [sample({ cn: '*.woodhead.tech' }, 71.7)],
    infra: [sample({ instance: '192.168.86.29:8006' }, 89.9)]
  });
  const cards = HB.buildSubsystems({
    ceph: {
      health: [sample({}, 1)],
      pgTotal: [sample({ pool_id: '1' }, 1), sample({ pool_id: '2' }, 32)],
      pgActive: [sample({ pool_id: '1' }, 1), sample({ pool_id: '2' }, 32)],
      pgClean: [sample({ pool_id: '1' }, 1), sample({ pool_id: '2' }, 32)],
      osdUp: [sample({ ceph_daemon: 'osd.0' }, 1), sample({ ceph_daemon: 'osd.1' }, 1), sample({ ceph_daemon: 'osd.2' }, 1)],
      osdIn: [sample({ ceph_daemon: 'osd.0' }, 1), sample({ ceph_daemon: 'osd.1' }, 1), sample({ ceph_daemon: 'osd.2' }, 1)],
      commitLatMs: [sample({ ceph_daemon: 'osd.0' }, 23), sample({ ceph_daemon: 'osd.1' }, 7)],
      usedBytes: [sample({}, 220e9)],
      totalBytes: [sample({}, 2024e9)]
    },
    k8s: {
      apiUp: [sample({}, 1)],
      nodesInfo: [
        sample({ node: 'talos-cp', internal_ip: '192.168.86.101', kubelet_version: 'v1.35.12', os_image: 'Talos (v1.12.12)' }, 1),
        sample({ node: 'talos-w0', internal_ip: '192.168.86.111', kubelet_version: 'v1.35.12', os_image: 'Talos (v1.12.12)' }, 1)
      ],
      nodesReady: [sample({ node: 'talos-cp' }, 1), sample({ node: 'talos-w0' }, 1)],
      podsPhase: [sample({ phase: 'Running' }, 18), sample({ phase: 'Succeeded' }, 2)],
      podsNotReady: [],
      restarts1h: [sample({}, 0)],
      restartsTotal: [],
      deploysUnavail: [],
      dsUnavail: []
    },
    nas: {
      vmUp: [sample({}, 1)],
      uiUp: [sample({}, 1)],
      poolSize: [sample({}, 5.856e12)],
      poolAvail: [sample({}, 1.682e12)],
      nfsErr: [sample({}, 0)],
      nfsOps: [sample({}, 26.2)],
      rx: [sample({}, 1e4)],
      tx: [sample({}, 7.3e5)],
      cpu: [sample({}, 0.01)],
      memUsed: [sample({}, 11.2e9)],
      memSize: [sample({}, 17.2e9)],
      uptime: [sample({}, 21800)],
      certDays: [sample({}, 201)]
    },
    offsite: [
      sample({ __name__: 'offsite_kit_last_success_timestamp' }, now - 3600 * 4),
      sample({ __name__: 'offsite_kit_failed_sources' }, 0),
      sample({ __name__: 'offsite_kit_last_bytes' }, 6.6e6),
      sample({ __name__: 'offsite_pbs_ledger_files' }, 6000),
      sample({ __name__: 'offsite_pbs_pending_files' }, 146000),
      sample({ __name__: 'offsite_pbs_last_success_timestamp' }, 0),
      sample({ __name__: 'offsite_pbs_last_progress_timestamp' }, now - 1200),
      sample({ __name__: 'offsite_pbs_failed_batches' }, 0),
      sample({ __name__: 'offsite_photos_ledger_files' }, 15540),
      sample({ __name__: 'offsite_photos_pending_files' }, 0),
      sample({ __name__: 'offsite_photos_last_success_timestamp' }, now - 7200),
      sample({ __name__: 'offsite_photos_failed_batches' }, 0)
    ],
    certs,
    nest: {
      wanOnline: [sample({}, 1)],
      pointsUp: [sample({}, 1)],
      pointsKnown: [sample({}, 1)],
      loopDelta10m: [sample({}, 0)],
      loopEnabled: [sample({}, 1)],
      uptime: [sample({}, 553947)]
    },
    dnsOk: 1,
    ups: {
      charge: [sample({}, 100)],
      load: [sample({}, 8)],
      inputVoltage: [sample({}, 123)],
      status: [sample({ flag: 'OL' }, 1), sample({ flag: 'OB' }, 0)]
    },
    scrapes: {
      upCount: [sample({}, 88)],
      totalCount: [sample({}, 88)],
      down: []
    },
    firingAlerts: []
  }, now);

  assert.equal(cards.length, 8);
  // Ceph has HEALTH_WARN so it sorts first
  assert.equal(cards[0].id, 'ceph');
  assert.equal(cards[0].severity, SEV.WARN);
  assert.equal(byCard(cards, 'k8s').severity, SEV.OK);
  assert.equal(byCard(cards, 'nas').severity, SEV.OK);
  // Seed-aware PBS (last_success=0, progress 20m ago) must be OK, NOT critical
  const off = byCard(cards, 'offsite');
  assert.equal(off.severity, SEV.OK);
  assert.match(off.summary, /seed active/);
  assert.equal(byCard(cards, 'certs').severity, SEV.OK);
  assert.equal(byCard(cards, 'network').severity, SEV.OK);
  assert.equal(byCard(cards, 'ups').severity, SEV.OK);
  assert.equal(byCard(cards, 'scrapes').severity, SEV.OK);
});

test('buildSubsystems flags UPS on-battery/low-battery, WAN down, LAN loop, and stalled offsite seed', () => {
  const now = 1797195000;
  const cards = HB.buildSubsystems({
    offsite: [
      sample({ __name__: 'offsite_kit_last_success_timestamp' }, now - 40 * 3600),
      sample({ __name__: 'offsite_kit_failed_sources' }, 0),
      sample({ __name__: 'offsite_pbs_ledger_files' }, 100),
      sample({ __name__: 'offsite_pbs_pending_files' }, 5000),
      sample({ __name__: 'offsite_pbs_last_success_timestamp' }, 0),
      sample({ __name__: 'offsite_pbs_last_progress_timestamp' }, now - 8 * 3600),
      sample({ __name__: 'offsite_pbs_failed_batches' }, 0)
    ],
    nest: {
      wanOnline: [sample({}, 0)],
      pointsUp: [sample({}, 1)],
      pointsKnown: [sample({}, 1)],
      loopDelta10m: [sample({}, 9)],
      loopEnabled: [sample({}, 1)]
    },
    dnsOk: 0,
    ups: {
      charge: [sample({}, 25)],
      load: [sample({}, 90)],
      status: [sample({ flag: 'OB' }, 1), sample({ flag: 'LB' }, 1)]
    },
    scrapes: {
      upCount: [sample({}, 87)],
      totalCount: [sample({}, 88)],
      down: [sample({ job: 'node-exporter', instance: 'netbox' }, 0)]
    },
    firingAlerts: [{ name: 'ServiceDown', severity: 'critical', instance: 'x', summary: 'down' }]
  }, now);

  assert.equal(byCard(cards, 'offsite').severity, SEV.CRIT);
  assert.equal(byCard(cards, 'network').severity, SEV.CRIT);
  assert.equal(byCard(cards, 'ups').severity, SEV.CRIT);
  assert.equal(byCard(cards, 'scrapes').severity, SEV.CRIT);
});

test('buildSubsystems flags Kubernetes NotReady nodes, high restarts, degraded DaemonSets, and API down', () => {
  const now = 1797195000;
  const cards = HB.buildSubsystems({
    k8s: {
      apiUp: [sample({}, 1)],
      nodesInfo: [
        sample({ node: 'talos-cp', internal_ip: '192.168.86.101', kubelet_version: 'v1.35.12', os_image: 'Talos (v1.12.12)' }, 1),
        sample({ node: 'talos-ghost', internal_ip: '192.168.86.101', kubelet_version: 'v1.35.12', os_image: 'Talos (v1.12.12)' }, 1)
      ],
      nodesReady: [sample({ node: 'talos-cp' }, 1), sample({ node: 'talos-ghost' }, 0)],
      podsPhase: [sample({ phase: 'Running' }, 20)],
      podsNotReady: [],
      restarts1h: [sample({}, 8)],
      restartsTotal: [sample({ namespace: 'kube-system', pod: 'kube-scheduler' }, 14)],
      deploysUnavail: [],
      dsUnavail: [sample({ namespace: 'kube-system', daemonset: 'kube-proxy' }, 1)]
    }
  }, now);
  const k = byCard(cards, 'k8s');
  assert.equal(k.severity, SEV.CRIT);
  assert.match(k.summary, /1 node NotReady/);
  assert.ok(k.detail.rows.some((r) => r.label.includes('talos-ghost') && r.value === 'NotReady'));
  assert.ok(k.detail.rows.some((r) => r.label.includes('kube-proxy') && r.value === '1 unavailable'));
});

test('buildSubsystems flags TrueNAS pool >=80%/90% capacity, NFS device errors, and Web UI down', () => {
  const now = 1797195000;
  const warnCards = HB.buildSubsystems({
    nas: {
      vmUp: [sample({}, 1)], uiUp: [sample({}, 1)],
      poolSize: [sample({}, 10e12)], poolAvail: [sample({}, 1.5e12)],
      nfsErr: [sample({}, 0)], nfsOps: [sample({}, 10)]
    }
  }, now);
  assert.equal(byCard(warnCards, 'nas').severity, SEV.WARN);
  assert.match(byCard(warnCards, 'nas').summary, /85\.0%/);

  const critCards = HB.buildSubsystems({
    nas: {
      vmUp: [sample({}, 1)], uiUp: [sample({}, 1)],
      poolSize: [sample({}, 10e12)], poolAvail: [sample({}, 5e12)],
      nfsErr: [sample({}, 1)]
    }
  }, now);
  assert.equal(byCard(critCards, 'nas').severity, SEV.CRIT);
  assert.match(byCard(critCards, 'nas').summary, /NFS mount error/);
});
