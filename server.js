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
    AMOUNT_BUTTONS: AMOUNTS.map((a) => `<button type="button" class="amt${a === 500 ? ' active' : ''}" data-amount="${a}">₹${a.toLocaleString('en-IN')}</button>`).join('') + '<button type="button" class="amt amt-other">Other</button>',
    YEAR: String(new Date().getFullYear()),
    ORIGIN: esc(origin),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in v ? v[k] : m));
}

// ---------- Razorpay ----------
async function createOrder(amount, notes) {
  const auth = Buffer.from(`${C.keyId}:${C.keySecret}`).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amount * 100, currency: 'INR', receipt: 'don_' + Date.now(), notes }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.description || 'Razorpay order failed');
  return data;
}

// ---------- receipts ----------
const tokens = R.makeTokens(C.receiptSecret || (C.keySecret && hmac(C.keySecret, 'receipts')) || C.adminKey);
const sendMail = R.makeMailer(C);
function receiptLinks(d, origin) {
  const q = '?t=' + tokens.token(d.orderId);
  const base = (C.siteUrl || origin || '') + '/receipt/' + encodeURIComponent(d.orderId);
  return { page: base + q, pdf: base + '.pdf' + q };
}
function requestOrigin(req) {
  return C.siteUrl || `${C.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
}

async function emailReceipt(orderId, origin) {
  if (!sendMail) return;
  const d = load('donations').find((x) => x.orderId === orderId);
  if (!d || d.status !== 'paid') return;
  const links = receiptLinks(d, origin);
  const mark = (fields) => { const rows = load('donations'); const r = rows.find((x) => x.orderId === orderId); if (r) { Object.assign(r, fields); save('donations', rows); } };
  if (d.email && !d.emailedAt) {
    try {
      await sendMail({ ...R.donorEmail(d, C, links), attachments: [{ filename: R.pdfName(d), content: R.receiptPdf(d, C), contentType: 'application/pdf' }] });
      mark({ emailedAt: new Date().toISOString(), emailError: undefined });
    } catch (e) { console.error('receipt email:', e.message); mark({ emailError: e.message.slice(0, 200) }); }
  }
  if (C.adminEmail && !d.adminNotified) {
    try {
      await sendMail({ to: C.adminEmail, subject: `New donation ₹${d.amount.toLocaleString('en-IN')} from ${d.name || 'a well-wisher'}`,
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
  const row = (x) => `<tr><td>${esc(x.createdAt.slice(0, 10))}</td><td><strong>${esc(x.name)}</strong>${x.city ? ', ' + esc(x.city) : ''}<p>${esc(x.message)}</p></td>
    <td>${x.approved ? 'Shown' : '<b>Pending</b>'}</td><td>
    <form method="post" action="/admin/testimonial"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="id" value="${esc(x.id)}">
    ${x.approved ? '<button name="action" value="hide">Hide</button>' : '<button name="action" value="approve">Approve</button>'}
    <button name="action" value="delete" onclick="return confirm('Delete?')">Delete</button></form></td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Admin · ${esc(C.siteName)}</title><link rel="stylesheet" href="/style.css"></head>
  <body class="admin"><main class="wrap"><h1>Admin</h1>
  <p class="stats"><span><b>₹${total.toLocaleString('en-IN')}</b> received</span><span><b>${d.length}</b> donations</span><span><b>${t.filter((x) => !x.approved).length}</b> testimonials waiting</span></p>
  <h2>Testimonials</h2><table><tr><th>Date</th><th>Message</th><th>Status</th><th></th></tr>${t.map(row).join('') || '<tr><td colspan="4">None yet.</td></tr>'}</table>
  <h2>Donations</h2><table><tr><th>Date</th><th>Donor</th><th>Amount</th><th>Payment ID</th><th>Receipt</th></tr>
  ${d.map((x) => `<tr><td>${esc(x.paidAt.slice(0, 16).replace('T', ' '))}</td><td>${esc(x.name || 'Anonymous')}<br><small>${esc(x.email)} ${esc(x.phone)}</small></td><td>₹${x.amount.toLocaleString('en-IN')}</td><td><small>${esc(x.paymentId)}</small></td><td>${x.receiptNo ? `<a href="${esc(receiptLinks(x, '').page)}">${esc(x.receiptNo)}</a><br><small>${x.emailedAt ? 'Emailed' : x.emailError ? 'Email failed' : x.email ? 'Not emailed' : 'No email'}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="5">None yet.</td></tr>'}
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
    if ((ev.event === 'payment.captured' || ev.event === 'order.paid') && pay?.order_id) recordDonation(pay.order_id, pay.id, 'webhook', C.siteUrl);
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
  const rm = p.match(/^\/receipt\/(order_[A-Za-z0-9]+)(\.pdf)?$/);
  if (rm && req.method === 'GET') {
    const all = load('donations');
    const d = all.find((x) => x.orderId === rm[1] && x.status === 'paid');
    if (d && !d.receiptNo) { d.receiptNo = R.nextReceiptNo(all, C.receiptPrefix, d.paidAt); save('donations', all); } // paid before receipts existed
    if (!d || !tokens.check(d.orderId, url.searchParams.get('t'))) return send(res, 404, '<p style="font-family:sans-serif">Receipt not found. <a href="/receipt">Find your receipt</a></p>');
    const links = receiptLinks(d, '');
    if (rm[2]) return send(res, 200, R.receiptPdf(d, C), 'application/pdf', { 'Content-Disposition': `attachment; filename="${R.pdfName(d)}"`, 'Cache-Control': 'private, no-store' });
    return send(res, 200, R.receiptHtml(d, C, links), undefined, { 'Cache-Control': 'private, no-store' });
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
