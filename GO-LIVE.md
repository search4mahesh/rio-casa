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

## 1. Blockers — a guest cannot pay until these are set

- [ ] **Razorpay live keys** — *(B-84, Critical)*
  Currently placeholders, so every booking fails at the payment step with
  "We could not start the payment." Set all three to the real values from the
  Razorpay dashboard, then redeploy:
  - `RAZORPAY_KEY_ID`
  - `RAZORPAY_KEY_SECRET`
  - `NEXT_PUBLIC_RAZORPAY_KEY_ID` *(baked into the bundle — redeploy after)*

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

- [ ] **Site URL** — *(B-85, High)*
  `NEXT_PUBLIC_SITE_URL` is `http://localhost:3000`, so every shared link, SEO
  canonical, Open Graph preview and sitemap entry points at a laptop. Set it to
  the production origin (e.g. `https://riocasa.in`), then redeploy. Verify the
  home page's `<link rel="canonical">` and the `/sitemap.xml` URLs afterward.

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

- [ ] **GSTIN** — confirm `HOTEL_GSTIN` in Vercel is the property's **real
      registered GSTIN**. It is snapshotted onto every tax invoice at check-out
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

The paid path has **never run on production**, because the payment keys have
always been placeholders. Once section 1 is done:

- [ ] Make one real low-value booking through the website and pay it.
- [ ] Confirm the whole chain fires: **payment captured → confirmation page →
      confirmation email → GST invoice raised at check-out**.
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
server-side pricing and GST, availability (144-check inventory verifier), the
contact form, admin panel across all four roles, role-based access control,
login rate-limiting, security headers, performance, and data integrity. Unit
suite: 1008 passing. The only functional gap is the payment configuration above.
