// ==UserScript==
// @name         Tiny Attack - Time-lapse
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/timelapse/timelapse.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/timelapse/timelapse.user.js
// @description  Watch a match as a time-lapse on a clean minimap: one frame per player turn (or per round), units gliding between tiles and sized by value, building types told apart, with bases, units and army strength per player on the side, a match bar with the dates and the big moments (fights, heavy losses, capture streaks, players out), optional bars for income, bases, units, damage and kills, and optional overlays like the Mini-map's (moves, attack lines, damage hexes, builds, front lines, strength map: soft or high contrast). It plays at once; every view setting changes live. Export a GIF or MP4 (or a PNG frame) when you want one. Joins the Settings window if settings.user.js is installed. Built from the game's own replay data in the page, no extra server calls. Works on the classic (view.html) and the beta (test.html) frontend.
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
 * The server keeps no snapshot per round, only the starting board and the
 * action log. Both are already in the page:
 *   initial  starting tiles/units          classic: TAGame({initial}), beta: game.initial
 *   turn     turn[round][player][action]   from public.json (game.turn)
 * Actions: ['m',x1,y1,x2,y2] move, 'r' retreat, ['b',x,y,unitId,tone] build,
 * ['c',x,y] start capture (unit becomes unit 11), ['h',x,y] heal,
 * ['a',x1,y1,x2,y2,dmg,counter,splash,splashBack] attack (results stored, no
 * dice), ['f',x1,y1,x2,y2,fix,splash] fix.
 * Implicit rules (from the engine's replay()):
 *   - start of a player's turn: their units get the tile's health (lava, ...)
 *   - end of a player's turn: each of their unit-11s that did not start
 *     capturing this turn turns the tile into their base
 * The script replays this on its own copy of the board (the live game is not
 * touched), draws a minimap after every round and encodes the frames as a GIF
 * in the browser. Nothing is sent anywhere; the GIF is a local download.
 *
 * Coexists with Bulk Move (any version, any script order): it chains onto an
 * existing TAGame/Phaser hook instead of replacing it.
 *
 * Dates come from the game's own chat notices ("has started", "has conceded",
 * "has won"); the turn log itself has no times, so chat can't be tied to an
 * exact turn.
 *
 * Console: TA.timelapse.model(), TA.timelapse.steps(), TA.timelapse.make({ fps: 8, signal })
 */

