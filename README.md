# परमार्थ · Parmarth: donation website

A one-page site that shows two videos about cruelty to cows and dogs, takes donations
through Razorpay (₹20, ₹50, ₹100, ₹200, ₹500, ₹1,000, ₹5,000 or any amount from ₹10) and
collects testimonials that you approve before they appear.

Donors can give once or **monthly** (`परमार्थ मित्र`, ₹50–₹15,000 a month by UPI Autopay
or card, through Razorpay Subscriptions). Monthly donors get a receipt every month and a
private link to stop any time; the admin page lists them under "Monthly friends".

Every donor gets a receipt (numbered `PRM/2026-27/0001`, with amount in words, PAN and
payment ID): on screen after paying, as a PDF download, and by email. Donors can find old
receipts at `/receipt` with their payment ID and email or phone.

Node.js 20 or newer. Run `npm install` once (for sending emails).

**Razorpay and email setup: see [RAZORPAY-SETUP.md](RAZORPAY-SETUP.md).**

## Run

```bash
npm install
cp .env.example .env      # fill in name, contact, videos, Razorpay keys, ADMIN_KEY, email
npm start                 # http://127.0.0.1:3200
npm test                  # tests
```

## Setup checklist

1. **Videos**: upload your two videos to YouTube (Unlisted is fine) and put the links in
   `VIDEO_1` and `VIDEO_2`. The page blurs the thumbnail behind a "viewer discretion" notice
   and loads YouTube only when someone taps play.
2. **Razorpay**: create keys in Razorpay Dashboard → Account & Settings → API Keys. Start
   with `rzp_test_` keys, make a test donation, then switch to live keys.
   - Add a webhook: URL `https://YOUR-DOMAIN/api/webhook`, events `payment.captured` and
     `order.paid`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`. This records donations
     even if the donor closes the browser right after paying.
   - Make sure payments are set to **auto-capture** (Account & Settings → Payment capture).
   - Razorpay reviews your website before going live. The page already has contact details,
     privacy, terms and refund policies (in the "Policies" section). Check that the text
     matches how you actually work.
3. **Admin**: set a long random `ADMIN_KEY`, then open `/admin?key=YOUR_KEY` to approve,
   hide or delete testimonials and see all donations with totals.
4. **80G / trust details**: put your registration number in `REGISTRATION_INFO`. Donor PAN
   (optional field) is saved with each donation so you can issue tax receipts.

## Hosting

Run it behind Nginx or Caddy with HTTPS (Razorpay requires HTTPS for live payments) and
set `TRUST_PROXY=1`. Keep the `data/` folder: `donations.json` and `testimonials.json` live
there. Back it up regularly. With PM2: `pm2 start server.js --name seva`.

## YouTube ad campaign tips

- Use the site URL as the ad's final URL; add `#donate` to land people straight on the form.
- Add UTM tags (e.g. `?utm_source=youtube&utm_campaign=seva`) to see results in analytics.
- Keep the video ads themselves within YouTube's policy on graphic content: show the
  rescue and the care more than the cruelty, or the ads may be limited or rejected.

## Files

```
server.js            server: page, Razorpay orders + verification + webhook, testimonials, admin
receipts.js          receipt numbers, receipt page, PDF and email
public/index.html    the page (placeholders like {{SITE_NAME}} are filled from .env)
public/style.css     styles
public/app.js        amount picker, Razorpay checkout, testimonials
data/                saved donations and testimonials (not committed)
```
