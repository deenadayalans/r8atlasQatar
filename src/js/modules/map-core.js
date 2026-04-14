// ===== MAP CORE MODULE =====
// Global map instance and core functionality (simplified - no borders)

// Stable GeoJSON for water/land tint (same as Leaflet overlay); no tile reload on zoom.
// 10m resolution for smoother coastlines when zoomed in (50m looked jagged at high zoom).
// Sea tint = water overlay (ocean polygons). Land tint = land overlay (land polygons).
// In nvkelso natural-earth-vector, ne_10m_ocean = ocean, ne_10m_land = land; use as below.
const OCEAN_GEOJSON_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_ocean.geojson';
const LAND_GEOJSON_URL  = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson';

/** localStorage key for last map center + zoom (see TOUCH_CONFIG.map.persistLastMapView). */
const MAP_VIEW_LS_KEY = 'touch_last_map_view';

/**
 * Strip outer `.touch-gl-tilt-nudge` wrapper (Leaflet tilt compensation); Mapbox Marker does not need it.
 */
function touchUnwrapTiltNudgeHtml(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '').trim();
  const root = tpl.content.firstElementChild;
  if (root && root.classList && root.classList.contains('touch-gl-tilt-nudge')) {
    const w = document.createElement('div');
    while (root.firstChild) w.appendChild(root.firstChild);
    return w.innerHTML;
  }
  return String(html || '');
}

/**
 * Leaflet `L.Layer` backed by `mapboxgl.Marker`: positions HTML in the GL map’s transform chain
 * (`pitchAlignment`/`rotationAlignment` = map) so labels sit on the surface like vector fills.
 */
const TouchBasemapMbMarkerLayer = L.Layer.extend({
  initialize(latLng, divIcon, leafletMarkerOptions, mbAnchor) {
    L.Layer.prototype.initialize.call(this);
    this._leafletMarkerOpts = leafletMarkerOptions || {};
    this._touchBasemapMbLayer = true;
    const o = divIcon && divIcon.options;
    if (!o) {
      throw new Error('TouchBasemapMbMarkerLayer: divIcon required');
    }
    const html = touchUnwrapTiltNudgeHtml(o.html);
    this._iconEl = document.createElement('div');
    this._iconEl.className = String(o.className || '').trim() + ' touch-mapbox-basemap-marker-inner';
    this._iconEl.innerHTML = html;
    this._icon = this._iconEl;
    const mbWrap = document.createElement('div');
    mbWrap.className = 'touch-mapbox-basemap-marker-wrap touch-mb-anchor-' + (mbAnchor === 'center' ? 'center' : 'bottom');
    mbWrap.appendChild(this._iconEl);
    const Mb = typeof mapboxgl !== 'undefined' ? mapboxgl : null;
    if (!Mb || !Mb.Marker) {
      throw new Error('TouchBasemapMbMarkerLayer: mapboxgl.Marker unavailable');
    }
    const anchor = mbAnchor === 'center' ? 'center' : 'bottom';
    const draggable = !!this._leafletMarkerOpts.draggable;
    // Map alignment: marker shares the same pitch/bearing transform as vector layers (fills), not a screen billboard.
    this._mb = new Mb.Marker({
      element: mbWrap,
      anchor,
      draggable,
      pitchAlignment: 'map',
      rotationAlignment: 'map'
    });
    const ll = L.latLng(latLng);
    try {
      this._mb.setLngLat([ll.lng, ll.lat]);
    } catch (_) {
      try { this._mb.remove(); } catch (__) {}
      throw new Error('TouchBasemapMbMarkerLayer: setLngLat failed');
    }
    this._onMbDragStart = () => {
      try { this.fire('dragstart'); } catch (_) {}
    };
    this._onMbDragEnd = () => {
      try { this.fire('dragend'); } catch (_) {}
    };
  },
  onAdd(map) {
    this._map = map;
    const mc = window.mapCore || (window.app && window.app.mapCore);
    const gl = mc && typeof mc.getMapboxGlMap === 'function' ? mc.getMapboxGlMap() : null;
    if (!gl || !this._mb) return;
    try {
      this._mb.addTo(gl);
      this._mb.on('dragstart', this._onMbDragStart);
      this._mb.on('dragend', this._onMbDragEnd);
    } catch (_) {}
  },
  onRemove(_map) {
    if (this._mb) {
      try { this._mb.off('dragstart', this._onMbDragStart); } catch (_) {}
      try { this._mb.off('dragend', this._onMbDragEnd); } catch (_) {}
      try { this._mb.remove(); } catch (_) {}
    }
  },
  getLatLng() {
    try {
      const ll = this._mb.getLngLat();
      return L.latLng(ll.lat, ll.lng);
    } catch (_) {
      return L.latLng(0, 0);
    }
  },
  setLatLng(ll) {
    try {
      const l = L.latLng(ll);
      this._mb.setLngLat([l.lng, l.lat]);
    } catch (_) {}
    return this;
  },
  setIcon(divIcon) {
    const o = divIcon && divIcon.options;
    if (!o || !this._iconEl) return this;
    this._iconEl.className = String(o.className || '').trim() + ' touch-mapbox-basemap-marker-inner';
    this._iconEl.innerHTML = touchUnwrapTiltNudgeHtml(o.html);
    return this;
  },
  get dragging() {
    const mb = this._mb;
    return {
      enable() {
        try { mb.setDraggable(true); } catch (_) {}
      },
      disable() {
        try { mb.setDraggable(false); } catch (_) {}
      }
    };
  }
});

/** Default Mapbox vector style when nothing is persisted (catalog-only; no preset slots). */
const TOUCH_DEFAULT_MAPBOX_STYLE_URL = 'mapbox://styles/mapbox/streets-v12';

/**
 * First vector style URL + flags: persisted `touch_basemap_settings` URI (Mapbox), else config/local, else streets-v12.
 */
