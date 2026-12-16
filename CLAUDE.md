# Rio Casa Resort Website — CLAUDE.md

## Project Overview
Full-featured resort website for **Rio Casa**, Mahabaleshwar, Maharashtra.
Goals: direct bookings, brand presence, event promotion.

## Known bugs — `BUGS.md`
Defects live in `BUGS.md`, with stable ids (`B-04`) you can cite in commit
messages. Both tables are worth reading: Open is what is still wrong, and Fixed
records what each bug actually did. **Read it before starting on anything
money-, date- or promo-shaped**, so you can tell a deliberate decision from a
regression you are about to reintroduce.

Maintain it as you go: log what you find but do not fix, move entries to the
Fixed table when you do, and delete ones that turn out to be wrong. Every entry
names a concrete failure — input, wrong output. Code-quality observations with
no failure attached belong in a `/simplify` pass, not there.

## Tech Stack
- **Next.js 14** — App Router, TypeScript, `app/` directory
- **Tailwind CSS v3** — design tokens in `tailwind.config.js`
- **next-intl** — string store only. **English (`en`) is the only locale.**
- **Prisma 7 + PostgreSQL** (Neon) — bookings, rooms, blog, testimonials
- **Razorpay** — payments (cards, UPI, net banking)
- **Resend** — transactional booking confirmation emails
- **Framer Motion** — page/section animations
- **React Hook Form + Zod** — all form validation

## Directory Structure
```
app/                  Next.js App Router pages
  layout.tsx          Root layout with metadata
  page.tsx            Home page
  globals.css         Tailwind + Google Fonts import
  api/                API routes only (no UI)
    booking/          POST create-booking, GET availability
    payment/          POST verify Razorpay signature
    contact/          POST contact form
components/
  layout/             Navbar, Footer, WhatsAppButton
  sections/           Hero, RoomGrid, FeaturedRooms, Testimonials, etc.
  booking/            BookingWizard, DatePicker, RoomSelector, PaymentStep
  ui/                 Shared primitives (Button, Card, Input, Badge)
lib/
  prisma.ts           Prisma client singleton
  razorpay.ts         Razorpay SDK wrapper
  i18n.ts             (handled by next-intl root i18n.ts)
messages/
  en.json             All UI strings — NEVER hardcode text
prisma/
  schema.prisma       DB schema (Room, Booking, Testimonial, BlogPost)
```

## Strict Rules
1. **No hardcoded UI text** — every visible string must use `useTranslations()` from next-intl
2. **Tailwind only** — no inline styles, no CSS modules (except globals.css for @layer)
3. **Server Components by default** — only add `"use client"` when you need interactivity or hooks
4. **Zod schemas** — validate all API request bodies at the route handler level
5. **Prisma via singleton** — app code always imports `prisma` from `@/lib/prisma`.
   Standalone scripts in `prisma/` use `makeScriptClient()` from
   `prisma/script-client.ts`. Never construct `new PrismaClient()` directly —
   under Prisma 7 it does not even compile without a driver adapter.

## Design Tokens (Tailwind)
```
primary          #4A6741  (forest green)
accent           #8B6914  (golden brown)
earth-bg         #F5F0E8  (warm cream background)
earth-text       #2C2416  (dark earth text)
earth-white      #FDFAF5  (off-white)
font-serif       Cormorant Garamond
font-sans        DM Sans
font-deva        Noto Sans Devanagari (Hindi/Marathi)
```

## Component Classes (globals.css)
```
.btn-primary          Green filled button (public site)
.btn-outline          Green outline button (public site)
.btn-admin            Admin action button — appearance only; keep your own
                      layout utilities (flex-1, w-full, px-4 py-2) alongside it
.section-heading      Serif h2/h3 style
.section-subheading   Italic serif subtitle
.container-resort     max-w-7xl centered with padding
```
Use the design tokens above, never raw hex (`bg-primary`, not `bg-[#4A6741]`).
Exceptions are third-party brand colours (WhatsApp green, Razorpay theme).

## Keyboard and screen reader
The guest-facing site had none of this. Each item below names what a person
could not do, not a rule that was broken.

### The focus indicator is defined once, in `globals.css`
`:focus-visible` gives **every** focusable element a two-tone ring: a light
halo against the element and a dark outline outside it. Twelve controls — the
contact form, both date forms, all four steps of the wizard — carried
`focus:outline-none` paired with nothing but `focus:border-primary`, so a
keyboard user got a 1px border changing colour where a focus ring belongs. The
admin panels had been doing it correctly with `focus:ring-2` the whole time,
which is why it survived: it looks handled if you grep for the string rather
than for the pairing.

- **Two tones, because no single colour survives every ground.** The site puts
  focusable elements on cream pages, on a dark footer, over the hero photograph
  and inside filled green buttons. A `currentColor` outline was tried first and
  fails the last one outright — on `.btn-primary` `currentColor` is white, and
  at a 2px offset that lands on the cream card behind it at about 1.05:1.
- **`.input-resort` is the form-control class**, appearance only, with layout
  utilities kept alongside it the way `.btn-admin` works. It deliberately sets
  no `outline-none`: opting out of the indicator has to be said on purpose.
- `__tests__/unit/components/focus-visible.test.ts` fails the build if
  `outline-none` reappears anywhere guest-facing. Its allowlist has one entry,
  `<main>`, which is a scroll target for the skip link rather than a control.

### Every page starts with a way past the header
`components/layout/SkipLink.tsx`, the first tab stop everywhere. Reaching the
content of any page took eight tab stops — seven nav links and Book Now — on
every page visited. It must *become visible* when focused: a skip link that
stays `sr-only` is worse than none, because a sighted keyboard user watches
their focus disappear into nothing. `<main>` carries `tabIndex={-1}` so focus
actually lands there; several browsers scroll to the fragment but leave focus
in the link, and the next Tab then walks back through the nav.

### The navbar says where you are
`aria-current="page"` plus weight and an underline. Neither existed, so the
only way to tell which of seven pages you were on was to read the heading. A
section link stays lit for its children (`/rooms` for `/rooms/family`), and
`/en/rooms` normalises to `/rooms` before comparing — a nav that highlighted
nothing on the prefixed URLs would be wrong in exactly the case nobody checks.

The hamburger is a real disclosure: `aria-expanded`, `aria-controls`, and a
panel that stays in the DOM behind the `hidden` attribute, because
`aria-controls` naming an absent id is ignored. It closes on Escape and on any
navigation it did not initiate, and locks body scroll while open.

### The gallery viewer is not mouse-only
Tiles are `<button>`, not `<div onClick>` — the old markup was not in the tab
order, opened for no key, and announced as a photograph with no hint it did
anything. The overlay is a `role="dialog" aria-modal` with Escape, arrow keys,
a focus trap, focus restored to the tile that opened it, body-scroll lock, and
a swipe on touch.

- **The backdrop *is* the dialog.** Wrapping one in a `display: contents`
  element lays out correctly but is known to drop the ARIA role in some
  engines — and that role is the only thing making this announce as a modal.
- **The trap is not optional.** Without it Tab walks into the grid underneath,
  which is still in the document and now behind a full-screen overlay, so focus
  goes somewhere the guest can neither see nor recover from.
- `__tests__/unit/components/gallery-lightbox.test.tsx` asserts the behaviour a
  keyboard user gets, not the attributes.

### Tap targets are 44px, and the class says so once
`.stepper-button` in `globals.css` is the −/+ pair on both of the wizard's
counters. The room steppers were 32px and the guest counter 36px — the two
most-pressed controls in the funnel, both under the guideline, and different
sizes from each other for no reason anyone had decided. One class rather than
four copies of the string, for the same reason `.input-resort` exists: two
counters with their own literal is how they came to differ in the first place.

The testimonial carousel had 10px dots, under even the 24px WCAG 2.5.8 floor,
as the only way through the set. Those were enlarged to 44px targets first;
**the carousel has since been removed outright** — the home page shows three
reviews as cards (`TESTIMONIALS_SHOWN`), and a control that does not exist has
no target size to get wrong. Do not bring back a rotator: it hid all but one
review behind controls, and three side by side is what a visitor actually reads.

`__tests__/unit/components/touch-targets.test.tsx` pins the stepper sizes and
that the reviews render as a static set. jsdom has no layout, so the size half
asserts classes rather than boxes — the regression being guarded against is
someone hand-writing a smaller size again, which is visible in the source.

### A page that pins its own action hides the WhatsApp button
`hasPinnedActionBar()` in `components/layout/WhatsAppButton.tsx`. The booking
wizard pins its running total and "Continue"; `/rooms/[slug]` pins the price and
"Book This Room". A floating button in that corner lands on the primary action,
and nudging it up by a fixed amount does not help — the wizard's bar grows with
the number of room types a party picks, so any offset is wrong for some
selection. On a narrow screen it steps aside entirely; desktop has the room and
keeps it. `/rooms` itself is deliberately not in the list: the catalogue pins
nothing.

**The room detail bar is `sticky`, not `fixed`** — same call as the wizard's, and
for the same reason: it releases at the end of the content instead of sitting
over the footer for the rest of the page. In flow the price and CTA sat at the
very end of a long single column, below the photographs, the description and
the full amenity list, so the one thing a guest came to do was several screens
past where they landed. That bar is the phone layout; on `lg` the pricing card
is a `sticky` side column beside the photographs, and the form inside it is
`StaySearchForm stacked` — the one-row layout does not fit 400px.

**One definition of the action, rendered twice.** `bookAction(className)` on the
detail page returns Book / See ‹date› / See what else is free from a single
branch. A pinned bar offering "Book This Room" for a room the card above just
said was taken is the failure that shape rules out.

### Anything that changes without being asked for is announced
`role="alert"` for failures, `role="status"` for progress, `aria-live` for
figures that rewrite in place. The pressure point is the room step: the party
tally (`2 rooms · sleeps 4 of 5`) is the *answer* to the −/+ press the guest
just made, and without a live region the only way to learn it was to go looking
for a line that had silently rewritten itself. Scope the region to the answer,
not the enclosing box — the itemised quote sits in the same panel, and wrapping
all of it reads the whole bill out again on every press.

**`prefers-reduced-motion` collapses the durations; it does not switch the
animations off.** The hero holds its content at `opacity-0` until an animation
reveals it, so `animation: none` would leave the first screen permanently
blank for exactly the people who asked for less movement. With
`animation-fill-mode: forwards` a 0.01ms run lands on the end state at once.
The delays are zeroed in the same block, or the content is merely invisible for
less long. Anything new that reveals itself by animating has to survive that
rule — check it with the OS setting on, not by reading the CSS.

## Shared UI (`components/ui/`)
- `Toast` + `useToast` — transient admin confirmations. One implementation;
  don't hand-roll toast state, timers, or markup in a panel.
- `Field` — a labelled form control. **Never write a bare `<label>` beside an
  input.** A label with no `htmlFor` names nothing: a screen reader announces an
  unlabelled box, and clicking the label does not focus the control. `Field`
  hands its child the id via a render prop, so the association cannot be
  forgotten:

  ```tsx
  <Field label="Phone *">{(id) => <input id={id} value={phone} onChange={…} />}</Field>
  ```

  Ids come from `useId()`, not the label text, so a form rendered twice on one
  page cannot collide. For a *group* of controls — radio sets, rows of buttons —
  a `<label>` is wrong entirely; use a `<span id>` plus
  `role="radiogroup"`/`"group"` and `aria-labelledby` on the container.
  `__tests__/unit/components/field-labels.test.tsx` fails the build if a bare
  label reappears anywhere under `components/admin` or `app/admin`.

## Talking to the API from the browser (`lib/api-client.ts`)

**Never call `fetch` + `res.json()` directly in a panel.** Use `apiJson`, the
browser-side companion to `lib/api-response.ts`:

```ts
const data = await apiJson<Promo[]>("/api/admin/promos");
if (data.success) setPromos(data.data);
else setLoadError(data.error);
setLoading(false);              // always reached
```

It does the fetch and the parse in one call that **cannot throw**, and returns
the same `{ success, data, error }` envelope the route sent. Two things it
guarantees that hand-written pairs did not:

