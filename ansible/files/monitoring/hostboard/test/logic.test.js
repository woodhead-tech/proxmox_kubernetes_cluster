// Unit tests for hostboard.logic.js. Run: node --test ansible/files/monitoring/hostboard/test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const HB = require('../hostboard.logic.js');
const { SEV } = HB;

// helpers to build Prometheus-shaped fixtures
const guest = (id, name, node, type) => ({ metric: { id, name, node, type: type || 'lxc' } });
const node = (name) => ({ metric: { id: 'node/' + name, name } });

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

test('severity thresholds', () => {
  assert.equal(HB.sevFor('cpu', 79.9), SEV.OK);
  assert.equal(HB.sevFor('cpu', 80), SEV.WARN);
  assert.equal(HB.sevFor('cpu', 95), SEV.CRIT);
  assert.equal(HB.sevFor('swap', 49), SEV.OK);
  assert.equal(HB.sevFor('swap', 50), SEV.WARN);
  assert.equal(HB.sevFor('temp', 85), SEV.CRIT);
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
  assert.equal(HB.fmtUptime(90), '1m');
  assert.equal(HB.fmtUptime(3 * 86400 + 3600), '3d 1h');
  assert.equal(HB.fmtUptime(7200 + 120), '2h 2m');
  assert.equal(HB.fmtUptime(-1), 'n/a');
  assert.equal(HB.fmtTemp(51.6), '52°C');
});

test('sparkPath: gaps break the line, short series are empty, values are clamped to the box', () => {
  assert.equal(HB.sparkPath([1], 100, 20), '');
  assert.equal(HB.sparkPath([null, null], 100, 20), '');
  const p = HB.sparkPath([0, 10, null, 5, 5], 100, 20, 0, 10);
  assert.ok(p.startsWith('M0.0 20.0'), p);          // lowest value sits on the bottom edge
  assert.equal((p.match(/M/g) || []).length, 2, 'a null must start a new sub-path, not draw through the gap');
  const clamped = HB.sparkPath([0, 999], 100, 20, 0, 10);
  assert.ok(clamped.includes('L100.0 0.0'), clamped);   // out-of-range values do not escape the SVG
  assert.ok(!HB.sparkPath([3, 3, 3], 100, 20).includes('NaN'), 'flat series must not divide by zero');
});

test('toMap parses values and skips junk', () => {
  const m = HB.toMap([{ metric: { id: 'a' }, value: [0, '1.5'] }, { metric: { id: 'b' }, value: [0, 'NaN'] }, { metric: {}, value: [0, '2'] }], HB.byId);
  assert.deepEqual(m, { a: 1.5 });
});

test('REGRESSION: container CPU comes from Proxmox, never from the unreliable in-container node-exporter', () => {
  const f = fixture();
  f.ne.cpu.netbox = 83;                 // what node-exporter inside the LXC claimed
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
  assert.equal(s.total, 6);   // 3 nodes + 3 guests in the fixture
  assert.equal(s.crit + s.warn + s.stale + s.ok + s.off, s.total);
});

test('activeAlerts ignores the Watchdog heartbeat and pending alerts, worst first', () => {
  const a = HB.activeAlerts([
    { state: 'firing', labels: { alertname: 'Watchdog', severity: 'none' } },
    { state: 'pending', labels: { alertname: 'HighCpuUsage', severity: 'warning' } },
    { state: 'firing', labels: { alertname: 'CephHealthNotOK', severity: 'warning', instance: '192.168.86.30:9283' } },
    { state: 'firing', labels: { alertname: 'ServiceDown', severity: 'critical', instance: 'http://x' } }
  ]);
  assert.deepEqual(a.map((x) => x.name), ['ServiceDown', 'CephHealthNotOK']);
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

test('REGRESSION: container load average is NOT used (inside an LXC it is the node\'s load, so it false-alarmed on idle containers)', () => {
  const f = fixture();
  f.ne.load.netbox = 2.5;          // what the container reports: really tower1's load
  f.ne.load['traefik-gw'] = 2.5;
  const hosts = HB.buildHosts(f);
  for (const name of ['netbox', 'traefik']) {
    const h = byName(hosts, name);
    assert.equal(h.metrics.load, undefined, name + ' must not carry a load figure');
    assert.equal(h.metrics.loadPerCore, undefined);
    assert.equal(h.severity, SEV.OK, name + ' is idle by CPU and must not warn on host load');
  }
  const hyp = byName(hosts, 'thinkcentre1');
  assert.equal(hyp.metrics.load, 1.2, 'hypervisor load is real and is kept');
});
