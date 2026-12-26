// ==UserScript==
// @name         Tiny Attack – Map Import
// @namespace    tinyattack-yourtime
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/map-import/map-import.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/map-import/map-import.user.js
// @description  Map editor: import a map from any game played on it (paste the game's link). Takes the terrain and the starting position; warns about cosmetic tiles you can't use and lets you swap them for a look you have, the plain look, or leave them out.
// @match        https://www.tinyattack.com/map/*
// @match        https://tinyattack.com/map/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * How it works
 * - A game page (classic /game/view.html, beta /game/test.html) has the map it was started on
 *   written into its own text: the terrain ({"key":["x","y","tileId","skinId"], ...}) and the
 *   starting position (initial: {"key":["x","y","unitId","unitPlayer","tilePlayer", ...]}).
 *   The server keeps them for replays, so they're there for any game, also after the map
 *   was deleted. The script loads that page with one GET when you press Load (same as opening
 *   the link; the game itself doesn't run) and reads the two tables out of the text.
 * - It checks everything against the editor's own tables (tile looks, units, colours: JSON in
 *   the editor's inline script) and the editor's rules (a unit only on tiles its type allows,
 *   owners only on base tiles), and lists what doesn't fit. Cosmetic looks the editor doesn't
 *   offer you: per look one you have of the same tile type (picked from a grid, the plain look
 *   preselected) or "leave out".
 * - Import = the editor's own setCoordinateJson / setMapJson. Nothing is saved: you check the
 *   map and press Submit yourself. With Map Editor+ the import is one step in its history.
 */
(function () {
  'use strict';
  if (window.__taMapImport) return;
  window.__taMapImport = true;

  const VERSION = '1.0.0';
  const CDN = 'https://cdn.tinyattack.com/img/';
  const skinSrc = (id, n) => CDN + 'skin/' + id + '/' + (n || 0) + '.png?t=0';
  const JSONstringify = JSON.stringify;
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plural = (n, a, b) => fmt(n) + ' ' + (n === 1 ? a : (b || a + 's'));

  // ---------------------------------------------------------------------------
  // Reading JSON out of page text
  // ---------------------------------------------------------------------------
  // end index (inclusive) of the {...} or [...] that starts at i, strings respected
  function closeAt(s, i) {
    const open = s[i], close = open === '{' ? '}' : ']';
    let d = 0, q = null;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (q) { if (ch === '\\') j++; else if (ch === q) q = null; continue; }
      if (ch === '"') q = '"';
      else if (ch === open) d++;
      else if (ch === close && --d === 0) return j;
    }
    return -1;
  }
  function jsonAt(s, i) {
    const j = closeAt(s, i);
    if (j < 0) return null;
    try { return JSON.parse(s.slice(i, j + 1)); } catch (e) { return null; }
  }
  // all {"key":[...],"data":[...]} tables in the text, with what comes just before them
  function keyTables(s) {
    const out = [], re = /\{\s*"key"\s*:\s*\[/g;
    let m;
    while ((m = re.exec(s))) {
      const v = jsonAt(s, m.index);
      if (!v || !Array.isArray(v.key) || !Array.isArray(v.data)) continue;
      out.push({ at: m.index, before: s.slice(Math.max(0, m.index - 60), m.index), v });
      re.lastIndex = m.index + 1;
    }
    return out;
  }
  const rowsOf = (t) => t.data.map((r) => { const o = {}; t.key.forEach((k, i) => { o[k] = r[i]; }); return o; });
  const has = (t, ...ks) => ks.every((k) => t.key.indexOf(k) >= 0);
  function numAfter(s, name) {
    const m = new RegExp('[\'"]?\\b' + name + '[\'"]?\\s*:\\s*(\\d+)').exec(s);
    return m ? +m[1] : null;
  }
  function strAfter(s, name, from) {
    const re = new RegExp('[\'"]?\\b' + name + '[\'"]?\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|\'(?:[^\'\\\\]|\\\\.)*\')', 'g');
    re.lastIndex = from || 0;
    const m = re.exec(s);
    if (!m) return null;
    let v = m[1];
    if (v[0] === "'") v = '"' + v.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"') + '"';
    try { return JSON.parse(v); } catch (e) { return null; }
  }

  // A game page → { terrain, initial, gameId, mapId, title, author, coinTurn, coinBase } or null
  function parseGamePage(html) {
    const tabs = keyTables(html);
    const terr = tabs.filter((t) => has(t.v, 'x', 'y', 'tileId') && !has(t.v, 'unitId'));
    const coords = tabs.filter((t) => has(t.v, 'x', 'y', 'unitId', 'tilePlayer'));
    if (!terr.length) return null;
    // the map: beta `map: { data: {...} }`, classic `getMap().addCoordinates({...})`; else the largest
    const terrain = terr.find((t) => /addCoordinates\(\s*$|data\s*:\s*$/.test(t.before)) || terr.sort((a, b) => b.v.data.length - a.v.data.length)[0];
    const init = coords.find((t) => /initial['"]?\s*:\s*$/.test(t.before));
    if (!init) return null; // without the starting position this isn't a game page we understand
    const mapAt = html.search(/['"]?\bmapId['"]?\s*:\s*\d+/);
    return {
      terrain: rowsOf(terrain.v),
      initial: rowsOf(init.v),
      gameId: numAfter(html, 'gameId'),
      mapId: mapAt >= 0 ? numAfter(html.slice(mapAt), 'mapId') : null,
      title: mapAt >= 0 ? strAfter(html, 'title', mapAt) : null,
      author: mapAt >= 0 ? strAfter(html, 'username', mapAt) : null,
      coinTurn: numAfter(html, 'coinTurn'),
      coinBase: numAfter(html, 'coinBase'),
    };
  }

  // What the user typed → { gameId, paths: [...] } or { error }
  function readLink(text) {
    const t = String(text || '').trim();
    if (!t) return { error: 'Paste the link of a game first.' };
    if (/^\d+$/.test(t)) return { gameId: +t, paths: ['/game/view.html', '/game/test.html'] };
    let u;
    try { u = new URL(/^[a-z]+:\/\//i.test(t) ? t : 'https://' + t.replace(/^\/+/, '')); } catch (e) { return { error: 'That doesn’t look like a link.' }; }
    if (!/(^|\.)tinyattack\.com$/i.test(u.hostname)) return { error: 'Only Tiny Attack game links work here (tinyattack.com/game/…).' };
    const id = u.searchParams.get('gameId');
    if (!id || !/^\d+$/.test(id)) return { error: 'That link has no game number in it (…?gameId=12345).' };
    const p = /^\/game\/(view|test)\.html$/i.test(u.pathname) ? u.pathname.toLowerCase() : '/game/view.html';
    return { gameId: +id, paths: [p, p === '/game/view.html' ? '/game/test.html' : '/game/view.html'] };
  }

  async function loadGame(link) {
    const L = readLink(link);
    if (L.error) throw new Error(L.error);
    let reached = false;
    for (const p of L.paths) {
      let res;
      try { res = await fetch(location.origin + p + '?gameId=' + L.gameId, { credentials: 'same-origin' }); } catch (e) { continue; }
      if (res.status < 500) reached = true; // the server answered (a 404: no such game)
      if (!res.ok) continue;
      const g = parseGamePage(await res.text());
      if (g) { if (g.gameId == null) g.gameId = L.gameId; g.page = p; return g; }
    }
    throw new Error(reached
      ? `Game ${L.gameId}: no map found in its page. Check the number, and that you can watch the game when you open the link.`
      : `Couldn’t load game ${L.gameId}. Check your connection and try again.`);
  }

  // ---------------------------------------------------------------------------
  // The editor: tables from its inline script, its globals
  // ---------------------------------------------------------------------------
  const ed = { tile: [], unit: [], color: [], skin: new Map(), defOf: new Map(), firstOf: new Map(), unitId: new Map() };
  function readTables() {
    for (const sc of document.scripts) {
      const t = sc.textContent || '';
      if (t.indexOf('canvas.onclick') < 0) continue;
      for (const name of ['tile', 'unit', 'color']) {
        const m = new RegExp('[\\s,]' + name + '\\s*=\\s*\\[').exec(t);
        if (!m) continue;
        const v = jsonAt(t, t.indexOf('[', m.index));
        if (Array.isArray(v)) ed[name] = v;
      }
    }
    ed.tile.forEach((t) => {
      if (!ed.skin.has(t.skinId)) ed.skin.set(t.skinId, t);
      if (!ed.firstOf.has(t.tileId)) ed.firstOf.set(t.tileId, t);
      if (t.isDefault && !ed.defOf.has(t.tileId)) ed.defOf.set(t.tileId, t);
    });
    ed.unit.forEach((u) => { if (!ed.unitId.has(u.unitId)) ed.unitId.set(u.unitId, u); });
    return ed.tile.length > 0;
  }
  const plainOf = (tileId) => ed.defOf.get(tileId) || ed.firstOf.get(tileId) || null;
  const typeName = (tileId) => { const t = plainOf(tileId); return t ? t.title : 'tile type ' + tileId; };
  const editorReady = () => ['setMapJson', 'setCoordinateJson', 'getMapJson', 'getCoordinateJson'].every((f) => typeof window[f] === 'function');
  function liveJson(fn) { try { return JSON.parse(window[fn]()); } catch (e) { return []; } }

  // ---------------------------------------------------------------------------
  // Check a game's map against the editor
  // ---------------------------------------------------------------------------
  // → { looks: [{skinId, tileId, n, units}], issues: [{kind, text, n}], counts }
  function analyse(g) {
    const looks = new Map(), unknownType = new Map(), issues = [];
    const tileAt = new Map();
    for (const r of g.terrain) {
      const k = r.x + ',' + r.y;
      if (!tileAt.has(k)) tileAt.set(k, r);
      if (!plainOf(r.tileId)) { unknownType.set(r.tileId, (unknownType.get(r.tileId) || 0) + 1); continue; }
      if (r.skinId == null) continue;
      const t = ed.skin.get(r.skinId);
      if (t && t.tileId === r.tileId) continue; // a look the editor has
      const L = looks.get(r.skinId) || { skinId: r.skinId, tileId: r.tileId, n: 0, keys: [] };
      L.n++; L.keys.push(k);
      looks.set(r.skinId, L);
    }
    for (const [tileId, n] of unknownType) issues.push({ kind: 'type', n, text: `${plural(n, 'tile')} of a type the editor doesn’t have (type ${tileId})` });
    const maxP = ed.color.length;
    let noUnit = new Map(), notAllowed = 0, noTile = 0, badPlayer = 0, notBase = 0;
    for (const c of g.initial) {
      const m = tileAt.get(c.x + ',' + c.y);
      if (!m || !plainOf(m.tileId)) { noTile++; continue; }
      if (c.tilePlayer != null && (c.tilePlayer < 1 || c.tilePlayer > maxP)) badPlayer++;
      else if (c.tilePlayer != null && !plainOf(m.tileId).isPlayer) notBase++;
      if (c.unitId == null) continue;
      const u = ed.unitId.get(c.unitId);
      if (!u) { const t = c.unitId; noUnit.set(t, (noUnit.get(t) || 0) + 1); continue; }
      if (c.unitPlayer == null || c.unitPlayer < 1 || c.unitPlayer > maxP) badPlayer++;
      else if (u.tileId.indexOf(m.tileId) < 0) notAllowed++;
    }
    for (const [id, n] of noUnit) issues.push({ kind: 'unit', n, text: `${plural(n, 'unit')} of a type the editor doesn’t have (unit ${id}${id === 11 ? ', “Capturing”' : ''})` });
    if (notAllowed) issues.push({ kind: 'rule', n: notAllowed, text: `${plural(notAllowed, 'unit')} on a tile ${notAllowed === 1 ? 'its' : 'their'} type can’t stand on` });
    if (badPlayer) issues.push({ kind: 'player', n: badPlayer, text: `${plural(badPlayer, 'base or unit', 'bases or units')} of a player number the editor doesn’t have (it has ${maxP} colours)` });
    if (notBase) issues.push({ kind: 'owner', n: notBase, text: `${plural(notBase, 'owner')} on a tile that can’t be owned` });
    if (noTile) issues.push({ kind: 'notile', n: noTile, text: `${plural(noTile, 'unit or owner', 'units or owners')} on a tile that isn’t on the map` });
    const xs = g.terrain.map((r) => r.x), ys = g.terrain.map((r) => r.y);
    const players = new Set();
    for (const c of g.initial) { if (c.tilePlayer) players.add(c.tilePlayer); if (c.unitPlayer) players.add(c.unitPlayer); }
    return {
      looks: [...looks.values()].sort((a, b) => b.n - a.n),
      issues,
      counts: {
        tiles: g.terrain.length,
        w: xs.length ? Math.max(...xs) - Math.min(...xs) + 1 : 0,
        h: ys.length ? Math.max(...ys) - Math.min(...ys) + 1 : 0,
        players: players.size,
        bases: g.initial.filter((c) => c.tilePlayer != null).length,
        units: g.initial.filter((c) => c.unitId != null).length,
      },
    };
  }

  // the looks of a tile type the editor offers you (its tile list), the default first
  const looksOf = (tileId) => { const all = ed.tile.filter((t) => t.tileId === tileId); return all.filter((t) => t.isDefault).concat(all.filter((t) => !t.isDefault)); };
  // what a choice for a missing look turns into: null = leave out, else the editor's tile entry
  function choiceTile(tileId, v) {
    if (v === 'skip') return null;
    if (v != null && v !== 'plain') { const t = ed.skin.get(+v); if (t && t.tileId === tileId) return t; }
    return plainOf(tileId);
  }

  // The editor's arrays for this game; choice: skinId → 'plain' | 'skip' | another look's skinId
  function build(g, choice) {
    const map = [], out = new Set(), maxP = ed.color.length;
    for (const r of g.terrain) {
      const k = r.x + ',' + r.y;
      const plain = plainOf(r.tileId);
      if (!plain) { out.add(k); continue; }
      const e = { x: r.x, y: r.y, tileId: r.tileId };
      if (r.skinId != null) {
        const t = ed.skin.get(r.skinId);
        if (t && t.tileId === r.tileId) { if (!t.isDefault) e.skinId = r.skinId; }
        else {
          const c = choiceTile(r.tileId, choice[r.skinId]);
          if (!c) { out.add(k); continue; }
          if (!c.isDefault) e.skinId = c.skinId; // the plain look: no skinId, like the editor
        }
      }
      map.push(e);
    }
    const tileAt = new Map();
    for (const m of map) { const k = m.x + ',' + m.y; if (!tileAt.has(k)) tileAt.set(k, m); }
    const coord = [];
    for (const c of g.initial) {
      const k = c.x + ',' + c.y, m = tileAt.get(k);
      if (!m) continue;
      const t = plainOf(m.tileId);
      let tilePlayer = c.tilePlayer != null && t.isPlayer && c.tilePlayer >= 1 && c.tilePlayer <= maxP ? c.tilePlayer : null;
      let unitId = null, unitPlayer = null;
      const u = c.unitId != null ? ed.unitId.get(c.unitId) : null;
      if (u && c.unitPlayer >= 1 && c.unitPlayer <= maxP && u.tileId.indexOf(m.tileId) >= 0) { unitId = c.unitId; unitPlayer = c.unitPlayer; }
      if (tilePlayer === null && unitId === null) continue;
      coord.push({ x: c.x, y: c.y, unitId, unitPlayer, tilePlayer });
    }
    return { map, coord, left: out.size };
  }

  function apply(g, choice, fill) {
    const r = build(g, choice);
    const me = window.TA && window.TA.mapEditor;
    if (me && typeof me.record === 'function') { try { me.record(null); } catch (e) { /* ignore */ } } // unrecorded changes first
    // coordinates off first: the editor draws a tile with its owner's picture, and a new tile
    // under an old owner (or an old unit on a new tile) would break its redraw
    window.setCoordinateJson('[]');
    window.setMapJson(JSONstringify(r.map));
    window.setCoordinateJson(JSONstringify(r.coord));
    const form = document.querySelector('#editor') && document.querySelector('#editor').closest('form');
    const set = (name, v) => {
      const el = form && form.querySelector('[name="' + name + '"]');
      if (!el || v == null) return;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (fill.title) set('title', g.title);
    if (fill.coins) { set('coinTurn', g.coinTurn); set('coinBase', g.coinBase); }
    if (me && typeof me.record === 'function') {
      const most = new Map();
      for (const m of r.map) most.set(m.tileId, (most.get(m.tileId) || 0) + 1);
      const top = [...most].sort((a, b) => b[1] - a[1])[0], pl = top && plainOf(top[0]);
      try { me.record({ kind: 'tile', img: pl ? skinSrc(pl.skinId, 0) : CDN + 'general/void.png?t=0', name: 'Imported map', spec: 'game ' + g.gameId + (g.title ? ' · ' + g.title : ''), brush: null, x: null, y: null }); } catch (e) { /* ignore */ }
    }
    return r;
  }

  // ---------------------------------------------------------------------------
  // UI: a button above the editor, a dialog
  // ---------------------------------------------------------------------------
  const CSS = `
.ta-mi{font-family:inherit;color:#071923}
.ta-mi-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:4px 0 10px}
.ta-mi .ta-mi-blue{background:#35B9FF;border:1px solid #35B9FF;color:#071923;font-weight:700}
.ta-mi .ta-mi-blue:hover,.ta-mi .ta-mi-blue:focus{background:#2b94cc;border-color:#2b94cc;color:#071923}
.ta-mi .ta-mi-blue:disabled{background:#e9ecef;border-color:#e9ecef;color:#6c757d}
.ta-mi-done{font-size:14px;color:#596267}
.ta-mi-done b{color:#071923}
.ta-mi-back{position:fixed;inset:0;background:rgba(7,25,35,.35);z-index:1060}
.ta-mi-win{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,calc(100vw - 24px));max-height:calc(100vh - 24px);display:flex;flex-direction:column;background:#fff;border:1px solid #ced4da;border-radius:10px;box-shadow:0 8px 24px rgba(7,25,35,.2);z-index:1061;font-size:14px;text-align:left}
.ta-mi-head{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 8px 16px;border-bottom:1px solid #dee2e6;flex-shrink:0}
.ta-mi-title{font-family:'Istok Web',sans-serif;font-weight:700;font-size:16px}
.ta-mi-x{border:0;background:transparent;width:30px;height:30px;border-radius:6px;display:grid;place-items:center;color:#596267;cursor:pointer}
.ta-mi-x:hover{background:#f1f3f5}
.ta-mi-body{padding:14px 16px;overflow-y:auto;min-height:0}
.ta-mi-foot{display:flex;gap:8px;justify-content:flex-end;padding:10px 16px 14px;border-top:1px solid #dee2e6;flex-shrink:0}
.ta-mi-label{display:block;font-family:'Istok Web',sans-serif;font-weight:700;font-size:13px;text-transform:uppercase;color:#777;margin:14px 0 6px}
.ta-mi-label:first-child{margin-top:0}
.ta-mi-sub{font-size:13px;color:#596267}
.ta-mi-in{display:flex;gap:8px;margin-top:10px}
.ta-mi-in input{flex:1 1 auto;min-width:0}
.ta-mi-err{color:#b02a37;margin-top:8px;font-size:13px}
.ta-mi-card{border:1px solid #dee2e6;border-radius:8px;padding:10px 12px}
.ta-mi-card b{font-size:15px}
.ta-mi-stats{font-size:13px;color:#596267;margin-top:2px}
.ta-mi-look{display:flex;align-items:center;gap:10px;padding:4px 0}
.ta-mi-look img{width:32px;height:34px;image-rendering:pixelated;flex-shrink:0}
.ta-mi-look .ta-mi-lt{flex:1 1 auto;min-width:0}
.ta-mi-look .ta-mi-l1{font-weight:700}
.ta-mi-look .ta-mi-l2{font-size:12px;color:#596267}
.ta-mi-arrow{color:#adb5bd;flex-shrink:0}
.ta-mi-pickb{display:inline-flex;align-items:center;gap:6px;flex-shrink:0;height:40px;padding:2px 8px 2px 4px;max-width:210px}
.ta-mi-pickb img{width:30px;height:32px}
.ta-mi-pickb span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.ta-mi-pickb.open{border-color:#35B9FF!important;box-shadow:0 0 0 2px rgba(53,185,255,.35)}
.ta-mi-grid{border:1px solid #dee2e6;border-radius:8px;background:#f8f9fa;padding:8px;margin:2px 0 8px 42px}
.ta-mi-grid .ta-mi-gl{font-size:12px;color:#596267;margin-bottom:6px}
.ta-mi-cells{display:flex;flex-wrap:wrap;gap:4px}
.ta-mi-cell{width:46px;height:48px;border:1px solid transparent;border-radius:6px;background:#fff;padding:0;display:grid;place-items:center;cursor:pointer}
.ta-mi-cell img{width:36px;height:38px;image-rendering:pixelated}
.ta-mi-cell:hover{border-color:#ced4da}
.ta-mi-cell[aria-pressed=true]{border-color:#35B9FF;box-shadow:inset 0 0 0 1px #35B9FF;background:#e6f6ff}
.ta-mi-cell:focus-visible{outline:2px solid #1b5d80;outline-offset:1px}
.ta-mi-cell.skip{width:auto;padding:0 10px;font-size:12px;color:#596267}
.ta-mi-gname{font-size:12px;color:#384147;margin-top:6px;min-height:16px}
.ta-mi-all{display:flex;align-items:center;gap:6px;justify-content:flex-end;margin:-2px 0 4px;font-size:13px;color:#596267}
.ta-mi-warn{display:flex;gap:8px;align-items:flex-start;padding:3px 0}
.ta-mi-warn:before{content:"!";flex-shrink:0;width:18px;height:18px;border-radius:50%;background:#ffd538;color:#071923;font-weight:700;font-size:12px;display:grid;place-items:center;margin-top:1px}
.ta-mi .form-check{margin:4px 0}
.ta-mi-note{background:#f1f3f5;border-radius:8px;padding:8px 10px;font-size:13px;color:#384147;margin-top:14px}`;

  let row = null, win = null, back = null, doneEl = null;
  let st = { step: 'link', link: '', err: '', game: null, ana: null, choice: {}, openLook: null, fill: { title: true, coins: true }, busy: false };

  function mountButton() {
    const editor = document.getElementById('editor');
    if (!editor || row) return !!row;
    if (!document.getElementById('ta-mi-css')) {
      const s = document.createElement('style');
      s.id = 'ta-mi-css';
      s.textContent = CSS;
      document.head.appendChild(s);
    }
    row = document.createElement('div');
    row.className = 'ta-mi ta-mi-row';
    row.innerHTML = `<button type="button" class="btn btn-sm ta-mi-blue" data-act="open">Import from a game…</button><span class="ta-mi-done" role="status"></span>`;
    doneEl = row.querySelector('.ta-mi-done');
    row.querySelector('[data-act=open]').addEventListener('click', open);
    editor.parentNode.insertBefore(row, editor);
    return true;
  }

  function open() {
    if (win) return;
    readTables();
    st = Object.assign(st, { step: 'link', err: '', game: null, ana: null, choice: {}, openLook: null, busy: false });
    back = document.createElement('div');
    back.className = 'ta-mi-back';
    back.addEventListener('mousedown', close);
    win = document.createElement('section');
    win.className = 'ta-mi ta-mi-win';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Import a map from a game');
    win.addEventListener('click', onClick);
    win.addEventListener('change', onChange);
    win.addEventListener('input', (e) => { if (e.target.name === 'ta-mi-link') st.link = e.target.value; });
    // keys typed here stay here: the editor's number keys would change the player colour
    win.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); if (st.openLook != null) { const id = st.openLook; st.openLook = null; renderKeep('[data-act=pick-open][data-skin="' + id + '"]'); } else close(); }
      else if (e.key === 'Enter' && e.target.name === 'ta-mi-link') { e.preventDefault(); load(); }
    });
    document.body.appendChild(back);
    document.body.appendChild(win);
    render();
  }
  function close() {
    if (!win) return;
    win.remove(); back.remove();
    win = back = null;
  }

  function render() {
    if (!win) return;
    let body = '', foot = '';
    if (st.step === 'link') {
      body = `<span class="ta-mi-label">Game link</span>
<div class="ta-mi-sub">Paste the link of a game played on the map, any game you can watch. Its starting position is imported: the terrain, who owns which base and the starting units.</div>
<div class="ta-mi-in"><input type="text" class="form-control form-control-sm" name="ta-mi-link" placeholder="https://www.tinyattack.com/game/test.html?gameId=…" value="${esc(st.link)}" autocomplete="off" spellcheck="false" ${st.busy ? 'disabled' : ''}>
<button type="button" class="btn btn-sm ta-mi-blue" data-act="load" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Loading…' : 'Load'}</button></div>
${st.err ? `<div class="ta-mi-err" role="alert">${esc(st.err)}</div>` : ''}`;
      foot = `<button type="button" class="btn btn-sm btn-light border" data-act="close">Cancel</button>`;
    } else {
      const g = st.game, a = st.ana, c = a.counts;
      const mapLine = [g.mapId ? 'map ' + g.mapId : '', g.author ? 'by ' + esc(g.author) : ''].filter(Boolean).join(' ');
      body = `<div class="ta-mi-card"><b>${esc(g.title || 'Map of game ' + g.gameId)}</b>
<div class="ta-mi-stats">From game ${g.gameId}${mapLine ? ' · ' + mapLine : ''}</div>
<div class="ta-mi-stats">${fmt(c.tiles)} tiles · ${c.w} × ${c.h} · ${plural(c.players, 'player')} · ${plural(c.bases, 'owned base')} · ${plural(c.units, 'starting unit')}</div></div>`;
      if (a.looks.length) {
        const tiles = a.looks.reduce((s, L) => s + L.n, 0);
        body += `<span class="ta-mi-label">Cosmetic tiles you can’t use here · ${a.looks.length}</span>
<div class="ta-mi-sub" style="margin-bottom:6px">${plural(tiles, 'tile')} use${tiles === 1 ? 's' : ''} a look the editor doesn’t offer you. Click the look on the right to pick one you have instead, or leave the tiles out.</div>
${a.looks.length > 1 ? `<div class="ta-mi-all">All: <button type="button" class="btn btn-sm btn-light border" data-act="all" data-v="plain">Plain look</button><button type="button" class="btn btn-sm btn-light border" data-act="all" data-v="skip">Leave out</button></div>` : ''}` +
          a.looks.map(lookRow).join('');
      }
      if (a.issues.length) {
        body += `<span class="ta-mi-label">Left out</span>` + a.issues.map((i) => `<div class="ta-mi-warn">${esc(i.text)}</div>`).join('');
      }
      const fills = [];
      if (g.title) fills.push(`<div class="form-check"><input class="form-check-input" type="checkbox" id="ta-mi-ft" data-fill="title" ${st.fill.title ? 'checked' : ''}><label class="form-check-label" for="ta-mi-ft">Title: ${esc(g.title)}</label></div>`);
      if (g.coinTurn != null || g.coinBase != null) fills.push(`<div class="form-check"><input class="form-check-input" type="checkbox" id="ta-mi-fc" data-fill="coins" ${st.fill.coins ? 'checked' : ''}><label class="form-check-label" for="ta-mi-fc">Coins per turn ${g.coinTurn != null ? fmt(g.coinTurn) : '–'} · per base ${g.coinBase != null ? fmt(g.coinBase) : '–'}</label></div>`);
      if (fills.length) body += `<span class="ta-mi-label">Also fill in</span>${fills.join('')}<div class="ta-mi-sub">Coins at the start of the game and the description aren’t in the game page: set them yourself.</div>`;
      const now = liveJson('getMapJson'), meOn = !!(window.TA && window.TA.mapEditor && window.TA.mapEditor.record);
      const real = now.length > 1 || (now.length === 1 && !(now[0].x === 0 && now[0].y === 0 && now[0].tileId === 5) ) || liveJson('getCoordinateJson').length;
      body += `<div class="ta-mi-note">${real ? `Replaces the ${plural(now.length, 'tile')} now in the editor. ` : ''}Nothing is saved until you press Submit. ${meOn ? 'Undo (Ctrl+Z) takes the import back.' : 'Reloading the page brings back the last saved map.'}</div>`;
      foot = `<button type="button" class="btn btn-sm btn-light border" data-act="again">Other game</button><button type="button" class="btn btn-sm btn-light border" data-act="close">Cancel</button><button type="button" class="btn btn-sm ta-mi-blue" data-act="import">Import</button>`;
    }
    win.innerHTML = `<div class="ta-mi-head"><span class="ta-mi-title">Import a map from a game</span><button type="button" class="ta-mi-x" data-act="close" aria-label="Close">${'<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'}</button></div>
<div class="ta-mi-body">${body}</div><div class="ta-mi-foot">${foot}</div>`;
    const inp = win.querySelector('[name=ta-mi-link]');
    if (inp && !st.busy) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }

  // one missing look: its picture → what it becomes (a button that opens the looks you have)
  function lookRow(L) {
    const v = st.choice[L.skinId], c = choiceTile(L.tileId, v), open = st.openLook === L.skinId;
    const name = (t) => t.isDefault ? 'Plain ' + typeName(t.tileId) : t.title;
    const now = c ? name(c) : 'Leave out';
    let html = `<div class="ta-mi-look"><img src="${esc(skinSrc(L.skinId, 0))}" alt="">
<span class="ta-mi-lt"><span class="ta-mi-l1">${esc(typeName(L.tileId))} · look ${L.skinId}</span><span class="ta-mi-l2" style="display:block">${plural(L.n, 'tile')}</span></span>
<span class="ta-mi-arrow" aria-hidden="true">→</span>
<button type="button" class="btn btn-light border ta-mi-pickb${open ? ' open' : ''}" data-act="pick-open" data-skin="${L.skinId}" aria-expanded="${open}" title="Pick the look for these tiles">${c ? `<img src="${esc(skinSrc(c.skinId, 0))}" alt="">` : ''}<span>${esc(now)}</span><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button></div>`;
    if (open) {
      const looks = looksOf(L.tileId);
      html += `<div class="ta-mi-grid" role="group" aria-label="Looks for ${esc(typeName(L.tileId))}"><div class="ta-mi-gl">Your ${esc(typeName(L.tileId))} looks · ${looks.length}</div><div class="ta-mi-cells">` +
        looks.map((t) => `<button type="button" class="ta-mi-cell" data-act="pick" data-skin="${L.skinId}" data-v="${t.isDefault ? 'plain' : t.skinId}" aria-pressed="${!!c && c.skinId === t.skinId}" title="${esc(name(t))}" aria-label="${esc(name(t))}"><img src="${esc(skinSrc(t.skinId, 0))}" alt=""></button>`).join('') +
        `<button type="button" class="ta-mi-cell skip" data-act="pick" data-skin="${L.skinId}" data-v="skip" aria-pressed="${!c}">Leave out</button></div><div class="ta-mi-gname">${esc(now)}</div></div>`;
    }
    return html;
  }

  async function load() {
    if (st.busy) return;
    const inp = win && win.querySelector('[name=ta-mi-link]');
    if (inp) st.link = inp.value;
    st.busy = true; st.err = ''; render();
    try {
      const g = await loadGame(st.link);
      if (!readTables() && !ed.tile.length) throw new Error('Couldn’t read the editor’s tiles on this page.');
      st.game = g; st.ana = analyse(g); st.choice = {}; st.step = 'report';
    } catch (e) { st.err = e.message || String(e); }
    st.busy = false;
    render();
  }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'close') close();
    else if (act === 'load') load();
    else if (act === 'again') { st.step = 'link'; st.err = ''; render(); }
    else if (act === 'all') { for (const L of st.ana.looks) st.choice[L.skinId] = b.dataset.v; st.openLook = null; render(); }
    else if (act === 'pick-open') { const id = +b.dataset.skin; st.openLook = st.openLook === id ? null : id; renderKeep('[data-act=pick-open][data-skin="' + id + '"]'); }
    else if (act === 'pick') { st.choice[b.dataset.skin] = b.dataset.v; st.openLook = null; renderKeep('[data-act=pick-open][data-skin="' + b.dataset.skin + '"]'); }
    else if (act === 'import') doImport();
  }
  // re-render, keep the scroll position and put the focus back on an element
  function renderKeep(sel) {
    const body = win.querySelector('.ta-mi-body'), y = body ? body.scrollTop : 0;
    render();
    const nb = win.querySelector('.ta-mi-body');
    if (nb) nb.scrollTop = y;
    const el = sel && win.querySelector(sel);
    if (el) { el.focus({ preventScroll: true }); const g = el.closest('.ta-mi-look'); const grid = g && g.nextElementSibling; if (grid && grid.classList.contains('ta-mi-grid')) { const r = grid.getBoundingClientRect(), br = nb.getBoundingClientRect(); if (r.bottom > br.bottom) nb.scrollTop += r.bottom - br.bottom + 8; } }
  }
  function onChange(e) {
    const t = e.target;
    if (t.dataset.fill) st.fill[t.dataset.fill] = t.checked;
  }

  function doImport() {
    if (!editorReady()) { st.err = 'The editor is still loading. Try again in a moment.'; return; }
    const g = st.game;
    const r = apply(g, st.choice, { title: st.fill.title && !!g.title, coins: st.fill.coins });
    close();
    const skipped = r.left ? ` · ${plural(r.left, 'tile')} left out` : '';
    doneEl.innerHTML = `<b>Imported ${plural(r.map.length, 'tile')}</b> from game ${g.gameId}${skipped}. Check it, then Submit to save.`;
    lastImport = { gameId: g.gameId, tiles: r.map.length, coords: r.coord.length, left: r.left };
  }
  let lastImport = null;

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  let tries = 0;
  const wait = setInterval(() => {
    tries++;
    if (document.getElementById('editor') && document.body) { clearInterval(wait); mountButton(); }
    else if (tries > 600) clearInterval(wait);
  }, 100);

  window.TA = window.TA || {};
  window.TA.mapImport = {
    version: VERSION, parseGamePage, readLink, loadGame, analyse: (g) => { readTables(); return analyse(g); },
    build: (g, choice) => { readTables(); return build(g, choice || {}); }, open, close,
    get last() { return lastImport; },
  };
})();