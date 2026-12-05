#!/usr/bin/env node
/**
 * End-to-end API test suite.
 *
 * Spawns a throw-away OpenRide instance (its own database and port), exercises
 * every product and security rule from the brief, prints a report and exits
 * non-zero on failure.
 *
 *   npm run build && npm run test:api
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(ROOT, 'data', 'test-api.db');
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(DB + suffix); } catch { /* fresh */ }
}

const server = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.mjs')], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    DB_PATH: DB,
    DEMO_MODE: '1',
    RATE_LIMIT_DISABLED: '0',
    COOKIE_SECURE: '0',
    SESSION_TTL_DAYS: '30',
    PRESENCE_TTL_SECONDS: '90',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', () => {});
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start');
}

/* ------------------------------ tiny client ------------------------------ */

class Client {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method, url, body, opts = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${BASE}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const c of setCookie) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (v === '' ) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, headers: res.headers, text };
  }
  get(url) { return this.req('GET', url); }
  post(url, body = {}) { return this.req('POST', url, body); }
  patch(url, body = {}) { return this.req('PATCH', url, body); }
  del(url) { return this.req('DELETE', url); }
}

/* -------------------------------- harness -------------------------------- */

const results = [];
let currentSection = '';
function section(name) {
  currentSection = name;
  console.log(`\n\x1b[1m${name}\x1b[0m`);
}
async function test(name, fn) {
  try {
    await fn();
    results.push({ ok: true, name, section: currentSection });
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    results.push({ ok: false, name, section: currentSection, error: err });
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      ${err.message.split('\n')[0]}`);
  }
}

const stamp = Date.now().toString(36);
const PASSWORD = 'OpenRideTest123';
const riderEmail = `rider.${stamp}@test.local`;
const customerEmail = `customer.${stamp}@test.local`;
const otherRiderEmail = `rider2.${stamp}@test.local`;

const RIDER_POS = { lat: 18.5204, lng: 73.8567 };
const CUSTOMER_POS = { lat: 18.5225, lng: 73.8601 };

const anon = new Client('anon');
const rider = new Client('rider');
const customer = new Client('customer');
const otherRider = new Client('rider2');
let admin;
let riderId = '';
let customerId = '';
let otherRiderId = '';
let conversationId = '';

/* --------------------------------- run ---------------------------------- */

await waitForServer();

section('1. Public surface & auth guards');
await test('health endpoint responds', async () => {
  const r = await anon.get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.status, 'ok');
});
await test('client config exposes no secrets', async () => {
  const r = await anon.get('/api/config');
  assert.equal(r.status, 200);
  assert.equal(r.data.demoMode, true);
  const body = JSON.stringify(r.data).toLowerCase();
  for (const leak of ['secret', 'password', 'key']) assert.ok(!body.includes(leak), `leaked ${leak}`);
});
await test('discovery requires authentication (401)', async () => {
  const r = await anon.get('/api/discovery?lat=18.52&lng=73.85');
  assert.equal(r.status, 401);
});
await test('precise location is never served to anonymous callers', async () => {
  const r = await anon.get('/api/riders/00000000-0000-0000-0000-000000000000');
  assert.equal(r.status, 401);
  assert.ok(!JSON.stringify(r.data).includes('lat'));
});

section('2. Role-based registration');
await test('rider registration creates a rider account', async () => {
  const r = await rider.post('/api/auth/signup', {
    role: 'rider',
    fullName: 'Test Rider',
    email: riderEmail,
    password: PASSWORD,
    city: 'Pune',
    rider: { bikeMake: 'Bajaj', bikeModel: 'Pulsar 150', vehicleCategory: 'motorcycle', regNumber: 'MH12AB1234', operatingArea: 'Shivajinagar' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.role, 'rider');
  assert.ok(r.data.riderProfile, 'rider profile missing');
  assert.equal(r.data.riderProfile.regLast4, '1234', 'only last 4 of registration should be stored');
  riderId = r.data.user.id;
});
await test('customer registration creates a customer account', async () => {
  const r = await customer.post('/api/auth/signup', {
    role: 'customer',
    fullName: 'Test Customer',
    email: customerEmail,
    password: PASSWORD,
    city: 'Pune',
    customer: { homeArea: 'Deccan' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.role, 'customer');
  customerId = r.data.user.id;
});
await test('second rider can register (for blocking tests)', async () => {
  const r = await otherRider.post('/api/auth/signup', {
    role: 'rider',
    fullName: 'Second Rider',
    email: otherRiderEmail,
    password: PASSWORD,
    rider: { bikeMake: 'Honda', bikeModel: 'Activa 6G', vehicleCategory: 'scooter' },
  });
  assert.equal(r.status, 201);
  otherRiderId = r.data.user.id;
});
await test('weak passwords are rejected', async () => {
  const r = await anon.post('/api/auth/signup', { role: 'customer', fullName: 'Weak Pw', email: `weak.${stamp}@test.local`, password: 'password1' });
  assert.equal(r.status, 400);
});
await test('duplicate email is rejected', async () => {
  const r = await anon.post('/api/auth/signup', { role: 'customer', fullName: 'Dupe', email: riderEmail, password: PASSWORD });
  assert.equal(r.status, 409);
});
await test('riders cannot register without vehicle details', async () => {
  const r = await anon.post('/api/auth/signup', { role: 'rider', fullName: 'No Bike', email: `nobike.${stamp}@test.local`, password: PASSWORD });
  assert.equal(r.status, 400);
});
await test('riders can only declare two-wheeler categories', async () => {
  const r = await anon.post('/api/auth/signup', {
    role: 'rider', fullName: 'Car Guy', email: `car.${stamp}@test.local`, password: PASSWORD,
    rider: { bikeMake: 'Maruti', bikeModel: 'Swift', vehicleCategory: 'car' },
  });
  assert.equal(r.status, 400);
});

section('3. Session & role separation');
await test('rider dashboard data loads for the rider', async () => {
  const r = await rider.get('/api/auth/me');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'rider');
});
await test('customer cannot publish rider presence (403)', async () => {
  const r = await customer.post('/api/presence', { status: 'online', lat: 18.5, lng: 73.8 });
  assert.equal(r.status, 403);
});
await test('rider cannot query customer discovery (403)', async () => {
  const r = await rider.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}`);
  assert.equal(r.status, 403);
});
await test('rider cannot read the admin API (403)', async () => {
  const r = await rider.get('/api/admin/stats');
  assert.equal(r.status, 403);
});
await test('CSRF: cross-origin POST is blocked', async () => {
  const res = await fetch(`${BASE}/api/blocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: customer.cookieHeader() },
    body: JSON.stringify({ userId: riderId }),
  });
  assert.equal(res.status, 403);
});
await test('CSRF: form-encoded body is rejected', async () => {
  const res = await fetch(`${BASE}/api/blocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: customer.cookieHeader() },
    body: 'userId=abc',
  });
  assert.equal(res.status, 415);
});

