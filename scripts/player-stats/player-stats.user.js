// ==UserScript==
// @name         Tiny Attack - Player Stats
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/player-stats/player-stats.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/player-stats/player-stats.user.js
// @description  A Stats button next to the side bar toggle opens a scoreboard of all players: bases, units, income, army strength (with or without miners), strength at full health and health, with the change since your last turn (or one round ago), plus a shaded table of every player's units per type with a crown for the strongest and a heart trophy for the most land / air / water units, a coin for the most miners, and share rings. Updates live with the board; nothing is fetched or sent. Works on the classic (view.html) and the beta (test.html) frontend.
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
 * What it shows
 * --------------
 *   The game's player list stays as it is. A "Stats" button next to the side
 *   bar toggle (classic: beside "Toggle Side Bar" above the map; beta: in the
 *   column of panel buttons) opens a scoreboard next to it (click again, ×,
 *   Esc or a click outside closes it):
 *     player | bases | units | income | army strength | max | health
 *     income = coins per turn + coins per base × bases
 *              + Σ floor(unit income on its tile × health / max health)
 *              (the game's own formula; it shows this only for you)
 *     max    = army strength at full health (Σ unit coin)
 *     health = strength / max, as a bar in the player's colour and a %
 *   Switch "miners in strength": strength, max and health with or without
 *   miners (economy units). The leader of each column is marked.
 *
 *   Change since ... (▲ green / ▼ red) after units, strength and health; the
 *   health bar shows what was lost (striped) or gained (lighter). A line on top
 *   says since when, whose turn, in that player's colour. Setting:
 *     my last turn  (default) right after your own last turn ended
 *     one round ago the start of the current player's turn one round earlier
 *   The server keeps no board per round, so the script replays the action log
 *   on a copy of the board (the engines' replay rules, plus units killed by
 *   lava and the active player's turn start; checked against the server on
 *   game 33090). Settings are kept per browser.
 *
 *   Units: one icon column per unit type anyone has, grouped land / air /
 *   water / miners (units that earn coins), one row per player still in. Each cell is shaded in the player's
 *   colour, stronger the closer it is to the most anyone has; zero is a faded
 *   dot. Awards next to the name, per group (shared on a tie): a golden
 *   crown for the most army strength in land / air / water, a rosé heart
 *   trophy for the most units there ("heart of the people"), a gold coin
 *   for the most miners. A ring under each column shows the shares.
 *   Under each count: ▲/▼ change since the same baseline as the scoreboard; a
 *   unit type someone lost completely keeps its column (now · with ▼).
 *   Hover anything for its numbers.
 *
 *   Both frontends rebuild the player list after every action; an open
 *   scoreboard is redrawn each time, so it always shows the board you see
 *   (including your staged moves). Read only.
 *
 *   Console: TA.playerStats.stats(), .baseline(), .replay(round, player, start), .open(), .close(), .version
 */

function taPlayerStatsPage() {
  'use strict';

  const TAG = '[TA-player-stats]';
  const VERSION = '1.0.0';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';
  const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const TYPE_ORDER = ['Land', 'Air', 'Water'];
  const WEIGHT_ORDER = ['Light', 'Heavy', 'Stealth'];

  // read a property on either frontend: classic getX(), beta x
  const get = (o, k) => {
    if (!o) return undefined;
    const g = 'get' + k[0].toUpperCase() + k.slice(1);
    try { if (typeof o[g] === 'function') return o[g](); } catch (e) { /* ignore */ }
    return o[k];
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------------------
  // adapters: only what the stats need
  // ---------------------------------------------------------------------------
  function classicAdapter(g) {
    return {
      name: 'classic', game: g,
      ready: () => !!(g.getMap() && g.getMap().getCoordinates && g.getMap().getCoordinates().length && fn(g, 'getPlayerCount')),
      coords: () => g.getMap().getCoordinates(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      td: (c) => c.getTileData(),
      players: () => { const out = []; for (let i = 0; i < g.getPlayerCount(); i++) out.push(g.getPlayerByIndex(i)); return out; },
      cdn: () => safe(() => g.getCdn(), 'https://cdn.tinyattack.com/'),
      cache: () => safe(() => g.getCacheNumber(), 0),
    };
  }
  function betaAdapter(g) {
    return {
      name: 'beta', game: g,
      ready: () => !!(g.coordinate && g.coordinate.length && Array.isArray(g.player)),
      coords: () => g.coordinate,
      has: (c) => (fn(c, 'hasUnit') ? c.hasUnit() : !!c.unit),
      ud: (c) => c.unit,
      td: (c) => c.tile,
      players: () => g.player.slice(),
      cdn: () => safe(() => g.cdn, null) || 'https://cdn.tinyattack.com/',
      cache: () => safe(() => g.cacheNumber, 0),
    };
  }

  // ---------------------------------------------------------------------------
  // core
  // ---------------------------------------------------------------------------
  function core(A) {
    const g = A.game;
    // settings: changes since 'mine' (the end of my last turn) or 'round' (the same
    // point one round ago); miners counted in army strength / max / health or not
    const SKEY = 'ta-player-stats';
    const DEFAULTS = { since: 'mine', miners: true, tab: 'now', hMetric: 'strength', hView: 'lines', hBy: 'round', group: 'teams', hForecast: false, hSpan: '1', hTiny: false };
    const settings = Object.assign({}, DEFAULTS, safe(() => JSON.parse(w.localStorage.getItem(SKEY) || '{}'), {}));
    // quiet: a change made from the settings window (it knows already); else tell an open
    // settings window (settings.user.js) that the popup changed a value
    const saveSettings = (quiet) => {
      safe(() => w.localStorage.setItem(SKEY, JSON.stringify(settings)));
      if (!quiet) document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'player-stats' } }));
    };
    // economy units: earn coins on some tile (miners)
    const econCache = new Map();
    const isEcon = (u) => {
      const id = get(u, 'unitId');
      if (!econCache.has(id)) econCache.set(id, !!safe(() => (fn(u, 'getTileUnit') ? u.getTileUnit() : u.tileUnit).some((tu) => tu.coin > 0), false));
      return econCache.get(id);
    };
    const meIndex = () => safe(() => g.getPlayerIndex(A.name === 'classic' ? g.getThisPlayer() : g.thisPlayer), -1);

    // one pass over the board for all players
    function compute() {
      const players = A.players();
      const by = new Map();
      for (const p of players) by.set(p, { player: p, bases: 0, units: 0, strength: 0, full: 0, strengthX: 0, fullX: 0, unitCoin: 0, types: new Map() });
      for (const c of A.coords()) {
        const td = safe(() => A.td(c), null);
        if (td && td.player && by.has(td.player) && get(td.tile, 'isPlayer')) by.get(td.player).bases++;
        if (!safe(() => A.has(c), false)) continue;
        const d = A.ud(c);
        const s = d && by.get(d.player);
        if (!s || !d.unit) continue;
        const u = d.unit, coin = get(u, 'coin') || 0, max = get(u, 'health') || 1;
        const hp = d.health == null ? max : d.health;
        s.units++;
        const val = Math.floor(coin * (hp / max)); // same rounding as the game's own army strength
        s.strength += val; s.full += coin;
        if (!isEcon(u)) { s.strengthX += val; s.fullX += coin; }
        const tu = safe(() => u.getTileUnitByTile(td.tile), null);
        if (tu && tu.coin) s.unitCoin += Math.floor(tu.coin * hp / max);
        const t = s.types.get(u) || { unit: u, n: 0, str: 0 };
        t.n++; t.str += val; s.types.set(u, t);
      }
      const coinTurn = get(g, 'coinTurn') || 0, coinBase = get(g, 'coinBase') || 0;
      for (const s of by.values()) {
        s.coinTurn = coinTurn; s.coinBase = coinBase;
        s.income = coinTurn + coinBase * s.bases + s.unitCoin;
        s.out = s.bases === 0 && s.units === 0;
        s.health = s.full > 0 ? s.strength / s.full : null;
        s.healthX = s.fullX > 0 ? s.strengthX / s.fullX : null;
      }
      return players.map((p) => by.get(p));
    }

    // ---- one round ago: replay the action log on a copy of the board ------------
    // The server keeps no board per round, only the starting board (`initial`)
    // and every action since (`turn[round][player][action]`). Same rules as the
    // engines' replay() (copied from Time-lapse, which was checked against the
    // server on a full match): turn start = tile health, actions, turn end =
    // finished captures become bases.
    const CAPTURE_UNIT = 11;
    const RING = [
      [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], // even rows (getSiblingMatrix(y)[0] order)
      [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]],   // odd rows
    ];
    const LONG = { move: 'm', retreat: 'r', build: 'b', capture: 'c', heal: 'h' };
    const norm = (a) => {
      if (!Array.isArray(a) || !a.length) return null;
      if (a[0] && a[0].length > 1) return LONG[a[0]] && Array.isArray(a[1]) ? [LONG[a[0]]].concat(a[1]) : null;
      return a;
    };
    const rowsOf = (t) => (t && t.key && t.data ? t.data.map((r) => { const o = {}; t.key.forEach((k, i) => { o[k] = r[i]; }); return o; }) : []);

    // everything the replay needs, read from the game (null: not available)
    function readLog() {
      let initial = null, turn = null, finished = false, active = -1, coords, units;
      if (A.name === 'classic') {
        initial = log.args && log.args.initial;
        turn = log.fetchObj ? (rowsOf(log.fetchObj.game)[0] || {}).turn : null;
        finished = !!safe(() => g.getFinished(), false);
        active = safe(() => g.getPlayerIndex(g.getActivePlayer()), -1);
        const map = g.getMap();
        coords = map.getCoordinates().map((c) => { const t = c.getTileData().tile; return { x: c.getX(), y: c.getY(), tileId: t.getTileId(), isPlayer: !!t.getIsPlayer() }; });
        units = new Map(map.getUnit().map((u) => [u.getUnitId(), { health: u.getHealth(), coin: u.getCoin() || 0, recoil: safe(() => u.getRecoil(), 0) || 0, econ: isEcon(u),
          tile: new Map(u.getTileUnit().map((tu) => [tu.tile.getTileId(), { health: tu.health || 0, heal: tu.heal || 0, coin: tu.coin || 0 }])) }]));
      } else {
        initial = g.initial; turn = g.turn;
        finished = !!g.finished;
        active = safe(() => g.getPlayerIndex(g.activePlayer), -1);
        coords = g.coordinate.map((c) => ({ x: c.x, y: c.y, tileId: c.tile.tile.tileId, isPlayer: !!c.tile.tile.isPlayer }));
        units = new Map(g.unit.map((u) => [u.unitId, { health: u.health, coin: u.coin || 0, recoil: u.recoil || 0, econ: isEcon(u),
          tile: new Map(u.tileUnit.map((tu) => [tu.tile.tileId, { health: tu.health || 0, heal: tu.heal || 0, coin: tu.coin || 0 }])) }]));
      }
      if (!initial || !Array.isArray(turn)) return null;
      const players = A.players().map((pl) => ({ defeated: !!get(pl, 'defeated'), draw: !!get(pl, 'draw') }));
      return { initial, turn, finished, active, coords, units, players, P: players.length,
        coinTurn: +get(g, 'coinTurn') || 0, coinBase: +get(g, 'coinBase') || 0 };
    }

    function makeBoard(m) {
      const N = m.coords.length, index = new Map();
      m.coords.forEach((c, i) => index.set(c.x + ',' + c.y, i));
      const B = { N, owner: new Int16Array(N).fill(-1), uid: new Array(N).fill(null), up: new Array(N).fill(null), uh: new Array(N).fill(null) };
      B.at = (x, y) => { const i = index.get(x + ',' + y); return i === undefined ? -1 : i; };
      B.clear = (i) => { B.uid[i] = null; B.up[i] = null; B.uh[i] = null; };
      B.has = (i) => i >= 0 && B.uid[i] != null;
      B.ring = (i) => { const c = m.coords[i]; return RING[Math.abs(c.y % 2)].map(([dx, dy]) => B.at(c.x + dx, c.y + dy)); };
      B.max = (i) => { const u = m.units.get(B.uid[i]); return u ? u.health : 0; };
      B.tu = (i) => { const u = m.units.get(B.uid[i]); return u ? u.tile.get(m.coords[i].tileId) : undefined; };
      // the engine's damage rule: survive only with more health than the damage.
      // by: who caused it (null: recoil). With bookkeeping on (the history):
      // B.lost[p] = value p lost, B.hits = Map tile -> { v, dealt[], lost[] } of
      // enemy damage there (this turn), B.caps = [[tile, player]] bases taken
      B.lost = null; B.hits = null; B.caps = null;
      B.hit = (i) => { let h = B.hits.get(i); if (!h) { h = { v: 0, dealt: new Array(m.P).fill(0), lost: new Array(m.P).fill(0) }; B.hits.set(i, h); } return h; };
      B.hurt = (i, d, by) => {
        if (!B.has(i) || !(d > 0)) return;
        const p = B.up[i], u = m.units.get(B.uid[i]);
        const val = B.lost && u && u.health ? u.coin * Math.min(d, B.uh[i]) / u.health : 0;
        if (B.uh[i] > d) B.uh[i] -= d; else B.clear(i);
        if (!B.lost) return;
        if (p != null && p >= 0 && p < m.P) B.lost[p] += val;
        if (B.hits && by != null && by >= 0 && by < m.P && by !== p) {
          const h = B.hit(i);
          h.v += val; h.dealt[by] += val;
          if (p != null && p >= 0 && p < m.P) h.lost[p] += val;
        }
      };
      for (const r of rowsOf(m.initial)) {
        const i = B.at(r.x, r.y);
        if (i < 0) continue;
        if (r.tilePlayer != null) B.owner[i] = r.tilePlayer - 1;
        if (r.unitPlayer != null) {
          const u = m.units.get(r.unitId);
          B.uid[i] = r.unitId; B.up[i] = r.unitPlayer - 1; B.uh[i] = r.unitHealth != null ? r.unitHealth : (u ? u.health : null);
        }
      }
      return B;
    }
    function turnStart(B, p) {
      for (let i = 0; i < B.N; i++) {
        if (!B.has(i) || B.up[i] !== p) continue;
        const tu = B.tu(i);
        if (tu) B.uh[i] = Math.min(B.max(i), B.uh[i] + tu.health);
        // lava: the server removes a unit it takes to 0 or below (the engines'
        // replay() keeps it; checked on game 33090, a lava map)
        if (B.uh[i] != null && B.uh[i] <= 0) B.clear(i);
      }
    }
    function applyAction(m, B, a) {
      a = norm(a);
      if (!a) return;
      const k = a[0];
      if (k === 'm' || k === 'r') {
        const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
        if (i < 0 || j < 0 || i === j) return;
        B.uid[j] = B.uid[i]; B.up[j] = B.up[i]; B.uh[j] = B.uh[i]; B.clear(i);
      } else if (k === 'b') {
        const i = B.at(a[1], a[2]), u = m.units.get(a[3]);
        if (i < 0) return;
        B.uid[i] = a[3]; B.up[i] = B.owner[i] >= 0 ? B.owner[i] : null; B.uh[i] = u ? u.health : null;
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
        const pa = B.up[i], pd = B.up[j]; // attacker, defender (before anyone is hit)
        if (B.hits) B.hit(i); // a fight's area includes the attacker
        if (sp1 != null && sp1.length) B.ring(j).forEach((n, s) => B.hurt(n, sp1[s], pa));
        if (sp2 != null && sp2.length) B.ring(i).forEach((n, s) => B.hurt(n, sp2[s], pd));
        if (back !== null && back > 0) B.hurt(i, back, pd);
        if (atk !== null && atk > 0) B.hurt(j, atk, pa);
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
        if (B.caps && c.isPlayer && B.owner[i] !== p) B.caps.push([i, p]);
        B.owner[i] = p; B.clear(i);
      }
    }
    // the board after replaying every complete turn before `stop` = { i: round index,
    // p: player index }; stop.start: also the start of that player's turn (the
    // server applies it, lava included, as soon as the turn begins)
    function replayUntil(m, stop) {
      const B = makeBoard(m);
      for (let i = 0; i < m.turn.length && i <= stop.i; i++) {
        const round = m.turn[i] || [];
        for (let j = 0; j < round.length; j++) {
          if (i === stop.i && j >= stop.p) { if (j === stop.p && stop.start) turnStart(B, j); break; }
          const actions = round[j] || [];
          turnStart(B, j);
          for (const a of actions) applyAction(m, B, a);
          turnEnd(m, B, j, actions);
        }
      }
      return B;
    }
    function boardStats(m, B) {
      const s = Array.from({ length: m.P }, () => ({ bases: 0, units: 0, strength: 0, full: 0, strengthX: 0, fullX: 0, unitCoin: 0, types: new Map() }));
      for (let i = 0; i < B.N; i++) {
        const o = B.owner[i];
        if (o >= 0 && o < m.P && m.coords[i].isPlayer) s[o].bases++;
        const p = B.up[i];
        if (!B.has(i) || p == null || p < 0 || p >= m.P) continue;
        const u = m.units.get(B.uid[i]);
        s[p].units++;
        s[p].types.set(B.uid[i], (s[p].types.get(B.uid[i]) || 0) + 1);
        if (u && u.health) {
          const val = Math.floor(u.coin * (B.uh[i] / u.health));
          s[p].strength += val; s[p].full += u.coin;
          if (!u.econ) { s[p].strengthX += val; s[p].fullX += u.coin; }
          const tu = u.tile.get(m.coords[i].tileId);
          if (tu && tu.coin) s[p].unitCoin += Math.floor(tu.coin * B.uh[i] / u.health);
        }
      }
      for (const x of s) x.income = (m.coinTurn || 0) + (m.coinBase || 0) * x.bases + x.unitCoin;
      for (const x of s) { x.health = x.full > 0 ? x.strength / x.full : null; x.healthX = x.fullX > 0 ? x.strengthX / x.fullX : null; }
      return s;
    }
    // Baseline, by settings.since:
    //   'mine'  = right after my own last turn ended (spectators: as 'round')
    //   'round' = the same point one round ago: the start of the active player's
    //             turn in the previous round (finished game: end of the round before the last)
    // who: { p, kind } for the caption. Cached until the log or the setting changes.
    let baseKey = null, baseVal = null;
    function baseline() {
      const m = safe(readLog, null);
      if (!m) { baseVal = { why: 'no log' }; return baseVal; }
      const R = m.turn.length, me = meIndex();
      const mode = settings.since === 'mine' && me >= 0 ? 'mine' : 'round';
      let n = 0;
      for (const r of m.turn) for (const p of r || []) n += (p || []).length;
      const key = [R, m.active, m.finished, n, mode, me].join(':');
      if (key === baseKey && baseVal) return baseVal;
      baseKey = key;
      let stop, who;
      if (mode === 'mine') {
        // my last finished turn: this round if I've played already, else the round before
        const i = m.finished || m.active > me ? R - 1 : R - 2;
        stop = { i, p: me + 1 };
        who = { p: me, kind: 'mine', round: i + 1 };
      } else if (m.finished) { stop = { i: R - 1, p: 0 }; who = { p: -1, kind: 'end', round: R - 1 }; }
      else { stop = { i: R - 2, p: Math.max(0, m.active), start: true }; who = { p: Math.max(0, m.active), kind: 'round', round: R - 1 }; }
      if (stop.i < 0 || R < 2 && mode === 'round') { baseVal = { why: 'round 1', round: R, mode }; return baseVal; }
      const names = A.players().map((p) => get(p, 'username') || '?');
      const label = who.kind === 'mine' ? `the end of your turn in round ${who.round}` : who.kind === 'end' ? `the end of round ${who.round}`
        : who.p === me ? `the start of your turn in round ${who.round}` : `round ${who.round}, when ${names[who.p]} was to move`;
      const t0 = performance.now();
      const stats = boardStats(m, replayUntil(m, stop));
      baseVal = { stats, label, who, mode, round: R, stop, ms: Math.round(performance.now() - t0) };
      return baseVal;
    }

    // ---- history: every player's stats after every turn, and the big events ----
    // One replay of the whole log with bookkeeping on (damage dealt / lost per
    // tile, bases taken). steps[0] = the start; then one step after each
    // finished turn: { round (1-based), p, x, stats[], hits, caps }. x is the
    // position on the time axis in rounds: round r starts at r - 1, a turn ends
    // at (round - 1) + (p + 1) / P. Cached until the log changes. The live board
    // (with staged moves) is added as the last point when drawing.
    let histKey = null, histVal = null;
    function history() {
      const m = safe(readLog, null);
      if (!m) return null;
      let n = 0;
      for (const r of m.turn) for (const p of r || []) n += (p || []).length;
      const key = [m.turn.length, m.active, m.finished, n].join(':');
      if (key === histKey && histVal) return histVal;
      const t0 = performance.now();
      const B = makeBoard(m), P = m.P, R = m.turn.length;
      B.lost = new Float64Array(P);
      const quits = quitPoints(m);
      const snap = (k, round, p) => {
        const st = boardStats(m, B);
        st.forEach((x, j) => {
          x.lost = Math.round(B.lost[j]);
          const q = quits[j];
          const gone = !!(q && round != null && (round - 1 > q[0] || (round - 1 === q[0] && p >= q[1])));
          x.out = (k > 0 && x.bases === 0 && x.units === 0) || gone;
          delete x.types;
        });
        return st;
      };
      const steps = [{ round: 0, p: null, x: 0, stats: snap(0, null, null) }];
      for (let i = 0; i < R; i++) {
        const round = m.turn[i] || [];
        for (let j = 0; j < round.length && j < P; j++) {
          // only finished turns: the turn being played now shows as "now"
          if (!m.finished && i === R - 1 && j >= m.active) break;
          const actions = round[j] || [];
          B.hits = new Map(); B.caps = [];
          turnStart(B, j);
          for (const a of actions) applyAction(m, B, a);
          turnEnd(m, B, j, actions);
          steps.push({ round: i + 1, p: j, x: i + (j + 1) / P, stats: snap(steps.length, i + 1, j), hits: B.hits, caps: B.caps });
        }
      }
      B.hits = null; B.caps = null;
      if (m.finished && steps.length > 1) steps[steps.length - 1].stats.forEach((x, j) => { if (m.players[j].defeated) x.out = true; });
      const events = eventsOf(m, steps);
      histVal = { steps, events, P, R, finished: m.finished, active: m.active, ms: Math.round(performance.now() - t0) };
      histKey = key;
      return histVal;
    }
    // a player the game marks as defeated left after their last action (the log has
    // no "concede"): [round index, player index] from then on, else null
    function quitPoints(m) {
      return m.players.map((pl, j) => {
        if (!pl.defeated) return null;
        let lastI = -1;
        m.turn.forEach((r, i) => { const a = (r || [])[j]; if (a && a.some((x) => norm(x))) lastI = i; });
        return [lastI + 1, j];
      });
    }
    // neighbours of each tile (W, E, NW, NE, SW, SE; undefined off the map)
    let nbCache = null;
    function neighbours(m) {
      if (nbCache && nbCache.n === m.coords.length) return nbCache.nb;
      const at = new Map(m.coords.map((c, i) => [c.x + ',' + c.y, i]));
      const nb = m.coords.map((c) => { const o = c.y % 2 ? 0 : -1;
        return [[c.x - 1, c.y], [c.x + 1, c.y], [c.x + o, c.y - 1], [c.x + o + 1, c.y - 1], [c.x + o, c.y + 1], [c.x + o + 1, c.y + 1]].map(([x, y]) => at.get(x + ',' + y)); });
      nbCache = { n: m.coords.length, nb };
      return nb;
    }
    // Events, the same rules as Time-lapse:
    //   fight    the biggest areas of hit tiles in the match (tiles up to 2 apart
    //            grouped, attackers included), about one per 8 rounds, 2+ rounds apart,
    //            worth 2+ typical units and 1.5x a typical skirmish
    //   loss     a player's army a quarter smaller than one round before, by real losses
    //   capture  a player takes 3+ bases (or 3% of all) within two rounds
    //   out      a player gave up / was eliminated
    //   won      the winner(s) of a finished game
    const EVENT_RANK = { won: 0, out: 1, fight: 2, capture: 3, loss: 4 };
    function eventsOf(m, steps) {
      const P = m.P, K = steps.length, events = [];
      // the yardstick: the median cost of the units fielded in this match (start +
      // builds), so small matches get events too (Time-lapse: all units of the rules)
      const ids = rowsOf(m.initial).filter((r) => r.unitPlayer != null).map((r) => r.unitId);
      for (const r of m.turn) for (const pl of r || []) for (const a of pl || []) { const x = norm(a); if (x && x[0] === 'b') ids.push(x[3]); }
      const costs = ids.map((id) => (m.units.get(id) || {}).coin || 0).filter((c) => c > 0).sort((a, b) => a - b);
      const ref = costs.length ? costs[Math.floor(costs.length / 2)] : 1;
      const nb = neighbours(m), areas = [];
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
              for (const b2 of [a].concat(nb[a])) if (b2 != null && hits.has(b2) && !seen.has(b2)) { seen.add(b2); q.push(b2); }
            }
          }
          let v = 0;
          const dealt = new Array(P).fill(0), lost = new Array(P).fill(0);
          for (const t of area) { const h = hits.get(t); v += h.v; h.dealt.forEach((x, j) => { dealt[j] += x; }); h.lost.forEach((x, j) => { lost[j] += x; }); }
          areas.push({ k, v, area, dealt, lost });
        }
      }
      if (areas.length) {
        // big = at least 2 typical units' worth and 1.5x a typical skirmish of this match
        const vs = areas.map((a) => a.v).sort((a, b) => a - b), typical = vs[Math.floor(vs.length / 2)], picked = [];
        for (const a of areas.slice().sort((x, y) => y.v - x.v)) {
          if (picked.length >= Math.max(3, Math.round(m.turn.length / 8))) break;
          if (a.v < 2 * ref || a.v < 1.5 * typical || picked.some((p) => Math.abs(steps[p.k].round - steps[a.k].round) < 2)) continue;
          picked.push(a);
          const who = a.dealt.map((v, j) => [v + a.lost[j], j]).filter((x) => x[0] > 0).sort((x, y) => y[0] - x[0]).slice(0, 2).map((x) => x[1]);
          events.push({ k: a.k, type: 'fight', players: who, tiles: a.area, value: Math.round(a.v) });
        }
      }
      // heavy losses: a quarter of the army gone since one round before, by real losses
      const prevOf = (k) => { const r = steps[k].round, p = steps[k].p;
        for (let j = k - 1; j >= 0; j--) { const sj = steps[j]; if (sj.round < r - 1 || (sj.round === r - 1 && (sj.p == null || sj.p <= p))) return j; }
        return -1; };
      const lossUntil = new Array(P).fill(-1);
      for (let k = 1; k < K; k++) {
        const j0 = prevOf(k);
        if (j0 < 0) continue;
        for (let j = 0; j < P; j++) {
          const a = steps[j0].stats[j], b2 = steps[k].stats[j];
          if (steps[k].round <= lossUntil[j] || b2.out || a.strength < 4 * ref) continue;
          const drop = (a.strength - b2.strength) / a.strength;
          if (drop >= 0.25 && b2.lost - a.lost >= 2 * ref) {
            events.push({ k, type: 'loss', players: [j], share: drop, value: a.strength - b2.strength });
            lossUntil[j] = steps[k].round + 2;
          }
        }
      }
      // capture streaks: bases taken within this and the previous round
      const bases = m.coords.filter((c) => c.isPlayer).length, need = Math.max(3, Math.ceil(bases * 0.03));
      const win = Array.from({ length: P }, () => []), cool = new Array(P).fill(-1);
      for (let k = 1; k < K; k++) {
        const r = steps[k].round;
        for (const [t, p] of steps[k].caps || []) if (p >= 0 && p < P) win[p].push([r, t]);
        for (let j = 0; j < P; j++) {
          win[j] = win[j].filter((x) => x[0] >= r - 1);
          const fresh = win[j].filter((x) => x[0] > cool[j]);
          if (fresh.length >= need && r > cool[j] + 1) { events.push({ k, type: 'capture', players: [j], tiles: fresh.map((x) => x[1]), value: fresh.length }); cool[j] = r; win[j] = []; }
        }
      }
      // crossed out
      for (let k = 1; k < K; k++) steps[k].stats.forEach((x, j) => {
        if (!x.out || steps[k - 1].stats[j].out) return;
        events.push({ k, type: 'out', players: [j], gaveUp: !(x.bases === 0 && x.units === 0) });
      });
      // the winners of a finished game: the players not marked defeated
      if (m.finished && K > 1 && !m.players.some((p) => p.draw)) {
        const wn = m.players.map((p, i) => (p.defeated ? -1 : i)).filter((i) => i >= 0);
        if (wn.length && wn.length < P) events.push({ k: K - 1, type: 'won', players: wn });
      }
      events.sort((a, b) => a.k - b.k || EVENT_RANK[a.type] - EVENT_RANK[b.type]);
      return events;
    }
    // teams of a team game: [{ team, members: [player index] }], or null (no game
    // with at least one team of 2+); a player without a team is a team of their own
    function teams() {
      const by = new Map();
      A.players().forEach((pl, i) => {
        const t = get(pl, 'team'), k = t != null && t !== '' ? 't' + t : 'p' + i;
        if (!by.has(k)) by.set(k, { team: k[0] === 't' ? t : null, members: [] });
        by.get(k).members.push(i);
      });
      const list = [...by.values()];
      if (list.length < 2 || !list.some((x) => x.members.length > 1)) return null;
      return list.sort((a, b) => (a.team == null) - (b.team == null) || (+a.team - +b.team) || a.members[0] - b.members[0]);
    }

    // ---- style -----------------------------------------------------------
    function addStyle() {
      if (document.getElementById('ta-ps-style')) return;
      const s = document.createElement('style');
      s.id = 'ta-ps-style';
      s.textContent = `
        .ta-ps-btn { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; margin-left: 10px;
          vertical-align: middle; border: 1px solid #ced4da; border-radius: .25rem; background: #f8f9fa; color: #212529;
          font: 600 12px/1 inherit; font-family: inherit; text-transform: none; letter-spacing: normal; cursor: pointer; }
        .ta-ps-btn:hover { background: #e9ecef; }
        .ta-ps-btn.on { background: #212529; border-color: #212529; color: #fff; }
        .ta-ps-btn svg { width: 12px; height: 12px; }
        .ta-ps-tb { display: inline-flex !important; align-items: center; gap: 5px; font-weight: 600; }
        .ta-ps-tb.on, .ta-ps-mb.on { background: #212529 !important; border-color: #212529 !important; color: #fff !important; }
        .ta-ps-mb { color: #343a40; }
        .ta-ps-mb svg { display: block; margin: 0 auto; }
        #ta-ps-pop { position: fixed; z-index: 10050; background: #fff; color: #212529; border-radius: .5rem;
          box-shadow: 0 10px 32px rgba(0,0,0,.28), 0 0 0 1px rgba(0,0,0,.06); padding: 14px 16px 16px;
          font-size: 14px; max-height: calc(100vh - 16px); overflow: auto; box-sizing: border-box; }
        #ta-ps-pop .ta-ps-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
        #ta-ps-pop .ta-ps-head strong { font-size: 125%; }
        #ta-ps-pop .ta-ps-x { width: 30px; height: 30px; border: 0; border-radius: .25rem; background: #f1f3f5; color: #495057;
          display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
        #ta-ps-pop .ta-ps-x:hover { background: #e9ecef; color: #212529; }
        #ta-ps-pop h4 { margin: 16px 0 4px; font-size: 13px; font-weight: 700; color: #495057; }
        #ta-ps-pop table { border-collapse: collapse; width: 100%; }
        #ta-ps-pop th { padding: 5px 8px; font-size: 12px; font-weight: 700; color: #495057; text-align: right; white-space: nowrap; }
        #ta-ps-pop td { padding: 6px 8px; font-size: 14px; line-height: 1.4; text-align: right; white-space: nowrap; border-top: 1px solid #f1f3f5; font-variant-numeric: tabular-nums; }
        #ta-ps-pop th:first-child, #ta-ps-pop td:first-child { text-align: left; }
        #ta-ps-pop th img { vertical-align: -3px; margin-right: 3px; }
        #ta-ps-pop .ta-ps-name { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; }
        #ta-ps-pop .ta-ps-name i { width: 8px; height: 22px; border-radius: 2px; flex-shrink: 0; }
        #ta-ps-pop .ta-ps-name span { max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
        #ta-ps-pop tr.ta-ps-out { opacity: .5; }
        #ta-ps-pop tr.ta-ps-out .ta-ps-name span { text-decoration: line-through; }
        #ta-ps-pop .ta-ps-v { display: inline-block; padding: 1px 7px; border-radius: .25rem; }
        #ta-ps-pop .ta-ps-top { background: #212529; color: #fff; font-weight: 700; }
        #ta-ps-pop .ta-ps-max { color: #6c757d; }
        #ta-ps-pop .ta-ps-bar { display: inline-block; width: 100px; height: 9px; border-radius: 5px; overflow: hidden; vertical-align: middle; margin-right: 8px; }
                #ta-ps-pop .ta-ps-units th { padding: 0 2px 2px; text-align: center; }
        #ta-ps-pop .ta-ps-units th img { width: 34px; height: auto; display: block; margin: 0 auto; image-rendering: pixelated; }
        #ta-ps-pop .ta-ps-units td { text-align: center; padding: 5px 2px; }
        #ta-ps-pop .ta-ps-units td:first-child { text-align: left; padding: 5px 8px; }
        #ta-ps-pop .ta-ps-c { display: inline-block; min-width: 26px; padding: 1px 0; border-radius: .25rem; font-size: 14px; font-weight: 600; line-height: 1.4; }
        #ta-ps-pop .ta-ps-ud { display: block; font-size: 10px; font-weight: 700; line-height: 1; margin-top: 2px; }
        #ta-ps-pop .ta-ps-ud.up { color: #198754; }
        #ta-ps-pop .ta-ps-ud.dn { color: #c4302b; }
        #ta-ps-pop .ta-ps-c.zero { color: #adb5bd; font-weight: 400; }
        #ta-ps-pop .ta-ps-c.lead { background: #e9ecef; font-weight: 800; }
        #ta-ps-pop .ta-ps-none { color: #6c757d; }
        #ta-ps-pop .ta-ps-scroll { overflow-x: auto; }
        #ta-ps-pop .ta-ps-bar2 { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 0 0 8px; padding: 6px 8px;
          background: #f8f9fa; border: 1px solid #e9ecef; border-radius: .375rem; font-size: 12px; color: #495057; }
        #ta-ps-pop .ta-ps-lab { font-weight: 600; }
        #ta-ps-pop .ta-ps-lab .ta-ps-d { margin: 0 0 0 2px; font-size: 10px; vertical-align: 0; }
        #ta-ps-pop .ta-ps-who { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; background: #fff;
          border: 1px solid #dee2e6; font-weight: 600; color: #212529; }
        #ta-ps-pop .ta-ps-who i { width: 8px; height: 14px; border-radius: 2px; }
        #ta-ps-pop .ta-ps-who.off { color: #6c757d; font-weight: 400; }
        #ta-ps-pop .ta-ps-since { width: auto; display: inline-block; padding: 1px 26px 1px 8px; font-size: 12px; height: auto; }
        #ta-ps-pop .ta-ps-sw { display: inline-flex; align-items: center; gap: 5px; margin: 0 0 0 auto; cursor: pointer; white-space: nowrap; }
        #ta-ps-pop .ta-ps-info { width: 20px; height: 20px; border-radius: 50%; border: 1px solid #adb5bd; background: #fff; color: #495057;
          font: italic 700 12px/18px Georgia, serif; padding: 0; cursor: pointer; flex: none; }
        #ta-ps-pop .ta-ps-info:hover, #ta-ps-pop .ta-ps-info.on { background: #212529; border-color: #212529; color: #fff; }
        #ta-ps-pop .ta-ps-help { margin: -2px 0 10px; padding: 8px 12px; border: 1px solid #e9ecef; border-radius: .375rem; background: #fffdf4;
          font-size: 12.5px; line-height: 1.45; color: #343a40; max-width: 760px; }
        #ta-ps-pop .ta-ps-help p { margin: 0 0 6px; }
        #ta-ps-pop .ta-ps-help dl { margin: 0 0 6px; }
        #ta-ps-pop .ta-ps-help dt { font-weight: 700; margin-top: 4px; }
        #ta-ps-pop .ta-ps-help dt span { font-weight: 400; color: #6c757d; }
        #ta-ps-pop .ta-ps-help dd { margin: 0 0 0 12px; }
        #ta-ps-pop .ta-ps-help .ta-ps-eg { color: #6c757d; margin: 0; }
        #ta-ps-pop .ta-ps-sw { padding-left: 0; }
        #ta-ps-pop .ta-ps-sw input { margin: 0; cursor: pointer; float: none; }
        #ta-ps-pop .ta-ps-d { display: inline-block; margin-left: 4px; font-size: 11px; font-weight: 700; vertical-align: 1px; }
        #ta-ps-pop .ta-ps-d.up { color: #198754; }
        #ta-ps-pop .ta-ps-d.dn { color: #c4302b; }
        #ta-ps-pop .ta-ps-bar { position: relative; }
        #ta-ps-pop .ta-ps-bar b { position: absolute; top: 0; left: 0; height: 100%; }
        #ta-ps-pop .ta-ps-bar b.lost { background: repeating-linear-gradient(135deg, var(--c) 0 2px, transparent 2px 4px); opacity: .55; }
        #ta-ps-pop .ta-ps-crown { display: inline-flex; align-items: center; gap: 2px; margin-left: 6px; padding: 0 5px 0 3px; border-radius: 999px;
          background: #fff7d6; color: #5a4200; font-size: 11px; font-weight: 700; line-height: 18px; }
        #ta-ps-pop .ta-ps-crown svg { width: 13px; height: 13px; }
        #ta-ps-pop .ta-ps-crown.ta-ps-aw-heart { background: #fde6ec; color: #7a2440; }
        #ta-ps-pop .ta-ps-crown.ta-ps-aw-crown.ta-ps-aw-heart { background: linear-gradient(90deg, #fff7d6 0 18px, #fde6ec 18px); color: #5a2a2a; }
        #ta-ps-pop .ta-ps-crown .ta-ps-dot { display: inline-block; width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: .65; margin: 0 4px; }
        #ta-ps-pop .ta-ps-crown.ta-ps-aw-small { font-size: 10px; line-height: 16px; margin-left: 4px; padding: 0 4px 0 2px; }
        #ta-ps-pop .ta-ps-crown.ta-ps-aw-small svg { width: 11px; height: 11px; }
        #ta-ps-pop .ta-ps-crown.ta-ps-aw-small.ta-ps-aw-crown.ta-ps-aw-heart { background: linear-gradient(90deg, #fff7d6 0 14px, #fde6ec 14px); }
        #ta-ps-pop .ta-ps-crown svg { width: 14px; height: 14px; }
        #ta-ps-pop .ta-ps-legend { display: inline-flex; gap: 10px; margin-left: 10px; font-size: 11px; font-weight: 400; color: #6c757d; }
        #ta-ps-pop .ta-ps-legend span { display: inline-flex; align-items: center; gap: 3px; }
        #ta-ps-pop .ta-ps-legend svg { width: 12px; height: 12px; }
        #ta-ps-pop .ta-ps-name span { max-width: 150px; }
        #ta-ps-pop .ta-ps-units tr.ta-ps-cats th { font-size: 11px; font-weight: 700; color: #6c757d; text-transform: uppercase; letter-spacing: .05em;
          padding: 0 4px 2px; border-bottom: 2px solid #dee2e6; }
        #ta-ps-pop .ta-ps-units .sep { border-left: 2px solid #dee2e6; }
        #ta-ps-pop .ta-ps-units tfoot td { border-top: 1px solid #dee2e6; padding: 6px 2px 0; }
        #ta-ps-pop .ta-ps-donut { width: 26px; height: 26px; display: block; margin: 0 auto; }
        #ta-ps-pop .ta-ps-hl { display: flex; align-items: center; gap: 14px; }
        #ta-ps-pop .ta-ps-tabs { display: inline-flex; gap: 2px; padding: 3px; background: #f1f3f5; border-radius: 999px; }
        #ta-ps-pop .ta-ps-tabs button { border: 0; background: transparent; color: #495057; font: inherit; font-size: 13px; font-weight: 600; padding: 3px 12px; border-radius: 999px; cursor: pointer; }
        #ta-ps-pop .ta-ps-tabs button.on { background: #212529; color: #fff; }
        #ta-ps-pop .ta-ps-seg { display: inline-flex; border: 1px solid #ced4da; border-radius: .375rem; overflow: hidden; background: #fff; }
        #ta-ps-pop .ta-ps-seg button { border: 0; border-left: 1px solid #ced4da; background: #fff; color: #495057; font: inherit; font-size: 12px; font-weight: 600; padding: 2px 9px; cursor: pointer; }
        #ta-ps-pop .ta-ps-seg button:first-child { border-left: 0; }
        #ta-ps-pop .ta-ps-seg button.on { background: #212529; color: #fff; }
        #ta-ps-pop .ta-ps-seg button:disabled { color: #adb5bd; cursor: default; }
        #ta-ps-pop .ta-ps-chart { position: relative; width: 760px; max-width: 100%; }
        #ta-ps-pop .ta-ps-svg { display: block; width: 100%; height: auto; }
        #ta-ps-pop .ta-ps-svg text { font-family: inherit; }
        #ta-ps-pop .ta-ps-ev { cursor: pointer; outline: none; }
        #ta-ps-pop .ta-ps-ev:focus circle, #ta-ps-pop .ta-ps-ev:hover circle { stroke-width: 2.2; }
        #ta-ps-pop .ta-ps-card { position: absolute; z-index: 2; min-width: 180px; max-width: 300px; padding: 7px 10px; background: #fff; border: 1px solid #dee2e6;
          border-radius: .375rem; box-shadow: 0 4px 14px rgba(0,0,0,.14); font-size: 12px; line-height: 1.6; pointer-events: none; }
        #ta-ps-pop .ta-ps-ch { font-weight: 700; color: #495057; margin-bottom: 2px; }
        #ta-ps-pop .ta-ps-cr { display: flex; justify-content: space-between; gap: 14px; white-space: nowrap; }
        #ta-ps-pop .ta-ps-cr i { display: inline-block; width: 8px; height: 10px; border-radius: 2px; margin-right: 6px; }
        #ta-ps-pop .ta-ps-cr b { font-variant-numeric: tabular-nums; }
        #ta-ps-pop .ta-ps-cr em { font-style: normal; font-size: 10px; margin-left: 4px; }
        #ta-ps-pop .ta-ps-cr em.up { color: #198754; }
        #ta-ps-pop .ta-ps-cr em.dn { color: #c4302b; }
        #ta-ps-pop .ta-ps-legend2 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin-top: 6px; font-size: 12px; color: #495057; }
        #ta-ps-pop .ta-ps-legend2 span { display: inline-flex; align-items: center; gap: 4px; }
        #ta-ps-pop .ta-ps-legend2 .ta-ps-hint { color: #6c757d; }
        #ta-ps-pop tr.ta-ps-trow td { background: #f8f9fa; border-top: 2px solid #dee2e6; }
        #ta-ps-pop tr.ta-ps-mrow td { font-size: 13px; }
        #ta-ps-pop tr.ta-ps-mrow td:first-child { padding-left: 30px; }
        #ta-ps-pop .ta-ps-team { display: inline-flex; align-items: center; gap: 8px; border: 0; background: none; padding: 0; font: inherit; font-weight: 700; color: #212529; cursor: pointer; }
        #ta-ps-pop .ta-ps-team small { font-weight: 400; color: #6c757d; font-size: 12px; }
        #ta-ps-pop .ta-ps-stripes { display: inline-flex; gap: 2px; }
        #ta-ps-pop .ta-ps-stripes i { width: 5px; height: 22px; border-radius: 2px; }
        #ta-ps-pop .ta-ps-chk { display: inline-flex; align-items: center; gap: 6px; margin: 0; cursor: pointer; white-space: nowrap; font-weight: 600; color: #495057; }
        #ta-ps-pop .ta-ps-chk input { appearance: none; -webkit-appearance: none; width: 15px; height: 15px; margin: 0; flex-shrink: 0; cursor: pointer;
          border: 1.5px solid #adb5bd; border-radius: 4px; background: #fff center / 11px no-repeat; transition: background-color .12s, border-color .12s; }
        #ta-ps-pop .ta-ps-chk input:hover { border-color: #495057; }
        #ta-ps-pop .ta-ps-chk input:checked { background-color: #212529; border-color: #212529;
          background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.2L5 8.6L9.5 3.6' stroke='white' stroke-width='1.9' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
        #ta-ps-pop .ta-ps-chk input:focus-visible, #ta-ps-pop .ta-ps-range:focus-visible { outline: 2px solid #868e96; outline-offset: 2px; }
        #ta-ps-pop .ta-ps-chk input:checked + span { color: #212529; }
        #ta-ps-pop .ta-ps-range { -webkit-appearance: none; appearance: none; width: 96px; height: 18px; margin: 0; background: transparent; cursor: pointer; }
        #ta-ps-pop .ta-ps-range::-webkit-slider-runnable-track { height: 4px; border-radius: 2px;
          background: linear-gradient(#212529, #212529) 0 / var(--p, 0%) 100% no-repeat, radial-gradient(circle, #adb5bd 1.5px, transparent 2px) -1px 50% / 25% 4px repeat-x, #dee2e6; }
        #ta-ps-pop .ta-ps-range::-moz-range-track { height: 4px; border-radius: 2px; background: #dee2e6; }
        #ta-ps-pop .ta-ps-range::-moz-range-progress { height: 4px; border-radius: 2px; background: #212529; }
        #ta-ps-pop .ta-ps-range::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -5px; border-radius: 50%;
          background: #212529; border: 2px solid #fff; box-shadow: 0 0 0 1px #212529; }
        #ta-ps-pop .ta-ps-range::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: #212529; border: 2px solid #fff; box-shadow: 0 0 0 1px #212529; }
        #ta-ps-pop .ta-ps-spanv { display: inline-block; min-width: 1ch; color: #212529; font-variant-numeric: tabular-nums; }
        #ta-ps-pop .ta-ps-right { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; }
        #ta-ps-pop .ta-ps-unit { color: #6c757d; }
        #ta-ps-pop .ta-ps-break { flex-basis: 100%; height: 0; }
        #ta-ps-pop .ta-ps-grp { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
        #ta-ps-pop .ta-ps-unzoom { border: 1px solid #4dabf7; background: #e7f5ff; color: #1864ab; border-radius: 999px; font: inherit; font-size: 12px; font-weight: 600; padding: 1px 10px; cursor: pointer; }
        #ta-ps-pop .ta-ps-hit { cursor: crosshair; }
        #ta-ps-pop .ta-ps-yaxis { cursor: ns-resize; }
        #ta-ps-pop .ta-ps-crs { color: #6c757d; font-size: 11px; }
        #ta-ps-pop .ta-ps-evc + .ta-ps-evc { margin-top: 4px; padding-top: 4px; border-top: 1px solid #f1f3f5; }
      `;
      (document.head || document.documentElement).appendChild(s);
    }

    const colours = (p) => safe(() => g.getPlayerColor(p).hex, null) || { darker: '#555', lighter: '#999', lightest: '#ddd', normal: '#777' };
    const listEl = () => document.getElementById('game-player');
    let last = [];

    function decorate() {
      if (!listEl()) return;
      last = compute();
      placeButton();
      if (pop) renderPop();
    }

    // ---- the Stats button, next to the side bar toggle ---------------------------
    // classic: the "Toggle Side Bar" button above the map; beta: the column of panel
    // buttons beside the map (Players, Chat, ...); else next to the "Players" heading
    let btn = null, pop = null, btnWhere = null;
    const BARS = (w2) => `<svg viewBox="0 0 12 12" width="${w2}" height="${w2}" aria-hidden="true"><path d="M1.5 11V6M4.5 11V2M7.5 11V5M10.5 11V8" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`;
    function heading() {
      for (let el = listEl(), up = 0; el && up < 4; el = el.parentElement, up++) {
        for (let p = el.previousElementSibling; p; p = p.previousElementSibling) {
          const h = [p, ...p.querySelectorAll('h1,h2,h3,h4,strong,b')].find((x) => x.childElementCount === 0 && x.textContent.trim().toLowerCase() === 'players');
          if (h) return h;
        }
      }
      return null;
    }
    function placeButton() {
      if (btn && btn.isConnected) return;
      addStyle();
      const b2 = document.createElement('button');
      b2.type = 'button';
      b2.title = 'Player stats: compare all players';
      b2.setAttribute('aria-label', 'Player stats');
      b2.setAttribute('aria-expanded', pop ? 'true' : 'false');
      b2.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (pop) closePop(); else openPop(); });
      const toggle = A.name === 'classic' ? document.querySelector('button[onclick*="toggleSidePanel"], button[title="Toggle Side Bar"]') : null;
      const menu = A.name === 'beta' ? document.getElementById('game-menu') : null;
      if (toggle) {
        b2.className = 'btn btn-sm border mb-2 ms-1 ta-ps-tb' + (pop ? ' on' : '');
        b2.innerHTML = BARS(14) + '<span>Stats</span>';
        toggle.insertAdjacentElement('afterend', b2);
        btnWhere = 'below';
      } else if (menu) {
        b2.className = 'mb-2 px-3 btn bg-light border d-block pe-auto ta-ps-mb' + (pop ? ' on' : '');
        b2.innerHTML = BARS(32);
        const after = menu.querySelector('[data-panel-type="player"]');
        if (after) after.insertAdjacentElement('afterend', b2); else menu.insertBefore(b2, menu.firstChild);
        btnWhere = 'right';
      } else {
        const h = heading();
        if (!h) return;
        b2.className = 'ta-ps-btn' + (pop ? ' on' : '');
        b2.innerHTML = BARS(12) + 'Stats';
        h.appendChild(b2);
        btnWhere = 'panel';
      }
      btn = b2;
    }

    // ---- the scoreboard popup ------------------------------------------------------
    function openPop() {
      addStyle();
      pop = document.createElement('div');
      pop.id = 'ta-ps-pop';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Player stats');
      document.body.appendChild(pop);
      if (btn) { btn.classList.add('on'); btn.setAttribute('aria-expanded', 'true'); }
      last = compute();
      renderPop();
    }
    function closePop() {
      if (pop) pop.remove();
      pop = null;
      if (btn) { btn.classList.remove('on'); btn.setAttribute('aria-expanded', 'false'); }
    }
    // the game's own little icons: bases / units from the first stats bar (greyed), army strength as is
    function headIcon(i) {
      const img = safe(() => listEl().querySelectorAll('ul.list-group > li .row > div')[i].querySelector('img'), null);
      if (!img) return '';
      const grey = i < 2 ? 'filter: grayscale(1) brightness(.8);' : '';
      return `<img class="img-pixelated" src="${img.src}" alt="" style="width:${i === 2 ? 14 : 16}px;${grey}">`;
    }
    const typeKey = (u) => {
      const t = isEcon(u) ? 8 : TYPE_ORDER.indexOf(get(u, 'type')), wt = WEIGHT_ORDER.indexOf(get(u, 'weight'));
      return [t < 0 ? 9 : t, wt < 0 ? 9 : wt, get(u, 'coin') || 0];
    };
    // the group a unit type is shown in: miners (economy units) apart from land
    const groupOf = (u) => (isEcon(u) ? (/miner/i.test(get(u, 'title') || '') ? 'Miners' : 'Income') : get(u, 'type') || 'Other');
    const lum = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
    const rgba = (hex, a) => { const n = parseInt(String(hex).replace('#', ''), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a.toFixed(2)})`; };
    // ▲ +2,350 / ▼ −600; nothing for no change or no baseline
    const delta = (d, what) => {
      if (d == null || !d) return '';
      const up = d > 0, txt = (up ? '+' : '−') + num(Math.abs(d));
      return `<span class="ta-ps-d ${up ? 'up' : 'dn'}" title="${txt} ${what} since ${esc(base && base.label || '')}">${up ? '▲' : '▼'}${num(Math.abs(d))}</span>`;
    };
    const CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 19L1 7.5L7 12L12 3.5L17 12L23 7.5L21.5 19Z M2.5 20.5H21.5V23H2.5Z" fill="#f6c21c" stroke="#5a4200" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5H19V6.5H22.5C22.5 10 20.5 12 17.6 12.4C16.6 14.6 14.8 16 13.2 16.3V19H17V22.5H7V19H10.8V16.3C9.2 16 7.4 14.6 6.4 12.4C3.5 12 1.5 10 1.5 6.5H5Z M5 8.3H3.4C3.6 9.7 4.4 10.5 5.6 10.8 5.3 10 5.1 9.2 5 8.3Z M19 8.3C18.9 9.2 18.7 10 18.4 10.8 19.6 10.5 20.4 9.7 20.6 8.3Z" fill="#f2a7bb" stroke="#7a2440" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 12.6C9.6 10.9 8.4 9.7 8.4 8.2 8.4 7 9.3 6.2 10.3 6.2 11 6.2 11.6 6.6 12 7.2 12.4 6.6 13 6.2 13.7 6.2 14.7 6.2 15.6 7 15.6 8.2 15.6 9.7 14.4 10.9 12 12.6Z" fill="#d6336c"/></svg>';
    const COIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#f6c21c" stroke="#5a4200" stroke-width="1.6"/><circle cx="12" cy="12" r="6.5" fill="none" stroke="#b8860b" stroke-width="1.3"/><path d="M12 8.2V15.8M10 9.8H13.4C14.3 9.8 14.3 12 13.4 12H10.6C9.7 12 9.7 14.2 10.6 14.2H14" stroke="#5a4200" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>';
    const AWARD = { crown: CROWN, heart: HEART, coin: COIN };
    // a ring split by player shares (SVG; one circle per slice, drawn with dash offsets)
    function donut(parts) {
      const tot = parts.reduce((t, p) => t + p.n, 0);
      if (!tot) return '';
      const R = 10, C = 2 * Math.PI * R;
      let acc = 0, s = '';
      for (const p of parts) {
        if (!p.n) continue;
        const len = C * p.n / tot;
        s += `<circle r="${R}" cx="14" cy="14" fill="none" stroke="${p.col}" stroke-width="6" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 14 14)"/>`;
        acc += len;
      }
      const tip = parts.filter((p) => p.n).sort((a, b) => b.n - a.n).map((p) => `${p.name} ${num(p.n)} (${Math.round(100 * p.n / tot)}%)`).join('\n');
      return `<svg class="ta-ps-donut" viewBox="0 0 28 28" role="img" aria-label="${esc(tip)}"><title>${esc(tip)}</title>${s}</svg>`;
    }
    // an on / off checkbox in the popup's colours (dark when on, like the selected buttons)
    const toggle = (k, label, tip) => `<label class="ta-ps-chk" title="${esc(tip)}"><input type="checkbox" data-set="${k}"${settings[k] ? ' checked' : ''}><span>${label}</span></label>`;
    let base = null, infoOpen = false;
    const folded = new Set(); // team rows folded in (by team key)
    // ---- the History tab: a chart of one stat over the match, events under it ----
    const EV_COL = { fight: '#e8590c' };
    const EV_PATH = {
      fight: { d: 'M4 4L15 15 M20 4L9 15 M12.5 17.5L17.5 12.5 M6.5 12.5L11.5 17.5 M15.5 15.5L20 20 M8.5 15.5L4 20', stroke: 2.6 },
      loss: { d: 'M9 2.5H15V11.5H20.5L12 21.5L3.5 11.5H9Z' },
      capture: { d: 'M4.5 12.5L12 5L19.5 12.5 M4.5 20L12 12.5L19.5 20', stroke: 3 },
      flag: { d: 'M4.5 2H7V22.5H4.5Z M7 3H20L16.5 8L20 13H7Z' },
      skull: { d: 'M12 1.5C6.5 1.5 3 5.3 3 10C3 13.1 4.6 15.4 7 16.5V21.5H17V16.5C19.4 15.4 21 13.1 21 10C21 5.3 17.5 1.5 12 1.5Z M8.5 8A2.4 2.4 0 1 0 8.51 8Z M15.5 8A2.4 2.4 0 1 0 15.51 8Z', even: true },
      crown: { d: 'M2.5 19L1 7.5L7 12L12 3.5L17 12L23 7.5L21.5 19Z M2.5 20.5H21.5V23H2.5Z', fill: '#f6c21c', edge: '#5a4200' },
    };
    const evIconKey = (e) => (e.type === 'out' ? (e.gaveUp ? 'flag' : 'skull') : e.type === 'won' ? 'crown' : e.type);
    // an event icon (24-unit path) of `size` px centred on cx, cy
    function evIcon(key, col, cx, cy, size) {
      const ic = EV_PATH[key], k = size / 24;
      const body = ic.fill ? `<path d="${ic.d}" fill="${ic.fill}" stroke="${ic.edge}" stroke-width="2" stroke-linejoin="round"/>`
        : ic.stroke ? `<path d="${ic.d}" fill="none" stroke="${col}" stroke-width="${ic.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
          : `<path d="${ic.d}" fill="${col}"${ic.even ? ' fill-rule="evenodd"' : ''}/>`;
      return `<g transform="translate(${(cx - size / 2).toFixed(1)},${(cy - size / 2).toFixed(1)}) scale(${k.toFixed(4)})">${body}</g>`;
    }
    const METRIC = {
      strength: { label: 'Strength', tip: 'Army strength (cost × health left)' },
      units: { label: 'Units', tip: 'Units on the board' },
      bases: { label: 'Bases', tip: 'Bases owned' },
      income: { label: 'Income', tip: 'Coins per turn (the game\'s rule)' },
      health: { label: 'Health', tip: 'Army strength / strength at full health', pct: true },
    };
    let hist = null, histHover = -1;
    // what the chart shows: points (x, per entity value) and entities (players or teams)
    function histModel(tm) {
      const H = safe(history, null);
      if (!H) return { why: 'log' };
      const metric = METRIC[settings.hMetric] ? settings.hMetric : 'strength';
      const shares = settings.hView === 'shares' && !METRIC[metric].pct;
      const growth = settings.hView === 'growth';
      const P = H.P, all = last;
      // per round: the start and the end of each finished round; per turn: every turn
      let pts = H.steps.filter((st, k) => settings.hBy === 'turn' || k === 0 || st.p === P - 1).map((st) => ({ x: st.x, stats: st.stats, step: st }));
      const nowX = H.finished ? H.steps[H.steps.length - 1].x : (H.R - 1) + Math.max(0, H.active) / P;
      while (pts.length && pts[pts.length - 1].x >= nowX - 1e-9) pts.pop();
      pts.push({ x: nowX, stats: all, now: true });
      if (pts.length < 2) return { why: 'round 1' };
      const SK = settings.miners ? 'strength' : 'strengthX', FK = settings.miners ? 'full' : 'fullX';
      const groups = tm && settings.group !== 'players' ? tm.map((t) => ({ members: t.members, name: t.team != null ? 'Team ' + t.team : nameOfP(t.members[0]) }))
        : all.map((s, i) => ({ members: [i], name: nameOfP(i) }));
      const me = meIndex();
      const ents = groups.map((gr) => {
        const c = colours(all[gr.members[0]].player);
        const raw = pts.map((pt) => {
          let a = 0, f = 0;
          for (const i of gr.members) { const x = pt.stats[i] || {}; a += metric === 'health' ? x[SK] || 0 : metric === 'strength' ? x[SK] || 0 : x[metric] || 0; f += x[FK] || 0; }
          return metric === 'health' ? (f > 0 ? Math.round(100 * a / f) : null) : a;
        });
        return { name: gr.name, members: gr.members, col: c.darker, fill: c.normal, me: gr.members.indexOf(me) !== -1, raw };
      });
      if (shares) {
        const tot = pts.map((_, k) => ents.reduce((t, e) => t + Math.max(0, e.raw[k] || 0), 0));
        for (const e of ents) e.val = e.raw.map((v, k) => (tot[k] ? Math.max(0, v || 0) / tot[k] : 0));
      } else if (growth) {
        // the change from `span` rounds back to this point, in % of that value (health: in
        // percentage points); a longer span = growth over a longer stretch, so one lucky or
        // bad turn swings it less
        for (const e of ents) {
          const span = Math.max(1, Math.min(5, +settings.hSpan || 1));
          // the point `span` rounds back: per round the point that many before; per turn
          // (v0.8.8) the same moment `span` rounds earlier, so every turn compares with
          // whole rounds and the slider means rounds in both
          const backIdx = (k) => {
            if (settings.hBy !== 'turn') return k >= span ? k - span : -1;
            const tx = pts[k].x - span + 1e-6;
            let j = k;
            while (j > 0 && pts[j].x > tx) j--;
            return pts[j].x <= tx ? j : -1;
          };
          // option "hide tiny armies": growth from a tiny value says little (1 soldier lost of 2 =
          // −50%), so measure only from values of at least 5% of this one's own peak in the game
          const floor = !settings.hTiny || METRIC[metric].pct ? -Infinity : 0.05 * Math.max(0, ...e.raw.map((v) => v || 0));
          e.val = e.raw.map((v, k) => {
            const j = backIdx(k);
            const b0 = j >= 0 ? e.raw[j] : null;
            if (v == null || b0 == null || b0 < floor) return null;
            if (METRIC[metric].pct) return v - b0;
            return b0 > 0 ? 100 * (v - b0) / b0 : null;
          });
        }
      } else for (const e of ents) e.val = e.raw;
      // forecast (lines only): the next FC rounds at the recent speed. The speed = the
      // change per round over the last 4 rounds; the band = the slowest and the fastest
      // of those rounds kept up (never below 0, health never above 100)
      const fc = settings.hForecast && !shares && !growth;
      if (fc) {
        const rk = pts.map((pt, k) => k).filter((k) => k === 0 || pts[k].now || (pts[k].step && pts[k].step.p === P - 1));
        const cap = METRIC[metric].pct ? 100 : Infinity;
        for (const e of ents) {
          const v = rk.map((k) => e.val[k]);
          const last4 = [];
          for (let k = v.length - 1; k > 0 && last4.length < 4; k--) {
            if (v[k] == null || v[k - 1] == null) break;
            const dx = pts[rk[k]].x - pts[rk[k - 1]].x;
            if (dx > 0.01) last4.push((v[k] - v[k - 1]) / dx);
          }
          const v0 = e.val[e.val.length - 1];
          if (last4.length < 2 || v0 == null || e.members.every((i) => all[i].out)) continue;
          const mean = last4.reduce((a, b) => a + b, 0) / last4.length, lo = Math.min(...last4), hi = Math.max(...last4);
          const at = (t, d) => Math.max(0, Math.min(cap, v0 + d * t));
          e.fc = { speed: mean, lo, hi, n: last4.length, pts: Array.from({ length: FC + 1 }, (_, t) => ({ x: nowX + t, mid: at(t, mean), lo: at(t, lo), hi: at(t, hi) })) };
        }
      }
      return { H, pts, ents, metric, shares, growth, fc, nowX };
    }
    const nameOfP = (i) => (last[i] ? get(last[i].player, 'username') || '?' : '?');
    const evText = (e) => {
      const n = e.players.map(nameOfP);
      if (e.type === 'fight') return `Big fight: ${n.length > 1 ? n[0] + ' vs ' + n[1] : n[0] || ''} · ${num(e.value)} army value destroyed`;
      if (e.type === 'loss') return `${n[0]} lost ${Math.round(e.share * 100)}% of the army (−${num(e.value)})`;
      if (e.type === 'capture') return `${n[0]} took ${e.value} bases in two rounds`;
      if (e.type === 'out') return e.gaveUp ? `${n[0]} gave up` : `${n[0]} was eliminated`;
      if (e.type === 'won') return `${n.join(' & ')} won`;
      return '';
    };
    const evColour = (e) => EV_COL[e.type] || (last[e.players[0]] ? colours(last[e.players[0]].player).darker : '#495057');
    const W_H = 760, PL = 48, PR = 132, PT = 12, CH_H = 250, LANE = 26, FC = 3;
    let zoom = null; // { x0, x1 } in rounds, while the popup is open
    let yzoom = 1;   // the y axis magnified (drag up / down or the wheel over the chart), 1 = everything shows
    let wheelAcc = 0, wheelAt = 0;
    function histHtml(tm) {
      const M = histModel(tm);
      hist = M.why ? null : M;
      const seg = (k, opts, cur, dis) => `<div class="ta-ps-seg" role="group">` + opts.map(([v, lab, tip]) =>
        `<button type="button" data-k="${k}" data-v="${v}" class="${v === cur ? 'on' : ''}"${tip ? ` title="${esc(tip)}"` : ''}${dis && dis(v) ? ' disabled' : ''}>${lab}</button>`).join('') + '</div>';
      const metric = METRIC[settings.hMetric] ? settings.hMetric : 'strength';
      const unit = settings.hBy === 'turn' ? 'turns' : 'rounds';
      let h = `<div class="ta-ps-bar2"><span class="ta-ps-lab">Show</span>` +
        seg('hMetric', Object.keys(METRIC).map((k) => [k, METRIC[k].label, METRIC[k].tip]), metric) +
        seg('hView', [['lines', 'Lines', 'One line per player'], ['shares', 'Shares', 'Each player\'s share of the total'],
          ['growth', 'Growth %', 'How much each one grew or shrank from one point to the next, in % (health: in points)']],
          settings.hView === 'growth' ? 'growth' : settings.hView === 'shares' && !METRIC[metric].pct ? 'shares' : 'lines', (v) => v === 'shares' && METRIC[metric].pct) +
        seg('hBy', [['round', 'per round', 'A point at the start of every round'], ['turn', 'per turn', 'A point after every player\'s turn']], settings.hBy === 'turn' ? 'turn' : 'round') +
        '<span class="ta-ps-break"></span>' +
        (tm ? seg('group', [['teams', 'teams'], ['players', 'players']], settings.group === 'players' ? 'players' : 'teams') : '') +
        (settings.hView === 'growth' ? `<span class="ta-ps-grp"><span class="ta-ps-lab" title="Growth from that many points back to each point">Δ over</span>` +
            `<input type="range" class="ta-ps-range" min="1" max="5" step="1" value="${Math.max(1, Math.min(5, +settings.hSpan || 1))}" aria-label="Growth over how many rounds" ` +
            `title="1 = from one round before; more = growth over a longer stretch, one lucky or bad round swings it less${unit === 'turns' ? '. Per turn: each turn compared with the same moment that many rounds earlier' : ''}" style="--p:${(Math.max(1, Math.min(5, +settings.hSpan || 1)) - 1) * 25}%">` +
            `<span class="ta-ps-unit"><b class="ta-ps-spanv">${Math.max(1, Math.min(5, +settings.hSpan || 1))}</b> round${+settings.hSpan > 1 ? 's' : ''}</span></span>` +
            (METRIC[metric].pct ? '' : toggle('hTiny', 'hide tiny armies', 'Leave out growth measured from less than 5% of a player\'s own peak (the first rounds of a map that starts with one unit)'))
          : settings.hView !== 'shares' || METRIC[metric].pct ? toggle('hForecast', 'forecast', `Where the lines go in the next ${FC} rounds at their recent speed; the band from the slowest to the fastest recent round`) : '') +
        (zoom ? `<button type="button" class="ta-ps-unzoom" data-z="x" title="Show the whole match (or double-click the chart)">Rounds ${Math.floor(zoom.x0 + 1e-9) + 1}–${Math.floor(zoom.x1 + 1e-9) + 1} · reset zoom</button>` : '') +
        (yzoom > 1 ? `<button type="button" class="ta-ps-unzoom" data-z="y" title="Show the whole height (or double-click the chart)">Y ×${yzoom < 10 ? Math.round(yzoom * 10) / 10 : Math.round(yzoom)} · reset</button>` : '') +
        `<span class="ta-ps-right">${toggle('miners', 'miners in strength', 'Count miners in army strength and health')}</span></div>`;
      if (!hist) return h + `<div class="ta-ps-none" style="padding:24px 4px">${M.why === 'round 1' ? 'The history starts in round 2.' : 'The game log isn\'t loaded (reload the page).'}</div>`;
      const { pts, ents, shares, growth, fc, nowX } = hist;
      // the x range: the whole match (+ the forecast), or the zoomed part of it
      const endX = nowX + (fc ? FC : 0);
      // the zoom stays when a setting changes; only cut it to what exists now
      if (zoom) { zoom.x1 = Math.min(zoom.x1, endX); if (zoom.x1 - zoom.x0 < 0.5) zoom = null; }
      const x0 = zoom ? zoom.x0 : 0, x1 = zoom ? zoom.x1 : endX;
      const cw = W_H - PL - PR, px = (x) => PL + cw * (x - x0) / (x1 - x0), inX = (x) => x >= x0 - 1e-9 && x <= x1 + 1e-9;
      // the points shown, plus one on each side so lines run to the edge
      const vis = pts.map((p, k) => k).filter((k) => inX(pts[k].x) || (k + 1 < pts.length && inX(pts[k + 1].x)) || (k > 0 && inX(pts[k - 1].x)));
      const isPct = METRIC[metric].pct;
      const niceUp = (mx) => { mx = Math.max(mx, 1e-9); const e10 = Math.pow(10, Math.floor(Math.log10(mx))); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * e10).find((v) => v >= mx); };
      let top = 1, bot = 0;
      const seen = [];
      for (const e of ents) {
        // the y axis shows every value of the whole match (zooming in on rounds keeps it);
        // the mouse wheel magnifies it (yzoom)
        for (let k = 0; k < pts.length; k++) if (e.val[k] != null) seen.push(e.val[k]);
        if (e.fc) for (const f of e.fc.pts) seen.push(e.me ? f.hi : f.mid, e.me ? f.lo : f.mid);
      }
      if (growth) {
        // symmetric around 0, the biggest swing at the edge
        top = niceUp(Math.max(isPct ? 2 : 5, ...seen.map(Math.abs)) / yzoom); bot = -top;
      } else if (shares) top = yzoom > 1 ? niceUp(1 / yzoom) : 1;
      else if (isPct) top = yzoom > 1 ? niceUp(100 / yzoom) : 100;
      else top = niceUp(Math.max(1, ...seen) / yzoom);
      const py = (v) => PT + CH_H * (1 - (v - bot) / (top - bot));
      hist.px = px; hist.py = py; hist.top = top; hist.vis = vis.filter((k) => inX(pts[k].x)); hist.x0 = x0; hist.x1 = x1;
      const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');
      const fmtV = (v) => (growth ? sgn(v) + (Math.abs(v) < 10 ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v))) + (isPct ? ' pts' : '%') : shares ? Math.round(100 * v) + '%' : isPct ? v + '%' : num(v));
      let g = `<defs><clipPath id="ta-ps-clip"><rect x="${PL}" y="${PT - 2}" width="${cw}" height="${CH_H + 4}"/></clipPath></defs>`;
      for (let j = 0; j <= 4; j++) { const v = bot + (top - bot) * j / 4, y = py(v).toFixed(1);
        const t = growth ? (v ? sgn(v) + Math.abs(Math.round(v * 10) / 10) + (isPct ? '' : '%') : '0') : shares ? Math.round(100 * v) + '%' : isPct ? Math.round(v) + '%' : num(Math.round(v));
        g += `<line x1="${PL}" x2="${W_H - PR}" y1="${y}" y2="${y}" stroke="${growth && !v ? '#adb5bd' : '#f1f3f5'}"/><text x="${PL - 6}" y="${(+y + 4).toFixed(1)}" font-size="11" fill="#6c757d" text-anchor="end">${t}</text>`; }
      // the forecast part: shaded, labelled
      if (fc && nowX < x1) {
        const a = px(Math.max(nowX, x0));
        g += `<rect x="${a.toFixed(1)}" y="${PT}" width="${(px(x1) - a).toFixed(1)}" height="${CH_H}" fill="#f8f9fa"/>` +
          `<text x="${((a + px(x1)) / 2).toFixed(1)}" y="${PT + 12}" font-size="10.5" font-weight="700" fill="#adb5bd" text-anchor="middle" letter-spacing=".06em">FORECAST</text>`;
      }
      // round numbers under the lane; "now" where it is
      const yLab = PT + CH_H + LANE + 26, every = Math.max(1, Math.ceil(30 / (cw / (x1 - x0))));
      const nowIn = inX(nowX);
      for (let r = Math.ceil(x0 / every) * every; r <= x1 + 1e-9; r += every) {
        if (nowIn && Math.abs(px(nowX) - px(r)) < 26) continue;
        g += `<text x="${px(r).toFixed(1)}" y="${yLab}" font-size="11" fill="${r > nowX ? '#adb5bd' : '#6c757d'}" text-anchor="middle">${r + 1}</text>`;
      }
      if (nowIn) g += `<text x="${px(nowX).toFixed(1)}" y="${yLab}" font-size="11" font-weight="700" fill="#495057" text-anchor="middle">${hist.H.finished ? 'end' : 'now'}</text>`;
      // the event lane, its guide lines up into the chart
      const laneY = PT + CH_H + LANE / 2 + 4;
      g += `<rect x="${PL}" y="${laneY - 12}" width="${cw}" height="24" rx="12" fill="#f8f9fa"/>`;
      // events less than an icon apart share one icon (the most important, with a count);
      // every icon sits at its true moment, the guide lines keep each event's own moment
      const evs = hist.H.events.map((e, i) => ({ e, i, x: px(hist.H.steps[e.k].x), rx: hist.H.steps[e.k].x })).filter((ev) => inX(ev.rx)).sort((a, b) => a.x - b.x);
      const groups = [];
      for (const ev of evs) {
        const gr = groups[groups.length - 1];
        if (gr && ev.x - gr.x0 < 22) gr.list.push(ev); else groups.push({ x0: ev.x, list: [ev] });
      }
      let at = -Infinity;
      for (const gr of groups) {
        gr.list.sort((a, b) => EVENT_RANK[a.e.type] - EVENT_RANK[b.e.type] || a.x - b.x);
        const mid = (Math.min(...gr.list.map((v) => v.x)) + Math.max(...gr.list.map((v) => v.x))) / 2;
        gr.dx = Math.min(PL + cw - 10, Math.max(mid, at + 22, PL + 10)); at = gr.dx;
      }
      let guides = '', discs = '';
      for (const { e, i, x } of evs) guides += `<line class="ta-ps-evg" data-ev="${i}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${PT}" y2="${laneY - 12}" stroke="${evColour(e)}" stroke-opacity=".2" stroke-dasharray="2 3"/>`;
      for (const gr of groups) {
        const e = gr.list[0].e, col = evColour(e), n = gr.list.length, ids = gr.list.map((v) => v.i).join(',');
        const label = gr.list.map((v) => 'Round ' + hist.H.steps[v.e.k].round + ': ' + evText(v.e)).join('; ');
        discs += `<g class="ta-ps-ev" data-ev="${ids}" tabindex="0" role="img" aria-label="${esc(label)}"><circle cx="${gr.dx.toFixed(1)}" cy="${laneY}" r="10" fill="#fff" stroke="${col}" stroke-width="1.4"/>${evIcon(evIconKey(e), col, gr.dx, laneY, 13)}` +
          (n > 1 ? `<circle cx="${(gr.dx + 8).toFixed(1)}" cy="${laneY - 8}" r="6.5" fill="#212529"/><text x="${(gr.dx + 8).toFixed(1)}" y="${laneY - 5}" font-size="9" font-weight="700" fill="#fff" text-anchor="middle">${n}</text>` : '') + '</g>';
      }
      g += guides + '<g clip-path="url(#ta-ps-clip)">';
      // the data: lines, or bands of shares
      const xs = pts.map((p) => px(p.x));
      if (shares) {
        let acc = pts.map(() => 0);
        ents.forEach((e) => {
          const hi = acc.map((a, k) => a + e.val[k]);
          g += `<polygon points="${xs.map((x, k) => x.toFixed(1) + ',' + py(hi[k]).toFixed(1)).join(' ')} ${xs.map((x, k) => x.toFixed(1) + ',' + py(acc[k]).toFixed(1)).reverse().join(' ')}" fill="${e.fill}" stroke="#fff" stroke-width="1"/>`;
          const kr = hist.vis.length ? hist.vis[hist.vis.length - 1] : acc.length - 1;
          e.mid = py((acc[kr] + hi[kr]) / 2); e.lastK = kr; acc = hi;
        });
      } else {
        // forecast: your band (from the slowest to the fastest recent round), everyone's dashed line
        if (fc) for (const e of ents) {
          if (!e.fc) continue;
          const f = e.fc.pts;
          if (e.me) g += `<polygon points="${f.map((q) => px(q.x).toFixed(1) + ',' + py(q.hi).toFixed(1)).join(' ')} ${f.map((q) => px(q.x).toFixed(1) + ',' + py(q.lo).toFixed(1)).reverse().join(' ')}" fill="${e.col}" fill-opacity=".14" stroke="${e.col}" stroke-opacity=".35" stroke-width="1"/>`;
          g += `<path d="${f.map((q, t) => (t ? 'L' : 'M') + px(q.x).toFixed(1) + ' ' + py(q.mid).toFixed(1)).join('')}" fill="none" stroke="${e.col}" stroke-width="${e.me ? 2.5 : 1.6}" stroke-dasharray="5 4" stroke-opacity=".85"/>`;
        }
        if (growth) g += `<line x1="${PL}" x2="${W_H - PR}" y1="${py(0).toFixed(1)}" y2="${py(0).toFixed(1)}" stroke="#868e96" stroke-width="1.2"/>`;
        ents.forEach((e) => {
          const d = []; let pen = false;
          e.val.forEach((v, k) => { if (v == null) { pen = false; return; } d.push((pen ? 'L' : 'M') + xs[k].toFixed(1) + ' ' + py(v).toFixed(1)); pen = true; });
          g += `<path d="${d.join('')}" fill="none" stroke="${e.col}" stroke-width="${e.me ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`;
          // the label sits at the last point shown (or the forecast's end)
          const kr = hist.vis.length ? hist.vis[hist.vis.length - 1] : e.val.length - 1;
          const fEnd = e.fc && inX(e.fc.pts[e.fc.pts.length - 1].x) ? e.fc.pts[e.fc.pts.length - 1].mid : null;
          const v = e.val[kr];
          if (v != null && kr === e.val.length - 1) g += `<circle cx="${xs[kr].toFixed(1)}" cy="${py(v).toFixed(1)}" r="3.5" fill="${e.col}"/>`;
          e.mid = fEnd != null ? py(fEnd) : v == null ? null : py(Math.max(bot, Math.min(top, v))); e.lastK = kr; e.fEnd = fEnd;
        });
      }
      g += '</g>';
      // names at the right end, spaced so they don't overlap
      const lab = ents.filter((e) => e.mid != null).sort((a, b) => b.mid - a.mid);
      let lastY = Infinity;
      for (const e of lab) {
        let y = e.mid + 4; if (lastY - y < 14) y = lastY - 14; lastY = y;
        const v = e.val[e.lastK];
        const extra = shares ? Math.round(100 * v) + '%' : growth && v != null ? fmtV(v) : e.fEnd != null && !growth ? '→ ' + (isPct ? Math.round(e.fEnd) + '%' : num(Math.round(e.fEnd))) : '';
        g += `<text x="${W_H - PR + 8}" y="${y.toFixed(1)}" font-size="11.5" font-weight="700" fill="#212529"><tspan fill="${e.col}">■ </tspan>${esc(e.name.length > 11 ? e.name.slice(0, 10) + '…' : e.name)}${extra ? ` <tspan font-weight="400" fill="#6c757d">${extra}</tspan>` : ''}</text>`;
      }
      g += `<rect class="ta-ps-yaxis" x="0" y="${PT}" width="${PL - 2}" height="${CH_H}" fill="transparent"><title>Drag up or down to zoom the height</title></rect>` +
        `<g class="ta-ps-ydrag" visibility="hidden"><line x1="${PL}" x2="${W_H - PR}" y1="0" y2="0" stroke="#212529" stroke-width="1.5" stroke-dasharray="6 4"/>` +
        `<rect x="${W_H - PR - 74}" y="-11" width="70" height="20" rx="10" fill="#212529"/><text x="${W_H - PR - 39}" y="3.5" font-size="11" font-weight="700" fill="#fff" text-anchor="middle"></text></g>`;
      g += `<g class="ta-ps-hov"></g><rect class="ta-ps-sel" x="0" y="${PT}" width="0" height="${CH_H}" fill="#4dabf7" fill-opacity=".15" stroke="#4dabf7" stroke-opacity=".6" visibility="hidden"/>` +
        `<rect class="ta-ps-hit" x="${PL}" y="${PT}" width="${cw}" height="${CH_H}" fill="transparent"/>` + discs;
      const H2 = yLab + 8;
      hist.fmtV = fmtV; hist.shown = groups;
      h += `<div class="ta-ps-chart"><svg class="ta-ps-svg" viewBox="0 0 ${W_H} ${H2}" width="${W_H}" height="${H2}" role="img" aria-label="${esc(METRIC[metric].label)} per ${settings.hBy === 'turn' ? 'turn' : 'round'}">${g}</svg>` +
        `<div class="ta-ps-card" hidden></div></div>`;
      const legend = [['fight', EV_COL.fight, 'big fight'], ['loss', '#495057', 'heavy losses'], ['capture', '#495057', 'bases taken'], ['flag', '#495057', 'gave up'], ['skull', '#495057', 'eliminated'], ['crown', '', 'won']];
      h += `<div class="ta-ps-legend2">` + legend.map(([k, c, t]) => `<span><svg width="14" height="14" aria-hidden="true">${evIcon(k, c, 7, 7, 13)}</svg>${t}</span>`).join('') +
        (fc ? `<span><svg width="22" height="10" aria-hidden="true"><path d="M1 5H21" stroke="#495057" stroke-width="2" stroke-dasharray="5 4"/></svg>forecast (band: yours)</span>` : '') +
        `<span class="ta-ps-hint">hover for values · drag sideways to zoom in on rounds, up / down for the height · double-click to reset</span></div>`;
      return h;
    }
    // hover: a line at the nearest point with every value; an event icon: its caption
    function bindHistory() {
      if (!pop || !hist) return;
      const svg = pop.querySelector('.ta-ps-svg'), card = pop.querySelector('.ta-ps-card'), hov = pop.querySelector('.ta-ps-hov');
      if (!svg) return;
      const toX = (ev) => { const r = svg.getBoundingClientRect(); return (ev.clientX - r.left) * W_H / r.width; };
      const scale = () => { const r = svg.getBoundingClientRect(); return r.width / W_H; };
      const showPoint = (k) => {
        histHover = k;
        if (k < 0 || !hist.pts[k]) { hov.innerHTML = ''; card.hidden = true; return; }
        const pt = hist.pts[k], x = hist.px(pt.x);
        let o = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${PT}" y2="${PT + CH_H}" stroke="#adb5bd" stroke-dasharray="3 3"/>`;
        if (!hist.shares) for (const e of hist.ents) { const v = e.val[k]; if (v != null) o += `<circle cx="${x.toFixed(1)}" cy="${hist.py(v).toFixed(1)}" r="3" fill="#fff" stroke="${e.col}" stroke-width="2"/>`; }
        hov.innerHTML = o;
        const st = pt.step;
        const head = pt.now ? (hist.H.finished ? 'End of the game' : 'Now') : !st || st.round === 0 ? 'Start' : settings.hBy === 'turn' ? `After ${esc(nameOfP(st.p))}'s turn · round ${st.round}` : `Start of round ${Math.round(pt.x) + 1}`;
        const rows = hist.ents.map((e) => ({ e, v: e.val[k], d: hist.growth ? 0 : k > 0 && e.val[k] != null && e.val[k - 1] != null ? (hist.shares ? Math.round(100 * e.val[k]) - Math.round(100 * e.val[k - 1]) : e.val[k] - e.val[k - 1]) : 0 }))
          .filter((r) => r.v != null).sort((a, b) => b.v - a.v);
        card.innerHTML = `<div class="ta-ps-ch">${head}</div>` + rows.map((r) => `<div class="ta-ps-cr"><span><i style="background:${r.e.col}"></i>${esc(r.e.name)}</span><b>${hist.fmtV(r.v)}` +
          (r.d ? `<em class="${r.d > 0 ? 'up' : 'dn'}">${r.d > 0 ? '▲' : '▼'}${num(Math.abs(r.d))}</em>` : '') + '</b></div>').join('');
        card.hidden = false;
        const s2 = scale(), left = x * s2 + 14, w2 = card.offsetWidth;
        card.style.left = Math.round(left + w2 > svg.clientWidth ? x * s2 - w2 - 14 : left) + 'px';
        card.style.top = '8px';
      };
      const hit = pop.querySelector('.ta-ps-hit');
      hit.addEventListener('mousemove', (ev) => {
        const x = toX(ev); let best = 0, bd = Infinity;
        if (drag) return;
        for (const k of hist.vis) { const d = Math.abs(hist.px(hist.pts[k].x) - x); if (d < bd) { bd = d; best = k; } }
        // past now in the forecast: its card
        if (hist.fc && x > hist.px(hist.nowX) + 8) { showForecast(); return; }
        if (best !== histHover || card.hidden) showPoint(best);
      });
      hit.addEventListener('mouseleave', () => { if (!drag) showPoint(-1); });
      // forecast card: where each one is heading and how fast
      const showForecast = () => {
        histHover = -1; hov.innerHTML = '';
        const rows = hist.ents.filter((e) => e.fc).sort((a, b) => b.fc.pts[FC].mid - a.fc.pts[FC].mid);
        const isPct = METRIC[hist.metric].pct, f = (v) => (isPct ? Math.round(v) + '%' : num(Math.round(v)));
        card.innerHTML = `<div class="ta-ps-ch">In ${FC} rounds, at the recent speed</div>` + rows.map((e) => {
          const q = e.fc.pts[FC], sp = Math.round(e.fc.speed);
          return `<div class="ta-ps-cr"><span><i style="background:${e.col}"></i>${esc(e.name)}</span><b>${f(q.mid)}<em class="${sp > 0 ? 'up' : sp < 0 ? 'dn' : ''}">${sp > 0 ? '▲' : sp < 0 ? '▼' : '±'}${num(Math.abs(sp))}/round</em></b></div>` +
            (e.me ? `<div class="ta-ps-cr ta-ps-crs"><span>range</span><span>${f(q.lo)} – ${f(q.hi)}</span></div>` : '');
        }).join('') + `<div class="ta-ps-crs">speed = average of the last ${rows[0] ? rows[0].fc.n : 4} rounds; band = the slowest to the fastest of them</div>`;
        card.hidden = false;
        const s2 = scale(), w2 = card.offsetWidth;
        card.style.left = Math.round(Math.max(0, hist.px(hist.nowX) * s2 - w2 - 10)) + 'px'; card.style.top = '8px';
      };
      // drag across the chart: zoom into that stretch; double-click: the whole match
      // press and drag on the chart: sideways = pick rounds (zoom in on them); up / down = zoom
      // the height (a line where you pressed, the factor beside it: down = in, up = out).
      // The first few pixels decide which; on the y axis labels it is always the height.
      let drag = null;
      const sel = pop.querySelector('.ta-ps-sel'), yd = pop.querySelector('.ta-ps-ydrag');
      const toY = (ev) => { const r = svg.getBoundingClientRect(); return (ev.clientY - r.top) * W_H / r.width; };
      const xToRound = (x) => hist.x0 + (hist.x1 - hist.x0) * (Math.max(PL, Math.min(W_H - PR, x)) - PL) / (W_H - PL - PR);
      const fmtZ = (z) => (z < 10 ? Math.round(z * 10) / 10 : Math.round(z));
      const yFactor = (dy) => Math.max(1, Math.min(64, yzoom * Math.pow(1.5, dy / 35)));
      const start = (ev, mode) => {
        if (ev.button) return;
        ev.preventDefault();
        drag = { a: toX(ev), b: toX(ev), y0: toY(ev), cy: ev.clientY, mode };
        document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp, true);
      };
      const onMove = (ev) => {
        if (!drag) return;
        const dx = Math.abs(toX(ev) - drag.a), dyPx = ev.clientY - drag.cy;
        if (!drag.mode && (dx > 6 || Math.abs(dyPx) > 6)) drag.mode = Math.abs(dyPx) > dx ? 'y' : 'x';
        if (drag.mode === 'y') {
          drag.z = yFactor(dyPx);
          yd.setAttribute('transform', `translate(0,${Math.max(PT, Math.min(PT + CH_H, drag.y0)).toFixed(1)})`);
          yd.querySelector('text').textContent = 'Y ×' + fmtZ(drag.z);
          yd.setAttribute('visibility', 'visible');
          card.hidden = true; hov.innerHTML = '';
          return;
        }
        if (drag.mode !== 'x') return;
        drag.b = Math.max(PL, Math.min(W_H - PR, toX(ev)));
        const a = Math.min(drag.a, drag.b), w2 = Math.abs(drag.b - drag.a);
        sel.setAttribute('x', a.toFixed(1)); sel.setAttribute('width', w2.toFixed(1)); sel.setAttribute('visibility', w2 > 3 ? 'visible' : 'hidden');
        if (w2 > 3) { card.hidden = true; hov.innerHTML = ''; }
      };
      const onUp = () => {
        if (!drag) return;
        const d = drag;
        drag = null; sel.setAttribute('visibility', 'hidden'); yd.setAttribute('visibility', 'hidden');
        document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp, true);
        if (d.mode === 'y') { if (d.z != null && Math.abs(d.z - yzoom) > 1e-6) { yzoom = d.z < 1.05 ? 1 : d.z; histHover = -1; renderPop(); } return; }
        const a = Math.min(d.a, d.b), b2 = Math.max(d.a, d.b);
        if (d.mode !== 'x' || b2 - a < 8) return;
        const r0 = xToRound(a), r1 = xToRound(b2);
        if (r1 - r0 < 0.5) return;
        zoom = { x0: r0, x1: r1 }; histHover = -1; renderPop();
      };
      hit.addEventListener('mousedown', (ev) => start(ev, null));
      const ya = pop.querySelector('.ta-ps-yaxis');
      if (ya) ya.addEventListener('mousedown', (ev) => start(ev, 'y'));
      svg.addEventListener('dblclick', () => { if (zoom || yzoom > 1) { zoom = null; yzoom = 1; histHover = -1; renderPop(); } });
      pop.querySelectorAll('.ta-ps-unzoom').forEach((uz) => uz.addEventListener('click', (e) => {
        e.stopPropagation(); if (uz.getAttribute('data-z') === 'y') yzoom = 1; else zoom = null; histHover = -1; renderPop(); }));
      // mouse wheel over the chart: magnify the y axis (up = in), around 0
      // (touchpads send many small deltas: one ×1.25 step per ~60 px of scrolling, at most 8 a second)
      svg.addEventListener('wheel', (e) => {
        e.preventDefault();
        wheelAcc += e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY;
        const now = performance.now();
        if (Math.abs(wheelAcc) < 60 || now - wheelAt < 120) return;
        const nz = Math.max(1, Math.min(64, yzoom * (wheelAcc < 0 ? 1.25 : 1 / 1.25)));
        wheelAcc = 0; wheelAt = now;
        if (Math.abs(nz - yzoom) < 1e-6) return;
        yzoom = nz < 1.05 ? 1 : nz; renderPop();
      }, { passive: false });

      const showEv = (ids, on) => {
        for (const i of ids) { const ln = pop.querySelector(`.ta-ps-evg[data-ev="${i}"]`); if (ln) ln.setAttribute('stroke-opacity', on ? '.7' : '.2'); }
        if (!on) { card.hidden = true; return; }
        histHover = -1; hov.innerHTML = '';
        const head = (e, st) => (e.type === 'won' ? 'End of the game' : `Round ${st.round} · ${esc(nameOfP(st.p))}'s turn`);
        card.innerHTML = ids.slice(0, 8).map((i) => { const e = hist.H.events[i], st = hist.H.steps[e.k];
          return `<div class="ta-ps-evc"><div class="ta-ps-ch" style="color:${evColour(e)}">${head(e, st)}</div><div>${esc(evText(e))}</div></div>`; }).join('') +
          (ids.length > 8 ? `<div class="ta-ps-crs">and ${ids.length - 8} more · zoom in to see them apart</div>` : '');
        card.hidden = false;
        const x = hist.px(hist.H.steps[hist.H.events[ids[0]].k].x), s2 = scale(), w2 = card.offsetWidth, h2 = card.offsetHeight;
        card.style.left = Math.round(Math.max(0, Math.min(svg.clientWidth - w2, x * s2 - w2 / 2))) + 'px';
        card.style.top = Math.round(Math.max(0, (PT + CH_H - 4) * s2 - h2)) + 'px';
      };
      pop.querySelectorAll('.ta-ps-ev').forEach((el) => {
        const ids = el.getAttribute('data-ev').split(',').map(Number);
        el.addEventListener('mouseenter', () => showEv(ids, true)); el.addEventListener('mouseleave', () => showEv(ids, false));
        el.addEventListener('focus', () => showEv(ids, true)); el.addEventListener('blur', () => showEv(ids, false));
      });
      if (histHover >= 0 && histHover < hist.pts.length) showPoint(histHover);
    }


    // the explanation behind the ⓘ next to the setting (same text as in the README)
    const INFO = `<div class="ta-ps-help">
      <p><b>The changes ▲▼ always run up to now</b>: the board as you see it, including moves you made this turn but haven't sent yet,
        and the start of your turn (healing, lava). The setting only picks where they start:</p>
      <dl>
        <dt>my last turn <span>(end of your turn)</span></dt>
        <dd>Starts <b>right after</b> your last turn. Your last turn is <b>not</b> counted.<br>
          Shows <b>what the others did since you last played</b>: to you and to each other. Look before you move to see only their part.</dd>
        <dt>one round ago <span>(start of your turn, or “<i>player</i> to move”)</span></dt>
        <dd>Starts <b>one full round back</b>, at the same point as now. Your last turn <b>is</b> counted.<br>
          Shows <b>everyone's progress over a whole round</b>, you included.</dd>
      </dl>
      <p class="ta-ps-eg">Example: 4 players, you play last, now it's your turn in round 10.
        <b>my last turn</b> = the other three players' turns in round 10 (+ your moves now).
        <b>one round ago</b> = your turn in round 9 + the other three's turns in round 10 (+ your moves now).</p>
    </div>`;
    function renderPop() {
      if (!pop) return;
      base = safe(baseline, null);
      const prev = base && base.stats ? base.stats : null;
      const tm = teams();
      const SK = settings.miners ? 'strength' : 'strengthX', FK = settings.miners ? 'full' : 'fullX', HK = settings.miners ? 'health' : 'healthX';
      const all = last;
      const live = all.filter((s) => !s.out);
      const nameOf = (s) => get(s.player, 'username') || '?';
      const name = (s, extra) => { const c = colours(s.player), n = esc(nameOf(s));
        return `<span class="ta-ps-name" style="color:${c.darker}" title="${n}"><i style="background:${c.darker}"></i><span>${n}</span>${extra || ''}</span>`; };
      const coin = `<img class="img-pixelated" src="${A.cdn()}img/general/coin.png?t=${A.cache()}" alt="" style="width:11px">`;
      // what the ▲/▼ compare with: whose turn, which round, in that player's colour
      let since = '';
      if (prev) {
        const w2 = base.who, wc = w2.p >= 0 && all[w2.p] ? colours(all[w2.p].player).darker : '#6c757d';
        const mine = w2.p >= 0 && w2.p === meIndex();
        const who = w2.kind === 'mine' ? 'your turn' : w2.kind === 'end' ? '' : esc(all[w2.p] ? nameOf(all[w2.p]) : '?') + ' to move';
        since = `<span class="ta-ps-who" title="▲ / ▼ = change since ${esc(base.label)}">` +
          (w2.p >= 0 ? `<i style="background:${wc}"></i>` : '') + (w2.kind === 'mine' ? `end of <b style="color:${wc}">your turn</b>` : w2.kind === 'end' ? 'end'
            : mine ? `start of <b style="color:${wc}">your turn</b>` : `<b style="color:${wc}">${who}</b>`) +
          ` · round ${w2.round}</span>`;
      } else since = `<span class="ta-ps-who off">${base && base.why === 'round 1' ? 'from round 2' : 'game log not loaded (reload the page)'}</span>`;
      const spectator = meIndex() < 0;
      const caption = `<span class="ta-ps-lab">Changes <span class="ta-ps-d up">▲</span><span class="ta-ps-d dn">▼</span> since</span>${since}` +
        `<select class="form-select form-select-sm ta-ps-since" aria-label="Compare with">` +
        `<option value="mine"${settings.since === 'mine' ? ' selected' : ''}${spectator ? ' disabled' : ''}>my last turn</option>` +
        `<option value="round"${settings.since !== 'mine' || spectator ? ' selected' : ''}>one round ago</option></select>` +
        `<button type="button" class="ta-ps-info${infoOpen ? ' on' : ''}" aria-label="What do the options mean?" aria-expanded="${infoOpen}" title="What do the options mean?">i</button>` +
        `<span class="ta-ps-right">${toggle('miners', 'miners in strength', 'Count miners in army strength, max and health')}` +
        (tm ? `<div class="ta-ps-seg" role="group" title="Show teams (their players add up) or players only">` + [['teams', 'teams'], ['players', 'players']].map(([v2, t2]) =>
          `<button type="button" data-k="group" data-v="${v2}" class="${(settings.group === 'players' ? 'players' : 'teams') === v2 ? 'on' : ''}">${t2}</button>`).join('') + '</div>' : '') + '</span>';

      const tab = (k, t) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${settings.tab === k}" class="${settings.tab === k ? 'on' : ''}">${t}</button>`;
      let h = `<div class="ta-ps-head"><div class="ta-ps-hl"><strong>Player stats</strong><div class="ta-ps-tabs" role="tablist">${tab('now', 'Now')}${tab('history', 'History')}</div></div>` +
        `<button type="button" class="ta-ps-x" aria-label="Close">` +
        `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>`;
      if (settings.tab === 'history') {
        h += histHtml(tm);
        pop.innerHTML = h;
        bindCommon();
        bindHistory();
        placePop();
        return;
      }
      h += `<div class="ta-ps-bar2">${caption}</div>` + (infoOpen ? INFO : '');
      h += `<table class="ta-ps-board"><thead><tr><th>Player</th><th>${headIcon(0)}Bases</th><th>${headIcon(1)}Units</th><th>${coin} Income</th>` +
        `<th>${headIcon(2)}Strength</th><th>Max</th><th style="text-align:left;padding-left:16px">Health</th></tr></thead><tbody>`;
      // one scoreboard row: s = a player's (or a team's) stats, p = the same at the baseline
      const topsOf = (list) => { const lv = list.filter((x) => !x.out), top = (k) => Math.max(0, ...lv.map((x) => x[k] || 0));
        return { n: lv.length, bases: top('bases'), units: top('units'), income: top('income'), [SK]: top(SK), [FK]: top(FK),
          [HK]: Math.max(-1, ...lv.map((x) => (x[HK] == null ? -1 : Math.round(100 * x[HK])))) }; };
      const row = (s, p, T, nameHtml, c, cls) => {
        const v = (x, k, text) => `<span class="ta-ps-v${!x.out && T.n > 1 && (k === HK ? Math.round(100 * x[HK]) : x[k]) === T[k] && T[k] > 0 ? ' ta-ps-top' : ''}">${text}</span>`;
        const hp = s[HK] == null ? null : Math.round(100 * s[HK]);
        const php = p && p[HK] != null ? Math.round(100 * p[HK]) : null;
        // health bar: now in the player's colour; lost since last round striped, gained lighter
        let bar = '';
        if (hp != null) {
          const lo = php == null ? hp : Math.min(hp, php);
          bar = `<span class="ta-ps-bar" style="background:${c.lightest}"><b style="width:${lo}%;background:${c.darker}"></b>` +
            (php != null && php > hp ? `<b class="lost" style="left:${hp}%;width:${php - hp}%;--c:${c.darker}"></b>` : '') +
            (php != null && hp > php ? `<b style="left:${php}%;width:${hp - php}%;background:${c.normal}"></b>` : '') + '</span>';
        }
        const incTip = s.out ? 'No income' : s.n ? `The ${s.n} players together` : `${num(s.coinTurn)} + ${num(s.bases)} × ${num(s.coinBase)}${s.unitCoin ? ` + ${num(s.unitCoin)} from units` : ''}`;
        return `<tr class="${cls}${s.out ? ' ta-ps-out' : ''}"><td>${nameHtml}</td>` +
          `<td title="Number of bases">${v(s, 'bases', num(s.bases))}</td>` +
          `<td title="Number of units">${v(s, 'units', num(s.units))}${p ? delta(s.units - p.units, 'units') : ''}</td>` +
          `<td title="${incTip}">${s.out ? '–' : v(s, 'income', '+' + num(s.income))}</td>` +
          `<td title="Army strength${settings.miners ? '' : ' without miners'}">${v(s, SK, num(s[SK]))}${p ? delta(s[SK] - p[SK], 'army strength') : ''}</td>` +
          `<td class="ta-ps-max" title="Army strength at full health${settings.miners ? '' : ' without miners'}">${v(s, FK, num(s[FK]))}</td>` +
          `<td style="text-align:left;padding-left:16px" title="${hp == null ? 'No units' : `${num(s[SK])} of ${num(s[FK])}` + (php != null ? ` · ${php}% at ${esc(base.label)}` : '')}">` +
          (hp == null ? '–' : bar + v(s, HK, hp + '%') + (php != null ? delta(hp - php, 'percentage points of health') : '')) +
          `</td></tr>`;
      };
      const sumOf = (list) => {
        const o = { bases: 0, units: 0, income: 0, unitCoin: 0, strength: 0, full: 0, strengthX: 0, fullX: 0, out: true, n: list.length };
        for (const x of list) { for (const k of ['bases', 'units', 'income', 'unitCoin', 'strength', 'full', 'strengthX', 'fullX']) o[k] += (x && x[k]) || 0; o.out = o.out && !!(x && x.out); }
        o.health = o.full > 0 ? o.strength / o.full : null; o.healthX = o.fullX > 0 ? o.strengthX / o.fullX : null;
        return o;
      };
      const T = topsOf(all);
      const group = tm && settings.group !== 'players' ? tm : null;
      if (group) {
        // a team row (its players added up; black pills among the teams), then its players unless folded
        const tl = group.map((t) => ({ t, s: sumOf(t.members.map((i) => all[i])), p: prev ? sumOf(t.members.map((i) => prev[i])) : null }));
        const TT = topsOf(tl.map((x) => x.s));
        for (const { t, s, p } of tl) {
          const key = String(t.team != null ? 't' + t.team : 'p' + t.members[0]), open = !folded.has(key), c = colours(all[t.members[0]].player);
          const stripes = t.members.map((i) => `<i style="background:${colours(all[i].player).darker}"></i>`).join('');
          const nm = `<button type="button" class="ta-ps-team" data-team="${esc(key)}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'} this team">` +
            `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="${open ? 'M3 4.5L6 7.5L9 4.5' : 'M4.5 3L7.5 6L4.5 9'}" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
            `<span class="ta-ps-stripes">${stripes}</span><span>${esc(t.team != null ? 'Team ' + t.team : nameOf(all[t.members[0]]))}</span><small>${t.members.length} players</small></button>`;
          h += row(s, p, TT, nm, c, 'ta-ps-trow');
          if (open) for (const i of t.members) h += row(all[i], prev && prev[i], T, name(all[i]), colours(all[i].player), 'ta-ps-mrow');
        }
      } else all.forEach((s, i) => { h += row(s, prev && prev[i], T, name(s), colours(s.player), ''); });
      h += '</tbody></table>';

      // units: one icon column per type anyone has, one row per player still in
      const types = new Map();
      for (const s of live) for (const t of s.types.values()) {
        const id = get(t.unit, 'unitId');
        if (!types.has(id)) types.set(id, { unit: t.unit, n: new Map(), str: new Map() });
        types.get(id).n.set(s, (types.get(id).n.get(s) || 0) + t.n);
        types.get(id).str.set(s, (types.get(id).str.get(s) || 0) + (t.str || 0));
      }
      // unit types someone had at the baseline but nobody has now: keep their column, so the loss shows
      if (prev) {
        const unitById = (id) => safe(() => (A.name === 'classic' ? g.getMap().getUnit() : g.unit).find((u) => get(u, 'unitId') === id), null);
        live.forEach((s) => { const pb = prev[all.indexOf(s)]; if (!pb) return; for (const [id, n] of pb.types) {
          if (!n || types.has(id)) continue;
          const u = unitById(id); if (u) types.set(id, { unit: u, n: new Map(), str: new Map() });
        } });
      }
      const cols = [...types.values()].sort((a, b) => { const ka = typeKey(a.unit), kb = typeKey(b.unit); return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2]; });
      h += `<h4>Units<span class="ta-ps-legend"><span>${CROWN}most strength</span><span>${HEART}most units</span><span>${COIN}most miners</span></span></h4>`;
      if (!cols.length) h += '<div class="ta-ps-none">No units on the board.</div>';
      else {
        // categories (land / air / water): column groups, and a crown for whoever has the most of each
        const cats = [];
        for (const t of cols) {
          const k = groupOf(t.unit);
          if (!cats.length || cats[cats.length - 1].k !== k) cats.push({ k, cols: [] });
          cats[cats.length - 1].cols.push(t);
        }
        // awards per group: a rosé heart trophy for the most units ("heart of the people"),
        // the golden crown for the most army strength; miners: a gold coin for the most miners
        const awards = new Map(); // player stats -> [{ kind, k, n }]
        const give = (s, a) => { if (!awards.has(s)) awards.set(s, []); awards.get(s).push(a); };
        for (const cat of cats) {
          if (live.length < 2) break;
          const econ = cat.k === 'Miners' || cat.k === 'Income';
          const cnt = live.map((s) => cat.cols.reduce((n, t) => n + (t.n.get(s) || 0), 0)), mc = Math.max(...cnt);
          if (mc > 0) live.forEach((s, i) => { if (cnt[i] === mc) give(s, { kind: econ ? 'coin' : 'heart', k: cat.k, n: mc }); });
          if (econ) continue;
          const str = live.map((s) => cat.cols.reduce((n, t) => n + (t.str.get(s) || 0), 0)), ms = Math.max(...str);
          if (ms > 0) live.forEach((s, i) => { if (str[i] === ms) give(s, { kind: 'crown', k: cat.k, n: ms }); });
        }
        const ORDER = { crown: 0, heart: 1, coin: 2 };
        // one chip per group: its icons side by side (crown, heart / coin), the group's name once
        const crownHtml = (s) => {
          const by = new Map();
          for (const a of (awards.get(s) || []).slice().sort((x, y) => ORDER[x.kind] - ORDER[y.kind])) { if (!by.has(a.k)) by.set(a.k, []); by.get(a.k).push(a); }
          // groups with the same awards share one chip ("crown heart Land · Air · Water"), and with
          // 3+ groups the chips get smaller, so a player who wins everything stays on one line
          const chips = new Map(); // award kinds -> [{ k, list }]
          for (const [k, list] of by) { const sig = list.map((a) => a.kind).join('+'); if (!chips.has(sig)) chips.set(sig, []); chips.get(sig).push({ k, list }); }
          const small = by.size >= 3 ? ' ta-ps-aw-small' : '';
          return [...chips].map(([sig, groups]) => {
            const tip = groups.map(({ k, list }) => { const lk = k.toLowerCase();
              return list.map((a) => (a.kind === 'crown' ? `Strongest ${lk} army: ${num(a.n)} strength` : a.kind === 'heart' ? `Most ${lk} units: ${num(a.n)}` : `Most ${lk}: ${num(a.n)}`)).join('\n'); }).join('\n');
            const kinds = sig.split('+'), cls = kinds.map((kd) => ' ta-ps-aw-' + kd).join('');
            return `<span class="ta-ps-crown${cls}${small}" title="${esc(tip)}">${kinds.map((kd) => AWARD[kd]).join('')}${groups.map((g2) => esc(g2.k)).join('<i class="ta-ps-dot"></i>')}</span>`;
          }).join('');
        };
        h += '<div class="ta-ps-scroll"><table class="ta-ps-units"><thead>';
        h += '<tr class="ta-ps-cats"><th></th>' + cats.map((c, i) => `<th colspan="${c.cols.length}" class="${i ? 'sep' : ''}">${esc(c.k)}</th>`).join('') + '</tr><tr><th></th>';
        cats.forEach((cat, ci) => cat.cols.forEach((t, k) => {
          const ti = esc(get(t.unit, 'title') || '');
          h += `<th title="${ti}" class="${ci && !k ? 'sep' : ''}"><img src="${A.cdn()}img/skin/${get(t.unit, 'skinId')}/0.png?t=${A.cache()}" alt="${ti}"></th>`;
        }));
        h += '</tr></thead><tbody>';
        for (const s of live) {
          const c = colours(s.player);
          h += `<tr><td>${name(s, crownHtml(s))}</td>`;
          cats.forEach((cat, ci) => cat.cols.forEach((t, k) => {
            const n = t.n.get(s) || 0, counts = live.map((q) => t.n.get(q) || 0), mx = Math.max(...counts);
            const lead = n > 0 && n === mx && counts.filter((x) => x === mx).length < counts.length;
            // shading: the closer to the most anyone has, the stronger the player's colour
            const a = n > 0 && mx > 0 ? 0.1 + 0.75 * n / mx : 0;
            const sty = a ? ` style="background:${rgba(c.darker, a)};color:${a > 0.5 && lum(c.darker) < 150 ? '#fff' : '#212529'}"` : '';
            // change since the baseline, under the count
            const pb = prev && prev[all.indexOf(s)], was = pb ? pb.types.get(get(t.unit, 'unitId')) || 0 : null, d = was == null ? 0 : n - was;
            const dh = d ? `<span class="ta-ps-ud ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'}${num(Math.abs(d))}</span>` : '';
            const tip = `${esc(get(t.unit, 'title') || '')}: ${num(n)}` + (was != null ? ` (${d ? (d > 0 ? '+' : '−') + num(Math.abs(d)) : 'no change'} since ${esc(base.label)}, was ${num(was)})` : '');
            h += `<td title="${tip}" class="${ci && !k ? 'sep' : ''}"><span class="ta-ps-c${n === 0 ? ' zero' : lead ? ' lead' : ''}"${sty}>${n === 0 ? '·' : num(n)}</span>${dh}</td>`;
          }));
          h += '</tr>';
        }
        // a ring per unit type: who has how much of it
        h += '</tbody><tfoot><tr><td></td>';
        cats.forEach((cat, ci) => cat.cols.forEach((t, k) => {
          h += `<td class="${ci && !k ? 'sep' : ''}">${donut(live.map((s) => ({ n: t.n.get(s) || 0, col: colours(s.player).darker, name: nameOf(s) })))}</td>`;
        }));
        h += '</tr></tfoot></table></div>';
      }
      pop.innerHTML = h;
      bindCommon();
      pop.querySelector('.ta-ps-since').addEventListener('change', (e) => { settings.since = e.target.value; saveSettings(); renderPop(); });
      pop.querySelector('.ta-ps-info').addEventListener('click', (e) => { e.stopPropagation(); infoOpen = !infoOpen; renderPop(); });
      pop.querySelectorAll('.ta-ps-team').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); const k = b2.getAttribute('data-team'); if (folded.has(k)) folded.delete(k); else folded.add(k); renderPop(); }));
      placePop();
    }
    // close, tabs, button groups (data-k / data-v = a setting) and the miners switch
    function bindCommon() {
      pop.querySelector('.ta-ps-x').addEventListener('click', closePop);
      pop.querySelectorAll('.ta-ps-tabs button').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); settings.tab = b2.getAttribute('data-tab'); histHover = -1; saveSettings(); renderPop(); }));
      pop.querySelectorAll('.ta-ps-seg button[data-k]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); settings[b2.getAttribute('data-k')] = b2.getAttribute('data-v'); histHover = -1; saveSettings(); renderPop(); }));
      pop.querySelectorAll('input[data-set]').forEach((cb) => cb.addEventListener('change', (e) => {
        const k = cb.getAttribute('data-set'); settings[k] = e.target.checked; histHover = -1; saveSettings(); renderPop(); }));
      // the span slider: the number follows while dragging, the chart on release
      const rg = pop.querySelector('.ta-ps-range');
      if (rg) {
        rg.addEventListener('input', () => { rg.style.setProperty('--p', (rg.value - 1) * 25 + '%'); const v = pop.querySelector('.ta-ps-spanv'); if (v) v.textContent = rg.value; });
        rg.addEventListener('change', () => { settings.hSpan = rg.value; histHover = -1; saveSettings(); renderPop(); });
        rg.addEventListener('pointerdown', (e) => e.stopPropagation());
      }
    }
    // next to the button: below it (classic, above the map), right of it (beta's
    // button column), or right of the players panel; centred when there's no room
    function placePop() {
      if (!pop) return;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const b2 = btn && btn.isConnected ? btn.getBoundingClientRect() : null;
      let x, y;
      if (b2 && btnWhere === 'below') { x = b2.left; y = b2.bottom + 6; }
      else if (b2 && btnWhere === 'right') { x = b2.right + 8; y = b2.top; }
      else { const panel = listEl().getBoundingClientRect(); x = panel.right + 12; y = (b2 || panel).top - 8; }
      const room = vw - x - 8;
      const fits = room >= 600;
      pop.style.maxWidth = (fits ? room : vw - 16) + 'px';
      pop.style.left = '0px'; pop.style.top = '0px';
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      if (!fits) x = Math.max(8, (vw - pw) / 2);
      y = Math.max(8, Math.min(y, vh - ph - 8));
      pop.style.left = Math.round(x) + 'px'; pop.style.top = Math.round(y) + 'px';
    }
    document.addEventListener('keydown', (e) => { if (pop && e.key === 'Escape') closePop(); });
    // (clicks in the settings window, settings.user.js, keep it open: its changes show here at once)
    document.addEventListener('pointerdown', (e) => {
      if (!pop || pop.contains(e.target) || (btn && btn.contains(e.target))) return;
      if (e.target && e.target.closest && e.target.closest('#ta-set, #ta-set-back')) return;
      closePop();
    }, true);
    w.addEventListener('resize', () => placePop());

    // ---- live: decorate every rebuild of the list -----------------------------
    let observed = null, queued = false;
    const soon = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; try { decorate(); } catch (e) { console.error(TAG, e); } }); };
    function watch() {
      const root = listEl();
      if (!root || root === observed) return;
      observed = root;
      new MutationObserver(soon).observe(root, { childList: true });
      soon();
    }
    watch();
    setInterval(watch, 1000); // the beta may create the panel late
    log.onFetch = soon;

    // ---- settings window (settings.user.js), if installed ----------------------
    const settingsDef = {
      id: 'player-stats', name: 'Player Stats', version: VERSION,
      description: 'The Stats popup: scoreboard (Now) and charts over the match (History).',
      options: [
        { key: 'since', type: 'choice', label: 'Changes ▲▼ since', choices: [{ value: 'mine', label: 'my last turn' }, { value: 'round', label: 'one round ago' }],
          help: 'my last turn: what the others did since you played (your last turn not counted). one round ago: everyone\'s progress over a round, you included.' },
        { key: 'miners', type: 'bool', label: 'Miners in strength', help: 'Count miners in army strength, max and health' },
        { key: 'group', type: 'choice', label: 'Team games', choices: [{ value: 'teams', label: 'teams' }, { value: 'players', label: 'players' }],
          help: 'Show teams (their players add up) or players only' },
        { type: 'heading', label: 'History chart' },
        { key: 'hMetric', type: 'choice', label: 'Show', choices: Object.keys(METRIC).map((k) => ({ value: k, label: METRIC[k].label })) },
        { key: 'hView', type: 'choice', label: 'As', choices: [{ value: 'lines', label: 'Lines' }, { value: 'shares', label: 'Shares' }, { value: 'growth', label: 'Growth %' }],
          help: 'Lines: one per player. Shares: each one\'s share of the total. Growth %: how much each grew or shrank.' },
        { key: 'hBy', type: 'choice', label: 'A point', choices: [{ value: 'round', label: 'per round' }, { value: 'turn', label: 'per turn' }],
          help: 'At the start of every round, or after every player\'s turn' },
        { key: 'hSpan', type: 'number', label: 'Δ over', min: 1, max: 5, step: 1, unit: 'rounds', when: { key: 'hView', is: 'growth' },
          help: 'Growth from that many rounds back; more = one lucky or bad round swings it less' },
        { key: 'hTiny', type: 'bool', label: 'Hide tiny armies', when: { key: 'hView', is: 'growth' },
          help: 'Leave out growth measured from less than 5% of a player\'s own peak (the first rounds of a map that starts with one unit)' },
        { key: 'hForecast', type: 'bool', label: 'Forecast', when: { key: 'hView', is: 'lines' },
          help: `Where the lines go in the next ${FC} rounds at their recent speed; the band from the slowest to the fastest recent round` },
      ],
      get: () => settings,
      set(key, value) {
        settings[key] = key === 'hSpan' ? String(Math.max(1, Math.min(5, Math.round(+value) || 1))) : value;
        saveSettings(true);
        histHover = -1;
        if (pop) renderPop();
      },
      reset() {
        const tab = settings.tab; // the open tab is not a setting
        Object.assign(settings, DEFAULTS, { tab });
        saveSettings(true);
        histHover = -1;
        if (pop) renderPop();
      },
    };
    const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);

    w.TA = Object.assign(w.TA || {}, {
      playerStats: {
        frontend: A.name, game: g, version: VERSION,
        stats: () => compute().map((s) => ({
          player: get(s.player, 'username'), bases: s.bases, units: s.units, income: s.income,
          strength: s.strength, full: s.full, health: s.health == null ? null : Math.round(1000 * s.health) / 10, strengthX: s.strengthX, fullX: s.fullX,
          types: [...s.types.values()].map((t) => [get(t.unit, 'title'), t.n]),
        })),
        settings, refresh: decorate, open: () => { if (!pop) openPop(); }, close: () => closePop(),
        // one round ago: { label, stop, ms, stats: [{ bases, units, strength, full, health }] }
        baseline: () => { baseKey = null; const b = baseline(); return b && b.stats ? { label: b.label, mode: b.mode, who: b.who, stop: b.stop, ms: b.ms,
          stats: b.stats.map((x) => ({ bases: x.bases, units: x.units, strength: x.strength, full: x.full, health: x.health, types: [...x.types] })) } : b; },
        // the history: { steps: [{ round, p, x, stats }], events: [{ type, round, players, ... }], ms }
        history: () => { histKey = null; const H = history(); return H ? { ms: H.ms, steps: H.steps.map((st) => ({ round: st.round, p: st.p, x: st.x,
          stats: st.stats.map((x) => ({ bases: x.bases, units: x.units, strength: x.strength, full: x.full, income: x.income, lost: x.lost, out: x.out })) })),
          events: H.events.map((e) => ({ type: e.type, k: e.k, round: H.steps[e.k].round, p: H.steps[e.k].p, players: e.players, value: e.value, share: e.share, gaveUp: e.gaveUp, text: evText(e) })) } : null; },
        teams: () => teams(),
        // the board after replaying up to { i: round index, p: player index } (tests)
        replay: (i, p, start) => { const m = readLog(); return m ? boardStats(m, replayUntil(m, { i, p, start: !!start })).map((x) => ({ bases: x.bases, units: x.units, strength: x.strength, full: x.full })) : null; },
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
  // classic: the starting board is only a constructor argument and the action log
  // only arrives through loadFetchObj (public.json); keep both for the replay
  const log = { args: null, fetchObj: null, onFetch: null };
  function foundGame(frontend, game, args) {
    if (found || !game) return;
    found = true;
    log.args = args || null;
    if (frontend === 'classic' && fn(game, 'loadFetchObj')) {
      const orig = game.loadFetchObj;
      game.loadFetchObj = function (obj) {
        if (obj && obj.game && obj.game.data) log.fetchObj = obj;
        const r = orig.apply(this, arguments);
        if (log.onFetch) { try { log.onFetch(); } catch (e) { /* ignore */ } }
        return r;
      };
    }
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
      if (d.get.__taPlayerStats || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taPlayerStats = true;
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
    try { marked = !!P.Game.__taPlayerStats; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taPlayerStats' ? true : Reflect.get(target, k, recv); },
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
    s.textContent = '(' + taPlayerStatsPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();