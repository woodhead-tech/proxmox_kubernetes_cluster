/*
 * hostboard.logic.js - pure functions behind the host dashboard (no DOM, no network).
 * Kept separate so it can be unit-tested with plain node: `node --test test/`.
 *
 * Source-of-truth rules (learned the hard way, see docs/runbooks/alerts.md):
 *  - CPU for containers/VMs comes from Proxmox (pve-exporter). node-exporter inside an LXC reads a virtualized
 *    /proc/stat and reports numbers that are wrong by tens of points.
 *  - CPU for the hypervisors comes from node-exporter on the host itself (accurate).
 *  - RAM/swap/load/disk come from node-exporter where a guest runs one, else RAM falls back to Proxmox.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HB = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Severity ranks. Higher = worse, so sorting by rank puts problems first.
  var SEV = { OFF: -1, OK: 0, STALE: 1, WARN: 2, CRIT: 3 };
  var SEV_LABEL = { '-1': 'OFF', '0': 'OK', '1': 'NO DATA', '2': 'WARN', '3': 'CRIT' };

  // [warn, crit] thresholds, in the metric's own unit.
  var THRESH = {
    cpu: [80, 95],          // %
    ram: [85, 95],          // %
    swap: [50, 80],         // %
    loadPerCore: [1.0, 2.0],
    temp: [70, 85],         // degrees C
    disk: [80, 92],         // % of the root filesystem
    thinData: [80, 90],     // % of an LVM thin pool
    thinMeta: [70, 85]      // % of an LVM thin pool metadata
  };
  var LABEL = { cpu: 'CPU', ram: 'RAM', swap: 'swap', loadPerCore: 'load', temp: 'temp', disk: 'disk', thinData: 'thin pool', thinMeta: 'thin metadata' };

  // node-exporter instance label -> Proxmox guest name, where they differ.
  var NE_ALIAS = { 'traefik-gw': 'traefik', 'plex-server': 'plex', 'monitoring-stack': 'monitoring' };

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function sevFor(metric, value) {
    var t = THRESH[metric];
    if (!isNum(value)) return SEV.STALE;
    if (!t) return SEV.OK;
    if (value >= t[1]) return SEV.CRIT;
    if (value >= t[0]) return SEV.WARN;
    return SEV.OK;
  }

  // ---- formatting -------------------------------------------------------------------------------------------
  function fmtPct(v, dp) { return isNum(v) ? v.toFixed(dp == null ? 0 : dp) + '%' : 'n/a'; }
  function fmtTemp(v) { return isNum(v) ? v.toFixed(0) + '°C' : 'n/a'; }
  function fmtLoad(v) { return isNum(v) ? v.toFixed(2) : 'n/a'; }
  function fmtRate(bytesPerSec) {
    if (!isNum(bytesPerSec)) return 'n/a';
    var units = ['B/s', 'KB/s', 'MB/s', 'GB/s'], i = 0, v = bytesPerSec;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
  }
  function fmtUptime(sec) {
    if (!isNum(sec) || sec < 0) return 'n/a';
    var d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm';
  }

  // ---- sparkline / chart geometry (returns SVG path data) ---------------------------------------------------
  // values: array of numbers or null. Gaps (null/NaN) break the line instead of drawing through them.
  function sparkPath(values, w, h, minV, maxV) {
    var pts = values.filter(isNum);
    if (pts.length < 2) return '';
    var lo = minV != null ? minV : Math.min.apply(null, pts);
    var hi = maxV != null ? maxV : Math.max.apply(null, pts);
    if (hi === lo) { hi = lo + 1; }
    var n = values.length, d = '', pen = false;
    for (var i = 0; i < n; i++) {
      var v = values[i];
      if (!isNum(v)) { pen = false; continue; }
      var x = n === 1 ? 0 : (i / (n - 1)) * w;
      var y = h - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * h;
      d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      pen = true;
    }
    return d.trim();
  }

  // ---- merging Prometheus results ---------------------------------------------------------------------------
  // Turn an instant-query result array into { key: number } using keyFn(metricLabels).
  function toMap(result, keyFn) {
    var out = {};
    (result || []).forEach(function (r) {
      var k = keyFn(r.metric || {});
      var v = parseFloat(r.value && r.value[1]);
      if (k != null && isNum(v)) out[k] = v;
    });
    return out;
  }
  function byId(m) { return m.id; }
  function byInstance(m) { return m.instance; }

  // Which node-exporter instance (if any) belongs to this guest/hypervisor name.
  function neInstanceFor(name, neInstances) {
    for (var i = 0; i < neInstances.length; i++) {
      var inst = neInstances[i];
      if ((NE_ALIAS[inst] || inst) === name) return inst;
    }
    return null;
  }

  /*
   * data = {
   *   guestInfo:[{metric:{id,name,node,type}}], nodeInfo:[{metric:{id,name}}],
   *   pve: { up, onboot, cpu, memUsed, memSize, uptime, rx, tx, cpuLimit }   // maps keyed by pve id
   *   ne:  { up, load, cores, ram, swap, disk, cpu, temp, rx, tx, thinData, thinMeta } // maps keyed by instance
   * }
   * returns an array of host objects, worst first.
   */
  function buildHosts(data) {
    var pve = data.pve || {}, ne = data.ne || {};
    var neInstances = Object.keys(ne.up || {});
    var hosts = [];

    (data.nodeInfo || []).forEach(function (r) {
      var id = r.metric.id; // node/<name>
      hosts.push({ id: id, name: r.metric.name || id.replace('node/', ''), kind: 'hypervisor', node: r.metric.name || id.replace('node/', ''), type: 'node' });
    });
    // Guests whose node is not part of the cluster (e.g. the Zigbee container left behind by the decommissioned
    // zotac) are stale inventory, not hosts we can monitor: skip them. If node info is missing, do not filter.
    var knownNodes = {};
    (data.nodeInfo || []).forEach(function (r) { knownNodes[r.metric.name || String(r.metric.id).replace('node/', '')] = true; });
    var haveNodes = Object.keys(knownNodes).length > 0;
    (data.guestInfo || []).forEach(function (r) {
      var m = r.metric;
      if (haveNodes && !knownNodes[m.node]) return;
      hosts.push({ id: m.id, name: m.name || m.id, kind: m.type === 'qemu' ? 'vm' : 'lxc', node: m.node, type: m.type });
    });

    hosts.forEach(function (h) {
      var inst = neInstanceFor(h.name, neInstances);
      h.neInstance = inst;
      var hasNe = inst != null && ne.up[inst] === 1;
      var has = function (map) { return map && inst != null && isNum(map[inst]); };
      var up = pve.up ? pve.up[h.id] : undefined;
      h.running = up === 1;
      h.onboot = pve.onboot ? pve.onboot[h.id] === 1 : false;
      var m = h.metrics = {};
      var src = h.sources = {};

      // CPU: hypervisors -> host node-exporter; guests -> Proxmox
      if (h.kind === 'hypervisor' && has(ne.cpu)) { m.cpu = ne.cpu[inst]; src.cpu = 'node-exporter'; }
      else if (pve.cpu && isNum(pve.cpu[h.id])) { m.cpu = pve.cpu[h.id] * 100; src.cpu = 'proxmox'; }

      // RAM: node-exporter (MemAvailable based) when present, else Proxmox's used/size
      if (has(ne.ram)) { m.ram = ne.ram[inst]; src.ram = 'node-exporter'; }
      else if (pve.memUsed && pve.memSize && isNum(pve.memUsed[h.id]) && pve.memSize[h.id] > 0) {
        m.ram = (pve.memUsed[h.id] / pve.memSize[h.id]) * 100; src.ram = 'proxmox';
      }
      if (has(ne.swap)) m.swap = ne.swap[inst];
      // Load average: hypervisors only. Inside an LXC node_load1 is the NODE's load average (lxcfs does not virtualize it): every
      // container on a node reports the same number whatever it is doing (a 0%-CPU container showed 1.14 per core and false-alarmed).
      if (h.kind === 'hypervisor' && has(ne.load)) {
        m.load = ne.load[inst];
        var cores = has(ne.cores) ? ne.cores[inst] : null;
        m.cores = cores;
        m.loadPerCore = cores > 0 ? m.load / cores : null;
      }
      if (has(ne.disk)) m.disk = ne.disk[inst];
      if (h.kind === 'hypervisor') {
        if (has(ne.temp)) m.temp = ne.temp[inst];
        if (has(ne.thinData)) m.thinData = ne.thinData[inst];
        if (has(ne.thinMeta)) m.thinMeta = ne.thinMeta[inst];
      }
      // Network throughput: host NIC for hypervisors, Proxmox's per-guest counters otherwise
      if (h.kind === 'hypervisor' && has(ne.rx)) { m.rx = ne.rx[inst]; m.tx = has(ne.tx) ? ne.tx[inst] : null; }
      else if (pve.rx && isNum(pve.rx[h.id])) { m.rx = pve.rx[h.id]; m.tx = pve.tx && isNum(pve.tx[h.id]) ? pve.tx[h.id] : null; }
      if (pve.uptime && isNum(pve.uptime[h.id])) m.uptime = pve.uptime[h.id];

      // ---- severity ----
      var reasons = [];
      var worst = SEV.OK;
      function consider(metric, value, text) {
        var s = sevFor(metric, value);
        if (s === SEV.STALE) return; // a missing metric is not a problem by itself
        if (s > SEV.OK) reasons.push({ sev: s, text: text });
        if (s > worst) worst = s;
      }
      if (!h.running) {
        // a stopped guest that is set to start on boot is a failure; a deliberately stopped one is just "off"
        if (h.onboot || h.kind === 'hypervisor') { worst = SEV.CRIT; reasons.push({ sev: SEV.CRIT, text: 'DOWN (should be running)' }); }
        else { worst = SEV.OFF; reasons.push({ sev: SEV.OFF, text: 'stopped' }); }
      } else {
        consider('cpu', m.cpu, 'CPU ' + fmtPct(m.cpu));
        consider('ram', m.ram, 'RAM ' + fmtPct(m.ram));
        consider('swap', m.swap, 'swap ' + fmtPct(m.swap));
        consider('loadPerCore', m.loadPerCore, 'load ' + fmtLoad(m.loadPerCore) + '/core');
        consider('temp', m.temp, 'temp ' + fmtTemp(m.temp));
        consider('disk', m.disk, 'disk ' + fmtPct(m.disk));
        consider('thinData', m.thinData, 'thin pool ' + fmtPct(m.thinData));
        consider('thinMeta', m.thinMeta, 'thin metadata ' + fmtPct(m.thinMeta, 1));
        // node-exporter present in inventory but not answering
        if (inst != null && ne.up[inst] === 0) {
          reasons.push({ sev: SEV.STALE, text: 'metrics exporter down' });
          if (worst < SEV.STALE) worst = SEV.STALE;
        }
        if (!isNum(m.cpu) && !isNum(m.ram)) { worst = Math.max(worst, SEV.STALE); reasons.push({ sev: SEV.STALE, text: 'no data' }); }
      }
      h.severity = worst;
      reasons.sort(function (a, b) { return b.sev - a.sev; });
      h.reasons = reasons.map(function (r) { return r.text; });
      h.reason = h.reasons.length ? h.reasons[0] : '';
      h.hasNodeExporter = inst != null;
    });

    return sortHosts(hosts);
  }

  var KIND_ORDER = { hypervisor: 0, lxc: 1, vm: 2 };
  function sortHosts(hosts) {
    return hosts.slice().sort(function (a, b) {
      if (b.severity !== a.severity) return b.severity - a.severity;
      if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  }

  function summarize(hosts) {
    var s = { crit: 0, warn: 0, stale: 0, ok: 0, off: 0, total: hosts.length };
    hosts.forEach(function (h) {
      if (h.severity === SEV.CRIT) s.crit++;
      else if (h.severity === SEV.WARN) s.warn++;
      else if (h.severity === SEV.STALE) s.stale++;
      else if (h.severity === SEV.OFF) s.off++;
      else s.ok++;
    });
    return s;
  }

  // Only alerts that are firing, worst first; Watchdog is the always-on heartbeat and is not a problem.
  function activeAlerts(alertsResult) {
    var rank = { critical: 0, warning: 1 };
    return (alertsResult || [])
      .filter(function (a) { return a.state === 'firing' && a.labels && a.labels.alertname !== 'Watchdog'; })
      .map(function (a) { return { name: a.labels.alertname, severity: a.labels.severity || 'warning', instance: a.labels.instance || a.labels.name || a.labels.id || '' }; })
      .sort(function (a, b) { return (rank[a.severity] == null ? 2 : rank[a.severity]) - (rank[b.severity] == null ? 2 : rank[b.severity]); });
  }

  return {
    SEV: SEV, SEV_LABEL: SEV_LABEL, THRESH: THRESH, LABEL: LABEL, NE_ALIAS: NE_ALIAS,
    sevFor: sevFor, fmtPct: fmtPct, fmtTemp: fmtTemp, fmtLoad: fmtLoad, fmtRate: fmtRate, fmtUptime: fmtUptime,
    sparkPath: sparkPath, toMap: toMap, byId: byId, byInstance: byInstance, neInstanceFor: neInstanceFor,
    buildHosts: buildHosts, sortHosts: sortHosts, summarize: summarize, activeAlerts: activeAlerts, isNum: isNum
  };
});
