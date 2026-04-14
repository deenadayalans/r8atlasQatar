/**
 * Project-level basemap catalog: one JSON file per style under assets/basemap-styles/
 * (override with TOUCH_PROJECT_BASEMAP_STYLES_DIR). Each file is named after the style
 * (safe id stem); body uses { name, uri, basemapProvider?, hidden?, updatedAt? }.
 * Optional basemapProvider: "mapbox" | "esri" | "leaflet" (aliases on disk: provider, source).
 * Meta: _catalog.json holds { version, selectedId, order: [stem, ...] }.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {
  MAX_HOME_BASEMAP_STYLES_BODY_BYTES,
  validateHomeBasemapStylesV2Payload
} = require('./home-basemap-styles-payload');

const CATALOG_FILE = '_catalog.json';

let touchFileAuth = null;
try {
  touchFileAuth = require('./touch-file-auth');
} catch (_) {
  touchFileAuth = null;
}

function stylesRoot() {
  return process.env.TOUCH_PROJECT_BASEMAP_STYLES_DIR
    ? path.resolve(process.env.TOUCH_PROJECT_BASEMAP_STYLES_DIR)
    : path.join(__dirname, '..', 'assets', 'basemap-styles');
}

function addSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
}

function json(res, status, obj) {
  addSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function slugFromDisplayName(name) {
  let s = String(name || 'basemap')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!s) s = 'basemap';
  if (s.length > 100) s = s.slice(0, 100).replace(/-+$/g, '');
  return s;
}

/** Prefer stable item.id when it is a safe filename stem; else slug(name). */
function stemForItem(it) {
  const id = String(it && it.id != null ? it.id : '').trim();
  if (/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id)) return id;
  return slugFromDisplayName(it && it.name);
}

function stemsForItems(items) {
  const seen = new Set();
  const out = [];
  for (let i = 0; i < items.length; i++) {
    let s = stemForItem(items[i]);
    if (seen.has(s)) {
      let n = 2;
      while (seen.has(s + '-' + n)) n++;
      s = s + '-' + n;
    }
    seen.add(s);
    out.push(s);
  }
  return out;
}

function listStyleJsonFilenames(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
}

