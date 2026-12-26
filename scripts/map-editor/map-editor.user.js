// ==UserScript==
// @name         Tiny Attack – Map Editor+
// @namespace    tinyattack-yourtime
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/map-editor/map-editor.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/map-editor/map-editor.user.js
// @description  Map editor tools: undo / redo and a history of your strokes (kept until you submit the map), drag to paint.
// @match        https://www.tinyattack.com/map/*
// @match        https://tinyattack.com/map/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Map Editor+ (was: Map Editor Undo). How it works (editor = the inline script of /map/edit.html):
 * - The editor keeps private arrays `map` (terrain {x, y, tileId, skinId?}) and `coordinate`
 *   (player layer {x, y, unitId, unitPlayer, tilePlayer}). Its globals getMapJson() /
 *   getCoordinateJson() return JSON.stringify(array): swapping JSON.stringify for the length of
 *   that call hands us the live array. Its tables (tile, unit, color) are JSON literals in the
 *   page's inline script: read from the script text.
 * - History: a shadow copy of both layers; after every stroke (a click, or mouse down → up when
 *   dragging) the live arrays are diffed against it and the changed tiles become one step,
 *   with a label (picture, tiles painted × name, look or colour, the tile you started on).
 *   Undo / redo write values back into the same arrays and let the editor redraw.
 * - Drag to paint (opt-out): every tile the mouse passes gets the brush.
 * - Fast drawing (opt-out): the editor's brush rules applied by the script (one tile index
 *   per dab), the editor's full redraw muted, only the changed area repainted with the
 *   editor's own drawing steps (pixel-identical).
 * - The bar sits in the editor's toolbar or floats (settings window).
 * - Stored per map in IndexedDB until the map is submitted. Nothing is sent to the server.
 * This file is stored in parts in the project: claude/map-editor/README.md.
 */
