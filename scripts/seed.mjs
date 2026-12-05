#!/usr/bin/env node
/**
 * Seed script — creates demo accounts and a believable set of nearby riders
 * around Pune. All seeded presence rows are marked `source = 'demo'` and are
 * labelled as demo data in the UI; they are never presented as real people's
 * live GPS positions.
 *
 *   npm run seed          # create if missing
 *   npm run seed -- --force   # wipe and recreate demo accounts
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const ROOT = process.env.OPENRIDE_ROOT || process.cwd();
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'openride.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// apply migrations first so `npm run seed` works on a fresh checkout
db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
for (const file of fs.readdirSync(path.join(ROOT, 'db', 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(file)) continue;
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(ROOT, 'db', 'migrations', file), 'utf8'));
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
  })();
}

const now = () => new Date().toISOString();
const future = (days) => new Date(Date.now() + days * 86400_000).toISOString();

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const FORCE = process.argv.includes('--force');
const DEMO_DOMAIN = '@openride.dev';

if (FORCE) {
  const ids = db.prepare('SELECT id FROM users WHERE email LIKE ?').all(`%${DEMO_DOMAIN}`).map((r) => r.id);
  const del = db.transaction(() => {
    for (const id of ids) db.prepare('DELETE FROM users WHERE id = ?').run(id);
  });
  del();
  console.log(`- removed ${ids.length} existing demo accounts`);
}

const existing = db.prepare('SELECT COUNT(*) AS n FROM users WHERE email LIKE ?').get(`%${DEMO_DOMAIN}`);
if (existing.n > 0) {
  console.log('Demo accounts already present. Use `npm run seed -- --force` to recreate them.');
  process.exit(0);
}

const CENTER = { lat: 18.5204, lng: 73.8567 }; // Pune, near Shaniwar Wada

/** Deterministic scatter around the city centre (metres). */
function offset(lat, lng, northM, eastM) {
  const dLat = northM / 111320;
  const dLng = eastM / (111320 * Math.cos((lat * Math.PI) / 180));
  return { lat: +(lat + dLat).toFixed(6), lng: +(lng + dLng).toFixed(6) };
}

const RIDERS = [
  { name: 'Arjun Deshmukh', email: 'rider.demo@openride.dev', city: 'Pune', make: 'Bajaj', model: 'Pulsar 150', cat: 'motorcycle', area: 'Shivajinagar', bio: 'Daily commuter between Shivajinagar and Hinjawadi. Spare helmet available.', north: 120, east: 80, status: 'online', vis: 'precise', helmet: 1, years: 6 },
  { name: 'Sneha Patil', email: 'sneha@openride.dev', city: 'Pune', make: 'Honda', model: 'Activa 6G', cat: 'scooter', area: 'Deccan', bio: 'Scooter rides around Deccan and FC Road. Usually free after 6 pm.', north: 520, east: -640, status: 'online', vis: 'approximate', helmet: 1, years: 3 },
  { name: 'Rohit Jadhav', email: 'rohit@openride.dev', city: 'Pune', make: 'Royal Enfield', model: 'Classic 350', cat: 'motorcycle', area: 'Koregaon Park', bio: 'Weekend rides and airport runs. Knows every shortcut in East Pune.', north: -1500, east: 2600, status: 'online', vis: 'precise', helmet: 0, years: 9 },
  { name: 'Aditi Rane', email: 'aditi@openride.dev', city: 'Pune', make: 'TVS', model: 'Jupiter', cat: 'scooter', area: 'Kothrud', bio: 'Kothrud to Baner. Only messages from nearby folks, please.', north: -2200, east: -4300, status: 'online', vis: 'approximate', helmet: 1, years: 2, who: 'nearby_only' },
  { name: 'Imran Shaikh', email: 'imran@openride.dev', city: 'Pune', make: 'Yamaha', model: 'FZ-S', cat: 'motorcycle', area: 'Camp', bio: 'Camp and MG Road area. Quick replies.', north: -700, east: 1400, status: 'pause', vis: 'precise', helmet: 1, years: 4 },
  { name: 'Priya Nair', email: 'priya@openride.dev', city: 'Pune', make: 'Ola', model: 'S1 Pro', cat: 'electric_scooter', area: 'Baner', bio: 'Electric scooter, short hops only.', north: 3300, east: -5200, status: 'online', vis: 'precise', helmet: 1, years: 1 },
  { name: 'Kabir Sharma', email: 'kabir@openride.dev', city: 'Pune', make: 'Hero', model: 'Splendor Plus', cat: 'motorcycle', area: 'Hadapsar', bio: 'Hadapsar and Magarpatta.', north: -4600, east: 5200, status: 'offline', vis: 'precise', helmet: 0, years: 12 },
  { name: 'Meghna Joshi', email: 'meghna@openride.dev', city: 'Pune', make: 'Suzuki', model: 'Access 125', cat: 'scooter', area: 'Aundh', bio: 'Aundh, Baner, Pashan. Prefer daytime.', north: 4200, east: -3300, status: 'online', vis: 'hidden', helmet: 1, years: 5 },
  { name: 'Vikram Pawar', email: 'vikram@openride.dev', city: 'Pune', make: 'KTM', model: 'Duke 200', cat: 'motorcycle', area: 'Swargate', bio: 'Rides around Swargate and Bibwewadi.', north: -2600, east: 900, status: 'online', vis: 'approximate', helmet: 1, years: 7, who: 'favourites' },
  { name: 'Fatima Ansari', email: 'fatima@openride.dev', city: 'Pune', make: 'Ather', model: '450X', cat: 'electric_scooter', area: 'Kalyani Nagar', bio: 'Kalyani Nagar local rides.', north: -900, east: 3500, status: 'online', vis: 'precise', helmet: 1, years: 2 },
  { name: 'Sameer Gaikwad', email: 'sameer@openride.dev', city: 'Pune', make: 'Bajaj', model: 'Chetak', cat: 'electric_scooter', area: 'Model Colony', bio: 'Model Colony and Range Hills.', north: 900, east: -1200, status: 'offline', vis: 'precise', helmet: 0, years: 3 },
];

