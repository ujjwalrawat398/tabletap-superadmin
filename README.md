# TableTap Super Admin (separate owner app)

The super admin does **not** live in the main TableTap app anymore — no
`/superadmin` pages, no `/api/superadmin` routes there. This is a small
standalone Next.js app that talks to the **same** Supabase/Postgres
database as the main app (tables `super_admins`,
`super_admin_credentials`, `restaurants`, `staff_profiles`,
`staff_credentials`, `tables`, `orders`).

The main app enforces subscriptions (cancel = guest page + staff login +
admin all stop immediately). This app is where the owner approves
restaurants and flips those switches.

## Routes

- `/login` — owner sign-in (email + password, rate-limited 8/10 min)
- `/` — panel: all restaurants (status badge, plan end, staff/table/order
  counts), add/approve a restaurant (name, slug, phone, address, owner
  name/email/password, plan months, default 12), suspend / cancel (two-step
  confirm + reason) / reactivate (extend 1–36 months) / set a plan end date
- `GET /api/superadmin/list`, `GET /api/superadmin/restaurant?id=…`
- `POST /api/superadmin/create`, `POST /api/superadmin/set-status`,
  `POST /api/superadmin/extend`, `POST /api/superadmin/login`,
  `POST /api/superadmin/logout`
- `GET /api/health` — database health probe

Installable PWA: manifest + service worker + icons, so it installs on a
phone from the browser (Add to Home screen) and works in any browser.

## Run locally

```sh
npm install
npm run dev        # http://localhost:3101 (embedded PGlite demo database)
```

`npm run dev` / `npm start` generate a local `SESSION_SECRET` into
`.env.local` if missing (local only — production must set a real one).

## Production (Vercel — separate project from the main app)

Environment variables (same database as the main TableTap app):

- `DATABASE_URL` — Supabase/Postgres connection string (required; the app
  fails closed without it)
- `SESSION_SECRET` — random, at least 32 chars (signs the `tt_super`
  cookie; must be the same value on every instance — do NOT let it be
  generated per boot on a hosted platform)

The database migration (`supabase/migrations/0010_multi_tenant.sql` in the
main repo) must already be applied — it creates `super_admins` /
`super_admin_credentials` and the subscription columns.

## Create the first super admin

```sh
SUPERADMIN_EMAIL=you@tabletap.in SUPERADMIN_PASSWORD='...' npm run seed:superadmin
```

(With `DATABASE_URL` set it writes to Postgres; otherwise it needs
`PGLITE_DIR`.) The password is never printed or stored in plaintext —
only a scrypt hash lands in `super_admin_credentials`.

## Tests

```sh
npm run build
DEMO_MODE=on npm run start   # port 3101, embedded demo database
npm run test:smoke           # login, CRUD, cancel/reactivate, auth bypass,
                             # cookie tampering, CSRF, SQLi, rate limit, logout
```

## Security notes

- Every API route requires the `tt_super` cookie, re-validated against
  `super_admins` on every call; the payload carries an explicit `sa: true`
  marker, so a staff cookie from the main app can never satisfy it.
- Login is rate-limited (8 attempts / 10 min per email+IP); state-changing
  POSTs enforce same-origin (CSRF guard); all ids are validated as UUIDs
  and existence-checked (unknown id → 404, bad id → 422).
- All queries are parameterised; restaurant names/inputs are validated
  with zod before any SQL runs.
- Known residual (same as the main app): a stolen signed cookie stays
  valid until its 12h expiry — there is no server-side revocation list.
  Mitigated by HttpOnly + SameSite=Lax + per-request DB revalidation.
