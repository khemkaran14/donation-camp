// Donation receipts: number, web page, PDF (no dependencies) and email.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- numbers ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
function threeDigits(n) { return (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + (n % 100 ? twoDigits(n % 100) : ''); }
// Indian system: 1,23,45,678 = One Crore Twenty Three Lakh ...
function amountInWords(rupees) {
  let n = Math.floor(rupees);
  if (n === 0) return 'Rupees Zero Only';
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(threeDigits(crore) + ' Crore');
  if (lakh) parts.push(twoDigits(lakh) + ' Lakh');
  if (thousand) parts.push(twoDigits(thousand) + ' Thousand');
  if (n) parts.push(threeDigits(n));
  return 'Rupees ' + parts.join(' ') + ' Only';
}
const inr = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const istDate = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Financial year (April to March) for receipt numbers, e.g. 2026-27.
function financialYear(date) {
  const d = new Date(new Date(date).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}
// Next receipt number: PRM/2026-27/0001, counting this financial year's receipts.
function nextReceiptNo(rows, prefix, paidAt) {
  const fy = financialYear(paidAt);
  const head = `${prefix}/${fy}/`;
  const max = rows.reduce((m, r) => (r.receiptNo && r.receiptNo.startsWith(head) ? Math.max(m, Number(r.receiptNo.slice(head.length)) || 0) : m), 0);
  return head + String(max + 1).padStart(4, '0');
}

// ---------- access tokens (receipt links are unguessable) ----------
function makeTokens(secret) {
  const key = secret || crypto.randomBytes(32).toString('hex');
  return {
    token: (orderId) => crypto.createHmac('sha256', key).update('receipt:' + orderId).digest('hex').slice(0, 32),
    check(orderId, t) {
      const a = Buffer.from(this.token(orderId)); const b = Buffer.from(String(t || ''));
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}

function rows(d, C) {
  return [
    ['Receipt No.', d.receiptNo],
    ['Date', istDate(d.paidAt)],
    ['Received from', d.name || 'Well-wisher'],
    d.email && ['Email', d.email],
    d.phone && ['Phone', d.phone],
    d.pan && ['PAN', d.pan],
    ['Amount', 'Rs. ' + inr(d.amount)],
    ['Amount in words', amountInWords(d.amount)],
    ['Purpose', (d.kind === 'monthly' ? 'Monthly donation' : 'Donation') + ' for shelter, food and care of animals'],
    ['Payment mode', 'Online (Razorpay)'],
    ['Payment ID', d.paymentId],
  ].filter(Boolean);
}

// ---------- web page ----------
function receiptHtml(d, C, links) {
  const r = rows(d, C).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(k === 'Amount' ? '₹' + inr(d.amount) : v)}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Receipt ${esc(d.receiptNo)} · ${esc(C.siteName)}</title><link rel="icon" href="/favicon.png"><link rel="stylesheet" href="/style.css"></head>
<body class="receipt-page"><main class="wrap narrow">
<div class="no-print receipt-actions"><a class="btn" href="${esc(links.pdf)}">Download PDF</a><button class="btn btn-ghost" type="button" onclick="window.print()">Print</button><a class="btn btn-ghost" href="/">Back to site</a></div>
<article class="receipt">
  <header><img src="/logo-mark.webp" alt="" width="72" height="72"><div><h1><span lang="hi">${esc(C.siteNameHi)}</span> · ${esc(C.siteName)}</h1>
  <p>${esc(C.address)}<br>${esc(C.email)} · ${esc(C.phone)}</p>${C.regInfo ? `<p class="reg">${esc(C.regInfo)}</p>` : ''}</div></header>
  <h2>Donation Receipt</h2>
  <table>${r}</table>
  ${links.manage ? `<p class="fine no-print"><a href="${esc(links.manage)}">Manage or stop your monthly donation</a></p>` : ''}
  <p class="thanks-line">Thank you for your kindness. Your donation gives a rescued animal shelter and a full meal.</p>
  <p class="fine">This is a computer-generated receipt and does not need a signature.</p>
</article></main></body></html>`;
}

// ---------- PDF (A4, built by hand: Helvetica text + logo) ----------
const LOGO = (() => { try { return fs.readFileSync(path.join(__dirname, 'receipt-logo.jpg')); } catch { return null; } })();
// Standard PDF fonts cannot show Hindi or other scripts: keep plain characters only.
const pdfText = (s) => String(s ?? '').normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/[\\()]/g, (c) => '\\' + c);

function receiptPdf(d, C) {
  const W = 595, H = 842, L = 56;
  const ops = [];
  const text = (x, y, size, s, bold) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfText(s)}) Tj ET`);
  const color = (r, g, b) => ops.push(`${r} ${g} ${b} rg ${r} ${g} ${b} RG`);
  const brown = () => color(0.353, 0.157, 0.078);
  const ink = () => color(0.165, 0.102, 0.071);
  const muted = () => color(0.42, 0.353, 0.314);
  // wraps long values to fit the column
  const wrap = (s, max) => { const out = []; let line = ''; for (const w of String(s).split(' ')) { if ((line + ' ' + w).trim().length > max) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); } if (line) out.push(line); return out; };

  let y = H - 60;
  if (LOGO) ops.push(`q 64 0 0 64 ${L} ${y - 50} cm /Im1 Do Q`);
  brown(); text(L + 80, y - 10, 22, C.siteName, true);
  muted(); text(L + 80, y - 28, 10, C.address); text(L + 80, y - 42, 10, `${C.email}   ${C.phone}`);
  if (C.regInfo) text(L + 80, y - 56, 10, C.regInfo);
  y -= 96;
  brown(); ops.push(`${L} ${y} m ${W - L} ${y} l 1.5 w S`);
  y -= 34; text(L, y, 18, 'DONATION RECEIPT', true);
  y -= 26;
  for (const [k, v] of rows(d, C)) {
    const lines = wrap(v, 52);
    muted(); text(L, y, 11, k);
    ink(); lines.forEach((ln, i) => text(L + 150, y - i * 15, 11, ln, k === 'Amount' || k === 'Receipt No.'));
    y -= 15 * lines.length + 9;
    color(0.925, 0.894, 0.847); ops.push(`${L} ${y + 13} m ${W - L} ${y + 13} l 0.5 w S`);
  }
  y -= 20; brown(); text(L, y, 12, 'Thank you for your kindness.', true);
  y -= 16; muted(); text(L, y, 10, 'Your donation gives a rescued animal shelter and a full meal.');
  y -= 30; text(L, y, 9, 'This is a computer-generated receipt and does not need a signature.');

  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>${LOGO ? ' /XObject << /Im1 7 0 R >>' : ''} >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets = [];
  let pos = chunks[0].length;
  const add = (buf) => { chunks.push(buf); pos += buf.length; };
  objs.forEach((o, i) => { offsets.push(pos); add(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'binary')); });
  if (LOGO) {
    offsets.push(pos);
    add(Buffer.from(`7 0 obj\n<< /Type /XObject /Subtype /Image /Width 240 /Height 240 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${LOGO.length} >>\nstream\n`, 'binary'));
    add(LOGO); add(Buffer.from('\nendstream\nendobj\n', 'binary'));
  }
  const xref = pos;
  let x = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) x += String(o).padStart(10, '0') + ' 00000 n \n';
  x += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  add(Buffer.from(x, 'binary'));
  return Buffer.concat(chunks);
}

