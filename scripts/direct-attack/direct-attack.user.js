// ==UserScript==
// @name         Tiny Attack - Direct Attack
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/direct-attack/direct-attack.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/direct-attack/direct-attack.user.js
// @description  Move and attack (or fix) in one gesture: with your unit selected, press on the enemy, drag onto the tile you want to attack from and let go. The tiles you can attack from light up around the enemy; the rest of the board dims. Let go on the enemy itself to cancel; a plain click still goes to the game. Uses the game's own clicks, so Plan Mode, Action Preview and the others see a normal move + attack. Classic (view.html) and beta (test.html) frontend.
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
 *   Your unit is selected (your turn). Press the mouse on an enemy unit (or on an
 *   injured unit of your team, if the selected unit can fix it). If the selected unit
 *   can attack it after moving, the script takes over the press:
 *     - every tile it can move to and attack from lights up (the engine's own canMove,
 *       then canAttack / canFix tried from that tile on the board and put back at once),
 *       the tile it stands on too if it can already attack from there;
 *     - drag: the lit tile nearest to the mouse is picked (so pointing past the edge
 *       still picks the outermost tile in that direction);
 *     - let go: the game gets two normal clicks, the picked tile (move) and the enemy
 *       (attack / fix). Nothing else is sent, nothing is changed by hand;
 *     - let go on the enemy itself, or Esc: nothing happens;
 *     - a press without dragging is passed on to the game as a plain click.
 *   If the unit can't attack the enemy at all, or only from where it stands, the press
 *   isn't touched: the game does what it always does.
 *
 *   Plan Mode wraps the game's save(): it catches the move and the attack exactly as
 *   if you had clicked them yourself (one move + attack step).
 *
 *   Settings (console, saved per browser): TA.directAttack.set('maxRing', 2) shows only
 *   tiles up to 2 away from the enemy (default: all the unit's range); .set('fix', false)
 *   turns the fix gesture off.
 *
 * Console: TA.directAttack.options(x1, y1, x2, y2), .run(x1, y1, x2, y2, x, y), .state()
 */

function taDirectAttackPage() {
  'use strict';

  const TAG = '[TA-direct]';
  const VERSION = '1.0.0';
  const STORE = 'ta-direct-attack';
  const DRAG_PX = 6;
  const CANCEL_AWAY = 1.5;   // tile widths from the nearest lit tile: further away = cancel (v0.1.2)
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';

  const copyUnit = (d) => {
    const o = {};
    for (const k in d) o[k] = k === 'progression' && Array.isArray(d[k]) ? d[k].map((s) => (Array.isArray(s) ? s.slice() : s)) : d[k];
    return o;
  };

  // ===========================================================================
  // ADAPTERS (same shape as Plan Mode's, plus a click on a tile)
  // ===========================================================================
  function classicAdapter(g) {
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
      health: (c) => c.getUnitData().health,
      maxHealth: (c) => c.getUnitData().unit.getHealth(),
      selected: () => map().getSelectedCoordinate(),
      canMove: (a, b) => g.canMove(a, b),
      canAttack: (a, b) => g.canAttack(a, b),
      canFix: (a, b) => g.canFix(a, b),
      doMove: (a, b) => g.doMove(a, b),
      removeProg: (c, v) => c.removeUnitProgression(v),
      usable: (c) => c.hasUsableUnitProgression(),
      snap: (c) => copyUnit(c.getUnitData()),
      restore(c, s) { c.clearUnitData(); if (s.unit != null) c.setUnitData(copyUnit(s)); },
      clearCoordCaches() { for (const c of map().getCoordinates()) { if (c.clearMoveableCoordinates) c.clearMoveableCoordinates(); if (c.clearRetreatableCoordinates) c.clearRetreatableCoordinates(); } },
      locked: () => g.getIsLocked(),
      thisPlayer: () => g.getThisPlayer(),
      activePlayer: () => g.getActivePlayer(),
      started: () => g.getStarted(),
      finished: () => g.getFinished(),
      playerColor: (p) => g.getPlayerColor(p),
      board: () => (fn(map(), 'getCanvas') ? map().getCanvas() : null),
      screenRect(c) {
        const cv = this.board();
        const r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, right: r.left + (x + TW * z) * k, bottom: r.top + (y + TH * z) * k };
      },
      // the game's own click handler, as if the tile's centre was clicked
      click(c) {
        const el = document.getElementById('game-map'), cv = this.board();
        if (!el || !fn(el, 'onclick') || !cv) return false;
        const r = this.screenRect(c), b = cv.getBoundingClientRect();
        el.onclick({ offsetX: (r.left + r.right) / 2 - b.left, offsetY: (r.top + r.bottom) / 2 - b.top, target: cv, currentTarget: el, preventDefault() {}, stopPropagation() {} });
        return true;
      },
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
      health: (c) => c.unit.health,
      maxHealth: (c) => c.unit.unit.health,
      selected: () => g.getSelectedCoordinate(),
      canMove: (a, b) => g.canMove(a, b),
      canAttack: (a, b) => g.canAttack(a, b),
      canFix: (a, b) => g.canFix(a, b),
      doMove: (a, b) => g.doMove(a, b),
      removeProg: (c, v) => c.removeUnitProgression(v),
      usable: (c) => c.hasUsableUnitProgression(),
      snap: (c) => copyUnit(c.unit),
      restore(c, s) { c.clearUnit(); if (s.unit != null) c.unit = copyUnit(s); },
      clearCoordCaches() { for (const c of g.coordinate) if (fn(c, 'clearCaches')) c.clearCaches(); },
      locked: () => !!g.isLocked,
      thisPlayer: () => g.thisPlayer,
      activePlayer: () => g.activePlayer,
      started: () => g.started,
      finished: () => g.finished,
      playerColor: (p) => g.getPlayerColor(p),
      board: () => g.canvas,
      screenRect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = (wx) => r.left + (wx - p0.x) * sx * k, toY = (wy) => r.top + (wy - p0.y) * sy * k;
        return { left: toX(c.posX), top: toY(c.posY), right: toX(c.posX + tw), bottom: toY(c.posY + rowH + tw / 4) };
      },
      click(c) { if (!fn(g, 'onClick')) return false; g.onClick(c); return true; },
    };
  }

  // ===========================================================================
  // CORE
  // ===========================================================================
  function core(A) {
    const SET = { maxRing: 99, fix: true };
    try { Object.assign(SET, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { /* ignore */ }
    const saveSet = () => { try { localStorage.setItem(STORE, JSON.stringify(SET)); } catch (e) { /* ignore */ } };

    const myTurn = () => { const me = A.thisPlayer(); return !!(A.started() && !A.finished() && me != null && A.activePlayer() === me); };
    const mine = (c) => A.has(c) && A.ud(c).player === A.thisPlayer();
    const team = (c) => { try { return A.thisPlayer().isTeam(A.ud(c).player); } catch (e) { return mine(c); } };
    const colorOf = (p, fb) => { try { const h = A.playerColor(p).hex; return h.normal || fb; } catch (e) { return fb; } };

    let xyList = null, xyIndex = null;
    function at(x, y) {
      const list = A.coords();
      if (list !== xyList || xyIndex.size !== list.length) {
        xyList = list; xyIndex = new Map();
        for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c);
      }
      return xyIndex.get(x + ',' + y) || null;
    }
    // hex distance (odd rows sit half a tile to the right)
    const cube = (x, y) => [x - (y - (y & 1)) / 2, y];
    function dist(a, b) {
      const p = cube(A.X(a), A.Y(a)), q = cube(A.X(b), A.Y(b)), dx = p[0] - q[0], dz = p[1] - q[1];
      return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz));
    }
    const centre = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    function inHex(r, x, y) {
      const w0 = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = (r.left + r.right) / 2;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
      const dx = Math.abs(x - cx) / (w0 / 2);
      return y >= r.top + k * (1 - dx) && y <= r.bottom - k * (1 - dx);
    }
    function tileAt(x, y) {
      for (const c of A.coords()) if (inHex(A.screenRect(c), x, y)) return c;
      return null;
    }

    // ---- where the selected unit can attack (or fix) the target from ---------------
    // Every tile it can move to is tried on the board: the engine's own doMove, then
    // canAttack / canFix from there, and the board is put back at once (nothing is drawn
    // in between). Its own tile counts if it can already act from there.
    function optionsFor(sel, tgt, kind) {
      const can = kind === 'fix' ? (a, b) => A.canFix(a, b) : (a, b) => A.canAttack(a, b);
      const out = [];
      try { if (can(sel, tgt)) out.push({ c: sel, stay: true, d: dist(sel, tgt) }); } catch (e) { /* ignore */ }
      const cand = [];
      for (const c of A.coords()) {
        if (c === sel || c === tgt || A.has(c)) continue;
        if (dist(c, tgt) > SET.maxRing) continue;
        try { if (A.canMove(sel, c)) cand.push(c); } catch (e) { /* ignore */ }
      }
      if (cand.length) {
        const s0 = A.snap(sel);
        try {
          for (const c of cand) {
            const s1 = A.snap(c);
            try {
              A.doMove(sel, c);
              A.removeProg(c, 'move');
              if (A.has(c) && can(c, tgt)) out.push({ c, stay: false, d: dist(c, tgt) });
            } catch (e) { /* not this tile */ }
            finally { A.restore(c, s1); A.restore(sel, s0); }
          }
        } finally { A.clearCoordCaches(); }
      }
      return out;
    }

    // ---- the gesture --------------------------------------------------------------
    let D = null;            // { sel, tgt, kind, opts, x0, y0, x, y, moved, pick }
    let swallowClick = 0;    // time until which the next click is swallowed (the one after our press)
    let last = null;         // the last gesture's result (console / tests)

    function start(e) {
      // a new press: anything left over from the last gesture no longer applies (a click always follows its own press)
      if (!D) { waitUp = false; swallowClick = 0; }
      if (D || e.button !== 0 || e.isPrimary === false) return;
      const cv = A.board();
      if (!cv || (e.target !== cv && !(cv.contains && cv.contains(e.target)))) return;
      if (!myTurn() || A.locked()) return;
      const sel = A.selected();
      if (!sel || !mine(sel) || !A.usable(sel)) return;
      const tgt = tileAt(e.clientX, e.clientY);
      if (!tgt || tgt === sel || !A.has(tgt)) return;
      let kind = null;
      if (!team(tgt)) kind = 'attack';
      else if (SET.fix && A.health(tgt) < A.maxHealth(tgt)) kind = 'fix';
      if (!kind) return;
      const opts = optionsFor(sel, tgt, kind);
      // nothing to choose: the game's own click does it (or says no)
      if (!opts.length || (opts.length === 1 && opts[0].stay)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      D = { sel, tgt, kind, opts, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, pick: null };
      draw();
    }
    function pickAt(x, y) {
      if (inHex(A.screenRect(D.tgt), x, y)) return null;
      let best = null, bd = Infinity;
      for (const o of D.opts) { const [cx, cy] = centre(A.screenRect(o.c)); const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = o; } }
      // dragged well away from every lit tile (more than CANCEL_AWAY tile widths from the nearest one's centre): cancel
      const r = A.screenRect(D.tgt), tw = r.right - r.left;
      return bd > tw * CANCEL_AWAY ? null : best;
    }
    function move(e) {
      if (!D) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.buttons & 2) { cancel(); noMenu = performance.now() + 1500; return; }
      D.x = e.clientX; D.y = e.clientY;
      if (!D.moved && Math.hypot(D.x - D.x0, D.y - D.y0) > DRAG_PX) D.moved = true;
      if (D.moved) D.pick = pickAt(D.x, D.y);
      draw();
    }
    function end(e) {
      // cancelled (Esc / right button) while the left button was still held: this release and its click are ours too
      if (!D && waitUp) { waitUp = false; e.preventDefault(); e.stopImmediatePropagation(); swallowClick = performance.now() + 400; return; }
      if (!D) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const g = D; D = null; draw();
      swallowClick = performance.now() + 400;
      if (!g.moved) { last = { what: 'click' }; A.click(g.tgt); return; }
      if (!g.pick) { last = { what: 'cancel' }; return; }
      run(g.sel, g.tgt, g.pick);
    }
    let waitUp = false;
    function cancel() { if (!D) return; D = null; waitUp = true; last = { what: 'cancel' }; swallowClick = performance.now() + 400; draw(); }
    // two normal clicks: the tile (move), then the target (attack / fix)
    function run(sel, tgt, o) {
      const tx = A.X(tgt), ty = A.Y(tgt);
      if (!o.stay) {
        if (A.locked()) { last = { what: 'locked' }; return false; }
        A.click(o.c);
        if (!A.has(o.c) || A.selected() !== o.c) { last = { what: 'move failed', x: A.X(o.c), y: A.Y(o.c) }; return false; }
      }
      if (A.locked()) { last = { what: 'locked after move' }; return false; }
      A.click(at(tx, ty));
      last = { what: o.stay ? 'act' : 'move+act', kind: o.stay ? null : 'move', x: A.X(o.c), y: A.Y(o.c), tx, ty };
      return true;
    }

    const opt = { capture: true, passive: false };
    w.addEventListener('pointerdown', start, opt);
    w.addEventListener('pointermove', move, opt);
    w.addEventListener('pointerup', end, opt);
    w.addEventListener('pointercancel', () => cancel(), opt);
    // right-click while dragging: cancel, and no browser menu
    let noMenu = 0;
    w.addEventListener('contextmenu', (e) => {
      if (!D && performance.now() > noMenu) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (D) { cancel(); noMenu = performance.now() + 1500; }
    }, opt);
    // the press's own mouse/touch events and the click after it don't reach the game
    for (const t of ['mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend']) {
      w.addEventListener(t, (e) => { if (D) { e.preventDefault(); e.stopImmediatePropagation(); } }, opt);
    }
    w.addEventListener('click', (e) => { if (performance.now() < swallowClick) { swallowClick = 0; e.preventDefault(); e.stopImmediatePropagation(); } }, opt);
    w.addEventListener('keydown', (e) => { if (D && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel(); } }, true);
    w.addEventListener('blur', () => cancel());

    // ---- drawing: the lit tiles, the rest dimmed ---------------------------------------
    let svg = null;
    const NS = 'http://www.w3.org/2000/svg';
    function build() {
      svg = document.createElementNS(NS, 'svg');
      svg.id = 'ta-da';
      svg.setAttribute('style', 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483000;display:none;overflow:visible');
      svg.setAttribute('preserveAspectRatio', 'none');
      document.body.appendChild(svg);
    }
    const hexPts = (r, s) => {
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, k = (r.bottom - r.top) * 16 / 68;
      return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]
        .map(([x, y]) => [cx + (x - cx) * s, cy + (y - cy) * s]);
    };
    const ptsStr = (p) => p.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
    const pathOf = (p) => 'M' + p.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L') + 'Z';
    // the part of the board you can see: the canvas cut to every scrolling / clipping box around it
    // (classic: #game-map scrolls sideways when zoomed in; v0.1.2)
    function visibleBox(cv) {
      const r = cv.getBoundingClientRect();
      let l = r.left, t = r.top, rr = r.right, bb = r.bottom;
      for (let n = cv.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (!/(auto|scroll|hidden|clip)/.test(cs.overflowX + ' ' + cs.overflowY)) continue;
        const q = n.getBoundingClientRect();
        l = Math.max(l, q.left + n.clientLeft); t = Math.max(t, q.top + n.clientTop);
        rr = Math.min(rr, q.left + n.clientLeft + n.clientWidth); bb = Math.min(bb, q.top + n.clientTop + n.clientHeight);
      }
      return { left: l, top: t, right: Math.max(l, rr), bottom: Math.max(t, bb), width: Math.max(0, rr - l), height: Math.max(0, bb - t) };
    }
    function draw() {
      if (!svg) return;
      if (!D) { svg.style.display = 'none'; svg.innerHTML = ''; return; }
      const cv = A.board(), b = visibleBox(cv);
      // sized to the visible area WITHOUT scrollbars (100vw includes the scrollbar: the drawing got stretched and
      // shifted off the tiles, v0.1.2); 1 svg unit = 1 css px, and everything is shifted by where the svg really sits
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      svg.style.width = vw + 'px'; svg.style.height = vh + 'px';
      svg.setAttribute('width', vw); svg.setAttribute('height', vh);
      svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      svg.style.display = 'block';
      const sr = svg.getBoundingClientRect(), ox = -sr.left, oy = -sr.top;
      const rt = A.screenRect(D.tgt), tw = rt.right - rt.left, sw = Math.max(1.5, tw / 28);
      const col = colorOf(A.thisPlayer(), '#35b9ff');
      // the dim layer with a hole per lit tile and the target
      let holes = pathOf(hexPts(rt, 1));
      for (const o of D.opts) holes += pathOf(hexPts(A.screenRect(o.c), 1));
      let out = `<defs><clipPath id="ta-da-clip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath>` +
        `<marker id="ta-da-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fff" stroke="#111" stroke-width="1.4"/></marker></defs>` +
        `<g transform="translate(${ox} ${oy})"><g clip-path="url(#ta-da-clip)"><path fill-rule="evenodd" fill="rgba(8,12,20,0.5)" d="M${b.left} ${b.top}H${b.right}V${b.bottom}H${b.left}Z${holes}"/>`;
      for (const o of D.opts) {
        const r = A.screenRect(o.c), on = D.pick === o;
        // no outlines (v0.1.1): the lit tiles are the holes in the dim layer, lightly filled; the picked one in your colour
        out += `<polygon points="${ptsStr(hexPts(r, 1))}" fill="${on ? col : '#fff'}" fill-opacity="${on ? 0.55 : 0.14}"/>`;
      }
      const cancelOn = D.moved && !D.pick;
      if (cancelOn) out += `<polygon points="${ptsStr(hexPts(rt, 1))}" fill="rgba(0,0,0,0.5)"/>`;
      if (D.pick) {
        const [ax, ay] = centre(A.screenRect(D.sel)), [px, py] = centre(A.screenRect(D.pick.c)), [ex, ey] = centre(rt);
        if (!D.pick.stay) out += `<line x1="${ax}" y1="${ay}" x2="${px}" y2="${py}" stroke="#111" stroke-opacity=".6" stroke-width="${(sw * 2.4).toFixed(1)}" stroke-linecap="round" stroke-dasharray="${(sw * 0.6).toFixed(1)} ${(sw * 3.4).toFixed(1)}"/>` +
          `<line x1="${ax}" y1="${ay}" x2="${px}" y2="${py}" stroke="${col}" stroke-width="${(sw * 1.3).toFixed(1)}" stroke-linecap="round" stroke-dasharray="${(sw * 0.6).toFixed(1)} ${(sw * 3.4).toFixed(1)}"/>`;
        const dx = ex - px, dy = ey - py, L = Math.hypot(dx, dy) || 1, cut = tw * 0.26;
        const sx = px + dx / L * cut, sy = py + dy / L * cut, tx = ex - dx / L * cut * 1.3, ty = ey - dy / L * cut * 1.3;
        const dash = D.kind === 'fix' || D.pick.d > 1 ? ` stroke-dasharray="${(sw * 2.2).toFixed(1)} ${(sw * 1.6).toFixed(1)}"` : '';
        out += `<line x1="${sx}" y1="${sy}" x2="${tx}" y2="${ty}" stroke="#111" stroke-width="${(sw * 2.6).toFixed(1)}" stroke-linecap="round"/>` +
          `<line x1="${sx}" y1="${sy}" x2="${tx}" y2="${ty}" stroke="#fff" stroke-width="${(sw * 1.3).toFixed(1)}" stroke-linecap="round"${dash} marker-end="url(#ta-da-head)"/>`;
      }
      out += '</g></g>';
      svg.innerHTML = out;
      svg.style.display = 'block';
    }
    function loop() { try { if (D) draw(); } catch (e) { /* keep looping */ } requestAnimationFrame(loop); }

    // ---- console --------------------------------------------------------------
    const P = (c) => ({ x: A.X(c), y: A.Y(c) });
    w.TA = Object.assign(w.TA || {}, {
      directAttack: {
        version: VERSION,
        frontend: A.name,
        game: A.game,
        settings: SET,
        set(k, v) { SET[k] = v; saveSet(); return Object.assign({}, SET); },
        reset() { SET.maxRing = 99; SET.fix = true; saveSet(); },
        // where the unit on x1,y1 can attack (or fix) the unit on x2,y2 from
        options(x1, y1, x2, y2) {
          const a = at(x1, y1), b = at(x2, y2);
          if (!a || !b || !A.has(a) || !A.has(b)) return [];
          return optionsFor(a, b, team(b) ? 'fix' : 'attack').map((o) => Object.assign(P(o.c), { stay: o.stay, d: o.d }));
        },
        // move the unit on x1,y1 to x,y and attack (or fix) x2,y2, like the gesture (the unit must be selected)
        run(x1, y1, x2, y2, x, y) {
          const a = at(x1, y1), b = at(x2, y2), c = at(x, y);
          if (!a || !b || !c) return false;
          return run(a, b, { c, stay: c === a, d: dist(c, b) });
        },
        state: () => ({ dragging: !!D, pick: D && D.pick ? Object.assign(P(D.pick.c), { stay: D.pick.stay, d: D.pick.d }) : null,
          options: D ? D.opts.map((o) => Object.assign(P(o.c), { stay: o.stay, d: o.d })) : null, kind: D ? D.kind : null, last }),
      },
    });

    const startUi = () => { build(); requestAnimationFrame(loop); };
    if (document.body) startUi(); else document.addEventListener('DOMContentLoaded', startUi);
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ===========================================================================
  // HOOKS: find the game instance on either frontend (same method as the other
  // scripts; chains onto their hooks in any order).
  // ===========================================================================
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
      if (ok) { clearInterval(t); try { core(A); } catch (e) { console.error(TAG, e); } }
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
      if (d.get.__taDirect || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taDirect = true;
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
    const Ph = w.Phaser;
    if (!Ph || !Ph.Game) return;
    let marked = false;
    try { marked = !!Ph.Game.__taDirect; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = Ph.Game;
    Ph.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taDirect' ? true : Reflect.get(target, k, recv); },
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

(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taDirectAttackPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();