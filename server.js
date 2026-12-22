// Animal seva donation site: one page, Razorpay donations, moderated testimonials.
// No npm dependencies. Run: node server.js  (Node 20+)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const R = require('./receipts');

// ---------- config (.env file or real environment) ----------
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
loadEnv(path.join(__dirname, '.env'));
const env = (k, d = '') => process.env[k] ?? d;

const C = {
  port: Number(env('PORT', 3200)),
  host: env('HOST', '127.0.0.1'),
  trustProxy: env('TRUST_PROXY') === '1',
  siteName: env('SITE_NAME', 'Parmarth'),
  siteNameHi: env('SITE_NAME_HI', 'परमार्थ'),
  tagline: env('SITE_TAGLINE', 'Shelter, food and care for abused and abandoned cows and stray dogs'),
  siteUrl: env('SITE_URL').replace(/\/+$/, ''), // e.g. https://parmarth.org (used for WhatsApp/Facebook previews)
  video1: env('VIDEO_1'),
  video2: env('VIDEO_2'),
  video1Title: env('VIDEO_1_TITLE', 'The cows no one wants'),
  video2Title: env('VIDEO_2_TITLE', 'Life on the street for dogs'),
  email: env('CONTACT_EMAIL', 'contact@example.org'),
  phone: env('CONTACT_PHONE', '+91 00000 00000'),
  address: env('CONTACT_ADDRESS', 'Your shelter address, City, State, PIN'),
  regInfo: env('REGISTRATION_INFO', ''), // e.g. "Registered Trust No. XYZ · 80G approved"
  keyId: env('RAZORPAY_KEY_ID'),
  keySecret: env('RAZORPAY_KEY_SECRET'),
  webhookSecret: env('RAZORPAY_WEBHOOK_SECRET'),
  adminKey: env('ADMIN_KEY'),
  adminEmail: env('ADMIN_EMAIL'), // gets a short email for every donation (optional)
  receiptPrefix: env('RECEIPT_PREFIX', 'PRM'),
  receiptSecret: env('RECEIPT_SECRET'),
  smtp: { host: env('SMTP_HOST'), port: Number(env('SMTP_PORT', 465)), user: env('SMTP_USER'), pass: env('SMTP_PASS'), from: env('MAIL_FROM') },
  dataDir: env('DATA_DIR', path.join(__dirname, 'data')),
};
const AMOUNTS = [20, 50, 100, 200, 500, 1000, 5000];
const MIN_AMOUNT = 10;
const MAX_AMOUNT = 500000;
const MONTHLY = [100, 250, 500, 1000, 2500];
const MONTHLY_MIN = 50;
const MONTHLY_MAX = 15000; // card and UPI Autopay debits above ₹15,000 need extra approval each month

// ---------- tiny JSON store ----------
fs.mkdirSync(C.dataDir, { recursive: true });
const file = (n) => path.join(C.dataDir, n + '.json');
function load(n) { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return []; } }
function save(n, rows) {
  const tmp = file(n) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
  fs.renameSync(tmp, file(n));
}

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
function youtubeId(v) {
  const m = String(v || '').match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/) || String(v || '').match(/^([\w-]{11})$/);
  return m ? m[1] : '';
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const paymentsOn = () => !!(C.keyId && C.keySecret);

function clientIp(req) {
  if (C.trustProxy && req.headers['x-forwarded-for']) return req.headers['x-forwarded-for'].split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now); hits.set(key, list);
  return list.length > max;
}
setInterval(() => hits.clear(), 3600000).unref();

function send(res, status, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...extra,
  });
  res.end(body);
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });

function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function parse(buf, req) {
  const t = req.headers['content-type'] || '';
  const s = buf.toString('utf8');
  if (t.includes('application/json')) { try { return JSON.parse(s) || {}; } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(s));
}

// ---------- page ----------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp' };

