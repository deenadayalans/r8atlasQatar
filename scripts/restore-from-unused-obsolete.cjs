/**
 * Restore files from UNUSED_OBSOLETE/ back to src/ (undo step 2).
 * Run from repo root: node scripts/restore-from-unused-obsolete.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const srcRoot = path.join(root, 'UNUSED_OBSOLETE');

const moves = [
  ['src/js/modules/animations.js', 'src/js/modules/animations.js'],
  ['src/js/plugins/leaflet-moving-marker.js', 'src/js/plugins/leaflet-moving-marker.js'],
  ['src/js/plugins/leaflet-trackplayer.js', 'src/js/plugins/leaflet-trackplayer.js'],
  ['src/js/plugins/AnimatedMarker.js', 'src/js/plugins/AnimatedMarker.js'],
];

let n = 0;
for (const [rel] of moves) {
  const from = path.join(srcRoot, rel);
  const to = path.join(root, rel);
  if (!fs.existsSync(from)) {
    console.warn('[skip] not in UNUSED_OBSOLETE:', rel);
    continue;
  }
  if (fs.existsSync(to)) {
    console.warn('[skip] destination already exists:', rel);
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  console.log('restored', rel);
  n++;
}
console.log(n ? `Done. Restored ${n} file(s).` : 'Nothing to restore.');
