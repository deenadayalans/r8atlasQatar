#!/usr/bin/env node
/**
 * Generate random scene presets (JSON) under assets/presets/ for manual testing.
 *
 * Usage:
 *   node scripts/generate-random-presets.js
 *   node scripts/generate-random-presets.js --count=6
 *   node scripts/generate-random-presets.js --count=4 --update-slots
 *   node scripts/generate-random-presets.js --clean --count=8
 *   node scripts/generate-random-presets.js --basemap=satellite --zoom=mix --count=6
 *   node scripts/generate-random-presets.js --delete-only --prefix=testrand
 *
 * Options:
 *   --count=N          Presets to create (default 4, max 24; use 0 with --delete-only only)
 *   --basemap=TYPE     basemap | satellite (default basemap). All generated presets use this.
 *   --zoom=MODE        mix | world | region | pair | single | city | building | label_band (see docs)
 *   --update-slots     (default ON) Assign P1..Pmin(n,12) to new presets in _slots.json
 *   --no-update-slots  Do not modify _slots.json
 *   --clean            Delete existing assets/presets|presetsfromstories/{prefix}_*.json
 *   --delete-only      Delete matching preset files only; no new files (optional --reset-slots)
 *   --reset-slots      With --delete-only: also reset _slots.json to 4 empty slots
 *   --prefix=ID        Story id prefix (default testrand); filenames = {prefix}_{suffix}.json
 *
 * Restart or refresh the app; the server reads the stories directory on each list request.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PRESETS_DIR = path.join(ROOT, 'assets', 'presets');
const PRESETS_FROM_STORIES_DIR = path.join(ROOT, 'assets', 'presetsfromstories');
const SLOTS_FILE = path.join(PRESETS_DIR, '_slots.json');

const COUNTRIES = [
  { iso: 'IN', name: 'India' },
  { iso: 'US', name: 'United States' },
  { iso: 'CN', name: 'China' },
  { iso: 'BR', name: 'Brazil' },
  { iso: 'AU', name: 'Australia' },
  { iso: 'FR', name: 'France' },
  { iso: 'DE', name: 'Germany' },
  { iso: 'GB', name: 'United Kingdom' },
  { iso: 'JP', name: 'Japan' },
  { iso: 'IR', name: 'Iran' },
  { iso: 'SA', name: 'Saudi Arabia' },
  { iso: 'AE', name: 'United Arab Emirates' },
  { iso: 'EG', name: 'Egypt' },
  { iso: 'ZA', name: 'South Africa' },
  { iso: 'MX', name: 'Mexico' },
  { iso: 'CA', name: 'Canada' },
  { iso: 'TR', name: 'Turkey' },
  { iso: 'PK', name: 'Pakistan' },
  { iso: 'BD', name: 'Bangladesh' },
  { iso: 'NG', name: 'Nigeria' },
  { iso: 'AR', name: 'Argentina' },
  { iso: 'PL', name: 'Poland' },
  { iso: 'UA', name: 'Ukraine' },
  { iso: 'IQ', name: 'Iraq' },
  { iso: 'YE', name: 'Yemen' },
  { iso: 'TH', name: 'Thailand' },
  { iso: 'VN', name: 'Vietnam' },
  { iso: 'ES', name: 'Spain' },
  { iso: 'IT', name: 'Italy' },
  { iso: 'KR', name: 'South Korea' },
  { iso: 'SG', name: 'Singapore' },
  { iso: 'KE', name: 'Kenya' },
];

/** `iso` is the host country for city-zoom presets (marker/fill placement). */
const CITIES = [
  { name: 'Dubai', lat: 25.2048, lng: 55.2708, iso: 'AE', isCapital: false },
  { name: 'Riyadh', lat: 24.7136, lng: 46.6753, iso: 'SA', isCapital: true },
  { name: 'London', lat: 51.5074, lng: -0.1278, iso: 'GB', isCapital: true },
  { name: 'Paris', lat: 48.8566, lng: 2.3522, iso: 'FR', isCapital: true },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503, iso: 'JP', isCapital: true },
  { name: 'Mumbai', lat: 19.076, lng: 72.8777, iso: 'IN', isCapital: false },
  { name: 'Singapore', lat: 1.3521, lng: 103.8198, iso: 'SG', isCapital: true },
  { name: 'Sydney', lat: -33.8688, lng: 151.2093, iso: 'AU', isCapital: false },
  { name: 'Cairo', lat: 30.0444, lng: 31.2357, iso: 'EG', isCapital: true },
  { name: 'Nairobi', lat: -1.2921, lng: 36.8219, iso: 'KE', isCapital: true },
];

