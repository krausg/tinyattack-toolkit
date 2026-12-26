// ==UserScript==
// @name         Tiny Attack - Settings
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/settings/settings.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/settings/settings.user.js
// @description  One settings window for all Tiny Attack gameplay scripts. A Settings entry in the site's top menu (or with the game's own buttons, a gear in a corner, or a hotkey only) opens it. One page per script (changed options marked, each resettable, scripts can be turned off), all hotkeys on one page with a keyboard you drag actions onto, export / import of everything, and a shared theme and colour-blind setting the scripts can follow. Scripts join by sending one event (see settings.md). Works on the classic (view.html) and the beta (test.html) frontend.
// @author       you
// @match        https://www.tinyattack.com/game/*
// @match        https://tinyattack.com/game/*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * How it works
 * ------------
 *   This script owns no game settings. Each gameplay script describes its own
 *   options and sends them here; this window is only a front end for them.
 *
 *   Joining (in the other script, page context):
 *     const def = { id, name, version, category, options: [...], get(), set(key, value),
 *                   reset(), defaults(), canTurnOff, uses: ['theme', 'colorblind'] };
 *     const reg = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: def }));
 *     reg(); document.addEventListener('ta-settings:hello', reg);
 *   This script sends 'ta-settings:hello' once it starts, so the order the
 *   scripts load in doesn't matter. A second register with the same id
 *   replaces the first.
 *
 *   A script that changes a value itself (its own panel) sends
 *   'ta-settings:changed' with { id }; the open window then shows the new value.
 *
 *   Option types: bool, number, choice, hotkey, text, color, heading.
 *   Hotkeys are KeyboardEvent.code values ('KeyC'), '' = no key; with
 *   combo: true also 'Shift+KeyA' / 'Ctrl+Alt+KeyZ'. The window marks a key
 *   used by two options (unless both have a different scope).
 *
 *   Told to every script (v0.5.0): 'ta-settings:shared' with
 *   { theme: 'dark' | 'light', colorblind: 'off' | 'red-green' | 'blue-yellow' | 'mono' },
 *   also kept in localStorage 'ta-settings:shared' for a script's first paint.
 *   Turned-off scripts: localStorage 'ta-settings:off' (a list of ids); a script
 *   with canTurnOff checks it when it starts and does nothing if it is in there.
 *
 *   Full contract, examples and a prompt for the scripts' chats: settings.md.
 *
 *   Console: TA.settings.open([page]) (a script id, 'keys', 'look', 'backup'), .close(),
 *   .list(), .get(id), .set(id, key, value), .register(def), .clashes(), .shared(),
 *   .exportAll(), .importAll(obj)
 */

