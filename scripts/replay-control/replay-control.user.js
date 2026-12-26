// ==UserScript==
// @name         Tiny Attack - Replay Control
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/replay-control/replay-control.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/replay-control/replay-control.user.js
// @description  A better replay on the real map: pick which players to watch (the rest happens instantly), step by action / player turn / round, drag to any point, change speed while it plays, and watch only what is on screen or inside an area you draw. Works on the classic (view.html) and the beta (test.html) frontend. No server calls.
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
 * The page already holds the starting board (`initial`) and the whole action
 * log (`turn[round][player][action]`, from public.json). The script replays
 * the log on its own copy of the board (same rules as the engines' replay())
 * and keeps a snapshot at the start of every player turn, so it can jump to
 * any point at once. What you see is written onto the game's own map (real
 * sprites) through the engine's coordinate setters; animated actions use the
 * engine's own selection outline and camera, like the built-in replay.
 * Opening the panel takes a snapshot of the live board (including moves you
 * staged this turn); closing it puts that snapshot back exactly. While the
 * panel is open the map is locked (no clicks) and the game's periodic reload
 * is held back; it runs when you close the panel.
 *
 * Coexists with Bulk Move / Time-lapse / Action Preview / Plan Mode: it chains
 * onto existing TAGame / Phaser hooks instead of replacing them.
 *
 * Console: TA.replayControl.open(), .close(), .state(), ._ (internals for tests)
 */

function taReplayControlPage() {
  'use strict';

  const TAG = '[TA-replay]';
  const w = window;
  const fn = (o, n) => !!o && typeof o[n] === 'function';
  const CAPTURE_UNIT = 11;
  const RING = [
    [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], // even rows
    [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]],   // odd rows
  ];
  // speeds: ms per wait (the game's replay values), slider 0..6
  const SPEEDS = [4000, 2000, 1000, 500, 250, 125, 0];
  const SPEED_LABEL = ['0.25x', '0.5x', '1x', '2x', '4x', '8x', 'Instant'];

  // ===========================================================================
  // HOOKS (same method as Time-lapse; own markers, chains onto other hooks)
  // ===========================================================================
  let found = null; // { frontend, game, args }
  const waiting = [];
  const ours = new WeakSet();
  function foundGame(frontend, game, args) {
    if (found) return;
    found = { frontend, game, args: args || null, fetchObj: null };
    wrapLoad(found);
    console.log(TAG, `found the ${frontend} game`);
    for (const f of waiting.splice(0)) { try { f(found); } catch (e) { console.error(TAG, e); } }
  }
  const onGame = (f) => (found ? f(found) : waiting.push(f));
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
      if (d.get.__taReplay || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const get = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      get.__taReplay = true;
      Object.defineProperty(w, 'TAGame', { configurable: true, enumerable: d.enumerable, get, set(v) { if (oldSet) oldSet.call(w, v); } });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game) return;
    let marked = false;
    try { marked = !!P.Game.__taReplay; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') waitBeta(inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taReplay' ? true : Reflect.get(target, k, recv); },
    });
  }
  function waitBeta(inst) {
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (inst.interface && inst.coordinate && inst.coordinate.length && inst.player && inst.player.length && inst.mainScene && inst.mainScene.cameras) {
        clearInterval(t);
        foundGame('beta', inst, null);
      } else if (tries > 600) clearInterval(t);
    }, 100);
  }
  function checkHooks() { try { hookClassic(); } catch (e) { console.error(TAG, e); } try { hookPhaser(); } catch (e) { console.error(TAG, e); } }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  checkHooks();
  w.addEventListener('load', () => setTimeout(() => {
    if (found || !w.__taGame) return;
    const g = w.__taGame;
    foundGame(fn(g, 'getMap') ? 'classic' : 'beta', g, null);
  }, 1500));

  // The game reloads public.json every few seconds and redraws the board for
  // anyone who isn't the active player; while the panel is open that would
  // overwrite the replay, so the call is held back until the panel closes.
  let held = null;      // { self, args } of the latest held-back reload
  let holding = false;
  function wrapLoad(f) {
    const name = f.frontend === 'classic' ? 'loadFetchObj' : 'load';
    const g = f.game;
    if (!fn(g, name)) return;
    const orig = g[name];
    g[name] = function (obj) {
      if (obj && obj.game && obj.game.data) f.fetchObj = obj;
      if (holding) { held = { self: this, args: arguments }; try { updateUI(); } catch (e) { /* ignore */ } return undefined; }
      return orig.apply(this, arguments);
    };
    f.runHeld = () => { const h = held; held = null; if (h) { try { orig.apply(h.self, h.args); } catch (e) { console.error(TAG, e); } } };
  }

  // ===========================================================================
  // ADAPTERS: read the match, write the board, camera and screen geometry
  // ===========================================================================
  const rows = (t) => (t && t.key && t.data ? t.data.map((r) => { const o = {}; t.key.forEach((k, i) => { o[k] = r[i]; }); return o; }) : []);

  // a grey, faded copy of a sprite image (canvas), or null if it can't be read
function greyCanvas(img, alpha) {
  try {
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth || img.width; cv.height = img.naturalHeight || img.height;
    if (!cv.width || !cv.height) return null;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, cv.width, cv.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) {
      const v = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
      a[i] = a[i + 1] = a[i + 2] = Math.min(255, Math.round(70 + v * 0.7));
      a[i + 3] = Math.round(a[i + 3] * alpha);
    }
    x.putImageData(d, 0, 0);
    return cv;
  } catch (e) { return null; }
}

