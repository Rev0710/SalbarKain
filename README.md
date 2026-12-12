# SalbarKain — Local Surplus Food Rescue

Free-stack MERN monorepo for local merchants, buyers, and verified NGOs.

## System architecture

SalbarKain is a MERN monorepo (`client/` and `server/` npm workspaces). The React app is an installable PWA served by Vercel; it talks only to the Express API on Render, which owns every rule (stock, limits, payments, verification) and is the only part that reaches MongoDB and the outside services.

```mermaid
flowchart TB
  subgraph People["People"]
    direction LR
    B["Buyers"]
    M["Merchants"]
    N["NGOs"]
    A["Admins"]
  end

  subgraph Vercel["Vercel: client/ (React 19, Vite, Tailwind)"]
    direction LR
    PWA["Installable PWA<br/>pages, maps, QR pass, scanner"]
    SW["Service worker<br/>offline shell, tiles, push, icon badge"]
  end

  subgraph Render["Render: server/ (Node, Express, Mongoose)"]
    direction LR
    MW["Middleware<br/>helmet, CORS, rate limits,<br/>JWT auth, roles, sanitizing"]
    API["Routes and controllers<br/>/api/auth, batches, claims, merchants,<br/>ngos, admin, messages, notifications, push"]
    WK["Expiry worker<br/>every 60 s"]
  end

  subgraph Services["Hosted services (free tiers)"]
    direction LR
    DB[("MongoDB Atlas<br/>users, batches, claims, messages,<br/>notifications, impact, audit logs")]
    IMG["Cloudinary<br/>food photos, private permits<br/>(ImgBB fallback for photos)"]
    MAIL["Email<br/>SMTP, Brevo or Gmail API"]
    PUSH["Browser push services<br/>Web Push, VAPID"]
  end

  subgraph Public["Public web services"]
    direction LR
    GID["Google Identity<br/>sign-in"]
    TILES["Map tiles<br/>OpenStreetMap, Esri"]
  end

  People --> PWA
  PWA <--> SW
  PWA -- "HTTPS JSON, Bearer JWT" --> MW --> API
  API <--> DB
  WK <--> DB
  API --> IMG
  API --> MAIL
  API --> PUSH
  PUSH -. "alert and unread count" .-> SW
  PWA --> GID
  API -. "verify ID token" .-> GID
  PWA --> TILES
```

**Client (`client/src`)**

| Part | What it does |
|---|---|
| `App.jsx` | Routes (`/`, `/map`, `/messages`, `/profile`, `/workspace`, `/admin`, `/admin/login`, `/admin/activate`), the session, the header and the phone bottom bars. |
| `pages/` | Buyer marketplace and map, merchant and NGO workspaces (`/workspace?tab=…`), admin command center, sign-in pages, public pages. |
| `components/` | Shared pieces: reservation drawer, QR pass, scanner, chat, notification bell, maps, workspace navigation. |
| `utils/` | API client (axios with the JWT), server clock, inbox polling, phone alerts, pull-to-refresh, pricing. |

**Server (`server/`)**

| Layer | Folder | What it does |
|---|---|---|
| Entry | `server.js`, `config/` | Express app, security headers, CORS, database connection and start-up index checks. |
| Guards | `middleware/` | JWT sign-in and roles, rate limits, uploads (type and size checks), input sanitizing, security audit, errors. |
| Routes | `routes/` | One router per area, mounted under `/api/...`. |
| Logic | `controllers/` | Request handling: listings, reservations, payments, verification, admin team, analytics. |
| Data | `models/` | Mongoose schemas and indexes (including the one-pending-reservation rule). |
| Services | `utils/` | Pricing, store hours, notifications and push, email, image upload, audit logs, the expiry worker. |

**How the main flows move through it**

1. **Posting food:** a verified merchant uploads a batch; the photo goes to Cloudinary, the batch to MongoDB, and buyers who keep new-food alerts on get one alert per store, in the app and on their phone (NGO-priority food alerts verified NGOs first).
2. **Reserving:** the stock decrement and the reservation are written in one MongoDB transaction, so two people can't take the last pack. The buyer gets a QR pass with a pickup deadline (45 minutes, or the store's cutoff).
3. **Paying online (optional):** the buyer uploads a receipt; the store confirms it or marks it not received. Money never passes through SalbarKain.
4. **Pickup:** the store scans the QR pass or types its code; completion and the impact-ledger entry are saved together.
5. **Clean-up:** every 60 seconds the worker expires missed pickups, puts their packs back on sale, and closes listings past their cutoff.
6. **Oversight:** admins verify partners, review reports and manage the admin team; every decision lands in the audit log with the admin's account.

