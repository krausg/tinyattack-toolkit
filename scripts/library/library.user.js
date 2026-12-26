// ==UserScript==
// @name         Tiny Attack - Library
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/library/library.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/library/library.user.js
// @description  Shared base for the Tiny Attack scripts: settings, on / off, theme, hotkeys with situations, key names, windows and forms in the game's look. Does nothing visible by itself. Install it like any other script, or let a script load it with @require.
// @author       you
// @match        https://www.tinyattack.com/game/*
// @match        https://tinyattack.com/game/*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * One file, two ways to use it (see lib.md):
 *   - installed as a script of its own (local use), or
 *   - loaded by each script with @require (published use; the header above is then only a comment).
 * Either way it puts itself into the page. Several copies may arrive: each script gets the newest
 * one that is there when it asks, and only one copy (the newest) listens for keys.
 *
 * In a script's page function:
 *   const withLib = (cb) => (window.TA && TA.lib ? cb(TA.lib) : document.addEventListener('ta-lib:ready', () => cb(TA.lib), { once: true }));
 *   withLib((lib) => { const me = lib.script({ id, name, version, storage, defaults, options, apply }); if (!me) return; ... });
 */
(function () {
  function taLibPage(info) {
    'use strict';
    const VERSION = '1.0.0';
    const TAG = '[TA-lib]';
    const w = window;

    // -------------------------------------------------------------------------
    // several copies in one page
    // -------------------------------------------------------------------------
    const shared = w.__taLib = w.__taLib || { loaded: [], scripts: new Map(), owner: null, windows: [] };
    const newer = (a, b) => {
      const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
      for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
      return false;
    };
    shared.loaded.push({ version: VERSION, by: (info && info.by) || '' });
    if (shared.owner && !newer(VERSION, shared.owner.version)) return;   // the same or a newer one is here
    const lib = { version: VERSION };
    shared.owner = lib;

    // -------------------------------------------------------------------------
    // small helpers
    // -------------------------------------------------------------------------
    const safe = (f, d) => { try { return f(); } catch (e) { console.error(TAG, e); return d; } };
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
    const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } };
    const getPath = (o, path) => String(path).split('.').reduce((v, p) => (v == null ? undefined : v[p]), o);
    function setPath(o, path, value) {
      const ps = String(path).split('.');
      while (ps.length > 1) { const p = ps.shift(); if (!o[p] || typeof o[p] !== 'object') o[p] = {}; o = o[p]; }
      o[ps[0]] = value;
    }
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    // stored values over the defaults (objects inside too); stored extras are kept
    function merge(target, from) {
      for (const k of Object.keys(from || {})) {
        if (isObj(target[k]) && isObj(from[k])) merge(target[k], from[k]); else target[k] = from[k];
      }
      return target;
    }
    const send = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
    // the settings window, if it is installed and running
    const hub = () => (w.TA && w.TA.settings && w.TA.settings.hub ? w.TA.settings : null);
    lib.hasSettingsWindow = () => !!hub();

    // -------------------------------------------------------------------------
    // the shared look: theme and colour-blind mode
    // -------------------------------------------------------------------------
    const LOOK_KEY = 'ta-settings:shared';
    const look = Object.assign({ theme: 'light', colorblind: 'off' }, read(LOOK_KEY, {}));
    const lookCbs = [];
    function gotLook(d) {
      Object.assign(look, d);
      shared.windows.forEach((x) => x.relook());
      lookCbs.forEach((cb) => safe(() => cb(Object.assign({}, look))));
    }
    document.addEventListener('ta-settings:shared', (e) => gotLook(e.detail || {}));
    lib.look = () => Object.assign({}, look);
    lib.onLook = (cb, now) => { lookCbs.push(cb); if (now !== false) safe(() => cb(Object.assign({}, look))); };
    // without the settings window: the scripts' own forms offer it (for all scripts at once)
    function setLook(key, value) {
      const next = Object.assign({}, look, { [key]: value, [key + 'Setting']: value });
      write(LOOK_KEY, next); send('ta-settings:shared', next);
    }

    // -------------------------------------------------------------------------
    // key names in the player's own layout
    // -------------------------------------------------------------------------
    const LAYOUT_KEY = 'ta-settings:layout';
    let layout = read(LAYOUT_KEY, {});
    const NAMES = { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
      IntlBackslash: '<', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };
    const GERMAN = { BracketLeft: 'ü', Semicolon: 'ö', Quote: 'ä' };
    lib.keyLabel = (code) => {
      if (!code) return '–';
      layout = read(LAYOUT_KEY, layout) || {};
      const german = layout.KeyY === 'z' && layout.BracketRight === '+' && layout.Backslash === '#';
      return String(code).split('+').map((p) => {
        const ch = layout[p] || (german && GERMAN[p]);
        if (ch) return String(ch).toUpperCase();
        const m = /^(?:Key|Digit)(.)$/.exec(p);
        return m ? m[1] : NAMES[p] || p;
      }).join('+');
    };

    // -------------------------------------------------------------------------
    // a script: storage, on / off, joining the settings window
    // -------------------------------------------------------------------------
    const OFF_KEY = 'ta-settings:off';
    lib.script = (def) => {
      const off = read(OFF_KEY, []);
      if (Array.isArray(off) && off.includes(def.id)) {
        console.log(TAG, def.id, 'is turned off in the settings window');
        // the settings window was removed since: nobody could turn it on again, so do it here
        w.addEventListener('load', () => setTimeout(() => {
          if (!hub()) { write(OFF_KEY, read(OFF_KEY, []).filter((x) => x !== def.id)); console.warn(TAG, def.id, 'is on again from the next page load (no settings window found)'); }
        }, 1500));
        return null;
      }
      const defaults = clone(def.defaults || {});
      const settings = def.storage ? merge(clone(defaults), read(def.storage, {})) : (def.get ? def.get() : clone(defaults));
      const save = () => { if (def.storage) write(def.storage, settings); };
      const options = def.options || [];
      const apply = (key, value) => { if (def.apply) safe(() => def.apply(key, value)); };
      const full = Object.assign({ canTurnOff: true }, def, {
        options,
        get: def.get || (() => settings),
        set: def.set || ((key, value) => { setPath(settings, key, value); save(); apply(key, value); }),
        defaults: typeof def.defaults === 'function' ? def.defaults : () => defaults,
        reset: def.reset || (() => {
          // only what is an option: other stored things (window places ...) stay
          for (const o of options) if (o.key && o.type !== 'link') { const v = getPath(defaults, o.key); if (v !== undefined) setPath(settings, o.key, clone(v)); }
          save(); apply(null, null);
        }),
      });
      shared.scripts.set(def.id, { def: full, lib: VERSION });
      const join = () => send('ta-settings:register', full);
      join();
      document.addEventListener('ta-settings:hello', join);
      return {
        id: def.id, settings, save, def: full,
        // the script changed values itself: save and tell open forms / the settings window
        changed() { save(); send('ta-settings:changed', { id: def.id }); },
        set(key, value) { full.set(key, value); send('ta-settings:changed', { id: def.id, key }); },
        rejoin: join,   // its options changed (a choice more ...)
        keyOf: (key) => getPath(full.get(), key) || '',
        keyLabel: (key) => lib.keyLabel(getPath(full.get(), key)),
        // its settings: the settings window's page, or a small window of its own
        openSettings: () => { const h = hub(); if (h) h.open(def.id); else settingsWindow(full); },
      };
    };

    // -------------------------------------------------------------------------
    // hotkeys without the settings window (with it, that one presses them): the same rules,
    // one press = one action, the narrowest situation that is on wins
    // -------------------------------------------------------------------------
    const MODS = /^(Shift|Control|Alt|Meta|OS|AltGraph|CapsLock)/;
    const comboOf = (e) => [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code].filter(Boolean).join('+');
    const editable = (t) => !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
    function whenOk(o, vals) {
      const c = o.when;
      if (!c) return true;
      if (typeof c === 'function') return !!safe(() => c(vals), true);
      const v = getPath(vals, c.key);
      if ('is' in c) return v === c.is;
      if ('not' in c) return v !== c.not;
      if (Array.isArray(c.in)) return c.in.includes(v);
      return !!v;
    }
    function situation(def, scope) {
      if (!scope) return { on: true, level: 0 };
      const s = def.scopes && def.scopes[scope];
      if (!s || typeof s !== 'object' || typeof s.active !== 'function') return { on: true, level: 1 };
      return { on: !!safe(() => s.active(), false), level: Number(s.level) || 1 };
    }
    let pointer = null;
    const held = new Map();
    const mine = () => shared.owner === lib && !hub();
    function run(a, ctx) {
      safe(() => a.o.run(ctx));
      if (ctx.phase !== 'up') send('ta-settings:ran', { id: a.id, key: a.o.key, source: ctx.source });
    }
    w.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') pointer = { x: e.clientX, y: e.clientY, target: e.target }; }, { capture: true, passive: true });
    w.addEventListener('keydown', (e) => {
      if (!mine() || !e.code || MODS.test(e.code)) return;
      const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
      // learn the layout as the player types (Firefox, Safari don't tell it)
      if (plain && e.key && e.key.length === 1 && /^(Key|Digit|Back|Intl|Minus|Equal|Bracket|Semi|Quote|Comma|Period|Slash)/.test(e.code) && layout[e.code] !== e.key.toLowerCase()) {
        layout = Object.assign({}, read(LAYOUT_KEY, {}), { [e.code]: e.key.toLowerCase() }); write(LAYOUT_KEY, layout);
      }
      if (editable(e.target)) return;
      const combo = plain ? e.code : comboOf(e), hits = [];
      let best = null;
      for (const [id, s] of shared.scripts) {
        const vals = s.def.get() || {};
        for (const o of s.def.options) {
          if (o.type !== 'hotkey' || typeof o.run !== 'function' || getPath(vals, o.key) !== combo || !whenOk(o, vals)) continue;
          hits.push({ id, o, sit: situation(s.def, o.scope) });
        }
      }
      if (!hits.length) return;
      const ctx = { source: 'key', phase: 'press', pointer, event: e };
      for (const a of hits) if (a.sit.on && (!a.o.available || safe(() => a.o.available(ctx), false)) && (!best || a.sit.level > best.sit.level)) best = a;
      if (!best) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat) return;
      if (best.o.hold) { ctx.phase = 'down'; held.set(e.code, best); }
      run(best, ctx);
    }, true);
    const release = (code, e) => { const a = held.get(code); if (a) { held.delete(code); run(a, { source: 'key', phase: 'up', pointer, event: e }); } };
    w.addEventListener('keyup', (e) => release(e.code, e), true);
    w.addEventListener('blur', () => { for (const c of [...held.keys()]) release(c, null); });

    // -------------------------------------------------------------------------
    // windows: move by the title bar, resize at edges and corners, remembered, themed
    // -------------------------------------------------------------------------
    function addStyle() {
      if (document.getElementById('ta-lib-style')) return;
      const s = document.createElement('style');
      s.id = 'ta-lib-style';
      s.textContent = `
        .tal-win, .tal { --bg: #1a1d21; --bg2: #1f2327; --field: #2b3035; --line: #3d444b; --text: #e9ecef; --strong: #fff; --dim: #adb5bd; --acc: #74c0fc; --sel: #343a40; --card: #23272b;
          color: var(--text); font: 14px/1.5 var(--font, "Open Sans", system-ui, sans-serif); text-align: left; box-sizing: border-box; }
        .tal-light { --bg: #fff; --bg2: #fff; --field: #fff; --line: #ced4da; --text: #212529; --strong: #212529; --dim: #6c757d; --acc: var(--link, #0d6efd); --sel: #e9ecef; --card: #f8f9fa; }
        .tal-mono { filter: grayscale(1); }
        .tal-win *, .tal * { box-sizing: border-box; }
        .tal-win { position: fixed; z-index: 10075; display: flex; flex-direction: column; background: var(--bg); border: 1px solid rgba(0,0,0,.25); border-radius: 8px; box-shadow: 0 10px 36px rgba(0,0,0,.4); overflow: hidden; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
        .tal-hd { flex: none; display: flex; align-items: center; gap: 10px; padding: 7px 8px 7px 12px; background: var(--bg2); border-bottom: 1px solid var(--line); cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; }
        .tal-hd b { flex: 1; font: 700 18px/1.3 var(--hfont, "Istok Web", "Open Sans", sans-serif); color: var(--strong); }
        .tal-x { background: transparent; border: 0; color: var(--dim); font-size: 21px; line-height: 1; min-width: 28px; min-height: 28px; cursor: pointer; }
        .tal-x:hover { color: var(--strong); }
        .tal-bd { flex: 1; min-height: 0; overflow: auto; padding: 10px 14px 14px; }
        .tal-rz { position: absolute; z-index: 2; touch-action: none; }
        .tal-rz-l, .tal-rz-r { top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; } .tal-rz-l { left: 0; } .tal-rz-r { right: 0; }
        .tal-rz-b { left: 12px; right: 12px; bottom: 0; height: 6px; cursor: ns-resize; }
        .tal-rz-bl, .tal-rz-br { bottom: 0; width: 14px; height: 14px; } .tal-rz-bl { left: 0; cursor: nesw-resize; }
        .tal-rz-br { right: 0; cursor: nwse-resize; background: linear-gradient(135deg, transparent 50%, var(--dim) 50%, var(--dim) 58%, transparent 58%, transparent 70%, var(--dim) 70%, var(--dim) 78%, transparent 78%); }
        .tal-h { margin: 14px 0 4px; font: 700 17px/1.3 var(--hfont, "Istok Web", "Open Sans", sans-serif); color: var(--strong); }
        .tal-h:first-child { margin-top: 0; }
        .tal-r { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px; padding: 6px 0; }
        .tal-r[hidden] { display: none; }
        .tal-r.tal-b { cursor: pointer; flex-wrap: nowrap; align-items: flex-start; gap: 9px; padding: 4px 0; } .tal-r.tal-b:hover { background: var(--card); } .tal-b .tal-c { order: -1; margin: 2.5px 0 0; }
        .tal-l { flex: 1 1 150px; min-width: 0; } .tal-l small { display: block; color: var(--dim); font-size: 13px; }
        .tal-c { margin-left: auto; display: flex; align-items: center; gap: 6px; max-width: 100%; }
        .tal-tick { width: 16px; height: 16px; margin: 0; cursor: pointer; } :is(.tal-win, .tal):not(.tal-light) .tal-tick { color-scheme: dark; }
        .tal-seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: var(--field); }
        .tal-seg button { background: transparent; color: var(--text); border: 0; padding: 5px 11px; font: inherit; font-size: 13px; cursor: pointer; }
        .tal-seg button + button { border-left: 1px solid var(--line); }
        .tal-seg button.tal-on { background: var(--pri, #0d6efd); color: var(--prit, #fff); }
        .tal-in { background: var(--field); color: var(--strong); border: 1px solid var(--line); border-radius: 6px; padding: 5px 9px; font: inherit; max-width: 100%; }
        .tal-key { width: 84px; text-align: center; cursor: pointer; caret-color: transparent; border-bottom-width: 3px; font: 700 12px/1.3 ui-monospace, Menlo, Consolas, monospace; }
        .tal-key.tal-wait { background: #ffd538; color: #000; }
        .tal-btn { background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: 6px; font: inherit; padding: 5px 13px; cursor: pointer; } .tal-btn:hover { background: var(--sel); }
        .tal-btn.tal-go { background: var(--pri, #0d6efd); border-color: var(--pri, #0d6efd); color: var(--prit, #fff); }
        .tal-btn:disabled { opacity: .65; cursor: default; }
        .tal-win :focus-visible { outline: 2px solid var(--acc); outline-offset: 1px; }
        @media (pointer: coarse) { .tal-tick { width: 22px; height: 22px; } .tal-b { min-height: 40px; } .tal-seg button, .tal-btn { min-height: 40px; } .tal-x { min-width: 44px; min-height: 40px; } .tal-in { font-size: 16px; } }
      `;
      (document.head || document.documentElement).appendChild(s);
    }
    // the site's own fonts and button colour, read from the page
    function siteLook(el) {
      const t = document.createElement('div');
      t.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-999px;top:0';
      t.innerHTML = '<h2>A</h2><button type="button" class="btn btn-primary">A</button><a href="#">A</a>';
      document.body.appendChild(t);
      const [h, b, a] = [...t.children].map((x) => getComputedStyle(x));
      if (b.borderTopStyle === 'solid' && b.backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(b.borderTopLeftRadius) > 0) {
        const v = { '--pri': b.backgroundColor, '--prit': b.color, '--link': a.color, '--font': getComputedStyle(document.body).fontFamily, '--hfont': h.fontFamily };
        for (const k of Object.keys(v)) el.style.setProperty(k, v[k]);
      }
      t.remove();
    }
    // the look on any element of a script's own (class "tal" = the library's colours and controls)
    lib.dress = (el) => {
      addStyle(); siteLook(el); el.classList.add('tal');
      lib.onLook((l) => { el.classList.toggle('tal-light', l.theme === 'light'); el.classList.toggle('tal-mono', l.colorblind === 'mono'); });
      return el;
    };
    lib.window = (o) => {
      const old = shared.windows.find((x) => x.id === o.id);
      if (old) { old.front(); return old; }
      addStyle();
      const KEY = 'ta-lib:win:' + o.id, minW = o.minWidth || 260, minH = o.minHeight || 140;
      const el = document.createElement('div');
      el.className = 'tal-win' + (o.className ? ' ' + o.className : '');
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', o.title || '');
      el.innerHTML = `<div class="tal-hd"><b>${esc(o.title)}</b><button type="button" class="tal-x" aria-label="Close" title="Close (Esc)">×</button></div><div class="tal-bd"></div>` +
        (o.resizable === false ? '' : ['l', 'r', 'b', 'bl', 'br'].map((d) => `<div class="tal-rz tal-rz-${d}" data-rz="${d}"></div>`).join(''));
      // the game and the other scripts must not see clicks in here
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation());
      const hd = el.firstChild, body = el.children[1];
      document.body.appendChild(el); siteLook(el);
      let at = read(KEY, null);
      function place() {
        el.style.width = Math.min((at && at.w) || o.width || 420, innerWidth - 16) + 'px';
        el.style.height = at && at.h ? Math.min(at.h, innerHeight - 16) + 'px' : o.height ? Math.min(o.height, innerHeight - 16) + 'px' : '';
        const W = el.offsetWidth, H = el.offsetHeight;
        let x = at && at.x != null ? at.x : (innerWidth - W) / 2, y = at && at.y != null ? at.y : Math.max(8, (innerHeight - H) / 2);
        if (innerWidth < 600) { x = (innerWidth - W) / 2; y = innerHeight - H - 8; }   // phones: at the bottom, not moved
        el.style.left = Math.round(Math.max(100 - W, Math.min(innerWidth - 100, x))) + 'px';   // the title bar stays within reach
        el.style.top = Math.round(Math.max(0, Math.min(innerHeight - 40, y))) + 'px';
      }
      const drag = (h, start, move) => {
        let from = null;
        h.addEventListener('pointerdown', (e) => { if (e.button || innerWidth < 600 || e.target.closest('button, input, select, a')) return; const r = el.getBoundingClientRect(); from = { mx: e.clientX, my: e.clientY, x: r.left, y: r.top, w: r.width, h: r.height }; h.setPointerCapture(e.pointerId); e.preventDefault(); start(); });
        h.addEventListener('pointermove', (e) => { if (from) { at = Object.assign({}, at, move(from, e.clientX - from.mx, e.clientY - from.my)); place(); } });
        const end = () => { if (from) { from = null; write(KEY, at); } };
        h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
      };
      const api = {
        id: o.id, el, body, isOpen: true,
        front() { shared.windows = shared.windows.filter((x) => x !== api).concat(api); shared.windows.forEach((x, i) => { x.el.style.zIndex = 10075 + i; }); },
        relook() { el.classList.toggle('tal-light', look.theme === 'light'); el.classList.toggle('tal-mono', look.colorblind === 'mono'); },
        title(t) { hd.querySelector('b').textContent = t; },
        close() { if (!api.isOpen) return; api.isOpen = false; shared.windows = shared.windows.filter((x) => x !== api); el.remove(); w.removeEventListener('resize', place); if (o.onClose) safe(() => o.onClose()); },
      };
      drag(hd, api.front, (f, dx, dy) => ({ x: f.x + dx, y: f.y + dy }));
      hd.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) { at = null; write(KEY, null); place(); } });
      el.querySelectorAll('[data-rz]').forEach((h) => {
        const d = h.dataset.rz;
        drag(h, api.front, (f, dx, dy) => {
          const r = { x: f.x, y: f.y };
          if (d.includes('r')) r.w = Math.max(minW, f.w + dx);
          if (d.includes('l')) { r.w = Math.max(minW, f.w - dx); r.x = f.x + f.w - r.w; }
          if (d[0] === 'b') r.h = Math.max(minH, f.h + dy);
          return r;
        });
      });
      el.addEventListener('pointerdown', () => api.front(), true);
      hd.querySelector('.tal-x').addEventListener('click', () => api.close());
      w.addEventListener('resize', place);
      api.relook(); api.front();
      if (o.content) safe(() => o.content(body, api));
      place();
      return api;
    };
    // Esc closes the front window (a key field being set takes it first)
    w.addEventListener('keydown', (e) => {
      if (shared.owner !== lib || e.key !== 'Escape' || !shared.windows.length || (e.target.classList && e.target.classList.contains('tal-wait'))) return;
      e.preventDefault(); e.stopImmediatePropagation(); shared.windows[shared.windows.length - 1].close();
    }, true);

    // -------------------------------------------------------------------------
    // forms: a script's options as controls (its own panel, or its own settings window)
    // -------------------------------------------------------------------------
    const choices = (o) => (o.choices || []).map((c) => (isObj(c) ? c : { value: c, label: String(c) }));
    // lib.form(element, script id or definition, [option keys]) -> { refresh, remove }
    lib.form = (root, what, keys) => {
      const def = typeof what === 'string' ? (shared.scripts.get(what) || {}).def : what;
      if (!def) return null;
      addStyle();
      const list = def.options.filter((o) => (keys ? o.key && keys.includes(o.key) : true));
      let wait = null;
      const at = (o) => list.indexOf(o);
      const ctl = (o) => {
        const i = `data-i="${at(o)}"`, lab = `aria-label="${esc(o.label || o.key)}"`;
        if (o.type === 'bool') return `<input type="checkbox" class="tal-tick" ${i} ${lab}>`;
        if (o.type === 'number') return `<input type="${o.min != null && o.max != null && o.slider !== false ? 'range' : 'number'}" class="tal-in" ${i} ${lab}${['min', 'max', 'step'].map((k) => (o[k] != null ? ` ${k}="${o[k]}"` : '')).join('')}><span data-n></span>`;
        if (o.type === 'choice') {
          const c = choices(o);
          if (c.length <= 4 && c.every((x) => String(x.label).length <= 14) && !o.list) return `<div class="tal-seg" role="group" ${lab}>${c.map((x, n) => `<button type="button" ${i} data-c="${n}">${esc(x.label)}</button>`).join('')}</div>`;
          return `<select class="tal-in" ${i} ${lab}>${c.map((x, n) => `<option value="${n}">${esc(x.label)}</option>`).join('')}</select>`;
        }
        if (o.type === 'hotkey') return `<input class="tal-in tal-key" readonly ${i} ${lab} title="Click, then press a key (Esc: keep, Backspace: no key)">`;
        if (o.type === 'color') return `<input type="color" ${i} ${lab}>`;
        if (o.type === 'link') return `<button type="button" class="tal-btn" ${i} data-link="1">${esc(o.button || 'Open…')}</button>`;
        return `<input type="text" class="tal-in" ${i} ${lab} placeholder="${esc(o.placeholder || '')}">`;
      };
      root.innerHTML = list.map((o) => (o.type === 'heading' ? `<div class="tal-h">${esc(o.label)}</div>`
        : `<div class="tal-r${o.type === 'bool' ? ' tal-b' : ''}" data-r="${at(o)}"><div class="tal-l">${esc(o.label || o.key)}${o.help ? `<small>${esc(o.help)}</small>` : ''}</div><div class="tal-c">${ctl(o)}</div></div>`)).join('');
      function refresh() {
        const vals = def.get() || {};
        for (const row of root.querySelectorAll('[data-r]')) {
          const o = list[+row.dataset.r], v = getPath(vals, o.key), c = row.querySelector('.tal-c > *');
          row.hidden = !whenOk(o, vals);
          if (o.type === 'bool') c.checked = !!v;
          else if (o.type === 'choice') { const n = choices(o).findIndex((x) => x.value === v); if (c.tagName === 'SELECT') c.value = String(n); else [...c.children].forEach((b, k) => { b.classList.toggle('tal-on', k === n); b.setAttribute('aria-pressed', String(k === n)); }); }
          else if (o.type === 'hotkey') { c.value = wait === c ? 'press a key' : lib.keyLabel(v); c.classList.toggle('tal-wait', wait === c); }
          else if (o.type === 'link') c.disabled = !!o.available && !safe(() => o.available(), false);
          else if (document.activeElement !== c || o.type === 'number') { c.value = v == null ? '' : v; const n = row.querySelector('[data-n]'); if (n) n.textContent = v + (o.unit ? ' ' + o.unit : ''); }
        }
      }
      const put = (o, v) => { safe(() => def.set(o.key, v)); send('ta-settings:changed', { id: def.id, key: o.key }); refresh(); };
      const optOf = (t) => (t.dataset && t.dataset.i != null ? list[+t.dataset.i] : null);
      root.addEventListener('click', (e) => {
        const t = e.target, o = optOf(t), row = t.closest('.tal-b');
        if (o && t.dataset.c != null) put(o, choices(o)[+t.dataset.c].value);
        else if (o && t.dataset.link) safe(() => o.open());
        else if (o && o.type === 'hotkey') { wait = t; refresh(); }
        else if (row && !o) row.querySelector('.tal-tick').click();
      });
      root.addEventListener('change', (e) => {
        const t = e.target, o = optOf(t);
        if (!o) return;
        if (o.type === 'bool') put(o, t.checked);
        else if (o.type === 'choice') put(o, choices(o)[+t.value].value);
        else if (o.type === 'number') { let n = Number(t.value); if (!isFinite(n)) return; if (o.min != null) n = Math.max(o.min, n); if (o.max != null) n = Math.min(o.max, n); put(o, n); }
        else if (o.type === 'text' || o.type === 'color') put(o, t.value);
      });
      root.addEventListener('keydown', (e) => {
        const o = optOf(e.target);
        if (!wait || !o || e.key === 'Tab') { if (wait) { wait = null; refresh(); } return; }
        e.preventDefault(); e.stopPropagation();
        if (MODS.test(e.code)) return;
        const mod = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
        if (e.key === 'Escape') { wait = null; refresh(); return; }
        if (mod && !o.combo) return;
        wait = null;
        put(o, e.key === 'Backspace' || e.key === 'Delete' ? '' : mod ? comboOf(e) : e.code);
      });
      root.addEventListener('focusout', () => { if (wait) { wait = null; refresh(); } });
      const onCh = (e) => { if (!root.isConnected) { document.removeEventListener('ta-settings:changed', onCh); return; } if (!e.detail || e.detail.id === def.id) refresh(); };
      document.addEventListener('ta-settings:changed', onCh);
      refresh();
      return { refresh, remove() { document.removeEventListener('ta-settings:changed', onCh); root.innerHTML = ''; } };
    };
    // a script's settings without the settings window: its options, the shared look, reset
    function settingsWindow(def) {
      lib.window({ id: def.id + ':settings', title: def.name + ' – settings', width: 460, height: 520, content(body) {
        body.innerHTML = '<div></div><div class="tal-h">All Tiny Attack scripts</div><div></div><p style="margin:14px 0 0"><button type="button" class="tal-btn">Reset to defaults</button></p>';
        const f = lib.form(body.children[0], def);
        lib.form(body.children[2], { id: 'ta-lib:look', get: () => look, set: setLook, options: [
          { key: 'theme', type: 'choice', label: 'Theme', choices: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] },
          { key: 'colorblind', type: 'choice', label: 'Colour-blind mode', choices: [{ value: 'off', label: 'Off' }, { value: 'red-green', label: 'Red–green' }, { value: 'blue-yellow', label: 'Blue–yellow' }, { value: 'mono', label: 'Monochrome' }] }] });
        const b = body.querySelector('p button');
        b.addEventListener('click', () => { if (b.dataset.sure) { safe(() => def.reset()); send('ta-settings:changed', { id: def.id }); f.refresh(); b.textContent = 'Reset to defaults'; delete b.dataset.sure; } else { b.dataset.sure = '1'; b.textContent = 'Reset all? Click again'; } });
      } });
    }

    w.TA = Object.assign(w.TA || {}, { lib });
    send('ta-lib:ready', { version: VERSION });
  }

  // Into the page context, like the scripts themselves (also when loaded with @require)
  let by = '';
  try { by = GM_info.script.name; } catch (e) { /* no GM_info */ }   // eslint-disable-line no-undef
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taLibPage.toString() + ')(' + JSON.stringify({ by }) + ');';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => { if (document.documentElement) { obs.disconnect(); run(); } });
  obs.observe(document, { childList: true });
})();