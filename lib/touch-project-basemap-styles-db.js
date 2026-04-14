'use strict';

/**
 * Project-level basemap catalog in PostgreSQL / Oracle (same JSON shape as
 * GET/PUT /api/project/basemap-styles file mode under assets/basemap-styles/).
 * Wired from server.js when relational DB is enabled.
 */
const dbDriver = require('./db-driver');
const {
  MAX_HOME_BASEMAP_STYLES_BODY_BYTES,
  validateHomeBasemapStylesV2Payload
} = require('./home-basemap-styles-payload');

function touchDb() {
  return require('./touch-db');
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

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let rejected = false;
    req.on('data', chunk => {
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

function rowUpdatedMs(row) {
  const v = row && (row.updated_at != null ? row.updated_at : row.UPDATED_AT);
  if (v == null) return Date.now();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(String(v));
  return Number.isFinite(n) ? n : Date.now();
}

function rowHidden(row) {
  const h = row && (row.hidden != null ? row.hidden : row.HIDDEN);
  return h === true || h === 1 || h === '1';
}

function parseOrderJson(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.map(x => String(x));
  if (typeof raw === 'string') {
    try {
      const j = JSON.parse(raw);
      return Array.isArray(j) ? j.map(x => String(x)) : [];
    } catch (_) {
      return [];
    }
  }
  if (typeof raw === 'object') {
    try {
      return Array.isArray(raw) ? raw.map(x => String(x)) : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

async function loadDocumentFromDb() {
  const pool = dbDriver.getPool();
  const catR = await pool.query('SELECT version, selected_id, order_json FROM project_basemap_catalog WHERE id = 1');
  const stR = await pool.query(
    'SELECT id, name, url, basemap_provider, hidden, sort_order, updated_at FROM project_basemap_style ORDER BY sort_order ASC, id ASC'
  );
  const rows = stR.rows || [];
  if (!rows.length) return null;
  const byId = new Map();
  for (const r of rows) {
    const id = String(r.id != null ? r.id : r.ID || '').trim();
    if (!id) continue;
    const name = String(r.name != null ? r.name : r.NAME || 'Basemap').slice(0, 120);
    const url = String(r.url != null ? r.url : r.URL || '').trim();
    const bp = String(r.basemap_provider != null ? r.basemap_provider : r.BASEMAP_PROVIDER || '')
      .trim()
      .toLowerCase();
    const item = { id, name, url, hidden: rowHidden(r), modified: rowUpdatedMs(r) };
    if (bp === 'mapbox' || bp === 'esri' || bp === 'leaflet') item.basemapProvider = bp;
    byId.set(id, item);
  }
  const cat = catR.rows && catR.rows[0] ? catR.rows[0] : {};
  const orderRaw = cat.order_json != null ? cat.order_json : cat.ORDER_JSON;
  const order = parseOrderJson(orderRaw);
  const idsOrdered = [];
  for (const id of order) {
    if (byId.has(id)) idsOrdered.push(id);
  }
  const rest = [...byId.keys()].filter(id => !idsOrdered.includes(id)).sort();
  for (const id of rest) idsOrdered.push(id);
  const items = idsOrdered.map(id => byId.get(id)).filter(Boolean);
  if (!items.length) return null;
  const selRaw = cat.selected_id != null ? cat.selected_id : cat.SELECTED_ID;
  let selectedId = String(selRaw == null ? '' : selRaw).trim();
  if (!selectedId || !items.some(x => x.id === selectedId)) selectedId = items[0].id;
  return { version: 2, selectedId, items };
}

async function handleGet(req, res) {
  if (req.method !== 'GET') {
    return json(res, 405, { error: 'Method not allowed' });
  }
  try {
    const document = await loadDocumentFromDb();
    return json(res, 200, {
      document,
      storage: dbDriver.isOracle() ? 'oracle' : 'postgresql',
      directory: null
    });
  } catch (e) {
    const msg = String(e.message || '');
    if (msg.includes('project_basemap') || /ORA-00942|42P01/i.test(msg)) {
      return json(res, 200, {
        document: null,
        storage: dbDriver.isOracle() ? 'oracle' : 'postgresql',
        directory: null
      });
    }
    console.error('[project] basemap-styles-db get:', e.message);
    return json(res, 500, { error: 'Read failed', detail: String(e.message || '').slice(0, 400) });
  }
}

async function handlePut(req, res) {
  if (req.method !== 'PUT') {
    return json(res, 405, { error: 'Method not allowed' });
  }
  const td = touchDb();
  const user = await td.getSessionUser(req);
  if (!td.requireUser(res, user)) return;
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

  const items = v.value.items;
  const order = items.map(it => String(it.id));
  const selectedId = String(v.value.selectedId || '').trim();
  const version = 1;
  const orderJsonStr = JSON.stringify(order);

  const client = await dbDriver.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM project_basemap_style');
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const id = String(it.id).slice(0, 128);
      const name = String(it.name || 'Basemap').slice(0, 400);
      const url = String(it.url || '').trim().slice(0, 4000);
      const bp = String(it.basemapProvider || '').trim().toLowerCase() || null;
      const hiddenBind = dbDriver.isOracle() ? (it.hidden ? 1 : 0) : !!it.hidden;
      const mod = typeof it.modified === 'number' && Number.isFinite(it.modified) ? new Date(it.modified) : new Date();
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `INSERT INTO project_basemap_style (id, name, url, basemap_provider, hidden, sort_order, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, name, url, bp, hiddenBind, i, mod]
      );
    }
    const sel = selectedId && items.some(x => x.id === selectedId) ? selectedId : items[0].id;
    await client.query('DELETE FROM project_basemap_catalog WHERE id = 1');
    if (dbDriver.isOracle()) {
      await client.query(
        `INSERT INTO project_basemap_catalog (id, version, selected_id, order_json, updated_at)
         VALUES (1, $1, $2, $3, CURRENT_TIMESTAMP)`,
        [version, sel, orderJsonStr]
      );
    } else {
      await client.query(
        `INSERT INTO project_basemap_catalog (id, version, selected_id, order_json, updated_at)
         VALUES (1, $1, $2, $3::jsonb, now())`,
        [version, sel, orderJsonStr]
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    console.error('[project] basemap-styles-db put:', e.message);
    return json(res, 500, { error: 'Save failed', detail: String(e.message || '').slice(0, 400) });
  } finally {
    client.release();
  }

  let document;
  try {
    document = await loadDocumentFromDb();
  } catch (_) {
    document = v.value;
  }
  return json(res, 200, {
    ok: true,
    storage: dbDriver.isOracle() ? 'oracle' : 'postgresql',
    directory: null,
    document
  });
}

module.exports = { handleGet, handlePut };
