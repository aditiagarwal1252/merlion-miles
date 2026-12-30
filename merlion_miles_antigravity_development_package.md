# Merlion Miles — Antigravity Development Package (Final)

## 0. Instructions for Antigravity AI Agent

**Read this entire file thoroughly before editing any code.**

1. **Goal:** Harden and upgrade the backend (`server.cjs`, `bank.cjs`), add an automated `node:test` suite, implement NTU-themed rarity tier names, and upgrade the Merlion fountain spray animation in `index.html`.
2. **Strict Non-Negotiable Guardrails:**
   * **Zero npm dependencies.** Use **Node.js 24+ built-ins only** (`node:http`, `node:fs`, `node:path`, `node:crypto`, `node:sqlite`, `node:test`, `node:assert`).
   * **DO NOT change the frontend visual theme, color palette, typography, layout, or pixel-art assets** in `index.html` or `admin.html`. Every UI addition (tier badges, spray effects) must use the existing `#242340` ink borders, `#fff6dc` cream cards, monospace typography, and pixel-aligned canvas rendering.
   * **Do not break existing `admin.html` contracts** (keep field names like `num` in `/desk` players).
   * **Do not break inline `<script>` / `<style>`** in `index.html` or `admin.html` when adding CSP headers.
3. **Execution Order:** Complete **Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5** strictly in order. After each phase, run `node --test` and verify the server starts cleanly in `--preview` mode (`node server.cjs --preview`) with zero errors before proceeding to the next phase.

---

## 1. Exact Bugs & Pitfalls in Current `server.cjs` (Phase 1)

Fix every item below in `server.cjs` (and `index.html` where noted):

### 1.1 `Set-Cookie` Overwrite Bug
* **Current bug:** `const cookie = (key, val, age) => res.setHeader('Set-Cookie', ...)` overwrites any previous cookie on the same response. A new visitor hitting `/login` without a `player` cookie loses `player` when `admin` is set.
* **Fix:** Create `const setCookies = []` per request. Push each cookie string into `setCookies`, and call `res.setHeader('Set-Cookie', setCookies)` inside `send()` when `setCookies.length > 0`.

### 1.2 Safe SQLite `play_id` Migration (DO NOT use `ALTER TABLE ADD PRIMARY KEY`)
* **Current bug:** `ranking()`, `/desk`, and `/hide` rely on SQLite's implicit `rowid`, which can shift after `VACUUM` or DB rebuilds.
* **Pitfall to avoid:** SQLite **forbids** `ALTER TABLE plays ADD COLUMN play_id INTEGER PRIMARY KEY AUTOINCREMENT` on a table that already has `PRIMARY KEY(day, id)`.
* **Exact migration fix:** On startup, inspect `PRAGMA table_info(plays)`. If `play_id` does not exist, run a single `BEGIN IMMEDIATE ... COMMIT` transaction:
  ```sql
  CREATE TABLE plays_new (
    play_id INTEGER PRIMARY KEY AUTOINCREMENT,
    day INTEGER NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    answers TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(day, id)
  );
  INSERT INTO plays_new(day, id, name, answers, hidden)
    SELECT day, id, name, answers, hidden FROM plays;
  DROP TABLE plays;
  ALTER TABLE plays_new RENAME TO plays;
  ```
* Update `/desk` to select `play_id AS num, day, name, hidden` (keeps `admin.html` 100% compatible).
* Update `/hide` to run `UPDATE plays SET hidden = ? WHERE play_id = ?`.

### 1.3 SQLite Durability & Indexes
Run immediately after opening `DatabaseSync`:
```sql
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
```
Create indexes:
```sql
CREATE INDEX IF NOT EXISTS idx_ideas_done_id ON ideas(done, id DESC);
CREATE INDEX IF NOT EXISTS idx_plays_day_hidden ON plays(day, hidden);
CREATE INDEX IF NOT EXISTS idx_starts_day ON starts(day);
```

### 1.4 `Content-Type` Media Type Parsing
* **Current bug:** `req.headers['content-type'] !== 'application/json'` rejects `application/json; charset=utf-8`.
* **Fix:**
  ```js
  const ct = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') return send({ error: 'Invalid request' }, 403);
  ```

### 1.5 Strict Input Validation & Sanitization
Add a helper `cleanName(raw)` that converts to string, strips ASCII control chars (`[\u0000-\u001f\u007f]`), trims whitespace, slices to 18 chars, and falls back to `'Anonymous Lion'` if empty.
* `/submit`: Verify `Array.isArray(b.values) && b.values.length === 5 && b.values.every(v => typeof v === 'string')`.
* `/rename`: Use `cleanName(b.name)`.
* `/idea`: Verify `typeof b.text === 'string'`, strip control chars, trim, reject if empty or `> 240` chars.
* `/review` & `/hide`: Verify `Number.isInteger(b.id) && b.id > 0`. Check `result.changes === 0` and return `404 { error: 'Not found' }`.
* `/save`: Verify `Number.isInteger(b.rev) && b.rev >= 0`. Return `{ ok: true, rev: b.rev + 1, author: user, status: ready ? 'Scheduled' : 'Draft' }`.