- **`setLoading(false)` always runs.** `fetch` rejects when the network drops,
  and `res.json()` throws on an empty body — which is what an unhandled route
  error returns. Either one used to skip the line below it and leave the panel
  on "Loading…" until the page was reloaded (B-39).
- **`error` is always a non-empty string**, even when the response carried
  none, so `showToast(data.error)` cannot render `undefined`.

Read the payload as `data.data` — `ok(payload)` nests it, and storing the whole
envelope is how the Communications panel came to crash on `sendResult.errors`
(B-47).

A load that fails must not fall through to the panel's *empty* state: "No promo
codes yet" says the property has none, when in truth we never managed to ask.
Keep a `loadError` and render `ErrorState` from `components/ui/ErrorState.tsx`,
which shows the message and a "Try again" that re-runs the loader.

## Query params in route handlers

Bodies are validated with Zod. Query params need the same care, because
`parseInt` returns NaN and NaN then propagates silently — `Math.max(1,
parseInt("abc"))` is NaN, not 1, and `skip: NaN` reaches Prisma and kills the
request with an empty 500 (B-41).

- `positiveIntParam(raw, fallback?, max?)` from `lib/query-params.ts` for
  counts, pages and page sizes. Never returns NaN.
- `isMonthString(s)` / `MONTH_PATTERN` from `lib/dates.ts` for `YYYY-MM`. A
  bare `/^\d{4}-\d{2}$/` accepts `2026-99`, which then throws inside
  `dateOnly`.
- `isDayString(s)` from `lib/dates.ts` for `YYYY-MM-DD`, in **bodies too**:
  `z.string().refine(isDayString, "Use YYYY-MM-DD")`, never
  `z.string().regex(/^\d{4}-\d{2}-\d{2}$/)`. The regex accepts `2026-02-30`,
  which `dateOnly` rejects — so validating with it and then parsing gives an
  empty 500 where a 400 belongs (B-45).

`dateOnly` throws on a date that does not exist rather than rolling it over
into the next month. Anything downstream of user input either validates first
with the helpers above, or wraps the parse in `try`/`catch`.

## `/rooms` is date-aware
The catalogue takes `?checkIn=&checkOut=` and, when it has them, shows what is
actually free: a count per card, or "Not available for these dates" plus the
next date that works. The dates ride through to the wizard on the Book link, so
the guest is not asked for them twice. Four things this depends on:

- **The counts come from `catalogueAvailability`**, not a query of the page's
  own. It resolves "free" through the same `loadOccupancy` / `isFreeForStay`
  pair `getAvailableRooms` uses, so the catalogue and the wizard cannot
  disagree about what is free. That now holds because there is **one**
  implementation of the predicate, rather than because two call sites remember
  to call the same function — which is what the rule was really asking for.
- **A booked-out card stays on the page.** It describes a room the property
  owns; dropping it tells a visitor there is no family room at all. What changes
  is the claim it makes and the action it offers — "See 2 Sept" instead of
  "Book This Room".
- **Without dates it makes no availability claim.** "Available" is meaningless
  until there is a stay to measure against, so the page says so rather than
  implying everything is free.
- **`catalogueAvailability(checkIn, checkOut, horizon)`** answers both of the
  page's questions — the free count per type, and for the types with none, the
  first day the *whole* stay fits — in **three round trips**: rooms, bookings,
  blocked dates. The horizon window is a strict superset of the stay, so
  reading it once serves both and the "when else?" answer is free. The page
  totals four, the fourth being `getRoomCategories()` for the card copy; it was
  seven when the two availability questions were separate calls, because rooms,
  bookings and blocked dates were each read twice.

  `nextAvailableByType(nights, from)` is still exported for callers that want
  only the horizon answer. Both scan in memory rather than querying per
  candidate day, which would be 240 round trips to render one page.

### Asking for the dates — `components/booking/StaySearchForm.tsx`
**Three places ask, one component answers**: the home page hero, `/rooms`, and
`/rooms/[slug]`. They are one link apart and carry the same pair between them,
so two forms that disagreed about which ranges are askable would let a guest
click from a card quoting counts to a page quoting none.

It is still a plain `<form method="get">`, so the dates land in the URL, the
result is shareable and bookmarkable, and the pages stay server components. It
is a **client island** for one reason a server component cannot cover: floor
check-out at the day after check-in *while the guest is still choosing*. Both
inputs used to be floored at tomorrow, so "check in on the 5th, check out on
the 3rd" was reachable in the native picker and only rejected after a round
trip. Being a client component is also why it can use `components/ui/Field`
rather than hand-written `htmlFor` ids — `Field` passes the id through a render
prop, and a function cannot cross the server/client boundary.

`minCheckIn` is passed **in**, never computed inside. `today()` answers in the
property's timezone, and a client component calling it during render computes
it twice — once server-side, once on hydration — for a mismatch either side of
IST midnight.

`showNights` is off on `/rooms` only, where the page already summarises the
submitted stay underneath: two counts of the same nights, one above the other,
read as a bug rather than as live feedback.

**The hero is where the question belongs.** It used to offer "Book Your Stay"
and "Explore Rooms", both of which dropped the visitor somewhere that asked for
the dates over again — so a visitor arriving from a search result had to find
the catalogue before they could find out whether the property was free at all.

### Reading the dates — `lib/stay-params.ts`
`readStay()` and `humanDay()`, shared by `/rooms` and `/rooms/[slug]` for the
same reason the form is. `readStay` keeps `none` and `error` apart on purpose:
no dates is not a failure — the page simply makes no availability claim — while
a broken range has to be said out loud, and **neither may render as "nothing is
free"**.

Dates arriving from a query string are validated with `isDayString` before use,
in both pages and the wizard: `?checkIn=2026-02-30` parses as a `Date` but
blanks a date input and makes `differenceInCalendarDays` return NaN, which
disables Continue with nothing on screen to explain why.

### `/rooms/[slug]` carries the answer through
The detail page resolves availability too, through `catalogueAvailability` like
the catalogue — not a query of its own. It used to read `?checkIn=&checkOut=`
only to build the Book link, so a guest went from a card reading "2 left · next
free 2 Sept" to a page making no claim at all, which reads as the answer having
changed. Sold out, it offers the next date that works and keeps the stay's
length; with no date inside the horizon, it offers the rest of the property
rather than a button leading back to the same empty answer.

## Room categories (`lib/room-catalogue.ts`)
The public site groups rooms by `roomType` — guests choose a kind of room, not
a door number — while the wizard allocates an individual room. Both read
`getRoomCategories()`, so a category cannot be advertised that does not exist
or priced differently from checkout.

**A category may only promise what every room in it has.** Price takes the
category minimum and amenities take the *intersection*, for the same reason:
the guest cannot choose which room they get. Amenities only some rooms have
come back as `someRoomsAmenities` and belong on the detail page, labelled — not
on a card. Advertising the union is how a forest view on one of four standard
rooms was sold to all four (B-55).

`getAvailableRooms` is ordered `pricePerNight asc, roomNumber asc` because the
wizard keeps the first room of each type. Without an explicit order the room a
guest is offered, and its price, is whatever Postgres returns first.

## Shared Data (`lib/labels.ts`)
`ROLE_LABEL`, `ROOM_TYPE_LABEL`, `ROOM_TYPE_FILTER_LABEL` — display names for
domain enums. Import them; defining a local copy in a panel is how
`ROOM_TYPE_LABEL` previously drifted into two incompatible versions.

## API Conventions
- All API routes live in `app/api/**`
- Validate body with Zod before any DB call
- Razorpay webhook: verify `x-razorpay-signature` header before updating booking status

### Auth — `lib/api-auth.ts`
Never re-implement the cookie/JWT/role dance in a handler. Two lines:
```ts
const auth = await requireRole(req, "manager");  // or requireAuth(req)
if (!auth.ok) return auth.response;              // 401 or 403, already shaped
// auth.staff is AdminPayload from here
```
Server components use `cookies()` from `next/headers`, so they still call
`verifyAdminToken` directly — `requireRole` is for route handlers only.

**The token is a snapshot, not a live check.** `role` and `isActive` are read
once at login and signed into a 12-hour JWT; nothing re-reads the row. So
deactivating or demoting someone does not take effect until their token expires
(B-60). Any handler where that gap actually matters — anything that could let a
revoked account entrench itself — must re-read `staff` rather than trust
`auth.staff`. `POST /api/admin/auth/password` does exactly this, and it is the
pattern to copy.

### Passwords — `lib/passwords.ts`
`MIN_PASSWORD_LENGTH` and `BCRYPT_COST` live here, and both routes that write a
`passwordHash` read them:

| Route | Writes a hash when |
|---|---|
| `POST /api/admin/staff` | an owner creates an account |
| `POST /api/admin/auth/password` | anyone changes **their own** password |

For a long time only the first existed, so a seeded account kept its seeded
password forever — `admin123` on the owner, published in the README (B-59).
Two rules that keeps:

- **Never write a password into the repository.** Not in a seed script, not in
  a doc, not in a skill file, not in `scripts/shot.mjs`. `npm run seed:admin`
  generates a random one per account and prints it once; dev tooling reads
  `SHOT_*` from `.env`. Removing one from the working tree does not remove it
  from git history, so a leak means rotating the account, not just editing the
  file.
- **A password floor is only a floor if it excludes the old defaults.** Eight
  characters, in one constant, checked by both routes. Two routes with their
  own literal is how they drift into one accepting what the other rejects.

An owner resetting *someone else's* password is deliberately not built — it
needs a delivery channel for the new password, which self-service does not.

### Responses — `lib/api-response.ts`
Always return via a helper. Never hand-write `NextResponse.json({ success: ... })`
— that is how the payload key drifted to `promos` / `plan` / `booking` / `kpi`,
forcing every client to know a different key per endpoint.

| Helper | Shape |
|---|---|
| `ok(payload, status?)` | `{ success: true, data: <payload> }` |
| `okMessage(text, status?)` | `{ success: true, message: string }` — ack, no data |
| `okEmpty(status?)` | `{ success: true }` — deletes and similar |
| `fail(text, status?)` | `{ success: false, error: string }` |
| `failValidation(zodError)` | `fail()` with the first issue message |

`__tests__/unit/api/response-envelope.test.ts` fails the build if a handler
hand-writes the envelope again, or passes a Zod error object where a string
belongs. The rule had been written down for a long time and 54 handlers
ignored it anyway — a convention with no guard is a suggestion.

**`error` is always a string.** Clients render it directly
(`showToast(data.error ?? "…")`), so returning a Zod error object shows
`[object Object]` to staff. Use `failValidation(parsed.error)`, never
`parsed.error.flatten()`.

Clients therefore always read `data.data` for payloads and `data.message`
for acknowledgements.

### Rate limiting — `lib/rate-limit.ts`
Three endpoints take unauthenticated traffic, and each broke differently under
a script (B-64). All three now count against a fixed window before doing any
work:

| Scope | Route | Limit |
|---|---|---|
| `booking` | `POST /api/booking/create` | 6 / hour per address |
| `login` | `POST /api/admin/auth/login` | 10 / 15 min per address |
| `contact` | `POST /api/contact` | 5 / hour per address |

```ts
const limit = await checkRateLimit("booking", clientIp(req));
if (!limit.ok) return tooManyRequests(limit.retryAfter, "…");
```

- **Counters live in Postgres, not a module-level `Map`.** Vercel runs several
  instances and recycles them, so an in-memory window is per instance and
  resets on a cold start: the effective limit is an unknown multiple of the
  configured one. `rate_limits` is the same database these routes already
  write to.
- **Count before parsing the body.** A flood of malformed payloads must cost
  the sender exactly what a flood of valid ones does.
- **Key by address, never by account.** Keying login attempts by email would
  let anyone lock a staff member out by guessing at their address on purpose.
- **`booking` is the tightest by intent, not by traffic.** Every call commits a
  booking that holds a room for `BOOKING_HOLD_MINUTES`, so an unthrottled walk
  of the room list took the whole property off the calendar for an hour.
- **It fails open.** A database error inside `checkRateLimit` is logged and the
  request allowed. This is the opposite of the `JWT_SECRET` rule on purpose: a
  missing secret lets anyone act as an owner, while an unreachable counter
  means one caller is un-throttled for as long as the database is down —
  during which they cannot book anything either. **So a deploy without
  `8_rate_limits` applied has no rate limiting at all**, and says so only in
  the log.