/** Approximate geographic centers (ISO 3166-1 alpha-2) — for placing markers on country fills. */
const ISO2_CENTERS = {
  IN: { lat: 22.5937, lng: 78.9629 },
  US: { lat: 39.8283, lng: -98.5795 },
  CN: { lat: 35.8617, lng: 104.1954 },
  BR: { lat: -14.235, lng: -51.9253 },
  AU: { lat: -25.2744, lng: 133.7751 },
  FR: { lat: 46.2276, lng: 2.2137 },
  DE: { lat: 51.1657, lng: 10.4515 },
  GB: { lat: 55.3781, lng: -3.436 },
  JP: { lat: 36.2048, lng: 138.2529 },
  IR: { lat: 32.4279, lng: 53.688 },
  SA: { lat: 23.8859, lng: 45.0792 },
  AE: { lat: 23.4241, lng: 53.8478 },
  EG: { lat: 26.8206, lng: 30.8025 },
  ZA: { lat: -30.5595, lng: 22.9375 },
  MX: { lat: 23.6345, lng: -102.5528 },
  CA: { lat: 56.1304, lng: -106.3468 },
  TR: { lat: 38.9637, lng: 35.2433 },
  PK: { lat: 30.3753, lng: 69.3451 },
  BD: { lat: 23.685, lng: 90.3563 },
  NG: { lat: 9.082, lng: 8.6753 },
  AR: { lat: -38.4161, lng: -63.6167 },
  PL: { lat: 51.9194, lng: 19.1451 },
  UA: { lat: 48.3794, lng: 31.1656 },
  IQ: { lat: 33.2232, lng: 43.6793 },
  YE: { lat: 15.5527, lng: 48.5164 },
  TH: { lat: 15.87, lng: 100.9925 },
  VN: { lat: 14.0583, lng: 108.2772 },
  ES: { lat: 40.4637, lng: -3.7492 },
  IT: { lat: 41.8719, lng: 12.5674 },
  KR: { lat: 35.9078, lng: 127.7669 },
  SG: { lat: 1.3521, lng: 103.8198 },
  KE: { lat: -0.0236, lng: 37.9062 },
};

/** Must stay in sync with src/js/config.js `minZoomForLabels` (labels hidden when map zoom is below this). */
const MIN_ZOOM_FOR_LABELS = 4;

/**
 * Capitals + major cities per ISO2 — used to add city fills only inside filled countries
 * (avoids turning on global basemap city/capital layers).
 */
