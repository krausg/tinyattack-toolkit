// ==UserScript==
// @name         Tiny Attack - Mini-map
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/mini-map/mini-map.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/mini-map/mini-map.user.js
// @description  A floating mini-map of the whole board: click or drag on it to move the game view there (also to the edges when zoomed in). It sits see-through in a corner with a narrow strip of icons you choose; every tool is in its … menu: terrain / control view, players as colour dots, unit filter, next unit with moves, next empty base, bookmarks, overlay groups, and overlays you can combine: army strength per hex (all players or enemies only), front lines, your empty bases, attacks per hex, attack lines, moves, unit trails, builds, captures, your units this turn (counted since your last turn or one round back). A history slider shows the board rounds back (replayed from the game's log, nothing fetched): the last 5 rounds one by one, before that every 5th round. Bases and units are drawn as symbols like Time-lapse's (building type, land / water / air, weight, support role) when the map is big enough to read them. Hover an icon for the details; ⤢ makes the map as big as the screen. It keeps its size when you zoom the page. Move it by its title bar, resize it from its free corner; it remembers everything. Read only, nothing is sent. Joins the Settings window (settings.user.js) when it is installed. Works on the classic (view.html) and the beta (test.html) frontend.
// @author       you
// @match        https://www.tinyattack.com/game/view.html?*
// @match        https://www.tinyattack.com/game/test.html?*
// @match        https://tinyattack.com/game/view.html?*
// @match        https://tinyattack.com/game/test.html?*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * What it does
 * ------------
 *   A floating window with a mini-map of the whole board, in a corner of the
 *   screen. The white box on it is the part of the board you see.
 *     click on the map      the game view glides there
 *     drag on the map       the view follows the mouse
 *   (Zoomed in with a pinch, the zoomed-in screen moves too, so every edge can
 *   be reached.) It's see-through (setting) until the mouse is on it.
 *
 *   Icon strip beside the map (on the side away from the screen corner): the
 *   tools you chose; the … at its end lists all of them (pin = in the strip).
 *   Hover an icon for a card with the details:
 *     layer          terrain (tile colours) / control (who owns which base)
 *     colour dots    the players (white ring: you); click to hide / show one
 *     filter         unit filter: Air / Land / Water or single unit types
 *     next unit      your next unit with moves (your turn); badge = how many
 *     next base      your next empty base; badge = how many
 *     bookmark       saved views, up to 9 per map
 *     groups         saved sets of overlays: click = on together, again = off
 *     overlays       click on / off, several at once: army strength per hex
 *                    (strongest side's colour; all players or enemies only),
 *                    front lines, your empty bases; and only while there are
 *                    any: attacks per hex, attack lines, moves, builds,
 *                    captures; on your turn: your units this turn (used grey,
 *                    untouched ringed, miners at work left out).
 *   Attacks / moves / builds count since your last turn, or one round back
 *   (gear card).
 *     history        a slider under the map: the board at the end of an
 *                    earlier round (the last 5 one by one, before that every
 *                    5th round), tinted and labelled; overlays use that board,
 *                    attacks / moves / builds show that round's. Replayed from
 *                    the log already in the page.
 *     unit trails    overlay: each unit's path over the last 5 rounds up to the
 *                    round shown, older parts fainter, x = lost there.
 *   Symbols (when the map is big enough, e.g. the big size; "plain" in the gear
 *   card): bases like Time-lapse's (pyramid = land base, terraced pit = mine,
 *   plane / anchor, else a shape), units: circle land, diamond water, triangle
 *   air, dot = heavy, hollow = stealth, medic / miner / engineer icons. The
 *   layer icon's card has the legend.
 *
 *   Window: drag the title bar to move it; it snaps to the nearest corner.
 *   Resize from the grip in the map's free corner. ⤢ = as big as the screen
 *   allows (⤢ or Esc = back). × tucks it into a "Map" tab at the screen edge.
 *   Zoom the page (Ctrl/Cmd +/- or pinch): the window stays as big as it was on
 *   the screen; the white box shrinks as you zoom in. Everything is remembered
 *   (per browser; bookmarks per map).
 *
 *   No hotkeys (on purpose, for now; Esc only leaves the big size). Read only.
 *   Console: TA.miniMap.state(), .jump(x, y), .tip('units'), .max(), .history(r), .show()
 */