Closed windows are swept by `/api/cron/expire-holds`; nothing else deletes
them.

## Laundry (linen sent to the laundryman)
`/admin/housekeeping?tab=laundry` — models `LinenItem`, `LaundryBatch`,
`LaundryBatchItem`.

A batch goes out with a count per item type and comes back days later; the
difference is what went missing. Two rules the code depends on:
- **Quantities and rates are snapshotted per line** at dispatch, so editing
  the catalogue later never rewrites what a past batch cost.
- **A batch is only `returned` when every piece is accounted for.** Returned
  + damaged must equal sent; anything short keeps the batch `partial` so the
  missing pieces stay visible in the outstanding list. The API rejects a
  return larger than the dispatch — otherwise the outstanding count goes
  negative and the system invents linen.

Seed the catalogue with `npx tsx prisma/seed-linen.ts` (idempotent; upserts
by name and preserves rates edited in the admin panel).

## Seed scripts
```bash
npm run seed:admin                    # staff logins (see run-app skill)
npx tsx prisma/seed-rooms.ts          # ⚠️ destructive — wipes bookings
npx tsx prisma/normalize-rooms.ts     # reshape rooms, keeping bookings (dry run)
npx tsx prisma/seed-linen.ts          # linen catalogue
npx tsx prisma/seed-bookings.ts       # bookings around today
npx tsx prisma/repair-data.ts         # report drifted derived state (--apply to fix)
npx tsx prisma/close-overdue-checkouts.ts  # stays never checked out (--apply to close)
npx tsx prisma/seed-demo.ts           # demo data; idempotent (--prune drops old duplicates)
npx tsx prisma/repair-invoice-gstin.ts     # invoices issued under the placeholder GSTIN (--apply to fix)
npx tsx prisma/seed-content.ts        # testimonials, blog, gallery (--exclusive retires the rest)
                                      # also writes `packages`, which nothing reads — see Editorial content
```

## Deployment region — `vercel.json` → `regions`
Functions are pinned to **`iad1`**, which is AWS `us-east-1` — the region
`DATABASE_URL` points at. This was previously unset and happened to work,
because `iad1` is also Vercel's default.

That is exactly why it is written down now. Every number in **Performance
testing** below is a count of round trips, and a round trip is only cheap while
the function and the database are in the same region. Moving the project to
`bom1` to be "closer to the guests" would put ~200ms of Atlantic between the
function and Neon on *every one* of them — turning the `/rooms` page's 4 trips
into most of a second of pure network, and undoing the work that got it down
from 7. The right move if latency to Indian guests ever matters is to move the
**database** and the functions together, not the functions alone.

## Scheduled Jobs (`vercel.json` → `crons`)
| Path | Schedule (UTC) | Purpose |
|---|---|---|
| `/api/cron/night-audit` | `15 0 * * *` (05:45 IST) | Mark no-shows, flag arrivals/departures |
| `/api/cron/expire-holds` | `30 0 * * *` (06:00 IST) | Release rooms held by unpaid bookings |
| `/api/cron/detect-conflicts` | `45 0 * * *` (06:15 IST) | Double-booking safety net |
| `/api/cron/channel-sync` | `0 1 * * *` (06:30 IST) | AioSell: re-publish free rooms, re-read missed OTA bookings — no-op until configured |

Constraints worth knowing before editing the schedule:
- **Vercel schedules in UTC**, not IST. `runNightAudit()` derives "yesterday"
  from the server clock, so it must run shortly *after* UTC midnight. Moving it
  to midnight IST (18:30 UTC) would audit a day that is still in progress.
- **Both ends of the audit look backwards, and neither closes anything.**
  No-shows match `checkIn: { lt: today }` and due departures
  `checkOut: { lte: today }`, so a skipped run — or a checkout the desk never
  pressed — is caught up rather than lost at midnight (B-04, B-51). The audit
  only ever *flags* a departure: an overdue checkout is a real stay that ended,
  but the guest may equally still be in the room, and checking out issues a GST
  invoice. `overdueCheckouts` is returned separately from `dueCheckouts` so a
  backlog cannot hide inside today's number.
- **Hobby fires within the scheduled hour, not at the scheduled minute.** Vercel
  documents Hobby precision as ±59 minutes, so `15 0 * * *` lands somewhere in
  00:00–00:59 UTC — the times in the table above are nominal. That is still
  safely after UTC midnight, so `runNightAudit()`'s "yesterday" holds, but the
  three jobs' stagger is *not* an ordering guarantee: they can fire in any
  order. Nothing depends on it — `runNightAudit` sweeps stale holds itself as a
  backstop and the conflict detector is read-only — and nothing new should.
- **Cron jobs only run on Production deployments.** Not on previews, not on
  branch deploys. A cron that "never fires" is usually this.
- **Sub-daily schedules require a Pro plan** and fail at deploy time on Hobby.
  Hourly conflict detection would be better; on Pro use `"0 * * * *"`.
  **`expire-holds` wants hourly most of all** — daily means a room can show as
  unavailable for up to 24 hours after its hold went stale. The sweep is
  idempotent and bounded per run, so raising the frequency needs no other
  change. `createBooking` sweeps the room it is booking, which covers a guest
  looking straight at a held room; the cron is what keeps the *listing* honest.
- **`channel-sync` runs after the audit and the hold sweep on purpose**, so the
  counts it publishes include what those released — but on Hobby that is a
  nominal order, not a guarantee (above). It is idempotent either way: a
  later run publishes the same absolute counts.

Auth: Vercel sends `Authorization: Bearer $CRON_SECRET` when `CRON_SECRET` is
set as a project env var. Guard every cron route with `denyIfNotCron(req)` from
`lib/cron-auth.ts` — never compare against `process.env.CRON_SECRET` inline,
which renders `"Bearer undefined"` and fails *open* when the var is missing.
**`CRON_SECRET` must be set in the Vercel project**, or every cron returns 503.

## Dates — `@db.Date` columns (`lib/dates.ts`)
`checkIn`, `checkOut`, `blockDate`, `validFrom/To`, `invoiceDate`, `Expense.date`,
`Shift.date` and friends are Postgres **DATE** columns. They hold a calendar
day, not an instant, and Postgres compares them by casting whatever bound you
pass down to a date.

**Never build a bound with local time.** `new Date(y, m, d)` and
`new Date("2026-12-20T00:00:00")` are local midnight — in IST that is
`…T18:30:00Z` on the *previous* day, which Postgres truncates straight back to
that previous day. This shipped three separate bugs: blocking 20–21 Dec stored
19–20 (so the closed day stayed bookable), the dashboard's "today" window
selected yesterday's arrivals and departures, and a report "from 1 Sep" quietly
started on 31 Aug.

Use the helpers instead — they answer "which day is it?" in the *property's*
timezone (the dev box runs IST, Vercel runs UTC) and always return UTC midnight:

| Helper | Use |
|---|---|
| `today()` | today at the property, as a DATE value |
| `dateOnly("2026-12-20")` | parse a `YYYY-MM-DD` input |
| `addDays(day, n)` | shift by whole days |
| `startOfMonth` / `addMonths` | month buckets |
| `daysBetween(a, b)` | whole days between two days |
| `toDayString(day)` | back to `YYYY-MM-DD` |

Ranges are half-open: `{ gte: start, lt: end }`. An inclusive `lte` on the last
day matches that whole day and pulls in one extra.

**Timestamp columns are the exception.** `audit_log.createdAt`, `Booking.createdAt`
and friends hold an *instant*, not a calendar day, so filtering one by a
property-local day needs `propertyDayStartInstant("2026-08-01")` — IST midnight,
`2026-07-31T18:30:00Z` — not `dateOnly`, which is UTC midnight. It is the only
helper in `lib/dates.ts` that does not return UTC midnight, and it exists
because a `dateOnly` bound on a timestamp column silently drops everything
written between 00:00 and 05:30 IST while pulling in the previous evening
instead (B-69). Pair it with `dayAfter(to)` for the exclusive upper bound.

## Derived state that used to drift
Three things are computed from bookings rather than maintained incrementally,
because incremental updates silently fell out of sync:

- **`roomStatus.currentBookingId`** — only check-out used to clear it, so
  no-shows and cancellations left rooms pointing at dead bookings, showing that
  guest's name on the board forever. Call `releaseRoomsHolding(bookingIds)`
  whenever bookings end any way other than check-out.
- **`guest.totalStays` / `totalRevenue`** — kept only so the guest list can sort
  on them. Call `recalcGuestTotals(db, guestId)` after anything that changes a
  booking's status or amount; never `increment`/`decrement`. Cancelled and
  no-show bookings are excluded.

- **`roomStatus.occupancy` = `due_checkin`** — a statement about *today*, so
  `runNightAudit()` clears yesterday's before flagging today's arrivals rather
  than adding to them. Write `currentBookingId` alongside the flag: every path
  that frees a room (`releaseRoomsHolding`, the cancel route, `repair-data.ts`)
  filters on that column, and a flag set without one can never be cleared by
  any of them. That is how the board came to show seven rooms awaiting guests
  on a day with one arrival (B-48). Never reset a room that has a guest
  checked into it — a stale flag beats hiding someone who is in the room.

`npx tsx prisma/repair-data.ts` reports all three kinds of drift; `--apply`
fixes it. Idempotent and safe to re-run.

## Booking Flow

The step indicator is **labelled and navigable backwards**. Four unlabelled
circles used to be all of it: the guest could not see what the steps were, and
from Details the only way back to the dates was to press Back twice. A
completed step is a button; a future one is not, because every forward move is
gated on something the guest may not have done yet, and those gates live on the
steps' own Continue buttons.

**The wizard remembers the stay between page loads** (`sessionStorage`, see
`STAY_STORAGE_KEY`). A refresh, a stray back-swipe or closing the Razorpay
modal and landing here again used to drop the guest on step 1 with the default
"tomorrow, two nights" — four steps of input gone, with nothing on screen
saying so. Three rules it keeps:

- **The URL wins.** A guest who just clicked "Book This Room" for a stay in
  October means October, not what they were browsing an hour ago.
- **Only the dates and the party size.** The room selection is deliberately not
  restored — availability moves, and re-offering a room since taken is worse
  than asking again. Neither are name, email or phone: this page is opened on
  shared and hotel-lobby machines, and remembering somebody's contact details
  there is not a convenience.
- **It says so, and offers a way out.** A form that quietly fills itself in
  reads as a bug the first time.

Restoring happens in an effect, not a `useState` initialiser: `sessionStorage`
does not exist during the server render, and reading it where the two must
agree is a hydration mismatch. `__tests__/setup.ts` clears per-tab storage
before each test for the same reason — it outlives `cleanup()`, so the next
test in a file otherwise starts on whatever the last one left behind.

**Step 4 states the terms beside the button that agrees to them** — check-in
and check-out times, what the total covers, that the room is held only while
they pay, and who to call to change it. It used to ask for a card with none of
that, all of which a guest goes looking for at exactly that moment and leaves
the page to find.

1. User picks dates → `/api/booking/availability?roomId=&checkIn=&checkOut=`
2. User sets the party size and composes it from the free rooms →
   `GET /api/booking/quote` prices it.

   **The guest counter lives on this step, not the date step.** Everything it
   governs is here — the per-card "Sleeps 2 (+1 with an extra bed)", the
   combination `suggestAllocation` picks, the "sleeps 5 of 6" tally and the
   price — and a number set a step earlier has to be remembered to make sense
   of any of them. Two things this depends on:
   - **It does not refetch availability.** Party size stopped being a filter on
     the room list with B-57 (a party of five may want two standards rather
     than the family room), so the list is every free room and only the
     suggestion depends on the headcount.
   - **Re-suggesting stops once the guest picks rooms themselves.**
     `setPartySize` re-runs `suggestAllocation` only while
     `selectionIsSuggested`; after the guest touches a card the selection is
     theirs, and a later counter press must not discard it.

   `MAX_PARTY` stays above the property's capacity on purpose. Capping the
   counter at what the dates can sleep would replace "We can sleep 9 guests on
   these dates, and there are 10 in your party — call us" with a button that
   silently stops.
