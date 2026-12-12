# Wreddi v1.4 — Exam Prep Platform

> Note: the changelog sections below are historical (last fully updated at v1.1.5) and don't yet cover v1.2–v1.4 (credit-tier economy, contests, study rooms, chat, GPA/grading tools, transfers, admin analytics). File structure and API route tables below are also out of date relative to `src/routes/`.

## What's new in v1.21.0 - PDF sources: upload, read, check, save

**Admin sidebar -> PDF sources** (uses the Courses permission). Pick a course, give the source a name, choose a PDF and press **Read PDF**.

- **Free, no AI, nothing stored.** The text is read inside your browser with pdf.js (served from your own server, `public/vendor/pdfjs/`). The PDF is never uploaded and never saved; only text you approve is.
- **Page-by-page preview.** Every page shows its text in a box you can edit. Pages with real text are marked *Text found*; pages with almost none are marked *No text found* / *Very little text* (scans). Approve pages one by one, or use *Approve all pages with text*, then *Save N approved pages*.
- **Saved as `SourcePage`** (course, source name, page number, text, how it was read, who approved). Saving the same source again updates pages that changed and leaves unchanged pages alone, so you can fix a PDF and re-upload it. Long PDFs are sent in batches of 25 pages.
- **Saved sources** list under the uploader: pages, characters, how each page was read, last saved; open a source to fix or delete single pages, or delete the whole source.
- Scanned pages are not sent to any AI yet. Until the next step (scanned-page OCR) you can type their text in by hand, or leave them out.
- Two-column pages are read straight across both columns; fix those in the preview.
- New: `src/models/SourcePage.js`, `src/services/sourcePages.logic.js` (rules, tested), `src/routes/admin/admin.sources.routes.js` (`/api/admin/source-pages`), `public/js/pdf-extract.js`, `public/js/admin-sources.js`, `tests/sourcepages.test.js`.

**Admin loading screen.** The full-screen "Loading admin panel" cover no longer reappears on every click. It shows once at first sign-in (dots only, no text); after that a thin bar at the top appears only if a request takes longer than 0.4 s.

---

## What's new in v1.20.0 — Choose which AI does which job

**Admin → Credit Settings → AI providers → "Which AI for which job".** For each job (Chat and explanations, Questions, Notes and outlines, and Reading PDFs which the next step will use) pick a provider (Automatic, Groq, Gemini or OpenRouter) and, if you like, an exact model id. Changes apply to the very next request, no redeploy.

- **Automatic** keeps the old behaviour (students: Groq first with Gemini as backup; bulk jobs: Gemini first).
- **Use the others as backup** (on by default): if the chosen provider is rate-limited or failing, the next one answers instead of the student seeing an error. The model you picked applies only to the provider you picked.
- **OpenRouter is new** (one key, many models, some free). Set `OPENROUTER_API_KEY` and type the model id you want for each job; there is deliberately no built-in default because free model lists change often. *Test all* checks every provider.
- If you choose a provider whose key isn't on the server, the job quietly behaves as Automatic.
- New: `src/services/aiRouting.logic.js` (rules, tested), `aiRouting.service.js`, `openrouter.service.js`, model `AiRouting`; endpoints `GET/PUT /api/admin/ai/routing`. Tests: `airouting.test.js`, `airouting-dispatch.test.js`.

## What's new in v1.19.0 — Web pages, and the Command centre repair

**Web pages** (admin sidebar → *Web pages*, permission area `sites`). Give it any website address and it makes a page on your own domain, `yoursite.com/w/<name>`, that shows that website inside a frame under a slim bar naming the real site (with an *Open original* link). Pick the name yourself or let it generate one; the title is read from the site if you leave it empty.

