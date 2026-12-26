// ==UserScript==
// @name         Tiny Attack - Action Preview
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/action-preview/action-preview.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/action-preview/action-preview.user.js
// @description  Select one of your units and hover an enemy it can attack, or an injured friendly unit it can fix, this turn (where it stands, or after moving): a small panel shows the health the units can end with and how likely each is (counter-attack, recoil and wound bonus included; both attacks for a battleship), for every tile you could act from (numbered on the map); splash on nearby units; hover an enemy with nothing selected to see what it could attack next turn (press G to lock it, or one of your own units, then hover any tile: crosses on the units that must be gone before it can reach that tile; every tile shows how many rounds the locked unit needs to stand there; P pins a unit's range so it stays on the map, also over the next turns). Read only: nothing is sent or changed. Works on the classic (view.html) and the beta (test.html) frontend. In Plan Mode (plan-mode.user.js) planned attacks count for the wound bonus.
// @author       you
// @match        https://www.tinyattack.com/*
// @match        https://tinyattack.com/*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * What it shows
 * -------------
 *   With one of your units selected (your turn), hover
 *     - an enemy it can attack, or
 *     - an injured friendly unit it can fix (Medic, Engineer, ...)
 *   this turn, from where it stands or after moving. A panel next to it shows
 *   the result: health before, then every health a unit can end with and
 *   how likely that is (%):
 *       10 →      (10)           <- your unit: nothing can happen to it
 *        %     2  40  55   3
 *       10 →   4   3  [2]  1      <- the enemy (its colour)
 *   Your values on top, the enemy's at the bottom, the % in between. 0 =
 *   destroyed. Values below 0.5 % are left out. Each value fades from its
 *   colour to grey the less likely it is (full colour from 75 %), so a clear
 *   outcome stands out and a close call looks close; the most likely value has
 *   a thick black outline around its digits; when other values are within
 *   CLOSE_CALL (10) % points of it, all of them are white and outlined, so a
 *   close call is clear. A row with fewer values is
 *   centred; a certain result (one value at 100 %) is one centred value.
 *   The wound bonus (if any) is written in a dripping graffiti font at the
 *   panel's bottom-right corner, sticking out a bit: one per option (they can
 *   differ by tile), and per battleship attack. WOUND_FIRE: a cartoon
 *   campfire shoots flame licks (and from +3 some smoke) up behind it, more,
 *   bigger, higher and faster the higher the bonus.
 *   Battleship (two attacks): a "1st" block (after the first attack) and a
 *   "2nd" block (after both).
 *   Fix: only the fixed unit's row: start value, end values, % below.
 *   Acting after a move: every tile the game lets the unit move to (its own
 *   move range, zone of control included) from which the target is in range
 *   is checked. Tiles with the same result form one option: a numbered block
 *   in the panel (best first: enemy left with the least, then you with the
 *   most) and the same number on its tiles on the map. Your own tile is
 *   numbered too when moving gives the same result as staying, so you see
 *   where else you could attack from.
 *
 * Formula (from /help/attack.html, same code as the game's simulator)
 * -------
 *   p = 0.05 * ((A + Ta) - (D + Td) + B) + 0.5, clamped to 0..1
 *   6 rolls per health point of the attacker, damage = hits / 6 (rounded down).
 *   Counter-attack: same formula with the roles swapped, B = 0, with the
 *   defender's health before the attack (damage is applied at the end).
 *   A, D, Ta, Td and health come from the match itself (its unit and terrain
 *   tables), so every rule version a match was started with is handled.
 *
 * Wound bonus B (help page): earlier attacks on the same defender this turn
 *   attacker is ranged (2+ tiles away):        +1 per earlier attack
 *   otherwise, per earlier attack, from:
 *     a distance (2+ tiles from the defender)   +1
 *     the attacker's own tile                   +2 (help page: +1; see below)
 *     a tile next to attacker and defender      +1
 *     the tile opposite the attacker            +3
 *     any other tile next to the defender       +2
 *   Checked against a real finished match (game 32529, 7,160 attacks, replay
 *   = the server's final board): these rules fit the real damage far better
 *   than "+1 per earlier hit"; each line was fitted on its own and matches,
 *   except the own tile: +2, not the +1 the help page says. Bonuses add up.
 *   Earlier attacks: this turn's log from the server (attacks made before the
 *   page was loaded) plus the attacks made on this page, recorded when the
 *   server confirms them. Neither engine updates its log during your turn.
 *   Plan Mode (plan-mode.user.js): while you plan on its virtual board, the
 *   attacks planned so far count too (TA.planMode.extraAttacks()).
 *
 * Battleship: the 2nd attack starts from every way the 1st can end (both
 *   healths), counts the 1st as an earlier attack (+1 wound), and doesn't
 *   happen if either unit is gone by then.
 *
 * Fix (from /help/fix.html): p = 0.05 * F (fix value vs the unit's type),
 *   3 rolls per health point of the fixer, every 3 successes restore 1
 *   health, up to full health. No terrain, no wound bonus.
 *
 * Threat (hover an enemy unit with none of your units selected): the tiles it
 *   could attack next turn (its own team's units don't block it: they can move
 *   first) are shaded in its colour; each of your units in reach
 *   gets a small box "6-4" inside its tile: its most likely health after that attack, from the
 *   enemy's best tile to its worst, each with its % below (no wound bonus, other
 *   enemies not counted). Two attacks (battleship): "6 › 2" = after one attack ›
 *   if both hit that unit (each as a best–worst range when the tiles differ). Hatched tiles and
 *   dimmer dashed boxes: only reachable if your units in its way were gone.
 *   Units whose type the attacker hits harder than its own average (e.g. a
 *   Destroyer vs air): a thin band in the attacker's colour and black (or a badge); every unit:
 *   its tile tinted in its own colour, stronger the more health it would lose (or
 *   tint + edge, or a black line). Both switched on the lock chip ("⚠ tape · ▦ tint").
 *   Press G (changeable) on a hovered enemy to lock it, then hover any tile (one
 *   of your units, or a striped tile): red crosses on your units that must be
 *   gone before it can attack that tile.
 *   P (changeable) pins the hovered unit: its range (light fill + outline) stays on
 *   the map while you do other things, over the next turns too, following the unit
 *   through the action log and your staged moves; P again (or the chip) unpins.
 *   G also locks one of your own units (crosses then on enemy units). While a
 *   unit is locked, every empty tile shows the rounds it needs to stand there:
 *   with units as they stand, terrain only in brackets when that's sooner.
 *
 * Splash (fitted on three real matches, see SPLASH_FROM): on the units next to
 *   the target, and with the target's counter-attack next to the attacker;
 *   splash on the two units themselves is part of their end health.
 *
 * Console: TA.actionPreview.at(x1, y1, x2, y2), .options(x1, y1, x2, y2, kind),
 *          .splash(x1, y1, x2, y2), .blockers(ex, ey, x, y), .lock(x, y), .rounds(x, y),
 *          .attacks(), .debug()
 */

function taActionPreviewPage() {
  'use strict';
  // turned off in the Settings window (settings.user.js): do nothing at all on this page
  try { if (JSON.parse(localStorage.getItem('ta-settings:off') || '[]').includes('action-preview')) { console.log('[TA-action] turned off in Settings'); return; } } catch (e) { /* storage blocked: run */ }

  // up to v0.26.0 the saved keys, marks and pins had names starting with ta-action-preview-: move them once
  for (const k of ['keys', 'marks', 'pins']) {
    try {
      const old = localStorage.getItem('ta-action-preview-' + k);
      if (old === null) continue;
      if (localStorage.getItem('ta-attack-' + k) === null) localStorage.setItem('ta-attack-' + k, old);
      localStorage.removeItem('ta-action-preview-' + k);
    } catch (e) { /* storage blocked or full: defaults */ }
  }

  const TAG = '[TA-action]';
  const VERSION = '1.0.0';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';

  // The wound bonus is written in "a dripping marker" (wickhop, free), cut down
  // to "+" and the digits 0-9 (woff2, base64).
  // true: a campfire burns behind the wound bonus, the bigger the bonus the
  // more and faster the flames (pure CSS, no script loop)
  const WOUND_FIRE = true;
  // Close call: when two or more end values are within this many percentage
  // points of the most likely one, they are all drawn in white (outlined), so
  // it's clear the other result can easily happen too.
  const CLOSE_CALL = 10;
  const DRIP_FONT = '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';

  // ===========================================================================
  // FORMULA (help/attack.html)
  // ===========================================================================
  const ROLLS = 6;

  // Same arithmetic as the help page's simulator, so the numbers match it.
  function binomial(n, p, k) {
    let result = 1;
    for (let i = 0; i < k; i++) result *= (n - i) / (i + 1) * p;
    for (let i = 0; i < n - k; i++) result *= (1 - p);
    return result;
  }

  function hitChance(attack, defense, wound) {
    const p = 0.05 * ((attack - defense) + wound) + 0.5;
    return Math.min(Math.max(p, 0), 1);
  }

  // odds[n] = chance of exactly n points (damage dealt, or health fixed),
  // n = 0..health: `rolls` rolls per health point, each succeeding with
  // chance p, every `rolls` successes are one point (help pages' simulators).
  function rollOdds(p, health, rolls) {
    const h = Math.max(0, Math.floor(health || 0));
    const odds = new Array(h + 1).fill(0);
    if (h === 0) { odds[0] = 1; return odds; }
    for (let i = 0; i <= h; i++) {
      for (let j = 0; j < rolls; j++) odds[i] += binomial(rolls * h, p, i * rolls + j);
    }
    return odds;
  }
  const damageOdds = (attack, defense, wound, health) => rollOdds(hitChance(attack, defense, wound), health, ROLLS);

  // Splash (not on the help pages; fitted on real matches: games 32529, 32989
  // and 31020, 7,486 splashed units incl. 50 from Nuclear Missiles). Every unit
  // next to the target gets its own roll: 6 rolls per health point of the one
  // splashing, the normal hit chance against that unit (its defence and
  // terrain, no wound bonus); 24 hits = 1 damage, then every 6 / splash more
  // hits = 1 more, up to the unit's splash value (splash 1: 24 hits; splash 2:
  // 24 / 27; splash 6: 24, 25, ... 29). Own units next to the target are hit too.
  const SPLASH_FROM = 24, SPLASH_SPAN = 6;
  function splashOdds(p, health, cap) {
    const n = ROLLS * Math.max(0, Math.floor(health || 0)), odds = new Array(cap + 1).fill(0);
    for (let k = 0; k <= n; k++) odds[k < SPLASH_FROM ? 0 : Math.min(cap, 1 + Math.floor((k - SPLASH_FROM) * cap / SPLASH_SPAN))] += binomial(n, p, k);
    return odds;
  }

  // ---- hex geometry (odd rows shifted right) --------------------------------
  const cube = (x, y) => ({ q: x - (y - (y & 1)) / 2, r: y });
  function hexDist(a, b) {
    const p = cube(a.x, a.y), q = cube(b.x, b.y);
    return (Math.abs(p.q - q.q) + Math.abs(p.r - q.r) + Math.abs(p.q + p.r - q.q - q.r)) / 2;
  }
  function isOpposite(p, a, d) {
    const P = cube(p.x, p.y), A = cube(a.x, a.y), D = cube(d.x, d.y);
    return P.q === 2 * D.q - A.q && P.r === 2 * D.r - A.r;
  }

  // Wound bonus for an attack from `a` on `d`, given the positions the earlier
  // attacks on `d` this turn came from.
  function woundBonus(earlier, a, d) {
    const ranged = hexDist(a, d) >= 2;
    let b = 0;
    for (const p of earlier) {
      if (ranged) b += 1;
      else if (hexDist(p, d) >= 2) b += 1;                  // from a distance
      else if (hexDist(p, a) === 1) b += 1;                 // next to attacker and defender
      // (an earlier hit from your own tile counts +2 below: the help page says
      // +1, but 97 such attacks in a real match fit +2 far better)
      else if (isOpposite(p, a, d)) b += 3;                 // across from the attacker
      else b += 2;                                          // other side of the defender
    }
    return b;
  }

  // ===========================================================================
  // ADAPTERS: everything that depends on the frontend
  // ===========================================================================
  const get = (o, name) => {
    const G = 'get' + name[0].toUpperCase() + name.slice(1);
    return fn(o, G) ? o[G]() : o[name];
  };

  // ---- classic: game/view.html, js/game/game.min.js -------------------------
  function classicAdapter(g, ctorArg) {
    const TW = 64, TH = 68, TO = 16;
    const map = () => g.getMap();
    let turnLog = null;
    // The action log (public.json -> game.turn) is private here: read it from
    // what the game loads.
    if (fn(g, 'loadFetchObj')) {
      const orig = g.loadFetchObj;
      g.loadFetchObj = function (obj) {
        try {
          const t = obj && obj.game && obj.game.key && obj.game.data && obj.game.data[0];
          const i = t ? obj.game.key.indexOf('turn') : -1;
          if (i !== -1 && Array.isArray(t[i])) turnLog = JSON.parse(JSON.stringify(t[i]));
        } catch (e) { /* ignore */ }
        return orig.apply(this, arguments);
      };
    }
    return {
      name: 'classic',
      game: g,
      ready: () => !!(map() && map().getCoordinates && map().getCoordinates().length && fn(map(), 'getCanvas') && map().getCanvas()),
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(),
      Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      tile: (c) => c.getTileData().tile,
      selected: () => map().getSelectedCoordinate(),
      canAttack: (a, b) => g.canAttack(a, b),
      canMove: (a, b) => g.canMove(a, b),
      canFix: (a, b) => g.canFix(a, b),
      moveable: (c, renew) => c.getMoveableCoordinates(renew),
      playerColor: (p) => g.getPlayerColor(p),
      siblings: (y) => map().getSiblingMatrix(y),
      thisPlayer: () => g.getThisPlayer(),
      activePlayer: () => g.getActivePlayer(),
      started: () => g.getStarted(),
      finished: () => g.getFinished(),
      round: () => g.getRound(),
      playerIndex: (p) => g.getPlayerIndex(p),
      turnLog: () => turnLog,
      board: () => (fn(map(), 'getCanvas') ? map().getCanvas() : null),
      point(e) {
        const cv = this.board();
        if (!cv) return null;
        const r = cv.getBoundingClientRect();
        if (!r.width) return null;
        const k = cv.width / r.width;
        return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
      },
      // board pixels -> tile, same formula as TAMap.getCoordinateByClick
      tileAt(p, at) {
        const z = map().getZoom();
        const y = Math.floor(p.y / ((TH - TO) * z));
        const x = Math.floor(p.x / (TW * z) - (y % 2) / 2);
        return at(x, y);
      },
      // tile -> rectangle on screen (client pixels)
      screenRect(c) {
        const cv = this.board();
        const r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, right: r.left + (x + TW * z) * k, bottom: r.top + (y + TH * z) * k };
      },
      redrawHook(cb) {
        const orig = g.redraw;
        g.redraw = function () { const r = orig.apply(this, arguments); cb(); return r; };
      },
    };
  }

  // ---- beta: game/test.html, js/phaser/game-test.min.js ---------------------
  function betaAdapter(g) {
    let tw = 64, rowH = 52, measured = false;
    // Tile size in world pixels from the positions the scene gave the tiles
    // (posX = tw * x + tw/2 * (y % 2), posY = rowH * y).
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
      tile: (c) => c.tile.tile,
      selected: () => g.getSelectedCoordinate(),
      canAttack: (a, b) => g.canAttack(a, b),
      canMove: (a, b) => g.canMove(a, b),
      canFix: (a, b) => g.canFix(a, b),
      moveable: (c, renew) => c.getMoveableCoordinates(renew),
      playerColor: (p) => g.getPlayerColor(p),
      siblings: (y) => g.getSiblingMatrix(y),
      thisPlayer: () => g.thisPlayer,
      activePlayer: () => g.activePlayer,
      started: () => g.started,
      finished: () => g.finished,
      round: () => g.round,
      playerIndex: (p) => g.getPlayerIndex(p),
      turnLog: () => g.turn,
      board: () => g.canvas,
      // mouse -> world point through Phaser's camera (pan and zoom)
      point(e) {
        const cv = g.canvas;
        const r = cv.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        const p = cam().getWorldPoint((e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height));
        return { x: p.x, y: p.y };
      },
      tileAt(p, at) {
        measure();
        const y = Math.floor(p.y / rowH);
        const x = Math.floor(p.x / tw - (y % 2) / 2);
        return at(x, y);
      },
      screenRect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        // inverse of getWorldPoint (no rotation): linear in both axes
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = (wx) => r.left + (wx - p0.x) * sx * k, toY = (wy) => r.top + (wy - p0.y) * sy * k;
        return { left: toX(c.posX), top: toY(c.posY), right: toX(c.posX + tw), bottom: toY(c.posY + rowH + tw / 4) };
      },
      redrawHook(cb) {
        const orig = g.changed;
        if (!fn(g, 'changed')) return;
        g.changed = function () { const r = orig.apply(this, arguments); cb(); return r; };
      },
    };
  }

  // ===========================================================================
  // CORE
  // ===========================================================================
  function core(A) {
    const g = A.game;
    const unitStats = (u) => ({
      title: get(u, 'title'), weight: get(u, 'weight'), type: get(u, 'type'),
      defense: Number(get(u, 'defense')) || 0, maxHealth: Number(get(u, 'health')) || 0,
      recoil: Number(get(u, 'recoil')) || 0, splash: Number(get(u, 'splash')) || 0,
    });
    const pos = (c) => ({ x: A.X(c), y: A.Y(c) });
    const tileUnit = (u, c) => {
      const t = A.tile(c);
      return (fn(u, 'hasTileUnitByTile') ? u.hasTileUnitByTile(t) : true) ? (u.getTileUnitByTile(t) || {}) : {};
    };
    const healthOf = (c) => {
      const d = A.ud(c), h = d.health;
      return h == null ? unitStats(d.unit).maxHealth : Number(h);
    };
    const myTurn = () => {
      const me = A.thisPlayer();
      return !!(A.started() && !A.finished() && me != null && A.activePlayer() === me);
    };

    // Own coordinate index (the classic getCoordinateByXY is slow).
    let xyList = null, xyIndex = null;
    function at(x, y) {
      const list = A.coords();
      if (list !== xyList || xyIndex.size !== list.length) {
        xyList = list;
        xyIndex = new Map();
        for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c);
      }
      return xyIndex.get(x + ',' + y) || null;
    }

    // ---- this turn's attacks ------------------------------------------------
    // Server log (attacks sent before the page loaded, or seen by a later
    // fetch) + attacks confirmed on this page that the log doesn't have yet.
    const local = { key: null, list: [] };
    function turnKey() {
      const p = A.activePlayer();
      return p == null ? null : A.round() + ':' + A.playerIndex(p);
    }
    function serverAttacks() {
      const t = A.turnLog(), r = A.round(), p = A.activePlayer();
      if (!t || p == null) return [];
      const acts = (t[r - 1] && t[r - 1][A.playerIndex(p)]) || [];
      const out = [];
      for (const a of acts) {
        if (!Array.isArray(a)) continue;
        if (a[0] === 'a') out.push({ x1: a[1], y1: a[2], x2: a[3], y2: a[4] });
        else if (a[0] === 'attack' && Array.isArray(a[1])) out.push({ x1: a[1][0], y1: a[1][1], x2: a[1][2], y2: a[1][3] });
      }
      return out;
    }
    // Plan Mode (plan-mode.user.js): attacks planned on its virtual board so far
    // (empty when it's not planning). They count for the wound bonus like real ones.
    function plannedAttacks() {
      try {
        const pm = w.TA && w.TA.planMode;
        const list = pm && typeof pm.extraAttacks === 'function' ? pm.extraAttacks() : null;
        return Array.isArray(list) ? list.map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })) : [];
      } catch (e) { return []; }
    }
    // the real attacks of this turn (server log + confirmed on this page)
    function realAttacks() {
      const k = turnKey();
      if (local.key !== k) { local.key = k; local.list = []; }
      const s = serverAttacks();
      return s.concat(local.list.filter((e) => e.seq >= s.length).map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })));
    }
    function attacksThisTurn() {
      return realAttacks().concat(plannedAttacks());
    }
    function record(d) {
      const n = realAttacks().length;
      local.list.push({ x1: d[0], y1: d[1], x2: d[2], y2: d[3], seq: n });
    }

    // Is (to) within `min`..`max` rings of tile `fromC`? The engines' own
    // neighbour rings (getSiblingMatrix), as in their canAttack / canFix.
    // The engines' ring offsets depend only on whether the row is odd or even;
    // asking the engine every time is slow (it builds the whole table), so keep both.
    const sibCache = [null, null];
    const siblings = (y) => sibCache[y & 1] || (sibCache[y & 1] = A.siblings(y));
    function inRings(fromC, to, min, max) {
      const sib = siblings(A.Y(fromC));
      for (let i = min - 1; i < Math.min(sib.length, max); i++) {
        for (const xy of sib[i]) if (A.X(fromC) + xy[0] === to.x && A.Y(fromC) + xy[1] === to.y) return true;
      }
      return false;
    }
    // Can a unit of type `fu`, standing on tile `fromC`, hit a unit with stats
    // `tS` on (x, y)? Same check as the engines' canAttack (type, range with the
    // tile's range bonus), without the "attack step left" and team conditions.
    function inRange(fu, fromC, tS, to) {
      if (!(fu.getAttack(tS.weight, tS.type) > 0)) return false;
      const tu = tileUnit(fu, fromC);
      return inRings(fromC, to, Math.max(1, fu.getAttackRangeMin(tS.weight, tS.type) + (tu.attackRangeMin || 0)),
        Math.max(1, fu.getAttackRangeMax(tS.weight, tS.type) + (tu.attackRangeMax || 0)));
    }
    // Same for fixing (the engines' canFix: fix value > 0, fix range, no tile bonus).
    function inFixRange(fu, fromC, tS, to) {
      if (!(fu.getFix(tS.weight, tS.type) > 0)) return false;
      return inRings(fromC, to, Number(get(fu, 'fixRangeMin')) || 1, Number(get(fu, 'fixRangeMax')) || 1);
    }
    const isEnemy = (a, b) => !(fn(a, 'isTeam') ? a.isTeam(b) : a === b);

    // Move range, the same steps in the same order as the engines'
    // getMoveableCoordinates + hasZoneOfControl, but with our own tile index:
    // the classic engine looks up every neighbour with getCoordinateByXY, which is
    // slow on big maps (~30 ms per unit, up to 200 ms on a 3,900-tile map).
    const ring1 = (c) => { const out = []; for (const xy of siblings(A.Y(c))[0] || []) { const n = at(A.X(c) + xy[0], A.Y(c) + xy[1]); if (n) out.push(n); } return out; };
    // `gone(c)`: treat that unit as not there (what if your front line falls)
    function zocFor(u, player, c, gone) {
      if (!get(u, 'zoc')) return false;
      const has = (n) => A.has(n) && !(gone && gone(n));
      const w = get(u, 'weight'), t = get(u, 'type'), list = ring1(c);
      if (!has(c) || isEnemy(player, A.ud(c).player)) list.push(c);
      for (const n of list) {
        if (!has(n)) continue;
        const nd = A.ud(n);
        if (!isEnemy(player, nd.player)) continue;
        if (nd.unit.getAttack(w, t) > 0 && Math.max(1, nd.unit.getAttackRangeMin(w, t) + (Number(tileUnit(nd.unit, n).attackRangeMin) || 0)) <= 1) return true;
      }
      return false;
    }
    // Safety net: if the game ever changes how movement works, the copy would be
    // wrong. Once per page load a few units are compared with the engine's own
    // move range (in the background); on any difference the engine's (slower)
    // function is used from then on.
    let useEngineMoves = false, movesChecked = false;
    function checkMoves() {
      if (movesChecked) return;
      movesChecked = true;
      const units = A.coords().filter((c) => A.has(c));
      const sample = [];
      for (let i = 0; i < Math.min(6, units.length); i++) sample.push(units[Math.floor((i + 0.5) * units.length / Math.min(6, units.length))]);
      const key = (list) => list.map((c) => A.X(c) + ',' + A.Y(c)).sort().join(' ');
      const next = () => {
        const c = sample.shift();
        if (!c) return;
        try {
          if (A.has(c) && key(ownMoveRange(c)) !== key(A.moveable(c, true) || [])) {
            useEngineMoves = true;
            threats.map.clear(); threats.snap = null; boardVer++; setTimeout(freshThreats, 0);   // redo everything with the game's own
            console.warn(TAG, 'own move range differs from the game\'s at', A.X(c), A.Y(c), '- using the game\'s (slower) from now on');
            return;
          }
        } catch (e) { /* keep ours */ }
        setTimeout(next, 0);
      };
      setTimeout(next, 0);
    }
    const moveRange = (c) => (useEngineMoves ? (A.moveable(c, true) || []).filter((n) => n !== c) : ownMoveRange(c));
    // `seen` (a Set, optional) collects every tile the result depends on: each tile
    // looked at, and its neighbours (zone of control is decided by them).
    function ownMoveRange(c, gone, seen) {
      const d = A.ud(c), u = d.unit, mv = Number(get(u, 'movement')) || 0;
      const has = (n) => A.has(n) && !(gone && gone(n));
      const fringes = [[c]], visited = new Set(), exclude = new Set();
      for (let i = 1; i <= mv; i++) fringes.push([]);
      for (let i = 1; i <= mv; i++) {
        for (const f of fringes[i - 1]) {
          for (const n of ring1(f)) {
            if (visited.has(n)) continue;
            visited.add(n);
            if (seen) { seen.add(n); for (const m of ring1(n)) seen.add(m); }
            const t = A.tile(n);
            if (!(fn(u, 'hasTileUnitByTile') ? u.hasTileUnitByTile(t) : u.getTileUnitByTile(t))) continue;
            const cost = Number(u.getTileUnitByTile(t).movement) || 0;
            if (mv < i + cost) continue;
            if (has(n)) exclude.add(n);
            if (zocFor(u, d.player, n, gone)) fringes[mv].push(n); else fringes[i + cost].push(n);
          }
        }
      }
      const out = [];
      for (let i = 1; i < fringes.length; i++) for (const n of fringes[i]) if (!exclude.has(n)) out.push(n);
      return out;
    }
    // Steps the unit has left (its progression). Using a step uses up every
    // step before it, so after a move only the steps after the move are left.
    const steps = (c) => A.ud(c).progression || [];
    const moveAt = (c) => steps(c).findIndex((st) => st.indexOf('move') !== -1);
    const countAfter = (c, i, what) => steps(c).slice(i).filter((st) => st.indexOf(what) !== -1).length;
    // How many attacks the unit can make (1, or 2 for a battleship), from where
    // it stands or after moving.
    const attacksHere = (c) => Math.min(2, countAfter(c, 0, 'attack'));
    const attacksAfterMove = (c) => (moveAt(c) === -1 ? 0 : Math.min(2, countAfter(c, moveAt(c) + 1, 'attack')));
    const fixAfterMove = (c) => moveAt(c) !== -1 && countAfter(c, moveAt(c) + 1, 'fix') > 0;

    // Every tile the unit on `s` can act on `t` from this turn: its own tile
    // (if the game lets it act right now) and each tile the game lets it move
    // to, if it can still act after the move and `t` is in range from there.
    function sources(s, t, kind) {
      const out = [];
      const tS = unitStats(A.ud(t).unit), to = pos(t), su = A.ud(s).unit;
      if (kind === 'attack') {
        if (A.canAttack(s, t)) out.push({ T: s, n: attacksHere(s) });
        if (attacksAfterMove(s) && isEnemy(A.ud(s).player, A.ud(t).player)) {
          for (const T of moveRange(s)) {
            if (T !== s && !A.has(T) && A.canMove(s, T) && inRange(su, T, tS, to)) out.push({ T, n: attacksAfterMove(s) });
          }
        }
      } else {
        if (A.canFix(s, t)) out.push({ T: s, n: 1 });
        if (fixAfterMove(s) && !isEnemy(A.ud(s).player, A.ud(t).player) && healthOf(t) < tS.maxHealth) {
          for (const T of moveRange(s)) {
            if (T !== s && !A.has(T) && A.canMove(s, T) && inFixRange(su, T, tS, to)) out.push({ T, n: 1 });
          }
        }
      }
      return out;
    }

    const oddsCache = new Map();
    function odds(atk, def, wound, h) {
      const k = atk + '|' + def + '|' + wound + '|' + h;
      if (!oddsCache.has(k)) oddsCache.set(k, damageOdds(atk, def, wound, h));
      return oddsCache.get(k);
    }
    const mean = (o) => (o ? o.reduce((t, p, i) => t + p * i, 0) : 0);

    // Health both units are left with, as the engines apply the result
    // (doAttack): the counter-attack and the attack hit at once (a unit
    // survives only with more health than the damage), then the attacker's
    // recoil, and the defender's recoil only if it hit back.
    // Returns Map "own,foe" -> chance (0 = destroyed).
    // Splash that lands on the two units themselves comes first: sA = the
    // attacker's own splash on itself (attacking from next to the target),
    // sD = the defender's splash on itself (hitting back from next to it).
    function endJoint(attack, counter, hA, hD, recA, recD, sA, sD) {
      const c = counter || [1], out = new Map();
      const hit = (h, dmg) => (h > dmg ? h - dmg : 0);
      for (let i = 0; i < (sA || [1]).length; i++) {
        for (let j = 0; j < (sD || [1]).length; j++) {
          const q = (sA ? sA[i] : 1) * (sD ? sD[j] : 1);
          if (!q) continue;
          const a0 = hit(hA, sA ? i : 0), f0 = hit(hD, sD ? j : 0);
          for (let k = 0; k < c.length; k++) {
            if (!c[k]) continue;
            let a = a0 > 0 ? hit(a0, k) : 0;
            if (a > 0 && recA > 0) a = hit(a, recA);
            for (let d = 0; d < attack.length; d++) {
              const p = attack[d] * c[k] * q;
              if (!p) continue;
              let f = f0 > 0 ? hit(f0, d) : 0;
              if (f > 0 && k > 0 && recD > 0) f = hit(f, recD);
              out.set(a + ',' + f, (out.get(a + ',' + f) || 0) + p);
            }
          }
        }
      }
      return out;
    }
    function marginals(joint, hA, hD) {
      const own = new Array(hA + 1).fill(0), foe = new Array(hD + 1).fill(0);
      for (const [k, p] of joint) { const [a, f] = k.split(',').map(Number); own[a] += p; foe[f] += p; }
      return { own, foe };
    }
    function endHealth(attack, counter, hA, hD, recA, recD) {
      return marginals(endJoint(attack, counter, hA, hD, recA, recD), hA, hD);
    }

    // Splash on the other units: next to the target (the attacker's splash,
    // rolled with its health) and next to the attacker's tile (the target's
    // splash if it hits back, rolled with its health). The two units
    // themselves are left out (their own rows include it). [{ x, y, c, h,
    // mine, dmg: [p0, p1, ...] }] (one battleship attack; units with splash
    // only make one attack).
    function splashAround(s, T, d, hA, hD, hits) {
      const out = [], au = A.ud(s).unit, du = A.ud(d).unit, aS = unitStats(au), dS = unitStats(du);
      const ring = (c) => (siblings(A.Y(c))[0] || []).map((xy) => at(A.X(c) + xy[0], A.Y(c) + xy[1])).filter(Boolean);
      const add = (center, src, srcTile, h, cap) => {
        if (!cap || !(h > 0)) return;
        const sT = tileUnit(src, srcTile);
        for (const n of ring(center)) {
          if (n === T || n === d || n === s || !A.has(n)) continue;
          const nu = A.ud(n).unit, nS = unitStats(nu), nT = tileUnit(nu, n);
          const dmg = splashOdds(hitChance(src.getAttack(nS.weight, nS.type) + (Number(sT.attack) || 0), nS.defense + (Number(nT.defense) || 0), 0), h, cap);
          if (dmg[0] > 0.995) continue;
          const prev = out.find((o) => o.c === n);
          const entry = { x: A.X(n), y: A.Y(n), c: n, h: healthOf(n), player: A.ud(n).player, mine: A.ud(n).player === A.thisPlayer(), dmg };
          if (prev) prev.dmg = addDist(prev.dmg, dmg); else out.push(entry);
        }
      };
      add(d, au, T, hA, aS.splash);
      if (hits) add(T, du, d, hD, dS.splash);
      return out;
    }
    // total of two independent damages
    function addDist(a, b) {
      const o = new Array(a.length + b.length - 1).fill(0);
      a.forEach((p, i) => b.forEach((q, j) => { o[i + j] += p * q; }));
      return o;
    }

    // The attack(s) of the unit on `s` on tile `d`, made from tile `T` (its own
    // tile, or one it moves to first); `n` = 2 for a battleship's two attacks.
    // steps[0] = after the 1st attack, steps[1] = after both: the 2nd attack
    // starts from every way the 1st can end (both healths), counts the 1st as
    // an earlier attack for the wound bonus, and doesn't happen if either unit
    // is gone by then.
    function compute(s, T, d, n, noWound) {
      const au = A.ud(s).unit, du = A.ud(d).unit;
      const aS = unitStats(au), dS = unitStats(du);
      const aT = tileUnit(au, T), dT = tileUnit(du, d);
      const earlier = noWound ? [] : attacksThisTurn()
        .filter((e) => e.x2 === A.X(d) && e.y2 === A.Y(d))
        .map((e) => ({ x: e.x1, y: e.y1 }));
      const hA = healthOf(s), hD = healthOf(d);
      const atk = au.getAttack(dS.weight, dS.type) + (Number(aT.attack) || 0), def = dS.defense + (Number(dT.defense) || 0);
      const hits = inRange(du, d, aS, pos(T));
      const catk = du.getAttack(aS.weight, aS.type) + (Number(dT.attack) || 0), cdef = aS.defense + (Number(aT.defense) || 0);
      // splash: on the units next to the target (and on the attacker itself if
      // it's one of them), and, if the target hits back, the target's splash
      // on the units next to the attacker (and on itself)
      const next = hexDist(pos(T), pos(d)) === 1;
      const selfA = (a) => (aS.splash && next ? splashOdds(hitChance(au.getAttack(aS.weight, aS.type) + (Number(aT.attack) || 0), cdef, 0), a, aS.splash) : null);
      const selfD = (f) => (dS.splash && hits && next ? splashOdds(hitChance(du.getAttack(dS.weight, dS.type) + (Number(dT.attack) || 0), def, 0), f, dS.splash) : null);
      const one = (wound, a, f) => {
        const attack = odds(atk, def, wound, a), counter = hits ? odds(catk, cdef, 0, f) : null;
        return { attack, counter, joint: endJoint(attack, counter, a, f, aS.recoil, dS.recoil, selfA(a), selfD(f)) };
      };
      const wound = woundBonus(earlier, pos(T), pos(d));
      const first = one(wound, hA, hD);
      const out = [Object.assign({ wound }, marginals(first.joint, hA, hD))];
      let wound2 = null;
      if (n > 1) {
        wound2 = woundBonus(earlier.concat([pos(T)]), pos(T), pos(d));
        const both = new Map();
        for (const [k, p] of first.joint) {
          const [a, f] = k.split(',').map(Number);
          if (a === 0 || f === 0) { both.set(k, (both.get(k) || 0) + p); continue; }
          for (const [k2, q] of one(wound2, a, f).joint) both.set(k2, (both.get(k2) || 0) + p * q);
        }
        out.push(Object.assign({ wound: wound2 }, marginals(both, hA, hD)));
      }
      const last = out[out.length - 1];
      const splash = splashAround(s, T, d, hA, hD, hits);
      return { kind: 'attack', from: pos(T), here: T === s, wound, hA, hD, attack: first.attack, counter: first.counter,
        own: out[0].own, foe: out[0].foe, recoilA: aS.recoil, steps: out, last, splash,
        key: [Number(aT.attack) || 0, wound, wound2, hits ? Number(aT.defense) || 0 : 'x', n,
          splash.map((x) => x.x + ',' + x.y + ':' + x.dmg.map(pct).join('/')).join(' ')].join('|') };
    }

    // A fix of the unit on `t` by the unit on `s` (help page "Fix Calculations"):
    // p = 0.05 * F, 3 rolls per health point of the fixer, every 3 successes
    // restore 1 health, up to full health. Terrain and wound don't matter, so
    // every tile it could fix from gives the same result.
    function computeFix(s, T, t) {
      const fu = A.ud(s).unit, tS = unitStats(A.ud(t).unit);
      const F = fu.getFix(tS.weight, tS.type), hF = healthOf(s), hT = healthOf(t);
      const restore = rollOdds(Math.min(Math.max(0.05 * F, 0), 1), hF, 3);
      const foe = new Array(tS.maxHealth + 1).fill(0);
      restore.forEach((p, r) => { foe[Math.min(tS.maxHealth, hT + r)] += p; });
      return { kind: 'fix', from: pos(T), here: T === s, wound: 0, hA: hF, hD: hT, restore, own: null, foe,
        steps: [{ own: null, foe, wound: 0 }], last: { own: null, foe }, key: 'fix' };
    }

    // Tiles with the same result form one option; best option first (enemy
    // left with the least, then you with the most).
    function optionsFor(s, t, kind) {
      const groups = new Map();
      for (const { T, n } of sources(s, t, kind)) {
        const r = kind === 'attack' ? compute(s, T, t, n) : computeFix(s, T, t);
        const g0 = groups.get(r.key);
        if (g0) { g0.tiles.push(r.from); g0.here = g0.here || r.here; } else groups.set(r.key, Object.assign(r, { tiles: [r.from] }));
      }
      return [...groups.values()].sort((a, b) =>
        mean(a.last.foe) - mean(b.last.foe) || mean(b.last.own) - mean(a.last.own) || (b.here - a.here));
    }

    // Attack an enemy; fix an injured friendly unit.
    function previewFor(t) {
      if (!t || !myTurn() || !A.has(t)) return null;
      const s = A.selected();
      if (!s || s === t || !A.has(s) || A.ud(s).player !== A.thisPlayer()) return null;
      const kind = isEnemy(A.ud(s).player, A.ud(t).player) ? 'attack' : 'fix';
      if (kind === 'fix' && !(healthOf(t) < unitStats(A.ud(t).unit).maxHealth)) return null;
      const options = optionsFor(s, t, kind);
      return options.length ? { kind, from: s, to: t, options } : null;
    }

    // ---- colours: attacker = your colour, defender = the enemy's -------------
    // text in a player's colour on our panels: the light tint on the dark panels, the dark
    // tint on the light ones (light theme), so it stays readable
    function textColorOf(p, fallback) {
      if (mono()) return look.theme === 'light' ? '#111111' : '#ffffff';
      if (look.theme !== 'light') return colorOf(p, fallback);
      try { const h = A.playerColor(p).hex; return h.darker || h.normal || fallback; } catch (e) { return fallback; }
    }
    // Monochrome (colour-blind mode 'mono'): white (with the black edges every mark already
    // has) instead of a player's colour; players told apart by number (P1, P2 …) and pattern
    function colorOf(p, fallback) {
      if (mono()) return '#ffffff';
      try { const h = A.playerColor(p).hex; return h.lighter || h.normal || fallback; } catch (e) { return fallback; }
    }
    function edgeOf(p, fallback) {
      if (mono()) return '#ffffff';
      try { const h = A.playerColor(p).hex; return h.normal || fallback; } catch (e) { return fallback; }
    }

    // ---- panel ----------------------------------------------------------------
    // ---- the shared look (settings.user.js, if installed): theme and colour-blind mode ----
    // Without the settings window nothing is stored or sent: the dark look as before, no
    // colour-blind cues. Light: the panels and boxes light grey with dark text. Colour-blind
    // (red-green or blue-yellow): splash boxes on your own units say "yours", and pinned
    // ranges of different players get different dash patterns (else told apart by colour only).
    const look = { theme: 'dark', colorblind: 'off' };
    try { Object.assign(look, JSON.parse(localStorage.getItem('ta-settings:shared') || '{}')); } catch (e) { /* own default */ }
    const colorblind = () => !!look.colorblind && look.colorblind !== 'off';
    const mono = () => look.colorblind === 'mono';
    // a player's number (P1 = the first player), for the labels in Monochrome
    const pnOf = (player) => { try { return 'P' + (A.playerIndex(player) + 1); } catch (e) { return 'P?'; } };
    function applyLook() {
      const h = document.documentElement;
      h.classList.toggle('ta-attack-light', look.theme === 'light');
      h.classList.toggle('ta-attack-cb', colorblind());
      h.classList.toggle('ta-attack-mono', mono());
    }
    document.addEventListener('ta-settings:shared', (e) => {
      Object.assign(look, (e && e.detail) || {});
      applyLook();
      // redraw everything of ours at once
      shownKey = null; splashKey = null; pinsSvgKey = null;
      if (threatBox) threatBox.dataset.key = '';
      if (lockChip) { lockChip.dataset.html = ''; drawLockChip(); }
      schedule();
    });
    let panel = null, marks = null, splashBox = null, threatBox = null;
    function buildPanel() {
      if (panel || !document.body) return;
      const style = document.createElement('style');
      style.textContent = `
        #ta-attack-preview { position: fixed; z-index: 10000; pointer-events: none; display: none;
          background: rgba(48,48,48,.78); color: #fff; border-radius: 10px; padding: 6px 10px 6px;
          font: 13px/1.45 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
          box-shadow: 0 2px 10px rgba(0,0,0,.3); white-space: nowrap; --ta-attack-a: #8ccfff; --ta-attack-d: #ff9b9b; }
        #ta-attack-preview table { border-collapse: separate; border-spacing: 0; }
        #ta-attack-preview td { padding: 0 4px; text-align: right; vertical-align: middle; }
        #ta-attack-preview .ta-attack-b { font-weight: 700; padding-left: 0; padding-right: 6px; }
        #ta-attack-preview .ta-attack-v { font-weight: 700; font-size: 14px; min-width: 2.4ch; text-align: center; padding: 0 6px; }
        #ta-attack-preview .ta-attack-v.ta-attack-top { font-size: 16px; font-weight: 800;
          text-shadow: -2px 0 #000, 2px 0 #000, 0 -2px #000, 0 2px #000,
            -1.5px -1.5px #000, 1.5px -1.5px #000, -1.5px 1.5px #000, 1.5px 1.5px #000; }
        #ta-attack-preview .ta-attack-pl { color: rgba(255,255,255,.45); font-size: 11px; padding-right: 6px; }
        #ta-attack-preview .ta-attack-p { font-size: 11px; text-align: center; padding: 0 6px; }
        #ta-attack-preview .ta-attack-v.ta-attack-solo { text-align: center; }
        #ta-attack-preview .ta-attack-op td, #ta-attack-preview .ta-attack-fp td { line-height: 1.25; }
        #ta-attack-preview .ta-attack-badge { padding: 0 8px 0 0; }
        #ta-attack-preview .ta-attack-badge span { display: inline-block; min-width: 18px; height: 18px; line-height: 18px; border-radius: 4px;
          text-align: center; font-weight: 700; color: #fff; background: #000; }
        @font-face { font-family: 'TA Drip'; src: url(data:font/woff2;base64,${DRIP_FONT}) format('woff2'); }
        #ta-attack-preview .ta-attack-w { position: absolute; font: 34px/1 'TA Drip', ui-monospace, monospace; white-space: nowrap;
          transform: translate(-50%, -50%) rotate(-8deg); -webkit-text-stroke: 1px #000; paint-order: stroke fill;
          text-shadow: -1.5px 0 #000, 1.5px 0 #000, 0 -1.5px #000, 0 1.5px #000, 2px 2px 0 #000; }
        #ta-attack-preview table { position: relative; z-index: 1; }
        #ta-attack-preview .ta-attack-w { z-index: 2; }
        #ta-attack-preview .ta-attack-flame { position: absolute; width: 0; height: 0; z-index: 0; pointer-events: none; }
        #ta-attack-preview .ta-attack-flame i, #ta-attack-preview .ta-attack-flame b { position: absolute; left: var(--fx); top: -6px; animation: ta-attack-lick linear infinite; }
        #ta-attack-preview .ta-attack-flame i { width: 10px; height: 10px; margin: -5px; border-radius: 0 50%; }
        #ta-attack-preview .ta-attack-flame b { width: var(--fz); height: var(--fz); margin: calc(var(--fz) / -2); border-radius: 50%;
          background: #333; opacity: .6; animation-name: ta-attack-smoke; }
        @keyframes ta-attack-lick {
          from { transform: translateY(0) scale(var(--fsc)) scaleX(.55) rotate(45deg); opacity: 1; }
          45%  { opacity: 1; }
          to   { transform: translateY(calc(var(--fr) * -1)) scale(var(--fsc)) scaleX(.55) rotate(45deg); opacity: 0; } }
        @keyframes ta-attack-smoke {
          from { transform: translateY(0) scale(1.3); }
          to   { transform: translate(6px, calc(var(--fr) * -1.6)) scale(0); } }
        @media (prefers-reduced-motion: reduce) { #ta-attack-preview .ta-attack-flame i, #ta-attack-preview .ta-attack-flame b { animation: none; } }
        #ta-attack-preview .ta-attack-k { font-size: 10px; font-weight: 400; color: rgba(255,255,255,.5); margin-right: 10px; }
        #ta-attack-preview .ta-attack-dot td { padding: 3px 0; }
        #ta-attack-preview .ta-attack-dot div { border-top: 1px dotted rgba(255,255,255,.3); }
        #ta-attack-preview .ta-attack-line td { padding: 4px 0; }
        #ta-attack-preview .ta-attack-line div { height: 1px; background: rgba(255,255,255,.18); }
        #ta-attack-marks { position: fixed; left: 0; top: 0; z-index: 9999; pointer-events: none; overflow: visible; }
        #ta-attack-pins { position: fixed; left: 0; top: 0; z-index: 9998; pointer-events: none; overflow: visible; }
        #ta-attack-marks .ta-attack-ants { animation: ta-attack-ants-svg .7s linear infinite; }
        @keyframes ta-attack-ants-svg { to { stroke-dashoffset: -12; } }
        @media (prefers-reduced-motion: reduce) { #ta-attack-marks .ta-attack-ants { animation: none; } }
        #ta-attack-splash .ta-attack-s { position: fixed; z-index: 9999; pointer-events: none; transform: translate(-50%, 0);
          background: rgba(48,48,48,.78); border-radius: 6px; padding: 1px 5px 2px; box-shadow: 0 1px 6px rgba(0,0,0,.3);
          font: 13px/1.2 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace; white-space: nowrap; }
        #ta-attack-splash table { border-collapse: collapse; }
        #ta-attack-splash td { padding: 0 3px; text-align: center; }
        #ta-attack-splash .ta-attack-v { font-weight: 700; }
        #ta-attack-splash .ta-attack-v.ta-attack-top { font-weight: 800;
          text-shadow: -1.5px 0 #000, 1.5px 0 #000, 0 -1.5px #000, 0 1.5px #000, -1px -1px #000, 1px -1px #000, -1px 1px #000, 1px 1px #000; }
        #ta-attack-splash .ta-attack-p { font-size: 10px; }
        #ta-attack-threat .ta-attack-s { position: fixed; z-index: 9999; pointer-events: none; transform: translate(-50%, 0);
          background: rgba(48,48,48,.78); border-radius: 5px; padding: 0 .3em .1em; box-shadow: 0 1px 4px rgba(0,0,0,.3);
          font: 12px/1.1 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace; white-space: nowrap; }
        #ta-attack-threat table { border-collapse: collapse; }
        #ta-attack-threat td { padding: 0 .12em; text-align: center; }
        #ta-attack-threat .ta-attack-p { font-size: .78em; }
        #ta-attack-threat .ta-attack-v { font-weight: 800;
          text-shadow: -1.5px 0 #000, 1.5px 0 #000, 0 -1.5px #000, 0 1.5px #000, -1px -1px #000, 1px -1px #000, -1px 1px #000, 1px 1px #000; }
        #ta-attack-threat .ta-attack-d { color: rgba(255,255,255,.55); }
        #ta-attack-threat .ta-attack-then { padding: 0 .3em; color: rgba(255,255,255,.8); }
        html.ta-attack-light #ta-attack-preview { background: rgba(248,249,250,.92); color: #212529; box-shadow: 0 2px 10px rgba(0,0,0,.2); }
        html.ta-attack-light #ta-attack-preview .ta-attack-pl { color: rgba(0,0,0,.5); }
        html.ta-attack-light #ta-attack-preview .ta-attack-k { color: rgba(0,0,0,.55); }
        html.ta-attack-light #ta-attack-preview .ta-attack-dot div { border-top-color: rgba(0,0,0,.3); }
        html.ta-attack-light #ta-attack-preview .ta-attack-line div { background: rgba(0,0,0,.15); }
        html.ta-attack-light #ta-attack-splash .ta-attack-s, html.ta-attack-light #ta-attack-threat .ta-attack-s { background: rgba(248,249,250,.9); box-shadow: 0 1px 4px rgba(0,0,0,.22); }
        html.ta-attack-light #ta-attack-threat .ta-attack-d { color: rgba(0,0,0,.5); }
        html.ta-attack-light #ta-attack-threat .ta-attack-then { color: rgba(0,0,0,.7); }
        html.ta-attack-light #ta-attack-threat .ta-attack-s.ta-attack-if { background: rgba(248,249,250,.62); outline-color: rgba(0,0,0,.55); }
        html.ta-attack-light #ta-attack-lock { background: rgba(248,249,250,.94); color: #212529; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
        html.ta-attack-mono.ta-attack-light #ta-attack-preview .ta-attack-v.ta-attack-top, html.ta-attack-mono.ta-attack-light #ta-attack-splash .ta-attack-v.ta-attack-top,
        html.ta-attack-mono.ta-attack-light #ta-attack-threat .ta-attack-v { color: #fff !important; }
        #ta-attack-preview .ta-attack-pn { display: inline-block; font: 700 10px/1.2 system-ui, sans-serif; border: 1px solid currentColor; border-radius: 3px; padding: 0 3px; margin-right: 5px; vertical-align: 1px; }
        #ta-attack-splash .ta-attack-own { font: 700 9px/1.1 system-ui, sans-serif; text-align: center; color: #fff; letter-spacing: .04em; text-transform: uppercase;
          text-shadow: -1px 0 #000, 1px 0 #000, 0 -1px #000, 0 1px #000; }
        html.ta-attack-light #ta-attack-splash .ta-attack-own { color: #000; text-shadow: none; }
        #ta-attack-lock { position: fixed; z-index: 10001; display: none; transform: translate(-50%, 0); pointer-events: none;
          background: rgba(48,48,48,.85); color: #fff; border-radius: 5px; padding: 1px 7px 2px; box-shadow: 0 1px 4px rgba(0,0,0,.3);
          font: 11px/1.4 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace; white-space: nowrap; }
        #ta-attack-lock .ta-attack-pin-sq { display: inline-block; width: 9px; height: 9px; margin-left: 4px; border: 1px solid #000; border-radius: 2px; vertical-align: -1px; }
        #ta-attack-lock [data-pin] { cursor: pointer; pointer-events: auto; text-decoration: underline dotted; }
        #ta-attack-lock [data-m] { cursor: pointer; pointer-events: auto; text-decoration: underline dotted; }
        #ta-attack-lock [data-k] { display: inline-block; min-width: 14px; padding: 0 4px; border-radius: 3px; background: #000; font-weight: 700; text-align: center; cursor: pointer; pointer-events: auto; }
        #ta-attack-threat .ta-attack-s.ta-attack-if { background: rgba(48,48,48,.55); opacity: .8; outline: 1.5px dashed rgba(255,255,255,.75); outline-offset: -1px; }
      `;
      document.head.appendChild(style);
      applyLook();
      panel = document.createElement('div');
      panel.id = 'ta-attack-preview';
      document.body.appendChild(panel);
      marks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      marks.id = 'ta-attack-marks';
      document.body.appendChild(marks);
      splashBox = document.createElement('div');
      splashBox.id = 'ta-attack-splash';
      document.body.appendChild(splashBox);
      threatBox = document.createElement('div');
      threatBox.id = 'ta-attack-threat';
      document.body.appendChild(threatBox);
      pinLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      pinLayer.id = 'ta-attack-pins';
      document.body.appendChild(pinLayer);

    }

    const pct = (v) => Math.round(v * 100);
    // Numbers (badge in the panel, outline on the map) appear when the attack
    // needs a move or there is a choice of tiles, also when moving gives the
    // same result as staying (then your own tile is outlined with them); only
    // an attack that can be made from where the unit stands alone has none.
    const numbered = (pv) => pv.options.length > 1 || !pv.options[0].here || pv.options[0].tiles.length > 1;

    // Fading: a value is drawn in its side's colour mixed towards grey by how
    // likely it is (full colour from 75 % up), so a clear outcome stands out
    // and a close call looks close. The most likely value gets a black
    // outline around its digits; in a close call (CLOSE_CALL) every value near
    // the top is white and outlined.
    const FADE_FULL = 0.75, GREY = [118, 118, 118];
    function rgbOf(hex) {
      const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
      if (!m) return null;
      const n = parseInt(m[1], 16);
      return [n >> 16, (n >> 8) & 255, n & 255];
    }
    function fade(hex, p) {
      const c = rgbOf(hex);
      if (!c) return hex;
      const t = Math.min(1, Math.max(0, p / FADE_FULL));
      return 'rgb(' + c.map((v, i) => Math.round(GREY[i] + (v - GREY[i]) * t)).join(',') + ')';
    }

    // The campfire behind a wound bonus (after a CodePen by Adam Cummings,
    // redone in plain CSS): flat flame licks in five colours shoot up from
    // behind the number and fade, dark smoke puffs rise and shrink. Spots,
    // sizes and speeds are spread by fixed formulas, not random. Intensity t:
    // +1 -> 0 (5 licks, low, no smoke) ... +7 and more -> 1 (12 licks, high,
    // fast, 4 puffs).
    function flameFor(w) {
      const t = Math.min(1, Math.max(0, (w - 1) / 6));
      const n = 5 + Math.round(t * 7), dur = 0.75 - 0.3 * t;
      const col = mono() ? ['#f2f2f2', '#d0d0d0', '#b0b0b0', '#888888', '#ffffff'] : ['#fbb03b', '#f7931e', '#ed1c24', '#c1272d', '#fff2e0'];
      let h = `<span class="ta-attack-flame" style="--fr:${Math.round(24 + 30 * t)}px">`;
      for (let i = 0; i < Math.round(t * 4); i++) {
        const d = 2.2 + (i % 3) * 0.3;
        h += `<b style="--fx:${((i * 7) % 11 - 5) * 2}px;--fz:${9 + (i % 3) * 4}px;animation-duration:${d}s;animation-delay:-${(i * d / 4).toFixed(2)}s"></b>`;
      }
      for (let i = 0; i < n; i++) {
        const d = dur * (0.85 + ((i * 5) % 7) * 0.05);
        h += `<i style="background:${col[i % 5]};--fx:${((((i * 37) % 13) - 4) * (1.2 + 1.0 * t)).toFixed(1)}px;` +
          `--fsc:${(1 + ((i * 3) % 5) * 0.3 + t * 0.8).toFixed(2)};animation-duration:${d.toFixed(2)}s;animation-delay:-${(i * d / n).toFixed(2)}s"></i>`;
      }
      return h + '</span>';
    }

    const shown = (dist) => { const v = []; for (let h = dist.length - 1; h >= 0; h--) if (pct(dist[h]) > 0) v.push(h); return v; };
    // A row that can only end one way (no counter, or one result at 100 %)
    const certain = (dist) => { const v = shown(dist); return v.length === 1 && pct(dist[v[0]]) === 100 ? v[0] : null; };

    // One side as rows: end values and their %. `tag` names the rows (o = your
    // unit, f = the other unit, + step suffix); `top` = values above the %
    // (your unit) or below (the other unit), so the % rows meet in the middle.
    // A side with fewer values than the widest row is centred over the
    // columns; a certain result (one value at 100 %, or no counter) is one
    // value, outlined and centred, without a % row. `pre` goes before the
    // start value (wound bonus, step label).
    function sideRows(dist, before, color, tag, top, span, keep, pre) {
      const start = `<td class="ta-attack-b" style="color:${color}">${pre || ''}${before} →</td>`;
      const cls = (k) => tag[0] + k + tag.slice(1); // ov, op, fp, fv (+ 2 for the 2nd attack)
      const one = keep ? before : certain(dist);
      if (one !== null) {
        return [[cls('v'), start + `<td class="ta-attack-v ta-attack-top ta-attack-solo" data-v="${one}" colspan="${Math.max(1, span)}" style="color:${color}">${one}</td>`]];
      }
      const vals = shown(dist), best = dist.indexOf(Math.max(...dist));
      // close call: every value near the top one in white, else only the top one outlined
      const close = vals.filter((h) => pct(dist[h]) >= pct(dist[best]) - CLOSE_CALL);
      const isTop = (h) => (close.length > 1 ? close.indexOf(h) !== -1 : h === best);
      const pad = '<td></td>'.repeat(Math.floor((span - vals.length) / 2));
      const valRow = [cls('v'), start + pad + vals.map((h) => `<td class="ta-attack-v${isTop(h) ? ' ta-attack-top' : ''}${isTop(h) && close.length > 1 ? ' ta-attack-close' : ''}" ` +
        `data-v="${h}" style="color:${isTop(h) && close.length > 1 ? '#fff' : fade(color, dist[h])}">${h}</td>`).join('')];
      const pctRow = [cls('p'), '<td class="ta-attack-pl">%</td>' + pad +
        vals.map((h) => `<td class="ta-attack-p" style="color:${fade(color, dist[h])}">${pct(dist[h])}</td>`).join('')];
      return top ? [valRow, pctRow] : [pctRow, valRow];
    }

    function render(pv, ca, cd) {
      const num = numbered(pv);
      const pnTag = (c) => (mono() ? `<span class="ta-attack-pn">${pnOf(A.ud(c).player)}</span>` : '');
      const tagA = pnTag(pv.from), tagD = pnTag(pv.to);
      return '<table>' + pv.options.map((o, i) => {
        let rows = [];
        if (o.kind === 'fix') {
          // only the fixed unit changes: its start value, end values, % below
          rows = sideRows(o.foe, o.hD, cd, 'f', true, shown(o.foe).length || 1, false, tagD);
        } else {
          const plain = !o.counter && !o.recoilA;
          const span = Math.max(...o.steps.map((st) => Math.max(shown(st.foe).length, plain ? 1 : shown(st.own).length)));
          const two = o.steps.length > 1;
          o.steps.forEach((st, k) => {
            const sfx = k ? '2' : '', label = two ? `<span class="ta-attack-k">${k ? '2nd' : '1st'}</span>` : '';
            if (k) rows.push(['dot', '<td colspan="30"><div></div></td>']);
            const foeRows = sideRows(st.foe, o.hD, cd, 'f' + sfx, false, span, false, tagD);
            foeRows.forEach((r) => { if (r[0] === 'fv' + sfx && st.wound > 0) r[2] = st.wound; });
            rows = rows.concat(sideRows(st.own, o.hA, ca, 'o' + sfx, true, span, plain, tagA + label), foeRows);
          });
        }
        const badge = num ? `<td class="ta-attack-badge" rowspan="${rows.length}"><span>${i + 1}</span></td>` : '';
        return '<tbody>' + (i ? '<tr class="ta-attack-line"><td colspan="30"><div></div></td></tr>' : '') +
          rows.map(([cls, r, w], k) => `<tr class="ta-attack-${cls}"${w ? ` data-w="${w}"` : ''}>${k === 0 ? badge : ''}${r}</tr>`).join('') + '</tbody>';
      }).join('') + '</table>';
    }

    // Next to the enemy: right, left, below or above, whichever stays on
    // screen and covers the fewest of the option tiles (they're on the map).
    function place(rect, avoid) {
      // the wound bonus sticks out on the right: count it as part of the panel
      const xr = panel.querySelector('.ta-attack-w') ? 34 : 0;
      const pw = panel.offsetWidth + xr, ph = panel.offsetHeight, gap = 22;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const cy = (rect.top + rect.bottom) / 2 - ph / 2, cx = (rect.left + rect.right) / 2 - pw / 2;
      // right, left, below, above; then the corners; then the same a tile further out
      const th = rect.bottom - rect.top, spots = [];
      for (const g of [gap, gap + th]) {
        spots.push([rect.right + g, cy], [rect.left - g - pw, cy], [cx, rect.bottom + g], [cx, rect.top - g - ph],
          [rect.right + g, rect.bottom + g / 2], [rect.left - g - pw, rect.bottom + g / 2], [rect.right + g, rect.top - g / 2 - ph], [rect.left - g - pw, rect.top - g / 2 - ph]);
      }
      let best = null;
      spots.forEach(([l, t], i) => {
        const off = Math.max(0, 4 - l) + Math.max(0, l + pw - vw + 4) + Math.max(0, 4 - t) + Math.max(0, t + ph - vh + 4);
        l = Math.max(4, Math.min(l, vw - pw - 4));
        t = Math.max(4, Math.min(t, vh - ph - 4));
        let hits = 0;
        for (const r of avoid || []) if (r.left < l + pw && r.right > l && r.top < t + ph && r.bottom > t) hits++;
        if (rect.left < l + pw && rect.right > l && rect.top < t + ph && rect.bottom > t) hits += 100; // never over the enemy
        const score = hits * 1000 + (off > 0 ? 500 + off : 0) + i;
        if (!best || score < best.score) best = { l, t, score };
      });
      panel.style.left = Math.round(best.l) + 'px';
      panel.style.top = Math.round(best.t) + 'px';
    }

    // Map markers: the tiles of each option outlined (marching ants) with the
    // option's number, clipped to the visible board.
    function drawMarks(pv, fill, edge) {
      if (!marks) return;
      if (!pv || !numbered(pv)) { if (marks.firstChild) marks.innerHTML = ''; return; }
      const b = A.board().getBoundingClientRect();
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      // exactly the visible area in CSS pixels (100vw would include the
      // scrollbar and shift everything), no aspect fitting
      marks.setAttribute('width', vw);
      marks.setAttribute('height', vh);
      marks.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      marks.setAttribute('preserveAspectRatio', 'none');
      let out = `<defs><clipPath id="ta-attack-clip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath></defs><g clip-path="url(#ta-attack-clip)">`;
      pv.options.forEach((o, i) => {
        for (const xy of o.tiles) {
          const c = at(xy.x, xy.y);
          if (!c) continue;
          const r = A.screenRect(c), w = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68;
          const cx = r.left + w / 2, cy = r.top + h / 2;
          const pts = [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]
            .map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
          const sw = Math.max(1.5, w / 26), rad = Math.max(7, w / 6);
          out += `<polygon points="${pts}" fill="${fill}" fill-opacity=".28" stroke="#fff" stroke-width="${sw}" stroke-opacity=".9"/>` +
            `<polygon class="ta-attack-ants" points="${pts}" fill="none" stroke="${edge}" stroke-width="${sw}" stroke-dasharray="6 6"/>` +
            `<rect x="${cx - rad}" y="${cy - rad}" width="${2 * rad}" height="${2 * rad}" rx="${rad * 0.3}" fill="#000"/>` +
            `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-family="ui-monospace,Menlo,Consolas,monospace" font-weight="700" font-size="${rad * 1.3}" fill="#fff">${i + 1}</text>`;
        }
      });
      marks.innerHTML = out + '</g>';
    }

    // ---- threat: an enemy's reach and odds against your units ---------------------
    // Hover an enemy unit with none of your units selected: every tile it could
    // attack next turn (its full steps; from where it stands and from every tile
    // its move range reaches, if it can still attack after moving) is shaded in
    // its colour, and each of your units in reach gets a small box: your unit's
    // health now -> its most likely health after that attack, as a range from
    // the enemy's best tile (worst for you) to its worst (no wound bonus, other
    // enemies' attacks not counted, everything else stays where it is).
    const KINDS = [];
    for (const w of ['Light', 'Heavy', 'Stealth']) for (const t of ['Land', 'Water', 'Air']) KINDS.push({ weight: w, type: t });
    // the units a locked / hovered unit's view is about: for an enemy, your units; for
    // one of your units, the units hostile to you. They are also the ones that can be
    // "gone" in the hatched layer and in the crosses.
    // the units on the same team as the unit on `e` (not itself): they can move out of its way
    function teamOf(e) {
      const p = A.ud(e).player;
      return (n) => n !== e && A.has(n) && !isEnemy(p, A.ud(n).player);
    }
    function targetsOf(e) {
      const me = A.thisPlayer(), own = A.ud(e).player === me;
      return (n) => A.has(n) && n !== e && (own ? me != null && isEnemy(me, A.ud(n).player) : A.ud(n).player === me);
    }
    function threatFor(e, gone, touch) {
      const eu = A.ud(e).unit, prog = get(eu, 'progression') || [];
      const free = (T) => !A.has(T) || (gone && gone(T));
      if (touch) { touch.add(e); for (const m of ring1(e)) touch.add(m); }
      const atkAt = (i) => Math.min(2, prog.slice(i).filter((st) => st.indexOf('attack') !== -1).length);
      const mv = prog.findIndex((st) => st.indexOf('move') !== -1);
      const nHere = atkAt(0), nMove = mv === -1 ? 0 : atkAt(mv + 1);
      const from = [];
      if (nHere) from.push({ T: e, n: nHere });
      if (nMove) for (const T of (gone || touch ? ownMoveRange(e, gone, touch) : moveRange(e))) if (T !== e && free(T)) from.push({ T, n: nMove });
      const kinds = KINDS.filter((k) => eu.getAttack(k.weight, k.type) > 0);
      if (!from.length || !kinds.length) return null;
      const reach = new Set();
      for (const { T } of from) {
        // rings this tile can hit for at least one target type (range + the tile's bonus, as in inRange)
        const tu = tileUnit(eu, T), sib = siblings(A.Y(T));
        const rings = kinds.map((k) => [Math.max(1, eu.getAttackRangeMin(k.weight, k.type) + (tu.attackRangeMin || 0)),
          Math.max(1, eu.getAttackRangeMax(k.weight, k.type) + (tu.attackRangeMax || 0))]);
        const far = Math.min(sib.length, Math.max(...rings.map((r) => r[1])));
        for (let i = 0; i < far; i++) {
          if (!rings.some(([lo, hi]) => i + 1 >= lo && i + 1 <= hi)) continue;
          for (const xy of sib[i]) {
            const X = at(A.X(T) + xy[0], A.Y(T) + xy[1]);
            if (X && X !== e) reach.add(X);
          }
        }
      }
      const units = [], isT = targetsOf(e);
      // type matchup: the types this attacker hits harder than its own average over
      // every type it can hit (e.g. a Destroyer: air 12 vs land 8) are marked "strong"
      const atkAll = kinds.map((k) => eu.getAttack(k.weight, k.type)), atkAvg = atkAll.reduce((a, b) => a + b, 0) / atkAll.length;
      for (const M of reach) {
        if (!isT(M)) continue;
        const mS = unitStats(A.ud(M).unit), ends = [], firsts = [], hM = healthOf(M);
        let loss = 0;   // expected health lost from the attacker's best tile (after all its attacks)
        const likely = (d) => { const v = d.indexOf(Math.max(...d)); return { v, p: d[v] }; };
        for (const { T, n } of from) {
          if (!inRange(eu, T, mS, pos(M))) continue;
          const r = compute(e, T, M, n, true);   // the attacker hits: "foe" = the unit in reach
          ends.push(likely(r.last.foe));
          loss = Math.max(loss, hM - r.last.foe.reduce((t, p, i) => t + p * i, 0));
          // two attacks (battleship): also after the first one alone
          if (r.steps.length > 1) firsts.push(likely(r.steps[0].foe));
        }
        if (!ends.length) continue;
        // best = the tile leaving the unit the most, worst = the least (ties: the more likely one)
        const range = (list) => ({ best: list.reduce((a, b) => (b.v > a.v || (b.v === a.v && b.p > a.p) ? b : a)),
          worst: list.reduce((a, b) => (b.v < a.v || (b.v === a.v && b.p > a.p) ? b : a)) });
        const { best, worst } = range(ends);
        const atk = eu.getAttack(mS.weight, mS.type);
        const u = { c: M, x: A.X(M), y: A.Y(M), h: hM, best: best.v, bestP: best.p, worst: worst.v, worstP: worst.p,
          atk, strong: atk > atkAvg + 1e-9, loss: hM > 0 ? Math.min(1, loss / hM) : 0 };
        // best / worst stay "after all its attacks"; `first` = after one attack (only for two attacks)
        if (firsts.length) { const f = range(firsts); u.first = { best: f.best.v, bestP: f.best.p, worst: f.worst.v, worstP: f.worst.p }; }
        units.push(u);
      }
      if (touch) for (const c of reach) touch.add(c);
      return { e, reach: [...reach], units };
    }
    // Every enemy's threat is worked out ahead, in the background, after the page
    // loads and after every change on the board (the game's redraw), so hovering
    // is a lookup. Whole board: ~0.1 s on a 3,900-tile map with 250 enemies, done in
    // slices of a few ms so the page never stalls. A change (move, attack, a new
    // turn) throws the old results away; hovering before they're ready computes
    // just that enemy on the spot (≤ ~20 ms).
    // The second layer: what it could reach if your units in its way were gone
    // (killed or moved away during your turn): the same calculation with your units
    // left out of its path, minus what it reaches now. Only your units count as
    // removable (enemy units moving aside first is left to your own thinking).
    function threatFull(e) {
      // touch: every tile this result depends on (null = unknown: the engine's own
      // move range is in use, so any change counts)
      const touch = useEngineMoves ? null : new Set();
      // its own team's units don't block it: it can move them out of the way first (v0.23.1);
      // with the game's own move range (fallback) the board as it is
      const team = teamOf(e);
      const now = threatFor(e, useEngineMoves ? null : team, touch);
      if (!now) return now;
      now.touch = touch;
      // the hatched layer needs our own move range (the engine can't leave units out);
      // if the game's own is in use (see checkMoves), there's no hatched layer
      const isT = targetsOf(e), clear = useEngineMoves ? null : threatFor(e, (n) => team(n) || isT(n), touch);
      const inNow = new Set(now.reach), hit = new Set(now.units.map((u) => u.c));
      now.ifReach = clear ? clear.reach.filter((c) => !inNow.has(c)) : [];
      // (not the ones only reachable through their own tile: your unit is in its own way)
      now.ifUnits = clear ? clear.units.filter((u) => !hit.has(u.c) && canReach(e, u.c, isT)) : [];
      return now;
    }
    // Local update: after a change (your move or attack, units fetched from the
    // server) the board is compared with the last one; only enemies whose result
    // depends on a changed tile (`touch`) are worked out again, the rest stay. A
    // new turn or round, or a big change (> 300 tiles), starts over.
    let boardVer = 0, threatKey = null, lastThreatT = null;
    const threats = { ver: -1, turn: null, snap: null, map: new Map(), queue: [], timer: null, redone: 0 };
    const turnNow = () => A.round() + ':' + A.playerIndex(A.activePlayer() || A.thisPlayer());
    function snapshot() {
      const m = new Map();
      for (const c of A.coords()) if (A.has(c)) { const d = A.ud(c); m.set(c, (get(d.unit, 'title') || '') + '|' + A.playerIndex(d.player) + '|' + healthOf(c)); }
      return m;
    }
    function freshThreats() {
      if (threats.ver === boardVer) return;
      threats.ver = boardVer;
      const snap = snapshot(), turn = turnNow(), old = threats.snap;
      threats.snap = snap;
      if (!old || turn !== threats.turn) { threats.turn = turn; threats.map.clear(); threats.queue = []; threats.redone = 0; warmThreats(); return; }
      const changed = [];
      for (const [c, sig] of snap) if (old.get(c) !== sig) changed.push(c);
      for (const c of old.keys()) if (!snap.has(c)) changed.push(c);
      if (!changed.length) return;
      if (changed.length > 300) { threats.map.clear(); threats.queue = []; threats.redone = 0; warmThreats(); return; }
      let n = 0;
      const me = A.thisPlayer();
      for (const [c, th] of threats.map) {
        // (your own units' entries, from locking one, are dropped too but not counted: only enemies are redone ahead)
        if (changed.indexOf(c) !== -1 || !th || !th.touch || changed.some((x) => th.touch.has(x))) { threats.map.delete(c); if (A.has(c) && me != null && isEnemy(me, A.ud(c).player)) n++; }
      }
      threats.redone = n;
      warmThreats();
    }
    function threatOf(t) {
      freshThreats();
      if (!threats.map.has(t)) { try { threats.map.set(t, threatFull(t)); } catch (err) { console.error(TAG, err); threats.map.set(t, null); } }
      return threats.map.get(t);
    }
    function warmThreats() {
      const me = A.thisPlayer();
      if (me == null) return;
      threats.queue = A.coords().filter((c) => A.has(c) && isEnemy(me, A.ud(c).player) && !threats.map.has(c));
      if (threats.timer) return;
      const step = () => {
        threats.timer = null;
        const v = threats.ver, t0 = performance.now();
        while (threats.queue.length && performance.now() - t0 < 6) {
          const c = threats.queue.shift();
          if (A.has(c) && !threats.map.has(c)) { try { threats.map.set(c, threatFull(c)); } catch (err) { threats.map.set(c, null); } }
        }
        if (threats.queue.length && threats.ver === v) threats.timer = setTimeout(step, 0);
        else if (threats.ver !== v) freshThreats();
      };
      threats.timer = setTimeout(step, 0);
    }
    function threatAt(t) {
      const s = A.selected();
      if (!t || !A.has(t) || (s && A.has(s) && A.ud(s).player === A.thisPlayer())) return null;
      const me = A.thisPlayer(), p = A.ud(t).player;
      if (me == null || !isEnemy(me, p)) return null;
      // hovering an enemy (again): compare the board with what we saw last, in
      // case something changed without the game redrawing (~1 ms, only when the
      // hovered enemy changes, not on every mouse move)
      if (t !== lastThreatT) { lastThreatT = t; boardVer++; }
      const th = threatOf(t);
      threatKey = threats.ver + '@' + A.X(t) + ',' + A.Y(t);
      return th;
    }
    function drawThreat(th) {
      if (!threatBox) return;
      if (!th) { if (threatBox.firstChild) threatBox.innerHTML = ''; threatBox.dataset.key = ''; return; }
      const all = th.units.concat(th.ifUnits || []), key = threatKey + '|' + all.length;
      if (threatBox.dataset.key !== key) {
        threatBox.dataset.key = key;
        // "5 – 3" with each value's % below (one value when best = worst: the worst
        // tile's %); no "10 →", the game's own health label shows it. Small enough to
        // stay inside the unit's tile, so neighbouring units never collide.
        // units only reachable if your units in front were gone: dimmer, dashed edge
        threatBox.innerHTML = all.map((u, i) => {
          const col = textColorOf(A.ud(u.c).player, '#8ccfff');
          // one group = best–worst over the tiles (one value when they agree)
          const group = (g) => (g.worst !== g.best ? [[g.best, g.bestP], [g.worst, g.worstP]] : [[g.worst, g.worstP]]);
          const cell = (cols) => [cols.map(([h, p]) => `<td class="ta-attack-v" style="color:${fade(col, p)}">${h}</td>`).join('<td class="ta-attack-d">–</td>'),
            cols.map(([h, p]) => `<td class="ta-attack-p" style="color:${fade(col, p)}">${pct(p)}%</td>`).join('<td></td>')];
          // two attacks (battleship): "after one › if both hit it"; the second group is left out when it reads the same
          const g1 = u.first ? group(u.first) : null, g2 = group(u);
          const same = g1 && JSON.stringify(g1.map(([h, p]) => [h, pct(p)])) === JSON.stringify(g2.map(([h, p]) => [h, pct(p)]));
          const parts = g1 && !same ? [cell(g1), cell(g2)] : [cell(g1 || g2)];
          const v = parts.map((x) => x[0]).join('<td class="ta-attack-d ta-attack-then">›</td>'), q = parts.map((x) => x[1]).join('<td></td>');
          return `<div class="ta-attack-s${i >= th.units.length ? ' ta-attack-if' : ''}${u.first ? ' ta-attack-two' : ''}"><table><tr>${v}</tr><tr>${q}</tr></table></div>`;
        }).join('');
      }
      all.forEach((u, i) => {
        const el = threatBox.children[i], r = A.screenRect(u.c), w = r.right - r.left;
        if (!el) return;
        let fs = Math.max(8, Math.min(13, w * 0.18));   // follows the zoom
        el.style.fontSize = fs.toFixed(1) + 'px';
        // a wide box (two attacks with ranges) shrinks to stay inside its tile, down to 7 px
        if (el.offsetWidth > w * 0.98) { fs = Math.max(7, fs * w * 0.98 / el.offsetWidth); el.style.fontSize = fs.toFixed(1) + 'px'; }
        el.style.left = Math.round((r.left + r.right) / 2) + 'px';
        el.style.top = Math.round(r.top + (r.bottom - r.top) * 0.06) + 'px';
      });
    }
    // the reach, shaded in the enemy's colour on the marks layer
    function drawReach(th, extra) {
      if (!marks) return;
      if (!th) { if (marks.firstChild) marks.innerHTML = ''; return; }
      const b = A.board().getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      marks.setAttribute('width', vw); marks.setAttribute('height', vh);
      marks.setAttribute('viewBox', `0 0 ${vw} ${vh}`); marks.setAttribute('preserveAspectRatio', 'none');
      const col = edgeOf(A.ud(th.e).player, '#f44');
      let out = `<defs><clipPath id="ta-attack-clip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath>` +
        `<pattern id="ta-attack-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.5" height="7" fill="${col}" fill-opacity=".45"/></pattern>` +
        `</defs><g clip-path="url(#ta-attack-clip)">`;
      const hex = (c) => {
        const r = A.screenRect(c), w = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + w / 2;
        return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]
          .map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
      };
      for (const c of th.reach) out += `<polygon class="ta-attack-reach" points="${hex(c)}" fill="${col}" fill-opacity=".22" stroke="${col}" stroke-opacity=".45" stroke-width="1"/>`;
      // only if your units in front were gone: hatched
      for (const c of th.ifReach || []) out += `<polygon class="ta-attack-reach-if" points="${hex(c)}" fill="url(#ta-attack-hatch)" stroke="${col}" stroke-opacity=".4" stroke-width="1"/>`;
      out += reachOutline(th, col);
      out += dangerSvg(th);
      marks.innerHTML = out + (extra || '') + '</g>';
    }

    // The reach's outer edge as one line (the attacker's colour over a dark edge), so the
    // range reads even where the fill is faint (light colours on light ground); edges between
    // two reach tiles aren't drawn. The hatched part ("if your units in front were gone"):
    // the same, dashed, where it borders neither.
    // Edge i of a tile runs from its corner i to i + 1 (top, upper right, lower right, bottom,
    // lower left, upper left); across it lies the neighbour NE, E, SE, SW, W, NW (odd rows
    // are shifted right).
    const EDGE_N = [[[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]]];
    // dash: optional [a, b, ...] in outline widths (one pattern per pin); under: the edge's colour (white under dark lines)
    function reachOutline(th, col, dash, under = '#000') {
      const inReach = new Set(th.reach), inAll = new Set(th.reach.concat(th.ifReach || []));
      const edges = (list, inside) => {
        let d = '', sw = 0;
        for (const c of list) {
          const r = A.screenRect(c), w = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + w / 2;
          const P = [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]];
          const N = EDGE_N[A.Y(c) & 1];
          sw = Math.max(sw, Math.min(3, Math.max(1.5, w / 30)));
          for (let i = 0; i < 6; i++) {
            const n = at(A.X(c) + N[i][0], A.Y(c) + N[i][1]);
            if (n && inside.has(n)) continue;
            const p = P[i], q = P[(i + 1) % 6];
            d += `M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
          }
        }
        return { d, sw };
      };
      let out = '';
      const a = edges(th.reach, inReach);
      const da = dash && dash.length ? ` stroke-dasharray="${dash.map((v) => (v * a.sw).toFixed(1)).join(' ')}"` : '';
      if (a.d) out += `<path class="ta-attack-reach-edge" d="${a.d}" fill="none" stroke="${under}" stroke-opacity="${under === '#000' ? '.55' : '.8'}" stroke-width="${(a.sw + 2).toFixed(1)}" stroke-linecap="round"${da}/>` +
        `<path d="${a.d}" fill="none" stroke="${col}" stroke-width="${a.sw.toFixed(1)}" stroke-linecap="round"${da}/>`;
      const b = edges(th.ifReach || [], inAll);
      if (b.d) out += `<path class="ta-attack-reach-edge-if" d="${b.d}" fill="none" stroke="#000" stroke-opacity=".4" stroke-width="${(b.sw + 1.5).toFixed(1)}" stroke-dasharray="${(b.sw * 3).toFixed(1)} ${(b.sw * 2.5).toFixed(1)}"/>` +
        `<path d="${b.d}" fill="none" stroke="${col}" stroke-opacity=".85" stroke-width="${b.sw.toFixed(1)}" stroke-dasharray="${(b.sw * 3).toFixed(1)} ${(b.sw * 2.5).toFixed(1)}"/>`;
      return out;
    }

    // ---- pinned ranges: a unit's reach stays on the map ------------------------------
    // Hover a unit (any player) and press PIN key (P), or click the pin on the lock chip:
    // its reach (light fill + outline, no boxes) stays on the map while you do other
    // things, across turns and reloads (per game). The pin follows the unit: through the
    // game's action log (a move or retreat from its tile takes the pin along) and through
    // your own staged moves (Undo takes it back). A pin is dropped only when the log shows
    // another unit moving onto its tile or being built there (the pinned unit must be gone);
    // while its tile holds no unit of that player it just isn't drawn (e.g. while Plan Mode
    // plays a plan on the board).
    const PINS_STORE = 'ta-attack-pins';
    // How pins look (Settings window): their number on the pin and on tags along the range's edge ('edge'), on
    // fewer tags ('few'), on the pin only ('pin') or nowhere ('off'); a line pattern per pin always, or only in
    // the colour-blind modes ('cb'), where colour alone isn't enough.
    const PINLOOK_STORE = 'ta-attack-pinlook';
    const PIN_NUMBERS = ['edge', 'few', 'pin', 'off'], PIN_LINES = ['always', 'cb'];
    const PINLOOK_DEFAULTS = { numbers: 'edge', lines: 'always' };
    const pinLook = Object.assign({}, PINLOOK_DEFAULTS);
    try {
      const m = JSON.parse(localStorage.getItem(PINLOOK_STORE) || '{}');
      if (PIN_NUMBERS.includes(m.numbers)) pinLook.numbers = m.numbers;
      if (PIN_LINES.includes(m.lines)) pinLook.lines = m.lines;
    } catch (e) { /* defaults */ }
    function setPinLook(numbers, lines) {
      if (PIN_NUMBERS.includes(numbers)) pinLook.numbers = numbers;
      if (PIN_LINES.includes(lines)) pinLook.lines = lines;
      try { localStorage.setItem(PINLOOK_STORE, JSON.stringify(pinLook)); } catch (e) { /* ignore */ }
      drawLockChip(); schedule();
      return Object.assign({}, pinLook);
    }
    // each pin's outline in its own pattern (solid, dashes, dots, dash-dot)
    const PIN_DASHES = [[], [4, 2.5], [0.1, 2.6], [5, 2.2, 0.1, 2.2]];
    // Each pin has its own number, colour and pattern, kept while it's pinned (q.ci: the first one no
    // other pin uses). The number is on the pin head and on a few tags along the range's edge, so a
    // range and its unit match without telling colours apart (v0.27.0). The colour-blind sets were
    // picked by simulating that sight: far from each other, from grass and from water.
    const PIN_COLOURS = {
      off: ['#ff5c8a', '#ffd43b', '#4dabf7', '#69db7c', '#cc5de8', '#ff922b', '#22d3ee', '#f8f9fa'],
      'red-green': ['#ffee22', '#2222ff', '#663300', '#99bbff', '#000066', '#ccffff', '#cc0066', '#77dd99'],
      'blue-yellow': ['#ff77ff', '#000066', '#55ffff', '#990055', '#ffee22', '#ff0000', '#6600cc', '#997755'],
      mono: ['#ffffff'],
    };
    const freePinColour = () => { for (let i = 0; ; i++) if (!pins.some((q) => q.ci === i)) return i; };
    const pinColour = (q) => { const l = PIN_COLOURS[look.colorblind] || PIN_COLOURS.off; return l[q.ci % l.length]; };
    const isDark = (col) => { const v = parseInt(col.slice(1), 16); return 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255) < 115; };
    // a pin's number in a circle of its colour; black or white digits, whichever reads better on it
    const pinTag = (q, x, y, z, cls) => { const col = pinColour(q), dark = isDark(col), n = String(q.ci + 1);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${z.toFixed(1)}" fill="${col}" stroke="${dark ? '#fff' : '#000'}" stroke-width="${Math.max(1.2, z / 6).toFixed(1)}"/>` +
        `<text class="${cls}" x="${x.toFixed(1)}" y="${(y + z * 0.42).toFixed(1)}" text-anchor="middle" font-size="${(z * (n.length > 1 ? 1 : 1.25)).toFixed(1)}" font-weight="800" font-family="system-ui, sans-serif" fill="${dark ? '#fff' : '#000'}">${n}</text>`; };
    // Where the tags go: edges of the range, spread out, away from other tags, pin heads and lines
    // shared with another range. Worked out in tile widths, not on the screen, so they stay put while
    // the map is moved or zoomed.
    const EDGE_MID = [[0.25, -0.406], [0.5, 0], [0.25, 0.406], [-0.25, 0.406], [-0.5, 0], [-0.25, -0.406]];
    const midOf = (c) => ({ x: A.X(c) + (A.Y(c) & 1) / 2, y: A.Y(c) * 0.8125 });
    function pinTagSpots(list) {   // [{ q, c, reach }] -> Map(q -> [{ c, dx, dy }])
      const used = new Map(), cand = new Map(), out = new Map(), taken = list.map(({ c }) => { const m = midOf(c); return { x: m.x + 0.3, y: m.y - 0.27 }; });
      for (const { q, c, reach } of list) {
        const inside = new Set(reach), es = [];
        for (const t of reach) { const N = EDGE_N[A.Y(t) & 1], m = midOf(t);
          for (let i = 0; i < 6; i++) { const n = at(A.X(t) + N[i][0], A.Y(t) + N[i][1]); if (n && inside.has(n)) continue;
            const x = m.x + EDGE_MID[i][0], y = m.y + EDGE_MID[i][1], k = Math.round(x * 8) + ',' + Math.round(y * 32);
            used.set(k, (used.get(k) || 0) + 1); es.push({ c: t, dx: EDGE_MID[i][0], dy: EDGE_MID[i][1], x, y, k, poor: !n || n === c || A.has(n) || A.has(t) }); } }
        cand.set(q, es);
      }
      const gap = (e, l) => { let d = 99; for (const o of l) d = Math.min(d, Math.hypot(e.x - o.x, e.y - o.y)); return d; };
      for (const { q, c } of list) {
        const es = cand.get(q), own = [midOf(c)], want = pinLook.numbers === 'few' ? 2 : Math.max(2, Math.min(6, Math.round(es.length / 14))), spots = [];
        while (spots.length < want) {
          let best = null, bs = -1;
          for (const e of es) { const near = gap(e, taken); if (near < 0.8) continue;
            const v = Math.min(gap(e, own), 6) + Math.min(near, 2) * 0.5 - (used.get(e.k) > 1 ? 4 : 0) - (e.poor ? 1.5 : 0); if (v > bs + 1e-9) { bs = v; best = e; } }
          if (!best) break;
          spots.push(best); own.push(best); taken.push(best);
        }
        out.set(q, spots);
      }
      return out;
    }
    const gameKey = (() => { try { return new URLSearchParams(location.search).get('gameId') || location.pathname; } catch (e) { return '?'; } })();
    let pins = [], pinsFollowed = -1, pinsSvgKey = null, pinLayer = null;
    try {
      const all = JSON.parse(localStorage.getItem(PINS_STORE) || '{}');
      if (Array.isArray(all[gameKey])) pins = all[gameKey].filter((q) => q && Number.isInteger(q.x) && Number.isInteger(q.y)).map((q) => Object.assign({ staged: [] }, q));
      // pins saved before v0.26.0 have no colour yet: give them one each, in order
      for (const q of pins) if (!Number.isInteger(q.ci)) q.ci = freePinColour();
    } catch (e) { /* none */ }
    function savePins() {
      try {
        const all = JSON.parse(localStorage.getItem(PINS_STORE) || '{}');
        if (pins.length) all[gameKey] = pins; else delete all[gameKey];
        localStorage.setItem(PINS_STORE, JSON.stringify(all));
      } catch (e) { /* ignore */ }
      pinsSvgKey = null;
    }
    const LONG_ACT = { move: 'm', retreat: 'r', build: 'b', capture: 'c', heal: 'h', attack: 'a', fix: 'f' };
    // the whole action log in order (round, player, action), short form
    function logActs() {
      const t = A.turnLog(), out = [];
      if (!Array.isArray(t)) return out;
      for (const round of t) if (Array.isArray(round)) for (const pl of round) if (Array.isArray(pl)) for (const a of pl) {
        if (!Array.isArray(a) || !a.length) continue;
        if (typeof a[0] === 'string' && a[0].length > 1) { if (LONG_ACT[a[0]] && Array.isArray(a[1])) out.push([LONG_ACT[a[0]]].concat(a[1])); } else out.push(a);
      }
      return out;
    }
    const pinAt = (x, y) => pins.find((q) => q.x === x && q.y === y) || null;
    const pinShown = (q) => { const c = at(q.x, q.y); return !!(c && A.has(c) && A.playerIndex(A.ud(c).player) === q.p); };
    function togglePin(c) {
      if (!c || !A.has(c)) return null;
      const q = pinAt(A.X(c), A.Y(c));
      if (q) pins.splice(pins.indexOf(q), 1);
      else pins.push({ x: A.X(c), y: A.Y(c), p: A.playerIndex(A.ud(c).player), title: get(A.ud(c).unit, 'title') || '', at: logActs().length, staged: [], ci: freePinColour() });
      savePins(); drawLockChip(); schedule();
      return !q;
    }
    function followPins() {
      if (!pins.length) return;
      const acts = logActs();
      let changed = false;
      pins = pins.filter((q) => {
        if (!(q.at <= acts.length)) q.at = acts.length;
        for (let i = q.at; i < acts.length; i++) {
          const a = acts[i], mv = a[0] === 'm' || a[0] === 'r';
          // your own staged move, now sent: already followed
          const s0 = q.staged[0];
          if (mv && s0 && a[1] === s0[0] && a[2] === s0[1] && a[3] === s0[2] && a[4] === s0[3]) { q.staged.shift(); continue; }
          if (mv && a[1] === q.x && a[2] === q.y) { q.x = a[3]; q.y = a[4]; changed = true; continue; }
          if ((mv && a[3] === q.x && a[4] === q.y) || (a[0] === 'b' && a[1] === q.x && a[2] === q.y)) { changed = true; return false; }
        }
        if (q.at !== acts.length) { q.at = acts.length; changed = true; }
        // a staged move undone (or lost with a reload): back along them
        for (let i = q.staged.length - 1; i >= 0 && !pinShown(q); i--) {
          const st = q.staged[i];
          if (q.x === st[2] && q.y === st[3]) { q.x = st[0]; q.y = st[1]; q.staged.splice(i, 1); changed = true; }
        }
        return true;
      });
      if (changed) savePins();
    }
    // your own moves as you stage them (save('move' / 'retreat', [x1, y1, x2, y2]))
    function pinsStaged(d) {
      let changed = false;
      pins = pins.filter((q) => {
        if (q.x === d[0] && q.y === d[1]) { q.staged.push([d[0], d[1], d[2], d[3]]); q.x = d[2]; q.y = d[3]; changed = true; return true; }
        if (q.x === d[2] && q.y === d[3]) { changed = true; return false; }
        return true;
      });
      if (changed) { savePins(); schedule(); }
    }
    function drawPins() {
      if (!pinLayer) return;
      if (pinsFollowed !== boardVer) { pinsFollowed = boardVer; followPins(); }
      if (!pins.length) { if (pinLayer.firstChild) pinLayer.innerHTML = ''; pinsSvgKey = null; return; }
      const b = A.board().getBoundingClientRect(), c0 = at(pins[0].x, pins[0].y), r0 = c0 ? A.screenRect(c0) : { left: 0, top: 0, right: 0 };
      const key = [boardVer, b.left, b.top, b.width, b.height, r0.left, r0.top, r0.right].map((v) => Math.round(v * 10)).join(',') + '|' + pins.map((q) => q.x + ',' + q.y + ',' + q.ci).join(' ') + '|' + look.colorblind + '|' + pinLook.numbers + pinLook.lines;
      if (key === pinsSvgKey) return;
      pinsSvgKey = key;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      pinLayer.setAttribute('width', vw); pinLayer.setAttribute('height', vh);
      pinLayer.setAttribute('viewBox', `0 0 ${vw} ${vh}`); pinLayer.setAttribute('preserveAspectRatio', 'none');
      let out = `<defs><clipPath id="ta-attack-pin-clip"><rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}"/></clipPath></defs><g clip-path="url(#ta-attack-pin-clip)">`, icons = '';
      const list = [];
      for (const q of pins) {
        if (!pinShown(q)) continue;
        const c = at(q.x, q.y);
        let th = null;
        try { th = threatOf(c); } catch (e) { /* skip */ }
        if (th) list.push({ q, c, reach: th.reach });
      }
      const tags = pinLook.numbers === 'edge' || pinLook.numbers === 'few', spots = tags ? pinTagSpots(list) : null, dashed = pinLook.lines === 'always' || colorblind();
      for (const { q, c, reach } of list) {
        const col = pinColour(q), r = A.screenRect(c), w = r.right - r.left, h = r.bottom - r.top, z = Math.max(5.5, Math.min(12, w * 0.12));
        out += `<g class="ta-attack-pin" data-x="${q.x}" data-y="${q.y}">`;
        for (const t of reach) out += `<polygon points="${hexPts(t, 0)}" fill="${col}" fill-opacity=".14"/>`;
        out += reachOutline({ reach, ifReach: [] }, col, dashed ? PIN_DASHES[q.ci % PIN_DASHES.length] : null, isDark(col) ? '#fff' : '#000') + '</g>';
        if (tags) icons += `<g class="ta-attack-pin-tags" data-x="${q.x}" data-y="${q.y}">` + spots.get(q).map((e) => { const t = A.screenRect(e.c); return pinTag(q, (t.left + t.right) / 2 + e.dx * w, (t.top + t.bottom) / 2 + e.dy * w, z, 'ta-attack-pin-n'); }).join('') + '</g>';
        // the pin on the unit's tile (top right), with its number in the head
        const x = r.right - w * 0.2, y = r.top + h * 0.24;
        icons += `<g class="ta-attack-pin-icon" data-x="${q.x}" data-y="${q.y}"><line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x - z * 1.3).toFixed(1)}" y2="${(y + z * 1.9).toFixed(1)}" stroke="#000" stroke-width="${Math.max(1.8, z / 4).toFixed(1)}" stroke-linecap="round"/>` +
          (pinLook.numbers === 'off' ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(z * 0.7).toFixed(1)}" fill="${col}" stroke="${isDark(col) ? '#fff' : '#000'}" stroke-width="${Math.max(1.2, z / 6).toFixed(1)}"/>` : pinTag(q, x, y, z, 'ta-attack-pin-n')) + '</g>';
      }
      pinLayer.innerHTML = out + icons + '</g>';
    }

    // ---- more in danger: marks on the units in reach --------------------------------
    // Two settings, each switched on the lock chip (click the word) and remembered:
    //   type   (units whose type the attacker hits harder than its own average):
    //          'tape' = a thin band round the tile, the attacker's colour alternating with
    //          black, 'badge' = a small warning
    //          triangle in the tile's left corner, in the attacker's colour with a black outline, 'off'
    //   damage (the share of its health a unit is expected to lose, worst tile for it):
    //          'tint' = the tile tinted in the unit's own colour, stronger the more it loses,
    //          'edge' = the same with a thin edge in that colour, 'line' = a black line round
    //          the tile, thicker the more it loses, 'off'
    // Units only reachable if yours in front were gone: the same, fainter.
    const MARKS_STORE = 'ta-attack-marks';
    const TYPE_STYLES = ['tape', 'badge', 'off'], DMG_STYLES = ['tint', 'edge', 'line', 'off'];
    const MARKS_DEFAULTS = { type: 'tape', damage: 'tint' };
    const marksSet = Object.assign({}, MARKS_DEFAULTS);
    try {
      const m = JSON.parse(localStorage.getItem(MARKS_STORE) || '{}');
      if (TYPE_STYLES.indexOf(m.type) !== -1) marksSet.type = m.type;
      if (DMG_STYLES.indexOf(m.damage) !== -1) marksSet.damage = m.damage;
    } catch (e) { /* defaults */ }
    function setMarks(type, damage) {
      if (TYPE_STYLES.indexOf(type) !== -1) marksSet.type = type;
      if (DMG_STYLES.indexOf(damage) !== -1) marksSet.damage = damage;
      try { localStorage.setItem(MARKS_STORE, JSON.stringify(marksSet)); } catch (e) { /* ignore */ }
      drawLockChip(); schedule();
      return Object.assign({}, marksSet);
    }
    const nextOf = (list, v) => list[(list.indexOf(v) + 1) % list.length];
    function dangerSvg(th) {
      const T = marksSet.type, Dm = marksSet.damage;
      if (T === 'off' && Dm === 'off') return '';
      let under = '', over = '';
      const all = th.units.map((u) => [u, 1]).concat((th.ifUnits || []).map((u) => [u, 0.6]));
      for (const [u, op] of all) {
        const r = A.screenRect(u.c), w = r.right - r.left, h = r.bottom - r.top;
        const strong = T !== 'off' && u.strong, dmg = w * 0.14 * u.loss;
        const attr = `data-x="${u.x}" data-y="${u.y}"`;
        // damage
        if ((Dm === 'tint' || Dm === 'edge') && u.loss > 0.01) {
          const col = mono() ? '#000000' : edgeOf(A.ud(u.c).player, '#888'), ew = Math.max(2, w / 22);
          under += `<polygon class="ta-attack-danger-tint" ${attr} data-o="${((0.08 + 0.42 * u.loss) * op).toFixed(3)}" points="${hexPts(u.c, Dm === 'edge' ? ew / 2 : 0)}" fill="${col}" ` +
            `fill-opacity="${((0.08 + 0.42 * u.loss) * op).toFixed(3)}"` + (Dm === 'edge' ? ` stroke="${col}" stroke-opacity="${((0.5 + 0.5 * u.loss) * op).toFixed(2)}" stroke-width="${ew.toFixed(1)}" stroke-linejoin="round"` : ' stroke="none"') + '/>';
        }
        // the tape takes the line's width when both are on (one line round the tile)
        const lineW = Dm === 'line' ? dmg : 0;
        if (lineW >= 0.8 && !(strong && T === 'tape')) {
          over += `<polygon class="ta-attack-danger-line" ${attr} data-w="${lineW.toFixed(2)}" points="${hexPts(u.c, lineW / 2)}" fill="none" stroke="#000" stroke-opacity="${op * 0.85}" ` +
            `stroke-width="${lineW.toFixed(1)}" stroke-linejoin="round"/>`;
        }
        // type
        if (strong && T === 'tape') {
          // the attacker's colour alternating with black (no gaps, so it doesn't look like Plan
          // Mode's dashed step hexes), thin, a little inside the tile's edge
          const t = Math.max(Math.min(2.5, Math.max(1.5, w / 36)), lineW), pts = hexPts(u.c, t / 2 + Math.max(1.5, w / 40));
          const tc = colorOf(A.ud(th.e).player, '#ccc');
          over += `<g class="ta-attack-danger-tape" ${attr} data-w="${t.toFixed(2)}" data-c="${tc}" opacity="${op}">` +
            `<polygon points="${pts}" fill="none" stroke="${tc}" stroke-width="${t.toFixed(1)}" stroke-linejoin="round"/>` +
            `<polygon points="${pts}" fill="none" stroke="#000" stroke-width="${t.toFixed(1)}" stroke-dasharray="${(t * 3).toFixed(1)} ${(t * 3).toFixed(1)}"/></g>`;
        } else if (strong && T === 'badge') {
          // in the attacker's colour with a black outline (like the band); the "!" black on
          // light colours, white on dark ones
          const z = Math.max(10, w * 0.26), x = r.left + w * 0.1, y = r.top + h * 0.62;
          const bc = colorOf(A.ud(th.e).player, '#ccc'), rgb = rgbOf(bc) || [200, 200, 200];
          const ink = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 140 ? '#000' : '#fff';
          over += `<g class="ta-attack-danger-badge" ${attr} data-c="${bc}" data-ink="${ink}" opacity="${op}"><path d="M${x.toFixed(1)} ${(y - z * 0.9).toFixed(1)} L${(x + z / 2).toFixed(1)} ${y.toFixed(1)} L${(x - z / 2).toFixed(1)} ${y.toFixed(1)} Z" ` +
            `fill="${bc}" stroke="#000" stroke-width="${Math.max(1.5, z / 9).toFixed(1)}" stroke-linejoin="round"/>` +
            `<text x="${x.toFixed(1)}" y="${(y - z * 0.22).toFixed(1)}" text-anchor="middle" font-size="${(z * 0.62).toFixed(1)}" font-weight="900" font-family="Arial, sans-serif" fill="${ink}">!</text></g>`;
        }
      }
      return under + over;
    }

    // ---- who must go first: lock an enemy, hover one of your units ---------------
    // Hover an enemy (nothing of yours selected) and press LOCK_KEY (G): its threat
    // view stays. Then hover any tile (your unit or e.g. a striped one): a line from the enemy to it, and a
    // red cross on each unit of yours that must be gone (killed or moved away)
    // before the enemy can reach it next turn: the fewest units (1, 2 or 3; equally
    // small other ways as faded crosses). Already in reach: no crosses. G again or
    // Esc ends it; so does selecting one of your units.
    const KEYS_STORE = 'ta-attack-keys', LOCK_DEFAULT = 'KeyG', PIN_DEFAULT = 'KeyP';
    let lockKey = LOCK_DEFAULT, pinKey = PIN_DEFAULT;
    // '' = no key (set in the settings window)
    try {
      const k = JSON.parse(localStorage.getItem(KEYS_STORE) || '{}');
      if (typeof k.lock === 'string') lockKey = k.lock;
      if (typeof k.pin === 'string') pinKey = k.pin;
    } catch (e) { /* defaults */ }
    const saveKeys = () => { try { localStorage.setItem(KEYS_STORE, JSON.stringify({ lock: lockKey, pin: pinKey })); } catch (er) { /* ignore */ } };
    // the settings window (settings.user.js), if open, shows changes made on the chip
    const settingsChanged = () => document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'action-preview' } }));
    let lock = null, rebinding = false, lockChip = null;
    const blockCache = new Map();
    // can the enemy on `e` attack tile `M` next turn if the units in `gone` weren't
    // there? Your unit on `M`: against its type; otherwise against any type it can
    // hit (the same as the shaded reach)
    function canReach(e, M, gone, seen) {
      if (typeof gone === 'function') { const f = gone; gone = { has: (n) => n !== M && f(n) }; }
      const eu = A.ud(e).unit, prog = get(eu, 'progression') || [], to = pos(M);
      const mine = targetsOf(e)(M);
      const kinds = mine ? [unitStats(A.ud(M).unit)] : KINDS.filter((k) => eu.getAttack(k.weight, k.type) > 0);
      const hits = (T) => kinds.some((k) => inRange(eu, T, k, to));
      const atkAt = (i) => prog.slice(i).some((st) => st.indexOf('attack') !== -1);
      const mv = prog.findIndex((st) => st.indexOf('move') !== -1);
      if (atkAt(0) && hits(e)) return true;
      if (mv === -1 || !atkAt(mv + 1)) return false;
      const team = teamOf(e), isGone = (n) => gone.has(n) || team(n);   // its own team doesn't block it
      for (const T of ownMoveRange(e, isGone, seen)) if (T !== e && (!A.has(T) || isGone(T)) && hits(T)) return true;
      return false;
    }
    // { need: 0 } already in reach; { need: k, ways: [[c, ...], ...] } the smallest
    // sets of your units that must go; { need: null, why: 'far' | 'many' }
    function blockersFor(e, M) {
      const key = boardVer + '|' + A.X(e) + ',' + A.Y(e) + '|' + A.X(M) + ',' + A.Y(M);
      if (blockCache.has(key)) return blockCache.get(key);
      const isT = targetsOf(e), mine = A.coords().filter((c) => c !== M && c !== e && isT(c));
      let res;
      if (canReach(e, M, new Set())) res = { need: 0, ways: [] };
      else {
        const seen = new Set(ring1(e));
        if (!canReach(e, M, new Set(mine), seen)) res = { need: null, why: 'far' };
        else {
          // candidates: your units on or next to a tile its move search looked at
          const d = (c) => hexDist(pos(c), pos(e)) + hexDist(pos(c), pos(M));
          const cand = mine.filter((c) => seen.has(c)).sort((a, b) => d(a) - d(b));
          const ways = [];
          const tryIt = (set) => { if (canReach(e, M, new Set(set))) ways.push(set); };
          for (const a of cand) tryIt([a]);
          if (!ways.length) { const c = cand.slice(0, 18); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) tryIt([c[i], c[j]]); }
          if (!ways.length) { const c = cand.slice(0, 11); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (let k = j + 1; k < c.length; k++) tryIt([c[i], c[j], c[k]]); }
          res = ways.length ? { need: ways[0].length, ways: ways.slice(0, 6) } : { need: null, why: 'many' };
        }
      }
      if (blockCache.size > 200) blockCache.clear();
      blockCache.set(key, res);
      return res;
    }
    // ---- rounds: how many rounds until the locked unit can stand on a tile ----------
    // A round = the unit's steps: its move (movement points) and, if it has one after
    // the move, its retreat (skipping the attack in between, as the game allows).
    // Entering a tile costs its movement + 1 (the engines' rule); zone of control ends
    // a move or retreat; occupied tiles can be passed but not stopped on. Two answers
    // per tile: with every unit where it stands now, and terrain only (no units). The
    // first round of one of your units on your turn uses the steps it has left.
    const MAX_ROUNDS = 30;
    const roundsCache = new Map();
    function roundsFor(e) {
      const key = boardVer + '|' + A.X(e) + ',' + A.Y(e) + '|' + (myTurn() ? 1 : 0);
      if (roundsCache.has(key)) return roundsCache.get(key);
      const d = A.ud(e), u = d.unit, player = d.player;
      const budget = (prog) => {
        const mi = prog.findIndex((st) => st.indexOf('move') !== -1);
        const rt = prog.some((st, i) => (mi === -1 || i > mi) && st.indexOf('retreat') !== -1);
        return { mv: mi === -1 ? 0 : Number(get(u, 'movement')) || 0, rt: rt ? Number(get(u, 'retreat')) || 0 : 0 };
      };
      const full = budget(get(u, 'progression') || []);
      const first = player === A.thisPlayer() && myTurn() ? budget(d.progression || []) : full;
      const tuOf = (n) => { const t = A.tile(n); return (fn(u, 'hasTileUnitByTile') ? u.hasTileUnitByTile(t) : u.getTileUnitByTile(t)) ? u.getTileUnitByTile(t) : null; };
      const costMemo = new Map(), zocMemo = new Map();
      const cost = (n) => { if (!costMemo.has(n)) { const t = tuOf(n); costMemo.set(n, t ? (Number(t.movement) || 0) + 1 : null); } return costMemo.get(n); };
      const zoc = (n) => { if (!zocMemo.has(n)) zocMemo.set(n, zocFor(u, player, n, null)); return zocMemo.get(n); };
      const occupied = (n) => A.has(n) && n !== e;
      // one move (or retreat) from every tile in `from`, up to `pts` points: every tile it can stop on
      function segment(from, pts, units) {
        const dist = new Map(), B = [];
        for (let k = 0; k <= pts; k++) B.push([]);
        for (const c of from) { dist.set(c, 0); B[0].push(c); }
        for (let k = 0; k <= pts; k++) {
          for (let i = 0; i < B[k].length; i++) {
            const c = B[k][i];
            if (dist.get(c) !== k || (k > 0 && units && zoc(c))) continue;
            for (const n of ring1(c)) {
              const cn = cost(n);
              if (cn == null || k + cn > pts) continue;
              if (dist.has(n) && dist.get(n) <= k + cn) continue;
              dist.set(n, k + cn); B[k + cn].push(n);
            }
          }
        }
        const out = new Set(from);
        for (const n of dist.keys()) if (!units || !occupied(n)) out.add(n);
        return out;
      }
      function run(units) {
        // each round starts only from the tiles new in the round before (from older ones
        // everything one round reaches is already counted); round 2 from all, as round 1
        // may have had fewer steps
        const round = new Map(), all = new Set([e]);
        let from = new Set([e]);
        for (let r = 1; r <= MAX_ROUNDS; r++) {
          const b = r === 1 ? first : full;
          let a = b.mv ? segment(from, b.mv, units) : from;
          if (b.rt) a = segment(a, b.rt, units);
          const fresh = new Set();
          for (const n of a) if (!all.has(n)) { all.add(n); fresh.add(n); round.set(n, r); }
          if (!fresh.size && r > 1) break;
          from = r === 1 ? new Set(all) : fresh;
        }
        return round;
      }
      const withUnits = run(true), terrain = run(false), out = new Map();
      for (const [n, r] of terrain) out.set(n, [withUnits.has(n) ? withUnits.get(n) : null, r]);
      if (roundsCache.size > 20) roundsCache.clear();
      roundsCache.set(key, out);
      return out;
    }
    // the bands: on every visible empty tile, the round it can be reached in (white,
    // outlined), and terrain only in brackets when that's sooner (or the only way: units
    // block it). Tiles with a unit on them get no number.
    let roundsSvgKey = null, roundsSvgOut = '';
    function roundsSvg(e) {
      const b = A.board().getBoundingClientRect(), re = A.screenRect(e);
      const key = boardVer + '|' + A.X(e) + ',' + A.Y(e) + '|' + [b.left, b.top, b.width, re.left, re.top, re.right].map(Math.round).join(',');
      if (key === roundsSvgKey) return roundsSvgOut;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      let out = '<g class="ta-attack-rounds" pointer-events="none">';
      const w0 = re.right - re.left;
      if (w0 >= 16) {
        const fs = Math.max(8, Math.min(14, w0 * 0.2));
        for (const [n, [r, rt]] of roundsFor(e)) {
          if (A.has(n)) continue;   // a unit stands there: nothing to stand on now
          const rc = A.screenRect(n);
          if (rc.right < Math.max(0, b.left) || rc.left > Math.min(vw, b.right) || rc.bottom < Math.max(0, b.top) || rc.top > Math.min(vh, b.bottom)) continue;
          const x = (rc.left + rc.right) / 2, y = rc.top + (rc.bottom - rc.top) * 0.8;
          const main = r == null ? '' : String(r), alt = r == null || rt < r ? `<tspan font-size="${(fs * 0.75).toFixed(1)}" fill-opacity=".7">(${rt})</tspan>` : '';
          out += `<text class="ta-attack-round" data-r="${r == null ? '' : r}" data-rt="${rt}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${fs.toFixed(1)}" font-weight="700" ` +
            `font-family="ui-monospace, Menlo, Consolas, monospace" fill="#fff" fill-opacity=".85" stroke="#000" stroke-opacity=".7" stroke-width="${(fs / 4).toFixed(1)}" paint-order="stroke">${main}${main && alt ? ' ' : ''}${alt}</text>`;
        }
      }
      roundsSvgKey = key; roundsSvgOut = out + '</g>';
      return roundsSvgOut;
    }
    // ---- what blocks a move: your own unit locked, any tile but an enemy's under the mouse ---------
    // The rules of the rounds above, for one turn: the steps it has left on your turn, else a full turn.
    // Passing units is free, so only an enemy's zone of control ends a move early: `ways` = the smallest
    // sets of enemy units that must go for it to get there.
    function stepsNow(e) {
      const d = A.ud(e), budget = (prog) => {
        const mi = prog.findIndex((st) => st.indexOf('move') !== -1), rt = prog.some((st, i) => (mi === -1 || i > mi) && st.indexOf('retreat') !== -1);
        return { mv: mi === -1 ? 0 : Number(get(d.unit, 'movement')) || 0, rt: rt ? Number(get(d.unit, 'retreat')) || 0 : 0 };
      };
      const full = budget(get(d.unit, 'progression') || []);
      return { full, now: d.player === A.thisPlayer() && myTurn() ? budget(d.progression || []) : full };
    }
    // every tile it gets to with these steps and the units in `gone` (a Set) off the board; path(n) = the way there
    function moveSearch(e, b, gone, unitsOff) {
      const { unit: u, player } = A.ud(e), isGone = (n) => gone.has(n), zocs = new Map();
      const zoc = (n) => { if (unitsOff) return false; if (!zocs.has(n)) zocs.set(n, zocFor(u, player, n, isGone)); return zocs.get(n); };
      const cost = (n) => { const t = A.tile(n); return (fn(u, 'hasTileUnitByTile') ? u.hasTileUnitByTile(t) : u.getTileUnitByTile(t)) ? (Number(u.getTileUnitByTile(t).movement) || 0) + 1 : null; };
      const free = (n) => n === e || !A.has(n) || isGone(n);
      const leg = (from, pts, most) => {
        const dist = new Map(), prev = new Map(), B = [from.slice()];
        for (const c of from) dist.set(c, 0);
        for (let k = 0; k < B.length; k++) for (const c of B[k] || []) {
          if (dist.get(c) !== k || (k > 0 && zoc(c))) continue;
          for (const n of ring1(c)) { const cn = cost(n), k2 = k + cn; if (cn == null || cn > most || k2 > pts || (dist.has(n) && dist.get(n) <= k2)) continue; dist.set(n, k2); prev.set(n, c); (B[k2] = B[k2] || []).push(n); }
        }
        return { dist, prev };
      };
      const l1 = leg([e], b.mv, b.most || b.mv), l2 = b.rt ? leg([...l1.dist.keys()].filter(free), b.rt, b.rt) : null;
      const back = (l, n) => { const out = [n]; while (l.prev.has(out[0])) out.unshift(l.prev.get(out[0])); return out; };
      return { has: (n) => l1.dist.has(n) || !!(l2 && l2.dist.has(n)), free, retreats: (n) => !l1.dist.has(n), tiles: () => new Set([...l1.dist.keys(), ...(l2 ? l2.dist.keys() : [])]),
        path: (n) => { if (l1.dist.has(n)) return back(l1, n); const p2 = back(l2, n); return back(l1, p2[0]).concat(p2.slice(1)); } };
    }
    const moveCache = new Map();
    // why: 'ok' | 'zoc' (ways, need) | 'many' | 'occupied' (one of your side stands there) | 'far' (rounds) | 'never' | 'terrain' | 'used'
    function moveBlockersFor(e, M) {
      const key = boardVer + '|' + A.X(e) + ',' + A.Y(e) + '|' + A.X(M) + ',' + A.Y(M) + '|' + (myTurn() ? 1 : 0);
      if (moveCache.has(key)) return moveCache.get(key);
      const { full, now } = stepsNow(e), { unit: u, player } = A.ud(e), none = new Set(), t = A.tile(M);
      const rounds = roundsFor(e).get(M) || null, held = A.has(M) ? [M] : [];
      const S0 = moveSearch(e, now, none), res = { why: '', need: null, ways: [], path: null, stop: null, rounds };
      const withStop = (path) => { res.path = path; let i = 0; while (i + 1 < path.length && S0.has(path[i + 1])) i++; while (i > 0 && !S0.free(path[i])) i--; res.stop = i > 0 && i < path.length - 1 ? path[i] : null; };
      if (!((fn(u, 'hasTileUnitByTile') ? u.hasTileUnitByTile(t) : u.getTileUnitByTile(t)))) res.why = 'terrain';
      else if (!now.mv && !now.rt && (full.mv || full.rt)) res.why = 'used';
      else if (S0.has(M)) { Object.assign(res, held.length ? { why: 'occupied', need: 1, ways: [held] } : { why: 'ok', need: 0 }); res.path = S0.path(M); res.retreat = S0.retreats(M); }
      else {
        const foes = A.coords().filter((c) => A.has(c) && c !== M && isEnemy(player, A.ud(c).player)), all = moveSearch(e, now, new Set(foes));
        if (all.has(M)) {
          const near = new Set(); for (const n of all.tiles()) { near.add(n); for (const m of ring1(n)) near.add(m); }
          const d = (c) => hexDist(pos(c), pos(e)) + hexDist(pos(c), pos(M)), cand = foes.filter((c) => near.has(c)).sort((a, b) => d(a) - d(b)), ways = [];
          const tryIt = (set) => { if (moveSearch(e, now, new Set(set)).has(M)) ways.push(set); };
          for (const a of cand) tryIt([a]);
          if (!ways.length) { const c = cand.slice(0, 18); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) tryIt([c[i], c[j]]); }
          if (!ways.length) { const c = cand.slice(0, 11); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (let k = j + 1; k < c.length; k++) tryIt([c[i], c[j], c[k]]); }
          if (ways.length) Object.assign(res, { why: 'zoc', need: ways[0].length + held.length, ways: ways.slice(0, 6).map((w) => w.concat(held)) }); else res.why = 'many';
          withStop((ways.length ? moveSearch(e, now, new Set(ways[0])) : all).path(M));
        } else {
          const most = Math.max(full.mv, full.rt), way = moveSearch(e, { mv: Infinity, rt: 0, most }, none, true);
          if (rounds && way.has(M)) { res.why = 'far'; withStop(way.path(M)); } else res.why = 'never';
        }
      }
      if (moveCache.size > 200) moveCache.clear();
      moveCache.set(key, res);
      return res;
    }
    function moveWord(b, M) {
      const [r, rt] = b.rounds || [], rd = b.rounds ? ' · round ' + (r == null ? '(' + rt + ')' : rt < r ? r + ' (' + rt + ')' : r) : '';   // as on the map: (n) = without units
      return b.why === 'ok' ? (b.retreat ? 'move + retreat' : 'can move there') : b.why === 'occupied' ? 'occupied' : b.why === 'zoc' ? b.need + ' must go' + (b.ways.length > 1 ? ' (' + b.ways.length + ' ways)' : '')
        : b.why === 'many' ? '4+ must go' : b.why === 'far' ? 'too far' + rd : b.why === 'used' ? 'no move left' + rd : b.why === 'terrain' ? "can't enter " + (get(A.tile(M), 'title') || 'this terrain') : b.why === 'never' ? 'no way there' : 'not available';
    }
    // the tile's hexagon on screen, `inset` px inside its edge
    function hexPts(c, inset) {
      const r = A.screenRect(c), w = r.right - r.left, h = r.bottom - r.top, k = h * 16 / 68, cx = r.left + w / 2, cy = r.top + h / 2;
      const s = Math.max(0, 1 - 2 * (inset || 0) / w);
      return [[cx, r.top], [r.right, r.top + k], [r.right, r.bottom - k], [cx, r.bottom], [r.left, r.bottom - k], [r.left, r.top + k]]
        .map(([x, y]) => (cx + (x - cx) * s).toFixed(1) + ',' + (cy + (y - cy) * s).toFixed(1)).join(' ');
    }
    // line to the hovered tile, its hexagon outlined, crosses on the units that must go
    function targetSvg(e, M, b, col) {
      const C = (c) => { const r = A.screenRect(c); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, w: r.right - r.left }; };
      const p = C(e), q = C(M), sw = Math.max(2, q.w / 22);
      // a move: the way the unit would take, instead of a straight line
      const way = b.path && b.path.length > 1 ? b.path.map((c) => { const k = C(c); return k.x.toFixed(1) + ',' + k.y.toFixed(1); }).join(' ') : null;
      let out = (way ? `<polyline class="ta-attack-aim ta-attack-aim-way" points="${way}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="${sw * 2}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<polyline points="${way}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${sw * 3} ${sw * 2}"/>` : `<line class="ta-attack-aim" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="#000" stroke-opacity=".45" stroke-width="${sw * 2}" stroke-linecap="round"/>` +
        `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${sw * 3} ${sw * 2}"/>`) +
        `<polygon class="ta-attack-aim-hex" points="${hexPts(M, sw)}" fill="none" stroke="#fff" stroke-width="${sw * 1.4}" stroke-linejoin="round"/>` +
        `<polygon points="${hexPts(M, sw)}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round" stroke-dasharray="${sw * 2.5} ${sw * 2}"/>`;
      const solid = new Set((b.ways[0] || [])), faded = new Set();
      for (const w of b.ways.slice(1)) for (const c of w) if (!solid.has(c)) faded.add(c);
      const cross = (c, op) => { const r = C(c), d = r.w * 0.2, l = (w2, k) => `<g class="ta-attack-cross" stroke="${k}" stroke-width="${w2}" stroke-linecap="round" opacity="${op}"><line x1="${r.x - d}" y1="${r.y - d}" x2="${r.x + d}" y2="${r.y + d}"/><line x1="${r.x + d}" y1="${r.y - d}" x2="${r.x - d}" y2="${r.y + d}"/></g>`;
        return l(r.w / 9, '#000') + l(r.w / 16, mono() ? '#ffffff' : '#e5484d'); };
      for (const c of faded) out += cross(c, 0.4);
      for (const c of solid) out += cross(c, 1);
      // how far it gets on that way now: a "no entry" sign
      if (b.stop) { const k = C(b.stop), z = k.w * 0.15; out += `<g class="ta-attack-aim-stop" data-x="${A.X(b.stop)}" data-y="${A.Y(b.stop)}"><circle cx="${k.x}" cy="${k.y}" r="${z}" fill="${mono() ? '#000' : '#e5484d'}" stroke="#fff" stroke-width="${Math.max(1.5, z / 5)}"/><rect x="${k.x - z * 0.6}" y="${k.y - z * 0.18}" width="${z * 1.2}" height="${z * 0.36}" fill="#fff"/></g>`; }
      // a short word above your unit: in reach / 1 / 2 / 3 to go / 4+ / out of reach
      const word = b.word ? b.word : b.need === 0 ? 'in reach' : b.need ? (b.need === 1 ? '1 must go' : b.need + ' must go') + (b.ways.length > 1 ? ' (' + b.ways.length + ' ways)' : '')
        : b.why === 'far' ? 'out of reach' : b.why === 'many' ? '4+ must go' : 'not available';
      const fs = Math.max(10, q.w / 5.5), tw = word.length * fs * 0.62 + 10, ty = q.y - q.w * 0.5 - fs * 0.9;
      out += `<g class="ta-attack-aim-word" data-need="${b.need == null ? b.why : b.need}"><rect x="${q.x - tw / 2}" y="${ty - fs * 0.8}" width="${tw}" height="${fs * 1.35}" rx="${fs * 0.3}" fill="${look.theme === 'light' ? '#f8f9fa' : '#1d1d1d'}" fill-opacity=".88" stroke="${col}" stroke-width="1.2"/>` +
        `<text x="${q.x}" y="${ty + fs * 0.12}" fill="${look.theme === 'light' ? '#212529' : '#fff'}" font-size="${fs}" font-family="ui-monospace, Menlo, Consolas, monospace" text-anchor="middle">${word}</text></g>`;
      return out;
    }
    // the chip on the locked enemy: "G locked · Esc"; click the key to change it
    function showLockChip(e) {
      if (!lockChip) {
        lockChip = document.createElement('div');
        lockChip.id = 'ta-attack-lock';
        lockChip.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); }, true);
        lockChip.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation();
          if (ev.target.closest('[data-k]')) { rebinding = true; drawLockChip(); }
          else if (ev.target.closest('[data-pin]')) { if (lock) togglePin(lock.e); }
          else if (ev.target.closest('[data-m="type"]')) { setMarks(nextOf(TYPE_STYLES, marksSet.type)); settingsChanged(); }
          else if (ev.target.closest('[data-m="damage"]')) { setMarks(null, nextOf(DMG_STYLES, marksSet.damage)); settingsChanged(); } }, true);
        document.body.appendChild(lockChip);
      }
      drawLockChip();
      const r = A.screenRect(e);
      lockChip.style.display = 'block';
      lockChip.style.left = Math.round((r.left + r.right) / 2) + 'px';
      lockChip.style.top = Math.round(r.bottom + 2) + 'px';
    }
    // a key as the user's own keyboard names it (settings.md, "Key names for the scripts' own key
    // badges"): the layout the settings window saved, else the US name; stored keys stay positions
    // (KeyboardEvent.code). 'KeyZ' shows "Y" on a German keyboard.
    function keyLabel(code) {
      let L = {};
      try { L = JSON.parse(localStorage.getItem('ta-settings:layout') || '{}') || {}; } catch (e) { /* ignore */ }
      return String(code || '').split('+').map((p) => {
        if (L[p]) return String(L[p]).toUpperCase();
        const m = /^(?:Key|Digit)(.)$/.exec(p);
        return m ? m[1] : p;
      }).join('+') || '–';
    }
    const keyName = keyLabel;
    function drawLockChip() {
      if (!lockChip) return;
      // only when it changed: it's redrawn every frame, and a rebuild between press and
      // release would swallow a click on it
      const html = rebinding ? '<b>press a key</b> · Esc keeps it' :
        `locked <span data-k title="Action Preview: lock key (click to change)">${keyName(lockKey)}</span> · Esc · ` +
        `<span data-m="type" title="Units of a type the attacker hits harder than usual: tape / badge / off (click to switch)">⚠ ${marksSet.type}</span> · ` +
        `<span data-m="damage" title="Share of health a unit would lose: tint (its colour) / edge (tint + edge) / line (black, thicker) / off (click to switch)">▦ ${marksSet.damage}</span>` +
        (lock ? ` · <span data-pin title="Keep this unit's range on the map (click again: unpin)${pinKey ? ' · key ' + keyName(pinKey) : ''}">${(mono() ? '⊕ ' : '📌 ') + (pinAt(A.X(lock.e), A.Y(lock.e)) ? 'pinned' + (pinLook.numbers === 'off' ? '' : ' ' + (pinAt(A.X(lock.e), A.Y(lock.e)).ci + 1)) + (mono() ? '' : `<i class="ta-attack-pin-sq" style="background:${pinColour(pinAt(A.X(lock.e), A.Y(lock.e)))}"></i>`) : 'pin')}</span>` : '');
      if (lockChip.dataset.html !== html) { lockChip.innerHTML = html; lockChip.dataset.html = html; }
    }
    const hideLockChip = () => { if (lockChip) lockChip.style.display = 'none'; };
    // an enemy (as when hovering it) or one of your units (nothing of yours selected)
    function lockThreat(t) {
      if (!t || !A.has(t)) return null;
      const me = A.thisPlayer(), s = A.selected();
      if (me == null || (s && A.has(s) && A.ud(s).player === me)) return null;
      if (A.ud(t).player === me) return threatOf(t);
      return threatAt(t);
    }
    function setLock(e) { lock = e ? { e } : null; rebinding = false; if (!lock) hideLockChip(); schedule(); }
    w.addEventListener('keydown', (e) => {
      const tg = e.target;
      if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
      if (rebinding) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { rebinding = false; drawLockChip(); return; }
        if (e.code && !/^(Shift|Control|Alt|Meta|Tab|Enter)/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) {
          lockKey = e.code; rebinding = false;
          if (pinKey === lockKey) pinKey = '';   // one key, one action
          saveKeys(); settingsChanged();
          drawLockChip();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      if (document.querySelector('#ta-rb .ta-rb-ring')) return;   // Radial Build's menu is open: its keys
      if (e.key === 'Escape' && lock) { setLock(null); return; }
      if (pinKey && e.code === pinKey) {
        const t = hovered();
        if (t && A.has(t)) { togglePin(t); e.preventDefault(); e.stopPropagation(); }
        return;
      }
      if (e.code !== lockKey) return;
      if (lock) { setLock(null); e.preventDefault(); e.stopPropagation(); return; }
      const t = hovered();
      let th = null;
      try { th = lockThreat(t); } catch (er) { /* ignore */ }
      if (th) { setLock(t); e.preventDefault(); e.stopPropagation(); }
    }, true);

    // ---- update loop ------------------------------------------------------------
    let lastMouse = null, queued = false, shownKey = null, lastPv = null;
    function hovered() {
      if (!lastMouse || lastMouse.target !== A.board()) return null;
      const p = A.point(lastMouse);
      return p ? A.tileAt(p, at) : null;
    }
    function update() {
      queued = false;
      if (!panel) return;
      try { drawPins(); } catch (e) { console.error(TAG, e); }
      if (!watching && (lock || pins.length)) { watching = true; requestAnimationFrame(watchView); }
      let pv = null;
      try { pv = previewFor(hovered()); } catch (e) { console.error(TAG, e); }
      lastPv = pv;
      // locked enemy: ends when one of your units gets selected, or the enemy is gone
      if (lock) {
        const s0 = A.selected(), me0 = A.thisPlayer();
        if ((s0 && A.has(s0) && A.ud(s0).player === me0) || !A.has(lock.e) || me0 == null) setLock(null);
      }
      if (lock) {
        if (shownKey !== null) { panel.style.display = 'none'; shownKey = null; }
        drawSplash(null);
        let th = null, extra = '';
        try {
          th = lockThreat(lock.e);
          const h = hovered();
          if (th && !useEngineMoves) extra = roundsSvg(lock.e);
          if (th && h && h !== lock.e) {
            // your own unit: an enemy under the mouse = what blocks the attack; any other tile = what blocks the move
            const own = A.ud(lock.e).player === A.thisPlayer() && !(A.has(h) && isEnemy(A.ud(lock.e).player, A.ud(h).player));
            const mb = own && !useEngineMoves ? moveBlockersFor(lock.e, h) : null;
            extra += targetSvg(lock.e, h, mb ? Object.assign({ word: moveWord(mb, h) }, mb) : useEngineMoves ? { need: null, why: 'off', ways: [] } : blockersFor(lock.e, h), edgeOf(A.ud(lock.e).player, '#f44'));
          }
        } catch (e) { console.error(TAG, e); }
        if (th) { drawReach(th, extra); drawThreat(th); showLockChip(lock.e); } else setLock(null);
        return;
      }
      if (!pv) {
        if (shownKey !== null) { panel.style.display = 'none'; shownKey = null; }
        drawSplash(null);
        let th = null;
        try { th = threatAt(hovered()); } catch (e) { console.error(TAG, e); }
        if (th) { drawReach(th); drawThreat(th); } else { lastThreatT = null; drawMarks(null); drawThreat(null); }
        return;
      }
      drawThreat(null);
      const me = A.thisPlayer(), foe = A.ud(pv.to).player;
      const ca = textColorOf(me, '#8ccfff'), cd = textColorOf(foe, '#ff9b9b');
      const k = [pv.kind, A.X(pv.from), A.Y(pv.from), A.X(pv.to), A.Y(pv.to), ca, cd,
        pv.options.map((o) => o.key + '@' + o.hA + '/' + o.hD + ':' + o.tiles.map((t) => t.x + ',' + t.y).join(';')).join('|')].join(',');
      if (k !== shownKey) {
        panel.style.setProperty('--ta-attack-a', ca);
        panel.style.setProperty('--ta-attack-d', cd);
        panel.innerHTML = render(pv, ca, cd);
        panel.style.display = 'block';
        // wound bonus: in the dripping font and the enemy's colour, at the
        // panel's right edge (sticking out a bit), at the bottom of the
        // enemy row it belongs to (one per option, and per battleship attack)
        const pr = panel.getBoundingClientRect();
        for (const tr of panel.querySelectorAll('tr[data-w]')) {
          const r = tr.getBoundingClientRect(), tag = document.createElement('span');
          tag.className = 'ta-attack-w';
          tag.style.color = mono() ? '#fff' : cd;   // Monochrome: white in its black outline (both themes)
          tag.textContent = '+' + tr.dataset.w;
          tag.style.top = Math.round(r.bottom - pr.top) + 'px';
          panel.appendChild(tag);
          // outside the panel: it only overlaps the panel's right padding
          // (never a result number); the fire rises behind it, past the edge
          const x = Math.round(pr.width + tag.offsetWidth / 2 - 8);
          tag.style.left = x + 'px';
          if (WOUND_FIRE) {
            const f = document.createElement('span');
            f.innerHTML = flameFor(+tr.dataset.w);
            const fl = f.firstChild;
            fl.style.left = Math.max(x, Math.round(pr.width + 14)) + 'px';
            fl.style.top = Math.round(r.bottom - pr.top + 8) + 'px';
            panel.insertBefore(fl, tag);
          }
        }
        shownKey = k;
      }
      // the map may have panned or zoomed: place again every time
      // the panel stays off the option tiles, the units splash can hit and
      // (then) your own unit
      const avoid = (numbered(pv) ? pv.options.flatMap((o) => o.tiles.map((t) => at(t.x, t.y)).filter(Boolean).map((c) => A.screenRect(c))) : [])
        .concat(splashOf(pv).map((u) => at(u.x, u.y)).filter(Boolean).map((c) => A.screenRect(c)))
        .concat(splashOf(pv).length ? [A.screenRect(pv.from)] : []);
      place(A.screenRect(pv.to), avoid);
      drawMarks(pv, ca, edgeOf(me, '#35B9FF'));
      drawSplash(pv);
    }
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    // While something stays on the map (pins, a locked unit) it follows the map when that moves without
    // the mouse (scroll bar, arrow keys, a jump from the Mini-map): one tile's place is compared per frame.
    let watching = false, viewKey = '';
    function watchView() {
      const t = lock ? lock.e : pins.length ? at(pins[0].x, pins[0].y) : null;
      if (!t) { watching = false; viewKey = ''; return; }
      let k = viewKey;
      try { const r = A.screenRect(t); k = [r.left, r.top, r.right].map((v) => Math.round(v * 10)).join(); } catch (e) { /* page being rebuilt */ }
      if (k !== viewKey) { viewKey = k; schedule(); }
      requestAnimationFrame(watchView);
    }

    // Splash on the map: a small panel-style box at the top of every unit that
    // can be hit (yours too): "-1" (or "-1 -2") in its owner's colour, fading
    // the less likely it is, the % below in small grey; the most likely value
    // outlined. For the first (best) option.
    let splashKey = null;
    function splashOf(pv) { return pv && pv.kind === 'attack' ? (pv.options[0].splash || []) : []; }
    function drawSplash(pv) {
      if (!splashBox) return;
      const list = splashOf(pv);
      const key = list.map((u) => u.x + ',' + u.y + ':' + u.dmg.map(pct).join('/')).join(' ') + (colorblind() ? '|cb' : '');
      if (key !== splashKey) {
        splashKey = key;
        splashBox.innerHTML = list.map((u) => {
          const col = textColorOf(u.player, '#ddd'), vals = [];
          u.dmg.forEach((p, n) => { if (n > 0 && pct(p) > 0) vals.push(n); });
          const best = vals.reduce((b, n) => (u.dmg[n] > u.dmg[b] ? n : b), vals[0]);
          return `<div class="ta-attack-s${u.mine ? ' ta-attack-mine' : ''}">${u.mine && colorblind() ? '<div class="ta-attack-own">yours</div>' : mono() ? `<div class="ta-attack-own">${pnOf(u.player)}</div>` : ''}<table><tr>${vals.map((n) => `<td class="ta-attack-v${n === best ? ' ta-attack-top' : ''}" style="color:${fade(col, u.dmg[n])}">−${n}</td>`).join('')}</tr>` +
            `<tr>${vals.map((n) => `<td class="ta-attack-p" style="color:${fade(col, u.dmg[n])}">${pct(u.dmg[n])}%</td>`).join('')}</tr></table></div>`;
        }).join('');
      }
      // the map may have panned or zoomed
      list.forEach((u, i) => {
        const el = splashBox.children[i], c = at(u.x, u.y);
        if (!el || !c) return;
        const r = A.screenRect(c);
        el.style.left = Math.round((r.left + r.right) / 2) + 'px';
        el.style.top = Math.round(r.top + (r.bottom - r.top) * 0.06) + 'px';
      });
    }

    // Record attacks the server confirmed (wrap the callback of save('attack')).
    const origSave = g.save;
    g.save = function (action, data, cb) {
      if ((action === 'move' || action === 'retreat') && Array.isArray(data) && data.length >= 4 && pins.length) { try { pinsStaged(data); } catch (e) { console.error(TAG, e); } }
      if (action === 'attack' && typeof cb === 'function' && Array.isArray(data) && data.length >= 4) {
        const d = data.slice(0, 4);
        const inner = cb;
        cb = function (res) {
          try { if (res && res.success) record(d); } catch (e) { console.error(TAG, e); }
          boardVer++;
          const out = inner.apply(this, arguments);
          setTimeout(schedule, 0);
          return out;
        };
        return origSave.call(this, action, data, cb);
      }
      return origSave.apply(this, arguments);
    };
    A.redrawHook(() => { boardVer++; schedule(); setTimeout(freshThreats, 0); });

    w.addEventListener('mousemove', (e) => { lastMouse = e; schedule(); }, { capture: true, passive: true });
    for (const t of ['mouseup', 'click', 'keyup', 'wheel']) {
      w.addEventListener(t, () => setTimeout(schedule, 0), { capture: true, passive: true });
    }
    document.addEventListener('mouseleave', () => { lastMouse = null; schedule(); });
    w.addEventListener('blur', () => { lastMouse = null; schedule(); });

    // ---- settings window (settings.user.js), if installed ----------------------
    // The lock chip's values (keys, the two danger marks; ta-attack-keys, ta-attack-marks) and how pins
    // look (ta-attack-pinlook).
    const settingsView = {
      get type() { return marksSet.type; },
      get damage() { return marksSet.damage; },
      get pinNumbers() { return pinLook.numbers; },
      get pinLines() { return pinLook.lines; },
      keys: { get lock() { return lockKey; }, get pin() { return pinKey; } },
    };
    const settingsDef = {
      id: 'action-preview', name: 'Action Preview', version: VERSION,
      description: 'Threat view: hover a unit with nothing selected; the lock key keeps it, the pin key keeps its range on the map.',
      options: [
        { key: 'keys.lock', type: 'hotkey', label: 'Lock key', help: 'Locks the threat view of the hovered unit (enemy or yours); then point at a tile to see what is in the way. Again or Esc: release.' },
        { key: 'keys.pin', type: 'hotkey', label: 'Pin key', help: "Keeps the hovered unit's range on the map (light fill + outline), also over the next turns; again: unpin." },
        { key: 'type', type: 'choice', label: 'Units of a type the attacker hits harder than usual',
          help: "Band: round the tile in the attacker's colour and black. Badge: a small warning triangle in that colour.",
          choices: [{ value: 'tape', label: 'Band' }, { value: 'badge', label: 'Badge' }, { value: 'off', label: 'Off' }] },
        { key: 'damage', type: 'choice', label: 'Share of health a unit would lose',
          help: "Tint: the tile in the unit's colour, stronger the more it loses. Tint + edge: with a thin edge. Line: black, thicker the more it loses.",
          choices: [{ value: 'tint', label: 'Tint' }, { value: 'edge', label: 'Tint + edge' }, { value: 'line', label: 'Line' }, { value: 'off', label: 'Off' }] },
        { key: 'pinNumbers', type: 'choice', label: 'Numbers of pinned ranges',
          help: 'Pin + edge: on the unit and on small tags along its range. Fewer: only two tags.',
          choices: [{ value: 'edge', label: 'Pin + edge' }, { value: 'few', label: 'Fewer' }, { value: 'pin', label: 'Pin only' }, { value: 'off', label: 'Off' }] },
        { key: 'pinLines', type: 'choice', label: 'Line patterns of pinned ranges',
          help: 'A pattern per pin (solid, dashed, dotted). Colour-blind: only in those modes.',
          choices: [{ value: 'always', label: 'Always' }, { value: 'cb', label: 'Colour-blind' }] },
      ],
      get: () => settingsView,
      set(key, value) {
        if (key === 'keys.lock' || key === 'keys.pin') {
          const v = typeof value === 'string' ? value : '';
          if (key === 'keys.lock') { lockKey = v; if (v && pinKey === v) pinKey = ''; } else { pinKey = v; if (v && lockKey === v) lockKey = ''; }   // one key, one action
          rebinding = false; saveKeys(); drawLockChip(); schedule();
        }
        else if (key === 'type') setMarks(value);
        else if (key === 'damage') setMarks(null, value);
        else if (key === 'pinNumbers') setPinLook(value);
        else if (key === 'pinLines') setPinLook(null, value);
      },
      reset() { lockKey = LOCK_DEFAULT; pinKey = PIN_DEFAULT; rebinding = false; saveKeys(); setMarks(MARKS_DEFAULTS.type, MARKS_DEFAULTS.damage); setPinLook(PINLOOK_DEFAULTS.numbers, PINLOOK_DEFAULTS.lines); },
      defaults: () => ({ type: MARKS_DEFAULTS.type, damage: MARKS_DEFAULTS.damage, pinNumbers: PINLOOK_DEFAULTS.numbers, pinLines: PINLOOK_DEFAULTS.lines, keys: { lock: LOCK_DEFAULT, pin: PIN_DEFAULT } }),
      category: 'Information',
      canTurnOff: true,
      uses: ['theme', 'colorblind'],
    };
    const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);

    // ---- console --------------------------------------------------------------
    w.TA = Object.assign(w.TA || {}, {
      actionPreview: {
        frontend: A.name,
        game: g,
        // attack from where the unit stands, and all options (incl. moving first)
        at(x1, y1, x2, y2) { const a = at(x1, y1), d = at(x2, y2); return a && d && A.has(a) && A.has(d) ? compute(a, a, d, 1) : null; },
        // fix from where the unit stands (Plan Mode uses it for planned fixes)
        fixAt(x1, y1, x2, y2) { const a = at(x1, y1), d = at(x2, y2); return a && d && A.has(a) && A.has(d) ? computeFix(a, a, d) : null; },
        options(x1, y1, x2, y2, kind) { const a = at(x1, y1), d = at(x2, y2); return a && d && A.has(a) && A.has(d) ? optionsFor(a, d, kind || 'attack') : null; },
        shown: () => lastPv,
        attacks: attacksThisTurn,
        // why is (no) panel shown? state of the conditions right now
        debug() {
          const t = hovered(), s = A.selected();
          const xy = (c) => (c ? [A.X(c), A.Y(c)] : null);
          return { hovered: xy(t), selected: xy(s), myTurn: myTurn(), mouseOnBoard: !!lastMouse && lastMouse.target === A.board(),
            canAttack: !!(t && s && A.has(t) && A.has(s) && A.canAttack(s, t)),
            sources: t && s && A.has(t) && A.has(s) && t !== s ? sources(s, t, isEnemy(A.ud(s).player, A.ud(t).player) ? 'attack' : 'fix').map((o) => [A.X(o.T), A.Y(o.T), o.n]) : [], shown: shownKey };
        },
        threatIfClear: (x, y) => { const c = at(x, y); if (!c || !A.has(c)) return null; const me = A.thisPlayer();
          const t = threatFor(c, (n) => A.ud(n).player === me); return t && { reach: t.reach.map(pos), units: t.units.map(({ x, y, h, best, bestP, worst, worstP }) => ({ x, y, h, best, bestP, worst, worstP })) }; },
        // uncached, for tests: what a full recompute gives right now
        threatFresh: (x, y) => { const c = at(x, y); const t = c && A.has(c) ? threatFull(c) : null; const u = ({ x, y, h, best, bestP, worst, worstP, first, atk, strong, loss }) => Object.assign({ x, y, h, best, bestP, worst, worstP, atk, strong, loss }, first ? { first } : {});
          return t && { reach: t.reach.map(pos), units: t.units.map(u), ifReach: (t.ifReach || []).map(pos), ifUnits: (t.ifUnits || []).map(u) }; },
        // who must go first: (ex, ey) = enemy, (x, y) = any tile (your unit or e.g. a striped one)
        blockers: (ex, ey, x, y) => { const e = at(ex, ey), M = at(x, y); if (!e || !M || !A.has(e) || M === e) return null;
          const b = blockersFor(e, M); return { need: b.need, why: b.why, ways: (b.ways || []).map((wy) => wy.map(pos)) }; },
        lock: (x, y) => { const c = x == null ? null : at(x, y); setLock(c && A.has(c) ? c : null); return !!lock; },
        lockKey: () => lockKey,
        // pinned ranges: list, toggle the unit on (x, y), unpin all
        pins: () => { try { followPins(); } catch (e) { /* ignore */ } return pins.map((q) => ({ x: q.x, y: q.y, player: q.p, title: q.title, shown: pinShown(q), n: q.ci + 1, colour: pinColour(q) })); },
        pin: (x, y) => { const c = at(x, y); return c && A.has(c) ? togglePin(c) : null; },
        unpinAll: () => { pins = []; savePins(); drawLockChip(); schedule(); return 0; },
        pinKey: () => pinKey,
        // black hexagons on units in more danger: 'type' | 'damage' | 'off' (no argument: current)
        // marks on units in more danger: type 'tape' | 'badge' | 'off', damage 'tint' | 'edge' | 'line' | 'off' (no arguments: current)
        pinLook: (numbers, lines) => (numbers == null && lines == null ? Object.assign({}, pinLook) : setPinLook(numbers, lines)),
        marks: (type, damage) => (type == null && damage == null ? Object.assign({}, marksSet) : setMarks(type, damage)),
        // rounds until the unit on (x, y) can stand on each tile: [{ x, y, r (units as they stand, null = never), rt (terrain only) }]
        // what blocks a move of the unit on x1,y1 to the tile x2,y2 this turn
        moveBlockers: (x1, y1, x2, y2) => { const e = at(x1, y1), M = at(x2, y2); if (!e || !M || !A.has(e) || M === e) return null;
          const b = moveBlockersFor(e, M); return { why: b.why, need: b.need, ways: b.ways.map((wy) => wy.map(pos)), path: b.path && b.path.map(pos), stop: b.stop && pos(b.stop), retreat: !!b.retreat, word: moveWord(b, M) }; },
        rounds: (x, y) => { const c = at(x, y); if (!c || !A.has(c)) return null; return [...roundsFor(c)].map(([n, [r, rt]]) => ({ x: A.X(n), y: A.Y(n), r, rt, unit: A.has(n) })); },
        threatsReady: () => { freshThreats(); return { ready: threats.map.size, waiting: threats.queue.length, redoneLastChange: threats.redone }; },
        moveRange: (x, y) => { const c = at(x, y); return c && A.has(c) ? ownMoveRange(c).map(pos) : null; },
        movesFromEngine: () => useEngineMoves,
        threat: (x, y) => { const c = at(x, y); const t = c && A.has(c) ? threatOf(c) : null; const u = ({ x, y, h, best, bestP, worst, worstP, first, atk, strong, loss }) => Object.assign({ x, y, h, best, bestP, worst, worstP, atk, strong, loss }, first ? { first } : {});
          return t && { reach: t.reach.map(pos), units: t.units.map(u), ifReach: (t.ifReach || []).map(pos), ifUnits: (t.ifUnits || []).map(u) }; },
        splash: (x1, y1, x2, y2) => { const a = at(x1, y1), d = at(x2, y2); return a && d && A.has(a) && A.has(d) ? optionsFor(a, d, 'attack').map((r) => ({ tiles: r.tiles, splash: r.splash.map(({ x, y, h, mine, dmg }) => ({ x, y, h, mine, dmg })) })) : null; },
        formula: { damageOdds, rollOdds, woundBonus, hitChance, endHealth, splashOdds },
        // the panel's look, for Plan Mode's own result panel
        style: { fade, colorOf, CLOSE_CALL },
      },
    });

    const start = () => { buildPanel(); schedule(); setTimeout(() => { checkMoves(); freshThreats(); }, 500); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ===========================================================================
  // HOOKS: find the game instance on either frontend. Chains onto hooks other
  // scripts (Bulk Move, Time-lapse) put there, in any install order.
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

  // Classic: `var TAGame = function (obj) {...}`; the page constructs it in a
  // jQuery ready handler. Wrap the constructor once it exists; if another
  // script already put an accessor there, wrap what its getter returns.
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
      if (d.get.__taAction || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taAction = true;
      Object.defineProperty(w, 'TAGame', {
        configurable: true, enumerable: d.enumerable, get: getter,
        set(v) { if (oldSet) oldSet.call(w, v); },
      });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }

  // Beta: `class TAGame extends Phaser.Game` binds Phaser.Game when its script
  // runs, so wrap Phaser.Game right after Phaser has loaded.
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game) return;
    let marked = false;
    try { marked = !!P.Game.__taAction; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst, null);
        return inst;
      },
      get(target, k, recv) { return k === '__taAction' ? true : Reflect.get(target, k, recv); },
    });
  }

  function checkHooks() {
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  // A script's load event fires right after it ran and before the next script
  // runs: the moment the engine (or Phaser) is defined but not used yet.
  new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
      }
    }
  }).observe(document, { childList: true, subtree: true });
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  checkHooks();
  // Last resort: Bulk Move publishes the instance as window.__taGame.
  w.addEventListener('load', () => setTimeout(() => {
    if (found || !w.__taGame) return;
    const gm = w.__taGame;
    foundGame(fn(gm, 'getMap') ? 'classic' : 'beta', gm, null);
  }, 1500));
}

// Inject into the page context so this works in Tampermonkey, Violentmonkey
// and Greasemonkey 4 alike (GM4 always sandboxes userscripts).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taActionPreviewPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();
