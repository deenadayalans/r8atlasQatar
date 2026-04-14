require('dotenv').config();

function hasRelationalDbEnv() {
  return !!(
    process.env.DATABASE_URL ||
    (process.env.ORACLE_USER &&
      process.env.ORACLE_PASSWORD &&
      process.env.ORACLE_CONNECT_STRING)
  );
}

let touchDb = null;
if (hasRelationalDbEnv()) {
  try {
    touchDb = require('./lib/touch-db');
  } catch (e) {
    console.error('[db] DATABASE_URL or Oracle env is set but lib/touch-db failed to load. Run: npm install pg oracledb argon2');
    console.error(e);
    process.exit(1);
  }
}

/** Optional JSON users when stories stay on disk — see lib/touch-file-auth.js */
let touchFileAuth = null;
if (!hasRelationalDbEnv()) {
  try {
    touchFileAuth = require('./lib/touch-file-auth');
    if (touchFileAuth.isEnabled()) {
      const opt = touchFileAuth.isOptional() ? 'anonymous+login' : 'login-required';
      console.log('[file-auth] User list enabled (' + opt + '). Set TOUCH_FILE_AUTH_OPTIONAL=1 to allow API access without signing in.');
    }
  } catch (e) {
    console.warn('[file-auth] Could not load lib/touch-file-auth:', e.message);
  }
}

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const url   = require('url');
const { computeStoryCardThumbnailUrl } = require('./lib/story-card-thumbnail');

const port = parseInt(process.env.PORT, 10) || 5502;

// ── Security ───────────────────────────────────────────────────────────────────
// Shared security headers added to every response
function addSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
}

function sendBasemapTemplatesApiDisabled(res) {
  addSecurityHeaders(res);
  res.writeHead(503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: 'Basemap templates require a relational database. Set DATABASE_URL (PostgreSQL) or ORACLE_* (Oracle 23ai) and deploy a server build that includes this API.',
    code: 'basemap_templates_db_disabled'
  }));
}

function sendHomeBasemapStylesRequiresDatabase(res) {
  addSecurityHeaders(res);
  res.writeHead(503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error:
      'Per-user basemap API requires PostgreSQL/Oracle and sign-in. For file-based stories without a DB, use GET/PUT /api/project/basemap-styles (JSON files under assets/basemap-styles/).',
    code: 'home_basemap_styles_db_required'
  }));
}

// Private / loopback IP patterns — block on RSS proxy to prevent SSRF
const PRIVATE_IP_RE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc[0-9a-f]{2}:)/i;

// Rate-limit stores for RSS and GDELT
const _gdeltLastFetch = {};
const GDELT_RATE_MS   = 5000;
// RSS: rolling window (the basemap fires many feeds in parallel; a single 5s lock caused mass 429s).
const _rssWindow      = {};
const RSS_WINDOW_MS   = 60000;
const RSS_MAX_PER_WINDOW = 48;

function rssRateAllow(clientKey) {
  const now = Date.now();
  const k = String(clientKey || '');
  if (!_rssWindow[k]) _rssWindow[k] = [];
  const a = _rssWindow[k];
  while (a.length && now - a[0] > RSS_WINDOW_MS) a.shift();
  if (a.length >= RSS_MAX_PER_WINDOW) return false;
  a.push(now);
  return true;
}

// Prune stale rate-limit entries every 2 minutes to prevent memory growth
setInterval(() => {
  const cutoff = Date.now() - 120000;
  const rssCut = Date.now() - RSS_WINDOW_MS - 5000;
  for (const k in _rssWindow) {
    const a = _rssWindow[k];
    if (!a || !a.length) { delete _rssWindow[k]; continue; }
    while (a.length && a[0] < rssCut) a.shift();
    if (!a.length) delete _rssWindow[k];
  }
  for (const k in _gdeltLastFetch)      { if (_gdeltLastFetch[k] < cutoff) delete _gdeltLastFetch[k]; }
  for (const k in _flightLastFetch)     { if (_flightLastFetch[k]< cutoff) delete _flightLastFetch[k]; }
}, 120000);

// ── Feature flags — read directly from config.js (single source of truth) ───
// Change liveData.flights in src/js/config.js to enable/disable ADS-B polling.
// No need to edit server.js separately.
const vm = require('vm');
let _liveDataCfg = {};
let _storiesCfg = {};
let _mapCfg = {};
try {
  const _cfgSrc = fs.readFileSync('./src/js/config.js', 'utf8');
  const _ctx = { window: {} };
  vm.runInNewContext(_cfgSrc, _ctx);
  _liveDataCfg = (_ctx.window.TOUCH_CONFIG && _ctx.window.TOUCH_CONFIG.liveData) || {};
  _storiesCfg = (_ctx.window.TOUCH_CONFIG && _ctx.window.TOUCH_CONFIG.stories) || {};
  _mapCfg = (_ctx.window.TOUCH_CONFIG && _ctx.window.TOUCH_CONFIG.map) || {};
} catch(e) {
  console.warn('[config] Could not read config.js — using defaults:', e.message);
}
const MAX_SCENES_PER_STORY = Math.max(2, Math.min(12, parseInt(_mapCfg.maxScenesPerStory, 10) || 12));
const MAX_TOUCH_DISPLAY_NAME_LEN = 200;

function validatedFileStoryOrSceneName(raw, label) {
  const name = String(raw == null ? '' : raw).trim();
  if (!name) return { ok: false, error: (label || 'Name') + ' is required' };
  if (name.length > MAX_TOUCH_DISPLAY_NAME_LEN) {
    return { ok: false, error: (label || 'Name') + ' is too long (max ' + String(MAX_TOUCH_DISPLAY_NAME_LEN) + ' characters)' };
  }
  return { ok: true, name };
}

/** Optional client header X-Touch-Max-Scenes-Per-Story (2–12) overrides default for scene-create only. */
function effectiveMaxScenesPerStoryFromRequest(req, configMax) {
  const base = Math.max(2, Math.min(12, parseInt(configMax, 10) || 12));
  const h = req.headers && (req.headers['x-touch-max-scenes-per-story'] || req.headers['X-Touch-Max-Scenes-Per-Story']);
  if (h == null || String(h).trim() === '') return base;
  const n = parseInt(String(h).trim(), 10);
  if (!Number.isFinite(n)) return base;
  return Math.max(2, Math.min(12, n));
}
const ENABLE_FLIGHT_CACHE = _liveDataCfg.flights !== false;

// Limit concurrent live upstream tile fetches.
// This prevents zoom-out bursts from overwhelming Carto / ArcGIS.
const TILE_FETCH_CONCURRENCY = 16;
const TILE_FETCH_QUEUE_MAX = 2000;
let _tileActiveFetches = 0;
const _tileFetchQueue = [];
let _tileQueueDropped = 0;


function enqueueTileFetch(task) {
  return new Promise((resolve, reject) => {
    if (_tileFetchQueue.length >= TILE_FETCH_QUEUE_MAX) {
      _tileQueueDropped++;
      reject(new Error('tile fetch queue full'));
      return;
    }
    _tileFetchQueue.push({ task, resolve, reject });
    drainTileFetchQueue();
  });
}

// De-dupe same-tile live misses so 20 requests for the same tile become 1 upstream fetch.
const _tileInflight = new Map();

function drainTileFetchQueue() {
  while (_tileActiveFetches < TILE_FETCH_CONCURRENCY && _tileFetchQueue.length > 0) {
    const { task, resolve, reject } = _tileFetchQueue.shift();
    _tileActiveFetches++;
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        _tileActiveFetches--;
        drainTileFetchQueue();
      });
  }
}

const mimeTypes = {
  '.html': 'text/html',
  '.js':   'text/javascript',
  '.css':  'text/css',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.webp': 'image/webp',
  '.mp4':  'video/mp4',
  '.webm': 'video/webm',
  '.svg':  'image/svg+xml',
  '.json': 'application/json',
  '.ttf':  'font/ttf'
};

// ── RSS Proxy ──────────────────────────────────────────────────────────────────
// Fetches an RSS feed server-side with a real browser User-Agent to avoid CORS
// and bot-blocking. Called by news-layer.js at: GET /api/rss?url=<feed-url>
function handleRssProxy(req, res) {
  addSecurityHeaders(res);
  const parsedUrl = url.parse(req.url, true);
  const feedUrl   = parsedUrl.query.url;
  const clientKey = req.socket.remoteAddress;

  if (!feedUrl) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Missing url parameter' }));
    return;
  }

  // SSRF protection: validate before rate limiting so probing is rejected immediately
  let reqUrl;
  try { reqUrl = new URL(feedUrl); } catch (_) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid URL' }));
    return;
  }
  if (reqUrl.protocol !== 'https:') {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Only HTTPS feed URLs are allowed' }));
    return;
  }
  if (PRIVATE_IP_RE.test(reqUrl.hostname)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Private IP destinations are not permitted' }));
    return;
  }

  if (!rssRateAllow(clientKey)) {
    res.statusCode = 429;
    res.end(JSON.stringify({ error: 'Rate limited — try again shortly' }));
    return;
  }

  console.log('[rss-proxy] fetching:', reqUrl.hostname);

  const options = {
    hostname: reqUrl.hostname,
    path:     reqUrl.pathname + reqUrl.search,
    method:   'GET',
    timeout:  20000,
    headers: {
      'User-Agent':      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept':          'application/rss+xml, application/xml, text/xml, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control':   'no-cache'
    }
  };

  const upstream = https.request(options, (upRes) => {
    let body = '';
    upRes.on('data', chunk => { body += chunk; });
    upRes.on('end', () => {
      res.setHeader('Content-Type', upRes.headers['content-type'] || 'application/xml');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.statusCode = upRes.statusCode;
      res.end(body);
      console.log('[rss-proxy] ✓', upRes.statusCode, '—', body.length, 'bytes from', reqUrl.hostname);
    });
  });

  upstream.on('timeout', () => {
    upstream.destroy();
    if (!res.headersSent) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.statusCode = 504;
      res.end(JSON.stringify({ error: 'RSS feed timeout' }));
    }
  });

  upstream.on('error', (err) => {
    console.error('[rss-proxy] error:', err.message);
    if (!res.headersSent) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.statusCode = 502;
      res.end(JSON.stringify({ error: err.message }));
    }
  });

  upstream.end();
}

// ── GDELT bubble proxy ───────────────────────────────────────────────────────
// Returns GeoJSON FeatureCollection: one point per country, count = article volume.
// Short single-keyword queries only — GDELT hangs on long URLs.
function handleGdeltProxy(req, res) {
  addSecurityHeaders(res);
  const clientKey = req.socket.remoteAddress;
  const now = Date.now();
  if (_gdeltLastFetch[clientKey] && now - _gdeltLastFetch[clientKey] < GDELT_RATE_MS) {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 429;
    res.end(JSON.stringify({ error: 'Rate limited — wait 5 s', type: 'FeatureCollection', features: [] }));
    return;
  }
  _gdeltLastFetch[clientKey] = now;
  var parsedUrl  = url.parse(req.url, true);
  var query      = (parsedUrl.query.query || 'conflict').replace(/\s+/g, '+').replace(/\+{2,}/g, '+');
  var timespan   = parsedUrl.query.timespan   || '24h';
  var maxrecords = Math.min(parseInt(parsedUrl.query.maxrecords, 10) || 100, 250);

  var gdeltUrl = 'https://api.gdeltproject.org/api/v2/geo/geo' +
    '?query=' + query +
    '&mode=pointdata&format=geojson' +
    '&timespan=' + timespan +
    '&maxrecords=' + maxrecords +
    '&sort=ToneDesc';

  console.log('[gdelt-proxy] →', gdeltUrl);

  var options = url.parse(gdeltUrl);
  options.timeout = 30000;
  options.headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    'Accept': 'application/json, */*'
  };

  var upstream = https.get(options, function(upRes) {
    var body = '';
    upRes.on('data', function(chunk) { body += chunk; });
    upRes.on('end', function() {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.statusCode = upRes.statusCode;
      res.end(body);
      console.log('[gdelt-proxy] ✓', upRes.statusCode, '—', body.length, 'bytes');
    });
  });

  upstream.on('timeout', function() {
    upstream.destroy();
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.statusCode = 200;
      res.end(JSON.stringify({ type: 'FeatureCollection', features: [] }));
      console.warn('[gdelt-proxy] timeout for query:', query);
    }
  });

  upstream.on('error', function(err) {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.statusCode = 200;
      res.end(JSON.stringify({ type: 'FeatureCollection', features: [] }));
      console.warn('[gdelt-proxy] error:', err.message);
    }
  });
}

// ── Static file server ─────────────────────────────────────────────────────────

// ── OpenSky Network Flight Proxy ──────────────────────────────────────────────
// GET /api/flights?lamin=X&lamax=X&lomin=X&lomax=X
// Proxies OpenSky Network ADS-B data — free, no API key required.
// Rate limited to 1 req / 15s per client (OpenSky allows 10s unauthenticated).
const _flightLastFetch = {};
function handleFlightsProxy(req, res) {
  addSecurityHeaders(res);
  const parsedUrl = url.parse(req.url, true);
  const { lamin, lamax, lomin, lomax } = parsedUrl.query;

  if (!lamin || !lamax || !lomin || !lomax) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing bbox params' }));
    return;
  }

  // Simple rate limiting: block if last fetch < 12 seconds ago
  const now = Date.now();
  const clientKey = req.socket.remoteAddress;
  if (_flightLastFetch[clientKey] && now - _flightLastFetch[clientKey] < 12000) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Rate limited — wait 12 s', states: [] }));
    return;
  }
  _flightLastFetch[clientKey] = now;

  const openSkyUrl = 'https://opensky-network.org/api/states/all' +
    '?lamin=' + encodeURIComponent(lamin) +
    '&lamax=' + encodeURIComponent(lamax) +
    '&lomin=' + encodeURIComponent(lomin) +
    '&lomax=' + encodeURIComponent(lomax);

  const options = {
    headers: {
      'User-Agent': 'Mozilla/5.0 TouchBroadcastApp/1.0',
      'Accept':     'application/json'
    },
    timeout: 15000
  };

  let responded = false;
  const respondOnce = (statusCode, payload) => {
    if (responded || res.writableEnded) return;
    responded = true;
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };

  const upstream = https.request(openSkyUrl, options, (upRes) => {
    let body = '';
    upRes.on('data', chunk => {
      if (responded) return;
      body += chunk;
    });
    upRes.on('end', () => {
      if (responded || res.writableEnded) return;
      responded = true;
      res.writeHead(upRes.statusCode, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      res.end(body || JSON.stringify({ states: [] }));
    });
  });

  upstream.on('timeout', () => {
    upstream.destroy();
    respondOnce(504, { states: [], error: 'OpenSky timeout' });
  });

  upstream.on('error', (err) => {
    console.warn('[flights] OpenSky error:', err.message);
    respondOnce(502, { states: [], error: err.message });
  });

  res.on('close', () => {
    if (!upstream.destroyed) upstream.destroy();
  });

  upstream.end();
}


