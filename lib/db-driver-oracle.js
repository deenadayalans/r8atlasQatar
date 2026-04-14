'use strict';

const fs = require('fs');
const path = require('path');
const oracledb = require('oracledb');
const { translatePgSqlToOracle } = require('./oracle-sql-translate');

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

let pool;
/** In-flight `oracledb.createPool()` — concurrent callers await the same promise (no duplicate pools). */
let poolCreationPromise;

function isLobLike(v) {
  return !!(v && typeof v === 'object' && typeof v.getData === 'function');
}

async function lowerRowKeysAndLobs(row) {
  if (!row || typeof row !== 'object') return row;
  const o = {};
  for (const k of Object.keys(row)) {
    let v = row[k];
    if (isLobLike(v)) {
      try {
        const data = await v.getData();
        v = Buffer.isBuffer(data) ? data.toString('utf8') : data != null ? String(data) : null;
      } catch (_) {
        v = null;
      }
    }
    o[k.toLowerCase()] = v;
  }
  return o;
}

function isSelectSql(sql) {
  const t = String(sql).trim();
  return /^(SELECT|WITH)\b/i.test(t);
}

/**
 * PostgreSQL $n maps by number. node-oracledb binds positionally in order of placeholders
 * left-to-right, not by :n label — so `SET x=:2 WHERE id=:1` with [id, enc] must become
 * `:1` then `:2` with binds [enc, id]. Renumber placeholders in appearance order.
 */
function rewriteOracleBindOrder(sql, params) {
  const arr = Array.isArray(params) ? params : [];
  const binds = [];
  let out = '';
  let last = 0;
  const re = /:(\d+)/g;
  let m;
  let seq = 1;
  while ((m = re.exec(sql)) !== null) {
    out += sql.slice(last, m.index) + ':' + seq++;
    const idx = parseInt(m[1], 10) - 1;
    binds.push(idx >= 0 && idx < arr.length ? arr[idx] : undefined);
    last = m.index + m[0].length;
  }
  out += sql.slice(last);
  return { sql: out, binds };
}

async function normalizeRows(result, sql) {
  const raw = result.rows || [];
  const rows = [];
  for (const rr of raw) {
    // eslint-disable-next-line no-await-in-loop
    rows.push(await lowerRowKeysAndLobs(rr));
  }
  const select = isSelectSql(sql);
  let rowCount;
  if (select) {
    rowCount = rows.length;
  } else if (result.rowsAffected != null && result.rowsAffected !== false) {
    rowCount = Array.isArray(result.rowsAffected)
      ? result.rowsAffected.reduce((a, b) => a + b, 0)
      : result.rowsAffected;
  } else {
    rowCount = rows.length;
  }
  return { rows, rowCount };
}

async function runExecute(conn, sql, params, execOpts) {
  const translated = translatePgSqlToOracle(sql);
  const { sql: sqlO, binds } = rewriteOracleBindOrder(translated, params == null ? [] : params);
  const opts = Object.assign({ outFormat: oracledb.OUT_FORMAT_OBJECT }, execOpts || {});
  const result = await conn.execute(sqlO, binds, opts);
  return await normalizeRows(result, sqlO);
}

function getPool() {
  if (!process.env.ORACLE_USER || !process.env.ORACLE_PASSWORD || !process.env.ORACLE_CONNECT_STRING) {
    return null;
  }
  return {
    query: (text, params) => poolQuery(text, params),
    connect: () => poolConnect()
  };
}

async function poolQuery(text, params) {
  await createPoolAsync();
  const conn = await pool.getConnection();
  try {
    const result = await runExecute(conn, text, params, { autoCommit: true });
    return result;
  } finally {
    await conn.close();
  }
}

async function poolConnect() {
  await createPoolAsync();
  const conn = await pool.getConnection();
  let inTx = false;
  return {
    query: async (text, params) => {
      const t = String(text).trim();
      if (t === 'BEGIN') {
        inTx = true;
        return { rows: [], rowCount: 0 };
      }
      if (t === 'COMMIT') {
        await conn.commit();
        inTx = false;
        return { rows: [], rowCount: 0 };
      }
      if (t === 'ROLLBACK') {
        await conn.rollback();
        inTx = false;
        return { rows: [], rowCount: 0 };
      }
      const opts = { autoCommit: !inTx };
      return runExecute(conn, text, params, opts);
    },
    release: async () => {
      try {
        await conn.close();
      } catch (_) {}
    }
  };
}

async function createPoolAsync() {
  if (pool) return pool;
  if (!poolCreationPromise) {
    poolCreationPromise = oracledb
      .createPool({
        user: process.env.ORACLE_USER,
        password: process.env.ORACLE_PASSWORD,
        connectString: process.env.ORACLE_CONNECT_STRING,
        poolMin: 1,
        poolMax: 12,
        poolTimeout: 60,
        stmtCacheSize: 30
      })
      .then((p) => {
        pool = p;
        return p;
      })
      .catch((err) => {
        poolCreationPromise = null;
        throw err;
      });
  }
  return poolCreationPromise;
}

async function applySchema() {
  await createPoolAsync();
  const schemaPath = path.join(__dirname, '..', 'db', 'schema-oracle.sql');
  const content = fs.readFileSync(schemaPath, 'utf8');
  const lines = content.split('\n');
  const stripped = lines
    .filter((line) => !/^\s*--/.test(line))
    .join('\n');
  const parts = stripped
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const conn = await pool.getConnection();
  try {
    for (const stmt of parts) {
      try {
        await conn.execute(stmt, [], { autoCommit: true });
      } catch (e) {
        const n = e.errorNum || e.code;
        if (n === 955 || n === 2260 || n === 2261 || n === 2262) continue;
        if (n === 2275 || n === 2276) continue;
        // ORA-01430: column already exists (idempotent ALTER TABLE ... ADD)
        if (n === 1430) continue;
        // ORA-01408: such column list already indexed (idempotent CREATE INDEX)
        if (n === 1408) continue;
        if (String(e.message || '').includes('ORA-00955')) continue;
        if (String(e.message || '').includes('ORA-01430')) continue;
        if (String(e.message || '').includes('ORA-01408')) continue;
        throw e;
      }
    }
    await conn.commit();
  } finally {
    await conn.close();
  }
}

async function shutdown() {
  if (poolCreationPromise) {
    try {
      await poolCreationPromise;
    } catch (_) {}
  }
  if (pool) {
    try {
      await pool.close(10);
    } catch (_) {}
    pool = null;
  }
  poolCreationPromise = null;
}

module.exports = {
  createPoolAsync,
  getPool,
  isOracle: () => true,
  applySchema,
  shutdown
};