- **Not every site can be framed.** Many sites (Google, WhatsApp links, banks, big brands) send `X-Frame-Options` / `frame-ancestors` and browsers then refuse to show them inside other pages. On create (and with *Check site* / *Re-check*) the server reads those headers and reports *Can be shown*, *Blocks framing* or *Not sure*. For a site that blocks framing the page defaults to **Send them to the site** (a redirect); if you force *embed* anyway, visitors see a friendly "open it directly" card instead of a blank frame.
- This is a frame, not a copy or a proxy: the content, cookies and logins stay on the original site, and a site that logs people in may not work inside a frame. Plain `http://` sites cannot be framed inside an `https://` page.
- Safety: only public `http(s)` addresses on normal web ports are accepted; the check runs server-side with SSRF protection (private, loopback, link-local and cloud-metadata addresses are refused, re-checked on every redirect, at connection time). The framed site is sandboxed, pages are `noindex`, and the bar always shows the real host so nobody can mistake it for your own content.
- Public route `GET /w/<name>`; admin API `/api/admin/sites` (list, check, create, edit, re-check, delete); all changes appear in the audit trail as `sites.*`.
- New files: `src/models/EmbedSite.js`, `src/services/embed.service.js`, `src/routes/admin/admin.sites.routes.js`, `src/routes/embed.public.js`, `public/js/admin-sites.js`, `tests/embed.test.js`.

**Command centre repair.** The v1.15–v1.17 Command centre (Insights, student groups, bulk actions, notes & tags, data export, blocked IPs) was not working because `server.js` never mounted its routes and several files it needs were missing from the project. Fixed: `admin.command.routes` is now mounted, and these were (re)created to match the existing routes and UI: `src/middleware/blockGate.js` (blocked IPs; admin pages are never blocked), `src/services/segment.service.js`, `src/utils/dataExport.js`, and the models `AdminNote`, `Block`, `SavedSegment`, `BulkRun`. Test: `tests/command-support.test.js`.

**Short links** moved to `/l/<code>` because `/s/` is the sponsor page, and are now mounted directly in `server.js`.

---

## What's new in v1.18.0 — Short links

Admin sidebar → **Short links** (own permission area, `links`). Paste a long web address, get `yoursite.com/l/abc123`. Optional custom code (e.g. `/l/chm101`), title and expiry date. Each link shows how many times it was opened, when it was last opened, and a 30-day chart; edit the destination later without changing the short address, switch a link off, or delete it. Expired or switched-off links show a friendly page (HTTP 410). Only `http(s)` addresses are accepted, and a short link cannot point at another short link.

- Public redirect: `GET /l/:code` (302). (`/s/` is already the sponsor page, so short links use `/l/`.) Mounted in `server.js` together with the admin routes (`/api/admin/links`).
- Optional env var `SHORT_BASE_URL` (no trailing slash) if short links should display under a different domain than the admin panel.
- New files: `src/models/ShortLink.js`, `src/models/ShortClick.js`, `src/services/shortlink.service.js`, `src/routes/admin/admin.links.routes.js`, `src/routes/shortlink.public.js`, `public/js/admin-links.js`, `tests/shortlink.test.js`. Existing admins keep exactly the access they had; full-access admins get Short links automatically.

---

## What's new in v1.17.0 — Insights

Command centre → **Insights** (first tab, needs Analytics access): four big numbers, a "What this means" list of plain sentences with green / orange / red dots, and simple bar charts: signups (30 days), quizzes (14 days), study hours, weekly money, a drop-off funnel (signed up → picked courses → 1 quiz → 5+ quizzes → Premium), hardest / easiest / most-practised courses, and credits held / given / spent. Nigerian time throughout.

---

## What's new in v1.16.0 — Command centre, part 2

- **Student profile** (Student notes → Full profile): account, plan, credits, recent quizzes, credit history, payments, sign-ins and open support requests on one screen (needs Students access).
- **Saved groups**: name a segment and reload it with one tap.
- **Win-back group**: "Premium ended in the last N days" filter and preset.
- **Bulk history with undo**: every applied bulk action is logged for 180 days; suspend and reactivate can be undone (each student returns to their previous state).

---

## What's new in v1.15.0 — Command centre

A new **Command centre** page in the admin panel (sidebar → Insights), with four tools. Each has its own permission area, so you can give a helper only the part they need (Admins → permissions).

- **Segments & bulk actions** (`bulk`) — find a group (app, plan, active/suspended, course, inactive N days, joined in last N days, Premium ending soon, credits range, tag, name search; one-tap presets) and act on all of them: in-app message, suspend / reactivate, sign out everywhere, grant or remove Premium, add or deduct credits. Always a dry run first, then type APPLY. Max 2,000 students per action (500 for credits). Suspend/Premium/credits also need change access to Students / Payments / Credits, so Bulk alone cannot move money. A contact-list CSV (phone, WhatsApp) needs Students access.
- **Student notes & tags** (`crm`) — private notes, pins and tags on a student. Tags feed the segment builder. Students never see them.
- **Data & privacy** (`data`) — stream any of 8 collections as CSV or JSON (passwords, hashes, device fingerprints and tokens are never included); download everything held about one student; **erase a student's personal data** (full-access admins only, typed confirmation; keeps scores, credit and payment records without the name).
- **Access control** (`access`) — block a network address (optional expiry; admin pages are never blocked and you cannot block your own address); see a student's sessions and end one; owner only: see who is signed in to the admin panel and end their session.