// ── Global Flight Cache (OpenSky Network) ─────────────────────────────────────
// Fetches ALL global ADS-B positions every 30s in the background.
// Client calls /api/flights/all and gets an instant cached response.
// No bounding box — full global coverage.

let _flightCache    = { states: [], ts: 0, count: 0 };
let _flightFetching = false;

// ── adsb.lol regional queries – no auth, no rate limits ──────────────────────
// 6 overlapping regional circles cover the globe (~5000 aircraft).
// Deduplicates by ICAO hex. Refreshes every 60s.

const ADSB_REGIONS = [
  [25.0,  45.0, 2000],   // Middle East / Gulf
  [20.0,  78.0, 2000],   // India / South Asia
  [50.0,  10.0, 3000],   // Europe
  [35.0, -90.0, 4000],   // Americas
  [10.0, 110.0, 2500],   // SE Asia / Pacific
  [ 5.0,  40.0, 2000],   // East Africa
];

async function _fetchAdsbRegion(lat, lng, radius) {
  return new Promise((resolve) => {
    const options = {
      hostname: 'api.adsb.lol',
      path:     `/v2/point/${lat}/${lng}/${radius}`,
      method:   'GET',
      headers:  { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
      timeout:  10000
    };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(j.ac || []);
        } catch(e) { resolve([]); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.on('error',   () => resolve([]));
    req.end();
  });
}

async function _refreshFlightCache() {
  if (_flightFetching) return;
  _flightFetching = true;
  try {
    const results = await Promise.all(
      ADSB_REGIONS.map(([lat, lng, r]) => _fetchAdsbRegion(lat, lng, r))
    );
    const seen = {};
    const states = [];
    for (const ac of results.flat()) {
      const hex = ac.hex;
      if (!hex || seen[hex]) continue;
      if (ac.lat == null || ac.lon == null) continue;
      seen[hex] = true;
      // Normalise to OpenSky-compatible array format:
      // [icao, callsign, country, ?, ?, lng, lat, alt_m, onGround, vel_ms, heading, vRate, ?, geoAlt, ...]
      const altM  = ac.alt_baro === 'ground' ? 0 : (ac.alt_baro || ac.alt_geom || 0) * 0.3048;
      const onGnd = ac.alt_baro === 'ground' || altM < 50;
      if (onGnd) continue;   // skip ground traffic
      states.push([
        hex,
        (ac.flight || '').trim(),
        ac.r || '',
        null, null,
        ac.lon,
        ac.lat,
        altM,
        false,
        (ac.gs || 0) * 0.5144,       // knots → m/s
        ac.true_heading || ac.track || 0,
        ac.baro_rate ? ac.baro_rate * 0.00508 : 0,  // fpm → m/s
        null,
        (ac.alt_geom || 0) * 0.3048,
        ac.squawk || ''
      ]);
    }
    _flightCache = { states, ts: Date.now(), count: states.length };
    console.log('[flights] adsb.lol cache refreshed — ' + states.length + ' airborne aircraft');
  } catch(e) {
    console.warn('[flights] refresh error:', e.message);
  }
  _flightFetching = false;
}

// Start only when flight cache is enabled (set ENABLE_FLIGHT_CACHE above)
if (ENABLE_FLIGHT_CACHE) {
  _refreshFlightCache();
  setInterval(_refreshFlightCache, 60000);
} else {
  console.log('[flights] cache DISABLED — set ENABLE_FLIGHT_CACHE=true to enable ADS-B polling');
}

function handleFlightsAll(req, res) {
  addSecurityHeaders(res);
  res.writeHead(200, {
    'Content-Type':  'application/json',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*'
  });
  if (!ENABLE_FLIGHT_CACHE) {
    res.end(JSON.stringify({ states: [], count: 0, ts: 0, ageMs: 0, loading: false, disabled: true }));
    return;
  }
  res.end(JSON.stringify({
    states:    _flightCache.states,
    count:     _flightCache.count,
    ts:        _flightCache.ts,
    ageMs:     Date.now() - _flightCache.ts,
    loading:   _flightCache.ts === 0
  }));
}

// ── Tile Proxy + Local Disk Cache ────────────────────────────────────────────
//
// Broadcast use: run `node scripts/cache-tiles.js` once before going on-air.
// After that every tile is served instantly from local disk with zero internet
// dependency during live output.
//
// Layers:
//   dark  → CartoDB dark-nolabels (default broadcast basemap)
//   light → CartoDB light-nolabels
//   sat   → ArcGIS World Imagery (satellite)
//   ref   → ArcGIS World Boundaries & Places (labels/borders overlay)
//
// Endpoints:
//   GET  /tiles/:layer/:z/:x/:y    serve tile (local cache → upstream proxy)
//   POST /api/tiles/precache       start background pre-warm job
//       Body (optional JSON): { "force": true } or query ?force=1
//       When force: delete tiles/dark|light|sat|ref on disk, then re-fetch everything (not skip-if-exists).
//   GET  /api/tiles/precache       pre-warm status
//   GET  /api/tiles/status         disk tile count + pre-warm state

const TILES_ROOT = path.join(__dirname, 'tiles');

const TILE_UPSTREAM = {
  dark:  (z, x, y) => { const s = ['a','b','c','d'][(z + x + y) % 4]; return `https://${s}.basemaps.cartocdn.com/dark_nolabels/${z}/${x}/${y}.png`; },
  light: (z, x, y) => { const s = ['a','b','c','d'][(z + x + y) % 4]; return `https://${s}.basemaps.cartocdn.com/light_nolabels/${z}/${x}/${y}.png`; },
  sat:   (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  ref:   (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
};

const TILE_MIME = { dark: 'image/png', light: 'image/png', sat: 'image/jpeg', ref: 'image/png' };

function fetchTileBuffer(upstreamUrl) {
  return new Promise((resolve, reject) => {
    const req = https.get(upstreamUrl, { headers: { 'User-Agent': 'TileCacheProxy/1.0 (broadcast)' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(20000, () => { req.destroy(); reject(new Error('tile fetch timeout')); });
  });
}

function handleTileProxy(req, res, layer, z, x, y) {
  if (!TILE_UPSTREAM[layer]) {
    res.writeHead(400);
    res.end('Unknown tile layer');
    return;
  }

  const localPath = path.join(TILES_ROOT, layer, String(z), String(x), y + '.png');
  const key = `${layer}/${z}/${x}/${y}`;

  const serveBuffer = (buf, cacheState) => {
    addSecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': TILE_MIME[layer] || 'image/png',
      'Cache-Control': 'public, max-age=604800, stale-while-revalidate=86400, stale-if-error=2592000',
      'X-Tile-Cache': cacheState,
      'Access-Control-Allow-Origin': '*'
    });
    res.end(buf);
  };

  fs.readFile(localPath, (readErr, cachedData) => {
    if (!readErr && cachedData && cachedData.length > 0) {
      return serveBuffer(cachedData, 'hit');
    }

    let p = _tileInflight.get(key);
    if (!p) {
      const upstream = TILE_UPSTREAM[layer](z, x, y);

      p = enqueueTileFetch(() => fetchTileBuffer(upstream))
        .then((buf) => {
          fs.mkdir(path.dirname(localPath), { recursive: true }, () => {
            fs.writeFile(localPath, buf, () => {});
          });
          return buf;
        })
        .finally(() => {
          _tileInflight.delete(key);
        });

      _tileInflight.set(key, p);
    }

    p.then((buf) => {
      serveBuffer(buf, 'miss');
    }).catch((err) => {
      // Stale-if-error fallback: try disk one more time in case another path wrote it.
      fs.readFile(localPath, (fallbackErr, fallbackData) => {
        if (!fallbackErr && fallbackData && fallbackData.length > 0) {
          return serveBuffer(fallbackData, 'stale');
        }

        console.warn('[tile-proxy] upstream fail', key, err.message);
        addSecurityHeaders(res);
        res.writeHead(503, {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        });
        res.end();
      });
    });
  });
}

function lngToTileX(lng, z) { return Math.floor((lng + 180) / 360 * (1 << z)); }
function latToTileY(lat, z) {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * (1 << z));
}

let _precacheState = { running: false, done: 0, total: 0, errors: 0, startedAt: null, finishedAt: null };

/** Remove all locally cached raster tiles (Carto/ArcGIS proxy). Clears in-flight fetches so nothing writes back after rm. */
function clearLocalTileCache() {
  try { _tileInflight.clear(); } catch (_) {}
  const layers = ['dark', 'light', 'sat', 'ref'];
  for (let i = 0; i < layers.length; i++) {
    const dir = path.join(TILES_ROOT, layers[i]);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {}
  }
  console.log('[tile-cache] Cleared local directories: tiles/{dark,light,sat,ref}');
}

function collectPostJson(req, maxLen) {
  const cap = typeof maxLen === 'number' ? maxLen : 65536;
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > cap) {
        try { req.destroy(); } catch (_) {}
        reject(new Error('payload too large'));
      }
    });
    req.on('end', () => {
      const t = String(raw || '').trim();
      if (!t) return resolve(null);
      try {
        resolve(JSON.parse(t));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// Pre-warm plan: z0-z6 world + z7-z9 Middle East + z7-z9 Europe
const PRECACHE_PLAN = [
  { layer: 'dark', minZ: 0, maxZ: 6, bounds: { minLat: -85, maxLat: 85,  minLng: -180, maxLng: 180 } },
  { layer: 'dark', minZ: 7, maxZ: 9, bounds: { minLat:   8, maxLat: 42,  minLng:   22, maxLng:  65 } },
  { layer: 'dark', minZ: 7, maxZ: 9, bounds: { minLat:  34, maxLat: 72,  minLng:  -12, maxLng:  42 } },
];

async function runPrecache(opts) {
  opts = opts || {};
  const force = !!opts.force;
  if (_precacheState.running) return;
  if (force) {
    clearLocalTileCache();
  }
  const tiles = [];
  for (const seg of PRECACHE_PLAN) {
    for (let z = seg.minZ; z <= seg.maxZ; z++) {
      const x0 = lngToTileX(seg.bounds.minLng, z), x1 = lngToTileX(seg.bounds.maxLng, z);
      const y0 = latToTileY(seg.bounds.maxLat, z), y1 = latToTileY(seg.bounds.minLat, z);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          tiles.push({ layer: seg.layer, z, x, y });
    }
  }
  _precacheState = { running: true, done: 0, total: tiles.length, errors: 0, startedAt: Date.now(), finishedAt: null };
  console.log(`[tile-cache] Pre-warming ${tiles.length} tiles…`);

  const CONCURRENCY = 12;
  const queue = [...tiles];
  async function worker() {
    while (queue.length > 0) {
      const { layer, z, x, y } = queue.shift();
      const localPath = path.join(TILES_ROOT, layer, String(z), String(x), y + '.png');
      try { if (fs.statSync(localPath).size > 0) { _precacheState.done++; continue; } } catch (_) {}
      try {
        const buf = await fetchTileBuffer(TILE_UPSTREAM[layer](z, x, y));
        fs.mkdirSync(path.dirname(localPath), { recursive: true });
        fs.writeFileSync(localPath, buf);
      } catch (e) { _precacheState.errors++; }
      _precacheState.done++;
      if (_precacheState.done % 200 === 0)
        console.log(`[tile-cache] ${_precacheState.done}/${_precacheState.total} (${_precacheState.errors} err)`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  _precacheState.running = false;
  _precacheState.finishedAt = Date.now();
  const secs = ((_precacheState.finishedAt - _precacheState.startedAt) / 1000).toFixed(0);
  console.log(`[tile-cache] Done — ${_precacheState.done} tiles in ${secs}s (${_precacheState.errors} errors)`);
}

async function handleTilePrecache(req, res) {
  addSecurityHeaders(res);
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(_precacheState));
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Use GET or POST' }));
  }

  let force = false;
  try {
    const rawUrl = req.url || '';
    const qIdx = rawUrl.indexOf('?');
    if (qIdx !== -1) {
      const qs = rawUrl.slice(qIdx + 1).split('#')[0];
      const sp = new URLSearchParams(qs);
      const v = sp.get('force');
      if (v === '1' || v === 'true') force = true;
    }
  } catch (_) {}
  if (!force) {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (ct.includes('application/json')) {
      try {
        const body = await collectPostJson(req);
        if (body && (body.force === true || body.force === 1 || body.force === '1' || body.force === 'true')) {
          force = true;
        }
      } catch (_) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Invalid JSON body' }));
      }
    }
  }

  if (_precacheState.running) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ started: false, message: 'Already running', state: _precacheState }));
  }
  runPrecache({ force });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    started: true,
    force,
    message: force ? 'Disk cache cleared; re-download started' : 'Pre-warm started'
  }));
}

function handleTileStatus(req, res) {
  addSecurityHeaders(res);
  let diskCount = 0;
  ['dark','light','sat','ref'].forEach(l => {
    const lp = path.join(TILES_ROOT, l);
    try { fs.readdirSync(lp).forEach(z => { try { fs.readdirSync(path.join(lp, z)).forEach(x => { try { diskCount += fs.readdirSync(path.join(lp, z, x)).length; } catch(_){} }); } catch(_){} }); } catch(_) {}
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    cached: diskCount,
    precache: _precacheState,
    queue: {
      active: _tileActiveFetches,
      queued: _tileFetchQueue.length,
      max: TILE_FETCH_QUEUE_MAX,
      dropped: _tileQueueDropped
    },
    inflight: _tileInflight.size
  }));
}

// ── Mapbox token endpoint ─────────────────────────────────────────────────────
// Returns the Mapbox token from .env so it is never hardcoded in client JS.
function normalizeMapboxTokenFromEnv(raw) {
  let t = String(raw == null ? '' : raw).trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    t = t.slice(1, -1).trim();
  }
  return t;
}

