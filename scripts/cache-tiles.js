#!/usr/bin/env node
/**
 * TOUCH Broadcast — Tile Pre-warmer
 * ==================================
 * Downloads and caches map tiles to disk so the map loads instantly on-air.
 *
 * Usage:
 *   node scripts/cache-tiles.js                  # default plan
 *   node scripts/cache-tiles.js --layer dark      # only dark basemap
 *   node scripts/cache-tiles.js --maxzoom 8       # up to zoom 8
 *   node scripts/cache-tiles.js --region mideast  # Middle East high-detail only
 *
 * After running, all tiles live at  tiles/<layer>/z/x/y.png
 * server.js serves them from disk — zero internet on-air.
 */

'use strict';

const https = require('https');
const fs    = require('fs');
const path  = require('path');

// ── CLI args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
function arg(flag, def) {
  const i = args.indexOf(flag);
  return (i !== -1 && args[i + 1]) ? args[i + 1] : def;
}
const LAYER_FILTER  = arg('--layer', null);
const MAX_ZOOM      = parseInt(arg('--maxzoom', '9'));
const CONCURRENCY   = parseInt(arg('--concurrency', '16'));
const REGION_FILTER = arg('--region', null);

// ── Tile sources ──────────────────────────────────────────────────────────────
const TILE_UPSTREAM = {
  dark:  (z, x, y) => { const s = ['a','b','c','d'][(z + x + y) % 4]; return `https://${s}.basemaps.cartocdn.com/dark_nolabels/${z}/${x}/${y}.png`; },
  light: (z, x, y) => { const s = ['a','b','c','d'][(z + x + y) % 4]; return `https://${s}.basemaps.cartocdn.com/light_nolabels/${z}/${x}/${y}.png`; },
  sat:   (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  ref:   (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
};

const TILES_ROOT = path.join(__dirname, '..', 'tiles');

// ── Pre-warm plan ─────────────────────────────────────────────────────────────
let PLAN = [
  { layer: 'dark', minZ: 0, maxZ: Math.min(MAX_ZOOM, 6), bounds: { minLat: -85, maxLat: 85, minLng: -180, maxLng: 180 } },
  { layer: 'dark', minZ: 7, maxZ: MAX_ZOOM, bounds: { minLat: 8,  maxLat: 42, minLng: 22,  maxLng: 65  } },  // Middle East
  { layer: 'dark', minZ: 7, maxZ: MAX_ZOOM, bounds: { minLat: 34, maxLat: 72, minLng: -12, maxLng: 42  } },  // Europe
  { layer: 'dark', minZ: 7, maxZ: Math.min(MAX_ZOOM, 8), bounds: { minLat: 15, maxLat: 38, minLng: -6, maxLng: 37 } }, // N Africa
];

if (REGION_FILTER === 'world')   PLAN = PLAN.filter(s => s.bounds.minLng === -180);
if (REGION_FILTER === 'mideast') PLAN = PLAN.filter(s => s.bounds.minLng === 22 || s.bounds.minLng === -180);
if (REGION_FILTER === 'europe')  PLAN = PLAN.filter(s => s.bounds.minLng === -12 || s.bounds.minLng === -180);
if (LAYER_FILTER)                PLAN = PLAN.filter(s => s.layer === LAYER_FILTER);

// ── Coordinate helpers ────────────────────────────────────────────────────────
function lngToTileX(lng, z) { return Math.floor((lng + 180) / 360 * (1 << z)); }
function latToTileY(lat, z) {
  const r = Math.min(Math.max(lat, -85.05), 85.05) * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * (1 << z));
}

// ── Fetch helper ──────────────────────────────────────────────────────────────
function fetchBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'TOUCH-BroadcastTileCache/1.0' } }, (res) => {
      if (res.statusCode === 429) {
        res.resume();
        return setTimeout(() => fetchBuffer(url).then(resolve).catch(reject), 3000);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(25000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// ── Build tile list ───────────────────────────────────────────────────────────
const allTiles = [];
for (const seg of PLAN) {
  for (let z = seg.minZ; z <= seg.maxZ; z++) {
    const x0 = lngToTileX(seg.bounds.minLng, z), x1 = lngToTileX(seg.bounds.maxLng, z);
    const y0 = latToTileY(seg.bounds.maxLat, z),  y1 = latToTileY(seg.bounds.minLat, z);
    const maxTile = (1 << z) - 1;
    for (let x = x0; x <= Math.min(x1, maxTile); x++)
      for (let y = y0; y <= Math.min(y1, maxTile); y++)
        allTiles.push({ layer: seg.layer, z, x, y });
  }
}

const seen = new Set();
const tiles = allTiles.filter(t => {
  const key = `${t.layer}/${t.z}/${t.x}/${t.y}`;
  if (seen.has(key)) return false;
  seen.add(key); return true;
});

const todo = tiles.filter(t => {
  try { return fs.statSync(path.join(TILES_ROOT, t.layer, String(t.z), String(t.x), t.y + '.png')).size === 0; }
  catch (_) { return true; }
});

console.log('\n  TOUCH Broadcast — Tile Pre-warmer');
console.log('  ──────────────────────────────────');
console.log(`  Total : ${tiles.length.toLocaleString()} tiles | Cached: ${(tiles.length - todo.length).toLocaleString()} | To fetch: ${todo.length.toLocaleString()}`);
console.log(`  Workers: ${CONCURRENCY} concurrent  |  maxZoom: ${MAX_ZOOM}\n`);

if (todo.length === 0) {
  console.log('  All tiles already cached. Map is ready for broadcast.\n');
  process.exit(0);
}

// ── Download loop ─────────────────────────────────────────────────────────────
let done = 0, errors = 0;
const startAt = Date.now();
const queue = [...todo];

function printProgress() {
  const pct   = ((done / todo.length) * 100).toFixed(1);
  const elapsed = Date.now() - startAt;
  const rate  = done / (elapsed / 1000) || 1;
  const eta   = Math.round((todo.length - done) / rate);
  const etaStr = eta < 60 ? `${eta}s` : `${Math.floor(eta/60)}m ${eta%60}s`;
  process.stdout.write(`\r  ${done}/${todo.length} (${pct}%)  ${rate.toFixed(0)} t/s  ETA ${etaStr}  err: ${errors}   `);
}

async function worker() {
  while (queue.length > 0) {
    const { layer, z, x, y } = queue.shift();
    const localPath = path.join(TILES_ROOT, layer, String(z), String(x), y + '.png');
    try {
      try { if (fs.statSync(localPath).size > 0) { done++; continue; } } catch (_) {}
      const buf = await fetchBuffer(TILE_UPSTREAM[layer](z, x, y));
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, buf);
    } catch (e) { errors++; }
    done++;
    if (done % 50 === 0) printProgress();
  }
}

(async () => {
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  printProgress();
  const elapsed = Date.now() - startAt;
  const secs = (elapsed / 1000).toFixed(0);
  console.log(`\n\n  Done — ${done} tiles in ${secs}s (${errors} errors)`);
  if (errors > 0) console.log(`  Re-run to retry failed tiles (existing tiles are skipped)`);
  console.log('  Map is now ready for broadcast. Start server.js — tiles load instantly.\n');
})();
