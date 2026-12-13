/*
 * hostboard.app.js - fetches from Prometheus (through nginx's read-only /prom/ proxy) and renders the ops board.
 * All DOM is built with createElement/textContent (never innerHTML), so a hostname/label can never inject markup.
 * Status logic lives in hostboard.logic.js (unit-tested); this file is only fetching and drawing.
 */
(function () {
  'use strict';
  var HB = window.HB;
  var REFRESH_MS = 15000;      // live numbers
  var SPARK_MS = 60000;        // sparkline history
  var STALE_AFTER_MS = 45000;  // grey the board out if data is older than this
  var SVGNS = 'http://www.w3.org/2000/svg';

  // ---- queries (instant) ----
  var Q = {
    // Running instances (Proxmox + node-exporter)
    nodeInfo: 'max by (id, name) (pve_node_info)',
    guestInfo: 'max by (id, name, node, type) (pve_guest_info)',
    pveUp: 'max by (id) (pve_up)',
    pveOnboot: 'max by (id) (pve_onboot_status)',
    pveCpu: 'max by (id) (pve_cpu_usage_ratio)',
    pveMemUsed: 'max by (id) (pve_memory_usage_bytes{id=~"lxc/.*|qemu/.*"})',
    pveMemSize: 'max by (id) (pve_memory_size_bytes{id=~"lxc/.*|qemu/.*"})',
    pveUptime: 'max by (id) (pve_uptime_seconds)',
    pveRx: 'max by (id) (rate(pve_network_receive_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]))',
    pveTx: 'max by (id) (rate(pve_network_transmit_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]))',
    neUp: 'max by (instance) (up{job="node-exporter"})',
    neLoad: 'max by (instance) (node_load1{job="node-exporter"})',
    neCores: 'count by (instance) (count by (instance, cpu) (node_cpu_seconds_total{job="node-exporter",mode="idle"}))',
    neRam: 'max by (instance) (100 * (1 - node_memory_MemAvailable_bytes{job="node-exporter"} / node_memory_MemTotal_bytes{job="node-exporter"}))',
    neSwap: 'max by (instance) (100 * (1 - node_memory_SwapFree_bytes{job="node-exporter"} / node_memory_SwapTotal_bytes{job="node-exporter"}))',
    neDisk: 'max by (instance) (100 * (1 - node_filesystem_avail_bytes{job="node-exporter",mountpoint="/",fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{job="node-exporter",mountpoint="/",fstype!~"tmpfs|overlay"}))',
    neCpu: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{job="node-exporter",role="hypervisor",mode="idle"}[2m])))',
    neTemp: 'max by (instance) (node_hwmon_temp_celsius{job="node-exporter",role="hypervisor"})',
    neRx: 'sum by (instance) (rate(node_network_receive_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))',
    neTx: 'sum by (instance) (rate(node_network_transmit_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))',
    thinData: 'max by (instance) (lvm_thinpool_data_percent)',
    thinMeta: 'max by (instance) (lvm_thinpool_metadata_percent)',

    // Ceph storage
    cephHealth: 'ceph_health_status',
    cephPgTotal: 'ceph_pg_total',
    cephPgActive: 'ceph_pg_active',
    cephPgClean: 'ceph_pg_clean',
    cephOsdUp: 'ceph_osd_up',
    cephOsdIn: 'ceph_osd_in',
    cephLat: 'avg_over_time(ceph_osd_commit_latency_ms[15m])',
    cephUsed: 'ceph_cluster_total_used_bytes',
    cephTotal: 'ceph_cluster_total_bytes',

    // Offsite backups (kit, PBS, Immich photos)
    offsite: '{__name__=~"offsite_(kit|pbs|photos)_.*"}',

    // TLS certificates (aligned with alerts.yml)
    traefikCerts: '(max by (cn, sans) (traefik_tls_certs_not_after) - time()) / 86400',
    infraCerts: '(probe_ssl_earliest_cert_expiry{job="blackbox-tls-cert"} - time()) / 86400',

    // Services & blackbox probes
    probeSuccess: 'probe_success{job=~"blackbox-http|blackbox-https|blackbox-https-auth|blackbox-https-insecure|blackbox-https-keystone|blackbox-dns"}',
    probeDur: 'probe_duration_seconds{job=~"blackbox-http|blackbox-https|blackbox-https-auth|blackbox-https-insecure|blackbox-https-keystone|blackbox-dns"}',

    // Nest WiFi & LAN loop detector
    nestWan: 'nest_wan_online',
    nestUp: 'nest_up',
    nestKnown: 'nest_points_known',
    nestLoop10m: 'sum(increase(nest_lan_reflected_frames_total[10m]))',
    nestLoopOn: 'min(nest_loop_detector_enabled)',
    nestUptime: 'min(nest_uptime_seconds)',

    // UPS power (NUT)
    upsCharge: 'network_ups_tools_battery_charge',
    upsLoad: 'network_ups_tools_ups_load',
    upsVolts: 'network_ups_tools_input_voltage',
    upsStatus: 'network_ups_tools_ups_status == 1',

    // Kubernetes (Talos) via kube-state-metrics + API TLS probe
    k8sApiUp: 'probe_success{job="blackbox-tls-cert",instance="192.168.86.100:6443"}',
    k8sNodesInfo: 'kube_node_info',
    k8sNodesReady: 'kube_node_status_condition{condition="Ready",status="true"}',
    k8sPodsPhase: 'sum by (phase) (kube_pod_status_phase == 1)',
    k8sPodsNotReady: 'kube_pod_container_status_ready == 0 and on (namespace, pod) kube_pod_status_phase{phase="Running"} == 1',
    k8sRestarts1h: 'sum(increase(kube_pod_container_status_restarts_total[1h]))',
    k8sRestartsTotal: 'sum by (namespace, pod) (kube_pod_container_status_restarts_total) > 0',
    k8sDeploysUnavail: 'kube_deployment_status_replicas_unavailable > 0',
    k8sDsUnavail: 'kube_daemonset_status_number_unavailable > 0',

    // TrueNAS (VM qemu/300 + NFSv4 tank/media pool + HTTPS UI probe)
    nasVmUp: 'max(pve_up{id="qemu/300"})',
    nasUiUp: 'probe_success{job="blackbox-https-insecure",instance="https://192.168.86.40:443"}',
    nasPoolSize: 'max(node_filesystem_size_bytes{device=~"192\\\\.168\\\\.86\\\\.40:.*",fstype=~"nfs.*"})',
    nasPoolAvail: 'max(node_filesystem_avail_bytes{device=~"192\\\\.168\\\\.86\\\\.40:.*",fstype=~"nfs.*"})',
    nasNfsErr: 'max(node_filesystem_device_error{device=~"192\\\\.168\\\\.86\\\\.40:.*",fstype=~"nfs.*"})',
    nasNfsOps: 'sum(rate(node_nfs_requests_total[2m]))',
    nasRx: 'max(rate(pve_network_receive_bytes_total{id="qemu/300"}[2m]))',
    nasTx: 'max(rate(pve_network_transmit_bytes_total{id="qemu/300"}[2m]))',
    nasCpu: 'max(pve_cpu_usage_ratio{id="qemu/300"})',
    nasMemUsed: 'max(pve_memory_usage_bytes{id="qemu/300"})',
    nasMemSize: 'max(pve_memory_size_bytes{id="qemu/300"})',
    nasUptime: 'max(pve_uptime_seconds{id="qemu/300"})',
    nasCertDays: '(probe_ssl_earliest_cert_expiry{job="blackbox-https-insecure",instance="https://192.168.86.40:443"} - time()) / 86400',

    // Scrape target health
    upCount: 'count(up == 1)',
    totalCount: 'count(up)',
    downTargets: 'up == 0'
  };

  // ---- queries (1h history for host card sparklines) ----
  var QS = {
    pveCpu: '100 * max by (id) (pve_cpu_usage_ratio)',
    pveRam: '100 * max by (id) (pve_memory_usage_bytes{id=~"lxc/.*|qemu/.*"} / pve_memory_size_bytes{id=~"lxc/.*|qemu/.*"})',
    neRam: Q.neRam,
    neSwap: Q.neSwap,
    pveNet: 'max by (id) (rate(pve_network_receive_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]) + rate(pve_network_transmit_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]))',
    neNet: 'sum by (instance) (rate(node_network_receive_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]) + rate(node_network_transmit_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))'
  };

  var state = {
    hosts: [], subsystems: [], probes: [], certs: [], alerts: [],
    history: {}, lastOk: 0, paused: false, view: 'all',
    selected: null, selectedKind: null, detailAt: 0,
    timer: null, sparkTimer: null
  };
  var params = new URLSearchParams(location.search);
  var isWall = params.get('wall') === '1';
  if (isWall) document.body.classList.add('wall');

  // ---- tiny DOM helpers ----
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function svg(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  var $ = function (id) { return document.getElementById(id); };

  // ---- fetching ----
  function api(path, qs) {
    var u = '/prom/api/v1/' + path + '?' + Object.keys(qs || {}).map(function (k) { return k + '=' + encodeURIComponent(qs[k]); }).join('&');
    return fetch(u, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (j.status !== 'success') throw new Error(j.error || 'query failed');
      return j.data;
    });
  }
  function inst(expr) { return api('query', { query: expr }).then(function (d) { return d.result; }); }

  function fetchLive() {
    var keys = Object.keys(Q);
    return Promise.allSettled(keys.map(function (k) { return inst(Q[k]); }).concat([api('alerts', {}).then(function (d) { return d.alerts; })]))
      .then(function (res) {
        var out = {}, errors = 0;
        keys.forEach(function (k, i) { if (res[i].status === 'fulfilled') out[k] = res[i].value; else { out[k] = []; errors++; } });
        var alerts = res[keys.length].status === 'fulfilled' ? res[keys.length].value : [];
        if (res[keys.length].status !== 'fulfilled') errors++;
        return { raw: out, alerts: alerts, errors: errors, total: keys.length + 1 };
      });
  }

  function assembleHosts(raw) {
    var id = HB.byId, ins = HB.byInstance, M = HB.toMap;
    return {
      nodeInfo: raw.nodeInfo, guestInfo: raw.guestInfo,
      pve: {
        up: M(raw.pveUp, id), onboot: M(raw.pveOnboot, id), cpu: M(raw.pveCpu, id), memUsed: M(raw.pveMemUsed, id),
        memSize: M(raw.pveMemSize, id), uptime: M(raw.pveUptime, id), rx: M(raw.pveRx, id), tx: M(raw.pveTx, id)
      },
      ne: {
        up: M(raw.neUp, ins), load: M(raw.neLoad, ins), cores: M(raw.neCores, ins), ram: M(raw.neRam, ins), swap: M(raw.neSwap, ins),
        disk: M(raw.neDisk, ins), cpu: M(raw.neCpu, ins), temp: M(raw.neTemp, ins), rx: M(raw.neRx, ins), tx: M(raw.neTx, ins),
        thinData: M(raw.thinData, ins), thinMeta: M(raw.thinMeta, ins)
      }
    };
  }

  function assembleOps(raw, certs, probes, firingAlerts) {
    var dnsProbe = probes.filter(function (p) { return p.scope === 'dns'; })[0];
    return {
      ceph: {
        health: raw.cephHealth, pgTotal: raw.cephPgTotal, pgActive: raw.cephPgActive, pgClean: raw.cephPgClean,
        osdUp: raw.cephOsdUp, osdIn: raw.cephOsdIn, commitLatMs: raw.cephLat,
        usedBytes: raw.cephUsed, totalBytes: raw.cephTotal
      },
      k8s: {
        apiUp: raw.k8sApiUp, nodesInfo: raw.k8sNodesInfo, nodesReady: raw.k8sNodesReady,
        podsPhase: raw.k8sPodsPhase, podsNotReady: raw.k8sPodsNotReady,
        restarts1h: raw.k8sRestarts1h, restartsTotal: raw.k8sRestartsTotal,
        deploysUnavail: raw.k8sDeploysUnavail, dsUnavail: raw.k8sDsUnavail
      },
      nas: {
        vmUp: raw.nasVmUp, uiUp: raw.nasUiUp, poolSize: raw.nasPoolSize, poolAvail: raw.nasPoolAvail,
        nfsErr: raw.nasNfsErr, nfsOps: raw.nasNfsOps, rx: raw.nasRx, tx: raw.nasTx,
        cpu: raw.nasCpu, memUsed: raw.nasMemUsed, memSize: raw.nasMemSize, uptime: raw.nasUptime,
        certDays: raw.nasCertDays
      },
      offsite: raw.offsite,
      certs: certs,
      nest: {
        wanOnline: raw.nestWan, pointsUp: raw.nestUp, pointsKnown: raw.nestKnown,
        loopDelta10m: raw.nestLoop10m, loopEnabled: raw.nestLoopOn, uptime: raw.nestUptime
      },
      dnsOk: dnsProbe ? (dnsProbe.up ? 1 : 0) : null,
      ups: { charge: raw.upsCharge, load: raw.upsLoad, inputVoltage: raw.upsVolts, status: raw.upsStatus },
      scrapes: { upCount: raw.upCount, totalCount: raw.totalCount, down: raw.downTargets },
      firingAlerts: firingAlerts
    };
  }

  function rangeAll(expr, seconds, step) {
    var end = Math.floor(Date.now() / 1000);
    return api('query_range', { query: expr, start: end - seconds, end: end, step: step }).then(function (d) { return d.result; });
  }
  function seriesMap(result, keyFn, seconds, step) {
    var end = Math.floor(Date.now() / 1000), start = end - seconds, n = Math.floor(seconds / step) + 1, out = {};
    (result || []).forEach(function (r) {
      var k = keyFn(r.metric || {});
      if (k == null) return;
      var arr = new Array(n).fill(null);
      r.values.forEach(function (p) {
        var i = Math.round((p[0] - start) / step);
        var v = parseFloat(p[1]);
        if (i >= 0 && i < n && isFinite(v)) arr[i] = v;
      });
      out[k] = arr;
    });
    return out;
  }
  function fetchHistory() {
    var secs = 3600, step = 60, keys = Object.keys(QS);
    return Promise.allSettled(keys.map(function (k) { return rangeAll(QS[k], secs, step); })).then(function (res) {
      var h = {};
      keys.forEach(function (k, i) {
        if (res[i].status !== 'fulfilled') return;
        h[k] = seriesMap(res[i].value, k.indexOf('ne') === 0 ? HB.byInstance : HB.byId, secs, step);
      });
      state.history = h;
    });
  }

  // ---- rendering ----
  function sevClass(s) { return s === HB.SEV.CRIT ? 'crit' : s === HB.SEV.WARN ? 'warn' : s === HB.SEV.STALE ? 'stale' : s === HB.SEV.OFF ? 'off' : 'ok'; }

  function sparkline(values, lo, hi) {
    var s = svg('svg', { 'class': 'spark', viewBox: '0 0 100 22', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    var d = values ? HB.sparkPath(values, 100, 22, lo, hi) : '';
    if (d) s.appendChild(svg('path', { d: d }));
    return s;
  }
  function metric(label, valueText, sev, opts) {
    opts = opts || {};
    var box = el('div', 'metric' + (opts.wide ? ' wide' : ''));
    var row = el('div', 'row');
    row.appendChild(el('span', 'lbl', label));
    var cls = 'val' + (valueText === 'n/a' ? ' na' : sev === HB.SEV.CRIT ? ' crit' : sev === HB.SEV.WARN ? ' warn' : '');
    row.appendChild(el('span', cls, valueText));
    box.appendChild(row);
    if (opts.pct != null && HB.isNum(opts.pct)) {
      var m = el('span', 'meter'), i = el('i', sev === HB.SEV.CRIT ? 'crit' : sev === HB.SEV.WARN ? 'warn' : '');
      i.style.width = Math.max(0, Math.min(100, opts.pct)).toFixed(0) + '%';
      m.appendChild(i); box.appendChild(m);
    }
    if (opts.spark !== undefined) box.appendChild(sparkline(opts.spark, opts.lo, opts.hi));
    return box;
  }
  function histFor(h, which) {
    var H = state.history;
    if (which === 'cpu') return H.pveCpu && H.pveCpu[h.id];
    if (which === 'ram') return (H.neRam && h.neInstance && H.neRam[h.neInstance]) || (H.pveRam && H.pveRam[h.id]);
    if (which === 'swap') return H.neSwap && h.neInstance && H.neSwap[h.neInstance];
    if (which === 'net') return (h.kind === 'hypervisor' && H.neNet && H.neNet[h.neInstance]) || (H.pveNet && H.pveNet[h.id]);
    return null;
  }

  function subsystemCard(sub) {
    var c = el('article', 'card sev-' + sevClass(sub.severity));
    if (Date.now() - state.lastOk > STALE_AFTER_MS) c.classList.add('stale-data');
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    c.setAttribute('aria-label', sub.title + ', ' + HB.SEV_LABEL[sub.severity] + ', ' + sub.summary);

    var head = el('div', 'card-head');
    head.appendChild(el('h3', null, sub.title));
    head.appendChild(el('span', 'pill ' + sevClass(sub.severity), HB.SEV_LABEL[sub.severity]));
    c.appendChild(head);

    var rCls = sub.severity === HB.SEV.CRIT ? 'crit' : sub.severity === HB.SEV.WARN ? 'warn' : 'calm';
    c.appendChild(el('p', 'reason ' + rCls, sub.summary));

    var g = el('div', 'metrics');
    sub.metrics.forEach(function (m) {
      g.appendChild(metric(m.label, m.value, m.sev, { pct: m.pct, wide: m.wide }));
    });
    c.appendChild(g);

    var open = function () { openSubsystemDetail(sub); };
    c.addEventListener('click', open);
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return c;
  }

  function probeTile(p) {
    var node = p.href ? el('a', 'probe sev-' + sevClass(p.severity)) : el('div', 'probe sev-' + sevClass(p.severity));
    if (p.href) {
      node.href = p.href;
      node.target = '_blank';
      node.rel = 'noopener noreferrer';
    } else {
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      var open = function () { openProbeDetail(p); };
      node.addEventListener('click', open);
      node.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }
    node.title = p.instance + ' (' + p.job + ')';
    node.appendChild(el('span', 'dot'));
    node.appendChild(el('span', 'p-name', p.name));
    node.appendChild(el('span', 'p-scope', p.scope === 'public' ? 'web' : p.scope === 'dns' ? 'dns' : 'int'));
    node.appendChild(el('span', 'p-lat', p.up ? HB.fmtMs(p.latencySec) : 'DOWN'));
    return node;
  }

  function hostCard(h) {
    var m = h.metrics, S = HB.sevFor;
    var c = el('article', 'card sev-' + sevClass(h.severity));
    if (Date.now() - state.lastOk > STALE_AFTER_MS) c.classList.add('stale-data');
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    c.setAttribute('aria-label', h.name + ', ' + HB.SEV_LABEL[h.severity] + (h.reason ? ', ' + h.reason : ''));
    c.dataset.id = h.id;

    var head = el('div', 'card-head');
    head.appendChild(el('h3', null, h.name));
    head.appendChild(el('span', 'pill ' + sevClass(h.severity), HB.SEV_LABEL[h.severity]));
    c.appendChild(head);
    var sub = [h.id, h.kind === 'hypervisor' ? 'hypervisor' : 'on ' + h.node];
    if (HB.isNum(m.uptime)) sub.push('up ' + HB.fmtUptime(m.uptime));
    c.appendChild(el('div', 'card-sub', sub.join(' · ')));
    var worstCls = h.severity === HB.SEV.CRIT ? 'crit' : h.severity === HB.SEV.WARN ? 'warn' : 'calm';
    c.appendChild(el('p', 'reason ' + worstCls, h.reason || (h.severity === HB.SEV.OK ? 'all normal' : '')));

    var g = el('div', 'metrics');
    g.appendChild(metric('CPU', HB.fmtPct(m.cpu), S('cpu', m.cpu), { pct: m.cpu, spark: histFor(h, 'cpu'), lo: 0, hi: 100 }));
    g.appendChild(metric('RAM', HB.fmtPct(m.ram), S('ram', m.ram), { pct: m.ram, spark: histFor(h, 'ram'), lo: 0, hi: 100 }));
    if (h.hasNodeExporter) {
      g.appendChild(metric('Swap', HB.fmtPct(m.swap), S('swap', m.swap), { pct: m.swap, spark: histFor(h, 'swap'), lo: 0, hi: 100 }));
      if (h.kind === 'hypervisor') g.appendChild(metric('Load / core', HB.isNum(m.loadPerCore) ? HB.fmtLoad(m.loadPerCore) : 'n/a', S('loadPerCore', m.loadPerCore), { pct: HB.isNum(m.loadPerCore) ? Math.min(100, (m.loadPerCore / 2) * 100) : null }));
    }
    var net = (HB.isNum(m.rx) || HB.isNum(m.tx)) ? '↓' + HB.fmtRate(m.rx) + ' ↑' + HB.fmtRate(m.tx) : 'n/a';
    g.appendChild(metric('Network', net, HB.SEV.OK, { spark: histFor(h, 'net'), wide: true }));
    if (h.kind === 'hypervisor') {
      g.appendChild(metric('Temp', HB.fmtTemp(m.temp), S('temp', m.temp), { pct: HB.isNum(m.temp) ? m.temp : null }));
      g.appendChild(metric('Thin pool', HB.fmtPct(m.thinData), S('thinData', m.thinData), { pct: m.thinData }));
      g.appendChild(metric('Thin meta', HB.fmtPct(m.thinMeta, 1), S('thinMeta', m.thinMeta), { pct: m.thinMeta }));
    }
    if (HB.isNum(m.disk)) g.appendChild(metric('Disk /', HB.fmtPct(m.disk), S('disk', m.disk), { pct: m.disk }));
    c.appendChild(g);
    if (!h.hasNodeExporter && h.kind !== 'hypervisor') c.appendChild(el('div', 'src', 'no node-exporter: CPU and RAM from Proxmox only'));

    var open = function () { openHostDetail(h); };
    c.addEventListener('click', open);
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return c;
  }

  function hostSection(title, cls, hosts) {
    var s = el('section', 'section ' + cls);
    var h2 = el('h2', null, title);
    h2.appendChild(el('span', 'count', '(' + hosts.length + ')'));
    s.appendChild(h2);
    var grid = el('div', 'grid');
    hosts.forEach(function (h) { grid.appendChild(hostCard(h)); });
    s.appendChild(grid);
    return s;
  }

  function render() {
    var board = $('board');
    var f = $('filter').value.trim().toLowerCase(), problems = $('problemsOnly').checked;
    var view = isWall ? 'all' : state.view;
    var frag = document.createDocumentFragment();

    // 1. Subsystems
    if (view === 'all' || view === 'overview') {
      var subs = state.subsystems.filter(function (s) {
        if (f && (s.title + ' ' + s.summary + ' ' + s.id).toLowerCase().indexOf(f) < 0) return false;
        if (problems && s.severity < HB.SEV.STALE) return false;
        return true;
      });
      if (subs.length) {
        var sec = el('section', 'section subsystems');
        var h2 = el('h2', null, 'Cluster & Subsystems');
        h2.appendChild(el('span', 'count', '(' + subs.length + ')'));
        sec.appendChild(h2);
        var g = el('div', 'grid');
        subs.forEach(function (s) { g.appendChild(subsystemCard(s)); });
        sec.appendChild(g);
        frag.appendChild(sec);
      }
    }

    // 2. Services & Probes
    if (view === 'all' || view === 'services') {
      var probes = state.probes.filter(function (p) {
        if (f && (p.name + ' ' + p.instance + ' ' + p.job + ' ' + p.scope).toLowerCase().indexOf(f) < 0) return false;
        if (problems && p.severity < HB.SEV.STALE) return false;
        if (isWall && !problems && p.severity === HB.SEV.OK && state.probes.some(function (x) { return x.severity >= HB.SEV.WARN; })) return false;
        return true;
      });
      var upProbes = state.probes.filter(function (p) { return p.up; }).length;
      if (probes.length) {
        var pSec = el('section', 'section services');
        var ph2 = el('h2', null, 'Services & Probes');
        ph2.appendChild(el('span', 'count', '(' + upProbes + '/' + state.probes.length + ' up)'));
        pSec.appendChild(ph2);
        var pg = el('div', 'probe-grid');
        probes.forEach(function (p) { pg.appendChild(probeTile(p)); });
        pSec.appendChild(pg);
        frag.appendChild(pSec);
      }
    }

    // 3. Running Instances (Hypervisors, LXCs, VMs)
    if (view === 'all' || view === 'hosts') {
      var shown = state.hosts.filter(function (h) {
        if (f && (h.name + ' ' + h.id + ' ' + h.node).toLowerCase().indexOf(f) < 0) return false;
        if (problems && h.severity < HB.SEV.STALE) return false;
        return true;
      });
      [['Hypervisors', 'hyp', 'hypervisor'], ['Containers (LXC)', 'lxc', 'lxc'], ['Virtual machines', 'vm', 'vm']].forEach(function (grp) {
        var list = shown.filter(function (h) { return h.kind === grp[2]; });
        if (list.length) frag.appendChild(hostSection(grp[0], grp[1], list));
      });
    }

    if (!frag.childNodes.length) {
      var anyData = state.hosts.length || state.subsystems.length || state.probes.length;
      frag.appendChild(el('p', 'muted', anyData ? 'Nothing matches the current filter.' : 'Waiting for data...'));
    }
    board.replaceChildren(frag);

    // Summary chips across ALL hosts + subsystems + services
    var combined = state.hosts.concat(state.subsystems).concat(state.probes);
    var s = HB.summarize(combined), chips = $('summary');
    chips.replaceChildren();
    [['crit', 'critical', s.crit], ['warn', 'warning', s.warn], ['stale', 'no data', s.stale], ['ok', 'ok', s.ok], ['off', 'off', s.off]].forEach(function (c) {
      chips.appendChild(el('span', 'chip ' + c[0] + (c[2] === 0 ? ' zero' : ''), c[2] + ' ' + c[1]));
    });

    // Firing alerts bar (clickable to open Scrapes & Alerts detail)
    var a = $('alerts'); a.replaceChildren();
    HB.activeAlerts(state.alerts).slice(0, 6).forEach(function (x) {
      var t = el('button', 'alert-tag ' + x.severity, x.name + (x.instance ? ' · ' + x.instance : ''));
      t.type = 'button';
      t.title = x.summary || (x.name + ' (' + x.severity + ')');
      t.addEventListener('click', function () {
        var sc = state.subsystems.filter(function (c) { return c.id === 'scrapes'; })[0];
        if (sc) openSubsystemDetail(sc);
      });
      a.appendChild(t);
    });

    if (state.selected && state.selectedKind === 'host' && Date.now() - state.detailAt > 55000) refreshHostDetail();
    else if (state.selected && state.selectedKind === 'subsystem') {
      var cur = state.subsystems.filter(function (c) { return c.id === state.selected; })[0];
      if (cur) renderSubsystemDetail(cur);
    }
  }

  function setBanner(msg) {
    var b = $('banner');
    if (msg) { b.textContent = msg; b.hidden = false; } else { b.hidden = true; b.textContent = ''; }
  }
  function tick() {
    var age = state.lastOk ? Math.round((Date.now() - state.lastOk) / 1000) : null;
    $('updated').textContent = age == null ? 'loading...' : (state.paused ? 'paused, ' : '') + 'updated ' + age + 's ago';
  }

  function refresh() {
    if (state.paused || document.hidden) return Promise.resolve();
    return fetchLive().then(function (r) {
      if (r.errors === r.total) throw new Error('every query failed');
      state.hosts = HB.buildHosts(assembleHosts(r.raw));
      state.certs = HB.buildCerts({ traefik: r.raw.traefikCerts, infra: r.raw.infraCerts });
      state.probes = HB.buildProbes({ success: r.raw.probeSuccess, duration: r.raw.probeDur });
      state.alerts = r.alerts;
      var firing = HB.activeAlerts(r.alerts);
      state.subsystems = HB.buildSubsystems(assembleOps(r.raw, state.certs, state.probes, firing), Math.floor(Date.now() / 1000));
      state.lastOk = Date.now();
      setBanner(r.errors ? 'Partial data: ' + r.errors + ' of ' + r.total + ' queries failed. Some values show n/a.' : '');
      render();
    }).catch(function (e) {
      var when = state.lastOk ? new Date(state.lastOk).toLocaleTimeString() : 'never';
      setBanner('Cannot reach Prometheus (' + e.message + '). Showing the last good data from ' + when + '.');
      render();
    }).then(tick);
  }
  function refreshHistory() {
    if (state.paused || document.hidden) return Promise.resolve();
    return fetchHistory().then(render).catch(function () { /* sparklines are optional */ });
  }

  // ---- detail drawers ----
  function chartBox(title, values, lo, hi, fmt) {
    var box = el('div', 'chart');
    var h4 = el('h4', null, title);
    var pts = (values || []).filter(HB.isNum);
    h4.appendChild(el('span', null, pts.length ? 'now ' + fmt(pts[pts.length - 1]) + ' · max ' + fmt(Math.max.apply(null, pts)) : 'no data'));
    box.appendChild(h4);
    var s = svg('svg', { viewBox: '0 0 300 90', preserveAspectRatio: 'none', role: 'img', 'aria-label': title + ' over the last 6 hours' });
    [22, 45, 67].forEach(function (y) { s.appendChild(svg('line', { 'class': 'grid', x1: 0, x2: 300, y1: y, y2: y })); });
    var d = values ? HB.sparkPath(values, 300, 86, lo, hi) : '';
    if (d) s.appendChild(svg('path', { 'class': 'line', d: d, transform: 'translate(0 2)' }));
    box.appendChild(s);
    return box;
  }

  function closeDetail() { state.selected = null; state.selectedKind = null; $('detail').hidden = true; }

  function renderSubsystemDetail(sub) {
    $('detailTitle').textContent = sub.title;
    $('detailSub').textContent = HB.SEV_LABEL[sub.severity];
    var body = $('detailBody');
    var wrap = el('div');
    var rCls = sub.severity === HB.SEV.CRIT ? 'crit' : sub.severity === HB.SEV.WARN ? 'warn' : 'calm';
    wrap.appendChild(el('p', 'reason ' + rCls, sub.summary));
    var ul = el('ul', 'kv-list');
    (sub.detail.rows || []).forEach(function (row) {
      var li = el('li');
      li.appendChild(el('span', 'kv-k', row.label));
      var vCls = 'kv-v' + (row.sev === HB.SEV.CRIT ? ' crit' : row.sev === HB.SEV.WARN ? ' warn' : row.sev === HB.SEV.OK ? ' ok' : '');
      li.appendChild(el('span', vCls, row.value));
      ul.appendChild(li);
    });
    wrap.appendChild(ul);
    if (sub.detail.note) wrap.appendChild(el('p', 'detail-note', sub.detail.note));
    body.replaceChildren(wrap);
  }
  function openSubsystemDetail(sub) {
    state.selected = sub.id;
    state.selectedKind = 'subsystem';
    $('detail').hidden = false;
    renderSubsystemDetail(sub);
    $('detailClose').focus();
  }

  function openProbeDetail(p) {
    state.selected = p.id;
    state.selectedKind = 'probe';
    $('detail').hidden = false;
    $('detailTitle').textContent = p.name;
    $('detailSub').textContent = p.job;
    var body = $('detailBody'), secs = 6 * 3600, step = 120;
    var wrap = el('div');
    wrap.appendChild(el('p', 'reason ' + (p.up ? 'calm' : 'crit'), p.up ? 'UP · ' + HB.fmtMs(p.latencySec) : 'DOWN'));
    var ul = el('ul', 'kv-list');
    [['Endpoint', p.instance], ['Job', p.job], ['Scope', p.scope]].forEach(function (kv) {
      var li = el('li'); li.appendChild(el('span', 'kv-k', kv[0])); li.appendChild(el('span', 'kv-v', kv[1])); ul.appendChild(li);
    });
    wrap.appendChild(ul);
    body.replaceChildren(wrap);

    var safeInst = p.instance.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    var safeJob = p.job.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    var sel = '{job="' + safeJob + '",instance="' + safeInst + '"}';
    Promise.allSettled([
      rangeAll('probe_success' + sel, secs, step),
      rangeAll('probe_duration_seconds' + sel, secs, step)
    ]).then(function (res) {
      if (state.selected !== p.id) return;
      var upVals = res[0].status === 'fulfilled' && res[0].value[0] ? seriesMap(res[0].value, function () { return 'x'; }, secs, step).x : null;
      var latVals = res[1].status === 'fulfilled' && res[1].value[0] ? seriesMap(res[1].value, function () { return 'x'; }, secs, step).x : null;
      body.appendChild(chartBox('Availability (6h)', upVals, 0, 1, function (v) { return v >= 0.5 ? 'UP' : 'DOWN'; }));
      body.appendChild(chartBox('Probe latency (6h)', latVals, 0, null, HB.fmtMs));
    });
    $('detailClose').focus();
  }

  function hostQueries(h) {
    var q = {}, idSel = '{id="' + h.id + '"}', ni = h.neInstance;
    q.cpu = ['CPU %', '100 * max by (id) (pve_cpu_usage_ratio' + idSel + ')', 0, 100, HB.fmtPct];
    if (ni) {
      var sel = '{job="node-exporter",instance="' + ni + '"}';
      q.ram = ['RAM %', '100 * (1 - node_memory_MemAvailable_bytes' + sel + ' / node_memory_MemTotal_bytes' + sel + ')', 0, 100, HB.fmtPct];
      q.swap = ['Swap %', '100 * (1 - node_memory_SwapFree_bytes' + sel + ' / node_memory_SwapTotal_bytes' + sel + ')', 0, 100, HB.fmtPct];
      if (h.kind === 'hypervisor') q.load = ['Load (1m)', 'node_load1' + sel, 0, null, HB.fmtLoad];
      if (h.kind === 'hypervisor') q.temp = ['Hottest sensor', 'max(node_hwmon_temp_celsius' + sel + ')', 20, 100, HB.fmtTemp];
      q.net = ['Network (rx+tx)', 'sum(rate(node_network_receive_bytes_total{job="node-exporter",instance="' + ni + '",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]) + rate(node_network_transmit_bytes_total{job="node-exporter",instance="' + ni + '",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))', 0, null, HB.fmtRate];
    } else {
      q.ram = ['RAM % (Proxmox)', '100 * max(pve_memory_usage_bytes' + idSel + ' / pve_memory_size_bytes' + idSel + ')', 0, 100, HB.fmtPct];
      q.net = ['Network (rx+tx)', 'max(rate(pve_network_receive_bytes_total' + idSel + '[2m]) + rate(pve_network_transmit_bytes_total' + idSel + '[2m]))', 0, null, HB.fmtRate];
    }
    return q;
  }
  function openHostDetail(h) {
    state.selected = h.id;
    state.selectedKind = 'host';
    $('detail').hidden = false;
    refreshHostDetail();
    $('detailClose').focus();
  }
  function refreshHostDetail() {
    var h = state.hosts.filter(function (x) { return x.id === state.selected; })[0];
    if (!h) return;
    state.detailAt = Date.now();
    $('detailTitle').textContent = h.name;
    $('detailSub').textContent = h.id + ' · ' + (h.kind === 'hypervisor' ? 'hypervisor' : 'on ' + h.node);
    var body = $('detailBody'), secs = 6 * 3600, step = 120, qs = hostQueries(h), keys = Object.keys(qs);
    var head = el('div');
    head.appendChild(el('p', 'reason ' + (h.severity >= HB.SEV.WARN ? (h.severity === HB.SEV.CRIT ? 'crit' : 'warn') : 'calm'), HB.SEV_LABEL[h.severity] + (h.reasons.length ? ': ' + h.reasons.join(', ') : '')));
    var src = Object.keys(h.sources).map(function (k) { return k + ': ' + h.sources[k]; }).join(' · ');
    if (src) head.appendChild(el('p', 'muted', 'Sources: ' + src));
    body.replaceChildren(head);
    Promise.allSettled(keys.map(function (k) { return rangeAll(qs[k][1], secs, step); })).then(function (res) {
      if (state.selected !== h.id || state.selectedKind !== 'host') return;
      keys.forEach(function (k, i) {
        var vals = null;
        if (res[i].status === 'fulfilled' && res[i].value[0]) vals = seriesMap(res[i].value, function () { return 'x'; }, secs, step).x;
        body.appendChild(chartBox(qs[k][0], vals, qs[k][2], qs[k][3], qs[k][4]));
      });
    });
  }

  // ---- wiring ----
  var wt = $('wallToggle');
  if (wt && isWall) { wt.href = location.pathname; wt.textContent = 'Exit Wall'; }

  Array.prototype.forEach.call(document.querySelectorAll('.tabs .tab'), function (btn) {
    btn.addEventListener('click', function () {
      state.view = btn.dataset.view || 'all';
      Array.prototype.forEach.call(document.querySelectorAll('.tabs .tab'), function (b) {
        var active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      render();
    });
  });

  $('filter').addEventListener('input', render);
  $('problemsOnly').addEventListener('change', render);
  $('pause').addEventListener('click', function () {
    state.paused = !state.paused;
    this.setAttribute('aria-pressed', String(state.paused));
    this.textContent = state.paused ? 'Resume' : 'Pause';
    if (!state.paused) { refresh(); refreshHistory(); }
    tick();
  });
  $('detailClose').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refresh(); refreshHistory(); } });

  refresh().then(refreshHistory);
  state.timer = setInterval(refresh, REFRESH_MS);
  state.sparkTimer = setInterval(refreshHistory, SPARK_MS);
  setInterval(tick, 1000);
  window.__hostboard = state; // for debugging and the headless screenshot test
})();