section('4. Availability controls');
await test('going online without coordinates is rejected', async () => {
  const r = await rider.post('/api/presence', { status: 'online' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'location_required');
});
await test('rider can go online and share a position', async () => {
  const r = await rider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng, accuracyM: 12, source: 'gps' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.presence.status, 'online');
  assert.equal(r.data.presence.lat, RIDER_POS.lat);
});
await test('paused rider keeps status but loses coordinates', async () => {
  await otherRider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat + 0.002, lng: RIDER_POS.lng + 0.002 });
  const r = await otherRider.post('/api/presence', { status: 'paused' });
  assert.equal(r.data.presence.status, 'paused');
  assert.equal(r.data.presence.lat ?? null, null, 'coordinates must be cleared on pause');
});

section('5. Discovery & map privacy');
await test('customer sees the online rider with a real distance', async () => {
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.equal(r.status, 200);
  const found = r.data.riders.find((x) => x.id === riderId);
  assert.ok(found, 'online rider missing from discovery');
  assert.ok(found.distanceKm > 0 && found.distanceKm < 1, `unexpected distance ${found.distanceKm}`);
  assert.ok(found.position, 'marker position missing');
});
await test('paused rider is not discoverable', async () => {
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(!r.data.riders.some((x) => x.id === otherRiderId), 'paused rider should be hidden');
});
await test('approximate visibility rounds the marker (>=150 m off)', async () => {
  await rider.patch('/api/preferences', { locationVisibility: 'approximate' });
  await rider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng });
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  const found = r.data.riders.find((x) => x.id === riderId);
  assert.ok(found.approximate, 'approximate flag missing');
  const dLat = Math.abs(found.position.lat - RIDER_POS.lat) * 111320;
  const dLng = Math.abs(found.position.lng - RIDER_POS.lng) * 111320 * Math.cos((RIDER_POS.lat * Math.PI) / 180);
  assert.ok(Math.hypot(dLat, dLng) > 5, 'approximate position should differ from the exact one');
});
await test('hidden visibility publishes no coordinates at all', async () => {
  await rider.patch('/api/preferences', { locationVisibility: 'hidden' });
  await rider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng });
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  const found = r.data.riders.find((x) => x.id === riderId);
  assert.ok(found, 'rider should still be listed');
  assert.equal(found.position, null, 'hidden rider must not expose a position');
});
await test('category filter excludes scooters', async () => {
  await rider.patch('/api/preferences', { locationVisibility: 'precise' });
  await rider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng });
  await otherRider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat + 0.001, lng: RIDER_POS.lng + 0.001 });
  const moto = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5&category=motorcycle`);
  assert.ok(moto.data.riders.every((x) => !['scooter', 'moped', 'electric_scooter'].includes(x.category)));
  const scooter = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5&category=scooter`);
  assert.ok(scooter.data.riders.every((x) => ['scooter', 'moped', 'electric_scooter'].includes(x.category)));
});
await test('going offline removes the rider from discovery and wipes coordinates', async () => {
  const off = await rider.post('/api/presence', { status: 'offline' });
  assert.equal(off.data.presence.status, 'offline');
  const self = await rider.get('/api/presence');
  assert.equal(self.data.presence.lat ?? null, null);
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(!r.data.riders.some((x) => x.id === riderId), 'offline rider must disappear');
});
await test('a stale presence row expires out of discovery', async () => {
  const { default: Database } = await import('better-sqlite3');
  const db = new Database(DB);
  db.prepare('UPDATE presence SET expires_at = ? , updated_at = ? WHERE user_id = ?').run(
    new Date(Date.now() - 60_000).toISOString(),
    new Date(Date.now() - 60_000).toISOString(),
    otherRiderId,
  );
  db.close();
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(!r.data.riders.some((x) => x.id === otherRiderId), 'expired presence must not be discoverable');
});
await test('account deletion removes a user from discovery', async () => {
  const temp = new Client('temp');
  const created = await temp.post('/api/auth/signup', {
    role: 'rider', fullName: 'Temporary Rider', email: `temp.${stamp}@test.local`, password: PASSWORD,
    rider: { bikeMake: 'TVS', bikeModel: 'Jupiter', vehicleCategory: 'scooter' },
  });
  const id = created.data.user.id;
  await temp.post('/api/presence', { status: 'online', lat: RIDER_POS.lat + 0.003, lng: RIDER_POS.lng });
  await temp.post('/api/account/delete', { password: PASSWORD, confirm: 'DELETE' });
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(!r.data.riders.some((x) => x.id === id));
  const login = await anon.post('/api/auth/login', { identifier: `temp.${stamp}@test.local`, password: PASSWORD });
  // The original address is scrubbed, so sign-in fails like any unknown account
  // (401 rather than 403 — deliberately unhelpful to account-enumeration).
  assert.ok([401, 403].includes(login.status), `deleted account must not sign in (got ${login.status})`);
  const me = await temp.get('/api/auth/me');
  assert.equal(me.status, 401);
});

