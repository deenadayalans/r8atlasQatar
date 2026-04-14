'use strict';

/** Max JSON body for PUT /api/user/home-basemap-styles (file + DB handlers). */
const MAX_HOME_BASEMAP_STYLES_BODY_BYTES = 450000;

function validateHomeBasemapStylesV2Payload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Expected object' };
  if (raw.version !== 2) return { ok: false, error: 'version must be 2' };
  if (!Array.isArray(raw.items)) return { ok: false, error: 'items must be an array' };
  if (raw.items.length > 500) return { ok: false, error: 'too many items' };
  for (let i = 0; i < raw.items.length; i++) {
    const it = raw.items[i];
    if (!it || typeof it !== 'object') return { ok: false, error: 'invalid item' };
    if (!it.id || !it.url) return { ok: false, error: 'each item needs id and url' };
  }
  const items = raw.items.map((it) => {
    const row = {
      id: String(it.id).slice(0, 128),
      name: String(it.name != null ? it.name : 'Basemap').slice(0, 120),
      url: String(it.url || '').trim().slice(0, 4000),
      hidden: !!it.hidden,
      modified: typeof it.modified === 'number' && Number.isFinite(it.modified) ? it.modified : Date.now()
    };
    const bp = String(
      it.basemapProvider != null ? it.basemapProvider : it.provider != null ? it.provider : it.source != null ? it.source : ''
    )
      .trim()
      .toLowerCase();
    if (bp === 'mapbox' || bp === 'esri' || bp === 'leaflet') row.basemapProvider = bp;
    return row;
  });
  let sel = raw.selectedId != null ? String(raw.selectedId) : '';
  if (!sel || !items.some((x) => x.id === sel)) sel = items[0] ? items[0].id : '';
  return { ok: true, value: { version: 2, selectedId: sel, items } };
}

module.exports = {
  MAX_HOME_BASEMAP_STYLES_BODY_BYTES,
  validateHomeBasemapStylesV2Payload
};