### 1.6 Structured Error Handling, `/health`, Map Pruning & Graceful Shutdown
* Create `class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }`.
* In `catch (e)`: if `e instanceof HttpError`, return `send({ error: e.message }, e.status)`. If `e instanceof SyntaxError` (bad JSON), return `400`. Otherwise log the error server-side (`console.error(new Date().toISOString(), e)`) and return `500 { error: 'Internal server error' }` (never leak raw SQLite errors).
* Add `GET /health` returning `200 { ok: true, now: today() }`.
* Add a periodic cleanup timer (`setInterval(..., 60_000).unref()`) that deletes expired `sessions` (`until <= Date.now()`) and stale `attempts` entries (`t < Date.now() - 60_000`).
* Handle `SIGINT` and `SIGTERM`: stop accepting connections (`server.close()`), close SQLite (`db.close()`), and exit cleanly.

### 1.7 `package.json` & Leftover Dev Redirect
* Create `package.json`:
  ```json
  {
    "name": "merlion-miles",
    "version": "1.0.0",
    "private": true,
    "engines": { "node": ">=24.0.0" },
    "scripts": {
      "start": "node server.cjs",
      "preview": "node server.cjs --preview",
      "test": "node --test tests/*.test.cjs"
    }
  }
  ```
* Remove the leftover `127.0.0.1:8143` → `8155` redirect from the top of `index.html`.

---

## 2. NTU-Themed Rarity Tier Names (Replacing Krillion Labels)

Export a single source of truth `scoreTier(count, total, matched)` from `bank.cjs` (and return it from server endpoints so `index.html` never drifts). Keep the **exact existing numeric thresholds and distances**:

| Condition | Distance (`m`) | Krillion Equivalent | **Merlion Miles Tier Name** | Tier Key | Badge Accent | Short Flavor Line |
| --- | --- | --- | --- | --- | --- | --- |
| `!matched` (`j < 0`) | `0` | Miss | **Dry Spout** | `dry` | `#833c3b` | `Not a drop!` |
| `count / total > 0.30` | `10` | Common | **Campus Classic** | `classic` | `#7b8fa6` | `Every freshman knows this.` |
| `count / total <= 0.30` | `30` | Familiar | **Spine Regular** | `regular` | `#4a9d8f` | `Solid campus pick.` |
| `count / total <= 0.15` | `60` | Unusual | **Hall Insider** | `insider` | `#f67348` | `Nice! Deep campus cut.` |
| `count / total <= 0.05` | `85` | Rare / Deep Cut | **Hive Hidden Gem** | `gem` | `#b85cd9` | `Rare NTU knowledge!` |
| `count === 1` | `100` | One in a Krillion | **One in a Merlion** | `merlion` | `#ffbe2e` | `ONE IN A MERLION!` |

**Edge-case check:** When `total === 0` or `count === 1` (e.g., first player of the day), `count === 1` triggers first and returns `100 m` / `One in a Merlion` (matching existing `server.cjs` behavior).

---

## 3. Automated Test Suite (Phase 2)

Create `tests/server.test.cjs` using `node:test` and `node:assert/strict`.
* Spawn or import the server on an ephemeral port (`PORT=0`) with a temporary SQLite file in `os.tmpdir()`, and clean up the temp DB in `after()`.
* **Required test cases:**
  1. `norm()` edge cases (case, punctuation, `Hall 5` vs `5`, `Lee Wee Nam Library` vs `Lee Wee Nam`, `Jurong East MRT` vs `Jurong East`).
  2. `scoreTier()` exact boundaries: unmatched (`0`), `c=1` (`100`), `5/100` (`85`), `6/100` (`60`), `15/100` (`60`), `16/100` (`30`), `30/100` (`30`), `31/100` (`10`).
  3. `Set-Cookie` on `POST /login` returns **both** `player` and `admin` cookies in the `set-cookie` header array when no `player` cookie was sent.
  4. `Content-Type: application/json; charset=utf-8` is accepted.
  5. `GET /health` returns `200` and `{ ok: true }`.
  6. `/save` rejects stale `rev` (optimistic lock conflict) and rejects `day <= now`.
  7. `/hide` uses `play_id` and returns `404` for non-existent IDs.
  8. SGT day rollover math (`UTC+8`).

---

## 4. Anti-Cheat Core: Server-Side Rounds & Timer (Phase 3)

