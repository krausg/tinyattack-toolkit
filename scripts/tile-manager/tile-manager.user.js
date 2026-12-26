// ==UserScript==
// @name         Tiny Attack - Tile Manager
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/tile-manager/tile-manager.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/tile-manager/tile-manager.user.js
// @description  Swap the look of the board's tiles, by tile type: single tiles or a whole tileset. Import and export tilesets (one file to share, or a PNG sheet + JSON to draw on) and single tiles as PNG. Several sets, switch any time; "Original" is always there. Tiles can have animations (add a PNG strip); the Tile Animation script plays them on the board. Only the picture on your own board changes: nothing is sent, the rules and the other scripts see the original tiles. Joins the Settings window. Works on the classic (view.html) and the beta (test.html) frontend.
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
 * A tile picture is known by "<skinId>-<colour>": 5-0 = Grass, 1-0 = Land Base neutral,
 * 1-2 = Land Base of the 2nd player colour. Every tile that shows that picture changes.
 *
 * Tileset file (format 1), see tile-manager.md:
 *   { format: 'tinyattack-tiles', version: 1, id, name, author, tile: { w: 64, h: 68 },
 *     image: 'my-set.png' | 'data:image/png;base64,…',
 *     tiles: [{ skin: 5, title: 'Grass', images: { '0': [x, y] },
 *               anims: [{ name, mode: 'over' | 'full', play, frames: [[x, y, ms], …] }] }] }
 *   play (may be missing) = when: 'once' any time (default), 'loop' always running, or only
 *   'idle' now and then, 'hover' mouse over, 'unit' a unit enters or leaves.
 *
 * Only the board is touched: classic = drawImage of the board's canvas, beta = the texture
 * of the tile sprites (own texture names). tile.getImage() and the game's textures stay
 * the originals, so Mini-map, Time-lapse … keep their colours.
 *
 * Console: TA.tileManager.open(), .sets(), .use(id | null), .image(skinId, colour)
 * For Tile Animation (it says when and where, this script draws): .anims(), .tiles(), .units(),
 * .at(clientX, clientY), .play(x, y, n, { unit }), .loops([[x, y, n], …]); event 'ta-tiles:changed'
 */

