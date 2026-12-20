-- v5.1 «أسئلة الحفل»: the hosts' questions, the voices, one answer sheet per member, own-voice recordings.
-- (VOICE_CONTRACT.md. Nothing about existing rows changes, except that every read token made before this
--  migration gets the scope 'avatars' — exactly what it could do until now.)

-- The questions the hosts write. `position` is the hosts' order inside a kind; an id is never re-used.
CREATE TABLE questions (
  id              TEXT PRIMARY KEY,                 -- 'q_' + random
  show_id         TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('interview','winner')),
  stage           INTEGER NOT NULL DEFAULT 0,       -- winner only: 1 = the acceptance word played on stage (at most one)
  text_ar         TEXT NOT NULL,
  hint_ar         TEXT,
  max_chars       INTEGER NOT NULL DEFAULT 220,
  allow_recording INTEGER NOT NULL DEFAULT 1,
  position        INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','closed','archived')),
  rev             INTEGER NOT NULL DEFAULT 1,       -- +1 when text_ar changes
  created_ms      INTEGER NOT NULL,
  updated_ms      INTEGER NOT NULL,
  updated_by      TEXT
);
CREATE INDEX questions_order ON questions(show_id, kind, position);

-- The voices a member may pick. Starts empty: the show application publishes them (or an organiser adds one by hand).
CREATE TABLE voices (
  show_id       TEXT NOT NULL,
  voice_id      TEXT NOT NULL,                      -- the ElevenLabs voice id (not a secret)
  name_ar       TEXT NOT NULL,
  gender        TEXT CHECK (gender IN ('m','f','n')),
  note_ar       TEXT,
  position      INTEGER NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  sample_key    TEXT,                               -- Workers KV key of the sample audio (binding MEDIA)
  sample_sha256 TEXT,
  sample_bytes  INTEGER,
  sample_mime   TEXT,
  updated_ms    INTEGER NOT NULL,
  updated_by    TEXT,
  PRIMARY KEY (show_id, voice_id)
);

-- One sheet per (show, member), same shape as `profiles`. A withdrawn sheet keeps its row as a tombstone (numeric
-- id and revision, no login, no content) so the removal reaches the show application.
CREATE TABLE answer_sheets (
  show_id        TEXT NOT NULL,
  twitch_user_id TEXT NOT NULL,
  twitch_login   TEXT NOT NULL DEFAULT '',
  revision       INTEGER NOT NULL,
  updated_ms     INTEGER NOT NULL,
  state          TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','withdrawn')),
  consent_ms     INTEGER,                           -- when the member ticked the one-time consent
  voice_id       TEXT,
  answers_json   TEXT,                              -- every answer of the member, hidden ones included
  hidden_json    TEXT,                              -- question ids an organiser hid
  record_json    TEXT NOT NULL,                     -- the sheet as served (without hidden answers), final JSON text
  etag           TEXT NOT NULL,
  up_day         TEXT,                              -- UTC day of the last recording upload …
  up_count       INTEGER NOT NULL DEFAULT 0,        -- … and how many uploads that day (daily cap per member)
  PRIMARY KEY (show_id, twitch_user_id)
);
CREATE INDEX answer_sheets_feed ON answer_sheets(show_id, updated_ms, twitch_user_id);

-- Own-voice recordings: the reference here, the bytes in Workers KV.
CREATE TABLE recordings (
  show_id        TEXT NOT NULL,
  twitch_user_id TEXT NOT NULL,
  question_id    TEXT NOT NULL,
  sha256         TEXT NOT NULL,
  bytes          INTEGER NOT NULL,
  mime           TEXT NOT NULL,
  duration_ms    INTEGER,
  kv_key         TEXT NOT NULL,
  created_ms     INTEGER NOT NULL,
  PRIMARY KEY (show_id, twitch_user_id, question_id)
);

-- Small per-show values: locked, deadline, recordings on/off, the catalog's change mark, the daily upload counter,
-- media keys whose deletion has to be tried again.
CREATE TABLE settings (
  show_id    TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT,
  updated_ms INTEGER NOT NULL,
  PRIMARY KEY (show_id, key)
);

-- Token scopes: a space-separated list of 'avatars', 'answers', 'voices:write'.
ALTER TABLE read_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'avatars';