### 4.1 Database Table for Active Rounds
Add to SQLite schema:
```sql
CREATE TABLE IF NOT EXISTS rounds (
  day INTEGER NOT NULL,
  id TEXT NOT NULL,
  round_idx INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  answered_at INTEGER,
  answer_idx INTEGER,
  raw_guess TEXT,
  PRIMARY KEY (day, id, round_idx)
);
```

### 4.2 Exact API Contracts (No Answer Leakage)
1. **`POST /game`**:
   * **NEVER** send raw comma/pipe answer lists (`a`) for playable days.
   * For each `k` in `now - 6 .. now`, return:
     * `prompts`: array of 5 prompt strings `[q0, q1, q2, q3, q4]`
     * `scores`: leaderboard array from `ranking(k, id)`
     * `counts`: answer index frequency maps
     * `labels`: **only** include canonical display labels (first alias before `|`) for `k === now - 1` (needed by *"What everyone said yesterday"*) and for any day `k` where this player already has a row in `plays` (needed for *"Results"* view). Omit `labels` for unplayed days.
2. **`POST /round/start`**:
   * Body: `{ day, roundIdx, practice?: boolean }`
   * Validates `day` in `[now - 6, now]` and `roundIdx` integer `0..4`.
   * If `!practice`: rejects if player already completed `day` in `plays`. Inserts `INSERT OR IGNORE INTO rounds(day, id, round_idx, started_at) VALUES(?, ?, ?, ?)` with `Date.now()`. Also ensures `starts` has `(day, id)`.
   * Returns `{ ok: true, startedAt, durationMs: 25000 }`.
3. **`POST /round/answer`**:
   * Body: `{ day, roundIdx, value, practice?: boolean }`
   * Validates `typeof value === 'string'`, trims and slices to 80 chars.
   * If `!practice`:
     * Fetches row from `rounds` for `(day, id, roundIdx)`. Rejects with `400` if round was never started or already answered (`answered_at IS NOT NULL`).
     * Checks server elapsed time: `const elapsed = Date.now() - row.started_at`. If `elapsed > 28000` (25s + 3s network grace), treat as timeout (`answerIdx = -1`, `timedOut = true`).
     * Otherwise normalizes `value` via `norm()` and matches against `pick(day)[roundIdx][1]`.
     * Updates `rounds` with `answered_at = Date.now()`, `answer_idx`, `raw_guess`.
   * If `practice`: matches without writing to `rounds` or `plays`.
   * Computes provisional rarity using existing `plays` counts for `(day, roundIdx)` + 1 for the current answer.
   * Returns:
     ```json
     {
       "matched": true,
       "answerIdx": 2,
       "canonical": "The Hive",
       "hint": "The Hive",
       "distance": 85,
       "tier": { "key": "gem", "name": "Hive Hidden Gem", "color": "#b85cd9", "flavor": "Rare NTU knowledge!" },
       "timedOut": false
     }
     ```
     *(Include `hint` = first canonical answer of that prompt only when `!matched` so the UI can still show the hint after a miss/timeout.)*
4. **`POST /submit`**:
   * Body: `{ day, name }` (server reads the 5 `answer_idx` values from `rounds` for `(day, id)`—ignoring any client-supplied `values` array so answers cannot be forged!).
   * Verifies all 5 rounds (`0..4`) have `answered_at IS NOT NULL`.
   * Commits to `plays` (`INSERT OR IGNORE`) with `cleanName(b.name)`, and returns `{ ...ranking(day, id), labels }` so the client can immediately render the full results breakdown.
5. **Update `tests/server.test.cjs`** to verify:
   * `/game` never leaks answer strings for unplayed days.
   * `/round/answer` enforces the 25s + 3s server timer.
   * `/submit` commits only server-recorded round answers.

---

## 5. Merlion Fountain Spray Boost Animation & Tier UI (`index.html`, Phase 4)

### 5.1 Smooth 60 FPS Canvas Loop Without Speeding Up Existing Art
* **Pitfall to avoid:** `index.html` currently ticks at `setInterval(frame, 50)` (20 fps). Simply switching to `requestAnimationFrame` without delta-time scaling will make clouds, birds, rain, and water shimmer run **3x too fast**.
* **Fix:** Switch to `requestAnimationFrame(loop)` with clamped `dt = Math.min((ts - lastTs) / 1000, 0.05)`. Accumulate `dt` for existing 20 fps background step counters (or scale their velocities by `dt * 20`), while running the **Merlion spray jet, recoil, and splash particles** smoothly every frame using `dt`.
* Align particle/ribbon draw coordinates with `Math.round()` on the low-res pixel buffer so the animation stays 100% faithful to the pixel-art aesthetic.
* Respect `window.matchMedia('(prefers-reduced-motion: reduce)').matches` by disabling screen shake and halving particle counts.

