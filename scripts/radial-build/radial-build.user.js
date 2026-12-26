// ==UserScript==
// @name         Tiny Attack - Radial Build
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/radial-build/radial-build.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/radial-build/radial-build.user.js
// @description  Replaces the build window with a honeycomb around the base: one map-sized hex per unit you can afford, cheapest next to the base, its key as a pin on the hex's top point; hover shows your coins after buying and the unit's stats. Ctrl+click a base rebuilds the last unit built on that base type. Spam hex: the same unit on your other empty bases of that type (on screen first). Coin check: never spends more than the server has (no error 42 after Undo/Replay). Builds go through the game's own build button, staged like a manual build. Works on the classic (view.html) and the beta (test.html) frontend.
// @author       you
// @match        https://www.tinyattack.com/*
// @match        https://tinyattack.com/*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * How it works
 * ------------
 *   Clicking your own empty base makes the game build its "Build a unit"
 *   window (a Bootstrap modal with one button per unit). This script wraps
 *   bootstrap.Modal: when that window is about to open, it isn't shown; a
 *   honeycomb opens around the base instead. Picking a hex presses the
 *   game's own button for that unit, so the build is exactly the game's
 *   (doBuild, coins, save('build') queued like a move, nothing sent).
 *
 *   Layout: one hex per unit on the map tiles around the base (one tile per
 *   spot, the hex 7/8 of a tile so there's a gap; 60-84 px when zoomed far
 *   out/in), cheapest first: the 6 tiles next to the base, then the ring
 *   one further out, each clockwise from the top. Only units you can afford
 *   are shown; they are always the cheapest, so nothing moves when you have
 *   more or less coins (setting: show the others greyed).
 *   Hex: unit image in your colour, cost badge, key as a round pin on the
 *   top point (1-9, 0, Q W E R T Y U I O P).
 *   Centre hex (on the base): your coins; while hovering, what you'd have
 *   left. Hover also shows a stats card: weight/type, health, defense, steps
 *   (move / attack range / retreat), attack vs every unit class, specials.
 *   Close: Esc, right-click, or click anywhere else (that click still goes to
 *   the game, so clicking another base opens its menu at once).
 *
 *   Rebuild: Ctrl+click (Meta+click on a Mac) your empty base builds the unit
 *   you last built on that base type (Land Base, Naval Base ...), no menu. If
 *   there is none yet or you can't afford it, the menu opens.
 *
 *   Spam hex (A): the same unit on your other empty bases of this type.
 *   First press: the bases you can see; again: all of them (+N = off
 *   screen); again: off.
 *
 *   Coin check: counts this turn's spending against the coins the server
 *   has (fetched coins - builds sent with an attack - builds still queued).
 *   The game's own counter is wrong after Undo or Replay once builds were
 *   sent with an attack (it gives those coins back) -> error 42. The menu
 *   never spends more than the server has; "⚠" in the centre when they differ.
 *
 *   Settings (the gear in the centre hex, saved per browser): rebuild
 *   modifier, keys, show units you can't afford, stats card on/off, ...
 *
 *   Console: TA.radialBuild.settings, .last (remembered units), .open (state),
 *   .coins() (game counter vs server)
 */