const CUSTOMERS = [
  { name: 'Meera Kulkarni', email: 'customer.demo@openride.dev', city: 'Pune', area: 'Shivajinagar' },
  { name: 'Dhruv Mehta', email: 'dhruv@openride.dev', city: 'Pune', area: 'Koregaon Park' },
  { name: 'Ananya Rao', email: 'ananya@openride.dev', city: 'Pune', area: 'Baner' },
];

const PASSWORD = 'OpenRideDemo123';
const ADMIN_PASSWORD = 'OpenRideAdmin123';

function createUser({ role, name, email, password, city, avatarSeed, ts }) {
  const id = crypto.randomUUID();
  const hue = (avatarSeed * 47) % 360;
  const avatar =
    'data:image/svg+xml;base64,' +
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 52%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 72% 38%)"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/><text x="48" y="60" font-family="Inter,system-ui,sans-serif" font-size="38" font-weight="600" fill="white" text-anchor="middle">${name
        .split(' ')
        .map((w) => w[0])
        .join('')
        .slice(0, 2)}</text></svg>`,
    ).toString('base64');
  db.prepare(
    `INSERT INTO users (id, role, full_name, email, password_hash, avatar_url, city, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  ).run(id, role, name, email, hashPassword(password), avatar, city, ts, ts);
  db.prepare(`INSERT INTO preferences (user_id, updated_at) VALUES (?, ?)`).run(id, ts);
  db.prepare(`INSERT INTO presence (user_id, status, source, updated_at) VALUES (?, 'offline', 'demo', ?)`).run(id, ts);
  return id;
}

const ts = now();
const riderIds = {};