function fileItemFromPath(root, filename) {
  const stem = filename.replace(/\.json$/i, '');
  const fp = path.join(root, filename);
  let st;
  try {
    st = fs.statSync(fp);
  } catch (_) {
    return null;
  }
  const data = readJsonFile(fp);
  if (!data || typeof data !== 'object') return null;
  const uri = String(data.uri || data.url || '').trim();
  if (!uri) return null;
  const name = String(data.name != null ? data.name : stem).slice(0, 120);
  const hidden = !!data.hidden;
  const mod =
    typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt)
      ? data.updatedAt
      : st.mtimeMs || Date.now();
  let prov = '';
  if (/^mapbox:\/\//i.test(uri)) prov = 'mapbox';
  else if (/^https:\/\//i.test(uri)) prov = 'esri';
  else {
    const rawProv = String(
      data.basemapProvider != null ? data.basemapProvider : data.provider != null ? data.provider : data.source != null ? data.source : ''
    )
      .trim()
      .toLowerCase();
    if (rawProv === 'mapbox' || rawProv === 'esri' || rawProv === 'leaflet') prov = rawProv;
  }
  const item = { id: stem, name, url: uri, hidden, modified: mod };
  if (prov) item.basemapProvider = prov;
  return item;
}

function readCatalogMeta(root) {
  const p = path.join(root, CATALOG_FILE);
  if (!fs.existsSync(p)) return { order: null, selectedId: '' };
  const o = readJsonFile(p);
  if (!o || typeof o !== 'object') return { order: null, selectedId: '' };
  return {
    order: Array.isArray(o.order) ? o.order.map((x) => String(x)) : null,
    selectedId: o.selectedId != null ? String(o.selectedId).trim() : ''
  };
}

function buildDocumentFromDisk(root) {
  if (!fs.existsSync(root)) return null;
  const files = listStyleJsonFilenames(root);
  const byStem = new Map();
  for (const f of files) {
    const it = fileItemFromPath(root, f);
    if (it) byStem.set(it.id, it);
  }
  if (!byStem.size) return null;
  const meta = readCatalogMeta(root);
  const idsOrdered = [];
  if (meta.order && meta.order.length) {
    for (const id of meta.order) {
      if (byStem.has(id)) idsOrdered.push(id);
    }
  }
  const rest = [...byStem.keys()].filter((id) => !idsOrdered.includes(id)).sort();
  for (const id of rest) idsOrdered.push(id);
  const items = idsOrdered.map((id) => byStem.get(id));
  let selectedId =
    meta.selectedId && items.some((x) => x.id === meta.selectedId) ? meta.selectedId : items[0].id;
  return { version: 2, selectedId, items };
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      body += chunk;
      if (body.length > maxBytes) {
        rejected = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
      }
    });
    req.on('end', () => {
      if (rejected) return;
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function gateProjectBasemapWrite(req, res) {
  if (!touchFileAuth || !touchFileAuth.isEnabled()) return true;
  if (touchFileAuth.isOptional()) return true;
  const user = touchFileAuth.getSessionUser(req);
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
    return false;
  }
  return true;
}

async function handleGet(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  try {
    const root = stylesRoot();
    const document = buildDocumentFromDisk(root);
    return json(res, 200, {
      document,
      storage: 'project-files',
      directory: 'assets/basemap-styles'
    });
  } catch (e) {
    console.error('[project] basemap-styles get:', e.message);
    return json(res, 500, { error: 'Read failed', detail: String(e.message || '').slice(0, 400) });
  }
}

async function handlePut(req, res) {
  if (req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (!gateProjectBasemapWrite(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, MAX_HOME_BASEMAP_STYLES_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const rawDoc = body && typeof body.document === 'object' ? body.document : body;
  const v = validateHomeBasemapStylesV2Payload(rawDoc);
  if (!v.ok) return json(res, 400, { error: v.error });
  const root = stylesRoot();
  const stems = stemsForItems(v.value.items);
  const stemSet = new Set(stems);
  try {
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(root)) {
      for (const f of fs.readdirSync(root)) {
        if (!f.endsWith('.json') || f.startsWith('_')) continue;
        const stem = f.replace(/\.json$/i, '');
        if (!stemSet.has(stem)) {
          try {
            fs.unlinkSync(path.join(root, f));
          } catch (_) {}
        }
      }
    }
    for (let i = 0; i < v.value.items.length; i++) {
      const it = v.value.items[i];
      const stem = stems[i];
      const payload = {
        name: it.name,
        uri: it.url,
        hidden: it.hidden,
        updatedAt: it.modified || Date.now()
      };
      const bp = String(it.basemapProvider != null ? it.basemapProvider : '').trim().toLowerCase();
      if (bp === 'mapbox' || bp === 'esri' || bp === 'leaflet') payload.basemapProvider = bp;
      atomicWriteJson(path.join(root, stem + '.json'), payload);
    }
    let selectedStem = '';
    const sel = String(v.value.selectedId || '').trim();
    for (let j = 0; j < v.value.items.length; j++) {
      if (String(v.value.items[j].id) === sel) {
        selectedStem = stems[j];
        break;
      }
    }
    if (!selectedStem || !stemSet.has(selectedStem)) selectedStem = stems[0];
    atomicWriteJson(path.join(root, CATALOG_FILE), {
      version: 1,
      selectedId: selectedStem,
      order: stems
    });
    const document = buildDocumentFromDisk(root);
    return json(res, 200, {
      ok: true,
      storage: 'project-files',
      directory: 'assets/basemap-styles',
      document
    });
  } catch (e) {
    console.error('[project] basemap-styles put:', e.message);
    return json(res, 500, { error: 'Save failed', detail: String(e.message || '').slice(0, 400) });
  }
}

module.exports = { handleGet, handlePut, stylesRoot, buildDocumentFromDisk };