function getMapboxTokenForServer() {
  const envCandidates = ['MAPBOX_TOKEN', 'MAPBOX_ACCESS_TOKEN', 'MBX_TOKEN'];
  for (const key of envCandidates) {
    const val = process.env[key];
    if (typeof val === 'string' && val.trim()) {
      return { token: normalizeMapboxTokenFromEnv(val), source: key };
    }
  }
  return { token: '', source: '' };
}

function handleMapboxToken(req, res) {
  addSecurityHeaders(res);
  const { token, source } = getMapboxTokenForServer();
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ token, source }));
}

/**
 * GET /api/mapbox-story-card-static?lat=&lng=&z=&style=mapbox%3A%2F%2Fstyles%2F…
 * Proxies Mapbox Static Images so story list thumbnails match mapbox:// styles (token stays server-side).
 */
function handleMapboxStoryCardStatic(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'text/plain' });
    return res.end('Method not allowed');
  }
  const { token } = getMapboxTokenForServer();
  if (!token) {
    res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    return res.end('No Mapbox token configured');
  }
  const q = url.parse(req.url, true).query || {};
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  const zRaw = Number(q.z);
  const styleRaw = q.style;
  const style = String(Array.isArray(styleRaw) ? styleRaw[0] : styleRaw != null ? styleRaw : '').trim();
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -85 || lat > 85 || lng < -180 || lng > 180) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('Invalid lat/lng');
  }
  let z = Number.isFinite(zRaw) ? zRaw : 9;
  z = Math.max(0, Math.min(20, z));
  if (!/^mapbox:\/\/styles\/[^/]+\/[^/?#]+$/i.test(style)) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('Invalid style');
  }
  const m = style.match(/^mapbox:\/\/styles\/([^/]+)\/([^/?#]+)$/i);
  if (!m) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('Invalid style path');
  }
  const owner = m[1];
  const styleId = m[2];
  const w = 480;
  const h = 300;
  const staticUrl =
    'https://api.mapbox.com/styles/v1/' +
    encodeURIComponent(owner) +
    '/' +
    encodeURIComponent(styleId) +
    '/static/' +
    lng +
    ',' +
    lat +
    ',' +
    z +
    '/' +
    w +
    'x' +
    h +
    '@2x?access_token=' +
    encodeURIComponent(token);

  https
    .get(
      staticUrl,
      { headers: { 'User-Agent': 'r8atlasQatar/story-card-thumbnail' } },
      mapRes => {
        const code = mapRes.statusCode || 500;
        const ct = mapRes.headers['content-type'] || 'application/octet-stream';
        if (code !== 200) {
          const chunks = [];
          mapRes.on('data', c => {
            chunks.push(c);
          });
          mapRes.on('end', () => {
            try {
              let txt = Buffer.concat(chunks)
                .toString('utf8')
                .slice(0, 600);
              txt = txt.replace(/pk\.[a-zA-Z0-9_.-]+/gi, 'pk.[…]');
              txt = txt.replace(/sk\.[a-zA-Z0-9_.-]+/gi, 'sk.[…]');
              console.warn('[mapbox-story-card-static] Mapbox HTTP ' + code + ': ' + txt);
            } catch (eLog) {
              console.warn('[mapbox-story-card-static] Mapbox HTTP ' + code);
            }
            res.writeHead(code === 401 || code === 403 ? 502 : code, {
              'Content-Type': 'text/plain',
              'Cache-Control': 'no-store'
            });
            res.end('Upstream map failed');
          });
          mapRes.on('error', () => {
            try {
              res.writeHead(502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
              res.end('Upstream map failed');
            } catch (_) {}
          });
          return;
        }
        res.writeHead(200, {
          'Content-Type': /^image\//i.test(ct) ? ct : 'image/png',
          'Cache-Control': 'public, max-age=300'
        });
        mapRes.pipe(res);
      }
    )
    .on('error', e => {
      res.writeHead(502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end(e.message || 'fetch failed');
    });
}


// ── POI / Intelligence Layer ───────────────────────────────────────────────
// GET /api/media           → list media files in media/images and media/clips
function handleMediaList(req, res) {
  addSecurityHeaders(res);
  const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
  const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.avi']);
  const result = { images: [], clips: [] };
  try {
    const imgDir = path.join(__dirname, 'media', 'images');
    fs.readdirSync(imgDir).forEach(f => {
      if (IMAGE_EXTS.has(path.extname(f).toLowerCase())) {
        result.images.push({ name: f, path: 'media/images/' + f });
      }
    });
  } catch (e) { /* directory missing — return empty */ }
  try {
    const clipsDir = path.join(__dirname, 'media', 'clips');
    fs.readdirSync(clipsDir).forEach(f => {
      if (VIDEO_EXTS.has(path.extname(f).toLowerCase())) {
        result.clips.push({ name: f, path: 'media/clips/' + f });
      }
    });
  } catch (e) { /* directory missing — return empty */ }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result));
}

// GET /api/poi-icons      → list all icon files in assets/pois/icons/
// Returns array of objects: { name, ext, url }
// "name" is the filename stem (e.g. "hospital" for hospital.svg)
function handlePoiIconsList(req, res) {
  addSecurityHeaders(res);
  const iconsDir = path.join(__dirname, 'assets', 'pois', 'icons');
  const VALID_EXT = new Set(['.svg', '.png', '.webp', '.jpg', '.jpeg', '.gif']);
  let files = [];
  try {
    files = fs.readdirSync(iconsDir).filter(f => VALID_EXT.has(path.extname(f).toLowerCase()));
  } catch (e) { /* folder absent — return empty list */ }
  const result = files.map(f => ({
    name: path.basename(f, path.extname(f)).toLowerCase(),
    ext:  path.extname(f).slice(1),
    url:  '/assets/pois/icons/' + f
  }));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result));
}

// GET /api/pois           → list all JSON files in assets/pois/
// GET /api/pois/:filename → serve a specific POI JSON file

function handlePoisList(req, res) {
  addSecurityHeaders(res);
  const poisDir = path.join(__dirname, 'assets', 'pois');
  let files;
  try {
    files = fs.readdirSync(poisDir).filter(f => f.endsWith('.json'));
  } catch (e) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('[]');
    return;
  }
  const result = [];
  files.forEach(filename => {
    try {
      const raw  = fs.readFileSync(path.join(poisDir, filename), 'utf8');
      const data = JSON.parse(raw);
      result.push({
        filename,
        story:       data.story       || filename.replace('.json', ''),
        description: data.description || '',
        count:       Array.isArray(data.locations) ? data.locations.length : 0
      });
    } catch (e) {
      // skip malformed files
    }
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result));
}

function handlePoisFile(req, res, filename) {
  addSecurityHeaders(res);
  // Block path traversal
  if (!filename || filename.includes('..') || filename.includes('/') || !filename.endsWith('.json')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid filename' }));
    return;
  }
  const filePath = path.join(__dirname, 'assets', 'pois', filename);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(data);
  });
}

// ── Global City Search Proxy ────────────────────────────────────────────────
// GET /api/cities/search?q=<query>&limit=20
// Uses Open-Meteo geocoding (GeoNames-backed, no API key). Returns name, lat/lng, admin, country,
// and isCapital when feature_code is PPLC (national capital).
function handleCitySearch(req, res) {
  addSecurityHeaders(res);
  const parsed = url.parse(req.url, true);
  const q = String((parsed.query && parsed.query.q) || '').trim();
  const langRaw = String((parsed.query && parsed.query.lang) || 'en').trim().toLowerCase();
  const lang = (langRaw === 'ar') ? 'ar' : 'en';
  const limitRaw = parseInt((parsed.query && parsed.query.limit) || '20', 10);
  const limit = Math.max(1, Math.min(50, Number.isFinite(limitRaw) ? limitRaw : 20));
  if (!q || q.length < 2) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ query: q, cities: [] }));
  }

  // Open-Meteo with language=en + Arabic query text returns wrong order (homonyms first; Iraq capital missing PPLC in top hits).
  const queryUsesArabicScript = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(q);
  const geoLang = queryUsesArabicScript ? 'ar' : lang;

  const fetchOpenMeteo = (lang) => new Promise((resolve) => {
    const upstreamPath = '/v1/search?name=' + encodeURIComponent(q) +
      '&count=' + encodeURIComponent(String(limit)) +
      '&language=' + encodeURIComponent(lang) + '&format=json';
    const options = {
      hostname: 'geocoding-api.open-meteo.com',
      path: upstreamPath,
      method: 'GET',
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 TouchBroadcastApp/1.0',
        'Accept': 'application/json'
      }
    };

    const upstream = https.request(options, (upRes) => {
      let body = '';
      upRes.on('data', chunk => { body += chunk; });
      upRes.on('end', () => {
        let parsedBody = null;
        try { parsedBody = JSON.parse(body || '{}'); } catch (_) {}
        const raw = (parsedBody && Array.isArray(parsedBody.results)) ? parsedBody.results : [];
        resolve(raw);
      });
    });
    upstream.on('timeout', () => { upstream.destroy(); resolve([]); });
    upstream.on('error', () => resolve([]));
    upstream.end();
  });

  const fallbackLang = geoLang === 'ar' ? 'en' : 'ar';
  Promise.all([fetchOpenMeteo(geoLang), fetchOpenMeteo(fallbackLang)])
    .then(([primaryRows, fallbackRows]) => {
      const raw = []
        .concat(Array.isArray(primaryRows) ? primaryRows : [])
        .concat(Array.isArray(fallbackRows) ? fallbackRows : []);
      const seen = new Set();
      const cities = [];
      raw.forEach((r) => {
        const name = String(r && r.name ? r.name : '').trim();
        const admin2 = String(r && r.admin2 ? r.admin2 : '').trim();
        const admin1 = String(r && r.admin1 ? r.admin1 : '').trim();
        const country = String(r && r.country ? r.country : '').trim();
        const lat = (r && typeof r.latitude === 'number') ? r.latitude : null;
        const lng = (r && typeof r.longitude === 'number') ? r.longitude : null;
        if (!name || lat == null || lng == null) return;
        const key = [name.toLowerCase(), admin2.toLowerCase(), admin1.toLowerCase(), country.toLowerCase(), lat.toFixed(4), lng.toFixed(4)].join('|');
        if (seen.has(key)) return;
        seen.add(key);
        // GeoNames-derived: PPLC = national capital (same catalog Open-Meteo exposes).
        const fc = String(r && r.feature_code != null ? r.feature_code : '').toUpperCase();
        const isCapital = fc === 'PPLC';
        cities.push({ name, admin2, admin1, country, lat, lng, isCapital });
      });
      cities.sort((a, b) => (b.isCapital ? 1 : 0) - (a.isCapital ? 1 : 0));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=60'
      });
      res.end(JSON.stringify({ query: q, lang: geoLang, cities: cities.slice(0, limit) }));
    })
    .catch(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ query: q, cities: [] }));
      }
    });
}

// ── Stories + Scenes (file mode) ─────────────────────────────────────────────
// Metadata: assets/common/_home.json, _slots.json
// Stories:  assets/stories/*.json
// Scenes:   assets/scenes/<storyId>/<sceneId>.json
// GET /api/stories          → list all stories (metadata only)
// GET /api/stories/:id      → full story JSON by id
// POST /api/stories/save   → write/update a story JSON
// POST /api/stories/promote → compatibility no-op for older clients

const COMMON_META_DIR = path.join(__dirname, 'assets', 'common');
/** Story Manager saved bundles only (not scene presets). */
const STORY_BUNDLES_DIR = path.join(__dirname, 'assets', 'stories');
/** File-mode scene rows grouped per story id (mirrors DB broadcast_scenes intent). */
const SCENES_DIR = path.join(__dirname, 'assets', 'scenes');
const OLD_STORY_BUNDLES_DIR = path.join(__dirname, 'assets', 'story-bundles');
const SLOTS_FILE = path.join(COMMON_META_DIR, '_slots.json');
const HOME_FILE = path.join(COMMON_META_DIR, '_home.json');
const DEFAULT_SLOTS = 4;
/** Max quick-slot index P1–P12 for stories / toolbar. */
const QUICK_SLOT_CAP = 12;
const MAX_STORY_SAVE_BODY_BYTES = 200000;
const MAX_SLOTS_BODY_BYTES = 50000;
const MAX_SLOT_ASSIGN_BODY_BYTES = 20000;
const MAX_HOME_BODY_BYTES = 10000;
const MAX_STORY_BUNDLE_BODY_BYTES = 8 * 1024 * 1024;
const MAX_FILE_SCENE_BODY_BYTES = 2 * 1024 * 1024;

/** One-time: migrate legacy slots/home into assets/common. */
function migratePresetMetaFromStoriesIfNeeded() {
  const oldPresetSlots = path.join(__dirname, 'assets', 'presets', '_slots.json');
  const oldPresetHome = path.join(__dirname, 'assets', 'presets', '_home.json');
  const oldSlots = path.join(STORY_BUNDLES_DIR, '_slots.json');
  const oldHome = path.join(STORY_BUNDLES_DIR, '_home.json');
  try { fs.mkdirSync(COMMON_META_DIR, { recursive: true }); } catch (_) {}
  if (!fs.existsSync(SLOTS_FILE) && fs.existsSync(oldPresetSlots)) {
    try {
      fs.copyFileSync(oldPresetSlots, SLOTS_FILE);
      console.log('[meta] Migrated _slots.json: assets/presets/ → assets/common/');
    } catch (e) {
      console.warn('[meta] _slots.json migrate from presets failed:', e.message);
    }
  }
  if (!fs.existsSync(HOME_FILE) && fs.existsSync(oldPresetHome)) {
    try {
      fs.copyFileSync(oldPresetHome, HOME_FILE);
      console.log('[meta] Migrated _home.json: assets/presets/ → assets/common/');
    } catch (e) {
      console.warn('[meta] _home.json migrate from presets failed:', e.message);
    }
  }
  if (!fs.existsSync(SLOTS_FILE) && fs.existsSync(oldSlots)) {
    try {
      fs.copyFileSync(oldSlots, SLOTS_FILE);
      console.log('[meta] Migrated _slots.json: assets/stories/ → assets/common/');
    } catch (e) {
      console.warn('[meta] _slots.json migrate from stories failed:', e.message);
    }
  }
  if (!fs.existsSync(HOME_FILE) && fs.existsSync(oldHome)) {
    try {
      fs.copyFileSync(oldHome, HOME_FILE);
      console.log('[meta] Migrated _home.json: assets/stories/ → assets/common/');
    } catch (e) {
      console.warn('[meta] _home.json migrate from stories failed:', e.message);
    }
  }
}

