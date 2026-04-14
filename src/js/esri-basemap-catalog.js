/**
 * ArcGIS Online MapServer catalog (tiled services only) for Scene panel Esri style picker.
 * Loaded before map-core.js. MapCore.loadEsriBasemapCatalog delegates here.
 */
(function (global) {
  'use strict';

  function mapServerJsonIsTiledRaster(meta) {
    if (!meta || typeof meta !== 'object') return false;
    const ti = meta.tileInfo;
    if (!ti || typeof ti !== 'object') return false;
    if (!Array.isArray(ti.lods) || ti.lods.length === 0) return false;
    return true;
  }

  async function fetchEsriBasemapCatalogFromArcgisOnline(catOpts) {
    const cat = catOpts && typeof catOpts === 'object' ? catOpts : {};
    const baseRoot = String(cat.servicesBaseUrl || 'https://services.arcgisonline.com/arcgis/rest/services').replace(/\/$/, '');
    const folders = Array.isArray(cat.folders) && cat.folders.length
      ? cat.folders.map(String)
      : ['Canvas', 'Ocean', 'Polar', 'Reference', 'Specialty', 'Elevation'];
    const candidates = [];
    const seenNames = new Set();
    const pushCandidate = (serviceFullName, type) => {
      if (String(type || '').toLowerCase() !== 'mapserver' || !serviceFullName) return;
      const name = String(serviceFullName).trim();
      if (seenNames.has(name)) return;
      seenNames.add(name);
      candidates.push(name);
    };
    const fetchJson = async (pathSuffix) => {
      const u = baseRoot + pathSuffix + (pathSuffix.includes('?') ? '&' : '?') + 'f=json';
      const r = await fetch(u, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    };
    const mapServerMetaPath = (serviceFullName) => {
      const segs = String(serviceFullName).trim().split('/').filter(Boolean).map((s) => encodeURIComponent(s));
      return '/' + segs.join('/') + '/MapServer';
    };
    const root = await fetchJson('');
    (root.services || []).forEach((svc) => pushCandidate(svc.name, svc.type));
    for (let i = 0; i < folders.length; i++) {
      const folder = folders[i];
      try {
        const j = await fetchJson('/' + encodeURIComponent(folder));
        (j.services || []).forEach((svc) => pushCandidate(svc.name, svc.type));
      } catch (_) {}
    }
    const verifyConcurrency = Math.max(1, Math.min(12, Number(cat.catalogVerifyConcurrency) || 8));
    const out = [];
    let idx = 0;
    const worker = async () => {
      for (;;) {
        const i = idx++;
        if (i >= candidates.length) return;
        const name = candidates[i];
        try {
          const meta = await fetchJson(mapServerMetaPath(name));
          if (!mapServerJsonIsTiledRaster(meta)) continue;
          const tileTemplate = `${baseRoot}/${name}/MapServer/tile/{z}/{y}/{x}`;
          const short = name.includes('/') ? name.split('/').slice(1).join(' · ') : name;
          const label = short.replace(/_/g, ' ');
          out.push({ id: name, name: label, tileTemplate });
        } catch (_) {}
      }
    };
    await Promise.all(Array.from({ length: verifyConcurrency }, () => worker()));
    out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return out;
  }

  async function loadEsriBasemapCatalog() {
    const map = (global.TOUCH_CONFIG && global.TOUCH_CONFIG.map) || {};
    const eb = map.esriBasemap || {};
    const cat = eb.catalog || {};
    if (cat.enabled === false) return [];
    const ttl = Number.isFinite(Number(cat.sessionCacheTtlMs))
      ? Math.max(60_000, Number(cat.sessionCacheTtlMs))
      : 3600000;
    const cacheKey = 'touch_esri_basemap_catalog_v2';
    try {
      const raw = global.sessionStorage.getItem(cacheKey);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && Array.isArray(o.items) && typeof o.t === 'number' && (Date.now() - o.t) < ttl && o.items.length) {
          return o.items;
        }
      }
    } catch (_) {}
    const items = await fetchEsriBasemapCatalogFromArcgisOnline(cat);
    if (items.length) {
      try {
        global.sessionStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), items }));
      } catch (_) {}
    }
    return items;
  }

  /** Scene / Home UI slot → storage key (`touch_basemap_settings.basemap.esriTileByType`). */
  function esriSlotFromSceneBase(dataBase) {
    const b = String(dataBase || 'basemap').toLowerCase();
    if (b === 'satellite' || b === 'sat') return 'satellite';
    if (b === 'dark') return 'dark';
    if (b === 'light') return 'light';
    return 'basemap';
  }

  function getEsriTileOverridesFromStorage() {
    try {
      const raw = global.localStorage.getItem('touch_basemap_settings');
      if (!raw) return {};
      const p = JSON.parse(raw);
      const et = p && p.basemap && p.basemap.esriTileByType;
      if (et && typeof et === 'object') return et;
    } catch (_) {}
    return {};
  }

  /**
   * Persist Esri tile template for a basemap slot (`basemap` | `satellite` | `dark` | `light`).
   * Pass null/empty url to clear override for that slot.
   */
  function persistEsriTileOverride(slot, templateUrl) {
    const s = esriSlotFromSceneBase(slot);
    const KEY = 'touch_basemap_settings';
    try {
      const raw = global.localStorage.getItem(KEY);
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
      global.localStorage.setItem(KEY, JSON.stringify({ ...base, basemap: bm }));
    } catch (_) {}
  }

  /** Resolved tile URL for a slot (overrides → config tileTemplates → built-in defaults). */
  function getResolvedEsriTileUrlForSlot(slot) {
    const s = esriSlotFromSceneBase(slot);
    const overrides = getEsriTileOverridesFromStorage();
    const fromLs = typeof overrides[s] === 'string' && overrides[s].trim() ? overrides[s].trim() : '';
    if (fromLs) return fromLs;
    const map = (global.TOUCH_CONFIG && global.TOUCH_CONFIG.map) || {};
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
    if (s === 'satellite') return pick('satellite') || defaults.satellite;
    if (s === 'dark') return pick('dark') || defaults.dark;
    if (s === 'light') return pick('light') || defaults.light;
    return pick('basemap') || defaults.basemap;
  }

  global.TOUCH_esriBasemapCatalog = {
    fetchEsriBasemapCatalogFromArcgisOnline,
    loadEsriBasemapCatalog,
    esriSlotFromSceneBase,
    getEsriTileOverridesFromStorage,
    persistEsriTileOverride,
    getResolvedEsriTileUrlForSlot
  };
})(typeof window !== 'undefined' ? window : globalThis);
