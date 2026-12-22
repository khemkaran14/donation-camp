// Makes the WhatsApp images: node marketing/render-cards.js [photo.jpg]
// With a photo (a real rescued cow or dog from your shelter), it replaces the logo in the middle.
// Real photos get far more replies than graphics, so add one as soon as you have it.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const pub = path.join(__dirname, '..', 'public');
const dataUri = (f, type) => `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;
const mark = dataUri(path.join(pub, 'logo-mark.webp'), 'image/webp');
const photoArg = process.argv[2];
const photo = photoArg ? dataUri(photoArg, /\.png$/i.test(photoArg) ? 'image/png' : 'image/jpeg') : null;

const TEXT = {
  hi: {
    brand: 'परमार्थ',
    h1: 'वो माँग नहीं सकते।<br>आप दे सकते हैं।',
    sub: 'भूख से छोड़ी गई गायें। मार खाकर सड़क पर पड़े कुत्ते।<br>इन्हें आश्रय और रोज़ का भोजन चाहिए।',
    chipNote: '₹20 — एक कप चाय से भी कम',
    cta: 'अभी दान करें',
    ctaSub: 'लिंक नीचे संदेश में है ↓',
    foot: 'UPI · कार्ड · नेट बैंकिंग  |  Razorpay से सुरक्षित भुगतान',
  },
  en: {
    brand: 'परमार्थ',
    h1: 'They can’t ask for help.<br>You can give it.',
    sub: 'Cows left to starve. Dogs beaten on the road.<br>They need a shelter and a daily meal.',
    chipNote: '₹20 — less than a cup of tea',
    cta: 'Donate now',
    ctaSub: 'Link is in the message below ↓',
    foot: 'UPI · Cards · Net banking  |  Secure payment by Razorpay',
  },
};

const html = (t, lang) => `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; }
body { width: 1080px; height: 1350px; background: #fbf7ef; color: #2a1a12; font-family: "Noto Sans Devanagari", "Noto Sans", sans-serif; display: flex; flex-direction: column; overflow: hidden; }
.top { display: flex; align-items: center; gap: 18px; padding: 48px 64px 0; }
.top img { width: 96px; height: 96px; }
.top span { font-size: 58px; font-weight: 700; color: #5a2814; }
h1 { font-size: ${lang === 'hi' ? 92 : 80}px; line-height: 1.22; font-weight: 800; color: #5a2814; padding: 36px 64px 0; letter-spacing: -.01em; }
.sub { font-size: 34px; line-height: 1.5; color: #6b5a50; padding: 22px 64px 0; }
.visual { flex: 1; display: flex; align-items: center; justify-content: center; padding: 26px 64px; min-height: 0; }
.visual .ring { height: 100%; max-height: 400px; aspect-ratio: 1; border-radius: 50%; background: radial-gradient(circle, #fff 0%, #f6ecdd 70%); display: flex; align-items: center; justify-content: center; }
.visual .ring img { width: 82%; height: 82%; }
.visual .photo { width: 100%; height: 100%; border-radius: 28px; object-fit: cover; box-shadow: 0 10px 30px rgba(90,40,20,.18); }
.chips { display: flex; gap: 14px; justify-content: center; padding: 0 64px; }
.chip { font-size: 40px; font-weight: 700; padding: 12px 26px; border: 3px solid #5a2814; border-radius: 16px; color: #5a2814; background: #fff; }
.chip.hot { background: #e8a93c; border-color: #e8a93c; color: #2a1a12; }
.note { text-align: center; font-size: 30px; color: #4f7a28; font-weight: 700; padding: 14px 0 26px; }
.cta { background: #5a2814; color: #fff; text-align: center; padding: 30px 40px 28px; }
.cta b { display: block; font-size: 64px; font-weight: 800; line-height: 1.2; }
.cta span { display: block; font-size: 32px; color: #f3d9b8; margin-top: 4px; }
.foot { background: #431d0e; color: #d8cabd; text-align: center; font-size: 24px; padding: 14px; }
</style></head><body>
<div class="top"><img src="${mark}"><span>${t.brand}</span></div>
<h1>${t.h1}</h1>
<p class="sub">${t.sub}</p>
<div class="visual">${photo ? `<img class="photo" src="${photo}">` : `<div class="ring"><img src="${mark}"></div>`}</div>
<div class="chips"><span class="chip hot">₹20</span><span class="chip">₹50</span><span class="chip">₹100</span><span class="chip">₹500</span><span class="chip">₹1000</span></div>
<p class="note">${t.chipNote}</p>
<div class="cta"><b>${t.cta}</b><span>${t.ctaSub}</span></div>
<div class="foot">${t.foot}</div>
</body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
  for (const lang of ['hi', 'en']) {
    await page.setContent(html(TEXT[lang], lang), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const out = path.join(__dirname, `whatsapp-${lang}.jpg`);
    await page.screenshot({ path: out, type: 'jpeg', quality: 90 });
    console.log('wrote', out);
  }
  await browser.close();
})();
