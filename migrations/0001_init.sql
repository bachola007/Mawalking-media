-- Mawalking Radio: initial schema (Cloudflare D1 / SQLite)

CREATE TABLE users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL UNIQUE,          -- always lowercase
  name        TEXT NOT NULL DEFAULT '',
  google_sub  TEXT UNIQUE,                   -- Google account id, when signed in with Google
  created_at  INTEGER NOT NULL,              -- unix ms
  last_login  INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,              -- SHA-256 of the cookie value; the raw token is never stored
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE email_codes (
  email       TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,             -- e.g. "email-start:ip:1.2.3.4"
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

CREATE TABLE venues (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  street         TEXT NOT NULL DEFAULT '',
  city           TEXT NOT NULL DEFAULT '',
  state          TEXT NOT NULL DEFAULT '',
  country        TEXT NOT NULL DEFAULT 'US',
  postal_code    TEXT NOT NULL DEFAULT '',
  latitude       REAL,                       -- NULL until geocoded or set by an admin
  longitude      REAL,
  phone          TEXT NOT NULL DEFAULT '',
  website        TEXT NOT NULL DEFAULT '',
  hours          TEXT NOT NULL DEFAULT '',
  music_genre    TEXT NOT NULL DEFAULT 'Rhumba',
  venue_type     TEXT NOT NULL DEFAULT '',
  amenities      TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  family_friendly INTEGER NOT NULL DEFAULT 0,
  cover_charge   TEXT NOT NULL DEFAULT '',
  weekly_events  TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  submitted_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX venues_status ON venues(status);
CREATE INDEX venues_geo ON venues(status, latitude, longitude);
CREATE INDEX venues_submitter ON venues(submitted_by, created_at);

CREATE TABLE song_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,                 -- song | artist | show
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  handled     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE push_subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint    TEXT NOT NULL UNIQUE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  actor       TEXT NOT NULL,                 -- email, or "system"
  action      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT ''
);

-- Small key/value store: push on/off, last track seen, push rotation cursor.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES ('push_enabled', '1');
