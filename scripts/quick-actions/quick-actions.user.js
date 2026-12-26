// ==UserScript==
// @name         Tiny Attack - Quick Actions
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/quick-actions/quick-actions.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/quick-actions/quick-actions.user.js
// @description  Capture, heal, undo and deselect right on the unit: small hex chips on the corners of your selected unit's tile (and an undo chip on the unit you acted with last), always shown or only on hover (setting). Capture first, heal with the tile's real heal value, undo on the unit of the last staged action (a quiet mark shows which one), deselect. Hotkeys C / H / U / X, changeable. Everything goes through the game's own functions, staged like a manual action. Plan Mode safe. Needs "Tiny Attack - Library" (library.user.js); joins the Settings window (settings.user.js) if installed. Works on the classic (view.html) and the beta (test.html) frontend.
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
 *   Chips: your selected unit's tile (your turn) shows small hexagons on its
 *   corners, one per thing it can do right now (setting: always, the default,
 *   or only while the mouse is on the tile):
 *     upper left   capture (flag in your colour), else heal
 *     upper right  undo (round arrow), when this unit did the last staged action
 *     lower left   heal, when capture took the upper left
 *     bottom       deselect, on every selected unit (setting, default on)
 *   With nothing selected, your unit under the mouse shows its capture / heal
 *   chips too (setting, default on), without selecting it; a chip acts on it at
 *   once. With a unit selected, only that unit shows chips (and the undo chip).
 *   Heal shows the tile's real heal value (+1 outside, +3 for ships on a naval
 *   base / aircraft on an airport, +6 on a hospital ...). The chips stay while
 *   the mouse is on the tile or on a chip, and close when it leaves, so they
 *   never sit in the way of a move. A click on the tile itself (not a chip)
 *   still goes to the game.
 *
 *   Undo: the unit of the last staged action (move, retreat, capture, heal,
 *   build) carries the undo chip (also when the unit is done for this turn;
 *   on hover only: a quiet undo mark, the chip opens on hover). Undo is the game's own Undo (it only
 *   takes back the last action), so after one undo the mark jumps to the unit
 *   of the action before, and so on. Hovering the undo chip after a move
 *   outlines the tile the unit goes back to. Attacks and fixes are sent to the
 *   server at once: nothing before them can be undone, so no mark then.
 *
 *   Hotkeys (by key position, changeable): C capture, H heal, X deselect act
 *   on the selected unit, or with nothing selected on your unit under the
 *   mouse; U undo. A short note says why when something can't be done.
 *
 *   Plan Mode: while planning, the undo chip and U take back the plan's last
 *   step (Plan Mode's own undo) and sit on that step's unit; capture becomes a
 *   plan step like the game's capture click; heal is not part of a plan, so the
 *   heal chip is hidden there.
 *
 *   Settings: the key badge next to the game's "heal +N" button in the unit
 *   panel shows the heal key; a click opens the settings: the Settings window's
 *   page (settings.user.js) if installed, else the library's small window.
 *   Saved per browser (localStorage 'ta-quick-actions'). Needs the shared
 *   library (library.user.js): it loads and saves the settings, presses the
 *   keys (also the Settings window's touch bar: capture, heal, undo) and
 *   brings the shared look (dark badge; monochrome chips).
 *
 *   Console: TA.quickActions.settings, .capture(x, y), .heal(x, y), .undo(),
 *   .deselect(), .chipsFor(x, y), .state()
 */

function taQuickActionsPage() {
  'use strict';

  const TAG = '[TA-quick]';
  const VERSION = '1.0.0';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';

  // ---------------------------------------------------------------------------
  // settings (per browser), joining the Settings window, keys: the shared library
  // (library.user.js). The game hooks below stay outside it and only start the
  // script once the library has said it is on.
  // ---------------------------------------------------------------------------
  const ID = 'quick-actions';
  const DEFAULT_KEYS = { capture: 'KeyC', heal: 'KeyH', undo: 'KeyU', deselect: 'KeyX' };
  const DEFAULTS = { chips: true, always: true, marker: true, desel: true, idle: true };
  let ME = null, LIB = null, settings = null;
  let look = { theme: 'light', colorblind: 'off' };
  let Q = null;                        // the running script (core), for the actions
  const waiting = [];                  // core waits for the library
  const ICONS = {
    capture: 'M6 21V4h11l-2 4 2 4H6',
    heal: 'M12 5v14M5 12h14',
    undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
    deselect: 'M6 6l12 12M18 6L6 18',
  };
  const action = (what, extra) => Object.assign({
    run: (ctx) => { if (Q) Q.key(what, ctx); },
    available: (ctx) => !!Q && Q.available(what, ctx),
    icon: ICONS[what],
  }, extra);
  const withLib = (cb) => (w.TA && w.TA.lib ? cb(w.TA.lib) : document.addEventListener('ta-lib:ready', () => cb(w.TA.lib), { once: true }));
  withLib((lib) => {
    const me = lib.script({
      id: ID, name: 'Quick Actions', version: VERSION, category: 'Playing',
      description: 'Capture, heal, undo and deselect as small chips on your unit, and as keys.',
      storage: 'ta-quick-actions',
      defaults: Object.assign({}, DEFAULTS, { keys: Object.assign({}, DEFAULT_KEYS) }),
      uses: ['theme', 'colorblind'],
      options: [
        { key: 'chips', type: 'bool', label: "Chips on the unit's tile" },
        { key: 'always', type: 'bool', label: 'Always show them', help: 'Off: only while hovering the unit.', when: { key: 'chips', is: true } },
        { key: 'desel', type: 'bool', label: 'Deselect chip (X) on every selected unit', when: { key: 'chips', is: true } },
        { key: 'idle', type: 'bool', label: 'Chips on your unit under the mouse', help: 'While no unit is selected: what it can do right now (capture, heal).', when: { key: 'chips', is: true } },
        { key: 'marker', type: 'bool', label: 'Undo mark on the last unit', help: 'When the chips show only on hover.', when: (v) => v.chips && !v.always },
        { type: 'heading', label: 'Hotkeys' },
        Object.assign({ key: 'keys.capture', type: 'hotkey', label: 'Capture' }, action('capture', { bar: true })),
        Object.assign({ key: 'keys.heal', type: 'hotkey', label: 'Heal' }, action('heal', { bar: true })),
        Object.assign({ key: 'keys.undo', type: 'hotkey', label: 'Undo' }, action('undo', { bar: true })),
        Object.assign({ key: 'keys.deselect', type: 'hotkey', label: 'Deselect' }, action('deselect')),
      ],
      apply(key, value) {
        // one key, one action: a key given to one takes it from the others
        if (key && key.startsWith('keys.') && value) {
          const a = key.slice(5);
          let moved = false;
          for (const k of Object.keys(settings.keys)) if (k !== a && settings.keys[k] === value) { settings.keys[k] = ''; moved = true; }
          if (moved) ME.changed();
        }
        if (Q) Q.refresh();
      },
    });
    if (!me) return;                   // turned off in the Settings window: nothing at all
    ME = me; LIB = lib; settings = me.settings;
    lib.onLook((l) => { look = l; if (Q) Q.restyle(); });
    while (waiting.length) waiting.shift()();
  });
  setTimeout(() => { if (!(w.TA && w.TA.lib)) console.warn(TAG, 'needs "Tiny Attack - Library" (library.user.js)'); }, 5000);
  const whenLib = (cb) => { if (ME) cb(); else waiting.push(cb); };

  // point in a pointy-top hex (the game's tile shape) given its bounding rect
  function inHex(r, x, y) {
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
    const wd = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, d = Math.abs(x - (r.left + wd / 2)) / (wd / 2);
    return y >= r.top + k * d && y <= r.bottom - k * d;
  }

  // Plan Mode (if loaded): its virtual board, its undo
  const PM = () => (w.TA && w.TA.planMode) || null;
  const planActive = () => { const p = PM(); try { return !!(p && fn(p, 'active') && p.active()); } catch (e) { return false; } };

  // ---------------------------------------------------------------------------
  // adapters: the little that differs between the frontends
  // ---------------------------------------------------------------------------
  function classicAdapter(g) {
    const TW = 64, TH = 68, TO = 16;
    const map = () => g.getMap();
    // the classic queue (save_action) is private: mirror it from save() and
    // the Undo button; the button only exists while the queue isn't empty
    const stack = [];
    const undoBtn = () => { const i = document.querySelector('#game-undo .fa-undo'); const b = i && i.closest('button'); return b && !b.disabled ? b : null; };
    return {
      name: 'classic', game: g,
      ready: () => !!(map() && map().getCoordinates && map().getCoordinates().length && fn(map(), 'getCanvas') && map().getCanvas()),
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(), Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      tile: (c) => c.getTileData().tile,
      selected: () => map().getSelectedCoordinate(),
      locked: () => (fn(g, 'getIsLocked') ? g.getIsLocked() : false),
      myTurn: () => { const me = g.getThisPlayer(); return !!(g.getStarted() && !g.getFinished() && me != null && g.getActivePlayer() === me); },
      me: () => g.getThisPlayer(),
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      canHeal: (c) => g.canHeal(c),
      canCapture: (c) => g.canCapture(c),
      // the panel's heal button
      heal(c) {
        if (!(g.canHeal(c) && g.doHeal(c))) return false;
        g.save('heal', [c.getX(), c.getY()]);
        map().setSelectedCoordinate(c.hasUsableUnitProgression() ? c : null);
        g.updateUnitStats(c); g.updateTileStats(c); g.redraw();
        return true;
      },
      // a click on the selected unit's own tile
      capture(c) {
        if (!(g.canCapture(c) && g.doCapture(c))) return false;
        g.save('capture', [c.getX(), c.getY()]);
        c.removeUnitProgression('capture');
        g.updateUnitStats(c); g.updateTileStats(c);
        map().clearCaches();
        map().setSelectedCoordinate(null);
        g.redraw();
        return true;
      },
      deselect() { map().setSelectedCoordinate(null); g.redraw(); },
      reselect(c) { map().setSelectedCoordinate(c); g.updateUnitStats(c); g.updateTileStats(c); g.redraw(); },
      track() {
        const orig = g.save;
        g.save = function (action, data, cb) {
          const r = orig.apply(this, arguments);
          try {
            if (!planActive() && action !== 'draw' && action !== 'chat') {
              if (cb !== undefined) stack.length = 0; else stack.push([action, Array.isArray(data) ? data.slice() : data]);
            }
          } catch (e) { /* ignore */ }
          return r;
        };
        // the game's own Undo button (ours presses it too)
        document.addEventListener('click', (e) => {
          const b = e.target && e.target.closest && e.target.closest('#game-undo button');
          if (b && !planActive() && !b.disabled && !g.getIsLocked()) stack.pop();
        }, true);
      },
      lastAction() { if (!undoBtn()) stack.length = 0; return stack[stack.length - 1] || null; },
      canUndo: () => !!undoBtn() && !g.getIsLocked(),
      doUndo() { const b = undoBtn(); if (!b) return false; b.click(); return true; },
      board: () => (fn(map(), 'getCanvas') ? map().getCanvas() : null),
      screenRect(c) {
        const cv = this.board(), r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, right: r.left + (x + TW * z) * k, bottom: r.top + (y + TH * z) * k };
      },
      // where the engine takes a click as this tile: map.getCoordinateByClick
      // uses rows of 52 px (a rectangle; the hex's lower tip is the row below)
      inside(c, x, y) {
        const r = this.screenRect(c), b = r.top + (r.bottom - r.top) * (TH - TO) / TH;
        return x >= r.left && x < r.right && y >= r.top && y < b;
      },
      // the unit panel is rebuilt here (the heal button lives in it)
      statsHook(cb) { const o = g.updateUnitStats; g.updateUnitStats = function () { const r = o.apply(this, arguments); try { cb(); } catch (e) { console.error(TAG, e); } return r; }; },
    };
  }

  function betaAdapter(g) {
    let tw = 64, rowH = 52, measured = false;
    function measure() {
      if (measured) return;
      const cx = g.coordinate.find((c) => c.x > 0), cy = g.coordinate.find((c) => c.y > 0);
      if (cx && cx.posX !== undefined) tw = cx.posX / (cx.x + (cx.y % 2) / 2);
      if (cy && cy.posY !== undefined) rowH = cy.posY / cy.y;
      if (!(tw > 0)) tw = 64;
      if (!(rowH > 0)) rowH = tw * 52 / 64;
      measured = true;
    }
    const cam = () => g.mainScene.cameras.main;
    const ui = () => g.interface;
    return {
      name: 'beta', game: g,
      ready: () => !!(g.mainScene && g.mainScene.cameras && g.mainScene.cameras.main && g.coordinate && g.coordinate.length && g.coordinate[0].posX !== undefined && g.canvas && g.interface),
      coords: () => g.coordinate,
      X: (c) => c.x, Y: (c) => c.y,
      has: (c) => c.hasUnit(),
      ud: (c) => c.unit,
      tile: (c) => c.tile.tile,
      selected: () => g.getSelectedCoordinate(),
      locked: () => !!g.isLocked,
      myTurn: () => { const me = g.thisPlayer; return !!(g.started && !g.finished && me != null && g.activePlayer === me); },
      me: () => g.thisPlayer,
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      canHeal: (c) => g.canHeal(c),
      canCapture: (c) => g.canCapture(c),
      heal(c) {
        if (!(g.canHeal(c) && g.doHeal(c))) return false;
        g.save('heal', [c.x, c.y]);
        g.setSelectedCoordinate(c.hasUsableUnitProgression() ? c : null);
        ui().updateUnitStats(c); ui().updateTileStats(c);
        if (fn(g, 'changed')) g.changed();
        return true;
      },
      capture(c) {
        if (!(g.canCapture(c) && g.doCapture(c))) return false;
        g.setSelectedCoordinate(c); // as the game does (previous / next unit buttons)
        g.save('capture', [c.x, c.y]);
        c.removeUnitProgression('capture');
        ui().updateUnitStats(c); ui().updateTileStats(c);
        g.clearCaches();
        g.setSelectedCoordinate(null);
        if (fn(g, 'changed')) g.changed();
        return true;
      },
      deselect() { g.setSelectedCoordinate(null); if (fn(g, 'changed')) g.changed(); },
      reselect(c) { g.setSelectedCoordinate(c); ui().updateUnitStats(c); ui().updateTileStats(c); if (fn(g, 'changed')) g.changed(); },
      track() { /* public queue: game.save_action */ },
      lastAction() { const q = g.save_action || []; return q[q.length - 1] || null; },
      canUndo: () => !!(fn(g, 'canUndo') && g.canUndo()) && !g.isLocked,
      doUndo() { if (!fn(g, 'doUndo')) return false; g.doUndo(); return true; },
      board: () => g.canvas,
      screenRect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = (wx) => r.left + (wx - p0.x) * sx * k, toY = (wy) => r.top + (wy - p0.y) * sy * k;
        return { left: toX(c.posX), top: toY(c.posY), right: toX(c.posX + tw), bottom: toY(c.posY + rowH + tw / 4) };
      },
      // the tile sprite's input polygon: the whole hex
      inside(c, x, y) { return inHex(this.screenRect(c), x, y); },
      statsHook(cb) { const I = ui(), o = I.updateUnitStats; I.updateUnitStats = function () { const r = o.apply(this, arguments); try { cb(); } catch (e) { console.error(TAG, e); } return r; }; },
    };
  }

  // ---------------------------------------------------------------------------
  // pixel icons (in the sprites' style: black outline, chunky pixels)
  // ---------------------------------------------------------------------------
  // [x, y, w, h, colour] in icon pixels; 'S' = the shape colour (white), the
  // outline is drawn around shapes marked with an outline flag
  const ICON = {
    // the capture flag: grey pole, cloth in the player's colours
    flag: { w: 11, h: 17, ox: -1, oy: -2, px: 1.8, rects: (c) => [
      [-1, -2, 3, 17, '#000'], [1, -1, 9, 8, '#000'], [0, -1, 1, 15, '#8a8a8a'], [0, -1, 1, 1, '#e6e6e6'],
      [1, 0, 8, 6, c.dark], [1, 0, 8, 5, c.main], [1, 0, 8, 1, c.light]] },
    // heal: the red cross of the hospital tile and the medic
    // (monochrome: white with a light grey edge)
    cross: { w: 11, h: 11, ox: -1, oy: -1, px: 2.2, rects: (c) => [
      [2, -1, 5, 11, '#000'], [-1, 2, 11, 5, '#000'], [3, 0, 3, 9, c.cross || '#e3242b'], [0, 3, 9, 3, c.cross || '#e3242b'],
      [3, 0, 3, 1, c.crossLight || '#ff7b7b'], [0, 3, 3, 1, c.crossLight || '#ff7b7b']] },
    // undo: the round arrow of the game's Undo button, in pixels
    undo: { w: 10, h: 9, ox: 0, oy: 0, px: 2.2, outline: true, rects: () => [
      [4, 0, 3, 1], [7, 1, 1, 1], [8, 2, 1, 1], [9, 3, 1, 3], [8, 6, 1, 1], [7, 7, 1, 1], [4, 8, 3, 1], [3, 7, 1, 1], [2, 6, 1, 1],
      [0, 0, 1, 4], [1, 3, 3, 1], [1, 1, 1, 1], [2, 2, 1, 1], [3, 1, 1, 1]] },
  };
  function iconSvg(name, cx, cy, f, colours) {
    const I = ICON[name], s = I.px * f;
    const tx = cx - (I.ox + I.w / 2) * s, ty = cy - (I.oy + I.h / 2) * s;
    const rects = I.rects(colours || {});
    const rs = (dx, dy, fill) => rects.map((r) => `<rect x="${r[0] + dx}" y="${r[1] + dy}" width="${r[2]}" height="${r[3]}" fill="${fill || r[4]}"/>`).join('');
    const body = I.outline ? rs(-1, 0, '#000') + rs(1, 0, '#000') + rs(0, -1, '#000') + rs(0, 1, '#000') + rs(0, 0, '#fff') : rs(0, 0);
    return `<g transform="translate(${tx.toFixed(1)},${ty.toFixed(1)}) scale(${s.toFixed(3)})" shape-rendering="crispEdges">${body}</g>`;
  }
  function deselSvg(cx, cy, f) {
    const s = 1.6 * f, x = cx - 4 * s, y = cy - 4 * s;
    return `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${s.toFixed(3)})"><path d="M0,0 L8,8 M8,0 L0,8" stroke="#000" stroke-width="4.5" stroke-linecap="square"/>` +
      '<path d="M0,0 L8,8 M8,0 L0,8" stroke="#fff" stroke-width="2" stroke-linecap="square"/></g>';
  }

  // ---------------------------------------------------------------------------
  // core
  // ---------------------------------------------------------------------------
  function core(A) {
    let xyList = null, xyIndex = null;
    const at = (x, y) => {
      const list = A.coords();
      if (list !== xyList || xyIndex.size !== list.length) { xyList = list; xyIndex = new Map(); for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c); }
      return xyIndex.get(x + ',' + y) || null;
    };
    const mine = (c) => !!(c && A.has(c) && A.ud(c).player === A.me());
    const healOf = (c) => { try { return Number(A.ud(c).unit.getTileUnitByTile(A.tile(c)).heal) || 0; } catch (e) { return 0; } };
    const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
    A.track();

    // the tile under a screen point (estimate from one tile, then the engine's click area)
    function tileAt(x, y) {
      const list = A.coords(), c0 = list && list[0];
      if (!c0) return null;
      const r0 = A.screenRect(c0), tw = r0.right - r0.left, rowH = (r0.bottom - r0.top) * 52 / 68;
      const gy = A.Y(c0) + Math.round((y - (r0.top + r0.bottom) / 2) / rowH);
      const gx = A.X(c0) + Math.round((x - (r0.left + r0.right) / 2 - ((gy & 1) - (A.Y(c0) & 1)) * tw / 2) / tw);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const c = at(gx + dx, gy + dy);
        if (c && A.inside(c, x, y)) return c;
      }
      return null;
    }

    // ---- undo: which unit, can it, do it ---------------------------------------
    // the last action's unit: where it ends up (move/retreat: the target tile)
    let planCache = { t: 0, v: null };
    function planLast() {
      const now = performance.now();
      if (now - planCache.t > 200) {
        planCache.t = now;
        planCache.v = safe(() => { const s = PM().state(), p = s.plans[s.active], st = p && p.steps[p.steps.length - 1]; return st || null; }, null);
      }
      return planCache.v;
    }
    function undoInfo() {
      if (!A.myTurn()) return null;
      if (planActive()) {
        const st = planLast();
        if (!st) return null;
        const move = st.kind === 'move' || st.kind === 'retreat';
        return { c: at(move ? st.x2 : st.x1, move ? st.y2 : st.y1), from: move ? at(st.x1, st.y1) : null, plan: true };
      }
      const a = A.lastAction();
      if (!a || !A.canUndo()) return null;
      const d = a[1] || [], move = a[0] === 'move' || a[0] === 'retreat';
      return { c: at(move ? d[2] : d[0], move ? d[3] : d[1]), from: move ? at(d[0], d[1]) : null, plan: false };
    }
    function doUndo() {
      if (planActive()) { const p = PM(); if (p && fn(p, 'undo')) { p.undo(); planCache.t = 0; return true; } return false; }
      if (!A.canUndo()) return false;
      return A.doUndo();
    }

    // ---- chips -----------------------------------------------------------------
    // what unit c offers right now, in slot order
    // hov: c is your unit under the mouse while nothing is selected (setting): it shows what it can
    // do right now too (capture after a move as well; heal only before it moves or acts, the game's rule)
    function chipsFor(c, ui, hov) {
      if (!c || !A.myTurn() || A.locked() || !mine(c)) return [];
      const out = [];
      const sel = A.selected() === c;
      const un = ui === undefined ? undoInfo() : ui;
      // capture / heal: the selected unit, or (setting) the hovered one while nothing is selected
      const can = sel || !!(hov && settings.idle && !A.selected());
      const capture = can && safe(() => A.canCapture(c), false);
      const heal = can && !planActive() && safe(() => A.canHeal(c), false);
      const undo = !!(un && un.c === c);
      // undo always upper right; capture first, then heal, fill upper left, then lower left
      const free = ['ul', 'll'];
      if (capture) out.push({ act: 'capture', slot: free.shift() });
      if (heal) out.push({ act: 'heal', slot: free.shift(), value: healOf(c) });
      if (undo) out.push({ act: 'undo', slot: 'ur' });
      // deselect: on every selected unit (setting), so the X is always in the same place
      if (sel && settings.desel) out.push({ act: 'deselect', slot: 'b' });
      return out;
    }

    // ---- why something can't be done (the note) ---------------------------------
    function whyNot(c, what) {
      if (!A.myTurn()) return 'not your turn';
      if (what === 'undo') return 'nothing to undo';
      if (!c) return 'select a unit first';
      if (!mine(c)) return 'not your unit';
      if (what === 'deselect') return 'not selected';
      const d = A.ud(c), u = d.unit;
      if (what === 'heal') {
        if (planActive()) return 'no heal in plan mode';
        const max = Number(u.getHealth ? u.getHealth() : u.health) || 0;
        if (!(Number(d.health) < max)) return 'already at full health';
        if (healOf(c) <= 0) return "this tile doesn't heal it";
        const prog = (u.getProgression ? u.getProgression() : u.progression) || [];
        if ((d.progression || []).length !== prog.length) return 'only before it moves or acts';
        return "can't heal here";
      }
      return "can't capture here";
    }

    // ---- actions -------------------------------------------------------------
    function act(what, c) {
      if (!A.myTurn() || A.locked()) { note(c, whyNot(c, what)); return false; }
      let done = false, r = null;
      const prev = A.selected();
      try { r = c ? A.screenRect(c) : null; } catch (e) { r = null; }
      try {
        if (what === 'undo') done = !!undoInfo() && doUndo();
        else if (!c || !mine(c)) done = false;
        else if (what === 'deselect') { if (A.selected() === c) { A.deselect(); done = true; } }
        else if (what === 'heal') { const hp = healOf(c); done = !planActive() && A.canHeal(c) && A.heal(c); if (done && r) flash(r, '+' + hp); }
        else if (what === 'capture') done = A.canCapture(c) && A.capture(c);
      } catch (e) { console.error(TAG, e); done = false; }
      if (!done) note(c, whyNot(c, what));
      // acted on another unit than the selected one (hovered, not selected): keep the selection
      if (done && (what === 'heal' || what === 'capture') && prev && prev !== c && mine(prev) && A.selected() !== prev) {
        try { if (prev.hasUsableUnitProgression()) A.reselect(prev); } catch (e) { /* ignore */ }
      }
      open = null; hoverChip = null; idleUnit = null; draw(true);
      return done;
    }

    // ---- hotkeys: the library (or the Settings window) presses them -------------
    // same rules as the old key handler: on your turn the key always answers (a note says
    // why when it can't); on the touch bar only what the selected unit can do now
    let mouse = null;
    const ringOpen = () => !!document.querySelector('#ta-rb .ta-rb-ring'); // Radial Build's menu is open: its keys
    function keyTarget(what, ctx) {
      if (what === 'undo') return null;
      const p = ctx && ctx.pointer;      // null on touch: then only the selected unit
      let c = A.selected();
      if (!mine(c)) c = null;
      // nothing selected: the unit in focus (under the mouse, its chips up; also with the mouse on one of its chips)
      if (!c && p && !A.selected() && (what === 'capture' || what === 'heal') && focusUnit && mine(focusUnit)) c = focusUnit;
      if (!c && p) { const h = safe(() => tileAt(p.x, p.y), null); if (mine(h)) c = h; }
      return c;
    }
    function keyAvailable(what, ctx) {
      if (!A.myTurn() || ringOpen()) return false;
      if (!ctx || ctx.source === 'key') return true;
      if (A.locked()) return false;
      if (what === 'undo') return !!undoInfo();
      const c = A.selected();
      if (!mine(c)) return false;
      if (what === 'capture') return safe(() => A.canCapture(c), false);
      if (what === 'heal') return !planActive() && safe(() => A.canHeal(c), false);
      return true;
    }

    // ---- overlay ---------------------------------------------------------------
    let layer = null, svg = null, lastKey = '', open = null, hoverChip = null, focusUnit = null;
    function addStyle() {
      if (document.getElementById('ta-qa-style')) return;
      const s = document.createElement('style');
      s.id = 'ta-qa-style';
      s.textContent = `
        #ta-qa { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 10050; pointer-events: none; }
        #ta-qa svg { position: fixed; left: 0; top: 0; overflow: visible; pointer-events: none; image-rendering: pixelated; }
        #ta-qa .ta-qa-chip { pointer-events: all; cursor: pointer; }
        #ta-qa .ta-qa-off, #ta-qa .ta-qa-off .ta-qa-chip { pointer-events: none; cursor: default; }
        #ta-qa .ta-qa-flash { position: fixed; transform: translate(-50%, -50%); font: 900 15px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff;
          text-shadow: -2px 0 #000, 2px 0 #000, 0 -2px #000, 0 2px #000, -1.5px -1.5px #000, 1.5px -1.5px #000, -1.5px 1.5px #000, 1.5px 1.5px #000;
          white-space: nowrap; pointer-events: none; animation: ta-qa-flash .9s ease-out forwards; }
        #ta-qa .ta-qa-flash.note { font-size: 12px; font-weight: 800; color: #ff9b9b; }
        @keyframes ta-qa-flash { 0% { opacity: 0; margin-top: 4px; } 15% { opacity: 1; margin-top: 0; } 70% { opacity: 1; } 100% { opacity: 0; margin-top: -14px; } }
        .ta-qa-kbd { display: inline-block; margin-left: 4px; min-width: 18px; padding: 0 4px; border-radius: 4px; border: 1px solid #adb5bd; background: #fff; color: #495057;
          font: 700 10px/16px ui-monospace, Menlo, Consolas, monospace; text-align: center; cursor: pointer; vertical-align: middle; }
        .ta-qa-kbd:hover { border-color: #495057; color: #000; }
        .ta-qa-kbd.ta-qa-dark { border-color: #6c757d; background: #343a40; color: #dee2e6; }
        .ta-qa-kbd.ta-qa-dark:hover { border-color: #dee2e6; color: #fff; }
        #ta-qa.ta-qa-mono .ta-qa-flash.note { color: #fff; font-style: italic; }
      `;
      (document.head || document.documentElement).appendChild(s);
    }
    function ensureLayer() {
      if (layer && layer.isConnected) return;
      addStyle();
      layer = document.createElement('div'); layer.id = 'ta-qa';
      layer.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;z-index:10050;pointer-events:none;display:block;transform:none';
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      layer.appendChild(svg);
      document.body.appendChild(layer);
      // chips: the game must not see these presses (classic canvas onclick,
      // Phaser input, Bulk Move's selection)
      for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick', 'contextmenu']) {
        svg.addEventListener(t, (e) => { if (e.target.closest && e.target.closest('.ta-qa-chip')) { e.stopPropagation(); if (t === 'contextmenu') e.preventDefault(); } });
      }
      svg.addEventListener('click', (e) => {
        const ch = e.target.closest && e.target.closest('.ta-qa-chip');
        if (!ch) return;
        e.preventDefault(); e.stopPropagation();
        const c = at(+ch.dataset.x, +ch.dataset.y);
        act(ch.dataset.act, c);
      });
    }
    function flash(r, text, cls) {
      ensureLayer();
      const f = document.createElement('div');
      f.className = 'ta-qa-flash' + (cls ? ' ' + cls : '');
      f.style.left = (r.left + r.right) / 2 + 'px'; f.style.top = (r.top - 4) + 'px';
      f.textContent = text;
      layer.appendChild(f);
      setTimeout(() => f.remove(), 1000);
    }
    function note(c, text) {
      if (!text) return;
      let r = null;
      try { r = c ? A.screenRect(c) : null; } catch (e) { r = null; }
      if (!r && mouse) r = { left: mouse.clientX, right: mouse.clientX, top: mouse.clientY - 10, bottom: mouse.clientY };
      if (r) flash(r, text, 'note');
    }

    // where the chips of a tile sit (screen px) and how big
    function geometry(c) {
      const r = A.screenRect(c), wd = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + wd / 2;
      // size: grows with the tile up to normal zoom, then stays put (30 px), so zoomed in
      // the chips get smaller next to the tile instead of reaching over the neighbours
      // sized on screen: a touchpad / pinch zoom (visualViewport.scale) blows the whole page
      // up, the chips too; divide it out so they stay 22–30 screen px however far you pinch
      const vs = Math.max(1, (w.visualViewport && w.visualViewport.scale) || 1);
      const cw = Math.min(30, Math.max(22, wd * vs * 0.46)) / vs, chh = cw * 46 / 44;
      // zoomed in, the chips also move in from the corner onto the unit's own tile
      // (none at normal zoom, all the way in once the chip is a quarter of the tile)
      const t = Math.max(0, Math.min(1, (0.46 - cw / wd) / 0.21)), cy = r.top + h / 2;
      const pull = (x, y) => { const d = Math.hypot(cx - x, cy - y) || 1, m = t * cw * 0.6; return [x + (cx - x) / d * m, y + (cy - y) / d * m]; };
      return { r, cw, chh, vs, f: cw / 44, slot: { ul: pull(r.left, r.top + k), ur: pull(r.right, r.top + k), ll: pull(r.left, r.bottom - k), b: pull(cx, r.bottom) } };
    }
    const hexChip = (x, y, cw, chh) => {
      const kk = chh * 16 / 68;
      return [[x, y - chh / 2], [x + cw / 2, y - chh / 2 + kk], [x + cw / 2, y + chh / 2 - kk], [x, y + chh / 2], [x - cw / 2, y + chh / 2 - kk], [x - cw / 2, y - chh / 2 + kk]]
        .map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    };
    const hexTile = (r) => {
      const wd = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + wd / 2;
      return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]
        .map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    };

    // which unit's chips are open: the mouse is on its tile or on one of its chips
    // (hover mode) whose chips are open: the mouse is on its tile or on one of its chips
    const xyOf = (c) => A.X(c) + ',' + A.Y(c);
    // Near = on its tile (the whole hex, also the lower tip), on a chip, or close to a
    // chip's spot (the deselect chip hangs below the tile: the way down to it crosses
    // a strip that is neither); after leaving, it stays open a moment (GRACE)
    const GRACE = 300;
    let nearUnit = null, nearAt = 0;
    function near(c, x, y, hov) {
      if (A.inside(c, x, y) || inHex(A.screenRect(c), x, y)) return true;
      const G = geometry(c);
      return chipsFor(c, undefined, hov).some((ch) => { const [sx, sy] = G.slot[ch.slot]; return Math.hypot(x - sx, y - sy) < G.cw * 0.8; });
    }
    function openUnit(candidates) {
      if (!mouse) return null;
      const now = performance.now();
      let c = null;
      if (hoverChip) c = candidates.find((u) => hoverChip.endsWith('@' + xyOf(u))) || null;
      if (!c) c = candidates.find((u) => safe(() => near(u, mouse.clientX, mouse.clientY), false)) || null;
      if (c) { nearUnit = c; nearAt = now; return c; }
      if (nearUnit && candidates.includes(nearUnit) && now - nearAt < GRACE) return nearUnit;
      nearUnit = null;
      return null;
    }

    let idleUnit = null, idleAt = 0;
    function idleOpen(cands) {
      // only while nothing is selected: with a unit selected, only that one shows its chips
      if (!settings.idle || !mouse || A.selected()) { idleUnit = null; return null; }
      const now = performance.now(), ok = (c) => c && mine(c) && chipsFor(c, undefined, true).some((x) => x.act === 'capture' || x.act === 'heal');
      let c = null;
      if (hoverChip) { const m = /@(-?\d+),(-?\d+)$/.exec(hoverChip); const h = m ? at(+m[1], +m[2]) : null; if (ok(h)) c = h; }
      if (!c) { const h = safe(() => tileAt(mouse.clientX, mouse.clientY), null); if (ok(h)) c = h; }
      if (!c && idleUnit && ok(idleUnit) && safe(() => near(idleUnit, mouse.clientX, mouse.clientY, true), false)) c = idleUnit;
      if (c) { idleUnit = c; idleAt = now; return c; }
      if (idleUnit && ok(idleUnit) && now - idleAt < GRACE) return idleUnit;
      idleUnit = null;
      return null;
    }

    function draw(force) {
      if (!document.body) return;
      ensureLayer();
      let html = '', key = '';
      try {
        if (settings.chips && A.myTurn() && !A.locked()) {
          const un = undoInfo();
          const s = A.selected();
          const cands = [mine(s) ? s : null, un && un.c && mine(un.c) ? un.c : null].filter((c, i, a) => c && a.indexOf(c) === i);
          // always: the selected unit's chips and the last unit's undo chip stay up;
          // hover: only the hovered one's, the last unit gets a quiet mark
          const units = settings.always ? cands : [openUnit(cands)].filter(Boolean);
          // (setting) nothing selected: your unit under the mouse shows what it can do, on hover only
          const idle = idleOpen(cands);
          if (idle && !units.includes(idle)) units.push(idle);
          open = units[0] || null;
          const colours = A.color(A.me()) || {};
          // monochrome (Settings window): greys only, the chips are told apart by their icons anyway
          const C = look.colorblind === 'mono'
            ? { main: '#9a9a9a', dark: '#4a4a4a', light: '#d0d0d0', hot: '#5a5a5a', edge: '#ffffff', cross: '#ffffff', crossLight: '#cfcfcf' }
            : { main: colours.normal || '#2b94cc', dark: colours.darkest || '#174f6d', light: colours.lighter || '#6cc0ea',
              hot: colours.darker || '#1d6f99', edge: colours.lightest || '#afe3ff' };
          // focus: the unit whose chip is under the mouse, else the hovered unit (nothing
          // selected); the other units' chips step back (dimmed, switched off, drawn below it)
          let focus = null;
          focusUnit = null;
          if (hoverChip) focus = units.find((u) => hoverChip.endsWith('@' + xyOf(u))) || null;
          if (!focus && idle) focus = idle;
          if (focus) { units.splice(units.indexOf(focus), 1); units.push(focus); focusUnit = focus; }
          const keys = [];
          for (const u of units) {
            const chips = chipsFor(u, un, u === idle);
            if (!chips.length) continue;
            const G = geometry(u), dim = !!focus && u !== focus;
            keys.push(['o', xyOf(u), dim ? 'd' : '', chips.map((x) => x.act + x.slot + (x.value || '')).join(','), G.r.left.toFixed(1), G.r.top.toFixed(1), G.cw.toFixed(1)].join('|'));
            const body = unitChips(u, chips, G, C, un);
            if (dim) html += `<g class="ta-qa-off" opacity="0.3">${body}</g>`; // switched off while another unit is in focus
            else {
              // the focused unit that isn't the selected one: a thin outline ties its chips to it
              if (focus === u && u !== s) html += `<polygon points="${hexTile(G.r)}" fill="none" stroke="${C.edge}" stroke-width="${(2.5 * G.f).toFixed(1)}" stroke-opacity="0.85" stroke-linejoin="round" pointer-events="none"/>`;
              html += body;
            }
          }
          key = keys.join('#') + '|' + hoverChip + '|' + look.colorblind;
          if (!html && !settings.always && settings.marker && un && un.c && mine(un.c)) {
            // the quiet undo mark on the last unit
            const G = geometry(un.c), [x, y] = G.slot.ur, cw = G.cw * 0.62, chh = G.chh * 0.62;
            key = ['m', A.X(un.c), A.Y(un.c), G.r.left.toFixed(1), G.r.top.toFixed(1), G.cw.toFixed(1)].join('|');
            html = `<g opacity="0.85" pointer-events="none"><polygon points="${hexChip(x, y, cw, chh)}" fill="rgba(20,20,20,.5)" stroke="rgba(0,0,0,.6)" stroke-width="1"/>` +
              iconSvg('undo', x, y, G.f * 0.62) + '</g>';
          }
        } else { open = null; focusUnit = null; }
      } catch (e) { html = ''; key = ''; open = null; focusUnit = null; }
      if (!html) { hoverChip = null; key = ''; }
      if (!force && key === lastKey) return;
      lastKey = key;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      svg.setAttribute('width', vw); svg.setAttribute('height', vh);
      svg.innerHTML = html;
    }
    // one unit's chips (and the undo preview while its undo chip is hovered)
    function unitChips(u, chips, G, C, un) {
      let html = '';
      const at2 = '@' + xyOf(u);
      {
        {
          {
              // undo preview: the tile a moved unit goes back to
              if (hoverChip === 'undo' + at2 && un && un.from) {
                const rf = A.screenRect(un.from), [ax, ay] = [(G.r.left + G.r.right) / 2, (G.r.top + G.r.bottom) / 2], [bx, by] = [(rf.left + rf.right) / 2, (rf.top + rf.bottom) / 2];
                html += `<polygon points="${hexTile(rf)}" fill="${C.main}" fill-opacity="0.18" stroke="${C.edge}" stroke-width="${(3 * G.f).toFixed(1)}" stroke-dasharray="6 5" stroke-linejoin="round"/>` +
                  `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#fff" stroke-width="${(3 * G.f).toFixed(1)}" stroke-dasharray="1 7" stroke-linecap="round"/>`;
              }
              for (const ch of chips) {
                const [x, y] = G.slot[ch.slot], hot = hoverChip === ch.act + at2;
                const fill = hot ? C.hot : 'rgba(20,20,20,.45)', stroke = hot ? C.edge : 'rgba(0,0,0,.6)', sw = (hot ? 2.5 : 1.5) / G.vs;
                let icon = '';
                if (ch.act === 'capture') icon = iconSvg('flag', x, y, G.f, C);
                else if (ch.act === 'heal') icon = iconSvg('cross', x, y, G.f, C);
                else if (ch.act === 'undo') icon = iconSvg('undo', x, y, G.f);
                else icon = deselSvg(x, y, G.f);
                // an invisible hit area 30 % bigger than the chip: a click a little off still counts
                html += `<g class="ta-qa-chip" data-act="${ch.act}" data-x="${A.X(u)}" data-y="${A.Y(u)}">` +
                  `<polygon class="ta-qa-hit" points="${hexChip(x, y, G.cw * 1.3, G.chh * 1.3)}" fill="rgba(0,0,0,0)"/>` +
                  `<polygon points="${hexChip(x, y, G.cw, G.chh)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>${icon}</g>`;
                if (ch.act === 'heal') {
                  const fs = Math.max(10, 15 * G.f * G.vs) / G.vs;
                  // right of the chip, on the unit's own tile (above it would sit on the neighbour's health label)
                  html += `<text x="${(x + 0.5 * G.cw + 3 / G.vs).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="start" dominant-baseline="central" ` +
                    `font-family="system-ui,-apple-system,'Segoe UI',Roboto,sans-serif" font-weight="900" font-size="${fs.toFixed(1)}" fill="#fff" ` +
                    `stroke="#000" stroke-width="${(fs / 3.7).toFixed(1)}" paint-order="stroke" stroke-linejoin="round" pointer-events="none">+${ch.value}</text>`;
                }
              }
            }
          }
      }
      return html;
    }
    w.addEventListener('mousemove', (e) => {
      mouse = e;
      const ch = e.target && e.target.closest ? e.target.closest('#ta-qa .ta-qa-chip') : null;
      hoverChip = ch ? ch.dataset.act + '@' + ch.dataset.x + ',' + ch.dataset.y : null;
      draw();
    }, { capture: true, passive: true });
    w.addEventListener('pointermove', (e) => { mouse = e; }, { capture: true, passive: true });
    document.addEventListener('mouseleave', () => { mouse = null; hoverChip = null; draw(); });
    function loop() { try { draw(); } catch (e) { /* keep going */ } requestAnimationFrame(loop); }

    // ---- a key badge next to the game's heal button: the heal key, opens the settings
    function decorate() {
      addStyle();
      for (const ic of document.querySelectorAll('button .fa-medkit')) {
        const btn = ic.closest('button');
        if (!btn || (btn.nextElementSibling && btn.nextElementSibling.classList.contains('ta-qa-kbd'))) continue;
        const k = document.createElement('span');
        k.className = 'ta-qa-kbd';
        k.textContent = ME.keyLabel('keys.heal');
        k.title = 'Quick Actions: heal hotkey (click for settings)';
        k.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); ME.openSettings(); });
        btn.insertAdjacentElement('afterend', k);
      }
      restyle();
    }
    function refreshBadges() { for (const k of document.querySelectorAll('.ta-qa-kbd')) k.textContent = ME.keyLabel('keys.heal'); }
    // the shared look (Settings window: theme, colour-blind mode)
    function restyle() {
      for (const k of document.querySelectorAll('.ta-qa-kbd')) k.classList.toggle('ta-qa-dark', look.theme === 'dark');
      if (layer) layer.classList.toggle('ta-qa-mono', look.colorblind === 'mono');
      draw(true);
    }
    A.statsHook(() => setTimeout(decorate, 0));
    Q = {
      key: (what, ctx) => act(what, keyTarget(what, ctx)),
      available: keyAvailable,
      refresh() { refreshBadges(); draw(true); },
      restyle,
    };

    // ---- console ---------------------------------------------------------------
    w.TA = Object.assign(w.TA || {}, {
      quickActions: {
        frontend: A.name, game: A.game, settings, version: VERSION,
        capture: (x, y) => act('capture', at(x, y)),
        heal: (x, y) => act('heal', at(x, y)),
        deselect: () => act('deselect', A.selected()),
        undo: () => act('undo', null),
        chipsFor: (x, y) => chipsFor(at(x, y)),
        tileAt,
        state: () => {
          const s = A.selected(), un = undoInfo();
          return { selected: s ? [A.X(s), A.Y(s)] : null, canHeal: !!(s && safe(() => A.canHeal(s), false)), canCapture: !!(s && safe(() => A.canCapture(s), false)),
            last: un && un.c ? [A.X(un.c), A.Y(un.c)] : null, plan: planActive(), open: open ? [A.X(open), A.Y(open)] : null, hoverChip,
            chips: open ? chipsFor(open, un) : [], myTurn: A.myTurn(), mouse: mouse ? [mouse.clientX, mouse.clientY] : null };
        },
        reset() { ME.def.reset(); ME.changed(); },
      },
    });
    const start = () => { ensureLayer(); decorate(); loop(); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    console.log(TAG, `ready (${A.name} frontend)`);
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
    let A;
    try { A = frontend === 'classic' ? classicAdapter(game) : betaAdapter(game); } catch (e) { console.error(TAG, e); return; }
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      let ok = false;
      try { ok = A.ready(); } catch (e) { /* not yet */ }
      if (ok) { clearInterval(t); whenLib(() => { try { core(A); } catch (e) { console.error(TAG, e); } }); }
      else if (tries > 1200) { clearInterval(t); console.warn(TAG, 'game did not become ready'); }
    }, 100);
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
      if (d.get.__taQuick || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taQuick = true;
      Object.defineProperty(w, 'TAGame', { configurable: true, enumerable: d.enumerable, get: getter, set(v) { if (oldSet) oldSet.call(w, v); } });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game) return;
    let marked = false;
    try { marked = !!P.Game.__taQuick; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taQuick' ? true : Reflect.get(target, k, recv); },
    });
  }
  function checkHooks() {
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  checkHooks();
  w.addEventListener('load', () => setTimeout(() => {
    if (found || !w.__taGame) return;
    const gm = w.__taGame;
    foundGame(fn(gm, 'getMap') ? 'classic' : 'beta', gm);
  }, 1500));
}

// Inject into the page context (works in Tampermonkey, Violentmonkey and
// Greasemonkey 4 alike).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taQuickActionsPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();