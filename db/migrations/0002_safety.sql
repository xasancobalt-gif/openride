-- OpenRide :: 0002 — safety ecosystem
-- Verification levels, WomenConnect eligibility, trusted contacts, SOS,
-- safety check-ins, case management with appeals, sanctions, delivery outbox
-- and message-request approval.
--
-- Design rules encoded here:
--   * No identity documents are stored — only an opaque provider reference and a
--     masked suffix. Raw documents never enter this database.
--   * Location inside an SOS event is the *latest* position only (no trail), and
--     it is wiped when the event is resolved.
--   * Every moderation decision is append-only and attributable.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Preferences added by the safety features
-- ---------------------------------------------------------------------------
ALTER TABLE preferences ADD COLUMN women_connect_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preferences ADD COLUMN women_connect_visible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preferences ADD COLUMN message_requests      INTEGER NOT NULL DEFAULT 1;
ALTER TABLE preferences ADD COLUMN sos_share_location    INTEGER NOT NULL DEFAULT 1;
ALTER TABLE preferences ADD COLUMN sos_share_minutes     INTEGER NOT NULL DEFAULT 60;
ALTER TABLE preferences ADD COLUMN notif_safety          INTEGER NOT NULL DEFAULT 1;
ALTER TABLE preferences ADD COLUMN location_precision_km REAL    NOT NULL DEFAULT 0.4;

UPDATE preferences SET women_connect_visible = 0 WHERE women_connect_visible <> 0;

-- ---------------------------------------------------------------------------
-- Message requests: a conversation may start in a pending state.
--   active   — both sides may message freely
--   pending  — first contact must be accepted by the recipient
--   declined — recipient refused; the sender cannot reopen for 30 days
-- ---------------------------------------------------------------------------
ALTER TABLE conversations ADD COLUMN status       TEXT NOT NULL DEFAULT 'active';
ALTER TABLE conversations ADD COLUMN requested_by TEXT;
ALTER TABLE conversations ADD COLUMN declined_at  TEXT;
CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status, created_at);