const seed = db.transaction(() => {
  RIDERS.forEach((r, i) => {
    const id = createUser({ role: 'rider', name: r.name, email: r.email, password: PASSWORD, city: r.city, avatarSeed: i + 1, ts });
    riderIds[r.email] = id;
    const pos = offset(CENTER.lat, CENTER.lng, r.north, r.east);
    db.prepare(
      `INSERT INTO rider_profiles (user_id, bike_make, bike_model, vehicle_category, reg_last4, reg_visible,
        operating_area, bio, years_experience, helmet_available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    ).run(id, r.make, r.model, r.cat, 'MH12', r.area, r.bio, r.years, r.helmet, ts, ts);
    db.prepare(
      `UPDATE preferences SET location_visibility = ?, who_can_contact = ?, updated_at = ? WHERE user_id = ?`,
    ).run(r.vis, r.who || 'everyone', ts, id);
    if (r.status === 'online') {
      db.prepare(
        `UPDATE presence SET status='online', lat=?, lng=?, accuracy_m=12, source='demo', updated_at=?, expires_at=? WHERE user_id=?`,
      ).run(pos.lat, pos.lng, ts, future(30), id);
    } else if (r.status === 'pause') {
      db.prepare(`UPDATE presence SET status='paused', updated_at=? WHERE user_id=?`).run(ts, id);
    }
  });

  CUSTOMERS.forEach((c, i) => {
    const id = createUser({ role: 'customer', name: c.name, email: c.email, password: PASSWORD, city: c.city, avatarSeed: 30 + i, ts });
    db.prepare(`INSERT INTO customer_profiles (user_id, home_area, bio, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
      id,
      c.area,
      'Looking for a quick two-wheeler connection nearby.',
      ts,
      ts,
    );
  });

  const adminId = createUser({ role: 'admin', name: 'OpenRide Moderation', email: 'admin@openride.dev', password: ADMIN_PASSWORD, city: 'Pune', avatarSeed: 60, ts });
  db.prepare(`INSERT INTO rider_profiles (user_id, bike_make, bike_model, vehicle_category, created_at, updated_at)
              VALUES (?, 'OpenRide', 'Staff', 'motorcycle', ?, ?)`).run(adminId, ts, ts);

  // A sample conversation + favourites so the inbox is not empty on first run.
  const customerId = db.prepare('SELECT id FROM users WHERE email = ?').get('customer.demo@openride.dev').id;
  const dhruvId = db.prepare('SELECT id FROM users WHERE email = ?').get('dhruv@openride.dev').id;
  const arjun = riderIds['rider.demo@openride.dev'];
  const sneha = riderIds['sneha@openride.dev'];
  const convId = crypto.randomUUID();
  db.prepare("INSERT INTO conversations (id, user_a, user_b, created_at, last_message_at, status) VALUES (?, ?, ?, ?, ?, 'active')").run(
    convId,
    ...[customerId, arjun].sort(),
    new Date(Date.now() - 3600_000).toISOString(),
    new Date(Date.now() - 2400_000).toISOString(),
  );
  const msgs = [
    [customerId, 'Hi Arjun, are you free around Shivajinagar this evening?', -3600_000],
    [arjun, 'Yes, I am online for the next couple of hours. Where are you headed?', -3000_000],
    [customerId, 'Just FC Road and back — we can sort the details between us.', -2400_000],
  ];
  for (const [sender, body, delta] of msgs) {
    db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      convId,
      sender,
      body,
      new Date(Date.now() + delta).toISOString(),
    );
  }
  db.prepare('INSERT INTO favourites (user_id, rider_id, created_at) VALUES (?, ?, ?)').run(customerId, sneha, ts);

  // A pending message request, to show the approval flow with real data.
  const reqConv = crypto.randomUUID();
  db.prepare("INSERT INTO conversations (id, user_a, user_b, created_at, status, requested_by) VALUES (?, ?, ?, ?, 'pending', ?)").run(
    reqConv,
    ...[dhruvId, sneha].sort(),
    new Date(Date.now() - 900_000).toISOString(),
    dhruvId,
  );
  db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    reqConv,
    dhruvId,
    'Hi Sneha — are you taking short rides around Deccan this week?',
    new Date(Date.now() - 880_000).toISOString(),
  );

  /* ------------------------- verification levels ------------------------- */
  const insertVerification = db.prepare(
    `INSERT INTO verifications (id, user_id, kind, status, method, provider, masked_ref, submitted_at, verified_at,
                               expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertVerificationEvent = db.prepare(
    `INSERT INTO verification_events (id, verification_id, status, actor_id, actor_role, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const verify = (userId, kind, status, opts = {}) => {
    const id = crypto.randomUUID();
    insertVerification.run(
      id,
      userId,
      kind,
      status,
      opts.method ?? 'manual_review',
      opts.provider ?? 'manual',
      opts.masked ?? null,
      opts.submitted ?? ts,
      status === 'verified' ? ts : null,
      status === 'verified' ? future(365) : null,
      ts,
      ts,
    );
    insertVerificationEvent.run(crypto.randomUUID(), id, status, opts.actor ?? null, opts.actorRole ?? 'system', opts.note ?? null, ts);
    return id;
  };

  // Level 1: every demo account has a verified email.
  for (const row of db.prepare('SELECT id FROM users WHERE status = \'active\'').all()) {
    verify(row.id, 'email', 'verified', { method: 'email_code', provider: 'local', masked: 'demo@openride.dev' });
  }
  // Level 2: riders who completed identity review (manual, as documented).
  for (const email of ['rider.demo@openride.dev', 'sneha@openride.dev', 'aditi@openride.dev', 'meghna@openride.dev', 'rohit@openride.dev', 'fatima@openride.dev']) {
    verify(riderIds[email], 'identity', 'verified', { masked: 'Driving licence ....4412', note: 'Reviewed in demo seed.' });
  }
  // Level 3: WomenConnect eligibility — an explicit, reviewed attestation.
  for (const email of ['sneha@openride.dev', 'aditi@openride.dev', 'meghna@openride.dev']) {
    verify(riderIds[email], 'womenconnect', 'verified', {
      masked: 'Private eligibility declaration',
      note: 'Demo seed: eligibility granted after private review.',
    });
    db.prepare('UPDATE preferences SET women_connect_visible = 1 WHERE user_id = ?').run(riderIds[email]);
  }
  // Pending identity review (visible in the moderation queue).
  verify(riderIds['sameer@openride.dev'], 'identity', 'pending', { masked: 'Aadhaar ....8891', submitted: new Date(Date.now() - 7200_000).toISOString() });
  // A rejected eligibility with an open appeal (demonstrates the appeal path).
  const rejectedId = verify(riderIds['priya@openride.dev'], 'womenconnect', 'rejected', {
    masked: 'Private eligibility declaration',
    note: 'Demo seed: the declaration did not match the identity record. Appeal invited.',
  });

  /* --------------------------- trusted contacts -------------------------- */
  const contactId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO trusted_contacts (id, user_id, name, relationship, phone, channel, verified_at, verification_method,
                                  notify_sos, notify_checkin, can_see_location, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'sms', ?, 'code', 1, 1, 1, 1, ?, ?)`,
  ).run(contactId, customerId, 'Rohan Kulkarni', 'Brother', '+919812345670', ts, ts, ts);
  db.prepare(
    `INSERT INTO trusted_contacts (id, user_id, name, relationship, email, channel, notify_sos, notify_checkin,
                                  can_see_location, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'email', 1, 0, 0, 1, ?, ?)`,
  ).run(crypto.randomUUID(), arjun, 'Sunita Deshmukh', 'Mother', 'sunita@example.com', ts, ts);

  /* ------------------------------ case data ------------------------------ */
  const insertCase = db.prepare(
    `INSERT INTO reports (id, reporter_id, reported_id, reason, details, status, created_at, case_ref, category,
                          incident_at, severity, case_status, priority, slack_due_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertCaseEvent = db.prepare(
    `INSERT INTO report_events (id, report_id, actor_id, actor_role, kind, body, visibility, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const openCaseId = crypto.randomUUID();
  insertCase.run(
    openCaseId,
    customerId,
    riderIds['kabir@openride.dev'],
    'spam',
    'Three promotional messages about a "guaranteed job" within my first minute of asking about a ride.',
    'open',
    new Date(Date.now() - 5400_000).toISOString(),
    'OR-2026-DEMO01',
    'spam',
    new Date(Date.now() - 6000_000).toISOString(),
    'normal',
    'open',
    20,
    new Date(Date.now() + 66 * 3600_000).toISOString(),
    ts,
  );
  insertCaseEvent.run(crypto.randomUUID(), openCaseId, customerId, 'customer', 'created', 'Case opened.', 'reporter', new Date(Date.now() - 5400_000).toISOString());
  insertCaseEvent.run(
    crypto.randomUUID(),
    openCaseId,
    null,
    'system',
    'triaged',
    'Auto-triaged as normal; first review target 72h. No account action has been taken.',
    'internal',
    new Date(Date.now() - 5400_000).toISOString(),
  );

  const urgentCaseId = crypto.randomUUID();
  insertCase.run(
    urgentCaseId,
    dhruvId,
    riderIds['vikram@openride.dev'],
    'safety',
    'Repeated insistence on meeting at night away from the pickup point after I said no.',
    'open',
    new Date(Date.now() - 1800_000).toISOString(),
    'OR-2026-DEMO02',
    'harassment',
    new Date(Date.now() - 2400_000).toISOString(),
    'critical',
    'triaged',
    50,
    new Date(Date.now() + 3 * 3600_000).toISOString(),
    ts,
  );
  insertCaseEvent.run(crypto.randomUUID(), urgentCaseId, dhruvId, 'customer', 'created', 'Case opened.', 'reporter', new Date(Date.now() - 1800_000).toISOString());

  // A closed case with a granted appeal, so the audit trail shows both directions.
  const closedCaseId = crypto.randomUUID();
  insertCase.run(
    closedCaseId,
    customerId,
    riderIds['imran@openride.dev'],
    'other',
    'Thought a message was rude. On reflection it was probably a misunderstanding.',
    'dismissed',
    new Date(Date.now() - 8 * 86400_000).toISOString(),
    'OR-2026-DEMO03',
    'other',
    null,
    'normal',
    'resolved_dismissed',
    10,
    new Date(Date.now() - 5 * 86400_000).toISOString(),
    ts,
  );
  insertCaseEvent.run(crypto.randomUUID(), closedCaseId, customerId, 'customer', 'created', 'Case opened.', 'reporter', new Date(Date.now() - 8 * 86400_000).toISOString());
  insertCaseEvent.run(
    crypto.randomUUID(),
    closedCaseId,
    adminId,
    'admin',
    'resolution',
    'Both accounts reviewed. Nothing in the thread supports a sanction; the reporter agreed it was likely a misunderstanding.',
    'all',
    new Date(Date.now() - 7 * 86400_000).toISOString(),
  );

  // An open appeal against the rejected eligibility decision.
  db.prepare(
    `INSERT INTO appeals (id, user_id, subject_type, subject_id, body, status, created_at)
     VALUES (?, ?, 'verification', ?, ?, 'open', ?)`,
  ).run(
    crypto.randomUUID(),
    riderIds['priya@openride.dev'],
    rejectedId,
    'The name on my licence was updated after marriage and does not match this account. I can provide the marriage certificate to a human reviewer.',
    new Date(Date.now() - 3600_000).toISOString(),
  );

  // One resolved SOS event in history (no coordinates are kept for it).
  db.prepare(
    `INSERT INTO sos_events (id, user_id, status, triggered_at, resolved_at, resolved_by, resolution_note, share_location, source, panic)
     VALUES (?, ?, 'resolved', ?, ?, ?, ?, 0, 'none', 1)`,
  ).run(
    crypto.randomUUID(),
    customerId,
    new Date(Date.now() - 5 * 86400_000).toISOString(),
    new Date(Date.now() - 5 * 86400_000 + 900_000).toISOString(),
    customerId,
    'Demo history: alert raised by accident, cancelled and closed.',
  );

  // A couple of risk signals so the moderation console is not empty.
  db.prepare(
    `INSERT INTO risk_flags (id, user_id, signal, score, detail, status, created_at)
     VALUES (?, ?, 'reported_by_multiple', 65, '3 different people reported this account in 30 days.', 'open', ?)`,
  ).run(crypto.randomUUID(), riderIds['kabir@openride.dev'], ts);
});

seed();

console.log(`
OpenRide demo data ready — ${RIDERS.length} riders, ${CUSTOMERS.length} customers, 1 moderator.

  Verification: all demo accounts have a verified email (Level 1); six riders have
  reviewed identity (Level 2); Sneha, Aditi and Meghna have fictional WomenConnect
  eligibility for demonstration only.
  Demo cases, an open appeal and risk signals are seeded so the moderation console
  has realistic data to show.

  Rider      rider.demo@openride.dev      / ${PASSWORD}
  Customer   customer.demo@openride.dev   / ${PASSWORD}
  Moderator  admin@openride.dev           / ${ADMIN_PASSWORD}

All seeded locations are illustrative demo positions (lat/lng marked source='demo').
`);