3. Fill guest details form (React Hook Form + Zod) — the step-3 "Continue"
   button must `trigger()` validation before advancing. Errors render inside
   the step-3 markup, so advancing with invalid input unmounts them and step 4
   then refuses to submit with nothing shown to the guest.
4. POST `/api/booking/create` → creates Prisma Booking
   (`status: "confirmed"`, `paymentStatus: "pending"`) + Razorpay order
5. Razorpay checkout opens in browser (razorpay.js)
6. On success → POST `/api/payment/verify` → verify signature **and that the
   order belongs to the booking** → update status to "paid"
7. Redirect to `/booking/confirmation?id=...` + Resend email

### A party can take several rooms — `createGroupBooking`
No room in the property sleeps more than five (four, plus a rollaway), so a
larger party books several. `booking_groups` owns only what those rooms share:
the Razorpay order, the promo claim, and the number the guest quotes. Each room
stays its own `bookings` row, so the exclusion constraint, the night audit,
housekeeping, the calendar and every report need no knowledge of groups.

**Every website booking gets a group, a single-room stay included.**
`createBooking` is a one-room adapter over `createGroupBooking` — a
"is this a group?" branch is exactly how the two pricing paths and the two
counter allocators drifted apart before. A group of one keeps the plain
`BK-YYYYMMDD-NNN`; a party hangs `/1`, `/2` off it.

- **The guest picks room *types* and counts; the server picks the rooms.**
  `resolveSelection` turns `{ standard: 2, family: 1 }` into door numbers and
  decides which of them carry an extra bed. Beds follow from the headcount and
  are never a client field — a browser that could say "no extra bed" for a party
  of five books a room nobody sets a bed up in. Same rule as totals, below.
- **GST is per room, not per party.** The slab belongs to the tariff per room per
  night, so three ₹4,500 rooms stay at 5% rather than being pushed to 18% by a
  ₹13,500 sum. A promo discount is split across rooms in proportion to what each
  costs, with the rounding remainder on the last, so the parts sum to exactly
  what Razorpay was charged.
- **One order for the party.** Charging per room opens Razorpay N times for one
  reservation and leaves a family half-paid if they close the modal partway.
- **A party expires and reinstates whole.** `expireStalePaymentHolds` widens each
  candidate to its group and rolls the unit back on a short count;
  `/api/payment/verify` settles every room against the one order. Releasing two
  rooms of three leaves a family holding a booking they cannot sleep in.

Verify with `npx tsx prisma/verify-availability.ts` — books its way through the
whole property on far-future dates and asserts a booked room is never offered
again: not for an overlapping window, not to a party small enough to fit it, and
back on the listing the moment the booking is cancelled. It also walks every
party size from one to past the property's capacity, which is the case unit
tests keep proving against a mocked room list. Run it after touching
`getAvailableRooms`, `toCategories`, the allocator, or anything that decides
what a guest is shown. Cleans up after itself; safe to re-run.

**No total is ever computed in the browser.** Step 2 and step 4 both render
figures from `/api/booking/quote`, and the "Confirm Booking" button is disabled
until one arrives. The wizard used to show `pricePerNight × nights` as the
"Total Amount" while the server charged `quoteStay` → `applyGst` — GST plus any
weekend markup, roughly 18% more on a weekend. The guest approved one number and
Razorpay opened for another. The quote endpoint is read-only and deliberately
takes no promo code: `claimPromo` consumes a redemption, and a price preview
must not spend anything.

**The booking is committed before the Razorpay order exists.** `createBooking()`
commits the booking row, then updates the guest's `totalStays`/`totalRevenue`
and writes an audit row just after the commit — outside the transaction, so
neither can extend the room lock or fail the booking. `createOrder()` only runs
afterwards. If it throws, the
route must void the booking (`cancelled` + `paymentStatus: "failed"`) and
decrement the guest stats — otherwise a `confirmed` row with no order holds the
room on the calendar for a guest who only ever saw an error. Availability
queries skip `cancelled`/`failed`, so voiding is what frees the room.

Clients must not assume an error response has a JSON body: an unhandled route
error returns an empty 500, and a bare `res.json()` shows the guest
`"Unexpected end of JSON input"`. Parse with `.catch(() => null)` and fall back
to your own message.

### Settlement — `lib/payment-settlement.ts`
**Two routes report that money arrived; one function decides what it means.**
`settlePayment()` owns the order/booking binding, the still-live check,
reinstatement, the party, the payment rows and the confirmation email. The
routes above it do only what is theirs — authenticating the caller and choosing
a status code:

| Route | Authenticates with | Arrives |
|---|---|---|
| `POST /api/payment/verify` | the checkout signature over `orderId\|paymentId` | from the guest's browser, fast |
| `POST /api/payment/webhook` | `x-razorpay-signature` over the **raw body** | from Razorpay, whatever the browser did |

Splitting the *routes* while sharing the *decision* is deliberate. Two payment
paths with their own copy of "is this booking still live?" is the same shape as
the two pricing paths and the two counter allocators, and both of those drifted.

### Payment verification binds the order to the booking
`verifySignature` only proves Razorpay authorised a given **(order, payment)**
pair. It says nothing about *whose* booking that is. Settlement must
therefore also check `booking.razorpayOrderId === razorpayOrderId` before
marking anything paid — the column exists on the row for exactly this.

Without that check the signature alone was enough to mark any booking paid:
book the cheapest room, pay for it, keep the triple the checkout handler
receives, then replay it against someone else's `bookingId`. Replaying a triple
against *its own* booking is answered idempotently — no second `Payment` row, or
the stay is double-counted in every revenue report.

The webhook reaches settlement having looked the booking up *by* that order id,
so it cannot fail the check — which is the point. One binding, checked once,
whichever way the news arrived.

### The webhook is why a closed tab no longer loses a booking
`/api/payment/verify` runs in the guest's browser. A closed tab, a dropped
connection, or one 500 from that route left Razorpay holding the money and the
booking at `pending` with no `Payment` row — absent from every revenue report
until someone read a log line. `expireStalePaymentHolds()` covered half of it
(it asks Razorpay, is told `"paid"`, and keeps the room) but nothing confirmed
the booking or emailed the guest.

- **`RAZORPAY_WEBHOOK_SECRET` is not `RAZORPAY_KEY_SECRET`.** It is the value
  typed into the Razorpay dashboard when the webhook is created, and it signs
  the **raw request body** — so the route reads `await req.text()` and parses
  only after verifying. `JSON.parse` then `JSON.stringify` reorders keys and the
  digest never matches again.
- **It fails shut**, like `JWT_SECRET` and `CRON_SECRET`: unset means 503, not
  "accept anything". So a deploy without the variable set has no webhook at all
  and says so only in the log.
- **A 2xx means "decided, stop retrying".** Razorpay redelivers on any non-2xx
  for ~24 hours, so every settled outcome answers 200 — *including* a payment
  recorded for refund, which is a decision no redelivery will change. Only a
  genuinely transient failure is allowed to escape as a 5xx, because there a
  retry is exactly what we want. This is why the same `unconfirmable` outcome is
  a 409 to the guest and a 200 to Razorpay.
- **`payment.authorized` is ignored on purpose.** An authorised, uncaptured
  payment is a hold on a card, not money; confirming a stay against one promises
  a room for funds that may never arrive. Only `payment.captured` and
  `order.paid` settle.

#### Registering the webhook
The code is inert until three things line up, and two of them are outside this
repository. **`npx tsx scripts/verify-webhook.ts` checks all three** against a
running server and is safe to point at production — every delivery it sends
names an order id no booking holds, so it proves the plumbing without settling
anything.

1. **`RAZORPAY_WEBHOOK_SECRET` in `.env`** for local work. Generated, not
   chosen; it is gitignored and never printed to a terminal that logs.
2. **The same value in the Vercel project**, or the route 503s every delivery
   and says so only in the log.
3. **A webhook in the Razorpay dashboard** at
   `https://<domain>/api/payment/webhook`, subscribed to **`payment.captured`**
   (and optionally `order.paid`), with that same secret in its Secret field.

The failure mode worth knowing: a secret that disagrees between Vercel and the
dashboard shows up *only* as failed deliveries in Razorpay's own dashboard —
nothing in this application logs a wrong signature as a configuration problem,
because a wrong signature is also what an attacker sends. `verify-webhook.ts`
is what tells the two apart, which is why it exists rather than a `curl` in a
comment.

**Both paths usually fire for the same payment, seconds apart**, so concurrent
settlement is the normal case rather than an edge. Three things keep it from
double-counting a stay:

- The replay check, which answers a *sequential* retry without writing.
- **A unique index on `payments (razorpay_payment_id, booking_id)`**
  (`13_payment_idempotency`), which makes a second row unrepresentable rather
  than merely unlikely — the loser's whole transaction rolls back and P2002 is
  read as "the other path got there first". Same reasoning as
  `no_overlapping_bookings`: the invariant that matters most is the one the
  database refuses to break. Cash and OTA payments carry a NULL
  `razorpay_payment_id`, and NULLs are distinct in a Postgres unique index, so
  they are unaffected.
- `alreadyReinstatedBy`, for the narrower race where both paths try to reinstate
  the same expired hold. Losing that race is a success, not a refund — but only
  when the rooms came back *against this same payment id*, since a manager
  reinstating by hand must not be mistaken for the money having been recorded.

**It also checks the booking is still live.** The signature and the order check
both pass for a booking `expireStalePaymentHolds()` has already cancelled — the
order genuinely does belong to it. A guest who leaves the Razorpay modal open
past `BOOKING_HOLD_MINUTES` and then pays used to be charged for a stay whose
room was already back on the calendar, and emailed "Booking Confirmed!" while
the confirmation page told them the opposite. The sweeper's Razorpay check does
not prevent this: it rules out a booking that was *already* paid, not one paid a
moment later.

So `status` is selected too, and a `cancelled`/`no_show` booking takes a
different path:

- **Try to give the room back first.** Reinstatement goes through
  `guardRoomAvailability` like every other path that writes a booking, and
  flips the row to `confirmed`/`paid` inside that transaction so the exclusion
  constraint backstops it at commit. This is the common case — a hold expiring
  does not mean anyone else took the room in the seconds since.
- **Otherwise confirm nothing and send no email.** The payment is written to
  `payments` as `completed`, noted for refund, and audited with
  `needsRefund: true`; `razorpayPaymentId` is stamped on the booking so a
  replay cannot write a second row. The booking stays `cancelled`, so the money
  never reaches a revenue report — it is a refund waiting to happen, not
  income.

A stay that has already started is never reinstated: that is the no-show case,
and a late payment against it is a refund, not a check-in.

### Unpaid holds expire — `expireStalePaymentHolds()`
A booking committed at step 4 holds the room until the guest pays. Nothing used
to release it: availability skips only `cancelled`/`no_show`/`failed`, the night
audit ignores a booking until its check-in day, and no cron swept. A December
stay abandoned in August was off the calendar for four months.

Holds older than `BOOKING_HOLD_MINUTES` (default 60) are voided by
`expireStalePaymentHolds()`, which runs from three places: `createBooking`
(scoped to the one room being booked, so a guest is never blocked by a dead
hold), `/api/cron/expire-holds`, and `runNightAudit` as a backstop.

Two rules it must keep:
- **Only `source: "website"`.** A walk-in sits at `pending` when the desk takes
  payment on departure, and an OTA import is `pending` because the guest paid
  the channel. Cancelling either deletes a real stay.
- **Ask Razorpay before cancelling.** A booking that hit "you have paid but we
  could not confirm it" looks identical in our database to an abandoned one —
  both `pending` with no `razorpayPaymentId`, because the failure was in the
  verify step that would have written one. Only `"unpaid"` is cancelled;
  `"paid"` and `"unknown"` (API unreachable) keep the room and log for staff.
  The cancelling write is a compare-and-swap on `status`/`paymentStatus` so a
  payment landing mid-sweep cannot be undone.

### Guests pay through Razorpay only
Step 4 used to offer a second option that skipped Razorpay and told the guest to
pay a UPI ID directly (`riocasa@paytm`, hardcoded in `lib/property.ts`). It was
removed on 2026-12-16, before any guest used it: nobody had confirmed the ID
belonged to the property, and nothing told the application a transfer had
arrived, so a guest who paid that way was swept as unpaid after
`BOOKING_HOLD_MINUTES`. UPI itself is not gone; Razorpay's checkout takes it.