(function () {
  'use strict';
  if (window.__taMapEditor) return;
  window.__taMapEditor = true;

  const VERSION = '1.0.0';
  const MAX_STEPS = 1000;
  const LS = { keys: 'TA.mapEditor.keys', opts: 'TA.mapEditor.opts', submit: 'TA.mapEditor.submitted.' };
  const DEFAULT_KEYS = { undo: 'Ctrl+Z', redo: 'Ctrl+Y', redoAlt: 'Ctrl+Shift+Z', history: 'H' };
  const KEY_LABELS = { undo: 'Undo', redo: 'Redo', redoAlt: 'Redo (2nd key)', history: 'History' };
  const DEFAULT_OPTS = { drag: true, fast: true, dock: 'toolbar', floatPos: null, histOpen: false, histPos: null, histSize: null };
  const LAYERS = [{ id: 'map', get: 'getMapJson' }, { id: 'coord', get: 'getCoordinateJson' }];
  const BRUSH_TILES = [1, 7, 19, 37];
  // editor geometry: tiles 64×68, 16 px overlap, one tile of margin around the map
  const TW = 64, TH = 68, RowH = 52, OFF = 1;
  const CDN = 'https://cdn.tinyattack.com/img/';
  const VOID_SRC = CDN + 'general/void.png?t=0';
  const JSONstringify = JSON.stringify; // the real one, before anything swaps it

  const params = new URLSearchParams(location.search);
  const mapKey = params.get('mapId') ? 'map:' + params.get('mapId') : 'new:' + location.pathname;
  const key = (x, y) => x + ',' + y;

  // ---------------------------------------------------------------------------
  // The editor's tables (tile, unit, color), read from its inline script
  // ---------------------------------------------------------------------------
  const data = { tile: [], unit: [], color: [], skin: new Map(), firstOf: new Map(), defOf: new Map(), unitSkin: new Map(), unitId: new Map() };

  function closeBracket(s, i) {
    let d = 0, q = false;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (q) { if (ch === '\\') j++; else if (ch === '"') q = false; continue; }
      if (ch === '"') q = true;
      else if (ch === '[') d++;
      else if (ch === ']' && --d === 0) return j;
    }
    return -1;
  }
  function readTables() {
    for (const sc of document.scripts) {
      const t = sc.textContent || '';
      if (t.indexOf('canvas.onclick') < 0) continue;
      for (const name of ['tile', 'unit', 'color']) {
        const m = new RegExp('[\\s,]' + name + '\\s*=\\s*\\[').exec(t);
        if (!m) continue;
        const a = t.indexOf('[', m.index), b = closeBracket(t, a);
        try { data[name] = JSON.parse(t.slice(a, b + 1)); } catch (e) { console.warn('[TA-editor] could not read', name, e); }
      }
    }
    data.tile.forEach((t, i) => {
      if (!data.skin.has(t.skinId)) data.skin.set(t.skinId, t);
      if (!data.firstOf.has(t.tileId)) data.firstOf.set(t.tileId, t);
      if (t.isDefault && !data.defOf.has(t.tileId)) data.defOf.set(t.tileId, t);
      t._i = i;
    });
    data.unit.forEach((u) => { if (!data.unitSkin.has(u.skinId)) data.unitSkin.set(u.skinId, u); if (!data.unitId.has(u.unitId)) data.unitId.set(u.unitId, u); });
    return data.tile.length > 0;
  }
  // like the editor: getTileBySkinId(skinId) || getTileByTileId(tileId)
  const tileOf = (m) => (m.skinId != null && data.skin.get(m.skinId)) || data.firstOf.get(m.tileId) || null;
  const generalName = (t) => (data.defOf.get(t.tileId) || data.firstOf.get(t.tileId) || t).title;
  function variantNo(t) { // position of a skin in its tile type's card, 1 = first
    let n = 0;
    for (const u of data.tile) { if (u.tileId === t.tileId) { n++; if (u === t) return n; } }
    return 1;
  }
  const colorName = (n) => (data.color[n - 1] && data.color[n - 1].name) || 'player';
  const colorSpec = (n) => n ? `${colorName(n)} (player ${n})` : 'neutral';
  const colorHex = (n) => (n && data.color[n - 1] && data.color[n - 1].hex && data.color[n - 1].hex.normal) || null;

  // images: the same URLs the editor loaded (so they come from the browser's cache)
  const images = new Map();
  function img(src) {
    let im = images.get(src);
    if (!im) { im = new Image(); im.crossOrigin = 'Anonymous'; im.src = src; images.set(src, im); }
    return im;
  }
  const skinSrc = (skinId, n) => CDN + 'skin/' + skinId + '/' + (n || 0) + '.png?t=0';
  function preloadImages() {
    img(VOID_SRC);
    for (const t of data.tile) { img(skinSrc(t.skinId, 0)); if (t.isPlayer) data.color.forEach((c, i) => img(skinSrc(t.skinId, i + 1))); }
    for (const u of data.unit) for (let n = 0; n <= data.color.length; n++) img(skinSrc(u.skinId, n));
  }

  // ---------------------------------------------------------------------------
  // Live arrays of the editor
  // ---------------------------------------------------------------------------
  function live(layer) {
    const fn = window[layer.get];
    if (typeof fn !== 'function') return null;
    let got = null;
    JSON.stringify = function (v) { got = v; return '[]'; };
    try { fn(); } catch (e) { /* ignore */ } finally { JSON.stringify = JSONstringify; }
    return Array.isArray(got) ? got : null;
  }
  const liveMap = () => live(LAYERS[0]) || [];
  const liveCoord = () => live(LAYERS[1]) || [];

  const copy = (e) => Object.assign({}, e);
  function same(a, b) {
    let n = 0;
    for (const k in a) { if (a[k] !== b[k]) return false; n++; }
    for (const k in b) n--; // eslint-disable-line no-unused-vars
    return n === 0;
  }
  const isEntry = (e) => e && typeof e === 'object';

  // Key of an entry: "x,y"; a second entry on the same tile (old maps) "x,y#2".
  function indexOf(arr) {
    const m = new Map();
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (!isEntry(e)) continue;
      const base = key(e.x, e.y);
      let k = base, n = 1;
      while (m.has(k)) k = base + '#' + (++n);
      m.set(k, i);
    }
    return m;
  }

  // ---------------------------------------------------------------------------
  // Shadow copy + diff + apply
  // ---------------------------------------------------------------------------
  const shadow = { map: new Map(), coord: new Map() }; // key -> { v: copy, i: index, g: generation }
  let gen = 0;

  function rebuildShadow() {
    for (const L of LAYERS) {
      const sh = shadow[L.id];
      sh.clear();
      const arr = live(L);
      if (!arr) continue;
      const idx = indexOf(arr), g = ++gen;
      for (const [k, i] of idx) sh.set(k, { v: copy(arr[i]), i, g });
    }
  }

  function diffLayer(L) {
    const arr = live(L);
    if (!arr) return [];
    const sh = shadow[L.id], g = ++gen, fresh = new Set(), ch = [];
    let matched = 0;
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (!isEntry(e)) continue;
      const base = key(e.x, e.y);
      let k = base, n = 1;
      for (;;) { // occurrence number (duplicates)
        const s = sh.get(k);
        if (s ? s.g === g : fresh.has(k)) { k = base + '#' + (++n); continue; }
        break;
      }
      const s = sh.get(k);
      if (!s) { fresh.add(k); ch.push({ k, b: null, bi: -1, a: copy(e), ai: i }); continue; }
      matched++;
      if (!same(s.v, e)) ch.push({ k, b: s.v, bi: s.i, a: copy(e), ai: i });
      s.i = i; s.g = g;
    }
    if (matched < sh.size) for (const [k, s] of sh) if (s.g !== g) ch.push({ k, b: s.v, bi: s.i, a: null, ai: -1 });
    for (const c of ch) {
      if (c.a) sh.set(c.k, { v: c.a, i: c.ai, g });
      else sh.delete(c.k);
    }
    return ch;
  }

  // Write one side ('b' = before, 'a' = after) of a step into the live arrays,
  // in place (the editor keeps its array references), array order restored exactly.
  function applyStep(step, side) {
    for (const L of LAYERS) {
      const list = step.ch[L.id];
      if (!list || !list.length) continue;
      const arr = live(L);
      if (!arr) continue;
      const idx = indexOf(arr), rm = new Set(), ins = [];
      for (const c of list) {
        const tgt = c[side], ti = side === 'b' ? c.bi : c.ai, cur = idx.get(c.k);
        if (!tgt) { if (cur !== undefined) rm.add(cur); }
        else if (cur !== undefined) arr[cur] = copy(tgt);
        else ins.push([ti < 0 ? Infinity : ti, copy(tgt)]);
      }
      if (!rm.size && !ins.length) continue;
      ins.sort((a, b) => a[0] - b[0]);
      const out = [];
      let j = 0;
      const next = () => { while (j < arr.length && rm.has(j)) j++; return j < arr.length ? arr[j++] : undefined; };
      let pending = next();
      for (const [at, v] of ins) {
        while (out.length < at && pending !== undefined) { out.push(pending); pending = next(); }
        out.push(v);
      }
      while (pending !== undefined) { out.push(pending); pending = next(); }
      arr.length = 0;
      for (let i = 0; i < out.length; i++) arr.push(out[i]);
    }
  }

  function redrawEditor() {
    const sel = window.selectColor; // global of the editor; its onchange only redraws
    if (sel && typeof sel.onchange === 'function') { sel.onchange.call(sel); return; }
    const m = live(LAYERS[0]);
    if (m && typeof window.setMapJson === 'function') window.setMapJson(JSONstringify(m));
  }

  function fingerprint() {
    const s = LAYERS.map((L) => { const a = live(L); return a ? JSONstringify(a) : ''; }).join('|');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  // ---------------------------------------------------------------------------
  // Editor geometry (copied from its mapBounds / canvas.onclick / getPosition)
  // ---------------------------------------------------------------------------
  const editorEl = () => document.getElementById('editor');
  const editorCanvas = () => document.querySelector('#editor canvas');
  const toolbarEl = () => { const e = editorEl(); return e && [...e.children].find((c) => c.classList.contains('bg-light')); };

  function boundsOf(map) {
    const b = { top: null, right: null, bottom: null, left: null };
    for (let i = 0; i < map.length; i++) {
      const m = map[i];
      if (b.top === null || m.y < b.top.y) b.top = m;
      if (b.right === null || (m.x + 0.5 * (Math.abs(m.y) % 2)) > (b.right.x + 0.5 * (Math.abs(b.right.y) % 2))) b.right = m;
      if (b.bottom === null || m.y > b.bottom.y) b.bottom = m;
      if (b.left === null || (m.x - 0.5 * ((Math.abs(m.y) + 1) % 2)) < (b.left.x - 0.5 * ((Math.abs(b.left.y) + 1) % 2))) b.left = m;
    }
    return b.top ? b : null;
  }
  // tile under a point of the canvas (offsetX / offsetY), exactly like canvas.onclick
  function tileAt(ox, oy, b) {
    const y = Math.floor(oy / (TH - 16)) - OFF + b.top.y;
    const x = Math.floor((ox - (Math.abs(y) % 2) * TW / 2 + (Math.abs(b.left.y) % 2) * TW / 2) / TW) - (1 - b.left.x);
    return { x, y };
  }
  // top-left corner of a tile's 64×68 box on the canvas
  function posOf(x, y, b) {
    let px = x * TW + (Math.abs(y) % 2) * TW / 2 - b.left.x * TW;
    if (Math.abs(b.left.y) % 2) px -= TW / 2;
    return { x: px + TW * OFF, y: (y - b.top.y) * RowH + RowH * OFF };
  }
  const HEX = [[32, 0], [64, 16], [64, 52], [32, 68], [0, 52], [0, 16]];
  const hexPts = (p) => HEX.map(([dx, dy]) => [p.x + dx, p.y + dy]);
  const neighbours = (x, y) => { const m = Math.abs(y) % 2; return [[0 + m, -1], [1, 0], [0 + m, 1], [-1 + m, 1], [-1, 0], [-1 + m, -1]].map(([dx, dy]) => ({ x: x + dx, y: y + dy })); };
  // the editor's brush matrix (1 / 7 / 19 / 37 tiles)
  function brushCells(x, y, brushIdx) {
    const mod = Math.abs(y) % 2;
    let m = [[0, 0]];
    if (brushIdx > 0) m = m.concat([[0 + mod, -1], [1, 0], [0 + mod, 1], [-1 + mod, 1], [-1, 0], [-1 + mod, -1]]);
    if (brushIdx > 1) m = m.concat([[1, -2], [1 + mod, -1], [0, -2], [2, 0], [1 + mod, 1], [1, 2], [0, 2], [-1, 2], [-2 + mod, 1], [-2, 0], [-2 + mod, -1], [-1, -2]]);
    if (brushIdx > 2) m = m.concat([[1 + mod, -3], [2, -2], [0 + mod, -3], [2 + mod, -1], [-1 + mod, -3], [3, 0], [2 + mod, 1], [2, 2], [1 + mod, 3], [0 + mod, 3], [-1 + mod, 3], [-2 + mod, 3], [-2, 2], [-3 + mod, 1], [-3, 0], [-3 + mod, -1], [-2, -2], [-2 + mod, -3]]);
    return m.map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
  }
  const brushIdxNow = () => { const s = window.selectBrush; const v = s ? parseInt(s.value, 10) : 0; return v >= 0 && v <= 3 ? v : 0; };

  // ---------------------------------------------------------------------------
  // Step labels: what was painted, with which brush, where you started
  // ---------------------------------------------------------------------------
  // The tool the editor has selected: its toolbar marks it with .bg-danger.
  function toolNow() {
    const tb = toolbarEl();
    const sel = tb && tb.querySelector('.bg-danger');
    if (!sel) return { kind: 'erase' };
    const head = ((sel.closest('.card') || sel).querySelector('h2') || {}).textContent || '';
    const im = sel.querySelector('img');
    const src = im ? im.src : '';
    const m = /\/img\/skin\/(\d+)\/(\d+)\.png/.exec(src);
    if (!m || /^eraser$/i.test(head.trim())) return { kind: 'erase' };
    const skinId = +m[1], n = +m[2];
    if (/ units$/i.test(head.trim())) { const u = data.unitSkin.get(skinId); return u ? { kind: 'unit', unit: u, player: n, src } : { kind: 'other' }; }
    const t = data.skin.get(skinId);
    return t ? { kind: 'tile', tile: t, player: n, src } : { kind: 'other' };
  }

  // lab: { kind, img, name, spec, brush, x, y }; shown as  picture | brush × name   x, y
  //                                                                 | spec
  function makeLabel(tool, shift, at) {
    const brush = BRUSH_TILES[brushIdxNow()];
    const base = { brush, x: at ? at.x : null, y: at ? at.y : null };
    if (shift || tool.kind === 'erase') return Object.assign(base, { kind: 'erase', img: VOID_SRC, name: 'Eraser', spec: shift ? 'Shift + click' : 'erased' });
    if (tool.kind === 'unit') return Object.assign(base, { kind: 'unit', img: tool.src, name: tool.unit.title, spec: colorSpec(tool.player), color: colorHex(tool.player) });
    if (tool.kind === 'tile') {
      const t = tool.tile, general = generalName(t);
      let spec;
      if (t.isPlayer) spec = colorSpec(tool.player);
      else if (t.isDefault) spec = 'default';
      else spec = t.title === general ? 'variant ' + variantNo(t) : t.title;
      return Object.assign(base, { kind: 'tile', img: tool.src, name: general, spec, color: t.isPlayer ? colorHex(tool.player) : null });
    }
    return Object.assign(base, { kind: 'other', img: VOID_SRC, name: 'Change', spec: '' });
  }
  const labelLine = (s) => {
    const l = s.lab || {};
    if (l.kind === 'clear') return 'Clear Map';
    if (l.kind === 'other' || !l.kind) return s.n + ' tile' + (s.n === 1 ? '' : 's') + ' changed';
    return s.n + ' × ' + l.name; // tiles this step changed
  };
  const describe = (s) => labelLine(s) + (s.lab && s.lab.spec && s.lab.kind !== 'clear' ? ' · ' + s.lab.spec : '');

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------
  let ready = false, busy = false;
  let hist = [], pos = 0, first = 0; // hist[i] is stored as step number first + i
  let baseFp = null, pendingRestore = null;
  const stats = { lastDiffMs: 0, lastApplyMs: 0, lastDrawMs: 0, lastDabMs: 0, fullRedraws: 0, partialDraws: 0 };

  function tilesOf(ch) {
    const keys = new Set();
    for (const L of LAYERS) for (const c of ch[L.id] || []) keys.add(c.k.split('#')[0]);
    return keys;
  }

  // Diff against the shadow; a change becomes one step. Returns the step (or null).
  function record(lab) {
    if (!ready || busy) return null;
    const t0 = performance.now();
    const ch = {};
    for (const L of LAYERS) ch[L.id] = diffLayer(L);
    stats.lastDiffMs = performance.now() - t0;
    const keys = tilesOf(ch);
    if (!keys.size) return null;
    if (pendingRestore) discardSaved(true); // painting instead of choosing = start fresh
    const step = { t: Date.now(), n: keys.size, lab: lab || { kind: 'other' }, ch };
    const dropFrom = first + pos, dropTo = first + hist.length; // the redo branch
    hist.length = pos;
    hist.push(step);
    pos++;
    let dropOld = -1;
    if (hist.length > MAX_STEPS) { hist.shift(); pos--; dropOld = first; first++; }
    store.push(step, first + hist.length - 1, dropFrom, dropTo, dropOld);
    ui.update();
    return step;
  }

  // Undo (dir -1) or redo (dir +1) `count` steps at once; one redraw at the end.
  function move(dir, count) {
    count = count || 1;
    if (!ready || busy) return false;
    record(null); // anything not recorded yet (e.g. console setMapJson) becomes its own step
    const avail = dir < 0 ? pos : hist.length - pos;
    if (!avail) { ui.flash(dir < 0 ? 'Nothing to undo' : 'Nothing to redo'); return false; }
    ui.clearPick();
    count = Math.min(count, avail);
    busy = true;
    const touched = new Set();
    let last = null;
    try {
      const t = performance.now();
      for (let i = 0; i < count; i++) {
        const step = dir < 0 ? hist[pos - 1] : hist[pos];
        applyStep(step, dir < 0 ? 'b' : 'a');
        for (const k of tilesOf(step.ch)) touched.add(k);
        pos += dir;
        last = step;
      }
      stats.lastApplyMs = performance.now() - t;
      draw.refresh(touched);
      rebuildShadow(); // also absorbs the grass tile the editor adds to an empty map
      store.meta();
    } finally { busy = false; }
    ui.flash(count > 1 ? (dir < 0 ? `Went back ${count} steps` : `Redid ${count} steps`) : (dir < 0 ? 'Undone: ' : 'Redone: ') + labelLine(last));
    ui.update();
    return true;
  }
  const undo = (n) => move(-1, n), redo = (n) => move(1, n);

  // make the map look like it did after step `idx` (-1 = as loaded)
  function goTo(idx) {
    if (idx < pos - 1) return undo(pos - 1 - idx);
    if (idx > pos - 1) return redo(idx - pos + 1);
    return false;
  }

  // ---------------------------------------------------------------------------
  // Storage (IndexedDB, one record per map + one per step)
  // ---------------------------------------------------------------------------
  const store = (() => {
    let dbp = null, chain = Promise.resolve();
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('ta-map-editor', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('steps'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const run = (mode, fn) => open().then((db) => new Promise((res, rej) => {
      const tx = db.transaction(['meta', 'steps'], mode);
      let out;
      fn(tx.objectStore('meta'), tx.objectStore('steps'), (v) => { out = v; });
      tx.oncomplete = () => res(out);
      tx.onerror = tx.onabort = () => rej(tx.error);
    }));
    const queue = (f) => (chain = chain.then(f).catch((e) => console.warn('[TA-editor] storage:', e)));
    const sk = (n) => mapKey + '|' + n;
    const range = () => IDBKeyRange.bound(mapKey + '|', mapKey + '|￿');
    const metaVal = () => ({ v: 2, baseFp, first, len: hist.length, pos, time: Date.now() });
    return {
      push(step, n, dropFrom, dropTo, dropOld) {
        const meta = metaVal();
        queue(() => run('readwrite', (M, S) => {
          for (let k = dropFrom; k < dropTo; k++) S.delete(sk(k));
          if (dropOld >= 0) S.delete(sk(dropOld));
          S.put(step, sk(n));
          M.put(meta, mapKey);
        }));
      },
      meta() { const meta = metaVal(); queue(() => run('readwrite', (M) => M.put(meta, mapKey))); },
      load() {
        return queue(() => run('readonly', (M, S, done) => {
          const r = M.get(mapKey);
          r.onsuccess = () => {
            const meta = r.result;
            if (!meta) return done(null);
            const vals = S.getAll(range()), keys = S.getAllKeys(range());
            keys.onsuccess = () => {
              const byKey = new Map();
              keys.result.forEach((k, i) => byKey.set(k, vals.result[i]));
              const steps = [];
              for (let k = meta.first; k < meta.first + meta.len; k++) steps.push(byKey.get(sk(k)));
              done({ meta, steps });
            };
          };
        }));
      },
      clear() { return queue(() => run('readwrite', (M, S) => { M.delete(mapKey); S.delete(range()); })); },
      flush: () => chain,
    };
  })();

  function discardSaved(quiet) {
    pendingRestore = null;
    store.clear();
    ui.banner(null);
    if (!quiet) ui.flash('Old edits discarded');
  }

  function restoreSaved() {
    const saved = pendingRestore;
    if (!saved) return;
    pendingRestore = null;
    ui.banner(null);
    busy = true;
    try {
      hist = saved.steps; first = saved.meta.first; pos = 0;
      for (let i = 0; i < saved.meta.pos; i++) { applyStep(hist[i], 'a'); pos++; }
      redrawEditor(); // many tiles may have changed: one real redraw
      stats.fullRedraws++;
      rebuildShadow();
      store.meta();
    } finally { busy = false; }
    ui.update();
    ui.flash('Restored ' + pos + ' step' + (pos === 1 ? '' : 's'));
  }

  // ---------------------------------------------------------------------------
  // Settings + hotkeys
  // ---------------------------------------------------------------------------
  function loadLS(k, def) {
    try { return Object.assign({}, def, JSON.parse(localStorage.getItem(k) || '{}')); } catch (e) { return Object.assign({}, def); }
  }
  function saveLS(k, v) { try { localStorage.setItem(k, JSONstringify(v)); } catch (e) { /* ignore */ } }
  let keys = loadLS(LS.keys, DEFAULT_KEYS);
  const opts = loadLS(LS.opts, DEFAULT_OPTS);
  const setOpt = (k, v) => { opts[k] = v; saveLS(LS.opts, opts); if (k === 'dock') ui.relayout(); ui.update(); };

  const MODS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'];
  function comboOf(e) {
    if (MODS.includes(e.key)) return null;
    const p = [];
    if (e.ctrlKey || e.metaKey) p.push('Ctrl'); // Cmd on a Mac counts as Ctrl
    if (e.altKey) p.push('Alt');
    if (e.shiftKey) p.push('Shift');
    p.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
    return p.join('+');
  }
  const editable = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

  let recording = null; // which action waits for a new key
  window.addEventListener('keydown', (e) => {
    if (!ready) return;
    if (recording) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { recording = null; ui.update(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { keys[recording] = ''; recording = null; saveLS(LS.keys, keys); ui.update(); return; }
      const c = comboOf(e);
      if (!c) return;
      for (const a in keys) if (keys[a] === c) keys[a] = ''; // one action per key
      keys[recording] = c; recording = null; saveLS(LS.keys, keys); ui.update();
      return;
    }
    if (editable(document.activeElement) && document.activeElement.type !== 'checkbox') return; // native undo in the form fields
    if (e.key === 'Escape' && ui.escape()) { e.preventDefault(); return; }
    const c = comboOf(e);
    if (!c) return;
    if (c === keys.undo) { e.preventDefault(); e.stopPropagation(); undo(); }
    else if (c === keys.redo || c === keys.redoAlt) { e.preventDefault(); e.stopPropagation(); redo(); }
    else if (c === keys.history) { e.preventDefault(); e.stopPropagation(); ui.toggleHistory(); }
  }, true);

  // ---------------------------------------------------------------------------
  // Drawing: mute the editor's full redraw, repaint only the changed hexes
  // ---------------------------------------------------------------------------
  // The editor redraws the whole canvas (all tiles + 6 void images per tile) and rebuilds
  // its toolbar after every click, tool pick and colour change. While muted, its canvas
  // calls do nothing (the toolbar still rebuilds); the script then repaints the changed
  // hexes and their neighbours. If the map's size or edges changed, the editor redraws.
  const draw = (() => {
    const P = HTMLCanvasElement.prototype, CP = CanvasRenderingContext2D.prototype;
    const WD = Object.getOwnPropertyDescriptor(P, 'width'), HD = Object.getOwnPropertyDescriptor(P, 'height');
    let muted = 0, sizeChanged = false, patched = null, ctx = null, lastSig = null;

    function patch() {
      const cv = editorCanvas();
      if (!cv || patched === cv) return cv;
      ctx = cv.getContext('2d');
      ctx.drawImage = function () { if (!muted) return CP.drawImage.apply(this, arguments); };
      ctx.clearRect = function () { if (!muted) return CP.clearRect.apply(this, arguments); };
      for (const [k, D] of [['width', WD], ['height', HD]]) {
        Object.defineProperty(cv, k, {
          configurable: true,
          get() { return D.get.call(this); },
          set(v) {
            if (muted) { if (Number(v) === D.get.call(this)) return; sizeChanged = true; } // same size: keep the picture
            D.set.call(this, v);
          },
        });
      }
      patched = cv;
      return cv;
    }
    // canvas size and tile offsets the editor would use for these bounds
    function sigOf(b) {
      const w = (b.right.x - b.left.x) + (Math.abs(b.left.y) + 1) % 2, h = b.bottom.y - b.top.y + 1;
      const cw = TW * w + Math.abs(b.left.y % 2) * TW / 2 + Math.abs(b.right.y % 2) * TW / 2 + TW * OFF * 2;
      const chh = (TH - 16) * h + 16 + (TH - 16) * OFF * 2;
      return [b.left.x, Math.abs(b.left.y) % 2, b.top.y, cw, chh].join('|');
    }
    function resync() { const b = boundsOf(liveMap()); lastSig = b ? sigOf(b) : null; }
    function begin() { patch(); if (!muted) sizeChanged = false; muted++; }
    function end() { if (muted) muted--; }
    function mute(fn) { begin(); try { return fn(); } finally { end(); } }

    // Repaint the area around these tiles (keys "x,y"): the editor's own drawing steps
    // (voids for every tile's neighbours, then tiles in map order, each with its unit),
    // limited to the rectangle around the tiles and their neighbours. A whole-pixel
    // rectangle clip is exact, so the result equals the editor's full redraw there.
    function paint(keySet, b) {
      const cv = patch();
      if (!cv) return false;
      const map = liveMap(), coord = liveCoord();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const grow = (x, y) => { const q = posOf(x, y, b); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + TW); y1 = Math.max(y1, q.y + TH); };
      for (const k of keySet) {
        const [x, y] = k.split(',').map(Number);
        grow(x, y);
        for (const n of neighbours(x, y)) grow(n.x, n.y);
      }
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
      x1 = Math.min(cv.width, Math.ceil(x1)); y1 = Math.min(cv.height, Math.ceil(y1));
      if (x1 <= x0 || y1 <= y0) return true;
      const hit = (q) => q.x < x1 && q.x + TW > x0 && q.y < y1 && q.y + TH > y0;
      const C = new Map();
      for (const c of coord) { const k = key(c.x, c.y); if (!C.has(k)) C.set(k, c); } // the editor reads the first
      const voidIm = img(VOID_SRC), voids = [], tiles = [];
      // rows that can reach the rectangle (a tile is 68 px tall, rows are 52 px apart)
      const rowLo = Math.floor((y0 - TH) / RowH) - OFF + b.top.y - 1, rowHi = Math.ceil(y1 / RowH) - OFF + b.top.y + 1;
      for (const m of map) {
        if (m.y < rowLo - 1 || m.y > rowHi + 1) continue;
        for (const n of neighbours(m.x, m.y)) { const q = posOf(n.x, n.y, b); if (hit(q)) voids.push(q); }
        const q = posOf(m.x, m.y, b);
        if (!hit(q)) continue;
        const t = tileOf(m), c = C.get(key(m.x, m.y));
        if (!t) return false;
        const ims = [img(skinSrc(t.skinId, c && c.tilePlayer !== null && t.isPlayer ? c.tilePlayer : 0))];
        if (c && c.unitPlayer !== null) { const u = data.unitId.get(c.unitId); if (!u) return false; ims.push(img(skinSrc(u.skinId, c.unitPlayer))); }
        tiles.push([q, ims]);
      }
      const all = [voidIm].concat(...tiles.map((t) => t[1]));
      if (all.some((im) => !im.complete || !im.naturalWidth)) return false; // not loaded yet: let the editor draw
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.clip();
      CP.clearRect.call(ctx, x0, y0, x1 - x0, y1 - y0);
      for (const q of voids) CP.drawImage.call(ctx, voidIm, q.x, q.y, TW, TH);
      for (const [q, ims] of tiles) for (const im of ims) CP.drawImage.call(ctx, im, q.x, q.y, TW, TH);
      ctx.restore();
      return true;
    }

    // after the data changed (tiles in keySet): partial repaint, or the editor's redraw
    function refresh(keySet) {
      const t = performance.now();
      const cv = patch(), map = liveMap(), b = map.length ? boundsOf(map) : null;
      const sig = b && sigOf(b);
      const fits = cv && b && sig === lastSig && cv.width === +sig.split('|')[3] && cv.height === +sig.split('|')[4];
      if (!opts.fast || !fits || keySet.size > 3000 || !paint(keySet, b)) {
        redrawEditor();
        stats.fullRedraws++;
        resync();
      } else stats.partialDraws++;
      stats.lastDrawMs = performance.now() - t;
    }
    return { patch, mute, begin, end, refresh, resync, paint, get muted() { return muted > 0; }, get sizeChanged() { return sizeChanged; } };
  })();

  // ---------------------------------------------------------------------------
  // Painting: one dab = the editor's brush at a canvas point
  // ---------------------------------------------------------------------------
  // The editor's click handler, rule for rule (canvas.onclick in the editor), but with one
  // tile index per dab: the editor rebuilds its index over the whole map for every tile of
  // the brush. Removals are done at the end in one pass (same resulting order as its
  // splices). Tool = what the toolbar has selected: { tile, unit, player } as in the editor
  // (tileIdx / unitIdx / playerIdx).
  function toolState(tool) {
    if (tool.kind === 'erase') return { tile: null, unit: null, player: 0 };
    if (tool.kind === 'tile') return { tile: tool.tile, unit: null, player: tool.tile.isPlayer ? tool.player : 0 };
    if (tool.kind === 'unit') return { tile: null, unit: tool.unit, player: tool.player };
    return null; // unknown: let the editor's own handler do it
  }
  function brushApply(at, brushIdx, shift, st) {
    const map = liveMap(), coord = liveCoord();
    const index = (arr) => { const m = new Map(); arr.forEach((e, i) => { if (!isEntry(e)) return; const k = key(e.x, e.y); const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); }); return m; };
    const MI = index(map), CI = index(coord), gone = { map: new Set(), coord: new Set() };
    // like getMapIndexByXY / getCoordinateIndexByXY: the first entry still there
    const find = (I, del, k) => { const l = I.get(k); if (!l) return null; for (const i of l) if (!del.has(i)) return i; return null; };
    const add = (arr, I, k, v) => { arr.push(v); const i = arr.length - 1; const l = I.get(k); if (l) l.push(i); else I.set(k, [i]); return i; };
    const { tile, unit, player } = st;
    for (const cell of brushCells(at.x, at.y, brushIdx)) {
      const k = key(cell.x, cell.y);
      let c = find(CI, gone.coord, k), m = find(MI, gone.map, k);
      if (shift || unit === null) {
        if (shift || tile === null) {
          if (c === null || coord[c].unitId === null) { if (m !== null) { gone.map.add(m); m = null; } }
        } else {
          const mapData = { x: cell.x, y: cell.y, tileId: tile.tileId };
          if (!tile.isDefault) mapData.skinId = tile.skinId;
          if (m === null) m = add(map, MI, k, mapData);
          else map[m] = mapData;
        }
      }
      if (shift || (tile === null && unit === null)) {
        if (c !== null) {
          if (coord[c].unitPlayer !== null) { coord[c].unitId = null; coord[c].unitPlayer = null; } else coord[c].tilePlayer = null;
          if (coord[c].tilePlayer === null) { gone.coord.add(c); c = null; }
        }
      } else if (tile !== null && tile.isPlayer && player !== 0) {
        if (c !== null) coord[c].tilePlayer = player;
        else c = add(coord, CI, k, { x: cell.x, y: cell.y, unitId: null, unitPlayer: null, tilePlayer: player });
      } else if (unit !== null) {
        if (c !== null) { coord[c].unitId = unit.unitId; coord[c].unitPlayer = player; }
        else c = add(coord, CI, k, { x: cell.x, y: cell.y, unitId: unit.unitId, unitPlayer: player, tilePlayer: null });
      } else if (c !== null) {
        if (coord[c].tilePlayer !== null) coord[c].tilePlayer = null;
        if (coord[c].unitPlayer === null) { gone.coord.add(c); c = null; }
      }
      // is the unit allowed on this tile?
      if (c !== null && m !== null && coord[c].unitId !== null && map[m].tileId !== null) {
        const u = data.unitId.get(coord[c].unitId);
        if (u && u.tileId.indexOf(map[m].tileId) === -1) {
          if (coord[c].tilePlayer !== null) { coord[c].unitId = null; coord[c].unitPlayer = null; } else { gone.coord.add(c); c = null; }
        }
      }
    }
    for (const [arr, del] of [[map, gone.map], [coord, gone.coord]]) {
      if (!del.size) continue;
      const keep = arr.filter((_, i) => !del.has(i));
      arr.length = 0;
      for (const e of keep) arr.push(e);
    }
  }

  function dab(ox, oy, shift, tool) {
    const cv = editorCanvas(), map = liveMap(), b = map.length ? boundsOf(map) : null;
    if (!cv || typeof cv.onclick !== 'function' || !b) return null;
    const at = tileAt(ox, oy, b), brushIdx = brushIdxNow();
    const ev = { offsetX: ox, offsetY: oy, shiftKey: !!shift, button: 0, preventDefault() {}, stopPropagation() {} };
    const t0 = performance.now();
    const st = opts.fast && tool ? toolState(tool) : null;
    if (!opts.fast) { cv.onclick(ev); draw.resync(); stats.fullRedraws++; }
    else {
      if (st) brushApply(at, brushIdx, shift, st);
      else draw.mute(() => cv.onclick(ev)); // unknown tool: the editor's handler, without its redraw
      draw.refresh(new Set(brushCells(at.x, at.y, brushIdx).map((c) => key(c.x, c.y))));
    }
    stats.lastDabMs = performance.now() - t0;
    return at;
  }
  // canvas point of a mouse event (like offsetX / offsetY, also outside the canvas)
  // On the canvas itself it's the event's own offsetX / offsetY (whole pixels, what the
  // editor's handler gets); elsewhere (mouse moves while dragging) the same, worked out.
  function canvasPoint(e, cv) {
    if (e.target === cv && typeof e.offsetX === 'number') return { ox: e.offsetX, oy: e.offsetY };
    const r = cv.getBoundingClientRect();
    return { ox: Math.floor(e.clientX - r.left - cv.clientLeft), oy: Math.floor(e.clientY - r.top - cv.clientTop) };
  }
  const tileAtPoint = (ox, oy) => { const m = liveMap(); const b = m.length ? boundsOf(m) : null; return b ? tileAt(ox, oy, b) : null; };

  // ---- drag to paint (opt-out): mouse down → every tile the mouse passes → mouse up = one step
  const stroke = { on: false, shift: false, last: null, lab: null, tool: null, ox: 0, oy: 0, dabs: 0, swallowUntil: 0, pts: [] };

  function startStroke(e, cv) {
    const { ox, oy } = canvasPoint(e, cv), at = tileAtPoint(ox, oy), tool = toolNow();
    Object.assign(stroke, { on: true, shift: e.shiftKey, tool, lab: makeLabel(tool, e.shiftKey, at), last: at && key(at.x, at.y), ox, oy, dabs: 0, pts: [[ox, oy]] });
    ui.clearPick(); // painting ends a preview (the history window stays open)
    dab(ox, oy, stroke.shift, stroke.tool);
    stroke.dabs++;
  }
  function strokeTo(e) {
    const cv = editorCanvas();
    if (!cv) return;
    const { ox, oy } = canvasPoint(e, cv);
    const dx = ox - stroke.ox, dy = oy - stroke.oy, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 12));
    let b = boundsOf(liveMap());
    for (let i = 1; i <= n && b; i++) {
      const px = stroke.ox + dx * i / n, py = stroke.oy + dy * i / n;
      if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) continue; // only on the canvas
      const t = tileAt(px, py, b), k = key(t.x, t.y);
      if (k === stroke.last) continue;
      stroke.last = k;
      stroke.pts.push([px, py]);
      dab(px, py, stroke.shift, stroke.tool);
      stroke.dabs++;
      b = boundsOf(liveMap()); // the map can grow while painting at its edge
    }
    stroke.ox = ox; stroke.oy = oy;
  }
  function endStroke() {
    if (!stroke.on) return;
    stroke.on = false;
    stroke.swallowUntil = performance.now() + 500; // the click that follows mouse up was painted already
    const lab = stroke.lab;
    if (lab) lab.dabs = stroke.dabs;
    record(lab);
  }

  document.addEventListener('mousedown', (e) => {
    if (!ready || e.button !== 0 || !opts.drag) return;
    const cv = editorCanvas();
    if (!cv || e.target !== cv) return;
    e.preventDefault(); // no text selection while dragging
    startStroke(e, cv);
  }, true);
  window.addEventListener('mousemove', (e) => {
    if (!stroke.on) return;
    if (!(e.buttons & 1)) { endStroke(); return; }
    strokeTo(e);
  }, true);
  window.addEventListener('mouseup', (e) => { if (stroke.on && e.button === 0) endStroke(); }, true);
  window.addEventListener('blur', () => endStroke());

  // ---------------------------------------------------------------------------
  // Clicks, tool picks, colour changes, submit
  // ---------------------------------------------------------------------------
  // Capture phase: decide (the editor rebuilds its toolbar on every redraw, so the clicked
  // element may be detached by the time the click bubbles up). Bubble phase: record.
  let pendingLab = null, mutedClick = false;
  const inOurUi = (el) => el && el.closest && el.closest('.ta-me');
  document.addEventListener('click', (e) => {
    pendingLab = null; mutedClick = false;
    if (!ready || !e.target.closest || inOurUi(e.target)) return;
    const cv = editorCanvas();
    if (cv && e.target === cv) {
      if (opts.drag && performance.now() < stroke.swallowUntil) { // painted by the stroke already
        stroke.swallowUntil = 0;
        e.stopImmediatePropagation(); e.preventDefault();
        return;
      }
      const { ox, oy } = canvasPoint(e, cv), at = tileAtPoint(ox, oy), tool = toolNow(), lab = makeLabel(tool, e.shiftKey, at);
      if (opts.fast) { // paint it ourselves (same handler, partial repaint)
        e.stopImmediatePropagation();
        ui.clearPick();
        dab(ox, oy, e.shiftKey, tool);
        lab.dabs = 1;
        record(lab);
        return;
      }
      pendingLab = lab; // the editor paints and redraws itself
      return;
    }
    if (!e.target.closest('#editor')) return;
    const btn = e.target.closest('button');
    if (btn && /clear/i.test(btn.textContent)) { pendingLab = { kind: 'clear', img: VOID_SRC, name: 'Clear Map', spec: 'all tiles', brush: null, x: null, y: null }; return; }
    if (opts.fast) { draw.begin(); mutedClick = true; } // tool picks only rebuild the toolbar
  }, true);
  document.addEventListener('click', () => {
    if (mutedClick) { mutedClick = false; draw.end(); if (draw.sizeChanged) { redrawEditor(); draw.resync(); } }
    if (pendingLab) { const l = pendingLab; pendingLab = null; record(l); draw.resync(); }
  }, false);

  // colour: <select> change and the editor's number keys both redraw everything
  let mutedOther = 0;
  const muteOther = () => { if (opts.fast && ready) { draw.begin(); mutedOther++; } };
  const unmuteOther = () => { while (mutedOther) { mutedOther--; draw.end(); } };
  document.addEventListener('change', (e) => { if (e.target && e.target.tagName === 'SELECT' && e.target.closest('#editor') && !inOurUi(e.target)) muteOther(); }, true);
  document.addEventListener('change', unmuteOther, false);
  window.addEventListener('keydown', (e) => {
    if (!editable(document.activeElement) && e.keyCode >= 48 && e.keyCode <= 57 && !e.ctrlKey && !e.metaKey && !e.altKey) muteOther();
  }, true);
  window.addEventListener('keydown', unmuteOther, false);

  document.addEventListener('submit', (e) => {
    if (!ready || !e.target.querySelector || !e.target.querySelector('#editor')) return;
    record(null);
    try { localStorage.setItem(LS.submit + mapKey, String(Date.now())); } catch (er) { /* ignore */ }
  }, true);

  // ---------------------------------------------------------------------------
  // UI: a bar in the editor's toolbar, the history list, map preview, pulse
  // ---------------------------------------------------------------------------
  const ICON = {
    undo: '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    redo: '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>',
    hist: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    gear: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    grip: '<svg aria-hidden="true" width="12" height="18" viewBox="0 0 12 18" fill="currentColor"><circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/><circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" r="1.6"/></svg>',
    close: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const CSS = `
.ta-me{font-family:inherit;color:#071923}
.ta-me-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;margin:6px 0 2px;position:relative}
.ta-me-ib{width:34px;height:31px;padding:0;display:inline-grid;place-items:center;color:#071923}
.ta-me-ib:disabled{color:#adb5bd}
.ta-me-count{min-width:30px;font-weight:700;font-size:14px;font-variant-numeric:tabular-nums;text-align:center}
.ta-me-count small{font-weight:400;color:#596267;font-size:14px}
.ta-me .ta-me-blue{background:#35B9FF;border:1px solid #35B9FF;color:#071923;font-weight:700}
.ta-me .ta-me-blue:hover,.ta-me .ta-me-blue:focus{background:#2b94cc;border-color:#2b94cc;color:#071923}
.ta-me .ta-me-blue:disabled{background:#e9ecef;border-color:#e9ecef;color:#6c757d}
.ta-me-hb{display:inline-flex;align-items:center;gap:6px;height:31px}
.ta-me-sep{width:1px;height:24px;background:#ced4da;margin:0 4px}
.ta-me-bar .form-check{margin:0;min-height:0;font-size:14px;display:inline-flex;align-items:center;gap:6px}
.ta-me-bar .form-check-input{margin-top:0;cursor:pointer}
.ta-me-bar .form-check-label{cursor:pointer}
.ta-me-flash{position:absolute;left:50%;top:-34px;transform:translateX(-50%);font-size:13px;background:#071923;color:#fff;border-radius:6px;padding:4px 10px;white-space:nowrap;opacity:0;transition:opacity .2s;pointer-events:none;z-index:5}
.ta-me-flash.on{opacity:1}
.ta-me-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;margin:8px auto 4px;padding:8px 12px;background:#fff;border:1px solid #ced4da;border-radius:10px;max-width:560px;font-size:14px}
.ta-me-banner b{font-family:'Istok Web',sans-serif}
.ta-me-banner .ta-me-note{color:#596267;font-size:13px;width:100%;text-align:center}
.ta-me-pop{position:absolute;z-index:1050;background:#fff;border:1px solid #ced4da;border-radius:10px;box-shadow:0 8px 24px rgba(7,25,35,.16);font-size:14px;text-align:left}
.ta-me-hist{width:300px;position:fixed;display:flex;flex-direction:column;resize:both;overflow:hidden;min-width:250px;min-height:200px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);z-index:1045}
.ta-me-hist .ta-me-head{cursor:move;user-select:none;flex-shrink:0}
.ta-me-hist .ta-me-head .ta-me-grip{display:grid;cursor:move;width:16px;height:20px;margin-left:-8px}
.ta-me-hbody{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
.ta-me-hist.sized .ta-me-list{max-height:none;flex:1 1 auto}
.ta-me-head{display:flex;align-items:center;justify-content:space-between;padding:10px 8px 6px 14px}
.ta-me-label{font-family:'Istok Web',sans-serif;font-weight:700;font-size:13px;text-transform:uppercase;color:#777}
.ta-me-head .ta-me-n{font-size:13px;color:#596267;margin-left:8px}
.ta-me-x{border:0;background:transparent;width:30px;height:30px;border-radius:6px;display:grid;place-items:center;color:#596267;cursor:pointer}
.ta-me-x:hover{background:#f1f3f5}
.ta-me-list{max-height:min(380px,50vh);overflow-y:auto;padding:0 6px}
.ta-me-row{position:relative;border-radius:6px;margin:1px 0}
.ta-me-row:hover{background:#f1f3f5}
.ta-me-row.current{background:#e6f6ff;box-shadow:inset 3px 0 0 #35B9FF}
.ta-me-pick{display:flex;align-items:center;gap:10px;width:100%;border:0;background:transparent;padding:5px 8px;text-align:left;color:inherit;font:inherit;cursor:pointer;border-radius:6px}
.ta-me-pick:focus-visible,.ta-me-xy:focus-visible{outline:2px solid #1b5d80;outline-offset:-2px}
.ta-me-pick img{width:32px;height:34px;image-rendering:pixelated;flex-shrink:0}
.ta-me-txt{display:flex;flex-direction:column;min-width:0;padding-right:58px}
.ta-me-l1{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ta-me-l2{font-size:12px;color:#596267;display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden}
.ta-me-chip{width:9px;height:9px;border-radius:2px;flex-shrink:0;box-shadow:inset 0 0 0 1px rgba(0,0,0,.15)}
.ta-me-xy{position:absolute;right:6px;top:5px;border:0;background:transparent;color:#1b5d80;font-size:12px;font-weight:600;padding:1px 5px;border-radius:4px;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px}
.ta-me-xy:hover{background:#d4eefc}
.ta-me-row.gone .ta-me-pick{opacity:.4}
.ta-me-row.gone .ta-me-l1{text-decoration:line-through}
.ta-me-row.undone .ta-me-pick{opacity:.45}
.ta-me-foot{display:flex;gap:8px;padding:10px 12px 12px;align-items:center}
.ta-me-foot .btn{height:38px}
.ta-me-hint{font-size:13px;color:#596267;padding:8px 14px 12px}
.ta-me-set{width:360px;position:fixed;padding:0}
.ta-me-winhead{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 8px 16px;border-bottom:1px solid #dee2e6}
.ta-me-wintitle{font-family:'Istok Web',sans-serif;font-weight:700;font-size:16px}
.ta-me-winbody{padding:12px 16px 16px;max-height:calc(100vh - 120px);overflow-y:auto}
.ta-me-winbody .ta-me-label{display:block;margin:12px 0 4px}
.ta-me-winbody .ta-me-label:first-child{margin-top:0}
.ta-me-set .form-check{margin:6px 0}
.ta-me-set .ta-me-sub{font-size:12px;color:#596267;margin:-2px 0 8px 2.5em}
.ta-me-ver{font-size:12px;color:#596267;margin-top:12px}
.ta-me-wrap.ta-me-float{position:fixed;z-index:1040;display:flex;flex-direction:column-reverse;align-items:flex-start;gap:8px}
.ta-me-float .ta-me-bar{margin:0;background:#fff;border:1px solid #ced4da;border-radius:10px;padding:5px 8px 5px 2px;box-shadow:0 6px 18px rgba(7,25,35,.16);flex-wrap:nowrap}
.ta-me-float .ta-me-banner{margin:0;box-shadow:0 6px 18px rgba(7,25,35,.16)}
.ta-me-grip{display:none;width:22px;height:31px;border:0;background:transparent;color:#adb5bd;padding:0;place-items:center;cursor:grab;touch-action:none}
.ta-me-grip:hover{color:#596267}
.ta-me-grip:active{cursor:grabbing}
.ta-me-float .ta-me-grip{display:grid}
.ta-me-krow{display:flex;justify-content:space-between;align-items:center;margin:6px 0}
.ta-me-key{min-width:120px;height:30px;font-size:13px;font-weight:600}
.ta-me-key.rec{background:#35B9FF;border-color:#35B9FF}
.ta-me-ov{position:absolute;pointer-events:none;overflow:visible;z-index:2}
@keyframes ta-me-pulse{0%,100%{stroke-width:3;stroke-opacity:1}50%{stroke-width:10;stroke-opacity:.45}}
.ta-me-pulse{animation:ta-me-pulse .7s ease-in-out 5}`;

  const ui = (() => {
    let bar, bUndo, bRedo, bHist, count, flashEl, bannerEl, dragBox, histEl = null, setEl = null, ov = null, flashT = 0;
    let pulseT = 0;

    function build() {
      if (!document.getElementById('ta-me-css')) {
        const st = document.createElement('style');
        st.id = 'ta-me-css';
        st.textContent = CSS;
        document.head.appendChild(st);
      }
      bar = document.createElement('div');
      bar.className = 'ta-me ta-me-wrap';
      bar.innerHTML = `<div class="ta-me-bar">
  <span class="ta-me-flash" role="status"></span>
  <button type="button" class="ta-me-grip" aria-label="Move the bar" title="Drag to move the bar">${ICON.grip}</button>
  <button type="button" class="btn btn-light border btn-sm ta-me-ib" data-act="undo" aria-label="Undo">${ICON.undo}</button>
  <span class="ta-me-count">0</span>
  <button type="button" class="btn btn-light border btn-sm ta-me-ib" data-act="redo" aria-label="Redo">${ICON.redo}</button>
  <button type="button" class="btn btn-sm ta-me-blue ta-me-hb" data-act="history" aria-expanded="false">${ICON.hist}History</button>
  <span class="ta-me-sep" aria-hidden="true"></span>
  <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="ta-me-drag"><label class="form-check-label" for="ta-me-drag">Drag to paint</label></div>
  <button type="button" class="btn btn-light border btn-sm ta-me-ib" data-act="settings" aria-label="Settings and hotkeys" aria-expanded="false">${ICON.gear}</button>
</div><div class="ta-me-banner" hidden></div>`;
      bUndo = bar.querySelector('[data-act=undo]');
      bRedo = bar.querySelector('[data-act=redo]');
      bHist = bar.querySelector('[data-act=history]');
      count = bar.querySelector('.ta-me-count');
      flashEl = bar.querySelector('.ta-me-flash');
      bannerEl = bar.querySelector('.ta-me-banner');
      dragBox = bar.querySelector('#ta-me-drag');
      bar.addEventListener('click', onClick);
      dragBox.addEventListener('change', () => setOpt('drag', dragBox.checked));
      // keep our buttons from taking the keyboard focus away from the page
      bar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
      gripDrag(bar.querySelector('.ta-me-grip'));
      place();
      // the editor empties its toolbar on every redraw: put the bar back each time
      const tb = toolbarEl();
      if (tb) new MutationObserver(place).observe(tb, { childList: true });
      document.addEventListener('mousedown', outside, true);
      window.addEventListener('resize', () => { if (opts.dock === 'float') floatAt(); if (histEl) histAt(); if (setEl) placeWin(); });
      update();
    }
    // in the editor's toolbar, or floating (fixed, position remembered)
    function place() {
      if (!bar) return;
      if (opts.dock === 'float') {
        if (bar.parentElement !== document.body) document.body.appendChild(bar);
        if (!bar.classList.contains('ta-me-float')) { bar.classList.add('ta-me-float'); floatAt(); }
        return;
      }
      bar.classList.remove('ta-me-float');
      bar.style.left = bar.style.bottom = '';
      const tb = toolbarEl();
      if (tb && tb.firstChild !== bar) tb.insertBefore(bar, tb.firstChild);
    }
    function relayout() { place(); }
    // floating position: left / bottom of the bar in the window (the banner grows upwards)
    function floatAt(x, b) {
      const row = bar.querySelector('.ta-me-bar'), w = row.offsetWidth, h = row.offsetHeight;
      const p = opts.floatPos;
      if (x === undefined) { x = p ? p.x : innerWidth - w - 24; b = p ? p.b : 24; }
      x = Math.max(4, Math.min(x, document.documentElement.clientWidth - w - 4));
      b = Math.max(4, Math.min(b, innerHeight - h - 4));
      bar.style.left = x + 'px';
      bar.style.bottom = b + 'px';
      return { x, b };
    }
    function gripDrag(grip) {
      let start = null;
      grip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const r = bar.querySelector('.ta-me-bar').getBoundingClientRect();
        start = { px: e.clientX, py: e.clientY, x: r.left, b: innerHeight - r.bottom };
        grip.setPointerCapture(e.pointerId);
      });
      grip.addEventListener('pointermove', (e) => { if (start) floatAt(start.x + e.clientX - start.px, start.b - (e.clientY - start.py)); });
      const end = (e) => {
        if (!start) return;
        const at = floatAt(start.x + e.clientX - start.px, start.b - (e.clientY - start.py));
        start = null;
        setOpt('floatPos', at);
      };
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    }

    function onClick(e) {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'undo') undo();
      else if (act === 'redo') redo();
      else if (act === 'history') toggleHistory();
      else if (act === 'settings') toggleSettings();
      else if (act === 'restore') restoreSaved();
      else if (act === 'discard') discardSaved(false);
    }

    function update() {
      if (!bar) return;
      bUndo.disabled = !pos;
      bRedo.disabled = pos >= hist.length;
      const ku = keys.undo ? ` (${keys.undo})` : '', kr = keys.redo || keys.redoAlt ? ` (${keys.redo || keys.redoAlt})` : '';
      bUndo.title = pos ? `Undo: ${describe(hist[pos - 1])}${ku}` : `Undo${ku}`;
      bRedo.title = pos < hist.length ? `Redo: ${describe(hist[pos])}${kr}` : `Redo${kr}`;
      bHist.title = 'History' + (keys.history ? ` (${keys.history})` : '');
      count.innerHTML = pos < hist.length ? `${pos}<small>/${hist.length}</small>` : String(pos);
      count.title = `${pos} step${pos === 1 ? '' : 's'} to undo` + (pos < hist.length ? `, ${hist.length - pos} to redo` : '') + ' · kept until you submit the map';
      dragBox.checked = !!opts.drag;
      if (histEl) renderHistory();
      if (setEl) renderSettings();
    }

    function flash(text) {
      if (!flashEl) return;
      flashEl.textContent = text;
      flashEl.classList.add('on');
      clearTimeout(flashT);
      flashT = setTimeout(() => flashEl.classList.remove('on'), 2200);
    }

    function banner(info) {
      if (!bannerEl) return;
      if (!info) { bannerEl.hidden = true; bannerEl.innerHTML = ''; return; }
      bannerEl.innerHTML = `<span><b>Unsaved edits found</b> · ${info.steps} step${info.steps === 1 ? '' : 's'}, not submitted yet</span>
<button type="button" class="btn btn-sm ta-me-blue" data-act="restore">Restore</button>
<button type="button" class="btn btn-sm btn-light border" data-act="discard">Discard</button>` + (info.note ? `<span class="ta-me-note">${esc(info.note)}</span>` : '');
      bannerEl.hidden = false;
    }

    // ---- popovers (history, settings): placed above the button if there is room
    // the history list: above its button if there is room (growing upwards), else below
    function placePop(el, anchor) {
      const r = anchor.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth;
      const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, document.documentElement.clientWidth - w - 8));
      el.style.left = left + 'px';
      if (r.top > Math.min(h, 420) + 16) { el.style.top = 'auto'; el.style.bottom = (innerHeight - r.top + 8) + 'px'; }
      else { el.style.bottom = 'auto'; el.style.top = Math.min(r.bottom + 8, Math.max(8, innerHeight - h - 8)) + 'px'; }
    }
    function outside(e) {
      if (e.target.closest && (e.target.closest('.ta-me-pop') || e.target.closest('[data-act=history]') || e.target.closest('[data-act=settings]'))) return;
      if (setEl) closeSettings(); // the history is a window: it stays
    }

    // ---- history list
    // A window of its own: stays open while you paint, moved by its title bar, resized by its
    // corner; position, size and open / closed are remembered.
    function toggleHistory() { if (histEl) closeHistory(); else openHistory(); }
    function openHistory() {
      closeSettings();
      record(null);
      histEl = document.createElement('section');
      histEl.className = 'ta-me ta-me-pop ta-me-hist';
      histEl.setAttribute('role', 'dialog');
      histEl.setAttribute('aria-label', 'History');
      histEl.innerHTML = `<div class="ta-me-head"><span style="display:flex;align-items:center;gap:6px"><span class="ta-me-grip" aria-hidden="true">${ICON.grip}</span><span class="ta-me-label">History</span><span class="ta-me-n"></span></span><button type="button" class="ta-me-x" data-act="close" aria-label="Close history">${ICON.close}</button></div><div class="ta-me-hbody"></div>`;
      histEl.addEventListener('click', onHistClick);
      winDrag(histEl, histEl.querySelector('.ta-me-head'));
      document.body.appendChild(histEl);
      const sz = opts.histSize;
      if (sz) { histEl.style.width = sz.w + 'px'; histEl.style.height = sz.h + 'px'; histEl.classList.add('sized'); }
      bHist.setAttribute('aria-expanded', 'true');
      renderHistory();
      if (opts.histPos) histAt(opts.histPos.x, opts.histPos.y);
      // never moved yet: it sits at the History button (renderHistory keeps it there)
      let t = 0; // remember the size after the corner was dragged
      new ResizeObserver(() => {
        if (!histEl || !histEl.style.height) return;
        histEl.classList.add('sized');
        clearTimeout(t);
        t = setTimeout(() => { if (histEl) { opts.histSize = { w: Math.round(histEl.offsetWidth), h: Math.round(histEl.offsetHeight) }; saveLS(LS.opts, opts); } }, 250);
      }).observe(histEl);
      if (!opts.histOpen) setOpt('histOpen', true);
    }
    function closeHistory() {
      if (!histEl) return;
      histEl.remove();
      histEl = null;
      if (bHist) bHist.setAttribute('aria-expanded', 'false');
      preview(null);
      if (opts.histOpen) setOpt('histOpen', false);
    }
    // top-left corner of the window, kept inside the browser window
    function histAt(x, y) {
      if (!histEl) return null;
      const w = histEl.offsetWidth, h = histEl.offsetHeight;
      if (x === undefined) { const r = histEl.getBoundingClientRect(); x = r.left; y = r.top; }
      x = Math.max(4, Math.min(x, document.documentElement.clientWidth - Math.min(w, 120) - 4));
      y = Math.max(4, Math.min(y, innerHeight - 40));
      histEl.style.left = x + 'px';
      histEl.style.top = y + 'px';
      histEl.style.bottom = 'auto';
      return { x, y };
    }
    function winDrag(win, handle) {
      let start = null;
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        const r = win.getBoundingClientRect();
        start = { px: e.clientX, py: e.clientY, x: r.left, y: r.top };
        handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener('pointermove', (e) => { if (start) histAt(start.x + e.clientX - start.px, start.y + e.clientY - start.py); });
      const end = (e) => {
        if (!start) return;
        const at = histAt(start.x + e.clientX - start.px, start.y + e.clientY - start.py);
        start = null;
        opts.histPos = at; saveLS(LS.opts, opts);
      };
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    }
    // like a paint program: click a step = the map is at that step (later steps grey, painting
    // drops them); the tiles that changed get an outline for a moment
    let markT = 0;
    function clearPick() { clearTimeout(markT); preview(null); }
    function rowState(i) { // i: step index, -1 = as loaded
      if (i === pos - 1) return ['current'];
      return i >= pos ? ['undone'] : [];
    }
    function rowHtml(s, i) {
      const l = s.lab || {};
      const xy = l.x !== null && l.x !== undefined ? `<button type="button" class="ta-me-xy" data-act="xy" data-x="${l.x}" data-y="${l.y}" title="Show this tile on the map">${l.x}, ${l.y}</button>` : '';
      const chip = l.color ? `<span class="ta-me-chip" style="background:${esc(l.color)}"></span>` : '';
      return `<div class="ta-me-row ${rowState(i).join(' ')}" data-i="${i}">
  <button type="button" class="ta-me-pick" data-act="pick" data-i="${i}" title="Go to this step"><img src="${esc(l.img || VOID_SRC)}" alt="">
    <span class="ta-me-txt"><span class="ta-me-l1">${esc(labelLine(s))}</span><span class="ta-me-l2">${chip}${esc(l.kind === 'other' ? 'outside the editor' : (l.spec || ''))}</span></span></button>${xy}</div>`;
    }
    function renderHistory() {
      if (!histEl) return;
      // oldest first, the newest at the bottom
      const rows = [`<div class="ta-me-row ${rowState(-1).join(' ')}" data-i="-1">
  <button type="button" class="ta-me-pick" data-act="pick" data-i="-1" title="Go back to the map as loaded"><img src="${esc(VOID_SRC)}" alt="">
    <span class="ta-me-txt"><span class="ta-me-l1">Map as loaded</span><span class="ta-me-l2">last saved version</span></span></button></div>`];
      for (let i = 0; i < hist.length; i++) rows.push(rowHtml(hist[i], i));
      const hint = !hist.length ? 'Nothing painted yet.' : pos < hist.length ? 'Painting now removes the greyed steps.' : 'Click a step to go back to it.';
      const scroll = histEl.querySelector('.ta-me-list');
      const atEnd = !scroll || scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 4, st = scroll ? scroll.scrollTop : 0;
      histEl.querySelector('.ta-me-n').textContent = `${pos} step${pos === 1 ? '' : 's'}`;
      histEl.querySelector('.ta-me-hbody').innerHTML = `<div class="ta-me-list">${rows.join('')}</div><div class="ta-me-hint">${hint}</div>`;
      const list = histEl.querySelector('.ta-me-list');
      list.scrollTop = atEnd ? list.scrollHeight : st; // follow the newest step
      if (!opts.histPos) placePop(histEl, bHist); // at its button until you move it, growing away from it
    }
    function onHistClick(e) {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'close') closeHistory();
      else if (act === 'xy') pulse(+b.dataset.x, +b.dataset.y);
      else if (act === 'pick') {
        const i = +b.dataset.i, from = pos - 1;
        if (i === from) return;
        const changed = new Set();
        for (let j = Math.min(i, from) + 1; j <= Math.max(i, from); j++) for (const k of tilesOf(hist[j].ch)) changed.add(k);
        goTo(i);
        clearTimeout(markT);
        preview(changed, null, false, true);
        markT = setTimeout(() => preview(null), 1600);
      }
    }

    // ---- map overlay (SVG over the editor's canvas): preview fade + outline, pulse
    function overlay() {
      const cv = editorCanvas();
      if (!cv) return null;
      const parent = cv.parentElement;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      if (!ov || ov.parentElement !== parent) {
        ov = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ov.setAttribute('class', 'ta-me ta-me-ov');
        ov.setAttribute('aria-hidden', 'true');
        ov.innerHTML = '<g class="prev"></g><g class="pulse"></g>';
        parent.appendChild(ov);
      }
      ov.style.left = cv.offsetLeft + 'px';
      ov.style.top = cv.offsetTop + 'px';
      ov.setAttribute('width', cv.width);
      ov.setAttribute('height', cv.height);
      return ov;
    }
    const ptsPath = (pts) => 'M' + pts.map((q) => q[0] + ' ' + q[1]).join('L') + 'Z';
    // outline these tiles; fade the rest of the map unless outlineOnly
    function preview(keySet, targets, keepScroll, outlineOnly) {
      const o = overlay();
      if (!o) return;
      const g = o.querySelector('.prev');
      if (!keySet || !keySet.size) { g.innerHTML = ''; return; }
      const b = boundsOf(liveMap());
      if (!b) return;
      const cv = editorCanvas();
      let holes = '', edges = '';
      for (const k of keySet) {
        const [x, y] = k.split(',').map(Number), pts = hexPts(posOf(x, y, b));
        holes += ptsPath(pts);
        neighbours(x, y).forEach((n, i) => {
          if (keySet.has(key(n.x, n.y))) return;
          const a = pts[i], c = pts[(i + 1) % 6];
          edges += `M${a[0]} ${a[1]}L${c[0]} ${c[1]}`;
        });
      }
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const k of keySet) { const [x, y] = k.split(',').map(Number), q = posOf(x, y, b); bx0 = Math.min(bx0, q.x); by0 = Math.min(by0, q.y); bx1 = Math.max(bx1, q.x + TW); by1 = Math.max(by1, q.y + TH); }
      if (!keepScroll) reveal(bx0, by0, bx1, by1);
      g.innerHTML = (outlineOnly ? '' : `<path fill="#fff" fill-opacity=".62" fill-rule="evenodd" d="M0 0H${cv.width}V${cv.height}H0Z${holes}"/>`) +
        `<path d="${edges}" fill="none" stroke="#071923" stroke-width="6" stroke-linecap="round"/>` +
        `<path d="${edges}" fill="none" stroke="#35B9FF" stroke-width="3.5" stroke-linecap="round"/>`;
    }
    // scroll the map box and the page so this canvas area is in view (if it isn't)
    function reveal(x0, y0, x1, y1) {
      const cv = editorCanvas(), parent = cv.parentElement;
      const cx = cv.offsetLeft + (x0 + x1) / 2, cy = cv.offsetTop + (y0 + y1) / 2;
      const inX = cx - parent.scrollLeft, inY = cy - parent.scrollTop;
      if (inX < 40 || inX > parent.clientWidth - 40) parent.scrollLeft = cx - parent.clientWidth / 2;
      if (inY < 40 || inY > parent.clientHeight - 40) parent.scrollTop = cy - parent.clientHeight / 2;
      const r = parent.getBoundingClientRect(), vy0 = r.top + cv.offsetTop + y0 - parent.scrollTop, vy1 = vy0 + (y1 - y0);
      if (vy0 < 60 || vy1 > innerHeight - 60) window.scrollBy({ top: (vy0 + vy1) / 2 - innerHeight / 2 });
    }
    // show a tile: scroll the map to it, let it pulse (changes nothing)
    function pulse(x, y) {
      const o = overlay(), cv = editorCanvas(), b = boundsOf(liveMap());
      if (!o || !b) return;
      const p = posOf(x, y, b);
      reveal(p.x, p.y, p.x + TW, p.y + TH);
      const g = o.querySelector('.pulse');
      g.innerHTML = `<path class="ta-me-pulse" d="${ptsPath(hexPts(p))}" fill="#35B9FF" fill-opacity=".25" stroke="#35B9FF" stroke-width="3" stroke-linejoin="round"/>`;
      clearTimeout(pulseT);
      pulseT = setTimeout(() => { g.innerHTML = ''; }, 3600);
    }

    // ---- settings + hotkeys
    function toggleSettings() { if (setEl) closeSettings(); else openSettings(); }
    function openSettings() {
      setEl = document.createElement('section');
      setEl.className = 'ta-me ta-me-pop ta-me-set';
      setEl.setAttribute('role', 'dialog');
      setEl.setAttribute('aria-label', 'Map Editor+ settings');
      setEl.addEventListener('click', onSetClick);
      setEl.addEventListener('change', (e) => {
        const id = e.target.id;
        if (id === 'ta-me-fast') setOpt('fast', e.target.checked);
        else if (id === 'ta-me-drag2') setOpt('drag', e.target.checked);
        else if (e.target.name === 'ta-me-dock') setOpt('dock', e.target.value);
      });
      document.body.appendChild(setEl);
      bar.querySelector('[data-act=settings]').setAttribute('aria-expanded', 'true');
      renderSettings();
      placeWin();
    }
    function closeSettings() {
      if (!setEl) return;
      setEl.remove();
      setEl = null;
      recording = null;
      if (bar) bar.querySelector('[data-act=settings]').setAttribute('aria-expanded', 'false');
    }
    function placeWin() { // in the middle of the window
      if (!setEl) return;
      setEl.style.left = Math.max(8, (document.documentElement.clientWidth - setEl.offsetWidth) / 2) + 'px';
      setEl.style.top = Math.max(8, (innerHeight - setEl.offsetHeight) / 2) + 'px';
    }
    function renderSettings() {
      const radio = (v, label) => `<div class="form-check"><input class="form-check-input" type="radio" name="ta-me-dock" id="ta-me-dock-${v}" value="${v}" ${opts.dock === v ? 'checked' : ''}><label class="form-check-label" for="ta-me-dock-${v}">${label}</label></div>`;
      const st = setEl.querySelector('.ta-me-winbody'), y = st ? st.scrollTop : 0;
      setEl.innerHTML = `<div class="ta-me-winhead"><span class="ta-me-wintitle">Map Editor+ settings</span><button type="button" class="ta-me-x" data-act="close-set" aria-label="Close settings">${ICON.close}</button></div>
<div class="ta-me-winbody">
<span class="ta-me-label">Bar</span>
${radio('toolbar', 'In the editor’s toolbar')}
${radio('float', 'Floating window')}
<div class="ta-me-sub">Move it by the dots at its left end; it stays where you put it.</div>
<span class="ta-me-label">Painting</span>
<div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="ta-me-drag2" ${opts.drag ? 'checked' : ''}><label class="form-check-label" for="ta-me-drag2">Drag to paint</label></div>
<div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="ta-me-fast" ${opts.fast ? 'checked' : ''}><label class="form-check-label" for="ta-me-fast">Fast drawing</label></div>
<div class="ta-me-sub">Redraw only the tiles that change. Off: the editor redraws the whole map every time.</div>
<span class="ta-me-label">Hotkeys</span>` +
        Object.keys(DEFAULT_KEYS).map((k) => `<div class="ta-me-krow"><span>${KEY_LABELS[k]}</span><button type="button" class="btn btn-light border btn-sm ta-me-key ${recording === k ? 'rec' : ''}" data-act="key" data-a="${k}">${recording === k ? 'Press keys…' : esc(keys[k] || '—')}</button></div>`).join('') +
        `<div class="ta-me-sub" style="margin:6px 0 8px">Click, then press the new keys. Esc cancels, Backspace clears.</div>
<button type="button" class="btn btn-light border btn-sm" data-act="reset">Reset keys</button>
<div class="ta-me-ver">Map Editor+ v${VERSION} · kept in this browser until you submit the map</div>
</div>`;
      const nb = setEl.querySelector('.ta-me-winbody');
      if (nb) nb.scrollTop = y;
    }
    function onSetClick(e) {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'key') { recording = recording === b.dataset.a ? null : b.dataset.a; renderSettings(); }
      else if (b.dataset.act === 'reset') { keys = Object.assign({}, DEFAULT_KEYS); recording = null; saveLS(LS.keys, keys); update(); }
      else if (b.dataset.act === 'close-set') closeSettings();
    }

    function escape() {
      if (setEl) { closeSettings(); return true; }
      return false;
    }
    return { build, update, flash, banner, toggleHistory, openHistory, closeHistory, clearPick, escape, pulse, preview, relayout, get historyOpen() { return !!histEl; } };
  })();

  // ---------------------------------------------------------------------------
  // Start: wait for the editor (it draws once all tile images have loaded)
  // ---------------------------------------------------------------------------
  function start() {
    readTables();
    preloadImages();
    ready = true;
    rebuildShadow();
    baseFp = fingerprint();
    draw.patch();
    draw.resync();
    ui.build();
    if (opts.histOpen) ui.openHistory();
    let submitted = null;
    try { submitted = localStorage.getItem(LS.submit + mapKey); localStorage.removeItem(LS.submit + mapKey); } catch (e) { /* ignore */ }
    store.load().then((saved) => {
      if (!saved || hist.length) return; // nothing stored, or already painting
      const { meta, steps } = saved;
      const usable = meta.baseFp === baseFp && meta.len > 0 && steps.length === meta.len && steps.every(Boolean);
      if (!usable) {
        store.clear();
        if (submitted) ui.flash('Map saved · history cleared');
        return;
      }
      if (!meta.pos) { hist = steps; first = meta.first; pos = 0; ui.update(); return; } // all undone: keep as redo steps
      pendingRestore = saved;
      ui.banner({ steps: meta.pos, note: submitted ? 'Your last submit didn’t change the saved map.' : '' });
    });
  }

  let tries = 0;
  const wait = setInterval(() => {
    tries++;
    const ok = typeof window.getMapJson === 'function' && typeof window.getCoordinateJson === 'function' &&
      editorCanvas() && toolbarEl() && live(LAYERS[0]);
    if (ok) { clearInterval(wait); start(); }
    else if (tries > 1500) clearInterval(wait); // ~5 min: not an editor page
  }, 200);

  window.TA = window.TA || {};
  window.TA.mapEditor = {
    version: VERSION, undo, redo, goTo, record, opts, setOpt, stats, mapKey, data,
    get pos() { return pos; }, get steps() { return hist.length; },
    history: () => hist.map((s) => ({ what: labelLine(s), spec: s.lab && s.lab.spec, at: s.lab && s.lab.x !== null ? [s.lab.x, s.lab.y] : null, tiles: s.n })),
    flush: () => store.flush(), show: (x, y) => ui.pulse(x, y), lastStroke: () => stroke.pts.slice(), stepTiles: (i) => [...tilesOf(hist[i].ch)],
  };
})();