function taTimelapsePage() {
  'use strict';

  // turned off in the Settings window (settings.user.js): do nothing at all
  try { if (JSON.parse(localStorage.getItem('ta-settings:off') || '[]').includes('timelapse')) { console.log('[TA-timelapse] turned off in Settings'); return; } } catch (e) { /* storage blocked: run */ }

  const TAG = '[TA-timelapse]';
  // the shared look from the Settings window (settings.user.js), if installed: theme of the
  // viewer's own panels, colour-blind mode of the picture. Without it: light, off (as before).
  const look = { theme: 'light', colorblind: 'off' };
  try { Object.assign(look, JSON.parse(localStorage.getItem('ta-settings:shared') || '{}')); } catch (e) { /* own default */ }
  const w = window;
  const fn = (o, n) => !!o && typeof o[n] === 'function';
  const CAPTURE_UNIT = 11;
  // ring-1 neighbours in the engine's order (getSiblingMatrix(y)[0]); splash
  // damage arrays use this order
  const RING = [
    [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], // even rows
    [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]],   // odd rows
  ];

  // ===========================================================================
  // HOOKS: find the game instance (and, for the classic frontend, the
  // constructor arguments, which hold `initial`).
  // ===========================================================================
  let found = null;          // { frontend, game, args, fetchObj }
  const waiting = [];
  const ours = new WeakSet();

  function foundGame(frontend, game, args) {
    if (found) return;
    found = { frontend, game, args: args || null, fetchObj: null };
    // classic: turn data is private; keep the last public.json the game loads
    if (frontend === 'classic' && fn(game, 'loadFetchObj')) {
      const orig = game.loadFetchObj;
      game.loadFetchObj = function (obj) {
        if (obj && obj.game && obj.game.data) found.fetchObj = obj;
        return orig.apply(this, arguments);
      };
    }
    console.log(TAG, `found the ${frontend} game`);
    for (const f of waiting.splice(0)) { try { f(found); } catch (e) { console.error(TAG, e); } }
  }
  const onGame = (f) => (found ? f(found) : waiting.push(f));

  // Classic: `var TAGame = function (obj) {...}` is a window property and the
  // page constructs the game later (jQuery ready). Wrap the constructor once it
  // exists; if another script (Bulk Move) already put an accessor there, wrap
  // what its getter returns instead of replacing it.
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
      if (d.get.__taTimelapse || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const get = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      get.__taTimelapse = true;
      Object.defineProperty(w, 'TAGame', {
        configurable: true, enumerable: d.enumerable, get,
        set(v) { if (oldSet) oldSet.call(w, v); },
      });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }

  // Beta: `class TAGame extends Phaser.Game` binds Phaser.Game when that script
  // runs, so wrap Phaser.Game right after Phaser has loaded. TAGame's super()
  // call then hands over the instance.
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game) return;
    let marked = false;
    try { marked = !!P.Game.__taTimelapse; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') waitBeta(inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taTimelapse' ? true : Reflect.get(target, k, recv); },
    });
  }
  function waitBeta(inst) {
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (inst.interface && inst.coordinate && inst.coordinate.length && inst.player && inst.player.length &&
          inst.mainScene && inst.mainScene.cameras) {
        clearInterval(t);
        foundGame('beta', inst, null);
      } else if (tries > 600) clearInterval(t);
    }, 100);
  }

  function checkHooks() { try { hookClassic(); } catch (e) { console.error(TAG, e); } try { hookPhaser(); } catch (e) { console.error(TAG, e); } }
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
    const g = w.__taGame;
    foundGame(fn(g, 'getMap') ? 'classic' : 'beta', g, null);
  }, 1500));

  // ===========================================================================
  // MODEL: everything the time-lapse needs, read from the game (read only)
  // ===========================================================================
  const rows = (t) => (t && t.key && t.data ? t.data.map((r) => {
    const o = {};
    t.key.forEach((k, i) => { o[k] = r[i]; });
    return o;
  }) : []);

  function readModel(f) {
    const g = f.game;
    const m = { frontend: f.frontend };
    if (f.frontend === 'classic') {
      const map = g.getMap();
      const tiles = new Map();
      m.coords = map.getCoordinates().map((c) => {
        const td = c.getTileData(), t = td.tile;
        tiles.set(t.getTileId(), t);
        return { x: c.getX(), y: c.getY(), tileId: t.getTileId(), skinId: td.skinId != null ? td.skinId : t.getSkinId(),
          typeSkin: t.getSkinId(), isPlayer: !!t.getIsPlayer(), title: t.getTitle() };
      });
      const unitObj = new Map(map.getUnit().map((u) => [u.getUnitId(), u]));
      m.units = new Map(map.getUnit().map((u) => [u.getUnitId(), {
        title: u.getTitle(), health: u.getHealth(), coin: u.getCoin() || 0, recoil: (fn(u, 'getRecoil') && u.getRecoil()) || 0,
        type: fn(u, 'getType') ? u.getType() : '', weight: fn(u, 'getWeight') ? u.getWeight() : '',
        tile: new Map(u.getTileUnit().map((tu) => [tu.tile.getTileId(), { health: tu.health || 0, heal: tu.heal || 0, coin: tu.coin || 0 }])),
      }]));
      m.players = [];
      for (let i = 0; i < g.getPlayerCount(); i++) {
        const p = g.getPlayerByIndex(i);
        m.players.push({ name: p.getUsername() || 'Player ' + (i + 1), hex: (g.getPlayerColor(p) || {}).hex,
          team: fn(p, 'getTeam') ? p.getTeam() : null,
          defeated: fn(p, 'getDefeated') ? !!p.getDefeated() : false, draw: fn(p, 'getDraw') ? !!p.getDraw() : false });
      }
      if (!f.args || !f.args.initial) throw new Error('starting position not found (the script must run at document-start)');
      if (!f.fetchObj) throw new Error('game data not loaded yet');
      m.initial = f.args.initial;
      m.buildUnit = Array.isArray(f.args.buildUnit) ? f.args.buildUnit.slice() : [];
      m.turn = rows(f.fetchObj.game)[0].turn || [];
      m.finished = !!g.getFinished();
      m.active = g.getPlayerIndex(g.getActivePlayer());
      m.title = fn(map, 'getTitle') ? map.getTitle() : '';
      m.coinTurn = fn(g, 'getCoinTurn') ? +g.getCoinTurn() || 0 : 0;
      m.coinBase = fn(g, 'getCoinBase') ? +g.getCoinBase() || 0 : 0;
      m.system = rows(f.fetchObj.chat).filter((r) => r.playerId == null).map((r) => ({ time: r.time, text: r.message }));
      // p: player index for a building in that player's colour, else neutral
      m.tileImage = (tileId, skinId, p) => {
        try { return tiles.get(tileId).getImage(p != null && p >= 0 ? g.getPlayerByIndex(p) : null, skinId); } catch (e) { return null; }
      };
      // the unit's DEFAULT sprite in the player's colour: players' own unit
      // skins are ignored so the same unit looks the same for everyone
      // (the engine loads the default sprite of every unit at map load)
      m.unitImage = (unitId, p, tone) => {
        const pl = g.getPlayerByIndex(p), keep = pl && pl.hasUnitSkin;
        try {
          if (pl) pl.hasUnitSkin = () => false;
          return unitObj.get(unitId).getImage(pl, tone || 0);
        } catch (e) { return null; } finally { if (pl) pl.hasUnitSkin = keep; }
      };
    } else {
      m.coords = g.coordinate.map((c) => ({
        x: c.x, y: c.y, tileId: c.tile.tile.tileId, skinId: c.tile.skinId != null ? c.tile.skinId : c.tile.tile.skinId,
        typeSkin: c.tile.tile.skinId, isPlayer: !!c.tile.tile.isPlayer, title: c.tile.tile.title,
      }));
      m.units = new Map(g.unit.map((u) => [u.unitId, {
        title: u.title, health: u.health, coin: u.coin || 0, recoil: u.recoil || 0, type: u.type || '', weight: u.weight || '',
        tile: new Map(u.tileUnit.map((tu) => [tu.tile.tileId, { health: tu.health || 0, heal: tu.heal || 0, coin: tu.coin || 0 }])),
      }]));
      m.players = g.player.map((p, i) => ({ name: p.username || 'Player ' + (i + 1), hex: (g.getPlayerColor(p) || {}).hex, team: p.team != null ? p.team : null,
        defeated: !!p.defeated, draw: !!p.draw }));
      m.initial = g.initial;
      m.buildUnit = Array.isArray(g.buildUnit) ? g.buildUnit.slice() : [];
      m.turn = g.turn || [];
      m.finished = !!g.finished;
      m.active = g.getPlayerIndex(g.activePlayer);
      m.title = (g.map && g.map.title) || '';
      m.coinTurn = +g.coinTurn || 0;
      m.coinBase = +g.coinBase || 0;
      m.system = (Array.isArray(g.chat) ? g.chat : []).filter((c) => c && c.player == null).map((c) => ({ time: c.time, text: c.message }));
      m.tileImage = (tileId, skinId, p) => {
        const key = 'skin-' + skinId + '-' + (p != null && p >= 0 ? p + 1 : 0);
        try { return g.textures.exists(key) ? g.textures.get(key).getSourceImage() : null; } catch (e) { return null; }
      };
      // the unit's DEFAULT sprite in the player's colour (players' own unit
      // skins are ignored; TAScene preloads skin-<unit.skinId>-<player>)
      m.unitImage = (unitId, p, tone) => {
        try {
          const u = g.getUnitById(unitId);
          let key = 'skin-' + u.skinId + '-' + (p + 1);
          if (g.textures.exists(key + '-' + (tone || 0))) key += '-' + (tone || 0);
          return g.textures.exists(key) ? g.textures.get(key).getSourceImage() : null;
        } catch (e) { return null; }
      };
    }
    m.gameId = new URLSearchParams(location.search).get('gameId') || '';
    // units that earn coins on some tile (miners): "economy" units
    for (const u of m.units.values()) u.econ = [...u.tile.values()].some((t) => t.coin > 0);
    m.dates = datesOf(m.system || []);
    return m;
  }

  // Dates from the game's own chat notices (the turn log has no times):
  // { start, end, ended, quit: { name: time } } in ms, null when unknown.
  const NAME_RE = /<strong>(.*?)<\/strong>/;
  const plain = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  function datesOf(system) {
    const d = { start: null, end: null, ended: false, quit: {} };
    for (const m of system) {
      if (typeof m.time !== 'number') continue;
      const t = String(m.text || ''), who = plain((NAME_RE.exec(t) || [])[1]);
      if (/has started/i.test(t)) d.start = m.time;
      else if (/has conceded/i.test(t) && who) d.quit[who] = m.time;
      else if (/has won|ended in a draw|is a draw/i.test(t)) { d.end = m.time; d.ended = true; }
    }
    return d;
  }

  // ===========================================================================
  // SIMULATOR: the engine's replay() rules on a plain copy of the board
  // ===========================================================================
  // Normalise an action; the classic engine also pushes long-form entries
  // (['move', [x1, y1, x2, y2]]) into its turn list at End Turn.
  const LONG = { move: 'm', retreat: 'r', build: 'b', capture: 'c', heal: 'h' };
  function norm(a) {
    if (!Array.isArray(a) || !a.length) return null;
    if (a[0] && a[0].length > 1) return LONG[a[0]] && Array.isArray(a[1]) ? [LONG[a[0]]].concat(a[1]) : null;
    return a;
  }

  function makeBoard(model) {
    const N = model.coords.length;
    const index = new Map();
    model.coords.forEach((c, i) => index.set(c.x + ',' + c.y, i));
    const B = {
      N, index,
      owner: new Int16Array(N).fill(-1),
      uid: new Array(N).fill(null),   // unit type id, null = empty
      up: new Array(N).fill(null),    // unit player index (null = none)
      uh: new Array(N).fill(null),    // unit health
      ut: new Array(N).fill(null),    // unit skin tone
      sid: new Array(N).fill(null),   // serial number of the unit (follows it when it moves)
      nextSid: 1,
      track: null,                    // Map sid -> [tile, tile, ...] of moves, when recording
      // totals per player: value of enemy units destroyed (cost x health share),
      // enemy units killed, own value lost (any cause)
      dealt: new Float64Array(model.players.length), kills: new Int32Array(model.players.length), lost: new Float64Array(model.players.length),
      hits: null,                     // Map tile -> { v, dealt[], lost[] } value hit there by/of each player, when recording (per step)
      caps: null,                     // [[tile, player], ...] bases taken, when recording (per step)
      // what the step did, for the overlays (when recording): moves [from, to, player],
      // attacks [from, to, player, damage], builds [tile, player, coins], dmgAt Map tile -> damage taken
      acts: null,
      at: (x, y) => { const i = index.get(x + ',' + y); return i === undefined ? -1 : i; },
    };
    B.clear = (i) => { B.uid[i] = null; B.up[i] = null; B.uh[i] = null; B.sid[i] = null; B.ut[i] = null; };
    B.has = (i) => i >= 0 && B.uid[i] != null;
    B.ring = (i) => {
      const c = model.coords[i], out = [];
      for (const [dx, dy] of RING[Math.abs(c.y % 2)]) out.push(B.at(c.x + dx, c.y + dy));
      return out;
    };
    B.maxHealth = (i) => { const u = model.units.get(B.uid[i]); return u ? u.health : 0; };
    B.tileUnit = (i) => { const u = model.units.get(B.uid[i]); return u ? u.tile.get(model.coords[i].tileId) : undefined; };
    // the engine's damage rule: survive only with more health than the damage.
    // by: the player who caused it (null: recoil), for the damage totals
    B.hit = (i) => { let h = B.hits.get(i); if (!h) { h = { v: 0, dealt: new Array(B.dealt.length).fill(0), lost: new Array(B.dealt.length).fill(0) }; B.hits.set(i, h); } return h; };
    B.hurt = (i, d, by) => {
      if (!B.has(i) || !(d > 0)) return;
      const p = B.up[i], u = model.units.get(B.uid[i]);
      const taken = Math.min(d, B.uh[i]);
      const val = u && u.health ? u.coin * taken / u.health : 0;
      const dies = !(B.uh[i] > d);
      if (dies) B.clear(i); else B.uh[i] = B.uh[i] - d;
      if (p != null && p >= 0 && p < B.lost.length) B.lost[p] += val;
      if (by != null && by >= 0 && by < B.dealt.length && by !== p) {
        B.dealt[by] += val;
        if (dies) B.kills[by]++;
        if (B.acts) B.acts.dmgAt.set(i, (B.acts.dmgAt.get(i) || 0) + taken);
        if (B.hits) {
          const h = B.hit(i);
          h.v += val; h.dealt[by] += val;
          if (p != null && p >= 0 && p < h.lost.length) h.lost[p] += val;
        }
      }
    };
    return B;
  }

  function setupInitial(model, B) {
    for (const r of rows(model.initial)) {
      const i = B.at(r.x, r.y);
      if (i < 0) continue;
      if (r.tilePlayer != null) B.owner[i] = r.tilePlayer - 1;
      if (r.unitPlayer != null) {
        const u = model.units.get(r.unitId);
        B.uid[i] = r.unitId;
        B.up[i] = r.unitPlayer - 1;
        B.uh[i] = r.unitHealth != null ? r.unitHealth : (u ? u.health : null);
        B.sid[i] = B.nextSid++;
        B.ut[i] = r.unitTone || 0;
      }
    }
  }

  function turnStart(model, B, p) {
    for (let i = 0; i < B.N; i++) {
      if (!B.has(i) || B.up[i] !== p) continue;
      const tu = B.tileUnit(i);
      if (tu) B.uh[i] = Math.min(B.maxHealth(i), B.uh[i] + tu.health);
    }
  }

  function applyAction(model, B, a) {
    a = norm(a);
    if (!a) return;
    const k = a[0];
    if (k === 'm' || k === 'r') {
      const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
      if (i < 0 || j < 0 || i === j) return;
      const sid = B.sid[i], tone = B.ut[i];
      B.uid[j] = B.uid[i]; B.up[j] = B.up[i]; B.uh[j] = B.uh[i];
      B.clear(i);
      B.sid[j] = sid; B.ut[j] = tone;
      if (B.track && sid != null) {
        if (!B.track.has(sid)) B.track.set(sid, [i]);
        B.track.get(sid).push(j);
      }
      if (B.acts && B.up[j] != null) B.acts.moves.push([i, j, B.up[j]]);
    } else if (k === 'b') {
      const i = B.at(a[1], a[2]), u = model.units.get(a[3]);
      if (i < 0) return;
      B.uid[i] = a[3];
      B.up[i] = B.owner[i] >= 0 ? B.owner[i] : null;
      B.uh[i] = u ? u.health : null;
      B.sid[i] = B.nextSid++;
      B.ut[i] = a[4] || 0;
      if (B.acts && B.up[i] != null) B.acts.builds.push([i, B.up[i], u ? u.coin : 0]);
    } else if (k === 'c') {
      const i = B.at(a[1], a[2]);
      if (i >= 0) B.uid[i] = CAPTURE_UNIT;
    } else if (k === 'h') {
      const i = B.at(a[1], a[2]);
      if (!B.has(i)) return;
      const tu = B.tileUnit(i);
      if (tu) B.uh[i] = Math.min(B.uh[i] + tu.heal, B.maxHealth(i));
    } else if (k === 'a') {
      const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
      if (i < 0 || j < 0) return;
      const atk = a[5], back = a[6], sp1 = a[7], sp2 = a[8];
      const pa = B.up[i], pd = B.up[j]; // attacker, defender (before anyone is hit)
      if (B.hits) B.hit(i); // the fight's area includes the attacker
      if (B.acts && pa != null) B.acts.attacks.push([i, j, pa, (atk > 0 ? atk : 0) + (sp1 && sp1.length ? sp1.reduce((t, x) => t + (x > 0 ? x : 0), 0) : 0)]);
      if (sp1 != null && sp1.length) B.ring(j).forEach((n, s) => B.hurt(n, sp1[s], pa));
      if (sp2 != null && sp2.length) B.ring(i).forEach((n, s) => B.hurt(n, sp2[s], pd));
      if (back !== null && back > 0) B.hurt(i, back, pd);
      if (atk !== null && atk > 0) B.hurt(j, atk, pa);
      const rec = (n) => { const u = model.units.get(B.uid[n]); return u ? u.recoil : 0; };
      if (B.has(i) && rec(i) > 0) B.hurt(i, rec(i));
      if (back > 0 && B.has(j) && rec(j) > 0) B.hurt(j, rec(j));
    } else if (k === 'f') {
      const j = B.at(a[3], a[4]);
      if (B.has(j)) B.uh[j] = Math.min(B.maxHealth(j), B.uh[j] + a[5]);
    }
  }

  function turnEnd(model, B, p, actions) {
    for (let i = 0; i < B.N; i++) {
      if (B.uid[i] !== CAPTURE_UNIT || B.up[i] !== p) continue;
      const c = model.coords[i];
      const started = actions.some((a) => { a = norm(a); return a && a[0] === 'c' && a[1] === c.x && a[2] === c.y; });
      if (started) continue;
      if (B.caps && model.coords[i].isPlayer && B.owner[i] !== p) B.caps.push([i, p]);
      B.owner[i] = p;
      B.clear(i);
    }
  }

  // Replays the whole log. onRound(info, B) after the start and after each
  // round; onTurn(info, B, actions) after each player's turn (optional).
  function simulate(model, onRound, onTurn) {
    const B = makeBoard(model);
    setupInitial(model, B);
    const R = model.turn.length, last = R - 1, og = model.active;
    if (onRound) onRound({ round: 0, rounds: R, partial: false }, B);
    for (let i = 0; i < R; i++) {
      const round = model.turn[i] || [];
      for (let j = 0; j < round.length; j++) {
        if (!(i < last || j <= og || model.finished)) continue;
        const actions = round[j] || [];
        turnStart(model, B, j);
        for (const a of actions) applyAction(model, B, a);
        if (i < last || j < og) turnEnd(model, B, j, actions);
        if (onTurn) onTurn({ round: i + 1, rounds: R, partial: i === last && !model.finished, player: j }, B, actions);
      }
      if (onRound) onRound({ round: i + 1, rounds: R, partial: i === last && !model.finished }, B);
    }
    return B;
  }

  // When a defeated player left the game. The log has no "concede" action, so
  // a player the game marks as defeated is taken as gone from their first turn
  // after their last action: [round index, player index], or null.
  function quitPoints(model) {
    return model.players.map((pl, j) => {
      if (!pl.defeated) return null;
      let last = -1;
      model.turn.forEach((r, i) => { const a = (r || [])[j]; if (a && a.some((x) => norm(x))) last = i; });
      return [last + 1, j];
    });
  }

  // pos: where the step is, { i: round index, p: player index after whose turn
  // (undefined = after the whole round) }; quits: quitPoints(model).
  // A player is crossed out (`out`) when eliminated (no bases, no units) or
  // once they have left the game.
  function statsOf(model, B, frameIndex, pos, quits) {
    const P = model.players.length;
    // strength: army value (cost x health share, like the game's army
    // strength); army: the same without economy units (miners); income: the
    // game's income rule, unitIncome = the part earned by units
    const s = model.players.map((_, j) => ({ bases: 0, units: 0, strength: 0, army: 0, income: 0, unitIncome: 0,
      dealt: Math.round(B.dealt[j] || 0), kills: B.kills[j] || 0, lost: Math.round(B.lost[j] || 0) }));
    for (let i = 0; i < B.N; i++) {
      const o = B.owner[i];
      if (o >= 0 && o < P && model.coords[i].isPlayer) s[o].bases++;
      const p = B.up[i];
      if (B.has(i) && p != null && p >= 0 && p < P) {
        const u = model.units.get(B.uid[i]);
        s[p].units++;
        if (u && u.health) {
          const v = Math.floor(u.coin * (B.uh[i] / u.health));
          s[p].strength += v;
          if (!u.econ) s[p].army += v;
          const tu = u.tile.get(model.coords[i].tileId);
          if (tu && tu.coin) s[p].unitIncome += Math.floor(tu.coin * B.uh[i] / u.health);
        }
      }
    }
    s.forEach((x, j) => {
      const q = quits && quits[j];
      const gone = !!(q && pos && (pos.p == null ? pos.i >= q[0] : (pos.i > q[0] || (pos.i === q[0] && pos.p >= q[1]))));
      x.out = (frameIndex > 0 && x.bases === 0 && x.units === 0) || gone;
      x.income = x.out ? 0 : (model.coinTurn || 0) + (model.coinBase || 0) * x.bases + x.unitIncome;
      if (x.out) x.unitIncome = 0;
    });
    return s;
  }

  // ===========================================================================
  // RENDERER: clean minimap + side panel
  // ===========================================================================
  const C0 = {
    bg: '#12161b', panel: '#1b2026', bar: '#2b323b', text: '#eef1f4', muted: '#8d97a3',
    line: '#2f3741', neutral: '#d5dae0', neutralEdge: '#59626e', building: '#2a3038', symbol: '#f1f4f7', outline: '#000000', void: '#0e1115',
  };
  const FALLBACK_PLAYERS = [
    ['#ffe08a', '#ffc94d', '#f4a91e', '#c47f0a', '#7d4f04'],
    ['#9fd4ff', '#5cb3ff', '#2a8de8', '#1765b3', '#0b3f73'],
    ['#ff9f9f', '#ff6b6b', '#e23d3d', '#a92424', '#661313'],
    ['#a8f0a0', '#6edc63', '#3bb32f', '#26801d', '#144d0f'],
    ['#e2b8ff', '#c98aff', '#a65ae6', '#7a37b0', '#4a1d6e'],
    ['#9ff2ec', '#5fe0d6', '#2db7ad', '#1d857e', '#0e524d'],
    ['#ffc6a0', '#ffa066', '#f07a32', '#b8561a', '#73330b'],
    ['#e6e6e6', '#c4c4c4', '#9a9a9a', '#6b6b6b', '#3d3d3d'],
  ];
  function playerShades(model, p) {
    const h = model.players[p] && model.players[p].hex;
    const fb = FALLBACK_PLAYERS[p % FALLBACK_PLAYERS.length];
    const ok = (v) => typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v);
    const pick = (k, i) => (h && ok(h[k]) ? (h[k][0] === '#' ? h[k] : '#' + h[k]) : fb[i]);
    return { lightest: pick('lightest', 0), lighter: pick('lighter', 1), normal: pick('normal', 2), darker: pick('darker', 3), darkest: pick('darkest', 4) };
  }

  // Colour-blind modes of the picture (the Settings window's shared look):
  // red-green / blue-yellow: the players in the Okabe-Ito palette (safe for both), in the
  // simple style; Monochrome: the players in grey steps (light and dark taking turns), each
  // with a rim of the other kind, so they are told apart by brightness, not colour.
  const SAFE_PLAYERS = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#999999'];
  // (none darker than #4a4a4a: the picture's panel is near-black)
  const MONO_PLAYERS = ['#ffffff', '#6b6b6b', '#bdbdbd', '#4a4a4a', '#e0e0e0', '#8f8f8f', '#a6a6a6', '#5c5c5c'];
  function shadesFrom(normal, mono) {
    const L = luminance(normal);
    if (mono) {
      const rim = L > 110 ? mixHex(normal, '#000000', 0.78) : mixHex(normal, '#ffffff', 0.72);
      return { lightest: mixHex(normal, '#ffffff', 0.6), lighter: mixHex(normal, '#ffffff', 0.3), normal,
        darker: mixHex(normal, L > 110 ? '#000000' : '#ffffff', 0.35), darkest: rim };
    }
    return { lightest: mixHex(normal, '#ffffff', 0.6), lighter: mixHex(normal, '#ffffff', 0.32), normal,
      darker: mixHex(normal, '#000000', 0.3), darkest: mixHex(normal, '#000000', 0.6) };
  }
  // a colour as a grey of the same brightness, squeezed into a darker range (monochrome terrain:
  // the players' white and light greys stay the brightest things on the map)
  const greyOf = (col, lo, hi) => { const L = luminance(col); const g = Math.round((lo == null ? 40 : lo) + L / 255 * ((hi == null ? 150 : hi) - (lo == null ? 40 : lo))); return rgbToHex(g, g, g); };
  // a canvas (sprite) in grey, in place
  function greyCanvas(cv) {
    if (!cv) return cv;
    try {
      const x = cv.getContext('2d', { willReadFrequently: true }), d = x.getImageData(0, 0, cv.width, cv.height), a = d.data;
      for (let i = 0; i < a.length; i += 4) { const v = Math.round(0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]); a[i] = a[i + 1] = a[i + 2] = v; }
      x.putImageData(d, 0, 0);
    } catch (e) { /* tainted: as it is */ }
    return cv;
  }

  const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const rgbToHex = (r, g, b) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);

  // Tile colours: the average of the tile TYPE's default sprite, so cosmetic
  // skins a map puts on single tiles (roads or graves drawn on grass, forest
  // variants, ...) don't change the colour: a tile looks like what it is.
  // Falls back to the tile's own skin, then to a guess from the tile's name.
  const loaded = (img) => img && (img.naturalWidth || img.width) ? img : null;
  const typeImage = (model, c, p) => {
    if (!model.tileImage) return null;
    const a = c.typeSkin != null ? loaded(model.tileImage(c.tileId, c.typeSkin, p)) : null;
    return a || (c.skinId !== c.typeSkin ? loaded(model.tileImage(c.tileId, c.skinId, p)) : null);
  };
  const GUESS = [
    [/water|sea|ocean|lake|river/i, '#3f7fc4'], [/deep/i, '#2c5f99'], [/lava|magma/i, '#d4562a'],
    [/mountain|rock|cliff/i, '#8a8a84'], [/forest|wood|jungle|tree/i, '#3f7a3a'], [/sand|desert|beach/i, '#d8c27a'],
    [/snow|ice/i, '#dde7ee'], [/swamp|marsh/i, '#5d6e45'], [/road|bridge/i, '#a39a86'], [/hill/i, '#8faa5a'],
    [/grass|plain|field|meadow/i, '#78ad4f'], [/city|town|base|factory|port|airport|mine/i, '#9aa1a8'],
  ];
  const colorCache = new Map();
  function tileColor(model, c) {
    const key = c.tileId;
    if (colorCache.has(key)) return colorCache.get(key);
    let col = null;
    const img = typeImage(model, c);
    if (img) {
      try {
        const cv = document.createElement('canvas');
        cv.width = 32; cv.height = 34;
        const x = cv.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, 32, 34);
        const d = x.getImageData(0, 0, 32, 34).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        }
        if (n > 20) col = rgbToHex(Math.round(r / n), Math.round(g / n), Math.round(b / n));
      } catch (e) { /* tainted or not loaded: guess */ }
    }
    if (!col) {
      const g = GUESS.find(([re]) => re.test(c.title || ''));
      if (g) col = g[1];
      else {
        let hsh = 0;
        for (const ch of String(c.title || c.tileId)) hsh = (hsh * 31 + ch.charCodeAt(0)) | 0;
        col = 'hsl(' + (Math.abs(hsh) % 360) + ',30%,50%)';
        const cv = document.createElement('canvas').getContext('2d');
        cv.fillStyle = col; col = cv.fillStyle; // normalise to #rrggbb
      }
    }
    // mountains: towards grey/khaki, a more natural look than the sprite's green
    if (terrainMark(c) === 'peaks') col = mixHex(col, '#aa9f7e', 0.65);
    // ice / snow: a cool blue tint, so it doesn't look like a hospital or a neutral base
    if (!c.isPlayer && /ice|snow|frost|glacier/i.test(c.title || '')) col = mixHex(col, '#b9d6ee', 0.45);
    colorCache.set(key, col);
    return col;
  }

  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  // ---------------------------------------------------------------------------
  // Buildings: an icon that fits the building's purpose when its name says what
  // it is (anchor = naval base/port, plane = airport, pickaxe = mine, tower =
  // land base/city/HQ), otherwise a geometric shape. Each type gets its own.
  // ---------------------------------------------------------------------------
  const ICON_RULES = [
    // air first: "Airport" also contains "port"
    [/air|plane|heli|jet/i, 'plane'],
    [/naval|\bport\b|harbo|dock|ship|\bsea\b|marin/i, 'anchor'],
    [/mine|gold|ore|quarry|oil|coin|money/i, 'pick'],
    [/base|land|city|town|hq|head|factory|fort|castle|barrack|camp|village/i, 'tower'],
  ];
  const SHAPES = ['hex', 'square', 'diamond', 'triangle', 'circle'];
  function buildingKinds(model) {
    const count = new Map();
    for (const c of model.coords) {
      if (!c.isPlayer) continue;
      const k = count.get(c.tileId) || { tileId: c.tileId, title: c.title || 'Building ' + c.tileId, n: 0, c };
      k.n++;
      count.set(c.tileId, k);
    }
    const kinds = [...count.values()].sort((a, b) => b.n - a.n || a.tileId - b.tileId);
    const usedIcons = new Set();
    let shape = 0;
    for (const k of kinds) {
      const rule = ICON_RULES.find(([re, icon]) => re.test(k.title) && !usedIcons.has(icon));
      if (rule) { k.icon = rule[1]; usedIcons.add(rule[1]); } else k.shape = SHAPES[shape++ % SHAPES.length];
    }
    return kinds;
  }

  // Icons in a 24 x 24 box: { fill: Path2D } and/or { stroke: Path2D, w }.
  const ICONS = {
    anchor: { stroke: 'M12 7.5V20.5 M7.5 10.5H16.5 M4.5 13.5Q5 20.5 12 20.5Q19 20.5 19.5 13.5 M3 15.5L4.5 13.5L6.5 15 M21 15.5L19.5 13.5L17.5 15', w: 2.4, fill: 'M12 1.8A2.9 2.9 0 1 1 11.99 1.8Z M12 3.6A1.1 1.1 0 1 0 12.01 3.6Z' },
    tower: { fill: 'M4 21.5V7.5H7.5V10.5H10.2V7.5H13.8V10.5H16.5V7.5H20V21.5H14V16.5A2 2 0 0 0 10 16.5V21.5Z' },
    plane: { fill: 'M12 1.5C13.2 1.5 13.6 3 13.6 4.5V9L22 14V16.5L13.6 13.8V18.5L16.5 20.5V22.5L12 21.2L7.5 22.5V20.5L10.4 18.5V13.8L2 16.5V14L10.4 9V4.5C10.4 3 10.8 1.5 12 1.5Z' },
    pick: { stroke: 'M4.5 19.5L15.5 8.5 M7 3.5Q17.5 3 20.5 17', w: 2.6 },
    plus: { fill: 'M9 2.5H15V9H21.5V15H15V21.5H9V15H2.5V9H9Z' },
    wrench: { stroke: 'M5 19L12.6 11.4 M19.6 4.6A5.2 5.2 0 1 0 19.6 12', w: 3.2 },
    crown: { fill: 'M2.5 19L1 7.5L7 12L12 3.5L17 12L23 7.5L21.5 19Z M2.5 20.5H21.5V23H2.5Z' },
    peaks: { fill: 'M1 20.5L9 5.5L12.6 12.2L15.6 8L23 20.5Z' },
    // bars and events
    shield: { fill: 'M12 1.8L21 5V11.6C21 17 17.3 20.9 12 22.6C6.7 20.9 3 17 3 11.6V5Z' },
    sword: { stroke: 'M20 4L8.5 15.5 M5.5 12.5L11.5 18.5 M7 17L3.5 20.5', w: 2.6 },
    coin: { fill: 'M12 2A10 10 0 1 1 11.99 2Z M12 5A7 7 0 1 0 12.01 5Z M12 8A4 4 0 1 1 11.99 8Z' },
    dot: { fill: 'M12 5A7 7 0 1 1 11.99 5Z' },
    burst: { fill: 'M12 1.5L14.5 8L21.5 6.5L17 12L21.5 17.5L14.5 16L12 22.5L9.5 16L2.5 17.5L7 12L2.5 6.5L9.5 8Z' },
    target: { stroke: 'M12 4.5A7.5 7.5 0 1 1 11.99 4.5Z M12 1V8 M12 16V23 M1 12H8 M16 12H23', w: 2.2 },
    swords: { stroke: 'M4 4L15 15 M20 4L9 15 M12.5 17.5L17.5 12.5 M6.5 12.5L11.5 17.5 M15.5 15.5L20 20 M8.5 15.5L4 20', w: 2.4 },
    flag: { fill: 'M4.5 2H7V22.5H4.5Z M7 3H20L16.5 8L20 13H7Z' },
    skull: { fill: 'M12 1.5C6.5 1.5 3 5.3 3 10C3 13.1 4.6 15.4 7 16.5V21.5H17V16.5C19.4 15.4 21 13.1 21 10C21 5.3 17.5 1.5 12 1.5Z M8.5 8A2.4 2.4 0 1 0 8.51 8Z M15.5 8A2.4 2.4 0 1 0 15.51 8Z' },
    down: { fill: 'M9 2.5H15V11.5H20.5L12 21.5L3.5 11.5H9Z' },
    up2: { stroke: 'M4.5 12.5L12 5L19.5 12.5 M4.5 20L12 12.5L19.5 20', w: 3 },
  };

  // Bars on the side panel (any of them; army strength by default). part: a
  // share of the value shown in a lighter shade (income earned by units).
  const METRICS = {
    strength: { label: 'army strength', icon: 'shield', get: (x) => x.strength },
    army: { label: 'army without miners', icon: 'sword', get: (x) => x.army },
    income: { label: 'income', icon: 'coin', get: (x) => x.income, part: (x) => x.unitIncome },
    bases: { label: 'bases', icon: 'tower', get: (x) => x.bases },
    units: { label: 'units', icon: 'dot', get: (x) => x.units },
    damage: { label: 'damage dealt', icon: 'burst', get: (x) => x.dealt },
    kills: { label: 'kills', icon: 'target', get: (x) => x.kills },
  };
  const EVENT_ICON = { fight: 'swords', loss: 'down', capture: 'up2', won: 'crown' };
  const FIGHT0 = '#ff7a45';
  const fmtDate = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtDay = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  // Terrain that matters for play gets a mark on the minimap, in a darker shade
  // of the tile's own colour (mountains: slow to cross, strong defence).
  // Roads (and bridges) change movement and defence, so they're drawn as a
  // road network: grey lines between neighbouring road tiles.
  // Hospitals (they heal) get a red cross.
  // grey tones for neutral buildings in the TinyAttack-style symbols (like the game's grey bases)
  const TA_NEUTRAL = { lightest: '#f4f6f8', lighter: '#d3d8de', normal: '#aab1b9', darker: '#7c848d', darkest: '#3f454c' };
  const TERRAIN_RULES = [[/guard|watch ?tower/i, 'tower'], [/mountain|peak|cliff/i, 'peaks'], [/road|street|bridge/i, 'road'], [/hospital|clinic|medical/i, 'plus']];
  const MARK_SIZE = { peaks: 0.74, plus: 0.5, tower: 0.6 };
  const ROAD0 = { outer: '#62666c', inner: '#a9acb0' };
  const mixHex = (a, b, f) => { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(...x.map((v, i) => Math.round(v + (y[i] - v) * f))); };
  const terrainMark = (c) => { if (c.isPlayer) return null; const r = TERRAIN_RULES.find(([re]) => re.test(c.title || '')); return r ? r[1] : null; };
  const darken = (hex, f) => rgbToHex(...hexToRgb(hex).map((v) => Math.round(v * (1 - f))));
  let iconCache = null;
  const iconPath = (k) => {
    if (!iconCache) {
      iconCache = {};
      for (const [n, v] of Object.entries(ICONS)) {
        iconCache[n] = { fill: v.fill ? new Path2D(v.fill) : null, stroke: v.stroke ? new Path2D(v.stroke) : null, w: v.w || 0 };
      }
    }
    return iconCache[k];
  };
  // Light or dark icon on a coloured background, whichever reads better.
  const luminance = (hex) => { const [r, g, b] = hexToRgb(hex); return 0.299 * r + 0.587 * g + 0.114 * b; };

  // Unit groups for the minimap: the shape shows land / water / air, a mark
  // inside shows light / heavy / stealth.
  // Support units get a symbol inside instead (by name): medic = plus,
  // miner = pickaxe, engineer = wrench.
  const ROLE_RULES = [[/medic|nurse|doctor|hospital/i, 'medic', 'plus'], [/miner/i, 'miner', 'pick'], [/engineer|mechanic|repair/i, 'engineer', 'wrench']];
  const groupOf = (u) => {
    const role = ROLE_RULES.find(([re]) => re.test(u.title || ''));
    return {
      move: /water|sea|naval/i.test(u.type || '') ? 'water' : /air/i.test(u.type || '') ? 'air' : 'land',
      weight: /heavy/i.test(u.weight || '') ? 'heavy' : /stealth/i.test(u.weight || '') ? 'stealth' : 'light',
      role: role ? role[1] : null, icon: role ? role[2] : null,
    };
  };

  // Winners of a finished game: the players the game doesn't mark as defeated
  // (a team's surviving members). None for a draw or an unfinished game.
  function winnersOf(model) {
    if (!model.finished || model.players.some((p) => p.draw)) return [];
    const w = model.players.map((p, i) => (p.defeated ? -1 : i)).filter((i) => i >= 0);
    return w.length && w.length < model.players.length ? w : [];
  }

  // Teams of a team game: [{ team, members: [player index, ...] }] in team
  // order, or null when the game has no teams (fewer than 2 distinct teams).
  // A player without a team counts as a team of their own.
  function teamsOf(model) {
    const by = new Map();
    model.players.forEach((p, i) => {
      const k = p.team != null && p.team !== '' ? 't' + p.team : 'p' + i;
      if (!by.has(k)) by.set(k, { team: p.team != null && p.team !== '' ? p.team : null, members: [] });
      by.get(k).members.push(i);
    });
    const list = [...by.values()];
    if (list.length < 2 || !list.some((t) => t.members.length > 1)) return null;
    return list.sort((a, b) => (a.team == null) - (b.team == null) || (+a.team - +b.team) || a.members[0] - b.members[0]);
  }

  function makeRenderer(model, width, opts) {
    opts = opts || {};
    const sprites = opts.look === 'sprites';
    const sizeByValue = !!opts.sizeByValue && !sprites;
    const P = model.players.length;
    const kinds = buildingKinds(model);
    const kindOf = new Map(kinds.map((k) => [k.tileId, k]));
    // marked terrain types on this map, for the legend
    const terrains = [];
    { const seen = new Set();
      for (const c of model.coords) { const m = terrainMark(c); if (m && !seen.has(c.tileId)) { seen.add(c.tileId); terrains.push({ tileId: c.tileId, title: c.title, mark: m, c }); } } }
    // unit groups that occur in this match (start + builds)
    const groups = [];
    if (!sprites) {
      const seen = new Set();
      const ids = new Set(rows(model.initial).filter((r) => r.unitPlayer != null).map((r) => r.unitId));
      for (const r of model.turn) for (const p of r || []) for (const a of p || []) { const n = norm(a); if (n && n[0] === 'b') ids.add(n[3]); }
      for (const id of ids) {
        const u = model.units.get(id);
        if (!u || id === CAPTURE_UNIT) continue;
        const gr = groupOf(u), key = gr.move + ' ' + gr.weight + ' ' + gr.role;
        if (!seen.has(key)) { seen.add(key); groups.push(gr); }
      }
      const order = { land: 0, water: 1, air: 2, light: 0, heavy: 1, stealth: 2 };
      const rk = (gr) => gr.role ? 1 + ROLE_RULES.findIndex((x) => x[1] === gr.role) : 0;
      groups.sort((a, b) => rk(a) - rk(b) || order[a.move] - order[b.move] || order[a.weight] - order[b.weight]);
    }
    // the match's unit set (what could be built), shown as small grey images
    const unitSet = (model.buildUnit || []).filter((id, k, a) => model.units.has(id) && a.indexOf(id) === k && id !== CAPTURE_UNIT);
    // the side panel grows with the image (it's drawn at `ui` times its size)
    const ui = width >= 1600 ? 1.7 : width >= 1000 ? 1.15 : 1;
    const PW = Math.max(170, Math.min(240, width * 0.27 / ui)); // panel width in panel units
    const panelInner = PW - 28;
    // bars (opts.bars: METRICS keys), per player rows or shares (opts.barMode 'share')
    const bars = (Array.isArray(opts.bars) && opts.bars.length ? opts.bars : ['strength']).filter((k, i, a) => METRICS[k] && a.indexOf(k) === i);
    if (!bars.length) bars.push('strength');
    const shareMode = opts.barMode === 'share';
    const matchBar = !!opts.matchBar && model.turn.length > 0;
    const showEvents = opts.events !== false;
    const legendMode = ['full', 'compact', 'map', 'off'].indexOf(opts.legend) !== -1 ? opts.legend : 'full';
    const ovKeys = (Array.isArray(opts.overlays) ? opts.overlays : []).filter((k, i, a) => OVERLAYS[k] && a.indexOf(k) === i);
    const ovOn = (k) => ovKeys.indexOf(k) !== -1;
    // strength map look: 'soft' (tinted tiles) or 'contrast' (the Mini-map's high contrast)
    const strHC = opts.strStyle === 'contrast';
    const strKey = strHC ? 'strHC' : 'str';
    // team colours (opts.colorBy 'team', team games only): every player takes the
    // colour of the lowest-numbered player in their team
    const teams = opts.colorBy === 'team' ? teamsOf(model) : null;
    const colorIdx = model.players.map((_, p) => p);
    if (teams) for (const t of teams) for (const p of t.members) colorIdx[p] = Math.min(...t.members);
    // colour-blind mode (the shared look): safe palette (simple style) / grey steps (Monochrome)
    const cbMode = opts.colorblind || 'off', mono = cbMode === 'mono';
    const cvd = !mono && cbMode !== 'off' && !sprites; // the TA style shows the game's own pictures in their colours
    const shades = model.players.map((_, p) => mono ? shadesFrom(MONO_PLAYERS[colorIdx[p] % MONO_PLAYERS.length], true)
      : cvd ? shadesFrom(SAFE_PLAYERS[colorIdx[p] % SAFE_PLAYERS.length], false) : playerShades(model, colorIdx[p]));
    const tcol = (c) => (mono ? greyOf(tileColor(model, c)) : tileColor(model, c));
    const FIGHT = mono ? '#f2f2f2' : FIGHT0;
    // the picture's own frame and panel colours: true greys in Monochrome (they are slightly blue)
    const C = mono ? Object.fromEntries(Object.entries(C0).map(([k, v]) => { const L = Math.round(luminance(v)); return [k, rgbToHex(L, L, L)]; })) : C0;
    const ROAD = mono ? { outer: '#3a3a3a', inner: '#6e6e6e' } : ROAD0;
    const winners = new Set(winnersOf(model));
    const CROWN = mono ? { fill: '#ffffff', edge: '#000000' } : { fill: '#f6c21c', edge: '#5a4200' };
    // a small gold crown, `size` px wide, left edge at x, centred on cy
    const drawCrown = (x, cy, size, c) => {
      c = c || ctx;
      const ip = iconPath('crown');
      c.save();
      c.translate(x, cy - size / 2);
      c.scale(size / 24, size / 24);
      c.lineJoin = 'round';
      c.strokeStyle = CROWN.edge; c.lineWidth = 3; c.stroke(ip.fill);
      c.fillStyle = CROWN.fill; c.fill(ip.fill, 'nonzero');
      c.restore();
    };
    // panel rows: name, "bases · units", then one bar per metric (13 px each);
    // a team row adds a line per member. Share mode: rows without bars, and
    // one 100% bar per metric above them.
    const MEMBER_H = 14, BAR_STEP = 13, SHARE_STEP = 16;
    const rowH = (t) => (shareMode ? 36 : 37 + bars.length * BAR_STEP) + (t ? t.members.length * MEMBER_H : 0);
    const rowsH = teams ? teams.reduce((h, t) => h + rowH(t), 0) : P * rowH(null);
    const shareH = shareMode ? bars.length * SHARE_STEP + 10 : 0;
    const ROWS_Y = 100 + shareH;
    let maxX = 0, maxY = 0;
    for (const c of model.coords) { maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y); }
    const natW = 64 * (maxX + 1) + 32, natH = 52 * maxY + 68;
    const panelW = Math.round(PW * ui);
    const pad = 8, mapW = width - panelW;
    let s = (mapW - 2 * pad) / natW;
    if (natH * s > width) s = (width - 2 * pad) / natH;
    // the match bar: under the map, across the map's column
    const barH = matchBar ? Math.ceil(48 * ui) : 0;

    // ---- legend blocks: { w, h, draw(c, x, y) } in panel units ----
    const measure = document.createElement('canvas').getContext('2d');
    const fitIn = (c, text, maxW) => {
      text = String(text);
      if (c.measureText(text).width <= maxW) return text;
      while (text.length > 1 && c.measureText(text + '…').width > maxW) text = text.slice(0, -1);
      return text + '…';
    };
    // legend entries per section: icon(c, cx, cy, size) + label
    const sections = [];
    if (kinds.length >= 2) sections.push({ head: 'BUILDINGS', items: kinds.map((kind) => ({ label: kind.title, icon: (c, cx, cy, sz) => {
      const im = sprites ? buildingSprite(kind.c, -1, 32, 34) : null;
      if (im) c.drawImage(im, cx - sz / 2 - 0.5, cy - sz / 2 - 0.5, sz + 1, (sz + 1) * 34 / 32);
      else drawBuilding(c, { cx, cy }, kind, null, sz / 2 / 32, 1.2);
    } })) });
    if (terrains.length) sections.push({ head: 'TERRAIN', items: terrains.map((t) => ({ label: t.title, icon: (c, cx, cy, sz) => {
      const g = { cx, cy }, col = t.mark === 'road' ? groundColor(t.c) : tcol(t.c), k = sz / 17;
      hexAt(c, g, sz / 2 / 32, 1); c.fillStyle = col; c.fill();
      if (t.mark === 'road') {
        c.save(); hexAt(c, g, sz / 2 / 32, 1); c.clip();
        for (const [w, rc] of [[4.5 * k, ROAD.outer], [2.2 * k, ROAD.inner]]) {
          c.strokeStyle = rc; c.lineWidth = w; c.beginPath(); c.moveTo(cx - 10 * k, cy + 6 * k); c.lineTo(cx + 10 * k, cy - 6 * k); c.stroke();
        }
        c.restore();
      } else drawIcon(c, g, t.mark, sz * (MARK_SIZE[t.mark] || 0.74) * 1.2, markCol(col, t.mark));
    } })) });
    if (groups.length >= 2) sections.push({ head: 'UNITS', items: groups.map((gr) => ({
      label: gr.role || `${gr.move === 'water' ? 'water' : gr.move === 'air' ? 'air' : 'land'} · ${gr.weight}`,
      icon: (c, cx, cy, sz) => groupMarker(c, { cx, cy }, gr, 5 * sz / 17, C.neutral, C.panel, C.neutralEdge) })) });
    if (ovKeys.length) sections.push({ head: 'OVERLAYS', items: ovKeys.map((k) => ({ label: OVERLAYS[k].label, icon: (c, cx, cy, sz) => ovIcon(c, k, cx, cy, sz) })) });
    if (unitSet.length) sections.push({ head: 'UNIT SET', set: unitSet });
    if (sizeByValue) sections.push({ size: true });
    // style: 'full' (headings, one entry per line), 'compact' (two columns,
    // smaller, no headings), 'card' (a boxed list for a corner of the map)
    const block = (sec, style, maxW) => {
      const full = style === 'full', card = style === 'card';
      const font = full ? '500 11px ' + FONT : '500 10px ' + FONT;
      const lineH = full ? 19 : 16, sz = full ? 17 : 13, padX = card ? 7 : 0;
      const headH = full ? 16 : card ? 13 : 0, padT = card ? 6 : 0, padB = card ? 5 : full ? 4 : 0;
      const head = (c, x, y) => { if (!headH) return; c.fillStyle = C.muted; c.font = (card ? '600 9px ' : '600 10px ') + FONT; c.textAlign = 'left'; c.fillText(sec.head, x + padX, y + padT + (card ? 8 : 10)); };
      const frame = (c, x, y, w, h) => { if (!card) return; c.fillStyle = C.panel; c.fillRect(x, y, w, h); c.strokeStyle = C.line; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); };
      if (sec.size) {
        measure.font = font;
        const w = card ? Math.ceil(2 * padX + 38 + measure.measureText('size = unit value').width) : maxW, h = card ? 22 : 16;
        return { w, h, draw: (c, x, y) => {
          frame(c, x, y, w, h);
          const yy = y + (card ? 4 : 0);
          c.fillStyle = C.muted;
          [2.5, 4, 5.5].forEach((r, n) => { c.beginPath(); c.arc(x + padX + 4 + n * 9 + r / 2, yy + 6, r, 0, Math.PI * 2); c.fill(); });
          c.font = font; c.textAlign = 'left'; c.fillText('size = unit value', x + padX + 34, yy + 10);
        } };
      }
      if (sec.set) {
        const cell = full ? 24 : 18, n = sec.set.length;
        const per = card ? Math.min(n, 6) : Math.max(1, Math.floor((maxW + 1) / cell));
        const w = card ? per * cell + 2 * padX : maxW, h = padT + headH + (headH ? 3 : 0) + Math.ceil(n / per) * cell + padB;
        return { w, h, draw: (c, x, y) => {
          frame(c, x, y, w, h); head(c, x, y);
          const y0 = y + padT + headH + (headH ? 3 : 0);
          c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
          sec.set.forEach((id, k) => {
            const im = greyUnit(id), cx = x + padX + (k % per) * cell, cy = y0 + Math.floor(k / per) * cell;
            if (im) c.drawImage(im, cx, cy, cell - 2, (cell - 2) * 68 / 64);
            else { c.fillStyle = C.bar; c.fillRect(cx + 3, cy + 3, cell - 8, cell - 8); }
          });
        } };
      }
      const cols = style === 'compact' && maxW >= 150 ? 2 : 1;
      measure.font = font;
      const labW = Math.max(...sec.items.map((it) => measure.measureText(it.label).width));
      const w = card ? Math.min(maxW, Math.ceil(2 * padX + sz + 10 + labW)) : maxW;
      const colW = (w - 2 * padX) / cols, n = sec.items.length;
      const h = padT + headH + Math.ceil(n / cols) * lineH + padB;
      return { w, h, draw: (c, x, y) => {
        frame(c, x, y, w, h); head(c, x, y);
        sec.items.forEach((it, k) => {
          const cx = x + padX + (k % cols) * colW, cy = y + padT + headH + Math.floor(k / cols) * lineH;
          it.icon(c, cx + sz / 2, cy + lineH / 2 - 0.5, sz);
          c.fillStyle = C.muted; c.font = font; c.textAlign = 'left';
          c.fillText(fitIn(c, it.label, colW - sz - 8), cx + sz + 5, cy + lineH / 2 + (full ? 4 : 3.5));
        });
      } };
    };
    const GAP = { full: 12, compact: 7 };
    const stackH = (list) => list.reduce((t, b) => t + b.h, 0) + Math.max(0, list.length - 1) * GAP[legendMode === 'full' ? 'full' : 'compact'];
    // ---- layout: image height, map position; in 'map' mode the legend goes
    // into empty corners of the map where it fits, the rest to the panel ----
    const panelBase = 92 + shareH + rowsH + 10;
    const heightFor = (legendUnits) => {
      const h0 = Math.max(Math.ceil(natH * s + 2 * pad) + barH, Math.ceil((panelBase + (legendUnits ? legendUnits + 12 : 0)) * ui));
      return h0 + (h0 % 2);
    };
    let height = 0, ox = 0, oy = 0, geo = null, onMap = [], panelBlocks = [];
    const place = () => {
      ox = Math.round((mapW - natW * s) / 2); oy = Math.round((height - barH - natH * s) / 2);
      geo = model.coords.map((c) => {
        const x = ox + (64 * c.x + 32 * (c.y % 2)) * s, y = oy + 52 * c.y * s;
        return { x, y, cx: x + 32 * s, cy: y + 34 * s };
      });
    };
    if (legendMode === 'map' && sections.length) {
      const cards = sections.map((sec) => ({ sec, b: block(sec, 'card', 150) })).sort((a, b) => b.b.w * b.b.h - a.b.w * a.b.h);
      const tryPlace = () => {
        const rects = geo.map((g) => [g.cx - 32 * s - 3, g.cy - 34 * s - 3, g.cx + 32 * s + 3, g.cy + 34 * s + 3]);
        const M = 6, X1 = mapW - M, Y1 = height - barH - M;
        const free = (x0, y0, x1, y1) => x0 >= M && y0 >= M && x1 <= X1 && y1 <= Y1 && !rects.some((r) => r[0] < x1 && r[2] > x0 && r[1] < y1 && r[3] > y0);
        // per corner: how far it's used along the edge (down/up) and across (right/left)
        const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([rx, by]) => ({ rx, by, down: 0, across: 0 }));
        const placed = [], left = [];
        for (const cd of cards) {
          const w = cd.b.w * ui, h = cd.b.h * ui;
          let spot = null;
          for (const k of corners) {
            for (const [dx, dy] of [[0, k.down], [k.across, 0]]) {
              const x0 = k.rx ? X1 - dx - w : M + dx, y0 = k.by ? Y1 - dy - h : M + dy;
              if (free(x0, y0, x0 + w, y0 + h) && !placed.some((p) => p.x < x0 + w + 4 && p.x + p.w + 4 > x0 && p.y < y0 + h + 4 && p.y + p.h + 4 > y0)) { spot = { k, x: x0, y: y0, w, h, dx, dy }; break; }
            }
            if (spot) break;
          }
          if (spot) {
            placed.push({ x: spot.x, y: spot.y, w, h, b: cd.b, sec: cd.sec });
            if (spot.dx === 0) spot.k.down = Math.max(spot.k.down, spot.dy + h + 6);
            if (spot.dy === 0) spot.k.across = Math.max(spot.k.across, spot.dx + w + 6);
          } else left.push(cd.sec);
        }
        return { placed, left };
      };
      height = heightFor(0);
      for (let pass = 0; pass < 4; pass++) {
        place();
        const r = tryPlace();
        // what didn't fit goes to the panel, in the original order
        const rest = sections.filter((sec) => r.left.indexOf(sec) !== -1).map((sec) => block(sec, 'compact', panelInner));
        const h2 = heightFor(rest.length ? stackH(rest) : 0);
        onMap = r.placed; panelBlocks = rest;
        if (h2 === height) break;
        height = h2;
        if (pass === 3) { place(); onMap = []; panelBlocks = sections.map((sec) => block(sec, 'compact', panelInner)); height = heightFor(stackH(panelBlocks)); }
      }
      place();
    } else {
      if (legendMode !== 'off') panelBlocks = sections.map((sec) => block(sec, legendMode === 'full' ? 'full' : 'compact', panelInner));
      height = heightFor(panelBlocks.length ? stackH(panelBlocks) : 0);
      place();
    }
    // hexagon of half-width 32*sc*k around g
    const hexAt = (ctx, g, sc, k) => {
      const hw = 32 * sc * k, top = 34 * sc * k, side = 18 * sc * k;
      ctx.beginPath();
      ctx.moveTo(g.cx, g.cy - top);
      ctx.lineTo(g.cx + hw, g.cy - side);
      ctx.lineTo(g.cx + hw, g.cy + side);
      ctx.lineTo(g.cx, g.cy + top);
      ctx.lineTo(g.cx - hw, g.cy + side);
      ctx.lineTo(g.cx - hw, g.cy - side);
      ctx.closePath();
    };
    const hexPath = (ctx, g, k) => hexAt(ctx, g, s, k);
    // geometric building shape of half-width hw around g
    const shapeAt = (ctx, g, shape, hw) => {
      ctx.beginPath();
      if (shape === 'square') { const h = hw * 0.85; ctx.rect(g.cx - h, g.cy - h, 2 * h, 2 * h); }
      else if (shape === 'diamond') { const h = hw * 1.15; ctx.moveTo(g.cx, g.cy - h); ctx.lineTo(g.cx + h, g.cy); ctx.lineTo(g.cx, g.cy + h); ctx.lineTo(g.cx - h, g.cy); ctx.closePath(); }
      else if (shape === 'triangle') { const h = hw * 1.2; ctx.moveTo(g.cx, g.cy - h); ctx.lineTo(g.cx + h * 0.95, g.cy + h * 0.7); ctx.lineTo(g.cx - h * 0.95, g.cy + h * 0.7); ctx.closePath(); }
      else if (shape === 'circle') ctx.arc(g.cx, g.cy, hw * 0.92, 0, Math.PI * 2);
      else hexAt(ctx, g, hw / 32, 1);
    };
    // icon centred on g, `size` pixels wide
    const drawIcon = (ctx, g, icon, size, color) => {
      const ip = iconPath(icon);
      if (!ip) return;
      ctx.save();
      ctx.translate(g.cx - size / 2, g.cy - size / 2);
      ctx.scale(size / 24, size / 24);
      ctx.fillStyle = color; ctx.strokeStyle = color;
      if (ip.fill) ctx.fill(ip.fill, 'evenodd');
      if (ip.stroke) { ctx.lineWidth = ip.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(ip.stroke); }
      ctx.restore();
    };
    // a building of kind `kind`, owner shades `sh` (null = neutral)
    const bEdge = Math.max(1, 3 * s);
    // TinyAttack-style symbols (opts.symbols 'ta' / 'ta3d'): shaped like the
    // game's own buildings and shaded in the owner's colour tones: base = a
    // two-tone pyramid, mine = terraced pit; 'ta3d' sits on a raised tile.
    const symbols = opts.symbols === 'ta' || opts.symbols === 'ta3d' ? opts.symbols : 'icons';
    const taSymbol = (ctx, g, kind, sh, sc, edgeW) => {
      sh = sh || TA_NEUTRAL;
      const W = 32 * sc * 0.86, raised = symbols === 'ta3d';
      const lw = Math.max(0.5, edgeW * 0.5);
      let top = g;
      if (raised) {
        const lift = W * 0.12;
        hexAt(ctx, { cx: g.cx, cy: g.cy + lift * 0.5 }, sc, 0.86);
        ctx.fillStyle = sh.darkest; ctx.fill();
        ctx.strokeStyle = C.outline; ctx.lineWidth = edgeW; ctx.stroke();
        top = { cx: g.cx, cy: g.cy - lift * 0.5 };
        hexAt(ctx, top, sc, 0.86);
        ctx.fillStyle = sh.normal; ctx.fill();
        ctx.strokeStyle = sh.darkest; ctx.lineWidth = lw; ctx.stroke();
      } else {
        hexAt(ctx, g, sc, 0.86);
        ctx.fillStyle = sh.normal; ctx.fill();
        ctx.strokeStyle = C.outline; ctx.lineWidth = edgeW; ctx.stroke();
      }
      const icon = kind && kind.icon;
      ctx.lineJoin = 'round';
      if (icon === 'tower') { // pyramid: lit left face, shaded right face
        const ax = top.cx, ay = top.cy - W * 0.5, by = top.cy + W * 0.34, mx = top.cx + W * 0.08, my = top.cy + W * 0.44;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(top.cx - W * 0.5, by); ctx.lineTo(mx, my); ctx.closePath();
        ctx.fillStyle = sh.lightest; ctx.fill();
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(mx, my); ctx.lineTo(top.cx + W * 0.5, by); ctx.closePath();
        ctx.fillStyle = sh.darker; ctx.fill();
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(top.cx - W * 0.5, by); ctx.lineTo(mx, my); ctx.lineTo(top.cx + W * 0.5, by); ctx.closePath();
        ctx.strokeStyle = sh.darkest; ctx.lineWidth = lw; ctx.stroke();
      } else if (icon === 'pick') { // open-pit mine: terraces stepping down
        [[0.66, 0, sh.lighter], [0.46, 0.05, sh.darker], [0.26, 0.1, sh.darkest]].forEach(([k, dy, col]) => {
          hexAt(ctx, { cx: top.cx, cy: top.cy + W * dy }, sc, k);
          ctx.fillStyle = col; ctx.fill();
          ctx.strokeStyle = sh.darkest; ctx.lineWidth = lw; ctx.stroke();
        });
      } else if (icon) {
        drawIcon(ctx, top, icon, 64 * sc * 0.56, luminance(sh.normal) < 90 ? sh.lightest : sh.darkest);
      } else {
        shapeAt(ctx, top, (kind && kind.shape) || 'hex', W * 0.5);
        ctx.fillStyle = sh.darker; ctx.fill();
        ctx.strokeStyle = sh.darkest; ctx.lineWidth = lw; ctx.stroke();
      }
    };
    const drawBuilding = (ctx, g, kind, sh, sc, edgeW) => {
      if (symbols !== 'icons') return taSymbol(ctx, g, kind, sh, sc, edgeW);
      const fill = sh ? sh.normal : C.symbol;
      if (kind && kind.icon) {
        hexAt(ctx, g, sc, 0.86);
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = C.outline; ctx.lineWidth = edgeW; ctx.stroke();
        drawIcon(ctx, g, kind.icon, 64 * sc * 0.62, luminance(fill) > 150 ? (mono ? '#171717' : '#14181d') : '#ffffff');
      } else {
        shapeAt(ctx, g, (kind && kind.shape) || 'hex', 32 * sc * 0.86);
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = C.outline; ctx.lineWidth = edgeW; ctx.stroke();
      }
    };

    const marks = model.coords.map(terrainMark);
    // Road and bridge tiles show the ground they're built on: roads the grass
    // colour, bridges the water of their own depth ("Bridge (Deep)" over
    // "Water (Deep)"), so only the road line stands out.
    const groundCache = new Map();
    const groundColor = (c) => {
      if (groundCache.has(c.tileId)) return groundCache.get(c.tileId);
      const count = new Map(); // title -> [coord, n] of the map's plain tiles
      for (const d of model.coords) { if (d.isPlayer || terrainMark(d)) continue; const e = count.get(d.title) || [d, 0]; e[1]++; count.set(d.title, e); }
      const pick = (test) => { let best = null; for (const [t, [d, n]] of count) if (test(t) && (!best || n > best[1])) best = [d, n]; return best && best[0]; };
      let ground = null;
      if (/bridge/i.test(c.title || '')) {
        const depth = (/\(([^)]+)\)/.exec(c.title || '') || [])[1];
        ground = (depth && pick((t) => /water|sea|ocean/i.test(t) && t.toLowerCase().includes(depth.toLowerCase()))) || pick((t) => /water|sea|ocean/i.test(t));
      } else ground = pick((t) => /grass|plain|field|meadow/i.test(t));
      const col = ground ? tcol(ground) : tcol(c);
      groundCache.set(c.tileId, col);
      return col;
    };
    const tileCols = model.coords.map((c, i) => marks[i] === 'road' ? groundColor(c) : tcol(c));
    const markCol = (col, mark) => mark === 'plus' ? (mono ? '#e6e6e6' : '#d93636') : darken(col, luminance(col) > 110 ? 0.38 : 0.45);
    // terrain once
    const base = document.createElement('canvas');
    base.width = width; base.height = height;
    const bx = base.getContext('2d');
    bx.fillStyle = C.bg; bx.fillRect(0, 0, mapW, height);
    bx.fillStyle = C.panel; bx.fillRect(mapW, 0, width - mapW, height);
    bx.lineJoin = 'round';
    model.coords.forEach((c, i) => {
      hexPath(bx, geo[i], 1);
      bx.fillStyle = tileCols[i]; bx.fill();
      bx.strokeStyle = tileCols[i]; bx.lineWidth = Math.max(0.6, 1.2 * s); bx.stroke(); // close seams
    });
    model.coords.forEach((c, i) => { if (marks[i] && marks[i] !== 'road') drawIcon(bx, geo[i], marks[i], 64 * s * (MARK_SIZE[marks[i]] || 0.74), markCol(tileCols[i], marks[i])); });
    // road network: a line from each road tile to its neighbouring road tiles;
    // road dead ends also join a neighbouring building (roads lead into bases).
    // Bridges get a deck across their own tile, along the direction that joins
    // land (or road) on both sides, so a single bridge spans its water.
    {
      const at = new Map(model.coords.map((c, i) => [c.x + ',' + c.y, i]));
      // neighbours W, E, NW, NE, SW, SE (undefined off the map); odd rows sit half a tile right
      const around = (c) => {
        const o = c.y % 2 ? 0 : -1;
        return [[c.x - 1, c.y], [c.x + 1, c.y], [c.x + o, c.y - 1], [c.x + o + 1, c.y - 1], [c.x + o, c.y + 1], [c.x + o + 1, c.y + 1]]
          .map(([x, y]) => at.get(x + ',' + y));
      };
      const DIR = [[-64, 0], [64, 0], [-32, -52], [32, -52], [-32, 52], [32, 52]].map(([dx, dy]) => [dx * s, dy * s]);
      const AXES = [[0, 1], [2, 5], [3, 4]]; // opposite sides: W-E, NW-SE, NE-SW
      const isWater = (j) => /water|sea|ocean|lake|river/i.test(model.coords[j].title || '') && marks[j] !== 'road';
      const endScore = (j) => (j == null ? 0 : marks[j] === 'road' ? 3 : isWater(j) ? 0 : 2);
      const segs = [], decks = [], dots = [];
      model.coords.forEach((c, i) => {
        if (marks[i] !== 'road') return;
        const all = around(c), nb = all.filter((j) => j != null), roads = nb.filter((j) => marks[j] === 'road');
        for (const j of roads) if (j > i) segs.push([i, j]);
        if (/bridge/i.test(c.title || '')) {
          // the deck: the axis whose two ends are best (road > land > water/off-map)
          let best = null;
          for (const [a, b] of AXES) {
            const sa = endScore(all[a]), sb = endScore(all[b]), sc = [Math.min(sa, sb), sa + sb];
            if (!best || sc[0] > best.sc[0] || (sc[0] === best.sc[0] && sc[1] > best.sc[1])) best = { a, b, sc };
          }
          // a bridge in the middle of a bridge chain is already joined by its links
          if (best.sc[0] > 0 || roads.length < 2) decks.push([i, best.a, best.b]);
          return;
        }
        if (roads.length < 2) for (const j of nb) if (model.coords[j].isPlayer) segs.push([i, j]);
        if (!roads.length) dots.push(i);
      });
      const roadW = Math.max(1.2, 64 * s * 0.24);
      for (const [w, col] of [[roadW, ROAD.outer], [roadW * 0.5, ROAD.inner]]) {
        bx.strokeStyle = col; bx.fillStyle = col; bx.lineWidth = w; bx.lineCap = 'round';
        bx.beginPath();
        for (const [i, j] of segs) { bx.moveTo(geo[i].cx, geo[i].cy); bx.lineTo(geo[j].cx, geo[j].cy); }
        // decks reach the tile's edges (half way to the neighbours)
        for (const [i, a, b] of decks) {
          const g = geo[i];
          bx.moveTo(g.cx + DIR[a][0] * 0.5, g.cy + DIR[a][1] * 0.5); bx.lineTo(g.cx + DIR[b][0] * 0.5, g.cy + DIR[b][1] * 0.5);
        }
        bx.stroke();
        for (const i of dots) { bx.beginPath(); bx.arc(geo[i].cx, geo[i].cy, w * 0.9, 0, Math.PI * 2); bx.fill(); }
      }
    }

    const cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    // units: soft edge in the player's darkest shade
    const unitR = Math.max(1.8, 17 * s), edge = Math.max(0.8, 2.5 * s);
    // Dot size by unit value (cost x health share, like the game's army
    // strength): area grows with value, compared to the median unit cost.
    const costs = [...model.units.values()].map((u) => u.coin).filter((c) => c > 0).sort((a, b) => a - b);
    const refCost = costs.length ? costs[Math.floor(costs.length / 2)] : 1;
    const MIN_F = 0.5, MAX_F = 1.75;
    // sprites: the unit image at 80% of a tile
    const SPRITE = 0.8, sw = Math.max(4, Math.round(64 * s * SPRITE)), shh = Math.max(4, Math.round(68 * s * SPRITE));
    const maxR = sprites ? Math.max(sw, shh) / 2 + 1 : sizeByValue ? unitR * MAX_F : unitR;
    function radius(B, i) {
      if (!sizeByValue || B.uid[i] === CAPTURE_UNIT) return unitR;
      const u = model.units.get(B.uid[i]);
      if (!u || !u.coin) return Math.max(1.2, unitR * 0.7);
      const v = u.coin * Math.max(0, Math.min(1, u.health ? B.uh[i] / u.health : 1));
      return Math.max(1.2, unitR * Math.max(MIN_F, Math.min(MAX_F, Math.sqrt(v / refCost))));
    }

    function fit(text, maxW) {
      if (ctx.measureText(text).width <= maxW) return text;
      while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
      return text + '…';
    }

    // Position along a path of tiles at t (0..1), by distance travelled.
    function along(path, t) {
      const pts = path.map((i) => geo[i]);
      const seg = [];
      let total = 0;
      for (let k = 1; k < pts.length; k++) { const d = Math.hypot(pts[k].cx - pts[k - 1].cx, pts[k].cy - pts[k - 1].cy); seg.push(d); total += d; }
      let want = total * t;
      for (let k = 1; k < pts.length; k++) {
        if (want <= seg[k - 1] || k === pts.length - 1) {
          const f = seg[k - 1] ? Math.min(1, want / seg[k - 1]) : 1;
          return { cx: pts[k - 1].cx + (pts[k].cx - pts[k - 1].cx) * f, cy: pts[k - 1].cy + (pts[k].cy - pts[k - 1].cy) * f };
        }
        want -= seg[k - 1];
      }
      return pts[pts.length - 1];
    }

    // unit marker shape (radius r) for a group, around g
    function groupPath(c, g, gr, r) {
      c.beginPath();
      if (gr.move === 'water') { const h = r * 1.2; c.moveTo(g.cx, g.cy - h); c.lineTo(g.cx + h, g.cy); c.lineTo(g.cx, g.cy + h); c.lineTo(g.cx - h, g.cy); c.closePath(); }
      else if (gr.move === 'air') { const h = r * 1.3; c.moveTo(g.cx, g.cy - h); c.lineTo(g.cx + h * 0.95, g.cy + h * 0.7); c.lineTo(g.cx - h * 0.95, g.cy + h * 0.7); c.closePath(); }
      else c.arc(g.cx, g.cy, r, 0, Math.PI * 2);
    }
    function groupMarker(c, g, gr, r, fill, mark, rim) {
      groupPath(c, g, gr, r);
      if (gr.weight === 'stealth') { c.fillStyle = mark; c.fill(); c.strokeStyle = fill; c.lineWidth = Math.max(1, r * 0.4); c.stroke(); return; }
      c.fillStyle = fill; c.fill();
      c.strokeStyle = rim; c.lineWidth = edge; c.stroke();
      if (gr.icon) { drawIcon(c, { cx: g.cx, cy: g.cy + (gr.move === 'air' ? r * 0.2 : 0) }, gr.icon, r * 1.55, mark); return; }
      if (gr.weight === 'heavy') { c.beginPath(); c.arc(g.cx, g.cy + (gr.move === 'air' ? r * 0.25 : 0), Math.max(0.8, r * 0.42), 0, Math.PI * 2); c.fillStyle = mark; c.fill(); }
    }

    // unit images look: buildings are the game's own building sprite (type
    // default, in the owner's colour or neutral), scaled once per (type, owner)
    const bspriteCache = new Map();
    const bsW = Math.max(4, Math.round(64 * s)), bsH = Math.max(4, Math.round(68 * s));
    function buildingSprite(c, p, w, h) {
      w = w || bsW; h = h || bsH;
      const k = c.tileId + ':' + p + ':' + w;
      if (bspriteCache.has(k)) return bspriteCache.get(k);
      let out = null;
      const img = typeImage(model, c, p);
      if (img) {
        out = document.createElement('canvas');
        out.width = w; out.height = h;
        const x = out.getContext('2d');
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        try { x.drawImage(img, 0, 0, w, h); } catch (e) { out = null; }
        if (out && mono) greyCanvas(out);
      }
      bspriteCache.set(k, out);
      return out;
    }

    // sprites scaled once per (unit, player, tone)
    const spriteCache = new Map();
    function sprite(uid, p, tone) {
      const k = uid + ':' + p + ':' + (tone || 0);
      if (spriteCache.has(k)) return spriteCache.get(k);
      let out = null;
      const img = model.unitImage ? model.unitImage(uid, p, tone) : null;
      if (img && (img.naturalWidth || img.width)) {
        out = document.createElement('canvas');
        out.width = sw; out.height = shh;
        const x = out.getContext('2d');
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        try { x.drawImage(img, 0, 0, sw, shh); } catch (e) { out = null; }
        if (out && mono) greyCanvas(out);
      }
      spriteCache.set(k, out);
      return out;
    }

    // a unit's image in grey (neutral: not any player's), 64x68 source size
    const greyCache = new Map();
    function greyUnit(uid) {
      if (greyCache.has(uid)) return greyCache.get(uid);
      let out = null;
      const img = model.unitImage ? model.unitImage(uid, 0, 0) : null;
      if (img && (img.naturalWidth || img.width)) {
        try {
          out = document.createElement('canvas');
          out.width = 64; out.height = 68;
          const x = out.getContext('2d', { willReadFrequently: true });
          x.drawImage(img, 0, 0, 64, 68);
          const d = x.getImageData(0, 0, 64, 68);
          const a = d.data;
          for (let i = 0; i < a.length; i += 4) {
            const v = Math.round(0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]);
            const g = Math.min(255, 40 + v * 0.85); // a little lighter: reads on the dark panel
            a[i] = a[i + 1] = a[i + 2] = g;
          }
          x.putImageData(d, 0, 0);
        } catch (e) { out = null; }
      }
      greyCache.set(uid, out);
      return out;
    }

    function drawUnit(B, i, g) {
      const p = B.up[i], sh = shades[p], uid = B.uid[i];
      if (sprites) {
        const im = sprite(uid, colorIdx[p], B.ut[i]);
        if (im) { ctx.drawImage(im, Math.round(g.cx - sw / 2), Math.round(g.cy - shh / 2)); return; }
      }
      const r = radius(B, i);
      if (uid === CAPTURE_UNIT) {
        ctx.beginPath(); ctx.arc(g.cx, g.cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = sh.lighter; ctx.lineWidth = Math.max(1.2, unitR * 0.45); ctx.stroke();
        return;
      }
      const u = model.units.get(uid);
      groupMarker(ctx, g, u ? groupOf(u) : { move: 'land', weight: 'light' }, r, sh.lighter, sh.darkest, sh.darkest);
    }

    function moversOf(B, glide) {
      const out = [];
      for (let i = 0; i < B.N; i++) if (B.has(i) && B.sid[i] != null && glide.paths.has(B.sid[i]) && B.up[i] != null && shades[B.up[i]]) out.push(i);
      return out;
    }
    function drawMovers(B, glide, list) {
      for (const i of list || moversOf(B, glide)) drawUnit(B, i, along(glide.paths.get(B.sid[i]), glide.t));
    }
    // The area the moving units cover on their way, in whole pixels.
    function moverBox(B, glide) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const r = maxR + edge + 2;
      for (const i of moversOf(B, glide)) {
        for (const t of glide.paths.get(B.sid[i])) {
          const g = geo[t];
          x0 = Math.min(x0, g.cx - r); y0 = Math.min(y0, g.cy - r); x1 = Math.max(x1, g.cx + r); y1 = Math.max(y1, g.cy + r);
        }
      }
      if (x1 < 0) return null;
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
      x1 = Math.min(width - 1, Math.ceil(x1)); y1 = Math.min(height - 1, Math.ceil(y1));
      return { x0, y0, x1, y1 };
    }

    // legend on the panel, in panel units (the panel is drawn scaled by `ui`)
    function drawLegend(x0, x1, y) {
      ctx.fillStyle = C.line; ctx.fillRect(x0, y, x1 - x0, 1);
      y += 12;
      const gap = GAP[legendMode === 'full' ? 'full' : 'compact'];
      for (const b of panelBlocks) { b.draw(ctx, x0, y); y += b.h + gap; }
    }

    // ---- event effects on the map ----
    // neighbours W, E, NW, NE, SW, SE of each tile (undefined off the map);
    // hexagon edge e (from the top corner, clockwise) faces neighbour EDGE_NB[e]
    const nbrs = neighboursOf(model);
    const EDGE_NB = [3, 1, 5, 4, 0, 2];
    const FX_ALPHA = [0.42, 0.28, 0.15], FX_LINE = [0.11, 0.08, 0.05];
    const fxColor = (f) => (f.type === 'fight' ? FIGHT : shades[f.p] ? shades[f.p].lightest : C.text);
    // fights tint their tiles (under the buildings), every effect outlines its area
    function drawFxFill(view) {
      if (!showEvents || !view || !view.fx.length) return;
      ctx.save();
      for (const f of view.fx) {
        if (f.type !== 'fight') continue;
        ctx.globalAlpha = FX_ALPHA[f.age] || 0.1;
        ctx.fillStyle = FIGHT;
        for (const i of f.tiles) { hexPath(ctx, geo[i], 1); ctx.fill(); }
      }
      ctx.restore();
    }
    // (save/restore: the line settings must not leak into later drawing)
    function drawFxLine(view) {
      if (!showEvents || !view || !view.fx.length) return;
      ctx.save();
      for (const f of view.fx) {
        const set = new Set(f.tiles), hw = 32 * s, top = 34 * s, side = 18 * s;
        ctx.strokeStyle = fxColor(f);
        ctx.lineWidth = Math.max(1, Math.min(3, 64 * s * (FX_LINE[f.age] || 0.05)));
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const i of set) {
          const g = geo[i], V = [[g.cx, g.cy - top], [g.cx + hw, g.cy - side], [g.cx + hw, g.cy + side], [g.cx, g.cy + top], [g.cx - hw, g.cy + side], [g.cx - hw, g.cy - side]];
          for (let e = 0; e < 6; e++) {
            if (set.has(nbrs[i][EDGE_NB[e]])) continue;
            ctx.moveTo(V[e][0], V[e][1]); ctx.lineTo(V[(e + 1) % 6][0], V[(e + 1) % 6][1]);
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- overlays (see OVERLAYS); ov = { acts, area } of the step shown ----
    const HEX_DMG = mono ? ['#d9d9d9', '#a6a6a6', '#6e6e6e', '#3a3a3a'] : ['#f6a5c0', '#ee5d88', '#cf1f4e', '#8c0b2f'];
    const dmgCol = (d) => HEX_DMG[d <= 2 ? 0 : d <= 5 ? 1 : d <= 9 ? 2 : 3];
    const BURST = mono ? { fill: '#ffffff', edge: '#000000' } : { fill: '#ff3b30', edge: '#4a0a06' };
    // a tinted tile: the tile's lightness in grey, mixed with the colour (keeps
    // land / water apart without the colour turning muddy: red over water ≠ purple)
    const AREA_F = 0.55, STR_F = 0.72, CONTESTED = mono ? '#4f4f4f' : '#4b525c';
    const tintCache = new Map();
    const tint = (i, col, f) => {
      const k = tileCols[i] + col + f;
      let v = tintCache.get(k);
      if (!v) { const L = Math.round(95 + 0.55 * (luminance(tileCols[i]) - 95)); v = mixHex(rgbToHex(L, L, L), col, f); tintCache.set(k, v); }
      return v;
    };
    const strSide = (c) => Math.floor(((c % 1000) - 1) / 4), strLevel = (c) => ((c % 1000) - 1) % 4 + 1;
    const strCol = (c) => { const sh = shades[strSide(c)] || shades[0]; const l = strLevel(c); return l === 1 ? sh.lighter : l === 2 ? sh.normal : sh.darkest; };
    const T64 = 64 * s; // a tile's width in pixels
    // high-contrast strength map (as in the Mini-map): the map greyed out; per tile a solid
    // tile in the strongest side's colour, its SIZE = how strong (4 steps), so it reads the
    // same for every colour (black and white too: a light rim around dark colours, a dark rim
    // around light ones); a close call is split in two, the runner-up's colour on the right
    const HC_DIM = mono ? '#1e1e1e' : '#1c2026', HC_F = 0.72, HC_FRONT = 0.3, HC_STEP = [0.42, 0.6, 0.78, 0.96];
    const HC_LIGHT = mono ? '#d0d0d0' : '#ced4da', HC_DARK = mono ? '#383838' : '#343a40';
    const hcRim = (sh) => { const L = luminance(sh.normal); return L < 70 ? HC_LIGHT : L > 200 ? HC_DARK : sh.darkest; };
    const hcDim = (i) => mixHex(tileCols[i], HC_DIM, HC_F);
    function hcTile(c, g, code, sc) {
      const sh = shades[Math.floor(((code & 255) - 1) / 4)] || shades[0];
      if (!sh) return;
      const f = HC_STEP[((code & 255) - 1) % 4] * sc, two = code >> 8;
      hexPath(c, g, f); c.fillStyle = sh.normal; c.fill();
      if (two) {
        const sh2 = shades[two - 1] || sh;
        c.save(); c.beginPath(); c.rect(g.cx, g.cy - 64 * s, 64 * s, 128 * s); c.clip();
        hexPath(c, g, f); c.fillStyle = sh2.normal; c.fill(); c.restore();
      }
      hexPath(c, g, f); c.lineWidth = Math.max(1, T64 * 0.04); c.strokeStyle = two ? '#ffffff' : hcRim(sh); c.stroke();
    }
    // areas: under the buildings
    function drawOvArea(ov) {
      if (!ov) return;
      ctx.save();
      const a = ov.area;
      // high contrast: the map greyed out first (front lines, if on, then tint over it)
      if (a && strHC && a.strHC) for (let i = 0; i < a.strHC.length; i++) { ctx.fillStyle = hcDim(i); hexPath(ctx, geo[i], 1.02); ctx.fill(); }
      if (a && a.front) {
        for (let i = 0; i < a.front.length; i++) {
          const f = a.front[i];
          if (f === -1) continue;
          const dimFront = strHC && a.strHC; // with the high-contrast strength map: dark territories, so its tiles stand out
          ctx.fillStyle = dimFront ? (f === -2 ? hcDim(i) : mixHex(hcDim(i), shades[f] ? shades[f].normal : CONTESTED, HC_FRONT))
            : f === -2 ? tint(i, CONTESTED, 0.7) : tint(i, shades[f] ? shades[f].normal : CONTESTED, AREA_F);
          hexPath(ctx, geo[i], 1.02); ctx.fill();
        }
        // border lines where two sides meet
        ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, T64 * 0.06); ctx.lineCap = 'round';
        ctx.beginPath();
        const hw = 32 * s, top = 34 * s, side = 18 * s;
        for (let i = 0; i < a.front.length; i++) {
          const f = a.front[i];
          if (f < 0) continue;
          const g = geo[i], V = [[g.cx, g.cy - top], [g.cx + hw, g.cy - side], [g.cx + hw, g.cy + side], [g.cx, g.cy + top], [g.cx - hw, g.cy + side], [g.cx - hw, g.cy - side]];
          for (let e = 0; e < 6; e++) {
            const n = nbrs[i][EDGE_NB[e]];
            if (n == null || a.front[n] < 0 || a.front[n] === f || n < i) continue;
            ctx.moveTo(V[e][0], V[e][1]); ctx.lineTo(V[(e + 1) % 6][0], V[(e + 1) % 6][1]);
          }
        }
        ctx.stroke();
      }
      if (a && strHC && a.strHC) for (let i = 0; i < a.strHC.length; i++) if (a.strHC[i]) hcTile(ctx, geo[i], a.strHC[i], 1);
      if (a && !strHC && a.str) {
        for (let i = 0; i < a.str.length; i++) { const c = a.str[i]; if (!c) continue; ctx.fillStyle = tint(i, strCol(c), STR_F); hexPath(ctx, geo[i], 1.02); ctx.fill(); }
        ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(0.8, T64 * 0.035);
        ctx.beginPath();
        for (let i = 0; i < a.str.length; i++) if (a.str[i] >= 1000) { hexPath(ctx, geo[i], 0.72); }
        ctx.stroke();
      }
      if (ov.acts && ovOn('attackHexes')) {
        ctx.globalAlpha = 1;
        for (const [i, d] of ov.acts.dmgAt) { if (!(d > 0)) continue; ctx.fillStyle = dmgCol(d); hexPath(ctx, geo[i], 0.9); ctx.fill(); }
      }
      ctx.restore();
    }
    const arrow = (c, a, b, w, col, edgeCol) => {
      const dx = b.cx - a.cx, dy = b.cy - a.cy, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      const head = Math.max(3, w * 3.2), ex = b.cx - ux * head * 0.6, ey = b.cy - uy * head * 0.6;
      const tri = () => { c.beginPath(); c.moveTo(b.cx + ux * head * 0.4, b.cy + uy * head * 0.4); c.lineTo(ex - uy * head * 0.55, ey + ux * head * 0.55); c.lineTo(ex + uy * head * 0.55, ey - ux * head * 0.55); c.closePath(); };
      for (const [lw, cc] of [[w + 2, edgeCol], [w, col]]) {
        c.strokeStyle = cc; c.lineWidth = lw; c.beginPath(); c.moveTo(a.cx, a.cy); c.lineTo(ex, ey); c.stroke();
      }
      tri(); c.fillStyle = col; c.fill(); c.strokeStyle = edgeCol; c.lineWidth = 1; c.stroke();
    };
    const burst = (c, g, r) => {
      c.beginPath();
      for (let k = 0; k < 16; k++) { const ang = k * Math.PI / 8, rr = k % 2 ? r * 0.45 : r; c.lineTo(g.cx + Math.cos(ang) * rr, g.cy + Math.sin(ang) * rr); }
      c.closePath(); c.fillStyle = BURST.fill; c.fill(); c.strokeStyle = BURST.edge; c.lineWidth = Math.max(0.8, r * 0.12); c.stroke();
    };
    // build rings: half a tile across for a cheap unit, up to 1.4 tiles for the dearest
    const buildR = (coin) => Math.max(3, 32 * s * Math.min(1.4, 0.55 + 0.4 * Math.sqrt(Math.max(0, coin) / refCost)));
    const burstR = (d) => Math.max(3, 32 * s * (0.35 + 0.45 * Math.min(10, Math.max(0, d)) / 10));
    // lines and rings: above the units
    function drawOvLines(ov) {
      if (!ov || !ov.acts) return;
      const A = ov.acts;
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (ovOn('builds')) {
        for (const [i, p, coin] of A.builds) {
          const sh = shades[p]; if (!sh) continue;
          const r = buildR(coin);
          for (const [lw, cc] of [[Math.max(1.6, T64 * 0.12) + 2, sh.darkest], [Math.max(1.6, T64 * 0.12), sh.lightest]]) {
            ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(geo[i].cx, geo[i].cy, r, 0, Math.PI * 2); ctx.stroke();
          }
        }
      }
      if (ovOn('moves')) {
        const w = Math.max(1, T64 * 0.07);
        for (const [i, j, p] of A.moves) {
          const sh = shades[p]; if (!sh) continue;
          arrow(ctx, geo[i], geo[j], w, sh.lightest, sh.darkest);
        }
      }
      if (ovOn('attackLines')) {
        const w = Math.max(1, T64 * 0.07);
        for (const [i, j, p] of A.attacks) {
          const sh = shades[p]; if (!sh) continue;
          for (const [lw, cc] of [[w + 2, sh.darkest], [w, sh.normal]]) {
            ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(geo[i].cx, geo[i].cy); ctx.lineTo(geo[j].cx, geo[j].cy); ctx.stroke();
          }
        }
        for (const [, j, , d] of A.attacks) burst(ctx, geo[j], burstR(d));
      }
      ctx.restore();
    }
    // legend icons
    function ovIcon(c, k, cx, cy, sz) {
      const g = { cx, cy }, sh = shades[0] || TA_NEUTRAL, r = sz / 2;
      c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
      if (k === 'moves') arrow(c, { cx: cx - r * 0.8, cy: cy + r * 0.5 }, { cx: cx + r * 0.8, cy: cy - r * 0.5 }, Math.max(1.2, sz * 0.12), C.neutral, C.outline);
      else if (k === 'attackLines') { c.strokeStyle = C.neutral; c.lineWidth = Math.max(1.2, sz * 0.12); c.beginPath(); c.moveTo(cx - r * 0.85, cy + r * 0.6); c.lineTo(cx + r * 0.3, cy - r * 0.2); c.stroke(); burst(c, { cx: cx + r * 0.35, cy: cy - r * 0.25 }, r * 0.6); }
      else if (k === 'attackHexes') { hexAt(c, g, sz / 2 / 32, 0.95); c.fillStyle = HEX_DMG[2]; c.fill(); hexAt(c, { cx: cx - r * 0.1, cy }, sz / 2 / 32, 0.45); c.fillStyle = HEX_DMG[0]; c.fill(); }
      else if (k === 'builds') { c.strokeStyle = C.neutral; c.lineWidth = Math.max(1.2, sz * 0.13); c.beginPath(); c.arc(cx, cy, r * 0.7, 0, Math.PI * 2); c.stroke(); }
      else if (k === 'front') {
        hexAt(c, g, sz / 2 / 32, 0.95); c.save(); c.clip();
        c.fillStyle = (shades[0] || sh).normal; c.fillRect(cx - r, cy - r, r, sz);
        c.fillStyle = (shades[1] || sh).normal; c.fillRect(cx, cy - r, r, sz);
        c.restore(); c.strokeStyle = '#ffffff'; c.lineWidth = Math.max(1, sz * 0.08); c.beginPath(); c.moveTo(cx, cy - r); c.lineTo(cx, cy + r); c.stroke();
      } else if (k === 'strength' && strHC) {
        hexAt(c, g, sz / 2 / 32, 0.95); c.fillStyle = HC_DIM; c.fill();
        const sh1 = shades[0] || sh, sh2 = shades[1] || sh;
        hexAt(c, g, sz / 2 / 32, 0.8); c.fillStyle = sh1.normal; c.fill();
        c.save(); c.beginPath(); c.rect(cx, cy - r, r, sz); c.clip(); hexAt(c, g, sz / 2 / 32, 0.8); c.fillStyle = sh2.normal; c.fill(); c.restore();
        hexAt(c, g, sz / 2 / 32, 0.8); c.lineWidth = Math.max(1, sz * 0.06); c.strokeStyle = '#ffffff'; c.stroke();
      } else if (k === 'strength') {
        hexAt(c, g, sz / 2 / 32, 0.95); c.fillStyle = sh.lighter; c.fill();
        hexAt(c, g, sz / 2 / 32, 0.62); c.fillStyle = sh.normal; c.fill();
        hexAt(c, g, sz / 2 / 32, 0.3); c.fillStyle = sh.darkest; c.fill();
      }
      c.restore();
    }

    // ---- the match bar: dates, event icons, the strength shares over time
    // and a playhead; the static part is drawn once (setTimeline) ----
    const barX0 = pad, barW = mapW - 2 * pad, barY0 = height - barH, BW = barW / ui;
    let barLit = null, barDim = null, barSteps = 1, dateL = '', dateR = '';
    const groupsOfRows = () => (teams ? teams.map((t) => ({ members: t.members, sh: shades[t.members[0]] })) : model.players.map((_, p) => ({ members: [p], sh: shades[p] })));
    const evColor = (e) => (e.type === 'fight' ? FIGHT : e.type === 'won' ? CROWN.fill : shades[e.players[0]] ? shades[e.players[0]].lighter : C.text);
    const evIcon = (e) => (e.type === 'out' ? (e.gaveUp ? 'flag' : 'skull') : EVENT_ICON[e.type]);
    const names = (ps) => ps.map((p) => model.players[p].name);
    const evText = (e) => {
      const n = names(e.players);
      if (e.type === 'fight') return 'Big fight: ' + (n.length > 1 ? n[0] + ' vs ' + n[1] : n[0] || '');
      if (e.type === 'loss') return `${n[0]} lost ${Math.round(e.share * 100)}% of the army`;
      if (e.type === 'capture') return `${n[0]} took ${e.value} bases`;
      if (e.type === 'out') return e.gaveUp ? `${n[0]} gave up${e.time ? ' · ' + fmtDay(e.time) : ''}` : `${n[0]} was eliminated`;
      if (e.type === 'won') return `${teams && n.length > 2 ? 'Team ' + model.players[e.players[0]].team : n.join(' & ')} won${e.time ? ' · ' + fmtDay(e.time) : ''}`;
      return '';
    };
    const barIcon = (c, e, x, y, size, color) => {
      if (e.type === 'won' && color !== C.muted) { drawCrown(x - size / 2, y + size / 2, size, c); return; }
      drawIcon(c, { cx: x, cy: y + size / 2 }, evIcon(e), size, color);
    };
    const stepX = (k) => (barSteps > 1 ? 6 + (BW - 12) * k / (barSteps - 1) : BW / 2);
    function setTimeline(steps, events) {
      if (!matchBar) return;
      barSteps = steps.length;
      const d = model.dates || {};
      if (d.start) {
        const end = d.end || (model.finished ? null : Date.now());
        dateL = fmtDate(d.start);
        dateR = end ? `${d.end ? fmtDate(end) : 'today'} · ${Math.max(1, Math.round((end - d.start) / 864e5))} days` : '';
      }
      const rowsG = groupsOfRows();
      const mk = (lit) => {
        const cv2 = document.createElement('canvas');
        cv2.width = barW; cv2.height = barH;
        const c = cv2.getContext('2d');
        c.scale(ui, ui);
        // shares of army strength, stacked, one column per step
        const CY = 31, CH = 12;
        c.fillStyle = C.bar; c.fillRect(6, CY, BW - 12, CH);
        const K = steps.length;
        if (K > 1) {
          const tot = steps.map((st) => st.stats.reduce((t, x) => t + x.strength, 0));
          let acc = steps.map(() => 0);
          for (const g of rowsG) {
            const v = steps.map((st, k) => (tot[k] ? g.members.reduce((t, p) => t + st.stats[p].strength, 0) / tot[k] : 0));
            c.beginPath();
            for (let k = 0; k < K; k++) { const x = stepX(k), y = CY + CH * acc[k]; if (k) c.lineTo(x, y); else c.moveTo(x, y); }
            for (let k = K - 1; k >= 0; k--) c.lineTo(stepX(k), CY + CH * (acc[k] + v[k]));
            c.closePath();
            c.fillStyle = lit ? g.sh.normal : g.sh.darkest; c.fill();
            acc = acc.map((a, k) => a + v[k]);
          }
        }
        // event icons above it (most important first, no overlaps)
        if (showEvents) {
          const taken = [];
          for (const e of events.slice().sort((a, b) => EVENT_RANK[a.type] - EVENT_RANK[b.type])) {
            const x = Math.max(7, Math.min(BW - 7, stepX(e.k)));
            if (taken.some((t) => Math.abs(t - x) < 12)) continue;
            taken.push(x);
            barIcon(c, e, x, 16, 11, lit ? evColor(e) : C.muted);
          }
        }
        // dates
        c.font = '500 10px ' + FONT; c.fillStyle = C.muted; c.textBaseline = 'alphabetic';
        if (dateL) { c.textAlign = 'left'; c.fillText(dateL, 6, 11); }
        if (dateR) { c.textAlign = 'right'; c.fillText(dateR, BW - 6, 11); }
        return cv2;
      };
      barLit = mk(true); barDim = mk(false);
    }
    function drawBar(view) {
      if (!matchBar || !barLit) return;
      const k = view ? view.k : 0;
      const xp = Math.round(stepX(k) * ui);
      ctx.fillStyle = C.bg; ctx.fillRect(barX0, barY0, barW, barH);
      if (xp > 0) ctx.drawImage(barLit, 0, 0, xp, barH, barX0, barY0, xp, barH);
      if (xp < barW) ctx.drawImage(barDim, xp, 0, barW - xp, barH, barX0 + xp, barY0, barW - xp, barH);
      ctx.save();
      ctx.translate(barX0, barY0); ctx.scale(ui, ui);
      const x = stepX(k);
      ctx.fillStyle = C.text; ctx.fillRect(x - 1, 15, 2, 29);
      // caption: the newest event(s) on show
      // (the newest of each kind: two fights in a row show once)
      const live = (showEvents && view ? view.events.slice().sort((a, b) => b.k - a.k || EVENT_RANK[a.type] - EVENT_RANK[b.type]) : [])
        .filter((e, i, a) => a.findIndex((o) => o.type === e.type && (o.type !== 'out' || o.players[0] === e.players[0])) === i);
      if (live.length) {
        ctx.font = '600 10.5px ' + FONT;
        const side = Math.max(ctx.measureText(dateL).width, ctx.measureText(dateR).width) + 12;
        const room = BW - 2 * side - 16;
        const text = fitIn(ctx, live.slice(0, 2).map(evText).join(' · '), room);
        const tw = ctx.measureText(text).width, x0 = (BW - tw - 15) / 2;
        ctx.fillStyle = C.bg; ctx.fillRect(x0 - 4, 0, tw + 23, 14);
        barIcon(ctx, live[0], x0 + 5, 1.5, 10, evColor(live[0]));
        ctx.fillStyle = C.text; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(text, x0 + 15, 11);
      }
      ctx.restore();
    }

    // glide: { paths: Map sid -> [tile, ...], t } draws those units part-way
    // along their path (in-between frames); t null leaves them out.
    // view: the step's events ({ k, fx, events }, see eventsOf), optional
    // ov: the overlays to show ({ acts, area }, see overlaysOf), optional
    function draw(info, B, stats, glide, view, ov) {
      ctx.drawImage(base, 0, 0);
      drawOvArea(ov);
      drawFxFill(view);
      // buildings (and any owned tile)
      for (let i = 0; i < B.N; i++) {
        const c = model.coords[i], o = B.owner[i];
        if (!c.isPlayer && o < 0) continue;
        if (sprites) {
          const im = buildingSprite(c, o >= 0 ? colorIdx[o] : o);
          if (im) { ctx.drawImage(im, Math.round(geo[i].x), Math.round(geo[i].y)); continue; }
        }
        drawBuilding(ctx, geo[i], kindOf.get(c.tileId), o >= 0 ? shades[o] : null, s, bEdge);
      }
      drawFxLine(view);
      const moving = [];
      for (let i = 0; i < B.N; i++) {
        if (!B.has(i)) continue;
        const p = B.up[i];
        if (p == null || !shades[p]) continue;
        if (glide && B.sid[i] != null && glide.paths.has(B.sid[i])) { moving.push(i); continue; }
        drawUnit(B, i, geo[i]);
      }
      drawOvLines(ov);
      // moving units last, so they pass over the others
      if (glide && glide.t != null) drawMovers(B, glide, moving);
      drawBar(view);

      // side panel, drawn at `ui` scale
      ctx.fillStyle = C.panel; ctx.fillRect(mapW, 0, width - mapW, height);
      ctx.save();
      ctx.translate(mapW, 0);
      ctx.scale(ui, ui);
      const x0 = 14, x1 = PW - 14;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      // map name and game number
      ctx.fillStyle = C.muted; ctx.font = '600 11px ' + FONT;
      const idText = model.gameId ? '#' + model.gameId : '';
      const idW = idText ? ctx.measureText(idText).width + 8 : 0;
      ctx.fillText(fit(model.title || 'Tiny Attack', x1 - x0 - idW), x0, 22);
      if (idText) { ctx.font = '500 11px ' + FONT; ctx.textAlign = 'right'; ctx.fillText(idText, x1, 22); ctx.textAlign = 'left'; }
      ctx.fillStyle = C.text; ctx.font = '700 26px ' + FONT;
      const big = info.round === 0 ? '0' : String(info.round);
      ctx.fillText(big, x0, 52);
      const bw = ctx.measureText(big).width;
      ctx.fillStyle = C.muted; ctx.font = '500 14px ' + FONT;
      ctx.fillText('/ ' + info.rounds, x0 + bw + 6, 52);
      if (info.player != null && model.players[info.player]) {
        ctx.font = '600 12px ' + FONT;
        ctx.fillStyle = shades[info.player].lighter;
        ctx.fillText(fit(model.players[info.player].name + "'s turn", x1 - x0), x0, 72);
      } else {
        ctx.font = '600 11px ' + FONT; ctx.fillStyle = C.muted;
        ctx.fillText(info.round === 0 ? 'START' : info.partial ? 'ROUND (IN PROGRESS)' : 'ROUND', x0, 72);
      }
      ctx.fillStyle = C.line; ctx.fillRect(x0, 82, x1 - x0, 1);

      // one row per player, or per team in team colours (team values summed)
      const sum = (list) => { const o = { out: true }; for (const x of list) { for (const k in x) if (typeof x[k] === 'number') o[k] = (o[k] || 0) + x[k]; o.out = o.out && x.out; } return o; };
      const rows = teams ? teams.map((t) => ({ st: sum(t.members.map((p) => stats[p])), sh: shades[t.members[0]], name: t.team != null ? 'Team ' + t.team : model.players[t.members[0]].name,
        members: t.members, active: t.members.indexOf(info.player) !== -1, h: rowH(t), won: t.members.some((p) => winners.has(p)) }))
        : stats.map((st, p) => ({ st, sh: shades[p], name: model.players[p].name, members: null, active: info.player === p, h: rowH(null), won: winners.has(p) }));
      const icon10 = (k, x, cy) => drawIcon(ctx, { cx: x + 5, cy }, METRICS[k].icon, 10, C.muted);
      // share mode: one 100% bar per metric, split by player (or team)
      if (shareMode) {
        let y = 94;
        for (const k of bars) {
          const m = METRICS[k], vals = rows.map((r) => Math.max(0, m.get(r.st) || 0)), tot = vals.reduce((a, b) => a + b, 0);
          icon10(k, x0, y + 4);
          const bx = x0 + 16, bwid = x1 - bx;
          ctx.fillStyle = C.bar; ctx.fillRect(bx, y, bwid, 8);
          if (tot > 0) {
            let acc = 0;
            rows.forEach((r, n) => {
              const xa = bx + Math.round(bwid * acc / tot), xb = bx + Math.round(bwid * (acc + vals[n]) / tot);
              acc += vals[n];
              if (xb <= xa) return;
              ctx.fillStyle = r.sh.normal; ctx.fillRect(xa, y, xb - xa, 8);
              const part = m.part ? Math.min(vals[n], Math.max(0, m.part(r.st) || 0)) : 0;
              if (part > 0) { const xp = Math.max(xa, xb - Math.round(bwid * part / tot)); ctx.fillStyle = r.sh.lightest; ctx.fillRect(xp, y, xb - xp, 8); }
            });
          }
          y += SHARE_STEP;
        }
      }
      // the crown only on the last step's own frame (not while units glide)
      const crowned = !!(info.final && !glide);
      const maxOf = {};
      for (const k of bars) maxOf[k] = Math.max(0, ...rows.map((r) => METRICS[k].get(r.st) || 0));
      let y = ROWS_Y;
      rows.forEach(({ st, sh, name: rowName, members, active, h, won }) => {
        if (active) { ctx.fillStyle = sh.normal; ctx.fillRect(4, y - 3, 3, h - 6); }
        ctx.fillStyle = st.out ? C.bar : sh.normal; ctx.fillRect(x0, y, 10, 10);
        ctx.font = '700 13px ' + FONT;
        ctx.fillStyle = st.out ? C.muted : C.text;
        const name = fit(rowName, x1 - x0 - 16 - (crowned && won ? 20 : 0));
        ctx.fillText(name, x0 + 16, y + 10);
        if (st.out) { const nw = ctx.measureText(name).width; ctx.fillRect(x0 + 16, y + 5, nw, 1); }
        if (crowned && won) drawCrown(x0 + 16 + ctx.measureText(name).width + 5, y + 4, 15);
        let yy = y;
        if (members) { // one member per line; whose turn it is in bold
          for (const p of members) {
            const out = stats[p].out;
            ctx.font = (info.player === p ? '700' : '500') + ' 11px ' + FONT;
            ctx.fillStyle = out ? C.muted : sh.lighter;
            const nm = fit(model.players[p].name, x1 - x0 - 16);
            ctx.fillText(nm, x0 + 16, yy + 25);
            if (out) { const nw = ctx.measureText(nm).width; ctx.fillRect(x0 + 16, yy + 21, nw, 1); }
            yy += MEMBER_H;
          }
        }
        ctx.font = '500 11px ' + FONT;
        ctx.fillStyle = C.muted;
        ctx.fillText(`${st.bases} base${st.bases === 1 ? '' : 's'} · ${st.units} unit${st.units === 1 ? '' : 's'}`, x0 + 16, yy + 25);
        if (!shareMode) {
          // a bar per metric: icon, bar (longest = the leader), value
          bars.forEach((k, n) => {
            const m = METRICS[k], v = Math.max(0, m.get(st) || 0), by = yy + 32 + n * BAR_STEP;
            icon10(k, x0 + 16, by + 2.5);
            const num = Math.round(v).toLocaleString('en-US');
            ctx.font = '500 11px ' + FONT; ctx.textAlign = 'right'; ctx.fillStyle = C.text;
            ctx.fillText(num, x1, by + 6);
            ctx.textAlign = 'left';
            const bx = x0 + 30, bwid = Math.max(10, x1 - bx - ctx.measureText(num).width - 6);
            ctx.fillStyle = C.bar; ctx.fillRect(bx, by, bwid, 5);
            const len = maxOf[k] > 0 ? Math.round(bwid * v / maxOf[k]) : 0;
            ctx.fillStyle = sh.normal; ctx.fillRect(bx, by, len, 5);
            const part = m.part ? Math.min(v, Math.max(0, m.part(st) || 0)) : 0;
            if (part > 0 && maxOf[k] > 0) { const pl = Math.round(bwid * part / maxOf[k]); ctx.fillStyle = sh.lightest; ctx.fillRect(bx + len - pl, by, pl, 5); }
          });
        }
        y += h;
      });
      if (panelBlocks.length) drawLegend(x0, x1, y + 2);
      ctx.restore();
      return ctx;
    }

    // legend cards in the map's empty corners: drawn once, on the terrain layer
    for (const pl of onMap) {
      bx.save();
      bx.translate(Math.round(pl.x), Math.round(pl.y)); bx.scale(ui, ui);
      bx.textBaseline = 'alphabetic';
      pl.b.draw(bx, 0, 0);
      bx.restore();
    }

    // Every colour the frames are meant to contain; anti-aliased edges map to
    // the nearest of them. Grey ramp for text on the panel. (With sprites the
    // palette is built from sample frames instead, see makeGif.)
    const palette = [];
    const add = (h) => { if (palette.indexOf(h) === -1) palette.push(h); };
    Object.values(C).forEach(add);
    add(mono ? '#171717' : '#14181d'); add('#ffffff');
    shades.forEach((sh) => { add(sh.normal); add(sh.lighter); add(sh.darker); add(sh.lightest); add(sh.darkest); });
    tileCols.forEach(add);
    tileCols.forEach((col, i) => { if (marks[i] && marks[i] !== 'road') add(markCol(col, marks[i])); });
    if (marks.some((m) => m === 'road')) { add(ROAD.outer); add(ROAD.inner); }
    if (winners.size || showEvents) { add(CROWN.fill); add(CROWN.edge); }
    if (showEvents) {
      add(FIGHT);
      // tiles tinted by a fight (the alpha blends), common tile colours first
      const seen = new Set();
      for (const col of tileCols) { if (seen.has(col) || seen.size >= 10) continue; seen.add(col); for (const f of FX_ALPHA) add(mixHex(col, FIGHT, f)); }
    }
    if (ovKeys.length) {
      HEX_DMG.forEach(add); add(BURST.fill); add(BURST.edge);
      // tinted tiles (alpha blends) for the commonest tile colours
      if (ovOn('front') || ovOn('strength')) {
        const cnt = new Map();
        for (const col of tileCols) cnt.set(col, (cnt.get(col) || 0) + 1);
        const common = [...cnt.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map((x) => x[0]);
        for (const col of common) {
          const i = tileCols.indexOf(col);
          if (ovOn('front')) { add(tint(i, CONTESTED, 0.7)); for (const sh of shades) add(tint(i, sh.normal, AREA_F)); }
          if (ovOn('strength') && !strHC) for (const sh of shades) for (const sc of [sh.lighter, sh.normal, sh.darkest]) add(tint(i, sc, STR_F));
        }
      }
      if (ovOn('strength') && strHC) {
        add(HC_DIM); add(HC_LIGHT); add(HC_DARK);
        for (const col of new Set(tileCols)) {
          const d = mixHex(col, HC_DIM, HC_F);
          add(d);
          if (ovOn('front')) for (const sh of shades) add(mixHex(d, sh.normal, HC_FRONT));
        }
      }
    }
    const a = hexToRgb(C.panel), b = hexToRgb('#ffffff');
    for (let k = 1; k < 24 && palette.length < 250; k++) {
      const t = k / 24;
      add(rgbToHex(...a.map((v, i) => Math.round(v + (b[i] - v) * t))));
    }
    // blends between the map background and unit/base colours (dot edges)
    const bg = hexToRgb(C.bg);
    for (const sh of shades) {
      if (palette.length >= 254) break;
      const u = hexToRgb(sh.lighter);
      add(rgbToHex(...u.map((v, i) => Math.round((v + bg[i]) / 2))));
    }
    // Pixel box of a tile (with a margin for strokes and sprites).
    const tileBox = (i) => {
      const g = geo[i], hw = Math.max(32 * s, maxR) + 2, hh = Math.max(34 * s, maxR) + 2;
      return { x0: Math.max(0, Math.floor(g.cx - hw)), y0: Math.max(0, Math.floor(g.cy - hh)),
        x1: Math.min(width - 1, Math.ceil(g.cx + hw)), y1: Math.min(height - 1, Math.ceil(g.cy + hh)) };
    };
    const panelBox = { x0: mapW, y0: 0, x1: width - 1, y1: height - 1 };
    // areas redrawn on every step: the panel, and the match bar
    const fixedBoxes = matchBar ? [panelBox, { x0: barX0, y0: barY0, x1: Math.min(width - 1, barX0 + barW), y1: height - 1 }] : [panelBox];
    // tiles an event effect covers, in two views (what can differ between them)
    const fxBoxes = (a, b) => {
      if (!showEvents) return [];
      const set = new Set();
      for (const v of [a, b]) if (v) for (const f of v.fx) for (const i of f.tiles) set.add(i);
      // (outlines reach a little past the tile)
      return [...set].map((i) => { const b = tileBox(i); return { x0: Math.max(0, b.x0 - 3), y0: Math.max(0, b.y0 - 3), x1: Math.min(width - 1, b.x1 + 3), y1: Math.min(height - 1, b.y1 + 3) }; });
    };
    // what can differ between two overlay states: the actions' areas (when the
    // actions differ) and the tiles whose tint differs
    const grow = (b, m) => ({ x0: Math.max(0, Math.floor(b.x0 - m)), y0: Math.max(0, Math.floor(b.y0 - m)), x1: Math.min(width - 1, Math.ceil(b.x1 + m)), y1: Math.min(height - 1, Math.ceil(b.y1 + m)) });
    const span = (i, j, m) => { const a = tileBox(i), b = tileBox(j); return grow({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }, m); };
    const actBoxes = (A, out) => {
      if (!A) return;
      const m = Math.max(4, 32 * s * 0.9);
      if (ovOn('moves')) for (const [i, j] of A.moves) out.push(span(i, j, 4));
      if (ovOn('attackLines')) for (const [i, j] of A.attacks) out.push(span(i, j, m));
      if (ovOn('builds')) for (const [i] of A.builds) out.push(grow(tileBox(i), 32 * s * 1.5 + 4));
      if (ovOn('attackHexes')) for (const i of A.dmgAt.keys()) out.push(tileBox(i));
    };
    const ovBoxes = (a, b) => {
      const out = [];
      if (!ovKeys.length) return out;
      const aa = a && a.acts, ba = b && b.acts;
      if (aa !== ba) { actBoxes(aa, out); actBoxes(ba, out); }
      const ar = a && a.area, br = b && b.area;
      if (ar !== br) {
        for (const key of ['front', strKey]) {
          const x = ar && ar[key], y = br && br[key];
          if (!x && !y) continue;
          const N = (x || y).length;
          for (let i = 0; i < N; i++) if ((x ? x[i] : 0) !== (y ? y[i] : 0)) out.push(tileBox(i));
        }
      }
      return out;
    };
    return { width, height, draw, drawMovers, moverBox, tileBox, panelBox, fixedBoxes, fxBoxes, ovBoxes, setTimeline, sprites,
      palette: reducePalette(palette, 255), basePalette: palette, canvas: cv, ctx };
  }

  // Median cut: `n` colours that represent a histogram (Map rgb -> count).
  function medianCut(hist, n) {
    // 5 bits per channel first: keeps it fast with smoothed sprites
    const bins = new Map();
    for (const [rgb, cnt] of hist) {
      const k = ((rgb >> 19) & 31) << 10 | ((rgb >> 11) & 31) << 5 | ((rgb >> 3) & 31);
      const b = bins.get(k) || [0, 0, 0, 0];
      b[0] += ((rgb >> 16) & 255) * cnt; b[1] += ((rgb >> 8) & 255) * cnt; b[2] += (rgb & 255) * cnt; b[3] += cnt;
      bins.set(k, b);
    }
    const cols = [...bins.values()].map((b) => [b[0] / b[3], b[1] / b[3], b[2] / b[3], b[3]]);
    let boxes = [cols];
    const stat = (box) => {
      const lo = [255, 255, 255], hi = [0, 0, 0];
      let total = 0;
      for (const c of box) { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c[i]); hi[i] = Math.max(hi[i], c[i]); } total += c[3]; }
      const range = hi.map((h, i) => h - lo[i]);
      const ch = range.indexOf(Math.max(...range));
      return { score: range[ch] * Math.sqrt(total), ch };
    };
    while (boxes.length < n) {
      let bi = -1, best = 0, bch = 0;
      boxes.forEach((b, i) => { if (b.length < 2) return; const st = stat(b); if (st.score > best) { best = st.score; bi = i; bch = st.ch; } });
      if (bi < 0) break;
      const box = boxes[bi].sort((a, b) => a[bch] - b[bch]);
      const half = box.reduce((t, c) => t + c[3], 0) / 2;
      let acc = 0, cut = 1;
      for (let i = 0; i < box.length - 1; i++) { acc += box[i][3]; if (acc >= half) { cut = i + 1; break; } }
      boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
    }
    return boxes.map((b) => {
      let r = 0, g = 0, bl = 0, t = 0;
      for (const c of b) { r += c[0] * c[3]; g += c[1] * c[3]; bl += c[2] * c[3]; t += c[3]; }
      return [Math.round(r / t), Math.round(g / t), Math.round(bl / t)];
    });
  }

  // Merge the closest colours until the list fits.
  function reducePalette(list, max) {
    const cols = list.map(hexToRgb);
    while (cols.length > max) {
      let bi = 0, bj = 1, bd = Infinity;
      for (let i = 0; i < cols.length; i++) {
        for (let j = i + 1; j < cols.length; j++) {
          const d = (cols[i][0] - cols[j][0]) ** 2 + (cols[i][1] - cols[j][1]) ** 2 + (cols[i][2] - cols[j][2]) ** 2;
          if (d < bd) { bd = d; bi = i; bj = j; }
        }
      }
      cols[bi] = cols[bi].map((v, k) => Math.round((v + cols[bj][k]) / 2));
      cols.splice(bj, 1);
    }
    return cols;
  }

  // ===========================================================================
  // GIF ENCODER (GIF89a, global 256-colour palette, LZW, looping)
  // ===========================================================================
  function makeQuantizer(palette) {
    const lut = new Uint8Array(1 << 24); // rgb -> palette index + 1 (0 = not yet known)
    const n = palette.length;
    const pr = new Int32Array(n), pg = new Int32Array(n), pb = new Int32Array(n);
    palette.forEach(([r, g, b], i) => { pr[i] = r; pg[i] = g; pb[i] = b; });
    const nearest = (r, g, b) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const dr = r - pr[i], dg = g - pg[i], db = b - pb[i];
        const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (d < bd) { bd = d; best = i; if (!d) break; }
      }
      return best;
    };
    const quant = function (rgba, out) {
      for (let p = 0, q = 0; q < out.length; p += 4, q++) {
        const key = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
        let v = lut[key];
        if (!v) {
          let best = 0, bd = Infinity;
          const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
          for (let i = 0; i < n; i++) {
            const dr = r - pr[i], dg = g - pg[i], db = b - pb[i];
            const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
            if (d < bd) { bd = d; best = i; if (!d) break; }
          }
          v = lut[key] = best + 1;
        }
        out[q] = v - 1;
      }
    };
    // a pixel read as one 32-bit value (little-endian RGBA: r is the low byte)
    quant.packed = (v) => {
      const key = ((v & 255) << 16) | (v & 0xff00) | ((v >>> 16) & 255);
      let x = lut[key];
      if (!x) x = lut[key] = nearest(v & 255, (v >>> 8) & 255, (v >>> 16) & 255) + 1;
      return x - 1;
    };
    return quant;
  }

  class ByteOut {
    constructor() { this.buf = new Uint8Array(1 << 16); this.len = 0; }
    grow(n) {
      if (this.len + n <= this.buf.length) return;
      let size = this.buf.length * 2;
      while (size < this.len + n) size *= 2;
      const b = new Uint8Array(size); b.set(this.buf.subarray(0, this.len)); this.buf = b;
    }
    byte(v) { this.grow(1); this.buf[this.len++] = v & 255; }
    word(v) { this.byte(v); this.byte(v >> 8); }
    bytes(a) { this.grow(a.length); this.buf.set(a, this.len); this.len += a.length; }
    str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
    result() { return this.buf.slice(0, this.len); }
  }

  const lzwTable = new Int32Array(4096 * 256);
  let lzwStamp = new Int32Array(4096 * 256), lzwGen = 0;
  // LZW-compress palette indices into GIF data sub-blocks.
  function lzw(out, idx, minCode) {
    const clear = 1 << minCode, eoi = clear + 1;
    let size = minCode + 1, next = eoi + 1;
    let cur = 0, bits = 0;
    const block = new Uint8Array(255);
    let bl = 0;
    const flushByte = (b) => { block[bl++] = b; if (bl === 255) { out.byte(255); out.bytes(block); bl = 0; } };
    const emit = (code) => {
      cur |= code << bits; bits += size;
      while (bits >= 8) { flushByte(cur & 255); cur >>>= 8; bits -= 8; }
    };
    const reset = () => { lzwGen++; if (lzwGen > 2e9) { lzwStamp.fill(0); lzwGen = 1; } };
    out.byte(minCode);
    reset();
    emit(clear);
    let prefix = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i], key = prefix * 256 + k;
      if (lzwStamp[key] === lzwGen) { prefix = lzwTable[key]; continue; }
      emit(prefix);
      if (next === 4096) {
        emit(clear);
        size = minCode + 1; next = eoi + 1; reset();
      } else {
        if (next >= (1 << size)) size++;
        lzwStamp[key] = lzwGen; lzwTable[key] = next++;
      }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
    if (bits > 0) flushByte(cur & 255);
    if (bl) { out.byte(bl); out.bytes(block.subarray(0, bl)); }
    out.byte(0);
  }

  // A GIF that plays once: the same bytes without the NETSCAPE2.0 loop block.
  const LOOP_AT = 6 + 7 + 768, LOOP_LEN = 19;
  async function gifOnce(blob) {
    const b = new Uint8Array(await blob.arrayBuffer());
    const tag = String.fromCharCode.apply(null, b.subarray(LOOP_AT + 3, LOOP_AT + 14));
    if (tag !== 'NETSCAPE2.0') return blob;
    return new Blob([b.subarray(0, LOOP_AT), b.subarray(LOOP_AT + LOOP_LEN)], { type: 'image/gif' });
  }
  function gifStart(width, height, palette) {
    const out = new ByteOut();
    out.str('GIF89a');
    out.word(width); out.word(height);
    out.byte(0xF7); out.byte(0); out.byte(0); // global table, 256 entries
    for (let i = 0; i < 256; i++) { const c = palette[i] || [0, 0, 0]; out.byte(c[0]); out.byte(c[1]); out.byte(c[2]); }
    out.bytes([0x21, 0xFF, 0x0B]); out.str('NETSCAPE2.0'); out.bytes([3, 1, 0, 0, 0]); // loop forever
    return out;
  }
  const TRANSPARENT = 255; // palettes have at most 255 colours, so 255 is free
  // Only the rectangle that changed since the previous frame is stored.
  // `area` (optional) limits the search for changes to a rectangle known to
  // contain all of them.
  function gifFrame(out, width, height, idx, prev, delayCs, area) {
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    if (prev) {
      const ax0 = area ? area.x0 : 0, ay0 = area ? area.y0 : 0, ax1 = area ? area.x1 : width - 1, ay1 = area ? area.y1 : height - 1;
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = ay0; y <= ay1; y++) {
        const row = y * width;
        for (let x = ax0; x <= ax1; x++) {
          if (idx[row + x] !== prev[row + x]) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; y1 = y;
          }
        }
      }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
    }
    gifRect(out, width, idx, prev, delayCs, x0, y0, x1, y1);
  }
  // Writes the rectangle x0..x1, y0..y1 of a frame (indices `idx`); pixels
  // equal to `prev` become transparent.
  function gifRect(out, width, idx, prev, delayCs, x0, y0, x1, y1) {
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1;
    const sub = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) {
      const src = (y0 + y) * width + x0;
      if (!prev) { sub.set(idx.subarray(src, src + fw), y * fw); continue; }
      // pixels that didn't change become transparent (index 255): long runs
      // of one index compress to almost nothing
      for (let x = 0; x < fw; x++) sub[y * fw + x] = idx[src + x] === prev[src + x] ? TRANSPARENT : idx[src + x];
    }
    // keep the previous frame underneath; index 255 transparent in delta frames
    out.bytes([0x21, 0xF9, 4, prev ? 0x05 : 0x04]); out.word(delayCs); out.byte(prev ? TRANSPARENT : 0); out.byte(0);
    out.byte(0x2C); out.word(x0); out.word(y0); out.word(fw); out.word(fh); out.byte(0);
    lzw(out, sub, 8);
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));
  // Cancelling: opts.signal is anything with `aborted` (e.g. an AbortSignal).
  const CANCELLED = 'cancelled';
  const checkCancel = (signal) => { if (signal && signal.aborted) { const e = new Error('Cancelled'); e.code = CANCELLED; throw e; } };

  // The steps of the time-lapse: the start, then one per round or one per
  // player turn (turns without actions are skipped). Each step keeps the board
  // before it (pre) and the paths of the units that moved, for gliding.
  function collectSteps(model, by) {
    const snap = (B) => ({ owner: B.owner.slice(), uid: B.uid.slice(), up: B.up.slice(), uh: B.uh.slice(), sid: B.sid.slice(), ut: B.ut.slice() });
    const steps = [];
    const quits = quitPoints(model);
    let pre = null, preStats = null;
    const push = (info, B) => {
      const pos = info.round === 0 ? null : { i: info.round - 1, p: info.player };
      const stats = statsOf(model, B, steps.length, pos, quits);
      steps.push({ info, state: snap(B), stats, pre, preStats, paths: B.track, hits: B.hits, caps: B.caps, acts: B.acts });
      pre = steps[steps.length - 1].state; preStats = stats;
      B.track = new Map(); B.hits = new Map(); B.caps = [];
      B.acts = { moves: [], attacks: [], builds: [], dmgAt: new Map() };
    };
    simulate(model,
      (info, B) => { if (info.round === 0 || by === 'round') push(info, B); },
      by === 'turn' ? (info, B, actions) => { if (actions.length) push(info, B); } : null);
    // the last step of a finished game shows the winner (crown)
    if (steps.length > 1 && model.finished) {
      const last = steps[steps.length - 1];
      last.info = Object.assign({}, last.info, { final: true });
      // at the end every defeated player is out, also one who left after their last turn
      last.stats = last.stats.map((x, j) => (model.players[j].defeated ? Object.assign({}, x, { out: true }) : x));
    }
    return steps;
  }

  // ---------------------------------------------------------------------------
  // EVENTS: the moments worth pointing out, found in the replayed steps
  //   fight    the biggest areas of hit tiles in the match (tiles up to 2
  //            apart grouped, attackers included), the two players involved
  //   loss     a player's army a quarter smaller than one round before
  //   capture  a player takes 3+ bases (or 3% of all) within two rounds
  //   out      a player is crossed out (gave up / eliminated)
  //   won      the winner(s), at the end
  // Each step gets `view`: { k, fx: [{ type, tiles, p, age }], events: [...] }
  // with the events of this and the two steps before (age 0..2).
  // ---------------------------------------------------------------------------
  const FX_STEPS = 3;
  // neighbours W, E, NW, NE, SW, SE of each tile (undefined off the map); odd rows sit half a tile right
  function neighboursOf(model) {
    if (model._nb) return model._nb;
    const at = new Map(model.coords.map((c, i) => [c.x + ',' + c.y, i]));
    model._nb = model.coords.map((c) => {
      const o = c.y % 2 ? 0 : -1;
      return [[c.x - 1, c.y], [c.x + 1, c.y], [c.x + o, c.y - 1], [c.x + o + 1, c.y - 1], [c.x + o, c.y + 1], [c.x + o + 1, c.y + 1]].map(([x, y]) => at.get(x + ',' + y));
    });
    return model._nb;
  }
  const EVENT_RANK = { won: 0, out: 1, fight: 2, capture: 3, loss: 4 };
  function eventsOf(model, steps) {
    const P = model.players.length, K = steps.length, events = [];
    const costs = [...model.units.values()].map((u) => u.coin).filter((c) => c > 0).sort((a, b) => a - b);
    const ref = costs.length ? costs[Math.floor(costs.length / 2)] : 1;
    // fights: hit tiles grouped into areas (tiles up to 2 apart belong
    // together); the biggest areas of the match (about one per 8 rounds), at
    // least 2 rounds apart
    const nb = neighboursOf(model);
    const areas = [];
    for (let k = 1; k < K; k++) {
      const hits = steps[k].hits;
      if (!hits || !hits.size) continue;
      const seen = new Set();
      for (const t0 of hits.keys()) {
        if (seen.has(t0)) continue;
        const area = [], q = [t0];
        seen.add(t0);
        while (q.length) {
          const t = q.pop();
          area.push(t);
          for (const a of nb[t]) {
            if (a == null) continue;
            for (const b of [a].concat(nb[a])) if (b != null && hits.has(b) && !seen.has(b)) { seen.add(b); q.push(b); }
          }
        }
        let v = 0;
        const dealt = new Array(P).fill(0), lost = new Array(P).fill(0);
        for (const t of area) { const h = hits.get(t); v += h.v; h.dealt.forEach((x, j) => { dealt[j] += x; }); h.lost.forEach((x, j) => { lost[j] += x; }); }
        if (v >= 4 * ref) areas.push({ k, v, area, dealt, lost });
      }
    }
    if (areas.length) {
      const vs = areas.map((a) => a.v).sort((a, b) => a - b);
      const typical = vs[Math.floor(vs.length / 2)];
      const picked = [];
      for (const a of areas.slice().sort((x, y) => y.v - x.v)) {
        if (picked.length >= Math.max(3, Math.round(model.turn.length / 8))) break;
        if (a.v < 1.5 * typical || picked.some((p) => Math.abs(steps[p.k].info.round - steps[a.k].info.round) < 2)) continue;
        picked.push(a);
        const who = a.dealt.map((v, j) => [v + a.lost[j], j]).filter((x) => x[0] > 0).sort((x, y) => y[0] - x[0]).slice(0, 2).map((x) => x[1]);
        events.push({ k: a.k, type: 'fight', players: who, tiles: a.area, value: Math.round(a.v) });
      }
    }
    // heavy losses: a player's army a quarter smaller than one round before
    // (after their own builds), by enemy damage; once per 3 rounds at most
    const prevOf = (k) => {
      const r = steps[k].info.round, p = steps[k].info.player;
      for (let j = k - 1; j >= 0; j--) {
        const ij = steps[j].info;
        if (ij.round < r - 1 || (ij.round === r - 1 && (p == null || ij.player == null || ij.player <= p))) return j;
      }
      return -1;
    };
    const lossUntil = new Array(P).fill(-1);
    for (let k = 1; k < K; k++) {
      const j0 = prevOf(k);
      if (j0 < 0) continue;
      for (let j = 0; j < P; j++) {
        const a = steps[j0].stats[j], b = steps[k].stats[j];
        if (steps[k].info.round <= lossUntil[j] || b.out || a.strength < 4 * ref) continue;
        const drop = (a.strength - b.strength) / a.strength;
        if (drop >= 0.25 && b.lost - a.lost >= 2 * ref) {
          events.push({ k, type: 'loss', players: [j], share: drop, value: a.strength - b.strength });
          lossUntil[j] = steps[k].info.round + 2;
        }
      }
    }
    // capture streaks: bases taken within the current and the previous round
    const bases = model.coords.filter((c) => c.isPlayer).length;
    const need = Math.max(3, Math.ceil(bases * 0.03));
    const win = model.players.map(() => []), cool = new Array(P).fill(-1);
    for (let k = 1; k < K; k++) {
      const r = steps[k].info.round;
      for (const [t, p] of steps[k].caps || []) if (p >= 0 && p < P) win[p].push([r, t]);
      for (let j = 0; j < P; j++) {
        win[j] = win[j].filter((x) => x[0] >= r - 1);
        const fresh = win[j].filter((x) => x[0] > cool[j]);
        if (fresh.length >= need && r > cool[j] + 1) {
          events.push({ k, type: 'capture', players: [j], tiles: fresh.map((x) => x[1]), value: fresh.length });
          cool[j] = r; win[j] = [];
        }
      }
    }
    // crossed out
    for (let k = 1; k < K; k++) {
      steps[k].stats.forEach((x, j) => {
        if (!x.out || steps[k - 1].stats[j].out) return;
        const name = model.players[j].name, left = !(x.bases === 0 && x.units === 0);
        events.push({ k, type: 'out', players: [j], gaveUp: left, time: left && model.dates ? model.dates.quit[name] || null : null });
      });
    }
    const w = winnersOf(model);
    if (w.length && K > 1) events.push({ k: K - 1, type: 'won', players: w, time: model.dates ? model.dates.end : null });
    events.sort((a, b) => a.k - b.k || EVENT_RANK[a.type] - EVENT_RANK[b.type]);
    steps.forEach((st, k) => {
      const live = events.filter((e) => e.k <= k && k - e.k < FX_STEPS);
      st.view = { k, events: live, fx: live.filter((e) => e.tiles && e.tiles.length).map((e) => ({ type: e.type, tiles: e.tiles, p: e.players[0], age: k - e.k })) };
    });
    return events;
  }

  // ---------------------------------------------------------------------------
  // OVERLAYS (like the Mini-map script's highlights), optional, several at once:
  //   moves        an arrow per move / retreat of the step shown
  //   attackLines  a line per attack in the attacker's colour, a burst on the target
  //   attackHexes  the tiles that took damage, pink -> crimson (target, hit back, splash)
  //   builds       a ring on each base that built, as big as the coins spent
  //   front        every tile tinted by the side whose units or bases are nearest
  //                (up to 8 tiles; ties = contested), border lines where sides meet
  //   strength     per tile the army value nearby (cost x health share, spread over
  //                4 tiles, sigma 1.8 tiles) of every side; the strongest side's colour,
  //                darker = stronger (scaled to the 98th percentile), a white ring
  //                where the runner-up has 75%+
  // "Last turn" = the step shown: one player's turn (frames per turn) or the
  // whole round (per round). Teammates count as one side (the lowest-numbered
  // member's index). The board overlays are worked out once per step here.
  // ---------------------------------------------------------------------------
  const OVERLAYS = {
    moves: { label: 'moves', title: 'An arrow for every move and retreat of the turn (or round) shown' },
    attackLines: { label: 'attack lines', title: 'A line for every attack, in the attacker\'s colour, with a burst on the target (bigger = more damage)' },
    attackHexes: { label: 'damage hexes', title: 'The tiles that took damage in the turn (or round) shown: pink = a little, crimson = a lot (attacks, hits back and splash)' },
    builds: { label: 'builds', title: 'A ring on every base that built a unit, as big as the coins spent' },
    front: { label: 'front lines', title: 'Every tile tinted by the side whose units or bases are nearest (up to 8 tiles); dark grey = contested; white lines where sides meet' },
    strength: { label: 'strength map', title: 'Where the armies are: per tile the army value nearby, in the strongest side\'s colour, darker = stronger; a white ring where it is close' },
  };
  const AREA_KEYS = ['front', 'strength'];
  const sideOf = (model) => {
    const t = teamsOf(model), side = model.players.map((_, p) => p);
    if (t) for (const team of t) for (const p of team.members) side[p] = Math.min(...team.members);
    return side;
  };
  // tiles within 4 steps of each tile with their spread weight (computed once per model)
  function spreadOf(model) {
    if (model._spread) return model._spread;
    const nb = neighboursOf(model), S2 = 2 * 1.8 * 1.8;
    const pos = model.coords.map((c) => [c.x + (c.y % 2) * 0.5, c.y * 52 / 64]); // in tile widths
    model._spread = model.coords.map((c, i) => {
      const seen = new Map([[i, 0]]);
      let ring = [i];
      for (let d = 1; d <= 4; d++) {
        const next = [];
        for (const t of ring) for (const n of nb[t]) if (n != null && !seen.has(n)) { seen.set(n, d); next.push(n); }
        ring = next;
      }
      const out = [];
      for (const t of seen.keys()) { const dx = pos[t][0] - pos[i][0], dy = pos[t][1] - pos[i][1]; out.push(t, Math.exp(-(dx * dx + dy * dy) / S2)); }
      return out;
    });
    return model._spread;
  }
  // area overlays of one board state: { front: Int16Array (side, -1 nobody, -2 contested),
  // str: Int16Array (side*4 + level 1..3, + 1000 when close; 0 = none) }
  function areaOf(model, st, keys, side) {
    const N = model.coords.length, out = {};
    if (keys.indexOf('front') !== -1) {
      const nb = neighboursOf(model), owner = new Int16Array(N).fill(-1), dist = new Int16Array(N).fill(-1);
      let ring = [];
      for (let i = 0; i < N; i++) {
        const p = st.up[i] != null && st.uid[i] != null ? st.up[i] : (st.owner[i] >= 0 ? st.owner[i] : null);
        if (p == null || side[p] == null) continue;
        const sd = side[p];
        if (dist[i] === 0 && owner[i] !== sd) { owner[i] = -2; continue; }
        if (dist[i] === -1) { dist[i] = 0; owner[i] = sd; ring.push(i); }
      }
      for (let d = 1; d <= 8 && ring.length; d++) {
        const next = [];
        for (const t of ring) {
          if (owner[t] < 0) continue; // contested tiles don't spread
          for (const n of nb[t]) {
            if (n == null) continue;
            if (dist[n] === -1) { dist[n] = d; owner[n] = owner[t]; next.push(n); }
            else if (dist[n] === d && owner[n] !== owner[t]) owner[n] = -2;
          }
        }
        ring = next;
      }
      out.front = owner;
    }
    if (keys.indexOf('strength') !== -1) {
      const spread = spreadOf(model), sides = [...new Set(side)], P = sides.length;
      const val = sides.map(() => new Float32Array(N));
      const at = new Map(sides.map((sd, k) => [sd, k]));
      for (let i = 0; i < N; i++) {
        if (st.uid[i] == null || st.up[i] == null || st.uid[i] === CAPTURE_UNIT) continue;
        const u = model.units.get(st.uid[i]), k = at.get(side[st.up[i]]);
        if (!u || !u.health || k == null) continue;
        const v = u.coin * Math.max(0, Math.min(1, st.uh[i] / u.health)), sp = spread[i], arr = val[k];
        for (let q = 0; q < sp.length; q += 2) arr[sp[q]] += v * sp[q + 1];
      }
      const best = new Float32Array(N), who = new Int16Array(N).fill(-1), close = new Uint8Array(N);
      const second = new Float32Array(N), who2 = new Int16Array(N).fill(-1);
      for (let t = 0; t < N; t++) {
        let b = 0, b2 = 0, w = -1, w2 = -1;
        for (let k = 0; k < P; k++) { const v = val[k][t]; if (v > b) { b2 = b; w2 = w; b = v; w = k; } else if (v > b2) { b2 = v; w2 = k; } }
        best[t] = b; who[t] = w; second[t] = b2; who2[t] = w2; close[t] = b > 0 && b2 >= 0.75 * b ? 1 : 0;
      }
      const sorted = Array.from(best).filter((v) => v > 0).sort((a, b) => a - b);
      const top = sorted.length ? sorted[Math.floor(sorted.length * 0.98)] || sorted[sorted.length - 1] : 1;
      const code = new Int16Array(N);
      for (let t = 0; t < N; t++) {
        if (who[t] < 0) continue;
        const f = best[t] / top;
        if (f < 0.04) continue;
        code[t] = sides[who[t]] * 4 + (f < 0.33 ? 1 : f < 0.66 ? 2 : 3) + (close[t] ? 1000 : 0);
      }
      out.str = code;
      // high contrast (like the Mini-map's): side * 4 + size step 1..4, + (runner-up side + 1) * 256
      // on a close call (runner-up at least 3/4 of the strongest, where it is strong enough to matter)
      const hc = new Int16Array(N);
      for (let t = 0; t < N; t++) {
        if (who[t] < 0) continue;
        const f = Math.min(1, best[t] / top);
        if (f < 0.08) continue;
        const near = best[t] >= top * 0.15 && who2[t] >= 0 && second[t] >= 0.75 * best[t];
        hc[t] = sides[who[t]] * 4 + Math.min(3, Math.floor(f * 4)) + 1 + (near ? (sides[who2[t]] + 1) * 256 : 0);
      }
      out.strHC = hc;
    }
    return out;
  }
  // per step: step.ov = { acts, area } (area from the step's board). The area
  // tints are worked out when a step is first shown (then kept), so turning an
  // overlay on in the viewer costs nothing up front.
  function overlaysOf(model, steps, keys) {
    keys = (keys || []).filter((k) => OVERLAYS[k]);
    const side = sideOf(model), wantArea = keys.some((k) => AREA_KEYS.indexOf(k) !== -1);
    for (const st of steps) {
      let area;
      st.ov = { acts: keys.length ? st.acts : null, get area() { if (area === undefined) area = wantArea ? areaOf(model, st.state, keys, side) : null; return area; } };
    }
    return keys;
  }

  // Overlays while a step's units glide: that step's actions (moves show where
  // they go), the board tints of the step before (the board hasn't changed yet)
  const glideOv = (steps, k) => {
    const o = steps[k].ov;
    if (!o) return null;
    return { acts: o.acts, area: k && steps[k - 1].ov ? steps[k - 1].ov.area : o.area };
  };

  // Frame timing for a transition mode at `fps` steps per second (GIF delays
  // are in 1/100 s).
  function planFor(mode, fps) {
    const stepCs = Math.max(2, Math.round(100 / fps));
    // In-between frames for steps where units move, as [t, delay] pairs; the
    // step's own frame (everything resolved) follows with `hold`.
    //   glide:      units move for 60% of the step, then rest
    //   continuous: the whole step is motion; the step's frame is the last
    //               one (t = 1), so there is no pause between steps
    // Up to 12 in-between frames, ~25 fps where there's time; at high speeds
    // down to 2/100 s per frame (the shortest delay GIFs play reliably), so
    // movement stays visible even at 16x.
    const MAX_TW = 12;
    const frameCount = (cs) => Math.min(MAX_TW, Math.max(Math.floor(cs / 4), Math.floor(cs / 2) >= 2 ? 2 : Math.floor(cs / 2)));
    const split = (cs, n) => Array.from({ length: n }, (_, g) => Math.floor(cs * (g + 1) / n) - Math.floor(cs * g / n));
    const plan = (() => {
      if (mode === 'glide') {
        const glideCs = Math.round(stepCs * 0.6), n = frameCount(glideCs);
        if (!n) return { tw: [], hold: stepCs };
        const d = split(glideCs, n);
        return { tw: d.map((cs, g) => [(g + 1) / (n + 1), cs]), hold: Math.max(2, stepCs - glideCs) };
      }
      if (mode === 'continuous') {
        const n = Math.max(1, frameCount(stepCs) + 1); // the last one is the step's own frame
        const d = split(stepCs, n);
        return { tw: d.slice(0, -1).map((cs, g) => [(g + 1) / n, cs]), hold: d[n - 1] };
      }
      return { tw: [], hold: stepCs };
    })();
    return { stepCs, plan };
  }

  // The renderer's options from the settings (or makeGif's opts)
  const roptsOf = (o) => ({ colorblind: o.colorblind || look.colorblind || 'off', sizeByValue: o.sizeBy !== 'same', look: o.look, symbols: o.symbols, colorBy: o.colorBy,
    bars: o.bars, barMode: o.barMode, legend: o.legend, matchBar: o.matchBar === true || o.matchBar === 'on',
    events: !(o.events === false || o.events === 'off'), overlays: (o.overlays || []).slice(), strStyle: o.strStyle });

  // Renders the steps and encodes the GIF. opts: { width, fps (steps per
  // second), by: 'turn' | 'round', transition: 'glide' | 'continuous' | 'instant',
  // sizeBy: 'value' | 'same', signal: cancel when signal.aborted }.
  // progress(text, fraction)
  async function makeGif(model, opts, progress) {
    const t0 = performance.now();
    checkCancel(opts.signal);
    const mode = opts.transition === 'instant' || opts.transition === 'continuous' ? opts.transition
      : (opts.transition === 'glide' || opts.glide !== false ? 'glide' : 'instant');
    const ropts = roptsOf(opts);
    const R = makeRenderer(model, opts.width, ropts);
    const steps = collectSteps(model, opts.by === 'round' ? 'round' : 'turn');
    const events = eventsOf(model, steps);
    overlaysOf(model, steps, ropts.overlays);
    R.setTimeline(steps, events);
    let palette = R.palette;
    if (R.sprites) {
      // Sprites bring many more colours: keep the planned colours (panel,
      // players, terrain) and fill the rest of the 255 with a median cut of
      // what a few sample frames actually show.
      const hist = new Map();
      const sb = makeBoard(model);
      const picks = new Set([0, steps.length - 1]);
      for (let k = 1; k < 7; k++) picks.add(Math.floor(steps.length * k / 7));
      for (const k of picks) {
        const st = steps[k].state;
        sb.owner = st.owner; sb.uid = st.uid; sb.up = st.up; sb.uh = st.uh; sb.sid = st.sid; sb.ut = st.ut;
        const d = R.draw(steps[k].info, sb, steps[k].stats, null, steps[k].view, steps[k].ov).getImageData(0, 0, R.width, R.height).data;
        for (let i = 0; i < d.length; i += 8) { const v = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; hist.set(v, (hist.get(v) || 0) + 1); }
        await tick(); checkCancel(opts.signal);
      }
      const planned = reducePalette(R.basePalette.slice(0, 120), 120);
      palette = planned.concat(medianCut(hist, 255 - planned.length));
    }
    await tick();
    checkCancel(opts.signal);
    let lastYield = performance.now();
    // give the page (and the Cancel button) a moment about every 60 ms;
    // in the background (opts.background: the preview plays meanwhile) every 15 ms
    const slice = opts.background ? 15 : 60;
    const breathe = async () => {
      if (performance.now() - lastYield < slice) return;
      await tick(); lastYield = performance.now(); checkCancel(opts.signal);
    };
    const quant = makeQuantizer(palette);
    const out = gifStart(R.width, R.height, palette);
    const { stepCs, plan } = planFor(mode, opts.fps);
    const W = R.width, H = R.height, N = W * H;
    const board = makeBoard(model);
    const under = document.createElement('canvas');
    under.width = W; under.height = H;
    const last32 = new Uint32Array(N); // the colours of the previous frame
    let prev = null, frames = 0;
    // Quantize the given areas of the canvas ({x0, y0, x1, y1}, together
    // containing every change) and write the next frame. Pixels whose colour
    // didn't change keep their palette index and aren't looked at again;
    // only the rectangle around the actual changes is stored.
    const encode = (areas, delay) => {
      const first = !prev;
      if (first) areas = [{ x0: 0, y0: 0, x1: W - 1, y1: H - 1 }];
      const idx = first ? new Uint8Array(N) : prev.slice();
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (const a of areas) {
        const aw = a.x1 - a.x0 + 1, ah = a.y1 - a.y0 + 1;
        if (aw <= 0 || ah <= 0) continue;
        const data = R.ctx.getImageData(a.x0, a.y0, aw, ah).data;
        const src = new Uint32Array(data.buffer, data.byteOffset, aw * ah);
        for (let y = 0; y < ah; y++) {
          let p = (a.y0 + y) * W + a.x0, q = y * aw;
          for (let x = 0; x < aw; x++, p++, q++) {
            const v = src[q];
            if (!first && v === last32[p]) continue;
            last32[p] = v;
            const k = quant.packed(v);
            if (!first && k === prev[p]) continue;
            idx[p] = k;
            const xx = a.x0 + x, yy = a.y0 + y;
            if (xx < x0) x0 = xx;
            if (xx > x1) x1 = xx;
            if (yy < y0) y0 = yy;
            if (yy > y1) y1 = yy;
          }
        }
      }
      if (first) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
      gifRect(out, W, idx, prev, delay, x0, y0, x1, y1);
      prev = idx;
      frames++;
    };
    const FULL = [{ x0: 0, y0: 0, x1: W - 1, y1: H - 1 }];
    // Areas that can differ between two boards: tiles whose base or unit
    // changed, plus the side panel. Many scattered tiles: one box around all.
    // (plus the tiles of event effects in either view, and the match bar)
    // (and what the overlays change)
    const changed = (a, b, extra, va, vb, oa, ob) => {
      if (!a || opts.fullFrames) return FULL;
      const boxes = R.fxBoxes(va, vb).concat(R.ovBoxes(oa, ob));
      for (let i = 0; i < N_TILES; i++) {
        if (a.owner[i] !== b.owner[i] || a.uid[i] !== b.uid[i] || a.up[i] !== b.up[i] || a.uh[i] !== b.uh[i]) boxes.push(R.tileBox(i));
      }
      if (extra) boxes.push(extra);
      if (boxes.length > 60) {
        const u = { x0: W, y0: H, x1: 0, y1: 0 };
        for (const r of boxes) { u.x0 = Math.min(u.x0, r.x0); u.y0 = Math.min(u.y0, r.y0); u.x1 = Math.max(u.x1, r.x1); u.y1 = Math.max(u.y1, r.y1); }
        return [u].concat(R.fixedBoxes);
      }
      return boxes.concat(R.fixedBoxes);
    };
    const N_TILES = model.coords.length;
    let shown = null; // board state of the last full frame
    let shownView = null; // its events
    let shownOv = null; // its overlays
    let moved = null; // area the gliding units were drawn in
    const load = (st) => { board.owner = st.owner; board.uid = st.uid; board.up = st.up; board.uh = st.uh; board.sid = st.sid; board.ut = st.ut; };
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      let hold = stepCs;
      if (plan.tw.length && s.pre && s.paths && s.paths.size) {
        // The board under the moving units doesn't change while they glide:
        // draw it once without them, then per frame only restore and redraw
        // the area they cover.
        const pv = k ? steps[k - 1].view : null;
        const og = glideOv(steps, k);
        load(s.pre);
        R.draw(s.info, board, s.preStats, { paths: s.paths, t: null }, pv, og);
        under.getContext('2d').drawImage(R.canvas, 0, 0);
        const box = R.moverBox(board, { paths: s.paths });
        for (let g = 1; g <= plan.tw.length; g++) {
          const [t, cs] = plan.tw[g - 1];
          const glide = { paths: s.paths, t };
          if (g === 1 || !box) {
            // the first in-between frame also updates the side panel
            R.ctx.drawImage(under, 0, 0);
            R.drawMovers(board, glide);
            encode(box && !opts.fullFrames ? changed(shown, s.pre, box, shownView, pv, shownOv, og) : FULL, cs);
          } else {
            const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
            R.ctx.drawImage(under, box.x0, box.y0, bw, bh, box.x0, box.y0, bw, bh);
            R.drawMovers(board, glide);
            encode(opts.fullFrames ? FULL : [box], cs);
          }
          await breathe();
        }
        hold = plan.hold;
        shown = s.pre;
        shownView = pv;
        shownOv = og;
        moved = box;
      }
      load(s.state);
      R.draw(s.info, board, s.stats, null, s.view, s.ov);
      encode(changed(shown, s.state, moved, shownView, s.view, shownOv, s.ov), k === steps.length - 1 ? hold + 200 : hold);
      shown = s.state;
      shownView = s.view;
      shownOv = s.ov;
      moved = null;
      if (progress) progress(`Step ${k + 1} / ${steps.length}`, (k + 1) / steps.length);
      await breathe();
    }
    checkCancel(opts.signal);
    out.byte(0x3B);
    const bytes = out.result();
    return { blob: new Blob([bytes], { type: 'image/gif' }), bytes: bytes.length, frames, steps: steps.length,
      width: R.width, height: R.height, ms: Math.round(performance.now() - t0),
      seconds: steps.length / opts.fps + 2, events, player: { R, steps, events, mode, fps: opts.fps, model, width: opts.width, ropts } };
  }

  // The frame timeline at `fps`: in-between frames (gliding/continuous) then
  // each step's own frame, with delays in 1/100 s. Shared by the player and the
  // video export, so both show exactly the GIF's frames and timing.
  function timelineFor(steps, mode, fps) {
    const { stepCs, plan } = planFor(mode, fps);
    const frames = [], stepFrame = [];
    steps.forEach((s, k) => {
      const tw = plan.tw.length && s.pre && s.paths && s.paths.size;
      if (tw) for (const [t, cs] of plan.tw) frames.push({ k, t, cs });
      stepFrame[k] = frames.length;
      frames.push({ k, t: null, cs: (tw ? plan.hold : stepCs) + (k === steps.length - 1 ? 200 : 0) });
    });
    return { frames, stepFrame };
  }
  // Draws one timeline frame on R's canvas. The board under gliding units is
  // drawn once per step and reused for its in-between frames.
  function makePainter(R, model, steps) {
    const board = makeBoard(model);
    const load = (st) => { board.owner = st.owner; board.uid = st.uid; board.up = st.up; board.uh = st.uh; board.sid = st.sid; board.ut = st.ut; };
    const under = document.createElement('canvas');
    under.width = R.width; under.height = R.height;
    let underK = -1;
    return (f) => {
      const s = steps[f.k];
      if (f.t == null) {
        load(s.state);
        R.draw(s.info, board, s.stats, null, s.view, s.ov);
      } else {
        load(s.pre);
        if (underK !== f.k) { R.draw(s.info, board, s.preStats, { paths: s.paths, t: null }, f.k ? steps[f.k - 1].view : null, glideOv(steps, f.k)); under.getContext('2d').drawImage(R.canvas, 0, 0); underK = f.k; }
        R.ctx.drawImage(under, 0, 0);
        R.drawMovers(board, { paths: s.paths, t: f.t });
      }
      return R.canvas;
    };
  }

  // ===========================================================================
  // PLAYER: the same frames as the GIF, drawn on demand, with controls
  // ===========================================================================
  // data = makeGif(...).player. opts.onSpeed(fps) runs when the speed is
  // changed in the player, opts.onLoop(on) when the loop switch is; opts.loop
  // is the switch's start value. Speeds are steps (turns or rounds) per second,
  // shown as 1x ... 16x. Returns { el, toggle, step, seek, stop, show, setSpeed, ... }.
  const SPEEDS = [1, 2, 4, 8, 16];
  // Font Awesome 5 icons when the page has them (the game does), else plain symbols
  // (checks that the icon CSS really applies, not just that it's linked)
  let faOk = null;
  const hasFA = () => {
    if (faOk !== null) return faOk;
    try {
      const t = document.createElement('span');
      t.className = 'fa fa-play'; t.style.position = 'absolute'; t.style.visibility = 'hidden';
      document.body.appendChild(t);
      const c = getComputedStyle(t, '::before').content;
      t.remove();
      faOk = !!c && c !== 'none' && c !== 'normal' && c !== '""';
    } catch (e) { faOk = false; }
    return faOk;
  };
  function makePlayer(data, opts) {
    opts = opts || {};
    // R, steps and mode can be swapped while it plays (update): the viewer
    // changes the look or the frames live
    let { R, steps, mode } = data;
    const model = data.model;
    let fps = data.fps, loop = opts.loop !== false;
    // the timeline: in-between frames (gliding/continuous) then each step's own frame
    let frames = [], stepFrame = [];
    const build = () => { ({ frames, stepFrame } = timelineFor(steps, mode, fps)); };
    build();
    let paint = makePainter(R, model, steps);
    const el = document.createElement('div');
    el.className = 'ta-player';
    const view = document.createElement('canvas');
    view.width = R.width; view.height = R.height;
    let vx = view.getContext('2d');
    const bar = document.createElement('div');
    bar.className = 'ta-ctrl';
    const fa = hasFA();
    const group = document.createElement('div');
    group.className = 'btn-group btn-group-sm';
    group.setAttribute('role', 'group');
    const ICON = { back: ['fa-step-backward', '◀'], play: ['fa-play', '▶'], pause: ['fa-pause', '⏸'], fwd: ['fa-step-forward', '▶'] };
    const setIcon = (b, k) => { b.dataset.icon = k; b.innerHTML = fa ? `<span class="fa fa-fw ${ICON[k][0]}"></span>` : ICON[k][1]; };
    const btn = (k, title, cls) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn ' + (cls || 'btn-secondary'); b.title = title; b.setAttribute('aria-label', title);
      setIcon(b, k); group.appendChild(b); return b;
    };
    const bBack = btn('back', 'Step back (←)'), bPlay = btn('play', 'Play / pause (Space)', 'btn-primary'), bFwd = btn('fwd', 'Step forward (→)');
    const slider = document.createElement('input');
    slider.type = 'range'; slider.min = '0'; slider.max = String(steps.length - 1); slider.step = '1'; slider.value = '0';
    slider.className = 'form-range ta-slider'; slider.title = 'Drag to any point'; slider.setAttribute('aria-label', 'Position');
    const label = document.createElement('span');
    label.className = 'ta-pos';
    // fixed width (the longest text), so the bar doesn't shift while playing
    label.style.minWidth = (`Round ${steps[steps.length - 1].info.rounds} of ${steps[steps.length - 1].info.rounds}`.length + 1) + 'ch';
    const speed = document.createElement('select');
    speed.className = 'form-select form-select-sm w-auto d-inline-block';
    speed.title = 'Speed: 1x = one turn (or round) per second. Also the speed of the GIF.';
    for (const v of SPEEDS) { const o = document.createElement('option'); o.value = String(v); o.textContent = v + 'x'; speed.appendChild(o); }
    speed.value = String(fps);
    // loop switch (Bootstrap form-switch, like the game's settings)
    const sw = document.createElement('div');
    sw.className = 'form-check form-switch ta-loop';
    const swIn = document.createElement('input');
    swIn.className = 'form-check-input'; swIn.type = 'checkbox'; swIn.setAttribute('role', 'switch');
    swIn.id = 'ta-tl-loop-' + Math.random().toString(36).slice(2); swIn.checked = loop;
    const swLab = document.createElement('label');
    swLab.className = 'form-check-label'; swLab.htmlFor = swIn.id; swLab.textContent = 'Loop';
    sw.title = 'Start again at the end (also for the downloaded GIF)';
    sw.append(swIn, swLab);
    bar.append(group, slider, speed, sw, label);
    el.append(view, bar);

    let fi = 0, timer = null;
    function render(i) {
      fi = Math.max(0, Math.min(frames.length - 1, i));
      const f = frames[fi], s = steps[f.k];
      vx.drawImage(paint(f), 0, 0);
      slider.value = String(f.k);
      const info = s.info;
      label.textContent = info.round === 0 ? 'Start' : `Round ${info.round} of ${info.rounds}`;
    }
    function stop() { if (timer) clearTimeout(timer); timer = null; setIcon(bPlay, 'play'); }
    function play() {
      if (fi >= frames.length - 1) render(0);
      setIcon(bPlay, 'pause');
      // each frame is due at a fixed time, so drawing time doesn't stretch the delays
      let due = performance.now();
      const next = () => {
        due += frames[fi].cs * 10;
        timer = setTimeout(() => {
          // behind schedule (page busy, e.g. a GIF being made): skip in-between
          // frames, never a step's own frame, so the pace holds
          let n = fi;
          const adv = () => { if (n >= frames.length - 1) { if (!loop) return false; n = 0; } else n++; return true; };
          if (!adv()) { stop(); return; }
          const now = performance.now();
          while (frames[n].t != null && due + frames[n].cs * 10 <= now) {
            due += frames[n].cs * 10;
            if (!adv()) break;
          }
          render(n);
          if (now - due > 1000) due = now; // far behind (tab hidden): don't rush
          next();
        }, Math.max(0, due - performance.now()));
      };
      next();
    }
    const toggle = () => (timer ? stop() : play());
    // step: whole steps (each step's resolved frame)
    const step = (d) => { stop(); render(stepFrame[Math.max(0, Math.min(steps.length - 1, frames[fi].k + d))]); };
    const seek = (k) => { stop(); render(stepFrame[Math.max(0, Math.min(steps.length - 1, k))]); };
    // new speed: re-time the timeline (the frames are drawn on demand, nothing to re-render)
    const setSpeed = (v) => {
      v = +v; if (SPEEDS.indexOf(v) === -1 || v === fps) return;
      const k = frames[fi].k, was = !!timer;
      stop(); fps = v; speed.value = String(v); build(); render(stepFrame[k]);
      if (was) play();
      if (opts.onSpeed) opts.onSpeed(v);
    };
    bPlay.onclick = toggle;
    bBack.onclick = () => step(frames[fi].t == null ? -1 : 0);
    bFwd.onclick = () => step(1);
    swIn.onchange = () => { loop = swIn.checked; if (opts.onLoop) opts.onLoop(loop); };
    const toggleLoop = () => { swIn.checked = !swIn.checked; swIn.onchange(); };
    slider.oninput = () => seek(+slider.value);
    speed.onchange = () => setSpeed(speed.value);
    render(0);
    // Swap in a new renderer, steps or transition (d: { R, steps, mode }) and
    // stay at the same point of the match: the same step, or with new steps
    // the step of the same round (per round <-> per turn: the round's last turn).
    const update = (d) => {
      const was = !!timer, old = steps[frames[fi].k].info;
      stop();
      let k = frames[fi].k;
      if (d.steps && d.steps !== steps) {
        steps = d.steps;
        let best = 0;
        for (let j = 0; j < steps.length; j++) {
          const inf = steps[j].info;
          if (inf.round < old.round || (inf.round === old.round && (old.player == null || inf.player == null || inf.player <= old.player))) best = j;
        }
        k = best;
        slider.max = String(steps.length - 1);
      }
      if (d.mode) mode = d.mode;
      if (d.R) {
        R = d.R;
        if (view.width !== R.width || view.height !== R.height) { view.width = R.width; view.height = R.height; vx = view.getContext('2d'); }
      }
      paint = makePainter(R, model, steps);
      build();
      render(stepFrame[Math.max(0, Math.min(steps.length - 1, k))]);
      if (was) play();
    };
    return { el, view, update, toggle, toggleLoop, step: (d) => (d < 0 ? bBack.onclick() : step(d)), seek, stop, setSpeed, show: (i) => { stop(); render(i); return view; },
      redraw: () => render(fi), setLoop: (on) => { if (!!on !== loop) toggleLoop(); },
      frames: () => frames.length, at: () => ({ frame: fi, step: frames[fi].k }), playing: () => !!timer, fps: () => fps, loop: () => loop };
  }

  // ===========================================================================
  // VIDEO (MP4, H.264): the player's frames encoded by the browser's own video
  // encoder (WebCodecs), packed into an MP4 file by the small writer below.
  // Same frames and timing as the player at the chosen speed; each frame keeps
  // its own duration (variable frame rate), a key frame about every 2 s.
  // ===========================================================================
  // H.264 profiles/levels to try, smallest first (2000 px needs level 5.x)
  const AVC_CODECS = ['avc1.640028', 'avc1.640032', 'avc1.640033', 'avc1.640034', 'avc1.4d0028', 'avc1.4d0033', 'avc1.42e028', 'avc1.42e033'];
  let BITS_PER_PIXEL = 3; // bitrate = width x height x this (per second), 1.5-16 Mbit/s
  const videoBitrate = (w, h) => Math.round(Math.max(1.5e6, Math.min(16e6, w * h * BITS_PER_PIXEL)));
  const videoCache = new Map();
  // a supported encoder config for this size, or null (no WebCodecs / no H.264)
  async function videoConfig(width, height, accel) {
    const key = width + 'x' + height + ':' + (accel || '') + ':' + BITS_PER_PIXEL;
    if (videoCache.has(key)) return videoCache.get(key);
    let found = null;
    if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
      for (const codec of AVC_CODECS) {
        const cfg = { codec, width, height, bitrate: videoBitrate(width, height), bitrateMode: 'variable', framerate: 25,
          latencyMode: 'quality', avc: { format: 'avc' } };
        if (accel) cfg.hardwareAcceleration = accel;
        try { const r = await VideoEncoder.isConfigSupported(cfg); if (r && r.supported) { found = cfg; break; } } catch (e) { /* next */ }
      }
    }
    videoCache.set(key, found);
    return found;
  }

  // Minimal MP4 (ISO BMFF) writer for one H.264 track, 'moov' before 'mdat'
  // (plays while downloading). samples: [{ data, key, dur (ms) }], avcC = the
  // encoder's decoder configuration record.
  function muxMp4(width, height, avcC, samples) {
    const parts = [];
    const u8 = (n) => [n & 255];
    const u16 = (n) => [(n >>> 8) & 255, n & 255];
    const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const str = (t) => Array.from(t, (c) => c.charCodeAt(0));
    const cat = (list) => { const n = list.reduce((t, a) => t + a.length, 0), out = new Uint8Array(n); let o = 0; for (const a of list) { out.set(a, o); o += a.length; } return out; };
    const box = (type, ...body) => { const b = cat(body.map((x) => (x instanceof Uint8Array ? x : Uint8Array.from(x)))); return cat([Uint8Array.from(u32(b.length + 8).concat(str(type))), b]); };
    const full = (type, ver, flags, ...body) => box(type, [ver].concat(u32(flags).slice(1)), ...body);
    const MATRIX = [].concat(u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000));
    const total = samples.reduce((t, x) => t + x.dur, 0);
    // durations, run-length coded
    const stts = [];
    for (const x of samples) { const l = stts[stts.length - 1]; if (l && l[1] === x.dur) l[0]++; else stts.push([1, x.dur]); }
    const keys = []; samples.forEach((x, i) => { if (x.key) keys.push(i + 1); });
    const build = (mdatAt) => {
      const stbl = box('stbl',
        full('stsd', 0, 0, u32(1), box('avc1', [0, 0, 0, 0, 0, 0], u16(1), new Array(16).fill(0), u16(width), u16(height),
          u32(0x480000), u32(0x480000), u32(0), u16(1), new Array(32).fill(0), u16(0x18), u16(0xffff), box('avcC', avcC))),
        full('stts', 0, 0, u32(stts.length), [].concat(...stts.map(([n, d]) => u32(n).concat(u32(d))))),
        full('stss', 0, 0, u32(keys.length), [].concat(...keys.map(u32))),
        full('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
        full('stsz', 0, 0, u32(0), u32(samples.length), [].concat(...samples.map((x) => u32(x.data.length)))),
        full('stco', 0, 0, u32(1), u32(mdatAt)));
      const minf = box('minf', full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
        box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl);
      const mdia = box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(1000), u32(total), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), str('vide'), u32(0), u32(0), u32(0), str('Time-lapse'), [0]), minf);
      const trak = box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(total), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
        mdia);
      const moov = box('moov',
        full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(total), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), MATRIX, new Array(24).fill(0), u32(2)),
        trak);
      return moov;
    };
    const ftyp = box('ftyp', str('isom'), u32(0x200), str('isomiso2avc1mp41'));
    let moov = build(0);
    moov = build(ftyp.length + moov.length + 8); // same size, now with the real offset
    const dataLen = samples.reduce((t, x) => t + x.data.length, 0);
    parts.push(ftyp, moov, Uint8Array.from(u32(dataLen + 8).concat(str('mdat'))));
    for (const x of samples) parts.push(x.data);
    return new Blob(parts, { type: 'video/mp4' });
  }

  // Encodes the timeline at opts.fps into an MP4. data = makeGif(...).player.
  // opts: { fps, signal, background }. progress(text, fraction)
  async function makeVideo(data, opts, progress, accel) {
    const t0 = performance.now();
    const { steps, mode, model } = data;
    const fps = opts.fps || data.fps;
    const R = makeRenderer(model, data.width, data.ropts);
    R.setTimeline(steps, data.events || []);
    const cfg = await videoConfig(R.width, R.height, accel);
    if (!cfg) { const e = new Error('This browser can\'t encode H.264 video'); e.code = 'unsupported'; throw e; }
    const { frames } = timelineFor(steps, mode, fps);
    const paint = makePainter(R, model, steps);
    const chunks = [];
    let avcC = null, failed = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (!avcC && meta && meta.decoderConfig && meta.decoderConfig.description) {
          const d = meta.decoderConfig.description;
          avcC = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset || 0, (d.byteOffset || 0) + d.byteLength) : d);
        }
        const b = new Uint8Array(chunk.byteLength);
        chunk.copyTo(b);
        chunks.push({ data: b, key: chunk.type === 'key', ts: chunk.timestamp });
      },
      error: (e) => { failed = e; },
    });
    enc.configure(cfg);
    const slice = opts.background ? 15 : 60;
    let lastYield = performance.now(), ms = 0, lastKey = -Infinity;
    const durOf = new Map(); // timestamp (µs) -> duration (ms)
    try {
      for (let i = 0; i < frames.length; i++) {
        if (failed) throw failed;
        const dur = frames[i].cs * 10;
        const vf = new VideoFrame(paint(frames[i]), { timestamp: ms * 1000, duration: dur * 1000 });
        const key = ms - lastKey >= 2000;
        if (key) lastKey = ms;
        durOf.set(ms * 1000, dur);
        enc.encode(vf, { keyFrame: key });
        vf.close();
        ms += dur;
        // don't run ahead of the encoder; let the page breathe
        while (enc.encodeQueueSize > 6 && !failed) await new Promise((r) => setTimeout(r, 2));
        if (performance.now() - lastYield >= slice) { await tick(); lastYield = performance.now(); checkCancel(opts.signal); }
        if (progress && (i % 10 === 9 || i === frames.length - 1)) progress(`Frame ${i + 1} / ${frames.length}`, (i + 1) / frames.length);
      }
      await enc.flush();
      if (failed) throw failed;
    } finally {
      try { enc.close(); } catch (e) { /* already closed */ }
    }
    checkCancel(opts.signal);
    // frames must come out in order (no B-frames); otherwise try the software encoder
    const inOrder = chunks.length === frames.length && chunks.every((c, i) => i === 0 || c.ts > chunks[i - 1].ts);
    if (!inOrder || !avcC) {
      if (accel !== 'prefer-software') return makeVideo(data, opts, progress, 'prefer-software');
      throw new Error('video encoder gave ' + chunks.length + ' of ' + frames.length + ' frames' + (avcC ? '' : ', no codec description'));
    }
    const blob = muxMp4(R.width, R.height, avcC, chunks.map((c) => ({ data: c.data, key: c.key, dur: durOf.get(c.ts) })));
    return { blob, bytes: blob.size, frames: frames.length, seconds: ms / 1000, width: R.width, height: R.height, fps,
      codec: cfg.codec, ms: Math.round(performance.now() - t0) };
  }

  // ===========================================================================
  // UI: a button next to the game's replay controls, and a small dialog
  // ===========================================================================
  const SKEY = 'ta-timelapse-settings';
  // Every setting and its default, in one place (the Settings window's reset uses it too).
  // width / format: the export's size and file type (the viewer fills the dialog).
  const DEFAULTS = { width: 800, fps: 4, by: 'turn', transition: 'glide', sizeBy: 'value', look: 'dots', symbols: 'ta', loop: true,
    colorBy: 'player', format: 'gif', matchBar: 'on', events: 'on', legend: 'map', barMode: 'rows', bars: ['strength'], overlays: [], strStyle: 'soft' };
  const settings = {};
  const copyDefaults = () => JSON.parse(JSON.stringify(DEFAULTS));
  function normalize() {
    if ([1, 2, 4, 8, 16].indexOf(settings.fps) === -1) settings.fps = 4;
    if (settings.by !== 'round') settings.by = 'turn';
    if (['instant', 'continuous'].indexOf(settings.transition) === -1) settings.transition = 'glide';
    if (settings.sizeBy !== 'same') settings.sizeBy = 'value';
    if (settings.look !== 'sprites') settings.look = 'dots';
    // Style "simple" = minimap + TinyAttack building symbols; "TA" = the game's
    // images. (Other building symbols, 'icons' / 'ta3d', only via the console.)
    settings.symbols = 'ta';
    if (settings.loop !== false) settings.loop = true;
    if (settings.colorBy !== 'team') settings.colorBy = 'player'; // used in team games only
    if (settings.format !== 'mp4') settings.format = 'gif';
    if ([600, 800, 1000, 2000].indexOf(settings.width) === -1) settings.width = 800;
    if (settings.matchBar !== 'off') settings.matchBar = 'on';
    if (settings.events !== 'off') settings.events = 'on';
    if (['full', 'compact', 'off'].indexOf(settings.legend) === -1) settings.legend = 'map';
    if (settings.barMode !== 'share') settings.barMode = 'rows';
    settings.bars = Array.isArray(settings.bars) ? settings.bars.filter((k, i, a) => METRICS[k] && a.indexOf(k) === i) : [];
    if (!settings.bars.length) settings.bars = ['strength'];
    settings.overlays = Array.isArray(settings.overlays) ? settings.overlays.filter((k, i, a) => OVERLAYS[k] && a.indexOf(k) === i) : [];
    if (settings.strStyle !== 'contrast') settings.strStyle = 'soft';
    delete settings.glide;
  }
  Object.assign(settings, copyDefaults());
  try { Object.assign(settings, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* ignore */ }
  normalize();
  // the bar and overlay lists as switches (for the Settings window): settings.showBar.income
  // etc. Not stored (not enumerable); the lists stay the saved form.
  const flags = (list, all) => Object.fromEntries(Object.keys(all).map((k) => [k, list.indexOf(k) !== -1]));
  Object.defineProperty(settings, 'showBar', { get: () => flags(settings.bars, METRICS), enumerable: false });
  Object.defineProperty(settings, 'showOverlay', { get: () => flags(settings.overlays, OVERLAYS), enumerable: false });
  const saveSettings = () => { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
  // tell an open Settings window (settings.user.js) that a value changed here
  const notifyHub = () => document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'timelapse' } }));
  // the open viewer applies a changed setting at once (null while it's closed)
  let viewerApply = null;
  // One place to change a setting (the dialog and the Settings window both use it).
  // key: a setting, or showBar.<metric> / showOverlay.<overlay>
  function setSetting(key, value) {
    let applied = key;
    if (key.startsWith('showBar.')) {
      const m = key.slice(8);
      if (!METRICS[m]) return;
      const on = settings.bars.filter((x) => x !== m);
      settings.bars = value ? on.concat([m]).sort((a, b) => Object.keys(METRICS).indexOf(a) - Object.keys(METRICS).indexOf(b)) : on;
      if (!settings.bars.length) settings.bars = [m]; // at least one bar
      applied = 'bars';
    } else if (key.startsWith('showOverlay.')) {
      const o = key.slice(12);
      if (!OVERLAYS[o]) return;
      const on = settings.overlays.filter((x) => x !== o);
      settings.overlays = value ? on.concat([o]).sort((a, b) => Object.keys(OVERLAYS).indexOf(a) - Object.keys(OVERLAYS).indexOf(b)) : on;
      applied = 'overlays';
    } else settings[key] = (key === 'width' || key === 'fps') ? +value : value;
    normalize();
    saveSettings();
    if (viewerApply) viewerApply(applied);
  }

  // Presets: a few built in, plus your own (saved per browser).
  // presets cover these (width = the export size)
  const FIELDS = ['look', 'width', 'by', 'fps', 'transition', 'sizeBy'];
  // select fields in the dialog (speed and loop live in the player, the lists are checkboxes)
  const ALL_FIELDS = ['look', 'colorBy', 'by', 'transition', 'sizeBy', 'matchBar', 'events', 'legend', 'barMode', 'strStyle', 'width', 'format'];
  const BUILTIN = [
    { name: 'Turns · 4x · gliding', look: 'dots', width: 800, by: 'turn', fps: 4, transition: 'glide', sizeBy: 'value' },
    { name: 'Rounds · 4x · gliding', look: 'dots', width: 800, by: 'round', fps: 4, transition: 'glide', sizeBy: 'value' },
    { name: 'Rounds · 4x · continuous', look: 'dots', width: 800, by: 'round', fps: 4, transition: 'continuous', sizeBy: 'value' },
    { name: 'TA style · rounds · 4x · 2000 px', look: 'sprites', width: 2000, by: 'round', fps: 4, transition: 'glide', sizeBy: 'value' },
    { name: 'Quick: rounds · 8x · instant', look: 'dots', width: 600, by: 'round', fps: 8, transition: 'instant', sizeBy: 'value' },
  ];
  const PKEY = 'ta-timelapse-presets';
  let userPresets = [];
  try { userPresets = JSON.parse(localStorage.getItem(PKEY) || '[]').filter((p) => p && p.name); } catch (e) { /* ignore */ }
  const savePresets = () => { try { localStorage.setItem(PKEY, JSON.stringify(userPresets)); } catch (e) { /* ignore */ } };
  const sameAs = (p) => FIELDS.every((f) => String(p[f] != null ? p[f] : DEFAULTS[f]) === String(settings[f]));

  let dialog = null, closeDialog = null;
  // the shared look on the viewer: its panels (theme) at once, the picture (colour-blind mode)
  // re-drawn at the same step
  function lookClasses(el) {
    el.classList.toggle('ta-dark', look.theme === 'dark');
    el.classList.toggle('ta-mono', look.colorblind === 'mono');
  }
  document.addEventListener('ta-settings:shared', (e) => {
    const was = look.colorblind;
    Object.assign(look, e.detail || {});
    if (dialog) lookClasses(dialog);
    if (viewerApply && look.colorblind !== was) viewerApply('look');
  });

  function addStyle() {
    if (document.getElementById('ta-tl-style')) return;
    const st = document.createElement('style');
    st.id = 'ta-tl-style';
    st.textContent = `
      #ta-tl-dialog { position: fixed; inset: 0; z-index: 10050; background: rgba(10,12,16,.55);
        display: flex; align-items: center; justify-content: center; font: 14px/1.45 "Open Sans", system-ui, sans-serif; }
      #ta-tl-dialog .ta-card { background: #fff; color: #222; border-radius: 10px; width: min(1280px, calc(100vw - 24px));
        max-height: calc(100vh - 24px); display: flex; flex-direction: column; box-shadow: 0 10px 40px rgba(0,0,0,.35); padding: 12px 14px; }
      #ta-tl-dialog .ta-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex: 0 0 auto; }
      #ta-tl-dialog .ta-head strong { font-size: 16px; font-family: "Istok Web", "Open Sans", system-ui, sans-serif; }
      #ta-tl-dialog .ta-info { color: #555; font-size: 13px; margin: 0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #ta-tl-dialog .ta-hb { border: 1px solid #ced4da; background: #f8f9fa; border-radius: 6px; padding: 2px 8px; font-size: 13px; cursor: pointer; color: #333; }
      #ta-tl-dialog .ta-hb:hover { background: #e9ecef; }
      #ta-tl-dialog .ta-hb.on { background: #dee2e6; box-shadow: inset 0 1px 3px rgba(0,0,0,.2); }
      #ta-tl-dialog .ta-x { border: 0; background: none; font-size: 22px; line-height: 1; cursor: pointer; color: #666; padding: 0 2px; }
      #ta-tl-dialog .ta-body { display: flex; gap: 14px; min-height: 0; flex: 1 1 auto; }
      #ta-tl-dialog .ta-stage { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; overflow-y: auto; }
      #ta-tl-dialog .ta-side { flex: 0 0 290px; overflow-y: auto; font-size: 13px; border-left: 1px solid #e9ecef; padding-left: 12px; }
      #ta-tl-dialog .ta-side h6 { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #6c757d; margin: 12px 0 6px; }
      #ta-tl-dialog .ta-side h6:first-child { margin-top: 2px; }
      #ta-tl-dialog .ta-f { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0; }
      #ta-tl-dialog .ta-f > span { color: #444; }
      #ta-tl-dialog .ta-f select { width: auto; max-width: 170px; }
      #ta-tl-dialog .ta-checks { display: flex; flex-wrap: wrap; gap: 2px 12px; }
      #ta-tl-dialog .ta-checks label { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; margin: 0; }
      #ta-tl-dialog .ta-checks input { margin: 0; }
      #ta-tl-dialog .ta-btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
      #ta-tl-dialog .ta-err { color: #b42318; font-weight: 600; }
      #ta-tl-dialog .ta-prog { height: 6px; background: #eceff3; border-radius: 3px; overflow: hidden; flex: 1; min-width: 80px; }
      #ta-tl-dialog .ta-prog > div { height: 100%; width: 0; background: #2a8de8; transition: width .1s; }
      #ta-tl-dialog .ta-meta { color: #666; font-size: 12px; margin-top: 4px; }
      #ta-tl-dialog .ta-status { color: #666; font-size: 12px; min-height: 18px; margin-top: 4px; }
      #ta-tl-dialog .ta-player canvas { width: 100%; height: auto; border-radius: .375rem .375rem 0 0; display: block; margin: 0 auto; }
      #ta-tl-dialog .ta-ctrl { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 8px 10px;
        background: #f8f9fa; border: 1px solid #dee2e6; border-top: 0; border-radius: 0 0 .375rem .375rem; }
      #ta-tl-dialog .ta-ctrl .btn { min-width: 34px; }
      #ta-tl-dialog .ta-slider { flex: 1; min-width: 160px; margin: 0; }
      #ta-tl-dialog .ta-pos { font-size: 13px; font-weight: 700; color: #495057; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      #ta-tl-dialog .ta-loop { margin: 0; min-height: 0; font-size: 13px; color: #495057; }
      /* big view: the whole window, settings in a drawer (⚙) */
      #ta-tl-dialog.ta-big { background: #0e1115; }
      #ta-tl-dialog.ta-big .ta-card { width: 100vw; height: 100vh; max-height: 100vh; border-radius: 0; padding: 6px 10px; background: #12161b; color: #dee2e6; }
      #ta-tl-dialog.ta-big .ta-info { color: #adb5bd; }
      #ta-tl-dialog.ta-big .ta-x { color: #adb5bd; }
      #ta-tl-dialog.ta-big .ta-stage { align-items: center; justify-content: center; overflow: hidden; }
      #ta-tl-dialog.ta-big .ta-player { width: 100%; }
      #ta-tl-dialog.ta-big .ta-side { display: none; position: absolute; right: 10px; top: 46px; bottom: 10px; width: 300px; background: #fff; color: #222;
        border-radius: 8px; padding: 10px 12px; box-shadow: 0 6px 30px rgba(0,0,0,.5); border: 0; z-index: 2; }
      #ta-tl-dialog.ta-big.ta-drawer .ta-side { display: block; }
      #ta-tl-dialog.ta-big .ta-card { position: relative; }
      @media (max-width: 860px) { #ta-tl-dialog:not(.ta-big) .ta-body { flex-direction: column; overflow-y: auto; }
        #ta-tl-dialog:not(.ta-big) .ta-side { flex: 0 0 auto; border-left: 0; padding-left: 0; border-top: 1px solid #e9ecef; } }
      /* dark theme (Settings window's shared look): the viewer's own panels; the picture stays as it is */
      #ta-tl-dialog.ta-dark .ta-card { background: #1b2026; color: #dee2e6; }
      #ta-tl-dialog.ta-dark .ta-info, #ta-tl-dialog.ta-dark .ta-meta, #ta-tl-dialog.ta-dark .ta-status, #ta-tl-dialog.ta-dark .ta-x { color: #adb5bd; }
      #ta-tl-dialog.ta-dark .ta-hb { background: #2b323b; border-color: #495057; color: #dee2e6; }
      #ta-tl-dialog.ta-dark .ta-hb:hover { background: #343a40; }
      #ta-tl-dialog.ta-dark .ta-hb.on { background: #495057; box-shadow: inset 0 1px 3px rgba(0,0,0,.5); }
      #ta-tl-dialog.ta-dark .ta-side { border-color: #343a40; }
      #ta-tl-dialog.ta-dark .ta-side h6 { color: #8d97a3; }
      #ta-tl-dialog.ta-dark .ta-f > span, #ta-tl-dialog.ta-dark .ta-side label { color: #ced4da; }
      #ta-tl-dialog.ta-dark select, #ta-tl-dialog.ta-dark input[type=text] { background-color: #2b323b; color: #dee2e6; border-color: #495057; }
      #ta-tl-dialog.ta-dark .ta-ctrl { background: #2b323b; border-color: #343a40; }
      #ta-tl-dialog.ta-dark .ta-pos, #ta-tl-dialog.ta-dark .ta-loop { color: #ced4da; }
      #ta-tl-dialog.ta-dark .ta-prog { background: #343a40; }
      #ta-tl-dialog.ta-dark .ta-err { color: #ff8a80; }
      #ta-tl-dialog.ta-big.ta-dark .ta-side { background: #1b2026; color: #dee2e6; }
      /* Monochrome: the viewer's own controls in greys (the picture follows the mode itself) */
      #ta-tl-dialog.ta-mono .ta-prog > div { background: #6c757d; }
      #ta-tl-dialog.ta-mono .btn-primary { background: #343a40; border-color: #212529; color: #fff; }
      #ta-tl-dialog.ta-mono.ta-dark .btn-primary { background: #dee2e6; border-color: #f8f9fa; color: #111; }
      #ta-tl-dialog.ta-mono .ta-err { color: inherit; font-weight: 700; }
      #ta-tl-dialog.ta-mono .btn-success { background: #343a40; border-color: #212529; color: #fff; }
      #ta-tl-dialog.ta-mono.ta-dark .btn-success { background: #dee2e6; border-color: #f8f9fa; color: #111; }
      #ta-tl-dialog.ta-mono .btn-outline-danger { color: inherit; border-color: currentColor; }
      #ta-tl-dialog.ta-mono.ta-dark .ta-card, #ta-tl-dialog.ta-mono.ta-dark.ta-big .ta-side { background: #1f1f1f; }
      #ta-tl-dialog.ta-mono.ta-dark .ta-hb, #ta-tl-dialog.ta-mono.ta-dark .ta-ctrl, #ta-tl-dialog.ta-mono.ta-dark select { background-color: #2e2e2e; border-color: #4a4a4a; }
      #ta-tl-dialog.ta-mono.ta-big .ta-card { background: #161616; }
      #ta-tl-dialog.ta-mono .ta-err::before { content: '⚠ '; }
      #ta-tl-dialog.ta-mono .form-check-input:checked { background-color: #343a40; border-color: #343a40; }
      #ta-tl-dialog.ta-mono .form-range, #ta-tl-dialog.ta-mono input[type=checkbox] { accent-color: #495057; filter: grayscale(1); }
      .ta-tl-btn { margin-left: 4px; }
      #ta-tl-float { position: fixed; right: 12px; bottom: 12px; z-index: 9998; }
    `;
    document.head.appendChild(st);
  }

  function describe(model) {
    const R = model.turn.length;
    const n = model.players.length;
    const t = teamsOf(model);
    return `${model.title ? model.title + ' · ' : ''}${R} round${R === 1 ? '' : 's'}${model.finished ? '' : ' (game in progress)'} · ${n} players` +
      (t ? ` in ${t.length} teams` : '');
  }
  const saveFile = (url, fname) => { const l = document.createElement('a'); l.href = url; l.download = fname; document.body.appendChild(l); l.click(); l.remove(); };
  const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');

  // ===========================================================================
  // VIEWER: opening the time-lapse plays it at once. Every setting applies live:
  //   look, colours, units, bars, legend, match bar, events, overlays -> a new
  //     layout (renderer) of the same steps, same position
  //   transition -> a new timeline; speed / loop -> the player
  //   frames per turn / round -> a new replay (cached per kind), the same round
  // Only exporting (GIF / MP4 at a chosen size) encodes, on request, in the
  // background while it keeps playing. The picture fills the dialog (or the
  // whole window in the big view).
  // ===========================================================================
  function openDialog() {
    addStyle();
    if (closeDialog) closeDialog();
    let model = null, err = null;
    try { model = readModel(found); } catch (e) { err = e.message || String(e); }
    const box = dialog = document.createElement('div');
    dialog.id = 'ta-tl-dialog';
    lookClasses(box);
    const opt = (v, t) => `<option value="${v}">${t}</option>`;
    const field = (label, k, opts, title, extra) => `<label class="ta-f" ${extra || ''} title="${title || ''}"><span>${label}</span><select class="form-select form-select-sm" data-k="${k}">${opts}</select></label>`;
    dialog.innerHTML = `
      <div class="ta-card" role="dialog" aria-label="Time-lapse">
        <div class="ta-head"><strong>Time-lapse</strong><p class="ta-info" data-k="info"></p>
          <button type="button" class="ta-hb" data-k="drawer" title="Settings" hidden>⚙</button>
          <button type="button" class="ta-hb" data-k="big" title="Big view: the whole window (F)">⤢ Big</button>
          <button type="button" class="ta-x" data-k="close" aria-label="Close" title="Close (Esc)">×</button></div>
        <div class="ta-body">
          <div class="ta-stage" data-k="stage"><div data-k="out"></div><div class="ta-status" data-k="status"></div></div>
          <div class="ta-side">
            <h6>Preset</h6>
            <label class="ta-f"><select class="form-select form-select-sm" data-k="preset" style="max-width:100%;width:100%"></select></label>
            <div class="ta-btns"><button type="button" class="btn btn-outline-secondary btn-sm" data-k="psave">Save as preset…</button>
              <button type="button" class="btn btn-outline-secondary btn-sm" data-k="pdel">Delete</button></div>
            <h6>View</h6>
            ${field('Style', 'look', opt('dots', 'simple') + opt('sprites', 'TA'), "simple: clean minimap, units as markers, buildings as TinyAttack symbols. TA: the game's own unit and building images.")}
            ${field('Colours', 'colorBy', opt('player', 'players') + opt('team', 'teams'), "Team game: colour every player in the colour of their team's lowest-numbered player", 'data-k="colorRow" hidden')}
            ${field('Frames', 'by', opt('turn', 'every player turn') + opt('round', 'every round'), 'A step per player turn, or per round')}
            ${field('Transition', 'transition', opt('glide', 'gliding') + opt('continuous', 'continuous') + opt('instant', 'instant'), 'How units get from one step to the next')}
            ${field('Units', 'sizeBy', opt('value', 'sized by value') + opt('same', 'all the same size'), 'By value: bigger dots for units worth more (cost × health left), smaller for cheap or damaged ones.')}
            <h6>Side panel and extras</h6>
            ${field('Match bar', 'matchBar', opt('on', 'on') + opt('off', 'off'), 'A strip under the map: who had the bigger army over the whole match, the start and end date, and a marker for where you are')}
            ${field('Events', 'events', opt('on', 'on') + opt('off', 'off'), 'Big fights, heavy losses, capture streaks, players giving up or eliminated: icons on the match bar, a caption, and the area marked on the map for 3 steps')}
            ${field('Legend', 'legend', opt('map', 'in map corners') + opt('compact', 'compact') + opt('full', 'full') + opt('off', 'off'), 'In map corners: legend boxes where the map has empty space (the rest on the side). Compact: smaller, two columns on the side.')}
            ${field('Bars', 'barMode', opt('rows', 'per player') + opt('share', 'shares (100%)'), 'Per player: a bar per player, the longest is the leader. Shares: one bar per value split between the players (100%).')}
            <div class="ta-checks" data-k="bars"></div>
            <h6>Overlays</h6>
            <div class="ta-checks" data-k="overlays" title="Highlights like the Mini-map's. Moves, attacks and builds are those of the turn (or round) shown."></div>
            ${field('Strength map look', 'strStyle', opt('soft', 'soft') + opt('contrast', 'high contrast'), 'High contrast (like the Mini-map): the map greyed out, bigger tile = stronger, split tile = close call (the runner-up on the right); reads the same for black and white players.', 'data-k="strRow"')}
            <h6>Export</h6>
            ${field('Format', 'format', opt('gif', 'GIF') + opt('mp4', 'MP4'), 'File type of the export')}
            ${field('Size', 'width', opt(600, '600 px') + opt(800, '800 px') + opt(1000, '1000 px') + opt(2000, '2000 px'), 'Width of the exported file')}
            <div class="ta-btns"><button type="button" class="btn btn-success btn-sm" data-k="export">Export</button>
              <button type="button" class="btn btn-outline-danger btn-sm" data-k="xcancel" hidden>Cancel</button>
              <div class="ta-prog" data-k="xprog" hidden><div></div></div></div>
            <div class="ta-meta" data-k="xmeta"></div>
            <div class="ta-btns"><button type="button" class="btn btn-outline-secondary btn-sm" data-k="frame" title="The picture on screen as a PNG">Save frame (PNG)</button></div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel', 'click']) dialog.addEventListener(t, (e) => e.stopPropagation());
    const $ = (k) => box.querySelector(`[data-k=${k}]`);

    // ---- state ----
    const V = { cache: {}, steps: null, events: null, R: null, player: null, big: false, job: null, ro: null, timer: null, closed: false };
    const exports = new Map(); // signature -> { url, bytes, file }
    const close = () => {
      if (V.closed) return;
      V.closed = true;
      if (V.job) V.job.aborted = true;
      if (V.player) V.player.stop();
      if (V.ro) V.ro.disconnect();
      clearTimeout(V.timer);
      for (const x of exports.values()) URL.revokeObjectURL(x.url);
      document.removeEventListener('keydown', keys, true);
      viewerApply = null;
      if (closeDialog === close) closeDialog = null;
      if (dialog === box) dialog = null;
      box.remove();
    };
    closeDialog = close;
    $('close').onclick = close;
    dialog.addEventListener('click', (e) => { if (e.target === box) close(); });

    // ---- the settings fields ----
    const sync = () => {
      for (const f of ALL_FIELDS) $(f).value = String(settings[f]);
      $('sizeBy').disabled = settings.look === 'sprites'; // images keep their size
      $('strRow').hidden = settings.overlays.indexOf('strength') === -1; // only with the strength map on
      for (const cb of $('bars').querySelectorAll('input')) cb.checked = settings.bars.indexOf(cb.value) !== -1;
      for (const cb of $('overlays').querySelectorAll('input')) cb.checked = settings.overlays.indexOf(cb.value) !== -1;
      if (V.player) V.player.setLoop(settings.loop);
      const sel = $('preset');
      sel.innerHTML = '';
      const all = BUILTIN.map((p) => ({ p, own: false })).concat(userPresets.map((p) => ({ p, own: true })));
      const match = all.find((x) => sameAs(x.p));
      if (!match) { const o = document.createElement('option'); o.value = ''; o.textContent = 'Custom'; sel.appendChild(o); }
      all.forEach((x, i) => {
        const o = document.createElement('option');
        o.value = String(i); o.textContent = x.p.name + (x.own ? '' : ' (built-in)');
        sel.appendChild(o);
      });
      sel.value = match ? String(all.indexOf(match)) : '';
      $('pdel').disabled = !(match && match.own);
      sel._all = all;
      refreshExport();
    };
    const checks = (k, list, title) => {
      for (const [key, m] of Object.entries(list)) {
        const lab = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.className = 'form-check-input'; cb.value = key;
        lab.title = title(key, m);
        cb.onchange = () => { setSetting((k === 'bars' ? 'showBar.' : 'showOverlay.') + key, cb.checked); notifyHub(); };
        lab.append(cb, document.createTextNode(m.label));
        $(k).appendChild(lab);
      }
    };
    checks('bars', METRICS, (k) => ({ strength: 'Army strength: what the units are worth (cost × health left), like the game shows',
      army: 'Army strength without economy units (miners)', income: 'Coins per turn by the game\'s rule; the lighter part is earned by units (miners)',
      bases: 'Bases owned', units: 'Units on the board', damage: 'Total damage dealt to enemy units so far (value destroyed)', kills: 'Enemy units destroyed so far' }[k] || ''));
    checks('overlays', OVERLAYS, (k, o) => o.title);
    for (const f of ALL_FIELDS) $(f).onchange = () => { setSetting(f, f === 'width' ? +$(f).value : $(f).value); notifyHub(); };
    $('preset').onchange = () => {
      const x = $('preset')._all[+$('preset').value];
      if (!x) return;
      for (const f of FIELDS) settings[f] = x.p[f] != null ? x.p[f] : DEFAULTS[f];
      normalize(); saveSettings(); notifyHub();
      apply('preset');
    };
    $('psave').onclick = () => {
      const suggestion = `${settings.look === 'sprites' ? 'TA style · ' : ''}${settings.by === 'round' ? 'Rounds' : 'Turns'} · ${settings.fps}x · ${settings.transition === 'glide' ? 'gliding' : settings.transition} · ${settings.width} px`;
      const name = (window.prompt('Name for this preset:', suggestion) || '').trim();
      if (!name) return;
      const p = { name };
      for (const f of FIELDS) p[f] = settings[f];
      userPresets = userPresets.filter((q) => q.name !== name).concat([p]);
      savePresets(); sync();
    };
    $('pdel').onclick = () => {
      const x = $('preset')._all[+$('preset').value];
      if (!x || !x.own) return;
      userPresets = userPresets.filter((q) => q !== x.p);
      savePresets(); sync();
    };
    sync();
    if (err) {
      const s = document.createElement('span'); s.className = 'ta-err'; s.textContent = 'Not available: ' + err;
      $('info').appendChild(s);
      $('export').disabled = true; $('frame').disabled = true;
      return;
    }
    $('info').textContent = describe(model);
    $('info').title = describe(model);
    $('colorRow').hidden = !teamsOf(model);
    if (!model.turn.length) { $('status').textContent = 'No rounds played yet.'; $('export').disabled = true; $('frame').disabled = true; return; }

    // ---- viewer ----
    const modeOf = () => (settings.transition === 'instant' || settings.transition === 'continuous' ? settings.transition : 'glide');
    const status = (t) => { if (!V.closed) $('status').textContent = t || ''; };
    const stepsFor = (by) => {
      if (!V.cache[by]) {
        const steps = collectSteps(model, by);
        V.cache[by] = { steps, events: eventsOf(model, steps) };
      }
      return V.cache[by];
    };
    // the picture's width in device pixels: the stage's width (big view: also
    // the window's height), sharp on high-dpi screens
    const dpr = () => Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const viewWidth = () => Math.round(Math.max(320, Math.min(2600, ($('stage').clientWidth || 800) * dpr())));
    const makeR = () => {
      // overlay data: again only when the overlays or the steps changed (keeps tints already worked out)
      const sig = settings.overlays.join(',');
      if (V.ovSteps !== V.steps || V.ovSig !== sig) { overlaysOf(model, V.steps, settings.overlays); V.ovSteps = V.steps; V.ovSig = sig; }
      const ro = roptsOf(settings);
      let w = viewWidth();
      let R = makeRenderer(model, w, ro);
      if (V.big) {
        const ctrlH = V.player ? V.player.el.querySelector('.ta-ctrl').offsetHeight || 50 : 50;
        const availH = ($('stage').clientHeight - ctrlH - 24) * dpr();
        if (availH > 100 && R.height > availH) { w = Math.max(320, Math.floor(w * availH / R.height)); R = makeRenderer(model, w, ro); }
      }
      R.setTimeline(V.steps, V.events);
      return R;
    };
    const fitView = () => { if (V.player) V.player.view.style.maxWidth = (V.R.width / dpr()) + 'px'; };
    const relayout = () => {
      if (!V.player) return;
      const t0 = performance.now();
      V.R = makeR();
      V.player.update({ R: V.R });
      fitView();
      V.lastLayout = Math.round(performance.now() - t0);
    };
    const switchBy = async () => {
      if (!V.cache[settings.by]) { status('Replaying…'); await new Promise((r) => setTimeout(r, 30)); if (V.closed) return; }
      const t0 = performance.now();
      ({ steps: V.steps, events: V.events } = stepsFor(settings.by));
      V.R = makeR();
      V.player.update({ R: V.R, steps: V.steps });
      fitView();
      V.lastReplay = Math.round(performance.now() - t0);
      status('');
    };
    // a setting changed (here or in the Settings window): apply it at once
    function apply(key) {
      if (V.closed) return;
      sync();
      if (!V.player) return;
      if (key === 'by') switchBy();
      else if (key === 'transition') V.player.update({ mode: modeOf() });
      else if (key === 'fps') V.player.setSpeed(settings.fps);
      else if (key === 'loop') V.player.setLoop(settings.loop);
      else if (key === 'width' || key === 'format') refreshExport();
      else if (key === 'preset' || key === 'reset') {
        V.player.setSpeed(settings.fps); V.player.setLoop(settings.loop);
        if (V.steps !== stepsFor(settings.by).steps) { V.player.update({ mode: modeOf() }); switchBy(); } else { V.player.update({ mode: modeOf() }); relayout(); }
      } else relayout();
      refreshExport();
    }
    viewerApply = apply;

    ({ steps: V.steps, events: V.events } = stepsFor(settings.by));
    V.R = makeR();
    V.player = makePlayer({ R: V.R, steps: V.steps, events: V.events, mode: modeOf(), fps: settings.fps, model }, {
      loop: settings.loop,
      onLoop: (on) => { if (settings.loop !== on) { settings.loop = on; saveSettings(); notifyHub(); refreshExport(); } },
      onSpeed: (v) => { if (settings.fps !== v) { settings.fps = v; saveSettings(); notifyHub(); sync(); } },
    });
    $('out').appendChild(V.player.el);
    fitView();
    V.player.toggle(); // start playing
    // the picture follows the dialog's size
    let lastW = $('stage').clientWidth;
    V.ro = new ResizeObserver(() => {
      const cw = $('stage').clientWidth;
      if (Math.abs(cw - lastW) < 8 && !V.big) return;
      lastW = cw;
      clearTimeout(V.timer);
      V.timer = setTimeout(relayout, 150);
    });
    V.ro.observe($('stage'));

    // ---- big view ----
    const setBig = (on) => {
      V.big = !!on;
      box.classList.toggle('ta-big', V.big);
      box.classList.remove('ta-drawer');
      $('big').textContent = V.big ? '⤡ Small' : '⤢ Big';
      $('big').classList.toggle('on', V.big);
      $('drawer').hidden = !V.big;
      requestAnimationFrame(() => relayout());
    };
    $('big').onclick = () => setBig(!V.big);
    $('drawer').onclick = () => { box.classList.toggle('ta-drawer'); $('drawer').classList.toggle('on', box.classList.contains('ta-drawer')); };

    // ---- export: encodes on request, in the background (it keeps playing) ----
    function exportSig() {
      const o = {};
      for (const k of Object.keys(DEFAULTS)) if (k !== 'format' && k !== 'width' && k !== 'fps') o[k] = settings[k];
      return JSON.stringify([settings.format, settings.width, V.player ? V.player.fps() : settings.fps, o, look.colorblind]);
    }
    function refreshExport() {
      if (!V.player) return;
      const x = exports.get(exportSig());
      const fps = V.player.fps();
      $('export').textContent = x ? `Download (${sizeText(x.bytes)})` : `Export ${settings.format.toUpperCase()} · ${settings.width} px · ${fps}x`;
      $('export').title = x ? '' : `Makes a ${settings.format.toUpperCase()} of what you see, ${settings.width} px wide, at ${fps}x${settings.format === 'gif' ? (settings.loop ? ', looping' : ', playing once') : ''}; the preview keeps playing`;
      $('export').disabled = !!V.job;
    }
    // MP4 option: only where the browser can encode H.264
    videoConfig(settings.width, Math.round(settings.width * 0.6)).then((ok) => {
      if (ok || V.closed) return;
      const o = $('format').querySelector('option[value=mp4]');
      o.disabled = true; o.textContent = 'MP4 (not in this browser)';
      if (settings.format === 'mp4') { settings.format = 'gif'; saveSettings(); sync(); }
    });
    $('export').onclick = async () => {
      if (V.job) return;
      const sig = exportSig(), kind = settings.format, size = settings.width, fps = V.player.fps();
      let x = exports.get(sig);
      if (!x) {
        const me = V.job = { aborted: false };
        refreshExport();
        $('xcancel').hidden = false; $('xcancel').disabled = false; $('xprog').hidden = false;
        $('xcancel').onclick = () => { me.aborted = true; $('xcancel').disabled = true; };
        const bar = $('xprog').firstElementChild;
        bar.style.width = '0%';
        const prog = (text, f) => { bar.style.width = Math.round(f * 100) + '%'; };
        const base = `tinyattack-${model.gameId || 'game'}-timelapse-${fps}x`;
        try {
          if (kind === 'mp4') {
            const data = { steps: V.steps, events: V.events, mode: modeOf(), fps, model, width: size, ropts: roptsOf(settings) };
            const v = await makeVideo(data, { fps, signal: me, background: true }, prog);
            x = { url: URL.createObjectURL(v.blob), bytes: v.bytes, file: base + '.mp4', meta: `MP4 · ${v.width}×${v.height} · ${v.frames} frames · ${v.seconds.toFixed(0)} s long · made in ${(v.ms / 1000).toFixed(1)} s` };
          } else {
            const g = await makeGif(model, Object.assign({}, settings, { width: size, fps, signal: me, background: true }), prog);
            const blob = settings.loop ? g.blob : await gifOnce(g.blob);
            x = { url: URL.createObjectURL(blob), bytes: blob.size, file: base + '.gif', meta: `GIF · ${g.width}×${g.height} · ${g.frames} frames · ${Math.round(g.seconds)} s long · made in ${(g.ms / 1000).toFixed(1)} s` };
          }
          if (V.closed) { URL.revokeObjectURL(x.url); return; }
          exports.set(sig, x);
          console.log(TAG, x.meta, x.bytes + ' bytes');
        } catch (e) {
          if (!(e && e.code === CANCELLED)) { console.error(TAG, e); if (!V.closed) $('xmeta').textContent = 'Failed: ' + (e && e.message ? e.message : e); }
          return;
        } finally {
          if (V.job === me) V.job = null;
          if (!V.closed) { $('xcancel').hidden = true; $('xprog').hidden = true; refreshExport(); }
        }
        if (exportSig() !== sig) { $('xmeta').textContent = x.meta + ' (settings changed meanwhile: made, not saved)'; return; }
      }
      $('xmeta').textContent = x.meta + ' · ' + sizeText(x.bytes);
      saveFile(x.url, x.file);
    };
    $('frame').onclick = () => {
      const inf = V.steps[V.player.at().step].info;
      V.player.view.toBlob((b) => {
        if (!b) return;
        const u = URL.createObjectURL(b);
        saveFile(u, `tinyattack-${model.gameId || 'game'}-round-${inf.round}${inf.player != null ? '-p' + (inf.player + 1) : ''}.png`);
        setTimeout(() => URL.revokeObjectURL(u), 5000);
      }, 'image/png');
    };
    refreshExport();

    // keys while the dialog is open: Esc (big view first), Space, ← →, Home / End, L loop, F big view
    function keys(e) {
      if (dialog !== box) { document.removeEventListener('keydown', keys, true); return; }
      if (e.key === 'Escape') { e.stopPropagation(); if (V.big) setBig(false); else close(); return; }
      if (!V.player || (e.target && /^(SELECT|TEXTAREA|INPUT)$/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox')) return;
      const act = { ' ': () => V.player.toggle(), ArrowLeft: () => V.player.step(-1), ArrowRight: () => V.player.step(1),
        Home: () => V.player.seek(0), End: () => V.player.seek(1e9), l: () => V.player.toggleLoop(), f: () => setBig(!V.big) }[e.key];
      if (act) { e.preventDefault(); e.stopPropagation(); act(); }
    }
    document.addEventListener('keydown', keys, true);
    box._viewer = V; // for tests
  }

  // ---- settings window (settings.user.js), if installed ----------------------
  // Joins once the game is found (the time-lapse only works there). Options
  // are the dialog's settings; the bar and overlay lists as one switch each.
  const settingsDef = {
    id: 'timelapse', name: 'Time-lapse',
    version: '1.0.0',
    description: 'Watch the match on a clean minimap; export a GIF or MP4 when you want one.',
    options: [
      // the viewer itself (greyed until the game's replay data is found on the page)
      { key: 'openViewer', type: 'link', label: 'Watch this match as a time-lapse', button: 'Open the time-lapse…',
        available: () => !!found, open: () => openDialog() },
      { type: 'heading', label: 'View' },
      { key: 'look', type: 'choice', label: 'Style', help: "simple: clean minimap, units as markers, buildings as TinyAttack symbols. TA: the game's own unit and building images.",
        choices: [{ value: 'dots', label: 'simple' }, { value: 'sprites', label: 'TA' }] },
      { key: 'colorBy', type: 'choice', label: 'Colours', help: "Colour every player in the colour of their team's lowest-numbered player",
        choices: [{ value: 'player', label: 'players' }, { value: 'team', label: 'teams' }], when: () => isTeamGame() },
      { key: 'by', type: 'choice', label: 'Frames', choices: [{ value: 'turn', label: 'every player turn' }, { value: 'round', label: 'every round' }], list: true },
      { key: 'transition', type: 'choice', label: 'Transition', choices: [{ value: 'glide', label: 'gliding' }, { value: 'continuous', label: 'continuous' }, { value: 'instant', label: 'instant' }] },
      { key: 'sizeBy', type: 'choice', label: 'Units', help: 'By value: bigger dots for units worth more (cost × health left), smaller for cheap or damaged ones.',
        choices: [{ value: 'value', label: 'sized by value' }, { value: 'same', label: 'all the same size' }], when: { key: 'look', is: 'dots' } },
      { key: 'fps', type: 'choice', label: 'Speed', help: '1x = one turn (or round) per second. Also the speed of an export.', choices: SPEEDS.map((v) => ({ value: v, label: v + 'x' })), list: true },
      { key: 'loop', type: 'bool', label: 'Loop', help: 'Start again at the end (also for an exported GIF)' },
      { type: 'heading', label: 'Side panel and extras' },
      { key: 'matchBar', type: 'choice', label: 'Match bar', help: 'A strip under the map: who had the bigger army over the whole match, the start and end date, and a marker for where you are', choices: [{ value: 'on', label: 'on' }, { value: 'off', label: 'off' }] },
      { key: 'events', type: 'choice', label: 'Events', help: 'Big fights, heavy losses, capture streaks, players giving up or eliminated: icons on the match bar, a caption, and the area marked on the map for 3 steps', choices: [{ value: 'on', label: 'on' }, { value: 'off', label: 'off' }] },
      { key: 'legend', type: 'choice', label: 'Legend', help: 'In map corners: legend boxes where the map has empty space (the rest on the side). Compact: smaller, two columns on the side.',
        choices: [{ value: 'map', label: 'in map corners' }, { value: 'compact', label: 'compact' }, { value: 'full', label: 'full' }, { value: 'off', label: 'off' }], list: true },
      { key: 'barMode', type: 'choice', label: 'Bars', help: 'Per player: a bar per player, the longest is the leader. Shares: one bar per value split between the players (100%).',
        choices: [{ value: 'rows', label: 'per player' }, { value: 'share', label: 'shares (100%)' }] },
      ...Object.entries(METRICS).map(([k, m]) => ({ key: 'showBar.' + k, type: 'bool', label: 'Bar: ' + m.label })),
      { type: 'heading', label: 'Overlays' },
      ...Object.entries(OVERLAYS).map(([k, o]) => ({ key: 'showOverlay.' + k, type: 'bool', label: o.label[0].toUpperCase() + o.label.slice(1), help: o.title })),
      { key: 'strStyle', type: 'choice', label: 'Strength map look', help: 'High contrast (like the Mini-map): the map greyed out, bigger tile = stronger, split tile = close call; reads the same for black and white players.',
        choices: [{ value: 'soft', label: 'Soft' }, { value: 'contrast', label: 'High contrast' }], when: { key: 'showOverlay.strength' } },
      { type: 'heading', label: 'Export' },
      { key: 'format', type: 'choice', label: 'Format', choices: [{ value: 'gif', label: 'GIF' }, { value: 'mp4', label: 'MP4' }] },
      { key: 'width', type: 'choice', label: 'Size', help: 'Width of the exported file', choices: [600, 800, 1000, 2000].map((v) => ({ value: v, label: v + ' px' })) },
    ],
    get: () => settings,
    set(key, value) { setSetting(key, value); },
    category: 'Replays',
    canTurnOff: true,
    uses: ['theme', 'colorblind'],
    // the defaults in the shape of get(), the switch lists included
    defaults: () => Object.assign(copyDefaults(), { showBar: flags(DEFAULTS.bars, METRICS), showOverlay: flags(DEFAULTS.overlays, OVERLAYS) }),
    reset() {
      for (const k of Object.keys(settings)) delete settings[k];
      Object.assign(settings, copyDefaults());
      normalize(); saveSettings();
      if (viewerApply) viewerApply('reset');
    },
  };
  // a team game? (decides whether "Colours" is shown; known once the game's data is in)
  let teamGame = null;
  const isTeamGame = () => {
    if (teamGame === null) { try { teamGame = !!teamsOf(readModel(found)); } catch (e) { return false; } }
    return teamGame;
  };
  onGame(() => {
    const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);
  });

  function makeButton(frontend) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ta-tl-btn btn ' + (frontend === 'beta' ? 'btn-light border' : 'btn-secondary btn-sm');
    b.textContent = '🎞 Time-lapse';
    b.title = 'Watch the match as a time-lapse (export a GIF or MP4 from there)';
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openDialog(); };
    for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend']) b.addEventListener(t, (e) => e.stopPropagation());
    return b;
  }

  // Next to the game's replay controls; floating in a corner if they're missing.
  function placeButton(f) {
    addStyle();
    const g = f.game;
    let host = null;
    try { host = f.frontend === 'classic' ? g.getDom().replay : g.interface.dom.replay; } catch (e) { /* ignore */ }
    const ensure = () => {
      if (document.querySelector('.ta-tl-btn')) return;
      const b = makeButton(f.frontend);
      if (host && host.isConnected) {
        const target = (f.frontend === 'beta' && host.querySelector('.input-group')) || host.querySelector('p') || host;
        target.appendChild(b);
      } else {
        const wrap = document.createElement('div');
        wrap.id = 'ta-tl-float';
        wrap.appendChild(b);
        document.body.appendChild(wrap);
      }
    };
    ensure();
    if (host) new MutationObserver(ensure).observe(host, { childList: true, subtree: true });
  }

  onGame((f) => {
    const go = () => setTimeout(() => placeButton(f), 0);
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  });

  // console helpers
  w.TA = Object.assign(w.TA || {}, {
    timelapse: {
      model: () => readModel(found),
      steps: (by) => collectSteps(readModel(found), by || settings.by).map((s) => ({ info: s.info, stats: s.stats, moved: s.paths ? s.paths.size : 0 })),
      make: (o) => makeGif(readModel(found), Object.assign({}, settings, o || {})),
      // MP4 of the same time-lapse: TA.timelapse.video({ fps: 8 })
      video: async (o) => { const g = await makeGif(readModel(found), Object.assign({}, settings, o || {})); return makeVideo(g.player, Object.assign({ fps: g.player.fps }, o || {})); },
      open: openDialog,
      viewer: () => (dialog && dialog._viewer) || null,
      settings: () => settings,
      // internals for tests
      _: { overlaysOf, areaOf, sideOf, OVERLAYS, eventsOf, datesOf, neighboursOf, METRICS, quitPoints, winnersOf, setBpp: (v) => { BITS_PER_PIXEL = v; }, timelineFor, muxMp4, makeVideo, videoConfig, teamsOf, makePlayer, medianCut, collectSteps, simulate, makeBoard, setupInitial, turnStart, applyAction, turnEnd, statsOf, readModel, makeGif, lzw, ByteOut, gifStart, gifFrame, makeQuantizer, found: () => found },
    },
  });
}

// Inject into the page context so this works in Tampermonkey, Violentmonkey
// and Greasemonkey 4 alike (GM4 always sandboxes userscripts).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taTimelapsePage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();