Do not bring it back as a hardcoded ID. It needs a UPI ID the owner has
confirmed and a way to record the transfer before the sweeper runs.

`/booking/confirmation` says "Booking Confirmed!" only for a booking that is
`paid`. An unpaid one is told the payment has not been received.

## Pricing — `quoteStay` / `applyGst` (`lib/booking-service.ts`)
**Every booking path prices through these two.** There were two implementations:
the walk-in route priced off `room.baseRate` with no rate plan, no weekend
markup and no extra bed, while the website used the rate plan for all three.
They agreed only because no rate plan existed — the first one a manager created
from `/admin/rates` would have made walk-ins quietly cheaper than the same room
booked online, with no error anywhere.

Split in two because the promo claim sits between the halves: the discount a
code buys depends on the subtotal, so `quoteStay` → `claimPromo` → `applyGst`.

- **The no-rate-plan fallback is `room.pricePerNight`, not `room.baseRate`.**
  The public site displays `pricePerNight`; pricing off the other column could
  charge a guest more than the page quoted them. `baseRate` is still stored and
  editable in the admin panel but no longer feeds pricing.
- **An extra bed is priced from the room**, not only from a rate plan.
  `rooms.extra_bed_rate` (₹1,000 as seeded) is the tariff; a rate plan overrides
  it *only* by naming a non-zero `extraBedRate`, because that column defaults to
  0 and treating 0 as "free" is how every rollaway was billed at ₹0 with no rate
  plan in the database (B-57). A genuinely free bed is a promo, not a tariff.
- **The weekend markup lifts the room rate only.** A rollaway is a flat add-on —
  a mattress, linen and a breakfast cover — and none of it costs more on a
  Saturday.
- **A room sleeps `maxGuests + 1` when `extraBed` is set.** Capacity, pricing and
  availability all have to agree on that; filtering availability on `maxGuests`
  alone told a party of five the property was full while five rooms stood empty.

  **One rollaway per room is a deliberate cap, 105 included.** `Room.extraBed`
  and `Booking.extraBed` are booleans on purpose — a second bed in any room is
  unrepresentable end to end, and `allocate` assigns at most one per room. The
  question was put to the owner for room 105 specifically, which physically has
  two beds sleeping 4 and could take a second rollaway; the answer was to keep
  it at one. So 105 sleeps 5, the property sleeps 29, and a party of six takes
  two rooms. That is the property's decision, not a gap to close — do not
  "correct" it into `maxExtraBeds: 2` without asking first.
- **The GST slab follows the discounted amount**, so a promo can move a stay
  from 18% to 5%.
- **Today there is no GST at all.** See **GST registration** below.

`rateOverride` is the front desk negotiating a nightly rate. It replaces the
whole tariff: no rate plan, no weekend markup, no extra bed on top — the desk
quoted a number and that is what the guest pays. Overrides are recorded in the
audit log (`rateOverridden`, `nightlyRate`) because they are the one figure a
manager may need to question later. Any `frontdesk` user can set one; there is
no approval step.

## AioSell channel manager — `lib/aiosell.ts`
OTA distribution. AioSell holds the connections to Booking.com, MakeMyTrip,
Goibibo, Agoda, Airbnb and the rest; this application talks only to AioSell.
**Inert until every `AIOSELL_*` variable is set** (`.env.example`), and
Rates & Channels → Channel Manager says which one is missing. Go-live checklist and the
decisions behind it: `CHANNEL-MANAGER-PLAN.md`.

**Free rooms go out; bookings come in; prices do not move.** OTA rates are
managed in AioSell's dashboard by the owner's choice, so nothing here pushes a
rate.

- **Every change to what can be sold calls `announceInventoryChange(from, to)`.**
  Booking created (inside `createGroupBooking`), cancelled (admin route,
  voided payment, OTA cancel), hold expired, no-show, date blocked or unblocked,
  late payment reinstated. **A new path that frees or takes a room must call it
  too** — otherwise the OTAs keep selling the old answer until the next daily
  sync. It never throws and is a no-op until configured.
- **Counts are absolute, from the shared occupancy loader.**
  `freeRoomsByTypePerNight` reads through `loadOccupancy`, the same predicate
  as the wizard and /rooms, so an unpaid website hold counts as taken and an
  OTA cannot be offered a room the site would refuse. Never push "one fewer":
  a failed delta leaves a channel permanently wrong; an absolute count is
  repaired by the next push.
- **AioSell's `endDate` is inclusive.** Every other range in this codebase is
  half-open; `buildInventoryUpdates` is where the conversion lives.
- **OTA bookings go through `createGroupBooking` with `channelPricing`** — the
  OTA's amounts, not our tariff, and no promo. Same lock, same exclusion
  constraint, same numbering. The server picks the rooms (the OTA sold a type).
- **Exactly once.** `booking_groups (source, source_booking_id)` is unique
  (`9_1_channel_booking_ref`). A modification books the new stay *without* the
  reference, releases the old one, then moves the reference across — the old
  group must give it up first or the index refuses.
- **The webhook answers 200 for every decided outcome**, including "no room —
  recorded for staff". AioSell retries a non-2xx three times, 15s apart, then
  gives up; a refusal would leave the booking existing only on the OTA. Only a
  transient failure is a 5xx. It **fails shut** (503) without its credentials.
- **No room is a `needs_attention` row in `channel_sync_log`**, surfaced by
  `lib/alerts.ts` in the dashboard banner (front desk included) and cleared on
  Rates & Channels → Channel Manager. Deduplicated per OTA booking, because the daily
  catch-up re-reads every reservation.
- **Card data is never stored.** `loggableReservation` picks fields explicitly;
  nothing decrypts `creditCard`. Holding card numbers would make this a PCI
  system.
- **OTA guests often have no phone.** `resolveGuest` matches the directory on
  phone, so a masked one is replaced with `ota:<source>:<id>`, or every
  Booking.com guest would merge into one directory entry.
- **`pah` is the only payment signal, and it is reliable**: `true` = the guest
  pays on arrival, `false` = prepaid to the channel (AioSell's own context
  file). It sets `bookings.pay_at_hotel`, which keeps the row out of
  reconciliation until the desk presses **Record Payment**
  (`/api/admin/bookings/[id]/collect-payment` → `cash`). Only an explicit
  `true` sets it; never infer it from the amount (B-83).
- **Reporting a no-show to the OTA is a manager's button, never the night
  audit.** `markNoShowAtChannel` — Booking.com and Goibibo/MakeMyTrip (`gommt`)
  only, once per OTA booking, and only for a booking already `no_show`. The
  channel may charge the guest a fee, and the audit marks no-shows the morning
  after arrival day while a late guest may still be on the road. Do not wire it
  into `runNightAudit`.

## Security headers — `next.config.mjs`
Sent on every route: a CSP, `X-Frame-Options`, `X-Content-Type-Options`,
`Referrer-Policy`, `Permissions-Policy` and HSTS. There were none.

**The CSP is written against what this app actually loads, and it is easy to
break.** Two hosts are not obvious from the code and were only found by loading
the pages with the policy in place:

- **`cdn.razorpay.com`** — `checkout.js` pulls a risk-detection bundle from it
  at runtime. Allowing only `checkout.razorpay.com` blocks that, mid-checkout.
- **`https://www.google.com`** — the home page embeds a Google Map in an
  iframe, so it needs `frame-src`.

`'unsafe-inline'` and `'unsafe-eval'` in `script-src` are Next's own runtime,
which inlines the bootstrap and the RSC payload. Removing them needs
per-request nonces, and middleware cannot add one to a statically rendered
page.

**Verify a CSP change in a browser, not with `curl`.** A violation is a console
error, not a failed response — `node scripts/shot.mjs <path>` prints them, and
the pages worth checking are `/` (the map), `/booking` (Razorpay) and any admin
page.

## Error boundaries
Every segment that a visitor or a staff member can land on has one. There were
none at all, so a thrown render error dropped whoever hit it onto Next's own
error screen — unstyled, no navigation, no way back (B-67).

| File | Catches |
|---|---|
| `app/global-error.tsx` | errors in the **root layout** — the only boundary above it is Next's |
| `app/[locale]/error.tsx` | any public page |
| `app/[locale]/booking/error.tsx` | the booking flow specifically |
| `app/[locale]/not-found.tsx` | `notFound()` and unmatched public paths |
| `app/admin/(protected)/error.tsx` | any admin page |
| `app/not-found.tsx` | paths matching no route at all |

- **`global-error.tsx` uses plain English and inline styles.** It replaces the
  root layout, so there is no `NextIntlClientProvider` above it and no
  guarantee `globals.css` was applied. It is the one file where the
  no-hardcoded-text and Tailwind-only rules are off, because the machinery that
  enforces them is what has just failed. Every other boundary sits inside
  `app/[locale]/layout.tsx` and uses `useTranslations` from the `error`
  namespace like any other copy.
- **The booking boundary says the card was not charged**, which is true rather
  than merely comforting: Razorpay is only opened after `/api/booking/create`
  returns an order, and a render error means the wizard never got that far. It
  offers WhatsApp as a way to complete the booking that does not depend on
  whatever broke — and renders that button *only* when
  `NEXT_PUBLIC_WHATSAPP_NUMBER` is set, so a guest is never sent to the
  placeholder number.
- **`error.digest` is rendered.** It is meaningless to the person reading it
  and is the only thing tying what they saw to a line in the Vercel logs.

**Verify in a browser, not with `curl`.** `error.tsx` is a *client* boundary:
a server-component throw sends an error shell in the initial HTML and the
fallback renders after hydration. `curl` shows the shell and makes a working
boundary look broken. `node scripts/shot.mjs` prints the boundary's own
`console.error` line, which is the quickest confirmation it engaged.

## Property identity — `lib/property.ts`
Everything true about the property — its name, where it is, how to reach it —
is stated **once**, in `PROPERTY`. It used to be stated wherever it was
needed: the root layout, the title template in two more files, the schema.org
graph, the footer, the navbar, the hero, the map embed, the WhatsApp prefill,
the confirmation email, the invoice mail and the printed invoice. Around thirty
literals for a dozen facts, none aware of the others — so "Rio Casa", "Rio Casa
Resort" and "Rio Casa Mahabaleshwar" all coexisted, and B-52 shipped because
the brand was written in two places that could not see each other.

- **Facts here, copy in `messages/en.json`.** The name and address are facts;
  "Your serene escape in the Sahyadri hills" is copy. Copy that needs to *name*
  the property takes it as an ICU parameter — `"© {year} {property}. All rights
  reserved."` — so the sentence stays translatable and the name stays
  single-sourced. **Pass the values at the call site**: next-intl does not fall
  back, so a string that says `{property}` and is read without one renders the
  raw placeholder to the visitor. Every `meta` string gets `property` and
  `city` from `pageMetadata`; everything else passes its own.
- **Secrets and per-environment values stay in the environment.** `HOTEL_GSTIN`
  is deliberately *not* here — it fails shut in production (B-62), and a
  committed fallback is what that rule exists to prevent. Same for
  `NEXT_PUBLIC_SITE_URL` (`lib/site-url.ts`) and the WhatsApp number. What lives
  here is what is true regardless of where the app is deployed.
- **`billingName` / `billingAddress` are separate from `name` / `address`.** A
  GST invoice carries the registered entity, which need not be the trading
  name; they are the fallbacks `HOTEL_NAME` and `HOTEL_ADDRESS` fall back *to*.
  On a document already issued, read the invoice's own snapshot
  (`invoice.hotelName`, `hotelGstin`) rather than `PROPERTY` — the identity a
  tax invoice carries is the one it was issued under (B-62, B-70).
- **`BRAND`, `SITE_TITLE`, `TITLE_TEMPLATE`, `ADMIN_BRAND` are derived**, never
  restated. The title suffix alone was written out three times across two
  files.
- **It imports nothing.** It is read by client components, server components,
  route handlers and `app/layout.tsx`, so it has to be usable from all of them.
- **This is not multi-tenancy.** A second property under the same firm gets its
  own deployment — own database, own environment, own domain — and this is the
  file that differs between them. Do not add a `propertyId` column in
  anticipation; a column nothing filters on is worse than none, because it
  looks like scoping exists.