### 5.2 "Jetpack Joyride Green Boost"-Inspired Spray Physics
When `POST /round/answer` resolves, fire a **3-layer pressurized arcade jet** from the Merlion's mouth across the pond:
1. **Outer aerated mist / glow ribbon:** Wide, semi-transparent trail with trailing mist droplets.
2. **Mid-core pressurized stream:** Tier-colored gradient with **animated chevron/ring pulses** racing from mouth → splash point (Jetpack Joyride boost band feel).
3. **Inner white-hot foam core:** High-contrast `#fff8db` pixel-stepped core line with subtle sine turbulence.
4. **Merlion recoil & lake impact:**
   * Ease launch with `easeOutBack`; kick Merlion head backward `2–3 px` on launch and spring back smoothly.
   * Spawn a **splash crown** at landing point: parabolic droplets, expanding elliptical lake ripples, and white foam rings.

### 5.3 Tier-by-Tier Spray Table
| Tier (`m`) | Lake Reach | Stream Palette & VFX | Impact |
| --- | --- | --- | --- |
| **Dry Spout (`0 m`)** | `0%` | Pale grey-blue sputter + 2–3 drips + tiny steam puff | Single tiny ripple |
| **Campus Classic (`10 m`)** | `18%` | Sky-blue `#7ad9f5` + white core | Small splash |
| **Spine Regular (`30 m`)** | `34%` | Crisp aqua `#43e0c8` + scrolling wave pulses | Medium splash + 4 droplets |
| **Hall Insider (`60 m`)** | `56%` | **Jetpack Joyride neon mint-emerald `#3dff9e` → `#ffe66d` tip**, pulsing chevron rings, muzzle flash | Big splash crown + 10 droplets + double ripple |
| **Hive Hidden Gem (`85 m`)** | `78%` | **Overdrive cyan-lime-violet `#3dffb8` → `#b85cd9`**, heavy recoil, turbo rings, spark streaks, `2px` 2-frame micro-shake | Massive plume + 16 droplets |
| **One in a Merlion (`100 m`)** | `100%` (reaches The Hive!) | `0.12s` charge-up anticipation, **golden-emerald rainbow hyper-boost (`#fff8db` core + `#3dff9e`/`#ffbe2e`/`#ff6ea8` bands)**, speed lines, gold/pink/white sparkles, `3px` micro-shake | Giant splash explosion + floating pixel stamp `100 m! ONE IN A MERLION` |

### 5.4 Tier Badge in Round Reveal UI
* Inside the existing round-reveal card in `index.html`, render a crisp pill badge with `border: 2px solid #242340`, tier accent background, and bold monospace text showing the **Merlion Miles Tier Name** and short flavor line.

---

## 6. Abuse Protection & Ops Polish (Phase 5)

1. **Per-route rate limiting:**
   * Add a lightweight sliding-window limiter (with automatic cleanup) on:
     * `/idea`: 5 req / 10 min per IP
     * `/rename`: 10 req / min per IP
     * `/start`, `/round/start`, `/round/answer`, `/submit`: 60 req / min per IP
     * `/game`: 60 req / min per IP
   * Add `TRUST_PROXY=1` env support: only read the leftmost IP from `X-Forwarded-For` when `process.env.TRUST_PROXY === '1'`; otherwise always use `req.socket.remoteAddress`.
2. **HTTP Security Headers (Safe for Single-File Inline HTML):**
   * On all responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy: geolocation=(), camera=(), microphone=()`.
   * On HTML responses (`index.html`, `admin.html`):
     `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://api-open.data.gov.sg; frame-ancestors 'none';`
   * In production (`!preview`): add `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
3. **Admin Audit Log & Unmatched-Guess Analytics:**
   * Add `audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, target TEXT, created_at INTEGER DEFAULT (unixepoch()))` and log every `/save`, `/review`, and `/hide`.
   * In `/desk`, include `unmatched`: top 20 most frequent `raw_guess` strings from `rounds` where `answer_idx = -1` over the last 7 days so editors can spot missing NTU aliases.
4. **Admin Copy Polish:**
   * In `admin.html`, update `"Local preview · this Mac only"` to `"Local preview · localhost only"`.

---

## 7. Final Verification Checklist (Run Before Finishing)

* [ ] `node --test` passes 100% of unit and integration tests.
* [ ] `node server.cjs --preview` starts cleanly, `GET /health` returns `{ ok: true }`.
* [ ] Existing `miles.sqlite` migrates cleanly to `play_id` without data loss.
* [ ] Opening DevTools Network tab on `POST /game` shows **no** answer alias lists for unplayed days.
* [ ] Playing a full 5-round game in the browser displays the new **Merlion Miles Tier Names** and smooth **Jetpack Joyride-style Merlion fountain spray animations** with zero console/CSP errors.
* [ ] Existing frontend theme, colors, pixel art, and `admin.html` Field Desk all work identically.