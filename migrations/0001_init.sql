-- The Awards II avatar website: initial schema
CREATE TABLE users (
  twitch_user_id TEXT PRIMARY KEY,
  twitch_login   TEXT NOT NULL,
  created_ms     INTEGER NOT NULL,
  last_login_ms  INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash        TEXT PRIMARY KEY,          -- sha-256 of the cookie value; the cookie itself is never stored
  twitch_user_id TEXT NOT NULL,
  twitch_login   TEXT NOT NULL,
  display_name   TEXT,
  image_url      TEXT,
  created_ms     INTEGER NOT NULL,
  expires_ms     INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(twitch_user_id);

-- work in progress, never served by the read API
CREATE TABLE drafts (
  show_id         TEXT NOT NULL,
  twitch_user_id  TEXT NOT NULL,
  appearance_json TEXT NOT NULL,
  updated_ms      INTEGER NOT NULL,
  PRIMARY KEY (show_id, twitch_user_id)
);

-- one published record per (show, viewer). A deleted profile keeps its row (published = 0, no record) so that the
-- revision never goes down or gets re-used (contract section 6).
CREATE TABLE profiles (
  show_id         TEXT NOT NULL,
  twitch_user_id  TEXT NOT NULL,
  twitch_login    TEXT NOT NULL DEFAULT '',
  revision        INTEGER NOT NULL,
  updated_ms      INTEGER NOT NULL,
  published       INTEGER NOT NULL DEFAULT 1,
  appearance_key  TEXT,
  record_json     TEXT,
  etag            TEXT,
  PRIMARY KEY (show_id, twitch_user_id)
);
CREATE INDEX profiles_feed ON profiles(show_id, published, updated_ms, twitch_user_id);

CREATE TABLE read_tokens (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  show_id      TEXT NOT NULL,
  label        TEXT NOT NULL,
  created_ms   INTEGER NOT NULL,
  created_by   TEXT,
  last_used_ms INTEGER,
  revoked_ms   INTEGER
);
