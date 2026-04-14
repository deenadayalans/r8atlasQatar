-- TOUCH: users, sessions, broadcasts (shows) + scenes + quick slots (PostgreSQL mode).
-- Applied on server startup when DATABASE_URL is set (idempotent).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Drop legacy flat-preset / bundle tables if upgrading an older database (no production data assumed).
DROP TABLE IF EXISTS story_bundles CASCADE;
DROP TABLE IF EXISTS user_slots CASCADE;
DROP TABLE IF EXISTS user_home CASCADE;
DROP TABLE IF EXISTS broadcast_quick_slots CASCADE;
DROP TABLE IF EXISTS user_active_broadcast CASCADE;
DROP TABLE IF EXISTS broadcast_scenes CASCADE;
DROP TABLE IF EXISTS broadcast_stories CASCADE;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  totp_enabled BOOLEAN NOT NULL DEFAULT false,
  totp_setup_done BOOLEAN NOT NULL DEFAULT false,
  totp_secret_enc TEXT,
  totp_required_for_login BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_setup_done BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_required_for_login BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS home_basemap_selected_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- ── Stories + scenes model (PostgreSQL): one story row + many scene rows.

CREATE TABLE IF NOT EXISTS stories (
  id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  scene_ids JSONB NOT NULL DEFAULT '[]',
  home_scene_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}';
ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS scene_ids JSONB NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_stories_user_updated ON stories(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS scenes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  story_id TEXT NOT NULL,
  name TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, story_id) REFERENCES stories(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scenes_story ON scenes(user_id, story_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stories_home_scene_fk'
  ) THEN
    ALTER TABLE stories
      ADD CONSTRAINT stories_home_scene_fk
      FOREIGN KEY (home_scene_id) REFERENCES scenes(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS story_quick_slots (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  story_id TEXT NOT NULL,
  slot_index INT NOT NULL CHECK (slot_index >= 1 AND slot_index <= 12),
  scene_id UUID NOT NULL,
  PRIMARY KEY (user_id, story_id, slot_index),
  FOREIGN KEY (user_id, story_id) REFERENCES stories(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_story_quick_slots_scene ON story_quick_slots(scene_id);

-- Last active story per user (POST /api/broadcasts/active). Survives refresh, new tabs, and re-login; cleared when the story is deleted.
CREATE TABLE IF NOT EXISTS user_active_story (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  story_id TEXT
);

CREATE TABLE IF NOT EXISTS user_totp_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_totp_recovery_codes_user ON user_totp_recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_admin ON admin_audit_log(admin_user_id, created_at DESC);

-- Per-user cap for scenes per story + toolbar quick slots (2–12). BASEMAP slider syncs here in Postgres mode.
ALTER TABLE users ADD COLUMN IF NOT EXISTS max_scenes_per_story INT NOT NULL DEFAULT 12
  CHECK (max_scenes_per_story >= 2 AND max_scenes_per_story <= 12);

-- Per-user basemap layout templates (BASEMAP tab): name + include flags + full payload JSON.
CREATE TABLE IF NOT EXISTS user_basemap_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  schema_version INT NOT NULL DEFAULT 1 CHECK (schema_version >= 1 AND schema_version <= 10),
  include JSONB NOT NULL DEFAULT '{}'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_shared BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_basemap_templates_user_updated ON user_basemap_templates(user_id, updated_at DESC);

-- Existing deployments: add visibility column (default true keeps prior “everyone sees all” behavior until users turn sharing off).
ALTER TABLE user_basemap_templates ADD COLUMN IF NOT EXISTS is_shared BOOLEAN NOT NULL DEFAULT true;

-- Home → Basemap named styles (one row per style; account-scoped). Legacy JSON on users.home_basemap_styles is migrated on first GET.
CREATE TABLE IF NOT EXISTS user_home_basemap_styles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_user_home_basemap_styles_user_updated ON user_home_basemap_styles(user_id, updated_at DESC);

-- Legacy blob (optional); new installs omit — migration reads then rows take over.
ALTER TABLE users ADD COLUMN IF NOT EXISTS home_basemap_styles JSONB;

-- Microsoft Entra ID (SSO): password users keep auth_provider = 'password'; SSO users use 'entra' + entra_oid.
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'password';
ALTER TABLE users ADD COLUMN IF NOT EXISTS entra_oid TEXT UNIQUE;

-- Project-wide basemap catalog (same role as assets/basemap-styles/ when using file mode).
CREATE TABLE IF NOT EXISTS project_basemap_catalog (
  id INT PRIMARY KEY CHECK (id = 1),
  version INT NOT NULL DEFAULT 1,
  selected_id TEXT,
  order_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_basemap_style (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  basemap_provider TEXT,
  hidden BOOLEAN NOT NULL DEFAULT false,
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_basemap_style_order ON project_basemap_style (sort_order, id);
