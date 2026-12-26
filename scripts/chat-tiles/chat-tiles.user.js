// ==UserScript==
// @name         Tiny Attack - Chat Tiles
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/chat-tiles/chat-tiles.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/chat-tiles/chat-tiles.user.js
// @description  Tile references in the chat (like 13,2 or 10, 19) become clickable: a click pans the map to the tile and makes it pulse for a few seconds in the writer's colour. To reference a tile yourself: the 📍 button next to Send (then click a tile), a click on the coordinates badge in the tile panel, or just type them (a hint above the input shows what's on that tile). Read only, nothing is sent. Works on the classic (view.html) and the beta (test.html) frontend.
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
 *   Chat: every "x,y" / "x, y" / "(x,y)" in a chat message whose tile exists on
 *   this map becomes a link (engine x,y, the numbers the tile panel shows).
 *   Numbers that aren't a tile here (1,500 coins) stay plain text. A click pans
 *   the map to the tile if it isn't well in view and lets it pulse for ~4 s in
 *   the colour of the player who wrote the message. On small screens the chat
 *   panel closes first so the map is visible.
 *
 *   Writing a reference:
 *     📍 button next to Send: the next click on the map puts that tile's
 *        coordinates into your message (the click doesn't reach the game).
 *        Esc, right-click or the button again cancels.
 *     Tile panel: click the coordinates badge (the pin with "10, 19").
 *     Typing: as soon as the text at the cursor looks like x,y a small line
 *        above the input says what's on the tile and the map outlines it.
 *   Nothing is sent: the message stays in the box until you press Send.
 *
 *   Console: TA.chatTiles.show(x, y), .refs(), .state()
 */

function taChatTilesPage() {
  'use strict';

  const TAG = '[TA-chat-tiles]';
  const VERSION = '1.0.0';
  const w = window;
  const fn = (o, name) => o && typeof o[name] === 'function';
  const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
  const PULSE_MS = 4000;
  const FALLBACK = { normal: '#f5c84c', lightest: '#fff1c2', lighter: '#f8d877', darker: '#c49a1f', darkest: '#6e5410' };
  // x,y with at most one space after the comma; not part of a longer number (1,500 / 2.5,3 / 1,2,3)
  const REF = /(?<![\w.,])(\d{1,3}),[  ]?(\d{1,3})(?![\w]|[.,]\d)/g;

  // read a property on either frontend: classic getX(), beta x
  const get = (o, k) => {
    if (!o) return undefined;
    const g = 'get' + k[0].toUpperCase() + k.slice(1);
    try { if (typeof o[g] === 'function') return o[g](); } catch (e) { /* ignore */ }
    return o[k];
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------------------
  // adapters (tile geometry as in Quick Actions / Radial Build)
  // ---------------------------------------------------------------------------
  function classicAdapter(g) {
    const TW = 64, TH = 68, TO = 16;
    const map = () => g.getMap();
    return {
      name: 'classic', game: g,
      ready: () => !!(map() && map().getCoordinates && map().getCoordinates().length && fn(map(), 'getCanvas') && map().getCanvas()),
      coords: () => map().getCoordinates(),
      X: (c) => c.getX(), Y: (c) => c.getY(),
      has: (c) => c.hasUnitData(),
      ud: (c) => c.getUnitData(),
      tileData: (c) => c.getTileData(),
      me: () => g.getThisPlayer(),
      players: () => (fn(g, 'getPlayers') ? g.getPlayers() : []) || [],
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      board: () => map().getCanvas(),
      screenRect(c) {
        const cv = this.board(), r = cv.getBoundingClientRect(), k = r.width / cv.width, z = map().getZoom();
        const x = TW * z * c.getX() + (c.getY() % 2) * TW * z / 2, y = (TH - TO) * z * c.getY();
        return { left: r.left + x * k, top: r.top + y * k, right: r.left + (x + TW * z) * k, bottom: r.top + (y + TH * z) * k };
      },
      // the canvas has fixed pixels: scroll its containers (and the page)
      pan(c, smooth) { scrollIntoCenter(this.board(), this.screenRect(c), smooth); },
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
      name: 'beta', game: g,
      ready: () => !!(g.mainScene && g.mainScene.cameras && g.mainScene.cameras.main && g.coordinate && g.coordinate.length && g.coordinate[0].posX !== undefined && g.canvas),
      coords: () => g.coordinate,
      X: (c) => c.x, Y: (c) => c.y,
      has: (c) => (fn(c, 'hasUnit') ? c.hasUnit() : !!c.unit),
      ud: (c) => c.unit,
      tileData: (c) => c.tile,
      me: () => g.thisPlayer,
      players: () => { const p = g.player || g.players; return Array.isArray(p) ? p : []; },
      color: (p) => { try { return g.getPlayerColor(p).hex; } catch (e) { return null; } },
      board: () => g.canvas,
      screenRect(c) {
        measure();
        const cv = g.canvas, r = cv.getBoundingClientRect(), k = r.width / cv.width;
        const p0 = cam().getWorldPoint(0, 0), p1 = cam().getWorldPoint(100, 100);
        const sx = 100 / (p1.x - p0.x), sy = 100 / (p1.y - p0.y);
        const toX = (wx) => r.left + (wx - p0.x) * sx * k, toY = (wy) => r.top + (wy - p0.y) * sy * k;
        return { left: toX(c.posX), top: toY(c.posY), right: toX(c.posX + tw), bottom: toY(c.posY + rowH + tw / 4) };
      },
      // Phaser camera: glide to the tile's centre
      pan(c, smooth) {
        measure();
        const C = cam(), x = c.posX + tw / 2, y = c.posY + (rowH + tw / 4) / 2;
        if (smooth && fn(C, 'pan')) C.pan(x, y, 350, 'Sine.easeInOut', true);
        else if (fn(C, 'centerOn')) C.centerOn(x, y);
      },
    };
  }

  // scroll every scrollable container of el (innermost first, then the page)
  // so that rect ends up in the middle of what's visible
  function scrollIntoCenter(el, rect, smooth) {
    const cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    let dx = 0, dy = 0;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      const sxOk = /(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth;
      const syOk = /(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight;
      if (!sxOk && !syOk) continue;
      const b = p.getBoundingClientRect();
      const l = Math.max(b.left, 0), r = Math.min(b.left + p.clientWidth, vw), t = Math.max(b.top, 0), bo = Math.min(b.top + p.clientHeight, vh);
      const ddx = sxOk ? cx - dx - (l + r) / 2 : 0, ddy = syOk ? cy - dy - (t + bo) / 2 : 0;
      const bx = p.scrollLeft, by = p.scrollTop;
      p.scrollLeft = bx + ddx; p.scrollTop = by + ddy; // instant inside, so the page step below sees the result
      dx += p.scrollLeft - bx; dy += p.scrollTop - by;
    }
    const pdx = cx - dx - vw / 2, pdy = cy - dy - vh / 2;
    if (Math.abs(pdx) > 1 || Math.abs(pdy) > 1) w.scrollBy({ left: pdx, top: pdy, behavior: smooth ? 'smooth' : 'auto' });
  }

  // ---------------------------------------------------------------------------
  // core
  // ---------------------------------------------------------------------------
  function core(A) {
    let xyList = null, xyIndex = null;
    const at = (x, y) => {
      const list = A.coords();
      if (list !== xyList || !xyIndex || xyIndex.size !== list.length) { xyList = list; xyIndex = new Map(); for (const c of list) xyIndex.set(A.X(c) + ',' + A.Y(c), c); }
      return xyIndex.get(x + ',' + y) || null;
    };
    // the visible part of the board: canvas ∩ every clipping container ∩ window
    function boardBox() {
      const cv = A.board(), r = cv.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const b = { left: Math.max(r.left, 0), top: Math.max(r.top, 0), right: Math.min(r.right, vw), bottom: Math.min(r.bottom, vh) };
      for (let p = cv.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const q = p.getBoundingClientRect(), L = q.left + p.clientLeft, T = q.top + p.clientTop;
        b.left = Math.max(b.left, L); b.top = Math.max(b.top, T);
        b.right = Math.min(b.right, L + p.clientWidth); b.bottom = Math.min(b.bottom, T + p.clientHeight);
      }
      return b.right > b.left && b.bottom > b.top ? b : null;
    }
    // y range per column, for hints ("13,… y 0–24")
    function yRange(x) {
      let lo = Infinity, hi = -Infinity;
      for (const c of A.coords()) if (A.X(c) === x) { const y = A.Y(c); if (y < lo) lo = y; if (y > hi) hi = y; }
      return lo <= hi ? [lo, hi] : null;
    }

    // ---- players and colours -------------------------------------------------
    function players() {
      const out = new Set();
      for (const p of safe(() => A.players(), [])) if (p) out.add(p);
      for (const c of A.coords()) { const d = safe(() => (A.has(c) ? A.ud(c) : null), null); if (d && d.player) out.add(d.player); }
      return [...out];
    }
    const nameOf = (p) => safe(() => get(p, 'username'), null);
    const colourOf = (p) => Object.assign({}, FALLBACK, (p && A.color(p)) || {});
    // who wrote a chat message: a player's name as a bold/link/first element of
    // the message, or "name: text" at its start
    function senderOf(msg) {
      if (!msg) return null;
      const ps = players().map((p) => [p, nameOf(p)]).filter((x) => x[1]);
      for (const el of msg.querySelectorAll('strong, b, a, span, small')) {
        if (el.closest('.ta-ct-ref')) continue;
        const t = el.textContent.trim();
        const hit = ps.find((x) => x[1] === t);
        if (hit) return hit[0];
      }
      const text = msg.textContent.trim();
      const hit = ps.filter((x) => text.startsWith(x[1])).sort((a, b) => b[1].length - a[1].length)[0];
      return hit ? hit[0] : null;
    }

    // ---- what's on a tile (for hints and link titles) -----------------------
    function describe(c) {
      const parts = [];
      const d = safe(() => (A.has(c) ? A.ud(c) : null), null);
      if (d && d.unit) {
        const t = safe(() => get(d.unit, 'title'), null), owner = nameOf(d.player);
        parts.push((t || 'unit') + (d.health != null ? ' ' + d.health : '') + (owner ? ' (' + owner + ')' : ''));
      }
      const td = safe(() => A.tileData(c), null);
      const tile = td && td.tile;
      const tt = safe(() => get(tile, 'title'), null);
      if (tt) {
        const owner = safe(() => nameOf(get(td, 'player')), null);
        parts.push(tt + (owner && (!d || owner !== nameOf(d.player)) ? ' (' + owner + ')' : ''));
      }
      return parts.join(' on ');
    }

    // ---- overlay: pulses and the soft outline -------------------------------
    let layer = null, svg = null, hint = null, toastEl = null;
    const pulses = []; // {c, col, t0}
    let preview = null; // {c, col}
    function addStyle() {
      if (document.getElementById('ta-ct-style')) return;
      const s = document.createElement('style');
      s.id = 'ta-ct-style';
      s.textContent = `
        #ta-ct { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 10040; pointer-events: none; }
        #ta-ct svg { position: fixed; left: 0; top: 0; overflow: visible; pointer-events: none; }
        .ta-ct-ref { cursor: pointer; font-weight: 700; white-space: nowrap; border-radius: 3px; padding: 0 2px; margin: 0 -1px;
          border-bottom: 2px dotted var(--ta-ct, #f5c84c); color: inherit; text-decoration: none; }
        .ta-ct-ref:hover, .ta-ct-ref:focus { background: color-mix(in srgb, var(--ta-ct, #f5c84c) 25%, transparent); outline: none; }
        .ta-ct-ref svg { width: .8em; height: .9em; margin-right: 2px; vertical-align: -.08em; }
        .ta-ct-pick { display: inline-flex; align-items: center; justify-content: center; padding: 0 .6rem; border: 1px solid #ced4da; background: #fff; color: #495057; cursor: pointer; }
        .ta-ct-pick:hover { background: #f1f3f5; color: #212529; }
        .ta-ct-pick.on { background: #212529; color: #fff; border-color: #212529; }
        .ta-ct-pick svg { width: 14px; height: 16px; }
        .ta-ct-badge { cursor: pointer; }
        .ta-ct-badge:hover { filter: brightness(1.35); }
        #ta-ct-catch { position: fixed; z-index: 10045; cursor: crosshair; background: rgba(0,0,0,0); }
        #ta-ct-catch .msg, #ta-ct-toast { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); background: rgba(33,37,41,.92); color: #f1f3f5; border-radius: 999px;
          padding: 5px 12px; font: 600 12px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; white-space: nowrap; pointer-events: none; }
        #ta-ct-toast { position: fixed; top: auto; z-index: 10060; animation: ta-ct-toast 1.6s ease-out forwards; }
        @keyframes ta-ct-toast { 0% { opacity: 0; } 10% { opacity: 1; } 75% { opacity: 1; } 100% { opacity: 0; } }
        #ta-ct-hint { position: fixed; z-index: 10060; background: rgba(33,37,41,.94); color: #f1f3f5; border-radius: 6px; padding: 4px 9px; max-width: 360px;
          font: 12px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; pointer-events: none; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
        #ta-ct-hint b { font-weight: 800; }
        #ta-ct-hint .no { color: #ff9b9b; }
      `;
      (document.head || document.documentElement).appendChild(s);
    }
    function ensureLayer() {
      if (layer && layer.isConnected) return;
      addStyle();
      layer = document.createElement('div'); layer.id = 'ta-ct';
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      layer.appendChild(svg);
      document.body.appendChild(layer);
    }
    const hexPts = (r, grow) => {
      const g = grow || 0, L = r.left - g, R = r.right + g, T = r.top - g, B = r.bottom + g;
      const wd = R - L, h = B - T, k = h * 16 / 68, cx = L + wd / 2;
      return [[cx, T], [R, T + k], [R, B - k], [cx, B], [L, B - k], [L, T + k]].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    };
    let raf = 0;
    function kick() { if (!raf) raf = requestAnimationFrame(frame); }
    function frame() {
      raf = 0;
      ensureLayer();
      const now = performance.now();
      for (let i = pulses.length - 1; i >= 0; i--) if (now - pulses[i].t0 > PULSE_MS) pulses.splice(i, 1);
      let html = '';
      const box = safe(boardBox, null);
      if (box && (pulses.length || preview)) {
        html += `<defs><clipPath id="ta-ct-clip"><rect x="${box.left}" y="${box.top}" width="${box.right - box.left}" height="${box.bottom - box.top}"/></clipPath></defs><g clip-path="url(#ta-ct-clip)">`;
        if (preview) {
          const r = A.screenRect(preview.c), f = (r.right - r.left) / 64;
          html += `<polygon points="${hexPts(r)}" fill="${preview.col.normal}" fill-opacity="0.15" stroke="#000" stroke-opacity="0.55" stroke-width="${(5 * f).toFixed(1)}" stroke-linejoin="round"/>` +
            `<polygon points="${hexPts(r)}" fill="none" stroke="${preview.col.lightest}" stroke-width="${(2.5 * f).toFixed(1)}" stroke-dasharray="${(7 * f).toFixed(1)} ${(5 * f).toFixed(1)}" stroke-linejoin="round"/>`;
        }
        for (const p of pulses) {
          const t = now - p.t0, r = A.screenRect(p.c), wd = r.right - r.left, f = wd / 64;
          const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
          const fade = Math.min(1, (PULSE_MS - t) / 800);
          // two shrinking rings draw the eye to the spot
          for (const d of [0, 450]) {
            const q = (t - d) / 900;
            if (q < 0 || q > 1) continue;
            const rad = wd * (2.6 - 2.05 * q), op = (1 - q) * 0.9;
            html += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad.toFixed(1)}" fill="none" stroke="#000" stroke-opacity="${(op * 0.6).toFixed(2)}" stroke-width="${(7 * f).toFixed(1)}"/>` +
              `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad.toFixed(1)}" fill="none" stroke="${p.col.normal}" stroke-opacity="${op.toFixed(2)}" stroke-width="${(3.5 * f).toFixed(1)}"/>`;
          }
          // the tile itself: a pulsing outline and a light fill
          const s = 0.5 + 0.5 * Math.sin(t / 700 * 2 * Math.PI - Math.PI / 2);
          html += `<g opacity="${fade.toFixed(2)}">` +
            `<polygon points="${hexPts(r, 2 * f * s)}" fill="${p.col.lightest}" fill-opacity="${(0.12 + 0.22 * s).toFixed(2)}" stroke="#000" stroke-width="${((6 + 3 * s) * f).toFixed(1)}" stroke-linejoin="round"/>` +
            `<polygon points="${hexPts(r, 2 * f * s)}" fill="none" stroke="${p.col.normal}" stroke-width="${((3 + 2 * s) * f).toFixed(1)}" stroke-linejoin="round"/>` +
            `<text x="${cx.toFixed(1)}" y="${(r.top - 11 * f).toFixed(1)}" text-anchor="middle" font-family="system-ui,-apple-system,'Segoe UI',Roboto,sans-serif" font-weight="900" ` +
            `font-size="${Math.max(11, 15 * f).toFixed(1)}" fill="#fff" stroke="#000" stroke-width="${Math.max(3, 4 * f).toFixed(1)}" paint-order="stroke" stroke-linejoin="round">${A.X(p.c)}, ${A.Y(p.c)}</text></g>`;
        }
        html += '</g>';
      }
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      svg.setAttribute('width', vw); svg.setAttribute('height', vh);
      svg.innerHTML = html;
      if (pulses.length || preview) kick();
    }
    function toast(text, near) {
      addStyle();
      if (toastEl) toastEl.remove();
      toastEl = document.createElement('div'); toastEl.id = 'ta-ct-toast'; toastEl.textContent = text;
      const r = near ? near.getBoundingClientRect() : { left: 0, right: document.documentElement.clientWidth, top: 60 };
      toastEl.style.left = (r.left + r.right) / 2 + 'px'; toastEl.style.top = Math.max(6, r.top - 34) + 'px';
      document.body.appendChild(toastEl);
      const el = toastEl; setTimeout(() => el.remove(), 1700);
    }

    // ---- show a tile: (close the panel,) pan if needed, pulse ---------------
    function inView(c) {
      const b = boardBox(); if (!b) return false;
      const r = A.screenRect(c), mx = (b.right - b.left) * 0.1, my = (b.bottom - b.top) * 0.1;
      return r.left >= b.left + mx && r.right <= b.right - mx && r.top >= b.top + my && r.bottom <= b.bottom - my;
    }
    function panelCoversMap() {
      const p = document.getElementById('game-panel');
      return !!(p && p.classList.contains('show') && w.innerWidth < 992);
    }
    function closePanel() { safe(() => { if (fn(w, 'closeSidebar')) w.closeSidebar('game-panel'); else document.getElementById('game-panel').classList.remove('show'); }); }
    function show(x, y, col) {
      const c = at(x, y);
      if (!c) return false;
      const go = () => {
        try { if (!inView(c)) A.pan(c, true); } catch (e) { console.error(TAG, e); }
        for (let i = pulses.length - 1; i >= 0; i--) if (pulses[i].c === c) pulses.splice(i, 1);
        pulses.push({ c, col: col || colourOf(A.me()), t0: performance.now() });
        kick();
      };
      if (panelCoversMap()) { closePanel(); setTimeout(go, 350); } else go();
      return true;
    }

    // ---- chat: turn references into links -----------------------------------
    const hexIcon = (col) => `<svg viewBox="0 0 14 16" aria-hidden="true"><polygon points="7,1 13,4.5 13,11.5 7,15 1,11.5 1,4.5" fill="${col.normal}" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    const seen = new WeakMap(); // text node → content already checked
    function linkify(root) {
      if (!root) return 0;
      let made = 0;
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement && n.parentElement.closest('.ta-ct-ref, script, style, textarea, input, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      const todo = [];
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (seen.get(n) === n.nodeValue) continue;
        seen.set(n, n.nodeValue);
        REF.lastIndex = 0;
        if (REF.test(n.nodeValue)) todo.push(n);
      }
      for (const n of todo) {
        const text = n.nodeValue, frag = document.createDocumentFragment();
        let last = 0, any = false, col = null;
        REF.lastIndex = 0;
        for (let m = REF.exec(text); m; m = REF.exec(text)) {
          const x = +m[1], y = +m[2], c = at(x, y);
          if (!c) continue;
          if (!col) {
            const msg = n.parentElement.closest('#game-chat > * > *, #game-chat > *') || n.parentElement;
            col = colourOf(senderOf(msg));
          }
          if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
          const a = document.createElement('span');
          a.className = 'ta-ct-ref'; a.setAttribute('role', 'button'); a.tabIndex = 0;
          a.dataset.x = x; a.dataset.y = y; a.dataset.col = JSON.stringify(col);
          a.style.setProperty('--ta-ct', col.normal);
          const d = describe(c);
          a.title = 'Show tile ' + x + ', ' + y + ' on the map' + (d ? '\n' + d : '');
          a.innerHTML = hexIcon(col) + esc(m[0]);
          frag.appendChild(a);
          last = m.index + m[0].length; any = true; made++;
        }
        if (!any) continue;
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        n.parentNode.replaceChild(frag, n);
      }
      return made;
    }
    const chatEl = () => document.getElementById('game-chat');
    let scanQueued = false;
    function scanSoon() {
      if (scanQueued) return;
      scanQueued = true;
      requestAnimationFrame(() => { scanQueued = false; safe(() => linkify(chatEl()), 0); safe(decorateBadge, 0); });
    }
    new MutationObserver((list) => {
      for (const m of list) {
        const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (t && t.closest && (t.closest('#game-chat') || t.closest('#game-tile') || t.id === 'game-chat' || t.querySelector && t.querySelector('#game-chat'))) { scanSoon(); return; }
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    function onRef(e) {
      const a = e.target.closest && e.target.closest('.ta-ct-ref');
      if (!a) return;
      if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation();
      show(+a.dataset.x, +a.dataset.y, safe(() => JSON.parse(a.dataset.col), null));
    }
    document.addEventListener('click', onRef, true);
    document.addEventListener('keydown', onRef, true);

    // ---- writing references into the message box ---------------------------
    const input = () => document.getElementById('game-chat-message');
    let caret = null; // last caret position in the input
    function insert(x, y) {
      const el = input();
      if (!el) return false;
      const v = el.value, pos = caret != null && caret <= v.length ? caret : v.length;
      const before = v.slice(0, pos), after = v.slice(pos);
      const ref = x + ',' + y;
      const txt = (before && !/\s$/.test(before) ? ' ' : '') + ref + (after && !/^\s/.test(after) ? ' ' : '');
      el.value = before + txt + after;
      caret = (before + txt).length;
      safe(() => el.setSelectionRange(caret, caret));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }

    // 📍 pick: a transparent catcher over the board takes the next click
    let picking = null; // {catcher, reopen}
    let pickBtn = null;
    const pinSvg = '<svg viewBox="0 0 14 16" aria-hidden="true"><polygon points="7,1 13,4.5 13,11.5 7,15 1,11.5 1,4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7" cy="8" r="2.3" fill="currentColor"/></svg>';
    function decoratePick() {
      const send = document.getElementById('game-chat-send');
      if (!send || (pickBtn && pickBtn.isConnected)) return;
      addStyle();
      pickBtn = document.createElement('button');
      pickBtn.type = 'button'; pickBtn.className = 'ta-ct-pick';
      pickBtn.title = 'Pick a tile on the map: its coordinates go into your message';
      pickBtn.innerHTML = pinSvg;
      pickBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (picking) stopPick(); else startPick(); });
      send.parentNode.insertBefore(pickBtn, send);
    }
    function tileAt(px, py) {
      const list = A.coords(), c0 = list && list[0];
      if (!c0) return null;
      const r0 = A.screenRect(c0), tw = r0.right - r0.left, h = r0.bottom - r0.top, rowH = h * 52 / 68;
      const gy = A.Y(c0) + Math.round((py - (r0.top + r0.bottom) / 2) / rowH);
      const gx = A.X(c0) + Math.round((px - (r0.left + r0.right) / 2 - ((gy & 1) - (A.Y(c0) & 1)) * tw / 2) / tw);
      let best = null, bd = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const c = at(gx + dx, gy + dy);
        if (!c) continue;
        const r = A.screenRect(c), d = Math.hypot(px - (r.left + r.right) / 2, py - (r.top + r.bottom) / 2);
        if (d < bd) { bd = d; best = c; }
      }
      return best && bd < tw * 0.62 ? best : null;
    }
    function startPick() {
      const reopen = panelCoversMap();
      if (reopen) closePanel();
      setTimeout(() => {
        const b = boardBox();
        if (!b) return;
        const k = document.createElement('div');
        k.id = 'ta-ct-catch';
        Object.assign(k.style, { left: b.left + 'px', top: b.top + 'px', width: (b.right - b.left) + 'px', height: (b.bottom - b.top) + 'px' });
        k.innerHTML = '<div class="msg">Click a tile to add its coordinates · Esc cancels</div>';
        const mine = { col: colourOf(A.me()) };
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) k.addEventListener(t, (e) => e.stopPropagation());
        k.addEventListener('mousemove', (e) => { const c = tileAt(e.clientX, e.clientY); preview = c ? { c, col: mine.col } : null; kick(); });
        k.addEventListener('mouseleave', () => { preview = null; kick(); });
        k.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); stopPick(); });
        k.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          const c = tileAt(e.clientX, e.clientY);
          if (!c) return;
          const x = A.X(c), y = A.Y(c);
          stopPick();
          insert(x, y);
          pulses.push({ c, col: mine.col, t0: performance.now() - PULSE_MS + 1200 }); kick();
          toast(x + ', ' + y + ' added to your message', input());
          if (!reopen) safe(() => input().focus());
        });
        document.body.appendChild(k);
        picking = { catcher: k, reopen };
        if (pickBtn) pickBtn.classList.add('on');
      }, reopen ? 350 : 0);
    }
    function stopPick() {
      if (!picking) return;
      picking.catcher.remove();
      const reopen = picking.reopen;
      picking = null; preview = null; kick();
      if (pickBtn) pickBtn.classList.remove('on');
      if (reopen) safe(() => document.querySelector('[data-panel-type="chat"]').click());
    }
    w.addEventListener('keydown', (e) => { if (picking && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPick(); } }, true);

    // tile panel: the pin badge with "10, 19" adds them to the message
    function decorateBadge() {
      const panel = document.getElementById('game-tile');
      if (!panel) return;
      for (const el of panel.querySelectorAll('span, div, a, small, button')) {
        if (el.classList.contains('ta-ct-badge') || el.children.length > 2) continue;
        const m = /^\s*(\d{1,3}),\s?(\d{1,3})\s*$/.exec(el.textContent);
        if (!m || !at(+m[1], +m[2])) continue;
        if (el.parentElement && el.parentElement.classList.contains('ta-ct-badge')) continue;
        el.classList.add('ta-ct-badge');
        el.title = 'Click: add ' + m[1] + ', ' + m[2] + ' to your chat message';
        el.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          const mm = /(\d{1,3}),\s?(\d{1,3})/.exec(el.textContent);
          if (mm && insert(+mm[1], +mm[2])) toast(mm[1] + ', ' + mm[2] + ' added to your chat message', el);
        });
      }
    }

    // typing: hint above the input + soft outline on the map
    function refAtCaret(v, pos) {
      REF.lastIndex = 0;
      let best = null;
      for (let m = REF.exec(v); m; m = REF.exec(v)) {
        const s = m.index, e = s + m[0].length;
        if (pos >= s && pos <= e) return { x: +m[1], y: +m[2] };
        if (e <= pos) best = { x: +m[1], y: +m[2], end: e };
      }
      // a reference just typed (only a few characters ago)
      if (best && pos - best.end <= 1) return best;
      // a started one: "13," / "13, "
      const p = /(?<![\w.,])(\d{1,3}),[  ]?$/.exec(v.slice(0, pos));
      return p ? { x: +p[1], partial: true } : null;
    }
    function updateHint() {
      const el = input();
      if (!el || document.activeElement !== el) { hideHint(); return; }
      caret = safe(() => el.selectionStart, null);
      const r = refAtCaret(el.value, caret == null ? el.value.length : caret);
      if (!r) { hideHint(); return; }
      let html = '';
      if (r.partial) {
        const yr = yRange(r.x);
        html = yr ? `<b>${r.x},…</b> y ${yr[0]}–${yr[1]} in this column` : `<span class="no">no column ${r.x} on this map</span>`;
        preview = null;
      } else {
        const c = at(r.x, r.y);
        if (c) { html = `<b>${r.x}, ${r.y}</b>` + (describe(c) ? ' · ' + esc(describe(c)) : ''); preview = { c, col: colourOf(A.me()) }; }
        else {
          const yr = yRange(r.x);
          html = `<span class="no">no tile ${r.x}, ${r.y} on this map</span>` + (yr ? ` (y ${yr[0]}–${yr[1]})` : '');
          preview = null;
        }
      }
      kick();
      addStyle();
      if (!hint || !hint.isConnected) { hint = document.createElement('div'); hint.id = 'ta-ct-hint'; document.body.appendChild(hint); }
      hint.innerHTML = html;
      const b = el.getBoundingClientRect();
      hint.style.left = b.left + 'px';
      hint.style.top = Math.max(4, b.top - hint.offsetHeight - 6) + 'px';
    }
    function hideHint() {
      if (hint) { hint.remove(); hint = null; }
      if (preview && !picking) { preview = null; kick(); }
    }
    for (const t of ['input', 'keyup', 'click', 'focusin', 'select']) {
      document.addEventListener(t, (e) => { if (e.target && e.target.id === 'game-chat-message') updateHint(); }, true);
    }
    document.addEventListener('focusout', (e) => {
      if (e.target && e.target.id === 'game-chat-message') { caret = safe(() => e.target.selectionStart, caret); setTimeout(() => { if (document.activeElement !== input()) hideHint(); }, 0); }
    }, true);
    document.addEventListener('keydown', (e) => { if (e.target && e.target.id === 'game-chat-message' && e.key === 'Escape') hideHint(); }, true);
    // sent: the box was cleared by the game
    document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#game-chat-send')) setTimeout(() => { caret = null; updateHint(); }, 0); }, true);

    // ---- console ---------------------------------------------------------------
    w.TA = Object.assign(w.TA || {}, {
      chatTiles: {
        frontend: A.name, game: A.game, version: VERSION,
        show: (x, y) => show(x, y),
        insert, tileAt, describe: (x, y) => { const c = at(x, y); return c ? describe(c) : null; },
        refs: () => [...document.querySelectorAll('.ta-ct-ref')].map((a) => [+a.dataset.x, +a.dataset.y]),
        scan: () => linkify(chatEl()),
        state: () => ({ pulses: pulses.map((p) => [A.X(p.c), A.Y(p.c)]), preview: preview ? [A.X(preview.c), A.Y(preview.c)] : null, picking: !!picking }),
      },
    });
    const start = () => { ensureLayer(); decoratePick(); decorateBadge(); linkify(chatEl()); setInterval(() => { decoratePick(); }, 1000); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    console.log(TAG, `ready (${A.name} frontend)`);
  }

  // ---------------------------------------------------------------------------
  // HOOKS: find the game instance on either frontend (same method as the other
  // scripts; chains onto their hooks in any order).
  // ---------------------------------------------------------------------------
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
      if (d.get.__taChatTiles || !d.configurable) return;
      const oldGet = d.get, oldSet = d.set;
      let inner = null, wrapped = null;
      const getter = function () {
        const v = oldGet.call(w);
        if (typeof v !== 'function' || ours.has(v)) return v;
        if (v !== inner) { inner = v; wrapped = wrapClassic(v); }
        return wrapped;
      };
      getter.__taChatTiles = true;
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
    try { marked = !!P.Game.__taChatTiles; } catch (e) { /* ignore */ }
    if (marked) return;
    const Orig = P.Game;
    P.Game = new Proxy(Orig, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        if (newTarget && newTarget.name === 'TAGame') foundGame('beta', inst);
        return inst;
      },
      get(target, k, recv) { return k === '__taChatTiles' ? true : Reflect.get(target, k, recv); },
    });
  }
  function checkHooks() {
    try { hookClassic(); } catch (e) { console.error(TAG, e); }
    try { hookPhaser(); } catch (e) { console.error(TAG, e); }
  }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && n.src) n.addEventListener('load', checkHooks);
  }).observe(document, { childList: true, subtree: true });
  // script tags the parser added before we got here (Phaser may still be loading)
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
    s.textContent = '(' + taChatTilesPage.toString() + ')();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => {
    if (document.documentElement) { obs.disconnect(); run(); }
  });
  obs.observe(document, { childList: true });
})();