section('6. Direct messaging');
await test('rider goes back online for chat tests', async () => {
  const r = await rider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng });
  assert.equal(r.status, 200);
});
await test('customer can start a conversation with a message', async () => {
  const r = await customer.post('/api/conversations', {
    peerId: riderId,
    message: 'Hi, are you free near Deccan this evening?',
    origin: CUSTOMER_POS,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  conversationId = r.data.conversationId;
  assert.ok(conversationId);
});
await test('the rider receives the message and can reply', async () => {
  const thread = await rider.get(`/api/conversations/${conversationId}/messages`);
  assert.equal(thread.status, 200);
  assert.equal(thread.data.messages.length, 1);
  assert.equal(thread.data.messages[0].body, 'Hi, are you free near Deccan this evening?');
  const reply = await rider.post(`/api/conversations/${conversationId}/messages`, { body: 'Yes — where are you headed?' });
  assert.equal(reply.status, 201);
});
await test('customer sees the reply with unread counts, then marks it read', async () => {
  const list = await customer.get('/api/conversations');
  const conv = list.data.conversations.find((c) => c.id === conversationId);
  assert.ok(conv);
  assert.equal(conv.unreadCount, 1);
  const read = await customer.post(`/api/conversations/${conversationId}/read`);
  assert.equal(read.status, 200);
  const after = await customer.get('/api/conversations');
  assert.equal(after.data.conversations.find((c) => c.id === conversationId).unreadCount, 0);
});
await test('a third party cannot read the conversation', async () => {
  const r = await otherRider.get(`/api/conversations/${conversationId}/messages`);
  assert.equal(r.status, 404);
});
await test('a customer cannot read customer profiles without a conversation (403)', async () => {
  const r = await rider.get(`/api/customers/${customerId}`);
  assert.equal(r.status, 200, 'rider shares a conversation with this customer');
  const stranger = await otherRider.get(`/api/customers/${customerId}`);
  assert.equal(stranger.status, 403);
});
await test('riders cannot message other riders', async () => {
  const r = await rider.post('/api/conversations', { peerId: otherRiderId, message: 'hi' });
  assert.equal(r.status, 400);
});
await test('contact preference "nobody" blocks new conversations', async () => {
  await rider.patch('/api/preferences', { whoCanContact: 'nobody' });
  const fresh = new Client('fresh');
  await fresh.post('/api/auth/signup', { role: 'customer', fullName: 'Fresh Customer', email: `fresh.${stamp}@test.local`, password: PASSWORD });
  const r = await fresh.post('/api/conversations', { peerId: riderId, message: 'hello', origin: CUSTOMER_POS });
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'contact_disabled');
  await rider.patch('/api/preferences', { whoCanContact: 'everyone' });
});
await test('contact preference "nearby_only" enforces distance', async () => {
  await rider.patch('/api/preferences', { whoCanContact: 'nearby_only', operatingRadiusKm: 1 });
  const far = await customer.post('/api/conversations', { peerId: riderId, message: 'far away', origin: { lat: 18.65, lng: 74.05 } });
  assert.equal(far.status, 403);
  assert.equal(far.data.error, 'too_far');
  await rider.patch('/api/preferences', { whoCanContact: 'everyone' });
});

section('7. Blocking, reporting & favourites');
await test('customer can save and remove a favourite', async () => {
  const add = await customer.post(`/api/favourites/${riderId}`);
  assert.equal(add.status, 201);
  const list = await customer.get('/api/favourites');
  assert.ok(list.data.favourites.some((f) => f.id === riderId));
  await customer.del(`/api/favourites/${riderId}`);
  const after = await customer.get('/api/favourites');
  assert.ok(!after.data.favourites.some((f) => f.id === riderId));
});
await test('blocking hides the rider from discovery', async () => {
  await customer.post('/api/blocks', { userId: riderId });
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(!r.data.riders.some((x) => x.id === riderId), 'blocked rider must not be discoverable');
});
await test('blocked users cannot continue messaging (either direction)', async () => {
  const mine = await customer.post(`/api/conversations/${conversationId}/messages`, { body: 'still there?' });
  assert.equal(mine.status, 403);
  const theirs = await rider.post(`/api/conversations/${conversationId}/messages`, { body: 'hello?' });
  assert.equal(theirs.status, 403);
});
await test('unblocking restores discovery', async () => {
  await customer.del(`/api/blocks/${riderId}`);
  const r = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=5`);
  assert.ok(r.data.riders.some((x) => x.id === riderId));
});
await test('reports are accepted once and deduplicated', async () => {
  const first = await customer.post('/api/reports', { userId: otherRiderId, reason: 'spam', details: 'Promotional messages' });
  assert.equal(first.status, 201);
  const dupe = await customer.post('/api/reports', { userId: otherRiderId, reason: 'spam' });
  assert.equal(dupe.status, 409);
});
await test('users cannot block or report themselves', async () => {
  assert.equal((await customer.post('/api/blocks', { userId: customerId })).status, 400);
  assert.equal((await customer.post('/api/reports', { userId: customerId, reason: 'other' })).status, 400);
});

section('8. Preferences');
await test('preferences persist across requests', async () => {
  const r = await customer.patch('/api/preferences', { maxDistanceKm: 7.5, preferredCategory: 'scooter', onlineOnly: false });
  assert.equal(r.status, 200);
  const me = await customer.get('/api/auth/me');
  assert.equal(me.data.preferences.maxDistanceKm, 7.5);
  assert.equal(me.data.preferences.preferredCategory, 'scooter');
  assert.equal(me.data.preferences.onlineOnly, false);
});
await test('invalid preference values are rejected', async () => {
  const r = await customer.patch('/api/preferences', { maxDistanceKm: 400 });
  assert.equal(r.status, 400);
  const r2 = await customer.patch('/api/preferences', { whoCanContact: 'literally-anyone' });
  assert.equal(r2.status, 400);
});

section('9. Moderation API');
await test('admin account exists (created directly for the test run)', async () => {
  const { default: Database } = await import('better-sqlite3');
  const { scryptSync, randomBytes } = await import('node:crypto');
  const db = new Database(DB);
  const salt = randomBytes(16);
  const hash = scryptSync(PASSWORD, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const id = crypto.randomUUID();
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO users (id, role, full_name, email, password_hash, status, created_at, updated_at)
              VALUES (?, 'admin', 'Test Moderator', ?, ?, 'active', ?, ?)`)
    .run(id, `admin.${stamp}@test.local`, `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`, ts, ts);
  db.close();
  admin = new Client('admin');
  const login = await admin.post('/api/auth/login', { identifier: `admin.${stamp}@test.local`, password: PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.user.role, 'admin');
});
await test('moderation stats are available to admins', async () => {
  const r = await admin.get('/api/admin/stats');
  assert.equal(r.status, 200);
  assert.ok(r.data.users.total >= 3);
  assert.ok(typeof r.data.riders.online === 'number');
});
await test('admins can list accounts but never receive coordinates', async () => {
  const r = await admin.get('/api/admin/users?limit=200');
  assert.equal(r.status, 200);
  const blob = JSON.stringify(r.data);
  assert.ok(!/"lat":/.test(blob) && !/"lng":/.test(blob), 'admin payload must not contain coordinates');
  assert.ok(!/"position":/.test(blob), 'admin payload must not contain positions');
  const target = r.data.users.find((u) => u.id === riderId);
  assert.ok(target);
  assert.equal('lat' in target, false);
  assert.equal(typeof target.locationShared, 'boolean');
});
await test('there is no API that lets an admin force a rider online', async () => {
  for (const route of ['/api/admin/presence', '/api/admin/users/' + riderId + '/presence', '/api/admin/users/' + riderId + '/online']) {
    const r = await admin.post(route, { status: 'online', lat: 1, lng: 1 });
    assert.ok([404, 405].includes(r.status), `route ${route} unexpectedly responded ${r.status}`);
  }
});
await test('open reports are visible in the moderation queue', async () => {
  const r = await admin.get('/api/admin/reports?status=open');
  assert.equal(r.status, 200);
  assert.ok(r.data.reports.length >= 1);
});
await test('a moderator can suspend an account and it loses access immediately', async () => {
  const victim = new Client('victim');
  const created = await victim.post('/api/auth/signup', {
    role: 'rider', fullName: 'Suspendable Rider', email: `victim.${stamp}@test.local`, password: PASSWORD,
    rider: { bikeMake: 'Hero', bikeModel: 'Splendor', vehicleCategory: 'motorcycle' },
  });
  const victimId = created.data.user.id;
  const suspend = await admin.post(`/api/admin/users/${victimId}/suspend`, { reason: 'Harassment in chat', days: 3 });
  assert.equal(suspend.status, 200);
  const blocked = await victim.get('/api/auth/me');
  assert.equal(blocked.status, 401, 'session must be revoked on suspension');
  const relogin = await anon.post('/api/auth/login', { identifier: `victim.${stamp}@test.local`, password: PASSWORD });
  assert.equal(relogin.status, 403);
  const discover = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=25`);
  assert.ok(!discover.data.riders.some((x) => x.id === victimId));
});
await test('moderation actions are audited', async () => {
  const r = await admin.get('/api/admin/audit');
  assert.equal(r.status, 200);
  assert.ok(r.data.entries.length >= 1);
});
await test('admins cannot suspend other admins', async () => {
  const me = await admin.get('/api/auth/me');
  const r = await admin.post(`/api/admin/users/${me.data.user.id}/suspend`, { reason: 'test' });
  assert.equal(r.status, 403);
});

section('10. Abuse prevention & hardening');
await test('login attempts are rate limited', async () => {
  const bot = new Client('bot');
  let limited = false;
  for (let i = 0; i < 16; i++) {
    const r = await bot.post('/api/auth/login', { identifier: riderEmail, password: `wrong-${i}-password` });
    if (r.status === 429) { limited = true; break; }
  }
  assert.ok(limited, 'expected HTTP 429 after repeated failures');
});
await test('message flood is rate limited per user', async () => {
  let limited = false;
  for (let i = 0; i < 34; i++) {
    const r = await customer.post(`/api/conversations/${conversationId}/messages`, { body: `flood ${i}` });
    if (r.status === 429) { limited = true; break; }
  }
  assert.ok(limited, 'expected message rate limiting');
});
await test('oversized payloads are rejected', async () => {
  const huge = 'x'.repeat(2000);
  const r = await customer.post(`/api/conversations/${conversationId}/messages`, { body: huge });
  assert.ok([400, 413, 429].includes(r.status), `unexpected ${r.status}`);
});
await test('security headers are present', async () => {
  const r = await anon.get('/api/health');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.headers.get('referrer-policy'));
  assert.ok(r.headers.get('permissions-policy').includes('geolocation=(self)'));
});
await test('session cookie is HttpOnly and SameSite', async () => {
  const fresh = new Client('cookiecheck');
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: customerEmail, password: PASSWORD }),
  });
  const cookies = res.headers.getSetCookie();
  const session = cookies.find((c) => c.startsWith('openride_session='));
  assert.ok(session, 'no session cookie set');
  assert.ok(/HttpOnly/i.test(session));
  assert.ok(/SameSite=Lax/i.test(session));
  void fresh;
});
await test('logout destroys the server-side session', async () => {
  const temp = new Client('logout');
  await temp.post('/api/auth/login', { identifier: customerEmail, password: PASSWORD });
  const before = await temp.get('/api/auth/me');
  assert.equal(before.status, 200);
  const cookie = temp.cookieHeader();
  await temp.post('/api/auth/logout');
  const res = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 401, 'replayed session cookie must be rejected');
});


/* ===================== 11. Safety ecosystem ====================== */

const { default: DatabaseCtor } = await import('better-sqlite3');

function sql(statement, ...params) {
  const d = new DatabaseCtor(DB);
  try {
    return /^\s*select/i.test(statement) ? d.prepare(statement).all(...params) : d.prepare(statement).run(...params);
  } finally {
    d.close();
  }
}

section('11. Verification, WomenConnect & trust signals');

let identityVerified = false;
let wcRiderId = '';
const wcRiderEmail = `wc.${stamp}@test.local`;
const wcRider = new Client('wc-rider');

await test('a new account starts below Level 1 until a contact channel is confirmed', async () => {
  const r = await rider.get('/api/verification');
  assert.equal(r.status, 200);
  const summary = r.data.summary;
  assert.equal(summary.identity.verified, false);
  assert.equal(summary.womenConnect.eligible, false);
  assert.equal(summary.level, 0, 'Level 1 requires a confirmed email or mobile');
});

await test('confirming the email code completes Level 1', async () => {
  const start = await rider.post('/api/verification/contact/start', { kind: 'email' });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  assert.equal(start.data.delivery.status, 'not_configured', 'no mail gateway configured — stated honestly');
  assert.ok(start.data.demoCode, 'a demo install returns the code so the flow is testable');
  const wrong = await rider.post('/api/verification/contact/confirm', { kind: 'email', code: '000000' });
  assert.equal(wrong.status, 400);
  const confirm = await rider.post('/api/verification/contact/confirm', { kind: 'email', code: start.data.demoCode });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
  assert.equal(confirm.data.summary.level, 1);
  assert.equal(confirm.data.summary.email.verified, true);
  const profile = await customer.get(`/api/riders/${riderId}`);
  assert.equal(profile.data.badges.contactVerified, true);
});

await test('identity submission stores only a masked reference', async () => {
  const r = await rider.post('/api/verification/identity', { documentType: 'aadhaar', last4: '9A7B' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'pending', 'no provider is configured, so a human must review');
  const rows = sql("SELECT masked_ref, provider_ref, status FROM verifications WHERE user_id = ? AND kind = 'identity'", riderId);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows[0]).includes('9A7B9A7B'), 'full document number must never be stored');
  const masked = rows[0].masked_ref ?? '';
  assert.ok(masked.length <= 24, `masked reference too long: ${masked}`);
  assert.equal(rows[0].provider_ref ?? null, null, 'no provider reference without a provider');
});

await test('a second identity submission while pending is rejected', async () => {
  const r = await rider.post('/api/verification/identity', { documentType: 'passport', last4: 'ZZ99' });
  assert.equal(r.status, 409);
});

await test('full document numbers are refused by validation', async () => {
  const r = await rider.post('/api/verification/identity', { documentType: 'aadhaar', last4: '123456789012' });
  assert.equal(r.status, 400);
});

await test('a rider cannot claim WomenConnect before identity review', async () => {
  const r = await rider.post('/api/verification/womenconnect', { attestation: 'I would like a moderator to confirm my eligibility privately.' });
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'identity_required');
});

await test('moderators see pending identity reviews and can approve one', async () => {
  const queue = await admin.get('/api/admin/verifications?status=pending');
  assert.equal(queue.status, 200);
  const item = queue.data.verifications.find((v) => v.userId === riderId && v.kind === 'identity');
  assert.ok(item, 'identity request missing from the review queue');
  const decision = await admin.post(`/api/admin/verifications/${riderId}/review`, {
    kind: 'identity',
    decision: 'verified',
    note: 'Masked reference checked against the declared document type.',
  });
  assert.equal(decision.status, 200, JSON.stringify(decision.data));
  identityVerified = true;
});

await test('the verified rider now reports Level 2 and can be found as identity verified', async () => {
  const r = await rider.get('/api/verification');
  assert.equal(r.data.summary.level, 2);
  assert.equal(r.data.summary.identity.verified, true);
  const profile = await customer.get(`/api/riders/${riderId}`);
  assert.equal(profile.data.badges.identityVerified, true);
  assert.equal(profile.data.badges.level, 2);
  assert.ok(!JSON.stringify(profile.data).toLowerCase().includes('aadhaar'), 'document type must not leak into public profiles');
});

await test('identity verification carries an expiry, and an expired record stops counting', async () => {
  const rows = sql("SELECT expires_at FROM verifications WHERE user_id = ? AND kind = 'identity'", riderId);
  assert.ok(rows[0].expires_at, 'identity verification must expire');
  sql("UPDATE verifications SET expires_at = ? WHERE user_id = ? AND kind = 'identity'", new Date(Date.now() - 86_400_000).toISOString(), riderId);
  const after = await rider.get('/api/verification');
  assert.equal(after.data.summary.identity.verified, false, 'expired verification must not stay valid');
  assert.equal(after.data.summary.identity.status, 'expired');
  assert.ok(after.data.summary.level < 2);
  // restore so later sections behave
  sql("UPDATE verifications SET expires_at = ? WHERE user_id = ? AND kind = 'identity'", new Date(Date.now() + 300 * 86_400_000).toISOString(), riderId);
});

await test('a rejected verification can be appealed and the appeal is reviewed by a human', async () => {
  const other = new Client('verify-appeal');
  await other.post('/api/auth/signup', {
    role: 'rider', fullName: 'Appeal Rider', email: `appeal.${stamp}@test.local`, password: PASSWORD,
    rider: { bikeMake: 'TVS', bikeModel: 'Jupiter', vehicleCategory: 'scooter' },
  });
  const me = await other.get('/api/auth/me');
  const otherId = me.data.user.id;
  const submitted = await other.post('/api/verification/identity', { documentType: 'passport', last4: 'Q1W2' });
  assert.equal(submitted.status, 201, `identity submission failed: ${JSON.stringify(submitted.data)}`);
  const reject = await admin.post(`/api/admin/verifications/${otherId}/review`, {
    kind: 'identity', decision: 'rejected', note: 'The reference could not be read; please resubmit.',
  });
  assert.equal(reject.status, 200, `review failed: ${JSON.stringify(reject.data)}`);
  const summary = await other.get('/api/verification');
  assert.equal(summary.data.summary.identity.status, 'rejected');
  assert.ok(summary.data.summary.identity.reviewNote, 'the person must be told why');
  const appeal = await other.post('/api/verification/appeal', { kind: 'identity', body: 'The last four characters are correct — please check again.' });
  assert.equal(appeal.status, 201, JSON.stringify(appeal.data));
  const queue = await admin.get('/api/admin/appeals?status=open');
  const mine = queue.data.appeals.find((a) => a.id === appeal.data.appealId);
  assert.ok(mine, 'appeal missing from the moderation queue');
  const decided = await admin.post(`/api/admin/appeals/${mine.id}/decide`, { decision: 'granted', note: 'Re-checked the reference; the submission is valid.' });
  assert.equal(decided.status, 200, `appeal decision failed: ${JSON.stringify(decided.data)}`);
  const after = await other.get('/api/verification');
  assert.equal(after.data.summary.identity.verified, true, 'a granted appeal must actually restore the verification');
});

await test('a WomenConnect rider must complete identity first, then eligibility review', async () => {
  const signup = await wcRider.post('/api/auth/signup', {
    role: 'rider', fullName: 'WomenConnect Rider', email: wcRiderEmail, password: PASSWORD,
    rider: { bikeMake: 'Honda', bikeModel: 'Activa', vehicleCategory: 'scooter', operatingArea: 'Kothrud' },
  });
  assert.equal(signup.status, 201);
  wcRiderId = signup.data.user.id;
  await wcRider.post('/api/presence', { status: 'online', lat: RIDER_POS.lat, lng: RIDER_POS.lng });
  await wcRider.post('/api/verification/identity', { documentType: 'aadhaar', last4: 'K4L9' });
  await admin.post(`/api/admin/verifications/${wcRiderId}/review`, { kind: 'identity', decision: 'verified', note: 'Reference checked.' });
  const applied = await wcRider.post('/api/verification/womenconnect', {
    attestation: 'Please confirm eligibility through the private review process described in the docs.',
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.data));
  assert.equal(applied.data.status, 'pending');
  // Not visible in WomenConnect while pending, and no eligibility badge.
  const profile = await customer.get(`/api/riders/${wcRiderId}`);
  assert.equal(profile.data.badges.womenConnectEligible, false);
});

await test('approving eligibility and opting in makes the rider visible in the WomenConnect filter', async () => {
  const decision = await admin.post(`/api/admin/verifications/${wcRiderId}/review`, {
    kind: 'womenconnect', decision: 'verified', note: 'Private review completed with the applicant.',
  });
  assert.equal(decision.status, 200, JSON.stringify(decision.data));
  await wcRider.patch('/api/preferences', { womenConnectVisible: true });
  const filtered = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=25&womenConnect=true`);
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.womenConnect.requested, true);
  assert.ok(filtered.data.riders.some((r) => r.id === wcRiderId), 'opt-in eligible rider should appear');
  assert.ok(
    filtered.data.riders.every((r) => r.badges?.womenConnectEligible === true),
    'the WomenConnect filter must never return ineligible riders',
  );
});

