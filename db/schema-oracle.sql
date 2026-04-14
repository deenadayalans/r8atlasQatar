-- TOUCH: Oracle 23ai schema (users, sessions, stories, scenes, slots, TOTP, audit, basemap templates).
-- Applied on startup when ORACLE_* env is set (idempotent: ignores ORA-00955 / ORA-01430).

-- UUIDs stored as VARCHAR2(36). JSON columns use native JSON (23ai). Booleans as NUMBER(1) 0/1.

CREATE TABLE users (
  id VARCHAR2(36) NOT NULL,
  email VARCHAR2(4000) NOT NULL,
  password_hash VARCHAR2(4000) NOT NULL,
  display_name VARCHAR2(4000),
  auth_provider VARCHAR2(16) DEFAULT 'password' NOT NULL,
  entra_oid VARCHAR2(128),
  role VARCHAR2(32) DEFAULT 'user' NOT NULL,
  totp_enabled NUMBER(1) DEFAULT 0 NOT NULL,
  totp_setup_done NUMBER(1) DEFAULT 0 NOT NULL,
  totp_secret_enc CLOB,
  totp_required_for_login NUMBER(1) DEFAULT 0 NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  max_scenes_per_story NUMBER(10) DEFAULT 12 NOT NULL,
  CONSTRAINT users_pk PRIMARY KEY (id),
  CONSTRAINT users_role_ck CHECK (role IN ('admin', 'user')),
  CONSTRAINT users_max_scenes_ck CHECK (max_scenes_per_story >= 2 AND max_scenes_per_story <= 12),
  CONSTRAINT users_totp_en_ck CHECK (totp_enabled IN (0, 1)),
  CONSTRAINT users_totp_sd_ck CHECK (totp_setup_done IN (0, 1)),
  CONSTRAINT users_totp_req_ck CHECK (totp_required_for_login IN (0, 1))
);

CREATE UNIQUE INDEX users_email_lower ON users (LOWER(email));

ALTER TABLE users ADD (auth_provider VARCHAR2(16) DEFAULT 'password' NOT NULL);
ALTER TABLE users ADD (entra_oid VARCHAR2(128));
CREATE UNIQUE INDEX users_entra_oid_uk ON users (entra_oid);

CREATE TABLE sessions (
  id VARCHAR2(36) NOT NULL,
  token VARCHAR2(4000) NOT NULL,
  user_id VARCHAR2(36) NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT sessions_pk PRIMARY KEY (id),
  CONSTRAINT sessions_token_uk UNIQUE (token),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX idx_sessions_token ON sessions (token);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);

