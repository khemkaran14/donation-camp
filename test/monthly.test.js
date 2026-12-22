const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const sent = [];
const nm = require.resolve('nodemailer');
require.cache[nm] = { id: nm, filename: nm, loaded: true, exports: { createTransport: () => ({ sendMail: async (m) => { sent.push(m); return {}; } }) } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seva-m-'));
Object.assign(process.env, {
  DATA_DIR: dir, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'secret', RAZORPAY_WEBHOOK_SECRET: 'whsec',
  ADMIN_KEY: 'adminkey', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', ADMIN_EMAIL: 'owner@test', RECEIPT_SECRET: 'r',
});
const { server } = require('../server');
let base;
const realFetch = global.fetch;
const rzpCalls = [];
// Fake Razorpay API
global.fetch = async (url, opts) => {
  const body = opts.body ? JSON.parse(opts.body) : null;
  rzpCalls.push({ url, body });
  const ok = (x) => new Response(JSON.stringify(x), { status: 200 });
  if (url.endsWith('/v1/plans')) return ok({ id: 'plan_' + body.item.amount });
  if (url.endsWith('/v1/subscriptions')) return ok({ id: 'sub_M1', plan_id: body.plan_id, status: 'created' });
  if (url.endsWith('/v1/subscriptions/sub_M1/cancel')) return ok({ id: 'sub_M1', status: 'cancelled' });
  return new Response('{}', { status: 404 });
};
before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); global.fetch = realFetch; });
const call = (p, opts) => realFetch(base + p, opts);
const post = (p, body, headers = {}) => call(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const hook = (event) => { const raw = JSON.stringify(event); return post('/api/webhook', raw, { 'x-razorpay-signature': crypto.createHmac('sha256', 'whsec').update(raw).digest('hex') }); };
const pathOf = (u) => { const x = new URL(u, 'http://x'); return x.pathname + x.search; };
let first;

test('page offers one-time and monthly giving', async () => {
  const html = await (await call('/')).text();
  assert.ok(html.includes('data-freq="monthly"'));
  for (const a of ['₹250', '₹2,500']) assert.ok(html.includes(a), a);
});

test('monthly needs a valid amount and an email', async () => {
  assert.equal((await post('/api/monthly', { amount: 20, email: 'a@b.co' })).status, 400);
  assert.equal((await post('/api/monthly', { amount: 20000, email: 'a@b.co' })).status, 400);
  assert.equal((await post('/api/monthly', { amount: 500, email: '' })).status, 400);
});

test('sign up: plan and subscription are created, first gift gets a receipt', async () => {
  const r = await (await post('/api/monthly', { amount: 500, name: 'Meera', email: 'meera@example.com', phone: '9876543210' })).json();
  assert.equal(r.subscriptionId, 'sub_M1');
  assert.equal(rzpCalls.find((c) => c.url.endsWith('/plans')).body.item.amount, 50000);
  assert.equal(rzpCalls.find((c) => c.url.endsWith('/plans')).body.period, 'monthly');
  assert.equal(rzpCalls.find((c) => c.url.endsWith('/subscriptions')).body.plan_id, 'plan_50000');

  // the same amount reuses the saved plan
  await post('/api/monthly', { amount: 500, email: 'x@example.com' });
  assert.equal(rzpCalls.filter((c) => c.url.endsWith('/plans')).length, 1);

  assert.equal((await post('/api/verify-monthly', { razorpay_subscription_id: 'sub_M1', razorpay_payment_id: 'pay_F1', razorpay_signature: 'bad' })).status, 400);
  const sig = crypto.createHmac('sha256', 'secret').update('pay_F1|sub_M1').digest('hex');
  first = await (await post('/api/verify-monthly', { razorpay_subscription_id: 'sub_M1', razorpay_payment_id: 'pay_F1', razorpay_signature: sig })).json();
  assert.equal(first.monthly, true);
  assert.equal(first.amount, 500);
  assert.match(first.receiptNo, /0001$/);
  assert.match(first.manageUrl, /\/monthly\/sub_M1\?t=/);

  const html = await (await call(pathOf(first.receiptUrl))).text();
  assert.ok(html.includes('Monthly donation for shelter'));
  assert.ok(html.includes('Manage or stop your monthly donation'));
  const pdf = await call(pathOf(first.receiptPdf));
  assert.equal(pdf.status, 200);

  await new Promise((r) => setTimeout(r, 50));
  const mail = sent.find((m) => m.to === 'meera@example.com');
  assert.match(mail.subject, /this month's gift/);
  assert.ok(mail.text.includes('/monthly/sub_M1?t='));
});

test('each month the webhook adds a receipt; the first charge is not counted twice', async () => {
  const charged = (pid) => ({ event: 'subscription.charged', payload: { subscription: { entity: { id: 'sub_M1', status: 'active' } }, payment: { entity: { id: pid, amount: 50000, order_id: 'order_from_rzp_' + pid } } } });
  await hook(charged('pay_F1')); // same as the sign-up payment
  await hook(charged('pay_F2')); // next month
  const rows = JSON.parse(fs.readFileSync(path.join(dir, 'donations.json')));
  assert.deepEqual(rows.filter((x) => x.subscriptionId === 'sub_M1').map((x) => x.paymentId), ['pay_F1', 'pay_F2']);
  assert.match(rows.find((x) => x.paymentId === 'pay_F2').receiptNo, /0002$/);
  const subs = JSON.parse(fs.readFileSync(path.join(dir, 'subscriptions.json')));
  const s = subs.find((x) => x.subscriptionId === 'sub_M1');
  assert.equal(s.chargedCount, 2);
  assert.equal(s.status, 'active');
  const admin = await (await call('/admin?key=adminkey')).text();
  assert.ok(admin.includes('Monthly friends'));
  assert.ok(admin.includes('1</b> monthly friends'));
});

test('donor can stop monthly giving from their link; wrong link is refused', async () => {
  assert.equal((await call('/monthly/sub_M1?t=wrong')).status, 404);
  const page = await (await call(pathOf(first.manageUrl))).text();
  assert.ok(page.includes('₹500 every month'));
  assert.ok(page.includes('Stop monthly donation'));
  const t = new URL(first.manageUrl).searchParams.get('t');
  const r = await call('/monthly/sub_M1', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 't=' + t });
  const html = await r.text();
  assert.ok(html.includes('has been stopped'));
  assert.ok(rzpCalls.some((c) => c.url.endsWith('/subscriptions/sub_M1/cancel') && c.body.cancel_at_cycle_end === 0));
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'subscriptions.json'))).find((x) => x.subscriptionId === 'sub_M1');
  assert.equal(s.status, 'cancelled');
});