function isStoryBundleJson(data) {
  if (!data || typeof data !== 'object') return false;
  if (Number(data.touchStoryBundleVersion) >= 1) return true;
  if (data.home && typeof data.home === 'object' && Array.isArray(data.slots) && data.slots.length === 12) return true;
  return false;
}

/** Move assets/story-bundles/* → assets/stories/. */
function migrateStoryBundlesLayoutIfNeeded() {
  try { fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true }); } catch (_) {}
  if (fs.existsSync(OLD_STORY_BUNDLES_DIR)) {
    fs.readdirSync(OLD_STORY_BUNDLES_DIR).filter(f => f.endsWith('.json')).forEach(f => {
      const from = path.join(OLD_STORY_BUNDLES_DIR, f);
      const to = path.join(STORY_BUNDLES_DIR, f);
      if (fs.existsSync(to)) return;
      try {
        fs.renameSync(from, to);
        console.log('[stories] Moved bundle', f, 'from story-bundles/ → stories/');
      } catch (e) {
        console.warn('[stories] bundle move', f, e.message);
      }
    });
  }
  let files;
  try {
    files = fs.readdirSync(STORY_BUNDLES_DIR).filter(fn => fn.endsWith('.json') && !fn.startsWith('_'));
  } catch (_) { return; }
  files.forEach(() => {});
}

function safePresetId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function safeSceneId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
}

function newFileSceneId() {
  return 'sc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

/** First match wins in assets/stories. */
function findPresetFilePath(safeId) {
  const ordered = [{ dir: STORY_BUNDLES_DIR, storage: 'story' }];
  for (let i = 0; i < ordered.length; i++) {
    const fp = path.join(ordered[i].dir, safeId + '.json');
    if (fs.existsSync(fp)) {
      return { path: fp, storage: ordered[i].storage };
    }
  }
  return null;
}

function scanPresetDirsForIdMatch(canonicalId) {
  const dirs = [STORY_BUNDLES_DIR];
  for (let d = 0; d < dirs.length; d++) {
    const dir = dirs[d];
    let files;
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_'));
    } catch (_) { continue; }
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (!isStoryBundleJson(data)) continue;
        if (data && String(data.id) === String(canonicalId)) return path.join(dir, f);
      } catch (_) {}
    }
  }
  return null;
}

/** Bundle JSON path + directory name under assets/scenes (filename may differ from data.id). */
function resolveStoryBundleFileAndDiskId(rawId) {
  if (!rawId || String(rawId).includes('..') || String(rawId).includes('/')) return null;
  const safe = safePresetId(rawId);
  if (!safe) return null;
  const hit = findPresetFilePath(safe);
  if (hit) {
    return { filePath: hit.path, diskId: path.basename(hit.path, '.json') };
  }
  const scanned = scanPresetDirsForIdMatch(safe);
  if (scanned) {
    return { filePath: scanned, diskId: path.basename(scanned, '.json') };
  }
  return null;
}

function findSceneFileById(sceneId) {
  const scid = safeSceneId(sceneId);
  if (!scid) return null;
  let storyDirs = [];
  try {
    storyDirs = fs.existsSync(SCENES_DIR)
      ? fs.readdirSync(SCENES_DIR).filter((d) => fs.statSync(path.join(SCENES_DIR, d)).isDirectory())
      : [];
  } catch (_) {
    storyDirs = [];
  }
  for (let i = 0; i < storyDirs.length; i++) {
    const fp = path.join(SCENES_DIR, storyDirs[i], scid + '.json');
    try {
      if (fs.existsSync(fp)) return fp;
    } catch (_) {}
  }
  return null;
}

function fileAuthGateList(req, res) {
  if (!touchFileAuth || !touchFileAuth.isEnabled()) return { ok: true, user: null };
  return touchFileAuth.gateListRequest(req, res);
}
function fileAuthGateStory(req, res, storyId) {
  if (!touchFileAuth || !touchFileAuth.isEnabled()) return { ok: true, user: null };
  const sid = safePresetId(storyId);
  if (!sid) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid story id' }));
    return { ok: false, user: null };
  }
  return touchFileAuth.gateStoryRequest(req, res, sid);
}
function fileAuthFilterBundleList(list, user) {
  if (!touchFileAuth || !touchFileAuth.isEnabled() || !user) return list;
  return touchFileAuth.filterStoryBundleList(list, user);
}

// POST /api/stories/save   → write/overwrite a story JSON file
// Body: JSON story object (must have id + name)
function handleStorySave(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let body = '';
  let rejected = false;
  req.on('data', chunk => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_STORY_SAVE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let story;
    try { story = JSON.parse(body); } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    if (!story.id || !story.name) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Missing id or name' }));
    }
    delete story.touchPresetStorage;
    const safeId = story.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    story.id = safeId;
    const gs = fileAuthGateStory(req, res, safeId);
    if (!gs.ok) return;
    try { fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true }); } catch (_) {}
    const filePath = path.join(STORY_BUNDLES_DIR, safeId + '.json');
    fs.writeFile(filePath, JSON.stringify(story, null, 2), err => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Write failed: ' + err.message }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        id: safeId,
        filename: safeId + '.json'
      }));
    });
  });
}

// DELETE /api/stories/:id   → remove a story JSON file
function handleStoryDelete(req, res, id) {
  addSecurityHeaders(res);
  if (!id || id.includes('..') || id.includes('/')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const gs = fileAuthGateStory(req, res, safeId);
  if (!gs.ok) return;
  const hit = findPresetFilePath(safeId);
  const filePath = hit ? hit.path : scanPresetDirsForIdMatch(safeId);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  fs.unlink(filePath, err => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    try {
      pruneStoryIdFromSlotsAndHome(safeId);
    } catch (e) {
      console.warn('[stories] prune slots/home after delete:', e.message);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

// DELETE /api/stories/all   → remove all story files and reset slots + home
function handleStoriesDeleteAll(req, res) {
  addSecurityHeaders(res);
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  if (gl.user && gl.user.storyIds != null) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Deleting all stories requires full access' }));
  }
  const dirs = [STORY_BUNDLES_DIR];
  let deleted = 0;
  dirs.forEach(storiesDir => {
    try {
      fs.mkdirSync(storiesDir, { recursive: true });
    } catch (_) {}
    let files = [];
    try {
      files = fs.readdirSync(storiesDir).filter(f => f.endsWith('.json') && !f.startsWith('_'));
    } catch (_) { return; }
    files.forEach(f => {
      try {
        fs.unlinkSync(path.join(storiesDir, f));
        deleted++;
      } catch (_) {}
    });
  });
  try { fs.mkdirSync(COMMON_META_DIR, { recursive: true }); } catch (_) {}
  const defaultSlots = Array.from({ length: DEFAULT_SLOTS }, (_, i) => ({ slot: i + 1, storyId: null, name: null }));
  fs.writeFileSync(SLOTS_FILE, JSON.stringify(defaultSlots, null, 2));
  fs.writeFileSync(HOME_FILE, JSON.stringify({ storyId: null }, null, 2));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, deleted }));
}

// ── Story Slots ───────────────────────────────────────────────────────────────
// Slots + Home default: assets/common/_slots.json, _home.json
//
// GET  /api/stories/slots          → current slot assignments
// POST /api/stories/slots          → overwrite all slot assignments
// POST /api/stories/slots/:n       → assign story to slot n (1-based)

function readHome() {
  try {
    const data = JSON.parse(fs.readFileSync(HOME_FILE, 'utf8'));
    const id = (data && data.storyId) ? data.storyId : null;
    if (!id) return null;
    const safe = safePresetId(id);
    if (!findPresetFilePath(safe) && !scanPresetDirsForIdMatch(id) && !findSceneFileById(id)) {
      writeHome(null);
      return null;
    }
    return id;
  } catch (_) {
    return null;
  }
}

function writeHome(storyId) {
  fs.mkdirSync(path.dirname(HOME_FILE), { recursive: true });
  fs.writeFileSync(HOME_FILE, JSON.stringify({ storyId: storyId || null }, null, 2));
}

/**
 * Contiguous P1..Pn for API + disk: no trailing empty slots after last preset (legacy 12-null tail trimmed).
 */
function normalizeSlotsFilePayload(incoming, defaultSlots, cap) {
  const list = (incoming || [])
    .filter(Boolean)
    .map(s => ({
      slot: parseInt(s.slot, 10),
      storyId: s.storyId || null,
      name: s.name || null
    }))
    .filter(s => s.slot >= 1 && s.slot <= cap);
  const byN = new Map();
  list.forEach(s => byN.set(s.slot, s));
  const maxFilled = list.reduce((m, s) => (s.storyId ? Math.max(m, s.slot) : m), 0);
  const maxKey = list.reduce((m, s) => Math.max(m, s.slot), 0);
  let hi;
  if (maxFilled === 0) {
    hi = defaultSlots;
  } else {
    hi = Math.max(defaultSlots, maxFilled);
    if (maxKey > maxFilled) {
      if (maxKey === maxFilled + 1) {
        hi = maxKey;
      } else {
        let allNullTail = true;
        for (let k = maxFilled + 1; k <= maxKey; k++) {
          const e = byN.get(k);
          if (e && e.storyId) {
            allNullTail = false;
            break;
          }
        }
        if (allNullTail) hi = maxFilled;
        else hi = Math.max(hi, maxKey);
      }
    }
  }
  hi = Math.min(Math.max(hi, defaultSlots), cap);
  const out = [];
  for (let i = 1; i <= hi; i++) {
    const s = byN.get(i);
    out.push({
      slot: i,
      storyId: s && s.storyId ? s.storyId : null,
      name: s && s.name ? s.name : null
    });
  }
  return out;
}

function readSlots() {
  let slots;
  try {
    slots = JSON.parse(fs.readFileSync(SLOTS_FILE, 'utf8'));
  } catch (_) {
    return Array.from({ length: DEFAULT_SLOTS }, (_, i) => ({ slot: i + 1, storyId: null, name: null }));
  }
  if (!Array.isArray(slots)) {
    return Array.from({ length: DEFAULT_SLOTS }, (_, i) => ({ slot: i + 1, storyId: null, name: null }));
  }
  // Scene-based quick slots store scene ids (e.g. "sc_*"), not legacy preset ids.
  // Do not prune by preset-file existence here; keep whatever assignment was saved.
  return slots.map(s => ({
    slot: s && s.slot != null ? parseInt(s.slot, 10) : null,
    storyId: s && s.storyId ? String(s.storyId) : null,
    name: s && s.name ? String(s.name) : null
  }));
}

function writeSlots(slots) {
  fs.mkdirSync(path.dirname(SLOTS_FILE), { recursive: true });
  fs.writeFileSync(SLOTS_FILE, JSON.stringify(slots, null, 2));
}

/** Remove a deleted story id from quick slots and Home (keeps slot numbers, clears assignment). */
function pruneStoryIdFromSlotsAndHome(storyId) {
  if (!storyId) return;
  const slots = readSlots();
  let changed = false;
  const next = slots.map(s => {
    if (s.storyId === storyId) {
      changed = true;
      return { slot: s.slot, storyId: null, name: null };
    }
    return s;
  });
  if (changed) writeSlots(next);
  try {
    if (readHome() === storyId) writeHome(null);
  } catch (_) {}
}

function handleSlotsGet(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(normalizeSlotsFilePayload(readSlots(), DEFAULT_SLOTS, QUICK_SLOT_CAP)));
}

