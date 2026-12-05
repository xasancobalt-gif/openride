-- OpenRide — PostgreSQL translation of db/migrations/0001_init.sql
--
-- The reference deployment uses SQLite so it can run with zero external services.
-- This file is the same design expressed in PostgreSQL types for operators who
-- outgrow a single node. Use it with the `pg` adapter described in
-- docs/ARCHITECTURE.md §2 (same q.get/q.all/q.run surface).
--
--   createdb openride && psql openride -f db/schema.postgres.sql

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- gen_random_uuid()

CREATE TABLE IF NOT EXISTS users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role              TEXT NOT NULL CHECK (role IN ('rider','customer','admin')),
  full_name         TEXT NOT NULL,
  email             TEXT UNIQUE,
  phone             TEXT UNIQUE,
  password_hash     TEXT NOT NULL,
  avatar_url        TEXT,
  city              TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  suspended_reason  TEXT,
  suspended_until   TIMESTAMPTZ,
  last_seen_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_contactable CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);

CREATE TABLE IF NOT EXISTS rider_profiles (
  user_id           UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bike_make         TEXT NOT NULL,
  bike_model        TEXT NOT NULL,
  vehicle_category  TEXT NOT NULL CHECK (vehicle_category IN
                      ('motorcycle','scooter','moped','electric_scooter','electric_motorcycle')),
  reg_last4         TEXT,
  reg_visible       BOOLEAN NOT NULL DEFAULT false,
  operating_area    TEXT,
  bio               TEXT,
  years_experience  INTEGER,
  helmet_available  BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rider_profiles_cat ON rider_profiles(vehicle_category);

CREATE TABLE IF NOT EXISTS customer_profiles (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  home_area  TEXT,
  bio        TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS preferences (
  user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notif_messages        BOOLEAN NOT NULL DEFAULT true,
  notif_nearby          BOOLEAN NOT NULL DEFAULT true,
  notif_email           BOOLEAN NOT NULL DEFAULT false,
  theme                 TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system','light','dark')),
  who_can_contact       TEXT NOT NULL DEFAULT 'everyone'
                        CHECK (who_can_contact IN ('everyone','nearby_only','favourites','nobody')),
  operating_radius_km   NUMERIC(5,2) NOT NULL DEFAULT 5,
  show_profile_details  BOOLEAN NOT NULL DEFAULT true,
  discoverable          BOOLEAN NOT NULL DEFAULT true,
  location_visibility   TEXT NOT NULL DEFAULT 'approximate'
                        CHECK (location_visibility IN ('precise','approximate','hidden')),
  preferred_category    TEXT NOT NULL DEFAULT 'all' CHECK (preferred_category IN ('all','motorcycle','scooter')),
  max_distance_km       NUMERIC(5,2) NOT NULL DEFAULT 5,
  online_only           BOOLEAN NOT NULL DEFAULT true,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ephemeral by design: no history table exists, coordinates are overwritten and
-- nulled out on pause/offline.
CREATE TABLE IF NOT EXISTS presence (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL CHECK (status IN ('online','paused','offline')),
  lat        DOUBLE PRECISION,
  lng        DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  source     TEXT NOT NULL DEFAULT 'gps' CHECK (source IN ('gps','demo')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_presence_status ON presence(status, expires_at);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);

CREATE TABLE IF NOT EXISTS reports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL CHECK (reason IN ('harassment','spam','fake_profile','safety','inappropriate','other')),
  details     TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  resolution  TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);

CREATE TABLE IF NOT EXISTS favourites (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rider_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, rider_id)
);

CREATE TABLE IF NOT EXISTS conversations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_at TIMESTAMPTZ,
  UNIQUE (user_a, user_b),
  CONSTRAINT conversations_ordered CHECK (user_a < user_b)
);
CREATE INDEX IF NOT EXISTS idx_conversations_b ON conversations(user_b, last_message_at);

CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  data       JSONB,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,          -- sha256(token)
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  ua           TEXT,
  ip_hash      TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_audit (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id       UUID NOT NULL REFERENCES users(id),
  action         TEXT NOT NULL,
  target_user_id UUID,
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit(created_at DESC);

-- Useful for scaled deployments: push presence changes to other app instances.
-- CREATE OR REPLACE FUNCTION notify_presence() RETURNS trigger AS $$
-- BEGIN
--   PERFORM pg_notify('presence_changed', NEW.user_id::text);
--   RETURN NEW;
-- END; $$ LANGUAGE plpgsql;
-- CREATE TRIGGER presence_changed AFTER INSERT OR UPDATE ON presence
--   FOR EACH ROW EXECUTE FUNCTION notify_presence();

-- ===========================================================================
-- 0002 — safety ecosystem (PostgreSQL translation of db/migrations/0002_safety.sql)
--
-- Conventions match the rest of this file: UUID keys, TIMESTAMPTZ, DOUBLE
-- PRECISION for REAL and BOOLEAN for flags (the SQLite reference stores 0/1
-- INTEGERs; the `pg` adapter described in docs/ARCHITECTURE.md §2 coerces them).
-- Idempotent: safe to re-run against a database that already has 0001 applied.
-- ===========================================================================

-- Preferences added by the safety features -----------------------------------
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS women_connect_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS women_connect_visible BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS message_requests      BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS sos_share_location    BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS sos_share_minutes     INTEGER NOT NULL DEFAULT 60;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS notif_safety          BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE preferences ADD COLUMN IF NOT EXISTS location_precision_km DOUBLE PRECISION NOT NULL DEFAULT 0.4;

UPDATE preferences SET women_connect_visible = false WHERE women_connect_visible IS NULL;

-- Message requests: a conversation may start in a pending state ----------------
--   active   — both sides may message freely
--   pending  — first contact must be accepted by the recipient
--   declined — recipient refused; the sender cannot reopen for 30 days
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS status       TEXT NOT NULL DEFAULT 'active';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS requested_by UUID;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS declined_at  TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status, created_at);

-- Verification (Level 1 email/phone, Level 2 identity, Level 3 eligibility) ----
CREATE TABLE IF NOT EXISTS verifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('email','phone','identity','womenconnect')),
  status        TEXT NOT NULL CHECK (status IN
                  ('unverified','pending','verified','rejected','expired','revoked')),
  method        TEXT,                 -- email_code | sms_code | manual_review | provider
  provider      TEXT,                 -- manual | webhook | <provider name>
  provider_ref  TEXT,                 -- opaque external reference; never a document
  masked_ref    TEXT,                 -- last 4 characters at most
  submitted_at  TIMESTAMPTZ,
  verified_at   TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ,
  reviewer_id   UUID REFERENCES users(id),
  review_note   TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_verifications_status ON verifications(kind, status);

