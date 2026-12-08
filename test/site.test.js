const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seva-'));
Object.assign(process.env, {
  DATA_DIR: dir, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'secret', RAZORPAY_WEBHOOK_SECRET: 'whsec',
  ADMIN_KEY: 'adminkey', VIDEO_1: 'https://www.youtube.com/watch?v=abcdefghijk', SITE_NAME: 'Test <Seva>',
});
const { server, youtubeId } = require('../server');
let base;
const realFetch = global.fetch;
before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); global.fetch = realFetch; });
const call = (p, opts) => realFetch(base + p, opts);
const postJson = (p, body, headers = {}) => call(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('youtube ids', () => {
  assert.equal(youtubeId('https://youtu.be/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtubeId('https://www.youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtubeId('nope'), '');
});

test('home page renders with amounts, escaped name and video', async () => {
  const r = await call('/');
  const html = await r.text();
  assert.equal(r.status, 200);
  for (const a of ['₹20', '₹50', '₹100', '₹200', '₹500', '₹1,000', '₹5,000']) assert.ok(html.includes(a), a);
  assert.ok(html.includes('Test &lt;Seva&gt;'));
  assert.ok(html.includes('data-id="abcdefghijk"'));
  assert.ok(html.includes('Video coming soon'));
  assert.ok(!/\{\{\w+\}\}/.test(html));
  assert.equal((await call('/style.css')).status, 200);
  assert.equal((await call('/../server.js')).status, 404);
});

test('testimonials are held for review, then shown', async () => {
  let r = await postJson('/api/testimonials', { name: 'A', message: 'short' });
  assert.equal(r.status, 400);
  r = await postJson('/api/testimonials', { name: 'Asha', city: 'Jaipur', message: 'This seva gives me peace. <b>Thank you</b>' });
  assert.equal(r.status, 200);
  assert.deepEqual(await (await call('/api/testimonials')).json(), []);

  assert.equal((await call('/admin?key=wrong')).status, 403);
  const admin = await (await call('/admin?key=adminkey')).text();
  assert.ok(admin.includes('&lt;b&gt;Thank you'));
  const id = admin.match(/name="id" value="([^"]+)"/)[1];
  r = await call('/admin/testimonial', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `key=adminkey&id=${id}&action=approve` });
  assert.equal(r.status, 303);
  const list = await (await call('/api/testimonials')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Asha');
});

test('honeypot submissions are silently dropped', async () => {
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'testimonials.json'))).length;
  await postJson('/api/testimonials', { name: 'Bot', message: 'buy cheap stuff now', website: 'spam.example' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'testimonials.json'))).length, before);
});

test('donation: order, signature check, webhook', async () => {
  let sent;
  global.fetch = async (url, opts) => { sent = { url, body: JSON.parse(opts.body) }; return new Response(JSON.stringify({ id: 'order_1', amount: sent.body.amount }), { status: 200 }); };
  assert.equal((await postJson('/api/order', { amount: 5 })).status, 400);
  const o = await (await postJson('/api/order', { amount: 1000, name: 'Ravi', email: 'r@example.com' })).json();
  assert.equal(o.orderId, 'order_1');
  assert.equal(sent.body.amount, 100000);
  assert.equal(sent.body.currency, 'INR');

  assert.equal((await postJson('/api/verify', { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'bad' })).status, 400);
  const sig = crypto.createHmac('sha256', 'secret').update('order_1|pay_1').digest('hex');
  const v = await (await postJson('/api/verify', { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sig })).json();
  assert.equal(v.amount, 1000);

  // webhook for a second order
  global.fetch = async () => new Response(JSON.stringify({ id: 'order_2', amount: 2000 }), { status: 200 });
  await postJson('/api/order', { amount: 20 });
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_2', order_id: 'order_2' } } } });
  assert.equal((await postJson('/api/webhook', raw, { 'x-razorpay-signature': 'nope' })).status, 400);
  const wsig = crypto.createHmac('sha256', 'whsec').update(raw).digest('hex');
  assert.equal((await postJson('/api/webhook', raw, { 'x-razorpay-signature': wsig })).status, 200);

  const rows = JSON.parse(fs.readFileSync(path.join(dir, 'donations.json')));
  assert.deepEqual(rows.map((r) => [r.orderId, r.status]), [['order_1', 'paid'], ['order_2', 'paid']]);
  const admin = await (await call('/admin?key=adminkey')).text();
  assert.ok(admin.includes('₹1,020'));
});