function handleSlotsPost(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  let body = '';
  let rejected = false;
  req.on('data', c => {
    if (rejected) return;
    body += c;
    if (body.length > MAX_SLOTS_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    try {
      const slotsIn = JSON.parse(body);
      if (!Array.isArray(slotsIn)) throw new Error('Expected array');
      writeSlots(normalizeSlotsFilePayload(slotsIn, DEFAULT_SLOTS, QUICK_SLOT_CAP));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

function handleSlotAssign(req, res, slotN) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  let body = '';
  let rejected = false;
  req.on('data', c => {
    if (rejected) return;
    body += c;
    if (body.length > MAX_SLOT_ASSIGN_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    try {
      const { storyId, name } = JSON.parse(body);
      const slots = readSlots();
      const n = parseInt(slotN, 10);
      // Grow array if needed
      while (slots.length < n) slots.push({ slot: slots.length + 1, storyId: null, name: null });
      slots[n - 1] = { slot: n, storyId: storyId || null, name: name || null };
      writeSlots(slots);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, slot: n, storyId, name }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

function handleHomeGet(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ storyId: readHome() }));
}

function handleHomePost(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  let body = '';
  let rejected = false;
  req.on('data', c => {
    if (rejected) return;
    body += c;
    if (body.length > MAX_HOME_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    try {
      body = body || '{}';
      const { storyId } = JSON.parse(body);
      writeHome(typeof storyId === 'string' ? storyId : null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, storyId: readHome() }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

// ── Story bundles (named groups: basemap + scene order + P1–P12 quick slots) ─────────────────
// Files live under STORY_BUNDLES_DIR (assets/stories/). See migrateStoryBundlesLayoutIfNeeded().

/**
 * Which scene’s saved map view drives the Story Build card thumbnail:
 * 1) bundle.thumbnailSceneId (explicit), else 2) P1 quick slot, else 3) first sceneIds entry, else first file on disk.
 */
function pickSceneIdForStoryThumbnail(sid, storyObj) {
  if (!sid || !storyObj || typeof storyObj !== 'object') return '';
  const tryFile = id => {
    const sc = safeSceneId(id);
    if (!sc) return '';
    try {
      if (fs.existsSync(path.join(SCENES_DIR, sid, sc + '.json'))) return sc;
    } catch (_) {}
    return '';
  };
  const pref = storyObj.thumbnailSceneId != null ? String(storyObj.thumbnailSceneId).trim() : '';
  if (pref) {
    const t = tryFile(pref);
    if (t) return t;
  }
  const qs = storyObj.quickSlots && typeof storyObj.quickSlots === 'object' ? storyObj.quickSlots : null;
  if (qs && qs['1']) {
    const t = tryFile(qs['1']);
    if (t) return t;
  }
  const ids = Array.isArray(storyObj.sceneIds) ? storyObj.sceneIds.map((x) => String(x)) : [];
  for (let i = 0; i < ids.length; i++) {
    const t = tryFile(ids[i]);
    if (t) return t;
  }
  try {
    const dir = path.join(SCENES_DIR, sid);
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b));
      if (files.length) return String(files[0]).replace(/\.json$/i, '');
    }
  } catch (_) {}
  return '';
}

/**
 * Preview image for Story Build cards: chosen scene’s camera + basemap-appropriate raster tile.
 */
function readStoryCardThumbnailUrl(storyId, storyObj) {
  const sid = safePresetId(storyId);
  if (!sid || !storyObj || typeof storyObj !== 'object') return null;
  const firstSceneId = pickSceneIdForStoryThumbnail(sid, storyObj);
  let sceneRow = null;
  if (firstSceneId) {
    try {
      const fp = path.join(SCENES_DIR, sid, firstSceneId + '.json');
      sceneRow = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      sceneRow = { payload: {} };
    }
  }
  return computeStoryCardThumbnailUrl(storyObj, sceneRow);
}

function ensureFileStoryHomeScene(storyId) {
  const sid = safePresetId(storyId);
  if (!sid) return { ok: false, homeSceneId: null, sceneCount: 0 };
  const storyPath = path.join(STORY_BUNDLES_DIR, sid + '.json');
  let storyObj;
  try {
    storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  } catch (_) {
    return { ok: false, homeSceneId: null, sceneCount: 0 };
  }
  const dir = path.join(SCENES_DIR, sid);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  let sceneFiles = [];
  try {
    sceneFiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  } catch (_) { sceneFiles = []; }
  const fileIds = sceneFiles.map((f) => String(f).replace(/\.json$/i, ''));
  let sceneIds = Array.isArray(storyObj.sceneIds) ? storyObj.sceneIds.map((x) => String(x)) : [];
  let changed = false;

  if (storyObj.homeSceneId != null) {
    storyObj.homeSceneId = null;
    changed = true;
  }

  const existingFileSet = new Set(fileIds);
  const seen = new Set();
  const merged = [];
  sceneIds.forEach((id) => {
    const sid2 = String(id);
    if (existingFileSet.has(sid2) && !seen.has(sid2)) {
      merged.push(sid2);
      seen.add(sid2);
    }
  });
  fileIds.forEach((id) => {
    if (!seen.has(id)) {
      merged.push(id);
      seen.add(id);
    }
  });
  if (JSON.stringify(merged) !== JSON.stringify(sceneIds)) {
    sceneIds = merged;
    storyObj.sceneIds = merged;
    changed = true;
  }
  if (changed) {
    storyObj.updatedAt = new Date().toISOString();
    try { fs.writeFileSync(storyPath, JSON.stringify(storyObj, null, 2)); } catch (_) {}
  }
  return { ok: true, homeSceneId: null, sceneCount: fileIds.length };
}

function handleStoryBundlesListFile(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  let files;
  try {
    fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true });
    files = fs.readdirSync(STORY_BUNDLES_DIR).filter(f => f.endsWith('.json'));
  } catch (e) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('[]');
  }
  const list = [];
  files.forEach(filename => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(STORY_BUNDLES_DIR, filename), 'utf8'));
      if (!isStoryBundleJson(data)) return;
      const slots = Array.isArray(data.slots) ? data.slots : [];
      const filled = slots.filter(x => x && typeof x === 'object').length;
      let sceneCount = 0;
      let homeSceneId = null;
      try {
        const ensured = ensureFileStoryHomeScene(data.id || filename.replace('.json', ''));
        if (ensured && ensured.ok) {
          sceneCount = Number(ensured.sceneCount) || 0;
        } else {
          const storySceneDir = path.join(SCENES_DIR, safePresetId(data.id || filename.replace('.json', '')));
          sceneCount = fs.existsSync(storySceneDir)
            ? fs.readdirSync(storySceneDir).filter((f) => f.endsWith('.json')).length
            : 0;
        }
      } catch (_) {}
      let thumbnailUrl = null;
      try {
        thumbnailUrl = readStoryCardThumbnailUrl(data.id || filename.replace('.json', ''), data);
      } catch (_) {}
      list.push({
        id: data.id || filename.replace('.json', ''),
        name: data.name || filename.replace('.json', ''),
        updatedAt: data.updatedAt || null,
        homeSceneId,
        thumbnailSceneId:
          data.thumbnailSceneId != null && String(data.thumbnailSceneId).trim() !== ''
            ? String(data.thumbnailSceneId).trim()
            : null,
        visibleSlotCount: Math.max(1, Math.min(12, Number(data.visibleSlotCount) || MAX_SCENES_PER_STORY)),
        homeName: data.home && data.home.name ? data.home.name : '',
        slotCount: filled,
        sceneCount,
        thumbnailUrl
      });
    } catch (e) { /* skip */ }
  });
  list.sort((a, b) => {
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return tb - ta || a.name.localeCompare(b.name);
  });
  const out = fileAuthFilterBundleList(list, gl.user);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

function handleStoryBundleReadFile(req, res, id) {
  if (!id || id.includes('..') || id.includes('/')) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const gs = fileAuthGateStory(req, res, safeId);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  try { ensureFileStoryHomeScene(safeId); } catch (_) {}
  const filePath = path.join(STORY_BUNDLES_DIR, safeId + '.json');
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(data);
  });
}

function handleStoryBundleSaveFile(req, res) {
  if (req.method !== 'POST') {
    addSecurityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let body = '';
  let rejected = false;
  req.on('data', chunk => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_STORY_BUNDLE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    addSecurityHeaders(res);
    let bundle;
    try { bundle = JSON.parse(body); } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    if (!bundle.id) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Missing id' }));
    }
    const nv = validatedFileStoryOrSceneName(bundle.name, 'Story name');
    if (!nv.ok) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: nv.error }));
    }
    bundle.name = nv.name;
    const safeId = String(bundle.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    bundle.id = safeId;
    const gs = fileAuthGateStory(req, res, safeId);
    if (!gs.ok) return;
    const filePath = path.join(STORY_BUNDLES_DIR, safeId + '.json');
    bundle.sceneIds = Array.isArray(bundle.sceneIds)
      ? bundle.sceneIds.map((x) => safeSceneId(x)).filter(Boolean)
      : [];
    if (bundle.thumbnailSceneId != null && String(bundle.thumbnailSceneId).trim() !== '') {
      const ts = safeSceneId(bundle.thumbnailSceneId);
      const tpath = path.join(SCENES_DIR, safeId, ts + '.json');
      if (ts && fs.existsSync(tpath)) bundle.thumbnailSceneId = ts;
      else delete bundle.thumbnailSceneId;
    } else {
      delete bundle.thumbnailSceneId;
    }
    bundle.homeSceneId = null;
    delete bundle.homeScenePayload;
    const nowIso = new Date().toISOString();
    bundle.updatedAt = nowIso;
    if (!bundle.createdAt) bundle.createdAt = nowIso;
    if (fileStoryDisplayNameTaken(safeId, bundle.name)) {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'A story with this name already exists' }));
    }
    try { fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true }); } catch (_) {}
    fs.writeFile(filePath, JSON.stringify(bundle, null, 2), err => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: err.message }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id: safeId }));
    });
  });
}

function fileStoryDisplayNameTaken(excludeSafeId, displayName) {
  const norm = String(displayName || '').trim().toLowerCase();
  if (!norm) return false;
  let files;
  try {
    fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true });
    files = fs.readdirSync(STORY_BUNDLES_DIR).filter((f) => f.endsWith('.json'));
  } catch (_) {
    return false;
  }
  const ex = String(excludeSafeId || '');
  for (let i = 0; i < files.length; i++) {
    const filename = files[i];
    try {
      const data = JSON.parse(fs.readFileSync(path.join(STORY_BUNDLES_DIR, filename), 'utf8'));
      if (!isStoryBundleJson(data)) continue;
      const bid = data.id || filename.replace(/\.json$/i, '');
      const safeBid = String(bid).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      if (safeBid === ex) continue;
      const n = String(data.name || '').trim().toLowerCase();
      if (n === norm) return true;
    } catch (_) { /* skip */ }
  }
  return false;
}

function handleStoryBundlePatchFile(req, res, id) {
  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    addSecurityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (!id || id.includes('..') || id.includes('/')) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const gs = fileAuthGateStory(req, res, safeId);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  let body = '';
  let rejected = false;
  req.on('data', (chunk) => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_STORY_BUNDLE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let parsed;
    try {
      parsed = JSON.parse(body || '{}');
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    const hasName = parsed.name != null;
    const hasThumb = Object.prototype.hasOwnProperty.call(parsed, 'thumbnailSceneId');
    if (!hasName && !hasThumb) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Nothing to update' }));
    }
    const filePath = path.join(STORY_BUNDLES_DIR, safeId + '.json');
    let storyObj;
    try {
      storyObj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    if (!isStoryBundleJson(storyObj)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid story file' }));
    }
    if (hasName) {
      const nv = validatedFileStoryOrSceneName(parsed.name, 'Story name');
      if (!nv.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: nv.error }));
      }
      if (fileStoryDisplayNameTaken(safeId, nv.name)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'A story with this name already exists' }));
      }
      storyObj.name = nv.name;
    }
    if (hasThumb) {
      if (parsed.thumbnailSceneId == null || parsed.thumbnailSceneId === '') {
        delete storyObj.thumbnailSceneId;
      } else {
        const ts = safeSceneId(parsed.thumbnailSceneId);
        const sceneFp = path.join(SCENES_DIR, safeId, ts + '.json');
        if (!ts || !fs.existsSync(sceneFp)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid thumbnail scene' }));
        }
        storyObj.thumbnailSceneId = ts;
      }
    }
    storyObj.updatedAt = new Date().toISOString();
    try {
      fs.writeFileSync(filePath, JSON.stringify(storyObj, null, 2));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message || 'Save failed' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        id: safeId,
        name: storyObj.name,
        thumbnailSceneId: storyObj.thumbnailSceneId != null ? storyObj.thumbnailSceneId : null
      })
    );
  });
}

function handleStoryBundleDeleteFile(req, res, id) {
  if (!id || id.includes('..') || id.includes('/')) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const gs = fileAuthGateStory(req, res, safeId);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  const filePath = path.join(STORY_BUNDLES_DIR, safeId + '.json');
  fs.unlink(filePath, err => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    try {
      const sceneDir = path.join(SCENES_DIR, safeId);
      if (fs.existsSync(sceneDir)) {
        fs.readdirSync(sceneDir).forEach((f) => {
          try { fs.unlinkSync(path.join(sceneDir, f)); } catch (_) {}
        });
        try { fs.rmdirSync(sceneDir); } catch (_) {}
      }
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

/**
 * POST /api/story-bundles/:id/duplicate — copy bundle + scene files under a new story id.
 * The source story JSON and scene files are read-only; the duplicate is a new id + new scene files.
 * Embedded `slots` are cleared; `quickSlots` (P1–P12 scene ids) are remapped to new scene ids so the map toolbar resolves names.
 */
function handleStoryBundleDuplicateFile(req, res, sourceId) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  if (!sourceId || String(sourceId).includes('..') || String(sourceId).includes('/')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const resolved = resolveStoryBundleFileAndDiskId(sourceId);
  if (!resolved) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  const safeSource = resolved.diskId;
  const gs = fileAuthGateStory(req, res, safeSource);
  if (!gs.ok) return;
  if (gs.user && gs.user.storyIds != null) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Duplicating stories requires full story access' }));
  }
  const storyPath = resolved.filePath;
  let storyObj;
  try {
    storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  if (!isStoryBundleJson(storyObj)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid story file' }));
  }

  let body = '';
  let rejected = false;
  req.on('data', chunk => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_STORY_BUNDLE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let requestedName = null;
    let requestedDefaultBasemap = null;
    let requestedMapboxStyleUrl = null;
    try {
      const j = JSON.parse(body || '{}');
      if (j && j.name != null && String(j.name).trim() !== '') {
        requestedName = String(j.name).trim();
      }
      if (j && j.defaultBasemap != null && String(j.defaultBasemap).trim() !== '') {
        const d = String(j.defaultBasemap).trim().toLowerCase();
        const allowed = new Set(['basemap', 'satellite', 'dark', 'light']);
        if (!allowed.has(d)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid defaultBasemap' }));
        }
        requestedDefaultBasemap = d;
      }
      if (j && j.mapboxStyleUrl != null && String(j.mapboxStyleUrl).trim() !== '') {
        const u = String(j.mapboxStyleUrl).trim();
        if (u.indexOf('mapbox://') === 0 || u.indexOf('https://') === 0) {
          requestedMapboxStyleUrl = u.slice(0, 2048);
        }
      }
    } catch (_) {
      /* ignore */
    }

    const safeNew =
      'st_' +
      Date.now().toString(36) +
      '_' +
      Math.random().toString(36).slice(2, 10);
    const safeNewId = String(safeNew).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

    const fallbackBase = 'Copy of ' + String(storyObj.name || 'Story').trim();
    const baseLabel = requestedName ? requestedName : fallbackBase;
    let dupName = baseLabel;
    let n = 2;
    for (;;) {
      const nv = validatedFileStoryOrSceneName(dupName, 'Story name');
      if (!nv.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: nv.error }));
      }
      if (!fileStoryDisplayNameTaken(safeNewId, nv.name)) {
        dupName = nv.name;
        break;
      }
      dupName = baseLabel + ' (' + n + ')';
      n++;
    }

    finishStoryBundleDuplicateAfterName(
      res,
      safeSource,
      storyObj,
      safeNewId,
      dupName,
      requestedDefaultBasemap,
      requestedMapboxStyleUrl
    );
  });
}

