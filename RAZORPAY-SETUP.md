# Razorpay setup for Parmarth, using your existing Divyrs account

Razorpay's menus get renamed from time to time. If a name below doesn't match,
look in **Account & Settings** in the left menu, or search the dashboard.

## Read this first: using the Divyrs account

It works technically, but know what it means:

- **The money settles into the Divyrs bank account** and counts as Divyrs income for tax
  and GST. Your receipts show the Parmarth name, but the money legally reaches Divyrs.
- **You cannot give 80G tax benefit** on these receipts. 80G only works for money received
  by a registered trust or society in its own bank account.
- **Razorpay approved Divyrs as a software business.** Accepting donations on it may lead
  Razorpay to ask questions or pause settlements. Tell them before you go live (step 2).

This is fine for starting small and testing. Once Parmarth has its own trust registration,
PAN and bank account, open a **separate Razorpay account for the trust** (Razorpay
onboards NGOs with the trust deed, trust PAN and 12A/80G certificates) and just change the
keys in `.env`. No code change is needed. Talk to your CA before taking large amounts.

## 1. Reuse the Divyrs API keys. Do not generate new ones

1. Open the Divyrs server's `.env` and copy `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
2. Paste them into Parmarth's `.env`.

⚠️ **Do not press "Regenerate key"** in Razorpay (Account & Settings → API Keys). That
replaces the key, and Divyrs payments stop working until you update Divyrs too.
Razorpay shows the secret only once, so the Divyrs `.env` is where to get it.

## 2. Add the Parmarth website to the account

1. Razorpay Dashboard → **Account & Settings** → **Website and app details** (or
   "Business website details").
2. Add your Parmarth address, e.g. `https://parmarth.org`.
3. If the dashboard doesn't let you add a second website, open **Help / Support** →
   raise a ticket: "Please allow payments from my second website `https://...`,
   a donation page run by me." Razorpay may review the site. It already has the contact
   details, privacy, terms and refund policy pages they check for.

## 3. Add a webhook for Parmarth (keep the Divyrs one as it is)

1. **Account & Settings** → **Webhooks** → **Add new webhook**.
2. Webhook URL: `https://YOUR-PARMARTH-SITE/api/webhook`
3. Secret: make up a long random string (`openssl rand -hex 32`) and put the same value
   in Parmarth's `.env` as `RAZORPAY_WEBHOOK_SECRET`.
4. Active events: tick **payment.captured** and **order.paid**, and for monthly giving all
   of these: **subscription.authenticated**, **subscription.activated**,
   **subscription.charged**, **subscription.pending**, **subscription.halted**,
   **subscription.cancelled**, **subscription.completed**.
5. Save. Do not edit or delete the existing Divyrs webhook.

Each webhook receives every payment on the account. That's safe: Parmarth ignores Divyrs
payments and Divyrs ignores Parmarth payments, because each only acts on its own orders.

## 4. Check automatic capture

**Account & Settings** → **Payment capture** → it should be **Automatic**. Divyrs most
likely already uses this. With manual capture, donations would be refunded after a few days.

## 5. Payment methods

**Account & Settings** → **Payment methods**. UPI, cards, net banking and wallets are on
by default for most accounts. Anything greyed out can be requested from the same page.

## 5b. Turn on Subscriptions (needed for monthly giving)

1. In the left menu, open **Subscriptions**. If it asks you to activate it, follow the
   steps or request access. On some accounts Razorpay enables it after a short review.
2. If you can, also ask for **UPI Autopay** (in Payment methods, or via support), so donors
   can give monthly by UPI and not only by card.
3. You don't need to create plans by hand. The site creates one plan per monthly amount
   (e.g. "Parmarth monthly donation ₹500") the first time someone chooses it.

Until Subscriptions is on, one-time donations work as usual; a donor who picks Monthly sees
"Could not start monthly giving" and can give one-time instead.

## 6. Test before going live

1. At the top of the dashboard, switch to **Test mode**.
2. **Account & Settings** → **API Keys** → generate **test** keys (they start with
   `rzp_test_`; this doesn't touch your live keys) and put them in Parmarth's `.env`.
3. Add a webhook in test mode as well (step 3, same URL).
4. Make a donation on the site. For UPI, use the test ID `success@razorpay`. For cards,
   use a test card from Razorpay's docs page "Test Card Details".
5. Check: the thank-you box shows **Download receipt**, the PDF opens, the receipt email
   arrives, and `/admin?key=...` lists the donation.
6. Then switch the form to **Monthly** and do the same. Check that the email has the
   "stop it at any time" link, that the link opens your monthly page, and that
   **Stop monthly donation** cancels it (it then shows as cancelled under Subscriptions
   in the Razorpay dashboard). In test mode, Razorpay lets you trigger the next month's
   charge early from the subscription's page.
7. Switch back to live mode and put the **live** Divyrs keys and live webhook secret in `.env`.

## 7. Email settings (for receipts)

Use the same mailbox settings as Divyrs, or a new mailbox such as `receipts@yourdomain`:

```
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=receipts@yourdomain.org
SMTP_PASS=the mailbox password
MAIL_FROM=Parmarth <receipts@yourdomain.org>
ADMIN_EMAIL=you@yourdomain.org
RECEIPT_SECRET=a long random string, set once and never changed
```

Then run `npm install` once and restart. Without these settings the site still works and
donors can download their receipt, but no email is sent.

Razorpay also sends its own payment confirmation (SMS and email) to the donor. That's
normal and comes in addition to your receipt.

## 8. Tell donations and Divyrs payments apart

Every Parmarth order carries the note `site: Parmarth` and `purpose: Donation`. In
**Transactions → Payments**, open a payment to see it. Your Parmarth admin page
(`/admin?key=...`) lists only donations, with receipt numbers.