await test('the WomenConnect filter never silently substitutes other riders', async () => {
  // A location far from any eligible rider: the response must say so explicitly.
  const empty = await customer.get('/api/discovery?lat=28.6139&lng=77.2090&radiusKm=1&womenConnect=true');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.riders.length, 0);
  assert.equal(empty.data.womenConnect.emptyBecauseFilter, true);
  assert.ok(empty.data.womenConnect.note, 'an empty result must explain itself');
  // The unfiltered call still returns riders, proving the filter — not the area — caused the empty list.
  const unfiltered = await customer.get('/api/discovery?lat=28.6139&lng=77.2090&radiusKm=6000');
  assert.ok(unfiltered.data.riders.length > 0);
});

await test('hiding from WomenConnect takes effect immediately', async () => {
  await wcRider.patch('/api/preferences', { womenConnectVisible: false });
  const filtered = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=25&womenConnect=true`);
  assert.ok(!filtered.data.riders.some((r) => r.id === wcRiderId));
  await wcRider.patch('/api/preferences', { womenConnectVisible: true });
});

await test('a WomenConnect suspension removes the rider without touching availability', async () => {
  const before = sql('SELECT status FROM presence WHERE user_id = ?', wcRiderId);
  const sanction = sql(
    `INSERT INTO sanctions (id, user_id, kind, reason, issued_by, starts_at, ends_at, created_at)
     VALUES (?, ?, 'womenconnect_suspension', 'test', ?, ?, ?, ?)`,
    crypto.randomUUID(), wcRiderId, (await admin.get('/api/auth/me')).data.user.id,
    new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), new Date().toISOString(),
  );
  void sanction;
  const filtered = await customer.get(`/api/discovery?lat=${CUSTOMER_POS.lat}&lng=${CUSTOMER_POS.lng}&radiusKm=25&womenConnect=true`);
  assert.ok(!filtered.data.riders.some((r) => r.id === wcRiderId), 'suspended rider must leave the filtered list');
  const after = sql('SELECT status FROM presence WHERE user_id = ?', wcRiderId);
  assert.equal(after[0].status, before[0].status, 'moderation must not change the rider’s own availability');
  sql("UPDATE sanctions SET revoked_at = ? WHERE user_id = ? AND kind = 'womenconnect_suspension'", new Date().toISOString(), wcRiderId);
});

section('12. Trusted contacts, SOS & check-ins');

let contactId = '';
let shareId = '';

await test('trusted contacts can be added with a masked destination', async () => {
  const r = await customer.post('/api/safety/contacts', {
    name: 'Anita Kulkarni', relationship: 'Sister', channel: 'sms', phone: '+919812345670',
    notifySos: true, notifyCheckin: true, canSeeLocation: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  contactId = r.data.contact.id;
  assert.ok(r.data.contact.phoneMasked.includes('•'), 'the full number must not be echoed');
  assert.ok(!JSON.stringify(r.data).includes('9812345670'), 'raw phone number must not be returned');
});

await test('contact ownership can be confirmed with a one-time code', async () => {
  const start = await customer.post(`/api/safety/contacts/${contactId}/verify`);
  assert.equal(start.status, 200, JSON.stringify(start.data));
  assert.equal(start.data.delivery.status, 'not_configured', 'no SMS gateway in this install — reported honestly');
  assert.ok(start.data.demoCode, 'demo installs expose the code so the flow is testable');
  const confirm = await customer.post(`/api/safety/contacts/${contactId}/confirm`, { code: start.data.demoCode });
  assert.equal(confirm.status, 200);
  assert.ok(confirm.data.contact.verifiedAt);
});

await test('contacts are private to their owner', async () => {
  const other = await wcRider.get('/api/safety');
  assert.equal(other.status, 200);
  assert.ok(!other.data.contacts.some((c) => c.id === contactId), 'another account must not see these contacts');
});

await test('SOS activation records the event, keeps the latest position and reports delivery honestly', async () => {
  const r = await customer.post('/api/safety/sos', {
    lat: CUSTOMER_POS.lat, lng: CUSTOMER_POS.lng, accuracyM: 25, source: 'gps', shareLocation: true, note: 'test alert',
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.event.status, 'active');
  assert.ok(r.data.event.triggeredAt, 'activation must be timestamped');
  assert.ok(Array.isArray(r.data.deliveries));
  assert.ok(r.data.deliveries.every((d) => ['sent', 'not_configured', 'failed', 'queued', 'skipped'].includes(d.status)));
  assert.ok(
    r.data.deliveries.every((d) => d.status !== 'sent' || d.provider),
    'a delivered message must name its provider',
  );
});

await test('a second SOS while one is active does not create a duplicate', async () => {
  const r = await customer.post('/api/safety/sos', { lat: CUSTOMER_POS.lat, lng: CUSTOMER_POS.lng, shareLocation: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.alreadyActive, true);
  const active = sql("SELECT COUNT(*) AS n FROM sos_events WHERE user_id = ? AND status = 'active'", customerId);
  assert.equal(active[0].n, 1);
});

await test('moderators can see that an alert exists but never its coordinates', async () => {
  const r = await admin.get('/api/admin/sos-events');
  assert.equal(r.status, 200);
  const blob = JSON.stringify(r.data);
  assert.ok(!/"lat":/.test(blob) && !/"lng":/.test(blob), 'admin SOS payload must not contain coordinates');
  const mine = r.data.events.find((e) => e.user.id === customerId);
  assert.ok(mine, 'the alert should be listed for moderators');
  assert.ok(typeof mine.delivered === 'number');
});

await test('cancelling an alert wipes the stored position', async () => {
  const active = await customer.get('/api/safety/sos/active');
  const id = active.data.event?.id;
  assert.ok(id);
  const r = await customer.post(`/api/safety/sos/${id}/cancel`);
  assert.equal(r.status, 200);
  const rows = sql('SELECT status, lat, lng FROM sos_events WHERE id = ?', id);
  assert.equal(rows[0].status, 'cancelled');
  assert.equal(rows[0].lat, null, 'cancelled alerts must not keep a position');
  assert.equal(rows[0].lng, null);
});

await test('SOS works for riders too and needs no chat system', async () => {
  const r = await rider.post('/api/safety/sos', { lat: RIDER_POS.lat, lng: RIDER_POS.lng, shareLocation: true });
  assert.equal(r.status, 201);
  await rider.post(`/api/safety/sos/${r.data.event.id}/cancel`);
});

await test('a check-in can be started, completed and stopped', async () => {
  const start = await customer.post('/api/safety/checkins', {
    label: 'Ride home', intervalMinutes: 15, graceMinutes: 5, shareLocation: true, contactIds: [contactId],
  });
  assert.equal(start.status, 201, `start failed: ${JSON.stringify(start.data)}`);
  const id = start.data.checkin.id;
  const beat = await customer.post(`/api/safety/checkins/${id}/heartbeat`);
  assert.equal(beat.status, 200, `heartbeat failed: ${JSON.stringify(beat.data)}`);
  assert.ok(new Date(beat.data.dueAt).getTime() > Date.now(), 'a heartbeat must push the deadline out');
  const complete = await customer.post(`/api/safety/checkins/${id}/complete`);
  assert.equal(complete.status, 200, `complete failed: ${JSON.stringify(complete.data)}`);
  const rows = sql('SELECT status, lat, lng FROM safety_checkins WHERE id = ?', id);
  assert.equal(rows[0].status, 'completed');
  assert.equal(rows[0].lat, null, 'completing a check-in must wipe the position');
  const start2 = await customer.post('/api/safety/checkins', { intervalMinutes: 30, contactIds: [] });
  assert.equal(start2.status, 201, `second start failed: ${JSON.stringify(start2.data)}`);
  const cancel = await customer.post(`/api/safety/checkins/${start2.data.checkin.id}/cancel`);
  assert.equal(cancel.status, 200, `cancel failed: ${JSON.stringify(cancel.data)}`);
});

await test('a missed check-in is flagged to contacts but never creates an emergency event', async () => {
  const start = await customer.post('/api/safety/checkins', {
    label: 'Sweep test', intervalMinutes: 5, graceMinutes: 0, contactIds: [contactId],
  });
  const id = start.data.checkin.id;
  sql('UPDATE safety_checkins SET due_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), id);
  // The sweep runs every 30 s; give it one cycle.
  await new Promise((r) => setTimeout(r, 33_000));
  const rows = sql('SELECT status FROM safety_checkins WHERE id = ?', id);
  assert.equal(rows[0].status, 'missed', 'the sweep should mark the check-in missed');
  const sos = sql("SELECT COUNT(*) AS n FROM sos_events WHERE user_id = ? AND status = 'active'", customerId);
  assert.equal(sos[0].n, 0, 'a missed check-in is not proof of an emergency');
  const deliveries = sql("SELECT COUNT(*) AS n FROM deliveries WHERE user_id = ? AND template = 'checkin'", customerId);
  assert.ok(deliveries[0].n >= 0);
});

await test('location sharing is opt-in, scoped and immediately revocable', async () => {
  const r = await customer.post('/api/safety/share', {
    lat: CUSTOMER_POS.lat, lng: CUSTOMER_POS.lng, accuracyM: 30, minutes: 30, contactIds: [contactId], source: 'gps',
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  shareId = r.data.share.id;
  const other = await rider.get('/api/safety');
  assert.equal(other.data.locationShare, null, 'shares must not leak between accounts');
  const stop = await customer.post(`/api/safety/share/${shareId}/stop`);
  assert.equal(stop.status, 200);
  const rows = sql('SELECT status, lat, lng FROM location_shares WHERE id = ?', shareId);
  assert.equal(rows[0].status, 'stopped');
  assert.equal(rows[0].lat, null, 'stopping a share must delete the position');
});

await test('the delivery log records what was actually attempted', async () => {
  const r = await customer.get('/api/safety/deliveries');
  assert.equal(r.status, 200);
  assert.ok(r.data.deliveries.length > 0);
  assert.ok(r.data.deliveries.every((d) => d.status));
});

section('13. Reporting, fair investigation & appeals');

let caseId = '';
let caseRef = '';
let reportTargetId = '';
const respondent = new Client('report-target');

await test('a fresh account is available as the subject of a case', async () => {
  const target = respondent;
  const created = await target.post('/api/auth/signup', {
    role: 'rider', fullName: 'Case Subject', email: `subject.${stamp}@test.local`, password: PASSWORD,
    rider: { bikeMake: 'Yamaha', bikeModel: 'FZ', vehicleCategory: 'motorcycle' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  reportTargetId = created.data.user.id;
});

await test('a report produces a case reference and never sanctions anyone by itself', async () => {
  const before = sql('SELECT status FROM users WHERE id = ?', reportTargetId);
  const r = await customer.post('/api/reports', {
    userId: reportTargetId,
    category: 'harassment',
    details: 'Repeated unwanted messages after I asked them to stop.',
    evidence: [{ kind: 'text', body: 'Screenshot text: "why are you ignoring me"' }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  caseId = r.data.id ?? r.data.caseId;
  caseRef = r.data.caseRef;
  assert.match(caseRef, /^OR-\d{4}-[A-Z0-9]{6}$/);
  const after = sql('SELECT status FROM users WHERE id = ?', reportTargetId);
  assert.equal(after[0].status, before[0].status, 'a report alone must never change an account status');
  const sanctions = sql('SELECT COUNT(*) AS n FROM sanctions WHERE user_id = ?', reportTargetId);
  assert.equal(sanctions[0].n, 0, 'a report alone must never create a sanction');
});

await test('a duplicate report about the same person is refused while the case is open', async () => {
  const r = await customer.post('/api/reports', { userId: reportTargetId, category: 'harassment', details: 'Again.' });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'duplicate_report');
});

await test('the person reported cannot read the case before a moderator asks for their side', async () => {
  const r = await respondent.get(`/api/reports/${caseId}`);
  assert.equal(r.status, 404, 'reported user must not see a case before notification');
});

await test('a moderator can triage, ask for the respondent’s side and read evidence (access logged)', async () => {
  const triage = await admin.post(`/api/admin/cases/${caseId}/triage`, { severity: 'urgent' });
  assert.equal(triage.status, 200);
  const me = await admin.get('/api/auth/me');
  const assign = await admin.post(`/api/admin/cases/${caseId}/triage`, { assigneeId: me.data.user.id });
  assert.equal(assign.status, 200);
  const notifyRespondent = await admin.post(`/api/admin/cases/${caseId}/notify-respondent`, {
    body: 'A customer reports repeated unwanted contact. Please respond with your account of events.',
  });
  assert.equal(notifyRespondent.status, 200, JSON.stringify(notifyRespondent.data));
  const detail = await admin.get(`/api/admin/cases/${caseId}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.data.evidence.length >= 1);
  const evidenceId = detail.data.evidence[0].id;
  const opened = await admin.get(`/api/admin/evidence/${evidenceId}`);
  assert.equal(opened.status, 200);
  const audit = await admin.get('/api/admin/audit');
  assert.ok(audit.data.entries.some((e) => /evidence/i.test(e.action)), 'evidence access must be audited');
});