CREATE TABLE IF NOT EXISTS verification_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_id  UUID NOT NULL REFERENCES verifications(id) ON DELETE CASCADE,
  status           TEXT NOT NULL,
  actor_id         UUID,
  actor_role       TEXT,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verification_events ON verification_events(verification_id, created_at);

CREATE TABLE IF NOT EXISTS verification_codes (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  channel        TEXT NOT NULL,
  destination    TEXT NOT NULL,       -- masked for display
  code_hash      TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     TIMESTAMPTZ NOT NULL,
  consumed_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivery_id    UUID
);
CREATE INDEX IF NOT EXISTS idx_verification_codes_user ON verification_codes(user_id, kind);

-- Delivery outbox: honest status for every outbound notification --------------
CREATE TABLE IF NOT EXISTS deliveries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID,
  contact_id   UUID,
  channel      TEXT NOT NULL,         -- sms | email | webhook | inapp
  template     TEXT NOT NULL,
  subject      TEXT,
  body         TEXT NOT NULL,
  destination  TEXT,                  -- masked
  status       TEXT NOT NULL CHECK (status IN ('queued','sent','failed','not_configured','skipped')),
  error        TEXT,
  provider     TEXT,
  sos_event_id UUID,
  checkin_id   UUID,
  report_id    UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_sos ON deliveries(sos_event_id);

