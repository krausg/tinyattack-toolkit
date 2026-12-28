# Tiny Attack toolkit

Userscripts for [Tiny Attack](https://www.tinyattack.com/) that make the game nicer to play.
They run in a userscript manager: Tampermonkey, Violentmonkey or Greasemonkey.

## Install

1. Install a userscript manager in your browser.
2. Open a script's `.user.js` file below and click **Raw**. Your userscript manager offers to install it.
3. It updates by itself from here.

**All at once:** download [tinyattack-toolkit-all.zip](https://github.com/krausg/tinyattack-toolkit/releases/download/all-scripts/tinyattack-toolkit-all.zip)
(always the newest released versions). In Tampermonkey: Dashboard → *Utilities* → *Import from file* → the zip, then
install all. Each script updates by itself from here afterwards; turn off the ones you don't want.

Some scripts need another one: the shared **Library**, or the one named in the *Needs* column. Install that first.
Optional: **Settings**, one window for the settings and hotkeys of all scripts.

| Script | What it does | Needs | Changes |
|---|---|---|---|
| [Library](scripts/library/library.user.js) | Shared base for the scripts. Does nothing visible by itself. |  | [1.0.0](scripts/library/CHANGELOG.md) |
| [Settings](scripts/settings/settings.user.js) | One settings window for all scripts. |  | [1.0.0](scripts/settings/CHANGELOG.md) |
| [Tile Manager](scripts/tile-manager/tile-manager.user.js) | Swap the look of the board's tiles: single tiles or whole tilesets, with animations, import and export. |  | [1.0.0](scripts/tile-manager/CHANGELOG.md) |
| [Tile Animation](scripts/tile-animation/tile-animation.user.js) | Plays your tileset's animations on the board. | Tile Manager | [1.0.0](scripts/tile-animation/CHANGELOG.md) |
| [Action Preview](scripts/action-preview/action-preview.user.js) | The odds of an attack or fix before you click, what an enemy can reach next turn, who must go first, pinned ranges. |  | [1.0.0](scripts/action-preview/CHANGELOG.md) |
| [Bulk Move](scripts/bulk-move/bulk-move.user.js) | Select many units and gather them around a tile, in a line, or in a formation you paint. |  | [1.0.0](scripts/bulk-move/CHANGELOG.md) |
| [Chat Tiles](scripts/chat-tiles/chat-tiles.user.js) | Coordinates in the chat become links to the tile. |  | [1.0.0](scripts/chat-tiles/CHANGELOG.md) |
| [Direct Attack](scripts/direct-attack/direct-attack.user.js) | Move and attack in one gesture: press on the enemy, drag to the tile to attack from, let go. |  | [1.0.0](scripts/direct-attack/CHANGELOG.md) |
| [Map Editor+](scripts/map-editor/map-editor.user.js) | Undo, history, drag to paint and fast drawing for the map editor. |  | [1.0.0](scripts/map-editor/CHANGELOG.md) |
| [Map Import](scripts/map-import/map-import.user.js) | Map editor: import a map from any game played on it. |  | [1.0.0](scripts/map-import/CHANGELOG.md) |
| [Mini-map](scripts/mini-map/mini-map.user.js) | Floating map of the whole board with overlays and a history slider. |  | [1.0.0](scripts/mini-map/CHANGELOG.md) |
| [Nuke Concede](scripts/nuke-concede/nuke-concede.user.js) | The Concede button under a lid, and an ending with a bang. | Library | [1.0.0](scripts/nuke-concede/CHANGELOG.md) |
| [Plan Mode](scripts/plan-mode/plan-mode.user.js) | Plan your turn on a copy of the board. | Action Preview | [1.0.0](scripts/plan-mode/CHANGELOG.md) |
| [Player Stats](scripts/player-stats/player-stats.user.js) | Scoreboard, units table and history charts of all players. |  | [1.0.0](scripts/player-stats/CHANGELOG.md) |
| [Quick Actions](scripts/quick-actions/quick-actions.user.js) | Capture, heal, undo and deselect right on the unit. | Library | [1.0.0](scripts/quick-actions/CHANGELOG.md) |
| [Radial Build](scripts/radial-build/radial-build.user.js) | The build window as a honeycomb around the base. |  | [1.0.0](scripts/radial-build/CHANGELOG.md) |
| [Replay Control](scripts/replay-control/replay-control.user.js) | A better replay on the real map: pick players, step, change the speed, watch one area. |  | [1.0.0](scripts/replay-control/CHANGELOG.md) |
| [Time-lapse](scripts/timelapse/timelapse.user.js) | A match as a time-lapse on a clean minimap, with GIF and MP4 download. |  | [1.0.0](scripts/timelapse/CHANGELOG.md) |

## Folders

```
scripts/<name>/<name>.user.js   the script, exactly as you install it
scripts/<name>/CHANGELOG.md     what changed in each released version, newest first
```

Only released versions are here. Each release is one pull request with its changelog entry.

## Credits

- Action Preview writes the wound bonus in **a dripping marker** by wickhop (Wick van den Belt, 2011), a freeware font,
  cut down to "+" and the digits 0–9 and embedded in the script.

## Licence

MIT, see [LICENSE](LICENSE). The font named under Credits is its designer's, under its own freeware terms, not MIT.
