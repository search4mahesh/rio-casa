# Rio Casa — Go-Live Checklist

What stands between the current production deployment and taking real bookings.
Compiled 2026-12-05 from end-to-end testing of `rio-casa.vercel.app`.

**The product is built.** Direct bookings (the website's own engine) and OTA
distribution (AioSell channel manager) are both coded, tested and deployed.
Almost everything below is **configuration in the Vercel project**, not code —
set the value, then **redeploy** (any `NEXT_PUBLIC_*` variable is baked into the
browser bundle at build time, so a change only takes effect on the next deploy).

Set a variable at: Vercel → Project `rio-casa` → Settings → Environment
Variables (Production). Each bug id (B-84 …) is in `BUGS.md`.

---

## 0. The domain — several items below depend on it

- [x] **Register `riocasa.in`** — done 2026-12-15 at GoDaddy (Vercel does not
  sell `.in`). The site already publishes `info@riocasa.in` and sends email from
  `@riocasa.in`, so until the rest is done *(B-92, High)* guest mail bounces:
  - [x] Attach it to the Vercel project (`www` redirects to it) and set
        `NEXT_PUBLIC_SITE_URL` (§2).
  - [x] KYC done at GoDaddy; the registry lifted `client hold` 2026-12-15.
  - [x] DNS records at GoDaddy (DNS stays there, not at Vercel): `A @ 216.198.79.1` and
        `CNAME www 5f61355f128ce117.vercel-dns-017.com`. HTTPS certificate issued
        by Vercel for both names, auto-renewing; site verified on `https://riocasa.in`.
  - [ ] Set up mailboxes — at least `info@` and `bookings@` (Google Workspace,
        Zoho Mail, or free forwarding to an existing inbox).
  - [ ] Verify the domain in **Resend** (add the DNS records it gives you) so
        confirmation emails can send from `EMAIL_FROM`.
  - [ ] Check `EMAIL_RESORT` in Vercel names a mailbox someone reads.

---

## 1. Blockers — a guest cannot pay until these are set

- [x] **Razorpay test keys** — *(B-84, fixed 2026-12-05)* — set in Vercel and
  verified end to end (see §4).
- [ ] **Razorpay live keys** — once KYC is approved, generate **Live Mode** keys
  and replace all three, then redeploy with the build cache off:
  - `RAZORPAY_KEY_ID`
  - `RAZORPAY_KEY_SECRET`
  - `NEXT_PUBLIC_RAZORPAY_KEY_ID` *(baked into the bundle — redeploy after)*
- [ ] **Automatic capture is on** — orders are created without a capture flag,
  so the account setting decides. The test payment came back `authorized`; in
  the Razorpay dashboard, Transactions → Payments → `pay_U8NUJrkudzlU95` should
  read **Captured**, and Account & Settings → Payment capture should be
  **Automatic**. An authorised-but-uncaptured payment is auto-refunded after a
  few days while the booking still reads `paid`.
- [ ] **Resend key** — *(B-93, High)* `RESEND_API_KEY` in Vercel is rejected
  ("API key is invalid"), so no guest gets a confirmation email. Set a real key;
  sending from `@riocasa.in` also needs §0.

- [ ] **Razorpay webhook** — *(B-87, Medium)*
  Without it, a guest who closes the tab after paying is left unconfirmed until
  the hold sweep.
  - [ ] Set `RAZORPAY_WEBHOOK_SECRET` in Vercel (this is the value you type into
        the Razorpay dashboard, **not** the key secret).
  - [ ] In the Razorpay dashboard, create a webhook pointing at
        `https://<your-domain>/api/payment/webhook`, subscribed to
        `payment.captured` (optionally `order.paid`), with that same secret.
  - [ ] Confirm it works: `npx tsx scripts/verify-webhook.ts` (safe against
        production — it settles nothing).

---

## 2. Live but wrong — set to the real values

- [x] **Site URL** — *(B-85, fixed 2026-12-15)* — `NEXT_PUBLIC_SITE_URL` is
  `https://riocasa.in`; canonical, sitemap and robots.txt verified after the redeploy.

- [ ] **WhatsApp number** — *(B-86, Medium)*
  `NEXT_PUBLIC_WHATSAPP_NUMBER` is the placeholder `919876543210`, which belongs
  to a real stranger — every "Chat on WhatsApp" button sends them a guest's
  enquiry. Set the real number (country code, no `+`), or clear the variable to
  hide the button. Redeploy.

- [ ] **Published phone number** — *(B-80, High)*
  The placeholder `+91 98765 43210` appears in the footer, `/contact`, the
  step-4 booking terms ("to change or cancel this booking, call us on …"), the
  confirmation page and the confirmation email. The real number has to be set
  wherever `PROPERTY.phone` reads from — confirm the source and update it.

---

## 3. Things only the owner can provide / decide

- [x] **GST off** — the firm has no GSTIN and has not applied (owner,
      2026-12-16), so the site charges, shows and invoices no GST (B-101).
- [ ] **When the firm registers for GST** — set `gstRegistered: true` in
      `lib/property.ts` and `HOTEL_GSTIN` in Vercel to the **real registered
      GSTIN**, together. It is snapshotted onto every tax invoice at check-out
      and cannot be corrected on an invoice already issued (that is exactly what
      B-62 was — 35 invoices went out under a placeholder). If any invoices were
      issued under a wrong value, `prisma/repair-invoice-gstin.ts --apply` fixes
      the stored rows.

- [ ] **Email sending** — if guests should receive confirmation emails and staff
      the contact-form notifications, confirm `RESEND_API_KEY` is live and the
      `EMAIL_FROM` domain is **verified in Resend** (an unverified sender is
      rejected — the class of problem B-72 fixed).

- [ ] **Admin passwords** — the four staff logins were reset to random values on
      2026-12-05 during testing (stored locally in `.env` under `SHOT_*`). Log
      in and change each to one of the owner's choosing via the panel's own
      change-password screen. Accounts: `admin@` (owner), `manager@`,
      `frontdesk@`, `housekeeping@riocasa.in`.

- [ ] **Map pin (optional)** — set `NEXT_PUBLIC_HOTEL_LATITUDE` and
      `NEXT_PUBLIC_HOTEL_LONGITUDE` if the property's exact coordinates should
      appear in search-result structured data. Omitted, the site simply makes no
      `geo` claim (safer than a wrong pin).

---

## 4. Before announcing — one real end-to-end test

**Test mode — passed 2026-12-05.** `BK-20270210-001` (Standard, 10–11 Feb 2027,
₹4,500 + ₹540 GST = ₹5,040) went through the live site: wizard → booking created
→ Razorpay checkout → test net-banking payment → `/api/payment/verify` →
"Booking Confirmed!" page → database `confirmed`/`paid`, one `completed` payment
row, guest totals and audit log (`booking_created`, `payment_received`) written
→ cancelled by a manager → room offered again, guest totals back to 0.
**Failed:** the confirmation email (B-93), while the page claimed it was sent
(B-94).

Still to do with **live** keys, since test mode moves no real money:

- [ ] Make one real low-value booking through the website and pay it.
- [ ] Confirm the whole chain fires: **payment captured → confirmation page →
      confirmation email → invoice raised at check-out**.
- [ ] Cancel/refund that test booking afterward.

Until this passes, nothing confirms real money moves correctly end to end.

---

## 5. AioSell channel manager — only when taking OTAs live

Built and inert (no `AIOSELL_*` variables set). Direct bookings do **not** depend
on it; you can launch the website first and do this later. Only the channel
manager is used — not AioSell's booking engine or PMS. Full detail in
`CHANNEL-MANAGER-PLAN.md`.

- [ ] Set the `AIOSELL_*` variables (eight of them — see `.env.example`).
- [ ] **Map AioSell's rooms and rates to the real inventory** — the sandbox is a
      generic ~30-room property; Rio Casa is 9 rooms across 4 types at
      ₹4,500–7,500. The counts the app pushes are per room type and must line up
      with what AioSell sells.
- [ ] Register the AioSell reservation webhook and set the two
      `AIOSELL_WEBHOOK_*` secrets.
- [ ] Make sure AioSell's own **Booking Engine is off** — Rio Casa has its own.
- [ ] Verify: `npx tsx scripts/verify-aiosell.ts` (read-only unless `--push`).

---

## What was already verified working (2026-12-05)

Public site (all pages, phone + desktop), booking wizard through all four steps,
server-side pricing and GST, a test-mode Razorpay payment settled end to end,
availability (144-check inventory verifier), the
contact form, admin panel across all four roles, role-based access control,
login rate-limiting, security headers, performance, and data integrity. Unit
suite: 1008 passing. The remaining gaps are configuration: live payment keys,
email (Resend + the domain), and the placeholder contact details.