`__tests__/unit/lib/property-identity.test.ts` fails the build if a property
fact reappears as a literal anywhere under `app/`, `components/` or `lib/`, or
in `messages/en.json`, or if a parameterised string is read without its
values. Comments are stripped first — prose *about* the property is
documentation, not a hardcoded fact. The allowlist is short and each entry
carries its reason: `app/global-error.tsx` (depends on nothing by design) and
the editorial-copy modules.

## GST registration — `PROPERTY.gstRegistered`
The operating firm has no GSTIN (owner, 2026-12-16), and an unregistered
business may not collect GST. So `gstPercent` in `lib/gst.ts` returns 0, prices
say "per night" with no "+ GST", tax rows are left out, and check-out issues a
plain invoice with an empty `hotelGstin` (B-101).

**When the firm registers, do both together:** set `gstRegistered: true` and set
`HOTEL_GSTIN` in Vercel. The rates become 5% up to ₹7,500 a night and 18% above.
The flag without the variable means no invoices; the variable without the flag
means no GST is charged, and Setup → Hotel says so.

It is a flag rather than "is `HOTEL_GSTIN` set?" because the browser runs
`lib/gst.ts` too, to decide which room an extra bed goes in, and cannot read
that variable. Tests that need the registered figures set the flag themselves.

## Cancellation policy — `PROPERTY.cancellation`
Full refund 7+ days before check-in, 50% at 3–6 days, nothing after that or for
a no-show. `/cancellation-policy` and the payment step both read these numbers.
**Nothing calculates or sends a refund**: a manager cancels the booking, types
the refund amount, and issues it in the Razorpay dashboard.

## Invoicing identity — `lib/hotel-details.ts`
*Applies once the firm is GST-registered; until then see the section above.*

`HOTEL_GSTIN` fell back to `27XXXXX0000X1ZX`, and that placeholder was
snapshotted onto every `Invoice` row at check-out and printed on the tax
invoice handed to the guest. All 35 invoices on file carried it (B-62).

- **It fails shut in production**, like `JWT_SECRET` and `CRON_SECRET`: an
  unset, placeholder or malformed GSTIN throws rather than invoicing under a
  number that is not the property's. Safe because `generateInvoice` is already
  called from a try/catch that treats it as bookkeeping — check-out completes,
  the room is freed, and the guest leaves. What does not happen is a wrong tax
  invoice.
- **The placeholder is rejected by value, not just by shape.** It is a
  well-formed GSTIN as far as the pattern goes, and `.env` had it set
  explicitly rather than left blank, so a check for "unset" alone passed it
  through.
- **Resolved per call, never at module load** — the same reasoning as
  `secret()` in `lib/admin-auth.ts`: throwing at import time would take
  `next build` down whenever the build environment lacks the variable, which is
  a different problem from a misconfigured deployment.
- **`/admin/setup` shows the problem, not a fake number.** That screen's whole
  job is to display the GSTIN; rendering a plausible-looking placeholder there
  is how 35 invoices went out before anyone noticed. `hotelDetailsForDisplay()`
  never throws, for the same reason.
- **Correcting rows already written needs `prisma/repair-invoice-gstin.ts`**,
  because the value is snapshotted. See B-62 in BUGS.md.

## Editorial content — `lib/site-content.ts`
Testimonials, blog posts and gallery images are **rows, not literals**. These
models were defined in the schema and read by nothing while the site served
hardcoded copies, which drifted (B-53). Editing content was a code change and
a deploy.

- **Every reader answers "what should be shown", never "all rows".**
  `getTestimonials()` filters on `isApproved`, `getBlogPost()` on `isPublished`
  as well as the slug. A draft must not be readable by anyone who guesses its
  URL just because the index does not link it.
- **Content pages revalidate on a timer** (`CONTENT_REVALIDATE_SECONDS`, 60s —
  `lib/content-cache.ts`). `force-dynamic` was the right correction to B-74 but
  made every visitor pay a database round trip, and often the ~1.9s handshake
  that follows an idle pool. `/`, `/blog`, `/blog/[slug]` and `/gallery` are now
  ISR; the build's `prerender-manifest.json` is where to check what each route
  actually got. `/rooms`, `/rooms/[slug]` and `/booking/confirmation` stay
  dynamic — the first two read `searchParams`, and all three make claims that
  must be current.
- **The cache floor is time, not tags.** Nothing in this application writes
  rooms, gallery images or blog posts — they change through `seed-content.ts`,
  `seed-rooms.ts` or Prisma Studio. A cache invalidated only by
  `revalidateTag` would never be invalidated for any of them, which is B-74
  with a longer fuse. Tags are layered on top only where an in-app writer
  exists: `/api/admin/testimonials/[id]` calls `revalidateTag` so Approve takes
  effect at once instead of within the minute.
- **Nothing behind `cachedRead` may return a `Date`.** Next's data cache stores
  what it is handed as **JSON**, so a `Date` goes in and a string comes back on
  every cache hit. `SiteTestimonial.stayDate` was typed `Date`, the home page
  believed it and called `toLocaleDateString`, and `/` died — at prerender it
  failed `next build`, and a deployed build would have 500'd the home page on
  the first hit after each 60s window (B-78). Convert **below** the cache, in
  the reader itself: fixing it at the call site would leave `cachedRead`'s two
  paths — through the cache in a page, straight through in `perf-queries.ts`
  and the `verify-*.ts` scripts — returning different types for one field.
- **Cached readers use `cachedRead`, not `unstable_cache` directly.** Next's
  data cache only exists inside a request, so a bare `unstable_cache` throws
  `Invariant: incrementalCache missing` when `prisma/perf-queries.ts` or a
  `verify-*.ts` script calls the same function. `cachedRead` reads straight
  through in that case. It also means the profiler reports the *uncached* trip
  count, which is the right worst case to watch.
- **A failed load is not an empty page.** "No posts" tells a visitor the
  property has none, when in truth we never managed to ask — the same
  distinction `ErrorState` exists for in the admin panels (B-39).
- **`lib/blog-posts.ts` is seed input only.** No page reads it. Editing it
  changes what a fresh seed writes, not what the site serves.

`prisma/seed-content.ts` owns this content and is idempotent. `--exclusive`
**retires** anything not listed — `isActive: false`, `isApproved: false` —
rather than deleting it, which is what keeps `seed-demo.ts`'s invented guest
reviews from publishing as real ones now that the site reads the table.

The Hindi and Marathi columns on `blog_posts` are nullable and unused. The site
is English-only by decision (see **Strings**), so nothing writes them; do not
start filling them in.

### Packages were removed
The property does not sell packages, so **there is no `/packages` page, no
Setup → Packages tab, no `/api/admin/packages` routes and no `getPackages()`**.
The nav link, the footer link, the sitemap entry and the `packages` /
`meta.packages` copy in `messages/en.json` went with them.

**The `Package` model and the `packages` table are deliberately still there,
and nothing reads them.** They were kept so the existing rows survive if the
property ever starts selling packages again; `prisma/seed-content.ts` still
writes them, which is inert. Do not treat the table as live content, and do not
wire a new reader to it without asking — the reason it has none is a decision
about what the property offers, not an oversight.

## Email HTML — `lib/html-email.ts`
**Escape every interpolated value in an email body.** All three senders
interpolated raw (B-63), and the one that mattered was `/api/contact`, where
the reader is *staff*: a name of `<a href="…">Approve refund</a>` rendered as a
live link in the inbox of whoever was handling the enquiry.

- `escapeHtml(value)` for a field, `escapeHtmlWithBreaks(value)` for anything
  multi-line. **Never `escapeHtml(text).replace(/
/g, "<br/>")` in the other
  order** — escaping after inserting the tag prints `&lt;br/&gt;` to the
  reader, which is why the sequence lives in one function.
- **Subjects are not escaped.** They are plain text in every mail client, so
  entities would show up literally in the inbox list.
- In `substituteTags`, escaping is on for the email path and off for WhatsApp:
  that one builds a `wa.me` URL, where `&amp;` would be shown to the guest.

## SEO — `lib/site-url.ts`, `lib/structured-data.ts`
The property sells direct, against OTAs charging commission for the same
booking, and had none of the machinery that competes for that traffic: no
sitemap, no robots.txt, no structured data, and no `metadataBase` — so a link
shared on WhatsApp previewed with no image and the site-wide title, whichever
page it pointed at (B-66).

- **Every canonical URL comes from `absoluteUrl()`**, which reads
  `NEXT_PUBLIC_SITE_URL` and strips a trailing slash. Never build one by
  interpolating the env var — that is how `https://riocasa.in//rooms` happens.
  It falls back to the production domain rather than localhost: a build with
  the variable missing should emit *stale* canonicals, not ones pointing
  crawlers at a laptop.
- **`pageMetadata(key, path)` takes the path** and sets `alternates.canonical`
  with it. `/rooms` and `/rooms/[slug]` carry `?checkIn=&checkOut=` on every
  link, so without a canonical each date combination is crawled as a separate
  page competing with the room's own.
- **Open Graph titles must spell the brand out.** The root `title.template`
  wraps the `<title>` tag *only* — verified against rendered HTML. A page that
  leaves `openGraph.title` unset inherits the root layout's site-wide value
  verbatim, so it previews as the home page. This is the one place the brand is
  written twice on purpose, and `page-metadata.test.ts` is scoped to `title:`
  accordingly (the B-52 guard still applies to the tag).
- **Nothing in the schema graph is invented.** `priceRange` and
  `numberOfRooms` are derived from `getRoomCategories()`, so what a search
  result quotes is what checkout charges; amenities take the *intersection*
  across categories, the same rule that stops one room's forest view being
  sold as the property's (B-55). `geo` is emitted only when
  `NEXT_PUBLIC_HOTEL_LATITUDE`/`LONGITUDE` are both set — a plausible guess
  puts the property at the wrong pin.
- **Structured data must not take a page down.** The home page and the sitemap
  both build theirs inside `try`/`catch`: a sitemap missing its room URLs is a
  bad day, and a 500 where a crawler expects XML is a worse one.

`/booking/confirmation` is disallowed in robots.txt and deliberately has no
canonical — its URL carries a booking id.

## Activity log (`audit_log`)
`/admin/setup?tab=audit` reads it. Seventeen paths wrote it and nothing read it
for a long time (B-69), so the answer to "who cancelled this?" needed a
database client and was never actually asked.

- **`owner`, not `manager`.** The only surface besides staff administration
  gated that high, and deliberately so: a manager is inside the group the log
  exists to oversee, and knowing its coverage is most of what defeats it.
- **Read-only by construction.** The route exports `GET` and nothing else, and
  a test asserts that. An audit trail the application can edit is not evidence;
  that holds for an owner too. Never add a delete, not even for tidying.
- **`SYSTEM_ACTOR` (`"system"`) is the actor for guest-driven and automated
  writes** — website bookings, payment verification, the hold sweeper. The view
  hides them by default, because one booking writes two or three and they bury
  the staff action someone opened the screen to find.
- **`userId` is a plain column, not an FK.** An audit row must outlive the
  account that wrote it — a foreign key would either block deleting a staff
  member or cascade the evidence away. Names are resolved in a second query and
  a miss renders as "Deleted account" rather than dropping the row.
- **`AUDIT_ACTION` in `lib/labels.ts` is the vocabulary.** Add an entry when
  you add a write site; an unknown action still shows, rendered as its raw
  value. `notable` marks the actions that move money or remove inventory, and
  is the view's default filter.

## Operational alerts — `lib/alerts.ts`
The dashboard's "Needs attention" banner. Seventeen paths write `audit_log` and
the settlement code shouts `PAYMENT RECEIVED FOR A CANCELLED BOOKING` into
`console.error`, and until this existed the only reader for any of it was
`/admin/setup?tab=audit` — which an owner has to think to open. Nobody watches a
log stream for a 29-room property, so a guest's money could sit unrefunded
until someone happened to wonder.