function taSettingsPage() {
  'use strict';

  const TAG = '[TA-settings]';
  const VERSION = '1.0.0';
  const w = window;
  if (w.TA && w.TA.settings && w.TA.settings.hub) { console.warn(TAG, 'already running'); return; }

  // ---------------------------------------------------------------------------
  // storage
  // ---------------------------------------------------------------------------
  const SKEY = 'ta-settings';                 // this window's own settings (+ page: the page last shown)
  const OFF_KEY = 'ta-settings:off';          // ids of turned-off scripts (they read it themselves)
  const KNOWN_KEY = 'ta-settings:known';      // scripts seen before: { id: { name, version, category, canTurnOff } }
  const PENDING_KEY = 'ta-settings:pending';  // imported values for scripts not on the page yet
  const SHARED_KEY = 'ta-settings:shared';    // the resolved theme / colour-blind values, for every script
  const OWN_DEFAULTS = { place: 'nav', look: 'word', word: 'Settings', corner: 'bl', key: '', theme: 'auto', colorblind: 'game', bar: 'auto', layer: 'all', keyview: 'auto' };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } };
  const own = Object.assign({}, OWN_DEFAULTS, readJson(SKEY, {}));
  const saveOwn = () => writeJson(SKEY, own);
  let offList = readJson(OFF_KEY, []);
  if (!Array.isArray(offList)) offList = [];
  const known = readJson(KNOWN_KEY, {}) || {};
  let pending = readJson(PENDING_KEY, {}) || {};

  // ---------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------
  const safe = (f, d) => { try { return f(); } catch (e) { console.error(TAG, e); return d; } };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function getPath(o, path) {
    let v = o;
    for (const p of String(path).split('.')) { if (v == null) return undefined; v = v[p]; }
    return v;
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // key names: the user's own keyboard layout (QWERTY, QWERTZ, AZERTY …). The stored values
  // are key positions (KeyboardEvent.code); only the names shown change. Two sources:
  //   - the browser's layout map (Chrome, Edge): all keys at once
  //   - learned from typing (every browser): each key press tells code -> character
  // Both go into localStorage 'ta-settings:layout' ({ code: 'z' }), so every script can show
  // the same names without its own code (and Firefox / Safari learn as you play).
  const LAYOUT_KEY = 'ta-settings:layout';
  const learned = readJson(LAYOUT_KEY, {}) || {};
  let layout = null, layoutSaveT = 0;
  const saveLayout = () => { clearTimeout(layoutSaveT); layoutSaveT = setTimeout(() => writeJson(LAYOUT_KEY, learned), 400); };
  try {
    if (navigator.keyboard && navigator.keyboard.getLayoutMap) {
      navigator.keyboard.getLayoutMap().then((m) => {
        layout = m;
        let changed = false;
        m.forEach((ch, code) => { if (ch && ch.trim().length === 1 && learned[code] !== ch) { learned[code] = ch; changed = true; } });
        if (changed) saveLayout();
        if (win) render();
      }).catch(() => { /* not allowed here */ });
    }
  } catch (e) { /* no layout map */ }
  // learn from typing: a plain key press (no Shift, Ctrl, Alt) with one printable character
  w.addEventListener('keydown', (e) => {
    if (!e.code || !e.key || e.key.length !== 1 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if (!/^(Key|Digit|Backquote|Minus|Equal|Bracket|Backslash|IntlBackslash|Semicolon|Quote|Comma|Period|Slash)/.test(e.code)) return;
    const ch = e.key.toLowerCase();
    if (learned[e.code] === ch) return;
    learned[e.code] = ch; saveLayout();
    if (win) { const k = win.querySelector('.k[data-kcode="' + CSS.escape(e.code) + '"]'); if (k && !recording) sync(); }
  }, { capture: true, passive: true });
  const knowsLayout = () => !!layout || Object.keys(learned).some((c) => /^Key/.test(c));
  const KEY_LABELS = { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
    Slash: '/', Backslash: '\\', IntlBackslash: '<', Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };
  // a German keyboard, told by its other keys (Z / Y swapped, + and # in their places): name the
  // umlaut keys too, until the browser or a key press says otherwise
  const GERMAN = { BracketLeft: 'ü', Semicolon: 'ö', Quote: 'ä' };
  const charOf = (p) => String((layout && layout.get(p)) || learned[p] || '').normalize('NFC').trim();
  const isGerman = () => charOf('KeyY').toLowerCase() === 'z' && charOf('BracketRight') === '+' && charOf('Backslash') === '#';
  function keyName(p) {
    const ch = charOf(p) || (GERMAN[p] && isGerman() ? GERMAN[p] : '');
    if (ch.length === 1) return ch.toUpperCase();
    let m;
    if ((m = /^Key(.)$/.exec(p))) return m[1];
    if ((m = /^Digit(.)$/.exec(p))) return m[1];
    if ((m = /^Numpad(.+)$/.exec(p))) return 'Num ' + m[1];
    return KEY_LABELS[p] || p;
  }
  function codeLabel(k) {
    if (!k) return '–';
    return String(k).split('+').map(keyName).join('+');
  }
  const MOD_CODES = /^(Shift|Control|Alt|Meta|OS|AltGraph|CapsLock|Tab|Enter|Escape|Backspace|Delete)/;
  function comboOf(e, code) {
    const p = [];
    if (e.ctrlKey || e.metaKey) p.push('Ctrl');
    if (e.altKey) p.push('Alt');
    if (e.shiftKey) p.push('Shift');
    p.push(code || e.code);
    return p.join('+');
  }
  const editable = (t) => !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));

  // ---------------------------------------------------------------------------
  // registry
  // ---------------------------------------------------------------------------
  const TYPES = ['bool', 'number', 'choice', 'hotkey', 'text', 'color', 'heading', 'link'];
  const INTERNAL = ['settings', 'look'];
  const reg = new Map();   // id -> def
  const order = [];        // ids in the order they joined
  function valid(def) {
    if (!def || typeof def !== 'object') return 'no definition';
    if (typeof def.id !== 'string' || !def.id) return 'id missing';
    if (typeof def.get !== 'function' || typeof def.set !== 'function') return 'get / set missing';
    if (!Array.isArray(def.options)) return 'options missing';
    const bad = def.options.find((o) => !o || !TYPES.includes(o.type) || (o.type !== 'heading' && typeof o.key !== 'string') || (o.type === 'link' && typeof o.open !== 'function'));
    if (bad) return 'bad option ' + JSON.stringify(bad && { key: bad.key, type: bad.type });
    return null;
  }
  function register(def) {
    const why = valid(def);
    if (why) { console.warn(TAG, 'ignored a script (' + why + ')', def && def.id); return false; }
    if (!reg.has(def.id)) order.push(def.id);
    reg.set(def.id, def);
    if (!INTERNAL.includes(def.id)) {
      const k = { name: def.name || def.id, version: def.version || '', category: categoryOf(def), canTurnOff: !!def.canTurnOff };
      if (!same(known[def.id], k)) { known[def.id] = k; writeJson(KNOWN_KEY, known); }
      // values imported while it wasn't on the page
      if (pending[def.id]) {
        const n = applyValues(def.id, pending[def.id]);
        delete pending[def.id]; writeJson(PENDING_KEY, pending);
        if (n) console.log(TAG, `applied ${n} imported value(s) to ${def.id}`);
      }
      // it just joined: tell it the shared look
      tellShared();
    }
    if (win) render();
    return true;
  }
  document.addEventListener('ta-settings:register', (e) => { safe(() => register(e.detail), false); });
  document.addEventListener('ta-settings:changed', (e) => {
    if (!win || (e.detail && e.detail.from === 'hub')) return;
    sync();
  });

  function valuesOf(id) { const d = reg.get(id); return d ? safe(() => d.get(), {}) || {} : {}; }
  function defaultsOf(id) { const d = reg.get(id); return d && typeof d.defaults === 'function' ? safe(() => d.defaults(), null) : null; }
  // an option's default: its own `default`, else from the script's defaults()
  function defaultOf(o, defs) { return 'default' in o ? o.default : defs ? getPath(defs, o.key) : undefined; }
  function setValue(id, key, value) {
    const d = reg.get(id);
    if (!d) return false;
    const ok = safe(() => { d.set(key, value); return true; }, false);
    document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id, key, value, from: 'hub' } }));
    const o = d.options.find((x) => x.key === key);
    if (o && o.type === 'hotkey' && win) render(); else sync();
    barSig = '';
    return ok;
  }
  function shown(opt, vals) {
    const c = opt.when;
    if (!c) return true;
    if (typeof c === 'function') return !!safe(() => c(vals), true);
    const v = getPath(vals, c.key);
    if ('is' in c) return v === c.is;
    if ('not' in c) return v !== c.not;
    if (Array.isArray(c.in)) return c.in.includes(v);
    return !!v;
  }
  function choiceList(o) { return (o.choices || []).map((c) => (c && typeof c === 'object' ? c : { value: c, label: String(c) })); }
  // a value read from a file: kept only if it fits the option (else undefined)
  function cleanValue(o, v) {
    switch (o.type) {
      case 'bool': return typeof v === 'boolean' ? v : undefined;
      case 'number': {
        if (typeof v !== 'number' || !isFinite(v)) return undefined;
        if (typeof o.min === 'number') v = Math.max(o.min, v);
        if (typeof o.max === 'number') v = Math.min(o.max, v);
        return v;
      }
      case 'choice': return choiceList(o).some((c) => same(c.value, v)) ? v : undefined;
      case 'hotkey': return typeof v === 'string' && /^((Ctrl|Alt|Shift)\+)*([A-Za-z0-9]+)?$/.test(v) ? v : undefined;
      case 'text': return typeof v === 'string' ? v.slice(0, 500) : undefined;
      case 'color': return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
      default: return undefined;
    }
  }
  // { key: value } into a script, through its own set(); returns how many were taken
  function applyValues(id, values) {
    const d = reg.get(id);
    if (!d || !values || typeof values !== 'object') return 0;
    let n = 0;
    for (const o of d.options) {
      if (o.type === 'heading' || !(o.key in values)) continue;
      const v = cleanValue(o, values[o.key]);
      if (v === undefined) continue;
      if (safe(() => { d.set(o.key, v); return true; }, false)) n++;
    }
    if (n) document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id, imported: true, from: 'hub' } }));
    return n;
  }

  // situations (scopes): a script names them and says whether each one is on right now:
  //   scopes: { plan: { label: 'While planning', active: () => planning, level: 1 } }   (or just a label)
  // level: how narrow it is (no scope = 0, a scope = 1, a scope inside another = 2 ...)
  function scopeInfo(d, scope) {
    const v = d && d.scopes && d.scopes[scope];
    if (!v) return { label: 'In: ' + scope, known: false, level: 1, on: null };
    if (typeof v === 'string') return { label: v, known: false, level: 1, on: null };
    const known = typeof v.active === 'function';
    return { label: String(v.label || scope), known, level: Number(v.level) || 1, on: known ? !!safe(() => v.active(), false) : null };
  }
  function scopeLabel(scope) {
    if (!scope) return 'Always';
    const id = order.find((x) => reg.has(x) && reg.get(x).scopes && reg.get(x).scopes[scope]);
    return scopeInfo(id && reg.get(id), scope).label;
  }
  // is one use of a key settled by situation (the window presses both, and knows the narrower one's state)?
  function covers(a, b) {   // a wins over b while a's situation is on
    return a.run && b.run && a.level > b.level && a.known;
  }
  // where another action takes this one's key: id|key -> [{ scope, label }]
  function covered() {
    const all = hotkeyUses(), out = new Map();
    for (const b of all) for (const a of all) if (a !== b && a.v === b.v && covers(a, b)) {
      const k = b.id + '|' + b.key;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push({ scope: a.scope, label: a.short });
    }
    return out;
  }
  function hotkeyUses() {
    const all = [];
    for (const id of order) {
      const d = reg.get(id), vals = valuesOf(id);
      for (const o of d.options) {
        if (o.type !== 'hotkey' || !shown(o, vals)) continue;
        const v = getPath(vals, o.key), si = o.scope ? scopeInfo(d, o.scope) : { level: 0, known: true };
        if (v) all.push({ id, key: o.key, v, scope: o.scope || null, run: typeof o.run === 'function', level: si.level, known: si.known,
          short: o.label || o.key, label: (d.name || d.id) + ' › ' + (o.label || o.key) });
      }
    }
    return all;
  }

  // hotkeys used twice: id|key -> [labels of the other places]
  function clashes() {
    const all = hotkeyUses();
    const out = new Map();
    for (const a of all) for (const b of all) {
      if (a === b || a.v !== b.v) continue;
      if (a.scope && b.scope && a.scope !== b.scope) continue;
      if (covers(a, b) || covers(b, a)) continue;   // settled: the narrower situation wins
      const k = a.id + '|' + a.key;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(b.label);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // the shared look: theme and colour-blind mode, told to every script
  // ---------------------------------------------------------------------------
  // the game's own colour-blind setting (it is in the page's start-up script)
  let gameColorblind = null;
  function readGameColorblind() {
    if (gameColorblind !== null) return gameColorblind;
    for (const s of document.querySelectorAll('script:not([src])')) {
      const m = /isColorblind\s*:\s*(true|false)/.exec(s.textContent || '');
      if (m) { gameColorblind = m[1] === 'true'; break; }
    }
    return gameColorblind;
  }
  const darkQuery = w.matchMedia ? w.matchMedia('(prefers-color-scheme: dark)') : null;
  function sharedNow() {
    const theme = own.theme === 'dark' || own.theme === 'light' ? own.theme : (darkQuery && darkQuery.matches ? 'dark' : 'light');
    let colorblind = own.colorblind;
    if (colorblind === 'game' || !['off', 'red-green', 'blue-yellow', 'mono'].includes(colorblind)) colorblind = readGameColorblind() ? 'red-green' : 'off';
    return { theme, colorblind, themeSetting: own.theme, colorblindSetting: own.colorblind };
  }
  let lastShared = '';
  function tellShared(force) {
    const s = sharedNow(), k = JSON.stringify(s);
    if (k !== lastShared) { lastShared = k; writeJson(SHARED_KEY, s); }
    document.dispatchEvent(new CustomEvent('ta-settings:shared', { detail: Object.assign({}, s) }));
    if (win) {
      win.classList.toggle('light', s.theme === 'light');
      win.classList.toggle('mono', s.colorblind === 'mono');
      win.classList.toggle('cvd', s.colorblind === 'red-green' || s.colorblind === 'blue-yellow');
      if (win.dataset.cb !== s.colorblind) { win.dataset.cb = s.colorblind; render(); }
    }
    return force ? s : undefined;
  }
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', () => { if (own.theme === 'auto') tellShared(); });

  // ---------------------------------------------------------------------------
  // styles (the window in CSS variables: dark, and .light)
  // ---------------------------------------------------------------------------
  function addStyle() {
    if (document.getElementById('ta-set-style')) return;
    const s = document.createElement('style');
    s.id = 'ta-set-style';
    s.textContent = `
      .ta-set-fl { position: fixed; z-index: 10060; width: 30px; height: 30px; border-radius: 50%; border: 1px solid rgba(0,0,0,.5);
        background: rgba(33,37,41,.72); color: #f1f3f5; display: flex; align-items: center; justify-content: center; cursor: pointer;
        box-shadow: 0 2px 8px rgba(0,0,0,.25); opacity: .65; transition: opacity .15s, transform .15s; padding: 0; margin: 0; }
      .ta-set-fl:hover { opacity: 1; transform: rotate(30deg); }
      .ta-set-fl svg { width: 17px; height: 17px; display: block; }
      .ta-set-nl { display: inline-flex !important; align-items: center; gap: 5px; cursor: pointer; }
      .ta-set-nl svg { width: 15px; height: 15px; display: block; flex: 0 0 auto; }
      .ta-set-nv.on > a, a.ta-set-nv.on { color: #000 !important; }
      .ta-set-tb { display: inline-flex !important; align-items: center; gap: 5px; vertical-align: top; }
      .ta-set-tb svg { width: 14px; height: 14px; display: block; flex: 0 0 auto; }
      .ta-set-mb svg { width: 32px; height: 32px; display: block; margin: 0 auto; }
      .ta-set-mb.wd { padding-left: 4px !important; padding-right: 4px !important; }
      .ta-set-mb .w { display: block; font-size: 11px; line-height: 1.2; text-align: center; }
      .ta-set-mb .w:first-child { font-size: 13px; font-weight: 600; padding: 8px 2px; }
      .ta-set-tb.on, .ta-set-mb.on { background: #e9ecef !important; box-shadow: inset 0 1px 3px rgba(0,0,0,.2); }
      #ta-set-back { position: fixed; inset: 0; z-index: 10080; background: rgba(0,0,0,.3); }
      #ta-set { --bg: #1a1d21; --bg2: #1f2327; --card: #23272b; --field: #2b3035; --line: #2c3136; --line2: #3d444b; --sel: #343a40; --seg: #495057;
        --text: #e9ecef; --text2: #ced4da; --strong: #fff; --strong2: #f1f3f5; --dim: #adb5bd; --dim2: #868e96; --dim3: #6c757d; --num: #dee2e6;
        --acc: #74c0fc; --acc-bg: rgba(116,192,252,.12); --warn: #ffa94d; --warn-bg: rgba(240,140,0,.12); --warn-line: rgba(240,140,0,.4); --warn-text: #ffc078;
        --knob: #f1f3f5; --keytop: #2b3035; --keytext: #868e96; --shadow: 0 12px 48px rgba(0,0,0,.5);
        position: fixed; z-index: 10081; left: 50%; top: 50%; transform: translate(-50%, -50%);
        width: min(940px, calc(100vw - 24px)); height: min(700px, calc(100vh - 24px)); display: flex; flex-direction: column;
        background: var(--bg); color: var(--text); border-radius: 12px; box-shadow: var(--shadow); overflow: hidden;
        font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: left; letter-spacing: normal; }
      #ta-set.light { --bg: #ffffff; --bg2: #f1f3f5; --card: #f8f9fa; --field: #ffffff; --line: #e9ecef; --line2: #ced4da; --sel: #dbe4ff; --seg: #dee2e6;
        --text: #212529; --text2: #343a40; --strong: #000; --strong2: #212529; --dim: #495057; --dim2: #6c757d; --dim3: #868e96; --num: #343a40;
        --acc: #1c7ed6; --acc-bg: rgba(28,126,214,.1); --warn: #e8590c; --warn-bg: rgba(240,140,0,.1); --warn-line: rgba(232,89,12,.35); --warn-text: #c2410c;
        --knob: #fff; --keytop: #fff; --keytext: #868e96; --shadow: 0 12px 48px rgba(0,0,0,.25); }
      #ta-set * { box-sizing: border-box; }
      /* the site's Bootstrap also has .row and .card (full-width children, negative margins, flex column): undo it here */
      #ta-set .row { margin: 0; --bs-gutter-x: 0; --bs-gutter-y: 0; }
      #ta-set .row > * { width: auto; max-width: none; flex-shrink: 1; padding: 0; margin-top: 0; }
      #ta-set .card { display: block; min-width: 0; word-wrap: normal; color: inherit; }
      #ta-set a { text-decoration: none; cursor: pointer; }
      #ta-set button { font-family: inherit; }
      #ta-set .hd { display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--line); background: var(--bg2); }
      #ta-set .hd .tt { font-weight: 800; font-size: 15px; flex: 0 0 auto; width: 188px; color: var(--strong); }
      #ta-set .hd input { flex: 1; min-width: 60px; background: var(--field); color: var(--strong2); border: 1px solid var(--line2); border-radius: 7px; padding: 6px 10px; font: inherit; outline: none; }
      #ta-set .hd input:focus { border-color: var(--acc); }
      #ta-set .x { background: transparent; border: 0; color: var(--dim); font-size: 22px; line-height: 1; cursor: pointer; padding: 0 4px; }
      #ta-set .x:hover { color: var(--strong); }
      #ta-set .bd { flex: 1; display: flex; min-height: 0; }
      #ta-set .sl { flex: 0 0 212px; background: var(--bg2); border-right: 1px solid var(--line); overflow-y: auto; padding: 8px; }
      #ta-set .sl a { display: flex; align-items: center; gap: 8px; padding: 6px 9px; border-radius: 7px; color: var(--text2); }
      #ta-set .sl a:hover { background: var(--field); color: var(--strong); }
      #ta-set .sl a.on { background: var(--sel); color: var(--strong); font-weight: 700; }
      #ta-set .sl a.hk { font-weight: 700; color: var(--strong); margin-bottom: 4px; }
      #ta-set .sl a.offs { color: var(--dim3); }
      #ta-set .sl a.offs s { text-decoration: none; margin-left: auto; font-size: 10px; border: 1px solid var(--line2); border-radius: 4px; padding: 0 4px; }
      #ta-set .sl a em { margin-left: auto; font-style: normal; font-size: 11px; font-weight: 800; background: #f08c00; color: #1a1d21; border-radius: 9px; padding: 0 6px; }
      #ta-set .sl a em:empty { display: none; }
      #ta-set .sl a i { margin-left: auto; font-style: normal; color: var(--warn); font-size: 12px; }
      #ta-set .sl .ic { width: 14px; text-align: center; color: var(--dim); }
      #ta-set .sl .cat { color: var(--dim3); font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; padding: 12px 9px 4px; }
      #ta-set .sl .sep { border-top: 1px solid var(--line); margin: 10px 4px 6px; }
      #ta-set .sl a.me { color: var(--dim); }
      #ta-set .dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 auto; display: inline-block; }
      #ta-set .pane { flex: 1; overflow-y: auto; padding: 16px 20px 24px; }
      #ta-set .ph { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
      #ta-set .ph > div { flex: 1; min-width: 0; }
      #ta-set .ph b { font-size: 18px; font-weight: 800; color: var(--strong); }
      #ta-set .ph small { color: var(--dim2); margin-left: 8px; }
      #ta-set .ph .chg { margin-left: 8px; font-size: 11px; color: var(--acc); }
      #ta-set .ph .ds { color: var(--dim); font-size: 12.5px; margin-top: 2px; }
      #ta-set .btn2 { flex: 0 0 auto; background: transparent; border: 1px solid var(--line2); color: var(--dim); border-radius: 6px; font-size: 11.5px; padding: 5px 10px; cursor: pointer; }
      #ta-set .btn2:hover { color: var(--strong); border-color: var(--dim2); }
      #ta-set .btn2.ask { background: #c92a2a; border-color: #c92a2a; color: #fff; }
      #ta-set .btn1 { background: var(--acc); border: 1px solid var(--acc); color: #fff; border-radius: 6px; font-size: 12px; font-weight: 700; padding: 6px 12px; cursor: pointer; }
      #ta-set .btn1:hover { filter: brightness(1.1); }
      #ta-set .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 4px 14px; margin-bottom: 12px; }
      #ta-set .card .ctt { color: var(--dim2); font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; padding: 10px 0 2px; }
      #ta-set .card .ctt.big { display: flex; align-items: center; gap: 8px; color: var(--strong2); font-size: 13.5px; text-transform: none; letter-spacing: 0; padding: 12px 0 4px; }
      #ta-set .card .ctt .op { margin-left: auto; font-weight: 400; font-size: 11.5px; color: var(--acc); }
      #ta-set .card .ctt .op:hover { text-decoration: underline; }
      #ta-set .card.flash { box-shadow: 0 0 0 2px var(--acc); transition: box-shadow .3s; }
      #ta-set .note { padding: 10px 0; color: var(--dim); font-size: 12.5px; }
      #ta-set .note b { color: var(--strong2); }
      #ta-set .banner { display: flex; align-items: center; gap: 10px; background: var(--acc-bg); border: 1px solid var(--acc); color: var(--text); border-radius: 10px; padding: 9px 14px; margin-bottom: 12px; font-size: 12.5px; }
      #ta-set .banner > span { flex: 1; }
      #ta-set .sub { color: var(--dim2); font-size: 11.5px; font-weight: 700; padding: 10px 0 2px; }
      #ta-set .row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; padding: 9px 0; }
      #ta-set .row + .row { border-top: 1px solid var(--line); }
      #ta-set .row.off { display: none !important; }
      #ta-set .row .lb { flex: 1 1 180px; min-width: 0; position: relative; }
      #ta-set .row .lb .hp { display: block; color: var(--dim2); font-size: 11.5px; }
      #ta-set .row .lb .hp.clamp:not(.open) { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; }
      #ta-set .row .lb .hp.clamp:not(.open):hover { color: var(--dim); }
      #ta-set .row .lb .cl { display: block; color: var(--warn); font-size: 11.5px; }
      #ta-set .row .lb .cl:empty { display: none; }
      #ta-set .row .lb .sc { margin-left: 6px; font-size: 10px; color: var(--dim); border: 1px solid var(--line2); border-radius: 4px; padding: 0 4px; vertical-align: 1px; }
      #ta-set .row .lb .cd { display: none; width: 6px; height: 6px; margin: 0 6px 0 0; border-radius: 50%; background: var(--acc); vertical-align: middle; position: relative; top: -1px; }
      #ta-set .row.changed .lb .cd { display: inline-block; }
      #ta-set .row .ct { flex: 0 1 auto; display: flex; align-items: center; gap: 6px; margin-left: auto; max-width: 100%; }
      #ta-set .row .rd { visibility: hidden; background: transparent; border: 0; color: var(--acc); cursor: pointer; font-size: 14px; padding: 0 2px; line-height: 1; }
      #ta-set .row.changed .rd { visibility: visible; }
      #ta-set .row.hl { background: var(--acc-bg); box-shadow: -14px 0 0 var(--acc-bg), 14px 0 0 var(--acc-bg); }
      #ta-set .sw { position: relative; width: 34px; height: 20px; flex: 0 0 auto; }
      #ta-set .sw input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; z-index: 1; }
      #ta-set .sw span { position: absolute; inset: 0; background: var(--seg); border-radius: 10px; transition: background .15s; }
      #ta-set .sw span::after { content: ''; position: absolute; left: 2px; top: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--knob); box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: transform .15s; }
      #ta-set .sw input:checked + span { background: #2f9e44; }
      #ta-set .sw input:checked + span::after { transform: translateX(14px); }
      #ta-set .sw input:focus-visible + span { outline: 2px solid var(--acc); outline-offset: 1px; }
      #ta-set .seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--line2); border-radius: 7px; overflow: hidden; }
      #ta-set .seg button { background: transparent; color: var(--text2); border: 0; padding: 4px 10px; font-size: 12px; cursor: pointer; }
      #ta-set .seg button + button { border-left: 1px solid var(--line2); }
      #ta-set .seg button:hover { background: var(--field); }
      #ta-set .seg button.on { background: var(--seg); color: var(--strong); font-weight: 700; }
      #ta-set select, #ta-set input.tx, #ta-set input.nm { background: var(--field); color: var(--strong2); border: 1px solid var(--line2); border-radius: 7px; padding: 4px 7px; font: inherit; font-size: 12px; }
      #ta-set input.nm { width: 74px; }
      #ta-set input.tx { width: 180px; }
      #ta-set input[type=range] { width: 140px; accent-color: var(--acc); }
      #ta-set .nv { min-width: 44px; text-align: right; font-variant-numeric: tabular-nums; color: var(--num); font-size: 12px; }
      #ta-set input[type=color] { width: 36px; height: 24px; padding: 0; border: 1px solid var(--line2); border-radius: 4px; background: none; cursor: pointer; }
      #ta-set input.key { width: 78px; text-align: center; cursor: pointer; caret-color: transparent; background: var(--keytop); color: var(--strong2);
        border: 1px solid var(--seg); border-bottom-width: 3px; border-radius: 6px; padding: 3px 6px; font: 700 12px/1.3 ui-monospace, Menlo, Consolas, monospace; outline: none; }
      #ta-set input.key:hover { border-color: var(--dim2); }
      #ta-set input.key.wait { background: #f5c84c; color: #1d2126; border-color: #e0a800; }
      #ta-set input.key.clash { border-color: #f08c00; color: var(--warn); }
      #ta-set .kx { background: transparent; border: 0; color: var(--dim3); cursor: pointer; font-size: 14px; padding: 0 2px; }
      #ta-set .kx:hover { color: var(--strong); }
      /* the Hotkeys page: the keyboard stays on top, the actions scroll under it */
      #ta-set .kmap { position: sticky; top: -16px; z-index: 3; padding: 12px 14px 10px; margin-top: -4px; container-type: inline-size; overflow-x: auto;
        box-shadow: 0 6px 12px -8px rgba(0,0,0,.5); }
      #ta-set .kbd { --kw: min(36px, calc((100cqi - 12 * 5px - 22px) / 13)); display: flex; flex-direction: column; gap: 5px; align-items: flex-start; }
      #ta-set .kr { display: flex; gap: 5px; }
      #ta-set .k { position: relative; width: var(--kw, 36px); height: calc(var(--kw, 36px) * .92); border-radius: 6px; border: 1px solid var(--line2); border-bottom-width: 3px;
        background: var(--keytop); color: var(--keytext); font: 700 12px/1 ui-monospace, Menlo, Consolas, monospace; cursor: pointer; padding: 0; transition: transform .08s; }
      #ta-set .k.sp { width: calc(var(--kw, 36px) * 7); }
      #ta-set .k.used { color: #1a1d21; border-color: rgba(0,0,0,.35); text-shadow: 0 1px 0 rgba(255,255,255,.35); }
      #ta-set .k.bad { outline: 2px solid #ff6b6b; outline-offset: 1px; }
      #ta-set.cvd .k.bad, #ta-set.mono .k.bad { outline: 2px dashed var(--strong); }
      #ta-set.cvd .k.bad::before, #ta-set.mono .k.bad::before { content: '⚠'; position: absolute; right: -6px; bottom: -6px; font: 10px/1 system-ui, sans-serif; color: var(--strong); background: var(--bg); border-radius: 50%; padding: 1px; }
      #ta-set .k.sel { outline: 2px solid var(--strong); outline-offset: 2px; }
      #ta-set .k.hint { outline: 2px dashed var(--acc); outline-offset: 2px; }
      #ta-set .k.over { transform: scale(1.12); outline: 2px solid var(--acc); outline-offset: 2px; z-index: 1; }
      #ta-set .k i { position: absolute; right: 2px; top: 1px; font: 800 9px/1 system-ui, sans-serif; font-style: normal; }
      #ta-set .k u { position: absolute; left: 3px; bottom: 1px; font: 700 9px/1 system-ui, sans-serif; text-decoration: none; }
      #ta-set.picking .k:not(.used), #ta-set.dragging .k:not(.used) { border-style: dashed; border-color: var(--acc); }
      #ta-set.mono { filter: grayscale(1); }
      #ta-set .k b.sn { position: absolute; left: 2px; top: 1px; font: 800 8px/1 system-ui, sans-serif; }
      #ta-set.mono .k.used::after { content: ''; position: absolute; inset: 0; border-radius: 5px; pointer-events: none; background: repeating-linear-gradient(135deg, rgba(0,0,0,.14) 0 2px, transparent 2px 6px); }
      #ta-set.cvd .kfoot span.sq, #ta-set.mono .kfoot span.sq { width: 15px; height: 15px; font: 800 10px/15px system-ui, sans-serif; text-align: center; color: #1a1d21; }
      #ta-set .kother { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 8px; color: var(--dim2); font-size: 11.5px; }
      #ta-set .kother .k { width: auto; min-width: var(--kw, 36px); padding: 0 6px; height: 28px; }
      #ta-set .kfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px; margin-top: 8px; font-size: 12px; }
      #ta-set .kfoot a { color: var(--text2); display: inline-flex; align-items: center; gap: 6px; }
      #ta-set .kfoot a:hover { color: var(--strong); }
      #ta-set .kfoot span.sq { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
      #ta-set .kfoot .kc { margin-left: auto; color: var(--warn-text); }
      #ta-set .kfoot .kc a { color: var(--warn-text); text-decoration: underline; }
      #ta-set .kfoot .tip { margin-left: auto; color: var(--dim2); }
      #ta-set .kgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); column-gap: 22px; }
      #ta-set .kgrid .row { padding: 5px 0; border-top: 1px solid var(--line); }
      #ta-set .kgrid .row .lb { flex-basis: 130px; }
      #ta-set .kgrid .row.wide { grid-column: 1 / -1; }
      #ta-set .kgrid .row.wide .lb { flex-basis: 240px; }
      #ta-set .row.act { cursor: grab; border-radius: 6px; }
      #ta-set .row.act:hover { background: var(--acc-bg); }
      #ta-set .row.act .gr { color: var(--dim3); font-size: 12px; margin-right: 6px; letter-spacing: -2px; }
      #ta-set .row.act.drag { opacity: .45; }
      #ta-set .tokeys { display: flex; align-items: center; gap: 12px; width: 100%; background: var(--card); border: 1px dashed var(--line2); border-radius: 10px; padding: 10px 14px;
        color: var(--dim); font-size: inherit; text-align: left; cursor: pointer; }
      #ta-set .tokeys:hover { border-color: var(--acc); color: var(--text); }
      #ta-set .tokeys .kb { font-size: 18px; }
      #ta-set .tokeys b { color: var(--text); }
      #ta-set .tokeys .ar { margin-left: auto; font-size: 18px; color: var(--acc); }
      #ta-set .imp { margin: 6px 0 10px; }
      #ta-set .imp label { display: flex; align-items: center; gap: 8px; padding: 4px 0; cursor: pointer; }
      #ta-set .imp label small { color: var(--dim2); }
      #ta-set .follow { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 0 12px; }
      #ta-set .follow span { border: 1px solid var(--line2); border-radius: 12px; padding: 1px 9px; font-size: 12px; color: var(--text2); }
      #ta-set .empty { color: var(--dim); padding: 14px 2px; }
      #ta-set .empty.top { padding-top: 0; }
      #ta-set .empty code, #ta-set .note code { color: var(--num); }
      #ta-set .nohit { color: var(--dim2); padding: 18px 0; }
      #ta-set.searching .page { border-bottom: 1px solid var(--line); margin-bottom: 14px; }
      #ta-set.searching .kmap, #ta-set.searching .tokeys, #ta-set.searching .ph .ds, #ta-set.searching .banner, #ta-set.searching [data-nosearch] { display: none !important; }
      #ta-set.searching .ph b { font-size: 14px; }
      /* v0.6.0: the Hotkeys page by situation, a list sorted by key */
      #ta-set .ktabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
      #ta-set .ktabs button { background: transparent; border: 1px solid var(--line2); color: var(--text2); border-radius: 8px; padding: 5px 11px; font-size: 12.5px; cursor: pointer; }
      #ta-set .ktabs button:hover { background: var(--field); }
      #ta-set .ktabs button.on { background: var(--sel); color: var(--strong); border-color: var(--dim2); font-weight: 700; }
      #ta-set .ktabs small { margin-left: 6px; color: var(--dim2); font-weight: 400; }
      #ta-set .k.fade { opacity: .38; }
      #ta-set .klists { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 12px; align-items: start; }
      #ta-set .klist { padding-bottom: 8px; }
      #ta-set .klist.none { border-style: dashed; }
      #ta-set .klist .ctt span { font-weight: 400; letter-spacing: 0; text-transform: none; }
      #ta-set .row.kl { flex-wrap: nowrap; gap: 10px; padding: 6px 4px; }
      #ta-set .row.kl .ct { order: -1; margin-left: 0; flex: none; }
      #ta-set .row.kl .lb { flex: 1 1 auto; }
      #ta-set .row.kl .lb .hp { font-size: 11px; }
      #ta-set .row.kl .rd { flex: none; }
      #ta-set .row.lyoff { display: none !important; }
      #ta-set .who { flex: none; display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--dim); white-space: nowrap; }
      #ta-set .row .lb .sc.own { border-style: dashed; color: var(--dim3); }
      #ta-set .row .lb .sc { white-space: nowrap; display: inline-block; }
      #ta-set .row.flash { background: var(--acc-bg); transition: background .4s; }
      /* v0.7.0: sizes follow the window, not the screen; resizing; table view */
      #ta-set { container: taset / inline-size; }
      #ta-set .pane { container: tapane / inline-size; }
      #ta-set .kbd { --kw: max(min(32px, calc((100cqi - 12 * 5px - 22px) / 13)), min(52px, calc(100cqi / 20.5))); }
      /* v0.9.0: the site's own look (its Profile page): Open Sans, Istok Web headings, plain tick boxes in front of
         the text, light grey boxes, its button. --pri, --prit, --font, --hfont are read from the page (siteLook) */
      #ta-set { --r: 6px; border-radius: 8px; border: 1px solid rgba(0,0,0,.25); font-family: var(--font, "Open Sans", system-ui, sans-serif); font-size: 14px; line-height: 1.5; }
      #ta-set.light { --bg2: #fff; --line: #dee2e6; --sel: #e9ecef; --seg: #e9ecef; --acc: var(--link, #0d6efd); --acc-bg: #f1f3f5; --dim: #6c757d; --dim3: #6c757d; }
      #ta-set .hd { cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; }
      #ta-set .hd input { user-select: text; -webkit-user-select: text; cursor: text; }
      #ta-set .hd .tt, #ta-set .ph b, #ta-set .card .ctt, #ta-set .card .ctt.big { font-family: var(--hfont, "Istok Web", "Open Sans", system-ui, sans-serif); font-weight: 700; }
      #ta-set .hd .tt { font-size: 20px; } #ta-set .ph > div > b { font-size: 24px; line-height: 1.2; }
      #ta-set.moving { opacity: .92; }
      #ta-set .card .ctt { color: var(--strong); font-size: 17px; line-height: 1.3; letter-spacing: 0; text-transform: none; padding: 12px 0 4px; }
      #ta-set .card .ctt.big { font-size: 15px; }
      #ta-set .card, #ta-set .tokeys, #ta-set .banner { border-radius: 6px; border-color: var(--line2); }
      #ta-set .page:not([data-page="keys"]) .card { background: transparent; border: 0; padding: 0; }
      #ta-set .sl .cat { font-size: 12.5px; font-weight: 700; letter-spacing: 0; text-transform: none; padding-top: 14px; }
      #ta-set .sl a, #ta-set select, #ta-set input.tx, #ta-set input.nm, #ta-set .hd input, #ta-set input.key, #ta-set .btn1, #ta-set .btn2, #ta-set .ktabs button { border-radius: var(--r); }
      #ta-set select, #ta-set input.tx, #ta-set input.nm { font-size: 14px; padding: 5px 9px; }
      #ta-set .row .lb .hp, #ta-set .note, #ta-set .ph .ds, #ta-set .row .lb .cl { font-size: 13px; } #ta-set .row .lb .hp { color: var(--dim); }
      #ta-set .seg, #ta-set .ph .kview { border: 1px solid var(--line2); border-radius: var(--r); background: var(--field); }
      #ta-set .seg button, #ta-set .kview button { font-size: 13px; padding: 5px 11px; }
      #ta-set .seg button.on, #ta-set .ph .kview button.on, #ta-set .btn1 { background: var(--pri, #0d6efd); color: var(--prit, #fff); }
      #ta-set .btn1 { border: 1px solid var(--pri, #0d6efd); font-size: 14px; font-weight: 400; padding: 6px 13px; }
      #ta-set .btn2, #ta-set .btn1.lk { background: var(--card); border: 1px solid var(--line2); color: var(--text); font-size: 13px; font-weight: 400; }
      #ta-set .btn1.lk { font-size: 14px; } #ta-set .btn2:hover, #ta-set .btn1.lk:hover { background: var(--sel); filter: none; }
      #ta-set .btn2.ask { background: #dc3545; border-color: #dc3545; color: #fff; }
      #ta-set .btn1:disabled { opacity: .65; cursor: default; filter: none; }
      #ta-set .ktabs button { background: var(--card); } #ta-set .ktabs button.on { background: var(--sel); border-color: var(--dim2); }
      #ta-set .ktabs button .dot { margin-right: 6px; }
      #ta-set .ktabs.sub2 { margin: -4px 0 10px; padding-left: 10px; border-left: 3px solid var(--line2); }
      #ta-set .ktabs em { background: #198754; }
      /* tick boxes: the browser's own, in front of the text, like on the site */
      #ta-set .sw { width: 16px; height: 16px; } #ta-set .sw span { display: none; }
      #ta-set .sw input { opacity: 1; position: static; display: block; width: 16px; height: 16px; accent-color: auto; } #ta-set:not(.light) .sw input { color-scheme: dark; }
      #ta-set .row:has(.sw) { flex-wrap: nowrap; align-items: flex-start; gap: 9px; padding: 4px 0; }
      #ta-set .row:has(.sw) .ct { display: contents; } #ta-set .row:has(.sw) .sw { order: -1; margin-top: 2.5px; }
      #ta-set .page:not([data-page="keys"]) .row:not(.kl) + .row { border-top: 0; }
      /* other settings: the control next to its text, not at the far edge */
      #ta-set .page:not([data-page="keys"]) .row:not(.kl):not(:has(.sw)) { padding: 6px 0; }
      #ta-set .page:not([data-page="keys"]) .row:not(.kl):not(:has(.sw)) .lb { flex: 0 1 300px; } #ta-set .page:not([data-page="keys"]) .row:not(.kl):not(:has(.sw)) .ct { margin-left: 0; }
      #ta-set .page[data-page="status"] .row .lb { flex: 1 1 260px !important; } #ta-set .page[data-page="status"] .row { border-bottom: 1px solid var(--line); }
      #ta-set .nv { min-width: 0; text-align: left; font-size: 13px; }
      #ta-set .note.prs { padding: 4px 0; font: 12px/1.4 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; }
      #ta-set .page:not([data-page="keys"]) .row:has(.sw) { cursor: pointer; }
      #ta-set .page:not([data-page="keys"]) .row:has(.sw):hover { background: var(--acc-bg); box-shadow: -8px 0 0 var(--acc-bg), 8px 0 0 var(--acc-bg); }
      @container tapane (max-width: 600px) { #ta-set .klists { grid-template-columns: minmax(0, 1fr); } }
      @container taset (max-width: 700px) { #ta-set .sl { flex-basis: 160px; } #ta-set .hd .tt { width: auto; } }
      #ta-set .rz { position: absolute; z-index: 5; touch-action: none; }
      #ta-set .rz-l, #ta-set .rz-r { top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; } #ta-set .rz-l { left: 0; } #ta-set .rz-r { right: 0; }
      #ta-set .rz-t, #ta-set .rz-b { left: 12px; right: 12px; height: 6px; cursor: ns-resize; } #ta-set .rz-t { top: 0; } #ta-set .rz-b { bottom: 0; }
      #ta-set .rz-tl, #ta-set .rz-tr, #ta-set .rz-bl, #ta-set .rz-br { width: 14px; height: 14px; }
      #ta-set .rz-tl { left: 0; top: 0; cursor: nwse-resize; } #ta-set .rz-tr { right: 0; top: 0; cursor: nesw-resize; } #ta-set .rz-bl { left: 0; bottom: 0; cursor: nesw-resize; }
      #ta-set .rz-br { right: 0; bottom: 0; cursor: nwse-resize; background: linear-gradient(135deg, transparent 50%, var(--dim3) 50%, var(--dim3) 58%, transparent 58%, transparent 70%, var(--dim3) 70%, var(--dim3) 78%, transparent 78%); }
      #ta-set .kview { display: inline-flex; flex: 0 0 auto !important; overflow: hidden; }
      #ta-set .kview button { background: transparent; color: var(--text2); border: 0; padding: 5px 11px; font-size: 12px; cursor: pointer; }
      #ta-set .ktabs em { margin-left: 6px; font-style: normal; font-size: 10.5px; font-weight: 700; color: #fff; background: #2b8a3e; border-radius: 6px; padding: 1px 5px; }
      #ta-set .klist .ng .sub { display: flex; align-items: center; gap: 7px; color: var(--text2); font-size: 12.5px; padding: 10px 0 4px; }
      #ta-set .klist .ng .who { display: none; }
      #ta-set .lyoff { display: none !important; }
      #ta-set .row .lb .cl.ok { color: var(--dim2); }
      #ta-set .pinb { display: none; }
      #ta-set .lv .klists { grid-template-columns: minmax(0, 1fr); }
      #ta-set .lv .gr { display: none; }
      #ta-set .lv .row.act { cursor: default; }
      #ta-set .lv .who { width: 118px; }
      @container tapane (max-width: 460px) {
        #ta-set .ph { flex-wrap: wrap; } #ta-set .ph > div:first-child { flex: 1 1 100%; }
        #ta-set .row.kl, #ta-set .lv .row.kl { flex-wrap: wrap; row-gap: 2px; } #ta-set .row.kl .lb { flex: 1 1 100px; }
        #ta-set .row.kl .who { order: 5; flex: 1 1 100%; width: auto; padding-left: 116px; } #ta-set .row .lb .sc { margin-left: 0; margin-right: 4px; }
        #ta-set .kbd .k { font-size: 9px; border-bottom-width: 2px; } #ta-set .kbd .k i, #ta-set .kbd .k u { display: none; }
      }
      @container taset (max-width: 480px) {
        #ta-set .bd { flex-direction: column; } #ta-set .pane { padding: 12px 10px 20px; min-height: 0; }
        #ta-set .sl { flex: 0 0 auto; display: flex; gap: 2px; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); padding: 6px 8px; }
        #ta-set .sl a { white-space: nowrap; flex: 0 0 auto; margin: 0 !important; min-height: 40px; } #ta-set .sl .cat, #ta-set .sl .sep { display: none; }
        #ta-set .kmap { position: static; }
      }
      @container tapane (min-width: 520px) { #ta-set .lv .pinb { display: inline-block; flex: none; width: 88px; background: transparent; border: 0; color: var(--dim2); font-size: 11.5px; text-align: left; cursor: pointer; padding: 0; } #ta-set .lv .pinb.on { color: var(--strong); } }
      /* v0.6.0: the touch action bar and its sheet */
      #ta-set-bar, #ta-set-sheet { --bg: #23272b; --field: #2b3035; --line: #3d444b; --text: #f1f3f5; --dim: #868e96; font: 13px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      #ta-set-bar.light, #ta-set-sheet.light { --bg: #fff; --field: #f1f3f5; --line: #ced4da; --text: #212529; --dim: #6c757d; }
      #ta-set-bar { position: fixed; z-index: 10070; left: 50%; bottom: max(10px, env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; gap: 6px; padding: 6px;
        background: var(--bg); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 6px 24px rgba(0,0,0,.35); max-width: calc(100vw - 16px); overflow-x: auto; touch-action: manipulation; }
      #ta-set-bar .ab, #ta-set-bar .more, #ta-set-sheet .ab { min-width: 56px; min-height: 48px; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
        background: var(--field); color: var(--text); border: 1px solid var(--line); border-top: 3px solid var(--c, var(--line)); border-radius: 10px; padding: 4px 10px; font: 600 12px/1.1 inherit; cursor: pointer;
        user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
      #ta-set-bar .ab:active, #ta-set-sheet .ab:active { filter: brightness(1.2); }
      #ta-set-bar .more { border-top-color: var(--line); color: var(--dim); }
      #ta-set-sheet { position: fixed; z-index: 10071; left: 0; right: 0; bottom: 0; max-height: 60vh; display: flex; flex-direction: column; gap: 8px; padding: 6px 14px max(14px, env(safe-area-inset-bottom));
        background: var(--bg); color: var(--text); border-top: 1px solid var(--line); border-radius: 16px 16px 0 0; box-shadow: 0 -10px 30px rgba(0,0,0,.45); }
      #ta-set-sheet .grip { align-self: center; width: 40px; height: 4px; border-radius: 2px; background: var(--line); }
      #ta-set-sheet .st { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
      #ta-set-sheet .st span { color: var(--dim); font-size: 11.5px; flex: 1; }
      #ta-set-sheet .x { background: transparent; border: 0; color: var(--dim); font-size: 24px; line-height: 1; min-width: 44px; min-height: 44px; cursor: pointer; }
      #ta-set-sheet input { background: var(--field); color: var(--text); border: 1px solid var(--line); border-radius: 9px; padding: 9px 10px; font: inherit; font-size: 16px; }
      #ta-set-sheet .sb { overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-bottom: 4px; }
      #ta-set-sheet .sh { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--dim); margin-bottom: 6px; }
      #ta-set-sheet .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
      #ta-set-sheet .sl2 { display: flex; flex-wrap: wrap; gap: 6px; }
      #ta-set-sheet .ab { flex-direction: row; min-height: 44px; border-top-width: 1px; border-left: 3px solid var(--c, var(--line)); }
      #ta-set-sheet .ab.pin { outline: 2px solid var(--c); outline-offset: -2px; }
      #ta-set-sheet .ab small { font-weight: 400; color: var(--dim); font-size: 10.5px; }
      #ta-set-sheet .sn { color: var(--dim); padding: 10px 0; }
    `;
    (document.head || document.documentElement).appendChild(s);
  }

  // ---------------------------------------------------------------------------
  // the button
  // ---------------------------------------------------------------------------
  const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  // where it goes (setting 'place'):
  //   nav     a menu entry in the site's top menu (Games, Maps, ... Profile, Logout),
  //           before Logout; where there is no such menu (beta), as 'bar'
  //   bar     with the game's own buttons: classic after "Toggle Side Bar" (and the
  //           buttons other scripts put next to it), beta at the end of the button
  //           column (#game-menu); the floating corner button if neither is there
  //   corner  a small floating gear in a corner of the page
  //   hidden  no button, only the hotkey (falls back to the corner without a key)
  let btn = null, btnSig = '';
  const T0 = Date.now();
  function gameSpot() {
    const toggle = document.querySelector('button[onclick*="toggleSidePanel"], button[title="Toggle Side Bar"]');
    if (toggle && toggle.parentNode) {
      let ref = toggle;
      while (ref.nextElementSibling && ref.nextElementSibling.tagName === 'BUTTON' && ref.nextElementSibling !== btn) ref = ref.nextElementSibling;
      return { kind: 'classic', ref };
    }
    const menu = document.getElementById('game-menu');
    if (menu) return { kind: 'beta', menu };
    return null;
  }
  // the site's top menu: the Logout link (or Profile), its <li> if it has one
  function navSpot() {
    const links = Array.from(document.querySelectorAll('nav a, .navbar a, header a, .nav a'));
    const txt = (a) => (a.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const out = links.find((a) => /^log ?out$/.test(txt(a)) || /logout/i.test(a.getAttribute('href') || ''));
    const ref = out || links.find((a) => txt(a) === 'profile');
    if (!ref || ref === btn || (btn && btn.contains(ref))) return null;
    const li = ref.closest('li');
    return { kind: 'nav', ref, li: li && li.parentNode ? li : null, before: !!out };
  }
  const word = () => esc((own.word || '').trim() || 'Settings');
  function buttonInner(kind) {
    const look = own.look || 'word';
    if (kind === 'nav') return (look !== 'word' ? GEAR : '') + (look !== 'icon' ? '<span>' + word() + '</span>' : '');
    if (kind === 'classic') return (look !== 'word' ? GEAR : '') + (look !== 'icon' ? '<span>' + word() + '</span>' : '');
    if (kind === 'beta') return (look !== 'word' ? GEAR : '') + (look !== 'icon' ? '<span class="w">' + word() + '</span>' : '');
    return GEAR;
  }
  function placeButton() {
    if (!document.body) return;
    let want = own.place || 'nav';
    if (want === 'hidden' && !own.key) want = 'corner';
    // on the same spot as now: keep it (the menu link search would find our own entry's neighbours again)
    let spot = null;
    if (want === 'nav') spot = (btn && btn.isConnected && btnSig.startsWith('nav|')) ? { kind: 'nav', keep: true } : navSpot();
    if (want === 'bar' || (want === 'nav' && !spot)) spot = gameSpot();
    // the page's menu and buttons may come late: wait a few seconds before the corner fallback
    if ((want === 'bar' || want === 'nav') && !spot && Date.now() - T0 < 6000 && !(btn && btn.isConnected)) return;
    let kind = want === 'hidden' ? 'hidden' : spot ? spot.kind : 'corner';
    if (spot && spot.keep && [kind, own.look, own.word, own.corner, own.key].join('|') !== btnSig) {
      // the look changed: take our entry out and find the menu again
      if (btn) btn.remove();
      btn = null;
      spot = navSpot() || gameSpot();
      kind = spot ? spot.kind : 'corner';
    }
    const sig = [kind, own.look, own.word, own.corner, own.key].join('|');
    if (sig === btnSig && (kind === 'hidden' || (btn && btn.isConnected))) return;
    if (btn) btn.remove();
    btn = null; btnSig = sig;
    if (kind === 'hidden') return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'ta-set-btn';
    b.title = 'Script settings' + (own.key ? ' (' + codeLabel(own.key) + ')' : '');
    b.setAttribute('aria-label', 'Script settings');
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) b.addEventListener(t, (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggle(); });
    b.innerHTML = buttonInner(kind);
    if (kind === 'nav') {
      // a link like its neighbours: same classes, minus active / dropdown
      const clean = (c) => String(c || '').split(/\s+/).filter((x) => x && !/^(active|show|dropdown|dropdown-toggle|disabled)$/.test(x)).join(' ');
      const a = document.createElement('a');
      a.href = '#'; a.setAttribute('role', 'button');
      a.className = clean(spot.ref.className) + ' ta-set-nl';
      a.innerHTML = b.innerHTML; a.title = b.title; a.setAttribute('aria-label', 'Script settings');
      a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggle(); });
      let node = a;
      if (spot.li) {
        node = document.createElement('li');
        node.className = clean(spot.li.className);
        node.appendChild(a);
        spot.li.insertAdjacentElement(spot.before ? 'beforebegin' : 'afterend', node);
      } else spot.ref.insertAdjacentElement(spot.before ? 'beforebegin' : 'afterend', a);
      node.id = 'ta-set-btn'; node.classList.add('ta-set-nv');
      if (win) node.classList.add('on');
      btn = node;
      return;
    }
    if (kind === 'classic') {
      b.className = 'btn btn-sm border mb-2 ms-1 ta-set-tb';
      spot.ref.insertAdjacentElement('afterend', b);
    } else if (kind === 'beta') {
      b.className = 'mb-2 px-3 btn bg-light border d-block pe-auto ta-set-mb' + ((own.look || 'both') === 'icon' ? '' : ' wd');
      spot.menu.appendChild(b);
    } else {
      b.className = 'ta-set-fl';
      const c = own.corner || 'bl', m = '10px';
      b.style.top = c[0] === 't' ? m : 'auto';
      b.style.bottom = c[0] === 'b' ? m : 'auto';
      b.style.left = c[1] === 'l' ? m : 'auto';
      b.style.right = c[1] === 'r' ? m : 'auto';
      document.body.appendChild(b);
    }
    if (win) b.classList.add('on');
    btn = b;
  }
  function addButton() { placeButton(); setInterval(placeButton, 1000); }

  // ---------------------------------------------------------------------------
  // the window: a side list (Hotkeys, the scripts by group, theme, backup, this
  // window) and one page at a time. All pages are built at once and the others
  // hidden, so every option's row is always in the page (tests and sync find them).
  // ---------------------------------------------------------------------------
  let win = null, back = null, filter = '', recording = null, resetAsk = null, keyFocus = null, hintCode = null, drag = null, importing = null, flashMsg = null;
  let cur = own.page || '';

  // groups in the side list: the script's own `category`, else a guess from its name
  const CAT_ORDER = ['Playing', 'Information', 'Replays', 'Other'];
  function categoryOf(d) {
    if (d.category) return String(d.category);
    const n = String(d.name || d.id).toLowerCase();
    if (/plan mode|quick actions|radial build|bulk move|direct attack/.test(n)) return 'Playing';
    if (/action preview|player stats|mini-?map|chat tiles/.test(n)) return 'Information';
    if (/replay|time-?lapse|nuke|concede/.test(n)) return 'Replays';
    return 'Other';
  }
  // colours for the scripts on the keyboard map
  const PALETTE = ['#4dabf7', '#ff922b', '#51cf66', '#cc5de8', '#ffd43b', '#22b8cf', '#f06595', '#94d82d', '#845ef7', '#20c997', '#fab005', '#ff8787'];
  // colour-blind modes: Okabe–Ito (readable with every kind of colour blindness); the keys also carry numbers
  const PALETTE_CVD = ['#56B4E9', '#E69F00', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#999999', '#ffffff', '#6a3d9a'];

  // what goes on the Hotkeys page: hotkey options, modifier choices (Shift / Alt / Ctrl / Meta),
  // everything under a heading called Keys / Hotkeys; `hotkeys: true / false` on an option decides
  const MOD_WORD = /^(shift|alt|ctrl|control|meta|cmd|command|option|win|⇧|⌥|⌘)\b/i;
  const KEY_HEAD = /^(hot)?keys?\b|^keyboard/i;
  function isKeyOpt(o, head) {
    if (o.hotkeys === true) return true;
    if (o.hotkeys === false) return false;
    if (o.type === 'hotkey') return true;
    if (head && KEY_HEAD.test(head)) return true;
    if (o.type === 'choice') { const ch = choiceList(o); return ch.length > 1 && ch.every((c) => MOD_WORD.test(String(c.label).trim()) || MOD_WORD.test(String(c.value))); }
    return false;
  }
  // a script's options in groups: [{ title, opts: [{ o, keys }] }] (title = its heading)
  function groupsOf(d) {
    const out = [{ title: '', opts: [] }];
    for (const o of d.options) {
      if (o.type === 'heading') { out.push({ title: o.label || '', opts: [] }); continue; }
      const g = out[out.length - 1];
      g.opts.push({ o, keys: isKeyOpt(o, g.title) });
    }
    return out;
  }
  const scriptIds = () => order.filter((id) => reg.has(id) && !INTERNAL.includes(id));
  const allIds = () => scriptIds().concat(INTERNAL.filter((id) => reg.has(id)));
  const offIds = () => offList.filter((id) => !reg.has(id) && known[id]);
  const keyCount = (id) => groupsOf(reg.get(id)).reduce((n, g) => n + g.opts.filter((x) => x.keys).length, 0);
  const plainCount = (id) => groupsOf(reg.get(id)).reduce((n, g) => n + g.opts.filter((x) => !x.keys).length, 0);
  const isOff = (id) => offList.includes(id);
  function setOff(id, off) {
    offList = offList.filter((x) => x !== id);
    if (off) offList.push(id);
    writeJson(OFF_KEY, offList);
  }

  function open(page) {
    if (!win) {
      addStyle();
      back = document.createElement('div'); back.id = 'ta-set-back';
      back.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        // just beside the edge (reaching for a corner to resize): not a click outside
        const r = win.getBoundingClientRect(), m = 14;
        if (e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m) return;
        close();
      });
      win = document.createElement('div'); win.id = 'ta-set';
      win.setAttribute('role', 'dialog'); win.setAttribute('aria-label', 'Script settings');
      // the game (canvas clicks, Bulk Move's selection, Phaser input) must not see these
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu', 'wheel']) {
        win.addEventListener(t, (e) => e.stopPropagation());
      }
      win.innerHTML = '<div class="hd"><span class="tt">Settings</span><input type="search" class="q" placeholder="Search all scripts" aria-label="Search options">' +
        '<button type="button" class="x" title="Close (Esc)" aria-label="Close">×</button></div>' +
        '<div class="bd"><div class="sl" role="navigation"></div><div class="pane"></div></div>' +
        ['l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br'].map((d) => `<div class="rz rz-${d}" data-rz="${d}" title="Drag to resize, double-click for the normal size"></div>`).join('');
      wireResize(); wireMove();
      win.querySelector('.x').addEventListener('click', close);
      const q = win.querySelector('.q');
      q.value = filter;
      q.addEventListener('input', () => { filter = q.value; showPage(); });
      win.querySelector('.sl').addEventListener('click', (e) => {
        const a = e.target.closest('a[data-go]');
        if (!a) return;
        if (filter) { filter = ''; q.value = ''; }
        go(a.dataset.go);
      });
      win.classList.toggle('light', sharedNow().theme === 'light');
      siteLook(win);
      win.classList.toggle('mono', sharedNow().colorblind === 'mono');
      win.classList.toggle('cvd', ['red-green', 'blue-yellow'].includes(sharedNow().colorblind));
      win.dataset.cb = sharedNow().colorblind;
      wire(win.querySelector('.pane'));
      document.body.appendChild(back);
      document.body.appendChild(win);
      sizeWin();
      if (btn) btn.classList.add('on');
      render();
    }
    if (page) go(page);
  }
  function close() {
    recording = null; resetAsk = null; keyFocus = null; drag = null; importing = null; flashMsg = null;
    if (win) win.remove();
    if (back) back.remove();
    win = null; back = null;
    if (btn) btn.classList.remove('on');
  }
  function toggle() { if (win) close(); else open(); }
  // size and place: dragged at an edge or corner / by the title bar, remembered;
  // double-click there = normal size / back to the middle. own.pos = offset of its middle.
  function sizeWin() {
    if (!win) return;
    const z = own.size;
    win.style.width = z && z.w ? `min(${z.w}px, calc(100vw - 24px))` : '';
    win.style.height = z && z.h ? `min(${z.h}px, calc(100vh - 24px))` : '';
    placeWin();
  }
  function placeWin() {
    if (!win) return;
    const p = own.pos, W = win.offsetWidth, H = win.offsetHeight;
    if (!p || !W || innerWidth < 600) { win.style.transform = ''; return; }
    // the title bar always stays within reach
    const keep = 160, x = Math.max(-(innerWidth + W) / 2 + keep, Math.min((innerWidth + W) / 2 - keep, p.x));
    const y = Math.max((H - innerHeight) / 2, Math.min((innerHeight + H) / 2 - 50, p.y));
    win.style.transform = `translate(calc(-50% + ${Math.round(x)}px), calc(-50% + ${Math.round(y)}px))`;
  }
  // all of it on the screen again (after it grew)
  function pullIn() {
    if (!own.pos) return;
    const mx = Math.max(0, (innerWidth - win.offsetWidth) / 2 - 12), my = Math.max(0, (innerHeight - win.offsetHeight) / 2 - 12);
    own.pos = { x: Math.max(-mx, Math.min(mx, own.pos.x)), y: Math.max(-my, Math.min(my, own.pos.y)) };
    placeWin();
  }
  const middle = () => { const r = win.getBoundingClientRect(); return { x: r.left + r.width / 2 - innerWidth / 2, y: r.top + r.height / 2 - innerHeight / 2 }; };
  function wireMove() {
    const hd = win.querySelector('.hd');
    let from = null;
    hd.addEventListener('pointerdown', (e) => {
      if (e.button || innerWidth < 600 || e.target.closest('input, button')) return;
      from = { x: e.clientX, y: e.clientY, p: middle() };
      hd.setPointerCapture(e.pointerId); e.preventDefault(); win.classList.add('moving');
    });
    hd.addEventListener('pointermove', (e) => { if (from) { own.pos = { x: from.p.x + e.clientX - from.x, y: from.p.y + e.clientY - from.y }; placeWin(); } });
    const end = () => { if (from) { from = null; win.classList.remove('moving'); own.pos = middle(); saveOwn(); } };
    hd.addEventListener('pointerup', end); hd.addEventListener('pointercancel', end);
    hd.addEventListener('dblclick', (e) => { if (!e.target.closest('input, button')) { delete own.pos; saveOwn(); placeWin(); } });
  }
  w.addEventListener('resize', () => placeWin());
  function wireResize() {
    win.querySelectorAll('[data-rz]').forEach((h) => {
      const d = h.dataset.rz;
      let from = null;
      h.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        const r = win.getBoundingClientRect();
        from = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, p: middle() };
        h.setPointerCapture(e.pointerId); e.preventDefault();
      });
      h.addEventListener('pointermove', (e) => {
        if (!from) return;
        // the opposite edge stays where it is
        const sx = d.includes('l') ? -1 : d.includes('r') ? 1 : 0, sy = d[0] === 't' ? -1 : d[0] === 'b' ? 1 : 0;
        const z = Object.assign({}, own.size), p = Object.assign({}, from.p);
        if (sx) { z.w = Math.round(Math.max(Math.min(520, innerWidth - 24), Math.min(innerWidth - 24, from.w + sx * (e.clientX - from.x)))); p.x += sx * (z.w - from.w) / 2; }
        if (sy) { z.h = Math.round(Math.max(Math.min(360, innerHeight - 24), Math.min(innerHeight - 24, from.h + sy * (e.clientY - from.y)))); p.y += sy * (z.h - from.h) / 2; }
        own.pos = p;
        own.size = z; sizeWin();
      });
      const end = () => { if (from) { from = null; saveOwn(); } };
      h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
      h.addEventListener('dblclick', () => { delete own.size; sizeWin(); pullIn(); saveOwn(); });
    });
  }
  const PAGES = ['keys', 'backup', 'status'];
  const pageExists = (p) => PAGES.includes(p) || reg.has(p) || offIds().includes(p);
  // show one page; `anchor` = a script's card on the Hotkeys page
  function go(page, anchor) {
    if (!pageExists(page)) return;
    cur = page; own.page = page; saveOwn();
    keyFocus = null; recording = null;
    showPage();
    const pane = win && win.querySelector('.pane');
    if (!pane) return;
    pane.scrollTop = 0;
    if (anchor) {
      // that script's keys: All keys, its rows lit for a moment
      if (own.layer !== 'all') { own.layer = 'all'; saveOwn(); sync(); }
      const rows = [...pane.querySelectorAll('.page[data-page="keys"] .row[data-row^="' + CSS.escape(anchor) + '|"]')];
      if (rows.length) {
        const km = pane.querySelector('.kmap'), r0 = rows[0].getBoundingClientRect(), pr = pane.getBoundingClientRect();
        pane.scrollTop += r0.top - pr.top - (km ? km.offsetHeight : 0) - 8;
        rows.forEach((r) => r.classList.add('flash')); setTimeout(() => rows.forEach((r) => r.classList.remove('flash')), 1200);
      }
    }
  }
  function validPage() {
    if (pageExists(cur)) return cur;
    return scriptIds()[0] || 'look';
  }

  function controlHtml(id, o, v) {
    const da = `data-id="${esc(id)}" data-key="${esc(o.key)}"`;
    switch (o.type) {
      case 'bool':
        return `<label class="sw"><input type="checkbox" ${da}${v ? ' checked' : ''}><span></span></label>`;
      case 'number': {
        const hasRange = typeof o.min === 'number' && typeof o.max === 'number' && o.slider !== false;
        const attr = (typeof o.min === 'number' ? ` min="${o.min}"` : '') + (typeof o.max === 'number' ? ` max="${o.max}"` : '') + ` step="${o.step || 1}"`;
        const val = typeof v === 'number' ? v : (o.min || 0);
        if (hasRange) return `<input type="range" ${da}${attr} value="${esc(val)}"><span class="nv" data-nv>${esc(numText(val, o))}</span>`;
        return `<input type="number" class="nm" ${da}${attr} value="${esc(val)}">${o.unit ? `<span class="nv">${esc(o.unit)}</span>` : ''}`;
      }
      case 'choice': {
        const ch = choiceList(o);
        const idx = ch.findIndex((c) => c.value === v);
        const short = ch.length <= 4 && ch.every((c) => String(c.label).length <= 14) && o.list !== true;
        if (short) return `<div class="seg" ${da}>` + ch.map((c, i) => `<button type="button" data-i="${i}"${i === idx ? ' class="on"' : ''}>${esc(c.label)}</button>`).join('') + '</div>';
        return `<select ${da}>` + (idx < 0 ? '<option value="-1" selected>–</option>' : '') +
          ch.map((c, i) => `<option value="${i}"${i === idx ? ' selected' : ''}>${esc(c.label)}</option>`).join('') + '</select>';
      }
      case 'hotkey':
        return `<input class="key" readonly ${da} value="${esc(codeLabel(v))}" title="Click, then press a key or click one on the keyboard (Esc: keep, Backspace: no key)">` +
          `<button type="button" class="kx" data-clear="1" ${da} title="No key">×</button>`;
      case 'text':
        return `<input type="text" class="tx" ${da} value="${esc(v == null ? '' : v)}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}>`;
      case 'color':
        return `<input type="color" ${da} value="${esc(/^#[0-9a-f]{6}$/i.test(v || '') ? v : '#000000')}">`;
      case 'link':   // opens one of the script's own windows
        return `<button type="button" class="btn1 lk" ${da} data-open="1"${linkOk(o) ? '' : ' disabled'}>${esc(o.button || 'Open…')}</button>`;
      default: return '';
    }
  }
  const linkOk = (o) => (typeof o.available === 'function' ? !!safe(() => o.available(), false) : true);
  function numText(v, o) {
    const n = Number(v);
    const d = o.step && o.step < 1 ? Math.min(3, String(o.step).split('.')[1].length) : 0;
    return (isFinite(n) ? n.toFixed(d) : '–') + (o.unit ? ' ' + o.unit : '');
  }
  // a value as words (for "back to default: …")
  function valueText(o, v) {
    if (o.type === 'bool') return v ? 'on' : 'off';
    if (o.type === 'hotkey') return v ? codeLabel(v) : 'no key';
    if (o.type === 'number') return numText(v, o);
    if (o.type === 'choice') { const c = choiceList(o).find((x) => same(x.value, v)); return c ? c.label : String(v); }
    return v === '' || v == null ? '(empty)' : String(v);
  }
  function rowHtml(id, d, o, vals, cls, who) {
    const v = getPath(vals, o.key);
    const words = [d.name, o.label, o.help, o.key].join(' ').toLowerCase();
    const long = o.help && String(o.help).length > 110;
    const scope = o.type === 'hotkey' && o.scope ? `<span class="sc" title="Only works in: ${esc(o.scope)}">${esc(o.scope)}</span>` : '';
    const act = cls && /\bact\b/.test(cls);
    return `<div class="row${cls ? ' ' + cls : ''}${shown(o, vals) ? '' : ' off'}" data-row="${esc(id)}|${esc(o.key)}" data-words="${esc(words)}"${act ? ' draggable="true" title="Drag onto a key, or click the key field and press a key"' : ''}>` +
      `<div class="lb"><span class="cd" title="Changed"></span>${act ? '<span class="gr">⋮⋮</span>' : ''}${esc(o.label || o.key)}${scope}` +
      `${o.help ? `<span class="hp${long ? ' clamp' : ''}"${long ? ' title="Click to read all"' : ''}>${esc(o.help)}</span>` : ''}<span class="cl" data-cl></span></div>` +
      (who ? `<span class="who"><span class="dot" style="background:${colourOf(id)}"></span>${esc(who)}</span>` : '') +
      `<div class="ct"><button type="button" class="rd" data-rdef="1" data-id="${esc(id)}" data-key="${esc(o.key)}">↺</button>${controlHtml(id, o, v)}</div></div>`;
  }

  // ---- a script's page ----------------------------------------------------------
  function scriptPage(id) {
    const d = reg.get(id), vals = valuesOf(id), kc = keyCount(id);
    let html = `<div class="page" data-page="${esc(id)}"><section data-id="${esc(id)}">` +
      `<div class="ph"><div><b>${esc(d.name || id)}</b>${d.version ? `<small>v${esc(d.version)}</small>` : ''}<span class="chg" data-chg="${esc(id)}"></span>` +
      (d.description ? `<div class="ds">${esc(d.description)}</div>` : '') + '</div>' +
      (typeof d.reset === 'function' ? `<button type="button" class="btn2" data-reset="${esc(id)}">${resetAsk === id ? 'Reset all? Click again' : 'Reset to defaults'}</button>` : '') + '</div>';
    if (d.canTurnOff && !INTERNAL.includes(id)) {
      html += `<div class="card" data-nosearch><div class="row"><div class="lb"><b>Script on</b><span class="hp">Off: it does nothing from the next page load on, and its keys are free again.</span></div>` +
        `<div class="ct"><label class="sw"><input type="checkbox" data-onoff="${esc(id)}"${isOff(id) ? '' : ' checked'}><span></span></label></div></div></div>` +
        (isOff(id) ? `<div class="banner"><span><b>Turned off.</b> It stops when you reload the page.</span><button type="button" class="btn1" data-reload="1">Reload now</button></div>` : '');
    }
    for (const g of groupsOf(d)) {
      const opts = g.opts.filter((x) => !x.keys);
      if (!opts.length) continue;
      html += `<div class="card">${g.title ? `<div class="ctt">${esc(g.title)}</div>` : ''}` + opts.map((x) => rowHtml(id, d, x.o, vals)).join('') + '</div>';
    }
    if (id === 'look') html += lookFollowers();
    if (!plainCount(id) && !kc) html += '<div class="empty">This script has no options.</div>';
    if (kc) {
      html += `<button type="button" class="tokeys" data-tokeys="${esc(id)}"><span class="kb">⌨</span><span><b>${kc} key${kc === 1 ? '' : 's'}</b> ` +
        `${plainCount(id) ? 'are' : 'is all there is,'} on the Hotkeys page, with every other script's keys</span><span class="ar">›</span></button>`;
    }
    return html + '</section></div>';
  }
  // a turned-off script that isn't running: only its name and the switch back on
  function offPage(id) {
    const k = known[id] || {};
    return `<div class="page" data-page="${esc(id)}"><div class="ph"><div><b>${esc(k.name || id)}</b>${k.version ? `<small>v${esc(k.version)}</small>` : ''}` +
      '<div class="ds">Turned off: it isn\'t running on this page, so its settings and keys aren\'t shown.</div></div></div>' +
      `<div class="card"><div class="row"><div class="lb"><b>Script on</b><span class="hp">${isOff(id) ? 'Turn it on, then reload the page.' : 'On from the next page load.'}</span></div>` +
      `<div class="ct"><label class="sw"><input type="checkbox" data-onoff="${esc(id)}"${isOff(id) ? '' : ' checked'}><span></span></label></div></div></div>` +
      (!isOff(id) ? '<div class="banner"><span><b>Turned on.</b> It starts when you reload the page.</span><button type="button" class="btn1" data-reload="1">Reload now</button></div>' : '') + '</div>';
  }
  // the theme page: which scripts follow it
  function lookFollowers() {
    const f = scriptIds().filter((id) => Array.isArray(reg.get(id).uses) && reg.get(id).uses.length);
    return '<div class="card" data-nosearch><div class="ctt">Followed by</div>' +
      (f.length ? '<div class="follow">' + f.map((id) => `<span title="${esc(reg.get(id).uses.join(', '))}">${esc(reg.get(id).name || id)}</span>`).join('') + '</div>'
        : '<div class="note">No script on this page follows these yet. A script follows them once it listens to <code>ta-settings:shared</code> (see settings.md).</div>') + '</div>';
  }

  // ---- the Hotkeys page: the keyboard on top, every action under it --------------
  const KB_BASE = [
    ['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'],
    ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'],
    ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
    ['Space'],
  ];
  // an ISO keyboard (German, French, UK …) has one more key left of Z
  const kbRows = () => ((layout && layout.has('IntlBackslash')) || learned.IntlBackslash) ? KB_BASE.map((r, i) => (i === 3 ? ['IntlBackslash'].concat(r) : r)) : KB_BASE;
  function keyUses() {
    // every hotkey value: { id, key, label, scope, code (without modifiers), mods, value }
    const out = [];
    for (const id of allIds()) {
      const d = reg.get(id), vals = valuesOf(id);
      for (const g of groupsOf(d)) for (const x of g.opts) {
        if (x.o.type !== 'hotkey' || !shown(x.o, vals)) continue;
        const v = getPath(vals, x.o.key);
        if (!v) continue;
        const parts = String(v).split('+');
        out.push({ id, key: x.o.key, label: (d.name || id) + ' › ' + (x.o.label || x.o.key), scope: x.o.scope || null, layer: x.o.scope ? 's:' + x.o.scope : 'always', code: parts.pop(), mods: parts, value: v });
      }
    }
    return out;
  }
  function colourOf(id) {
    const i = scriptIds().indexOf(id), P = sharedNow().colorblind === 'off' ? PALETTE : PALETTE_CVD;
    return i < 0 ? '#adb5bd' : P[i % P.length];
  }
  // the Hotkeys page as keyboard + lists, or as a table only (phones, other input devices)
  const touchOnly = () => !!(w.matchMedia && w.matchMedia('(pointer: coarse)').matches);
  const listView = () => own.keyview === 'list' || (own.keyview !== 'board' && touchOnly());
  // the layers of the Hotkeys page: All, Always (keys without a scope), one per scope
  const TABS_FLAT = 4;   // up to this many situations: one row of tabs; more: one tab per script, its situations in a second row
  function layersNow() {
    const by = new Map();   // script id -> its situations
    for (const id of allIds()) for (const o of reg.get(id).options) if (o.type === 'hotkey' && o.scope) {
      if (!by.has(id)) by.set(id, []);
      if (!by.get(id).includes(o.scope)) by.get(id).push(o.scope);
    }
    const tab = (id, sc) => ({ id: 's:' + sc, n: scopeLabel(sc), on: scopeInfo(reg.get(id), sc).on });
    const top = [{ id: 'all', n: 'All keys' }, { id: 'always', n: 'Always' }];
    const scopes = [...by].reduce((n, x) => n + x[1].length, 0);
    if (scopes <= TABS_FLAT) {
      const seen = new Set();
      for (const [id, list] of by) for (const sc of list) if (!seen.has(sc)) { seen.add(sc); top.push(tab(id, sc)); }
      return { top, sub: [], ids: top.map((x) => x.id) };
    }
    const cur = own.layer || 'all', ids = top.map((x) => x.id);
    let sub = [];
    for (const [id, list] of by) {
      const tabs = list.map((sc) => tab(id, sc)), here = cur === 'p:' + id || tabs.some((x) => x.id === cur);
      top.push({ id: 'p:' + id, n: reg.get(id).name || id, on: tabs.some((x) => x.on), open: here, dot: colourOf(id) });
      ids.push('p:' + id, ...tabs.map((x) => x.id));
      if (here) sub = [{ id: 'p:' + id, n: 'All its situations' }].concat(tabs);
    }
    return { top, sub, ids };
  }
  // the chosen tab, if it still exists (a script may be gone)
  function curLayer() { const l = own.layer || 'all'; return l === 'all' || layersNow().ids.includes(l) ? l : 'all'; }
  const inTab = (layer, id, l) => layer === 'all' || l === layer || (layer === 'p:' + id && l !== 'always');
  const layerOf = (o) => (o.scope ? 's:' + o.scope : 'always');
  // a key's place on the keyboard, for the list's order (letters by keyboard row, then the others)
  function keyOrder(v) {
    if (!v) return 1e6;
    const parts = String(v).split('+'), code = parts.pop(), flat = [].concat(...kbRows());
    const i = flat.indexOf(code);
    return (i < 0 ? 900 + code.charCodeAt(0) : i) * 10 + parts.length;
  }
  function keyboardHtml() {
    const layer = curLayer();
    const uses = keyUses(), cl = clashes(), rows = kbRows(), mono = sharedNow().colorblind !== 'off';   // numbers on the keys in every colour-blind mode
    const onMap = new Set([].concat(...rows));
    const by = new Map();
    for (const u of uses) { if (!by.has(u.code)) by.set(u.code, []); by.get(u.code).push(u); }
    // in a scoped layer, keys that always work show faded; keys of other layers don't show
    const inLayer = (u) => inTab(layer, u.id, u.layer);
    const faded = (u) => /^[sp]:/.test(layer) && u.layer === 'always';
    const cov = covered();
    const gone = (u) => layer.startsWith('s:') && (cov.get(u.id + '|' + u.key) || []).some((c) => 's:' + c.scope === layer);
    const cell = (code) => {
      const all = by.get(code) || [], us = all.filter((u) => inLayer(u) || (faded(u) && !gone(u))), lit = us.filter(inLayer);
      const ids = [...new Set(us.map((u) => u.id))];
      const bad = us.some((u) => cl.has(u.id + '|' + u.key));
      let bg = '';
      if (ids.length === 1) bg = `background:${colourOf(ids[0])};`;
      else if (ids.length > 1) bg = `background:linear-gradient(135deg,${ids.map((id, i) => `${colourOf(id)} ${(i * 100 / ids.length).toFixed(0)}% ${((i + 1) * 100 / ids.length).toFixed(0)}%`).join(',')});`;
      const mods = [...new Set([].concat(...us.map((u) => u.mods)))].map((m) => ({ Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }[m] || m)).join('');
      const tip = us.length ? us.map((u) => (u.mods.length ? u.mods.join('+') + '+' : '') + keyName(u.code) + ': ' + u.label + (u.scope ? ' (' + scopeLabel(u.scope) + ')' : '')).join('\n') +
        (us.length === 1 ? '\nDrag it onto another key to move it, off the keyboard to clear it.' : '') : keyName(code) + ': free – drop an action here';
      return `<button type="button" class="k${us.length ? ' used' : ''}${us.length && !lit.length ? ' fade' : ''}${bad ? ' bad' : ''}${keyFocus === code ? ' sel' : ''}${hintCode === code ? ' hint' : ''}${code === 'Space' ? ' sp' : ''}" ` +
        `data-kcode="${esc(code)}" style="${bg}" title="${esc(tip)}"${us.length === 1 ? ' draggable="true"' : ''}>` +
        `${esc(keyName(code))}${us.length > 1 ? `<i>${us.length}</i>` : ''}${mods ? `<u>${esc(mods)}</u>` : ''}` +
        (mono && ids.length ? `<b class="sn">${ids.map((id) => scriptIds().indexOf(id) + 1 || '•').join('')}</b>` : '') + '</button>';
    };
    const pad = (i) => (rows[3][0] === 'IntlBackslash' ? [0, 0.37, 0.58, 0.2, 3.16] : [0, 0.37, 0.58, 0.95, 3.16])[i];
    const tabs = layersNow();
    const tabHtml = (l, isSub) => {
      const n = uses.filter((u) => inTab(l.id, u.id, u.layer)).length, on = l.id === layer || (l.open && !isSub);
      return `<button type="button" data-layer="${esc(l.id)}"${on ? ' class="on"' : ''}>${l.dot ? `<span class="dot" style="background:${l.dot}"></span>` : ''}${esc(l.n)}<small>${n}</small>${l.on ? '<em title="This situation is on right now">now</em>' : ''}</button>`;
    };
    let html = '<div class="ktabs">' + tabs.top.map((l) => tabHtml(l)).join('') + '</div>' +
      (tabs.sub.length ? '<div class="ktabs sub2">' + tabs.sub.map((l) => tabHtml(l, true)).join('') + '</div>' : '');
    if (listView()) html += '';
    else html += '<div class="kbd">' + rows.map((r, i) => `<div class="kr" style="padding-left:calc(var(--kw) * ${pad(i)})">${r.map(cell).join('')}</div>`).join('') + '</div>';
    const others = [...by.keys()].filter((c) => !onMap.has(c) && by.get(c).some((u) => inLayer(u) || faded(u)));
    if (others.length && !listView()) html += `<div class="kother"><span>Other keys:</span>${others.map(cell).join('')}</div>`;
    const ids = [...new Set(uses.map((u) => u.id))];
    const n = new Set([...cl.keys()].map((k) => { const [id, key] = splitRow(k); return String(getPath(valuesOf(id), key)); })).size;
    html += '<div class="kfoot">' + ids.map((id) => `<a data-tokeys="${esc(id)}"><span class="sq" style="background:${colourOf(id)}">${mono ? (scriptIds().indexOf(id) + 1 || '•') : ''}</span>${esc(reg.get(id).name || id)}</a>`).join('') +
      (cl.size ? `<span class="kc">⚠ ${n} key${n === 1 ? '' : 's'} used twice: ` + [...cl.keys()].map((k) => { const [id, key] = splitRow(k); const o = optOf(id, key);
        return `<a data-tokeys="${esc(id)}">${esc((reg.get(id).name || id) + ' › ' + (o ? o.label || key : key))}</a>`; }).join(' · ') + '</span>'
        : `<span class="tip">${recording ? 'Press a key, or click one above' : (/^[sp]:/.test(layer) ? 'Faded: keys from “Always”, they work here too' : listView() ? 'Click a key field, then press the key' : 'Drag an action onto a key')}</span>`) + '</div>';
    return html;
  }
  // one action in the key list: its key first, then what it does, then whose it is
  function keyRowHtml(id, d, o, vals) {
    const v = getPath(vals, o.key);
    const words = [d.name, o.label, o.help, o.key, codeLabel(v)].join(' ').toLowerCase();
    const scope = o.scope ? `<span class="sc">${esc(scopeLabel(o.scope))}</span>` : '';
    const runs = typeof o.run === 'function' || !v ? '' : '<span class="sc own" title="The script still listens for this key itself: this window can\'t press it, and doesn\'t know the situation">own</span>';
    const pin = typeof o.run === 'function' ? `<button type="button" class="pinb" data-pin="${esc(id)}|${esc(o.key)}" title="Show it on the touch bar">☐ Touch bar</button>` : '<span class="pinb"></span>';
    return `<div class="row act kl${shown(o, vals) ? '' : ' off'}" data-row="${esc(id)}|${esc(o.key)}" data-layer="${esc(layerOf(o))}" data-words="${esc(words)}" draggable="true" ` +
      `title="Drag onto a key, or click the key field and press a key">` +
      `<div class="ct"><input class="key" readonly data-id="${esc(id)}" data-key="${esc(o.key)}" value="${esc(codeLabel(v))}" title="Click, then press a key or click one on the keyboard (Esc: keep, Backspace: no key)">` +
      `<button type="button" class="kx" data-clear="1" data-id="${esc(id)}" data-key="${esc(o.key)}" title="No key">×</button></div>` +
      `<div class="lb"><span class="cd" title="Changed"></span>${esc(o.label || o.key)}${scope}${o.hold ? '<span class="sc">hold</span>' : ''}${runs}` +
      `${o.help ? `<span class="hp clamp" title="Click to read all">${esc(o.help)}</span>` : ''}<span class="cl" data-cl></span></div>` +
      pin + `<span class="who"><span class="dot" style="background:${colourOf(id)}"></span>${esc(d.name || id)}</span>` +
      `<button type="button" class="rd" data-rdef="1" data-id="${esc(id)}" data-key="${esc(o.key)}">↺</button></div>`;
  }
  function keysPage() {
    const set = [], none = [], other = [];
    for (const id of allIds()) {
      const d = reg.get(id), vals = valuesOf(id);
      for (const g of groupsOf(d)) for (const x of g.opts) {
        if (!x.keys) continue;
        if (x.o.type !== 'hotkey') { other.push({ id, d, o: x.o, vals, g: g.title }); continue; }
        const v = getPath(vals, x.o.key);
        (v ? set : none).push({ id, d, o: x.o, vals, v });
      }
    }
    set.sort((a, b) => keyOrder(a.v) - keyOrder(b.v) || String(a.o.label).localeCompare(String(b.o.label)));
    const list = listView();
    let html = `<div class="page${list ? ' lv' : ''}" data-page="keys"><div class="ph"><div><b>Hotkeys</b><div class="ds">` +
      (list ? 'Every action of every script, by situation. To change a key: click its key field and press the new one.'
        : 'Every key of every script, by situation. To change one: drag the action onto a key, or click its key field and press a key (or click one on the keyboard). ' +
          'Drag a key off the keyboard to free it; hold Shift / Ctrl / Alt while dropping for a combination, where the action takes one.') +
      (knowsLayout() ? '' : ' Key names as on a US keyboard until this browser has seen you type (Firefox, Safari don\'t tell the layout); the keys are the same positions on yours.') + '</div></div>' +
      `<div class="kview" role="group" aria-label="View"><button type="button" data-kview="board"${list ? '' : ' class="on"'}>Keyboard</button><button type="button" data-kview="list"${list ? ' class="on"' : ''}>Table</button></div></div>` +
      '<div class="card kmap" data-kmap></div>';
    if (!set.length && !none.length && !other.length) return html + '<div class="empty">No script with keys has joined on this page.</div></div>';
    html += '<div class="klists"><div class="card klist"><div class="ctt">By key <span data-lcount></span></div>' +
      (set.map((x) => keyRowHtml(x.id, x.d, x.o, x.vals)).join('') || '') + '<div class="note" data-lempty hidden>No key in this situation yet.</div></div>' +
      '<div class="card klist none"><div class="ctt">Without a key <span data-ncount></span></div>' +
      // by script, with its name over them: without a key, nothing else says whose they are
      [...new Set(none.map((x) => x.id))].map((id) => `<div class="kgrp ng"><div class="sub"><span class="dot" style="background:${colourOf(id)}"></span>${esc(reg.get(id).name || id)}</div>` +
        none.filter((x) => x.id === id).map((x) => keyRowHtml(x.id, x.d, x.o, x.vals)).join('') + '</div>').join('') + '<div class="note" data-nempty hidden>Every action here has a key.</div></div></div>';
    if (other.length) {
      html += '<div class="card"><div class="ctt">Other key settings</div>' +
        other.map((x) => rowHtml(x.id, x.d, x.o, x.vals, 'wide', reg.get(x.id).name)).join('') + '</div>';
    }
    return html + '</div>';
  }
  // the layer tabs: show the rows of one layer (All: every row)
  function applyLayer() {
    if (!win) return;
    const layer = curLayer(), page = win.querySelector('.page[data-page="keys"]');
    if (!page) return;
    for (const list of page.querySelectorAll('.klist')) {
      let n = 0;
      for (const r of list.querySelectorAll('.row.kl')) {
        const hit = inTab(layer, splitRow(r.dataset.row)[0], r.dataset.layer);
        r.classList.toggle('lyoff', !hit);
        if (hit && !r.classList.contains('off')) n++;
      }
      list.querySelectorAll('.ng').forEach((g) => g.classList.toggle('lyoff', !g.querySelector('.row.kl:not(.lyoff):not(.off)')));
      const cnt = list.querySelector('[data-lcount], [data-ncount]'), empty = list.querySelector('[data-lempty], [data-nempty]');
      if (cnt) cnt.textContent = n ? '· ' + n : '';
      if (empty) empty.hidden = n > 0;
    }
  }

  // ---- export / import ------------------------------------------------------------
  function exportAll() {
    const scripts = {};
    for (const id of allIds()) {
      const d = reg.get(id), vals = valuesOf(id), values = {};
      for (const o of d.options) if (o.type !== 'heading') { const v = getPath(vals, o.key); if (v !== undefined) values[o.key] = v; }
      scripts[id] = { name: d.name || id, version: d.version || '', values };
    }
    // values imported earlier for scripts that weren't here since: keep them
    for (const id of Object.keys(pending)) if (!scripts[id]) scripts[id] = { name: (known[id] && known[id].name) || id, values: pending[id], pending: true };
    return { format: 'ta-settings', version: 1, exported: new Date().toISOString(), scripts, off: offList.slice() };
  }
  function download() {
    const blob = new Blob([JSON.stringify(exportAll(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tinyattack-settings-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    flashMsg = 'Saved as ' + a.download + ' (your downloads folder).';
    render();
  }
  // a parsed file: what it holds, per script
  function readImport(data) {
    if (!data || data.format !== 'ta-settings' || !data.scripts || typeof data.scripts !== 'object') return { error: "This isn't a Tiny Attack settings file." };
    const items = [];
    for (const id of Object.keys(data.scripts)) {
      const s = data.scripts[id];
      if (!s || typeof s.values !== 'object' || !s.values) continue;
      const here = reg.get(id);
      let n = Object.keys(s.values).length, ok = n;
      if (here) ok = here.options.filter((o) => o.type !== 'heading' && o.key in s.values && cleanValue(o, s.values[o.key]) !== undefined).length;
      items.push({ id, name: (here && here.name) || s.name || id, here: !!here, n, ok, values: s.values, use: true });
    }
    return { items, off: Array.isArray(data.off) ? data.off.filter((x) => typeof x === 'string') : null, useOff: Array.isArray(data.off), exported: data.exported || '' };
  }
  function importAll(data, opts) {
    const r = data && data.items ? data : readImport(data);
    if (r.error) return r;
    let n = 0, later = 0;
    for (const it of r.items) {
      if (!it.use) continue;
      if (reg.has(it.id)) n += applyValues(it.id, it.values);
      else if (!INTERNAL.includes(it.id)) { pending[it.id] = Object.assign({}, pending[it.id] || {}, it.values); later++; }
      if (it.id === 'look') tellShared();
    }
    writeJson(PENDING_KEY, pending);
    if (r.off && r.useOff && !(opts && opts.noOff)) { offList = r.off.slice(); writeJson(OFF_KEY, offList); }
    placeButton();
    return { values: n, later };
  }
  // the site's own fonts and button, read from the page: it stays the site's look when the site changes
  function siteLook(el) {
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-999px;top:0';
    box.innerHTML = '<h2>A</h2><button type="button" class="btn btn-primary">A</button><a href="#">A</a>';
    document.body.appendChild(box);
    const cs = [...box.children].map((x) => getComputedStyle(x)), css = document.body && getComputedStyle(document.body);
    // no Bootstrap here: a bare button, a browser link: keep the fallbacks
    const boot = cs[1].borderTopStyle === 'solid' && cs[1].backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(cs[1].borderTopLeftRadius) > 0;
    const v = boot ? { '--pri': cs[1].backgroundColor, '--prit': cs[1].color, '--link': cs[2].color, '--font': css.fontFamily, '--hfont': cs[0].fontFamily } : {};
    for (const k of Object.keys(v)) el.style.setProperty(k, v[k]);
    box.remove();
  }
  // ---- status: what runs, who presses the keys, the last key presses ------------------
  const pressLog = [];   // newest first: { t, combo, what }
  function logPress(combo, what) { pressLog.unshift({ t: new Date(), combo, what }); if (pressLog.length > 15) pressLog.pop(); }
  function statusData() {
    const L = w.__taLib || null;
    return {
      window: VERSION, page: location.pathname, frontend: document.getElementById('game-menu') ? 'beta' : 'classic', look: sharedNow(),
      libraries: L ? L.loaded.map((x) => ({ version: x.version, by: x.by || '', used: !!L.owner && L.owner.version === x.version })) : [],
      scripts: scriptIds().map((id) => {
        const d = reg.get(id), hk = d.options.filter((o) => o.type === 'hotkey'), via = L && L.scripts.get(id);
        return { id, name: d.name || id, version: d.version || '', library: via ? via.lib : null, keys: hk.length, pressedHere: hk.filter((o) => typeof o.run === 'function').length,
          situations: [...new Set(hk.map((o) => o.scope).filter(Boolean))].map((sc) => { const i = scopeInfo(d, sc); return { name: i.label, on: i.on }; }), follows: d.uses || [] };
      }),
      off: offIds(), conflicts: Array.from(clashes(), ([k, v]) => k + ' = ' + v.join(', ')),
      presses: pressLog.map((x) => x.t.toTimeString().slice(0, 8) + '  ' + codeLabel(x.combo) + '  ' + x.what),
    };
  }
  function statusHtml() {
    const D = statusData();
    const row = (a, b) => `<div class="row"><div class="lb">${a}</div><div class="ct">${b}</div></div>`;
    return `<div class="card"><div class="ctt">Running</div>${row('Settings window', 'v' + esc(D.window))}` +
      (D.libraries.length ? D.libraries.map((x) => row('Library' + (x.by ? ` <small>from ${esc(x.by)}</small>` : ''), 'v' + esc(x.version) + (x.used ? ' · in use' : ' · not used, a newer one is'))).join('') : row('Library', 'not installed')) + '</div>' +
      '<div class="card"><div class="ctt">Scripts</div>' + D.scripts.map((x) => row(
        `<b>${esc(x.name)}</b> ${x.version ? 'v' + esc(x.version) : ''}<span class="hp">${[x.library ? 'library v' + x.library : 'own code', x.follows.length ? 'follows ' + x.follows.join(', ') : 'doesn\'t follow the theme'].concat(x.situations.map((q) => q.name + ': ' + (q.on == null ? 'state unknown' : q.on ? 'on now' : 'off now'))).map(esc).join(' · ')}</span>`,
        !x.keys ? 'no keys' : x.pressedHere === x.keys ? `✓ ${x.keys} key${x.keys === 1 ? '' : 's'} pressed here` : x.pressedHere ? `${x.pressedHere} of ${x.keys} keys pressed here` : `listens for its ${x.keys} key${x.keys === 1 ? '' : 's'} itself`)).join('') + '</div>' +
      (D.conflicts.length ? '<div class="card"><div class="ctt">Keys used twice</div>' + D.conflicts.map((x) => `<div class="note">${esc(x)}</div>`).join('') + '</div>' : '') +
      '<div class="card"><div class="ctt">Last keys pressed in the game</div>' + (D.presses.length ? D.presses.map((x) => `<div class="note prs">${esc(x)}</div>`).join('') : '<div class="note">None yet. Close this window, press some keys in the game, come back.</div>') + '</div>';
  }
  function backupPage() {
    let html = '<div class="page" data-page="backup"><div class="ph"><div><b>Backup</b><div class="ds">All settings of all scripts in one file: to keep them, ' +
      'to move them to another browser, or to share your setup.</div></div></div>';
    if (flashMsg) html += `<div class="banner"><span>${esc(flashMsg)}</span></div>`;
    const ids = allIds();
    html += '<div class="card"><div class="ctt">Export</div><div class="row"><div class="lb">Every option of the ' + ids.length + ' script' + (ids.length === 1 ? '' : 's') +
      ' on this page' + (Object.keys(pending).length ? ', plus values waiting for scripts that aren\'t here' : '') + ', and which scripts are turned off.' +
      '<span class="hp">Window positions, plans, bookmarks and other saved data stay in the scripts; only settings go in the file.</span></div>' +
      '<div class="ct"><button type="button" class="btn1" data-export="1">Export…</button></div></div></div>';
    html += '<div class="card"><div class="ctt">Import</div>';
    if (!importing) {
      html += '<div class="row"><div class="lb">Load a settings file. You see what is in it before anything changes.</div>' +
        '<div class="ct"><input type="file" accept=".json,application/json" data-file hidden><button type="button" class="btn2" data-pick="1">Choose file…</button></div></div>';
    } else if (importing.error) {
      html += `<div class="note"><b>${esc(importing.error)}</b></div><div class="row"><div class="lb"></div><div class="ct"><button type="button" class="btn2" data-cancel="1">Back</button></div></div>`;
    } else {
      html += `<div class="note">From ${esc(importing.file || 'the file')}${importing.exported ? ', saved ' + esc(importing.exported.slice(0, 10)) : ''}. Pick what to take:</div><div class="imp">` +
        importing.items.map((it, i) => `<label><input type="checkbox" data-imp="${i}"${it.use ? ' checked' : ''}> ${esc(it.name)} <small>` +
          (it.here ? `${it.ok} setting${it.ok === 1 ? '' : 's'}${it.ok < it.n ? ` (${it.n - it.ok} don't fit this version, left out)` : ''}`
            : INTERNAL.includes(it.id) ? '' : `${it.n} setting${it.n === 1 ? '' : 's'} · not on this page: taken when it starts`) + '</small></label>').join('') +
        (importing.off ? `<label><input type="checkbox" data-impoff="1"${importing.useOff ? ' checked' : ''}> Which scripts are turned off <small>${importing.off.length ? esc(importing.off.map((id) => (known[id] && known[id].name) || id).join(', ')) : 'none'}</small></label>` : '') +
        '</div><div class="row"><div class="lb"></div><div class="ct"><button type="button" class="btn2" data-cancel="1">Cancel</button><button type="button" class="btn1" data-apply="1">Import</button></div></div>';
    }
    html += '</div>';
    return html + '</div>';
  }

  // ---- building the window ---------------------------------------------------------
  function render() {
    if (!win) return;
    const sl = win.querySelector('.sl'), pane = win.querySelector('.pane');
    const top = pane.scrollTop;
    const ids = scriptIds();
    // side list: Hotkeys, the scripts by group (turned-off ones greyed), theme, backup, this window
    const cats = new Map();
    for (const id of ids) { const c = categoryOf(reg.get(id)); if (!cats.has(c)) cats.set(c, []); cats.get(c).push(id); }
    for (const id of offIds()) { const c = known[id].category || 'Other'; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(id); }
    const catNames = [...cats.keys()].sort((a, b) => (CAT_ORDER.indexOf(a) < 0 ? 99 : CAT_ORDER.indexOf(a)) - (CAT_ORDER.indexOf(b) < 0 ? 99 : CAT_ORDER.indexOf(b)));
    let side = '<a data-go="keys" class="hk"><span class="ic">⌨</span>Hotkeys<em data-badge></em></a>';
    for (const c of catNames) {
      side += `<div class="cat">${esc(c)}</div>` + cats.get(c).map((id) => {
        if (!reg.has(id)) return `<a data-go="${esc(id)}" class="offs"><span class="dot" style="background:var(--line2)"></span>${esc(known[id].name || id)}<s>off</s></a>`;
        const d = reg.get(id);
        return `<a data-go="${esc(id)}"${isOff(id) ? ' class="offs"' : ''}><span class="dot" style="background:${colourOf(id)}"></span>${esc(d.name || id)}` +
          (isOff(id) ? '<s>off</s>' : `<i data-warn="${esc(id)}"></i>`) + '</a>';
      }).join('');
    }
    side += '<div class="sep"></div>';
    if (reg.has('look')) side += '<a data-go="look" class="me"><span class="ic">☼</span>Theme & colours</a>';
    side += '<a data-go="backup" class="me"><span class="ic">⇅</span>Backup</a>';
    side += '<a data-go="status" class="me"><span class="ic">ⓘ</span>Status</a>';
    if (reg.has('settings')) side += '<a data-go="settings" class="me"><span class="ic">⚙</span>This window</a>';
    sl.innerHTML = side;
    let html = '';
    if (!ids.length) html += '<div class="empty top" data-nosearch>No gameplay scripts have joined on this page yet. A script shows up here once it sends <code>ta-settings:register</code> (see <code>settings.md</code>).</div>';
    html += keysPage();
    for (const id of allIds()) html += scriptPage(id);
    for (const id of offIds()) html += offPage(id);
    html += backupPage();
    html += '<div class="page" data-page="status"><div class="ph"><div><b>Status</b><div class="ds">What is running and what the last keys did. For finding out why something doesn\'t work; copy the report into a script\'s chat.</div></div><button type="button" class="btn2" data-report="1">Copy report</button></div><div data-status></div></div>';
    html += '<div class="nohit" hidden>No option matches.</div>';
    pane.innerHTML = html;
    showPage();
    pane.scrollTop = top;
  }

  // which page shows (search: every page, only the rows that match)
  function showPage() {
    if (!win) return;
    const pane = win.querySelector('.pane'), f = filter.trim().toLowerCase();
    cur = validPage();
    win.classList.toggle('searching', !!f);
    let any = false;
    for (const p of pane.querySelectorAll('.page')) {
      if (!f) { p.style.display = p.dataset.page === cur ? '' : 'none'; continue; }
      let hit = false;
      for (const row of p.querySelectorAll('.row[data-words]')) {
        const h = row.dataset.words.includes(f);
        row.style.display = h ? '' : 'none';
        if (h && !row.classList.contains('off')) hit = true;
      }
      p.querySelectorAll('.kgrp').forEach((c) => { c.style.display = [...c.querySelectorAll('.row')].some((r) => r.style.display !== 'none') ? '' : 'none'; });
      p.querySelectorAll('.card:not([data-kmap]), section.kcard').forEach((c) => { c.style.display = [...c.querySelectorAll('.row[data-words]')].some((r) => r.style.display !== 'none') ? '' : 'none'; });
      p.style.display = hit ? '' : 'none';
      if (hit) any = true;
    }
    if (f) pane.querySelectorAll('.flash').forEach((c) => c.classList.remove('flash'));
    if (!f) pane.querySelectorAll('.row, .card, section.kcard, .kgrp').forEach((r) => { r.style.display = ''; });
    const nh = pane.querySelector('.nohit');
    if (nh) nh.hidden = !f || any;
    win.querySelectorAll('.sl a[data-go]').forEach((a) => a.classList.toggle('on', !f && a.dataset.go === cur));
    sync();
    if (f) win.querySelectorAll('.lyoff').forEach((r) => r.classList.remove('lyoff')); else applyLayer();
  }

  function optOf(id, key) { const d = reg.get(id); return d ? d.options.find((o) => o.key === key && o.type !== 'heading') : null; }
  // a key on the keyboard map given to an action (combo where it takes one and a modifier is held)
  function assign(id, key, code, ev) {
    const o = optOf(id, key);
    if (!o) return;
    const mods = ev && (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey);
    setValue(id, key, o.combo && mods ? comboOf(ev, code) : code);
  }
  function setHint(code) {
    if (hintCode === code || !win) return;
    hintCode = code;
    win.querySelectorAll('.k.hint').forEach((k) => k.classList.remove('hint'));
    if (code) win.querySelectorAll('.k[data-kcode="' + CSS.escape(code) + '"]').forEach((k) => k.classList.add('hint'));
  }

  function wire(pane) {
    pane.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.onoff) { setOff(t.dataset.onoff, !t.checked); render(); return; }
      if (t.dataset.file !== undefined && t.files && t.files[0]) {
        const f = t.files[0], r = new FileReader();
        r.onload = () => { let data = null; try { data = JSON.parse(r.result); } catch (er) { /* not json */ } importing = Object.assign(readImport(data), { file: f.name }); flashMsg = null; render(); };
        r.readAsText(f);
        return;
      }
      if (t.dataset.imp !== undefined && importing && importing.items) { importing.items[+t.dataset.imp].use = t.checked; return; }
      if (t.dataset.impoff !== undefined && importing) { importing.useOff = t.checked; return; }
      const id = t.dataset.id, key = t.dataset.key;
      if (!id || !key) return;
      const o = optOf(id, key);
      if (!o) return;
      if (o.type === 'bool') setValue(id, key, t.checked);
      else if (o.type === 'number') {
        let n = Number(t.value);
        if (!isFinite(n)) return;
        if (typeof o.min === 'number') n = Math.max(o.min, n);
        if (typeof o.max === 'number') n = Math.min(o.max, n);
        setValue(id, key, n);
      } else if (o.type === 'choice') {
        const c = choiceList(o)[+t.value];
        if (c) setValue(id, key, c.value);
      } else if (o.type === 'text' || o.type === 'color') setValue(id, key, t.value);
    });
    pane.addEventListener('input', (e) => {
      const t = e.target;
      if (t.type === 'range') {
        const o = optOf(t.dataset.id, t.dataset.key), nv = t.parentNode.querySelector('[data-nv]');
        if (o && nv) nv.textContent = numText(t.value, o);
        if (o && o.live) setValue(t.dataset.id, t.dataset.key, Number(t.value));
      }
    });
    // a key on the map is clicked while a key field waits: keep the field focused
    pane.addEventListener('mousedown', (e) => { if (recording && e.target.closest('[data-kcode]')) e.preventDefault(); });
    pane.addEventListener('click', (e) => {
      const t = e.target;
      const seg = t.closest('.seg button');
      if (seg) {
        const box = seg.parentNode, o = optOf(box.dataset.id, box.dataset.key), c = o && choiceList(o)[+seg.dataset.i];
        if (c) setValue(box.dataset.id, box.dataset.key, c.value);
        return;
      }
      if (t.dataset.clear) { recording = null; setValue(t.dataset.id, t.dataset.key, ''); return; }
      if (t.dataset.rdef) {
        const o = optOf(t.dataset.id, t.dataset.key), dv = o && defaultOf(o, defaultsOf(t.dataset.id));
        if (dv !== undefined) setValue(t.dataset.id, t.dataset.key, dv);
        return;
      }
      if (t.classList.contains('key')) { recording = t.dataset.id + '|' + t.dataset.key; t.focus(); sync(); return; }
      if (t.dataset.report) {
        const txt = 'Tiny Attack scripts – status\n' + JSON.stringify(statusData(), null, 1);
        const done = (ok) => { t.textContent = ok ? 'Copied' : 'Copying is blocked: see the console'; if (!ok) console.log(txt); };
        try { navigator.clipboard.writeText(txt).then(() => done(true), () => done(false)); } catch (er) { done(false); }
        return;
      }
      if (t.dataset.open) {
        const o = optOf(t.dataset.id, t.dataset.key);
        // this window first out of the way, then the script opens its own (a click outside must not reach it)
        if (o && linkOk(o)) { close(); setTimeout(() => safe(() => o.open(), null), 0); }
        return;
      }
      const hp = t.closest('.hp.clamp');
      if (hp) { hp.classList.toggle('open'); return; }
      const tk = t.closest('[data-tokeys]');
      if (tk) { go('keys', tk.dataset.tokeys); return; }
      const g2 = t.closest('[data-go2]');
      if (g2) { go(g2.dataset.go2); return; }
      const kv = t.closest('[data-kview]');
      if (kv) { own.keyview = kv.dataset.kview; saveOwn(); recording = null; render(); return; }
      const pb = t.closest('[data-pin]');
      if (pb) { const a = allActions().find((x) => pinKey(x) === pb.dataset.pin); if (a) { togglePin(a); sync(); } return; }
      const lt = t.closest('[data-layer]');
      if (lt && lt.tagName === 'BUTTON') { own.layer = lt.dataset.layer; saveOwn(); keyFocus = null; sync(); applyLayer(); return; }
      const kc = t.closest('[data-kcode]');
      if (kc) {
        // a key field waits: this key is its new key
        if (recording) { const [id, key] = splitRow(recording); recording = null; assign(id, key, kc.dataset.kcode, e); return; }
        keyFocus = keyFocus === kc.dataset.kcode ? null : kc.dataset.kcode; sync();
        const hl = pane.querySelector('.page[data-page="keys"] .row.hl');
        if (hl) { const km = pane.querySelector('.kmap'), r = hl.getBoundingClientRect(), pr = pane.getBoundingClientRect(), top = pr.top + (km ? km.offsetHeight : 0);
          if (r.top < top || r.bottom > pr.bottom) pane.scrollTop += r.top - top - (pr.bottom - top) / 2; }
        return;
      }
      if (t.dataset.reload) { location.reload(); return; }
      if (t.dataset.export) { download(); return; }
      if (t.dataset.pick) { const fi = pane.querySelector('[data-file]'); if (fi) fi.click(); return; }
      if (t.dataset.cancel) { importing = null; render(); return; }
      if (t.dataset.apply && importing && importing.items) {
        const r = importAll(importing);
        importing = null;
        flashMsg = `Imported ${r.values} setting${r.values === 1 ? '' : 's'}` + (r.later ? `; ${r.later} script${r.later === 1 ? '' : 's'} not on this page take theirs when they start.` : '.');
        render();
        return;
      }
      const br = t.closest('.row');
      if (br && !t.closest('.ct, a, button, input') && !String(w.getSelection ? w.getSelection() : '')) {
        const box = br.querySelector('.sw input');
        if (box) { box.click(); return; }
      }
      const rs = t.closest('[data-reset]');
      if (rs) {
        const id = rs.dataset.reset;
        if (resetAsk !== id) { resetAsk = id; rs.textContent = 'Reset all? Click again'; rs.classList.add('ask'); return; }
        resetAsk = null;
        const d = reg.get(id);
        safe(() => d.reset(), null);
        document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id, reset: true, from: 'hub' } }));
        render();
      }
    });
    // hovering an action shows its key on the keyboard
    pane.addEventListener('mouseover', (e) => {
      const row = e.target.closest && e.target.closest('.row.act');
      if (!row) { setHint(null); return; }
      const [id, key] = splitRow(row.dataset.row), v = getPath(valuesOf(id), key);
      setHint(v ? String(v).split('+').pop() : null);
    });
    // drag and drop: an action onto a key; a key onto another key (move) or off the keyboard (clear)
    pane.addEventListener('dragstart', (e) => {
      const k = e.target.closest && e.target.closest('.k[draggable="true"]');
      const row = e.target.closest && e.target.closest('.row.act');
      if (k) {
        const u = keyUses().filter((x) => x.code === k.dataset.kcode);
        if (u.length !== 1) { e.preventDefault(); return; }
        drag = { id: u[0].id, key: u[0].key, from: k.dataset.kcode };
      } else if (row) {
        const [id, key] = splitRow(row.dataset.row);
        drag = { id, key, row };
        row.classList.add('drag');
      } else return;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'ta-settings ' + drag.id + '|' + drag.key); } catch (er) { /* ignore */ }
      win.classList.add('dragging');
    });
    pane.addEventListener('dragover', (e) => {
      if (!drag) return;
      const k = e.target.closest && e.target.closest('[data-kcode]');
      if (k || drag.from) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
      win.querySelectorAll('.k.over').forEach((x) => { if (x !== k) x.classList.remove('over'); });
      if (k) k.classList.add('over');
    });
    pane.addEventListener('drop', (e) => {
      if (!drag) return;
      e.preventDefault();
      const k = e.target.closest && e.target.closest('[data-kcode]');
      const d = drag; drag = null;
      if (k) { if (k.dataset.kcode !== d.from) assign(d.id, d.key, k.dataset.kcode, e); }
      else if (d.from && !(e.target.closest && e.target.closest('.kmap'))) setValue(d.id, d.key, '');
      endDrag();
    });
    pane.addEventListener('dragend', () => { drag = null; endDrag(); });
    function endDrag() {
      if (!win) return;
      win.classList.remove('dragging');
      win.querySelectorAll('.k.over, .row.drag').forEach((x) => x.classList.remove('over', 'drag'));
    }
    pane.addEventListener('focusout', (e) => {
      if (e.target.classList && e.target.classList.contains('key') && recording === e.target.dataset.id + '|' + e.target.dataset.key) { recording = null; sync(); }
    });
    // recording a key: the field is an input, so the other scripts' hotkeys
    // (which skip key presses in form fields) stay quiet
    pane.addEventListener('keydown', (e) => {
      const t = e.target;
      if (!t.classList || !t.classList.contains('key')) return;
      const rk = t.dataset.id + '|' + t.dataset.key;
      if (e.key === 'Tab') { recording = null; sync(); return; }
      if (recording !== rk) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); recording = rk; sync(); }
        return;
      }
      e.preventDefault(); e.stopPropagation();
      const o = optOf(t.dataset.id, t.dataset.key);
      if (e.key === 'Escape') { recording = null; sync(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { recording = null; setValue(t.dataset.id, t.dataset.key, ''); return; }
      if (!e.code || MOD_CODES.test(e.code)) return;
      const mods = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
      if (mods && !(o && o.combo)) return; // this option takes a plain key only
      recording = null;
      setValue(t.dataset.id, t.dataset.key, o && o.combo ? comboOf(e) : e.code);
    });
  }

  // show the current values without rebuilding (keeps focus and scroll)
  function sync() {
    if (!win) return;
    const pane = win.querySelector('.pane');
    const cl = clashes();
    const cache = new Map(), dcache = new Map();
    const vals = (id) => { if (!cache.has(id)) cache.set(id, valuesOf(id)); return cache.get(id); };
    const defs = (id) => { if (!dcache.has(id)) dcache.set(id, defaultsOf(id)); return dcache.get(id); };
    const changedBy = new Map(), cov = covered();
    pane.querySelectorAll('[data-pin]').forEach((b) => { const a = allActions().find((x) => pinKey(x) === b.dataset.pin), on = !!a && pinned(a); b.textContent = (on ? '☑' : '☐') + ' Touch bar'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    for (const row of pane.querySelectorAll('.row[data-row]')) {
      const [id, key] = splitRow(row.dataset.row);
      const o = optOf(id, key);
      if (!o) continue;
      const v = getPath(vals(id), key);
      row.classList.toggle('off', !shown(o, vals(id)));
      // changed from its default
      const dv = defaultOf(o, defs(id));
      const ch = dv !== undefined && !same(v === undefined ? null : v, dv);
      row.classList.toggle('changed', ch);
      const rd = row.querySelector('.rd');
      if (rd) rd.title = ch ? 'Back to the default: ' + valueText(o, dv) : '';
      if (ch && shown(o, vals(id))) changedBy.set(id, (changedBy.get(id) || 0) + 1);
      const c = row.querySelector('.ct [data-key]:not(.rd)');
      if (!c) continue;
      const focused = document.activeElement === c;
      if (o.type === 'bool') c.checked = !!v;
      else if (o.type === 'number' && !focused) { c.value = v; const nv = row.querySelector('[data-nv]'); if (nv) nv.textContent = numText(v, o); }
      else if (o.type === 'choice') {
        const idx = choiceList(o).findIndex((x) => x.value === v);
        if (c.tagName === 'SELECT') { if (idx >= 0) c.value = String(idx); }
        else c.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.i === idx));
      } else if ((o.type === 'text' || o.type === 'color') && !focused) c.value = v == null ? '' : v;
      else if (o.type === 'hotkey') {
        const rec = recording === id + '|' + key, others = cl.get(id + '|' + key);
        c.value = rec ? 'press a key' : codeLabel(v);
        c.classList.toggle('wait', rec);
        c.classList.toggle('clash', !!others && !rec);
        const note = row.querySelector('[data-cl]');
        const cv = cov.get(id + '|' + key);
        if (note) {
          note.textContent = others ? 'Also used by ' + others.join(', ') : cv ? cv.map((c) => scopeLabel(c.scope) + ': the key does “' + c.label + '” instead').join('. ') : '';
          note.classList.toggle('ok', !others);
        }
        row.classList.toggle('hl', !!keyFocus && !!v && String(v).split('+').pop() === keyFocus);
      }
    }
    pane.querySelectorAll('[data-chg]').forEach((s) => { const n = changedBy.get(s.dataset.chg) || 0; s.textContent = n ? `● ${n} changed` : ''; });
    // the keyboard map, the badges in the side list
    win.classList.toggle('picking', !!recording);
    const stp = pane.querySelector('[data-status]');
    if (stp && cur === 'status') stp.innerHTML = statusHtml();
    const km = pane.querySelector('[data-kmap]');
    if (km) km.innerHTML = keyboardHtml();
    const n = new Set([...cl.keys()].map((k) => String(getPath(vals(splitRow(k)[0]), splitRow(k)[1])))).size;
    const badge = win.querySelector('[data-badge]');
    if (badge) { badge.textContent = cl.size ? String(n) : ''; badge.title = cl.size ? n + ' key(s) used twice' : ''; }
    win.querySelectorAll('[data-warn]').forEach((i) => {
      const bad = [...cl.keys()].some((k) => k.startsWith(i.dataset.warn + '|'));
      i.textContent = bad ? '⚠' : ''; i.title = bad ? 'A key of this script is also used elsewhere' : '';
    });
  }
  function splitRow(s) { const i = s.indexOf('|'); return [s.slice(0, i), s.slice(i + 1)]; }

  // ---------------------------------------------------------------------------
  // actions (v0.6.0): a hotkey option with run(ctx) is an action. This window
  // listens for its key and runs it, and offers it on the touch bar, so a key
  // press and a tap are the same thing for the script. The key itself stays in
  // the script's settings (get / set), like any other option.
  //   option: { key, type: 'hotkey', label, run(ctx), available?(ctx), hold?, bar?, icon?, short?, scope?, combo? }
  //   ctx:    { source: 'key' | 'touch' | 'click', phase: 'press' | 'down' | 'up', pointer: { x, y, target } | null, event }
  // ---------------------------------------------------------------------------
  let pointer = null;
  w.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') pointer = { x: e.clientX, y: e.clientY, target: e.target }; }, { capture: true, passive: true });
  function actionsOf(id) {
    const d = reg.get(id);
    if (!d || isOff(id)) return [];
    const vals = valuesOf(id);
    return d.options.filter((o) => o.type === 'hotkey' && typeof o.run === 'function' && shown(o, vals)).map((o) => ({ id, d, o, key: getPath(vals, o.key) || '' }));
  }
  const allActions = () => [].concat(...allIds().map(actionsOf));
  // usable now: its situation is on (asked from the script at this moment) and the action itself says yes
  const canRun = (a, ctx) => (!a.o.scope || scopeInfo(a.d, a.o.scope).on !== false) && (typeof a.o.available === 'function' ? !!safe(() => a.o.available(ctx), false) : true);
  const levelOf = (a) => (a.o.scope ? scopeInfo(a.d, a.o.scope).level : 0);
  // several could take this key: the narrowest situation wins; a real tie (a clash) goes to the first, never both
  const pickOne = (list) => list.reduce((best, a) => (!best || levelOf(a) > levelOf(best) ? a : best), null);
  function runAction(a, ctx) {
    const ok = safe(() => { a.o.run(ctx); return true; }, false);
    if (ok && ctx.phase !== 'up') document.dispatchEvent(new CustomEvent('ta-settings:ran', { detail: { id: a.id, key: a.o.key, source: ctx.source } }));
    return ok;
  }
  // does this window press this script's keys? (scripts ask before acting on a key themselves)
  function handles(id, key) {
    if (!reg.has(id)) return false;
    return reg.get(id).options.some((o) => o.type === 'hotkey' && typeof o.run === 'function' && (!key || o.key === key));
  }
  const held = new Map();   // code -> [actions] whose key is down (hold actions)
  w.addEventListener('keydown', (e) => {
    if (win || !e.code || /^(Shift|Control|Alt|Meta|OS|AltGraph|CapsLock)/.test(e.code) || editable(e.target)) return;
    const mods = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey, combo = mods ? comboOf(e) : e.code;
    const hit = allActions().filter((a) => a.key && a.key === combo);
    if (!hit.length) {
      const own1 = e.repeat ? [] : hotkeyUses().filter((u) => u.v === combo && !u.run);
      if (own1.length) logPress(combo, 'left to the script: ' + own1.map((u) => u.label).join(', '));
      return;
    }
    const ctx = { source: 'key', phase: hit.some((a) => a.o.hold) ? 'down' : 'press', pointer, event: e };
    const one = pickOne(hit.filter((a) => canRun(a, ctx)));
    const nm = (a) => (a.d.name || a.id) + ' › ' + (a.o.label || a.o.key);
    if (!e.repeat) logPress(combo, one ? 'ran ' + nm(one) : 'nothing: ' + hit.map((a) => nm(a) + (a.o.scope && scopeInfo(a.d, a.o.scope).on === false ? ' (not ' + scopeLabel(a.o.scope) + ')' : ' (not possible now)')).join(', '));
    if (!one) return;
    const run = [one];
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;   // a held key: once
    for (const a of run) {
      if (a.o.hold) { runAction(a, Object.assign({}, ctx, { phase: 'down' })); held.set(e.code, (held.get(e.code) || []).concat(a)); }
      else runAction(a, Object.assign({}, ctx, { phase: 'press' }));
    }
  }, true);
  const release = (code, e) => {
    const list = held.get(code);
    if (!list) return;
    held.delete(code);
    for (const a of list) runAction(a, { source: 'key', phase: 'up', pointer, event: e });
  };
  w.addEventListener('keyup', (e) => { if (held.has(e.code)) { e.preventDefault(); release(e.code, e); } }, true);
  w.addEventListener('blur', () => { for (const code of [...held.keys()]) release(code, null); });

  // ---- the touch bar: the actions you can use now, a tap away -------------------
  const coarse = w.matchMedia ? w.matchMedia('(pointer: coarse)') : null;
  const barWanted = () => own.bar === 'on' || (own.bar !== 'off' && !!(coarse && coarse.matches));
  let bar = null, sheet = null, barSig = '', sheetQ = '';
  const pinKey = (a) => a.id + '|' + a.o.key;
  const pinned = (a) => (Array.isArray(own.pins) ? own.pins.includes(pinKey(a)) : !!a.o.bar);
  function togglePin(a) {
    const pins = Array.isArray(own.pins) ? own.pins.slice() : allActions().filter((x) => x.o.bar).map(pinKey);
    const k = pinKey(a), i = pins.indexOf(k);
    if (i < 0) pins.push(k); else pins.splice(i, 1);
    own.pins = pins; saveOwn(); barSig = ''; drawBar(); if (sheet) drawSheet();
  }
  const ICON_DOTS = 'M5 12h.01M12 12h.01M19 12h.01';
  const icon = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${esc(d)}"/></svg>`;
  function barCtx() { return { source: 'touch', phase: 'press', pointer: null, event: null }; }
  function drawBar() {
    if (!document.body) return;
    if (!barWanted() || !allActions().length) { if (bar) { bar.remove(); bar = null; barSig = ''; } return; }
    const ctx = barCtx();
    const list = allActions().filter((a) => pinned(a) && canRun(a, ctx)).slice(0, 6);
    const sig = list.map(pinKey).join(',') + '|' + sharedNow().theme;
    if (bar && bar.isConnected && sig === barSig) return;
    barSig = sig;
    if (!bar || !bar.isConnected) {
      addStyle();
      bar = document.createElement('div'); bar.id = 'ta-set-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Script actions');
      for (const t of ['mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'contextmenu']) bar.addEventListener(t, (e) => e.stopPropagation());
      wireTouch(bar);
      document.body.appendChild(bar);
    }
    bar.classList.toggle('light', sharedNow().theme === 'light');
    bar.innerHTML = list.map((a) => actBtn(a)).join('') +
      `<button type="button" class="more" data-more="1" aria-label="All actions">${icon(ICON_DOTS)}<span>All</span></button>`;
  }
  function actBtn(a, inSheet) {
    const lab = esc(a.o.short || a.o.label || a.o.key);
    return `<button type="button" class="ab${inSheet && pinned(a) ? ' pin' : ''}" data-act="${esc(pinKey(a))}" style="--c:${colourOf(a.id)}" title="${esc((a.d.name || a.id) + ' › ' + (a.o.label || a.o.key))}${a.key ? ' (' + esc(codeLabel(a.key)) + ')' : ''}">` +
      (a.o.icon ? icon(a.o.icon) : '') + `<span>${lab}</span>${inSheet && pinned(a) ? '<small>on the bar</small>' : ''}</button>`;
  }
  function drawSheet() {
    if (!sheet) return;
    const ctx = barCtx(), q = sheetQ.trim().toLowerCase();
    const groups = allIds().map((id) => ({ id, list: actionsOf(id).filter((a) => canRun(a, ctx) && (!q || ((a.d.name || '') + ' ' + (a.o.label || '')).toLowerCase().includes(q))) })).filter((g) => g.list.length);
    sheet.querySelector('.sb').innerHTML = groups.map((g) => `<div class="sg"><div class="sh"><span class="dot" style="background:${colourOf(g.id)}"></span>${esc(reg.get(g.id).name || g.id)}</div>` +
      `<div class="sl2">${g.list.map((a) => actBtn(a, true)).join('')}</div></div>`).join('') || '<div class="sn">Nothing to do right now.</div>';
  }
  function openSheet() {
    if (sheet) { closeSheet(); return; }
    addStyle();
    sheet = document.createElement('div'); sheet.id = 'ta-set-sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'All actions');
    sheet.classList.toggle('light', sharedNow().theme === 'light');
    for (const t of ['mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'contextmenu', 'wheel']) sheet.addEventListener(t, (e) => e.stopPropagation());
    sheet.innerHTML = '<div class="grip" aria-hidden="true"></div><div class="st"><b>All actions</b><span>Press and hold one to put it on the bar or take it off</span>' +
      '<button type="button" class="x" data-close="1" aria-label="Close">×</button></div>' +
      `<input type="search" placeholder="Find an action" aria-label="Find an action" value="${esc(sheetQ)}"><div class="sb"></div>`;
    sheet.querySelector('input').addEventListener('input', (e) => { sheetQ = e.target.value; drawSheet(); });
    wireTouch(sheet);
    document.body.appendChild(sheet);
    drawSheet();
  }
  function closeSheet() { if (sheet) sheet.remove(); sheet = null; }
  // press: run (hold actions: down on press, up on release); press and hold in the sheet: pin
  function wireTouch(root) {
    let downAt = 0, downA = null, longT = 0, longDone = false;
    const find = (t) => { const b = t.closest && t.closest('[data-act]'); return b ? allActions().find((a) => pinKey(a) === b.dataset.act) : null; };
    root.addEventListener('pointerdown', (e) => {
      const a = find(e.target);
      if (!a) return;
      downAt = Date.now(); downA = a; longDone = false;
      clearTimeout(longT);
      longT = setTimeout(() => { if (downA === a) { longDone = true; togglePin(a); if (navigator.vibrate) navigator.vibrate(15); } }, 550);
      if (a.o.hold && root === bar) { e.preventDefault(); runAction(a, { source: e.pointerType === 'touch' ? 'touch' : 'click', phase: 'down', pointer: null, event: e }); }
    });
    const up = (e) => {
      clearTimeout(longT);
      const a = downA; downA = null;
      if (!a || longDone) return;
      if (a.o.hold && root === bar) { runAction(a, { source: e.pointerType === 'touch' ? 'touch' : 'click', phase: 'up', pointer: null, event: e }); return; }
      const b = find(e.target);
      if (!b || pinKey(b) !== pinKey(a)) return;
      runAction(a, { source: e.pointerType === 'touch' ? 'touch' : 'click', phase: 'press', pointer: null, event: e });
      if (root === sheet) closeSheet();
      barSig = ''; drawBar();
    };
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', () => { clearTimeout(longT); downA = null; });
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-more]')) openSheet();
      else if (e.target.closest('[data-close]')) closeSheet();
    });
    root.addEventListener('contextmenu', (e) => { if (find(e.target)) e.preventDefault(); });
  }
  // what can be done changes with the game (selection, plan mode …): look again often while the bar shows
  setInterval(() => { if (barWanted()) drawBar(); else if (bar) drawBar(); }, 400);
  if (coarse && coarse.addEventListener) coarse.addEventListener('change', () => drawBar());

  // ---------------------------------------------------------------------------
  // keys: Esc closes, the window's own hotkey opens it
  // ---------------------------------------------------------------------------
  w.addEventListener('keydown', (e) => {
    if (win && e.key === 'Escape' && !recording) { e.preventDefault(); e.stopPropagation(); close(); return; }
    // the window open: its own key closes it again (the action dispatch is quiet while it is open)
    if (!win || !own.key || e.repeat || editable(e.target) || !e.code || MOD_CODES.test(e.code)) return;
    const mods = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
    if ((mods ? comboOf(e) : e.code) !== own.key) return;
    e.preventDefault(); e.stopPropagation();
    close();
  }, true);

  // ---------------------------------------------------------------------------
  // this window's own options, and the shared look (they join like any other script)
  // ---------------------------------------------------------------------------
  register({
    id: 'look', name: 'Theme & colours', version: '',
    description: 'One theme and one colour-blind mode for every script that supports them, so you set them once.',
    options: [
      { key: 'theme', type: 'choice', label: 'Theme', choices: [{ value: 'auto', label: 'Like my system' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }],
        help: 'For the scripts\' panels and windows (this one too). "Like my system" follows your computer\'s dark / light setting.' },
      { key: 'colorblind', type: 'choice', label: 'Colour-blind mode', choices: [{ value: 'game', label: 'Like the game' }, { value: 'off', label: 'Off' },
        { value: 'red-green', label: 'Red–green' }, { value: 'blue-yellow', label: 'Blue–yellow' }, { value: 'mono', label: 'Monochrome (black and white)' }],
        help: 'For scripts that show good / bad in green / red, or players by colour. "Like the game" uses the game\'s own colour-blind setting (on = red–green). ' +
          'Monochrome: each script shows its own panels and marks without colour (shapes, patterns, labels), for fewer distractions; the game\'s board stays as it is.' },
    ],
    get: () => own,
    defaults: () => OWN_DEFAULTS,
    set(k, v) { own[k] = v; saveOwn(); tellShared(); },
    reset() { own.theme = OWN_DEFAULTS.theme; own.colorblind = OWN_DEFAULTS.colorblind; saveOwn(); tellShared(); },
  });
  register({
    id: 'settings', name: 'Settings window', version: VERSION,
    options: [
      { key: 'place', type: 'choice', label: 'Where to open it from', choices: [
        { value: 'nav', label: 'Top menu' }, { value: 'bar', label: 'Game buttons' }, { value: 'corner', label: 'Corner' }, { value: 'hidden', label: 'Hotkey only' }],
        help: "Top menu: before Logout (beta has none: game buttons). Game buttons: after Toggle Side Bar / in the beta's button column. Falls back to the corner gear." },
      { key: 'look', type: 'choice', label: 'Entry shows', when: { key: 'place', in: ['nav', 'bar'] }, choices: [
        { value: 'word', label: 'Word' }, { value: 'both', label: 'Gear + word' }, { value: 'icon', label: 'Gear' }] },
      { key: 'word', type: 'text', label: 'Its word', placeholder: 'Settings', help: 'e.g. Scripts, to tell it apart from the game\'s own settings.',
        when: (v) => (v.place === 'nav' || v.place === 'bar') && v.look !== 'icon' },
      { key: 'corner', type: 'choice', label: 'Button corner', when: { key: 'place', is: 'corner' }, choices: [
        { value: 'tl', label: '↖ Top left' }, { value: 'tr', label: '↗ Top right' }, { value: 'bl', label: '↙ Bot. left' }, { value: 'br', label: '↘ Bot. right' }] },
      { key: 'key', type: 'hotkey', combo: true, label: 'Open this window', help: 'Plain key or with Shift / Ctrl / Alt.', run: () => toggle(), short: 'Settings' },
      { type: 'heading', label: 'Touch' },
      { key: 'bar', type: 'choice', label: 'Action bar', choices: [{ value: 'auto', label: 'On touch screens' }, { value: 'on', label: 'Always' }, { value: 'off', label: 'Off' }],
        help: 'A bar at the bottom with the scripts\' actions you can use right now, and "All" for the rest. Press and hold an action in "All" to put it on the bar.' },
    ],
    get: () => own,
    defaults: () => OWN_DEFAULTS,
    set(k, v) { own[k] = v; saveOwn(); placeButton(); if (k === 'bar') { barSig = ''; drawBar(); } },
    reset() { for (const k of ['place', 'look', 'word', 'corner', 'key', 'bar']) own[k] = OWN_DEFAULTS[k]; delete own.pins; saveOwn(); placeButton(); barSig = ''; drawBar(); },
  });

  // ---------------------------------------------------------------------------
  // console
  // ---------------------------------------------------------------------------
  w.TA = Object.assign(w.TA || {}, {
    settings: {
      hub: true, version: VERSION,
      register, open: (page) => open(page), close, show: (page) => { open(page); },
      list: () => order.filter((id) => reg.has(id)).map((id) => ({ id, name: reg.get(id).name, version: reg.get(id).version, options: reg.get(id).options.length })),
      get: (id) => valuesOf(id),
      set: (id, key, value) => setValue(id, key, value),
      clashes: () => Array.from(clashes(), ([k, v]) => ({ option: k, alsoIn: v })),
      shared: () => sharedNow(),
      keyName: (code) => codeLabel(code),
      handles,
      actions: () => allActions().map((a) => ({ id: a.id, key: a.o.key, label: a.o.label, bound: a.key, scope: a.o.scope || null, hold: !!a.o.hold })),
      run: (id, key, ctx) => { const a = allActions().find((x) => x.id === id && x.o.key === key); return a ? runAction(a, Object.assign({ source: 'click', phase: 'press', pointer: null, event: null }, ctx || {})) : false; },
      bar: () => { barSig = ''; drawBar(); return !!bar; },
      off: () => offList.slice(),
      status: () => statusData(),
      exportAll, importAll,
    },
  });

  const start = () => { addStyle(); addButton(); tellShared(); document.dispatchEvent(new CustomEvent('ta-settings:hello')); drawBar(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  // scripts that registered before this one existed answer the hello; send it again
  // once the page has loaded, for scripts that start late and missed the first one
  w.addEventListener('load', () => { gameColorblind = null; tellShared(); document.dispatchEvent(new CustomEvent('ta-settings:hello')); });
  console.log(TAG, 'ready');
}

// Inject into the page context (works in Tampermonkey, Violentmonkey and
// Greasemonkey 4 alike), like the other scripts, so their definitions
// (with get / set functions) reach this one as they are.
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taSettingsPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();