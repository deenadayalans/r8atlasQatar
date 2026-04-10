/**
 * Step 2: Move unused JS (not loaded by index.html) into UNUSED_OBSOLETE/.
 * Run from repo root: node scripts/move-to-unused-obsolete.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const destRoot = path.join(root, 'UNUSED_OBSOLETE');

const moves = [
  ['src/js/modules/animations.js', 'src/js/modules/animations.js'],
  ['src/js/plugins/leaflet-moving-marker.js', 'src/js/plugins/leaflet-moving-marker.js'],
  ['src/js/plugins/leaflet-trackplayer.js', 'src/js/plugins/leaflet-trackplayer.js'],
  ['src/js/plugins/AnimatedMarker.js', 'src/js/plugins/AnimatedMarker.js'],
];

let n = 0;
for (const [rel] of moves) {
  const from = path.join(root, rel);
  const to = path.join(destRoot, rel);
  if (!fs.existsSync(from)) {
    console.warn('[skip] not found:', rel);
    continue;
  }
  if (fs.existsSync(to)) {
    console.warn('[skip] already in UNUSED_OBSOLETE:', rel);
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  console.log('moved', rel);
  n++;
}
console.log(n ? `Done. Moved ${n} file(s).` : 'Nothing to move.');