- **Two things qualify, deliberately.** Money the property is holding that is
  not its own (a payment taken for a stay that was cancelled and could not be
  reinstated), and a stay the system still believes is in progress past its
  departure day (B-51's class). Both need a human decision and neither appears
  anywhere else in the panel. This is **not** a general error feed: an alert
  nobody can act on trains people to ignore the ones they can.
- **Matched on booking columns, not by reading `audit_log` JSON.** A cancelled
  stay holding a `razorpayPaymentId` with no `refundAmount` set is the durable
  fact; the audit row is a record of how it got that way. There is no
  `refunded` payment status, so `refundAmount` being set is what marks one
  handled.
- **Front desk does not fetch the money half at all.** `getOperationalAlerts`
  takes `includeMoney` and skips the query, rather than fetching it and hiding
  it in the markup. An overdue checkout *is* theirs — they can walk to the room.
- **The banner renders nothing when there is nothing.** A banner that is always
  present stops being read.

## Inbound inquiries
`/admin/guests?tab=inquiries` reads `contact_inquiries`, which `/api/contact`
writes. For a long time nothing read it at all, so a submission reached staff
only if the best-effort Resend notification landed (B-61).

- **It is a worklist, not a log.** The default view is `handledAt: null`, and
  `handledBy` is stamped from the session so a colleague knows who to ask.
- **`frontdesk`, not `manager`.** An inquiry is a prospective guest asking
  whether a room is free; gating it higher keeps leads from the people who
  answer the phone.
- **The sidebar badge is the point.** `AdminSidebar` keys badge counts by
  `href`; a tab nobody has a reason to open is barely better than no tab.

## Strings (`messages/en.json`)
**This site is English-only. Do not add Hindi, Marathi, or any other locale.**
`middleware.ts` registers `locales: ["en"]` and `i18n.ts` always loads
`en.json`; `/hi` and `/mr` 404 by design. next-intl is kept purely as the
string store so copy lives in one file instead of being scattered in JSX.

- `useTranslations('namespace')` in client components
- `getTranslations('namespace')` in server components / metadata
- Keys live in `messages/en.json`, grouped by namespace

**Page titles and descriptions are copy too**, and live under the `meta`
namespace. A page supplies them in one line —
`export const generateMetadata = () => pageMetadata("about");` from
`lib/page-metadata.ts`. Two rules the root template imposes:

- **Never put the brand in a page title.** `app/layout.tsx` sets
  `template: "%s | Rio Casa Mahabaleshwar"`, so "Rooms — Rio Casa" renders as
  "Rooms — Rio Casa | Rio Casa Mahabaleshwar". The blog and privacy pages both
  did this (B-52); a test now fails on any title containing "Rio Casa".
- **The home page sets nothing on purpose.** `title.default` applies verbatim
  and the template only wraps child titles, so `/` gets the unsuffixed default.

A client component cannot export metadata — give it a sibling `layout.tsx`, as
`/contact` has. (`/gallery` used to need one and no longer does: reading its
images from the database made the page a server component.)

**The admin panel titles itself separately** — `lib/admin-metadata.ts`, applied
through `app/admin/layout.tsx`, which overrides the marketing template with
`ADMIN_TITLE_TEMPLATE` and adds `noindex`. Every admin page inherited the root
default until recently, so a manager with the calendar and a booking open saw
the same tab title on both.

- **The tab label leads, then the hub**: "Reports · Money", not "Money".
  `?tab=reports` and `?tab=invoices` are the same *page*, so a per-page title
  fixes nothing. Hub pages call `adminHubMetadata(href, searchParams.tab)`.
- **A layout with child routes uses `adminSectionMetadata`, not
  `adminMetadata`.** A plain string title on a layout consumes the template
  inherited from `app/admin/layout.tsx` and leaves nested routes bare —
  `/admin/bookings/[id]` rendered "Booking" with no suffix while
  `/admin/guests/[id]`, whose parent sets no title, kept it.
- `__tests__/unit/lib/admin-metadata.test.ts` fails the build if an admin page
  that renders has no title of its own or from a sibling layout, if two tabs
  collide, or if the suffix is restated anywhere outside the constant.

**Mind the namespace.** A key read from the wrong one renders the raw key path
to the visitor — next-intl does not fall back. `perNightPlusGst` lives under
`rooms`; the key it replaced was once read as `booking.perNight`, which is how
the booking wizard showed guests "₹5,500 booking.perNight". Missing keys log
`IntlError: MISSING_MESSAGE` in the console; that error is worth grepping for
after touching copy.

**A list of keys and the list that reads them have to agree.** The gallery's
filter labels are the worked example: `categories` in `GalleryGrid.tsx` names
the four filters the page offers, and each needs a key under
`gallery.categories`. A filter with no key renders `categories.<name>` to the
visitor as a button label.

For a long time the component held its own literal map of those labels, which
is the only reason a `gallery.categories` namespace could sit in the string
store completely unread — with `dining` and `events` entries matching no filter
and no row in `gallery_images`, reading as live options nobody could reach.
`gallery-lightbox.test.tsx` now checks both directions. Mocked component tests
cannot: they supply their own message map, which is exactly the blind spot.

## Running Locally
```bash
npm run dev          # Start dev server on :3000
npx prisma studio    # Open DB GUI
npx prisma migrate dev --name <name>   # Create + apply a migration (local only)
npx prisma migrate deploy              # Apply pending migrations (shared/prod)
npx prisma migrate status              # What's applied where
```

### Prisma 7
The client is **Rust-free** — generated TypeScript in `lib/generated/prisma`
(gitignored, built by `prisma generate`, already wired into `npm run build`).
That took the deployed client from ~47 MB to ~1.9 MB with no native binary,
which is the whole reason for being on 7.

Consequences worth knowing before editing anything database-shaped:

- **A driver adapter is mandatory.** `lib/prisma.ts` uses `@prisma/adapter-pg`.
  There is no built-in connection layer any more.
- **Import from `@/lib/generated/prisma/client`,** not `@prisma/client` — the
  client is no longer generated into `node_modules`.
- **`datasource.url` is gone from `schema.prisma`.** The CLI reads it from
  `prisma.config.ts`; the runtime gets it via the adapter.
- **`.env` is not auto-loaded.** `prisma.config.ts` and `prisma/script-client.ts`
  both `import "dotenv/config"` for this reason.
- **Client middleware (`$use`) was removed.** Use client extensions.

### Booking concurrency
`createBooking` holds a SERIALIZABLE transaction with `SELECT … FOR UPDATE` on
the room row, so simultaneous bookings for one room serialise. Three things keep
that from surfacing as noise:

- **Pool size** (`DATABASE_POOL_MAX`, default 20). node-postgres defaults to 10;
  waiters then could not open a transaction at all and failed with `P2028`.
- **`withSerializableRetry`** retries `P2034`/`P2028` with jittered backoff.
  Postgres SERIALIZABLE *expects* clients to retry — without it, losing requests
  reached guests as "Something went wrong."
- **`maxWait: 15s` / `timeout: 20s`** on the transaction, because a waiter
  legitimately needs longer than one transaction's worth of time.

`ROOM_NOT_AVAILABLE` and `BLOCKED_DATE` are deterministic and never retried.
A serialization failure raised by a **raw** query is not `P2034` — Prisma
reports it as `P2010` with SQLSTATE `40001` in `meta.code`. Both the room lock
and the availability re-check are raw, so `isTransientTxError` matches on the
SQLSTATE as well; matching only on `P2034` means every loser of a race reaches
the guest as "Something went wrong."

#### Keep the critical section short
Bookings for one room run strictly one at a time, so the Nth guest in the queue
waits for everyone ahead of them. **The length of the critical section, not the
length of the request, is what sets the tail latency.** Twelve concurrent
bookings for one room took ~22s when the transaction did all of its work under
the lock; the same test now runs ~12s with every loser cleanly rejected.

**A party locks every room in one ordered pass.** `guardRoomsAvailability` takes
them with `ORDER BY id … FOR UPDATE`, and that ordering is the point: two
parties overlapping on rooms — one taking {101, 105}, the other {105, 101} —
deadlock if each locks in the order its guest happened to pick. Postgres locks
at the `LockRows` node above the sort, so the sort order *is* the lock order.
`guardRoomAvailability` is the one-room wrapper over it.

**Every path that writes a booking goes through `guardRoomAvailability(tx, …)`**
— it takes the `FOR UPDATE` and re-checks conflicts *and* blocked dates in one
round trip. It is a shared function because the admin walk-in route used to
hand-roll its own check: no lock, no blocked-date test, and a conflict predicate
that disagreed with this one about failed payments, so a room the calendar
showed as free could not be booked at the front desk. New booking routes call
it; they do not write their own availability query.

Only three things run with the room locked: the `FOR UPDATE`, the availability
re-check, and the insert. When adding to a booking path, put the new work in
whichever of these is true:

| Where | For work that… | Examples |
|---|---|---|
| Before the transaction | cannot be invalidated by a competing booking | rate plan, pricing, GST, promo claim, booking number |
| Inside the tx, before `FOR UPDATE` | needs the isolation but not the room | the guest lookup/create |
| Under the lock | decides whether the room is free | the re-check, the insert |
| After the commit | is bookkeeping | guest totals, audit log |

Post-commit bookkeeping is deliberately non-fatal: a booking that exists must
not be lost because an audit row failed. That is why guest totals are repairable
(`prisma/repair-data.ts`) rather than transactional.

Do **not** fan the pre-transaction reads out with `Promise.all` — two pool
connections per in-flight request is how contention turned into `P2028`.

Verify with `npx tsx prisma/verify-booking-race.ts [n]` — fires n simultaneous
bookings at one room, asserts exactly one wins, and reports the latency spread.
Run it after touching the transaction, the isolation level, the pool, or the
Prisma version. Unit tests mock the database and cannot catch any of this.
Pipe it to `tail`, never `head`: SIGPIPE kills the script before its cleanup and
leaves a booking behind that fails every later run.

#### Where booking code lives
`lib/booking-service.ts` had grown to ~1900 lines and 30+ exports across nine
unrelated concerns. Two were split out; the transaction core deliberately was
not, because pricing, allocation and the room lock are genuinely one unit.

| Module | Holds | Depends on booking-service? |
|---|---|---|
| `lib/document-numbers.ts` | `nextDailyNumber`, `nextBookingNumber` | no — re-exported from there for `createGroupBooking` |
| `lib/channel-manager.ts` | `detectConflicts` | no |
| `lib/aiosell.ts` | the AioSell channel manager — see below | **yes** — so booking-service must *not* import it statically |

The asymmetry is the point. `document-numbers` imports nothing back, so a
re-export is safe and existing imports keep working. `aiosell` calls
`createGroupBooking`, `getAvailableRooms` and `freeRoomsByTypePerNight`, so a
static import from booking-service back into it would close a cycle.
`announceInventoryChange` reaches it with a lazy `import()` for exactly that
reason; everything else imports `@/lib/aiosell` directly.

Bookings are only one of three callers of `nextDailyNumber`; laundry dispatch
and invoice generation allocate their own sequences from the same table, and
both used to import it from a module named after bookings.

#### Daily document numbers — `nextDailyNumber(scope, prefix, day, pad)`
`<PREFIX>-YYYYMMDD-NNN`, allocated by a one-row upsert on `daily_counters`.
One row per `(scope, day)`, so each document type has its own sequence:

| Caller | Scope | Shape |
|---|---|---|
| `nextBookingNumber(day)` — website **and** admin walk-in | `booking` | `BK-20260901-001` |
| `POST /api/admin/laundry` | `laundry` | `LB-20260727-01` |

**Never derive one of these with `COUNT(*)`.** Both callers used to, and both
were broken the same way: two writers on the same day read the same count,
compute the same suffix, and the second insert dies on a unique index —
reported to a guest as "this room was just booked" and to housekeeping as
"Server error", with the linen already handed over. For bookings it was worse
still: the prefix came from the check-in day while the count window came from
`created_at`, so **every advance booking for the same date computed `-001`**,
and a COUNT over a predicate takes a predicate lock that let bookings for
unrelated rooms abort each other.

One table and one function on purpose. A second allocator for laundry would
have been less code to write and is exactly how the two booking paths drifted
apart before.

Allocation sits outside the surrounding transaction, so a failed write burns a
number. Gaps are expected; duplicates are not.

**Backfill before you point a new scope at this.** Starting a sequence at zero
for a day that already has numbers in circulation re-issues one and fails on the
unique index — see `4_daily_counters` for the pattern.

#### Promo codes
`claimPromo` reserves a use with a single guarded `UPDATE … WHERE (usage_limit
IS NULL OR used_count < usage_limit)`, so the cap is enforced by the statement
itself and needs no surrounding transaction. Claiming happens *before* the
booking transaction — a shared counter row touched under SERIALIZABLE is
contention between bookings that have nothing to do with each other. Because
the claim precedes the availability decision, `createBooking` must hand it back
via `releasePromoClaim` on any failure, or losing a race burns a redemption.

### Migrations
The schema is under migration control as of `0_init`, which was **baselined**
from the existing database — it was generated with `migrate diff` and marked
applied, not replayed. The migrations are:

| Migration | Contents |
|---|---|
| `0_init` | Every table, index and FK in `schema.prisma` |
| `1_double_booking_guard` | `btree_gist`, the `no_overlapping_bookings` exclusion constraint, and the five hand-written indexes |
| `2_booking_counter` | `booking_counters`, backfilled from the highest `BK-` suffix already issued per date |
| `3_blocked_dates_unique` | Two **partial** unique indexes on `blocked_dates` — `room_id` is nullable and means "every room", and a plain `UNIQUE` treats NULLs as distinct |
| `4_daily_counters` | `daily_counters` (`scope`, `day`), replacing `booking_counters`; laundry sequences backfilled |
| `6_room_extra_bed_rate` | `rooms.extra_bed_rate`, backfilled to ₹1,000 for every room that takes one |
| `7_booking_groups` | `booking_groups` and `bookings.group_id` — one reservation, several rooms |
| `8_rate_limits` | `rate_limits` — fixed-window request counters for the three public endpoints |
| `9_contact_inquiry_handled` | `contact_inquiries.handled_at` / `handled_by`, plus a partial index for the open view |
| `10_content_english_only` | `packages` Hindi/Marathi columns made nullable, duplicate packages and testimonials removed, `packages.name_en` made unique, `blog_posts.excerpt`/`category` added, content indexes |
| `13_payment_idempotency` | Unique index on `payments (razorpay_payment_id, booking_id)` — two settlement paths now race for every online payment |
| `9_1_channel_booking_ref` | `booking_groups.source_booking_id` + unique `(source, source_booking_id)` — one OTA reservation, one stay, however often AioSell delivers it |
| `9_2_booking_pay_at_hotel` | `bookings.pay_at_hotel` — an OTA guest who pays on arrival is not revenue until the desk collects (B-83) |

**Migrations apply in alphabetical order, not numeric.** On a fresh database
`10_…` through `13_…` run *before* `2_…`, because Prisma sorts directory
names as strings. They survive that only because none of them touches a table
created by 2–9. `9_1_channel_booking_ref` is named so it sorts after
`7_booking_groups`, which it alters — it was first written as `14_…` and
failed on an empty database with "relation booking_groups does not exist",
while passing on Neon where 0–13 were already applied. Renaming an applied
migration rewrites history, so the numbering cannot be fixed retroactively:
**name a new migration so it sorts after everything it depends on** (`9_2_…`,
`9_3_…` while they last), and check it with `migrate deploy` against an
empty database, not only against Neon.

**`\d` does not work in this database's regex operator.** `'LB-20260727-01' ~
'^LB-\d{8}-\d+$'` evaluates *false* on Neon while the `[0-9]` form is true, so
use bracket classes in migration SQL. A backfill whose predicate matches
nothing fails silently and then hands out a number that already exists —
`2_booking_counter` has the `\d` form and is logged as B-22 in `BUGS.md`
(`4_daily_counters` re-runs that backfill correctly, so it is closed in
practice).

`1_double_booking_guard` holds objects Prisma cannot express in the schema. It
was previously a loose `prisma/add_exclusion_constraint.sql` that had to be run
by hand with `psql` — and **it never was**, so the live database ran without
Layer 1 while the code claimed it was protected. Anything that cannot live in
`schema.prisma` belongs in a migration, never in a file someone is expected to
remember.

**`DATABASE_URL` points at Neon.** Two consequences:
- Never run `migrate dev` or `migrate reset` against it — both can drop data.
  Use `migrate deploy`.
- Neon times out Prisma's advisory lock. Prefix with
  `PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK=1` and use the **direct** endpoint
  (hostname without `-pooler`) for DDL.

The exclusion constraint rejects a second overlapping booking outright, so
`createBooking` can hit a raw constraint violation on `no_overlapping_bookings`
under a race — that is Layer 1 doing its job, not a bug.

### Browser testing
`node scripts/shot.mjs <path>` screenshots a page (admin login handled) — the
fast check that something still renders. For interactive testing, console
errors, or network inspection, the `chrome-devtools` MCP server in `.mcp.json`
drives a real Chrome. See the `run-app` and `test-in-chrome` skills.

### Performance testing
Four harnesses. The first three are read-only and safe against the live
database; the fourth writes and cleans up after itself.

| Script | Measures |
|---|---|
| `npx tsx prisma/perf-queries.ts` | **round trips per request** — instruments the Prisma singleton and runs the real page-data functions and route handlers in-process |
| `npx tsx scripts/perf-http.ts` | **what the visitor waits for** — TTFB and total against a running server |
| `npx tsx scripts/perf-load.ts` | **throughput and the saturation knee** — concurrent GETs at rising concurrency |
| `npx tsx scripts/perf-client.ts` | **what the browser pays** — LCP, CLS, main-thread blocking and bytes, in Chromium at phone size |
| `npx tsx prisma/verify-booking-race.ts n` | the **write** path: n simultaneous bookings for one room, exactly one winner |
| `npx tsx scripts/verify-webhook.ts` | that `/api/payment/webhook` is reachable, its secret matches, and the raw body survives the request path — read-only, safe against production |
| `npx tsx scripts/verify-aiosell.ts` | that the AioSell credentials are accepted, AioSell's room ids, and the reservations it holds — read-only unless `--push` |

**Count round trips, do not trust the clock.** `DATABASE_URL` is a Neon
endpoint in us-east-1: a statement costs ~250ms from a laptop in India and a
couple of ms from a Vercel function in the same region, so an absolute timing
taken locally says almost nothing about production. The statement *count* is
identical in both places, which is why it is the headline column — and it is
the thing a change can quietly make worse.

Measured on 2 Sep 2026, the queries themselves are not the problem: `EXPLAIN
ANALYZE` puts the calendar's month window at **0.07ms** over 169 bookings, and
the seq scans are the right plan at that size. Everything else is the wire.
Four shapes to watch for, because all of them add trips without looking like
they do:

- **A `findMany` with a relation `select` is two round trips**, not one — and
  a select *shared* across several lists pays that per list.
  `/api/admin/night-audit/summary` shared one `bookingSelect` carrying
  `room: { select: … }` across four `findMany` calls and issued ten statements,
  four of them the identical rooms query. It now reads the ~29 rooms once and
  attaches them in memory: 5 trips. Prefer a join key plus an in-memory
  `Map` over a relation select on any list a request reads more than once.
- **Two lists that differ only by a bound are one query and a filter.** That
  same route read today's arrivals and yesterday's no-shows as separate
  statements, and due departures as a third alongside in-house — adjacent
  windows over the same predicate. Reading the wider window once and splitting
  it in memory is exact, not an approximation, as long as the sort order is
  shared. Watch for it in the profiler's "issued more than once" section: it
  matches on SQL *text*, so a parameterised statement run twice with different
  bounds shows up there and is usually this shape.
- **A nested `include` costs a trip per relation, at every level.**
  `/api/admin/rooms/status` — the board the front desk keeps open all day, and
  the heaviest request in the profiler at 6 trips — asked for rooms with
  `roomStatus` and, inside that, `currentGuest` and `currentBooking`. Four
  statements before today's arrivals were even counted. Read flat and
  reassembled through `Map`s it is 5, and the JSON it returns is unchanged, so
  `RoomBoard.tsx` never had to know. The occupying bookings and today's
  arrivals also collapsed into one widened `bookings` query — the shape above,
  applied to two sets that differ by predicate rather than by bound. A booking
  can be in both (a room whose guest leaves and whose next guest arrives the
  same day), so membership is tested independently rather than by partitioning.
- **Several aggregates over one table are one `groupBy`.**
  `/api/admin/reviews` issued a `count()`, a second `count()` narrowed to
  `responded`, and an `_avg` of the rating — three statements, all unfiltered,
  differing only in what they asked about the same rows. One
  `groupBy({ by: ["responded"], _count, _sum })` answers all three and takes the
  route from 5 trips to 3. The mean is recombined as summed rating over summed
  count, which is what `_avg` computes — exact, not an approximation, and
  ratings are integers so nothing is lost.
- **The pool pays a ~1.7s TLS handshake whenever it has to grow.** Concurrent
  handshakes overlap, so opening five connections costs what opening one does
  — but the first `Promise.all` in a process is slow even when a connection is
  already warm, and on Vercel every scaled-up instance pays it again.

`perf-http.ts` must point at `npm run build && npm start`. Against `next dev`
the first number is a route compile and the rest measure a build that never
ships.

**Throughput is `DATABASE_POOL_MAX / (trips × RTT)`**, and the measured numbers
land within ~15% of it at every level: the 2-trip availability endpoint peaked
at 41 req/s, `/rooms` at 10 and the night-audit summary at 9, where the formula
predicts 40, 11 and 8. Those were measured at 2, 7 and 10 trips; `/rooms` has
since been cut to 4 and the summary to 5, so both ceilings are now higher than
the figures above. The same pass took `/api/admin/rooms/status` from 6 to 5 and
`/api/admin/reviews` from 5 to 3. Past the knee, latency climbs while
throughput stays flat — requests are queueing for a connection, not for
Postgres. So **cutting a request's trip count raises the ceiling for every
other request too**, because it hands the connection back sooner. No errors
appeared at any level up to 32 concurrent; the pool settings hold.

**Two server-side caches make a first measurement lie**, and both were mistaken
for page problems before being tracked down:

- **The pool closes idle connections after 30s** (`idleTimeoutMillis`), so the
  next database-backed page pays the ~1.9s handshake again — reproduced three
  times, with the prerendered home page answering in 31ms throughout. On a
  property this quiet, that is not an edge case; it is what a typical visitor
  arriving from a search result gets.
- **`next/image` optimises on demand**, caching per (image, width) under
  `.next/cache/images`. With that cache cleared, LCP on `/` was 1108ms against
  192ms warm. `perf-client.ts` therefore loads each page twice and reports the
  second.

`verify-booking-race.ts` must be piped to `tail`, never `head` — SIGPIPE kills
it before cleanup and leaves a booking that fails every later run.

## Environment Variables
See `.env.example` — the committed template. Copy it and fill in real values
(`cp .env.example .env.local`). `.env` itself is gitignored, so a fresh clone
has no copy of it; the template is what a new checkout starts from.
- `DATABASE_URL` — PostgreSQL connection string
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` — from Razorpay dashboard
- `RESEND_API_KEY` — from resend.com
- `NEXT_PUBLIC_WHATSAPP_NUMBER` — resort WhatsApp number (with country code, no +)
- `JWT_SECRET` — signs admin sessions. **Required in production**: without it
  every login 500s and every session 401s, on purpose. The committed
  development fallback is public, so reaching it in production would let anyone
  who can read this repository mint an `owner` token. Fails shut, like
  `CRON_SECRET`.
- `RAZORPAY_WEBHOOK_SECRET` — signs deliveries to `/api/payment/webhook`. Not
  the key secret: it is the value entered in the Razorpay dashboard when the
  webhook is created. **Unset means every delivery 503s**, so a guest who closes
  the tab mid-checkout is rescued only by the next hold sweep. Fails shut, like
  `JWT_SECRET` and `CRON_SECRET`.
- `AIOSELL_*` — the channel manager; eight variables, all blank means off.
  The two `AIOSELL_WEBHOOK_*` fail shut like `JWT_SECRET`. See **AioSell
  channel manager** above and `.env.example`.
- `BOOKING_HOLD_MINUTES` — optional, default 60. How long an unpaid website
  booking keeps its room before `expireStalePaymentHolds()` voids it.
