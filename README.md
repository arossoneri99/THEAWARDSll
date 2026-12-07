# The Awards II — community avatar website

Viewers sign in with Twitch, design their 3D character and publish it. On show night, typing `!join` in chat seats
that character in the hall. The show application reads published characters from this site's read-only API, or from an
export file (see [`AVATAR_CONTRACT.md`](AVATAR_CONTRACT.md)).

| Path | What |
|---|---|
| `web/` | the pages (home, studio, admin, privacy), styles, fonts, images, client scripts |
| `web/js/avatar3d.js` | the web assembler of the avatar kit (three.js): parts, hidden regions, morphs, colours, layered skin |
| `src/worker/index.js` | Cloudflare Worker: Twitch sign-in, drafts, publish (revisions), read API, admin (tokens, export) |
| `src/shared/avatarSchema.js` | the show application's own validator, copied verbatim, so the site accepts exactly what the Program accepts |
| `migrations/` | D1 database schema |
| `catalog/`, `fixtures/`, `parity/`, `AVATAR_CONTRACT.md`, `avatar.schema.json` | the handoff from the show application |
| `test/api.test.mjs` | end-to-end test of the contract against a running server |

Hosting: Cloudflare Workers + D1 (free plan).

## Run locally

```
npm install
npx wrangler d1 migrations apply theawards2 --local
echo DEV_LOGIN=1> .dev.vars & echo ADMIN_TWITCH_IDS=900000099>> .dev.vars
npx wrangler dev                      # http://localhost:8787 — /auth/dev signs in as a test viewer
BASE=http://localhost:8787 npm test   # contract tests
```

## Deploy

```
npx wrangler login
npx wrangler d1 create theawards2             # put the database_id into wrangler.jsonc
npx wrangler d1 migrations apply theawards2 --remote
npx wrangler secret put TWITCH_CLIENT_SECRET
npx wrangler deploy
```
`wrangler.jsonc` → `vars`: `TWITCH_CLIENT_ID` (from dev.twitch.tv, redirect URL `https://<site>/auth/callback`) and
`ADMIN_TWITCH_IDS` (numeric Twitch ids allowed to open `/admin`). In `/admin`, create a read token and paste the
service address and the token into the show application.
