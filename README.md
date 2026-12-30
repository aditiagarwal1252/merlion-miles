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
