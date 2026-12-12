/*
 * hostboard.app.js - fetches from Prometheus (through nginx's read-only /prom/ proxy) and renders the board.
 * All DOM is built with createElement/textContent (never innerHTML), so a hostname can never inject markup.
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
    thinMeta: 'max by (instance) (lvm_thinpool_metadata_percent)'
  };

  // ---- queries (1h history for the card sparklines; one query per metric covers every host) ----
  var QS = {
    pveCpu: '100 * max by (id) (pve_cpu_usage_ratio)',
    pveRam: '100 * max by (id) (pve_memory_usage_bytes{id=~"lxc/.*|qemu/.*"} / pve_memory_size_bytes{id=~"lxc/.*|qemu/.*"})',
    neRam: Q.neRam,
    neSwap: Q.neSwap,
    pveNet: 'max by (id) (rate(pve_network_receive_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]) + rate(pve_network_transmit_bytes_total{id=~"lxc/.*|qemu/.*"}[2m]))',
    neNet: 'sum by (instance) (rate(node_network_receive_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]) + rate(node_network_transmit_bytes_total{job="node-exporter",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))'
  };

  var state = { hosts: [], alerts: [], history: {}, lastOk: 0, lastErrors: 0, paused: false, selected: null, detailAt: 0, timer: null, sparkTimer: null };
  var params = new URLSearchParams(location.search);
  if (params.get('wall') === '1') document.body.classList.add('wall');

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

  function assemble(raw) {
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

  function rangeAll(expr, seconds, step) {
    var end = Math.floor(Date.now() / 1000);
    return api('query_range', { query: expr, start: end - seconds, end: end, step: step }).then(function (d) { return d.result; });
  }
  // result -> { key: [numbers|null] } aligned to the same timestamps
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

  function card(h) {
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
      // load is only meaningful on hypervisors (inside an LXC it is the node's load, see hostboard.logic.js)
      if (h.kind === 'hypervisor') g.appendChild(metric('Load / core', HB.isNum(m.loadPerCore) ? HB.fmtLoad(m.loadPerCore) : 'n/a', S('loadPerCore', m.loadPerCore), { pct: HB.isNum(m.loadPerCore) ? Math.min(100, (m.loadPerCore / 2) * 100) : null }));
    }
    var net = (HB.isNum(m.rx) || HB.isNum(m.tx)) ? '↓' + HB.fmtRate(m.rx) + ' ↑' + HB.fmtRate(m.tx) : 'n/a';
    // full-width: "down 232 KB/s up 334 KB/s" does not fit in half a card and ran into the next label
    g.appendChild(metric('Network', net, HB.SEV.OK, { spark: histFor(h, 'net'), wide: true }));
    if (h.kind === 'hypervisor') {
      g.appendChild(metric('Temp', HB.fmtTemp(m.temp), S('temp', m.temp), { pct: HB.isNum(m.temp) ? (m.temp / 100) * 100 : null }));
      g.appendChild(metric('Thin pool', HB.fmtPct(m.thinData), S('thinData', m.thinData), { pct: m.thinData }));
      g.appendChild(metric('Thin meta', HB.fmtPct(m.thinMeta, 1), S('thinMeta', m.thinMeta), { pct: m.thinMeta }));
    }
    if (HB.isNum(m.disk)) g.appendChild(metric('Disk /', HB.fmtPct(m.disk), S('disk', m.disk), { pct: m.disk }));
    c.appendChild(g);
    if (!h.hasNodeExporter && h.kind !== 'hypervisor') c.appendChild(el('div', 'src', 'no node-exporter: CPU and RAM from Proxmox only'));

    var open = function () { openDetail(h); };
    c.addEventListener('click', open);
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return c;
  }

  function section(title, cls, hosts) {
    var s = el('section', 'section ' + cls);
    var h2 = el('h2', null, title);
    h2.appendChild(el('span', 'count', '(' + hosts.length + ')'));
    s.appendChild(h2);
    var grid = el('div', 'grid');
    hosts.forEach(function (h) { grid.appendChild(card(h)); });
    s.appendChild(grid);
    return s;
  }

  function render() {
    var board = $('board'), hosts = state.hosts;
    var f = $('filter').value.trim().toLowerCase(), problems = $('problemsOnly').checked;
    var shown = hosts.filter(function (h) {
      if (f && (h.name + ' ' + h.id + ' ' + h.node).toLowerCase().indexOf(f) < 0) return false;
      if (problems && h.severity < HB.SEV.STALE) return false;
      return true;
    });
    var frag = document.createDocumentFragment();
    [['Hypervisors', 'hyp', 'hypervisor'], ['Containers (LXC)', 'lxc', 'lxc'], ['Virtual machines', 'vm', 'vm']].forEach(function (g) {
      var list = shown.filter(function (h) { return h.kind === g[2]; });
      if (list.length) frag.appendChild(section(g[0], g[1], list));
    });
    if (!shown.length) frag.appendChild(el('p', 'muted', hosts.length ? 'No hosts match the filter.' : 'Waiting for data...'));
    board.replaceChildren(frag);

    // summary chips (always over ALL hosts, not just the filtered ones)
    var s = HB.summarize(hosts), chips = $('summary');
    chips.replaceChildren();
    [['crit', 'critical', s.crit], ['warn', 'warning', s.warn], ['stale', 'no data', s.stale], ['ok', 'ok', s.ok], ['off', 'off', s.off]].forEach(function (c) {
      chips.appendChild(el('span', 'chip ' + c[0] + (c[2] === 0 ? ' zero' : ''), c[2] + ' ' + c[1]));
    });

    var a = $('alerts'); a.replaceChildren();
    HB.activeAlerts(state.alerts).slice(0, 6).forEach(function (x) {
      var t = el('span', 'alert-tag ' + x.severity, x.name + (x.instance ? ' · ' + x.instance : ''));
      t.title = x.name + ' (' + x.severity + ')';
      a.appendChild(t);
    });
    // the open detail drawer re-queries 6h of history, so refresh it once a minute, not on every 15s tick
    if (state.selected && Date.now() - state.detailAt > 55000) refreshDetail();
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
      state.hosts = HB.buildHosts(assemble(r.raw));
      state.alerts = r.alerts;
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

  // ---- detail drawer: 6h charts for one host ----
  function chartBox(title, values, unit, lo, hi, fmt) {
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
  function hostQueries(h) {
    var q = {}, idSel = '{id="' + h.id + '"}', ni = h.neInstance;
    q.cpu = ['CPU %', '100 * max by (id) (pve_cpu_usage_ratio' + idSel + ')', 0, 100, HB.fmtPct];
    if (ni) {
      var sel = '{job="node-exporter",instance="' + ni + '"}';
      q.ram = ['RAM %', '100 * (1 - node_memory_MemAvailable_bytes' + sel + ' / node_memory_MemTotal_bytes' + sel + ')', 0, 100, HB.fmtPct];
      q.swap = ['Swap %', '100 * (1 - node_memory_SwapFree_bytes' + sel + ' / node_memory_SwapTotal_bytes' + sel + ')', 0, 100, HB.fmtPct];
      if (h.kind === 'hypervisor') q.load = ['Load (1m)', 'node_load1' + sel, 0, null, HB.fmtLoad]; // in an LXC this is the node's load
      if (h.kind === 'hypervisor') q.temp = ['Hottest sensor', 'max(node_hwmon_temp_celsius' + sel + ')', 20, 100, HB.fmtTemp];
      q.net = ['Network (rx+tx)', 'sum(rate(node_network_receive_bytes_total{job="node-exporter",instance="' + ni + '",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]) + rate(node_network_transmit_bytes_total{job="node-exporter",instance="' + ni + '",device=~"(en.*|eth.*|nic[0-9]+)"}[2m]))', 0, null, HB.fmtRate];
    } else {
      q.ram = ['RAM % (Proxmox)', '100 * max(pve_memory_usage_bytes' + idSel + ' / pve_memory_size_bytes' + idSel + ')', 0, 100, HB.fmtPct];
      q.net = ['Network (rx+tx)', 'max(rate(pve_network_receive_bytes_total' + idSel + '[2m]) + rate(pve_network_transmit_bytes_total' + idSel + '[2m]))', 0, null, HB.fmtRate];
    }
    return q;
  }
  function openDetail(h) {
    state.selected = h.id;
    $('detail').hidden = false;
    refreshDetail();
    $('detailClose').focus();
  }
  function closeDetail() { state.selected = null; $('detail').hidden = true; }
  function refreshDetail() {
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
      if (state.selected !== h.id) return; // user moved on
      keys.forEach(function (k, i) {
        var vals = null;
        if (res[i].status === 'fulfilled' && res[i].value[0]) vals = seriesMap(res[i].value, function () { return 'x'; }, secs, step).x;
        body.appendChild(chartBox(qs[k][0], vals, '', qs[k][2], qs[k][3], qs[k][4]));
      });
    });
  }

  // ---- wiring ----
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