function finishStoryBundleDuplicateAfterName(res, safeSource, storyObj, safeNewId, dupName, defaultBasemapOverride, mapboxStyleUrlOverride) {
  const sourceDir = path.join(SCENES_DIR, safeSource);
  const sceneIdsOrder = Array.isArray(storyObj.sceneIds) ? storyObj.sceneIds.map((x) => String(x)) : [];
  let diskIds = [];
  try {
    if (fs.existsSync(sourceDir)) {
      diskIds = fs
        .readdirSync(sourceDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => String(f).replace(/\.json$/i, ''));
    }
  } catch (_) {
    diskIds = [];
  }
  const ordered = [];
  const seen = new Set();
  sceneIdsOrder.forEach((id) => {
    if (!seen.has(id)) {
      ordered.push(id);
      seen.add(id);
    }
  });
  diskIds.forEach((id) => {
    if (!seen.has(id)) {
      ordered.push(id);
      seen.add(id);
    }
  });

  const idMap = {};
  const newSceneIds = [];
  const destDir = path.join(SCENES_DIR, safeNewId);
  try {
    fs.mkdirSync(destDir, { recursive: true });
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: e.message || 'Could not create scene directory' }));
  }

  for (let i = 0; i < ordered.length; i++) {
    const oldScid = ordered[i];
    const fp = path.join(SCENES_DIR, safeSource, oldScid + '.json');
    if (!fs.existsSync(fp)) continue;
    let row;
    try {
      row = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      continue;
    }
    const newScid = newFileSceneId();
    idMap[oldScid] = newScid;
    row.id = newScid;
    row.storyId = safeNewId;
    row.updatedAt = new Date().toISOString();
    if (row.createdAt) row.createdAt = new Date().toISOString();
    try {
      fs.writeFileSync(path.join(destDir, newScid + '.json'), JSON.stringify(row, null, 2));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message || 'Could not copy scene' }));
    }
    newSceneIds.push(newScid);
  }

  const newBundle = JSON.parse(JSON.stringify(storyObj));
  newBundle.id = safeNewId;
  newBundle.name = dupName;
  if (defaultBasemapOverride && typeof defaultBasemapOverride === 'string') {
    const prev = newBundle.payload && typeof newBundle.payload === 'object' ? newBundle.payload : {};
    newBundle.payload = Object.assign({}, prev, { defaultBasemap: defaultBasemapOverride });
    const d = String(defaultBasemapOverride).trim().toLowerCase();
    const type =
      d === 'satellite' || d === 'sat'
        ? 'satellite'
        : d === 'dark'
          ? 'dark'
          : d === 'light'
            ? 'light'
            : 'basemap';
    const prevEnv =
      newBundle.basemapEnvelope && typeof newBundle.basemapEnvelope === 'object' ? newBundle.basemapEnvelope : {};
    const prevTbs =
      prevEnv.touchBasemapSettings && typeof prevEnv.touchBasemapSettings === 'object'
        ? prevEnv.touchBasemapSettings
        : {};
    const prevBm = prevTbs.basemap && typeof prevTbs.basemap === 'object' ? prevTbs.basemap : {};
    const nextBm = Object.assign({}, prevBm, { type });
    if (type === 'basemap' && mapboxStyleUrlOverride && typeof mapboxStyleUrlOverride === 'string') {
      nextBm.mapboxStyleUrl = mapboxStyleUrlOverride;
    } else if (type !== 'basemap') {
      delete nextBm.mapboxStyleUrl;
    }
    newBundle.basemapEnvelope = Object.assign({}, prevEnv, {
      touchBasemapSettings: Object.assign({}, prevTbs, {
        basemap: nextBm
      })
    });
  }
  newBundle.sceneIds = newSceneIds;
  let newHome = null;
  if (storyObj.homeSceneId != null && idMap[String(storyObj.homeSceneId)]) {
    newHome = idMap[String(storyObj.homeSceneId)];
  } else if (newSceneIds.length) {
    newHome = newSceneIds[0];
  }
  newBundle.homeSceneId = newHome;
  newBundle.slots = Array.from({ length: 12 }, () => null);
  delete newBundle.homeScenePayload;
  // Remap P1–P12 quick slot scene ids — a deep copy of the bundle would leave OLD scene ids that
  // do not exist under the new story, so loadSlots() resolves every slot to empty on the map toolbar.
  newBundle.quickSlots = {};
  if (storyObj.quickSlots && typeof storyObj.quickSlots === 'object') {
    Object.keys(storyObj.quickSlots).forEach((k) => {
      const oldScid = storyObj.quickSlots[k];
      if (oldScid == null || String(oldScid).trim() === '') return;
      const nu = idMap[String(oldScid)];
      if (nu) newBundle.quickSlots[k] = nu;
    });
  }
  if (storyObj.thumbnailSceneId && idMap[String(storyObj.thumbnailSceneId)]) {
    newBundle.thumbnailSceneId = idMap[String(storyObj.thumbnailSceneId)];
  } else {
    delete newBundle.thumbnailSceneId;
  }
  newBundle.updatedAt = new Date().toISOString();

  const outPath = path.join(STORY_BUNDLES_DIR, safeNewId + '.json');
  try {
    fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(newBundle, null, 2));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: e.message || 'Could not save story' }));
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, id: safeNewId, name: dupName }));
}

function handleStoryBundleScenesListFile(req, res, storyId) {
  const sid = safePresetId(storyId);
  if (!sid) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid story id' }));
  }
  const gs = fileAuthGateStory(req, res, sid);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  ensureFileStoryHomeScene(sid);
  const dir = path.join(SCENES_DIR, sid);
  let order = [];
  try {
    const storyPath = path.join(STORY_BUNDLES_DIR, sid + '.json');
    const storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
    if (Array.isArray(storyObj.sceneIds)) order = storyObj.sceneIds.map((x) => String(x));
  } catch (_) {
    order = [];
  }
  let files = [];
  try {
    if (fs.existsSync(dir)) files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (_) {}
  const byId = {};
  files.forEach((f) => {
    try {
      const obj = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const id = obj && obj.id ? String(obj.id) : f.replace(/\.json$/i, '');
      byId[id] = {
        id,
        name: obj && obj.name ? String(obj.name) : f.replace(/\.json$/i, ''),
        is_home: false,
        updated_at: obj && obj.updatedAt ? obj.updatedAt : null
      };
    } catch (_) {}
  });
  const index = new Map();
  order.forEach((id, i) => index.set(String(id), i));
  const out = Object.values(byId).sort((a, b) => {
    const ia = index.has(String(a.id)) ? index.get(String(a.id)) : 1e9;
    const ib = index.has(String(b.id)) ? index.get(String(b.id)) : 1e9;
    if (ia !== ib) return ia - ib;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

function fileStorySceneNameExists(storyId, wantedName, excludeSceneId) {
  const sid = safePresetId(storyId);
  const norm = String(wantedName || '').trim().toLowerCase();
  if (!sid || !norm) return false;
  const ex = String(excludeSceneId || '').trim();
  const dir = path.join(SCENES_DIR, sid);
  let files = [];
  try {
    if (fs.existsSync(dir)) files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (_) {}
  for (const f of files) {
    try {
      const obj = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const rid = String((obj && obj.id) || f.replace(/\.json$/i, '')).trim();
      if (ex && rid === ex) continue;
      const rname = String((obj && obj.name) || '').trim().toLowerCase();
      if (rname && rname === norm) return true;
    } catch (_) {}
  }
  return false;
}

function handleStoryBundleSceneCreateFile(req, res, storyId) {
  const sid0 = safePresetId(storyId);
  if (!sid0) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid story id' }));
  }
  const gs0 = fileAuthGateStory(req, res, sid0);
  if (!gs0.ok) return;
  addSecurityHeaders(res);
  let body = '';
  let rejected = false;
  req.on('data', (chunk) => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_FILE_SCENE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let payload;
    try { payload = JSON.parse(body || '{}'); } catch (_) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    const sid = sid0;
    const nv = validatedFileStoryOrSceneName((payload && payload.name) || '', 'Scene name');
    if (!nv.ok) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: nv.error }));
    }
    const name = nv.name;
    if (fileStorySceneNameExists(sid, name, '')) {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'A scene with this name already exists in this story' }));
    }
    const sceneId = payload.id ? safeSceneId(payload.id) : newFileSceneId();
    const scenePayload = payload && typeof payload.payload === 'object' && payload.payload ? payload.payload : {};
    const dir = path.join(SCENES_DIR, sid);
    const existingSceneCount = (() => {
      try {
        if (!fs.existsSync(dir)) return 0;
        return fs.readdirSync(dir).filter((f) => /\.json$/i.test(f)).length;
      } catch (_) {
        return 0;
      }
    })();
    const maxScenes = effectiveMaxScenesPerStoryFromRequest(req, MAX_SCENES_PER_STORY);
    if (existingSceneCount >= maxScenes) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          error: 'Scene limit reached (max ' + String(maxScenes) + ' scenes per story)'
        })
      );
    }
    const row = {
      id: sceneId,
      storyId: sid,
      name,
      payload: scenePayload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    const fp = path.join(dir, sceneId + '.json');
    fs.writeFile(fp, JSON.stringify(row, null, 2), (err) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: err.message }));
      }
      try {
        const storyPath = path.join(STORY_BUNDLES_DIR, sid + '.json');
        const storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
        const sceneIds = Array.isArray(storyObj.sceneIds) ? storyObj.sceneIds.map((x) => String(x)) : [];
        if (!sceneIds.includes(sceneId)) sceneIds.push(sceneId);
        storyObj.sceneIds = sceneIds;
        storyObj.updatedAt = new Date().toISOString();
        fs.writeFileSync(storyPath, JSON.stringify(storyObj, null, 2));
      } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, scene: { id: row.id, name: row.name, payload: row.payload } }));
    });
  });
}

function handleStoryBundleSceneGetFile(req, res, storyId, sceneId) {
  const sid = safePresetId(storyId);
  const scid = safeSceneId(sceneId);
  if (!sid || !scid) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const gs = fileAuthGateStory(req, res, sid);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  const fp = path.join(SCENES_DIR, sid, scid + '.json');
  fs.readFile(fp, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    try {
      const row = JSON.parse(String(data || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: row && row.id ? row.id : scid,
        name: row && row.name ? row.name : scid,
        payload: row && row.payload && typeof row.payload === 'object' ? row.payload : {},
        updated_at: row && row.updatedAt ? row.updatedAt : null
      }));
    } catch (_) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid scene file' }));
    }
  });
}

function handleStoryBundleScenePatchFile(req, res, storyId, sceneId) {
  const sid = safePresetId(storyId);
  const scid = safeSceneId(sceneId);
  if (!sid || !scid) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const gs = fileAuthGateStory(req, res, sid);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  const fp = path.join(SCENES_DIR, sid, scid + '.json');
  let body = '';
  let rejected = false;
  req.on('data', (chunk) => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_FILE_SCENE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let patch;
    try { patch = JSON.parse(body || '{}'); } catch (_) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    let row;
    try { row = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    if (patch.name != null) {
      const nv = validatedFileStoryOrSceneName(patch.name, 'Scene name');
      if (!nv.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: nv.error }));
      }
      const nextName = nv.name;
      if (fileStorySceneNameExists(sid, nextName, scid)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'A scene with this name already exists in this story' }));
      }
      row.name = nextName;
    }
    if (patch.payload != null && typeof patch.payload === 'object') row.payload = patch.payload;
    row.id = row.id || scid;
    row.storyId = sid;
    row.updatedAt = new Date().toISOString();
    fs.writeFile(fp, JSON.stringify(row, null, 2), (err) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: err.message }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, scene: { id: row.id, name: row.name, payload: row.payload, updated_at: row.updatedAt } }));
    });
  });
}

function handleStoryBundleSceneDeleteFile(req, res, storyId, sceneId) {
  const sid = safePresetId(storyId);
  const scid = safeSceneId(sceneId);
  if (!sid || !scid) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const gs = fileAuthGateStory(req, res, sid);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  const fp = path.join(SCENES_DIR, sid, scid + '.json');
  try {
    const storyPath = path.join(STORY_BUNDLES_DIR, sid + '.json');
    const storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
    if (storyObj && storyObj.homeSceneId && String(storyObj.homeSceneId) === scid) {
      storyObj.homeSceneId = null;
      storyObj.updatedAt = new Date().toISOString();
      fs.writeFileSync(storyPath, JSON.stringify(storyObj, null, 2));
    }
  } catch (_) {}
  fs.unlink(fp, (err) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    try {
      const storyPath = path.join(STORY_BUNDLES_DIR, sid + '.json');
      const storyObj = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
      const sceneIds = Array.isArray(storyObj.sceneIds) ? storyObj.sceneIds.map((x) => String(x)) : [];
      storyObj.sceneIds = sceneIds.filter((x) => x !== scid);
      if (storyObj.quickSlots && typeof storyObj.quickSlots === 'object') {
        Object.keys(storyObj.quickSlots).forEach((k) => {
          if (String(storyObj.quickSlots[k]) === scid) delete storyObj.quickSlots[k];
        });
      }
      if (storyObj.thumbnailSceneId && String(storyObj.thumbnailSceneId) === scid) {
        delete storyObj.thumbnailSceneId;
      }
      storyObj.updatedAt = new Date().toISOString();
      fs.writeFileSync(storyPath, JSON.stringify(storyObj, null, 2));
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

function handleStoriesList(req, res) {
  const gl = fileAuthGateList(req, res);
  if (!gl.ok) return;
  addSecurityHeaders(res);
  const byId = new Map();
  const scanOrder = [['story', STORY_BUNDLES_DIR]];
  scanOrder.forEach(([presetStorage, dir]) => {
    let files;
    try {
      fs.mkdirSync(dir, { recursive: true });
      files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_'));
    } catch (_) { return; }
    files.forEach(filename => {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, filename), 'utf8'));
        if (!data || !data.id || !data.name) return;
        if (isStoryBundleJson(data)) {
          const sceneCount = Array.isArray(data.sceneIds) ? data.sceneIds.length : 0;
          byId.set(data.id, {
            id: data.id,
            name: data.name,
            description: data.description || '',
            order: typeof data.order === 'number' ? data.order : 99,
            filename,
            presetStorage,
            fillCount: 0,
            cityFillCount: 0,
            markerCount: 0,
            sceneCount,
            touchStoryBundleId: data.id || null,
            touchStoryBundleName: data.name || null,
            touchStoryRole: 'storyBundle'
          });
          return;
        }
        byId.set(data.id, {
          id: data.id,
          name: data.name,
          description: data.description || '',
          order: typeof data.order === 'number' ? data.order : 99,
          filename,
          presetStorage,
          fillCount: Array.isArray(data.fills) ? data.fills.length : 0,
          cityFillCount: Array.isArray(data.cityFills) ? data.cityFills.length : 0,
          markerCount: Array.isArray(data.markers) ? data.markers.length : 0,
          touchStoryBundleId: data.touchStoryBundleId || null,
          touchStoryBundleName: data.touchStoryBundleName || null,
          touchStoryRole: data.touchStoryRole || null
        });
      } catch (_) { /* skip malformed */ }
    });
  });
  let list = Array.from(byId.values());
  list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  if (gl.user && gl.user.storyIds != null) {
    const allow = new Set(gl.user.storyIds.map(String));
    list = list.filter((row) => allow.has(String(row.touchStoryBundleId || row.id)));
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(list));
}

