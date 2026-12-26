// ==UserScript==
// @name         Tiny Attack - Tile Animation
// @namespace    https://www.tinyattack.com/
// @version      1.0.0
// @updateURL    https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/tile-animation/tile-animation.user.js
// @downloadURL  https://raw.githubusercontent.com/krausg/tinyattack-toolkit/main/scripts/tile-animation/tile-animation.user.js
// @description  Brings the board to life: plays the animations of your tileset (Tile Manager) on the map. Now and then on a few tiles you can see, when the mouse is over a tile, when a unit enters or leaves it, or all the time (moving water). Each of these can be switched off in the Settings window. Only the picture changes: nothing is sent. Needs the Tile Manager script. Works on the classic (view.html) and the beta (test.html) frontend.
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
 * This script only decides when and where; Tile Manager (0.3.0 or newer) keeps the pictures and
 * draws. An animation says itself when it may play (its "play", set in Tile Manager):
 *   once = any of the ways below, loop = always running, idle / hover / unit = only that way.
 *
 * Tiles with a unit on them stay still. When a unit enters, the animation plays behind it.
 * With "reduce motion" switched on in the system, nothing starts by itself (only the mouse).
 *
 * Console: TA.tileAnimation.set(key, value), .state()
 */

function taTileAnimationPage() {
  'use strict';
  const ID = 'tile-animation', VERSION = '1.0.0', TAG = '[TA-tile-animation]', w = window;
  try { if (JSON.parse(localStorage.getItem('ta-settings:off') || '[]').includes(ID)) { console.log(TAG, 'turned off in Settings'); return; } } catch (e) { /* storage blocked: run */ }

  const SKEY = 'ta-tileanim', DEFAULTS = { loops: true, idle: true, often: 'normal', hover: true, unit: 'both' };
  // time between two starts (ms, from–to) and how many may play at once
  const OFTEN = { calm: [4000, 8000, 2], normal: [1200, 3000, 4], busy: [250, 800, 14] };
  let S = Object.assign({}, DEFAULTS);
  try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* defaults */ }
  const save = () => { try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* not kept */ } };
  const pick = (l) => l[Math.floor(Math.random() * l.length)];
  const calm = w.matchMedia ? w.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  const M = () => { const m = w.TA && w.TA.tileManager; return m && m.anims ? m : null; };
  let anims = {}, any = false, looped = false, next = 0, units = null, over = '', beat = 0;
  // the numbers of a tile type's animations that may play this way
  const ways = (skin, way) => (anims[skin] || []).reduce((l, a, n) => (a.play === way || (a.play === 'once' && way !== 'loop') ? l.concat(n) : l), []);
  function start(t, way) { const l = ways(t.skin, way); return l.length > 0 && M().play(t.x, t.y, pick(l), { unit: way === 'unit' }); }

  function changed() { // another tileset, or another animation in it
    const m = M(); anims = m ? m.anims() : {}; any = Object.keys(anims).length > 0; looped = false; units = null; over = '';
    join();
  }
  function step() {
    const m = M();
    if (!m || !any || document.hidden) { units = null; return; }
    beat++;
    const own = !calm.matches; // may something start by itself?
    // units that came or went; more than a few at once = the board was loaded or replayed
    if (own && S.unit !== 'off') {
      const now = new Set(m.units()), was = units; units = now;
      if (was) {
        const gone = [...was].filter((k) => !now.has(k)), here = [...now].filter((k) => !was.has(k));
        if (gone.length + here.length > 0 && gone.length + here.length <= 8) {
          const see = new Map(m.tiles().map((t) => [t.x + ',' + t.y, t]));
          for (const k of (S.unit !== 'enter' ? gone : []).concat(S.unit !== 'leave' ? here : [])) if (see.has(k)) start(see.get(k), 'unit');
        }
      }
    } else units = null;
    if (beat % 2) return;
    const loops = own && S.loops, tNow = performance.now(), idle = own && S.idle && tNow >= next;
    if (!loops && looped) { m.loops([]); looped = false; }
    if (!loops && !idle) return;
    const tiles = m.tiles().filter((t) => !t.unit && anims[t.skin]);
    if (loops) {
      const l = []; for (const t of tiles) { const n = ways(t.skin, 'loop'); if (n.length) l.push([t.x, t.y, n[0]]); }
      if (l.length || looped) m.loops(l); looped = l.length > 0;
    }
    if (idle) {
      const [a, b, max] = OFTEN[S.often] || OFTEN.normal; next = tNow + a + Math.random() * (b - a);
      if (m.playing().short >= max) return;
      // first a tile type, then one of its tiles: rare tiles get their turn too
      const types = new Map(); for (const t of tiles) if (ways(t.skin, 'idle').length) { if (!types.has(t.skin)) types.set(t.skin, []); types.get(t.skin).push(t); }
      if (types.size) start(pick(pick([...types.values()])), 'idle');
    }
  }
  function onMove(e) {
    if (!S.hover || !any || e.buttons || e.pointerType === 'touch') return;
    const m = M(), t = m && m.at(e.clientX, e.clientY), k = t ? t.x + ',' + t.y : '';
    if (k === over) return;
    over = k; if (t && !t.unit) start(t, 'hover');
  }

  // ---- settings window (settings.user.js), if installed ----------------------
  function set(key, v) {
    if (!(key in DEFAULTS)) return;
    S[key] = v; save(); next = 0; units = null;
    document.dispatchEvent(new CustomEvent('ta-settings:changed', { detail: { id: ID } }));
  }
  const def = {
    id: ID, name: 'Tile Animation', version: VERSION, category: 'Look', canTurnOff: true, uses: [], description: '',
    options: [
      { key: 'idle', type: 'bool', label: 'Now and then, by itself', help: 'A few of the tiles you can see come to life.' },
      { key: 'often', type: 'choice', label: 'How often', choices: [{ value: 'calm', label: 'Calm' }, { value: 'normal', label: 'Normal' }, { value: 'busy', label: 'Busy' }], when: (v) => v.idle },
      { key: 'hover', type: 'bool', label: 'Mouse over a tile' },
      { key: 'unit', type: 'choice', label: 'When a unit moves', choices: [{ value: 'both', label: 'Enters or leaves' }, { value: 'enter', label: 'Enters' }, { value: 'leave', label: 'Leaves' }, { value: 'off', label: 'Off' }] },
      { key: 'loops', type: 'bool', label: 'Always running animations', help: 'For example moving water, if your tileset has it.' },
    ],
    get: () => S, defaults: () => Object.assign({}, DEFAULTS), set, reset() { S = Object.assign({}, DEFAULTS); set('idle', true); },
  };
  function join() {
    def.description = 'Plays the animations of your tileset on the map. ' + (!M() ? 'Needs the Tile Manager script (0.3.0 or newer).' : !any ? 'The tileset that is on has none: add some in Tile Manager.' : '');
    document.dispatchEvent(new CustomEvent('ta-settings:register', { detail: def }));
  }

  document.addEventListener('ta-settings:hello', join);
  document.addEventListener('ta-tiles:changed', changed);
  document.addEventListener('pointermove', onMove, { passive: true, capture: true });
  changed();
  setInterval(() => { try { step(); } catch (e) { console.error(TAG, e); } }, 125);
  w.TA = Object.assign(w.TA || {}, { tileAnimation: { version: VERSION, set, state: () => ({ settings: Object.assign({}, S), tileManager: !!M(), types: Object.keys(anims).length, playing: M() ? M().playing() : null }) } });
}

// Inject into the page context (Tampermonkey, Violentmonkey and Greasemonkey 4 alike).
(function inject() {
  const run = () => { const s = document.createElement('script'); s.textContent = '(' + taTileAnimationPage.toString() + ')();'; (document.head || document.documentElement).appendChild(s); s.remove(); };
  if (document.documentElement) { run(); return; }
  const obs = new MutationObserver(() => { if (document.documentElement) { obs.disconnect(); run(); } });
  obs.observe(document, { childList: true });
})();