function videoBlock(id, title) {
  if (!id) return `<div class="video-empty">Video coming soon</div>`;
  return `<button class="video-facade" type="button" data-id="${esc(id)}" aria-label="Play video: ${esc(title)}">
      <img src="https://i.ytimg.com/vi/${esc(id)}/hqdefault.jpg" alt="" loading="lazy">
      <span class="video-warning"><strong>Viewer discretion advised</strong><span>This video shows real cruelty to animals. Tap to play.</span></span>
      <span class="play" aria-hidden="true"></span>
    </button>`;
}

function renderPage(req) {
  const origin = C.siteUrl || `${C.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
  const tpl = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const v = {
    SITE_NAME: esc(C.siteName),
    SITE_NAME_HI: esc(C.siteNameHi),
    TAGLINE: esc(C.tagline),
    EMAIL: esc(C.email),
    PHONE: esc(C.phone),
    PHONE_LINK: esc(C.phone.replace(/[^\d+]/g, '')),
    ADDRESS: esc(C.address),
    REG_INFO: C.regInfo ? `<p class="reg">${esc(C.regInfo)}</p>` : '',
    VIDEO_1: videoBlock(youtubeId(C.video1), C.video1Title),
    VIDEO_2: videoBlock(youtubeId(C.video2), C.video2Title),
    VIDEO_1_TITLE: esc(C.video1Title),
    VIDEO_2_TITLE: esc(C.video2Title),
    MONTHLY_BUTTONS: MONTHLY.map((a) => `<button type="button" class="amt${a === 500 ? ' active' : ''}" data-amount="${a}">₹${a.toLocaleString('en-IN')}</button>`).join('') + '<button type="button" class="amt amt-other">Other</button>',
    AMOUNT_BUTTONS: AMOUNTS.map((a) => `<button type="button" class="amt${a === 500 ? ' active' : ''}" data-amount="${a}">₹${a.toLocaleString('en-IN')}</button>`).join('') + '<button type="button" class="amt amt-other">Other</button>',
    YEAR: String(new Date().getFullYear()),
    ORIGIN: esc(origin),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in v ? v[k] : m));
}

// ---------- Razorpay ----------
async function rzp(method, apiPath, body) {
  const auth = Buffer.from(`${C.keyId}:${C.keySecret}`).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1' + apiPath, {
    method,
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.description || `Razorpay ${apiPath} failed`);
  return data;
}
const createOrder = (amount, notes) => rzp('POST', '/orders', { amount: amount * 100, currency: 'INR', receipt: 'don_' + Date.now(), notes });

// One Razorpay plan per monthly amount, made the first time someone picks that amount.
async function planFor(amount) {
  const plans = load('plans');
  const k = `${C.keyId}:${amount}`; // test and live keys have separate plans
  const hit = plans.find((x) => x.key === k);
  if (hit) return hit.planId;
  const plan = await rzp('POST', '/plans', {
    period: 'monthly', interval: 1,
    item: { name: `${C.siteName} monthly donation ₹${amount}`, amount: amount * 100, currency: 'INR', description: 'Monthly donation' },
    notes: { site: C.siteName },
  });
  plans.push({ key: k, amount, planId: plan.id, createdAt: new Date().toISOString() });
  save('plans', plans);
  return plan.id;
}

// ---------- receipts ----------
const tokens = R.makeTokens(C.receiptSecret || (C.keySecret && hmac(C.keySecret, 'receipts')) || C.adminKey);
const sendMail = R.makeMailer(C);
const keyOf = (d) => d.orderId || d.paymentId; // monthly payments have no order of ours
function manageLink(subscriptionId, origin) {
  return (C.siteUrl || origin || '') + '/monthly/' + encodeURIComponent(subscriptionId) + '?t=' + tokens.token('sub:' + subscriptionId);
}
function receiptLinks(d, origin) {
  const q = '?t=' + tokens.token(keyOf(d));
  const base = (C.siteUrl || origin || '') + '/receipt/' + encodeURIComponent(keyOf(d));
  return { page: base + q, pdf: base + '.pdf' + q, manage: d.subscriptionId ? manageLink(d.subscriptionId, origin) : '' };
}
function requestOrigin(req) {
  return C.siteUrl || `${C.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
}

async function emailReceipt(key, origin) {
  if (!sendMail) return;
  const d = load('donations').find((x) => keyOf(x) === key);
  if (!d || d.status !== 'paid') return;
  const links = receiptLinks(d, origin);
  const mark = (fields) => { const rows = load('donations'); const r = rows.find((x) => keyOf(x) === key); if (r) { Object.assign(r, fields); save('donations', rows); } };
  if (d.email && !d.emailedAt) {
    try {
      await sendMail({ ...R.donorEmail(d, C, links), attachments: [{ filename: R.pdfName(d), content: R.receiptPdf(d, C), contentType: 'application/pdf' }] });
      mark({ emailedAt: new Date().toISOString(), emailError: undefined });
    } catch (e) { console.error('receipt email:', e.message); mark({ emailError: e.message.slice(0, 200) }); }
  }
  if (C.adminEmail && !d.adminNotified) {
    try {
      await sendMail({ to: C.adminEmail, subject: `${d.kind === 'monthly' ? 'Monthly donation' : 'New donation'} ₹${d.amount.toLocaleString('en-IN')} from ${d.name || 'a well-wisher'}`,
        text: `${d.name || 'Anonymous'} (${d.email || 'no email'}, ${d.phone || 'no phone'}) donated Rs. ${R.inr(d.amount)}.\nReceipt ${d.receiptNo}, payment ${d.paymentId}.\n${links.page}` });
      mark({ adminNotified: true });
    } catch (e) { console.error('admin email:', e.message); }
  }
}

function recordDonation(orderId, paymentId, source, origin) {
  const rows = load('donations');
  const d = rows.find((x) => x.orderId === orderId);
  if (!d) return null;
  if (d.status !== 'paid') {
    const paidAt = new Date().toISOString();
    Object.assign(d, { status: 'paid', paymentId, paidAt, confirmedBy: source, receiptNo: R.nextReceiptNo(rows, C.receiptPrefix, paidAt) });
    save('donations', rows);
    emailReceipt(orderId, origin).catch((e) => console.error(e));
  }
  return d;
}

// A monthly payment (first one at sign-up, then one each month). Safe to call twice.
function recordMonthlyCharge(subscriptionId, paymentId, amount, source, origin) {
  const subs = load('subscriptions');
  const s = subs.find((x) => x.subscriptionId === subscriptionId);
  if (!s || !paymentId) return null;
  const rows = load('donations');
  let d = rows.find((x) => x.paymentId === paymentId);
  if (d) return d;
  const paidAt = new Date().toISOString();
  d = { kind: 'monthly', subscriptionId, paymentId, amount: amount || s.amount, name: s.name, email: s.email, phone: s.phone, pan: s.pan,
    status: 'paid', createdAt: paidAt, paidAt, confirmedBy: source, receiptNo: R.nextReceiptNo(rows, C.receiptPrefix, paidAt) };
  rows.push(d);
  save('donations', rows);
  Object.assign(s, { chargedCount: (s.chargedCount || 0) + 1, lastChargedAt: paidAt });
  if (s.status === 'created') s.status = 'active';
  save('subscriptions', subs);
  emailReceipt(paymentId, origin).catch((e) => console.error(e));
  return d;
}
function setSubscriptionStatus(subscriptionId, status, extra = {}) {
  const subs = load('subscriptions');
  const s = subs.find((x) => x.subscriptionId === subscriptionId);
  if (!s || !status) return null;
  Object.assign(s, { status, updatedAt: new Date().toISOString() }, extra);
  save('subscriptions', subs);
  return s;
}

const STATUS_TEXT = { created: 'Not started yet', authenticated: 'Active', active: 'Active', pending: 'Payment failed this month, Razorpay will retry',
  halted: 'Paused after failed payments', cancelled: 'Stopped', completed: 'Completed', paused: 'Paused', expired: 'Not started' };
function monthlyPage(s, token, message) {
  const live = ['created', 'authenticated', 'active', 'pending', 'halted', 'paused'].includes(s.status);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Your monthly giving · ${esc(C.siteName)}</title><link rel="icon" href="/favicon.png"><link rel="stylesheet" href="/style.css"></head>
<body class="receipt-page"><main class="wrap narrow"><div class="panel">
<h2>Your monthly giving</h2>
${message ? `<p class="msg ok">${esc(message)}</p>` : ''}
<table class="kv"><tr><th>Name</th><td>${esc(s.name || '–')}</td></tr>
<tr><th>Amount</th><td>₹${s.amount.toLocaleString('en-IN')} every month</td></tr>
<tr><th>Status</th><td><b>${esc(STATUS_TEXT[s.status] || s.status)}</b></td></tr>
<tr><th>Started</th><td>${esc(R.istDate(s.createdAt))}</td></tr>
<tr><th>Payments so far</th><td>${s.chargedCount || 0}</td></tr></table>
${live ? `<form method="post" onsubmit="return confirm('Stop your monthly donation? No further payments will be taken.')">
<input type="hidden" name="t" value="${esc(token)}">
<p class="fine">Thank you for standing with the animals every month. You can stop at any time; no further payments will be taken after that.</p>
<button class="btn btn-ghost" type="submit">Stop monthly donation</button></form>` : `<p class="fine">No further payments will be taken. You can start again any time from <a href="/?monthly=1#donate">our website</a>.</p>`}
<p class="fine" style="margin-top:18px">Your receipts are in your email. Questions? <a href="mailto:${esc(C.email)}">${esc(C.email)}</a></p>
<p><a href="/">Back to site</a></p></div></main></body></html>`;
}

function receiptLookupPage(error) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Find your receipt · ${esc(C.siteName)}</title><link rel="icon" href="/favicon.png"><link rel="stylesheet" href="/style.css"></head>
<body class="receipt-page"><main class="wrap narrow"><form class="panel" method="post" action="/receipt">
<h2>Find your donation receipt</h2><p class="fine">Enter the Payment ID from your Razorpay SMS or email (it starts with <b>pay_</b>) and the email or phone you used.</p>
<label class="field"><span>Payment ID</span><input name="paymentId" required placeholder="pay_XXXXXXXXXXXXXX" maxlength="40"></label>
<label class="field"><span>Email or phone</span><input name="contact" required maxlength="120"></label>
<button class="btn" type="submit">Show my receipt</button>
${error ? `<p class="msg error">${esc(error)}</p>` : ''}
<p class="fine" style="margin-top:16px">Can't find it? Write to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a>.</p>
</form></main></body></html>`;
}

// ---------- admin page ----------
function adminPage(key) {
  const t = load('testimonials').slice().reverse();
  const d = load('donations').filter((x) => x.status === 'paid').reverse();
  const total = d.reduce((s, x) => s + x.amount, 0);
  const subs = load('subscriptions').filter((x) => x.status !== 'created').reverse();
  const ACTIVE = ['authenticated', 'active', 'pending'];
  const row = (x) => `<tr><td>${esc(x.createdAt.slice(0, 10))}</td><td><strong>${esc(x.name)}</strong>${x.city ? ', ' + esc(x.city) : ''}<p>${esc(x.message)}</p></td>
    <td>${x.approved ? 'Shown' : '<b>Pending</b>'}</td><td>
    <form method="post" action="/admin/testimonial"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="id" value="${esc(x.id)}">
    ${x.approved ? '<button name="action" value="hide">Hide</button>' : '<button name="action" value="approve">Approve</button>'}
    <button name="action" value="delete" onclick="return confirm('Delete?')">Delete</button></form></td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Admin · ${esc(C.siteName)}</title><link rel="stylesheet" href="/style.css"></head>
  <body class="admin"><main class="wrap"><h1>Admin</h1>
  <p class="stats"><span><b>₹${total.toLocaleString('en-IN')}</b> received</span><span><b>${d.length}</b> donations</span><span><b>${t.filter((x) => !x.approved).length}</b> testimonials waiting</span><span><b>${subs.filter((x) => ACTIVE.includes(x.status)).length}</b> monthly friends (₹${subs.filter((x) => ACTIVE.includes(x.status)).reduce((a, x) => a + x.amount, 0).toLocaleString('en-IN')}/month)</span></p>
  <h2>Testimonials</h2><table><tr><th>Date</th><th>Message</th><th>Status</th><th></th></tr>${t.map(row).join('') || '<tr><td colspan="4">None yet.</td></tr>'}</table>
  <h2>Monthly friends</h2><table><tr><th>Started</th><th>Donor</th><th>Monthly</th><th>Status</th><th>Payments</th></tr>
  ${subs.map((x) => `<tr><td>${esc(x.createdAt.slice(0, 10))}</td><td>${esc(x.name || 'Anonymous')}<br><small>${esc(x.email)} ${esc(x.phone)}</small></td><td>₹${x.amount.toLocaleString('en-IN')}</td><td>${esc(STATUS_TEXT[x.status] || x.status)}</td><td>${x.chargedCount || 0}<br><small>${esc(x.subscriptionId)}</small></td></tr>`).join('') || '<tr><td colspan="5">None yet.</td></tr>'}
  </table>
  <h2>Donations</h2><table><tr><th>Date</th><th>Donor</th><th>Amount</th><th>Payment ID</th><th>Receipt</th></tr>
  ${d.map((x) => `<tr><td>${esc(x.paidAt.slice(0, 16).replace('T', ' '))}</td><td>${esc(x.name || 'Anonymous')}<br><small>${esc(x.email)} ${esc(x.phone)}</small></td><td>₹${x.amount.toLocaleString('en-IN')}${x.kind === 'monthly' ? '<br><small>monthly</small>' : ''}</td><td><small>${esc(x.paymentId)}</small></td><td>${x.receiptNo ? `<a href="${esc(receiptLinks(x, '').page)}">${esc(x.receiptNo)}</a><br><small>${x.emailedAt ? 'Emailed' : x.emailError ? 'Email failed' : x.email ? 'Not emailed' : 'No email'}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="5">None yet.</td></tr>'}
  </table></main></body></html>`;
}

// ---------- router ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const ip = clientIp(req);

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) return send(res, 200, renderPage(req), undefined, { 'Cache-Control': 'no-cache' });

  if (req.method === 'GET' && p === '/api/testimonials') {
    const rows = load('testimonials').filter((x) => x.approved).reverse().slice(0, 30)
      .map(({ name, city, message, createdAt }) => ({ name, city, message, date: createdAt.slice(0, 10) }));
    return json(res, 200, rows);
  }

  if (req.method === 'POST' && p === '/api/testimonials') {
    const b = parse(await readBody(req), req);
    if (b.website) return json(res, 200, { ok: true }); // honeypot: bots fill it, people never see it
    if (limited('t:' + ip, 3, 3600000)) return json(res, 429, { error: 'Too many messages. Please try again later.' });
    const name = clean(b.name, 60); const city = clean(b.city, 60); const message = clean(b.message, 600);
    if (name.length < 2 || message.length < 10) return json(res, 400, { error: 'Please enter your name and a message of at least 10 characters.' });
    const rows = load('testimonials');
    rows.push({ id: crypto.randomUUID(), name, city, message, approved: false, createdAt: new Date().toISOString() });
    save('testimonials', rows);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/order') {
    if (!paymentsOn()) return json(res, 503, { error: 'Online donations are not set up yet. Please contact us to donate.' });
    if (limited('o:' + ip, 20, 600000)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes.' });
    const b = parse(await readBody(req), req);
    const amount = Math.round(Number(b.amount));
    if (!Number.isFinite(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
      return json(res, 400, { error: `Please choose an amount between ₹${MIN_AMOUNT} and ₹${MAX_AMOUNT.toLocaleString('en-IN')}.` });
    }
    const donor = { name: clean(b.name, 80), email: clean(b.email, 120), phone: clean(b.phone, 20), pan: clean(b.pan, 10).toUpperCase() };
    let order;
    try { order = await createOrder(amount, { site: C.siteName, purpose: 'Donation', name: donor.name, pan: donor.pan }); }
    catch (e) { console.error('order:', e.message); return json(res, 502, { error: 'Could not start the payment. Please try again.' }); }
    const rows = load('donations');
    rows.push({ orderId: order.id, amount, ...donor, status: 'created', createdAt: new Date().toISOString() });
    save('donations', rows);
    return json(res, 200, { orderId: order.id, amount: order.amount, currency: 'INR', keyId: C.keyId, name: C.siteName });
  }

  if (req.method === 'POST' && p === '/api/monthly') {
    if (!paymentsOn()) return json(res, 503, { error: 'Online donations are not set up yet. Please contact us to donate.' });
    if (limited('o:' + ip, 20, 600000)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes.' });
    const b = parse(await readBody(req), req);
    const amount = Math.round(Number(b.amount));
    if (!Number.isFinite(amount) || amount < MONTHLY_MIN || amount > MONTHLY_MAX) {
      return json(res, 400, { error: `For monthly giving, please choose between ₹${MONTHLY_MIN} and ₹${MONTHLY_MAX.toLocaleString('en-IN')} a month.` });
    }
    const donor = { name: clean(b.name, 80), email: clean(b.email, 120), phone: clean(b.phone, 20), pan: clean(b.pan, 10).toUpperCase() };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(donor.email)) return json(res, 400, { error: 'Please enter your email: we send your monthly receipts and the link to stop any time there.' });
    let sub;
    try {
      const planId = await planFor(amount);
      sub = await rzp('POST', '/subscriptions', { plan_id: planId, total_count: 120, customer_notify: 1,
        notes: { site: C.siteName, purpose: 'Monthly donation', name: donor.name, email: donor.email, pan: donor.pan } });
    } catch (e) { console.error('subscription:', e.message); return json(res, 502, { error: 'Could not start monthly giving. Please try again, or make a one-time donation.' }); }
    const subs = load('subscriptions');
    subs.push({ subscriptionId: sub.id, planId: sub.plan_id, amount, ...donor, status: 'created', createdAt: new Date().toISOString() });
    save('subscriptions', subs);
    return json(res, 200, { subscriptionId: sub.id, amount: amount * 100, keyId: C.keyId, name: C.siteName });
  }

  if (req.method === 'POST' && p === '/api/verify-monthly') {
    const b = parse(await readBody(req), req);
    const { razorpay_subscription_id: sid, razorpay_payment_id: pid, razorpay_signature: sig } = b;
    if (!paymentsOn() || !sid || !pid || !sig || !safeEqual(hmac(C.keySecret, `${pid}|${sid}`), sig)) {
      return json(res, 400, { error: 'We could not confirm this payment. If money was deducted, please contact us with your payment ID.' });
    }
    const origin = requestOrigin(req);
    const s = load('subscriptions').find((x) => x.subscriptionId === sid);
    if (!s) return json(res, 200, { ok: true, paymentId: pid });
    if (s.status === 'created') setSubscriptionStatus(sid, 'authenticated', { authenticatedAt: new Date().toISOString() });
    const d = recordMonthlyCharge(sid, pid, s.amount, 'checkout', origin);
    const links = receiptLinks(d, origin);
    return json(res, 200, { ok: true, monthly: true, amount: d.amount, paymentId: pid, receiptNo: d.receiptNo, receiptUrl: links.page, receiptPdf: links.pdf, manageUrl: links.manage, emailedTo: sendMail && d.email ? d.email : '' });
  }

  if (req.method === 'POST' && p === '/api/verify') {
    const b = parse(await readBody(req), req);
    const { razorpay_order_id: o, razorpay_payment_id: pid, razorpay_signature: sig } = b;
    if (!paymentsOn() || !o || !pid || !sig || !safeEqual(hmac(C.keySecret, `${o}|${pid}`), sig)) {
      return json(res, 400, { error: 'We could not confirm this payment. If money was deducted, please contact us with your payment ID.' });
    }
    const origin = requestOrigin(req);
    const d = recordDonation(o, pid, 'checkout', origin);
    if (!d) return json(res, 200, { ok: true, paymentId: pid });
    const links = receiptLinks(d, origin);
    return json(res, 200, { ok: true, amount: d.amount, paymentId: pid, receiptNo: d.receiptNo, receiptUrl: links.page, receiptPdf: links.pdf, emailedTo: sendMail && d.email ? d.email : '' });
  }

  if (req.method === 'POST' && p === '/api/webhook') {
    const raw = await readBody(req, 1000000);
    if (!C.webhookSecret || !safeEqual(hmac(C.webhookSecret, raw), req.headers['x-razorpay-signature'] || '')) return json(res, 400, { error: 'bad signature' });
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch { return json(res, 400, { error: 'bad json' }); }
    const pay = ev?.payload?.payment?.entity;
    const sub = ev?.payload?.subscription?.entity;
    if ((ev.event === 'payment.captured' || ev.event === 'order.paid') && pay?.order_id) recordDonation(pay.order_id, pay.id, 'webhook', C.siteUrl);
    if (ev.event === 'subscription.charged' && sub?.id && pay?.id) recordMonthlyCharge(sub.id, pay.id, Math.round(pay.amount / 100), 'webhook', C.siteUrl);
    if (String(ev.event).startsWith('subscription.') && sub?.id && sub.status) {
      const before = load('subscriptions').find((x) => x.subscriptionId === sub.id);
      const s = setSubscriptionStatus(sub.id, sub.status);
      if (s && before && before.status !== s.status && ['halted', 'cancelled'].includes(s.status) && sendMail && C.adminEmail) {
        sendMail({ to: C.adminEmail, subject: `Monthly donation ${s.status}: ${s.name || s.email}`, text: `${s.name} (${s.email}, ₹${s.amount}/month) is now ${s.status}.` }).catch(() => {});
      }
    }
    return json(res, 200, { ok: true });
  }

  if (p === '/receipt' && req.method === 'GET') return send(res, 200, receiptLookupPage(), undefined, { 'Cache-Control': 'no-store' });
  if (p === '/receipt' && req.method === 'POST') {
    if (limited('r:' + ip, 10, 600000)) return send(res, 429, receiptLookupPage('Too many attempts. Please wait a few minutes.'));
    const b = parse(await readBody(req), req);
    const pid = clean(b.paymentId, 40); const contact = clean(b.contact, 120).toLowerCase();
    const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
    const d = load('donations').find((x) => x.status === 'paid' && x.paymentId === pid &&
      ((x.email && x.email.toLowerCase() === contact) || (x.phone && digits(contact).length === 10 && digits(x.phone) === digits(contact))));
    if (!d) return send(res, 404, receiptLookupPage('We could not find a donation with these details. Please check and try again.'));
    res.writeHead(303, { Location: receiptLinks(d, '').page });
    return res.end();
  }
  const rm = p.match(/^\/receipt\/((?:order|pay)_[A-Za-z0-9]+)(\.pdf)?$/);
  if (rm && req.method === 'GET') {
    const all = load('donations');
    const d = all.find((x) => keyOf(x) === rm[1] && x.status === 'paid');
    if (d && !d.receiptNo) { d.receiptNo = R.nextReceiptNo(all, C.receiptPrefix, d.paidAt); save('donations', all); } // paid before receipts existed
    if (!d || !tokens.check(keyOf(d), url.searchParams.get('t'))) return send(res, 404, '<p style="font-family:sans-serif">Receipt not found. <a href="/receipt">Find your receipt</a></p>');
    const links = receiptLinks(d, '');
    if (rm[2]) return send(res, 200, R.receiptPdf(d, C), 'application/pdf', { 'Content-Disposition': `attachment; filename="${R.pdfName(d)}"`, 'Cache-Control': 'private, no-store' });
    return send(res, 200, R.receiptHtml(d, C, links), undefined, { 'Cache-Control': 'private, no-store' });
  }

  const mm = p.match(/^\/monthly\/(sub_[A-Za-z0-9]+)$/);
  if (mm) {
    let t = url.searchParams.get('t');
    let b = {};
    if (req.method === 'POST') { b = parse(await readBody(req), req); t = b.t; }
    const s = load('subscriptions').find((x) => x.subscriptionId === mm[1]);
    if (!s || !tokens.check('sub:' + s.subscriptionId, t)) return send(res, 404, '<p style="font-family:sans-serif">Not found. Please use the link in your receipt email, or write to us.</p>');
    if (req.method === 'POST') {
      if (limited('m:' + ip, 10, 600000)) return send(res, 429, 'Too many attempts');
      try { await rzp('POST', `/subscriptions/${s.subscriptionId}/cancel`, { cancel_at_cycle_end: 0 }); }
      catch (e) {
        if (!/cancel/i.test(e.message)) { console.error('cancel:', e.message); return send(res, 502, monthlyPage(s, t, 'We could not stop it right now. Please try again, or write to us and we will stop it for you.')); }
      }
      const done = setSubscriptionStatus(s.subscriptionId, 'cancelled', { cancelledAt: new Date().toISOString() });
      if (sendMail && C.adminEmail) sendMail({ to: C.adminEmail, subject: `Monthly donation stopped by donor: ${s.name || s.email}`, text: `${s.name} (${s.email}, ₹${s.amount}/month) stopped their monthly donation.` }).catch(() => {});
      return send(res, 200, monthlyPage(done, t, 'Your monthly donation has been stopped. Thank you for all your support.'), undefined, { 'Cache-Control': 'no-store' });
    }
    return send(res, 200, monthlyPage(s, t), undefined, { 'Cache-Control': 'no-store' });
  }

  if (p === '/admin' || p === '/admin/testimonial') {
    let key = url.searchParams.get('key') || '';
    let b = {};
    if (req.method === 'POST') { b = parse(await readBody(req), req); key = b.key || ''; }
    if (!C.adminKey || !safeEqual(key, C.adminKey)) {
      if (limited('a:' + ip, 10, 600000)) return send(res, 429, 'Too many attempts');
      return send(res, 403, '<p style="font-family:sans-serif">Forbidden. Open /admin?key=YOUR_ADMIN_KEY</p>');
    }
    if (req.method === 'POST' && p === '/admin/testimonial') {
      let rows = load('testimonials');
      const t = rows.find((x) => x.id === b.id);
      if (t && b.action === 'approve') t.approved = true;
      if (t && b.action === 'hide') t.approved = false;
      if (t && b.action === 'delete') rows = rows.filter((x) => x !== t);
      save('testimonials', rows);
      res.writeHead(303, { Location: '/admin?key=' + encodeURIComponent(key) });
      return res.end();
    }
    return send(res, 200, adminPage(key), undefined, { 'Cache-Control': 'no-store' });
  }

  if (req.method === 'GET') {
    const f = path.normalize(path.join(PUBLIC, decodeURIComponent(p)));
    if (f.startsWith(PUBLIC + path.sep) && path.basename(f) !== 'index.html' && TYPES[path.extname(f)] && fs.existsSync(f) && fs.statSync(f).isFile()) {
      return send(res, 200, fs.readFileSync(f), TYPES[path.extname(f)], { 'Cache-Control': 'public, max-age=3600' });
    }
  }
  return send(res, 404, '<p style="font-family:sans-serif">Page not found. <a href="/">Go to home page</a></p>');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (e.status !== 413) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: 'Something went wrong. Please try again.' });
  });
});

if (require.main === module) {
  server.listen(C.port, C.host, () => {
    console.log(`${C.siteName} running on http://${C.host}:${C.port}`);
    if (!paymentsOn()) console.log('Razorpay keys missing: donations are disabled until RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set.');
    if (!C.adminKey) console.log('ADMIN_KEY missing: the admin page is disabled.');
  });
}

module.exports = { server, C, youtubeId, AMOUNTS };