Every change is written to the audit trail (System & controls → Audit trail) as `command.*`. New files: `src/routes/admin/admin.command.routes.js`, `src/services/segment.service.js`, `src/middleware/blockGate.js`, `src/utils/dataExport.js`, `src/models/AdminNote.js`, `src/models/Block.js`, `public/js/admin-command.js`, `tests/command.test.js`. Existing admins keep exactly the access they had; the four new areas are off until granted (full-access admins get them automatically).

---

## What's new in v1.1.5

- **Dynamic courses** — courses now live in a `Courses` MongoDB collection instead of being hardcoded in the frontend. Full admin CRUD (`Course Management` panel in `admin.html`); `GET /api/courses` is public and used by the dashboard's course grid, search bar, and AI quiz picker. Existing course keys/codes were preserved on first boot so nothing breaks.
- **Course search bar** — real-time client-side filter above the course grid on the dashboard.
- **Study material input for AI quizzes** — optional textarea + PDF/txt upload (parsed client-side with pdf.js) that gets folded into the Groq prompt for a hyper-personalized quiz. Never stored server-side.
- **AI Quiz History with real scores** — `GeneratedQuestion` records now capture `userAnswers`, `score`, and `totalQuestions` once a student finishes an AI-generated quiz (`PATCH /api/quiz/history/:id/submit`). The Performance screen shows a summary (total quizzes, average score, per-course bars) plus a scrollable history list, with loading and empty states.
- **Admin Course Management** — add/edit/delete courses from the admin panel; the Questions panel's course selects are now populated live from the same list instead of a hardcoded `<select>`.

---

## What's new in v1.1.0

- **Real JWT authentication** — separate login page (`login.html`) from the app itself (`dashboard.html`/`admin.html`); access tokens expire in 15 min but silently refresh in the background while you're active, and the whole session dies after 3 hours of inactivity
- **Password hashing (bcrypt)** — new accounts and password changes are hashed; old plaintext accounts still log in and get quietly upgraded to a hash on their next login
- **IP + device-fingerprint logging** on every login, stored in a `Session` collection for security auditing, with new-device flagging
- **Credit system** — every student has a `credits` balance (starts at 0); admin can credit/debit any student by matric from the dashboard; every change is logged in a `CreditTransaction` ledger
- **AI quiz generation (Groq)** — students can generate a fresh 10-question quiz for any course/difficulty, gated by credits
- **Admin JWT login** — no more pasting a raw key into a box; the first admin account is auto-created from your `ADMIN_KEY` on first boot
- **Glassmorphism UI** — new pill-shaped bottom nav, glass cards, Font Awesome icons, same color palette as before

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Set up your .env file
```bash
cp .env.example .env
```

Then edit `.env` — generate secrets with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
You need **three separate** random values: `ADMIN_KEY`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`. Never reuse one value for more than one of these.

**MongoDB Atlas** (free): cloud.mongodb.com → create a free cluster → Connect → Drivers → copy the URI → paste as `MONGODB_URI`.

**Groq (AI quiz generation)**: console.groq.com → create an API key → paste as `GROQ_API_KEY`. The app still runs fine without this — quiz generation will just return a clear error until it's set.

### 3. Run locally
```bash
npm start
# or for auto-reload:
npm run dev
```

On first boot, watch the console — it prints your auto-created admin login:
```
username: admin
password: your ADMIN_KEY value from .env
```

Open:
- Student/Admin login: http://localhost:3000/login.html
- Register:            http://localhost:3000/register.html

Log in as admin, then **change your admin password** from the panel (Settings → account) rather than leaving it as your raw `ADMIN_KEY` long-term.

---

## Deploying to Render (Free)

1. Push this folder to a GitHub repo
2. Go to https://render.com → New → Web Service → connect the repo
3. Build command: `npm install` · Start command: `node server.js`
4. Add environment variables: `MONGODB_URI`, `ADMIN_KEY`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GROQ_API_KEY`
5. Deploy

