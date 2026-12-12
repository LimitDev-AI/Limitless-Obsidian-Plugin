'use strict';
/* Limitless for Obsidian: the vault drawn as the Limitless galaxy.
   Folders are star systems orbiting a black hole, notes are stars, links are light between them. */
const obsidian = require('obsidian');
const { Plugin, ItemView, PluginSettingTab, Setting, TFile, TFolder, Modal, Notice, debounce, Keymap } = obsidian;

const VIEW_GALAXY = 'limitless-galaxy';
const VIEW_DASH = 'limitless-dashboard';
const TAU = Math.PI * 2;
const F = 900; // focal length; one world unit is one pixel at the default distance

const DEFAULTS = {
  userName: '',
  memoryFolder: 'AI Memory',
  openOnStartup: true,
  autoRotate: true,
  showQuote: true,
  quality: 'high',
  reduceMotion: false,
  lastSeen: 0,
};

const WELCOMES = ['Hello, {n}.', 'Welcome, {n}.', 'Welcome back, {n}.', 'Hello again, {n}.', 'Good to see you, {n}.', 'Welcome to your galaxy, {n}.'];
const QUOTES = [
  ['Become who you are.', 'Friedrich Nietzsche'],
  ['He who has a why to live can bear almost any how.', 'Friedrich Nietzsche'],
  ['One must still have chaos in oneself to be able to give birth to a dancing star.', 'Friedrich Nietzsche'],
  ['The universe is change; our life is what our thoughts make it.', 'Marcus Aurelius'],
  ['What stands in the way becomes the way.', 'Marcus Aurelius'],
  ['Waste no more time arguing what a good man should be. Be one.', 'Marcus Aurelius'],
  ['While we are postponing, life speeds by.', 'Seneca'],
  ['As long as you live, keep learning how to live.', 'Seneca'],
  ['We suffer more often in imagination than in reality.', 'Seneca'],
  ['No man is free who is not master of himself.', 'Epictetus'],
  ['First say to yourself what you would be; and then do what you have to do.', 'Epictetus'],
  ['It is impossible for a man to learn what he thinks he already knows.', 'Epictetus'],
  ['Knowing others is intelligence; knowing yourself is true wisdom.', 'Lao Tzu'],
  ['A journey of a thousand miles begins with a single step.', 'Lao Tzu'],
  ['Nature does not hurry, yet everything is accomplished.', 'Lao Tzu (commonly attributed)'],
];