const pdfName = (d) => `Receipt-${String(d.receiptNo).replace(/[^\w-]+/g, '-')}.pdf`;

// ---------- email ----------
function makeMailer(C) {
  if (!(C.smtp.host && C.smtp.user && C.smtp.pass)) return null;
  let nodemailer;
  try { nodemailer = require('nodemailer'); } catch { console.log('nodemailer not installed: run npm install to send receipt emails.'); return null; }
  const t = nodemailer.createTransport({ host: C.smtp.host, port: C.smtp.port, secure: C.smtp.port === 465, auth: { user: C.smtp.user, pass: C.smtp.pass } });
  return (msg) => t.sendMail({ from: C.smtp.from || C.smtp.user, ...msg });
}

function donorEmail(d, C, links) {
  const name = d.name || 'friend';
  const monthly = d.kind === 'monthly';
  const monthlyText = monthly ? `\nYou give Rs. ${inr(d.amount)} every month as a monthly friend of ${C.siteName}.\nTo change or stop it at any time: ${links.manage}\n` : '';
  const monthlyHtml = monthly ? `<p>You give <b>₹${inr(d.amount)} every month</b> as a monthly friend of ${esc(C.siteName)}. You can <a href="${esc(links.manage)}" style="color:#5a2814">stop it at any time</a>.</p>` : '';
  const text = `Dear ${name},

Thank you for your ${monthly ? 'monthly ' : ''}donation of Rs. ${inr(d.amount)} to ${C.siteName}.
Your kindness gives a rescued cow or dog shelter and a full meal.
${monthlyText}
Receipt No.: ${d.receiptNo}
Payment ID: ${d.paymentId}
Date: ${istDate(d.paidAt)}

Your receipt is attached as a PDF. You can also view it any time here:
${links.page}

If you have any question, just reply to this email.

With gratitude,
${C.siteName}
${C.phone}`;
  const html = `<div style="font-family:Arial,sans-serif;color:#2a1a12;max-width:560px">
<p>Dear ${esc(name)},</p>
<p>Thank you for your donation of <b>₹${inr(d.amount)}</b> to <b>${esc(C.siteName)}</b>.<br>Your kindness gives a rescued cow or dog shelter and a full meal. 🙏</p>
<p style="background:#fbf7ef;padding:12px 16px;border-radius:8px">Receipt No.: <b>${esc(d.receiptNo)}</b><br>Payment ID: ${esc(d.paymentId)}<br>Date: ${esc(istDate(d.paidAt))}</p>
${monthlyHtml}
<p>Your receipt is attached as a PDF. You can also <a href="${esc(links.page)}" style="color:#5a2814">view or download it here</a> any time.</p>
<p>With gratitude,<br>${esc(C.siteName)}<br>${esc(C.phone)}</p></div>`;
  return { to: d.email, replyTo: C.email, subject: monthly ? `Thank you for this month's gift! Receipt ${d.receiptNo}` : `Thank you! Your donation receipt ${d.receiptNo}`, text, html };
}

module.exports = { amountInWords, financialYear, nextReceiptNo, makeTokens, receiptHtml, receiptPdf, pdfName, makeMailer, donorEmail, inr, istDate };
