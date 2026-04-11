'use strict';

function useOracle() {
  return !!(
    process.env.ORACLE_USER &&
    process.env.ORACLE_PASSWORD &&
    process.env.ORACLE_CONNECT_STRING
  );
}

function isEnabled() {
  return !!(process.env.DATABASE_URL || useOracle());
}

function getPool() {
  if (useOracle()) return require('./db-driver-oracle').getPool();
  if (process.env.DATABASE_URL) return require('./db-driver-pg').getPool();
  return null;
}

async function applySchema() {
  if (useOracle()) return require('./db-driver-oracle').applySchema();
  if (process.env.DATABASE_URL) return require('./db-driver-pg').applySchema();
}

function isOracle() {
  return useOracle();
}

function isUniqueViolation(err) {
  if (!err) return false;
  if (err.code === '23505') return true;
  if (err.errorNum === 1) return true;
  const m = String(err.message || '');
  return m.includes('ORA-00001') || /unique constraint/i.test(m);
}

function shutdown() {
  if (useOracle()) return require('./db-driver-oracle').shutdown();
  if (process.env.DATABASE_URL) return require('./db-driver-pg').shutdown();
}

module.exports = {
  useOracle,
  isOracle,
  isEnabled,
  getPool,
  applySchema,
  isUniqueViolation,
  shutdown
};
