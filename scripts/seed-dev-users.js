#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Upsert dev-only users into PostgreSQL or Oracle (same pool as the app).
 * TOTP is marked complete so /api/* routes that use requireUser work without enrollment.
 *
 * Usage (from repo root, .env with DATABASE_URL or ORACLE_*):
 *   npm run seed:dev-users
 *
 * Optional:
 *   SEED_DEV_PASSWORD='YourPass' npm run seed:dev-users
 */
'use strict';

require('dotenv').config();
const crypto = require('crypto');
const argon2 = require('argon2');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const dbDriver = require(path.join(ROOT, 'lib', 'db-driver'));

const DEFAULT_USERS = [
  { email: 'testuser@gmail.com', displayName: 'Test User' },
  { email: 'test@gmail.com', displayName: 'Test' }
];

const PASSWORD = String(process.env.SEED_DEV_PASSWORD || 'Pass@123');

async function main() {
  if (!dbDriver.isEnabled()) {
    console.error('Relational DB is not configured. Set DATABASE_URL or ORACLE_USER+ORACLE_PASSWORD+ORACLE_CONNECT_STRING in .env');
    process.exit(1);
  }
  const pool = dbDriver.getPool();
  if (!pool) {
    console.error('No database pool available.');
    process.exit(1);
  }

  const hash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const isOracle = dbDriver.isOracle();

  for (const u of DEFAULT_USERS) {
    const email = String(u.email || '').trim().toLowerCase();
    if (!email) continue;
    const displayName = u.displayName != null ? String(u.displayName).trim().slice(0, 120) : null;

    const found = await pool.query('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
    const row = found.rows && found.rows[0];

    if (row && row.id) {
      if (isOracle) {
        await pool.query(
          `UPDATE users SET password_hash = $1, display_name = $2, totp_enabled = 1, totp_setup_done = 1,
             totp_secret_enc = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE lower(email) = lower($3)`,
          [hash, displayName, email]
        );
      } else {
        await pool.query(
          `UPDATE users SET password_hash = $1, display_name = $2, totp_enabled = true, totp_setup_done = true,
             totp_secret_enc = NULL, updated_at = now()
           WHERE lower(email) = lower($3)`,
          [hash, displayName, email]
        );
      }
      console.log('Updated', email, '(' + row.id + ')');
    } else {
      const id = crypto.randomUUID();
      if (isOracle) {
        await pool.query(
          `INSERT INTO users (id, email, password_hash, display_name, role, totp_enabled, totp_setup_done, auth_provider)
           VALUES ($1, $2, $3, $4, 'user', 1, 1, 'password')`,
          [id, email, hash, displayName]
        );
      } else {
        await pool.query(
          `INSERT INTO users (id, email, password_hash, display_name)
           VALUES ($1, $2, $3, $4)`,
          [id, email, hash, displayName]
        );
        await pool.query(
          'UPDATE users SET totp_enabled = true, totp_setup_done = true WHERE id = $1',
          [id]
        );
      }
      console.log('Inserted', email, '(' + id + ')');
    }
  }

  console.log('Done. Backend:', isOracle ? 'Oracle' : 'PostgreSQL');
  console.log('Password source:', process.env.SEED_DEV_PASSWORD ? 'SEED_DEV_PASSWORD' : 'default Pass@123');
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
