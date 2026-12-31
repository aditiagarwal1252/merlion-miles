# Merlion Miles

Run with Node.js 24 from this folder. No package install is needed.

## On your Mac

Run `node server.cjs --preview` and open http://127.0.0.1:8155/admin. Preview allows editing without a password and only binds to loopback. Never expose preview through a tunnel. The current Codex preview uses a separate database in work/data/preview.sqlite. A fresh run defaults to miles.sqlite in the working directory. Set DB_PATH to reuse an existing file.

Choose a future Singapore date, enter five prompts and use one line per accepted answer. Separate aliases with |. Commas are reserved. Saving a draft replaces any scheduled version. Schedule publishes at midnight Singapore time. Unscheduled days rotate through seven built-in questions in bank.cjs. Refresh to see edits by another person. The editor rejects conflicting saves. Dates lock when they go live.

## Sharing with a co-editor

Use a single persistent Node host behind HTTPS with the original Host header forwarded. Set DB_PATH to a private, persistent SQLite file outside the web root. Back it up regularly. Set OWNER_KEY and EDITOR_KEY to different long random secrets in the host's environment. Each editor gets one private key, shared securely outside Git. Run `node server.cjs` without --preview. Open /admin to sign in. Both roles can edit and moderate. Sessions last eight hours or until server restart. Rotate keys and restart to revoke access.

Only publish source files. Do not commit secrets or databases. Static GitHub Pages cannot run the server.

## Pilot limitations

Players are identified by a browser cookie. Each browser gets one ranked submission per field. Rankings change with answer popularity. Practice does not count. The browser receives answer lists and controls the timer, so this is for friendly play. Add abuse protection, server-side timing and private answer validation before a competitive public launch. Suggestions, names and answer indices persist until the operator removes them. Contact email is still unset.

## Daily questions

Each Singapore day uses the same five prompts for everyone on the server. The 20 sets in `data/rotation.json` use all 100 prompts once before repeating. Scheduled admin fields pause the cycle and can include repeats. Each automatic set has two campus prompts and one each for culture, food and places. Difficulty is editorial and follows easy, medium, challenge, medium, easy.

All 100 prompts use editorial estimates on the #L1 to #L5 scale. Only #L5 answers start at 100 m. Seeded answers need both a weighted share and a player share of at most 2% to reach 100 m. Player votes update the weighted shares for both sets. Scheduled fields store copies of answer lists and retain the weights saved when scheduled. Separate equivalent answers with `|` and put the display name first. Run `node scripts/validate-bank.cjs` and `npm test` before publishing.

Keep the database and `data/legacy-114.json` for historical results. The first startup records the rotation start, deferring to the next day if play has begun. Saved plays reference answer positions. Preserve published sets and answer order when making future changes.
