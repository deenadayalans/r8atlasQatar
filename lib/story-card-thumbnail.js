'use strict';

/**
 * Story Build home cards: one preview image per story (camera + basemap).
 * Used by server.js (file bundles) and lib/touch-db.js (PostgreSQL list).
 *
 * When the story or scene uses an ArcGIS https tile template, we build a direct
 * tile URL so previews match Esri topo/street. Otherwise we use the local
 * /tiles/{dark|light|sat|ref} proxy (Carto / World Imagery).
 */

function substituteTileTemplate(tpl, z, x, y) {
  return String(tpl || '')
    .replace(/\{z\}/gi, String(z))
    .replace(/\{x\}/gi, String(x))
    .replace(/\{y\}/gi, String(y))
    .replace(/\{s\}/gi, 'a');
}

/** @returns {string|null} */
function tryHttpsBasemapTileUrl(lat, lng, zoom, templateUrl) {
  const u = String(templateUrl || '').trim();
  if (!/^https:\/\//i.test(u) || !/\{[zyx]\}/i.test(u)) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const z = Math.max(2, Math.min(14, Math.round(Number.isFinite(zoom) ? zoom : 9.25)));
  const latClamped = Math.max(-85, Math.min(85, lat));
  const lngClamped = Math.max(-180, Math.min(180, lng));
  const latRad = (latClamped * Math.PI) / 180;
  const n = Math.pow(2, z);
  const x = Math.floor(((lngClamped + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= n || y >= n) return null;
  return substituteTileTemplate(u, z, x, y);
}

/**
 * Map scene basemap field (+ bundle envelope) to a cached /tiles layer key.
 * Must match server handleTileProxy: dark | light | sat | ref.
 */
function thumbnailTileLayerFromSceneBasemap(basemapRaw, bundle, scenePayload) {
  let bm = String(basemapRaw == null ? '' : basemapRaw)
    .trim()
    .toLowerCase();
  if (bm === 'mb_basemap') bm = 'custom';
  if (bm === 'mb_satellite' || bm === 'satellite' || bm === 'sat') return 'sat';
  if (bm === 'mb_dark' || bm === 'dark') return 'dark';
  if (bm === 'mb_light' || bm === 'light') return 'light';
  if (bm === 'custom' || bm === 'basemap' || !bm) {
    try {
      const env =
        bundle && bundle.basemapEnvelope && typeof bundle.basemapEnvelope === 'object'
          ? bundle.basemapEnvelope
          : null;
      const tbs =
        env && env.touchBasemapSettings && typeof env.touchBasemapSettings === 'object'
          ? env.touchBasemapSettings
          : null;
      const inner = tbs && tbs.basemap && typeof tbs.basemap === 'object' ? tbs.basemap : {};
      const t = String(inner.type || '').toLowerCase();
      if (t === 'satellite' || t === 'sat') return 'sat';
      if (t === 'dark') return 'dark';
      if (t === 'light') return 'light';
      const url = String(inner.mapboxStyleUrl || inner.basemapUri || '').toLowerCase();
      if (url.includes('satellite') || url.includes('imagery')) return 'sat';
      if (url.includes('dark')) return 'dark';
      if (url.includes('light')) return 'light';
    } catch (_) {
      /* ignore */
    }
    const sp = scenePayload && typeof scenePayload === 'object' ? scenePayload : {};
    const url2 = String(sp.mapboxStyleUrl || sp.basemapUri || '').toLowerCase();
    if (url2.includes('satellite') || url2.includes('imagery')) return 'sat';
    if (url2.includes('dark')) return 'dark';
    if (url2.includes('light')) return 'light';
    return 'light';
  }
  return 'sat';
}

function storyProxyThumbnailPath(lat, lng, zoom, layer) {
  const lyr = layer === 'dark' || layer === 'light' || layer === 'ref' ? layer : 'sat';
  const z = Number.isFinite(zoom) ? Math.max(2, Math.min(14, Math.round(zoom))) : 10;
  const latClamped = Math.max(-85, Math.min(85, lat));
  const lngClamped = Math.max(-180, Math.min(180, lng));
  const latRad = (latClamped * Math.PI) / 180;
  const n = Math.pow(2, z);
  const x = Math.floor(((lngClamped + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return '/tiles/' + lyr + '/' + z + '/' + x + '/' + y + '.png';
}

function basemapHttpsFromEnvelope(bundle) {
  try {
    const env = bundle && bundle.basemapEnvelope && typeof bundle.basemapEnvelope === 'object' ? bundle.basemapEnvelope : null;
    const tbs = env && env.touchBasemapSettings && typeof env.touchBasemapSettings === 'object' ? env.touchBasemapSettings : null;
    const inner = tbs && tbs.basemap && typeof tbs.basemap === 'object' ? tbs.basemap : {};
    const u = String(inner.basemapUri || inner.mapboxStyleUrl || '').trim();
    return u || null;
  } catch (_) {
    return null;
  }
}

function envelopeBasemapIsEsri(bundle) {
  try {
    const env = bundle && bundle.basemapEnvelope && typeof bundle.basemapEnvelope === 'object' ? bundle.basemapEnvelope : null;
    const tbs = env && env.touchBasemapSettings && typeof env.touchBasemapSettings === 'object' ? env.touchBasemapSettings : null;
    const inner = tbs && tbs.basemap && typeof tbs.basemap === 'object' ? tbs.basemap : {};
    return String(inner.basemapProvider || '').toLowerCase() === 'esri';
  } catch (_) {
    return false;
  }
}

/**
 * Mapbox GL styles (`mapbox://styles/…`) are not https tile templates — without this we wrongly used
 * local /tiles/light (Carto), which looked like a different “Esri” map than the story’s Mapbox street view.
 */
function resolveMapboxStyleUrlForThumbnail(storyBundle, scenePayload) {
  if (envelopeBasemapIsEsri(storyBundle)) return '';
  const p = scenePayload && typeof scenePayload === 'object' ? scenePayload : {};
  const sceneS = String(p.mapboxStyleUrl || '').trim();
  if (/^mapbox:\/\/styles\//i.test(sceneS)) return sceneS;
  const sceneUri = String(p.basemapUri || '').trim();
  if (/^mapbox:\/\/styles\//i.test(sceneUri)) return sceneUri;
  try {
    const env =
      storyBundle && storyBundle.basemapEnvelope && typeof storyBundle.basemapEnvelope === 'object'
        ? storyBundle.basemapEnvelope
        : null;
    const tbs = env && env.touchBasemapSettings && typeof env.touchBasemapSettings === 'object' ? env.touchBasemapSettings : null;
    const inner = tbs && tbs.basemap && typeof tbs.basemap === 'object' ? tbs.basemap : {};
    if (String(inner.basemapProvider || '').toLowerCase() === 'esri') return '';
    const envS = String(inner.mapboxStyleUrl || '').trim();
    if (/^mapbox:\/\/styles\//i.test(envS)) return envS;
    const envUri = String(inner.basemapUri || '').trim();
    if (/^mapbox:\/\/styles\//i.test(envUri)) return envUri;
  } catch (_) {
    /* ignore */
  }
  return '';
}

/** Same-origin URL; server adds token and proxies Mapbox Static Images API (no token in JSON lists). */
function mapboxStoryCardStaticThumbnailPath(lat, lng, zoom, mapboxStyleUrl) {
  const s = String(mapboxStyleUrl || '').trim();
  if (!/^mapbox:\/\/styles\/[^/]+\/[^/?#]+$/i.test(s)) return null;
  const latN = Number(lat);
  const lngN = Number(lng);
  if (!Number.isFinite(latN) || !Number.isFinite(lngN)) return null;
  let z = Number(zoom);
  if (!Number.isFinite(z)) z = 9;
  z = Math.max(0, Math.min(20, Math.round(z * 100) / 100));
  const params = new URLSearchParams();
  params.set('lat', String(Math.round(latN * 1e6) / 1e6));
  params.set('lng', String(Math.round(lngN * 1e6) / 1e6));
  params.set('z', String(z));
  params.set('style', s);
  return '/api/mapbox-story-card-static?' + params.toString();
}

/**
 * @param {object} storyBundle - Story JSON (file or merged DB payload + id/sceneIds)
 * @param {object|null|undefined} sceneRow - Parsed scene file / scenes.payload row (optional)
 * @returns {string|null}
 */
function computeStoryCardThumbnailUrl(storyBundle, sceneRow) {
  const storyObj = storyBundle && typeof storyBundle === 'object' ? storyBundle : {};
  const hadSceneRow = sceneRow != null && typeof sceneRow === 'object';
  const row = hadSceneRow ? sceneRow : {};
  const p = row.payload && typeof row.payload === 'object' ? row.payload : hadSceneRow ? row : {};
  const v = p.view || (row.view && typeof row.view === 'object' ? row.view : {});
  let lat = Number(v.lat);
  let lng = Number(v.lng);
  let zoom = Number(v.zoom);
  // No synthetic default center: missing view would make unrelated stories share the same tile.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!Number.isFinite(zoom)) zoom = 9.25;

  const basemapField =
    p.basemap != null && String(p.basemap).trim() !== ''
      ? p.basemap
      : row.basemap != null && String(row.basemap).trim() !== ''
        ? row.basemap
        : '';

  const fromEnv = basemapHttpsFromEnvelope(storyObj);
  const directEnv = tryHttpsBasemapTileUrl(lat, lng, zoom, fromEnv);
  if (directEnv) return directEnv;

  const sceneUrl = String(p.mapboxStyleUrl || p.basemapUri || '').trim();
  const directScene = tryHttpsBasemapTileUrl(lat, lng, zoom, sceneUrl);
  if (directScene) return directScene;

  const mapboxStyle = resolveMapboxStyleUrlForThumbnail(storyObj, p);
  if (mapboxStyle) {
    const staticPath = mapboxStoryCardStaticThumbnailPath(lat, lng, zoom, mapboxStyle);
    if (staticPath) return staticPath;
  }

  const layer = thumbnailTileLayerFromSceneBasemap(basemapField, storyObj, p);
  return storyProxyThumbnailPath(lat, lng, zoom, layer);
}

module.exports = {
  computeStoryCardThumbnailUrl,
  thumbnailTileLayerFromSceneBasemap,
  storyProxyThumbnailPath,
  tryHttpsBasemapTileUrl,
  resolveMapboxStyleUrlForThumbnail,
  mapboxStoryCardStaticThumbnailPath
};