### Optional Telegram bot

The Telegram bot runs inside the same Node process and uses the existing MongoDB database; it does not require another server or port. Create a bot with Telegram's `@BotFather`, copy its token into `TELEGRAM_BOT_TOKEN`, set `TELEGRAM_WEB_URL` to the public Wreddi URL, and redeploy. The bot uses long polling, so no public webhook URL is needed.

The bot now provides a persistent menu for account creation, existing-account linking, profile editing, course browsing, interactive multiple-choice practice quizzes with saved scores, AI quiz generation using the website's credit and daily-limit rules, AI tutoring (`/ask`), spaced-repetition flashcards (`/flashcards COURSE`), a daily study plan (`/plan`), 14-day progress tracking (`/progress`), focus/Pomodoro-style timers (`/focus MINUTES`), study reminders (`/remind MINUTES MESSAGE`), notifications, and an `Open website` button for the full dashboard features. Commands include `/create`, `/link MATRIC PASSWORD`, `/quiz COURSE`, `/aiquiz COURSE`, `/edit FIELD VALUE`, `/me`, `/courses`, `/unlink`, and `/help`.

The Telegram-native features are designed around the learner feedback: simple explanations, past-question practice and search, flashcards, consistency tracking, daily planning, persistent reminders, focus sessions, voice-question transcription, PDF text extraction and summarization, weak-topic coaching, achievements, and study-room listing/joining. Live peer matching is intentionally not included. Real-time room gameplay, chat, audio/video lessons, written-exam screens, contests, and other dashboard views remain one tap away through `TELEGRAM_WEB_URL` because they require the website's richer interface or live socket connection.

For existing accounts, `/link` checks the password once and never stores it; delete the link message afterward. New-account creation hashes the password immediately and stores only the hash.

If `TELEGRAM_BOT_TOKEN` is empty, the integration is disabled and the web application behaves as before.

---

## How auth actually works now

- **Students**: `/login.html` → `POST /api/auth/login` → server returns a short-lived access token + a refresh token. The client (`auth-guard.js`) stores both, attaches the access token as `Authorization: Bearer …` on every API call, and silently calls `POST /api/auth/refresh` before it expires — as long as there's been mouse/keyboard/scroll activity in the last few minutes. If nobody touches the app for 3 hours straight, the session on the server expires and the next refresh attempt fails, bouncing the user back to `/login.html`.
- **Admins**: same mechanism, separate endpoints (`/api/auth/admin/login`, `/api/auth/admin/refresh`). The legacy `x-admin-key` header still works too, for any external scripts. (Bulk question upload now lives in the admin panel under Content → Bulk Upload and uses your admin session.)
- **Dashboard gating**: `dashboard.html` checks for a valid session *before* anything renders (script runs synchronously at the top of `<head>`), and every piece of real data (`/api/me`, `/api/scores/...`, `/api/quiz/...`) is behind `requireStudent` middleware regardless of what the page itself shows — so there's no path to student data without a valid token, even if someone tampers with the client-side check.

---

## Credits & AI quiz generation

- New students start with **0 credits**.
- Admin → Students table → **Credit** button → enter a signed amount (negative to debit) and an optional note. Fully logged.
- Each AI quiz generation costs `CREDIT_COST_QUIZ_GEN` credits (default 5, configurable in `.env`). Credits are only charged if Groq successfully returns usable questions — a failed API call costs nothing.

---

## File Structure

```
wreddi/
├── server.js                    ← slim entrypoint: middleware, admin bootstrap, route mounting
├── package.json
├── .env.example
├── src/
│   ├── config/db.js
│   ├── models/                  ← Student, Admin, Code, Score, Payment, Question,
│   │                                Session, CreditTransaction, GeneratedQuestion
│   ├── middleware/auth.js       ← requireStudent / requireAdmin (JWT + legacy key fallback)
│   ├── utils/                   ← jwt.js, fingerprint.js, credits.js
│   ├── services/groq.service.js ← AI quiz generation
│   └── routes/                  ← auth, admin, quiz, scores, student(misc)
└── public/
    ├── login.html                ← student + admin sign-in (new, separate from the app)
    ├── dashboard.html             ← the student app and the single-page SHELL: its screens are hidden <div class="scr"> blocks
    ├── admin.html                 ← admin dashboard (now JWT-based)
    ├── landing.html               ← public landing page, served at `/`
    ├── register.html
    ├── questions.js
    ├── manifest.json
    ├── css/tokens.css             ← design tokens (colours, shadows, radii, fonts) shared by the student pages
    ├── css/glass.css              ← glassmorphism layer
    ├── views/*.html               ← the tab screens (contests, study-rooms, chat, profile, leaderboard): scoped CSS + markup + script, loaded once by the shell
    ├── js/shell.js                ← router: shows/hides views, history API, lazy-loads a view the first time it's opened
    └── js/auth-guard.js           ← shared token storage / silent refresh / fingerprinting
```