CREATE TABLE stories (
  id VARCHAR2(64) NOT NULL,
  user_id VARCHAR2(36) NOT NULL,
  name VARCHAR2(4000) NOT NULL,
  payload JSON NOT NULL,
  scene_ids JSON NOT NULL,
  home_scene_id VARCHAR2(36),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT stories_pk PRIMARY KEY (user_id, id),
  CONSTRAINT stories_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX idx_stories_user_updated ON stories (user_id, updated_at DESC);

CREATE TABLE scenes (
  id VARCHAR2(36) NOT NULL,
  user_id VARCHAR2(36) NOT NULL,
  story_id VARCHAR2(64) NOT NULL,
  name VARCHAR2(4000) NOT NULL,
  payload JSON NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT scenes_pk PRIMARY KEY (id),
  CONSTRAINT scenes_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT scenes_story_fk FOREIGN KEY (user_id, story_id) REFERENCES stories (user_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_scenes_story ON scenes (user_id, story_id);

ALTER TABLE stories ADD CONSTRAINT stories_home_scene_fk
  FOREIGN KEY (home_scene_id) REFERENCES scenes (id) ON DELETE SET NULL;

CREATE TABLE story_quick_slots (
  user_id VARCHAR2(36) NOT NULL,
  story_id VARCHAR2(64) NOT NULL,
  slot_index NUMBER(10) NOT NULL,
  scene_id VARCHAR2(36) NOT NULL,
  CONSTRAINT story_quick_slots_pk PRIMARY KEY (user_id, story_id, slot_index),
  CONSTRAINT sqs_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT sqs_story_fk FOREIGN KEY (user_id, story_id) REFERENCES stories (user_id, id) ON DELETE CASCADE,
  CONSTRAINT sqs_scene_fk FOREIGN KEY (scene_id) REFERENCES scenes (id) ON DELETE CASCADE,
  CONSTRAINT sqs_slot_ck CHECK (slot_index >= 1 AND slot_index <= 12)
);

CREATE INDEX idx_story_quick_slots_scene ON story_quick_slots (scene_id);

CREATE TABLE user_active_story (
  user_id VARCHAR2(36) NOT NULL,
  story_id VARCHAR2(64),
  CONSTRAINT user_active_story_pk PRIMARY KEY (user_id),
  CONSTRAINT uas_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_totp_recovery_codes (
  id VARCHAR2(36) NOT NULL,
  user_id VARCHAR2(36) NOT NULL,
  code_hash VARCHAR2(4000) NOT NULL,
  used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT utrc_pk PRIMARY KEY (id),
  CONSTRAINT utrc_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX idx_user_totp_recovery_codes_user ON user_totp_recovery_codes (user_id);

CREATE TABLE admin_audit_log (
  id VARCHAR2(36) NOT NULL,
  admin_user_id VARCHAR2(36) NOT NULL,
  action VARCHAR2(4000) NOT NULL,
  target_user_id VARCHAR2(36),
  metadata JSON NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT aal_pk PRIMARY KEY (id),
  CONSTRAINT aal_admin_fk FOREIGN KEY (admin_user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT aal_target_fk FOREIGN KEY (target_user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX idx_admin_audit_log_admin ON admin_audit_log (admin_user_id, created_at DESC);

CREATE TABLE user_basemap_templates (
  id VARCHAR2(36) NOT NULL,
  user_id VARCHAR2(36) NOT NULL,
  name VARCHAR2(4000) NOT NULL,
  schema_version NUMBER(10) DEFAULT 1 NOT NULL,
  include JSON NOT NULL,
  data JSON NOT NULL,
  is_shared NUMBER(1) DEFAULT 1 NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT ubt_pk PRIMARY KEY (id),
  CONSTRAINT ubt_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT ubt_sv_ck CHECK (schema_version >= 1 AND schema_version <= 10),
  CONSTRAINT ubt_shared_ck CHECK (is_shared IN (0, 1))
);

CREATE INDEX idx_user_basemap_templates_user_updated ON user_basemap_templates (user_id, updated_at DESC);

CREATE TABLE user_home_basemap_styles (
  user_id VARCHAR2(36) NOT NULL,
  id VARCHAR2(128) NOT NULL,
  name VARCHAR2(400) NOT NULL,
  url VARCHAR2(4000) NOT NULL,
  hidden NUMBER(1) DEFAULT 0 NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT uhbms_pk PRIMARY KEY (user_id, id),
  CONSTRAINT uhbms_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT uhbms_hidden_ck CHECK (hidden IN (0, 1))
);

CREATE INDEX idx_user_home_basemap_styles_user_updated ON user_home_basemap_styles (user_id, updated_at DESC);

ALTER TABLE users ADD (home_basemap_selected_id VARCHAR2(128));
ALTER TABLE users ADD (home_basemap_styles JSON);

-- Project-wide basemap catalog (parity with assets/basemap-styles/ file mode).
CREATE TABLE project_basemap_catalog (
  id NUMBER DEFAULT 1 NOT NULL,
  version NUMBER(10) DEFAULT 1 NOT NULL,
  selected_id VARCHAR2(128),
  order_json VARCHAR2(4000) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT pbc_pk PRIMARY KEY (id),
  CONSTRAINT pbc_singleton_ck CHECK (id = 1)
);

CREATE TABLE project_basemap_style (
  id VARCHAR2(128) NOT NULL,
  name VARCHAR2(400) NOT NULL,
  url VARCHAR2(4000) NOT NULL,
  basemap_provider VARCHAR2(32),
  hidden NUMBER(1) DEFAULT 0 NOT NULL,
  sort_order NUMBER(10) DEFAULT 0 NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT pbs_pk PRIMARY KEY (id),
  CONSTRAINT pbs_hidden_ck CHECK (hidden IN (0, 1))
);

CREATE INDEX idx_project_basemap_style_order ON project_basemap_style (sort_order, id);