function resolveStartupVectorStyleAndMeta(chCfg) {
  const localStyles = (chCfg && chCfg.localVectorStyles) || {};
  const localEnabled = chCfg ? chCfg.localVectorEnabled !== false : true;
  const customMapboxStyle =
    typeof window.TOUCH_getMapboxBasemapStyleUrl === 'function'
      ? window.TOUCH_getMapboxBasemapStyleUrl()
      : chCfg && chCfg.mapboxStyleUrl;
  let lsBasemapUrl = '';
  try {
    const rawBm = localStorage.getItem('touch_basemap_settings');
    if (rawBm) {
      const parsed = JSON.parse(rawBm);
      const bm0 = parsed && parsed.basemap && typeof parsed.basemap === 'object' ? parsed.basemap : {};
      const prov = String(bm0.basemapProvider || '').toLowerCase();
      const u = String(bm0.basemapUri || bm0.mapboxStyleUrl || '').trim();
      if (u && /^mapbox:\/\//i.test(u) && (prov === '' || prov === 'mapbox')) lsBasemapUrl = u;
    }
  } catch (_) {}
  const localBasemap = (localStyles.mb_basemap || localStyles.basemap || '').trim();
  let styleUrl = lsBasemapUrl || ((localEnabled && localBasemap) ? localBasemap : null);
  if (!styleUrl && typeof customMapboxStyle === 'string' && customMapboxStyle.trim()) {
    styleUrl = customMapboxStyle.trim();
  }
  if (!styleUrl) styleUrl = TOUCH_DEFAULT_MAPBOX_STYLE_URL;
  const usedLocalVector = !!(localEnabled && localBasemap && styleUrl === localBasemap);
  const mapClassSatellite = styleUrl.indexOf('satellite') >= 0 && styleUrl.indexOf('mapbox://styles/mapbox/') === 0;
  return { styleUrl, usedLocalVector, mapClassSatellite };
}

// Inland nudges for coastal cities (optional; use config mapLabelOffsets.cities for overrides).
// Units: degrees (lat, lng). Capitals use Natural Earth lat/long as-is for best match.
const COASTAL_CITY_INLAND_NUDGES = {
  'Mumbai':    { lat: 0.05,  lng: 0.35 },
  'Lagos':    { lat: 0.04,  lng: 0.12 },
  'Karachi':  { lat: 0.02,  lng: 0.25 },
  'Chennai':  { lat: 0.02,  lng: -0.22 },
  'Kolkata':  { lat: 0.02,  lng: -0.15 },
  'Surat':    { lat: 0.03,  lng: 0.28 },
  'Lisbon':   { lat: 0.04,  lng: -0.12 },
  'Barcelona': { lat: 0.02, lng: -0.08 },
  'Marseille': { lat: 0.03, lng: -0.06 },
  'Istanbul': { lat: 0.02,  lng: 0.08 },
  'Alexandria': { lat: 0.03, lng: -0.10 },
  'Cape Town': { lat: -0.04, lng: 0.06 },
  'Rio de Janeiro': { lat: 0.02, lng: -0.08 },
  'Buenos Aires': { lat: -0.02, lng: -0.06 },
  'Los Angeles': { lat: 0.02, lng: -0.15 },
  'San Francisco': { lat: 0.02, lng: -0.12 },
  'Seattle':  { lat: 0.02,  lng: -0.08 },
  'New York': { lat: 0.02,  lng: -0.06 },
  'Sydney':   { lat: -0.04, lng: 0.08 },
  'Tokyo':    { lat: 0.02,  lng: -0.08 },
  'Osaka':    { lat: 0.02,  lng: -0.06 },
  'Shanghai': { lat: 0.02,  lng: -0.12 },
  'Hong Kong': { lat: 0.02, lng: -0.05 },
  'Singapore': { lat: -0.02, lng: -0.04 },
  'Bangkok':  { lat: 0.02,  lng: -0.08 },
  'Jakarta':  { lat: -0.03, lng: -0.05 },
  'Manila':   { lat: 0.02,  lng: -0.05 }
};

class MapCore {
  /**
   * @returns {{ lat: number, lng: number, zoom: number } | null}
   */
  static readPersistedMapView() {
    try {
      const raw = localStorage.getItem(MAP_VIEW_LS_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return null;
      const lat = Number(o.lat);
      const lng = Number(o.lng);
      let zoom = Number(o.zoom);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return null;
      if (lat < -85 || lat > 85 || lng < -180 || lng > 180) return null;
      zoom = Math.max(2, Math.min(18, zoom));
      return { lat, lng, zoom };
    } catch (_) {
      return null;
    }
  }

  /**
   * Mapbox GL projection: 'globe' vs 'mercator'. Primary source: touch_basemap_settings.basemap.globeProjection.
   * Legacy: localStorage touch_mapbox_globe (migrates away on next basemap save from the app).
   */
  static getPreferredMapboxProjection() {
    try {
      const raw = localStorage.getItem('touch_basemap_settings');
      if (raw) {
        const p = JSON.parse(raw);
        if (p && p.basemap && typeof p.basemap === 'object' && Object.prototype.hasOwnProperty.call(p.basemap, 'globeProjection')) {
          return p.basemap.globeProjection === true ? 'globe' : 'mercator';
        }
      }
    } catch (_) {}
    try {
      const ls = localStorage.getItem('touch_mapbox_globe');
      if (ls === 'true' || ls === '1') return 'globe';
      if (ls === 'false' || ls === '0') return 'mercator';
    } catch (_) {}
    return 'mercator';
  }

  /** Style-spec shape; avoids silent no-ops if a Mapbox build is picky about projection type. */
  static getPreferredMapboxProjectionSpec() {
    const want = MapCore.getPreferredMapboxProjection();
    return { name: want === 'globe' ? 'globe' : 'mercator' };
  }

  static applyMapboxProjectionToMap(glMap) {
    if (!glMap || typeof glMap.setProjection !== 'function') return;
    try {
      glMap.setProjection(MapCore.getPreferredMapboxProjectionSpec());
    } catch (_) {
      try {
        glMap.setProjection(MapCore.getPreferredMapboxProjection());
      } catch (__) {}
    }
  }

  /**
   * Options for L.mapboxGL / mapboxgl.Map (vector basemap). Merges TOUCH_CONFIG.map.mapboxGL.
   * Tile caches are per source (tile *counts*). Pan/zoom still loads newly visible tiles;
   * larger caches retain recently viewed tiles in memory longer. See Mapbox GL Map docs.
   */
  static buildMapboxGLLayerOptions(styleUrl, token, extra = {}) {
    const g = window.TOUCH_CONFIG?.map?.mapboxGL || {};
    const o = {
      style: styleUrl,
      attribution: false,
      pane: 'tilePane',
      projection: MapCore.getPreferredMapboxProjectionSpec(),
      ...extra
    };
    if (typeof styleUrl === 'string' && styleUrl.indexOf('mapbox://') === 0 && token) {
      o.accessToken = token;
    }
    if (typeof g.maxTileCacheSize === 'number' && g.maxTileCacheSize > 0) {
      o.maxTileCacheSize = Math.floor(g.maxTileCacheSize);
    }
    if (typeof g.minTileCacheSize === 'number' && g.minTileCacheSize >= 0) {
      o.minTileCacheSize = Math.floor(g.minTileCacheSize);
    }
    if (g.refreshExpiredTiles === false) o.refreshExpiredTiles = false;
    if (typeof g.fadeDuration === 'number') o.fadeDuration = g.fadeDuration;
    if (g.antialias === true) o.antialias = true;
    if (g.preserveDrawingBuffer === true) o.preserveDrawingBuffer = true;
    if (typeof g.layerPadding === 'number' && g.layerPadding >= 0 && g.layerPadding <= 0.45) {
      o.padding = g.layerPadding;
    }
    // Lower = tighter sync with markers/labels while panning (mapbox-gl-leaflet default ~32). Values >32 often cause visible drift.
    if (typeof g.leafletUpdateIntervalMs === 'number' && g.leafletUpdateIntervalMs >= 8) {
      o.updateInterval = g.leafletUpdateIntervalMs;
    }
    return o;
  }

  /**
   * Normalizes TOUCH_CONFIG.map.basemapProvider for basemap engine selection.
   * @returns {'mapbox' | 'esri' | 'leaflet'}
   */
  static normalizeBasemapProvider(raw) {
    const p = String(raw || 'leaflet').toLowerCase();
    if (p === 'mapbox') return 'mapbox';
    if (p === 'esri') return 'esri';
    return 'leaflet';
  }

  /**
   * Engine for basemap switches and MapCore init: prefers `touch_basemap_settings.basemap.basemapProvider`
   * (story bundle / Scene panel) over `TOUCH_CONFIG.map.basemapProvider`, so a Mapbox story is not
   * rendered with Esri tiles when a global pref (e.g. touch_map_engine_prefs_v1) still says esri.
   * @returns {'mapbox' | 'esri' | 'leaflet'}
   */
  static getEffectiveBasemapProvider() {
    const cfgRaw =
      window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapProvider != null
        ? String(window.TOUCH_CONFIG.map.basemapProvider)
        : 'leaflet';
    try {
      const rawLs = localStorage.getItem('touch_basemap_settings');
      if (rawLs) {
        const o = JSON.parse(rawLs);
        const bm = o && o.basemap && typeof o.basemap === 'object' ? o.basemap : null;
        const p = bm && bm.basemapProvider != null ? String(bm.basemapProvider).trim() : '';
        if (p) {
          return MapCore.normalizeBasemapProvider(p);
        }
      }
    } catch (_) {
      /* ignore */
    }
    return MapCore.normalizeBasemapProvider(cfgRaw);
  }

  /** Legacy scene types fold to a single catalog-driven slot (`basemap`). */
  static normalizePersistedSceneBasemapType(raw) {
    const x = String(raw || 'basemap').toLowerCase();
    if (x === 'satellite' || x === 'sat' || x === 'mb_satellite' || x === 'dark' || x === 'mb_dark' || x === 'light' || x === 'mb_light') {
      return 'basemap';
    }
    if (x === 'mb_basemap' || x === 'custom') return 'basemap';
    return 'basemap';
  }

  /**
   * Normalize persisted `touch_basemap_settings.basemap` for exports / story bundles:
   * keeps `basemapUri` and `mapboxStyleUrl` in sync, `basemapName` and `basemapStyleName` in sync.
   * @param {Record<string, unknown>} bm
   */
  static syncBasemapCanonicalFields(bm) {
    if (!bm || typeof bm !== 'object') return;
    const slot = MapCore.normalizePersistedSceneBasemapType(bm.type);
    bm.type = slot;
    const uri = String(bm.basemapUri || bm.mapboxStyleUrl || '').trim();
    if (uri) {
      bm.basemapUri = uri;
      bm.mapboxStyleUrl = uri;
      if (/^mapbox:\/\//i.test(uri)) {
        bm.basemapProvider = MapCore.normalizeBasemapProvider('mapbox');
      } else if (/^https:\/\//i.test(uri)) {
        bm.basemapProvider = MapCore.normalizeBasemapProvider('esri');
      }
    } else {
      delete bm.basemapUri;
      delete bm.mapboxStyleUrl;
    }
    const name = String(bm.basemapName || bm.basemapStyleName || '').trim();
    if (name) {
      bm.basemapName = name;
      bm.basemapStyleName = name;
    } else {
      delete bm.basemapName;
      delete bm.basemapStyleName;
    }
    if (bm.basemapProvider != null && String(bm.basemapProvider).trim() !== '') {
      bm.basemapProvider = MapCore.normalizeBasemapProvider(bm.basemapProvider);
    }
  }

  /**
   * Maps persisted basemap type (from TOUCH_getPersistedDefaultBasemapType) to internal mb_* keys.
   */
  static persistedBasemapTypeToMbBaseKey(persisted) {
    void persisted;
    return 'mb_basemap';
  }

  /**
   * ArcGIS Online tiled MapServer template for Leaflet (`{z}/{y}/{x}`).
   * Override via TOUCH_CONFIG.map.esriBasemap.tileTemplates.
   */
  static getEsriBasemapTileUrlForMbKey(mbKey) {
    const slot = mbKey === 'mb_satellite' ? 'satellite' : mbKey === 'mb_dark' ? 'dark' : mbKey === 'mb_light' ? 'light' : 'basemap';
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.getResolvedEsriTileUrlForSlot === 'function') {
      return U.getResolvedEsriTileUrlForSlot(slot);
    }
    const overrides = MapCore.getEsriTileOverridesFromStorage();
    const fromLs = typeof overrides[slot] === 'string' && overrides[slot].trim() ? overrides[slot].trim() : '';
    if (fromLs) return fromLs;
    const map = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const eb = map.esriBasemap || {};
    const t = eb.tileTemplates || {};
    const defaults = {
      basemap: 'https://services.arcgisonline.com/arcgis/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      satellite: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      dark: 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      light: 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'
    };
    const pick = (k) => {
      const u = t[k];
      return typeof u === 'string' && u.trim() ? u.trim() : '';
    };
    if (slot === 'satellite') return pick('satellite') || defaults.satellite;
    if (slot === 'dark') return pick('dark') || defaults.dark;
    if (slot === 'light') return pick('light') || defaults.light;
    return pick('basemap') || defaults.basemap;
  }

  /**
   * Extra L.tileLayer options for Esri (maxZoom, optional subdomains for `{s}` URLs).
   * When `mapMaxZoomCap` is set, layer maxZoom is min(config, cap) so Leaflet never targets zoom
   * levels the map cannot use (avoids intermittent blank/gray tiles after zoom).
   */
  static getEsriTileLayerExtraOptions(mapMaxZoomCap) {
    const map = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const eb = map.esriBasemap || {};
    const raw = Number.isFinite(Number(eb.maxZoom)) ? Math.max(2, Math.min(23, Number(eb.maxZoom))) : 19;
    const cap = Number.isFinite(Number(mapMaxZoomCap)) ? Math.max(2, Math.min(23, Number(mapMaxZoomCap))) : null;
    const maxZoom = cap != null ? Math.min(raw, cap) : raw;
    const o = { maxZoom };
    if (Array.isArray(eb.subdomains) && eb.subdomains.length) {
      o.subdomains = eb.subdomains.map(String).join('');
    }
    return o;
  }

  /** UI / Scene slot → `tileTemplates` key. */
  static esriSlotFromSceneBase(dataBase) {
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.esriSlotFromSceneBase === 'function') return U.esriSlotFromSceneBase(dataBase);
    const b = String(dataBase || 'basemap').toLowerCase();
    if (b === 'satellite' || b === 'sat') return 'satellite';
    if (b === 'dark') return 'dark';
    if (b === 'light') return 'light';
    return 'basemap';
  }

  static esriMbKeyFromSlot(slot) {
    const s = String(slot || 'basemap').toLowerCase();
    if (s === 'satellite') return 'mb_satellite';
    if (s === 'dark') return 'mb_dark';
    if (s === 'light') return 'mb_light';
    return 'mb_basemap';
  }

  /** Per-slot Esri tile URL overrides (`touch_basemap_settings.basemap.esriTileByType`). Merged in `getEsriBasemapTileUrlForMbKey`. */
  static getEsriTileOverridesFromStorage() {
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.getEsriTileOverridesFromStorage === 'function') {
      return U.getEsriTileOverridesFromStorage();
    }
    try {
      const raw = localStorage.getItem('touch_basemap_settings');
      if (!raw) return {};
      const p = JSON.parse(raw);
      const et = p && p.basemap && p.basemap.esriTileByType;
      if (et && typeof et === 'object') return et;
    } catch (_) {}
    return {};
  }

  /**
   * Persist Esri tile template for a Scene basemap slot (`basemap` | `satellite` | `dark` | `light`).
   * Pass null/empty url to clear override for that slot (falls back to config.js defaults).
   */
  static persistEsriTileOverride(slot, templateUrl) {
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.persistEsriTileOverride === 'function') {
      U.persistEsriTileOverride(slot, templateUrl);
      return;
    }
    const s = MapCore.esriSlotFromSceneBase(slot);
    const KEY = 'touch_basemap_settings';
    try {
      const raw = localStorage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const base = parsed && typeof parsed === 'object' ? parsed : {};
      const bm0 = base.basemap && typeof base.basemap === 'object' ? base.basemap : { type: 'basemap' };
      const bm = { ...bm0 };
      const prev = bm.esriTileByType && typeof bm.esriTileByType === 'object' ? { ...bm.esriTileByType } : {};
      const u = templateUrl != null ? String(templateUrl).trim() : '';
      if (!u) delete prev[s];
      else prev[s] = u;
      if (Object.keys(prev).length) bm.esriTileByType = prev;
      else delete bm.esriTileByType;
      localStorage.setItem(KEY, JSON.stringify({ ...base, basemap: bm }));
    } catch (_) {}
  }

  /**
   * ArcGIS Online tiled MapServer catalog (Scene panel Esri style list).
   * @returns {Promise<Array<{ id: string, name: string, tileTemplate: string }>>}
   */
  static async fetchEsriBasemapCatalogFromArcgisOnline(catOpts) {
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.fetchEsriBasemapCatalogFromArcgisOnline === 'function') {
      return U.fetchEsriBasemapCatalogFromArcgisOnline(catOpts);
    }
    return [];
  }

  static async loadEsriBasemapCatalog() {
    const U = window.TOUCH_esriBasemapCatalog;
    if (U && typeof U.loadEsriBasemapCatalog === 'function') {
      return U.loadEsriBasemapCatalog();
    }
    return [];
  }

  constructor() {
    this.map = null;
    this.allDrawings = [];
    this.tileLayer = null;
    this._basemapFadeEnabled = false;
    this._cityLabelsLoadRunId = 0;
    this._mapViewPersistTimer = null;
    /** Single bottom-left Leaflet control: vector tilt (▲▼N) + corner zoom (+/−). */
    this._mapCornerDockControl = null;
    /** @type {null | 'graphics' | 'free'} */
    this._mapCameraModeOverride = null;
    this._tiltLabelSyncBoundGl = null;
    this._tiltLabelSyncOnMove = null;
    this._tiltLabelOnStyleData = null;
    this._tiltLabelSyncRaf = 0;
    /** Story-marker HTML nudge vs Mapbox `project` (GL `render`). */
    this._storyMarkerTiltSyncGl = null;
    /** GL `render`: CSS vars for basemap Mapbox-marker label tilt + optional nudge schedule. */
    this._mapboxGlRenderForHtmlOverlays = null;
    /** After pitch/bearing ease: snap GL center+zoom to Leaflet (mapbox-gl-leaflet anchor). */
    this._mapboxGlOrientationEndResync = null;
    this._storyMarkerTiltSyncRaf = 0;
    /** @type {Record<string, string> | null} layout visibility before tilt hide */
    this._mapboxSymbolVisibilityBackup = null;
    /** Last "tilted" state for label suppression — avoids re-scanning all symbol layers every Mapbox `move` frame during pitch ease. */
    this._tiltLabelSyncLastTilted = null;
    /** Scene JSON `terrain` overrides TOUCH_CONFIG.map.mapboxTerrain until another story applies. */
    this._sceneTerrainOverride = null;
    /** BASEMAP UI: when boolean, forces `terrain.enabled` if the story did not set `terrain.enabled`. */
    this._basemapTerrainUiEnabled = undefined;
    /** rAF handle: keep anchor+pixel-offset labels in sync during flyTo / animated zoom (not only on zoomend). */
    this._labelOffsetSyncRaf = null;
    /** Safety: apply DEM if `idle` never fires (long camera motion / prefetch). */
    this._terrainDeferFallbackTimer = null;

    this.initialize();
  }

  initialize() {
    // Check if map container exists
    const mapContainer = document.getElementById('map');
    if (!mapContainer) {
      window.logger.error('system', '⌐ Map container not found!');
      return;
    }

    const mapCfgZoom = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const zoomSnap = typeof mapCfgZoom.zoomSnap === 'number' ? mapCfgZoom.zoomSnap : 0.25;
    const zoomDelta = typeof mapCfgZoom.zoomDelta === 'number' ? mapCfgZoom.zoomDelta : 0.25;
    const wheelPx = typeof mapCfgZoom.wheelPxPerZoomLevel === 'number' ? mapCfgZoom.wheelPxPerZoomLevel : 320;

    let defaultCenter = [25.3, 51.02];
    let defaultZoom = 9.25;
    try {
      if (typeof window.TOUCH_getStartupMapView === 'function') {
        const v = window.TOUCH_getStartupMapView();
        if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)) {
          defaultCenter = [v.lat, v.lng];
          defaultZoom = v.zoom;
        }
      }
    } catch (_) {}
    const persistView = mapCfgZoom.persistLastMapView !== false;
    const saved = persistView ? MapCore.readPersistedMapView() : null;
    const initialCenter = saved ? [saved.lat, saved.lng] : defaultCenter;
    const initialZoom = saved ? saved.zoom : defaultZoom;

    // Keep pan inside one world (±180°, ±85.05°) so the viewport never shows empty “blank” past map tiles.
    const MERC_MAX_LAT = 85.05112877980659;
    const worldBounds = L.latLngBounds([-MERC_MAX_LAT, -180], [MERC_MAX_LAT, 180]);
    let constrainWorld = mapCfgZoom.panWithinWorldBounds !== false;
    const visRaw = Number(mapCfgZoom.worldBoundsViscosity);
    const worldViscosity = Number.isFinite(visRaw) ? Math.max(0, Math.min(1, visRaw)) : 1;

    const qOnlyCfg = mapCfgZoom.qatarOnlyMap;
    const qatarOnlyEnabled = !!(qOnlyCfg && qOnlyCfg.enabled);
    let qatarBounds = null;
    if (qatarOnlyEnabled && Array.isArray(qOnlyCfg.maxBounds) && qOnlyCfg.maxBounds.length === 2) {
      try {
        qatarBounds = L.latLngBounds(qOnlyCfg.maxBounds[0], qOnlyCfg.maxBounds[1]);
        const c = L.latLng(initialCenter[0], initialCenter[1]);
        if (!qatarBounds.contains(c)) {
          const qc = qatarBounds.getCenter();
          initialCenter = [qc.lat, qc.lng];
        }
        const qMinZ = Number(qOnlyCfg.minZoom);
        const qMaxZ = Number(qOnlyCfg.maxZoom);
        if (Number.isFinite(qMinZ)) initialZoom = Math.max(qMinZ, initialZoom);
        if (Number.isFinite(qMaxZ)) initialZoom = Math.min(qMaxZ, initialZoom);
      } catch (_) {
        qatarBounds = null;
      }
    }

    // Initialize the map with smooth zoom settings
    const mapInit = {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: false, // Disable zoom control
      attributionControl: false,
      maxZoom: 18,
      minZoom: 2,

      zoomSnap,
      zoomDelta,
      wheelPxPerZoomLevel: wheelPx,
      wheelDebounceTime: 80,

      // Visual smoothness
      zoomAnimation: false,  // off so build markers stay at lat/lng like toolbar (no transform drift)
      zoomAnimationThreshold: Math.max(0.25, zoomSnap),
      fadeAnimation: false,
      markerZoomAnimation: false,

      fullscreenControl: false // Disable automatic fullscreen - we'll add manually
    };
    if (qatarBounds) {
      mapInit.maxBounds = qatarBounds;
      const qVis = Number(qOnlyCfg.maxBoundsViscosity);
      mapInit.maxBoundsViscosity = Number.isFinite(qVis) ? Math.max(0, Math.min(1, qVis)) : 1;
      const qMinZ = Number(qOnlyCfg.minZoom);
      const qMaxZ = Number(qOnlyCfg.maxZoom);
      if (Number.isFinite(qMinZ)) mapInit.minZoom = Math.max(2, qMinZ);
      if (Number.isFinite(qMaxZ)) mapInit.maxZoom = Math.min(22, qMaxZ);
      constrainWorld = false;
    } else if (constrainWorld) {
      mapInit.maxBounds = worldBounds;
      mapInit.maxBoundsViscosity = worldViscosity;
    }
    this.map = L.map('map', mapInit);

    this._onBasemapLabelPanZoom = () => {
      if (typeof this._refreshBasemapLabelMarkerPositionsFromOffsets === 'function') {
        this._refreshBasemapLabelMarkerPositionsFromOffsets();
      }
    };
    this._scheduleBasemapLabelOffsetSync = () => {
      if (!this.map || this._labelOffsetSyncRaf != null) return;
      this._labelOffsetSyncRaf = requestAnimationFrame(() => {
        this._labelOffsetSyncRaf = null;
        if (!this.map) return;
        this._onBasemapLabelPanZoom();
      });
    };
    this.map.on('moveend', this._onBasemapLabelPanZoom);
    this.map.on('zoomend', this._onBasemapLabelPanZoom);
    // Pixel offsets are in layer space: lat/lng must track every zoom/center step or labels drift until moveend/zoomend.
    this.map.on('zoom', this._scheduleBasemapLabelOffsetSync);
    this.map.on('move', this._scheduleBasemapLabelOffsetSync);

    if (persistView) {
      this.map.on('moveend', () => this._schedulePersistMapView());
    }

    // Mobile / dynamic toolbars: visual viewport changes but window dimensions may not — avoid blank strips
    if (typeof window.visualViewport !== 'undefined') {
      const onVv = () => {
        try {
          this.map.invalidateSize({ animate: false });
        } catch (_) {}
      };
      window.visualViewport.addEventListener('resize', onVv);
      window.visualViewport.addEventListener('scroll', onVv);
    }
    let resizeInvTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeInvTimer);
      resizeInvTimer = setTimeout(() => {
        try {
          this.map.invalidateSize({ animate: false });
        } catch (_) {}
      }, 120);
    });

    // Use fly-style zoom for wheel (same as +/- buttons): disable default scroll zoom and add our handler
    this._wheelZoomAllowed = true;
    this.map.scrollWheelZoom.disable();
    const scrollWheelZoom = this.map.scrollWheelZoom;
    scrollWheelZoom.enable = () => { this._wheelZoomAllowed = true; };
    scrollWheelZoom.disable = () => { this._wheelZoomAllowed = false; };
    const zoomFlyDuration = Math.max(0.2, parseFloat(mapCfgZoom.zoomFlyDuration) || 0.4);
    const zoomFlyEase = Math.max(0.1, parseFloat(mapCfgZoom.zoomFlyEaseLinearity) || 0.25);
    let wheelZoomDebounce = null;
    let wheelZoomAccum = 0;
    const wheelZoomContainer = this.map.getContainer();
    wheelZoomContainer.addEventListener('wheel', (e) => {
      if (!this._wheelZoomAllowed) return;
      e.preventDefault();
      e.stopPropagation();
      const wheelPxPerLevel = typeof mapCfgZoom.wheelPxPerZoomLevel === 'number' ? mapCfgZoom.wheelPxPerZoomLevel : wheelPx;
      wheelZoomAccum += -e.deltaY / wheelPxPerLevel;
      if (wheelZoomDebounce) clearTimeout(wheelZoomDebounce);
      wheelZoomDebounce = setTimeout(() => {
        wheelZoomDebounce = null;
        const map = this.map;
        const newZoom = map.getZoom() + wheelZoomAccum;
        wheelZoomAccum = 0;
        const snapped = Math.round(newZoom / zoomSnap) * zoomSnap;
        const clamped = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), snapped));
        try {
          const c = map.getCenter();
          map.flyTo(c, clamped, { duration: zoomFlyDuration, easeLinearity: zoomFlyEase });
          this._scheduleViewportSyncAfterMapAnimation(map, zoomFlyDuration);
        } catch (_) {
          try {
            map.setZoomAround(map.getCenter(), clamped, { animate: false });
          } catch (_) {}
          try {
            this.bumpMapViewportSync();
          } catch (_) {}
        }
      }, 50);
    }, { passive: false, capture: true });

    // Pinch zoom (touch): live zoom via setZoomAround; on release snap zoom with setZoomAround — not flyTo,
    // because flyTo(latlng, zoom) re-centers on that latlng and feels like a stray pan after pinch.
    this._pinchZoomAllowed = true;
    this.map.touchZoom.disable();
    const touchZoomHandler = this.map.touchZoom;
    touchZoomHandler.enable = () => { this._pinchZoomAllowed = true; };
    touchZoomHandler.disable = () => {
      this._pinchZoomAllowed = false;
      this._pinchActive = false;
      this._pinchPanMode = false;
      this._pinchPanLastMid = null;
    };
    this._pinchActive = false;
    this._pinchPanMode = false;
    this._pinchPanLastMid = null;
    this._pinchMid0 = null;
    this._pinchD0 = 0;
    this._pinchZ0 = 0;
    this._pinchLatLng = null;
    const pinchDistance = (t0, t1) => {
      const dx = t0.clientX - t1.clientX;
      const dy = t0.clientY - t1.clientY;
      return Math.hypot(dx, dy);
    };
    const pinchMidContainerPoint = (t0, t1, containerEl) => {
      const rect = containerEl.getBoundingClientRect();
      return L.point(
        (t0.clientX + t1.clientX) / 2 - rect.left,
        (t0.clientY + t1.clientY) / 2 - rect.top
      );
    };
    const onPinchStart = (e) => {
      if (!this._pinchZoomAllowed || e.touches.length !== 2) return;
      const map = this.map;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      this._pinchD0 = pinchDistance(t0, t1);
      if (this._pinchD0 < 8) return;
      this._pinchPanMode = false;
      this._pinchPanLastMid = null;
      this._pinchMid0 = pinchMidContainerPoint(t0, t1, wheelZoomContainer);
      this._pinchActive = true;
      this._pinchZ0 = map.getZoom();
      const cp = pinchMidContainerPoint(t0, t1, wheelZoomContainer);
      this._pinchLatLng = map.containerPointToLatLng(cp);
    };
    const pinchSyncGl = () => {
      try {
        this.bumpMapViewportSync();
      } catch (_) {}
      try {
        const gl = this._getActiveVectorMap();
        if (gl && typeof gl.triggerRepaint === 'function') gl.triggerRepaint();
      } catch (_) {}
      requestAnimationFrame(() => {
        try {
          this.bumpMapViewportSync();
        } catch (_) {}
        try {
          const gl = this._getActiveVectorMap();
          if (gl && typeof gl.triggerRepaint === 'function') gl.triggerRepaint();
        } catch (_) {}
      });
    };
    const onPinchMove = (e) => {
      if (!this._pinchZoomAllowed || !e.touches || e.touches.length < 2) return;

      // Two-finger slide (constant spacing): Leaflet has no native two-finger pan when touchZoom is custom.
      if (this._pinchPanMode) {
        e.preventDefault();
        const map = this.map;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const midCur = pinchMidContainerPoint(t0, t1, wheelZoomContainer);
        const last = this._pinchPanLastMid;
        if (last) {
          const dx = midCur.x - last.x;
          const dy = midCur.y - last.y;
          if (dx * dx + dy * dy > 0.25) {
            map.panBy(L.point(dx, dy), { animate: false });
          }
        }
        this._pinchPanLastMid = midCur;
        return;
      }

      if (!this._pinchActive) return;

      const map = this.map;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const d = pinchDistance(t0, t1);
      const midCur = pinchMidContainerPoint(t0, t1, wheelZoomContainer);
      if (this._pinchD0 < 1 || !this._pinchMid0) return;

      const scaleDelta = Math.abs(Math.log2((d / this._pinchD0) || 1));
      const midMove = Math.hypot(midCur.x - this._pinchMid0.x, midCur.y - this._pinchMid0.y);

      // Midpoint moves a lot but finger spacing barely changes → pan, not pinch.
      if (scaleDelta < 0.028 && midMove > 12) {
        this._pinchActive = false;
        this._pinchPanMode = true;
        this._pinchPanLastMid = L.point(this._pinchMid0.x, this._pinchMid0.y);
        e.preventDefault();
        map.panBy(L.point(midCur.x - this._pinchPanLastMid.x, midCur.y - this._pinchPanLastMid.y), { animate: false });
        this._pinchPanLastMid = midCur;
        return;
      }

      // Pinch-zoom: only block browser scroll when spacing is actually changing (avoids killing 2-finger pan).
      if (scaleDelta < 0.014) return;

      e.preventDefault();
      const z = this._pinchZ0 + Math.log2(d / this._pinchD0);
      const clamped = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
      map.setZoomAround(this._pinchLatLng, clamped, { animate: false });
    };
    const onPinchEnd = (e) => {
      if (e && e.touches && e.touches.length >= 2) return;

      if (this._pinchPanMode) {
        this._pinchPanMode = false;
        this._pinchPanLastMid = null;
        this._pinchMid0 = null;
        pinchSyncGl();
        return;
      }

      if (!this._pinchActive) return;
      this._pinchActive = false;
      this._pinchMid0 = null;
      const map = this.map;
      const z = map.getZoom();
      const snapped = Math.round(z / zoomSnap) * zoomSnap;
      const clamped = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), snapped));
      const anchor = this._pinchLatLng;
      this._pinchLatLng = null;
      if (anchor && Math.abs(clamped - z) > 1e-5) {
        map.setZoomAround(anchor, clamped, { animate: false });
      }
      pinchSyncGl();
    };
    wheelZoomContainer.addEventListener('touchstart', onPinchStart, { passive: true, capture: true });
    wheelZoomContainer.addEventListener('touchmove', onPinchMove, { passive: false, capture: true });
    wheelZoomContainer.addEventListener('touchend', onPinchEnd, { passive: true, capture: true });
    wheelZoomContainer.addEventListener('touchcancel', onPinchEnd, { passive: true, capture: true });

    // Custom fullscreen implementation will be added separately

    // ── Base tile layer ───────────────────────────────────────────────────
    const showBorders  = window.TOUCH_CONFIG?.map?.showBorders  ?? true;
    const cityLabels   = window.TOUCH_CONFIG?.map?.cityLabels   ?? 'capitals';

    // ── Apply label colours from config as CSS custom properties ─────────────
    // Edit window.TOUCH_CONFIG.mapLabels in config.js to change colours.
    const labelCfg = window.TOUCH_CONFIG?.mapLabels ?? {};
    const root = document.documentElement;
    root.style.setProperty('--label-country-color',     labelCfg.countryColor ?? '#7ed6ff');
    root.style.setProperty('--label-capital-color',     labelCfg.capitalColor ?? '#000000');

    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const chCfg = window.TOUCH_CONFIG?.countryHighlights || {};
    const basemapEngine = MapCore.getEffectiveBasemapProvider();
    const preferVector = basemapEngine === 'mapbox';
    const useEsri = basemapEngine === 'esri';
    const canUseGL = !!(window.L && (window.L.mapboxGL || window.L.MapboxGL));
    const token = chCfg.mapboxToken || '';
    const startupVector = resolveStartupVectorStyleAndMeta(chCfg);
    const vectorStyleForInit = startupVector.styleUrl;
    const canInitVector = !!(preferVector && canUseGL && token && vectorStyleForInit);
    const tileURL = '/tiles/dark/{z}/{x}/{y}';

    const tileOpts = {
      maxZoom: 18,
      attribution: false,

      // Keep this moderate. Very large buffers can increase memory / decode churn.
      keepBuffer: 4,

      // Keep updates responsive while zooming, but avoid request storms.
      updateWhenZooming: true,
      updateWhenIdle: true,
      updateInterval: 180,

      // Prevent visual fade/pop softness
      opacity: 1,
      crossOrigin: false
    };

    this._glLayer = null;
    if (canInitVector) {
      const glOpts = MapCore.buildMapboxGLLayerOptions(vectorStyleForInit, token);
      this._glLayer = L.mapboxGL(glOpts).addTo(this.map);
      this._glLayer.getMapboxMap().on('load', () => {
        MapCore.applyMapboxProjectionToMap(this._glLayer.getMapboxMap());
        try {
          document.body.classList.toggle('touch-mapbox-globe', MapCore.getPreferredMapboxProjection() === 'globe');
        } catch (_) {}
        this._glLayer.getMapboxMap().resize();
        const ch = window.countryHighlight;
        const show = !!this._landBordersVisible;
        const cfg = this._getLandBordersLayersConfig();
        const useBoundariesTileset = this._getLandBordersUseBoundariesTileset();

        if (useBoundariesTileset) {
          if (typeof this._setMapboxAdminBoundaryVisibility === 'function') {
            this._setMapboxAdminBoundaryVisibility(false);
          }
          if (ch && typeof ch.setAdminBoundariesOverlayVisibility === 'function') {
            ch.setAdminBoundariesOverlayVisibility(show && cfg.includes('admin0'), show && cfg.includes('admin1'));
          }
          if (ch && typeof ch.setAdminBoundariesOverlayStyle === 'function' && typeof ch.getBorderCoastlineColor === 'function') {
            ch.setAdminBoundariesOverlayStyle(ch.getBorderCoastlineColor(), ch.getLandBorderThickness());
          }
          if (ch && typeof ch.setCountryBorderVisibility === 'function') {
            ch.setCountryBorderVisibility(!!(show && cfg.includes('country')));
          }
        } else {
          if (typeof this._reconcileVectorLandBorderLayers === 'function') {
            this._reconcileVectorLandBorderLayers(show);
          } else if (typeof this._setMapboxAdminBoundaryVisibility === 'function') {
            this._setMapboxAdminBoundaryVisibility(show);
            const useCountry = typeof this._getLandBordersCountryOverlayVisible === 'function'
              ? this._getLandBordersCountryOverlayVisible(show)
              : (show && cfg.includes('country'));
            if (ch && typeof ch.setCountryBorderVisibility === 'function') {
              ch.setCountryBorderVisibility(!!useCountry);
            }
          }
          if (show && typeof this._setMapboxAdminBoundaryStyle === 'function' && ch) {
            if (typeof ch.getBorderCoastlineColor === 'function' && typeof ch.getLandBorderThickness === 'function') {
              this._setMapboxAdminBoundaryStyle(ch.getBorderCoastlineColor(), ch.getLandBorderThickness());
            }
          }
        }
        if (typeof this.setupVectorTiltAfterGLLoad === 'function') this.setupVectorTiltAfterGLLoad();
        // One coalesced sync pass (avoids many resizes canceling in-flight Mapbox tiles).
        if (typeof this.scheduleMapViewportSyncPasses === 'function') this.scheduleMapViewportSyncPasses();
      });
      this.tileLayer = this._glLayer;
      document.body.setAttribute('data-basemap-source', startupVector.usedLocalVector ? 'local-vector' : 'mapbox-vector');
    } else if (useEsri) {
      const persistedBm = typeof window.TOUCH_getPersistedDefaultBasemapType === 'function'
        ? window.TOUCH_getPersistedDefaultBasemapType()
        : 'basemap';
      const mbKey = MapCore.persistedBasemapTypeToMbBaseKey(persistedBm);
      const esriUrl = MapCore.getEsriBasemapTileUrlForMbKey(mbKey);
      const esriExtra = MapCore.getEsriTileLayerExtraOptions(this.map.getMaxZoom());
      this.tileLayer = L.tileLayer(esriUrl, { ...tileOpts, ...esriExtra, attribution: false }).addTo(this.map);
      this._bindTileLayerEvents(this.tileLayer);
      document.body.setAttribute('data-basemap-source', 'esri-raster');
    } else {
      this.tileLayer = L.tileLayer(tileURL, tileOpts).addTo(this.map);
      this._bindTileLayerEvents(this.tileLayer);
      document.body.setAttribute('data-basemap-source', 'raster');
    }

    const mapEl = document.getElementById('map');
    if (mapEl) {
      mapEl.classList.remove('map-basemap-dark', 'map-basemap-satellite', 'map-basemap-light', 'map-basemap-basemap');
      if (canInitVector && startupVector.mapClassSatellite) {
        mapEl.classList.add('map-basemap-satellite');
      } else if (canInitVector && startupVector.styleUrl && startupVector.styleUrl.indexOf('mapbox://styles/mapbox/dark-v11') === 0) {
        mapEl.classList.add('map-basemap-dark');
      } else if (canInitVector && startupVector.styleUrl && startupVector.styleUrl.indexOf('mapbox://styles/mapbox/light-v11') === 0) {
        mapEl.classList.add('map-basemap-light');
      } else if (useEsri) {
        mapEl.classList.add('map-basemap-basemap');
      } else {
        mapEl.classList.add('map-basemap-basemap');
      }
    }

    // Pane for water overlay (sea tint): draw sea tint on ocean only. zIndex below land so land can mask.
    if (!this.map.getPane('waterOverlay')) {
      const waterPane = this.map.createPane('waterOverlay');
      waterPane.style.zIndex = 248;
    }
    // Pane for land tint overlay. When sea tint is on and land tint 0, land is drawn above water
    // so it masks any ocean-polygon bleed onto coastlines (raster path).
    if (!this.map.getPane('landOverlay')) {
      const landPane = this.map.createPane('landOverlay');
      landPane.style.zIndex = 250;
      landPane.style.pointerEvents = 'none';
    }
    this._landOverlayPaneZDefault = 250;
    this._landOverlayPaneZMask = 2000; // well above map content so land mask is always on top of Mapbox canvas
    this.waterOverlayLayer = null;
    this.landOverlayLayer = null;
    this._newsStyleActive = false;

    // Tint overlays no longer used (tint functionality removed)

    // ── Reference overlay ─────────────────────────────────────────────────
    this.referenceLayer = null;
    if (showBorders && cityLabels === 'all') {
      this.referenceLayer = L.tileLayer(
        '/tiles/ref/{z}/{x}/{y}',
        {
          maxZoom: 18,
          attribution: false,
          opacity: 0.7,
          keepBuffer: 2,
          updateWhenZooming: true,
          updateWhenIdle: true,
          updateInterval: 180
        }
      ).addTo(this.map);
    }

    // ── GeoJSON borders & city labels ─────────────────────────────────────
    this._showCountryLabels      = false;
    this._showSeaLabels          = false;
    this._showCapitals           = false;
    this._showOtherCities        = false;
    this._visibleCountryRegions  = null;
    this._visibleCountryNames    = null;
    this._visibleCityNames       = null;
    this._iso3ToRegionIds        = {};
    this._labelMarkersFadeInMode = false;
    this._LABEL_FADE_MS          = 320;  // fade in/out for country, city, capital, and custom map labels (zoom threshold + preset)

    // Sea labels pane
    if (!this.map.getPane('seaLabels')) {
      const seaPane = this.map.createPane('seaLabels');
      seaPane.style.zIndex = 280;
      seaPane.style.pointerEvents = 'none';
      seaPane.style.overflow = 'visible';
    }

    // Land borders & coastlines are loaded lazily on first toggle
    this._cityLabelsMode = 'all';
    this._loadCountryLabels();
    this._loadSeaLabels();
    if (cityLabels !== false) this._loadCityLabels('all');
    const i18n = window.TOUCH_I18N;
    if (i18n && typeof i18n.onChange === 'function') {
      i18n.onChange(() => this.setLanguage(i18n.getMapLang ? i18n.getMapLang() : i18n.getLang()));
    }

    // ── Map dots renderer ────────────────────────────────────────────────
    if (window.mapDots) {
      window.mapDots.initialize(this.map);
    }

    // ── Layers panel ─────────────────────────────────────────────────────
    if (window.layersPanel) {
      window.layersPanel.initialize();
    }

    // ── Country highlight + base-map switcher ────────────────────────────
    if (window.countryHighlight) {
      // Match persisted basemap so bootstrap switchBasemap() no-ops when the layer is already correct.
      const persistedBm = typeof window.TOUCH_getPersistedDefaultBasemapType === 'function'
        ? window.TOUCH_getPersistedDefaultBasemapType()
        : 'basemap';
      window.countryHighlight._currentBase = MapCore.persistedBasemapTypeToMbBaseKey(persistedBm);
      window.countryHighlight._lineColor = '#ffffff';
      window.countryHighlight.initialize(this.map);
    }

    // ── Custom map labels (global, same for all presets; configured on Start tab) ─
    if (!this.map.getPane('customLabels')) {
      const customLabelsPane = this.map.createPane('customLabels');
      customLabelsPane.style.zIndex = 280;
    }
    this._customLabelsData = [];
    this._customLabelStyle = { fillColor: '#ffffff', textColor: '#1565C0', fontSize: 14, showPill: true, pillPadding: '2 10' };
    /** When false, custom labels are hidden on map regardless of zoom (BASEMAP toggle). */
    this._customLabelsGloballyVisible = true;
    /** Last zoom band (>= minZoomForLabels): drives fade in/out when crossing threshold like country/city labels. */
    this._customLabelsWereVisibleByZoom = false;
    this._customLabelsLayer = L.layerGroup();
    this._customLabelsLayer.addTo(this.map);

    // Setup event handlers
    this.setupEventHandlers();

    // First paint often uses stale container metrics (100dvh, fonts, chrome). Re-sync so Mapbox’s canvas
    // matches device pixels — otherwise satellite/vector looks soft until a manual resize/pan.
    this.scheduleMapViewportSyncPasses();
    this.addZoomControl();

    window.logger && window.logger.log('✨ Map initialized successfully', 'system');
  }

  /**
   * Leaflet size + Mapbox GL resize (vector). Safe to call anytime the #map box may have changed.
   */
  bumpMapViewportSync() {
    try {
      if (this.map) this.map.invalidateSize({ animate: false });
    } catch (_) {}
    try {
      if (this._glLayer && typeof this._glLayer.getMapboxMap === 'function') {
        const gl = this._glLayer.getMapboxMap();
        if (gl && typeof gl.resize === 'function') gl.resize();
      }
    } catch (_) {}
  }

  /**
   * mapbox-gl-leaflet: instant Leaflet zoom + `zoomAnimation: false` used to skip GL `_update` while
   * `_zooming` (blank basemap). Library `_update` is patched too; this clears stuck flags and runs `_zoomEnd`.
   */
  _repairMapboxGlLeafletAfterInstantZoom() {
    const layer = this._glLayer;
    if (!layer || !this.map) return;
    try {
      if (layer._zooming) layer._zooming = false;
    } catch (_) {}
    try {
      if (typeof layer._zoomEnd === 'function') layer._zoomEnd();
    } catch (_) {
      try {
        if (typeof layer._update === 'function') layer._update();
      } catch (_) {}
    }
  }

  /**
   * After flyTo / animated zoom, mapbox-gl-leaflet often needs an explicit resize + repaint or tiles stay
   * blank until the user pans. Esri/raster only benefits from invalidateSize (cheap).
   * @param {L.Map} map
   * @param {number} durationSec Leaflet flyTo duration in seconds (used for timeout fallback).
   */
  _scheduleViewportSyncAfterMapAnimation(map, durationSec = 0.8) {
    if (!map) return;
    const dur = Math.max(0.15, Math.min(15, Number(durationSec) || 0.8));
    const ms = Math.round(dur * 1000) + 280;
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer != null) {
        try {
          clearTimeout(timer);
        } catch (_) {}
        timer = null;
      }
      try {
        map.off('moveend', onMoveEnd);
      } catch (_) {}
      try {
        this.bumpMapViewportSync();
      } catch (_) {}
      try {
        const gl = this._getActiveVectorMap();
        if (gl && typeof gl.triggerRepaint === 'function') gl.triggerRepaint();
      } catch (_) {}
    };
    const onMoveEnd = () => finish();
    try {
      timer = setTimeout(() => finish(), ms);
      map.once('moveend', onMoveEnd);
    } catch (_) {
      finish();
    }
  }

  /**
   * Re-sync Leaflet + Mapbox GL after layout settles. Coalesced: many rapid resizes invalidate in-flight
   * vector/DEM tile requests and the map can stay black or “loading” for a long time.
   */
  scheduleMapViewportSyncPasses() {
    if (this._viewportSyncTimer != null) {
      clearTimeout(this._viewportSyncTimer);
      this._viewportSyncTimer = null;
    }
    this._viewportSyncGen = (this._viewportSyncGen || 0) + 1;
    const gen = this._viewportSyncGen;
    this.bumpMapViewportSync();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (gen !== this._viewportSyncGen) return;
        this.bumpMapViewportSync();
      });
    });
    this._viewportSyncTimer = setTimeout(() => {
      this._viewportSyncTimer = null;
      if (gen !== this._viewportSyncGen) return;
      this.bumpMapViewportSync();
      try {
        if (this._glLayer && typeof this._glLayer.getMapboxMap === 'function') {
          const gl = this._glLayer.getMapboxMap();
          if (gl && typeof gl.triggerRepaint === 'function') gl.triggerRepaint();
        }
      } catch (_) {}
    }, 200);
  }

  /** Re-read touch_basemap_settings and apply projection to the active Mapbox map (and body class). */
  applyStoredMapboxProjection() {
    const wantGlobe = MapCore.getPreferredMapboxProjection() === 'globe';
    try {
      document.body.classList.toggle('touch-mapbox-globe', wantGlobe);
    } catch (_) {}
    const glMap = this._glLayer && typeof this._glLayer.getMapboxMap === 'function' ? this._glLayer.getMapboxMap() : null;
    if (glMap) {
      MapCore.applyMapboxProjectionToMap(glMap);
      try { glMap.resize(); } catch (_) {}
      try {
        if (typeof this._reloadBasemapLabelsAfterProjectionChange === 'function') {
          this._reloadBasemapLabelsAfterProjectionChange();
        }
      } catch (_) {}
      this.scheduleMapViewportSyncPasses();
    }
    const cb = document.getElementById('scene-mapbox-globe-cb');
    if (cb && cb.checked !== wantGlobe) cb.checked = wantGlobe;
  }

  /** Sync checkbox, persist via app basemap settings, apply projection (Mapbox vector only). */
  setMapboxGlobeEnabled(enabled) {
    const cb = document.getElementById('scene-mapbox-globe-cb');
    if (cb) cb.checked = !!enabled;
    const app = window.app || window._appInstance;
    if (app && typeof app._saveBasemapSettings === 'function') app._saveBasemapSettings();
    this.applyStoredMapboxProjection();
  }

  /** Recreate basemap HTML labels so Mapbox-marker vs Leaflet+nudge matches mercator vs globe (no duplicate markers). */
  _reloadBasemapLabelsAfterProjectionChange() {
    if (!this.map) return;
    try {
      if (typeof this._loadCountryLabels === 'function') this._loadCountryLabels();
    } catch (_) {}
    try {
      const mode = this._cityLabelsMode || 'capitals';
      if (typeof this._loadCityLabels === 'function') this._loadCityLabels(mode);
    } catch (_) {}
    try {
      const data = typeof this.getCustomLabels === 'function' ? this.getCustomLabels() : [];
      if (Array.isArray(data) && data.length && typeof this.setCustomLabels === 'function') {
        this.setCustomLabels(data);
      }
    } catch (_) {}
    try {
      const ch = window.countryHighlight;
      if (ch && ch._fillLabelMarkers && typeof ch._syncFilledCountryLabelsLayer === 'function') {
        Object.keys(ch._fillLabelMarkers).forEach((iso2) => {
          const m = ch._fillLabelMarkers[iso2];
          if (m && ch._fillLabelLayer && ch._fillLabelLayer.hasLayer(m)) {
            try { ch._fillLabelLayer.removeLayer(m); } catch (_) {}
          }
          delete ch._fillLabelMarkers[iso2];
        });
        ch._syncFilledCountryLabelsLayer();
      }
    } catch (_) {}
  }

  _bindTileLayerEvents(layer) {
    if (!layer) return;

    // Light retry only once.
    // Let the proxy deal with retries / queueing / cache.
    layer.on('tileerror', (e) => {
      const img = e.tile;
      const retries = parseInt(img.dataset.retries || '0', 10);
      if (retries >= 1) return;

      img.dataset.retries = '1';
      const base = img.src.split('?')[0];

      setTimeout(() => {
        img.src = `${base}?r=${Date.now()}`;
      }, 350 + Math.floor(Math.random() * 200));
    });

    // Remove per-tile opacity flicker if browser/Leaflet applies it
    layer.on('tileloadstart', (e) => {
      if (e.tile && e.tile.style) {
        e.tile.style.transition = 'none';
        e.tile.style.opacity = '1';
      }
    });

    layer.on('tileload', (e) => {
      if (e.tile && e.tile.style) {
        e.tile.style.transition = 'none';
        e.tile.style.opacity = '1';
      }
    });
  }

  runWithBasemapFade(callback) {
    const mapEl = document.getElementById('map');
    if (!mapEl) {
      if (typeof callback === 'function') callback();
      return Promise.resolve();
    }

    this._basemapFadeToken = (this._basemapFadeToken || 0) + 1;
    const token = this._basemapFadeToken;
    const FADE_OUT_MS = 220;

    // Short delay before swap so style change feels smoother; actual crossfade runs in country-highlight.
    return new Promise((resolve) => {
      setTimeout(() => {
        if (token !== this._basemapFadeToken) return resolve();
        try {
          if (typeof callback === 'function') callback();
        } finally {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (token !== this._basemapFadeToken) return resolve();
              resolve();
            });
          });
        }
      }, FADE_OUT_MS);
    });
  }

  setTileLayerWithFade(newTileLayer) {
    return this.runWithBasemapFade(() => {
      // Never `tileLayer.off()` here: Leaflet uses a `remove` listener to `map.off(getEvents())`;
      // clearing all listeners leaves stale `zoom` handlers → _resetView after _map is null.
      if (this.tileLayer && this.map.hasLayer(this.tileLayer)) {
        this.map.removeLayer(this.tileLayer);
      }
      this.tileLayer = newTileLayer;
      if (newTileLayer) {
        this._bindTileLayerEvents(newTileLayer);
        this.map.addLayer(newTileLayer);
      }
    });
  }

  setupEventHandlers() {
    // Disable default double-click zoom for better touch experience
    this.map.doubleClickZoom.disable();

    // Enhanced smooth zoom animations (match zoomSnap for consistent feel)
    this.map.options.zoomAnimation = true;
    this.map.options.zoomAnimationThreshold = 0.5;
    this.map.options.fadeAnimation = false;
    this.map.options.markerZoomAnimation = false;

    // Smooth panning with gradual deceleration (video-like feel)
    this.map.options.inertia = true;
    this.map.options.inertiaDeceleration = 2000;
    this.map.options.inertiaMaxSpeed = 1800;
    this.map.options.worldCopyJump = false;

    // Remove fade classes if Leaflet applies them
    const container = this.map.getContainer();
    if (container) {
      container.classList.remove('leaflet-fade-anim');
    }

    // Clean up tile transition styling after zooms
    this.map.on('zoomstart', () => {
      try {
        const mapEl = this.map && this.map.getContainer ? this.map.getContainer() : null;
        if (mapEl) mapEl.classList.add('map-zooming');
      } catch (_) {}
      const pane = this.map.getPane('tilePane');
      if (!pane) return;
      const tiles = pane.querySelectorAll('.leaflet-tile');
      tiles.forEach((t) => {
        t.style.transition = 'none';
        t.style.opacity = '1';
      });
    });

    this.map.on('zoomend moveend', () => {
      try {
        const mapEl = this.map && this.map.getContainer ? this.map.getContainer() : null;
        if (mapEl) mapEl.classList.remove('map-zooming');
      } catch (_) {}
      const pane = this.map.getPane('tilePane');
      if (!pane) return;
      const tiles = pane.querySelectorAll('.leaflet-tile');
      tiles.forEach((t) => {
        t.style.transition = 'none';
        t.style.opacity = '1';
      });
    });

    this.map.on('zoomend', () => {
      this._updateCustomLabelsLayerVisibility();
    });
  }

  // Helper function to identify animation objects
  isAnimationObject(obj) {
    if (!obj) return false;

    if (
      obj.distance !== undefined &&
      (obj.options && (obj.options.speed !== undefined || obj.options.markerIcon)) &&
      (obj.start || obj.stop || obj.pause)
    ) {
      return true;
    }

    if (obj.constructor && obj.constructor.name === 'TrackPlayer') {
      return true;
    }

    if (obj._animatedMarker || (obj.options && obj.options.autoStart !== undefined)) {
      return true;
    }

    if (obj._animationGroup) {
      return true;
    }

    if (
      obj.options &&
      obj.options.className &&
      (obj.options.className.includes('animation') ||
        obj.options.className.includes('path-anim'))
    ) {
      return true;
    }

    return false;
  }

  // Clear all drawings from map
  clearAllDrawings() {
    this.allDrawings.forEach((drawing, index) => {
      try {
        if (this.isAnimationObject(drawing)) {
          if (typeof drawing.stop === 'function') {
            drawing.stop();
          } else if (typeof drawing.pause === 'function') {
            drawing.pause();
          }

          if (drawing._marker && this.map.hasLayer(drawing._marker)) {
            this.map.removeLayer(drawing._marker);
          }
          if (drawing._polyline && this.map.hasLayer(drawing._polyline)) {
            this.map.removeLayer(drawing._polyline);
          }

          window.logger && window.logger.log(`🛑 Stopped and removed animation ${index + 1}`, 'animation');
        } else {
          if (this.map.hasLayer(drawing)) {
            this.map.removeLayer(drawing);
          }
        }
      } catch (error) {
        window.logger && window.logger.warn(`⚠️ Error removing drawing ${index}: ${error.message}`, 'system');
      }
    });

    this.allDrawings = [];
    window.logger && window.logger.log('🧹 All drawings cleared from map', 'system');
  }

  /**
   * Toolbar markers re-applied from saved scene JSON set `_touchLiveMarkerFromSceneRestore` (markers.js).
   * Undo skips those only; pins/lines added live during ON AIR stay on the undo stack.
   */
  _isUndoSkippedSceneRestoredToolbarMarker(drawing) {
    return !!(drawing && drawing._touchLiveMarkerFromSceneRestore);
  }

  /** Last index in allDrawings that generic Undo may remove; -1 if only scene-restored toolbar markers remain. */
  _lastUndoableDrawingIndexExcludingSceneRestoredToolbarMarkers() {
    for (let i = this.allDrawings.length - 1; i >= 0; i--) {
      if (!this._isUndoSkippedSceneRestoredToolbarMarker(this.allDrawings[i])) return i;
    }
    return -1;
  }

  // Enhanced undo functionality that respects animation and ruler groups
  undoLastDrawing() {
    if (this.allDrawings.length === 0) {
      window.logger && window.logger.log('📭 No drawings to undo', 'system');
      return false;
    }

    const idx = this._lastUndoableDrawingIndexExcludingSceneRestoredToolbarMarkers();
    if (idx < 0) {
      window.logger && window.logger.log('📭 Nothing to undo (only scene toolbar markers on stack)', 'system');
      return false;
    }
    const lastDrawing = this.allDrawings[idx];

    if (lastDrawing._animationGroup) {
      return this.undoAnimationGroup(lastDrawing._animationGroup);
    } else if (lastDrawing._rulerGroup) {
      return this.undoRulerGroup(lastDrawing._rulerGroup);
    } else {
      return this.undoSingleDrawing(lastDrawing);
    }
  }

  // Undo entire animation group (path line + marker + debug points)
  undoAnimationGroup(groupId) {
    window.logger && window.logger.log(`🔄 Undoing animation group: ${groupId}`, 'system');

    let undoCount = 0;

    for (let i = this.allDrawings.length - 1; i >= 0; i--) {
      const drawing = this.allDrawings[i];

      if (drawing._animationGroup === groupId) {
        try {
          if (this.isAnimationObject(drawing)) {
            if (typeof drawing.stop === 'function') {
              drawing.stop();
              window.logger && window.logger.log(`🛑 Stopped animation from group ${groupId}`, 'animation');
            }
          }

          if (this.map.hasLayer(drawing)) {
            this.map.removeLayer(drawing);
          }

          this.allDrawings.splice(i, 1);
          undoCount++;

          window.logger && window.logger.log(`🗑️ Removed item ${undoCount} from group ${groupId}`, 'system');
        } catch (error) {
          window.logger && window.logger.warn(`⚠️ Error undoing group item: ${error.message}`, 'system');
        }
      }
    }

    if (window.app && window.app.getAnimationSystem) {
      const animationSystem = window.app.getAnimationSystem();
      if (animationSystem && animationSystem.cleanupAnimationsForGroup) {
        animationSystem.cleanupAnimationsForGroup(groupId);
      }
      if (animationSystem && animationSystem.removeWaypointsForAnimationGroup) {
        animationSystem.removeWaypointsForAnimationGroup(groupId);
      }
    }

    if (undoCount > 0) {
      window.logger && window.logger.log(`✅ Undid animation group: ${undoCount} items removed`, 'system');
      return true;
    } else {
      window.logger && window.logger.warn(` No items found for group ${groupId}`, 'system');
      return false;
    }
  }

  // Undo entire ruler group (line + label + start marker + end marker)
  undoRulerGroup(groupId) {
    window.logger && window.logger.log(`📏 Undoing ruler group: ${groupId}`, 'system');

    let undoCount = 0;

    for (let i = this.allDrawings.length - 1; i >= 0; i--) {
      const drawing = this.allDrawings[i];

      if (drawing._rulerGroup === groupId) {
        try {
          if (this.map.hasLayer(drawing)) {
            this.map.removeLayer(drawing);
          }

          this.allDrawings.splice(i, 1);
          undoCount++;

          window.logger && window.logger.log(`📏 Removed ruler component ${undoCount} from group ${groupId}`, 'system');
        } catch (error) {
          window.logger && window.logger.warn(`⚠️ Error undoing ruler group item: ${error.message}`, 'system');
        }
      }
    }

    if (undoCount > 0) {
      window.logger && window.logger.log(`✅ Undid ruler group: ${undoCount} components removed`, 'system');
      return true;
    } else {
      window.logger && window.logger.warn(`⚠️ No items found for ruler group ${groupId}`, 'system');
      return false;
    }
  }

  // Undo single drawing item
  undoSingleDrawing(drawing) {
    try {
      if (this.isAnimationObject(drawing)) {
        if (typeof drawing.stop === 'function') {
          drawing.stop();
          window.logger && window.logger.log('🛑 Animation stopped during undo', 'animation');
        } else if (typeof drawing.pause === 'function') {
          drawing.pause();
        }

        if (drawing._marker && this.map.hasLayer(drawing._marker)) {
          this.map.removeLayer(drawing._marker);
        }
        if (drawing._polyline && this.map.hasLayer(drawing._polyline)) {
          this.map.removeLayer(drawing._polyline);
        }
      } else {
        if (this.map.hasLayer(drawing)) {
          this.map.removeLayer(drawing);
        }
      }

      const index = this.allDrawings.indexOf(drawing);
      if (index > -1) {
        this.allDrawings.splice(index, 1);
      }

      window.logger && window.logger.log('↶ Last drawing undone', 'system');
      return true;
    } catch (error) {
      window.logger && window.logger.error(`❌ Error during undo: ${error.message}`, 'system');
      return false;
    }
  }

  // Add drawing to tracked list
  addDrawing(drawing) {
    if (drawing) {
      this.allDrawings.push(drawing);
    }
  }

  // Get all drawings
  getAllDrawings() {
    return this.allDrawings;
  }

  /** Debounced write of center + zoom to localStorage (after pan/zoom settles). */
  _schedulePersistMapView() {
    const cfg = window.TOUCH_CONFIG?.map || {};
    if (cfg.persistLastMapView === false) return;
    if (!this.map) return;
    clearTimeout(this._mapViewPersistTimer);
    this._mapViewPersistTimer = setTimeout(() => {
      this._mapViewPersistTimer = null;
      if (!this.map) return;
      const c = this.map.getCenter();
      const z = this.map.getZoom();
      try {
        localStorage.setItem(MAP_VIEW_LS_KEY, JSON.stringify({
          lat: c.lat,
          lng: c.lng,
          zoom: z
        }));
      } catch (_) {}
    }, 450);
  }

  // Get map instance
  getMap() {
    return this.map;
  }

  /** Layer group used for custom labels (and story markers so both share same positioning). */
  getCustomLabelsLayer() {
    return this._customLabelsLayer || null;
  }

  // Utility methods for other modules
  addZoomControl() {
    this._refreshMapCornerDockControl();
  }

  _removeMapCornerDockControl() {
    if (this.map && this._mapCornerDockControl) {
      try {
        this.map.removeControl(this._mapCornerDockControl);
      } catch (_) {}
    }
    this._mapCornerDockControl = null;
  }

  /**
   * Rebuild bottom-left dock: always +/− zoom; adds ▲▼N when Mapbox GL is ready, free camera, and tilt is enabled.
   */
  _refreshMapCornerDockControl() {
    if (!this.map) return;
    this._removeMapCornerDockControl();

    const self = this;
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const tiltCfg = mapCfg.vectorTiltControl || {};

    let gl = null;
    try {
      if (this._glLayer && typeof this._glLayer.getMapboxMap === 'function') {
        gl = this._glLayer.getMapboxMap();
      }
    } catch (_) {}
    const hasGl = !!(gl && typeof gl.easeTo === 'function');
    const showTilt = hasGl && this.getMapCameraMode() !== 'graphics' && tiltCfg.enabled !== false;
    const maxPitch = Math.min(85, Math.max(0, Number(tiltCfg.maxPitch) || 60));
    const step = Math.max(1, Number(tiltCfg.stepDeg) || 12);

    const DockCtrl = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd() {
        const wrap = L.DomUtil.create('div', 'leaflet-control touch-map-corner-dock');
        const inner = L.DomUtil.create('div', 'touch-map-corner-dock__inner', wrap);
        L.DomEvent.disableClickPropagation(wrap);
        L.DomEvent.disableScrollPropagation(wrap);

        if (showTilt) {
          const tiltBar = L.DomUtil.create('div', 'leaflet-bar touch-vector-tilt-control', inner);
          const addTiltBtn = (html, title, fn) => {
            const a = L.DomUtil.create('a', '', tiltBar);
            a.href = '#';
            a.title = title;
            a.innerHTML = html;
            a.setAttribute('role', 'button');
            L.DomEvent.on(a, 'click', L.DomEvent.stopPropagation);
            L.DomEvent.on(a, 'mousedown', L.DomEvent.stopPropagation);
            L.DomEvent.on(a, 'click', (e) => {
              L.DomEvent.preventDefault(e);
              fn();
            });
          };
          addTiltBtn('▲', 'Tilt map', () => {
            const g = self._glLayer && self._glLayer.getMapboxMap();
            if (!g || typeof g.getPitch !== 'function' || typeof g.easeTo !== 'function') return;
            const p = g.getPitch();
            const b = typeof g.getBearing === 'function' ? g.getBearing() : 0;
            g.easeTo({
              center: g.getCenter(),
              zoom: g.getZoom(),
              bearing: b,
              pitch: Math.min(maxPitch, p + step),
              duration: 240,
              essential: true
            });
          });
          addTiltBtn('▼', 'Flatten map', () => {
            const g = self._glLayer && self._glLayer.getMapboxMap();
            if (!g || typeof g.getPitch !== 'function' || typeof g.easeTo !== 'function') return;
            const p = g.getPitch();
            const b = typeof g.getBearing === 'function' ? g.getBearing() : 0;
            g.easeTo({
              center: g.getCenter(),
              zoom: g.getZoom(),
              bearing: b,
              pitch: Math.max(0, p - step),
              duration: 240,
              essential: true
            });
          });
          addTiltBtn('N', 'Reset tilt and north', () => {
            const g = self._glLayer && self._glLayer.getMapboxMap();
            if (!g || typeof g.easeTo !== 'function') return;
            g.easeTo({
              center: g.getCenter(),
              zoom: g.getZoom(),
              bearing: 0,
              pitch: 0,
              duration: 320,
              essential: true
            });
          });
        }

        const zoomBar = L.DomUtil.create('div', 'leaflet-bar touch-map-corner-zoom', inner);
        const mkZoom = (label, sign, html) => {
          const a = L.DomUtil.create('a', '', zoomBar);
          a.href = '#';
          a.setAttribute('role', 'button');
          a.setAttribute('aria-label', label);
          a.innerHTML = html;
          L.DomEvent.disableClickPropagation(a);
          L.DomEvent.on(a, 'click', (ev) => {
            L.DomEvent.stop(ev);
            if (typeof self.applyStepZoomForButtons === 'function') self.applyStepZoomForButtons(sign);
          });
        };
        mkZoom('Zoom in', 1, '+');
        mkZoom('Zoom out', -1, '\u2212');
        return wrap;
      }
    });

    this._mapCornerDockControl = new DockCtrl({ position: 'bottomleft' }).addTo(this.map);
  }

  /**
   * Rebuild the merged corner dock from current GL / camera settings (kept for callers that used to remove the tilt-only control).
   */
  removeVectorTiltControl() {
    this._refreshMapCornerDockControl();
  }

  /**
   * Effective camera mode:
   * 1) Runtime override (setMapCameraMode) if set
   * 2) Else if syncMapCameraWithBroadcastMode: OFFLINE → graphics, ON AIR → free
   * 3) Else map.mapCameraMode from config
   */
  getMapCameraMode() {
    if (this._mapCameraModeOverride === 'graphics' || this._mapCameraModeOverride === 'free') {
      return this._mapCameraModeOverride;
    }
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    if (mapCfg.syncMapCameraWithBroadcastMode !== false) {
      const offline = typeof document !== 'undefined' && document.body
        && document.body.classList.contains('mode-offline');
      return offline ? 'graphics' : 'free';
    }
    const m = String(mapCfg.mapCameraMode || 'free').toLowerCase();
    return m === 'free' ? 'free' : 'graphics';
  }

  /** Re-apply tilt UI / flatten from current getMapCameraMode() (call after broadcast mode toggles). */
  syncCameraToBroadcastIfConfigured() {
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    if (mapCfg.syncMapCameraWithBroadcastMode === false) return;
    if (typeof this.setupVectorTiltAfterGLLoad === 'function') this.setupVectorTiltAfterGLLoad();
  }

  /**
   * Switch graphics vs free camera. Pass null to clear runtime override and use config default.
   */
  setMapCameraMode(mode) {
    if (mode == null || mode === '') {
      this._mapCameraModeOverride = null;
    } else {
      const m = String(mode).toLowerCase();
      this._mapCameraModeOverride = m === 'free' ? 'free' : 'graphics';
    }
    if (typeof this.setupVectorTiltAfterGLLoad === 'function') this.setupVectorTiltAfterGLLoad();
  }

  /**
   * Flatten Mapbox pitch (and optionally bearing). Used in graphics mode.
   */
  _flattenMapboxCameraForGraphics(opts) {
    if (!this._glLayer || typeof this._glLayer.getMapboxMap !== 'function') return;
    let gl;
    try { gl = this._glLayer.getMapboxMap(); } catch (_) { return; }
    if (!gl || typeof gl.easeTo !== 'function') return;
    try { gl.setMaxPitch(0); } catch (_) {}
    const dur = typeof opts?.duration === 'number' ? opts.duration : 260;
    const b = opts && opts.resetNorth ? 0 : (typeof gl.getBearing === 'function' ? gl.getBearing() : 0);
    try {
      gl.easeTo({
        center: gl.getCenter(),
        zoom: gl.getZoom(),
        pitch: 0,
        bearing: b,
        duration: dur,
        essential: true
      });
    } catch (_) {}
  }

  /**
   * Add/remove Mapbox raster-dem + setTerrain from config. Skips local-vector basemap (no Mapbox DEM fetch).
   * @param {*} [gl] Active Mapbox GL map from mapbox-gl-leaflet (optional if _glLayer is set).
   */
  _syncMapboxTerrainFromConfig(gl) {
    if (this._terrainDeferFallbackTimer) {
      clearTimeout(this._terrainDeferFallbackTimer);
      this._terrainDeferFallbackTimer = null;
    }
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const baseTerr = mapCfg.mapboxTerrain;
    const ov = this._sceneTerrainOverride;
    let terr;
    if (ov && typeof ov === 'object') {
      terr = Object.assign({}, baseTerr && typeof baseTerr === 'object' ? baseTerr : {}, ov);
    } else if (baseTerr && typeof baseTerr === 'object') {
      terr = Object.assign({}, baseTerr);
    } else {
      terr = baseTerr;
    }
    if (this._basemapTerrainUiEnabled !== undefined && (!ov || ov.enabled === undefined)) {
      if (!terr || typeof terr !== 'object') terr = {};
      terr.enabled = !!this._basemapTerrainUiEnabled;
    }
    if (!gl) {
      try { gl = this._glLayer && this._glLayer.getMapboxMap(); } catch (_) { return; }
    }
    if (!gl || typeof gl.setTerrain !== 'function') return;

    const basemapSrc = typeof document !== 'undefined' && document.body
      ? document.body.getAttribute('data-basemap-source')
      : '';
    const sourceId = terr && typeof terr.sourceId === 'string' && terr.sourceId.trim()
      ? terr.sourceId.trim()
      : 'touch-mapbox-dem';

    const stripTerrain = (removeSource) => {
      try { gl.setTerrain(null); } catch (_) {}
      if (removeSource) {
        try {
          if (gl.getSource(sourceId)) gl.removeSource(sourceId);
        } catch (_) {}
      }
    };

    if (basemapSrc === 'local-vector' || !terr || typeof terr !== 'object' || terr.enabled === false) {
      stripTerrain(true);
      return;
    }
    // Scene OFFLINE (body.mode-offline) uses graphics camera: DEM off for flat 2D alignment unless
    // mapboxTerrain.keepTerrainInGraphicsMode is true.
    const keepInGraphics = terr.keepTerrainInGraphicsMode === true;
    if (this.getMapCameraMode() === 'graphics' && !keepInGraphics) {
      if (!window.__touchTerrainGraphicsHintLogged && terr.enabled !== false) {
        window.__touchTerrainGraphicsHintLogged = true;
        try {
          console.info(
            '[map-core] mapboxTerrain: DEM is off while Scene panel / OFFLINE (graphics camera). ' +
            'Close the Scene panel to go ON AIR, or set mapboxTerrain.keepTerrainInGraphicsMode: true. ' +
            'Relief also needs tilt (▲) — flat top-down view hides 3D.'
          );
        } catch (_) {}
      }
      stripTerrain(false);
      return;
    }

    const url = (terr.url || 'mapbox://mapbox.mapbox-terrain-dem-v1').trim();
    const exaggeration = Math.max(0, Math.min(1000, Number(terr.exaggeration) || 1));
    const tileSize = Number(terr.tileSize) === 256 ? 256 : 512;
    const mz = Number(terr.maxzoom);
    const maxzoom = Number.isFinite(mz) ? Math.min(22, Math.max(0, mz)) : 14;
    const encRaw = terr.encoding != null ? String(terr.encoding).trim().toLowerCase() : '';
    const encoding = encRaw === 'terrarium' ? 'terrarium' : 'mapbox';

    const demSpec = {
      type: 'raster-dem',
      url,
      tileSize,
      maxzoom,
      encoding
    };

    const shouldStillHaveTerrain = () => {
      const k = typeof document !== 'undefined' && document.body
        ? document.body.getAttribute('data-basemap-source')
        : '';
      if (k === 'local-vector' || !terr || terr.enabled === false) return false;
      if (this.getMapCameraMode() === 'graphics' && terr.keepTerrainInGraphicsMode !== true) return false;
      return true;
    };

    const apply = () => {
      try {
        if (!gl.getSource(sourceId)) {
          gl.addSource(sourceId, demSpec);
        }
        gl.setTerrain({ source: sourceId, exaggeration });
      } catch (e) {
        console.warn('[map-core] mapboxTerrain:', e && e.message ? e.message : e);
      }
    };

    const reinforceAfterIdle = () => {
      try {
        gl.once('idle', () => {
          try {
            if (!shouldStillHaveTerrain()) return;
            if (!gl.getSource(sourceId)) return;
            const cur = gl.getTerrain && gl.getTerrain();
            // apply() already set terrain; repeating setTerrain here invalidates a lot of tile work.
            if (cur && String(cur.source || '') === String(sourceId)) return;
            gl.setTerrain({ source: sourceId, exaggeration });
          } catch (_) {}
        });
      } catch (_) {}
    };

    const runApply = () => {
      if (this._terrainDeferFallbackTimer) {
        clearTimeout(this._terrainDeferFallbackTimer);
        this._terrainDeferFallbackTimer = null;
      }
      apply();
      reinforceAfterIdle();
    };

    const deferIdle = terr.deferApplyUntilIdle !== false;
    const scheduleTerrainDeferFallback = () => {
      if (!deferIdle) return;
      this._terrainDeferFallbackTimer = setTimeout(() => {
        this._terrainDeferFallbackTimer = null;
        try {
          if (!shouldStillHaveTerrain()) return;
          let has = false;
          try {
            const t = gl.getTerrain && gl.getTerrain();
            has = !!(t && t.source);
          } catch (_) {}
          if (has) return;
          runApply();
        } catch (_) {}
      }, 4500);
    };
    const queueTerrainApply = () => {
      if (!deferIdle) {
        runApply();
        return;
      }
      try {
        gl.once('idle', () => {
          if (!shouldStillHaveTerrain()) return;
          runApply();
        });
        scheduleTerrainDeferFallback();
      } catch (_) {
        runApply();
      }
    };

    if (typeof gl.isStyleLoaded === 'function' && gl.isStyleLoaded()) {
      queueTerrainApply();
    } else {
      gl.once('load', () => {
        if (!deferIdle) {
          runApply();
          return;
        }
        try {
          gl.once('idle', () => {
            if (!shouldStillHaveTerrain()) return;
            runApply();
          });
          scheduleTerrainDeferFallback();
        } catch (_) {
          runApply();
        }
      });
      setTimeout(() => {
        try {
          if (typeof gl.isStyleLoaded === 'function' && gl.isStyleLoaded()) queueTerrainApply();
        } catch (_) {}
      }, 0);
    }
  }

  /**
   * BASEMAP panel: turn Mapbox raster-DEM terrain on/off. When `enabled` is undefined, clears the UI override
   * so only config + scene `terrain.enabled` apply. Story JSON still wins if it sets `terrain.enabled`.
   * @param {boolean | undefined} enabled
   */
  setBasemapTerrainUiEnabled(enabled) {
    this._basemapTerrainUiEnabled = enabled === undefined ? undefined : !!enabled;
    try {
      this._syncMapboxTerrainFromConfig();
    } catch (_) {}
  }

  /** Active Mapbox GL map when vector basemap is mounted (read-only for callers). */
  getMapboxGlMap() {
    return this._getActiveVectorMap();
  }

  /**
   * Warm Mapbox tile cache for a target view before a long flyTo (reduces gray gaps during motion).
   * Instantly moves Leaflet+GL to (lat,lng,z), waits for GL `idle`, then restores the previous view.
   * No-op without a vector Mapbox layer or when prefetch is disabled in config.
   */
  async prefetchMapViewForTiles(lat, lng, zoom) {
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    if (mapCfg.prefetchTilesBeforePresetFly === false) return;
    const timeoutMs = Number(mapCfg.prefetchTilesBeforePresetFlyTimeoutMs);
    const maxWait = Number.isFinite(timeoutMs) && timeoutMs >= 500 ? timeoutMs : 6500;
    const map = this.map;
    const gl = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
    if (!map || !gl || typeof map.setView !== 'function' || typeof gl.once !== 'function') return;
    const z = Number(zoom);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(z)) return;
    const prevCenter = map.getCenter();
    const prevZoom = map.getZoom();
    if (
      Math.abs(prevZoom - z) < 0.02 &&
      Math.abs(prevCenter.lat - lat) < 1e-5 &&
      Math.abs(prevCenter.lng - lng) < 1e-5
    ) {
      return;
    }
    const container = map.getContainer();
    if (!container) return;
    let veilOpacity = 1;
    const vo = Number(mapCfg.prefetchPresetFlyVeilOpacity);
    if (Number.isFinite(vo)) veilOpacity = Math.max(0, Math.min(1, vo));
    const veilBg =
      veilOpacity >= 1 ? '#000000' : `rgba(0,0,0,${veilOpacity})`;
    let veil = null;
    if (veilOpacity > 0) {
      veil = document.createElement('div');
      veil.className = 'touch-map-tile-prefetch-veil';
      veil.setAttribute('aria-hidden', 'true');
      Object.assign(veil.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        right: '0',
        bottom: '0',
        zIndex: '10050',
        background: veilBg,
        pointerEvents: 'all'
      });
      container.appendChild(veil);
    }
    try {
      map.setView([lat, lng], z, { animate: false });
      try { map.invalidateSize(false); } catch (_) {}
      try { gl.resize(); } catch (_) {}
      try { gl.triggerRepaint && gl.triggerRepaint(); } catch (_) {}
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { gl.off('idle', onIdle); } catch (_) {}
          resolve();
        };
        const onIdle = () => done();
        const timer = setTimeout(done, maxWait);
        try {
          gl.once('idle', onIdle);
        } catch (_) {
          done();
        }
      });
    } finally {
      // Restore view while the veil still covers the container so we never paint one unobstructed
      // frame of the prefetch destination (that read as a flash after a black beat).
      try {
        map.setView(prevCenter, prevZoom, { animate: false });
      } catch (_) {}
      try { map.invalidateSize(false); } catch (_) {}
      try { gl.resize(); } catch (_) {}
      try { gl.triggerRepaint && gl.triggerRepaint(); } catch (_) {}
      try {
        if (typeof this.syncAllMapboxTiltMarkerNudges === 'function') this.syncAllMapboxTiltMarkerNudges();
      } catch (_) {}
      if (veil) {
        try { veil.remove(); } catch (_) {}
      }
    }
  }

  /**
   * Story / text markers on Mapbox vector: use `mapboxgl.Marker` so HTML tracks pitch like GL fills.
   * Returns a Leaflet-shaped adapter (getLatLng, setLatLng, on, bindPopup, …) or null (raster Leaflet-only map).
   * @param {L.LatLng|[number,number]} latLng
   * @param {L.DivIcon} leafletDivIcon
   * @param {{ draggable?: boolean }} [opts]
   */
  createStoryHtmlLeafletCompatMarker(latLng, leafletDivIcon, opts) {
    const gl = this.getMapboxGlMap();
    const Mb = typeof mapboxgl !== 'undefined' ? mapboxgl : null;
    const cfg = window.TOUCH_CONFIG?.map || {};
    // Opt-in only: Mapbox Marker + inner fade target (see touch-story-mb-marker-inner).
    if (cfg.useMapboxNativeStoryMarkers !== true) return null;
    if (!gl || !Mb || !Mb.Marker || !leafletDivIcon || !leafletDivIcon.options) return null;
    const o = leafletDivIcon.options;
    const size = Array.isArray(o.iconSize) ? o.iconSize : [0, 0];
    const w = Number(size[0]) || 0;
    const h = Number(size[1]) || 0;
    const ax = Array.isArray(o.iconAnchor) ? Number(o.iconAnchor[0]) : w / 2;
    const ay = Array.isArray(o.iconAnchor) ? Number(o.iconAnchor[1]) : h / 2;
    const innerHtml = touchUnwrapTiltNudgeHtml(o.html);
    const el = document.createElement('div');
    el.className = 'touch-mapbox-story-marker-root ' + (o.className || '');
    el.style.display = 'block';
    el.style.pointerEvents = 'auto';
    const fadeEl = document.createElement('div');
    fadeEl.className = 'touch-story-mb-marker-inner';
    fadeEl.style.pointerEvents = 'auto';
    fadeEl.innerHTML = innerHtml;
    el.appendChild(fadeEl);
    const offsetX = ax - w / 2;
    const offsetY = ay - h / 2;
    const draggable = !!(opts && opts.draggable);
    let mb;
    try {
      mb = new Mb.Marker({
        element: el,
        anchor: 'center',
        offset: [offsetX, offsetY],
        draggable,
        pitchAlignment: 'map',
        rotationAlignment: 'map'
      });
    } catch (_) {
      return null;
    }
    const lat = typeof latLng.lat === 'number' ? latLng.lat : latLng[0];
    const lng = typeof latLng.lng === 'number' ? latLng.lng : latLng[1];
    try {
      mb.setLngLat([lng, lat]);
    } catch (_) {
      try { mb.remove(); } catch (__) {}
      return null;
    }
    const selfRef = {
      _mb: mb,
      _el: el,
      _fadeEl: fadeEl,
      _Mb: Mb,
      _gl: gl,
      _listeners: Object.create(null),
      _popupHandlers: null
    };
    const dispatch = (ev, payload) => {
      const arr = selfRef._listeners[ev];
      if (!arr || !arr.length) return;
      arr.slice().forEach((fn) => {
        try { fn(payload); } catch (_) {}
      });
    };
    const compat = {
      _touchMbStoryCompat: true,
      _touchMbOnMap: false,
      // Mapbox sets opacity on the marker root (el) for fog/terrain; fade animations use inner only.
      _icon: fadeEl,
      _mbMarker: mb,
      getLatLng() {
        try {
          const ll = mb.getLngLat();
          return L.latLng(ll.lat, ll.lng);
        } catch (_) {
          return L.latLng(lat, lng);
        }
      },
      setLatLng(ll) {
        try {
          mb.setLngLat([ll.lng, ll.lat]);
        } catch (_) {}
        return compat;
      },
      addTo(_leafletMap) {
        try {
          mb.addTo(gl);
          compat._touchMbOnMap = true;
        } catch (_) {}
        return compat;
      },
      removeFrom() {
        try { mb.remove(); } catch (_) {}
        compat._touchMbOnMap = false;
        return compat;
      },
      remove() {
        try {
          compat.unbindPopup();
        } catch (_) {}
        try { mb.remove(); } catch (_) {}
        compat._touchMbOnMap = false;
        return compat;
      },
      on(ev, fn) {
        if (!fn || typeof fn !== 'function') return compat;
        if (!selfRef._listeners[ev]) selfRef._listeners[ev] = [];
        selfRef._listeners[ev].push(fn);
        if (ev === 'drag') try { mb.on('drag', fn); } catch (_) {}
        if (ev === 'dragend') try { mb.on('dragend', fn); } catch (_) {}
        if (ev === 'dragstart') try { mb.on('dragstart', fn); } catch (_) {}
        return compat;
      },
      off(ev, fn) {
        const arr = selfRef._listeners[ev];
        if (arr && fn) {
          const i = arr.indexOf(fn);
          if (i >= 0) arr.splice(i, 1);
        }
        if (ev === 'drag') try { mb.off('drag', fn); } catch (_) {}
        if (ev === 'dragend') try { mb.off('dragend', fn); } catch (_) {}
        if (ev === 'dragstart') try { mb.off('dragstart', fn); } catch (_) {}
        return compat;
      },
      setIcon(nextIcon) {
        if (!nextIcon || !nextIcon.options) return compat;
        const no = nextIcon.options;
        const ns = Array.isArray(no.iconSize) ? no.iconSize : [0, 0];
        const nw = Number(ns[0]) || 0;
        const nh = Number(ns[1]) || 0;
        const nax = Array.isArray(no.iconAnchor) ? Number(no.iconAnchor[0]) : nw / 2;
        const nay = Array.isArray(no.iconAnchor) ? Number(no.iconAnchor[1]) : nh / 2;
        el.className = 'touch-mapbox-story-marker-root ' + (no.className || '');
        if (selfRef._fadeEl) {
          selfRef._fadeEl.innerHTML = touchUnwrapTiltNudgeHtml(no.html);
        }
        try {
          mb.setOffset([nax - nw / 2, nay - nh / 2]);
        } catch (_) {}
        return compat;
      },
      _update() {
        return compat;
      },
      get dragging() {
        return {
          enable() {
            try { mb.setDraggable(true); } catch (_) {}
          },
          disable() {
            try { mb.setDraggable(false); } catch (_) {}
          }
        };
      },
      bindPopup(html, popupOpts) {
        compat.unbindPopup();
        if (!Mb.Popup) return compat;
        const popup = new Mb.Popup({
          closeButton: !popupOpts || popupOpts.closeButton !== false,
          className: (popupOpts && popupOpts.className) || '',
          maxWidth: 420,
          focusAfterOpen: false
        });
        popup.setHTML(html);
        const onOpen = () => dispatch('popupopen', { popup: mb.getPopup() });
        const onClose = () => dispatch('popupclose', {});
        popup.on('open', onOpen);
        popup.on('close', onClose);
        selfRef._popupHandlers = { onOpen, onClose };
        try {
          mb.setPopup(popup);
        } catch (_) {}
        return compat;
      },
      unbindPopup() {
        try {
          const p = mb.getPopup();
          const ph = selfRef._popupHandlers;
          if (p && ph) {
            try { p.off('open', ph.onOpen); } catch (_) {}
            try { p.off('close', ph.onClose); } catch (_) {}
          }
        } catch (_) {}
        selfRef._popupHandlers = null;
        try { mb.setPopup(null); } catch (_) {}
        return compat;
      },
      getPopup() {
        try {
          return mb.getPopup();
        } catch (_) {
          return null;
        }
      },
      openPopup() {
        try {
          const p = mb.getPopup();
          if (!p) return compat;
          if (typeof p.isOpen === 'function') {
            if (!p.isOpen()) mb.togglePopup();
          } else {
            mb.togglePopup();
          }
        } catch (_) {}
        return compat;
      },
      closePopup() {
        try {
          const p = mb.getPopup();
          if (p && typeof p.isOpen === 'function' && p.isOpen()) p.remove();
        } catch (_) {}
        return compat;
      }
    };
    return compat;
  }

  /**
   * Country/city/fill HTML labels: prefer `mapboxgl.Marker` on the active GL map so they share the same
   * projection as vector fills. Falls back to `L.marker` when disabled, raster basemap, or GL missing.
   * @param {'bottom'|'center'} mbAnchor Mapbox marker anchor — country/fill pills use `bottom`, city `center`.
   */
  /**
   * Leaflet fallback: wrap label HTML in an inner node for tilt transforms. Leaflet positions the icon root
   * with its own `transform`; applying rotateX on that same element would break pan/zoom placement.
   */
  _divIconWithBasemapTiltClass(divIcon, mbAnchor) {
    const o = divIcon && divIcon.options;
    if (!o) return divIcon;
    const html = String(o.html || '');
    if (html.indexOf('data-touch-basemap-tilt-wrap=') !== -1) return divIcon;
    const ax = mbAnchor === 'center' ? 'center' : 'bottom';
    const innerClass = 'touch-basemap-label-tilt-root touch-mb-anchor-' + ax;
    const wrappedHtml = '<div class="' + innerClass + '" data-touch-basemap-tilt-wrap="1">' + html + '</div>';
    return L.divIcon(L.extend({}, o, { html: wrappedHtml }));
  }

  /**
   * `syncAllMapboxTiltMarkerNudges` only adjusts `.touch-gl-tilt-nudge` inside the icon. Country/city pills
   * omit that wrapper; without it, globe + pitched views never get `gl.project` vs Leaflet correction.
   */
  _ensureBasemapLeafletTiltNudgeWrap(divIcon) {
    const o = divIcon && divIcon.options;
    if (!o) return divIcon;
    const html = String(o.html || '');
    if (html.indexOf('touch-gl-tilt-nudge') !== -1) return divIcon;
    return L.divIcon(L.extend({}, o, {
      html: '<div class="touch-gl-tilt-nudge touch-basemap-leaflet-nudge">' + html + '</div>'
    }));
  }

  /**
   * Country/city/fill/custom basemap labels: `mapboxgl.Marker` shares the GL camera on mercator / pitched
   * mercator. Globe projection has upstream bugs that displace HTML markers; use Leaflet markers + nudge
   * so `gl.project` pins them like the vector fill (see syncAllMapboxTiltMarkerNudges).
   */
  createBasemapMapboxMarkerOrLeaflet(latLng, divIcon, leafletMarkerOptions, mbAnchor) {
    const cfg = window.TOUCH_CONFIG?.map || {};
    const gl = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
    const globe = typeof this._isGlobeProjectionActive === 'function'
      ? this._isGlobeProjectionActive(gl)
      : MapCore.getPreferredMapboxProjection() === 'globe';

    if (cfg.useMapboxNativeBasemapLabels === false) {
      const icon = this._ensureBasemapLeafletTiltNudgeWrap(divIcon);
      return L.marker(latLng, L.extend({}, leafletMarkerOptions, { icon: icon || divIcon }));
    }

    const tiltIcon = globe ? divIcon : this._divIconWithBasemapTiltClass(divIcon, mbAnchor);
    const withNudge = () => this._ensureBasemapLeafletTiltNudgeWrap(tiltIcon || divIcon);

    if (!gl || !divIcon || !divIcon.options || globe) {
      const icon = withNudge();
      return L.marker(latLng, L.extend({}, leafletMarkerOptions, { icon: icon || tiltIcon || divIcon }));
    }
    try {
      return new TouchBasemapMbMarkerLayer(latLng, divIcon, leafletMarkerOptions || {}, mbAnchor);
    } catch (_) {
      const icon = withNudge();
      return L.marker(latLng, L.extend({}, leafletMarkerOptions, { icon: icon || tiltIcon || divIcon }));
    }
  }

  /**
   * Snapshot for scene JSON `terrain` field: whether DEM is active and current exaggeration.
   */
  getSceneTerrainSnapshotForSave() {
    const base = window.TOUCH_CONFIG?.map?.mapboxTerrain || {};
    const gl = this._getActiveVectorMap();
    let enabled = false;
    let ex = Number(base.exaggeration);
    if (!Number.isFinite(ex)) ex = 1;
    if (gl && typeof gl.getTerrain === 'function') {
      try {
        const tr = gl.getTerrain();
        enabled = !!(tr && tr.source);
        if (tr && Number.isFinite(tr.exaggeration)) ex = tr.exaggeration;
      } catch (_) {}
    }
    return {
      enabled,
      exaggeration: Math.round(ex * 1000) / 1000
    };
  }

  /**
   * Apply scene payload `view.pitch` / `view.bearing` and `terrain` (Mapbox vector only).
   * Clears per-scene terrain override when `story.terrain` is absent.
   * @param {{ preserveLivePitchBearing?: boolean, pitchBearingDurationMs?: number }} [opts] When
   *   `preserveLivePitchBearing` is true, skip pitch/bearing from JSON. When `pitchBearingDurationMs`
   *   is a positive number, pitch/bearing ease over that many ms instead of snapping (reduces a
   *   one-frame “destination tilt” before Leaflet flyTo).
   */
  applySceneMapbox3DFromStory(story, opts) {
    if (!story || typeof story !== 'object') return;
    const preserveLivePitchBearing = !!(opts && opts.preserveLivePitchBearing);
    const t = story.terrain;
    if (t != null && typeof t === 'object') {
      const next = {};
      if (t.enabled !== undefined) next.enabled = !!t.enabled;
      if (Number.isFinite(Number(t.exaggeration))) {
        next.exaggeration = Math.max(0, Math.min(1000, Number(t.exaggeration)));
      }
      if (t.keepTerrainInGraphicsMode !== undefined) {
        next.keepTerrainInGraphicsMode = !!t.keepTerrainInGraphicsMode;
      }
      this._sceneTerrainOverride = Object.keys(next).length ? next : null;
    } else {
      this._sceneTerrainOverride = null;
    }

    const gl = this._getActiveVectorMap();
    const v = story.view;
    const pitchEaseMs = Number(opts && opts.pitchBearingDurationMs);
    const usePitchEase =
      !preserveLivePitchBearing &&
      Number.isFinite(pitchEaseMs) &&
      pitchEaseMs >= 150 &&
      typeof gl?.easeTo === 'function';
    if (gl && v && typeof gl.jumpTo === 'function' && !preserveLivePitchBearing) {
      let maxPitch = 60;
      try {
        const tilt = window.TOUCH_CONFIG?.map?.vectorTiltControl;
        maxPitch = Math.min(85, Math.max(0, Number(tilt?.maxPitch) || 60));
      } catch (_) {}
      const p = v.pitch;
      const b = v.bearing;
      const hasP = Object.prototype.hasOwnProperty.call(v, 'pitch') && Number.isFinite(Number(p));
      const hasB = Object.prototype.hasOwnProperty.call(v, 'bearing') && Number.isFinite(Number(b));
      if (hasP || hasB) {
        const pitchVal = hasP ? Math.max(0, Math.min(maxPitch, Number(p))) : gl.getPitch();
        const bearingVal = hasB ? Number(b) : gl.getBearing();
        try {
          if (usePitchEase) {
            gl.easeTo({
              center: gl.getCenter(),
              zoom: gl.getZoom(),
              pitch: pitchVal,
              bearing: bearingVal,
              duration: Math.min(20000, Math.round(pitchEaseMs)),
              essential: true
            });
          } else {
            gl.jumpTo({
              center: gl.getCenter(),
              zoom: gl.getZoom(),
              pitch: pitchVal,
              bearing: bearingVal
            });
          }
        } catch (_) {}
      }
    }

    if (typeof this._syncTiltLabelSuppressionFromPitch === 'function') {
      try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
    }
    if (typeof this._syncMapboxTerrainFromConfig === 'function') {
      try { this._syncMapboxTerrainFromConfig(gl); } catch (_) {}
    }
  }

  /**
   * After Mapbox GL style load: graphics mode = flat camera, no tilt UI; free mode = ▲▼N when enabled.
   * Pan and zoom stay on Leaflet; pitch uses gl.easeTo (GL canvas stays non-interactive).
   */
  setupVectorTiltAfterGLLoad() {
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const tilt = mapCfg.vectorTiltControl;
    if (typeof this._unbindStoryMarkerMapboxTiltSync === 'function') this._unbindStoryMarkerMapboxTiltSync();
    if (!this.map || !this._glLayer || typeof this._glLayer.getMapboxMap !== 'function') {
      if (typeof this._unbindTiltLabelPitchSync === 'function') this._unbindTiltLabelPitchSync();
      if (typeof this._syncTiltLabelSuppressionFromPitch === 'function') this._syncTiltLabelSuppressionFromPitch();
      this._refreshMapCornerDockControl();
      return;
    }
    let gl;
    try {
      gl = this._glLayer.getMapboxMap();
    } catch (_) {
      if (typeof this._unbindTiltLabelPitchSync === 'function') this._unbindTiltLabelPitchSync();
      if (typeof this._syncTiltLabelSuppressionFromPitch === 'function') this._syncTiltLabelSuppressionFromPitch();
      this._refreshMapCornerDockControl();
      return;
    }
    if (!gl || typeof gl.easeTo !== 'function') {
      if (typeof this._unbindTiltLabelPitchSync === 'function') this._unbindTiltLabelPitchSync();
      if (typeof this._syncTiltLabelSuppressionFromPitch === 'function') this._syncTiltLabelSuppressionFromPitch();
      this._refreshMapCornerDockControl();
      return;
    }

    if (this.getMapCameraMode() === 'graphics') {
      this._flattenMapboxCameraForGraphics({ duration: 200 });
    } else {
      const maxPitch = Math.min(85, Math.max(0, Number(tilt && tilt.maxPitch) || 60));
      try {
        gl.setMaxPitch(maxPitch);
      } catch (_) {}
    }

    this._refreshMapCornerDockControl();

    if (typeof this._bindTiltLabelPitchSync === 'function') this._bindTiltLabelPitchSync();
    if (typeof this._syncMapboxTerrainFromConfig === 'function') this._syncMapboxTerrainFromConfig(gl);
    if (typeof this._bindStoryMarkerMapboxTiltSync === 'function') this._bindStoryMarkerMapboxTiltSync(gl);
  }

  _unbindStoryMarkerMapboxTiltSync() {
    const gl = this._storyMarkerTiltSyncGl;
    if (gl && this._mapboxGlRenderForHtmlOverlays) {
      try { gl.off('render', this._mapboxGlRenderForHtmlOverlays); } catch (_) {}
    }
    if (gl && this._mapboxGlOrientationEndResync) {
      try { gl.off('pitchend', this._mapboxGlOrientationEndResync); } catch (_) {}
      try { gl.off('rotateend', this._mapboxGlOrientationEndResync); } catch (_) {}
    }
    const m = this.map;
    if (m && this._storyMarkerTiltSyncOnMapView && typeof m.off === 'function') {
      try {
        m.off('move', this._storyMarkerTiltSyncOnMapView);
        m.off('zoom', this._storyMarkerTiltSyncOnMapView);
        m.off('zoomend', this._storyMarkerTiltSyncOnMapView);
        m.off('viewreset', this._storyMarkerTiltSyncOnMapView);
        m.off('resize', this._storyMarkerTiltSyncOnMapView);
      } catch (_) {}
    }
    if (m && this._storyMarkerTiltOnZoomStart && typeof m.off === 'function') {
      try {
        m.off('zoomstart', this._storyMarkerTiltOnZoomStart);
        m.off('zoomend', this._storyMarkerTiltOnZoomEnd);
      } catch (_) {}
    }
    this._storyMarkerTiltSyncGl = null;
    this._tiltNudgeSuppressForLeafletZoom = false;
    if (this._storyMarkerTiltSyncRaf) {
      try { cancelAnimationFrame(this._storyMarkerTiltSyncRaf); } catch (_) {}
      this._storyMarkerTiltSyncRaf = 0;
    }
    try {
      if (typeof this.clearAllMapboxTiltMarkerNudges === 'function') this.clearAllMapboxTiltMarkerNudges();
    } catch (_) {}
    try {
      const el = document.getElementById('map');
      if (el) {
        el.style.removeProperty('--touch-mb-pitch');
        el.style.removeProperty('--touch-mb-bearing');
        if (typeof this._clearBasemapLabelTiltTransforms === 'function') this._clearBasemapLabelTiltTransforms(el);
      }
    } catch (_) {}
  }

  _clearBasemapLabelTiltTransforms(mapEl) {
    if (!mapEl || !mapEl.querySelectorAll) return;
    try {
      mapEl.querySelectorAll('.touch-mapbox-basemap-marker-inner, .touch-basemap-label-tilt-root').forEach((node) => {
        try {
          node.style.removeProperty('transform');
          node.style.removeProperty('transform-origin');
        } catch (_) {}
      });
    } catch (_) {}
  }

  /**
   * Leaflet-only basemap label tilt: `L.marker` icons sit in Leaflet panes, so we fake pitch/bearing with
   * inline transforms on `.touch-basemap-label-tilt-root`. Mapbox basemap markers use map alignment instead.
   */
  _syncTouchMapboxPitchBearingCssVars() {
    const mapEl = document.getElementById('map');
    if (!mapEl) return;
    const cfg = window.TOUCH_CONFIG?.map || {};
    if (cfg.useMapboxNativeBasemapLabels === false) {
      mapEl.style.removeProperty('--touch-mb-pitch');
      mapEl.style.removeProperty('--touch-mb-bearing');
      this._clearBasemapLabelTiltTransforms(mapEl);
      return;
    }
    const gl = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
    if (!gl) {
      mapEl.style.removeProperty('--touch-mb-pitch');
      mapEl.style.removeProperty('--touch-mb-bearing');
      this._clearBasemapLabelTiltTransforms(mapEl);
      return;
    }
    let pitch = 0;
    let bearing = 0;
    try {
      pitch = Number(gl.getPitch());
      if (!Number.isFinite(pitch)) pitch = 0;
    } catch (_) {
      pitch = 0;
    }
    try {
      bearing = Number(gl.getBearing());
      if (!Number.isFinite(bearing)) bearing = 0;
    } catch (_) {
      bearing = 0;
    }

    const zDeg = -bearing;
    const tRot = (pitch === 0 && bearing === 0)
      ? ''
      : ('rotateX(' + pitch + 'deg) rotateZ(' + zDeg + 'deg)');

    const applyTo = (el) => {
      if (!el || !el.style) return;
      const par = el.parentElement;
      const center = (el.classList && el.classList.contains('touch-mb-anchor-center'))
        || (par && par.classList && par.classList.contains('touch-mb-anchor-center'));
      const origin = center ? '50% 50%' : '50% 100%';
      try {
        el.style.setProperty('transform-origin', origin, 'important');
        if (!tRot) {
          el.style.removeProperty('transform');
        } else {
          el.style.setProperty('transform', tRot, 'important');
        }
      } catch (_) {
        el.style.transformOrigin = origin;
        el.style.transform = tRot || 'none';
      }
    };

    try {
      mapEl.querySelectorAll('.touch-basemap-label-tilt-root').forEach((el) => {
        try {
          if (el.closest && el.closest('.touch-basemap-leaflet-nudge')) return;
        } catch (_) {}
        applyTo(el);
      });
    } catch (_) {}
  }

  /**
   * Recompute HTML-marker tilt nudges. Throttle to one run per animation frame (shared by GL render + Leaflet view).
   */
  _scheduleStoryMarkerMapboxTiltSync() {
    if (this._storyMarkerTiltSyncRaf) return;
    this._storyMarkerTiltSyncRaf = requestAnimationFrame(() => {
      this._storyMarkerTiltSyncRaf = 0;
      try {
        if (typeof this.syncAllMapboxTiltMarkerNudges === 'function') this.syncAllMapboxTiltMarkerNudges();
      } catch (_) {}
    });
  }

  _bindStoryMarkerMapboxTiltSync(gl) {
    if (typeof this._unbindStoryMarkerMapboxTiltSync === 'function') this._unbindStoryMarkerMapboxTiltSync();
    if (!gl || typeof gl.on !== 'function') return;
    this._storyMarkerTiltSyncGl = gl;
    if (!this._mapboxGlRenderForHtmlOverlays) {
      this._mapboxGlRenderForHtmlOverlays = () => {
        try { this._syncTouchMapboxPitchBearingCssVars(); } catch (_) {}
        if (window.TOUCH_CONFIG?.map?.syncStoryMarkersWithMapboxTilt !== false) {
          this._scheduleStoryMarkerMapboxTiltSync();
        }
        try {
          const app = window._appInstance || window.app;
          const pa = app && app.pathAnimations;
          if (pa && typeof pa.syncPathOverlaysWithMapboxGL === 'function') {
            pa.syncPathOverlaysWithMapboxGL();
          }
        } catch (_) {}
      };
    }
    gl.on('render', this._mapboxGlRenderForHtmlOverlays);
    if (!this._mapboxGlOrientationEndResync) {
      this._mapboxGlOrientationEndResync = () => {
        try {
          const m = this.map;
          const g = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
          if (!m || !g || typeof g.jumpTo !== 'function') return;
          const ll = m.getCenter();
          const z = m.getZoom() - 1;
          let pitch = 0;
          let bearing = 0;
          try {
            pitch = Number(g.getPitch());
          } catch (_) {
            pitch = 0;
          }
          try {
            bearing = Number(g.getBearing());
          } catch (_) {
            bearing = 0;
          }
          if (!Number.isFinite(pitch)) pitch = 0;
          if (!Number.isFinite(bearing)) bearing = 0;
          g.jumpTo({
            center: [ll.lng, ll.lat],
            zoom: z,
            pitch,
            bearing
          });
        } catch (_) {}
      };
    }
    try {
      gl.on('pitchend', this._mapboxGlOrientationEndResync);
      gl.on('rotateend', this._mapboxGlOrientationEndResync);
    } catch (_) {}
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    if (mapCfg.syncStoryMarkersWithMapboxTilt === false) return;
    const m = this.map;
    if (m && typeof m.on === 'function') {
      if (!this._storyMarkerTiltSyncOnMapView) {
        this._storyMarkerTiltSyncOnMapView = () => this._scheduleStoryMarkerMapboxTiltSync();
      }
      m.on('move', this._storyMarkerTiltSyncOnMapView);
      m.on('zoom', this._storyMarkerTiltSyncOnMapView);
      m.on('zoomend', this._storyMarkerTiltSyncOnMapView);
      m.on('viewreset', this._storyMarkerTiltSyncOnMapView);
      m.on('resize', this._storyMarkerTiltSyncOnMapView);
      if (!this._storyMarkerTiltOnZoomStart) {
        this._storyMarkerTiltOnZoomStart = () => {
          const gl = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
          const isGlobe = typeof this._isGlobeProjectionActive === 'function' && this._isGlobeProjectionActive(gl);
          // Mercator: suppress + clear during Leaflet zoom anim (GL project vs canvas transform mismatch).
          // Globe: keep nudges live so labels stay in geographic screen space for the whole animation.
          this._tiltNudgeSuppressForLeafletZoom = !isGlobe;
          try {
            if (!isGlobe && typeof this.clearAllMapboxTiltMarkerNudges === 'function') {
              this.clearAllMapboxTiltMarkerNudges();
            }
          } catch (_) {}
        };
        this._storyMarkerTiltOnZoomEnd = () => {
          this._tiltNudgeSuppressForLeafletZoom = false;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              try {
                if (typeof this.syncAllMapboxTiltMarkerNudges === 'function') this.syncAllMapboxTiltMarkerNudges();
              } catch (_) {}
            });
          });
        };
      }
      m.on('zoomstart', this._storyMarkerTiltOnZoomStart);
      m.on('zoomend', this._storyMarkerTiltOnZoomEnd);
    }
  }

  /**
   * All L.Marker divIcons that include `.touch-gl-tilt-nudge` (story, basemap labels, custom, fills, drawings, POI).
   */
  _collectAllMarkersForMapboxTiltNudge() {
    const out = [];
    const seen = new Set();
    const add = (mk) => {
      if (!mk || typeof mk.getLatLng !== 'function' || seen.has(mk)) return;
      seen.add(mk);
      out.push(mk);
    };
    try {
      const sm = window.storyManager;
      if (sm && typeof sm.collectMarkersForMapboxTiltNudge === 'function') {
        sm.collectMarkersForMapboxTiltNudge().forEach(add);
      }
    } catch (_) {}
    (this._countryMarkers || []).forEach(add);
    (this._cityMarkers || []).forEach(add);
    (this._seaLabelMarkers || []).forEach(add);
    if (this._customLabelsLayer && typeof this._customLabelsLayer.eachLayer === 'function') {
      this._customLabelsLayer.eachLayer((ly) => add(ly));
    }
    try {
      const ch = window.countryHighlight;
      if (ch && ch._fillLabelMarkers) {
        Object.values(ch._fillLabelMarkers).forEach(add);
      }
      if (ch && Array.isArray(ch._cityHighlights)) {
        ch._cityHighlights.forEach((c) => {
          if (c && c.labelMarker) add(c.labelMarker);
          if (c && c.dotMarker) add(c.dotMarker);
        });
      }
    } catch (_) {}
    (this.allDrawings || []).forEach((d) => {
      if (!d) return;
      if (typeof d.getLatLng === 'function' && d._icon) add(d);
      if (d._marker && typeof d._marker.getLatLng === 'function') add(d._marker);
    });
    try {
      const app = window._appInstance || window.app;
      if (app && app.poiLayer && Array.isArray(app.poiLayer._markers)) {
        app.poiLayer._markers.forEach((row) => {
          if (row && row.marker) add(row.marker);
        });
      }
    } catch (_) {}
    try {
      const pa = (window._appInstance || window.app) && (window._appInstance || window.app).pathAnimations;
      if (pa) {
        if (Array.isArray(pa.activeAnimations)) {
          pa.activeAnimations.forEach((a) => {
            if (a && a.marker) add(a.marker);
          });
        }
        if (pa._airstrikeMissileMarker) add(pa._airstrikeMissileMarker);
      }
      const byGroup = pa && pa._impactFxMarkers;
      if (byGroup && typeof byGroup === 'object') {
        Object.keys(byGroup).forEach((k) => {
          const arr = byGroup[k];
          if (Array.isArray(arr)) arr.forEach(add);
        });
      }
    } catch (_) {}
    try {
      const md = window.mapDots;
      if (md && md._layers && typeof md._layers === 'object') {
        Object.keys(md._layers).forEach((id) => {
          const layers = md._layers[id];
          if (Array.isArray(layers)) layers.forEach(add);
        });
      }
    } catch (_) {}
    return out;
  }

  clearAllMapboxTiltMarkerNudges() {
    this._collectAllMarkersForMapboxTiltNudge().forEach((mk) => {
      if (mk && mk._touchBasemapMbLayer) return;
      const icon = mk._icon;
      const nudge = icon && icon.querySelector && icon.querySelector('.touch-gl-tilt-nudge');
      if (nudge) nudge.style.transform = '';
    });
  }

  /**
   * Mapbox `project()` is in the GL map container’s pixel space; Leaflet uses the map div.
   * mapbox-gl-leaflet also uses padding and pane offsets — align origins before comparing.
   */
  _getMapboxGlContainerOffsetInMapPixels(gl, map) {
    const m = map || this.map;
    const g = gl || (typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null);
    if (!m || !g || typeof g.getContainer !== 'function') return { x: 0, y: 0 };
    try {
      const mapEl = m.getContainer();
      const glEl = g.getContainer();
      if (!mapEl || !glEl || !mapEl.getBoundingClientRect || !glEl.getBoundingClientRect) {
        return { x: 0, y: 0 };
      }
      const mr = mapEl.getBoundingClientRect();
      const gr = glEl.getBoundingClientRect();
      return { x: gr.left - mr.left, y: gr.top - mr.top };
    } catch (_) {
      return { x: 0, y: 0 };
    }
  }

  /**
   * True when the active Mapbox map uses globe projection. Prefer live `getProjection()` so HTML nudges
   * track the renderer even if storage lags; fall back to saved basemap preference.
   */
  _isGlobeProjectionActive(gl) {
    const g = gl || (typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null);
    try {
      if (g && typeof g.getProjection === 'function') {
        const pr = g.getProjection();
        const n = pr && (pr.name != null ? pr.name : pr);
        const s = String(n).toLowerCase();
        if (s === 'globe') return true;
        if (s === 'mercator') return false;
      }
    } catch (_) {}
    try {
      return MapCore.getPreferredMapboxProjection() === 'globe';
    } catch (_) {
      return false;
    }
  }

  syncAllMapboxTiltMarkerNudges() {
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    if (mapCfg && mapCfg.syncStoryMarkersWithMapboxTilt === false) return;
    const map = this.map;
    const gl = typeof this.getMapboxGlMap === 'function' ? this.getMapboxGlMap() : null;
    if (!map || !gl || typeof gl.project !== 'function') return;

    const markers = this._collectAllMarkersForMapboxTiltNudge();
    const globe = typeof this._isGlobeProjectionActive === 'function' ? this._isGlobeProjectionActive(gl) : false;

    let pitch = 0;
    try {
      pitch = typeof gl.getPitch === 'function' ? Number(gl.getPitch()) : 0;
    } catch (_) {}
    if (!Number.isFinite(pitch)) pitch = 0;
    // Match “not tilted” with label suppression: below this pitch, skip nudge (legacy flat HTML placement).
    // Optional htmlMarkerTiltNudgeMinPitch overrides; tiny fixed thresholds treated every map as “tilted”.
    const rawNudgeMin = mapCfg.htmlMarkerTiltNudgeMinPitch;
    let minPitchDeg = (rawNudgeMin != null && rawNudgeMin !== '') ? Number(rawNudgeMin) : NaN;
    if (!Number.isFinite(minPitchDeg) || minPitchDeg < 0) {
      if (mapCfg.hideLabelsWhenTilted === false) {
        minPitchDeg = 0.5;
      } else {
        minPitchDeg = Math.max(0, Number(mapCfg.tiltLabelHideMinPitch) || 5);
      }
    }
    // Globe: Leaflet overlay math stays Web Mercator while GL draws a sphere — always nudge with gl.project,
    // even at pitch≈0. Mercator: keep skipping sub-threshold pitch to reduce work when the map is flat.
    const flatEnough = !globe && Math.abs(pitch) < minPitchDeg;
    // While Leaflet zoom-anim runs, mapbox-gl-leaflet CSS-transforms the canvas but GL `project()` stays
    // on the pre-animation camera — nudge deltas become huge and markers pile up. Clear until zoomend.
    // Globe: still apply project each frame; clearing leaves labels stuck in Mercator space (wrong hemisphere).
    if (flatEnough || (this._tiltNudgeSuppressForLeafletZoom && !globe)) {
      markers.forEach((mk) => {
        if (mk && mk._touchBasemapMbLayer) return;
        const icon = mk._icon;
        const nudge = icon && icon.querySelector && icon.querySelector('.touch-gl-tilt-nudge');
        if (nudge) nudge.style.transform = '';
      });
      return;
    }

    const off = this._getMapboxGlContainerOffsetInMapPixels(gl, map);
    markers.forEach((mk) => {
      if (mk && mk._touchBasemapMbLayer) return;
      const icon = mk._icon;
      const nudge = icon && icon.querySelector && icon.querySelector('.touch-gl-tilt-nudge');
      if (!nudge) return;
      const ll = mk.getLatLng();
      let flat;
      let glPt;
      try {
        flat = map.latLngToContainerPoint(ll);
        glPt = gl.project([ll.lng, ll.lat]);
      } catch (_) {
        return;
      }
      const gx = (Number.isFinite(glPt.x) ? glPt.x : 0) + off.x;
      const gy = (Number.isFinite(glPt.y) ? glPt.y : 0) + off.y;
      const dx = gx - flat.x;
      const dy = gy - flat.y;
      let t = 'translate(' + dx + 'px,' + dy + 'px)';
      // Pitch billboard matches tilted mercator; on globe it fights project() and pulls labels to the viewport.
      if (mapCfg.htmlMarkerBillboardFromPitch !== false && !globe) {
        t += ' rotateX(' + (-pitch) + 'deg)';
      }
      nudge.style.transform = t;
    });
  }

  _unbindTiltLabelPitchSync() {
    const gl = this._tiltLabelSyncBoundGl;
    if (gl && this._tiltLabelSyncOnMove) {
      try { gl.off('pitch', this._tiltLabelSyncOnMove); } catch (_) {}
      try { gl.off('pitchend', this._tiltLabelSyncOnMove); } catch (_) {}
    }
    if (gl && this._tiltLabelOnStyleData) {
      try { gl.off('styledata', this._tiltLabelOnStyleData); } catch (_) {}
    }
    this._tiltLabelSyncBoundGl = null;
    if (this._tiltLabelSyncRaf) {
      try { cancelAnimationFrame(this._tiltLabelSyncRaf); } catch (_) {}
      this._tiltLabelSyncRaf = 0;
    }
    this._tiltLabelSyncLastTilted = null;
  }

  _bindTiltLabelPitchSync() {
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    this._unbindTiltLabelPitchSync();
    if (mapCfg.hideLabelsWhenTilted === false) {
      try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
      return;
    }
    const gl = this._getActiveVectorMap();
    if (!gl || typeof gl.on !== 'function') {
      try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
      return;
    }
    this._tiltLabelSyncBoundGl = gl;
    if (!this._tiltLabelSyncOnMove) {
      this._tiltLabelSyncOnMove = () => {
        if (this._tiltLabelSyncRaf) return;
        this._tiltLabelSyncRaf = requestAnimationFrame(() => {
          this._tiltLabelSyncRaf = 0;
          try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
        });
      };
    }
    if (!this._tiltLabelOnStyleData) {
      this._tiltLabelOnStyleData = () => {
        this._mapboxSymbolVisibilityBackup = null;
        this._tiltLabelSyncLastTilted = null;
        try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
      };
    }
    // Pitch / pitchend only: `move` fires every camera frame during easeTo(tilt) and forced full
    // symbol-layer scans — main cause of flicker with terrain. Pan/zoom do not change pitch.
    gl.on('pitch', this._tiltLabelSyncOnMove);
    gl.on('pitchend', this._tiltLabelSyncOnMove);
    gl.on('styledata', this._tiltLabelOnStyleData);
    try { this._syncTiltLabelSuppressionFromPitch(); } catch (_) {}
  }

  _applyTiltLabelMapClass(tilted) {
    const el = document.getElementById('map');
    if (el) el.classList.toggle('map-tilt-suppresses-labels', !!tilted);
  }

  _restoreAllMapboxTextSymbolsForTilt() {
    const gl = this._getActiveVectorMap();
    const backup = this._mapboxSymbolVisibilityBackup;
    this._mapboxSymbolVisibilityBackup = null;
    if (!gl || !backup) return;
    Object.keys(backup).forEach((id) => {
      try {
        if (!gl.getLayer || !gl.getLayer(id)) return;
        gl.setLayoutProperty(id, 'visibility', backup[id] || 'visible');
      } catch (_) {}
    });
  }

  _hideMapboxTextSymbolsForTilt(gl) {
    let style = null;
    try { style = gl.getStyle && gl.getStyle(); } catch (_) {}
    const layers = (style && Array.isArray(style.layers)) ? style.layers : [];
    if (!layers.length) return;
    if (!this._mapboxSymbolVisibilityBackup) this._mapboxSymbolVisibilityBackup = {};
    const backup = this._mapboxSymbolVisibilityBackup;
    layers.forEach((layer) => {
      if (!layer || layer.type !== 'symbol') return;
      const id = layer.id;
      if (!id) return;
      let hasText = layer.layout && layer.layout['text-field'] != null;
      if (!hasText) {
        try { hasText = gl.getLayoutProperty(id, 'text-field') != null; } catch (_) {}
      }
      if (!hasText) return;
      if (String(id).indexOf('touch-') === 0) return;
      try {
        if (!gl.getLayer(id)) return;
        if (backup[id] === undefined) {
          let v = 'visible';
          try { v = gl.getLayoutProperty(id, 'visibility') || 'visible'; } catch (_) {}
          backup[id] = v;
        }
        gl.setLayoutProperty(id, 'visibility', 'none');
      } catch (_) {}
    });
  }

  _syncTiltLabelSuppressionFromPitch() {
    const mapCfg = window.TOUCH_CONFIG?.map || {};
    if (mapCfg.hideLabelsWhenTilted === false) {
      this._tiltLabelSyncLastTilted = null;
      this._applyTiltLabelMapClass(false);
      this._restoreAllMapboxTextSymbolsForTilt();
      return;
    }
    const gl = this._getActiveVectorMap();
    const minP = Math.max(0, Number(mapCfg.tiltLabelHideMinPitch) || 5);
    const pitchDeg = gl && typeof gl.getPitch === 'function' ? Number(gl.getPitch()) : 0;
    const tilted = !!(gl && Number.isFinite(pitchDeg) && pitchDeg >= minP);
    if (this._tiltLabelSyncLastTilted !== null && tilted === this._tiltLabelSyncLastTilted) {
      return;
    }
    this._tiltLabelSyncLastTilted = tilted;
    this._applyTiltLabelMapClass(tilted);
    if (!gl) {
      this._restoreAllMapboxTextSymbolsForTilt();
      return;
    }
    if (tilted) this._hideMapboxTextSymbolsForTilt(gl);
    else this._restoreAllMapboxTextSymbolsForTilt();
  }

  removeZoomControl() {
    this._removeMapCornerDockControl();
    if (this.map && this.map.zoomControl) {
      try {
        this.map.removeControl(this.map.zoomControl);
      } catch (_) {}
    }
  }

  // Get current zoom level
  getZoom() {
    return this.map.getZoom();
  }

  /** Minimum zoom at which country/city/sea/custom labels are shown. Below this they are hidden (Google-style). */
  getMinZoomForLabels() {
    return Math.max(0, parseInt(window.TOUCH_CONFIG?.map?.minZoomForLabels, 10) || 4);
  }

  /** Max screen-pixel radius labels may be dragged from their anchor (config `map.labelDragMaxPixels`). */
  getLabelDragMaxPixels() {
    const v = window.TOUCH_CONFIG?.map?.labelDragMaxPixels;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 120;
  }

  /** Max pixel drag for basemap sea labels only (`map.seaLabelDragMaxPixels`, default 12). */
  getSeaLabelDragMaxPixels() {
    const v = window.TOUCH_CONFIG?.map?.seaLabelDragMaxPixels;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 12;
  }

  /** Max pixel drag for country labels only (fallback if bounds unavailable). */
  getCountryLabelDragMaxPixels() {
    const v = window.TOUCH_CONFIG?.map?.countryLabelDragMaxPixels;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 300;
  }

  /** Constrain country label to actual country geographic bounds (curPt/basePt in layer pixel space). */
  _constrainCountryLabelToCountryBounds(marker, curPt, basePt) {
    // Get country bounds from country-highlight system if available
    const countryHighlight = window.countryHighlight;
    if (!countryHighlight || !marker.countryCode) {
      // Fallback to fixed radius if bounds not available
      let dx = curPt.x - basePt.x;
      let dy = curPt.y - basePt.y;
      return this.clampLabelPixelDelta(dx, dy, this.getCountryLabelDragMaxPixels());
    }

    // Get the country bounds for this specific country
    const bounds = this._getCountryBoundsForMarker(marker.countryCode);
    if (!bounds || !bounds.isValid()) {
      // Fallback to fixed radius
      let dx = curPt.x - basePt.x;
      let dy = curPt.y - basePt.y;
      return this.clampLabelPixelDelta(dx, dy, this.getCountryLabelDragMaxPixels());
    }

    const boundsNE = this.map.latLngToLayerPoint(bounds.getNorthEast());
    const boundsSW = this.map.latLngToLayerPoint(bounds.getSouthWest());
    const minX = Math.min(boundsNE.x, boundsSW.x);
    const maxX = Math.max(boundsNE.x, boundsSW.x);
    const minY = Math.min(boundsNE.y, boundsSW.y);
    const maxY = Math.max(boundsNE.y, boundsSW.y);
    const padding = 10;
    const constrainedX = Math.max(minX + padding, Math.min(maxX - padding, curPt.x));
    const constrainedY = Math.max(minY + padding, Math.min(maxY - padding, curPt.y));

    return {
      dx: constrainedX - basePt.x,
      dy: constrainedY - basePt.y
    };
  }

  /** Get country bounds for a specific country code */
  _getCountryBoundsForMarker(countryCode) {
    const countryHighlight = window.countryHighlight;
    if (!countryHighlight) return null;
    
    // First try to get bounds from active selection if this country is selected
    if (countryHighlight._selectionBoundsRect && countryHighlight._selectionBoxIso === countryCode) {
      return countryHighlight._selectionBoundsRect.getBounds();
    }
    
    // Try to get bounds from the country highlight system
    const glMap = countryHighlight._getActiveMapboxMap ? countryHighlight._getActiveMapboxMap() : null;
    if (!glMap) return null;
    
    // Make sure the map is loaded before trying to query features
    if (!glMap.loaded()) return null;
    
    return countryHighlight._tryCountryBoundsFromMapboxSource ? 
      countryHighlight._tryCountryBoundsFromMapboxSource(glMap, countryCode) : null;
  }

  /** Clamp (dx,dy) to length <= maxPx (preserves direction). */
  clampLabelPixelDelta(dx, dy, maxPx) {
    const maxR = Number(maxPx) > 0 ? Number(maxPx) : this.getLabelDragMaxPixels();
    const x = Number(dx) || 0;
    const y = Number(dy) || 0;
    const len = Math.hypot(x, y);
    if (len <= maxR || len < 1e-6) return { dx: x, dy: y };
    const s = maxR / len;
    return { dx: x * s, dy: y * s };
  }

  _latLngWithPixelOffsetForLabels(baseLat, baseLng, dx, dy) {
    if (!this.map || baseLat == null || baseLng == null) return L.latLng(baseLat, baseLng);
    const ddx = Number(dx) || 0;
    const ddy = Number(dy) || 0;
    if (ddx === 0 && ddy === 0) return L.latLng(baseLat, baseLng);
    try {
      const baseLp = this.map.latLngToLayerPoint(L.latLng(baseLat, baseLng));
      return this.map.layerPointToLatLng(L.point(baseLp.x + ddx, baseLp.y + ddy));
    } catch (_) {
      return L.latLng(baseLat, baseLng);
    }
  }

  _notifyScenePresetDirtyFromLabels() {
    try {
      const ch = window.countryHighlight;
      if (ch && typeof ch._notifyScenePresetDirty === 'function') ch._notifyScenePresetDirty();
    } catch (_) {}
  }

  /** Persist basemap label pixel nudges into `touch_basemap_settings` (same as Scene panel Basemap autosave). */
  _persistBasemapLabelOffsetsToStorage() {
    try {
      const app = window.app || window._appInstance;
      if (app && typeof app._saveBasemapSettings === 'function') app._saveBasemapSettings();
    } catch (_) {}
  }

  _syncBasemapMarkerLatLng(m) {
    if (!m || m._labelAnchorLat == null || m._labelAnchorLng == null || !this.map) return;
    const dx = Number(m.labelOffsetDx) || 0;
    const dy = Number(m.labelOffsetDy) || 0;
    const ll = this._latLngWithPixelOffsetForLabels(m._labelAnchorLat, m._labelAnchorLng, dx, dy);
    // Zero pixel offset: skip setLatLng if already at anchor (avoids redundant Leaflet updates every moveend/zoomend).
    if (dx === 0 && dy === 0) {
      try {
        const cur = m.getLatLng();
        if (cur && Math.abs(cur.lat - ll.lat) < 1e-9 && Math.abs(cur.lng - ll.lng) < 1e-9) return;
      } catch (_) {}
    }
    try { m.setLatLng(ll); } catch (_) {}
  }

  _refreshBasemapLabelMarkerPositionsFromOffsets() {
    if (!this.map) return;
    // Always resync: anchor+pixel labels encode offset in layer space.
    (this._countryMarkers || []).forEach(marker => this._syncBasemapMarkerLatLng(marker));
    (this._cityMarkers || []).forEach(marker => this._syncBasemapMarkerLatLng(marker));
    (this._seaLabelMarkers || []).forEach(marker => this._syncBasemapMarkerLatLng(marker));
    // FILLS country pills use the same anchor+offset model; refresh after basemap so zoom/pan never uses a stale base.
    try {
      const ch = window.countryHighlight;
      if (ch && typeof ch._refreshFillLabelAnchorsFromOffsets === 'function') {
        ch._refreshFillLabelAnchorsFromOffsets();
      }
    } catch (_) {}
  }

  /**
   * Custom map labels use the same placement model as story markers: geographic lat/lng only
   * (no max-radius clamp, no anchor+pixel re-sync on pan/zoom).
   * anchor/offset fields are kept in JSON for backward compatibility but are normalized to lat/lng.
   */
  _normalizeCustomLabelEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw.id || ('cl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
    const text = String(raw.text || '').trim() || 'Label';
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      id,
      text,
      lat,
      lng,
      anchorLat: lat,
      anchorLng: lng,
      labelOffsetDx: 0,
      labelOffsetDy: 0
    };
  }

  _isBasemapLabelsDraggable() {
    return !!(typeof document !== 'undefined' && document.body
      && !document.body.classList.contains('mode-onair'));
  }

  _bindCountryBasemapLabelDrag(marker) {
    if (!marker || marker._touchCountryBasemapDragBound) return;
    marker._touchCountryBasemapDragBound = true;
    const self = this;
    
    marker.on('dragend', function() {
      if (!self.map || marker._labelAnchorLat == null || marker._labelAnchorLng == null) return;
      const basePt = self.map.latLngToLayerPoint(L.latLng(marker._labelAnchorLat, marker._labelAnchorLng));
      const curPt = self.map.latLngToLayerPoint(marker.getLatLng());

      // For countries, try to use actual country bounds instead of fixed radius
      const constrainedPos = self._constrainCountryLabelToCountryBounds(marker, curPt, basePt);
      const snapped = self.map.layerPointToLatLng(L.point(basePt.x + constrainedPos.dx, basePt.y + constrainedPos.dy));
      if (snapped && Number.isFinite(snapped.lat) && Number.isFinite(snapped.lng)) {
        marker._labelAnchorLat = snapped.lat;
        marker._labelAnchorLng = snapped.lng;
        marker.labelOffsetDx = 0;
        marker.labelOffsetDy = 0;
        try { marker.setLatLng(snapped); } catch (_) {}
      }
      self._syncBasemapMarkerLatLng(marker);
      self._notifyScenePresetDirtyFromLabels();
      self._persistBasemapLabelOffsetsToStorage();
      try {
        const ch = window.countryHighlight;
        if (ch && typeof ch._refreshFillLabelAnchorsFromOffsets === 'function') {
          ch._refreshFillLabelAnchorsFromOffsets();
        }
      } catch (_) {}
    });
  }

  _bindCityBasemapLabelDrag(marker) {
    if (!marker || marker._touchCityBasemapDragBound) return;
    marker._touchCityBasemapDragBound = true;
    const self = this;
    marker.on('dragend', function() {
      if (!self.map || marker._labelAnchorLat == null || marker._labelAnchorLng == null) return;
      const basePt = self.map.latLngToLayerPoint(L.latLng(marker._labelAnchorLat, marker._labelAnchorLng));
      const curPt = self.map.latLngToLayerPoint(marker.getLatLng());
      let dx = curPt.x - basePt.x;
      let dy = curPt.y - basePt.y;
      const c = self.clampLabelPixelDelta(dx, dy, self.getLabelDragMaxPixels());
      const snapped = self.map.layerPointToLatLng(L.point(basePt.x + c.dx, basePt.y + c.dy));
      if (snapped && Number.isFinite(snapped.lat) && Number.isFinite(snapped.lng)) {
        marker._labelAnchorLat = snapped.lat;
        marker._labelAnchorLng = snapped.lng;
        marker.labelOffsetDx = 0;
        marker.labelOffsetDy = 0;
        try { marker.setLatLng(snapped); } catch (_) {}
      }
      self._syncBasemapMarkerLatLng(marker);
      self._notifyScenePresetDirtyFromLabels();
      self._persistBasemapLabelOffsetsToStorage();
    });
  }

  _bindSeaBasemapLabelDrag(marker) {
    if (!marker || marker._touchSeaBasemapDragBound) return;
    marker._touchSeaBasemapDragBound = true;
    const self = this;
    const maxPx = () => self.getSeaLabelDragMaxPixels();
    
    // Live drag constraint during movement
    marker.on('drag', function() {
      if (!self.map || marker._labelAnchorLat == null || marker._labelAnchorLng == null) return;
      const basePt = self.map.latLngToContainerPoint(L.latLng(marker._labelAnchorLat, marker._labelAnchorLng));
      const curPt = self.map.latLngToContainerPoint(marker.getLatLng());
      let dx = curPt.x - basePt.x;
      let dy = curPt.y - basePt.y;
      const c = self.clampLabelPixelDelta(dx, dy, maxPx());
      if (Math.abs(c.dx - dx) > 0.1 || Math.abs(c.dy - dy) > 0.1) {
        const constrainedLatLng = self._latLngWithPixelOffsetForLabels(marker._labelAnchorLat, marker._labelAnchorLng, c.dx, c.dy);
        marker.setLatLng(constrainedLatLng);
      }
    });
    
    marker.on('dragend', function() {
      if (!self.map || marker._labelAnchorLat == null || marker._labelAnchorLng == null) return;
      const basePt = self.map.latLngToContainerPoint(L.latLng(marker._labelAnchorLat, marker._labelAnchorLng));
      const curPt = self.map.latLngToContainerPoint(marker.getLatLng());
      let dx = curPt.x - basePt.x;
      let dy = curPt.y - basePt.y;
      const c = self.clampLabelPixelDelta(dx, dy, maxPx());
      marker.labelOffsetDx = c.dx;
      marker.labelOffsetDy = c.dy;
      self._syncBasemapMarkerLatLng(marker);
      self._notifyScenePresetDirtyFromLabels();
      self._persistBasemapLabelOffsetsToStorage();
      try { self._scheduleSeaLabelCollisionResolve(); } catch (_) {}
    });
  }

  /**
   * Enable/disable drag on basemap country + city/capital label markers (Scene panel edit mode vs ON AIR).
   */
  setBasemapLabelsDraggable(enable) {
    const on = !!enable;
    const fn = on ? 'enable' : 'disable';
    const apply = (arr) => {
      (arr || []).forEach(m => {
        if (!m || !m.dragging || typeof m.dragging[fn] !== 'function') return;
        try { m.dragging[fn](); } catch (_) {}
      });
    };
    apply(this._countryMarkers);
    apply(this._cityMarkers);
    apply(this._seaLabelMarkers);
  }

  /**
   * Serialized for localStorage `touch_basemap_settings.basemapLabelOffsets`.
   * Rows use either geographic anchor { iso3|key, lat, lng } (zoom-stable, same idea as fill labels)
   * or legacy { dx, dy } from the Natural Earth anchor.
   */
  getBasemapLabelOffsetsForSave() {
    const round1 = (n) => Math.round(Number(n) * 10) / 10;
    const round5 = (n) => parseFloat(Number(n).toFixed(5));
    const maxR = this.getLabelDragMaxPixels();
    const countries = [];
    (this._countryMarkers || []).forEach(m => {
      const iso3 = (m._iso3 && String(m._iso3).toUpperCase()) || '';
      if (!iso3) return;
      const rawDx = Number(m.labelOffsetDx) || 0;
      const rawDy = Number(m.labelOffsetDy) || 0;
      const c = this.clampLabelPixelDelta(rawDx, rawDy, maxR);
      if (c.dx !== 0 || c.dy !== 0) {
        countries.push({ iso3: iso3, dx: round1(c.dx), dy: round1(c.dy) });
        return;
      }
      const olat = m._basemapOriginLat;
      const olng = m._basemapOriginLng;
      const alat = Number(m._labelAnchorLat);
      const alng = Number(m._labelAnchorLng);
      if (!Number.isFinite(olat) || !Number.isFinite(olng) || !Number.isFinite(alat) || !Number.isFinite(alng)) return;
      if (Math.abs(alat - olat) < 1e-6 && Math.abs(alng - olng) < 1e-6) return;
      countries.push({ iso3: iso3, lat: round5(alat), lng: round5(alng) });
    });
    const cities = [];
    (this._cityMarkers || []).forEach(m => {
      const key = m._cityLabelKey || '';
      if (!key) return;
      const rawDx = Number(m.labelOffsetDx) || 0;
      const rawDy = Number(m.labelOffsetDy) || 0;
      const cl = this.clampLabelPixelDelta(rawDx, rawDy, maxR);
      if (cl.dx !== 0 || cl.dy !== 0) {
        cities.push({
          key,
          name: m._cityName || '',
          adm0: (m._cityAdm0A3 && String(m._cityAdm0A3).toUpperCase()) || '',
          dx: round1(cl.dx),
          dy: round1(cl.dy)
        });
        return;
      }
      const olat = m._basemapOriginLat;
      const olng = m._basemapOriginLng;
      const alat = Number(m._labelAnchorLat);
      const alng = Number(m._labelAnchorLng);
      if (!Number.isFinite(olat) || !Number.isFinite(olng) || !Number.isFinite(alat) || !Number.isFinite(alng)) return;
      if (Math.abs(alat - olat) < 1e-6 && Math.abs(alng - olng) < 1e-6) return;
      cities.push({
        key,
        name: m._cityName || '',
        adm0: (m._cityAdm0A3 && String(m._cityAdm0A3).toUpperCase()) || '',
        lat: round5(alat),
        lng: round5(alng)
      });
    });
    const maxSea = this.getSeaLabelDragMaxPixels();
    const seas = [];
    (this._seaLabelMarkers || []).forEach(m => {
      const rawDx = Number(m.labelOffsetDx) || 0;
      const rawDy = Number(m.labelOffsetDy) || 0;
      const cl = this.clampLabelPixelDelta(rawDx, rawDy, maxSea);
      if (cl.dx === 0 && cl.dy === 0) return;
      const key = m._seaLabelKey || '';
      if (!key) return;
      seas.push({
        key,
        name: m._seaNameEn || '',
        dx: round1(cl.dx),
        dy: round1(cl.dy)
      });
    });
    if (countries.length === 0 && cities.length === 0 && seas.length === 0) return undefined;
    const out = {};
    if (countries.length > 0 || cities.length > 0) {
      out.countries = countries;
      out.cities = cities;
    }
    if (seas.length > 0) out.seas = seas;
    return out;
  }

  /** True if payload has no country/city/sea offset rows (empty object counts as empty). */
  isBasemapLabelOffsetsPayloadEmpty(payload) {
    if (payload == null || typeof payload !== 'object') return true;
    const nc = Array.isArray(payload.countries) ? payload.countries.length : 0;
    const nci = Array.isArray(payload.cities) ? payload.cities.length : 0;
    const ns = Array.isArray(payload.seas) ? payload.seas.length : 0;
    return nc + nci + ns === 0;
  }

  _tryApplyPendingBasemapLabelOffsets() {
    const payload = this._pendingBasemapLabelOffsets;
    if (!payload || typeof payload !== 'object' || !this.map) return;
    const hasCountries = Object.prototype.hasOwnProperty.call(payload, 'countries');
    const hasCities = Object.prototype.hasOwnProperty.call(payload, 'cities');
    const hasSeas = Object.prototype.hasOwnProperty.call(payload, 'seas');
    if (!hasCountries && !hasCities && !hasSeas) {
      this._pendingBasemapLabelOffsets = null;
      return;
    }
    const countriesReady = !hasCountries || (this._countryMarkers && this._countryMarkers.length > 0);
    const citiesReady = !hasCities || (this._cityMarkers && this._cityMarkers.length > 0);
    const seasReady = !hasSeas || (this._seaLabelMarkers && this._seaLabelMarkers.length > 0);

    // Apply each section as soon as its markers exist (sea labels no longer wait for GeoJSON countries).
    if (hasSeas && seasReady) {
      this._applyBasemapLabelOffsetsPayload({ seas: payload.seas });
    }
    if (hasCountries && countriesReady) {
      this._applyBasemapLabelOffsetsPayload({ countries: payload.countries });
    }
    if (hasCities && citiesReady) {
      this._applyBasemapLabelOffsetsPayload({ cities: payload.cities });
    }

    if (!countriesReady || !citiesReady || !seasReady) return;

    this._pendingBasemapLabelOffsets = null;
  }

  _applyBasemapLabelOffsetsPayload(payload) {
    if (!payload || typeof payload !== 'object' || !this.map) return;
    const hasCountries = Object.prototype.hasOwnProperty.call(payload, 'countries');
    const hasCities = Object.prototype.hasOwnProperty.call(payload, 'cities');
    const hasSeas = Object.prototype.hasOwnProperty.call(payload, 'seas');
    if (!hasCountries && !hasCities && !hasSeas) return;
    const maxR = this.getLabelDragMaxPixels();
    const maxSea = this.getSeaLabelDragMaxPixels();
    const byIso = new Map();
    if (hasCountries) {
      (payload.countries || []).forEach(row => {
        const iso3 = row && String(row.iso3 || '').toUpperCase();
        if (!iso3) return;
        byIso.set(iso3, row);
      });
    }
    const byKey = new Map();
    if (hasCities) {
      (payload.cities || []).forEach(row => {
        const key = row && String(row.key || '').trim();
        if (!key) return;
        byKey.set(key, row);
      });
    }
    const bySeaKey = new Map();
    if (hasSeas) {
      (payload.seas || []).forEach(row => {
        const key = row && String(row.key || '').trim();
        if (!key) return;
        const c = this.clampLabelPixelDelta(Number(row.dx) || 0, Number(row.dy) || 0, maxSea);
        bySeaKey.set(key, c);
      });
    }
    if (hasCountries) {
      (this._countryMarkers || []).forEach(m => {
        const iso3 = (m._iso3 && String(m._iso3).toUpperCase()) || '';
        const row = byIso.get(iso3);
        if (!row) {
          m.labelOffsetDx = 0;
          m.labelOffsetDy = 0;
          if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
            m._labelAnchorLat = m._basemapOriginLat;
            m._labelAnchorLng = m._basemapOriginLng;
          }
        } else {
          const la = row.lat != null ? Number(row.lat) : NaN;
          const lo = row.lng != null ? Number(row.lng) : NaN;
          if (Number.isFinite(la) && Number.isFinite(lo)) {
            m._labelAnchorLat = la;
            m._labelAnchorLng = lo;
            m.labelOffsetDx = 0;
            m.labelOffsetDy = 0;
          } else {
            if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
              m._labelAnchorLat = m._basemapOriginLat;
              m._labelAnchorLng = m._basemapOriginLng;
            }
            const c = this.clampLabelPixelDelta(Number(row.dx) || 0, Number(row.dy) || 0, maxR);
            m.labelOffsetDx = c.dx;
            m.labelOffsetDy = c.dy;
          }
        }
        this._syncBasemapMarkerLatLng(m);
      });
    }
    if (hasCities) {
      (this._cityMarkers || []).forEach(m => {
        const k = m._cityLabelKey || '';
        const row = byKey.get(k);
        if (!row) {
          m.labelOffsetDx = 0;
          m.labelOffsetDy = 0;
          if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
            m._labelAnchorLat = m._basemapOriginLat;
            m._labelAnchorLng = m._basemapOriginLng;
          }
        } else {
          const la = row.lat != null ? Number(row.lat) : NaN;
          const lo = row.lng != null ? Number(row.lng) : NaN;
          if (Number.isFinite(la) && Number.isFinite(lo)) {
            m._labelAnchorLat = la;
            m._labelAnchorLng = lo;
            m.labelOffsetDx = 0;
            m.labelOffsetDy = 0;
          } else {
            if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
              m._labelAnchorLat = m._basemapOriginLat;
              m._labelAnchorLng = m._basemapOriginLng;
            }
            const c = this.clampLabelPixelDelta(Number(row.dx) || 0, Number(row.dy) || 0, maxR);
            m.labelOffsetDx = c.dx;
            m.labelOffsetDy = c.dy;
          }
        }
        this._syncBasemapMarkerLatLng(m);
      });
    }
    if (hasSeas) {
      (this._seaLabelMarkers || []).forEach(m => {
        const k = m._seaLabelKey || '';
        const off = bySeaKey.get(k);
        if (!off) {
          m.labelOffsetDx = 0;
          m.labelOffsetDy = 0;
        } else {
          m.labelOffsetDx = off.dx;
          m.labelOffsetDy = off.dy;
        }
        this._syncBasemapMarkerLatLng(m);
      });
      try { this._scheduleSeaLabelCollisionResolve(); } catch (_) {}
    }
  }

  /**
   * Restore basemap label nudges from saved JSON (localStorage or legacy preset); retries when GeoJSON finishes loading.
   */
  applyBasemapLabelOffsetsFromStory(payload) {
    if (!this.map) return;
    if (payload == null || typeof payload !== 'object') return;
    if (this.isBasemapLabelOffsetsPayloadEmpty(payload)) {
      this.clearBasemapLabelOffsets();
      return;
    }
    this._pendingBasemapLabelOffsets = payload;
    this._tryApplyPendingBasemapLabelOffsets();
  }

  /** Reset all basemap label pixel nudges (e.g. preset has no saved offsets). */
  clearBasemapLabelOffsets() {
    this._pendingBasemapLabelOffsets = null;
    (this._countryMarkers || []).forEach(m => {
      m.labelOffsetDx = 0;
      m.labelOffsetDy = 0;
      if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
        m._labelAnchorLat = m._basemapOriginLat;
        m._labelAnchorLng = m._basemapOriginLng;
      }
      this._syncBasemapMarkerLatLng(m);
    });
    (this._cityMarkers || []).forEach(m => {
      m.labelOffsetDx = 0;
      m.labelOffsetDy = 0;
      if (m._basemapOriginLat != null && m._basemapOriginLng != null) {
        m._labelAnchorLat = m._basemapOriginLat;
        m._labelAnchorLng = m._basemapOriginLng;
      }
      this._syncBasemapMarkerLatLng(m);
    });
    (this._seaLabelMarkers || []).forEach(m => {
      m.labelOffsetDx = 0;
      m.labelOffsetDy = 0;
      this._syncBasemapMarkerLatLng(m);
    });
    try { this._scheduleSeaLabelCollisionResolve(); } catch (_) {}
  }

  // Set map view
  setView(latlng, zoom) {
    if (this.map) {
      this.map.setView(latlng, zoom);
    }
  }

  // Fly to location with smooth animation (Leaflet flyTo).
  // Never toggle maxBounds around flyTo — clearing/restoring maxBounds during flyTo breaks
  // mapbox-gl-leaflet (tiles / GL surface go blank until reload).
  flyTo(latlng, zoom, options = {}) {
    if (!this.map) return;
    const defaultOptions = {
      duration: 1.8,
      easeLinearity: 0.5
    };
    const merged = { ...defaultOptions, ...options };
    let ll = latlng;
    try {
      if (typeof L !== 'undefined' && L.latLng) ll = L.latLng(latlng);
    } catch (_) {}
    const z = Number(zoom);
    const lat = ll != null && (typeof ll.lat === 'function' ? ll.lat() : ll.lat);
    const lng = ll != null && (typeof ll.lng === 'function' ? ll.lng() : ll.lng);
    if (!Number.isFinite(z) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return;
    }
    const map = this.map;
    try {
      map.flyTo(ll, z, merged);
      this._scheduleViewportSyncAfterMapAnimation(map, Number(merged.duration) || 0.8);
    } catch (err) {
      try {
        map.setView([lat, lng], z, { animate: false });
      } catch (_) {}
      try {
        this.bumpMapViewportSync();
        const gl = this._getActiveVectorMap();
        if (gl && typeof gl.triggerRepaint === 'function') gl.triggerRepaint();
      } catch (_) {}
    }
  }

  /**
   * Toolbar / corner +/- : Mapbox vector uses Leaflet flyTo (smooth zoom; mapbox-gl-leaflet `_update` patch
   * keeps GL in sync). Esri / raster uses instant setZoom only (no viewport sync burst — avoids flicker).
   * @param {number} sign +1 zoom in, -1 zoom out
   */
  applyStepZoomForButtons(sign) {
    if (!this.map) return;
    const s = Number(sign);
    if (s !== 1 && s !== -1) return;
    const mapCfgZoom = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const zoomSnap = typeof this.map.options.zoomSnap === 'number' ? this.map.options.zoomSnap : 0.25;
    const step = Math.max(0.25, Math.min(1, parseFloat(mapCfgZoom.zoomButtonStep) || 0.5));
    const curZ = this.map.getZoom();
    if (!Number.isFinite(curZ)) return;
    const raw = curZ + s * step;
    const snapped = Math.round(raw / zoomSnap) * zoomSnap;
    const newZ = Math.max(this.map.getMinZoom(), Math.min(this.map.getMaxZoom(), snapped));
    if (!Number.isFinite(newZ) || Math.abs(newZ - curZ) < 1e-4) return;

    if (this._isVectorBasemapActive()) {
      let duration = parseFloat(mapCfgZoom.zoomButtonFlyDuration);
      if (!Number.isFinite(duration)) duration = parseFloat(mapCfgZoom.zoomFlyDuration);
      if (!Number.isFinite(duration)) duration = 0.68;
      duration = Math.max(0.22, Math.min(4, duration));
      const ease = Math.max(0.1, parseFloat(mapCfgZoom.zoomFlyEaseLinearity) || 0.25);
      try {
        this.flyTo(this.map.getCenter(), newZ, { duration, easeLinearity: ease });
      } catch (_) {
        try {
          this.map.setZoom(newZ, { animate: false });
        } catch (e2) {
          try {
            this.map.setView(this.map.getCenter(), newZ, { animate: false });
          } catch (_) {}
        }
        this._repairMapboxGlLeafletAfterInstantZoom();
        try {
          this.scheduleMapViewportSyncPasses();
        } catch (_) {}
      }
      return;
    }

    // Esri / default raster: instant zoom only. Do not call scheduleMapViewportSyncPasses or repeated
    // invalidateSize here — that reflows the tile pane after every +/- and reads as a full-screen flicker.
    try {
      this.map.setZoom(newZ, { animate: false });
    } catch (_) {
      try {
        this.map.setView(this.map.getCenter(), newZ, { animate: false });
      } catch (_) {}
    }
  }

  // Pan to location
  panTo(latlng, options = {}) {
    if (this.map) {
      this.map.panTo(latlng, options);
    }
  }

  // Fit bounds
  fitBounds(bounds, options = {}) {
    if (this.map) {
      this.map.fitBounds(bounds, options);
    }
  }

  // Get map bounds
  getBounds() {
    return this.map ? this.map.getBounds() : null;
  }

  // Convert lat/lng to screen coordinates
  latLngToContainerPoint(latlng) {
    return this.map ? this.map.latLngToContainerPoint(latlng) : null;
  }

  // Convert screen coordinates to lat/lng
  containerPointToLatLng(point) {
    return this.map ? this.map.containerPointToLatLng(point) : null;
  }

  // Get distance between two points in meters
  distance(latlng1, latlng2) {
    return this.map ? this.map.distance(latlng1, latlng2) : null;
  }

  // Check if layer exists on map
  hasLayer(layer) {
    return this.map ? this.map.hasLayer(layer) : false;
  }

  // Add layer to map
  addLayer(layer) {
    if (this.map && layer) {
      this.map.addLayer(layer);
    }
  }

  // Remove layer from map
  removeLayer(layer) {
    if (this.map && layer && this.hasLayer(layer)) {
      this.map.removeLayer(layer);
    }
  }

  // ── Custom map labels (global; shown on all presets; configured on Scene panel Basemap tab) ─
  _makeCustomLabelIcon(text) {
    const safe = String(text || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const style = this._customLabelStyle || {};
    const showPill = style.showPill !== false;
    const bg = (style.fillColor || '#ffffff').replace(/"/g, '&quot;');
    const color = (style.textColor || '#1565C0').replace(/"/g, '&quot;');
    const baseFontSize = Math.max(12, Math.min(48, Math.round((parseInt(style.fontSize, 10) || 14) / 4) * 4));
    const refZoom = 8;
    const zoom = this.map ? this.map.getZoom() : refZoom;
    const scale = Math.pow(2, (zoom - refZoom) * 0.22);
    const fontSize = Math.max(8, Math.min(36, Math.round(baseFontSize * scale)));
    const padStr = (style.pillPadding || '2 10').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0);
    const padV = padStr.length >= 1 ? padStr[0] : 2;
    const padH = padStr.length >= 2 ? padStr[1] : 10;
    // Respect 0px — do not clamp to minimums (old Math.max(2)/Math.max(4) made "0" still look padded).
    const padCss = Math.max(0, Math.round(padV * scale)) + 'px ' + Math.max(0, Math.round(padH * scale)) + 'px';
    const baseStyle = 'color:' + color + ';font-size:' + fontSize + 'px;text-align:center;white-space:pre-line;line-height:1.2;';
    const styleStr = showPill
      ? 'background:color-mix(in srgb, ' + bg + ' calc(var(--touch-op-custom, 1) * 100%), transparent);padding:' + padCss + ';' + baseStyle
      : baseStyle;
    const pillClass = showPill ? 'touch-custom-label-pill' : 'touch-custom-label-pill touch-custom-label-no-pill';
    return L.divIcon({
      html: '<div class="touch-gl-tilt-nudge"><div class="' + pillClass + '" style="' + styleStr + '"><span style="color:inherit;font-size:inherit;">' + safe + '</span></div></div>',
      className: 'touch-custom-label-icon',
      iconSize: [200, 36],
      iconAnchor: [100, 18]
      // No pane: use default markerPane so labels move with zoom/pan like story markers
    });
  }

  getCustomLabelStyle() {
    return { ...(this._customLabelStyle || { fillColor: '#ffffff', textColor: '#1565C0', fontSize: 14, showPill: true, pillPadding: '2 10' }) };
  }

  setCustomLabelStyle(style) {
    if (!style || typeof style !== 'object') return;
    if (!this._customLabelStyle) this._customLabelStyle = { fillColor: '#ffffff', textColor: '#1565C0', fontSize: 14, showPill: true, pillPadding: '2 10' };
    if (style.fillColor != null) this._customLabelStyle.fillColor = String(style.fillColor);
    if (style.textColor != null) this._customLabelStyle.textColor = String(style.textColor);
    if (style.fontSize != null) this._customLabelStyle.fontSize = Math.max(12, Math.min(48, Math.round((parseInt(style.fontSize, 10) || 14) / 4) * 4));
    if (style.showPill != null) this._customLabelStyle.showPill = !!style.showPill;
    if (style.pillPadding != null) this._customLabelStyle.pillPadding = String(style.pillPadding).trim() || '2 10';
  }

  refreshCustomLabelIcons() {
    this._customLabelsLayer.eachLayer(m => {
      const id = m._customLabelId;
      const o = (this._customLabelsData || []).find(x => x.id === id);
      if (o) m.setIcon(this._makeCustomLabelIcon(o.text));
    });
  }

  _customLabelMarkerExists(id) {
    if (!this._customLabelsLayer) return false;
    let found = false;
    this._customLabelsLayer.eachLayer(m => {
      if (m._customLabelId === id) found = true;
    });
    return found;
  }

  /** Fade custom labels in when crossing min zoom upward (same timing as country/city markers). */
  _applyCustomLabelsZoomFadeIn() {
    if (!this._customLabelsLayer) return;
    this._customLabelsLayer.eachLayer(m => {
      const el = m._icon;
      if (!el) return;
      el.style.pointerEvents = '';
      if (this._labelMarkersFadeInMode) {
        const d = this._LABEL_FADE_MS;
        el.style.transition = `opacity ${d}ms ease-out`;
        el.style.opacity = '0';
      } else {
        this._fadeInLabelMarker(m);
      }
    });
  }

  /** Fade custom labels out when crossing min zoom downward (same timing as country/city markers). */
  _applyCustomLabelsZoomFadeOut() {
    if (!this._customLabelsLayer) return;
    const d = this._LABEL_FADE_MS;
    this._customLabelsLayer.eachLayer(m => {
      const el = m._icon;
      if (!el) return;
      if (this._labelMarkersFadeInMode) {
        el.style.transition = '';
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      } else {
        el.style.transition = `opacity ${d}ms ease-out`;
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      }
    });
  }

  _updateCustomLabelsLayerVisibility() {
    if (!this._customLabelsLayer || !this._customLabelsData || this._customLabelsData.length === 0) {
      this._customLabelsWereVisibleByZoom = false;
      return;
    }
    if (this._customLabelsGloballyVisible === false) {
      this._customLabelsWereVisibleByZoom = false;
      if (this.map.hasLayer(this._customLabelsLayer)) this.map.removeLayer(this._customLabelsLayer);
      return;
    }
    const minZoom = this.getMinZoomForLabels();
    const zoom = this.map.getZoom();
    const showByZoom = zoom >= minZoom;
    const prevZoomVisible = this._customLabelsWereVisibleByZoom;
    this._customLabelsWereVisibleByZoom = showByZoom;

    if (!this.map.hasLayer(this._customLabelsLayer)) {
      this._customLabelsLayer.addTo(this.map);
      this._customLabelsData.forEach(o => {
        if (!this._customLabelMarkerExists(o.id)) this._addCustomLabelMarker(o);
      });
    }

    if (showByZoom) {
      this.refreshCustomLabelIcons();
    }

    if (showByZoom && !prevZoomVisible) {
      this._applyCustomLabelsZoomFadeIn();
    } else if (!showByZoom && prevZoomVisible) {
      this._applyCustomLabelsZoomFadeOut();
    } else if (showByZoom && prevZoomVisible) {
      this._customLabelsLayer.eachLayer(m => {
        const el = m._icon;
        if (!el) return;
        el.style.pointerEvents = '';
        el.style.opacity = '1';
      });
    } else {
      this._customLabelsLayer.eachLayer(m => {
        const el = m._icon;
        if (!el) return;
        el.style.transition = '';
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      });
    }
  }

  /** Show or hide all custom map labels (independent of zoom min). */
  setCustomLabelsGloballyVisible(visible) {
    this._customLabelsGloballyVisible = !!visible;
    this._updateCustomLabelsLayerVisibility();
  }

  getCustomLabelsGloballyVisible() {
    return this._customLabelsGloballyVisible !== false;
  }

  /** Enable or disable dragging on all custom labels (e.g. disable when ON AIR). */
  setCustomLabelsDraggable(enable) {
    if (!this._customLabelsLayer) return;
    const fn = enable ? 'enable' : 'disable';
    this._customLabelsLayer.eachLayer(layer => {
      if (layer.dragging && typeof layer.dragging[fn] === 'function') {
        try { layer.dragging[fn](); } catch (_) {}
      }
    });
  }

  getCustomLabels() {
    return (this._customLabelsData || []).map(o => ({ ...o }));
  }

  setCustomLabels(labels) {
    if (!Array.isArray(labels)) return;
    this._customLabelsData = labels
      .map(o => this._normalizeCustomLabelEntry(o))
      .filter(Boolean);
    this._customLabelsLayer.clearLayers();
    this._customLabelsData.forEach(o => this._addCustomLabelMarker(o));
    this._updateCustomLabelsLayerVisibility();
  }

  _addCustomLabelMarker(o) {
    if (!Number.isFinite(o.lat) || !Number.isFinite(o.lng)) return;
    const icon = this._makeCustomLabelIcon(o.text);
    const m = this.createBasemapMapboxMarkerOrLeaflet([o.lat, o.lng], icon, {
      draggable: true,
      keyboard: false,
      interactive: true
    }, 'center');
    m._customLabelId = o.id;
    const self = this;
    m.on('dragstart', () => {
      if (self.map && self.map.dragging) {
        try { self.map.dragging.disable(); } catch (_) {}
      }
      if (window.app && window.app.getAnimationSystem) {
        const anim = window.app.getAnimationSystem();
        if (anim) anim._markerBeingDragged = true;
      }
    });
    m.on('dragend', () => {
      if (self.map && self.map.dragging) {
        try { self.map.dragging.enable(); } catch (_) {}
      }
      if (window.app && window.app.getAnimationSystem) {
        const anim = window.app.getAnimationSystem();
        if (anim) anim._markerBeingDragged = false;
      }
      const entry = self._customLabelsData.find(x => x.id === o.id);
      if (!entry) return;
      const ll = m.getLatLng();
      entry.lat = ll.lat;
      entry.lng = ll.lng;
      entry.anchorLat = ll.lat;
      entry.anchorLng = ll.lng;
      entry.labelOffsetDx = 0;
      entry.labelOffsetDy = 0;
      self._notifyScenePresetDirtyFromLabels();
      if (self.map && typeof self.map.fire === 'function') {
        self.map.fire('customlabelmoved', { id: o.id, lat: entry.lat, lng: entry.lng });
      }
    });
    this._customLabelsLayer.addLayer(m);
  }

  addCustomLabel(obj) {
    const id = obj.id || 'cl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const text = String(obj.text || '').trim() || 'Label';
    const lat = Number(obj.lat);
    const lng = Number(obj.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const entry = {
      id,
      text,
      lat,
      lng,
      anchorLat: lat,
      anchorLng: lng,
      labelOffsetDx: 0,
      labelOffsetDy: 0
    };
    this._customLabelsData.push(entry);
    this._addCustomLabelMarker(entry);
    this._updateCustomLabelsLayerVisibility();
    return id;
  }

  removeCustomLabel(id) {
    this._customLabelsData = (this._customLabelsData || []).filter(o => o.id !== id);
    const toRemove = [];
    this._customLabelsLayer.eachLayer(l => {
      if (l._customLabelId === id) toRemove.push(l);
    });
    toRemove.forEach(l => this._customLabelsLayer.removeLayer(l));
  }

  updateCustomLabel(id, updates) {
    const o = this._customLabelsData.find(x => x.id === id);
    if (!o) return;
    if (updates.text !== undefined) o.text = String(updates.text).trim() || 'Label';
    if (updates.labelOffsetDx !== undefined) o.labelOffsetDx = Number(updates.labelOffsetDx) || 0;
    if (updates.labelOffsetDy !== undefined) o.labelOffsetDy = Number(updates.labelOffsetDy) || 0;
    if (updates.lat !== undefined) o.lat = Number(updates.lat);
    if (updates.lng !== undefined) o.lng = Number(updates.lng);
    if (updates.anchorLat !== undefined) o.anchorLat = Number(updates.anchorLat);
    if (updates.anchorLng !== undefined) o.anchorLng = Number(updates.anchorLng);
    if (updates.lat !== undefined && updates.anchorLat === undefined) o.anchorLat = o.lat;
    if (updates.lng !== undefined && updates.anchorLng === undefined) o.anchorLng = o.lng;
    if ((updates.lat !== undefined || updates.lng !== undefined)
        && updates.labelOffsetDx === undefined && updates.labelOffsetDy === undefined) {
      o.labelOffsetDx = 0;
      o.labelOffsetDy = 0;
    }
    const toRemove = [];
    this._customLabelsLayer.eachLayer(l => {
      if (l._customLabelId === id) toRemove.push(l);
    });
    toRemove.forEach(l => this._customLabelsLayer.removeLayer(l));
    if (Number.isFinite(o.lat) && Number.isFinite(o.lng)) {
      this._addCustomLabelMarker(o);
    }
  }

  // Get map center
  getCenter() {
    return this.map ? this.map.getCenter() : null;
  }

  // Invalidate map size (useful after container resize)
  invalidateSize() {
    if (this.map) {
      this.map.invalidateSize();
    }
  }

  // Map interaction control methods (required by tool-manager)
  enableMapInteraction() {
    if (this.map) {
      this.map.dragging.enable();
      this.map.scrollWheelZoom.enable();
      this.map.doubleClickZoom.enable();
      this.map.boxZoom.enable();
    }
  }

  disableMapInteraction() {
    if (this.map) {
      this.map.dragging.disable();
      this.map.scrollWheelZoom.disable();
      this.map.doubleClickZoom.disable();
      this.map.boxZoom.disable();
    }
  }

  // Navigation helpers for location buttons
  flyToLocation(lat, lng, zoom) {
    this.flyTo([lat, lng], zoom, {
      animate: true,
      duration: 1.8,
      easeLinearity: 0.5
    });
  }

  // Zoom to fit all drawings
  fitDrawings() {
    if (this.allDrawings.length > 0) {
      const group = new L.featureGroup(this.allDrawings);
      this.map.fitBounds(group.getBounds().pad(0.1));
    }
  }

  // ── Land borders ───────────────────────────────────────────────────────────
  // No separate API for admin boundaries: admin0/admin1 use layers that already exist in the
  // Mapbox style (e.g. dark-v11). The style URL loads sources + layers; we only toggle
  // visibility and set line-color/line-width on those layers. No fetch() for boundary GeoJSON.
  // Config map.landBordersLayers: ['admin0'] | ['admin1'] | ['country'] | combinations.
  // admin0 = style's admin-0-boundary layers (country borders, no coastlines);
  // admin1 = style's admin-1-boundary layers (state); country = our country_boundaries overlay.
  _getLandBordersLayersConfig() {
    const raw = window.TOUCH_CONFIG?.map?.landBordersLayers;
    if (raw == null) return ['country'];
    const arr = Array.isArray(raw) ? raw : [raw];
    return arr.map(v => String(v).toLowerCase().trim()).filter(Boolean);
  }

  /**
   * Id of the first admin-0 or admin-1 boundary layer in style order (so we can insert our fill below it).
   * Returns undefined if none. Used so borders draw on top of our country fills.
   */
  _getFirstAdminBoundaryLayerId(glMap) {
    if (!glMap || !glMap.getStyle) return undefined;
    try {
      const style = glMap.getStyle();
      const layers = (style && style.layers) || [];
      const isAdminBoundary = (l) => {
        if (!l || !l.id || typeof l.id !== 'string') return false;
        const id = l.id.toLowerCase();
        const isBoundary = id.includes('boundary') || id.includes('border');
        if (!isBoundary) return false;
        return (id.includes('admin-0') || id.includes('admin_0') || id.includes('admin0') ||
                id.includes('admin-1') || id.includes('admin_1') || id.includes('admin1') ||
                (id.includes('admin') && (id.includes('country') || id.includes('national'))));
      };
      const first = layers.find(isAdminBoundary);
      return first && first.id ? first.id : undefined;
    } catch (_) {
      return undefined;
    }
  }

  /**
   * Layer IDs from the already-loaded Mapbox style (no API call).
   * Matches common naming: admin-0-boundary, admin_0_boundary, country-boundary, etc.
   * Custom styles may use different IDs; we match broadly then prefer exact admin-0/admin-1.
   */
  _getMapboxAdminBoundaryLayerIds(level) {
    const glMap = this._getActiveVectorMap();
    if (!glMap || !glMap.getStyle) return [];
    try {
      const style = glMap.getStyle();
      const layers = (style && style.layers) || [];
      const wantAdmin0 = level === 0;
      return layers
        .filter(l => l && l.id && typeof l.id === 'string')
        .filter(l => {
          const id = l.id.toLowerCase();
          const isBoundary = id.includes('boundary') || id.includes('border');
          if (!isBoundary) return false;
          if (wantAdmin0) {
            if (id.includes('admin-1') || id.includes('admin_1') || id.includes('admin1')) return false;
            if (id.includes('coastline') || id.includes('maritime')) return false;
            return (
              id.includes('admin-0') || id.includes('admin_0') || id.includes('admin0') ||
              (id.includes('admin') && (id.includes('country') || id.includes('national'))) ||
              id.includes('disputed') ||
              (id.includes('international') && (id.includes('bound') || id.includes('border'))) ||
              id.includes('country-boundary') || id.includes('country_boundary')
            );
          }
          return id.includes('admin-1') || id.includes('admin_1') || id.includes('admin1');
        })
        .map(l => l.id);
    } catch (_) {
      return [];
    }
  }

  /**
   * Single-stroke land borders on vector: prefer style admin-0 (international land boundaries, no coastline ring)
   * when config includes admin0 and the style has matching layers; else country_boundaries line overlay (incl. coast).
   */
  _reconcileVectorLandBorderLayers(show) {
    const glMap = this._getActiveVectorMap();
    const ch = window.countryHighlight;
    const cfg = this._getLandBordersLayersConfig();
    if (!glMap) {
      if (ch && typeof ch.setCountryBorderVisibility === 'function') {
        const useCountry = typeof this._getLandBordersCountryOverlayVisible === 'function'
          ? this._getLandBordersCountryOverlayVisible(!!show)
          : !!(show && cfg.includes('country'));
        ch.setCountryBorderVisibility(!!(show && useCountry));
      }
      return;
    }
    const admin0Ids = this._getMapboxAdminBoundaryLayerIds(0);
    const admin1Ids = this._getMapboxAdminBoundaryLayerIds(1);
    const canUseStyleAdmin0 = cfg.includes('admin0') && admin0Ids.length > 0;
    const useCountryOverlay = !!(show && (
      (cfg.includes('country') && !canUseStyleAdmin0) ||
      (cfg.includes('admin0') && !canUseStyleAdmin0 && !cfg.includes('country'))
    ));

    const hasFills = !!(ch && Object.keys(ch._highlighted || {}).length > 0);
    const hideAdmin0WhenFilled = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersHideAdmin0WhenFilled);
    const showStyleAdmin0 = !!(show && canUseStyleAdmin0 && !(hideAdmin0WhenFilled && hasFills));
    const showStyleAdmin1 = !!(show && cfg.includes('admin1'));

    const vis = (v) => (v ? 'visible' : 'none');
    admin0Ids.forEach((id) => {
      try {
        if (glMap.getLayer(id)) glMap.setLayoutProperty(id, 'visibility', vis(showStyleAdmin0));
      } catch (_) {}
    });
    admin1Ids.forEach((id) => {
      try {
        if (glMap.getLayer(id)) glMap.setLayoutProperty(id, 'visibility', vis(showStyleAdmin1));
      } catch (_) {}
    });

    if (ch && typeof ch.setCountryBorderVisibility === 'function') {
      ch.setCountryBorderVisibility(!!useCountryOverlay);
    }
  }

  _getLandBordersUseBoundariesTileset() {
    return !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseBoundariesTileset);
  }

  /**
   * True when the country_boundaries *line* overlay should show: 'country' in config (unless admin0 is
   * available from the style), or admin0-only fallback when the style has no admin-0 boundary layers.
   */
  _getLandBordersCountryOverlayVisible(showBorders) {
    if (!showBorders) return false;
    const cfg = this._getLandBordersLayersConfig();
    if (this._getLandBordersUseBoundariesTileset()) return cfg.includes('country');
    const canUseStyleAdmin0 = cfg.includes('admin0') && this._getMapboxAdminBoundaryLayerIds(0).length > 0;
    if (cfg.includes('country') && !canUseStyleAdmin0) return true;
    if (cfg.includes('admin0') && !canUseStyleAdmin0 && !cfg.includes('country')) return true;
    return false;
  }

  /**
   * When style has no admin-0 layers (common with custom Mapbox styles), we fall back to showing
   * the country_boundaries overlay so borders still appear. Returns true if fallback was used.
   */
  _setMapboxAdminBoundaryVisibility(visible) {
    const glMap = this._getActiveVectorMap();
    if (!glMap) return false;
    const cfg = this._getLandBordersLayersConfig();
    const showAdmin0 = visible && cfg.includes('admin0');
    const showAdmin1 = visible && cfg.includes('admin1');
    const admin0Ids = this._getMapboxAdminBoundaryLayerIds(0);
    const admin1Ids = this._getMapboxAdminBoundaryLayerIds(1);
    const vis = (v) => (v ? 'visible' : 'none');
    admin0Ids.forEach(id => {
      try {
        if (glMap.getLayer(id)) glMap.setLayoutProperty(id, 'visibility', vis(showAdmin0));
      } catch (_) {}
    });
    admin1Ids.forEach(id => {
      try {
        if (glMap.getLayer(id)) glMap.setLayoutProperty(id, 'visibility', vis(showAdmin1));
      } catch (_) {}
    });
    const useCountryFallback = showAdmin0 && admin0Ids.length === 0;
    if (useCountryFallback && window.console && typeof window.console.debug === 'function') {
      window.console.debug('[TOUCH] Style has no admin-0 boundary layers; using country_boundaries overlay for Land Borders.');
    }
    return useCountryFallback;
  }

  /**
   * Set line color and width on the style's admin-0 and admin-1 boundary layers (when enabled in config).
   * If landBordersUseStyleLineWidth is true, we only set line-color so the style's line-width (e.g. zoom-based) is kept.
   */
  _setMapboxAdminBoundaryStyle(lineColor, lineWidth) {
    const glMap = this._getActiveVectorMap();
    if (!glMap || lineColor == null) return;
    const cfg = this._getLandBordersLayersConfig();
    const useStyleWidth = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseStyleLineWidth);
    const width = typeof lineWidth === 'number' && lineWidth > 0 ? lineWidth : 1;
    const ids = [
      ...(cfg.includes('admin0') ? this._getMapboxAdminBoundaryLayerIds(0) : []),
      ...(cfg.includes('admin1') ? this._getMapboxAdminBoundaryLayerIds(1) : [])
    ];
    ids.forEach(id => {
      try {
        if (!glMap.getLayer(id)) return;
        glMap.setPaintProperty(id, 'line-color', lineColor);
        if (!useStyleWidth) glMap.setPaintProperty(id, 'line-width', width);
      } catch (_) {}
    });
  }

  // Land Borders: on vector use config (admin0, admin1, country) to show style layers and/or country overlay.
  // If landBordersUseBoundariesTileset, admin0/admin1 come from our Boundaries overlay (works with any style).
  toggleLandBorders(show) {
    this._landBordersVisible = show;
    if (this._isVectorBasemapActive()) {
      const ch = window.countryHighlight;
      const cfg = this._getLandBordersLayersConfig();
      const useBoundariesTileset = this._getLandBordersUseBoundariesTileset();

      if (useBoundariesTileset) {
        this._setMapboxAdminBoundaryVisibility(false);
        const hideAdm = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersHideAdmin0WhenFilled);
        const hasF = !!(ch && Object.keys(ch._highlighted || {}).length > 0);
        const showAdm0 = !!(show && cfg.includes('admin0') && !(hideAdm && hasF));
        if (ch && typeof ch.setAdminBoundariesOverlayVisibility === 'function') {
          ch.setAdminBoundariesOverlayVisibility(showAdm0, !!(show && cfg.includes('admin1')));
        }
        if (ch && typeof ch.setCountryBorderVisibility === 'function') {
          ch.setCountryBorderVisibility(!!(show && cfg.includes('country')));
        }
      } else if (typeof this._reconcileVectorLandBorderLayers === 'function') {
        this._reconcileVectorLandBorderLayers(show);
      } else {
        const fallbackToCountry = this._setMapboxAdminBoundaryVisibility(show);
        const useCountry = (show && cfg.includes('country')) || fallbackToCountry;
        if (ch && typeof ch.setCountryBorderVisibility === 'function') {
          ch.setCountryBorderVisibility(!!useCountry);
        }
      }
    }
    if (this.landBordersLayer && this.map.hasLayer(this.landBordersLayer)) {
      this.map.removeLayer(this.landBordersLayer);
    }
    try {
      const app = window.app || window._appInstance;
      if (app && typeof app._syncNewsTilePaneGrayscaleFilter === 'function') app._syncNewsTilePaneGrayscaleFilter();
    } catch (_) {}
  }

  toggleCoastlines(show) {
    this._coastlineVisible = !!show;
    if (this._isVectorBasemapActive()) {
      const ch = window.countryHighlight;
      if (ch && typeof ch.setCoastlineVisibility === 'function') {
        ch.setCoastlineVisibility(!!show);
      }
    } else if (this.coastlineLayer && this.map && this.map.hasLayer(this.coastlineLayer)) {
      // No raster coastline overlay path currently.
      this.map.removeLayer(this.coastlineLayer);
    }
  }

  /**
   * Set the same colour for both land borders and coastlines (Scene panel: Borders & Coastlines).
   * Weight/opacity stay as set by basemap sync; this only updates the stroke color.
   */
  setBorderCoastlineColor(color) {
    const c = color || '#ffffff';
    if (this.landBordersLayer) this.landBordersLayer.setStyle({ color: c });
    const ch = window.countryHighlight;
    if (ch && typeof ch.setCoastlineStyle === 'function') {
      ch.setCoastlineStyle(c, this.getLandBorderThickness ? this.getLandBorderThickness() : 1);
    }
  }

  // ── Country name labels ──────────────────────────────────────────────────
  _getUiLanguage() {
    const i18n = window.TOUCH_I18N;
    if (i18n && typeof i18n.getMapLang === 'function') return i18n.getMapLang();
    return (i18n && typeof i18n.getLang === 'function') ? i18n.getLang() : 'en';
  }

  _getIso2FromIso3Safe(iso3) {
    const fn = (window.countryHighlight && typeof window.countryHighlight.getIso2FromIso3 === 'function')
      ? window.countryHighlight.getIso2FromIso3.bind(window.countryHighlight) : null;
    return fn ? fn(iso3) : null;
  }

  _resolveCountryDisplayName(nameEn, iso3, props) {
    const i18n = window.TOUCH_I18N;
    if (!i18n || typeof i18n.countryName !== 'function') return nameEn;
    const iso2 = this._getIso2FromIso3Safe(iso3);
    // Force Arabic variant generation independent of current UI language.
    return i18n.countryName(nameEn, iso2 || iso3, props, true);
  }

  _resolveCityDisplayName(nameEn, props) {
    const i18n = window.TOUCH_I18N;
    if (!i18n || typeof i18n.cityName !== 'function') return nameEn;
    // Force Arabic variant generation independent of current UI language.
    return i18n.cityName(nameEn, props, true);
  }

  _seaNameForLanguage(nameEn) {
    if (this._getUiLanguage() !== 'ar') return nameEn;
    const ar = {
      'ARABIAN GULF': 'الخليج العربي',
      'ARABIAN SEA': 'بحر العرب',
      'RED SEA': 'البحر الأحمر',
      'GULF OF OMAN': 'خليج عُمان',
      'GULF OF ADEN': 'خليج عدن',
      'MEDITERRANEAN SEA': 'البحر الأبيض المتوسط',
      'BLACK SEA': 'البحر الأسود',
      'CASPIAN SEA': 'بحر قزوين',
      'BAY OF BENGAL': 'خليج البنغال',
      'INDIAN OCEAN': 'المحيط الهندي',
      'LEVANTINE SEA': 'بحر الشام'
    };
    return ar[nameEn] || nameEn;
  }

  _applyVectorPlaceLabelLanguage(isArabic) {
    const glMap = this._getActiveVectorMap();
    if (!glMap) return;
    const applyNow = () => {
      let style = null;
      try { style = glMap.getStyle && glMap.getStyle(); } catch (_) {}
      const layers = (style && Array.isArray(style.layers)) ? style.layers : [];
      if (!layers.length) return;
      const targetField = isArabic ? 'name_ar' : 'name_en';
      const fallbackExpr = ['coalesce', ['get', targetField], ['get', 'name'], ['get', 'name_en'], ['get', 'name_ar']];
      layers.forEach((layer) => {
        if (!layer || layer.type !== 'symbol' || !layer.layout) return;
        const tf = layer.layout['text-field'];
        if (tf == null) return;
        const tfStr = typeof tf === 'string' ? tf : JSON.stringify(tf || '');
        // Only touch likely place-name layers to avoid mutating non-name symbol labels.
        const isNameLabel = /name|place|country|settlement|city|state|town/i.test(tfStr) || /place|label|country|settlement|state/i.test(String(layer.id || ''));
        if (!isNameLabel) return;
        try { glMap.setLayoutProperty(layer.id, 'text-field', fallbackExpr); } catch (_) {}
      });
    };
    try {
      if (typeof glMap.isStyleLoaded === 'function' && !glMap.isStyleLoaded()) {
        glMap.once('styledata', applyNow);
        return;
      }
    } catch (_) {}
    applyNow();
  }

  setLanguage(_lang) {
    const isArabic = this._getUiLanguage() === 'ar';
    (this._countryMarkers || []).forEach((m) => {
      const name = isArabic ? (m._countryNameAr || m._countryNameEn || m._countryName) : (m._countryNameEn || m._countryName);
      if (!name) return;
      m._countryName = name;
      if (m._icon) {
        const span = m._icon.querySelector('.touch-country-label-mount .touch-country-label-pill span');
        if (span) span.textContent = String(name).toUpperCase();
      }
    });
    (this._cityMarkers || []).forEach((m) => {
      const name = isArabic ? (m._cityNameAr || m._cityNameEn || m._cityName) : (m._cityNameEn || m._cityName);
      if (!name) return;
      m._cityName = name;
      if (m._icon) {
        const span = m._icon.querySelector('.city-name');
        if (span) span.textContent = name;
      }
    });
    (this._seaLabelMarkers || []).forEach((m) => {
      const en = m && m._seaNameEn;
      if (!en || !m._icon) return;
      const span = m._icon.querySelector('.touch-sea-label');
      if (span) span.textContent = this._seaNameForLanguage(en);
    });
    try { this._refreshBasemapLabelMarkerPositionsFromOffsets(); } catch (_) {}
    if (this._updateCountryVisibility) this._updateCountryVisibility();
    if (this._updateCityVisibility) this._updateCityVisibility();
    if (this._updateSeaVisibility) this._updateSeaVisibility();
    this._applyVectorPlaceLabelLanguage(isArabic);
  }

  _loadCountryLabels() {
    const CACHE_KEY = 'touch_countries_10m_v1';
    const URLS = [
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson',
      'https://d2ad6b4ur7yvpq.cloudfront.net/naturalearth-3.3.0/ne_50m_admin_0_countries.geojson'
    ];

    if (!this.map.getPane('countryLabels')) {
      const pane = this.map.createPane('countryLabels');
      pane.style.zIndex        = 280;
      pane.style.pointerEvents = 'none';
      pane.style.overflow      = 'visible';
    }

    const getProp = (p, ...keys) => {
      for (const k of keys) {
        if (p && p[k] != null) return p[k];
      }
      return null;
    };

    const ringArea = ring => {
      if (!ring || ring.length < 3) return 0;
      let area = 0;
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        area += (ring[i][0] * ring[j][1]) - (ring[j][0] * ring[i][1]);
      }
      return area / 2;
    };

    const ringCentroid = ring => {
      if (!ring || ring.length < 3) return null;
      const a = ringArea(ring);
      if (!isFinite(a) || Math.abs(a) < 1e-12) {
        // Fallback for degenerate rings: bbox midpoint
        let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
        for (const [lng, lat] of ring) {
          minLat = Math.min(minLat, lat);
          maxLat = Math.max(maxLat, lat);
          minLng = Math.min(minLng, lng);
          maxLng = Math.max(maxLng, lng);
        }
        return [(minLat + maxLat) / 2, (minLng + maxLng) / 2];
      }
      let cx = 0, cy = 0;
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        const f = (ring[i][0] * ring[j][1]) - (ring[j][0] * ring[i][1]);
        cx += (ring[i][0] + ring[j][0]) * f;
        cy += (ring[i][1] + ring[j][1]) * f;
      }
      const factor = 1 / (6 * a);
      return [cy * factor, cx * factor];
    };

    const geomCentroid = geom => {
      if (!geom) return null;
      if (geom.type === 'Polygon') return ringCentroid(geom.coordinates[0]);
      if (geom.type === 'MultiPolygon') {
        let bestRing = null;
        let bestArea = 0;
        for (const poly of geom.coordinates) {
          const ring = poly && poly[0];
          const area = Math.abs(ringArea(ring));
          if (area > bestArea) {
            bestArea = area;
            bestRing = ring;
          }
        }
        return bestRing ? ringCentroid(bestRing) : null;
      }
      return null;
    };

    const fetchCached = (key, urls) => {
      try {
        const cached = localStorage.getItem(key);
        if (cached) return Promise.resolve(JSON.parse(cached));
      } catch (_) {}
      const tryNext = (i) => {
        if (i >= urls.length) return Promise.reject(new Error('country labels source unavailable'));
        return fetch(urls[i])
          .then(r => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          })
          .then(data => {
            try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
            return data;
          })
          .catch(() => tryNext(i + 1));
      };
      return tryNext(0);
    };

    const labelOffsetCfg = window.TOUCH_CONFIG?.mapLabelOffsets || {};
    const countryOffsetCfg = labelOffsetCfg.countries || {};
    const normalizeKey = v => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const toOffset = v => ({
      lat: Number.isFinite(Number(v && v.lat)) ? Number(v.lat) : 0,
      lng: Number.isFinite(Number(v && v.lng)) ? Number(v.lng) : 0
    });
    const countryDefaultOffset = toOffset(countryOffsetCfg._default || countryOffsetCfg.default || {});
    const getCountryOffset = (iso3, name) => {
      const directIso = iso3 ? countryOffsetCfg[iso3] : null;
      const directName = name ? (countryOffsetCfg[name] || countryOffsetCfg[name.toUpperCase()]) : null;
      const normalizedName = name ? countryOffsetCfg[normalizeKey(name)] : null;
      const specific = toOffset(directIso || directName || normalizedName || {});
      return {
        lat: countryDefaultOffset.lat + specific.lat,
        lng: countryDefaultOffset.lng + specific.lng
      };
    };

    const GULF_ISO3 = new Set(['SAU','ARE','QAT','KWT','BHR','OMN','YEM']);
    const pVal = (p, ...keys) => {
      for (const k of keys) { if (p && p[k] != null) return p[k]; }
      return '';
    };
    const LABEL_REGIONS = [
      { id: 'gulf',     test: p => GULF_ISO3.has((pVal(p, 'ADM0_A3', 'ISO_A3', 'adm0_a3', 'iso_a3') || '').toUpperCase()) || ['Saudi Arabia','United Arab Emirates','Qatar','Kuwait','Bahrain','Oman','Yemen'].includes(pVal(p, 'ADMIN', 'admin', 'NAME', 'name')) },
      { id: 'mideast',  test: p => pVal(p, 'SUBREGION', 'subregion') === 'Western Asia' },
      { id: 'nafr',     test: p => pVal(p, 'SUBREGION', 'subregion') === 'Northern Africa' },
      { id: 'africa',   test: p => pVal(p, 'REGION_UN', 'region_un') === 'Africa' && pVal(p, 'SUBREGION', 'subregion') !== 'Northern Africa' },
      { id: 'europe',   test: p => pVal(p, 'REGION_UN', 'region_un') === 'Europe' },
      { id: 'casia',    test: p => pVal(p, 'SUBREGION', 'subregion') === 'Central Asia' },
      { id: 'sasia',    test: p => pVal(p, 'SUBREGION', 'subregion') === 'Southern Asia' },
      { id: 'easia',    test: p => ['Eastern Asia','South-Eastern Asia'].includes(pVal(p, 'SUBREGION', 'subregion')) },
      { id: 'namerica', test: p => pVal(p, 'SUBREGION', 'subregion') === 'Northern America' },
      { id: 'lamerica', test: p => ['Central America','South America','Caribbean'].includes(pVal(p, 'SUBREGION', 'subregion')) },
      { id: 'oceania',  test: p => pVal(p, 'REGION_UN', 'region_un') === 'Oceania' },
    ];

    fetchCached(CACHE_KEY, URLS).then(geojson => {
      this._countryMarkers = [];

      geojson.features.forEach(feature => {
        const p    = feature.properties || {};
        const nameEn = (getProp(p, 'ADMIN', 'NAME', 'NAME_LONG', 'NAME_EN', 'admin', 'name', 'name_long') || '').trim();
        if (!nameEn) return;
        // Prefer ISO_A3 for linking fills (ISO2) to label markers. Natural Earth uses ADM0_A3 "PSX" for Palestine
        // while ISO_A3 is "PSE" → ISO2 PS; ADM0_A3-first left _iso3 as PSX and getIso2FromIso3 returned null (no label).
        const rawIsoA3 = String(getProp(p, 'ISO_A3', 'iso_a3') || '').toUpperCase().trim();
        const rawAdmA3 = String(getProp(p, 'ADM0_A3', 'adm0_a3') || '').toUpperCase().trim();
        const iso3Valid = (s) => /^[A-Z]{3}$/.test(s);
        const iso3 = (iso3Valid(rawIsoA3) ? rawIsoA3 : (iso3Valid(rawAdmA3) ? rawAdmA3 : (rawIsoA3 || rawAdmA3)));

        // Natural Earth label points are tuned for visual centering; use them first.
        const labelLat = parseFloat(getProp(p, 'LABEL_Y', 'label_y'));
        const labelLng = parseFloat(getProp(p, 'LABEL_X', 'label_x'));
        const center = (isFinite(labelLat) && isFinite(labelLng))
          ? [labelLat, labelLng]
          : geomCentroid(feature.geometry);
        if (!center) return;
        const [lat, lng] = center;
        const nameAr = this._resolveCountryDisplayName(nameEn, iso3, p);
        const name = this._getUiLanguage() === 'ar' ? (nameAr || nameEn) : nameEn;
        const offset = getCountryOffset(iso3, nameEn);
        const finalLat = lat + offset.lat;
        const finalLng = lng + offset.lng;

        const countryIcon = L.divIcon({
          html:
            '<div class="touch-country-label-mount" title="Drag to reposition (saved with preset; max ' +
            this.getLabelDragMaxPixels() +
            'px)"><div class="touch-country-label-pill"><span>' +
            name.toUpperCase() +
            '</span></div></div>',
          className:  'touch-country-label-icon',
          iconSize:   [0, 0],
          iconAnchor: [0, 0]
        });
        const marker = this.createBasemapMapboxMarkerOrLeaflet([finalLat, finalLng], countryIcon, {
          pane: 'countryLabels',
          draggable: true,
          interactive: true,
          keyboard: false
        }, 'bottom');

        marker._labelAnchorLat = finalLat;
        marker._labelAnchorLng = finalLng;
        marker._basemapOriginLat = finalLat;
        marker._basemapOriginLng = finalLng;
        marker.labelOffsetDx = 0;
        marker.labelOffsetDy = 0;
        
        let regionIds = LABEL_REGIONS.filter(r => r.test(p)).map(r => r.id);
        if (regionIds.length === 0) regionIds = ['mideast'];
        marker._regionIds    = regionIds;
        marker._countryNameEn = nameEn;
        marker._countryNameAr = nameAr;
        marker._countryName  = name;
        marker._iso3         = iso3;
        marker.countryCode   = this._getIso2FromIso3Safe(iso3); // For country bounds constraint
        
        this._bindCountryBasemapLabelDrag(marker);
        if (!this._isBasemapLabelsDraggable() && marker.dragging) {
          try { marker.dragging.disable(); } catch (_) {}
        }

        if (iso3) this._iso3ToRegionIds[iso3] = regionIds;

        this._countryMarkers.push(marker);
      });

      const updateCountries = () => {
        const zoom = this.map.getZoom();
        const minZoom = this.getMinZoomForLabels();
        const visSet  = this._visibleCountryRegions;
        const nameSet = this._visibleCountryNames;
        this._countryMarkers.forEach(m => {
          const show = zoom >= minZoom && this._showCountryLabels && (
            nameSet
              ? nameSet.has(m._countryName)
              : (!visSet || m._regionIds.some(r => visSet.has(r)))
          );
          if (show  && !this.map.hasLayer(m)) {
            m.addTo(this.map);
            if (this._labelMarkersFadeInMode && m._icon) m._icon.style.opacity = '0';
            else this._fadeInLabelMarker(m);
          }
          if (!show &&  this.map.hasLayer(m)) {
            if (this._labelMarkersFadeInMode) this.map.removeLayer(m);
            else this._fadeOutLabelMarkerThenRemove(m);
          }
        });
        this._scheduleSeaLabelCollisionResolve();
      };

      if (this._updateCountryVisibility) this.map.off('zoomend', this._updateCountryVisibility);
      this._updateCountryVisibility = updateCountries;
      updateCountries();
      this.map.on('zoomend', this._updateCountryVisibility);
      if (this._updateCityVisibility) this._updateCityVisibility();
      // If language was toggled while labels were still loading, force current language now.
      try { this.setLanguage(this._getUiLanguage()); } catch (_) {}

      window.logger && window.logger.log(`🌍 Country labels loaded: ${this._countryMarkers.length}`, 'system');
      try { this._tryApplyPendingBasemapLabelOffsets(); } catch (_) {}
      try { this.map.fire('countrylabelsloaded'); } catch (_) {}
    }).catch(e => console.warn('Country labels load failed:', e));
  }

  // Sea name labels
  _loadSeaLabels() {
    const labelOffsetCfg = window.TOUCH_CONFIG?.mapLabelOffsets || {};
    const seaOffsetCfg = labelOffsetCfg.seas || {};
    const normalizeKey = v => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const toOffset = v => ({
      lat: Number.isFinite(Number(v && v.lat)) ? Number(v.lat) : 0,
      lng: Number.isFinite(Number(v && v.lng)) ? Number(v.lng) : 0
    });
    const seaDefaultOffset = toOffset(seaOffsetCfg._default || seaOffsetCfg.default || {});
    const getSeaOffset = (name) => {
      const direct = seaOffsetCfg[name] || seaOffsetCfg[String(name || '').toUpperCase()];
      const normalized = seaOffsetCfg[normalizeKey(name)];
      const specific = toOffset(direct || normalized || {});
      return {
        lat: seaDefaultOffset.lat + specific.lat,
        lng: seaDefaultOffset.lng + specific.lng
      };
    };

    const SEAS = [
      [26.3, 51.2, 'ARABIAN GULF'],
      [16.2, 66.2, 'ARABIAN SEA'],
      [20.6, 38.8, 'RED SEA'],
      [23.8, 59.3, 'GULF OF OMAN'],
      [12.4, 48.3, 'GULF OF ADEN'],
      [34.7, 18.2, 'MEDITERRANEAN SEA'],
      [43.1, 35.2, 'BLACK SEA'],
      [41.9, 51.7, 'CASPIAN SEA'],
      [14.6, 87.3, 'BAY OF BENGAL'],
      [4.5, 72.0, 'INDIAN OCEAN'],
      [34.0, 33.0, 'LEVANTINE SEA'],
    ];
    const maxSeaDrag = this.getSeaLabelDragMaxPixels();
    this._seaLabelMarkers = SEAS.map(([lat, lng, name]) => {
      const offset = getSeaOffset(name);
      const displayName = this._seaNameForLanguage(name);
      const anchorLat = lat + offset.lat;
      const anchorLng = lng + offset.lng;
      const ll = this._latLngWithPixelOffsetForLabels(anchorLat, anchorLng, 0, 0);
      const m = L.marker(ll, {
        pane: 'seaLabels',
        icon: L.divIcon({
          html:
            '<div class="touch-gl-tilt-nudge"><div class="touch-sea-label-stack">' +
            '<div class="touch-sea-label-drag" title="Drag to reposition (saved in map label settings; max ' +
            maxSeaDrag +
            'px)"><span class="touch-sea-label">' +
            displayName +
            '</span></div>' +
            '</div></div>',
          className: 'touch-sea-label-icon',
          iconSize: [120, 24],
          iconAnchor: [60, 12]
        }),
        draggable: true,
        interactive: true,
        keyboard: false
      });
      m._seaNameEn = name;
      m._seaLabelKey = normalizeKey(name);
      m._labelAnchorLat = anchorLat;
      m._labelAnchorLng = anchorLng;
      m.labelOffsetDx = 0;
      m.labelOffsetDy = 0;
      this._bindSeaBasemapLabelDrag(m);
      m.on('add', () => {
        this._syncBasemapMarkerLatLng(m);
      });
      if (!this._isBasemapLabelsDraggable() && m.dragging) {
        try { m.dragging.disable(); } catch (_) {}
      }
      return m;
    });
    const updateSeaVisibility = () => {
      const zoom = this.map.getZoom();
      const minZoom = this.getMinZoomForLabels();
      const show = this._showSeaLabels && zoom >= minZoom;
      this._seaLabelMarkers.forEach(m => {
        if (show && !this.map.hasLayer(m)) m.addTo(this.map);
        if (!show && this.map.hasLayer(m)) this.map.removeLayer(m);
      });
      this._scheduleSeaLabelCollisionResolve();
    };
    this._updateSeaVisibility = updateSeaVisibility;
    updateSeaVisibility();
    this.map.on('zoomend', () => { if (this._updateSeaVisibility) this._updateSeaVisibility(); });
    // Keep sea labels in sync if language changed during map/layer initialization.
    try { this.setLanguage(this._getUiLanguage()); } catch (_) {}

    // Re-check overlaps whenever viewport changes.
    if (this._seaCollisionMoveHandler) {
      this.map.off('zoomend moveend', this._seaCollisionMoveHandler);
    }
    this._seaCollisionMoveHandler = () => this._scheduleSeaLabelCollisionResolve();
    this.map.on('zoomend moveend', this._seaCollisionMoveHandler);
    try { this._tryApplyPendingBasemapLabelOffsets(); } catch (_) {}
  }

  _scheduleSeaLabelCollisionResolve() {
    if (this._seaCollisionRaf) return;
    this._seaCollisionRaf = requestAnimationFrame(() => {
      this._seaCollisionRaf = null;
      this._resolveSeaLabelCollisions();
    });
  }

  _rectsOverlap(a, b, pad = 2) {
    return !(
      a.right  < (b.left - pad) ||
      a.left   > (b.right + pad) ||
      a.bottom < (b.top - pad) ||
      a.top    > (b.bottom + pad)
    );
  }

  _resolveSeaLabelCollisions() {
    if (!this.map || !this._seaLabelMarkers || !this._showSeaLabels) return;

    const countryRects = [];
    if (this._showCountryLabels && Array.isArray(this._countryMarkers)) {
      this._countryMarkers.forEach(m => {
        if (!this.map.hasLayer(m)) return;
        const el = m.getElement && m.getElement();
        if (!el) return;
        countryRects.push(el.getBoundingClientRect());
      });
    }

    const usedSeaRects = [];
    this._seaLabelMarkers.forEach(m => {
      if (!this.map.hasLayer(m)) return;
      const el = m.getElement && m.getElement();
      if (!el) return;
      const rect = el.getBoundingClientRect();

      const overlapsCountry = countryRects.some(r => this._rectsOverlap(rect, r, 3));
      const overlapsSea = usedSeaRects.some(r => this._rectsOverlap(rect, r, 6));
      const hide = overlapsCountry || overlapsSea;

      el.style.display = hide ? 'none' : '';
      if (!hide) usedSeaRects.push(rect);
    });
  }

  setShowCountryLabels(show) {
    this._showCountryLabels = show;
    if (this._updateCountryVisibility) this._updateCountryVisibility();
    this._scheduleSeaLabelCollisionResolve();
  }

  /** When true, country/city/capital/custom labels use opacity 0 when shown (for preset fade-in). */
  setLabelMarkersFadeInMode(on) {
    this._labelMarkersFadeInMode = !!on;
  }

  _fadeInLabelMarker(m) {
    const d = this._LABEL_FADE_MS;
    const el = m._icon;
    if (!el) return;
    el.style.transition = `opacity ${d}ms ease-out`;
    el.style.opacity = '0';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (m._icon) m._icon.style.opacity = '1';
      });
    });
  }

  _fadeOutLabelMarkerThenRemove(m) {
    const d = this._LABEL_FADE_MS;
    const el = m._icon;
    if (!el) {
      this.map.removeLayer(m);
      return;
    }
    el.style.transition = `opacity ${d}ms ease-out`;
    el.style.opacity = '0';
    setTimeout(() => {
      if (this.map.hasLayer(m)) this.map.removeLayer(m);
    }, d + 20);
  }

  setShowSeaLabels(show) {
    this._showSeaLabels = show;
    if (this._updateSeaVisibility) this._updateSeaVisibility();
    this._scheduleSeaLabelCollisionResolve();
  }

  setNewsStyle(active) {
    if (this._newsStyleActive === active) return;
    this._newsStyleActive = !!active;
    if (this.waterOverlayLayer && this.map.hasLayer(this.waterOverlayLayer)) this.map.removeLayer(this.waterOverlayLayer);
    if (this.landOverlayLayer && this.map.hasLayer(this.landOverlayLayer)) this.map.removeLayer(this.landOverlayLayer);
    if (active) {
      const tilePane = this.map.getPane('tilePane');
      if (tilePane) {
        tilePane.style.transform = 'translateZ(0)';
        void tilePane.offsetHeight;
        this.map.invalidateSize();
      }
    }
  }

  _getActiveVectorMap() {
    if (!this._glLayer || typeof this._glLayer.getMapboxMap !== 'function') return null;
    try {
      return this._glLayer.getMapboxMap();
    } catch (_) {
      return null;
    }
  }

  _isVectorBasemapActive() {
    return !!this._getActiveVectorMap();
  }

  _setExistingVectorTintLayer(layerId, color, opacity) {
    const glMap = this._getActiveVectorMap();
    if (!glMap) return false;
    try {
      if (!glMap.getLayer(layerId)) return false;
      glMap.setPaintProperty(layerId, 'fill-color', color);
      glMap.setPaintProperty(layerId, 'fill-opacity', Math.max(0, Math.min(1, opacity)));
      glMap.setLayoutProperty(layerId, 'visibility', opacity > 0 ? 'visible' : 'none');
      return true;
    } catch (_) {
      return false;
    }
  }

  _removeVectorTintLayers() {
    const glMap = this._getActiveVectorMap();
    if (!glMap) return;
    try {
      if (glMap.getLayer('touch-water-tint-layer')) glMap.removeLayer('touch-water-tint-layer');
      if (glMap.getLayer('touch-land-tint-layer')) glMap.removeLayer('touch-land-tint-layer');
    } catch (_) {}
  }

  _getBasemapMaskColor() {
    const mapEl = document.getElementById('map');
    if (!mapEl || !mapEl.classList) return '#252525';
    if (mapEl.classList.contains('map-basemap-satellite')) return '#6b6b6b';
    return '#252525'; // neutral dark grey so land does not look blue
  }

  _applyVectorTintStyles(waterColor, waterOpacity, landColor, landOpacity) {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    if (!cfg || cfg.enableVectorTintOnBasemap !== true) return false;
    const glMap = this._getActiveVectorMap();
    if (!glMap) return false;

    const pickBeforeLayerId = (layers) => {
      const sym = layers.find(l => l && l.type === 'symbol');
      return sym && sym.id ? sym.id : undefined;
    };
    const style = (() => {
      try { return glMap.getStyle && glMap.getStyle(); } catch (_) { return null; }
    })();
    const layers = (style && Array.isArray(style.layers)) ? style.layers : [];

    const applyNow = () => {
      let appliedWater = false;
      let appliedLand = false;
      const beforeId = pickBeforeLayerId(layers);

      const waterSrcId = 'touch-water-tint-src';
      const waterLayerId = 'touch-water-tint-layer';
      const landSrcId = 'touch-land-tint-src';
      const landLayerId = 'touch-land-tint-layer';
      const useLandMask = landOpacity <= 0 && waterOpacity > 0;

      // When useLandMask: only draw water tint in Mapbox; land mask is the Leaflet overlay on top.
      // Remove Mapbox land layer so it cannot cause sea tint to show on land (single mask = Leaflet only).
      if (useLandMask) {
        try {
          if (glMap.getLayer(landLayerId)) glMap.removeLayer(landLayerId);
        } catch (_) {}
      } else {
        const landPaintColor = landColor || '#000000';
        const landPaintOpacity = Math.max(0, Math.min(1, landOpacity));
        try {
          if (!glMap.getSource(landSrcId)) {
            glMap.addSource(landSrcId, { type: 'geojson', data: LAND_GEOJSON_URL });
          }
          if (!glMap.getLayer(landLayerId)) {
            glMap.addLayer({
              id: landLayerId,
              type: 'fill',
              source: landSrcId,
              paint: { 'fill-color': landPaintColor, 'fill-opacity': landPaintOpacity }
            }, beforeId);
          }
          glMap.setPaintProperty(landLayerId, 'fill-color', landPaintColor);
          glMap.setPaintProperty(landLayerId, 'fill-opacity', landPaintOpacity);
          try { glMap.setLayoutProperty(landLayerId, 'visibility', landOpacity > 0 ? 'visible' : 'none'); } catch (_) {}
          appliedLand = true;
        } catch (_) {}
      }

      // Water tint: ocean polygons only. When useLandMask, Leaflet land overlay covers land.
      try {
        if (!glMap.getSource(waterSrcId)) {
          glMap.addSource(waterSrcId, { type: 'geojson', data: OCEAN_GEOJSON_URL });
        }
        const waterBeforeId = useLandMask ? beforeId : (glMap.getLayer(landLayerId) ? landLayerId : beforeId);
        if (!glMap.getLayer(waterLayerId)) {
          glMap.addLayer({
            id: waterLayerId,
            type: 'fill',
            source: waterSrcId,
            paint: { 'fill-color': waterColor || '#0a1628', 'fill-opacity': 0 }
          }, waterBeforeId);
        }
        glMap.setPaintProperty(waterLayerId, 'fill-color', waterColor || '#0a1628');
        glMap.setPaintProperty(waterLayerId, 'fill-opacity', Math.max(0, Math.min(1, waterOpacity)));
        try { glMap.setLayoutProperty(waterLayerId, 'visibility', waterOpacity > 0 ? 'visible' : 'none'); } catch (_) {}
        appliedWater = true;
      } catch (_) {}
      if (!useLandMask) {
        try {
          if (glMap.getLayer(waterLayerId) && glMap.getLayer(landLayerId)) glMap.moveLayer(waterLayerId, landLayerId);
        } catch (_) {}
      }
      return { water: appliedWater, land: appliedLand };
    };
    try {
      if (typeof glMap.isStyleLoaded === 'function' && !glMap.isStyleLoaded()) {
        glMap.once('styledata', () => {
          this._applyVectorTintStyles(waterColor, waterOpacity, landColor, landOpacity);
          // Re-run full water style so Leaflet land mask is applied when style is ready.
          const c = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
          const wc = (c && c.newsStyleWaterColor) || '#0a1628';
          const wo = (c && typeof c.newsStyleWaterOpacity === 'number') ? c.newsStyleWaterOpacity : 0;
          if (typeof this.setNewsStyleWaterStyle === 'function') this.setNewsStyleWaterStyle(wc, wo);
        });
        return { water: false, land: false, pending: true };
      }
    } catch (_) {}
    return applyNow();
  }

  reapplyTintStyles() {
    this.setNewsStyleWaterStyle('#0a1628', 0);
    this.setLandTintStyle('#000000', 0);
  }

  _ensureWaterOverlay() {
    if (this.waterOverlayLayer) return Promise.resolve(this.waterOverlayLayer);
    // Sea tint: use ocean GeoJSON so the tint is drawn on sea only (not land).
    const CACHE_KEY = 'touch_ocean_10m_v2';
    const fetchCached = (key, url) => {
      try {
        const cached = localStorage.getItem(key);
        if (cached) return Promise.resolve(JSON.parse(cached));
      } catch (_) {}
      return fetch(url).then(r => r.json()).then(data => {
        try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
        return data;
      });
    };
    return fetchCached(CACHE_KEY, OCEAN_GEOJSON_URL).then(geojson => {
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const fillColor = (cfg && cfg.newsStyleWaterColor) || '#0a1628';
      const fillOpacity = (cfg && typeof cfg.newsStyleWaterOpacity === 'number') ? cfg.newsStyleWaterOpacity : 1;
      this.waterOverlayLayer = L.geoJSON(geojson, {
        pane: 'waterOverlay',
        style: { fillColor, fillOpacity, color: 'transparent', weight: 0 },
        interactive: false
      });
      if ((this._newsStyleActive || fillOpacity > 0) && !this.map.hasLayer(this.waterOverlayLayer)) {
        this.waterOverlayLayer.addTo(this.map);
      }
      return this.waterOverlayLayer;
    });
  }

  _applyLandMaskRaster() {
    // Land mask on top of map so sea tint never bleeds onto land (vector: only mask; raster: on top of sea tint).
    const landPane = this.map.getPane('landOverlay');
    if (landPane) {
      if (this._landOverlayPaneZMask != null) landPane.style.zIndex = this._landOverlayPaneZMask;
      if (landPane.parentNode) landPane.parentNode.appendChild(landPane);
    }
    if (!this.landOverlayLayer) {
      this._ensureLandOverlay().then(() => this._applyLandMaskRaster());
      return;
    }
    const maskColor = this._getBasemapMaskColor();
    const style = { fillColor: maskColor, fillOpacity: 1, color: 'transparent', weight: 0 };
    this.landOverlayLayer.eachLayer(function (path) { path.setStyle(style); });
    if (!this.map.hasLayer(this.landOverlayLayer)) this.landOverlayLayer.addTo(this.map);
  }

  _clearLandMaskRaster(removeLandIfOpacityZero) {
    const landPane = this.map.getPane('landOverlay');
    if (landPane && this._landOverlayPaneZDefault != null) landPane.style.zIndex = this._landOverlayPaneZDefault;
    if (removeLandIfOpacityZero && this.landOverlayLayer && this.map.hasLayer(this.landOverlayLayer)) {
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const landOpacity = (cfg && typeof cfg.newsStyleLandOpacity === 'number') ? cfg.newsStyleLandOpacity : 0;
      if (landOpacity <= 0) this.map.removeLayer(this.landOverlayLayer);
    }
  }

  setNewsStyleWaterStyle(_color, _opacity) {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    if (cfg) cfg.newsStyleWaterOpacity = 0;
    this._removeVectorTintLayers();
    if (this.waterOverlayLayer && this.map.hasLayer(this.waterOverlayLayer)) this.map.removeLayer(this.waterOverlayLayer);
    if (this.landOverlayLayer && this.map.hasLayer(this.landOverlayLayer)) this.map.removeLayer(this.landOverlayLayer);
  }

  _ensureLandOverlay() {
    if (this.landOverlayLayer) return Promise.resolve(this.landOverlayLayer);
    const LAND_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson';
    const CACHE_KEY = 'touch_land_10m_v1';
    const fetchCached = (key, url) => {
      try {
        const cached = localStorage.getItem(key);
        if (cached) return Promise.resolve(JSON.parse(cached));
      } catch (_) {}
      return fetch(url).then(r => r.json()).then(data => {
        try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
        return data;
      });
    };
    return fetchCached(CACHE_KEY, LAND_URL).then(geojson => {
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const fillColor = (cfg && cfg.newsStyleLandColor) || '#000000';
      const fillOpacity = (cfg && typeof cfg.newsStyleLandOpacity === 'number') ? cfg.newsStyleLandOpacity : 0;
      this.landOverlayLayer = L.geoJSON(geojson, {
        pane: 'landOverlay',
        style: { fillColor, fillOpacity, color: 'transparent', weight: 0 },
        interactive: false
      });
      if (fillOpacity > 0 && !this.map.hasLayer(this.landOverlayLayer)) {
        this.landOverlayLayer.addTo(this.map);
      }
      return this.landOverlayLayer;
    });
  }

  setLandTintStyle(_color, _opacity) {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    if (cfg) cfg.newsStyleLandOpacity = 0;
    this._removeVectorTintLayers();
    if (this.waterOverlayLayer && this.map.hasLayer(this.waterOverlayLayer)) this.map.removeLayer(this.waterOverlayLayer);
    if (this.landOverlayLayer && this.map.hasLayer(this.landOverlayLayer)) this.map.removeLayer(this.landOverlayLayer);
  }

  setShowCapitals(show) {
    this._showCapitals = show;
    if (this._updateCityVisibility) this._updateCityVisibility();
  }

  setVisibleCountryRegions(regionIds) {
    this._visibleCountryRegions = (regionIds && regionIds.length)
      ? new Set(regionIds) : null;
    if (this._updateCountryVisibility) this._updateCountryVisibility();
    if (this._updateCityVisibility)    this._updateCityVisibility();
  }

  setVisibleCountryNames(names) {
    this._visibleCountryNames = (names && names.size) ? names : null;
    if (this._updateCountryVisibility) this._updateCountryVisibility();
  }

  getCountryNames() {
    if (!this._countryMarkers) return [];
    return this._countryMarkers.map(m => m._countryName).sort((a, b) => a.localeCompare(b));
  }

  /** Markers for country labels currently on the map (for fade in/out when switching presets). */
  getVisibleCountryLabelMarkers() {
    if (!this._countryMarkers || !this.map) return [];
    return this._countryMarkers.filter(m => this.map.hasLayer(m));
  }

  /** Markers for city labels currently on the map (for fade in/out when switching presets). */
  getVisibleCityLabelMarkers() {
    if (!this._cityMarkers || !this.map) return [];
    return this._cityMarkers.filter(m => this.map.hasLayer(m));
  }

  /** For combined search: { name, iso3 } for each country (iso3 used to get ISO2 for fill). */
  getCountryEntries() {
    if (!this._countryMarkers) return [];
    return this._countryMarkers.map(m => ({ name: m._countryName, iso3: m._iso3 || '' }))
      .filter(e => e.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Basemap country label marker for ISO2, or null (same matching as getCountryLabelPosition). */
  getBasemapCountryMarkerByIso2(iso2) {
    if (!this._countryMarkers || !iso2 || iso2.length !== 2) return null;
    const up = String(iso2).toUpperCase();
    const getIso2 = (window.countryHighlight && typeof window.countryHighlight.getIso2FromIso3 === 'function')
      ? window.countryHighlight.getIso2FromIso3.bind(window.countryHighlight) : () => null;
    for (let i = 0; i < this._countryMarkers.length; i++) {
      const m = this._countryMarkers[i];
      if (getIso2(m._iso3) === up) return m;
    }
    return null;
  }

  /**
   * On-map lat/lng for the basemap country pill: geographic anchor + saved pixel nudge (same as _syncBasemapMarkerLatLng).
   * FILLS region labels must use this as their base so pan/zoom keeps them aligned with the basemap pill.
   */
  getBasemapCountryLabelLatLng(iso2) {
    const m = this.getBasemapCountryMarkerByIso2(iso2);
    if (!m || m._labelAnchorLat == null || m._labelAnchorLng == null || !this.map) return null;
    const ll = this._latLngWithPixelOffsetForLabels(
      m._labelAnchorLat,
      m._labelAnchorLng,
      Number(m.labelOffsetDx) || 0,
      Number(m.labelOffsetDy) || 0
    );
    if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) return null;
    return ll;
  }

  /** Label position for one country by ISO2 (for fill-only labels, independent of Labels tab). Returns null if not found or not loaded. */
  getCountryLabelPosition(iso2) {
    const up = String(iso2 || '').toUpperCase();
    const ll = this.getBasemapCountryLabelLatLng(iso2);
    if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) return null;
    const m = this.getBasemapCountryMarkerByIso2(iso2);
    return { name: (m && m._countryName) || up, lat: ll.lat, lng: ll.lng };
  }

  /** For combined search: { name, lat, lng, isCapital?, rank? } per city (same flags as basemap markers). */
  getCityEntries() {
    if (!this._cityMarkers) return [];
    const out = [];
    (this._cityMarkers || []).forEach(m => {
      if (!m._cityName) return;
      const ll = m.getLatLng ? m.getLatLng() : null;
      let lat = ll && Number.isFinite(ll.lat) ? ll.lat : NaN;
      let lng = ll && Number.isFinite(ll.lng) ? ll.lng : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        lat = Number(m._labelAnchorLat);
        lng = Number(m._labelAnchorLng);
      }
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const rank = (typeof m._cityRank === 'number' && !Number.isNaN(m._cityRank)) ? m._cityRank : 10;
        out.push({
          name: m._cityName,
          nameEn: m._cityNameEn || m._cityName,
          lat,
          lng,
          isCapital: !!m._cityCapital,
          rank,
          admin2: m._cityAdmin2 || '',
          admin1: m._cityAdmin1 || '',
          country: m._cityCountry || ''
        });
      }
    });
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  // ── City labels ────────────────────────────────────────────────────────────
  _loadCityLabels(mode = 'capitals') {
    this._cityLabelsMode = mode;
    const CACHE_KEY = 'touch_cities_10m_v2';
    const URLS = [
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places.geojson',
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson',
      'https://d2ad6b4ur7yvpq.cloudfront.net/naturalearth-3.3.0/ne_50m_populated_places.geojson'
    ];

    if (!this.map.getPane('cityLabels')) {
      const pane = this.map.createPane('cityLabels');
      pane.style.zIndex        = 280;
      pane.style.pointerEvents = 'none';
      pane.style.overflow      = 'visible';
    }

    // Capital red dots pane - 1 step behind labels
    if (!this.map.getPane('capitalDots')) {
      const dotsPane = this.map.createPane('capitalDots');
      dotsPane.style.zIndex = 279;
      dotsPane.style.pointerEvents = 'none';
      dotsPane.style.overflow = 'visible';
    }

    const fetchCached = (key, urls) => {
      try {
        const c = localStorage.getItem(key);
        if (c) return Promise.resolve(JSON.parse(c));
      } catch (_) {}
      const tryNext = (i) => {
        if (i >= urls.length) return Promise.reject(new Error('city labels source unavailable'));
        return fetch(urls[i])
          .then(r => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          })
          .then(data => {
            try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
            return data;
          })
          .catch(() => tryNext(i + 1));
      };
      return tryNext(0);
    };

    const maxRankForZoom = z => z < 4 ? 1 : z < 6 ? 2 : z < 8 ? 3 : 4;
    const getCityOffset = (cityName) => {
      const coastal = COASTAL_CITY_INLAND_NUDGES[cityName] || COASTAL_CITY_INLAND_NUDGES[String(cityName || '').toUpperCase()];
      if (coastal)
        return { lat: (typeof coastal.lat === 'number') ? coastal.lat : 0, lng: (typeof coastal.lng === 'number') ? coastal.lng : 0 };
      const offsets = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabelOffsets && window.TOUCH_CONFIG.mapLabelOffsets.cities;
      if (!offsets) return { lat: 0, lng: 0 };
      const byExact = offsets[cityName];
      const byUpper = offsets[String(cityName || '').toUpperCase()];
      const d = offsets._default;
      const pick = byExact || byUpper || d;
      if (!pick) return { lat: 0, lng: 0 };
      return {
        lat: (typeof pick.lat === 'number') ? pick.lat : 0,
        lng: (typeof pick.lng === 'number') ? pick.lng : 0
      };
    };
    // Support both NE 10m simple (lowercase) and 50m (uppercase) property names.
    const pVal = (p, ...keys) => { for (const k of keys) { if (p && p[k] != null && p[k] !== '') return p[k]; } return undefined; };

    /** Natural Earth populated places: admin-0 capital flag (ADM0CAP) or feature class fallback. */
    const nePropsAreAdminCapital = (p) => {
      if (!p || typeof p !== 'object') return false;
      const cap = pVal(p, 'ADM0CAP', 'adm0cap');
      if (cap === 1 || cap === '1' || cap === true) return true;
      if (typeof cap === 'string' && cap.trim().toLowerCase() === 'true') return true;
      const fc = String(pVal(p, 'FEATURECLA', 'featurecla') || '').toLowerCase();
      return fc.includes('admin-0 capital');
    };

    const loadRunId = ++this._cityLabelsLoadRunId;
    fetchCached(CACHE_KEY, URLS).then(geojson => {
      if (loadRunId !== this._cityLabelsLoadRunId) return;
      (this._cityMarkers || []).forEach(m => {
        if (this.map.hasLayer(m)) this.map.removeLayer(m);
      });
      this._cityMarkers = [];

      geojson.features.forEach(feature => {
        const p    = feature.properties || {};
        const nameEn = (pVal(p, 'NAME', 'NAMEASCII', 'name', 'nameascii') || '').trim();
        if (!nameEn) return;
        const nameAr = this._resolveCityDisplayName(nameEn, p);
        const name = this._getUiLanguage() === 'ar' ? (nameAr || nameEn) : nameEn;

        const rawRank = pVal(p, 'SCALERANK', 'scalerank');
        const rank = (typeof rawRank === 'number' && !Number.isNaN(rawRank)) ? rawRank : (parseInt(rawRank, 10) || 10);
        const isCapital = nePropsAreAdminCapital(p);

        if (mode === 'capitals' && !isCapital) return;

        const lat = pVal(p, 'LATITUDE', 'latitude') ?? feature.geometry?.coordinates?.[1];
        const lng = pVal(p, 'LONGITUDE', 'longitude') ?? feature.geometry?.coordinates?.[0];
        if (lat == null || lng == null) return;
        const offset = getCityOffset(nameEn);
        const finalLat = Number(lat) + offset.lat;
        const finalLng = Number(lng) + offset.lng;

        const sizeClass = rank <= 1 ? 'city-major' : rank <= 2 ? 'city-large' : 'city-medium';

        const cityIcon = L.divIcon({
          html: `<div class="city-label ${sizeClass}${isCapital ? ' city-capital' : ''}" title="Drag to reposition (saved with preset; max ${this.getLabelDragMaxPixels()}px)">
                     ${isCapital ? '<div class="city-capital-dot-wrap"><div class="touch-city-fill-dot-inner"></div></div>' : ''}
                     <span class="city-name">${name}</span>
                   </div>`,
          className:  'city-label-wrapper',
          iconSize:   [0, 0],
          iconAnchor: [0, 0]
        });
        const marker = this.createBasemapMapboxMarkerOrLeaflet([finalLat, finalLng], cityIcon, {
          pane: 'cityLabels',
          draggable: true,
          interactive: true,
          keyboard: false
        }, 'center');

        marker._labelAnchorLat = finalLat;
        marker._labelAnchorLng = finalLng;
        marker._basemapOriginLat = finalLat;
        marker._basemapOriginLng = finalLng;
        marker.labelOffsetDx = 0;
        marker.labelOffsetDy = 0;
        const iso3City = (pVal(p, 'ADM0_A3', 'SOV_A3', 'adm0_a3', 'sov_a3') || '').toUpperCase();
        marker._cityAdm0A3 = iso3City;
        marker._cityLabelKey = iso3City ? (iso3City + '|' + nameEn) : ('|' + nameEn);
        this._bindCityBasemapLabelDrag(marker);
        if (!this._isBasemapLabelsDraggable() && marker.dragging) {
          try { marker.dragging.disable(); } catch (_) {}
        }

        marker._cityRank    = rank;
        marker._cityCapital = isCapital;
        marker._cityNameEn  = nameEn;
        marker._cityNameAr  = nameAr;
        marker._cityName    = name;
        marker._cityAdmin2  = String(pVal(p, 'ADM2NAME', 'adm2name', 'admin2') || '').trim();
        marker._cityAdmin1  = String(pVal(p, 'ADM1NAME', 'ADM1NAME_EN', 'adm1name', 'admin1') || '').trim();
        marker._cityCountry = String(pVal(p, 'ADM0NAME', 'SOV0NAME', 'ADMIN', 'admin', 'COUNTRY', 'country') || '').trim();
        marker._regionIds = (iso3City && this._iso3ToRegionIds[iso3City])
          ? this._iso3ToRegionIds[iso3City] : [];
        this._cityMarkers.push(marker);
      });

      const useMapboxLabels = () => {
        const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
        return !!(cfg && cfg.useMapboxPlaceLabelsWhenVector === true);
      };
      // When true, use Mapbox place labels on vector for Dark/Light only. Sat and Basemap styles often have no place
      // layers (imagery-only or custom), so always draw our markers for those so cities/capitals are visible.
      const shouldDrawOurCityMarkers = () => {
        if (!this._isVectorBasemapActive()) return true;
        if (!useMapboxLabels()) return true;
        return true;
      };

      if (mode === 'capitals') {
        const updateCapitals = () => {
          const zoom = this.map.getZoom();
          const minZoom = this.getMinZoomForLabels();
          const visSet = this._visibleCountryRegions;
          const cityNames = this._visibleCityNames;
          const drawOurs = shouldDrawOurCityMarkers();
          this._cityMarkers.forEach(m => {
            const inRegion  = !visSet || m._regionIds.some(r => visSet.has(r));
            const inNameSet = !cityNames || cityNames.has(m._cityName) || cityNames.has(m._cityNameEn) || cityNames.has(m._cityNameAr);
            const show = zoom >= minZoom && this._showCapitals && inRegion && inNameSet && drawOurs;
            if (show  && !this.map.hasLayer(m)) {
              m.addTo(this.map);
              if (this._labelMarkersFadeInMode && m._icon) m._icon.style.opacity = '0';
              else this._fadeInLabelMarker(m);
            }
            if (!show &&  this.map.hasLayer(m)) {
              if (this._labelMarkersFadeInMode) this.map.removeLayer(m);
              else this._fadeOutLabelMarkerThenRemove(m);
            }
          });
        };
        if (this._updateCityVisibility) this.map.off('zoomend', this._updateCityVisibility);
        this._updateCityVisibility = updateCapitals;
        this.map.on('zoomend', this._updateCityVisibility);
        updateCapitals();
      } else {
        const updateCities = () => {
          const zoom = this.map.getZoom();
          const minZoom = this.getMinZoomForLabels();
          const maxRank = maxRankForZoom(zoom);
          const visSet  = this._visibleCountryRegions;
          const drawOurs = shouldDrawOurCityMarkers();
          this._cityMarkers.forEach(m => {
            const inRegion  = !visSet || m._regionIds.some(r => visSet.has(r));
            const cityNames = this._visibleCityNames;
            const inNameSet = !cityNames || cityNames.has(m._cityName) || cityNames.has(m._cityNameEn) || cityNames.has(m._cityNameAr);
            let show;
            if (m._cityCapital) {
              show = zoom >= minZoom && this._showCapitals && inRegion && inNameSet;
            } else {
              const selectedByName = !!(cityNames && inNameSet);
              // If user explicitly selected a city from search, always show it (ignore rank cut-off).
              show = zoom >= minZoom && this._showOtherCities && inRegion && (selectedByName || m._cityRank <= maxRank);
            }
            show = show && drawOurs;
            if (show  && !this.map.hasLayer(m)) {
              m.addTo(this.map);
              if (this._labelMarkersFadeInMode && m._icon) m._icon.style.opacity = '0';
              else this._fadeInLabelMarker(m);
            }
            if (!show &&  this.map.hasLayer(m)) {
              if (this._labelMarkersFadeInMode) this.map.removeLayer(m);
              else this._fadeOutLabelMarkerThenRemove(m);
            }
          });
        };
        if (this._updateCityVisibility) this.map.off('zoomend', this._updateCityVisibility);
        this._updateCityVisibility = updateCities;
        updateCities();
        this.map.on('zoomend', this._updateCityVisibility);
      }
      // Ensure first toggle applies even when city/capital labels finish loading asynchronously.
      try { this.setLanguage(this._getUiLanguage()); } catch (_) {}

      window.logger && window.logger.log(`🏙️ City labels loaded (${mode}): ${this._cityMarkers.length}`, 'system');
      try { this._tryApplyPendingBasemapLabelOffsets(); } catch (_) {}
    }).catch(e => console.warn('City labels load failed:', e));
  }

  toggleOtherCities(show) {
    this._showOtherCities = show;
    if (this._updateCityVisibility) this._updateCityVisibility();
  }

  setVisibleCityNames(names) {
    this._visibleCityNames = (names && names.size) ? names : null;
    if (this._updateCityVisibility) this._updateCityVisibility();
  }

  getCityNames() {
    const names = [];
    (this._cityMarkers || []).forEach(m => { if (m._cityName) names.push(m._cityName); });
    names.sort();
    return [...new Set(names)];
  }

  getCityNamesForSearch() {
    const names = new Set();
    (this._cityMarkers || []).forEach((m) => {
      if (m._cityNameEn) names.add(m._cityNameEn);
      if (m._cityNameAr) names.add(m._cityNameAr);
      if (m._cityName) names.add(m._cityName);
    });
    return [...names].sort((a, b) => String(a).localeCompare(String(b)));
  }
}

// Export for global access
window.MapCore = MapCore;

// Export for module loading
if (typeof module !== 'undefined' && module.exports) {
  module.exports = MapCore;
}