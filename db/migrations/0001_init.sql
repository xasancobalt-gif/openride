-- OpenRide :: 0001 — core schema
-- Target: SQLite 3.35+ (bundled). A PostgreSQL translation lives in db/schema.postgres.sql.
-- Timestamps are ISO-8601 UTC strings (TEXT) for portability.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Users (shared identity table; `role` drives RBAC)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                TEXT PRIMARY KEY,
  role              TEXT NOT NULL CHECK (role IN ('rider','customer','admin')),
  full_name         TEXT NOT NULL,
  email             TEXT UNIQUE,
  phone             TEXT UNIQUE,
  password_hash     TEXT NOT NULL,
  avatar_url        TEXT,
  city              TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  suspended_reason  TEXT,
  suspended_until   TEXT,
  last_seen_at      TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);

-- ---------------------------------------------------------------------------
-- Rider vehicle profile (1:1 rider)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_profiles (
  user_id           TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bike_make         TEXT NOT NULL,
  bike_model        TEXT NOT NULL,
  vehicle_category  TEXT NOT NULL CHECK (vehicle_category IN
                      ('motorcycle','scooter','moped','electric_scooter','electric_motorcycle')),
  reg_last4         TEXT,               -- only the last 4 chars are ever stored
  reg_visible       INTEGER NOT NULL DEFAULT 0,
  operating_area    TEXT,
  bio               TEXT,
  years_experience  INTEGER,
  helmet_available  INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rider_profiles_cat ON rider_profiles(vehicle_category);

-- ---------------------------------------------------------------------------
-- Customer profile (1:1 customer)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_profiles (
  user_id           TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  home_area         TEXT,
  bio               TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Per-user preferences (independent for riders and customers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS preferences (
  user_id               TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- shared
  notif_messages        INTEGER NOT NULL DEFAULT 1,
  notif_nearby          INTEGER NOT NULL DEFAULT 1,
  notif_email           INTEGER NOT NULL DEFAULT 0,
  theme                 TEXT    NOT NULL DEFAULT 'system' CHECK (theme IN ('system','light','dark')),
  -- rider-only
  who_can_contact       TEXT    NOT NULL DEFAULT 'everyone'
                        CHECK (who_can_contact IN ('everyone','nearby_only','favourites','nobody')),
  operating_radius_km   REAL    NOT NULL DEFAULT 5,
  show_profile_details  INTEGER NOT NULL DEFAULT 1,
  discoverable          INTEGER NOT NULL DEFAULT 1,
  location_visibility   TEXT    NOT NULL DEFAULT 'approximate'
                        CHECK (location_visibility IN ('precise','approximate','hidden')),
  -- customer-only
  preferred_category    TEXT    NOT NULL DEFAULT 'all'
                        CHECK (preferred_category IN ('all','motorcycle','scooter')),
  max_distance_km       REAL    NOT NULL DEFAULT 5,
  online_only           INTEGER NOT NULL DEFAULT 1,
  updated_at            TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Live presence. One row per user. Location is ephemeral and never historic:
-- it is cleared the moment a rider pauses or goes offline.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS presence (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('online','paused','offline')),
  lat         REAL,
  lng         REAL,
  accuracy_m  REAL,
  source      TEXT NOT NULL DEFAULT 'gps' CHECK (source IN ('gps','demo')),
  updated_at  TEXT NOT NULL,
  expires_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_presence_status ON presence(status, expires_at);

-- ---------------------------------------------------------------------------
-- Blocking / reporting / favourites
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);

CREATE TABLE IF NOT EXISTS reports (
  id             TEXT PRIMARY KEY,
  reporter_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason         TEXT NOT NULL CHECK (reason IN
                   ('harassment','spam','fake_profile','safety','inappropriate','other')),
  details        TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  created_at     TEXT NOT NULL,
  reviewed_by    TEXT REFERENCES users(id),
  reviewed_at    TEXT,
  resolution     TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);

CREATE TABLE IF NOT EXISTS favourites (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rider_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, rider_id)
);

-- ---------------------------------------------------------------------------
-- Messaging. A conversation is an unordered pair of user ids.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id              TEXT PRIMARY KEY,
  user_a          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,
  last_message_at TEXT,
  UNIQUE (user_a, user_b)
);
CREATE INDEX IF NOT EXISTS idx_conversations_b ON conversations(user_b, last_message_at);

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  read_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  data       TEXT,                -- JSON blob
  read_at    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

-- ---------------------------------------------------------------------------
-- Sessions & moderation audit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,          -- sha256 of the cookie token
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_used_at TEXT,
  ua           TEXT,
  ip_hash      TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_audit (
  id             TEXT PRIMARY KEY,
  admin_id       TEXT NOT NULL REFERENCES users(id),
  action         TEXT NOT NULL,
  target_user_id TEXT,
  note           TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit(created_at);