const PLACES_BY_ISO = {
  IN: [
    { name: 'New Delhi', lat: 28.6139, lng: 77.209, isCapital: true },
    { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  ],
  US: [
    { name: 'Washington', lat: 38.9072, lng: -77.0369, isCapital: true },
    { name: 'New York', lat: 40.7128, lng: -74.006 },
  ],
  CN: [
    { name: 'Beijing', lat: 39.9042, lng: 116.4074, isCapital: true },
    { name: 'Shanghai', lat: 31.2304, lng: 121.4737 },
  ],
  BR: [
    { name: 'Brasília', lat: -15.7942, lng: -47.8822, isCapital: true },
    { name: 'São Paulo', lat: -23.5505, lng: -46.6333 },
  ],
  AU: [
    { name: 'Canberra', lat: -35.2809, lng: 149.13, isCapital: true },
    { name: 'Sydney', lat: -33.8688, lng: 151.2093 },
  ],
  FR: [
    { name: 'Paris', lat: 48.8566, lng: 2.3522, isCapital: true },
    { name: 'Lyon', lat: 45.764, lng: 4.8357 },
  ],
  DE: [
    { name: 'Berlin', lat: 52.52, lng: 13.405, isCapital: true },
    { name: 'Munich', lat: 48.1351, lng: 11.582 },
  ],
  GB: [
    { name: 'London', lat: 51.5074, lng: -0.1278, isCapital: true },
    { name: 'Manchester', lat: 53.4808, lng: -2.2426 },
  ],
  JP: [
    { name: 'Tokyo', lat: 35.6762, lng: 139.6503, isCapital: true },
    { name: 'Osaka', lat: 34.6937, lng: 135.5023 },
  ],
  IR: [
    { name: 'Tehran', lat: 35.6892, lng: 51.389, isCapital: true },
    { name: 'Isfahan', lat: 32.6546, lng: 51.668 },
  ],
  SA: [
    { name: 'Riyadh', lat: 24.7136, lng: 46.6753, isCapital: true },
    { name: 'Jeddah', lat: 21.4858, lng: 39.1925 },
  ],
  AE: [
    { name: 'Abu Dhabi', lat: 24.4539, lng: 54.3773, isCapital: true },
    { name: 'Dubai', lat: 25.2048, lng: 55.2708 },
  ],
  EG: [
    { name: 'Cairo', lat: 30.0444, lng: 31.2357, isCapital: true },
    { name: 'Alexandria', lat: 31.2001, lng: 29.9187 },
  ],
  ZA: [
    { name: 'Pretoria', lat: -25.7479, lng: 28.2293, isCapital: true },
    { name: 'Johannesburg', lat: -26.2041, lng: 28.0473 },
  ],
  MX: [
    { name: 'Mexico City', lat: 19.4326, lng: -99.1332, isCapital: true },
    { name: 'Guadalajara', lat: 20.6597, lng: -103.3496 },
  ],
  CA: [
    { name: 'Ottawa', lat: 45.4215, lng: -75.6972, isCapital: true },
    { name: 'Toronto', lat: 43.6532, lng: -79.3832 },
  ],
  TR: [
    { name: 'Ankara', lat: 39.9334, lng: 32.8597, isCapital: true },
    { name: 'Istanbul', lat: 41.0082, lng: 28.9784 },
  ],
  PK: [
    { name: 'Islamabad', lat: 33.6844, lng: 73.0479, isCapital: true },
    { name: 'Karachi', lat: 24.8607, lng: 67.0011 },
  ],
  BD: [
    { name: 'Dhaka', lat: 23.8103, lng: 90.4125, isCapital: true },
    { name: 'Chittagong', lat: 22.3569, lng: 91.7832 },
  ],
  NG: [
    { name: 'Abuja', lat: 9.0765, lng: 7.3986, isCapital: true },
    { name: 'Lagos', lat: 6.5244, lng: 3.3792 },
  ],
  AR: [
    { name: 'Buenos Aires', lat: -34.6037, lng: -58.3816, isCapital: true },
    { name: 'Córdoba', lat: -31.4201, lng: -64.1888 },
  ],
  PL: [
    { name: 'Warsaw', lat: 52.2297, lng: 21.0122, isCapital: true },
    { name: 'Kraków', lat: 50.0647, lng: 19.945 },
  ],
  UA: [
    { name: 'Kyiv', lat: 50.4501, lng: 30.5234, isCapital: true },
    { name: 'Lviv', lat: 49.8397, lng: 24.0297 },
  ],
  IQ: [
    { name: 'Baghdad', lat: 33.3152, lng: 44.3661, isCapital: true },
    { name: 'Basra', lat: 30.5085, lng: 47.7835 },
  ],
  YE: [
    { name: "Sana'a", lat: 15.3694, lng: 44.191, isCapital: true },
    { name: 'Aden', lat: 12.7855, lng: 45.0187 },
  ],
  TH: [
    { name: 'Bangkok', lat: 13.7563, lng: 100.5018, isCapital: true },
    { name: 'Chiang Mai', lat: 18.7883, lng: 98.9853 },
  ],
  VN: [
    { name: 'Hanoi', lat: 21.0285, lng: 105.8542, isCapital: true },
    { name: 'Ho Chi Minh City', lat: 10.8231, lng: 106.6297 },
  ],
  ES: [
    { name: 'Madrid', lat: 40.4168, lng: -3.7038, isCapital: true },
    { name: 'Barcelona', lat: 41.3851, lng: 2.1734 },
  ],
  IT: [
    { name: 'Rome', lat: 41.9028, lng: 12.4964, isCapital: true },
    { name: 'Milan', lat: 45.4642, lng: 9.19 },
  ],
  KR: [
    { name: 'Seoul', lat: 37.5665, lng: 126.978, isCapital: true },
    { name: 'Busan', lat: 35.1796, lng: 129.0756 },
  ],
  SG: [{ name: 'Singapore', lat: 1.3521, lng: 103.8198, isCapital: true }],
  KE: [
    { name: 'Nairobi', lat: -1.2921, lng: 36.8219, isCapital: true },
    { name: 'Mombasa', lat: -4.0435, lng: 39.6682 },
  ],
};

const MAX_CITY_FILLS_PER_PRESET = 10;

/** Match story-manager `resetLabelStyleDefaultsToBuiltIn` (icon / marker row). */
const DEFAULT_MARKER_STYLE = {
  labelFillColor: '#ffffff',
  labelTextColor: '#000000',
  labelSquarer: true,
  labelBg: true,
  labelFontSize: 12,
  labelPosition: 'below',
  iconScale: 1,
  labelPillPadding: '4 8',
};

/** Match story-manager `resetLabelStyleDefaultsToBuiltIn` (text labels). */
const DEFAULT_LABEL_STYLE = {
  labelFillColor: '#ffffff',
  labelTextColor: '#000000',
  labelSquarer: true,
  labelBg: true,
  labelFontSize: 22,
  labelPosition: 'below',
  labelPillPadding: '2 10',
};

const GOLDEN_ANGLE = 2.39996322972865332;

/** Icon marker types (matches story-manager BUILT_IN keys). */
const ICON_TYPES = [
  'hospital', 'school', 'refugee', 'camp', 'airport', 'port', 'crossing', 'checkpoint',
  'building', 'base', 'military', 'bunker', 'radar', 'target', 'explosion', 'fire',
  'location', 'arrow',
];

const BUILTIN = {
  hospital: { bg: '#2E7D32', label: 'Hospital' },
  school: { bg: '#1976D2', label: 'School' },
  refugee: { bg: '#795548', label: 'Refugee Camp' },
  camp: { bg: '#795548', label: 'Camp' },
  airport: { bg: '#1565C0', label: 'Airport' },
  port: { bg: '#01579B', label: 'Port' },
  crossing: { bg: '#6A1B9A', label: 'Crossing' },
  checkpoint: { bg: '#6A1B9A', label: 'Checkpoint' },
  building: { bg: '#37474F', label: 'Building' },
  base: { bg: '#B71C1C', label: 'Military Base' },
  military: { bg: '#B71C1C', label: 'Military' },
  bunker: { bg: '#4E342E', label: 'Bunker' },
  radar: { bg: '#00838F', label: 'Radar' },
  target: { bg: '#E65100', label: 'Target' },
  explosion: { bg: '#FF6F00', label: 'Strike/Explosion' },
  fire: { bg: '#D84315', label: 'Fire/Incident' },
  location: { bg: '#546E7A', label: 'Pin' },
  arrow: { bg: '#111111', label: 'Arrow' },
};

/** Cycle for --zoom=mix: geography + camera scale vary together. */
const SCENE_MIX_MODES = ['world', 'region', 'pair', 'single', 'city', 'building'];

/** ISO2 pools (must exist in COUNTRIES) for regional presets. */
const REGION_GROUPS = {
  middle_east: ['IR', 'IQ', 'SA', 'AE', 'YE', 'EG', 'TR'],
  europe: ['FR', 'DE', 'GB', 'IT', 'ES', 'PL', 'UA'],
  south_asia: ['IN', 'PK', 'BD'],
  east_asia: ['CN', 'JP', 'KR'],
  southeast_asia: ['TH', 'VN', 'SG'],
  americas: ['US', 'MX', 'CA', 'BR', 'AR'],
  africa: ['ZA', 'NG', 'EG', 'KE'],
  oceania: ['AU'],
};

const DEFAULT_SLOTS_COUNT = 4;

/** Match hand-authored presets in assets/stories/ (e.g. ind_*, pak_*, home_*, uaelabel_*). */
const LIKE_LIBRARY = {
  order: 90,
  newsStyleAmount: 82,
  description: '',
};

/** Fill colours commonly used in repo stories (not only random hex). */
const HAND_FILL_COLORS = ['#e53935', '#34e589', '#100f0f', '#5c6bc0', '#fbc02d', '#7e57c2', '#00838f', '#26a69a'];

function parseArgs() {
  const out = {
    count: 4,
    updateSlots: true,
    clean: false,
    deleteOnly: false,
    resetSlots: false,
    resetSlotsOnly: false,
    prefix: 'testrand',
    basemap: 'basemap',
    zoom: 'mix',
    help: false,
  };
  for (const a of process.argv.slice(2)) {
    if (a === '--no-update-slots') out.updateSlots = false;
    else if (a === '--update-slots') out.updateSlots = true;
    else if (a === '--clean') out.clean = true;
    else if (a === '--delete-only') out.deleteOnly = true;
    else if (a === '--reset-slots') out.resetSlots = true;
    else if (a.startsWith('--count=')) {
      const n = parseInt(a.split('=')[1], 10);
      if (Number.isFinite(n)) out.count = Math.max(0, Math.min(24, n));
    } else if (a.startsWith('--prefix=')) {
      out.prefix = String(a.split('=')[1] || 'testrand').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'testrand';
    } else if (a.startsWith('--basemap=')) {
      out.basemap = String(a.split('=')[1] || '').toLowerCase().trim();
    } else if (a.startsWith('--zoom=')) {
      out.zoom = String(a.split('=')[1] || 'mix').toLowerCase().trim();
    } else if (a === '--help' || a === '-h') out.help = true;
  }
  if (out.help) return out;
  if (out.basemap !== 'basemap' && out.basemap !== 'satellite') {
    console.error('Invalid --basemap (use basemap or satellite). Got:', out.basemap);
    process.exit(1);
  }
  const allowedZoom = new Set([
    'mix',
    'world',
    'region',
    'pair',
    'single',
    'city',
    'building',
    'label_band',
    'far',
    'labels',
    'country',
  ]);
  if (!allowedZoom.has(out.zoom)) {
    console.error('Invalid --zoom. Got:', out.zoom);
    process.exit(1);
  }
  if (out.deleteOnly) {
    console.warn('Note: --delete-only does not create presets (--count is ignored).');
    out.updateSlots = false;
  }
  if (out.count === 0 && !out.deleteOnly && !out.resetSlots) {
    console.error('Use --count=N with N >= 1, or --delete-only, or --reset-slots (with no generation).');
    process.exit(1);
  }
  if (out.count === 0 && out.resetSlots && !out.deleteOnly) out.resetSlotsOnly = true;
  return out;
}

function printHelp() {
  console.log(`
Generate random scene presets into assets/presets/ (valid TOUCH story JSON).
Full guide: docs/generate-random-presets.md

  npm run gen-presets
  npm run gen-presets -- --basemap=satellite --count=6
  npm run gen-presets -- --clean --no-update-slots
  node scripts/generate-random-presets.js --zoom=city --count=3
  node scripts/generate-random-presets.js --delete-only --prefix=testrand
  node scripts/generate-random-presets.js --reset-slots --count=0

Options:
  --count=N          Presets to create (default 4, max 24). Use 0 with --reset-slots only.
  --basemap=TYPE     basemap | satellite — every preset uses the same basemap (default basemap).
  --zoom=MODE        mix (default) | world | region | pair | single | city | building | label_band
                     Legacy: far→world, country→region, labels→label_band.
  --clean            Delete assets/presets|presetsfromstories/{prefix}_*.json.
  --delete-only      Delete matching preset JSON files only; does not create new ones.
  --reset-slots      With --delete-only: also reset _slots.json to ${DEFAULT_SLOTS_COUNT} empty slots.
                     With --count=0 and no --delete-only: only reset _slots.json, then exit.
  --no-update-slots  Skip rewriting _slots.json (default is to update P1.. after each run).
  --prefix=ID        Filename / story id prefix (default testrand).
  -h, --help         This message.

After running: refresh the browser so Presets / P-buttons reload the story list.
`);
}

function roundZoom(z) {
  return Math.round(Math.min(19, Math.max(2, z)) * 10) / 10;
}

function countriesFromIsos(isoList) {
  return isoList.map((iso) => COUNTRIES.find((c) => c.iso === iso)).filter(Boolean);
}

/** @param minCount 1 = any region, 2 = regions with at least two countries in COUNTRIES */
function pickRegionPool(minCount) {
  const keysOk = Object.keys(REGION_GROUPS).filter(
    (k) => countriesFromIsos(REGION_GROUPS[k]).length >= minCount,
  );
  const keys = keysOk.length ? keysOk : Object.keys(REGION_GROUPS);
  return countriesFromIsos(REGION_GROUPS[pick(keys)]);
}

function resolveSceneMode(zoomArg, presetIndex) {
  const LEGACY = { far: 'world', labels: 'label_band', country: 'region' };
  const z = LEGACY[zoomArg] || zoomArg;
  if (z === 'mix') return SCENE_MIX_MODES[presetIndex % SCENE_MIX_MODES.length];
  return z;
}

/** Basemap vector country / capital / city layers off — use fill-layer names + city fills instead. */
function defaultLabelsBlock() {
  return {
    showCountry: false,
    showCapitals: false,
    showCities: false,
    regions: null,
    countryPicks: [],
    cityPicks: [],
  };
}

function rnd() {
  return Math.random();
}

function pick(arr) {
  return arr[Math.floor(rnd() * arr.length)];
}

function pickN(arr, n) {
  const copy = arr.slice();
  const out = [];
  while (out.length < n && copy.length) {
    const i = Math.floor(rnd() * copy.length);
    out.push(copy.splice(i, 1)[0]);
  }
  return out;
}

function hexColor() {
  const n = Math.floor(rnd() * 0xffffff);
  return '#' + n.toString(16).padStart(6, '0');
}

function pickHandLikeFillColor() {
  return rnd() > 0.4 ? pick(HAND_FILL_COLORS) : hexColor();
}

/** Short display names like repo stories: IND, IN+PK, Dubai, Bldg Dubai. */
function deriveStoryName(fills, cityFills, sceneMode, anchorBuildingCity) {
  if (sceneMode === 'building' && anchorBuildingCity) {
    return `Bldg ${anchorBuildingCity.name}`.slice(0, 36);
  }
  if (sceneMode === 'city' && cityFills.length) {
    return String(cityFills[0].name).slice(0, 36);
  }
  if (!fills.length) return 'Scene';
  if (fills.length === 1) return fills[0].iso;
  if (fills.length === 2) return `${fills[0].iso}+${fills[1].iso}`;
  const s = fills.map((f) => f.iso).join('·');
  return s.length > 34 ? `${s.slice(0, 31)}…` : s;
}

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function jitter(lat, lng, deg) {
  return {
    lat: round5(lat + (rnd() - 0.5) * 2 * deg),
    lng: round5(lng + (rnd() - 0.5) * 2 * deg),
  };
}

/** Offset from country centroid so multiple markers spread inside large / multi-part areas (approximation). */
function pointOnCountry(iso, slot) {
  const c = ISO2_CENTERS[iso];
  if (!c) return { lat: 20, lng: 0 };
  const latRad = (c.lat * Math.PI) / 180;
  const cosLat = Math.max(0.22, Math.cos(latRad));
  const baseR = 0.16;
  const r = baseR + (slot % 14) * 0.2;
  const angle = slot * GOLDEN_ANGLE * Math.PI;
  const dlat = r * Math.cos(angle);
  const dlng = (r * Math.sin(angle)) / cosLat;
  return {
    lat: round5(c.lat + dlat),
    lng: round5(c.lng + dlng),
  };
}

function pointNearCityFill(cf, slot) {
  const cosLat = Math.max(0.22, Math.cos((cf.lat * Math.PI) / 180));
  const r = 0.05 + (slot % 6) * 0.045;
  const angle = slot * GOLDEN_ANGLE * Math.PI;
  return {
    lat: round5(cf.lat + r * Math.cos(angle)),
    lng: round5(cf.lng + (r * Math.sin(angle)) / cosLat),
  };
}

/** Padded bbox of country centroids + city-fill anchors; center = bbox midpoint; zoom fits extent (zFit). */
function fitViewToFills(fills, cityFills) {
  const pts = [];
  fills.forEach((f) => {
    const c = ISO2_CENTERS[f.iso];
    if (c) pts.push({ lat: c.lat, lng: c.lng });
  });
  (cityFills || []).forEach((cf) => {
    if (Number.isFinite(cf.lat) && Number.isFinite(cf.lng)) pts.push({ lat: cf.lat, lng: cf.lng });
  });
  if (!pts.length) {
    return { lat: 20, lng: 0, zoom: 3, animate: true };
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  pts.forEach((p) => {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  });
  const dLat = maxLat - minLat;
  const dLng = maxLng - minLng;
  const midLat = (minLat + maxLat) / 2;
  const midLng = (minLng + maxLng) / 2;
  const cosMid = Math.max(0.22, Math.cos((midLat * Math.PI) / 180));
  const padLat = Math.max(dLat * 0.12, 0.4);
  const padLng = Math.max(dLng * 0.12, Math.max(0.45, 0.4 / cosMid));
  const spanLat = dLat + 2 * padLat;
  const spanLng = dLng + 2 * padLng;
  const span = Math.max(spanLat, spanLng * cosMid);
  const zFit = spanToFitZoom(span);
  return {
    lat: round5(midLat),
    lng: round5(midLng),
    zoom: zFit,
    animate: true,
  };
}

/** Tighter zoom for a given geographic span (deg) so fills fill the frame, not empty margins. */
function spanToFitZoom(span) {
  const s = Math.max(span, 0.3);
  let zoom = 2.5;
  if (s > 52) zoom = 2.5;
  else if (s > 34) zoom = 3.1;
  else if (s > 22) zoom = 3.7;
  else if (s > 14) zoom = 4.4;
  else if (s > 9) zoom = 5.2;
  else if (s > 5.5) zoom = 6.1;
  else if (s > 3.2) zoom = 6.9;
  else if (s > 1.9) zoom = 7.7;
  else if (s > 1.05) zoom = 8.5;
  else if (s > 0.55) zoom = 9.4;
  else zoom = 10.2;
  return roundZoom(Math.min(11.5, Math.max(2.2, zoom)));
}

/**
 * Round-robin across country fills (and city-fill discs when present).
 * `slot = floor(i / numSources)` gives several distinct points per territory.
 */
function markerPlacement(i, fills, cityFills) {
  const sources = [];
  fills.forEach((f) => sources.push({ kind: 'country', iso: f.iso }));
  (cityFills || []).forEach((cf) => sources.push({ kind: 'city', cf }));
  if (!sources.length) return { lat: 20, lng: 0 };
  const src = sources[i % sources.length];
  const slot = Math.floor(i / sources.length);
  if (src.kind === 'country') return pointOnCountry(src.iso, slot);
  return pointNearCityFill(src.cf, slot);
}

function buildFill(c) {
  const solid = rnd() > 0.35;
  const opacity = Math.round((solid ? 0.78 + rnd() * 0.16 : 0.42 + rnd() * 0.42) * 100) / 100;
  return {
    iso: c.iso,
    name: c.name,
    color: pickHandLikeFillColor(),
    opacity,
    showLabel: rnd() > 0.05,
    showCountryBorders: rnd() > 0.92,
  };
}

/** City / capital disc on the map (`cityFills`); not the basemap city layer. */
function buildCityFill(place, i) {
  const j = jitter(place.lat, place.lng, 0.05);
  const cap = !!place.isCapital;
  return {
    id: `city_${String(place.name).replace(/\s+/g, '_')}_${Date.now()}_${i}`,
    name: place.name,
    lat: j.lat,
    lng: j.lng,
    color: pickHandLikeFillColor(),
    opacity: Math.round((0.72 + rnd() * 0.22) * 100) / 100,
    showLabel: true,
    showDot: cap || rnd() > 0.28,
    isCapital: cap,
    rank: cap ? 1 : 1 + Math.floor(rnd() * 8),
  };
}

function buildCityFillsForFilledCountries(fills) {
  const out = [];
  const seen = new Set();
  let idx = 0;
  const order = fills.slice().sort(() => rnd() - 0.5);
  for (const f of order) {
    if (out.length >= MAX_CITY_FILLS_PER_PRESET) break;
    const places = PLACES_BY_ISO[f.iso];
    if (!places || !places.length) continue;
    const capital = places.find((p) => p.isCapital);
    const nonCap = places.filter((p) => !p.isCapital);
    const addList = [];
    if (capital) addList.push(capital);
    if (nonCap.length && rnd() > 0.32 && addList.length + out.length < MAX_CITY_FILLS_PER_PRESET) {
      addList.push(pick(nonCap));
    }
    for (const p of addList) {
      if (out.length >= MAX_CITY_FILLS_PER_PRESET) break;
      const key = `${p.name}|${round5(p.lat)}|${round5(p.lng)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(buildCityFill(p, idx++));
    }
  }
  return out;
}

function buildIconMarker(type, lat, lng, i) {
  const preset = BUILTIN[type] || BUILTIN.location;
  const j = jitter(lat, lng, 0.04);
  const ms = DEFAULT_MARKER_STYLE;
  return {
    id: `dm_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
    name: preset.label,
    lat: j.lat,
    lng: j.lng,
    type,
    color: preset.bg,
    text: '',
    fontSize: ms.labelFontSize,
    labelBold: false,
    labelItalic: false,
    labelPillPadding: ms.labelPillPadding,
    labelBg: ms.labelBg,
    labelFillColor: ms.labelFillColor,
    labelTextColor: ms.labelTextColor,
    labelSquarer: true,
    description: '',
  };
}

function buildTextMarker(lat, lng, i) {
  const j = jitter(lat, lng, 0.04);
  const ls = DEFAULT_LABEL_STYLE;
  const txt = pick(['Test label', 'Area A', 'Note', 'Checkpoint', 'Rally point', 'OBS']);
  return {
    id: `dm_${Date.now()}_t${i}_${Math.random().toString(36).slice(2, 6)}`,
    name: txt,
    lat: j.lat,
    lng: j.lng,
    type: 'text',
    color: '#ffffff',
    text: txt,
    fontSize: ls.labelFontSize,
    labelBold: false,
    labelItalic: false,
    labelPillPadding: ls.labelPillPadding,
    labelBg: ls.labelBg,
    labelFillColor: ls.labelFillColor,
    labelTextColor: ls.labelTextColor,
    labelSquarer: true,
    description: '',
  };
}

function buildStory(prefix, suffix, genOpts) {
  const id = `${prefix}_${suffix}`;
  const basemap = genOpts.basemap;
  const sceneMode = resolveSceneMode(genOpts.zoom, genOpts.presetIndex);

  let fills = [];
  let cityFills = [];
  let view = { lat: 20, lng: 0, zoom: 3, animate: true };
  let anchorBuildingCity = null;

  switch (sceneMode) {
    case 'world': {
      const n = 5 + Math.floor(rnd() * 3);
      fills = pickN(COUNTRIES, n).map(buildFill);
      cityFills = buildCityFillsForFilledCountries(fills);
      view = fitViewToFills(fills, cityFills);
      view.zoom = Math.max(2.2, roundZoom(view.zoom - rnd() * 0.45));
      break;
    }
    case 'region': {
      const pool = pickRegionPool(1);
      const n = Math.min(4, Math.max(2, 2 + Math.floor(rnd() * 3)));
      fills = pickN(pool, Math.min(n, pool.length)).map(buildFill);
      cityFills = buildCityFillsForFilledCountries(fills);
      view = fitViewToFills(fills, cityFills);
      break;
    }
    case 'pair': {
      const pool = pickRegionPool(2);
      fills = pickN(pool, 2).map(buildFill);
      cityFills = buildCityFillsForFilledCountries(fills);
      view = fitViewToFills(fills, cityFills);
      break;
    }
    case 'single':
    case 'label_band': {
      fills = [buildFill(pick(COUNTRIES))];
      cityFills = buildCityFillsForFilledCountries(fills);
      view = fitViewToFills(fills, cityFills);
      if (sceneMode === 'label_band') {
        view.zoom = roundZoom(Math.min(view.zoom, MIN_ZOOM_FOR_LABELS + rnd() * 1.2));
      } else {
        view.zoom = roundZoom(Math.min(view.zoom + rnd() * 1.1, 9.5));
      }
      break;
    }
    case 'city': {
      const city = pick(CITIES);
      const host = COUNTRIES.find((c) => c.iso === city.iso);
      fills = host ? [buildFill(host)] : [buildFill(pick(COUNTRIES))];
      cityFills = [buildCityFill(city, 0)];
      view = {
        lat: round5(city.lat),
        lng: round5(city.lng),
        zoom: roundZoom(10 + rnd() * 3.2),
        animate: true,
      };
      break;
    }
    case 'building': {
      anchorBuildingCity = pick(CITIES);
      const host = COUNTRIES.find((c) => c.iso === anchorBuildingCity.iso);
      fills = host ? [buildFill(host)] : [];
      cityFills = [];
      view = {
        lat: round5(anchorBuildingCity.lat),
        lng: round5(anchorBuildingCity.lng),
        zoom: roundZoom(17.2 + rnd() * 1.6),
        animate: true,
      };
      break;
    }
    default: {
      fills = pickN(COUNTRIES, 3).map(buildFill);
      cityFills = buildCityFillsForFilledCountries(fills);
      view = fitViewToFills(fills, cityFills);
    }
  }

  const labels = defaultLabelsBlock();
  const markerStyle = { ...DEFAULT_MARKER_STYLE };
  const labelStyle = { ...DEFAULT_LABEL_STYLE };

  const markers = [];
  if (sceneMode === 'building' && anchorBuildingCity) {
    const { lat, lng } = anchorBuildingCity;
    markers.push(buildIconMarker('building', lat, lng, 0));
    if (rnd() > 0.35) {
      markers.push(buildIconMarker(rnd() > 0.5 ? 'location' : 'target', lat, lng, 1));
    }
  } else {
    const nMarkers = 2 + Math.floor(rnd() * 7);
    for (let i = 0; i < nMarkers; i++) {
      const pos = markerPlacement(i, fills, cityFills);
      if (rnd() > 0.82) markers.push(buildTextMarker(pos.lat, pos.lng, i));
      else markers.push(buildIconMarker(pick(ICON_TYPES), pos.lat, pos.lng, i));
    }
  }

  const name = deriveStoryName(fills, cityFills, sceneMode, anchorBuildingCity);

  return {
    id,
    name,
    description: LIKE_LIBRARY.description,
    order: LIKE_LIBRARY.order,
    basemap,
    newsStyle: false,
    newsStyleAmount: LIKE_LIBRARY.newsStyleAmount,
    newsWaterColor: '#0a1628',
    newsWaterOpacity: 0,
    newsLandColor: '#000000',
    newsLandOpacity: 0,
    view,
    showBorders: rnd() > 0.1,
    fills,
    cityFills,
    labels,
    markerStyle,
    labelStyle,
    markers,
  };
}

function cleanOld(prefix) {
  [PRESETS_DIR, PRESETS_FROM_STORIES_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir).forEach((f) => {
      if (f.startsWith(`${prefix}_`) && f.endsWith('.json')) {
        fs.unlinkSync(path.join(dir, f));
        console.log('Removed', f, 'from', path.relative(ROOT, dir));
      }
    });
  });
}

function writeDefaultSlots() {
  const slots = Array.from({ length: DEFAULT_SLOTS_COUNT }, (_, i) => ({
    slot: i + 1,
    storyId: null,
    name: null,
  }));
  fs.mkdirSync(PRESETS_DIR, { recursive: true });
  fs.writeFileSync(SLOTS_FILE, JSON.stringify(slots, null, 2), 'utf8');
  console.log('Reset', path.relative(ROOT, SLOTS_FILE), `(${DEFAULT_SLOTS_COUNT} empty slots)`);
}

function main() {
  const args = parseArgs();
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  fs.mkdirSync(PRESETS_DIR, { recursive: true });
  fs.mkdirSync(PRESETS_FROM_STORIES_DIR, { recursive: true });

  if (args.resetSlotsOnly) {
    writeDefaultSlots();
    console.log('\nDone (slots reset only).');
    process.exit(0);
  }

  if (args.deleteOnly) {
    cleanOld(args.prefix);
    if (args.resetSlots) writeDefaultSlots();
    console.log('\nDone (--delete-only).');
    process.exit(0);
  }

  if (args.clean) cleanOld(args.prefix);

  const stories = [];
  const base = Date.now().toString(36);
  for (let i = 0; i < args.count; i++) {
    const suffix = `${base}_${i}_${Math.random().toString(36).slice(2, 5)}`;
    const story = buildStory(args.prefix, suffix, {
      basemap: args.basemap,
      zoom: args.zoom,
      presetIndex: i,
    });
    const filePath = path.join(PRESETS_DIR, `${story.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(story, null, 2), 'utf8');
    stories.push(story);
    const mode = resolveSceneMode(args.zoom, i);
    console.log(
      'Wrote',
      path.relative(ROOT, filePath),
      `(${story.fills.length} fills, ${story.cityFills.length} cities, ${story.markers.length} markers, zoom≈${story.view.zoom} ${mode})`,
    );
  }

  if (args.updateSlots) {
    const maxSlots = Math.min(stories.length, 12);
    const slots = stories.slice(0, maxSlots).map((s, idx) => ({
      slot: idx + 1,
      storyId: s.id,
      name: s.name,
    }));
    fs.writeFileSync(SLOTS_FILE, JSON.stringify(slots, null, 2), 'utf8');
    console.log('Updated', path.relative(ROOT, SLOTS_FILE), `(${slots.length} slots → first ${maxSlots} new presets)`);
  } else {
    console.log('_slots.json left unchanged (--no-update-slots).');
  }

  console.log('\nReload the app (or wait for the next /api/stories list).');
}

main();
