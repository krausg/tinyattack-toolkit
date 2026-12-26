// ==UserScript==
// @name         Tiny Attack - Nuke Concede
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/nuke-concede/nuke-concede.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/nuke-concede/nuke-concede.user.js
// @description  Puts the Concede button under a lid in your player colour (pixel style, with a ☢): click once to open the lid, then press the red button. The game's own "Are you sure?" confirm follows as usual; on OK your army goes out with a bang (a random one of the endings that fit the map: pixel nukes, tiles flying off, the map flipped like a table, white flags, a tsunami, an earthquake, a volcano, a maelstrom, a UFO or a claw machine), then the game's quit page opens. Purely visual: nothing is sent by the script. Needs "Tiny Attack - Library" (library.user.js).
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
 * The game draws Concede as a link: <a class="btn btn-danger btn-sm"
 * href="/game/quit.html?gameId=…"> with an onclick confirm(). The classic
 * engine rebuilds the player panel after actions and fetches, so a new link
 * appears every time. The script keeps ONE nuke button (so an open lid isn't
 * reset by a rebuild), hides whatever Concede link is current and sits right
 * where it is. Firing = link.click(): the game's own confirm (incl. the ranked
 * points warning) and navigation run exactly as before.
 *
 *   closed  → click  → lid flips up (4 frames) and hangs above the button
 *   open    → click  → button goes down, small pixel burst, then the game's confirm
 *   confirm OK        → (show on) a pixel nuke on each of my units (blast = its tile
 *                       + the 6 next to it, the reach of the game's Missile (Nuclear)),
 *                       the tiles break into flying blocks, craters stay; then the quit
 *                       page (same URL as the link). The "skip ×" button or Esc skips.
 *                       While it plays the map still takes the mouse (drag, wheel, zoom):
 *                       the show moves and scales with it and stays on the visible board.
 *   open    → Esc / click elsewhere / 4 s → lid closes
 *   hover   → the lid lifts a little
 *
 * Lid colour: your player colour from the game's palette (your name's colour in
 * the player panel = palette "darker" shade). Falls back to grey.
 *
 * Needs the library (shared/library/library.user.js, installed as one more script):
 * it loads and saves the settings, joins the Settings window (settings.user.js) if
 * that is installed, and offers a small settings window of its own otherwise.
 * Turned off in the Settings window, the script shows no button at all.
 * Theme and colour-blind mode from the Settings window: the bar after a show, the
 * note, the skip button and the TEST tag in light or dark; Monochrome: those in
 * greys, the button and the show in greys too.
 *
 * Settings (DEFAULTS at the top of the page function; saved in localStorage
 * 'ta-nuke-concede' once one is changed): scale (2 = screen px per art pixel), autoClose (ms),
 * show (false = straight to the quit page after OK), testMode (true = never
 * really concede: the show plays, then the page is cleaned up and you stay in
 * the game; a yellow TEST tag sits on the button).
 * style: 'random' (each concede: one of the endings below that fits this map
 * and army, all equally likely) or one of them by name (if it doesn't fit, the
 * nuke plays instead):
 *   'nuke'      pixel fireballs, mushroom clouds, the tiles burst into flying blocks, craters stay
 *   'fly'       each blast tile pops out whole and flies off at you, some smack against the screen
 *   'flip'      hands in your colour flip the map over like a table, everything rains off
 *   'flag'      your units wave white flags (the game's capture-flag shape), nobody leaves
 *   'tsunami'   only with sea along the map's left or right edge: waves wash your units away,
 *               the others brace, the water stays as a flood
 *   'quake'     only with a mountain on screen: faults run to your units, the tiles sink, lava
 *   'volcano'   only with a mountain on screen: the one nearest your army erupts, lava bombs
 *   'maelstrom' only when ALL your units are water units: one hexagonal maelstrom per group
 *               of ships (sized to the group), the ships circle down into it
 *   'ufo'       a little green alien beams your units up
 *   'claw'      an arcade claw grabs them; heavy units (tanks, artillery) slip
 * The endings draw the game's own tile and unit images over the board, in the
 * board's coordinates; only what's on screen takes part (your units mostly off
 * screen: the view moves to them first). After any of them: "Not enough?
 * [☢ Nuke everything] [Done]". testMode adds a "Test:" picker there to play any
 * ending that fits right away (the ones that don't are greyed out, with why).
 * Console: TA.nukeConcede.endings() (which fit now), TA.nukeConcede.showNow('volcano'),
 * TA.nukeConcede.set('style', 'ufo').
 */

function taNukeConcedePage() {
  'use strict';

  const TAG = '[TA-nuke]';
  const w = window;

  // Settings. The defaults are what the script does out of the box; nothing is stored until a
  // value is changed. The library loads and saves them (key 'ta-nuke-concede', see the end).
  const STYLES = ['nuke', 'fly', 'flip', 'flag', 'tsunami', 'quake', 'volcano', 'maelstrom', 'ufo', 'claw'];
  const DEFAULTS = {
    style: 'random',     // 'random' (one of the endings that fit), or one of STYLES
    show: true,          // after OK: an ending before the quit page opens
    testMode: false,     // true: never really concede (show only, page cleaned up after; adds a Test picker)
    scale: 2,            // button size: screen px per art pixel
    autoClose: 4000,     // ms: the lid closes by itself after this
  };
  let settings = Object.assign({}, DEFAULTS);   // the library's live object once it is there
  // values from storage or the window that don't fit: back in range / to the default
  function tidy() {
    const num = (k, lo, hi, step) => { const v = +settings[k]; settings[k] = isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v / step) * step)) : DEFAULTS[k]; };
    if (settings.style !== 'random' && !STYLES.includes(settings.style)) settings.style = DEFAULTS.style;
    for (const k of ['show', 'testMode']) if (typeof settings[k] !== 'boolean') settings[k] = DEFAULTS[k];
    num('scale', 1, 4, 1); num('autoClose', 1000, 15000, 500);
  }
  const reduceMotion = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ===========================================================================
  // Drawing ("art pixels": shapes snap to whole art pixels, text and ☢ smooth)
  // ===========================================================================
  const OL = '#222', R = '#d81b22', RL = '#ff6a5c', RD = '#7a0408', RHOT = '#ff3b30', TREF_Y = '#ffd400';

  function mix(hex, t) {
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
    const to = t > 0 ? 255 : 0, a = Math.abs(t);
    return '#' + c.map(v => Math.round(v + (to - v) * a).toString(16).padStart(2, '0')).join('');
  }

  function painter(ctx) {
    return {
      r(x, y, wd, h, c) { if (wd <= 0 || h <= 0) return; ctx.fillStyle = c; ctx.fillRect(x, y, wd, h); },
      prect(x, y, wd, h, c) { this.r(x + 1, y, wd - 2, h, c); this.r(x, y + 1, wd, h - 2, c); },
      disc(cx, cy, rx, ry, c) {
        ctx.fillStyle = c;
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
          for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
            const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry;
            if (dx * dx + dy * dy <= 1) ctx.fillRect(x, y, 1, 1);
          }
      },
      trefoil(cx, cy, r, sx = 1, sy = 1) {
        ctx.save(); ctx.translate(cx, cy); ctx.scale(sx, sy);
        ctx.fillStyle = OL; ctx.beginPath(); ctx.arc(0, 0, r + .6, 0, 7); ctx.fill();
        ctx.fillStyle = TREF_Y; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
        ctx.fillStyle = OL;
        const r2 = r * .86, r1 = r * .3, wd = Math.PI / 6;
        for (let i = 0; i < 3; i++) {
          const a = Math.PI / 2 + i * 2 * Math.PI / 3 + Math.PI;
          ctx.beginPath(); ctx.arc(0, 0, r2, a - wd, a + wd); ctx.arc(0, 0, r1, a + wd, a - wd, true); ctx.closePath(); ctx.fill();
        }
        ctx.beginPath(); ctx.arc(0, 0, r * .19, 0, 7); ctx.fill();
        ctx.restore();
      },
      text(t, x, y, size, c, shadow) {
        ctx.font = `700 ${size}px "Istok Web", "Open Sans", system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (shadow) { ctx.fillStyle = shadow; ctx.fillText(t, x, y + .6); }
        ctx.fillStyle = c; ctx.fillText(t, x, y);
      },
      burst(cx, cy, f, sq = 1) {
        const col = ['#ffffff', '#ffe14a', '#ff8c1a', '#9a9a9a'][f], rad = [2, 3.5, 5, 6.5][f];
        if (f === 0) this.disc(cx, cy, 3, 3 * sq, '#fff');
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * Math.PI * 2 + (f & 1) * .39;
          this.r(Math.round(cx + Math.cos(a) * rad) - 1, Math.round(cy + Math.sin(a) * rad * sq) - 1, 2, 2, col);
        }
      },
    };
  }

  // The button: today's red Concede in a small housing, lid hinged on top.
  // Canvas 40×28 art px; the housing (what takes space in the page) is the
  // bottom 40×16, the 12 rows above are room for the open lid.
  const NUKE = {
    W: 40, H: 28, foot: { x: 0, y: 12, w: 40, h: 16 }, N: 4,
    draw(p, s, pal) {
      p.prect(0, 12, 40, 16, OL); p.r(1, 13, 38, 14, '#6c6c6c'); p.r(1, 13, 38, 1, '#8a8a8a'); p.r(1, 26, 38, 1, '#4a4a4a');
      const d = s.pressed ? 1 : 0, hot = s.armed && s.blink;
      p.prect(3, 15, 34, 11, OL);
      p.r(4, 16 + d, 32, 8, hot ? RHOT : R); p.r(5, 16 + d, 30, 1, RL);
      if (!s.pressed) p.r(4, 24, 32, 1, RD);
      p.text('Concede', 20, 20.2 + d, 7.2, '#fff', RD);
      p.r(6, 12, 3, 1, '#bbb'); p.r(31, 12, 3, 1, '#bbb'); // hinge pins
      switch (s.k) {
        case 0: p.prect(0, 12, 40, 16, OL); p.r(1, 13, 38, 14, pal.n); p.r(1, 13, 38, 1, pal.l); p.r(1, 13, 1, 14, pal.l);
                p.r(1, 26, 38, 1, pal.d); p.trefoil(20, 20, 5); break;
        case 1: p.prect(0, 12, 40, 10, OL); p.r(1, 13, 38, 8, pal.m); p.r(1, 13, 38, 1, pal.n);
                p.trefoil(20, 17, 5, 1, .6); break;
        case 2: p.r(0, 10, 40, 3, OL); p.r(1, 11, 38, 1, pal.d); break;
        case 3: p.prect(0, 3, 40, 10, OL); p.r(1, 4, 38, 8, pal.dd); p.r(4, 6, 32, 4, pal.d); break;
        case 4: p.prect(0, 0, 40, 13, OL); p.r(1, 1, 38, 11, pal.dd); p.r(1, 1, 38, 1, pal.d); p.r(4, 3, 32, 7, pal.d); break;
      }
      if (s.fx >= 0) p.burst(20, 20, s.fx, .6);
    },
  };

  // ===========================================================================
  // Player colour (from the page's own TAGame config + the player panel)
  // ===========================================================================
  const GREY = { normal: '#999999', lighter: '#b8b8b8', darker: '#7b7b7b', darkest: '#4d4d4d' };
  let config = null;
  function readConfig() {
    if (config) return config;
    const out = { colors: null, playerId: null };
    for (const sc of document.scripts) {
      if (sc.src) continue;
      const t = sc.textContent;
      if (!out.playerId) { const m = t.match(/['"]playerId['"]\s*:\s*(\d+)/); if (m) out.playerId = m[1]; }
      if (!out.colors) {
        const i = t.search(/['"]colors['"]\s*:\s*\[/);
        if (i >= 0) {
          const start = t.indexOf('[', i);
          let depth = 0, j = start;
          for (; j < t.length; j++) { if (t[j] === '[') depth++; else if (t[j] === ']' && --depth === 0) break; }
          try { out.colors = JSON.parse(t.slice(start, j + 1)); } catch (e) { /* keep looking */ }
        }
      }
    }
    if (out.colors || out.playerId) config = out;
    return out;
  }
  const toHex = css => {
    const m = String(css).match(/\d+/g); if (!m || m.length < 3) return null;
    return '#' + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('');
  };
  function myPalette() {
    const cfg = readConfig();
    let mine = null;
    if (cfg.playerId) {
      for (const a of document.querySelectorAll(`a[href*="playerId=${cfg.playerId}"]`)) {
        const el = [a, ...a.querySelectorAll('*')].find(e => e.style && e.style.color);
        if (el) { mine = toHex(el.style.color); break; }
      }
    }
    let hex = null;
    if (mine && cfg.colors) {
      const hit = cfg.colors.find(c => c && c.hex && Object.values(c.hex).some(v => String(v).toLowerCase() === mine));
      if (hit) hex = hit.hex;
    }
    if (!hex && mine) hex = { normal: mix(mine, .2), lighter: mix(mine, .5), darker: mine, darkest: mix(mine, -.4) };
    hex = hex || GREY;
    return { n: hex.normal, l: hex.lighter, d: hex.darker, dd: hex.darkest, m: mix(hex.normal, -.15) };
  }

  // ===========================================================================
  // The widget (one instance, moved to wherever the current Concede link is)
  // ===========================================================================
  function makeNuke() {
    const host = document.createElement('span');
    host.className = 'ta-nuke';
    host.tabIndex = 0;
    host.title = 'Concede: open the lid, then press the button';
    host.setAttribute('role', 'button');
    host.setAttribute('aria-label', 'Concede (open the lid first)');
    const cv = document.createElement('canvas');
    host.appendChild(cv);
    const tag = document.createElement('span'); // shown in test mode
    tag.className = 'ta-nuke-test';
    tag.textContent = 'TEST';
    tag.title = 'Nuke Concede test mode: you will NOT concede';
    Object.assign(tag.style, { position: 'absolute', right: '-6px', bottom: '-6px', zIndex: '3', background: '#ffd400', color: '#212529',
      font: '800 9px/1 "Open Sans", system-ui, sans-serif', padding: '2px 3px', borderRadius: '3px', border: '1px solid #212529', pointerEvents: 'none' });
    host.appendChild(tag);
    const ctx = cv.getContext('2d'), P = painter(ctx), V = NUKE;
    const s = { k: 0, pressed: false, fx: -1, blink: false };
    let pal = myPalette(), link = null;
    let target = 0, peek = false, busy = false, stepT, autoT;

    function size() {
      const dpr = w.devicePixelRatio || 1, f = V.foot, SCALE = settings.scale;
      tag.style.display = settings.testMode ? '' : 'none';
      host.style.width = f.w * SCALE + 'px'; host.style.height = f.h * SCALE + 'px';
      cv.width = Math.round(V.W * SCALE * dpr); cv.height = Math.round(V.H * SCALE * dpr);
      cv.style.width = V.W * SCALE + 'px'; cv.style.height = V.H * SCALE + 'px';
      cv.style.left = -f.x * SCALE + 'px'; cv.style.top = -f.y * SCALE + 'px';
      ctx.setTransform(SCALE * dpr, 0, 0, SCALE * dpr, 0, 0);
      render();
    }
    function render() {
      ctx.clearRect(0, 0, V.W, V.H);
      const k = peek && s.k === 0 && target === 0 && !busy ? 1 : s.k;
      V.draw(P, { ...s, k, armed: s.k === V.N }, pal);
    }
    function tick() {
      clearTimeout(stepT);
      if (reduceMotion) s.k = target;
      if (s.k === target) return render();
      s.k += Math.sign(target - s.k); render();
      stepT = setTimeout(tick, s.k === V.N ? 90 : 60);
    }
    function open() { target = V.N; tick(); clearTimeout(autoT); autoT = setTimeout(close, settings.autoClose); }
    function close() { if (busy) return; target = 0; clearTimeout(autoT); tick(); }
    function fire() {
      busy = true; clearTimeout(autoT);
      s.pressed = true; render();
      const done = () => {
        s.fx = -1; s.pressed = false; cv.style.transform = ''; busy = false;
        close();
        // the game's own link: its confirm() and the quit page, unchanged
        if (link && link.isConnected) concede(link);
        else console.warn(TAG, 'Concede link is gone, nothing done');
      };
      if (reduceMotion) return setTimeout(done, 120);
      setTimeout(() => {
        s.pressed = false;
        const shake = [-1, 1, -1, 0];
        let f = 0;
        (function frame() {
          if (f < 4) {
            s.fx = f; render();
            cv.style.transform = `translateX(${shake[f] * settings.scale}px)`;
            f++; setTimeout(frame, 70);
          } else done();
        })();
      }, 120);
    }
    function press() { if (busy) return; if (s.k === V.N) fire(); else if (target === 0) open(); }

    host.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); press(); });
    host.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } });
    host.addEventListener('mouseenter', () => { peek = true; render(); });
    host.addEventListener('mouseleave', () => { peek = false; render(); });
    document.addEventListener('click', e => { if (!host.contains(e.target)) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    setInterval(() => { if (s.k === V.N && !busy) { s.blink = !s.blink; render(); } }, 280);
    if (document.fonts) document.fonts.ready.then(render);
    size();

    return {
      host,
      attach(a) { if (a === link) return; link = a; pal = myPalette(); render(); },
      detach() { link = null; target = 0; s.k = 0; clearTimeout(autoT); render(); host.remove(); },
      refresh: size, // after a settings change: button size, TEST tag
    };
  }

  // ===========================================================================
  // GAME: find the game instance (the same hooks as the other Tiny Attack
  // scripts, chained onto theirs, any install order). Read only: which tiles
  // hold my units and where tiles are on screen.
  // ===========================================================================
  const fnx = (o, n) => !!o && typeof o[n] === 'function';
  let A = null;
  const ours = new WeakSet();
  function foundGame(frontend, g) {
    if (A || !g) return;
    try { A = frontend === 'classic' ? classicAdapter(g) : betaAdapter(g); } catch (e) { console.error(TAG, e); }
  }
  function classicAdapter(g) {
    const TW = 64, TH = 68, TO = 16, map = () => g.getMap();
    return {
      name: 'classic', game: g,
      coords: () => map().getCoordinates(),
      X: c => c.getX(), Y: c => c.getY(),
      owner: c => (c.hasUnitData() ? c.getUnitData().player : null),
      me: () => g.getThisPlayer(),
      board: () => (fnx(map(), 'getCanvas') ? map().getCanvas() : null),
      rect(c) {
        const cv = this.board(), r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, w: TW * z * k, h: TH * z * k };
      },
      units: () => (fnx(map(), 'getUnit') ? map().getUnit() : []).map(u => ({ title: u.getTitle(), splash: fnx(u, 'getSplash') ? u.getSplash() : 0 })),
      snapshot: cb => cb(map().getCanvas()),
      // the game's own images: the tile (owner colour, skin) and the unit standing on it
      tileInfo(c) {
        const td = c.getTileData(), t = td.tile;
        let img = null;
        try { img = t.getImage(td.player, td.skinId); } catch (e) { /* not loaded */ }
        if (!img || !img.naturalWidth) try { img = t.getImage(null, td.skinId) || img; } catch (e) { /* not loaded */ }
        return { id: t.getTileId(), title: t.getTitle() || '', img };
      },
      unitInfo(c) {
        if (!c.hasUnitData()) return null;
        const ud = c.getUnitData(), u = ud.unit;
        if (!u) return null;
        let img = null;
        try { img = u.getImage(ud.player, ud.tone); } catch (e) { /* not loaded */ }
        return { title: u.getTitle() || '', type: fnx(u, 'getType') ? u.getType() : '', weight: fnx(u, 'getWeight') ? u.getWeight() : '', img, player: ud.player };
      },
      tileTypes() {
        const seen = new Map();
        for (const u of (fnx(map(), 'getUnit') ? map().getUnit() : [])) for (const tu of (fnx(u, 'getTileUnit') ? u.getTileUnit() : [])) if (tu.tile) seen.set(tu.tile.getTileId(), tu.tile);
        return [...seen.values()].map(t => { let img = null; try { img = t.getImage(null); } catch (e) { /* not loaded */ } return { id: t.getTileId(), title: t.getTitle() || '', img }; });
      },
    };
  }
  function betaAdapter(g) {
    let tw = 64, rowH = 52, measured = false;
    const measure = () => {
      if (measured) return;
      const cx = g.coordinate.find(c => c.x > 0), cy = g.coordinate.find(c => c.y > 0);
      if (cx && cx.posX !== undefined) tw = cx.posX / (cx.x + (cx.y % 2) / 2);
      if (cy && cy.posY !== undefined) rowH = cy.posY / cy.y;
      if (!(tw > 0)) tw = 64;
      if (!(rowH > 0)) rowH = tw * 52 / 64;
      measured = true;
    };
    const cam = () => g.mainScene.cameras.main;
    return {
      name: 'beta', game: g,
      coords: () => g.coordinate,
      X: c => c.x, Y: c => c.y,
      owner: c => (fnx(c, 'hasUnit') && c.hasUnit() ? c.unit.player : null),
      me: () => g.thisPlayer,
      board: () => g.canvas,
      rect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = wx => r.left + (wx - p0.x) * sx * k, toY = wy => r.top + (wy - p0.y) * sy * k;
        const left = toX(c.posX), top = toY(c.posY);
        return { left, top, w: toX(c.posX + tw) - left, h: toY(c.posY + rowH + tw / 4) - top };
      },
      units: () => (g.unit || []).map(u => ({ title: u.title, splash: u.splash || 0 })),
      // the game's own images (Phaser textures 'skin-<skinId>-<player index + 1, 0 = neutral>[-tone]')
      tex(key) { try { return g.textures.exists(key) ? g.textures.get(key).getSourceImage() : null; } catch (e) { return null; } },
      tileInfo(c) {
        const td = c.tile || {}, t = td.tile || {};
        const p = td.player != null && fnx(g, 'getPlayerIndex') ? g.getPlayerIndex(td.player) : -1, sk = td.skinId != null ? td.skinId : t.skinId;
        return { id: t.tileId, title: t.title || '', img: this.tex('skin-' + sk + '-' + (p >= 0 ? p + 1 : 0)) || this.tex('skin-' + sk + '-0') || this.tex('skin-' + t.skinId + '-0') };
      },
      unitInfo(c) {
        if (!(fnx(c, 'hasUnit') && c.hasUnit())) return null;
        const ud = c.unit, u = ud.unit || {}, p = fnx(g, 'getPlayerIndex') ? g.getPlayerIndex(ud.player) : 0;
        let key = 'skin-' + u.skinId + '-' + (p + 1);
        if (this.tex(key + '-' + (ud.tone || 0))) key += '-' + (ud.tone || 0);
        return { title: u.title || '', type: u.type || '', weight: u.weight || '', img: this.tex(key), player: ud.player };
      },
      tileTypes() { return (g.tile || []).map(t => ({ id: t.tileId, title: t.title || '', img: this.tex('skin-' + t.skinId + '-0') })); },
      // WebGL: read the picture through Phaser (a plain drawImage can come out empty)
      snapshot(cb) {
        let done = false;
        const fin = img => { if (done) return; done = true; cb(img || g.canvas); };
        try { g.renderer.snapshot(img => fin(img)); } catch (e) { fin(null); }
        setTimeout(() => fin(null), 600);
      },
    };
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
      if (d.get.__taNuke || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taNuke = true;
      Object.defineProperty(w, 'TAGame', { configurable: true, enumerable: d.enumerable, get: getter, set(v) { if (oldSet) oldSet.call(w, v); } });
    } else if (typeof d.value === 'function' && !ours.has(d.value) && d.writable &&
               !/^class\b/.test(Function.prototype.toString.call(d.value))) {
      w.TAGame = wrapClassic(d.value);
    }
  }
  function hookPhaser() {
    const Ph = w.Phaser;
    if (!Ph || !Ph.Game) return;
    let marked = false;
    try { marked = !!Ph.Game.__taNuke; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = Ph.Game;
    Ph.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taNuke' ? true : Reflect.get(target, k, recv); },
    });
  }
  function checkHooks() {
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  // a script's load event fires right after it ran, before the page uses it
  new MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  w.addEventListener('DOMContentLoaded', checkHooks, true);
  checkHooks();
  // last resort: Bulk Move publishes the instance as window.__taGame
  w.addEventListener('load', () => setTimeout(() => {
    if (A || !w.__taGame) return;
    foundGame(fnx(w.__taGame, 'getMap') ? 'classic' : 'beta', w.__taGame);
  }, 1500));

  // ===========================================================================
  // CONCEDE: the game's own confirm first; on OK the show, then the game's
  // quit page (the same URL the link goes to). Anything unexpected (no game
  // found, no onclick confirm, no units) = the plain link click as before.
  // Test mode: the same, but the link is never clicked and the quit page never
  // opened, on any path: after the show the page is cleaned up again.
  // ===========================================================================
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'ta-nuke-toast';
    t.textContent = msg;
    Object.assign(t.style, { position: 'fixed', left: '50%', top: '18px', transform: 'translateX(-50%)', zIndex: '2147483002',
      background: '#212529', color: '#fff', padding: '8px 14px', borderRadius: '6px', boxShadow: '0 4px 14px rgba(0,0,0,.3)',
      font: '600 14px "Open Sans", system-ui, sans-serif', pointerEvents: 'none' });
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  function concede(link) {
    const href = link.tagName === 'A' && link.getAttribute('href');
    const canShow = settings.show && href && A && !reduceMotion;
    if (!settings.testMode && (!canShow || typeof link.onclick !== 'function')) { link.click(); return; }
    // the game's own confirm (its onclick); test mode without one: a stand-in
    let ok = true;
    try {
      ok = typeof link.onclick === 'function' ? link.onclick.call(link, new MouseEvent('click')) !== false
        : w.confirm('TEST MODE: Are you sure you would like to concede? (nothing will happen)');
    } catch (e) { console.error(TAG, e); }
    if (!ok) return; // Cancel
    if (settings.testMode) {
      const over = () => toast('Test mode: you did NOT concede. Turn test mode off in the settings to make it real.');
      if (!canShow) { over(); return; }
      try { nukeShow(cleanup => { if (cleanup) cleanup(); over(); }); } catch (e) { console.error(TAG, e); over(); }
      return;
    }
    const url = link.href;
    let gone = false;
    const go = () => { if (gone) return; gone = true; w.location.href = url; };
    try { nukeShow(go); } catch (e) { console.error(TAG, e); go(); }
  }

  // ===========================================================================
  // THE SHOW: a cartoon pixel nuke on every unit of mine. Each blast reaches
  // as far as the game's own Missile (Nuclear): its tile and the 6 tiles next
  // to it (the engine's splash only ever hits ring 1, getSiblingMatrix(y)[0]).
  // The map's real pixels there break into blocks that fly off; craters stay.
  // Purely visual: nothing in the game is touched.
  // ===========================================================================
  const RING = [[[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]], [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]]];
  const hash = n => { n |= 0; n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15; return (n >>> 0) / 4294967296; };
  const BOMB = [ // nose down; K outline, D body, L shine, Y band
    '..K.K..',
    '.KYKYK.',
    '.KKYKK.',
    '..KDK..',
    '.KDDDK.',
    'KDLDDDK',
    'KDLDDDK',
    'KYYYYYK',
    'KDLDDDK',
    'KDDDDDK',
    '.KDDDK.',
    '..KKK..',
  ];
  const abgr = hex => { const n = parseInt(hex.slice(1), 16); return (0xff000000 | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0; };
  const BC = { K: abgr('#111111'), D: abgr('#4f5a2a'), L: abgr('#8f9f4c'), Y: abgr('#ffd400') };
  const COL = {};
  for (const [k, v] of Object.entries({ white: '#ffffff', cream: '#fff6c0', yellow: '#ffd400', orange: '#ff8a1a', red: '#e8441a',
    smoke1: '#d8d4cc', smoke2: '#a8a39a', smoke3: '#77726a', spark: '#fff07a', fuse: '#ff5a00' })) COL[k] = abgr(v);

  // opts: { style: one of ENDINGS (else settings.style), all: straight to "Nuke everything" }
  function nukeShow(finish, opts = {}) {
    const coords = A.coords(), me = A.me();
    const targets = coords.filter(c => { const o = A.owner(c); return o != null && o === me; });
    if (!targets.length || !A.board()) { finish(); return; }
    let style = opts.style || settings.style;

    // my units mostly off screen (big map): bring the middle of them into view first
    const vis = r => r.left + r.w > 0 && r.left < w.innerWidth && r.top + r.h > 0 && r.top < w.innerHeight;
    const rs = targets.map(c => A.rect(c));
    if (rs.filter(vis).length * 2 < rs.length) {
      const mx = rs.reduce((t, r) => t + r.left + r.w / 2, 0) / rs.length - w.innerWidth / 2;
      const my = rs.reduce((t, r) => t + r.top + r.h / 2, 0) / rs.length - w.innerHeight / 2;
      for (let el = A.board().parentElement; el && el !== document.body; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) { el.scrollLeft += mx; el.scrollTop += my; break; }
      }
      const r2 = A.rect(targets[0]);
      w.scrollBy(r2.left - rs[0].left === 0 ? mx : 0, r2.top - rs[0].top === 0 ? my : 0);
      setTimeout(() => A.snapshot(run), 120);
    } else A.snapshot(run);

    function run(src) {
      // which ending: the one asked for if it fits here, or a random one of those that fit
      let fits = null;
      if (style !== 'nuke' && style !== 'fly' || settings.testMode) {
        let S = null;
        try { S = makeScene(src); fits = endingFits(S); S.fits = fits; } catch (e) { console.error(TAG, e); }
        if (style === 'random') {
          const pool = fits ? Object.keys(ENDINGS).filter(k => fits[k] === true) : ['nuke', 'fly'];
          style = pool[Math.floor(Math.random() * pool.length)];
        } else if (!ENDINGS[style] || (fits && fits[style] !== true)) {
          console.warn(TAG, `${style} doesn't fit here (${fits ? fits[style] : 'unknown'}): nuke instead`);
          style = 'nuke';
        }
        if (style !== 'nuke' && style !== 'fly') {
          if (!S || !S.mine().length) { finish(); return; }
          console.log(TAG, `${style}: ${S.mine().length} of my units on screen`);
          const info = playEnding(style, S, finish);
          w.TA.nukeConcede.show = Object.assign(info, { style, fits });
          return;
        }
      }
      const nuc = A.units().find(u => /nuclear|nuke|atom/i.test(u.title || ''));
      console.log(TAG, `${style}: ${targets.length} units, blast = tile + ring 1` + (nuc ? ` (${nuc.title}, splash ${nuc.splash})` : ''));
      const dpr = w.devicePixelRatio || 1, vw = w.innerWidth, vh = w.innerHeight;
      const br = A.board().getBoundingClientRect();
      const at = new Map(coords.map(c => [A.X(c) + ',' + A.Y(c), c]));
      // the board as it is now: the tiles' pixels to break up
      const snap = document.createElement('canvas');
      snap.width = Math.max(1, Math.round(br.width * dpr)); snap.height = Math.max(1, Math.round(br.height * dpr));
      try { snap.getContext('2d').drawImage(src, 0, 0, snap.width, snap.height); } catch (e) { console.warn(TAG, e); }

      const ov = document.createElement('canvas');
      ov.id = 'ta-nuke-show';
      Object.assign(ov.style, { position: 'fixed', left: '0', top: '0', width: vw + 'px', height: vh + 'px', zIndex: '2147483000', pointerEvents: 'none' });
      ov.width = Math.round(vw * dpr); ov.height = Math.round(vh * dpr);
      const ctx = ov.getContext('2d');
      let choice = null;
      const hint = skipButton(() => end());
      document.body.append(ov, hint);
      // Everything is drawn where the board was when the show started; when the map is panned
      // or zoomed meanwhile, all of it moves and scales along (m, bx, by), and it stays on the
      // part of the board you can see (clipR). Only the cracked glass and the flash belong to the screen.
      const refC = coords[0], r0 = A.rect(refC);
      let m = 1, bx = 0, by = 0, clipR = clipRect(A.board());
      function follow() {
        const r = A.rect(refC);
        if (r && r.w > 0 && r0.w > 0) { m = r.w / r0.w; bx = r.left - r0.left * m; by = r.top - r0.top * m; }
        clipR = clipRect(A.board());
        hint.place(clipR); placeBar(choice, clipR);
      }
      const base = () => ctx.setTransform(dpr * m, 0, 0, dpr * m, dpr * bx, dpr * by);
      // a rectangle on the screen now -> where it was when the show started
      const toStart = r => ({ left: (r.left - bx) / m, top: (r.top - by) / m, w: r.w / m, h: r.h / m });
      hint.place(clipR);
      const shakeEl = A.board().parentElement;
      const oldTransform = shakeEl ? shakeEl.style.transform : '';

      // pixel layers (one art pixel = P screen px): effects, redrawn every frame; craters, kept
      const tw0 = rs[0].w || 64;
      const P = Math.max(2, Math.round(tw0 / 16));
      const LW = Math.ceil(vw / P) + 1, LH = Math.ceil(vh / P) + 1;
      const fxCv = document.createElement('canvas'); fxCv.width = LW; fxCv.height = LH;
      const fxCtx = fxCv.getContext('2d'), img = fxCtx.createImageData(LW, LH), buf = new Uint32Array(img.data.buffer);
      const holeCv = document.createElement('canvas'); holeCv.width = LW; holeCv.height = LH;
      const hc = holeCv.getContext('2d');
      // fly: empty spots where tiles were (page background) and the flying tiles
      const gapCv = document.createElement('canvas'); gapCv.width = ov.width; gapCv.height = ov.height;
      const gctx = gapCv.getContext('2d'); gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = (() => {
        for (let el = A.board(); el; el = el.parentElement) {
          const c = getComputedStyle(el).backgroundColor;
          if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
        }
        return '#ffffff';
      })();
      const flyers = [];
      let splats = 0, splatMax = 8, crackT = -9, cracks = 0;
      const crackAt = [];
      let flips = 0, thin = 0;
      // where tiles hit the glass: spread over the whole screen (4 x 3 spots, each used once
      // in a shuffled order, then again with an offset), not just around my units
      const seed0 = (Math.random() * 1e6) | 0;
      const glassSpots = [];
      for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 4; gx++) glassSpots.push({ x: (gx + 0.5) / 4, y: (gy + 0.5) / 3, k: hash(seed0 + gx * 7 + gy * 31) });
      glassSpots.sort((a, b) => a.k - b.k);
      const glassSpot = i => {
        const g = glassSpots[i % glassSpots.length], round = Math.floor(i / glassSpots.length);
        const jx = (hash(seed0 + i * 101) - 0.5) * 0.18 + (round ? 0.11 : 0), jy = (hash(seed0 + i * 211) - 0.5) * 0.2 + (round ? 0.14 : 0);
        return { x: (g.x + jx) * vw, y: (g.y + jy) * vh };
      };
      // the screen's glass: cracks where tiles smack against it (kept until the end)
      const glassCv = document.createElement('canvas'); glassCv.width = ov.width; glassCv.height = ov.height;
      const glc = glassCv.getContext('2d'); glc.setTransform(dpr, 0, 0, dpr, 0, 0);
      function crack(x, y, size, seed) {
        cracks++; crackAt.push([Math.round(x), Math.round(y)]);
        const rnd = i => hash(seed * 7919 + i * 104729);
        const rays = 9 + Math.floor(rnd(1) * 5), spokes = [], paths = [];
        for (let i = 0; i < rays; i++) {
          let a = (i + rnd(10 + i) * 0.6) / rays * Math.PI * 2;
          const len = size * (0.55 + rnd(30 + i) * 0.8), seg = 5 + Math.floor(rnd(50 + i) * 4), line = [[x, y]];
          for (let k = 1; k <= seg; k++) {
            a += (rnd(70 + i * 13 + k) - 0.5) * 0.35;
            line.push([x + Math.cos(a) * len * k / seg, y + Math.sin(a) * len * k / seg]);
          }
          spokes.push(line); paths.push(line);
          if (rnd(90 + i) < 0.45) { // a branch off the spoke
            const from = line[2 + Math.floor(rnd(95 + i) * (line.length - 3))];
            const ba = a + (rnd(97 + i) < 0.5 ? -1 : 1) * (0.5 + rnd(99 + i) * 0.4), bl = size * 0.25 * (0.5 + rnd(101 + i));
            paths.push([from, [from[0] + Math.cos(ba) * bl, from[1] + Math.sin(ba) * bl]]);
          }
        }
        for (const k of [1, 3]) { // two broken rings between the spokes
          for (let i = 0; i < rays; i++) {
            if (rnd(200 + k * 31 + i) < 0.3) continue;
            const s1 = spokes[i], s2 = spokes[(i + 1) % rays];
            paths.push([s1[Math.min(k, s1.length - 1)], s2[Math.min(k, s2.length - 1)]]);
          }
        }
        const stroke = (style, wd, off) => {
          glc.strokeStyle = style; glc.lineWidth = wd; glc.lineJoin = 'miter'; glc.lineCap = 'round';
          glc.beginPath();
          for (const l of paths) { glc.moveTo(l[0][0] + off, l[0][1] + off); for (const q of l.slice(1)) glc.lineTo(q[0] + off, q[1] + off); }
          glc.stroke();
        };
        stroke('rgba(0,0,0,.35)', 2.4, 1);
        stroke('rgba(255,255,255,.95)', 1.3, 0);
        glc.fillStyle = 'rgba(255,255,255,.45)'; glc.beginPath(); glc.arc(x, y, Math.max(3, size * 0.06), 0, 7); glc.fill();
      }
      const px = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < LW && y < LH) buf[y * LW + x] = c; };
      const dith = (x, y) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % 997 / 997;
      const disc = (cx, cy, rx, ry, c, fade) => {
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
          const t = (y + 0.5 - cy) / ry;
          if (t < -1 || t > 1) continue;
          const half = rx * Math.sqrt(1 - t * t);
          for (let x = Math.round(cx - half); x < Math.round(cx + half); x++) if (!fade || dith(x, y) >= fade) px(x, y, c);
        }
      };

      // bombs: one per unit, in a shuffled order, all launched within ~2.6 s
      const n = targets.length, FLY = 0.75, SQUASH = 0.06;
      const stagger = Math.max(0.008, Math.min(0.24, 2.6 / n));
      const order = targets.map((c, i) => ({ c, k: hash(A.X(c) * 7919 + A.Y(c) * 104729 + i) })).sort((a, b) => a.k - b.k);
      const bombs = opts.all ? [] : order.map(({ c }, i) => {
        const r = A.rect(c);
        return { c, r, t0: i * stagger, tx: r.left + r.w / 2, ty: r.top + r.h / 2, sx: r.left + r.w / 2 + (hash(i * 31 + 7) - 0.5) * vw * 0.6,
          wob: hash(i * 13 + 5) * 6, R: r.w * 1.55 / P };
      });
      let lastHit = bombs.length ? bombs[bombs.length - 1].t0 + FLY + SQUASH : 0;
      // each tile breaks with the first bomb whose blast reaches it
      const hits = new Map();
      for (const b of bombs) {
        const tiles = [b.c];
        for (const [dx, dy] of RING[Math.abs(A.Y(b.c) % 2)]) { const t = at.get((A.X(b.c) + dx) + ',' + (A.Y(b.c) + dy)); if (t) tiles.push(t); }
        for (const t of tiles) {
          const k = A.X(t) + ',' + A.Y(t), when = b.t0 + FLY + SQUASH + (style === 'fly' ? (t === b.c ? 0.02 : 0.1) : 0.05);
          if (!hits.has(k) || hits.get(k).t > when) hits.set(k, { c: t, t: when, b, done: false });
        }
      }
      const pending = [...hits.values()].map(h => Object.assign(h, { r: A.rect(h.c) })).filter(h => vis(h.r)).sort((a, b) => a.t - b.t);
      // blocks per tile row: fewer, bigger blocks when many tiles break at once
      let div = Math.max(3, Math.min(8, Math.floor(Math.sqrt(7000 / Math.max(1, pending.length * 0.75)))));
      const chunks = [];

      function hexPath(c, x, y, wd, hh) {
        const k = hh * 16 / 68;
        c.beginPath();
        c.moveTo(x + wd / 2, y); c.lineTo(x + wd, y + k); c.lineTo(x + wd, y + hh - k);
        c.lineTo(x + wd / 2, y + hh); c.lineTo(x, y + hh - k); c.lineTo(x, y + k); c.closePath();
      }
      // fly: the whole tile (with whatever stands on it) pops out and leaves an empty spot.
      // Most fly off growing as if coming at you; a few (max 4) smack against the screen,
      // stick for a moment and slide down.
      function popTile(h, now) {
        const r = h.r, b = h.b;
        const tc = document.createElement('canvas');
        tc.width = Math.max(1, Math.round(r.w * dpr)); tc.height = Math.max(1, Math.round(r.h * dpr));
        const x = tc.getContext('2d');
        hexPath(x, 0, 0, tc.width, tc.height); x.clip();
        x.drawImage(snap, (r.left - br.left) * dpr, (r.top - br.top) * dpr, tc.width, tc.height, 0, 0, tc.width, tc.height);
        const tb = document.createElement('canvas'); tb.width = tc.width; tb.height = tc.height;
        const xb = tb.getContext('2d');
        hexPath(xb, 0, 0, tb.width, tb.height); xb.fillStyle = '#4a3220'; xb.fill();
        hexPath(xb, tb.width * 0.08, tb.height * 0.08, tb.width * 0.84, tb.height * 0.84); xb.fillStyle = '#6b4a2b'; xb.fill();
        const q = Math.max(2, Math.round(tb.width / 16));
        for (let i = 0; i < 14; i++) { // pebbles and roots
          xb.fillStyle = i % 3 ? '#57391f' : '#8a6a44';
          xb.fillRect(Math.round(tb.width * (0.2 + 0.6 * hash(i * 17 + 3))), Math.round(tb.height * (0.2 + 0.6 * hash(i * 29 + 5))), q, q);
        }
        hexPath(gctx, r.left, r.top, r.w, r.h); gctx.fillStyle = bg; gctx.fill();
        gctx.strokeStyle = bg; gctx.lineWidth = 1; gctx.stroke(); // no seam left
        const cx = r.left + r.w / 2, cy = r.top + r.h / 2, dx = cx - b.tx, dy = cy - b.ty, d = Math.hypot(dx, dy);
        const j = hash(((r.left * 13 + r.top * 31) | 0) + 7);
        const ux = d ? dx / d : j - 0.5, uy = d ? dy / d : -1;
        const splat = j < 0.42 && splats < splatMax;
        const spot = splat ? glassSpot(splats) : null;
        if (splat) splats++;
        // aside: away from the middle of the screen and from the blast, slightly upwards
        let ox = (cx - vw / 2) / (vw / 2) + ux * 0.8, oy = (cy - vh / 2) / (vh / 2) + uy * 0.8 - 0.35;
        const ol = Math.hypot(ox, oy) || 1; ox /= ol; oy /= ol;
        const S = 2.6 + 1.2 * j, m = Math.max(r.w, r.h) * S * 0.45;
        const sgn = hash((r.top * 3 + r.left) | 0) < 0.5 ? -1 : 1;
        flyers.push({ tc, tb, x0: cx, y0: cy, w: r.w, h: r.h, born: now, splat, spin: (j - 0.5) * 9 || 4,
          dx: ox, dy: oy, v0: 300 + 420 * j, G: 2 + 2 * j,
          // splat: where it hits the glass (pushed out from the middle of the screen) and how big
          hx: spot ? Math.max(m, Math.min(vw - m, spot.x)) : 0,
          hy: spot ? Math.max(m, Math.min(vh - m, spot.y)) : 0, S, hang: (j - 0.2) * 0.9, seed: (r.left * 7 + r.top * 13) | 0,
          wx: sgn * (7 + 9 * hash(((r.left * 5) | 0) + 11)), wy: -sgn * (3 + 6 * hash(((r.top * 5) | 0) + 13)),
          p0: hash(((r.left + r.top) | 0) + 17) * 6.28, turns: 1 + Math.round(hash(((r.left * 3) | 0) + 19) * 2) });
      }
      function drawFlyer(f, t, dt) {
        const a = t - f.born;
        let x, y, sc, ang, sq = 1, fx = 1, fy = 1;
        if (f.splat) {
          if (a < 0.45) { // coming at you, tumbling, face-on again just before it hits
            const e = 1 - (1 - a / 0.45) ** 2;
            x = f.x0 + (f.hx - f.x0) * e; y = f.y0 + (f.hy - f.y0) * e; sc = 1 + (f.S - 1) * e * e; ang = f.hang + f.spin * (0.45 - a) * 0.6;
            fx = Math.cos(6.2832 * f.turns * (1 - e)); fy = Math.cos(3.1416 * (1 - e) * (f.turns > 1 ? 2 : 0));
          } else { // smack (the glass cracks), stick, slide down the glass
            if (!f.cracked) { f.cracked = true; crack(f.hx, f.hy, Math.max(f.w, f.h) * f.S * 0.85, f.seed); crackT = t; }
            const s2 = a - 0.45, fall = s2 > 0.6 ? (s2 - 0.6) : 0;
            x = f.hx; y = f.hy + 30 * fall + 1100 * fall * fall; sc = f.S; ang = f.hang + fall * 0.4;
            if (s2 < 0.08) sq = 1 + 0.14 * (1 - s2 / 0.08);
          }
        } else { // aside: races past the edge of the screen, growing as it passes you
          const dist = f.v0 * (a + 1.3 * a * a);
          // a sign in a hurricane: flips over both axes, flutters sideways
          x = f.x0 + f.dx * dist - f.dy * Math.sin(a * 7 + f.p0) * 26 * a; y = f.y0 + f.dy * dist + 140 * a * a + f.dx * Math.sin(a * 7 + f.p0) * 26 * a;
          sc = Math.min(6, 1 + f.G * a * a * 2.2); ang = f.spin * a * 0.6;
          fx = Math.cos(f.p0 + f.wx * a); fy = Math.cos(f.p0 * 0.5 + f.wy * a);
        }
        const R = Math.max(f.w, f.h) * sc * 0.75;
        if (a > 4 || (a > 0.3 && (x + R < 0 || x - R > vw || y - R > vh || y + R < -vh))) return false;
        const kx = Math.max(0.05, Math.abs(fx)), ky = Math.max(0.05, Math.abs(fy)), back = fx * fy < 0;
        if (back) flips++;
        if (Math.min(kx, ky) < 0.3) thin++;
        ctx.save();
        ctx.translate(x, y); ctx.rotate(ang); ctx.scale(sc * sq * kx, sc / sq * ky);
        ctx.drawImage(back ? f.tb : f.tc, -f.w / 2, -f.h / 2, f.w, f.h);
        const shade = (1 - Math.min(kx, ky)) * 0.55; // darker as it turns away
        if (shade > 0.02) { hexPath(ctx, -f.w / 2, -f.h / 2, f.w, f.h); ctx.fillStyle = `rgba(0,0,0,${shade.toFixed(3)})`; ctx.fill(); }
        ctx.restore();
        return true;
      }
      // fly: a small cartoon pop instead of the big blast
      function pop(b, a) {
        const cx = b.tx / P, gy = b.ty / P, R = b.R * 0.55;
        if (a < 0.1) disc(cx, gy, R * (0.5 + a * 5), R * (0.5 + a * 5) * 0.8, a < 0.05 ? COL.white : COL.cream);
        if (a < 0.3) for (let i = 0; i < 8; i++) { // star rays
          const t = i / 8 * Math.PI * 2 + 0.2, r1 = R * (0.6 + a * 4), r2 = r1 + R * 0.5;
          for (let q = r1; q < r2; q++) px(cx + Math.cos(t) * q, gy + Math.sin(t) * q * 0.8, i % 2 ? COL.yellow : COL.white);
        }
        if (a > 0.05 && a < 0.6) { // little puffs of smoke
          const f = a > 0.35 ? (a - 0.35) / 0.25 : 0;
          for (let i = 0; i < 3; i++) disc(cx + (i - 1) * R * 0.7, gy - R * 0.3 - a * R * 1.6, R * 0.4, R * 0.32, COL.smoke1, f);
        }
      }
      function crumble(h, now) {
        if (style === 'fly') { popTile(h, now); return; }
        const r = h.r, cs = Math.max(2, Math.ceil(r.w / div)), b = h.b, k = r.h * 16 / 68, cx = r.left + r.w / 2;
        const inHex = (x, y) => {
          const d = Math.abs(x - cx) / (r.w / 2);
          if (d > 1 || y < r.top || y > r.top + r.h) return false;
          if (y < r.top + k) return y - r.top >= d * k;
          if (y > r.top + r.h - k) return r.top + r.h - y >= d * k;
          return true;
        };
        for (let y = r.top; y < r.top + r.h; y += cs) {
          for (let x = r.left; x < r.left + r.w; x += cs) {
            if (!inHex(x + cs / 2, y + cs / 2)) continue;
            const dx = x + cs / 2 - b.tx, dy = y + cs / 2 - b.ty, d = Math.hypot(dx, dy) || 1, j = hash((x * 131 + y * 977) | 0);
            const sp = (380 + 520 * j) * (1.2 - Math.min(1, d / (r.w * 2)) * 0.5);
            chunks.push({ x, y, cs, sx: (x - br.left) * dpr, sy: (y - br.top) * dpr, vx: dx / d * sp + (j - 0.5) * 160,
              vy: dy / d * sp * 0.6 - 420 - 320 * j, born: now });
          }
        }
        crater(r);
      }
      // a crater: dirt wall at the back, then dark, a few embers (crisp pixel rows)
      function crater(r) {
        const x0 = r.left / P, y0 = r.top / P, wd = r.w / P, hh = r.h / P, k = hh * 16 / 68, cx = x0 + wd / 2;
        for (let y = Math.floor(y0); y < Math.ceil(y0 + hh); y++) {
          const yy = y + 0.5 - y0;
          const t = yy < k ? yy / k : yy > hh - k ? (hh - yy) / k : 1;
          if (t <= 0) continue;
          const half = wd / 2 * Math.min(1, t), a = Math.round(cx - half), z = Math.round(cx + half);
          const depth = y - Math.floor(y0);
          hc.fillStyle = depth < Math.max(2, hh * 0.12) ? '#4a2f17' : depth < Math.max(3, hh * 0.22) ? '#2a1a0c' : '#0b0a0f';
          hc.fillRect(a, y, z - a, 1);
        }
        for (let i = 0; i < 5; i++) {
          const j = hash(((r.left * 3 + r.top * 7) | 0) + i * 101), q = hash(i * 17 + (r.left | 0));
          hc.fillStyle = j > 0.5 ? '#ff6a00' : '#a83200';
          hc.fillRect(Math.round(cx - wd * 0.28 + wd * 0.56 * q), Math.round(y0 + hh * 0.42 + hh * 0.38 * j), 1, 1);
        }
      }
      // the bomb, rotated by `ang` (nearest pixel, so it stays pixel art), squashed by sq
      function drawBomb(x, y, ang, sq, fuseOn, sz = 1) {
        const c = Math.cos(-ang), s = Math.sin(-ang), cw = (BOMB[0].length - 1) / 2, ch = (BOMB.length - 1) / 2, L = Math.ceil(9 * sz);
        for (let dy = -L; dy <= L; dy++) {
          for (let dx = -L; dx <= L; dx++) {
            let ux = dx * c - dy * s, uy = dx * s + dy * c;
            ux /= (2 - sq) * sz; uy /= sq * sz;
            const sxp = Math.round(ux + cw), syp = Math.round(uy + ch);
            const row = BOMB[syp];
            const ch2 = row && row[sxp];
            if (ch2 && ch2 !== '.') px(x + dx, y + dy, BC[ch2]);
          }
        }
        if (fuseOn != null) { // spark at the tail
          const tx = x + Math.round(Math.sin(ang) * (ch + 1.5) * sz), ty = y - Math.round(Math.cos(ang) * (ch + 1.5) * sz);
          px(tx, ty, fuseOn ? COL.spark : COL.fuse);
          px(tx + (fuseOn ? 1 : -1), ty - 1, COL.white);
        }
      }
      function explosion(b, a) {
        const cx = b.tx / P, gy = b.ty / P, R = b.R;
        if (a < 0.35) { // fireball
          const g = 0.4 + 0.6 * Math.min(1, a / 0.2);
          disc(cx, gy, R * g, R * g * 0.8, COL.orange);
          disc(cx, gy, R * g * 0.72, R * g * 0.6, COL.yellow);
          disc(cx, gy, R * g * 0.38, R * g * 0.32, a < 0.12 ? COL.white : COL.cream);
        }
        if (a > 0.04 && a < 0.55) { // shock ring on the ground
          const rr = R * (1 + (a - 0.04) / 0.5 * 0.9);
          for (let i = 0; i < 64; i++) { const t = i / 64 * Math.PI * 2; px(cx + Math.cos(t) * rr, gy + Math.sin(t) * rr * 0.45, COL.white); }
        }
        if (a > 0.18 && a < 1.7) { // mushroom cloud
          const up = Math.min(1, (a - 0.18) / 0.5), H = R * 2.1 * up, top = gy - H, hot = a < 0.6;
          const fade = a > 1.15 ? (a - 1.15) / 0.55 : 0;
          const c1 = hot ? COL.orange : a < 0.9 ? COL.smoke2 : COL.smoke3, c2 = hot ? COL.yellow : COL.smoke1;
          for (let y = Math.round(top); y < gy; y++) {
            const sw = R * (0.2 + 0.25 * ((y - top) / Math.max(1, H)) ** 3);
            for (let x = Math.round(cx - sw); x < Math.round(cx + sw); x++) if (!fade || dith(x, y) >= fade) px(x, y, x < cx ? c2 : c1);
          }
          disc(cx, top, R * 0.85 * (0.6 + 0.4 * up), R * 0.45, c1, fade);
          disc(cx - R * 0.3, top - R * 0.12, R * 0.45, R * 0.3, c2, fade);
          disc(cx + R * 0.15, top - R * 0.25, R * 0.4, R * 0.26, c2, fade);
          disc(cx, gy, R * 0.9, R * 0.22, c1, Math.max(fade, 0.35)); // dust at the foot
        }
      }

      let t0 = null, last = null, ended = false, raf = 0, phase = 1;
      function end(next) {
        if (ended) return;
        ended = true;
        cancelAnimationFrame(raf);
        clearTimeout(safety);
        w.removeEventListener('keydown', onKey, true);
        if (choice) choice.remove();
        if (shakeEl) shakeEl.style.transform = oldTransform;
        ov.style.transform = '';
        const cleanup = () => { ov.remove(); hint.remove(); };
        if (typeof next === 'function') { cleanup(); next(); return; }
        finish(cleanup);
      }
      const onKey = e => { if (e.key === 'Escape') end(); };
      w.addEventListener('keydown', onKey, true);
      let safety = setTimeout(() => end(), (lastHit + 12) * 1000); // never stuck

      // after the show: "Nuke everything" or "Done"
      function offerAll() {
        // nothing left on screen to nuke: no question, just finish
        const left = coords.some(c => !hits.has(A.X(c) + ',' + A.Y(c)) && vis(A.rect(c)));
        if (!left && !settings.testMode) { phase = 3; end(); return; }
        phase = 1.5;
        clearTimeout(safety); safety = setTimeout(() => end(), 120000);
        choice = closingBar({
          current: style, fits, clip: clipR,
          onAll: left ? () => { choice.remove(); choice = null; startAll(); } : null,
          onDone: () => end(),
          onTry: k2 => end(() => nukeShow(finish, { style: k2 })),
        });
        hint.style.display = 'none';
      }
      // one big bomb in the middle of the screen, then a shock wave takes every tile still there
      function startAll() {
        phase = 2;
        hint.style.display = '';
        const now = (performance.now() - t0) / 1000, mx = ((clipR.l + clipR.r) / 2 - bx) / m, my = ((clipR.t + clipR.b) / 2 - by) / m;
        let mid = null, best = Infinity;
        const left = [];
        for (const c of coords) {
          const k = A.X(c) + ',' + A.Y(c), rNow = A.rect(c);
          if (!vis(rNow)) continue;
          const r = toStart(rNow);
          const d = Math.hypot(r.left + r.w / 2 - mx, r.top + r.h / 2 - my);
          if (d < best) { best = d; mid = { c, r }; }
          if (!hits.has(k)) left.push({ c, r, k });
        }
        if (!mid) { end(); return; }
        const big = { c: mid.c, r: mid.r, t0: now + 0.15, tx: mid.r.left + mid.r.w / 2, ty: mid.r.top + mid.r.h / 2,
          sx: mid.r.left + mid.r.w / 2, wob: 1, R: mid.r.w * 1.55 * 2.6 / P, sz: 2.5 };
        bombs.push(big);
        const boom = big.t0 + FLY + SQUASH, speed = Math.max(vw, vh) / 1.4;
        for (const h of left) {
          const d = Math.hypot(h.r.left + h.r.w / 2 - big.tx, h.r.top + h.r.h / 2 - big.ty);
          const e = { c: h.c, r: h.r, t: boom + 0.05 + d / speed, b: big, done: false };
          hits.set(h.k, e); pending.push(e);
        }
        pending.sort((a, b) => a.t - b.t);
        lastHit = Math.max(boom, ...pending.map(h => h.t));
        div = Math.max(3, Math.min(8, Math.floor(Math.sqrt(7000 / Math.max(1, left.length * 0.75)))));
        splatMax += 8;
        clearTimeout(safety); safety = setTimeout(() => end(), (lastHit - now + 12) * 1000);
        w.TA.nukeConcede.show.all = left.length;
        raf = requestAnimationFrame(frame);
      }

      function frame(ts) {
        if (ended) return;
        if (t0 == null) { t0 = ts; last = ts; }
        const t = (ts - t0) / 1000, dt = Math.min(0.05, (ts - last) / 1000);
        last = ts;
        buf.fill(0);
        let shake = 0, flash = 0;
        for (const b of bombs) {
          const u = (t - b.t0) / FLY;
          if (u < 0) continue;
          if (u < 1) {
            const x = b.sx + (b.tx - b.sx) * (1 - (1 - u) * (1 - u) * 0.6 - 0.4 * (1 - u)), y0 = -60;
            const y = y0 + (b.ty - y0) * u * u;
            const vx = (b.tx - b.sx), vy = 2 * u * (b.ty - y0) + 1;
            const ang = Math.atan2(vx, vy) * 0.5 + Math.sin(t * 17 + b.wob) * 0.35 * (1 - u);
            drawBomb(Math.round(x / P), Math.round(y / P), ang, 1, ((t * 20 + b.wob) | 0) % 2 === 0, b.sz);
          } else {
            const a = t - b.t0 - FLY;
            if (a < SQUASH) { drawBomb(Math.round(b.tx / P), Math.round(b.ty / P) + 2, 0, 0.6, null, b.sz); continue; }
            const e = a - SQUASH;
            if (style === 'fly') { if (e < 0.6) pop(b, e); if (e < 0.2) shake += (1 - e / 0.2) * (b.sz ? 6 : 2); continue; }
            if (e < 1.7) explosion(b, e);
            if (e < 0.3) shake += (1 - e / 0.3) * 4;
            if (e < 0.1) flash = Math.max(flash, 0.28 * (1 - e / 0.1));
          }
        }
        while (pending.length && pending[0].t <= t) crumble(pending.shift(), t);
        // draw: craters, flying blocks, effects
        follow();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, ov.width, ov.height);
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.beginPath(); ctx.rect(clipR.l, clipR.t, clipR.r - clipR.l, clipR.b - clipR.t); ctx.clip();
        ctx.imageSmoothingEnabled = false;
        base();
        ctx.drawImage(holeCv, 0, 0, LW * P, LH * P);
        if (style === 'fly') {
          ctx.setTransform(m, 0, 0, m, dpr * bx, dpr * by); ctx.drawImage(gapCv, 0, 0); base();
          // tiles flying off first; the ones on the glass on top of everything (drawn after the effects)
          for (let i = flyers.length - 1; i >= 0; i--) if (!flyers[i].splat && !drawFlyer(flyers[i], t, dt)) flyers.splice(i, 1);
        }
        for (let i = chunks.length - 1; i >= 0; i--) {
          const c = chunks[i];
          c.vy += 1500 * dt; c.x += c.vx * dt; c.y += c.vy * dt;
          if (c.y > vh + 40 || c.x < -60 || c.x > vw + 60 || t - c.born > 3) { chunks.splice(i, 1); continue; }
          ctx.drawImage(snap, c.sx, c.sy, c.cs * dpr, c.cs * dpr, Math.round(c.x), Math.round(c.y), c.cs, c.cs);
        }
        fxCtx.putImageData(img, 0, 0);
        ctx.drawImage(fxCv, 0, 0, LW * P, LH * P);
        // the glass is the screen's: tiles that hit it, its cracks and the flash don't move with the map
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (let i = flyers.length - 1; i >= 0; i--) if (flyers[i].splat && !drawFlyer(flyers[i], t, dt)) flyers.splice(i, 1);
        if (style === 'fly') { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(glassCv, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
        if (t - crackT < 0.22) shake += (1 - (t - crackT) / 0.22) * 5;
        if (flash > 0) { ctx.fillStyle = `rgba(255,255,240,${flash})`; ctx.fillRect(0, 0, vw, vh); }
        ctx.restore();
        const s = Math.min(8, shake);
        const sx = s ? Math.round(Math.sin(t * 90) * s) : 0, sy = s ? Math.round(Math.cos(t * 77) * s * 0.6) : 0;
        ov.style.transform = s ? `translate(${sx}px,${sy}px)` : '';
        if (shakeEl) shakeEl.style.transform = s ? `translate(${sx}px,${sy}px)` : oldTransform;
        if (t > lastHit + (style === 'fly' ? 0.7 : 1.8) && !chunks.length && !flyers.filter(f => !f.splat || !f.cracked || t - f.born < 2).length) {
          if (phase === 1) { offerAll(); return; } // waits for a choice
          if (phase === 2) { setTimeout(() => end(), 400); return; }
        }
        raf = requestAnimationFrame(frame);
      }
      w.TA.nukeConcede.show = { get cracks() { return cracks; }, get flips() { return flips; }, get thin() { return thin; }, crackAt, vw, vh, get phase() { return phase; }, style, bombs: bombs.length, tiles: hits.size, onScreen: pending.length, P, div, fits, get k() { return m; }, get clip() { return Object.assign({}, clipR); } };
      if (opts.all) { t0 = performance.now(); last = t0; startAll(); } else raf = requestAnimationFrame(frame);
    }
  }

  // ===========================================================================
  // CATASTROPHIC ENDINGS: other ways to go out besides the nuke. Each one only
  // where it fits (style 'random' picks among those):
  //   flip      the map flips over like a table, everything rains off
  //   flag      your units wave white flags (the game's capture-flag shape)
  //   tsunami   sea at the map's left or right edge: waves wash your units away
  //   quake     a mountain on screen: faults run to your units, tiles sink into lava
  //   volcano   a mountain on screen: it turns into a volcano, lava bombs on your units
  //   maelstrom all your units are water units: one maelstrom per group of ships
  //   ufo       a little green alien beams your units up
  //   claw      an arcade claw grabs them (heavy units slip)
  // Drawn on top of the board in the board's own coordinates ("world": 64 x 68
  // tiles, rows 52 apart, as the game draws them), with the game's own tile and
  // unit images. Purely visual: nothing in the game is touched.
  // ===========================================================================
  const ENDINGS = {
    nuke: '☢ Nuke', fly: '💥 Tiles fly off', flip: '(╯°□°)╯ Flip the map', flag: '🏳️ White flag',
    tsunami: '🌊 Tsunami', quake: '⛰️ Earthquake', volcano: '🌋 Volcano', maelstrom: '🌀 Maelstrom',
    ufo: '👽 Little green alien', claw: '🕹️ Claw machine',
  };
  const isSeaTitle = title => /water|sea|ocean|lake|river/i.test(title || '') && !/bridge/i.test(title || '');
  const isMountain = (id, title) => id === 7 || /mountain/i.test(title || '');
  const isLoaded = img => !!img && (img.naturalWidth || img.width) > 0 && img.complete !== false;

  // the part of an element you can actually see (scroll containers and the window cut it)
  function clipRect(el) {
    const r = el.getBoundingClientRect();
    let l = r.left, t = r.top, rr = r.right, b = r.bottom;
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (!/(hidden|auto|scroll|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY)) continue;
      const q = p.getBoundingClientRect();
      l = Math.max(l, q.left + p.clientLeft); t = Math.max(t, q.top + p.clientTop);
      rr = Math.min(rr, q.left + p.clientLeft + p.clientWidth); b = Math.min(b, q.top + p.clientTop + p.clientHeight);
    }
    return { l: Math.max(0, l), t: Math.max(0, t), r: Math.min(w.innerWidth, rr), b: Math.min(w.innerHeight, b) };
  }

  // Everything the endings need, read once: tiles and units in world coordinates,
  // how world maps to the screen, which part of the board is visible.
  function makeScene(src) {
    const coords = A.coords(), me = A.me(), dpr = w.devicePixelRatio || 1;
    const c0 = coords[0], r0 = A.rect(c0), k = r0.w / 64;
    const ox = r0.left - (64 * A.X(c0) + 32 * (A.Y(c0) % 2)) * k, oy = r0.top - 52 * A.Y(c0) * k;
    const clip = clipRect(A.board());
    const view = { x0: (clip.l - ox) / k, y0: (clip.t - oy) / k, x1: (clip.r - ox) / k, y1: (clip.b - oy) / k };
    const br = A.board().getBoundingClientRect();
    // the board as it is now, for a tile whose image the engine doesn't hand out
    let snap = null;
    if (src) {
      try {
        snap = document.createElement('canvas');
        snap.width = Math.max(1, Math.round(br.width * dpr)); snap.height = Math.max(1, Math.round(br.height * dpr));
        snap.getContext('2d').drawImage(src, 0, 0, snap.width, snap.height);
      } catch (e) { snap = null; }
    }
    const cut = c => {
      if (!snap) return null;
      const r = A.rect(c), cv = document.createElement('canvas');
      cv.width = 64; cv.height = 68;
      const x = cv.getContext('2d');
      x.beginPath(); x.moveTo(32, 0); x.lineTo(64, 16); x.lineTo(64, 52); x.lineTo(32, 68); x.lineTo(0, 52); x.lineTo(0, 16); x.closePath(); x.clip();
      try { x.drawImage(snap, (r.left - br.left) * dpr, (r.top - br.top) * dpr, r.w * dpr, r.h * dpr, 0, 0, 64, 68); } catch (e) { return null; }
      return cv;
    };
    const bg = (() => {
      for (let el = A.board(); el; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor;
        if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
      }
      return '#ffffff';
    })();
    const fresh = () => ({ dx: 0, dy: 0, rot: 0, sx: 1, sy: 1, a: 1, dark: 0, gone: false, hole: null, follow: true });
    const tiles = [], units = [], at = new Map();
    let seaImg = null, deepImg = null;
    for (const c of coords) {
      const x = A.X(c), y = A.Y(c);
      let info = null;
      try { info = A.tileInfo(c); } catch (e) { info = null; }
      info = info || { id: null, title: '', img: null };
      const t = { c, x, y, cx: 64 * x + 32 * (y % 2) + 32, cy: 52 * y + 34, id: info.id, title: info.title,
        sea: isSeaTitle(info.title), mount: isMountain(info.id, info.title), w: 64, h: 68, s: fresh(), _img: info.img };
      Object.defineProperty(t, 'img', { get() { if (this._ok === undefined) { this._ok = isLoaded(this._img) ? this._img : cut(this.c); } return this._ok; } });
      if (t.sea && isLoaded(info.img)) { if (/deep/i.test(info.title)) deepImg = deepImg || info.img; else seaImg = seaImg || info.img; }
      tiles.push(t); at.set(x + ',' + y, t);
      let u = null;
      try { u = A.unitInfo(c); } catch (e) { u = null; }
      if (u) units.push({ x, y, cx: t.cx, cy: t.cy, mine: u.player != null && u.player === me, img: isLoaded(u.img) ? u.img : null,
        heavy: /heavy/i.test(u.weight || '') || /tank|artillery/i.test(u.title || ''), water: /water|sea|naval|ship|boat/i.test(u.type || ''),
        title: u.title, w: 64, h: 68, i: units.length, s: fresh(), tile: t });
    }
    let lavaImg = null;
    try { const lt = (A.tileTypes ? A.tileTypes() : []).find(q => /lava/i.test(q.title || '')); if (lt && isLoaded(lt.img)) lavaImg = lt.img; } catch (e) { /* procedural lava */ }
    const inView = (o, m = 16) => o.cx > view.x0 - m && o.cx < view.x1 + m && o.cy > view.y0 - m && o.cy < view.y1 + m;
    // the map's left and right edge: is it sea? (+1: sea on the left, the waves run right; -1: the other way)
    const rows = new Map();
    for (const t of tiles) { const r = rows.get(t.y) || { lo: t, hi: t }; if (t.x < r.lo.x) r.lo = t; if (t.x > r.hi.x) r.hi = t; rows.set(t.y, r); }
    const nRows = rows.size || 1;
    let seaL = 0, seaR = 0;
    for (const r of rows.values()) { if (r.lo.sea) seaL++; if (r.hi.sea) seaR++; }
    const seaSide = Math.max(seaL, seaR) / nRows < 0.4 ? 0 : seaL >= seaR ? 1 : -1;
    // the map was moved or zoomed: where the world is on the screen now
    const X0 = A.X(c0), Y0 = A.Y(c0);
    function refresh() {
      const r = A.rect(c0);
      if (!(r && r.w > 0)) return;
      this.k = r.w / 64; this.ox = r.left - (64 * X0 + 32 * (Y0 % 2)) * this.k; this.oy = r.top - 52 * Y0 * this.k;
      Object.assign(clip, clipRect(A.board()));
      Object.assign(view, { x0: (clip.l - this.ox) / this.k, y0: (clip.t - this.oy) / this.k, x1: (clip.r - this.ox) / this.k, y1: (clip.b - this.oy) / this.k });
    }
    return { k, ox, oy, dpr, clip, view, tiles, units, at, bg, inView, seaSide, refresh, img: { sea: seaImg, deep: deepImg || seaImg, lava: lavaImg },
      mine: () => units.filter(u => u.mine && inView(u)), others: () => units.filter(u => !u.mine && inView(u)) };
  }

  // which endings fit this map and army: true, or the reason why not
  function endingFits(S) {
    const all = S.units.filter(u => u.mine), mts = S.tiles.filter(t => t.mount && S.inView(t, 40));
    return {
      nuke: true, fly: true, flip: true, flag: true, ufo: true, claw: true,
      tsunami: S.seaSide ? true : 'no sea along the left or right edge of the map',
      quake: mts.length ? true : 'no mountain on screen',
      volcano: mts.length ? true : 'no mountain on screen',
      maelstrom: !all.length || !all.every(u => u.water) ? 'not all your units are water units'
        : S.tiles.some(t => t.sea && S.inView(t)) ? true : 'no sea on screen',
    };
  }

  // "Not enough?" after a show: nuke the rest, or done. In test mode also: try another ending.
  // The overlay doesn't take the mouse: dragging and the wheel still move and zoom the map.
  // Skipping: this small button at the bottom of the visible board, or Esc.
  function skipButton(onClick) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ta-nuke-skip'; b.textContent = 'skip \u00D7';
    Object.assign(b.style, { position: 'fixed', left: '50%', top: '0', transform: 'translateX(-50%)', zIndex: '2147483001',
      font: '700 12px "Open Sans", system-ui, sans-serif', color: '#fff', background: 'rgba(0,0,0,.6)', padding: '3px 10px', border: '0',
      borderRadius: '10px', cursor: 'pointer', letterSpacing: '.05em' });
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) b.addEventListener(ev, e => e.stopPropagation());
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); onClick(); });
    // follows the board, but not its shaking
    b.place = r => {
      const x = Math.round((r.l + r.r) / 2), y = Math.round(r.b - 30);
      if (b._x != null && Math.abs(x - b._x) < 12 && Math.abs(y - b._y) < 12) return;
      b._x = x; b._y = y; b.style.left = x + 'px'; b.style.top = y + 'px';
    };
    return b;
  }
  const placeBar = (bar, r) => {
    if (!bar || !r) return;
    const x = Math.round((r.l + r.r) / 2), y = Math.round(w.innerHeight - r.b + 40);
    if (bar._x != null && Math.abs(x - bar._x) < 12 && Math.abs(y - bar._y) < 12) return;
    bar._x = x; bar._y = y; bar.style.left = x + 'px'; bar.style.bottom = y + 'px';
  };
  function closingBar(opts) {
    const bar = document.createElement('div');
    bar.className = 'ta-nuke-choice';
    Object.assign(bar.style, { position: 'fixed', left: '50%', bottom: '48px', transform: 'translateX(-50%)', zIndex: '2147483002',
      display: 'flex', gap: '8px', alignItems: 'center', background: 'rgba(33,37,41,.92)', padding: '10px 12px', borderRadius: '8px',
      boxShadow: '0 6px 20px rgba(0,0,0,.35)', font: '600 14px "Open Sans", system-ui, sans-serif', color: '#fff', flexWrap: 'wrap', justifyContent: 'center', maxWidth: 'calc(100vw - 24px)' });
    let html = '';
    if (opts.onAll) html += '<span>Not enough?</span><button type="button" class="btn btn-danger btn-sm" data-k="all" style="background:#dc3545;border-color:#dc3545;color:#fff">☢ Nuke everything</button>';
    html += '<button type="button" class="btn btn-secondary btn-sm" data-k="done" style="background:#6c757d;border-color:#6c757d;color:#fff">Done</button>';
    if (settings.testMode && opts.onTry) {
      html += '<span style="margin-left:6px;opacity:.8">Test:</span><select data-k="pick" class="form-select form-select-sm" style="width:auto;display:inline-block">';
      for (const [k, name] of Object.entries(ENDINGS)) {
        const ok = !opts.fits || opts.fits[k] === true;
        html += `<option value="${k}"${ok ? '' : ' disabled'}>${name}${ok ? '' : ' (' + opts.fits[k] + ')'}</option>`;
      }
      html += '</select><button type="button" class="btn btn-light btn-sm" data-k="try">▶ Play</button>';
    }
    bar.innerHTML = html;
    for (const ev of ['mousedown', 'mouseup', 'click', 'keydown']) bar.addEventListener(ev, e => e.stopPropagation());
    if (opts.onAll) bar.querySelector('[data-k=all]').onclick = opts.onAll;
    bar.querySelector('[data-k=done]').onclick = opts.onDone;
    const pick = bar.querySelector('[data-k=pick]');
    if (pick) {
      const first = [...pick.options].find(o => !o.disabled && o.value !== opts.current);
      if (first) pick.value = first.value;
      bar.querySelector('[data-k=try]').onclick = () => opts.onTry(pick.value);
    }
    document.body.appendChild(bar);
    placeBar(bar, opts.clip);
    return bar;
  }

  function playEnding(kind, S, finish) {
    const dpr = S.dpr, vw = w.innerWidth, vh = w.innerHeight, { clip, view, tiles, units, at } = S;
    let k = S.k, ox = S.ox, oy = S.oy;
    const P = 3, UY = 0; // art pixel (world units); where a unit stands on its tile
    const hash2 = n => hash(n);
    const ease = u => (u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u));
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const mine = S.mine, pal = myPalette();

    const ov = document.createElement('canvas');
    ov.id = 'ta-nuke-show';
    ov.dataset.ending = kind;
    Object.assign(ov.style, { position: 'fixed', left: '0', top: '0', width: vw + 'px', height: vh + 'px', zIndex: '2147483000', pointerEvents: 'none' });
    ov.width = Math.round(vw * dpr); ov.height = Math.round(vh * dpr);
    const hint = skipButton(() => end());
    document.body.append(ov, hint);
    const main = ov.getContext('2d');
    let ctx = main;
    const world = () => ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
    const screen = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const offscreen = () => { const c = document.createElement('canvas'); c.width = ov.width; c.height = ov.height; return c; };

    // ---- pixels ----
    const px = (x, y, wd, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, Math.max(P, Math.round(wd / P) * P), Math.max(P, Math.round(h / P) * P)); };
    function pdisc(cx, cy, rx, ry, c) {
      ctx.fillStyle = c;
      for (let y = -ry; y <= ry; y += P) {
        const t = y / ry, half = rx * Math.sqrt(Math.max(0, 1 - t * t));
        ctx.fillRect(Math.round((cx - half) / P) * P, Math.round((cy + y) / P) * P, Math.round(2 * half / P) * P, P);
      }
    }
    function hexPath(c, x, y, wd, h) {
      const q = h * 16 / 68;
      c.beginPath(); c.moveTo(x + wd / 2, y); c.lineTo(x + wd, y + q); c.lineTo(x + wd, y + h - q);
      c.lineTo(x + wd / 2, y + h); c.lineTo(x, y + h - q); c.lineTo(x, y + q); c.closePath();
    }
    // the underside of a tile (dirt), for tumbling tiles
    const back = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 68;
      const x = c.getContext('2d');
      hexPath(x, 0, 0, 64, 68); x.fillStyle = '#4a3220'; x.fill();
      hexPath(x, 5, 5, 54, 58); x.fillStyle = '#6b4a2b'; x.fill();
      for (let i = 0; i < 14; i++) { x.fillStyle = i % 3 ? '#57391f' : '#8a6a44'; x.fillRect(12 + 40 * hash2(i * 17 + 3), 12 + 44 * hash2(i * 29 + 5), 3, 3); }
      return c;
    })();

    // ---- the scene ----
    const seen = (o, m = 80) => o.cx > view.x0 - m && o.cx < view.x1 + m && o.cy > view.y0 - m && o.cy < view.y1 + m;
    let vTiles = tiles.filter(t => seen(t)), vUnits = units.filter(u => seen(u));
    // follow the map: panned or zoomed since the last frame
    function sync() {
      const k0 = k, x0 = ox, y0 = oy;
      S.refresh(); k = S.k; ox = S.ox; oy = S.oy;
      if (k !== k0 || ox !== x0 || oy !== y0) { vTiles = tiles.filter(t => seen(t)); vUnits = units.filter(u => seen(u)); }
      hint.place(clip); placeBar(bar, clip);
    }
    function drawObj(o, isTile) {
      const s = o.s, img = o.img;
      if (s.gone || s.a <= 0 || !img) return;
      ctx.save();
      if (s.clipHome) { const h = o.tile || o; hexPath(ctx, h.cx - 32, h.cy - 34, 64, 68); ctx.clip(); } // sinks into its own spot
      ctx.globalAlpha = clamp(s.a, 0, 1);
      ctx.translate(o.cx + s.dx, o.cy + s.dy); ctx.rotate(s.rot); ctx.scale(s.sx, s.sy);
      ctx.drawImage(img, -o.w / 2, -34, o.w, o.h);
      if (isTile && s.dark > 0.01) { hexPath(ctx, -32, -34, 64, 68); ctx.fillStyle = `rgba(0,0,0,${s.dark.toFixed(3)})`; ctx.fill(); }
      ctx.restore();
    }
    function lavaHex(t, b) {
      if (S.img.lava) ctx.drawImage(S.img.lava, 0, 0, 64, 68);
      else {
        hexPath(ctx, 0, 0, 64, 68); ctx.fillStyle = '#8a1f0a'; ctx.fill();
        hexPath(ctx, 6, 6, 52, 56); ctx.fillStyle = '#d4451a'; ctx.fill();
        for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? '#ff7a1a' : '#b8330f'; ctx.fillRect(12 + 36 * hash2(i * 7 + t.x), 14 + 36 * hash2(i * 11 + t.y), 9, 6); }
      }
      for (let i = 0; i < 3; i++) { const on = Math.floor(b * 3 + i + t.x) % 3 === 0; ctx.fillStyle = on ? '#ffe14a' : '#ff9a3c'; ctx.fillRect(14 + 34 * hash2(i * 5 + t.y), 20 + 30 * hash2(i * 9 + t.x), on ? 6 : 4, on ? 6 : 4); }
    }
    function drawHole(t) {
      const h = t.s.hole;
      if (!h) return;
      ctx.save(); ctx.translate(t.cx - 32, t.cy - 34);
      if (h === 'lava') lavaHex(t, performance.now() / 1000);
      else if (h === 'deep' || h === 'water') {
        const img = h === 'deep' ? S.img.deep : S.img.sea;
        if (img) ctx.drawImage(img, 0, 0, 64, 68);
        else { hexPath(ctx, 0, 0, 64, 68); ctx.fillStyle = h === 'deep' ? '#1d5f9e' : '#3f8fd0'; ctx.fill(); }
        if (h === 'deep') { hexPath(ctx, 0, 0, 64, 68); ctx.fillStyle = 'rgba(0,25,70,.35)'; ctx.fill(); }
      } else if (h === 'chasm') {
        hexPath(ctx, 0, 0, 64, 68); ctx.fillStyle = '#120d0a'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(32, 0); ctx.lineTo(64, 16); ctx.lineTo(64, 24); ctx.lineTo(32, 9); ctx.lineTo(0, 24); ctx.closePath();
        ctx.fillStyle = '#3b2a1c'; ctx.fill();
      }
      ctx.restore();
    }
    // tumbling pieces (tiles and units) that left their place
    let flyers = [];
    function fling(o, isTile, vx, vy, now, opts = {}) {
      flyers.push({ img: o.img, isTile, w: o.w, h: o.h, x: o.cx + o.s.dx, y: o.cy + o.s.dy, vx, vy, born: now,
        wx: (hash2(o.x * 13 + o.y * 7 + 1) - 0.5) * 22, wy: (hash2(o.x * 5 + o.y * 11 + 2) - 0.5) * 14, p0: hash2(o.x + o.y * 3) * 6.28,
        spin: (hash2(o.x * 3 + o.y) - 0.5) * 8, g: opts.g == null ? 900 : opts.g, grow: opts.grow || 0 });
      o.s.gone = true;
    }
    function drawFlyers(now, dt) {
      const bottom = (Math.min(vh, clip.b) - oy) / k; // the bottom of the visible board, in world units
      flyers = flyers.filter(f => {
        const a = now - f.born;
        f.vy += f.g * dt; f.x += f.vx * dt; f.y += f.vy * dt;
        const fx = Math.cos(f.p0 + f.wx * a), fy = Math.cos(f.p0 * 0.5 + f.wy * a), sc = 1 + f.grow * a;
        if (f.y > bottom + 120 || f.y < view.y0 - 600 || f.x < view.x0 - 300 || f.x > view.x1 + 300 || a > 6) return false;
        if (!f.img) return true;
        ctx.save();
        ctx.translate(f.x, f.y); ctx.rotate(f.spin * a); ctx.scale(sc * Math.max(0.05, Math.abs(fx)), sc * Math.max(0.05, Math.abs(fy)));
        ctx.drawImage(f.isTile && fx * fy < 0 ? back : f.img, -f.w / 2, -34, f.w, f.h);
        ctx.restore();
        return true;
      });
    }
    // everything stays on the part of the board you can see (never over the menus)
    const clipBoard = () => { screen(); ctx.beginPath(); ctx.rect(clip.l, clip.t, clip.r - clip.l, clip.b - clip.t); ctx.clip(); };
    function drawScene(now, dt, fx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ov.width, ov.height);
      ctx.save();
      clipBoard();
      ctx.fillStyle = S.bg; ctx.fillRect(clip.l, clip.t, clip.r - clip.l, clip.b - clip.t);
      world();
      const sh = fx && fx.shake ? fx.shake(now) : 0;
      const shx = sh ? Math.round(Math.sin(now * 83) * sh) : 0, shy = sh ? Math.round(Math.cos(now * 71) * sh * 0.6) : 0;
      ctx.translate(shx, shy);
      if (fx && fx.under) fx.under(now);
      for (const t of vTiles) drawHole(t);
      for (const t of vTiles) drawObj(t, true);
      if (fx && fx.mid) fx.mid(now);
      for (const u of vUnits.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx)) {
        if (u.tile && u.s.follow && u.tile.s !== u.s) { const a = u.tile.s, b = u.s; if (a.gone) b.gone = true; else if (!b.own) { b.dx = a.dx; b.dy = a.dy + UY; b.rot = a.rot; b.sx = a.sx; b.sy = a.sy; b.a = a.a; b.clipHome = a.clipHome; } }
        drawObj(u, false);
        if (fx && fx.onUnit) fx.onUnit(u, now);
      }
      if (!(fx && fx.noFlyers)) drawFlyers(now, dt);
      if (fx && fx.over) fx.over(now);
      ctx.restore();
    }
    // tiles under the scene's tiles, as one shape (keeps water effects on the map)
    function mapShape() {
      const shape = new Path2D();
      for (const o of vTiles) { const q = 16; shape.moveTo(o.cx, o.cy - 40); shape.lineTo(o.cx + 33, o.cy - 34 + q - 6); shape.lineTo(o.cx + 33, o.cy + 34 - q + 4); shape.lineTo(o.cx, o.cy + 38); shape.lineTo(o.cx - 33, o.cy + 34 - q + 4); shape.lineTo(o.cx - 33, o.cy - 34 + q - 6); shape.closePath(); }
      return shape;
    }
    const centroid = list => ({ x: list.reduce((s, u) => s + u.cx, 0) / list.length, y: list.reduce((s, u) => s + u.cy, 0) / list.length });
    // the tile nearest to a world point
    function nearTile(x, y) {
      const yi = Math.round((y - 34) / 52);
      let best = null, bd = Infinity;
      for (let yy = yi - 1; yy <= yi + 1; yy++) {
        const xi = Math.round((x - 32 - 32 * (((yy % 2) + 2) % 2)) / 64);
        for (let xx = xi - 1; xx <= xi + 1; xx++) { const t = at.get(xx + ',' + yy); if (!t) continue; const d = Math.hypot(t.cx - x, t.cy - y); if (d < bd) { bd = d; best = t; } }
      }
      return best;
    }

    // ---- hands in the game's style: black outline, the soldiers' skin, sleeves in my player colour ----
    const HAND = ['...KKKKKK..', '..KLLLLLLK.', '.KLLLLLLLLK', 'KKLLLLLLLLK', 'KLKLLLLLLSK', 'KLLKLLLLSSK', '.KLLLSSSSK.', '..KKKKKKK..', '..KBBBBBK..', '..KBDBBBK..'];
    const HAND_C = { K: '#000000', L: '#faf0b4', S: '#e6c882', B: pal.n, D: pal.d };
    function drawHand(x, y, grab, mirror, q) { // screen space
      const wd = HAND[0].length;
      const put = (i, j, c) => { ctx.fillStyle = HAND_C[c]; ctx.fillRect(Math.round(x + (mirror ? wd - 1 - i - wd / 2 : i - wd / 2) * q), Math.round(y + j * q), Math.ceil(q), Math.ceil(q)); };
      HAND.forEach((r, j) => { if (!grab || j > 0) [...r].forEach((c, i) => { if (c !== '.') put(i, grab ? j - 1 : j, c); }); });
      for (let j = HAND.length; j < HAND.length + Math.ceil(vh / q) + 2; j++) [...HAND[HAND.length - 1 - (j % 2)]].forEach((c, i) => { if (c !== '.') put(i, j - (grab ? 1 : 0), c); });
    }

    const E = {};
    // ---- flip the map: the map itself is the table ----
    E.flip = {
      start(now) {
        this.board = offscreen(); this.under = offscreen();
        this.t0 = now; this.out = false;
      },
      // the map as it stands, and its dirt underside, where they are on the screen now
      render(now) {
        ctx = this.board.getContext('2d'); drawScene(now, 0, { noFlyers: true }); ctx = main;
        const u = this.under.getContext('2d');
        u.setTransform(1, 0, 0, 1, 0, 0); u.clearRect(0, 0, ov.width, ov.height); u.save();
        u.setTransform(dpr, 0, 0, dpr, 0, 0); u.beginPath(); u.rect(clip.l, clip.t, clip.r - clip.l, clip.b - clip.t); u.clip();
        u.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
        u.fillStyle = '#4a3220'; for (const t of vTiles) { hexPath(u, t.cx - 35, t.cy - 37, 70, 74); u.fill(); }
        u.fillStyle = '#6b4a2b'; for (const t of vTiles) { hexPath(u, t.cx - 33, t.cy - 35, 66, 70); u.fill(); }
        const n = vTiles.length || 1;
        for (let i = 0; i < n * 2.2; i++) { const t = vTiles[Math.floor(hash2(i * 11 + 5) * n)]; if (!t) break; u.fillStyle = i % 3 ? '#5c3f24' : '#7a5733'; u.fillRect(t.cx - 24 + 48 * hash2(i * 19), t.cy - 24 + 48 * hash2(i * 23), 6, 3); }
        for (let i = 0; i < n * 0.6; i++) { const t = vTiles[Math.floor(hash2(i * 7 + 1) * n)], root = i % 4; if (!t) break; u.fillStyle = root ? '#3e2a19' : '#9a8b78'; u.fillRect(t.cx - 22 + 40 * hash2(i * 13), t.cy - 20 + 36 * hash2(i * 17), root ? 14 : 6, root ? 3 : 6); }
        u.restore();
      },
      draw(now, dt) {
        this.hx = (clip.l + clip.r) / 2; this.cy = (clip.t + clip.b) / 2; this.H = clip.b - clip.t; this.Wd = clip.r - clip.l;
        const t = now - this.t0, hx = this.hx, cy = this.cy;
        this.render(now);
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ov.width, ov.height);
        ctx.save(); clipBoard();
        ctx.fillStyle = S.bg; ctx.fillRect(clip.l, clip.t, clip.r - clip.l, clip.b - clip.t);
        // turns over its middle line: lifted while turning, back down upside down
        const u = clamp((t - 0.7) / 1.1, 0, 1), phi = ease(u) * Math.PI, c = Math.cos(phi);
        const lift = -0.22 * this.H * Math.sin(phi), tilt = 0.12 * Math.sin(phi);
        if (c < -0.05 && !this.out) { // upside down: everything falls off
          this.out = true;
          for (const o of vTiles.concat(vUnits)) {
            if (o.s.gone) continue;
            const ys = cy + lift + (oy + o.cy * k - cy) * c;
            fling(o, !!o.c, (hash2(o.x * 9 + o.y) - 0.5) * 260, 60 + 220 * hash2(o.y * 7 + o.x), now, { g: 1500 });
            flyers[flyers.length - 1].y = (ys - oy) / k;
          }
        }
        const slam = t > 1.8 ? Math.max(0, 1 - (t - 1.8) / 0.35) * 7 : 0;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (slam) ctx.translate(Math.sin(t * 80) * slam * dpr, Math.cos(t * 70) * slam * 0.6 * dpr);
        ctx.translate(hx * dpr, (cy + lift) * dpr); ctx.rotate(tilt); ctx.scale(1, c); ctx.translate(-hx * dpr, -cy * dpr);
        ctx.drawImage(c >= 0 ? this.board : this.under, 0, 0);
        ctx.restore();
        world(); drawFlyers(now, dt);
        // the hands: up from below to the bottom edge, ride it until the map passes upright, then let go
        screen();
        const q = Math.max(4, Math.min(9, 7 * k)), spread = Math.min(230 * k, this.Wd * 0.3);
        const edge = cy + lift + (clip.b - cy) * c;
        const hy = t < 0.7 ? vh + 160 - (vh + 160 - (clip.b + 6)) * ease(t / 0.6) : u < 0.45 ? edge + 6 : edge + 6 + (u - 0.45) * 1500;
        drawHand(hx - spread, hy, t > 0.55, false, q); drawHand(hx + spread, hy, t > 0.55, true, q);
        if (t > 1.3) {
          const kk = Math.min(1, (t - 1.3) / 0.25), s = 0.6 + 0.4 * kk + (kk < 1 ? 0.15 * Math.sin(kk * 9) : 0), fs = Math.max(28, Math.min(58, this.Wd / 9));
          ctx.save(); ctx.translate(hx, Math.max(clip.t, 0) + fs * 1.6); ctx.scale(s, s);
          ctx.font = `700 ${fs}px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = 8; ctx.strokeStyle = '#212529'; ctx.strokeText('(╯°□°)╯︵', 0, 0);
          ctx.fillStyle = '#ffd400'; ctx.fillText('(╯°□°)╯︵', 0, 0);
          ctx.restore();
        }
        ctx.restore();
        return t > 3.2 && !flyers.length;
      },
    };

    // ---- UFOs ----
    function tour() { // my units in a nearest-neighbour tour, starting at the left
      const m = mine().slice(), out = [m.sort((a, b) => a.cx - b.cx).shift()];
      while (m.length) { const l = out[out.length - 1]; m.sort((a, b) => Math.hypot(a.cx - l.cx, a.cy - l.cy) - Math.hypot(b.cx - l.cx, b.cy - l.cy)); out.push(m.shift()); }
      return out;
    }
    const takesTile = u => hash2(u.x * 31 + u.y * 17) < 0.35 && u.tile;
    function liftTile(u, f) { const ts = u.tile.s; ts.dy = -110 * f * f; ts.sx = ts.sy = 1 - 0.8 * f; ts.rot = f * 2; if (f >= 1) ts.gone = true; }
    const enter = (u, e, H2) => ({ x: view.x0 - 100 + (u.cx - view.x0 + 100) * e, y: view.y0 + 40 + (u.cy - H2 - view.y0 - 40) * e });
    const leave = (last, e, H2) => ({ x: last.cx + (view.x1 + 180 - last.cx) * e * e, y: last.cy - H2 + (view.y0 - 90 - last.cy + H2) * e * e, zip: e });
    // a little green alien in a glass bubble, waving while it beams
    function lookAlien(x, y, t, p) {
      pdisc(x, y - 18, 39, 33, '#212529'); pdisc(x, y - 18, 36, 30, '#c9f3ff');
      pdisc(x, y - 18, 12, 15, '#2e7d32'); pdisc(x, y - 18, 9, 12, '#5ad65a');
      px(x - 9, y - 24, 6, 9, '#111'); px(x + 3, y - 24, 6, 9, '#111'); px(x - 6, y - 24, 3, 3, '#fff'); px(x + 6, y - 24, 3, 3, '#fff');
      px(x - 3, y - 9, 6, 3, '#1b5e20');
      px(x - 3, y - 39, 3, 9, '#2e7d32'); px(x - 6, y - 42, 6, 3, '#5ad65a'); px(x + 3, y - 39, 3, 9, '#2e7d32'); px(x + 3, y - 42, 6, 3, '#5ad65a');
      const wave = p && p.beam != null ? Math.round(Math.sin(t * 16) * 2) * P : 0;
      px(x + 15, y - 21 + wave, 6, 6, '#5ad65a'); px(x + 12, y - 15, 6, 6, '#2e7d32');
      px(x - 21, y - 34, 6, 9, '#ffffff');
      pdisc(x, y + 6, 66, 15, '#212529'); pdisc(x, y + 6, 63, 12, '#7b3fe4'); pdisc(x, y + 9, 63, 6, '#5a2bb0');
      for (let i = -2; i <= 2; i++) px(x + i * 24 - 3, y + 6, 6, 3, Math.floor(t * 10 + i) % 2 ? '#ffd400' : '#ff7ab8');
    }
    E.ufo = {
      start(now) {
        this.t0 = now; this.legs = []; let tt = 0.6;
        const list = tour(), f = this.f = Math.min(1, 9 / (list.length * 0.67));
        for (const u of list) { this.legs.push({ u, at: tt }); tt += (0.45 + 0.22) * f; }
        this.endAt = tt;
      },
      pos(t) {
        const L = this.legs, hover = 0.45 * this.f, H2 = 120;
        if (t < 0.6) return enter(L[0].u, ease(t / 0.6), H2);
        for (let i = 0; i < L.length; i++) {
          const l = L[i], u = l.u;
          if (t < l.at + hover) return { x: u.cx, y: u.cy - H2, beam: (t - l.at) / hover, u };
          const nx = L[i + 1];
          if (nx && t < nx.at) { const e = ease((t - l.at - hover) / (0.22 * this.f)); return { x: u.cx + (nx.u.cx - u.cx) * e, y: u.cy - H2 + (nx.u.cy - u.cy) * e }; }
        }
        return leave(L[L.length - 1].u, Math.min(1, (t - this.endAt) / 0.5), H2);
      },
      draw(now, dt) {
        const t = now - this.t0, p = this.pos(t);
        for (const l of this.legs) {
          const q = (t - l.at) / (0.45 * this.f), u = l.u;
          if (q <= 0) continue;
          const e = Math.min(1, q);
          u.s.own = true; u.s.dy = UY - 114 * e * e; u.s.sx = u.s.sy = 1 - 0.75 * e; u.s.rot = Math.sin(t * 14 + l.at) * 0.25 * e;
          if (e >= 1) u.s.gone = true;
          if (takesTile(u)) liftTile(u, clamp((q - 0.3) / 0.7, 0, 1));
        }
        drawScene(now, dt, {
          over: () => {
            if (p.beam != null && p.beam < 1) {
              const gy = p.u.cy + 24, top = p.y + 14;
              ctx.fillStyle = 'rgba(120,255,140,0.30)';
              ctx.beginPath(); ctx.moveTo(p.x - 16, top); ctx.lineTo(p.x + 16, top); ctx.lineTo(p.x + 40, gy); ctx.lineTo(p.x - 40, gy); ctx.closePath(); ctx.fill();
              for (let y = gy - ((t * 120) % 12); y > top; y -= 12) { const f = (y - top) / (gy - top); px(p.x - 16 - 24 * f, y, 32 + 48 * f, 2, 'rgba(210,255,210,0.55)'); }
            }
            if (p.zip) for (let i = 0; i < 4; i++) px(p.x - 70 - i * 30 - 40 * p.zip, p.y - 6 + i * 4, 40, P, '#9aa3ad');
            lookAlien(p.x, p.y + Math.sin(t * 6) * 3, t, p);
          },
        });
        return t > this.endAt + 0.6;
      },
    };
    const CLAW = 0.7;
    E.claw = {
      start(now) {
        this.t0 = now; this.legs = []; let tt = 0.6;
        const list = tour().map(u => ({ u, drop: u.heavy && hash2(u.x * 13 + u.y * 29) < 0.75 }));
        const total = list.reduce((a, l) => a + 0.15 + (l.drop ? 1.7 : 0.75) * CLAW, 0);
        const f = this.f = Math.min(1, 10 / total), C = this.C = CLAW * f;
        for (const l of list) { this.legs.push({ u: l.u, at: tt, drop: l.drop }); tt += (0.15 + (l.drop ? 1.7 : 0.75) * CLAW) * f; }
        this.endAt = tt;
      },
      grab(a, drop) {
        if (!drop || a >= 0.95) { const b = drop ? a - 0.95 : a; return { len: b < 0.3 ? b / 0.3 : b < 0.4 ? 1 : Math.max(0, 1 - (b - 0.4) / 0.35), closed: b >= 0.3, lift: b < 0.4 ? 0 : Math.min(1, (b - 0.4) / 0.35) }; }
        if (a < 0.4) return { len: a < 0.3 ? a / 0.3 : 1, closed: a >= 0.3, lift: 0 };
        if (a < 0.55) { const l = (a - 0.4) / 0.35; return { len: 1 - l, closed: true, lift: l }; }
        const fall = a - 0.55;
        return { len: Math.max(0, 1 - (0.15 + fall) / 0.35), closed: false, lift: 0, drop: 0.43 * Math.max(0, 1 - (fall / 0.2) ** 2), bounce: fall > 0.2 && fall < 0.4 ? Math.sin((fall - 0.2) / 0.2 * Math.PI) * 10 : 0 };
      },
      pos(t) {
        const L = this.legs, H2 = 120;
        if (t < 0.6) return enter(L[0].u, ease(t / 0.6), H2);
        for (let i = 0; i < L.length; i++) {
          const l = L[i], u = l.u, dur = (l.drop ? 1.7 : 0.75) * this.C;
          if (t < l.at + dur) return { x: u.cx, y: u.cy - H2, leg: l, a: t - l.at };
          const nx = L[i + 1];
          if (nx && t < nx.at) { const e = ease((t - l.at - dur) / (0.15 * this.f)); return { x: u.cx + (nx.u.cx - u.cx) * e, y: u.cy - H2 + (nx.u.cy - u.cy) * e }; }
        }
        return leave(L[L.length - 1].u, Math.min(1, (t - this.endAt) / 0.5), H2);
      },
      draw(now, dt) {
        const t = now - this.t0, p = this.pos(t), sy = p.y + Math.sin(t * 6) * 2;
        let claw = { len: 0, closed: false };
        for (const l of this.legs) {
          const a = (t - l.at) / this.C, u = l.u, s = u.s;
          if (a <= 0) continue;
          s.own = true;
          if (a >= (l.drop ? 1.7 : 0.75)) { s.gone = true; if (takesTile(u)) u.tile.s.gone = true; continue; }
          const g = this.grab(a, l.drop), reach = u.cy - 20 - (sy + 14);
          if (p.leg === l) claw = g;
          if (g.drop != null) { s.dy = UY - reach * g.drop * 0.9 - g.bounce; s.rot = 0; s.sx = s.sy = 1; }
          else { s.dy = UY - reach * g.lift * 0.95; s.rot = Math.sin(t * 10) * 0.35 * g.lift; s.sx = s.sy = 1 - 0.5 * Math.max(0, g.lift - 0.7) / 0.3; }
          if (takesTile(u) && !g.drop && g.lift > 0) liftTile(u, g.lift * 0.9);
        }
        drawScene(now, dt, {
          over: () => {
            if (p.zip) for (let i = 0; i < 4; i++) px(p.x - 70 - i * 30 - 40 * p.zip, p.y - 6 + i * 4, 40, P, '#c9a227');
            const top = sy + 14, tipY = p.leg ? top + (p.leg.u.cy - 20 - top) * claw.len : top;
            px(p.x - 1, top, 3, tipY - top, '#4a4a4a');
            px(p.x - 9, tipY - 6, 18, 9, '#212529'); px(p.x - 6, tipY - 3, 12, 3, '#c9c9c9');
            const o = claw.closed ? 3 : 9;
            for (const s2 of [-1, 0, 1]) { px(p.x + s2 * o - 2, tipY + 3, 4, 12, '#212529'); px(p.x + s2 * (o + 3) - 2, tipY + 12, 4, 6, '#212529'); }
            pdisc(p.x, sy - 8, 33, 24, '#212529'); pdisc(p.x, sy - 8, 30, 21, '#ffb3d9'); px(p.x - 15, sy - 21, 6, 9, '#fff');
            px(p.x - 6, sy - 24, 12, 6, '#ff4fa3');
            pdisc(p.x, sy + 4, 78, 18, '#212529'); pdisc(p.x, sy + 4, 75, 15, '#ffd23f'); pdisc(p.x, sy + 9, 75, 6, '#e0a800');
            for (let i = -3; i <= 3; i++) px(p.x + i * 20 - 3, sy + 3, 6, 4, Math.floor(t * 9 + i) % 3 ? '#ff4fa3' : '#ffffff');
          },
        });
        return t > this.endAt + 0.6;
      },
    };

    // ---- maelstrom on the hex grid: one per group of ships ----
    const toCube = (x, y) => ({ q: x - (y - (y & 1)) / 2, r: y });
    const toOff = (q, r) => ({ x: q + (r - (r & 1)) / 2, y: r });
    const HEXDIR = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const cubeDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
    const center = (x, y) => ({ cx: 64 * x + 32 * (((y % 2) + 2) % 2) + 32, cy: 52 * y + 34 });
    function hexRing(cx, cy, n) {
      if (n === 0) return [{ x: cx, y: cy }];
      const c = toCube(cx, cy); let q = c.q + HEXDIR[4][0] * n, r = c.r + HEXDIR[4][1] * n;
      const out = [];
      for (let side = 0; side < 6; side++) for (let i = 0; i < n; i++) { out.push(toOff(q, r)); q += HEXDIR[side][0]; r += HEXDIR[side][1]; }
      return out;
    }
    E.maelstrom = {
      start(now) {
        const m = mine(); this.t0 = now; this.whirls = [];
        const seaIn = (t, N) => { let n = 0, all = 0; for (let q = 0; q <= N; q++) for (const p of hexRing(t.x, t.y, q)) { all++; const o = at.get(p.x + ',' + p.y); if (o && o.sea) n++; } return n / all; };
        const hd = (a, b) => cubeDist(toCube(a.x, a.y), toCube(b.x, b.y));
        // 1. the fleet in groups: ships within 7 tiles of each other belong together
        const groups = [], done = new Set();
        for (const u of m) {
          if (done.has(u)) continue;
          const g = [u]; done.add(u);
          for (let i = 0; i < g.length; i++) for (const o of m) if (!done.has(o) && hd(g[i], o) <= 7) { done.add(o); g.push(o); }
          groups.push(g);
        }
        groups.sort((a, b) => b.length - a.length);
        const seaTiles = vTiles.filter(t => t.sea);
        // 2. one maelstrom per group, biggest first; later ones keep clear of earlier ones
        for (const g of groups) {
          const c = centroid(g);
          const mid = nearTile(c.x, c.y) || g[0].tile;
          const minN = g.length < 4 ? 2 : 3;
          const room = t => Math.min(6, ...this.whirls.map(w2 => hd(t, w2.ct) - w2.N - 2));
          let best = null;
          for (const t of seaTiles) {
            if (hd(t, mid) > 6 || room(t) < minN) continue;
            const score = seaIn(t, minN) * 1000 - Math.hypot(t.cx - c.x, t.cy - c.y);
            if (!best || score > best.score) best = { t, score };
          }
          if (!best) { // no room of its own: these ships join the nearest maelstrom
            if (!this.whirls.length) continue;
            const w2 = this.whirls.reduce((b, x) => (hd(x.ct, mid) < hd(b.ct, mid) ? x : b), this.whirls[0]);
            w2.ships.push(...g); continue;
          }
          const ct = best.t, dists = g.map(u => hd(u, ct)).sort((a, b) => a - b);
          let N = Math.max(minN, Math.min(room(ct), dists[Math.floor(dists.length * 0.8)] || minN));
          while (N > minN && seaIn(ct, N) < 0.8) N--;
          const wh = { ct, N, D: 18 * N, ships: g.slice(), rings: [], flow: 0, ph: hash2(ct.x * 31 + ct.y) };
          for (let q = 0; q <= N; q++) wh.rings.push(hexRing(ct.x, ct.y, q).map(p => Object.assign(center(p.x, p.y), p)));
          for (const t of tiles) if (Math.abs(t.y - ct.y) <= N && hd(t, ct) <= N) { t.s.gone = true; t.s.hole = null; }
          this.whirls.push(wh);
        }
        // 3. each ship starts on its maelstrom's rings (or sails in from outside them)
        let i = 0;
        for (const wh of this.whirls) for (const u of wh.ships) {
          const s = u.s, d = hd(u, wh.ct), k0 = Math.min(wh.N, Math.max(1, d)), ring = wh.rings[k0];
          let idx = ring.findIndex(p => p.x === u.x && p.y === u.y); if (idx < 0) idx = Math.floor(hash2(i * 7) * ring.length);
          s.w = wh; s.own = true; s.follow = false; s.k0 = k0; s.a0 = idx / ring.length; s.out = d > wh.N ? { x: u.cx, y: u.cy } : null;
          const j = wh.ships.indexOf(u);
          s.go = 0.6 + j * Math.min(0.25, 5 / wh.ships.length); s.dur = 3.0 + hash2(i * 3) * 1.2 + (d > wh.N ? 1 : 0); s.turns = 1.2 + hash2(i * 13) * 0.6;
          i++;
        }
        this.endAt = Math.max(2, ...m.filter(u => u.s.w).map(u => u.s.go + u.s.dur)) + 2;
      },
      depth(wh, kf) { return wh.D * (1 - kf / wh.N); },
      onRing(wh, n, a) {
        const ring = wh.rings[n], len = ring.length;
        if (len === 1) return { x: ring[0].cx, y: ring[0].cy + this.depth(wh, 0) };
        const s = ((a % 1) + 1) % 1 * len, i = Math.floor(s), f = s - i, p = ring[i], q = ring[(i + 1) % len];
        return { x: p.cx + (q.cx - p.cx) * f, y: p.cy + (q.cy - p.cy) * f + this.depth(wh, n) };
      },
      draw(now, dt) {
        const t = now - this.t0, open = ease(clamp(t / 0.8, 0, 1));
        for (const wh of this.whirls) wh.flow += dt * open;
        for (const u of mine()) {
          const s = u.s, wh = s.w; if (s.gone || !wh) continue;
          const N = wh.N, q = (t - s.go) / s.dur;
          if (q <= 0) { s.dy = UY; continue; }
          if (q >= 1) { s.gone = true; continue; }
          const e = q * q * (3 - 2 * q), kf = s.k0 * (1 - e), a = s.a0 + s.turns * e;
          const k1 = Math.floor(kf), k2 = Math.min(N, k1 + 1), fr = kf - k1;
          const p1 = this.onRing(wh, k1, a), p2 = this.onRing(wh, k2, a), p = { x: p1.x + (p2.x - p1.x) * fr, y: p1.y + (p2.y - p1.y) * fr };
          const q1 = this.onRing(wh, k1, a + 0.01), q2 = this.onRing(wh, k2, a + 0.01), qq = { x: q1.x + (q2.x - q1.x) * fr, y: q1.y + (q2.y - q1.y) * fr };
          if (s.out && e < 0.25) { const b = ease(e / 0.25); p.x = s.out.x + (p.x - s.out.x) * b; p.y = s.out.y + (p.y - s.out.y) * b; }
          s.dx = p.x - u.cx; s.dy = p.y - u.cy + UY;
          s.rot = Math.atan2(qq.y - p.y, Math.abs(qq.x - p.x) + 0.001) * 0.4;
          const g = kf / N; s.sx = (qq.x < p.x ? -1 : 1) * (0.5 + 0.5 * g); s.sy = 0.5 + 0.5 * g; s.dark = 0.5 * (1 - g);
          if (q > 0.92) s.a = (1 - q) / 0.08;
        }
        drawScene(now, dt, { mid: () => { for (const wh of this.whirls) this.drawWhirl(wh, open); } });
        return t > this.endAt;
      },
      drawWhirl(wh, open) {
        const N = wh.N, shade = n => 0.55 * (1 - n / N), seaImg = S.img.sea;
        for (let n = 0; n <= N; n++) for (const c of wh.rings[n]) {
          if (!at.get(c.x + ',' + c.y)) continue;
          ctx.save(); ctx.translate(c.cx, c.cy);
          hexPath(ctx, -33, -35, 66, 70); ctx.fillStyle = ['#020a14', '#06203f', '#0c3366', '#14467f'][n] || '#14467f'; ctx.fill(); ctx.restore();
        }
        const eye = wh.rings[0][0], ey = eye.cy + this.depth(wh, 0) * open;
        ctx.save(); ctx.translate(eye.cx, ey); ctx.scale(0.6, 0.6);
        hexPath(ctx, -32, -34, 64, 68); ctx.fillStyle = '#020a14'; ctx.fill(); ctx.restore();
        for (let n = 1; n <= N; n++) {
          const sc = (0.6 + 0.4 * n / N), dep = this.depth(wh, n) * open;
          for (const c of wh.rings[n]) {
            if (!at.get(c.x + ',' + c.y)) continue;
            ctx.save(); ctx.translate(c.cx, c.cy + dep + 8 * (1 - n / N) * open); ctx.scale(sc, sc);
            hexPath(ctx, -32, -34, 64, 68); ctx.fillStyle = ['#06203f', '#0c3366', '#14467f'][Math.min(2, n - 1)]; ctx.fill(); ctx.restore();
          }
          const len = wh.rings[n].length, sp = 0.07 * (N + 1 - n) * (N + 1 - n) / N;
          for (let i = 0; i < len; i++) {
            const p = this.onRing(wh, n, i / len + wh.flow * sp + wh.ph);
            const y = p.y - this.depth(wh, n) + this.depth(wh, n) * open;
            ctx.save(); ctx.translate(p.x, y); ctx.scale(sc, sc);
            if (seaImg) ctx.drawImage(seaImg, -32, -34, 64, 68);
            else { hexPath(ctx, -32, -34, 64, 68); ctx.fillStyle = '#3f8fd0'; ctx.fill(); }
            hexPath(ctx, -32, -34, 64, 68); ctx.fillStyle = `rgba(0,20,60,${shade(n).toFixed(3)})`; ctx.fill();
            ctx.restore();
          }
          for (let i = 0; i < len * 2; i++) {
            const p = this.onRing(wh, n, i / (len * 2) + wh.flow * sp * 1.15 + 0.02 + wh.ph);
            ctx.globalAlpha = 0.3 + 0.4 * n / N; px(p.x - 6, p.y - this.depth(wh, n) + this.depth(wh, n) * open - 10, 12, P, '#e8f6ff'); ctx.globalAlpha = 1;
          }
        }
      },
    };

    // ---- earthquake: from the mountains, the ground swallows the tiles in place ----
    E.quake = {
      start(now) {
        this.t0 = now; this.cracks = []; this.puffs = [];
        const mts = vTiles.filter(t => t.mount);
        this.mts = mts;
        mine().forEach((u, i) => {
          const m = mts.slice().sort((a, b) => Math.hypot(a.cx - u.cx, a.cy - u.cy) - Math.hypot(b.cx - u.cx, b.cy - u.cy))[0];
          const n = Math.max(2, Math.round(Math.hypot(u.cx - m.cx, u.cy - m.cy) / 20)), t0 = 0.6 + i * Math.min(0.1, 3 / Math.max(1, mine().length));
          const pts = [];
          for (let q = 0; q <= n; q++) {
            const f = q / n, j = q && q < n ? (hash2(i * 31 + q * 7) - 0.5) * 22 : 0;
            const nx = -(u.cy - m.cy), ny = u.cx - m.cx, nl = Math.hypot(nx, ny) || 1;
            pts.push({ x: m.cx + (u.cx - m.cx) * f + nx / nl * j, y: m.cy + (u.cy - m.cy) * f + ny / nl * j, t: t0 + q * 0.06 });
          }
          this.cracks.push(pts);
        });
        for (const t of vTiles) t.s.sink = Infinity;
        for (const c of this.cracks) for (const p of c) {
          const yi = Math.round((p.y - 34) / 52);
          for (let yy = yi - 1; yy <= yi + 1; yy++) for (let xx = Math.round((p.x - 64) / 64) - 1; xx <= Math.round(p.x / 64) + 1; xx++) {
            const t = at.get(xx + ',' + yy);
            if (t && Math.hypot(p.x - t.cx, p.y - t.cy) < 24) t.s.sink = Math.min(t.s.sink, p.t + 0.25);
          }
        }
        // the cracks as pixels: walk each fault on the pixel grid, wobble sideways, a few short side cracks
        this.cells = [];
        this.cracks.forEach((c, ci) => {
          for (let q = 1; q < c.length; q++) {
            const a = c[q - 1], b = c[q], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / P));
            for (let i = 0; i < n; i++) {
              const f = i / n, x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, j = hash2(ci * 997 + q * 31 + i);
              const cell = { x: Math.round(x / P) * P, y: Math.round(y / P) * P + (j < 0.2 ? -P : j > 0.8 ? P : 0), t: a.t + (b.t - a.t) * f };
              cell.tile = nearTile(cell.x, cell.y); if (!cell.tile) continue;
              this.cells.push(cell);
              if (hash2(ci * 131 + q * 17 + i) < 0.05) for (let r = 1; r <= 3; r++) {
                const d = hash2(ci + q + i) < 0.5 ? -1 : 1, sc = { x: cell.x + r * P, y: cell.y + d * r * P, t: cell.t + r * 0.03 };
                sc.tile = cell.tile; sc.side = true; this.cells.push(sc);
              }
            }
          }
        });
        const sinks = vTiles.filter(t => isFinite(t.s.sink)).map(t => t.s.sink);
        this.end = (sinks.length ? Math.max(...sinks) : 1) + 1.3;
      },
      draw(now, dt) {
        const t = now - this.t0;
        for (const m of this.mts) {
          if (isFinite(m.s.sink) && t > m.s.sink) continue;
          const q = t < 0.6 ? t / 0.6 : 1;
          m.s.dx = Math.round(Math.sin(t * 60 + m.x) * 2 * q); m.s.dy = Math.round(Math.cos(t * 47 + m.y) * q);
        }
        for (const o of vTiles) {
          const s = o.s, u = t - s.sink;
          if (!(u >= 0) || s.gone) continue;
          if (!s.hole) { s.hole = 'chasm'; s.clipHome = true; this.puffs.push({ x: o.cx - 10, y: o.cy - 8, t }, { x: o.cx + 12, y: o.cy - 4, t: t + 0.08 }); }
          const e = ease(Math.min(1, u / 1.0));
          s.dx = 0; s.dy = 70 * e; s.dark = 0.85 * e; s.rot = (hash2(o.x * 3 + o.y * 5) - 0.5) * 0.15 * e;
          if (u > 0.55) s.hole = 'lava';
          if (u > 1.05) s.gone = true;
        }
        drawScene(now, dt, {
          shake: () => (t < this.end - 0.5 ? 1.5 + 2.5 * Math.abs(Math.sin(t * 2.6)) : 0),
          mid: () => {
            for (const c of this.cells) {
              if (c.t > t) continue;
              const hot = t - c.tile.s.sink > 0.55;
              if (hot) { ctx.fillStyle = (Math.floor(c.x / P + c.y / P + t * 6) % 3) ? '#ff7a1a' : '#ffd23f'; ctx.fillRect(c.x, c.y, P, P); continue; }
              ctx.fillStyle = '#6b4a2b'; ctx.fillRect(c.x, c.y - P, P, P);
              ctx.fillStyle = c.side ? '#2b1d12' : '#140d08'; ctx.fillRect(c.x, c.y, P, P);
            }
          },
          over: () => {
            this.puffs = this.puffs.filter(p => {
              const a = t - p.t; if (a < 0) return true; if (a > 0.7) return false;
              const r = 5 + a * 12;
              pdisc(p.x, p.y - a * 40, r, r * 0.85, a < 0.35 ? '#d8d4cc' : '#b9b4ab'); pdisc(p.x - r * 0.3, p.y - a * 40 - r * 0.3, r * 0.45, r * 0.4, '#efece6');
              return true;
            });
          },
        });
        return t > this.end;
      },
    };

    // ---- white flag, in the game's capture-flag shape: everyone waves, nobody leaves ----
    const FLAG_L = ['KKKKK', 'KDMML', 'KDMML', 'KDMML', 'KKKKK'];
    const FLAG_R = ['KKKKKK', 'MLLLLK', 'LLLLLK', 'LLLLDK', 'KKKKKK'];
    const FLAG_C = { K: '#000000', D: '#bbb4b4', M: '#e9e0e0', L: '#f7f3f3' };
    function drawFlag(x, y, t, swing) {
      const q = 2, wave = Math.floor(t * 8) % 2, len = 30 * q;
      ctx.save();
      ctx.translate(x, y + len); ctx.rotate(swing); ctx.translate(0, -len);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, q, len);
      const part = (rows, ox2, oy2) => rows.forEach((r, j) => [...r].forEach((c, i) => { if (c !== '.') { ctx.fillStyle = FLAG_C[c]; ctx.fillRect((ox2 + i) * q, (oy2 + j) * q, q, q); } }));
      part(FLAG_L, 0, wave); part(FLAG_R, 5, 1 - wave);
      ctx.restore();
    }
    E.flag = {
      start(now) { this.t0 = now; this.m = new Map(mine().map((u, i) => [u, { up: i * Math.min(0.06, 2 / Math.max(1, mine().length)), ph: hash2(u.x * 7 + u.y) * 6 }])); },
      draw(now, dt) {
        const t = now - this.t0;
        for (const [u, m] of this.m) { const s = u.s; s.own = true; s.dy = UY - (t > m.up + 0.3 ? Math.abs(Math.sin(t * 7 + m.ph)) * 5 : 0); }
        drawScene(now, dt, {
          onUnit: (u) => {
            const m = this.m.get(u); if (!m) return;
            const q = clamp((t - m.up) / 0.3, 0, 1); if (!q) return;
            const x = u.cx + u.s.dx + 14, top = u.cy + u.s.dy - 32 + (1 - q) * 40;
            const swing = q < 1 ? 0 : Math.sin(t * 9 + m.ph) * 0.45;
            ctx.save(); ctx.beginPath(); ctx.rect(view.x0 - 200, view.y0 - 400, view.x1 - view.x0 + 400, u.cy + u.s.dy + 32 - (view.y0 - 400)); ctx.clip();
            drawFlag(Math.round(x), Math.round(top), t + u.i * 0.3, swing);
            ctx.restore();
          },
        });
        return t > 5;
      },
    };

    // ---- tsunami: from the sea side; only my units are washed away; the water stays ----
    const WAVES = [
      { at: 0.2, dur: 2.6, reach: 1.0, A: 22, f: 0.021, sp: 2.0, wd: 26, col: '#174a85', foam: 1.0 },
      { at: 1.1, dur: 2.2, reach: 0.78, A: 34, f: 0.013, sp: -1.4, wd: 18, col: '#1f5fa8', foam: 0.75 },
      { at: 1.9, dur: 1.8, reach: 0.55, A: 14, f: 0.034, sp: 3.0, wd: 12, col: '#2f86d6', foam: 0.5 },
    ];
    E.tsunami = {
      // works in "s" = dir * x, so the waves always run towards growing s
      start(now) {
        const dir = this.dir = S.seaSide || 1;
        this.t0 = now; this.spray = [];
        const sea = tiles.filter(t => t.sea).map(t => dir * t.cx), all = tiles.map(t => dir * t.cx);
        const vLo = dir > 0 ? view.x0 : -view.x1, vHi = dir > 0 ? view.x1 : -view.x0;
        this.x0 = Math.max(Math.min(...sea), vLo - 40);
        this.x1 = Math.min(Math.max(...all) + 60, vHi + 60);
        if (this.x1 - this.x0 < 200) this.x1 = this.x0 + 200;
        this.shape = mapShape();
      },
      crest(wv, y, t) {
        const u = (t - wv.at) / wv.dur; if (u < 0 || u > 1.15) return null;
        const base = this.x0 + (this.x1 - this.x0) * wv.reach * ease(Math.min(1, u));
        return base + wv.A * Math.sin(y * wv.f + t * wv.sp) + wv.A * 0.4 * Math.sin(y * wv.f * 2.7 - t * wv.sp * 1.3);
      },
      flood(y, t) {
        const wv = WAVES[0], u = (t - wv.at) / wv.dur;
        if (u <= 0) return this.x0;
        const full = this.x0 + (this.x1 - this.x0) * ease(Math.min(1, u)) - 30;
        const bk = clamp((t - wv.at - wv.dur) / 1.2, 0, 1), settle = this.x0 + (this.x1 - this.x0) * 0.6;
        return full + (settle - full) * ease(bk) + 10 * Math.sin(y * 0.03 + t * 1.5);
      },
      draw(now, dt) {
        const t = now - this.t0, w0 = WAVES[0], dir = this.dir;
        const span = (a, wd, y, h, col) => px(dir > 0 ? a : -(a + wd), y, wd, h, col);
        for (const u of mine()) {
          const s = u.s; if (s.gone) continue;
          const cx = this.crest(w0, u.cy, t);
          if (s.cap == null && cx != null && cx > dir * u.cx - 10) { s.cap = t; s.own = true; }
          if (s.cap != null) {
            const a = t - s.cap;
            s.dx = dir * Math.min(a, 0.9) * 300; s.dy = UY - 14 * Math.sin(a * 9) - 10 * a; s.rot = Math.sin(a * 7 + u.x) * 0.6; s.a = 1 - clamp((a - 0.55) / 0.4, 0, 1);
            if (a > 1) s.gone = true;
          }
        }
        for (const u of S.others()) { // the others brace: wobble and get pushed a bit, then stand again
          const s = u.s; let q = 0, push = 0;
          WAVES.forEach((wv, wi) => {
            const c = this.crest(wv, u.cy, t);
            if (c != null && c > dir * u.cx - 10 && s['hit' + wi] == null) s['hit' + wi] = t;
            if (s['hit' + wi] != null) { const a = t - s['hit' + wi], d = Math.max(0, 1 - a / 0.9) * (1 - wi * 0.3); q += d * Math.sin(a * 26); push += d; }
          });
          s.own = true; s.dx = dir * (q * 3 + push * 5); s.dy = UY - Math.abs(q) * 2; s.rot = dir * q * 0.12;
        }
        for (const o of vTiles) if (!o.sea) { const c = this.crest(w0, o.cy, t); o.s.dark = c != null && c > dir * o.cx ? 0.2 * Math.max(0, 1 - (c - dir * o.cx) / 380) : 0; }
        const ym = (view.y0 + view.y1) / 2, c0 = this.crest(w0, ym, t);
        if (c0 != null && c0 < this.x1 && Math.random() < 0.8) this.spray.push({ s: c0 + 10, y: view.y0 + Math.random() * (view.y1 - view.y0), vx: 80 + Math.random() * 160, vy: -120 - Math.random() * 160, t });
        drawScene(now, dt, {
          over: () => {
            ctx.save();
            screen(); ctx.beginPath(); ctx.rect(clip.l, clip.t, clip.r - clip.l, clip.b - clip.t); ctx.clip(); // only on the visible board
            world(); ctx.clip(this.shape);
            for (let y = Math.floor((view.y0 - 10) / P) * P; y < view.y1 + 10; y += P * 2) {
              const fx = this.flood(y, t);
              if (fx <= this.x0) continue;
              ctx.globalAlpha = 0.3; span(this.x0 - 40, fx - this.x0 + 40, y, P * 2, '#4aa3df');
              ctx.globalAlpha = 0.6;
              if ((Math.floor(y / (P * 2)) + Math.floor(t * 4)) % 9 === 0) span(this.x0 + ((y * 37 + t * 40) % Math.max(1, fx - this.x0)), 18, y, P, '#d9f1ff');
              span(fx - P * 2, P * 2, y, P * 2, '#ffffff');
            }
            for (const wv of WAVES) {
              for (let y = Math.floor((view.y0 - 10) / P) * P; y < view.y1 + 10; y += P * 2) {
                const cx = this.crest(wv, y, t); if (cx == null) continue;
                const fade = (t - wv.at) / wv.dur > 1 ? 1 - ((t - wv.at) / wv.dur - 1) / 0.15 : 1;
                ctx.globalAlpha = 0.6 * fade; span(cx - wv.wd - 40, 40, y, P * 2, '#2f86d6');
                ctx.globalAlpha = 0.75 * fade; span(cx - wv.wd, wv.wd, y, P * 2, wv.col);
                ctx.globalAlpha = 0.9 * fade * wv.foam;
                if ((Math.floor(y / (P * 2)) + Math.floor(t * 12)) % 3) span(cx - 4, 8 + 6 * Math.sin(y * 0.2 + t * 14), y, P * 2, '#ffffff');
              }
            }
            ctx.globalAlpha = 1;
            this.spray = this.spray.filter(p => {
              const a = t - p.t; if (a > 0.5) return false;
              const s = p.s + p.vx * a;
              px(dir > 0 ? s : -s - P * 2, p.y + p.vy * a + 500 * a * a, P * 2, P * 2, a < 0.25 ? '#ffffff' : '#bfe6ff');
              return true;
            });
            ctx.restore();
          },
        });
        return t > 5.2;
      },
    };

    // ---- volcano: the mountain nearest your army grows a wide cone with a lava lake ----
    function rockTrap(cx, yTop, yBot, wTop, wBot, lit, shade) {
      for (let y = Math.round(yTop / P) * P; y < yBot; y += P) {
        const f = (y - yTop) / Math.max(1, yBot - yTop), half = wTop + (wBot - wTop) * f;
        px(cx - half - P, y, P, P, '#000'); px(cx + half, y, P, P, '#000');
        px(cx - half, y, half, P, lit); px(cx, y, half, P, shade);
      }
      px(cx - wTop - P, yTop - P, (wTop + P) * 2, P, '#000');
    }
    const lavaPx = (x, y, t) => ((Math.floor(x / P) + Math.floor(y / P) + Math.floor(t * 8)) % 3 ? '#ff7a1a' : '#ffd23f');
    function cone(cx, cy, q, t, erupt) {
      const h = 24 * q;
      if (q <= 0.05) return { x: cx, y: cy };
      rockTrap(cx, cy + 14 - h, cy + 18, 22, 31, '#6f6157', '#4d423b');
      const top = cy + 14 - h;
      pdisc(cx, top + 4, 21, 6, '#000'); pdisc(cx, top + 4, 18, 4.5, erupt ? '#ff7a1a' : '#5a1e0c');
      if (erupt) for (let i = 0; i < 4; i++) { const on = (Math.floor(t * 5) + i) % 3 === 0; px(cx - 14 + i * 9, top + 2 - (on ? P : 0), on ? 6 : 3, on ? 6 : 3, '#ffd23f'); }
      if (erupt) for (const o2 of [-18, 14]) for (let y = top + 6; y < top + 6 + 22 * Math.min(1, (t - 1) / 1.2); y += P) px(cx + o2 + (y - top) * (o2 < 0 ? -0.5 : 0.5), y, P, P, lavaPx(cx + o2, y, t));
      return { x: cx, y: top };
    }
    E.volcano = {
      start(now) {
        const m = mine(), c = centroid(m);
        this.v = vTiles.filter(t => t.mount).sort((a, b) => Math.hypot(a.cx - c.x, a.cy - c.y) - Math.hypot(b.cx - c.x, b.cy - c.y))[0];
        this.t0 = now; this.parts = []; this.smoke = []; this.top = { x: this.v.cx, y: this.v.cy };
        const st = Math.min(0.16, 4 / Math.max(1, m.length));
        this.bombs = m.filter(u => u.tile !== this.v).sort((a, b) => Math.hypot(a.cx - this.v.cx, a.cy - this.v.cy) - Math.hypot(b.cx - this.v.cx, b.cy - this.v.cy))
          .map((u, i) => ({ u, at: 1.3 + i * st, fly: 0.75 + Math.hypot(u.cx - this.v.cx, u.cy - this.v.cy) / 1600, done: false }));
        this.end = Math.max(2, ...this.bombs.map(b => b.at + b.fly)) + 1.4;
      },
      draw(now, dt) {
        const t = now - this.t0, v = this.v, grow = ease(clamp((t - 0.2) / 0.8, 0, 1)), erupt = t > 1.0;
        v.s.dx = t < 1.0 ? Math.round(Math.sin(t * 70) * 2 * Math.min(1, t * 2)) : 0;
        const top = this.top;
        for (const u of mine()) if (u.tile === v) { u.s.own = true; u.s.gone = t > 0.4; }
        for (const b of this.bombs) {
          const a = t - b.at - b.fly, u = b.u, ts = u.tile.s;
          if (a < 0) continue;
          if (!b.done) { b.done = true; ts.hole = 'lava'; ts.gone = true; for (let i = 0; i < 10; i++) this.parts.push({ x: u.cx, y: u.cy, vx: (Math.random() - 0.5) * 260, vy: -140 - Math.random() * 220, t }); }
          const s = u.s; s.own = true; s.clipHome = true; s.follow = false;
          s.dy = UY + 60 * ease(Math.min(1, a / 0.9)); s.dark = 0.6 * Math.min(1, a / 0.5); s.rot = Math.sin(a * 20) * 0.08;
          if (a > 0.95) s.gone = true;
        }
        if (erupt && t < this.end - 0.8) for (let i = 0; i < 3; i++) this.parts.push({ x: top.x + (Math.random() - 0.5) * 12, y: top.y, vx: (Math.random() - 0.5) * 180, vy: -260 - Math.random() * 260, t });
        if (t > 0.5 && Math.random() < 0.55) this.smoke.push({ x: top.x + (Math.random() - 0.5) * 12, y: top.y - 4, t, r: 6 + Math.random() * 6 });
        drawScene(now, dt, {
          shake: () => (t < 1.0 ? 1 + 2 * t : t < 1.5 ? 5 * (1.5 - t) * 2 : 0),
          mid: () => { const p = cone(v.cx + v.s.dx, v.cy, grow, t, erupt); top.x = p.x; top.y = p.y; },
          over: () => {
            this.smoke = this.smoke.filter(p => { const a = t - p.t; if (a > 1.6) return false; const r = p.r + a * 14; pdisc(p.x + a * 18, p.y - a * 70, r, r * 0.85, a < 0.8 ? '#6b6b6b' : '#9a9a9a'); return true; });
            this.parts = this.parts.filter(p => {
              const a = t - p.t; if (a > 1.2) return false;
              const x = p.x + p.vx * a, y = p.y + p.vy * a + 700 * a * a;
              if (a > 0.1 && y > p.y + 24) return false;
              px(x, y, P * 2, P * 2, a < 0.3 ? '#ffe14a' : a < 0.7 ? '#ff7a1a' : '#c0391b');
              return true;
            });
            for (const b of this.bombs) {
              const f = (t - b.at) / b.fly; if (f < 0 || f >= 1) continue;
              const pos = g => ({ x: top.x + (b.u.cx - top.x) * g, y: top.y + (b.u.cy - top.y) * g - Math.sin(g * Math.PI) * 170 });
              for (let q = 1; q < 5; q++) { const p = pos(Math.max(0, f - q * 0.04)); pdisc(p.x, p.y, 5 - q, 4 - q * 0.7, '#8a8a8a'); }
              const p = pos(f); pdisc(p.x, p.y, 9, 8, '#3a1206'); pdisc(p.x, p.y, 7, 6, '#ff7a1a'); px(p.x - 3, p.y - 3, 3, 3, '#ffe14a');
            }
          },
        });
        return t > this.end;
      },
    };

    // ---- run it ----
    const ending = E[kind];
    let raf = 0, t0 = null, last = null, ended = false, bar = null, offered = false, frames = 0;
    const info = { kind, phase: 1, mine: mine().length, get frames() { return frames; }, get k() { return k; }, get clip() { return Object.assign({}, clip); } };
    function end(next) {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf); clearTimeout(safety);
      w.removeEventListener('keydown', onKey, true);
      if (bar) bar.remove();
      info.phase = 3;
      const cleanup = () => { ov.remove(); hint.remove(); };
      if (typeof next === 'function') { cleanup(); next(); return; }
      finish(cleanup);
    }
    const onKey = e => { if (e.key === 'Escape') end(); };
    w.addEventListener('keydown', onKey, true);
    let safety = setTimeout(() => end(), 40000); // never stuck
    function offer() {
      offered = true; info.phase = 1.5;
      clearTimeout(safety); safety = setTimeout(() => end(), 120000);
      hint.style.display = 'none';
      bar = closingBar({
        current: kind, fits: S.fits, clip,
        onAll: () => end(() => nukeShow(finish, { style: 'nuke', all: true })),
        onDone: () => end(),
        onTry: k2 => end(() => nukeShow(finish, { style: k2 })),
      });
    }
    hint.place(clip);
    try { ending.start(0); } catch (e) { console.error(TAG, e); end(); return info; }
    function frame(ts) {
      if (ended) return;
      if (t0 == null) { t0 = ts; last = ts; }
      const now = (ts - t0) / 1000, dt = Math.min(0.05, (ts - last) / 1000);
      last = ts; frames++;
      let over = false;
      try { sync(); over = ending.draw(now, dt); } catch (e) { console.error(TAG, e); end(); return; }
      if (over && !offered) offer(); // keeps moving behind the question (the maelstrom never stops)
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return info;
  }

  // ===========================================================================
  // Find the Concede link and swap it (keeps up with panel rebuilds)
  // ===========================================================================
  let nuke = null;
  function isConcede(el) {
    if (!el || el.closest('.ta-nuke')) return false;
    const href = el.getAttribute && el.getAttribute('href') || '';
    if (/\/game\/quit\.html/.test(href)) return true;
    return /^(A|BUTTON)$/.test(el.tagName) && el.textContent.trim() === 'Concede';
  }
  function scan() {
    // copies of the button made by someone copying the panel's HTML are dead: drop them
    for (const el of document.querySelectorAll('.ta-nuke')) if (!nuke || el !== nuke.host) el.remove();
    let link = null;
    for (const el of document.querySelectorAll('a[href*="/game/quit.html"], a.btn, button.btn')) {
      if (isConcede(el)) link = el; // the last one is the newest
    }
    if (!link) { if (nuke && nuke.host.isConnected) nuke.detach(); return; }
    if (!nuke) nuke = makeNuke();
    if (link.style.display !== 'none') { link.dataset.taNukeDisplay = link.style.display; link.style.display = 'none'; }
    if (link.nextSibling !== nuke.host) link.after(nuke.host);
    nuke.attach(link);
  }

  function addStyle() {
    if (document.getElementById('ta-nuke-style')) return;
    const st = document.createElement('style');
    st.id = 'ta-nuke-style';
    st.textContent = `
      .ta-nuke{position:relative;display:inline-block;vertical-align:bottom;cursor:pointer;outline:none;z-index:2}
      .ta-nuke:focus-visible{outline:2px dashed #212529;outline-offset:3px}
      .ta-nuke canvas{position:absolute;display:block;pointer-events:none}
      html.ta-nuke-light .ta-nuke-toast,html.ta-nuke-light .ta-nuke-choice{background:#f8f9fa!important;color:#212529!important;border:1px solid #adb5bd}
      html.ta-nuke-light .ta-nuke-skip{background:rgba(255,255,255,.88)!important;color:#212529!important;box-shadow:0 0 0 1px #adb5bd}
      html.ta-nuke-mono .ta-nuke canvas,html.ta-nuke-mono #ta-nuke-show,html.ta-nuke-mono .ta-nuke-choice,html.ta-nuke-mono .ta-nuke-toast{filter:grayscale(1)}
      html.ta-nuke-mono .ta-nuke-test{background:#fff!important;color:#000!important;border-color:#000!important}
      html.ta-nuke-mono .ta-nuke-choice [data-k=all]{background:#212529!important;border-color:#000!important;color:#fff!important}
      html.ta-nuke-mono .ta-nuke-choice [data-k=done]{background:#fff!important;border-color:#000!important;color:#000!important}
      html.ta-nuke-mono.ta-nuke-light .ta-nuke-choice [data-k=all]{background:#000!important}`;
    (document.head || document.documentElement).appendChild(st);
  }

  // Straight in the observer (it runs right after the game's own change, before the browser
  // paints), not one animation frame later: the classic engine rebuilds the player panel on every
  // redraw, so in a replay many times a second, and each rebuild used to show one frame without
  // the button and with the game's own Concede link: it flickered.
  let scanning = false;
  const onChange = () => { if (scanning) return; scanning = true; try { scan(); } catch (e) { console.error(TAG, e); } finally { scanning = false; } };
  function start() {
    addStyle();
    scan();
    new MutationObserver(onChange).observe(document.body, { childList: true, subtree: true });
  }

  // ===========================================================================
  // The library (library.user.js): stored settings, the Settings window (or the library's own
  // small one), on / off, the shared look. It may load after this script: the game hooks above
  // are in place from the start and only pass things through; the button comes once it is here.
  // ===========================================================================
  const withLib = (cb) => (w.TA && w.TA.lib ? cb(w.TA.lib) : document.addEventListener('ta-lib:ready', () => cb(w.TA.lib), { once: true }));
  withLib((lib) => {
    const me = lib.script({
      id: 'nuke-concede', name: 'Nuke Concede', version: '1.0.0', category: 'Replays',
      description: 'Concede under a lid; on OK your army goes out with a bang.',
      storage: 'ta-nuke-concede',
      defaults: DEFAULTS,
      uses: ['theme', 'colorblind'],
      options: [
        { key: 'show', type: 'bool', label: 'Ending before the quit page', help: 'After OK in the game\'s "Are you sure?": your army goes out with a bang (skip × or Esc skips it), then the quit page opens. Off: straight to the quit page.' },
        { key: 'style', type: 'choice', list: true, label: 'Ending', help: 'Random: one of the endings that fit this map and army. One that doesn\'t fit here (no sea at the edge, no mountain, not all ships) plays the nuke instead.',
          choices: [{ value: 'random', label: '🎲 Random (one that fits)' }].concat(STYLES.map(k => ({ value: k, label: ENDINGS[k] }))), when: { key: 'show', is: true } },
        { key: 'testMode', type: 'bool', label: 'Test mode (never really concede)', help: 'The ending plays, then the page is cleaned up and you stay in the game. A yellow TEST tag sits on the button; after an ending a Test picker plays any other one.' },
        { key: 'scale', type: 'number', label: 'Button size', min: 1, max: 4, step: 1, unit: '×', help: 'Screen pixels per art pixel; 2 is about the size of the game\'s Concede button.' },
        { key: 'autoClose', type: 'number', label: 'Lid closes by itself after', min: 1000, max: 15000, step: 500, unit: 'ms' },
      ],
      // after every change (key null = reset): check the values, then button size and TEST tag;
      // ending, show and lid time are read when they are used
      apply() { tidy(); me.save(); if (nuke) nuke.refresh(); },
    });
    if (!me) return; // turned off in the Settings window: no button, nothing at all
    settings = me.settings;
    tidy();
    // the shared look: light only when the player picked it (the present dark look otherwise)
    lib.onLook((l) => {
      const root = document.documentElement;
      root.classList.toggle('ta-nuke-light', l.theme === 'light' && !!l.themeSetting);
      root.classList.toggle('ta-nuke-mono', l.colorblind === 'mono');
    });
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
    w.TA = w.TA || {};
    w.TA.nukeConcede = { version: '1.0.0', scan, palette: myPalette, adapter: () => A, showNow: (go, style) => nukeShow(typeof go === 'function' ? go : (cleanup => { if (cleanup) cleanup(); console.log(TAG, 'show over'); }), { style: typeof go === 'string' ? go : style }),
      // which endings fit the board as it is now: TA.nukeConcede.endings()
      endings: () => { try { return endingFits(makeScene(null)); } catch (e) { return String(e); } }, list: ENDINGS,
      settings, set: (key, value) => me.set(key, value), openSettings: () => me.openSettings() };
  });
  setTimeout(() => { if (!(w.TA && w.TA.lib)) console.warn(TAG, 'needs "Tiny Attack - Library" (library.user.js): no button without it'); }, 5000);
}

// Inject into the page context so this works in Tampermonkey, Violentmonkey
// and Greasemonkey 4 alike (GM4 always sandboxes userscripts).
(function inject() {
  const run = () => {
    const s = document.createElement('script');
    s.textContent = '(' + taNukeConcedePage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();