function makeAdapter(f) {
    const g = f.game;
    if (f.frontend === 'classic') {
      const map = g.getMap();
      const coords = map.getCoordinates();
      const units = new Map(map.getUnit().map((u) => [u.getUnitId(), u]));
      const players = []; for (let i = 0; i < g.getPlayerCount(); i++) players.push(g.getPlayerByIndex(i));
      return {
        frontend: 'classic', g, coords,
        model() {
          const fo = f.fetchObj;
          if (!f.args || !f.args.initial) throw new Error('starting position not found (the script must run at document-start)');
          if (!fo) throw new Error('game data not loaded yet');
          return {
            coords: coords.map((c) => ({ x: c.getX(), y: c.getY(), tileId: c.getTileData().tile.getTileId() })),
            units: new Map([...units].map(([id, u]) => [id, { health: u.getHealth(), recoil: (fn(u, 'getRecoil') && u.getRecoil()) || 0,
              tile: new Map(u.getTileUnit().map((tu) => [tu.tile.getTileId(), { health: tu.health || 0, heal: tu.heal || 0 }])) }])),
            players: players.map((p, i) => ({ name: p.getUsername() || 'Player ' + (i + 1), color: ((g.getPlayerColor(p) || {}).hex || {}).normal || '#999' })),
            initial: f.args.initial,
            turn: rows(fo.game)[0].turn || [],
            finished: !!g.getFinished(),
            active: g.getPlayerIndex(g.getActivePlayer()),
            me: fn(g, 'getThisPlayer') ? g.getPlayerIndex(g.getThisPlayer()) : -1,
          };
        },
        snapshot() {
          return { cells: coords.map((c) => { const u = c.getUnitData() || {}; return { u: Object.assign({}, u, { progression: u.progression ? JSON.parse(JSON.stringify(u.progression)) : u.progression }), p: c.getTileData().player }; }),
            sel: map.getSelectedCoordinate() };
        },
        restore(s) {
          coords.forEach((c, i) => { c.setUnitData(s.cells[i].u); c.setTileData({ player: s.cells[i].p }); });
          map.clearCaches(); map.setSelectedCoordinate(s.sel || null); g.redraw();
        },
        setTile(i, p) { coords[i].setTileData({ player: p >= 0 ? players[p] : null }); },
        setUnit(i, uid, p, h, t) {
          const c = coords[i];
          if (uid < 0 || p < 0) { c.clearUnitData(); return; }
          const u = units.get(uid);
          c.setUnitData({ unit: u, player: players[p], health: h, attackCount: 0, progression: u ? u.getProgression() : [], tone: t });
        },
        flush() { map.clearCaches(); g.redraw({ shade: false, target: false }); },
        select(i) { map.setSelectedCoordinate(i >= 0 ? coords[i] : null); g.redraw({ shade: false, target: false }); },
        focus(i) { try { g.focus(coords[i]); } catch (e) { /* ignore */ } },
        lock(on) { g.setIsLocked(!!on); },
        locked() { return !!g.getIsLocked(); },
        colorblind() { return fn(g, 'getIsColorblind') && !!g.getIsColorblind(); },
        // screen rect (CSS px) of tile (x, y), and the visible part of the map
        tileRect(x, y) {
          const cv = map.getCanvas(), r = cv.getBoundingClientRect(), k = r.width / (cv.width || 1), z = map.getZoom();
          return { x: r.left + (64 * x + 32 * (y & 1)) * z * k, y: r.top + 52 * y * z * k, w: 64 * z * k, h: 68 * z * k };
        },
        tileAt(sx, sy) {
          const cv = map.getCanvas(), r = cv.getBoundingClientRect(), k = r.width / (cv.width || 1), z = map.getZoom();
          const px = (sx - r.left) / k / z, py = (sy - r.top) / k / z;
          const y = Math.floor(py / 52); return { x: Math.floor((px - 32 * (y & 1)) / 64), y };
        },
        view() {
          let r = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
          const d = g.getDom && g.getDom().map;
          if (d) { const b = d.getBoundingClientRect(); r = { left: Math.max(0, b.left), top: Math.max(0, b.top), right: Math.min(innerWidth, b.right), bottom: Math.min(innerHeight, b.bottom) }; }
          return r;
        },
        replayHost() { try { return g.getDom().replay; } catch (e) { return null; } },
        // grey out units of players you don't watch: the map draws units with
        // unit.getImage(player, tone); hand it a grey copy for those players
        installDim(isDim) {
          const grey = new WeakMap();
          const greyOf = (img) => {
            if (!img || !(img.naturalWidth || img.width)) return img;
            if (!grey.has(img)) grey.set(img, greyCanvas(img, 0.55) || img);
            return grey.get(img);
          };
          for (const u of units.values()) {
            if (u.__taRcDim || typeof u.getImage !== 'function') continue;
            const orig = u.getImage;
            u.getImage = function (player) {
              const img = orig.apply(this, arguments);
              return player && isDim(g.getPlayerIndex(player)) ? greyOf(img) : img;
            };
            u.__taRcDim = true;
          }
        },
        redrawAll() { g.redraw({ shade: false, target: false }); },
      };
    }
    // beta
    const coords = g.coordinate;
    const players = g.player;
    return {
      frontend: 'beta', g, coords,
      model() {
        return {
          coords: coords.map((c) => ({ x: c.x, y: c.y, tileId: c.tile.tile.tileId })),
          units: new Map(g.unit.map((u) => [u.unitId, { health: u.health, recoil: u.recoil || 0,
            tile: new Map(u.tileUnit.map((tu) => [tu.tile.tileId, { health: tu.health || 0, heal: tu.heal || 0 }])) }])),
          players: players.map((p, i) => ({ name: p.username || 'Player ' + (i + 1), color: ((g.getPlayerColor(p) || {}).hex || {}).normal || '#999' })),
          initial: g.initial,
          turn: g.turn || [],
          finished: !!g.finished,
          active: g.getPlayerIndex(g.activePlayer),
          me: g.getPlayerIndex(g.thisPlayer),
        };
      },
      snapshot() {
        return { cells: coords.map((c) => ({ u: Object.assign({}, c.unit, { progression: c.unit.progression ? JSON.parse(JSON.stringify(c.unit.progression)) : c.unit.progression }), p: c.tile.player })),
          sel: g.getSelectedCoordinate() };
      },
      restore(s) {
        coords.forEach((c, i) => { c.unit = s.cells[i].u; c.tile = { player: s.cells[i].p }; });
        g.clearCaches(); if (s.sel) g.setSelectedCoordinate(s.sel); g.changed();
      },
      setTile(i, p) { coords[i].tile = { player: p >= 0 ? players[p] : null }; },
      setUnit(i, uid, p, h, t) {
        const c = coords[i];
        if (uid < 0 || p < 0) { c.clearUnit(); return; }
        const u = g.getUnitById(uid);
        c.unit = { unit: u, player: players[p], health: h, attackCount: 0, progression: u ? u.progression : [], tone: t };
      },
      flush() { g.clearCaches(); g.changed(); },
      select(i) { g.setSelectedCoordinate(i >= 0 ? coords[i] : null); g.changed(); },
      focus(i, ms) { try { g.mainScene.focus(coords[i], ms); } catch (e) { /* ignore */ } },
      lock(on) { g.isLocked = !!on; },
      locked() { return !!g.isLocked; },
      colorblind() { try { return !!g.storage.get('setting_colorblind'); } catch (e) { return false; } },
      tileRect(x, y) {
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / (cv.width || 1), cam = g.mainScene.cameras.main, z = cam.zoom || 1;
        return { x: r.left + (64 * x + 32 * (y & 1) - cam.scrollX) * z * k, y: r.top + (52 * y - cam.scrollY) * z * k, w: 64 * z * k, h: 68 * z * k };
      },
      tileAt(sx, sy) {
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / (cv.width || 1), cam = g.mainScene.cameras.main, z = cam.zoom || 1;
        const wx = (sx - r.left) / k / z + cam.scrollX, wy = (sy - r.top) / k / z + cam.scrollY;
        const y = Math.floor(wy / 52); return { x: Math.floor((wx - 32 * (y & 1)) / 64), y };
      },
      view() {
        const b = g.canvas.getBoundingClientRect();
        return { left: Math.max(0, b.left), top: Math.max(0, b.top), right: Math.min(innerWidth, b.right), bottom: Math.min(innerHeight, b.bottom) };
      },
      replayHost() { try { return g.interface.dom.replay; } catch (e) { return null; } },
      // grey out units of players you don't watch: after the scene draws a
      // tile, its unit sprite is switched to a grey copy of its texture and
      // faded; the scene puts the normal texture back on the next draw
      installDim(isDim) {
        const sc = g.mainScene;
        if (!sc || sc.__taRcDim || typeof sc.showCoordinate !== 'function') return;
        const orig = sc.showCoordinate, SUF = '~ta-rc-grey', tex = g.textures;
        const greyKey = (key) => {
          const k = key + SUF;
          if (tex.exists(k)) return k;
          const cv = greyCanvas(tex.get(key).getSourceImage(), 1);
          if (!cv) return null;
          tex.addCanvas(k, cv);
          return k;
        };
        const set = (o, a) => { if (o && o.setAlpha) o.setAlpha(a); };
        sc.showCoordinate = function (c) {
          const r = orig.apply(this, arguments);
          try {
            const sp = c.sprite, img = sp && sp.unit;
            if (img) {
              const key = img.texture.key, base = key.endsWith(SUF) ? key.slice(0, -SUF.length) : key;
              const dim = !!(c.unit && c.unit.unit && c.unit.player && isDim(g.getPlayerIndex(c.unit.player)));
              const want = dim ? greyKey(base) || base : base;
              if (want !== key) img.setTexture(want);
              set(img, dim ? 0.6 : 1);
              if (sp.health && (dim || img.__taRcDim)) { set(sp.health.rect, dim ? 0.45 : 0.9); set(sp.health.text, dim ? 0.5 : 1); }
              img.__taRcDim = dim;
            }
          } catch (e) { /* drawing must never break */ }
          return r;
        };
        sc.__taRcDim = true;
      },
      redrawAll() { g.changed(); },
    };
  }

  // ===========================================================================
  // SIMULATOR: the engines' replay() rules on typed arrays
  // ===========================================================================
  const LONG = { move: 'm', retreat: 'r', build: 'b', capture: 'c', heal: 'h' };
  function norm(a) {
    if (!Array.isArray(a) || !a.length) return null;
    if (a[0] && a[0].length > 1) return LONG[a[0]] && Array.isArray(a[1]) ? [LONG[a[0]]].concat(a[1]) : null;
    return a;
  }

  function makeBoard(model) {
    const N = model.coords.length, index = new Map();
    model.coords.forEach((c, i) => index.set(c.x + ',' + c.y, i));
    const B = {
      N, index,
      owner: new Int16Array(N).fill(-1), uid: new Int16Array(N).fill(-1), up: new Int16Array(N).fill(-1),
      uh: new Int16Array(N), ut: new Int16Array(N),
      at: (x, y) => { const i = index.get(x + ',' + y); return i === undefined ? -1 : i; },
    };
    B.has = (i) => i >= 0 && B.uid[i] >= 0;
    B.clear = (i) => { B.uid[i] = -1; B.up[i] = -1; B.uh[i] = 0; B.ut[i] = 0; };
    B.ring = (i) => { const c = model.coords[i]; return RING[c.y & 1].map(([dx, dy]) => B.at(c.x + dx, c.y + dy)); };
    B.unit = (i) => model.units.get(B.uid[i]);
    B.tileUnit = (i) => { const u = B.unit(i); return u ? u.tile.get(model.coords[i].tileId) : undefined; };
    // the engines' damage rule: a unit survives only with more health than the damage
    // (null counts as 0, a missing value removes the unit, exactly like `health > x`)
    B.hurt = (i, d) => { if (!B.has(i)) return; if (d !== undefined && B.uh[i] > (d || 0)) B.uh[i] -= (d || 0); else B.clear(i); };
    B.copy = () => ({ owner: B.owner.slice(), uid: B.uid.slice(), up: B.up.slice(), uh: B.uh.slice(), ut: B.ut.slice() });
    B.load = (s) => { B.owner.set(s.owner); B.uid.set(s.uid); B.up.set(s.up); B.uh.set(s.uh); B.ut.set(s.ut); };
    return B;
  }

  function setupInitial(model, B) {
    for (const r of rows(model.initial)) {
      const i = B.at(r.x, r.y);
      if (i < 0) continue;
      if (r.tilePlayer != null) B.owner[i] = r.tilePlayer - 1;
      if (r.unitPlayer != null && r.unitId != null) {
        const u = model.units.get(r.unitId);
        B.uid[i] = r.unitId; B.up[i] = r.unitPlayer - 1;
        B.uh[i] = r.unitHealth != null ? r.unitHealth : (u ? u.health : 0);
        B.ut[i] = r.unitTone || 0;
      }
    }
  }

  // events: one list for the whole match. { t: 'start'|'act'|'end', r, p, k?, a?, n? }
  //   start: the player's units get the tile's health (lava, ...)
  //   act:   action k of n in the turn
  //   end:   each of the player's unit-11s that didn't start capturing this
  //          turn takes the base (only when the engine does it, see below)
  function buildEvents(model) {
    const ev = [], R = model.turn.length, last = R - 1, og = model.active;
    for (let i = 0; i < R; i++) {
      const round = model.turn[i] || [];
      for (let j = 0; j < round.length; j++) {
        if (!(i < last || j <= og || model.finished)) continue;
        const acts = (round[j] || []).map(norm).filter(Boolean);
        ev.push({ t: 'start', r: i, p: j, n: acts.length });
        acts.forEach((a, k) => ev.push({ t: 'act', r: i, p: j, k, n: acts.length, a }));
        if (i < last || j < og) ev.push({ t: 'end', r: i, p: j, n: acts.length, acts });
      }
    }
    return ev;
  }

  // Applies one event. Returns the tiles that changed (for the end event: the captured bases).
  function apply(model, B, e) {
    if (e.t === 'start') {
      for (let i = 0; i < B.N; i++) {
        if (B.uid[i] < 0 || B.up[i] !== e.p) continue;
        const tu = B.tileUnit(i), u = B.unit(i);
        if (tu && u) B.uh[i] = Math.min(u.health, B.uh[i] + tu.health);
      }
      return null;
    }
    if (e.t === 'end') {
      const took = [];
      for (let i = 0; i < B.N; i++) {
        if (B.uid[i] !== CAPTURE_UNIT || B.up[i] !== e.p) continue;
        const c = model.coords[i];
        if (e.acts.some((a) => a[0] === 'c' && a[1] === c.x && a[2] === c.y)) continue;
        B.owner[i] = e.p; B.clear(i); took.push(i);
      }
      return took;
    }
    const a = e.a, k = a[0];
    if (k === 'm' || k === 'r') {
      const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
      if (i < 0 || j < 0 || i === j) return null;
      B.uid[j] = B.uid[i]; B.up[j] = B.up[i]; B.uh[j] = B.uh[i]; B.ut[j] = B.ut[i];
      B.clear(i);
    } else if (k === 'b') {
      const i = B.at(a[1], a[2]), u = model.units.get(a[3]);
      if (i < 0) return null;
      B.uid[i] = a[3]; B.up[i] = B.owner[i]; B.uh[i] = u ? u.health : 0; B.ut[i] = a[4] || 0;
    } else if (k === 'c') {
      const i = B.at(a[1], a[2]);
      if (B.has(i)) B.uid[i] = CAPTURE_UNIT;
    } else if (k === 'h') {
      const i = B.at(a[1], a[2]);
      if (!B.has(i)) return null;
      const tu = B.tileUnit(i), u = B.unit(i);
      if (tu && u) B.uh[i] = Math.min(B.uh[i] + tu.heal, u.health);
    } else if (k === 'a') {
      const i = B.at(a[1], a[2]), j = B.at(a[3], a[4]);
      if (i < 0 || j < 0) return null;
      const atk = a[5], back = a[6], sp1 = a[7], sp2 = a[8];
      if (sp1 != null && sp1.length) B.ring(j).forEach((n, s) => B.hurt(n, sp1[s]));
      if (sp2 != null && sp2.length) B.ring(i).forEach((n, s) => B.hurt(n, sp2[s]));
      if (back !== null && back > 0) B.hurt(i, back);
      if (atk !== null && atk > 0) B.hurt(j, atk);
      const rec = (n) => { const u = B.unit(n); return u ? u.recoil : 0; };
      if (B.has(i) && rec(i) > 0) B.hurt(i, rec(i));
      if (back > 0 && B.has(j) && rec(j) > 0) B.hurt(j, rec(j));
    } else if (k === 'f') {
      const j = B.at(a[3], a[4]), u = B.unit(j);
      if (B.has(j) && u) B.uh[j] = Math.min(u.health, B.uh[j] + a[5]);
    }
    return null;
  }

  // The match as a timeline: events, the board before each turn start
  // (snapshots) and the round / turn starts for stepping.
  function makeTimeline(model) {
    const events = buildEvents(model);
    const B = makeBoard(model);
    setupInitial(model, B);
    const snaps = new Map([[0, B.copy()]]);
    events.forEach((e, idx) => { if (e.t === 'start' && idx > 0) snaps.set(idx, B.copy()); apply(model, B, e); });
    const final = B.copy();
    const turnStarts = [], roundStarts = [];
    events.forEach((e, idx) => {
      if (e.t !== 'start') return;
      turnStarts.push(idx);
      if (!roundStarts.length || events[roundStarts[roundStarts.length - 1]].r !== e.r) roundStarts.push(idx);
    });
    const snapIdx = [...snaps.keys()].sort((a, b) => a - b);
    return { model, events, snaps, snapIdx, final, turnStarts, roundStarts, E: events.length };
  }

  // the tiles an event happens on (for the view filter and the camera)
  function eventTiles(T, B, e) {
    if (e.t === 'act') {
      const a = e.a, out = [B.at(a[1], a[2])];
      if (a.length >= 5 && 'mraf'.indexOf(a[0]) !== -1) out.push(B.at(a[3], a[4]));
      return out.filter((i) => i >= 0);
    }
    if (e.t === 'end') {
      const out = [];
      for (let i = 0; i < B.N; i++) {
        if (B.uid[i] !== CAPTURE_UNIT || B.up[i] !== e.p) continue;
        const c = T.model.coords[i];
        if (!e.acts.some((a) => a[0] === 'c' && a[1] === c.x && a[2] === c.y)) out.push(i);
      }
      return out;
    }
    return [];
  }

  // ===========================================================================
  // CONTROLLER
  // ===========================================================================
  const SKEY = 'ta-replay-control';
  const DEFAULTS = { speed: 3, view: 'follow' };
  const settings = Object.assign({}, DEFAULTS, { left: null, top: null, folded: false, scale: 1 });
  try { Object.assign(settings, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* ignore */ }
  if (!(settings.speed >= 0 && settings.speed <= 6)) settings.speed = 3;
  if (['follow', 'mine', 'area'].indexOf(settings.view) === -1) settings.view = 'follow';
  const SCALE_MIN = 0.6, SCALE_MAX = 1.8;
  const clampScale = (v) => Math.max(SCALE_MIN, Math.min(SCALE_MAX, +v || 1));
  settings.scale = clampScale(settings.scale);
  const saveSettings = () => { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
  // the panel changed an option the settings window shows (speed, where): tell an open window
  const optionSaved = () => { saveSettings(); document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: 'replay-control' } })); };

  // ---- settings window (settings.user.js), if installed ----------------------
  // Only speed and "where" are settings; the panel's position, size, folded state,
  // the drawn area and the watched players are not.
  const settingsDef = {
    id: 'replay-control', name: 'Replay Control', version: '1.0.0',
    description: 'The Control button in the replay controls opens the replay panel.',
    options: [
      { key: 'speed', type: 'choice', label: 'Speed', list: true,
        choices: SPEED_LABEL.map((l, i) => ({ value: i, label: l })) },
      { key: 'view', type: 'choice', label: 'Where',
        help: 'Follow: the camera jumps to each action you watch. My view: the camera stays put; only actions on screen play, the rest happens instantly. Area: only actions inside your area play (draw it with the area button in the panel).',
        choices: [{ value: 'follow', label: 'Follow' }, { value: 'mine', label: 'My view' }, { value: 'area', label: 'Area' }] },
    ],
    get: () => settings,
    set(key, value) {
      if (key === 'speed') { const n = +value; if (!(n >= 0 && n <= 6)) return; settings.speed = n; }
      else if (key === 'view') { if (['follow', 'mine', 'area'].indexOf(value) === -1) return; settings.view = value; }
      else return;
      saveSettings();
      if (typeof updateUI === 'function') updateUI();
    },
    reset() { Object.assign(settings, DEFAULTS); saveSettings(); if (typeof updateUI === 'function') updateUI(); },
  };
  const joinSettings = () => document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
  joinSettings();
  document.addEventListener('ta-settings:hello', joinSettings);
  const gameId = () => new URLSearchParams(location.search).get('gameId') || '0';
  const areaKey = () => 'ta-replay-area-' + gameId();
  let area = null; // { x0, y0, x1, y1 } in tiles
  const loadArea = () => { try { area = JSON.parse(localStorage.getItem(areaKey()) || 'null'); } catch (e) { area = null; } };
  const saveArea = () => { try { if (area) localStorage.setItem(areaKey(), JSON.stringify(area)); else localStorage.removeItem(areaKey()); } catch (e) { /* ignore */ } };

  let A = null;        // adapter
  let T = null;        // timeline
  let B = null;        // board at `pos`
  let shown = null;    // what is written on the game's map now
  let live = null;     // snapshot of the live board when the panel opened
  let pos = 0;         // number of events applied
  let watch = new Set(); // empty = everyone
  let playing = false, runId = 0;
  let ui = null;

  // write the differences between B and what the map shows
  function render() {
    const N = B.N;
    for (let i = 0; i < N; i++) {
      if (shown.owner[i] !== B.owner[i]) { A.setTile(i, B.owner[i]); shown.owner[i] = B.owner[i]; }
      if (shown.uid[i] !== B.uid[i] || shown.up[i] !== B.up[i] || shown.uh[i] !== B.uh[i] || shown.ut[i] !== B.ut[i]) {
        A.setUnit(i, B.uid[i], B.up[i], B.uh[i], B.ut[i]);
        shown.uid[i] = B.uid[i]; shown.up[i] = B.up[i]; shown.uh[i] = B.uh[i]; shown.ut[i] = B.ut[i];
      }
    }
    A.flush();
  }

  function seek(target) {
    target = Math.max(0, Math.min(T.E, target | 0));
    if (target < pos || !B) {
      let s = 0;
      for (const k of T.snapIdx) { if (k <= target) s = k; else break; }
      B.load(T.snaps.get(s)); pos = s;
    }
    while (pos < target) apply(T.model, B, T.events[pos++]);
    render();
    A.select(-1);
    updateUI();
  }

  const watched = (p) => !watch.size || watch.has(p);
  // grey out units of players you don't watch (only while the panel is open)
  const isDim = (p) => !!ui && watch.size > 0 && p >= 0 && !watch.has(p);
  const watchChanged = () => { updateUI(); if (A) A.redrawAll(); };
  function inView(tiles) {
    if (settings.view === 'follow') return true;
    if (settings.view === 'area') {
      if (!area) return true;
      return tiles.some((i) => { const c = T.model.coords[i]; return c.x >= area.x0 && c.x <= area.x1 && c.y >= area.y0 && c.y <= area.y1; });
    }
    const v = A.view();
    return tiles.some((i) => {
      const c = T.model.coords[i], r = A.tileRect(c.x, c.y), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      return cx >= v.left && cx <= v.right && cy >= v.top && cy <= v.bottom;
    });
  }
  function shouldAnimate(e) {
    if (e.t === 'start' || SPEEDS[settings.speed] === 0 || !watched(e.p)) return null;
    const tiles = eventTiles(T, B, e);
    if (!tiles.length || !inView(tiles)) return null;
    return tiles;
  }

  // waits `f` speed units; the speed is read again while waiting (changes apply
  // at once); pause holds the wait. false = stopped (seek, close, pause+step).
  function wait(id, f) {
    return new Promise((res) => {
      let spent = 0, last = performance.now();
      const tick = () => {
        if (id !== runId) return res(false);
        const now = performance.now();
        if (playing) spent += now - last;
        last = now;
        if (spent >= SPEEDS[settings.speed] * f) return res(true);
        setTimeout(tick, 20);
      };
      tick();
    });
  }
  const camMs = () => { const s = SPEEDS[settings.speed]; return s === 0 || s > 500 ? 250 : Math.min(250, s / 2); };
  const focusOn = (i) => { if (settings.view === 'follow') A.focus(i, camMs()); };

  async function play() {
    if (playing) return;
    if (pos >= T.E) seek(startPos());
    playing = true;
    const id = ++runId;
    updateUI();
    while (id === runId && pos < T.E) {
      // run instant events up to the next one to watch
      let tiles = null;
      while (pos < T.E && !(tiles = shouldAnimate(T.events[pos]))) apply(T.model, B, T.events[pos++]);
      if (pos >= T.E) break;
      render();
      updateUI();
      const e = T.events[pos];
      const a = e.t === 'act' ? e.a[0] : 'end';
      A.select(tiles[0]); focusOn(tiles[0]);
      if (!(await wait(id, 1))) return;
      if (a === 'm' || a === 'r') A.select(tiles[1] != null ? tiles[1] : tiles[0]);
      apply(T.model, B, T.events[pos++]);
      render();
      if ((a === 'm' || a === 'r') && tiles[1] != null) A.select(tiles[1]);
      else if ((a === 'a' || a === 'f') && B.has(tiles[0])) A.select(tiles[0]);
      else A.select(-1);
      updateUI();
      if (!(await wait(id, 1))) return;
    }
    if (id !== runId) return;
    render(); A.select(-1);
    playing = false;
    updateUI();
  }
  function pause() { if (playing) { playing = false; runId++; updateUI(); } }

  // stepping
  const nextIn = (list, p) => list.find((x) => x > p);
  const prevIn = (list, p) => { let r = -1; for (const x of list) { if (x < p) r = x; else break; } return r; };
  function stepAction(d) {
    pause();
    if (d > 0) {
      let n = pos; while (n < T.E && T.events[n].t !== 'act') n++;
      if (n >= T.E) { seek(T.E); return; }
      const tiles = eventTiles(T, B, T.events[n]);
      seek(n + 1);
      const e = T.events[n], k = e.a[0];
      const t = (k === 'm' || k === 'r') ? tiles[1] : tiles[0];
      if (t != null && (B.has(t) || k === 'c')) { A.select(t); focusOn(t); }
    } else {
      let m = pos - 1; while (m >= 0 && T.events[m].t !== 'act') m--;
      if (m < 0) { seek(0); return; }
      seek(m);
      const tiles = eventTiles(T, B, T.events[m]);
      if (tiles.length) { A.select(tiles[0]); focusOn(tiles[0]); }
    }
    updateUI();
  }
  function turnList() { return T.turnStarts.filter((x) => watched(T.events[x].p)); }
  function stepTurn(d) {
    pause();
    const list = turnList();
    const t = d > 0 ? nextIn(list, pos) : prevIn(list, pos);
    seek(t == null || t < 0 ? (d > 0 ? T.E : 0) : t);
  }
  function stepRound(d) {
    pause();
    const t = d > 0 ? nextIn(T.roundStarts, pos) : prevIn(T.roundStarts, pos);
    seek(t == null || t < 0 ? (d > 0 ? T.E : 0) : t);
  }

  // where the panel starts: right after my last finished turn (what happened
  // since), else at the start of the last round
  function startPos() {
    const me = T.model.me;
    let p = -1;
    if (me >= 0) T.events.forEach((e, idx) => { if (e.p === me && (e.t === 'end' || (e.t === 'act' && e.k === e.n - 1))) p = idx + 1; });
    if (p > 0 && p < T.E) { while (p < T.E && T.events[p].p === me) p++; return p; }
    return T.roundStarts.length ? T.roundStarts[T.roundStarts.length - 1] : 0;
  }

  function label() {
    const m = T.model;
    if (pos >= T.E) return { short: 'Now', long: 'Now · the live board' };
    const e = T.events[pos], name = m.players[e.p] ? m.players[e.p].name : 'Player ' + (e.p + 1);
    const step = e.t === 'act' ? (e.k + 1) + '/' + e.n : e.t === 'start' ? '0/' + e.n : e.n + '/' + e.n;
    return { short: 'R' + (e.r + 1), name, color: m.players[e.p] ? m.players[e.p].color : '#666', step, round: e.r + 1 };
  }

  function open() {
    if (!found) { console.warn(TAG, 'game not found yet'); return; }
    if (ui && ui.root.isConnected) return;
    A = A || makeAdapter(found);
    if (A.locked()) { alert('The game is busy (a replay is running?). Try again in a moment.'); return; }
    let model;
    try { model = A.model(); } catch (e) { alert('Replay Control: ' + (e.message || e)); return; }
    if (!model.turn.length) { alert('Replay Control: no rounds played yet.'); return; }
    T = makeTimeline(model);
    live = A.snapshot();
    holding = true;
    A.lock(true);
    try { A.installDim(isDim); } catch (e) { console.error(TAG, e); }
    B = makeBoard(model);
    // what the map shows: start from a state nothing matches, so the first render writes all
    shown = { owner: new Int16Array(B.N).fill(-2), uid: new Int16Array(B.N).fill(-2), up: new Int16Array(B.N).fill(-2), uh: new Int16Array(B.N).fill(-2), ut: new Int16Array(B.N).fill(-2) };
    pos = 0; B.load(T.snaps.get(0));
    watch = new Set();
    loadArea();
    buildUI();
    seek(startPos());
  }
  function close() {
    pause();
    runId++;
    if (ui) { if (ui.onView) { removeEventListener('resize', ui.onView); if (w.visualViewport) { w.visualViewport.removeEventListener('resize', ui.onView); w.visualViewport.removeEventListener('scroll', ui.onView); } } ui.root.remove(); if (ui.box) ui.box.remove(); if (ui.drawLayer) ui.drawLayer.remove(); cancelAnimationFrame(ui.raf); ui = null; }
    if (live) { try { A.restore(live); } catch (e) { console.error(TAG, e); } live = null; }
    if (A) A.lock(false);
    holding = false;
    if (found && found.runHeld) found.runHeld();
  }

  // ===========================================================================
  // UI (house style: white panel, yellow frame, the game's Bootstrap buttons)
  // ===========================================================================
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
  const ICON = {
    rback: ['fa-fast-backward', '⏮'], tback: ['fa-backward', '«'], aback: ['fa-step-backward', '‹'],
    play: ['fa-play', '▶'], pause: ['fa-pause', '❚❚'],
    afwd: ['fa-step-forward', '›'], tfwd: ['fa-forward', '»'], rfwd: ['fa-fast-forward', '⏭'],
    down: ['fa-chevron-down', '▾'], up: ['fa-chevron-up', '▴'], x: ['fa-times', '×'], area: ['fa-vector-square', '▭'],
  };
  const ic = (k) => (hasFA() ? `<span class="fa fa-fw ${ICON[k][0]}" aria-hidden="true"></span>` : ICON[k][1]);
  const LOGO = '<svg class="ta-rc-logo" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 14.5 4.75v6.5L8 15 1.5 11.25v-6.5z" fill="#ffd538" stroke="#333" stroke-width="1"/><path d="M6.5 5.5v5l4-2.5z" fill="#333"/></svg>';

  function addStyle() {
    if (document.getElementById('ta-rc-style')) return;
    const st = document.createElement('style');
    st.id = 'ta-rc-style';
    st.textContent = `
      #ta-rc { position: fixed; z-index: 10010; width: 330px; box-sizing: border-box; background: rgba(255,255,255,.95);
        border: 2px solid #ffd538; border-radius: 8px; box-shadow: 0 2px 8px rgba(0,0,0,.25); padding: 6px 8px 8px;
        font: 13px/1.4 "Open Sans", system-ui, sans-serif; color: #222; display: flex; flex-direction: column; gap: 7px;
        transition: opacity .2s; user-select: none; }
      #ta-rc.ta-rc-playing { opacity: .6; }
      #ta-rc.ta-rc-playing:hover { opacity: 1; }
      #ta-rc .ta-rc-logo { width: 16px; height: 16px; flex: none; }
      #ta-rc .ta-rc-head { display: flex; align-items: center; gap: 6px; cursor: move; }
      #ta-rc .ta-rc-pos { flex: 1; font-size: 12px; color: #666; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #ta-rc .ta-rc-ib { width: 26px; height: 26px; border: 0; background: transparent; border-radius: 4px; color: #666; padding: 0;
        display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
      #ta-rc .ta-rc-ib:hover { color: #222; background: #f1f3f5; }
      #ta-rc input[type=range] { width: 100%; margin: 0; }
      #ta-rc .ta-rc-tr { display: flex; justify-content: center; }
      #ta-rc .ta-rc-tr .btn, #ta-rc .ta-rc-where .btn { padding: 3px 8px; font-size: 12px; font-weight: 600; }
      #ta-rc .ta-rc-tr .ta-rc-play { min-width: 46px; background: #ffd538; border-color: #e0b800; color: #222; }
      #ta-rc .ta-rc-speed { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; }
      #ta-rc .ta-rc-speed span { width: 50px; text-align: right; }
      #ta-rc hr { margin: 0; border: 0; border-top: 1px solid #eee; opacity: 1; }
      #ta-rc .ta-rc-dots { display: flex; justify-content: space-between; gap: 3px; flex-wrap: wrap; }
      #ta-rc .ta-rc-dot { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #fff; padding: 0; cursor: pointer;
        box-shadow: 0 0 0 1px rgba(0,0,0,.25); font: 700 10px/18px "Open Sans", sans-serif; color: #000; text-shadow: 0 0 2px #fff; }
      #ta-rc .ta-rc-dot.on { box-shadow: 0 0 0 2px #222; }
      #ta-rc .ta-rc-dot.off { opacity: .25; }
      #ta-rc .ta-rc-hint { font-size: 11px; color: #666; display: flex; justify-content: space-between; gap: 8px; margin-top: -3px; }
      #ta-rc .ta-rc-hint a { color: #0d6efd; cursor: pointer; white-space: nowrap; }
      #ta-rc .ta-rc-where { display: flex; gap: 6px; align-items: center; }
      #ta-rc .ta-rc-where .btn-group { flex: 1; }
      #ta-rc .ta-rc-where .btn.active { background: #ffd538; border-color: #e0b800; color: #222; }
      #ta-rc .ta-rc-note { font-size: 11px; color: #8a6100; background: #fff3cd; border-radius: 5px; padding: 3px 6px; }
      #ta-rc.ta-rc-folded { width: auto; flex-direction: row; align-items: center; border-radius: 14px; padding: 3px 6px 3px 8px; gap: 6px; }
      #ta-rc.ta-rc-folded > :not(.ta-rc-head) { display: none; }
      #ta-rc.ta-rc-folded .ta-rc-pos { flex: none; }
      #ta-rc .ta-rc-badge { display: none; min-width: 18px; padding: 0 6px; border-radius: 9px; font-size: 11px; font-weight: 700;
        line-height: 18px; color: #fff; background: #555; }
      #ta-rc.ta-rc-folded .ta-rc-badge, #ta-rc.ta-rc-folded .ta-rc-fplay { display: inline-flex; }
      #ta-rc .ta-rc-fplay { display: none; }
      #ta-rc-area { position: fixed; z-index: 10005; pointer-events: none; border: 2px dashed #ffd538; background: rgba(255,213,56,.08);
        box-shadow: 0 0 0 1px rgba(0,0,0,.35); }
      #ta-rc-draw { position: fixed; inset: 0; z-index: 10006; cursor: crosshair; background: rgba(0,0,0,.15); }
      #ta-rc-draw .ta-rc-tip { position: fixed; left: 50%; top: 12px; transform: translateX(-50%); background: #212529; color: #fff;
        font: 12px "Open Sans", sans-serif; padding: 5px 10px; border-radius: 6px; }
      .ta-rc-open { margin-left: 4px; }
    `;
    document.head.appendChild(st);
  }

  function buildUI() {
    addStyle();
    const root = document.createElement('div');
    root.id = 'ta-rc';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Replay control');
    root.innerHTML = `
      <div class="ta-rc-head" data-k="head">
        ${LOGO}<strong>Replay</strong>
        <span class="ta-rc-pos" data-k="pos"></span>
        <span class="ta-rc-badge" data-k="badge"></span>
        <button type="button" class="ta-rc-ib ta-rc-fplay" data-k="fplay" aria-label="Play or pause" title="Play / pause"></button>
        <button type="button" class="ta-rc-ib" data-k="fold" aria-label="Fold down" title="Fold down"></button>
        <button type="button" class="ta-rc-ib" data-k="close" aria-label="Close replay" title="Close (back to the live board)">${ic('x')}</button>
      </div>
      <input type="range" class="form-range" data-k="slider" min="0" max="1" step="1" aria-label="Position in the match" title="Drag to any point">
      <div class="ta-rc-tr"><div class="btn-group" role="group" aria-label="Step">
        <button type="button" class="btn btn-light border" data-k="rback" title="Round back" aria-label="Round back">${ic('rback')}</button>
        <button type="button" class="btn btn-light border" data-k="tback" title="Turn back (watched players)" aria-label="Turn back">${ic('tback')}</button>
        <button type="button" class="btn btn-light border" data-k="aback" title="Action back" aria-label="Action back">${ic('aback')}</button>
        <button type="button" class="btn ta-rc-play" data-k="play" title="Play / pause" aria-label="Play or pause"></button>
        <button type="button" class="btn btn-light border" data-k="afwd" title="Action forward" aria-label="Action forward">${ic('afwd')}</button>
        <button type="button" class="btn btn-light border" data-k="tfwd" title="Turn forward (watched players)" aria-label="Turn forward">${ic('tfwd')}</button>
        <button type="button" class="btn btn-light border" data-k="rfwd" title="Round forward" aria-label="Round forward">${ic('rfwd')}</button>
      </div></div>
      <label class="ta-rc-speed">Speed <input type="range" class="form-range" data-k="speed" min="0" max="6" step="1" aria-label="Speed"><span data-k="speedl"></span></label>
      <hr>
      <div class="ta-rc-dots" data-k="dots"></div>
      <div class="ta-rc-hint"><span data-k="whint"></span><a data-k="all" role="button"></a></div>
      <div class="ta-rc-where">
        <div class="btn-group" role="group" aria-label="Where">
          <button type="button" class="btn btn-light border" data-v="follow" title="The camera jumps to each action you watch">Follow</button>
          <button type="button" class="btn btn-light border" data-v="mine" title="The camera stays put; only actions on screen play, the rest happens instantly">My view</button>
          <button type="button" class="btn btn-light border" data-v="area" title="Only actions inside your area play">Area</button>
        </div>
        <button type="button" class="btn btn-light border" data-k="draw" title="Draw the area on the map" aria-label="Draw area">${ic('area')}</button>
      </div>
      <div class="ta-rc-note" data-k="note" hidden>New moves arrived; close the replay to update the board.</div>`;
    document.body.appendChild(root);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel', 'click', 'dblclick', 'keydown']) {
      root.addEventListener(t, (e) => e.stopPropagation());
    }
    const $ = (k) => root.querySelector(`[data-k=${k}]`);
    ui = { root, $, raf: 0, box: null, drawLayer: null };
    // dots
    T.model.players.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ta-rc-dot'; b.style.background = p.color;
      b.title = p.name; b.setAttribute('aria-label', p.name); b.dataset.p = String(i);
      if (A.colorblind()) b.textContent = String.fromCharCode(65 + i);
      b.onclick = () => { if (watch.has(i)) watch.delete(i); else watch.add(i); watchChanged(); };
      $('dots').appendChild(b);
    });
    $('all').onclick = () => { watch.clear(); watchChanged(); };
    $('slider').max = String(T.E);
    $('slider').oninput = () => { pause(); seek(+$('slider').value); };
    $('speed').value = String(settings.speed);
    $('speed').oninput = () => { settings.speed = +$('speed').value; optionSaved(); updateUI(); };
    $('play').onclick = $('fplay').onclick = () => (playing ? pause() : play());
    $('aback').onclick = () => stepAction(-1); $('afwd').onclick = () => stepAction(1);
    $('tback').onclick = () => stepTurn(-1); $('tfwd').onclick = () => stepTurn(1);
    $('rback').onclick = () => stepRound(-1); $('rfwd').onclick = () => stepRound(1);
    $('close').onclick = close;
    $('fold').onclick = () => { settings.folded = !settings.folded; saveSettings(); updateUI(); place(); };
    root.querySelectorAll('[data-v]').forEach((b) => {
      b.onclick = () => {
        settings.view = b.dataset.v; optionSaved();
        if (settings.view === 'area' && !area) startDraw();
        updateUI();
      };
    });
    $('draw').onclick = () => (ui.drawLayer ? stopDraw() : startDraw());
    // drag by the header (positions are kept in screen pixels, see place())
    $('head').addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const v = vport(), cur = screenPos();
      const px = (e.clientX - v.offsetLeft) * v.scale, py = (e.clientY - v.offsetTop) * v.scale;
      const dx = px - cur.x, dy = py - cur.y;
      const move = (ev) => {
        const w2 = vport();
        settings.left = (ev.clientX - w2.offsetLeft) * w2.scale - dx;
        settings.top = (ev.clientY - w2.offsetTop) * w2.scale - dy;
        place();
      };
      // capture phase: the panel stops pointer events from bubbling up to the window
      const up = () => {
        removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
        const c = screenPos(); settings.left = c.x; settings.top = c.y;
        saveSettings();
      };
      addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
      e.preventDefault();
    });
    // double-click the header: back to normal size
    $('head').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) zoomPanel(1, null); });
    // touchpad pinch (Chrome / Firefox / Edge send it as ctrl + wheel): scale the
    // panel instead of zooming the whole page; the point under the fingers stays put
    root.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomPanel(settings.scale * Math.exp(-e.deltaY * 0.01), e);
    }, { passive: false });
    // Safari pinch
    let gs = 1;
    root.addEventListener('gesturestart', (e) => { e.preventDefault(); gs = settings.scale; });
    root.addEventListener('gesturechange', (e) => { e.preventDefault(); zoomPanel(gs * e.scale, e); });
    root.addEventListener('gestureend', (e) => e.preventDefault());
    // keep it on screen when the window or the page zoom / scroll changes
    ui.onView = () => place();
    addEventListener('resize', ui.onView);
    if (w.visualViewport) { w.visualViewport.addEventListener('resize', ui.onView); w.visualViewport.addEventListener('scroll', ui.onView); }
    place();
    // the area outline follows the camera
    const loop = () => { if (!ui) return; drawArea(); ui.raf = requestAnimationFrame(loop); };
    ui.raf = requestAnimationFrame(loop);
  }

  // The panel always sits on the visible screen and keeps its own size, also when
  // the page is pinch-zoomed or scrolled: positions are screen pixels inside the
  // visual viewport, and the panel is scaled by its own size / the page zoom.
  const vport = () => {
    const v = w.visualViewport;
    return v ? { offsetLeft: v.offsetLeft, offsetTop: v.offsetTop, scale: v.scale || 1, W: v.width * (v.scale || 1), H: v.height * (v.scale || 1) }
      : { offsetLeft: 0, offsetTop: 0, scale: 1, W: innerWidth, H: innerHeight };
  };
  // size of the panel on screen
  const screenSize = () => ({ w: (ui.root.offsetWidth || 330) * settings.scale, h: (ui.root.offsetHeight || 230) * settings.scale });
  // where the panel is on screen (top-left, screen px), saved or default, kept inside the screen
  function screenPos() {
    const v = vport(), z = screenSize();
    let x = settings.left, y = settings.top;
    if (x == null || y == null) {
      if (A.frontend === 'beta') { x = 84; y = v.H - z.h - 64; } else { x = v.W - z.w - 12; y = v.H - z.h - 12; }
    }
    return { x: Math.max(0, Math.min(v.W - z.w, x)), y: Math.max(0, Math.min(v.H - z.h, y)) };
  }
  function place() {
    if (!ui) return;
    const v = vport(), p = screenPos(), s = ui.root.style;
    s.right = s.bottom = 'auto';
    s.left = (v.offsetLeft + p.x / v.scale) + 'px';
    s.top = (v.offsetTop + p.y / v.scale) + 'px';
    s.transformOrigin = '0 0';
    const k = settings.scale / v.scale;
    s.transform = Math.abs(k - 1) < 0.001 ? '' : `scale(${k})`;
  }
  // new panel size; `at` (an event) is the point that stays under the fingers
  function zoomPanel(next, at) {
    next = clampScale(next);
    if (!ui || Math.abs(next - settings.scale) < 0.001) return;
    const v = vport(), cur = screenPos();
    const ax = at ? (at.clientX - v.offsetLeft) * v.scale : cur.x, ay = at ? (at.clientY - v.offsetTop) * v.scale : cur.y;
    const f = next / settings.scale;
    settings.left = ax - (ax - cur.x) * f;
    settings.top = ay - (ay - cur.y) * f;
    settings.scale = next;
    place();
    clearTimeout(ui.zt); ui.zt = setTimeout(saveSettings, 300);
  }

  function updateUI() {
    if (!ui || !T) return;
    const { root, $ } = ui;
    const L = label();
    const pos1 = pos >= T.E ? 'Now · the live board' : `${L.short} · <strong style="color:${L.color}">${escapeHtml(L.name)}</strong> · ${L.step}`;
    $('pos').innerHTML = pos1;
    $('pos').title = pos >= T.E ? 'End of the log: the board as it is now' : `Round ${L.round}, ${L.name}'s turn, action ${L.step}`;
    $('slider').value = String(pos);
    $('play').innerHTML = ic(playing ? 'pause' : 'play');
    $('fplay').innerHTML = ic(playing ? 'pause' : 'play');
    $('speed').value = String(settings.speed);
    $('speedl').textContent = SPEED_LABEL[settings.speed];
    $('badge').textContent = SPEED_LABEL[settings.speed];
    $('fold').innerHTML = ic(settings.folded ? 'up' : 'down');
    $('fold').title = settings.folded ? 'Open' : 'Fold down';
    root.classList.toggle('ta-rc-folded', !!settings.folded);
    root.classList.toggle('ta-rc-playing', playing);
    root.querySelectorAll('.ta-rc-dot').forEach((b) => {
      const p = +b.dataset.p, on = watch.has(p);
      b.classList.toggle('on', on); b.classList.toggle('off', watch.size > 0 && !on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('whint').textContent = watch.size ? `Watching ${watch.size} of ${T.model.players.length} · others jump instantly` : 'Watching everyone · click a colour to watch only them';
    $('all').textContent = watch.size ? 'watch everyone' : '';
    root.querySelectorAll('[data-v]').forEach((b) => b.classList.toggle('active', b.dataset.v === settings.view));
    $('draw').classList.toggle('active', !!ui.drawLayer);
    $('note').hidden = !held;
    place(); // the size may have changed (fold, note)
  }
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // area outline on the map (screen position recomputed every frame)
  function drawArea() {
    const showIt = ui && settings.view === 'area' && area && !settings.folded;
    if (!showIt) { if (ui && ui.box) ui.box.style.display = 'none'; return; }
    if (!ui.box) { ui.box = document.createElement('div'); ui.box.id = 'ta-rc-area'; document.body.appendChild(ui.box); }
    const a = A.tileRect(area.x0, area.y0), b = A.tileRect(area.x1, area.y1);
    const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
    const s = ui.box.style;
    s.display = ''; s.left = x0 + 'px'; s.top = y0 + 'px'; s.width = (x1 - x0) + 'px'; s.height = (y1 - y0) + 'px';
  }
  function startDraw() {
    if (!ui || ui.drawLayer) return;
    const L = document.createElement('div');
    L.id = 'ta-rc-draw';
    L.innerHTML = '<div class="ta-rc-tip">Drag a box over the area to watch · click the area button again to cancel</div>';
    const rect = document.createElement('div');
    rect.id = 'ta-rc-area'; rect.style.display = 'none';
    L.appendChild(rect);
    let start = null;
    L.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; e.preventDefault(); e.stopPropagation(); });
    L.addEventListener('pointermove', (e) => {
      if (!start) return;
      const s = rect.style; s.display = '';
      s.left = Math.min(start.x, e.clientX) + 'px'; s.top = Math.min(start.y, e.clientY) + 'px';
      s.width = Math.abs(e.clientX - start.x) + 'px'; s.height = Math.abs(e.clientY - start.y) + 'px';
    });
    L.addEventListener('pointerup', (e) => {
      if (!start) return;
      const a = A.tileAt(Math.min(start.x, e.clientX), Math.min(start.y, e.clientY)), b = A.tileAt(Math.max(start.x, e.clientX), Math.max(start.y, e.clientY));
      start = null;
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) >= 1) {
        area = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
        saveArea();
        settings.view = 'area'; optionSaved();
      }
      stopDraw();
    });
    for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel', 'click']) L.addEventListener(t, (e) => e.stopPropagation());
    document.body.appendChild(L);
    ui.drawLayer = L;
    updateUI();
  }
  function stopDraw() { if (ui && ui.drawLayer) { ui.drawLayer.remove(); ui.drawLayer = null; } updateUI(); }

  // ---- the button next to the game's replay controls ----
  function placeButton(f) {
    addStyle();
    const ad = makeAdapter(f);
    const host = ad.replayHost();
    const ensure = () => {
      if (document.querySelector('.ta-rc-open')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ta-rc-open btn ' + (f.frontend === 'beta' ? 'btn-light border' : 'btn-secondary btn-sm');
      b.innerHTML = (hasFA() ? '<span class="fa fa-fw fa-sliders-h"></span>' : '') + ' <span class="d-none d-xl-inline-block">Control</span>';
      b.title = 'Replay control: pick players, step through turns, change speed';
      b.setAttribute('aria-label', 'Replay control');
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); open(); };
      for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend']) b.addEventListener(t, (e) => e.stopPropagation());
      if (host && host.isConnected) {
        const target = (f.frontend === 'beta' && host.querySelector('.input-group')) || host.querySelector('p') || host;
        target.appendChild(b);
      } else {
        b.style.cssText = 'position:fixed;right:12px;bottom:56px;z-index:9998';
        document.body.appendChild(b);
      }
    };
    ensure();
    if (host) new MutationObserver(ensure).observe(host, { childList: true, subtree: true });
  }
  onGame((f) => {
    const go = () => setTimeout(() => placeButton(f), 0);
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  });

  w.TA = Object.assign(w.TA || {}, {
    replayControl: {
      open, close, play, pause,
      state: () => (T ? { pos, E: T.E, playing, watch: [...watch], speed: settings.speed, view: settings.view, area, label: label() } : null),
      _: { makeTimeline, makeBoard, setupInitial, apply, buildEvents, seek, stepAction, stepTurn, stepRound, setWatch: (l) => { watch = new Set(l); watchChanged(); }, isDim,
        setSpeed: (v) => { settings.speed = v; updateUI(); }, setView: (v) => { settings.view = v; updateUI(); }, setArea: (a) => { area = a; updateUI(); },
        zoomPanel: (v) => zoomPanel(v, null), board: () => B, timeline: () => T, adapter: () => A, found: () => found, startPos: () => startPos() },
    },
  });
}

// Inject into the page context (Tampermonkey, Violentmonkey, Greasemonkey 4).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taReplayControlPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => { if (document.documentElement) { obs.disconnect(); run(); } });
  obs.observe(document, { childList: true });
})();