const MAX_PROMOTE_BODY_BYTES = 4096;

function _normPresetDisplayName(name) {
  return String(name || '').trim().toLowerCase();
}

/** First story id in `assets/stories` whose `name` matches (case-insensitive), excluding `_*.json`. */
function findMainPresetIdByDisplayName(displayName) {
  const want = _normPresetDisplayName(displayName);
  if (!want) return null;
  let files;
  try {
    files = fs.readdirSync(STORY_BUNDLES_DIR).filter(f => f.endsWith('.json') && !f.startsWith('_'));
  } catch (_) {
    return null;
  }
  for (let i = 0; i < files.length; i++) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(STORY_BUNDLES_DIR, files[i]), 'utf8'));
      if (!data || !data.id) continue;
      if (_normPresetDisplayName(data.name) === want) return String(data.id);
    } catch (_) { /* skip */ }
  }
  return null;
}

function _newPromotedPresetIdFromName(name) {
  let s = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!s) s = 'preset';
  if (s.length > 40) s = s.slice(0, 40).replace(/_+$/g, '');
  return s + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function _writeMainPresetJson(safeFileId, dataObj) {
  const o = JSON.parse(JSON.stringify(dataObj));
  o.id = safeFileId;
  delete o.touchPresetStorage;
  fs.mkdirSync(STORY_BUNDLES_DIR, { recursive: true });
  fs.writeFileSync(path.join(STORY_BUNDLES_DIR, safeFileId + '.json'), JSON.stringify(o, null, 2));
}

function handleStoryPromoteFile(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let body = '';
  let rejected = false;
  req.on('data', chunk => {
    if (rejected) return;
    body += chunk;
    if (body.length > MAX_PROMOTE_BODY_BYTES) {
      rejected = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.pause();
    }
  });
  req.on('end', () => {
    if (rejected || res.writableEnded) return;
    let payload;
    try { payload = JSON.parse(body || '{}'); } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    const safeId = safePresetId(payload.id);
    if (!safeId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Missing id' }));
    }
    const gs = fileAuthGateStory(req, res, safeId);
    if (!gs.ok) return;
    const hit = findPresetFilePath(safeId) || scanPresetDirsForIdMatch(safeId);
    if (!hit) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Story not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, id: safeId, presetStorage: 'story' }));
  });
}

function handleStoryFile(req, res, id) {
  if (!id || id.includes('..') || id.includes('/')) {
    addSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid id' }));
  }
  const raw = id.endsWith('.json') ? id.slice(0, -5) : id;
  const safeId = safePresetId(raw);
  let hit = findPresetFilePath(safeId);
  let filePath = hit ? hit.path : null;
  if (!filePath) filePath = scanPresetDirsForIdMatch(safeId);
  if (!filePath && String(raw).startsWith('sc_')) filePath = findSceneFileById(raw);
  if (!filePath) {
    addSecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  let gateStoryId = safeId;
  try {
    const sceneParent = path.dirname(filePath);
    if (sceneParent.startsWith(SCENES_DIR)) {
      const rel = path.relative(SCENES_DIR, sceneParent);
      const first = String(rel).split(path.sep)[0];
      if (first) gateStoryId = first;
    }
  } catch (_) {}
  const gs = fileAuthGateStory(req, res, gateStoryId);
  if (!gs.ok) return;
  addSecurityHeaders(res);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'Not found' })); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(data);
  });
}