function taTileManagerPage() {
  'use strict';
  const ID = 'tile-manager', VERSION = '1.0.0', TAG = '[TA-tile-manager]', w = window;
  try { if (JSON.parse(localStorage.getItem('ta-settings:off') || '[]').includes(ID)) { console.log(TAG, 'turned off in Settings'); return; } } catch (e) { /* storage blocked: run */ }

  const TW = 64, TH = 68, COLS = 16, FORMAT = 'tinyattack-tiles';
  const CDN = 'https://cdn.tinyattack.com/img/skin/';
  // the known tile pictures (from the map editor, 2026-12): [skinId, tileId, title]; the match adds new ones
  const CATALOGUE = [[118,19,"Bridge (Deep)"],[119,19,"Bridge (Deep)"],[120,19,"Bridge (Deep)"],[114,17,"Bridge (Regular)"],[115,17,"Bridge (Regular)"],[116,17,"Bridge (Regular)"],[117,18,"Bridge (Shallow)"],[121,18,"Bridge (Shallow)"],[122,18,"Bridge (Shallow)"],[161,21,"City"],[4,4,"Desert"],[61,4,"Cactus"],[62,4,"Snakes"],[70,4,"Star Fish"],[71,4,"Crab"],[72,4,"Beach Ball"],[73,4,"Shells"],[74,4,"Red Chairs"],[75,4,"Blue Chairs"],[76,4,"Umbrella"],[77,4,"Sand Castle"],[136,4,"Beach umbrella, towels, cooler"],[9,9,"Forest"],[57,9,"Autumn"],[58,9,"Dead Trees"],[59,9,"Palm Trees"],[60,9,"Forest (Round)"],[124,9,"Cherry Blossoms"],[125,9,"White Blossoms"],[126,9,"Tent in Forest"],[150,9,"Apple Trees"],[5,5,"Grass"],[46,5,"Grass (Flowers)"],[56,5,"Butterflies"],[68,5,"Birds"],[69,5,"Squirrel"],[78,5,"Loki"],[79,5,"Judith"],[80,5,"Sparky"],[99,5,"Bunnies"],[103,5,"Tulips"],[104,5,"Lillies"],[105,5,"Daffodils"],[106,5,"Chicks"],[107,5,"Easter Baskets"],[108,5,"Easter Eggs"],[109,5,"Horse"],[127,5,"Campsite"],[133,5,"Lil' Piggy"],[134,5,"Cows"],[137,5,"Disc Golf Basket"],[138,5,"Chickens"],[139,5,"Sheep"],[147,5,"Pumpkins"],[148,5,"Graveyard"],[151,5,"Pride Flags, Grass"],[152,5,"Water Fountain"],[153,5,"Bird Bath"],[217,5,"Bees Bees Bees"],[227,5,"Sunflowers"],[200,25,"Guard Tower"],[6,6,"Hospital"],[11,12,"Lava"],[7,7,"Mountains"],[94,7,"Goat"],[95,7,"Climber, German"],[154,7,"Pride Flag, Mountains"],[162,22,"Road"],[163,22,"Road"],[164,22,"Road"],[165,22,"Road"],[166,22,"Road"],[167,22,"Road"],[168,22,"Road"],[169,22,"Road"],[170,22,"Road"],[171,22,"Road"],[172,22,"Road"],[173,22,"Road"],[174,22,"Road"],[175,22,"Road"],[176,22,"Road"],[177,22,"Road"],[178,22,"Road"],[201,26,"Snow"],[8,8,"Swamp"],[89,8,"Toxic Barrels"],[90,8,"Vulture"],[91,8,"Crows"],[92,8,"Skeletons"],[93,8,"Bats"],[132,8,"Cattails"],[14,15,"Water (Deep)"],[51,15,"Life Preserver"],[54,15,"School of Fish"],[55,15,"Shark"],[135,15,"Orca Whale"],[10,10,"Water (Regular)"],[145,10,"Turtle Swimming"],[146,10,"The Kraken!"],[214,10,"Mermaid"],[215,10,"Sunken Pirate Ship"],[216,10,"Sunken Ship"],[182,23,"Water (Rocky)"],[13,14,"Water (Shallow)"],[143,14,"Flamingos"],[144,14,"Lilly Pads"],[3,3,"Airport Base"],[1,1,"Land Base"],[123,20,"Mines"],[82,16,"Missile Silo"],[2,2,"Naval Base"]];
  const fn = (o, k) => o && typeof o[k] === 'function';
  const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (o, k) => { const g = 'get' + k[0].toUpperCase() + k.slice(1); return fn(o, g) ? o[g]() : o[k]; };
  const loadImage = (src) => new Promise((ok, no) => { const im = new Image(); im.crossOrigin = 'Anonymous'; im.onload = () => ok(im); im.onerror = () => no(new Error('picture not loaded')); im.src = src; });
  const ROW = 52; // from one row of tiles to the next
  const canvas = (cw, ch) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; return c; };

  // ---------------------------------------------------------------------------
  // storage: sets in IndexedDB, which one is on in localStorage (both still named after the
  // script's first name, Tile Look, so tilesets saved with v0.1.0 are kept)
  // set = { id, name, author, img: { '5-0': dataURL }, anims: { 5: [{ name, mode, play, frames: [{ src, ms }] }] } }
  // ---------------------------------------------------------------------------
  const SKEY = 'ta-tile-look', DEFAULTS = { active: '' };
  const S = Object.assign({}, DEFAULTS, safe(() => JSON.parse(localStorage.getItem(SKEY) || '{}'), {}));
  const save = () => safe(() => localStorage.setItem(SKEY, JSON.stringify(S)));
  let sets = [];
  let dbP = null;
  const db = () => dbP || (dbP = new Promise((ok, no) => {
    const r = indexedDB.open('ta-tile-look', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('sets', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const store = async (mode, f) => {
    const d = await db();
    return new Promise((ok, no) => { const t = d.transaction('sets', mode), r = f(t.objectStore('sets')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error || new Error('not saved')); });
  };
  const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const uniqueName = (n) => { let k = n, i = 2; while (sets.some((s) => s.name === k)) k = n + ' ' + i++; return k; };
  const activeSet = () => sets.find((s) => s.id === S.active) || null;
  async function putSet(s) {
    await store('readwrite', (o) => o.put(s));
    const i = sets.findIndex((q) => q.id === s.id);
    if (i < 0) sets.push(s); else sets[i] = s;
  }

  // ---------------------------------------------------------------------------
  // the pictures on the board
  // ---------------------------------------------------------------------------
  let A = null;                 // the frontend's adapter
  let pics = new Map(), anims = new Map(), applyNo = 0;
  async function apply() {
    const no = ++applyNo, s = activeSet(), m = new Map(), an = new Map();
    if (s) await Promise.all(Object.keys(s.img).map(async (k) => { try { m.set(k, await loadImage(s.img[k])); } catch (e) { console.warn(TAG, 'tile', k, 'is not readable'); } }));
    if (s) await Promise.all(Object.keys(s.anims || {}).map(async (skin) => {
      try {
        an.set(+skin, await Promise.all(s.anims[skin].map(async (a) => {
          const pic = await Promise.all(a.frames.map(async (f) => ({ im: await loadImage(f.src), n: ++frameNo }))); let end = 0;
          return { name: a.name, full: a.mode === 'full', play: a.play || 'once', pic, ends: a.frames.map((f) => (end += f.ms)), ms: end };
        })));
      } catch (e) { console.warn(TAG, 'the animations of tile', skin, 'are not readable'); }
    }));
    if (no !== applyNo) return; // a newer choice is on its way
    stopAll(); pics = m; anims = an;
    if (A) safe(() => A.show());
    document.dispatchEvent(new CustomEvent('ta-tiles:changed'));
  }
  async function use(id) {
    S.active = id && sets.some((s) => s.id === id) ? id : '';
    save(); await apply(); told(); render();
  }

  function classicAdapter(g) {
    const map = () => g.getMap(), keys = new WeakMap(), shades = new WeakMap();
    let dark = new Set(), drawn = 0, over = null, last = '';
    const scratch = canvas(TW, TH).getContext('2d', { willReadFrequently: true });
    // the game's shade is a black, half transparent hexagon (its outlines are empty in the middle)
    const isShade = (img) => { if (!shades.has(img)) { const p = img.width === TW && img.height === TH ? img.getContext('2d').getImageData(32, 34, 1, 1).data : [1, 0, 0, 0]; shades.set(img, !p[0] && !p[1] && !p[2] && p[3] > 60 && p[3] < 200); } return shades.get(img); };
    const keyOf = (img) => {
      if (!img || !img.src) return null;
      if (!keys.has(img)) { const m = /\/img\/skin\/(\d+)\/(\d+)\.png/.exec(img.src); keys.set(img, m && tileSkins().has(+m[1]) ? m[1] + '-' + m[2] : null); }
      return keys.get(img);
    };
    return {
      name: 'classic', game: g,
      ready: () => map().getCoordinates().length > 0 && !!map().getCanvas(),
      hook() {
        const x = map().getCanvas().getContext('2d'), orig = x.drawImage, clear = x.clearRect;
        x.drawImage = function (img, ...rest) {
          if (img.getContext && anims.size && isShade(img)) { const z = map().getZoom(), y = Math.round(rest[1] / (ROW * z)); dark.add(Math.round((rest[0] / z - (y % 2) * TW / 2) / TW) + ',' + y); }
          const k = pics.size ? keyOf(img) : null; return orig.call(this, (k && pics.get(k)) || img, ...rest);
        };
        x.clearRect = function () { dark.clear(); drawn++; return clear.apply(this, arguments); }; // a redraw starts
      },
      show: () => g.redraw(),
      coords: () => map().getCoordinates(), X: (c) => c.getX(), Y: (c) => c.getY(), unit: (c) => c.hasUnitData(),
      skin: (c) => { const t = c.getTileData(); return t.skinId || t.tile.getSkinId(); },
      board: () => map().getCanvas(),
      toBoard(cx, cy) { const cv = map().getCanvas(), q = cv.getBoundingClientRect(), z = map().getZoom(); return [(cx - q.left) * cv.width / q.width / z, (cy - q.top) * cv.height / q.height / z]; },
      view() { const b = seen(map().getCanvas()); return b ? this.toBoard(b[0], b[1]).concat(this.toBoard(b[2], b[3])) : null; },
      // a canvas of our own over the visible part of the board; what the game drew on top of
      // a tile (unit, labels, shade) is left out or drawn again, so it looks as if it were behind
      paint(cells) {
        const cv = map().getCanvas(), b = cells.length ? seen(cv) : null;
        if (!b) { if (over) { over.remove(); over = null; last = ''; } return; }
        if (!over || over.previousSibling !== cv) { if (over) over.remove(); over = canvas(1, 1); over.id = 'ta-tileman-over'; over.style.cssText = 'position:absolute;pointer-events:none;left:0;top:0;margin:0;image-rendering:pixelated'; cv.after(over); last = ''; }
        const q = cv.getBoundingClientRect(), k = q.width / cv.width, z = map().getZoom(), ow = Math.ceil((b[2] - b[0]) / k), oh = Math.ceil((b[3] - b[1]) / k);
        const ox = Math.floor((b[0] - q.left) / k), oy = Math.floor((b[1] - q.top) / k), sig = [ox, oy, ow, oh, drawn, cells.map((e) => e.key).join()].join();
        const at = over.getBoundingClientRect(), dx = q.left + ox * k - at.left, dy = q.top + oy * k - at.top;
        if (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3) { over.style.left = parseFloat(over.style.left) + dx + 'px'; over.style.top = parseFloat(over.style.top) + dy + 'px'; }
        if (sig === last) return;
        last = sig;
        if (over.width !== ow || over.height !== oh) { over.width = ow; over.height = oh; }
        over.style.width = ow * k + 'px'; over.style.height = oh * k + 'px';
        const x = over.getContext('2d'); x.imageSmoothingEnabled = false; x.clearRect(0, 0, ow, oh);
        const teams = g.getIsTeamNumber(), blind = g.getIsColorblind(), team = (p) => teams && p.getTeam() !== null;
        // the game's label boxes, rounded as it does on small maps
        const box = (bx, by) => scratch.clearRect(Math.floor(bx * z) / z, Math.floor(by * z) / z, 20, 14);
        for (const { c, pics: list } of cells) {
          const cx = c.getX(), cy = c.getY(), px = (TW * cx + (cy % 2) * TW / 2) * z - ox, py = ROW * cy * z - oy;
          const t = c.getTileData(), u = c.hasUnitData() ? c.getUnitData() : null, sh = dark.has(cx + ',' + cy);
          if (!u && !sh && !(t.player && (blind || team(t.player)))) { for (const p of list) x.drawImage(p.im, px, py, TW * z, TH * z); continue; }
          scratch.clearRect(0, 0, TW, TH);
          for (const p of list) scratch.drawImage(p.im, 0, 0);
          if (sh) { scratch.globalCompositeOperation = 'source-atop'; scratch.fillStyle = 'rgba(0,0,0,.5)'; scratch.fillRect(0, 0, TW, TH); }
          if (u) { scratch.globalCompositeOperation = 'destination-out'; scratch.drawImage(u.unit.getImage(u.player, u.tone), 0, 0, TW, TH); box(34, 41); if (team(u.player)) box(34, 27); if (blind) box(34, 13); }
          scratch.globalCompositeOperation = 'source-over';
          if (t.player) { if (team(t.player)) box(10, 41); if (blind) box(10, 27); }
          x.drawImage(scratch.canvas, px, py, TW * z, TH * z);
        }
      },
      onMap: () => map().getCoordinates().map((c) => { const t = c.getTileData(); return { skin: t.skinId || t.tile.getSkinId(), tile: t.tile }; }),
      players: () => g.getPlayerCount(), colors: () => g.getColors(), cache: () => g.getCacheNumber(),
    };
  }
  function betaAdapter(g) {
    const texKey = (k) => 'tatl' + applyNo + '-' + k;
    const own = (c) => { const t = c.tile; return (t.skinId ?? t.tile.skinId) + '-' + (t.player === null ? 0 : g.getPlayerIndex(t.player) + 1); };
    const still = (c) => { const k = own(c); return pics.has(k) && g.textures.exists(texKey(k)) ? texKey(k) : 'skin-' + k; };
    // the still tile with these frames on it, as a texture
    const composed = (c, e) => {
      const key = texKey(own(c) + '~' + e.key);
      if (!g.textures.exists(key)) { const cv = canvas(TW, TH), x = cv.getContext('2d'); x.drawImage(g.textures.get(still(c)).getSourceImage(), 0, 0, TW, TH); for (const p of e.pics) x.drawImage(p.im, 0, 0); g.textures.addCanvas(key, cv); mine.push(key); }
      return key;
    };
    let mine = [], playing = new Map();
    return {
      name: 'beta', game: g,
      ready: () => !!(g.mainScene && fn(g.mainScene, 'showCoordinate') && g.coordinate.length && g.coordinate[0].posX !== undefined),
      hook() {
        const sc = g.mainScene, orig = sc.showCoordinate;
        sc.showCoordinate = function (c) {
          const r = orig.apply(this, arguments);
          if (c.sprite.tile && (pics.size || playing.size)) c.sprite.tile.setTexture(playing.has(c) ? composed(c, playing.get(c)) : still(c));
          return r;
        };
      },
      show() {
        // off the old set's textures first, then drop them
        for (const c of g.coordinate) if (c.sprite.tile && c.sprite.tile.texture.key.startsWith('tatl')) c.sprite.tile.setTexture('skin-' + own(c));
        for (const k of mine) g.textures.remove(k);
        mine = []; playing = new Map();
        for (const [k, im] of pics) { g.textures.addImage(texKey(k), im); mine.push(texKey(k)); }
        g.changed();
      },
      coords: () => g.coordinate, X: (c) => c.x, Y: (c) => c.y, unit: (c) => c.hasUnit(), skin: (c) => c.tile.skinId ?? c.tile.tile.skinId,
      board: () => g.canvas,
      toBoard(cx, cy) { const q = g.canvas.getBoundingClientRect(), p = g.mainScene.cameras.main.getWorldPoint((cx - q.left) * g.canvas.width / q.width, (cy - q.top) * g.canvas.height / q.height); return [p.x, p.y]; },
      view() { const v = g.mainScene.cameras.main.worldView; return [v.x, v.y, v.right, v.bottom]; },
      // the tile's sprite gets the frame: units, labels and shade are above it anyway
      paint(cells) {
        const now = new Map(cells.map((e) => [e.c, e])), was = playing; playing = now;
        for (const c of was.keys()) if (!now.has(c) && c.sprite.tile) c.sprite.tile.setTexture(still(c));
        for (const [c, e] of now) if (c.sprite.tile && (!was.has(c) || was.get(c).key !== e.key)) c.sprite.tile.setTexture(composed(c, e));
      },
      onMap: () => g.coordinate.map((c) => ({ skin: c.tile.skinId ?? c.tile.tile.skinId, tile: c.tile.tile })),
      players: () => g.player.length, colors: () => g.colors, cache: () => g.cacheNumber,
    };
  }

  // the part of an element that is on the screen: [left, top, right, bottom], or null
  function seen(el) {
    const d = document.documentElement, q = el.getBoundingClientRect(), b = [Math.max(q.left, 0), Math.max(q.top, 0), Math.min(q.right, d.clientWidth), Math.min(q.bottom, d.clientHeight)];
    for (let p = el.parentElement; p && p !== document.body && p !== d; p = p.parentElement) {
      const s = getComputedStyle(p); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const o = p.getBoundingClientRect(), l = o.left + p.clientLeft, t = o.top + p.clientTop;
      b[0] = Math.max(b[0], l); b[1] = Math.max(b[1], t); b[2] = Math.min(b[2], l + p.clientWidth); b[3] = Math.min(b[3], t + p.clientHeight);
    }
    return b[2] - b[0] > 1 && b[3] - b[1] > 1 ? b : null;
  }

  // ---------------------------------------------------------------------------
  // animations on the board: Tile Animation says when and where, this draws them.
  // A short one plays once on a tile, loops run in step on all their tiles; both can be on
  // the same tile (a fish in moving water). Loops leave out tiles with a unit.
  // ---------------------------------------------------------------------------
  let frameNo = 0, raf = 0, short = new Map(), loop = new Map(); // coordinate -> { a, t0, unit }
  let byXY = null, byList = null;
  const at = (x, y) => { const l = A.coords(); if (byList !== l || byXY.size !== l.length) { byList = l; byXY = new Map(l.map((c) => [A.X(c) + ',' + A.Y(c), c])); } return byXY.get(x + ',' + y) || null; };
  const frameOf = (a, t) => a.pic[a.ends.findIndex((e) => t < e)] || null;
  function tick() {
    raf = 0;
    const now = performance.now(), cells = [];
    for (const [c, p] of short) if (now - p.t0 >= p.a.ms || (!p.unit && A.unit(c))) short.delete(c);
    for (const [c, a] of loop) if (!short.has(c) && !A.unit(c)) { const f = frameOf(a, now % a.ms); cells.push({ c, pics: [f], key: f.n }); }
    for (const [c, p] of short) {
      const f = frameOf(p.a, now - p.t0), l = !p.a.full && loop.has(c) && !A.unit(c) ? frameOf(loop.get(c), now % loop.get(c).ms) : null;
      cells.push({ c, pics: l ? [l, f] : [f], key: (l ? l.n + '+' : '') + f.n });
    }
    safe(() => A.paint(cells));
    if (short.size || loop.size) wake();
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
  function stopAll() { short.clear(); loop.clear(); if (raf) cancelAnimationFrame(raf); raf = 0; if (A) safe(() => A.paint([])); }
  const board = {
    // { skin: [{ name, play, ms }] } of the set that is on
    anims: () => Object.fromEntries([...anims].map(([skin, l]) => [skin, l.map((a) => ({ name: a.name, play: a.play, ms: a.ms }))])),
    // the tiles on the screen: [{ x, y, skin, unit }]
    tiles() {
      const v = safe(() => A.view(), null), out = [];
      if (v) for (const c of A.coords()) { const x = A.X(c), y = A.Y(c), px = TW * x + (y % 2) * TW / 2, py = ROW * y; if (px + TW > v[0] && px < v[2] && py + TH > v[1] && py < v[3]) out.push({ x, y, skin: A.skin(c), unit: A.unit(c) }); }
      return out;
    },
    units: () => A.coords().filter((c) => A.unit(c)).map((c) => A.X(c) + ',' + A.Y(c)),
    // the tile under a point of the window, or null (also when something else covers the board there)
    at(cx, cy) {
      if (document.elementFromPoint(cx, cy) !== A.board()) return null;
      const [bx, by] = A.toBoard(cx, cy), y0 = Math.floor(by / ROW); let best = null, d0 = 1e9;
      for (const y of [y0 - 1, y0]) { const x = Math.floor((bx - (((y % 2) + 2) % 2) * TW / 2) / TW), c = at(x, y), d = Math.hypot(bx - (x + 0.5) * TW - (y % 2) * TW / 2, by - y * ROW - TH / 2); if (c && d < d0) { d0 = d; best = c; } }
      return best && d0 < 36 ? { x: A.X(best), y: A.Y(best), skin: A.skin(best), unit: A.unit(best) } : null;
    },
    // play animation n of that tile once; false if there is none, one is playing, or a unit is on it (unless { unit: true }: behind it)
    play(x, y, n, o) {
      const c = at(x, y), a = c && (anims.get(A.skin(c)) || [])[n], u = !!(o && o.unit);
      if (!a || short.has(c) || (!u && A.unit(c))) return false;
      short.set(c, { a, t0: performance.now(), unit: u }); wake(); return true;
    },
    loops(list) {
      loop = new Map(); for (const [x, y, n] of list) { const c = at(x, y), a = c && (anims.get(A.skin(c)) || [])[n]; if (a) loop.set(c, a); }
      wake();
    },
    playing: () => ({ short: short.size, loops: loop.size }),
  };

  // every tile picture: { skin, tileId, title, owned, onMap }
  let cat = null;
  function catalogue() {
    if (cat) return cat;
    const m = new Map(), types = new Map();
    for (const [skin, tileId, title] of CATALOGUE) m.set(skin, { skin, tileId, title, owned: OWNED.includes(tileId), onMap: false });
    if (A) for (const q of A.onMap()) {
      const id = get(q.tile, 'tileId'), title = get(q.tile, 'title');
      if (!m.has(q.skin)) m.set(q.skin, { skin: q.skin, tileId: id, title: title, owned: !!get(q.tile, 'isPlayer'), onMap: true });
      const e = m.get(q.skin); e.onMap = true; e.owned = !!get(q.tile, 'isPlayer'); types.set(id, title);
    }
    const list = [...m.values()];
    for (const e of list) { const base = list.find((q) => q.tileId === e.tileId); e.type = types.get(e.tileId) || base.title; }
    if (A) cat = list;
    return list;
  }
  const OWNED = [1, 2, 3, 16, 20];
  let skinsSet = null;
  const tileSkins = () => skinsSet || (skinsSet = new Set(catalogue().map((e) => e.skin)));
  // the picture keys: this map (with this match's player colours), or every one
  function keysFor(all) {
    const out = [], n = A.colors().length - 1;
    for (const e of catalogue()) if (all || e.onMap) for (let p = 0; p <= (e.owned ? (all ? n : A.players()) : 0); p++) out.push({ e, p, k: e.skin + '-' + p });
    return out;
  }
  const original = (k) => { const [s, p] = k.split('-'); return CDN + s + '/' + p + '.png?t=' + A.cache(); };
  const colourName = (p) => (p ? (A.colors()[p] || {}).name || 'player ' + p : 'neutral');
  const label = (q) => q.e.title + (q.e.owned ? ', ' + colourName(q.p) : '');

  // ---------------------------------------------------------------------------
  // templates
  // ---------------------------------------------------------------------------
  // the game's hexagon, pixel row by pixel row
  function hexRows(x, inset) { for (let y = inset; y < TH - inset; y++) { const h = Math.min(32, 2 * Math.min(y, TH - 1 - y) + 2) - inset * (y < 16 || y > 51 ? 2 : 1); if (h > 0) x.fillRect(32 - h, y, 2 * h, 1); } }
  const FLAT = { 21: '#8d8d95', 4: '#e6cf6a', 9: '#2f8a3a', 5: '#7ccf5a', 25: '#a07c4f', 6: '#f4f4f4', 12: '#c0391b', 7: '#b09a72', 26: '#dfe9f2', 8: '#6f7a3c', 15: '#1f57c4', 10: '#3f8fee', 23: '#5f86a8', 14: '#7cc4f5' };
  const LETTER = { 1: 'L', 2: 'N', 3: 'A', 16: 'S', 20: 'M' };
  function flatTile(q) {
    const c = canvas(TW, TH), x = c.getContext('2d'), hex = (A.colors()[q.p] || {}).hex || {};
    // rim: black for bases, a darker shade for terrain
    x.fillStyle = q.e.owned ? '#000' : FLAT[q.e.tileId]; hexRows(x, 0);
    if (!q.e.owned) { x.fillStyle = 'rgba(0,0,0,.18)'; hexRows(x, 0); }
    x.fillStyle = q.e.owned ? hex.normal || '#999' : FLAT[q.e.tileId]; hexRows(x, q.e.owned ? 3 : 1);
    if (q.e.owned) { x.fillStyle = '#fff'; x.fillRect(22, 22, 20, 22); x.fillStyle = '#000'; x.font = 'bold 20px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(LETTER[q.e.tileId] || '?', 32, 34); }
    return c.toDataURL('image/png');
  }
  async function fromTemplate(kind) {
    const s = { id: newId(), name: '', author: '', img: {}, anims: {} };
    let failed = 0;
    if (kind === 'plain') { s.name = 'Plain colours'; for (const q of keysFor(true)) if (q.e.owned || FLAT[q.e.tileId]) s.img[q.k] = flatTile(q); }
    else if (kind === 'empty') s.name = 'My tiles';
    else {
      s.name = 'Copy of the originals';
      const list = keysFor(kind === 'all');
      note(`Loading ${list.length} tiles…`);
      for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(async (q) => {
        try { const im = await loadImage(original(q.k)), c = canvas(TW, TH); c.getContext('2d').drawImage(im, 0, 0); s.img[q.k] = c.toDataURL('image/png'); } catch (e) { failed++; }
      }));
    }
    s.name = uniqueName(s.name);
    await putSet(s); await use(s.id);
    note(failed ? `${failed} tiles could not be loaded and are left out.` : `"${s.name}" is ready.`);
  }

  // ---------------------------------------------------------------------------
  // export / import
  // ---------------------------------------------------------------------------
  const PLAY = { once: 'any time', loop: 'always running', idle: 'now and then', hover: 'mouse over the tile', unit: 'a unit enters or leaves' };
  const fileName = (s) => (s.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'tiles');
  async function pack(s, embed) {
    const byKey = new Map(catalogue().map((e, i) => [e.skin, { e, i }]));
    const skins = [...new Set(Object.keys(s.img).map((k) => +k.split('-')[0]).concat(Object.keys(s.anims || {}).map(Number)))]
      .sort((a, b) => (byKey.has(a) ? byKey.get(a).i : 1e6 + a) - (byKey.has(b) ? byKey.get(b).i : 1e6 + b));
    const cells = [], add = (src) => { cells.push(src); const n = cells.length - 1; return [(n % COLS) * TW, Math.floor(n / COLS) * TH]; };
    const tiles = skins.map((skin) => {
      const t = { skin, title: byKey.has(skin) ? byKey.get(skin).e.title : '', images: {} };
      for (const k of Object.keys(s.img).filter((q) => +q.split('-')[0] === skin).sort((a, b) => a.split('-')[1] - b.split('-')[1])) t.images[k.split('-')[1]] = add(s.img[k]);
      const an = (s.anims || {})[skin];
      if (an && an.length) t.anims = an.map((a) => Object.assign({ name: a.name, mode: a.mode }, a.play && a.play !== 'once' ? { play: a.play } : {}, { frames: a.frames.map((f) => add(f.src).concat(f.ms)) }));
      return t;
    });
    const c = canvas(COLS * TW, Math.max(1, Math.ceil(cells.length / COLS)) * TH), x = c.getContext('2d');
    await Promise.all(cells.map(async (src, n) => x.drawImage(await loadImage(src), (n % COLS) * TW, Math.floor(n / COLS) * TH)));
    const json = { format: FORMAT, version: 1, id: s.id, name: s.name, author: s.author || '', tile: { w: TW, h: TH }, image: embed ? c.toDataURL('image/png') : fileName(s) + '.png', tiles };
    return { json, sheet: c };
  }
  // read a tileset file (already parsed); png = the sheet as an image
  function unpack(j, png) {
    if (!j || j.format !== FORMAT || !Array.isArray(j.tiles)) throw new Error("This isn't a Tiny Attack tileset file.");
    if (j.version !== 1) throw new Error('This tileset was made with a newer version of Tile Manager.');
    if (j.tile && (j.tile.w !== TW || j.tile.h !== TH)) throw new Error(`Tiles must be ${TW} × ${TH} px; this set has ${j.tile.w} × ${j.tile.h}.`);
    const cut = (r, what) => {
      const [x, y] = Array.isArray(r) ? r : [];
      if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x + TW <= png.width && y + TH <= png.height)) throw new Error(`${what}: its place is outside the picture.`);
      const c = canvas(TW, TH); c.getContext('2d').drawImage(png, x, y, TW, TH, 0, 0, TW, TH);
      return c.toDataURL('image/png');
    };
    const s = { id: typeof j.id === 'string' && /^[\w-]{1,40}$/.test(j.id) ? j.id : newId(), name: String(j.name || 'Tileset').slice(0, 60), author: String(j.author || '').slice(0, 60), img: {}, anims: {} };
    for (const t of j.tiles) {
      const skin = Number(t && t.skin);
      if (!Number.isInteger(skin) || skin < 1) throw new Error('A tile in the file has no valid "skin" number.');
      const what = String(t.title || 'Tile ' + skin);
      for (const p of Object.keys(t.images || {})) if (/^\d{1,2}$/.test(p)) s.img[skin + '-' + Number(p)] = cut(t.images[p], what);
      const an = (Array.isArray(t.anims) ? t.anims : []).map((a) => ({
        name: String(a.name || 'animation').slice(0, 40), mode: a.mode === 'full' ? 'full' : 'over', play: PLAY[a.play] ? a.play : 'once',
        frames: (Array.isArray(a.frames) ? a.frames : []).map((f) => ({ src: cut(f, what), ms: Math.max(20, Math.min(10000, Number(f[2]) || 120)) })),
      })).filter((a) => a.frames.length);
      if (an.length) s.anims[skin] = an;
    }
    return s;
  }
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  }
  const toBlob = (c) => new Promise((ok) => c.toBlob(ok, 'image/png'));
  async function exportSet(how) {
    const s = activeSet();
    if (!s) return;
    const { json, sheet } = await pack(s, how === 'share'), n = fileName(s);
    download(new Blob([JSON.stringify(json, null, how === 'share' ? 0 : 1)], { type: 'application/json' }), n + (how === 'share' ? '.tiles.json' : '.json'));
    if (how === 'draw') download(await toBlob(sheet), n + '.png');
    note(how === 'share' ? 'Saved as one file; import it with "Import…".' : 'Saved a PNG and a JSON. Draw on the PNG, then import both files together.');
  }
  const readAs = (f, how) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error(f.name + ' could not be read')); r[how](f); });
  async function tileFrom(file, asAnim) { // asAnim: a single picture is an animation of one frame, not the still tile
    const im = await loadImage(await readAs(file, 'readAsDataURL'));
    if (im.width % TW || im.height % TH) throw new Error(`${file.name}: a tile must be ${TW} × ${TH} px (or several of them side by side for an animation), this is ${im.width} × ${im.height}.`);
    const cut = (x, y) => { const c = canvas(TW, TH); c.getContext('2d').drawImage(im, -x, -y); return c; };
    if (im.width === TW && im.height === TH && !asAnim) return { still: cut(0, 0).toDataURL('image/png') };
    const n = im.width / TW, list = [];
    if (n * im.height / TH > 200) throw new Error(`${file.name}: more than 200 frames.`);
    for (let y = 0; y < im.height; y += TH) for (let x = 0; x < im.width; x += TW) list.push(cut(x, y));
    const px = (c) => c.getContext('2d').getImageData(0, 0, TW, TH).data;
    while (list.length > 1 && px(list[list.length - 1]).every((v, i) => i % 4 < 3 || !v)) list.pop(); // empty places at the end of the sheet
    return { anim: newAnim(file.name.replace(/\.png$/i, ''), list) };
  }
  // frames (canvases) -> an animation; 'full' = its frames cover the whole hexagon
  function newAnim(name, list) {
    const h = canvas(TW, TH).getContext('2d'); hexRows(h, 2);
    const need = h.getImageData(0, 0, TW, TH).data, full = list.every((c) => { const d = c.getContext('2d').getImageData(0, 0, TW, TH).data; for (let i = 3; i < d.length; i += 4) if (need[i] && d[i] < 250) return false; return true; });
    return { name: name.slice(0, 40), mode: full ? 'full' : 'over', play: 'once', frames: list.map((c) => ({ src: c.toDataURL('image/png'), ms: 120 })) };
  }
  // something to try it out with: a dot going round
  function testAnim() {
    return newAnim('test', [...Array(12)].map((_, i) => { const c = canvas(TW, TH), x = c.getContext('2d'), t = i / 12 * 2 * Math.PI; x.beginPath(); x.arc(32 + 16 * Math.sin(t), 34 - 16 * Math.cos(t), 6, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3; x.stroke(); return c; }));
  }
  // changes go into the set that is on; with "Original" on, into a new one
  async function edit(f) {
    const s = activeSet() || { id: newId(), name: uniqueName('My tiles'), author: '', img: {}, anims: {} };
    const copy = Object.assign({}, s, { img: Object.assign({}, s.img), anims: Object.assign({}, s.anims) });
    f(copy); await putSet(copy); await use(copy.id);
  }
  let clash = null; // an import with the id of a set that is already here: ask
  async function importFiles(files, onto, asAnim) {
    files = [...files];
    const jsons = files.filter((f) => /\.json$/i.test(f.name)), pngs = files.filter((f) => /\.png$/i.test(f.name) || f.type === 'image/png');
    if (!jsons.length && !pngs.length) throw new Error('Choose a tileset (.json) or tile pictures (.png).');
    const sheets = new Set();
    for (const f of jsons) {
      let j; try { j = JSON.parse(await readAs(f, 'readAsText')); } catch (e) { throw new Error(f.name + " isn't a readable JSON file."); }
      if (!j || j.format !== FORMAT) throw new Error(f.name + ": this isn't a Tiny Attack tileset file.");
      let src = typeof j.image === 'string' ? j.image : '';
      if (!/^data:image\/png;base64,/.test(src)) {
        const png = pngs.find((q) => q.name === src) || (jsons.length === 1 && pngs.length === 1 ? pngs[0] : null);
        if (!png) throw new Error(`This set needs its picture too: choose ${f.name} and ${src || 'the PNG'} together.`);
        sheets.add(png); src = await readAs(png, 'readAsDataURL');
      }
      const s = unpack(j, await loadImage(src));
      if (sets.some((q) => q.id === s.id)) { clash = s; render(); return; }
      s.name = uniqueName(s.name);
      await putSet(s); await use(s.id);
      note(`"${s.name}": ${Object.keys(s.img).length} tiles imported.`);
    }
    const singles = pngs.filter((f) => !sheets.has(f));
    if (!singles.length) return;
    const got = {}, moves = [];
    for (const f of singles) {
      const m = /(?:^|\D)(\d+)-(\d+)(?:\s*\(\d+\))?\.png$/i.exec(f.name), k = onto && singles.length === 1 ? onto : m && tileSkins().has(+m[1]) ? +m[1] + '-' + +m[2] : null;
      if (!k) throw new Error(`${f.name}: which tile is it? Drop it on a tile, or name it like 5-0.png (the number under each tile).`);
      const t = await tileFrom(f, asAnim);
      if (t.still) got[k] = t.still; else moves.push([k.split('-')[0], t.anim]);
    }
    await edit((s) => { Object.assign(s.img, got); for (const [skin, a] of moves) s.anims[skin] = (s.anims[skin] || []).concat(a); });
    if (moves.length) { animOf = +moves[0][0]; render(); }
    const n = singles.length - moves.length, said = (k, w) => (k ? `${k} ${w}${k > 1 ? 's' : ''}` : '');
    note([said(n, 'tile'), said(moves.length, 'animation')].filter(Boolean).join(' and ') + ' added.');
  }

  // ---------------------------------------------------------------------------
  // the window
  // ---------------------------------------------------------------------------
  let win = null, all = false, noteText = '', noteBad = false, animOf = null, busy = false, sure = false, look = { theme: 'light', colorblind: 'off' };
  Object.assign(look, safe(() => JSON.parse(localStorage.getItem('ta-settings:shared') || '{}'), {}));
  document.addEventListener('ta-settings:shared', (e) => { look = Object.assign({}, look, e.detail); restyle(); });
  function restyle() { if (win) { win.classList.toggle('dark', look.theme === 'dark'); win.classList.toggle('mono', look.colorblind === 'mono'); } }
  function note(t, bad) { noteText = t; noteBad = !!bad; if (win) { const n = win.querySelector('.nt'); n.textContent = t; n.classList.toggle('bad', noteBad); } }
  async function run(f) {
    if (busy) return;
    busy = true; note('');
    try { await f(); } catch (e) { console.warn(TAG, e); note(e && e.message ? e.message : 'That did not work.', true); }
    busy = false;
  }
  function addStyle() {
    if (document.getElementById('ta-tileman-style')) return;
    const s = document.createElement('style'); s.id = 'ta-tileman-style';
    s.textContent = `
      #ta-tileman { --bg:#fff; --bg2:#f1f3f5; --tx:#212529; --dim:#5c636a; --ln:#ced4da; --bad:#b02a37; --acc:#1c7ed6; --del:#c92a2a; --deltx:#fff; accent-color:var(--acc); position:fixed; z-index:10082; inset:0; margin:auto; width:min(860px,calc(100vw - 24px)); height:min(640px,calc(100vh - 24px));
        display:flex; flex-direction:column; background:var(--bg); color:var(--tx); border:2px solid #000; border-radius:6px; box-shadow:0 12px 48px rgba(0,0,0,.35); overflow:hidden; font:13px/1.45 "Open Sans",system-ui,-apple-system,"Segoe UI",sans-serif; text-align:left; }
      #ta-tileman.dark { --bg:#1a1d21; --bg2:#23272b; --tx:#e9ecef; --dim:#adb5bd; --ln:#3d444b; --bad:#ff8787; }
      #ta-tileman.mono { --bad:#000; --acc:#495057; --del:#000; } #ta-tileman.mono.dark { --bad:#fff; --acc:#ced4da; --del:#fff; --deltx:#000; }
      #ta-tileman .nt.bad::before { content:'! '; }
      #ta-tileman * { box-sizing:border-box; }
      #ta-tileman .hd, #ta-tileman .br { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:9px 14px; border-bottom:1px solid var(--ln); }
      #ta-tileman .hd { background:var(--bg2); } #ta-tileman .hd b { font-size:15px; margin-right:auto; }
      #ta-tileman button, #ta-tileman select, #ta-tileman input[type=text] { font:inherit; color:var(--tx); background:var(--bg); border:1px solid var(--ln); border-radius:4px; padding:4px 10px; }
      #ta-tileman button, #ta-tileman select { cursor:pointer; } #ta-tileman button:hover { border-color:var(--dim); }
      #ta-tileman button:focus-visible, #ta-tileman select:focus-visible, #ta-tileman .c:focus-visible { outline:2px solid var(--acc); outline-offset:1px; }
      #ta-tileman .x { border:0; background:none; font-size:22px; line-height:1; padding:0 6px; }
      #ta-tileman select { max-width:150px; } #ta-tileman .set { font-weight:700; max-width:210px; } #ta-tileman .sp { margin-left:auto; }
      #ta-tileman .danger { background:var(--del); color:var(--deltx); border-color:var(--del); }
      #ta-tileman .nt { padding:0 14px; color:var(--dim); } #ta-tileman .nt:not(:empty) { padding:7px 14px; } #ta-tileman .nt.bad { color:var(--bad); font-weight:600; }
      #ta-tileman .ask { padding:9px 14px; background:var(--bg2); display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
      #ta-tileman .gr { flex:1; overflow-y:auto; padding:12px 14px 16px; } #ta-tileman .gr.over { outline:3px dashed var(--acc); outline-offset:-6px; }
      #ta-tileman h3 { font-size:13px; font-weight:700; margin:10px 0 6px; color:var(--tx); }
      #ta-tileman .cs { display:grid; grid-template-columns:repeat(auto-fill,minmax(98px,1fr)); gap:8px; }
      #ta-tileman .c { position:relative; border:1px solid var(--ln); border-radius:4px; padding:8px 4px 5px; text-align:center; cursor:pointer; background:var(--bg); }
      #ta-tileman .c.mine { border:2px solid var(--tx); padding:7px 3px 4px; } #ta-tileman .c.over { outline:2px dashed var(--acc); }
      #ta-tileman .c img { width:64px; height:68px; image-rendering:pixelated; display:block; margin:0 auto 3px; }
      #ta-tileman .c span { display:block; font-size:11.5px; line-height:1.25; } #ta-tileman .c small { color:var(--dim); font-size:11px; }
      #ta-tileman .c .t { position:absolute; top:2px; padding:0; width:24px; height:24px; line-height:20px; font-size:14px; } #ta-tileman .c .rm { right:2px; } #ta-tileman .c .dl { left:2px; }
      #ta-tileman .c .an { position:absolute; right:3px; top:52px; background:#000; color:#fff; border-color:#000; font-size:10px; line-height:16px; border-radius:3px; padding:1px 5px; } #ta-tileman .c .an.no { background:var(--bg); color:var(--tx); border-color:var(--ln); opacity:0; }
      #ta-tileman .c:hover .an.no, #ta-tileman .c:focus-within .an.no, #ta-tileman .c:focus .an.no { opacity:1; } @media (hover:none) { #ta-tileman .c .an.no { opacity:1; } }
      #ta-tileman .am { padding:9px 14px; background:var(--bg2); border-bottom:1px solid var(--ln); max-height:45%; overflow-y:auto; } #ta-tileman .am p { margin:4px 0 8px; color:var(--dim); } #ta-tileman .am .r { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:6px; }
      #ta-tileman .am canvas { width:48px; height:51px; image-rendering:pixelated; } #ta-tileman .am input { width:130px; } #ta-tileman .am select { max-width:200px; }
      #ta-tileman-btn { position:fixed; left:10px; bottom:10px; z-index:10060; font:600 12px/1 system-ui,sans-serif; padding:7px 11px; border:2px solid #000; border-radius:4px; background:#fff; color:#000; cursor:pointer; opacity:.8; } #ta-tileman-btn:hover { opacity:1; }`;
    (document.head || document.documentElement).appendChild(s);
  }
  function open() {
    if (win || !A) return;
    addStyle();
    win = document.createElement('div'); win.id = 'ta-tileman'; win.setAttribute('role', 'dialog'); win.setAttribute('aria-label', 'Tile Manager');
    restyle();
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'dblclick', 'wheel', 'keydown']) win.addEventListener(t, (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    win.innerHTML = '<div class="hd"><b>Tile Manager</b><button type="button" class="x" data-a="close" aria-label="Close">×</button></div><div class="br"></div><div class="nt" role="status"></div><div class="ask" hidden></div><div class="am" hidden></div><div class="gr"></div>' +
      '<input type="file" data-f="any" accept=".json,.png" multiple hidden><input type="file" data-f="one" accept=".png" hidden>';
    win.addEventListener('click', onClick); win.addEventListener('change', onChange);
    win.addEventListener('keydown', (e) => { const c = e.target.closest('.c'); if (c && c === e.target && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); c.click(); } });
    const gr = win.querySelector('.gr'), clear = () => win.querySelectorAll('.over').forEach((q) => q.classList.remove('over'));
    win.addEventListener('dragover', (e) => { e.preventDefault(); clear(); (e.target.closest('.c') || gr).classList.add('over'); });
    win.addEventListener('dragleave', (e) => { if (!win.contains(e.relatedTarget)) clear(); });
    win.addEventListener('drop', (e) => { e.preventDefault(); clear(); const c = e.target.closest('.c'), fs = [...e.dataTransfer.files]; if (fs.length) run(() => importFiles(fs, c && c.dataset.k)); });
    gr.addEventListener('mouseover', (e) => { const c = e.target.closest('.c'); if (c && c.dataset.an) preview(c); });
    document.body.appendChild(win); noteText = ''; render();
  }
  function close() { if (win) win.remove(); win = null; clash = null; sure = false; animOf = null; }
  w.addEventListener('keydown', (e) => { if (win && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }, true);
  // hover a tile with animations: its first one plays once
  function preview(c) {
    const s = activeSet(), a = s && s.anims[c.dataset.an] && s.anims[c.dataset.an][0], im = c.querySelector('img');
    if (!a || c.dataset.play) return;
    c.dataset.play = 1;
    const base = im.src, step = async (i) => {
      if (i >= a.frames.length || !im.isConnected) { im.src = base; delete c.dataset.play; return; }
      if (a.mode === 'full') im.src = a.frames[i].src;
      else { const x = canvas(TW, TH), q = x.getContext('2d'); q.drawImage(await loadImage(base), 0, 0); q.drawImage(await loadImage(a.frames[i].src), 0, 0); im.src = x.toDataURL(); }
      setTimeout(() => step(i + 1), a.frames[i].ms);
    };
    step(0);
  }
  // the animations of one tile type: name, when, speed
  const SPEED = [40, 60, 80, 100, 120, 150, 200, 300, 500, 1000];
  function renderAnims(s) {
    const am = win.querySelector('.am'), top = am.scrollTop; am.hidden = animOf === null;
    if (animOf === null) { am.innerHTML = ''; return; }
    const e = catalogue().find((q) => q.skin === animOf), list = (s && s.anims[animOf]) || [];
    am.innerHTML = `<div class="r"><b>Animations: ${esc(e ? e.title : animOf)}</b><button type="button" class="sp" data-a="strip">Add PNG strip…</button><button type="button" data-a="test">Add a test animation</button><button type="button" data-a="animsdone">Done</button></div>` +
      '<p>A strip is a PNG with the frames side by side, 64 × 68 px each. Where a frame is transparent, the still tile shows. The Tile Animation script plays them on the board.</p>' +
      list.map((a, i) => { const ms = a.frames[0].ms, one = a.frames.every((f) => f.ms === ms), sp = [...new Set(SPEED.concat(ms))].sort((x, y) => x - y);
        return `<div class="r" data-i="${i}"><canvas width="${TW}" height="${TH}"></canvas><input type="text" data-m="name" maxlength="40" value="${esc(a.name)}" aria-label="Name"><select data-m="play" aria-label="When it plays">${Object.keys(PLAY).map((k) => `<option value="${k}"${(a.play || 'once') === k ? ' selected' : ''}>${PLAY[k]}</option>`).join('')}</select>` +
          `<select data-m="ms" aria-label="Time per frame">${one ? '' : '<option value="" selected>mixed speed</option>'}${sp.map((v) => `<option value="${v}"${one && v === ms ? ' selected' : ''}>${v} ms per frame</option>`).join('')}</select><span>${a.frames.length} frame${a.frames.length > 1 ? 's' : ''}</span><button type="button" data-a="animdel" aria-label="Delete this animation">Delete</button></div>`; }).join('');
    am.scrollTop = top;
    const base = loadImage((s && s.img[animOf + '-0']) || original(animOf + '-0')).catch(() => null);
    list.forEach(async (a, i) => { // each one runs in its row
      const x = am.querySelector(`[data-i="${i}"] canvas`).getContext('2d'), b = await base, f = await Promise.all(a.frames.map((q) => loadImage(q.src)));
      for (let n = 0; x.canvas.isConnected; n = (n + 1) % f.length) { x.clearRect(0, 0, TW, TH); if (b) x.drawImage(b, 0, 0); x.drawImage(f[n], 0, 0); await new Promise((ok) => setTimeout(ok, a.frames[n].ms)); }
    });
  }
  const changeAnims = (f) => run(() => { const skin = animOf; return edit((s) => { const l = (s.anims[skin] || []).slice(); f(l); if (l.length) s.anims[skin] = l; else delete s.anims[skin]; }); });
  function render() {
    if (!win) return;
    const s = activeSet(), gr = win.querySelector('.gr'), top = gr.scrollTop;
    win.querySelector('.br').innerHTML = `<select class="set" data-s="set" aria-label="Tileset"><option value="">Original</option>${sets.map((q) => `<option value="${esc(q.id)}"${s === q ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select>` +
      '<select data-s="new" aria-label="New set"><option value="">New set…</option><option value="empty">Empty</option><option value="plain">Plain colours (template)</option><option value="map">Copy of the originals: this map</option><option value="all">Copy of the originals: all tiles</option></select>' +
      '<button type="button" data-a="import">Import…</button>' +
      (s ? '<select data-s="export" aria-label="Export"><option value="">Export…</option><option value="share">One file (to share)</option><option value="draw">PNG + JSON (to draw on)</option></select>' +
        `<button type="button" data-a="rename">Rename</button><button type="button" data-a="delete"${sure ? ' class="danger"' : ''}>${sure ? 'Delete it? Click again' : 'Delete'}</button>` : '') +
      `<label class="sp"><input type="checkbox" data-s="all"${all ? ' checked' : ''}> All tiles, not only this map</label>`;
    const ask = win.querySelector('.ask'); ask.hidden = !clash;
    ask.innerHTML = clash ? `<span>You already have this set ("${esc((sets.find((q) => q.id === clash.id) || {}).name)}").</span><button type="button" data-a="replace">Replace it</button><button type="button" data-a="both">Keep both</button><button type="button" data-a="cancel">Cancel</button>` : '';
    renderAnims(s);
    const groups = new Map();
    for (const q of keysFor(all)) { const t = all ? q.e.type : ''; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(q); } // this map: one grid; all: by type
    gr.innerHTML = [...groups].map(([t, list]) => (t ? `<h3>${esc(t)}</h3>` : '') + '<div class="cs">' + list.map((q) => {
      const own = s && s.img[q.k], an = q.p === 0 && ((s && s.anims[q.e.skin]) || []);
      return `<div class="c${own ? ' mine' : ''}" role="button" tabindex="0" data-k="${q.k}"${an && an.length ? ` data-an="${q.e.skin}"` : ''} title="Click to choose a PNG (64 × 68, or a strip of frames), or drop one here">` +
        `<img alt="" loading="lazy" src="${own || esc(original(q.k))}"><span>${esc(label(q))}</span><small>${!all && q.e.type !== q.e.title ? esc(q.e.type) + ' ' : ''}${q.k}</small>` +
        `<button type="button" class="t dl" data-a="save" title="Save this tile as PNG" aria-label="Save ${esc(label(q))} as PNG">↓</button>` +
        (an ? `<button type="button" class="an${an.length ? '' : ' no'}" data-a="anims" data-skin="${q.e.skin}" title="Animations of this tile">${an.length || '+'} anim.</button>` : '') +
        (own ? `<button type="button" class="t rm" data-a="remove" title="Back to the original" aria-label="${esc(label(q))}: back to the original">×</button>` : '') + '</div>';
    }).join('') + '</div>').join('');
    gr.scrollTop = top; note(noteText, noteBad);
  }
  let target = null, strip = false;
  function onClick(e) {
    const b = e.target.closest('[data-a]'), c = e.target.closest('.c'), a = b && b.dataset.a, s = activeSet();
    if (a !== 'delete' && sure) { sure = false; render(); }
    if (a === 'close') close();
    else if (a === 'import') win.querySelector('[data-f=any]').click();
    else if (a === 'rename') { const n = (prompt('Name of the tileset', s.name) || '').trim().slice(0, 60); if (n) run(async () => { await putSet(Object.assign({}, s, { name: n })); told(); render(); }); }
    else if (a === 'delete') { if (!sure) { sure = true; render(); return; } sure = false; run(async () => { await store('readwrite', (o) => o.delete(s.id)); sets = sets.filter((q) => q !== s); await use(''); note(`"${s.name}" deleted.`); }); }
    else if (a === 'replace' || a === 'both') { const n = clash; clash = null; run(async () => { if (a === 'both') { n.id = newId(); n.name = uniqueName(n.name); } await putSet(n); await use(n.id); note(`"${n.name}" imported.`); }); }
    else if (a === 'cancel') { clash = null; render(); }
    else if (a === 'anims') { animOf = +b.dataset.skin; render(); }
    else if (a === 'animsdone') { animOf = null; render(); }
    else if (a === 'strip') { target = animOf + '-0'; strip = true; win.querySelector('[data-f=one]').click(); }
    else if (a === 'test') changeAnims((l) => l.push(testAnim()));
    else if (a === 'animdel') { const i = +b.closest('[data-i]').dataset.i; changeAnims((l) => l.splice(i, 1)); }
    else if (a === 'remove') run(() => edit((q) => { delete q.img[c.dataset.k]; }));
    else if (a === 'save') run(async () => { const k = c.dataset.k, x = canvas(TW, TH); x.getContext('2d').drawImage(await loadImage((s && s.img[k]) || original(k)), 0, 0); download(await toBlob(x), k + '.png'); });
    else if (c) { target = c.dataset.k; strip = false; win.querySelector('[data-f=one]').click(); }
  }
  function onChange(e) {
    const t = e.target, v = t.value;
    if (t.dataset.f) { const fs = [...t.files], onto = t.dataset.f === 'one' ? target : null; t.value = ''; if (fs.length) run(() => importFiles(fs, onto, onto && strip)); return; }
    if (t.dataset.m) {
      const i = +t.closest('[data-i]').dataset.i, m = t.dataset.m;
      if (m !== 'ms' || v) changeAnims((l) => { l[i] = Object.assign({}, l[i], m === 'ms' ? { frames: l[i].frames.map((f) => Object.assign({}, f, { ms: +v })) } : { [m]: m === 'name' ? v.trim() || l[i].name : v }); });
      return;
    }
    if (t.dataset.s === 'all') { all = t.checked; render(); }
    else if (t.dataset.s === 'set') run(() => use(v));
    else if (t.dataset.s === 'new' && v) { t.value = ''; run(() => fromTemplate(v)); }
    else if (t.dataset.s === 'export' && v) { t.value = ''; run(() => exportSet(v)); }
  }

  // ---- settings window (settings.user.js), if installed ----------------------
  const settingsDef = {
    id: ID, name: 'Tile Manager', version: VERSION, category: 'Look', canTurnOff: true, uses: ['theme', 'colorblind'],
    description: "Swap the look of the board's tiles: single tiles or a whole tileset.",
    options: [], get: () => S, defaults: () => DEFAULTS,
    set(key, v) { if (key === 'active') use(v); },
    reset() { use(''); },
  };
  const join = () => {
    settingsDef.options = [
      { key: 'active', type: 'choice', list: true, label: 'Tileset', choices: [{ value: '', label: 'Original' }].concat(sets.map((s) => ({ value: s.id, label: s.name }))) },
      { key: 'window', type: 'link', label: 'Tilesets and single tiles', help: 'Import, export, change single tiles.', button: 'Open…', open },
    ];
    document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: settingsDef }));
  };
  const told = () => { join(); document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: ID } })); };

  async function core(adapter) {
    A = adapter; cat = null; skinsSet = null; A.hook();
    try { sets = await store('readonly', (o) => o.getAll()); } catch (e) { console.warn(TAG, 'saved tilesets are not available in this browser', e); }
    if (S.active && !activeSet()) S.active = '';
    if (S.active) await apply();
    join(); document.addEventListener('ta-settings:hello', join);
    // without the settings window: a small button of its own
    setTimeout(() => {
      if (w.TA && w.TA.settings && w.TA.settings.hub) return;
      addStyle(); const b = document.createElement('button'); b.id = 'ta-tileman-btn'; b.type = 'button'; b.textContent = 'Tiles'; b.title = 'Tile Manager';
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) b.addEventListener(t, (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); if (win) close(); else open(); }); document.body.appendChild(b);
    }, 2500);
    w.TA = Object.assign(w.TA || {}, { tileManager: Object.assign({
      version: VERSION, frontend: A.name, game: A.game, open, close, use,
      sets: () => sets.map((s) => ({ id: s.id, name: s.name, tiles: Object.keys(s.img).length, anims: Object.keys(s.anims).length, on: s.id === S.active })),
      image: (skin, colour) => pics.get(skin + '-' + (colour || 0)) || null, // the picture shown instead, or null = the original
    }, board) });
    document.dispatchEvent(new CustomEvent('ta-tiles:changed'));
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ---------------------------------------------------------------------------
  // HOOKS: find the game on either frontend (as in the other scripts; chains in any order)
  // ---------------------------------------------------------------------------
  let found = false;
  const ours = new WeakSet();
  function foundGame(frontend, game) {
    if (found || !game) return;
    found = true;
    const a = frontend === 'classic' ? classicAdapter(game) : betaAdapter(game);
    let tries = 0;
    const t = setInterval(() => {
      if (safe(() => a.ready() && !!document.body, false)) { clearInterval(t); core(a).catch((e) => console.error(TAG, e)); }
      else if (++tries > 2400) { clearInterval(t); console.warn(TAG, 'game did not become ready'); }
    }, 50);
  }
  function wrapClassic(ctor) {
    const p = new Proxy(ctor, { construct(target, args, nt) { const g = Reflect.construct(target, args, nt); safe(() => foundGame('classic', g)); return g; } });
    ours.add(p); return p;
  }
  function hookClassic() {
    const d = Object.getOwnPropertyDescriptor(w, 'TAGame');
    if (!d) return;
    if (d.get) {
      if (d.get.__taTileManager || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set; let inner = null, wrapped = null;
      const getter = function () { const v = oldGet.call(w); if (typeof v !== 'function' || ours.has(v)) return v; if (v !== inner) { inner = v; wrapped = wrapClassic(v); } return wrapped; };
      getter.__taTileManager = true;
      Object.defineProperty(w, 'TAGame', { configurable: true, enumerable: d.enumerable, get: getter, set(v) { if (oldSet) oldSet.call(w, v); } });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable && !/^class\b/.test(Function.prototype.toString.call(d.value))) w.TAGame = wrapClassic(d.value);
  }
  function hookPhaser() {
    const P = w.Phaser;
    if (!P || !P.Game || safe(() => P.Game.__taTileManager, false)) return;
    P.Game = new Proxy(P.Game, {
      construct(target, args, nt) { const g = Reflect.construct(target, args, nt); if (nt && nt.name === 'TAGame') foundGame('beta', g); return g; },
      get(target, k, recv) { return k === '__taTileManager' ? true : Reflect.get(target, k, recv); },
    });
  }
  const checkHooks = () => { safe(hookClassic); safe(hookPhaser); };
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks); }).observe(document, { childList: true, subtree: true });
  for (const s of document.querySelectorAll('script[src]')) s.addEventListener('load', checkHooks);
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  checkHooks();
}

// Inject into the page context (Tampermonkey, Violentmonkey and Greasemonkey 4 alike).
(function inject() {
  const run = () => { const s = document.createElement('script'); s.textContent = '(' + taTileManagerPage.toString() + ')();'; (document.head || document.documentElement).appendChild(s); s.remove(); };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => { if (document.documentElement) { obs.disconnect(); run(); } });
  obs.observe(document, { childList: true });
})();