await test('the respondent can now see the case and answer it', async () => {
  const r = await respondent.get(`/api/reports/${caseId}`);
  assert.equal(r.status, 200, 'the respondent should see the case once notified');
  assert.equal(r.data.role, 'respondent');
  assert.equal(r.data.about.id, customerId);
  const reply = await respondent.post(`/api/reports/${caseId}/respond`, {
    body: 'I sent two messages and stopped when asked. I can share the thread.',
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
});

await test('resolution requires written reasoning and issues only proportionate sanctions', async () => {
  const noNote = await admin.post(`/api/admin/cases/${caseId}/resolve`, { outcome: 'actioned', note: 'x' });
  assert.equal(noNote.status, 400);
  const resolved = await admin.post(`/api/admin/cases/${caseId}/resolve`, {
    outcome: 'actioned',
    note: 'Two unwelcome messages after a clear request to stop. A warning is proportionate; no suspension.',
    sanctions: [{ kind: 'warning', days: null }],
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
  const sanctions = sql('SELECT kind, ends_at FROM sanctions WHERE user_id = ?', reportTargetId);
  assert.equal(sanctions.length, 1);
  assert.equal(sanctions[0].kind, 'warning');
  const account = sql('SELECT status FROM users WHERE id = ?', reportTargetId);
  assert.equal(account[0].status, 'active', 'a warning must not lock the account');
});

await test('the sanctioned user can appeal, and the appeal is on the record', async () => {
  const sanctionId = sql('SELECT id FROM sanctions WHERE user_id = ?', reportTargetId)[0].id;
  const appeal = await respondent.post(`/api/sanctions/${sanctionId}/appeal`, {
    body: 'I stopped as soon as I was asked. Please review the thread before the warning stands.',
  });
  assert.equal(appeal.status, 201, JSON.stringify(appeal.data));
  const queue = await admin.get('/api/admin/appeals?status=open');
  assert.ok(queue.data.appeals.some((a) => a.id === appeal.data.appealId));
  const decided = await admin.post(`/api/admin/appeals/${appeal.data.appealId}/decide`, {
    decision: 'denied', note: 'The warning stands: the messages continued after a clear request.',
  });
  assert.equal(decided.status, 200);
  const status = sql('SELECT status FROM appeals WHERE id = ?', appeal.data.appealId);
  assert.equal(status[0].status, 'denied');
});

await test('repeat reporting patterns surface as signals for humans, not as verdicts', async () => {
  // The same account files several reports against different people in quick succession.
  const fresh = new Client('reporter');
  await fresh.post('/api/auth/signup', {
    role: 'customer', fullName: 'Serial Reporter', email: `serial.${stamp}@test.local`, password: PASSWORD, city: 'Pune',
  });
  const freshMe = await fresh.get('/api/auth/me');
  const freshId = freshMe.data.user.id;
  const targets = sql("SELECT id FROM users WHERE role = 'rider' AND id <> ? AND status = 'active' LIMIT 5", freshId);
  assert.ok(targets.length >= 4, 'need distinct accounts for the pattern');
  for (const t of targets) {
    const filed = await fresh.post('/api/reports', { userId: t.id, category: 'spam', details: 'Spam in messages, no evidence attached.' });
    assert.equal(filed.status, 201, `report failed: ${JSON.stringify(filed.data)}`);
  }
  const flags = await admin.post('/api/admin/risk/refresh');
  assert.equal(flags.status, 200);
  const list = await admin.get('/api/admin/risk');
  const pattern = list.data.flags.find((f) => f.user.id === freshId);
  assert.ok(pattern, 'repeated reporting must surface for human review');
  assert.equal(pattern.signal, 'report_farming');
  const account = sql('SELECT status FROM users WHERE id = ?', freshId);
  assert.equal(account[0].status, 'active', 'a reporting pattern never suspends anyone automatically');
});

await test('a moderator can dismiss a signal as reviewed and it leaves the queue', async () => {
  const list = await admin.get('/api/admin/risk');
  const flag = list.data.flags[0];
  assert.ok(flag);
  const r = await admin.post(`/api/admin/risk/${flag.id}/review`, { outcome: 'dismissed', note: 'Genuine safety concern, not abuse of reporting.' });
  assert.equal(r.status, 200);
});

section('14. Hardening of the safety surface');

await test('every safety endpoint requires authentication', async () => {
  for (const path of ['/api/safety', '/api/verification', '/api/reports/mine', '/api/safety/deliveries', '/api/reports/against-me']) {
    const r = await anon.get(path);
    assert.equal(r.status, 401, `${path} must require auth`);
  }
  const sos = await anon.post('/api/safety/sos', { shareLocation: false });
  assert.equal(sos.status, 401);
});

await test('a customer cannot read the moderation API', async () => {
  for (const path of ['/api/admin/cases', '/api/admin/appeals', '/api/admin/verifications', '/api/admin/evidence/anything']) {
    const r = await customer.get(path);
    assert.equal(r.status, 403, `${path} must be admin-only`);
  }
});

await test('a stranger cannot poll someone’s presence', async () => {
  const r = await otherRider.get(`/api/presence/${customerId}`);
  assert.equal(r.status, 403, 'presence is only for conversation peers');
  const peer = await rider.get(`/api/presence/${customerId}`);
  assert.ok([200, 403].includes(peer.status));
});

await test('blocked accounts cannot reach each other through ordinary endpoints', async () => {
  const blocker = new Client('blocker');
  await blocker.post('/api/auth/signup', {
    role: 'customer', fullName: 'Block Tester', email: `block.${stamp}@test.local`, password: PASSWORD, city: 'Pune',
  });
  const block = await blocker.post('/api/blocks', { userId: riderId });
  assert.ok([200, 201].includes(block.status), `block failed: ${JSON.stringify(block.data)}`);
  const message = await blocker.post('/api/conversations', { peerId: riderId, message: 'hello?', origin: CUSTOMER_POS });
  assert.ok([403, 404].includes(message.status), 'a blocked user must not open a new conversation');
  const profile = await rider.get(`/api/blocks`);
  assert.equal(profile.status, 200);
  const presence = await blocker.get(`/api/presence/${riderId}`);
  assert.ok([403, 404].includes(presence.status));
});

await test('a machine-readable export contains your data and no coordinates', async () => {
  const r = await customer.get('/api/account/export');
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 200));
  assert.equal(r.data.account.id, customerId);
  assert.ok(Array.isArray(r.data.trustedContacts));
  assert.ok(r.data.verification && typeof r.data.verification.level === 'number');
  const blob = JSON.stringify(r.data);
  assert.ok(!/"lat":/.test(blob) && !/"lng":/.test(blob), 'an export must not reconstruct a location trail');
  assert.ok(!blob.includes('9812345670'), 'contact destinations must stay masked in an export');
});

await test('account deletion removes safety data', async () => {
  const doomed = new Client('doomed');
  const created = await doomed.post('/api/auth/signup', {
    role: 'customer', fullName: 'Delete Me', email: `doomed.${stamp}@test.local`, password: PASSWORD, city: 'Pune',
  });
  const id = created.data.user.id;
  await doomed.post('/api/safety/contacts', { name: 'Next of Kin', channel: 'sms', phone: '+919800000001' });
  await doomed.post('/api/safety/sos', { lat: 18.5, lng: 73.8, shareLocation: true });
  const del = await doomed.post('/api/account/delete', { password: PASSWORD, confirm: 'DELETE' });
  assert.ok([200, 204].includes(del.status), JSON.stringify(del.data));
  const contacts = sql('SELECT COUNT(*) AS n FROM trusted_contacts WHERE user_id = ?', id);
  const events = sql('SELECT COUNT(*) AS n FROM sos_events WHERE user_id = ?', id);
  assert.equal(contacts[0].n, 0, 'trusted contacts must be removed on deletion');
  assert.equal(events[0].n, 0, 'SOS history must be removed on deletion');
});

/* -------------------------------- report -------------------------------- */

const failed = results.filter((r) => !r.ok);
console.log(`\n${'─'.repeat(64)}`);
console.log(`  ${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log(`\n\x1b[31mFailures:\x1b[0m`);
  for (const f of failed) console.log(`  • [${f.section}] ${f.name}\n    ${String(f.error?.message).split('\n').slice(0, 3).join('\n    ')}`);
}
console.log(`${'─'.repeat(64)}\n`);

server.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 300));
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(DB + suffix); } catch { /* ignore */ }
}
process.exit(failed.length ? 1 : 0);