function taRadialBuildPage() {
  'use strict';

  const TAG = '[TA-radial]';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';
  const get = (o, name) => {
    const G = 'get' + name[0].toUpperCase() + name.slice(1);
    return fn(o, G) ? o[G]() : o[name];
  };

  // ---------------------------------------------------------------------------
  // settings (per browser)
  // ---------------------------------------------------------------------------
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const DEFAULTS = {
    rebuildMod: isMac ? 'Meta' : 'Ctrl',          // Ctrl | Alt | Shift | Meta | Off
    keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    showAll: false,                               // true: units you can't afford shown greyed
    hideBroke: true,                              // nothing affordable: only the centre hex (coins + settings)
    stats: true,
    layout: 'cost',                               // cost | used (most built first) | custom | p:<preset name>
    again: true,                                  // "build the same again" hex (key Space)
    spam: true,                                   // "Spam" hex: the same unit on all your empty bases of this type (key A)
    spamScreen: true,                             // spam: first press = the bases on screen, press again = all of them
    check: true,                                  // coin check: never spend more than the server has (error 42)
    size: 1,                                      // hex size: 1 = the map's tiles, 0.85, 0.7
    custom: null,                                 // the arranged layout not saved as a preset (a tree, see below)
    presets: {},                                  // { name: tree }
  };
  // a tree (an arranged layout): { [base type]: { at: { [unitId | 'again']: [q, r] }, keys: { [unitId]: key } } }
  const SKEY = 'ta-radial-build', LKEY = 'ta-radial-build-last', UKEY = 'ta-radial-build-used';
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : d; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
  const settings = Object.assign({}, DEFAULTS, load(SKEY, {}));
  if (!Array.isArray(settings.keys)) settings.keys = DEFAULTS.keys.slice();
  // the default keys as one text, as the own panel shows them ("1 2 3 ... q w e");
  // not enumerable, so it is never saved
  Object.defineProperty(settings, 'keysText', { get: () => settings.keys.join(' '), enumerable: false, configurable: true });
  settings.presets = settings.presets && typeof settings.presets === 'object' ? JSON.parse(JSON.stringify(settings.presets)) : {};
  if (settings.sort) { if (settings.sort === 'used') settings.layout = 'used'; delete settings.sort; delete settings.order; } // from v0.3
  const last = load(LKEY, {}); // base tile title -> unitId
  const used = load(UKEY, {}); // base tile title -> { unitId: times built }
  const modOn = (e) => {
    if (!e) return false;
    switch (settings.rebuildMod) {
      case 'Ctrl': return e.ctrlKey; case 'Alt': return e.altKey;
      case 'Shift': return e.shiftKey; case 'Meta': return e.metaKey; default: return false;
    }
  };

  // ---------------------------------------------------------------------------
  // adapters: the little that differs between the frontends
  // ---------------------------------------------------------------------------
  let A = null;           // the active adapter, once the game is found
  let lastPress = null;   // last mouse event on the page (position + modifiers)
  w.addEventListener('pointerdown', (e) => { lastPress = e; }, { capture: true, passive: true });
  w.addEventListener('mousedown', (e) => { lastPress = e; }, { capture: true, passive: true });
  w.addEventListener('click', (e) => { lastPress = e; }, { capture: true, passive: true });

  function classicAdapter(g) {
    const TW = 64, TH = 68, TO = 16;
    const map = () => g.getMap();
    // the tile the game itself resolves for a click (its onclick calls
    // map.getCoordinateByClick); only recorded while a click is dispatched,
    // so hover lookups by other scripts don't count
    let inClick = false, clicked = null;
    w.addEventListener('click', () => { inClick = true; clicked = null; setTimeout(() => { inClick = false; }, 0); }, true);
    const wrapMap = setInterval(() => {
      let m = null;
      try { m = map(); } catch (e) { /* not yet */ }
      if (!m || !fn(m, 'getCoordinateByClick')) return;
      clearInterval(wrapMap);
      const orig = m.getCoordinateByClick;
      m.getCoordinateByClick = function () { const c = orig.apply(this, arguments); if (inClick) clicked = c; return c; };
    }, 50);
    return {
      name: 'classic', game: g,
      units: () => map().getUnit(),
      me: () => g.getThisPlayer(),
      coins: () => g.getThisPlayer().getCoin(),
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      visual: (m) => (fn(g, 'getVisualMovement') ? g.getVisualMovement(m) : m),
      // the base that was clicked: the tile under the click on the canvas
      base() {
        if (inClick && clicked) return clicked;
        // fallback: the tile under the click position
        const e = lastPress, cv = map().getCanvas && map().getCanvas();
        if (!e || !cv || e.target !== cv) return null;
        const r = cv.getBoundingClientRect(), k = cv.width / r.width, z = map().getZoom();
        const px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
        const y = Math.floor(py / ((TH - TO) * z)), x = Math.floor(px / (TW * z) - (y % 2) / 2);
        return map().getCoordinates().find((o) => o.getX() === x && o.getY() === y) || null;
      },
      tileOf: (c) => c.getTileData().tile,
      coords: () => map().getCoordinates(),
      owner: (c) => c.getTileData().player,
      empty: (c) => !c.hasUnitData(),
      // what the game's build button does (doBuild, coins, queued save), for one more base
      buildAt(c, unitId, cost) {
        if (fn(g, 'canBuild') && !g.canBuild(c)) return false;
        const tones = fn(g, 'getTones') ? g.getTones() : [0];
        if (!g.doBuild(c, unitId, Math.floor(Math.random() * tones.length))) return false;
        const me = g.getThisPlayer();
        me.setCoin(me.getCoin() - cost);
        g.save('build', [c.getX(), c.getY(), unitId, c.getUnitData().tone]);
        return true;
      },
      afterBuilds() { try { g.updateCoinStats(); map().clearCaches(); g.redraw(); } catch (e) { console.error(TAG, e); } },
      // coin check: whose turn, unit prices, the game's reload function
      mine: () => { const me = g.getThisPlayer(); return !!me && g.getActivePlayer() === me; },
      meId: () => { const me = g.getThisPlayer(); return me ? me.getPlayerId() : null; },
      cost: (id) => { const u = map().getUnitById(id); return u ? Number(u.getCoin()) || 0 : 0; },
      locked: () => (fn(g, 'getIsLocked') ? g.getIsLocked() : false),
      loadFn: 'loadFetchObj',
      queued: null, // classic keeps its queue private: counted from save()
      xy: (c) => [c.getX(), c.getY()],
      canvas: () => map().getCanvas(),
      // tile centre on screen (client pixels) and tile width
      screen(c) {
        const cv = map().getCanvas(), r = cv.getBoundingClientRect(), z = map().getZoom(), kk = r.width / cv.width;
        const sx = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, sy = (TH - TO) * z * c.getY();
        return { cx: r.left + (sx + TW * z / 2) * kk, cy: r.top + (sy + TH * z / 2) * kk, size: TW * z * kk };
      },
    };
  }

  function betaAdapter(g) {
    let clicked = null, twCache = null;
    // onClick(coordinate) is how the beta hands a tile click to the game
    if (fn(g, 'onClick')) {
      const orig = g.onClick;
      g.onClick = function (c) { clicked = c; return orig.apply(this, arguments); };
    }
    return {
      name: 'beta', game: g,
      units: () => g.unit,
      me: () => g.thisPlayer,
      coins: () => g.thisPlayer.coin,
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      visual: (m) => (fn(g, 'getVisualMovement') ? g.getVisualMovement(m) : m),
      base: () => (clicked && clicked.posX !== undefined ? clicked : null),
      tileOf: (c) => c.tile.tile,
      coords: () => g.coordinate,
      owner: (c) => c.tile.player,
      empty: (c) => !c.hasUnit(),
      buildAt(c, unitId, cost) {
        if (fn(g, 'canBuild') && !g.canBuild(c)) return false;
        const tones = g.tones || [0];
        if (!g.doBuild(c, unitId, Math.floor(Math.random() * tones.length))) return false;
        g.thisPlayer.coin = g.thisPlayer.coin - cost;
        g.save('build', [c.x, c.y, unitId, c.unit.tone]);
        return true;
      },
      afterBuilds() { try { g.interface.updateCoinStats(); g.clearCaches(); } catch (e) { console.error(TAG, e); } },
      mine: () => !!g.thisPlayer && g.activePlayer === g.thisPlayer,
      meId: () => (g.thisPlayer ? g.thisPlayer.playerId : null),
      cost: (id) => { const u = g.getUnitById(id); return u ? Number(u.coin) || 0 : 0; },
      locked: () => !!g.isLocked,
      loadFn: 'load',
      // builds still in the game's queue (not sent yet)
      // (none while an attack is on its way: that queue is already counted as sent)
      queued() {
        const q = g.save_action || [];
        if (q === bank.flushing) return 0;
        let c = 0; for (const a of q) if (a[0] === 'build') c += this.cost(a[1][2]);
        return c;
      },
      xy: (c) => [c.x, c.y],
      canvas: () => g.canvas,
      screen(c) {
        const cam = g.mainScene.cameras.main, cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        // tile width in world units (the same on every row): looked up once
        if (twCache == null) {
          const s0 = g.coordinate.find((o) => o.x === 1 && o.y === c.y), s1 = g.coordinate.find((o) => o.x === 0 && o.y === c.y);
          if (s0 && s1) twCache = s0.posX - s1.posX;
        }
        const tw = twCache || 64;
        const wx = c.posX + tw / 2, wy = c.posY + tw * 34 / 64;
        return { cx: r.left + ((wx - cam.worldView.x) * cam.zoom + cam.x) * k,
          cy: r.top + ((wy - cam.worldView.y) * cam.zoom + cam.y) * k, size: tw * cam.zoom * k };
      },
    };
  }

  // ---------------------------------------------------------------------------
  // coin check: what the server will accept this turn
  // ---------------------------------------------------------------------------
  // The server holds your coins at the last fetch (public.json, "coin" of your
  // player row: turn start incl. what you saved up). Each build costs coins;
  // builds go out with the next attack / fix / end turn. The game's own counter
  // goes wrong after Undo or Replay: both reload the copy fetched at turn start
  // and only take off the builds still queued, so builds already sent with an
  // attack are given back -> you build with coins you don't have -> error 42.
  //   server = fetched - sent since that fetch - still queued
  // Nothing is sent or fetched for this; it only watches save() and the reload.
  const bank = { fetched: null, sent: 0, queue: [], flushing: null, undo: false, hooked: false };
  function coinOf(obj) {
    try {
      const k = obj.player.key, id = A.meId(), ip = k.indexOf('playerId'), ic = k.indexOf('coin');
      if (id == null || ip < 0 || ic < 0) return null;
      const row = obj.player.data.find((r) => r[ip] == id); // eslint-disable-line eqeqeq
      return row && row[ic] != null ? Number(row[ic]) : null;
    } catch (e) { return null; }
  }
  const queuedCost = () => (A.queued ? A.queued() : bank.queue.reduce((a, b) => a + b, 0));
  // coins the server has right now (null: unknown / not your turn)
  function serverCoins() {
    if (!A || bank.fetched == null) return null;
    try { if (!A.mine()) return null; return bank.fetched - bank.sent - queuedCost(); } catch (e) { return null; }
  }
  // what the menu may spend: the game's counter, but never more than the server has
  function cash() {
    const c = A.coins();
    if (!settings.check) return c;
    const s = serverCoins();
    return s == null ? c : Math.min(c, s);
  }
  const coinsOff = () => { if (!settings.check) return 0; const s = serverCoins(); return s == null ? 0 : A.coins() - s; };
  function hookBank(g) {
    if (bank.hooked) return;
    // classic: a press on the game's Undo button (it reloads, then drops the last action)
    if (!A.queued) {
      document.addEventListener('click', (e) => {
        const b = e.target && e.target.closest && e.target.closest('button');
        if (!b || !b.querySelector('.fa-undo')) return;
        try { if (A.locked() || !A.mine()) return; } catch (err) { return; }
        bank.undo = true;
        setTimeout(() => { bank.undo = false; }, 0);
      }, true);
    }
    const save = g.save, load = g[A.loadFn];
    if (typeof save !== 'function' || typeof load !== 'function') return;
    bank.hooked = true;
    g.save = function (action, data, cb) {
      try {
        if (action !== 'draw' && action !== 'chat') {
          // classic: a copy of the game's queue (cost per action, 0 for moves)
          if (!A.queued) bank.queue.push(action === 'build' ? A.cost(data[2]) : 0);
          // attack / fix / end turn: the queue (with this action) goes to the server
          if (cb !== undefined) {
            bank.sent += queuedCost();
            bank.queue = [];
            if (A.queued) bank.flushing = g.save_action; // the beta empties it once the server answered
          }
        }
      } catch (e) { console.error(TAG, e); }
      return save.apply(this, arguments);
    };
    g[A.loadFn] = function (obj, force) {
      let wasMine = false;
      try { wasMine = A.mine(); } catch (e) { /* ignore */ }
      const r = load.apply(this, arguments);
      try {
        if (force) {
          // Undo (or Replay): the game set its counter from its fetched copy and
          // re-took the queued builds. Classic: Undo also drops the last action
          // (Replay keeps them all)
          if (bank.undo) { bank.undo = false; bank.queue.pop(); }
        } else {
          const c = coinOf(obj);
          if (c != null) {
            bank.fetched = c; bank.sent = 0;
            if (!wasMine) bank.queue = []; // a new turn: nothing queued yet
          }
        }
      } catch (e) { console.error(TAG, e); }
      return r;
    };
  }

  // ---------------------------------------------------------------------------
  // the game's build window: recognise it and read its buttons
  // ---------------------------------------------------------------------------
  // header "<coin> 1250 coins", body: one button per unit with the unit's
  // title in a <strong>; affordable ones have the game's onclick.
  function readBuildModal(el) {
    if (!A || !el || !el.querySelector) return null;
    const head = el.querySelector('.modal-header strong');
    if (!head || !/\d+\s+coins\s*$/.test(head.textContent)) return null;
    const btns = [...el.querySelectorAll('.modal-body > button')];
    if (!btns.length) return null;
    const units = A.units() || [];
    const items = btns.map((btn) => {
      const st = btn.querySelector('strong'), title = st ? st.textContent.trim() : '';
      const unit = units.find((u) => String(get(u, 'title')).trim() === title);
      return unit ? { btn, unit, title, cost: Number(get(unit, 'coin')) || 0, img: btn.querySelector('img'),
        afford: !btn.disabled && !btn.hasAttribute('disabled') && typeof btn.onclick === 'function' } : null;
    });
    if (items.some((x) => !x)) return null;
    return { items, coin: head.querySelector('img') };
  }

  // ---------------------------------------------------------------------------
  // stats card text
  // ---------------------------------------------------------------------------
  const W = ['Light', 'Heavy', 'Stealth'], T = ['Land', 'Air', 'Water'];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function stepText(u, s) {
    const n = (v) => Number(v) || 0;
    if (s === 'move') return 'move ' + A.visual(n(get(u, 'movement')));
    if (s === 'retreat') return 'retreat ' + A.visual(n(get(u, 'retreat')));
    if (s === 'attack') { const a = u.getAttackRangeMin(), b = u.getAttackRangeMax(); return 'attack ' + (a === b ? b : a + '-' + b); }
    if (s === 'fix') { const a = n(get(u, 'fixRangeMin')), b = n(get(u, 'fixRangeMax')); return 'fix ' + (a === b ? b : a + '-' + b); }
    return s;
  }
  function statsHtml(it, key, coin, brief) {
    const u = it.unit;
    const prog = (get(u, 'progression') || []).map((st) => st.map((s) => stepText(u, s)).join(' / ')).join(' › ');
    const atk = (wt, ty) => { try { return u.getAttack(wt, ty) || 0; } catch (e) { return 0; } };
    const fix = (wt, ty) => { try { return fn(u, 'getFix') ? u.getFix(wt, ty) || 0 : 0; } catch (e) { return 0; } };
    // stealth column only when the unit can hit some stealth unit
    const cols = W.filter((wt) => wt !== 'Stealth' || T.some((ty) => atk(wt, ty) > 0));
    const anyAtk = T.some((ty) => W.some((wt) => atk(wt, ty) > 0));
    let tbl = '';
    if (anyAtk) {
      tbl = '<table class="ta-rb-atk"><tr><td></td>' + cols.map((c) => `<th>${c[0]}${c === 'Light' ? 't' : c === 'Heavy' ? 'v' : 't'}</th>`).join('') + '</tr>' +
        T.map((ty) => `<tr><th>${ty}</th>` + cols.map((wt) => { const v = atk(wt, ty); return `<td class="${v ? '' : 'ta-rb-0'}">${v || '–'}</td>`; }).join('') + '</tr>').join('') + '</table>';
    }
    const notes = [];
    const splash = Number(get(u, 'splash')) || 0, recoil = Number(get(u, 'recoil')) || 0, hp = Number(get(u, 'health')) || 0;
    if (splash > 0) notes.push('splash ' + splash);
    if (recoil > 0) notes.push(recoil >= hp ? 'destroyed when attacking' : 'recoil ' + recoil);
    if (get(u, 'zoc') === false) notes.push('ignores zone of control');
    const fixes = T.filter((ty) => W.some((wt) => fix(wt, ty) > 0));
    if (fixes.length) notes.push('fixes ' + fixes.join(', ').toLowerCase());
    const head = `<div class="ta-rb-name">${esc(it.title)} <span class="ta-rb-cost">${coin || ''}${it.cost}</span>` +
      (key ? `<span class="ta-rb-kk">${esc(key === ' ' ? '␣' : key.toUpperCase())}</span>` : '') + '</div>';
    if (brief) return head;
    return head +
      `<div class="ta-rb-sub">${esc(get(u, 'weight'))} ${esc(get(u, 'type'))} · ♥ ${hp} · def ${Number(get(u, 'defense')) || 0}</div>` +
      `<div class="ta-rb-prog">${esc(prog)}</div>` + tbl +
      (notes.length ? `<div class="ta-rb-notes">${notes.map(esc).join(' · ')}</div>` : '');
  }

  // ---------------------------------------------------------------------------
  // the ring
  // ---------------------------------------------------------------------------
  let open = null; // { modal, items, root, ... }

  function addStyle() {
    if (document.getElementById('ta-rb-style')) return;
    const s = document.createElement('style');
    s.id = 'ta-rb-style';
    s.textContent = `
      #ta-rb { font: 12px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff; }
      #ta-rb .ta-rb-ring { position: absolute; pointer-events: none; transform-origin: center; animation: ta-rb-in .11s ease-out; }
      @keyframes ta-rb-in { from { transform: scale(.85); opacity: 0; } to { transform: none; opacity: 1; } }
      @media (prefers-reduced-motion: reduce) { #ta-rb .ta-rb-ring { animation: none; } }
      #ta-rb svg { position: absolute; left: 0; top: 0; overflow: visible; }
      /* hit area: the whole tile (gaps included), so a click in a gap still picks */
      #ta-rb polygon.ta-rb-seg { pointer-events: all; cursor: pointer; fill: transparent; stroke: none; }
      #ta-rb polygon.ta-rb-seg.ta-rb-no { cursor: not-allowed; }
      #ta-rb polygon.ta-rb-hex { pointer-events: none; fill: rgba(20,20,20,.2); stroke: rgba(0,0,0,.35); stroke-width: 1; stroke-linejoin: round; }
      #ta-rb polygon.ta-rb-hex.ta-rb-hot { fill: var(--ta-rb-hot); stroke: var(--ta-rb-edge); stroke-width: 2.5; }
      #ta-rb polygon.ta-rb-hex.ta-rb-no.ta-rb-hot { fill: rgba(70,70,70,.6); stroke: rgba(0,0,0,.6); }
      #ta-rb polygon.ta-rb-midhex { pointer-events: none; fill: rgba(20,20,20,.45); stroke: var(--ta-rb-edge); stroke-width: 2; stroke-linejoin: round; }
      #ta-rb .ta-rb-it { position: absolute; width: 0; height: 0; pointer-events: none; }
      #ta-rb .ta-rb-it img.ta-rb-u { position: absolute; image-rendering: pixelated; object-fit: contain; }
      #ta-rb .ta-rb-it.ta-rb-no img.ta-rb-u { filter: grayscale(1) brightness(.9); opacity: .45; }
      #ta-rb .ta-rb-c { display: none; position: absolute; transform: translate(-50%, 0); font-weight: 800; font-size: 10.5px; color: #fff; background: #000;
        border-radius: 4px; padding: 0 4px 0 3px; line-height: 14px; white-space: nowrap; }
      #ta-rb .ta-rb-c img { width: 8px; margin: -2px 2px 0 0; vertical-align: middle; image-rendering: pixelated; }
      #ta-rb .ta-rb-it.ta-rb-no .ta-rb-c { color: #ff8a8a; }
      /* the key: a round pin on the hex's top point, like a nail */
      #ta-rb .ta-rb-k { position: absolute; transform: translate(-50%, -50%); width: 16px; height: 16px; border-radius: 50%; background: #000;
        color: #fff; font: 800 10px/16px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; text-align: center; box-shadow: 0 0 0 1.5px rgba(255,255,255,.85); }
      #ta-rb .ta-rb-it.ta-rb-no .ta-rb-k { color: #aaa; }
      #ta-rb .ta-rb-it.ta-rb-hot .ta-rb-k { background: #fff; color: #000; box-shadow: 0 0 0 1.5px #000; }
      /* clean look: key pins only while Alt is held (and while arranging) */
      #ta-rb:not(.ta-rb-keys) .ta-rb-k { display: none; }
      #ta-rb .ta-rb-k.ta-rb-own { box-shadow: 0 0 0 1.5px var(--ta-rb-edge); }
      #ta-rb .ta-rb-cost { font-weight: 700; font-size: 12px; margin-left: 4px; }
      #ta-rb .ta-rb-cost img { width: 9px; margin: -2px 2px 0 0; vertical-align: middle; image-rendering: pixelated; }
      #ta-rb .ta-rb-kk { display: inline-block; min-width: 16px; height: 16px; line-height: 16px; padding: 0 3px; box-sizing: border-box; border-radius: 8px;
        background: #fff; color: #000; text-align: center; font: 800 10px/16px system-ui, sans-serif; margin-left: 6px; vertical-align: 1px; }
      #ta-rb line.ta-rb-br { stroke: rgba(255,255,255,.5); stroke-width: 3; stroke-linecap: round; pointer-events: none; }
      #ta-rb polygon.ta-rb-free { pointer-events: all; fill: rgba(255,255,255,.08); stroke: rgba(255,255,255,.65); stroke-width: 1; stroke-dasharray: 3 3; }
      #ta-rb polygon.ta-rb-free.ta-rb-over, #ta-rb polygon.ta-rb-hex.ta-rb-over { stroke: #fff; stroke-width: 2.5; stroke-dasharray: none; }
      #ta-rb .ta-rb-tray { position: absolute; pointer-events: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 5px 8px;
        background: rgba(30,30,30,.92); border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,.35); max-width: 340px; min-height: 36px; font-size: 11px; }
      #ta-rb .ta-rb-tray.ta-rb-over { outline: 2px solid #fff; }
      #ta-rb .ta-rb-chip { width: 36px; height: 36px; border-radius: 6px; background: rgba(255,255,255,.08); cursor: grab; display: flex; align-items: center; justify-content: center; }
      #ta-rb .ta-rb-chip img { width: 30px; height: 30px; image-rendering: pixelated; pointer-events: none; }
      /* build-again hex: ↻ mark, dashed edge in your colour */
      #ta-rb polygon.ta-rb-hex.ta-rb-again { stroke: var(--ta-rb-edge); stroke-dasharray: 4 3; stroke-width: 1.5; }
      #ta-rb .ta-rb-re { position: absolute; transform: translate(-50%, -50%); font-weight: 900; color: var(--ta-rb-edge);
        text-shadow: 0 0 2px #000, 0 0 2px #000; line-height: 1; }
      /* spam hex (⧉ + xN), lit in your colour while spam mode is on; map outlines of its bases */
      #ta-rb .ta-rb-sp { position: absolute; transform: translate(-50%, -50%); text-align: center; line-height: 1; text-shadow: 0 0 2px #000, 0 1px 2px #000; white-space: nowrap; }
      #ta-rb .ta-rb-sp b { display: block; font-size: 20px; font-weight: 900; }
      #ta-rb .ta-rb-sp span { display: block; font-size: 11px; font-weight: 800; margin-top: 2px; }
      #ta-rb .ta-rb-sp i { font-style: normal; font-weight: 700; font-size: 9px; opacity: .75; margin-left: 2px; }
      #ta-rb .ta-rb-sp.ta-rb-all span { color: #ffd479; }
      #ta-rb .ta-rb-coins.ta-rb-warn { color: #ffb347; cursor: help; }
      #ta-rb polygon.ta-rb-hex.ta-rb-spam { stroke: var(--ta-rb-edge); stroke-width: 1.5; }
      #ta-rb polygon.ta-rb-hex.ta-rb-spam.ta-rb-on { fill: var(--ta-rb-hot); stroke-width: 2.5; }
      #ta-rb polygon.ta-rb-mark { fill: rgba(255,255,255,.12); stroke: var(--ta-rb-edge); stroke-width: 3; stroke-dasharray: 7 4; stroke-linejoin: round; }
      /* arrange mode: drag a hex onto another to swap */
      #ta-rb.ta-rb-arr polygon.ta-rb-seg { cursor: grab; }
      #ta-rb.ta-rb-arr polygon.ta-rb-hex { stroke-dasharray: 3 3; stroke: rgba(255,255,255,.6); }
      #ta-rb .ta-rb-it.ta-rb-drag { opacity: .35; }
      #ta-rb .ta-rb-ghost { position: absolute; pointer-events: none; image-rendering: pixelated; opacity: .85; transform: translate(-50%, -50%); }
      #ta-rb .ta-rb-set button.ta-rb-btn { font: inherit; font-size: 11.5px; background: #333; color: #fff; border: 1px solid #777; border-radius: 4px; padding: 1px 8px; cursor: pointer; }
      #ta-rb .ta-rb-mid { position: absolute; pointer-events: auto; display: flex; flex-direction: column; align-items: center; justify-content: center;
        text-align: center; cursor: default; clip-path: polygon(50% 0, 100% 23.5%, 100% 76.5%, 50% 100%, 0 76.5%, 0 23.5%); }
      #ta-rb .ta-rb-coins { font-weight: 800; font-size: 13px; line-height: 1.15; text-shadow: 0 1px 2px #000; }
      #ta-rb .ta-rb-coins img { width: 10px; margin: -3px 2px 0 0; image-rendering: pixelated; vertical-align: middle; }
      #ta-rb .ta-rb-after { font-size: 10px; min-height: 12px; line-height: 12px; color: rgba(255,255,255,.85); text-shadow: 0 1px 2px #000; white-space: nowrap; }
      #ta-rb .ta-rb-after.ta-rb-short { color: #ff8a8a; }
      #ta-rb .ta-rb-gear { border: 0; background: none; color: rgba(255,255,255,.55); font-size: 11px; line-height: 1; padding: 1px 3px; cursor: pointer; }
      #ta-rb .ta-rb-gear:hover { color: #fff; }
      #ta-rb .ta-rb-card { position: absolute; pointer-events: none; background: rgba(40,40,40,.93); border-radius: 10px;
        padding: 7px 10px; min-width: 150px; box-shadow: 0 2px 10px rgba(0,0,0,.35); white-space: nowrap; }
      #ta-rb .ta-rb-card.ta-rb-set { pointer-events: auto; white-space: normal; width: 240px; }
      #ta-rb .ta-rb-name { font-weight: 800; font-size: 13px; }
      #ta-rb .ta-rb-sub, #ta-rb .ta-rb-notes { color: rgba(255,255,255,.7); font-size: 11px; }
      #ta-rb .ta-rb-prog { margin: 3px 0; font-size: 11.5px; }
      #ta-rb table.ta-rb-atk { border-collapse: collapse; margin: 2px 0 3px; font: 11px/1.35 ui-monospace, Menlo, Consolas, monospace; }
      #ta-rb table.ta-rb-atk th { font-weight: 400; color: rgba(255,255,255,.55); text-align: left; padding: 0 8px 0 0; }
      #ta-rb table.ta-rb-atk tr:first-child th { text-align: center; padding: 0 3px; }
      #ta-rb table.ta-rb-atk td { text-align: center; padding: 0 3px; min-width: 22px; font-weight: 700; }
      #ta-rb table.ta-rb-atk td.ta-rb-0 { color: rgba(255,255,255,.3); font-weight: 400; }
      #ta-rb .ta-rb-set label { display: block; margin: 4px 0; font-size: 11.5px; }
      #ta-rb .ta-rb-set select, #ta-rb .ta-rb-set input[type=text] { font: inherit; font-size: 11.5px; margin-left: 4px;
        background: #222; color: #fff; border: 1px solid #666; border-radius: 4px; padding: 1px 4px; }
      #ta-rb .ta-rb-set input[type=text] { width: 150px; }
      #ta-rb .ta-rb-flash { position: absolute; transform: translate(-50%, -50%); pointer-events: none; font-weight: 800; font-size: 13px;
        padding: 2px 8px; border-radius: 8px; background: rgba(20,20,20,.85); white-space: nowrap;
        animation: ta-rb-flash .9s ease-out forwards; }
      @keyframes ta-rb-flash { 0% { opacity: 0; margin-top: 4px; } 15% { opacity: 1; margin-top: 0; } 70% { opacity: 1; } 100% { opacity: 0; margin-top: -14px; } }
    `;
    (document.head || document.documentElement).appendChild(s);
  }

  // inline, so no page rule (e.g. "body > div") can move or hide the layer
  const LAYER = 'position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;z-index:10060;pointer-events:none;display:block;transform:none';
  function layer() {
    let root = document.getElementById('ta-rb');
    if (!root) { root = document.createElement('div'); root.id = 'ta-rb'; root.style.cssText = LAYER; document.body.appendChild(root); }
    return root;
  }

  // ---- honeycomb geometry ---------------------------------------------------
  // Pointy-top hexes like the game's tiles (64 wide, 68 tall, rows 52 apart).
  // Spots around the base: ring 1 (the 6 neighbours), ring 2 (12), ring 3 ...,
  // each ring clockwise from straight up. Axial coordinates (q, r).
  const DIRS = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
  function ringSpots(k) {
    const out = [];
    let q = -k, r = 0; // start west, walk round
    for (let d = 0; d < 6; d++) for (let i = 0; i < k; i++) { out.push([q, r]); q += DIRS[d][0]; r += DIRS[d][1]; }
    const ang = ([a, b]) => (Math.atan2(a + b / 2, -b * 52 / 64) + 2 * Math.PI + 1e-6) % (2 * Math.PI);
    return out.sort((x, y) => ang(x) - ang(y));
  }
  function spots(n) {
    const out = [];
    for (let k = 1; out.length < n; k++) out.push(...ringSpots(k));
    return out.slice(0, n);
  }
  const hexPts = (cx, cy, w, h) => {
    const k = h * 16 / 68;
    return [[cx, cy - h / 2], [cx + w / 2, cy - h / 2 + k], [cx + w / 2, cy + h / 2 - k], [cx, cy + h / 2], [cx - w / 2, cy + h / 2 - k], [cx - w / 2, cy - h / 2 + k]]
      .map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  };

  function flash(x, y, text, color) {
    if (!document.body) return;
    addStyle();
    const f = document.createElement('div');
    f.className = 'ta-rb-flash';
    f.style.left = x + 'px'; f.style.top = y + 'px'; f.style.color = color || '#fff';
    f.textContent = text;
    layer().appendChild(f);
    setTimeout(() => f.remove(), 1000);
  }

  // byGame: the game itself hides/disposes its window (after a build), so
  // leave Bootstrap's dispose to it (dispose nulls the instance's methods)
  function close(byGame) {
    if (!open) return;
    const o = open;
    open = null;
    if (o.root.isConnected) o.root.remove();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('keyup', onKeyUp, true);
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('contextmenu', onContext, true);
    w.removeEventListener('scroll', follow, true);
    w.removeEventListener('resize', follow);
    // cancelled: let Bootstrap forget the (never shown) window, as the
    // game's Cancel button does
    if (byGame !== true) { try { o.realDispose(); } catch (e) { /* ignore */ } }
  }

  // i = entry index (the build-again hex, then the units in menu order)
  function pick(i) {
    if (!open || open.arrange) return;
    const e = open.entries[i];
    if (!e) return;
    if (e.spam) { open.toggleSpam(); return; }
    const it = e.it;
    if (open.spam) { buildSpam(it); return; }
    if (!it.afford) { // can't afford: say so in the centre, nothing else
      const after = open.root.querySelector('.ta-rb-after');
      if (after) { after.textContent = 'need ' + (it.cost - cash()); after.className = 'ta-rb-after ta-rb-short'; }
      return;
    }
    build(it, open.baseKey, open.baseC);
  }
  // the page scrolled or resized: the ring follows its base
  function follow() { if (open) open.place(); }
  // while a ring is open: once per frame, check where its base is on screen and
  // move the ring only when that changed (map dragged or zoomed, window resized,
  // the canvas moved by the page); costs one position lookup per frame
  function watch(o) {
    let sig = null;
    const tick = () => {
      if (open !== o) return; // closed or replaced: stop
      let p = null;
      try { p = o.baseC ? A.screen(o.baseC) : null; } catch (e) { /* ignore */ }
      const d = document.documentElement;
      const now = p ? `${p.cx.toFixed(1)},${p.cy.toFixed(1)},${p.size.toFixed(2)},${d.clientWidth},${d.clientHeight}` : '';
      if (sig !== null && now !== sig) o.place();
      sig = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // spam: the unit on every other own empty base of this type (as the game's
  // button does it), then on the clicked base with the game's own button
  function buildSpam(it) {
    const o = open, n = o.spamTargets.length + 1;
    if (!it.afford || cash() < it.cost * n) { refused(it.cost * n); return; }
    const id = idOf(it);
    let done = 0;
    for (const c of o.spamTargets) { try { if (A.buildAt(c, id, it.cost)) done++; } catch (e) { console.error(TAG, e); } }
    A.afterBuilds();
    if (o.baseKey && done) { const u = used[o.baseKey] || (used[o.baseKey] = {}); u[id] = (u[id] || 0) + done; store(UKEY, used); }
    const pos = screenOf(o.baseC);
    if (build(it, o.baseKey, o.baseC) && pos) {
      setTimeout(() => flash(pos.cx, pos.cy - pos.size * 0.55 - 18, '×' + (done + 1), (A.color(A.me()) || {}).lighter), 0);
    }
  }
  // own empty bases of the same type as the clicked one (not the clicked one)
  function spamTargetsOf(baseC) {
    if (!baseC) return [];
    const t = A.tileOf(baseC), tid = get(t, 'tileId'), me = A.me();
    return (A.coords() || []).filter((c) => c !== baseC && A.owner(c) === me && A.empty(c) && get(A.tileOf(c), 'tileId') === tid);
  }

  // the coin check said no: say how much the server really has
  function refused(cost, baseC) {
    const pos = screenOf(baseC || (open && open.baseC));
    const s = serverCoins();
    if (pos) flash(pos.cx, pos.cy - pos.size * 0.55, 'need ' + (cost - cash()) + (coinsOff() > 0 ? ' (server: ' + s + ')' : ''), '#ff8a8a');
  }
  // units the server would refuse are not affordable, whatever the game's counter says
  function checked(info) {
    const c = cash();
    return Object.assign({}, info, { items: info.items.map((it) => (it.afford && it.cost > c ? Object.assign({}, it, { afford: false }) : it)) });
  }
  // a tile you can see: its centre is on screen and not under the side panel
  // or anything else (the ring itself doesn't count)
  function onScreen(c, viewOnly) {
    const p = screenOf(c);
    if (!p) return false;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    if (p.cx < 0 || p.cy < 0 || p.cx >= vw || p.cy >= vh) return false;
    if (viewOnly) return true;
    let cv = null;
    try { cv = A.canvas(); } catch (e) { /* ignore */ }
    if (!document.elementsFromPoint) return true;
    for (const el of document.elementsFromPoint(p.cx, p.cy)) {
      if (el.closest && el.closest('#ta-rb')) continue;
      return !cv || el === cv;
    }
    return false;
  }

  // press the game's own button for this unit (doBuild + coins + queued save)
  function build(it, baseKey, baseC) {
    if (it.cost > cash()) { refused(it.cost, baseC); return false; }
    const before = A.coins();
    try { it.btn.onclick(); } catch (e) { console.error(TAG, e); }
    const done = A.coins() < before;
    if (done) {
      const id = get(it.unit, 'unitId');
      if (baseKey && id != null) {
        last[baseKey] = id; store(LKEY, last);
        const u = used[baseKey] || (used[baseKey] = {});
        u[id] = (u[id] || 0) + 1; store(UKEY, used);
      }
      const pos = screenOf(baseC);
      if (pos) flash(pos.cx, pos.cy - pos.size * 0.55, it.title, (A.color(A.me()) || {}).lighter);
    }
    return done;
  }

  function onKey(e) {
    if (!open) return;
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Alt') { e.preventDefault(); open.root.classList.add('ta-rb-keys'); return; }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (open.arrange) { if (open.setKey && open.setKey(e)) { e.preventDefault(); e.stopPropagation(); } return; }
    const key = e.key === ' ' || e.code === 'Space' ? ' ' : String(e.key).toLowerCase();
    const i = open.entries.findIndex((x) => x.key && x.key.toLowerCase() === key);
    if (i !== -1) { e.preventDefault(); e.stopPropagation(); pick(i); }
  }
  function onKeyUp(e) {
    if (open && e.key === 'Alt' && !open.arrange) { e.preventDefault(); open.root.classList.remove('ta-rb-keys'); }
  }
  // a press outside the ring closes it; the press still reaches the game
  function onOutside(e) {
    if (open && !hit(e)) close();
  }
  function onContext(e) {
    if (!open) return;
    e.preventDefault(); e.stopPropagation(); close();
  }
  // inside = a wedge, the centre or the settings card (not the empty corners)
  function hit(e) {
    const t = e.target;
    return !!(t && t.closest && (t.closest('#ta-rb .ta-rb-seg') || t.closest('#ta-rb .ta-rb-mid') || t.closest('#ta-rb .ta-rb-set') ||
      t.closest('#ta-rb .ta-rb-free') || t.closest('#ta-rb .ta-rb-tray')));
  }

  const baseNow = () => { try { return A.base(); } catch (e) { return null; } };
  const screenOf = (c) => { try { return c ? A.screen(c) : null; } catch (e) { return null; } };
  const keyOf = (c) => { try { return c ? String(get(A.tileOf(c), 'title')) : null; } catch (e) { return null; } };

  // ---- layouts ----------------------------------------------------------------
  // compact (by cost / most built first): the units you can afford fill the
  // spots in order, keys 1, 2, 3 ... in that order.
  // tree (custom or a preset): every unit has its own spot (branches as you
  // like), units you can't afford leave their spot empty, keys per unit
  // (yours, else 1, 2, 3 ... in spot order).
  const AGAIN = 'again';
  const MAX_RING = 3;
  const idOf = (it) => get(it.unit, 'unitId');
  const sameSpot = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
  const ringOf = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  const ALL = spots(3 * MAX_RING * (MAX_RING + 1)); // rings 1..3, ring by ring, clockwise from the top
  const spotIndex = (sp) => ALL.findIndex((x) => sameSpot(x, sp));
  const presetName = () => (String(settings.layout).startsWith('p:') ? settings.layout.slice(2) : null);
  function currentTree() {
    if (settings.layout === 'custom') return settings.custom;
    const n = presetName();
    return n ? settings.presets[n] || null : null;
  }
  const isTree = () => !!currentTree();

  function byCost(items) { return items.map((it, i) => [it, i]).sort((a, b) => a[0].cost - b[0].cost || a[1] - b[1]).map((x) => x[0]); }
  function ordered(items, baseKey) {
    const list = byCost(items);
    if (settings.layout === 'used') {
      const u = used[baseKey] || {};
      return list.map((it, i) => [it, i]).sort((a, b) => (u[idOf(b[0])] || 0) - (u[idOf(a[0])] || 0) || a[1] - b[1]).map((x) => x[0]);
    }
    return list;
  }
  const SPAM = 'spam', SPAM_KEY = 'a';
  let spamOffer = null; // { it, show, n, active } while a menu is built
  const againItem = (info, baseKey) => (baseKey && last[baseKey] != null ? info.items.find((x) => idOf(x) === last[baseKey]) || null : null);

  // compact: entries in spot order (the again hex first)
  function compactEntries(info, baseKey, all) {
    const out = [];
    const ag = againItem(info, baseKey);
    const sp = spamOffer && settings.spam ? spamOffer : null;
    if (settings.again && ag && (all || (ag.afford && !(sp && sp.active)))) out.push({ it: ag, again: true, id: AGAIN, key: ' ' });
    if (sp && (all || sp.show)) out.push({ it: sp.it, spam: true, id: SPAM, key: SPAM_KEY });
    let k = 0;
    for (const it of ordered(info.items, baseKey)) if (all || settings.showAll || it.afford) out.push({ it, id: idOf(it), key: settings.keys[k++] || null });
    out.forEach((e, i) => { e.spot = ALL[i]; });
    return out;
  }
  // tree: every unit at its spot; arrange = all of them, unplaced ones in the tray
  function treeEntries(info, baseKey, arrange) {
    const t = (currentTree() || {})[baseKey] || { at: {}, keys: {} };
    const at = t.at || {}, own = t.keys || {};
    const placed = [], loose = [];
    const ag = againItem(info, baseKey);
    const pool = byCost(info.items).map((it) => ({ it, id: idOf(it) }));
    if (settings.spam && spamOffer) pool.unshift({ it: spamOffer.it, id: SPAM, spam: true });
    if (settings.again) pool.unshift({ it: ag, id: AGAIN, again: true });
    for (const e of pool) (at[e.id] && ringOf(at[e.id]) <= MAX_RING ? placed : loose).push(e);
    placed.forEach((e) => { e.spot = at[e.id]; });
    // not placed (e.g. a unit this layout didn't know): first free spots
    if (!arrange) {
      for (const e of loose) {
        const sp = ALL.find((x) => !placed.some((p) => sameSpot(p.spot, x)));
        if (sp) { e.spot = sp; placed.push(e); }
      }
    }
    // keys: yours, then 1, 2, 3 ... in spot order skipping the ones taken
    const taken = new Set(Object.values(own).map((k) => String(k).toLowerCase()));
    const free = settings.keys.filter((k) => !taken.has(k.toLowerCase()));
    placed.slice().sort((a, b) => spotIndex(a.spot) - spotIndex(b.spot)).forEach((e) => {
      if (e.again) { e.key = ' '; return; }
      if (e.spam) { e.key = SPAM_KEY; return; }
      if (own[e.id]) { e.key = own[e.id]; e.ownKey = true; } else e.key = free.shift() || null;
    });
    const show = (e) => e.it && (arrange || (e.spam ? spamOffer.show : e.again ? e.it.afford && !spamOffer.active : (settings.showAll || e.it.afford)));
    return { entries: placed.filter(show), tray: arrange ? loose.filter((e) => e.it) : [] };
  }
  // branch lines: each hex joins a shown neighbour nearer the base (or the base)
  function branches(entries) {
    const out = [];
    const near = (sp) => DIRS.map(([dq, dr]) => [sp[0] + dq, sp[1] + dr]).filter((n) => ringOf(n) < ringOf(sp));
    for (const e of entries) {
      const ns = near(e.spot);
      if (ringOf(e.spot) === 1) { out.push([[0, 0], e.spot]); continue; }
      const par = ns.map((n) => entries.find((x) => sameSpot(x.spot, n))).find(Boolean);
      if (par) out.push([par.spot, e.spot]);
    }
    return out;
  }
  // make the shown layout a tree you can edit (custom): from a preset (copy)
  // or from the compact layout (every unit where it is now)
  function editableTree(info, baseKey) {
    if (settings.layout !== 'custom') {
      const from = currentTree();
      const tree = from ? JSON.parse(JSON.stringify(from)) : {};
      if (!from) {
        const at = {};
        compactEntries(info, baseKey, true).forEach((e) => { at[e.id] = e.spot; });
        if (settings.again && !at[AGAIN]) {
          // the again hex has a spot of its own even before anything was built
          const sp = ALL.find((x) => !Object.values(at).some((v) => sameSpot(v, x)));
          if (sp) at[AGAIN] = sp;
        }
        tree[baseKey] = { at, keys: {} };
      }
      settings.custom = tree;
      settings.layout = 'custom';
    }
    const t = settings.custom;
    if (!t[baseKey]) {
      const at = {};
      compactEntries(info, baseKey, true).forEach((e) => { at[e.id] = e.spot; });
      t[baseKey] = { at, keys: {} };
    }
    t[baseKey].at = t[baseKey].at || {};
    t[baseKey].keys = t[baseKey].keys || {};
    return t[baseKey];
  }

  // arrange: { baseC } = arrange mode; baseAgain: re-show for this base (after
  // a settings change, the last click wasn't on the map)
  function showRing(info, modalEl, realDispose, arrange, baseAgain, spamMode) {
    // re-showing the same window: keep it (disposing would null the methods
    // the game's buttons still call)
    close(open && open.modalEl === modalEl ? true : undefined);
    addStyle();
    const baseC = arrange ? arrange.baseC : (baseAgain || baseNow());
    const baseKey = keyOf(baseC);
    const infoAll = info;
    if (!arrange) info = checked(info); // coin check
    // spam: the same unit on your other empty bases of this type. Modes: 0 off,
    // 1 = the bases on screen (all of them with "on screen first" off), 2 = all
    const allT = arrange ? [] : spamTargetsOf(baseC);
    const viewOnly = !onScreen(baseC); // something lies over the map: just the window then
    const seen = settings.spamScreen ? allT.filter((c) => onScreen(c, viewOnly)) : allT;
    const offN = allT.length - seen.length;
    const mode = allT.length ? Math.max(0, Math.min(2, Number(spamMode) || 0)) : 0;
    const spamTargets = mode === 2 ? allT : seen, n = spamTargets.length + 1;
    const fitsN = (it, k) => it.afford && it.cost * k <= cash();
    const fits = (it) => fitsN(it, n);
    const canAll = offN > 0 && info.items.some((it) => fitsN(it, allT.length + 1));
    const spamOn = mode > 0;
    const nextMode = mode === 0 ? 1 : mode === 1 && canAll ? 2 : 0;
    spamOffer = settings.spam ? { it: { title: 'Spam', cost: 0, afford: true, img: null }, n, active: spamOn,
      show: allT.length > 0 && (seen.length ? info.items.some((it) => fitsN(it, seen.length + 1)) : canAll) } : null;
    if (spamOn) info = Object.assign({}, info, { items: info.items.map((it) => Object.assign({}, it, { afford: fits(it) })) });
    const tree = isTree();
    let entries, tray = [];
    if (tree) ({ entries, tray } = treeEntries(info, baseKey, !!arrange));
    else entries = compactEntries(info, baseKey, !!arrange);
    // can't afford anything: only the centre (coins, "need N", settings), no greyed units
    if (!arrange && settings.hideBroke && !info.items.some((it) => it.afford)) entries = [];
    if (arrange && !tree) entries = entries.filter((e) => true);
    const lines = tree || arrange ? branches(entries) : [];
    const hex = A.color(A.me()) || {};
    const hot = hex.darker || '#2b94cc', edge = hex.lightest || '#afe3ff';
    const NS = 'http://www.w3.org/2000/svg';
    const m = 6;
    let cx = 0, cy = 0, vw = 0, vh = 0, pitch = 64, ext = { l: 0, t: 0, r: 0, b: 0 };
    const coinSrc = info.coin ? info.coin.src : null;
    const coinImg = () => (coinSrc ? `<img src="${esc(coinSrc)}" alt="">` : '◎ ');

    const root = document.createElement('div');
    root.id = 'ta-rb';
    if (arrange) root.className = 'ta-rb-arr ta-rb-keys';
    root.style.cssText = LAYER;
    root.style.setProperty('--ta-rb-hot', hot);
    root.style.setProperty('--ta-rb-edge', edge);
    const ring = document.createElement('div');
    ring.className = 'ta-rb-ring';
    root.appendChild(ring);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', 1); svg.setAttribute('height', 1);
    ring.appendChild(svg);

    // free spots (arrange): every spot of rings 1-3 nobody uses
    const frees = [];
    if (arrange) {
      for (const sp of ALL) {
        if (entries.some((e) => sameSpot(e.spot, sp))) continue;
        const f = document.createElementNS(NS, 'polygon');
        f.setAttribute('class', 'ta-rb-free');
        svg.appendChild(f);
        frees.push({ el: f, spot: sp });
      }
    }
    const lineEls = lines.map(() => { const l = document.createElementNS(NS, 'line'); l.setAttribute('class', 'ta-rb-br'); svg.appendChild(l); return l; });
    const midHex = document.createElementNS(NS, 'polygon');
    midHex.setAttribute('class', 'ta-rb-midhex');
    svg.appendChild(midHex);
    const segs = [], hexes = [], its = [];
    entries.forEach((e, i) => {
      const it = e.it, no = !it.afford && !arrange;
      const hx = document.createElementNS(NS, 'polygon');
      hx.setAttribute('class', 'ta-rb-hex' + (no ? ' ta-rb-no' : '') + (e.again ? ' ta-rb-again' : '') + (e.spam ? ' ta-rb-spam' + (spamOn ? ' ta-rb-on' : '') : ''));
      svg.appendChild(hx);
      const p = document.createElementNS(NS, 'polygon');
      p.setAttribute('class', 'ta-rb-seg' + (no ? ' ta-rb-no' : ''));
      p.dataset.i = i;
      svg.appendChild(p);
      segs.push(p); hexes.push(hx);
      const d = document.createElement('div');
      d.className = 'ta-rb-it' + (no ? ' ta-rb-no' : '') + (e.again ? ' ta-rb-again' : '') + (e.spam ? ' ta-rb-spam' : '');
      d.dataset.i = i; d.dataset.cost = it.cost;
      const img = document.createElement('img');
      img.className = 'ta-rb-u'; img.alt = it.title;
      if (it.img && it.img.src) img.src = it.img.src;
      d.appendChild(img);
      const c = document.createElement('div');
      c.className = 'ta-rb-c';
      c.innerHTML = coinImg() + it.cost;
      d.appendChild(c);
      if (e.key) {
        const kk = document.createElement('div');
        kk.className = 'ta-rb-k' + (e.ownKey ? ' ta-rb-own' : '');
        kk.textContent = e.key === ' ' ? '␣' : e.key.toUpperCase();
        if (e.again) kk.title = 'Space';
        if (e.spam) kk.title = 'A';
        d.appendChild(kk);
      }
      if (e.again) { const r = document.createElement('div'); r.className = 'ta-rb-re'; r.textContent = '↻'; d.appendChild(r); }
      if (e.spam) {
        img.style.display = 'none';
        const more = !arrange && mode < 2 && offN > 0 ? `<i>+${offN}</i>` : '';
        const r = document.createElement('div'); r.className = 'ta-rb-sp' + (mode === 2 ? ' ta-rb-all' : '');
        r.innerHTML = `<b>⧉</b><span>${arrange ? 'Spam' : '×' + n + (mode === 2 ? ' all' : '')}${more}</span>`; d.appendChild(r);
      }
      ring.appendChild(d);
      its.push(d);
    });

    const centre = document.createElement('div');
    centre.className = 'ta-rb-mid';
    const off = arrange ? 0 : coinsOff();
    centre.innerHTML = `<div class="ta-rb-coins${off > 0 ? ' ta-rb-warn' : ''}">${off > 0 ? '⚠ ' : coinImg()}${arrange ? A.coins() : cash()}</div><div class="ta-rb-after"></div><button class="ta-rb-gear" title="Radial build settings">⚙</button>`;
    if (off > 0) centre.querySelector('.ta-rb-coins').title = `The game shows ${A.coins()} coins, but the server only has ${cash()} ` +
      '(Undo or Replay gave back coins already spent). Builds above that would fail with error 42.';
    ring.appendChild(centre);
    const after = centre.querySelector('.ta-rb-after');
    const cheapest = info.items.reduce((mn, it) => Math.min(mn, it.cost), Infinity);
    const idle = () => {
      if (arrange) { after.textContent = 'arrange'; after.className = 'ta-rb-after'; }
      else if (spamOn) { after.textContent = 'spam ×' + n + (mode === 2 ? ' all' : offN ? ' seen' : ''); after.className = 'ta-rb-after'; }
      else if (off > 0) { after.textContent = 'game: ' + A.coins(); after.className = 'ta-rb-after ta-rb-short'; }
      else if (!entries.length && info.items.length) { after.textContent = 'need ' + (cheapest - cash()); after.className = 'ta-rb-after ta-rb-short'; }
      else { after.textContent = ''; after.className = 'ta-rb-after'; }
    };
    idle();

    // map outlines of the bases spam builds on (shown while hovering in spam mode / the spam hex)
    const marks = document.createElementNS(NS, 'svg');
    marks.setAttribute('class', 'ta-rb-marks');
    marks.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;display:none';
    marks.setAttribute('width', 1); marks.setAttribute('height', 1);
    root.insertBefore(marks, ring);
    const drawMarks = () => {
      marks.innerHTML = '';
      for (const c of [baseC].concat(spamTargets)) {
        const p = screenOf(c);
        if (!p) continue;
        const pg = document.createElementNS(NS, 'polygon');
        pg.setAttribute('points', hexPts(p.cx, p.cy, p.size * 0.94, p.size * 0.94 * 68 / 64));
        pg.setAttribute('class', 'ta-rb-mark');
        marks.appendChild(pg);
      }
    };
    const showMarks = (on) => { if (on) drawMarks(); marks.style.display = on ? '' : 'none'; };

    // tray (arrange): units with no spot; drop a hex here to take it off
    let trayEl = null;
    if (arrange) {
      trayEl = document.createElement('div');
      trayEl.className = 'ta-rb-tray';
      trayEl.innerHTML = '<span>Not placed:</span>' + (tray.length ? '' : '<span style="opacity:.6">(none, drop a hex here to take it off)</span>');
      tray.forEach((e) => {
        const ch = document.createElement('div');
        ch.className = 'ta-rb-chip'; ch.title = e.again ? 'Build again (↻)' : e.spam ? 'Spam (⧉)' : e.it.title; ch.dataset.id = e.id;
        ch.innerHTML = e.again || e.spam ? `<span style="font-size:18px;font-weight:900">${e.spam ? '⧉' : '↻'}</span>` : `<img src="${esc(e.it.img ? e.it.img.src : '')}" alt="">`;
        trayEl.appendChild(ch);
      });
      root.appendChild(trayEl);
    }

    // one spot per map tile (hex = 7/8 of a tile x the size setting, so
    // there's a gap); follows the map's tile size (classic zoom, beta camera,
    // browser zoom), never smaller than 34 or bigger than 84 px per spot
    let at = null;
    const layout = () => {
      const p = screenOf(baseC);
      pitch = Math.max(34, Math.min(84, p && p.size ? p.size : 64));
      const sc = Math.max(0.5, Math.min(1, Number(settings.size) || 1));
      const hw = pitch * 7 / 8 * sc, hh = hw * 68 / 64, row = pitch * 52 / 64;
      const u = hw / 56; // 1 at a 64 px tile and full size
      at = ([q, r]) => [pitch * (q + r / 2), row * r];
      midHex.setAttribute('points', hexPts(0, 0, hw, hh));
      Object.assign(centre.style, { left: -hw / 2 + 'px', top: -hh / 2 + 'px', width: hw + 'px', height: hh + 'px', fontSize: Math.max(7, 10 * u) + 'px' });
      centre.querySelector('.ta-rb-coins').style.fontSize = Math.max(8, 12 * u) + 'px';
      after.style.fontSize = Math.max(7, 9.5 * u) + 'px';
      ext = { l: -pitch / 2, t: -hh / 2, r: pitch / 2, b: hh / 2 };
      const grow = (x, y) => {
        ext.l = Math.min(ext.l, x - pitch / 2); ext.r = Math.max(ext.r, x + pitch / 2);
        ext.t = Math.min(ext.t, y - hh / 2 - 8); ext.b = Math.max(ext.b, y + hh / 2);
      };
      frees.forEach((f) => { const [x, y] = at(f.spot); f.el.setAttribute('points', hexPts(x, y, hw, hh)); grow(x, y); });
      lines.forEach(([a, b], i) => {
        const [x1, y1] = at(a), [x2, y2] = at(b);
        Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => lineEls[i].setAttribute(k, v.toFixed(1)));
        lineEls[i].style.strokeWidth = Math.max(2, 3 * u) + 'px';
      });
      entries.forEach((e, i) => {
        const [x, y] = at(e.spot);
        hexes[i].setAttribute('points', hexPts(x, y, hw, hh));
        segs[i].setAttribute('points', hexPts(x, y, pitch, pitch * 68 / 64));
        const d = its[i];
        d.style.left = x.toFixed(1) + 'px'; d.style.top = y.toFixed(1) + 'px';
        const s = Math.round(hw * 0.8), img = d.querySelector('img');
        Object.assign(img.style, { width: s + 'px', height: s + 'px', left: -s / 2 + 'px', top: -s / 2 + 'px' });
        const kk = d.querySelector('.ta-rb-k');
        if (kk) {
          const z = Math.max(11, Math.round(16 * u));
          Object.assign(kk.style, { left: '0px', top: (-hh / 2 + 2) + 'px', width: z + 'px', height: z + 'px', lineHeight: z + 'px', fontSize: Math.max(7.5, 10 * u) + 'px' });
        }
        const re = d.querySelector('.ta-rb-re');
        if (re) Object.assign(re.style, { left: (-hw * 0.3) + 'px', top: (-hh * 0.22) + 'px', fontSize: Math.max(10, 14 * u) + 'px' });
        grow(x, y);
      });
    };

    const card = document.createElement('div');
    card.className = 'ta-rb-card';
    card.style.display = 'none';
    root.appendChild(card);
    // centred on the base, but the whole honeycomb on screen
    const place = () => {
      layout();
      vw = document.documentElement.clientWidth; vh = document.documentElement.clientHeight;
      const p = screenOf(baseC) || { cx: vw / 2, cy: vh / 2 };
      cx = Math.max(m - ext.l, Math.min(vw - m - ext.r, p.cx));
      cy = Math.max(m - ext.t, Math.min(vh - m - ext.b, p.cy));
      ring.style.left = cx + 'px'; ring.style.top = cy + 'px';
      if (trayEl) {
        const tw = trayEl.offsetWidth;
        trayEl.style.left = Math.round(Math.max(m, Math.min(vw - tw - m, cx - tw / 2))) + 'px';
        const below = cy + ext.b + 8;
        trayEl.style.top = Math.round(below + trayEl.offsetHeight < vh - m ? below : Math.max(m, cy + ext.t - 8 - trayEl.offsetHeight)) + 'px';
      }
      if (card.style.display !== 'none') placeCard();
      if (marks.style.display !== 'none') drawMarks();
    };
    // the card beside the honeycomb: right of it, else left
    const placeCard = () => {
      const cw = card.offsetWidth, ch = card.offsetHeight;
      let l = cx + ext.r + 10;
      if (l + cw > vw - m) l = cx + ext.l - 10 - cw;
      if (l < m) l = Math.max(m, Math.min(vw - cw - m, cx - cw / 2));
      card.style.left = Math.round(l) + 'px';
      card.style.top = Math.round(Math.max(m, Math.min(vh - ch - m, cy - ch / 2))) + 'px';
    };

    let hov = -1;
    const setHover = (i) => {
      if (hov === i) return;
      hov = i;
      if (open) open.hov = i;
      hexes.forEach((p, k) => p.classList.toggle('ta-rb-hot', k === i));
      its.forEach((d, k) => d.classList.toggle('ta-rb-hot', k === i));
      if (i < 0) { idle(); showMarks(false); if (!card.classList.contains('ta-rb-set')) card.style.display = 'none'; return; }
      const e = entries[i], it = e.it;
      const mult = spamOn && !e.spam && !e.again ? n : 1, left = cash() - it.cost * mult;
      showMarks(!arrange && (e.spam || spamOn));
      if (e.spam) {
        after.className = 'ta-rb-after'; after.textContent = arrange ? '' : '×' + n;
        if (!card.classList.contains('ta-rb-set')) {
          const kind = esc(baseKey || 'base') + 's', where = settings.spamScreen ? ' on screen' : '';
          const txt = arrange ? 'one unit on every empty base of this type' + (settings.spamScreen ? ' (on screen first, press again for all)' : '') :
            mode === 0 ? `one unit on each of your ${n} empty ${kind}${where}` + (offN ? ` <b>(+${offN} off screen: press A twice)</b>` : '') :
            nextMode === 2 ? `press again: all ${allT.length + 1} empty ${kind}, ${offN} of them off screen` :
            'back to building on this base only';
          card.innerHTML = `<div class="ta-rb-name">Spam <span class="ta-rb-kk">A</span></div><div class="ta-rb-sub">${txt}</div>`;
          card.style.display = 'block'; placeCard();
        }
        return;
      }
      if (!arrange) {
        after.className = 'ta-rb-after' + (left < 0 ? ' ta-rb-short' : '');
        after.textContent = left < 0 ? 'need ' + -left : '→ ' + left;
      }
      if (!card.classList.contains('ta-rb-set')) {
        // name, cost and key on top; the rest only with the stats card on
        card.innerHTML = statsHtml(mult > 1 ? Object.assign({}, it, { title: it.title + ' ×' + n, cost: it.cost * n }) : it, e.key, coinImg(), !settings.stats || arrange);
        card.style.display = 'block';
        placeCard();
      }
    };
    segs.forEach((p, i) => {
      p.addEventListener('mouseenter', () => setHover(i));
      p.addEventListener('mouseleave', () => setHover(-1));
      p.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pick(i); });
    });

    // ---- arrange: drag hexes to any spot, swap, tray; keys per hex --------
    const save = () => { store(SKEY, settings); settingsChanged(); };
    const rerender = (keepSettings = true) => {
      const mine = open;
      setTimeout(() => { if (open !== mine) return; showRing(info, modalEl, realDispose, { baseC }); if (keepSettings) openSettings(); }, 0);
    };
    let setKey = null;
    if (arrange) {
      const T = () => editableTree(info, baseKey);
      // hover a hex + press a key: that hex's key (Backspace / Delete: default)
      setKey = (ev) => {
        if (hov < 0) return false;
        const e = entries[hov];
        if (e.again || e.spam) return false;
        const t = T();
        if (ev.key === 'Backspace' || ev.key === 'Delete') delete t.keys[e.id];
        else if (ev.key.length === 1 && ev.key !== ' ' && ev.key.toLowerCase() !== SPAM_KEY) {
          const k = ev.key.toLowerCase();
          for (const id of Object.keys(t.keys)) if (String(t.keys[id]).toLowerCase() === k) delete t.keys[id];
          t.keys[e.id] = k;
        } else return false;
        save(); rerender();
        return true;
      };
      const targetAt = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return null;
        if (el.closest && el.closest('#ta-rb .ta-rb-tray')) return { tray: true };
        if (el.classList && el.classList.contains('ta-rb-seg')) return { entry: +el.dataset.i };
        const f = frees.find((x2) => x2.el === el);
        return f ? { spot: f.spot } : null;
      };
      const startDrag = (ev, id, src, img, sym) => {
        ev.preventDefault(); ev.stopPropagation();
        const g = document.createElement(img ? 'img' : 'div');
        g.className = 'ta-rb-ghost';
        if (img) { g.src = img; g.style.width = g.style.height = Math.round(pitch * 0.7) + 'px'; } else { g.textContent = sym || '↻'; g.style.fontSize = '22px'; g.style.fontWeight = '900'; }
        root.appendChild(g);
        if (src && src.el) src.el.classList.add('ta-rb-drag');
        let over = null;
        const hl = (t) => {
          if (over) over.classList.remove('ta-rb-over');
          over = !t ? null : t.tray ? trayEl : t.spot ? frees.find((f) => sameSpot(f.spot, t.spot)).el : hexes[t.entry];
          if (over) over.classList.add('ta-rb-over');
        };
        const move = (e2) => { g.style.left = e2.clientX + 'px'; g.style.top = e2.clientY + 'px'; g.style.display = 'none'; hl(targetAt(e2.clientX, e2.clientY)); g.style.display = ''; };
        const up = (e2) => {
          w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
          g.remove(); hl(null);
          if (src && src.el) src.el.classList.remove('ta-rb-drag');
          const t = targetAt(e2.clientX, e2.clientY);
          if (!t) return;
          const tr = T(), from = tr.at[id];
          if (t.tray) { if (!from) return; delete tr.at[id]; }
          else if (t.spot) tr.at[id] = t.spot;
          else if (t.entry != null) {
            const other = entries[t.entry];
            if (other.id === id) return;
            if (from) tr.at[other.id] = from; else delete tr.at[other.id];
            tr.at[id] = other.spot;
          }
          save(); rerender();
        };
        move(ev);
        w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
      };
      segs.forEach((p, i) => p.addEventListener('pointerdown', (ev) => startDrag(ev, entries[i].id, { el: its[i] }, entries[i].again || entries[i].spam ? null : its[i].querySelector('img').src, entries[i].spam ? '⧉' : '↻')));
      if (trayEl) trayEl.querySelectorAll('.ta-rb-chip').forEach((ch) => ch.addEventListener('pointerdown', (ev) => {
        const e = tray.find((x) => String(x.id) === ch.dataset.id);
        startDrag(ev, e.id, { el: ch }, e.again || e.spam ? null : e.it.img && e.it.img.src, e.spam ? '⧉' : '↻');
      }));
    }

    // ---- settings card ------------------------------------------------------
    const openSettings = () => {
      const o = open;
      if (!o) return;
      const c = o.card;
      c.classList.add('ta-rb-set');
      const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
      const names = Object.keys(settings.presets).sort();
      const layoutSel = `<select data-s="layout">${opt('cost', 'By cost', settings.layout)}${opt('used', 'Most built first', settings.layout)}` +
        names.map((n) => opt('p:' + n, n, settings.layout)).join('') + (settings.custom ? opt('custom', 'Custom', settings.layout) : '') + '</select>';
      const saveRow = `<label class="ta-rb-saverow" style="display:none">Name: <input type="text" data-name placeholder="e.g. Tanks right"> <button class="ta-rb-btn" data-a="save">Save</button></label>`;
      c.innerHTML = '<div class="ta-rb-name">Radial build</div>' +
        (o.arrange ?
          '<div class="ta-rb-notes">Drag a hex onto any free spot, onto another hex to swap, or into the tray to take it off. ' +
          'Hover a hex and press a key to give it that key (Backspace: back to the default).</div>' +
          `<label><button class="ta-rb-btn" data-a="done">Done</button> <button class="ta-rb-btn" data-a="saveas">Save as preset…</button> <button class="ta-rb-btn" data-a="reset">By cost</button></label>` + saveRow :
          `<label>Layout: ${layoutSel} <button class="ta-rb-btn" data-a="arrange">Arrange…</button></label>` +
          (settings.layout === 'custom' ? `<label><button class="ta-rb-btn" data-a="saveas">Save as preset…</button></label>` + saveRow : '') +
          (presetName() ? `<label><button class="ta-rb-btn" data-a="delete">Delete preset “${esc(presetName())}”</button></label>` : '') +
          `<label>Size: <select data-s="size">${opt(1, 'map tiles', settings.size)}${opt(0.85, 'smaller', settings.size)}${opt(0.7, 'small', settings.size)}</select></label>` +
          `<label><input type="checkbox" data-s="again"${settings.again ? ' checked' : ''}> "Build again" hex (↻, Space)</label>` +
          `<label><input type="checkbox" data-s="spam"${settings.spam ? ' checked' : ''}> "Spam" hex (⧉, A): one unit on all empty bases of this type</label>` +
          `<label><input type="checkbox" data-s="spamScreen"${settings.spamScreen ? ' checked' : ''}> Spam: bases on screen first, press again for all</label>` +
          `<label><input type="checkbox" data-s="check"${settings.check ? ' checked' : ''}> Coin check: never spend more than the server has (error 42 after Undo/Replay)</label>` +
          `<label>Rebuild last: <select data-s="rebuildMod">${['Ctrl', 'Alt', 'Shift', 'Meta', 'Off'].map((v) => opt(v, v, settings.rebuildMod)).join('')}</select> + click on a base</label>` +
          `<label>Default keys: <input type="text" data-s="keys" value="${esc(settings.keys.join(' '))}"></label>` +
          `<label><input type="checkbox" data-s="showAll"${settings.showAll ? ' checked' : ''}> Show units I can't afford (greyed)</label>` +
          `<label><input type="checkbox" data-s="hideBroke"${settings.hideBroke ? ' checked' : ''}> Can't afford anything: only show coins + ⚙</label>` +
          `<label><input type="checkbox" data-s="stats"${settings.stats ? ' checked' : ''}> Stats card on hover</label>` +
          '<div class="ta-rb-notes">Hold Alt to see the keys. Default keys go 1, 2, 3 … outward from the base; set your own per hex under Arrange.</div>');
      c.style.display = 'block';
      o.placeCard();
      const again = (arr) => { const mine = open; setTimeout(() => { if (open !== mine) return; showRing(info, modalEl, realDispose, arr ? { baseC } : null, baseC); openSettings(); }, 0); };
      c.querySelectorAll('[data-s]').forEach((f) => f.addEventListener('change', () => {
        const k = f.dataset.s;
        if (f.type === 'checkbox') settings[k] = f.checked;
        else if (k === 'keys') settings.keys = f.value.trim().split(/\s+/).filter(Boolean);
        else if (k === 'size') settings.size = Number(f.value);
        else settings[k] = f.value;
        store(SKEY, settings); settingsChanged();
        again(false);
      }));
      const nameIn = c.querySelector('[data-name]');
      if (nameIn) nameIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); c.querySelector('[data-a=save]').click(); } });
      c.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const a = b.dataset.a;
        if (a === 'arrange') again(true);
        else if (a === 'done') again(false);
        else if (a === 'reset') { settings.layout = 'cost'; store(SKEY, settings); settingsChanged(); again(true); }
        else if (a === 'saveas') { c.querySelector('.ta-rb-saverow').style.display = 'block'; nameIn.focus(); o.placeCard(); }
        else if (a === 'save') {
          const n = nameIn.value.trim();
          if (!n) { nameIn.focus(); return; }
          if (settings.layout !== 'custom') editableTree(info, baseKey);
          settings.presets[n] = JSON.parse(JSON.stringify(settings.custom));
          settings.layout = 'p:' + n; settings.custom = null;
          store(SKEY, settings); settingsChanged();
          again(!!o.arrange);
        } else if (a === 'delete') {
          delete settings.presets[presetName()]; settings.layout = 'cost'; store(SKEY, settings); settingsChanged(); again(false);
        }
      }));
    };
    centre.querySelector('.ta-rb-gear').addEventListener('click', (e) => {
      e.stopPropagation();
      if (card.classList.contains('ta-rb-set')) { card.classList.remove('ta-rb-set'); card.style.display = 'none'; return; }
      openSettings();
    });
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) root.addEventListener(t, (e) => { if (hit(e)) e.stopPropagation(); });

    document.body.appendChild(root);
    place();
    const old = document.querySelectorAll('#ta-rb');
    old.forEach((r) => { if (r !== root) r.remove(); });
    open = { root, entries, tray, baseKey, baseC, place, placeCard, card, arrange: !!arrange, modalEl, realDispose, setHover, setKey, hov: -1,
      spam: spamOn, spamTargets, toggleSpam: () => { const mine = open; setTimeout(() => { if (open === mine) showRing(infoAll, modalEl, realDispose, null, baseC, nextMode); }, 0); },
      // settings changed elsewhere (the settings window): draw this menu again with them
      redo: () => { const mine = open; setTimeout(() => { if (open === mine) showRing(infoAll, modalEl, realDispose, arrange ? { baseC } : null, baseC); }, 0); } };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('contextmenu', onContext, true);
    w.addEventListener('scroll', follow, true);
    w.addEventListener('resize', follow);
    watch(open);
  }

  // ---------------------------------------------------------------------------
  // bootstrap.Modal wrapper
  // ---------------------------------------------------------------------------
  // The instance is the real Bootstrap modal; only show/hide/dispose of the
  // build window are redirected to the ring.
  function onModal(inst, el) {
    const realShow = inst.show, realHide = inst.hide, realDispose = inst.dispose;
    let ours = false;
    inst.show = function () {
      let info = null;
      try { info = readBuildModal(el); } catch (e) { console.error(TAG, e); }
      if (!info) return realShow.apply(this, arguments);
      ours = true;
      try {
        info = checked(info); // coin check
        // rebuild: modifier+click builds the remembered unit right away
        if (modOn(lastPress)) {
          const base = baseNow(), key = keyOf(base);
          const it = key != null && last[key] != null ? info.items.find((x) => get(x.unit, 'unitId') === last[key]) : null;
          if (it && it.afford) {
            // the game is still inside its click handler (input locked):
            // press its button right after
            setTimeout(() => {
              let ok = false;
              try { ok = build(it, key, base); } catch (e) { console.error(TAG, e); }
              if (ok) { try { realDispose.call(inst); } catch (e) { /* ignore */ } } else showRing(info, el, () => realDispose.call(inst));
            }, 0);
            return undefined;
          }
          const pos = screenOf(base);
          if (it && pos) flash(pos.cx, pos.cy - pos.size * 0.55, 'need ' + (it.cost - cash()), '#ff8a8a');
        }
        showRing(info, el, () => realDispose.call(inst));
      } catch (e) {
        console.error(TAG, e);
        ours = false;
        close();
        return realShow.apply(this, arguments); // fall back to the game's window
      }
      return undefined;
    };
    inst.hide = function () {
      if (ours) { if (open && open.modalEl === el) close(true); return undefined; }
      return realHide.apply(this, arguments);
    };
    inst.dispose = function () {
      if (ours) { if (open && open.modalEl === el) close(true); try { return realDispose.apply(this, arguments); } catch (e) { return undefined; } }
      return realDispose.apply(this, arguments);
    };
  }

  function hookBootstrap() {
    const B = w.bootstrap;
    if (!B || !B.Modal || B.Modal.__taRadial) return;
    const Orig = B.Modal;
    const P = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget === P ? target : newTarget);
        try { onModal(inst, args[0]); } catch (e) { console.error(TAG, e); }
        return inst;
      },
      get(target, k, recv) { return k === '__taRadial' ? true : Reflect.get(target, k, recv); },
    });
    try { B.Modal = P; } catch (e) { console.warn(TAG, 'cannot wrap bootstrap.Modal', e); }
  }

  // ---------------------------------------------------------------------------
  // HOOKS: find the game instance on either frontend (same method as the other
  // scripts; chains onto their hooks in any order).
  // ---------------------------------------------------------------------------
  let found = false;
  const ours = new WeakSet();
  function foundGame(frontend, game) {
    if (found || !game) return;
    found = true;
    try { A = frontend === 'classic' ? classicAdapter(game) : betaAdapter(game); } catch (e) { console.error(TAG, e); return; }
    try { hookBank(game); } catch (e) { console.error(TAG, e); }
    w.TA = Object.assign(w.TA || {}, {
      radialBuild: { frontend, game, settings, last, used, get open() { return open; }, close,
        coins: () => ({ game: A.coins(), server: serverCoins(), fetched: bank.fetched, sent: bank.sent, queued: queuedCost() }),
        bank,
        reset() { Object.assign(settings, DEFAULTS, { keys: DEFAULTS.keys.slice(), custom: null, presets: {} }); store(SKEY, settings); } },
    });
    console.log(TAG, `ready (${frontend} frontend)`);
  }
  function wrapClassic(ctor) {
    const p = new Proxy(ctor, {
      construct(target, args, newTarget) {
        const game = Reflect.construct(target, args, newTarget);
        try { foundGame('classic', game); } catch (e) { console.error(TAG, e); }
        return game;
      },
    });
    ours.add(p);
    return p;
  }
  function hookClassic() {
    const d = Object.getOwnPropertyDescriptor(w, 'TAGame');
    if (!d) return;
    if (d.get) {
      if (d.get.__taRadial || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taRadial = true;
      Object.defineProperty(w, 'TAGame', {
        configurable: true, enumerable: d.enumerable, get: getter,
        set(v) { if (oldSet) oldSet.call(w, v); },
      });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game) return;
    let marked = false;
    try { marked = !!P.Game.__taRadial; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taRadial' ? true : Reflect.get(target, k, recv); },
    });
  }
  function checkHooks() {
    try { hookBootstrap(); } catch (e) { console.error(TAG, e); }
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  w.addEventListener('load', checkHooks, true);
  checkHooks();
  w.addEventListener('load', () => setTimeout(() => {
    if (found || !w.__taGame) return;
    const gm = w.__taGame;
    foundGame(fn(gm, 'getMap') ? 'classic' : 'beta', gm);
  }, 1500));

  // ---- settings window (settings.user.js), if installed ----------------------
  // Only real settings: the arranged layout (custom) and the saved presets are
  // data, Arrange / Save as preset / Delete preset are actions (own panel only).
  const layoutChoices = () => [{ value: 'cost', label: 'By cost' }, { value: 'used', label: 'Most built first' }]
    .concat(Object.keys(settings.presets).sort().map((n) => ({ value: 'p:' + n, label: n })))
    .concat(settings.custom ? [{ value: 'custom', label: 'Custom' }] : []);
  const settingsDef = {
    id: 'radial-build', name: 'Radial Build', version: '1.0.0',
    description: 'The build menu as a honeycomb around the base.',
    options: [],
    get: () => settings,
    set(key, value) {
      if (key === 'keysText') settings.keys = String(value || '').trim().split(/\s+/).filter(Boolean);
      else if (key === 'size') settings.size = Number(value);
      else settings[key] = value;
      store(SKEY, settings);
      if (open) open.redo(); // the own panel draws the open menu again too
    },
    // back to defaults; the arranged layout and saved presets are kept (they're data)
    reset() {
      Object.assign(settings, DEFAULTS, { keys: DEFAULTS.keys.slice(), custom: settings.custom, presets: settings.presets });
      store(SKEY, settings);
      if (open) open.redo();
    },
  };
  function settingsOptions() {
    return [
      { type: 'heading', label: 'Menu' },
      { key: 'layout', type: 'choice', label: 'Layout', choices: layoutChoices(), list: true,
        help: 'Your own layouts: ⚙ in the menu → Arrange… / Save as preset…' },
      { key: 'size', type: 'choice', label: 'Size', choices: [{ value: 1, label: 'map tiles' }, { value: 0.85, label: 'smaller' }, { value: 0.7, label: 'small' }] },
      { key: 'again', type: 'bool', label: '"Build again" hex (↻, Space)' },
      { key: 'showAll', type: 'bool', label: "Show units I can't afford (greyed)" },
      { key: 'hideBroke', type: 'bool', label: "Can't afford anything: only show coins + ⚙" },
      { key: 'stats', type: 'bool', label: 'Stats card on hover' },
      { type: 'heading', label: 'Spam' },
      { key: 'spam', type: 'bool', label: '"Spam" hex (⧉, A): one unit on all empty bases of this type' },
      { key: 'spamScreen', type: 'bool', label: 'Spam: bases on screen first, press again for all', when: { key: 'spam', is: true } },
      { type: 'heading', label: 'Coins' },
      { key: 'check', type: 'bool', label: 'Coin check: never spend more than the server has (error 42 after Undo/Replay)' },
      { type: 'heading', label: 'Keys' },
      { key: 'rebuildMod', type: 'choice', label: 'Rebuild last: … + click on a base', list: true,
        choices: ['Ctrl', 'Alt', 'Shift', 'Meta', 'Off'] },
      { key: 'keysText', type: 'text', label: 'Default keys', placeholder: '1 2 3 4 5 6 7 8 9 0 q w e r t y u i o p',
        help: 'Hold Alt to see the keys. Default keys go 1, 2, 3 … outward from the base; set your own per hex under Arrange.' },
    ];
  }
  let layoutSig = '';
  const joinSettings = () => {
    settingsDef.options = settingsOptions();
    layoutSig = JSON.stringify(layoutChoices());
    document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
  };
  // the own panel saved a change: an open settings window shows it (and the
  // layout list again, when presets came or went)
  function settingsChanged() {
    if (JSON.stringify(layoutChoices()) !== layoutSig) joinSettings();
    document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'radial-build' } }));
  }
  joinSettings();
  document.addEventListener('ta-settings:hello', joinSettings);
}

// Inject into the page context (works in Tampermonkey, Violentmonkey and
// Greasemonkey 4 alike).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taRadialBuildPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();