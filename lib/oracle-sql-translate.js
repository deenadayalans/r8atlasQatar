'use strict';

/** Max PostgreSQL-style $n placeholder we rewrite to :n (Oracle). */
function maxDollarParam(sql) {
  let m = 0;
  const re = /\$(\d+)/g;
  let x;
  while ((x = re.exec(sql)) !== null) {
    const n = parseInt(x[1], 10);
    if (n > m) m = n;
  }
  return m;
}

function dollarToColon(sql, maxP) {
  let s = sql;
  const n = maxP || maxDollarParam(sql);
  for (let i = n; i >= 1; i--) {
    s = s.replace(new RegExp('\\$' + i + '(?!\\d)', 'g'), ':' + i);
  }
  return s;
}

/**
 * Rewrite common PostgreSQL SQL in touch-db to Oracle 23ai-compatible text.
 * Params stay in array order ($1 → :1).
 */
function translatePgSqlToOracle(sql) {
  let s = sql;
  s = s.replace(/\bnow\(\)/gi, 'CURRENT_TIMESTAMP');
  // JSON literals and $n::jsonb must be rewritten before stripping ::jsonb (otherwise '{}' loses JSON).
  s = s.replace(/'\\{\\}'::jsonb/gi, 'JSON_OBJECT()');
  s = s.replace(/'\\[\\]'::jsonb/gi, 'JSON_ARRAY()');
  // Bind PostgreSQL jsonb params as Oracle JSON (JSON column vs VARCHAR2 ORA-00932).
  s = s.replace(/\$(\d+)\s*::jsonb\b/gi, (_, n) => `JSON($${n})`);
  s = s.replace(/::jsonb/gi, '');
  s = s.replace(/::uuid/gi, '');
  s = s.replace(/::text/gi, '');
  s = s.replace(/::int/gi, '');
  s = s.replace(/\bis_shared\s*=\s*true\b/gi, 'is_shared = 1');
  s = s.replace(/\bis_shared\s*=\s*false\b/gi, 'is_shared = 0');
  s = s.replace(/COALESCE\(u\.totp_enabled,\s*false\)/gi, 'COALESCE(u.totp_enabled, 0)');
  s = s.replace(/COALESCE\(u\.totp_setup_done,\s*false\)/gi, 'COALESCE(u.totp_setup_done, 0)');
  // Oracle has no LIMIT; rewrite everywhere (not only EOL — subqueries use "LIMIT 1)").
  s = s.replace(/\bLIMIT\s+(\d+)\b/gi, 'FETCH FIRST $1 ROWS ONLY');
  s = s.replace(/\bfalse\s+AS\s+is_home\b/gi, '0 AS is_home');
  s = s.replace(/\btotp_enabled\s*=\s*false\b/gi, 'totp_enabled = 0');
  s = s.replace(/\btotp_setup_done\s*=\s*false\b/gi, 'totp_setup_done = 0');
  s = s.replace(/\btotp_enabled\s*=\s*true\b/gi, 'totp_enabled = 1');
  s = s.replace(/\btotp_setup_done\s*=\s*true\b/gi, 'totp_setup_done = 1');
  const maxP = maxDollarParam(s);
  s = dollarToColon(s, maxP);
  return s;
}

module.exports = {
  translatePgSqlToOracle,
  maxDollarParam
};
