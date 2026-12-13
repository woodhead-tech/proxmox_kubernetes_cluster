/*
 * hostboard.logic.js - pure functions behind the homelab operations dashboard (no DOM, no network).
 * Kept separate so it can be unit-tested with plain node: `node --test test/`.
 *
 * Source-of-truth rules (learned the hard way, see docs/runbooks/alerts.md):
 *  - CPU for containers/VMs comes from Proxmox (pve-exporter). node-exporter inside an LXC reads a virtualized
 *    /proc/stat and reports numbers that are wrong by tens of points.
 *  - CPU for the hypervisors comes from node-exporter on the host itself (accurate).
 *  - RAM/swap/load/disk come from node-exporter where a guest runs one, else RAM falls back to Proxmox.
 *  - Load average is hypervisor-only (inside an LXC, node_load1 is the node's load average).
 *  - TLS cert alerts match alerts.yml: Traefik (<14d warn, <3d crit) and blackbox-tls-cert (<7d warn, <1d crit),
 *    intentionally excluding step-ca's 24h auto-renewing leaf cert.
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
    thinMeta: [70, 85],     // % of an LVM thin pool metadata
    cephLatMs: [50, 100],   // ms OSD commit latency
    cephUsed: [75, 85],     // % cluster capacity
    nasUsed: [80, 90],      // % ZFS pool capacity
    upsLoad: [70, 85]       // % UPS load
  };
  var LABEL = {
    cpu: 'CPU', ram: 'RAM', swap: 'swap', loadPerCore: 'load',
    temp: 'temp', disk: 'disk', thinData: 'thin pool', thinMeta: 'thin metadata'
  };

  // node-exporter instance label -> Proxmox guest name, where they differ.
  var NE_ALIAS = { 'traefik-gw': 'traefik', 'plex-server': 'plex', 'monitoring-stack': 'monitoring' };

  // Friendly names for internal probe & TLS cert endpoints (unmapped targets fall back cleanly).
  var CERT_NAMES = {
    '192.168.86.100:6443': 'K8s API',
    '192.168.86.29:8006': 'Proxmox pve1',
    '192.168.86.30:8006': 'Proxmox pve2',
    '192.168.86.31:8006': 'Proxmox pve3',
    '192.168.86.130:8006': 'Proxmox tower1',
    '192.168.86.49:8007': 'PBS (pbs-tc3)',
    '192.168.86.43:443': 'Vaultwarden'
  };

  var PROBE_NAMES = {
    'http://192.168.86.20': 'Traefik HTTP',
    'http://192.168.86.22:8080': 'SABnzbd',
    'http://192.168.86.22:8989': 'Sonarr',
    'http://192.168.86.22:7878': 'Radarr',
    'http://192.168.86.22:9696': 'Prowlarr',
    'http://192.168.86.22:6767': 'Bazarr',
    'http://192.168.86.22:5055': 'Overseerr',
    'http://192.168.86.23:32400/web/index.html': 'Plex',
    'http://192.168.86.25:3000': 'Grafana',
    'http://192.168.86.33:8000': 'Kanboard',
    '192.168.86.35': 'dnsmasq (.35)',
    'https://192.168.86.36:9000/health': 'step-ca',
    'https://192.168.86.40:443': 'TrueNAS',
    'http://192.168.86.41:8123': 'Home Assistant',
    'https://192.168.86.49:8007': 'PBS',
    'http://192.168.86.51:8083': 'Landing Page',
    'http://192.168.86.52:9119': 'Hermes',
    'http://192.168.86.66:8080/login/': 'NetBox'
  };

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
  function fmtBytes(bytes) {
    if (!isNum(bytes) || bytes < 0) return 'n/a';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0, v = bytes;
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
  function fmtMs(seconds) {
    if (!isNum(seconds) || seconds < 0) return 'n/a';
    var ms = seconds * 1000;
    if (ms >= 1000) return (ms / 1000).toFixed(2) + ' s';
    if (ms >= 10) return Math.round(ms) + ' ms';
    return ms.toFixed(1) + ' ms';
  }
  function fmtAge(sec) {
    if (!isNum(sec) || sec < 0) return 'n/a';
    if (sec < 60) return Math.round(sec) + 's ago';
    if (sec < 3600) return Math.round(sec / 60) + 'm ago';
    if (sec < 86400) return (sec / 3600).toFixed(1) + 'h ago';
    return (sec / 86400).toFixed(1) + 'd ago';
  }
  function fmtDays(days) {
    if (!isNum(days)) return 'n/a';
    if (days <= 0) return 'EXPIRED';
    if (days < 1) return Math.max(1, Math.round(days * 24)) + 'h';
    return Math.floor(days) + 'd';
  }
  function fmtCount(n) {
    if (!isNum(n)) return 'n/a';
    if (n >= 100000) return Math.round(n / 1000) + 'k';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(Math.round(n));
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
  function firstVal(result) {
    if (!result || !result.length) return null;
    var v = parseFloat(result[0].value && result[0].value[1]);
    return isNum(v) ? v : null;
  }
  function sumVals(result) {
    if (!result || !result.length) return null;
    var total = 0, seen = false;
    result.forEach(function (r) {
      var v = parseFloat(r.value && r.value[1]);
      if (isNum(v)) { total += v; seen = true; }
    });
    return seen ? total : null;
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

  function summarize(items) {
    var s = { crit: 0, warn: 0, stale: 0, ok: 0, off: 0, total: items.length };
    items.forEach(function (h) {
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
      .map(function (a) {
        var ann = a.annotations || {};
        return {
          name: a.labels.alertname,
          severity: a.labels.severity || 'warning',
          instance: a.labels.instance || a.labels.name || a.labels.id || '',
          summary: ann.summary || ann.description || ''
        };
      })
      .sort(function (a, b) { return (rank[a.severity] == null ? 2 : rank[a.severity]) - (rank[b.severity] == null ? 2 : rank[b.severity]); });
  }

  // ---- TLS certificates -------------------------------------------------------------------------------------
  function buildCerts(raw) {
    raw = raw || {};
    var out = [];
    (raw.traefik || []).forEach(function (r) {
      var m = r.metric || {};
      var days = parseFloat(r.value && r.value[1]);
      if (!isNum(days)) return;
      var name = m.cn || m.sans || 'Traefik cert';
      var sev = days < 3 ? SEV.CRIT : days < 14 ? SEV.WARN : SEV.OK;
      out.push({ id: 'traefik:' + name, name: name, scope: 'traefik', target: m.sans || name, days: days, severity: sev });
    });
    (raw.infra || []).forEach(function (r) {
      var m = r.metric || {};
      var days = parseFloat(r.value && r.value[1]);
      if (!isNum(days)) return;
      var inst = m.instance || 'unknown';
      var sev = days < 1 ? SEV.CRIT : days < 7 ? SEV.WARN : SEV.OK;
      out.push({ id: 'infra:' + inst, name: CERT_NAMES[inst] || inst, scope: 'infra', target: inst, days: days, severity: sev });
    });
    out.sort(function (a, b) {
      if (b.severity !== a.severity) return b.severity - a.severity;
      return a.days - b.days;
    });
    return out;
  }

  // ---- Services / blackbox probes ---------------------------------------------------------------------------
  function probeMeta(instance, job) {
    var isPublic = /^https:\/\/[a-z0-9.-]+\.woodhead\.tech(\/.*)?$/i.test(instance);
    if (isPublic) {
      var host = instance.replace(/^https:\/\//i, '').replace(/\/.*$/, '');
      var shortName = host.replace(/\.woodhead\.tech$/i, '');
      return { name: shortName || host, scope: 'public', href: instance };
    }
    var mapped = PROBE_NAMES[instance];
    var fallback = instance.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    return {
      name: mapped || fallback,
      scope: job === 'blackbox-dns' ? 'dns' : 'internal',
      href: null
    };
  }

  function buildProbes(raw) {
    raw = raw || {};
    var durMap = {};
    (raw.duration || []).forEach(function (r) {
      var m = r.metric || {};
      var v = parseFloat(r.value && r.value[1]);
      if (m.instance && isNum(v)) durMap[(m.job || '') + '|' + m.instance] = v;
    });
    var scopeRank = { public: 0, internal: 1, dns: 2 };
    var out = [];
    (raw.success || []).forEach(function (r) {
      var m = r.metric || {};
      var inst = m.instance;
      if (!inst) return;
      var upVal = parseFloat(r.value && r.value[1]);
      if (!isNum(upVal)) return;
      var job = m.job || '';
      var meta = probeMeta(inst, job);
      var lat = durMap[job + '|' + inst];
      var up = upVal === 1;
      var sev = !up ? SEV.CRIT : (isNum(lat) && lat >= 3 ? SEV.WARN : SEV.OK);
      var reason = !up ? 'DOWN' : (sev === SEV.WARN ? 'slow ' + fmtMs(lat) : '');
      out.push({
        id: job + '|' + inst,
        name: meta.name,
        instance: inst,
        job: job,
        scope: meta.scope,
        href: meta.href,
        up: up,
        latencySec: isNum(lat) ? lat : null,
        severity: sev,
        reason: reason
      });
    });
    out.sort(function (a, b) {
      if (b.severity !== a.severity) return b.severity - a.severity;
      if (scopeRank[a.scope] !== scopeRank[b.scope]) return scopeRank[a.scope] - scopeRank[b.scope];
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    return out;
  }

  // ---- Offsite backup evaluator -----------------------------------------------------------------------------
  function evalOffsitePush(prefix, map, nowSec) {
    var ledger = map[prefix + '_ledger_files'];
    var pending = map[prefix + '_pending_files'];
    var lastSuccess = map[prefix + '_last_success_timestamp'];
    var lastProgress = map[prefix + '_last_progress_timestamp'];
    var failed = map[prefix + '_failed_batches'];
    var hasAny = isNum(ledger) || isNum(pending) || isNum(lastSuccess) || isNum(lastProgress);
    if (!hasAny) return { sev: SEV.STALE, text: 'no data', detail: 'no metrics', pct: null };

    var total = (isNum(ledger) ? ledger : 0) + (isNum(pending) ? pending : 0);
    var pct = total > 0 && isNum(ledger) ? (ledger / total) * 100 : null;
    var seeding = (!isNum(lastSuccess) || lastSuccess <= 0) && isNum(pending) && pending > 0;
    var refTs = seeding ? lastProgress : (isNum(lastSuccess) && lastSuccess > 0 ? lastSuccess : lastProgress);
    var age = isNum(refTs) && refTs > 0 ? Math.max(0, nowSec - refTs) : null;

    var sev = SEV.OK;
    if (isNum(failed) && failed >= 3) sev = SEV.CRIT;
    else if (isNum(failed) && failed > 0) sev = SEV.WARN;

    if (age == null) {
      sev = Math.max(sev, SEV.STALE);
    } else if (seeding) {
      if (age > 12 * 3600) sev = Math.max(sev, SEV.CRIT);
      else if (age > 6 * 3600) sev = Math.max(sev, SEV.WARN);
    } else {
      if (age > 36 * 3600) sev = Math.max(sev, SEV.CRIT);
      else if (age > 28 * 3600) sev = Math.max(sev, SEV.WARN);
    }

    var text = seeding
      ? 'seed ' + fmtPct(pct, 1) + ' (' + fmtCount(ledger) + '/' + fmtCount(total) + ')'
      : (age != null ? fmtAge(age) : 'no data');
    var detailParts = [];
    if (seeding) detailParts.push('seeding ' + fmtCount(ledger) + ' / ' + fmtCount(total) + ' files (' + fmtPct(pct, 1) + ')');
    else if (isNum(ledger)) detailParts.push(fmtCount(ledger) + ' files');
    if (age != null) detailParts.push((seeding ? 'progress ' : 'last ok ') + fmtAge(age));
    if (isNum(failed) && failed > 0) detailParts.push(failed + ' failed batches');
    return { sev: sev, text: text, detail: detailParts.join(' · '), pct: pct, seeding: seeding, age: age };
  }

  // ---- Cluster & Subsystems (6 glance cards) ----------------------------------------------------------------
  function buildSubsystems(ops, nowSec) {
    ops = ops || {};
    var now = isNum(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
    var cards = [];

    // 1. Ceph storage
    (function () {
      var c = ops.ceph || {};
      var health = firstVal(c.health);
      var pgTotal = sumVals(c.pgTotal);
      var pgActive = sumVals(c.pgActive);
      var pgClean = sumVals(c.pgClean);
      var osdUp = sumVals(c.osdUp);
      var osdIn = sumVals(c.osdIn);
      var osdTotal = (c.osdUp || []).length;
      var usedBytes = firstVal(c.usedBytes);
      var totalBytes = firstVal(c.totalBytes);
      var usedPct = isNum(usedBytes) && isNum(totalBytes) && totalBytes > 0 ? (usedBytes / totalBytes) * 100 : null;
      var latRows = [];
      var maxLat = null;
      (c.commitLatMs || []).forEach(function (r) {
        var v = parseFloat(r.value && r.value[1]);
        var d = (r.metric && r.metric.ceph_daemon) || 'osd';
        if (isNum(v)) {
          latRows.push({ daemon: d, ms: v });
          if (maxLat == null || v > maxLat) maxLat = v;
        }
      });
      latRows.sort(function (a, b) { return b.ms - a.ms; });

      var sev = SEV.OK, reasons = [];
      if (!isNum(health)) { sev = SEV.STALE; reasons.push('no ceph metrics'); }
      else if (health >= 2) { sev = SEV.CRIT; reasons.push('HEALTH_ERR'); }
      else if (health >= 1) { sev = Math.max(sev, SEV.WARN); reasons.push('HEALTH_WARN'); }

      if (osdTotal > 0 && isNum(osdUp) && osdUp < osdTotal) { sev = SEV.CRIT; reasons.push((osdTotal - osdUp) + ' OSD down'); }
      if (isNum(pgTotal) && pgTotal > 0) {
        if (isNum(pgActive) && pgActive < pgTotal) { sev = SEV.CRIT; reasons.push((pgTotal - pgActive) + ' PG inactive'); }
        else if (isNum(pgClean) && pgClean < pgTotal) { sev = Math.max(sev, SEV.WARN); reasons.push((pgTotal - pgClean) + ' PG unclean'); }
      }
      var latSev = sevFor('cephLatMs', maxLat);
      if (latSev > SEV.OK) { sev = Math.max(sev, latSev); reasons.push('OSD commit ' + Math.round(maxLat) + ' ms'); }
      var capSev = sevFor('cephUsed', usedPct);
      if (capSev > SEV.OK) { sev = Math.max(sev, capSev); reasons.push('capacity ' + fmtPct(usedPct)); }

      var healthTxt = !isNum(health) ? 'n/a' : health === 0 ? 'HEALTH_OK' : health === 1 ? 'HEALTH_WARN' : 'HEALTH_ERR';
      var healthShort = !isNum(health) ? 'n/a' : health === 0 ? 'OK' : health === 1 ? 'WARN' : 'ERR';
      var pgTxt = isNum(pgTotal) ? (isNum(pgClean) ? pgClean : '?') + '/' + pgTotal : 'n/a';
      var osdTxt = osdTotal > 0 ? osdUp + '/' + osdTotal + ' up' : 'n/a';
      var detailRows = [
        { label: 'Cluster health', value: healthTxt, sev: !isNum(health) ? SEV.STALE : health >= 2 ? SEV.CRIT : health >= 1 ? SEV.WARN : SEV.OK },
        { label: 'Placement groups', value: isNum(pgTotal) ? pgActive + ' active, ' + pgClean + ' clean / ' + pgTotal + ' total' : 'n/a' },
        { label: 'OSDs', value: osdTotal > 0 ? osdUp + ' up, ' + osdIn + ' in / ' + osdTotal + ' total' : 'n/a' },
        { label: 'Capacity', value: isNum(usedBytes) && isNum(totalBytes) ? fmtBytes(usedBytes) + ' / ' + fmtBytes(totalBytes) + ' (' + fmtPct(usedPct, 1) + ')' : 'n/a', sev: capSev }
      ];
      latRows.forEach(function (x) {
        detailRows.push({ label: x.daemon + ' commit (15m avg)', value: Math.round(x.ms) + ' ms', sev: sevFor('cephLatMs', x.ms) });
      });

      cards.push({
        id: 'ceph', title: 'Ceph Storage', order: 0, severity: sev,
        summary: reasons.length ? reasons[0] : 'all OSDs and PGs healthy',
        metrics: [
          { label: 'Health', value: healthShort, sev: !isNum(health) ? SEV.STALE : health >= 2 ? SEV.CRIT : health >= 1 ? SEV.WARN : SEV.OK },
          { label: 'PGs', value: pgTxt, sev: (isNum(pgTotal) && isNum(pgClean) && pgClean < pgTotal) ? SEV.WARN : SEV.OK },
          { label: 'OSDs', value: osdTxt, sev: (osdTotal > 0 && osdUp < osdTotal) ? SEV.CRIT : SEV.OK },
          { label: 'Latency (15m)', value: isNum(maxLat) ? Math.round(maxLat) + ' ms' : 'n/a', sev: latSev },
          { label: 'Capacity', value: isNum(usedPct) ? fmtPct(usedPct, 1) + ' (' + fmtBytes(usedBytes) + ')' : 'n/a', sev: capSev, pct: usedPct, wide: true }
        ],
        detail: { rows: detailRows, note: 'Ceph Squid 19.2.7 (3 OSDs, size=3 min_size=2)' }
      });
    })();

    // 1b. Kubernetes (Talos)
    (function () {
      var k = ops.k8s || {};
      var apiUp = firstVal(k.apiUp);
      var readyMap = {};
      (k.nodesReady || []).forEach(function (r) {
        var name = r.metric && r.metric.node;
        var v = parseFloat(r.value && r.value[1]);
        if (name && isNum(v)) readyMap[name] = v === 1;
      });
      var nodes = [];
      var version = '', osImage = '';
      (k.nodesInfo || []).forEach(function (r) {
        var m = r.metric || {};
        if (!m.node) return;
        if (!version && m.kubelet_version) version = m.kubelet_version;
        if (!osImage && m.os_image) osImage = m.os_image;
        nodes.push({
          name: m.node,
          ip: m.internal_ip || '',
          ready: readyMap[m.node] === true
        });
      });
      nodes.sort(function (a, b) {
        if (a.ready !== b.ready) return a.ready ? 1 : -1;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
      var totalNodes = nodes.length;
      var readyNodes = nodes.filter(function (n) { return n.ready; }).length;

      var phases = { Running: 0, Pending: 0, Failed: 0, Unknown: 0, Succeeded: 0 };
      (k.podsPhase || []).forEach(function (r) {
        var ph = r.metric && r.metric.phase;
        var v = parseFloat(r.value && r.value[1]);
        if (ph && isNum(v)) phases[ph] = v;
      });
      var notReadyPods = (k.podsNotReady || []).map(function (r) {
        var m = r.metric || {};
        return (m.namespace || '') + '/' + (m.pod || '');
      });
      var restarts1h = sumVals(k.restarts1h);
      var restartList = [];
      (k.restartsTotal || []).forEach(function (r) {
        var m = r.metric || {};
        var v = parseFloat(r.value && r.value[1]);
        if (m.pod && isNum(v) && v > 0) {
          restartList.push({ name: (m.namespace || '') + '/' + m.pod, count: Math.round(v) });
        }
      });
      restartList.sort(function (a, b) { return b.count - a.count; });

      var unavailWorkloads = [];
      (k.deploysUnavail || []).forEach(function (r) {
        var m = r.metric || {};
        var v = parseFloat(r.value && r.value[1]);
        if (m.deployment && isNum(v) && v > 0) unavailWorkloads.push({ kind: 'Deploy', name: m.namespace + '/' + m.deployment, count: Math.round(v) });
      });
      (k.dsUnavail || []).forEach(function (r) {
        var m = r.metric || {};
        var v = parseFloat(r.value && r.value[1]);
        if (m.daemonset && isNum(v) && v > 0) unavailWorkloads.push({ kind: 'DS', name: m.namespace + '/' + m.daemonset, count: Math.round(v) });
      });
      var unavailTotal = unavailWorkloads.reduce(function (a, b) { return a + b.count; }, 0);

      var hasKsm = totalNodes > 0 || (k.podsPhase || []).length > 0;
      var sev = SEV.OK, reasons = [];
      if (apiUp === 0) { sev = SEV.CRIT; reasons.push('K8s API down'); }
      if (!hasKsm) {
        sev = Math.max(sev, SEV.STALE);
        reasons.push('no kube-state-metrics');
      } else {
        if (totalNodes > 0 && readyNodes < totalNodes) {
          sev = SEV.CRIT;
          reasons.push((totalNodes - readyNodes) + ' node NotReady');
        }
        if (phases.Failed > 0 || phases.Unknown > 0) {
          sev = SEV.CRIT;
          reasons.push((phases.Failed + phases.Unknown) + ' pod failed');
        }
        if (isNum(restarts1h) && restarts1h >= 15) {
          sev = SEV.CRIT;
          reasons.push(Math.round(restarts1h) + ' restarts (1h)');
        } else if (isNum(restarts1h) && restarts1h >= 5) {
          sev = Math.max(sev, SEV.WARN);
          reasons.push(Math.round(restarts1h) + ' restarts (1h)');
        }
        if (phases.Pending > 0) { sev = Math.max(sev, SEV.WARN); reasons.push(phases.Pending + ' pod pending'); }
        if (notReadyPods.length > 0) { sev = Math.max(sev, SEV.WARN); reasons.push(notReadyPods.length + ' container not ready'); }
        if (unavailTotal > 0) { sev = Math.max(sev, SEV.WARN); reasons.push(unavailWorkloads.length + ' workload degraded'); }
      }

      var osShort = osImage ? osImage.replace(/^Talos\s*\(v?([^)]+)\)$/i, 'Talos $1') : '';
      var clusterLabel = version ? (version + (osShort ? ' · ' + osShort : '')) : 'n/a';
      var detailRows = [
        { label: 'API Server (192.168.86.100:6443)', value: apiUp == null ? 'n/a' : apiUp === 1 ? 'OK' : 'DOWN', sev: apiUp == null ? SEV.STALE : apiUp === 1 ? SEV.OK : SEV.CRIT },
        { label: 'Version', value: clusterLabel },
        { label: 'Pods', value: phases.Running + ' Running · ' + phases.Pending + ' Pending · ' + phases.Failed + ' Failed · ' + phases.Succeeded + ' Done' }
      ];
      nodes.forEach(function (n) {
        detailRows.push({
          label: 'Node · ' + n.name + (n.ip ? ' (' + n.ip + ')' : ''),
          value: n.ready ? 'Ready' : 'NotReady',
          sev: n.ready ? SEV.OK : SEV.CRIT
        });
      });
      unavailWorkloads.forEach(function (w) {
        detailRows.push({ label: w.kind + ' · ' + w.name, value: w.count + ' unavailable', sev: SEV.WARN });
      });
      notReadyPods.slice(0, 6).forEach(function (p) {
        detailRows.push({ label: 'Not Ready · ' + p, value: 'container not ready', sev: SEV.WARN });
      });
      restartList.slice(0, 5).forEach(function (r) {
        detailRows.push({ label: 'Restarts · ' + r.name, value: r.count + ' total', sev: r.count >= 10 ? SEV.WARN : null });
      });

      cards.push({
        id: 'k8s', title: 'Kubernetes (Talos)', order: 1, severity: sev,
        summary: reasons.length ? reasons[0] : 'all nodes and pods ready',
        metrics: [
          { label: 'Nodes', value: hasKsm ? readyNodes + '/' + totalNodes + ' ready' : 'n/a', sev: !hasKsm ? SEV.STALE : readyNodes < totalNodes ? SEV.CRIT : SEV.OK },
          { label: 'API', value: apiUp == null ? 'n/a' : apiUp === 1 ? 'OK' : 'DOWN', sev: apiUp == null ? SEV.STALE : apiUp === 1 ? SEV.OK : SEV.CRIT },
          { label: 'Pods', value: hasKsm ? phases.Running + ' up' + (phases.Pending + phases.Failed ? ' · ' + (phases.Pending + phases.Failed) + ' bad' : '') : 'n/a', sev: !hasKsm ? SEV.STALE : phases.Failed > 0 ? SEV.CRIT : (phases.Pending > 0 || notReadyPods.length > 0) ? SEV.WARN : SEV.OK },
          { label: 'Restarts (1h)', value: isNum(restarts1h) ? String(Math.round(restarts1h)) : (hasKsm ? '0' : 'n/a'), sev: isNum(restarts1h) && restarts1h >= 15 ? SEV.CRIT : isNum(restarts1h) && restarts1h >= 5 ? SEV.WARN : SEV.OK },
          { label: 'Cluster', value: clusterLabel, sev: unavailTotal > 0 ? SEV.WARN : SEV.OK, wide: true }
        ],
        detail: { rows: detailRows, note: 'Scraped via kube-state-metrics (192.168.86.101:30080) + blackbox-tls-cert API probe (.100:6443).' }
      });
    })();

    // 1c. TrueNAS (NAS)
    (function () {
      var n = ops.nas || {};
      var vmUp = firstVal(n.vmUp);
      var uiUp = firstVal(n.uiUp);
      var poolSize = firstVal(n.poolSize);
      var poolAvail = firstVal(n.poolAvail);
      var poolUsed = isNum(poolSize) && isNum(poolAvail) ? Math.max(0, poolSize - poolAvail) : null;
      var poolPct = isNum(poolUsed) && isNum(poolSize) && poolSize > 0 ? (poolUsed / poolSize) * 100 : null;
      var nfsErr = firstVal(n.nfsErr);
      var nfsOps = firstVal(n.nfsOps);
      var rx = firstVal(n.rx);
      var tx = firstVal(n.tx);
      var netTotal = (isNum(rx) || isNum(tx)) ? (isNum(rx) ? rx : 0) + (isNum(tx) ? tx : 0) : null;
      var cpu = firstVal(n.cpu);
      var memUsed = firstVal(n.memUsed);
      var memSize = firstVal(n.memSize);
      var memPct = isNum(memUsed) && isNum(memSize) && memSize > 0 ? (memUsed / memSize) * 100 : null;
      var uptime = firstVal(n.uptime);
      var certDays = firstVal(n.certDays);

      var hasAny = vmUp != null || uiUp != null || isNum(poolSize);
      var sev = SEV.OK, reasons = [];
      if (!hasAny) { sev = SEV.STALE; reasons.push('no NAS metrics'); }
      else {
        if (vmUp === 0) { sev = SEV.CRIT; reasons.push('TrueNAS VM down'); }
        if (uiUp === 0) { sev = SEV.CRIT; reasons.push('TrueNAS Web UI down'); }
        if (isNum(nfsErr) && nfsErr > 0) { sev = SEV.CRIT; reasons.push('NFS mount error'); }
        var capSev = sevFor('nasUsed', poolPct);
        if (capSev > SEV.OK) { sev = Math.max(sev, capSev); reasons.push('tank/media ' + fmtPct(poolPct, 1)); }
      }
      var capSevVal = sevFor('nasUsed', poolPct);
      var poolLabel = isNum(poolPct) ? fmtPct(poolPct, 1) + ' · ' + fmtBytes(poolAvail) + ' free' : 'n/a';

      cards.push({
        id: 'nas', title: 'TrueNAS (NAS)', order: 2, severity: sev,
        summary: reasons.length ? reasons[0] : 'tank/media and NFS healthy',
        metrics: [
          { label: 'Web UI', value: uiUp == null ? 'n/a' : uiUp === 1 ? 'OK' : 'DOWN', sev: uiUp == null ? SEV.STALE : uiUp === 1 ? SEV.OK : SEV.CRIT },
          { label: 'NFS', value: nfsErr == null ? 'n/a' : nfsErr === 0 ? 'OK' : 'ERROR', sev: nfsErr == null ? SEV.STALE : nfsErr === 0 ? SEV.OK : SEV.CRIT },
          { label: 'NFS Ops', value: isNum(nfsOps) ? Math.round(nfsOps) + '/s' : 'n/a', sev: SEV.OK },
          { label: 'Net I/O', value: fmtRate(netTotal), sev: SEV.OK },
          { label: 'tank/media', value: poolLabel, sev: capSevVal, pct: poolPct, wide: true }
        ],
        detail: {
          rows: [
            { label: 'VM (qemu/300 on tower1)', value: vmUp == null ? 'n/a' : vmUp === 1 ? 'Running · up ' + fmtUptime(uptime) : 'DOWN', sev: vmUp === 0 ? SEV.CRIT : vmUp === 1 ? SEV.OK : SEV.STALE },
            { label: 'Web UI (192.168.86.40:443)', value: uiUp == null ? 'n/a' : uiUp === 1 ? 'OK' + (isNum(certDays) ? ' · cert ' + fmtDays(certDays) : '') : 'DOWN', sev: uiUp === 0 ? SEV.CRIT : uiUp === 1 ? SEV.OK : SEV.STALE },
            { label: 'Pool tank/media', value: isNum(poolSize) ? fmtBytes(poolUsed) + ' / ' + fmtBytes(poolSize) + ' (' + fmtPct(poolPct, 1) + ') · ' + fmtBytes(poolAvail) + ' free' : 'n/a', sev: capSevVal },
            { label: 'NFSv4 mount health', value: nfsErr == null ? 'n/a' : nfsErr === 0 ? 'OK (0 errors)' : 'DEVICE ERROR', sev: nfsErr > 0 ? SEV.CRIT : nfsErr === 0 ? SEV.OK : SEV.STALE },
            { label: 'NFSv4 request rate', value: isNum(nfsOps) ? nfsOps.toFixed(1) + ' ops/s' : 'n/a' },
            { label: 'Network throughput', value: (isNum(rx) || isNum(tx)) ? '↓' + fmtRate(rx) + ' · ↑' + fmtRate(tx) : 'n/a' },
            { label: 'VM CPU / RAM (ZFS ARC)', value: (isNum(cpu) ? fmtPct(cpu * 100, 1) : 'n/a') + ' CPU · ' + (isNum(memPct) ? fmtPct(memPct) + ' (' + fmtBytes(memUsed) + '/' + fmtBytes(memSize) + ')' : 'n/a') }
          ],
          note: 'Metrics from Proxmox (qemu/300), NFSv4 mounts (tank/media), and HTTPS probe (.40:443). ZFS warn >=80%, crit >=90%.'
        }
      });
    })();

    // 2. Offsite backups
    (function () {
      var oMap = {};
      (ops.offsite || []).forEach(function (r) {
        var name = r.metric && r.metric.__name__;
        var v = parseFloat(r.value && r.value[1]);
        if (name && isNum(v)) oMap[name] = v;
      });
      var kitTs = oMap.offsite_kit_last_success_timestamp;
      var kitFail = oMap.offsite_kit_failed_sources;
      var kitBytes = oMap.offsite_kit_last_bytes;
      var kitAge = isNum(kitTs) && kitTs > 0 ? Math.max(0, now - kitTs) : null;
      var kitSev = SEV.OK;
      if (isNum(kitFail) && kitFail > 0) kitSev = SEV.CRIT;
      else if (kitAge == null) kitSev = SEV.STALE;
      else if (kitAge > 36 * 3600) kitSev = SEV.CRIT;
      else if (kitAge > 28 * 3600) kitSev = SEV.WARN;

      var pbs = evalOffsitePush('offsite_pbs', oMap, now);
      var photos = evalOffsitePush('offsite_photos', oMap, now);

      var worst = Math.max(kitSev, pbs.sev, photos.sev);
      var reasons = [];
      if (kitSev > SEV.OK) reasons.push(kitFail > 0 ? 'kit ' + kitFail + ' failed sources' : 'kit ' + (kitAge != null ? fmtAge(kitAge) : 'no data'));
      if (pbs.sev > SEV.OK) reasons.push('PBS ' + pbs.text);
      if (photos.sev > SEV.OK) reasons.push('Photos ' + photos.text);
      var summary = reasons.length ? reasons[0] : ((pbs.seeding || photos.seeding) ? 'initial cloud seed active' : 'all backups fresh');

      cards.push({
        id: 'offsite', title: 'Offsite Backups', order: 1, severity: worst, summary: summary,
        metrics: [
          { label: 'Rebuild Kit', value: kitAge != null ? fmtAge(kitAge) : 'n/a', sev: kitSev, wide: true },
          { label: 'PBS Push', value: pbs.text, sev: pbs.sev, pct: pbs.seeding ? pbs.pct : null, wide: true },
          { label: 'Immich Photos', value: photos.text, sev: photos.sev, pct: photos.seeding ? photos.pct : null, wide: true }
        ],
        detail: {
          rows: [
            { label: 'Rebuild Kit (pve1)', value: (kitAge != null ? fmtAge(kitAge) : 'no data') + (isNum(kitBytes) ? ' · ' + fmtBytes(kitBytes) : '') + (isNum(kitFail) ? ' · ' + kitFail + ' failed' : ''), sev: kitSev },
            { label: 'PBS Datastore (CT 223)', value: pbs.detail, sev: pbs.sev },
            { label: 'Immich Originals (CT 230)', value: photos.detail, sev: photos.sev }
          ],
          note: 'Encrypted S3 offsite copies (us-west-2). Initial PBS/Photos seeds track last progress age until first full pass completes.'
        }
      });
    })();

    // 3. TLS Certificates
    (function () {
      var certs = ops.certs || [];
      var sev = SEV.OK, summary = 'all certs valid';
      if (!certs.length) { sev = SEV.STALE; summary = 'no cert data'; }
      else {
        certs.forEach(function (x) { if (x.severity > sev) sev = x.severity; });
        var soonest = certs.slice().sort(function (a, b) { return a.days - b.days; })[0];
        summary = soonest.name + ': ' + fmtDays(soonest.days) + ' left';
      }
      var traefik = certs.filter(function (x) { return x.scope === 'traefik'; });
      var infra = certs.filter(function (x) { return x.scope === 'infra'; });
      var tMin = traefik.length ? Math.min.apply(null, traefik.map(function (x) { return x.days; })) : null;
      var iMin = infra.length ? Math.min.apply(null, infra.map(function (x) { return x.days; })) : null;
      var okCount = certs.filter(function (x) { return x.severity === SEV.OK; }).length;

      cards.push({
        id: 'certs', title: 'TLS Certificates', order: 2, severity: sev, summary: summary,
        metrics: [
          { label: 'Traefik Wildcard', value: fmtDays(tMin), sev: tMin == null ? SEV.STALE : tMin < 3 ? SEV.CRIT : tMin < 14 ? SEV.WARN : SEV.OK },
          { label: 'Backend Soonest', value: fmtDays(iMin), sev: iMin == null ? SEV.STALE : iMin < 1 ? SEV.CRIT : iMin < 7 ? SEV.WARN : SEV.OK },
          { label: 'Monitored OK', value: okCount + '/' + certs.length, sev: okCount < certs.length ? sev : SEV.OK, wide: true }
        ],
        detail: {
          rows: certs.map(function (x) { return { label: x.name + ' (' + x.scope + ')', value: fmtDays(x.days) + ' left', sev: x.severity }; }),
          note: 'Thresholds match alerts.yml: Traefik <14d warn / <3d crit; infra backends <7d warn / <1d crit.'
        }
      });
    })();

    // 4. Network & WiFi
    (function () {
      var n = ops.nest || {};
      var wan = firstVal(n.wanOnline);
      var pointsUp = sumVals(n.pointsUp);
      var pointsKnown = firstVal(n.pointsKnown);
      var loopDelta = firstVal(n.loopDelta10m);
      var loopEnabled = firstVal(n.loopEnabled);
      var uptime = firstVal(n.uptime);
      var dns = ops.dnsOk;

      var sev = SEV.OK, reasons = [];
      if (wan == null && pointsKnown == null) { sev = SEV.STALE; reasons.push('no Nest WiFi data'); }
      else {
        if (wan === 0) { sev = SEV.CRIT; reasons.push('WAN offline'); }
        if (isNum(pointsKnown) && pointsKnown === 0) { sev = Math.max(sev, SEV.WARN); reasons.push('0 points known'); }
        else if (isNum(pointsUp) && isNum(pointsKnown) && pointsUp < pointsKnown) { sev = Math.max(sev, SEV.WARN); reasons.push('Nest point down'); }
        if (isNum(loopDelta) && loopDelta > 5) { sev = Math.max(sev, SEV.WARN); reasons.push('LAN loop: ' + Math.round(loopDelta) + ' frames/10m'); }
        if (loopEnabled === 0) { sev = Math.max(sev, SEV.WARN); reasons.push('loop detector off'); }
      }
      if (dns === 0) { sev = Math.max(sev, SEV.WARN); reasons.push('dnsmasq .35 down'); }

      cards.push({
        id: 'network', title: 'Network & WiFi', order: 3, severity: sev,
        summary: reasons.length ? reasons[0] : 'WAN online, no L2 loops',
        metrics: [
          { label: 'WAN', value: wan == null ? 'n/a' : wan === 1 ? 'Online' : 'OFFLINE', sev: wan == null ? SEV.STALE : wan === 1 ? SEV.OK : SEV.CRIT },
          { label: 'Nest Points', value: isNum(pointsUp) && isNum(pointsKnown) ? pointsUp + '/' + pointsKnown : 'n/a', sev: (isNum(pointsUp) && isNum(pointsKnown) && pointsUp < pointsKnown) ? SEV.WARN : SEV.OK },
          { label: 'Loop (10m)', value: isNum(loopDelta) ? Math.round(loopDelta) + ' fr' : 'n/a', sev: isNum(loopDelta) && loopDelta > 5 ? SEV.WARN : SEV.OK },
          { label: 'DNS (.35)', value: dns == null ? 'n/a' : dns === 1 ? 'OK' : 'DOWN', sev: dns == null ? SEV.STALE : dns === 1 ? SEV.OK : SEV.WARN }
        ],
        detail: {
          rows: [
            { label: 'Router WAN', value: wan == null ? 'n/a' : wan === 1 ? 'Online' : 'OFFLINE', sev: wan === 0 ? SEV.CRIT : SEV.OK },
            { label: 'Nest points up', value: isNum(pointsUp) && isNum(pointsKnown) ? pointsUp + ' / ' + pointsKnown : 'n/a' },
            { label: 'Router uptime', value: fmtUptime(uptime) },
            { label: 'LAN reflected frames (10m)', value: isNum(loopDelta) ? String(Math.round(loopDelta)) : 'n/a', sev: isNum(loopDelta) && loopDelta > 5 ? SEV.WARN : SEV.OK },
            { label: 'Loop detector', value: loopEnabled == null ? 'n/a' : loopEnabled === 1 ? 'Enabled' : 'Disabled', sev: loopEnabled === 0 ? SEV.WARN : SEV.OK },
            { label: 'Internal DNS (192.168.86.35)', value: dns == null ? 'n/a' : dns === 1 ? 'OK' : 'DOWN', sev: dns === 0 ? SEV.WARN : SEV.OK }
          ],
          note: 'Nest Wifi Pro router (.1) via nest-exporter + blackbox-dns probe for dnsmasq (.35).'
        }
      });
    })();

    // 5. UPS Power
    (function () {
      var u = ops.ups || {};
      var charge = firstVal(u.charge);
      var load = firstVal(u.load);
      var volts = firstVal(u.inputVoltage);
      var flags = {};
      (u.status || []).forEach(function (r) {
        var f = r.metric && r.metric.flag;
        var v = parseFloat(r.value && r.value[1]);
        if (f && v === 1) flags[f] = true;
      });
      var hasUps = isNum(charge) || isNum(load) || Object.keys(flags).length > 0;
      var statusTxt = !hasUps ? 'n/a' : flags.LB ? 'LOW BATT' : flags.OB ? 'ON BATTERY' : flags.OL ? 'Online' : Object.keys(flags).join(' ') || 'unknown';
      var sev = SEV.OK, reasons = [];
      if (!hasUps) { sev = SEV.STALE; reasons.push('no UPS metrics'); }
      else {
        if (flags.LB) { sev = SEV.CRIT; reasons.push('UPS low battery'); }
        else if (flags.OB) { sev = Math.max(sev, SEV.WARN); reasons.push('UPS on battery'); }
        if (isNum(charge) && charge < 30) { sev = SEV.CRIT; reasons.push('battery ' + fmtPct(charge)); }
        else if (isNum(charge) && charge < 80) { sev = Math.max(sev, SEV.WARN); reasons.push('battery ' + fmtPct(charge)); }
        var lSev = sevFor('upsLoad', load);
        if (lSev > SEV.OK) { sev = Math.max(sev, lSev); reasons.push('load ' + fmtPct(load)); }
      }

      cards.push({
        id: 'ups', title: 'UPS Power', order: 4, severity: sev,
        summary: reasons.length ? reasons[0] : 'thinkcentre3 UPS online',
        metrics: [
          { label: 'Status', value: statusTxt, sev: flags.LB ? SEV.CRIT : flags.OB ? SEV.WARN : hasUps ? SEV.OK : SEV.STALE },
          { label: 'Battery', value: fmtPct(charge), sev: !isNum(charge) ? SEV.STALE : charge < 30 ? SEV.CRIT : charge < 80 ? SEV.WARN : SEV.OK, pct: charge },
          { label: 'Load', value: fmtPct(load), sev: sevFor('upsLoad', load), pct: load },
          { label: 'Input', value: isNum(volts) ? Math.round(volts) + ' V' : 'n/a', sev: SEV.OK }
        ],
        detail: {
          rows: [
            { label: 'Unit', value: 'ups-thinkcentre3 (CPS CST135UC2)' },
            { label: 'Status flags', value: Object.keys(flags).join(', ') || 'none', sev: flags.LB ? SEV.CRIT : flags.OB ? SEV.WARN : SEV.OK },
            { label: 'Battery charge', value: fmtPct(charge) },
            { label: 'Load', value: fmtPct(load) },
            { label: 'Input voltage', value: isNum(volts) ? volts.toFixed(1) + ' V' : 'n/a' }
          ],
          note: 'Covers thinkcentre3 UPS only (tower1 UPS has no NUT exporter).'
        }
      });
    })();

    // 6. Scrapes & Alerts
    (function () {
      var sc = ops.scrapes || {};
      var upCnt = firstVal(sc.upCount);
      var totalCnt = firstVal(sc.totalCount);
      var downList = (sc.down || []).map(function (r) {
        var m = r.metric || {};
        return { job: m.job || 'unknown', instance: m.instance || '' };
      });
      var firing = ops.firingAlerts || [];
      var critAlerts = firing.filter(function (a) { return a.severity === 'critical'; });
      var warnAlerts = firing.filter(function (a) { return a.severity !== 'critical'; });

      var sev = SEV.OK, reasons = [];
      if (!isNum(totalCnt) || totalCnt === 0) { sev = SEV.STALE; reasons.push('no scrape data'); }
      else {
        if (critAlerts.length > 0) { sev = SEV.CRIT; reasons.push(critAlerts.length + ' critical alert' + (critAlerts.length > 1 ? 's' : '')); }
        if (downList.length >= 3) { sev = SEV.CRIT; reasons.push(downList.length + ' scrape targets down'); }
        else if (downList.length > 0) { sev = Math.max(sev, SEV.WARN); reasons.push(downList.length + ' scrape target down'); }
        if (warnAlerts.length > 0) { sev = Math.max(sev, SEV.WARN); reasons.push(warnAlerts.length + ' warning alert' + (warnAlerts.length > 1 ? 's' : '')); }
      }

      var detailRows = [];
      firing.forEach(function (a) {
        detailRows.push({
          label: 'ALERT · ' + a.name + (a.instance ? ' (' + a.instance + ')' : ''),
          value: a.summary || a.severity,
          sev: a.severity === 'critical' ? SEV.CRIT : SEV.WARN
        });
      });
      downList.forEach(function (d) {
        detailRows.push({ label: 'DOWN SCRAPE · ' + d.job, value: d.instance, sev: SEV.CRIT });
      });
      if (!detailRows.length) detailRows.push({ label: 'Status', value: 'All scrape targets up, 0 active alerts', sev: SEV.OK });

      cards.push({
        id: 'scrapes', title: 'Scrapes & Alerts', order: 5, severity: sev,
        summary: reasons.length ? reasons[0] : (isNum(totalCnt) ? upCnt + '/' + totalCnt + ' targets up, all clear' : 'waiting'),
        metrics: [
          { label: 'Targets Up', value: isNum(upCnt) && isNum(totalCnt) ? upCnt + '/' + totalCnt : 'n/a', sev: downList.length ? (downList.length >= 3 ? SEV.CRIT : SEV.WARN) : SEV.OK },
          { label: 'Firing Alerts', value: String(firing.length), sev: critAlerts.length ? SEV.CRIT : warnAlerts.length ? SEV.WARN : SEV.OK },
          { label: 'Critical', value: String(critAlerts.length), sev: critAlerts.length ? SEV.CRIT : SEV.OK },
          { label: 'Warning', value: String(warnAlerts.length), sev: warnAlerts.length ? SEV.WARN : SEV.OK }
        ],
        detail: { rows: detailRows, note: 'Watchdog heartbeat alert is filtered out; click Grafana/Alerts in header for history.' }
      });
    })();

    cards.sort(function (a, b) {
      if (b.severity !== a.severity) return b.severity - a.severity;
      return a.order - b.order;
    });
    return cards;
  }

  return {
    SEV: SEV, SEV_LABEL: SEV_LABEL, THRESH: THRESH, LABEL: LABEL, NE_ALIAS: NE_ALIAS,
    CERT_NAMES: CERT_NAMES, PROBE_NAMES: PROBE_NAMES,
    sevFor: sevFor, fmtPct: fmtPct, fmtTemp: fmtTemp, fmtLoad: fmtLoad, fmtRate: fmtRate,
    fmtBytes: fmtBytes, fmtUptime: fmtUptime, fmtMs: fmtMs, fmtAge: fmtAge, fmtDays: fmtDays, fmtCount: fmtCount,
    sparkPath: sparkPath, toMap: toMap, firstVal: firstVal, sumVals: sumVals, byId: byId, byInstance: byInstance,
    neInstanceFor: neInstanceFor, buildHosts: buildHosts, sortHosts: sortHosts, summarize: summarize,
    activeAlerts: activeAlerts, buildCerts: buildCerts, buildProbes: buildProbes, buildSubsystems: buildSubsystems,
    isNum: isNum
  };
});