function taMiniMapPage() {
  'use strict';

  const TAG = '[TA-mini-map]';
  const VERSION = '1.0.0';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';
  const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // read a property on either frontend: classic getX(), beta x
  const get = (o, k) => {
    if (!o) return undefined;
    const g = 'get' + k[0].toUpperCase() + k.slice(1);
    try { if (typeof o[g] === 'function') return o[g](); } catch (e) { /* ignore */ }
    return o[k];
  };

  // world units: the classic canvas at zoom 1 (tiles 64 x 68, rows 52 apart,
  // odd rows shifted half a tile right); both engines place tiles like this
  const TW = 64, TH = 68, ROW = 52;
  const tileX = (x, y) => TW * x + (y & 1) * TW / 2;
  const tileY = (y) => ROW * y;

  // ---------------------------------------------------------------------------
  // adapters
  // ---------------------------------------------------------------------------
  function classicAdapter(g) {
    const map = () => g.getMap();
    const A = {
      name: 'classic', game: g,
      ready: () => !!(map() && map().getCoordinates && map().getCoordinates().length && fn(map(), 'getCanvas') && map().getCanvas() && fn(g, 'getPlayerCount')),
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(), Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      td: (c) => c.getTileData(),
      me: () => g.getThisPlayer(),
      active: () => g.getActivePlayer(),
      players: () => { const out = []; for (let i = 0; i < g.getPlayerCount(); i++) out.push(g.getPlayerByIndex(i)); return out; },
      index: (p) => g.getPlayerIndex(p),
      units: () => map().getUnit(),
      finished: () => !!safe(() => g.getFinished(), false),
      mapId: () => safe(() => map().getMapId(), null),
      locked: () => !!safe(() => g.getIsLocked(), false),
      turnLog: () => { const o = log.fetchObj; if (!o || !o.game || !o.game.data) return null; const k = o.game.key.indexOf('turn'); return k < 0 ? null : o.game.data[0][k]; },
      tileImage: (tile) => safe(() => tile.getImage(null, tile.getSkinId()), null),
      board: () => map().getCanvas(),
      // visible part of the board in world units
      view() {
        const cv = A.board(), b = boardBox(cv);
        if (!b) return null;
        const r = cv.getBoundingClientRect(), k = (r.width / cv.width) * map().getZoom();
        return { x0: (b.left - r.left) / k, y0: (b.top - r.top) / k, x1: (b.right - r.left) / k, y1: (b.bottom - r.top) / k };
      },
      // the canvas has fixed pixels: scroll its containers (and the page) so the
      // point ends up in the middle of what's visible
      panTo(wx, wy, smooth) {
        const cv = A.board(), r = cv.getBoundingClientRect(), k = (r.width / cv.width) * map().getZoom();
        const sx = r.left + wx * k, sy = r.top + wy * k;
        scrollIntoCenter(cv, { left: sx, right: sx, top: sy, bottom: sy }, smooth);
      },
      select(c) {
        if (A.locked()) return false;
        map().setSelectedCoordinate(c);
        safe(() => g.updateUnitStats(c)); safe(() => g.updateTileStats(c));
        safe(() => g.redraw());
        return true;
      },
    };
    return A;
  }

  function betaAdapter(g) {
    let f = 1, measured = false;
    // the beta's world may use another tile size: measure it from the tile positions
    function measure() {
      if (measured) return;
      const c = g.coordinate.find((q) => q.x > 0 && q.posX !== undefined);
      if (c) { const tw = c.posX / (c.x + (c.y % 2) / 2); if (tw > 0) f = tw / TW; }
      measured = true;
    }
    const scene = () => g.mainScene;
    const cam = () => g.mainScene.cameras.main;
    const A = {
      name: 'beta', game: g,
      ready: () => !!(g.mainScene && g.mainScene.cameras && g.mainScene.cameras.main && g.coordinate && g.coordinate.length && g.coordinate[0].posX !== undefined && Array.isArray(g.player)),
      coords: () => g.coordinate,
      X: (c) => c.x, Y: (c) => c.y,
      has: (c) => (fn(c, 'hasUnit') ? c.hasUnit() : !!c.unit),
      ud: (c) => c.unit,
      td: (c) => c.tile,
      me: () => g.thisPlayer,
      active: () => g.activePlayer,
      players: () => g.player.slice(),
      index: (p) => g.getPlayerIndex(p),
      units: () => g.unit,
      finished: () => !!g.finished,
      mapId: () => safe(() => g._map.mapId, null),
      locked: () => !!safe(() => g.isLocked, false),
      turnLog: () => safe(() => g.turn, null),
      tileImage: (tile) => safe(() => g.textures.get('skin-' + tile.skinId + '-0').getSourceImage(), null),
      board: () => g.canvas,
      view() {
        measure();
        const v = cam().worldView;
        if (!v || !(v.width > 0)) return null;
        // only the part of the canvas that's on the screen (pinch zoom, scrolled page)
        let a0 = 0, b0 = 0, a1 = 1, b1 = 1;
        const cv = g.canvas, r = cv && cv.getBoundingClientRect(), b = cv && boardBox(cv);
        if (r && b && r.width > 0 && r.height > 0) { a0 = (b.left - r.left) / r.width; a1 = (b.right - r.left) / r.width; b0 = (b.top - r.top) / r.height; b1 = (b.bottom - r.top) / r.height; }
        return { x0: (v.x + v.width * a0) / f, y0: (v.y + v.height * b0) / f, x1: (v.x + v.width * a1) / f, y1: (v.y + v.height * b1) / f };
      },
      // Phaser camera: glide (or jump) its centre to the point; then, if the page is zoomed in
      // (pinch) or scrolled, move what you see to where the point lands on the canvas
      panTo(wx, wy, smooth) {
        measure();
        const s = scene(), cm = cam(), X = wx * f, Y = wy * f;
        if (fn(s, 'pan')) s.pan(X, Y, smooth ? 300 : 0);
        else cm.centerOn(X, Y);
        const cv = g.canvas, r = cv && cv.getBoundingClientRect();
        if (!r || !(r.width > 0) || !(cm.width > 0)) return;
        // where the camera will end up: its centre kept inside its bounds
        const z = cm.zoom || 1, ww = cm.width / z, wh = cm.height / z, B = safe(() => cm.getBounds(), null);
        let ccx = X, ccy = Y;
        if (B && cm.useBounds !== false && B.width > 0) {
          ccx = B.width <= ww ? B.x + B.width / 2 : Math.max(B.x + ww / 2, Math.min(B.x + B.width - ww / 2, X));
          ccy = B.height <= wh ? B.y + B.height / 2 : Math.max(B.y + wh / 2, Math.min(B.y + B.height - wh / 2, Y));
        }
        const sx = r.width / cm.width, sy = r.height / cm.height;
        showAt(r.left + (cm.x + (X - (ccx - ww / 2)) * z) * sx, r.top + (cm.y + (Y - (ccy - wh / 2)) * z) * sy, smooth);
      },
      select(c) {
        if (A.locked()) return false;
        g.setSelectedCoordinate(c);
        safe(() => g.interface.updateUnitStats(c)); safe(() => g.interface.updateTileStats(c));
        safe(() => g.changed());
        return true;
      },
    };
    return A;
  }

  // what's on the screen, in layout-viewport coordinates (a pinch zoom shows only a part of it)
  function visible() {
    const v = w.visualViewport, de = document.documentElement;
    if (v && v.width > 0) return { l: v.offsetLeft, t: v.offsetTop, r: v.offsetLeft + v.width, b: v.offsetTop + v.height };
    return { l: 0, t: 0, r: de.clientWidth, b: de.clientHeight };
  }
  // the visible part of an element: its rect ∩ every clipping container ∩ window
  function boardBox(el) {
    const r = el.getBoundingClientRect(), V = visible();
    const b = { left: Math.max(r.left, V.l), top: Math.max(r.top, V.t), right: Math.min(r.right, V.r), bottom: Math.min(r.bottom, V.b) };
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const q = p.getBoundingClientRect(), L = q.left + p.clientLeft, T = q.top + p.clientTop;
      b.left = Math.max(b.left, L); b.top = Math.max(b.top, T);
      b.right = Math.min(b.right, L + p.clientWidth); b.bottom = Math.min(b.bottom, T + p.clientHeight);
    }
    return b.right > b.left && b.bottom > b.top ? b : null;
  }
  // scroll every scrollable container of el (innermost first) so that rect ends up in the
  // middle of it, then the page AND the zoomed-in screen (pinch) so it's in the middle of
  // what you see. window.scrollBy alone can't move a pinch-zoomed view; scrollIntoView can.
  function scrollIntoCenter(el, rect, smooth) {
    const cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    let dx = 0, dy = 0;
    const de = document.documentElement;
    for (let p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
      const s = getComputedStyle(p);
      const sxOk = /(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth;
      const syOk = /(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight;
      if (!sxOk && !syOk) continue;
      const b = p.getBoundingClientRect();
      // the container's own box, clipped to the page (not to the zoomed-in part: that moves next)
      const l = Math.max(b.left, -w.scrollX), r = Math.min(b.left + p.clientWidth, de.scrollWidth - w.scrollX);
      const t = Math.max(b.top, -w.scrollY), bo = Math.min(b.top + p.clientHeight, de.scrollHeight - w.scrollY);
      const ddx = sxOk ? cx - dx - (l + r) / 2 : 0, ddy = syOk ? cy - dy - (t + bo) / 2 : 0;
      const bx = p.scrollLeft, by = p.scrollTop;
      p.scrollLeft = bx + ddx; p.scrollTop = by + ddy;
      dx += p.scrollLeft - bx; dy += p.scrollTop - by;
    }
    showAt(cx - dx, cy - dy, smooth);
  }
  // bring a point (client coordinates) to the middle of what's on the screen: page scroll and
  // the pinch-zoomed view, via a 1 px anchor and scrollIntoView
  let anchorEl = null, anchorT = 0;
  function showAt(x, y, smooth) {
    const V = visible();
    if (Math.abs(x - (V.l + V.r) / 2) < 2 && Math.abs(y - (V.t + V.b) / 2) < 2) return;
    if (!anchorEl) {
      anchorEl = document.createElement('div');
      anchorEl.id = 'ta-mm-anchor';
      anchorEl.setAttribute('aria-hidden', 'true');
      anchorEl.style.cssText = 'position:absolute;width:1px;height:1px;pointer-events:none;visibility:hidden;left:0;top:0;';
    }
    document.body.appendChild(anchorEl);
    anchorEl.style.left = '0px'; anchorEl.style.top = '0px';
    const r0 = anchorEl.getBoundingClientRect();
    anchorEl.style.left = (x - r0.left) + 'px'; anchorEl.style.top = (y - r0.top) + 'px';
    try { anchorEl.scrollIntoView({ block: 'center', inline: 'center', behavior: smooth ? 'smooth' : 'auto' }); }
    catch (e) { w.scrollBy({ left: x - (V.l + V.r) / 2, top: y - (V.t + V.b) / 2 }); }
    clearTimeout(anchorT);
    anchorT = setTimeout(() => { if (anchorEl) anchorEl.remove(); }, 1500);
  }

  // ---------------------------------------------------------------------------
  // core
  // ---------------------------------------------------------------------------
  function core(A) {
    const g = A.game;
    const SKEY = 'ta-mini-map';
    // the settings with a default (the Settings window's Reset puts the real settings among them back)
    const DEFAULTS = { corner: 'br', dx: 16, dy: 16, width: 300, layer: 'terrain', opacity: 0.85, docked: false, dpr: 0, since: 'mine', strEnemies: false, strStyle: 'soft', symbols: 'symbols', histN: 5 };
    const S = Object.assign({}, DEFAULTS, safe(() => JSON.parse(w.localStorage.getItem(SKEY) || '{}'), {}));
    // v0.5: several overlays at once (was one: S.highlight), saved groups of them
    if (!Array.isArray(S.hl)) S.hl = S.highlight && S.highlight !== 'none' ? [S.highlight] : [];
    delete S.highlight;
    if (!Array.isArray(S.groups)) S.groups = [];
    const save = () => safe(() => w.localStorage.setItem(SKEY, JSON.stringify(S)));
    // the Settings window (settings.user.js), if open, shows a change made in our own cards
    const told = () => document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'mini-map' } }));
    const mapKey = () => 'ta-mini-map-bm:' + (A.mapId() || ('n' + A.coords().length));
    let marks = safe(() => JSON.parse(w.localStorage.getItem(mapKey()) || '[]'), []);
    if (!Array.isArray(marks)) marks = [];
    const saveMarks = () => safe(() => w.localStorage.setItem(mapKey(), JSON.stringify(marks)));
    const hidden = new Set(); // player indices hidden on the mini-map (this page only)
    // unit filter (this page only): groups by the unit's type, optional single types
    const GROUPS = ['Air', 'Land', 'Water'];
    const filt = { groups: new Set(GROUPS), types: new Set() };
    const filtered = () => filt.groups.size < GROUPS.length || filt.types.size > 0;
    const unitOk = (u) => { const id = get(u, 'unitId'); if (filt.types.size) return filt.types.has(id); const t = get(u, 'type'); return !GROUPS.includes(t) || filt.groups.has(t); };
    const CAPTURE_UNIT = 11;
    const isCapturing = (u) => get(u, 'unitId') === CAPTURE_UNIT || /captur/i.test(get(u, 'title') || '');
    if (!(S.histN > 0)) S.histN = 5;

    // The history slider shows the board as it was at the end of an earlier round (`past`).
    // Everything that reads the board goes through A.has / A.ud / A.td, so in the past view
    // those answer from the replayed board instead of the live one.
    let past = null; // { round, back, key, has, ud, td, since }
    const live = { has: A.has, ud: A.ud, td: A.td };
    const cIndex = new Map();
    A.coords().forEach((c, i) => cIndex.set(c, i));
    const pi = (c) => cIndex.get(c);
    A.has = (c) => { const i = past ? pi(c) : undefined; return i === undefined ? live.has(c) : past.has[i] === 1; };
    A.ud = (c) => { const i = past ? pi(c) : undefined; return i === undefined ? live.ud(c) : past.ud[i]; };
    A.td = (c) => { const i = past ? pi(c) : undefined; return i === undefined ? live.td(c) : past.td[i]; };

    // ---- board geometry --------------------------------------------------------
    let geo = null; // { ox, oy, W, H }
    function measureBoard() {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of A.coords()) {
        const x = A.X(c), y = A.Y(c), px = tileX(x, y), py = tileY(y);
        if (px < x0) x0 = px; if (py < y0) y0 = py;
        if (px + TW > x1) x1 = px + TW; if (py + TH > y1) y1 = py + TH;
      }
      geo = { ox: x0, oy: y0, W: x1 - x0, H: y1 - y0 };
    }
    measureBoard();
    const centre = (c) => [tileX(A.X(c), A.Y(c)) + TW / 2, tileY(A.Y(c)) + TH / 2];

    // ---- players, colours ----------------------------------------------------
    const FALLBACK = { normal: '#999999', lightest: '#d7d7d7', lighter: '#b8b8b8', darker: '#7b7b7b', darkest: '#4d4d4d' };
    const colOf = (p) => Object.assign({}, FALLBACK, safe(() => g.getPlayerColor(p).hex, null) || {});
    const meIdx = () => { const m = A.me(); return m ? safe(() => A.index(m), -1) : -1; };
    const myTurn = () => { const m = A.me(); return !past && !!m && m === A.active() && !A.finished(); };
    const friend = (p, q) => !!p && !!q && (p === q || safe(() => p.isTeam(q), false));
    let xy = null, xyList = null;
    const at = (x, y) => {
      const list = A.coords();
      if (list !== xyList || !xy || xy.size !== list.length) { xyList = list; xy = new Map(); for (const c of list) xy.set(A.X(c) + ',' + A.Y(c), c); }
      return xy.get(x + ',' + y) || null;
    };

    // ---- tile colours: the average of the tile type's sprite, else a guess ---
    const GUESS = [
      [/deep/i, '#2c5f99'], [/water|sea|ocean|lake|river/i, '#3f7fc4'], [/lava|magma/i, '#d4562a'],
      [/mountain|rock|cliff/i, '#9a9178'], [/forest|wood|jungle|tree/i, '#3f7a3a'], [/sand|desert|beach/i, '#d8c27a'],
      [/snow|ice/i, '#dde7ee'], [/swamp|marsh/i, '#5d6e45'], [/road|bridge/i, '#a39a86'], [/hill/i, '#8faa5a'],
      [/grass|plain|field|meadow/i, '#78ad4f'], [/city|town|base|factory|port|airport|mine|hospital|tower/i, '#9aa1a8'],
    ];
    const hex2 = (n) => n.toString(16).padStart(2, '0');
    const mix = (a, b, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const A1 = p(a), B1 = p(b); return '#' + A1.map((v, i) => hex2(Math.round(v + (B1[i] - v) * t))).join(''); };
    const tcCache = new Map();
    function tileColour(tile) {
      const id = get(tile, 'tileId');
      if (tcCache.has(id)) return tcCache.get(id);
      const title = get(tile, 'title') || '';
      let col = null;
      const img = A.tileImage(tile);
      if (img && (img.naturalWidth || img.width)) {
        try {
          const cv = document.createElement('canvas'); cv.width = 32; cv.height = 34;
          const x = cv.getContext('2d', { willReadFrequently: true });
          x.drawImage(img, 0, 0, 32, 34);
          const d = x.getImageData(0, 0, 32, 34).data;
          let r = 0, gg = 0, b = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) continue; r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
          if (n > 20) col = '#' + hex2(Math.round(r / n)) + hex2(Math.round(gg / n)) + hex2(Math.round(b / n));
        } catch (e) { /* not readable: guess */ }
      }
      if (!col) { const m = GUESS.find(([re]) => re.test(title)); col = m ? m[1] : '#8a8f88'; }
      // mountains towards khaki, like Time-lapse (their sprite reads green)
      if (/mountain|peak|cliff/i.test(title)) col = mix(col, '#aa9f7e', 0.65);
      // remember only real sprite colours (the sprite may load later)
      if (img && (img.naturalWidth || img.width)) tcCache.set(id, col);
      return col;
    }
    const isWater = (tile) => /water|sea|ocean|lake|river/i.test(get(tile, 'title') || '');
    const isBase = (tile) => !!get(tile, 'isPlayer');

    // can any unit be built on this tile type (a base you can use)
    const spawnCache = new Map();
    function spawnable(tile) {
      const id = get(tile, 'tileId');
      if (!spawnCache.has(id)) spawnCache.set(id, !!safe(() => A.units().some((u) => { const tu = u.getTileUnitByTile(tile); return tu && tu.isSpawn; }), false));
      return spawnCache.get(id);
    }

    // ---- the action log: what the others did since my last turn ---------------
    const LONG = { move: 'm', retreat: 'r', build: 'b', capture: 'c', heal: 'h', attack: 'a', fix: 'f' };
    const norm = (a) => {
      if (!Array.isArray(a) || !a.length) return null;
      if (a[0] && a[0].length > 1) return LONG[a[0]] && Array.isArray(a[1]) ? [LONG[a[0]]].concat(a[1]) : null;
      return a;
    };
    // { list: [{ p, a }], label } or null. The range starts right after my last
    // finished turn (spectators: one round back from the player to move) and runs
    // up to now; the player to move hasn't sent anything yet.
    let sinceKey = null, sinceVal = null;
    function sinceLastTurn() {
      if (past) return past.since;
      const key = sig + '|' + S.since;
      if (sinceKey === key) return sinceVal;
      sinceKey = key; sinceVal = sinceRaw();
      return sinceVal;
    }
    function sinceRaw() {
      const T = A.turnLog();
      if (!Array.isArray(T) || !T.length) return null;
      const R = T.length, me = meIdx(), fin = A.finished();
      const act = safe(() => A.index(A.active()), -1);
      // setting "one round back" (and spectators): from the same point one round earlier, everyone
      const round = S.since === 'round' || me < 0;
      let si, sj, label;
      if (!round) { si = fin || act > me ? R - 1 : R - 2; sj = me + 1; label = `since your turn in round ${si + 1}`; }
      else if (fin || act < 0) { si = R - 1; sj = 0; label = 'over the last round'; }
      else { si = R - 2; sj = act; label = 'over the last round'; }
      if (si < 0) { si = 0; sj = 0; label = 'since the start'; }
      const list = [];
      for (let i = si; i < R; i++) {
        const turns = T[i] || [];
        for (let j = i === si ? sj : 0; j < turns.length; j++) {
          if (!fin && i === R - 1 && act >= 0 && j >= act) break;
          if (j === me && !round) continue;
          for (const a0 of turns[j] || []) { const a = norm(a0); if (a) list.push({ p: j, a }); }
        }
      }
      return { list, label };
    }


    // ---- history: the board at the end of earlier rounds, replayed from the log ----------
    // The server keeps no board per round, only the starting board (`initial`) and every
    // action since (`turn[round][player][action]`), both already in the page. The replay
    // follows the engines' rules (the same code as Player Stats and Time-lapse, checked
    // against the server): turn start = tile health (a unit lava takes to 0 dies), the
    // actions, turn end = finished captures become bases. While replaying, every unit gets a
    // track (its path) for the trails overlay.
    function readLog() {
      const T = A.turnLog();
      const initial = A.name === 'classic' ? log.args && log.args.initial : safe(() => g.initial, null);
      if (!initial || !initial.key || !Array.isArray(T) || !T.length) return null;
      const coords = A.coords().map((c) => { const t = live.td(c).tile; return { x: A.X(c), y: A.Y(c), tileId: get(t, 'tileId'), isPlayer: !!get(t, 'isPlayer') }; });
      const units = new Map();
      for (const u of safe(() => A.units(), []) || []) {
        const tus = safe(() => (fn(u, 'getTileUnit') ? u.getTileUnit() : u.tileUnit), []) || [];
        units.set(get(u, 'unitId'), { obj: u, health: get(u, 'health') || 0, coin: get(u, 'coin') || 0, recoil: safe(() => get(u, 'recoil'), 0) || 0,
          tile: new Map(tus.map((tu) => [get(tu.tile, 'tileId'), { health: tu.health || 0, heal: tu.heal || 0 }])) });
      }
      return { initial, turn: T, coords, units, P: A.players().length };
    }
    const rowsOf = (t) => t.data.map((r) => { const o = {}; t.key.forEach((k, i) => { o[k] = r[i]; }); return o; });
    function makeBoard(m) {
      const N = m.coords.length, index = new Map();
      m.coords.forEach((c, i) => index.set(c.x + ',' + c.y, i));
      const B = { N, r: 0, owner: new Int16Array(N).fill(-1), uid: new Array(N).fill(null), up: new Array(N).fill(null), uh: new Array(N).fill(null), tid: new Int32Array(N).fill(-1), tracks: [] };
      B.at = (x, y) => { const i = index.get(x + ',' + y); return i === undefined ? -1 : i; };
      // a unit leaving the board ends its track there (lost); moves hand the track on first
      B.clear = (i) => { if (B.tid[i] >= 0) { B.tracks[B.tid[i]].dead = B.r; B.tid[i] = -1; } B.uid[i] = null; B.up[i] = null; B.uh[i] = null; };
      B.track = (i) => { if (B.tid[i] >= 0) B.tracks[B.tid[i]].dead = B.r; B.tid[i] = B.tracks.length; B.tracks.push({ p: B.up[i], uid: B.uid[i], pts: [i], rs: [B.r], dead: null }); };
      B.has = (i) => i >= 0 && B.uid[i] != null;
      B.ring = (i) => { const c = m.coords[i]; return RING[Math.abs(c.y % 2)].map(([dx, dy]) => B.at(c.x + dx, c.y + dy)); };
      B.max = (i) => { const u = m.units.get(B.uid[i]); return u ? u.health : 0; };
      B.tu = (i) => { const u = m.units.get(B.uid[i]); return u ? u.tile.get(m.coords[i].tileId) : undefined; };
      // the engine's damage rule: a unit survives only with more health than the damage
      B.hurt = (i, d) => { if (!B.has(i) || !(d > 0)) return; if (B.uh[i] > d) B.uh[i] -= d; else B.clear(i); };
      for (const r of rowsOf(m.initial)) {
        const i = B.at(r.x, r.y);
        if (i < 0) continue;
        if (r.tilePlayer != null) B.owner[i] = r.tilePlayer - 1;
        if (r.unitPlayer != null) {
          const u = m.units.get(r.unitId);
          B.uid[i] = r.unitId; B.up[i] = r.unitPlayer - 1; B.uh[i] = r.unitHealth != null ? r.unitHealth : (u ? u.health : null);
          B.track(i);
        }
      }
      return B;
    }
    function turnStart(B, p) {
      for (let i = 0; i < B.N; i++) {
        if (!B.has(i) || B.up[i] !== p) continue;
        const tu = B.tu(i);
        if (tu) B.uh[i] = Math.min(B.max(i), B.uh[i] + tu.health);
        if (B.uh[i] != null && B.uh[i] <= 0) B.clear(i); // lava: the server removes it
      }
    }
    function applyAction(m, B, a) {
      a = norm(a);
      if (!a) return;
      const k = a[0];
      if (k === 'm' || k === 'r') {
        const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
        if (i < 0 || j < 0 || i === j) return;
        const t = B.tid[i];
        if (B.tid[j] >= 0) B.tracks[B.tid[j]].dead = B.r;
        B.tid[i] = -1; B.tid[j] = t;
        B.uid[j] = B.uid[i]; B.up[j] = B.up[i]; B.uh[j] = B.uh[i]; B.clear(i);
        if (t >= 0) { B.tracks[t].pts.push(j); B.tracks[t].rs.push(B.r); }
      } else if (k === 'b') {
        const i = B.at(a[1], a[2]), u = m.units.get(a[3]);
        if (i < 0) return;
        B.uid[i] = a[3]; B.up[i] = B.owner[i] >= 0 ? B.owner[i] : null; B.uh[i] = u ? u.health : null;
        B.track(i);
      } else if (k === 'c') {
        const i = B.at(a[1], a[2]);
        if (i >= 0) B.uid[i] = CAPTURE_UNIT;
      } else if (k === 'h') {
        const i = B.at(a[1], a[2]);
        if (!B.has(i)) return;
        const tu = B.tu(i);
        if (tu) B.uh[i] = Math.min(B.uh[i] + tu.heal, B.max(i));
      } else if (k === 'a') {
        const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
        if (i < 0 || j < 0) return;
        const atk = a[5], back = a[6], sp1 = a[7], sp2 = a[8];
        if (sp1 != null && sp1.length) B.ring(j).forEach((n, s2) => B.hurt(n, sp1[s2]));
        if (sp2 != null && sp2.length) B.ring(i).forEach((n, s2) => B.hurt(n, sp2[s2]));
        if (back !== null && back > 0) B.hurt(i, back);
        if (atk !== null && atk > 0) B.hurt(j, atk);
        const rec = (n) => { const u = m.units.get(B.uid[n]); return u ? u.recoil : 0; };
        if (B.has(i) && rec(i) > 0) B.hurt(i, rec(i));
        if (back > 0 && B.has(j) && rec(j) > 0) B.hurt(j, rec(j));
      } else if (k === 'f') {
        const j = B.at(a[3], a[4]);
        if (B.has(j)) B.uh[j] = Math.min(B.max(j), B.uh[j] + a[5]);
      }
    }
    function turnEnd(m, B, p, actions) {
      for (let i = 0; i < B.N; i++) {
        if (B.uid[i] !== CAPTURE_UNIT || B.up[i] !== p) continue;
        const c = m.coords[i];
        if (actions.some((a) => { a = norm(a); return a && a[0] === 'c' && a[1] === c.x && a[2] === c.y; })) continue;
        B.owner[i] = p;
        if (B.tid[i] >= 0) { B.tracks[B.tid[i]].took = B.r; B.tid[i] = -1; } // the capturer becomes the base
        B.clear(i);
      }
    }
    // the slider's stops (round numbers; the board at the end of that round): the last N rounds
    // one by one, before that every 5th round and round 1. After them comes "now".
    function stopRounds(R, N) {
      const out = [], f0 = Math.max(1, R - N);
      if (f0 > 1) { out.push(1); for (let r = 5; r < f0; r += 5) out.push(r); }
      for (let r = f0; r < R; r++) out.push(r);
      return out;
    }
    // one replay of the whole log: a snapshot at every stop, and every unit's track. Cached
    // until the log or the number of single steps changes.
    let histKey = null, histVal = null;
    function histData() {
      const T = A.turnLog();
      if (!Array.isArray(T) || !T.length) return null;
      let n = 0;
      for (const r of T) for (const q of r || []) n += (q || []).length;
      const act = safe(() => A.index(A.active()), -1), fin = A.finished();
      const key = [T.length, n, act, fin, S.histN, A.name === 'classic' ? !!log.args : 1].join(':');
      if (key === histKey) return histVal;
      histKey = key;
      const t0 = performance.now();
      const m = safe(readLog, null);
      if (!m) { histVal = null; return null; }
      const R = T.length, stops = stopRounds(R, S.histN), want = new Set(stops), snaps = new Map();
      const B = makeBoard(m);
      for (let i = 0; i < R; i++) {
        B.r = i + 1;
        const round = T[i] || [];
        for (let j = 0; j < round.length && j < m.P; j++) {
          if (!fin && i === R - 1 && act >= 0 && j >= act) break; // the player to move hasn't sent anything yet
          const actions = round[j] || [];
          turnStart(B, j);
          for (const a of actions) applyAction(m, B, a);
          turnEnd(m, B, j, actions);
        }
        if (want.has(i + 1)) snaps.set(i + 1, { owner: B.owner.slice(), uid: B.uid.slice(), up: B.up.slice(), uh: B.uh.slice() });
      }
      histVal = { key, R, stops, snaps, tracks: B.tracks, m, T, ms: +(performance.now() - t0).toFixed(1) };
      return histVal;
    }
    // the past view of round r (null: now); unit types by id, the capturing unit may not be in the rules list
    let histRound = null;
    function unitObj(m, id) {
      const u = m.units.get(id);
      return u ? u.obj : { unitId: id, title: id === CAPTURE_UNIT ? 'Capturing' : 'Unit ' + id, coin: 0, health: 1, type: 'Land' };
    }
    function applyPast() {
      const H = histRound == null ? null : histData();
      if (!H || !H.stops.length) { histRound = null; past = null; return; }
      if (!H.snaps.has(histRound)) histRound = H.stops.reduce((b, r) => (Math.abs(r - histRound) < Math.abs(b - histRound) ? r : b), H.stops[0]);
      const key = histRound + '@' + H.key;
      if (past && past.key === key) return;
      const sn = H.snaps.get(histRound), players = A.players(), list = A.coords(), N = list.length;
      const has = new Uint8Array(N), ud = new Array(N), td = new Array(N);
      for (let i = 0; i < N; i++) {
        const tile = live.td(list[i]).tile, o = sn.owner[i];
        td[i] = { player: o >= 0 ? players[o] || null : null, tile };
        if (sn.uid[i] != null && sn.up[i] != null) { has[i] = 1; ud[i] = { player: players[sn.up[i]] || null, unit: unitObj(H.m, sn.uid[i]), health: sn.uh[i], progression: null }; }
      }
      const acts = [];
      (H.T[histRound - 1] || []).forEach((q, p) => { for (const a0 of q || []) { const a = norm(a0); if (a) acts.push({ p, a }); } });
      past = { round: histRound, back: H.R - histRound, key, has, ud, td, since: { list: acts, label: `in round ${histRound}` } };
    }

    // ---- reading the board ---------------------------------------------------
    // a cheap fingerprint of everything drawn, to notice changes
    function signature() {
      let h = 0;
      const players = A.players(), sel = safe(() => (A.name === 'classic' ? g.getMap().getSelectedCoordinate() : g.getSelectedCoordinate()), null);
      for (const c of A.coords()) {
        const td = A.td(c);
        let v = td && td.player ? players.indexOf(td.player) + 2 : 1;
        if (A.has(c)) { const d = A.ud(c); v = v * 977 + (players.indexOf(d.player) + 2) * 131 + (d.health | 0) * 7 + (Array.isArray(d.progression) ? d.progression.length : 0) + (get(d.unit, 'unitId') | 0) * 3001; }
        h = (h * 31 + v) | 0;
      }
      const T = A.turnLog();
      return (past ? 'P' + past.key + ':' : '') + h + ':' + (Array.isArray(T) ? T.length + '.' + T.reduce((n, r) => n + (r || []).reduce((m, p) => m + (p || []).length, 0), 0) : '-') + ':' + safe(() => A.index(A.active()), -1) + ':' + (sel ? A.X(sel) + ',' + A.Y(sel) : '');
    }
    // my units with something left to do (only asked on my turn, cached per board)
    let usableKey = null, usableSet = new Set();
    function usable() {
      const k = sig;
      if (k === usableKey) return usableSet;
      usableKey = k; usableSet = new Set();
      if (!myTurn()) return usableSet;
      const me = A.me();
      for (const c of A.coords()) if (A.has(c) && A.ud(c).player === me && safe(() => c.hasUsableUnitProgression(), false)) usableSet.add(c);
      return usableSet;
    }
    // my units on my turn: used = fewer steps left than the unit type starts a turn with
    // (moved, attacked, retreated, built this turn); fresh = not touched yet; parked = untouched
    // miners (units that earn coins) on a tile where they earn (mine, mountains): left out
    let touchedKey = null, touchedVal = { used: [], fresh: [], parked: [] };
    // v0.7.2: also a miner (a unit type that earns coins on some tile) on hills or a mine tile by
    // name, even where the rules give it no coins there (hills, mine buildings on some maps)
    const MINE_TILE = /hill|mine|mining|mountain|quarry|\bore\b|gold/i;
    const minerCache = new Map();
    const isMiner = (u) => {
      const id = get(u, 'unitId');
      if (!minerCache.has(id)) minerCache.set(id, /\bminer/i.test(get(u, 'title') || '') ||
        !!safe(() => ((fn(u, 'getTileUnit') ? u.getTileUnit() : u.tileUnit) || []).some((tu) => tu && tu.coin > 0), false));
      return minerCache.get(id);
    };
    const earning = (d, td) => !!safe(() => {
      const tu = d.unit.getTileUnitByTile(td.tile);
      if (tu && tu.coin > 0) return true;
      return isMiner(d.unit) && MINE_TILE.test(get(td.tile, 'title') || '');
    }, false);
    function touched() {
      if (touchedKey === sig) return touchedVal;
      touchedKey = sig; touchedVal = { used: [], fresh: [], parked: [] };
      if (!myTurn()) return touchedVal;
      const me = A.me();
      for (const c of A.coords()) {
        if (!A.has(c)) continue;
        const d = A.ud(c);
        if (d.player !== me) continue;
        const full = safe(() => get(d.unit, 'progression'), null), now = d.progression;
        const used = Array.isArray(full) && Array.isArray(now) && now.length < full.length;
        (used ? touchedVal.used : earning(d, A.td(c)) ? touchedVal.parked : touchedVal.fresh).push(c);
      }
      return touchedVal;
    }
    function freeBases() {
      const me = A.me(), out = [];
      if (!me) return out;
      for (const c of A.coords()) { const td = A.td(c); if (td && td.player === me && isBase(td.tile) && !A.has(c) && spawnable(td.tile)) out.push(c); }
      return out;
    }
    // units capturing a base right now
    function captures() {
      const out = [];
      for (const c of A.coords()) { if (A.has(c) && isCapturing(A.ud(c).unit)) out.push(c); }
      return out;
    }
    // front lines: every tile goes to the side whose units or bases are closest (hex steps,
    // up to 8); a tile two sides reach at the same distance is contested (-2). Teammates are one side.
    const RING = [
      [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], // even rows (the engines' getSiblingMatrix order)
      [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]],   // odd rows
    ];
    const ringOf = (c) => RING[Math.abs(A.Y(c) % 2)].map(([dx, dy]) => at(A.X(c) + dx, A.Y(c) + dy));
    let terrKey = null, terrVal = null;
    function territory() {
      const key = sig + '|' + [...hidden].join();
      if (key === terrKey && terrVal) return terrVal;
      const list = A.coords(), N = list.length, players = A.players(), index = new Map();
      list.forEach((c, i) => index.set(c, i));
      // one side per team: the first player of that team
      const side = players.map((p, i) => { for (let j = 0; j < i; j++) if (friend(p, players[j])) return j; return i; });
      const owner = new Int16Array(N).fill(-1), dist = new Int16Array(N).fill(32767), queue = [];
      const seed = (i, p) => { if (p < 0 || hidden.has(p)) return; const s2 = side[p]; if (dist[i] === 0 && owner[i] !== s2) owner[i] = -2; else if (dist[i] !== 0) { dist[i] = 0; owner[i] = s2; queue.push(i); } };
      list.forEach((c, i) => {
        if (A.has(c)) seed(i, players.indexOf(A.ud(c).player));
        const td = A.td(c);
        if (td && td.player && isBase(td.tile)) seed(i, players.indexOf(td.player));
      });
      for (let q = 0; q < queue.length; q++) {
        const i = queue[q];
        if (owner[i] === -2 || dist[i] >= 8) continue;
        for (const n of ringOf(list[i])) {
          if (!n) continue;
          const j = index.get(n);
          if (dist[j] === 32767) { dist[j] = dist[i] + 1; owner[j] = owner[i]; queue.push(j); }
          else if (dist[j] === dist[i] + 1 && owner[j] !== owner[i] && owner[j] !== -2) owner[j] = -2;
        }
      }
      terrKey = key; terrVal = { owner, index, side };
      return terrVal;
    }
    function baseCounts() {
      const players = A.players(), n = players.map(() => 0);
      for (const c of A.coords()) { const td = A.td(c); if (td && td.player && isBase(td.tile)) { const i = players.indexOf(td.player); if (i >= 0) n[i]++; } }
      return n;
    }

    // ---- style -----------------------------------------------------------------
    function addStyle() {
      if (document.getElementById('ta-mm-style')) return;
      const s = document.createElement('style');
      s.id = 'ta-mm-style';
      s.textContent = `
        #ta-mm { position: fixed; left: 0; top: 0; transform-origin: 0 0; z-index: 10030; display: flex; flex-direction: column; color: #e9ecef; border-radius: 10px;
          overflow: hidden; background: rgba(13,19,27,.6); box-shadow: 0 8px 28px rgba(0,0,0,.4); outline: 1px solid rgba(255,255,255,.18);
          font: 12px/1.35 "Open Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; user-select: none; -webkit-user-select: none;
          backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); transition: opacity .2s ease; }
        #ta-mm *, #ta-mm-pop * { box-sizing: border-box; }
        #ta-mm .h { display: flex; align-items: center; gap: 3px; height: 26px; padding: 0 2px 0 8px; background: rgba(0,0,0,.3); cursor: move; flex: none; }
        #ta-mm .h b { color: #fff; font-size: 12px; margin-right: 3px; white-space: nowrap; }
        #ta-mm .h .sp { flex: 1; }
        #ta-mm .ib { width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; border: 0; background: none; border-radius: 4px;
          color: #dee2e6; cursor: pointer; padding: 0; flex: none; }
        #ta-mm .ib:hover { background: rgba(255,255,255,.14); color: #fff; }
        #ta-mm .flt { flex: 0 1 auto; min-width: 0; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 7px; border-radius: 999px;
          background: #ffd43b; color: #212529; font-size: 10px; font-weight: 700; }
        #ta-mm .flt[hidden] { display: none; }
        #ta-mm .b { display: flex; flex-direction: row; }
        #ta-mm.a-l .b { flex-direction: row-reverse; }
        #ta-mm .strip { display: grid; grid-auto-flow: column; grid-auto-columns: 24px; gap: 2px; padding: 3px; align-content: start; flex: none; background: rgba(0,0,0,.2); }
        #ta-mm .si { position: relative; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 0; border-radius: 5px;
          background: none; color: #dee2e6; cursor: pointer; padding: 0; }
        #ta-mm .si:hover, #ta-mm .si:focus-visible { background: rgba(255,255,255,.15); color: #fff; outline: none; }
        #ta-mm .si.on { background: #f8f9fa; color: #212529; }
        #ta-mm .si.warn { color: #ffd43b; }
        #ta-mm .si.dis { opacity: .35; cursor: default; }
        #ta-mm .si.dis:hover { background: none; }
        #ta-mm .si svg { display: block; }
        #ta-mm .bd { position: absolute; right: -3px; bottom: -3px; min-width: 13px; height: 12px; padding: 0 2px; border-radius: 6px; background: #343a40; color: #fff;
          font: 700 8px/12px system-ui, sans-serif; text-align: center; box-shadow: 0 0 0 1px rgba(255,255,255,.3); pointer-events: none; }
        #ta-mm .si.on .bd { background: #f60a13; box-shadow: none; }
        #ta-mm .pl { display: grid; grid-template-columns: repeat(2, 10px); grid-auto-rows: 10px; gap: 2px; place-content: center; width: 24px; height: 24px; }
        #ta-mm .dot { width: 10px; height: 10px; border-radius: 50%; padding: 0; border: 1.5px solid var(--d); background: var(--c); cursor: pointer; }
        #ta-mm .dot.off { background: transparent; border-color: var(--c); opacity: .75; }
        #ta-mm .dot.me { box-shadow: 0 0 0 1.5px #fff; }
        #ta-mm .dot:hover { transform: scale(1.25); }
        #ta-mm .mw { position: relative; flex: none; overflow: hidden; cursor: crosshair; touch-action: none; }
        #ta-mm canvas { display: block; width: 100%; height: 100%; }
        #ta-mm .vp { position: absolute; border: 2px solid #fff; border-radius: 2px; box-shadow: 0 0 0 1px rgba(0,0,0,.65); pointer-events: none; }
        #ta-mm .pin { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: #fff; color: #212529; border: 2px solid #212529;
          font: 700 9px/12px system-ui, sans-serif; text-align: center; pointer-events: none; }
        #ta-mm .ping { position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #000;
          pointer-events: none; animation: ta-mm-ping 1.1s ease-out forwards; }
        @keyframes ta-mm-ping { from { transform: scale(1.8); opacity: 1; } to { transform: scale(.5); opacity: 0; } }
        #ta-mm .grip { position: absolute; width: 18px; height: 18px; z-index: 2; background: rgba(13,19,27,.55); }
        #ta-mm .grip svg { position: absolute; inset: 3px; opacity: .85; }
        #ta-mm.a-r.a-b .grip { left: 0; top: 0; cursor: nwse-resize; border-radius: 0 0 6px 0; }
        #ta-mm.a-l.a-b .grip { right: 0; top: 0; cursor: nesw-resize; border-radius: 0 0 0 6px; }
        #ta-mm.a-r.a-t .grip { left: 0; bottom: 0; cursor: nesw-resize; border-radius: 0 6px 0 0; }
        #ta-mm.a-l.a-t .grip { right: 0; bottom: 0; cursor: nwse-resize; border-radius: 6px 0 0 0; }
        #ta-mm.a-r.a-b .grip svg { transform: rotate(180deg); }
        #ta-mm.a-l.a-b .grip svg { transform: rotate(270deg); }
        #ta-mm.a-r.a-t .grip svg { transform: rotate(90deg); }
        #ta-mm.dragging, #ta-mm.dragging * { cursor: grabbing !important; }
        #ta-mm.max { z-index: 10040; box-shadow: 0 12px 48px rgba(0,0,0,.6); background: rgba(13,19,27,.94); }
        #ta-mm.max .grip { display: none; }
        #ta-mm.max .h { cursor: default; }
        #ta-mm .hb { display: flex; align-items: center; gap: 3px; height: 28px; padding: 0 5px 0 3px; background: rgba(0,0,0,.32); flex: none; }
        #ta-mm .hb[hidden] { display: none; }
        #ta-mm .hb .ib { width: 20px; height: 20px; font: 700 15px/1 system-ui, sans-serif; }
        #ta-mm .hb .ib:disabled { opacity: .3; cursor: default; background: none; }
        #ta-mm .hr { position: relative; flex: 1; min-width: 40px; height: 22px; }
        #ta-mm .hr input { position: absolute; left: 0; top: 0; width: 100%; height: 22px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
        #ta-mm .hr input:focus-visible { outline: 1px solid rgba(255,255,255,.5); border-radius: 4px; }
        #ta-mm .hr input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: rgba(255,255,255,.25); }
        #ta-mm .hr input::-moz-range-track { height: 4px; border-radius: 2px; background: rgba(255,255,255,.25); }
        #ta-mm .hr input::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 2px #212529; }
        #ta-mm .hr input::-moz-range-thumb { width: 10px; height: 10px; border-radius: 50%; background: #fff; border: 2px solid #212529; }
        #ta-mm.past .hr input::-webkit-slider-thumb { background: #ffb703; }
        #ta-mm.past .hr input::-moz-range-thumb { background: #ffb703; }
        #ta-mm .ticks { position: absolute; left: 6px; right: 6px; top: 15px; height: 5px; pointer-events: none; }
        #ta-mm .ticks i { position: absolute; top: 0; width: 1px; height: 3px; margin-left: -.5px; background: rgba(255,255,255,.4); }
        #ta-mm .ticks i.c { height: 5px; width: 2px; margin-left: -1px; background: rgba(255,255,255,.7); }
        #ta-mm .hlab { flex: none; min-width: 58px; height: 20px; border: 0; border-radius: 999px; padding: 0 7px; background: rgba(255,255,255,.12); color: #dee2e6;
          font: 700 11px/20px "Open Sans", system-ui, sans-serif; text-align: center; white-space: nowrap; cursor: default; }
        #ta-mm.past .hlab { background: #ffb703; color: #212529; cursor: pointer; }
        #ta-mm .pastfx { position: absolute; inset: 0; display: none; pointer-events: none; border: 2px solid #ffb703; background: rgba(255,183,3,.07); border-radius: 2px; }
        #ta-mm .plab { position: absolute; left: 50%; top: 5px; transform: translateX(-50%); display: none; padding: 0 9px; border-radius: 999px; background: #ffb703; color: #212529;
          font: 700 11px/18px "Open Sans", system-ui, sans-serif; white-space: nowrap; pointer-events: none; box-shadow: 0 1px 4px rgba(0,0,0,.4); }
        #ta-mm.past .pastfx, #ta-mm.past .plab { display: block; }
        #ta-mm.past canvas { filter: sepia(.25) saturate(.9); }
        #ta-mm-pop .tl.big { max-height: 380px; }
        #ta-mm-pop .lg.sym { display: grid; grid-template-columns: 1fr 1fr; gap: 1px 8px; margin-top: 5px; }
        #ta-mm-pop .lg.sym b { grid-column: 1 / -1; color: #fff; font-size: 11px; margin-top: 3px; }
        #ta-mm-pop .sy { display: flex; align-items: center; gap: 5px; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #ta-mm-pop .sy img { flex: none; }
        #ta-mm-pop .r.mi { padding: 0 2px 0 0; gap: 2px; }
        #ta-mm-pop .r.mi:hover { background: none; }
        #ta-mm-pop .mb { display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; border: 0; background: none; color: inherit; font: inherit; padding: 2px 5px;
          border-radius: 4px; cursor: pointer; text-align: left; min-height: 22px; }
        #ta-mm-pop .mb:hover { background: rgba(255,255,255,.1); }
        #ta-mm-pop .mb svg { flex: none; }
        #ta-mm-pop .r.mi.on .mb { background: rgba(255,255,255,.18); color: #fff; font-weight: 700; }
        #ta-mm-pop .r.mi.dis .mb { opacity: .45; }
        #ta-mm-pop .pinb { width: 22px; height: 22px; border: 0; background: none; color: #6c757d; border-radius: 4px; cursor: pointer; padding: 0; flex: none;
          display: inline-flex; align-items: center; justify-content: center; }
        #ta-mm-pop .pinb:hover { background: rgba(255,255,255,.12); color: #fff; }
        #ta-mm-pop .pinb.on { color: #ffd43b; }
        #ta-mm-pop .gi { display: inline-flex; gap: 1px; color: #adb5bd; flex: none; }
        #ta-mm-pop .gi svg { width: 12px; height: 12px; }
        #ta-mm-pop { position: fixed; left: 0; top: 0; transform-origin: 0 0; z-index: 10045; display: none; max-width: 250px; padding: 7px 9px; border-radius: 8px;
          background: rgba(13,19,27,.95); color: #e9ecef; box-shadow: 0 6px 20px rgba(0,0,0,.45); outline: 1px solid rgba(255,255,255,.16);
          font: 12px/1.4 "Open Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; pointer-events: none; user-select: none; -webkit-user-select: none; }
        #ta-mm-pop.ia { pointer-events: auto; width: 226px; }
        #ta-mm-pop .pt { font-weight: 700; color: #fff; margin-bottom: 3px; display: flex; align-items: center; gap: 6px; }
        #ta-mm-pop .pt i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; outline: 1px solid rgba(0,0,0,.6); }
        #ta-mm-pop .hint { color: #adb5bd; font-size: 11px; }
        #ta-mm-pop .gc { margin-left: auto; font-weight: 600; color: #ffd43b; font-size: 11px; }
        #ta-mm-pop .lg { margin: 2px 0 3px; color: #ced4da; font-size: 11px; line-height: 1.45; }
        #ta-mm-pop .lg i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; vertical-align: 0; outline: 1px solid rgba(0,0,0,.5); }
        #ta-mm-pop .lg a { color: #8fc1ff; }
        #ta-mm-pop .chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 3px 0 5px; }
        #ta-mm-pop .chip { border: 1px solid rgba(255,255,255,.25); background: none; color: #dee2e6; border-radius: 999px; padding: 1px 9px; font: 600 11px/1.6 inherit; font-family: inherit; cursor: pointer; }
        #ta-mm-pop .chip:hover { background: rgba(255,255,255,.1); }
        #ta-mm-pop .chip.on { background: #f8f9fa; border-color: #f8f9fa; color: #212529; }
        #ta-mm-pop .tl { max-height: 230px; overflow-y: auto; margin: 0 -4px; }
        #ta-mm-pop .r { display: flex; align-items: center; gap: 7px; width: 100%; border: 0; background: none; padding: 2px 5px; border-radius: 4px; font: inherit;
          color: #e9ecef; text-align: left; cursor: pointer; min-height: 22px; }
        #ta-mm-pop .r:hover { background: rgba(255,255,255,.1); }
        #ta-mm-pop .r.on { background: rgba(255,255,255,.18); color: #fff; font-weight: 700; }
        #ta-mm-pop .r .n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #ta-mm-pop .r .c { font-variant-numeric: tabular-nums; color: #ced4da; }
        #ta-mm-pop .sq { width: 9px; height: 9px; border-radius: 2px; border: 2px solid #adb5bd; flex: none; }
        #ta-mm-pop .r.on .sq { border-color: #fff; background: #fff; }
        #ta-mm-pop .num { width: 16px; height: 16px; border-radius: 50%; background: #fff; color: #212529; font-size: 10px; font-weight: 700; display: inline-flex;
          align-items: center; justify-content: center; flex: none; }
        #ta-mm-pop .x { width: 18px; height: 18px; border: 0; background: none; color: #adb5bd; border-radius: 3px; cursor: pointer; padding: 0; flex: none; font-size: 14px; line-height: 1; }
        #ta-mm-pop .x:hover { background: rgba(255,255,255,.14); color: #fff; }
        #ta-mm-pop .ren { flex: 1; min-width: 0; font: inherit; padding: 0 4px; border: 1px solid #ced4da; border-radius: 3px; background: #fff; color: #212529; user-select: text; }
        #ta-mm-pop .add { color: #8fc1ff; }
        #ta-mm-pop label.op { display: flex; align-items: center; gap: 8px; margin: 4px 0; color: #ced4da; }
        #ta-mm-pop label.op input { flex: 1; margin: 0; accent-color: #f60a13; }
        #ta-mm-tab { position: fixed; left: 0; top: 0; z-index: 10030; display: flex; flex-direction: column; align-items: center; gap: 5px; width: 28px; padding: 8px 0;
          background: rgba(13,19,27,.82); color: #fff; border: 1px solid rgba(255,255,255,.2); cursor: pointer;
          font: 700 12px/1 "Open Sans", system-ui, sans-serif; box-shadow: 0 2px 10px rgba(0,0,0,.35); }
        #ta-mm-tab.r { border-right: 0; border-radius: 8px 0 0 8px; transform-origin: 100% 0; }
        #ta-mm-tab.l { border-left: 0; border-radius: 0 8px 8px 0; transform-origin: 0 0; }
        #ta-mm-tab span { writing-mode: vertical-rl; }
        #ta-mm-tab.l span { transform: rotate(180deg); }
        #ta-mm-tab:hover { background: rgba(13,19,27,.95); }
      `;
      (document.head || document.documentElement).appendChild(s);
    }

    // ---- icons (16 px, stroke = currentColor) ------------------------------------
    const sv = (body, fill) => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="${fill || 'none'}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
    const ICON = {
      hex: '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 4.7v6.6L8 14.5 2.5 11.3V4.7z" fill="currentColor" stroke="rgba(0,0,0,.55)"/></svg>',
      terrain: sv('<path d="M8 2 14 5 8 8 2 5z"/><path d="M2 8.2 8 11.2l6-3"/><path d="M2 11.2 8 14.2l6-3"/>'),
      control: sv('<path d="M8 1.5 13.5 4.7v6.6L8 14.5 2.5 11.3V4.7z"/><path d="M8 5 10.8 6.6v3.2L8 11.4 5.2 9.8V6.6z" fill="currentColor"/>'),
      filter: sv('<path d="M2.5 3h11L9.3 8.3V13l-2.6-1.3V8.3z"/>'),
      nextUnit: sv('<circle cx="5.2" cy="8" r="2.6" fill="currentColor" stroke="none"/><path d="M9.5 4.5 13 8l-3.5 3.5"/>'),
      nextBase: sv('<path d="M5.5 3.3 9 5.3v4L5.5 11.3 2 9.3v-4z"/><path d="M11 4.8 14 8l-3 3.2"/>'),
      mark: sv('<path d="M4.5 2.2h7v11.6L8 11.2l-3.5 2.6z"/>'),
      gear: sv('<circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6 5 5M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4"/>'),
      close: sv('<path d="M4 4l8 8M12 4l-8 8"/>'),
      grip: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M11 3 3 11M11 7 7 11" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/></svg>',
      hl_strength: sv('<path d="M8 1.8c.6 2.4 3.6 3.6 3.6 7a3.6 3.6 0 0 1-7.2 0c0-1.9 1-2.8 1.6-3.7.3 1.1.8 1.7 1.5 1.9C7 5.3 7.2 3.4 8 1.8z"/>'),
      hl_front: sv('<path d="M8 1.5 13.5 4.7v6.6L8 14.5 2.5 11.3V4.7z"/><path d="M8 1.5v13" stroke-dasharray="2 1.7"/>'),
      hl_empty: sv('<path d="M8 2.2 13 5.1v5.8L8 13.8 3 10.9V5.1z" stroke-dasharray="2.2 1.6"/>'),
      hl_attacks: sv('<path d="M3 3l7.5 7.5M13 3 5.5 10.5M9 12.5l3.5-3.5M7 12.5 3.5 9M11.8 13.8l2-2M4.2 13.8l-2-2"/>'),
      hl_moves: sv('<path d="M2.8 13.2 12.5 3.5"/><path d="M6.8 3.2h5.9v5.9"/>'),
      hl_builds: sv('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8v6.4M9.9 6.4H7.3a1.1 1.1 0 0 0 0 2.2h1.4a1.1 1.1 0 0 1 0 2.2H6.1"/>'),
      hl_used: sv('<circle cx="5.5" cy="8" r="3" fill="currentColor" stroke="none" opacity=".45"/><path d="M9.5 8.2l1.6 1.6 3-3.4"/>'),
      hl_attackLines: sv('<path d="M2.5 13.5 9.5 6.5"/><path d="M12 1.8l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" fill="currentColor" stroke-width="1"/>'),
      more: sv('<circle cx="3.5" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.4" fill="currentColor" stroke="none"/>'),
      groups: sv('<rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.3"/><rect x="6.2" y="6.2" width="7.6" height="7.6" rx="1.3" fill="currentColor" fill-opacity=".35"/>'),
      players: sv('<circle cx="5.3" cy="5.8" r="2.1"/><circle cx="11" cy="5.8" r="2.1"/><path d="M1.6 13.6c.5-2.3 1.9-3.5 3.7-3.5s3.2 1.2 3.7 3.5M8.2 13.6c.4-2.1 1.5-3.5 2.8-3.5 1.7 0 3 1.2 3.4 3.5"/>'),
      pin: sv('<path d="M6 2h4l-.5 3.8 2.5 2.3v1.4H4V8.1l2.5-2.3z" fill="currentColor" fill-opacity=".25"/><path d="M8 9.6v4.6"/>'),
      max: sv('<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>'),
      unmax: sv('<path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/>'),
      history: sv('<path d="M2.7 8.6A5.4 5.4 0 1 0 4.3 4.2"/><path d="M2.4 2.2v2.6H5"/><path d="M8 5.2v3l2.1 1.4"/>'),
      hl_trails: sv('<path d="M2.4 13.4c2.2-.6 1.7-3.9 4.2-4.4s2.6-3.4 4.6-4" stroke-dasharray="2.2 1.6"/><circle cx="12.7" cy="4" r="1.7" fill="currentColor" stroke="none"/>'),
      hl_captures: sv('<path d="M4 14.2V2.5"/><path d="M4 3h8.5l-2.2 2.6L12.5 8.2H4"/>'),
    };

    // ---- the highlights (overlays); several can be on at once. Situation-based ones only show
    // in the strip while there is something to show (or while on) -------------------------------
    const sinceWord = () => (past ? `in round ${past.round}` : S.since === 'round' || meIdx() < 0 ? 'over the last round' : 'since your turn');
    const HL_DESC = {
      strength: () => `Army value nearby (unit cost × health) per hex, in the colour of the strongest side there; ${S.strStyle === 'contrast' ? 'high contrast: bigger tile = stronger, split tile = close call' : 'darker = stronger, white outline = close call'}. ${S.strEnemies ? 'Enemies only' : 'All players'}; follows the unit filter.`,
      front: 'Whose units or bases are closest (up to 8 tiles); contested tiles white, border lines where sides meet.',
      empty: 'Your bases with no unit on them.',
      attacks: () => `Damage dealt ${sinceWord()}, per hex where it landed (target, hit back, splash); darker = more.`,
      attackLines: () => `Every attack ${sinceWord()} as a line in the attacker's colour, a burst on the target (bigger = more damage).`,
      moves: () => `Moves ${past || S.since === 'round' || meIdx() < 0 ? 'of everyone' : 'of the others'} ${sinceWord()}.`,
      trails: () => `Each unit's path over the last ${S.histN} rounds up to ${past ? 'round ' + past.round : 'now'}, in its owner's colour; older parts fainter, × = lost there. Read where armies are heading.`,
      builds: () => `Coins spent on units ${sinceWord()}, per base.`,
      captures: 'Bases being captured right now.',
      used: 'On your turn: your units you already moved or used in grey, the ones you haven\'t touched yet ringed, so you see what you missed. Miners on a mine, hills or mountains are left out.',
    };
    const descOf = (k) => (typeof HL_DESC[k] === 'function' ? HL_DESC[k]() : HL_DESC[k]);
    // list order (strip, menu) and drawing order (areas first, then marks and lines on top)
    const HL_KEYS = ['strength', 'front', 'empty', 'attacks', 'attackLines', 'moves', 'trails', 'builds', 'captures', 'used'];
    const HL_ORDER = ['front', 'strength', 'attacks', 'used', 'empty', 'builds', 'trails', 'moves', 'attackLines', 'captures'];
    const hlOn = (k) => S.hl.includes(k);
    function hlItems() {
      const s = sinceLastTurn();
      const cnt = (kinds) => (s ? s.list.filter((e) => kinds.includes(e.a[0]) && !hidden.has(e.p)).length : 0);
      const sw = sinceWord(), na = cnt('a');
      return [
        { k: 'strength', label: S.strEnemies ? 'Enemy strength' : 'Army strength' },
        { k: 'front', label: 'Front lines' },
        { k: 'empty', label: 'Your empty bases' },
        { k: 'attacks', label: `Attacks ${sw}`, n: na, sit: true },
        { k: 'attackLines', label: `Attack lines ${sw}`, n: na, sit: true },
        { k: 'moves', label: `Moves ${sw}`, n: cnt('mr'), sit: true },
        { k: 'trails', label: 'Unit trails', log: true },
        { k: 'builds', label: `Builds ${sw}`, n: cnt('b'), sit: true },
        { k: 'captures', label: 'Captures in progress', n: captures().length, sit: true },
        // only on your turn; the badge = units not touched yet
        { k: 'used', label: 'Your units this turn', n: myTurn() ? touched().fresh.length : 0, sit: true, turn: true },
      ].map((it) => Object.assign(it, { on: hlOn(it.k), avail: it.turn ? myTurn() : it.log ? !!histData() : !it.sit || it.n > 0 }));
    }
    function toggleHl(k) {
      const i = S.hl.indexOf(k);
      if (i >= 0) S.hl.splice(i, 1); else S.hl.push(k);
      save(); draw();
    }
    const sameSet = (a, b) => a.length === b.length && a.every((q) => b.includes(q));
    // a saved group: show exactly its overlays; click it again while it's shown: all off
    function applyGroup(i) {
      const gr = S.groups[i];
      if (!gr) return;
      S.hl = sameSet(gr.keys, S.hl) ? [] : gr.keys.filter((q) => HL_KEYS.includes(q));
      save(); draw();
    }

    // ---- zoom: the window keeps its size on the screen -----------------------------
    // Browser zoom changes devicePixelRatio; trackpad pinch zooms the visual viewport.
    // The window is scaled by k = (dpr it was sized at / dpr now) / pinch scale, and placed
    // in the visual viewport, so it stays where and as big as it was. The board behind
    // it zooms as usual, so the white box gets smaller when you zoom in.
    const vvp = () => w.visualViewport || null;
    const pinch = () => { const v = vvp(); return v && v.scale > 0 ? v.scale : 1; };
    if (!(S.dpr > 0)) { S.dpr = w.devicePixelRatio || 1; save(); }
    const zf = () => S.dpr / (w.devicePixelRatio || 1);
    const kf = () => zf() / pinch();
    function vpRect() {
      const v = vvp();
      if (v) return { L: v.offsetLeft, T: v.offsetTop, W: v.width, H: v.height };
      return { L: 0, T: 0, W: document.documentElement.clientWidth, H: document.documentElement.clientHeight };
    }

    // ---- the window --------------------------------------------------------------
    let root = null, tab = null, mw = null, cv = null, vpEl = null, pinsEl = null, strip = null, pop = null;
    function build() {
      addStyle();
      root = document.createElement('div');
      root.id = 'ta-mm';
      root.setAttribute('role', 'region');
      root.setAttribute('aria-label', 'Mini-map');
      root.innerHTML =
        `<div class="h" data-k="head">` +
          `<span class="me" style="display:inline-flex">${ICON.hex}</span><b>Map</b>` +
          `<span class="flt" data-k="flt" hidden></span>` +
          `<span class="sp"></span>` +
          `<button type="button" class="ib" data-act="max" data-tip="max" aria-label="Big map">${ICON.max}</button>` +
          `<button type="button" class="ib" data-tip="settings" aria-label="Settings">${ICON.gear}</button>` +
          `<button type="button" class="ib" data-act="hide" data-tip="hide" aria-label="Hide mini-map">${ICON.close}</button>` +
        `</div>` +
        `<div class="b"><div class="strip" data-k="strip" role="toolbar" aria-label="Mini-map tools"></div>` +
          `<div class="mw" data-k="map" role="button" aria-label="Mini-map: click or drag to move the game view there"><canvas></canvas><div class="pastfx"></div><div class="vp"></div><div data-k="pins"></div><div class="plab" data-k="plab"></div>` +
            `<div class="grip" data-k="grip" title="Resize">${ICON.grip}</div></div>` +
        `</div>` +
        `<div class="hb" data-k="hist" hidden><button type="button" class="ib" data-act="hPrev" aria-label="One step back" title="One step back">‹</button>` +
          `<div class="hr"><input type="range" data-k="hrange" min="0" max="1" step="1" value="1" aria-label="History: round shown"><div class="ticks" data-k="ticks"></div></div>` +
          `<button type="button" class="ib" data-act="hNext" aria-label="One step forward" title="One step forward">›</button>` +
          `<button type="button" class="hlab" data-act="hNow" data-k="hlab" title="Back to now">now</button></div>`;
      document.body.appendChild(root);
      mw = root.querySelector('[data-k=map]'); cv = mw.querySelector('canvas'); vpEl = mw.querySelector('.vp');
      pinsEl = root.querySelector('[data-k=pins]'); strip = root.querySelector('[data-k=strip]');
      pop = document.createElement('div');
      pop.id = 'ta-mm-pop'; pop.setAttribute('role', 'tooltip');
      document.body.appendChild(pop);
      tab = document.createElement('button');
      tab.id = 'ta-mm-tab'; tab.type = 'button';
      tab.title = 'Show the mini-map';
      tab.setAttribute('aria-label', 'Show the mini-map');
      tab.innerHTML = `<span class="me" style="display:inline-flex">${ICON.hex}</span><span>Map</span>`;
      tab.addEventListener('click', (e) => { e.stopPropagation(); S.docked = false; save(); place(); });
      document.body.appendChild(tab);

      // keep the game (canvas listeners, Phaser, other scripts) from seeing our clicks
      for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend', 'wheel']) {
        root.addEventListener(t, (e) => e.stopPropagation());
        pop.addEventListener(t, (e) => e.stopPropagation());
        tab.addEventListener(t, (e) => { if (t !== 'click') e.stopPropagation(); });
      }
      for (const el of [root, pop]) {
        el.addEventListener('keydown', (e) => e.stopPropagation());
        el.addEventListener('click', onClick);
        el.addEventListener('dblclick', onDbl);
      }
      root.addEventListener('mouseenter', () => { hovRoot = true; applyOpacity(); });
      root.addEventListener('mouseleave', () => { hovRoot = false; applyOpacity(); });
      pop.addEventListener('mouseenter', () => { hovPop = true; clearTimeout(tipHideT); applyOpacity(); });
      pop.addEventListener('mouseleave', () => { hovPop = false; applyOpacity(); scheduleHide(); });
      root.addEventListener('mouseover', onOver);
      root.addEventListener('mouseout', onOut);
      root.addEventListener('focusin', (e) => { const el = tipTarget(e); if (el) openTip(el); });
      root.addEventListener('focusout', () => scheduleHide());
      pop.addEventListener('input', (e) => { if (e.target.dataset.k === 'op') { S.opacity = +e.target.value / 100; save(); applyOpacity(); told(); } });
      root.addEventListener('input', (e) => { if (e.target.dataset.k === 'hrange') setStop(+e.target.value); });
      // Esc leaves the big size (and doesn't reach the game then)
      w.addEventListener('keydown', (e) => { if (maxed && e.key === 'Escape' && !renaming) { e.stopPropagation(); e.preventDefault(); setMax(false); } }, true);
      root.querySelector('[data-k=head]').addEventListener('pointerdown', startMove);
      root.querySelector('[data-k=grip]').addEventListener('pointerdown', startResize);
      mw.addEventListener('pointerdown', startMapDrag);
      w.addEventListener('resize', () => place());
      syncHead();
    }

    // ---- hover: fully opaque while the mouse is on it (it never changes size) -------------
    let hovRoot = false, hovPop = false, busy = false; // busy: moving, resizing, dragging the view
    function applyOpacity() { if (root) root.style.opacity = hovRoot || hovPop || busy || maxed ? '1' : String(S.opacity); }
    // big size: the map as large as the screen allows, centred; Esc or ⤢ again goes back
    let maxed = false;
    function setMax(v) {
      maxed = !!v;
      root.classList.toggle('max', maxed);
      const b = root.querySelector('[data-act=max]');
      if (b) { b.innerHTML = maxed ? ICON.unmax : ICON.max; b.setAttribute('aria-label', maxed ? 'Normal size' : 'Big map'); }
      hideTip(); place(); applyOpacity();
    }
    function filterLabel() {
      if (filt.types.size) {
        const names = [...filt.types].map((id) => { const u = safe(() => A.units().find((q) => get(q, 'unitId') === id), null); return u ? get(u, 'title') : '?'; });
        return names.length === 1 ? names[0] + ' only' : names.length + ' unit types';
      }
      return filt.groups.size < GROUPS.length ? [...filt.groups].join(' + ') + ' only' : '';
    }
    function syncHead() {
      const fl = root.querySelector('[data-k=flt]');
      fl.hidden = !filtered(); fl.textContent = filterLabel(); fl.title = 'Unit filter: ' + filterLabel();
    }

    // ---- size and position ----------------------------------------------------------
    let MW = S.width; // the map's width in the window now (S.width, or bigger in the big size)
    const mapH = () => Math.round(MW * geo.H / geo.W);
    function clampWidth() {
      // on screen: at most 60 % of the width / 70 % of the height of what's visible
      const V = vpRect(), k = kf();
      const maxW = Math.max(160, Math.min(V.W * 0.6 / k, (V.H * 0.7 / k) * geo.W / geo.H, 900));
      S.width = Math.round(Math.max(140, Math.min(S.width, maxW)));
    }
    // icons per column of the strip: as many as fit next to the map, more columns if needed
    function layoutStrip(mh) {
      const cap = Math.max(1, Math.floor((mh - 6 + 2) / 26));
      strip.style.gridTemplateRows = `repeat(${cap}, 24px)`;
      strip.style.height = mh + 'px';
    }
    let lastPx = null;
    function place() {
      if (!root) return;
      const k = kf(), V = vpRect();
      if (maxed) {
        // as big as fits: 94 % of the screen's width (minus the strip), 92 % of its height (minus the title bar)
        MW = Math.max(160, Math.round(Math.min(V.W / k * 0.94 - 64, (V.H / k * 0.92 - 30 - (S.histOpen ? 28 : 0)) * geo.W / geo.H)));
      } else { clampWidth(); MW = S.width; }
      const mh = mapH();
      mw.style.width = MW + 'px'; mw.style.height = mh + 'px';
      layoutStrip(mh);
      root.querySelector('[data-k=hist]').hidden = !S.histOpen;
      const px = Math.round(MW * zf() * (w.devicePixelRatio || 1));
      if (px !== lastPx) { lastPx = px; terrainKey = null; draw(); }
      const r = S.corner[1] === 'r', b = S.corner[0] === 'b';
      root.classList.toggle('a-r', r); root.classList.toggle('a-l', !r);
      root.classList.toggle('a-b', b); root.classList.toggle('a-t', !b);
      root.style.display = S.docked ? 'none' : '';
      tab.style.display = S.docked ? '' : 'none';
      tab.className = r ? 'r' : 'l';
      tab.style.transform = `scale(${k})`;
      tab.style.left = (r ? V.L + V.W - tab.offsetWidth : V.L) + 'px';
      tab.style.top = (V.T + Math.max(8 * k, Math.min(V.H - 90 * k, b ? V.H - (S.dy + mh / 2 + 60) * k : (S.dy + mh / 2) * k))) + 'px';
      if (S.docked) { hideTip(); return; }
      // the window's size on the screen; kept inside what's visible
      const ow = root.offsetWidth * k, oh = root.offsetHeight * k;
      const dx = Math.max(0, Math.min(S.dx * k, V.W - ow)), dy = Math.max(0, Math.min(S.dy * k, V.H - oh));
      root.style.transform = `scale(${k})`;
      if (maxed) {
        root.style.left = (V.L + Math.max(0, (V.W - ow) / 2)) + 'px';
        root.style.top = (V.T + Math.max(0, (V.H - oh) / 2)) + 'px';
      } else {
        root.style.left = (V.L + (r ? V.W - dx - ow : dx)) + 'px';
        root.style.top = (V.T + (b ? V.H - dy - oh : dy)) + 'px';
      }
      updateView(true);
      drawPins();
      if (tip) renderTip();
    }

    // move by the title bar; on release anchor to the nearest corner of the screen
    function startMove(e) {
      if (e.button !== 0 || maxed || e.target.closest('button, input, label')) return;
      e.preventDefault();
      const r0 = root.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      busy = true; root.classList.add('dragging'); hideTip();
      const move = (ev) => {
        const V = vpRect();
        root.style.left = Math.max(V.L - r0.width + 60, Math.min(V.L + V.W - 60, r0.left + ev.clientX - x0)) + 'px';
        root.style.top = Math.max(V.T, Math.min(V.T + V.H - 30, r0.top + ev.clientY - y0)) + 'px';
      };
      const up = () => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
        busy = false; root.classList.remove('dragging');
        const V = vpRect(), k = kf(), rr = root.getBoundingClientRect();
        const right = (rr.left + rr.right) / 2 - V.L > V.W / 2, bottom = (rr.top + rr.bottom) / 2 - V.T > V.H / 2;
        S.corner = (bottom ? 'b' : 't') + (right ? 'r' : 'l');
        S.dx = Math.round((right ? V.L + V.W - rr.right : rr.left - V.L) / k);
        S.dy = Math.round((bottom ? V.T + V.H - rr.bottom : rr.top - V.T) / k);
        if (S.dx < 28) S.dx = 10;
        if (S.dy < 28) S.dy = 10;
        save(); place(); applyOpacity();
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
    }
    // resize from the free corner: the map keeps the board's shape
    function startResize(e) {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); // not a click on the map
      const x0 = e.clientX, y0 = e.clientY, w0 = S.width, h0 = mapH(), k = kf();
      const sx = S.corner[1] === 'r' ? -1 : 1, sy = S.corner[0] === 'b' ? -1 : 1;
      busy = true; hideTip();
      const move = (ev) => {
        const byX = w0 + sx * (ev.clientX - x0) / k, byY = (h0 + sy * (ev.clientY - y0) / k) * geo.W / geo.H;
        S.width = Math.abs(byX - w0) >= Math.abs(byY - w0) ? byX : byY;
        place();
      };
      const up = () => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
        busy = false; save(); place(); applyOpacity();
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
    }

    // ---- moving the game view from the mini-map ------------------------------------
    const scale = () => MW / geo.W; // CSS px of the map per world unit
    function toWorld(ev) {
      const r = mw.getBoundingClientRect(), k = r.width / geo.W;
      return [(ev.clientX - r.left) / k + geo.ox, (ev.clientY - r.top) / k + geo.oy];
    }
    function startMapDrag(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      const x0 = e.clientX, y0 = e.clientY;
      let dragging = false;
      busy = true;
      const move = (ev) => {
        if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        dragging = true;
        const [wx, wy] = toWorld(ev);
        safe(() => A.panTo(wx, wy, false));
        updateView();
      };
      const up = (ev) => {
        w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerup', up, true);
        busy = false; applyOpacity();
        if (!dragging) { const [wx, wy] = toWorld(ev); safe(() => A.panTo(wx, wy, true)); }
      };
      w.addEventListener('pointermove', move, true); w.addEventListener('pointerup', up, true);
    }
    function jumpWorld(wx, wy) { safe(() => A.panTo(wx, wy, true)); ping(wx, wy); }
    function ping(wx, wy) {
      const k = scale(), el = document.createElement('div');
      el.className = 'ping';
      el.style.left = (wx - geo.ox) * k + 'px'; el.style.top = (wy - geo.oy) * k + 'px';
      mw.appendChild(el);
      setTimeout(() => el.remove(), 1200);
    }
    // the white box: what the game shows now
    let lastView = '';
    function updateView(force) {
      if (!root || S.docked) return;
      const v = safe(() => A.view(), null);
      if (!v) { vpEl.style.display = 'none'; return; }
      const k = scale();
      const L = (v.x0 - geo.ox) * k, T = (v.y0 - geo.oy) * k, Wd = (v.x1 - v.x0) * k, Ht = (v.y1 - v.y0) * k;
      const key = [L, T, Wd, Ht].map((n) => n.toFixed(1)).join();
      if (key === lastView && !force) return;
      lastView = key;
      Object.assign(vpEl.style, { display: '', left: L + 'px', top: T + 'px', width: Math.max(6, Wd) + 'px', height: Math.max(6, Ht) + 'px' });
    }
    // every frame: follow the view, and re-place the window when the zoom changed
    let lastZoom = '';
    function viewLoop() {
      const v = vvp(), z = (w.devicePixelRatio || 1) + ':' + pinch() + ':' + (v ? v.offsetLeft.toFixed(1) + ',' + v.offsetTop.toFixed(1) + ',' + v.width.toFixed(1) + ',' + v.height.toFixed(1) : '');
      if (z !== lastZoom) { lastZoom = z; place(); } else updateView();
      requestAnimationFrame(viewLoop);
    }

    // ---- drawing the mini-map ----------------------------------------------------
    let terrainKey = null, terrainCv = null;
    const hexPath = (x, px, py, k, inset) => {
      const t = inset || 0, cx = px + TW / 2, cy = py + TH / 2;
      const P = [[0, 16], [32, 0], [64, 16], [64, 52], [32, 68], [0, 52]];
      x.beginPath();
      P.forEach(([a, b], i) => { const X = (cx + (a - 32) * (1 - t) - geo.ox) * k, Y = (cy + (b - 34) * (1 - t) - geo.oy) * k; if (i) x.lineTo(X, Y); else x.moveTo(X, Y); });
      x.closePath();
    };
    function drawTerrain(Wp, Hp, k) {
      const key = [Wp, S.layer, tcCache.size].join(':');
      if (key === terrainKey && terrainCv) return terrainCv;
      terrainKey = key;
      terrainCv = terrainCv || document.createElement('canvas');
      terrainCv.width = Wp; terrainCv.height = Hp;
      const x = terrainCv.getContext('2d');
      x.clearRect(0, 0, Wp, Hp);
      x.lineWidth = 1; x.lineJoin = 'round';
      for (const c of A.coords()) {
        const td = A.td(c), tile = td && td.tile;
        if (!tile) continue;
        let col;
        if (S.layer === 'control') col = isWater(tile) ? '#24496a' : isBase(tile) ? '#5f6b5a' : mix(tileColour(tile), '#5f6b5a', 0.78);
        else col = tileColour(tile);
        hexPath(x, tileX(A.X(c), A.Y(c)), tileY(A.Y(c)), k);
        x.fillStyle = col; x.strokeStyle = col;
        x.fill(); x.stroke();
      }
      return terrainCv;
    }
    // ---- symbols for bases and units (Time-lapse's "simple" style) -------------------
    // Bases: a tile in the owner's colour with a mark for the building type, from its name:
    // land base / city = two-tone pyramid, mine = terraced pit, airport = plane, port = anchor,
    // other types = a shape each. Units: the shape says how it moves (land circle, water diamond,
    // air triangle), a dot inside = heavy, hollow = stealth; medic / miner / engineer an icon;
    // capturing = a ring. Shown when they're big enough to read (plain hexes and dots below).
    const SYM_ICONS = {
      anchor: { stroke: 'M12 7.5V20.5 M7.5 10.5H16.5 M4.5 13.5Q5 20.5 12 20.5Q19 20.5 19.5 13.5 M3 15.5L4.5 13.5L6.5 15 M21 15.5L19.5 13.5L17.5 15', w: 2.4, fill: 'M12 1.8A2.9 2.9 0 1 1 11.99 1.8Z M12 3.6A1.1 1.1 0 1 0 12.01 3.6Z' },
      plane: { fill: 'M12 1.5C13.2 1.5 13.6 3 13.6 4.5V9L22 14V16.5L13.6 13.8V18.5L16.5 20.5V22.5L12 21.2L7.5 22.5V20.5L10.4 18.5V13.8L2 16.5V14L10.4 9V4.5C10.4 3 10.8 1.5 12 1.5Z' },
      pick: { stroke: 'M4.5 19.5L15.5 8.5 M7 3.5Q17.5 3 20.5 17', w: 2.6 },
      plus: { fill: 'M9 2.5H15V9H21.5V15H15V21.5H9V15H2.5V9H9Z' },
      wrench: { stroke: 'M5 19L12.6 11.4 M19.6 4.6A5.2 5.2 0 1 0 19.6 12', w: 3.2 },
    };
    let symPaths = null;
    const symPath = (k) => {
      if (!symPaths) { symPaths = {}; for (const [n, v] of Object.entries(SYM_ICONS)) symPaths[n] = { fill: v.fill ? new Path2D(v.fill) : null, stroke: v.stroke ? new Path2D(v.stroke) : null, w: v.w || 0 }; }
      return symPaths[k];
    };
    const lum = (h) => { const n = parseInt(String(h).slice(1, 7), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
    const TA_NEUTRAL = { lightest: '#f4f6f8', lighter: '#d3d8de', normal: '#aab1b9', darker: '#7c848d', darkest: '#3f454c' };
    const HIDDEN_SHADES = { lightest: '#a4aaa1', lighter: '#8f958c', normal: '#7b8178', darker: '#62675f', darkest: '#3b3f39' };
    // building kinds on this map: an icon where the name says what it is, else a shape
    const ICON_RULES = [[/air|plane|heli|jet/i, 'plane'], [/naval|\bport\b|harbo|dock|ship|\bsea\b|marin/i, 'anchor'], [/mine|gold|ore|quarry|oil|coin|money/i, 'pick'],
      [/base|land|city|town|hq|head|factory|fort|castle|barrack|camp|village/i, 'tower']];
    const SHAPES = ['hex', 'square', 'diamond', 'triangle', 'circle'];
    let kindsVal = null;
    function buildingKinds() {
      if (kindsVal) return kindsVal;
      const count = new Map();
      for (const c of A.coords()) {
        const t = live.td(c).tile;
        if (!t || !isBase(t)) continue;
        const id = get(t, 'tileId'), e = count.get(id) || { tileId: id, title: get(t, 'title') || 'Building ' + id, n: 0 };
        e.n++; count.set(id, e);
      }
      const kinds = [...count.values()].sort((a, b) => b.n - a.n || a.tileId - b.tileId), used = new Set();
      let sh = 0;
      for (const kd of kinds) {
        const rule = ICON_RULES.find(([re, ic]) => re.test(kd.title) && !used.has(ic));
        if (rule) { kd.icon = rule[1]; used.add(rule[1]); } else kd.shape = SHAPES[sh++ % SHAPES.length];
      }
      kindsVal = { list: kinds, by: new Map(kinds.map((kd) => [kd.tileId, kd])) };
      return kindsVal;
    }
    // a hexagon of half-width 32*sc*f around (cx, cy), screen coordinates
    const hexC = (x, cx, cy, sc, f) => {
      const hw = 32 * sc * f, top = 34 * sc * f, side = 18 * sc * f;
      x.beginPath(); x.moveTo(cx, cy - top); x.lineTo(cx + hw, cy - side); x.lineTo(cx + hw, cy + side); x.lineTo(cx, cy + top); x.lineTo(cx - hw, cy + side); x.lineTo(cx - hw, cy - side); x.closePath();
    };
    const shapeC = (x, cx, cy, shape, hw) => {
      x.beginPath();
      if (shape === 'square') { const h = hw * 0.85; x.rect(cx - h, cy - h, 2 * h, 2 * h); }
      else if (shape === 'diamond') { const h = hw * 1.15; x.moveTo(cx, cy - h); x.lineTo(cx + h, cy); x.lineTo(cx, cy + h); x.lineTo(cx - h, cy); x.closePath(); }
      else if (shape === 'triangle') { const h = hw * 1.2; x.moveTo(cx, cy - h); x.lineTo(cx + h * 0.95, cy + h * 0.7); x.lineTo(cx - h * 0.95, cy + h * 0.7); x.closePath(); }
      else if (shape === 'circle') x.arc(cx, cy, hw * 0.92, 0, Math.PI * 2);
      else hexC(x, cx, cy, hw / 32, 1);
    };
    const iconC = (x, cx, cy, icon, size, color) => {
      const ip = symPath(icon);
      if (!ip) return;
      x.save(); x.translate(cx - size / 2, cy - size / 2); x.scale(size / 24, size / 24);
      x.fillStyle = color; x.strokeStyle = color;
      if (ip.fill) x.fill(ip.fill, 'evenodd');
      if (ip.stroke) { x.lineWidth = ip.w; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke(ip.stroke); }
      x.restore();
    };
    // a base (Time-lapse's TinyAttack-style symbol): tile in the owner's colour + its mark
    function baseSymbol(x, cx, cy, kind, sh, sc, edgeW) {
      const W = 32 * sc * 0.86, lw = Math.max(0.5, edgeW * 0.5);
      hexC(x, cx, cy, sc, 0.86); x.fillStyle = sh.normal; x.fill();
      x.strokeStyle = '#000'; x.lineWidth = edgeW; x.stroke();
      const icon = kind && kind.icon;
      x.lineJoin = 'round';
      if (icon === 'tower') { // pyramid: lit left face, shaded right face
        const ax = cx, ay = cy - W * 0.5, by = cy + W * 0.34, mx = cx + W * 0.08, my = cy + W * 0.44;
        x.beginPath(); x.moveTo(ax, ay); x.lineTo(cx - W * 0.5, by); x.lineTo(mx, my); x.closePath(); x.fillStyle = sh.lightest; x.fill();
        x.beginPath(); x.moveTo(ax, ay); x.lineTo(mx, my); x.lineTo(cx + W * 0.5, by); x.closePath(); x.fillStyle = sh.darker; x.fill();
        x.beginPath(); x.moveTo(ax, ay); x.lineTo(cx - W * 0.5, by); x.lineTo(mx, my); x.lineTo(cx + W * 0.5, by); x.closePath();
        x.strokeStyle = sh.darkest; x.lineWidth = lw; x.stroke();
      } else if (icon === 'pick') { // open-pit mine: terraces stepping down
        [[0.66, 0, sh.lighter], [0.46, 0.05, sh.darker], [0.26, 0.1, sh.darkest]].forEach(([f, dy, col]) => {
          hexC(x, cx, cy + W * dy, sc, f); x.fillStyle = col; x.fill(); x.strokeStyle = sh.darkest; x.lineWidth = lw; x.stroke();
        });
      } else if (icon) iconC(x, cx, cy, icon, 64 * sc * 0.56, lum(sh.normal) < 90 ? sh.lightest : sh.darkest);
      else { shapeC(x, cx, cy, (kind && kind.shape) || 'hex', W * 0.5); x.fillStyle = sh.darker; x.fill(); x.strokeStyle = sh.darkest; x.lineWidth = lw; x.stroke(); }
    }
    // unit group: how it moves, its weight, a support role
    const ROLE_RULES = [[/medic|nurse|doctor|hospital/i, 'medic', 'plus'], [/miner/i, 'miner', 'pick'], [/engineer|mechanic|repair/i, 'engineer', 'wrench']];
    const groupCache = new Map();
    function groupOf(u) {
      const id = get(u, 'unitId');
      if (groupCache.has(id)) return groupCache.get(id);
      const title = get(u, 'title') || '', type = get(u, 'type') || '', weight = get(u, 'weight') || '', role = ROLE_RULES.find(([re]) => re.test(title));
      const gr = { move: /water|sea|naval/i.test(type) ? 'water' : /air/i.test(type) ? 'air' : 'land', weight: /heavy/i.test(weight) ? 'heavy' : /stealth/i.test(weight) ? 'stealth' : 'light',
        role: role ? role[1] : null, icon: role ? role[2] : null };
      groupCache.set(id, gr);
      return gr;
    }
    function unitMarker(x, cx, cy, gr, r, fill, mark, rim, edgeW) {
      x.beginPath();
      if (gr.move === 'water') { const h = r * 1.2; x.moveTo(cx, cy - h); x.lineTo(cx + h, cy); x.lineTo(cx, cy + h); x.lineTo(cx - h, cy); x.closePath(); }
      else if (gr.move === 'air') { const h = r * 1.3; x.moveTo(cx, cy - h); x.lineTo(cx + h * 0.95, cy + h * 0.7); x.lineTo(cx - h * 0.95, cy + h * 0.7); x.closePath(); }
      else x.arc(cx, cy, r, 0, Math.PI * 2);
      if (gr.weight === 'stealth') { x.fillStyle = mark; x.fill(); x.strokeStyle = fill; x.lineWidth = Math.max(1, r * 0.4); x.stroke(); return; }
      x.fillStyle = fill; x.fill(); x.strokeStyle = rim; x.lineWidth = edgeW; x.stroke();
      if (gr.icon) { iconC(x, cx, cy + (gr.move === 'air' ? r * 0.2 : 0), gr.icon, r * 1.55, mark); return; }
      if (gr.weight === 'heavy') { x.beginPath(); x.arc(cx, cy + (gr.move === 'air' ? r * 0.25 : 0), Math.max(0.8, r * 0.42), 0, Math.PI * 2); x.fillStyle = mark; x.fill(); }
    }
    // legend pictures for the layer card (data URLs, cached)
    const legendCache = new Map();
    function legendPic(key, paint) {
      if (legendCache.has(key)) return legendCache.get(key);
      const c = document.createElement('canvas'); c.width = 36; c.height = 36;
      const x = c.getContext('2d'); paint(x);
      const url = c.toDataURL(); legendCache.set(key, url);
      return url;
    }
    const symShown = { bases: false, units: false }; // what the last drawing showed
    const SYM_MIN_BASE = 11, SYM_MIN_UNIT = 3.2; // device px: a tile's width / a unit's radius

    let sig = '', drawnSig = null;
    function draw() {
      if (!root || !cv) return;
      const dpr = S.dpr || 1, Wp = Math.round(MW * dpr), Hp = Math.round(mapH() * dpr), k = Wp / geo.W;
      if (cv.width !== Wp || cv.height !== Hp) { cv.width = Wp; cv.height = Hp; }
      const x = cv.getContext('2d');
      x.clearRect(0, 0, Wp, Hp);
      x.drawImage(drawTerrain(Wp, Hp, k), 0, 0);
      const players = A.players(), me = A.me(), mine = myTurn() ? usable() : null;
      // bases: the building type's symbol in the owner's colour (big enough), else a plain hexagon
      const symBases = S.symbols !== 'plain' && 64 * k >= SYM_MIN_BASE;
      symShown.bases = symBases;
      const kinds = symBases ? buildingKinds() : null, bEdge = Math.max(1, 3 * k);
      for (const c of A.coords()) {
        const td = A.td(c);
        if (!td || !td.tile || !isBase(td.tile)) continue;
        const i = td.player ? players.indexOf(td.player) : -1;
        const shown = i >= 0 && !hidden.has(i);
        const col = shown ? colOf(td.player) : null;
        if (symBases) {
          const [cx, cy] = centre(c);
          baseSymbol(x, (cx - geo.ox) * k, (cy - geo.oy) * k, kinds.by.get(get(td.tile, 'tileId')), col || (td.player ? HIDDEN_SHADES : TA_NEUTRAL), k, bEdge);
          continue;
        }
        hexPath(x, tileX(A.X(c), A.Y(c)), tileY(A.Y(c)), k, S.layer === 'control' ? 0 : 0.08);
        x.fillStyle = col ? col.normal : (td.player ? '#7b8178' : '#e4e4e4');
        x.fill();
        if (k > 0.05) { x.lineWidth = Math.max(1, 6 * k); x.strokeStyle = col ? col.darkest : 'rgba(0,0,0,.55)'; x.stroke(); }
      }
      // units: markers in the owner's colour (shape = land / water / air, mark = weight or role;
      // big enough), else dots; on my turn mine with nothing left darker
      const r = Math.max(1.6 * dpr, 17 * k), symUnits = S.symbols !== 'plain' && r >= SYM_MIN_UNIT * dpr, uEdge = Math.max(1, r * 0.3);
      symShown.units = symUnits;
      for (const c of A.coords()) {
        if (!A.has(c)) continue;
        const d = A.ud(c), i = players.indexOf(d.player);
        if (i < 0 || hidden.has(i) || !unitOk(d.unit)) continue;
        const col = colOf(d.player), [cx, cy] = centre(c);
        const X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k;
        const done = mine && d.player === me && !mine.has(c);
        if (symUnits) {
          if (isCapturing(d.unit)) { x.beginPath(); x.arc(X, Y, r, 0, Math.PI * 2); x.strokeStyle = '#000'; x.lineWidth = Math.max(2, r * 0.7); x.stroke(); x.strokeStyle = col.lighter; x.lineWidth = Math.max(1.2, r * 0.45); x.stroke(); continue; }
          unitMarker(x, X, Y, groupOf(d.unit), r, done ? col.darker : col.normal, col.darkest, done ? 'rgba(0,0,0,.75)' : col.darkest, uEdge);
          continue;
        }
        x.beginPath(); x.arc(X, Y, r, 0, Math.PI * 2);
        x.fillStyle = done ? col.darker : col.normal;
        x.fill();
        x.lineWidth = Math.max(1, r * 0.35); x.strokeStyle = done ? 'rgba(0,0,0,.75)' : col.darkest; x.stroke();
      }
      drawHighlight(x, k, dpr);
      // my colour on the hex in the title bar and the tab (the player may be known only now)
      const mc = colOf(me).normal;
      for (const el of [root.querySelector('.me'), tab.querySelector('.me')]) if (el && el.style.color !== mc) el.style.color = mc;
      drawnSig = sig;
      renderStrip();
      renderHist();
    }

    // ---- the history bar: ‹ slider › and the round shown -----------------------------
    // stops = the rounds of histData() + "now" at the right end
    const histStops = () => { const H = histData(); return H ? H.stops.concat([null]) : [null]; };
    let histHtml = '';
    function renderHist() {
      const bar = root && root.querySelector('[data-k=hist]');
      if (!bar) return;
      root.classList.toggle('past', !!past);
      const pl = root.querySelector('[data-k=plab]');
      if (past) pl.textContent = `Round ${past.round} · ${past.back} round${past.back > 1 ? 's' : ''} back`;
      if (!S.histOpen) return;
      const st = histStops(), i = Math.max(0, st.indexOf(past ? past.round : null)), n = st.length;
      const inp = bar.querySelector('[data-k=hrange]');
      const ticks = st.map((r, j) => `<i class="${r == null || j === 0 || (j > 0 && st[j - 1] != null && r - st[j - 1] > 1) || (j + 1 < n && st[j + 1] != null && st[j + 1] - r > 1) ? 'c' : ''}" style="left:${n > 1 ? (100 * j / (n - 1)).toFixed(2) : 100}%"></i>`).join('');
      const key = n + ':' + ticks.length + ':' + st.join();
      if (key !== histHtml) { histHtml = key; bar.querySelector('[data-k=ticks]').innerHTML = n > 1 ? ticks : ''; inp.max = String(Math.max(1, n - 1)); }
      inp.disabled = n < 2;
      if (+inp.value !== i) inp.value = String(i);
      bar.querySelector('[data-act=hPrev]').disabled = n < 2 || i === 0;
      bar.querySelector('[data-act=hNext]').disabled = i >= n - 1;
      const lab = bar.querySelector('[data-k=hlab]');
      lab.textContent = past ? `R${past.round} · −${past.back}` : n < 2 ? 'no log' : 'now';
      lab.title = past ? `Round ${past.round}, ${past.back} back. Click: back to now` : n < 2 ? (histData() ? 'The history starts in round 2' : 'The game log or the starting board isn\'t loaded') : 'Now';
    }
    function setHist(r) {
      histRound = r == null ? null : r;
      applyPast();
      sig = safe(signature, sig);
      draw(); if (tip) renderTip();
    }
    function setStop(i) { const st = histStops(); setHist(st[Math.max(0, Math.min(st.length - 1, i))]); }
    function stepHist(d) { const st = histStops(); setStop(Math.max(0, st.indexOf(past ? past.round : null)) + d); }
    function toggleHist(v) {
      S.histOpen = v === undefined ? !S.histOpen : !!v; save();
      if (!S.histOpen && past) setHist(null);
      place(); draw(); if (tip) renderTip();
    }

    // ---- highlights (overlays) ---------------------------------------------------------
    const hlInfo = {}; // the legend of every overlay that's on
    const LOGNA = 'The game log isn\'t loaded yet.';
    const hexAt = (x, c, k, inset) => hexPath(x, tileX(A.X(c), A.Y(c)), tileY(A.Y(c)), k, inset);
    const hexFill = (x, c, k, fill, alpha) => { hexAt(x, c, k); x.globalAlpha = alpha; x.fillStyle = fill; x.fill(); x.globalAlpha = 1; };
    const p98 = (arr) => { const v = Array.from(arr).filter((q) => q > 0).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * 0.98))] : 0; };
    const pnameOf = (i) => esc(get(A.players()[i], 'username') || '?');
    const perList = (per, fmt) => [...per].sort((a, b) => b[1] - a[1]).map(([p, m]) => `<i style="background:${colOf(A.players()[p]).normal}"></i>${pnameOf(p)} ${fmt ? fmt(m) : num(m)}`).join(' · ');
    // army value of a unit: cost × health share (like the game's army strength)
    const armyVal = (d) => { const coin = get(d.unit, 'coin') || 0, max = get(d.unit, 'health') || 1; return coin * Math.max(0, d.health == null ? max : d.health) / max; };
    function drawHighlight(x, k, dpr) {
      for (const key of Object.keys(hlInfo)) delete hlInfo[key];
      for (const key of HL_ORDER) {
        if (!hlOn(key) || !HL[key]) continue;
        x.save();
        try { hlInfo[key] = HL[key](x, k, dpr) || ''; } catch (e) { console.error(TAG, key, e); }
        x.restore();
      }
    }
    // strength per hex: every unit's value spread over the tiles nearby (Gaussian, σ 1.8 tiles,
    // up to 4 tiles away), per side (teammates are one side); the strongest side wins the hex
    let strKey = null, strVal = null;
    function strengthMap() {
      const key = sig + '|' + [...hidden].join() + '|' + filterLabel() + '|' + !!S.strEnemies;
      if (key === strKey && strVal) return strVal;
      const list = A.coords(), N = list.length, players = A.players(), me = A.me(), T = territory();
      const sides = new Map(), totals = new Map(), R = 4, s2 = 2 * 1.8 * 1.8;
      for (const c of list) {
        if (!A.has(c)) continue;
        const d = A.ud(c), i = players.indexOf(d.player);
        if (i < 0 || hidden.has(i) || !unitOk(d.unit)) continue;
        if (S.strEnemies && me && friend(me, d.player)) continue;
        const v = armyVal(d);
        if (!(v > 0)) continue;
        const sd = T.side[i];
        let arr = sides.get(sd);
        if (!arr) { arr = new Float32Array(N); sides.set(sd, arr); }
        totals.set(sd, (totals.get(sd) || 0) + v);
        const ux = A.X(c), uy = A.Y(c), px0 = tileX(ux, uy);
        for (let yy = uy - R; yy <= uy + R; yy++) {
          for (let xx = ux - R - 1; xx <= ux + R + 1; xx++) {
            const q = at(xx, yy);
            if (!q) continue;
            const dx = (tileX(xx, yy) - px0) / TW, dy = (yy - uy) * ROW / TW, d2 = dx * dx + dy * dy;
            if (d2 > (R + 0.5) * (R + 0.5)) continue;
            arr[T.index.get(q)] += v * Math.exp(-d2 / s2);
          }
        }
      }
      const best = new Float32Array(N), bestSide = new Int16Array(N).fill(-1), second = new Float32Array(N), secondSide = new Int16Array(N).fill(-1);
      for (const [sd, arr] of sides) {
        for (let i = 0; i < N; i++) {
          const v = arr[i];
          if (v > best[i]) { second[i] = best[i]; secondSide[i] = bestSide[i]; best[i] = v; bestSide[i] = sd; } else if (v > second[i]) { second[i] = v; secondSide[i] = sd; }
        }
      }
      strKey = key; strVal = { best, bestSide, second, secondSide, totals, top: p98(best) };
      return strVal;
    }
    // damage per hex from the log (target, hit back, splash around both)
    function attackData(s) {
      const list = A.coords(), T = territory(), dmg = new Float32Array(list.length), per = new Map();
      let total = 0, n = 0;
      const add = (c, v) => { if (!c || !(v > 0)) return; dmg[T.index.get(c)] += v; total += v; };
      for (const { p, a } of s.list) {
        if (a[0] !== 'a' || hidden.has(p)) continue;
        const c1 = at(a[1], a[2]), c2 = at(a[3], a[4]);
        add(c2, a[5]); add(c1, a[6]);
        if (Array.isArray(a[7]) && c2) ringOf(c2).forEach((q, j) => add(q, a[7][j]));
        if (Array.isArray(a[8]) && c1) ringOf(c1).forEach((q, j) => add(q, a[8][j]));
        n++; per.set(p, (per.get(p) || 0) + 1);
      }
      return { dmg, total, n, per };
    }
    const HL = {
      strength(x, k, dpr) {
        const M = strengthMap(), list = A.coords(), players = A.players();
        const what = [S.strEnemies ? 'enemies only' : '', filtered() ? filterLabel().toLowerCase() : ''].filter(Boolean).join(', ');
        if (!M.top) return 'No units to count' + (what ? ' (' + what + ')' : '') + '.';
        const close = (i) => M.best[i] >= M.top * 0.15 && M.second[i] >= M.best[i] * 0.75 && M.secondSide[i] >= 0;
        if (S.strStyle === 'contrast') {
          // high contrast: the map greyed out; per hex a solid tile in the strongest side's colour,
          // its SIZE = how strong (4 steps), so it reads the same for every colour (black and white
          // too: a light rim around dark colours, a dark rim around light ones); a close call is
          // split in two, the runner-up's colour on the right half
          x.fillStyle = 'rgba(28,32,38,.72)'; x.fillRect(0, 0, x.canvas.width, x.canvas.height);
          const STEP = [0.42, 0.6, 0.78, 0.96], lw = Math.max(1, 0.9 * dpr);
          const rimOf = (col) => { const L = lum(col.normal); return L < 70 ? '#ced4da' : L > 200 ? '#343a40' : col.darkest; };
          list.forEach((c, i) => {
            if (M.bestSide[i] < 0) return;
            const t = Math.min(1, M.best[i] / M.top);
            if (t < 0.08) return;
            const f = STEP[Math.min(3, Math.floor(t * 4))], col = colOf(players[M.bestSide[i]]);
            hexAt(x, c, k, 1 - f); x.fillStyle = col.normal; x.fill();
            if (close(i)) {
              const [cx] = centre(c), X = (cx - geo.ox) * k, col2 = colOf(players[M.secondSide[i]]);
              x.save(); x.beginPath(); x.rect(X, 0, x.canvas.width, x.canvas.height); x.clip();
              hexAt(x, c, k, 1 - f); x.fillStyle = col2.normal; x.fill(); x.restore();
              hexAt(x, c, k, 1 - f); x.lineWidth = lw; x.strokeStyle = '#fff'; x.stroke();
            } else { hexAt(x, c, k, 1 - f); x.lineWidth = lw; x.strokeStyle = rimOf(col); x.stroke(); }
          });
          return `Strongest army nearby${what ? ' (' + what + ')' : ''}, high contrast: bigger tile = stronger (4 steps), split tile = close call (the runner-up on the right).<br>` + perList(M.totals, (m) => num(Math.round(m)));
        }
        list.forEach((c, i) => {
          if (M.bestSide[i] < 0) return;
          const t = Math.min(1, M.best[i] / M.top);
          if (t < 0.05) return;
          const col = colOf(players[M.bestSide[i]]), L = lum(col.normal);
          hexFill(x, c, k, col.normal, 0.14 + 0.6 * t);
          // very dark / very light colours vanish on the terrain: a thin rim of the other kind where strong
          if (t >= 0.35 && (L < 70 || L > 200)) { hexAt(x, c, k, 0.1); x.lineWidth = Math.max(1, 0.7 * dpr); x.strokeStyle = L < 70 ? 'rgba(206,212,218,.7)' : 'rgba(33,37,41,.7)'; x.stroke(); }
        });
        // close calls: a white outline where the runner-up has at least 75 % of the strongest
        x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = Math.max(1, 0.9 * dpr);
        list.forEach((c, i) => {
          if (M.bestSide[i] < 0 || !close(i)) return;
          hexAt(x, c, k, 0.14); x.stroke();
        });
        return `Strongest army nearby${what ? ' (' + what + ')' : ''}: darker = stronger, white outline = close call.<br>` + perList(M.totals, (m) => num(Math.round(m)));
      },
      front(x, k, dpr) {
        const T = territory(), list = A.coords(), players = A.players(), lw = Math.max(1.5 * dpr, 9 * k);
        const sideCol = (sd) => colOf(players[sd]);
        const counts = new Map(); let contested = 0, claimed = 0;
        list.forEach((c, i) => {
          const o = T.owner[i];
          if (o === -1) return;
          hexAt(x, c, k);
          if (o === -2) { x.fillStyle = 'rgba(255,255,255,.45)'; contested++; }
          else { x.fillStyle = sideCol(o).normal; x.globalAlpha = 0.42; counts.set(o, (counts.get(o) || 0) + 1); claimed++; }
          x.fill(); x.globalAlpha = 1;
        });
        // border lines: the shared hex edge between tiles of different sides
        const EDGE = { tr: [[32, 0], [64, 16]], r: [[64, 16], [64, 52]], br: [[64, 52], [32, 68]], bl: [[32, 68], [0, 52]], l: [[0, 52], [0, 16]], tl: [[0, 16], [32, 0]] };
        x.lineCap = 'round';
        for (const [stroke, wd] of [['rgba(0,0,0,.75)', lw + 1.5 * dpr], ['#fff', lw * 0.45]]) {
          x.strokeStyle = stroke; x.lineWidth = wd; x.beginPath();
          list.forEach((c, i) => {
            const o = T.owner[i];
            if (o < 0) return;
            for (const n of ringOf(c)) {
              if (!n) continue;
              const o2 = T.owner[T.index.get(n)];
              if (o2 < 0 || o2 === o) continue;
              const dx = tileX(A.X(n), A.Y(n)) - tileX(A.X(c), A.Y(c)), dy = A.Y(n) - A.Y(c);
              const e = EDGE[dy < 0 ? (dx > 0 ? 'tr' : 'tl') : dy > 0 ? (dx > 0 ? 'br' : 'bl') : (dx > 0 ? 'r' : 'l')];
              const px = tileX(A.X(c), A.Y(c)), py = tileY(A.Y(c));
              x.moveTo((px + e[0][0] - geo.ox) * k, (py + e[0][1] - geo.oy) * k); x.lineTo((px + e[1][0] - geo.ox) * k, (py + e[1][1] - geo.oy) * k);
            }
          });
          x.stroke();
        }
        const all = claimed + contested;
        return 'Who is closest (units and bases, up to 8 tiles)' + (all ? '<br>' + [...counts].sort((a, b) => b[1] - a[1]).map(([o, n]) => `<i style="background:${sideCol(o).normal}"></i>${pnameOf(o)} ${Math.round(100 * n / all)}%`).join(' · ') +
          (contested ? ` · <i style="background:#fff"></i>contested ${num(contested)}` : '') : '.');
      },
      attacks(x, k, dpr) {
        const s = sinceLastTurn();
        if (!s) return LOGNA;
        const D = attackData(s), list = A.coords();
        const top = Math.max(1, ...Array.from(D.dmg).filter((v) => v > 0));
        // pink → crimson per hex, more opaque with more damage
        list.forEach((c, i) => {
          const v = D.dmg[i];
          if (!(v > 0)) return;
          const t = Math.min(1, v / top);
          hexFill(x, c, k, `rgb(${Math.round(255 - 40 * t)},${Math.round(110 - 100 * t)},${Math.round(190 - 140 * t)})`, 0.5 + 0.45 * t);
          x.lineWidth = Math.max(1, 0.8 * dpr); x.strokeStyle = 'rgba(90,0,25,.85)'; hexAt(x, c, k); x.stroke();
        });
        return `<i style="background:linear-gradient(90deg,#ff6ebe,#d70a32)"></i>Attacks ${esc(s.label)}: ${num(D.n)}, ${num(D.total)} damage` + (D.per.size ? '<br>' + perList(D.per) : '.');
      },
      attackLines(x, k, dpr) {
        const s = sinceLastTurn();
        if (!s) return LOGNA;
        const players = A.players(), per = new Map(), lw = Math.max(1.4 * dpr, 9 * k);
        let n = 0, total = 0;
        x.lineCap = 'round';
        for (const { p, a } of s.list) {
          if (a[0] !== 'a' || hidden.has(p)) continue;
          const c1 = at(a[1], a[2]), c2 = at(a[3], a[4]);
          if (!c1 || !c2) continue;
          const col = colOf(players[p]), [x1, y1] = centre(c1), [x2, y2] = centre(c2), d = +a[5] || 0;
          const X1 = (x1 - geo.ox) * k, Y1 = (y1 - geo.oy) * k, X2 = (x2 - geo.ox) * k, Y2 = (y2 - geo.oy) * k;
          for (const [stroke, wd] of [['rgba(0,0,0,.8)', lw + 2 * dpr], [col.normal, lw]]) {
            x.strokeStyle = stroke; x.lineWidth = wd; x.beginPath(); x.moveTo(X1, Y1); x.lineTo(X2, Y2); x.stroke();
          }
          // the target: a burst, bigger with more damage
          const rad = Math.max(3 * dpr, (14 + 6 * Math.sqrt(d)) * k);
          x.beginPath();
          for (let j = 0; j < 16; j++) { const rr = j % 2 ? rad * 0.45 : rad, an = j * Math.PI / 8 - Math.PI / 2; if (j) x.lineTo(X2 + rr * Math.cos(an), Y2 + rr * Math.sin(an)); else x.moveTo(X2 + rr * Math.cos(an), Y2 + rr * Math.sin(an)); }
          x.closePath();
          x.fillStyle = '#ff2d55'; x.fill(); x.lineWidth = Math.max(1, dpr); x.strokeStyle = '#fff'; x.stroke();
          n++; total += d; per.set(p, (per.get(p) || 0) + 1);
        }
        return `Attacks ${esc(s.label)}: ${num(n)}, ${num(total)} damage on the targets` + (per.size ? '<br>' + perList(per) : '.');
      },
      moves(x, k, dpr) {
        const s = sinceLastTurn();
        if (!s) return LOGNA;
        const players = A.players(), per = new Map();
        let n = 0;
        x.lineCap = 'round'; x.lineJoin = 'round';
        for (const { p, a } of s.list) {
          if ((a[0] !== 'm' && a[0] !== 'r') || hidden.has(p)) continue;
          const c1 = at(a[1], a[2]), c2 = at(a[3], a[4]);
          if (!c1 || !c2) continue;
          const [x1, y1] = centre(c1), [x2, y2] = centre(c2), col = colOf(players[p]);
          const X1 = (x1 - geo.ox) * k, Y1 = (y1 - geo.oy) * k, X2 = (x2 - geo.ox) * k, Y2 = (y2 - geo.oy) * k;
          const lw = Math.max(1.4 * dpr, 9 * k), ang = Math.atan2(Y2 - Y1, X2 - X1), hl = Math.max(4 * dpr, 26 * k);
          for (const [stroke, wd] of [[col.darkest, lw + 2 * dpr], [col.lighter, lw]]) {
            x.strokeStyle = stroke; x.lineWidth = wd;
            x.beginPath(); x.moveTo(X1, Y1); x.lineTo(X2, Y2);
            x.moveTo(X2 - hl * Math.cos(ang - 0.5), Y2 - hl * Math.sin(ang - 0.5)); x.lineTo(X2, Y2); x.lineTo(X2 - hl * Math.cos(ang + 0.5), Y2 - hl * Math.sin(ang + 0.5));
            x.stroke();
          }
          // where it ended: a dot, so short moves still show on a small map
          x.beginPath(); x.arc(X2, Y2, Math.max(2.2 * dpr, 14 * k), 0, Math.PI * 2);
          x.fillStyle = col.lighter; x.fill(); x.lineWidth = Math.max(1, dpr); x.strokeStyle = col.darkest; x.stroke();
          n++; per.set(p, (per.get(p) || 0) + 1);
        }
        return `Moves ${esc(s.label)}: ${num(n)}` + (per.size ? '<br>' + [...per].map(([p, m]) => `<i style="background:${colOf(players[p]).normal}"></i>${pnameOf(p)} ${num(m)}`).join(' · ') : '.');
      },
      builds(x, k, dpr) {
        const s = sinceLastTurn();
        if (!s) return LOGNA;
        // coins spent per base: a circle as big as the spending
        const players = A.players(), spent = new Map(), per = new Map();
        const unitById = new Map(safe(() => A.units(), []).map((u) => [get(u, 'unitId'), u]));
        for (const { p, a } of s.list) {
          if (a[0] !== 'b' || hidden.has(p)) continue;
          const c = at(a[1], a[2]), u = unitById.get(a[3]);
          if (!c) continue;
          const cost = (u && get(u, 'coin')) || 0, key = A.X(c) + ',' + A.Y(c);
          const e = spent.get(key) || { c, p, coins: 0, n: 0 };
          e.coins += cost; e.n++; spent.set(key, e);
          per.set(p, (per.get(p) || 0) + cost);
        }
        const max = Math.max(1, ...[...spent.values()].map((e) => e.coins));
        for (const e of [...spent.values()].sort((a, b) => b.coins - a.coins)) {
          const [cx, cy] = centre(e.c), col = colOf(players[e.p]);
          const rad = Math.max(3 * dpr, 70 * k * Math.sqrt(e.coins / max) * 1.6);
          x.beginPath(); x.arc((cx - geo.ox) * k, (cy - geo.oy) * k, rad, 0, Math.PI * 2);
          x.fillStyle = col.normal; x.globalAlpha = 0.55; x.fill(); x.globalAlpha = 1;
          x.lineWidth = Math.max(1, 1.5 * dpr); x.strokeStyle = col.darkest; x.stroke();
        }
        return `Coins spent on units ${esc(s.label)}` + (per.size ? '<br>' + perList(per) : ': none.');
      },
      captures(x, k, dpr) {
        const list = captures(), mine = A.me(), lines = [];
        for (const c of list) {
          const d = A.ud(c), td = A.td(c), col = colOf(d.player), [cx, cy] = centre(c);
          const X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k, rad = Math.max(6 * dpr, 70 * k);
          x.beginPath(); x.arc(X, Y, rad, 0, Math.PI * 2);
          x.lineWidth = Math.max(3, 4 * dpr); x.strokeStyle = '#000'; x.stroke();
          x.lineWidth = Math.max(2, 2.4 * dpr); x.strokeStyle = col.normal; x.stroke();
          const whose = td && td.player ? (td.player === mine ? 'your' : esc(get(td.player, 'username') || '?') + "'s") : 'a neutral';
          lines.push(`<i style="background:${col.normal}"></i>${d.player === mine ? 'You' : esc(get(d.player, 'username') || '?')} on ${whose} base <a href="#" data-jump="${A.X(c)},${A.Y(c)}">${A.X(c)}, ${A.Y(c)}</a>`);
        }
        return list.length ? lines.slice(0, 8).join('<br>') + (lines.length > 8 ? `<br>… ${lines.length - 8} more` : '') : 'No captures in progress right now.';
      },
      trails(x, k, dpr) {
        const H = histData();
        if (!H) return LOGNA;
        const hi = past ? past.round : H.R, lo = Math.max(0, hi - S.histN), players = A.players(), per = new Map();
        const lw = Math.max(1.2 * dpr, 7 * k), rDot = Math.max(1.6 * dpr, 11 * k);
        const P = (i) => { const c = H.m.coords[i], X = (tileX(c.x, c.y) + TW / 2 - geo.ox) * k, Y = (tileY(c.y) + TH / 2 - geo.oy) * k; return [X, Y]; };
        x.lineCap = 'round'; x.lineJoin = 'round';
        let n = 0, lost = 0;
        for (const t of H.tracks) {
          if (t.p == null || hidden.has(t.p) || !unitOk(unitObj(H.m, t.uid))) continue;
          const seg = [];
          for (let j = 1; j < t.pts.length; j++) if (t.rs[j] > lo && t.rs[j] <= hi) seg.push(j);
          if (!seg.length) continue;
          const col = colOf(players[t.p]);
          // older parts fainter: the outline first, then the colour, segment by segment
          for (const [stroke, wd, a0] of [[col.darkest, lw + 1.6 * dpr, 0.35], [col.normal, lw, 0.25]]) {
            x.strokeStyle = stroke; x.lineWidth = wd;
            for (const j of seg) {
              const [X1, Y1] = P(t.pts[j - 1]), [X2, Y2] = P(t.pts[j]);
              x.globalAlpha = a0 + (1 - a0) * (t.rs[j] - lo) / Math.max(1, hi - lo);
              x.beginPath(); x.moveTo(X1, Y1); x.lineTo(X2, Y2); x.stroke();
            }
          }
          x.globalAlpha = 1;
          const [Xe, Ye] = P(t.pts[seg[seg.length - 1]]);
          const end = seg[seg.length - 1] === t.pts.length - 1;
          if (end && t.dead != null && t.dead <= hi) {
            // lost there: a ×
            const q = rDot * 1.1;
            for (const [stroke, wd] of [['#000', Math.max(2, 2.6 * dpr)], ['#fff', Math.max(1, 1.2 * dpr)]]) {
              x.strokeStyle = stroke; x.lineWidth = wd; x.beginPath(); x.moveTo(Xe - q, Ye - q); x.lineTo(Xe + q, Ye + q); x.moveTo(Xe + q, Ye - q); x.lineTo(Xe - q, Ye + q); x.stroke();
            }
            lost++;
          } else {
            x.beginPath(); x.arc(Xe, Ye, rDot, 0, Math.PI * 2); x.fillStyle = col.normal; x.fill();
            x.lineWidth = Math.max(1, 0.9 * dpr); x.strokeStyle = '#fff'; x.stroke();
          }
          n++; per.set(t.p, (per.get(t.p) || 0) + 1);
        }
        const span = lo + 1 >= hi ? `round ${hi}` : `rounds ${lo + 1}–${hi}`;
        return `Unit paths over ${span}${past ? '' : ' (up to now)'}: ${num(n)} units moved${lost ? `, ${num(lost)} of them lost (×)` : ''}` + (per.size ? '<br>' + perList(per) : '.');
      },
      used(x, k, dpr) {
        if (past) return 'Not in the past view (slide back to now).';
        if (!myTurn()) return 'Only on your turn.';
        // the map dims; yours: used grey, untouched ringed in white, miners at work plain
        const T = touched(), me = A.me(), col = colOf(me), r = Math.max(1.6 * dpr, 17 * k);
        x.fillStyle = 'rgba(20,24,30,.45)';
        x.fillRect(0, 0, x.canvas.width, x.canvas.height);
        for (const c of T.used) {
          const [cx, cy] = centre(c), X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k;
          x.beginPath(); x.arc(X, Y, r, 0, Math.PI * 2);
          x.fillStyle = '#9aa0a6'; x.fill();
          x.lineWidth = Math.max(1, r * 0.35); x.strokeStyle = '#3d4248'; x.stroke();
        }
        for (const c of T.parked) {
          const [cx, cy] = centre(c), X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k;
          x.beginPath(); x.arc(X, Y, r * 0.85, 0, Math.PI * 2);
          x.fillStyle = col.darker; x.fill();
          x.lineWidth = Math.max(1, r * 0.3); x.strokeStyle = col.darkest; x.stroke();
        }
        for (const c of T.fresh) {
          const [cx, cy] = centre(c), X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k;
          x.beginPath(); x.arc(X, Y, r * 1.15, 0, Math.PI * 2);
          x.fillStyle = col.normal; x.fill();
          x.lineWidth = Math.max(1.5, r * 0.45); x.strokeStyle = '#fff'; x.stroke();
        }
        const all = T.used.length + T.fresh.length + T.parked.length;
        return `<i style="background:${col.normal};outline-color:#fff"></i>not touched yet ${num(T.fresh.length)} · <i style="background:#9aa0a6"></i>moved or used ${num(T.used.length)} (of ${num(all)}).` +
          (T.parked.length ? `<br><i style="background:${col.darker}"></i>miners at work, left out: ${num(T.parked.length)}` : '') +
          (T.fresh.length ? '' : '<br>Every unit has done something this turn.');
      },
      empty(x, k, dpr) {
        const list = freeBases(), col = colOf(A.me());
        for (const c of list) {
          const [cx, cy] = centre(c), X = (cx - geo.ox) * k, Y = (cy - geo.oy) * k, rad = Math.max(5 * dpr, 60 * k);
          x.beginPath(); x.arc(X, Y, rad, 0, Math.PI * 2);
          x.lineWidth = Math.max(2, 3 * dpr); x.strokeStyle = '#000'; x.stroke();
          x.lineWidth = Math.max(1, 1.6 * dpr); x.strokeStyle = col.lightest; x.stroke();
        }
        return A.me() ? `Your bases with no unit on them: ${num(list.length)}.` : 'Only for players in this game.';
      },
    };

    // ---- bookmark pins ---------------------------------------------------------
    function drawPins() {
      if (!pinsEl) return;
      const k = scale();
      pinsEl.innerHTML = marks.map((m, i) => `<span class="pin" style="left:${((m.x - geo.ox) * k).toFixed(1)}px;top:${((m.y - geo.oy) * k).toFixed(1)}px">${i + 1}</span>`).join('');
    }

    // ---- the icon strip --------------------------------------------------------------
    // You pick which tools sit in the strip (pin them in the … menu); all of them are in the menu.
    const STRIP_ITEMS = ['layer', 'players', 'units', 'nextUnit', 'nextBase', 'marks', 'groups', 'history'].concat(HL_KEYS.map((k) => 'hl:' + k));
    const STRIP_DEFAULT = ['layer', 'players', 'nextUnit', 'marks', 'groups', 'history', 'hl:strength', 'hl:front', 'hl:attacks', 'hl:moves', 'hl:trails', 'hl:used'];
    if (!Array.isArray(S.strip)) S.strip = STRIP_DEFAULT.slice();
    else if (!(S.ver >= 6)) for (const k of ['history', 'hl:trails']) if (!S.strip.includes(k)) S.strip.push(k); // v0.6: the new tools once
    S.ver = 6; save();
    const pinned = (key) => S.strip.includes(key);
    const LABEL = { layer: 'Map layer (terrain / control)', players: 'Players (show / hide)', units: 'Unit filter', nextUnit: 'Next unit with moves', nextBase: 'Next empty base', marks: 'Bookmarks', groups: 'Overlay groups', history: 'History (rounds back)' };
    const MENU_ICON = { layer: 'terrain', players: 'players', units: 'filter', nextUnit: 'nextUnit', nextBase: 'nextBase', marks: 'mark', groups: 'groups', history: 'history' };
    const badge = (n) => (n > 0 ? `<span class="bd">${n > 99 ? '99+' : n}</span>` : '');
    function stripItem(key, c) {
      if (key === 'layer') return `<button type="button" class="si" data-act="layer" data-tip="layer" aria-label="Map layer: ${S.layer}">${S.layer === 'control' ? ICON.control : ICON.terrain}</button>`;
      if (key === 'players') {
        // colour dots, four to a cell; hollow = hidden, white ring = you
        let h = '';
        for (let i = 0; i < c.players.length; i += 4) {
          h += '<div class="pl">';
          for (let j = i; j < Math.min(c.players.length, i + 4); j++) {
            const col = colOf(c.players[j]);
            h += `<button type="button" class="dot${hidden.has(j) ? ' off' : ''}${j === c.mi ? ' me' : ''}" style="--c:${col.normal};--d:${col.darkest}" data-player="${j}" data-tip="player:${j}" aria-pressed="${!hidden.has(j)}" aria-label="Player ${j + 1}${j === c.mi ? ' (you)' : ''}"></button>`;
          }
          h += '</div>';
        }
        return h;
      }
      if (key === 'units') return `<button type="button" class="si${filtered() ? ' warn' : ''}" data-act="units" data-tip="units" aria-label="Unit filter">${ICON.filter}</button>`;
      if (key === 'nextUnit') return `<button type="button" class="si${c.turn && c.units ? '' : ' dis'}" data-act="nextUnit" data-tip="nextUnit" aria-label="Next unit with moves">${ICON.nextUnit}${c.turn ? badge(c.units) : ''}</button>`;
      if (key === 'nextBase') return `<button type="button" class="si${c.free ? '' : ' dis'}" data-act="nextBase" data-tip="nextBase" aria-label="Next empty base">${ICON.nextBase}${badge(c.free)}</button>`;
      if (key === 'marks') return `<button type="button" class="si" data-act="marks" data-tip="marks" aria-label="Bookmarks">${ICON.mark}${badge(marks.length)}</button>`;
      if (key === 'groups') return `<button type="button" class="si" data-act="groups" data-tip="groups" aria-label="Overlay groups">${ICON.groups}${badge(S.groups.length)}</button>`;
      if (key === 'history') return `<button type="button" class="si${S.histOpen ? ' on' : ''}${past ? ' warn' : ''}" data-act="history" data-tip="history" aria-pressed="${!!S.histOpen}" aria-label="History: rounds back">${ICON.history}</button>`;
      const it = c.hls.find((q) => 'hl:' + q.k === key);
      if (!it || (!it.avail && !it.on)) return '';
      return `<button type="button" class="si${it.on ? ' on' : ''}" data-act="hl" data-hl="${it.k}" data-tip="hl:${it.k}" aria-pressed="${it.on}" aria-label="${it.label}">${ICON['hl_' + it.k]}${it.sit ? badge(it.n) : ''}</button>`;
    }
    let stripHtml = '';
    function renderStrip() {
      if (!strip) return;
      const c = { players: A.players(), mi: meIdx(), turn: myTurn(), hls: hlItems(), free: freeBases().length };
      c.units = c.turn ? usable().size : 0;
      let h = '';
      for (const key of STRIP_ITEMS) if (pinned(key)) h += stripItem(key, c);
      // the … menu; its badge = overlays that are on but not in the strip
      const offStrip = c.hls.filter((it) => it.on && !pinned('hl:' + it.k)).length;
      h += `<button type="button" class="si${offStrip ? ' on' : ''}" data-act="more" data-tip="more" aria-label="All tools">${ICON.more}${badge(offStrip)}</button>`;
      if (h === stripHtml) return;
      stripHtml = h;
      const cells = strip.children.length;
      strip.innerHTML = h;
      if (strip.children.length !== cells) place(); // the strip may need another column
      else if (tip) renderTip();
    }

    // ---- tooltips and popovers ---------------------------------------------------
    // Hover (or focus) an icon: a small card beside the window, on the strip's side.
    // Some cards are interactive (the mouse can move onto them).
    let tip = null, tipShowT = 0, tipHideT = 0, renaming = null; // renaming: { kind: 'mark' | 'group', i }
    const isRen = (kind, i) => !!renaming && renaming.kind === kind && renaming.i === i;
    const INTERACTIVE = (key) => ['units', 'marks', 'settings', 'groups', 'more', 'history', 'hl:strength'].includes(key) || (key === 'hl:captures' && hlOn('captures'));
    function tipTarget(e) { const el = e.target && e.target.closest && e.target.closest('[data-tip]'); return el && root.contains(el) ? el : null; }
    function onOver(e) {
      const el = tipTarget(e);
      if (!el || busy) return;
      clearTimeout(tipHideT); clearTimeout(tipShowT);
      if (tip && tip.key === el.dataset.tip) return;
      // an interactive card is up (… menu, bookmarks …): the mouse may cross other icons on its way
      // to it, so switch only after resting on one; another card: switch at once; none: short pause
      if (tip && INTERACTIVE(tip.key)) tipShowT = setTimeout(() => { if (!hovPop) openTip(el); }, 300);
      else if (tip) openTip(el); else tipShowT = setTimeout(() => openTip(el), 140);
    }
    function onOut(e) {
      const el = tipTarget(e);
      if (!el) return;
      if (e.relatedTarget && el.contains(e.relatedTarget)) return;
      clearTimeout(tipShowT);
      scheduleHide();
    }
    function scheduleHide() {
      clearTimeout(tipHideT);
      tipHideT = setTimeout(() => {
        if (!tip || hovPop || renaming) return;
        if (pop.contains(document.activeElement)) return;
        if (INTERACTIVE(tip.key) && strip.matches(':hover')) return; // still on the way to it over the strip
        const over = root.querySelector(`[data-tip="${tip.key}"]:hover`);
        if (over) return;
        hideTip();
      }, 220);
    }
    function openTip(el) { if (el) openTipKey(el.dataset.tip); }
    function openTipKey(key) {
      if (!key || S.docked) return;
      tip = { key };
      renderTip();
    }
    function hideTip() {
      clearTimeout(tipShowT); clearTimeout(tipHideT);
      tip = null; renaming = null; hovPop = false;
      if (pop) { pop.style.display = 'none'; pop.innerHTML = ''; }
      applyOpacity();
    }
    function renderTip() {
      if (!tip || !pop) return;
      const ae = document.activeElement;
      if (pop.contains(ae) && ae && ae.tagName === 'INPUT') { positionPop(); return; } // typing or dragging the slider
      const html = tipHtml(tip.key);
      if (!html) { hideTip(); return; }
      pop.classList.toggle('ia', INTERACTIVE(tip.key));
      if (pop.innerHTML !== html) pop.innerHTML = html;
      pop.style.display = 'block';
      positionPop();
      const ren = pop.querySelector('.ren');
      if (ren && document.activeElement !== ren) { ren.focus(); ren.select(); }
    }
    function positionPop() {
      if (!tip) return;
      const k = kf(), V = vpRect(), rr = root.getBoundingClientRect();
      const el = root.querySelector(`[data-tip="${tip.key}"]`) || root.querySelector('[data-tip="more"]'), er = el ? el.getBoundingClientRect() : rr;
      pop.style.transform = `scale(${k})`;
      const pw = pop.offsetWidth * k, ph = pop.offsetHeight * k, gap = 6 * k;
      const leftSide = S.corner[1] === 'r' || maxed; // the strip is on the window's left
      let x = leftSide ? rr.left - gap - pw : rr.right + gap;
      if (x < V.L + 2 || x + pw > V.L + V.W - 2) {
        x = leftSide ? rr.right + gap : rr.left - gap - pw;
        // no room on either side (max size): next to the strip, over the map
        if (x < V.L + 2 || x + pw > V.L + V.W - 2) { const sr = strip.getBoundingClientRect(); x = sr.right + gap; }
      }
      x = Math.max(V.L + 2, Math.min(V.L + V.W - pw - 2, x));
      const y = Math.max(V.T + 2, Math.min(V.T + V.H - ph - 2, er.top + er.height / 2 - 14 * k));
      pop.style.left = x + 'px'; pop.style.top = y + 'px';
    }
    const pname = (p, i) => esc(get(p, 'username') || 'Player ' + (i + 1));
    // the symbols' legend: this map's building types and the unit groups on the board
    function symbolLegend() {
      if (S.symbols === 'plain') return '';
      const kinds = buildingKinds().list, row = (pic, label) => `<span class="sy"><img src="${pic}" alt="" width="18" height="18">${esc(label)}</span>`;
      const bases = kinds.map((kd) => row(legendPic('b' + kd.tileId, (x) => baseSymbol(x, 18, 18, kd, TA_NEUTRAL, 0.5, 1.2)), kd.title));
      const groups = new Map();
      for (const c of A.coords()) {
        if (!A.has(c)) continue;
        const u = A.ud(c).unit;
        if (!u || isCapturing(u)) continue;
        const gr = groupOf(u), gk = gr.move + ' ' + gr.weight + ' ' + gr.role;
        if (!groups.has(gk)) groups.set(gk, gr);
      }
      const ord = { land: 0, water: 1, air: 2, light: 0, heavy: 1, stealth: 2 };
      const units = [...groups.values()].sort((a, b) => (!!a.role - !!b.role) || ord[a.move] - ord[b.move] || ord[a.weight] - ord[b.weight])
        .map((gr) => row(legendPic('u' + gr.move + gr.weight + gr.role, (x) => unitMarker(x, 18, 18, gr, 7.5, '#c4c9cf', '#3f454c', '#3f454c', 1.4)), gr.role || gr.move + ' · ' + gr.weight));
      return `<div class="lg sym">${bases.length ? '<b>Bases</b>' + bases.join('') : ''}${units.length ? '<b>Units</b>' + units.join('') : ''}</div>` +
        '<div class="hint">Symbols show when the map is big enough to read them (big size, or resize it); "plain" in the gear card.</div>';
    }
    function tipHtml(key) {
      const players = A.players(), mi = meIdx();
      if (key === 'layer') {
        const head = S.layer === 'control'
          ? '<div class="pt">Control view</div><div class="hint">Who owns which base. Click: terrain view.</div>'
          : '<div class="pt">Terrain view</div><div class="hint">Tile colours. Click: control view (who owns which base).</div>';
        return head + symbolLegend();
      }
      if (key.startsWith('player:')) {
        const i = +key.slice(7), p = players[i];
        if (!p) return '';
        let un = 0;
        for (const c of A.coords()) if (A.has(c) && A.ud(c).player === p) un++;
        const team = players.map((q, j) => (j !== i && friend(p, q) ? j : -1)).filter((j) => j >= 0);
        return `<div class="pt"><i style="background:${colOf(p).normal}"></i>${pname(p, i)}${i === mi ? ' (you)' : ''}</div>` +
          `<div class="lg">${num(baseCounts()[i])} bases · ${num(un)} units${get(p, 'defeated') ? ' · defeated' : ''}${team.length ? '<br>Team: ' + team.map((j) => `<i style="background:${colOf(players[j]).normal}"></i>${pname(players[j], j)}`).join(' ') : ''}</div>` +
          `<div class="hint">Click: ${hidden.has(i) ? 'show on' : 'hide from'} the mini-map.</div>`;
      }
      if (key === 'units') {
        const types = new Map();
        let shownN = 0, allN = 0;
        for (const c of A.coords()) {
          if (!A.has(c)) continue;
          const d = A.ud(c), i = players.indexOf(d.player);
          if (i < 0 || hidden.has(i)) continue;
          allN++; if (unitOk(d.unit)) shownN++;
          const id = get(d.unit, 'unitId');
          if (!types.has(id)) types.set(id, { u: d.unit, n: 0, enemy: 0 });
          const t = types.get(id); t.n++; if (A.me() && !friend(A.me(), d.player)) t.enemy++;
        }
        let h = `<div class="pt">Units${filtered() ? `<span class="gc">${num(shownN)} of ${num(allN)}</span>` : ''}</div><div class="chips">` +
          GROUPS.map((gname) => `<button type="button" class="chip${filt.groups.has(gname) && !filt.types.size ? ' on' : ''}" data-group="${gname}" aria-pressed="${filt.groups.has(gname)}">${gname}</button>`).join('') + '</div><div class="tl">';
        const tl = [...types.values()].sort((a, b) => GROUPS.indexOf(get(a.u, 'type')) - GROUPS.indexOf(get(b.u, 'type')) || b.n - a.n);
        for (const t of tl) {
          const id = get(t.u, 'unitId'), on = filt.types.has(id);
          h += `<button type="button" class="r ty${on ? ' on' : ''}" data-type="${id}" aria-pressed="${on}" title="${esc(get(t.u, 'type') || '')}"><span class="sq"></span><span class="n">${esc(get(t.u, 'title') || '?')}</span><span class="c">${A.me() ? num(t.enemy) + ' / ' : ''}${num(t.n)}</span></button>`;
        }
        if (!tl.length) h += '<div class="hint">No units shown.</div>';
        h += '</div>';
        if (filt.types.size || filt.groups.size < GROUPS.length) h += '<button type="button" class="r add" data-act="clearTypes"><span class="n">Show all units</span></button>';
        return h + `<div class="hint">${A.me() ? 'Numbers: enemies / all. ' : ''}Only these are drawn; army strength follows.</div>`;
      }
      if (key === 'nextUnit') {
        const turn = myTurn(), n = turn ? usable().size : 0;
        return `<div class="pt">Next unit with moves${turn ? `<span class="gc">${num(n)}</span>` : ''}</div><div class="hint">${turn ? (n ? 'Selects your next unit that can still act and shows it.' : 'All your units are done.') : 'Only on your turn.'}</div>`;
      }
      if (key === 'nextBase') {
        const n = freeBases().length;
        return `<div class="pt">Next empty base<span class="gc">${num(n)}</span></div><div class="hint">${A.me() ? 'Your bases with no unit on them, one after another.' : 'Only for players in this game.'}</div>`;
      }
      if (key === 'marks') {
        let h = '<div class="pt">Bookmarks</div><div class="tl">';
        marks.forEach((m, i) => {
          h += isRen('mark', i)
            ? `<div class="r"><span class="num">${i + 1}</span><input class="ren" data-ren="${i}" value="${esc(m.name)}" maxlength="40" aria-label="Bookmark name"></div>`
            : `<div class="r" data-mark="${i}" role="button" tabindex="0" title="Go there · double-click the name to rename"><span class="num">${i + 1}</span><span class="n" data-name="${i}">${esc(m.name)}</span>` +
              `<button type="button" class="x" data-del="${i}" title="Delete" aria-label="Delete bookmark ${esc(m.name)}">×</button></div>`;
        });
        h += '</div>';
        if (marks.length < 9) h += '<button type="button" class="r add" data-act="addMark"><span style="width:16px;text-align:center;font-weight:700">+</span><span class="n">Save current view</span></button>';
        return h + `<div class="hint">${marks.length ? 'Click to go there, double-click to rename. ' : ''}Up to 9 per map.</div>`;
      }
      if (key === 'groups') {
        let h = '<div class="pt">Overlay groups' + (S.hl.length ? `<span class="gc">${S.hl.length} on</span>` : '') + '</div><div class="tl">';
        S.groups.forEach((gr, i) => {
          const icons = gr.keys.map((q) => ICON['hl_' + q] || '').join('');
          h += isRen('group', i)
            ? `<div class="r"><input class="ren" data-gren="${i}" value="${esc(gr.name)}" maxlength="40" aria-label="Group name"></div>`
            : `<div class="r${sameSet(gr.keys, S.hl) ? ' on' : ''}" data-grp="${i}" role="button" tabindex="0" title="Show these overlays (click again: all off) · double-click the name to rename"><span class="n" data-gname="${i}">${esc(gr.name)}</span><span class="gi">${icons}</span>` +
              `<button type="button" class="x" data-gdel="${i}" title="Delete" aria-label="Delete group ${esc(gr.name)}">×</button></div>`;
        });
        if (!S.groups.length) h += '<div class="hint">No groups yet.</div>';
        h += '</div>';
        if (S.hl.length && S.groups.length < 12 && !S.groups.some((q) => sameSet(q.keys, S.hl))) h += `<button type="button" class="r add" data-act="saveGroup"><span style="width:16px;text-align:center;font-weight:700">+</span><span class="n">Save the ${S.hl.length} overlay${S.hl.length > 1 ? 's' : ''} on now</span><span class="gi">${S.hl.map((q) => ICON['hl_' + q] || '').join('')}</span></button>`;
        if (S.hl.length) h += '<button type="button" class="r add" data-act="allOff"><span class="n">Turn all overlays off</span></button>';
        return h + '<div class="hint">A group turns on its overlays together (the others off); click it again to turn them off.</div>';
      }
      if (key === 'history') {
        const H = histData(), why = !A.turnLog() ? 'The game log isn\'t loaded yet.' : A.name === 'classic' && !log.args ? 'The starting board is missing: the script came too late (reload the page).' : 'No history yet.';
        let h = `<div class="pt">History${past ? `<span class="gc">round ${past.round} · ${past.back} back</span>` : '<span class="gc">now</span>'}</div>`;
        if (!H) return h + `<div class="hint">${why}</div>`;
        h += `<div class="lg">Slide back through the match: the last ${S.histN} rounds one by one, before that every 5th round. The map shows the board at the end of that round (tinted); overlays use it, attacks / moves / builds show that round's. Unit trails show the paths before it.</div>`;
        h += '<div class="lg" style="margin:4px 0 0">Rounds one by one:</div><div class="chips">' + [3, 5, 8, 10].map((v) => `<button type="button" class="chip${S.histN === v ? ' on' : ''}" data-hn="${v}" aria-pressed="${S.histN === v}">${v}</button>`).join('') + '</div>';
        return h + `<div class="hint">Click the icon: ${S.histOpen ? 'hide the slider (back to now)' : 'show the slider under the map'}. ${H.R} rounds, replayed from the log in ${H.ms} ms, nothing fetched.</div>`;
      }
      if (key === 'more') {
        const hls = hlItems(), turn = myTurn();
        let h = '<div class="pt">All tools</div><div class="tl big">';
        for (const k2 of STRIP_ITEMS) {
          const it = k2.startsWith('hl:') ? hls.find((q) => 'hl:' + q.k === k2) : null;
          const lab = it ? it.label : LABEL[k2];
          const icon = it ? ICON['hl_' + it.k] : ICON[k2 === 'layer' && S.layer === 'control' ? 'control' : MENU_ICON[k2]];
          const dis = it ? !it.avail && !it.on : (k2 === 'nextUnit' && !(turn && usable().size)) || (k2 === 'nextBase' && !freeBases().length) || (k2 === 'history' && !histData());
          const act = it ? `data-act="hl" data-hl="${it.k}"` : k2 === 'players' ? 'data-act="noop"' : `data-act="${k2}"`;
          const cnt = it ? (it.sit ? num(it.n) : '') : k2 === 'nextUnit' ? (turn ? num(usable().size) : '') : k2 === 'nextBase' ? num(freeBases().length) : k2 === 'marks' ? num(marks.length) : k2 === 'groups' ? num(S.groups.length) : '';
          h += `<div class="r mi${it && it.on ? ' on' : ''}${dis ? ' dis' : ''}" data-row="${k2}">` +
            `<button type="button" class="mb" ${act}>${icon}<span class="n">${lab}</span>${cnt ? `<span class="c">${cnt}</span>` : ''}</button>` +
            `<button type="button" class="pinb${pinned(k2) ? ' on' : ''}" data-pin="${k2}" title="${pinned(k2) ? 'In the strip (click: menu only)' : 'Put it in the strip'}" aria-label="Show ${esc(lab)} in the strip" aria-pressed="${pinned(k2)}">${ICON.pin}</button></div>`;
        }
        return h + '</div><div class="hint">Click a tool to use it. The pin (yellow) puts it in the strip beside the map.</div>';
      }
      if (key.startsWith('hl:')) {
        const k = key.slice(3), it = hlItems().find((q) => q.k === k);
        if (!it) return '';
        const on = hlOn(k);
        let h = `<div class="pt">${it.label}${it.sit ? `<span class="gc">${num(it.n)}</span>` : ''}</div>` +
          (on && hlInfo[k] ? `<div class="lg">${hlInfo[k]}</div>` : `<div class="lg">${descOf(k)}</div>`);
        if (k === 'strength') h += `<div class="chips"><button type="button" class="chip${S.strEnemies ? '' : ' on'}" data-act="strAll">All players</button><button type="button" class="chip${S.strEnemies ? ' on' : ''}" data-act="strEnemies">Enemies only</button></div>` +
          `<div class="chips"><button type="button" class="chip${S.strStyle === 'contrast' ? '' : ' on'}" data-act="strSoft" aria-pressed="${S.strStyle !== 'contrast'}">Soft</button><button type="button" class="chip${S.strStyle === 'contrast' ? ' on' : ''}" data-act="strContrast" aria-pressed="${S.strStyle === 'contrast'}">High contrast</button></div>`;
        return h + `<div class="hint">Click the icon: ${on ? 'turn off' : 'show on the map'}. Several overlays can be on together.</div>`;
      }
      if (key === 'settings') {
        const rnd = S.since === 'round';
        return '<div class="pt">Mini-map</div>' +
          `<label class="op">See-through <input type="range" data-k="op" min="25" max="100" step="5" value="${Math.round(S.opacity * 100)}" aria-label="Opacity when the mouse is elsewhere"></label>` +
          '<div class="lg" style="margin-top:6px">Attacks, moves and builds:</div>' +
          `<div class="chips"><button type="button" class="chip${rnd ? '' : ' on'}" data-since="mine" aria-pressed="${!rnd}">since my last turn</button><button type="button" class="chip${rnd ? ' on' : ''}" data-since="round" aria-pressed="${rnd}">one round back</button></div>` +
          '<div class="lg" style="margin-top:6px">Bases and units:</div>' +
          `<div class="chips"><button type="button" class="chip${S.symbols !== 'plain' ? ' on' : ''}" data-sym="symbols" aria-pressed="${S.symbols !== 'plain'}">symbols</button><button type="button" class="chip${S.symbols === 'plain' ? ' on' : ''}" data-sym="plain" aria-pressed="${S.symbols === 'plain'}">plain</button></div>` +
          `<div class="hint">${rnd ? 'One round back: everyone\'s last round up to now, you included (like Player Stats).' : 'Since my last turn: what the others did since you last played.'} Spectators always get one round back.</div>` +
          '<div class="hint" style="margin-top:4px">Pick the strip\'s icons in the … menu. Drag the title bar to move the window (it snaps to a corner), the corner grip to resize; ⤢ makes it big. It keeps its size when you zoom the page.</div>';
      }
      if (key === 'max') return `<div class="hint">${maxed ? 'Back to the normal size (Esc).' : 'Big: the map as large as the screen allows (Esc or click again to go back).'}</div>`;
      if (key === 'hide') return '<div class="hint">Hide: tuck it into a tab at the screen edge.</div>';
      return '';
    }

    // reading order (top to bottom), continuing after `from`
    const order = (list) => list.slice().sort((a, b) => A.Y(a) - A.Y(b) || A.X(a) - A.X(b));
    let lastUnit = null, lastBase = null;
    function nextOf(list, last) {
      if (!list.length) return null;
      const L = order(list);
      if (!last) return L[0];
      const i = L.findIndex((c) => A.Y(c) > A.Y(last) || (A.Y(c) === A.Y(last) && A.X(c) > A.X(last)));
      return L[i < 0 ? 0 : i];
    }
    function goTo(c, select) {
      const [wx, wy] = centre(c);
      if (select) A.select(c);
      jumpWorld(wx, wy);
    }
    function afterFilter() { syncHead(); draw(); renderTip(); }
    function onClick(e) {
      const t = e.target;
      const ac = t.closest('[data-act]'), act = ac && ac.dataset.act;
      if (act === 'noop') return;
      if (act === 'layer') { S.layer = S.layer === 'terrain' ? 'control' : 'terrain'; save(); told(); terrainKey = null; draw(); renderTip(); return; }
      if (act === 'hide') { hideTip(); S.docked = true; save(); place(); return; }
      if (act === 'max') { setMax(!maxed); return; }
      if (act === 'units' || act === 'marks' || act === 'groups' || act === 'more') { openTipKey(act); return; }
      if (act === 'history') { toggleHist(); if (!tip) openTipKey('history'); return; }
      if (act === 'hPrev') { stepHist(-1); return; }
      if (act === 'hNext') { stepHist(1); return; }
      if (act === 'hNow') { if (past) setHist(null); return; }
      const hn = t.closest('[data-hn]');
      if (hn) { S.histN = +hn.dataset.hn; save(); told(); applyPast(); sig = safe(signature, sig); draw(); renderTip(); return; }
      if (!act && t.closest('[data-tip="settings"]')) { openTipKey('settings'); return; }
      if ((act === 'nextUnit' || act === 'nextBase') && past) setHist(null); // they act on the live board
      if (act === 'nextUnit') { const sel = safe(() => (A.name === 'classic' ? g.getMap().getSelectedCoordinate() : g.getSelectedCoordinate()), null); const c = nextOf([...usable()], sel || lastUnit); if (c) { lastUnit = c; goTo(c, true); } return; }
      if (act === 'nextBase') { const c = nextOf(freeBases(), lastBase); if (c) { lastBase = c; goTo(c, myTurn()); } return; }
      if (act === 'hl') { const k = ac.dataset.hl; toggleHl(k); if (tip) renderTip(); else openTipKey('hl:' + k); return; }
      if (act === 'strSoft' || act === 'strContrast') { S.strStyle = act === 'strContrast' ? 'contrast' : 'soft'; save(); told(); draw(); renderTip(); return; }
      if (act === 'strEnemies' || act === 'strAll') { S.strEnemies = act === 'strEnemies'; save(); told(); draw(); renderTip(); return; }
      if (act === 'clearTypes') { filt.types.clear(); filt.groups = new Set(GROUPS); afterFilter(); return; }
      if (act === 'saveGroup') {
        let n = S.groups.length + 1;
        while (S.groups.some((q) => q.name === 'Group ' + n)) n++;
        S.groups.push({ name: 'Group ' + n, keys: S.hl.slice() });
        save(); renderStrip(); renderTip(); return;
      }
      if (act === 'allOff') { S.hl = []; save(); draw(); renderTip(); return; }
      const pn = t.closest('[data-pin]');
      if (pn) {
        const key = pn.dataset.pin, i = S.strip.indexOf(key);
        if (i >= 0) S.strip.splice(i, 1); else S.strip.push(key);
        save(); renderStrip(); renderTip(); return;
      }
      const sy = t.closest('[data-sym]');
      if (sy) { S.symbols = sy.dataset.sym === 'plain' ? 'plain' : 'symbols'; save(); told(); draw(); renderTip(); return; }
      const sn = t.closest('[data-since]');
      if (sn) { S.since = sn.dataset.since === 'round' ? 'round' : 'mine'; save(); told(); sinceKey = null; draw(); renderTip(); return; }
      const pl = t.closest('[data-player]');
      if (pl && root.contains(pl)) { const i = +pl.dataset.player; if (hidden.has(i)) hidden.delete(i); else hidden.add(i); draw(); renderTip(); return; }
      const grp = t.closest('[data-group]');
      if (grp) {
        const gname = grp.dataset.group;
        if (filt.types.size) { filt.types.clear(); filt.groups = new Set([gname]); }
        else if (filt.groups.size === GROUPS.length) filt.groups = new Set([gname]); // first click: only this group
        else if (filt.groups.has(gname)) { filt.groups.delete(gname); if (!filt.groups.size) filt.groups = new Set(GROUPS); }
        else filt.groups.add(gname);
        afterFilter(); return;
      }
      const ty = t.closest('[data-type]');
      if (ty) { const id = +ty.dataset.type; if (filt.types.has(id)) filt.types.delete(id); else filt.types.add(id); afterFilter(); return; }
      const jp = t.closest('[data-jump]');
      if (jp) { e.preventDefault(); const [jx, jy] = jp.dataset.jump.split(',').map(Number); const c = at(jx, jy); if (c) goTo(c, false); return; }
      if (act === 'addMark') {
        const v = safe(() => A.view(), null);
        if (!v) return;
        let n = marks.length + 1;
        while (marks.some((m) => m.name === 'View ' + n)) n++;
        marks.push({ name: 'View ' + n, x: Math.round((v.x0 + v.x1) / 2), y: Math.round((v.y0 + v.y1) / 2) });
        saveMarks(); drawPins(); renderStrip(); renderTip(); return;
      }
      const del = t.closest('[data-del]');
      if (del) { marks.splice(+del.dataset.del, 1); saveMarks(); drawPins(); renderStrip(); renderTip(); return; }
      const gdel = t.closest('[data-gdel]');
      if (gdel) { S.groups.splice(+gdel.dataset.gdel, 1); save(); renderStrip(); renderTip(); return; }
      const mk = t.closest('[data-mark]');
      if (mk && e.detail < 2) { const m = marks[+mk.dataset.mark]; if (m) jumpWorld(m.x, m.y); return; }
      const gr = t.closest('[data-grp]');
      if (gr && e.detail < 2) { applyGroup(+gr.dataset.grp); renderTip(); }
    }
    function onDbl(e) {
      const n = e.target.closest('[data-name],[data-gname]');
      if (!n || !pop.contains(n)) return;
      renaming = n.dataset.name != null ? { kind: 'mark', i: +n.dataset.name } : { kind: 'group', i: +n.dataset.gname };
      renderTip();
      const inp = pop.querySelector('.ren');
      if (!inp) { renaming = null; return; }
      const done = (keep) => {
        if (!renaming) return;
        const R = renaming; renaming = null;
        const v = inp.value.trim();
        if (keep && v) {
          if (R.kind === 'mark' && marks[R.i]) { marks[R.i].name = v; saveMarks(); }
          if (R.kind === 'group' && S.groups[R.i]) { S.groups[R.i].name = v; save(); }
        }
        inp.blur();
        renderTip();
        scheduleHide();
      };
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') done(true); else if (ev.key === 'Escape') done(false); });
      inp.addEventListener('blur', () => done(true));
    }

    // ---- follow the board -----------------------------------------------------------
    function tick() {
      if (past) { const k0 = past.key; applyPast(); if (!past || past.key !== k0) { sig = safe(signature, sig); draw(); } }
      const s = safe(signature, null);
      if (s !== null && s !== sig) { sig = s; draw(); }
      else if (s !== null && s !== drawnSig) draw();
    }

    build();
    sig = safe(signature, '');
    place();
    applyOpacity();
    requestAnimationFrame(viewLoop);
    setInterval(tick, 600);
    // tile sprites may finish loading after us: redraw the terrain once they're readable
    let tries = 0;
    const tSprites = setInterval(() => { tries++; const n = tcCache.size; terrainKey = null; draw(); if (tcCache.size === n && tries > 3 || tries > 20) clearInterval(tSprites); }, 1500);

    // ---- settings window (settings.user.js), if installed ----------------------
    // Only the real settings; the window's place and size, tucked / big, the slider open, the
    // overlays on now, the strip's icons, bookmarks and groups stay in the mini-map's own cards.
    // The see-through slider shows %, stored as before (S.opacity 0.25–1): a getter that is not
    // saved (not enumerable, so JSON.stringify leaves it out).
    Object.defineProperty(S, 'seeThrough', { get: () => Math.round(S.opacity * 100), enumerable: false, configurable: true });
    const SET_KEYS = ['layer', 'opacity', 'since', 'strEnemies', 'strStyle', 'symbols', 'histN'];
    const applySetting = (key) => {
      if (key === 'opacity' || key === 'seeThrough') { applyOpacity(); return; }
      if (key === 'layer') terrainKey = null;
      if (key === 'since') sinceKey = null;
      if (key === 'histN') applyPast();
      sig = safe(signature, sig);
      draw(); if (tip) renderTip();
    };
    const settingsDef = {
      id: 'mini-map', name: 'Mini-map', version: VERSION, category: 'Information',
      description: 'A floating map of the whole board: click or drag on it to move the view there.',
      options: [
        { key: 'layer', type: 'choice', label: 'Map layer', help: 'Terrain: tile colours. Control: who owns which base.', choices: [{ value: 'terrain', label: 'Terrain' }, { value: 'control', label: 'Control' }] },
        { key: 'symbols', type: 'choice', label: 'Bases and units', help: 'Symbols show when the map is big enough to read them (big size, or resize it).', choices: [{ value: 'symbols', label: 'symbols' }, { value: 'plain', label: 'plain' }] },
        { key: 'seeThrough', type: 'number', label: 'See-through', help: 'Opacity when the mouse is elsewhere.', min: 25, max: 100, step: 5, unit: '%', live: true },
        { key: 'since', type: 'choice', label: 'Attacks, moves and builds', help: "Since my last turn: what the others did since you last played. One round back: everyone's last round up to now, you included (like Player Stats). Spectators always get one round back.",
          choices: [{ value: 'mine', label: 'since my last turn' }, { value: 'round', label: 'one round back' }], list: true },
        { key: 'strEnemies', type: 'choice', label: 'Army strength', choices: [{ value: false, label: 'All players' }, { value: true, label: 'Enemies only' }] },
        { key: 'strStyle', type: 'choice', label: 'Army strength look', help: 'High contrast: the map greyed out, bigger tile = stronger, split tile = close call; reads the same for black and white players.',
          choices: [{ value: 'soft', label: 'Soft' }, { value: 'contrast', label: 'High contrast' }] },
        { key: 'histN', type: 'choice', label: 'History: rounds one by one', help: 'The last rounds one by one, before that every 5th round.', choices: [3, 5, 8, 10] },
      ],
      get: () => S,
      set(key, value) {
        if (key === 'seeThrough') S.opacity = Math.max(0.25, Math.min(1, Number(value) / 100));
        else if (SET_KEYS.includes(key)) S[key] = value;
        else return;
        save(); applySetting(key);
      },
      // the real settings only: place, size, strip, bookmarks and groups stay
      reset() { for (const k of SET_KEYS) S[k] = DEFAULTS[k]; save(); terrainKey = null; sinceKey = null; applyOpacity(); applySetting('histN'); },
    };
    const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);

    w.TA = Object.assign(w.TA || {}, {
      miniMap: {
        frontend: A.name, game: g, version: VERSION, settings: S,
        show: () => { S.docked = false; save(); place(); },
        hide: () => { hideTip(); S.docked = true; save(); place(); },
        jumpWorld: (wx, wy) => { jumpWorld(wx, wy); return true; },
        jump: (x, y) => { const c = at(x, y); if (c) { const [wx, wy] = centre(c); jumpWorld(wx, wy); } return !!c; },
        // open the card of an icon (as on hover); returns its text
        tip: (key) => { const el = root.querySelector(`[data-tip="${key}"]`); if (!el) return null; openTip(el); return pop.textContent; },
        since: () => { const s = sinceLastTurn(); return s ? { label: s.label, n: s.list.length, moves: s.list.filter((e) => e.a[0] === 'm' || e.a[0] === 'r').length, builds: s.list.filter((e) => e.a[0] === 'b').length, attacks: s.list.filter((e) => e.a[0] === 'a').length } : null; },
        highlights: () => hlItems().filter((it) => it.avail || it.on).map((it) => it.k + (it.sit ? ':' + it.n : '')),
        max: (v) => { setMax(v === undefined ? !maxed : v); return maxed; },
        // history: open the slider and show round r (null / 'now': now); returns where it is
        history: (r) => { if (r !== undefined) { if (!S.histOpen) toggleHist(true); setHist(r === 'now' ? null : r); }
          const H = histData(); return { open: !!S.histOpen, round: past ? past.round : null, back: past ? past.back : 0, stops: H ? H.stops : [], rounds: H ? H.R : 0, ms: H ? H.ms : null }; },
        // the replayed board at the end of round r: units [x, y, unitId, player, health], owners [x, y, player]
        boardAt: (r) => { const H = histData(), sn = H && H.snaps.get(r); if (!sn) return null; const u = [], o = [];
          H.m.coords.forEach((c, i) => { if (sn.uid[i] != null) u.push([c.x, c.y, sn.uid[i], sn.up[i], sn.uh[i]]); if (sn.owner[i] >= 0) o.push([c.x, c.y, sn.owner[i]]); }); return { units: u, owners: o }; },
        trails: () => { const H = histData(); return H ? H.tracks.map((t) => ({ p: t.p, uid: t.uid, pts: t.pts.map((i) => [H.m.coords[i].x, H.m.coords[i].y]), rs: t.rs.slice(), dead: t.dead })) : null; },
        strength: () => { const M = strengthMap(), out = {}; for (let i = 0; i < M.bestSide.length; i++) if (M.bestSide[i] >= 0 && M.best[i] >= M.top * 0.05) out[M.bestSide[i]] = (out[M.bestSide[i]] || 0) + 1; return { hexes: out, totals: Object.fromEntries(M.totals) }; },
        attackHexes: () => { const s = sinceLastTurn(); if (!s) return null; const D = attackData(s), out = {}; A.coords().forEach((c, i) => { if (D.dmg[i] > 0) out[A.X(c) + ',' + A.Y(c)] = D.dmg[i]; }); return { total: D.total, n: D.n, hexes: out }; },
        captures: () => captures().map((c) => [A.X(c), A.Y(c)]),
        filter: () => ({ groups: [...filt.groups], types: [...filt.types], label: filterLabel() }),
        territory: () => { const T = territory(), out = {}; for (const o of T.owner) out[o] = (out[o] || 0) + 1; return out; },
        state: () => ({ docked: S.docked, corner: S.corner, width: S.width, mapWidth: MW, maxed, layer: S.layer, hl: S.hl.slice(), groups: S.groups.map((q) => q.name), since: S.since, strip: S.strip.slice(), tip: tip ? tip.key : null, past: past ? past.round : null, histOpen: !!S.histOpen, symbols: Object.assign({ mode: S.symbols }, symShown),
          zoom: { k: kf(), browser: 1 / zf(), pinch: pinch() }, icons: [...strip.querySelectorAll('[data-tip]')].map((el) => el.dataset.tip),
          view: safe(() => A.view(), null), geo, marks: marks.slice(), hidden: [...hidden], usable: myTurn() ? usable().size : null, free: freeBases().length }),
        redraw: () => { terrainKey = null; draw(); },
        // timings in ms: board fingerprint, full redraw (terrain too), normal redraw
        perf: () => { const t0 = performance.now(); signature(); const t1 = performance.now(); terrainKey = null; draw(); const t2 = performance.now(); draw(); const t3 = performance.now();
          return { signature: +(t1 - t0).toFixed(2), full: +(t2 - t1).toFixed(2), redraw: +(t3 - t2).toFixed(2) }; },
      },
    });
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ---------------------------------------------------------------------------
  // HOOKS: find the game instance on either frontend (same method as the other
  // scripts; chains onto their hooks in any order).
  // ---------------------------------------------------------------------------
  let found = false;
  const ours = new WeakSet();
  // classic: the action log only arrives through loadFetchObj (public.json)
  // and the starting board (`initial`) only as a constructor argument; both for the history
  const log = { fetchObj: null, args: null };
  function foundGame(frontend, game, args) {
    if (found || !game) return;
    found = true;
    log.args = args || null;
    if (frontend === 'classic' && fn(game, 'loadFetchObj')) {
      const orig = game.loadFetchObj;
      game.loadFetchObj = function (obj) {
        if (obj && obj.game && obj.game.data) log.fetchObj = obj;
        return orig.apply(this, arguments);
      };
    }
    let A;
    try { A = frontend === 'classic' ? classicAdapter(game) : betaAdapter(game); } catch (e) { console.error(TAG, e); return; }
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      let ok = false;
      try { ok = A.ready() && !!document.body; } catch (e) { /* not yet */ }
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
      if (d.get.__taMiniMap || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taMiniMap = true;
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
    try { marked = !!P.Game.__taMiniMap; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taMiniMap' ? true : Reflect.get(target, k, recv); },
    });
  }
  function checkHooks() {
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  for (const s of document.querySelectorAll('script[src]')) s.addEventListener('load', checkHooks);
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
    s.textContent = '(' + taMiniMapPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();