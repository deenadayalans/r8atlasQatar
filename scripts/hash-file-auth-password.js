#!/usr/bin/env node
/**
 * Print an argon2id hash for use in assets/common/_users.json (passwordHash field).
 * Usage: node scripts/hash-file-auth-password.js "your-secret-password"
 */
'use strict';

const argon2 = require('argon2');

const pw = process.argv[2];
if (!pw || String(pw).trim() === '') {
  console.error('Usage: node scripts/hash-file-auth-password.js <password>');
  process.exit(1);
}

argon2
  .hash(String(pw), { type: argon2.argon2id })
  .then((h) => {
    console.log(h);
  })
  .catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