/** Serve a project root HTML file (optional signup boot injection for auth pages). */
function sendProjectHtml(req, res, fileName, options = {}) {
  const noStore = options.noStore !== false;
  const injectSignupBoot = !!options.injectSignupBoot;
  const fp = path.join(process.cwd(), fileName);
  fs.readFile(fp, (err, data) => {
    if (err) {
      addSecurityHeaders(res);
      res.statusCode = 404;
      return res.end('Not Found');
    }
    addSecurityHeaders(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (noStore) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    if (req.method === 'HEAD') return res.end();
    if (injectSignupBoot) {
      let html = data.toString('utf8');
      const signupOff = !!(touchDb && typeof touchDb.isTouchSignupDisabled === 'function' && touchDb.isTouchSignupDisabled());
      const boot = signupOff
        ? '<script>window.__TOUCH_SIGNUP_DISABLED_BOOT=true;</script>'
        : '';
      html = html.replace('<!-- touch-boot-signup-placeholder -->', boot);
      return res.end(Buffer.from(html, 'utf8'));
    }
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url);

  const decodedPathname = (() => {
    try {
      return decodeURIComponent(parsedUrl.pathname || '/');
    } catch {
      return parsedUrl.pathname || '/';
    }
  })();

  // ATLAS shell: canonical HTML under /pages/*.html (works with Live Server). Short aliases redirect here.
  if (req.method === 'GET' || req.method === 'HEAD') {
    const p = decodedPathname || '/';
    const qOnly = parsedUrl.search || '';
    if (p === '/' || p === '') {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/home.html' + qOnly });
      return res.end();
    }
    if (p === '/home' || p === '/home/' || p === '/home.html') {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/home.html' + qOnly });
      return res.end();
    }
    if (p === '/login' || p === '/login/' || p === '/login.html') {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/login.html' + qOnly });
      return res.end();
    }
    if (p === '/settings' || p === '/settings/' || p === '/settings.html') {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/settings.html' + qOnly });
      return res.end();
    }
    /* Former Phase-1 ops shell removed — traffic/city features target map-first. */
    if (p === '/ops' || p === '/ops/' || p === '/ops.html' || p === '/pages/ops.html') {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/home.html' + qOnly });
      return res.end();
    }
    // Map shell: `/basemap/`, `/basemap`, `/basemap.html` → `pages/basemap.html` (avoid static handler hitting `basemap/` as a directory → Not Found).
    const basemapNorm = (decodedPathname || '').replace(/\/+$/, '');
    if (basemapNorm === '/basemap' || basemapNorm === '/basemap.html') {
      return sendProjectHtml(req, res, path.join('pages', 'basemap.html'), { noStore: false, injectSignupBoot: false });
    }
    if (
      p === '/layer' ||
      p === '/layer/' ||
      p === '/layer.html' ||
      p === '/pages/layer.html'
    ) {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/home.html' + qOnly });
      return res.end();
    }
    if (
      p === '/basemap-settings' ||
      p === '/basemap-settings/' ||
      p === '/basemap-settings.html' ||
      p === '/pages/basemap-settings.html'
    ) {
      addSecurityHeaders(res);
      res.writeHead(302, { Location: '/pages/home.html' + qOnly });
      return res.end();
    }
    if (p === '/index.html') {
      addSecurityHeaders(res);
      const q = parsedUrl.search || '';
      res.writeHead(302, { Location: '/basemap.html' + q });
      return res.end();
    }
  }

  // ── API: tile cache status ───────────────────────────────────────────────
  if (decodedPathname === '/api/tiles/status') {
    return handleTileStatus(req, res);
  }

  // Microsoft Entra ID (Azure AD) SSO — optional; see .env.example (TOUCH_ENTRA_*). Requires PostgreSQL/Oracle app DB.
  let touchEntraConfig = null;
  try {
    touchEntraConfig = require('./lib/touch-entra-config');
  } catch (e) {
    touchEntraConfig = null;
  }
  if (decodedPathname === '/api/auth/sso-config' && req.method === 'GET') {
    addSecurityHeaders(res);
    const useDb = !!(touchDb && touchDb.isEnabled());
    const eOn = !!(touchEntraConfig && touchEntraConfig.isConfigured());
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        entra: {
          enabled: !!(useDb && eOn),
          authorizeStartUrl: useDb && eOn ? '/api/auth/entra/start' : null
        }
      })
    );
  }
  if (decodedPathname === '/api/auth/entra/start' && req.method === 'GET') {
    try {
      return require('./lib/touch-entra-oauth').handleEntraStart(req, res);
    } catch (e) {
      addSecurityHeaders(res);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message || 'SSO failed' }));
    }
  }
  if (decodedPathname === '/api/auth/entra/callback' && req.method === 'GET') {
    return require('./lib/touch-entra-oauth').handleEntraCallback(req, res);
  }

  const useDbStories = !!(touchDb && touchDb.isEnabled());

  if (parsedUrl.pathname === '/api/auth/me' && req.method === 'GET') {
    if (useDbStories) return touchDb.handleAuthMe(req, res);
    if (touchFileAuth && touchFileAuth.isEnabled()) return touchFileAuth.handleAuthMe(req, res);
    addSecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        storiesUseDatabase: false,
        authAvailable: false,
        signupDisabled: false,
        authenticated: false,
        user: null,
        entraSsoAvailable: false
      })
    );
  }
  if (!useDbStories && touchFileAuth && touchFileAuth.isEnabled() && parsedUrl.pathname === '/api/auth/login' && req.method === 'POST') {
    return touchFileAuth.handleAuthLogin(req, res);
  }
  if (!useDbStories && touchFileAuth && touchFileAuth.isEnabled() && parsedUrl.pathname === '/api/auth/logout' && req.method === 'POST') {
    return touchFileAuth.handleAuthLogout(req, res);
  }
  if (
    useDbStories &&
    parsedUrl.pathname === '/api/user/max-scenes-per-story' &&
    (req.method === 'POST' || req.method === 'PUT')
  ) {
    return touchDb.handleUserMaxScenesPost(req, res);
  }
  if (decodedPathname === '/api/project/basemap-styles' && req.method === 'GET') {
    if (touchDb && touchDb.isEnabled()) {
      return require('./lib/touch-project-basemap-styles-db').handleGet(req, res);
    }
    return require('./lib/touch-project-basemap-styles').handleGet(req, res);
  }
  if (decodedPathname === '/api/project/basemap-styles' && req.method === 'PUT') {
    if (touchDb && touchDb.isEnabled()) {
      return require('./lib/touch-project-basemap-styles-db').handlePut(req, res);
    }
    return require('./lib/touch-project-basemap-styles').handlePut(req, res);
  }
  if (decodedPathname === '/api/project/touch-app-state' && req.method === 'GET') {
    return require('./lib/touch-project-app-state').handleGet(req, res);
  }
  if (decodedPathname === '/api/project/touch-app-state' && req.method === 'PUT') {
    return require('./lib/touch-project-app-state').handlePut(req, res);
  }
  if (decodedPathname === '/api/user/home-basemap-styles' && req.method === 'GET') {
    if (useDbStories) return touchDb.handleUserHomeBasemapStylesGet(req, res);
    return sendHomeBasemapStylesRequiresDatabase(res);
  }
  if (decodedPathname === '/api/user/home-basemap-styles' && req.method === 'PUT') {
    if (useDbStories) return touchDb.handleUserHomeBasemapStylesPut(req, res);
    return sendHomeBasemapStylesRequiresDatabase(res);
  }
  // Basemap templates: always match these paths so missing DB returns JSON 503 instead of static 404.
  if (decodedPathname === '/api/user/basemap-templates' && req.method === 'GET') {
    if (!useDbStories) return sendBasemapTemplatesApiDisabled(res);
    return touchDb.handleUserBasemapTemplatesList(req, res);
  }
  if (decodedPathname === '/api/user/basemap-templates' && req.method === 'POST') {
    if (!useDbStories) return sendBasemapTemplatesApiDisabled(res);
    return touchDb.handleUserBasemapTemplatesCreate(req, res);
  }
  const userBasemapTplMatch = decodedPathname.match(/^\/api\/user\/basemap-templates\/([^/]+)$/);
  if (userBasemapTplMatch && (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')) {
    if (!useDbStories) return sendBasemapTemplatesApiDisabled(res);
    return touchDb.handleUserBasemapTemplatesOne(req, res, userBasemapTplMatch[1]);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/register' && req.method === 'POST') {
    return touchDb.handleAuthRegister(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/login' && req.method === 'POST') {
    return touchDb.handleAuthLogin(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/logout' && req.method === 'POST') {
    return touchDb.handleAuthLogout(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/change-password' && req.method === 'POST') {
    return touchDb.handleAuthChangePassword(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/totp/setup/start' && req.method === 'POST') {
    return touchDb.handleAuthTotpSetupStart(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/totp/setup/confirm' && req.method === 'POST') {
    return touchDb.handleAuthTotpSetupConfirm(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/totp/login-required' && req.method === 'POST') {
    return touchDb.handleAuthTotpSetLoginRequired(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/totp/recovery-codes/regenerate' && req.method === 'POST') {
    return touchDb.handleAuthTotpRecoveryRegenerate(req, res);
  }
  if (useDbStories && parsedUrl.pathname === '/api/auth/reset-with-totp' && req.method === 'POST') {
    return touchDb.handleAuthResetWithTotp(req, res);
  }
  const adminResetTotpMatch = parsedUrl.pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-totp$/);
  if (useDbStories && adminResetTotpMatch && req.method === 'POST') {
    return touchDb.handleAdminUserResetTotp(req, res, adminResetTotpMatch[1]);
  }

  // Story/show v2 (Postgres): broadcast_stories + broadcast_scenes + quick slots — see db/schema.sql
  if (useDbStories) {
    if (parsedUrl.pathname === '/api/broadcasts/active' && req.method === 'GET') {
      return touchDb.handleActiveBroadcastGet(req, res);
    }
    if (parsedUrl.pathname === '/api/broadcasts/active' && req.method === 'POST') {
      return touchDb.handleActiveBroadcastPost(req, res);
    }
    const broadcastQuickSlotsMatch = parsedUrl.pathname.match(/^\/api\/broadcasts\/([^/]+)\/quick-slots$/);
    if (broadcastQuickSlotsMatch && broadcastQuickSlotsMatch[1] !== 'active') {
      const bid = broadcastQuickSlotsMatch[1];
      if (req.method === 'GET') {
        return touchDb.handleBroadcastQuickSlotsGet(req, res, bid);
      }
      if (req.method === 'POST') {
        return touchDb.handleBroadcastQuickSlotsPost(req, res, bid);
      }
    }
    const broadcastHomeMatch = parsedUrl.pathname.match(/^\/api\/broadcasts\/([^/]+)\/home$/);
    if (broadcastHomeMatch && req.method === 'POST') {
      return touchDb.handleBroadcastHomePost(req, res, broadcastHomeMatch[1]);
    }
    const broadcastSceneOneMatch = parsedUrl.pathname.match(/^\/api\/broadcasts\/([^/]+)\/scenes\/([^/]+)$/);
    if (broadcastSceneOneMatch) {
      const bid = broadcastSceneOneMatch[1];
      const sid = broadcastSceneOneMatch[2];
      if (req.method === 'GET') return touchDb.handleBroadcastSceneGet(req, res, bid, sid);
      if (req.method === 'PATCH' || req.method === 'PUT') return touchDb.handleBroadcastScenePatch(req, res, bid, sid);
      if (req.method === 'DELETE') return touchDb.handleBroadcastSceneDelete(req, res, bid, sid);
    }
    const broadcastScenesMatch = parsedUrl.pathname.match(/^\/api\/broadcasts\/([^/]+)\/scenes$/);
    if (broadcastScenesMatch) {
      const bid = broadcastScenesMatch[1];
      if (req.method === 'GET') return touchDb.handleBroadcastScenesList(req, res, bid);
      if (req.method === 'POST') return touchDb.handleBroadcastSceneCreate(req, res, bid);
    }
    const broadcastOneMatch = parsedUrl.pathname.match(/^\/api\/broadcasts\/([^/]+)$/);
    if (broadcastOneMatch && broadcastOneMatch[1] !== 'active') {
      const bid = broadcastOneMatch[1];
      if (req.method === 'GET') return touchDb.handleBroadcastGet(req, res, bid);
      if (req.method === 'PATCH' || req.method === 'PUT') return touchDb.handleBroadcastPatch(req, res, bid);
      if (req.method === 'DELETE') return touchDb.handleBroadcastDelete(req, res, bid);
    }
    if (parsedUrl.pathname === '/api/broadcasts' && req.method === 'GET') {
      return touchDb.handleBroadcastList(req, res);
    }
    if (parsedUrl.pathname === '/api/broadcasts' && req.method === 'POST') {
      return touchDb.handleBroadcastCreate(req, res);
    }
  }

  if (parsedUrl.pathname === '/api/mapbox-token') {
    return handleMapboxToken(req, res);
  }

  if (parsedUrl.pathname === '/api/mapbox-story-card-static') {
    return handleMapboxStoryCardStatic(req, res);
  }

  if (parsedUrl.pathname === '/api/gdelt') {
    return handleGdeltProxy(req, res);
  }

  if (parsedUrl.pathname === '/api/rss') {
    return handleRssProxy(req, res);
  }

  if (parsedUrl.pathname === '/api/flights') {
    return handleFlightsProxy(req, res);
  }

  if (parsedUrl.pathname === '/api/flights/all') {
    return handleFlightsAll(req, res);
  }

  if (parsedUrl.pathname === '/api/media') {
    return handleMediaList(req, res);
  }

  if (parsedUrl.pathname === '/api/pois') {
    return handlePoisList(req, res);
  }

  if (parsedUrl.pathname === '/api/poi-icons') {
    return handlePoiIconsList(req, res);
  }
  if (parsedUrl.pathname === '/api/cities/search') {
    return handleCitySearch(req, res);
  }

  const poiFileMatch = parsedUrl.pathname.match(/^\/api\/pois\/([^/]+)$/);
  if (poiFileMatch) {
    return handlePoisFile(req, res, poiFileMatch[1]);
  }

  // Story-bundle API: decoded + trimmed path so routes match (encoded ids; avoid trailing-slash static 404).
  const bundleApiPath = String(decodedPathname || '/').replace(/\/+$/, '') || '/';

  if (useDbStories && touchDb.routeStoryBundleDbIfApplicable(req, res, bundleApiPath)) {
    return;
  }

  if (bundleApiPath === '/api/story-bundles' && req.method === 'GET') {
    return handleStoryBundlesListFile(req, res);
  }
  if (bundleApiPath === '/api/story-bundles/save' && req.method === 'POST') {
    return handleStoryBundleSaveFile(req, res);
  }
  const storyBundleScenesMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/scenes$/);
  if (storyBundleScenesMatch && req.method === 'GET') {
    return handleStoryBundleScenesListFile(req, res, storyBundleScenesMatch[1]);
  }
  if (storyBundleScenesMatch && req.method === 'POST') {
    return handleStoryBundleSceneCreateFile(req, res, storyBundleScenesMatch[1]);
  }
  const storyBundleSceneOneMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/scenes\/([^/]+)$/);
  if (storyBundleSceneOneMatch) {
    const sid = storyBundleSceneOneMatch[1];
    const scid = storyBundleSceneOneMatch[2];
    if (req.method === 'GET') return handleStoryBundleSceneGetFile(req, res, sid, scid);
    if (req.method === 'PATCH' || req.method === 'PUT') return handleStoryBundleScenePatchFile(req, res, sid, scid);
    if (req.method === 'DELETE') return handleStoryBundleSceneDeleteFile(req, res, sid, scid);
  }
  const storyBundleDuplicateMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/duplicate$/);
  if (storyBundleDuplicateMatch && req.method === 'POST') {
    return handleStoryBundleDuplicateFile(req, res, storyBundleDuplicateMatch[1]);
  }
  const storyBundleMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)$/);
  if (storyBundleMatch && req.method === 'GET') {
    return handleStoryBundleReadFile(req, res, storyBundleMatch[1]);
  }
  if (storyBundleMatch && req.method === 'DELETE') {
    return handleStoryBundleDeleteFile(req, res, storyBundleMatch[1]);
  }
  if (storyBundleMatch && (req.method === 'PATCH' || req.method === 'PUT')) {
    return handleStoryBundlePatchFile(req, res, storyBundleMatch[1]);
  }

  if (parsedUrl.pathname === '/api/stories' && req.method === 'GET') {
    return useDbStories ? touchDb.handleStoriesList(req, res) : handleStoriesList(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/promote' && req.method === 'POST') {
    return useDbStories ? touchDb.handleStoryPromote(req, res) : handleStoryPromoteFile(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/save') {
    return useDbStories ? touchDb.handleStorySave(req, res) : handleStorySave(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/slots' && req.method === 'GET') {
    return useDbStories ? touchDb.handleSlotsGet(req, res) : handleSlotsGet(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/slots' && req.method === 'POST') {
    return useDbStories ? touchDb.handleSlotsPost(req, res) : handleSlotsPost(req, res);
  }
  const slotAssignMatch = parsedUrl.pathname.match(/^\/api\/stories\/slots\/(\d+)$/);
  if (slotAssignMatch && req.method === 'POST') {
    return useDbStories ? touchDb.handleSlotAssign(req, res, slotAssignMatch[1]) : handleSlotAssign(req, res, slotAssignMatch[1]);
  }
  if (parsedUrl.pathname === '/api/stories/home' && req.method === 'GET') {
    return useDbStories ? touchDb.handleHomeGet(req, res) : handleHomeGet(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/home' && req.method === 'POST') {
    return useDbStories ? touchDb.handleHomePost(req, res) : handleHomePost(req, res);
  }
  if (parsedUrl.pathname === '/api/stories/all' && req.method === 'DELETE') {
    return useDbStories ? touchDb.handleStoriesDeleteAll(req, res) : handleStoriesDeleteAll(req, res);
  }
  const storyFileMatch = parsedUrl.pathname.match(/^\/api\/stories\/([^/]+)$/);
  if (storyFileMatch) {
    if (req.method === 'DELETE') {
      return useDbStories ? touchDb.handleStoryDelete(req, res, storyFileMatch[1]) : handleStoryDelete(req, res, storyFileMatch[1]);
    }
    return useDbStories ? touchDb.handleStoryFile(req, res, storyFileMatch[1]) : handleStoryFile(req, res, storyFileMatch[1]);
  }

  // ── Tile proxy ──────────────────────────────────────────────────────────────
  const tileMatch = decodedPathname.match(/^\/tiles\/(dark|light|sat|ref)\/(\d+)\/(\d+)\/(\d+)(\.png)?$/);
  if (tileMatch) {
    const [, layer, z, x, y] = tileMatch;
    handleTileProxy(req, res, layer, parseInt(z, 10), parseInt(x, 10), parseInt(y, 10));
    return;
  }
  if (parsedUrl.pathname === '/api/tiles/precache') {
    return handleTilePrecache(req, res);
  }
  if (parsedUrl.pathname === '/api/tiles/status') {
    return handleTileStatus(req, res);
  }

  // Unmatched /api/* — return JSON so clients never parse plain "Not Found" from static 404.
  if ((decodedPathname || '').startsWith('/api/')) {
    addSecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: 'Not found',
        path: decodedPathname,
        method: req.method || 'GET'
      })
    );
    return;
  }

  // Use decoded pathname so %20 → space and SVG/icon fetches match real filenames (see assets/icon_svgs).
  const staticBase = process.cwd();
  let rel = (decodedPathname || '/').replace(/^\/+/, '');
  if (!rel) rel = path.posix.join('pages', 'basemap.html');
  const segments = rel.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..')) {
    addSecurityHeaders(res);
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  const fsPath = path.join(staticBase, ...segments);
  if (!fsPath.startsWith(staticBase + path.sep) && fsPath !== path.join(staticBase, 'pages', 'basemap.html')) {
    addSecurityHeaders(res);
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  function sendStaticFile(filePath, dataBuf) {
    const ext = path.extname(filePath);
    const mimeType = mimeTypes[ext] || 'text/plain';
    addSecurityHeaders(res);
    res.setHeader('Content-Type', mimeType);
    const baseName = path.basename(filePath);
    if (
      baseName === 'login.html' ||
      baseName === 'settings.html' ||
      baseName === 'home.html'
    ) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      let html = dataBuf.toString('utf8');
      if (baseName === 'login.html' || baseName === 'settings.html') {
        const signupOff = !!(touchDb && typeof touchDb.isTouchSignupDisabled === 'function' && touchDb.isTouchSignupDisabled());
        const boot = signupOff
          ? '<script>window.__TOUCH_SIGNUP_DISABLED_BOOT=true;</script>'
          : '';
        html = html.replace('<!-- touch-boot-signup-placeholder -->', boot);
      }
      return res.end(Buffer.from(html, 'utf8'));
    }
    res.end(dataBuf);
  }

  fs.readFile(fsPath, (err, data) => {
    if (err) {
      fs.stat(fsPath, (stErr, st) => {
        if (!stErr && st.isDirectory()) {
          const indexPath = path.join(fsPath, 'index.html');
          return fs.readFile(indexPath, (err2, data2) => {
            if (err2) {
              addSecurityHeaders(res);
              res.statusCode = 404;
              res.end('Not Found');
              return;
            }
            sendStaticFile(indexPath, data2);
          });
        }
        addSecurityHeaders(res);
        res.statusCode = 404;
        res.end('Not Found');
      });
      return;
    }
    sendStaticFile(fsPath, data);
  });
});

async function startServer() {
  if (touchDb && touchDb.isEnabled()) {
    try {
      await touchDb.init();
    } catch (e) {
      console.error('[db] Database init failed:', e.message);
      process.exit(1);
    }
  } else {
    migratePresetMetaFromStoriesIfNeeded();
    migrateStoryBundlesLayoutIfNeeded();
  }

  server.listen(port, () => {
  console.log('Server running at http://localhost:' + port + '/  (→ /pages/home.html)');
  console.log(
    'App pages:      /pages/home.html  /pages/login.html  /pages/basemap.html  /pages/settings.html  (+ /home → same)'
  );
  if (touchDb && touchDb.isEnabled()) {
    let dbLabel = 'PostgreSQL (DATABASE_URL)';
    try {
      const dbDriver = require('./lib/db-driver');
      if (dbDriver.isOracle()) dbLabel = 'Oracle 23ai (ORACLE_USER / ORACLE_CONNECT_STRING)';
    } catch (_) {}
    console.log('Presets + auth:  ' + dbLabel + '. Sign in: /login/  ·  Settings: /settings/');
    console.log('Story bundles:   assets/stories/*.json (file API only; DB mode uses broadcasts + scenes)');
  } else {
    console.log('Stories/Scenes:  assets/stories + assets/scenes (+ assets/common/_home,_slots)');
    console.log('Story bundles:   assets/stories/*.json  ·  API /api/story-bundles');
  }
  console.log('RSS proxy ready at http://localhost:' + port + '/api/rss?url=<feed>');
  console.log('Flights proxy at  http://localhost:' + port + '/api/flights?lamin=X&lamax=X&lomin=X&lomax=X');
  console.log('Flights cache at  http://localhost:' + port + '/api/flights/all  (global, pre-cached)');
  console.log('Flight cache:     ' + (ENABLE_FLIGHT_CACHE ? 'ENABLED (polling every 60s)' : 'DISABLED (set ENABLE_FLIGHT_CACHE=true to enable)'));

  // ── Auto tile pre-warm ─────────────────────────────────────────────────────
  // On startup, count cached tiles. If below the minimum threshold, kick off a
  // background download so the map is fully loaded before the next broadcast.
  // This happens silently — the server is immediately usable while tiles download.
  setTimeout(() => {
    let diskCount = 0;
    try {
      ['dark'].forEach(l => {
        const lp = path.join(TILES_ROOT, l);
        try {
          fs.readdirSync(lp).forEach(z => {
            try {
              fs.readdirSync(path.join(lp, z)).forEach(x => {
                try { diskCount += fs.readdirSync(path.join(lp, z, x)).length; } catch (_) {}
              });
            } catch (_) {}
          });
        } catch (_) {}
      });
    } catch (_) {}

    // PRECACHE_PLAN covers ~20 000 tiles. Require at least 1 000 to consider
    // "ready" (z0-z5 world alone is 1 365). Below that, start the download.
    const MIN_TILES = 1000;
    if (diskCount < MIN_TILES) {
      console.log('[tile-cache] Only ' + diskCount + ' tiles cached — starting auto pre-warm in background…');
      console.log('[tile-cache] Map will load faster once pre-warm completes. Check progress: GET /api/tiles/status');
      runPrecache();
    } else {
      console.log('[tile-cache] ' + diskCount + ' tiles ready on disk — map will load instantly.');
      if (diskCount < 15000) console.log('[tile-cache] Full pre-warm is ~20k tiles. Use Debug Panel → Force Re-cache Tiles and let it finish to get full coverage.');
    }
  }, 2000); // small delay so server is fully up before starting network requests
  });
}

startServer().catch(err => {
  console.error(err);
  process.exit(1);
});
