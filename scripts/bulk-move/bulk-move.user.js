// ==UserScript==
// @name         Tiny Attack - Bulk Move
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/bulk-move/bulk-move.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/bulk-move/bulk-move.user.js
// @description  Select many units and gather them around a tile on the best ground nearby, in a line facing a direction you choose, or into a formation you paint on the map. Uses move + retreat steps, prefers cover, multi-level undo. Moves are staged locally, exactly like moving each unit by hand. Works on the classic (view.html) and the beta (test.html) frontend.
// @author       you
// @match        https://www.tinyattack.com/*
// @match        https://tinyattack.com/*
// @icon         https://cdn.tinyattack.com/img/icon/mstile-150x150.png
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * Layout of this file
 * -------------------
 *   ADAPTERS  everything that depends on the game frontend:
 *             - classic: game/view.html, js/game/game.min.js, plain canvas
 *             - beta:    game/test.html, js/phaser/game-test.min.js, Phaser 3
 *             How to find the game, read tiles/units, map the mouse to a tile,
 *             draw the overlay, stage a move and undo it.
 *   CORE      everything else, shared by both: selection, the planner
 *             (movement rules, travel distance, cover, matching), facing,
 *             preview, settings, hotkeys and the panel.
 * Both adapters hook in at page start; whichever frontend the page loads
 * picks its adapter, so one install covers both.
 *
 * Game rules (identical in both engines)
 * --------------------------------------
 * Steps a unit can take are listed in its progression, e.g. a tank has
 * [["move"],["attack"],["retreat"]]: a move (budget = movement), then a retreat
 * (budget = retreat). Entering a tile costs tileUnit.movement + 1. Occupied
 * tiles can be passed but not stopped on; zone of control (an enemy next to
 * the tile that can attack you at range 1) ends movement there.
 * The script plans with these rules itself (fast), then executes each step the
 * same way the game does on a click, after the engine confirms it:
 *   move:    canMove    -> doMove    -> save('move', ...)    -> removeUnitProgression('move')
 *   retreat: canRetreat -> doRetreat -> save('retreat', ...) -> removeUnitProgression('retreat')
 * save() without a callback only queues locally; nothing reaches the server
 * until an attack/fix/end turn. A guard refuses every other save() while a bulk
 * move runs (no attack, heal, capture or fix).
 *
 * Gathering
 * ---------
 *   - No facing: the target is the centre. Tiles are filled best first:
 *     closest to the goal by travel distance for that unit type (cover counts);
 *     among equally good tiles, the one on the side the group comes from.
 *   - With facing: the target is the front of the formation; tiles past the
 *     front line (perpendicular to the arrow) are not used.
 *   - "Prefer cover": each defense point counts as 1/4 tile closer, tiles that
 *     damage the unit are avoided. A unit only moves if its new tile is better.
 *   - Each tile goes to the nearest unit; tie -> the slowest. Tiles are handed
 *     out ring by ring with a matching so as many good tiles as possible fill.
 *   - "Use retreat": the retreat step is only used for tiles the move alone
 *     can't reach (a unit that retreats can't attack anymore this turn).
 *
 * Formation
 * ---------
 * With units selected, hold F and drag over tiles to paint the tiles they
 * should stand on (the first tile decides: paint or erase). The formation
 * belongs to the selection: it's cleared with it and after the move. Units are assigned to
 * tiles with a minimum-cost assignment (Hungarian method), by priority:
 *   1. as many tiles filled as possible (a unit that can only reach one of the
 *      tiles gets that one)
 *   2. "Prefer cover": the unit type with the best defense bonus on the tile
 *      (tiles that damage the unit count against it)
 *   3. no retreat step where the move alone would do
 *   4. shortest path (movement points), then the slowest unit
 * Tiles no unit can reach stay empty (red outline in the preview); repaint
 * before moving. Units left over stay where they are. Without a selection
 * the key does nothing.
 *
 * Controls (defaults; all changeable under "Keys" in the panel)
 * --------
 *   Shift+click / Shift+drag   select units (rectangle)
 *   Alt+drag                   select units in a hex area: the tile under the
 *                              mouse is the centre, dragging out adds rings
 *   Shift+A                    select all your movable units
 *   Shift+S                    (hovering a unit) select / deselect its type
 *   Shift+Q                    select your movable units on screen
 *   Shift+D                    (hovering a unit) its type, only on screen
 *   Move the mouse             target follows, destinations are previewed
 *   Click                      lock the target; the mouse now sets the facing
 *   Click again                move
 *   Right-click / Esc          unlock the target (Esc when unlocked: clear)
 *   Drag from a tile           classic only: lock, aim and move in one motion
 *                              (on the beta, dragging pans the map)
 *   Shift+Z                    undo the last bulk move (repeatable)
 *   F (hold) + drag            paint / erase formation tiles; with a
 *                              formation, a click moves the selected units
 *                              into it; right-click / Esc clears it
 *   C                          chain mode (v0.20): the selected units follow
 *                              the leader along its trail; press to switch it
 *                              on (press again: off), or hold + click to use
 *                              it for one move
 *
 * Chain mode ("caterpillar", v0.20)
 * ----------
 * The selected unit nearest the target is the head; the others line up behind
 * it, each next to the one before (nearest first). The trail runs from the
 * tail through every unit's tile to the head, then along the head's shortest
 * path to the target. The head goes as far along the trail as it can; every
 * unit behind moves as far up the trail as it can without passing the unit
 * ahead of it, so the order holds and the tiles the units ahead leave are
 * taken by the ones behind. No gather rules (cover, spreading out) here: a
 * unit that can't keep up leaves a gap, the ones behind it wait behind it.
 *
 * Selection bubble (v0.19): next to the Bulk pill, one chip per selected unit
 * type (its icon + how many). Click a chip: keep only that type; right-click:
 * deselect that type. Can be switched off ("Selection bubble").
 *
 * Settings window (settings.user.js, v0.18)
 * ---------------
 * If the Settings window is installed, this script joins it with "Use
 * retreat", "Prefer cover", the two select modifiers and all hotkeys
 * (same storage, same rules as the panel's ⌨ Keys). Keys are translated
 * between the window's KeyboardEvent.code names ('Shift+KeyA') and this
 * script's own ('Shift+A'), so saved settings stay as they are.
 *
 * Console: TA.movementTable(), TA.reachable(x, y), TA.previewPlan(goal, facing),
 *          TA.chain.plan(x, y) / .move(x, y)
 */

function taBulkMovePage() {
  'use strict';

  const TAG = '[TA-bulk]';
  const VERSION = '1.0.0';
  const ODD = [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]];
  const EVEN = [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  const fn = (o, name) => o && typeof o[name] === 'function';

  // ===========================================================================
  // ADAPTER: classic frontend (game/view.html, js/game/game.min.js)
  // ===========================================================================
  function classicAdapter(onReady) {
    const TW = 64, TH = 68, TO = 16;
    let g = null, overlay = null, octx = null, observedCanvas = null, resizeObs = null;
    let queue = [];            // mirror of the game's private action queue: tag per action
    let curTag = null;
    let paused = null;
    const map = () => g && g.getMap();
    const stats = new WeakMap();

    // The page runs `var game = new TAGame({...})` in a jQuery ready handler, so
    // the instance is not global. TAGame itself is a global `var`, so an
    // accessor on window.TAGame catches the constructor and a Proxy the instance.
    function hook() {
      const w = window;
      if (w.__taGame) { ready(w.__taGame); return; }
      const existing = Object.getOwnPropertyDescriptor(w, 'TAGame');
      if (existing && existing.value) {
        console.warn(TAG, 'TAGame was already loaded, hook installed too late. Is @run-at document-start set?');
        return;
      }
      let proxy;
      Object.defineProperty(w, 'TAGame', {
        configurable: true, // must stay configurable: the beta declares its own `class TAGame`
        enumerable: true,
        get() { return proxy; },
        set(ctor) {
          proxy = new Proxy(ctor, {
            construct(target, args, newTarget) {
              const game = Reflect.construct(target, args, newTarget);
              w.__taGame = game;
              ready(game);
              return game;
            },
          });
        },
      });
    }
    function ready(game) { g = game; onReady(A); }

    const A = {
      name: 'classic',
      dragPans: false,
      get game() { return g; },

      // ---- game state ----------------------------------------------------
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(),
      Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      tile: (c) => c.getTileData().tile,
      stats(unit) {
        let s = stats.get(unit);
        if (!s) {
          s = {
            id: fn(unit, 'getUnitId') ? unit.getUnitId() : unit,
            title: fn(unit, 'getTitle') ? unit.getTitle() : '?',
            movement: unit.getMovement(),
            retreat: (fn(unit, 'getRetreat') ? unit.getRetreat() : 0) || 0,
            zoc: fn(unit, 'getZoc') ? !!unit.getZoc() : true,
            weight: fn(unit, 'getWeight') ? unit.getWeight() : undefined,
            type: fn(unit, 'getType') ? unit.getType() : undefined,
            progression: fn(unit, 'getProgression') ? unit.getProgression() : [],
          };
          stats.set(unit, s);
        }
        return s;
      },
      unitTypes: () => (fn(map(), 'getUnit') ? map().getUnit() : []),
      thisPlayer: () => g.getThisPlayer(),
      activePlayer: () => g.getActivePlayer(),
      started: () => g.getStarted(),
      finished: () => g.getFinished(),
      isLocked: () => g.getIsLocked(),
      setLocked: (v) => g.setIsLocked(v),
      playerColor: (p) => g.getPlayerColor(p),
      // the unit's image in your colour (the engine's own sprite, your skin)
      unitImage: (unit) => (fn(unit, 'getImage') ? unit.getImage(g.getThisPlayer(), 0) : null),

      // ---- engine operations (same names in both engines) ----------------
      canMove: (a, b) => g.canMove(a, b),
      doMove: (a, b) => g.doMove(a, b),
      canRetreat: (a, b) => g.canRetreat(a, b),
      doRetreat: (a, b) => g.doRetreat(a, b),
      save(action, data, tag) { curTag = tag; try { g.save(action, data); } finally { curTag = null; } },
      setSelected: (c) => map().setSelectedCoordinate(c),
      afterBulk() {
        map().setSelectedCoordinate(null);
        map().clearCaches();
        g.updateUnitStats(null);
        g.updateTileStats(null);
        g.updateCoinStats();
      },
      redraw: () => g.redraw(),

      // Speed-ups while a bulk move or undo runs, restored right after:
      //  - getCoordinateByXY: the engine's version runs Object.keys() over its
      //    whole cache on every call; this one returns the same coordinate
      //  - redraw and the side panel (buttons, players, coins, chat): the game
      //    redoes them after every single action; they run once at the end.
      batch(work, at) {
        const m = map();
        const origXY = m.getCoordinateByXY;
        m.getCoordinateByXY = function (x, y) { const c = at(x, y); return c === null ? undefined : c; };
        const orig = {};
        paused = { redraw: false };
        for (const name of ['updateButtonStats', 'updatePlayerStats', 'updateCoinStats', 'updateChat']) {
          if (!fn(g, name)) continue;
          orig[name] = g[name];
          g[name] = function () { paused[name] = true; };
        }
        try {
          return work();
        } finally {
          m.getCoordinateByXY = origXY;
          const was = paused;
          paused = null;
          for (const name of Object.keys(orig)) {
            g[name] = orig[name];
            if (was[name] || name === 'updateButtonStats') g[name]();
          }
          if (was.redraw) g.redraw();
        }
      },

      // Tags of the queued (not yet sent) actions, oldest first.
      queueTags: () => queue,
      // Undo the newest n queued actions: the game's queue is private, so press
      // its own Undo button n times (each press reloads the board and replays).
      undo(n, at) {
        A.batch(() => {
          for (let i = 0; i < n; i++) {
            const btn = document.querySelector('#game-undo button');
            if (!btn || g.getIsLocked()) break;
            btn.click(); // our click listener pops `queue`
          }
        }, at);
      },

      // ---- screen geometry ---------------------------------------------
      board: () => (map() && fn(map(), 'getCanvas') ? map().getCanvas() : null),
      tileBox(c) {
        const z = map().getZoom();
        return { x: TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y: (TH - TO) * z * c.getY(), w: TW * z, h: TH * z, o: TO * z };
      },
      tileW: () => TW * map().getZoom(),
      // Mouse event -> board point (canvas pixels).
      point(e) {
        const canvas = A.board();
        if (!canvas) return null;
        const r = canvas.getBoundingClientRect();
        const k = canvas.width / r.width;
        return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
      },
      // Board point -> grid position (same formula as TAMap.getCoordinateByClick);
      // may lie outside the map.
      xyAt(p) {
        const z = map().getZoom();
        const y = Math.floor(p.y / ((TH - TO) * z));
        return { x: Math.floor(p.x / (TW * z) - (y % 2) / 2), y };
      },
      tileAt(p, at) { const q = A.xyAt(p); return at(q.x, q.y); },
      // Board point -> viewport (client) point, and the board's box in the viewport.
      toClient(p) {
        const cv = A.board(), r = cv.getBoundingClientRect(), k = cv.width / r.width;
        return { x: r.left + p.x / k, y: r.top + p.y / k };
      },
      viewRect() {
        const r = A.board().getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.left + r.width, b: r.height != null ? r.top + r.height : Infinity };
      },

      // ---- overlay: a canvas of our own on top of the game's -----------
      overlay() {
        const canvas = A.board();
        if (!canvas || !canvas.parentNode) return null;
        if (!overlay) {
          overlay = document.createElement('canvas');
          overlay.id = 'ta-bulk-overlay';
          Object.assign(overlay.style, { position: 'absolute', pointerEvents: 'none', imageRendering: 'pixelated' });
          octx = overlay.getContext('2d');
        }
        if (overlay.parentNode !== canvas.parentNode) {
          canvas.parentNode.style.position = 'relative';
          canvas.parentNode.appendChild(overlay);
        }
        if (observedCanvas !== canvas) {
          if (resizeObs) resizeObs.disconnect();
          resizeObs = new ResizeObserver(() => A.onRedraw && A.onRedraw());
          resizeObs.observe(canvas);
          observedCanvas = canvas;
        }
        if (overlay.width !== canvas.width) overlay.width = canvas.width;
        if (overlay.height !== canvas.height) overlay.height = canvas.height;
        overlay.style.left = canvas.offsetLeft + 'px';
        overlay.style.top = canvas.offsetTop + 'px';
        overlay.style.width = canvas.getBoundingClientRect().width + 'px';
        return canvasRenderer(octx, overlay);
      },

      // ---- wiring ------------------------------------------------------
      // hooks: { beforeSave(action, fn) -> false to refuse, onRedraw() }
      install(hooks) {
        A.onRedraw = hooks.onRedraw;
        const origRedraw = g.redraw;
        g.redraw = function () {
          if (paused) { paused.redraw = true; return; }
          const r = origRedraw.apply(this, arguments);
          requestAnimationFrame(hooks.onRedraw);
          return r;
        };
        const origSave = g.save;
        g.save = function (action, data, cb) {
          if (hooks.beforeSave(action, cb) === false) return;
          const r = origSave.apply(this, arguments);
          if (action !== 'chat' && action !== 'draw') {
            if (cb !== undefined) queue = [];   // queue was sent to the server
            else queue.push(curTag);            // queued locally
          }
          return r;
        };
        // Keep the queue mirror in sync with the game's own Undo button.
        document.addEventListener('click', (e) => {
          if (e.target.closest && e.target.closest('#game-undo button') && !g.getIsLocked()) {
            queue.pop();
            setTimeout(hooks.onRedraw, 0);
          }
        }, true);
      },
      // Clicks on the board: the classic game listens to `click` on the map,
      // which the core stops in the capture phase when it owns the click.
      gameClickGate() {},
      newTurn() { queue = []; },
    };
    hook();
    return A;
  }

  // ===========================================================================
  // ADAPTER: beta frontend (game/test.html, js/phaser/game-test.min.js)
  // ===========================================================================
  function betaAdapter(onReady) {
    let g = null, gfx = null, tw = 64, rowH = 52;
    const tags = new WeakMap();  // data array of a queued action -> tag
    const stats = new WeakMap();
    let paused = null;

    // `class TAGame extends Phaser.Game` is a class declaration, not a window
    // property, so it can't be caught like the classic one. Instead wrap
    // Phaser.Game when Phaser loads: TAGame's super() call then hands us the
    // instance. The scene is set up asynchronously, so wait until it's ready.
    function hook() {
      const w = window;
      const wrap = (P) => {
        if (!P || !P.Game || P.Game.__taWrapped) return;
        const Orig = P.Game;
        const proxy = new Proxy(Orig, {
          construct(target, args, newTarget) {
            const inst = Reflect.construct(target, args, newTarget);
            if (newTarget && newTarget.name === 'TAGame') waitReady(inst);
            return inst;
          },
        });
        proxy.__taWrapped = true;
        P.Game = proxy;
      };
      if (w.Phaser) { wrap(w.Phaser); return; }
      let P;
      Object.defineProperty(w, 'Phaser', {
        configurable: true, enumerable: true,
        get() { return P; },
        set(v) { P = v; try { wrap(v); } catch (e) { console.error(TAG, e); } },
      });
    }
    function waitReady(inst) {
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        const s = inst.mainScene;
        if (s && s.cameras && s.cameras.main && inst.coordinate && inst.coordinate.length &&
            inst.coordinate[0].posX !== undefined && inst.interface) {
          clearInterval(t);
          g = inst;
          measure();
          w.__taGame = inst;
          onReady(A);
        } else if (tries > 600) {
          clearInterval(t);
          console.warn(TAG, 'beta game did not become ready');
        }
      }, 100);
    }
    const w = window;
    // Tile size in world pixels, from the positions the scene gave the tiles
    // (posX = tw * x + tw/2 * (y % 2), posY = rowH * y).
    function measure() {
      const cx = g.coordinate.find((c) => c.x > 0);
      const cy = g.coordinate.find((c) => c.y > 0);
      if (cx) tw = (cx.posX) / (cx.x + (cx.y % 2) / 2);
      if (cy) rowH = cy.posY / cy.y;
      if (!(tw > 0)) tw = 64;
      if (!(rowH > 0)) rowH = tw * 52 / 64;
    }

    const A = {
      name: 'beta',
      dragPans: true,
      get game() { return g; },

      coords: () => g.coordinate,
      X: (c) => c.x,
      Y: (c) => c.y,
      has: (c) => c.hasUnit(),
      ud: (c) => c.unit,
      tile: (c) => c.tile.tile,
      stats(unit) {
        let s = stats.get(unit);
        if (!s) {
          s = {
            id: unit.unitId, title: unit.title,
            movement: unit.movement, retreat: unit.retreat || 0, zoc: !!unit.zoc,
            weight: unit.weight, type: unit.type, progression: unit.progression || [],
          };
          stats.set(unit, s);
        }
        return s;
      },
      unitTypes: () => g.unit,
      thisPlayer: () => g.thisPlayer,
      activePlayer: () => g.activePlayer,
      started: () => g.started,
      finished: () => g.finished,
      isLocked: () => g.isLocked,
      setLocked: (v) => { g.isLocked = v; },
      playerColor: (p) => g.getPlayerColor(p),
      // the unit's default image in your colour: Phaser texture
      // 'skin-<unit.skinId>-<your player index + 1>[-tone]' (preloaded by the scene)
      unitImage(unit) {
        if (!g.textures || unit.skinId == null || !fn(g, 'getPlayerIndex')) return null;
        let k = 'skin-' + unit.skinId + '-' + (g.getPlayerIndex(g.thisPlayer) + 1);
        if (g.textures.exists(k + '-0')) k += '-0';
        return g.textures.exists(k) ? g.textures.get(k).getSourceImage() : null;
      },

      canMove: (a, b) => g.canMove(a, b),
      doMove: (a, b) => g.doMove(a, b),
      canRetreat: (a, b) => g.canRetreat(a, b),
      doRetreat: (a, b) => g.doRetreat(a, b),
      save(action, data, tag) {
        g.save(action, data); // queues synchronously (async only when sending)
        tags.set(data, tag);
      },
      setSelected: (c) => g.setSelectedCoordinate(c),
      afterBulk() {
        g.clearCaches(); // also clears the selected tile
        g.interface.updateUnitStats(null);
        g.interface.updateTileStats(null);
        g.interface.updateCoinStats();
      },
      redraw: () => g.changed(),

      // The side panel (buttons, players, coins, chat) is rebuilt by the game
      // after every queued action; during a bulk move it runs once at the end.
      // The beta's own tile lookup is already fast, nothing to swap there.
      batch(work) {
        const ui = g.interface, orig = {};
        paused = {};
        for (const name of ['updateButtonStats', 'updatePlayerStats', 'updateCoinStats', 'updateChat']) {
          if (!fn(ui, name)) continue;
          orig[name] = ui[name];
          ui[name] = function () { paused[name] = true; };
        }
        try {
          return work();
        } finally {
          const was = paused;
          paused = null;
          for (const name of Object.keys(orig)) {
            ui[name] = orig[name];
            if (was[name] || name === 'updateButtonStats') ui[name]();
          }
          g.changed();
        }
      },

      // The beta's queue is public: read the tags straight from it.
      queueTags: () => (g.save_action || []).map((a) => (tags.has(a[1]) ? tags.get(a[1]) : null)),
      // Undo the newest n actions in one go: drop n-1 of them from the queue,
      // then let the game's own undo drop the last one, reload and replay once.
      undo(n) {
        if (g.isLocked || n <= 0) return;
        g.isLocked = true;
        try {
          if (n > 1) g.save_action = g.save_action.slice(0, g.save_action.length - (n - 1));
          g.doUndo();
          g.interface.updateCoinStats();
          g.interface.updateButtonStats();
        } finally {
          g.isLocked = false;
        }
      },

      board: () => (g ? g.canvas : null),
      tileBox: (c) => ({ x: c.posX, y: c.posY, w: tw, h: rowH + tw / 4, o: tw / 4 }),
      tileW: () => tw,
      // Mouse event -> world point, through Phaser's camera (pan and zoom).
      point(e) {
        const canvas = g && g.canvas;
        if (!canvas) return null;
        const r = canvas.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        const sx = (e.clientX - r.left) * (canvas.width / r.width);
        const sy = (e.clientY - r.top) * (canvas.height / r.height);
        const p = g.mainScene.cameras.main.getWorldPoint(sx, sy);
        return { x: p.x, y: p.y };
      },
      xyAt(p) {
        const y = Math.floor(p.y / rowH);
        return { x: Math.floor(p.x / tw - (y % 2) / 2), y };
      },
      tileAt(p, at) { const q = A.xyAt(p); return at(q.x, q.y); },
      // World point -> viewport (client) point through the camera (pan, zoom).
      toClient(p) {
        const cv = g.canvas, r = cv.getBoundingClientRect(), cam = g.mainScene.cameras.main, wv = cam.worldView, k = r.width / cv.width;
        return { x: r.left + (cam.x + (p.x - wv.x) * cam.zoom) * k, y: r.top + (cam.y + (p.y - wv.y) * cam.zoom) * k };
      },
      viewRect() {
        const r = g.canvas.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.left + r.width, b: r.top + r.height };
      },

      // Overlay: a Phaser Graphics object in the game's own scene, so it moves
      // and zooms with the camera.
      overlay() {
        if (!g || !g.mainScene || !g.mainScene.add) return null;
        if (!gfx || !gfx.scene) {
          gfx = g.mainScene.add.graphics();
          gfx.setDepth(1e9);
        }
        return phaserRenderer(gfx);
      },

      install(hooks) {
        A.onRedraw = hooks.onRedraw;
        const origSave = g.save;
        g.save = function (action, data, cb) {
          if (hooks.beforeSave(action, cb) === false) return;
          return origSave.apply(this, arguments);
        };
        const origChanged = g.changed;
        let queued = false;
        g.changed = function () {
          const r = origChanged.apply(this, arguments);
          if (!queued && !paused) { queued = true; requestAnimationFrame(() => { queued = false; hooks.onRedraw(); }); }
          return r;
        };
        // Tile clicks come from Phaser sprites (pointerup -> game.onClick), not
        // from a DOM click; while the core owns the mouse, swallow them here.
        const origClick = g.onClick;
        g.onClick = function () {
          if (A.gameClickGate()) return;
          return origClick.apply(this, arguments);
        };
      },
      gameClickGate: () => false, // replaced by the core
      newTurn() {},
    };
    hook();
    return A;
  }

  // ---------------------------------------------------------------------------
  // Overlay renderers. Styles: { fill, fillA, stroke, strokeA, width, dash,
  // dashOffset } with colours as '#rrggbb'. Coordinates are board pixels.
  // ---------------------------------------------------------------------------
  function rgba(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const hexInt = (hex) => parseInt(String(hex).replace('#', ''), 16) || 0;

  function canvasRenderer(ctx, cv) {
    const path = (pts, close) => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (close) ctx.closePath();
    };
    const paint = (s) => {
      if (s.fill) { ctx.fillStyle = rgba(s.fill, s.fillA ?? 1); ctx.fill(); }
      if (s.stroke) {
        ctx.setLineDash(s.dash || []);
        ctx.lineDashOffset = s.dashOffset || 0;
        ctx.lineWidth = s.width || 1;
        ctx.strokeStyle = rgba(s.stroke, s.strokeA ?? 1);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }
    };
    return {
      clear() { ctx.clearRect(0, 0, cv.width, cv.height); },
      poly(pts, s) { path(pts, true); paint(s); },
      line(a, b, s) { path([a, b], false); paint(s); },
    };
  }

  function phaserRenderer(gfx) {
    // Dashes continue around corners and shift with dashOffset, like canvas.
    const dashed = (pts, close, s) => {
      const list = close ? pts.concat([pts[0]]) : pts;
      const [on, off] = s.dash, period = on + off;
      let travelled = (((s.dashOffset || 0) % period) + period) % period;
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i], b = list[i + 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const ux = (b.x - a.x) / (L || 1), uy = (b.y - a.y) / (L || 1);
        // first dash start on this edge, relative to the edge start
        for (let d = -(travelled % period); d < L; d += period) {
          const s0 = Math.max(0, d), e = Math.min(L, d + on);
          if (e > s0) gfx.lineBetween(a.x + ux * s0, a.y + uy * s0, a.x + ux * e, a.y + uy * e);
        }
        travelled += L;
      }
    };
    const stroke = (pts, close, s) => {
      if (!s.stroke) return;
      gfx.lineStyle(s.width || 1, hexInt(s.stroke), s.strokeA ?? 1);
      if (s.dash && s.dash.length) dashed(pts, close, s);
      else if (close) gfx.strokePoints(pts, true, true);
      else gfx.lineBetween(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
    };
    return {
      clear() { gfx.clear(); },
      poly(pts, s) {
        if (s.fill) { gfx.fillStyle(hexInt(s.fill), s.fillA ?? 1); gfx.fillPoints(pts, true); }
        stroke(pts, true, s);
      },
      line(a, b, s) { stroke([a, b], false, s); },
    };
  }

  // ===========================================================================
  // CORE (shared by both frontends)
  // ===========================================================================
  function core(A) {
    const g = A.game;
    const MAX_ROUNDS = 6;   // rounds: units with steps left / blocked units retry
    const AHEAD_EPS = 0.3;  // with a facing: tiles further past the front line are not used
    const COVER_W = 0.25;   // one defense point = a quarter tile closer
    const HAZARD = 5;       // penalty (in tiles) for tiles that damage the unit
    const BLOCK = 50;       // travel distance: an impassable tile counts as 50 tiles

    const cube = (x, y) => ({ q: x - (y - (y & 1)) / 2, r: y });
    const cubeOf = (c) => cube(A.X(c), A.Y(c));
    const dist = (a, b) =>
      (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
    const hexDist = (c1, c2) => dist(cubeOf(c1), cubeOf(c2));

    // ---- settings (per browser) -------------------------------------------
    const SKEY = 'ta-bulk-settings';
    const DEFAULT_KEYS = { selectAll: 'Shift+A', screenAll: 'Shift+Q', selectType: 'Shift+S', screenType: 'Shift+D',
      undo: 'Shift+Z', clear: 'Escape', formation: 'F', chain: 'C' };
    const KEY_LABELS = { selectAll: 'Select all', screenAll: 'Select all on screen', selectType: 'Select type (hover a unit)',
      screenType: 'Select type on screen (hover a unit)', undo: 'Undo bulk', clear: 'Cancel / clear', formation: 'Paint formation (hold + drag)',
      chain: 'Chain mode (press: on / off, hold + click: once)' };
    const MODS = ['Shift', 'Alt', 'Ctrl', 'Meta'];
    // Help texts: the panel's tooltips, also shown in the Settings window.
    const HELP = {
      retreat: 'Use the retreat step (e.g. tanks: 3 + 1) to get further. A unit that retreats can no longer attack this turn.',
      cover: 'Prefer tiles with a defense bonus (each point counts as 1/4 tile closer) and avoid tiles that cause damage.',
      selectMod: 'Hold this while clicking or dragging on the board to select units. On a Mac, Ctrl+click opens the context menu.',
      areaMod: 'Hold this and drag on the board: the tile under the mouse is the centre, dragging further out adds rings of tiles.',
      swap: "Rectangle and area need different keys: picking the other one's key swaps them.",
      chain: 'Chain mode: the units follow the leader along its trail instead of gathering. Press the key to switch it on and again to switch it off, or hold it and click for one move.',
      tally: 'A small bubble next to the Bulk pill: an icon and a count per selected unit type. Click one: keep only that type; right-click: deselect it.',
    };
    // Defaults in one place (pinned = the panel's open state, not a setting).
    const DEFAULTS = { retreat: true, cover: true, tally: true, selectMod: 'Shift', areaMod: 'Alt' };
    const settings = { ...DEFAULTS, pinned: false, keys: { ...DEFAULT_KEYS } };
    try {
      const saved = JSON.parse(localStorage.getItem(SKEY) || '{}');
      Object.assign(settings, saved, { keys: { ...DEFAULT_KEYS, ...(saved.keys || {}) } });
      // A newly added default must not clash with a key the user already chose.
      for (const a of Object.keys(DEFAULT_KEYS)) {
        if (saved.keys && !(a in saved.keys) && Object.values(saved.keys).indexOf(DEFAULT_KEYS[a]) !== -1) {
          settings.keys[a] = '';
        }
      }
      if (MODS.indexOf(settings.selectMod) === -1) settings.selectMod = 'Shift';
      if (MODS.indexOf(settings.areaMod) === -1) settings.areaMod = 'Alt';
      if (settings.areaMod === settings.selectMod) {
        // area key taken by the rectangle: next best free key (Ctrl+click is a
        // right-click on a Mac, so use ⌘ there)
        const nav = typeof navigator !== 'undefined' ? navigator : {};
        const mac = /Mac|iPhone|iPad/.test(nav.platform || nav.userAgent || '');
        const order = mac ? ['Alt', 'Meta', 'Ctrl', 'Shift'] : ['Alt', 'Ctrl', 'Meta', 'Shift'];
        settings.areaMod = order.find((m) => m !== settings.selectMod);
      }
    } catch (e) { /* ignore */ }
    const saveSettings = () => { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
    // DOM events to the Settings window (settings.user.js); nothing happens
    // when it isn't installed.
    const sendEvent = (type, detail) => {
      try { document.dispatchEvent(new CustomEvent(type, { detail })); } catch (e) { /* no DOM events here */ }
    };
    const notifySettings = () => sendEvent('ta-settings:changed', { id: 'bulk-move' });

    // Key combo of a keydown event as a string like "Shift+A" or "Ctrl+Alt+1".
    // Letters and digits use the physical key (e.code), so Alt/Option combos on
    // a Mac and other keyboard layouts still give readable names. Dead keys
    // (^ ´ ` on many European layouts) all report e.key "Dead", so they are
    // named by their position instead, e.g. "Dead:Backquote" for the ^ key on
    // a German keyboard; otherwise every dead key would trigger the binding.
    function comboOf(e, legacy) {
      if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].indexOf(e.key) !== -1) return null;
      let k = e.key;
      const m = /^(?:Key|Digit)(.)$/.exec(e.code || '');
      if (m) k = m[1];
      else if ((k === 'Dead' || k === 'Unidentified') && e.code && !legacy) k = 'Dead:' + e.code;
      else if (k === ' ') k = 'Space';
      else if (k.length === 1) k = k.toUpperCase();
      const parts = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (e.metaKey) parts.push('Meta');
      parts.push(k);
      return parts.join('+');
    }
    // The same key named by its position (e.code), e.g. "Shift+Minus": keys set
    // in the Settings window that have no layout-independent name here.
    function codeComboOf(e) {
      if (!e.code || ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].indexOf(e.key) !== -1) return null;
      const parts = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (e.metaKey) parts.push('Meta');
      parts.push(e.code);
      return parts.join('+');
    }
    // Does this key event trigger `binding`? Bindings saved before v0.15 as
    // plain "Dead" still work.
    const keyIs = (e, binding) => !!binding &&
      (comboOf(e) === binding || comboOf(e, true) === binding || codeComboOf(e) === binding);
    const held = (e, m) => ({ Shift: e.shiftKey, Alt: e.altKey, Ctrl: e.ctrlKey, Meta: e.metaKey })[m];
    const modHeld = (e) => held(e, settings.selectMod);
    const areaHeld = (e) => held(e, settings.areaMod);
    const MOD_KEY = { Shift: 'Shift', Alt: 'Alt', Ctrl: 'Control', Meta: 'Meta' };
    const keyName = (a) => settings.keys[a] || 'unbound';

    // ---- state ---------------------------------------------------------------
    const sel = new Set();     // "x,y" keys of selected coordinates
    let bulkSeq = 0, bulkId = null;
    let inBulk = false;
    let drag = null;           // box select: { x0, y0, x1, y1, moved } in board pixels
    let press = null;          // beta: a press that may become a click or a pan
    // Gather target. aim.locked = false: follows the mouse (hover). true: fixed,
    // the mouse sets the facing. { goal, locked, pressed, dragged, second, x0, y0, x1, y1, pkey, preview }
    let aim = null;
    let selVersion = 0;        // bumps whenever the selection changes (preview cache key)
    let swallowClick = false, swallowUntil = 0;
    let panel = null, flashTimer = null;
    let recording = null;      // action whose hotkey is being recorded
    let lastMouse = null;      // last mouse event over the page (clientX/Y), for hover
    let lastArea = 0;          // time of the last area select (see keyup)
    let leaving = new Set();   // tiles held by selected units that may move away this round
    const formation = new Set(); // "x,y" keys of the painted formation tiles
    let formVersion = 0;       // bumps whenever the formation changes
    let paintCode = null;      // e.code of the held formation key (null = not held)
    let fpress = false;        // classic: a press that will move into the formation
    let fprev = null;          // formation preview cache: { k, assigned, empty, blocked }
    let chainOn = false;       // chain mode (follow the leader) is on
    let chainHeld = null;      // e.code of the held chain key (null = not held)
    let chainUsed = false;     // a chain move happened while the key was held: off on release
    let cpress = false;        // classic: a press that will make a chain move

    const key = (c) => A.X(c) + ',' + A.Y(c);
    const myTurn = () => {
      const me = A.thisPlayer();
      return !!(A.started() && !A.finished() && me != null && A.activePlayer() === me);
    };

    // Own coordinate index and neighbour cache (coordinates never change).
    let xyList = null, xyIndex = null, nbCache = null;
    function at(x, y) {
      const list = A.coords();
      if (list !== xyList || xyIndex.size !== list.length) {
        xyList = list;
        xyIndex = new Map();
        for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c);
        nbCache = new Map();
      }
      return xyIndex.get(x + ',' + y) || null;
    }
    const coordAt = (k) => { const [x, y] = k.split(',').map(Number); return at(x, y); };
    function neighbors(c) {
      at(0, 0); // make sure the index (and neighbour cache) is current
      let out = nbCache.get(c);
      if (out) return out;
      const x = A.X(c), y = A.Y(c);
      out = [];
      for (const [dx, dy] of (y & 1 ? ODD : EVEN)) {
        const n = at(x + dx, y + dy);
        if (n) out.push(n);
      }
      nbCache.set(c, out);
      return out;
    }

    const unitOf = (c) => A.ud(c).unit;
    const S = (c) => A.stats(unitOf(c));
    const isMine = (c) => A.has(c) && A.ud(c).player === A.thisPlayer();
    const canStepMove = (c) => c.hasUnitProgression('move');
    const canStepRetreat = (c) => settings.retreat && c.hasUnitProgression('retreat') && S(c).retreat > 0;
    const movable = (c) => !!c && isMine(c) && (canStepMove(c) || canStepRetreat(c));
    // Total distance budget left this turn; used for the "slowest gets it" tie-break.
    const speed = (c) => (canStepMove(c) ? S(c).movement : 0) + (canStepRetreat(c) ? S(c).retreat : 0);
    const tileUnit = (unit, c) => {
      const t = A.tile(c);
      return unit.hasTileUnitByTile(t) ? unit.getTileUnitByTile(t) : null;
    };
    const center = (c) => { const b = A.tileBox(c); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
    const hexPts = (c) => {
      const b = A.tileBox(c);
      return [
        { x: b.x + b.w / 2, y: b.y }, { x: b.x + b.w, y: b.y + b.o }, { x: b.x + b.w, y: b.y + b.h - b.o },
        { x: b.x + b.w / 2, y: b.y + b.h }, { x: b.x, y: b.y + b.h - b.o }, { x: b.x, y: b.y + b.o },
      ];
    };
    const tileAt = (p) => (p ? A.tileAt(p, at) : null);
    const hoverPoint = () => {
      if (!lastMouse || lastMouse.target !== A.board()) return null;
      return A.point(lastMouse);
    };

    function movementTable() {
      const rows = A.unitTypes().map((u) => {
        const s = A.stats(u);
        return {
          unit: s.title, move: s.movement, retreat: s.retreat,
          steps: (s.progression || []).map((x) => x.join('/')).join(' > '),
          secondStep: s.retreat > 0 && (s.progression || []).some((x) => x.indexOf('retreat') !== -1),
        };
      });
      console.table(rows);
      return rows;
    }

    // ---- selection -----------------------------------------------------------
    function toggleAt(p) {
      const c = tileAt(p);
      if (!movable(c)) return;
      const k = key(c);
      sel.has(k) ? sel.delete(k) : sel.add(k);
      selVersion++;
    }

    function boxSelect(d) {
      const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1);
      const y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
      for (const c of A.coords()) {
        if (!movable(c)) continue;
        const p = center(c);
        if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) sel.add(key(c));
      }
      selVersion++;
    }

    // Hex area: every tile within `r` steps of the centre on the grid (a
    // hexagon of tiles, the grid's own "circle"). Cached per centre and radius.
    function areaOf(d) {
      const k = d.cx + ',' + d.cy + '|' + d.r;
      if (d.area && d.area.k === k) return d.area;
      const cc = cube(d.cx, d.cy), tiles = [], keys = new Set();
      for (const c of A.coords()) if (dist(cubeOf(c), cc) <= d.r) { tiles.push(c); keys.add(key(c)); }
      d.area = { k, tiles, keys };
      return d.area;
    }
    // Edges of a tile (in hexPts order: top-right, right, bottom-right,
    // bottom-left, left, top-left) and the neighbour behind each edge.
    const EDGE_NB = {
      even: [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]],
      odd: [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]],
    };
    function areaSelect(d) {
      let added = 0;
      for (const c of areaOf(d).tiles) {
        if (movable(c) && !sel.has(key(c))) { sel.add(key(c)); added++; }
      }
      selVersion++;
      flash(`+${added} (${d.r === 0 ? 'one tile' : d.r + (d.r === 1 ? ' ring' : ' rings')})`);
    }

    // Is the tile's centre visible: inside the board's box and the browser window?
    function onScreen(c) {
      const p = A.toClient(center(c)), v = A.viewRect();
      const W = typeof window.innerWidth === 'number' ? window.innerWidth : Infinity;
      const H = typeof window.innerHeight === 'number' ? window.innerHeight : Infinity;
      return p.x >= Math.max(v.l, 0) && p.x <= Math.min(v.r, W) && p.y >= Math.max(v.t, 0) && p.y <= Math.min(v.b, H);
    }

    // screen: only the units visible on screen (adds them to the selection)
    function selectAll(screen) {
      if (!myTurn()) return flash('Not your turn');
      let added = 0;
      for (const c of A.coords()) {
        if (!movable(c) || (screen === true && !onScreen(c))) continue;
        if (!sel.has(key(c))) added++;
        sel.add(key(c));
      }
      selVersion++;
      if (screen === true) flash(`+${added} on screen`);
      if (!aim) setHoverAim(hoverPoint());
      draw();
    }

    // Select every movable unit of the hovered unit's type. If they are all
    // selected already, deselect them instead.
    // screen: only the ones visible on screen
    function selectType(screen) {
      if (!myTurn()) return flash('Not your turn');
      const c = tileAt(hoverPoint());
      if (!c || !isMine(c)) return flash('Hover over one of your units');
      const id = S(c).id, title = S(c).title, where = screen === true ? ' on screen' : '';
      const same = A.coords().filter((o) => movable(o) && S(o).id === id && (screen !== true || onScreen(o)));
      if (!same.length) return flash(`No ${title} can move${where}`);
      const allIn = same.every((o) => sel.has(key(o)));
      for (const o of same) allIn ? sel.delete(key(o)) : sel.add(key(o));
      selVersion++;
      flash(`${allIn ? 'Deselected' : 'Selected'} ${same.length} × ${title}${where}`);
      draw();
    }

    // From the selection bubble: keep only one unit type, or drop it.
    function narrowType(id, keep) {
      for (const k of [...sel]) {
        const c = coordAt(k);
        if (!c || !A.has(c)) continue;
        if ((S(c).id === id) !== keep) sel.delete(k);
      }
      selVersion++;
      draw();
    }

    function clearSelection() {
      sel.clear();
      selVersion++;
      aim = null;
      draw();
    }

    // ---- planning (local, no engine calls) ------------------------------------

    // Zone of control, as in the engine (TACoordinate.hasZoneOfControl): moving
    // unit `ud` must stop on tile `c` if `c` or a neighbour holds an enemy that
    // can attack it (attack > 0) at range 1. Units without zoc ignore it.
    // `vacated` = the moving unit's original tile, empty in a planned retreat.
    function zocAt(c, ud, vacated) {
      const s = A.stats(ud.unit);
      if (!s.zoc) return false;
      for (const o of neighbors(c).concat([c])) {
        if (o === vacated || !A.has(o)) continue;
        const od = A.ud(o);
        if (ud.player && ud.player.isTeam && ud.player.isTeam(od.player)) continue;
        if (!ud.player && od.player === A.thisPlayer()) continue;
        const ou = od.unit;
        const atk = fn(ou, 'getAttack') ? ou.getAttack(s.weight, s.type) : 1;
        if (!(atk > 0)) continue;
        const tu = tileUnit(ou, o);
        const rmin = fn(ou, 'getAttackRangeMin')
          ? Math.max(1, ou.getAttackRangeMin(s.weight, s.type) + ((tu && tu.attackRangeMin) || 0)) : 1;
        if (rmin <= 1) return true;
      }
      return false;
    }

    // Tiles a unit can stop on from `start` within `budget`, with their cost.
    // Same rules as the engine (TACoordinate.getMoveableCoordinates):
    //   - entering a tile costs tileUnit.movement + 1; no tileUnit = impassable
    //   - any occupied tile (friend or enemy) can be passed but not stopped on
    //   - a zone-of-control tile can be entered, but movement ends there
    // `vacated` is the unit's original tile, which counts as empty for a retreat.
    function reachFrom(start, ud, budget, vacated) {
      const unit = ud.unit;
      const cost = new Map([[start, 0]]);
      const done = new Set();
      const open = [start];
      while (open.length) {
        let bi = 0;
        for (let i = 1; i < open.length; i++) if (cost.get(open[i]) < cost.get(open[bi])) bi = i;
        const c = open.splice(bi, 1)[0];
        if (done.has(c)) continue;
        done.add(c);
        if (c !== start && zocAt(c, ud, vacated)) continue; // can stop here, can't go on
        const base = cost.get(c);
        for (const n of neighbors(c)) {
          const t = tileUnit(unit, n);
          if (!t) continue;
          const nc = base + t.movement + 1;
          if (nc > budget) continue;
          if (!cost.has(n) || nc < cost.get(n)) { cost.set(n, nc); open.push(n); }
        }
      }
      const out = new Map();
      // A tile still held by a selected unit counts as free: that unit may move
      // on first. If it doesn't, the engine refuses the step and another is tried.
      for (const [c, k] of cost) {
        if (c !== start && (c === vacated || !A.has(c) || leaving.has(c))) out.set(c, k);
      }
      return out;
    }

    // Every tile this unit could end on this turn, and how to get there.
    // A retreat is only planned for tiles the move alone can't reach.
    function options(c) {
      const ud = A.ud(c), s = S(c), res = new Map();
      if (canStepMove(c)) {
        const first = reachFrom(c, ud, s.movement, null);
        for (const [t, k] of first) res.set(t, { t, cost: k, via: null, kind: 'move' });
        if (canStepRetreat(c)) {
          for (const [a, ka] of first) {
            for (const [b, kb] of reachFrom(a, ud, s.retreat, c)) {
              if (b === c) continue;
              const ex = res.get(b);
              if (ex && ex.kind === 'move') continue;
              if (!ex || ka + kb < ex.cost) res.set(b, { t: b, cost: ka + kb, via: a, kind: 'move+retreat' });
            }
          }
        }
      } else if (canStepRetreat(c)) {
        for (const [t, k] of reachFrom(c, ud, s.retreat, null)) {
          res.set(t, { t, cost: k, via: null, kind: 'retreat' });
        }
      }
      return res;
    }

    // Travel distance to the goal for one unit type, in tiles of its cheapest
    // terrain: a backwards Dijkstra from the goal over the tiles that unit can
    // enter. Tiles it can't enter (land for a boat, water for a soldier) cost
    // BLOCK tiles each, so routes around obstacles win, and for a goal the unit
    // can never reach, the nearest spots are those with the fewest impassable
    // tiles in between (e.g. the coast next to it).
    function travelField(unit, goal) {
      let base = Infinity;
      for (const c of A.coords()) {
        const t = tileUnit(unit, c);
        if (t) base = Math.min(base, t.movement + 1);
      }
      if (!isFinite(base) || base <= 0) base = 1;
      const enter = (c) => { const t = tileUnit(unit, c); return t ? (t.movement + 1) / base : BLOCK; };
      const d = new Map([[goal, 0]]);
      const heap = [[0, goal]]; // binary min-heap of [cost, coordinate]
      const push = (e) => {
        heap.push(e);
        for (let i = heap.length - 1; i > 0;) {
          const pi = (i - 1) >> 1;
          if (heap[pi][0] <= heap[i][0]) break;
          [heap[pi], heap[i]] = [heap[i], heap[pi]]; i = pi;
        }
      };
      const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          for (let i = 0; ;) {
            const l = 2 * i + 1, r = l + 1;
            let k = i;
            if (l < heap.length && heap[l][0] < heap[k][0]) k = l;
            if (r < heap.length && heap[r][0] < heap[k][0]) k = r;
            if (k === i) break;
            [heap[k], heap[i]] = [heap[i], heap[k]]; i = k;
          }
        }
        return top;
      };
      while (heap.length) {
        const [cost, c] = pop();
        if (cost > d.get(c)) continue;
        const step = enter(c); // cost of moving from a neighbour into c
        for (const n of neighbors(c)) {
          const nc = cost + step;
          if (!d.has(n) || nc < d.get(n)) { d.set(n, nc); push([nc, n]); }
        }
      }
      d.enter = enter;
      return d;
    }

    // Scoring context for one gather. `facing` is {x, y} in board pixels or null.
    // score(c, t, isCurrent) -> null (can't / mustn't stand there) or
    //   { v: travel distance to the goal minus cover bonus (lower is better),
    //     k1, k2: tie-breaks between equally good tiles (lower is better) }
    function makeCtx(goal, facing, group) {
      const gc = center(goal), tileW = A.tileW();
      const fields = new Map(); // unit type -> travel field (units of one type move alike)
      const distTo = (unit, t) => {
        const id = A.stats(unit).id;
        if (!fields.has(id)) fields.set(id, travelField(unit, goal));
        const v = fields.get(id).get(t);
        return v === undefined ? Infinity : v;
      };
      let tie;
      if (facing && (facing.x || facing.y)) {
        // Front line through the goal, perpendicular to the facing. Prefer tiles
        // close to the front line, then close to the centre line.
        const L = Math.hypot(facing.x, facing.y), fx = facing.x / L, fy = facing.y / L;
        tie = (t) => {
          const p = center(t), vx = (p.x - gc.x) / tileW, vy = (p.y - gc.y) / tileW;
          const along = vx * fx + vy * fy;
          return { ahead: along > AHEAD_EPS, k1: -along, k2: Math.abs(vx * fy - vy * fx) };
        };
      } else {
        // No facing: the side of the goal the group comes from fills first.
        let gx = 0, gy = 0;
        for (const u of group) { const p = center(u.c); gx += p.x; gy += p.y; }
        gx /= group.length; gy /= group.length;
        tie = (t) => { const p = center(t); return { ahead: false, k1: Math.hypot(p.x - gx, p.y - gy) / tileW, k2: 0 }; };
      }
      return {
        score(c, t, isCurrent) {
          const k = tileUnit(unitOf(c), t);
          if (!k) return null;
          const r = tie(t);
          if (r.ahead && !isCurrent) return null;
          let v = distTo(unitOf(c), t);
          if (!isFinite(v)) return null;
          if (settings.cover) {
            v -= COVER_W * (k.defense || 0);
            if ((k.health || 0) < 0) v += HAZARD;
          }
          return { v, k1: r.k1, k2: r.k2 };
        },
      };
    }

    // One round of planning, no engine calls and no changes: which unit goes to
    // which tile. Returns [{ u, o }] with o = an entry of options(u.c).
    function planRound(ctx, active, banned) {
      leaving = new Set(active.map((u) => u.c));
      try {
        // Candidate (unit, tile) pairs that improve the unit's position.
        const pairs = [];
        for (const u of active) {
          const cur = ctx.score(u.c, u.c, true);
          if (cur === null) continue;
          for (const o of options(u.c).values()) {
            if (banned.has(u.i + '>' + key(o.t))) continue;
            const s = ctx.score(u.c, o.t, false);
            if (s === null || s.v >= cur.v - 1e-9) continue;
            pairs.push({ u, o, v: s.v, k1: s.k1, k2: s.k2, near: hexDist(u.c, o.t), spd: speed(u.c) });
          }
        }
        // Preference: best tile first; tie-breaks of the tile; per tile the
        // nearest unit; tie -> slowest; then the cheapest path.
        pairs.sort((a, b) =>
          a.v - b.v || a.k1 - b.k1 || a.k2 - b.k2 ||
          a.near - b.near || a.spd - b.spd || a.o.cost - b.o.cost);

        // Assign tier by tier (tiles of equal score). Within a tier, a maximum
        // matching fills as many tiles as possible: a slow unit that can't reach
        // the far tile takes a near one, and a unit that can reach it goes there.
        // Units are tried in preference order, so the rules above still decide
        // whenever that doesn't cost a tile.
        const takenU = new Set(), takenT = new Set(), plan = [];
        const tiers = new Map();
        for (const p of pairs) {
          const t = Math.round(p.v * 1000);
          if (!tiers.has(t)) tiers.set(t, []);
          tiers.get(t).push(p);
        }
        for (const t of [...tiers.keys()].sort((a, b) => a - b)) {
          const byUnit = new Map();
          for (const p of tiers.get(t)) {
            if (takenU.has(p.u) || takenT.has(p.o.t)) continue;
            if (!byUnit.has(p.u)) byUnit.set(p.u, []);
            byUnit.get(p.u).push(p);
          }
          const holder = new Map(); // tile -> pair
          const tryUnit = (u, seen) => {
            for (const p of byUnit.get(u)) {
              if (seen.has(p.o.t)) continue;
              seen.add(p.o.t);
              const h = holder.get(p.o.t);
              if (!h || tryUnit(h.u, seen)) { holder.set(p.o.t, p); return true; }
            }
            return false;
          };
          for (const u of byUnit.keys()) tryUnit(u, new Set());
          const won = [...holder.values()].sort((a, b) =>
            a.k1 - b.k1 || a.k2 - b.k2 || a.near - b.near || a.spd - b.spd);
          for (const p of won) { takenU.add(p.u); takenT.add(p.o.t); plan.push(p); }
        }
        return plan;
      } finally {
        leaving = new Set();
      }
    }

    const selectedGroup = () => [...sel].map(coordAt).filter(movable).map((c, i) => ({ c, i }));

    // ---- formation: painted tiles, minimum-cost assignment ----------------------
    // Weights of the assignment, from most to least important (each level
    // outweighs everything below it): a filled tile, defense points ("Prefer
    // cover"), not using the retreat step, movement points, speed (slowest wins).
    const F_FILL = 1e12, F_DEF = 1e6, F_RETREAT = 1e4, F_TRAVEL = 10, F_SPEED = 0.01, F_NONE = 1e13;

    // Min-cost assignment of n rows to m >= n columns (Hungarian method,
    // O(n^2 m)). cost(i, j) with 0-based i, j. Returns col[i].
    function hungarian(n, m, cost) {
      const u = new Float64Array(n + 1), v = new Float64Array(m + 1);
      const p = new Int32Array(m + 1), way = new Int32Array(m + 1);
      for (let i = 1; i <= n; i++) {
        p[0] = i;
        let j0 = 0;
        const minv = new Float64Array(m + 1).fill(Infinity), used = new Uint8Array(m + 1);
        do {
          used[j0] = 1;
          const i0 = p[j0];
          let delta = Infinity, j1 = 0;
          for (let j = 1; j <= m; j++) {
            if (used[j]) continue;
            const cur = cost(i0 - 1, j - 1) - u[i0] - v[j];
            if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
            if (minv[j] < delta) { delta = minv[j]; j1 = j; }
          }
          for (let j = 0; j <= m; j++) {
            if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
          }
          j0 = j1;
        } while (p[j0] !== 0);
        do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
      }
      const col = new Array(n).fill(-1);
      for (let j = 1; j <= m; j++) if (p[j]) col[p[j] - 1] = j - 1;
      return col;
    }

    // Which unit goes to which formation tile. Returns
    //   { plan: [{ u, o }] moves to make, assigned: [{ u, t, o }] incl. units
    //     already standing on their tile, empty: tiles nobody can fill,
    //     blocked: tiles held by a unit that isn't selected }
    function formationPlan(active, banned) {
      leaving = new Set(active.map((u) => u.c));
      try {
        const tiles = [...formation].map(coordAt).filter(Boolean);
        const free = [], blocked = [];
        for (const t of tiles) (!A.has(t) || leaving.has(t) ? free : blocked).push(t);
        const rows = active.map((u) => {
          const row = new Map(); // column -> { o, cost }
          if (!free.length) return row;
          const opts = options(u.c), unit = unitOf(u.c), spd = speed(u.c);
          free.forEach((t, j) => {
            let o;
            if (t === u.c) o = { t, cost: 0, via: null, kind: 'stay' };
            else {
              o = opts.get(t);
              if (!o || banned.has(u.i + '>' + key(t))) return;
            }
            const tu = tileUnit(unit, t);
            if (!tu) return;
            let c = -F_FILL + F_TRAVEL * o.cost + F_SPEED * spd;
            if (settings.cover) {
              c -= F_DEF * (tu.defense || 0);
              if ((tu.health || 0) < 0) c += F_DEF * HAZARD;
            }
            if (o.kind === 'move+retreat') c += F_RETREAT;
            row.set(j, { o, cost: c });
          });
          return row;
        });
        // One extra "stays where it is" column per unit (cost 0), so every unit
        // always has a choice and unreachable tiles simply stay empty.
        const n = active.length, m = free.length + n;
        const col = n ? hungarian(n, m, (i, j) => {
          if (j >= free.length) return 0;
          const r = rows[i].get(j);
          return r ? r.cost : F_NONE;
        }) : [];
        const plan = [], assigned = [], filled = new Set();
        col.forEach((j, i) => {
          const r = j >= 0 && j < free.length ? rows[i].get(j) : null;
          if (!r) return;
          filled.add(free[j]);
          assigned.push({ u: active[i], t: free[j], o: r.o });
          if (r.o.kind !== 'stay') plan.push({ u: active[i], o: r.o });
        });
        return { plan, assigned, empty: free.filter((t) => !filled.has(t)), blocked };
      } finally {
        leaving = new Set();
      }
    }

    const fpTimer = { id: null, force: false, k: null };
    function formationPreview() {
      const k = myTurn() + '|' + selVersion + '|' + formVersion + '|' + settings.retreat + '|' + settings.cover + '|' + queueLen();
      if (fprev && fprev.k === k) return fprev;
      // Large groups (planning takes ~0.1-0.3 s): keep the old preview while
      // painting and plan once the mouse rests, so painting stays smooth.
      if (sel.size > 60 && !fpTimer.force) {
        // the overlay redraws every frame while the ants run: only restart the
        // wait when the formation or selection actually changed
        if (fpTimer.k === k) return fprev || { k: null, plan: [], assigned: [], empty: [], blocked: [] };
        fpTimer.k = k;
        clearTimeout(fpTimer.id);
        fpTimer.id = setTimeout(() => { fpTimer.force = true; try { formationPreview(); } finally { fpTimer.force = false; } panelState = ''; draw(); }, 150);
        return fprev || { k: null, plan: [], assigned: [], empty: [], blocked: [] };
      }
      const group = myTurn() ? selectedGroup() : [];
      let r;
      try { r = formationPlan(group, new Set()); } catch (e) {
        console.error(TAG, 'formation preview failed', e);
        r = { plan: [], assigned: [], empty: [], blocked: [] };
      }
      fprev = Object.assign(r, { k });
      return fprev;
    }

    function formationMove() {
      if (!formation.size) return;
      if (!runBulk((active, banned) => formationPlan(active, banned).plan)) return;
      // The formation belongs to this selection: done after the move.
      const tiles = [...formation].map(coordAt).filter(Boolean);
      const open = tiles.filter((t) => !isMine(t)).length;
      clearFormation(true);
      if (open) flash(`${lastSteps} steps · ${open} tile${open === 1 ? '' : 's'} stayed empty`);
      draw();
    }

    function clearFormation(quiet) {
      if (!formation.size) return;
      formation.clear();
      formVersion++;
      if (!quiet) flash('Formation cleared');
      draw();
    }

    // Paint stroke: the first tile decides whether the stroke paints or erases.
    function paintAt(d, p) {
      const c = tileAt(p);
      if (!c) return;
      const k = key(c);
      if (d.mode === null) d.mode = !formation.has(k);
      if (d.mode === formation.has(k)) return;
      d.mode ? formation.add(k) : formation.delete(k);
      formVersion++;
      draw();
    }

    // What a gather would do in its first round, for the preview.
    function previewPlan(goal, facing) {
      const group = selectedGroup();
      if (!group.length) return [];
      return planRound(makeCtx(goal, facing, group), group, new Set())
        .map((p) => ({ from: p.u.c, to: p.o.t }));
    }

    // ---- chain mode (follow the leader) ------------------------------------------
    // Tiles from `from` to `to` (both included) along the cheapest route for this
    // unit type: down the travel field (impassable tiles count as detours).
    function pathFor(unit, from, to, field) {
      const d = field || travelField(unit, to), out = [from];
      let cur = from;
      for (let guard = A.coords().length; cur !== to && guard > 0; guard--) {
        let best = null, bv = Infinity;
        for (const n of neighbors(cur)) {
          if (!d.has(n)) continue;
          const v = d.get(n) + d.enter(n);
          if (v < bv) { bv = v; best = n; }
        }
        if (!best) break;
        out.push(best);
        cur = best;
      }
      return out;
    }

    // The same route between two nearby tiles, searched from `from` and stopped
    // as soon as `to` is reached (a gap between two units of the chain), so a
    // scattered selection doesn't cost a whole-map search per gap.
    const stepCost = new Map(); // unit type -> its cheapest tile cost (as travelField)
    function pathBetween(unit, from, to) {
      const id = A.stats(unit).id;
      if (!stepCost.has(id)) {
        let base = Infinity;
        for (const c of A.coords()) { const t = tileUnit(unit, c); if (t) base = Math.min(base, t.movement + 1); }
        stepCost.set(id, isFinite(base) && base > 0 ? base : 1);
      }
      const base = stepCost.get(id);
      const enter = (c) => { const t = tileUnit(unit, c); return t ? (t.movement + 1) / base : BLOCK; };
      const d = new Map([[from, 0]]), prev = new Map(), heap = [[0, from]];
      const push = (e) => {
        heap.push(e);
        for (let i = heap.length - 1; i > 0;) { const pi = (i - 1) >> 1; if (heap[pi][0] <= heap[i][0]) break; [heap[pi], heap[i]] = [heap[i], heap[pi]]; i = pi; }
      };
      const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          for (let i = 0; ;) {
            const l = 2 * i + 1, r = l + 1; let k = i;
            if (l < heap.length && heap[l][0] < heap[k][0]) k = l;
            if (r < heap.length && heap[r][0] < heap[k][0]) k = r;
            if (k === i) break;
            [heap[k], heap[i]] = [heap[i], heap[k]]; i = k;
          }
        }
        return top;
      };
      while (heap.length) {
        const [cost, c] = pop();
        if (c === to) break;
        if (cost > d.get(c)) continue;
        for (const n of neighbors(c)) {
          const nc = cost + enter(n);
          if (!d.has(n) || nc < d.get(n)) { d.set(n, nc); prev.set(n, c); push([nc, n]); }
        }
      }
      if (!prev.has(to)) return [from, to];
      const out = [to];
      for (let c = to; c !== from;) { c = prev.get(c); out.push(c); }
      return out.reverse();
    }

    // Order = how far each unit still has to go to the target, by its own route
    // (travel distance for its type): the nearest is the head, the farthest the
    // tail. Straight-line distance between units is no good here: a boat in a
    // bay can be next to the head across the land but the last one by water.
    function chainOrder(group, goal) {
      const fields = new Map();
      const field = (unit) => {
        const id = A.stats(unit).id;
        if (!fields.has(id)) fields.set(id, travelField(unit, goal));
        return fields.get(id);
      };
      const td = (u) => { const v = field(unitOf(u.c)).get(u.c); return v === undefined ? Infinity : v; };
      const rest = group.slice().sort((a, b) => td(a) - td(b) || hexDist(a.c, goal) - hexDist(b.c, goal) || a.i - b.i);
      return { order: rest, field };
    }

    // The trail: from the tail through every unit's tile (gaps between units
    // filled with the follower's route) to the head, then the head's route to
    // the target. idx: where each unit stands on it.
    function chainState(group, goal) {
      const { order, field } = chainOrder(group, goal);
      const trail = [], idx = new Map();
      for (let k = order.length - 1; k >= 1; k--) {
        const u = order[k], ahead = order[k - 1].c;
        idx.set(u.i, trail.length);
        if (hexDist(u.c, ahead) <= 1) trail.push(u.c);
        else trail.push(...pathBetween(unitOf(u.c), u.c, ahead).slice(0, -1));
      }
      const head = order[0];
      idx.set(head.i, trail.length);
      trail.push(...pathFor(unitOf(head.c), head.c, goal, field(unitOf(head.c))));
      // Never let the trail run over itself: where it comes back to a tile it
      // already passed, the loop in between is cut out (a unit standing in the
      // loop counts as standing where the loop starts).
      const clean = [], seen = new Map(), remap = new Map();
      for (let i = 0; i < trail.length; i++) {
        const k = key(trail[i]);
        if (seen.has(k)) {
          const j = seen.get(k);
          for (const t of clean.splice(j + 1)) seen.delete(key(t));
          remap.set(i, j);
          for (const [old, now] of remap) if (now > j) remap.set(old, j);
        } else {
          seen.set(k, clean.length);
          remap.set(i, clean.length);
          clean.push(trail[i]);
        }
      }
      for (const [ui, ix] of idx) idx.set(ui, remap.get(ix));
      return { goal, order, trail: clean, idx, planned: new Map() };
    }

    // One round: head first, each unit to the furthest trail tile it can reach
    // that is behind the (new) tile of the unit ahead of it. No engine calls.
    function chainPlanRound(st, active, banned) {
      leaving = new Set(st.order.map((u) => u.c));
      try {
        const act = new Set(active), plan = [], claimed = new Set(), moved = new Set();
        let limit = st.trail.length - 1;
        for (const u of st.order) {
          const pj = st.planned.get(u.i);
          if (pj !== undefined && st.trail[pj] === u.c) st.idx.set(u.i, pj);
          const cur = st.idx.get(u.i);
          let best = null;
          if (act.has(u) && cur < limit) {
            const opts = options(u.c);
            for (let j = limit; j > cur && !best; j--) {
              const t = st.trail[j], k = key(t);
              if (t === u.c || claimed.has(k) || banned.has(u.i + '>' + k)) continue;
              if (A.has(t) && !moved.has(t)) continue; // a unit that stays (or isn't in the chain)
              const o = opts.get(t);
              if (o) best = { j, o };
            }
          }
          if (best) {
            plan.push({ u, o: best.o });
            st.planned.set(u.i, best.j);
            claimed.add(key(best.o.t));
            moved.add(u.c);
            limit = best.j - 1;
          } else {
            claimed.add(key(u.c));
            limit = Math.min(limit, cur) - 1;
          }
        }
        return plan;
      } finally {
        leaving = new Set();
      }
    }

    function chainPreview(goal) {
      const group = selectedGroup();
      if (!group.length || !goal) return { pairs: [], trail: [] };
      const st = chainState(group, goal);
      const plan = chainPlanRound(st, group, new Set());
      return { pairs: plan.map((p) => ({ from: p.u.c, to: p.o.t })), trail: st.trail, head: st.order[0].c };
    }

    function chainMove(goal) {
      if (!goal) return;
      let st = null;
      const ok = runBulk((active, banned) => {
        if (!st) st = chainState(active, goal);
        return chainPlanRound(st, active, banned);
      });
      if (ok) {
        if (chainHeld) chainUsed = true;
        flash(`⛓ ${lastSteps} steps`);
      }
      draw();
    }

    function setChain(on, quiet) {
      chainOn = !!on;
      if (!chainOn) { chainHeld = null; chainUsed = false; }
      if (aim && aim.locked) aim = null;
      if (aim) { aim.pkey = null; refreshPreview(); }
      else setHoverAim(hoverPoint());
      if (!quiet) flash(chainOn ? 'Chain mode: the units follow the leader' : 'Chain mode off');
      panelState = '';
      draw();
    }

    // ---- execution (engine-validated, exactly like a click) -------------------

    // Drop a tile's cached move/retreat range so the engine recomputes it from
    // the current board (instead of clearing the caches of the whole map).
    function fresh(c) {
      if (fn(c, 'clearMoveableCoordinates')) c.clearMoveableCoordinates();
      if (fn(c, 'clearRetreatableCoordinates')) c.clearRetreatableCoordinates();
    }

    function stageMove(c1, c2) {
      if (!A.doMove(c1, c2)) return false;
      A.save('move', [A.X(c1), A.Y(c1), A.X(c2), A.Y(c2)], bulkId);
      c2.removeUnitProgression('move');
      return true;
    }

    function stageRetreat(c1, c2) {
      if (!A.doRetreat(c1, c2)) return false;
      A.save('retreat', [A.X(c1), A.Y(c1), A.X(c2), A.Y(c2)], bulkId);
      c2.removeUnitProgression('retreat');
      return true;
    }

    // 'done' | 'partial' (moved, retreat refused) | 'fail'
    function execute(u, o) {
      const c1 = u.c;
      if (A.has(o.t)) return 'fail';
      A.setSelected(c1); // same state the UI is in when you click a destination
      fresh(c1);
      if (o.kind === 'move') {
        if (A.canMove(c1, o.t) && stageMove(c1, o.t)) { u.c = o.t; return 'done'; }
        return 'fail';
      }
      if (o.kind === 'retreat') {
        if (A.canRetreat(c1, o.t) && stageRetreat(c1, o.t)) { u.c = o.t; return 'done'; }
        return 'fail';
      }
      const a = o.via;
      if (A.has(a) || !A.canMove(c1, a) || !stageMove(c1, a)) return 'fail';
      u.c = a;
      A.setSelected(a);
      fresh(a);
      if (A.canRetreat(a, o.t) && stageRetreat(a, o.t)) { u.c = o.t; return 'done'; }
      return 'partial';
    }

    function queueLen() { return A.queueTags().length; }

    function bulkMove(goal, facing) {
      const group = selectedGroup();
      if (!group.length) return clearSelection();
      const ctx = makeCtx(goal, facing, group);
      runBulk((active, banned) => planRound(ctx, active, banned));
    }

    // Runs a bulk move for the selected units; plan(active, banned) -> [{ u, o }]
    // is asked again each round (units with steps left, refused steps banned).
    let lastSteps = 0;
    function runBulk(planFn) {
      lastSteps = 0;
      if (!myTurn()) { flash('Not your turn'); return false; }
      if (A.isLocked()) { flash('Game is busy, try again'); return false; }
      const group = selectedGroup();
      if (!group.length) { clearSelection(); return false; }

      const t0 = performance.now();
      A.setLocked(true);
      inBulk = true;
      bulkId = ++bulkSeq;
      const before = queueLen();
      let rounds = 0;
      const banned = new Set(); // "unit>tile" pairs the engine refused

      A.batch(() => {
        try {
          for (rounds = 0; rounds < MAX_ROUNDS; rounds++) {
            const active = group.filter((u) => movable(u.c));
            if (!active.length) break;
            const plan = planFn(active, banned);

            // Execute in waves: a unit whose tile or path is still blocked by a
            // friend waits until that friend has moved.
            let pending = plan, any = false;
            while (pending.length) {
              const next = [];
              let progress = false;
              for (const p of pending) {
                const r = execute(p.u, p.o);
                if (r === 'fail') next.push(p);
                else { progress = true; any = true; }
              }
              pending = next;
              if (!progress) break;
            }
            for (const p of pending) banned.add(p.u.i + '>' + key(p.o.t));
            if (!any && !pending.length) break;
          }
        } catch (e) {
          console.error(TAG, 'bulk move failed', e);
          flash('Error, see console');
        } finally {
          leaving = new Set();
          inBulk = false;
          bulkId = null;
          A.afterBulk();
          A.setLocked(false);
          sel.clear();
          selVersion++;
        }
      }, at);
      A.redraw();

      const steps = queueLen() - before;
      lastSteps = steps;
      console.log(TAG, `${steps} steps for ${group.length} units in ${rounds} round(s), ` +
        `${Math.round(performance.now() - t0)}ms`);
      flash(`${steps} steps`);
      return true;
    }

    // ---- undo: the newest actions that belong to one bulk move ----------------
    function topBulkSize() {
      const q = A.queueTags();
      const top = q[q.length - 1];
      if (top == null) return 0;
      let n = 0;
      for (let i = q.length - 1; i >= 0 && q[i] === top; i--) n++;
      return n;
    }

    function undoBulk() {
      if (!myTurn()) return;
      const n = topBulkSize();
      if (!n) return flash(queueLen() ? 'Last action was not a bulk move' : 'Nothing to undo');
      const t0 = performance.now();
      A.undo(n, at);
      console.log(TAG, `undid ${n} steps in ${Math.round(performance.now() - t0)}ms`);
      flash(`Undid ${n} steps`);
      draw();
    }

    // ---- overlay ---------------------------------------------------------------
    // Colours from your player colour (the game's palette: lightest, lighter,
    // normal, darker, darkest). Falls back to yellow/blue if unknown.
    const FALLBACK = { sel: '#ffd538', selEdge: '#ffd538', aim: '#72ceff', aimEdge: '#35B9FF', line: '#146ec8' };
    let theme = FALLBACK;
    function updateTheme() {
      let h = null;
      try { h = A.thisPlayer() && A.playerColor(A.thisPlayer()).hex; } catch (e) { /* ignore */ }
      theme = h && h.normal ? {
        sel: h.normal, selEdge: h.darkest || h.darker || h.normal,
        aim: h.lighter || h.normal, aimEdge: h.darkest || h.darker || h.normal,
        line: h.darkest || h.darker || h.normal,
      } : FALLBACK;
      if (panel && panel.__taTheme !== theme.sel) {
        panel.__taTheme = theme.sel;
        panel.style.borderColor = theme.sel;
        for (const k of ['icon1', 'icon2']) {
          const el = panel.querySelector(`[data-k=${k}]`);
          el.setAttribute('fill', theme.sel);
          el.setAttribute('stroke', theme.selEdge);
        }
        panel.querySelector('[data-k=badge]').style.background = theme.selEdge;
      }
    }

    // Facing while the target is locked: from the target toward the mouse. Null
    // (plain cluster) while unlocked or with the mouse still on the target tile.
    function aimFacing(a) {
      if (!a.locked || chainOn) return null;
      const gc = center(a.goal), dx = a.x1 - gc.x, dy = a.y1 - gc.y;
      if (Math.hypot(dx, dy) < 0.6 * A.tileW()) return null;
      return { x: dx, y: dy };
    }

    function drawAim(R, z) {
      if (aim.trail && aim.trail.length > 1) {
        // chain mode: the trail the units follow, tail to target
        for (let i = 0; i + 1 < aim.trail.length; i++) {
          R.line(center(aim.trail[i]), center(aim.trail[i + 1]), { stroke: '#ffffff', strokeA: .7, width: Math.max(2, 6 * z) });
          R.line(center(aim.trail[i]), center(aim.trail[i + 1]), { stroke: theme.line, strokeA: .85, width: Math.max(1, 3 * z), dash: [3 * z, 4 * z] });
        }
      }
      if (aim.preview) {
        for (const p of aim.preview) {
          R.poly(hexPts(p.to), { fill: theme.aim, fillA: .3, stroke: theme.line, strokeA: .95, width: Math.max(1, 2 * z), dash: [5 * z, 4 * z] });
        }
        for (const p of aim.preview) {
          R.line(center(p.from), center(p.to), { stroke: theme.line, strokeA: .6, width: Math.max(1, 1.5 * z) });
        }
      }
      const gc = center(aim.goal);
      // Target: filled, with "marching ants" running around its edge (a light
      // base line plus dark dashes that move), so it stands out from the
      // still, dashed preview tiles.
      const tp = hexPts(aim.goal), w = Math.max(1.5, (aim.locked ? 4 : 3) * z);
      R.poly(tp, { fill: theme.aim, fillA: aim.locked ? .6 : .35, stroke: '#ffffff', strokeA: .9, width: w });
      R.poly(tp, { stroke: theme.aimEdge, width: w, dash: [7 * z, 5 * z], dashOffset: -antsOffset(z) });
      if (!aimFacing(aim)) return;

      const dx = aim.x1 - gc.x, dy = aim.y1 - gc.y, L = Math.hypot(dx, dy) || 1;
      const ux = dx / L, uy = dy / L;
      // front line through the goal, perpendicular to the facing
      const half = 2.5 * A.tileW();
      R.line({ x: gc.x - uy * half, y: gc.y + ux * half }, { x: gc.x + uy * half, y: gc.y - ux * half },
        { stroke: theme.aimEdge, strokeA: .9, width: 3 * z, dash: [8 * z, 6 * z] });
      // arrow
      const len = Math.max(L, 40 * z);
      const tip = { x: gc.x + ux * len, y: gc.y + uy * len };
      R.line(gc, tip, { stroke: theme.aimEdge, width: 4 * z });
      const h = 14 * z * 0.6;
      R.poly([
        { x: tip.x + ux * h, y: tip.y + uy * h },
        { x: tip.x - ux * h - uy * h, y: tip.y - uy * h + ux * h },
        { x: tip.x - ux * h + uy * h, y: tip.y - uy * h - ux * h },
      ], { fill: theme.aimEdge });
    }

    // ---- target animation ------------------------------------------------------
    // Runs only while a target is shown, ~30 frames a second; stays still when
    // the system asks for reduced motion.
    let reduceMotion = false;
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      reduceMotion = mq.matches;
      if (mq.addEventListener) mq.addEventListener('change', (e) => { reduceMotion = e.matches; });
    } catch (e) { /* ignore */ }
    const antsOffset = (z) => (reduceMotion ? 0 : (performance.now() / 1000) * 24 * z);
    let animating = false, lastFrame = 0;
    function animate() {
      if (animating || reduceMotion) return;
      animating = true;
      const loop = (ts) => {
        if ((!aim && !formation.size) || reduceMotion) { animating = false; return; }
        if (!(ts - lastFrame < 33)) { lastFrame = ts; draw(); }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    function draw() {
      // A formation only exists together with a selection (on your turn).
      if (formation.size && (!sel.size || !myTurn())) { formation.clear(); formVersion++; }
      const R = A.overlay();
      if (!R) return;
      if (!myTurn()) A.newTurn();
      for (const k of [...sel]) if (!movable(coordAt(k))) { sel.delete(k); selVersion++; }
      if (aim && (!sel.size || !myTurn() || formation.size)) aim = null;
      if (aim) refreshPreview();

      updateTheme();
      const z = A.tileW() / 64; // line widths scale with the tile size
      R.clear();
      for (const k of sel) {
        R.poly(hexPts(coordAt(k)), { fill: theme.sel, fillA: .4, stroke: theme.selEdge, width: Math.max(1, 2 * z) });
      }
      if (formation.size) { drawFormation(R, z); animate(); }
      if (aim) { drawAim(R, z); animate(); }
      if (drag && drag.kind === 'area') {
        const a = areaOf(drag);
        for (const c of a.tiles) {
          const pts = hexPts(c);
          // units that will be selected look selected already
          if (movable(c) && !sel.has(key(c))) R.poly(pts, { fill: theme.sel, fillA: .4, stroke: theme.selEdge, width: Math.max(1, 2 * z) });
          else R.poly(pts, { fill: theme.sel, fillA: .12 });
        }
        // outline: tile edges whose neighbour is outside the area
        for (const c of a.tiles) {
          const pts = hexPts(c), nb = A.Y(c) & 1 ? EDGE_NB.odd : EDGE_NB.even;
          for (let i = 0; i < 6; i++) {
            if (a.keys.has((A.X(c) + nb[i][0]) + ',' + (A.Y(c) + nb[i][1]))) continue;
            R.line(pts[i], pts[(i + 1) % 6], { stroke: '#ffffff', strokeA: .85, width: 5 * z });
            R.line(pts[i], pts[(i + 1) % 6], { stroke: theme.selEdge, width: 3 * z });
          }
        }
      } else if (drag && drag.moved) {
        const x0 = Math.min(drag.x0, drag.x1), y0 = Math.min(drag.y0, drag.y1);
        const x1 = Math.max(drag.x0, drag.x1), y1 = Math.max(drag.y0, drag.y1);
        R.poly([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
          { fill: theme.sel, fillA: .15, stroke: theme.selEdge, width: 2 * z, dash: [6 * z, 4 * z] });
      }
      updatePanel();
    }

    // Formation tiles: drawn like the target (light fill, marching ants). With units selected, the
    // preview: dashed tiles + a line from each unit to the tile it will take,
    // red dashed outline + cross on tiles no selected unit can reach.
    function drawFormation(R, z) {
      const fp = sel.size ? formationPreview() : null;
      const w = Math.max(1.5, 3 * z);
      for (const k of formation) {
        const c = coordAt(k);
        if (!c) continue;
        const pts = hexPts(c);
        // like the target tile: light base line with marching ants
        R.poly(pts, { fill: theme.aim, fillA: .35, stroke: '#ffffff', strokeA: .95, width: w });
        R.poly(pts, { stroke: theme.aimEdge, width: w, dash: [7 * z, 5 * z], dashOffset: -antsOffset(z) });
      }
      if (!fp) return;
      for (const a of fp.assigned) {
        if (a.u.c === a.t) continue;
        R.poly(hexPts(a.t), { fill: theme.aim, fillA: .3, stroke: theme.line, strokeA: .95, width: Math.max(1, 2 * z), dash: [5 * z, 4 * z] });
        R.line(center(a.u.c), center(a.t), { stroke: theme.line, strokeA: .7, width: Math.max(1, 2 * z) });
      }
      for (const t of fp.empty) {
        const pts = hexPts(t), m = center(t), r = A.tileW() * .18;
        R.poly(pts, { stroke: '#d01818', width: Math.max(1, 2.5 * z), dash: [5 * z, 4 * z] });
        R.line({ x: m.x - r, y: m.y - r }, { x: m.x + r, y: m.y + r }, { stroke: '#d01818', width: Math.max(1, 3 * z) });
        R.line({ x: m.x - r, y: m.y + r }, { x: m.x + r, y: m.y - r }, { stroke: '#d01818', width: Math.max(1, 3 * z) });
      }
    }

    // Target follows the mouse (unlocked state).
    function setHoverAim(p) {
      if (!sel.size || !myTurn() || drag || formation.size) { if (aim && !aim.locked) { aim = null; draw(); } return; }
      if (aim && aim.locked) return;
      const t = tileAt(p);
      if (!t) { if (aim) { aim = null; draw(); } return; }
      if (aim && aim.goal === t) return;
      aim = { goal: t, locked: false, pressed: false, dragged: false, second: false,
        x0: p.x, y0: p.y, x1: p.x, y1: p.y, pkey: null, preview: aim ? aim.preview : null, trail: aim ? aim.trail : null };
      draw();
      refreshPreview();
    }

    function lockAim(goal, p) {
      aim = { goal, locked: true, pressed: false, dragged: false, second: false,
        x0: p.x, y0: p.y, x1: p.x, y1: p.y, pkey: null,
        preview: aim && aim.goal === goal ? aim.preview : null };
      draw();
      refreshPreview();
    }

    function unlockAim() {
      if (!aim || !aim.locked) return;
      aim = null;
      setHoverAim(hoverPoint());
      draw();
    }

    // Recompute the preview when target, facing (15° steps) or selection change.
    // Large groups wait until the mouse rests briefly, so sweeping stays smooth.
    let previewTimer = null;
    function previewKey(a) {
      const f = aimFacing(a);
      return key(a.goal) + '|' + (f ? Math.round(Math.atan2(f.y, f.x) / (Math.PI / 12)) : 'none') + '|' + selVersion + '|' + chainOn;
    }
    function refreshPreview() {
      if (!aim || previewKey(aim) === aim.pkey) return;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => {
        if (!aim) return;
        aim.pkey = previewKey(aim);
        try {
          if (chainOn) {
            const cp = chainPreview(aim.goal);
            aim.preview = cp.pairs;
            aim.trail = cp.trail;
          } else {
            aim.preview = previewPlan(aim.goal, aimFacing(aim));
            aim.trail = null;
          }
        } catch (e) {
          console.error(TAG, 'preview failed', e);
          aim.preview = null;
          aim.trail = null;
        }
        draw();
      }, sel.size > 60 ? 100 : 0);
    }

    // ---- panel -----------------------------------------------------------------
    function buildPanel() {
      if (panel || !document.body) return;
      const style = document.createElement('style');
      style.textContent = `
        #ta-bulk-panel { position: fixed; left: 12px; bottom: 12px; z-index: 9999;
          background: rgba(255,255,255,.95); border: 2px solid #ffd538; border-radius: 8px;
          padding: 6px 8px; font: 13px/1.4 "Open Sans", system-ui, sans-serif; color: #222;
          box-shadow: 0 2px 8px rgba(0,0,0,.25); max-width: calc(100vw - 24px); pointer-events: auto; }
        #ta-bulk-panel.ta-beta { left: 50%; transform: translateX(-50%); bottom: auto; top: 8px; }
        #ta-bulk-panel .ta-head { all: unset; display: flex; gap: 6px; align-items: center; cursor: pointer;
          font: inherit; color: inherit; white-space: nowrap; }
        #ta-bulk-panel .ta-head:focus-visible { outline: 2px solid #35B9FF; outline-offset: 2px; border-radius: 4px; }
        #ta-bulk-panel .ta-icon { width: 16px; height: 16px; flex: none; }
        #ta-bulk-panel .ta-badge { min-width: 18px; padding: 0 5px; border-radius: 9px; font-size: 11px;
          font-weight: 700; line-height: 18px; text-align: center; color: #fff; background: #555; }
        #ta-bulk-panel .ta-badge:empty { display: none; }
        #ta-bulk-panel .ta-form { font-size: 11px; font-weight: 700; padding: 0 5px; border-radius: 9px;
          line-height: 18px; border: 1.5px solid currentColor; }
        #ta-bulk-panel .ta-form:empty { display: none; }
        #ta-bulk-panel .ta-form.ta-short { color: #d01818; }
        #ta-bulk-panel .ta-chain { font-size: 12px; font-weight: 700; line-height: 18px; padding: 0 5px; border-radius: 9px; color: #fff; background: #333; }
        #ta-bulk-panel .ta-chain[hidden] { display: none; }
        #ta-bulk-panel button[data-k=chain].ta-on { background: #333; border-color: #333; color: #fff; }
        #ta-bulk-panel .ta-pin { flex: none; color: #c4c4c4; transform: rotate(35deg); }
        #ta-bulk-panel.ta-pinned .ta-pin { color: #333; transform: none; }
        #ta-bulk-panel .ta-body { margin-top: 4px; }
        /* Anchored at the bottom (classic): grows upwards, so keep the header at
           the bottom edge, where the pill was, instead of letting it jump up. */
        #ta-bulk-panel:not(.ta-beta) { display: flex; flex-direction: column-reverse; }
        #ta-bulk-panel:not(.ta-beta) .ta-body { margin: 0 0 4px; }
        #ta-bulk-panel.ta-collapsed { padding: 3px 8px; border-radius: 14px; box-shadow: 0 1px 4px rgba(0,0,0,.2); }
        #ta-bulk-panel.ta-collapsed .ta-body,
        #ta-bulk-panel.ta-collapsed .ta-pin { display: none; }
        #ta-bulk-panel .ta-row { display: flex; gap: 4px 8px; align-items: center; flex-wrap: wrap; }
        #ta-bulk-panel label { display: inline-flex; gap: 4px; align-items: center; margin: 0; cursor: pointer; }
        #ta-bulk-panel .ta-hint { color: #666; font-size: 11px; margin-top: 2px; }
        #ta-bulk-panel .ta-msg { color: #20801f; font-weight: 700; }
        #ta-bulk-panel .ta-keys { display: none; margin-top: 6px; padding-top: 6px; border-top: 1px solid #eee; }
        #ta-bulk-panel.ta-open .ta-keys { display: grid; grid-template-columns: auto auto; gap: 4px 10px; align-items: center; }
        #ta-bulk-panel .ta-keys button[data-act] { min-width: 96px; font-family: ui-monospace, Menlo, Consolas, monospace; }
        #ta-bulk-panel .ta-keys button.ta-rec { background: #ffd538; border-color: #e0b800; color: #222; }
        #ta-bulk-panel .ta-keys select { width: auto; }
        #ta-bulk-panel .ta-keys .ta-note { grid-column: 1 / -1; color: #666; font-size: 11px; }
        #ta-bulk-tally { position: fixed; z-index: 9999; display: flex; flex-wrap: wrap; gap: 2px; max-width: 340px;
          padding: 2px 4px; background: rgba(255,255,255,.93); border: 2px solid #ffd538; border-radius: 14px;
          box-shadow: 0 1px 4px rgba(0,0,0,.2); font: 700 12px/1 "Open Sans", system-ui, sans-serif; color: #222; }
        #ta-bulk-tally[hidden] { display: none; }
        #ta-bulk-tally .ta-t { all: unset; display: inline-flex; align-items: center; gap: 1px; padding: 0 5px 0 0;
          border-radius: 10px; cursor: pointer; font: inherit; color: inherit; }
        #ta-bulk-tally .ta-t:hover { background: rgba(0,0,0,.09); }
        #ta-bulk-tally .ta-t canvas { width: 22px; height: 23px; display: block; }
        #ta-bulk-tally .ta-ti { width: 18px; height: 18px; margin: 2px; border-radius: 50%; background: #ccc;
          display: inline-flex; align-items: center; justify-content: center; font-size: 10px; }
      `;
      document.head.appendChild(style);

      panel = document.createElement('div');
      panel.id = 'ta-bulk-panel';
      if (A.name === 'beta') panel.classList.add('ta-beta');
      panel.innerHTML = `
        <button type="button" class="ta-head" data-k="head" title="Bulk move: hover to open, click to keep it open">
          <svg class="ta-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path data-k="icon1" d="M5 1.5 8.5 3.5v4L5 9.5 1.5 7.5v-4z" fill="#ffd538" stroke="#333" stroke-width="1"/>
            <path data-k="icon2" d="M11 6.5l3.5 2v4L11 14.5 7.5 12.5v-4z" fill="#ffd538" stroke="#333" stroke-width="1"/>
          </svg>
          <strong>Bulk</strong>
          <span class="ta-badge" data-k="badge" title="units selected"></span>
          <span class="ta-form" data-k="form" title="formation: tiles filled / painted"></span>
          <span class="ta-chain" data-k="chainpill" title="Chain mode: the units follow the leader" hidden>⛓</span>
          <span class="ta-msg" data-k="msg"></span>
          <svg class="ta-pin" data-k="pin" viewBox="0 0 16 16" width="13" height="13" aria-label="pinned">
            <path d="M6 1.5h4l-.6 4.2 2.6 2.3v1.2H8.7L8 14.5l-.7-5.3H4V8l2.6-2.3z" fill="currentColor"/>
          </svg>
        </button>
        <div class="ta-body">
        <div class="ta-row">
          <span data-k="count">0 selected</span>
          <button type="button" class="btn btn-sm btn-outline-secondary py-0" data-k="all">All</button>
          <button type="button" class="btn btn-sm btn-outline-secondary py-0" data-k="screen" title="Select your movable units visible on screen">On screen</button>
          <button type="button" class="btn btn-sm btn-outline-secondary py-0" data-k="clear">Clear</button>
          <button type="button" class="btn btn-sm btn-outline-primary py-0" data-k="undo">Undo bulk</button>
          <button type="button" class="btn btn-sm btn-outline-secondary py-0" data-k="chain" title="${HELP.chain}">⛓ Chain</button>
          <button type="button" class="btn btn-sm btn-outline-danger py-0" data-k="fclear" title="Remove the painted formation">Clear formation</button>
        </div>
        <div class="ta-row" style="margin-top:2px">
          <label title="${HELP.retreat}">
            <input type="checkbox" data-k="retreat"> Use retreat</label>
          <label title="${HELP.cover}">
            <input type="checkbox" data-k="cover"> Prefer cover</label>
          <label title="${HELP.tally}">
            <input type="checkbox" data-k="tally"> Selection bubble</label>
          <button type="button" class="btn btn-sm btn-link py-0 px-1" data-k="keys" title="Change hotkeys">⌨ Keys</button>
        </div>
        <div class="ta-hint" data-k="hint"></div>
        <div class="ta-keys" data-k="keypanel">
          <span>Select with</span>
          <span><select class="form-select form-select-sm d-inline-block" data-k="mod"
            title="${HELP.selectMod}">
            ${MODS.map((m) => `<option value="${m}">${m === 'Meta' ? 'Meta (⌘ / Win)' : m} + click / drag</option>`).join('')}
          </select></span>
          <span>Area select with</span>
          <span><select class="form-select form-select-sm d-inline-block" data-k="areamod"
            title="${HELP.areaMod}">
            ${MODS.map((m) => `<option value="${m}">${m === 'Meta' ? 'Meta (⌘ / Win)' : m === 'Alt' ? 'Alt (⌥)' : m} + drag: hex area</option>`).join('')}
          </select></span>
          ${Object.keys(DEFAULT_KEYS).map((a) => `
            <span>${KEY_LABELS[a]}</span>
            <span><button type="button" class="btn btn-sm btn-outline-secondary py-0" data-act="${a}"></button></span>`).join('')}
          <span class="ta-note">Click a key, then press the new combination. Esc cancels, Backspace unbinds.</span>
          <span></span>
          <span><button type="button" class="btn btn-sm btn-outline-secondary py-0" data-k="reset">Reset to defaults</button></span>
        </div>
        </div>
      `;
      document.body.appendChild(panel);
      // Keep clicks on the panel away from the game (the beta pans on drags).
      for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel']) {
        panel.addEventListener(t, (e) => e.stopPropagation());
      }
      // Compact view: a small pill until hovered (or focused); click pins it open.
      let openTimer = null, closeTimer = null;
      const setOpen = (open) => {
        panel.classList.toggle('ta-collapsed', !open);
        panel.classList.toggle('ta-pinned', !!settings.pinned);
      };
      const keepOpen = () => settings.pinned || recording ||
        (document.activeElement && panel.contains(document.activeElement) && document.activeElement.tagName === 'SELECT');
      panel.addEventListener('mouseenter', () => {
        clearTimeout(closeTimer);
        openTimer = setTimeout(() => setOpen(true), 120);
      });
      panel.addEventListener('mouseleave', () => {
        clearTimeout(openTimer);
        closeTimer = setTimeout(() => { if (!keepOpen()) setOpen(false); }, 400);
      });
      panel.addEventListener('focusin', () => { clearTimeout(closeTimer); setOpen(true); });
      panel.addEventListener('focusout', () => {
        setTimeout(() => { if (!panel.contains(document.activeElement) && !panel.matches(':hover') && !keepOpen()) setOpen(false); }, 0);
      });
      panel.querySelector('[data-k=head]').onclick = () => {
        settings.pinned = !settings.pinned;
        saveSettings();
        setOpen(settings.pinned || panel.matches(':hover'));
        flash(settings.pinned ? 'Kept open' : 'Folds when the mouse leaves');
      };
      panel.__taSetOpen = setOpen;
      setOpen(!!settings.pinned);
      panel.querySelector('[data-k=all]').onclick = () => selectAll();
      panel.querySelector('[data-k=screen]').onclick = () => selectAll(true);
      panel.querySelector('[data-k=clear]').onclick = clearSelection;
      panel.querySelector('[data-k=undo]').onclick = undoBulk;
      panel.querySelector('[data-k=fclear]').onclick = () => clearFormation();
      panel.querySelector('[data-k=chain]').onclick = () => setChain(!chainOn);
      for (const k of ['retreat', 'cover', 'tally']) {
        const box = panel.querySelector(`[data-k=${k}]`);
        box.checked = !!settings[k];
        box.onchange = () => { settings[k] = box.checked; saveSettings(); draw(); notifySettings(); };
      }
      panel.querySelector('[data-k=keys]').onclick = () => {
        panel.classList.toggle('ta-open');
        recording = null;
        renderKeys();
      };
      const mod = panel.querySelector('[data-k=mod]'), areaMod = panel.querySelector('[data-k=areamod]');
      mod.value = settings.selectMod;
      areaMod.value = settings.areaMod;
      // The two selections need different keys: picking the other one's key swaps them.
      mod.onchange = () => {
        if (mod.value === settings.areaMod) { settings.areaMod = settings.selectMod; areaMod.value = settings.areaMod; }
        settings.selectMod = mod.value; saveSettings(); renderKeys(); notifySettings();
      };
      areaMod.onchange = () => {
        if (areaMod.value === settings.selectMod) { settings.selectMod = settings.areaMod; mod.value = settings.selectMod; }
        settings.areaMod = areaMod.value; saveSettings(); renderKeys(); notifySettings();
      };
      for (const btn of panel.querySelectorAll('[data-act]')) {
        btn.onclick = () => {
          recording = recording === btn.dataset.act ? null : btn.dataset.act;
          renderKeys();
        };
      }
      panel.querySelector('[data-k=reset]').onclick = () => {
        settings.keys = { ...DEFAULT_KEYS };
        settings.selectMod = 'Shift';
        mod.value = 'Shift';
        settings.areaMod = 'Alt';
        areaMod.value = 'Alt';
        recording = null;
        saveSettings();
        renderKeys();
        flash('Hotkeys reset');
        notifySettings();
      };
      renderKeys();
      buildTally();
      updatePanel();
    }

    // ---- selection bubble: icon + count per selected unit type ---------------------
    let tally = null, tallyKey = '', tallyGroups = [], tallyRetry = 0;
    const iconCache = new Map(); // unit type id -> canvas with its image
    function buildTally() {
      tally = document.createElement('div');
      tally.id = 'ta-bulk-tally';
      tally.hidden = true;
      document.body.appendChild(tally);
      for (const t of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel']) tally.addEventListener(t, (e) => e.stopPropagation());
      const typeOf = (e) => { const b = e.target.closest && e.target.closest('.ta-t'); return b ? tallyGroups[+b.dataset.i] : null; };
      tally.addEventListener('click', (e) => {
        e.stopPropagation();
        const gr = typeOf(e);
        if (gr) { narrowType(gr.id, true); flash(`Only ${gr.title} (${gr.n})`); }
      });
      tally.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        const gr = typeOf(e);
        if (gr) { narrowType(gr.id, false); flash(`Deselected ${gr.n} × ${gr.title}`); }
      });
      // follows the pill as the panel opens and folds
      try { new ResizeObserver(placeTally).observe(panel); } catch (e) { /* ignore */ }
      window.addEventListener('resize', placeTally);
    }
    function placeTally() {
      if (!tally || tally.hidden) return;
      const r = panel.getBoundingClientRect();
      if (A.name === 'beta') {
        // panel at the top centre: the bubble right under it
        Object.assign(tally.style, { left: (r.left + r.width / 2) + 'px', top: (r.bottom + 6) + 'px', bottom: 'auto', transform: 'translateX(-50%)' });
      } else if (r.right + 6 + tally.offsetWidth <= window.innerWidth - 4) {
        // panel at the bottom left: the bubble to its right, bottoms aligned
        Object.assign(tally.style, { left: (r.right + 6) + 'px', top: 'auto', bottom: (window.innerHeight - r.bottom) + 'px', transform: 'none' });
      } else {
        // no room beside it (panel open): just above it
        Object.assign(tally.style, { left: r.left + 'px', top: 'auto', bottom: (window.innerHeight - r.top + 6) + 'px', transform: 'none' });
      }
    }
    function unitIcon(unit) {
      const id = A.stats(unit).id;
      if (iconCache.has(id)) return iconCache.get(id);
      let img = null;
      try { img = A.unitImage(unit); } catch (e) { /* not loaded */ }
      const w = img && (img.naturalWidth || img.width);
      if (!w || img.complete === false) return null;
      const cv = document.createElement('canvas');
      cv.width = 44; cv.height = 46;
      try { cv.getContext('2d').drawImage(img, 0, 0, 44, 46); } catch (e) { return null; }
      iconCache.set(id, cv);
      return cv;
    }
    function selectedTypes() {
      const m = new Map();
      for (const k of sel) {
        const c = coordAt(k);
        if (!c || !A.has(c)) continue;
        const s = S(c);
        if (!m.has(s.id)) m.set(s.id, { id: s.id, title: s.title, unit: unitOf(c), n: 0 });
        m.get(s.id).n++;
      }
      return [...m.values()].sort((a, b) => b.n - a.n || String(a.title).localeCompare(String(b.title)));
    }
    function updateTally() {
      if (!tally) return;
      const show = !!settings.tally && sel.size > 0 && myTurn();
      const k = show + '|' + selVersion + '|' + sel.size;
      // images still loading: try again now and then
      if (k === tallyKey && !(tallyRetry && performance.now() > tallyRetry)) return;
      tallyKey = k;
      tallyRetry = 0;
      tally.hidden = !show;
      if (!show) { tallyGroups = []; return; }
      tallyGroups = selectedTypes();
      tally.textContent = '';
      tallyGroups.forEach((gr, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ta-t'; b.dataset.i = String(i);
        b.title = `${gr.title}: ${gr.n} selected (click: only these, right-click: deselect them)`;
        const ic = unitIcon(gr.unit);
        if (ic) b.appendChild(ic);
        else {
          const f = document.createElement('span');
          f.className = 'ta-ti'; f.textContent = String(gr.title || '?').charAt(0);
          b.appendChild(f);
          tallyRetry = performance.now() + 500;
        }
        const n = document.createElement('span');
        n.textContent = String(gr.n);
        b.appendChild(n);
        tally.appendChild(b);
      });
      tally.style.borderColor = theme.sel;
      placeTally();
    }

    function renderKeys() {
      if (!panel) return;
      for (const btn of panel.querySelectorAll('[data-act]')) {
        const a = btn.dataset.act;
        btn.textContent = recording === a ? 'Press keys…' : keyName(a);
        btn.classList.toggle('ta-rec', recording === a);
      }
      const m = settings.selectMod, k = settings.keys;
      panel.querySelector('[data-k=hint]').textContent = [
        `${m}+click / ${m}+drag select`,
        `${settings.areaMod}+drag: hex area`,
        k.selectAll && `${k.selectAll} all`,
        k.screenAll && `${k.screenAll} all on screen`,
        k.selectType && `${k.selectType} over a unit: its type`,
        k.screenType && `${k.screenType}: its type on screen`,
        'click to lock the target, move for facing, click again to go',
        `right-click${k.clear ? ' / ' + k.clear : ''} unlocks`,
        k.undo && `${k.undo} undo`,
        k.formation && `hold ${k.formation} + drag: paint a formation, click moves into it`,
        k.chain && `${k.chain}: chain mode, the units follow the leader (hold ${k.chain} + click: once)`,
        k.clear && `${k.clear} clear`,
      ].filter(Boolean).join(' · ');
    }

    // Called for every keydown while a hotkey is being recorded.
    function recordKey(e) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (e.key === 'Escape' && recording !== 'clear') { recording = null; renderKeys(); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          settings.keys[recording] = '';
          recording = null; saveSettings(); renderKeys(); notifySettings(); return;
        }
      }
      const combo = comboOf(e);
      if (!combo) return; // only a modifier so far, keep waiting
      for (const a of Object.keys(settings.keys)) {
        if (a !== recording && settings.keys[a] === combo) {
          settings.keys[a] = '';
          flash(`${combo} removed from "${KEY_LABELS[a]}"`);
        }
      }
      settings.keys[recording] = combo;
      recording = null;
      saveSettings();
      renderKeys();
      notifySettings();
      if (panel && !settings.pinned && !panel.matches(':hover')) panel.__taSetOpen(false);
    }

    let panelState = '';
    function updatePanel() {
      if (!panel) return;
      updateTally();
      const turn = myTurn(), n = topBulkSize();
      let ftext = '', fshort = false;
      if (formation.size) {
        if (sel.size && turn) {
          const fp = formationPreview();
          ftext = `⬡ ${fp.assigned.length}/${formation.size}`;
          fshort = fp.assigned.length < formation.size;
        } else ftext = `⬡ ${formation.size}`;
      }
      const state = sel.size + '|' + turn + '|' + n + '|' + ftext + '|' + chainOn;
      if (state === panelState) return; // draw() runs every frame while animating
      panelState = state;
      panel.querySelector('[data-k=count]').textContent = `${sel.size} selected`;
      panel.querySelector('[data-k=badge]').textContent = sel.size ? String(sel.size) : '';
      panel.querySelector('[data-k=all]').disabled = !turn;
      panel.querySelector('[data-k=screen]').disabled = !turn;
      const undo = panel.querySelector('[data-k=undo]');
      undo.disabled = !turn || n === 0;
      undo.textContent = n ? `Undo bulk (${n})` : 'Undo bulk';
      const f = panel.querySelector('[data-k=form]');
      f.textContent = ftext;
      f.classList.toggle('ta-short', fshort);
      f.title = sel.size && turn ? 'formation: tiles that will be filled / painted' : 'formation: painted tiles';
      panel.querySelector('[data-k=fclear]').style.display = formation.size ? '' : 'none';
      panel.querySelector('[data-k=chainpill]').hidden = !chainOn;
      const cb = panel.querySelector('[data-k=chain]');
      cb.classList.toggle('ta-on', chainOn);
      cb.setAttribute('aria-pressed', String(chainOn));
    }

    function flash(msg) {
      if (!panel) return;
      const el = panel.querySelector('[data-k=msg]');
      el.textContent = msg;
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => { el.textContent = ''; }, 3000);
    }

    // ---- input -------------------------------------------------------------------
    // Listeners sit in the capture phase on document/window, so they run before
    // the game's own handlers and can stop them when the script owns the mouse.
    // Keys typed into a text field are not hotkeys. A focused checkbox (e.g. just
    // clicked in the panel) is no text field: hotkeys keep working (v0.19).
    function isTyping(e) {
      const t = e.target;
      if (!t) return false;
      if (t.tagName === 'INPUT') return !/^(checkbox|radio|button|submit|reset|range|color)$/i.test(t.type || '');
      return t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || !!t.isContentEditable;
    }

    function swallowNextClick() {
      swallowClick = true;
      swallowUntil = performance.now() + 400;
      setTimeout(() => { swallowClick = false; }, 0);
    }
    // While units are selected (or right after the script handled a click), tile
    // clicks belong to the script, not to the game.
    A.gameClickGate = () => (sel.size > 0 && myTurn()) || drag !== null || performance.now() < swallowUntil;

    // A click on the board with units selected: lock the target, or move.
    function boardClick(p) {
      if (formation.size) { formationMove(); return; }
      if (chainOn) { chainMove(tileAt(p)); setHoverAim(hoverPoint()); return; }
      if (aim && aim.locked) {
        const a = aim;
        a.x1 = p.x; a.y1 = p.y;
        aim = null;
        draw();
        bulkMove(a.goal, aimFacing(a));
        setHoverAim(hoverPoint());
        return;
      }
      const goal = tileAt(p);
      if (!goal) return;
      lockAim(goal, p);
      flash('Target locked: click to move, right-click to unlock');
    }

    function installInput() {
      document.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target !== A.board()) return;
        const p = A.point(e);
        if (!p) return;
        if (paintCode && sel.size && !modHeld(e) && !areaHeld(e)) {
          // formation key held: paint / erase tiles (the game and panning stay out)
          e.preventDefault();
          e.stopPropagation();
          drag = { kind: 'paint', mode: null, moved: true };
          paintAt(drag, p);
          return;
        }
        if (modHeld(e)) {
          // box select: keep the game (and Phaser's panning) out of it
          e.preventDefault();
          e.stopPropagation();
          drag = { kind: 'box', x0: p.x, y0: p.y, x1: p.x, y1: p.y, moved: false };
          return;
        }
        if (areaHeld(e)) {
          // hex area select, centred on the tile under the mouse
          e.preventDefault();
          e.stopPropagation();
          const q = A.xyAt(p);
          drag = { kind: 'area', cx: q.x, cy: q.y, r: 0, x0: p.x, y0: p.y, x1: p.x, y1: p.y, moved: true };
          draw();
          return;
        }
        if (!sel.size || !myTurn()) return;
        if (formation.size && !A.dragPans) {
          // classic: a click moves into the formation (on release)
          e.preventDefault();
          fpress = true;
          return;
        }
        if (chainOn && !A.dragPans) {
          // classic, chain mode: a click moves the chain (on release)
          e.preventDefault();
          cpress = true;
          return;
        }
        if (A.dragPans) {
          // beta: a press may still become a pan; decide on release
          press = { cx: e.clientX, cy: e.clientY, panned: false };
          return;
        }
        // classic: lock on press, so a drag sets the facing (shortcut)
        e.preventDefault();
        if (aim && aim.locked) { aim.pressed = true; aim.second = true; return; }
        const goal = tileAt(p);
        if (!goal) return;
        lockAim(goal, p);
        aim.pressed = true;
      }, true);

      window.addEventListener('mousemove', (e) => {
        lastMouse = e;
        if (press && Math.hypot(e.clientX - press.cx, e.clientY - press.cy) > 5) press.panned = true;
        const p = A.point(e);
        if (!p) return;
        if (drag && drag.kind === 'paint') {
          e.stopPropagation();
          paintAt(drag, p);
          return;
        }
        if (drag && drag.kind === 'area') {
          e.stopPropagation();
          const q = A.xyAt(p), r = dist(cube(drag.cx, drag.cy), cube(q.x, q.y));
          if (r !== drag.r) { drag.r = r; draw(); }
          return;
        }
        if (drag) {
          e.stopPropagation();
          drag.x1 = p.x; drag.y1 = p.y;
          if (!drag.moved && Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) > 12 * A.tileW() / 64) drag.moved = true;
          if (drag.moved) draw();
          return;
        }
        if (aim && aim.locked) {
          aim.x1 = p.x; aim.y1 = p.y;
          if (aim.pressed && Math.hypot(aim.x1 - aim.x0, aim.y1 - aim.y0) > 12 * A.tileW() / 64) aim.dragged = true;
          draw();
          refreshPreview();
        } else {
          setHoverAim(e.target === A.board() ? p : null);
        }
      }, true);

      window.addEventListener('mouseup', (e) => {
        if (drag && drag.kind === 'paint') {
          drag = null;
          swallowNextClick();
          draw();
          return;
        }
        if (fpress) {
          fpress = false;
          swallowNextClick();
          if (e.target === A.board()) formationMove();
          return;
        }
        if (cpress) {
          cpress = false;
          swallowNextClick();
          if (e.target === A.board()) { chainMove(tileAt(A.point(e))); setHoverAim(hoverPoint()); }
          return;
        }
        if (drag) {
          const d = drag;
          drag = null;
          if (myTurn()) {
            if (d.kind === 'area') { areaSelect(d); lastArea = performance.now(); }
            else if (d.moved) boxSelect(d); else toggleAt({ x: d.x0, y: d.y0 });
          } else {
            flash('Not your turn');
          }
          swallowNextClick();
          if (!aim) setHoverAim(hoverPoint());
          draw();
          return;
        }
        if (press) {
          // beta: a press without panning is a click
          const pr = press;
          press = null;
          if (pr.panned) return;
          const p = A.point(e);
          swallowNextClick();
          if (p) boardClick(p);
          return;
        }
        if (aim && aim.pressed) {
          // classic
          aim.pressed = false;
          swallowNextClick();
          if (aim.second || aim.dragged) {
            const a = aim;
            aim = null;
            draw();
            bulkMove(a.goal, aimFacing(a));
            setHoverAim(hoverPoint());
          } else {
            flash('Target locked: click to move, right-click to unlock');
            draw();
          }
        }
      }, true);

      document.addEventListener('click', (e) => {
        if (swallowClick) {
          swallowClick = false;
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        // With a selection active, clicks on the board belong to us (handled on mouseup).
        if (e.target === A.board() && sel.size) {
          e.stopPropagation();
          e.preventDefault();
        }
      }, true);

      // Formation key released (or the window lost focus): stop painting.
      document.addEventListener('keyup', (e) => {
        if (paintCode && (e.code || e.key) === paintCode) paintCode = null;
      }, true);
      // Chain key released: a chain move made while it was held was a one-off
      // (mode off again); pressed and released without a move: it stays on.
      const chainUp = () => {
        if (!chainHeld) return;
        chainHeld = null;
        if (chainUsed) { chainUsed = false; setChain(false, true); }
        else if (chainOn) flash(`Chain mode on (${settings.keys.chain || 'the key'} again: off)`);
      };
      document.addEventListener('keyup', (e) => { if (chainHeld && (e.code || e.key) === chainHeld) chainUp(); }, true);
      window.addEventListener('blur', chainUp);
      window.addEventListener('blur', () => { paintCode = null; });
      document.addEventListener('visibilitychange', () => { paintCode = null; });

      // Releasing the area key right after an area drag must not count as a
      // lone key press (a lone Alt opens the menu bar in some browsers).
      document.addEventListener('keyup', (e) => {
        if (e.key === MOD_KEY[settings.areaMod] && performance.now() - lastArea < 3000) e.preventDefault();
      }, true);

      // Right-click on the board while the target is locked: unlock it again.
      document.addEventListener('contextmenu', (e) => {
        if (formation.size && e.target === A.board() && !(aim && aim.locked)) {
          e.preventDefault();
          e.stopPropagation();
          clearFormation();
          return;
        }
        if (!aim || !aim.locked || e.target !== A.board()) return;
        e.preventDefault();
        e.stopPropagation();
        unlockAim();
      }, true);

      document.addEventListener('keydown', (e) => {
        if (recording) return recordKey(e);
        if (isTyping(e)) return;
        const combo = comboOf(e);
        if (!combo) return;
        const k = settings.keys;
        if (keyIs(e, k.formation)) {
          // held: mousedown paints while paintCode is set; only with units selected
          if (!sel.size || !myTurn()) {
            if (!e.repeat) flash(myTurn() ? 'Select units first, then hold ' + settings.keys.formation + ' to paint' : 'Not your turn');
            return;
          }
          e.preventDefault();
          if (!paintCode) { paintCode = e.code || e.key; flash('Drag over tiles to paint the formation'); }
          return;
        }
        if (keyIs(e, k.chain)) {
          // on with units selected (the key stays free for the game otherwise); off any time
          if (e.repeat) { if (chainOn) e.preventDefault(); return; }
          if (chainOn) { e.preventDefault(); setChain(false); return; }
          if (!sel.size || !myTurn()) { flash(myTurn() ? 'Select units first, then press ' + k.chain + ' for chain mode' : 'Not your turn'); return; }
          e.preventDefault();
          chainHeld = e.code || e.key;
          chainUsed = false;
          setChain(true);
          return;
        }
        if (keyIs(e, k.clear) || (aim && aim.locked && e.key === 'Escape')) {
          if (aim && aim.locked) { e.preventDefault(); unlockAim(); }
          else if (formation.size) { e.preventDefault(); clearFormation(); }
          else if (sel.size) { e.preventDefault(); clearSelection(); }
          else if (chainOn) { e.preventDefault(); setChain(false); }
        } else if (keyIs(e, k.selectAll)) {
          e.preventDefault();
          selectAll();
        } else if (keyIs(e, k.screenAll)) {
          e.preventDefault();
          selectAll(true);
        } else if (keyIs(e, k.screenType)) {
          e.preventDefault();
          selectType(true);
        } else if (keyIs(e, k.selectType)) {
          e.preventDefault();
          selectType();
        } else if (keyIs(e, k.undo)) {
          e.preventDefault();
          undoBulk();
        }
      }, true);
    }

    // ---- settings window (settings.user.js), if installed ----------------------
    // The window names keys by KeyboardEvent.code ('Shift+KeyA', Cmd counted as
    // Ctrl); this script stores its own names ('Shift+A', 'F', 'Escape',
    // 'Dead:Backquote'). get / set translate between the two, so the saved
    // settings stay as they are (same key, no migration) and the window can
    // compare keys with the other scripts'.
    const CODE_OF_CHAR = { '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', ';': 'Semicolon', "'": 'Quote',
      ',': 'Comma', '.': 'Period', '/': 'Slash', '\\': 'Backslash', '`': 'Backquote' };
    function keyToCode(b) {
      if (!b) return '';
      const parts = String(b).split('+');
      let k = parts.pop();
      const mods = new Set(parts.map((p) => (p === 'Meta' ? 'Ctrl' : p)));
      if (/^[A-Z]$/.test(k)) k = 'Key' + k;
      else if (/^[0-9]$/.test(k)) k = 'Digit' + k;
      else if (k.startsWith('Dead:')) k = k.slice(5);
      else if (CODE_OF_CHAR[k]) k = CODE_OF_CHAR[k];
      return ['Ctrl', 'Alt', 'Shift'].filter((m) => mods.has(m)).concat([k]).join('+');
    }
    // Letters and digits get this script's own names; any other key keeps its
    // code ('Minus', 'Numpad1'), which keyIs matches by position.
    function codeToKey(v) {
      if (!v) return '';
      const parts = String(v).split('+');
      let k = parts.pop(), m;
      if ((m = /^Key([A-Z])$/.exec(k))) k = m[1];
      else if ((m = /^Digit([0-9])$/.exec(k))) k = m[1];
      return parts.concat([k]).join('+');
    }
    // After a change from the window: what the panel shows and does after its own.
    function settingsApplied() {
      if (panel) {
        for (const k of ['retreat', 'cover', 'tally']) { const b = panel.querySelector(`[data-k=${k}]`); if (b) b.checked = !!settings[k]; }
        const mod = panel.querySelector('[data-k=mod]'), areaMod = panel.querySelector('[data-k=areamod]');
        if (mod) mod.value = settings.selectMod;
        if (areaMod) areaMod.value = settings.areaMod;
      }
      recording = null;
      renderKeys();
      draw();
    }
    const MOD_CHOICES = [{ value: 'Shift', label: 'Shift' }, { value: 'Alt', label: 'Alt (⌥)' },
      { value: 'Ctrl', label: 'Ctrl' }, { value: 'Meta', label: 'Meta (⌘ / Win)' }];
    const settingsDef = {
      id: 'bulk-move', name: 'Bulk Move', version: VERSION, category: 'Playing',
      description: 'Select many units and gather them on a tile, in a line, in a formation you paint, or as a chain that follows its leader.',
      options: [
        { type: 'heading', label: 'Moving' },
        { key: 'retreat', type: 'bool', label: 'Use retreat', help: HELP.retreat },
        { key: 'cover', type: 'bool', label: 'Prefer cover', help: HELP.cover },
        { type: 'heading', label: 'Selecting' },
        { key: 'selectMod', type: 'choice', label: 'Select with (click / drag)', help: HELP.selectMod + ' ' + HELP.swap, choices: MOD_CHOICES },
        { key: 'areaMod', type: 'choice', label: 'Area select with (drag: hex area)', help: HELP.areaMod + ' ' + HELP.swap, choices: MOD_CHOICES },
        { key: 'tally', type: 'bool', label: 'Selection bubble', help: HELP.tally },
        { type: 'heading', label: 'Hotkeys' },
        ...Object.keys(DEFAULT_KEYS).map((a) => ({ key: 'keys.' + a, type: 'hotkey', combo: true, label: KEY_LABELS[a], ...(a === 'chain' ? { help: HELP.chain } : {}) })),
      ],
      // A copy with the keys in the window's names (see above); the values are
      // the live ones.
      get() {
        const keys = {};
        for (const a of Object.keys(settings.keys)) keys[a] = keyToCode(settings.keys[a]);
        return { ...settings, keys };
      },
      set(k, value) {
        if (k.startsWith('keys.')) {
          const a = k.slice(5);
          if (!(a in DEFAULT_KEYS)) return;
          const b = codeToKey(value);
          // one key, one action (as when recording in the panel)
          if (b) for (const o of Object.keys(settings.keys)) if (o !== a && keyToCode(settings.keys[o]) === keyToCode(b)) settings.keys[o] = '';
          settings.keys[a] = b;
        } else if (k === 'selectMod' || k === 'areaMod') {
          if (MODS.indexOf(value) === -1) return;
          // the two selections need different keys: picking the other one's swaps them
          const other = k === 'selectMod' ? 'areaMod' : 'selectMod';
          if (settings[other] === value) settings[other] = settings[k];
          settings[k] = value;
        } else if (k === 'retreat' || k === 'cover' || k === 'tally') settings[k] = !!value;
        else return;
        saveSettings();
        settingsApplied();
      },
      // the defaults, in the window's key names (it marks changed options with them)
      defaults() {
        const keys = {};
        for (const a of Object.keys(DEFAULT_KEYS)) keys[a] = keyToCode(DEFAULT_KEYS[a]);
        return { ...DEFAULTS, keys };
      },
      reset() {
        Object.assign(settings, DEFAULTS, { keys: { ...DEFAULT_KEYS } });
        saveSettings();
        settingsApplied();
      },
    };
    const joinSettings = () => sendEvent('ta-settings:register', settingsDef);

    // ---- setup -------------------------------------------------------------------
    // Console helper: tiles the unit at (x, y) can move to right now, as the
    // planner sees them (should match the game's own move range).
    const reachable = (x, y) => {
      const c = at(x, y);
      if (!c || !A.has(c)) return [];
      return [...reachFrom(c, A.ud(c), S(c).movement, null).keys()].map((t) => [A.X(t), A.Y(t)]);
    };
    // Console: TA.formation.set([[x, y], ...]) paints, .plan() shows the assignment.
    const formationApi = {
      tiles: () => [...formation].map((k) => k.split(',').map(Number)),
      set(list) { formation.clear(); for (const [x, y] of list || []) if (at(x, y)) formation.add(x + ',' + y); formVersion++; draw(); },
      clear: () => clearFormation(true),
      plan() {
        fpTimer.force = true;
        let r;
        try { r = formationPreview(); } finally { fpTimer.force = false; }
        return { assigned: r.assigned.map((a) => ({ from: [A.X(a.u.c), A.Y(a.u.c)], to: [A.X(a.t), A.Y(a.t)], kind: a.o.kind })),
          empty: r.empty.map((t) => [A.X(t), A.Y(t)]), blocked: r.blocked.map((t) => [A.X(t), A.Y(t)]) };
      },
      move: () => formationMove(),
    };
    window.TA = Object.assign(window.TA || {}, { game: g, frontend: A.name, movementTable, previewPlan, reachable, formation: formationApi,
      chain: {
        on: () => chainOn, set: (v) => setChain(!!v, true),
        plan(x, y) {
          const r = chainPreview(at(x, y));
          const xy = (c) => [A.X(c), A.Y(c)];
          return { trail: r.trail.map(xy), head: r.head ? xy(r.head) : null, moves: r.pairs.map((m) => ({ from: xy(m.from), to: xy(m.to) })) };
        },
        move: (x, y) => chainMove(at(x, y)),
      },
      bulkMove: { version: VERSION, settings, tally: () => selectedTypes().map((t) => ({ title: t.title, n: t.n })),
        onScreen: (x, y) => { const c = at(x, y); return !!c && onScreen(c); } } });

    A.install({
      onRedraw: draw,
      // Safety net: during a bulk move only plain, callback-less 'move' and
      // 'retreat' actions may be queued. Anything else (attack, heal, capture,
      // fix, or any save with a callback, which sends to the server) is refused.
      beforeSave(action, cb) {
        if (inBulk && ((action !== 'move' && action !== 'retreat') || cb !== undefined)) {
          console.error(TAG, 'blocked unexpected save during bulk move:', action);
          return false;
        }
        return true;
      },
    });
    installInput();
    const start = () => { buildPanel(); draw(); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    // Join the Settings window (if installed): now, and whenever it says hello.
    joinSettings();
    document.addEventListener('ta-settings:hello', joinSettings);
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ===========================================================================
  // Start: hook both frontends; whichever game the page creates picks its adapter.
  // ===========================================================================
  let started = false;
  const onReady = (A) => {
    if (started) return;
    started = true;
    try { core(A); } catch (e) { console.error(TAG, e); }
  };
  classicAdapter(onReady);
  betaAdapter(onReady);
}

// Inject into the page context so this works in Tampermonkey, Violentmonkey
// and Greasemonkey 4 alike (GM4 always sandboxes userscripts).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taBulkMovePage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  // Very early start (before <html> exists): wait for it. It is created before
  // any page script runs, so the hooks are still in place in time.
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();