---

## API Routes

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| POST | /api/auth/register | — | Student registration with activation code |
| POST | /api/auth/login | — | Student login (issues JWT pair) |
| POST | /api/auth/refresh | refresh token | Rotate a student's access token |
| POST | /api/auth/logout | refresh token | Revoke a student session |
| POST | /api/auth/admin/login | — | Admin login |
| POST | /api/auth/admin/refresh | refresh token | Rotate an admin's access token |
| POST | /api/auth/admin/logout | refresh token | Revoke an admin session |
| GET | /api/me | student JWT | Current student profile + live credit balance |
| GET | /api/questions/:course | — | Public admin-authored question bank |
| GET/POST | /api/scores/:matric | student JWT (own matric only) | Get / save quiz scores |
| POST | /api/quiz/generate | student JWT | AI-generate a quiz (credit-gated, accepts optional `studyMaterial`) |
| GET | /api/quiz/history | student JWT | Student's past AI quizzes |
| PATCH | /api/quiz/history/:id/submit | student JWT | Record answers/score for a finished AI quiz |
| GET | /api/courses | — | Public list of all courses |
| GET | /api/admin/stats | admin | Dashboard stats |
| GET/POST | /api/admin/students | admin | List / add students |
| PUT/DELETE | /api/admin/students/:matric | admin | Edit / delete student |
| POST | /api/admin/students/:matric/credits | admin | Credit/debit a student's balance |
| GET | /api/admin/students/:matric/credits/history | admin | That student's credit ledger |
| GET | /api/admin/activity/days, /activity, /activity/download | owner | Activity log: per-day counts, browse, download a day as CSV/JSONL |
| GET/POST/PUT/DELETE | /api/admin/admins[/:username] | full access | Manage admins and their permissions |
| GET/POST | /api/admin/payments | admin | List / record payments |
| GET/POST | /api/admin/questions | admin | List / add questions |
| PUT/DELETE | /api/admin/questions/:id | admin | Edit / delete a question |
| GET/POST | /api/admin/courses | admin | List / add courses |
| PUT/DELETE | /api/admin/courses/:id | admin | Edit / delete a course |
| POST | /api/admin/admins | admin | Create another admin account |
| PUT | /api/admin/admins/me/password | admin | Change your own admin password |

All `admin` routes also accept the legacy `x-admin-key: <ADMIN_KEY>` header instead of a JWT, for scripts/tools.

---

## How the signed-in app is put together (single-page shell)

`/dashboard`, `/contests`, `/study-rooms`, `/chat`, `/profile` and `/leaderboard` all serve `dashboard.html`. The dashboard is the shell: its own screens and the tab screens are all `<div class="scr">` blocks, and `js/shell.js` shows one and hides the rest, so switching tabs never reloads the page. The URL and back button follow along (`history.pushState`), and a link such as `/contests` still works when opened directly.

A tab screen lives in `public/views/<name>.html` (CSS scoped to `#view-<name>`, markup, script). The shell downloads it the first time it's opened (it also warms them while the phone is idle, unless Data Saver is on), adds it to the page once, and from then on only shows and hides it.

Rules for editing a view (`npm test` enforces them in `tests/views.test.js`):
- every CSS selector starts with `#view-<name>`;
- do not reuse a class name that `dashboard.html` also styles (use a `v-` prefix, e.g. `v-modal`), or the dashboard's rules leak into the view;
- the view script runs with a scoped `document`, so `getElementById` / `querySelector` only see this view. Functions called from inline `onclick="…"` must be exported (`window.name = name;`);
- go to another tab with `PhqShell.go('/chat')`, never `location.href`;
- to add a tab: add the file in `public/views/`, then one line each in `js/shell.js` (`VIEWS`) and `server.js` (`SHELL_ROUTES`), and a nav item in `js/shared-nav.js`.