-- Trusted contacts (private) --------------------------------------------------
CREATE TABLE IF NOT EXISTS trusted_contacts (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  relationship         TEXT,
  phone                TEXT,
  email                TEXT,
  channel              TEXT NOT NULL DEFAULT 'inapp' CHECK (channel IN ('sms','email','inapp')),
  verified_at          TIMESTAMPTZ,
  verification_method  TEXT,
  notify_sos           BOOLEAN NOT NULL DEFAULT true,
  notify_checkin       BOOLEAN NOT NULL DEFAULT true,
  can_see_location     BOOLEAN NOT NULL DEFAULT true,
  active               BOOLEAN NOT NULL DEFAULT true,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at           TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user ON trusted_contacts(user_id, active);

CREATE TABLE IF NOT EXISTS contact_challenges (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id   UUID NOT NULL REFERENCES trusted_contacts(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash    TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contact_challenges ON contact_challenges(contact_id, created_at);

-- SOS events: latest position only, wiped on resolve/cancel -------------------
CREATE TABLE IF NOT EXISTS sos_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT NOT NULL CHECK (status IN ('active','cancelled','resolved')),
  triggered_at        TIMESTAMPTZ NOT NULL,
  cancelled_at        TIMESTAMPTZ,
  resolved_at         TIMESTAMPTZ,
  resolved_by         UUID,
  resolution_note     TEXT,
  share_location      BOOLEAN NOT NULL DEFAULT false,
  lat                 DOUBLE PRECISION,
  lng                 DOUBLE PRECISION,
  accuracy_m          DOUBLE PRECISION,
  source              TEXT NOT NULL DEFAULT 'gps' CHECK (source IN ('gps','demo','none')),
  location_updated_at TIMESTAMPTZ,
  note                TEXT,
  panic               BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_sos_status ON sos_events(status, triggered_at);
CREATE INDEX IF NOT EXISTS idx_sos_user ON sos_events(user_id, triggered_at);

-- Safety check-ins ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safety_checkins (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label               TEXT,
  interval_minutes    INTEGER NOT NULL,
  grace_minutes       INTEGER NOT NULL DEFAULT 10,
  share_location      BOOLEAN NOT NULL DEFAULT false,
  contact_ids         JSONB,                       -- array of trusted_contacts.id
  status              TEXT NOT NULL CHECK (status IN ('active','completed','missed','cancelled')),
  started_at          TIMESTAMPTZ NOT NULL,
  due_at              TIMESTAMPTZ NOT NULL,
  last_checkin_at     TIMESTAMPTZ,
  missed_notified_at  TIMESTAMPTZ,
  lat                 DOUBLE PRECISION,            -- latest only
  lng                 DOUBLE PRECISION,
  location_updated_at TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_checkins_due ON safety_checkins(status, due_at);

-- Voluntary, expiring location shares with trusted contacts -------------------
CREATE TABLE IF NOT EXISTS location_shares (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_ids  JSONB NOT NULL,
  lat          DOUBLE PRECISION,
  lng          DOUBLE PRECISION,
  accuracy_m   DOUBLE PRECISION,
  source       TEXT NOT NULL DEFAULT 'gps' CHECK (source IN ('gps','demo','none')),
  share_until  TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped','expired')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_location_shares ON location_shares(user_id, status);

-- Case management: additive columns on the existing reports table -------------
ALTER TABLE reports ADD COLUMN IF NOT EXISTS case_ref               TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS category               TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS incident_at            TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS severity               TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE reports ADD COLUMN IF NOT EXISTS case_status            TEXT NOT NULL DEFAULT 'open';
ALTER TABLE reports ADD COLUMN IF NOT EXISTS assignee_id            UUID;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS priority               INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS respondent_notified_at TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS respondent_response    TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS respondent_responded_at TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS slack_due_at           TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS updated_at             TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_case_ref ON reports(case_ref);

CREATE TABLE IF NOT EXISTS report_evidence (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('text','image')),
  body        TEXT NOT NULL,          -- text, or a data URL (size capped by the API)
  sha256      TEXT,
  bytes       INTEGER,
  uploaded_by UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_report_evidence ON report_evidence(report_id);

CREATE TABLE IF NOT EXISTS report_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  actor_id    UUID,
  actor_role  TEXT,
  kind        TEXT NOT NULL,
  body        TEXT,
  visibility  TEXT NOT NULL DEFAULT 'internal'
                CHECK (visibility IN ('internal','reporter','respondent','all')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_report_events ON report_events(report_id, created_at);

-- Sanctions (proportionate, time-boxed, revocable, auditable) -----------------
CREATE TABLE IF NOT EXISTS sanctions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id    UUID REFERENCES reports(id),
  kind         TEXT NOT NULL CHECK (kind IN
                 ('warning','message_restriction','discovery_restriction','suspension','womenconnect_suspension')),
  reason       TEXT NOT NULL,
  issued_by    UUID NOT NULL REFERENCES users(id),
  starts_at    TIMESTAMPTZ NOT NULL,
  ends_at      TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sanctions_user ON sanctions(user_id, ends_at);

-- Appeals ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appeals (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_type  TEXT NOT NULL CHECK (subject_type IN ('sanction','report','verification')),
  subject_id    UUID NOT NULL,
  body          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','granted','denied','withdrawn')),
  decided_by    UUID REFERENCES users(id),
  decided_at    TIMESTAMPTZ,
  decision_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, created_at);

-- Risk signals: machine-generated, human-decided ------------------------------
CREATE TABLE IF NOT EXISTS risk_flags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal      TEXT NOT NULL,
  score       DOUBLE PRECISION NOT NULL,
  detail      TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  UNIQUE (user_id, signal)
);
CREATE INDEX IF NOT EXISTS idx_risk_open ON risk_flags(status, score);

-- Auditable moderation --------------------------------------------------------
ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS entity    TEXT;
ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS entity_id UUID;
ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS detail    TEXT;
