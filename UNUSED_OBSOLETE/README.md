# Unused / obsolete (staging)

These files are **not referenced** by `index.html` (the live app uses `pathanimations.js` + `leaflet-animatedmarker.js`). They belong here after **step 2** so you can test and revert easily.

## Contents (expected paths under this folder)

| Path under `UNUSED_OBSOLETE/` | Notes |
|--------------------------------|--------|
| `src/js/modules/animations.js` | Old `AnimationSystem`; replaced by `pathanimations.js`. |
| `src/js/plugins/leaflet-moving-marker.js` | Never loaded by `index.html`. |
| `src/js/plugins/leaflet-trackplayer.js` | Never loaded by `index.html`. |
| `src/js/plugins/AnimatedMarker.js` | Older duplicate; app uses `leaflet-animatedmarker.js`. |

## Move into this folder (one-time)

From repo root, use **Command Prompt** or **npm** (if Cursor’s terminal blocks scripts on your machine):

```bat
npm run unused:move
```

Or double-click **`move-unused.cmd`** in the repo root.

## Restore into `src/` (undo)

```bat
npm run unused:restore
```

After you are confident, delete this whole folder.