/* ---------- small helpers ---------- */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const RS_STEPS = [1, 0.85, 0.72, 0.6];
const EDGE_STYLE = [['rgba(214,230,246,0.22)', 0.8], ['rgba(255,214,160,0.6)', 0.8], ['rgba(235,232,224,0.2)', 0.8], ['rgba(255,214,160,0.8)', 1.2]];
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
function plural(n, a, b) { return n + ' ' + (n === 1 ? a : b); }
function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return plural(m, 'minute', 'minutes') + ' ago';
  const h = Math.floor(m / 60);
  if (h < 48) return plural(h, 'hour', 'hours') + ' ago';
  return plural(Math.floor(h / 24), 'day', 'days') + ' ago';
}
function fmtK(n) { return n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function sysHue(name, plugin) {
  if (plugin && name === plugin.memorySystem()) return 34;
  return Math.round(hash01(name + 'hue') * 360);
}
const lastPicked = {};
function pickFresh(pool, key, id) {
  const last = lastPicked[key] || '';
  const opts = pool.filter((x) => id(x) !== last), pick = opts[Math.floor(Math.random() * opts.length)] || pool[0];
  lastPicked[key] = id(pick);
  return pick;
}
function greetingPool() {
  const h = new Date().getHours();
  const tod = h < 5 ? 'Still up, {n}?' : h < 12 ? 'Good morning, {n}.' : h < 18 ? 'Good afternoon, {n}.' : 'Good evening, {n}.';
  return [tod, tod, tod].concat(WELCOMES);
}
function fillName(text, name) { return name ? text.replace('{n}', name) : text.replace(/,?\s*\{n\}/, ''); }
function excerptOf(md) {
  let t = md.replace(/^---[\s\S]*?\n---\s*/, '');
  t = t.replace(/```[\s\S]*?```/g, ' ').replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s.*$/gm, ' ').replace(/[*_`>#~=]/g, '').replace(/^\s*[-+]\s+(\[.\]\s*)?/gm, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > 220 ? t.slice(0, 219).replace(/\s+\S*$/, '') + '…' : t;
}

/* ==========================================================================
   Vault model: notes, systems (top-level folders) and links
   ========================================================================== */
class VaultModel {
  constructor(app) { this.app = app; this.nodes = new Map(); this.systems = new Map(); this.links = []; this.words = 0; this.version = 0; }
  build() {
    const nodes = new Map(), systems = new Map();
    this.app.vault.getMarkdownFiles().forEach((f) => {
      const i = f.path.indexOf('/'), sys = i > 0 ? f.path.slice(0, i) : 'Core';
      nodes.set(f.path, { id: f.path, file: f, name: f.basename, sys, size: f.stat.size, mtime: f.stat.mtime, ctime: f.stat.ctime, out: [], deg: 0 });
      if (!systems.has(sys)) systems.set(sys, []);
      systems.get(sys).push(f.path);
    });
    const rl = this.app.metadataCache.resolvedLinks || {}, seen = new Set(), links = [];
    nodes.forEach((n) => {
      const m = rl[n.id]; if (!m) return;
      Object.keys(m).forEach((d) => {
        if (d === n.id || !nodes.has(d)) return;
        n.out.push(d);
        const k = n.id < d ? n.id + '\n' + d : d + '\n' + n.id;
        if (seen.has(k)) return;
        seen.add(k); links.push([n.id, d]);
        n.deg++; nodes.get(d).deg++;
      });
    });
    systems.forEach((ids) => ids.sort());
    let bytes = 0; nodes.forEach((n) => { bytes += n.size; });
    this.nodes = nodes; this.systems = systems; this.links = links; this.words = Math.round(bytes / 6); this.version++;
  }
  sorted() { return [...this.nodes.values()].sort((a, b) => b.mtime - a.mtime); }
  recent(k) { return this.sorted().slice(0, k); }
  since(ts) {
    const made = [], edited = [];
    if (ts) this.nodes.forEach((n) => { if (n.ctime > ts) made.push(n); else if (n.mtime > ts) edited.push(n); });
    made.sort((a, b) => b.mtime - a.mtime); edited.sort((a, b) => b.mtime - a.mtime);
    return { made, edited };
  }
  inFolder(folder) {
    const f = (folder || '').replace(/^\/+|\/+$/g, ''); if (!f) return [];
    const pre = f + '/';
    return this.sorted().filter((n) => n.id.startsWith(pre));
  }
  search(q) {
    q = q.trim().toLowerCase(); if (!q) return [];
    return this.sorted().filter((n) => n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q));
  }
}

/* ==========================================================================
   Shared dashboard pieces
   ========================================================================== */
function noteCard(plugin, n, kind, onPick) {
  const b = el('button', 'lx-card'); b.type = 'button';
  const top = el('span', 'lx-card-top');
  const sys = el('b', null, n.sys);
  const right = el('span', null, (kind ? kind + ' · ' : '') + ago(Date.now() - n.mtime));
  top.append(sys, right);
  b.append(top, el('span', 'lx-card-tx', n.name));
  b.style.setProperty('--h', String(sysHue(n.sys, plugin)));
  b.addEventListener('click', (e) => { if (onPick && !Keymap.isModEvent(e)) onPick(n); else plugin.openNote(n.file, e); });
  return b;
}
function sysRow(plugin, name, count, max, onClick) {
  const b = el('button', 'lx-row'); b.type = 'button';
  b.style.setProperty('--h', String(sysHue(name, plugin)));
  const bar = el('span', 'lx-bar'); const fill = el('i'); fill.style.width = Math.max(6, Math.round(count / max * 100)) + '%'; bar.append(fill);
  b.append(el('span', 'lx-dot'), el('span', 'lx-row-name', name), bar, el('span', 'lx-row-count', String(count)));
  b.addEventListener('click', () => onClick(name));
  return b;
}
function renderDashboard(host, plugin, opts) {
  opts = opts || {};
  host.replaceChildren();
  const m = plugin.model, s = plugin.settings;
  const sec = (title, meta) => {
    const x = el('section', 'lx-sec'), h = el('div', 'lx-sec-head');
    h.append(el('p', 'lx-eyebrow', title)); if (meta) h.append(el('span', 'lx-sec-meta', meta));
    x.append(h); host.append(x); return x;
  };

  const stats = el('div', 'lx-stats');
  [['Stars', fmtK(m.nodes.size)], ['Systems', fmtK(m.systems.size)], ['Links', fmtK(m.links.length)], ['Words', '~' + fmtK(m.words)]].forEach(([k, v]) => {
    const t = el('div', 'lx-stat'); t.append(el('div', 'lx-stat-v', v), el('div', 'lx-stat-k', k)); stats.append(t);
  });
  host.append(stats);

  if (plugin.prevSeen) {
    const sn = m.since(plugin.prevSeen), x = sec('Since you were last here', ago(Date.now() - plugin.prevSeen));
    if (!sn.made.length && !sn.edited.length) x.append(el('p', 'lx-muted', 'Nothing has moved. Your galaxy is just as you left it.'));
    else {
      x.append(el('p', 'lx-muted', [sn.made.length ? plural(sn.made.length, 'new star', 'new stars') : '', sn.edited.length ? plural(sn.edited.length, 'note', 'notes') + ' changed' : ''].filter(Boolean).join(' and ') + '.'));
      sn.made.map((n) => [n, 'new']).concat(sn.edited.map((n) => [n, 'edited'])).slice(0, 6).forEach(([n, k]) => x.append(noteCard(plugin, n, k, opts.onNote)));
    }
  }

  const mem = m.inFolder(s.memoryFolder);
  if (mem.length) {
    const x = sec(s.memoryFolder, plural(mem.length, 'memory', 'memories'));
    x.classList.add('lx-sec-memory');
    mem.slice(0, 5).forEach((n) => x.append(noteCard(plugin, n, null, opts.onNote)));
  }

  const sys = [...m.systems.entries()].sort((a, b) => b[1].length - a[1].length);
  if (sys.length) {
    const x = sec('Star systems', plural(sys.length, 'system', 'systems')), rows = el('div', 'lx-rows'), max = sys[0][1].length;
    sys.forEach(([name, ids]) => rows.append(sysRow(plugin, name, ids.length, max, (nm) => (opts.onSystem ? opts.onSystem(nm) : plugin.openGalaxy(false, nm)))));
    x.append(rows);
  }

  const rc = m.recent(8);
  if (rc.length) { const x = sec('Recently touched'); rc.forEach((n) => x.append(noteCard(plugin, n, null, opts.onNote))); }
  if (m.nodes.size) {
    const rb = el('button', 'lx-btn lx-random', 'Open a random star'); rb.type = 'button';
    rb.addEventListener('click', () => { const all = [...m.nodes.values()], n = all[Math.floor(Math.random() * all.length)]; if (opts.onNote) opts.onNote(n); else plugin.openGalaxy(false, null, n.id); });
    host.append(rb);
  }
  if (!m.nodes.size) host.append(el('p', 'lx-muted', 'No stars yet. Write a note and it appears here.'));
}

/* ==========================================================================
   Confirm dialog and star creation helpers
   ========================================================================== */
class ConfirmModal extends Modal {
  constructor(app, title, body, action, onYes) { super(app); this.t = title; this.b = body; this.a = action; this.onYes = onYes; }
  onOpen() {
    const c = this.contentEl; c.empty();
    c.createEl('h3', { text: this.t }); c.createEl('p', { text: this.b });
    const row = c.createDiv('modal-button-container');
    const yes = row.createEl('button', { cls: 'mod-warning', text: this.a });
    const no = row.createEl('button', { text: 'Cancel' });
    yes.addEventListener('click', () => { this.close(); this.onYes(); });
    no.addEventListener('click', () => this.close());
  }
  onClose() { this.contentEl.empty(); }
}
const cleanName = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
/* Create a note called `name` inside the star system `system`. Returns its path. */
async function createStar(app, name, system) {
  const nm = cleanName(name), sys = cleanName(system);
  if (!nm) throw new Error('Give the star a name.');
  const real = sys && app.vault.getAbstractFileByPath(sys);
  const root = !sys || (sys === 'Core' && !(real instanceof TFolder));
  if (!root && !real) await app.vault.createFolder(sys);
  const dir = root ? '' : sys + '/';
  let path = dir + nm + '.md', i = 2;
  while (app.vault.getAbstractFileByPath(path)) path = dir + nm + ' ' + (i++) + '.md';
  await app.vault.create(path, '# ' + nm + '\n\n');
  return path;
}
/* Move notes to the trash the way Obsidian's own delete does (honours the user's deletion setting). */
async function trashNotes(app, files) {
  let done = 0;
  for (const f of files) {
    try {
      if (app.fileManager.trashFile) await app.fileManager.trashFile(f); // follows the user's "Deleted files" setting
      else await app.vault.trash(f, true);
      done++;
    } catch (e) { console.error(e); }
  }
  return done;
}

/* ==========================================================================
   Galaxy view
   ========================================================================== */
class GalaxyView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.stars = new Map();
    this.sys = new Map();
    this.time = 0; this.raf = 0; this.lastT = 0; this.nextDraw = 0;
    this.W = 0; this.H = 0; this.dpr = 1; this.rs = 1; this.rk = 1;
    this.eBack = [[], [], [], []]; this.eFront = [[], [], [], []];
    this.manyMoons = false; this.preAvg = 0; this.noDown = 0; this.rsI = 0; this.perfT = 0; this.perfN = 0; this.perfSum = 0; this.slowRuns = 0; this.fastRuns = 0; this.upNeed = 8; this.lastUp = 0; this.tuneHold = 0;
    this.cam = { yaw: 0.6, pitch: 1.05, dist: F * 3.2, tyaw: 0.6, tpitch: 0.36, tdist: F, tx: 0, ty: 0, tz: 0, ttx: 0, tty: 0, ttz: 0, follow: null };
    this.selected = null; this.hovered = null; this.matched = null;
    this.mst = [];
    this.p = { x: 0, y: 0, s: 0, z: 0 };
    this.fpsN = 0; this.fpsT = 0;
    this.greetText = ''; this.quote = null;
    this.tour = { on: false, i: 0, t: 0 };
    this.selMode = false; this.picked = new Set();
  }
  getViewType() { return VIEW_GALAXY; }
  getDisplayText() { return this.plugin.settings.userName ? this.plugin.settings.userName + '’s galaxy' : 'Limitless'; }
  getIcon() { return 'orbit'; }

  get reduce() { return this.plugin.settings.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  get detail() { return { high: 1, medium: 0.6, low: 0.35 }[this.plugin.settings.quality] || 1; }

  async onOpen() {
    const root = this.contentEl; root.empty(); root.addClass('lx-galaxy'); root.tabIndex = 0;
    this.stage = root;
    this.canvas = root.createEl('canvas', { cls: 'lx-canvas' });
    this.ctx = this.canvas.getContext('2d');

    const bar = root.createDiv('lx-topbar');
    const brand = bar.createDiv('lx-brand');
    this.$title = brand.createEl('p', { cls: 'lx-b-title' });
    const sub = brand.createEl('p', { cls: 'lx-b-sub' });
    this.$who = sub.createSpan(); this.$fps = sub.createSpan({ text: '60' }); sub.appendText(' fps');
    this.$live = sub.createSpan({ cls: 'lx-live', text: 'In sync' });
    this.$greet = brand.createEl('h1', { cls: 'lx-greet' });
    this.$quote = brand.createEl('blockquote', { cls: 'lx-quote' });
    this.$quoteTxt = this.$quote.createEl('p'); this.$quoteBy = this.$quote.createEl('cite');
    this.$since = brand.createEl('p', { cls: 'lx-since' });
    this.$sum = brand.createEl('p', { cls: 'lx-sum' });
    const acts = bar.createDiv('lx-actions');
    const dashBtn = acts.createEl('button', { cls: 'lx-btn', text: 'Dashboard' });
    dashBtn.addEventListener('click', () => this.plugin.openDashboard());
    const setBtn = acts.createEl('button', { cls: 'lx-btn', text: 'Settings' });
    setBtn.addEventListener('click', () => { const st = this.app.setting; if (st && st.open) { st.open(); if (st.openTabById) st.openTabById('limitless'); } });

    const zoom = root.createDiv('lx-zoom');
    const zb = (txt, label, fn) => { const b = zoom.createEl('button', { text: txt, attr: { 'aria-label': label, type: 'button' } }); b.addEventListener('click', fn); return b; };
    zb('+', 'Zoom in', () => this.dolly(0.8));
    zb('−', 'Zoom out', () => this.dolly(1.25));
    zb('⌂', 'Reset view', () => this.homeCam());
    this.$spin = zb('↻', 'Auto rotate', () => { this.plugin.settings.autoRotate = !this.plugin.settings.autoRotate; this.plugin.saveSettings(); this.syncSpin(); });
    this.syncSpin();

    const tb = root.createDiv('lx-timebar');
    this.$tplay = tb.createEl('button', { cls: 'lx-tplay', text: '▶', attr: { type: 'button', 'aria-label': 'Tour the star systems', title: 'Fly through the star systems' } });
    this.$tlabel = tb.createSpan({ cls: 'lx-tlabel', text: 'Tour the star systems' });
    this.$tplay.addEventListener('click', () => { if (this.tour.on) this.stopTour(); else this.startTour(); this.contentEl.focus({ preventScroll: true }); });

    this.$tip = root.createDiv('lx-tip'); this.$tip.hide();
    this.$detail = root.createDiv('lx-detail'); this.$detail.hide();
    root.createDiv({ cls: 'lx-hint', text: 'Left-drag to move, right-drag to turn, scroll or W A S D to fly. Double-click a star to open it.' });

    const dockwrap = root.createDiv('lx-dockwrap');
    this.$dock = dockwrap.createEl('button', { cls: 'lx-dock', attr: { type: 'button', 'aria-expanded': 'false' } });
    const SVGNS = 'http://www.w3.org/2000/svg', icon = document.createElementNS(SVGNS, 'svg');
    Object.entries({ viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'aria-hidden': 'true' }).forEach(([k, v]) => icon.setAttribute(k, v));
    const lens = document.createElementNS(SVGNS, 'circle'), handle = document.createElementNS(SVGNS, 'path');
    lens.setAttribute('cx', '7'); lens.setAttribute('cy', '7'); lens.setAttribute('r', '4.6'); handle.setAttribute('d', 'M10.6 10.6 14 14');
    icon.append(lens, handle);
    this.$dock.append(icon); this.$dock.createSpan({ text: 'Library' }); this.$dock.createEl('kbd', { text: '/' });
    this.$dock.addEventListener('click', () => this.togglePanel());

    this.$panel = root.createEl('aside', { cls: 'lx-panel' }); this.$panel.hide();
    const head = this.$panel.createDiv('lx-phead');
    this.$q = head.createEl('input', { type: 'search', attr: { placeholder: 'Search stars and systems', maxlength: '80' } });
    const close = head.createEl('button', { cls: 'lx-link', text: 'Close' }); close.addEventListener('click', () => this.togglePanel(false));
    const tabs = this.$panel.createDiv('lx-tabs');
    this.tab = 'home';
    [['home', 'Home'], ['systems', 'Systems'], ['notes', 'Notes']].forEach(([id, label]) => {
      const t = tabs.createEl('button', { cls: 'lx-tab', text: label, attr: { 'data-tab': id, type: 'button' } });
      t.addEventListener('click', () => { this.tab = id; this.$q.value = ''; this.matched = null; if (id !== 'notes') { this.selMode = false; this.picked.clear(); } this.renderPanel(); this.$pbody.scrollTop = 0; });
    });
    this.$pbody = this.$panel.createDiv('lx-pbody');
    this.$q.addEventListener('input', () => this.renderPanel());

    this.bindInput();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(root);
    this.registerInterval(window.setInterval(() => this.updateGreeting(), 30000));

    this.layout();
    this.syncStars(true);
    this.updateGreeting(true);
    this.lastT = performance.now(); this.fpsT = this.lastT; this.tuneHold = this.lastT + 3000;
    const frame = (now) => { this.raf = window.requestAnimationFrame(frame); this.frame(now); };
    this.raf = window.requestAnimationFrame(frame);
    if (this.pendingFly) { const g = this.pendingFly; this.pendingFly = null; this.flyToSystem(g); }
  }
  async onClose() {
    if (this.raf) window.cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.ro) this.ro.disconnect();
  }

  /* ---------- plugin hooks ---------- */
  onModel(born) { this.syncStars(this.stars.size === 0, born); this.updateGreeting(); if (this.$panel && this.$panel.isShown()) this.renderPanel(); if (this.selected) this.showDetail(this.selected); }
  onSettings() {
    this.syncSpin(); this.updateGreeting(); this.layout();
    if (this.titleEl) this.titleEl.setText(this.getDisplayText());
    if (this.leaf.updateHeader) this.leaf.updateHeader();
  }
  pulse(path) { const s = this.stars.get(path); if (s) s.pulseAt = performance.now(); }
  syncSpin() { if (this.$spin) this.$spin.setAttribute('aria-pressed', this.plugin.settings.autoRotate ? 'true' : 'false'); }

  /* ---------- greeting ---------- */
  updateGreeting(fresh) {
    if (!this.$greet) return;
    const s = this.plugin.settings, m = this.plugin.model, nm = (s.userName || '').trim();
    if (fresh || !this.greetText) {
      this.greetText = pickFresh(greetingPool(), 'limitless-obsidian-greet', (x) => x);
      this.quote = pickFresh(QUOTES, 'limitless-obsidian-quote', (x) => x[0]);
    }
    this.$title.setText(nm ? nm + '’s galaxy' : 'Limitless');
    this.$who.setText(nm ? nm + ' · ' : '');
    this.$greet.empty();
    const bits = this.greetText.split('{n}');
    if (nm) { this.$greet.appendText(bits[0]); this.$greet.createSpan({ text: nm }); this.$greet.appendText(bits[1] || ''); }
    else this.$greet.setText(fillName(this.greetText, ''));
    this.$quote.toggle(!!s.showQuote);
    this.$quoteTxt.setText('“' + this.quote[0] + '”'); this.$quoteBy.setText('— ' + this.quote[1]);
    const prev = this.plugin.prevSeen;
    this.$since.setText(prev ? 'Since you were last here · ' + ago(Date.now() - prev) : 'Your first visit to this galaxy');
    const total = plural(m.nodes.size, 'star', 'stars') + ' across ' + plural(m.systems.size, 'star system', 'star systems') + ' and ' + plural(m.links.length, 'link', 'links') + '.';
    if (!m.nodes.size) this.$sum.setText('No stars yet. Write a note and it appears here.');
    else if (!prev) this.$sum.setText('Your galaxy holds ' + total);
    else {
      const sn = m.since(prev), bits2 = [];
      if (sn.made.length) bits2.push(plural(sn.made.length, 'new star was born', 'new stars were born'));
      if (sn.edited.length) bits2.push(plural(sn.edited.length, 'note changed', 'notes changed'));
      this.$sum.setText((bits2.length ? 'Since then, ' + bits2.join(' and ') + '. ' : '') + 'Your galaxy holds ' + total);
    }
  }

  /* ---------- library panel ---------- */
  togglePanel(force) {
    const open = force === undefined ? !this.$panel.isShown() : force;
    this.$panel.toggle(open); this.$dock.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.$detail.toggleClass('lx-shift', open);
    if (open) { this.renderPanel(); window.setTimeout(() => this.$q.focus(), 30); }
    else { this.matched = null; this.$q.value = ''; this.contentEl.focus(); }
  }
  renderPanel() {
    const body = this.$pbody, q = this.$q.value.trim(), plugin = this.plugin, m = plugin.model;
    this.$panel.querySelectorAll('.lx-tab').forEach((t) => t.setAttribute('aria-selected', t.getAttribute('data-tab') === this.tab && !q ? 'true' : 'false'));
    const onNote = (n) => this.select(n.id, true), onSystem = (g) => this.flyToSystem(g);
    body.empty();
    const inner = body.createDiv('lx-inner');
    if (q) {
      const res = m.search(q), ql = q.toLowerCase();
      const sysHits = [...m.systems.keys()].filter((g) => g.toLowerCase().includes(ql));
      this.matched = new Set(res.map((n) => n.id));
      sysHits.forEach((g) => m.systems.get(g).forEach((id) => this.matched.add(id)));
      if (sysHits.length) {
        inner.createEl('p', { cls: 'lx-eyebrow', text: plural(sysHits.length, 'system', 'systems') });
        const rows = inner.createDiv('lx-rows'); const max = Math.max(...sysHits.map((g) => m.systems.get(g).length));
        sysHits.forEach((g) => rows.append(sysRow(plugin, g, m.systems.get(g).length, max, onSystem)));
      }
      inner.createEl('p', { cls: 'lx-eyebrow', text: plural(res.length, 'star', 'stars') });
      res.slice(0, 40).forEach((n) => inner.append(noteCard(plugin, n, null, onNote)));
      if (!res.length && !sysHits.length) inner.createEl('p', { cls: 'lx-muted', text: 'Nothing in the sky matches that.' });
      return;
    }
    this.matched = null;
    if (this.tab === 'home') renderDashboard(inner, plugin, { onNote, onSystem });
    else if (this.tab === 'systems') {
      const sys = [...m.systems.entries()].sort((a, b) => a[0].localeCompare(b[0])), max = Math.max(1, ...sys.map((x) => x[1].length));
      const rows = inner.createDiv('lx-rows');
      sys.forEach(([g, ids]) => rows.append(sysRow(plugin, g, ids.length, max, onSystem)));
      this.renderAddStar(inner, sys.map((x) => x[0]));
    } else {
      const all = m.sorted();
      [...this.picked].forEach((id) => { if (!m.nodes.has(id)) this.picked.delete(id); });
      const head = inner.createDiv('lx-ovhead');
      head.createEl('p', { cls: 'lx-eyebrow', text: 'All notes' });
      const tg = head.createEl('button', { cls: 'lx-link', text: this.selMode ? 'Done' : 'Select', attr: { type: 'button' } });
      tg.addEventListener('click', () => { this.selMode = !this.selMode; if (!this.selMode) this.picked.clear(); this.renderPanel(); });
      let countEl = null, trashBtn = null;
      const sync = () => {
        if (countEl) countEl.setText(this.picked.size + ' selected');
        if (trashBtn) trashBtn.disabled = !this.picked.size;
      };
      if (this.selMode) {
        const bulk = inner.createDiv('lx-bulk');
        countEl = bulk.createEl('p', { cls: 'lx-eyebrow', text: '0 selected' });
        const r = bulk.createDiv('lx-bulkrow');
        const all1 = r.createEl('button', { cls: 'lx-link', text: 'Select all', attr: { type: 'button' } });
        const none = r.createEl('button', { cls: 'lx-link', text: 'Clear', attr: { type: 'button' } });
        trashBtn = bulk.createEl('button', { cls: 'lx-btn lx-danger', text: 'Move selected to trash', attr: { type: 'button' } });
        all1.addEventListener('click', () => { all.forEach((n) => this.picked.add(n.id)); this.renderPanel(); });
        none.addEventListener('click', () => { this.picked.clear(); this.renderPanel(); });
        trashBtn.addEventListener('click', () => {
          const files = [...this.picked].map((id) => m.nodes.get(id)).filter(Boolean).map((n) => n.file);
          if (!files.length) return;
          new ConfirmModal(this.app, 'Move ' + plural(files.length, 'note', 'notes') + ' to the trash?', 'They leave your galaxy. Obsidian sends them to its trash, following your deleted files setting, so you can usually get them back.', 'Move to trash', async () => {
            const n = await trashNotes(this.app, files);
            this.picked.clear(); this.select(null); this.contentEl.focus({ preventScroll: true });
            new Notice(n === files.length ? 'Moved ' + plural(n, 'note', 'notes') + ' to the trash.' : 'Could only move ' + n + ' of ' + files.length + '.');
          }).open();
        });
      }
      let shown = 0;
      const list = inner.createDiv();
      const more = inner.createEl('button', { cls: 'lx-btn lx-more' });
      const add = (n) => {
        if (!this.selMode) { list.append(noteCard(plugin, n, null, onNote)); return; }
        const row = list.createDiv('lx-selrow');
        const cb = row.createEl('input', { type: 'checkbox' }); cb.checked = this.picked.has(n.id);
        cb.addEventListener('change', () => { if (cb.checked) this.picked.add(n.id); else this.picked.delete(n.id); sync(); });
        row.append(noteCard(plugin, n, null, () => { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); }));
      };
      const page = () => { all.slice(shown, shown + 40).forEach(add); shown += 40; more.setText('Show more (' + Math.max(0, all.length - shown) + ')'); more.toggle(shown < all.length); };
      more.addEventListener('click', page); page(); sync();
    }
  }
  /* A small form that adds a new star (a note) to a system (a folder). */
  renderAddStar(host, systems) {
    const f = host.createEl('form', { cls: 'lx-addrow', attr: { autocomplete: 'off' } });
    f.createEl('p', { cls: 'lx-eyebrow', text: 'Add a star' });
    const nm = f.createEl('input', { attr: { placeholder: 'New star, like Fitness', maxlength: '80', 'aria-label': 'Star name' } });
    const dl = f.createEl('datalist', { attr: { id: 'lx-sys-list' } }); systems.forEach((g) => dl.createEl('option', { value: g }));
    const sy = f.createEl('input', { attr: { placeholder: 'System (folder)', list: 'lx-sys-list', maxlength: '60', 'aria-label': 'System' } });
    sy.value = this.plugin.memorySystem() || '';
    const go = f.createEl('button', { cls: 'lx-btn lx-primary', text: 'Add star', attr: { type: 'submit' } });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!cleanName(nm.value)) { nm.focus(); return; }
      go.disabled = true;
      try {
        const path = await createStar(this.app, nm.value, sy.value);
        this.plugin.pendingBorn.add(path);
        new Notice('Added ' + cleanName(nm.value) + '.');
        nm.value = '';
        let tries = 0; const look = () => { if (this.plugin.model.nodes.has(path)) this.select(path, true); else if (++tries < 10) window.setTimeout(look, 400); };
        window.setTimeout(look, 500);
      } catch (err) { new Notice(String((err && err.message) || err)); }
      go.disabled = false;
      if (this.$panel.isShown()) nm.focus(); else this.contentEl.focus({ preventScroll: true });
    });
  }

  /* ---------- selection and detail card ---------- */
  select(id, fly) {
    this.selected = id;
    if (!id) { this.$detail.hide(); this.cam.follow = null; return; }
    // On a narrow pane the library and the detail card cannot sit side by side, so the card gets the room.
    if (this.W && this.W < 900 && this.$panel && this.$panel.isShown()) this.togglePanel(false);
    if (fly) { this.cam.follow = { star: id }; this.cam.tdist = Math.min(this.cam.tdist, F * 0.6); }
    this.showDetail(id);
  }
  async showDetail(id) {
    const n = this.plugin.model.nodes.get(id), d = this.$detail;
    if (!n) { this.select(null); return; }
    d.empty(); d.show();
    d.style.setProperty('--h', String(sysHue(n.sys, this.plugin)));
    const head = d.createDiv('lx-d-head');
    head.createEl('p', { cls: 'lx-eyebrow', text: n.sys });
    const x = head.createEl('button', { cls: 'lx-link', text: '×', attr: { 'aria-label': 'Close' } });
    x.addEventListener('click', () => this.select(null));
    const t = d.createDiv('lx-d-title'); t.createSpan('lx-dot'); t.createEl('h2', { text: n.name });
    d.createEl('p', { cls: 'lx-d-meta', text: 'Edited ' + ago(Date.now() - n.mtime) + ' · ' + plural(n.deg, 'link', 'links') });
    const ex = d.createEl('p', { cls: 'lx-d-ex', text: '…' });
    const linked = n.out.slice(0, 6);
    if (linked.length) {
      const chips = d.createDiv('lx-chips');
      linked.forEach((lid) => { const ln = this.plugin.model.nodes.get(lid); if (!ln) return; const c = chips.createEl('button', { cls: 'lx-chip', text: ln.name }); c.addEventListener('click', () => this.select(lid, true)); });
    }
    const row = d.createDiv('lx-d-acts');
    const open = row.createEl('button', { cls: 'lx-btn lx-primary', text: 'Open note' });
    open.addEventListener('click', (e) => this.plugin.openNote(n.file, e));
    const side = row.createEl('button', { cls: 'lx-btn', text: 'Open to the right' });
    side.addEventListener('click', () => this.app.workspace.getLeaf('split', 'vertical').openFile(n.file));
    const del = row.createEl('button', { cls: 'lx-btn lx-danger', text: 'Move to trash' });
    del.addEventListener('click', () => {
      new ConfirmModal(this.app, 'Move “' + n.name + '” to the trash?', 'It leaves your galaxy. Obsidian sends it to its trash, following your deleted files setting, so you can usually get it back.', 'Move to trash', async () => {
        this.select(null);
        const k = await trashNotes(this.app, [n.file]);
        this.contentEl.focus({ preventScroll: true });
        new Notice(k ? 'Moved “' + n.name + '” to the trash.' : 'Could not move that note.');
      }).open();
    });
    try {
      const md = await this.app.vault.cachedRead(n.file);
      if (this.selected === id) ex.setText(excerptOf(md) || 'An empty star, waiting for words.');
    } catch (e) { ex.setText(''); }
  }

  /* ---------- camera ---------- */
  dolly(f) { this.cam.tdist = clamp(this.cam.tdist * f, 160, F * 4.5); }
  homeCam() { const c = this.cam; c.follow = null; c.ttx = c.tty = c.ttz = 0; c.tdist = F; c.tpitch = 0.36; this.select(null); }
  flyToSystem(g) { this.cam.follow = { sys: g }; this.cam.tdist = F * 0.55; this.cam.tpitch = 0.5; }
  limitTarget() { const c = this.cam, lim = (this.maxR || 400) * 2.4; c.ttx = clamp(c.ttx, -lim, lim); c.tty = clamp(c.tty, -lim, lim); c.ttz = clamp(c.ttz, -lim, lim); }
  /* Slide the view by a screen drag of (dx, dy) pixels, so the sky follows the pointer. */
  panBy(dx, dy) {
    const c = this.cam, k = c.dist / F, rx = this.cY, rz = -this.sY, ux = this.sY * this.sP, uy = this.cP, uz = this.cY * this.sP;
    c.follow = null;
    c.ttx += (-rx * dx + ux * dy) * k; c.tty += uy * dy * k; c.ttz += (-rz * dx + uz * dy) * k;
    this.limitTarget();
  }
  /* Fly along the screen axes: right, up, and toward the camera (negative goes forward into the galaxy). */
  moveView(xr, yr, zc) {
    const c = this.cam, rx = this.cY, rz = -this.sY, ux = this.sY * this.sP, uy = this.cP, uz = this.cY * this.sP;
    const bx = -this.cP * this.sY, by = this.sP, bz = -this.cP * this.cY;
    c.follow = null;
    c.ttx += rx * xr + ux * yr + bx * zc; c.tty += uy * yr + by * zc; c.ttz += rz * xr + uz * yr + bz * zc;
    this.limitTarget();
  }

  /* ---------- tour ---------- */
  tourList() { return [...this.plugin.model.systems.entries()].filter((x) => x[1].length > 1).map((x) => x[0]).sort(); }
  tourLabel(g) {
    if (!this.$tlabel) return;
    const n = g && this.plugin.model.systems.get(g);
    this.$tlabel.setText(n ? g + ' · ' + plural(n.length, 'star', 'stars') : 'Tour the star systems');
    this.$tplay.setText(this.tour.on ? '❚❚' : '▶');
    this.$tplay.setAttribute('aria-pressed', this.tour.on ? 'true' : 'false');
  }
  startTour() {
    const list = this.tourList();
    if (!list.length) { new Notice('Put a few notes in folders first, then there are systems to visit.'); return; }
    this.select(null); this.tour.on = true; this.tour.i = 0; this.tourGo();
  }
  tourGo() {
    const list = this.tourList(); if (!list.length) { this.stopTour(); return; }
    const g = list[this.tour.i % list.length];
    this.tour.t = 0; this.flyToSystem(g); this.tourLabel(g);
  }
  stopTour() { if (!this.tour.on) return; this.tour.on = false; this.cam.follow = null; this.tourLabel(); }
  tourStep(dt) { const T = this.tour; if (!T.on) return; T.t += dt; if (T.t > 7) { T.i++; this.tourGo(); } }
  setCam() { const c = this.cam; this.cY = Math.cos(c.yaw); this.sY = Math.sin(c.yaw); this.cP = Math.cos(c.pitch); this.sP = Math.sin(c.pitch); }
  proj(x, y, z) {
    const c = this.cam; x -= c.tx; y -= c.ty; z -= c.tz;
    const x1 = x * this.cY - z * this.sY, z1 = x * this.sY + z * this.cY;
    const y2 = y * this.cP + z1 * this.sP, z2 = -y * this.sP + z1 * this.cP;
    const depth = c.dist + z2; if (depth < 30) return false;
    const f = F / depth, p = this.p;
    p.x = this.cx + x1 * f; p.y = this.cy - y2 * f; p.s = f; p.z = -depth;
    return true;
  }

  /* ---------- input ---------- */
  bindInput() {
    const cv = this.canvas, root = this.contentEl;
    let down = null;
    this.registerDomEvent(cv, 'contextmenu', (e) => e.preventDefault());
    this.registerDomEvent(cv, 'pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, b: e.button, shift: e.shiftKey, moved: false };
      cv.setPointerCapture(e.pointerId); root.focus({ preventScroll: true });
    });
    this.registerDomEvent(cv, 'pointermove', (e) => {
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      if (!down) { this.hover(mx, my); return; }
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!down.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      down.moved = true; this.dragging = true; this.$tip.hide(); cv.addClass('is-dragging');
      down.x = e.clientX; down.y = e.clientY;
      const c = this.cam;
      if (down.b === 2 || down.b === 1 || down.shift) {
        c.tyaw += dx * 0.005; c.tpitch = clamp(c.tpitch + dy * 0.004, -1.45, 1.45);
      } else {
        this.panBy(dx, dy);
      }
    });
    const up = (e) => {
      if (!down) return;
      const wasClick = !down.moved && down.b === 0;
      down = null; this.dragging = false; cv.removeClass('is-dragging');
      if (wasClick) {
        const r = cv.getBoundingClientRect(), id = this.pick(e.clientX - r.left, e.clientY - r.top);
        if (id && Keymap.isModEvent(e)) { const n = this.plugin.model.nodes.get(id); if (n) this.plugin.openNote(n.file, e); }
        else this.select(id, false);
      }
    };
    this.registerDomEvent(cv, 'pointerup', up);
    this.registerDomEvent(cv, 'pointercancel', () => { down = null; this.dragging = false; });
    this.registerDomEvent(cv, 'pointerleave', () => { if (!down) { this.hovered = null; this.$tip.hide(); } });
    this.registerDomEvent(cv, 'dblclick', (e) => {
      const r = cv.getBoundingClientRect(), id = this.pick(e.clientX - r.left, e.clientY - r.top);
      if (id) { const n = this.plugin.model.nodes.get(id); if (n) this.plugin.openNote(n.file, e); }
      else this.homeCam();
    });
    this.registerDomEvent(cv, 'wheel', (e) => {
      e.preventDefault(); const c = this.cam;
      if (e.ctrlKey) this.dolly(Math.exp(e.deltaY * 0.01));
      else if (e.shiftKey) this.panBy(-e.deltaX - e.deltaY, 0);
      else { c.tyaw += e.deltaX * 0.004; this.moveView(0, 0, clamp(e.deltaY, -200, 200) * 0.0012 * c.dist); }
    }, { passive: false });
    // Any hand on the sky ends the tour, except the tour button itself.
    const markInput = (e) => {
      if (!this.tour.on) return;
      const onBar = e.target && e.target.closest && e.target.closest('.lx-timebar');
      if (onBar && (e.type === 'pointerdown' || e.key === 'Enter' || e.key === ' ')) return; // the button's own click toggles the tour
      this.stopTour();
    };
    ['pointerdown', 'keydown', 'wheel'].forEach((ev) => this.registerDomEvent(root, ev, markInput, { capture: true, passive: true }));
    this.registerDomEvent(root, 'keydown', (e) => {
      const tgt = e.target;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT')) { if (e.key === 'Escape') this.togglePanel(false); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, st = this.cam.dist * 0.06;
      if (k === '/') { e.preventDefault(); this.togglePanel(true); }
      else if (k === 'Escape') { if (this.$panel.isShown()) this.togglePanel(false); else this.select(null); }
      else if (k === '+' || k === '=') this.dolly(0.8);
      else if (k === '-') this.dolly(1.25);
      else if (k === '0') this.homeCam();
      else if ('wasdqe'.includes(k) && k.length === 1) { e.preventDefault(); this.moveView(k === 'd' ? st : k === 'a' ? -st : 0, k === 'e' ? st : k === 'q' ? -st : 0, k === 's' ? st : k === 'w' ? -st : 0); }
      else if (k === 'ArrowLeft') { e.preventDefault(); this.cam.tyaw -= 0.15; }
      else if (k === 'ArrowRight') { e.preventDefault(); this.cam.tyaw += 0.15; }
      else if (k === 'ArrowUp') { e.preventDefault(); this.cam.tpitch = clamp(this.cam.tpitch - 0.1, -1.45, 1.45); }
      else if (k === 'ArrowDown') { e.preventDefault(); this.cam.tpitch = clamp(this.cam.tpitch + 0.1, -1.45, 1.45); }
    });
  }
  pick(x, y) {
    let best = null, bd = 1e9;
    this.stars.forEach((s) => { if (!s.on || s.vis < 0.3) return; const d = Math.hypot(s.x - x, s.y - y); if (d < s.rad + 10 && d < bd) { bd = d; best = s.id; } });
    return best;
  }
  hover(x, y) {
    const id = this.pick(x, y); this.hovered = id;
    this.canvas.toggleClass('is-pointing', !!id);
    if (!id) { this.$tip.hide(); return; }
    const n = this.plugin.model.nodes.get(id); if (!n) return;
    const t = this.$tip; t.empty();
    t.createDiv({ cls: 'lx-tm', text: n.sys + ' · ' + ago(Date.now() - n.mtime) });
    t.createDiv({ text: n.name });
    t.show();
    const W = this.W, tw = t.offsetWidth || 200;
    t.style.left = clamp(x + 16, 8, W - tw - 8) + 'px'; t.style.top = clamp(y + 14, 8, this.H - 60) + 'px';
  }

  /* ---------- scene setup ---------- */
  layout() {
    if (!this.canvas) return;
    const b = this.stage.getBoundingClientRect();
    const W = Math.max(1, Math.round(b.width)), H = Math.max(1, Math.round(b.height));
    if (W < 4 || H < 4) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const same = W === this.W && H === this.H && dpr === this.dpr && this.detailKey === this.detail;
    if (!same) {
      // A new size or screen starts the resolution tuning afresh.
      this.noDown = 0; this.preAvg = 0; this.slowRuns = 0; this.fastRuns = 0; this.tuneHold = performance.now() + 2500;
      if (dpr !== this.dpr) { this.rsI = 0; this.rs = 1; }
    }
    this.W = W; this.H = H; this.dpr = dpr; this.detailKey = this.detail;
    this.fitCanvas();
    if (same && this.gal) return;
    const narrow = W < 800;
    this.cx = W / 2; this.cy = H / 2 + (narrow ? 30 : 10);
    this.rBH = clamp(Math.min(W, H) * 0.05, 14, 48);
    this.minR = this.rBH * 4.4;
    this.maxR = Math.max(this.minR + 60, Math.min(W * 0.46, H * 0.62));
    this.buildSky(); this.genGalaxy(); this.genDisk(); this.genLens();
  }

  // The canvas holds W x H CSS pixels at dpr x rs pixels each (never fewer than one per CSS pixel); it is only
  // resized when that actually changes, because resizing throws the backing store away.
  fitCanvas() {
    this.rk = Math.max(1, this.dpr * this.rs);
    const cw = Math.round(this.W * this.rk), ch = Math.round(this.H * this.rk);
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
  }

  syncStars(first, born) {
    const m = this.plugin.model, now = performance.now(), names = [...m.systems.keys()].sort();
    const N = names.length;
    names.forEach((g, i) => {
      let S = this.sys.get(g);
      const a0 = i / Math.max(1, N) * TAU + (hash01(g) - 0.5) * 0.5;
      const fR = (0.12 + 0.88 * ((i * 0.618034 + hash01(g + 'r') * 0.35) % 1));
      if (!S) {
        S = { name: g, a0, fR, y: (hash01(g + 'y') - 0.5) * 1.6, sp: 0.04 + hash01(g + 's') * 0.07, ph: hash01(g + 'p') * TAU, born: first ? now + 300 : now, wx: 0, wy: 0, wz: 0 };
        this.sys.set(g, S);
      }
      S.ta0 = a0; S.tfR = fR; S.count = m.systems.get(g).length;
    });
    this.sys.forEach((S, g) => { if (!m.systems.has(g)) this.sys.delete(g); });

    let order = 0; const total = m.nodes.size, step = Math.min(28, 1600 / Math.max(1, total));
    m.systems.forEach((ids, g) => {
      const cnt = ids.length;
      ids.forEach((id, k) => {
        const n = m.nodes.get(id);
        const r = cnt === 1 ? 0 : 0.3 + 0.7 * Math.sqrt((k + 0.5) / cnt), a = k * 2.399963 + hash01(g) * TAU;
        const tox = Math.cos(a) * r, toz = Math.sin(a) * r, toy = (hash01(id + 'y') - 0.5) * 0.7 * Math.max(r, 0.3);
        let s = this.stars.get(id);
        if (!s) {
          const q = hash01(id + 'c');
          s = {
            id, ox: tox, oy: toy, oz: toz,
            cls: q < 0.08 ? 0 : q < 0.28 ? 1 : q < 0.5 ? 2 : q < 0.72 ? 3 : q < 0.9 ? 4 : 5,
            mag: 0.75 + 0.6 * Math.pow(hash01(id + 'm'), 2), tw: hash01(id + 't') * TAU, twf: 1.7 + 2 * hash01(id + 'q'),
            born: first ? now + 700 + (order++) * step : now, flash: !first && !!(born && born.has(id)), moons: [], vis: 1,
          };
          this.stars.set(id, s);
        }
        s.sys = g; s.tox = tox; s.toy = toy; s.toz = toz;
        const mc = Math.min(n.deg, 8);
        while (s.moons.length < mc) { const j = s.moons.length; s.moons.push({ a: hash01(id + 'ma' + j) * TAU, w: 0.35 + hash01(id + 'mw' + j) * 0.8, r: hash01(id + 'mr' + j), z: hash01(id + 'mz' + j) }); }
        s.moons.length = mc;
        s.base = clamp(2.6 + 1.1 * Math.sqrt(n.deg) + 0.8 * Math.sqrt(n.size / 1500), 2.6, 12);
      });
    });
    this.stars.forEach((s, id) => { if (!m.nodes.has(id)) this.stars.delete(id); });
    if (this.selected && !this.stars.has(this.selected)) this.select(null);
    let moonTotal = 0; this.stars.forEach((s) => { moonTotal += s.moons.length; });
    this.manyMoons = moonTotal > 2500;

    // Faint threads inside each system: a minimum spanning tree over unit offsets (rotation-invariant).
    this.mst = [];
    m.systems.forEach((ids) => {
      if (ids.length < 2 || ids.length > 80) return;
      const pts = ids.map((id) => this.stars.get(id)).filter(Boolean), inT = [pts[0]], rest = pts.slice(1);
      const d3 = (a, b) => Math.hypot(a.tox - b.tox, a.toy - b.toy, a.toz - b.toz);
      while (rest.length) {
        let bi = 0, bj = 0, bd = Infinity;
        for (let i = 0; i < inT.length; i++) for (let j = 0; j < rest.length; j++) { const d = d3(inT[i], rest[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
        const B = rest.splice(bj, 1)[0]; this.mst.push([inT[bi].id, B.id]); inT.push(B);
      }
    });
  }

  /* ---------- background sky ---------- */
  buildSky() {
    const W = this.W, H = this.H, r = rng(7), N = Math.round(clamp(W * H / 200, 1500, 5200) * this.detail);
    const sky = { n: N, x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N), b: new Uint8Array(N), blobs: [] };
    const nx = 0.25, ny = 0.9, nz = 0.35, nl = Math.hypot(nx, ny, nz), nn = [nx / nl, ny / nl, nz / nl];
    const al = Math.hypot(ny, nx), e1 = [ny / al, -nx / al, 0];
    const e2 = [nn[1] * e1[2] - nn[2] * e1[1], nn[2] * e1[0] - nn[0] * e1[2], nn[0] * e1[1] - nn[1] * e1[0]];
    const band = (a, lat) => { const c = Math.cos(lat), s = Math.sin(lat); return [(e1[0] * Math.cos(a) + e2[0] * Math.sin(a)) * c + nn[0] * s, (e1[1] * Math.cos(a) + e2[1] * Math.sin(a)) * c + nn[1] * s, (e1[2] * Math.cos(a) + e2[2] * Math.sin(a)) * c + nn[2] * s]; };
    for (let i = 0; i < N; i++) {
      let v;
      if (r() < 0.42) v = band(r() * TAU, (r() + r() + r() - 1.5) * 0.28);
      else { const z = r() * 2 - 1, a = r() * TAU, q = Math.sqrt(1 - z * z); v = [Math.cos(a) * q, Math.sin(a) * q, z]; }
      sky.x[i] = v[0]; sky.y[i] = v[1]; sky.z[i] = v[2];
      const m = r(); sky.b[i] = m > 0.985 ? 4 : m > 0.93 ? 3 : m > 0.7 ? 2 : m > 0.35 ? 1 : 0;
    }
    const tints = ['170,140,100', '130,115,105', '190,140,110', '150,100,90', '120,118,125'];
    for (let i = 0; i < 70; i++) {
      const v = band(r() * TAU, r() < 0.6 ? (r() + r() - 1) * 0.25 : (r() * 2 - 1) * 1.2);
      sky.blobs.push({ x: v[0], y: v[1], z: v[2], r: 0.12 + r() * 0.22, rgb: tints[Math.floor(r() * tints.length)], a: 0.03 + r() * 0.05, gal: false });
    }
    for (let i = 0; i < 18; i++) {
      const z = r() * 2 - 1, a = r() * TAU, q = Math.sqrt(1 - z * z);
      sky.blobs.push({ x: Math.cos(a) * q, y: Math.sin(a) * q, z, r: 0.015 + r() * 0.03, rgb: '255,236,210', a: 0.5 + r() * 0.35, gal: true, ar: 0.3 + r() * 0.6, rot: r() * 3 });
    }
    this.sky = sky;
    const lw = Math.ceil(W * 0.5), lh = Math.ceil(H * 0.5);
    this.vig = document.createElement('canvas'); this.vig.width = lw; this.vig.height = lh;
    const g = this.vig.getContext('2d'); g.scale(0.5, 0.5);
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.8);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.65)'); g.fillStyle = vg; g.fillRect(0, 0, W, H);
    this.skyLo = document.createElement('canvas'); this.skyLo.width = lw; this.skyLo.height = lh; this.skyG = this.skyLo.getContext('2d'); this.skyKey = null;
    this.hazeC = document.createElement('canvas'); this.hazeC.width = lw; this.hazeC.height = lh; this.hazeG = this.hazeC.getContext('2d'); this.hazeKey = null;
    this.skyCols = []; for (let i = 0; i < 5; i++) this.skyCols.push('rgba(236,230,218,' + (0.18 + i * 0.17) + ')');
    this.skyPts = [[], [], [], [], []];
    this.spriteCache = {};
  }
  blobSprite(rgb, a) {
    const key = rgb + '|' + a; if (this.spriteCache[key]) return this.spriteCache[key];
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return (this.spriteCache[key] = c);
  }
  skyPt(x, y, z) {
    { const a = this.time * 0.007, ca = Math.cos(a), sa = Math.sin(a), nx = x * ca + z * sa; z = -x * sa + z * ca; x = nx; }
    const x1 = x * this.cY + z * this.sY, z1 = -x * this.sY + z * this.cY, y2 = y * this.cP - z1 * this.sP, z2 = y * this.sP + z1 * this.cP;
    if (z2 > 0.05) return false;
    const Fk = Math.max(this.W, this.H) * 0.95 / (1 - z2);
    this.p.x = this.W / 2 + x1 * Fk; this.p.y = this.H / 2 - y2 * Fk; this.p.s = Fk; return true;
  }
  drawSky() {
    const W = this.W, H = this.H, ctx = this.ctx, g = this.skyG, p = this.p, sky = this.sky, ka = this.time * 0.007, c = this.cam;
    const k = this.skyKey;
    if (!k || Math.abs(c.yaw - k.y) + Math.abs(c.pitch - k.p) > 0.0007 || Math.abs(ka - k.a) > 0.0007) {
      this.skyKey = { y: c.yaw, p: c.pitch, a: ka };
      g.setTransform(0.5, 0, 0, 0.5, 0, 0); g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#030303'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      sky.blobs.forEach((b) => {
        if (!this.skyPt(b.x, b.y, b.z)) return;
        const rad = b.r * p.s; if (p.x < -rad || p.x > W + rad || p.y < -rad || p.y > H + rad) return;
        const spr = this.blobSprite(b.rgb, b.a);
        if (b.gal) { g.save(); g.translate(p.x, p.y); g.rotate(b.rot); g.scale(1, b.ar); g.drawImage(spr, -rad, -rad, rad * 2, rad * 2); g.restore(); }
        else g.drawImage(spr, p.x - rad, p.y - rad, rad * 2, rad * 2);
      });
      g.globalCompositeOperation = 'source-over'; g.drawImage(this.vig, 0, 0, W, H);
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(this.skyLo, 0, 0, W, H);
    const pts = this.skyPts, reduce = this.reduce;
    for (let i = 0; i < sky.n; i++) {
      if (!this.skyPt(sky.x[i], sky.y[i], sky.z[i])) continue;
      if (p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
      let b = sky.b[i];
      if (!reduce && i % 3 === 0) { const w = Math.sin(this.time * 1.6 + i * 1.7); b = clamp(b + (w > 0.7 ? 1 : w < -0.7 ? -1 : 0), 0, 4); }
      pts[b].push(p.x, p.y, b >= 4 ? 1.8 : b >= 3 ? 1.3 : 0.9);
    }
    for (let b = 0; b < 5; b++) {
      const q = pts[b]; if (!q.length) continue;
      ctx.fillStyle = this.skyCols[b]; ctx.beginPath();
      for (let j = 0; j < q.length; j += 3) ctx.rect(q[j], q[j + 1], q[j + 2], q[j + 2]);
      ctx.fill(); q.length = 0;
    }
  }

  /* ---------- spiral galaxy ---------- */
  genGalaxy() {
    const W = this.W, H = this.H, r = rng(11), small = W < 520, minR = this.minR, maxR = this.maxR, rBH = this.rBH;
    const n = Math.round(clamp(W * H / (small ? 160 : 100), 3000, small ? 5000 : 9000) * this.detail);
    const GAL = this.GAL = maxR * 2.6, h = maxR * 0.95, norm = 1 - Math.exp(-(GAL - minR * 0.8) / h), r0 = minR * 0.7;
    const gal = { n, R: new Float32Array(n), t: new Float32Array(n), y: new Float32Array(n), s: new Uint8Array(n), b: new Uint8Array(n), c: new Uint8Array(n) };
    for (let i = 0; i < n; i++) {
      const halo = r() < 0.08; let R, th, y;
      if (halo) { R = (0.1 + 0.55 * Math.pow(r(), 0.7)) * GAL; th = r() * TAU; y = (r() + r() + r() - 1.5) / 0.75 * R * 0.5; }
      else {
        R = minR * 0.8 - h * Math.log(1 - r() * norm); th = r() * TAU;
        for (let k = 0; k < 8; k++) { const arm = 0.5 + 0.5 * Math.cos(2 * (th - 2.0 * Math.log(Math.max(R, r0) / r0))); if (r() < 0.22 + 0.78 * Math.pow(arm, 1.5)) break; th = r() * TAU; }
        y = (r() + r() + r() - 1.5) / 0.75 * (rBH * 0.5 + R * 0.025) * (r() < 0.1 ? 3 : 1);
      }
      gal.R[i] = R; gal.t[i] = th; gal.y[i] = y;
      const q = r(); gal.s[i] = q > 0.985 ? 2 : q > 0.78 ? 1 : 0;
      const kk = r(); let bb = kk < 0.35 ? 0 : kk < 0.65 ? 1 : kk < 0.85 ? 2 : kk < 0.95 ? 3 : 4; if (halo || R > maxR * 1.6) bb = Math.max(0, bb - 1);
      gal.b[i] = bb;
      const cq = r(), cool = R > maxR * 0.9 && r() < 0.35;
      gal.c[i] = cool ? 5 + (cq > 0.5 ? 1 : 0) : cq < 0.45 ? 0 : cq < 0.7 ? 1 : cq < 0.85 ? 2 : cq < 0.95 ? 3 : 4;
    }
    this.gal = gal;
    const GCOL = ['255,244,224', '255,226,180', '236,210,172', '228,222,212', '255,206,160', '214,226,244', '190,208,236'], GA = [0.12, 0.22, 0.36, 0.55, 0.8];
    this.galColors = []; GCOL.forEach((c) => GA.forEach((a) => this.galColors.push('rgba(' + c + ',' + a + ')')));
    this.galBack = this.galColors.map(() => []); this.galFront = this.galColors.map(() => []);
  }
  computeGalaxy(hx, hy, hr, hz) {
    const gal = this.gal, GAL = this.GAL, p = this.p, E2 = Math.pow(hr * 1.12, 2), LZ2 = Math.pow(hr * 10, 2), SIZ = [1.0, 1.4, 2.0];
    for (let i = 0; i < gal.n; i++) {
      const R = gal.R[i], th = gal.t[i] + this.time * 0.02 * (1 - 0.3 * Math.min(1, R / GAL));
      if (!this.proj(Math.cos(th) * R, gal.y[i], Math.sin(th) * R)) continue;
      let X = p.x, Y = p.y;
      if (X < -20 || X > this.W + 20 || Y < -20 || Y > this.H + 20) continue;
      const back = p.z < hz, far = p.s < 0.5 ? 1 : 0;
      if (back) { const dx = X - hx, dy = Y - hy, d2 = dx * dx + dy * dy; if (d2 < LZ2 && d2 > 1) { const d = Math.sqrt(d2), k = 0.5 * (d + Math.sqrt(d2 + 4 * E2)) / d; X = hx + dx * k; Y = hy + dy * k; } }
      const sz = Math.max(far ? 1.1 : 0.8, SIZ[gal.s[i]] * Math.min(1.5, Math.sqrt(p.s)));
      (back ? this.galBack : this.galFront)[gal.c[i] * 5 + Math.min(4, gal.b[i] + far)].push(X - sz / 2, Y - sz / 2, sz);
    }
  }
  drawGalaxyHaze() {
    const g = this.hazeG, ctx = this.ctx, GAL = this.GAL, p = this.p;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, this.hazeC.width, this.hazeC.height);
    g.setTransform(0.5, 0, 0, 0.5, 0, 0); g.globalCompositeOperation = 'lighter';
    const rings = 11, N = 36;
    for (let k = 0; k < rings; k++) {
      const rr = GAL * (0.08 + 0.92 * Math.pow(k / (rings - 1), 1.3));
      let ok = true; g.beginPath();
      for (let j = 0; j < N; j++) { const a = j / N * TAU; if (!this.proj(Math.cos(a) * rr, 0, Math.sin(a) * rr)) { ok = false; break; } if (j) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
      if (!ok) continue;
      g.closePath(); g.fillStyle = 'rgba(255,226,190,0.0165)'; g.fill();
    }
    ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(this.hazeC, 0, 0, this.W, this.H); ctx.globalCompositeOperation = 'source-over';
  }

  /* ---------- black hole ---------- */
  genDisk() {
    const r = rng(11), nd = Math.round(clamp(Math.min(this.W, this.H) * 9, 2600, 6000) * this.detail);
    this.disk = { n: nd, v: new Float32Array(nd), p: new Float32Array(nd), z: new Float32Array(nd), s: new Uint8Array(nd), b: new Uint8Array(nd) };
    for (let i = 0; i < nd; i++) { this.disk.v[i] = r(); this.disk.p[i] = r() * TAU; this.disk.z[i] = (r() + r() + r() - 1.5) / 0.75; this.disk.s[i] = r() > 0.85 ? 1 : 0; this.disk.b[i] = Math.floor(Math.sqrt(r()) * 5.99); }
    const PAL = ['255,250,236', '255,240,206', '255,224,166', '255,200,124', '255,172,92', '246,142,72', '226,112,60', '192,82,50'], DA = [0.10, 0.2, 0.34, 0.55, 0.85];
    this.diskColors = []; PAL.forEach((c) => DA.forEach((a) => this.diskColors.push('rgba(' + c + ',' + a + ')')));
    this.diskBack = this.diskColors.map(() => []); this.diskFront = this.diskColors.map(() => []);
    this.haloSpr = null; this.glowSpr = {};
  }
  genLens() {
    const r = rng(23), n = Math.round(clamp(Math.PI * Math.pow(9 * this.rBH, 2) / 1100, 260, 800));
    this.lens = { n, d: new Float32Array(n), a: new Float32Array(n), b: new Float32Array(n) };
    for (let i = 0; i < n; i++) { this.lens.d[i] = Math.max(0.2, 9 * Math.pow(r(), 1.15)); this.lens.a[i] = r() * TAU; this.lens.b[i] = 0.4 + r() * 0.6; }
  }
  drawLens(hx, hy, hr) {
    if (hr < 2) return;
    const ctx = this.ctx, lens = this.lens, E = hr * 1.12, E4 = 4 * E * E;
    ctx.strokeStyle = 'rgb(242,238,230)'; ctx.lineCap = 'round'; ctx.lineWidth = 0.9;
    for (let i = 0; i < lens.n; i++) {
      const d = lens.d[i] * hr, s = Math.sqrt(d * d + E4), r1 = 0.5 * (d + s), r2 = 0.5 * (s - d);
      const q = (d * d + 2 * E * E) / (d * s), m1 = 0.5 * (1 + q), m2 = 0.5 * (q - 1);
      const a = lens.a[i] + this.time * 0.05 / (1 + lens.d[i] * 0.3) + this.cam.yaw * 0.35, c = Math.cos(a), sn = Math.sin(a), tx = -sn, ty = c;
      let L = clamp(0.6 + (m1 - 1) * 9, 0.6, 22) / 2, x = hx + c * r1, y = hy + sn * r1;
      ctx.globalAlpha = Math.min(1, lens.b[i] * 1.3 * Math.min(m1, 3));
      ctx.beginPath(); ctx.moveTo(x - tx * L, y - ty * L); ctx.lineTo(x + tx * L, y + ty * L); ctx.stroke();
      L = clamp(0.8 + m2 * 70, 0.8, 18) / 2; x = hx - c * r2; y = hy - sn * r2;
      ctx.globalAlpha = Math.min(0.95, lens.b[i] * Math.min(m2 * 14, 2));
      ctx.beginPath(); ctx.moveTo(x - tx * L, y - ty * L); ctx.lineTo(x + tx * L, y + ty * L); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  computeDisk(dt, hx, hy, hr, hz) {
    const disk = this.disk, p = this.p, rb = this.rBH, SZD = [0.8, 1.15], edge = clamp(1 - Math.abs(this.sP) * 1.1, 0, 1), E2 = Math.pow(hr * 1.12, 2), LZ2 = Math.pow(hr * 10, 2);
    for (let i = 0; i < disk.n; i++) {
      let v = disk.v[i];
      if (dt) { v -= 0.02 * dt * (0.6 + (1 - v)); if (v < 0) v += 1; disk.v[i] = v; }
      const u = Math.pow(v, 1.5), rho = 1.25 + u * 2.9;
      if (dt) disk.p[i] += dt * 1.25 / Math.pow(rho, 1.5);
      const fade = clamp(v * 8, 0, 1) * clamp((1 - v) * 6, 0, 1); if (fade < 0.12) continue;
      const ph = disk.p[i], c = Math.cos(ph), s = Math.sin(ph);
      if (!this.proj(c * rho * rb, disk.z[i] * rb * 0.03, s * rho * rb)) continue;
      const X = p.x, Y = p.y, ps = p.s, back = p.z < hz;
      const los = (-s * this.sY + c * this.cY) * this.cP; // positive: moving away from us
      const dop = 1 - 0.55 * clamp(los, -1, 1);
      const lv = clamp(Math.round(disk.b[i] * dop * (1.35 - u * 0.7) * fade), 0, 4), lvL = Math.min(4, lv + 1);
      const ci = Math.min(7, Math.floor(u * 8)), size = SZD[disk.s[i]] * Math.max(0.7, Math.min(1.6, Math.sqrt(ps)));
      if (!back) { this.diskFront[ci * 5 + lv].push(X, Y, size); continue; }
      const dx = X - hx, dy = Y - hy, d2 = dx * dx + dy * dy;
      let LX = X, LY = Y;
      if (d2 > 1 && d2 < LZ2) { const d = Math.sqrt(d2), k = 0.5 * (d + Math.sqrt(d2 + 4 * E2)) / d; LX = hx + dx * k; LY = hy + dy * k; }
      this.diskBack[ci * 5 + lv].push(LX, LY, size);
      if (edge > 0.15) {
        // the far side of the disk, bent over the top and under the bottom of the shadow
        const cc = clamp((X - hx) / (rho * rb * ps), -1, 1), q = Math.sqrt(Math.max(0, 1 - cc * cc));
        const Rl = hr * (1.07 + 0.34 * u), Rb = hr * (1.04 + 0.16 * u);
        this.diskBack[ci * 5 + (edge > 0.5 ? lvL : lv)].push(hx + cc * Rl, hy - q * Rl, size);
        if (lv > 1) this.diskBack[ci * 5 + lv - 2].push(hx + cc * Rb, hy + q * Rb, size);
      }
    }
  }
  gradSprite(r0, stops) {
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    const gr = g.createRadialGradient(S / 2, S / 2, S / 2 * r0, S / 2, S / 2, S / 2); stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr; g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, TAU); g.fill(); return c;
  }
  drawHalo(hx, hy, hr) {
    if (!this.haloSpr) this.haloSpr = this.gradSprite(0.9 / 8, [[0, 'rgba(255,160,70,0.20)'], [0.3, 'rgba(255,120,50,0.07)'], [1, 'rgba(255,110,50,0)']]);
    this.ctx.drawImage(this.haloSpr, hx - hr * 8, hy - hr * 8, hr * 16, hr * 16);
  }
  drawDiskGlow(hx, hy, hr, back) {
    const ctx = this.ctx, k = Math.max(0.05, Math.abs(this.sP)), upper = this.cam.pitch >= 0 ? back : !back;
    ctx.save(); ctx.translate(hx, hy);
    ctx.beginPath(); ctx.rect(-hr * 6, upper ? -hr * 6 : 0, hr * 12, hr * 6); ctx.clip();
    ctx.globalCompositeOperation = 'lighter'; ctx.scale(1, k);
    const key = back ? 'b' : 'f';
    if (!this.glowSpr[key]) this.glowSpr[key] = this.gradSprite(0, [[0, 'rgba(255,236,196,0)'], [0.24, 'rgba(255,236,196,0)'], [0.3, 'rgba(255,236,196,' + (back ? 0.30 : 0.36) + ')'], [0.5, 'rgba(255,170,90,0.2)'], [1, 'rgba(255,110,50,0)']]);
    const R = hr * 4.3; ctx.drawImage(this.glowSpr[key], -R, -R, R * 2, R * 2);
    ctx.restore();
  }
  drawHoleCore(hx, hy, hr) {
    const ctx = this.ctx;
    ctx.save(); ctx.translate(hx, hy);
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(0, 0, hr, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(255,170,90,0.10)'; ctx.lineWidth = hr * 0.34; ctx.beginPath(); ctx.arc(0, 0, hr * 1.06, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,175,90,0.22)'; ctx.lineWidth = hr * 0.14; ctx.beginPath(); ctx.arc(0, 0, hr * 1.04, 0, TAU); ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 1.6 * Math.min(1, hr / 30)); ctx.strokeStyle = 'rgba(255,238,200,0.9)';
    ctx.beginPath(); ctx.arc(0, 0, hr * 1.025, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  flush(buckets, colors) {
    const ctx = this.ctx;
    for (let b = 0; b < buckets.length; b++) {
      const q = buckets[b]; if (!q.length) continue;
      ctx.fillStyle = colors[b]; ctx.beginPath();
      for (let j = 0; j < q.length; j += 3) ctx.rect(q[j], q[j + 1], q[j + 2], q[j + 2]);
      ctx.fill(); q.length = 0;
    }
  }

  /* ---------- stars ---------- */
  starSprite(ci) {
    this.starSpr = this.starSpr || [];
    if (this.starSpr[ci]) return this.starSpr[ci];
    const TINT = [[165, 195, 255], [215, 228, 255], [255, 248, 236], [255, 236, 200], [255, 206, 152], [255, 172, 132]];
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), rgb = TINT[ci].join(',');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.07, 'rgba(255,255,255,0.96)'); gr.addColorStop(0.13, 'rgba(' + rgb + ',0.62)'); gr.addColorStop(0.24, 'rgba(' + rgb + ',0.26)'); gr.addColorStop(0.42, 'rgba(' + rgb + ',0.09)'); gr.addColorStop(0.7, 'rgba(' + rgb + ',0.025)'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    this.starSpr[ci] = { c, rgb };
    return this.starSpr[ci];
  }
  placeSystems(dt) {
    const minR = this.minR, maxR = this.maxR, ease = this.reduce ? 1 : 1 - Math.exp(-dt * 2), p = this.p;
    this.sys.forEach((S) => {
      let da = S.ta0 - S.a0; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      S.a0 += da * ease; S.fR += (S.tfR - S.fR) * ease;
      const R = minR * 1.5 + S.fR * (maxR - minR * 1.5), th = S.a0 + this.time * 0.22 * Math.pow(minR / R, 1.5);
      S.wx = Math.cos(th) * R; S.wz = Math.sin(th) * R; S.wy = S.y * this.rBH;
      S.rc = clamp(14 + 10 * Math.sqrt(S.count), 18, (maxR - minR) * 0.32);
      S.on = this.proj(S.wx, S.wy, S.wz); S.x = p.x; S.y2 = p.y; S.ps = p.s; S.vz = p.z;
    });
  }
  placeStar(s, dt, now) {
    const S = this.sys.get(s.sys); if (!S) { s.on = false; return; }
    const ease = this.reduce ? 1 : 1 - Math.exp(-dt * 3);
    s.ox += (s.tox - s.ox) * ease; s.oy += (s.toy - s.oy) * ease; s.oz += (s.toz - s.oz) * ease;
    const psi = this.time * S.sp + S.ph, cp = Math.cos(psi), sq = Math.sin(psi), rc = S.rc;
    s.wx = S.wx + (s.ox * cp + s.oz * sq) * rc; s.wz = S.wz + (-s.ox * sq + s.oz * cp) * rc; s.wy = S.wy + s.oy * rc;
    const p = this.p; s.on = this.proj(s.wx, s.wy, s.wz);
    if (!s.on) return;
    const crowd = clamp(Math.sqrt(30 / Math.max(this.stars.size, 1)), 0.55, 1);
    s.x = p.x; s.y = p.y; s.ps = p.s; s.vz = p.z; s.rad = clamp(s.base * crowd * p.s, 1.4, 40); s.fog = clamp(0.4 + 0.6 * p.s, 0.4, 1);
    s.vis = this.reduce ? 1 : clamp((now - s.born) / 900, 0, 1);
  }
  drawStar(s, now) {
    if (!s.on || s.vis <= 0) return;
    const ctx = this.ctx, reduce = this.reduce, sel = s.id === this.selected, hov = s.id === this.hovered;
    const dim = this.matched && !this.matched.has(s.id);
    const sc = reduce ? 1 : easeOutBack(s.vis), rad = s.rad * Math.max(0.05, sc);
    // Glow, spikes, moons and rings all stay within 12 radii (plus a margin), so a star beyond that is invisible.
    const M = rad * 12 + 40;
    if (s.x < -M || s.x > this.W + M || s.y < -M || s.y > this.H + M) return;
    let pulse = 0;
    if (s.pulseAt) { const f = (now - s.pulseAt) / 2600; if (f >= 0 && f < 1) pulse = 1 - f; else s.pulseAt = 0; }
    const tw = reduce ? 1 : 1 + 0.07 * Math.sin(this.time * s.twf + s.tw) + 0.04 * Math.sin(this.time * 5.1 + s.tw * 2);
    const spr = this.starSprite(s.cls), Rg = rad * 3.6 * s.mag * (1 + 0.8 * pulse + (hov ? 0.25 : 0)) * tw;
    ctx.globalAlpha = (dim ? 0.18 : 0.9) * s.fog * Math.min(1, s.vis * 1.5);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(spr.c, s.x - Rg, s.y - Rg, Rg * 2, Rg * 2);
    if (!dim && (rad * s.mag > 3.4 || sel || hov)) {
      const sl = rad * (4.5 + 3 * (s.mag - 0.75) + s.moons.length * 0.35) * tw;
      for (let k = 0; k < 2; k++) {
        const dx = 1 - k, dy = k, sg = ctx.createLinearGradient(s.x - dx * sl, s.y - dy * sl, s.x + dx * sl, s.y + dy * sl);
        sg.addColorStop(0, 'rgba(' + spr.rgb + ',0)'); sg.addColorStop(0.5, 'rgba(255,255,255,0.75)'); sg.addColorStop(1, 'rgba(' + spr.rgb + ',0)');
        ctx.strokeStyle = sg; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(s.x - dx * sl, s.y - dy * sl); ctx.lineTo(s.x + dx * sl, s.y + dy * sl); ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    // moons: one per link, up to eight (each its own circle so the edges stay crisp)
    const nm = s.moons.length;
    if (nm && !dim) {
      ctx.fillStyle = 'rgba(240,236,228,0.8)';
      const sp = Math.min(1.6, s.ps);
      if (this.manyMoons) {
        // A very large galaxy: fill a star's moons as one path (a lot cheaper), a touch larger to match the weight.
        ctx.beginPath();
        for (let i = 0; i < nm; i++) {
          const q = s.moons[i], a = q.a + this.time * q.w, mr = rad + 6 + q.r * 14 * sp, mx = s.x + Math.cos(a) * mr, my = s.y + Math.sin(a) * mr * 0.7, md = 0.75 + q.z * 0.9;
          ctx.moveTo(mx + md, my); ctx.arc(mx, my, md, 0, TAU);
        }
        ctx.fill();
      } else {
        for (let i = 0; i < nm; i++) {
          const q = s.moons[i], a = q.a + this.time * q.w, mr = rad + 6 + q.r * 14 * sp;
          ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * mr, s.y + Math.sin(a) * mr * 0.7, 0.6 + q.z * 0.9, 0, TAU); ctx.fill();
        }
      }
    }
    // birth: an expanding ring when a note is created
    if (s.flash && !reduce) {
      const q = (now - s.born) / 1600;
      if (q >= 0 && q < 1) { ctx.strokeStyle = 'rgba(255,226,180,' + (0.75 * (1 - q)) + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(s.x, s.y, rad * (1.5 + 8 * easeOutCubic(q)), 0, TAU); ctx.stroke(); }
      else if (q >= 1) s.flash = false;
    }
    if (pulse > 0 && !reduce) {
      ctx.strokeStyle = 'rgba(126,224,176,' + (0.7 * pulse) + ')'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(s.x, s.y, rad + 4 + 22 * (1 - pulse), 0, TAU); ctx.stroke();
    }
    if (sel) {
      ctx.save(); ctx.setLineDash([4, 5]); ctx.lineDashOffset = -this.time * 10; ctx.lineWidth = 1.2; ctx.strokeStyle = '#ffb24d';
      ctx.beginPath(); ctx.arc(s.x, s.y, rad + 16 + s.moons.length, 0, TAU); ctx.stroke(); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }  // lists[g] holds flat star pairs for four looks: 0 thread, 1 selected thread, 2 link, 3 selected link.
  // The style is set once per look rather than once per line, and lines that cannot reach the screen are skipped.
  drawEdges(lists) {
    const ctx = this.ctx, matched = this.matched, W = this.W, H = this.H;
    for (let g = 0; g < 4; g++) {
      const q = lists[g]; if (!q.length) continue;
      ctx.strokeStyle = EDGE_STYLE[g][0]; ctx.lineWidth = EDGE_STYLE[g][1];
      for (let j = 0; j < q.length; j += 2) {
        const A = q[j], B = q[j + 1];
        if ((A.x < 0 && B.x < 0) || (A.y < 0 && B.y < 0) || (A.x > W && B.x > W) || (A.y > H && B.y > H)) continue;
        const al = Math.min(1, 0.45 + 0.55 * (A.fog + B.fog) / 2) * Math.min(A.vis, B.vis);
        if (al <= 0.01) continue;
        ctx.globalAlpha = matched && !(matched.has(A.id) && matched.has(B.id)) ? al * 0.25 : al;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      }
      q.length = 0;
    }
    ctx.globalAlpha = 1;
  }
  drawLabels(hole) {
    const ctx = this.ctx, now = performance.now(), m = this.plugin.model, memSys = this.plugin.memorySystem();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,0.95)'; ctx.shadowBlur = 5;
    const ls = (v) => { if ('letterSpacing' in ctx) ctx.letterSpacing = v; };
    // star system names
    ctx.font = '500 11px "Geist Mono", "JetBrains Mono", ui-monospace, monospace'; ls('3px');
    this.sys.forEach((S) => {
      if (!S.on || now < S.born) return;
      const y = S.y2 - (S.rc * S.ps) - 24;
      if (S.x < -80 || S.x > this.W + 80 || y < -30 || y > this.H + 30) return;
      const a = this.matched ? 0.35 : 0.7;
      ctx.fillStyle = S.name === memSys ? 'rgba(255,200,130,' + (a + 0.15) + ')' : 'rgba(214,230,246,' + a + ')';
      ctx.fillText(S.name.toUpperCase(), S.x, y);
    });
    // star names
    ctx.font = '400 10.5px "Geist Mono", "JetBrains Mono", ui-monospace, monospace'; ls('1.2px');
    const few = this.stars.size <= 40;
    this.stars.forEach((s) => {
      if (!s.on || s.vis < 0.6) return;
      const sel = s.id === this.selected, hov = s.id === this.hovered;
      const n = m.nodes.get(s.id); if (!n) return;
      const twin = n.name.toLowerCase() === n.sys.toLowerCase(); // a folder note shares its system's label
      const show = sel || hov || (this.matched ? this.matched.has(s.id) : !twin && ((few && s.ps > 0.9) || s.ps > 1.7));
      if (!show) return;
      if (s.x < -60 || s.x > this.W + 60 || s.y < -30 || s.y > this.H + 30) return;
      const name = (n.name.length > 24 ? n.name.slice(0, 23) + '…' : n.name).toUpperCase();
      ctx.fillStyle = sel ? '#ffd9a3' : hov ? '#ffffff' : 'rgba(234,231,225,0.78)';
      ctx.fillText(name, s.x, s.y + s.rad + 9 + Math.min(s.moons.length, 8) * 1.2);
    });
    if (hole.on && hole.r > 5) { ctx.fillStyle = 'rgba(255,214,160,0.5)'; ls('3px'); ctx.fillText('LIMITLESS', hole.x, hole.y + hole.r * 2.7); }
    ctx.shadowBlur = 0; ls('0px');
  }

  /* ---------- frame ---------- */
  frame(now) {
    if (!this.W || document.hidden || !this.canvas.isShown() || this.canvas.offsetParent === null) { this.lastT = now; this.nextDraw = 0; this.perfT = 0; return; }
    const FRAME_MS = 1000 / 60;
    if (now < this.nextDraw - 3) return;
    this.nextDraw = (this.nextDraw && now - this.nextDraw < FRAME_MS * 2) ? this.nextDraw + FRAME_MS : now + FRAME_MS;
    const gap = now - this.lastT, dt = Math.min(0.05, gap / 1000); this.lastT = now;
    this.fpsN++; if (now - this.fpsT >= 500) { this.$fps.setText(String(Math.round(this.fpsN * 1000 / (now - this.fpsT)))); this.fpsN = 0; this.fpsT = now; }
    if (!this.reduce) this.time += dt;
    this.tune(now, gap);
    this.draw(now, dt);
  }
  // Dynamic resolution for high-density screens: if the galaxy cannot hold about 40 frames a second, trim the extra
  // pixel density (never below one pixel per CSS pixel, so text and lines stay as sharp as a normal screen), and go
  // back up once the machine has coped for a good while. If trimming does not help, it is left alone until a resize.
  tune(now, gap) {
    if (!this.perfT) { this.perfT = now; this.perfN = 0; this.perfSum = 0; return; }
    this.perfN++; this.perfSum += Math.min(gap, 200);
    if (now - this.perfT < 1000) return;
    const avg = this.perfSum / this.perfN; this.perfT = now; this.perfN = 0; this.perfSum = 0;
    if (now < this.tuneHold) return;
    if (this.preAvg) {
      // First reading after a step down: if it barely helped, the machine is limited by something else, so keep the sharpness.
      const pre = this.preAvg; this.preAvg = 0;
      if (avg > pre * 0.88) { this.noDown = Infinity; this.setScale(this.rsI - 1, now); return; }
    }
    if (avg > 25) { this.slowRuns++; this.fastRuns = 0; } else if (avg < 19) { this.fastRuns++; this.slowRuns = 0; } else { this.slowRuns = 0; this.fastRuns = 0; }
    if (this.slowRuns >= 2 && this.rsI < RS_STEPS.length - 1 && this.dpr * RS_STEPS[this.rsI + 1] >= 1 && now >= this.noDown) {
      if (now - this.lastUp < 30000) this.upNeed = Math.min(64, this.upNeed * 2);
      this.setScale(this.rsI + 1, now); this.preAvg = avg;
    } else if (this.fastRuns >= this.upNeed && this.rsI > 0) { this.lastUp = now; this.setScale(this.rsI - 1, now); }
  }
  setScale(i, now) {
    this.rsI = i; this.rs = RS_STEPS[i]; this.slowRuns = 0; this.fastRuns = 0; this.tuneHold = now + 3000;
    this.fitCanvas();
  }
  draw(now, dt) {
    const ctx = this.ctx, c = this.cam, reduce = this.reduce, rk = this.rk;
    ctx.setTransform(rk, 0, 0, rk, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    const ck = reduce ? 1 : 1 - Math.exp(-dt * 2.2), ckr = reduce ? 1 : 1 - Math.exp(-dt * 10);
    if (this.plugin.settings.autoRotate && !this.dragging && !reduce) c.tyaw += dt * 0.035;
    this.tourStep(dt);
    if (c.follow) {
      const f = c.follow, S = f.sys ? this.sys.get(f.sys) : null, s = f.star ? this.stars.get(f.star) : null;
      if (S) { c.ttx = S.wx; c.tty = S.wy; c.ttz = S.wz; } else if (s && s.wx !== undefined) { c.ttx = s.wx; c.tty = s.wy; c.ttz = s.wz; } else c.follow = null;
    }
    c.yaw += (c.tyaw - c.yaw) * ckr; c.pitch += (c.tpitch - c.pitch) * ckr; c.dist += (c.tdist - c.dist) * ck;
    c.tx += (c.ttx - c.tx) * ck; c.ty += (c.tty - c.ty) * ck; c.tz += (c.ttz - c.tz) * ck;
    this.setCam();
    this.drawSky();
    const p = this.p, hOk = this.proj(0, 0, 0), hx = p.x, hy = p.y, hz = p.z, hr = this.rBH * p.s;
    const hole = { on: hOk, x: hx, y: hy, r: hr };
    this.drawGalaxyHaze();
    if (hOk) this.drawLens(hx, hy, hr);
    this.placeSystems(dt);
    this.stars.forEach((s) => this.placeStar(s, dt, now));
    this.computeGalaxy(hx, hy, hr, hz);
    if (hOk) this.computeDisk(reduce ? 0 : dt, hx, hy, hr, hz);
    ctx.globalCompositeOperation = 'lighter'; this.flush(this.galBack, this.galColors); ctx.globalCompositeOperation = 'source-over';

    const back = this.eBack, front = this.eFront, sel = this.selected;
    for (let g = 0; g < 4; g++) { back[g].length = 0; front[g].length = 0; }
    const push = (A, B, kind) => { if (!A || !B || !A.on || !B.on) return; ((A.vz + B.vz) / 2 < hz ? back : front)[kind * 2 + (A.id === sel || B.id === sel ? 1 : 0)].push(A, B); };
    this.mst.forEach(([a, b]) => push(this.stars.get(a), this.stars.get(b), 0));
    const links = this.plugin.model.links;
    for (let i = 0, n = Math.min(links.length, 4000); i < n; i++) push(this.stars.get(links[i][0]), this.stars.get(links[i][1]), 1);
    const all = [...this.stars.values()].filter((s) => s.on).sort((a, b) => a.vz - b.vz);

    this.drawEdges(back);
    all.forEach((s) => { if (s.vz < hz) this.drawStar(s, now); });
    if (hOk) {
      this.drawHalo(hx, hy, hr); this.drawDiskGlow(hx, hy, hr, true);
      ctx.globalCompositeOperation = 'lighter'; this.flush(this.diskBack, this.diskColors); ctx.globalCompositeOperation = 'source-over';
      this.drawHoleCore(hx, hy, hr); this.drawDiskGlow(hx, hy, hr, false);
      ctx.globalCompositeOperation = 'lighter'; this.flush(this.diskFront, this.diskColors); ctx.globalCompositeOperation = 'source-over';
    } else { this.diskBack.forEach((q) => { q.length = 0; }); this.diskFront.forEach((q) => { q.length = 0; }); }
    ctx.globalCompositeOperation = 'lighter'; this.flush(this.galFront, this.galColors); ctx.globalCompositeOperation = 'source-over';
    this.drawEdges(front);
    all.forEach((s) => { if (s.vz >= hz) this.drawStar(s, now); });
    this.drawLabels(hole);
  }
}

/* ==========================================================================
   Memory dashboard (sidebar)
   ========================================================================== */
class DashboardView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW_DASH; }
  getDisplayText() { return 'Memory dashboard'; }
  getIcon() { return 'layout-dashboard'; }
  async onOpen() {
    this.contentEl.empty(); this.contentEl.addClass('lx-dash');
    this.greet = pickFresh(greetingPool(), 'limitless-obsidian-dash-greet', (x) => x);
    this.quote = pickFresh(QUOTES, 'limitless-obsidian-dash-quote', (x) => x[0]);
    this.render();
    this.registerInterval(window.setInterval(() => this.render(), 60000));
  }
  onModel() { this.render(); }
  onSettings() { this.render(); }
  render() {
    const root = this.contentEl, s = this.plugin.settings, nm = (s.userName || '').trim();
    const scroll = root.scrollTop;
    root.empty();
    const hero = root.createDiv('lx-dash-hero');
    hero.createEl('p', { cls: 'lx-eyebrow', text: nm ? nm + '’s galaxy' : 'Limitless' });
    hero.createEl('h2', { cls: 'lx-dash-greet', text: fillName(this.greet, nm) });
    if (s.showQuote) { const q = hero.createEl('blockquote', { cls: 'lx-quote' }); q.createEl('p', { text: '“' + this.quote[0] + '”' }); q.createEl('cite', { text: '— ' + this.quote[1] }); }
    const go = hero.createEl('button', { cls: 'lx-btn lx-primary', text: 'Enter the galaxy' });
    go.addEventListener('click', () => this.plugin.openGalaxy());
    renderDashboard(root.createDiv('lx-inner'), this.plugin, {});
    root.scrollTop = scroll;
  }
}

/* ==========================================================================
   Settings
   ========================================================================== */
class LimitlessSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const el = this.containerEl, p = this.plugin, s = p.settings;
    el.empty();
    new Setting(el).setName('Your name').setDesc('Used in greetings, like "Good evening, Sam."')
      .addText((t) => t.setPlaceholder('Name').setValue(s.userName).onChange(async (v) => { s.userName = v.trim(); await p.saveSettings(); }));
    new Setting(el).setName('Memory folder').setDesc('This folder’s system glows ember and gets its own section on the dashboard.')
      .addText((t) => t.setPlaceholder('AI Memory').setValue(s.memoryFolder).onChange(async (v) => { s.memoryFolder = v.trim(); await p.saveSettings(); }));
    new Setting(el).setName('Open the galaxy at startup').setDesc('Greets you with the galaxy each time the vault opens.')
      .addToggle((t) => t.setValue(s.openOnStartup).onChange(async (v) => { s.openOnStartup = v; await p.saveSettings(); }));
    new Setting(el).setName('Quote of the day').addToggle((t) => t.setValue(s.showQuote).onChange(async (v) => { s.showQuote = v; await p.saveSettings(); }));
    new Setting(el).setName('Auto rotate').addToggle((t) => t.setValue(s.autoRotate).onChange(async (v) => { s.autoRotate = v; await p.saveSettings(); }));
    new Setting(el).setName('Quality').setDesc('Lower it if the galaxy feels slow on this device.')
      .addDropdown((d) => d.addOptions({ high: 'High', medium: 'Medium', low: 'Low' }).setValue(s.quality).onChange(async (v) => { s.quality = v; await p.saveSettings(); }));
    new Setting(el).setName('Reduce motion').setDesc('Freezes orbits and animations. The system setting is honoured too.')
      .addToggle((t) => t.setValue(s.reduceMotion).onChange(async (v) => { s.reduceMotion = v; await p.saveSettings(); }));
  }
}

/* ==========================================================================
   Plugin
   ========================================================================== */
class LimitlessPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.prevSeen = this.settings.lastSeen || 0;
    this.settings.lastSeen = Date.now();
    await this.saveData(this.settings);
    this.registerInterval(window.setInterval(() => { this.settings.lastSeen = Date.now(); this.saveData(this.settings); }, 5 * 60 * 1000));

    this.model = new VaultModel(this.app);
    this.pendingBorn = new Set();
    this.registerView(VIEW_GALAXY, (leaf) => new GalaxyView(leaf, this));
    this.registerView(VIEW_DASH, (leaf) => new DashboardView(leaf, this));

    this.addRibbonIcon('orbit', 'Open Limitless galaxy', () => this.openGalaxy());
    this.addRibbonIcon('layout-dashboard', 'Open memory dashboard', () => this.openDashboard());
    this.addCommand({ id: 'open-galaxy', name: 'Open galaxy', callback: () => this.openGalaxy() });
    this.addCommand({ id: 'open-dashboard', name: 'Open memory dashboard', callback: () => this.openDashboard() });
    this.addCommand({
      id: 'reveal-note', name: 'Show current note in the galaxy',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile(); if (!f || f.extension !== 'md') return false;
        if (!checking) this.openGalaxy(false, null, f.path);
        return true;
      },
    });
    this.addSettingTab(new LimitlessSettingTab(this.app, this));

    this.status = this.addStatusBarItem();
    this.status.addClass('lx-status', 'mod-clickable');
    this.status.addEventListener('click', () => this.openGalaxy());

    this.refresh = debounce(() => this.rebuild(), 350, true);
    this.app.workspace.onLayoutReady(() => {
      this.rebuild();
      const isMd = (f) => f instanceof TFile && f.extension === 'md';
      this.registerEvent(this.app.vault.on('create', (f) => { if (isMd(f)) { this.pendingBorn.add(f.path); this.refresh(); } }));
      this.registerEvent(this.app.vault.on('modify', (f) => { if (isMd(f)) { this.eachView((v) => v.pulse && v.pulse(f.path)); this.refresh(); } }));
      this.registerEvent(this.app.vault.on('delete', () => this.refresh()));
      this.registerEvent(this.app.vault.on('rename', (f) => { if (isMd(f)) this.pendingBorn.add(f.path); this.refresh(); }));
      this.registerEvent(this.app.metadataCache.on('resolved', () => this.refresh()));
      if (this.settings.openOnStartup) this.openGalaxy(true);
    });
  }
  onunload() {
    this.settings.lastSeen = Date.now();
    this.saveData(this.settings);
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.eachView((v) => v.onSettings && v.onSettings());
  }
  memorySystem() {
    const f = (this.settings.memoryFolder || '').replace(/^\/+|\/+$/g, '');
    return f ? f.split('/')[0] : null;
  }
  rebuild() {
    this.model.build();
    const born = this.pendingBorn; this.pendingBorn = new Set();
    this.eachView((v) => v.onModel && v.onModel(born));
    const m = this.model;
    this.status.setText('✦ ' + plural(m.nodes.size, 'star', 'stars') + ' · ' + plural(m.systems.size, 'system', 'systems'));
  }
  eachView(fn) {
    [VIEW_GALAXY, VIEW_DASH].forEach((t) => this.app.workspace.getLeavesOfType(t).forEach((l) => { if (l.view instanceof GalaxyView || l.view instanceof DashboardView) fn(l.view); }));
  }
  openNote(file, evt) {
    const mode = evt && Keymap.isModEvent(evt);
    this.app.workspace.getLeaf(mode || 'tab').openFile(file);
  }
  async openGalaxy(startup, systemName, notePath) {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_GALAXY)[0];
    if (!leaf) {
      if (startup) {
        // If Obsidian restored other tabs, add the galaxy beside them without stealing a note's tab.
        const active = ws.getMostRecentLeaf ? ws.getMostRecentLeaf() : null;
        leaf = active && active.view && active.view.getViewType() === 'empty' ? active : ws.getLeaf('tab');
      } else leaf = ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_GALAXY, active: true });
    }
    if (leaf.loadIfDeferred) await leaf.loadIfDeferred();
    await ws.revealLeaf(leaf);
    const v = leaf.view;
    if (v instanceof GalaxyView) {
      if (systemName) { if (v.W) v.flyToSystem(systemName); else v.pendingFly = systemName; }
      if (notePath) v.select(notePath, true);
    }
  }
  async openDashboard() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_DASH)[0];
    if (!leaf) { leaf = ws.getRightLeaf(false); await leaf.setViewState({ type: VIEW_DASH, active: true }); }
    await ws.revealLeaf(leaf);
  }
}

module.exports = LimitlessPlugin;
