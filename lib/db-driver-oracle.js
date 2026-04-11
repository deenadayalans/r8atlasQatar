'use strict';

const fs = require('fs');
const path = require('path');
const oracledb = require('oracledb');
const { translatePgSqlToOracle } = require('./oracle-sql-translate');

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

let pool;
/** In-flight `oracledb.createPool()` — concurrent callers await the same promise (no duplicate pools). */
let poolCreationPromise;

function lowerRowKeys(row) {
  if (!row || typeof row !== 'object') return row;
  const o = {};
  for (const k of Object.keys(row)) {
    o[k.toLowerCase()] = row[k];
  }
  return o;
}

function isSelectSql(sql) {
  const t = String(sql).trim();
  return /^(SELECT|WITH)\b/i.test(t);
}

function normalizeRows(result, sql) {
  const raw = result.rows || [];
  const rows = raw.map(lowerRowKeys);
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
  const binds = params == null ? [] : params;
  const opts = Object.assign({ outFormat: oracledb.OUT_FORMAT_OBJECT }, execOpts || {});
  const result = await conn.execute(translated, binds, opts);
  return normalizeRows(result, translated);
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
        if (n === 1442) continue;
        if (String(e.message || '').includes('ORA-00955')) continue;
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
