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
  s = s.replace(/::jsonb/gi, '');
  s = s.replace(/::uuid/gi, '');
  s = s.replace(/::text/gi, '');
  s = s.replace(/::int/gi, '');
  s = s.replace(/'\\{\\}'::jsonb/gi, 'JSON_OBJECT()');
  s = s.replace(/'\\[\\]'::jsonb/gi, 'JSON_ARRAY()');
  s = s.replace(/\bis_shared\s*=\s*true\b/gi, 'is_shared = 1');
  s = s.replace(/\bis_shared\s*=\s*false\b/gi, 'is_shared = 0');
  s = s.replace(/COALESCE\(u\.totp_enabled,\s*false\)/gi, 'COALESCE(u.totp_enabled, 0)');
  s = s.replace(/COALESCE\(u\.totp_setup_done,\s*false\)/gi, 'COALESCE(u.totp_setup_done, 0)');
  s = s.replace(/\bLIMIT\s+(\d+)\s*$/gim, 'FETCH FIRST $1 ROWS ONLY');
  s = s.replace(/\bfalse\s+AS\s+is_home\b/gi, '0 AS is_home');
  const maxP = maxDollarParam(s);
  s = dollarToColon(s, maxP);
  return s;
}

module.exports = {
  translatePgSqlToOracle,
  maxDollarParam
};