**Deployment and checks:** Vercel builds `client/` (with a strict Content Security Policy in `vercel.json`); Render runs `server/` (`render.yaml`); MongoDB Atlas, Cloudinary and the email provider use free tiers. GitHub Actions (`.github/workflows/ci.yml`) runs the database tests against a throwaway MongoDB and builds the client on every push.

## Start locally

Requires Node.js 20.19+ (Node 22 LTS recommended). Copy `server/.env.example` to `server/.env`; set your Atlas M0 URI, a unique JWT secret of at least 32 characters, and Cloudinary credentials. Copy `client/.env.example` to `client/.env`. From the repository root run:

```sh
npm install
npm run dev
```

Client: http://localhost:5173 · API health: http://localhost:5050/api/health.

## Run the tests

From the repository root:

```sh
npm test                 # every check, with PASS / FAIL per file and a summary
npm test -- chat late    # only the files whose name contains "chat" or "late"
npm run check            # every check, then a production build of the client
npm run test:security    # database tests; needs TEST_MONGODB_URI (a database whose name includes "test")
```

The checks live in `server/tests/unit/`. They use stand-ins for MongoDB, email and phone alerts, so they never touch a real database and need no `.env`. The last line says `RESULT: ALL PASSED` or `RESULT: FAIL`, and a failing file shows where it stopped. The command exits with code 1 on any failure.

Never commit `.env` files. Create an Atlas Shared M0 cluster and database user. Allow your current IP for local work, copy the driver URI into `MONGODB_URI`, replace placeholders, and URL-encode reserved password characters. Atlas replica-set transactions keep inventory and claims consistent. In Cloudinary's free dashboard, copy cloud name, API key, and API secret into the matching server variables. Keep the secret server-side.

## API routes

- `POST /api/auth/register` — multipart KYB application for only `merchant` or `ngo`; permit upload is private and the account starts pending. Merchants and NGOs provide a street address, barangay, municipality/city, and map-selected GeoJSON point.
- `POST /api/auth/login` — returns a 7-day bearer JWT. Admin accounts are refused here.
- `POST /api/auth/admin-login` — admin sign-in with `email`, `password` and `adminCode` (the code is `ADMIN_ACCESS_CODE` on the server, or the team default). The client page is `/admin/login`, linked as “Sign in as admin” on the home page and footer.
- `GET /api/auth/admin-invite/:token` and `POST /api/auth/admin-activate` — a new admin opens the setup link a teammate sent (`/admin/activate?token=…`, valid 48 hours, single use) and sets their own password; the admin code is required too.
- `PATCH /api/auth/verification` — authenticated pending/rejected partners can submit or replace permit documents for review.
- `POST /api/batches` — verified-merchant-only multipart upload with a freshness attestation, a safe-until time, storage/allergen tags, optional 15-minute NGO priority, dynamic last-30-minute flash discount, Magic Bayong metadata, `maxPerBuyer` (packs one buyer may reserve per pickup; default 5, up to the batch quantity), or an owned `restockBatchId`.
- `PATCH /api/batches/:id` — the store edits a live listing: `itemName`, `price`, `quantity`, `maxPerBuyer`, `expiresAt`. Packs already reserved stay counted, so quantity can't drop below them; reservations keep the price they were made at.
- `GET /api/merchants/analytics?weeks=8` — the store's weekly numbers (posted, reserved, picked up, unclaimed, sell-through, kg, earnings) and best-moving items.
- `GET /api/batches/my-history` — verified merchant’s previous batches for one-click photo/tag restocking.
- `GET /api/batches?lat=...&lng=...` — active nearby batches, including free NGO-only donations; claims on those donations remain restricted to verified NGOs.
- `PATCH /api/batches/:id/report` — pseudonymized general reports (hidden after 3 unique devices) or spoilage reports (hidden after 2); hidden listings appear in the admin review queue.
- `POST /api/claims` — guest or verified NGO claim with `batchId`, `qty`, `buyerName`, `phone`, `deviceToken`, and required safety acknowledgement; returns the QR token and 45-minute pickup deadline.
- `PATCH /api/claims/:qrToken/verify` — verified merchant-only pickup verification; completion and impact ledger entry are atomic.
- `GET /api/stats/meals-saved` — completed pickup portions for the live navbar count.
- `GET /api/stats/impact?municipality=...&barangay=...` — global or area-filtered meal packs rescued, food kilograms saved, and CO₂e diverted.
- `POST /api/impact/mine` — returns a role-specific rescue tier and savings totals; guest lookups require both the saved phone and device token.
- `GET /api/health` — API and configuration status.
- `/api/admin/verifications` and `/api/admin/flagged` — admin-only review queues; permit links are short-lived and admin-only.
- `/api/admin/overview` (KPIs, heatmap and the first-time checklist status) and `/api/admin/export-menro` (CSV impact ledger for MENRO reporting) — admin-only.
- `/api/admin/team` — admin team: list, add a teammate by name and email (`POST`), new setup link (`POST /:userId/invite-link`), remove or restore access (`PATCH /:userId`). No one can remove their own access or the last active admin.
- `GET /api/admin/audit-log?action=&actor=&before=` — the activity log shown in the command center.
- `/api/notifications` — in-app notifications for orders, payments, messages and new food (`new_listing`, one per store until read).
- `/api/push` — phone alerts: `GET /settings`, `POST /subscribe`, `POST /unsubscribe`, `PATCH /preferences` (`newListingAlerts`).

