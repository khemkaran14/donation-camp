const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Fake mail server: catch what would be sent.
const sent = [];
const nm = require.resolve('nodemailer');
require.cache[nm] = { id: nm, filename: nm, loaded: true, exports: { createTransport: () => ({ sendMail: async (m) => { sent.push(m); return { messageId: 'x' }; } }) } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seva-r-'));
Object.assign(process.env, {
  DATA_DIR: dir, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'secret', ADMIN_KEY: 'adminkey',
  SMTP_HOST: 'smtp.test', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'Parmarth <r@test>', ADMIN_EMAIL: 'owner@test',
  RECEIPT_SECRET: 'rsecret', SITE_URL: '', RECEIPT_PREFIX: 'PRM',
});
const R = require('../receipts');
const { server } = require('../server');
let base;
const realFetch = global.fetch;
before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); global.fetch = realFetch; });
const call = (p, opts) => realFetch(base + p, opts);
const post = (p, body) => call(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const sign = (o, p) => crypto.createHmac('sha256', 'secret').update(`${o}|${p}`).digest('hex');

async function donate(orderId, paymentId, donor) {
  global.fetch = async () => new Response(JSON.stringify({ id: orderId, amount: donor.amount * 100 }), { status: 200 });
  await post('/api/order', donor);
  return (await post('/api/verify', { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(orderId, paymentId) })).json();
}

test('amount in words (Indian system)', () => {
  assert.equal(R.amountInWords(1250), 'Rupees One Thousand Two Hundred Fifty Only');
  assert.equal(R.amountInWords(150000), 'Rupees One Lakh Fifty Thousand Only');
});

test('receipt numbers count up within a financial year', () => {
  const rows = [{ receiptNo: 'PRM/2026-27/0007' }, { receiptNo: 'PRM/2025-26/0040' }];
  assert.equal(R.nextReceiptNo(rows, 'PRM', '2026-12-01T00:00:00Z'), 'PRM/2026-27/0008');
  assert.equal(R.nextReceiptNo(rows, 'PRM', '2027-04-02T00:00:00Z'), 'PRM/2027-28/0001');
});

test('donation gives a receipt page, a PDF and emails', async () => {
  const v = await donate('order_A1', 'pay_A1', { amount: 1000, name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+91 98765 43210', pan: 'ABCDE1234F' });
  assert.match(v.receiptNo, /^PRM\/\d{4}-\d{2}\/0001$/);
  assert.equal(v.emailedTo, 'ravi@example.com');

  const page = await call(new URL(v.receiptUrl).pathname + new URL(v.receiptUrl).search);
  const html = await page.text();
  assert.equal(page.status, 200);
  for (const s of ['Ravi Kumar', '₹1,000.00', 'Rupees One Thousand Only', 'ABCDE1234F', 'pay_A1', v.receiptNo]) assert.ok(html.includes(s), s);

  const pdf = await call(new URL(v.receiptPdf).pathname + new URL(v.receiptPdf).search);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /attachment; filename="Receipt-PRM-/);
  const buf = Buffer.from(await pdf.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.toString('latin1').includes('(Ravi Kumar)'));

  // wrong or missing token: no receipt
  assert.equal((await call('/receipt/order_A1?t=nope')).status, 404);
  assert.equal((await call('/receipt/order_A1.pdf')).status, 404);

  await new Promise((r) => setTimeout(r, 50));
  const donorMail = sent.find((m) => m.to === 'ravi@example.com');
  assert.ok(donorMail, 'donor email sent');
  assert.match(donorMail.subject, /PRM\//);
  assert.equal(donorMail.attachments[0].contentType, 'application/pdf');
  assert.ok(sent.find((m) => m.to === 'owner@test'), 'owner alert sent');

  // second payment gets the next number; repeated verify does not re-send email
  const v2 = await donate('order_A2', 'pay_A2', { amount: 20, name: 'राधा', email: '' });
  assert.match(v2.receiptNo, /0002$/);
  await post('/api/verify', { razorpay_order_id: 'order_A1', razorpay_payment_id: 'pay_A1', razorpay_signature: sign('order_A1', 'pay_A1') });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.filter((m) => m.to === 'ravi@example.com').length, 1);
  // Hindi names still give a valid PDF
  const pdf2 = await call(new URL(v2.receiptPdf).pathname + new URL(v2.receiptPdf).search);
  assert.equal(pdf2.status, 200);
});

test('donors can find their receipt with payment ID and email or phone', async () => {
  const form = (b) => call('/receipt', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b).toString() });
  let r = await form({ paymentId: 'pay_A1', contact: 'RAVI@example.com' });
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^\/receipt\/order_A1\?t=/);
  r = await form({ paymentId: 'pay_A1', contact: '9876543210' });
  assert.equal(r.status, 303);
  r = await form({ paymentId: 'pay_A1', contact: 'someone@else.com' });
  assert.equal(r.status, 404);
  assert.equal((await call('/receipt')).status, 200);
});