-- ---------------------------------------------------------------------------
-- Verification (Level 1 email/phone, Level 2 identity, Level 3 eligibility)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS verifications (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,   -- email | phone | identity | womenconnect
  status        TEXT NOT NULL,   -- unverified | pending | verified | rejected | expired | revoked
  method        TEXT,            -- email_code | sms_code | manual_review | provider
  provider      TEXT,            -- manual | webhook | <provider name>
  provider_ref  TEXT,            -- opaque external reference; never a document
  masked_ref    TEXT,            -- e.g. "Aadhaar ...1234" — last 4 characters max
  submitted_at  TEXT,
  verified_at   TEXT,
  expires_at    TEXT,
  reviewer_id   TEXT REFERENCES users(id),
  review_note   TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (user_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_verifications_status ON verifications(kind, status);

CREATE TABLE IF NOT EXISTS verification_events (
  id               TEXT PRIMARY KEY,
  verification_id  TEXT NOT NULL REFERENCES verifications(id) ON DELETE CASCADE,
  status           TEXT NOT NULL,
  actor_id         TEXT,
  actor_role       TEXT,
  note             TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_verification_events ON verification_events(verification_id, created_at);

CREATE TABLE IF NOT EXISTS verification_codes (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,            -- email | phone
  channel        TEXT NOT NULL,            -- email | sms
  destination    TEXT NOT NULL,            -- masked destination for display
  code_hash      TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     TEXT NOT NULL,
  consumed_at    TEXT,
  created_at     TEXT NOT NULL,
  delivery_id    TEXT
);
CREATE INDEX IF NOT EXISTS idx_verification_codes_user ON verification_codes(user_id, kind);

-- ---------------------------------------------------------------------------
-- Delivery outbox. Every outbound SMS/email/contact notification is recorded with
-- an honest status. If no channel is configured the row says `not_configured`
-- instead of pretending the message was sent.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deliveries (
  id           TEXT PRIMARY KEY,
  user_id      TEXT,
  contact_id   TEXT,
  channel      TEXT NOT NULL,              -- sms | email | webhook | inapp
  template     TEXT NOT NULL,              -- sos | checkin | contact_verification | verification_code | case_update
  subject      TEXT,
  body         TEXT NOT NULL,
  destination  TEXT,                       -- masked
  status       TEXT NOT NULL,              -- queued | sent | failed | not_configured | skipped
  error        TEXT,
  provider     TEXT,
  sos_event_id TEXT,
  checkin_id   TEXT,
  report_id    TEXT,
  created_at   TEXT NOT NULL,
  sent_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_sos ON deliveries(sos_event_id);

-- ---------------------------------------------------------------------------
-- Trusted contacts (private: never exposed to anyone but the owner and,
-- during an emergency, the delivery system)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trusted_contacts (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  relationship         TEXT,
  phone                TEXT,
  email                TEXT,
  channel              TEXT NOT NULL DEFAULT 'inapp',  -- sms | email | inapp
  verified_at          TEXT,
  verification_method  TEXT,            -- code | manual
  notify_sos           INTEGER NOT NULL DEFAULT 1,
  notify_checkin       INTEGER NOT NULL DEFAULT 1,
  can_see_location     INTEGER NOT NULL DEFAULT 1,
  active               INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  revoked_at           TEXT
);
CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user ON trusted_contacts(user_id, active);

CREATE TABLE IF NOT EXISTS contact_challenges (
  id           TEXT PRIMARY KEY,
  contact_id   TEXT NOT NULL REFERENCES trusted_contacts(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  consumed_at  TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_challenges ON contact_challenges(contact_id, created_at);

-- ---------------------------------------------------------------------------
-- SOS events. Latest position only; wiped on resolve/cancel.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sos_events (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT NOT NULL,          -- active | cancelled | resolved
  triggered_at        TEXT NOT NULL,
  cancelled_at        TEXT,
  resolved_at         TEXT,
  resolved_by         TEXT,
  resolution_note     TEXT,
  share_location      INTEGER NOT NULL DEFAULT 0,
  lat                 REAL,
  lng                 REAL,
  accuracy_m          REAL,
  source              TEXT NOT NULL DEFAULT 'gps',   -- gps | demo | none
  location_updated_at TEXT,
  note                TEXT,
  panic               INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_sos_status ON sos_events(status, triggered_at);
CREATE INDEX IF NOT EXISTS idx_sos_user ON sos_events(user_id, triggered_at);

-- ---------------------------------------------------------------------------
-- Safety check-ins
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safety_checkins (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label              TEXT,
  interval_minutes   INTEGER NOT NULL,
  grace_minutes      INTEGER NOT NULL DEFAULT 10,
  share_location     INTEGER NOT NULL DEFAULT 0,
  contact_ids        TEXT,                    -- JSON array of trusted_contacts.id
  status             TEXT NOT NULL,           -- active | completed | missed | cancelled
  started_at         TEXT NOT NULL,
  due_at             TEXT NOT NULL,
  last_checkin_at    TEXT,
  missed_notified_at TEXT,
  lat                REAL,      -- latest only, wiped when the check-in ends
  lng                REAL,
  location_updated_at TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkins_due ON safety_checkins(status, due_at);

-- ---------------------------------------------------------------------------
-- Voluntary, expiring location shares with trusted contacts (not an SOS).
-- Only the latest position is held, and it is deleted the moment the share ends.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS location_shares (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_ids  TEXT NOT NULL,            -- JSON array of trusted_contacts.id
  lat          REAL,
  lng          REAL,
  accuracy_m   REAL,
  source       TEXT NOT NULL DEFAULT 'gps',
  share_until  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active',  -- active | stopped | expired
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_location_shares ON location_shares(user_id, status);

-- ---------------------------------------------------------------------------
-- Case management: extend reports without breaking the existing columns.
-- `status` keeps its legacy vocabulary; `case_status` carries the workflow.
-- ---------------------------------------------------------------------------
ALTER TABLE reports ADD COLUMN case_ref              TEXT;
ALTER TABLE reports ADD COLUMN category              TEXT;
ALTER TABLE reports ADD COLUMN incident_at           TEXT;
ALTER TABLE reports ADD COLUMN severity              TEXT NOT NULL DEFAULT 'normal';  -- normal | urgent | critical
ALTER TABLE reports ADD COLUMN case_status           TEXT NOT NULL DEFAULT 'open';    -- open|triaged|investigating|awaiting_response|resolved_actioned|resolved_dismissed|appealed|closed
ALTER TABLE reports ADD COLUMN assignee_id           TEXT;
ALTER TABLE reports ADD COLUMN priority              INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN respondent_notified_at TEXT;
ALTER TABLE reports ADD COLUMN respondent_response   TEXT;
ALTER TABLE reports ADD COLUMN respondent_responded_at TEXT;
ALTER TABLE reports ADD COLUMN slack_due_at          TEXT;
ALTER TABLE reports ADD COLUMN updated_at            TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_case_ref ON reports(case_ref);

CREATE TABLE IF NOT EXISTS report_evidence (
  id          TEXT PRIMARY KEY,
  report_id   TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,          -- text | image
  body        TEXT NOT NULL,          -- text, or a data URL (size capped by the API)
  sha256      TEXT,
  bytes       INTEGER,
  uploaded_by TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_report_evidence ON report_evidence(report_id);

CREATE TABLE IF NOT EXISTS report_events (
  id          TEXT PRIMARY KEY,
  report_id   TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  actor_id    TEXT,
  actor_role  TEXT,
  kind        TEXT NOT NULL,          -- created|triaged|assigned|note|notified_respondent|respondent_reply|resolution|appeal|appeal_decision|evidence
  body        TEXT,
  visibility  TEXT NOT NULL DEFAULT 'internal',   -- internal | reporter | respondent | all
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_report_events ON report_events(report_id, created_at);

-- ---------------------------------------------------------------------------
-- Sanctions (proportionate, time-boxed, revocable, auditable)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sanctions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id    TEXT REFERENCES reports(id),
  kind         TEXT NOT NULL,   -- warning | message_restriction | discovery_restriction | suspension | womenconnect_suspension
  reason       TEXT NOT NULL,
  issued_by    TEXT NOT NULL REFERENCES users(id),
  starts_at    TEXT NOT NULL,
  ends_at      TEXT,
  revoked_at   TEXT,
  revoked_by   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sanctions_user ON sanctions(user_id, ends_at);

-- ---------------------------------------------------------------------------
-- Appeals (sanctions, report resolutions, verification decisions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appeals (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_type  TEXT NOT NULL,   -- sanction | report | verification
  subject_id    TEXT NOT NULL,
  body          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open',   -- open | granted | denied | withdrawn
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, created_at);

-- ---------------------------------------------------------------------------
-- Risk signals: machine-generated, human-decided. Nothing here sanctions a user.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS risk_flags (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal      TEXT NOT NULL,
  score       REAL NOT NULL,
  detail      TEXT,
  status      TEXT NOT NULL DEFAULT 'open',   -- open | reviewed | dismissed
  created_at  TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  UNIQUE (user_id, signal)
);
CREATE INDEX IF NOT EXISTS idx_risk_open ON risk_flags(status, score);

-- ---------------------------------------------------------------------------
-- Extend the audit log so moderation actions are fully attributable.
-- ---------------------------------------------------------------------------
ALTER TABLE admin_audit ADD COLUMN entity    TEXT;
ALTER TABLE admin_audit ADD COLUMN entity_id TEXT;
ALTER TABLE admin_audit ADD COLUMN detail    TEXT;
