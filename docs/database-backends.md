# Database backends (stories, auth, sessions)

## Current behavior

| Mode | Detection | Stories / scenes | Login / TOTP |
|------|-----------|------------------|--------------|
| **File** | No `DATABASE_URL` | JSON under `assets/stories/` and `assets/scenes/`; APIs under `/api/story-bundles/...` | **None** — `/api/auth/me` returns `storiesUseDatabase: false`, `authAvailable: false`. UI hides sign-in on Home and redirects `/pages/login.html` / `/pages/settings.html` to Home. |
| **PostgreSQL** | `DATABASE_URL` set | Rows in Postgres; APIs under `/api/broadcasts/...` | **Yes** — `lib/touch-db.js` (`pg` + `db/schema.sql`), sessions, TOTP, registration rules from `src/js/config.js`. |
| **Oracle 23ai** | `ORACLE_USER`, `ORACLE_PASSWORD`, `ORACLE_CONNECT_STRING` (and **no** reliance on `DATABASE_URL` for PG) | Same logical data as Postgres; `lib/touch-db.js` + `lib/db-driver-oracle.js` + `db/schema-oracle.sql` | **Yes** — same auth/story APIs as Postgres. |

The Node server enables the DB module when `DATABASE_URL` **or** Oracle env vars are set (`hasRelationalDbEnv()` in `server.js`). `touchDb.isEnabled()` is true in either case. If **all** of `ORACLE_USER`, `ORACLE_PASSWORD`, and `ORACLE_CONNECT_STRING` are set, **`lib/db-driver.js` uses Oracle first**, even when `DATABASE_URL` is also set (unset `DATABASE_URL` to avoid confusion).

### Oracle 23ai

- **Schema**: `db/schema-oracle.sql` (JSON columns, UUIDs as `VARCHAR2(36)`, booleans as `NUMBER(1)`).
- **Driver**: [node-oracledb](https://oracle.github.io/node-oracledb/) via `lib/db-driver-oracle.js`; PostgreSQL-style `$1` placeholders are translated for Oracle.
- **Local container**: `docker-compose.oracle.yml` (e.g. `gvenzl/oracle-free:23-slim` with `APP_USER` / `APP_USER_PASSWORD`). Connect string example: `localhost:1521/FREEPDB1`.
- **Upsert** for `user_active_story` uses PostgreSQL `ON CONFLICT` on Postgres and `MERGE` on Oracle (`lib/touch-db.js`).
- **Instant Client**: optional with node-oracledb 6 **thin** mode for many deployments; use thick mode if your environment requires it ([installation](https://node-oracledb.readthedocs.io/en/latest/user_guide/installation.html)).

## File-mode JSON users (no PostgreSQL)

When `DATABASE_URL` is unset, you can still require sign-in for Story Manager APIs by adding **`assets/common/_users.json`** (copy from **`assets/common/_users.sample.json`**).

| Field | Meaning |
|-------|---------|
| `id` | Stable user id (string). |
| `email` | Login email. |
| `passwordHash` | Argon2id hash — run `npm run hash-file-auth-password -- "secret"` and paste the line. |
| `displayName` | Optional. |
| `storyIds` | Omit or `null` → user may access **all** stories. Array of story bundle ids → **only** those stories (duplicate / delete-all blocked when restricted). |

Sessions use the same `touch_sid` cookie as PostgreSQL mode (only one backend runs at a time).

- **`TOUCH_FILE_USERS_PATH`**: absolute path to an alternate JSON file.
- **`TOUCH_FILE_AUTH_OPTIONAL=1`**: do not require login for APIs; anonymous clients see all stories; signed-in users still get `storyIds` filtering.

Self-service registration and TOTP are **not** implemented for this path; manage users by editing JSON.

**Spreadsheets:** maintain users in Excel/LibreOffice, export **CSV**, convert to JSON (or paste rows into `_users.json`). Native `.xls` is not read by the server.

## Config reference

- **Postgres**: `DATABASE_URL`, optional `TOUCH_DISABLE_SIGNUP`, TOTP env vars in `lib/touch-db.js` / `.env.example`.
- **File auth**: `assets/common/_users.json`, optional `TOUCH_FILE_USERS_PATH`, `TOUCH_FILE_AUTH_OPTIONAL`.
- **Oracle**: `ORACLE_USER`, `ORACLE_PASSWORD`, `ORACLE_CONNECT_STRING` (see `.env.example`).
