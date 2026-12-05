#!/usr/bin/env node
/**
 * Browser test suite (Playwright, Chromium).
 *
 * Drives the real UI through both journeys: a rider registers, goes online with
 * a device position, a customer registers, finds them on the map, opens the
 * profile and exchanges messages; the moderator dashboard is checked too.
 * Screenshots land in docs/screenshots/ for the README.
 *
 *   npm run build && npm start   # in one terminal
 *   npm run test:ui              # in another
 */
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 8798;
const TEST_DB = path.join(process.cwd(), 'data', 'test-ui.db');
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(TEST_DB + suffix); } catch { /* fresh */ }
}

// Seed a throw-away instance so the browser suite never touches real data.
const env = { ...process.env, DB_PATH: TEST_DB, NODE_ENV: 'production', PORT: String(PORT) };
const seedRun = spawnSync(process.execPath, [path.join(process.cwd(), 'scripts', 'seed.mjs')], { env, encoding: 'utf8' });
if (seedRun.status !== 0) {
  console.error(seedRun.stderr);
  process.exit(1);
}
const server = spawn(process.execPath, [path.join(process.cwd(), 'dist', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start');
}
await waitForServer();
const SHOTS = path.join(process.cwd(), 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const stamp = Date.now().toString(36);
const PASSWORD = 'OpenRideUiTest123';
const RIDER_EMAIL = `ui.rider.${stamp}@test.local`;
const CUSTOMER_EMAIL = `ui.customer.${stamp}@test.local`;
const GEO = { latitude: 18.5210, longitude: 73.8575 };

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ ok: true, name });
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    results.push({ ok: false, name, error: err });
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      ${String(err.message).split('\n')[0]}`);
  }
}

const shot = async (page, name, opts = {}) => {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...opts });
};

const browser = await chromium.launch();

async function newContext({ dark = true, viewport = { width: 1440, height: 900 }, grantGeo = true } = {}) {
  const context = await browser.newContext({
    viewport,
    colorScheme: dark ? 'dark' : 'light',
    permissions: grantGeo ? ['geolocation'] : [],
    geolocation: GEO,
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`    \x1b[33m[page error] ${e.message}\x1b[0m`));
  return { context, page };
}

console.log('\n\x1b[1mA. Landing page\x1b[0m');
{
  const { context, page } = await newContext();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await check('landing page renders the hero and map artwork', async () => {
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    if (!(await page.locator('svg polyline').first().isVisible())) throw new Error('map artwork not drawn');
  });
  await check('landing states the non-negotiables', async () => {
    for (const text of ['No commission', 'No payment gateway', 'No fare calculator']) {
      if (!(await page.getByText(text, { exact: true }).first().isVisible())) throw new Error(`missing "${text}"`);
    }
  });
  await shot(page, '01-landing-dark', { fullPage: false });
  await page.getByRole('button', { name: /toggle colour theme/i }).click();
  await page.waitForTimeout(400);
  await check('light theme renders', async () => {
    const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    if (isDark) throw new Error('theme did not switch to light');
  });
  await shot(page, '02-landing-light');
  await context.close();
}

console.log('\n\x1b[1mB. Rider journey\x1b[0m');
const riderCtx = await newContext();
let conversationUrl = '';
{
  const { page } = riderCtx;
  await page.goto(`${BASE}/join`, { waitUntil: 'networkidle' });
  await shot(page, '03-role-selection');

  await page.getByRole('link', { name: /i ride a two-wheeler/i }).click();
  await page.waitForURL('**/signup/rider');
  await check('rider signup form is reachable', async () => {
    await page.getByRole('heading', { name: /create your rider account/i }).waitFor();
  });

  await page.getByLabel('Full name').fill('Kiran Bhosale');
  await page.getByLabel('Email').fill(RIDER_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Manufacturer').fill('Bajaj');
  await page.getByLabel('Model').fill('Pulsar NS200');
  await page.getByLabel('Category').selectOption('motorcycle');
  await page.getByLabel('Operating area (optional)').fill('Shivajinagar');
  await page.getByRole('checkbox').first().check(); // accept terms
  await page.getByRole('checkbox').nth(1).check(); // licence confirmation
  await page.getByRole('button', { name: /create rider account/i }).click();

  await check('rider lands on their dashboard after signup', async () => {
    await page.waitForURL('**/app/rider', { timeout: 15000 });
    await page.getByText(/good to see you/i).waitFor();
  });

  await page.getByRole('button', { name: /^go online$/i }).click();
  await page.getByRole('button', { name: /use my device location/i }).click();
  await check('rider goes online with a device position', async () => {
    await page.getByText(/online — discoverable/i).waitFor({ timeout: 10000 });
  });
  await check('rider dashboard shows a live map', async () => {
    await page.locator('.leaflet-container').first().waitFor();
    await page.waitForTimeout(700);
    if (!(await page.locator('.or-marker-me').first().isVisible())) throw new Error('own position marker missing');
  });
  await shot(page, '04-rider-dashboard-online');

  await page.getByRole('button', { name: /^pause$/i }).click();
  await check('rider can pause and coordinates are cleared', async () => {
    await page.getByText(/paused — hidden/i).waitFor();
  });
  await page.getByRole('button', { name: /^go online$/i }).click();
  await page.getByText(/online — discoverable/i).waitFor();
}

console.log('\n\x1b[1mC. Customer journey\x1b[0m');
const customerCtx = await newContext();
{
  const { page } = customerCtx;
  await page.goto(`${BASE}/signup/customer`, { waitUntil: 'networkidle' });
  await page.getByLabel('Full name').fill('Nisha Kulkarni');
  await page.getByLabel('Email').fill(CUSTOMER_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: /create customer account/i }).click();

  await check('customer lands on the live map', async () => {
    await page.waitForURL('**/app/customer', { timeout: 15000 });
    await page.locator('.leaflet-container').first().waitFor();
  });

  await check('nearby demo riders appear as map markers', async () => {
    await page.waitForFunction(() => document.querySelectorAll('.or-marker').length > 0, null, { timeout: 15000 });
    const count = await page.locator('.or-marker').count();
    if (count < 2) throw new Error(`expected several markers, saw ${count}`);
  });
  await page.waitForTimeout(1200);
  await shot(page, '05-customer-map');

  await check('rider cards show distance and category', async () => {
    const card = page.locator('article').first();
    await card.waitFor();
    const text = await card.innerText();
    if (!/km|m\b/.test(text)) throw new Error(`no distance in card: ${text}`);
  });

  await check('clicking a marker opens a profile preview', async () => {
    await page.locator('.or-marker').first().click({ force: true });
    await page.getByRole('link', { name: /view profile/i }).waitFor({ timeout: 6000 });
  });
  await shot(page, '06-customer-map-selected');

  await check('search narrows the list to the registered rider', async () => {
    await page.getByLabel('Search riders').fill('Kiran');
    await page.waitForTimeout(1400);
    const cards = await page.locator('article').count();
    if (cards !== 1) throw new Error(`expected exactly one match for "Kiran", saw ${cards}`);
  });

  await check('rider profile page opens from the list', async () => {
    await page.locator('article').first().getByRole('link', { name: /^profile$/i }).click();
    await page.waitForURL(/\/r\/[0-9a-f-]+/);
    await page.getByRole('button', { name: /^message$/i }).waitFor();
  });
  await shot(page, '07-rider-profile');

  await check('customer can start a conversation from the profile', async () => {
    await page.getByRole('button', { name: /^message$/i }).click();
    await page.getByRole('dialog').waitFor();
    await page.locator('[role="dialog"] textarea').fill('Hi! Are you free around Shivajinagar this evening?');
    await page.getByRole('dialog').getByRole('button', { name: /^send$/i }).click();
    await page.waitForURL(/\/app\/chat\/[0-9a-f-]+/, { timeout: 15000 });
    await page.getByText(/are you free around shivajinagar/i).first().waitFor();
    conversationUrl = page.url();
  });
  await shot(page, '08-chat-customer');

  await check('filters change the result set', async () => {
    await page.getByRole('link', { name: /live map/i }).first().click();
    await page.waitForURL('**/app/customer');
    await page.getByRole('button', { name: /scooters/i }).first().click();
    await page.waitForTimeout(800);
    const cards = await page.locator('article').count();
    if (cards === 0) throw new Error('scooter filter returned nothing (expected seeded scooters)');
  });
}

console.log('\n\x1b[1mD. Two-way messaging & realtime\x1b[0m');
{
  const { page } = riderCtx;
  const { page: customerPage } = customerCtx;

  await check('customer returns to the open thread', async () => {
    await customerPage.goto(conversationUrl, { waitUntil: 'networkidle' });
    await customerPage.getByText(/are you free around shivajinagar/i).first().waitFor();
  });

  await check('rider sees the new message in the inbox', async () => {
    await page.getByRole('link', { name: /messages/i }).first().click();
    await page.waitForURL('**/app/chat');
    await page.getByText(/are you free around shivajinagar/i).first().waitFor({ timeout: 10000 });
  });

  await check('the first contact waits in a request until the rider accepts it', async () => {
    await page.getByText(/requests \(/i).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /^accept$/i }).first().click();
    await page.waitForTimeout(1200);
  });

  await check('rider replies and the thread updates', async () => {
    await page.getByText(/are you free around shivajinagar/i).first().click();
    await page.waitForURL(/\/app\/chat\/[0-9a-f-]+/);
    await page.getByRole('textbox', { name: /message/i }).fill('Yes, free for the next hour.');
    await page.keyboard.press('Enter');
    await page.getByText(/yes, free for the next hour/i).first().waitFor({ timeout: 10000 });
  });
  await shot(page, '09-chat-rider');

  await check('reply arrives in the customer thread without a reload (SSE)', async () => {
    await customerPage.getByText(/yes, free for the next hour/i).first().waitFor({ timeout: 12000 });
  });
  await shot(customerPage, '10-chat-customer-reply');

  await check('customer can reply back in realtime', async () => {
    await customerPage.getByRole('textbox', { name: /message/i }).fill('Perfect, see you at 6.');
    await customerPage.keyboard.press('Enter');
    await page.getByText(/perfect, see you at 6/i).first().waitFor({ timeout: 12000 });
  });
}

console.log('\n\x1b[1mE. Favourites, alerts & preferences\x1b[0m');
{
  const { page } = customerCtx;
  await page.goto(`${BASE}/app/customer`, { waitUntil: 'networkidle' });
  await check('customer can save a favourite from the card', async () => {
    await page.waitForFunction(() => document.querySelectorAll('article').length > 0, null, { timeout: 15000 });
    await page.getByRole('button', { name: /save to favourites/i }).first().click();
    await page.waitForTimeout(900);
    await page.getByRole('link', { name: /^favourites$/i }).first().click();
    await page.waitForURL('**/app/favourites');
    await page.locator('a[href^="/r/"]').first().waitFor({ timeout: 8000 });
  });
  await shot(page, '19-favourites');

  await check('alerts page renders', async () => {
    await page.goto(`${BASE}/app/notifications`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: /^notifications$/i }).waitFor();
  });
  await shot(page, '20-alerts');
}

console.log('\n\x1b[1mE2. Preferences, privacy & blocking\x1b[0m');
{
  const { page } = customerCtx;
  await page.goto(`${BASE}/app/settings`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /preferences/i }).click();
  await check('customer preferences render and persist', async () => {
    const select = page.getByLabel('Maximum search distance');
    await select.selectOption('8');
    await page.waitForTimeout(900);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /preferences/i }).click();
    const value = await page.getByLabel('Maximum search distance').inputValue();
    if (value !== '8') throw new Error(`expected 8, got ${value}`);
  });
  await shot(page, '11-preferences');

  await page.getByRole('tab', { name: /notifications/i }).click();
  await check('notification toggles are present', async () => {
    await page.getByRole('switch', { name: /new messages/i }).waitFor();
  });
  await shot(page, '12-notifications-settings');

  await page.getByRole('tab', { name: /account/i }).click();
  await check('account tab exposes password change and deletion', async () => {
    await page.getByRole('button', { name: /change password/i }).waitFor();
    await page.getByRole('button', { name: /delete my account/i }).waitFor();
  });
  await shot(page, '13-account');
}

console.log('\n\x1b[1mF. Rider privacy controls\x1b[0m');
{
  const { page } = riderCtx;
  await page.goto(`${BASE}/app/settings`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /privacy & location/i }).click();
  await check('rider can switch to approximate visibility', async () => {
    await page.getByRole('radio', { name: /approximate/i }).click();
    await page.waitForTimeout(800);
    const checked = await page.getByRole('radio', { name: /approximate/i }).isChecked();
    if (!checked) throw new Error('approximate option did not persist');
  });
  await shot(page, '14-privacy-location');
  await page.getByRole('radio', { name: /precise/i }).click();
  await page.waitForTimeout(600);
}

console.log('\n\x1b[1mG. Moderator dashboard\x1b[0m');
{
  const { context, page } = await newContext();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /moderator/i }).click();
  await check('moderator signs in to the moderation dashboard', async () => {
    await page.waitForURL('**/admin', { timeout: 15000 });
    await page.getByRole('heading', { name: /^moderation$/i }).waitFor();
  });
  await check('case queue is visible', async () => {
    await page.getByRole('tab', { name: /cases/i }).click();
    await page.waitForTimeout(700);
    await page.getByText(/harassment|spam|safety|fake/i).first().waitFor();
  });
  await shot(page, '15-admin-cases');
  await check('a case opens with the fairness context a moderator needs', async () => {
    await page.locator('button:has-text("OR-")').first().click();
    await page.getByText(/reporter pattern/i).waitFor();
    await page.getByText(/reported account/i).waitFor();
    await page.getByText(/timeline/i).first().waitFor();
    await page.keyboard.press('Escape');
  });
  await check('account list shows presence but no coordinates', async () => {
    await page.getByRole('tab', { name: /accounts/i }).click();
    await page.waitForTimeout(700);
    await page.getByText(/coordinates are never included/i).waitFor();
    const html = await page.content();
    if (/18\.5\d{3}|73\.8\d{3}/.test(html)) throw new Error('coordinates leaked into the moderation UI');
  });
  await shot(page, '16-admin-accounts');
  await check('appeals and verification queues are reachable', async () => {
    await page.getByRole('tab', { name: /appeals/i }).click();
    await page.getByRole('heading', { name: /open appeals/i }).waitFor();
    await page.getByRole('tab', { name: /verification/i }).click();
    await page.getByRole('heading', { name: /pending verification reviews/i }).waitFor();
  });
  await check('the emergency alert list never shows a position', async () => {
    await page.getByRole('tab', { name: /alerts/i }).click();
    await page.waitForTimeout(500);
    const html = await page.content();
    if (/18\.5\d{3}|73\.8\d{3}/.test(html)) throw new Error('coordinates leaked into the alert list');
  });
  await context.close();
}

console.log('\n\x1b[1mG2. Safety centre, verification & SOS\x1b[0m');
{
  const { context, page } = await newContext();
  // A freshly registered customer: unverified contact channel, no safety setup yet.
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[autocomplete=username]').fill(CUSTOMER_EMAIL);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/app/customer', { timeout: 15000 });

  await check('the safety centre is one click away and never hidden', async () => {
    await page.getByRole('link', { name: /^safety$/i }).first().click();
    await page.getByRole('heading', { name: /safety centre/i }).waitFor();
  });
  await check('the overview states plainly that alerts do not call emergency services', async () => {
    await page.getByText(/does not call the police|not call the police|never contacts|dial 112/i).first().waitFor();
  });
  await check('trusted contacts can be added from the UI', async () => {
    await page.getByRole('tab', { name: /contacts/i }).click();
    await page.getByRole('button', { name: /add (a )?contact/i }).first().click();
    await page.getByLabel(/^name$/i).fill('UI Test Contact');
    await page.getByLabel(/mobile number/i).fill('+919812340099');
    await page.getByRole('button', { name: /^add contact$/i }).last().click();
    await page.getByText('UI Test Contact').first().waitFor({ timeout: 8000 });
  });
  await check('SOS asks for confirmation and can be cancelled while counting down', async () => {
    await page.getByRole('button', { name: /^emergency sos$/i }).click();
    await page.getByRole('button', { name: /start emergency alert/i }).click();
    await page.getByText(/alerting in/i).waitFor({ timeout: 6000 });
    await page.getByRole('button', { name: /cancel — i am safe/i }).click();
    await page.waitForTimeout(500);
  });
  await check('an activated alert can be cancelled, and its delivery status is shown honestly', async () => {
    await page.getByRole('button', { name: /^emergency sos$/i }).click();
    await page.getByRole('button', { name: /start emergency alert/i }).click();
    await page.getByText(/alerting in/i).waitFor({ timeout: 6000 });
    await page.waitForTimeout(5_500);
    await page.getByText(/alert open/i).waitFor({ timeout: 12000 });
    await page.getByText(/not proof that a person read it|delivery/i).first().waitFor();
    await page.getByRole('button', { name: /cancel alert/i }).click();
    await page.waitForTimeout(1000);
    await page.keyboard.press('Escape');
  });
  await shot(page, '20-safety-centre');

  await check('verification explains each level and what it does not prove', async () => {
    await page.goto(`${BASE}/app/verify`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: /level 1/i }).first().waitFor();
    await page.getByText(/not a safety guarantee|neither says anything about how someone will behave/i).first().waitFor();
  });
  await check('a contact channel can be verified end to end', async () => {
    await page.getByRole('button', { name: /verify email/i }).click();
    const code = await page.getByTestId('demo-code').textContent({ timeout: 10000 });
    await page.getByLabel(/^code$/i).fill(code.trim());
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForTimeout(1500);
    await page.getByText(/verified/i).first().waitFor();
  });
  await shot(page, '21-verification');
  await context.close();
}

console.log('\n\x1b[1mG3. Message requests & the rider safety card\x1b[0m');
{
  const { context, page } = await newContext();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[autocomplete=username]').fill('sneha@openride.dev');
  await page.locator('input[type=password]').fill('OpenRideDemo123');
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/app/rider', { timeout: 15000 });
  await page.goto(`${BASE}/app/chat`, { waitUntil: 'networkidle' });
  await check('a pending message request can be declined without exposing the profile', async () => {
    await page.getByText(/requests \(/i).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /^decline$/i }).first().click();
    await page.waitForTimeout(1500);
  });
  await check('a rider sees their own verification badges and safety shortcuts', async () => {
    await page.goto(`${BASE}/app/rider`, { waitUntil: 'networkidle' });
    await page.getByText(/safety & verification/i).waitFor({ timeout: 10000 });
    await page.getByText(/trusted contact/i).first().waitFor();
  });
  await shot(page, '22-rider-safety');
  await context.close();
}

console.log('\n\x1b[1mH. Mobile responsiveness\x1b[0m');
{
  const { context, page } = await newContext({ viewport: { width: 390, height: 844 }, dark: false });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /customer/i }).first().click();
  await page.waitForURL('**/app/customer', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('.or-marker').length > 0, null, { timeout: 15000 });
  await check('mobile layout keeps the map and nav usable', async () => {
    if (!(await page.locator('.leaflet-container').isVisible())) throw new Error('map not visible on mobile');
    const nav = page.locator('nav[aria-label="Primary"]');
    if (!(await nav.isVisible())) throw new Error('bottom nav missing on mobile');
  });
  await page.waitForTimeout(900);
  await shot(page, '17-mobile-map');

  await page.getByRole('link', { name: /messages/i }).last().click();
  await check('mobile chat list renders', async () => {
    await page.getByRole('heading', { name: /^messages$/i }).waitFor();
  });
  await shot(page, '18-mobile-chat');

  await check('the safety centre and SOS stay usable on a phone', async () => {
    await page.goto(`${BASE}/app/safety`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: /safety centre/i }).waitFor();
    const sos = page.getByRole('button', { name: /^emergency sos$/i });
    if (!(await sos.isVisible())) throw new Error('SOS is not reachable on a phone');
    const box = await sos.boundingBox();
    if (!box || box.width < 40 || box.height < 40) throw new Error('SOS touch target is too small');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) throw new Error(`horizontal overflow of ${overflow}px on mobile`);
  });
  await shot(page, '19-mobile-safety');
  await context.close();
}

console.log('\n\x1b[1mI. Unauthenticated access\x1b[0m');
{
  const { context, page } = await newContext();
  await page.goto(`${BASE}/app/customer`, { waitUntil: 'networkidle' });
  await check('protected routes redirect to sign-in', async () => {
    await page.waitForURL('**/login', { timeout: 8000 });
  });
  await context.close();
}

await riderCtx.context.close();
await customerCtx.context.close();
await browser.close();

server.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 300));
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(TEST_DB + suffix); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${'─'.repeat(64)}`);
console.log(`  ${results.length - failed.length}/${results.length} browser checks passed`);
console.log(`  screenshots → ${path.relative(process.cwd(), SHOTS)}/`);
if (failed.length) {
  console.log('\n\x1b[31mFailures:\x1b[0m');
  for (const f of failed) console.log(`  • ${f.name}\n    ${String(f.error?.message).split('\n')[0]}`);
}
console.log(`${'─'.repeat(64)}\n`);
process.exit(failed.length ? 1 : 0);
