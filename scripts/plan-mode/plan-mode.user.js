// ==UserScript==
// @name         Tiny Attack - Plan Mode
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/plan-mode/plan-mode.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/plan-mode/plan-mode.user.js
// @description  Plan a complex attack on a virtual copy of the board before you make it: move, attack and fix as usual, pick how each attack ends (Likely / Cautious / Worst / Best, or click a result), fork a plan B at any step, drag steps into another order. A plan check plays the plan through with random results by the real odds: steps that may break get a badge and a "Make plan B" button, and a better order (fewest broken steps) is suggested. Nothing is sent to the server while planning. Then play it for real with a checklist that ticks off each step and marks results that went differently; Edit plan changes the steps not done yet. Needs Action Preview (0.15+). Classic (view.html) and beta (test.html) frontend.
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
 *   Plan (button at the top, or the hotkey, default P): the board becomes a
 *   virtual board. You click as usual; the game moves your units on screen, but
 *   every action is caught before it reaches the server:
 *     - moves, retreats and captures become plan steps (the game's own move,
 *       nothing queued for the server),
 *     - an attack or fix becomes a plan step whose result is picked here
 *       (with Action Preview's odds, wound bonus from earlier planned attacks
 *       included) and applied on the virtual board.
 *   Default outcome for every attack: Likely (most likely), Cautious (the worse
 *   of the close calls: results within CLOSE_CALL points of the most likely),
 *   Worst / Best (ignoring results under MIN_P). Click a step to open its result
 *   panel and click another value; if steps come after it, you choose: change
 *   this plan (the later steps are re-simulated) or start a new plan (B, C, ...)
 *   from there. Plans are tabs; each is a plain list of steps. Drag steps to
 *   reorder them (the plan is replayed in the new order; steps that can't be
 *   done any more turn red). Undo removes the last step. Changes to the list
 *   (move, remove, skip, results...) can be taken back with Undo change (v0.12);
 *   the list keeps its scroll position; click a row's grip, then a gap, to move it.
 *   v0.19: on wide screens the plan is a shelf at the bottom instead of the list: every row a
 *   spine (drag it by its foot, hold one for move mode), groups (a label on a run of steps),
 *   plans as bookmarks; the list stays for narrow screens (setting Layout). v0.20: a branch
 *   (the + under a spine) is a sub-row under it that shares the steps before it.
 *   The board is rebuilt from a snapshot of the real board taken when plan mode
 *   started, then the plan's steps are replayed with the engine's own functions
 *   (doMove, doAttack, doFix, ...). Leaving plan mode puts the real board back.
 *
 *   Play it: the real board comes back and the plan becomes a checklist. You make
 *   every move yourself. Each real move / attack / fix that matches the next steps
 *   is ticked; an attack that ends differently gets a warning sign (planned vs
 *   real) and the remaining steps are recomputed from the real board. No popups.
 *   "Edit plan" opens plan mode on the real board: the steps already done stay at
 *   the top, locked; the rest (and the rest of the other plans, as tabs) can be
 *   changed; "Back to play" continues the same checklist, x drops the changes.
 *
 *   Plan check (in the background after every change, plan mode): the plan is
 *   played through up to CHECK_RUNS times with every attack / fix result drawn by
 *   its real odds. A step that can't be done in a run is broken there (tile still
 *   taken, can't reach, can't capture, unit gone, ...); an attack on an enemy that's
 *   already destroyed is "not needed". Steps that break get "works 58 %"; from
 *   FLAG (20 %) the badge is orange and its detail names the cause (the earlier
 *   attack and its results the broken runs share) with "Make plan B for that"
 *   (a new plan up to that attack, with the breaking result). Then other orders
 *   (each unit's own steps keep their order) are tried on the same luck; one with
 *   clearly fewer broken steps is suggested ("Use this order").
 *
 *   Saved for this turn only (localStorage, per game): survives a reload, gone
 *   when the turn is over.
 *
 * Heal and build: plan steps too with the setting (v0.14, off by default).
 *
 * Console: TA.planMode.state(), .enter(), .leave(), .play(), .extraAttacks()
 */

function taPlanModePage() {
  'use strict';

  const TAG = '[TA-plan]';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';
  const get = (o, name) => {
    const G = 'get' + name[0].toUpperCase() + name.slice(1);
    return fn(o, G) ? o[G]() : o[name];
  };

  // hotkeys (changeable in the bar: the keyboard button): plan mode on/off, and while
  // planning: undo the last step, redo it, restart (undo all), roll again
  // by key position (KeyboardEvent.code), so they sit in the same spot on QWERTY, QWERTZ, AZERTY
  const DEFAULT_KEYS = { plan: 'KeyT', undo: 'KeyQ', redo: 'KeyW', restart: 'KeyR', group: '', try: '', mark: 'KeyA', note: 'KeyN', auto: 'KeyS', undoEdit: '', redoEdit: '', peek: 'KeyD', overview: '', dry: 'KeyC', dryPlay: 'Space', dryBack: 'Comma', dryFwd: 'Period', redoTile: 'KeyE', layerReach: 'KeyV', layerIdle: 'KeyX', layersPeek: 'KeyB', boxSel: 'KeyZ' };
  const KEY_NAMES = { plan: 'Plan mode on / off', undo: 'Undo the last step', redo: 'Redo', group: 'Group the selected steps (shelf)', restart: 'Restart (undo all steps)', try: 'Try something (Keep / Discard)', mark: 'Mark the tile under the mouse (signs, note)', note: 'Mark the tile under the mouse (second key)', auto: 'Do the next moves (checklist)', undoEdit: 'Undo a change to the list (move, remove, skip…)', redoEdit: 'Redo a change to the list', peek: 'Hide the plan on the map (tap: on / off, hold: peek)', overview: 'Overview of all plans (on / off)', dry: 'Dry run: open / close the player', dryPlay: 'Dry run: play / pause (while the player is open)', dryBack: 'Dry run: one step back (while open)', dryFwd: 'Dry run: one step forward (while open)', redoTile: 'Redo the step on the tile under the mouse (several: pick one)', layerReach: 'Overlay: enemy reach on / off', layerIdle: 'Overlay: ranged enemies that can\'t hit anything on / off', layersPeek: 'Overlays: hold to show them all', boxSel: 'Box select on the map (hold + drag; tap: box mode on / off)' };
  const VERSION = '1.0.0';   // keep in step with @version
  // keys while the mouse is on a step (v0.23): their own set (they may use the same keys as the plan's hotkeys)
  const DEFAULT_HKEYS = { hp1: 'Digit1', hp2: 'Digit2', hp3: 'Digit3', hp4: 'Digit4', hworse: 'ArrowLeft', hbetter: 'ArrowRight', hskip: 'KeyS', hredo: 'KeyR', hgroup: '', hcount: 'KeyN', hdel: 'Delete' };
  const HKEY_NAMES = { hp1: 'Its outcome: Likely', hp2: 'Its outcome: Cautious', hp3: 'Its outcome: Worst', hp4: 'Its outcome: Best', hworse: 'One result worse (Shift: your unit\'s)', hbetter: 'One result better (Shift: your unit\'s)', hskip: 'Skip / use again', hredo: 'Redo it', hgroup: 'Group it with the step before / take it out', hcount: 'Don\'t count its chances / count again', hdel: 'Remove it' };
  const HKEYS_STORE = 'ta-plan-mode-hkeys';
  const OPT_NAMES = { healBuild: 'Heal and build in a plan', moveAttack: 'Move + attack as one step', attackRetreat: 'Attack + retreat as one step', labels: 'Step numbers and coordinates on the map', follow: 'Move the map to the next step (when it\'s off screen)', clickMove: 'Shelf: move a step by clicking its grip, then where it goes (dragging works too)' };
  // the pop-up for a Best / Worst result (Likely and Cautious only get the chip in the checklist)
  const REACT_STYLES = [['off', 'Off'], ['banner', 'Banner at the top'], ['dock', 'Next to the panel'], ['float', 'Tiny float over the unit']];
  // how your units look in the clean view: as after your turn (nothing greyed), all done (all greyed), or as they are
  // v0.26: what a redo does with the unit's later steps (move 1, attack 3, retreat 18: redo 1 → 3 and 18?)
  const REDO_MODES = [['follow', 'Keep its later steps: they follow the unit'], ['unit', 'Redo the whole unit (its steps go back in their places)'], ['ask', 'Ask each time'], ['step', 'Only that step (the others stay as they were)']];
  const CLEAN_UNITS = [['turnEnd', 'As after your turn (no grey)'], ['done', 'All of yours done (grey)'], ['asis', 'As they are']];
  // v0.24.16: what sits on a spine's top: the shape (0.24.14), the small symbol sticker on the unit (before), or both
  const SPINE_TOPS = [['shape', 'Shape on top'], ['sticker', 'Symbol sticker (small)'], ['both', 'Both']];
  const SCALES = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.7];   // size of the panels (the − / + in the settings)
  const MIN_P = 0.05;           // Worst / Best ignore results less likely than this
  const CLOSE_CALL_FALLBACK = 10;
  const STORE = 'ta-plan-mode:';
  const MARKS_STORE = 'ta-plan-mode-marks:';   // tile marks + notes: per game, kept across turns (not just this turn)
  const MARKS_DAYS = 60;                       // marks of a game not opened for this long are dropped
  const KEY_STORE = 'ta-plan-mode-key';      // 0.1: only the plan key
  const KEYS_STORE = 'ta-plan-mode-keys2';    // 0.3: key positions (0.2's letters are not carried over)
  const UI_STORE = 'ta-plan-mode-ui';
  const OPTS_STORE = 'ta-plan-mode-opts';
  const YELLOW = '#f5c84c';
  const POLICIES = [
    ['likely', 'Likely', 'Most likely result'],
    ['cautious', 'Cautious', 'The worse of the close calls (results within 10 points of the most likely)'],
    ['worst', 'Worst', 'Worst result with 5 % or more'],
    ['best', 'Best', 'Best result with 5 % or more'],
  ];

  // ===========================================================================
  // ADAPTERS
  // ===========================================================================
  const copyUnit = (d) => {
    const o = {};
    for (const k in d) o[k] = k === 'progression' && Array.isArray(d[k]) ? d[k].map((s) => (Array.isArray(s) ? s.slice() : s)) : d[k];
    return o;
  };
  const urlGameId = () => { try { return +new URL(location.href).searchParams.get('gameId') || null; } catch (e) { return null; } };

  function classicAdapter(g, arg) {
    const TW = 64, TH = 68, TO = 16;
    const map = () => g.getMap();
    return {
      name: 'classic',
      game: g,
      ready: () => !!(map() && map().getCoordinates && map().getCoordinates().length && fn(map(), 'getCanvas') && map().getCanvas()),
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(),
      Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      selected: () => map().getSelectedCoordinate(),
      select: (c) => map().setSelectedCoordinate(c),
      canMove: (a, b) => g.canMove(a, b),
      canRetreat: (a, b) => g.canRetreat(a, b),
      canAttack: (a, b) => g.canAttack(a, b),
      canFix: (a, b) => g.canFix(a, b),
      canCapture: (c) => g.canCapture(c),
      doMove: (a, b) => g.doMove(a, b),
      doRetreat: (a, b) => g.doRetreat(a, b),
      doAttack: (a, b, dmg, cnt) => g.doAttack(a, b, dmg, cnt, null, null),
      doFix: (a, b, f) => g.doFix(a, b, f, null),
      doCapture: (c) => g.doCapture(c),
      canHeal: (c) => g.canHeal(c),
      doHeal: (c) => g.doHeal(c),
      canBuild: (c) => g.canBuild(c),
      doBuild: (c, id, tone) => g.doBuild(c, id, tone),
      removeProg: (c, v) => c.removeUnitProgression(v),
      usable: (c) => c.hasUsableUnitProgression(),
      setHealth: (c, h) => { if (h > 0) c.setUnitData({ health: h }); else c.clearUnitData(); },
      snap: (c) => copyUnit(c.getUnitData()),
      restore(c, s) { c.clearUnitData(); if (s.unit != null) c.setUnitData(copyUnit(s)); },
      clearCoordCaches() { for (const c of map().getCoordinates()) { if (c.clearMoveableCoordinates) c.clearMoveableCoordinates(); if (c.clearRetreatableCoordinates) c.clearRetreatableCoordinates(); } },
      fresh(c) { if (c.clearMoveableCoordinates) c.clearMoveableCoordinates(); if (c.clearRetreatableCoordinates) c.clearRetreatableCoordinates(); },
      clearCaches: () => map().clearCaches(),
      redraw: () => g.redraw(),
      unlock: () => g.setIsLocked(false),
      thisPlayer: () => g.getThisPlayer(),
      coinOf: (p) => (p && fn(p, 'getCoin') ? Number(p.getCoin()) : null),
      setCoinOf: (p, v) => { if (p && fn(p, 'setCoin')) p.setCoin(v); },
      coinUi: () => { if (fn(g, 'updateCoinStats')) g.updateCoinStats(); },
      activePlayer: () => g.getActivePlayer(),
      started: () => g.getStarted(),
      finished: () => g.getFinished(),
      round: () => g.getRound(),
      playerIndex: (p) => g.getPlayerIndex(p),
      playerColor: (p) => g.getPlayerColor(p),
      gameId: () => (arg && arg.gameId) || urlGameId(),
      // for the board API: unit types / players by number, the engine's active player, tile owners
      unitById: (id) => (fn(map(), 'getUnitById') ? map().getUnitById(id) : fn(g, 'getUnitById') ? g.getUnitById(id) : null),
      playerByIndex: (i) => g.getPlayerByIndex(i),
      setActive: (p) => g.setActivePlayer(p),
      tileOwner: (c) => { const t = fn(c, 'getTileData') ? c.getTileData() : null; return t ? t.player : null; },
      setTileOwner: (c, p) => { if (p == null) c.clearTileData(); else c.setTileData({ player: p }); },
      board: () => (fn(map(), 'getCanvas') ? map().getCanvas() : null),
      viewSig: () => String(map().getZoom()),
      screenRect(c) {
        const cv = this.board();
        const r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, right: r.left + (x + TW * z) * k, bottom: r.top + (y + TH * z) * k };
      },
      // the unit's health box on the map (the engine draws it at tile x 34–54, y 41–55 of 64×68)
      healthRect(c) {
        const t = this.screenRect(c), w0 = t.right - t.left, h0 = t.bottom - t.top;
        return { left: t.left + w0 * 34 / TW, top: t.top + h0 * 41 / TH, right: t.left + w0 * 54 / TW, bottom: t.top + h0 * 55 / TH };
      },
      redrawHook(cb) { const orig = g.redraw; g.redraw = function () { const r = orig.apply(this, arguments); cb(); return r; }; },
      loadHook(cb) { if (!fn(g, 'loadFetchObj')) return; const orig = g.loadFetchObj; g.loadFetchObj = function () { const r = orig.apply(this, arguments); cb(); return r; }; },
      undoHook() { /* classic: the Undo button only, caught by the click guard */ },
      // clean view: the map's own drawing, wrapped (the game greys your units with no actions left only for the active player)
      drawHook(wrap) {
        const m = map();
        if (!m || !fn(m, 'redraw') || m.redraw.__taPmLook) return;
        const o = m.redraw;
        const f = function () { const a = arguments, t = this; return wrap(() => o.apply(t, a), null); };
        f.__taPmLook = true; m.redraw = f;
      },
      withActive(p, f) { const o = g.getActivePlayer; g.getActivePlayer = () => p; try { return f(); } finally { g.getActivePlayer = o; } },
      // a build, exactly as the game's build button does it (game.min.js: build window, unit button onclick)
      buildNow(c, id, tone) {
        if (g.getIsLocked() || !g.setIsLocked(true)) return false;
        try {
          if (!g.doBuild(c, id, tone)) return false;
          const me = g.getThisPlayer(), u = map().getUnitById(id);
          me.setCoin(me.getCoin() - u.getCoin());
          g.save('build', [c.getX(), c.getY(), id, c.getUnitData().tone]);
          g.updateCoinStats(); g.updateUnitStats(c); g.updateTileStats(c);
          map().setSelectedCoordinate(null); g.redraw(); map().clearCaches();
          return true;
        } finally { g.setIsLocked(false); }
      },
      repaint() { g.redraw(); },
      // move the view by dx, dy screen px: the page scrolls (the classic map is part of the page)
      scrollBy(dx, dy) { w.scrollBy({ left: dx, top: dy, behavior: 'instant' }); },
      // a click on a tile, as the player makes it (the map's own click handler)
      clickTile(c) {
        const r = this.screenRect(c), cv = this.board();
        cv.dispatchEvent(new MouseEvent('click', { clientX: (r.left + r.right) / 2, clientY: r.top + (r.bottom - r.top) * 0.55, bubbles: true, cancelable: true, view: w }));
      },
      locked: () => !!(fn(g, 'getIsLocked') && g.getIsLocked()),   // instant: the page may scroll smoothly (Bootstrap), which would eat the glide's small steps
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
    return {
      name: 'beta',
      game: g,
      ready: () => !!(g.mainScene && g.mainScene.cameras && g.mainScene.cameras.main && g.coordinate &&
        g.coordinate.length && g.coordinate[0].posX !== undefined && g.canvas),
      coords: () => g.coordinate,
      X: (c) => c.x,
      Y: (c) => c.y,
      has: (c) => c.hasUnit(),
      ud: (c) => c.unit,
      selected: () => g.getSelectedCoordinate(),
      select: (c) => g.setSelectedCoordinate(c),
      canMove: (a, b) => g.canMove(a, b),
      canRetreat: (a, b) => g.canRetreat(a, b),
      canAttack: (a, b) => g.canAttack(a, b),
      canFix: (a, b) => g.canFix(a, b),
      canCapture: (c) => g.canCapture(c),
      doMove: (a, b) => g.doMove(a, b),
      doRetreat: (a, b) => g.doRetreat(a, b),
      doAttack: (a, b, dmg, cnt) => g.doAttack(a, b, dmg, cnt, null, null),
      doFix: (a, b, f) => g.doFix(a, b, f, null),
      doCapture: (c) => g.doCapture(c),
      canHeal: (c) => g.canHeal(c),
      doHeal: (c) => g.doHeal(c),
      canBuild: (c) => g.canBuild(c),
      doBuild: (c, id, tone) => g.doBuild(c, id, tone),
      removeProg: (c, v) => c.removeUnitProgression(v),
      usable: (c) => c.hasUsableUnitProgression(),
      setHealth: (c, h) => { if (h > 0) c.unit = { health: h }; else c.clearUnit(); },
      snap: (c) => copyUnit(c.unit),
      restore(c, s) { c.clearUnit(); if (s.unit != null) c.unit = copyUnit(s); },
      clearCoordCaches() { for (const c of g.coordinate) if (fn(c, 'clearCaches')) c.clearCaches(); },
      fresh(c) { if (fn(c, 'clearCaches')) c.clearCaches(); },
      clearCaches: () => g.clearCaches(),
      redraw: () => g.changed(),
      unlock: () => { g.isLocked = false; },
      thisPlayer: () => g.thisPlayer,
      coinOf: (p) => (p && p.coin != null ? Number(p.coin) : null),
      setCoinOf: (p, v) => { if (p) p.coin = v; },
      coinUi: () => { if (g.interface && fn(g.interface, 'updateCoinStats')) g.interface.updateCoinStats(); },
      activePlayer: () => g.activePlayer,
      started: () => g.started,
      finished: () => g.finished,
      round: () => g.round,
      playerIndex: (p) => g.getPlayerIndex(p),
      playerColor: (p) => g.getPlayerColor(p),
      gameId: () => g.gameId || urlGameId(),
      unitById: (id) => g.getUnitById(id),
      playerByIndex: (i) => g.getPlayerByIndex(i),
      setActive: (p) => { g.activePlayer = p; },
      tileOwner: (c) => (c.tile ? c.tile.player : null),
      setTileOwner: (c, p) => { c.tile = { player: p }; },
      board: () => g.canvas,
      viewSig: () => { const c = cam(); return c.scrollX + ':' + c.scrollY + ':' + c.zoom; },
      screenRect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = (wx) => r.left + (wx - p0.x) * sx * k, toY = (wy) => r.top + (wy - p0.y) * sy * k;
        return { left: toX(c.posX), top: toY(c.posY), right: toX(c.posX + tw), bottom: toY(c.posY + rowH + tw / 4) };
      },
      // the unit's health box on the map (the game's own rectangle sprite)
      healthRect(c) {
        const hr = c.sprite && c.sprite.health && c.sprite.health.rect;
        if (!hr || !hr.visible || !fn(hr, 'getBounds')) return null;
        const b = hr.getBounds(), cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        return { left: r.left + (b.x - p0.x) * sx * k, top: r.top + (b.y - p0.y) * sy * k, right: r.left + (b.x + b.width - p0.x) * sx * k, bottom: r.top + (b.y + b.height - p0.y) * sy * k };
      },
      redrawHook(cb) { if (!fn(g, 'changed')) return; const orig = g.changed; g.changed = function () { const r = orig.apply(this, arguments); cb(); return r; }; },
      loadHook(cb) { if (!fn(g, 'load')) return; const orig = g.load; g.load = function () { const r = orig.apply(this, arguments); cb(); return r; }; },
      // a click on a tile, as the player makes it (the game's own click handler)
      clickTile(c) { g.onClick(c); },
      locked: () => !!g.isLocked,
      // move the view by dx, dy screen px: the game's camera (as dragging the map does)
      scrollBy(dx, dy) {
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        cam().scrollX += dx / (100 / (p1.x - p0.x) * k); cam().scrollY += dy / (100 / (p1.y - p0.y) * k);
        if (g.mainScene) g.mainScene.changed = true;
        if (fn(g, 'changed')) g.changed();
      },
      drawHook(wrap) {
        const sc = g.mainScene;
        if (!sc || !fn(sc, 'showCoordinate') || sc.showCoordinate.__taPmLook) return;
        const o = sc.showCoordinate;
        const f = function (c) { const a = arguments, t = this; return wrap(() => o.apply(t, a), [c]); };
        f.__taPmLook = true; sc.showCoordinate = f;
      },
      withActive(p, f) { const o = g.activePlayer; g.activePlayer = p; try { return f(); } finally { g.activePlayer = o; } },
      // a build, exactly as the game's build button does it (game-test.js: build window, unit button onclick)
      buildNow(c, id, tone) {
        if (g.isLocked) return false;
        g.isLocked = true;
        try {
          if (!g.doBuild(c, id, tone)) return false;
          const u = g.getUnitById(id);
          g.thisPlayer.coin = g.thisPlayer.coin - u.coin;
          g.save('build', [c.x, c.y, id, c.unit.tone]);
          if (g.interface) { g.interface.updateCoinStats(); g.interface.updateUnitStats(c); g.interface.updateTileStats(c); }
          g.setSelectedCoordinate(null); g.clearCaches();
          return true;
        } finally { g.isLocked = false; }
      },
      repaint() { if (g.mainScene) g.mainScene.changed = true; if (fn(g, 'changed')) g.changed(); },
      undoHook(cb) { if (!fn(g, 'doUndo')) return; const orig = g.doUndo; g.doUndo = function () { if (cb()) return; return orig.apply(this, arguments); }; },
    };
  }

  // ===========================================================================
  // CORE
  // ===========================================================================
  function core(A) {
    const g = A.game;
    const AP = () => (w.TA && w.TA.actionPreview) || null;
    const apReady = () => { const ap = AP(); return !!(ap && fn(ap, 'at') && fn(ap, 'fixAt')); };
    const closeCall = () => { const ap = AP(); return (ap && ap.style && ap.style.CLOSE_CALL) || CLOSE_CALL_FALLBACK; };
    const pos = (c) => ({ x: A.X(c), y: A.Y(c) });
    const titleOf = (c) => (c && A.has(c) ? get(A.ud(c).unit, 'title') : '') || '';
    const healthOf = (c) => { if (!c || !A.has(c)) return 0; const d = A.ud(c); return d.health == null ? Number(get(d.unit, 'health')) || 0 : Number(d.health); };
    const myTurn = () => { const me = A.thisPlayer(); return !!(A.started() && !A.finished() && me != null && A.activePlayer() === me); };
    const colorOf = (p, fb) => { try { const h = A.playerColor(p).hex; return h.lighter || h.normal || fb; } catch (e) { return fb; } };
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    let xyList = null, xyIndex = null;
    function at(x, y) {
      const list = A.coords();
      if (list !== xyList || xyIndex.size !== list.length) {
        xyList = list; xyIndex = new Map();
        for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c);
      }
      return xyIndex.get(x + ',' + y) || null;
    }

    // ---- state --------------------------------------------------------------
    // phase: off | plan (virtual board) | play (real board + checklist)
    const S = {
      phase: 'off', policy: 'likely', plans: [{ name: 'A', steps: [] }], active: 0,
      open: null, pending: null, follow: null, keys: Object.assign({}, DEFAULT_KEYS), hkeys: Object.assign({}, DEFAULT_HKEYS), hrebinding: null, rebinding: null, keysOpen: false, sim: false, rollSeed: 1, sel: [], anchor: null,
      ins: null,      // redoing a step: { at, start, saved, savedRedo } (new actions go in at `at`)
      trial: null,    // trying something: { plan, steps, redo, ids } (Discard puts these back)
      hover: null,    // row under the mouse (its arrows stand out on the map)
      marks: {},      // tiles marked while planning: "x,y" -> note (right-click a tile)
      noteAt: null,   // the mark whose note is being edited
      tree: false,    // the overview of all plans (a diagram of the branches) is open
      clean: false,   // clean view: the plan's arrows, hexes and marks hidden, only the board as the plan leaves it
      moving: null,   // ↕ Move: ids of the steps being placed (click a gap in the list)
      focus: null,    // a step id the list scrolls to (once) so it stays in view
    };
    const DEFAULT_OPTS = { moveAttack: true, attackRetreat: false, labels: false, follow: true, reactStyle: 'off', startPolicy: 'likely', cleanUnits: 'turnEnd', healBuild: false, layout: 'auto', clickMove: false, spineTop: 'shape', layerReach: false, layerIdle: false, reachCounts: true, redoMode: 'follow' };
    const OPTS = Object.assign({}, DEFAULT_OPTS);
    try { Object.assign(OPTS, JSON.parse(localStorage.getItem(OPTS_STORE) || '{}')); } catch (e) { /* ignore */ }
    if (OPTS.reactMap === true && !(localStorage.getItem(OPTS_STORE) || '').includes('reactStyle')) OPTS.reactStyle = 'float';   // 0.10's "on the map" checkbox
    delete OPTS.reactMap;
    if (!REACT_STYLES.some(([k]) => k === OPTS.reactStyle)) OPTS.reactStyle = 'off';
    if (!POLICIES.some(([k]) => k === OPTS.startPolicy)) OPTS.startPolicy = 'likely';
    if (!CLEAN_UNITS.some(([k]) => k === OPTS.cleanUnits)) OPTS.cleanUnits = 'turnEnd';
    if (!['auto', 'shelf', 'list'].includes(OPTS.layout)) OPTS.layout = 'auto';
    if (!SPINE_TOPS.some(([k]) => k === OPTS.spineTop)) OPTS.spineTop = 'shape';
    if (!REDO_MODES.some(([k]) => k === OPTS.redoMode)) OPTS.redoMode = 'follow';
    // the default outcome a turn starts with (setting); the buttons in the bar still change it any time
    S.policy = OPTS.startPolicy;
    if (S.policy === 'roll') S.rollSeed = (Math.random() * 1e9) | 0;
    const saveOpts = () => { try { localStorage.setItem(OPTS_STORE, JSON.stringify(OPTS)); } catch (e) { /* ignore */ } };
    // v0.24.15: the panel changed a setting: an open settings window (settings.user.js) shows it
    const setChanged = () => { try { document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'plan-mode' } })); } catch (e) { /* ignore */ } };
    try {
      const savedKeys = JSON.parse(localStorage.getItem(KEYS_STORE) || '{}');
      // v0.24.12: the dry run moved from F to C (F is Bulk Move's selective placing); saved keys still on the old default move too
      if (savedKeys.dry === 'KeyF' && !Object.keys(savedKeys).some((a) => a !== 'dry' && savedKeys[a] === 'KeyC')) { savedKeys.dry = 'KeyC'; try { localStorage.setItem(KEYS_STORE, JSON.stringify(savedKeys)); } catch (e) { /* ignore */ } }
      Object.assign(S.keys, savedKeys);
      // a newly added default key must not take a key you already gave to something else
      for (const a of Object.keys(DEFAULT_KEYS)) if (!(a in savedKeys) && Object.keys(savedKeys).some((o) => savedKeys[o] === DEFAULT_KEYS[a])) S.keys[a] = '';
      S.hkeys = Object.assign({}, DEFAULT_HKEYS, JSON.parse(localStorage.getItem(HKEYS_STORE) || '{}'));
      // v0.26.4: the two group keys have no key by default (G is Action Preview's lock key). Saved keys still on the old
      // default G lose it once (a flag, so a G you set again later stays)
      try {
        if (!localStorage.getItem('ta-pm-gfree')) {
          if (S.keys.group === 'KeyG') { S.keys.group = ''; if ('group' in savedKeys) localStorage.setItem(KEYS_STORE, JSON.stringify(Object.assign(savedKeys, { group: '' }))); }
          if (S.hkeys.hgroup === 'KeyG') { S.hkeys.hgroup = ''; if (localStorage.getItem(HKEYS_STORE)) localStorage.setItem(HKEYS_STORE, JSON.stringify(S.hkeys)); }
          localStorage.setItem('ta-pm-gfree', '1');
        }
      } catch (e) { /* ignore */ }
      const ui = JSON.parse(localStorage.getItem(UI_STORE) || '{}');
      S.collapsed = !!ui.collapsed;
      S.uiScale = SCALES.includes(ui.scale) ? ui.scale : 1;
      // where the panel was moved to: a side of the screen and the distance from it / from the top (screen px)
      S.shelfDy = ui.sdy > 0 ? +ui.sdy : 0;
      S.dryPos = ui.dpos && ui.dpos.x >= 0 && ui.dpos.y >= 0 ? ui.dpos : null;
      S.drySpeed = [0.5, 1, 2, 4, 8].includes(ui.dspd) ? ui.dspd : 1;
      S.dockPos = ui.dock && (ui.dock.side === 'l' || ui.dock.side === 'r') && ui.dock.dx >= 0 && ui.dock.dy >= 0 ? ui.dock : null;
    } catch (e) { /* ignore */ }
    // ---- big maps (v0.25.2) ----------------------------------------------------------------------------------------
    // (1) The classic engine's getCoordinateByXY runs Object.keys() over its whole cache on every call; the engine calls it
    // for every neighbour it looks at (moves, zone of control), so replaying a long plan on a big map took a minute. While
    // Plan Mode works on the board (planning, a plan played, the board API) it answers from our own index instead: the same
    // coordinate objects, undefined when there is none (as the engine). Bulk Move swaps in the same kind of lookup.
    // (2) After each replayed step only the caches the step can have filled are cleared (the tiles the engine was asked
    // about, the step's two tiles, the game's selection), not those of every tile on the map; a full clear before and
    // after a replay.
    if (A.name === 'classic') {
      const m = g.getMap();
      if (m && fn(m, 'getCoordinateByXY') && !m.getCoordinateByXY.__taPm) {
        const orig = m.getCoordinateByXY;
        const fast = function (x, y) { if (S.phase === 'off' && !S.sim) return orig.apply(this, arguments); const c = at(x, y); return c === null ? undefined : c; };
        fast.__taPm = true; fast.__orig = orig;
        m.getCoordinateByXY = fast;
      }
      // the engine builds its whole table of rings (~20 KB of literals) on every call; it depends only on the row's parity
      if (m && fn(m, 'getSiblingMatrix') && !m.getSiblingMatrix.__taPm) {
        const orig = m.getSiblingMatrix, memo = {};
        const f = function (y) {
          if (S.phase === 'off' && !S.sim) return orig.apply(this, arguments);
          const k = ((+y % 2) + 2) % 2;
          return memo[k] || (memo[k] = orig.apply(this, arguments));
        };
        f.__taPm = true; f.__orig = orig;
        m.getSiblingMatrix = f;
      }
    }
    const touched = new Set();
    for (const k of ['canMove', 'canRetreat']) { const f0 = A[k]; A[k] = (a, b) => { if (a) touched.add(a); return f0(a, b); }; }
    { const full = A.clearCoordCaches.bind(A);
      A.clearCoordCaches = () => { touched.clear(); full(); };
      // the caches one step can have filled
      A.clearStep = (c1, c2) => {
        if (!fn(A, 'fresh') || touched.size > 300) { A.clearCoordCaches(); return; }
        for (const c of touched) A.fresh(c);
        touched.clear();
        if (c1) A.fresh(c1);
        if (c2) A.fresh(c2);
        let sel = null; try { sel = A.selected(); } catch (e) { sel = null; }
        if (sel) A.fresh(sel);
      }; }
    let snapshot = null;          // Map coordinate -> unit data of the real board (plan mode)
    let applied = [];             // attacks applied on the virtual board so far (for the wound bonus)
    const plan = () => S.plans[S.active];
    // the first free letter for a new plan (tabs keep their names)
    const nextName = () => { const used = new Set(S.plans.map((p) => p.name)); for (let i = 0; i < 26; i++) { const n = String.fromCharCode(65 + i); if (!used.has(n)) return n; } return 'P' + S.plans.length; };
    // a new plan made while editing a played plan keeps the steps already done (pre) of the plan it came from
    const newPlan = (steps) => { S.plans.push({ name: nextName(), steps, pre: plan().pre ? plan().pre.slice() : undefined }); S.active = S.plans.length - 1; };
    // branches (v0.20): a plan with br = { of: the plan it branches from, at: rows shared with it } shows as a sub-row
    // under that plan on the shelf, starting below the spine it replaces; plans without (a valid) br are shelves
    const parentOf = (q) => { if (!q || !q.br) return null; const o = S.plans.find((x) => x.name === q.br.of); return o && o !== q ? o : null; };
    const splitOf = (q) => (parentOf(q) ? Math.max(0, q.br.at | 0) : 0);
    const kidsOf = (q) => S.plans.filter((x) => parentOf(x) === q).sort((a, b) => a.br.at - b.br.at || S.plans.indexOf(a) - S.plans.indexOf(b));
    function chainOf(q) { const c = []; for (let x = q, n = 0; x && n < 30 && !c.includes(x); x = parentOf(x), n++) c.unshift(x); return c; }
    const rootOf = (q) => chainOf(q)[0];
    // a branch is named by the step it starts at and a letter: "6a", "6b"; a shelf by its letter
    function planLabel(q) {
      const par = parentOf(q);
      if (!par) return q.name;
      const sib = kidsOf(par).filter((x) => x.br.at === q.br.at);
      return (splitOf(q) + 1 + offset()) + String.fromCharCode(97 + Math.max(0, sib.indexOf(q)));
    }
    const PERSIST = ['id', 'kind', 'x1', 'y1', 'x2', 'y2', 'pick', 'aTitle', 'dTitle', 'aC', 'dC', 'aI', 'dI', 'skip', 'unitId', 'tone', 'grp', 'dep', 'nc'];
    const bare = (st, extra) => { const o = {}; for (const k of PERSIST.concat(extra || [])) if (st[k] !== undefined) o[k] = st[k]; return JSON.parse(JSON.stringify(o)); };

    // ---- rows: steps that belong together show (and undo, move, skip) as one row ----
    // a move and the action right after it by the same unit; an attack / fix and the
    // retreat right after it (each an option). Worked out from the list every time.
    const isAct = (st) => st.kind === 'attack' || st.kind === 'fix';
    function linked(prev, st) {
      if (!prev || !st || !!prev.skip !== !!st.skip) return false;
      if (OPTS.moveAttack && prev.kind === 'move' && (isAct(st) || st.kind === 'capture')) return prev.x2 === st.x1 && prev.y2 === st.y1;
      if (OPTS.attackRetreat && st.kind === 'retreat' && isAct(prev)) return prev.x1 === st.x1 && prev.y1 === st.y1;
      return false;
    }
    function groupsOf(steps) { const g = []; steps.forEach((st, i) => { if (i && linked(steps[i - 1], st)) g[g.length - 1].push(i); else g.push([i]); }); return g; }
    const rows = () => groupsOf(plan().steps);
    const rowOf = (i) => rows().findIndex((g) => g.includes(i));
    const rowNo = (i) => rowOf(i) + 1 + offset();
    const groupAt = (i) => rows().find((g) => g.includes(i)) || [i];
    const activeSteps = () => plan().steps.filter((st) => !st.skip);

    // ---- unit pictures for the list (the game's own sprites) ----
    const ICONS = new Map();
    function iconKey(c) {
      if (!c || !A.has(c)) return null;
      const d = A.ud(c), key = titleOf(c) + '|' + A.playerIndex(d.player) + '|' + (d.tone || 0);
      if (!ICONS.has(key)) {
        let src = null;
        try { const img = d.unit.getImage(d.player, d.tone); src = img ? (img.tagName === 'IMG' ? img.src : (fn(img, 'toDataURL') ? img.toDataURL() : null)) : null; } catch (e) { src = null; }
        if (src) ICONS.set(key, src);
      }
      return key;
    }
    function scanIcons() { try { for (const c of A.coords()) if (A.has(c)) iconKey(c); } catch (e) { /* ignore */ } }

    // ---- outcome policies ---------------------------------------------------
    // dist[v] = chance to end at health v. side: 'foe' (lower is better for you)
    // or 'own' (higher is better).
    function pickVal(dist, policy, side) {
      let vals = [];
      dist.forEach((p, v) => { if (Math.round(p * 100) > 0) vals.push(v); });
      if (!vals.length) dist.forEach((p, v) => { if (p > 0) vals.push(v); });
      if (!vals.length) return 0;
      const better = (a, b) => (side === 'foe' ? a < b : a > b);
      const likely = vals.reduce((x, y) => (dist[y] > dist[x] ? y : x));
      const worstOf = (l) => l.reduce((x, y) => (better(x, y) ? y : x));
      const bestOf = (l) => l.reduce((x, y) => (better(y, x) ? y : x));
      if (policy === 'cautious') {
        const top = Math.round(dist[likely] * 100);
        return worstOf(vals.filter((v) => Math.round(dist[v] * 100) >= top - closeCall()));
      }
      if (policy === 'worst' || policy === 'best') {
        const cand = vals.filter((v) => dist[v] >= MIN_P);
        if (!cand.length) return likely;
        return policy === 'worst' ? worstOf(cand) : bestOf(cand);
      }
      return likely;
    }
    // health of both units after an attack with `dmg` damage and `cnt`
    // counter damage, as the engines' doAttack applies it (no splash)
    function endOf(hA, hD, dmg, cnt, recA, recD) {
      let a = hA, f = hD;
      if (cnt > 0) a = a > cnt ? a - cnt : 0;
      if (dmg > 0) f = f > dmg ? f - dmg : 0;
      if (a > 0 && recA > 0) a = a > recA ? a - recA : 0;
      if (cnt > 0 && f > 0 && recD > 0) f = f > recD ? f - recD : 0;
      return [a, f];
    }

    // ---- applying one step on the current board ------------------------------
    // runStep does the step on the board with the engine's own do* functions and
    // returns what happened: r (odds and the result used), invalid (why it couldn't
    // be done; spare = an attack on an enemy that's already gone, i.e. not needed),
    // own / foe (end health). rand: null = the planned result (policy or picked),
    // a function = a random result drawn by the real odds (plan check).
    const atCache = new Map();
    // the six tiles around x,y (odd rows sit half a tile to the right)
    function ringXY(x, y) {
      const o = y % 2 ? [[-1, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]] : [[-1, 0], [1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
      return o.map(([dx, dy]) => [x + dx, y + dy]);
    }
    const around = (x, y) => ringXY(x, y).map(([a, b]) => { const c = at(a, b); return c && A.has(c) ? titleOf(c) + healthOf(c) + A.playerIndex(A.ud(c).player) : ''; }).join(',');
    function cached(kind, x1, y1, x2, y2, c1, c2) {
      const ap = AP();
      const k = [kind, x1, y1, x2, y2, titleOf(c1), titleOf(c2), healthOf(c1), healthOf(c2), kind === 'attack' ? around(x1, y1) + '/' + around(x2, y2) : '',
        ap.attacks().filter((e) => e.x2 === x2 && e.y2 === y2).map((e) => e.x1 + ',' + e.y1).join(';')].join('|');
      if (!atCache.has(k)) { if (atCache.size > 4000) atCache.clear(); atCache.set(k, kind === 'attack' ? ap.at(x1, y1, x2, y2) : ap.fixAt(x1, y1, x2, y2)); }
      return atCache.get(k);
    }
    const draw = (dist, u) => { let acc = 0; for (let i = 0; i < dist.length; i++) { acc += dist[i]; if (u < acc) return i; } for (let i = dist.length - 1; i >= 0; i--) if (dist[i] > 0) return i; return 0; };
    // who acts in runStep: you, unless the board API says another player (board.withBoard … runStep(step, { player }))
    let actor = null;
    const actingPlayer = () => actor || A.thisPlayer();
    function runStep(st, rand) {
      const out = { r: null, invalid: null, spare: false, own: null, foe: null };
      const no = (why, spare) => { out.invalid = why; out.spare = !!spare; return out; };
      const c1 = at(st.x1, st.y1), c2 = st.x2 != null ? at(st.x2, st.y2) : null;
      if (st.kind === 'build') {
        // a new unit on an empty base of yours (it can't act this turn); costs coins
        const u = A.unitById(st.unitId), pl = actingPlayer(), at1 = st.x1 + ',' + st.y1;
        if (!c1) return no('no such tile');
        if (!u) return no('no unit type ' + st.unitId);
        if (A.has(c1)) return no('base ' + at1 + ' is taken (' + titleOf(c1) + ')');
        if (A.tileOwner(c1) !== pl || !A.canBuild(c1)) return no(at1 + ' isn\'t ' + (actor ? 'that player\'s' : 'your') + ' base');
        const cost = Number(get(u, 'coin')) || 0, coins = A.coinOf(pl);
        if (coins != null && coins < cost) return no('not enough coins (' + coins + ' of ' + cost + ')');
        A.doBuild(c1, st.unitId, st.tone || 0);
        if (coins != null) A.setCoinOf(pl, coins - cost);
        out.note = '−' + cost + ' coins' + (coins != null ? ' (' + (coins - cost) + ' left)' : '');
        A.clearStep(c1);
        return out;
      }
      if (!c1 || !A.has(c1)) return no('no unit on ' + st.x1 + ',' + st.y1 + (st.aTitle ? ' (' + st.aTitle + ' isn\'t there at this point)' : ''));
      if (A.ud(c1).player !== actingPlayer()) return no((actor ? 'not that player\'s unit' : 'not your unit') + ' on ' + st.x1 + ',' + st.y1);
      if (!titleOk(st, c1)) return no(titleOf(c1) + ' is on ' + st.x1 + ',' + st.y1 + ' instead of ' + st.aTitle);
      if (st.kind === 'move' || st.kind === 'retreat') {
        if (!c2) return no('no such tile');
        const can = st.kind === 'move' ? A.canMove(c1, c2) : A.canRetreat(c1, c2);
        if (!can) return no(A.has(c2) ? 'tile ' + st.x2 + ',' + st.y2 + ' is still taken' : 'can\'t reach ' + st.x2 + ',' + st.y2);
        if (st.kind === 'move') A.doMove(c1, c2); else A.doRetreat(c1, c2);
        A.removeProg(c2, st.kind);
      } else if (st.kind === 'capture') {
        if (!A.canCapture(c1)) return no('can\'t capture ' + st.x1 + ',' + st.y1);
        A.doCapture(c1);
        A.removeProg(c1, 'capture');
      } else if (st.kind === 'heal') {
        // heal on the tile: the tile's heal value, takes the unit's whole turn
        if (!A.canHeal(c1)) {
          const d0 = A.ud(c1), full = Number(get(d0.unit, 'health')) || 0, prog = get(d0.unit, 'progression');
          return no(healthOf(c1) >= full ? titleOf(c1) + ' is at full health' : Array.isArray(prog) && Array.isArray(d0.progression) && d0.progression.length < prog.length ?
            titleOf(c1) + ' already acted (healing takes the whole turn)' : 'no healing for ' + titleOf(c1) + ' on ' + st.x1 + ',' + st.y1);
        }
        const h0 = healthOf(c1);
        A.doHeal(c1);
        out.own = healthOf(c1); out.note = h0 + ' → ' + out.own;
      } else if (st.kind === 'attack' || st.kind === 'fix') {
        if (!c2 || !A.has(c2)) return st.kind === 'attack' ? no('not needed: ' + (st.dTitle || 'the target') + ' is already destroyed', true) : no('the unit to fix is gone');
        if (!apReady()) return no('needs Action Preview 0.15+');
        if (st.kind === 'attack') {
          if (!A.canAttack(c1, c2)) return no('can\'t attack ' + (st.dTitle || 'the target') + ' from ' + st.x1 + ',' + st.y1);
          const r = cached('attack', st.x1, st.y1, st.x2, st.y2, c1, c2);
          if (!r) return no('no odds');
          const recD = Number(get(A.ud(c2).unit, 'recoil')) || 0;
          const plainOwn = !r.counter && !r.recoilA;
          let d, k, a, f;
          if (rand) {
            d = draw(r.attack, rand()); k = r.counter ? draw(r.counter, rand()) : 0;
            [a, f] = endOf(r.hA, r.hD, d, k, r.recoilA, recD);
          } else {
            const pick = st.pick || {};
            const tf = pick.foe != null && r.foe[pick.foe] > 0.0005 ? pick.foe : pickVal(r.foe, S.policy, 'foe');
            const to = plainOwn ? r.hA : (pick.own != null && r.own[pick.own] > 0.0005 ? pick.own : pickVal(r.own, S.policy, 'own'));
            const cnt = r.counter || [1];
            let best = null;
            for (let dd = 0; dd < r.attack.length; dd++) {
              if (!r.attack[dd]) continue;
              for (let kk = 0; kk < cnt.length; kk++) {
                if (!cnt[kk]) continue;
                const [aa, ff] = endOf(r.hA, r.hD, dd, r.counter ? kk : 0, r.recoilA, recD);
                const score = (ff === tf ? 0 : 1000 + Math.abs(ff - tf) * 10) + (aa === to ? 0 : 100 + Math.abs(aa - to));
                const p = r.attack[dd] * cnt[kk];
                if (!best || score < best.score || (score === best.score && p > best.p)) best = { score, p, d: dd, k: r.counter ? kk : 0, a: aa, f: ff };
              }
            }
            ({ d, k, a, f } = best);
          }
          A.doAttack(c1, c2, d, k);
          // splash on the units around (Action Preview's odds): rolled, or picked by the default outcome
          // (an enemy's end health like the target's, yours like your attacker's)
          const spl = [];
          for (const e of r.splash || []) {
            const n = at(e.x, e.y);
            if (!n || !A.has(n)) continue;
            const h = healthOf(n), mine = A.ud(n).player === actingPlayer(), ik = iconKey(n);
            let to;
            if (rand) to = Math.max(0, h - draw(e.dmg, rand()));
            else {
              const end = new Array(h + 1).fill(0);
              e.dmg.forEach((p, i) => { end[Math.max(0, h - i)] += p; });
              to = pickVal(end, S.policy, mine ? 'own' : 'foe');
            }
            if (to !== h) A.setHealth(n, to);
            spl.push({ x: e.x, y: e.y, from: h, to, mine, title: titleOf(n), ik });
          }
          if (A.has(c1)) A.removeProg(c1, 'attack');
          applied.push({ x1: st.x1, y1: st.y1, x2: st.x2, y2: st.y2 });
          out.own = a; out.foe = f;
          out.r = { kind: 'attack', hA: r.hA, hD: r.hD, own: r.own, foe: r.foe, plainOwn, wound: r.wound, chosenOwn: a, chosenFoe: f,
            pOwn: plainOwn ? 1 : r.own[a] || 0, pFoe: r.foe[f] || 0, splash: spl };
        } else {
          if (!A.canFix(c1, c2)) return no(healthOf(c2) >= (Number(get(A.ud(c2).unit, 'health')) || 0) ? (st.dTitle || 'the unit') + ' is at full health' : 'can\'t fix from ' + st.x1 + ',' + st.y1);
          const r = cached('fix', st.x1, st.y1, st.x2, st.y2, c1, c2);
          if (!r) return no('no odds');
          let tf;
          if (rand) tf = draw(r.foe, rand());
          else { const pick = st.pick || {}; tf = pick.foe != null && r.foe[pick.foe] > 0.0005 ? pick.foe : pickVal(r.foe, S.policy, 'own'); }
          A.doFix(c1, c2, Math.max(0, tf - r.hD));
          A.removeProg(c1, 'fix');
          out.own = r.hA; out.foe = tf;
          out.r = { kind: 'fix', hA: r.hA, hD: r.hD, own: null, foe: r.foe, plainOwn: true, wound: 0, chosenOwn: r.hA, chosenFoe: tf, pOwn: 1, pFoe: r.foe[tf] || 0 };
        }
      }
      A.clearStep(c1, c2);
      return out;
    }
    // the planned result, written onto the step (shown in the list and on the board)
    function applyStep(st) {
      if (!st.id) st.id = newId();
      const c1 = at(st.x1, st.y1);
      if (c1 && A.has(c1)) st.aI = iconKey(c1);
      if (isAct(st)) { const c2 = at(st.x2, st.y2); if (c2 && A.has(c2)) st.dI = iconKey(c2); }
      // Roll: a random result by the real odds, the same until rolled again
      const o = runStep(st, S.policy === 'roll' && isRandom(st) && !st.pick ? rng(seedOf(S.rollSeed, st.id)) : null);
      st.r = o.r; st.invalid = o.invalid; st.spare = o.spare; st.note = o.note || null;
      return !o.invalid;
    }

    // ---- plan check: the plan played through many times with random results ------
    // Every attack / fix gets a result drawn by its real odds; a step that can't be
    // done in a run is "broken" there (an attack on an already destroyed enemy is
    // "not needed" instead). Each step's random numbers come from (run, step id), so
    // two orders of the same steps are compared on the same luck.
    const CHECK_RUNS = 400, CHECK_MS = 4000, SLICE_MS = 10, FLAG = 0.2;
    const ORDER_RUNS = 60, ORDER_MS = 3000, ORDER_GAIN = 0.05;
    const CK = { gen: 0, timer: null, res: null, sug: null, running: false, dismissed: null };
    const isRandom = (st) => st.kind === 'attack' || st.kind === 'fix';
    const newId = () => Math.random().toString(36).slice(2, 9);
    function seedOf(n, id) {
      let h = 2166136261 ^ Math.imul(n + 1, 2654435761);
      for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
      return (h >>> 0) || 1;
    }
    function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
    function oneRun(steps, n) {
      putBack(snapshot); applied = []; A.clearStep(null, null);
      return steps.map((st) => {
        const o = runStep(st, isRandom(st) ? rng(seedOf(n, st.id)) : null);
        return { s: o.invalid ? (o.spare ? 'spare' : 'fail') : 'ok', why: o.invalid, own: o.own, foe: o.foe };
      });
    }
    // work in short slices; the board shown is put back after each slice (nothing
    // is drawn in between, so the runs never show)
    function inSlices(work, done) {
      const gen = CK.gen;
      const step = () => {
        if (gen !== CK.gen || S.phase !== 'plan' || !snapshot) { CK.running = false; return; }
        const shown = takeSnapshot(), keep = applied, t0 = performance.now();
        A.clearCoordCaches();
        let more = true;
        try { while (more && performance.now() - t0 < SLICE_MS) more = work(); }
        catch (e) { console.error(TAG, e); more = false; }
        finally { putBack(shown); applied = keep; A.clearCoordCaches(); }
        if (more) setTimeout(step, 0); else done();
      };
      setTimeout(step, 0);
    }
    function scheduleCheck() {
      CK.gen++;
      clearTimeout(CK.timer);
      if (S.phase !== 'plan' || S.ins) return;
      CK.timer = setTimeout(() => startCheck(CK.gen), 300);
    }
    function startCheck(gen) {
      if (gen !== CK.gen || S.phase !== 'plan' || !snapshot || S.ins) return;
      const steps = activeSteps();
      if (!steps.some(isRandom) || steps.length < 2) { CK.res = null; CK.sug = null; renderSide(); return; }
      for (const st of steps) if (!st.id) st.id = newId();
      const runs = [], t0 = performance.now();
      CK.running = true; renderSide();
      inSlices(() => { runs.push(oneRun(steps, runs.length)); return runs.length < CHECK_RUNS && performance.now() - t0 < CHECK_MS; }, () => {
        CK.running = false;
        CK.res = analyse(steps, runs);
        renderSide(); overlayKey = null;
        startReorder(gen, steps);
      });
    }
    function analyse(steps, runs) {
      const N = runs.length;
      const per = steps.map((st, j) => {
        let ok = 0, fail = 0, spare = 0; const why = {};
        for (const run of runs) { const x = run[j]; if (x.s === 'ok') ok++; else if (x.s === 'spare') spare++; else { fail++; why[x.why] = (why[x.why] || 0) + 1; } }
        return { ok: ok / N, fail: fail / N, spare: spare / N, why: Object.keys(why).sort((a, b) => why[b] - why[a])[0] || null, cause: null };
      });
      // the cause of a break: the earlier attack (and which of its results) that
      // most of the broken runs share
      per.forEach((p, j) => {
        if (!(p.fail > 0)) return;
        const fails = runs.filter((r) => r[j].s === 'fail').length;
        let best = null;
        for (let i = 0; i < j; i++) {
          if (!isRandom(steps[i])) continue;
          for (const side of (steps[i].kind === 'fix' ? ['foe'] : ['foe', 'own'])) {
            const byV = new Map();
            for (const r of runs) {
              if (r[i].s !== 'ok') continue;
              const v = r[i][side], e = byV.get(v) || [0, 0];
              e[0]++; if (r[j].s === 'fail') e[1]++;
              byV.set(v, e);
            }
            const bad = [...byV].filter(([, [c, f]]) => f / c >= 0.5);
            if (!bad.length) continue;
            const cover = bad.reduce((t, [, [, f]]) => t + f, 0) / fails;
            const pr = bad.reduce((t, [, [c]]) => t + c, 0) / N;
            const pick = bad.slice().sort((a, b) => b[1][0] - a[1][0])[0][0];
            if (!best || cover > best.cover + 1e-9 || (Math.abs(cover - best.cover) < 1e-9 && i > best.i)) best = { i, id: steps[i].id, side, vals: bad.map((b) => b[0]).sort((a, b) => a - b), cover, p: pr, pick };
          }
        }
        if (best && best.cover >= 0.5) p.cause = best;
      });
      return { n: N, per, ids: steps.map((s) => s.id),
        complete: runs.filter((r) => r.every((x, j) => x.s !== 'fail' || steps[j].nc)).length / N,
        broken: runs.reduce((t, r) => t + r.filter((x, j) => x.s === 'fail' && !steps[j].nc).length, 0) / N };
    }
    // ---- a better order: fewest broken steps ------------------------------------------
    // Orders that keep each unit's own steps in their order (a unit's move stays
    // before its attack) are tried by moving one step at a time (a few rounds, best
    // first), each on the same luck as the current order.
    function unitKeys(steps) {
      const pos = new Map(); let next = 0;
      return steps.map((st) => {
        const k0 = st.x1 + ',' + st.y1;
        let u = pos.get(k0);
        if (u == null) { u = 'u' + next++; pos.set(k0, u); }
        if (st.kind === 'move' || st.kind === 'retreat') { pos.delete(k0); pos.set(st.x2 + ',' + st.y2, u); }
        return u;
      });
    }
    // the steps of the unit that stands on x,y at the end of the plan (skipped steps don't move anybody)
    function stepsOfUnitAt(steps, x, y) {
      const live = steps.map((st, i) => [st, i]).filter(([st]) => !st.skip), keys = unitKeys(live.map(([st]) => st));
      const end = new Map();
      live.forEach(([st], j) => { end.set(keys[j], st.kind === 'move' || st.kind === 'retreat' ? st.x2 + ',' + st.y2 : st.x1 + ',' + st.y1); });
      const t = x + ',' + y;
      let key = null;
      for (const [k, v] of end) if (v === t) key = k;
      return key == null ? [] : live.filter((_, j) => keys[j] === key).map(([, i]) => i);
    }
    // clicking one of your units on the map (the game selects it): its steps get a bar in the list, which scrolls to the last
    let lastSel = null;
    function followSelection() {
      if (S.phase !== 'plan') { lastSel = null; if (S.unitRows) S.unitRows = null; return; }
      let c = null;
      try { c = A.selected(); } catch (e) { c = null; }
      if (c === lastSel) return;
      lastSel = c;
      showUnitSteps(c, false);
    }
    // c: a tile; its unit (yours) gets its steps marked. clicked: a click on the map (also on units the game won't
    // select, because they have nothing left to do this turn)
    function showUnitSteps(c, clicked) {
      if (S.phase !== 'plan') return;
      let set = null, focus = null;
      if (c && A.has(c) && A.ud(c).player === A.thisPlayer()) {
        const idx = stepsOfUnitAt(plan().steps, A.X(c), A.Y(c));
        if (idx.length) { set = new Set(idx.map((i) => rowOf(i))); focus = plan().steps[idx[idx.length - 1]].id; }
      }
      if (clicked && !set) return;   // a click on an empty tile / an enemy: the selection decides
      const was = S.unitRows ? [...S.unitRows].join() : '', now = set ? [...set].join() : '';
      S.unitRows = set;
      if (focus) S.focus = focus;
      if (was !== now || focus) renderSide();
    }
    function startReorder(gen, steps) {
      CK.sug = null;
      if (!CK.res || CK.res.broken < 0.02 || steps.length < 2 || steps.length > 16) return;
      const keys = unitKeys(steps), n = steps.length, base = steps.map((s, i) => i), mk = (o) => o.join(',');
      const glue = []; for (let i = 1; i < n; i++) if (linked(steps[i - 1], steps[i])) glue.push([i - 1, i]);
      const ok = (o) => { const last = {}; for (const i of o) { if (last[keys[i]] != null && last[keys[i]] > i) return false; last[keys[i]] = i; }
        if (glue.length) { const pos = []; o.forEach((s, k) => { pos[s] = k; }); for (const [a, b] of glue) if (pos[b] !== pos[a] + 1) return false; }
        return true; };
      const score = new Map(), t0 = performance.now();
      const around = (o) => {
        const out = [];
        for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
          if (a === b) continue;
          const c = o.slice(); const [x] = c.splice(a, 1); c.splice(b, 0, x);
          if (ok(c) && !score.has(mk(c))) { score.set(mk(c), null); out.push(c); }
        }
        return out;
      };
      let queue = [base], qi = 0, acc = null, cur = base, curS = null, baseS = null, rounds = 0;
      score.set(mk(base), null);
      inSlices(() => {
        if (performance.now() - t0 > ORDER_MS) return false;
        if (qi >= queue.length) {
          if (!baseS) { baseS = curS = score.get(mk(base)); }
          else {
            let best = null;
            for (const o of queue) { const s = score.get(mk(o)); if (s && (!best || s.broken < best.s.broken - 1e-9 || (Math.abs(s.broken - best.s.broken) < 1e-9 && s.complete > best.s.complete))) best = { o, s }; }
            if (!best || best.s.broken >= curS.broken - 1e-9) return false;
            cur = best.o; curS = best.s;
            if (++rounds >= 3) return false;
          }
          queue = around(cur); qi = 0;
          return queue.length > 0;
        }
        const o = queue[qi];
        if (!acc) acc = { fails: 0, complete: 0, n: 0 };
        const os = o.map((i) => steps[i]), r = oneRun(os, acc.n);
        acc.fails += r.filter((x, j) => x.s === 'fail' && !os[j].nc).length; acc.complete += r.every((x, j) => x.s !== 'fail' || os[j].nc) ? 1 : 0; acc.n++;
        if (acc.n >= ORDER_RUNS) { score.set(mk(o), { broken: acc.fails / acc.n, complete: acc.complete / acc.n }); acc = null; qi++; }
        return true;
      }, () => {
        if (gen !== CK.gen || !baseS || cur === base || !(curS.broken <= baseS.broken - ORDER_GAIN)) return;
        CK.sug = { ids: cur.map((i) => steps[i].id), baseIds: steps.map((s) => s.id), order: cur, from: baseS, to: curS };
        renderSide();
      });
    }
    function applyOrder() {
      const sg = CK.sug;
      const act = activeSteps();
      if (!sg || sg.baseIds.join() !== act.map((s) => s.id).join()) return;
      const byId = new Map(act.map((s) => [s.id, s])), order = sg.ids.map((id) => byId.get(id));
      let k = 0;
      S.riskOpen = null;
      edit('Used the suggested order', () => { plan().steps = plan().steps.map((st) => (st.skip ? st : order[k++])); CK.sug = null; }, { undoToast: true });   // skipped steps keep their place
    }
    // Make plan B for a step that may break: a new plan up to the earlier attack
    // that causes it, with that attack's breaking result
    function makePlanB(j) {
      if (S.trial) { toast('Keep or discard the try-out first'); return; }
      const pr = perOf(plan().steps[j]), c = pr && pr.cause;
      if (!c) return;
      const ci = plan().steps.findIndex((x) => x.id === c.id), st = plan().steps[ci];
      if (!st || !st.r) return;
      const end = Math.max(...groupAt(ci));
      const steps = plan().steps.slice(0, end + 1).map((x) => Object.assign(bare(x), { r: x.r }));
      applyPick(steps[ci], c.side, c.pick);
      newPlan(steps.map((x) => bare(x)));
      S.open = null; S.pending = null; S.riskOpen = null;
      rebuild(false); persist(); render();
      toast('Plan ' + plan().name + ': step ' + rowNo(ci) + ' ends with the breaking result; plan from there');
    }
    const currentRes = () => (CK.res && !S.ins && CK.res.ids.join() === activeSteps().map((s) => s.id).join() ? CK.res : null);
    const perOf = (st) => { const res = currentRes(); if (!res || !st) return null; const k = res.ids.indexOf(st.id); return k < 0 ? null : res.per[k]; };
    const offset = () => (S.locked ? groupsOf(S.locked).length : 0);

    // ---- the virtual board ----------------------------------------------------
    // the players (for their coins: a planned build spends them on the virtual board too)
    function players() { const out = []; for (let i = 0; i < 16; i++) { let p = null; try { p = A.playerByIndex(i); } catch (e) { p = null; } if (!p) break; out.push(p); } return out; }
    function takeSnapshot() {
      const m = new Map(); for (const c of A.coords()) m.set(c, A.snap(c));
      try { m.coins = players().map((p) => [p, A.coinOf(p)]); } catch (e) { m.coins = null; }
      return m;
    }
    function putBack(snap) {
      // v0.25.2: tiles that are already as in the snapshot are left alone (on a big map most are empty both times)
      const progKey = (p) => (Array.isArray(p) ? p.map((x) => (Array.isArray(x) ? x.join('+') : x)).join('/') : String(p));
      const same = (c, s) => {
        const has = A.has(c);
        if (s.unit == null) return !has;
        if (!has) return false;
        const d = A.ud(c), ks = Object.keys(s);
        if (!d || Object.keys(d).length !== ks.length) return false;
        for (const k of ks) { if (k === 'progression' ? progKey(d[k]) !== progKey(s[k]) : d[k] !== s[k]) return false; }
        return true;
      };
      for (const c of A.coords()) { const s = snap.get(c); if (s && !same(c, s)) A.restore(c, s); }
      if (snap.coins) for (const [p, v] of snap.coins) if (v != null && A.coinOf(p) !== v) A.setCoinOf(p, v);
    }
    // which step a move needs (st.dep): the one that emptied the tile it goes to (a kill, a splash kill, another unit's move);
    // from the results the replay left on the steps (rebuild does the same while it replays)
    function depPass(steps) {
      const freed = new Map(), K = (x, y) => x + ',' + y;
      for (const st of steps) {
        if (st.skip) continue;
        const mv = st.kind === 'move' || st.kind === 'retreat';
        if (mv && !st.invalid) { const by = freed.get(K(st.x2, st.y2)); if (by && by !== st.id) st.dep = by; else delete st.dep; }
        if (st.invalid) continue;
        if (mv) { freed.delete(K(st.x2, st.y2)); freed.set(K(st.x1, st.y1), st.id); }
        if (st.r && st.r.kind === 'attack') {
          if (st.r.chosenFoe === 0) freed.set(K(st.x2, st.y2), st.id);
          for (const x of st.r.splash || []) if (x.to === 0 && x.from > 0 && !x.mine) freed.set(K(x.x, x.y), st.id);
        }
      }
    }
    // Real board + the open plan's steps, in order.
    function rebuild(keepSel) {
      if (!snapshot) return;
      const sel = keepSel ? A.selected() : null;
      putBack(snapshot);
      applied = [];
      A.clearCoordCaches();
      const upto = S.ins ? S.ins.at : plan().steps.length;
      // v0.20: a step whose unit was lost earlier is "gone" (can't come back); a move onto a tile an earlier step
      // emptied (a kill, another unit's move) depends on that step (st.dep, kept while it can't be done, and on copies)
      const lost = new Set(), freed = new Map(), K = (x, y) => x + ',' + y;
      plan().steps.forEach((st, k) => {
        if (k >= upto) return;   // redoing a step: the steps after the gap wait
        if (st.skip) { st.r = null; st.invalid = null; st.spare = false; return; }
        try { applyStep(st); } catch (e) { console.error(TAG, e); st.invalid = 'error: ' + e.message; }
        if (st.invalid && !st.spare && lost.has(K(st.x1, st.y1))) st.gone = true; else delete st.gone;
        const mv = st.kind === 'move' || st.kind === 'retreat';
        if (!st.invalid && mv) { const by = freed.get(K(st.x2, st.y2)); if (by && by !== st.id) st.dep = by; else delete st.dep; }
        if (st.invalid) return;
        if (mv) { freed.delete(K(st.x2, st.y2)); lost.delete(K(st.x2, st.y2)); freed.set(K(st.x1, st.y1), st.id); }
        if (st.r && st.r.kind === 'attack') {
          if (st.r.chosenOwn === 0) lost.add(K(st.x1, st.y1));
          if (st.r.chosenFoe === 0) freed.set(K(st.x2, st.y2), st.id);
          for (const x of st.r.splash || []) if (x.to === 0 && x.from > 0) { if (x.mine) lost.add(K(x.x, x.y)); else freed.set(K(x.x, x.y), st.id); }
        }
      });
      // dry run open: the board shows the position where it stands (the steps above are worked out for the list)
      A.clearCoordCaches();
      noteBroken();
      if (S.dry && !S.ins && S.phase === 'plan') { dryShow(false, sel); return; }
      A.clearCaches();
      if (sel && A.has(sel) && A.ud(sel).player === A.thisPlayer() && A.usable(sel)) A.select(sel);
      try { A.coinUi(); } catch (e) { /* ignore */ }
      A.redraw();
    }

    // ---- what broke (v0.26): a change (a result, a redo, a reorder, a removed step …) that leaves other steps unable to be
    // done says so in a small notice that stays (on the shelf's top edge / above the list) until those steps work again or
    // it's closed; the numbers jump to the steps, ↶ takes the change back. Compared with the plan as it was before the
    // change; opening plan mode, another plan or the steps after a redo gap don't count.
    function noteBroken() {
      if (S.ins || S.phase !== 'plan') return;
      const p = plan(), now = new Set(p.steps.filter((st) => st.invalid && !st.spare && !st.skip).map((st) => st.id));
      const base = S.brokeBase;
      S.brokeBase = { plan: p, ids: now };
      if (!base || base.plan !== p) { S.broke = null; return; }
      const fresh = [...now].filter((id) => !base.ids.has(id));
      const keep = S.broke && S.broke.plan === p ? S.broke.ids.filter((id) => now.has(id)) : [];
      const ids = Array.from(new Set(keep.concat(fresh)));
      S.broke = ids.length ? { plan: p, ids, at: fresh.length ? Date.now() : (S.broke && S.broke.at) } : null;
    }
    let brokeEl = null;
    function renderBroke() {
      if (!brokeEl && document.body) {
        brokeEl = el('div', 'ta-pm-broke');
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) brokeEl.addEventListener(t, (e) => e.stopPropagation());
        brokeEl.addEventListener('click', onUiClick);
      }
      if (!brokeEl) return;
      const p = plan(), steps = p.steps, numOf = (id) => { const k = steps.findIndex((x) => x.id === id); return k < 0 ? null : rowOf(k) + 1 + offset(); };
      const b = S.phase === 'plan' && !S.ins && S.broke && S.broke.plan === p ? S.broke : null;
      const u = S.phase === 'plan' && !S.ins && S.unitNext ? S.unitNext.ids.filter((id) => numOf(id) != null) : [];
      if (!b && !u.length) { if (brokeEl.style.display !== 'none') { brokeEl.style.display = 'none'; brokeEl.innerHTML = ''; brokeEl.dataset.html = ''; } return; }
      const btn = (id, cls, act) => { const n = numOf(id); return n == null ? '' : `<button type="button" class="${cls || ''}" data-act="${act || 'brokego'}" data-id="${esc(id)}" title="${act === 'unitredo' ? 'Redo step ' + n + ' too' : 'Show step ' + n}">${act === 'unitredo' ? '↻ ' : ''}${n}</button>`; };
      const uniq = (ids) => { const seen = new Set(); return ids.filter((id) => { const n = numOf(id); if (n == null || seen.has(n)) return false; seen.add(n); return true; }); };
      let html = '';
      if (b) {
        const ids = uniq(b.ids), hs = p.hist || [];
        html += `<div class="ln"><span class="w">⚠</span><b>${ids.length} step${ids.length === 1 ? '' : 's'} can't be done since your change:</b>${ids.map((id) => btn(id, 'n')).join('')}` +
          (hs.length ? `<button type="button" data-act="undochange" title="Undo change: ${esc(hs[hs.length - 1].label)}">↶ Undo</button>` : '') + '</div>';
      }
      if (u.length) {
        const ids = uniq(u), bad = ids.filter((id) => (steps.find((x) => x.id === id) || {}).invalid);
        html += `<div class="ln"><span>This unit's later step${ids.length === 1 ? '' : 's'} ${ids.map((id) => numOf(id)).join(', ')} follow${ids.length === 1 ? 's' : ''} it now${bad.length ? ` (<i>${bad.length} can't be done</i>)` : ''} · redo too:</span>${ids.map((id) => btn(id, '', 'unitredo')).join('')}</div>`;
      }
      html += '<button type="button" class="x" data-act="brokeno" title="Close">×</button>';
      if (brokeEl.dataset.html !== html) { brokeEl.innerHTML = html; brokeEl.dataset.html = html; }
      brokeEl.style.display = 'flex';
      placeBroke();
    }
    function placeBroke() {
      if (!brokeEl || brokeEl.style.display === 'none' || !side || !dock) return;
      const vv = w.visualViewport, sc = vv ? vv.scale || 1 : 1, k = uiK() / sc;
      const r = (shelfMode() ? side : dock).getBoundingClientRect(), W = brokeEl.offsetWidth * k, H = brokeEl.offsetHeight * k;
      // the shelf: above its bookmarks' row at the right (the bookmarks are on the left, the redo pill in the middle)
      const bk = shelfMode() ? side.querySelector('.ta-pm-bks') : null, top = bk && bk.getBoundingClientRect().height ? Math.min(r.top, bk.getBoundingClientRect().top) : r.top;   // above the bookmarks' row (its ↶ ↷ on the right)
      const x = shelfMode() ? r.right - W - 8 * k : Math.max(4, r.left - W - 8), y = shelfMode() ? top - H - 4 * k : Math.max(4, r.bottom - H - 8);   // the list: left of the panel, at its bottom (messages show at its top)
      const key = Math.round(x * 2) + ',' + Math.round(y * 2) + ',' + k;
      if (brokeEl.dataset.pos === key) return;
      brokeEl.dataset.pos = key;
      brokeEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${k})`;
    }
    function brokeGo(id) {
      const k = plan().steps.findIndex((x) => x.id === id);
      if (k < 0) return;
      S.focus = id; S.fresh = k;
      render();
      showSteps(groupAt(k).map((x) => plan().steps[x]), true);
    }
    // ---- plan mode on / off ------------------------------------------------------
    // the game is replaying the turns it missed (your turn came back while the page was open): it locks itself and
    // switches the active player and round through every replayed turn; plan mode waits until it's done
    const replaying = () => { try { return A.locked() && A.started() && !A.finished(); } catch (e) { return false; } };
    let enterWait = null;
    function enterWhenFree() {
      if (S.phase !== 'off') return enter();
      if (!replaying()) return enter();
      if (enterWait) return false;
      toast('The game is still showing the last turn: plan mode starts when it\'s done');
      const t0 = Date.now();
      enterWait = setInterval(() => {
        if (replaying() && Date.now() - t0 < 120000) return;
        clearInterval(enterWait); enterWait = null;
        if (S.phase === 'off') enter();
      }, 200);
      render();
      return false;
    }
    function enter() {
      if (S.phase === 'plan') return true;
      if (!myTurn()) { toast('Plan mode works during your turn'); return false; }
      if (!apReady()) { toast('Plan mode needs Action Preview 0.15 or newer'); return false; }
      if (S.phase === 'play' && !S.edit) S.follow = null;
      snapshot = takeSnapshot(); atCache.clear(); scanIcons();
      S.phase = 'plan'; S.open = null; S.pending = null; S.round = A.round();
      if (!S.plans.length) S.plans = [{ name: 'A', steps: [] }];
      if (S.active >= S.plans.length) S.active = 0;
      A.select(null);
      rebuild(false);
      persist(); render();
      return true;
    }
    function leave() {
      if (S.phase !== 'plan') return;
      dryDrop();
      if (S.ins) { plan().steps = S.ins.saved; S.ins = null; }
      S.noteAt = null; S.broke = null; S.brokeBase = null; S.unitNext = null;
      if (snapshot) putBack(snapshot);
      snapshot = null; applied = []; CK.gen++; CK.res = null; CK.sug = null;
      S.phase = 'off'; S.open = null; S.pending = null; S.riskOpen = null; clearSel();
      try { A.coinUi(); } catch (e) { /* ignore */ }
      A.clearCaches(); A.select(null); A.redraw();
      if (S.edit) {
        // editing a plan that's being played: leaving = keep the checklist as it was
        S.plans = S.edit.plans; S.active = S.edit.active; S.follow = S.edit.follow;
        S.edit = null; S.locked = null; S.phase = 'play';
        simulateFollow();
        setTimeout(() => toast('Changes dropped: back to the checklist, the tabs as they were before Edit plan'), 0);
      }
      persist(); render();
    }

    // ---- catching the game's saves ----------------------------------------------
    const origSave = g.save;
    g.save = function (action, data, cb) {
      if (S.phase === 'plan') return planSave(action, data, cb);
      if (S.phase === 'play') return playSave.call(this, action, data, cb);
      return origSave.apply(this, arguments);
    };
    // a new step: at the end, or in the gap of the step being redone
    function addStep(st) {
      if (S.ins) { plan().steps.splice(S.ins.at, 0, st); return S.ins.at++; }
      if (S.dry && S.phase === 'plan') {
        // the dry run is open: the board shows the position where it stands, so the step goes in right there
        const steps = plan().steps, i = S.dry.last ? steps.findIndex((x) => x.id === S.dry.last) + 1 : 0;
        S.dry.playing = false; S.dry.tok++;
        if (i < steps.length) {
          remember('Added a step in the dry run');
          plan().redo = [];
          steps.splice(i, 0, st); S.dry.last = st.id;
          // a move isn't replayed by the game's save: the steps after it are worked out again (its unit stays selected)
          setTimeout(() => { if (S.dry && S.phase === 'plan' && !S.ins) { rebuild(true); persist(); render(); } }, 0);
          return i;
        }
        S.dry.last = st.id;
      }
      plan().redo = [];
      plan().steps.push(st);
      return plan().steps.length - 1;
    }
    // the unit on x,y before this step: the last step of the plan that moved a unit there, else the real board
    function unitBefore(x, y) {
      const steps = plan().steps;
      for (let i = steps.length - 1; i >= 0; i--) {
        const st = steps[i];
        if (st.skip) continue;
        if ((st.kind === 'move' || st.kind === 'retreat') && st.x2 === x && st.y2 === y) return { title: st.aTitle || null, ik: st.aI || null };
        if ((st.kind === 'move' || st.kind === 'retreat') && st.x1 === x && st.y1 === y) break;   // that unit left the tile
      }
      const c = at(x, y), sn = c && snapshot && snapshot.get(c);
      if (sn && sn.unit != null) { const t = get(sn.unit, 'title') || null; return { title: t, ik: t ? t + '|' + A.playerIndex(sn.player) + '|' + (sn.tone || 0) : null }; }
      return null;
    }
    // plans saved by 0.10.1 and before named a capture's unit "Capturing" (the game's capturing unit)
    const capturingTitle = () => { try { const u = fn(g, 'getMap') && fn(g.getMap(), 'getUnitById') ? g.getMap().getUnitById(11) : fn(g, 'getUnitById') ? g.getUnitById(11) : null; return (u && get(u, 'title')) || 'Capturing'; } catch (e) { return 'Capturing'; } };
    const titleOk = (st, c) => !st.aTitle || titleOf(c) === st.aTitle || (st.kind === 'capture' && st.aTitle === capturingTitle());
    function planSave(action, data, cb) {
      const d = Array.isArray(data) ? data : [];
      if (action === 'draw' || action === 'chat') return origSave.call(g, action, data, cb);
      if (action === 'move' || action === 'retreat' || action === 'capture') {
        // the game has already done it on the (virtual) board; nothing is queued
        const c = action === 'capture' ? at(d[0], d[1]) : at(d[2], d[3]);
        // a capture: the game has already swapped the unit for its "Capturing" unit, so the unit that
        // captures is the one that was there before (the step that brought it, or the real board)
        const who = action === 'capture' ? unitBefore(d[0], d[1]) : null;
        addStep({ id: newId(), kind: action, x1: d[0], y1: d[1], x2: action === 'capture' ? null : d[2], y2: action === 'capture' ? null : d[3],
          pick: null, aTitle: who ? who.title : titleOf(c), aI: who ? who.ik : iconKey(c), aC: c && A.has(c) ? colorOf(A.ud(c).player, null) : null });
        S.pending = null;
        if (S.ins && S.ins.mode !== 'unit' && (action === 'capture' || (action === 'retreat' && OPTS.attackRetreat))) { endIns(true); return; }
        depPass(plan().steps);   // v0.24.12: its dependency tag at once (before: only on the next replay)
        persist(); setTimeout(render, 0);
        return;
      }
      if (action === 'attack' || action === 'fix') {
        const c1 = at(d[0], d[1]), c2 = at(d[2], d[3]);
        const idx = addStep({ id: newId(), kind: action, x1: d[0], y1: d[1], x2: d[2], y2: d[3], pick: null,
          aTitle: titleOf(c1), dTitle: titleOf(c2), aC: colorOf(A.ud(c1).player, null), dC: c2 && A.has(c2) ? colorOf(A.ud(c2).player, null) : null });
        if (S.ins && !OPTS.attackRetreat && S.ins.mode !== 'unit') { A.unlock(); S.fresh = idx; endIns(true); return; }
        rebuild(false);
        if (c1 && A.has(c1) && A.usable(c1)) A.select(c1);
        A.unlock();
        // the new step shows its result in the list; its result panel opens on a click
        // (opening it on its own would cover the board where you click next)
        S.open = null; S.pending = null; S.fresh = idx;
        persist(); render();
        return;
      }
      if (action === 'end') { A.unlock(); toast('Leave plan mode before you end your turn'); return; }
      if ((action === 'heal' || action === 'build') && OPTS.healBuild) {
        // the game has already done it on the (virtual) board (a build: and taken the coins); the replay does it again
        const c = at(d[0], d[1]);
        const idx = addStep({ id: newId(), kind: action, x1: d[0], y1: d[1], x2: null, y2: null, pick: null,
          unitId: action === 'build' ? d[2] : undefined, tone: action === 'build' ? d[3] || 0 : undefined,
          aTitle: titleOf(c), aI: iconKey(c), aC: c && A.has(c) ? colorOf(A.ud(c).player, null) : null });
        S.pending = null; A.unlock();
        if (S.ins) { S.fresh = idx; endIns(true); return; }
        rebuild(false); S.fresh = idx;
        persist(); render();
        return;
      }
      // build, heal (with the setting off), ...: not part of a plan; undo what the game did on the board (coins too)
      toast(action === 'heal' || action === 'build' ? 'Heal and build aren\'t part of a plan (⚙: "Heal and build in a plan")' : '"' + action + '" isn\'t part of a plan (yet)');
      rebuild(false); A.unlock(); render();
    }

    // ---- play: following the plan on the real board --------------------------------
    function sameStep(st, kind, d) {
      if (st.kind !== kind) return false;
      if (kind === 'capture' || kind === 'heal') return st.x1 === d[0] && st.y1 === d[1];
      if (kind === 'build') return st.x1 === d[0] && st.y1 === d[1] && st.unitId === d[2];
      return st.x1 === d[0] && st.y1 === d[1] && st.x2 === d[2] && st.y2 === d[3];
    }
    function nextMatch(kind, d) {
      if (!S.follow) return null;
      return S.follow.steps.find((st) => st.status === 'todo' && sameStep(st, kind, d)) ||
        S.follow.steps.find((st) => st.status === 'skipped' && sameStep(st, kind, d)) || null;   // done after all
    }
    function playSave(action, data, cb) {
      const d = Array.isArray(data) ? data : [];
      if ((action === 'attack' || action === 'fix') && typeof cb === 'function') {
        const st = nextMatch(action, d);
        const inner = cb;
        cb = function (res) {
          const out = inner.apply(this, arguments);
          try { if (res && res.success && st) settle(st, d); } catch (e) { console.error(TAG, e); }
          setTimeout(afterReal, 0);
          return out;
        };
        return origSave.call(this, action, data, cb);
      }
      const out = origSave.apply(this, arguments);
      if (action === 'move' || action === 'retreat' || action === 'capture' || action === 'heal' || action === 'build') {
        const st = nextMatch(action, d);
        if (st) st.status = 'ok';
        setTimeout(afterReal, 0);
      }
      return out;
    }
    // A real attack / fix came back from the server: compare with the plan.
    function settle(st, d) {
      const c1 = at(d[0], d[1]), c2 = at(d[2], d[3]);
      const real = { own: healthOf(c1), foe: healthOf(c2) };
      const exp = st.r && !st.invalid ? { own: st.r.chosenOwn, foe: st.r.chosenFoe } : st.plan;
      st.real = real;
      st.expected = exp;
      const same = exp && real.foe === exp.foe && (st.kind === 'fix' || real.own === exp.own);
      // at least as good as planned for both units (enemy as low or lower, yours as high or higher): green
      const better = exp && (st.kind === 'fix' ? real.foe >= exp.foe : real.foe <= exp.foe && real.own >= exp.own);
      st.status = same ? 'ok' : better ? 'better' : 'diff';
      // which default outcome the real result was (just information), from the odds this attack / fix had
      if (st.r && !st.invalid) {
        st.luck = { foe: grade(st.r.foe, real.foe, st.kind === 'fix' ? 'own' : 'foe'), own: st.r.plainOwn || !st.r.own ? null : grade(st.r.own, real.own, 'own') };
        // the real splash: the health of the units around now
        st.rsp = (st.r.splash || []).map((x) => { const n = at(x.x, x.y); return { from: x.from, to: n && A.has(n) ? healthOf(n) : 0, mine: x.mine }; });
        const L = st.luck;
        if (!(OPTS.reactStyle !== 'off' && /best|worst/.test(typeOf(L.foe)))) toast(`${sayFor(typeOf(L.foe), st.id)} · ${TYPE_NAME[typeOf(L.foe)]}, ${st.dTitle || 'target'} ${real.foe}`);
        showReaction(st);
      }
    }
    // a real result against the default outcomes: Likely / Cautious / Worst / Best (the first that
    // picks it), else where it lies; good = how good it was (0..1, 0.5 = average luck)
    function grade(dist, v, side) {
      const p = dist[v] || 0, tags = POLICIES.filter(([k]) => k !== 'roll' && pickVal(dist, k, side) === v).map(([k]) => k);
      const better = (a, b) => (side === 'foe' ? a < b : a > b);
      let worse = 0, same = 0; dist.forEach((q, x) => { if (x === v) same += q; else if (better(v, x)) worse += q; });
      const name = (k) => (POLICIES.find((x) => x[0] === k) || [])[1];
      let label;
      if (tags.includes('likely')) label = 'Likely';
      else if (tags.length) label = name(tags[0]);
      else {
        const L = pickVal(dist, 'likely', side), W = pickVal(dist, 'worst', side), B = pickVal(dist, 'best', side);
        label = better(v, B) ? 'above Best' : better(W, v) ? 'below Worst' : better(v, L) ? 'better than Likely' : 'worse than Likely';
      }
      // the four types (Best / Likely / Cautious / Worst): the one that picks it, else the nearest
      // (a tie goes to Likely, then Cautious); past Best = Best, past Worst = Worst
      const vals = { likely: pickVal(dist, 'likely', side), cautious: pickVal(dist, 'cautious', side), best: pickVal(dist, 'best', side), worst: pickVal(dist, 'worst', side) };
      let type;
      if (tags.includes('likely')) type = 'likely';
      else if (tags.includes('cautious')) type = 'cautious';
      else if (tags.length) type = tags[0];
      else if (better(v, vals.best)) type = 'best';
      else if (better(vals.worst, v)) type = 'worst';
      else type = ['likely', 'cautious', 'best', 'worst'].reduce((a, b) => (Math.abs(vals[b] - v) < Math.abs(vals[a] - v) ? b : a));
      return { v, p, tags, label, type, good: worse + same / 2 };
    }
    const TYPE_NAME = { best: 'Best', likely: 'Likely', cautious: 'Cautious', worst: 'Worst' };
    const typeOf = (g) => (g && g.type) || 'likely';
    // the plan played out (so far): results by default outcome, units destroyed / lost (planned vs real), luck
    function playSummary(f) {
      const res = f.steps.filter((st) => isAct(st) && st.luck && st.status !== 'todo' && st.status !== 'skipped');
      if (!res.length) return null;
      const by = {}, goods = [];
      let kills = 0, lost = 0, pk = 0, pl = 0;
      for (const st of res) {
        const ty = typeOf(st.luck.foe); by[ty] = (by[ty] || 0) + 1;   // the main result (the target's) counts in the list
        for (const g of [st.luck.foe, st.luck.own]) if (g) goods.push(g.good);   // both units count for the luck
        if (st.kind === 'attack') {
          if (st.real && st.real.foe === 0) kills++;
          if (st.real && st.real.own === 0) lost++;
          for (const x of st.rsp || []) if (x.from > 0 && x.to === 0) { if (x.mine) lost++; else kills++; }
          const pp = st.plan || {};
          if (pp.foe === 0) pk++;
          if (pp.own === 0) pl++;
          pk += pp.sk || 0; pl += pp.sl || 0;
        }
      }
      const order = ['best', 'likely', 'cautious', 'worst'];
      return { n: res.length, by: order.filter((k) => by[k]).map((k) => [k, by[k]]), kills, lost, pk, pl,
        luck: goods.reduce((a, b) => a + b, 0) / goods.length, done: !f.steps.some((st) => st.status === 'todo') };
    }
    function afterReal() {
      if (S.phase !== 'play') return;
      simulateFollow();
      persist(); render();
      setTimeout(showNext, 350);   // after the game's own animation
    }
    // The steps not done yet, worked out on a copy of the real board (put back at
    // once; nothing is drawn in between).
    function simulateFollow() {
      if (!S.follow) return;
      const todo = S.follow.steps.filter((st) => st.status === 'todo');
      if (!todo.length) return;
      const sel = A.selected(), snap = takeSnapshot();
      S.sim = true; applied = [];
      try { for (const st of todo) { try { applyStep(st); } catch (e) { st.invalid = 'error: ' + e.message; } } }
      finally { putBack(snap); A.clearCoordCaches(); S.sim = false; applied = []; if (sel) A.select(sel); }
    }
    // a plan's family: its shelf and the branches hanging under it (v0.24.8)
    const srcLabel = () => { const q = S.follow && S.plans.find((x) => x.name === S.follow.src); return q ? planLabel(q) : (S.follow ? S.follow.src : ''); };
    const familyOf = (q) => { const r = rootOf(q); return S.plans.filter((x) => rootOf(x) === r); };
    // branch points are rows of the whole plan; while editing a played plan, rows of the steps not done yet (shift by the done rows)
    const metaOf = (q, shift) => { const o = {}; if (q.br) o.br = { of: q.br.of, at: Math.max(0, (q.br.at | 0) + (shift || 0)) }; if (q.gn) o.gn = Object.assign({}, q.gn); if (q.go) o.go = Object.assign({}, q.go); return o; };
    function play(chosen) {
      if (S.phase !== 'plan') return;
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      if (S.trial) { toast('Keep or discard the try-out first'); return; }
      clearSel();
      const src = plan();
      if (!src.steps.length && !S.locked) { toast('The plan is empty'); return; }
      // v0.24.8: the plan has branches → which way do you play? (the others stay as they are, as branches)
      if (!chosen && familyOf(src).filter((q) => q.steps.length || S.locked).length > 1) { S.playAsk = true; render(); return; }
      S.playAsk = false;
      if (S.dry) { dryDrop(); rebuild(false); }
      const steps = src.steps.map((st) => Object.assign(bare(st), { status: st.skip ? 'skipped' : 'todo',
        plan: st.r ? { own: st.r.chosenOwn, foe: st.r.chosenFoe, pOwn: st.r.pOwn, pFoe: st.r.pFoe, hA: st.r.hA, hD: st.r.hD,
          sk: (st.r.splash || []).filter((x) => x.to === 0 && x.from > 0 && !x.mine).length, sl: (st.r.splash || []).filter((x) => x.to === 0 && x.from > 0 && x.mine).length } : null }));
      const locked = S.locked || [];
      const plans = S.edit ? S.plans.map((p) => Object.assign({ name: p.name, steps: (p.pre || []).map((st) => bare(st)).concat(p.steps.map((st) => bare(st))) }, metaOf(p, groupsOf(p.pre || []).length))) : null;
      S.edit = null; S.locked = null;
      leave();
      if (plans) { S.plans = plans.sort((a, b) => (a.name < b.name ? -1 : 1)); S.active = S.plans.findIndex((p) => p.name === src.name); }
      S.follow = { src: src.name, steps: locked.concat(steps) };
      S.phase = 'play';
      simulateFollow();
      persist(); render();
      setTimeout(showNext, 50);
    }
    // v0.24.12: a finished checklist: "Clear plan" (the same as Hide: the played steps leave the plans), said plainly
    const playDone = () => !!S.follow && S.follow.steps.length > 0 && !S.follow.steps.some((st) => st.status === 'todo');
    const stopBtn = () => (playDone() ? `<button type="button" class="ta-pm-clr" data-act="stop" title="The plan is played out: clear it (its steps leave the shelf, other plans keep theirs) and hide the checklist">Clear plan</button>` :
      `<button type="button" data-act="stop" title="Hide the checklist: the steps done leave the plans, the rest stays (T: plan again)">Hide</button>`);
    function stopPlay() {
      const was = playDone() ? S.follow.src : null;
      if (was) { const lb = srcLabel(); setTimeout(() => toast('Plan ' + lb + ' played out and cleared'), 0); }
      if (S.auto) S.auto.stop = true;
      if (S.follow) S.plans = S.plans.map((q) => { const o = restOf(q); return Object.assign({}, q, { steps: o.rest.map((st) => bare(st)), pre: undefined, hist: [], fut: [] }, metaOf(q, -groupsOf(o.pre).length)); });
      S.follow = null; S.phase = 'off'; persist(); render();
    }
    // skip a row of the checklist (or take it back): skipped steps aren't expected any more
    function skipFollow(g) {
      if (!S.follow) return;
      const R = groupsOf(S.follow.steps)[g];
      if (!R) return;
      const list = R.map((k) => S.follow.steps[k]), todo = list.filter((st) => st.status === 'todo');
      if (todo.length) todo.forEach((st) => { st.status = 'skipped'; });
      else list.forEach((st) => { if (st.status === 'skipped') st.status = 'todo'; });
      simulateFollow(); persist(); render();
    }
    // the steps of plan p not done yet: what's left after the steps it shares with
    // what was done (in order)
    function restOf(p) {
      const done = S.follow ? S.follow.steps.filter((st) => st.status !== 'todo' && st.status !== 'skipped') : [];
      let i = 0;
      while (i < p.steps.length && i < done.length && sameStep(p.steps[i], done[i].kind, [done[i].x1, done[i].y1, done[i].x2, done[i].y2])) i++;
      return { pre: p.steps.slice(0, i), rest: p.steps.slice(i) };
    }
    // Edit plan (while playing): plan mode on the real board; the steps already done
    // stay at the top, locked; the rest (and the rest of the other plans, as tabs)
    // can be changed. Play it goes back to the same checklist; x drops the changes.
    function editPlan() {
      if (S.phase !== 'play' || !S.follow) return;
      if (S.auto) S.auto.stop = true;
      const f = S.follow, done = f.steps.filter((st) => st.status !== 'todo' && st.status !== 'skipped');
      const others = S.plans.filter((p) => p.name !== f.src).map((p) => { const o = restOf(p); return Object.assign({ name: p.name, steps: o.rest.map((st) => bare(st)), pre: o.pre.map((st) => bare(st)) }, metaOf(p, -groupsOf(o.pre).length)); });
      const me = S.plans.find((p) => p.name === f.src);
      S.edit = { plans: JSON.parse(JSON.stringify(S.plans.map((p) => Object.assign({ name: p.name, steps: p.steps.map((st) => bare(st)) }, metaOf(p))))), active: S.active,
        follow: JSON.parse(JSON.stringify(f)), done: done.map((st) => bare(st)) };
      S.locked = done.map((st) => bare(st, ['status', 'plan', 'real', 'expected', 'luck', 'rsp']));
      S.plans = [Object.assign({ name: f.src, steps: f.steps.filter((st) => st.status === 'todo' || st.status === 'skipped').map((st) => Object.assign(bare(st), st.status === 'skipped' ? { skip: true } : {})), pre: done.map((st) => bare(st)) }, me ? metaOf(me, -groupsOf(done).length) : {})]
        .concat(others).sort((a, b) => (a.name < b.name ? -1 : 1));
      S.active = S.plans.findIndex((p) => p.name === f.src);
      S.phase = 'off';
      if (!enter()) { S.phase = 'play'; S.plans = S.edit.plans; S.active = S.edit.active; S.edit = null; S.locked = null; render(); }
    }

    // ---- editing the plan -----------------------------------------------------------
    // Undo takes the last step back and selects that unit again, so the move can be
    // tried once more; Redo puts it back; Restart takes all steps back (Redo replays
    // them one by one)
    function undo() {
      if (S.phase !== 'plan') return;
      if (S.ins) {
        // redoing a step: take back what was put into the gap
        if (S.ins.at <= S.ins.start) { toast('Nothing new yet (Cancel puts the step back)'); return; }
        const st = plan().steps.splice(--S.ins.at, 1)[0];
        A.select(null); rebuild(false); reselect(st); render();
        return;
      }
      if (!plan().steps.length) { toast('Nothing to undo'); return; }
      // the last row (a move + attack goes back as one)
      const R = rows(), last = R[R.length - 1], gone = plan().steps.splice(last[0], last.length);
      const redo = (plan().redo = plan().redo || []);
      for (let k = gone.length - 1; k >= 0; k--) redo.push(bare(gone[k]));
      if (S.open != null && S.open >= plan().steps.length) S.open = null;
      S.pending = null; S.riskOpen = null;
      A.select(null); rebuild(false); reselect(gone[0]);
      persist(); render();
    }
    function reselect(st) {
      const c = st && at(st.x1, st.y1);
      if (c && A.has(c) && A.ud(c).player === A.thisPlayer() && A.usable(c)) { A.select(c); A.redraw(); }
    }
    function redo() {
      if (S.phase !== 'plan' || S.ins) return;
      const r = plan().redo || [];
      if (!r.length) { toast('Nothing to redo'); return; }
      plan().steps.push(r.pop());
      // a whole row comes back
      while (r.length && linked(plan().steps[plan().steps.length - 1], r[r.length - 1])) plan().steps.push(r.pop());
      S.open = null; S.pending = null;
      A.select(null); rebuild(false); persist(); render();
    }
    function restart() {
      if (S.phase !== 'plan' || S.ins) return;
      if (!plan().steps.length) { toast('The plan is already at the start'); return; }
      plan().redo = (plan().redo || []).concat(plan().steps.slice().reverse().map((st) => bare(st)));
      plan().steps = [];
      S.open = null; S.pending = null; S.riskOpen = null; clearSel();
      A.select(null); rebuild(false); persist(); render();
    }
    // ---- changes to the list can be taken back (↶ Undo change): per plan, this page only
    const HIST_MAX = 40;
    const brokenCount = () => plan().steps.filter((st) => st.invalid && !st.spare && !st.skip).length;
    function remember(label, steps, redoSt) {
      const p = plan();
      (p.hist = p.hist || []).push({ label, steps: (steps || p.steps).map((st) => bare(st)), redo: (redoSt || p.redo || []).map((st) => bare(st)) });
      if (p.hist.length > HIST_MAX) p.hist.shift();
      p.fut = [];
    }
    // every list change goes through here: remembered, rebuilt, and a short message
    // (with Undo) when it leaves steps that can't be done
    function edit(label, mutate, o) {
      o = o || {};
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      const before = brokenCount();
      remember(label);
      mutate();
      S.moving = null;
      if (!o.keep) { S.open = null; S.pending = null; }
      if (o.focus) S.focus = o.focus;
      rebuild(!!o.keep); persist(); render();
      const d = brokenCount() - before;
      editToast(label + (d > 0 ? ` · <b>${d} step${d === 1 ? '' : 's'} can't be done now</b>` : d < 0 ? ` · ${-d} step${d === -1 ? '' : 's'} work again` : ''), d > 0 || o.undoToast);
    }
    function editToast(html, withUndo) {
      if (!toastEl) return;
      if (!withUndo) { toast(html.replace(/<[^>]+>/g, '')); return; }
      toastEl.innerHTML = `${html} <button type="button" data-act="undochange">Undo</button>`;
      toastEl.style.display = 'block';
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 6000);
    }
    function swapHist(from, to, word) {
      if (S.phase !== 'plan') return;
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      const p = plan(), h = (p[from] = p[from] || []);
      if (!h.length) { toast(word === 'Undone' ? 'No change to undo' : 'No change to redo'); return; }
      const e = h.pop();
      (p[to] = p[to] || []).push({ label: e.label, steps: p.steps.map((st) => bare(st)), redo: (p.redo || []).map((st) => bare(st)) });
      p.steps = e.steps; p.redo = e.redo;
      S.open = null; S.pending = null; S.riskOpen = null; S.moving = null; clearSel();
      A.select(null); rebuild(false); persist(); render();
      if (toastEl) toastEl.style.display = 'none';
      toast(word + ': ' + e.label);
    }
    const undoChange = () => swapHist('hist', 'fut', 'Undone');
    const redoChange = () => swapHist('fut', 'hist', 'Redone');
    const rowLabel = (n, what) => (n === 1 ? what + ' step' : what + ' ' + n + ' steps');
    function removeStep(i) { edit('Removed a step', () => { plan().steps.splice(i, 1); }); }
    function removeRow(g) { const idx = rows()[g]; if (!idx) return; edit('Removed step ' + (g + 1 + offset()), () => { plan().steps = plan().steps.filter((_, k) => !idx.includes(k)); }); }
    function moveStep(from, to) { const st0 = plan().steps[from]; edit('Moved a step', () => { const st = plan().steps.splice(from, 1)[0]; plan().steps.splice(to, 0, st); }, { focus: st0 && st0.id }); }
    // skip a row (it stays in the list, greyed out, and isn't played) or take it back
    function skipRow(g) {
      const idx = rows()[g];
      if (!idx) return;
      const on = !plan().steps[idx[0]].skip;
      edit((on ? 'Skipped' : 'Unskipped') + ' step ' + (g + 1 + offset()), () => { for (const k of idx) { if (on) plan().steps[k].skip = true; else delete plan().steps[k].skip; } }, { focus: plan().steps[idx[0]].id });
    }
    // the step under the mouse (v0.23): a spine on the shelf or a row of the list (or the one whose hover card it's on)
    function hoverRow() {
      if (!side || S.phase !== 'plan') return null;
      let e = side.querySelector('.ta-pm-sp[data-g]:hover:not(.dim):not(.fold):not(.locked), .ta-pm-step[data-step]:hover:not(.locked)');
      if (!e && hov && hov.matches(':hover') && hovFor && hovFor.dataset.g != null && !hovFor.classList.contains('dim')) e = hovFor;
      if (!e) return null;
      const g = +(e.dataset.g != null ? e.dataset.g : e.dataset.step);
      return rows()[g] ? g : null;
    }
    // the pick for a row's attack / fix that a default outcome would choose (none when that's the plan's outcome anyway)
    function pickFor(st, pol) {
      const r = st.r;
      if (!r) return undefined;
      if (pol === S.policy) return null;
      return { foe: pickVal(r.foe, pol, r.kind === 'fix' ? 'own' : 'foe'), own: r.plainOwn || r.kind === 'fix' ? null : pickVal(r.own, pol, 'own') };
    }
    function setPicks(list, label) {
      if (!list.length) return false;
      edit(label, () => { for (const [st, pk] of list) { if (pk) st.pick = pk; else delete st.pick; } }, { keep: true });
      return true;
    }
    // a key while the mouse is on a step
    function hoverKey(a, g, shift) {
      const idx = rows()[g];
      if (!idx) return false;
      const ss = idx.map((k) => plan().steps[k]), act = ss.find(isAct), n = g + 1 + offset();
      if (/^hp[1-4]$/.test(a)) {
        if (!act || !act.r || act.invalid) { toast('Step ' + n + ' has no attack or fix'); return true; }
        const pol = POLICIES[+a[2] - 1][0];
        setPicks([[act, pickFor(act, pol)]], 'Step ' + n + ': ' + polName(pol));
        const r = plan().steps.find((x) => x.id === act.id).r;
        toast(`Step ${n}: ${esc(act.dTitle || 'target')} ${r ? r.hD + ' → ' + r.chosenFoe : ''} · ${polName(pol)}`);
        return true;
      }
      if (a === 'hworse' || a === 'hbetter') {
        if (!act || !act.r || act.invalid) { toast('Step ' + n + ' has no attack or fix'); return true; }
        const r = act.r, side0 = shift && !r.plainOwn && r.kind !== 'fix' ? 'own' : 'foe', dist = side0 === 'own' ? r.own : r.foe;
        const vals = []; dist.forEach((p, v) => { if (Math.round(p * 100) > 0) vals.push(v); });
        const cur = side0 === 'own' ? r.chosenOwn : r.chosenFoe, lowGood = side0 === 'foe' && r.kind !== 'fix';
        const better = a === 'hbetter';
        const cand = vals.filter((v) => (better === lowGood ? v < cur : v > cur)).sort((x, y) => (better === lowGood ? y - x : x - y));
        if (!cand.length) { toast(`Step ${n}: no ${better ? 'better' : 'worse'} result`); return true; }
        quickPick(g, side0, cand[0]);
        return true;
      }
      if (a === 'hskip') skipRow(g);
      else if (a === 'hredo') redoRow(g);
      else if (a === 'hgroup') groupRow(g);
      else if (a === 'hcount') countRow(g);
      else if (a === 'hdel') removeRow(g);
      else return false;
      return true;
    }
    // a result picked in the hover card / with a key: changed right away (one undoable change, no question)
    function quickPick(g, side0, v) {
      const idx = rows()[g], k = idx ? idx.find((x) => isAct(plan().steps[x])) : null, st = k != null ? plan().steps[k] : null;
      if (!st || !st.r) return;
      const cur = side0 === 'own' ? st.r.chosenOwn : st.r.chosenFoe;
      if (v === cur) return;
      edit('Changed result of step ' + (g + 1 + offset()), () => applyPick(st, side0, v), { keep: true });
      toast(`Step ${g + 1 + offset()}: ${side0 === 'own' ? 'you' : esc(st.dTitle || 'target')} ${side0 === 'own' ? st.r.hA : st.r.hD} → ${v}`);
    }
    // the selection bar: an outcome / skip / don't count for all selected rows at once
    function selRows() { const R = rows(), steps = plan().steps; return R.map((idx, g) => [idx, g]).filter(([idx]) => S.sel.includes(steps[idx[0]].id)); }
    function selPolicy(pol) {
      const list = [];
      for (const [idx] of selRows()) { const act = idx.map((k) => plan().steps[k]).find(isAct); if (act && act.r && !act.invalid) list.push([act, pickFor(act, pol)]); }
      if (!setPicks(list, polName(pol) + ' for ' + list.length + ' steps')) toast('None of them is an attack or fix');
      else toast(polName(pol) + ' for ' + list.length + ' step' + (list.length === 1 ? '' : 's'));
    }
    function selFlag(f) {
      const R = selRows();
      if (!R.length) return;
      const steps = plan().steps, on = !R.every(([idx]) => steps[idx[0]][f]);
      edit((f === 'skip' ? (on ? 'Skipped ' : 'Using again ') : (on ? 'Not counting ' : 'Counting ')) + R.length + ' steps', () => {
        for (const [idx] of R) for (const k of idx) { if (on) plan().steps[k][f] = true; else delete plan().steps[k][f]; }
      }, { keep: true });
    }
    // the pill next to the unit while redoing a step (v0.23): ✓ Enter / ✕ Esc right where you're working
    let redoEl = null;
    function renderRedo() {
      if (!redoEl && document.body) {
        redoEl = el('div', 'ta-pm-redo');
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) redoEl.addEventListener(t, (e) => e.stopPropagation());
        redoEl.addEventListener('click', onUiClick);
      }
      if (!redoEl) return;
      // v0.24.6: on the shelf's top edge (the list has its banner instead), not over the map where you work
      if (S.phase !== 'plan' || !S.ins || !shelfMode() || S.collapsed) { if (redoEl.style.display !== 'none') { redoEl.style.display = 'none'; redoEl.innerHTML = ''; redoEl.dataset.html = ''; } return; }
      const html = `<b>${S.ins.fromList ? 'Correct' : 'Redo'} ${S.ins.row}</b><button type="button" class="ok" data-act="insdone" title="Done: keep what you made">✓ Enter</button><button type="button" data-act="inscancel" title="Cancel: the step as it was">✕ Esc</button><span>another unit: just select it</span>`;
      if (redoEl.dataset.html !== html) { redoEl.innerHTML = html; redoEl.dataset.html = html; }
      redoEl.style.display = 'flex';
      placeRedo();
    }
    function placeRedo() {
      if (!redoEl || redoEl.style.display === 'none' || !S.ins || !side) return;
      // above the middle of the shelf, over its bookmarks: it stays with the shelf (zoom, scrolling), the map stays free
      const vv = w.visualViewport, sc = vv ? vv.scale || 1 : 1, k = uiK() / sc;
      const sr = side.getBoundingClientRect(), bk = side.querySelector('.ta-pm-bks');
      const W = redoEl.offsetWidth * k, H = redoEl.offsetHeight * k, x = sr.left + (sr.width - W) / 2;
      // in the row of the bookmarks, sitting on the shelf; lifted above them only where a bookmark is in the way
      let y = sr.top - H - 4 * k;
      if (bk) for (const c of bk.children) { const r = c.getBoundingClientRect(); if (r.height && r.right > x - 6 && r.left < x + W + 6) y = Math.min(y, r.top - H - 6 * k); }
      const key = Math.round(x * 2) + ',' + Math.round(y * 2) + ',' + k;
      if (redoEl.dataset.pos === key) return;
      redoEl.dataset.pos = key;
      redoEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${k})`;
    }
    // redo from the map (v0.24.9): E (changeable; R is Restart) with the mouse on a tile of the plan. The steps there: the
    // unit's own (it acts from there or moves there) and the attacks / fixes on it. One: redone at once; several: a small
    // picker next to the mouse (1–9, Enter / E again = the latest, Esc), hovering an entry shows only its arrows
    let pickEl = null;
    function rowsOnTile(c) {
      const x = A.X(c), y = A.Y(c), R = rows(), steps = plan().steps;
      return R.map((idx, g) => [idx, g]).filter(([idx]) => idx.some((k) => { const st = steps[k]; return !st.skip && ((st.x1 === x && st.y1 === y) || (st.x2 === x && st.y2 === y)); })).map(([, g]) => g);
    }
    function redoOnTile() {
      const c = mouseAt && onBoardAt(mouseAt[0], mouseAt[1]) ? tileAtPoint(mouseAt[0], mouseAt[1]) : null;
      if (!c) return false;
      const gs = rowsOnTile(c);
      if (!gs.length) return false;
      if (gs.length === 1) { redoRow(gs[0]); toast('Redo step ' + (gs[0] + 1 + offset()) + ': make its new move / attack (Enter: done, Esc: cancel)'); return true; }
      S.pickAt = { gs, x: mouseAt[0], y: mouseAt[1] }; renderPick();
      return true;
    }
    function pickRedo(g) { closePick(); if (rows()[g]) { redoRow(g); toast('Redo step ' + (g + 1 + offset()) + ': make its new move / attack (Enter: done, Esc: cancel)'); } }
    function closePick() { if (!S.pickAt) return; S.pickAt = null; if (S.hover != null) { S.hover = null; overlayKey = null; } renderPick(); drawOverlay(); }
    function renderPick() {
      if (!pickEl && document.body) {
        pickEl = el('div', 'ta-pm-pick');
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick', 'wheel']) pickEl.addEventListener(t, (e) => e.stopPropagation());
        pickEl.addEventListener('click', onUiClick);
        pickEl.addEventListener('mouseover', (e) => { const b = e.target.closest && e.target.closest('[data-g]'); const h = b ? +b.dataset.g : null; if (h !== S.hover) { S.hover = h; overlayKey = null; drawOverlay(); } });
        pickEl.addEventListener('mouseleave', () => { if (S.hover != null) { S.hover = null; overlayKey = null; drawOverlay(); } });
      }
      if (!pickEl) return;
      if (S.phase !== 'plan' || !S.pickAt || S.ins) { S.pickAt = null; pickEl.style.display = 'none'; pickEl.innerHTML = ''; return; }
      const R = rows(), steps = plan().steps, off = offset(), gs = S.pickAt.gs;
      pickEl.innerHTML = `<div class="ph">Redo which step on this tile?</div>` + gs.map((g, n) => { const ss = R[g].map((k) => steps[k]);
        return `<button type="button" data-act="pickredo" data-g="${g}"${n === gs.length - 1 ? ' class="last"' : ''}><kbd>${n + 1}</kbd><i>${g + 1 + off}</i>${rowIcons(ss)}<span>${rowWhat(ss)}</span></button>`; }).join('') +
        `<div class="pf">Enter / ${keyLabel('redoTile')}: the latest · Esc</div>`;
      pickEl.style.display = 'flex';
      const k = uiK(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight, W = pickEl.offsetWidth * k, H = pickEl.offsetHeight * k;
      const x = Math.max(4, Math.min(S.pickAt.x + 14, vw - W - 4)), y = Math.max(4, Math.min(S.pickAt.y - H / 2, vh - H - 4));
      pickEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${k})`;
    }
    // Play it / Back to play with branches (v0.24.8): which way? one button per plan of the family, the open one marked
    let chooseEl = null;
    function renderChoose() {
      if (!chooseEl && document.body) {
        chooseEl = el('div', 'ta-pm-choose');
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick', 'wheel']) chooseEl.addEventListener(t, (e) => e.stopPropagation());
        chooseEl.addEventListener('click', onUiClick);
      }
      if (!chooseEl) return;
      if (S.phase !== 'plan' || !S.playAsk || S.ins || S.trial) { S.playAsk = false; if (chooseEl.style.display !== 'none') { chooseEl.style.display = 'none'; chooseEl.innerHTML = ''; chooseEl.dataset.html = ''; } return; }
      const fam = familyOf(plan()).filter((q) => q.steps.length || S.locked), ev = evalPlans(), off = offset();
      const items = fam.map((q, n) => {
        const i = S.plans.indexOf(q), e = ev[i] || {}, par = parentOf(q), ck = q === plan() ? (currentRes() || {}).complete : (q.ck && q.ck.key === stepsKey(q) ? q.ck.c : null);
        const name = par ? 'Branch ' + planLabel(q) : 'Plan ' + q.name, nr = groupsOf(q.steps).length + off;
        return `<button type="button" data-act="playpick" data-i="${i}" class="${q === plan() ? 'on' : ''}"><kbd>${n + 1}</kbd><b>${esc(name)}</b>` +
          `<span>${par ? 'from step ' + (splitOf(q) + 1 + off) + ' · ' : ''}${nr} step${nr === 1 ? '' : 's'}${ck != null ? ' · works ' + pc(ck) : ''} · destroyed ${e.kills || 0} · lost ${e.lost || 0}${e.broken ? ` · <i>${e.broken} can't be done</i>` : ''}</span></button>`;
      }).join('');
      const html = `<div class="ch"><b>Which way do you ${S.edit ? 'go on with' : 'play'}?</b><span>the others stay as branches: Edit plan switches later</span></div>${items}` +
        `<div class="cf"><span>${fam.length > 1 ? '1–' + fam.length + ' · Enter: the open one · Esc' : ''}</span><button type="button" data-act="playcancel">Cancel</button></div>`;
      if (chooseEl.dataset.html !== html) { chooseEl.innerHTML = html; chooseEl.dataset.html = html; }
      chooseEl.style.display = 'flex';
      placeChoose();
    }
    function placeChoose() {
      if (!chooseEl || chooseEl.style.display === 'none') return;
      const vv = w.visualViewport, s0 = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
      const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : document.documentElement.clientHeight, k = uiK() / s0;
      const W = chooseEl.offsetWidth * k, H = chooseEl.offsetHeight * k;
      chooseEl.style.transform = `translate(${(ox + (vw - W) / 2).toFixed(1)}px, ${(oy + Math.max(10 / s0, (vh - H) / 2 - vh * 0.12)).toFixed(1)}px) scale(${k})`;
    }
    function pickWay(i) {
      if (!S.plans[i]) return;
      S.playAsk = false;
      if (i !== S.active) switchPlan(i);
      if (S.active === i) play(true);
    }
    // don't count a row's chances (v0.22): left out of "works out completely" (bookmark / footer) and of the order check;
    // its own chance still shows (struck through). For steps you don't care about, e.g. a unit far from the fight
    function countRow(g) {
      const idx = rows()[g];
      if (!idx) return;
      const on = !plan().steps[idx[0]].nc;
      edit((on ? 'Not counting' : 'Counting') + ' step ' + (g + 1 + offset()), () => { for (const k of idx) { if (on) plan().steps[k].nc = true; else delete plan().steps[k].nc; } }, { keep: true, focus: plan().steps[idx[0]].id });
    }
    // redo a row: it's taken out and the board shows the plan up to there with that
    // unit selected; the next move / attack you make goes in its place (Cancel puts it back)
    // v0.26: the unit's later steps (move 1, attack 3, retreat 18: redo 1 → 3 and 18). What happens to them is the setting
    // "Redoing a step": follow = they stay in their places and start from wherever the unit is after the new step;
    // unit = they're taken out too, your new actions go back into their places (1, 3, 18) in order; ask; step = as before
    const MOVES = { move: 1, retreat: 1 };
    function chainEnd(x, y, list) { let px = x, py = y; for (const st of list) if (MOVES[st.kind] && st.x1 === px && st.y1 === py) { px = st.x2; py = st.y2; } return [px, py]; }
    function laterOfRow(g) {
      const idx = rows()[g], steps = plan().steps;
      if (!idx) return [];
      const keys = unitKeys(steps), k0 = keys[idx[0]], end = Math.max(...idx);
      return steps.map((st, i) => i).filter((i) => i > end && keys[i] === k0);
    }
    function redoRow(g, mode) {
      if (S.ins) return;
      const idx = rows()[g];
      if (!idx) return;
      const later = laterOfRow(g), R = rows();
      mode = later.length ? mode || OPTS.redoMode : 'step';
      if (mode === 'ask') { askRedo(g, later); return; }
      S.redoAsk = null;
      const steps = plan().steps, first = steps[idx[0]];
      // the rows taken out: this one, and with "unit" the later rows of the unit too (their places are kept)
      const laterRows = R.filter((r) => r.some((k) => later.includes(k)));
      const out = mode === 'unit' ? [idx].concat(laterRows) : [idx];
      const gone = new Set(out.flat());
      S.ins = { at: idx[0], start: idx[0], saved: steps.map((st) => bare(st)), row: g + 1 + offset(), mode,
        slots: out.map((r) => r.map((k) => steps[k].id)), laterIds: later.map((k) => steps[k].id), from: [first.x1, first.y1],
        oldEnd: chainEnd(first.x1, first.y1, idx.map((k) => steps[k])) };
      plan().steps = steps.filter((_, k) => !gone.has(k));
      clearSel(); S.open = null; S.pending = null; S.riskOpen = null; S.unitNext = null;
      A.select(null); rebuild(false); reselect(first);
      render();
      if (mode === 'unit') toast(`Redo the whole unit: steps ${out.map((r) => R.findIndex((rr) => rr[0] === r[0]) + 1 + offset()).join(', ')} are out · make its new actions, then Enter`);
    }
    // "Ask each time": a short question with the three ways
    function askRedo(g, later) {
      if (!toastEl) { redoRow(g, 'follow'); return; }
      const R = rows(), nums = Array.from(new Set(later.map((k) => R.findIndex((r) => r.includes(k)) + 1 + offset())));
      S.redoAsk = g;
      toastEl.innerHTML = `This unit also has step${nums.length === 1 ? '' : 's'} <b>${nums.join(', ')}</b>. Redo step ${g + 1 + offset()} and … ` +
        `<button type="button" data-act="redoask" data-m="follow" title="They stay where they are and start from the unit's new tile">keep ${nums.length === 1 ? 'it' : 'them'}</button>` +
        `<button type="button" data-act="redoask" data-m="unit" title="They're taken out too; your new actions go back into their places">redo ${nums.length === 1 ? 'it' : 'them'} too</button>` +
        `<button type="button" data-act="redoask" data-m="step" title="Only this step; the others stay exactly as they are">only this one</button><button type="button" data-act="redoaskno">Cancel</button>`;
      toastEl.style.display = 'block';
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.style.display = 'none'; S.redoAsk = null; }, 12000);
    }
    function endIns(keep) {
      if (!S.ins) return;
      const ins = S.ins, back = ins.fromList;
      let note = null;
      if (!keep) plan().steps = ins.saved;
      else {
        remember('Redid step ' + ins.row, ins.saved);
        const made = plan().steps.slice(ins.start, ins.at);
        if (ins.mode === 'unit') {
          // the new actions back into the old places, row by row; more: after the last place; fewer: the rest stay out
          const newRows = groupsOf(made).map((r) => r.map((k) => made[k])), slotOf = new Map();
          ins.slots.forEach((ids, j) => ids.forEach((id) => slotOf.set(id, j)));
          const out = [], done = new Set();
          for (const r of groupsOf(ins.saved).map((rr) => rr.map((k) => ins.saved[k]))) {
            const j = slotOf.get(r[0].id);
            if (j == null) { out.push(...r); continue; }
            if (done.has(j)) continue;
            done.add(j);
            if (newRows[j]) out.push(...newRows[j]);
            if (j === ins.slots.length - 1) for (const nr of newRows.slice(ins.slots.length)) out.push(...nr);
          }
          plan().steps = out;
          if (newRows.length < ins.slots.length) note = `${ins.slots.length - newRows.length} of the unit's old steps left out (you made ${newRows.length} new)`;
        } else if (ins.mode === 'follow' && ins.laterIds.length) {
          // its later steps start from wherever the unit is now (a move, and the next move, …)
          const newEnd = chainEnd(ins.from[0], ins.from[1], made);
          if (newEnd[0] !== ins.oldEnd[0] || newEnd[1] !== ins.oldEnd[1]) {
            let [px, py] = newEnd;
            for (const id of ins.laterIds) {
              const st = plan().steps.find((x) => x.id === id);
              if (!st) continue;
              st.x1 = px; st.y1 = py;
              if (MOVES[st.kind]) { px = st.x2; py = st.y2; }
            }
          }
          S.unitNext = { ids: ins.laterIds.slice() };
        }
      }
      S.ins = null; S.open = null; S.pending = null;
      A.select(null); rebuild(false); persist(); render();
      if (note) toast(note);
      // corrected from the checklist: straight back to it (Cancel: back to it as it was)
      if (back && S.edit) { if (keep) { play(); toast('Corrected: the checklist goes on with the new step'); } else leave(); }
    }
    // from a checklist row: Correct (plan mode with that row taken out, the new move / attack goes in its place,
    // then back to the checklist) or Try another way (a new tab from there, the old steps from there on redo)
    function fromChecklist(g, how) {
      if (S.phase !== 'play' || !S.follow) return;
      const R = groupsOf(S.follow.steps)[g];
      if (!R) return;
      const ids = R.map((k) => S.follow.steps[k].id);
      editPlan();
      if (S.phase !== 'plan' || !S.edit) return;
      const r = rows().findIndex((idx) => idx.some((k) => ids.includes(plan().steps[k].id)));
      if (r < 0) { toast('That step is already done'); return; }
      if (how === 'fix') {
        redoRow(r, OPTS.redoMode === 'ask' ? 'follow' : undefined);
        if (S.ins) { S.ins.fromList = true; render(); }
      } else retryFrom(r);
    }
    // try something: the plan as it is now is kept aside; Discard puts it back exactly
    function startTry() {
      if (S.phase !== 'plan') return;
      if (S.trial) { toast('Already trying: Keep or Discard'); return; }
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      S.trial = { plan: S.active, steps: plan().steps.map((st) => bare(st)), redo: (plan().redo || []).map((st) => bare(st)), ids: plan().steps.map((st) => st.id) };
      persist(); render();
    }
    function endTry(keep) {
      if (!S.trial) return;
      if (!keep) { plan().steps = S.trial.steps; plan().redo = S.trial.redo; }
      S.trial = null; S.open = null; S.pending = null; S.riskOpen = null; clearSel();
      A.select(null); rebuild(false); persist(); render();
    }
    // a new plan (tab) with this plan's steps up to and including row g: try another way from there
    function branchRow(g) {
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      const idx = rows()[g];
      if (!idx) return;
      const end = idx[idx.length - 1], all = plan().steps;
      newPlan(all.slice(0, end + 1).map((st) => bare(st)));
      plan().redo = all.slice(end + 1).reverse().map((st) => bare(st));   // the rest: back one by one with redo
      S.open = null; S.pending = null; S.riskOpen = null; S.moving = null; clearSel();
      A.select(null); rebuild(false); persist(); render();
      toast('Plan ' + plan().name + ': ' + (g + offset() ? 'steps 1–' + (g + 1 + offset()) : 'step 1') + ' of the other plan, go on from here' + (all.length > end + 1 ? ' (' + (keyLabel('redo') || 'Redo') + ': the old next step)' : ''));
    }
    // ---- tile marks (right-click a tile while planning): a note for yourself, nothing is checked
    function tileAtPoint(cx, cy) {
      let best = null, bd = Infinity;
      for (const c of A.coords()) {
        const r = A.screenRect(c), mx = (r.left + r.right) / 2, my = (r.top + r.bottom) / 2, w0 = r.right - r.left;
        const d = Math.hypot(cx - mx, cy - my);
        if (d < bd && d < w0 * 0.55) { bd = d; best = c; }
      }
      return best;
    }
    // v0.24: right-click / A opens a ring of signs around the tile (like the game's build menu); its ✎ (or N) opens the text dialog
    function markTile(c) {
      const k = A.X(c) + ',' + A.Y(c);
      S.noteAt = k; S.noteMode = 'radial';
      render();
    }
    function noteTile(c) {
      const k = A.X(c) + ',' + A.Y(c);
      if (!(k in S.marks)) S.marks[k] = '';
      S.noteAt = k; S.noteMode = 'text';
      persist(); render();
      setTimeout(() => { const i = note && note.querySelector('input'); if (i) { i.focus(); i.select(); } }, 0);
    }
    function closeNote(save) {
      if (!S.noteAt) return;
      if (S.noteMode === 'radial') { S.noteAt = null; render(); return; }
      const i = note && note.querySelector('input');
      if (save && i) { const sg = markSign(S.marks[S.noteAt] || ''), txt = i.value.trim(); S.marks[S.noteAt] = ((sg ? sg[0] + (txt ? ' ' : '') : '') + txt).slice(0, 60); }
      S.noteAt = null; persist(); render();
    }
    function unmark(k) { delete S.marks[k]; if (S.noteAt === k) S.noteAt = null; persist(); render(); }
    // the ring's ✎: the text dialog for that tile (a mark is made if there's none yet); ◇: a plain mark
    function markText() { if (!S.noteAt) return; const [x, y] = S.noteAt.split(',').map(Number), c = at(x, y); if (c) noteTile(c); }
    function markPlain() { if (!S.noteAt) return; if (!(S.noteAt in S.marks)) S.marks[S.noteAt] = ''; S.noteAt = null; persist(); render(); }
    // ---- several rows at once: Shift+click a range, Ctrl/Cmd+click (or the number) to add or drop one
    function clearSel() { S.sel = []; S.anchor = null; }
    function selectStep(g, how) {
      const steps = plan().steps, R = rows(), ids = (r) => r.map((k) => steps[k].id);
      if (!R[g]) return;
      const id0 = steps[R[g][0]].id;
      if (how === 'range') {
        let a = S.sel.length ? R.findIndex((r) => ids(r).includes(S.anchor)) : -1;
        // v0.26.2: nothing picked yet: the range starts at the spine that's marked already — the one you look at (a click),
        // the open one, the step just made, or the marked steps of the unit selected on the map (the one nearest to this)
        if (a < 0 && shelfMode()) {   // (the shelf; the list starts at the step clicked, as before)
          const near = (list) => list.filter((x) => x >= 0 && R[x]).sort((p, q) => Math.abs(p - g) - Math.abs(q - g))[0];
          const cand = [S.dry && S.dry.lite && S.dry.k > 0 ? S.dry.k - 1 : -1, S.open != null ? rowOf(S.open) : -1, S.fresh != null ? rowOf(S.fresh) : -1];
          a = near(cand);
          if (a == null && S.unitRows && S.unitRows.size) a = near([...S.unitRows]);
          if (a == null) a = g;
          S.anchor = steps[R[a][0]].id;
        }
        if (a < 0) { a = g; S.anchor = id0; }
        const add = [];
        for (let k = Math.min(a, g); k <= Math.max(a, g); k++) add.push(...ids(R[k]));
        S.sel = Array.from(new Set(S.sel.concat(add)));
      } else {
        const mine = ids(R[g]);
        S.sel = S.sel.includes(id0) ? S.sel.filter((x) => !mine.includes(x)) : S.sel.concat(mine);
        S.anchor = id0;
      }
      S.open = null; S.pending = null;
      render();
    }
    // v0.24.13: every build (a row of its own) behind the other steps, in the order they were planned; skipped rows stay where they are.
    // A build never feeds a later step, so the order of the rest doesn't change. Undoable like any reorder.
    // v0.26: captures too (a capture, or a move + capture): nothing ever needs them, and you may change your mind about them;
    // a capture whose move empties a tile a later step needs (its ↳ tag) stays where it is
    function isTailRow(r) {
      if (r.every((st) => st.kind === 'build')) return true;
      if (!r.some((st) => st.kind === 'capture') || !r.every((st) => st.kind === 'capture' || st.kind === 'move')) return false;
      const ids = new Set(r.map((st) => st.id));
      return !plan().steps.some((st) => st.dep && ids.has(st.dep) && !ids.has(st.id));
    }
    const isBuildRow = isTailRow;
    function buildsOut() { const R = rowSteps().filter((r) => !r[0].skip); const k = R.findIndex(isTailRow); return k >= 0 && R.slice(k).some((r) => !isTailRow(r)); }
    function buildsLast() {
      if (S.phase !== 'plan' || S.ins || S.trial || !buildsOut()) return false;
      const R = rowSteps(), slots = [], live = R.filter((r) => !r[0].skip), sorted = live.filter((r) => !isTailRow(r)).concat(live.filter(isTailRow));
      let k = 0; for (const r of R) slots.push(r[0].skip ? r : sorted[k++]);
      const tail = live.filter(isTailRow), nb = tail.filter((r) => r[0].kind === 'build').length, nc = tail.length - nb;
      const word = (n, w0) => n + ' ' + w0 + (n === 1 ? '' : 's');
      reorder(slots.flat(), `Moved ${[nb ? word(nb, 'build') : '', nc ? word(nc, 'capture') : ''].filter(Boolean).join(' and ')} to the end`);
      return true;
    }
    const buildsBtn = () => (S.phase === 'plan' && buildsOut() ? `<button type="button" class="ta-pm-btn sq" data-act="buildslast" ${S.ins || S.trial ? 'disabled' : ''} title="Builds and captures to the end: they go behind the other steps (in their order), so you can still change your mind about them (undo with ↶)">${ICON.buildEnd}</button>` : '');
    function reorder(steps, label, focus) { edit(label || 'Changed the order', () => { plan().steps = steps; }, { focus, undoToast: true }); }
    const rowSteps = () => rows().map((r) => r.map((k) => plan().steps[k]));
    const rowOn = (r) => S.sel.includes(r[0].id);
    // the selected rows move together and keep their order among themselves
    function moveSel(where) {
      const R = rowSteps(), on = rowOn;
      if (!R.some(on)) return;
      const lab = rowLabel(R.filter(on).length, 'Moved'), f = R.find(on)[0].id;
      if (where === 'top') return reorder(R.filter(on).concat(R.filter((r) => !on(r))).flat(), lab, f);
      if (where === 'end') return reorder(R.filter((r) => !on(r)).concat(R.filter(on)).flat(), lab, f);
      if (where === 'up') { for (let i = 1; i < R.length; i++) if (on(R[i]) && !on(R[i - 1])) [R[i - 1], R[i]] = [R[i], R[i - 1]]; }
      else { for (let i = R.length - 2; i >= 0; i--) if (on(R[i]) && !on(R[i + 1])) [R[i + 1], R[i]] = [R[i], R[i + 1]]; }
      reorder(R.flat(), lab, f);
    }
    // drag: a selected row brings the whole selection along, dropped above (or below, when dragged down) the row it lands on
    function dropBlock(from, to) {
      const R = rowSteps();
      if (!R[from] || !R[to]) { render(); return; }
      const moving = rowOn(R[from]) ? R.map((r, k) => (rowOn(r) ? k : -1)).filter((k) => k >= 0) : [from];
      if (moving.includes(to)) { render(); return; }
      const block = moving.map((k) => R[k]), rest = R.filter((_, k) => !moving.includes(k));
      let pos = rest.indexOf(R[to]);
      if (to > from) pos += 1;
      rest.splice(pos, 0, ...block);
      reorder(rest.flat(), rowLabel(block.length, 'Moved'), block[0][0].id);
    }
    function removeSel() {
      const n = rowSteps().filter(rowOn).length, ids = S.sel.slice();
      clearSel();
      edit(rowLabel(n, 'Removed'), () => { plan().steps = plan().steps.filter((st) => !ids.includes(st.id)); }, { undoToast: true });
    }
    // ↕ Move (pick and place): the picked rows wait; click a gap in the list to put them there
    function startMove(ids) {
      if (S.ins || !ids.length) return;
      S.moving = ids; S.open = null; S.pending = null;
      render();
    }
    function pickRow(g) { const idx = rows()[g]; if (!idx) return; const st = plan().steps[idx[0]]; startMove(S.sel.includes(st.id) ? S.sel.slice() : idx.map((k) => plan().steps[k].id)); }
    function putAt(g) {
      if (!S.moving) return;
      const R = rowSteps(), mv = (r) => S.moving.includes(r[0].id);
      const block = R.filter(mv);
      if (!block.length) { S.moving = null; render(); return; }
      const rest = R.filter((r) => !mv(r)), pos = R.slice(0, g).filter((r) => !mv(r)).length;
      const out = rest.slice(0, pos).concat(block, rest.slice(pos)).flat();
      if (out.map((st) => st.id).join() === plan().steps.map((st) => st.id).join()) { S.moving = null; render(); return; }
      clearSel();
      reorder(out, rowLabel(block.length, 'Moved'), block[0][0].id);
    }
    // Retry from here: a new tab with the steps before the first selected row; it and every
    // step after it wait on that tab's redo, so the redo key replays them one by one
    function retryFrom(g0) {
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      const R = rows();
      if (g0 == null) g0 = R.findIndex((idx) => S.sel.includes(plan().steps[idx[0]].id));
      if (g0 < 0 || !R[g0]) return;
      branchAt(g0);
    }
    // a branch at row g (v0.20): the rows before it as they are, the old ones from it on wait on redo; it hangs under the
    // plan whose part of the shelf that row is in (a row where a branch starts: next to that branch, under its plan)
    function branchAt(g) {
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      const R = rows();
      if (!R[g]) return;
      const p = plan(), chain = chainOf(p);
      let owner = chain[0];
      for (const x of chain) if (splitOf(x) < g) owner = x;
      const cut = R[g][0], all = p.steps;
      S.plans.push({ name: nextName(), steps: all.slice(0, cut).map((st) => bare(st)), pre: p.pre ? p.pre.slice() : undefined, br: { of: owner.name, at: g }, redo: all.slice(cut).reverse().map((st) => bare(st)) });
      S.active = S.plans.length - 1;
      S.open = null; S.pending = null; S.riskOpen = null; S.moving = null; clearSel();
      A.select(null); rebuild(false); persist(); render();
      toast(`Branch ${planLabel(plan())}: steps before ${g + 1 + offset()} as in plan ${planLabel(owner)} · make another way, or Copy what still fits (${keyLabel('redo') || 'Redo'}: the old steps one by one)`);
    }
    // the parent's steps from the branch point on, at the end of this branch: those that can be done are live, the others wait
    // (red, striped) and come back by themselves once something on the branch makes them possible
    function copyRest() {
      const p = plan(), q = parentOf(p);
      if (!q) return;
      const have = new Set(p.steps.map((st) => st.id)), QR = groupsOf(q.steps), add = [];
      for (let r = splitOf(p); r < QR.length; r++) for (const k of QR[r]) if (!have.has(q.steps[k].id)) add.push(bare(q.steps[k]));
      if (!add.length) { toast('Nothing left to copy from plan ' + planLabel(q)); return; }
      const ids = add.map((st) => st.id), n = groupsOf(add).length;
      edit(`Copied what still fits from plan ${planLabel(q)} (${n} step${n === 1 ? '' : 's'})`, () => { plan().steps = plan().steps.concat(add); plan().redo = (plan().redo || []).filter((st) => !ids.includes(st.id)); }, { undoToast: true });
    }
    function ownShelf() {
      const p = plan();
      if (!p.br) return;
      const was = planLabel(p);
      delete p.br; treeMemo = null; persist(); render();
      toast(`Branch ${was} is its own shelf now: plan ${p.name}`);
    }
    function setPolicy(p) {
      if (p === 'roll' && S.policy === 'roll') S.rollSeed = (Math.random() * 1e9) | 0;   // Roll again
      else if (p === 'roll') S.rollSeed = (Math.random() * 1e9) | 0;
      S.policy = p; S.pending = null;
      if (S.phase === 'plan') rebuild(true);
      if (S.phase === 'play') simulateFollow();
      persist(); render();
    }
    function switchPlan(i) {
      if (i === S.active || !S.plans[i]) return;
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      S.active = i; S.moving = null; S.open = null; S.pending = null; clearSel();
      rebuild(false); persist(); render();
    }
    function dropPlan(i) {
      if (S.plans.length < 2) return;
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      const gone = S.plans[i];
      for (const q of S.plans) if (q !== gone && q.br && q.br.of === gone.name) { if (parentOf(gone)) q.br = { of: gone.br.of, at: q.br.at }; else delete q.br; }
      S.plans.splice(i, 1);
      if (S.active >= S.plans.length || S.active === i) S.active = 0; else if (S.active > i) S.active--;
      S.open = null; S.pending = null;
      rebuild(false); persist(); render();
    }
    // click on a result value in the step's panel
    function pickResult(i, side, v) {
      const st = plan().steps[i];
      if (!st || !st.r) return;
      const cur = side === 'own' ? st.r.chosenOwn : st.r.chosenFoe;
      if (v === cur) { S.pending = null; render(); return; }
      if (Math.max(...groupAt(i)) < plan().steps.length - 1) { S.pending = { i, side, v }; render(); return; }   // steps after it: ask
      edit('Changed a result', () => applyPick(st, side, v), { keep: true });
    }
    function applyPick(st, side, v) {
      const p = { own: st.r.plainOwn ? null : st.r.chosenOwn, foe: st.r.chosenFoe };
      p[side] = v;
      st.pick = p;
    }
    function resolvePending(how) {
      const pd = S.pending;
      S.pending = null;
      if (!pd || how === 'cancel') { render(); return; }
      if (how === 'change') {
        edit('Changed result of step ' + rowNo(pd.i), () => applyPick(plan().steps[pd.i], pd.side, pd.v), { keep: true });
        return;
      } else {
        // new plan: copy of this plan up to and including the step (its row), with the other result
        if (S.trial) { toast('Keep or discard the try-out first'); render(); return; }
        const steps = plan().steps.slice(0, Math.max(...groupAt(pd.i)) + 1).map((st) => Object.assign(bare(st), { r: st.r }));
        applyPick(steps[pd.i], pd.side, pd.v);
        newPlan(steps.map((st) => bare(st)));
        S.open = pd.i;
        rebuild(false);
      }
      persist(); render();
    }
    // Clear shelf (v0.24.5): asked once more first (a second click within a few seconds); the cleared steps are kept
    // for the rest of the turn (S.bin, saved with the plan: also after Play it, Edit plan, a reload) and come back with
    // "↺ Bring back" (into the empty shelf, or as a new shelf when it has steps again)
    let clearT = null;
    function clearPlan(sure) {
      const p = plan(), n = groupsOf(p.steps).length;
      if (!p.steps.length) return;
      if (!sure && !S.clearAsk) { S.clearAsk = true; render(); clearTimeout(clearT); clearT = setTimeout(() => { if (S.clearAsk) { S.clearAsk = false; render(); } }, 4000); return; }
      S.clearAsk = false; clearTimeout(clearT);
      clearSel();
      const bin = { from: planLabel(p), n, steps: p.steps.map((st) => bare(st)), redo: (p.redo || []).map((st) => bare(st)), gn: p.gn ? Object.assign({}, p.gn) : undefined };
      edit('Cleared plan ' + p.name + ' (' + n + ' step' + (n === 1 ? '' : 's') + ')', () => { S.bin = bin; p.steps = []; p.redo = []; }, { undoToast: true });
    }
    // the cleared steps are on a shelf again (↶ Undo change brought them back): nothing to bring back
    const binLive = () => { const b = S.bin; if (!b || !b.steps.length) return null; const ids = b.steps.map((st) => st.id);
      return S.plans.some((q) => { const have = new Set(q.steps.map((st) => st.id)); return ids.every((id) => have.has(id)); }) ? null : b; };
    function unclear() {
      const b = binLive();
      if (!b || S.phase !== 'plan') return;
      if (S.ins || S.trial) { toast(S.ins ? 'Finish or cancel the redo first' : 'Keep or discard the try-out first'); return; }
      const fresh = () => b.steps.map((st) => Object.assign(bare(st), { id: newId() }));
      if (!plan().steps.length) {
        edit('Brought back the cleared steps (' + b.n + ')', () => { plan().steps = fresh(); plan().redo = b.redo.map((st) => bare(st)); if (b.gn) plan().gn = Object.assign({}, b.gn); S.bin = null; }, { undoToast: true });
      } else {
        newPlan(fresh()); if (b.gn) plan().gn = Object.assign({}, b.gn); S.bin = null;
        S.open = null; S.pending = null; clearSel(); A.select(null); rebuild(false); persist(); render();
        toast('The cleared steps (' + b.n + ') are back as plan ' + plan().name);
      }
    }
    const binBtn = (cls) => (binLive() && S.phase === 'plan' ? `<button type="button" class="${cls || ''}" data-act="unclear" title="Bring back the steps cleared from plan ${esc(S.bin.from)} (${S.bin.n}): ${plan().steps.length ? 'as a new shelf' : 'into this shelf'}; kept until the turn is over">↺ Bring back (${S.bin.n})</button>` : '');

    // ---- saving (this turn only) ------------------------------------------------------
    const storeKey = () => STORE + (A.gameId() || 'x');
    // the tile marks have their own store per game: they stay over turns and reloads until removed,
    // the game is over, or the game wasn't opened for MARKS_DAYS days
    const marksKey = () => MARKS_STORE + (A.gameId() || 'x');
    function saveMarks() {
      try {
        if (!Object.keys(S.marks).length) localStorage.removeItem(marksKey());
        else localStorage.setItem(marksKey(), JSON.stringify({ v: 1, at: Date.now(), marks: S.marks }));
      } catch (e) { /* storage blocked */ }
    }
    function loadMarks() {
      try {
        const now = Date.now(), old = now - MARKS_DAYS * 864e5;
        for (let i = localStorage.length - 1; i >= 0; i--) {   // tidy up: marks of games not opened for a long time
          const k = localStorage.key(i);
          if (!k || !k.startsWith(MARKS_STORE) || k === marksKey()) continue;
          let o = null; try { o = JSON.parse(localStorage.getItem(k)); } catch (e) { o = null; }
          if (!o || !(o.at > old)) localStorage.removeItem(k);
        }
        const o = JSON.parse(localStorage.getItem(marksKey()) || 'null');
        if (o && o.marks && o.at > old) { S.marks = Object.assign({}, o.marks, S.marks); localStorage.setItem(marksKey(), JSON.stringify({ v: 1, at: now, marks: S.marks })); }
      } catch (e) { /* ignore */ }
    }
    function clearMarks() { S.marks = {}; S.noteAt = null; persist(); render(); }
    function persist() {
      saveMarks();
      if (S.phase === 'plan') scheduleCheck();
      try {
        const me = A.thisPlayer();
        if (me == null) return;
        const empty = S.phase === 'off' && S.plans.every((p) => !p.steps.length) && !S.follow && !Object.keys(S.marks).length && !S.bin;
        if (empty) { localStorage.removeItem(storeKey()); return; }
        localStorage.setItem(storeKey(), JSON.stringify({ v: 1, round: A.round(), me: A.playerIndex(me), phase: S.phase, policy: S.policy, active: S.active,
          plans: S.plans.map((p, k) => ({ name: p.name, steps: (S.ins && k === S.active ? S.ins.saved : p.steps).map((st) => bare(st)), redo: (p.redo || []).map((st) => bare(st)), pre: p.pre || undefined, gn: p.gn || undefined, go: p.go || undefined, br: p.br || undefined })), rollSeed: S.rollSeed,
          trial: S.trial || null, marks: S.marks,
          follow: S.follow ? { src: S.follow.src, steps: S.follow.steps.map((st) => bare(st, ['status', 'plan', 'real', 'expected', 'luck', 'rsp'])) } : null,
          locked: S.locked || null, edit: S.edit || null, bin: S.bin || null }));
      } catch (e) { /* storage blocked: the plan just isn't kept */ }
    }
    // after a reload: wait until the game knows whose turn it is (the server data may come in
    // seconds later); only a turn that's really over drops the saved plan
    const gameKnown = () => { try { return A.thisPlayer() != null && A.started() && A.activePlayer() != null && A.round() != null && !A.locked(); } catch (e) { return false; } };   // locked: replaying turns
    function restore(tries) {
      let o = null;
      try { o = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) { o = null; }
      if (!o || o.v !== 1) return;
      if (!gameKnown()) { if ((tries || 0) < 100) setTimeout(() => restore((tries || 0) + 1), 300); return; }   // not loaded yet: keep it, try again (up to 30 s)
      const me = A.thisPlayer();
      if (o.round !== A.round() || o.me !== A.playerIndex(me) || !myTurn()) {
        try { localStorage.removeItem(storeKey()); } catch (e) { /* ignore */ }
        return;
      }
      if (S.phase !== 'off' || S.plans.some((p) => p.steps.length)) return;   // already planning again meanwhile: don't overwrite
      // moves only queued (not sent yet) are gone after a reload: a ✓ move that isn't on the board is open again
      if (o.follow) reopenUndone(o.follow.steps);
      S.policy = POLICIES.some(([k]) => k === o.policy) ? o.policy : OPTS.startPolicy; S.rollSeed = o.rollSeed || 1;
      S.plans = (o.plans && o.plans.length ? o.plans : [{ name: 'A', steps: [] }]);
      S.active = Math.min(o.active || 0, S.plans.length - 1);
      S.follow = o.follow || null;
      S.locked = o.locked || null; S.edit = o.edit || null; S.trial = o.trial || null; S.round = o.round; S.bin = o.bin || null;
      if (o.marks) { S.marks = Object.assign({}, o.marks, S.marks); saveMarks(); }   // plans saved before 0.10.4 kept the marks here
      scanIcons();
      for (const p of S.plans) for (const st of p.steps) if (!st.id) st.id = newId();
      if (o.phase === 'plan') enter();
      else if (o.phase === 'play' && S.follow) { S.phase = 'play'; simulateFollow(); render(); }
      else render();
    }
    // ✓ steps the game only queued (moves, retreats, captures, heals, builds) that aren't on the board any more: open again.
    // After a reload (the queue is lost), and since v0.24.12 after the game's own Undo (it reloads the board without the last
    // queued action): the checklist ticked the move, the unit is back, so Edit plan / the dry run started from a wrong board
    // and the same move made again wasn't ticked. From the end: a move whose unit moved on by a later done step stays done.
    function reopenUndone(steps) {
      const me = A.thisPlayer(), left = new Set();
      let n = 0;
      for (let i = steps.length - 1; i >= 0; i--) {
        const st = steps[i];
        if (st.status === 'todo' || st.status === 'skipped') continue;
        const k1 = st.x1 + ',' + st.y1;
        if (!(QUEUED[st.kind] || st.kind === 'heal' || st.kind === 'build') || st.status !== 'ok') { left.add(k1); continue; }
        const c1 = at(st.x1, st.y1), c2 = st.x2 != null ? at(st.x2, st.y2) : null;
        let back = false;
        if (st.kind === 'build') back = !!c1 && !A.has(c1);   // the built unit isn't there
        else if (st.kind === 'heal') back = !!c1 && A.has(c1) && A.ud(c1).player === me && A.canHeal(c1);
        else {
          const still = c1 && A.has(c1) && A.ud(c1).player === me && titleOk(st, c1);
          const there = st.kind === 'capture' ? false : c2 && A.has(c2) && A.ud(c2).player === me && (!st.aTitle || titleOf(c2) === st.aTitle);
          const movedOn = st.kind !== 'capture' && left.has(st.x2 + ',' + st.y2);
          back = st.kind === 'capture' ? !!still && A.canCapture(c1) : !!still && !there && !movedOn;
        }
        if (back) { st.status = 'todo'; delete st.real; n++; } else left.add(k1);
      }
      return n;
    }
    // the game reloaded its board (its Undo does that): the checklist follows
    function recheckFollow() {
      if (S.phase !== 'play' || !S.follow || S.auto || replaying()) return;
      if (reopenUndone(S.follow.steps)) { simulateFollow(); persist(); render(); }
    }
    // the turn is over (or the game changed hands): drop everything
    function checkTurn() {
      try { if (A.finished() && Object.keys(S.marks).length) { S.marks = {}; S.noteAt = null; saveMarks(); } } catch (e) { /* ignore */ }
      if (replaying()) return;   // the game is replaying turns: whose turn it is and the round are those of the replay
      // plans belong to one turn: dropped when it's over, also when the list was hidden (plans kept in memory)
      const has = S.phase !== 'off' || S.follow || S.plans.some((q) => q.steps.length || (q.redo || []).length) || S.plans.length > 1;
      let stale = false;
      try { stale = S.round != null && A.round() != null && A.round() !== S.round; } catch (e) { stale = false; }
      if (!has || (myTurn() && !stale)) return;
      wipe(false);
    }
    // everything of this turn gone: plans, checklist, editing, try-out, undo history (the marks stay: their own store)
    function wipe(putBackBoard) {
      if (S.auto) S.auto.stop = true;
      dryDrop();
      if (putBackBoard && snapshot) putBack(snapshot);
      snapshot = null; applied = []; CK.gen++; CK.res = null; CK.sug = null;
      S.phase = 'off'; S.follow = null; S.edit = null; S.locked = null; S.open = null; S.pending = null; S.riskOpen = null; S.moving = null;
      S.plans = [{ name: 'A', steps: [] }]; S.active = 0; S.ins = null; S.trial = null; S.noteAt = null; S.round = null; S.resetAsk = false; S.bin = null; S.clearAsk = false; clearSel();
      S.policy = OPTS.startPolicy; if (S.policy === 'roll') S.rollSeed = (Math.random() * 1e9) | 0;   // a new turn starts with the chosen default outcome
      try { localStorage.removeItem(storeKey()); } catch (e) { /* ignore */ }
      if (putBackBoard) { try { A.clearCaches(); A.select(null); A.redraw(); } catch (e) { /* ignore */ } }
      render();
    }
    // Reset (settings): a hard reset, asked once more first
    function hardReset() {
      if (!S.resetAsk) { S.resetAsk = true; renderBar(); return; }
      wipe(true);
      toast('Reset: every plan, the checklist and the undo history of this turn are gone (marks stay)');
    }
    // while editing a played plan: stop the checklist; the tabs keep only their steps not done yet, as normal plans
    function endChecklist() {
      if (S.phase !== 'plan' || !S.edit) return;
      if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); return; }
      for (const q of S.plans) { delete q.pre; q.hist = []; q.fut = []; }
      S.edit = null; S.locked = null; S.follow = null; S.open = null; S.pending = null; clearSel();
      rebuild(false); persist(); render();
      toast('Checklist ended: the done steps are gone from the list, the rest are normal plans');
    }

    // ===========================================================================
    // UI
    // ===========================================================================
    let dock = null, bar = null, side = null, pin = null, overlay = null, toastEl = null, note = null, treeEl = null;
    let dockKey = null;
    function placeDock() {
      if (!dock) return;
      if (shelfMode()) return placeShelf();
      if (dock.style.width) dock.style.width = '';
      const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1;
      const ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
      const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : document.documentElement.clientHeight;
      const m = 10, W = dock.offsetWidth || 320, k = uiK(), P = S.dockPos;
      // moved by its grip: that side of the screen, that far from it and from the top; else the top-right corner
      const atL = !!P && P.side === 'l', dxs = Math.min(P ? P.dx : m, Math.max(0, vw * s - W * k)), dys = Math.min(P ? P.dy : m, Math.max(0, vh * s - 120));
      const x = atL ? ox + dxs / s : ox + vw - (W * k + dxs) / s;
      // other floating windows in the same column (the Mini-map, its tab, anything marked data-ta-avoid):
      // one in the lower half → the panel ends above it; in the upper half → it starts below it
      let top = oy + dys / s, bottom = oy + vh - m / s;
      const right = x + W * k / s, mid = oy + vh / 2, gap = 8 / s;
      for (const o of avoidList()) {
        const r = avoidRect(o);
        if (!r || r.right <= x - gap || r.left >= right + gap || r.bottom <= oy || r.top >= oy + vh) continue;
        if ((r.top + r.bottom) / 2 > mid) bottom = Math.min(bottom, r.top - gap);
        else top = Math.max(top, r.bottom + gap);
      }
      const y = top;
      const key = [x.toFixed(1), y.toFixed(1), bottom.toFixed(1), s.toFixed(4), vh.toFixed(1), bar ? bar.offsetHeight : 0, k, atL].join('|');
      if (key === dockKey || dockDrag) return;
      dockKey = key;
      dock.classList.toggle('at-l', atL);
      dock.style.transform = `translate(${x}px, ${y}px) scale(${k / s})`;
      if (side && bar) side.style.maxHeight = Math.max(160, (bottom - top) * s / k - bar.offsetHeight - 6) + 'px';
    }
    // move the panel: drag the bar by its grip ⠿ (or the PLAN MODE / plan tag); on release it keeps to the nearer side of
    // the screen at that height. Double-click the grip: back to the top-right corner.
    let dockDrag = null;
    function startDockDrag(e) {
      if (e.button !== 0 || !e.target.closest('.ta-pm-grip2, .ta-pm-tag, .ta-pm-note, .ta-pm-mk')) return;
      e.preventDefault();
      const r0 = dock.getBoundingClientRect(), m0 = /translate\(([-\d.]+)px, ([-\d.]+)px\) (scale\([^)]*\))/.exec(dock.style.transform);
      if (!m0) return;
      dockDrag = { x0: +m0[1], y0: +m0[2], sc: m0[3], cx: e.clientX, cy: e.clientY, w: r0.width, h: r0.height, moved: false };
      dock.classList.add('dragging');
      const move = (ev) => {
        const d = dockDrag;
        if (!d) return;
        if (!d.moved && Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) < 4) return;
        d.moved = true;
        dock.style.transform = `translate(${dock.classList.contains('shelf') ? d.x0 : d.x0 + ev.clientX - d.cx}px, ${d.y0 + ev.clientY - d.cy}px) ${d.sc}`;
      };
      const up = () => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
        const d = dockDrag; dockDrag = null; dock.classList.remove('dragging');
        if (!d || !d.moved) return;
        const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
        const vw = vv ? vv.width : document.documentElement.clientWidth;
        const r = dock.getBoundingClientRect(), atL = (r.left + r.right) / 2 < ox + vw / 2;
        if (dock.classList.contains('shelf')) { const vh0 = vv ? vv.height : document.documentElement.clientHeight, dy0 = Math.round((oy + vh0 - r.bottom) * s - 10); S.shelfDy = dy0 < 24 ? 0 : dy0; saveUi(); dockKey = null; placeDock(); return; }
        let dx = Math.round((atL ? r.left - ox : ox + vw - r.right) * s), dy = Math.round((r.top - oy) * s);
        if (dx < 24) dx = 10;
        if (dy < 24) dy = 10;
        S.dockPos = !atL && dx === 10 && dy === 10 ? null : { side: atL ? 'l' : 'r', dx: Math.max(0, dx), dy: Math.max(0, dy) };
        saveUi(); dockKey = null; placeDock();
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
    }
    function resetDock() { const sh = dock && dock.classList.contains('shelf'); if (sh) S.shelfDy = 0; else S.dockPos = null; saveUi(); dockKey = null; placeDock(); toast(sh ? 'The shelf is back at the bottom' : 'The panel is back in the top-right corner'); }
    // windows of other scripts the panel makes room for (Mini-map: #ta-mm and its tab #ta-mm-tab), and the game's own
    // buttons in the beta HUD (End Turn top right; zoom, undo, next unit bottom right)
    const GAME_BTNS = ['game-button', 'game-zoom', 'game-undo', 'game-switch'];
    // (beta only: there the HUD is fixed over the map; on the classic page these ids are in the scrolling page)
    const AVOID = '#ta-mm, #ta-mm-tab, [data-ta-avoid]' + (A.name === 'beta' ? ', ' + GAME_BTNS.map((i) => '#' + i).join(', ') : '');
    // v0.25.2: the other scripts' windows looked up at most twice a second (a query over the whole page every frame cost
    // 1–2 ms with a long shelf); their places are still read every frame
    let avoidAt = -1e9, avoidMemo = [], avoidN = -1;
    function avoidList() {
      const now = performance.now(), n = document.body ? document.body.childElementCount : 0;   // a window added to the page: at once
      if (now - avoidAt > 500 || n !== avoidN || avoidMemo.some((o) => !o.isConnected)) { avoidAt = now; avoidN = n; avoidMemo = [...document.querySelectorAll(AVOID)]; }
      return avoidMemo;
    }
    // the area to keep free: a window's own box; for the game's button holders (wide layout columns) only what's in them
    function avoidRect(o) {
      if (!GAME_BTNS.includes(o.id)) { const r = o.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; }
      if (o.closest('#ta-pm-dock')) return null;
      let L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
      for (const c of o.querySelectorAll('button, a, input, select, img, .btn')) {
        const r = c.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        L = Math.min(L, r.left); T = Math.min(T, r.top); R = Math.max(R, r.right); B = Math.max(B, r.bottom);
      }
      if (!(R > L)) return null;
      const vh0 = document.documentElement.clientHeight;
      return B - T > vh0 * 0.4 ? null : { left: L, top: T, right: R, bottom: B };   // a tall block isn't a button row
    }
    function saveUi() { try { localStorage.setItem(UI_STORE, JSON.stringify({ collapsed: !!S.collapsed, scale: S.uiScale, dock: S.dockPos || undefined, sdy: S.shelfDy || undefined, dpos: S.dryPos || undefined, dspd: S.drySpeed !== 1 ? S.drySpeed : undefined })); } catch (e) { /* ignore */ } }
    const uiK = () => S.uiScale || 1;
    function setScale(dir) {
      const i = SCALES.indexOf(uiK()), j = Math.max(0, Math.min(SCALES.length - 1, (i < 0 ? 2 : i) + dir));
      S.uiScale = SCALES[j]; saveUi(); dockKey = null; render();
    }
    function build() {
      if (bar || !document.body) return;
      const st = document.createElement('style');
      st.textContent = `
        .ta-pm, .ta-pm * { box-sizing: border-box; }
        .ta-pm { font: 13px/1.35 'Open Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; }
        .ta-pm button { font: inherit; cursor: pointer; }
        #ta-pm-dock { position: fixed; left: 0; top: 0; width: 320px; z-index: 10003; transform-origin: 0 0; display: flex; flex-direction: column; gap: 6px; }
        #ta-pm-dock.off { width: auto; }
        #ta-pm-bar .ta-pm-grip2 { color: #868e96; cursor: grab; font-size: 15px; line-height: 1; padding: 4px 1px; margin: 0 -2px 0 -3px; user-select: none; touch-action: none; }
        #ta-pm-bar .ta-pm-grip2:hover { color: #f1f3f5; }
        #ta-pm-bar .ta-pm-tag, #ta-pm-bar .ta-pm-note { cursor: grab; }
        #ta-pm-dock.dragging, #ta-pm-dock.dragging * { cursor: grabbing !important; user-select: none; }
        #ta-pm-dock.dragging #ta-pm-bar { box-shadow: 0 10px 30px rgba(0,0,0,.45); }
        #ta-pm-dock.at-l #ta-pm-bar { align-self: flex-start; }
        #ta-pm-dock.at-l:not(.off) #ta-pm-bar { align-self: stretch; }
        #ta-pm-dock.at-l #ta-pm-bar .ta-pm-keys { right: auto; left: 0; }
        #ta-pm-dock.at-l #ta-pm-toast { right: auto; left: calc(100% + 8px); }
        #ta-pm-dock.at-l #ta-pm-react.rs-dock { right: auto; left: calc(100% + 12px); }
        #ta-pm-bar { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 6px; align-self: flex-end;
          background: #212529; color: #f1f3f5; border-radius: 10px; padding: 7px 8px; box-shadow: 0 4px 16px rgba(0,0,0,.3); }
        #ta-pm-dock:not(.off) #ta-pm-bar { align-self: stretch; }
        #ta-pm-bar .ta-pm-r { display: flex; align-items: center; gap: 5px; }
        #ta-pm-bar .ta-pm-grow { flex: 1; }
        #ta-pm-bar .ta-pm-btn.sq { width: 30px; padding: 0; justify-content: center; }
        #ta-pm-bar kbd, #ta-pm-side kbd { font: 700 10px/1 ui-monospace, Menlo, Consolas, monospace; color: #adb5bd; border: 1px solid #495057; border-radius: 3px; padding: 1px 3px; background: transparent; }
        #ta-pm-side .ta-pm-play { width: 100%; border: 0; background: ${YELLOW}; color: #1d2126; font-weight: 800; border-radius: 7px; padding: 9px; font-size: 13px;
          display: flex; align-items: center; justify-content: center; gap: 6px; }
        #ta-pm-side .ta-pm-play:disabled { opacity: .45; cursor: default; }
        #ta-pm-side .ta-pm-play kbd { color: #5c4a10; border-color: #8a6d1a; }
        #ta-pm-side .ta-pm-act + .ta-pm-act, #ta-pm-side .ta-pm-play + .ta-pm-act { margin-top: 0; }
        #ta-pm-bar .ta-pm-tag { display: flex; align-items: center; gap: 7px; background: ${YELLOW}; color: #1d2126; font-weight: 800; letter-spacing: .04em;
          padding: 5px 10px 5px 8px; border-radius: 6px; font-size: 12px; white-space: nowrap; }
        #ta-pm-bar .ta-pm-note { color: #c9ced4; font-size: 11px; line-height: 1.25; white-space: nowrap; }
        #ta-pm-bar .ta-pm-note b { color: ${YELLOW}; font-weight: 600; }
        #ta-pm-bar .ta-pm-seg { display: flex; background: #343a40; border-radius: 6px; padding: 2px; gap: 2px; }
        #ta-pm-bar .ta-pm-seg { flex: 1; }
        #ta-pm-bar .ta-pm-seg button { flex: 1; border: 0; border-radius: 4px; padding: 5px 4px; font-weight: 700; font-size: 11px; background: transparent; color: #dee2e6; }
        #ta-pm-bar .ta-pm-seg button.on { background: ${YELLOW}; color: #1d2126; }
        #ta-pm-bar .ta-pm-seg button { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 2px 4px; }
        #ta-pm-bar .ta-pm-segf { height: 22px; display: flex; align-items: center; justify-content: center; }
        #ta-pm-bar .ta-pm-btn { height: 30px; padding: 0 10px; border-radius: 6px; border: 1px solid #6c757d; background: transparent; color: #f1f3f5;
          font-size: 12px; display: flex; align-items: center; gap: 5px; white-space: nowrap; }
        #ta-pm-bar .ta-pm-btn.main { border: 0; background: ${YELLOW}; color: #1d2126; font-weight: 700; }
        #ta-pm-bar .ta-pm-btn:disabled { opacity: .45; cursor: default; }
        #ta-pm-bar .ta-pm-key { white-space: nowrap; font-size: 11px; color: #adb5bd; border: 1px solid #495057; border-radius: 4px; padding: 1px 6px; background: transparent; }
        #ta-pm-bar .ta-pm-key.wait { color: #1d2126; background: ${YELLOW}; border-color: ${YELLOW}; }
        #ta-pm-bar .ta-pm-keys { position: absolute; top: calc(100% + 6px); right: 0; background: #212529; border-radius: 8px; padding: 8px 10px; box-shadow: 0 4px 16px rgba(0,0,0,.3);
          display: flex; flex-direction: column; gap: 5px; min-width: 250px; max-height: 78vh; overflow-y: auto; }
        #ta-pm-bar .ta-pm-krow { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 12px; }
        #ta-pm-bar .ta-pm-khint { font-size: 11px; color: #adb5bd; }
        #ta-pm-bar .ta-pm-sep { width: 1px; height: 24px; background: #495057; }
        #ta-pm-side { position: relative; width: 100%; max-height: 70vh; display: flex; flex-direction: column;
          background: #fff; color: #1d2126; border-radius: 10px; border: 1px solid #d5d9de; box-shadow: 0 6px 20px rgba(0,0,0,.18); overflow: hidden; }
        #ta-pm-side .ta-pm-tabs { display: flex; align-items: flex-end; gap: 3px; padding: 8px 10px 0; background: #f1f3f5; border-bottom: 1px solid #dee2e6; }
        #ta-pm-side .ta-pm-tab { border: 1px solid transparent; border-bottom: 0; margin-bottom: -1px; border-radius: 7px 7px 0 0; padding: 6px 12px; font-weight: 700;
          background: transparent; color: #6c757d; display: flex; align-items: center; gap: 6px; }
        #ta-pm-side .ta-pm-tab.on { background: #fff; border-color: #dee2e6; color: #1d2126; }
        #ta-pm-side .ta-pm-tab i { font-style: normal; color: #adb5bd; padding: 0 2px; }
        #ta-pm-side .ta-pm-tab i:hover { color: #c92a2a; }
        #ta-pm-side .ta-pm-head { padding: 10px 14px 8px; border-bottom: 1px solid #e9ecef; }
        #ta-pm-side .ta-pm-title { font-weight: 700; font-size: 15px; }
        #ta-pm-side .ta-pm-sub { font-size: 11px; color: #495057; margin-top: 2px; }
        #ta-pm-side .ta-pm-list { padding: 8px; display: flex; flex-direction: column; gap: 5px; overflow-y: auto; }
        #ta-pm-side .ta-pm-step { border: 1px solid #e9ecef; border-radius: 8px; padding: 6px 8px; display: flex; align-items: flex-start; gap: 7px; background: #fff; cursor: pointer; }
        #ta-pm-side .ta-pm-step.open { border: 2px solid ${YELLOW}; background: #fffbea; padding: 5px 7px; }
        #ta-pm-side .ta-pm-step.fresh { animation: ta-pm-fresh 1.2s ease-out 1; }
        @keyframes ta-pm-fresh { from { background: #ffe9a8; } to { background: #fff; } }
        #ta-pm-side .ta-pm-step.spare { border-color: #dee2e6; background: #f8f9fa; }
        #ta-pm-side .ta-pm-why.spare { color: #6c757d; }
        #ta-pm-side .ta-pm-step.locked { opacity: .7; cursor: default; }
        #ta-pm-side .ta-pm-chk { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin-top: 3px; }
        #ta-pm-side .ta-pm-risk { border: 1px solid #dee2e6; background: #f8f9fa; color: #495057; border-radius: 999px; padding: 0 7px; font-size: 10px; font-weight: 700;
          display: inline-flex; align-items: center; gap: 3px; line-height: 16px; }
        #ta-pm-side .ta-pm-risk.flag { border-color: #f08c00; background: #fff4e6; color: #a34f00; }
        #ta-pm-side .ta-pm-spare { font-size: 10px; color: #6c757d; }
        #ta-pm-side .ta-pm-riskd { margin-top: 4px; font-size: 11px; color: #7a3e00; background: #fff4e6; border: 1px solid #ffd8a8; border-radius: 6px; padding: 5px 7px; white-space: normal; cursor: default; }
        #ta-pm-side .ta-pm-riskd button { display: block; margin-top: 5px; border: 0; background: #212529; color: #fff; border-radius: 5px; padding: 4px 8px; font-size: 11px; font-weight: 700; }
        #ta-pm-side .ta-pm-sug { background: #e7f5ff; border: 1px solid #a5d8ff; border-radius: 8px; padding: 7px 9px; color: #1c3d5a; font-size: 11px; line-height: 1.45; }
        #ta-pm-side .ta-pm-sug .ta-pm-act { margin-top: 6px; }
        #ta-pm-side .ta-pm-order { font-family: ui-monospace, Menlo, Consolas, monospace; }
        #ta-pm-side .ta-pm-dim { color: #adb5bd; }
        #ta-pm-side .ta-pm-step.bad { border-color: #ffc9c9; background: #fff5f5; }
        #ta-pm-side .ta-pm-step.drop { box-shadow: 0 -3px 0 ${YELLOW}; }
        #ta-pm-side .ta-pm-step.dropb { box-shadow: 0 3px 0 ${YELLOW}; }
        #ta-pm-side .ta-pm-step { user-select: none; -webkit-user-select: none; }
        #ta-pm-side .ta-pm-step.sel { background: #e7f5ff; border-color: #74c0fc; }
        #ta-pm-side .ta-pm-step.sel .ta-pm-n { background: #1971c2; }
        #ta-pm-side .ta-pm-step:not(.locked) .ta-pm-n { cursor: pointer; }
        #ta-pm-side .ta-pm-selbar { display: flex; align-items: center; gap: 4px; background: #e7f5ff; border: 1px solid #a5d8ff; border-radius: 8px; padding: 4px 6px; margin: 0 0 6px; font-size: 11px; color: #1c3d5a; }
        #ta-pm-side .ta-pm-selbar { flex-wrap: wrap; }
        #ta-pm-side .ta-pm-selbar b { margin-right: auto; }
        #ta-pm-side .ta-pm-slot { height: 14px; margin: -3px 0; border-radius: 6px; display: flex; align-items: center; cursor: pointer; position: relative; flex: none; }
        #ta-pm-side .ta-pm-slot::before { content: ''; position: absolute; left: 4px; right: 4px; top: 6px; border-top: 2px dashed #74c0fc; }
        #ta-pm-side .ta-pm-slot span { position: relative; margin: 0 auto; background: #fff; color: #1971c2; font-size: 10px; font-weight: 700; padding: 0 6px; border-radius: 6px; opacity: 0; }
        #ta-pm-side .ta-pm-slot:hover { height: 22px; margin: 0; background: #e7f5ff; }
        #ta-pm-side .ta-pm-slot:hover::before { top: 10px; border-top: 2px solid #1971c2; }
        #ta-pm-side .ta-pm-slot:hover span { opacity: 1; background: #e7f5ff; }
        #ta-pm-side .ta-pm-step.moving { outline: 2px dashed #1971c2; outline-offset: -2px; background: #e7f5ff; opacity: .75; }
        #ta-pm-side .ta-pm-banner.move { background: #e7f5ff; color: #1c3d5a; border: 1px solid #a5d8ff; }
        #ta-pm-side .ta-pm-hist { margin-left: auto; display: flex; gap: 3px; align-self: center; padding-right: 2px; }
        #ta-pm-side .ta-pm-hist button { border: 1px solid #dee2e6; background: #fff; border-radius: 5px; font-size: 11px; line-height: 1; padding: 3px 6px; cursor: pointer; color: #343a40; white-space: nowrap; }
        #ta-pm-side .ta-pm-hist button:disabled { opacity: .35; cursor: default; }
        #ta-pm-toast button { margin-left: 8px; border: 1px solid #fff; background: transparent; color: #fff; border-radius: 5px; padding: 2px 8px; font-size: 11px; font-weight: 700; cursor: pointer; }
        #ta-pm-side .ta-pm-selbar button { border: 1px solid #a5d8ff; background: #fff; border-radius: 5px; font-size: 12px; line-height: 1; padding: 3px 6px; cursor: pointer; color: #1c3d5a; }
        #ta-pm-side .ta-pm-selbar button.red { color: #c92a2a; border-color: #ffc9c9; font-size: 11px; }
        #ta-pm-side .ta-pm-grip { color: #adb5bd; cursor: grab; padding-top: 1px; user-select: none; }
        #ta-pm-side .ta-pm-grip:hover { color: #1971c2; background: #e7f5ff; border-radius: 4px; }
        #ta-pm-side .ta-pm-step.moving .ta-pm-grip { color: #1971c2; }
        #ta-pm-side .ta-pm-step { align-items: center; position: relative; }
        #ta-pm-side .ta-pm-wl { display: flex; align-items: center; gap: 6px; }
        #ta-pm-side .ta-pm-wl .ta-pm-what { flex: 1; min-width: 0; }
        #ta-pm-side .ta-pm-icons { display: inline-flex; align-items: center; gap: 1px; flex: none; }
        #ta-pm-side .ta-pm-ico, #ta-pm-pin .ta-pm-ico { width: 24px; height: 26px; object-fit: contain; image-rendering: pixelated; flex: none; }
        #ta-pm-side .ta-pm-ico.none, #ta-pm-pin .ta-pm-ico.none { width: 24px; height: 24px; border-radius: 50%; background: #e9ecef; color: #495057; font: 700 10px/24px system-ui, sans-serif; text-align: center; display: inline-block; }
        #ta-pm-side .ta-pm-gl { font-size: 12px; color: #495057; padding: 0; }
        #ta-pm-side .ta-pm-tools { position: absolute; right: 4px; top: 4px; display: flex; gap: 2px; padding: 2px; border-radius: 6px; background: rgba(255,255,255,.95);
          box-shadow: 0 1px 4px rgba(0,0,0,.18); opacity: 0; pointer-events: none; transition: opacity .12s; }
        #ta-pm-side .ta-pm-step:hover .ta-pm-tools { opacity: 1; pointer-events: auto; }
        @media (hover: none) { #ta-pm-side .ta-pm-tools { opacity: 1; pointer-events: auto; position: static; box-shadow: none; background: transparent; } }
        #ta-pm-side .ta-pm-tools button { border: 0; background: transparent; color: #495057; width: 22px; height: 20px; padding: 0; border-radius: 4px; display: flex; align-items: center; justify-content: center; font-size: 14px; line-height: 1; }
        #ta-pm-side .ta-pm-tools button:hover { background: #e9ecef; color: #1d2126; }
        #ta-pm-side .ta-pm-step.skip { background: #f8f9fa; border-style: dashed; }
        #ta-pm-side .ta-pm-step.skip .ta-pm-icons, #ta-pm-side .ta-pm-step.skip .ta-pm-body { opacity: .45; }
        #ta-pm-side .ta-pm-step.skip .ta-pm-what { text-decoration: line-through; }
        #ta-pm-side .ta-pm-step.wait { opacity: .45; }
        #ta-pm-side .ta-pm-step.try { border-color: #74c0fc; border-style: dashed; }
        #ta-pm-side .ta-pm-gap { border: 2px dashed ${YELLOW}; border-radius: 8px; padding: 8px; text-align: center; font-size: 12px; color: #8a6100; background: #fffbea; }
        #ta-pm-side .ta-pm-banner { margin: 0 8px 0; border-radius: 8px; padding: 7px 9px; font-size: 11px; line-height: 1.4; display: flex; align-items: center; gap: 6px; }
        #ta-pm-side .ta-pm-banner span { flex: 1; }
        #ta-pm-side .ta-pm-banner button { border: 1px solid currentColor; background: #fff; color: inherit; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 700; }
        #ta-pm-side .ta-pm-banner button.dark { background: #212529; color: #fff; border-color: #212529; }
        #ta-pm-side .ta-pm-banner.ins { background: #fff3cd; color: #6b4b00; border: 1px solid ${YELLOW}; margin-top: 8px; }
        #ta-pm-side .ta-pm-banner.trial { background: #e7f5ff; color: #1c3d5a; border: 1px solid #74c0fc; margin-top: 8px; }
        #ta-pm-bar .ta-pm-tag.trial { background: #74c0fc; }
        #ta-pm-side .ta-pm-dead { display: flex; flex-wrap: wrap; gap: 2px 4px; margin: -2px 0 2px; }
        #ta-pm-side .ta-pm-du { position: relative; display: inline-flex; }
        #ta-pm-side .ta-pm-du .ta-pm-ico { width: 22px; height: 24px; }
        #ta-pm-side .ta-pm-du i { position: absolute; right: -3px; bottom: -2px; font: 700 9px/1 system-ui, sans-serif; font-style: normal; background: #111; color: #fff; border-radius: 3px; padding: 1px 3px; }
        #ta-pm-pin, #ta-pm-note { transform-origin: 0 0; }
        #ta-pm-bar .ta-pm-size { display: flex; align-items: center; gap: 4px; }
        #ta-pm-bar .ta-pm-size b { min-width: 3.2em; text-align: center; font-weight: 600; }
        #ta-pm-note { position: fixed; z-index: 10050; background: #212529; color: #f1f3f5; border-radius: 8px; padding: 6px; box-shadow: 0 4px 14px rgba(0,0,0,.35); display: none; gap: 4px; align-items: center; }
        #ta-pm-note input { width: 170px; border: 1px solid #495057; background: #343a40; color: #fff; border-radius: 5px; padding: 4px 6px; font: 12px system-ui, sans-serif; }
        #ta-pm-note button { border: 0; border-radius: 5px; padding: 4px 7px; font: 700 11px system-ui, sans-serif; background: #495057; color: #fff; }
        #ta-pm-note button.ok { background: #f5c84c; color: #1d2126; }
        #ta-pm-bar .ta-pm-krow label { display: flex; gap: 7px; align-items: center; cursor: pointer; }
        #ta-pm-bar .ta-pm-ksec { font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: #868e96; margin-top: 3px; }
        #ta-pm-side .ta-pm-step .ta-pm-mark { margin-top: 0; }
        #ta-pm-side .ta-pm-n { background: #111; color: #fff; font-weight: 800; font-size: 11px; padding: 1px 6px; border-radius: 4px; flex: none; margin-top: 1px; }
        #ta-pm-side .ta-pm-body { flex: 1; min-width: 0; }
        #ta-pm-side .ta-pm-what { font-weight: 700; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #ta-pm-side .ta-pm-res { font-size: 11px; color: #495057; display: flex; flex-wrap: wrap; gap: 0 8px; }
        #ta-pm-side .ta-pm-res b { font-weight: 700; }
        #ta-pm-side .ta-pm-why { font-size: 11px; color: #c92a2a; }
        #ta-pm-side .ta-pm-chip { font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: #f1f3f5; color: #495057; border: 1px solid #e9ecef; flex: none; }
        #ta-pm-side .ta-pm-chip.luck.up { background: #ebfbee; color: #2b8a3e; border-color: #b2f2bb; }
        #ta-pm-side .ta-pm-chip.luck.down { background: #fff4e6; color: #a34f00; border-color: #ffd8a8; }
        #ta-pm-side .ta-pm-lk { margin-top: 4px; }
        .ta-pm-rx { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; padding: 1px 7px 1px 2px; border-radius: 999px; border: 1px solid #dee2e6; background: #f1f3f5; color: #343a40; white-space: nowrap; }
        .ta-pm-sumc .ta-pm-rx { padding: 1px 8px 1px 2px; }
        .ta-pm-rx b { font-weight: 800; }
        .ta-pm-rx.t-best { background: #e6fcf5; border-color: #96f2d7; color: #08694c; }
        .ta-pm-rx.t-cautious { background: #fff9db; border-color: #ffe066; color: #7a5600; }
        .ta-pm-rx.t-worst { background: #ffe8cc; border-color: #ffc078; color: #8f3800; }
        .ta-pm-hp { display: inline-block; background: rgba(20,20,20,.9); color: #fff; font: 800 11px/1.3 ui-monospace, Menlo, Consolas, monospace; padding: 0 4px; border-radius: 2px; min-width: 1.6em; text-align: center; }
        .ta-pm-face { position: relative; display: inline-block; flex: none; }
        .ta-pm-face img { display: block; width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
        .ta-pm-face svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
        /* the pop-up for Best / Worst: banner at the top, next to the panel, or a tiny float over the unit; never takes clicks */
        #ta-pm-react { position: fixed; left: 0; top: 0; z-index: 10005; pointer-events: none; display: none; transform-origin: 0 0; }
        #ta-pm-react.rs-dock { position: absolute; left: auto; right: calc(100% + 12px); top: 52px; transform: none; }
        #ta-pm-react .ta-pm-ri { position: relative; }
        #ta-pm-react .ta-pm-bub { position: relative; display: flex; align-items: center; gap: 8px; border: 3px solid #1d2126; padding: 5px 12px 5px 6px;
          box-shadow: 0 4px 0 rgba(0,0,0,.25); color: #1d2126; white-space: nowrap; background: #fff; }
        #ta-pm-react .ta-pm-say { display: flex; flex-direction: column; line-height: 1.15; }
        #ta-pm-react .ta-pm-say b { font: 800 15px/1.15 'Open Sans', system-ui, sans-serif; letter-spacing: .01em; }
        #ta-pm-react .ta-pm-say i { font: 600 10px/1.2 'Open Sans', system-ui, sans-serif; font-style: normal; color: #495057; }
        #ta-pm-react.t-best .ta-pm-bub { background: #e6fcf5; box-shadow: 0 4px 0 rgba(0,0,0,.25), inset 0 -3px 0 #63e6be; }
        #ta-pm-react.t-worst .ta-pm-bub { background: #ffe8cc; box-shadow: 0 4px 0 rgba(0,0,0,.25), inset 0 -3px 0 #ffa94d; }
        #ta-pm-react.rs-banner .ta-pm-bub { border-top: 0; border-radius: 0 0 12px 12px; }
        #ta-pm-react.rs-dock .ta-pm-bub { border-radius: 12px; }
        #ta-pm-react.rs-dock .ta-pm-bub::after { content: ''; position: absolute; right: -10px; top: 50%; width: 14px; height: 14px; margin-top: -7px; background: inherit; border-right: 3px solid #1d2126; border-top: 3px solid #1d2126; transform: rotate(45deg); box-shadow: none; }
        #ta-pm-react.rs-float .ta-pm-bub { background: transparent !important; border: 0; box-shadow: none !important; padding: 0; gap: 4px; opacity: .88; }
        #ta-pm-react.rs-float .ta-pm-say b { font-size: 12px; color: #ffe066; text-shadow: -1.5px 0 #1d2126, 1.5px 0 #1d2126, 0 -1.5px #1d2126, 0 1.5px #1d2126; }
        #ta-pm-react.rs-float.t-worst .ta-pm-say b { color: #ffa8a8; }
        #ta-pm-react .ta-pm-spk { position: absolute; width: 12px; height: 12px; }
        #ta-pm-react .ta-pm-puf { position: absolute; width: 10px; height: 10px; background: #adb5bd; border: 2px solid #1d2126; }
        #ta-pm-react.rs-banner.on .ta-pm-ri { animation: ta-pm-down 3.4s ease-out both; }
        #ta-pm-react.rs-dock.on .ta-pm-ri { animation: ta-pm-popr 3.4s ease-out both; transform-origin: 100% 50%; }
        #ta-pm-react.rs-float.on.t-best .ta-pm-ri { animation: ta-pm-rise 1.7s ease-out both; }
        #ta-pm-react.rs-float.on.t-worst .ta-pm-ri { animation: ta-pm-sink 1.7s ease-in-out both; transform-origin: 50% 100%; }
        #ta-pm-react.on.t-best .ta-pm-face { animation: ta-pm-hop .45s ease-in-out .3s 3; }
        #ta-pm-react.on.t-worst .ta-pm-face { animation: ta-pm-shake .12s linear .3s 7; }
        #ta-pm-react.on .ta-pm-spk { animation: ta-pm-tw 1s ease-in-out infinite; }
        #ta-pm-react.on .ta-pm-puf { animation: ta-pm-puff 1.6s ease-out infinite; }
        @keyframes ta-pm-down { 0% { transform: translateY(-110%); } 9%, 86% { transform: translateY(0); } 100% { transform: translateY(-110%); } }
        @keyframes ta-pm-popr { 0% { transform: scale(.3); opacity: 0; } 9% { transform: scale(1.08); opacity: 1; } 14% { transform: scale(1); } 86% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateX(10px); } }
        @keyframes ta-pm-rise { 0% { transform: translateY(14px); opacity: 0; } 14% { opacity: 1; } 75% { opacity: 1; transform: translateY(-22px); } 100% { opacity: 0; transform: translateY(-32px); } }
        @keyframes ta-pm-sink { 0% { transform: translateY(-6px); opacity: 0; } 14% { opacity: 1; } 75% { opacity: 1; transform: translateY(8px) rotate(-8deg); } 100% { opacity: 0; transform: translateY(12px) rotate(-8deg); } }
        @keyframes ta-pm-hop { 50% { transform: translateY(-5px); } }
        @keyframes ta-pm-shake { 25% { transform: translateX(-2px); } 75% { transform: translateX(2px); } }
        @keyframes ta-pm-tw { 0%, 100% { opacity: .2; transform: scale(.6); } 50% { opacity: 1; transform: scale(1.2); } }
        @keyframes ta-pm-puff { 0% { opacity: 0; transform: translateY(6px) scale(.6); } 30% { opacity: .9; } 100% { opacity: 0; transform: translateY(-16px) scale(1.4); } }
        @media (prefers-reduced-motion: reduce) { #ta-pm-react .ta-pm-ri, #ta-pm-react .ta-pm-face, #ta-pm-react .ta-pm-spk, #ta-pm-react .ta-pm-puf { animation: none !important; } }
        #ta-pm-side .ta-pm-sum { background: #f8f9fa; border: 1px solid #e9ecef; border-radius: 8px; padding: 7px 9px; display: flex; flex-direction: column; gap: 4px; }
        #ta-pm-side .ta-pm-sumt { font-weight: 700; font-size: 12px; color: #1d2126; }
        #ta-pm-side .ta-pm-sumc { display: flex; flex-wrap: wrap; gap: 3px; }
        #ta-pm-side .ta-pm-chip.custom { background: #fff3cd; color: #8a6100; border-color: ${YELLOW}; }
        #ta-pm-side .ta-pm-x { border: 0; background: transparent; color: #adb5bd; padding: 0 2px; font-size: 14px; line-height: 1; }
        #ta-pm-side .ta-pm-x:hover { color: #c92a2a; }
        #ta-pm-side .ta-pm-empty { border: 2px dashed #dee2e6; border-radius: 8px; padding: 12px; text-align: center; color: #868e96; font-size: 12px; }
        #ta-pm-side .ta-pm-foot { border-top: 1px solid #e9ecef; padding: 8px 14px; font-size: 11px; color: #495057; display: flex; flex-direction: column; gap: 6px; }
        #ta-pm-side .ta-pm-foot .ta-pm-row { display: flex; justify-content: space-between; }
        #ta-pm-side .ta-pm-act { display: flex; gap: 6px; }
        #ta-pm-side .ta-pm-act button { flex: 1; border: 1px solid #adb5bd; background: #fff; border-radius: 6px; padding: 6px 8px; font-size: 12px; font-weight: 700; }
        #ta-pm-side .ta-pm-act button.dark { background: #212529; color: #fff; border-color: #212529; }
        #ta-pm-side .ta-pm-mark { width: 20px; height: 20px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800;
          color: #fff; flex: none; margin-top: 1px; }
        #ta-pm-side .ta-pm-mark.ok { background: #2b8a3e; }
        #ta-pm-side .ta-pm-mark.next { background: ${YELLOW}; color: #1d2126; }
        #ta-pm-side .ta-pm-mark.todo { background: #e9ecef; }
        #ta-pm-side .ta-pm-mark.warn { background: transparent; border-radius: 0; }
        #ta-pm-side .ta-pm-step.diff { border-color: #ffd8a8; background: #fff9f2; }
        #ta-pm-side .ta-pm-step.next { border: 2px solid ${YELLOW}; background: #fffbea; padding: 5px 7px; }
        #ta-pm-side .ta-pm-step.done .ta-pm-what { color: #495057; }
        #ta-pm-side .ta-pm-menu { display: flex; flex-direction: column; gap: 4px; padding: 6px 0 0; }
        #ta-pm-side .ta-pm-menu button { border: 1px solid #adb5bd; background: #fff; border-radius: 6px; padding: 5px 8px; font-size: 12px; text-align: left; }
        #ta-pm-pin { position: fixed; z-index: 10002; background: rgba(48,48,48,.9); color: #fff; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 14px rgba(0,0,0,.35);
          font: 13px/1.4 ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace; white-space: nowrap; display: none; }
        #ta-pm-pin table { border-collapse: separate; border-spacing: 0; }
        #ta-pm-pin td { padding: 0 2px; text-align: center; vertical-align: middle; }
        #ta-pm-pin .ta-b { font-weight: 700; text-align: right; padding-right: 6px; }
        #ta-pm-pin .ta-pl { color: rgba(255,255,255,.45); font-size: 11px; text-align: right; padding-right: 6px; }
        #ta-pm-pin .ta-p { font-size: 11px; }
        #ta-pm-pin button.ta-v { font: 700 14px/1 ui-monospace, Menlo, Consolas, monospace; background: transparent; border: 2px solid transparent; border-radius: 6px;
          min-width: 2.6em; height: 26px; padding: 0 4px; cursor: pointer; }
        #ta-pm-pin button.ta-v:hover { border-color: rgba(255,255,255,.35); }
        #ta-pm-pin button.ta-v.top { font-size: 16px; font-weight: 800;
          text-shadow: -2px 0 #000, 2px 0 #000, 0 -2px #000, 0 2px #000, -1.5px -1.5px #000, 1.5px -1.5px #000, -1.5px 1.5px #000, 1.5px 1.5px #000; }
        #ta-pm-pin button.ta-v.chosen { border: 2px solid ${YELLOW}; }
        #ta-pm-pin button.ta-v.pend { border: 2px dashed ${YELLOW}; }
        #ta-pm-pin .ta-pm-ph .ta-pm-icons { display: inline-flex; align-items: center; vertical-align: middle; }
        #ta-pm-pin .ta-pm-ph .ta-pm-ico { width: 22px; height: 24px; }
        #ta-pm-pin .ta-pm-gl { padding: 0 2px; }
        #ta-pm-pin .ta-pm-pn { background: #111; color: #fff; font-weight: 800; font-size: 12px; padding: 1px 6px; border-radius: 4px; margin-right: 6px; }
        #ta-pm-pin .ta-pm-ph { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 4px; font: 12px/1.3 'Open Sans', system-ui, sans-serif; }
        #ta-pm-pin .ta-pm-ph button { border: 0; background: transparent; color: #adb5bd; font-size: 15px; line-height: 1; padding: 0 2px; }
        #ta-pm-pin .ta-pm-wound { color: #ff9b9b; font-weight: 800; }
        #ta-pm-pin .ta-pm-pf { margin-top: 6px; padding-top: 6px; border-top: 1px dashed rgba(255,255,255,.35); font: 12px/1.35 'Open Sans', system-ui, sans-serif; color: #dee2e6;
          white-space: normal; max-width: 270px; }
        #ta-pm-pin .ta-pm-pf b { color: ${YELLOW}; }
        #ta-pm-pin .ta-pm-ask { display: flex; flex-direction: column; gap: 5px; margin-top: 6px; }
        #ta-pm-pin .ta-pm-ask button { border: 1px solid #adb5bd; background: #fff; color: #1d2126; border-radius: 6px; padding: 6px 8px; text-align: left;
          font: 700 12px/1.3 'Open Sans', system-ui, sans-serif; }
        #ta-pm-pin .ta-pm-ask button.main { background: ${YELLOW}; border-color: ${YELLOW}; }
        #ta-pm-pin .ta-pm-ask button span { display: block; font-weight: 400; font-size: 11px; }
        #ta-pm-pin .ta-pm-ask button.cancel { border: 0; background: transparent; color: #dee2e6; text-align: center; font-weight: 400; }
        #ta-pm-broke { position: fixed; left: 0; top: 0; z-index: 10004; display: none; flex-direction: column; gap: 3px; transform-origin: 0 0; max-width: 560px;
          background: #2b2110; color: #ffe8a3; border: 1px solid #f08c00; border-radius: 9px; padding: 5px 26px 5px 9px; font: 12px/1.3 'Open Sans', system-ui, sans-serif; box-shadow: 0 6px 18px rgba(0,0,0,.4); }
        #ta-pm-broke .ln { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
        #ta-pm-broke .w { color: #ffa94d; font-size: 14px; }
        #ta-pm-broke i { color: #ff8787; font-style: normal; }
        #ta-pm-broke button { border: 1px solid #8a6d2b; background: #3d3018; color: #ffe8a3; border-radius: 6px; padding: 1px 7px; font: inherit; font-weight: 700; cursor: pointer; }
        #ta-pm-broke button.n { background: #e03131; border-color: #c92a2a; color: #fff; min-width: 24px; }
        #ta-pm-broke button:hover { border-color: #f5c84c; }
        #ta-pm-broke button.x { position: absolute; right: 4px; top: 4px; border: 0; background: none; color: #ffe8a3; font-size: 14px; padding: 0 4px; }
        #ta-pm-box { position: fixed; z-index: 10001; display: none; pointer-events: none; border: 2px dashed #339af0; background: rgba(51,154,240,.14); border-radius: 3px; box-shadow: 0 0 0 1px rgba(0,0,0,.35); }
        html.ta-pm-boxing canvas { cursor: crosshair !important; }
        #ta-pm-layers { position: fixed; left: 0; top: 0; z-index: 9997; pointer-events: none; overflow: visible; }
        #ta-pm-layers path.dots { animation: ta-pm-march 1.1s linear infinite; }
        @keyframes ta-pm-march { to { stroke-dashoffset: calc(-1px * var(--ta-pm-gap, 20)); } }
        @media (prefers-reduced-motion: reduce) { #ta-pm-layers path.dots { animation: none; } }
        #ta-pm-lmenu { position: fixed; left: 0; top: 0; z-index: 10050; display: none; flex-direction: column; gap: 3px; background: #212529; color: #f1f3f5; border: 1px solid #495057;
          border-radius: 10px; padding: 7px; box-shadow: 0 10px 28px rgba(0,0,0,.45); font: 12px/1.25 'Open Sans', system-ui, sans-serif; min-width: 230px; }
        #ta-pm-lmenu .ph { font-weight: 700; padding: 0 3px 3px; } #ta-pm-lmenu .pf { color: #868e96; font-size: 10px; padding: 2px 3px 0; display: flex; gap: 5px; align-items: center; }
        #ta-pm-lmenu button { display: flex; align-items: center; gap: 7px; border: 1px solid #343a40; background: #2b3035; color: #f1f3f5; border-radius: 7px; padding: 4px 8px 4px 6px; cursor: pointer; text-align: left; font: inherit; }
        #ta-pm-lmenu button:hover { border-color: #f5c84c; } #ta-pm-lmenu .nm { flex: 1; }
        #ta-pm-lmenu .sw { width: 24px; height: 14px; border-radius: 7px; background: #495057; position: relative; flex: none; }
        #ta-pm-lmenu .sw::after { content: ''; position: absolute; left: 2px; top: 2px; width: 10px; height: 10px; border-radius: 50%; background: #ced4da; transition: left .12s; }
        #ta-pm-lmenu button.on .sw { background: #f5c84c; } #ta-pm-lmenu button.on .sw::after { left: 12px; background: #212529; }
        #ta-pm-lmenu kbd { font: 700 10px/1 ui-monospace, Menlo, monospace; border: 1px solid #6c757d; border-radius: 3px; padding: 2px 4px; color: #ced4da; }
        #ta-pm-overlay { position: fixed; left: 0; top: 0; z-index: 9998; pointer-events: none; overflow: visible; }
        #ta-pm-overlay .ants { animation: ta-pm-ants .7s linear infinite; }
        @keyframes ta-pm-ants { to { stroke-dashoffset: -12; } }
        #ta-pm-overlay .ta-pm-hl { animation: ta-pm-hlp 1.1s ease-in-out infinite; } @keyframes ta-pm-hlp { 50% { opacity: .45; } }
        @media (prefers-reduced-motion: reduce) { #ta-pm-overlay .ants, #ta-pm-overlay .ta-pm-hl { animation: none; } }
        #ta-pm-side .ta-pm-step.unit { box-shadow: inset 4px 0 0 #1971c2; background: #f1f8ff; }
        #ta-pm-side .ta-pm-fix { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
        #ta-pm-side .ta-pm-fix button { border: 1px solid #adb5bd; background: #fff; color: #1d2126; border-radius: 6px; padding: 3px 7px; font-size: 11px; font-weight: 700;
          display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
        #ta-pm-side .ta-pm-fix button:first-child { background: #212529; color: #fff; border-color: #212529; }
        #ta-pm-tree { position: fixed; left: 10px; top: 10px; bottom: 10px; z-index: 10002; display: none; flex-direction: column; background: #f8f9fa; color: #1d2126;
          border: 1px solid #d5d9de; border-radius: 10px; box-shadow: 0 8px 28px rgba(0,0,0,.28); overflow: hidden; min-width: 260px; }
        #ta-pm-tree .tt { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 14px; background: #212529; color: #f1f3f5; flex: none; }
        #ta-pm-tree .tt b { font-size: 13px; }
        #ta-pm-tree .tt span { font-size: 11px; color: #adb5bd; flex: 1; }
        #ta-pm-tree .tt button { border: 1px solid #6c757d; background: transparent; color: #f1f3f5; border-radius: 6px; width: 28px; height: 26px; padding: 0; display: flex; align-items: center; justify-content: center; }
        #ta-pm-tree .tb { flex: 1; overflow: auto; }
        #ta-pm-tree .tc { position: relative; margin: 14px; }
        #ta-pm-tree svg.tl { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
        #ta-pm-tree .seg { position: absolute; background: #fff; border: 1px solid #ced4da; border-radius: 10px; padding: 4px 6px 6px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
        #ta-pm-tree .seg.on { border: 2px solid ${YELLOW}; padding: 3px 5px 5px; }
        #ta-pm-tree .seg .sh { font-size: 10px; color: #6c757d; font-weight: 700; letter-spacing: .03em; margin: 0 0 3px 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #ta-pm-tree .chips { display: flex; flex-wrap: wrap; gap: 3px; }
        #ta-pm-tree .ch { width: 45px; height: 27px; border: 1px solid #e9ecef; border-radius: 6px; background: #fff; display: flex; align-items: center; gap: 1px; padding: 0 2px; cursor: pointer; }
        #ta-pm-tree .ch:hover { border-color: #1971c2; background: #e7f5ff; }
        #ta-pm-tree .ch.bad { background: #fff5f5; border-color: #ffc9c9; }
        #ta-pm-tree .ch.skip { opacity: .45; border-style: dashed; }
        #ta-pm-tree .ch i { font-style: normal; background: #111; color: #fff; font: 800 9px/14px system-ui, sans-serif; padding: 0 3px; border-radius: 3px; flex: none; }
        #ta-pm-tree .ch.bad i { background: #c92a2a; }
        #ta-pm-tree .ch img, #ta-pm-tree .ch .none { width: 18px; height: 20px; object-fit: contain; image-rendering: pixelated; flex: none; }
        #ta-pm-tree .ch .none { border-radius: 50%; background: #e9ecef; font: 700 8px/20px system-ui; text-align: center; color: #495057; }
        #ta-pm-tree .ch em { font-style: normal; font-size: 10px; color: #495057; }
        #ta-pm-tree .end { position: absolute; border-radius: 10px; background: #fff; border: 1px solid #adb5bd; padding: 6px 9px; cursor: pointer; font-size: 11px; color: #495057; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
        #ta-pm-tree .end b { display: block; font-size: 13px; color: #1d2126; margin-bottom: 1px; }
        #ta-pm-tree .end:hover { border-color: #1971c2; }
        #ta-pm-tree .end.on { background: ${YELLOW}; border-color: #c99a1e; color: #1d2126; }
        #ta-pm-tree .end .bad { color: #c92a2a; font-weight: 700; }
        #ta-pm-tree .end.on .bad { color: #8a1c1c; }
        #ta-pm-tree .start { position: absolute; display: flex; align-items: center; gap: 7px; font-size: 11px; color: #495057; font-weight: 700; white-space: nowrap; }
        #ta-pm-tree .start::before { content: ''; width: 16px; height: 16px; border-radius: 50%; background: #212529; flex: none; }
        #ta-pm-side .ta-pm-hist button.tree { padding: 2px 5px; }
        #ta-pm-side .ta-pm-hist button.tree.on { background: ${YELLOW}; border-color: #c99a1e; }
        #ta-pm-toast { position: absolute; right: calc(100% + 8px); top: 0; width: max-content; max-width: 300px; z-index: 10004; background: #343a40; color: #fff; border-radius: 8px;
          padding: 7px 14px; box-shadow: 0 4px 14px rgba(0,0,0,.3); display: none; }
        .ta-pm-board { outline: 3px dashed ${YELLOW} !important; outline-offset: 3px; }


        /* settings window (v0.20.1) */
        #ta-pm-setbg { position: fixed; inset: 0; z-index: 10002; background: rgba(15,18,22,.5); display: none; }
        #ta-pm-set { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 10008; width: min(760px, 94vw); max-height: 88vh; display: none; flex-direction: column;
          background: #212529; color: #f1f3f5; border-radius: 12px; box-shadow: 0 24px 64px rgba(0,0,0,.55); font-size: 13px; line-height: 1.35; overflow: hidden; }
        #ta-pm-set .ta-pm-keys { display: flex; flex-direction: column; min-height: 0; max-height: 88vh; }
        #ta-pm-set .ta-pm-khead { display: flex; align-items: center; gap: 10px; padding: 12px 14px 12px 18px; border-bottom: 1px solid #343a40; }
        #ta-pm-set .ta-pm-khead b { font-size: 15px; } #ta-pm-set .ta-pm-kver { color: #868e96; font-size: 11px; flex: 1; }
        #ta-pm-set .ta-pm-kx { border: 1px solid #495057; background: transparent; color: #f1f3f5; border-radius: 6px; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; }
        #ta-pm-set .ta-pm-kx:hover { background: #343a40; }
        #ta-pm-set .ta-pm-kbody { overflow-y: auto; padding: 14px 16px 16px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; grid-auto-flow: row dense; }
        @media (max-width: 640px) { #ta-pm-set .ta-pm-kbody { grid-template-columns: minmax(0, 1fr); } }
        #ta-pm-set .ta-pm-kcard { background: #2b3035; border-radius: 9px; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
        #ta-pm-set .ta-pm-kcard h4 { margin: 0 0 2px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: ${YELLOW}; }
        #ta-pm-set .ta-pm-khk { grid-column: 2; grid-row: span 3; }
        @media (max-width: 640px) { #ta-pm-set .ta-pm-khk { grid-column: auto; grid-row: auto; } }
        #ta-pm-set .ta-pm-kdanger h4 { color: #ff8787; }
        #ta-pm-set .ta-pm-krow { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
        #ta-pm-set .ta-pm-krow > span:first-child { min-width: 0; }
        #ta-pm-set .ta-pm-kchk { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
        #ta-pm-set .ta-pm-kchk input { margin: 2px 0 0; accent-color: ${YELLOW}; width: 15px; height: 15px; flex: none; }
        #ta-pm-set .ta-pm-ksel { background: #343a40; color: #f1f3f5; border: 1px solid #495057; border-radius: 6px; padding: 4px 6px; font-size: 12px; max-width: 190px; }
        #ta-pm-set .ta-pm-key { white-space: nowrap; font-size: 12px; color: #dee2e6; border: 1px solid #495057; border-radius: 5px; padding: 3px 8px; background: #343a40; min-width: 30px; }
        #ta-pm-set .ta-pm-key:hover:not(:disabled) { border-color: ${YELLOW}; }
        #ta-pm-set .ta-pm-key.wait { color: #1d2126; background: ${YELLOW}; border-color: ${YELLOW}; }
        #ta-pm-set .ta-pm-key:disabled { opacity: .4; }
        #ta-pm-set .ta-pm-size, #ta-pm-set .ta-pm-kpair { display: flex; align-items: center; gap: 6px; flex: none; }
        #ta-pm-set .ta-pm-khint { font-size: 11px; color: #adb5bd; margin-top: 2px; }
        /* the shelf (wide screens): left block + bookmarks + a row of spines */
        #ta-pm-dock.shelf { flex-direction: row; align-items: stretch; gap: 0; width: auto; filter: drop-shadow(0 6px 16px rgba(0,0,0,.3)); }
        #ta-pm-dock.shelf #ta-pm-bar { width: 226px; flex: none; align-self: stretch; border-radius: 10px 0 0 10px; padding: 9px 10px; gap: 8px; box-shadow: none; }
        #ta-pm-dock.shelf #ta-pm-side { flex: 1; min-width: 0; max-height: none; background: #212529; color: #f1f3f5; border: 0; border-left: 1px solid #343a40; border-radius: 0 10px 10px 0; overflow: visible; box-shadow: none; }
        #ta-pm-dock.shelf #ta-pm-bar .ta-pm-keys { top: auto; bottom: calc(100% + 34px); left: 0; right: auto; max-height: 70vh; }
        #ta-pm-dock.shelf #ta-pm-toast { right: auto; left: calc(236px + (100% - 236px) / 2); transform: translateX(-50%); top: auto; bottom: calc(100% + 6px); max-width: min(560px, calc(100% - 300px)); text-align: center; }
        #ta-pm-dock.shelf.ins #ta-pm-toast { bottom: calc(100% + 46px); }
        #ta-pm-dock.shelf #ta-pm-toast { pointer-events: none; } #ta-pm-dock.shelf #ta-pm-toast button { pointer-events: auto; }   /* over the map: clicks go through (only Undo takes them) */
        #ta-pm-dock.shelf #ta-pm-react.rs-dock { right: auto; left: 236px; top: auto; bottom: calc(100% + 64px); }
        #ta-pm-bar .ta-pm-mk { position: absolute; left: 10px; bottom: 100%; height: 28px; padding: 0 12px; border-radius: 8px 8px 0 0; display: flex; align-items: center; gap: 6px;
          font-weight: 800; font-size: 11px; letter-spacing: .06em; background: ${YELLOW}; color: #1d2126; cursor: grab; white-space: nowrap; }
        #ta-pm-bar .ta-pm-mk.go { background: #2f9e44; color: #fff; }
        #ta-pm-bar .ta-pm-mk.try { background: #74c0fc; }
        #ta-pm-bar .ta-pm-mk.view { background: #63e6be; color: #0b3d2e; }
        #ta-pm-bar .ta-pm-two.view button { border-color: #63e6be; color: #63e6be; font-weight: 700; } #ta-pm-bar .ta-pm-two.view button.on { background: #63e6be; color: #0b3d2e; }
        #ta-pm-bar .ta-pm-two { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
        #ta-pm-bar .ta-pm-two button { height: 28px; border: 1px solid #495057; background: transparent; color: #ced4da; border-radius: 6px; font-size: 11px; padding: 0 3px; white-space: nowrap; }
        #ta-pm-bar .ta-pm-two button:disabled { opacity: .4; cursor: default; }
        #ta-pm-bar .ta-pm-two button.ta-pm-clr, #ta-pm-side .ta-pm-act button.ta-pm-clr { border-color: #40c057; background: #2f9e44; color: #fff; font-weight: 700; }
        #ta-pm-bar .ta-pm-two button.sure, #ta-pm-side .ta-pm-act button.sure { border-color: #e03131; background: #e03131; color: #fff; font-weight: 700; }
        #ta-pm-bar .ta-pm-two button.back { border-color: ${YELLOW}; color: ${YELLOW}; }
        #ta-pm-side .ta-pm-bkb { align-self: flex-end; height: 26px; margin-left: 4px; padding: 0 8px; border: 1px dashed ${YELLOW}; border-bottom: 0; border-radius: 6px 6px 0 0; background: #212529; color: ${YELLOW}; font-size: 11px; white-space: nowrap; cursor: pointer; }
        #ta-pm-bar .ta-pm-play { width: 100%; border: 0; background: ${YELLOW}; color: #1d2126; font-weight: 800; border-radius: 7px; padding: 9px; font-size: 13px; display: flex; align-items: center; justify-content: center; gap: 6px; }
        #ta-pm-bar .ta-pm-play:disabled { opacity: .45; cursor: default; }
        #ta-pm-bar .ta-pm-play kbd { color: #5c4a10; border-color: #8a6d1a; }
        #ta-pm-bar .ta-pm-gobar { height: 6px; background: #343a40; border-radius: 3px; overflow: hidden; } #ta-pm-bar .ta-pm-gobar div { height: 6px; background: #40c057; }
        .ta-pm .ta-pm-note2 { font-size: 11px; color: #adb5bd; }
        #ta-pm-side .ta-pm-bks { position: absolute; left: 10px; right: 10px; bottom: 100%; display: flex; align-items: flex-end; gap: 4px; pointer-events: none; }
        #ta-pm-side .ta-pm-bks > * { pointer-events: auto; }
        #ta-pm-side .ta-pm-bk { border: 0; border-radius: 8px 8px 0 0; padding: 4px 11px 3px; background: #495057; color: #e9ecef; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 86px; }
        #ta-pm-side .ta-pm-bk.on { background: #212529; color: #fff; padding: 6px 11px 6px; }
        #ta-pm-side .ta-pm-bk.drop, #ta-pm-side .ta-pm-bkn.drop { background: ${YELLOW}; color: #1d2126; outline: 2px dashed #fff; outline-offset: -4px; }
        #ta-pm-side .ta-pm-bk .t { display: flex; align-items: baseline; gap: 7px; } #ta-pm-side .ta-pm-bk .t b { font-size: 16px; font-weight: 800; line-height: 1.1; }
        #ta-pm-side .ta-pm-bk .t span { font-size: 10px; opacity: .8; display: flex; align-items: center; gap: 2px; }
        #ta-pm-side .ta-pm-bk .i { display: flex; gap: 7px; font-size: 11px; align-items: center; white-space: nowrap; }
        #ta-pm-side .ta-pm-bk .i i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 2px; }
        #ta-pm-side .ta-pm-bk .dn i { background: #e03131; } #ta-pm-side .ta-pm-bk .ls i { background: #4dabf7; }
        #ta-pm-side .ta-pm-bk .ck.hi { color: #8ce99a; } #ta-pm-side .ta-pm-bk .ck.mid { color: ${YELLOW}; } #ta-pm-side .ta-pm-bk .ck.lo { color: #ffa8a8; }
        #ta-pm-side .ta-pm-bkn { border: 1px dashed #868e96; background: rgba(33,37,41,.8); color: #ced4da; border-radius: 8px 8px 0 0; width: 34px; height: 34px; font-size: 16px; padding: 0; }
        #ta-pm-side .ta-pm-bkh { margin-left: auto; display: flex; gap: 3px; }
        #ta-pm-side .ta-pm-bkh button { background: rgba(33,37,41,.88); border: 0; color: #dee2e6; border-radius: 6px 6px 0 0; height: 26px; min-width: 30px; padding: 0 8px; font-size: 13px; display: flex; align-items: center; justify-content: center; }
        #ta-pm-side .ta-pm-bkh button.on { background: ${YELLOW}; color: #1d2126; } #ta-pm-side .ta-pm-bkh button:disabled { opacity: .4; cursor: default; }
        #ta-pm-side .ta-pm-strip { padding: 7px 10px 0; } #ta-pm-side .ta-pm-strip > * { margin: 0; }
        #ta-pm-side .ta-pm-shelf { margin: 8px 10px 10px; background: #2d3238; border-radius: 8px; overflow-x: auto; overflow-y: auto; min-height: 0; scrollbar-color: #6c757d #212529; }
        #ta-pm-side .ta-pm-row { display: flex; align-items: flex-end; gap: 6px; padding: 54px 12px 24px; width: max-content; min-width: 100%; position: relative; }
        #ta-pm-side .ta-pm-row > .ta-pm-sp, #ta-pm-side .ta-pm-row > .ta-pm-vs { margin-bottom: 12px; }
        .ta-pm-sp { position: relative; flex: none; width: 42px; height: 104px; background: #fff; color: #1d2126; border-radius: 4px 4px 3px 3px; display: flex; flex-direction: column; align-items: center; gap: 3px;
          cursor: pointer; user-select: none; -webkit-user-select: none; }
        .ta-pm-sp .ta-pm-sn { position: absolute; top: -50px; left: 50%; transform: translateX(-50%); min-width: 22px; height: 22px; padding: 0 5px; border-radius: 11px; background: #000; color: #fff;
          font: 800 10px/18px system-ui, sans-serif; text-align: center; border: 2px solid ${YELLOW}; opacity: 0; transition: opacity .1s; z-index: 2; pointer-events: none; white-space: nowrap; }
        .ta-pm-sp:hover .ta-pm-sn, .ta-pm-sp.open .ta-pm-sn, .ta-pm-sp.sel .ta-pm-sn, .ta-pm-sp.unit .ta-pm-sn, .ta-pm-sp.moving .ta-pm-sn { opacity: 1; }
        .ta-pm-sp .ta-pm-sa { display: flex; align-items: flex-end; margin-top: 12px; }
        .ta-pm-sp .ta-pm-su { position: relative; display: flex; } .ta-pm-sp .ta-pm-su .ta-pm-ico { width: 26px; height: 28px; }
        .ta-pm-sp .ta-pm-su i { position: absolute; z-index: 2; left: -8px; top: -9px; font: 9px/1 system-ui, sans-serif; font-style: normal; background: #212529; color: #fff; border: 1.5px solid #fff; border-radius: 8px; padding: 2px 3px; white-space: nowrap; }
        .ta-pm-sp .ta-pm-st .ta-pm-ico { width: 15px; height: 17px; } .ta-pm-sp .ta-pm-st .ta-pm-ico.none { width: 15px; height: 15px; font-size: 7px; line-height: 15px; }
        .ta-pm-sp .ta-pm-gr { flex: 1; }
        .ta-pm-sp .ta-pm-cap { position: absolute; left: 0; top: -25px; width: 42px; height: 29px; pointer-events: none; overflow: visible; z-index: 1;
          filter: drop-shadow(1.5px 0 0 #111) drop-shadow(-1.5px 0 0 #111) drop-shadow(0 1.5px 0 #111) drop-shadow(0 -1.5px 0 #111); }
        .ta-pm-sp .ta-pm-sa { position: relative; z-index: 1; }
        #ta-pm-side.nocap .ta-pm-row { padding-top: 18px; } #ta-pm-side.nocap .ta-pm-row.sub { padding-top: 16px; }
        #ta-pm-side.nocap .ta-pm-gw { padding-top: 7px; } #ta-pm-side.nocap .ta-pm-sp .ta-pm-sn { top: -13px; }
        #ta-pm-side.nocap .ta-pm-sp .ta-pm-ok { top: -6px; } #ta-pm-side.nocap .ta-pm-sp .ta-pm-dep { top: -9px; }
        .ta-pm-sp .ta-pm-d { font: 800 10px/1 system-ui, sans-serif; color: #c92a2a; white-space: nowrap; } .ta-pm-sp .ta-pm-d.f { color: #2b8a3e; }
        .ta-pm-sp .ta-pm-o { display: flex; align-items: center; gap: 1px; font: 800 10px/1 system-ui, sans-serif; letter-spacing: -.3px; } .ta-pm-sp .ta-pm-o .ta-pm-face { flex: none; }
        .ta-pm-sp .ta-pm-cu { font-size: 9px; color: #1971c2; }
        .ta-pm-sp .ta-pm-sk { width: 32px; height: 3px; border-radius: 2px; background: #dee2e6; overflow: hidden; } .ta-pm-sp .ta-pm-sk i { display: block; height: 3px; background: #868e96; } .ta-pm-sp .ta-pm-sk.f i { background: #f08c00; }
        .ta-pm-sp .ta-pm-sg { width: 100%; height: 16px; flex: none; background: #ced4da; color: #495057; border-radius: 0 0 3px 3px; font-size: 11px; line-height: 16px; text-align: center; cursor: grab; touch-action: none; }
        .ta-pm-sp:hover .ta-pm-sg { background: ${YELLOW}; color: #1d2126; }
        .ta-pm-sp .ta-pm-spl { position: absolute; bottom: -23px; left: 50%; margin-left: -9px; width: 18px; height: 18px; border-radius: 50%; border: 2px solid ${YELLOW}; background: #2d3238; color: ${YELLOW}; font: 800 12px/1 system-ui, sans-serif; padding: 0; opacity: 0; }
        .ta-pm-sp:hover .ta-pm-spl { opacity: 1; } .ta-pm-sp .ta-pm-spl:hover { background: ${YELLOW}; color: #1d2126; }
        .ta-pm-sp .ta-pm-ok { position: absolute; right: -5px; top: -30px; z-index: 2; width: 15px; height: 15px; border-radius: 50%; background: #2f9e44; color: #fff; font: 800 9px/15px system-ui; text-align: center; }
        .ta-pm-sp.done { background: #e9ecef; } .ta-pm-sp.done > *:not(.ta-pm-sn):not(.ta-pm-ok) { opacity: .55; }
        .ta-pm-sp.skip { background: #f1f3f5; outline: 1px dashed #adb5bd; outline-offset: -1px; } .ta-pm-sp.skip > *:not(.ta-pm-sn) { opacity: .45; }
        .ta-pm-sp.bad { background: #ffe3e3; } .ta-pm-sp.spare { background: #f1f3f5; }
        .ta-pm-sp.diff { outline: 3px solid #f08c00; } .ta-pm-sp.try { outline: 2px solid #74c0fc; }
        .ta-pm-sp.open, .ta-pm-sp.now { outline: 3px solid ${YELLOW}; } .ta-pm-sp.now { height: 112px; }
        .ta-pm-sp.sel { outline: 3px solid #4dabf7; } .ta-pm-sp.unit { box-shadow: 0 0 0 3px #4dabf7; }
        .ta-pm-sp.moving { outline: 2px dashed #4dabf7; opacity: .7; } .ta-pm-sp.wait { opacity: .35; }
        .ta-pm-sp.fresh { animation: ta-pm-fresh2 1.2s ease-out 1; } @keyframes ta-pm-fresh2 { from { box-shadow: 0 0 0 4px ${YELLOW}; } to { box-shadow: 0 0 0 0 ${YELLOW}; } }
        .ta-pm-sp.next { background: transparent; border: 2px dashed #6c757d; color: #adb5bd; justify-content: center; font-size: 18px; cursor: default; }
        .ta-pm-sp.gap { background: transparent; border: 2px dashed ${YELLOW}; color: ${YELLOW}; justify-content: center; font-size: 9px; text-align: center; padding: 3px; cursor: default; }
        .ta-pm-sp.trash { background: rgba(250,82,82,.14); border: 2px dashed #fa5252; color: #ffa8a8; justify-content: center; font-size: 9px; text-align: center; cursor: default; }
        .ta-pm-sp.trash.hot { background: rgba(250,82,82,.45); color: #fff; }
        .ta-pm-sp.ontohot { outline: 3px solid ${YELLOW}; transform: translateY(-4px); }
        .ta-pm-sp.fold { width: 52px; } .ta-pm-sp .ta-pm-fu { display: flex; margin-top: 12px; } .ta-pm-sp .ta-pm-fu .ta-pm-ico { width: 20px; height: 22px; } .ta-pm-sp .ta-pm-fu .ta-pm-ico + .ta-pm-ico { margin-left: -8px; }
        .ta-pm-sp .ta-pm-fg { font-size: 10px; line-height: 1.15; text-align: center; padding: 0 2px; word-break: break-all; }
        .ta-pm-sp .ta-pm-fo { font: 800 10px/1 system-ui, sans-serif; color: #b35c00; } .ta-pm-sp .ta-pm-fc { font: 700 9px/1 system-ui, sans-serif; color: #495057; }
        .ta-pm-gw { position: relative; display: flex; align-items: flex-end; gap: 4px; padding: 31px 5px 8px; background: #454c55; border-bottom: 4px solid ${YELLOW}; border-radius: 6px 6px 0 0; flex: none; }
        .ta-pm-gw .ta-pm-gt { position: absolute; top: -10px; left: 5px; border: 0; background: ${YELLOW}; color: #1d2126; font: 800 10px/1 system-ui, sans-serif; padding: 2px 7px; border-radius: 4px; white-space: nowrap; cursor: grab; z-index: 3; }
        .ta-pm-gw.lift, .ta-pm-sp.lift { display: none; }
        #ta-pm-side .ta-pm-vs { flex: none; width: 10px; height: 104px; margin: 0 -3px; border-radius: 4px; background: rgba(245,200,76,.35); cursor: pointer; } #ta-pm-side .ta-pm-vs:hover { background: ${YELLOW}; }
        #ta-pm-side .ta-pm-mark { position: absolute; top: 8px; bottom: 8px; width: 4px; margin-left: -2px; background: ${YELLOW}; border-radius: 2px; pointer-events: none; display: none; z-index: 4; }
        #ta-pm-side .ta-pm-ghost { position: absolute; z-index: 30; pointer-events: none; transform: rotate(-6deg); box-shadow: 0 12px 22px rgba(0,0,0,.5); margin: 0; }
        html.ta-pm-dragging, html.ta-pm-dragging * { cursor: grabbing !important; }
        html.ta-pm-planning #game-button button { background: #adb5bd !important; border-color: #adb5bd !important; color: #f1f3f5 !important; cursor: not-allowed !important; box-shadow: none !important; }
        html.ta-pm-planning #game-button button { position: relative; overflow: visible !important; }
        html.ta-pm-planning #game-button button::after { content: 'in plan mode'; position: absolute; left: -20px; right: -20px; top: 100%; margin-top: 3px; text-align: center; font: 700 11px/1.2 system-ui, sans-serif; color: #e03131; white-space: nowrap; pointer-events: none; }
        #ta-pm-side.mm .ta-pm-sp:not(.next):not(.locked):not(.trash):not(.gap) { animation: ta-pm-wig .28s infinite ease-in-out; cursor: grab; }
        #ta-pm-side.mm .ta-pm-sp:nth-child(2n) { animation-delay: .12s; }
        @keyframes ta-pm-wig { 0% { transform: rotate(-1.6deg); } 50% { transform: rotate(1.6deg); } 100% { transform: rotate(-1.6deg); } }
        @media (prefers-reduced-motion: reduce) { #ta-pm-side.mm .ta-pm-sp { animation: none !important; outline: 1px dashed ${YELLOW}; } }
        #ta-pm-hov { position: absolute; z-index: 15; display: none; width: 252px; background: #fff; color: #1d2126; border-radius: 10px; box-shadow: 0 10px 28px rgba(0,0,0,.35); padding: 9px 10px;
          font-size: 12px; flex-direction: column; gap: 4px; }
        #ta-pm-hov .hh { display: flex; align-items: center; gap: 6px; } #ta-pm-hov .hh b { font-size: 13px; flex: 1; }
        #ta-pm-hov .hw { color: #495057; font-size: 11px; } #ta-pm-hov .hr { display: flex; flex-wrap: wrap; gap: 2px 8px; }
        #ta-pm-hov .hx { color: #c92a2a; font-weight: 700; } #ta-pm-hov .hx.s { color: #6c757d; }
        #ta-pm-hov .hk { font-size: 11px; font-weight: 700; color: #495057; } #ta-pm-hov .hk.f { color: #b35c00; }
        #ta-pm-hov .hl { display: flex; justify-content: space-between; gap: 10px; } #ta-pm-hov .hl i { font-weight: 400; color: #868e96; font-style: normal; }
        #ta-pm-hov .hg { font-size: 11px; } #ta-pm-hov .hg.s { opacity: .5; } #ta-pm-hov .hg span { color: #495057; }
        #ta-pm-hov .hu { display: flex; flex-wrap: wrap; gap: 4px; }
        #ta-pm-hov .hb { display: flex; gap: 3px; border-top: 1px solid #e9ecef; padding-top: 6px; margin-top: 2px; flex-wrap: wrap; }
        #ta-pm-hov .hb button { border: 0; background: #f1f3f5; border-radius: 6px; min-width: 32px; height: 28px; display: flex; align-items: center; justify-content: center; gap: 4px; padding: 0 7px; color: #1d2126; font-size: 11px; }
        #ta-pm-hov .hb button:hover { background: ${YELLOW}; } #ta-pm-hov .hb button.red { color: #c92a2a; }
        #ta-pm-note { flex-wrap: wrap; max-width: 290px; }

        #ta-pm-side .ta-pm-lanes { width: max-content; min-width: 100%; padding-bottom: 4px; }
        #ta-pm-side .ta-pm-row.sub { width: max-content; min-width: 0; min-height: 0; padding: 52px 10px 24px; margin: 0 12px 10px 48px; background: #3a4048; border-top: 3px solid #6c757d; border-radius: 8px; }
        #ta-pm-side .ta-pm-row.sub.path { border-top-color: ${YELLOW}; } #ta-pm-side .ta-pm-row.sub.on { box-shadow: 0 0 0 2px ${YELLOW}; }
        #ta-pm-side .ta-pm-lt { position: absolute; right: 100%; top: 6px; margin-right: 3px; border: 0; border-radius: 6px 0 0 6px; background: #495057; color: #f1f3f5; padding: 4px 6px;
          display: flex; flex-direction: column; align-items: center; gap: 1px; font-size: 10px; min-width: 38px; }
        #ta-pm-side .ta-pm-lt b { font-size: 13px; font-weight: 800; } #ta-pm-side .ta-pm-row.sub.path .ta-pm-lt { background: ${YELLOW}; color: #1d2126; }
        #ta-pm-side .ta-pm-la { display: flex; flex-direction: column; gap: 4px; align-self: center; margin: 0 0 12px 8px; }
        #ta-pm-side .ta-pm-la button { border: 1px solid ${YELLOW}; background: transparent; color: ${YELLOW}; border-radius: 6px; font-size: 11px; font-weight: 700; padding: 4px 8px; white-space: nowrap; }
        #ta-pm-side .ta-pm-la button:disabled { opacity: .4; cursor: default; } #ta-pm-side .ta-pm-la button + button { border-color: #868e96; color: #ced4da; font-weight: 400; }
        .ta-pm-sp.dneed { box-shadow: 0 0 0 3px #cc5de8, 0 0 12px rgba(204,93,232,.7); } .ta-pm-sp.dneed .ta-pm-dep { background: #cc5de8; color: #fff; }
        .ta-pm-sp.dsrc { outline: 3px dashed #cc5de8; outline-offset: 2px; }
        #ta-pm-side .ta-pm-step.dneed { box-shadow: inset 4px 0 0 #cc5de8; background: #f8f0fc; } #ta-pm-side .ta-pm-step.dsrc { outline: 2px dashed #cc5de8; outline-offset: -2px; }
        .ta-pm-sp.dim { opacity: .42; } .ta-pm-sp.dim:hover { opacity: .8; } .ta-pm-sp.dim .ta-pm-sg { cursor: pointer; }
        .ta-pm-sp.bad { background: repeating-linear-gradient(45deg, #fff5f5 0 6px, #ffdede 6px 12px); box-shadow: inset 0 0 0 2px #fa5252; }
        .ta-pm-sp.gone { background: #495057; box-shadow: none; } .ta-pm-sp.gone > *:not(.ta-pm-sn):not(.ta-pm-dep) { opacity: .45; }
        .ta-pm-sp .ta-pm-dep { position: absolute; left: -6px; top: -31px; z-index: 3; font: 800 9px/1 system-ui, sans-serif; border-radius: 6px; padding: 2px 4px; background: ${YELLOW}; color: #1d2126; white-space: nowrap; }
        .ta-pm-sp .ta-pm-dep.x { background: #e03131; color: #fff; }
        #ta-pm-radial { position: fixed; z-index: 10050; width: 0; height: 0; display: none; }
        #ta-pm-radial .rb { position: absolute; left: 0; top: 0; border: 0; padding: 0; background: #495057; cursor: pointer; animation: ta-pm-rin .12s ease-out both;
          clip-path: polygon(50% 0, 100% 23.5%, 100% 76.5%, 50% 100%, 0 76.5%, 0 23.5%); }
        #ta-pm-radial .rb .in { position: absolute; inset: 2px; display: flex; flex-direction: column; align-items: center; justify-content: center; background: rgba(33,37,41,.94); color: #f1f3f5;
          clip-path: polygon(50% 0, 100% 23.5%, 100% 76.5%, 50% 100%, 0 76.5%, 0 23.5%); }
        #ta-pm-radial .rb b { font: 800 var(--s, 17px)/1 system-ui, sans-serif; color: var(--c, #f1f3f5); }
        #ta-pm-radial .rb i { font: 600 var(--l, 8px)/1.1 'Open Sans', system-ui, sans-serif; font-style: normal; color: #ced4da; margin-top: 1px; white-space: nowrap; }
        #ta-pm-radial.small .rb i { display: none; }
        #ta-pm-radial .rb:hover, #ta-pm-radial .rb.on { background: #f5c84c; } #ta-pm-radial .rb:hover .in { background: #343a40; }
        #ta-pm-radial .rb.mid b { font-size: calc(var(--s, 17px) * .7); } #ta-pm-radial .rb.mid i { font-size: calc(var(--l, 8px) * .85); margin-top: 0; }
        #ta-pm-radial .rb.tx .in { background: #f5c84c; } #ta-pm-radial .rb.tx b, #ta-pm-radial .rb.tx i { color: #1d2126; } #ta-pm-radial .rb.tx:hover { background: #fff; }
        #ta-pm-radial .rb.rm b { color: #ff8787; } #ta-pm-radial .rb.pl b { color: #66d9e8; }
        @keyframes ta-pm-rin { from { opacity: 0; } to { opacity: 1; } }
        #ta-pm-note .ta-pm-nsg { font: 800 18px/1 system-ui, sans-serif; padding: 0 4px; }
        #ta-pm-note .ta-pm-mp { display: flex; gap: 3px; width: 100%; }
        #ta-pm-note .ta-pm-mp button { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 3px 0; font-size: 9px; font-weight: 600; background: #343a40; }
        #ta-pm-note .ta-pm-mp button b { font-size: 15px; line-height: 1; }
        .ta-pm-sp .ta-pm-o.nc { color: #adb5bd; text-decoration: line-through; } #ta-pm-side .ta-pm-risk.nc { border-style: dashed; color: #868e96; }
        #ta-pm-hov .hb button.on { background: #e9ecef; outline: 1px dashed #868e96; }
        #ta-pm-pin .ta-pm-nc { margin-top: 5px; border: 1px solid rgba(255,255,255,.4); background: transparent; color: #dee2e6; border-radius: 5px; padding: 2px 7px; font: 600 11px/1.3 'Open Sans', system-ui, sans-serif; }
        #ta-pm-pin .ta-pm-nc.on { border-style: dashed; color: #ffd43b; }
        /* dry run open (v0.22): the panel in the dry run's colour, like PLANNING / GO / TRY-OUT */
        #ta-pm-dock.dry #ta-pm-bar .ta-pm-mk, #ta-pm-dock.dry #ta-pm-bar .ta-pm-tag { background: #63e6be; color: #0b3d2e; }
        #ta-pm-dock.dry #ta-pm-bar .ta-pm-play, #ta-pm-dock.dry #ta-pm-side .ta-pm-play { background: #63e6be; color: #0b3d2e; }
        #ta-pm-dock.dry #ta-pm-bar .ta-pm-seg button.on, #ta-pm-dock.dry #ta-pm-bar .ta-pm-btn.main { background: #63e6be; color: #0b3d2e; }
        #ta-pm-dock.dry #ta-pm-bar { box-shadow: inset 0 0 0 2px #63e6be; }
        #ta-pm-dock.dry.shelf #ta-pm-side { box-shadow: inset 0 0 0 2px #63e6be; }
        #ta-pm-dock.dry:not(.shelf) #ta-pm-side { border-color: #63e6be; box-shadow: 0 0 0 1px #63e6be, 0 6px 20px rgba(0,0,0,.18); }
        #ta-pm-dock.dry #ta-pm-side .ta-pm-bk.on { box-shadow: inset 0 3px 0 #63e6be; }
        #ta-pm-dock.dry .ta-pm-sp:hover .ta-pm-sg { background: #63e6be; }
        .ta-pm-board.ta-pm-dryb { outline-color: #63e6be !important; }
        /* v0.23: a bigger grip, quick tools inside the spine, results in the hover card, the redo pill, the view chip, the box select */
        .ta-pm-sp { height: 116px; } .ta-pm-sp.now { height: 124px; } #ta-pm-side .ta-pm-vs { height: 116px; }
        .ta-pm-sp .ta-pm-sg { height: 26px; line-height: 26px; font-size: 14px; }
        .ta-pm-sp .ta-pm-qt { position: absolute; left: 2px; right: 2px; bottom: 28px; display: none; grid-template-columns: 1fr 1fr; gap: 2px; z-index: 3; }
        .ta-pm-sp:hover .ta-pm-qt { display: grid; } #ta-pm-side.mm .ta-pm-qt, html.ta-pm-dragging .ta-pm-qt { display: none !important; }
        .ta-pm-sp .ta-pm-qt button { height: 18px; border: 0; border-radius: 4px; background: rgba(33,37,41,.88); color: #fff; padding: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; }
        .ta-pm-sp .ta-pm-qt button:hover { background: #f5c84c; color: #1d2126; } .ta-pm-sp .ta-pm-qt button.x:hover { background: #fa5252; color: #fff; }
        .ta-pm-sp .ta-pm-qt svg { width: 11px; height: 11px; } .ta-pm-sp .ta-pm-qt button.x { grid-column: span 2; }
        .ta-pm-sp.gap { gap: 4px; } .ta-pm-sp.gap .gl { font-size: 9px; line-height: 1.2; }
        .ta-pm-sp.gap button { width: 34px; height: 22px; border: 0; border-radius: 5px; background: #495057; color: #fff; font-weight: 800; font-size: 12px; padding: 0; }
        .ta-pm-sp.gap button.ok { background: #2f9e44; }
        #ta-pm-hov .hv { display: flex; align-items: center; gap: 3px; flex-wrap: wrap; } #ta-pm-hov .hv > span { font-size: 11px; font-weight: 700; color: #495057; margin-right: 2px; }
        #ta-pm-hov .hv button { border: 1px solid #dee2e6; background: #fff; border-radius: 5px; min-width: 26px; padding: 1px 4px; font: 700 12px/1.1 system-ui, sans-serif; color: #1d2126; display: flex; flex-direction: column; align-items: center; }
        #ta-pm-hov .hv button i { font-style: normal; font-weight: 400; font-size: 9px; color: #868e96; } #ta-pm-hov .hv button:hover { border-color: #1d2126; }
        #ta-pm-hov .hv button.on { border: 2px solid #f5c84c; padding: 0 3px; background: #fffbea; }
        #ta-pm-redo { position: fixed; left: 0; top: 0; z-index: 10004; pointer-events: none; transform-origin: 0 0; display: none; align-items: center; gap: 7px; background: #212529; color: #fff; border: 2px solid #f5c84c;
          border-radius: 20px; padding: 4px 6px 4px 12px; font: 12px/1.2 'Open Sans', system-ui, sans-serif; box-shadow: 0 6px 16px rgba(0,0,0,.35); white-space: nowrap; }
        #ta-pm-redo b { color: #f5c84c; } #ta-pm-redo span { color: #adb5bd; font-size: 11px; padding-right: 6px; }
        #ta-pm-redo button { pointer-events: auto; border: 0; border-radius: 14px; padding: 4px 9px; font: 700 11px/1 system-ui, sans-serif; background: #495057; color: #fff; cursor: pointer; } #ta-pm-redo button.ok { background: #2f9e44; }
        #ta-pm-pick { position: fixed; left: 0; top: 0; z-index: 10050; transform-origin: 0 0; display: none; flex-direction: column; gap: 3px; background: #212529; color: #f1f3f5; border: 1px solid #495057;
          border-radius: 10px; padding: 7px; box-shadow: 0 10px 28px rgba(0,0,0,.45); font: 12px/1.25 'Open Sans', system-ui, sans-serif; min-width: 210px; }
        #ta-pm-pick .ph { font-weight: 700; padding: 0 3px 3px; } #ta-pm-pick .pf { color: #868e96; font-size: 10px; padding: 2px 3px 0; }
        #ta-pm-pick button { display: flex; align-items: center; gap: 6px; border: 1px solid #343a40; background: #2b3035; color: #f1f3f5; border-radius: 7px; padding: 3px 8px 3px 5px; cursor: pointer; text-align: left; }
        #ta-pm-pick button:hover, #ta-pm-pick button.last { border-color: #f5c84c; } #ta-pm-pick kbd { font: 700 10px/1 ui-monospace, Menlo, monospace; border: 1px solid #6c757d; border-radius: 3px; padding: 2px 4px; color: #ced4da; }
        #ta-pm-pick i { font-style: normal; background: #000; color: #fff; border-radius: 9px; padding: 0 6px; font-weight: 800; font-size: 10px; } #ta-pm-pick .ta-pm-ico { width: 20px; height: 22px; }
        #ta-pm-pick .ta-pm-gl { color: #adb5bd; font-size: 11px; } #ta-pm-pick span { color: #ced4da; }
        #ta-pm-choose { position: fixed; left: 0; top: 0; z-index: 10008; transform-origin: 0 0; display: none; flex-direction: column; gap: 6px; width: 420px; background: #212529; color: #f1f3f5;
          border: 2px solid #f5c84c; border-radius: 12px; padding: 10px 12px 9px; box-shadow: 0 16px 40px rgba(0,0,0,.5); font: 12px/1.3 'Open Sans', system-ui, sans-serif; }
        #ta-pm-choose .ch { display: flex; flex-direction: column; gap: 1px; margin-bottom: 2px; } #ta-pm-choose .ch b { font-size: 14px; } #ta-pm-choose .ch span, #ta-pm-choose .cf span { color: #adb5bd; font-size: 11px; }
        #ta-pm-choose button[data-act="playpick"] { display: grid; grid-template-columns: auto 1fr; column-gap: 8px; align-items: center; text-align: left; border: 1px solid #495057; background: #2b3035; color: #f1f3f5; border-radius: 8px; padding: 7px 10px; cursor: pointer; }
        #ta-pm-choose button[data-act="playpick"] kbd { grid-row: span 2; font: 700 11px/1 ui-monospace, Menlo, monospace; border: 1px solid #6c757d; border-radius: 4px; padding: 3px 6px; color: #ced4da; }
        #ta-pm-choose button[data-act="playpick"] b { font-size: 13px; } #ta-pm-choose button[data-act="playpick"] span { color: #ced4da; font-size: 11px; } #ta-pm-choose button i { color: #ff8787; font-style: normal; }
        #ta-pm-choose button[data-act="playpick"]:hover { border-color: #f5c84c; } #ta-pm-choose button.on { border-color: #f5c84c; box-shadow: inset 3px 0 0 #f5c84c; }
        #ta-pm-choose .cf { display: flex; align-items: center; justify-content: space-between; margin-top: 2px; }
        #ta-pm-choose .cf button { border: 1px solid #6c757d; background: transparent; color: #ced4da; border-radius: 6px; padding: 3px 10px; font-size: 11px; cursor: pointer; }
        #ta-pm-view { position: fixed; left: 0; top: 0; z-index: 10004; transform-origin: 0 0; display: none; align-items: center; gap: 10px; background: #212529; color: #fff; border: 2px solid #63e6be;
          border-radius: 20px; padding: 4px 6px 4px 14px; font: 12px/1.2 'Open Sans', system-ui, sans-serif; box-shadow: 0 6px 16px rgba(0,0,0,.3); white-space: nowrap; max-width: 760px; }
        #ta-pm-view b { color: #63e6be; } #ta-pm-view .vt { color: #ced4da; overflow: hidden; text-overflow: ellipsis; max-width: 380px; }
        #ta-pm-view button { border: 1px solid #63e6be; border-radius: 14px; padding: 4px 9px; font: 700 11px/1 system-ui, sans-serif; background: transparent; color: #63e6be; cursor: pointer; }
        #ta-pm-side .ta-pm-band { position: absolute; z-index: 20; border: 2px dashed #4dabf7; background: rgba(77,171,247,.14); border-radius: 4px; pointer-events: none; }
        /* dry run (v0.21): the floating player, the step it stands on, the moving unit and the hit flash */
        #ta-pm-dry { position: fixed; left: 0; top: 0; z-index: 10006; transform-origin: 0 0; display: none; flex-direction: column; gap: 7px; width: 330px;
          background: #212529; color: #f1f3f5; border-radius: 12px; padding: 8px 10px 9px; box-shadow: 0 10px 30px rgba(0,0,0,.45); }
        #ta-pm-dry.dragging { cursor: grabbing; } #ta-pm-dry .dh { display: flex; align-items: center; gap: 7px; }
        #ta-pm-dry .dh .ta-pm-grip2 { color: #868e96; cursor: grab; font-size: 15px; user-select: none; touch-action: none; }
        #ta-pm-dry .dh b { font-size: 12px; letter-spacing: .06em; color: #63e6be; } #ta-pm-dry .dh .ff { letter-spacing: 0; color: #ffd43b; } #ta-pm-dry .dh .dn { font-size: 11px; color: #ced4da; flex: 1; }
        #ta-pm-dry button { border: 1px solid #495057; background: transparent; color: #f1f3f5; border-radius: 6px; height: 28px; min-width: 30px; padding: 0 6px;
          display: inline-flex; align-items: center; justify-content: center; gap: 4px; font-size: 12px; }
        #ta-pm-dry button:hover:not(:disabled) { border-color: #63e6be; } #ta-pm-dry button:disabled { opacity: .35; cursor: default; }
        #ta-pm-dry button.on { background: #63e6be; border-color: #63e6be; color: #0b3d2e; font-weight: 700; }
        #ta-pm-dry .db { display: flex; align-items: center; gap: 4px; } #ta-pm-dry .db .pp { width: 40px; height: 32px; background: #63e6be; border-color: #63e6be; color: #0b3d2e; }
        #ta-pm-dry .db .grow { flex: 1; } #ta-pm-dry .dx { border: 0 !important; color: #adb5bd !important; }
        #ta-pm-dry input[type=range] { width: 100%; margin: 0; accent-color: #63e6be; }
        #ta-pm-dry .ds { display: flex; align-items: center; gap: 3px; } #ta-pm-dry .ds button { min-width: 0; padding: 0 6px; height: 24px; font-size: 11px; }
        #ta-pm-dry .ds .sep { width: 1px; height: 18px; background: #495057; margin: 0 3px; }
        #ta-pm-dry .di { font-size: 11px; line-height: 15px; height: 30px; color: #ced4da; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; } #ta-pm-dry .di b { color: #fff; }
        #ta-pm-dry .di .x { color: #ffa8a8; font-weight: 700; } #ta-pm-dry .di .s { color: #868e96; }
        #ta-pm-dry .dt { display: flex; gap: 2px; height: 5px; } #ta-pm-dry .dt i { flex: 1; border-radius: 2px; background: #495057; }
        #ta-pm-dry .dt i.d { background: #63e6be; } #ta-pm-dry .dt i.bad { background: #fa5252; } #ta-pm-dry .dt i.sk { background: #343a40; }
        .ta-pm-sp.dry { outline: 3px solid #63e6be; outline-offset: 1px; transform: translateY(-5px); }
        .ta-pm-sp.dry::after { content: '▶'; position: absolute; top: -26px; left: 50%; transform: translateX(-50%); color: #63e6be; font-size: 11px; }
        #ta-pm-side .ta-pm-step.dry { box-shadow: inset 4px 0 0 #20c997; background: #e6fcf5; }
        #ta-pm-dryfx { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 9999; pointer-events: none; }
        #ta-pm-dryfx img { position: absolute; left: 0; top: 0; display: none; object-fit: contain; image-rendering: pixelated; filter: drop-shadow(0 4px 4px rgba(0,0,0,.45)); }
        #ta-pm-dryfx .fl { position: absolute; border-radius: 50%; border: 4px solid #ff6b6b; animation: ta-pm-dfl .45s ease-out both; }
        #ta-pm-dryfx .fl.fix { border-color: #69db7c; } #ta-pm-dryfx .fl.bad { border-color: #fa5252; border-style: dashed; } #ta-pm-dryfx .fl.oth { border-color: #f5c84c; }
        @keyframes ta-pm-dfl { 0% { transform: scale(.4); opacity: 1; } 100% { transform: scale(1.25); opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { #ta-pm-dryfx .fl { animation: none; opacity: .8; } }
      `;
      document.head.appendChild(st);
      dock = el('div', 'ta-pm-dock'); bar = el('div', 'ta-pm-bar'); side = el('div', 'ta-pm-side'); pin = el('div', 'ta-pm-pin'); toastEl = el('div', 'ta-pm-toast');
      // the bar and the list form one dock at the right edge of what you see (it follows
      // pinch-zoom and scrolling and keeps its size)
      hov = el('div', 'ta-pm-hov');
      dock.appendChild(toastEl); dock.appendChild(bar); dock.appendChild(side); dock.appendChild(hov);
      if (w.visualViewport) { w.visualViewport.addEventListener('resize', placeDock); w.visualViewport.addEventListener('scroll', placeDock); }
      w.addEventListener('resize', placeDock);
      overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      overlay.id = 'ta-pm-overlay';
      document.body.appendChild(overlay);
      layersEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      layersEl.id = 'ta-pm-layers';
      document.body.appendChild(layersEl);
      lmenu = el('div', 'ta-pm-lmenu');
      lmenu.addEventListener('click', onUiClick);
      lmenu.addEventListener('change', (e) => { const t = e.target; if (t && t.dataset && t.dataset.act === 'reachcounts') { OPTS.reachCounts = !!t.checked; saveOpts(); setChanged(); layerKey = null; drawLayers(); } });
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'contextmenu']) lmenu.addEventListener(t, (e) => e.stopPropagation());
      w.addEventListener('pointerdown', (e) => { if (S.lmenuOpen && !(e.target.closest && (e.target.closest('#ta-pm-lmenu') || e.target.closest('[data-act="layers"]')))) { S.lmenuOpen = false; renderLmenu(); } }, true);
      // our panels sit over the board: the game must not see these clicks
      note = el('div', 'ta-pm-note');
      radial = el('div', 'ta-pm-radial');
      // right-click a tile while planning: mark it (the game and the browser menu don't get that click)
      // by where the click is (on the board, not on our panels), not by which element gets it:
      // other layers (scripts, the game's own) may lie over the canvas
      const onBoard = (e) => S.phase === 'plan' && onBoardAt(e.clientX, e.clientY);
      w.addEventListener('pointermove', (e) => { mouseAt = [e.clientX, e.clientY]; }, { capture: true, passive: true });
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) w.addEventListener(t, (e) => { if (e.button === 2 && onBoard(e)) { e.stopPropagation(); e.stopImmediatePropagation(); } }, true);
      // a click on one of your units on the map (not blocked: the game gets it as usual): its steps in the list
      w.addEventListener('click', (e) => {
        if (S.phase !== 'plan' || e.button !== 0 || !onBoardAt(e.clientX, e.clientY)) return;
        if (S.mm) endMoveMode();
        const c = tileAtPoint(e.clientX, e.clientY);
        if (c) setTimeout(() => showUnitSteps(c, true), 0);
      }, true);
      w.addEventListener('pointerdown', (e) => { if (S.noteAt && S.noteMode === 'radial' && e.button === 0 && !(e.target.closest && e.target.closest('#ta-pm-radial'))) { S.noteAt = null; render(); } }, true);
      w.addEventListener('pointerdown', (e) => { if (S.pickAt && !(e.target.closest && e.target.closest('#ta-pm-pick'))) closePick(); }, true);
      w.addEventListener('contextmenu', (e) => {
        if (!onBoard(e)) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        const c = tileAtPoint(e.clientX, e.clientY);
        if (c && !(e.shiftKey && paintMark(c))) markTile(c);
      }, true);
      // Shift + right button held down over the map: the last sign on every tile it passes
      w.addEventListener('pointermove', (e) => { if ((e.buttons & 2) && e.shiftKey && S.lastMark && onBoard(e)) { const c = tileAtPoint(e.clientX, e.clientY); if (c) paintMark(c); } }, { capture: true, passive: true });
      setBg = el('div', 'ta-pm-setbg'); setBg.dataset.act = 'keys'; setBg.title = 'Close the settings';
      dryEl = el('div', 'ta-pm-dry'); dryEl.setAttribute('role', 'group'); dryEl.setAttribute('aria-label', 'Dry run');
      dryEl.addEventListener('input', (e) => { if (e.target && e.target.dataset && e.target.dataset.act === 'dryseek') drySeek(+e.target.value); });
      dryEl.addEventListener('pointerdown', startDryDrag);
      dryEl.addEventListener('change', () => renderDry());
      dryEl.addEventListener('dblclick', (e) => { if (e.target.closest('.dh .ta-pm-grip2')) { S.dryPos = null; saveUi(); placeDry(); } });
      setEl = el('div', 'ta-pm-set'); setEl.setAttribute('role', 'dialog'); setEl.setAttribute('aria-label', 'Plan Mode settings');
      const onUiChange = (e) => {
        const t = e.target;
        if (t && t.dataset && t.dataset.act === 'reactstyle') { OPTS.reactStyle = t.value; saveOpts(); renderBar(); setChanged(); }
        if (t && t.dataset && t.dataset.act === 'cleanunits' && CLEAN_UNITS.some(([k]) => k === t.value)) { OPTS.cleanUnits = t.value; saveOpts(); renderBar(); try { A.repaint(); } catch (er) { /* ignore */ } setChanged(); }
        // the default outcome to start with: saved, and used right away too
        if (t && t.dataset && t.dataset.act === 'layout' && LAYOUTS.some(([k]) => k === t.value)) { OPTS.layout = t.value; saveOpts(); dockKey = null; hovHide(); render(); setChanged(); }
        if (t && t.dataset && t.dataset.act === 'spinetop' && SPINE_TOPS.some(([k]) => k === t.value)) { OPTS.spineTop = t.value; saveOpts(); hovHide(); render(); setChanged(); }
        if (t && t.dataset && t.dataset.act === 'startpolicy' && POLICIES.some(([k]) => k === t.value)) { OPTS.startPolicy = t.value; saveOpts(); setPolicy(t.value); setChanged(); }
        if (t && t.dataset && t.dataset.act === 'redomode' && REDO_MODES.some(([k]) => k === t.value)) { OPTS.redoMode = t.value; saveOpts(); setChanged(); }
      };
      dock.addEventListener('change', onUiChange); setEl.addEventListener('change', onUiChange);
      treeEl = el('div', 'ta-pm-tree');
      for (const root of [dock, pin, note, treeEl, setEl, setBg, dryEl, radial]) {
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel', 'dblclick']) root.addEventListener(t, (e) => e.stopPropagation());
        root.addEventListener('click', onUiClick);
      }
      bar.addEventListener('pointerdown', startDockDrag);
      bar.addEventListener('dblclick', (e) => { if (e.target.closest('.ta-pm-grip2')) resetDock(); });
      side.addEventListener('dragstart', (e) => { const it = e.target.closest && e.target.closest('[data-step]'); if (!it || S.ins) return; S.drag = +it.dataset.step; try { e.dataTransfer.setData('text/plain', it.dataset.step); e.dataTransfer.effectAllowed = 'move'; } catch (er) { /* ignore */ } });
      side.addEventListener('dragover', (e) => { if (S.drag != null) dragScroll(e.clientY); const it = e.target.closest && e.target.closest('[data-step]'); if (S.drag == null || !it) return; e.preventDefault();
        side.querySelectorAll('.drop,.dropb').forEach((x) => x.classList.remove('drop', 'dropb')); it.classList.add(+it.dataset.step > S.drag ? 'dropb' : 'drop'); });
      side.addEventListener('dragleave', (e) => { const it = e.target.closest && e.target.closest('[data-step]'); if (it) it.classList.remove('drop', 'dropb'); });
      side.addEventListener('drop', (e) => { const it = e.target.closest && e.target.closest('[data-step]'); const from = S.drag; S.drag = null; if (from == null || !it) return; e.preventDefault();
        const to = +it.dataset.step; if (to !== from) dropBlock(from, to); else render(); });
      side.addEventListener('mouseover', (e) => { const it = e.target.closest && e.target.closest('[data-step]'); const h = it && (S.phase === 'plan' || S.phase === 'play') && !it.dataset.fold ? +it.dataset.step : null; if (h !== S.hover) { S.hover = h; drawOverlay(); markDeps(); } });
      side.addEventListener('mouseleave', () => { if (S.hover != null) { S.hover = null; drawOverlay(); markDeps(); } });
      // the shelf: drag with the grip, hold for move mode; the hover card; the wheel scrolls it sideways
      side.addEventListener('pointerdown', shelfDown);
      dock.addEventListener('mouseover', hovOver);
      dock.addEventListener('mouseleave', () => { clearTimeout(hovT); hovT = setTimeout(hovHide, 250); });
      side.addEventListener('wheel', (e) => { const sc = shelfMode() && e.target.closest && e.target.closest('.ta-pm-shelf'); if (!sc || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; sc.scrollLeft += e.deltaY; e.preventDefault(); }, { passive: false });
      // the click that ends a drag isn't a click on what's under it
      w.addEventListener('click', (e) => { if (sdJust && Date.now() - sdJust < 80 && e.target.closest && e.target.closest('#ta-pm-dock')) { sdJust = 0; e.stopPropagation(); e.preventDefault(); } }, true);
      side.addEventListener('dragend', () => { S.drag = null; side.querySelectorAll('.drop,.dropb').forEach((x) => x.classList.remove('drop', 'dropb')); if (sideLater) renderSide(); });
      render();
      loop();
    }
    let mouseAt = null;
    function onBoardAt(x, y) {
      const cv = A.board();
      if (!cv || x == null) return false;
      const r = cv.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
      const t = document.elementFromPoint(x, y);
      return !(t && t.closest && t.closest('#ta-pm-dock, #ta-pm-pin, #ta-pm-note, #ta-pm-toast, #ta-pm-radial'));
    }
    // the mark key: the tile under the mouse
    function markUnderMouse() {
      const c = mouseAt && onBoardAt(mouseAt[0], mouseAt[1]) ? tileAtPoint(mouseAt[0], mouseAt[1]) : null;
      if (c) markTile(c); else toast('Point at a tile on the map, then press ' + keyLabel('mark'));
    }
    function noteUnderMouse() {
      const c = mouseAt && onBoardAt(mouseAt[0], mouseAt[1]) ? tileAtPoint(mouseAt[0], mouseAt[1]) : null;
      if (c) noteTile(c); else toast('Point at a tile on the map, then press ' + keyLabel('note'));
    }
    function el(tag, id) { const e = document.createElement(tag); e.id = id; e.className = 'ta-pm'; document.body.appendChild(e); return e; }
    // ---- reactions: your unit's own picture (its skin) with an expression for the result ----
    // The game's sprite (from the unit pictures): a soldier-like head is cropped, and a plain face
    // (skin-coloured, two black eyes, a black mouth) gets eyes / mouth for the result; everything else
    // keeps its picture as it is. Effects around it (sparkles, a sweat drop, smoke + a plaster) work on any unit.
    const RX = new Map();   // ikey|type -> { src, face } (or 'busy')
    const TONES = [[250, 240, 180], [230, 200, 130], [241, 194, 125], [226, 163, 105], [224, 172, 105], [210, 145, 88], [198, 134, 66], [186, 113, 55], [141, 85, 36], [132, 71, 30]];   // the game's 5 face tones
    const skinPx = (r, g, b, a) => a > 0 && ((r > 200 && g > 170 && b < 205 && r - b > 40) || TONES.some((t) => Math.abs(t[0] - r) + Math.abs(t[1] - g) + Math.abs(t[2] - b) <= 24));
    const blackPx = (r, g, b, a) => a > 0 && r + g + b < 90;
    function reactSrc(ik, type, head) {
      const key = ik + '|' + type + (head ? '|h' : ''), have = RX.get(key);
      if (have && have !== 'busy') return have;
      const src = ik && ICONS.get(ik);
      if (!src) return null;
      if (have === 'busy') return { src, face: false, raw: true };
      RX.set(key, 'busy');
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let out = { src, face: false, raw: true };
        try { out = makeReaction(img, type, head) || out; } catch (e) { /* a picture we can't read: shown as it is */ }
        RX.set(key, out);
        if (S.phase !== 'off') { renderBar(); renderSide(); }
        if (reactEl && reactEl.dataset.key === key) fillReaction();
      };
      img.onerror = () => RX.set(key, { src, face: false, raw: true });
      img.src = src;
      return { src, face: false, raw: true };
    }
    function makeReaction(img, type, head) {
      const W0 = img.naturalWidth, H0 = img.naturalHeight;
      if (!W0 || !H0) return null;
      const cv = document.createElement('canvas'); cv.width = W0; cv.height = H0;
      const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
      const id = cx.getImageData(0, 0, W0, H0), d = id.data;   // throws for a picture from another site without CORS
      const P = (x, y) => { const i = (y * W0 + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
      // art pixel size: the biggest block size (4..1) the picture is made of
      // (the blocks may start at any offset: try them all)
      let ps = 1, ox = 0, oy = 0;
      const blocksOk = (q, ox0, oy0) => {
        for (let y = oy0; y + q <= H0; y += q) for (let x = ox0; x + q <= W0; x += q) {
          const c0 = P(x, y).join();
          for (let yy = 0; yy < q; yy++) for (let xx = 0; xx < q; xx++) if (P(x + xx, y + yy).join() !== c0) return false;
        }
        // what's left at the edges must be empty
        for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) if ((x < ox0 || y < oy0 || x >= ox0 + Math.floor((W0 - ox0) / q) * q || y >= oy0 + Math.floor((H0 - oy0) / q) * q) && P(x, y)[3] > 0) return false;
        return true;
      };
      found: for (const q of [4, 3, 2]) for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) if (blocksOk(q, a, b)) { ps = q; ox = a; oy = b; break found; }
      const gw = Math.floor((W0 - ox) / ps), gh = Math.floor((H0 - oy) / ps);
      const G = []; for (let y = 0; y < gh; y++) { G.push([]); for (let x = 0; x < gw; x++) G[y].push(P(ox + x * ps, oy + y * ps)); }
      // the picture's bounds
      let bx0 = gw, by0 = gh, bx1 = -1, by1 = -1;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (G[y][x][3] > 0) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
      if (bx1 < 0) return null;
      // a plain face: the skin-coloured area in the upper part, with two eyes and a mouth inside
      let fx0 = gw, fy0 = gh, fx1 = -1, fy1 = -1, n = 0;
      const top = by0 + Math.ceil((by1 - by0) * 0.65);
      for (let y = by0; y <= top; y++) for (let x = bx0; x <= bx1; x++) if (skinPx(...G[y][x])) { n++; fx0 = Math.min(fx0, x); fx1 = Math.max(fx1, x); fy0 = Math.min(fy0, y); fy1 = Math.max(fy1, y); }
      let face = null;
      if (n >= 12 && fy1 - fy0 >= 2 && fx1 - fx0 >= 5) {
        const inside = (x, y) => { let l = false, r = false; for (let i = x - 1; i >= fx0; i--) if (skinPx(...G[y][i])) { l = true; break; } for (let i = x + 1; i <= fx1; i++) if (skinPx(...G[y][i])) { r = true; break; } return l && r; };
        const blobs = (y0, y1) => { const out = []; for (let y = y0; y <= y1; y++) { let run = null; for (let x = fx0; x <= fx1 + 1; x++) { const b = x <= fx1 && blackPx(...G[y][x]) && inside(x, y); if (b && !run) run = { y, x0: x, x1: x }; else if (b) run.x1 = x; else if (run) { out.push(run); run = null; } } } return out; };
        // the eyes: the first row with black inside the face; the mouth: below it
        let ey = -1; for (let y = fy0; y <= fy1 && ey < 0; y++) if (blobs(y, y).length) ey = y;
        const eyes = ey < 0 ? [] : blobs(ey, ey), mouth = ey < 0 ? [] : blobs(ey + 1, fy1);
        if (eyes.length === 2 && eyes[0].y === eyes[1].y && eyes.every((e) => e.x1 - e.x0 <= 1) && mouth.length === 1 && mouth[0].x1 - mouth[0].x0 <= 3) face = { eyes, m: mouth[0] };
      }
      // crop: a face = the head (top to the chin); a soldier without a plain face (skull, mask, ...): its top part
      const cy1 = face ? Math.min(by1, fy1 + 1) : head ? by0 + Math.round((by1 - by0) * 0.45) : by1;
      let cx0 = gw, cx1 = -1; for (let y = by0; y <= cy1; y++) for (let x = bx0; x <= bx1; x++) if (G[y][x][3] > 0) { cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x); }
      if (face) {
        const skin = G[face.eyes[0].y][Math.max(fx0, face.eyes[0].x0 - 1)], lowSkin = G[face.m.y][Math.max(fx0, face.m.x0 - 1)];
        const K = [0, 0, 0, 255];
        const okSkin = (x, y) => x >= fx0 && x <= fx1 && y >= fy0 && y <= fy1 && (skinPx(...G[y][x]) || blackPx(...G[y][x]));
        const put = (x, y, c) => { if (okSkin(x, y)) G[y][x] = c; };
        const { eyes, m } = face, mx0 = m.x0, mx1 = m.x1, my = m.y;
        const clearMouth = () => { for (let x = mx0; x <= mx1; x++) put(x, my, lowSkin); };
        if (type === 'best') { clearMouth(); put(mx0 - 1, my, K); put(mx1 + 1, my, K); for (let x = mx0; x <= mx1; x++) put(x, my + 1, K); }
        else if (type === 'cautious') {
          for (const e of eyes) { for (let x = e.x0; x <= e.x1; x++) put(x, e.y, skin); for (let x = e.x0; x <= e.x1; x++) put(x + 1, e.y, K); }
          clearMouth(); put(mx0 - 1, my + 1, K); put(mx0, my, K); put(mx1, my + 1, K); put(mx1 + 1, my, K);
        } else if (type === 'worst') {
          for (const e of eyes) { put(e.x0 - 1, e.y, K); put(e.x1, e.y, K); }
          clearMouth(); for (let x = mx0; x <= mx1; x++) put(x, my, K); put(mx0 - 1, my + 1, K); put(mx1 + 1, my + 1, K);
        }
      }
      const ow = cx1 - cx0 + 1, oh = cy1 - by0 + 1, o = document.createElement('canvas');
      o.width = ow * ps; o.height = oh * ps;
      const oc = o.getContext('2d'), od = oc.createImageData(o.width, o.height);
      for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) { const c = G[by0 + Math.floor(y / ps)][cx0 + Math.floor(x / ps)], i = (y * o.width + x) * 4; od.data[i] = c[0]; od.data[i + 1] = c[1]; od.data[i + 2] = c[2]; od.data[i + 3] = c[3]; }
      oc.putImageData(od, 0, 0);
      return { src: o.toDataURL(), face: !!face, raw: false, w: ow, h: oh };
    }
    // the face that reacts: your own soldier (your skin), whichever unit attacked: a soldier of yours on
    // the map, else the game's Soldier (Basic) picture for you
    let myFace = null;
    function myFaceKey() {
      const me = A.thisPlayer();
      if (me == null) return null;
      const pi = A.playerIndex(me);
      if (myFace && myFace.pi === pi && ICONS.has(myFace.k)) return myFace.k;
      const keys = Array.from(ICONS.keys()).filter((k) => k.split('|')[1] === String(pi));
      let k = keys.find((x) => /^Soldier \(Basic\)\|/.test(x)) || keys.find((x) => /^Soldier/.test(x));
      if (!k) {
        try {
          const list = fn(g, 'getUnit') ? g.getUnit() : (g.unit || []);
          const u = list.find((x) => get(x, 'title') === 'Soldier (Basic)') || list.find((x) => /^Soldier/.test(get(x, 'title') || ''));
          if (u) {
            const im = u.getImage(me, 0), src = im ? (im.tagName === 'IMG' ? im.src : (fn(im, 'toDataURL') ? im.toDataURL() : null)) : null;
            if (src) { k = get(u, 'title') + '|' + pi + '|0'; ICONS.set(k, src); }
          }
        } catch (e) { k = null; }
      }
      myFace = k ? { pi, k } : null;
      return k || null;
    }
    // what your soldier says: a few for each type, one per step (stays the same for that step)
    const SAY = {
      best: ['Lucky shot!', 'Bullseye!', 'Jackpot!', 'What a hit!'],
      likely: ['As expected', 'By the book', 'As planned', 'Steady'],
      cautious: ['Close call', 'Phew…', 'That was tight', 'Hm, okay'],
      worst: ['Rough luck', 'Ouch!', 'Not today', 'That hurt'],
    };
    const sayFor = (type, id) => { const l = SAY[type] || SAY.likely; let h = 0; for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return l[h % l.length]; };
    // effects around the picture, on a 16×16 grid over it (pixel style)
    const FX = {
      best: '<path d="M0 1h1v1H0zM-1 2h3v1h-3zM0 3h1v1H0z" fill="#ffd43b"/><path d="M15 -1h1v1h-1zM14 0h3v1h-3zM15 1h1v1h-1z" fill="#ffd43b"/><path d="M0 2h1v1H0zM15 0h1v1h-1z" fill="#fff"/><path d="M16 6h1v1h-1z" fill="#ffd43b"/>',
      likely: '',
      cautious: '<path d="M16 4h1v1h-1zM15.5 5h2v2h-2z" fill="#74c0fc"/><path d="M16 5h1v1h-1z" fill="#e7f5ff"/><path d="M15.5 7h2v1h-2z" fill="#339af0"/>',
      worst: '<path d="M1 -2h2v1H1zM0 -1h4v1H0zM13 -3h2v1h-2zM12 -2h3v1h-3z" fill="#adb5bd"/><path d="M11 1h3v1h-3zM12 0h1v3h-1z" fill="#1d2126"/><path d="M11.4 1.2h2.2v.6h-2.2zM12.2 .4h.6v2.2h-.6z" fill="#fff"/>',
    };
    function faceHTML(ik, type, size, title) {
      const mine = myFaceKey(), key = mine || ik;
      const r = key ? reactSrc(key, type, !!mine) : null;
      const img = r ? `<img src="${esc(r.src)}" alt="">` : `<span class="ta-pm-ico none" style="width:${size}px;height:${size}px;line-height:${size}px">${esc((title || '?').slice(0, 2))}</span>`;
      return `<span class="ta-pm-face" style="width:${size}px;height:${size}px">${img}<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${FX[type] || ''}</svg></span>`;
    }
    // the checklist chip: your unit reacting + the name + the target's health now
    function reactChip(st, lk) {
      const ty = typeOf(lk.foe), hp = st.real ? (st.kind === 'fix' ? st.real.foe : st.real.foe) : null;
      const tip = `The real result, against the odds it had: ${TYPE_NAME[ty]}` + (lk.foe.label !== TYPE_NAME[ty] ? ` (${lk.foe.label})` : '') + ` · ${pc(lk.foe.p)} for exactly ${hp}` +
        (lk.own ? ` · your unit: ${TYPE_NAME[typeOf(lk.own)]} (${pc(lk.own.p)})` : '');
      return `<span class="ta-pm-rx t-${ty}" title="${esc(tip)}">${faceHTML(st.aI, ty, 20, st.aTitle)}<b>${esc(sayFor(ty, st.id))}</b></span>`;
    }
    // the pop-up for a Best / Worst result (setting): a banner at the top of the screen, a bubble next to
    // the panel, or a tiny see-through float over your unit. Likely / Cautious: none. Never takes clicks.
    let reactEl = null, reactShow = null, reactTimers = [];
    const SPARK = '<svg class="ta-pm-spk" viewBox="0 0 5 5" shape-rendering="crispEdges" aria-hidden="true"><path d="M2 0h1v5H2zM0 2h5v1H0z" fill="#ffd43b"/><path d="M2 2h1v1H2z" fill="#fff"/></svg>';
    function showReaction(st, styleOverride) {
      const style = styleOverride || OPTS.reactStyle, ty = typeOf(st.luck && st.luck.foe);
      if (style === 'off' || (ty !== 'best' && ty !== 'worst')) return false;
      if (!reactEl) { reactEl = document.createElement('div'); reactEl.id = 'ta-pm-react'; }
      const parent = style === 'dock' ? dock : document.body;
      if (parent && reactEl.parentNode !== parent) parent.appendChild(reactEl);
      reactTimers.forEach(clearTimeout); reactTimers = [];
      reactShow = { st, ty, style };
      reactEl.style.transform = '';   // placeReaction sets it again (banner, float); docked: none
      const fk = myFaceKey(); reactEl.dataset.key = fk ? fk + '|' + ty + '|h' : st.aI + '|' + ty;
      fillReaction();
      const cls = 'ta-pm rs-' + style + ' t-' + ty;
      reactEl.className = cls; void reactEl.offsetWidth; reactEl.className = cls + ' on';
      reactEl.style.display = 'block'; placeReaction();
      const ms = style === 'float' ? 1750 : 3450;
      reactTimers.push(setTimeout(() => { reactEl.style.display = 'none'; reactShow = null; }, ms));
      return true;
    }
    function fillReaction() {
      if (!reactEl || !reactShow) return;
      const { st, ty, style } = reactShow;
      let sub = '';
      if (style !== 'float' && /^preview/.test(st.id || '')) sub = 'preview';
      else if (style !== 'float' && S.follow && st.id) {
        const k = S.follow.steps.findIndex((x) => x.id === st.id), g = k < 0 ? -1 : groupsOf(S.follow.steps).findIndex((r) => r.includes(k));
        sub = (g >= 0 ? 'step ' + (g + 1) + ' · ' : '') + esc(st.aTitle || 'your unit') + ' → ' + esc(st.dTitle || 'target');
      } else if (style !== 'float') sub = 'preview';
      const deco = style === 'float' ? '' : ty === 'best' ? SPARK.replace('class="ta-pm-spk"', 'class="ta-pm-spk" style="left:-9px;top:-9px"') + SPARK.replace('class="ta-pm-spk"', 'class="ta-pm-spk" style="right:12px;top:-11px;animation-delay:.45s"') :
        '<span class="ta-pm-puf" style="left:8px;top:-9px"></span><span class="ta-pm-puf" style="left:24px;top:-13px;animation-delay:.6s"></span>';
      reactEl.innerHTML = `<div class="ta-pm-ri"><div class="ta-pm-bub">${faceHTML(st.aI, ty, style === 'float' ? 26 : style === 'banner' ? 28 : 34, st.aTitle)}` +
        `<span class="ta-pm-say"><b>${esc(sayFor(ty, st.id))}</b>${sub ? `<i>${sub}</i>` : ''}</span>${deco}</div></div>`;
    }
    function placeReaction() {
      if (!reactEl || !reactShow || reactEl.style.display === 'none') return;
      const style = reactShow.style;
      if (style === 'dock') return;   // inside the panel's dock: it moves and scales with it
      if (style === 'banner') {
        // the top edge of what you see, centred over the map (left of the panel); keeps its size when zoomed in
        const vv = w.visualViewport, sc = vv ? vv.scale || 1 : 1, v = viewArea(), top = vv ? vv.offsetTop : 0;
        const wd = reactEl.offsetWidth / sc;
        reactEl.style.transform = `translate(${Math.round((v.L + v.R) / 2 - wd / 2)}px, ${top}px) scale(${1 / sc})`;
        return;
      }
      const st = reactShow.st, c = at(st.x1, st.y1) || at(st.x2, st.y2);
      if (!c) return;
      const r = A.screenRect(c);   // over the unit: it zooms with the map
      reactEl.style.transform = `translate(${Math.round((r.left + r.right) / 2 - reactEl.offsetWidth / 2)}px, ${Math.round(r.top + (r.bottom - r.top) * 0.1 - reactEl.offsetHeight)}px)`;
    }
    // Try it (settings): a made-up Best, then Worst, in the chosen style
    let previewN = 0;
    function previewReaction() {
      const me = A.thisPlayer(), v = viewArea(), own = A.coords().filter((c) => A.has(c) && A.ud(c).player === me);
      const inView = (c) => { const r = A.screenRect(c), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2; return x > v.L + 40 && x < v.R - 40 && y > v.T + 60 && y < v.B - 20; };
      const mine = own.find(inView) || own[0];   // a unit you can see
      const ty = previewN++ % 2 ? 'worst' : 'best';
      const st = { id: 'preview' + previewN, aI: mine ? iconKey(mine) : null, aTitle: mine ? titleOf(mine) : '', x1: mine ? A.X(mine) : 0, y1: mine ? A.Y(mine) : 0, luck: { foe: { type: ty } } };
      if (!showReaction(st, OPTS.reactStyle === 'off' ? 'dock' : OPTS.reactStyle)) toast('Pick a style first');
      if (mine && OPTS.reactStyle === 'float') showSteps([st], true);
    }

    let toastTimer = null;
    function toast(msg) {
      if (!toastEl) { console.log(TAG, msg); return; }
      toastEl.textContent = msg; toastEl.style.display = 'block';
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 2600);
    }

    const ICON = {
      buildEnd: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13l6-6"/><path d="M7 5l4 4 2-2-4-4z" fill="currentColor"/><path d="M14 17h7M18 14l3 3-3 3"/><path d="M14 5h3"/></svg>',
      dry: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" stroke-dasharray="3 2.2"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></svg>',
      pencil: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/></svg>',
      undo: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg>',
      play: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l14 8-14 8z"/></svg>',
      dice: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/></svg>',
      redo: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/></svg>',
      restart: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
      x: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9"/></svg>',
      warn: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l10.5 18.5H1.5z" fill="#f08c00"/><path d="M12 9.5v5M12 17.5v.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
      pause: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
      resume: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
      redoStep: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 11-2.3-5.6"/><path d="M20 4v5h-5"/></svg>',
      branch: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-11.5 7"/></svg>',
      pin: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6.5a2.5 2.5 0 010 5z"/></svg>',
      eye: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
      box: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="13" height="13" rx="1" stroke-dasharray="3 2.6"/><path d="M13 13l8 3.2-3.4 1.4-1.4 3.4z" fill="currentColor"/></svg>',
      layers: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/></svg>',
      eyeOff: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>',
      flask: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 001.3 2h12.4a1.5 1.5 0 001.3-2L14 9V3"/><path d="M7.5 15h9"/></svg>',
      warnRed: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l10.5 18.5H1.5z" fill="#e03131"/><path d="M12 9.5v5M12 17.5v.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
    };
    const codeLabel = (k) => { let m; if (!k) return '–'; if ((m = /^Key(.)$/.exec(k))) return m[1]; if ((m = /^Digit(.)$/.exec(k))) return m[1];
      return { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Space: 'Space' }[k] || k; };
    const keyLabel = (a) => codeLabel(S.keys[a || 'plan']);
    const pc = (p) => Math.round((p || 0) * 100) + ' %';
    // a result that always happens (e.g. two mines, RC units or drones blowing each other up): no % shown
    const sure = (r) => !!r && (r.pFoe || 0) >= 0.995 && (r.plainOwn || (r.pOwn || 0) >= 0.995);
    const xy = (x, y) => x + ',' + y;

    function stepWhat(st) {
      if (st.kind === 'move') return `${esc(st.aTitle || 'Unit')} ⇢ ${xy(st.x2, st.y2)}`;
      if (st.kind === 'retreat') return `${esc(st.aTitle || 'Unit')} ⇢ ${xy(st.x2, st.y2)} (retreat)`;
      if (st.kind === 'capture') return `${esc(st.aTitle || 'Unit')} captures ${xy(st.x1, st.y1)}`;
      if (st.kind === 'heal') return `${esc(st.aTitle || 'Unit')} heals on ${xy(st.x1, st.y1)}`;
      if (st.kind === 'build') return `Build ${esc(st.aTitle || 'a unit')} on ${xy(st.x1, st.y1)}`;
      if (st.kind === 'fix') return `${esc(st.aTitle || 'Unit')} fixes ${esc(st.dTitle || 'unit')}`;
      return `${esc(st.aTitle || 'Unit')} → ${esc(st.dTitle || 'enemy')}`;
    }
    function stepRes(st, r) {
      if (st.kind === 'move' || st.kind === 'retreat') return '<span>move only</span>';
      if (st.kind === 'capture') return '<span>capture</span>';
      if (st.kind === 'heal' || st.kind === 'build') return st.note ? `<span>${esc(st.note)}</span>` : '';
      if (!r) return '';
      const cF = st.dC || '#c92a2a', cA = st.aC || '#1c64ad';
      const dark = (c) => `color:${c};filter:brightness(.75)`;
      const sp = (p) => (sure(r) ? '' : `<span>${pc(p)}</span>`);
      if (r.kind === 'fix') return `<span style="${dark(cF)}"><b>${esc(st.dTitle)} ${r.hD} → ${r.chosenFoe}</b></span>${sp(r.pFoe)}`;
      let s = `<span style="${dark(cF)}"><b>${r.hD} → ${r.chosenFoe}</b></span>${sp(r.pFoe)}`;
      if (!r.plainOwn) s += `<span style="${dark(cA)}"><b>you ${r.hA} → ${r.chosenOwn}</b></span>${sp(r.pOwn)}`;
      if (sure(r)) s += '<span title="This result always happens">always</span>';
      if (r.wound) s += `<span>wound +${r.wound}</span>`;
      const hit = (r.splash || []).filter((x) => x.to < x.from);
      if (hit.length) {
        const gone = hit.filter((x) => x.to === 0 && !x.mine).length, mineHit = hit.filter((x) => x.mine).length;
        s += `<span title="${esc(hit.map((x) => x.title + ' ' + x.from + ' → ' + x.to + (x.mine ? ' (yours)' : '')).join(', '))}">splash ${hit.length}` +
          (gone ? ` · ${gone} destroyed` : '') + (mineHit ? ` · <b style="color:#c92a2a">${mineHit} yours</b>` : '') + '</span>';
      }
      return s;
    }
    const polName = (p) => (POLICIES.find((x) => x[0] === p) || POLICIES[0])[1];
    const GLYPH = { move: '⇢', retreat: '↩', attack: '⚔', fix: '✚', capture: '⚑', heal: '♥', build: '⚒' };
    const KIND = { move: 'Move', retreat: 'Retreat', attack: 'Attack', fix: 'Fix', capture: 'Capture', heal: 'Heal', build: 'Build' };
    function icon(key, title) {
      const src = key && ICONS.get(key);
      return src ? `<img class="ta-pm-ico" src="${esc(src)}" alt="${esc(title || '')}">` : `<span class="ta-pm-ico none">${esc((title || '?').slice(0, 2))}</span>`;
    }
    // a row as pictures: the unit, what it does, and the unit it does it to
    function rowIcons(list) {
      let h = icon(list[0].aI, list[0].aTitle);
      for (const st of list) h += `<span class="ta-pm-gl">${GLYPH[st.kind] || ''}</span>` + (isAct(st) ? icon(st.dI, st.dTitle) : '');
      return `<span class="ta-pm-icons">${h}</span>`;
    }
    const rowWhat = (list) => list.map((st, k) => (k ? KIND[st.kind].toLowerCase() : KIND[st.kind])).join(' + ');
    const rowTitle = (list) => list.map((st) => stepWhat(st) + (st.kind === 'move' || st.kind === 'retreat' ? '' : ' (from ' + xy(st.x1, st.y1) + ')')).join('  ·  ');

    const keysBtn = () => `<button type="button" class="ta-pm-key${S.keysOpen ? ' wait' : ''}" data-act="keys" title="Settings and hotkeys" style="display:flex;align-items:center;padding:2px 5px">${SICON.gear}</button>`;
    // the settings (v0.20.1): a window in the middle of the screen; the gear (or Esc, or a click beside it) closes it
    let setEl = null, setBg = null;
    function renderSettings() {
      if (!setEl) return;
      const on = !!S.keysOpen;
      setBg.style.display = on ? 'block' : 'none';
      setEl.style.display = on ? 'flex' : 'none';
      if (on) setEl.innerHTML = settingsHTML(); else setEl.innerHTML = '';
    }
    function settingsHTML() {
      const opt = (o) => (OPT_NAMES[o] ? `<label class="ta-pm-kchk"><input type="checkbox" data-act="opt" data-o="${o}" ${OPTS[o] ? 'checked' : ''}><span>${OPT_NAMES[o]}</span></label>` : '');
      const sel = (act, list, cur, tip) => `<select data-act="${act}" class="ta-pm-ksel"${tip ? ` title="${esc(tip)}"` : ''}>${list.map(([k, n]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
      const row = (label, ctrl, tip) => `<div class="ta-pm-krow"><span${tip ? ` title="${esc(tip)}"` : ''}>${label}</span>${ctrl}</div>`;
      const planOpts = ['moveAttack', 'attackRetreat', 'healBuild'], lookOpts = Object.keys(OPT_NAMES).filter((o) => !planOpts.includes(o));
      return `<div class="ta-pm-keys"><div class="ta-pm-khead"><b>Plan Mode · settings</b><span class="ta-pm-kver">v${VERSION}</span><button type="button" class="ta-pm-kx" data-act="keys" aria-label="Close settings" title="Close (Esc)">${ICON.x}</button></div>` +
        `<div class="ta-pm-kbody">` +
        `<section class="ta-pm-kcard"><h4>Planning</h4>${planOpts.map(opt).join('')}` +
          row('Default outcome at the start of a turn', sel('startpolicy', POLICIES, OPTS.startPolicy), 'The outcome every attack / fix gets unless you pick one, at the start of each turn (the faces in the panel change it for now)') +
          row('Redoing a step', sel('redomode', REDO_MODES, OPTS.redoMode), 'When you redo a step and the same unit has later steps (move 1, attack 3, retreat 18)') + `</section>` +
        `<section class="ta-pm-kcard ta-pm-khk"><h4>Hotkeys</h4>${Object.keys(DEFAULT_KEYS).map((a) => row(KEY_NAMES[a],
          `<button type="button" class="ta-pm-key${S.rebinding === a ? ' wait' : ''}" data-act="rebind" data-k="${a}">${S.rebinding === a ? 'press a key' : keyLabel(a) || '–'}</button>`)).join('')}` +
          `<div class="ta-pm-khint" style="margin-top:6px"><b>While the mouse is on a step</b> (shelf spine or list row; these may share keys with the ones above)</div>` +
          `${Object.keys(DEFAULT_HKEYS).map((a) => row(HKEY_NAMES[a], `<button type="button" class="ta-pm-key${S.hrebinding === a ? ' wait' : ''}" data-act="hrebind" data-k="${a}">${S.hrebinding === a ? 'press a key' : codeLabel(S.hkeys[a]) || '–'}</button>`)).join('')}` +
          '<div class="ta-pm-khint">Click a key, then press the new one (Esc: keep it). Keys by their place on the keyboard.</div></section>' +
        `<section class="ta-pm-kcard"><h4>Look</h4>` +
          row('Layout', sel('layout', LAYOUTS, OPTS.layout), 'The shelf: the plan as a row of steps under the board; the list: the plan beside it') +
          row('Size of the panels', `<span class="ta-pm-size"><button type="button" class="ta-pm-key" data-act="size" data-d="-1" title="Smaller" ${uiK() <= SCALES[0] ? 'disabled' : ''}>−</button>` +
            `<b>${Math.round(uiK() * 100)} %</b><button type="button" class="ta-pm-key" data-act="size" data-d="1" title="Bigger" ${uiK() >= SCALES[SCALES.length - 1] ? 'disabled' : ''}>+</button></span>`) +
          row('Spine tops (shelf)', sel('spinetop', SPINE_TOPS, OPTS.spineTop), 'What shows what a step does: a shape on top of the spine (by unit and action), the small symbol sticker on the unit, or both') +
          row('Units in the clean view', sel('cleanunits', CLEAN_UNITS, OPTS.cleanUnits), `How your units look while the plan is hidden (${keyLabel('peek')} / the eye)`) +
          row('Pop-up for Best / Worst', `<span class="ta-pm-kpair">${sel('reactstyle', REACT_STYLES, OPTS.reactStyle)}<button type="button" class="ta-pm-key" data-act="reacttry" title="Show a Best, then a Worst">Try it</button></span>`) +
          lookOpts.map(opt).join('') + `</section>` +
        `<section class="ta-pm-kcard ta-pm-kdanger"><h4>Start over</h4>` +
          row(S.resetAsk ? '<b>Really?</b> All plans, the checklist and the undo history of this turn go (marks stay)' : 'Reset: delete every plan and the checklist of this turn',
            S.resetAsk ? `<span class="ta-pm-kpair"><button type="button" class="ta-pm-key wait" data-act="reset">Yes, reset</button><button type="button" class="ta-pm-key" data-act="resetno">No</button></span>` :
              `<button type="button" class="ta-pm-key" data-act="reset" title="A hard reset when the plans got mixed up. Nothing is sent; the real board stays as it is">Reset…</button>`) + `</section>` +
        `</div></div>`;
    }
    function renderBar() {
      if (!bar) return;
      if (dock) dock.classList.toggle('shelf', shelfMode());
      if (shelfMode()) return renderBarShelf();
      const kb = (a) => `<kbd>${keyLabel(a)}</kbd>`;
      const grip = `<span class="ta-pm-grip2" title="Drag to move the panel (double-click: back to the top-right corner)">⠿</span>`;
      const eyeBtn = `<button type="button" class="ta-pm-btn sq${S.clean ? ' main' : ''}" data-act="clean" title="${S.clean ? 'Show the plan on the map again' : 'Hide the plan on the map: only the board as the plan leaves it'} (${keyLabel('peek')}: tap on / off, hold to peek)">${S.clean ? ICON.eyeOff : ICON.eye}</button>`;
      const fold = `<button type="button" class="ta-pm-btn sq" data-act="fold" title="${S.collapsed ? 'Show the list' : 'Fold the list away'}">${S.collapsed ? '▾' : '▴'}</button>`;
      if (S.phase === 'plan') {
        const dryB = dryBtn();
        const r1 = `<div class="ta-pm-r">${grip}` + (S.dry && !S.dry.lite ? `<span class="ta-pm-tag" title="Dry run: the plan played through on the board (nothing is sent)">${ICON.dry}DRY RUN</span>` : S.trial ? `<span class="ta-pm-tag trial">${ICON.flask}TRY-OUT</span>` : `<span class="ta-pm-tag" title="Virtual board: nothing is sent">${ICON.pencil}PLAN MODE</span>`) + `${S.collapsed ? '' : '<span class="ta-pm-note">virtual board<br><b>nothing is sent</b></span>'}<span class="ta-pm-grow"></span>` +
          (S.collapsed ? `<button type="button" class="ta-pm-btn main" data-act="play" ${(plan().steps.length || S.locked) && !S.trial && !S.ins ? '' : 'disabled'} title="Play it">${ICON.play}</button>` : '') + buildsBtn() + dryB + eyeBtn + fold +
          `<button type="button" class="ta-pm-btn sq" data-act="leave" title="${S.edit ? 'Drop the changes: back to the checklist as it was' : 'Back to the real board (the plan is kept)'} (${keyLabel('plan')})">${ICON.x}</button></div>`;
        const r2 = `<div class="ta-pm-r"><span class="ta-pm-seg">${POLICIES.map(([k, n, tip]) => `<button type="button" data-act="policy" data-p="${k}" title="${esc(tip)}" class="${S.policy === k ? 'on' : ''}">` +
          `<span class="ta-pm-segf">${faceHTML(null, k, 22)}</span>${n}</button>`).join('')}</span></div>`;
        const r3 = `<div class="ta-pm-r">` +
          `<button type="button" class="ta-pm-btn" data-act="undo" title="Take the last step back, the unit is selected again" ${plan().steps.length ? '' : 'disabled'}>${ICON.undo}${kb('undo')}</button>` +
          `<button type="button" class="ta-pm-btn" data-act="redo" title="Redo" ${(plan().redo || []).length ? '' : 'disabled'}>${ICON.redo}${kb('redo')}</button>` +
          `<button type="button" class="ta-pm-btn" data-act="restart" title="Restart: take all steps back, Redo replays them" ${plan().steps.length && !S.ins ? '' : 'disabled'}>${ICON.restart}${kb('restart')}</button>` +
          `<button type="button" class="ta-pm-btn${S.trial ? ' main' : ''}" data-act="try" title="Try something: test moves on top of the plan, then Keep or Discard" ${S.ins ? 'disabled' : ''}>${ICON.flask}${S.keys.try ? kb('try') : ''}</button>` +
          `<span class="ta-pm-grow"></span>${boxBtn()}${layersBtn()}${keysBtn()}</div>`;
        bar.innerHTML = r1 + (S.collapsed ? '' : r2 + r3);
      } else if (S.phase === 'play') {
        const f = S.follow, done = f.steps.filter((x) => x.status !== 'todo').length;
        bar.innerHTML = `<div class="ta-pm-r">${grip}<span class="ta-pm-tag" style="background:transparent;color:${YELLOW};border:2px solid ${YELLOW}">${ICON.check}Plan ${esc(srcLabel())} · ${Math.min(done + 1, f.steps.length)} of ${f.steps.length}</span><span class="ta-pm-grow"></span>` +
          `${eyeBtn}${layersBtn()}${fold}</div>`;
      } else {
        const rep = replaying() && !myTurn(), can = myTurn() || rep;
        bar.innerHTML = `<div class="ta-pm-r">${grip}<button type="button" class="ta-pm-btn${enterWait ? ' main' : ''}" data-act="enter" ${can ? '' : 'disabled'} title="${enterWait ? 'Starts when the game has shown the last turn' : rep ? 'The game is showing the last turn: plan mode starts when it\'s done' : can ? 'Plan your attack on a virtual board' : 'Plan mode works during your turn'}">${ICON.pencil}${enterWait ? 'Plan…' : 'Plan'} ${kb('plan')}</button>` +
          keysBtn() + '</div>';
      }
      renderSettings();
      bar.style.display = (S.phase === 'off' && !myTurn() && !replaying() && !S.keysOpen) ? 'none' : 'flex';
      if (dock) dock.classList.toggle('off', S.phase === 'off');
      dockKey = null; placeDock();
    }

    // checklist: the button for the next moves (or Stop while they're being made)
    function autoBtn() {
      if (S.auto) return `<button type="button" class="ta-pm-play" data-act="auto" title="Stop after the current move · hold Shift: ${FAST}× as fast">■ Stop · ${S.auto.n} of ${S.auto.of}${shiftHeld ? ` · ⏩ ${FAST}×` : ''}</button>`;
      const list = nextMoves(), n = list.length, what = movesWord(list);
      return n ? `<button type="button" class="ta-pm-play" data-act="auto" title="Make the next ${what} with the game (up to the next attack, which stays yours). Only what the game queues: Undo takes it back">${ICON.play}Do the next ${what} <kbd>${keyLabel('auto')}</kbd></button>` : '';
    }
    let sideLater = false;
    // the list keeps where it was scrolled to (per plan tab / checklist) when it's redrawn
    const listTops = {};
    let lastNextG = null;
    const listEl = () => side && side.querySelector('.ta-pm-list');
    const listRatio = (L) => (L.offsetHeight ? L.getBoundingClientRect().height / L.offsetHeight : 1);
    function saveScroll() { const L = listEl(); if (L && L.offsetParent && side.dataset.lkey) listTops[side.dataset.lkey] = L.scrollTop; }
    function restoreScroll(key, focusG) {
      side.dataset.lkey = key || '';
      const L = listEl();
      if (!key || !L || !L.offsetParent) return;
      L.scrollTop = listTops[key] || 0;
      const it = focusG != null && L.querySelector(`.ta-pm-step[data-g="${focusG}"]`);
      if (it) {
        const lr = L.getBoundingClientRect(), r = it.getBoundingClientRect(), k = listRatio(L);
        if (r.top < lr.top) L.scrollTop -= (lr.top - r.top) / k + 6;
        else if (r.bottom > lr.bottom) L.scrollTop += Math.min(r.bottom - lr.bottom, r.top - lr.top) / k + 6;
      }
      listTops[key] = L.scrollTop;
    }
    // dragging near the top / bottom edge of the list scrolls it
    function dragScroll(y) {
      const L = listEl();
      if (!L) return;
      const r = L.getBoundingClientRect(), edge = 40 * listRatio(L);
      if (y < r.top + edge) L.scrollTop -= y < r.top ? 30 : 16;
      else if (y > r.bottom - edge) L.scrollTop += y > r.bottom ? 30 : 16;
    }
    function renderSide() {
      if (!side) return;
      // not while a row is being dragged (redrawing would drop it): after the drag
      if (S.drag != null || (sd && sd.moved)) { sideLater = true; return; }
      sideLater = false;
      if (shelfMode()) return renderSideShelf();
      side.classList.remove('mm'); delete side.dataset.skey; if (hovFor) hovHide();
      saveScroll();
      let lkey = null, focusG = null;
      if (S.phase === 'plan') {
        const p = plan(), n = p.steps.length, off = offset(), res = currentRes();
        const tabs = S.plans.map((q, i) => `<button type="button" class="ta-pm-tab${i === S.active ? ' on' : ''}" data-act="tab" data-i="${i}">Plan ${esc(q.name)}` +
          (S.plans.length > 1 ? `<i data-act="droptab" data-i="${i}" title="Delete plan ${esc(q.name)}">×</i>` : '') + '</button>').join('');
        // the units destroyed / lost, with the row they go in
        const killedL = [], lostL = [];
        rows().forEach((idx, g) => idx.forEach((k) => {
          const st = p.steps[k], r = st.r, n0 = g + 1 + off;
          if (!r || r.kind !== 'attack' || st.skip || st.invalid) return;
          if (r.chosenFoe === 0) killedL.push({ ik: st.dI, t: st.dTitle, n: n0, how: '' });
          if (r.chosenOwn === 0) lostL.push({ ik: st.aI, t: st.aTitle, n: n0, how: ' (counter-attack)' });
          for (const x of r.splash || []) if (x.to === 0 && x.from > 0) (x.mine ? lostL : killedL).push({ ik: x.ik, t: x.title, n: n0, how: ' (splash)' });
        }));
        const killed = killedL.length, lost = lostL.length;
        const deadRow = (L) => (L.length ? `<div class="ta-pm-dead">${L.map((u) => `<span class="ta-pm-du" title="${esc(u.t || '')} · step ${u.n}${u.how}">${icon(u.ik, u.t)}<i>${u.n}</i></span>`).join('')}</div>` : '');
        const small = (svg) => svg.replace('width="18" height="18"', 'width="12" height="12"');
        // steps already done (editing a plan that's being played): locked, at the top
        const locked = groupsOf(S.locked || []).map((idx, g) => {
          const list = idx.map((k) => S.locked[k]);
          const mark = list.some((st) => st.status === 'diff') ? `<span class="ta-pm-mark warn">${small(ICON.warn)}</span>` : '<span class="ta-pm-mark ok">✓</span>';
          return `<div class="ta-pm-step done locked" title="Already done (locked): ${rowTitle(list)}">${mark}<span class="ta-pm-n">${g + 1}</span>${rowIcons(list)}<div class="ta-pm-body"><div class="ta-pm-what">${rowWhat(list)}</div></div></div>`;
        }).join('');
        const vals = (v) => { if (v.length === 1) return String(v[0]); const run = v.every((x, k) => !k || x === v[k - 1] + 1); return run ? v[0] + '–' + v[v.length - 1] : v.join(', '); };
        S.sel = S.sel.filter((id) => p.steps.some((st) => st.id === id));
        const R = rows(), tried = S.trial ? new Set(S.trial.ids) : null;
        lkey = 'plan|' + p.name;
        if (S.moving) { S.moving = S.moving.filter((id) => p.steps.some((st) => st.id === id)); if (!S.moving.length) S.moving = null; }
        const mvRow = (g) => !!(S.moving && R[g] && S.moving.includes(p.steps[R[g][0]].id));
        const mvGs = R.map((_, g) => g).filter(mvRow), mvOne = mvGs.length && mvGs[mvGs.length - 1] - mvGs[0] === mvGs.length - 1;
        const slot = (g) => (!S.moving || (mvOne && (mvRow(g) || mvRow(g - 1))) ? '' :
          `<div class="ta-pm-slot" data-act="putat" data-g="${g}" title="Put the step${mvGs.length === 1 ? '' : 's'} here"><span>put here</span></div>`);
        let gapShown = false;
        const gap = () => `<div class="ta-pm-gap">Step ${S.ins.row}: make the new move / attack on the map</div>`;
        let list = R.map((idx, g) => {
          const steps = idx.map((k) => p.steps[k]), first = steps[0], actK = idx.find((k) => isAct(p.steps[k]));
          const act = actK != null ? p.steps[actK] : null;
          const bad = steps.find((st) => st.invalid && !st.spare), spareSt = steps.find((st) => st.invalid && st.spare);
          const waiting = S.ins && idx[0] >= S.ins.at;
          if (focusG == null && (steps.some((st) => st.id === S.focus) || (S.fresh != null && idx.includes(S.fresh)))) focusG = g;
          const cls = 'ta-pm-step' + (mvRow(g) ? ' moving' : '') + (S.unitRows && S.unitRows.has(g) ? ' unit' : '') + (S.sel.includes(first.id) ? ' sel' : '') + (actK != null && S.open === actK ? ' open' : '') + (first.skip ? ' skip' : bad ? ' bad' : spareSt ? ' spare' : '') +
            (S.fresh != null && idx.includes(S.fresh) ? ' fresh' : '') + (waiting ? ' wait' : '') + (tried && !tried.has(first.id) ? ' try' : '');
          const chip = first.skip ? '<span class="ta-pm-chip">skipped</span>' : act ? (act.pick || S.policy === 'roll' ? `<span class="ta-pm-chip${act.pick ? ' custom' : ''}">${act.pick ? 'Custom' : polName(S.policy)}</span>` :
            `<span class="ta-pm-rx t-${S.policy}" style="font-size:10px">${faceHTML(act.aI, S.policy, 16)}<b>${polName(S.policy)}</b></span>`) : '';
          // plan check: the step of the row that breaks most often
          let risk = '', detail = '', spareNote = '';
          if (!first.skip && !waiting) {
            let wk = null, wp = null;
            for (const k of idx) { if (p.steps[k].nc) continue; const pr = perOf(p.steps[k]); if (pr && (!wp || pr.fail > wp.fail)) { wk = k; wp = pr; } }
            if (first.nc) risk = `<button type="button" class="ta-pm-risk nc" data-act="nocount" data-g="${g}" title="Its chances don't count in the plan's numbers (works out completely, the order check). Click: count them again">% not counted</button>`;
            else if (wp && wp.fail >= 0.005) {
              const flag = wp.fail >= FLAG;
              risk = `<button type="button" class="ta-pm-risk${flag ? ' flag' : ''}" data-act="risk" data-i="${wk}" title="Plan check: how often this step can be done (${res.n} runs with random results)">` +
                `${flag ? small(ICON.warn) : ''}works ${pc(1 - wp.fail)}</button>`;
              if (S.riskOpen === wk) {
                const c = wp.cause, ci = c ? p.steps.findIndex((x) => x.id === c.id) : -1, cs = ci >= 0 ? p.steps[ci] : null;
                const who = cs && (c.side === 'foe' ? esc(cs.dTitle || 'the target') : 'your ' + esc(cs.aTitle || 'unit'));
                detail = `<div class="ta-pm-riskd">Breaks in ${pc(wp.fail)}: ${esc(wp.why || '')}.` +
                  (cs ? ` Happens when step ${rowNo(ci)} leaves ${who} at ${vals(c.vals)} (${pc(c.p)}).` : '') +
                  (cs && flag ? `<button type="button" data-act="planb" data-i="${wk}">Make plan ${nextName()} for that</button>` : '') + '</div>';
              }
            }
            const ap = act && perOf(act);
            if (ap && ap.spare >= 0.05 && !act.invalid) spareNote = `<span class="ta-pm-spare" title="The target is already destroyed by then: the unit is free">not needed ${pc(ap.spare)}</span>`;
          }
          const sub = first.skip ? '' : waiting ? '' : (bad || spareSt) ? `<div class="ta-pm-why${bad ? '' : ' spare'}">${bad ? small(ICON.warnRed) : ''} ${esc((bad || spareSt).invalid)}</div>` :
            act ? `<div class="ta-pm-res">${stepRes(act, act.r)}</div>` : '';
          const tools = S.ins ? '' : `<span class="ta-pm-tools"><button type="button" data-act="skip" data-g="${g}" title="${first.skip ? 'Use this step again' : 'Skip this step (it stays in the list)'}">${first.skip ? ICON.resume : ICON.pause}</button>` +
            `<button type="button" data-act="redorow" data-g="${g}" title="Redo this step: make its move / attack again on the map">${ICON.redoStep}</button>` +
            `<button type="button" data-act="branch" data-g="${g}" title="New plan from here: a new tab with the steps up to this one, to try another way (the later ones come back one by one with ${keyLabel('redo') || 'Redo'})">${ICON.branch}</button>` +
            `<button type="button" class="ta-pm-x" data-act="del" data-g="${g}" title="Remove this step">×</button></span>`;
          let h = '';
          if (S.ins && !gapShown && idx[0] >= S.ins.at) { h += gap(); gapShown = true; }
          h += slot(g);
          return h + `<div class="${cls}" ${S.ins || S.moving ? '' : 'draggable="true"'} data-step="${g}" data-act="openstep" data-g="${g}" title="${rowTitle(steps)}">` +
            `<span class="ta-pm-grip" data-act="moverow" data-g="${g}" title="Move: drag it, or click here and then click the gap where it should go (you can scroll in between)">⠿</span><span class="ta-pm-n" data-act="selstep" data-g="${g}" title="Select (Shift+click a step: select a range, Ctrl/Cmd+click: add one)">${g + 1 + off}</span>` +
            rowIcons(steps) + `<div class="ta-pm-body"><div class="ta-pm-wl"><div class="ta-pm-what">${rowWhat(steps)}</div>${chip}</div>${sub}` +
            (risk || spareNote ? `<div class="ta-pm-chk">${risk}${spareNote}</div>` : '') + detail + `</div>${tools}</div>`;
        }).join('');
        if (S.ins && !gapShown) list += gap();
        list += slot(R.length);
        S.focus = null;
        // a better order (fewest broken steps), when the plan check found one
        const actIds = activeSteps().map((x) => x.id).join();
        const sg = !S.ins && CK.sug && CK.sug.baseIds.join() === actIds && CK.dismissed !== CK.sug.ids.join() ? CK.sug : null;
        let sugOrder = '';
        if (sg) {
          const nums = []; for (const id of sg.ids) { const n0 = rowNo(p.steps.findIndex((x) => x.id === id)); if (nums[nums.length - 1] !== n0) nums.push(n0); }
          sugOrder = nums.join(' · ');
        }
        const sug = sg ? `<div class="ta-pm-sug"><b>Fewer broken steps in another order</b><br>works out completely ~${pc(sg.from.complete)} → ~${pc(sg.to.complete)}` +
          `<br><span class="ta-pm-order">Order: ${sugOrder}</span>` +
          `<div class="ta-pm-act"><button type="button" class="dark" data-act="applyorder">Use this order</button><button type="button" data-act="dismissorder">Dismiss</button></div></div>` : '';
        const check = CK.running ? '<span class="ta-pm-dim">checking…</span>' : res ? `<b>${pc(res.complete)}</b>` : '<span class="ta-pm-dim">–</span>';
        const banner = S.ins ? `<div class="ta-pm-banner ins"><span><b>${S.ins.fromList ? 'Correct' : 'Redo'} step ${S.ins.row}</b>: make its new move / attack on the map${OPTS.attackRetreat ? ', then Done' : ''}${S.ins.fromList ? ' (then back to the checklist; Cancel: back as it was)' : ''}</span>` +
            `<button type="button" class="dark" data-act="insdone">Done</button><button type="button" data-act="inscancel">Cancel</button></div>` :
          S.moving ? `<div class="ta-pm-banner move"><span><b>Move ${mvGs.length === 1 ? 'step ' + (mvGs[0] + 1 + off) : mvGs.length + ' steps'}</b>: scroll to where ${mvGs.length === 1 ? 'it' : 'they'} should go and click the gap there (Esc: cancel)</span>` +
            `<button type="button" data-act="movecancel">Cancel</button></div>` :
          S.trial ? `<div class="ta-pm-banner trial"><span><b>Trying something</b>: plan ${esc(p.name)} is kept aside. Blue steps are new.</span>` +
            `<button type="button" class="dark" data-act="trykeep">Keep</button><button type="button" data-act="trydrop">Discard</button></div>` : '';
        const nr = R.length;
        const hs = p.hist || [], fs = p.fut || [];
        const hist = `<span class="ta-pm-hist"><button type="button" class="tree${S.tree ? ' on' : ''}" data-act="tree" title="Overview of all plans: where they branch, click a step to go there${keyLabel('overview') && S.keys.overview ? ' (' + keyLabel('overview') + ')' : ''}">${ICON.branch}</button><button type="button" data-act="undochange" ${hs.length && !S.ins ? '' : 'disabled'} title="${hs.length ? 'Undo change: ' + esc(hs[hs.length - 1].label) : 'Undo a change to the list (move, remove, skip, result…)'}${keyLabel('undoEdit') ? ' (' + keyLabel('undoEdit') + ')' : ''}">↶ Undo</button>` +
          `<button type="button" data-act="redochange" ${fs.length && !S.ins ? '' : 'disabled'} title="${fs.length ? 'Redo change: ' + esc(fs[fs.length - 1].label) : 'Redo a change to the list'}${keyLabel('redoEdit') ? ' (' + keyLabel('redoEdit') + ')' : ''}">↷</button></span>`;
        side.innerHTML = `<div class="ta-pm-tabs">${tabs}${hist}</div>` +
          `<div class="ta-pm-head"><div class="ta-pm-sub">${S.edit ? '<b>Editing</b> · steps already done are locked · ' : ''}${nr} step${nr === 1 ? '' : 's'} · click a step for its result · drag to reorder · Shift/Ctrl+click to pick several · hover a step to skip or redo it · right-click a tile or ${keyLabel('mark')} over it: mark with a note</div></div>` +
          banner +
          (S.sel.length ? `<div class="ta-pm-selbar"><b>${R.filter((idx) => S.sel.includes(p.steps[idx[0]].id)).length} selected</b>` +
            `<button type="button" data-act="selmove" data-w="top" title="Move to the start">⤒</button><button type="button" data-act="selmove" data-w="up" title="Move up one">↑</button>` +
            `<button type="button" data-act="selmove" data-w="down" title="Move down one">↓</button><button type="button" data-act="selmove" data-w="end" title="Move to the end">⤓</button>` +
            `<button type="button" data-act="selpick" title="Move: then click a gap in the list where they should go (you can scroll)">↕ Move</button>` +
            `<button type="button" data-act="selretry" title="Retry from here: a new tab with the steps before these; these and the later ones come back one by one with ${keyLabel('redo') || 'Redo'}">Retry from here</button>` +
            `<button type="button" class="red" data-act="seldel" title="Remove the selected steps">Remove</button><button type="button" data-act="selnone" title="Clear the selection (Esc)">×</button></div>` : '') +
          `<div class="ta-pm-list">${locked}${list}${S.ins ? '' : '<div class="ta-pm-empty">Next step: select one of your units on the map</div>'}</div>` +
          `<div class="ta-pm-foot">${sug}<div class="ta-pm-row"><span title="Plan check: the plan played through with random results by the real odds${res ? ' (' + res.n + ' runs)' : ''}">Works out completely</span>${check}</div>` +
          `<div class="ta-pm-row"><span>Enemy units destroyed</span><b>${killed}</b></div>${deadRow(killedL)}<div class="ta-pm-row"><span>Your units lost</span><b>${lost}</b></div>${deadRow(lostL)}` +
          (S.edit ? `<div class="ta-pm-act"><button type="button" data-act="endcheck" title="Stop following the played plan: the done (locked) steps leave the list, every tab keeps its steps not done yet as a normal plan">End checklist</button></div>` : '') +
          (n || Object.keys(S.marks).length || binLive() ? `<div class="ta-pm-act">${n ? `<button type="button" data-act="clear" class="${S.clearAsk ? 'sure' : ''}">${S.clearAsk ? `Sure? Clear ${groupsOf(p.steps).length} step${groupsOf(p.steps).length === 1 ? '' : 's'}` : 'Clear plan ' + esc(p.name)}</button>` : ''}${binBtn()}` +
            (Object.keys(S.marks).length ? `<button type="button" data-act="clearmarks" title="The marks stay over turns and reloads until you remove them (or the game is over)">Remove all ${Object.keys(S.marks).length} mark${Object.keys(S.marks).length === 1 ? '' : 's'}</button>` : '') + '</div>' : '') +
          `<button type="button" class="ta-pm-play" data-act="play" ${(n || S.locked) && !S.trial && !S.ins ? '' : 'disabled'} title="${S.trial ? 'Keep or discard the try-out first' : 'Back to the real board, with this plan as a checklist'}">${ICON.play}${S.edit ? 'Back to play' : 'Play it'}</button></div>`;
        side.style.display = S.collapsed ? 'none' : 'flex';
      } else if (S.phase === 'play') {
        const f = S.follow, todo = f.steps.filter((x) => x.status === 'todo');
        const nextSt = todo[0] || null, done = f.steps.length - todo.length;
        lkey = 'play|' + f.src;
        const list = groupsOf(f.steps).map((idx, g) => {
          const steps = idx.map((k) => f.steps[k]);
          const skipped = steps.every((st) => st.status === 'skipped'), diff = steps.find((st) => st.status === 'diff');
          const allDone = steps.every((st) => st.status !== 'todo' && st.status !== 'skipped');
          const kind = skipped ? 'skip' : diff ? 'diff' : allDone ? 'ok' : steps.includes(nextSt) ? 'next' : 'todo';
          if (kind === 'next' && lastNextG !== g) { lastNextG = g; focusG = g; }
          const mark = kind === 'ok' ? '<span class="ta-pm-mark ok">✓</span>' : kind === 'diff' ? `<span class="ta-pm-mark warn">${ICON.warn}</span>` :
            kind === 'next' ? '<span class="ta-pm-mark next">▶</span>' : '<span class="ta-pm-mark todo"></span>';
          const act = steps.find(isAct) || null;
          const lk = act && act.luck && act.status !== 'todo' ? act.luck : null;
          const luckChip = lk ? reactChip(act, lk) : '';
          let sub = '';
          if (skipped) sub = '<div class="ta-pm-res">skipped</div>';
          else if (diff) {
            const e = diff.expected || {}, r = diff.real || {};
            sub = `<div class="ta-pm-res" style="color:#d9480f">planned ${diff.kind === 'fix' ? '' : esc(diff.dTitle) + ' '}${e.foe} · got ${r.foe}` +
              (diff.kind === 'attack' && e.own !== r.own ? ` · you ${r.own} (planned ${e.own})` : '') + '</div>';
          } else if (act && act.status === 'better') {
            const e = act.expected || {}, r = act.real || {};
            sub = `<div class="ta-pm-res" style="color:#2b8a3e">better than planned · ${act.kind === 'fix' ? '' : esc(act.dTitle) + ' '}${r.foe} (planned ${e.foe})` +
              (act.kind === 'attack' && e.own !== r.own ? ` · you ${r.own} (planned ${e.own})` : '') + '</div>';
          } else if (allDone) {
            sub = act ? `<div class="ta-pm-res">as planned · ${esc(act.dTitle)} ${act.real ? act.real.foe : ''}</div>` : '<div class="ta-pm-res">done</div>';
          } else {
            const inv = steps.find((st) => st.status === 'todo' && st.invalid);
            sub = inv ? `<div class="ta-pm-why">${ICON.warnRed.replace('width="18" height="18"', 'width="12" height="12"')} ${esc(inv.invalid)}</div>` +
              `<div class="ta-pm-fix"><button type="button" data-act="ffix" data-g="${g}" title="Plan mode opens with this step taken out and its unit selected: make the new move / attack on the map, then the checklist goes on with it">${ICON.redoStep} Correct</button>` +
              `<button type="button" data-act="fbranch" data-g="${g}" title="A new plan (tab) from here: the old steps from here on wait on redo (${keyLabel('redo') || 'W'}), plan another way; Back to play follows it">${ICON.branch} Try another way</button>` +
              `<button type="button" data-act="fskip" data-g="${g}" title="Skip this step">${ICON.pause} Skip</button></div>` :
              act ? `<div class="ta-pm-res">${stepRes(act, act.r)}</div>` : '';
          }
          const canSkip = steps.some((st) => st.status === 'todo');
          const tools = canSkip || skipped ? `<span class="ta-pm-tools">` +
            (canSkip ? `<button type="button" data-act="ffix" data-g="${g}" title="Correct this step: plan mode opens with it taken out, make the new move / attack, then back to the checklist">${ICON.redoStep}</button>` +
              `<button type="button" data-act="fbranch" data-g="${g}" title="Try another way from here: a new plan (tab); the old steps from here on wait on redo">${ICON.branch}</button>` : '') +
            `<button type="button" data-act="fskip" data-g="${g}" title="${skipped ? 'Expect this step again' : 'Skip this step'}">${skipped ? ICON.resume : ICON.pause}</button></span>` : '';
          const cls = 'ta-pm-step' + (kind === 'next' ? ' next' : '') + (kind === 'diff' ? ' diff' : '') + (kind === 'ok' ? ' done' : '') + (skipped ? ' skip' : '') +
            (!skipped && steps.some((st) => st.invalid && st.status === 'todo') ? ' bad' : '');
          return `<div class="${cls}" data-act="showrow" data-g="${g}" title="${rowTitle(steps)} (click: show it on the map)">${mark}<span class="ta-pm-n">${g + 1}</span>${rowIcons(steps)}<div class="ta-pm-body"><div class="ta-pm-what">${rowWhat(steps)}</div>${sub}${luckChip ? `<div class="ta-pm-lk">${luckChip}</div>` : ''}</div>${tools}</div>`;
        }).join('');
        const sm = playSummary(f);
        const cmp = (real, plan) => `<b>${real}</b>` + (real !== plan ? ` <span class="ta-pm-dim">(planned ${plan})</span>` : '');
        const summary = sm ? `<div class="ta-pm-sum"><div class="ta-pm-sumt">${sm.done ? 'Plan ' + esc(srcLabel()) + ' played out' : 'So far'} · ${sm.n} result${sm.n === 1 ? '' : 's'}</div>` +
          `<div class="ta-pm-sumc">${sm.by.map(([k, n]) => `<span class="ta-pm-rx t-${k}" title="${TYPE_NAME[k]}">${faceHTML(null, k, 18)}<b>${SAY[k][0]}</b> ×${n}</span>`).join('')}</div>` +
          `<div class="ta-pm-row"><span>Enemy units destroyed</span><span>${cmp(sm.kills, sm.pk)}</span></div>` +
          `<div class="ta-pm-row"><span>Your units lost</span><span>${cmp(sm.lost, sm.pl)}</span></div>` +
          `<div class="ta-pm-row"><span title="How good the dice were, over all results: 50 % = average, higher = luckier">Dice luck</span><b>${pc(sm.luck)}</b></div></div>` : '';
        side.innerHTML = `<div class="ta-pm-head"><div class="ta-pm-title">Plan ${esc(srcLabel())}</div>` +
          `<div style="margin-top:8px;height:6px;background:#e9ecef;border-radius:3px;overflow:hidden"><div style="width:${Math.round(100 * done / Math.max(1, f.steps.length))}%;height:6px;background:#2b8a3e"></div></div>` +
          `<div class="ta-pm-sub">${done} of ${f.steps.length} done · attacks and fixes are always yours</div></div>` +
          `<div class="ta-pm-list">${list}</div>` +
          `<div class="ta-pm-foot">${summary}${autoBtn()}<div class="ta-pm-act"><button type="button" class="dark" data-act="edit" title="Change the steps not done yet, or start other plans from here (the done ones stay locked) (${keyLabel('plan')})">Edit plan <kbd>${keyLabel('plan')}</kbd></button>${stopBtn()}</div></div>`;
        side.style.display = S.collapsed ? 'none' : 'flex';
      } else {
        side.style.display = 'none';
        side.innerHTML = '';
      }
      restoreScroll(lkey, focusG);
      markDeps();
    }

    // ---- the shelf (v0.19, wide screens): the plan as a row of book spines under the board --------------------------
    // The same plan and the same actions as the list, drawn sideways: every row is a spine (grab the grip at its foot to
    // move it, hold one to move anything, hover it for its tools and numbers, click it for its result on the map).
    // Groups are a label on a run of rows (st.grp: a letter per plan; names in p.gn, opened ones in p.go), folded
    // into one spine unless opened (or you're in them). Plan tabs are bookmarks with their own numbers.
    const LAYOUTS = [['auto', 'Shelf on wide screens, list on narrow ones'], ['shelf', 'Always the shelf (sideways)'], ['list', 'Always the list']];
    function shelfMode() {
      if (S.phase === 'off' || OPTS.layout === 'list') return false;
      if (OPTS.layout === 'shelf') return true;
      return document.documentElement.clientWidth >= 900 && !(w.matchMedia && w.matchMedia('(hover: none)').matches);
    }
    const SICON = {
      barrier: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h18v6H3zM8 9l-3 6M14 9l-3 6M20 9l-3 6M6 15v5M18 15v5"/></svg>',
      go: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M10 8l5 4-5 4z" fill="currentColor"/></svg>',
      gear: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
      trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
      group: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="7" height="13" rx="1"/><rect x="14" y="5" width="7" height="13" rx="1"/><path d="M2 21h20"/></svg>',
      pct: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/><path d="M19 5L5 19"/></svg>',
      pctOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/><path d="M19 5L5 19"/><path d="M3 3l18 18" stroke="#e03131"/></svg>',
      books: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M5 4v16M10 4v16M15 5l4 15"/></svg>',
    };
    const grpName = (p, k) => (p.gn && p.gn[k]) || 'Group ' + k;
    function nextGrp(p) { const used = new Set(p.steps.map((st) => st.grp).filter(Boolean)); for (let i = 0; i < 26; i++) { const k = String.fromCharCode(97 + i); if (!used.has(k)) return k; } return 'g' + newId(); }
    // runs of rows: { k: group letter (or null), gs: [row numbers] }
    function runsOf(R, steps) {
      const out = [];
      R.forEach((idx, g) => { const k = steps[idx[0]].grp || null, last = out[out.length - 1]; if (k && last && last.k === k) last.gs.push(g); else out.push({ k, gs: [g] }); });
      return out;
    }
    const stepsKey = (p) => p.steps.map(stepKey).join(',');
    // the spine's picture: your unit with what it does on it (two signs for move + attack), the unit it does it to
    // smaller on its right; below: the health it leaves, the chance of that, and the outcome's face
    // v0.24.14: the spine's top is a shape for what the step does and how this kind of unit does it (design canvas, look A):
    // the action's colour (the game's own player colours), a black outline like the game's sprites. Unit families by title.
    const CAPS = {
      m_boot: ['#35B9FF', '<rect x="0" y="27" width="56" height="7"/><path d="M12 2H30V16H44C50 16 54 20 54 27H12Z"/><rect x="12" y="2" width="18" height="4" fill="#1b5d80"/>'],
      m_tread: ['#35B9FF', '<rect x="2" y="9" width="52" height="25" rx="11"/><g fill="#1b5d80"><circle cx="14" cy="21" r="5"/><circle cx="28" cy="21" r="5"/><circle cx="42" cy="21" r="5"/></g>'],
      m_tires: ['#35B9FF', '<rect x="0" y="29" width="56" height="5"/><circle cx="14" cy="20" r="13"/><rect x="25.5" y="18.5" width="3" height="3" fill="#1b5d80"/><rect x="23.0" y="26.1" width="3" height="3" fill="#1b5d80"/><rect x="16.5" y="30.9" width="3" height="3" fill="#1b5d80"/><rect x="8.5" y="30.9" width="3" height="3" fill="#1b5d80"/><rect x="2.0" y="26.1" width="3" height="3" fill="#1b5d80"/><rect x="-0.5" y="18.5" width="3" height="3" fill="#1b5d80"/><rect x="2.0" y="10.9" width="3" height="3" fill="#1b5d80"/><rect x="8.5" y="6.1" width="3" height="3" fill="#1b5d80"/><rect x="16.5" y="6.1" width="3" height="3" fill="#1b5d80"/><rect x="23.0" y="10.9" width="3" height="3" fill="#1b5d80"/><circle cx="14" cy="20" r="6" fill="#1b5d80"/><circle cx="14" cy="20" r="2.5" fill="#fff" opacity=".6"/><circle cx="42" cy="20" r="13"/><rect x="53.5" y="18.5" width="3" height="3" fill="#1b5d80"/><rect x="51.0" y="26.1" width="3" height="3" fill="#1b5d80"/><rect x="44.5" y="30.9" width="3" height="3" fill="#1b5d80"/><rect x="36.5" y="30.9" width="3" height="3" fill="#1b5d80"/><rect x="30.0" y="26.1" width="3" height="3" fill="#1b5d80"/><rect x="27.5" y="18.5" width="3" height="3" fill="#1b5d80"/><rect x="30.0" y="10.9" width="3" height="3" fill="#1b5d80"/><rect x="36.5" y="6.1" width="3" height="3" fill="#1b5d80"/><rect x="44.5" y="6.1" width="3" height="3" fill="#1b5d80"/><rect x="51.0" y="10.9" width="3" height="3" fill="#1b5d80"/><circle cx="42" cy="20" r="6" fill="#1b5d80"/><circle cx="42" cy="20" r="2.5" fill="#fff" opacity=".6"/>'],
      m_chute: ['#35B9FF', '<rect x="0" y="27" width="56" height="7"/><path d="M6 16Q6 1 28 1Q50 1 50 16Q44 12 39 16Q33 12 28 16Q23 12 17 16Q12 12 6 16Z"/><g stroke="currentColor" stroke-width="1.6"><path d="M7 16L25 27M17 16L26 27M39 16L30 27M49 16L31 27"/></g>'],
      m_yoke2: ['#35B9FF', '<rect x="0" y="27" width="56" height="7"/><rect x="24" y="15" width="8" height="14"/><path d="M5 17Q4 5 11 1L15 4Q10 8 11 12H45Q46 8 41 4L45 1Q52 5 51 17Z"/><circle cx="28" cy="14" r="4.5" fill="#1b5d80"/>'],
      m_drift: ['#35B9FF', '<rect x="0" y="27" width="56" height="7"/><path d="M4 19Q10 11 16 19T28 19T40 19" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M40 10L54 19L40 28Z"/>'],
      m_helm: ['#35B9FF', '<rect x="0" y="27" width="56" height="7"/><path d="M28 15L44.0 15.0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L39.3 26.3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L28.0 31.0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L16.7 26.3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L12.0 15.0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L16.7 3.7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L28.0 -1.0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 15L39.3 3.7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="28" cy="15" r="11" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="28" cy="15" r="4"/>'],
      a_rifle: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><path d="M3 21L5 13L16 12H41V15H55V18H41V20H31L28 28H22L25 20H16Z"/><rect x="30" y="9" width="7" height="3" fill="#7b050a"/>'],
      a_bazooka: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><rect x="8" y="11" width="34" height="11" rx="2"/><path d="M2 9H10V24H2Z"/><path d="M42 9L55 16.5L42 24Z"/><rect x="20" y="22" width="5" height="6"/><rect x="8" y="11" width="34" height="3" fill="#7b050a" opacity=".6"/>'],
      a_syringe: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><g transform="rotate(-30 28 16)"><rect x="12" y="11" width="26" height="10" rx="2"/><rect x="38" y="15" width="14" height="2.5"/><rect x="6" y="9" width="4" height="14"/><rect x="10" y="14.5" width="4" height="3"/><g fill="#fff" opacity=".7"><rect x="18" y="11" width="1.5" height="5"/><rect x="24" y="11" width="1.5" height="5"/><rect x="30" y="11" width="1.5" height="5"/></g></g>'],
      a_wrench: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><path d="M14 28L33 12" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M44.5 8.7A6.5 6.5 0 1 1 38.3 2.5" fill="none" stroke="currentColor" stroke-width="7"/>'],
      a_pick: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><path d="M18 28L36 6" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M14 4Q34 -2 52 14L48 16Q34 6 18 10Z"/>'],
      a_cannon: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><rect x="6" y="13" width="28" height="15" rx="5"/><rect x="28" y="16" width="27" height="5" rx="1.5"/>'],
      a_pipes: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><rect x="2" y="16" width="18" height="12" rx="3"/><g transform="rotate(-12 18 20)"><rect x="14" y="13" width="42" height="4.5" rx="1.5"/><rect x="14" y="20" width="42" height="4.5" rx="1.5"/></g>'],
      a_shell: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><path d="M6 26Q22 -6 44 12" fill="none" stroke="currentColor" stroke-width="3.5" stroke-dasharray="3 8" stroke-linecap="round"/><g transform="rotate(40 46 15)"><path d="M41 11h7a5 4 0 0 1 0 8h-7z"/></g>'],
      a_flak: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><rect x="6" y="17" width="22" height="11" rx="3"/><g stroke="currentColor" stroke-width="4" stroke-linecap="round"><path d="M18 19L34 5M23 21L39 7"/></g><g fill="#7b050a"><circle cx="44" cy="5" r="4.5"/><circle cx="51" cy="11" r="3.5"/><circle cx="39" cy="-1" r="3"/></g>'],
      a_rocket: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><g transform="rotate(-35 28 17)"><path d="M10 13H38L50 17L38 21H10Z"/><path d="M10 13L4 6H14L18 13ZM10 21L4 28H14L18 21Z"/></g>'],
      a_sight: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><circle cx="28" cy="15" r="12" fill="none" stroke="currentColor" stroke-width="5"/><circle cx="28" cy="15" r="3.5"/><path d="M26 0h4v8h-4zM26 22h4v8h-4zM11 13h8v4h-8zM37 13h8v4h-8z"/>'],
      a_mine: ['#f60a13', '<rect x="0" y="27" width="56" height="7"/><path d="M28 15L43.0 15.0" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L38.6 25.6" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L28.0 30.0" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L17.4 25.6" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L13.0 15.0" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L17.4 4.4" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L28.0 0.0" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M28 15L38.6 4.4" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="28" cy="15" r="10"/><circle cx="24" cy="11" r="2.5" fill="#fff" opacity=".5"/>'],
      a_splash: ['#f60a13', '<path d="M0 34V25H56V34Z"/><path d="M14 26C14 18 18 14 20 6C22 13 24 15 26 10C27 4 28 1 28 1C29 6 30 10 31 10C33 15 35 13 37 7C39 14 42 18 42 26Z"/><circle cx="10" cy="14" r="2.5"/><circle cx="46" cy="12" r="2.5"/><circle cx="34" cy="2" r="2"/>'],
      f_band: ['#27a026', '<rect x="0" y="27" width="56" height="7"/><g transform="rotate(-18 28 16)"><rect x="4" y="8" width="48" height="17" rx="8.5"/><rect x="20" y="8" width="16" height="17" fill="#145013"/><g fill="#fff" opacity=".85"><circle cx="25" cy="13" r="1.6"/><circle cx="31" cy="13" r="1.6"/><circle cx="25" cy="20" r="1.6"/><circle cx="31" cy="20" r="1.6"/></g></g>'],
      f_wrench: ['#27a026', '<rect x="0" y="27" width="56" height="7"/><path d="M14 28L33 12" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M44.5 8.7A6.5 6.5 0 1 1 38.3 2.5" fill="none" stroke="currentColor" stroke-width="7"/>'],
      c_game: ['#ffd538', '<rect x="0" y="27" width="56" height="7"/><rect x="7" y="1" width="5" height="28" fill="#5c4a00"/><rect x="12" y="3" width="5" height="15" fill="#d9a900"/><rect x="17" y="3" width="10" height="15" fill="#ffd538"/><rect x="27" y="7" width="10" height="15" fill="#fff3b0"/><rect x="37" y="3" width="14" height="15" fill="#ffd538"/>'],
      h_heart: ['#f70de8', '<path d="M0 34V24C0 4 26 4 28 18C30 4 56 4 56 24V34Z"/>'],
      b_house: ['#FFA500', '<path d="M0 34V19L28 2L56 19V34Z"/><rect x="40" y="3" width="7" height="12"/>'],
    };
    const CAP_FAM = [
      [/Soldier \(Basic\)/, { m: 'm_boot', a: 'a_rifle' }], [/Soldier \(Advanced\)|Mech/, { m: 'm_boot', a: 'a_bazooka' }],
      [/Medic/, { m: 'm_boot', a: 'a_syringe', f: 'f_band' }], [/Engineer/, { m: 'm_boot', a: 'a_wrench', f: 'f_wrench' }], [/Miner/, { m: 'm_boot', a: 'a_pick' }],
      [/Tank|Goliath/, { m: 'm_tread', a: 'a_cannon' }], [/Striker/, { m: 'm_tires', a: 'a_pipes' }], [/Artillery \(Quick\)/, { m: 'm_tires', a: 'a_shell' }],
      [/Artillery/, { m: 'm_tread', a: 'a_shell' }], [/Anti-aircraft/, { m: 'm_tread', a: 'a_flak' }], [/Missile/, { m: 'm_tread', a: 'a_rocket' }],
      [/Paratrooper/, { m: 'm_chute', a: 'a_sight' }], [/Drone|Zeppelin|Crop Duster|Helicopter|Jetfighter|Bomber|Stratotanker|Plane|Jet/, { m: 'm_yoke2', a: 'a_sight', f: 'f_wrench' }],
      [/Sea Mine/, { m: 'm_drift', a: 'a_mine' }], [/boat|Hovercraft|Destroyer|Cruiser|Submarine|Carrier|Battleship|Ship/, { m: 'm_helm', a: 'a_splash', f: 'f_wrench' }],
    ];
    const capFam = (steps) => (CAP_FAM.find(([re]) => re.test((steps[0] && steps[0].aTitle) || '')) || [null, { m: 'm_boot', a: 'a_sight', f: 'f_wrench' }])[1];
    function capKey(steps) {
      const ks = steps.map((st) => st.kind), f = capFam(steps);
      if (ks.includes('heal')) return 'h_heart';
      if (ks.includes('build')) return 'b_house';
      if (ks.includes('capture')) return 'c_game';
      if (ks.includes('fix')) return f.f || 'f_wrench';
      if (ks.includes('attack')) return f.a;
      return f.m;
    }
    function spineCap(steps) {
      const k = capKey(steps), c = CAPS[k];
      if (!c) return '';
      const what = steps.map((st) => KIND[st.kind] || st.kind).join(' + ');
      // v0.24.16: the unit moved first (move + attack / fix / capture): a small blue arrow tab on the cap's lower left (design round 2);
      // not with the sticker too (it says ⇢ already)
      // v0.24.17: the unit's own move shape, small (tracks for a tank, boot for a soldier, yoke for a plane …)
      const moved = steps.length > 1 && steps[0].kind === 'move' && OPTS.spineTop !== 'both' ? capFam(steps).m : '';
      const mc = moved && CAPS[moved];
      const tab = mc ? `<g class="mv" transform="translate(-6 18) scale(.47)" fill="${mc[0]}" color="${mc[0]}" stroke="#111" stroke-width="3.4" stroke-linejoin="round">${mc[1]}</g>` : '';
      return `<svg class="ta-pm-cap" data-cap="${k}" data-moved="${moved}" data-kinds="${steps.map((st) => GLYPH[st.kind] || '').join('')}" viewBox="0 0 56 38.7" fill="${c[0]}" color="${c[0]}" aria-hidden="true"><title>${esc(what)}</title>${c[1]}<rect x="0" y="33" width="56" height="5.7" fill="${c[0]}"/>${tab}</svg>`;
    }
    function spineArt(steps) {
      const first = steps[0], act = steps.find(isAct) || null;
      const top = OPTS.spineTop || 'shape', glyph = top === 'shape' ? '' : `<i>${steps.map((st) => GLYPH[st.kind] || '').join('')}</i>`;
      return (top === 'sticker' ? '' : spineCap(steps)) + `<span class="ta-pm-sa"><span class="ta-pm-su">${icon(first.aI, first.aTitle)}${glyph}</span>` +
        (act ? `<span class="ta-pm-st">${icon(act.dI, act.dTitle)}</span>` : '') + '</span>';
    }
    function spineNums(steps, play) {
      const act = steps.find(isAct) || null, r = act && act.r;
      if (!r) return steps.some((st) => st.nc) && !play ? '<span class="ta-pm-o nc" title="Not counted: its chances don\'t count in the plan\'s numbers">%</span>' : '';
      const face = act.pick ? '<span class="ta-pm-cu" title="Your own pick">✎</span>' : play ? '' : faceHTML(act.aI, S.policy, 13);
      if (sure(r)) return `<b class="ta-pm-d${r.kind === 'fix' ? ' f' : ''}" title="Always (100 %)">${r.hD}→${r.chosenFoe}</b>`;
      return `<b class="ta-pm-d${r.kind === 'fix' ? ' f' : ''}">${r.hD}→${r.chosenFoe}</b><span class="ta-pm-o${act.nc ? ' nc' : ''}"${act.nc ? ' title="Not counted: its chances don\'t count in the plan\'s numbers"' : ''}>${Math.round((r.pFoe || 0) * 100)}%${face}</span>`;
    }
    const spineGrip = (act, g) => `<span class="ta-pm-sg"${act ? ` data-act="${act}" data-g="${g}"` : ''} title="${OPTS.clickMove ? 'Click, then click where it should go (or drag it)' : 'Drag to move it'} · hold any step: move mode">⠿</span>`;
    // the units destroyed / lost in the open plan, with their step
    function deadOf(p, R, off) {
      const killedL = [], lostL = [];
      R.forEach((idx, g) => idx.forEach((k) => {
        const st = p.steps[k], r = st.r, n0 = g + 1 + off;
        if (!r || r.kind !== 'attack' || st.skip || st.invalid) return;
        if (r.chosenFoe === 0) killedL.push({ ik: st.dI, t: st.dTitle, n: n0 });
        if (r.chosenOwn === 0) lostL.push({ ik: st.aI, t: st.aTitle, n: n0 });
        for (const x of r.splash || []) if (x.to === 0 && x.from > 0) (x.mine ? lostL : killedL).push({ ik: x.ik, t: x.title, n: n0 });
      }));
      return { killedL, lostL };
    }
    const shelfLeft = {};
    let shelfFocus = null;
    function renderBarShelf() {
      const eyeBtn = `<button type="button" class="ta-pm-btn sq${S.clean ? ' main' : ''}" data-act="clean" title="${S.clean ? 'Show the plan on the map again' : 'Hide the plan on the map'} (${keyLabel('peek')}: tap on / off, hold to peek)">${S.clean ? ICON.eyeOff : ICON.eye}</button>`;
      const fold = `<button type="button" class="ta-pm-btn sq" data-act="fold" title="${S.collapsed ? 'Show the shelf' : 'Fold the shelf away'}">${S.collapsed ? '▸' : '◂'}</button>`;
      const gear = `<button type="button" class="ta-pm-btn sq${S.keysOpen ? ' main' : ''}" data-act="keys" title="Settings and hotkeys">${SICON.gear}</button>`;
      const grip = `<span class="ta-pm-grip2" title="Drag up or down to move the shelf (double-click: back to the bottom)">⠿</span>`;
      let h = '';
      if (S.phase === 'plan') {
        const n = plan().steps.length, nm = Object.keys(S.marks).length;
        const view = !!(S.dry && S.dry.lite && !S.ins && S.dry.k > 0), RR = rows(), off0 = offset();
        const vss = view ? (RR[S.dry.k - 1] || []).map((i) => plan().steps[i]) : [];
        h = (view ? `<div class="ta-pm-mk view" title="The board right after step ${S.dry.k + off0}: ${esc(rowTitle(vss))}">${ICON.dry}STEP ${S.dry.k + off0} OF ${RR.length + off0}</div>` : S.dry && !S.dry.lite ? `<div class="ta-pm-mk dry" title="Dry run: the plan played through on the board (nothing is sent)">${ICON.dry}DRY RUN</div>` : S.trial ? `<div class="ta-pm-mk try">${ICON.flask}TRY-OUT</div>` : `<div class="ta-pm-mk" title="Plan mode: a virtual board, nothing is sent">${SICON.barrier}PLANNING</div>`) +
          `<div class="ta-pm-r">${grip}<span class="ta-pm-grow"></span>${buildsBtn()}${dryBtn()}${eyeBtn}${layersBtn()}${boxBtn()}${fold}${gear}<button type="button" class="ta-pm-btn sq" data-act="leave" title="${S.edit ? 'Drop the changes: back to the checklist as it was' : 'Back to the real board (the plan is kept)'} (${keyLabel('plan')})">${ICON.x}</button></div>` +
          `<div class="ta-pm-r"><span class="ta-pm-seg">${POLICIES.map(([k, nm0, tip]) => `<button type="button" data-act="policy" data-p="${k}" title="${esc(tip)}" class="${S.policy === k ? 'on' : ''}"><span class="ta-pm-segf">${faceHTML(null, k, 20)}</span>${nm0}</button>`).join('')}</span></div>` +
          `<span class="ta-pm-grow"></span>` +
          (S.edit ? `<button type="button" class="ta-pm-btn" data-act="endcheck" title="Stop following the played plan: the done (locked) steps leave the shelf, every tab keeps its steps not done yet as a normal plan">End checklist</button>` : '') +
          (view ? `<div class="ta-pm-two view"><button type="button" class="on" data-act="dry" title="Play the plan from here (${keyLabel('dry')})">▶ Dry run</button><button type="button" data-act="dryclose" title="Back to the whole plan (Esc; or click the step again)">⏭ Whole plan</button></div>` :
          `<div class="ta-pm-two">${!n && binLive() ? binBtn('back') : `<button type="button" data-act="clear" class="${S.clearAsk ? 'sure' : ''}" ${n ? '' : 'disabled'} title="${S.clearAsk ? 'Click again to clear (the steps can be brought back until the turn is over)' : 'Clear the shelf (asks once more; the steps can be brought back)'}">${S.clearAsk ? `Sure? ${groupsOf(plan().steps).length} step${groupsOf(plan().steps).length === 1 ? '' : 's'}` : 'Clear shelf'}</button>`}<button type="button" data-act="clearmarks" ${nm ? '' : 'disabled'} title="The marks stay over turns and reloads until you remove them (or the game is over)">Remove all marks</button></div>`) +
          `<button type="button" class="ta-pm-play" data-act="play" ${(n || S.locked) && !S.trial && !S.ins ? '' : 'disabled'} title="${S.trial ? 'Keep or discard the try-out first' : 'Back to the real board, with this plan as a checklist'}">${ICON.play}${S.edit ? 'Back to play' : 'Play it'}</button>`;
      } else {
        const f = S.follow, done = f.steps.filter((x) => x.status !== 'todo').length;
        h = `<div class="ta-pm-mk go" title="Playing plan ${esc(srcLabel())} on the real board">${SICON.go}GO · ${Math.min(done + 1, f.steps.length)} of ${f.steps.length}</div>` +
          `<div class="ta-pm-r">${grip}<span class="ta-pm-grow"></span>${eyeBtn}${layersBtn()}${fold}${gear}</div>` +
          `<div class="ta-pm-gobar"><div style="width:${Math.round(100 * done / Math.max(1, f.steps.length))}%"></div></div><div class="ta-pm-note2">${done} of ${f.steps.length} done · attacks and fixes are always yours</div>` +
          `<span class="ta-pm-grow"></span>${autoBtn()}` +
          `<div class="ta-pm-two"><button type="button" data-act="edit" title="Change the steps not done yet, or start other plans from here (${keyLabel('plan')})">Edit plan</button>${stopBtn()}</div>`;
      }
      bar.innerHTML = h;
      renderSettings();
      bar.style.display = 'flex';
      dockKey = null; placeDock();
    }
    // the bookmarks above the shelf: every plan with its numbers (hover one: the details)
    function bookmarksHTML(p, dead) {
      const ev = S.plans.length > 1 ? evalPlans() : null, res = currentRes(), root = rootOf(p);
      if (res) p.ck = { key: stepsKey(p), c: res.complete };
      const tabs = S.plans.map((q, i) => {
        if (parentOf(q)) return '';   // branches hang under their shelf, not as bookmarks
        const on = q === root, cur = on ? p : q, ci = S.plans.indexOf(cur);
        const ck = cur === p ? (res ? res.complete : null) : (q.ck && q.ck.key === stepsKey(q) ? q.ck.c : null);
        const kills = cur === p ? dead.killedL.length : ev ? ev[ci].kills : 0, lost = cur === p ? dead.lostL.length : ev ? ev[ci].lost : 0;
        const cc = ck == null ? '' : ck >= 0.75 ? ' hi' : ck >= 0.45 ? ' mid' : ' lo', nb = S.plans.filter((x) => rootOf(x) === q).length - 1;
        return `<button type="button" class="ta-pm-bk${on ? ' on' : ''}" data-act="tab" data-i="${i}" data-tab="${i}"><span class="t"><b>${esc(q.name)}</b><span>${SICON.books}${groupsOf(cur.steps).length}</span>${nb ? `<span title="${nb} branch${nb === 1 ? '' : 'es'}">${ICON.branch.replace(/width="13" height="13"/, 'width="10" height="10"')}${nb}</span>` : ''}</span>` +
          `<span class="i"><b class="ck${cc}">${ck == null ? (cur === p && CK.running ? '…' : '–') : pc(ck).replace(' ', '')}</b><span class="dn"><i></i>${kills}</span><span class="ls"><i></i>${lost}</span></span></button>`;
      }).join('');
      const hs = p.hist || [], fs = p.fut || [];
      return `<div class="ta-pm-bks">${tabs}<button type="button" class="ta-pm-bkn" data-act="newshelf" data-tab="new" title="New shelf: an empty plan from the real board (drop a step or a group here to copy it into a new one)">+</button>${binLive() && p.steps.length ? binBtn('ta-pm-bkb') : ''}` +
        `<span class="ta-pm-bkh"><button type="button" class="${S.tree ? 'on' : ''}" data-act="tree" title="Overview of all plans">${ICON.branch}</button>` +
        `<button type="button" data-act="undochange" ${hs.length && !S.ins ? '' : 'disabled'} title="${hs.length ? 'Undo change: ' + esc(hs[hs.length - 1].label) : 'Undo a change to the shelf'}">↶</button>` +
        `<button type="button" data-act="redochange" ${fs.length && !S.ins ? '' : 'disabled'} title="${fs.length ? 'Redo change: ' + esc(fs[fs.length - 1].label) : 'Redo a change to the shelf'}">↷</button></span></div>`;
    }
    // sub-rows start below the spine they branch from (in the row of the plan they hang under): placed after drawing
    function alignLanes() {
      const box = side.querySelector('.ta-pm-lanes');
      if (!box) return;
      const k = box.getBoundingClientRect().width / (box.offsetWidth || 1) || 1;
      for (const lane of box.querySelectorAll('.ta-pm-row.sub')) {
        const par = box.querySelector(`.ta-pm-row[data-lane="${lane.dataset.par}"]`), at = +lane.dataset.at;
        if (!par) continue;
        let best = null, bc = -1, last = null;
        for (const e of par.querySelectorAll('[data-col]')) { const c = +e.dataset.col; last = e; if (c <= at && c >= bc) { best = e; bc = c; } }
        const el0 = best || last;
        if (!el0) continue;
        const r = el0.getBoundingClientRect(), b = box.getBoundingClientRect();
        const x = (best && bc === at ? r.left : r.right + 6 * k) - b.left;
        lane.style.marginLeft = Math.max(48, Math.round(x / k) - 9) + 'px';
      }
    }
    function renderSideShelf() {
      const sc0 = side.querySelector('.ta-pm-shelf');
      if (sc0 && side.dataset.skey) shelfLeft[side.dataset.skey] = sc0.scrollLeft;
      side.dataset.lkey = '';
      let h = '', skey = '', focus = null;
      if (S.phase === 'plan') {
        const p = plan(), R = rows(), off = offset(), tried = S.trial ? new Set(S.trial.ids) : null, steps = p.steps;
        S.sel = S.sel.filter((id) => steps.some((st) => st.id === id));
        if (S.moving) { S.moving = S.moving.filter((id) => steps.some((st) => st.id === id)); if (!S.moving.length) S.moving = null; }
        skey = 'plan|' + p.name;
        const dead = deadOf(p, R, off);
        const mvRow = (g) => !!(S.moving && R[g] && S.moving.includes(steps[R[g][0]].id));
        const mvGs = R.map((_, g) => g).filter(mvRow), mvOne = mvGs.length && mvGs[mvGs.length - 1] - mvGs[0] === mvGs.length - 1;
        const slot = (g) => (!S.moving || (mvOne && (mvRow(g) || mvRow(g - 1))) ? '' : `<div class="ta-pm-vs" data-act="putat" data-g="${g}" title="Put ${mvGs.length === 1 ? 'it' : 'them'} here"></div>`);
        let gapShown = false;
        const gap = () => `<div class="ta-pm-sp gap"><span class="gl">step ${S.ins.row}<br>on the map</span><button type="button" class="ok" data-act="insdone" title="Done (Enter)">✓</button><button type="button" data-act="inscancel" title="Cancel (Esc)">✕</button></div>`;
        const spine = (g) => {
          const idx = R[g], ss = idx.map((k) => steps[k]), first = ss[0], actK = idx.find((k) => isAct(steps[k]));
          const bad = ss.find((st) => st.invalid && !st.spare), spare = ss.find((st) => st.invalid && st.spare), waiting = S.ins && idx[0] >= S.ins.at;
          if (focus == null && (ss.some((st) => st.id === S.focus) || (S.fresh != null && idx.includes(S.fresh)))) focus = g;
          const cls = (mvRow(g) ? ' moving' : '') + (S.unitRows && S.unitRows.has(g) ? ' unit' : '') + (S.sel.includes(first.id) ? ' sel' : '') + (actK != null && S.open === actK ? ' open' : '') +
            (first.skip ? ' skip' : bad ? ' bad' : spare ? ' spare' : '') + (S.fresh != null && idx.includes(S.fresh) ? ' fresh' : '') + (waiting ? ' wait' : '') + (tried && !tried.has(first.id) ? ' try' : '');
          let risk = '';
          if (!first.skip && !waiting) {
            let wp = null;
            for (const k of idx) { if (steps[k].nc) continue; const pr = perOf(steps[k]); if (pr && (!wp || pr.fail > wp.fail)) wp = pr; }
            if (wp && wp.fail >= 0.005) risk = `<span class="ta-pm-sk${wp.fail >= FLAG ? ' f' : ''}"><i style="width:${Math.round(100 * (1 - wp.fail))}%"></i></span>`;
          }
          let out = '';
          if (S.ins && !gapShown && idx[0] >= S.ins.at) { out += gap(); gapShown = true; }
          const dst = ss.find((st) => st.dep && !idx.some((k) => steps[k].id === st.dep));
          let dep = '';
          if (dst) { const dk = steps.findIndex((x) => x.id === dst.dep), dn = dk >= 0 ? rowOf(dk) + 1 + off : null;
            dep = `<span class="ta-pm-dep${dst.invalid ? ' x' : ''}" title="${dn ? 'Needs step ' + dn + ': it empties the tile this one goes to' : 'Needs a step that isn\'t on this shelf: the one that emptied the tile it goes to'}">↳${dn || '·'}</span>`; }
          const cls2 = bad && ss.some((st) => st.gone) ? cls.replace(' bad', ' bad gone') : cls;
          return out + slot(g) + `<div class="ta-pm-sp${cls2}" data-step="${g}" data-g="${g}" data-col="${g}" data-act="openstep"><span class="ta-pm-sn">${g + 1 + off}</span>${dep}${spineArt(ss)}<span class="ta-pm-gr"></span>` +
            `${bad || first.skip ? '' : spineNums(ss)}${risk}${spineGrip(OPTS.clickMove && !S.ins ? 'moverow' : '', g)}` +
            (S.ins ? '' : `<span class="ta-pm-qt"><button type="button" data-act="skip" data-g="${g}" title="${first.skip ? 'Use this step again' : 'Skip this step'} (${codeLabel(S.hkeys.hskip)})">${first.skip ? ICON.resume : ICON.pause}</button>` +
              `<button type="button" data-act="redorow" data-g="${g}" title="Redo this step (${codeLabel(S.hkeys.hredo)})">${ICON.redoStep}</button><button type="button" class="x" data-act="del" data-g="${g}" title="Remove this step (${codeLabel(S.hkeys.hdel)})">✕</button></span>` +
              `<button type="button" class="ta-pm-spl" data-act="sbranch" data-g="${g}" title="Branch here: another way from this step (a row below, the steps before it stay as they are)">+</button>`) + '</div>';
        };
        const opened = (run) => S.moving || S.ins || (p.go && p.go[run.k]) || (S.dry && !S.ins && run.gs.includes(S.dry.k - 1)) || run.gs.some((g) => {
          const idx = R[g], first = steps[idx[0]];
          return (S.open != null && idx.includes(S.open)) || (S.unitRows && S.unitRows.has(g)) || S.sel.includes(first.id) || (S.fresh != null && idx.includes(S.fresh)) || idx.some((k) => steps[k].id === S.focus);
        });
        const locked = groupsOf(S.locked || []).map((idx, g) => { const ss = idx.map((k) => S.locked[k]);
          return `<div class="ta-pm-sp done locked${ss.some((st) => st.status === 'diff') ? ' diff' : ''}" title="Already done (locked): ${rowTitle(ss)}"><span class="ta-pm-sn">${g + 1}</span>${spineArt(ss)}<span class="ta-pm-gr"></span>${spineNums(ss, true)}<span class="ta-pm-sg">✓</span></div>`; }).join('');
        // the open plan's rows a..b (a branch's rows before its start are in the rows of the plans above it)
        const rowsIn = (a, b) => { let row = '';
        for (const run0 of runsOf(R, steps)) {
          const run = { k: run0.k, gs: run0.gs.filter((g) => g >= a && g < b) };
          if (!run.gs.length) continue;
          if (!run.k) { row += run.gs.map(spine).join(''); continue; }
          const open = opened(run), name = grpName(p, run.k);
          if (open) row += `<div class="ta-pm-gw" data-grp="${run.k}"><button type="button" class="ta-pm-gt" data-act="gtoggle" data-k="${run.k}" data-gk="${run.k}" title="Click: fold · drag: move the group">${esc(name)} ▾</button>${run.gs.map(spine).join('')}</div>`;
          else {
            const rs = run.gs.map((g) => R[g].map((k) => steps[k])), ik = [], odds = [];
            for (const l of rs) { if (!ik.some((x) => x[0] === l[0].aI)) ik.push([l[0].aI, l[0].aTitle]); const a = l.find(isAct); if (a && a.r && !a.invalid && !a.nc && !sure(a.r)) odds.push(Math.round((a.r.pFoe || 0) * 100)); }
            const bad = rs.some((l) => l.some((st) => st.invalid && !st.spare && !st.skip)), g0 = run.gs[0], g1 = run.gs[run.gs.length - 1];
            const cls = (bad ? ' bad' : '') + (rs.every((l) => l[0].skip) ? ' skip' : '') + (run.gs.some(mvRow) ? ' moving' : '');
            if (S.ins && !gapShown && R[g0][0] >= S.ins.at) { row += gap(); gapShown = true; }
            row += slot(g0) + `<div class="ta-pm-gw shut" data-grp="${run.k}"><button type="button" class="ta-pm-gt" data-act="gtoggle" data-k="${run.k}" data-gk="${run.k}" title="Click: open · drag: move the group">${esc(name)} ▸</button>` +
              `<div class="ta-pm-sp fold${cls}" data-step="${g0}" data-col="${g0}" data-fold="${run.k}" data-act="gtoggle" data-k="${run.k}"><span class="ta-pm-sn">${g0 + 1 + off}–${g1 + 1 + off}</span>` +
              `<span class="ta-pm-fu">${ik.slice(0, 3).map(([a, t]) => icon(a, t)).join('')}</span><span class="ta-pm-fg">${rs.map((l) => l.map((st) => GLYPH[st.kind] || '').join('')).join(' ')}</span><span class="ta-pm-gr"></span>` +
              (odds.length ? `<span class="ta-pm-fo">${Math.min(...odds)}%${odds.length > 1 ? '+' : ''}</span>` : '') + `<span class="ta-pm-fc">${rs.length} step${rs.length === 1 ? '' : 's'}</span>${spineGrip(OPTS.clickMove ? 'gmove' : '', g0).replace('data-g=', `data-k="${run.k}" data-g=`)}</div></div>`;
          }
        }
        return row; };
        const tail = () => (S.ins && !gapShown ? gap() : '') + slot(R.length) + (S.ins ? '' : `<div class="ta-pm-sp next" title="Next step: select one of your units on the map">+</div>`);
        // the plan's family: its shelf on top, every branch a row under the plan it branches from (the open plan's path
        // live, the others faded: click one to open it)
        const chain = chainOf(p), root = chain[0];
        const dimRow = (q, qi, r) => { const ss = groupsOf(q.steps)[r].map((k) => q.steps[k]);
          return `<div class="ta-pm-sp dim${ss.some((st) => st.skip) ? ' skip' : ''}" data-act="tab" data-i="${qi}" data-plan="${qi}" data-col="${r}"><span class="ta-pm-sn">${r + 1 + off}</span>${spineArt(ss)}<span class="ta-pm-gr"></span>${spineNums(ss, true)}<span class="ta-pm-sg"></span></div>`; };
        const lane = (X) => {
          const xi = S.plans.indexOf(X), ci = chain.indexOf(X), s0 = splitOf(X), XR = groupsOf(X.steps);
          let inner = ci === 0 ? locked : '', end = R.length;
          if (ci >= 0) {
            const next = chain[ci + 1];
            end = next ? Math.min(splitOf(next), R.length) : R.length;
            inner += rowsIn(Math.min(s0, R.length), end) + (X === p ? tail() : '');
            if (next) for (let r = splitOf(next); r < XR.length; r++) inner += dimRow(X, xi, r);
          } else for (let r = s0; r < XR.length; r++) inner += dimRow(X, xi, r);
          if (X === root) return `<div class="ta-pm-row" data-lane="${xi}" data-end="${end}">${inner}</div>`;
          const par = parentOf(X), parQ = S.plans.indexOf(par), ck = X === p ? (currentRes() || {}).complete : (X.ck && X.ck.key === stepsKey(X) ? X.ck.c : null);
          let acts = '';
          if (X === p) {
            const have = new Set(p.steps.map((st) => st.id)), PR = groupsOf(par.steps);
            let left = 0; for (let r = s0; r < PR.length; r++) if (!have.has(par.steps[PR[r][0]].id)) left++;
            acts = `<div class="ta-pm-la"><button type="button" data-act="copyrest" ${left && !S.ins ? '' : 'disabled'} title="Plan ${esc(planLabel(par))}'s steps from here on, at the end of this branch: the ones that can be done now are live, the others wait (striped) until something here makes them possible">Copy what still fits${left ? ' (' + left + ')' : ''}</button>` +
              `<button type="button" data-act="ownshelf" title="Make this branch a shelf of its own (its own bookmark)">Own shelf</button></div>`;
          }
          return `<div class="ta-pm-row sub${X === p ? ' on' : ''}${ci >= 0 ? ' path' : ''}" data-lane="${xi}" data-par="${parQ}" data-at="${s0}" data-end="${end}">` +
            `<button type="button" class="ta-pm-lt" data-act="tab" data-i="${xi}" data-tab="${xi}"><b>${esc(planLabel(X))}</b><span>${ck == null ? '–' : pc(ck).replace(' ', '')}</span></button>${inner}${acts}</div>`;
        };
        let lanes = '';
        const walk = (X, n) => { lanes += lane(X); if (n < 30) for (const kq of kidsOf(X)) walk(kq, n + 1); };
        walk(root, 0);
        if (focus == null && S.unitRows && S.unitRows.size) focus = Math.max(...S.unitRows);
        S.focus = null;
        // a line above the shelf for what's going on: redoing a step, moving, trying, a selection, a better order
        const nSel = R.filter((idx) => S.sel.includes(steps[idx[0]].id)).length;
        const actIds = activeSteps().map((x) => x.id).join();
        const sg = !S.ins && CK.sug && CK.sug.baseIds.join() === actIds && CK.dismissed !== CK.sug.ids.join() ? CK.sug : null;
        const strip = S.ins ? '' :
          S.moving ? `<div class="ta-pm-banner move"><span><b>Move ${mvGs.length === 1 ? 'step ' + (mvGs[0] + 1 + off) : mvGs.length + ' steps'}</b>: click a yellow gap where ${mvGs.length === 1 ? 'it' : 'they'} should go (Esc: cancel)</span><button type="button" data-act="movecancel">Cancel</button></div>` :
          S.mm ? `<div class="ta-pm-banner move"><span><b>Move mode</b>: drag any step or group · on another step: group them · on a bookmark: copy there · on the red slot: delete</span><button type="button" class="dark" data-act="mmdone">Done</button></div>` :
          S.trial ? `<div class="ta-pm-banner trial"><span><b>Trying something</b>: plan ${esc(p.name)} is kept aside. Blue steps are new.</span><button type="button" class="dark" data-act="trykeep">Keep</button><button type="button" data-act="trydrop">Discard</button></div>` :
          nSel ? `<div class="ta-pm-selbar"><b>${nSel} selected</b>${POLICIES.map(([k, n]) => `<button type="button" data-act="selpol" data-p="${k}" title="${n} for all of them">${n}</button>`).join('')}` +
            `<button type="button" data-act="selskip" title="Skip them all (again: use them again)">⏸ Skip</button><button type="button" data-act="selcount" title="Don't count their chances (again: count them)">% Don't count</button><button type="button" data-act="grpsel" title="Make them a group (${keyLabel('group')})">Group</button><button type="button" data-act="selpick" title="Move: then click a gap">↕ Move</button><button type="button" data-act="selmove" data-w="top" title="Move them to the start">⤒ Start</button><button type="button" data-act="selmove" data-w="end" title="Move them to the end">⤓ End</button>` +
            `<button type="button" data-act="selretry" title="Retry from here: a new tab with the steps before these">Retry from here</button><button type="button" class="red" data-act="seldel">Remove</button><button type="button" data-act="selnone" title="Clear the selection (Esc)">×</button></div>` :
          sg ? `<div class="ta-pm-sug"><b>Fewer broken steps in another order</b> · works out completely ~${pc(sg.from.complete)} → ~${pc(sg.to.complete)} <button type="button" class="dark" data-act="applyorder">Use this order</button> <button type="button" data-act="dismissorder">Dismiss</button></div>` :
          S.edit ? '<div class="ta-pm-note2">Editing the played plan: the done steps are locked</div>' : '';
        h = bookmarksHTML(p, dead) + (strip ? `<div class="ta-pm-strip">${strip}</div>` : '') + `<div class="ta-pm-shelf"><div class="ta-pm-lanes">${lanes}</div></div>`;
      } else {
        const f = S.follow, todo = f.steps.filter((x) => x.status === 'todo'), nextSt = todo[0] || null;
        skey = 'play|' + f.src;
        const R = groupsOf(f.steps);
        const spine = (g) => {
          const ss = R[g].map((k) => f.steps[k]);
          const skipped = ss.every((st) => st.status === 'skipped'), diff = ss.find((st) => st.status === 'diff');
          const allDone = ss.every((st) => st.status !== 'todo' && st.status !== 'skipped'), isNext = ss.includes(nextSt);
          if (isNext) focus = g;
          const bad = !skipped && ss.some((st) => st.invalid && st.status === 'todo');
          const cls = skipped ? ' skip' : diff ? ' done diff' : allDone ? ' done' : isNext ? ' now' : '';
          return `<div class="ta-pm-sp${cls}${bad ? ' bad' : ''}" data-step="${g}" data-g="${g}" data-act="showrow"><span class="ta-pm-sn">${g + 1}</span>${allDone && !diff ? '<span class="ta-pm-ok">✓</span>' : ''}${spineArt(ss)}<span class="ta-pm-gr"></span>${spineNums(ss, true)}<span class="ta-pm-sg"></span>` +
            (ss.some((st) => st.status === 'todo') ? `<button type="button" class="ta-pm-spl" data-act="fbranch" data-g="${g}" title="Try another way from here: a new plan (tab); the old steps from here on wait on redo">+</button>` : '') + '</div>';
        };
        let row = '';
        for (const run of runsOf(R, f.steps)) {
          if (!run.k) { row += run.gs.map(spine).join(''); continue; }
          const live = run.gs.some((g) => R[g].some((k) => f.steps[k] === nextSt)) || (S.playOpen && S.playOpen[run.k]);
          const name = 'Group ' + run.k;
          if (live) row += `<div class="ta-pm-gw" data-grp="${run.k}"><button type="button" class="ta-pm-gt" data-act="pgtoggle" data-k="${run.k}">${name} ▾</button>${run.gs.map(spine).join('')}</div>`;
          else {
            const rs = run.gs.map((g) => R[g].map((k) => f.steps[k])), done = rs.every((l) => l.every((st) => st.status !== 'todo'));
            row += `<div class="ta-pm-gw shut" data-grp="${run.k}"><button type="button" class="ta-pm-gt" data-act="pgtoggle" data-k="${run.k}">${name} ▸</button><div class="ta-pm-sp fold${done ? ' done' : ''}" data-step="${run.gs[0]}" data-act="pgtoggle" data-k="${run.k}">` +
              `<span class="ta-pm-sn">${run.gs[0] + 1}–${run.gs[run.gs.length - 1] + 1}</span><span class="ta-pm-fu">${rs.slice(0, 3).map((l) => icon(l[0].aI, l[0].aTitle)).join('')}</span><span class="ta-pm-fg">${rs.map((l) => l.map((st) => GLYPH[st.kind] || '').join('')).join(' ')}</span><span class="ta-pm-gr"></span><span class="ta-pm-fc">${rs.length} step${rs.length === 1 ? '' : 's'}</span><span class="ta-pm-sg"></span></div></div>`;
          }
        }
        const sm = playSummary(f);
        h = `<div class="ta-pm-bks"><span class="ta-pm-bk on" data-tab="play"><span class="t"><b>${esc(srcLabel())}</b><span>${SICON.books}${groupsOf(f.steps).length}</span></span>` +
          `<span class="i">${sm ? `<span class="dn"><i></i>${sm.kills}</span><span class="ls"><i></i>${sm.lost}</span><span title="Dice luck">${pc(sm.luck).replace(' ', '')} luck</span>` : '<span>nothing done yet</span>'}</span></span></div>` +
          `<div class="ta-pm-shelf"><div class="ta-pm-lanes"><div class="ta-pm-row">${row}</div></div></div>`;
      }
      side.innerHTML = h;
      alignLanes();
      markDeps();
      side.dataset.skey = skey;
      side.classList.toggle('mm', !!S.mm);
      side.style.display = S.collapsed ? 'none' : 'flex';
      const sc = side.querySelector('.ta-pm-shelf');
      if (sc) {
        sc.scrollLeft = shelfLeft[skey] || 0;
        const it = focus != null && sc.querySelector(`.ta-pm-sp[data-step="${focus}"]`);
        if (it && focus !== shelfFocus) {
          const a = sc.getBoundingClientRect(), b = it.getBoundingClientRect(), k = a.width / (sc.offsetWidth || 1);
          if (b.left < a.left + 20 * k) sc.scrollLeft -= (a.left - b.left) / k + 40;
          else if (b.right > a.right - 20 * k) sc.scrollLeft += (b.right - a.right) / k + 40;
        }
        shelfFocus = focus;
        shelfLeft[skey] = sc.scrollLeft;
      }
      hovSync();
    }

    // ---- the hover card: a spine's numbers and its tools ----
    let hov = null, hovFor = null, hovT = null;
    const hb = (act, g, title, inner, cls, extra) => `<button type="button" data-act="${act}"${g != null ? ` data-g="${g}"` : ''}${extra || ''} class="${cls || ''}" title="${esc(title)}">${inner}</button>`;
    function hovHTML(t) {
      const off = offset();
      if (t.dataset.tab != null) {
        if (t.dataset.tab === 'new') return '';
        if (t.dataset.tab === 'play') {
          const sm = playSummary(S.follow);
          return `<div class="hh"><b>Plan ${esc(S.follow.src)}</b></div>` + (sm ? `<div class="hr">${sm.by.map(([k, n]) => `<span class="ta-pm-rx t-${k}">${faceHTML(null, k, 16)}<b>${SAY[k][0]}</b> ×${n}</span>`).join('')}</div>` +
            `<div class="hl"><span>Enemy units destroyed</span><b>${sm.kills} <i>(planned ${sm.pk})</i></b></div><div class="hl"><span>Your units lost</span><b>${sm.lost} <i>(planned ${sm.pl})</i></b></div><div class="hl"><span>Dice luck</span><b>${pc(sm.luck)}</b></div>` : '<div class="hw">Nothing done yet</div>');
        }
        const i = +t.dataset.tab, q = S.plans[i];
        if (!q) return '';
        const on = i === S.active, res = on ? currentRes() : null, ck = on ? (res && res.complete) : (q.ck && q.ck.key === stepsKey(q) ? q.ck.c : null);
        let kill = '', lost = '';
        if (on) { const d = deadOf(q, rows(), off), du = (L) => (L.length ? `<div class="hu">${L.map((u) => `<span class="ta-pm-du" title="${esc(u.t || '')} · step ${u.n}">${icon(u.ik, u.t)}<i>${u.n}</i></span>`).join('')}</div>` : '');
          kill = `<div class="hl"><span>Enemy units destroyed</span><b>${d.killedL.length}</b></div>${du(d.killedL)}`; lost = `<div class="hl"><span>Your units lost</span><b>${d.lostL.length}</b></div>${du(d.lostL)}`;
        } else { const e = evalPlans()[i] || {}; kill = `<div class="hl"><span>Enemy units destroyed</span><b>${e.kills || 0}</b></div>`; lost = `<div class="hl"><span>Your units lost</span><b>${e.lost || 0}</b></div>` + (e.broken ? `<div class="hx">${e.broken} step${e.broken === 1 ? '' : 's'} can't be done</div>` : ''); }
        const ng = new Set(q.steps.map((st) => st.grp).filter(Boolean)).size, nq = groupsOf(q.steps).length, par = parentOf(q);
        return `<div class="hh"><b>${par ? 'Branch' : 'Plan'} ${esc(planLabel(q))}</b><span class="hw">${nq} step${nq === 1 ? '' : 's'}${ng ? ' · ' + ng + ' group' + (ng === 1 ? '' : 's') : ''}</span></div>` +
          (par ? `<div class="hw">branches from plan ${esc(planLabel(par))} at step ${splitOf(q) + 1 + off}: the steps before it are the same</div>` : '') +
          `<div class="hl"><span>Works out completely</span><b>${ck == null ? (on ? '–' : 'open it to check') : pc(ck)}</b></div>${kill}${lost}` +
          (S.plans.length > 1 ? `<div class="hb">${hb('droptab', null, 'Delete ' + (par ? 'branch ' : 'plan ') + planLabel(q) + (kidsOf(q).length ? ' (its branches stay)' : ''), SICON.trash + ' Delete', 'red', ` data-i="${i}"`)}</div>` : '');
      }
      if (S.phase === 'play') {
        const f = S.follow, R = groupsOf(f.steps);
        if (t.dataset.k && !t.classList.contains('ta-pm-gt')) {
          const run = runsOf(R, f.steps).find((x) => x.k === t.dataset.k);
          return run ? `<div class="hh"><b>Group ${esc(run.k)}</b><span class="hw">${run.gs.length} steps</span></div><div class="hw">${run.gs.map((g) => `${g + 1} · ${rowWhat(R[g].map((k) => f.steps[k]))}`).join('<br>')}</div><div class="hw">Click to open it</div>` : '';
        }
        const g = +t.dataset.g, idx = R[g];
        if (!idx) return '';
        const ss = idx.map((k) => f.steps[k]), act = ss.find(isAct), diff = ss.find((st) => st.status === 'diff'), inv = ss.find((st) => st.status === 'todo' && st.invalid);
        let body = '';
        if (diff) { const e = diff.expected || {}, r = diff.real || {}; body = `<div class="hx" style="color:#d9480f">planned ${e.foe} · got ${r.foe}${diff.kind === 'attack' && e.own !== r.own ? ` · you ${r.own} (planned ${e.own})` : ''}</div>`; }
        else if (inv) body = `<div class="hx">${esc(inv.invalid)}</div>`;
        else if (act) body = `<div class="hr">${stepRes(act, act.r)}</div>`;
        const canSkip = ss.some((st) => st.status === 'todo'), skipped = ss.every((st) => st.status === 'skipped');
        return `<div class="hh"><b>${g + 1} · ${rowWhat(ss)}</b></div><div class="hw">${unitsLine(ss)}</div>${body}` +
          (canSkip || skipped ? `<div class="hb">${canSkip ? hb('ffix', g, 'Correct this step: plan mode opens with it taken out, make the new move / attack, then back to the checklist', ICON.redoStep + ' Correct') : ''}` +
            hb('fskip', g, skipped ? 'Expect this step again' : 'Skip this step', skipped ? ICON.resume : ICON.pause) + '</div>' : '');
      }
      const p = plan(), R = rows();
      if (t.dataset.plan != null) {
        const q = S.plans[+t.dataset.plan], col = +t.dataset.col, ss = q ? (groupsOf(q.steps)[col] || []).map((k) => q.steps[k]) : [];
        return ss.length ? `<div class="hh"><b>${col + 1 + off} · ${rowWhat(ss)}</b></div><div class="hw">${unitsLine(ss)} · in ${parentOf(q) ? 'branch' : 'plan'} ${esc(planLabel(q))} (not open): click to open it</div>` : '';
      }
      if (t.dataset.fold || t.classList.contains('ta-pm-gt')) {
        const k = t.dataset.fold || t.dataset.k, run = runsOf(R, p.steps).find((x) => x.k === k);
        if (!run) return '';
        const lines = run.gs.map((g) => { const ss = R[g].map((x) => p.steps[x]), a = ss.find(isAct), bad = ss.find((st) => st.invalid && !st.spare);
          return `<div class="hg${ss[0].skip ? ' s' : ''}"><b>${g + 1 + off}</b> ${rowWhat(ss)} ${bad ? `<span class="hx">· ${esc(bad.invalid)}</span>` : a && a.r ? `<span>· ${a.r.hD}→${a.r.chosenFoe} · ${pc(a.r.pFoe)}</span>` : ''}</div>`; }).join('');
        const open = !t.dataset.fold;
        return `<div class="hh"><b>${esc(grpName(p, k))}</b><span class="hw">${run.gs.length} step${run.gs.length === 1 ? '' : 's'}</span></div>${lines}` +
          `<div class="hb">${hb('gtoggle', null, open ? 'Fold it into one spine' : 'Open it', open ? 'Fold' : 'Open', '', ` data-k="${k}"`)}${hb('grename', null, 'Rename the group', 'Rename', '', ` data-k="${k}"`)}` +
          `${hb('ungroup', null, 'The steps stay, only the group goes', 'Ungroup', '', ` data-k="${k}"`)}${hb('gdel', null, 'Remove the group with its steps', SICON.trash, 'red', ` data-k="${k}"`)}</div>`;
      }
      const g = +t.dataset.g, idx = R[g];
      if (!idx || t.classList.contains('locked')) return '';
      const ss = idx.map((k) => p.steps[k]), first = ss[0], act = ss.find(isAct), res = currentRes();
      const bad = ss.find((st) => st.invalid && !st.spare), spare = ss.find((st) => st.invalid && st.spare);
      const chip = first.skip ? '<span class="ta-pm-chip">skipped</span>' : act ? (act.pick ? '<span class="ta-pm-chip custom">Custom</span>' : `<span class="ta-pm-rx t-${S.policy}" style="font-size:10px">${faceHTML(act.aI, S.policy, 16)}<b>${polName(S.policy)}</b></span>`) : '';
      let risk = '';
      let wp = null; for (const k of idx) { if (p.steps[k].nc) continue; const pr = perOf(p.steps[k]); if (pr && (!wp || pr.fail > wp.fail)) wp = pr; }
      if (first.nc) risk = `<div class="hw">Not counted: its chances are left out of the plan's numbers</div>`;
      else if (!first.skip && wp && wp.fail >= 0.005) risk = `<div class="hk${wp.fail >= FLAG ? ' f' : ''}">works ${pc(1 - wp.fail)} (plan check, ${res ? res.n : ''} runs)${wp.why ? ' · breaks: ' + esc(wp.why) : ''}</div>`;
      const ap = act && perOf(act);
      if (ap && ap.spare >= 0.05 && !act.invalid) risk += `<div class="hw">not needed ${pc(ap.spare)}: the target is already destroyed by then</div>`;
      // the results to click right here (no trip to the panel on the map)
      let picks = '';
      if (act && act.r && !first.skip && !bad && !S.ins) {
        const vrow = (dist, side, chosen, label) => { const vals = []; for (let v = dist.length - 1; v >= 0; v--) if (Math.round(dist[v] * 100) > 0) vals.push(v);
          return vals.length < 2 ? '' : `<div class="hv"><span>${label}</span>${vals.map((v) => `<button type="button" class="${v === chosen ? 'on' : ''}" data-act="hpick" data-g="${g}" data-side="${side}" data-v="${v}" title="Plan this result">${v}<i>${Math.round(dist[v] * 100)}</i></button>`).join('')}</div>`; };
        const r = act.r;
        picks = vrow(r.foe, 'foe', r.chosenFoe, (r.kind === 'fix' ? 'fixed ' : 'enemy ') + r.hD + ' →') + (r.plainOwn ? '' : vrow(r.own, 'own', r.chosenOwn, 'you ' + r.hA + ' →'));
        if (picks) picks += `<div class="hw">keys: ${['hp1', 'hp2', 'hp3', 'hp4'].map((a) => codeLabel(S.hkeys[a])).join(' ')} outcome · ${codeLabel(S.hkeys.hworse)} ${codeLabel(S.hkeys.hbetter)} worse / better</div>`;
      }
      return `<div class="hh"><b>${g + 1 + off} · ${rowWhat(ss)}</b>${chip}</div><div class="hw">${unitsLine(ss)}${first.grp ? ' · in ' + esc(grpName(p, first.grp)) : ''}</div>` + picks +
        (bad || spare ? `<div class="hx${bad ? '' : ' s'}">${esc((bad || spare).invalid)}</div>` + (bad ? `<div class="hw">${ss.some((st) => st.gone) ? 'Gone: its unit was lost in an earlier step, it can\'t come back' : 'Waiting: it comes back by itself once an earlier step makes it possible'}</div>` : '') : act && !first.skip ? `<div class="hr">${stepRes(act, act.r)}</div>` : '') + risk +
        `<div class="hb">${hb('skip', g, first.skip ? 'Use this step again' : 'Skip this step (it stays on the shelf)', first.skip ? ICON.resume : ICON.pause)}${hb('redorow', g, 'Redo this step: make its move / attack again on the map', ICON.redoStep)}` +
        `${hb('grpnew', g, first.grp ? 'Take it out of ' + grpName(p, first.grp) : (S.sel.length ? 'Group it with the selected steps' : 'Group it with the step before'), SICON.group + (first.grp ? ' Out' : ''))}` +
        `${hb('nocount', g, first.nc ? 'Count its chances again' : 'Don\'t count its chances: left out of "works out" on the bookmark and of the order check (for steps you don\'t care about, e.g. far from the fight)', first.nc ? SICON.pct + ' Count' : SICON.pctOff, first.nc ? 'on' : '')}${hb('del', g, 'Remove this step', SICON.trash, 'red')}</div>`;
    }
    const unitsLine = (ss) => { const a = ss.find(isAct); return esc(ss[0].aTitle || 'Unit') + (a ? (a.kind === 'fix' ? ' fixes ' : ' → ') + esc(a.dTitle || '') : ss[0].kind === 'build' ? ' (built)' : ''); };
    function hovShow(t) {
      if (!hov || sd || S.drag != null) return;
      const html = hovHTML(t);
      if (!html) { hovHide(); return; }
      hovFor = t; hov.innerHTML = html; hov.style.display = 'flex';
      const d = dock.getBoundingClientRect(), k = d.width / (dock.offsetWidth || 1), r = t.getBoundingClientRect();
      const W = hov.offsetWidth, x = (r.left + r.right) / 2 - d.left;
      hov.style.left = Math.round(Math.max(4, Math.min(x / k - W / 2, dock.offsetWidth - W - 4))) + 'px';
      // v0.24.14: above the spine's cap and its number circle, so neither is covered
      const up = t.querySelector && t.querySelector('.ta-pm-cap') ? 54 : 10;
      hov.style.bottom = Math.round((d.bottom - r.top) / k + up) + 'px';
    }
    function hovHide() { if (hov) { hov.style.display = 'none'; hov.innerHTML = ''; } hovFor = null; }
    // after a redraw the spine under the card is a new element: find it again (or close the card)
    function hovSync() {
      if (!hovFor || !hov || hov.style.display === 'none') return;
      const t = hovFor, sel = t.dataset.tab != null ? `[data-tab="${t.dataset.tab}"]` : t.dataset.fold ? `[data-fold="${t.dataset.fold}"]` : t.classList.contains('ta-pm-gt') ? `.ta-pm-gt[data-k="${t.dataset.k}"]` : `.ta-pm-sp[data-g="${t.dataset.g}"]`;
      const n = side.querySelector(sel);
      if (n && shelfMode()) hovShow(n); else hovHide();
    }
    function hovOver(e) {
      if (!shelfMode()) return;
      const t = e.target.closest && e.target.closest('.ta-pm-sp:not(.next):not(.gap):not(.trash), .ta-pm-bk, .ta-pm-gt, .ta-pm-lt');
      clearTimeout(hovT);
      if (t) { if (t !== hovFor) hovT = setTimeout(() => hovShow(t), hovFor ? 0 : 40); }
      else if (!(e.target.closest && e.target.closest('#ta-pm-hov'))) hovT = setTimeout(hovHide, 250);
    }

    // ---- groups ----
    // the open plan's steps with these ids get group k (null: out of any group); runs stay where they are
    function setGrp(ids, k) { for (const st of plan().steps) if (ids.includes(st.id)) { if (k) st.grp = k; else delete st.grp; } }
    const idsOfRow = (g) => (rows()[g] || []).map((k) => plan().steps[k].id);
    const idsOfGrp = (k) => plan().steps.filter((st) => st.grp === k).map((st) => st.id);
    // rows into a new group: they move together to where the first one is
    function makeGroup(ids) {
      const R = rowSteps(), on = (r) => ids.includes(r[0].id), pick = R.filter(on);
      if (pick.length < 1) return;
      const p = plan(), k = nextGrp(p), first = R.findIndex(on);
      const rest = R.filter((r) => !on(r)), pos = R.slice(0, first).filter((r) => !on(r)).length;
      clearSel();
      edit('Made ' + grpName(p, k), () => {
        plan().steps = rest.slice(0, pos).concat(pick, rest.slice(pos)).flat();
        setGrp(pick.flat().map((st) => st.id), k);
      }, { focus: pick[0][0].id });
    }
    // the hover card's group button: out of its group, or into a group with the selection / the step before
    function groupRow(g) {
      const p = plan(), R = rowSteps(), r = R[g];
      if (!r) return;
      if (r[0].grp) { const ids = r.map((st) => st.id); return edit('Took step ' + (g + 1 + offset()) + ' out of ' + grpName(p, r[0].grp), () => setGrp(ids, null)); }
      if (S.sel.length) return makeGroup(Array.from(new Set(S.sel.concat(r.map((st) => st.id)))));
      if (!g) { toast('No step before it: select the steps to group (Shift+click), then Group'); return; }
      const prev = R[g - 1];
      if (prev[0].grp) { const k = prev[0].grp; return edit('Put step ' + (g + 1 + offset()) + ' into ' + grpName(p, k), () => setGrp(r.map((st) => st.id), k)); }
      makeGroup(prev.concat(r).map((st) => st.id));
    }
    function ungroup(k) { const p = plan(); edit('Ungrouped ' + grpName(p, k), () => { setGrp(idsOfGrp(k), null); if (p.gn) delete p.gn[k]; }); }
    function renameGroup(k) {
      const p = plan(), v = w.prompt('Name of ' + grpName(p, k), grpName(p, k));
      if (v == null) return;
      p.gn = p.gn || {};
      if (v.trim()) p.gn[k] = v.trim().slice(0, 24); else delete p.gn[k];
      persist(); render();
    }
    function dropGroup(k) { const p = plan(), ids = idsOfGrp(k), nr = rows().filter((r) => ids.includes(p.steps[r[0]].id)).length; edit('Removed ' + grpName(p, k) + ' (' + nr + ' step' + (nr === 1 ? '' : 's') + ')', () => { p.steps = p.steps.filter((st) => !ids.includes(st.id)); }, { undoToast: true }); }
    function toggleGroup(k) { const p = plan(); p.go = p.go || {}; if (p.go[k]) delete p.go[k]; else p.go[k] = true; persist(); render(); }
    // copy steps into another plan (at its end) or a new one; their group comes along under a free letter there
    function copySteps(ids, to, where) {
      const src = plan().steps.filter((st) => ids.includes(st.id));
      if (!src.length) return;
      const target = to === 'new' ? { name: nextName(), steps: [] } : S.plans[to];
      if (!target) return;
      const map = {}, copy = src.map((st) => { const o = bare(st); o.id = newId();
        if (o.grp) { if (!map[o.grp]) { map[o.grp] = nextGrp({ steps: target.steps.concat(Object.values(map).map((x) => ({ grp: x }))) }); if (plan().gn && plan().gn[o.grp]) (target.gn = target.gn || {})[map[o.grp]] = plan().gn[o.grp]; } o.grp = map[o.grp]; }
        return o; });
      if (to === 'new') { target.pre = plan().pre ? plan().pre.slice() : undefined; target.steps = copy; S.plans.push(target); }
      else target.steps = where === 'start' ? copy.concat(target.steps) : target.steps.concat(copy);   // v0.26: at its start or its end
      treeMemo = null; persist(); render();
      const nr = groupsOf(copy).length;
      toast(`Copied ${nr} step${nr === 1 ? '' : 's'} into plan ${target.name}${to === 'new' ? ' (new)' : where === 'start' ? ' (at the start)' : ' (at the end)'}`);
    }
    function askCopy(ids, to, what) {
      const name = to === 'new' ? 'a new plan' : 'plan ' + S.plans[to].name;
      S.copyAsk = { ids, to };
      if (!toastEl) return;
      toastEl.innerHTML = `Copy ${esc(what)} into ${esc(name)}? ` + (to === 'new' ? '<button type="button" data-act="copyok">Copy</button>' :
        '<button type="button" data-act="copyok" data-w="end" title="After its last step">At the end</button><button type="button" data-act="copyok" data-w="start" title="Before its first step">At the start</button>') + '<button type="button" data-act="copyno">Cancel</button>';
      toastEl.style.display = 'block';
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.style.display = 'none'; S.copyAsk = null; }, 9000);
    }
    // a drop on the shelf: the moved rows go in at gap g (a row number of the list as it is); groups as described
    // in the doc: between two steps of one group → into it, elsewhere → out of it (a group keeps its own letter)
    function shelfDrop(ids, g, how) {
      const R = rowSteps(), mv = (r) => ids.includes(r[0].id), block = R.filter(mv);
      if (!block.length) return;
      const rest = R.filter((r) => !mv(r)), pos = R.slice(0, g).filter((r) => !mv(r)).length;
      const L = rest[pos - 1], Rr = rest[pos], own = block[0][0].grp;
      let k;
      if (how.onto != null) {
        const tgt = R[how.onto];
        k = tgt[0].grp || nextGrp(plan());
        if (!tgt[0].grp) how.alsoGrp = tgt.map((st) => st.id);
      } else if (how.group) k = own;
      else if (L && Rr && L[0].grp && L[0].grp === Rr[0].grp) k = L[0].grp;
      else if (own && ((L && L[0].grp === own) || (Rr && Rr[0].grp === own))) k = own;
      else k = null;
      const out = rest.slice(0, pos).concat(block, rest.slice(pos)).flat();
      const same = out.map((st) => st.id).join() === plan().steps.map((st) => st.id).join() && block.every((r) => (r[0].grp || null) === (k || null)) && !how.alsoGrp;
      if (same) { render(); return; }
      clearSel();
      const n = block.length, p = plan();
      const label = how.onto != null ? (how.alsoGrp ? 'Grouped ' + (n + 1) + ' steps' : 'Put ' + (n === 1 ? 'a step' : n + ' steps') + ' into ' + grpName(p, k)) :
        how.group ? 'Moved ' + grpName(p, own) : k && k !== own ? 'Put ' + (n === 1 ? 'a step' : n + ' steps') + ' into ' + grpName(p, k) : !k && own ? 'Took ' + (n === 1 ? 'a step' : n + ' steps') + ' out of ' + grpName(p, own) : rowLabel(n, 'Moved');
      edit(label, () => { plan().steps = out; if (!how.group) setGrp(block.flat().map((st) => st.id).concat(how.alsoGrp || []), k); }, { focus: block[0][0].id, undoToast: true });
    }

    // ---- dragging on the shelf: the grip at a spine's foot (or the group's label); hold any step: move mode ----
    let sd = null, sdJust = 0;
    function shelfDown(e) {
      if (e.button !== 0 || S.phase !== 'plan' || S.ins || !shelfMode()) return;
      const t = e.target.closest('.ta-pm-sp, .ta-pm-gt');
      if (!t) { if (e.target.closest('.ta-pm-shelf') && !e.target.closest('button, .ta-pm-la, .ta-pm-lt')) startBand(e); return; }
      if (e.shiftKey && !S.mm && !t.matches('.locked, .next, .gap, .trash') && !e.target.closest('button, .ta-pm-gt')) { startBand(e); return; }   // the grip too: with Shift it sweeps, it doesn't drag
      if (t.matches('.locked, .next, .gap, .trash') || e.target.closest('.ta-pm-spl, .ta-pm-qt')) return;   // v0.26.1: Shift + drag over spines: all of them (added); a Shift+click stays a range
      const gk = t.classList.contains('ta-pm-gt') ? t.dataset.k : t.dataset.fold || null;
      const onGrip = !!e.target.closest('.ta-pm-sg') || t.classList.contains('ta-pm-gt');
      sd = { t, gk, g: t.dataset.g != null ? +t.dataset.g : null, x0: e.clientX, y0: e.clientY, grip: onGrip || !!S.mm, moved: false };
      sd.timer = setTimeout(() => { if (sd && !sd.moved) { S.mm = true; sd.grip = true; side.classList.add('mm'); renderSide(); sd.t = refind(sd); } }, 450);
      w.addEventListener('pointermove', shelfMove, true); w.addEventListener('pointerup', shelfUp, true); w.addEventListener('pointercancel', shelfEnd, true);
    }
    // drag a box over empty shelf space (v0.23): the spines it touches are selected (Shift / Ctrl: added to the selection)
    function startBand(e) {
      const sr = side.getBoundingClientRect(), k = dock.getBoundingClientRect().width / (dock.offsetWidth || 1);
      const x0 = e.clientX, y0 = e.clientY, keep = e.shiftKey || e.ctrlKey || e.metaKey ? S.sel.slice() : [];
      let band = null, ids = null;
      const move = (ev) => {
        if (!band && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!band) { band = document.createElement('div'); band.className = 'ta-pm-band'; side.appendChild(band); hovHide(); }
        const l = Math.min(x0, ev.clientX), r = Math.max(x0, ev.clientX), t = Math.min(y0, ev.clientY), b = Math.max(y0, ev.clientY);
        Object.assign(band.style, { left: (l - sr.left) / k + 'px', top: (t - sr.top) / k + 'px', width: (r - l) / k + 'px', height: (b - t) / k + 'px' });
        const R = rows(), steps = plan().steps, runs = runsOf(R, steps), set = new Set(keep);
        side.querySelectorAll('.ta-pm-sp[data-g]:not(.dim), .ta-pm-sp.fold').forEach((sp) => {
          const q = sp.getBoundingClientRect(), hit = !(q.right < l || q.left > r || q.bottom < t || q.top > b);
          const gs = sp.dataset.fold ? ((runs.find((x) => x.k === sp.dataset.fold) || {}).gs || []) : [+sp.dataset.g];
          if (hit) for (const g of gs) for (const i of R[g] || []) set.add(steps[i].id);
          sp.classList.toggle('sel', hit || gs.some((g) => R[g] && keep.includes(steps[R[g][0]].id)));
        });
        ids = [...set];
      };
      const up = () => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true); w.removeEventListener('pointercancel', up, true);
        if (!band) return;
        band.remove(); sdJust = Date.now();
        S.sel = ids || keep; S.open = null; renderSide();
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true); w.addEventListener('pointercancel', up, true);
    }
    const refind = (d) => (d.gk ? side.querySelector(`.ta-pm-gw[data-grp="${d.gk}"]`) : side.querySelector(`.ta-pm-sp[data-g="${d.g}"]`)) || d.t;
    function shelfMove(e) {
      const d = sd;
      if (!d) return;
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
        clearTimeout(d.timer);
        if (!d.grip) { shelfEnd(); return; }
        d.moved = true; hovHide();
        d.ids = d.gk ? idsOfGrp(d.gk) : (S.sel.includes((plan().steps[(rows()[d.g] || [])[0]] || {}).id) ? S.sel.slice() : idsOfRow(d.g));
        const src = d.gk ? side.querySelector(`.ta-pm-gw[data-grp="${d.gk}"]`) : refind(d);
        d.src = src;
        const dk = dock.getBoundingClientRect(); d.k = dk.width / (dock.offsetWidth || 1);
        d.ghost = src.cloneNode(true); d.ghost.classList.add('ta-pm-ghost'); d.ghost.removeAttribute('data-step');
        side.appendChild(d.ghost);
        src.classList.add('lift');
        // the red slot to delete: right next to where it came from
        d.trash = document.createElement('div'); d.trash.className = 'ta-pm-sp trash'; d.trash.innerHTML = SICON.trash + '<span>drop to delete</span>';
        src.after(d.trash);
        d.mark = document.createElement('div'); d.mark.className = 'ta-pm-mark'; side.querySelector('.ta-pm-row').appendChild(d.mark);
        document.documentElement.classList.add('ta-pm-dragging');
      }
      // the ghost follows the pointer
      const sr = side.getBoundingClientRect();
      d.ghost.style.left = ((e.clientX - sr.left) / d.k - 20) + 'px'; d.ghost.style.top = ((e.clientY - sr.top) / d.k - 60) + 'px';
      // near the shelf's ends it scrolls
      const sc = side.querySelector('.ta-pm-shelf'), a = sc.getBoundingClientRect();
      if (e.clientX < a.left + 40 * d.k) sc.scrollLeft -= 14; else if (e.clientX > a.right - 40 * d.k) sc.scrollLeft += 14;
      d.ghost.style.display = 'none';
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      d.ghost.style.display = '';
      side.querySelectorAll('.ta-pm-bk.drop, .ta-pm-bkn.drop, .trash.hot').forEach((x) => x.classList.remove('drop', 'hot'));
      d.target = null; d.mark.style.display = 'none';
      const tab = hit && hit.closest('.ta-pm-bk[data-tab], .ta-pm-bkn');
      if (tab && (tab.classList.contains('ta-pm-bkn') || +tab.dataset.tab !== S.active)) { tab.classList.add('drop'); d.target = { tab: tab.classList.contains('ta-pm-bkn') ? 'new' : +tab.dataset.tab }; return; }
      if (hit && hit.closest('.trash')) { d.trash.classList.add('hot'); d.target = { trash: true }; return; }
      if (e.clientY < a.top - 10 * d.k || e.clientY > a.bottom + 10 * d.k) return;
      // which row of the shelf (a branch's sub-row or the shelf's), then before the first spine whose middle is right of the pointer
      const lanesEl = [...side.querySelectorAll('.ta-pm-lanes > .ta-pm-row')];
      const row = lanesEl.find((l) => { const b = l.getBoundingClientRect(); return e.clientY >= b.top && e.clientY <= b.bottom; }) || side.querySelector('.ta-pm-row.on') || lanesEl[0];
      const rr = row.getBoundingClientRect();
      const items = [...row.querySelectorAll('.ta-pm-sp[data-g], .ta-pm-sp[data-fold]')].filter((x) => !x.closest('.lift') && !x.classList.contains('lift'));
      if (!items.length && !row.querySelector('.ta-pm-sp.next')) { d.mark.style.display = 'none'; return; }
      if (d.mark.parentNode !== row) row.appendChild(d.mark);
      let gap = +row.dataset.end || rows().length, at = null, onto = null;
      for (const it of items) {
        const b = it.getBoundingClientRect(), mid = (b.left + b.right) / 2;
        if (!d.gk && !it.dataset.fold && Math.abs(e.clientX - mid) < (b.right - b.left) * 0.22 && e.clientY > b.top && e.clientY < b.bottom) { onto = +it.dataset.g; at = it; break; }
        if (e.clientX < mid) { gap = +it.dataset.step; at = it; break; }
      }
      if (onto != null) {
        d.target = { g: onto + 1, onto };
        at.classList.add('ontohot'); d.onto = at;
        return;
      }
      if (d.onto) { d.onto.classList.remove('ontohot'); d.onto = null; }
      // a group isn't dropped into another group: before or after it
      if (d.gk && at) { const gw = at.closest('.ta-pm-gw'); if (gw && gw.dataset.grp !== d.gk) { const first = gw.querySelector('.ta-pm-sp[data-step]'); gap = +first.dataset.step; at = gw; } }
      d.target = { g: gap };
      const ab = at ? at.getBoundingClientRect() : null, last = items[items.length - 1], lb = last ? last.getBoundingClientRect() : null;
      const x = ab ? ab.left - 5 * d.k : lb ? lb.right + 3 * d.k : rr.left + 12 * d.k;
      d.mark.style.display = 'block'; d.mark.style.left = ((x - rr.left) / d.k) + 'px';
    }
    function shelfUp() {
      const d = sd;
      shelfEnd();
      if (!d || !d.moved) return;
      sdJust = Date.now();
      const tg = d.target;
      if (!tg) { render(); return; }
      const p = plan(), nr = rows().filter((r) => d.ids.includes(p.steps[r[0]].id)).length;
      const what = d.gk ? grpName(p, d.gk) + ' (' + nr + ' step' + (nr === 1 ? '' : 's') + ')' : nr === 1 ? 'this step' : nr + ' steps';
      if (tg.tab != null) { render(); askCopy(d.ids, tg.tab, what); return; }
      if (tg.trash) { clearSel(); edit('Removed ' + what, () => { p.steps = p.steps.filter((st) => !d.ids.includes(st.id)); }, { undoToast: true }); return; }
      shelfDrop(d.ids, tg.g, { onto: tg.onto, group: !!d.gk });
    }
    function shelfEnd() {
      const d = sd; sd = null;
      w.removeEventListener('pointermove', shelfMove, true); w.removeEventListener('pointerup', shelfUp, true); w.removeEventListener('pointercancel', shelfEnd, true);
      document.documentElement.classList.remove('ta-pm-dragging');
      if (!d) return;
      clearTimeout(d.timer);
      if (d.ghost) d.ghost.remove();
      if (d.trash) d.trash.remove();
      if (d.mark) d.mark.remove();
      if (d.src) d.src.classList.remove('lift');
      if (d.onto) d.onto.classList.remove('ontohot');
      side.querySelectorAll('.drop, .hot').forEach((x) => x.classList.remove('drop', 'hot'));
      if (sideLater) renderSide();
    }
    function endMoveMode() { if (!S.mm) return; S.mm = false; renderSide(); }

    // the shelf at the foot of what you see, as wide as there's room: windows of other scripts and the beta's
    // buttons down there (zoom, undo, next unit) keep their place, the shelf ends before them
    function placeShelf() {
      const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
      const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : document.documentElement.clientHeight;
      const k = uiK(), m = 10 / s, H = dock.offsetHeight * k / s, up = 64 * k / s;   // up: the bookmarks above it
      const bottom = oy + vh - m - Math.min(S.shelfDy || 0, Math.max(0, vh * s - 260)) / s, top0 = bottom - H - up;
      let left = ox + m, right = ox + vw - m;
      for (const o of avoidList()) {
        const r = avoidRect(o);
        if (!r || r.bottom <= top0 || r.top >= bottom || r.right <= left || r.left >= right) continue;
        if ((r.left + r.right) / 2 > (left + right) / 2) right = Math.min(right, r.left - 8 / s); else left = Math.max(left, r.right + 8 / s);
      }
      const W = Math.max(520, Math.round((right - left) * s / k));
      // the list's height limit (it ends above the Mini-map) isn't the shelf's: as tall as there's room, its rows scroll beyond
      if (side) { const mh = Math.max(200, Math.round((vh * s - 90) / k)) + 'px'; if (side.style.maxHeight !== mh) side.style.maxHeight = mh; }
      const key = ['shelf', left.toFixed(1), bottom.toFixed(1), W, H.toFixed(1), s.toFixed(4), k].join('|');
      if (key === dockKey || dockDrag) return;
      dockKey = key;
      if (dock.style.width !== W + 'px') dock.style.width = W + 'px';
      dock.style.transform = `translate(${left}px, ${bottom - dock.offsetHeight * k / s}px) scale(${k / s})`;
    }

    // ---- marks with a sign: presets for what you mark most (art reach, danger, …); Shift+right-click paints the last one
    const MARK_P = [['⌖', 'Art reach', '#e03131'], ['!', 'Danger', '#f59f00'], ['◎', 'Target', '#c2255c'], ['⚑', 'Go here', '#1c7ed6'], ['▣', 'Hold', '#2f9e44'], ['?', 'Unsure', '#868e96']];
    const markSign = (txt) => (txt ? MARK_P.find((m) => txt === m[0] || txt.startsWith(m[0] + ' ')) : null) || null;
    function markPreset(sym) {
      if (!S.noteAt) return;
      const rest = (S.marks[S.noteAt] || '').trim(), old = markSign(rest);
      const txt = old ? rest.slice(old[0].length).trim() : rest;
      S.marks[S.noteAt] = (sym + (txt ? ' ' + txt : '')).slice(0, 60);
      S.lastMark = sym;
      S.noteAt = null; persist(); render();
    }
    function paintMark(c) {
      if (!c || !S.lastMark) return false;
      const k = A.X(c) + ',' + A.Y(c);
      if (S.marks[k] === S.lastMark) return true;
      S.marks[k] = S.lastMark; persist(); render();
      return true;
    }

    // the open step's result panel, next to its target (Action Preview's look,
    // values you can click)
    function renderPin() {
      if (!pin) return;
      const st = S.phase === 'plan' && S.open != null ? plan().steps[S.open] : null;
      if (!st || !st.r || st.invalid || S.clean) { pin.style.display = 'none'; pin.innerHTML = ''; pin.dataset.step = ''; return; }
      const ap = AP(), fade = ap && ap.style && ap.style.fade ? ap.style.fade : (c) => c;
      const r = st.r, cA = st.aC || '#8ccfff', cF = st.dC || '#ff9b9b';
      const pend = S.pending && S.pending.i === S.open ? S.pending : null;
      const row = (dist, side, chosen, color) => {
        const vals = []; for (let v = dist.length - 1; v >= 0; v--) if (Math.round(dist[v] * 100) > 0) vals.push(v);
        const best = vals.reduce((a, b) => (dist[b] > dist[a] ? b : a), vals[0]);
        const close = vals.filter((v) => Math.round(dist[v] * 100) >= Math.round(dist[best] * 100) - closeCall());
        const isTop = (v) => (close.length > 1 ? close.indexOf(v) !== -1 : v === best);
        return {
          vals: vals.map((v) => `<td><button type="button" class="ta-v${isTop(v) ? ' top' : ''}${v === chosen ? ' chosen' : ''}${pend && pend.side === side && pend.v === v ? ' pend' : ''}" ` +
            `data-act="pick" data-side="${side}" data-v="${v}" title="Plan this result" style="color:${isTop(v) && close.length > 1 ? '#fff' : fade(color, dist[v])}">${v}</button></td>`).join(''),
          pcts: vals.map((v) => `<td class="ta-p" style="color:${fade(color, dist[v])}">${Math.round(dist[v] * 100)}</td>`).join(''),
          n: vals.length,
        };
      };
      let table = '';
      if (r.kind === 'fix') {
        const f = row(r.foe, 'foe', r.chosenFoe, cF);
        table = `<tr><td class="ta-b" style="color:${cF}">${r.hD} →</td>${f.vals}</tr><tr><td class="ta-pl">%</td>${f.pcts}</tr>`;
      } else {
        const f = row(r.foe, 'foe', r.chosenFoe, cF);
        if (r.plainOwn) {
          table = `<tr><td class="ta-b" style="color:${cA}">${r.hA} →</td><td colspan="${f.n}"><span style="color:${cA};font-weight:800">${r.hA}</span></td></tr>`;
        } else {
          const o = row(r.own, 'own', r.chosenOwn, cA);
          table = `<tr><td class="ta-b" style="color:${cA}">${r.hA} →</td>${o.vals}</tr><tr><td class="ta-pl">%</td>${o.pcts}</tr>`;
        }
        table += `<tr><td class="ta-pl">%</td>${f.pcts}</tr><tr><td class="ta-b" style="color:${cF}">${r.hD} →</td>${f.vals}</tr>`;
      }
      const later = rows().length - 1 - rowOf(S.open);
      const sp = (r.splash || []).filter((x) => x.to < x.from);
      let foot = `plan ${esc(plan().name)} continues with <b>${r.kind === 'fix' ? esc(st.dTitle) + ' ' + r.chosenFoe : esc(st.dTitle) + ' ' + r.chosenFoe + (r.plainOwn ? '' : ' · you ' + r.chosenOwn)}</b>` +
        (sp.length ? `<br>splash: ${sp.map((x) => esc(x.title) + ' ' + x.from + ' → ' + x.to + (x.mine ? ' (yours)' : '')).join(', ')}` : '') +
        `<br><button type="button" class="ta-pm-nc${st.nc ? ' on' : ''}" data-act="nocount" data-g="${rowOf(S.open)}" title="${st.nc ? 'Count its chances again' : 'Leave its chances out of the plan\'s numbers (works out completely, the order check)'}">${st.nc ? '% not counted · count again' : 'Don\'t count its chances'}</button>`;
      if (pend) {
        const newName = nextName();
        foot = `<b style="color:#fff">${pend.side === 'foe' ? esc(st.dTitle) : 'your unit'} ${pend.v}</b> instead of ${pend.side === 'foe' ? r.chosenFoe : r.chosenOwn}: ` +
          `step ${rowNo(S.open)} has ${later} step${later === 1 ? '' : 's'} after it.` +
          `<div class="ta-pm-ask"><button type="button" class="main" data-act="fork">New plan ${newName} from here<span>plan ${esc(plan().name)} stays as it is</span></button>` +
          `<button type="button" data-act="change">Change plan ${esc(plan().name)}<span>the steps after it are re-simulated</span></button>` +
          `<button type="button" class="cancel" data-act="cancelpick">Cancel</button></div>`;
      }
      pin.innerHTML = `<div class="ta-pm-ph"><span><span class="ta-pm-pn">${rowNo(S.open)}</span>${rowIcons([st])} ${KIND[st.kind]}${r.wound ? ` <span class="ta-pm-wound">+${r.wound}</span>` : ''}</span>` +
        `<button type="button" data-act="closepin" title="Close (Esc)">×</button></div><table>${table}</table><div class="ta-pm-pf">${foot}</div>`;
      pin.style.display = 'block';
      pin.dataset.step = String(S.open);
      placePin();
    }
    function placePin() {
      if (!pin || pin.style.display === 'none') return;
      const st = plan().steps[S.open];
      const c = st && at(st.x2, st.y2);
      if (!c) return;
      const k = uiK(); pin.style.transform = k === 1 ? '' : `scale(${k})`;
      const r = A.screenRect(c), pw = pin.offsetWidth * k, ph = pin.offsetHeight * k, gap = 18;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      let l = r.left - gap - pw;                                         // left of the target (Action Preview prefers the right)
      if (l < 4) l = r.right + gap;
      const sideL = side && side.style.display !== 'none' ? side.getBoundingClientRect().left - 6 : vw;
      if (l + pw > sideL) l = Math.max(4, r.left - gap - pw);
      let t = (r.top + r.bottom) / 2 - ph / 2;
      l = Math.max(4, Math.min(l, vw - pw - 4)); t = Math.max(52, Math.min(t, vh - ph - 4));
      pin.style.left = Math.round(l) + 'px'; pin.style.top = Math.round(t) + 'px';
    }

    // v0.24.12: the mouse on a step: the steps that depend on it (a move onto the tile it empties, and so on down the line)
    // light up purple, the step it needs itself dashed purple. Only classes on the drawn spines / rows: nothing is redrawn
    function markDeps() {
      if (!side) return;
      side.querySelectorAll('.dneed, .dsrc').forEach((e) => e.classList.remove('dneed', 'dsrc'));
      const g = S.hover, steps = S.phase === 'plan' ? plan().steps : S.phase === 'play' && S.follow ? S.follow.steps : null;
      if (g == null || !steps) return;
      const R = groupsOf(steps), rowOfId = new Map();
      R.forEach((idx, r) => idx.forEach((k) => rowOfId.set(steps[k].id, r)));
      if (!R[g]) return;
      const need = new Set(), seen = new Set([g]), todo = [g];
      while (todo.length) {   // everything down the line
        const r = todo.shift(), ids = new Set(R[r].map((k) => steps[k].id));
        R.forEach((idx, r2) => { if (!seen.has(r2) && idx.some((k) => steps[k].dep && ids.has(steps[k].dep))) { seen.add(r2); need.add(r2); todo.push(r2); } });
      }
      const src = new Set();
      for (const k of R[g]) { const d = steps[k].dep, r = d != null ? rowOfId.get(d) : undefined; if (r != null && r !== g) src.add(r); }
      const el = (r) => side.querySelector(`.ta-pm-sp[data-step="${r}"]:not(.dim), .ta-pm-step[data-step="${r}"]`);
      for (const r of need) { const e = el(r); if (e) e.classList.add('dneed'); }
      for (const r of src) { const e = el(r); if (e) e.classList.add('dsrc'); }
    }
    // the units' health numbers stay readable: the overlay has a hole over each health box
    // the part of the map you can see (v0.24.3): the canvas cut by every box around it that scrolls or clips (the classic
    // page's map box when zoomed in) and by the window, so the plan's drawings stay behind the rest of the page
    function visibleRect(cv) {
      const r = cv.getBoundingClientRect();
      let l = r.left, t = r.top, rt = r.right, bt = r.bottom;
      for (let e = cv.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e), own = e === cv.parentElement;   // the map's own box: what sticks out of it lies under the page beside it
        if (!own && cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const q = e.getBoundingClientRect(), bl = e.clientLeft, btp = e.clientTop;
        const ql = q.left + bl, qt = q.top + btp, qr = ql + e.clientWidth, qb = qt + e.clientHeight;
        if (own || cs.overflowX !== 'visible') { l = Math.max(l, ql); rt = Math.min(rt, qr); }
        if (own || cs.overflowY !== 'visible') { t = Math.max(t, qt); bt = Math.min(bt, qb); }
      }
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      l = Math.max(l, 0); t = Math.max(t, 0); rt = Math.min(rt, vw); bt = Math.min(bt, vh);
      return { left: l, top: t, right: rt, bottom: bt, width: Math.max(0, rt - l), height: Math.max(0, bt - t) };
    }
    function hpHoles(b) {
      let holes = '';
      try {
        for (const c of A.coords()) {
          if (!A.has(c)) continue;
          const r = A.healthRect(c);
          if (!r || r.right < b.left || r.left > b.right || r.bottom < b.top || r.top > b.bottom) continue;
          holes += `<rect x="${(r.left - 1).toFixed(1)}" y="${(r.top - 1).toFixed(1)}" width="${(r.right - r.left + 2).toFixed(1)}" height="${(r.bottom - r.top + 2).toFixed(1)}" rx="2" fill="#000"/>`;
        }
      } catch (e) { holes = ''; }
      return holes;
    }
    const hpMask = (holes, vw, vh) => `<mask id="ta-pm-hp" maskUnits="userSpaceOnUse" x="0" y="0" width="${vw}" height="${vh}"><rect x="0" y="0" width="${vw}" height="${vh}" fill="#fff"/>${holes}</mask>`;
    // arrows and tiles on the map
    let overlayKey = null, overlaySig = null, boardVer = 0, boardFrame = 0, frameNo = 0;
    function drawOverlay() {
      if (!overlay) return;
      // clean view: nothing drawn, unless a step has your focus (the mouse on it, or the step you look at / opened): then only that one
      let cf = null;
      if (S.clean) {
        if (S.phase === 'plan') { cf = hoverRow(); if (cf == null && S.dry && S.dry.k > 0) cf = S.dry.k - 1; if (cf == null && S.open != null) cf = rowOf(S.open); }
        else if (S.phase === 'play') cf = S.hover;
        if (cf == null || cf < 0) { if (overlayKey !== 'clean') { overlay.innerHTML = ''; overlayKey = 'clean'; } return; }
      }
      let steps = [], nextOnly = false;
      if (S.phase === 'plan') {
        const dk = S.dry && !S.ins ? S.dry.k : null;
        rows().forEach((idx, g) => idx.forEach((k) => {
          const st = plan().steps[k];
          if (st.skip) return;
          if (cf != null) { if (g === cf) steps.push({ st, n: g + 1 + offset(), dim: false, focus: S.hover === g }); return; }
          if (dk != null) { if (g === dk - 1 || (g >= dk && g < dk + 3)) steps.push({ st, n: g + 1 + offset(), dim: g !== dk - 1 }); return; }
          const wait = S.ins && k >= S.ins.at;
          steps.push({ st, n: g + 1 + offset(), dim: wait || (S.hover != null && S.hover !== g), focus: S.hover === g, sel: S.sel.includes(st.id) });
        }));
      } else if (S.phase === 'play' && S.follow) {
        const i = S.follow.steps.findIndex((st) => st.status === 'todo'), G0 = groupsOf(S.follow.steps);
        // v0.24.11: the mouse on a spine / row of the checklist: that step instead, its tiles highlighted
        if (S.hover != null && G0[S.hover]) steps = G0[S.hover].filter((k) => S.follow.steps[k].status !== 'skipped').map((k) => ({ st: S.follow.steps[k], n: S.hover + 1, focus: true }));
        else if (i !== -1) {
          const G = groupsOf(S.follow.steps), g = G.findIndex((r) => r.includes(i));
          steps = G[g].filter((k) => S.follow.steps[k].status === 'todo').map((k) => ({ st: S.follow.steps[k], n: g + 1 })); nextOnly = true;
        }
      }
      const cv = A.board();
      const marks = S.phase === 'plan' && cf == null ? Object.keys(S.marks) : [];
      if ((!steps.length && !marks.length) || !cv) { if (overlayKey !== '') { overlay.innerHTML = ''; overlayKey = ''; } return; }
      const b = visibleRect(cv), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      if (b.width <= 0 || b.height <= 0) { if (overlayKey !== '') { overlay.innerHTML = ''; overlayKey = ''; } return; }
      const rects = new Map();
      const R = (x, y) => { const k = x + ',' + y; if (!rects.has(k)) { const c = at(x, y); rects.set(k, c ? A.screenRect(c) : null); } return rects.get(k); };
      // the health boxes are part of the key: a moved unit's box may appear a frame later (beta)
      // v0.25.2: nothing that moves the drawing changed since the last frame (the map's place and zoom, the board, the plan
      // state): skip the work of the key (a rectangle per step and per unit's health box: ~3 ms a frame on a big map).
      // Some frames after the board changed it's done anyway (the beta draws a moved unit's health box a frame later).
      { const q = cv.getBoundingClientRect(), vv = w.visualViewport;
        const sig = [q.left, q.top, q.width, q.height, vw, vh, b.left, b.top, b.width, b.height, vv ? vv.scale + ':' + vv.offsetLeft + ':' + vv.offsetTop : '', A.viewSig ? A.viewSig() : '',
          boardVer, steps.length, S.phase, S.open, S.hover, S.sel.join(), S.dry ? S.dry.k : -1, cf, nextOnly, OPTS.labels, marks.length, JSON.stringify(S.marks)].join('|');
        if (overlayKey !== null && sig === overlaySig && frameNo - boardFrame > 8) return;
        overlaySig = sig; }
      const holes = hpHoles(b);
      const key = [holes, vw, vh, b.left, b.top, b.width, b.height, S.phase, S.open, S.hover, S.sel.join(), S.dry ? S.dry.k : -1, cf, OPTS.labels, JSON.stringify(S.marks), marks.map((m) => { const [x, y] = m.split(',').map(Number), r = R(x, y); return r ? r.left.toFixed(1) + ':' + r.top.toFixed(1) : ''; }).join(';')].concat(steps.map(({ st, n, dim }) => {
        const r1 = R(st.x1, st.y1), r2 = st.x2 != null ? R(st.x2, st.y2) : null;
        return [n, dim ? 1 : 0, st.kind, st.invalid ? 1 : 0, r1 && r1.left.toFixed(1), r1 && r1.top.toFixed(1), r2 && r2.left.toFixed(1), r2 && r2.top.toFixed(1)].join(':');
      })).join('|');
      if (key === overlayKey) return;
      overlayKey = key;
      overlay.setAttribute('width', vw); overlay.setAttribute('height', vh);
      overlay.setAttribute('viewBox', `0 0 ${vw} ${vh}`); overlay.setAttribute('preserveAspectRatio', 'none');
      const cen = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
      const hex = (r) => { const w0 = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + w0 / 2;
        return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '); };
      let out = `<defs><clipPath id="ta-pm-clip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath>` +
        `<marker id="ta-pm-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fff" stroke="#111" stroke-width="1.4"/></marker>` +
        `<marker id="ta-pm-headr" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#ff8787" stroke="#111" stroke-width="1.4"/></marker>` +
        `${hpMask(holes, vw, vh)}</defs><g clip-path="url(#ta-pm-clip)" mask="url(#ta-pm-hp)">`;
      let labels = '';
      // the hovered step's tiles (v0.24.11): its unit's tile yellow, the target red (a fix: green), a move's new tile yellow
      const hl = (r, col, sw) => `<polygon class="ta-pm-hl" points="${hex(r)}" fill="${col}40" stroke="#111" stroke-width="${(sw * 4.4).toFixed(1)}" stroke-linejoin="round" opacity=".7"/>` +
        `<polygon class="ta-pm-hl" points="${hex(r)}" fill="none" stroke="${col}" stroke-width="${(sw * 2.4).toFixed(1)}" stroke-linejoin="round"/>`;
      const hlDone = new Set();
      const selHex = (r, sw) => `<polygon class="ta-pm-selhex" points="${hex(r)}" fill="#339af033" stroke="#339af0" stroke-width="${(sw * 1.6).toFixed(1)}" stroke-dasharray="${(sw * 3).toFixed(1)} ${(sw * 1.8).toFixed(1)}" stroke-linejoin="round"/>`;
      const selDone = new Set();
      for (const { st, sel } of steps) {
        if (!sel) continue;
        for (const [x, y] of [[st.x1, st.y1], [st.x2, st.y2]]) { if (x == null || selDone.has(x + ',' + y)) continue; selDone.add(x + ',' + y); const r = R(x, y); if (r) out += selHex(r, Math.max(2, (r.right - r.left) / 22)); }
      }
      for (const { st, n, dim, focus } of steps) {
        const r1 = R(st.x1, st.y1);
        if (!r1) continue;
        out += `<g opacity="${dim ? 0.25 : 1}">`; labels += `<g opacity="${dim ? 0.25 : 1}">`;
        const tw = r1.right - r1.left, sw = Math.max(2, tw / 22);
        if (focus) { const once = (x, y, r, col) => { const k = x + ',' + y + col; if (r && !hlDone.has(k)) { hlDone.add(k); out += hl(r, col, sw); } };
          once(st.x1, st.y1, r1, YELLOW); if (st.x2 != null) once(st.x2, st.y2, R(st.x2, st.y2), isAct(st) ? (st.kind === 'fix' ? '#69db7c' : '#ff4d4d') : YELLOW); }
        const bad = !!st.invalid && !st.spare, ink = bad ? '#ff8787' : st.invalid ? '#adb5bd' : '#fff';
        const badge = (x, y, txt) => { if (!OPTS.labels) return; const s = Math.max(9, tw / 6); labels += `<rect x="${(x - s * 0.75).toFixed(1)}" y="${(y - s * 0.7).toFixed(1)}" width="${(s * 1.5).toFixed(1)}" height="${(s * 1.4).toFixed(1)}" rx="${(s * 0.25).toFixed(1)}" fill="#111" stroke="${nextOnly ? YELLOW : '#fff'}" stroke-width="1.5"/>` +
          `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="ui-monospace,Menlo,Consolas,monospace" font-weight="800" font-size="${(s * 0.95).toFixed(1)}" fill="${bad ? '#ff8787' : '#fff'}">${txt}</text>`; };
        if (st.kind === 'move' || st.kind === 'retreat') {
          const r2 = R(st.x2, st.y2);
          if (!r2) { out += '</g>'; labels += '</g>'; continue; }
          const [x1, y1] = cen(r1), [x2, y2] = cen(r2);
          out += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#111" stroke-width="${sw * 1.6}" stroke-linecap="round" stroke-dasharray="${sw * 0.6} ${sw * 3.2}" opacity=".65"/>` +
            `<polygon points="${hex(r2)}" fill="${bad ? 'rgba(224,49,49,.18)' : 'rgba(245,200,76,.18)'}" stroke="#111" stroke-width="${sw * 1.8}" opacity=".55"/>` +
            `<polygon class="${nextOnly ? 'ants' : ''}" points="${hex(r2)}" fill="none" stroke="${bad ? '#e03131' : YELLOW}" stroke-width="${sw}" stroke-dasharray="6 6"/>`;
          const fs = Math.max(9, tw / 6.2);
          if (OPTS.labels) labels += `<rect x="${(x2 - fs * 1.4).toFixed(1)}" y="${(r2.bottom - fs * 1.7).toFixed(1)}" width="${(fs * 2.8).toFixed(1)}" height="${(fs * 1.3).toFixed(1)}" rx="3" fill="#111"/>` +
            `<text x="${x2.toFixed(1)}" y="${(r2.bottom - fs * 1.05).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="ui-monospace,Menlo,Consolas,monospace" font-weight="700" font-size="${fs.toFixed(1)}" fill="${YELLOW}">${st.x2},${st.y2}</text>`;
          badge(x1 + (x2 - x1) * 0.5, y1 + (y2 - y1) * 0.5, n);
        } else if (st.kind === 'capture') {
          const [x1, y1] = cen(r1);
          out += `<polygon points="${hex(r1)}" fill="none" stroke="${YELLOW}" stroke-width="${sw}" stroke-dasharray="3 5"/>`;
          badge(x1, r1.top + (r1.bottom - r1.top) * 0.2, n);
        } else if (st.kind === 'heal' || st.kind === 'build') {
          // heal: a green dashed hex; build: a blue one (the new unit stands on it)
          const [x1] = cen(r1), col = bad ? '#e03131' : st.kind === 'heal' ? '#69db7c' : '#74c0fc';
          out += `<polygon points="${hex(r1)}" fill="none" stroke="#111" stroke-width="${sw * 1.8}" opacity=".5"/>` +
            `<polygon class="${nextOnly ? 'ants' : ''}" points="${hex(r1)}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="3 5"/>`;
          badge(x1, r1.top + (r1.bottom - r1.top) * 0.2, n);
        } else {
          const r2 = R(st.x2, st.y2);
          if (!r2) { out += '</g>'; labels += '</g>'; continue; }
          let [x1, y1] = cen(r1), [x2, y2] = cen(r2);
          const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, cut = tw * 0.26;
          const sx = x1 + dx / L * cut, sy = y1 + dy / L * cut, ex = x2 - dx / L * cut * 1.25, ey = y2 - dy / L * cut * 1.25;
          // a slight curve so arrows on the same target don't sit on top of each other
          const bend = (n % 2 ? 1 : -1) * Math.min(L * 0.12, tw * 0.35);
          const mx = (sx + ex) / 2 - dy / L * bend, my = (sy + ey) / 2 + dx / L * bend;
          const d = `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          out += `<path d="${d}" fill="none" stroke="#111" stroke-width="${sw * 2.4}" stroke-linecap="round"/>` +
            `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${sw * 1.2}" stroke-linecap="round" ${st.kind === 'fix' ? `stroke-dasharray="${sw * 2} ${sw * 1.6}"` : ''} marker-end="url(#${bad ? 'ta-pm-headr' : 'ta-pm-head'})"/>`;
          badge((sx + 2 * mx + ex) / 4, (sy + 2 * my + ey) / 4, n);
        }
        out += '</g>'; labels += '</g>';
      }
      // marked tiles: a cyan dashed hex, a pin and the note
      for (const m of marks) {
        const [x, y] = m.split(',').map(Number), r = R(x, y);
        if (!r) continue;
        const tw = r.right - r.left, sw = Math.max(2, tw / 22), cx = (r.left + r.right) / 2;
        const sign = markSign(S.marks[m]), sc = sign ? sign[2] : '#66d9e8';
        out += `<polygon points="${hex(r)}" fill="${sign ? sc + '40' : 'rgba(102,217,232,.16)'}" stroke="#111" stroke-width="${sw * 1.8}" opacity=".5"/>` +
          `<polygon points="${hex(r)}" fill="${sign ? sc + '33' : 'none'}" stroke="${sc}" stroke-width="${sw}" stroke-dasharray="${sw * 2} ${sw * 1.4}"/>`;
        const ps = Math.max(10, tw / 4.5), py = r.top + (r.bottom - r.top) * 0.18;
        if (sign) labels += `<text x="${cx.toFixed(1)}" y="${((r.top + r.bottom) / 2).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-weight="800" font-size="${(tw / 2.4).toFixed(1)}" fill="${sc}" stroke="#111" stroke-width="${(sw * 0.9).toFixed(1)}" paint-order="stroke">${esc(sign[0])}</text>`;
        else labels += `<g transform="translate(${(cx - ps / 2).toFixed(1)},${(py - ps / 2).toFixed(1)}) scale(${(ps / 24).toFixed(3)})"><path d="M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7z" fill="#66d9e8" stroke="#111" stroke-width="2"/><circle cx="12" cy="9" r="2.5" fill="#111"/></g>`;
        const txt = sign ? S.marks[m].slice(sign[0].length).trim() : S.marks[m];
        if (txt) {
          const fs = Math.max(9, tw / 6.5), t2 = txt.length > 22 ? txt.slice(0, 21) + '…' : txt, wdt = t2.length * fs * 0.58 + 8;
          labels += `<rect x="${(cx - wdt / 2).toFixed(1)}" y="${(r.bottom - fs * 1.9).toFixed(1)}" width="${wdt.toFixed(1)}" height="${(fs * 1.4).toFixed(1)}" rx="3" fill="#0b3d44" opacity=".92"/>` +
            `<text x="${cx.toFixed(1)}" y="${(r.bottom - fs * 1.2).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-weight="700" font-size="${fs.toFixed(1)}" fill="#c5f6fa">${esc(t2)}</text>`;
        }
      }
      overlay.innerHTML = out + labels + '</g>';
    }

    // ---- overview of all plans: an activity-style diagram of the branches ------------------------------------
    // Plans are lists of steps; a branch copies the steps before it (same ids), so plans that start with the same
    // steps (same id, same picked result, same skip) share them. Drawn top-down: start of the turn, boxes of shared
    // steps, a fork bar where plans part, each plan's end card (worked out on the virtual board: broken steps,
    // destroyed / lost with the planned results). Click a step: that plan, that step; click a card: that plan.
    const stepKey = (st) => st.id + '|' + JSON.stringify(st.pick || null) + (st.skip ? '|s' : '') + (st.nc ? '|n' : '');
    let treeMemo = null;
    function evalPlans() {
      const key = S.plans.map((p) => p.steps.map(stepKey).join(',')).join('/') + '|' + S.policy + '|' + S.rollSeed + '|' + OPTS.moveAttack + OPTS.attackRetreat;
      if (treeMemo && treeMemo.key === key) return treeMemo.res;
      const res = S.plans.map(() => ({ per: {}, broken: 0, kills: 0, lost: 0 }));
      treeMemo = { key, res };   // before the replay: its rebuild may draw the shelf again (dry run), which asks for this
      if (snapshot && !S.ins) {
        try {
          S.plans.forEach((p, pi) => {
            putBack(snapshot); applied = []; A.clearCoordCaches();
            const R = res[pi];
            for (const st of p.steps) {
              if (st.skip) continue;
              let o;
              try { o = runStep(st, S.policy === 'roll' && isRandom(st) && !st.pick ? rng(seedOf(S.rollSeed, st.id)) : null); } catch (e) { o = { invalid: 'error', spare: false, r: null }; }
              R.per[stepKey(st)] = { bad: !!o.invalid && !o.spare, why: o.invalid, r: o.r };
              if (o.invalid && !o.spare) R.broken++;
              if (o.r && o.r.kind === 'attack' && !o.invalid) {
                if (o.r.chosenFoe === 0) R.kills++;
                if (o.r.chosenOwn === 0) R.lost++;
                for (const x of o.r.splash || []) if (x.to === 0 && x.from > 0) { if (x.mine) R.lost++; else R.kills++; }
              }
            }
          });
        } catch (e) { console.error(TAG, e); }
        finally { rebuild(true); }
      }
      treeMemo = { key, res };
      return res;
    }
    function planTree() {
      const root = { kids: [], plans: [], ends: [] };
      S.plans.forEach((p, pi) => {
        let n = root; root.plans.push(pi);
        for (const st of p.steps) {
          const k = stepKey(st);
          let c = n.kids.find((q) => q.key === k);
          if (!c) { c = { key: k, st, kids: [], plans: [], ends: [] }; n.kids.push(c); }
          c.plans.push(pi); n = c;
        }
        n.ends.push(pi);
      });
      // segments: runs of steps the same plans share, up to a fork (or a plan's end)
      const segOf = (node, rowBase) => {
        const steps = [node.st];
        let cur = node;
        while (cur.kids.length === 1 && !cur.ends.length) { cur = cur.kids[0]; steps.push(cur.st); }
        const rows = groupsOf(steps).map((idx) => idx.map((k) => steps[k]));
        return { steps, rows, rowBase, plans: node.plans, ends: cur.ends, kids: cur.kids.map((kn) => segOf(kn, rowBase + rows.length)) };
      };
      return { ends: root.ends, kids: root.kids.map((kn) => segOf(kn, 0)) };
    }
    const T_BW = 206, T_GAP = 26, T_VG = 46, T_PER = 4, T_END = 50;
    function treeLayout(tree) {
      const items = [];
      const boxH = (sg) => 22 + Math.ceil(sg.rows.length / T_PER) * 30 + 6;
      // what hangs below a segment: the plans ending there (cards), then the segments that go on
      const below = (sg) => sg.ends.map((pi) => ({ end: pi })).concat(sg.kids.map((k) => ({ seg: k })));
      const leaves = (it) => (it.end != null ? 1 : Math.max(1, below(it.seg).reduce((t, c) => t + leaves(c), 0)));
      let maxY = 0;
      const place = (list, x0, y) => {
        let x = x0;
        const tops = [];
        for (const it of list) {
          const w = leaves(it) * (T_BW + T_GAP);
          const cx = x + w / 2;
          if (it.end != null) { items.push({ kind: 'end', pi: it.end, x: cx - T_BW / 2, y, cx }); tops.push(cx); maxY = Math.max(maxY, y + T_END); }
          else {
            const h = boxH(it.seg);
            items.push({ kind: 'seg', sg: it.seg, x: cx - T_BW / 2, y, h, cx });
            tops.push(cx);
            maxY = Math.max(maxY, y + h);
            const kids = below(it.seg);
            if (kids.length) { const kt = place(kids, x, y + h + T_VG); items.push({ kind: 'fork', from: cx, y0: y + h, y1: y + h + T_VG, tops: kt }); }
          }
          x += w;
        }
        return tops;
      };
      const top = [].concat(tree.ends.map((pi) => ({ end: pi })), tree.kids.map((k) => ({ seg: k })));
      const total = top.reduce((t, c) => t + leaves(c), 0) * (T_BW + T_GAP);
      const tops = place(top, 0, 34);
      items.push({ kind: 'fork', from: total / 2, y0: 18, y1: 34, tops, start: true });
      return { items, W: Math.max(total, T_BW + T_GAP), H: maxY + 10 };
    }
    function renderTree() {
      if (!treeEl) return;
      if (!S.tree || S.phase !== 'plan') { if (treeEl.style.display !== 'none') { treeEl.style.display = 'none'; treeEl.innerHTML = ''; treeEl.dataset.html = ''; } return; }
      const res = evalPlans(), tree = planTree(), L = treeLayout(tree), off = offset();
      const pr = (pi) => res[pi] || { per: {}, broken: 0, kills: 0, lost: 0 };
      let lines = '', boxes = '';
      for (const it of L.items) {
        if (it.kind === 'fork') {
          // a line down from the box, a bar across the branches (activity-diagram fork), lines down to each
          const yb = it.y0 + (it.y1 - it.y0) * 0.45;
          if (it.start) lines += `<line x1="${it.from}" y1="0" x2="${it.from}" y2="${yb}" stroke="#495057" stroke-width="2"/>`;
          else lines += `<line x1="${it.from}" y1="${it.y0}" x2="${it.from}" y2="${yb}" stroke="#495057" stroke-width="2"/>`;
          if (it.tops.length > 1) lines += `<line x1="${Math.min(...it.tops) - 3}" y1="${yb}" x2="${Math.max(...it.tops) + 3}" y2="${yb}" stroke="#212529" stroke-width="5" stroke-linecap="round"/>`;
          for (const tx of it.tops) lines += `<line x1="${tx}" y1="${yb}" x2="${tx}" y2="${it.y1 - 4}" stroke="#495057" stroke-width="2"/><path d="M${tx - 4} ${it.y1 - 9} L${tx} ${it.y1 - 3} L${tx + 4} ${it.y1 - 9}" fill="none" stroke="#495057" stroke-width="2"/>`;
        } else if (it.kind === 'seg') {
          const sg = it.sg, on = sg.plans.includes(S.active), pi = on ? S.active : sg.plans[0];
          const names = sg.plans.map((k) => S.plans[k].name).join(', ');
          const chips = sg.rows.map((row, k) => {
            const n = sg.rowBase + k + 1 + off, bad = row.some((st) => (pr(pi).per[stepKey(st)] || {}).bad), skip = row[0].skip;
            const act = row.find(isAct), ra = act && (pr(pi).per[stepKey(act)] || {}).r;
            const why = row.map((st) => (pr(pi).per[stepKey(st)] || {}).why).filter(Boolean)[0];
            const tip = rowTitle(row) + (ra ? ` · ${act.dTitle || 'target'} ${ra.hD} → ${ra.chosenFoe}` + (act.pick ? ' (picked)' : '') : '') + (why ? ' · ' + why : '') + (skip ? ' · skipped' : '');
            const src = row[0].aI && ICONS.get(row[0].aI);
            return `<span class="ch${bad ? ' bad' : ''}${skip ? ' skip' : ''}" data-act="treerow" data-pi="${pi}" data-id="${esc(row[0].id)}" title="${esc(tip)}"><i>${n}</i>` +
              (src ? `<img src="${esc(src)}" alt="">` : `<span class="none">${esc((row[0].aTitle || '?').slice(0, 2))}</span>`) + `<em>${row.map((st) => GLYPH[st.kind] || '').join('')}</em></span>`;
          }).join('');
          const first = sg.rowBase + 1 + off, last = sg.rowBase + sg.rows.length + off;
          boxes += `<div class="seg${on ? ' on' : ''}" style="left:${it.x}px;top:${it.y}px;width:${T_BW}px;min-height:${it.h}px"><div class="sh" title="Plans ${esc(names)}">${first === last ? 'Step ' + first : 'Steps ' + first + '–' + last} · ${sg.plans.length > 1 ? 'plans ' : 'plan '}${esc(names)}</div><div class="chips">${chips}</div></div>`;
        } else if (it.kind === 'end') {
          const p = S.plans[it.pi], r = pr(it.pi), n = groupsOf(p.steps).length;
          boxes += `<div class="end${it.pi === S.active ? ' on' : ''}" data-act="treeplan" data-pi="${it.pi}" style="left:${it.x}px;top:${it.y}px;width:${T_BW}px" title="Open plan ${esc(p.name)}">` +
            `<b>Plan ${esc(p.name)}${it.pi === S.active ? ' · open' : ''}</b>${n} step${n === 1 ? '' : 's'}${r.broken ? ` · <span class="bad">${r.broken} can't be done</span>` : ''} · destroyed ${r.kills} · lost ${r.lost}</div>`;
        }
      }
      const startX = (L.items.find((x) => x.start) || { from: 0 }).from;
      const dl = dock ? dock.getBoundingClientRect().left : w.innerWidth;
      if (S.dockPos && S.dockPos.side === 'l') { const dr = dock.getBoundingClientRect().right; treeEl.style.left = Math.max(10, dr + 10) + 'px'; treeEl.style.right = '10px'; }
      else { treeEl.style.left = '10px'; treeEl.style.right = Math.max(10, w.innerWidth - dl + 10) + 'px'; }
      treeEl.style.display = 'flex';
      const html = `<div class="tt"><b>Overview · ${S.plans.length} plan${S.plans.length === 1 ? '' : 's'}</b><span>shared steps once, a bar where plans part · click a step to go there, a card to open the plan</span>` +
        `<button type="button" data-act="treeclose" title="Close (Esc)">${ICON.x}</button></div>` +
        `<div class="tb"><div class="tc" style="width:${L.W}px;height:${L.H}px"><svg class="tl" width="${L.W}" height="${L.H}">${lines}</svg>` +
        `<div class="start" style="left:${startX - 8}px;top:-10px">Start of the turn</div>${boxes}</div></div>`;
      if (treeEl.dataset.html !== html) {
        const body = treeEl.querySelector('.tb'), sx = body ? body.scrollLeft : 0, sy = body ? body.scrollTop : 0;
        treeEl.innerHTML = html; treeEl.dataset.html = html;
        const nb = treeEl.querySelector('.tb'); nb.scrollLeft = sx; nb.scrollTop = sy;
      }
    }
    // a step in the overview: open its plan, the step in view in the list (and on the map)
    function treeJump(pi, id) {
      if (pi !== S.active) { switchPlan(pi); if (S.active !== pi) return; }
      const k = plan().steps.findIndex((st) => st.id === id);
      if (k < 0) { render(); return; }
      S.focus = id; S.fresh = k; S.open = null; S.pending = null;
      render();
      showSteps(groupAt(k).map((x) => plan().steps[x]), true);
    }
    function renderNote() {
      if (!note) return;
      renderRadial();
      if (S.phase !== 'plan' || !S.noteAt || S.noteMode === 'radial' || !(S.noteAt in S.marks)) { note.style.display = 'none'; note.innerHTML = ''; note.dataset.k = ''; return; }
      const k = S.noteAt, sg = markSign(S.marks[k] || ''), txt = sg ? S.marks[k].slice(sg[0].length).trim() : S.marks[k];
      if (note.dataset.k !== k || !note.innerHTML) {
        note.innerHTML = (sg ? `<span class="ta-pm-nsg" style="color:${sg[2]}" title="${esc(sg[1])} (change it: right-click the tile)">${sg[0]}</span>` : ICON.pin) +
          `<input type="text" maxlength="60" placeholder="note, Enter" value="${esc(txt)}">` +
          `<button type="button" class="ok" data-act="noteok">OK</button><button type="button" data-act="unmark" data-k="${k}" title="Remove the mark">Remove</button>`;
        note.dataset.k = k;
        const i = note.querySelector('input');
        i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') closeNote(true); else if (e.key === 'Escape') closeNote(false); });
      }
      note.style.display = 'flex';
      placeNote();
    }
    // the ring of signs around the tile (v0.24): six signs, ✎ note, ◇ plain mark / ✕ remove; keys 1–6, Enter, Delete, Esc
    let radial = null;
    function renderRadial() {
      if (!radial) return;
      if (S.phase !== 'plan' || !S.noteAt || S.noteMode !== 'radial') { radial.style.display = 'none'; radial.innerHTML = ''; radial.dataset.k = ''; return; }
      const k = S.noteAt, has = k in S.marks, cur = has ? markSign(S.marks[k]) : null;
      // the six signs on the six tiles around it (clockwise from the top left), the tile itself: ✎ note above, ◇ mark / ✕ remove below
      const hx = (cls, act, extra, title, inner, i) => `<button type="button" class="rb ${cls}" data-act="${act}" ${extra} data-i="${i}" title="${title}"><span class="in">${inner}</span></button>`;
      const html = MARK_P.map(([sy, n, col], i) => hx('sg' + (cur && cur[0] === sy ? ' on' : ''), 'markp', `data-s="${sy}" style="--c:${col}"`, `${n} (${i + 1}; Shift+right-click / drag with the right button: this sign on more tiles)`, `<b>${sy}</b><i>${n}</i>`, i)).join('') +
        hx('mid tx', 'marktext', '', 'A note in words (Enter)', '<b>✎</b><i>Note</i>', 6) +
        (has ? hx('mid rm', 'unmark', `data-k="${k}"`, 'Remove the mark (Delete)', '<b>✕</b><i>Remove</i>', 7) : hx('mid pl', 'markplain', '', 'Just mark the tile (Esc / a click elsewhere: close)', '<b>◇</b><i>Mark</i>', 7));
      if (radial.dataset.k !== k + '|' + html) { radial.innerHTML = html; radial.dataset.k = k + '|' + html; }
      radial.style.display = 'block';
      placeRadial();
    }
    function placeRadial() {
      if (!radial || radial.style.display === 'none' || !S.noteAt) return;
      const [x, y] = S.noteAt.split(',').map(Number), c = at(x, y);
      if (!c) return;
      const r = A.screenRect(c), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      // the map's own hex: width w, height h, rows 52/68 of the height apart; never smaller than ~50 px a button
      // one map tile each: they grow and shrink with the zoom (the game's and the pinch zoom); the text with them
      const w = r.right - r.left, h = r.bottom - r.top;
      const row = h * 52 / 68, P = [[-w / 2, -row], [w / 2, -row], [w, 0], [w / 2, row], [-w / 2, row], [-w, 0]];
      radial.style.left = Math.round(cx) + 'px'; radial.style.top = Math.round(cy) + 'px';
      radial.style.setProperty('--s', (w * 0.3).toFixed(1) + 'px'); radial.style.setProperty('--l', (w * 0.125).toFixed(1) + 'px');
      radial.classList.toggle('small', w < 46);
      radial.querySelectorAll('.rb').forEach((b) => {
        const i = +b.dataset.i;
        if (i < 6) Object.assign(b.style, { width: (w * 0.94).toFixed(1) + 'px', height: (h * 0.94).toFixed(1) + 'px', transform: `translate(${P[i][0].toFixed(1)}px, ${P[i][1].toFixed(1)}px) translate(-50%, -50%)` });
        else Object.assign(b.style, { width: (w * 0.62).toFixed(1) + 'px', height: (h * 0.5).toFixed(1) + 'px', transform: `translate(0px, ${(i === 6 ? -h * 0.22 : h * 0.22).toFixed(1)}px) translate(-50%, -50%)` });
      });
    }
    function placeNote() {
      if (!note || note.style.display === 'none' || !S.noteAt) return;
      const [x, y] = S.noteAt.split(',').map(Number), c = at(x, y);
      if (!c) return;
      const k = uiK(); note.style.transform = k === 1 ? '' : `scale(${k})`;
      const r = A.screenRect(c), vw = document.documentElement.clientWidth;
      const l = Math.max(4, Math.min(r.right + 8, vw - note.offsetWidth * k - 4)), t = Math.max(4, (r.top + r.bottom) / 2 - note.offsetHeight * k / 2);
      note.style.left = Math.round(l) + 'px'; note.style.top = Math.round(t) + 'px';
    }
    // ---- the camera: bring a step's tiles into view (only when they aren't on screen) ----
    // the area you can see: the visible part of the page (pinch zoom) left of the dock
    function viewArea() {
      const vv = w.visualViewport;
      let L = vv ? vv.offsetLeft : 0, T = vv ? vv.offsetTop : 0, R = L + (vv ? vv.width : document.documentElement.clientWidth), B = T + (vv ? vv.height : document.documentElement.clientHeight);
      const cv = A.board();
      if (cv) { const b = cv.getBoundingClientRect(); L = Math.max(L, b.left); T = Math.max(T, b.top); R = Math.min(R, b.right); B = Math.min(B, b.bottom); }
      if (dock && !S.collapsed && S.phase !== 'off') { const d = dock.getBoundingClientRect(); if (S.dockPos && S.dockPos.side === 'l') { if (d.right < R - 200 && d.right > L) L = d.right + 8; } else if (d.left > L + 200 && d.left < R) R = d.left - 8; }
      return { L, T, R, B };
    }
    let camAnim = null;
    // zoomed in with the touchpad / pinch (classic page): the browser's own zoom, which a script can't steer properly
    // (scrolling the page moves the zoomed view only partly, the panels lag behind); the camera then moves only on a click
    const pinched = () => { const vv = w.visualViewport; return A.name === 'classic' && !!vv && vv.scale > 1.01; };
    function showSteps(list, force) {
      if (!list || !list.length || (!OPTS.follow && !force)) return;
      if (!force && pinched()) return;   // v0.24.4: no camera by itself while zoomed in (it chased the step after every action)
      const rs = [];
      for (const st of list) for (const [x, y] of [[st.x1, st.y1], [st.x2, st.y2]]) { if (x == null) continue; const c = at(x, y); if (c) rs.push(A.screenRect(c)); }
      if (!rs.length) return;
      const box = { l: Math.min(...rs.map((r) => r.left)), t: Math.min(...rs.map((r) => r.top)), r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)) };
      const v = viewArea(), pad = 12;
      if (v.R - v.L < 50 || v.B - v.T < 50) return;
      if (box.l >= v.L + pad && box.r <= v.R - pad && box.t >= v.T + pad && box.b <= v.B - pad) return;   // already on screen
      const dx = (box.l + box.r) / 2 - (v.L + v.R) / 2, dy = (box.t + box.b) / 2 - (v.T + v.B) / 2;
      // a short glide (instant with reduced motion)
      if (camAnim) cancelAnimationFrame(camAnim);
      const reduce = w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const N = reduce ? 1 : 12; let i = 0, doneX = 0, doneY = 0;
      let stuck = 0;
      const stepF = () => {
        i++; const f = 1 - Math.pow(1 - i / N, 3), tx = dx * f - doneX, ty = dy * f - doneY;
        doneX += tx; doneY += ty;
        const r0 = rs.length ? at(list[0].x1, list[0].y1) : null, p0 = r0 ? A.screenRect(r0) : null;
        try { A.scrollBy(tx, ty); } catch (e) { /* ignore */ }
        // the page can't go further (its end, or the zoomed view): stop instead of pushing on
        const p1 = r0 ? A.screenRect(r0) : null;
        if (p0 && p1 && Math.abs(tx) + Math.abs(ty) > 2 && Math.abs(p1.left - p0.left) + Math.abs(p1.top - p0.top) < 0.5) stuck++; else stuck = 0;
        if (stuck >= 2) { camAnim = null; return; }
        camAnim = i < N ? requestAnimationFrame(stepF) : null;
      };
      stepF();
    }
    // the next row of the checklist
    function showNext() {
      if (S.phase !== 'play' || !S.follow) return;
      const i = S.follow.steps.findIndex((st) => st.status === 'todo');
      if (i < 0) return;
      const R = groupsOf(S.follow.steps).find((r) => r.includes(i));
      showSteps(R.filter((k) => S.follow.steps[k].status === 'todo').map((k) => S.follow.steps[k]));
    }
    // ---- do the next moves (checklist): only what the game queues and Undo can take back ----
    // moves, retreats and captures up to the next attack / fix, made with the game's own click
    // handler, one by one (a pause between them, each must tick its step). Attacks and fixes
    // (sent to the server at once) are never made here: the attacker is selected, you click.
    const QUEUED = { move: 1, retreat: 1, capture: 1, build: 1 };   // v0.15: builds too (queued like moves, Undo takes them back)
    const MOVE_GAP = 700;   // ms from one automated move to the next
    function nextMoves() {
      if (S.phase !== 'play' || !S.follow) return [];
      const out = [];
      for (const st of S.follow.steps) {
        if (st.status === 'skipped' || st.status !== 'todo') continue;
        if (!QUEUED[st.kind]) break;
        out.push(st);
      }
      return out;
    }
    // "move", "3 moves", "2 moves + 1 build"
    function movesWord(list) {
      const b = list.filter((st) => st.kind === 'build').length, m = list.length - b;
      const one = (k, word) => (k === 1 ? (list.length === 1 ? word : '1 ' + word) : k + ' ' + word + 's');
      return [m ? one(m, 'move') : '', b ? one(b, 'build') : ''].filter(Boolean).join(' + ');
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // fast forward (v0.24.7): hold Shift while something runs by itself (Do the next moves, the dry run): 4× as fast,
    // back to normal when you let go; the waits are counted in small slices, so it takes effect at once
    const FAST = 4;
    let shiftHeld = false;
    const fast = () => (shiftHeld ? FAST : 1);
    function setShift(on) {
      if (shiftHeld === on) return;
      shiftHeld = on;
      if (S.auto) renderBar();
      if (S.dry && !S.dry.lite) renderDry();
    }
    w.addEventListener('keydown', (e) => { if (e.key === 'Shift') setShift(true); }, true);
    w.addEventListener('keyup', (e) => { if (e.key === 'Shift') setShift(false); }, true);
    w.addEventListener('blur', () => setShift(false));
    // a wait that runs faster while Shift is held (rate: how much of the wait passes per real ms)
    function fsleep(ms, rate, keep) {
      return new Promise((res) => {
        let left = ms, last = performance.now();
        const tick = () => {
          const now = performance.now(); left -= (now - last) * rate(); last = now;
          if (keep && !keep()) { res(false); return; }
          if (left <= 0) { res(true); return; }
          setTimeout(tick, Math.min(16, Math.max(4, left / rate())));
        };
        setTimeout(tick, Math.min(16, Math.max(4, ms / rate())));
      });
    }
    const asleep = (ms) => fsleep(ms, fast);
    async function unlocked() { for (let i = 0; i < 60 && A.locked(); i++) await sleep(50); return !A.locked(); }
    async function doMoves() {
      if (S.auto) { S.auto.stop = true; return; }   // pressed again: stop after the current one
      let list = nextMoves();
      if (!list.length) { toast('The next step is an attack, fix or heal: that one is yours'); return; }
      S.auto = { stop: false, n: 0, of: list.length }; render();
      let why = null;
      try {
        for (const st of list) {
          if (S.auto.stop) { why = 'stopped'; break; }
          if (S.phase !== 'play' || !S.follow || st.status !== 'todo') { why = 'the checklist changed'; break; }
          if (st.invalid) { why = st.invalid; break; }
          if (st.kind === 'build') {
            // guards: your empty base, enough coins; then what the game's build button does
            const c = at(st.x1, st.y1), u = A.unitById(st.unitId), me = A.thisPlayer(), coins = A.coinOf(me), cost = u ? Number(get(u, 'coin')) || 0 : 0;
            if (!c || !u || A.has(c) || A.tileOwner(c) !== me || !A.canBuild(c)) { why = 'can\'t build on ' + xy(st.x1, st.y1); break; }
            if (coins != null && coins < cost) { why = 'not enough coins (' + coins + ' of ' + cost + ')'; break; }
            showSteps([st]);
            if (!(await unlocked())) { why = 'the game is busy'; break; }
            await asleep(120);
            if (S.auto.stop) { why = 'stopped'; break; }
            A.buildNow(c, st.unitId, st.tone || 0);
            await asleep(60);
            await unlocked();
            if (st.status !== 'ok') { why = 'the game didn\'t make it'; break; }
            S.auto.n++; render();
            await asleep(MOVE_GAP - 180);
            continue;
          }
          const c1 = at(st.x1, st.y1), c2 = st.kind === 'capture' ? c1 : at(st.x2, st.y2);
          // guards: a click here may only queue this move (never an attack or a fix)
          if (!c1 || !A.has(c1) || A.ud(c1).player !== A.thisPlayer() || !titleOk(st, c1)) { why = 'the unit isn\'t on ' + xy(st.x1, st.y1); break; }
          const can = st.kind === 'move' ? A.canMove(c1, c2) : st.kind === 'retreat' ? A.canRetreat(c1, c2) : A.canCapture(c1);
          if (!can || (st.kind !== 'capture' && A.has(c2))) { why = st.kind === 'capture' ? 'can\'t capture ' + xy(st.x1, st.y1) : 'can\'t reach ' + xy(st.x2, st.y2); break; }
          showSteps([st]);
          if (!(await unlocked())) { why = 'the game is busy'; break; }
          A.select(c1); A.redraw();
          await asleep(120);
          if (S.auto.stop) { why = 'stopped'; break; }
          A.clickTile(c2);
          await asleep(60);
          await unlocked();
          if (st.status !== 'ok') { why = 'the game didn\'t make it'; break; }
          S.auto.n++; render();
          await asleep(MOVE_GAP - 180);   // a pause between moves, so you can follow them (~0.7 s from click to click)
        }
      } catch (e) { console.error(TAG, e); why = 'error: ' + e.message; }
      const n = S.auto.n, made = movesWord(list.slice(0, n)) || 'nothing'; S.auto = null;
      // the next attack / fix: its unit selected, ready for your click
      const nx = S.follow && S.follow.steps.find((st) => st.status === 'todo');
      if (!why && nx && isAct(nx)) { const c = at(nx.x1, nx.y1); if (c && A.has(c) && A.ud(c).player === A.thisPlayer() && A.usable(c)) { A.select(c); A.redraw(); } showNext(); }
      render();
      const one = n === 1 && !/^\d/.test(made) ? '1 ' + made : made;
      toast(why ? `${one} made · stopped: ${why}` : `${one} made` + (nx && isAct(nx) ? ' · your attack next' : nx && nx.kind === 'heal' ? ' · a heal next (yours)' : ''));
    }
    // ---- dry run (v0.21): the plan played through on the board like a video -----------------------------------------
    // A small floating player (opened with the button next to the eye, or its key): play / pause, step back / forward, a
    // slider over all steps, speeds 0.5×–8×, planned results or rolled by the real odds. It stands on a step (k = rows
    // played, from the start of the turn); the board shows the position right after it, the step is lit on the shelf /
    // list, its arrow on the map bright and the next three faded. Nothing is decided for you: it only shows the plan.
    // Not a mode: every change works while it's open (it pauses, works it out again and stays on the same step), and a
    // move / attack made on the board goes into the plan right where the dry run stands.
    const DRY_SPEEDS = [0.5, 1, 2, 4, 8];
    let dryEl = null, dryFxEl = null, dryDrag = null;
    const dryRand = (st) => (S.dry && S.dry.rolled && isRandom(st) ? rng(seedOf(S.dry.seed, st.id)) : null);
    // the step it stands on, by the id of the last step played (so it stays on it when steps are moved, added, removed)
    function dryFix() {
      const D = S.dry, R = rows(), steps = plan().steps;
      let k = D.k;
      if (D.last) { const i = steps.findIndex((x) => x.id === D.last); if (i >= 0) k = R.findIndex((g) => g.includes(i)) + 1; }
      k = Math.max(0, Math.min(k, R.length));
      D.k = k; D.last = k ? steps[R[k - 1][R[k - 1].length - 1]].id : null;
      return k;
    }
    function drySet(k) { const D = S.dry, R = rows(); D.k = Math.max(0, Math.min(k, R.length)); D.last = D.k ? plan().steps[R[D.k - 1][R[D.k - 1].length - 1]].id : null; }
    // the board at the step it stands on: the real board + the steps before it (planned or rolled results)
    function dryShow(clearSel, sel) {
      const D = S.dry;
      if (!D || !snapshot || S.ins || S.phase !== 'plan') return;
      D.tok++; D.anim = false; dryFx(true);
      const k = dryFix(), R = rows(), steps = plan().steps, upto = k < R.length ? R[k][0] : steps.length;
      putBack(snapshot); applied = []; A.clearCoordCaches();
      D.res = {};
      steps.forEach((st, i) => {
        if (i >= upto || st.skip) return;
        let o; try { o = runStep(st, dryRand(st)); } catch (e) { o = { invalid: 'error: ' + e.message }; }
        D.res[st.id] = { invalid: o.invalid || null, spare: !!o.spare, r: o.r || null };
      });
      A.clearCaches();
      if (sel && A.has(sel) && A.ud(sel).player === A.thisPlayer() && A.usable(sel)) A.select(sel);
      else if (clearSel) A.select(null);
      try { A.coinUi(); } catch (e) { /* ignore */ }
      A.redraw();
      overlayKey = null; renderDry(); renderSide();
    }
    // click a step (v0.23): the board right after it, without the player (a light dry run: same position, same arrows,
    // a move made on the map goes in after it); click it again / Esc / the chip: the whole plan again
    function viewAt(g, keep) {
      if (S.phase !== 'plan' || S.ins) return;
      if (S.dry && !S.dry.lite) { drySeek(g + 1); return; }
      if (S.dry && S.dry.lite && S.dry.k === g + 1 && !keep) { dryClose(); return; }
      if (!S.dry) S.dry = { k: 0, last: null, playing: false, anim: false, speed: S.drySpeed || 1, rolled: false, seed: 1 + ((Math.random() * 1e9) | 0), tok: 0, res: {}, lite: true };
      S.dry.playing = false; drySet(g + 1); dryShow(true); render();
    }
    function dryOpen() {
      if (S.phase !== 'plan') return;
      if (S.dry && S.dry.lite) { S.dry.lite = false; render(); return; }
      if (S.dry) { dryClose(); return; }
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      if (!plan().steps.length) { toast('Nothing to play yet: plan a step first'); return; }
      S.dry = { k: 0, last: null, playing: false, anim: false, speed: S.drySpeed || 1, rolled: false, seed: 1 + ((Math.random() * 1e9) | 0), tok: 0, res: {} };
      S.open = null; S.pending = null;
      dryShow(true);
      render();
    }
    // closed without rebuilding (leaving plan mode, Play it, a reset)
    function dryDrop() { if (!S.dry) return; S.dry.tok++; S.dry.playing = false; S.dry = null; dryFx(true); }
    function dryClose() {
      if (!S.dry) return;
      dryDrop();
      if (S.phase === 'plan' && snapshot) { A.select(null); rebuild(false); }
      render();
    }
    const drySpd = () => ((S.dry && S.dry.speed) || 1) * fast();   // the player's speed, ×4 while Shift is held
    const drySleep = (ms, tok) => fsleep(Math.max(16 * drySpd(), ms), drySpd, () => !!S.dry && S.dry.tok === tok).then((ok) => ok && !!S.dry && S.dry.tok === tok);
    // the moving unit and the flashes, over the map (fixed, page coordinates like the overlay)
    function dryFx(clear) {
      if (!dryFxEl) { dryFxEl = document.createElement('div'); dryFxEl.id = 'ta-pm-dryfx'; dryFxEl.innerHTML = '<img alt="">'; document.body.appendChild(dryFxEl); }
      if (clear) { dryFxEl.querySelector('img').style.display = 'none'; dryFxEl.querySelectorAll('.fl').forEach((x) => x.remove()); }
      return dryFxEl;
    }
    function dryFlash(c, cls) {
      if (!c) return;
      const r = A.screenRect(c), fx = dryFx(), d = document.createElement('div'), w0 = r.right - r.left, h0 = r.bottom - r.top, z = Math.min(w0, h0);
      d.className = 'fl ' + (cls || '');
      Object.assign(d.style, { left: (r.left + (w0 - z) / 2) + 'px', top: (r.top + (h0 - z) / 2) + 'px', width: z + 'px', height: z + 'px', animationDuration: Math.max(0.1, 0.45 / drySpd()) + 's' });
      fx.appendChild(d);
      setTimeout(() => d.remove(), 1200);
    }
    function dryGlide(src, r1, r2, ms, tok) {
      return new Promise((res) => {
        const img = dryFx().querySelector('img');
        img.src = src; img.style.display = 'block';
        img.style.width = (r1.right - r1.left) + 'px'; img.style.height = (r1.bottom - r1.top) + 'px';
        let u = 0, last = performance.now();
        const f = (now) => {
          if (!S.dry || S.dry.tok !== tok) { img.style.display = 'none'; res(false); return; }
          u = Math.min(1, u + (now - last) * drySpd() / Math.max(60, ms)); last = now;   // Shift speeds it up mid-glide too
          const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
          img.style.transform = `translate(${(r1.left + (r2.left - r1.left) * e).toFixed(1)}px, ${(r1.top + (r2.top - r1.top) * e).toFixed(1)}px)`;
          if (u < 1) requestAnimationFrame(f); else res(true);
        };
        requestAnimationFrame(f);
      });
    }
    const dryRun = (st) => {
      let o; try { o = runStep(st, dryRand(st)); } catch (e) { o = { invalid: 'error: ' + e.message }; }
      S.dry.res[st.id] = { invalid: o.invalid || null, spare: !!o.spare, r: o.r || null };
      A.clearCoordCaches();
      return o;
    };
    // one step, animated: a move slides the unit along, an attack / fix flashes and the health counts to the result
    async function dryAnim(st, tok) {
      const c1 = at(st.x1, st.y1), c2 = st.x2 != null ? at(st.x2, st.y2) : null, alive = () => !!S.dry && S.dry.tok === tok;
      if (st.kind === 'move' || st.kind === 'retreat') {
        const src = c1 && A.has(c1) ? ICONS.get(iconKey(c1)) : null, r1 = c1 && A.screenRect(c1), r2 = c2 && A.screenRect(c2);
        const o = dryRun(st);
        if (o.invalid || !src || !r1 || !r2) { A.redraw(); if (o.invalid) dryFlash(c1, 'bad'); return drySleep(350, tok); }
        const done = A.snap(c2);
        A.restore(c2, {}); A.clearCoordCaches(); A.redraw();
        const ok = await dryGlide(src, r1, r2, 650, tok);
        if (!alive()) return false;
        A.restore(c2, done); A.clearCoordCaches(); A.redraw(); dryFx(true);
        return ok;
      }
      if (isAct(st) && c1 && c2 && A.has(c1) && A.has(c2)) {
        const pre1 = A.snap(c1), pre2 = A.snap(c2), hA0 = healthOf(c1), hD0 = healthOf(c2);
        const o = dryRun(st);
        if (o.invalid) { A.redraw(); dryFlash(c2, 'bad'); return drySleep(400, tok); }
        const fin1 = A.snap(c1), fin2 = A.snap(c2), hA1 = healthOf(c1), hD1 = healthOf(c2);
        const fins = new Map(), around = (o.r && o.r.splash) || [];
        for (const x of around) { const n = at(x.x, x.y); if (n) fins.set(n, A.snap(n)); }
        A.restore(c1, pre1); A.restore(c2, pre2); A.redraw();
        dryFlash(c2, st.kind === 'fix' ? 'fix' : '');
        if (!(await drySleep(220, tok))) return false;
        const N = Math.max(Math.abs(hD1 - hD0), Math.abs(hA1 - hA0), 1);
        for (let t = 1; t < N; t++) {
          const hd = Math.round(hD0 + (hD1 - hD0) * t / N), ha = Math.round(hA0 + (hA1 - hA0) * t / N);
          if (hd > 0) A.setHealth(c2, hd);
          if (ha > 0) A.setHealth(c1, ha);
          A.redraw();
          if (!(await drySleep(380 / N, tok))) return false;
        }
        A.restore(c1, fin1); A.restore(c2, fin2);
        for (const [n, sn] of fins) { A.restore(n, sn); dryFlash(n, 'oth'); }
        A.clearCoordCaches(); A.redraw();
        return drySleep(180, tok);
      }
      const o = dryRun(st);
      A.redraw();
      dryFlash(c1, o.invalid ? 'bad' : st.kind === 'heal' ? 'fix' : 'oth');
      return drySleep(400, tok);
    }
    // the next row, animated; false at the end or when it was interrupted
    async function dryStep() {
      const D = S.dry;
      if (!D || S.ins) return false;
      const R = rows(), k = dryFix();
      if (k >= R.length) return false;
      const tok = ++D.tok;
      D.anim = true; dryFx(true);
      drySet(k + 1); overlayKey = null; renderDry(); renderSide();
      try {
        for (const i of R[k]) {
          const st = plan().steps[i];
          if (!st || st.skip) continue;
          if (!(await dryAnim(st, tok))) return false;
        }
      } catch (e) { console.error(TAG, e); return false; }
      finally { if (S.dry === D && D.tok === tok) D.anim = false; }
      if (S.dry !== D || D.tok !== tok) return false;
      renderDry();
      return drySleep(260, tok);
    }
    async function dryPlay() {
      const D = S.dry;
      if (!D) return;
      if (D.playing) { D.playing = false; renderDry(); return; }
      if (S.ins) { toast('Finish or cancel the redo first'); return; }
      if (dryFix() >= rows().length) { drySet(0); dryShow(true); }
      D.playing = true; renderDry();
      while (S.dry === D && D.playing) { if (!(await dryStep())) break; }
      if (S.dry === D) { D.playing = false; renderDry(); }
    }
    function dryFwd() {
      const D = S.dry;
      if (!D || S.ins) return;
      if (D.playing) { D.playing = false; renderDry(); return; }
      if (D.anim) { dryShow(true); return; }   // pressed during a step's animation: straight to its end
      dryStep();
    }
    function dryBack() {
      const D = S.dry;
      if (!D || S.ins) return;
      D.playing = false; drySet(dryFix() - 1); dryShow(true);
    }
    function drySeek(k) { const D = S.dry; if (!D || S.ins) return; D.playing = false; drySet(k); dryShow(true); }
    function drySpeed(v) { if (!S.dry || !DRY_SPEEDS.includes(v)) return; S.dry.speed = S.drySpeed = v; saveUi(); renderDry(); }
    function dryRoll() { const D = S.dry; if (!D || S.ins) return; D.rolled = !D.rolled; D.seed = 1 + ((Math.random() * 1e9) | 0); D.playing = false; dryShow(false); }
    // the button next to the eye
    function dryBtn() {
      const n = plan().steps.length;
      const full = S.dry && !S.dry.lite;
      return `<button type="button" class="ta-pm-btn sq${full ? ' main' : ''}" data-act="dry" ${n || S.dry ? '' : 'disabled'} title="${full ? 'Close the dry run' : 'Dry run: watch the plan play through on the board, step by step'} (${keyLabel('dry')})">${ICON.dry}</button>`;
    }
    // the step it stands on: lit on the shelf / in the list (and scrolled into view while it plays)
    function dryMarkSide() {
      if (!side) return;
      side.querySelectorAll('.dry').forEach((e) => e.classList.remove('dry'));
      if (!S.dry || S.ins || S.phase !== 'plan' || S.dry.k < 1) return;
      const g = S.dry.k - 1, e = side.querySelector(`.ta-pm-sp[data-g="${g}"]:not(.dim), .ta-pm-step[data-step="${g}"]`);
      if (!e) return;
      e.classList.add('dry');
      const sc = e.closest('.ta-pm-shelf, .ta-pm-list');
      if (!sc) return;
      const a = e.getBoundingClientRect(), b = sc.getBoundingClientRect();
      if (sc.classList.contains('ta-pm-shelf')) { if (a.left < b.left + 20 || a.right > b.right - 20) sc.scrollLeft += (a.left + a.right) / 2 - (b.left + b.right) / 2; }
      else if (a.top < b.top || a.bottom > b.bottom) sc.scrollTop += (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2;
    }
    { const inner = renderSide; renderSide = function () { const r = inner.apply(this, arguments); try { dryMarkSide(); } catch (e) { /* ignore */ } return r; }; }
    // the player
    function dryInfo() {
      const D = S.dry, R = rows(), k = D.k;
      if (S.ins) return '<span class="s">Paused while you redo a step</span>';
      if (!k) return R.length ? `<span class="s">Start of the turn · ▶ plays ${R.length} step${R.length === 1 ? '' : 's'}</span>` : '<span class="s">No steps</span>';
      const steps = R[k - 1].map((i) => plan().steps[i]), act = steps.find(isAct), main = act || steps[steps.length - 1];
      const res = (st) => D.res[st.id] || {}, bad = steps.find((st) => res(st).invalid && !res(st).spare);
      let txt = `<b>${k + offset()}</b> · ${esc(rowTitle(steps))}`;
      if (steps[0].skip) txt += ' · <span class="s">skipped</span>';
      else if (bad) txt += ` · <span class="x">can't be done: ${esc(res(bad).invalid)}</span>`;
      else if (act && res(act).spare) txt += ' · <span class="s">not needed (already destroyed)</span>';
      else if (act && res(act).r) { const r = res(act).r; txt += ` · ${esc(act.dTitle || 'target')} ${r.hD} → <b>${r.chosenFoe}</b>` + (r.kind === 'attack' && !r.plainOwn ? ` · you ${r.hA} → <b>${r.chosenOwn}</b>` : ''); }
      else if (main && res(main).invalid === null && !act) txt += '';
      return txt;
    }
    function renderDry() {
      if (!dryEl) return;
      renderView();
      if (!S.dry || S.phase !== 'plan' || S.dry.lite) { if (dryEl.style.display !== 'none') { dryEl.style.display = 'none'; dryEl.innerHTML = ''; dryEl.dataset.html = ''; } return; }
      const D = S.dry, R = rows(), n = R.length, k = Math.min(D.k, n), off = S.ins;
      const res = (st) => D.res[st.id] || null;
      const ticks = R.map((idx, g) => { const ss = idx.map((i) => plan().steps[i]); const cls = ss[0].skip ? 'sk' : g < k ? (ss.some((st) => res(st) && res(st).invalid && !res(st).spare) ? 'bad' : 'd') : '';
        return `<i class="${cls}" title="Step ${g + 1 + offset()}: ${esc(rowTitle(ss))}"></i>`; }).join('');
      const html = `<div class="dh"><span class="ta-pm-grip2" title="Drag to move the player (double-click: back to its place)">⠿</span><b>DRY RUN</b><span class="dn" title="Hold Shift while it plays: ${FAST}× as fast">${k} of ${n} step${n === 1 ? '' : 's'}${D.rolled ? ' · rolled' : ''}${shiftHeld && (D.playing || D.anim) ? ` · <b class="ff">⏩ ${D.speed * FAST}×</b>` : ''}</span>` +
        `<button type="button" class="dx" data-act="dryclose" title="Close (Esc)">${ICON.x}</button></div>` +
        `<div class="db"><button type="button" data-act="drystart" title="To the start of the turn" ${off || !k ? 'disabled' : ''}>⏮</button>` +
        `<button type="button" data-act="dryback" title="One step back (${keyLabel('dryBack')})" ${off || !k ? 'disabled' : ''}>◀︎❙</button>` +
        `<button type="button" class="pp" data-act="dryplay" title="${D.playing ? 'Pause' : 'Play'} (${keyLabel('dryPlay')})" ${off || !n ? 'disabled' : ''}>${D.playing ? '❚❚' : '▶'}</button>` +
        `<button type="button" data-act="dryfwd" title="One step forward (${keyLabel('dryFwd')})" ${off || k >= n ? 'disabled' : ''}>❙▶︎</button>` +
        `<button type="button" data-act="dryend" title="To the end of the plan" ${off || k >= n ? 'disabled' : ''}>⏭</button><span class="grow"></span></div>` +
        `<input type="range" data-act="dryseek" min="0" max="${n}" step="1" value="${k}" ${off ? 'disabled' : ''} aria-label="Step"><div class="dt">${ticks}</div>` +
        `<div class="ds">${DRY_SPEEDS.map((v) => `<button type="button" data-act="dryspeed" data-v="${v}" class="${D.speed === v ? 'on' : ''}">${v}×</button>`).join('')}<span class="sep"></span>` +
        `<button type="button" data-act="dryroll" class="${D.rolled ? 'on' : ''}" title="${D.rolled ? 'Rolled by the real odds: click for the planned results' : 'Planned results (default outcome + your picks): click to roll them by the real odds'}" ${off ? 'disabled' : ''}>${D.rolled ? '🎲 Rolled' : 'Planned'}</button>` +
        (D.rolled ? `<button type="button" data-act="dryreroll" title="Roll again" ${off ? 'disabled' : ''}>↻</button>` : '') + `</div>` +
        `<div class="di" title="${esc(dryInfo().replace(/<[^>]+>/g, ''))}">${dryInfo()}</div>`;
      if (dryEl.dataset.html !== html) {
        const sl = dryEl.querySelector('input[type=range]'), dragging = sl && document.activeElement === sl && sl.matches(':active');
        if (!dragging) { dryEl.innerHTML = html; dryEl.dataset.html = html; }
      }
      dryEl.style.display = 'flex';
      placeDry();
    }
    // the chip over the map while you look at a step (light view)
    let viewEl = null;
    function renderView() {
      if (!viewEl && document.body) {
        viewEl = el('div', 'ta-pm-view');
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) viewEl.addEventListener(t, (e) => e.stopPropagation());
        viewEl.addEventListener('click', onUiClick);
      }
      if (!viewEl) return;
      const on = S.dry && S.dry.lite && S.phase === 'plan' && !S.ins && S.dry.k > 0 && !shelfMode();   // v0.24.10: on the shelf it's in the left block
      if (!on) { if (viewEl.style.display !== 'none') { viewEl.style.display = 'none'; viewEl.innerHTML = ''; viewEl.dataset.html = ''; } return; }
      const R = rows(), k = S.dry.k, ss = (R[k - 1] || []).map((i) => plan().steps[i]);
      const html = `<b>Board at step ${k + offset()} of ${R.length + offset()}</b><span class="vt">${ss.length ? esc(rowTitle(ss)) : ''}</span>` +
        `<button type="button" data-act="dry" title="Open the dry-run player here (${keyLabel('dry')})">▶ Dry run</button><button type="button" data-act="dryclose" title="Back to the whole plan (Esc)">⏭ Whole plan</button>`;
      if (viewEl.dataset.html !== html) { viewEl.innerHTML = html; viewEl.dataset.html = html; }
      viewEl.style.display = 'flex';
      placeView();
    }
    function placeView() {
      if (!viewEl || viewEl.style.display === 'none') return;
      const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0, vw = vv ? vv.width : document.documentElement.clientWidth;
      const k = uiK(), W = viewEl.offsetWidth * k;
      viewEl.style.transform = `translate(${(ox + Math.max(4, (vw * s - W) / 2) / s).toFixed(1)}px, ${(oy + 10 / s).toFixed(1)}px) scale(${k / s})`;
    }
    // where it floats: where you dragged it, else in the middle above the shelf / at the bottom of what you see
    function placeDry() {
      if (!dryEl || dryEl.style.display === 'none' || dryDrag) return;
      const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
      const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : document.documentElement.clientHeight;
      const k = uiK(), W = dryEl.offsetWidth * k, H = dryEl.offsetHeight * k;
      let x, y;
      if (S.dryPos) { x = S.dryPos.x; y = S.dryPos.y; }
      else {
        x = (vw * s - W) / 2;
        const d = dock && shelfMode() && dock.style.display !== 'none' ? dock.getBoundingClientRect() : null;
        y = d && d.height ? (d.top - oy) * s - H - 70 : vh * s - H - 24;
      }
      x = Math.max(4, Math.min(x, vw * s - W - 4)); y = Math.max(4, Math.min(y, vh * s - H - 4));
      dryEl.style.transform = `translate(${(ox + x / s).toFixed(1)}px, ${(oy + y / s).toFixed(1)}px) scale(${k / s})`;
    }
    function startDryDrag(e) {
      if (e.button !== 0 || !e.target.closest('.dh .ta-pm-grip2, .dh b, .dh .dn')) return;
      e.preventDefault();
      const vv = w.visualViewport, s = vv ? vv.scale || 1 : 1, ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
      const r = dryEl.getBoundingClientRect();
      dryDrag = { x0: (r.left - ox) * s, y0: (r.top - oy) * s, cx: e.clientX, cy: e.clientY, s, moved: false };
      dryEl.classList.add('dragging');
      const move = (ev) => {
        const d = dryDrag; if (!d) return;
        if (!d.moved && Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) < 4) return;
        d.moved = true;
        S.dryPos = { x: Math.max(0, d.x0 + (ev.clientX - d.cx) * d.s), y: Math.max(0, d.y0 + (ev.clientY - d.cy) * d.s) };
        const t = dryDrag; dryDrag = null; placeDry(); dryDrag = t;
      };
      const up = () => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
        const d = dryDrag; dryDrag = null; dryEl.classList.remove('dragging');
        if (d && d.moved) saveUi();
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
    }
    function render() {
      if (S.phase === 'off' && S.clean) { S.clean = false; try { A.repaint(); } catch (e) { /* ignore */ } }
      if (S.dry && S.phase !== 'plan') dryDrop();
      if (S.boxMode && (S.phase !== 'plan' || S.ins)) { S.boxMode = false; boxLook(); }
      renderBar(); renderSide(); renderTree(); S.fresh = null; renderPin(); renderNote(); renderDry();
      overlayKey = null; drawOverlay();
      const cv = A.board();
      if (cv) { cv.classList.toggle('ta-pm-board', S.phase === 'plan' && !S.clean); cv.classList.toggle('ta-pm-dryb', !!S.dry && S.phase === 'plan'); }
      if (dock) { dock.classList.toggle('dry', !!S.dry && !S.dry.lite && S.phase === 'plan'); dock.classList.toggle('ins', !!S.ins && S.phase === 'plan'); }
      renderRedo(); renderBroke(); renderChoose(); if (S.pickAt) renderPick();
      document.documentElement.classList.toggle('ta-pm-planning', S.phase === 'plan');
      if (side) side.classList.toggle('nocap', OPTS.spineTop === 'sticker');   // v0.24.13: the game's End Turn greyed, "in plan mode" under it
    }
    // clean view: tap the key (or the eye button) to switch it on / off; hold the key to peek (back on release)
    function setClean(on) {
      if (S.phase === 'off') return;
      S.clean = !!on;
      if (S.clean && OPTS.cleanUnits !== 'asis') { try { A.select(null); } catch (e) { /* ignore */ } }   // a selection greys the tiles around it
      render();
      try { A.drawHook(cleanLook); A.repaint(); } catch (e) { /* ignore */ }
    }
    // the game's drawing in the clean view: your units as after your turn (the game greys only the active player's
    // finished units: nobody is active while drawing), or all of them finished; the game's state itself isn't changed
    function cleanLook(draw, only) {
      const mode = S.clean && S.phase !== 'off' ? OPTS.cleanUnits : 'asis';
      if (mode === 'asis') return draw();
      if (mode === 'turnEnd') return A.withActive(null, draw);
      const me = A.thisPlayer(), keep = [];
      for (const c of only || A.coords()) {
        if (!A.has(c) || A.ud(c).player !== me) continue;
        keep.push([c, Object.prototype.hasOwnProperty.call(c, 'hasUsableUnitProgression') ? c.hasUsableUnitProgression : null]);
        c.hasUsableUnitProgression = () => false;
      }
      try { return A.withActive(me, draw); }
      finally { for (const [c, o] of keep) { if (o) c.hasUsableUnitProgression = o; else delete c.hasUsableUnitProgression; } }
    }
    // ---- overlays (v0.25): things drawn over the board while planning or playing a plan --
    // enemy reach: every tile the enemy's ranged units could attack next turn, one area per
    //   enemy player, darker where more of them reach (up to 5), its edge in marching dots
    // can't hit anything: stripes on the tile of each ranged enemy with none of your units in its reach
    // Only drawn, never sent; the maths is Action Preview's threat (moves before firing
    // included) when it is installed, else the unit's range rings from where it stands.
    const LAYERS = [
      ['reach', 'layerReach', 'Enemy reach', 'Every tile the enemy\'s ranged units could attack next turn (darker where more of them reach)'],
      ['idle', 'layerIdle', 'Can\'t hit anything', 'Stripes on ranged enemy units with none of your units in their reach'],
    ];
    const REACH_ALPHA = [0, 0.14, 0.25, 0.35, 0.44, 0.52];
    let layersEl = null, lmenu = null, layerDirty = true, layerCache = null, layerAt = 0, layerKey = null, layersPeekOn = false, layerPeekAt = null, layerPeekWas = null;
    const isEnemy = (a, b) => !(fn(a, 'isTeam') ? a.isTeam(b) : a === b);
    const RKINDS = [];
    for (const wt of ['Light', 'Heavy', 'Stealth']) for (const ty of ['Land', 'Water', 'Air']) RKINDS.push([wt, ty]);
    // ranged: it can hit something two or more tiles away
    function rangedUnit(u) {
      try {
        if (fn(u, 'getAttackRangeMax')) return RKINDS.some(([wt, ty]) => (fn(u, 'getAttack') ? u.getAttack(wt, ty) > 0 : true) && u.getAttackRangeMax(wt, ty) > 1);
        return Number(get(u, 'attackRangeMax')) > 1;
      } catch (e) { return false; }
    }
    function layerOn(id) { return layersPeekOn || (id === 'reach' ? OPTS.layerReach : OPTS.layerIdle); }
    const anyLayer = () => LAYERS.some(([id]) => layerOn(id));
    // without Action Preview: the range rings from where the unit stands (no move first, no tile bonus)
    function ringReach(c, me) {
      const u = A.ud(c).unit, x0 = A.X(c), y0 = A.Y(c), reach = [];
      let hits = 0;
      const rings = RKINDS.map(([wt, ty]) => {
        try { return (fn(u, 'getAttack') && !(u.getAttack(wt, ty) > 0)) ? null : [Math.max(1, u.getAttackRangeMin(wt, ty)), u.getAttackRangeMax(wt, ty), wt, ty]; } catch (e) { return null; }
      }).filter(Boolean);
      if (!rings.length) return { reach, hits };
      // hex rings by stepping out from the tile (off-map tiles count for the distance, as on the board)
      const far = Math.min(8, Math.max(...rings.map((r) => r[1]))), seen = new Set([x0 + ',' + y0]);
      let edge = [[x0, y0]];
      for (let i = 0; i < far; i++) {
        const next = [];
        for (const [ex, ey] of edge) for (const [nx, ny] of ringXY(ex, ey)) { const k = nx + ',' + ny; if (!seen.has(k)) { seen.add(k); next.push([nx, ny]); } }
        edge = next;
        const live = rings.filter(([lo, hi]) => i + 1 >= lo && i + 1 <= hi);
        if (!live.length) continue;
        for (const [nx, ny] of edge) {
          const X = at(nx, ny);
          if (!X || X === c) continue;
          reach.push({ x: A.X(X), y: A.Y(X) });
          if (A.has(X) && A.ud(X).player === me) {
            const t = A.ud(X).unit, wt = get(t, 'weight'), ty = get(t, 'type');
            if (live.some((r) => (wt == null || r[2] === wt) && (ty == null || r[3] === ty))) hits++;
          }
        }
      }
      return { reach, hits };
    }
    function layerData() {
      const now = performance.now();
      if (layerCache && (!layerDirty || now - layerAt < 150)) return layerCache;
      layerDirty = false; layerAt = now;
      const me = A.thisPlayer(), ap = AP(), useAp = !!(ap && fn(ap, 'threat'));
      const per = new Map(), idle = [], who = new Map();   // who: tile → the ranged enemy units that reach it (v0.26.3)
      if (me != null) {
        for (const c of A.coords()) {
          if (!A.has(c)) continue;
          const d = A.ud(c);
          if (d.player == null || !isEnemy(me, d.player) || !rangedUnit(d.unit)) continue;
          let reach = [], hits = 0;
          if (useAp) {
            let t;
            try { t = ap.threat(A.X(c), A.Y(c)); } catch (e) { t = undefined; }
            if (t === undefined) ({ reach, hits } = ringReach(c, me));
            else if (t) { reach = t.reach || []; hits = (t.units || []).length; }
          } else ({ reach, hits } = ringReach(c, me));
          if (!hits) idle.push({ x: A.X(c), y: A.Y(c) });
          const pi = A.playerIndex(d.player);
          if (!per.has(pi)) per.set(pi, new Map());
          const m = per.get(pi);
          for (const r of reach) { const k = r.x + ',' + r.y; m.set(k, (m.get(k) || 0) + 1); if (!who.has(k)) who.set(k, []); who.get(k).push({ x: A.X(c), y: A.Y(c), pi }); }
        }
      }
      layerCache = { per, idle, who, src: useAp ? 'ap' : 'rings' };
      return layerCache;
    }
    // the tile under a screen point without looking at every tile (big maps): from one tile's place and the grid, then the
    // nearest of that guess and its neighbours
    function tileAtFast(px, py) {
      const c0 = at(0, 0) || A.coords()[0];
      if (!c0) return null;
      const r0 = A.screenRect(c0), tw0 = r0.right - r0.left, h0 = r0.bottom - r0.top, rh = h0 * 52 / 68, X0 = A.X(c0), Y0 = A.Y(c0);
      if (!(tw0 > 0)) return null;
      const y = Y0 + Math.round((py - (r0.top + h0 / 2)) / rh);
      const x = X0 + Math.round((px - (r0.left + tw0 / 2) - ((((y % 2) + 2) % 2) - (((Y0 % 2) + 2) % 2)) * tw0 / 2) / tw0);
      let best = null, bd = Infinity;
      for (const [cx, cy] of [[x, y]].concat(ringXY(x, y))) {
        const c = at(cx, cy);
        if (!c) continue;
        const r = A.screenRect(c), d = Math.hypot(px - (r.left + r.right) / 2, py - (r.top + r.bottom) / 2);
        if (d < bd) { bd = d; best = c; }
      }
      return best && bd < tw0 * 0.6 ? best : null;
    }
    // hex corners: 0 top, 1 upper right, 2 lower right, 3 bottom, 4 lower left, 5 upper left;
    // ringXY's neighbours (L, R, UL, UR, LL, LR) share these edges
    const NB_EDGE = [[4, 5], [1, 2], [5, 0], [0, 1], [3, 4], [2, 3]];
    function drawLayers() {
      if (!layersEl) return;
      if (S.phase === 'off' && S.lmenuOpen) { S.lmenuOpen = false; renderLmenu(); }
      const show = (S.phase === 'plan' || S.phase === 'play') && anyLayer();
      const cv = show ? A.board() : null;
      if (!cv) { if (layerKey !== '') { layersEl.innerHTML = ''; layerKey = ''; } return; }
      const b = visibleRect(cv), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      if (b.width <= 0 || b.height <= 0) { if (layerKey !== '') { layersEl.innerHTML = ''; layerKey = ''; } return; }
      const data = layerData();
      const r0 = (() => { for (const c of A.coords()) return A.screenRect(c); return null; })();
      // v0.26.3: the mouse on a tile in reach: the units that reach it are lit (an outline and a line to the tile)
      const hovT = layerOn('reach') && mouseAt && onBoardAt(mouseAt[0], mouseAt[1]) && !boxDrag ? tileAtFast(mouseAt[0], mouseAt[1]) : null;
      const hovK = hovT && data.who.has(A.X(hovT) + ',' + A.Y(hovT)) ? A.X(hovT) + ',' + A.Y(hovT) : '';
      const key = [hovK, layerOn('reach'), layerOn('idle'), OPTS.reachCounts, vw, vh, b.left, b.top, b.width, b.height, r0 && r0.left.toFixed(1), r0 && r0.top.toFixed(1), r0 && (r0.right - r0.left).toFixed(2), layerAt].join('|');
      if (key === layerKey) return;
      layerKey = key;
      layersEl.setAttribute('width', vw); layersEl.setAttribute('height', vh);
      layersEl.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      const corners = (r) => { const w0 = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + w0 / 2;
        return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]; };
      const pts = (cs) => cs.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
      const rectOf = (x, y) => { const c = at(x, y); return c ? A.screenRect(c) : null; };
      const tw = r0 ? r0.right - r0.left : 64;
      let fills = '', edges = '', nums = '', zebra = '';
      if (layerOn('reach')) {
        for (const m of data.per.values()) {
          let d = '';
          for (const [k, n] of m) {
            const [x, y] = k.split(',').map(Number), r = rectOf(x, y);
            if (!r || r.right < b.left || r.left > b.right || r.bottom < b.top || r.top > b.bottom) continue;
            const cs = corners(r), lv = Math.min(5, n);
            fills += `<polygon points="${pts(cs)}" fill="#000" fill-opacity="${REACH_ALPHA[lv]}"/>`;
            if (OPTS.reachCounts && n > 1) nums += `<text x="${((r.left + r.right) / 2).toFixed(1)}" y="${((r.top + r.bottom) / 2 + tw * 0.08).toFixed(1)}">${lv}${n > 5 ? '+' : ''}×</text>`;
            ringXY(x, y).forEach(([nx, ny], i) => {
              if (m.has(nx + ',' + ny)) return;
              const [a, z] = NB_EDGE[i];
              d += `M${cs[a][0].toFixed(1)} ${cs[a][1].toFixed(1)}L${cs[z][0].toFixed(1)} ${cs[z][1].toFixed(1)}`;
            });
          }
          if (d) edges += `<path class="dots" d="${d}"/>`;
        }
      }
      let lit = '';
      if (hovK) {
        const [hx, hy] = hovK.split(',').map(Number), hr = rectOf(hx, hy);
        if (hr) {
          const hc = [(hr.left + hr.right) / 2, (hr.top + hr.bottom) / 2], lw = Math.max(2, tw * 0.05);
          lit += `<polygon points="${pts(corners(hr))}" fill="rgba(255,255,255,.18)" stroke="#fff" stroke-width="${(lw * 1.1).toFixed(1)}" stroke-linejoin="round"/>`;
          const seen = new Set();
          for (const u of data.who.get(hovK)) {
            const k = u.x + ',' + u.y;
            if (seen.has(k)) continue;
            seen.add(k);
            const r = rectOf(u.x, u.y);
            if (!r) continue;
            const uc = [(r.left + r.right) / 2, (r.top + r.bottom) / 2], col = colorOf(A.playerByIndex(u.pi), '#ff6b6b');
            lit += `<line x1="${uc[0].toFixed(1)}" y1="${uc[1].toFixed(1)}" x2="${hc[0].toFixed(1)}" y2="${hc[1].toFixed(1)}" stroke="#111" stroke-width="${(lw * 1.6).toFixed(1)}" stroke-linecap="round" opacity=".55"/>` +
              `<line x1="${uc[0].toFixed(1)}" y1="${uc[1].toFixed(1)}" x2="${hc[0].toFixed(1)}" y2="${hc[1].toFixed(1)}" stroke="#ffd43b" stroke-width="${(lw * 0.7).toFixed(1)}" stroke-dasharray="${(lw * 2).toFixed(1)} ${(lw * 1.6).toFixed(1)}" stroke-linecap="round"/>` +
              `<polygon class="lit" points="${pts(corners(r))}" fill="${col}55" stroke="#111" stroke-width="${(lw * 2.6).toFixed(1)}" stroke-linejoin="round" opacity=".8"/>` +
              `<polygon class="lit" points="${pts(corners(r))}" fill="none" stroke="#ffd43b" stroke-width="${(lw * 1.3).toFixed(1)}" stroke-linejoin="round"/>`;
          }
        }
      }
      if (layerOn('idle')) {
        for (const { x, y } of data.idle) {
          const r = rectOf(x, y);
          if (!r) continue;
          const cs = pts(corners(r));
          zebra += `<polygon points="${cs}" fill="url(#ta-pm-zebra)"/><polygon points="${cs}" fill="none" stroke="#111" stroke-width="${(tw * 0.035).toFixed(1)}" stroke-dasharray="${(tw * 0.09).toFixed(1)} ${(tw * 0.06).toFixed(1)}" stroke-linejoin="round" opacity=".8"/>`;
        }
      }
      const sw = Math.max(3, tw * 0.082), gap = sw * 1.9, zs = Math.max(6, tw * 0.15);
      layersEl.style.setProperty('--ta-pm-gap', (gap * 2).toFixed(1));
      layersEl.innerHTML = `<defs><clipPath id="ta-pm-lclip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath>` +
        `<pattern id="ta-pm-zebra" patternUnits="userSpaceOnUse" width="${zs.toFixed(1)}" height="${zs.toFixed(1)}" patternTransform="rotate(45)">` +
        `<rect width="${(zs / 2).toFixed(1)}" height="${zs.toFixed(1)}" fill="#111" fill-opacity=".5"/><rect x="${(zs / 2).toFixed(1)}" width="${(zs / 2).toFixed(1)}" height="${zs.toFixed(1)}" fill="#fff" fill-opacity=".28"/></pattern></defs>` +
        `<g clip-path="url(#ta-pm-lclip)"><g class="fill">${fills}</g>` +
        `<g fill="none" stroke="#141414" stroke-width="${sw.toFixed(1)}" stroke-linecap="round" stroke-dasharray="0 ${gap.toFixed(1)}">${edges}</g>` +
        `<g class="zebra">${zebra}</g><g class="hov">${lit}</g>` +
        `<g font-size="${Math.max(10, tw * 0.2).toFixed(0)}" font-weight="800" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" text-anchor="middle" font-family="'Open Sans', system-ui, sans-serif">${nums}</g></g>`;
    }
    function setLayer(id, on) {
      const L = LAYERS.find((l) => l[0] === id);
      if (!L) return;
      OPTS[L[1]] = on === undefined ? !OPTS[L[1]] : !!on;
      saveOpts(); setChanged(); layerKey = null; drawLayers(); render(); renderLmenu();
    }
    const layersBtn = () => {
      const n = LAYERS.filter(([id]) => layerOn(id)).length;
      return `<button type="button" class="ta-pm-btn sq${n ? ' main' : ''}" data-act="layers" title="Overlays: enemy reach, ranged enemies that can't hit anything (${keyLabel('layersPeek')}: hold to show them all)">${ICON.layers}</button>`;
    };
    function renderLmenu() {
      if (!lmenu) return;
      if (!S.lmenuOpen || S.phase === 'off') { lmenu.style.display = 'none'; return; }
      lmenu.innerHTML = `<div class="ph">Overlays</div>` + LAYERS.map(([id, opt, name, tip]) =>
        `<button type="button" data-act="layer" data-l="${id}" class="${OPTS[opt] ? 'on' : ''}" title="${esc(tip)}"><span class="sw"></span><span class="nm">${esc(name)}</span>${S.keys[opt] ? `<kbd>${keyLabel(opt)}</kbd>` : ''}</button>`).join('') +
        `<label class="pf"><input type="checkbox" data-act="reachcounts" ${OPTS.reachCounts ? 'checked' : ''}> Numbers where several reach</label>` +
        `<div class="pf">Hold ${keyLabel('layersPeek') || '–'} to show them all · ${layerCache && layerCache.src === 'rings' ? 'range from where they stand (Action Preview adds moves)' : 'by Action Preview'}</div>`;
      lmenu.style.display = 'flex';
      const btn = document.querySelector('#ta-pm-bar [data-act="layers"], #ta-pm-side [data-act="layers"]');
      if (btn) {
        const r = btn.getBoundingClientRect(), mw = lmenu.offsetWidth, mh = lmenu.offsetHeight;
        let left = Math.min(r.left, document.documentElement.clientWidth - mw - 6), top = r.bottom + 4;
        if (top + mh > document.documentElement.clientHeight - 6) top = Math.max(6, r.top - mh - 4);
        lmenu.style.left = Math.max(6, left) + 'px'; lmenu.style.top = top + 'px';
      }
    }
    // ---- box select on the map (v0.25.1): drag a box over the board, the steps with a tile in it are selected -------
    // Hold the key (default Z) and drag, or switch box mode on (the button in the left block / the bar, or tap the key)
    // and drag. A step is in the box when its unit's tile, its move's new tile or its target's tile is (the tile's
    // centre). Shift / Ctrl while dragging: added to the selection. The selection is the spines' one: the same bar
    // (outcome, skip, don't count, group, move, Retry from here, Remove); dragged onto a bookmark / + it's copied.
    // While a box is drawn the game and other scripts (Bulk Move's Shift / Alt drags) don't get the mouse.
    let boxEl = null, boxDrag = null, boxHeld = false, boxKeyAt = 0, boxKeyUsed = false, boxEatClick = 0;
    const boxOn = () => S.phase === 'plan' && !S.ins && (boxHeld || S.boxMode);
    function boxLook() { document.documentElement.classList.toggle('ta-pm-boxing', boxOn()); }
    function setBoxMode(on) {
      const v = !!on && S.phase === 'plan' && !S.ins;
      if (v === !!S.boxMode) { boxLook(); return; }
      S.boxMode = v; boxLook(); render();
      if (v) toast('Box select: drag over the map to pick steps (Shift: add) · ' + (keyLabel('boxSel') || 'Esc') + ' / Esc: done');
    }
    // the rows with a tile inside the client rectangle
    function rowsInBox(l, t, r, b) {
      const R = rows(), steps = plan().steps, out = [];
      const inside = (x, y) => { const c = x != null ? at(x, y) : null; if (!c) return false; const q = A.screenRect(c), cx = (q.left + q.right) / 2, cy = (q.top + q.bottom) / 2; return cx >= l && cx <= r && cy >= t && cy <= b; };
      R.forEach((idx, g) => { if (idx.some((k) => { const st = steps[k]; return inside(st.x1, st.y1) || (st.x2 != null && inside(st.x2, st.y2)); })) out.push(g); });
      return out;
    }
    function boxApply(l, t, r, b, add, keep) {
      const R = rows(), steps = plan().steps, gs = rowsInBox(l, t, r, b);
      const ids = gs.flatMap((g) => R[g].map((k) => steps[k].id));
      S.sel = add ? Array.from(new Set((keep || []).concat(ids))) : ids;
      S.open = null; S.pending = null;
      if (gs.length) S.focus = steps[R[gs[0]][0]].id;
      overlayKey = null; renderSide(); drawOverlay();
      return gs;
    }
    function boxDown(e) {
      if (e.button !== 0 || !boxOn()) return;
      const cv = A.board();
      if (!cv) return;
      const t = e.target, home = cv.parentElement;
      if (!(t === cv || (home && home.contains(t)))) return;
      if (t.closest && t.closest('[id^="ta-pm"]')) return;
      const v = visibleRect(cv);
      if (e.clientX < v.left || e.clientX > v.right || e.clientY < v.top || e.clientY > v.bottom) return;
      e.preventDefault(); e.stopImmediatePropagation();
      boxKeyUsed = true;
      boxDrag = { x0: e.clientX, y0: e.clientY, add: e.shiftKey || e.ctrlKey || e.metaKey, keep: S.sel.slice(), moved: false, at: 0 };
      if (!boxEl) { boxEl = document.createElement('div'); boxEl.id = 'ta-pm-box'; document.body.appendChild(boxEl); }
      w.addEventListener('pointermove', boxMove, true); w.addEventListener('pointerup', boxUp, true); w.addEventListener('pointercancel', boxUp, true);
    }
    function boxRect(e, d0) { const d = d0 || boxDrag; return [Math.min(d.x0, e.clientX), Math.min(d.y0, e.clientY), Math.max(d.x0, e.clientX), Math.max(d.y0, e.clientY)]; }
    function boxMove(e) {
      const d = boxDrag;
      if (!d) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
      d.moved = true;
      const [l, t, r, b] = boxRect(e);
      Object.assign(boxEl.style, { display: 'block', left: l + 'px', top: t + 'px', width: (r - l) + 'px', height: (b - t) + 'px' });
      const now = performance.now();
      if (now - d.at > 90) { d.at = now; boxApply(l, t, r, b, d.add, d.keep); }
    }
    function boxUp(e) {
      const d = boxDrag;
      w.removeEventListener('pointermove', boxMove, true); w.removeEventListener('pointerup', boxUp, true); w.removeEventListener('pointercancel', boxUp, true);
      boxDrag = null;
      if (boxEl) boxEl.style.display = 'none';
      if (!d) return;
      e.preventDefault(); e.stopImmediatePropagation();
      boxEatClick = performance.now();
      if (d.moved) {
        const [l, t, r, b] = boxRect(e, d), gs = boxApply(l, t, r, b, d.add, d.keep);
        render();
        if (!gs.length && !d.add) toast('No planned step in that box');
      } else if (!d.add && S.sel.length) { clearSel(); render(); }   // a plain click in box mode: selection cleared
    }
    // the compatibility mouse events and the click of a box drag don't reach the game / other scripts
    for (const ty of ['mousedown', 'mouseup', 'click']) w.addEventListener(ty, (e) => {
      if (!boxDrag && performance.now() - boxEatClick >= 350) return;
      if (!boxDrag) { const cv = A.board(), t = e.target; if (!cv || !(t === cv || (cv.parentElement && cv.parentElement.contains(t))) || (t.closest && t.closest('[id^="ta-pm"]'))) return; }   // only the map's own click
      if (ty !== 'mousedown' || boxDrag) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    w.addEventListener('pointerdown', boxDown, true);
    const boxBtn = () => `<button type="button" class="ta-pm-btn sq${S.boxMode ? ' main' : ''}" data-act="boxmode" title="Box select: drag over the map to pick the steps there (${keyLabel('boxSel') ? 'hold ' + keyLabel('boxSel') + ' and drag, or tap it' : 'or set a key in ⚙'}; Shift: add)">${ICON.box}</button>`;
    let peekAt = null, peekWas = false;
    function placeAll() {
      placeDock();
      drawLayers();
      if (S.phase !== 'off') { drawOverlay(); placePin(); placeNote(); placeRadial(); placeReaction(); placeDry(); placeView(); placeRedo(); placeBroke(); placeChoose(); }
      else if (overlayKey !== '') drawOverlay();
    }
    function loop() {
      frameNo++;
      try {
        placeAll();
        if (S.phase !== 'off') { if (S.clean) A.drawHook(cleanLook); followSelection(); }
      } catch (e) { /* keep looping */ }
      requestAnimationFrame(loop);
    }
    // v0.24.4: placed again right when the page or the zoomed view moves (not only on the next frame)
    { const now = () => { try { placeAll(); } catch (e) { /* ignore */ } };
      w.addEventListener('scroll', now, { passive: true });
      if (w.visualViewport) { w.visualViewport.addEventListener('scroll', now, { passive: true }); w.visualViewport.addEventListener('resize', now, { passive: true }); } }

    function onUiClick(e) {
      e.stopPropagation();
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const act = t.dataset.act, i = t.dataset.i != null ? +t.dataset.i : null, g = t.dataset.g != null ? +t.dataset.g : null;
      if (t.closest('#ta-pm-hov') && !['gtoggle', 'grename', 'hpick'].includes(act)) hovHide();
      // redoing a step: only the board, the banner and the bar
      if (S.ins && !['insdone', 'inscancel', 'leave', 'fold', 'layers', 'layer', 'keys', 'rebind', 'opt', 'undo', 'policy', 'roll', 'closepin', 'pick', 'noteok', 'unmark', 'markp', 'marktext', 'markplain', 'radclose', 'size', 'reacttry', 'reactstyle', 'reset', 'resetno', 'clean', 'tree', 'treeclose', 'dry', 'dryclose'].includes(act)) { toast('Make the new move / attack on the map, or Cancel'); return; }
      switch (act) {
        case 'enter': enterWhenFree(); break;
        case 'leave': leave(); break;
        case 'policy': setPolicy(t.dataset.p); break;
        case 'undo': undo(); break;
        case 'play': play(); break;
        case 'playpick': pickWay(i); break;
        case 'pickredo': pickRedo(g); break;
        case 'playcancel': S.playAsk = false; render(); break;
        case 'keys': S.keysOpen = !S.keysOpen; S.rebinding = null; S.resetAsk = false; renderBar(); break;
        case 'fold': S.collapsed = !S.collapsed; saveUi(); render(); break;
        case 'size': setScale(+t.dataset.d); break;
        case 'clean': setClean(!S.clean); break;
        case 'layers': S.lmenuOpen = !S.lmenuOpen; renderLmenu(); break;
        case 'boxmode': setBoxMode(!S.boxMode); break;
        case 'layer': setLayer(t.dataset.l); break;
        case 'reacttry': previewReaction(); break;
        case 'showrow': { const R = groupsOf(S.follow ? S.follow.steps : []); if (R[g]) showSteps(R[g].map((k) => S.follow.steps[k]), true); break; }
        case 'roll': setPolicy('roll'); break;
        case 'rebind': S.rebinding = S.rebinding === t.dataset.k ? null : t.dataset.k; S.hrebinding = null; renderBar(); break;
        case 'hrebind': S.hrebinding = S.hrebinding === t.dataset.k ? null : t.dataset.k; S.rebinding = null; renderBar(); break;
        case 'redo': redo(); break;
        case 'restart': restart(); break;
        case 'tab': switchPlan(i); break;
        case 'droptab': dropPlan(i); break;
        case 'del': removeRow(g); break;
        case 'skip': skipRow(g); break;
        case 'redorow': redoRow(g); break;
        case 'insdone': endIns(true); break;
        case 'inscancel': endIns(false); break;
        case 'try': startTry(); break;
        case 'trykeep': endTry(true); break;
        case 'trydrop': endTry(false); break;
        case 'fskip': skipFollow(g); break;
        case 'ffix': fromChecklist(g, 'fix'); break;
        case 'fbranch': fromChecklist(g, 'branch'); break;
        case 'branch': branchRow(g); break;
        case 'moverow': pickRow(g); break;
        case 'selpick': startMove(S.sel.slice()); break;
        case 'putat': putAt(g); break;
        case 'movecancel': S.moving = null; render(); break;
        case 'selretry': retryFrom(null); break;
        case 'undochange': undoChange(); break;
        case 'tree': S.tree = !S.tree; render(); break;
        case 'treeclose': S.tree = false; render(); break;
        case 'treerow': treeJump(+t.dataset.pi, t.dataset.id); break;
        case 'treeplan': switchPlan(+t.dataset.pi); render(); break;
        case 'reset': hardReset(); break;
        case 'resetno': S.resetAsk = false; renderBar(); break;
        case 'endcheck': endChecklist(); break;
        case 'redochange': redoChange(); break;
        case 'noteok': closeNote(true); break;
        case 'unmark': unmark(t.dataset.k); break;
        case 'opt': OPTS[t.dataset.o] = !!t.checked; saveOpts(); if (S.phase === 'plan') { clearSel(); rebuild(true); persist(); } render(); setChanged(); break;
        case 'openstep': {
          if (e.target.closest('.ta-pm-riskd')) break;
          // (the shelf; the list keeps Shift+click = range, Ctrl/Cmd+click = one)
          if (!shelfMode()) {
            if (e.shiftKey) { selectStep(g, 'range'); break; }
            if (e.ctrlKey || e.metaKey) { selectStep(g, 'toggle'); break; }
            if (S.sel.length) clearSel();
          } else {
            // v0.26.1: Shift+click = everything from the last one picked to this one (the usual range), Ctrl/Cmd+click = one;
            // never the board view; while spines are picked a plain click picks / drops one
            if (e.shiftKey || e.ctrlKey || e.metaKey || S.sel.length) { const lite = S.dry && S.dry.lite; selectStep(g, e.shiftKey ? 'range' : 'toggle'); if (lite && S.dry) dryClose(); break; }
          }
          const idx = rows()[g] || [], k = idx.find((x) => isAct(plan().steps[x]));
          if (shelfMode()) { viewAt(g); showSteps(idx.map((x) => plan().steps[x]), true); break; }   // shelf: the board at that step (results: in the hover card)
          S.open = k == null || S.open === k ? null : k; S.pending = null;
          if (S.open == null && S.dry && S.dry.lite && S.dry.k === g + 1) dryClose(); else viewAt(g, true);
          render();
          showSteps(idx.map((x) => plan().steps[x]), true); break;
        }
        case 'selstep': selectStep(g, e.shiftKey ? 'range' : 'toggle'); break;
        case 'selmove': moveSel(t.dataset.w); break;
        case 'seldel': removeSel(); break;
        case 'selnone': clearSel(); render(); break;
        case 'closepin': S.open = null; S.pending = null; if (S.dry && S.dry.lite) dryClose(); else render(); break;
        case 'pick': pickResult(S.open, t.dataset.side, +t.dataset.v); break;
        case 'fork': resolvePending('new'); break;
        case 'change': resolvePending('change'); break;
        case 'cancelpick': resolvePending('cancel'); break;
        case 'clear': clearPlan(); break;
        case 'unclear': unclear(); break;
        case 'clearmarks': clearMarks(); break;
        case 'edit': editPlan(); break;
        case 'auto': doMoves(); break;
        case 'risk': S.riskOpen = S.riskOpen === i ? null : i; renderSide(); break;
        case 'planb': makePlanB(i); break;
        case 'applyorder': applyOrder(); break;
        case 'dismissorder': CK.dismissed = CK.sug ? CK.sug.ids.join() : null; renderSide(); break;
        case 'stop': stopPlay(); break;
        case 'sbranch': branchAt(g); break;
        case 'copyrest': copyRest(); break;
        case 'ownshelf': ownShelf(); break;
        case 'gtoggle': toggleGroup(t.dataset.k); break;
        case 'pgtoggle': S.playOpen = S.playOpen || {}; S.playOpen[t.dataset.k] = !S.playOpen[t.dataset.k]; renderSide(); break;
        case 'gmove': startMove(idsOfGrp(t.dataset.k)); break;
        case 'grpnew': groupRow(g); break;
        case 'grpsel': makeGroup(S.sel.slice()); break;
        case 'ungroup': ungroup(t.dataset.k); break;
        case 'grename': hovHide(); renameGroup(t.dataset.k); break;
        case 'gdel': dropGroup(t.dataset.k); break;
        case 'copyok': { const c = S.copyAsk; S.copyAsk = null; if (toastEl) toastEl.style.display = 'none'; if (c) copySteps(c.ids, c.to, t.dataset.w); break; }
        case 'redoask': { const g0 = S.redoAsk; if (toastEl) toastEl.style.display = 'none'; if (g0 != null) redoRow(g0, t.dataset.m); break; }
        case 'redoaskno': S.redoAsk = null; if (toastEl) toastEl.style.display = 'none'; break;
        case 'brokego': brokeGo(t.dataset.id); break;
        case 'brokeno': S.broke = null; S.unitNext = null; renderBroke(); break;
        case 'unitredo': { S.broke = null; S.unitNext = null; const k = plan().steps.findIndex((x) => x.id === t.dataset.id); const g1 = k >= 0 ? rowOf(k) : -1; if (g1 >= 0) redoRow(g1, 'step'); break; }
        case 'copyno': S.copyAsk = null; if (toastEl) toastEl.style.display = 'none'; break;
        case 'newshelf':
          if (S.trial || S.ins) { toast(S.trial ? 'Keep or discard the try-out first' : 'Finish or cancel the redo first'); break; }
          newPlan([]); S.open = null; S.pending = null; S.moving = null; clearSel(); A.select(null); rebuild(false); persist(); render(); toast('Plan ' + plan().name + ': a new shelf from the real board'); break;
        case 'mmdone': endMoveMode(); break;
        case 'markp': markPreset(t.dataset.s); break;
        case 'marktext': markText(); break;
        case 'markplain': markPlain(); break;
        case 'radclose': S.noteAt = null; render(); break;
        case 'nocount': countRow(g); break;
        case 'hpick': quickPick(g, t.dataset.side, +t.dataset.v); break;
        case 'selpol': selPolicy(t.dataset.p); break;
        case 'selskip': selFlag('skip'); break;
        case 'selcount': selFlag('nc'); break;
        case 'dry': dryOpen(); break;
        case 'buildslast': buildsLast(); break;
        case 'dryclose': dryClose(); break;
        case 'dryplay': dryPlay(); break;
        case 'dryback': dryBack(); break;
        case 'dryfwd': dryFwd(); break;
        case 'drystart': drySeek(0); break;
        case 'dryend': drySeek(rows().length); break;
        case 'dryspeed': drySpeed(+t.dataset.v); break;
        case 'dryroll': dryRoll(); break;
        case 'dryreroll': if (S.dry && S.dry.rolled) { S.dry.seed = 1 + ((Math.random() * 1e9) | 0); S.dry.playing = false; dryShow(true); } break;
        default: break;
      }
    }

    // keys: the plan-mode hotkey (changeable), Esc closes the result panel
    // v0.26: another script's menu has the keys while it's open (Radial Build's honeycomb: its units are on 1–9, Q W E …,
    // Space, A), and so does any of the game's windows (a Bootstrap modal shown): none of Plan Mode's hotkeys then
    function otherMenuOpen() {
      try { const rb = w.TA && w.TA.radialBuild; if (rb && rb.open) return true; } catch (e) { /* ignore */ }
      const ring = document.getElementById('ta-rb');
      if (ring && ring.querySelector('.ta-rb-ring')) return true;
      for (const m of document.querySelectorAll('.modal.show')) if (m.getClientRects().length) return true;
      return false;
    }
    w.addEventListener('keydown', (e) => {
      const tg = e.target;
      if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
      if (!S.rebinding && !S.hrebinding && otherMenuOpen()) return;
      if (S.hrebinding) {
        if (e.key === 'Escape') { S.hrebinding = null; renderBar(); e.preventDefault(); e.stopPropagation(); return; }
        if (e.code && !/^(Shift|Control|Alt|Meta|Escape|Tab|Enter)/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const k = e.code;
          for (const a of Object.keys(S.hkeys)) if (S.hkeys[a] === k && a !== S.hrebinding) S.hkeys[a] = '';
          S.hkeys[S.hrebinding] = k; S.hrebinding = null;
          try { localStorage.setItem(HKEYS_STORE, JSON.stringify(S.hkeys)); } catch (er) { /* ignore */ }
          renderBar(); setChanged(); e.preventDefault(); e.stopPropagation();
        }
        return;
      }
      if (S.rebinding) {
        if (e.key === 'Escape') { S.rebinding = null; renderBar(); e.preventDefault(); e.stopPropagation(); return; }
        if (e.code && !/^(Shift|Control|Alt|Meta|Escape|Tab|Enter)/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const k = e.code;
          for (const a of Object.keys(S.keys)) if (S.keys[a] === k && a !== S.rebinding) S.keys[a] = '';   // a key does one thing
          S.keys[S.rebinding] = k; S.rebinding = null;
          try { localStorage.setItem(KEYS_STORE, JSON.stringify(S.keys)); } catch (er) { /* ignore */ }
          renderBar(); setChanged(); e.preventDefault(); e.stopPropagation();
        }
        return;
      }
      if (e.key === 'Escape' && S.keysOpen) { S.keysOpen = false; S.resetAsk = false; renderBar(); e.preventDefault(); e.stopPropagation(); return; }
      if (S.phase === 'plan' && S.noteAt && S.noteMode === 'radial' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const dn = /^Digit([1-6])$/.exec(e.code || '');
        if (dn) { markPreset(MARK_P[+dn[1] - 1][0]); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Enter') { markText(); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { if (S.noteAt in S.marks) unmark(S.noteAt); else { S.noteAt = null; render(); } e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Escape') { S.noteAt = null; render(); e.preventDefault(); e.stopPropagation(); return; }
      }
      if (S.phase === 'plan' && S.pickAt && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const dn = /^Digit([1-9])$/.exec(e.code || ''), gs = S.pickAt.gs;
        if (dn && gs[+dn[1] - 1] != null) { pickRedo(gs[+dn[1] - 1]); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Enter' || e.code === S.keys.redoTile) { pickRedo(gs[gs.length - 1]); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Escape') { closePick(); e.preventDefault(); e.stopPropagation(); return; }
      }
      if (S.phase === 'plan' && S.playAsk && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const fam = familyOf(plan()).filter((q) => q.steps.length || S.locked), dn = /^Digit([1-9])$/.exec(e.code || '');
        if (dn && fam[+dn[1] - 1]) { pickWay(S.plans.indexOf(fam[+dn[1] - 1])); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Enter') { pickWay(S.active); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Escape') { S.playAsk = false; render(); e.preventDefault(); e.stopPropagation(); return; }
      }
      if (e.key === 'Enter' && S.phase === 'plan' && S.ins && !e.ctrlKey && !e.metaKey && !e.altKey) { endIns(true); e.preventDefault(); e.stopPropagation(); return; }
      if (S.phase === 'plan' && !S.ins && !S.keysOpen && !e.ctrlKey && !e.metaKey && !e.altKey && e.code) {
        const ha = Object.keys(S.hkeys).find((a) => S.hkeys[a] === e.code), hg = ha ? hoverRow() : null;
        if (ha && hg != null && hoverKey(ha, hg, e.shiftKey)) { e.preventDefault(); e.stopPropagation(); return; }
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Escape' && sd) { shelfEnd(); render(); e.preventDefault(); return; }
      if (e.key === 'Escape' && S.mm) { endMoveMode(); e.preventDefault(); return; }
      if (e.key === 'Escape' && S.phase === 'plan' && S.tree) { S.tree = false; render(); e.preventDefault(); return; }
      if (e.key === 'Escape' && S.phase === 'plan' && S.moving) { S.moving = null; render(); e.preventDefault(); return; }
      if (e.key === 'Escape' && boxDrag) { e.preventDefault(); return; }
      if (e.key === 'Escape' && S.phase === 'plan' && (S.open != null || S.pending || S.sel.length)) { const v = S.open != null && S.dry && S.dry.lite; S.open = null; S.pending = null; clearSel(); if (v) dryClose(); else render(); return; }
      if (e.key === 'Escape' && S.boxMode) { setBoxMode(false); e.preventDefault(); return; }
      if (e.key === 'Escape' && S.phase === 'plan' && S.ins) { endIns(false); return; }
      if (e.key === 'Escape' && S.phase === 'plan' && S.dry) { dryClose(); e.preventDefault(); return; }
      const k = e.code, act = Object.keys(S.keys).find((a) => S.keys[a] === k);
      if (!act) return;
      if (act === 'peek') {
        if (S.phase === 'off') return;
        e.preventDefault(); e.stopPropagation();
        if (e.repeat || peekAt != null) return;
        peekAt = performance.now(); peekWas = S.clean;
        if (!S.clean) setClean(true);
        return;
      }
      if (act === 'boxSel') {
        if (S.phase !== 'plan') return;
        e.preventDefault(); e.stopPropagation();
        if (e.repeat || boxHeld) return;
        boxHeld = true; boxKeyAt = performance.now(); boxKeyUsed = false; boxLook();
        return;
      }
      if (act === 'layerReach' || act === 'layerIdle' || act === 'layersPeek') {
        if (S.phase === 'off') return;
        e.preventDefault(); e.stopPropagation();
        if (act !== 'layersPeek') { if (!e.repeat) setLayer(act === 'layerReach' ? 'reach' : 'idle'); return; }
        if (e.repeat || layersPeekOn) return;
        layersPeekOn = true; layerKey = null; drawLayers(); render();
        return;
      }
      if (act === 'plan') { if (S.phase === 'plan') leave(); else if (S.phase === 'off') enterWhenFree(); else if (S.phase === 'play') editPlan(); else return; }
      else if (act === 'auto') { if (S.phase === 'play') doMoves(); else return; }
      else if (S.phase !== 'plan') return;
      else if (act === 'undo') undo();
      else if (act === 'redo') redo();
      else if (act === 'restart') restart();
      else if (act === 'roll') setPolicy('roll');
      else if (act === 'try') startTry();
      else if (act === 'mark') markUnderMouse();
      else if (act === 'note') markUnderMouse();
      else if (act === 'undoEdit') undoChange();
      else if (act === 'overview') { S.tree = !S.tree; render(); }
      else if (act === 'redoEdit') redoChange();
      else if (act === 'group') { if (S.sel.length) makeGroup(S.sel.slice()); else return; }
      else if (act === 'dry') dryOpen();
      else if (act === 'redoTile') { if (S.ins) return; if (!redoOnTile()) toast('Point at a tile with a planned step on the map, then press ' + keyLabel('redoTile')); }
      else if (act === 'dryPlay' || act === 'dryBack' || act === 'dryFwd') { if (!S.dry) return; if (act === 'dryPlay') dryPlay(); else if (act === 'dryBack') dryBack(); else dryFwd(); }
      e.preventDefault(); e.stopPropagation();
    }, true);
    // the clean-view key let go: a short tap switches it, a hold was only a peek
    w.addEventListener('keyup', (e) => {
      if (peekAt == null || e.code !== S.keys.peek) return;
      const held = performance.now() - peekAt;
      peekAt = null;
      setClean(held >= 300 ? peekWas : !peekWas);
      e.preventDefault(); e.stopPropagation();
    }, true);
    w.addEventListener('keyup', (e) => {
      if (!boxHeld || e.code !== S.keys.boxSel) return;
      boxHeld = false;
      if (!boxKeyUsed && performance.now() - boxKeyAt < 300) setBoxMode(!S.boxMode); else boxLook();
      e.preventDefault(); e.stopPropagation();
    }, true);
    w.addEventListener('keyup', (e) => {
      if (!layersPeekOn || e.code !== S.keys.layersPeek) return;
      layersPeekOn = false; layerKey = null; drawLayers(); render();
      e.preventDefault(); e.stopPropagation();
    }, true);
    w.addEventListener('blur', () => { if (peekAt != null) { peekAt = null; setClean(peekWas); } if (layersPeekOn) { layersPeekOn = false; layerKey = null; drawLayers(); render(); } if (boxHeld) { boxHeld = false; boxLook(); } });

    // the game's own Undo and End Turn buttons while planning
    document.addEventListener('click', (e) => {
      if (S.phase !== 'plan') return;
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      if (t.closest('#game-undo')) { e.preventDefault(); e.stopImmediatePropagation(); undo(); }
      else if (t.closest('#game-button')) { e.preventDefault(); e.stopImmediatePropagation(); toast('Leave plan mode before you end your turn'); }
    }, true);
    A.undoHook(() => { if (S.phase !== 'plan') return false; undo(); return true; });

    // the game redraws after every change; a load (server data) during planning
    // may put real units back: replay the plan on top again
    A.redrawHook(() => { layerDirty = true; boardVer++; boardFrame = frameNo; if (S.phase !== 'off') setTimeout(checkTurn, 0); });
    A.loadHook(() => {
      setTimeout(() => { checkTurn(); if (S.phase === 'off') renderBar(); recheckFollow(); }, 0);
    });
    setInterval(() => { checkTurn(); if (S.phase === 'off' && bar) renderBar(); }, 2000);

    // ---- board API (for other scripts, e.g. Grand Plan) ------------------------------
    // Another script can put any board state on the board, run steps on it (for any player) and read the
    // result, inside withBoard(state, fn): synchronous, so nothing is drawn in between; before fn the real
    // board (units, tile owners, the engine's active player) is saved and afterwards always put back.
    // Refused while Plan Mode uses the board itself (planning) or inside another withBoard.
    // Formats: see "Board API" in plan-mode.md. API_VERSION changes when this API changes;
    // STEP_VERSION when the step format changes (a reader should refuse a step with a higher v).
    const API_VERSION = 1, STEP_VERSION = 2, BOARD_VERSION = 1;   // steps v2: + heal, build (v1 steps are still valid)
    const KINDS = ['move', 'retreat', 'attack', 'fix', 'capture', 'heal', 'build'];
    const ONE_TILE = { capture: 1, heal: 1, build: 1 };   // kinds without x2 / y2
    let ext = null;   // the running withBoard session
    const isInt = (n) => Number.isInteger(n);
    function validateStep(st) {
      if (!st || typeof st !== 'object') return { ok: false, why: 'not an object' };
      if (st.v != null && st.v > STEP_VERSION) return { ok: false, why: 'step format v' + st.v + ' is newer than this Plan Mode (v' + STEP_VERSION + ')' };
      if (!KINDS.includes(st.kind)) return { ok: false, why: 'unknown kind ' + st.kind };
      if (!isInt(st.x1) || !isInt(st.y1)) return { ok: false, why: 'x1 / y1 must be whole numbers' };
      if (ONE_TILE[st.kind]) { if (st.x2 != null || st.y2 != null) return { ok: false, why: 'a ' + st.kind + ' has no x2 / y2' }; }
      else if (!isInt(st.x2) || !isInt(st.y2)) return { ok: false, why: 'x2 / y2 must be whole numbers' };
      if (st.pick != null && (typeof st.pick !== 'object' || (st.pick.foe != null && !isInt(st.pick.foe)) || (st.pick.own != null && !isInt(st.pick.own)))) return { ok: false, why: 'pick must be { foe, own } end healths' };
      if (st.kind === 'build' && (!isInt(st.unitId) || (st.tone != null && !isInt(st.tone)))) return { ok: false, why: 'a build needs unitId (and a whole-number tone, if any)' };
      if (!at(st.x1, st.y1) || (!ONE_TILE[st.kind] && !at(st.x2, st.y2))) return { ok: false, why: 'no such tile on this map' };
      return { ok: true, why: null };
    }
    function makeStep(kind, x1, y1, x2, y2, extra) {
      const st = Object.assign({ v: ONE_TILE[kind] && kind !== 'capture' ? 2 : 1, id: newId(), kind, x1, y1, x2: ONE_TILE[kind] ? null : x2, y2: ONE_TILE[kind] ? null : y2 }, extra || {});
      const ck = validateStep(st);
      if (!ck.ok) throw new Error('Plan Mode makeStep: ' + ck.why);
      return st;
    }
    // a unit as plain data (and back)
    function unitOut(c) {
      const d = A.ud(c);
      return { x: A.X(c), y: A.Y(c), unitId: Number(get(d.unit, 'unitId')), title: titleOf(c), player: A.playerIndex(d.player), health: healthOf(c),
        progression: JSON.parse(JSON.stringify(d.progression || [])), tone: d.tone || 0, attackCount: d.attackCount || 0 };
    }
    function readBoard() {
      const units = [], tiles = [];
      for (const c of A.coords()) {
        if (A.has(c)) units.push(unitOut(c));
        const o = A.tileOwner(c);
        if (o != null) tiles.push({ x: A.X(c), y: A.Y(c), player: A.playerIndex(o) });
      }
      const coins = players().map((p, i) => ({ player: i, coin: A.coinOf(p) })).filter((x) => x.coin != null);
      return { v: BOARD_VERSION, units, tiles, coins };
    }
    function loadBoard(state) {
      if (!ext) throw new Error('Plan Mode board: load only inside withBoard');
      if (!state || !Array.isArray(state.units)) throw new Error('Plan Mode board: a state needs units: [...]');
      if (state.v != null && state.v > BOARD_VERSION) throw new Error('Plan Mode board: board format v' + state.v + ' is newer than this Plan Mode');
      const data = [];
      for (const u of state.units) {   // check everything first: a bad state leaves the board as it was
        const c = at(u.x, u.y), unit = A.unitById(u.unitId), pl = A.playerByIndex(u.player);
        if (!c) throw new Error('Plan Mode board: no tile ' + u.x + ',' + u.y);
        if (!unit) throw new Error('Plan Mode board: no unit type ' + u.unitId);
        if (!pl) throw new Error('Plan Mode board: no player ' + u.player);
        data.push([c, { unit, player: pl, health: u.health == null ? Number(get(unit, 'health')) : u.health, progression: JSON.parse(JSON.stringify(u.progression || [])), tone: u.tone || 0, attackCount: u.attackCount || 0 }]);
      }
      for (const c of A.coords()) if (A.has(c)) A.restore(c, {});
      for (const [c, d] of data) A.restore(c, d);
      if (Array.isArray(state.tiles)) {   // given: the complete list of owned tiles
        const own = new Map(state.tiles.map((t) => [t.x + ',' + t.y, t.player]));
        for (const c of A.coords()) { const k = A.X(c) + ',' + A.Y(c); A.setTileOwner(c, own.has(k) && own.get(k) != null ? A.playerByIndex(own.get(k)) : null); }
      }
      if (Array.isArray(state.coins)) for (const x of state.coins) { const p = A.playerByIndex(x.player); if (p && Number.isFinite(x.coin)) A.setCoinOf(p, x.coin); }
      applied = []; A.clearCoordCaches(); atCache.clear();
    }
    const fullSnap = () => ({ units: takeSnapshot(), tiles: new Map(A.coords().map((c) => [c, A.tileOwner(c)])) });
    function putBackFull(sn) {
      putBack(sn.units);
      for (const c of A.coords()) { const o = sn.tiles.get(c); if (A.tileOwner(c) !== o) A.setTileOwner(c, o); }
    }
    function extRunStep(st, opts) {
      if (!ext) throw new Error('Plan Mode board: runStep only inside withBoard');
      const ck = validateStep(st);
      if (!ck.ok) return { ok: false, invalid: ck.why, spare: false, own: null, foe: null, r: null };
      const o = opts || {};
      const rand = typeof o.rand === 'function' ? o.rand : typeof o.rand === 'number' ? rng(o.rand) : null;
      const keepPolicy = S.policy, keepActor = actor, keepActive = A.activePlayer();
      try {
        if (o.policy && POLICIES.some(([k]) => k === o.policy) && o.policy !== 'roll') S.policy = o.policy;
        if (o.player != null) { const p = A.playerByIndex(o.player); if (!p) throw new Error('Plan Mode board: no player ' + o.player); actor = p; A.setActive(p); }
        const out = runStep(st, rand);
        return JSON.parse(JSON.stringify({ ok: !out.invalid, invalid: out.invalid, spare: out.spare, own: out.own, foe: out.foe, r: out.r }));
      } finally { S.policy = keepPolicy; actor = keepActor; if (A.activePlayer() !== keepActive) A.setActive(keepActive); }
    }
    function withBoard(state, fn) {
      if (typeof fn !== 'function') throw new Error('Plan Mode board: withBoard(state, fn)');
      if (ext) throw new Error('Plan Mode board: busy (already inside withBoard)');
      if (S.phase === 'plan') throw new Error('Plan Mode board: busy (Plan Mode is planning on the board)');
      const real = fullSnap(), sel = A.selected(), keepActive = A.activePlayer(), keepApplied = applied;
      ext = { started: Date.now() }; S.sim = true; applied = [];
      const session = {
        load: (st) => loadBoard(st),
        read: () => readBoard(),
        unitAt: (x, y) => { const c = at(x, y); return c && A.has(c) ? unitOut(c) : null; },
        takeSnapshot: () => fullSnap(),
        putBack: (sn) => { putBackFull(sn); applied = []; A.clearCoordCaches(); },
        runStep: (st, opts) => extRunStep(st, opts),
        rebuild: (st, steps, opts) => { if (st) loadBoard(st); applied = []; return (steps || []).map((x) => (x && x.skip ? { ok: true, skipped: true } : extRunStep(x, opts))); },
      };
      try {
        if (state) loadBoard(state);
        return fn(session);
      } finally {
        putBackFull(real); applied = keepApplied; ext = null; S.sim = false; actor = null;
        if (A.activePlayer() !== keepActive) A.setActive(keepActive);
        A.clearCoordCaches(); atCache.clear();
        if (sel) A.select(sel);
      }
    }

    // ---- settings window (settings.user.js), if installed ----------------------
    // v0.24.15: the same settings as the panel's ⚙ card, in the shared window. Plan Mode keeps its own storage keys and
    // save code (ta-plan-mode-opts / -keys2 / -hkeys); without the window the events below go nowhere.
    const settingsDef = {
      id: 'plan-mode', name: 'Plan Mode', version: VERSION,
      description: 'Plan a turn on a virtual board; nothing is sent while planning.',
      options: [
        { type: 'heading', label: 'Planning' },
        { key: 'moveAttack', type: 'bool', label: OPT_NAMES.moveAttack },
        { key: 'attackRetreat', type: 'bool', label: OPT_NAMES.attackRetreat },
        { key: 'healBuild', type: 'bool', label: OPT_NAMES.healBuild },
        { key: 'startPolicy', type: 'choice', label: 'Default outcome at the start of a turn', help: 'The outcome every attack / fix gets unless you pick one, at the start of each turn (the faces in the panel change it for now)',
          choices: POLICIES.map(([value, label]) => ({ value, label })) },
        { key: 'redoMode', type: 'choice', label: 'Redoing a step', help: 'When you redo a step and the same unit has later steps (move 1, attack 3, retreat 18)', choices: REDO_MODES.map(([value, label]) => ({ value, label })), list: true },
        { type: 'heading', label: 'Look' },
        { key: 'layout', type: 'choice', label: 'Layout', help: 'The shelf: the plan as a row of steps under the board; the list: the plan beside it', choices: LAYOUTS.map(([value, label]) => ({ value, label })), list: true },
        { key: 'clickMove', type: 'bool', label: OPT_NAMES.clickMove, when: { key: 'layout', not: 'list' } },
        { key: 'spineTop', type: 'choice', label: 'Spine tops (shelf)', help: 'What shows what a step does: a shape on top of the spine (by unit and action), the small symbol sticker on the unit, or both', choices: SPINE_TOPS.map(([value, label]) => ({ value, label })), list: true, when: { key: 'layout', not: 'list' } },
        { key: 'cleanUnits', type: 'choice', label: 'Units in the clean view', help: 'How your units look while the plan is hidden (the eye)', choices: CLEAN_UNITS.map(([value, label]) => ({ value, label })), list: true },
        { key: 'reactStyle', type: 'choice', label: 'Pop-up for Best / Worst', choices: REACT_STYLES.map(([value, label]) => ({ value, label })), list: true },
        { key: 'labels', type: 'bool', label: OPT_NAMES.labels },
        { key: 'follow', type: 'bool', label: OPT_NAMES.follow },
        { type: 'heading', label: 'Overlays' },
        ...LAYERS.map(([id, opt, name, tip]) => ({ key: opt, type: 'bool', label: name, help: tip })),
        { key: 'reachCounts', type: 'bool', label: 'Numbers where several reach', help: 'On the enemy reach: how many of their ranged units reach that tile (2× … 5×)', when: { key: 'layerReach', is: true } },
        { type: 'heading', label: 'Hotkeys' },
        // only the plan-mode key works everywhere; the others only while planning / playing a plan (their own scope),
        // the dry run's play / back / forward only while its player is open
        ...Object.keys(DEFAULT_KEYS).map((a) => Object.assign({ key: 'keys.' + a, type: 'hotkey', label: KEY_NAMES[a] }, a === 'plan' ? {} : { scope: /^dry(Play|Back|Fwd)$/.test(a) ? 'plan-mode-dry' : 'plan-mode' })),
        { type: 'heading', label: 'While the mouse is on a step' },
        ...Object.keys(DEFAULT_HKEYS).map((a) => ({ key: 'hkeys.' + a, type: 'hotkey', label: HKEY_NAMES[a], scope: 'plan-mode-step' })),
      ],
      // the live values: the options object plus the two key sets (dotted keys 'keys.plan', 'hkeys.hskip')
      get: () => Object.assign({}, OPTS, { keys: S.keys, hkeys: S.hkeys }),
      set(key, value) {
        const m = /^(keys|hkeys)\.(.+)$/.exec(key);
        if (m) {
          const set = m[1] === 'keys' ? S.keys : S.hkeys, a = m[2], v = value || '';
          if (!(a in set)) return;
          if (v) for (const o of Object.keys(set)) if (o !== a && set[o] === v) set[o] = '';   // a key does one thing (per set, like the panel)
          set[a] = v;
          try { localStorage.setItem(m[1] === 'keys' ? KEYS_STORE : HKEYS_STORE, JSON.stringify(set)); } catch (er) { /* ignore */ }
          renderBar(); render();
          return;
        }
        if (!(key in DEFAULT_OPTS)) return;
        OPTS[key] = typeof DEFAULT_OPTS[key] === 'boolean' ? !!value : value;
        saveOpts();
        applyOpt(key);
      },
      reset() {
        Object.assign(OPTS, DEFAULT_OPTS); saveOpts();
        Object.assign(S.keys, DEFAULT_KEYS); Object.assign(S.hkeys, DEFAULT_HKEYS);
        try { localStorage.setItem(KEYS_STORE, JSON.stringify(S.keys)); localStorage.setItem(HKEYS_STORE, JSON.stringify(S.hkeys)); } catch (er) { /* ignore */ }
        setPolicy(OPTS.startPolicy); dockKey = null; hovHide();
        if (S.phase === 'plan') { clearSel(); rebuild(true); persist(); }
        render(); try { A.repaint(); } catch (er) { /* ignore */ }
      },
    };
    // what the panel does after it changes that option
    function applyOpt(key) {
      if (key === 'startPolicy') { setPolicy(OPTS.startPolicy); render(); return; }
      if (key === 'reactStyle') { renderBar(); render(); return; }
      if (key === 'cleanUnits') { renderBar(); render(); try { A.repaint(); } catch (er) { /* ignore */ } return; }
      if (key === 'layerReach' || key === 'layerIdle' || key === 'reachCounts') { layerKey = null; drawLayers(); render(); renderLmenu(); return; }
      if (key === 'layout' || key === 'spineTop') { dockKey = null; hovHide(); render(); return; }
      if (S.phase === 'plan') { clearSel(); rebuild(true); persist(); }
      render();
    }
    const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);

    // ---- console --------------------------------------------------------------
    w.TA = Object.assign(w.TA || {}, {
      planMode: {
        frontend: A.name,
        // for other scripts (Grand Plan): see "Board API" in plan-mode.md
        board: Object.freeze({
          apiVersion: API_VERSION, stepVersion: STEP_VERSION, boardVersion: BOARD_VERSION, kinds: KINDS.slice(),
          busy: () => !!ext || S.phase === 'plan',
          read: () => readBoard(),
          withBoard, validateStep, makeStep,
        }),
        game: g,
        version: VERSION,
        active: () => S.phase === 'plan',
        // attacks planned on the virtual board so far (Action Preview counts them for the wound bonus)
        extraAttacks: () => (S.phase === 'plan' || S.sim ? applied.slice() : []),
        state: () => JSON.parse(JSON.stringify({ phase: S.phase, policy: S.policy, active: S.active, open: S.open, pending: S.pending, ins: S.ins ? { at: S.ins.at, start: S.ins.start } : null, trial: !!S.trial,
          plans: S.plans.map((p) => ({ name: p.name, steps: p.steps.map((st) => Object.assign(bare(st), { r: st.r, invalid: st.invalid })), redo: (p.redo || []).length, hist: (p.hist || []).map((h) => h.label), fut: (p.fut || []).length, gn: p.gn || {}, go: p.go || {}, br: p.br || null })),
          follow: S.follow, moving: S.moving })),
        enter, leave, play, undo, redo, restart, setPolicy, switchPlan, dropPlan, editPlan,
        pick: (i, side, v) => { S.open = i; pickResult(i, side, v); },
        resolve: (how) => resolvePending(how),
        reset: () => { S.resetAsk = true; hardReset(); }, endChecklist, stopPlay, undoChange, redoChange, startMove: (rowsIdx) => { const R = rows(); startMove(rowsIdx.flatMap((g) => (R[g] || []).map((k) => plan().steps[k].id))); }, putAt, retryFrom,
        move: moveStep, remove: removeStep, removeRow, buildsLast, skip: skipRow, redoStep: redoRow, finishRedo: () => endIns(true), cancelRedo: () => endIns(false),
        tryOut: startTry, keep: () => endTry(true), discard: () => endTry(false), rows: () => rows().map((r) => r.slice()), options: () => Object.assign({}, OPTS),
        unitRows: () => (S.unitRows ? [...S.unitRows].sort((a, b) => a - b) : []),
        skipChecklist: skipFollow, correct: (g) => fromChecklist(g, 'fix'), tryOther: (g) => fromChecklist(g, 'branch'), branch: branchRow,
        markUnderMouse, previewReaction, faceKey: myFaceKey, says: () => JSON.parse(JSON.stringify(SAY)), reactionSrc: (ik, type, head) => { const r = reactSrc(ik, type, head); return r ? r.src : null; }, reaction: (ik, type, head) => { const r = RX.get(ik + '|' + type + (head ? '|h' : '')); return r && r !== 'busy' ? { face: r.face, raw: r.raw, w: r.w, h: r.h } : null; }, icons: () => Array.from(ICONS.keys()), summary: () => (S.follow ? JSON.parse(JSON.stringify(playSummary(S.follow))) : null), grade, doMoves, nextMoves: () => nextMoves().length, showNext, showSteps: (list) => showSteps(list, true), setScale, scale: () => uiK(),
        mark: (x, y, text) => { const c = at(x, y); if (!c) return; S.marks[x + ',' + y] = text || ''; S.noteAt = null; persist(); render(); },
        unmark: (x, y) => unmark(x + ',' + y), marks: () => Object.assign({}, S.marks), clearMarks,
        overview: (on) => { if (on !== undefined) { S.tree = !!on; render(); } return S.tree ? { plans: S.plans.length, cards: treeEl ? treeEl.querySelectorAll('.end').length : 0, boxes: treeEl ? treeEl.querySelectorAll('.seg').length : 0, forks: treeEl ? treeEl.querySelectorAll('svg.tl line[stroke-width="5"]').length : 0 } : null; },
        clean: (on) => (on === undefined ? S.clean : setClean(on)),
        // overlays (v0.25): on / off, and what they show right now
        layer: (id, on) => { if (on !== undefined) setLayer(id, on); const L = LAYERS.find((l) => l[0] === id); return L ? !!OPTS[L[1]] : null; },
        layers: () => { layerDirty = true; const d = layerData(); return { src: d.src, idle: d.idle.map((p) => Object.assign({}, p)),
          reach: [...d.per].map(([player, m]) => ({ player, tiles: [...m].map(([k, n]) => { const [x, y] = k.split(',').map(Number); return { x, y, n }; }) })),
          drawn: layersEl ? { fills: layersEl.querySelectorAll('.fill polygon').length, edges: layersEl.querySelectorAll('path.dots').length, zebra: layersEl.querySelectorAll('.zebra polygon[fill^="url"]').length, nums: layersEl.querySelectorAll('text').length } : null }; },
        reachOf: (x, y) => { const d = layerData(); return (d.who.get(x + ',' + y) || []).map((u) => ({ x: u.x, y: u.y, player: u.pi })); },
        litUnits: () => (layersEl ? layersEl.querySelectorAll('.hov polygon.lit').length / 2 : 0),
        layersPeek: (on) => { layersPeekOn = !!on; layerKey = null; drawLayers(); render(); },
        // box select (v0.25.1): mode on / off; the rows a client rectangle picks (and selects them)
        // v0.26: what broke after the last changes, the redo ways
        broke: () => (S.broke ? S.broke.ids.map((id) => { const k = plan().steps.findIndex((x) => x.id === id); return k < 0 ? null : rowOf(k) + 1 + offset(); }).filter((n) => n != null) : []),
        unitNext: () => (S.unitNext ? S.unitNext.ids.slice() : []), redoRowAs: (g, mode) => redoRow(g, mode),
        boxMode: (on) => { if (on !== undefined) setBoxMode(on); return !!S.boxMode; },
        boxSelect: (l, t, r, b, add) => { const gs = boxApply(l, t, r, b, !!add, S.sel.slice()); render(); return gs; },
        dockPos: () => (S.dockPos ? Object.assign({}, S.dockPos) : null), resetDock,
        setOption: (k, v) => { OPTS[k] = typeof v === 'string' ? v : !!v; saveOpts(); if (S.phase === 'plan') { clearSel(); rebuild(true); persist(); } render(); setChanged(); },
        select: (g, how) => selectStep(g, how || 'toggle'), moveSelected: moveSel, removeSelected: removeSel,
        editPlan, makePlanB, applyOrder,
        // the shelf (v0.19): which layout is on, groups, copying
        shelf: () => shelfMode(), group: (rowsIdx) => { const R = rows(); makeGroup(rowsIdx.flatMap((g) => (R[g] || []).map((k) => plan().steps[k].id))); },
        ungroup, toggleGroup, renameGroupTo: (k, name) => { const p = plan(); p.gn = p.gn || {}; p.gn[k] = name; persist(); render(); },
        copyTo: (rowsIdx, to) => { const R = rows(); copySteps(rowsIdx.flatMap((g) => (R[g] || []).map((k) => plan().steps[k].id)), to); },
        branchAt: (row) => branchAt(row), copyRest, ownShelf, planLabel: (i) => planLabel(S.plans[i == null ? S.active : i]),
        // the dry run (v0.21)
        dry: (on) => { if (on !== undefined && !!on !== !!(S.dry && !S.dry.lite)) dryOpen(); return S.dry ? { k: S.dry.k, of: rows().length, playing: S.dry.playing, anim: S.dry.anim, speed: S.dry.speed, rolled: S.dry.rolled, lite: !!S.dry.lite } : null; },
        viewAt: (row) => viewAt(row), hoverRow: () => hoverRow(),
        dryPlay, dryFwd, dryBack, drySeek, drySpeed, dryRoll, dryResults: () => (S.dry ? JSON.parse(JSON.stringify(S.dry.res)) : null),
        moveMode: (on) => { if (on === undefined) return !!S.mm; S.mm = !!on; renderSide(); return S.mm; },
        check: () => (CK.running ? 'running' : JSON.parse(JSON.stringify({ res: currentRes(), sug: CK.sug }))),
      },
    });

    const start = () => { build(); loadMarks(); setTimeout(restore, 300); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ===========================================================================
  // HOOKS: find the game instance on either frontend (same method as the other
  // scripts; chains onto their hooks in any order).
  // ===========================================================================
  let found = false;
  const ours = new WeakSet();
  function foundGame(frontend, game, arg) {
    if (found || !game) return;
    found = true;
    let A;
    try { A = frontend === 'classic' ? classicAdapter(game, arg) : betaAdapter(game); } catch (e) { console.error(TAG, e); return; }
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      let ok = false;
      try { ok = A.ready(); } catch (e) { /* not yet */ }
      if (ok) { clearInterval(t); try { core(A); } catch (e) { console.error(TAG, e); } }
      else if (tries > 1200) { clearInterval(t); console.warn(TAG, 'game did not become ready'); }
    }, 100);
  }
  function wrapClassic(ctor) {
    const p = new Proxy(ctor, {
      construct(target, args, newTarget) {
        const game = Reflect.construct(target, args, newTarget);
        try { foundGame('classic', game, args[0]); } catch (e) { console.error(TAG, e); }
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
      if (d.get.__taPlan || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taPlan = true;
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
    try { marked = !!P.Game.__taPlan; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst, null);
        return inst;
      },
      get(target, k, recv) { return k === '__taPlan' ? true : Reflect.get(target, k, recv); },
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
    foundGame(fn(gm, 'getMap') ? 'classic' : 'beta', gm, null);
  }, 1500));
}

(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taPlanModePage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();
