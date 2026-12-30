# Merlion Miles — Complete Spec, Theme & Backend Roadmap

> Comprehensive reference generated from the current codebase (`server.cjs`, `bank.cjs`, `index.html`, `admin.html`, `README.md`, `.gitignore`).  
> **Current status:** Frontend theme and gameplay UI are locked in. Primary upcoming work is hardening and expanding the **backend**.

---

## 1. Concept & Theme

**Merlion Miles** is an unofficial, retro pixel-art daily trivia/word-association game themed around **Nanyang Technological University (NTU), Singapore**.

- **Core fantasy:** You control a marble Merlion statue standing beside a pond overlooking **The Hive** (NTU's iconic dim-sum-basket building). The rarer your valid answer, the further the Merlion sprays water across the lake — measured in **meters (`m`)**.
- **Visual personality:** Cozy, nostalgic, postcard-style pixel art combined with crisp retro-arcade UI panels (cream cards, thick dark-indigo ink borders, warm offset drop shadows, monospace typography).
- **Tone:** Friendly, campus-insider, playful, lightweight. No clutter, no accounts required to play, quick 2-minute daily ritual resetting at **midnight Singapore time (SGT, UTC+8)**.

---

## 2. How the Frontend Looks (Design System & Visuals)

All player UI lives in [`index.html`](index.html) (single file, no build step, no external CSS/font/image dependencies).

### 2.1 Color Palette & UI Chrome
| Element | Color / Style | Notes |
| --- | --- | --- |
| Default page background | `#67497c` | Covered by full-screen `<canvas>` |
| Primary ink / borders | `#242340` | `3px solid` borders and `0 4px #242340` hard drop shadows |
| Card / panel surface | `#fff6dc` (cream) | Used for `nav button`, `main`, `dialog`, `aside`, `#quick`; inner bottom bevel `inset 0 -4px #eed3a5` |
| Hover highlight | `#ffdf9a` / `#ff9965` | Warm amber/peach hover states |
| Primary CTA (`.primary`) | `#f67348` (coral-orange) | Hover `#ff9957`, bevel `inset 0 -5px #d34b3e`, text `#271e39` |
| Secondary / link text | `#833c3b` | Underlined monospace links |
| Played / "you" highlight | `#b6e7c5` / `#afe5bd` | Soft mint green for `.mine`, `.done`, played calendar cells |
| Chip / calendar tile | `#ffe5b6` | Active `[aria-pressed=true]` uses `#ff9965` |
| Today outline | `#e95c42` | `3px solid` coral outline on calendar |
| Urgent timer (≤ 5 s) | `#b1192e` / `#d8273c` | Red text and red `<progress>` accent |
| Notice footer text | `#fff6dc` | With dark text shadow over the bottom lake edge |

### 2.2 Typography & Branding
- **UI font:** `'Courier New', monospace` (bold, `15px` base; `13px` on mobile ≤ 700px).
- **Wordmark (`<h1>`):** Custom inline pixel-art SVG (`viewBox="0 0 81 10"`, `shape-rendering="crispEdges"`):
  - `MERLION` in `#fff8db` (warm ivory)
  - `MILES` in `#ff925c` (coral-peach)
  - Thick `#24213e` outline stroke and drop shadow.
- **NTU badge (in `<nav>`):** Pixel-art SVG (`27×15`) — navy `#172e59` rounded badge with white `NTU` letters and crimson `#e53350` bottom bar.

### 2.3 Full-Screen Animated Pixel-Art Scene (`<canvas>`)
Rendered at `~20 fps` (`setInterval(frame, 50)`) with `image-rendering: pixelated` and dynamic resolution scaled to viewport (`W >= 240`, proportional `H`):

- **Foreground left:** Marble-shaded **Merlion** statue on a tiered stone pedestal, drawn with layered `Path2D` scales, mane, claws, and curved tail. Spouts a continuous animated water arc when idle, and fires a dramatic distance-scaled jet across the pond when answering (with gold/pink/white sparkles on `100 m` answers).
- **Midground right:** **The Hive** — 7 stacked, tapered cylindrical towers with warm terracotta/day/night shading, recessed floor grooves, roof foliage, and tiny lit windows at night.
- **Background:** Layered distant skyline silhouette, palm trees swaying gently on left/right edges, clustered pixel trees/bushes framing the shoreline, and a shimmering lake with scanline water reflections.
- **Time-of-day lighting (`Auto` follows SGT hour):**
  - **Day** (`06:00–16:59 SGT`): Sky `#278bd0` → `#84dcfa` → `#fff6c8`, lake `#43bacc` → `#145181`, sun glow, drifting clouds, flying birds.
  - **Sunset** (`17:00–18:59 SGT`): Sky `#514c9d` → `#f68a85` → `#ffdf8b`, lake `#e7927c` → `#543a72`, low warm sun.
  - **Night** (`19:00–05:59 SGT`): Sky `#0c1544` → `#353685` → `#ac73a7`, lake `#454085` → `#0a173e`, twinkling stars, cratered moon, glowing Hive windows, drifting fireflies.
  - Users can manually override lighting (`Auto`, `Day`, `Sunset`, `Night`).
- **Live NTU Weather (`Auto` polls every 5 minutes):**
  - Fetches `https://api-open.data.gov.sg/v2/real-time/api/rainfall`.
  - Checks stations in priority order: **Nanyang Avenue**, then **Jurong West Stadium**.
  - Rejects readings older than 20 min (`1200000 ms`) or > 1 min in the future.
  - When rainfall `> 0 mm`: activates rain mode (dark blue overlay, 29 slate clouds instead of 13, diagonal falling rain streaks, pond ripple splashes, hides sun/moon/fireflies/birds).
  - Supports `#rain` URL hash shortcut to force rain preview, plus manual `Auto` / `Sunny` / `Rain` toggle.

### 2.4 Layout & Views
- **Home screen:**
  - Top `<nav>`: NTU badge, `☰ Menu`, Lighting button (`SG · Day/Sunset/Night ▾`), Weather button, `▣ Past Fields`, `ⓘ How to play`, `♜ Leaderboard`.
  - Right sidebar (`<aside>`, hidden below `1150px` width or `620px` height): `🏆 Today's top 5` + `Full board →`.
  - Center bottom card (`<main>`): `Field #<day%365+1>`, `5 prompts · 25 seconds each`, finisher count, current leader, `Begin →` (or `Results` if already played), `Full board →`, `What everyone said yesterday`, `Got a question idea? Suggest one`.
  - Bottom `#notice`: `Unofficial NTU fan game · Field desk · Contact`.
- **Active play (`body.spray`):**
  - Nav bar, header, and sidebar hide to clear the sky for the Merlion water jet.
  - Compact `<main>` card floats near the top (`top: 4vh`, `max 415px` wide) so the spray arc is clearly visible underneath.
  - Fixed `#quick` sound toggle button appears in the top-right (bottom-right on mobile).
- **Modals (`<dialog>`):** Centered cream card with dark backdrop `#10264788`, max height `85svh`:
  - **Game settings (`Menu`):** Weather toggle, Sound toggle, Contact button, Leaderboard name form (`maxlength=18`, placeholder `Anonymous Lion`).
  - **Campus lighting:** Lighting (`Auto`/`Day`/`Sunset`/`Night`) + Weather (`Auto`/`Sunny`/`Rain`).
  - **How to play:** Rules and meter tier breakdown.
  - **Past Fields:** Month calendar view; only the last 7 days (`now-6` to `now`) are enabled. Green = played (shows score), coral outline = today.
  - **Leaderboard:** Paged across the last 7 fields; shows `#rank`, name (`(you)` highlighted in green), `💧×N` count of 100 m answers, and total `m`.
  - **Yesterday:** Breakdown of each prompt from `day - 1` with percentage share per matched answer.
  - **Suggest a prompt:** Textarea (`maxlength=240`) sending to `POST /idea`.
  - **Contact:** Placeholder (`Our email address is coming soon.`).

### 2.5 Audio (Web Audio API)
Synthesized retro tones (no audio files), toggleable and persisted in `localStorage.sound`:
- Button click: `580 Hz` triangle (`0.065 s`).
- Sound toggle on: `700 Hz` triangle (`0.15 s`).
- Countdown urgent ticks (5 s → 1 s): rising square wave (`820 + (5 - seconds) * 95 Hz`).
- Valid answer arpeggio: `[392, 523, 659, 784, 1046] Hz` (5 notes for `100 m`, 4 notes for `>= 60 m`, 2 notes otherwise).
- Wrong/blank answer: `185 Hz` triangle (`0.25 s`).
- Time out: `146 Hz` then `98 Hz` square wave.

### 2.6 Admin Dashboard ("Field desk", `admin.html`)
Separate single-file dashboard at `/admin` with purple-to-peach gradient backdrop, cream bordered cards, monospace headings, and sticky footer/toast:
- **Sign-in view:** Single password input for private key (`OWNER_KEY` or `EDITOR_KEY`), bypassed in `--preview`.
- **Tabs:**
  1. **Schedule:** Date picker (`tomorrow` to `+365 days` SGT), 10-day upcoming sidebar showing `Scheduled X/5`, `Draft X/5`, or `Backup`. Editor has 5 prompt slots, one accepted answer per line, `|` for aliases, `Fill empty slots from backup bank`, `Save draft` / `Unschedule to draft`, and `Schedule for midnight`. Unsaved-changes warning on navigation/unload.
  2. **Suggestions:** Up to 100 unreviewed prompt ideas (`done = 0`) with `Use in next empty slot` and `Mark reviewed`.
  3. **Analytics:** Last 7 days (`started`, `finished`, `% complete`) plus yesterday's most popular answer per prompt.
  4. **Moderation:** Player names from the last 7 days with `Hide name` / `Restore name` toggle.

---

## 3. Game Rules & Mechanics (As Coded)

### 3.1 Schedule & Fields
- Day number is integer days since Unix epoch in **Singapore time (UTC+8)**:
  `day = Math.floor((Date.now() + 28800000) / 86400000)`
- Field display number: `Field #(day % 365 + 1)`.
- Playable window: **7 fields** (`today - 6` through `today`).
- Question source: If a field exists in `fields` with `status = 'Scheduled'`, use its 5 prompts; otherwise rotate through the 7 built-in prompts in `bank.cjs` using `Q[(day + j) % Q.length]` for `j = 0..4`.
- Dates lock once they go live (`save` rejects `day <= now`).

### 3.2 Gameplay Loop
1. Player launches today's or a past (last 7 days) field.
2. If not a replay/practice and not already submitted, frontend calls `POST /start`.
3. **5 rounds**, each with a **25-second** countdown.
4. Player submits one text answer (`maxlength=80`). Input is normalized by:
   ```js
   norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^hall|hall$|library$|engineering$|mrt$/g, '')
   ```
5. Answer is matched against the prompt's comma-separated answer groups; each group can contain `|`-separated aliases.
6. After each round, the Merlion sprays water to the **provisional distance** and reveals the canonical answer name (first alias before `|`) or `Answer not recognised` / `Time out or blank` (showing the first accepted answer as a hint).
7. On completing round 5 (ranked mode), frontend calls `POST /submit` with the 5 raw answers and `localStorage.nick`, then saves the result summary in `localStorage['field-v2-' + d]`.
8. Player can **Copy result** (`Merlion Miles · YYYY-MM-DD · X/500 m 🌊💧...`, where `🌊` = `>= 60 m` and `💧` = `< 60 m`), **Replay for fun** (practice mode, doesn't submit), view **Leaderboard**, or return **Home**.

### 3.3 Rarity Scoring Formula
Scores are **dynamic** — they are recalculated server-side on every leaderboard fetch as more players finish the field. For a prompt with `rows.length` total submissions and `c` players picking the same answer index `j`:

| Tier | Condition | Distance |
| --- | --- | --- |
| Unmatched / Blank / Timeout | `j < 0` | **0 m** |
| One of a kind | `c === 1` | **100 m** |
| Rare | `c / rows.length <= 0.05` (≤ 5%) | **85 m** |
| Unusual | `c / rows.length <= 0.15` (≤ 15%) | **60 m** |
| Familiar | `c / rows.length <= 0.30` (≤ 30%) | **30 m** |
| Common | `c / rows.length > 0.30` (> 30%) | **10 m** |

- Maximum score per field: **500 m** (`5 × 100 m`).
- One ranked submission per player cookie per field (`INSERT OR IGNORE`).
- Hidden players (`hidden = 1`) still count in answer popularity and remain on the leaderboard as `'Anonymous Lion'`.
- Client-side `rarity(j)` preview uses `c / (count + 1)` while playing, which is overridden by authoritative server calculation after `/submit`.

### 3.4 Built-in Fallback Question Bank (`bank.cjs`)
7 NTU prompts (duplicated in `index.html`):
1. Name an NTU hall
2. Name an NTU library
3. Name an NTU landmark or building
4. Name an engineering discipline at NTU
5. Name an NTU school by acronym
6. Name a station on the East West Line from Jurong East westwards, including Jurong East
7. Name a direction in a campus location name

---

## 4. Current Backend Architecture (`server.cjs`)

### 4.1 Environment & Runtime
- **Node.js 24+** (`node:http`, `node:fs`, `node:path`, `node:crypto`, `node:sqlite`). No npm packages.
- Env vars: `PORT` (default `8155`), `DB_PATH` (default `miles.sqlite`), `OWNER_KEY`, `EDITOR_KEY` (required ≥ 24 chars and distinct outside `--preview`).
- `--preview` flag: binds to `127.0.0.1` only, enforces `Host === 127.0.0.1:<PORT>`, skips admin login, disables `Secure` cookie flag.

### 4.2 Database Schema (SQLite)
```sql
CREATE TABLE IF NOT EXISTS fields(
  day INTEGER PRIMARY KEY,
  items TEXT,        -- JSON array of 5 [prompt, comma_separated_answers] pairs
  status TEXT,       -- 'Draft' | 'Scheduled'
  author TEXT,       -- 'Owner' | 'Editor' | 'Local preview'
  rev INTEGER        -- Optimistic concurrency counter
);

CREATE TABLE IF NOT EXISTS ideas(
  id INTEGER PRIMARY KEY,
  body TEXT,         -- Max 240 chars
  day INTEGER,       -- SGT day submitted
  done INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS plays(
  day INTEGER,
  id TEXT,           -- 64-char hex player cookie ID
  name TEXT,         -- Max 18 chars (default 'Anonymous Lion')
  answers TEXT,      -- JSON array of 5 integer indices (-1 if unmatched)
  hidden INTEGER DEFAULT 0,
  PRIMARY KEY(day, id)
);

CREATE TABLE IF NOT EXISTS starts(
  day INTEGER,
  id TEXT,
  PRIMARY KEY(day, id)
);
```

### 4.3 API Endpoints
All API routes require `POST` with `Content-Type: application/json`, same-origin check (when `Origin` header is present), and body `<= 60000` bytes.

| Method & Route | Auth | Request Body | Response / Behavior |
| --- | --- | --- | --- |
| `GET /`, `/index.html` | Public | — | Serves `index.html` |
| `GET /admin`, `/admin.html` | Public | — | Serves `admin.html` |
| `POST /game` | Public | `{}` | `{ now, fields: { [day]: { items, scores, counts } } }` for `now-6..now` |
| `POST /start` | Public | `{ day }` | Records start in `starts` (`INSERT OR IGNORE`) for valid 7-day window |
| `POST /submit` | Public | `{ day, values[5], name }` | Normalizes & scores answers, inserts into `plays` (`INSERT OR IGNORE`), returns `{ scores, counts }` |
| `POST /rename` | Public | `{ name }` | Updates `plays.name` across all days for this cookie where `hidden = 0` |
| `POST /idea` | Public | `{ text }` | Inserts suggestion (`<= 240` chars) into `ideas` |
| `POST /login` | Public | `{ key }` | Timing-safe SHA-256 compare vs `OWNER_KEY`/`EDITOR_KEY`; 10 attempts/min/IP; sets 8 h `admin` cookie |
| `POST /logout` | Public | `{}` | Deletes session and clears `admin` cookie |
| `POST /desk` | Admin | `{}` | `{ now, user, preview, fields, ideas, players, starts, bank, counts, previous }` |
| `POST /save` | Admin | `{ day, items[5], rev, status }` | Optimistic-locked save for `now < day <= now+365`; strict validation when `status === 'Scheduled'` |
| `POST /review` | Admin | `{ id }` | Marks `ideas.done = 1` |
| `POST /hide` | Admin | `{ id, hidden }` | Updates `plays.hidden` by SQLite `rowid` |

### 4.4 Cookies & Client Storage
- `player` cookie: 32 random bytes hex, `HttpOnly; Path=/; SameSite=Strict; Max-Age=31536000` (+ `; Secure` in prod).
- `admin` cookie: 32 random bytes hex, `HttpOnly; Path=/; SameSite=Strict; Max-Age=28800` (+ `; Secure` in prod).
- `localStorage` keys: `nick`, `sound` (`'off'` or unset), `sky` (`'Auto'`/`'Sunny'`/`'Rain'`), `field-v2-<day>`.

---

## 5. Backend Work Needed (Prioritized Roadmap)

### 5.1 Critical Bugs & Correctness Fixes
1. **`Set-Cookie` header overwrite bug (`server.cjs`):** `res.setHeader('Set-Cookie', ...)` overwrites any previous cookie set on the same response. If a new visitor hits `/login` without a `player` cookie, setting `admin` wipes out the `player` cookie. Switch to appending an array of cookies.
2. **Avoid relying on SQLite `rowid` for moderation (`plays`):** `/hide` identifies rows via `rowid`, which is implicit and can shift if the DB is ever `VACUUM`ed or rebuilt. Add an explicit stable `play_id` integer primary key or key by `(day, player_id)` (never expose raw `player_id` to untrusted clients).
3. **`Content-Type` header strictness:** `req.headers['content-type'] !== 'application/json'` rejects valid clients sending `application/json; charset=utf-8`. Parse the media type prefix properly.
4. **Input validation gaps:**
   - `/submit`: validate each element of `values` is a string (not coerced objects/arrays), trim `name`, strip control characters.
   - `/rename`: trim `name`, handle empty/whitespace cleanly, strip control characters, consider whether past locked fields should also change name or stay frozen.
   - `/review` and `/hide`: verify `id` is a positive integer and return `404` if no row was updated.
   - `/save`: validate `day` integer, ensure `items` has no sneaky whitespace/Unicode tricks, consider returning the saved field (`rev`, `author`, `status`) directly instead of forcing a full `/desk` reload.
5. **Single source of truth for `bank.cjs` and `norm()`:** Currently duplicated in `index.html`. Serve `bank.cjs` or expose `norm` / question prompts cleanly from the backend so edits never drift.
6. **Remove dev redirect in `index.html`:** Line 1 still redirects `http://127.0.0.1:8143` → `8155`.

### 5.2 Anti-Cheat & Competitive Integrity (Pilot → Public Launch)
1. **Do NOT send accepted answer lists to the client before answering:** Currently `POST /game` returns full answer strings (all aliases!) for all 7 playable days. Anyone opening DevTools can read every answer immediately.
   - **Recommended flow:**
     - `POST /game` sends only prompts (and historical breakdown for `day - 1` or already-played rounds).
     - Add a **per-round** server flow: `POST /round/start` (records server timestamp `started_at` for `(day, player_id, round_idx)`) → `POST /round/answer` (checks elapsed time `<= 25s + grace`, matches & normalizes answer server-side, stores answer index, returns matched label, provisional score, and hint if wrong).
     - Keep practice mode supported separately without polluting `plays` or `starts`.
2. **Server-side timer enforcement:** Record `round_started_at` in SQLite (or signed token) on the server so clients cannot pause or extend the 25-second clock.
3. **Require active play session before `/submit`:** Reject submissions with no matching `/start` record (or tie into per-round flow above).
4. **Harden player identity / duplicate prevention:** Cookies alone are trivially reset in incognito. For casual campus play this may be fine, but for competitive leaderboards consider optional sign-in (e.g. magic link, NTU email verification, or OAuth) alongside rate limits and anomaly detection.

### 5.3 Security, Abuse Protection & Reliability
1. **Rate limiting across public endpoints:**
   - Currently only `/login` is rate-limited.
   - Add per-IP (and per-player-cookie) rate limits on `/idea`, `/start`, `/submit`, `/rename`, `/game`.
   - Handle reverse-proxy client IPs safely via a configurable `TRUST_PROXY` flag (do not blindly trust `X-Forwarded-For` without it).
2. **Prune in-memory Maps (`sessions`, `attempts`):** Neither Map evicts expired entries, creating a slow memory leak. Periodically sweep expired entries (or persist sessions in SQLite so restarts don't log editors out and multi-process setups work).
3. **SQLite durability & concurrency:**
   - Enable `PRAGMA journal_mode = WAL;` and `PRAGMA busy_timeout = 5000;` for safer concurrent reads/writes.
   - Add explicit indexes if history grows (`ideas(done, id DESC)`, `plays(day, hidden)`, `starts(day)`).
   - Add `created_at` / `updated_at` UTC timestamps on all tables for auditing and retention.
   - Document/automate safe online backups (e.g. `VACUUM INTO` or `.backup`, not copying a live WAL file naively).
4. **HTTP security headers:** Add `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy`, a tight `Content-Security-Policy` (allowing `https://api-open.data.gov.sg` for rainfall), and `Strict-Transport-Security` in production.
5. **Graceful shutdown & error handling:**
   - Handle `SIGINT` / `SIGTERM` to close HTTP server and `db.close()` cleanly.
   - Avoid leaking raw internal SQLite/runtime error messages in `400` responses; return `500` for unexpected server errors and log server-side with structured timestamps.
6. **Moderation & data hygiene:**
   - Basic profanity/blocklist filter on `name` (`/rename`, `/submit`) and `ideas` (`/idea`).
   - Hard delete / purge endpoints in `/desk` for spam ideas, test plays, or GDPR/PDPA data removal requests.
   - Data retention policy (README notes suggestions, names, and answer indices persist indefinitely).
7. **Admin / Co-editor improvements:**
   - Separate `Owner` vs `Editor` permissions if needed (currently both roles have identical rights).
   - Audit log table (`audit_log`: who scheduled, edited, hid a player, or reviewed an idea, and when).
   - Paginate/filter `/desk` (`ideas` currently hard-capped at `LIMIT 100`; `fields` only fetches `day >= now-6` with no archive view).
   - Persist admin sessions in SQLite so deploys/restarts don't drop editors.
   - Update `"Local preview · this Mac only"` copy in `admin.html` to be OS-agnostic.
   - Add a `GET /health` endpoint for uptime monitors and hosting platforms.
8. **Deployment readiness:**
   - Add a `package.json` (with `"engines": { "node": ">=24" }`, `"start": "node server.cjs"`, `"preview": "node server.cjs --preview"`) so hosts detect Node 24 automatically.
   - Set up automated tests (using `node:test`, zero dependencies) covering:
     - `norm()` edge cases and alias matching
     - Rarity scoring boundaries (`c === 1`, `<= 5%`, `<= 15%`, `<= 30%`, `> 30%`, `0`)
     - Optimistic lock conflicts on `/save`
     - `Set-Cookie` handling (both `player` and `admin`)
     - Auth, rate limiting, and CSRF/Origin rejection
     - SGT midnight day rollover (`UTC+8`)
   - Configure a real contact email (currently unset in README & `index.html`).

### 5.4 Nice-to-Have Backend Features
- **All-time / weekly stats & streaks** per player (longest streak, average distance, total 100 m answers).
- **Rich answer analytics** in `/desk` (unmatched top guesses so editors can spot missing valid aliases and add them to future fields).
- **Server-side weather caching proxy** (`/weather`) so clients don't each hit `data.gov.sg` directly and rate limits/outages are handled gracefully.
- **CSV/JSON export** from `/desk` for backups or campus club reports.
- **Optional real-time leaderboard updates** (SSE or shorter smart polling) while a field is busy.
- **Pre-loaded seed / import script** for importing batches of curated NTU prompts.

---

## 6. Suggested Implementation Order

1. **Quick hardening & bugs:** Fix `Set-Cookie` array bug, `Content-Type` parsing, input validation, `rowid` → explicit PK, WAL mode, `/health`, error handling, graceful shutdown, `package.json`, remove `8143` redirect.
2. **Testing foundation:** Add `node:test` unit & API integration tests covering scoring, normalization, day math, cookies, and optimistic locking.
3. **Anti-cheat core:** Move answer matching and 25 s timing fully server-side (`/round/start` + `/round/answer`), stop sending answer lists in `/game`.
4. **Abuse & ops:** Per-route rate limits, session/attempt pruning (or SQLite sessions), CSP/security headers, audit log, delete/purge admin actions, backup strategy.
5. **Product polish:** Contact email, unmatched-guess analytics, streaks/stats, optional weather proxy.