Failed sign-ins are limited to 10 per network and email (and 60 per network across all emails) every 15 minutes; successful sign-ins are not counted, so people sharing Wi-Fi do not lock each other out. Sign-ups are limited to 20 per network. Reservation attempts are limited to 5 per account every 15 minutes (per network for guests). Guests may hold 2 pending passes per network; signed-in buyers are limited to one pending pass per account instead. A pending claim is unique by device token and normalized Philippine mobile number. The stock decrement and claim insert run in one MongoDB transaction; partial unique indexes enforce the one-pending-claim rule. Every 60 seconds, the worker expires unredeemed claims and restores their stock, then marks past-cutoff active or sold-out batches expired.

## Phone alerts and app badges

Buyers, NGOs and stores can turn on phone alerts from the bell menu. Alerts cover orders, payments, messages and (for buyers and NGOs) new food from stores; the installed app's icon shows the unread count, like a chat app. To turn alerts on for your deployment, run once:

```sh
npm run vapid --workspace server
```

and add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` to Render (and `server/.env` for local testing). On iPhone, alerts and icon badges work after SalbarKain is added to the Home Screen (iOS 16.4 or later).

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request: the server's database tests against a throwaway MongoDB replica set, and a production build of the client. It needs no secrets and never touches your real database.

## Development seed

Set `SEED_PASSWORD` in `server/.env` to a local password of at least 10 characters, then run from the repository root:

```sh
npm --workspace server run seed
```

Seeding is blocked unless `NODE_ENV=development`. It creates synthetic pre-verified stores near Pavia Public Market, Jaro Plaza, and La Paz Public Market, a verified demo shelter, a demo admin, a pending applicant, and sample batches with local SVG photos. Landmark pins are approximate demo centers, not actual merchant addresses. Re-running refreshes sample quantities and pickup cutoffs.

The client is an installable PWA. It caches the app shell, public food photos, and visited OpenStreetMap tiles. A current QR pass is stored on-device until its 45-minute pickup deadline so it can reopen offline; API responses and buyer personal details are not service-worker cached. Marketplace discovery uses the visitor’s geolocation when allowed and lists recent batches across areas otherwise. `/how-it-works` and `/about` are public pages. Flash Drop pricing is recalculated by the API at claim time; Magic Bayong safety tags are shown before the mandatory buyer acknowledgment. Merchant, NGO, and buyer rescue badges are available from My Impact; eligible merchants can download a PDF certificate.

The seeded admin emails are `demo.admin@salbarkain.test` (provincial scope), `admin@salbarkain.ph` (provincial scope), and `pavia.lgu@salbarkain.ph` (Pavia scope); all seeded accounts use the local `SEED_PASSWORD`. Admins sign in at `/admin/login` with the admin code and land on `/admin`. The pending seed applicant has no permit attached, so it can be rejected but cannot be approved until a document is uploaded. Seeded admin passwords are not hard-coded into the app; use the private seed password you configured.

The `/admin` command center provides jurisdiction-scoped overview KPIs and heatmap, KYB review, flagged listing actions, MENRO barangay CSV export, and partner recognition. New admins are added from the Admin team tab, one account per person. Public registration allows buyer, merchant and NGO accounts only.

For Render, set `TRUST_PROXY=1` and set `CLIENT_ORIGINS` to the deployed Vercel origin. Add JWT, database, and media credentials as Render environment variables. These integrations use free tiers; provider accounts and credentials must be configured by the project owner.

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the Vercel + Render workspace settings, CSP/API origin setup, free-tier limitations, and the guarded Day 11 integration stress suite. Authentication and suspicious-input audit events are written to MongoDB's `authlogs` collection; identifiers are HMAC-pseudonymized and passwords/request payloads are not stored. React-rendered text remains escaped, Mongo operators are sanitized, and Vercel serves the frontend with a restrictive Content Security Policy.
