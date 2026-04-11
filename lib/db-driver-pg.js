'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

let pool;

function getRawPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 12,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000
    });
  }
  return pool;
}

function getPool() {
  return getRawPool();
}

function isOracle() {
  return false;
}

async function applySchema() {
  const p = getRawPool();
  if (!p) return;
  const schemaPath = path.join(__dirname, '..', 'db', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await p.query(sql);
}

function shutdown() {
  if (pool) {
    pool.end();
    pool = null;
  }
}

module.exports = { getPool, getRawPool, isOracle, applySchema, shutdown };
