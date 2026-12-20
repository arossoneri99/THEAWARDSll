# The Awards II — avatar interchange contract (website ⇄ show application)

For the developer of the community avatar website. This folder is everything you need; nothing else from the show
project is required and nothing private is in it (no roster, no results, no tokens, no media, no machine paths).

| File | What it is |
|---|---|
| `AVATAR_CONTRACT.md` | this document |
| [`avatar.schema.json`](avatar.schema.json) | JSON Schema (draft 2020-12) of the record and the envelope, with the catalog ids and ranges |
| [`fixtures/`](fixtures/) · [`fixtures/index.json`](fixtures/index.json) | valid and invalid example files and what the show application does with each |
| [`catalog/`](catalog/) | the web-safe character catalog: ids, labels, ranges, colours, thumbnails (exported by the kit build) |
| [`fixtures-movement/`](fixtures-movement/) | two example files for the movement profile of section 3b (hand-maintained, proven by `scripts/movement-fixtures.mjs`) |
| [`catalog/motion/`](catalog/motion/) | the motion catalog (`motion.json`: movement slots, options, personalities, visemes), the browser clip pack and the speech sample — section 3b |
| [`parity/`](parity/) | a small visual parity fixture: a few records with the reference renders they must match |

Sections 1–8 are the agreement. Appendix A (asset ids, morph ranges, rig axes, defaults, fixture list) is generated from
the application's catalog by a script, so it is always what the application really accepts.

---

## 1. Purpose

Viewers design a character on the website. On show night a viewer who types `!join` in Twitch chat is seated in the
3D hall **as that character**: the same face, body and wardrobe in the arrival shot, in the seat, on the walk to the
stage and in every portrait.

The website **publishes** one avatar record per viewer per show. The show application **reads** published records in
two ways, which must give exactly the same records:

1. **Sync (optional):** the application calls the website's read-only API (section 5) with a read token.
2. **Manual (always available):** somebody exports a file (the envelope of section 4) from the website and the
   show's operator imports it. The application can produce the same file from its own cache.

The application never writes to the website — with one narrow exception added in 5.1 that has nothing to do with
avatars: the voice list of «أسئلة الحفل», written with a separate token that carries the scope `voices:write`
(see [`VOICE_CONTRACT.md`](VOICE_CONTRACT.md) section 7; an avatar read token cannot use it). A published profile is only a look: it does **not** mean the viewer
attends, is nominated or has won anything.

## 2. Identity

* **`twitchUserId` is the identity** — Twitch's numeric user id, carried as a JSON **string** (`"123456789"`, never
  the number `123456789`). The website must take it from Twitch sign-in (OAuth / OIDC `sub`), never from a form field.
* **`twitchLogin` is a label** — the lower-case login at the time of publishing. The application shows it and uses
  it to *look up* a profile, never to decide who somebody is: logins change and get re-used.
* One published profile per (`showId`, `twitchUserId`). `showId` for this show is **`awards2`**.
* The application matches a `!join` to a profile by the chatter's Twitch user id only.
* The application treats a profile as **verified** only when it came from the configured API with the read token.
  A profile imported from a file is used the same way on screen but is marked *unverified*: a file is not proof that
  the Twitch account owns it.

## 3. The published avatar record

```json
{
  "schemaVersion": 1,
  "catalogVersion": "2026.12.0",
  "showId": "awards2",
  "twitchUserId": "123456789",
  "twitchLogin": "viewer_07",
  "revision": 3,
  "updatedAt": "2026-12-06T10:00:00Z",
  "appearance": {
    "body": "<bodies id>",
    "bodyMorphs": { "<bodyMorphs id>": 1.8 },
    "face": { "<faceMorphs id>": 0.25 },
    "skin": "<skinTones id>",
    "eyes": { "color": "<eyeColors id>" },
    "brows": { "style": "<brows id>", "color": "<hairColors id>" },
    "hair": { "style": "<hair id>", "color": "<hairColors id>" },
    "facialHair": { "style": "<facialHair id>", "color": "<hairColors id>" },
    "clothing": {
      "outfit": { "id": "<outfits id>", "colors": { "<slot>": "#rrggbb" } },
      "headwear": { "id": "<headwear id>", "colors": { "<slot>": "#rrggbb" } }
    },
    "accessories": [ { "id": "<accessories id>", "colors": { "<slot>": "#rrggbb" } } ]
  }
}
```

| Field | Type | Rule |
|---|---|---|
| `schemaVersion` | integer | `1`. Anything else is refused. |
| `catalogVersion` | string | the `catalogVersion` of the catalog the record was made with (Appendix A / `catalog/`) |
| `showId` | string | `^[a-z0-9][a-z0-9_-]{0,39}$`; for this show `awards2` |
| `twitchUserId` | **string** | `^[1-9][0-9]{0,19}$` — the identity |
| `twitchLogin` | string | `^[a-z0-9_]{1,25}$` — label / lookup only |
| `revision` | integer | 1 … 2147483647; see section 6 |
| `updatedAt` | string | ISO-8601 with a zone (`…Z` preferred); the **server** time of publishing |
| `appearance.body` | id | required — a body preset |
| `appearance.bodyMorphs` | object | optional — bounded numbers on top of the preset; send only what the user changed |
| `appearance.face` | object | bounded numbers; a morph that is left out takes its default |
| `appearance.skin` | id | required |
| `appearance.eyes.color` | id | required |
| `appearance.brows` | `{ style, color }` | required; `color` is a hair-colour id |
| `appearance.hair` | `{ style, color }` | required (a bald style is a catalog id like any other) |
| `appearance.facialHair` | `{ style, color }` | optional — leave it out (or `null`) for none |
| `appearance.clothing.outfit` | `{ id, colors }` | required; `colors` may be partial or absent (catalog defaults fill the rest) |
| `appearance.clothing.headwear` | `{ id, colors }` | optional — leave it out for none |
| `appearance.accessories` | list of `{ id, colors }` | optional — at most the catalog's limit, no two in the same place |
| `movement` | object | optional — how the character moves and speaks; see **section 3b** |

Rules that hold for every record:

* **Catalog only.** Every id is an id of the same versioned catalog, compared as an exact string. There is no way to
  reference a file, a path, a URL, a texture or a custom mesh, and no free-form text reaches the 3D scene.
* **Compatibility.** Hair, eyebrows, facial hair, outfit, headwear and accessories list the bodies they exist for
  (`bodies`: body bases `"M"` / `"F"`, or body ids). An item that is not available for `appearance.body` is an error.
* **Bounded numbers.** Each morph has `min` and `max` in the catalog. Publish values inside the range, as JSON numbers.
* **Colours** are `"#rrggbb"`. A colour slot marked `free: false` in the catalog takes one of its palette colours.
* **Nothing else.** No e-mail address, display name, IP address, token or any other personal or free-text field.
  The application drops every field that is not in this table (the optional `movement` of section 3b holds catalog ids only).
* **Size.** One record is at most 16 KB of JSON.

`avatar.schema.json` says the same in machine-readable form (it cannot express the compatibility rule and the
headwear rule; the fixtures cover them).

## 3b. The movement profile (optional)

Since catalog `2026.12.3` a record may also say **how the character moves and speaks**: the viewer's choices from the
«الحركة والتعبير» tab of the editor. It is one more top-level field of the record, after `appearance`. The record's
`schemaVersion` stays `1`: a record without `movement` is exactly the record of section 3, and every record published
before this section existed stays valid and is served byte for byte as it was.

```json
"movement": {
  "version": 1,
  "preset": "calm",
  "walk": "walk_calm",
  "sit": "sit_ankles",
  "listen": "listen_reserved",
  "clapSeated": "clap_fingertips",
  "clapStanding": "clap_stand_composed",
  "hearName": "hear_grateful",
  "rise": "rise_breath",
  "greet": "greet_heart",
  "trophy": "ack_chest",
  "pose": "pose_humble",
  "speech": "speech_calm"
}
```

| Field | Type | Rule |
|---|---|---|
| `movement` | object | optional. Leave it out (or `null`) when the viewer chose nothing. |
| `movement.version` | integer | `1` — the version of this profile, independent of the record's `schemaVersion`. Required when `movement` is present. |
| `movement.preset` | id | optional — the personality the viewer started from (`calm`, `confident`, `energetic`, `easy`). **A label only**: the slots below are what counts, also when they no longer match the preset. |
| `movement.<slot>` | id | optional, one per slot: `walk`, `sit`, `listen`, `clapSeated`, `clapStanding`, `hearName`, `rise`, `greet`, `trophy`, `pose`, `speech`. Each takes an option id **of that slot**. |

The slots, their options, the presets and the rules live in the **motion catalog**:
[`catalog/motion/motion.json`](catalog/motion/motion.json) (data: `slots`, `options`, `presets`, `previewDefaults`,
`mouthShapes`, `visemes`, `speechSample`) and [`src/shared/motionCatalog.js`](src/shared/motionCatalog.js) (the same
data plus the functions; a verbatim copy of the show application's module, like `avatarSchema.js`). They carry the
Arabic and English names the editor shows, so a site never needs a list of its own.

Rules:

* **Stable ids.** An option id, once published, never changes its meaning and is never removed. A retired option keeps
  its id and points to its replacement.
* **Everything is optional.** No `movement`, or a slot left out, means *the show picks for that person*, exactly as it
  did before (seeded by who they are and what they wear, so a hall of older avatars stays varied). The editor's
  "nothing chosen" state must therefore be published as *no field*, not as a default id.
* **A bad movement is never an error.** A `movement` that is not an object, or whose `version` is not `1`, is left
  out; an id the slot does not have, an unknown `preset` and unknown fields are dropped. Each gives a warning
  (`movement-type`, `movement-version`, `movement-unknown-id` with the path `movement.<slot>`,
  `movement-unknown-preset`, `movement-unknown-field`) and **the record is accepted**. When nothing valid is left the
  stored record has no `movement` at all. The unknown value is never echoed in a message.
* **Canonical form.** The stored profile is `version`, then `preset` (when valid), then the slots in the catalog's
  order, known ids only. `validateMovement(movement)` in `motionCatalog.js` returns exactly that and is the only code
  that knows the ids (`avatarSchema.js` → `normMovement` wraps it for the record's messages).
* **A choice is a preference, not a guarantee.** Some options need something of the person: no long garment
  (`needs.long: false`), no bisht (`needs.cloak: false`), a jacket (`needs.jacket: true`), a bisht
  (`needs.cloak: true`), somebody in the next seat (`needs.neighbour`). The outfit decides the first three with the
  rules below; the seat decides the last on the night. When the person cannot do the choice, the option's `fallback`
  chain is tried, then the show's own pick: `resolveMovement(movement, { long, cloak, jacket, neighbour })` gives the
  answer per slot (`why`: `chosen` · `fallback` · `follows` · `auto`; treat a value you do not know as `fallback`).
  `follows`: one choice decides another — after a reaction that ends leaning forward (`ends: "fwd"`, today the excited
  one) only the quick rise can follow, whatever rise was chosen. **The record keeps the original choice** — an editor must
  never rewrite a choice because the outfit changed; it shows what will play instead.

  | trait | true when `appearance.clothing.outfit.id` matches |
  |---|---|
  | `long` | `^(thobe\|abaya\|gown\|wizard)` |
  | `cloak` | `bisht` (anywhere in the id) |
  | `jacket` | `^(suit\|tux\|blazer)` |

* **A choice triggers nothing.** Choosing a reaction for "hearing your name", a way to rise or a trophy gesture
  prepares an animation. Only the ceremony's own cues (the reveal, the applause, the speech) play it on air, and only
  for the person they concern. Publishing a movement does not mean a nomination or a win.
* **Speech.** `speech` chooses the *delivery* (how lively the face, head and hands are). The timing of the mouth
  always follows the audio that is playing: the winner's recording, or its timed visemes when a
  `<audio>.visemes.json` exists (`{ "format": "awards-visemes", "version": 1, "duration": s, "text": "…", "cues": [[t, "PP"], …] }`,
  viseme ids and their mouth-shape weights in `motion.json` → `visemes`). The bundled sample of the editor's
  «تجربة الكلام» is `catalog/motion/speech/sample_ar_1.{mp3,wav,visemes.json}`.
* **Revisions.** `movement` is part of what a revision is (section 6): publishing a changed movement with the same
  appearance is a new revision, and so is removing the movement. The same appearance and the same movement again may
  keep the revision.
* **Size and privacy.** The profile is a dozen short ids; the 16 KB limit of a record includes it. It holds no text
  of the viewer's own.

What the service stores and serves:

| Where | Shape |
|---|---|
| `PUT /me/draft`, `POST /me/publish` (the site's own editor) | body `{ "appearance": {…}, "movement": {…} }` — `movement` optional; the answer carries the normalised `movement` (or `null`) and `warnings` |
| `GET /me` | `draft.movement` and `published.movement` (`null` when there is none) |
| read API (section 5) and the export file | the stored record; it has a `movement` key only when the viewer published one |

Fixtures: [`fixtures-movement/valid_movement.json`](fixtures-movement/valid_movement.json) (two complete profiles: *calm* in a thobe
with bisht, *energetic* in a suit — every choice of both really plays with its outfit) and
[`fixtures-movement/warn_movement_unknown.json`](fixtures-movement/warn_movement_unknown.json) (an unknown preset, an unknown id and an
unknown field: accepted with three warnings, stored as `{ "version": 1, "walk": "walk_confident", "speech": "speech_expressive" }`).
`node scripts/movement-fixtures.mjs` writes both from the current catalogs and proves them with the validator
(`--check` only compares).

An application that does not know the field yet (the packaged show application 4.7.0) drops it with an
"unknown field" note and accepts the record: the character appears, moving as the show picks.

## 4. The envelope (one profile, a batch, a file)

```json
{
  "format": "awards-avatars",
  "schemaVersion": 1,
  "catalogVersion": "2026.12.0",
  "showId": "awards2",
  "exportedAt": "2026-12-06T10:05:00Z",
  "profiles": [ { "…one record…": "…" } ],
  "next": null
}
```

| Field | Rule |
|---|---|
| `format` | exactly `"awards-avatars"` |
| `schemaVersion` | `1` |
| `catalogVersion` | the catalog version the service currently publishes with |
| `showId` | the show all profiles in `profiles` belong to; a record with another `showId` is rejected |
| `exportedAt` | server time when this response / file was produced (ISO-8601 with a zone) |
| `profiles` | 0 … 5000 records (an API page holds at most `limit` of them) |
| `next` | opaque cursor of the next page, or `null`. Always `null` in a file. |
| `fixture` | optional, `true` only for test data (staging, the files in `fixtures/`). The application then stores the profiles as test fixtures. **Never set it on production data.** |

* The single-profile endpoint returns this envelope with exactly one record; the batch endpoint returns one page of
  records; a **portable export file is this same envelope** with all published records of the show and `"next": null`,
  saved as UTF-8 JSON (suggested name `awards2-avatars-<date>.json`).
* A file export and the API must carry **byte-for-byte the same records** for the same revision.
* The application also reads a bare record (no envelope) for convenience. Do not rely on it in the API.

## 5. Read-only API

Base URL: yours, HTTPS only, e.g. `https://<your-host>/api`. The operator types it into the application once.

### 5.1 Authentication

* `Authorization: Bearer <read token>` on every request. The token is a long random secret that you issue for the
  show application; it only needs to allow these two `GET` routes.
* The application keeps the token in Windows protected storage, sends it only to the configured origin over HTTPS,
  never puts it in a URL and never logs it. Do not accept the token as a query parameter.
* **Do not redirect** (`3xx`) to another origin: the application does not follow redirects.
* Missing or wrong token → `401` with `WWW-Authenticate: Bearer`. A token that is not allowed to read this show → `403`.
  The application stops at once on either (no retry) and tells the operator.

### 5.2 `GET {base}/v1/shows/{showId}/avatars/{twitchUserId}` — one profile

* `200` → the envelope with exactly that viewer's published record (`profiles.length === 1`, `next: null`).
* `404` → this viewer has no published profile for this show (also for an unknown show).
* Send a strong `ETag` that changes whenever the record changes, and answer `If-None-Match` with `304` (no body).
* `Cache-Control: private, no-cache` (or `max-age` of at most 30 s). Never cache across tokens.

### 5.3 `GET {base}/v1/shows/{showId}/avatars?limit=&cursor=&since=` — all profiles, paginated

| Parameter | Rule |
|---|---|
| `limit` | 1 … 200, default 50. The application asks for 100. |
| `cursor` | the `next` value of the previous page, unchanged. Opaque to the application (at most 512 characters). |
| `since` | optional ISO-8601 time: return only records with `updatedAt >= since` (inclusive). |

* `200` → the envelope with up to `limit` records and `next` (a cursor, or `null` on the last page). An empty result
  is `200` with `"profiles": []`, `"next": null`.
* Order must be stable across pages: by `updatedAt`, then `twitchUserId`. A record that changes while the
  application is paging may show up twice; that is fine (the higher revision wins).
* `exportedAt` of the **first** page is what the application sends as `since` next time, so it must be your server
  clock at the time the page was produced, and `updatedAt` must come from the same clock.
* `Cache-Control: private, no-store`.
* Only **published** profiles of that show are returned; drafts never are.

### 5.4 Errors

Body for every error: `{ "error": { "code": "<machine_code>", "message": "<for humans>" } }` (`Content-Type: application/json`).

| Status | When | The application |
|---|---|---|
| `400` | bad `limit` / `cursor` / `since` | reports it, does not retry |
| `401` / `403` | token missing, wrong or not allowed | stops at once, asks the operator for a token |
| `404` | no such profile / show | single profile: "no published profile" (not an error); batch: reported |
| `429` | rate limit — send `Retry-After` (seconds) | waits (at most 8 s) and retries |
| `5xx` | your side is in trouble | retries with back-off, then gives up |

A response that is not valid JSON, not this envelope, larger than 4 MB, or for another show counts as a failure.
**No failure ever removes a profile the application already has.**

### 5.5 What load to expect

* **Before doors (pre-sync):** one pass over the batch endpoint, pages requested one after another (`limit=100`),
  normally with no `since` (everything). During the show it may run again with `since`.
* **During the show:** when a viewer joins, at most one single-profile request for that viewer per minute, with at
  most 4 requests in flight. The hall has 150 seats; expect bursts of a few requests per second, not more.
* Timeouts and retries on the application side: 8 s per request; up to 3 retries with exponential back-off
  (0.5 s … 8 s) for network errors, timeouts, `429` and `5xx`.
* A typical answer in well under a second is what makes the viewer's own character appear on their first shot. If
  the service is slow or down the viewer is seated anyway, with the last cached look or a house character.

## 6. Revisions

* `revision` starts at 1 and **increases every time the published appearance or movement (section 3b) changes** (by
  any amount). Publishing the same appearance and movement again may keep the revision.
* The application keeps, per viewer, the highest valid revision it has seen:

| Incoming vs. cached | Result |
|---|---|
| no cached profile | stored |
| higher revision | replaces the cached one |
| same revision, same appearance and movement | nothing happens |
| same revision, **different** appearance or movement | **ignored** and reported — this is a publisher bug |
| lower revision | ignored |
| does not validate | rejected and reported; the cached profile stays |

* Never re-use or lower a revision for a viewer, also not after "reset to default".
* To take a look back, publish a new revision (for example the default appearance). If a profile disappears from the
  API the application keeps the last valid one until the operator removes it by hand.
* A change that arrives while the viewer is on air is applied at the next safe cut, never in the middle of a shot.

## 7. What the application does with a record

1. **Reads** it from the API or from a file — same code path.
2. **Validates** it against its own catalog (the one in Appendix A), whatever `catalogVersion` the record names. If
   the versions differ the record is still accepted when everything in it exists in the application's catalog; the
   operator sees a note. So: add to the catalog on both sides before you let users pick something new.
3. **Normalises** it: fills every face morph and colour slot with defaults, lower-cases colours, clamps numbers,
   drops unknown fields. `fixtures/index.json` → `storedAs` shows the result for the repaired examples.
4. **Stores** the last valid revision per (`showId`, `twitchUserId`) on the show PC.
5. **Uses** it when that Twitch user joins. No profile, or an invalid one → a house character. Never an error on screen.

What is *repaired with a note* instead of rejected: a number outside its range (clamped), an unknown field or morph
name (dropped), a colour outside a palette-only slot (nearest palette colour), headwear the outfit does not allow
(left out), a duplicate accessory (dropped), a missing or malformed `twitchLogin` / `updatedAt` (left empty), and
anything wrong with `movement` (section 3b: unknown ids, presets and fields are dropped; a wrong type or version
leaves the whole profile out) — a movement never rejects a record.

What **rejects the record**: a wrong or missing `twitchUserId` (including a JSON number), `showId`, `revision`,
`schemaVersion` or `catalogVersion`; an id that is not in the catalog or looks like a path / URL; an item that is
not available for the body; a colour that is not `#rrggbb`; a morph value that is not a number; a missing required
part; too many accessories or two in the same place; a record over 16 KB.

A batch is judged record by record. Only a broken envelope (`format`, `schemaVersion`, `profiles` not a list, more
than 5000 records, not JSON, over 16 MB) refuses the whole file.

## 8. Checklist for the website

- [ ] `twitchUserId` comes from Twitch sign-in and is serialised as a string.
- [ ] Every id the editor can produce exists in `catalog/` for the `catalogVersion` you write.
- [ ] The editor only offers items available for the chosen body, headwear the outfit allows, and palette colours for palette-only slots.
- [ ] `revision` goes up on every published change; `updatedAt` is server time.
- [ ] Both endpoints answer with the envelope, require the bearer token, and never redirect.
- [ ] `GET …/avatars` pages are stable and end with `"next": null`; `since` is inclusive.
- [ ] "Export" in your admin produces the same envelope with all published records.
- [ ] Every file in `fixtures/` that is marked *accepted* matches what your serialiser would produce for the same
      choices, and your own validation refuses the ones marked *rejected*.
- [ ] The renders of the `parity/` records look like the reference pictures.
- [ ] `movement` (section 3b) is published only when the viewer chose something, with ids of `catalog/motion/motion.json`;
      a movement-only change raises `revision`; a record without one is byte for byte what it was before.
- [ ] Changing the outfit never rewrites a movement choice: the editor shows what will play instead (`resolveMovement`).

A reference stand-in for this API (Node, no dependencies; both endpoints, bearer auth, pagination, `since`, `ETag`)
exists in the application's repository as `tools/v41/mock_avatar_service.mjs` — ask for it if you want to compare
behaviour.

---

## Appendix A — catalog reference (generated)

<!-- BEGIN GENERATED (tools/v41/build_contract.mjs) — do not edit by hand -->
Generated from the avatar catalog **2026.12.3** (catalog schemaVersion 1). Put this value in `catalogVersion` of every record and envelope made with these ids.

### A.1 Rig axes and defaults

| Property | Value |
|---|---|
| up | `+Y` |
| forward | `+Z` |
| units | `m` |
| skeleton | `mixamo` |
| defaults.height | `1.75` |
| defaults.restPose | `T` |
| defaults.headBone | `Head` |
| defaults.eyeBones | `["LeftEye","RightEye"]` |
| defaults.expressionKeys | `["blink","eyesWide","browUp","browFurrow","smile","jawOpen","mouthO","mouthE","mouthClose","mouthFV"]` |
| defaults.scale | `character height = uniform scale of the Rig node by height / 1.75` |

Limits: at most **6** accessories per profile; one record ≤ 16 KB of JSON; one envelope ≤ 5000 profiles.

### A.2 Bodies (`appearance.body`)

| id | base | English | Arabic | height (m) | build | shoulders |
|---|---|---|---|---|---|---|
| `m_average` | M | Man · average | رجل · متوسط | 1.76 | 0 | 0 |
| `m_slim` | M | Man · slim | رجل · نحيف | 1.77 | -0.7 | -0.4 |
| `m_athletic` | M | Man · athletic | رجل · رياضي | 1.8 | 0.15 | 0.8 |
| `m_broad` | M | Man · broad | رجل · عريض | 1.78 | 0.9 | 0.5 |
| `m_tall` | M | Man · tall | رجل · طويل | 1.86 | -0.1 | 0.2 |
| `m_compact` | M | Man · compact | رجل · قصير | 1.68 | 0.3 | 0 |
| `f_average` | F | Woman · average | امرأة · متوسطة | 1.64 | 0 | 0 |
| `f_slim` | F | Woman · slim | امرأة · نحيفة | 1.66 | -0.7 | -0.3 |
| `f_petite` | F | Woman · petite | امرأة · قصيرة | 1.57 | -0.3 | -0.2 |
| `f_curvy` | F | Woman · full | امرأة · ممتلئة | 1.63 | 0.9 | 0.2 |
| `f_tall` | F | Woman · tall | امرأة · طويلة | 1.73 | -0.2 | 0.1 |

### A.3 Body shape, optional (`appearance.bodyMorphs`)

Absent = the values of the body preset. Only send what the user changed.

| id | English | Arabic | min | max | unit |
|---|---|---|---|---|---|
| `height` | Height | الطول | 1.5 | 1.95 | m |
| `build` | Build | البنية | -1 | 1 |  |
| `shoulders` | Shoulders | الكتفان | -1 | 1 |  |

### A.4 Face morphs (`appearance.face`)

47 bounded numbers. A missing morph takes its default; a value outside the range is clamped.

| id | group | English | Arabic | min | max | default |
|---|---|---|---|---|---|---|
| `head_width` | shape | Head width | عرض الرأس | -1 | 1 | 0 |
| `face_length` | shape | Face length | طول الوجه | -1 | 1 | 0 |
| `head_depth` | shape | Head depth | عمق الرأس | -1 | 1 | 0 |
| `face_oval` | shape | Oval face | وجه بيضاوي | 0 | 1 | 0 |
| `face_round` | shape | Round face | وجه دائري | 0 | 1 | 0 |
| `face_square` | shape | Square face | وجه مربع | 0 | 1 | 0 |
| `face_rectangular` | shape | Long rectangular face | وجه مستطيل | 0 | 1 | 0 |
| `face_heart` | shape | Heart-shaped face | وجه قلبي | 0 | 1 | 0 |
| `face_diamond` | shape | Diamond face | وجه ماسي | 0 | 1 | 0 |
| `face_fullness` | shape | Face fullness | امتلاء الوجه | -1 | 1 | 0 |
| `face_age` | shape | Maturity | ملامح العمر | -1 | 1 | 0 |
| `forehead_height` | shape | Forehead height | ارتفاع الجبهة | -1 | 1 | 0 |
| `jaw_width` | jaw | Jaw width | عرض الفك | -1 | 1 | 0 |
| `jaw_angle` | jaw | Jaw angle | زاوية الفك | -1 | 1 | 0 |
| `chin_length` | jaw | Chin length | طول الذقن | -1 | 1 | 0 |
| `chin_forward` | jaw | Chin projection | بروز الذقن | -1 | 1 | 0 |
| `chin_pointed` | jaw | Pointed chin | ذقن مدبب | 0 | 1 | 0 |
| `cheek_fullness` | cheeks | Cheek fullness | امتلاء الخدين | -1 | 1 | 0 |
| `cheekbones` | cheeks | Cheekbones | عظام الخد | -1 | 1 | 0 |
| `brow_height` | brows | Brow height | ارتفاع الحاجبين | -1 | 1 | 0 |
| `brow_tilt` | brows | Brow tilt | ميل الحاجبين | -1 | 1 | 0 |
| `brow_depth` | brows | Brow ridge | بروز الحاجبين | -1 | 1 | 0 |
| `eye_size` | eyes | Eye size | حجم العينين | -1 | 1 | 0 |
| `eye_spacing` | eyes | Eye spacing | تباعد العينين | -1 | 1 | 0 |
| `eye_height` | eyes | Eye height | ارتفاع العينين | -1 | 1 | 0 |
| `eye_tilt` | eyes | Eye tilt | ميل العينين | -1 | 1 | 0 |
| `eye_openness` | eyes | Eye openness | اتساع العينين | -1 | 1 | 0 |
| `eye_inner_corner` | eyes | Inner eye corner | زاوية العين الداخلية | -1 | 1 | 0 |
| `eye_depth` | eyes | Eye depth | عمق العينين | -1 | 1 | 0 |
| `eye_bags` | eyes | Under-eye | أسفل العين | -1 | 1 | 0 |
| `nose_width` | nose | Nose width | عرض الأنف | -1 | 1 | 0 |
| `nose_length` | nose | Nose length | طول الأنف | -1 | 1 | 0 |
| `nose_projection` | nose | Nose projection | بروز الأنف | -1 | 1 | 0 |
| `nose_bridge` | nose | Nose bridge | قصبة الأنف | -1 | 1 | 0 |
| `nose_tip` | nose | Nose tip | طرف الأنف | -1 | 1 | 0 |
| `nostril_width` | nose | Nostril width | عرض فتحتي الأنف | -1 | 1 | 0 |
| `mouth_width` | mouth | Mouth width | عرض الفم | -1 | 1 | 0 |
| `mouth_height` | mouth | Mouth position | موضع الفم | -1 | 1 | 0 |
| `lip_upper` | mouth | Upper lip fullness | امتلاء الشفة العليا | -1 | 1 | 0 |
| `lip_lower` | mouth | Lower lip fullness | امتلاء الشفة السفلى | -1 | 1 | 0 |
| `lip_height` | mouth | Lip height | سماكة الشفتين | -1 | 1 | 0 |
| `mouth_corners` | mouth | Mouth corners | زوايا الفم | -1 | 1 | 0 |
| `cupids_bow` | mouth | Cupid's bow | قوس الشفة | -1 | 1 | 0 |
| `ear_size` | ears | Ear size | حجم الأذنين | -1 | 1 | 0 |
| `ear_angle` | ears | Ear angle | بروز الأذنين | -1 | 1 | 0 |
| `beard_length` | beard | Beard length | طول اللحية | -1 | 1 | 0 |
| `mustache_size` | beard | Moustache | كثافة الشارب | -1 | 1 | 0 |

### A.5 Skin tones (`appearance.skin`)

| id | colour | English | Arabic |
|---|---|---|---|
| `skin_01` | `#d6b092` | Fair | فاتح |
| `skin_02` | `#d9a87e` | Light | فاتح دافئ |
| `skin_03` | `#cf9d74` | Light olive | حنطي فاتح |
| `skin_04` | `#c68d63` | Olive | حنطي |
| `skin_05` | `#b57e56` | Tan | أسمر فاتح |
| `skin_06` | `#a8714c` | Bronze | برونزي |
| `skin_07` | `#8a5a3c` | Brown | أسمر |
| `skin_08` | `#6b4430` | Deep brown | أسمر غامق |
| `skin_09` | `#5c3a29` | Deep | داكن |

### A.6 Eye colours (`appearance.eyes.color`)

| id | colour | English | Arabic |
|---|---|---|---|
| `eye_dark_brown` | `#2b1a10` | Dark brown | بني غامق |
| `eye_brown` | `#3a2614` | Brown | بني |
| `eye_black` | `#1d1a17` | Near black | أسود |
| `eye_hazel` | `#4a3a22` | Hazel | عسلي |
| `eye_amber` | `#7a5a2c` | Amber | عنبري |
| `eye_green` | `#4c6b48` | Green | أخضر |
| `eye_blue` | `#4f6f8c` | Blue | أزرق |
| `eye_grey` | `#6a737a` | Grey | رمادي |

### A.7 Hair colours (`appearance.hair.color`, `appearance.brows.color`, `appearance.facialHair.color`)

| id | colour | English | Arabic |
|---|---|---|---|
| `hc_black` | `#141414` | Black | أسود |
| `hc_soft_black` | `#1b1512` | Soft black | أسود بني |
| `hc_dark_brown` | `#2a1d16` | Dark brown | بني غامق |
| `hc_brown` | `#3b2a1f` | Brown | بني |
| `hc_chestnut` | `#5a3b26` | Chestnut | كستنائي |
| `hc_light_brown` | `#7a5534` | Light brown | بني فاتح |
| `hc_dark_blond` | `#8c6a4a` | Dark blond | أشقر غامق |
| `hc_auburn` | `#6a2e1c` | Auburn | أحمر بني |
| `hc_charcoal` | `#3a3a3a` | Charcoal | رمادي غامق |
| `hc_grey` | `#8b8b8b` | Grey | رمادي |
| `hc_silver` | `#cfcbc4` | Silver | فضي |

### A.8 Eyebrows (`appearance.brows.style`)

| id | bodies | English | Arabic |
|---|---|---|---|
| `brow_natural` | M, F | Natural | طبيعي |
| `brow_soft` | M, F | Soft arch | قوس ناعم |
| `brow_arched` | M, F | Arched | مقوّس |
| `brow_high` | M, F | High arch | قوس عالٍ |
| `brow_straight` | M, F | Straight | مستقيم |
| `brow_thick` | M, F | Thick | كثيف |
| `brow_thin` | M, F | Thin | رفيع |
| `brow_angled` | M, F | Angled | حادّ |
| `brow_low` | M, F | Low and heavy | منخفض وكثيف |

### A.9 Hair (`appearance.hair.style`)

| id | bodies | English | Arabic |
|---|---|---|---|
| `m_short` | M | Short | قصير |
| `m_side` | M | Side part | فرق جانبي |
| `m_curly` | M | Curly | مجعّد |
| `m_wavy` | M | Wavy | متموّج |
| `m_buzz` | M | Buzz cut | حلاقة قصيرة جدًا |
| `m_bald` | M | Bald | أصلع |
| `f_long` | F | Long | طويل |
| `f_wavy` | F | Wavy | متموّج |
| `f_bob` | F | Bob | قصّة بوب |
| `f_bun` | F | Bun | كعكة |
| `f_pony` | F | Ponytail | ذيل حصان |

### A.10 Facial hair, optional (`appearance.facialHair.style`)

| id | bodies | English | Arabic |
|---|---|---|---|
| `beard_full` | M | Full rounded beard | لحية كاملة مستديرة |
| `beard_short` | M | Rounded short beard | لحية قصيرة مستديرة |
| `beard_goatee` | M | Circle beard | لحية دائرية |
| `beard_mustache` | M | Moustache | شارب |
| `beard_stubble` | M | Light stubble | لحية خفيفة |
| `beard_long` | M | Long beard | لحية طويلة |
| `beard_boxed` | M | Short boxed beard | لحية قصيرة مربعة |
| `beard_stubble_heavy` | M | Heavy stubble | لحية نابتة كثيفة |
| `beard_vandyke` | M | Van Dyke (moustache + pointed chin) | فان دايك (شارب + ذقن مدبّب) |
| `beard_anchor` | M | Anchor beard | لحية المرساة |
| `beard_chin` | M | Goatee | سكسوكة |
| `beard_chinstrap` | M | Chinstrap | لحية الفك |
| `beard_mutton` | M | Mutton chops | سوالف عريضة |
| `beard_soul` | M | Soul patch | شعيرات تحت الشفة |
| `mustache_handlebar` | M | Handlebar moustache | شارب مفتول |
| `mustache_thick` | M | Thick moustache | شارب كثيف |
| `mustache_pencil` | M | Pencil moustache | شارب رفيع |
| `mustache_horseshoe` | M | Horseshoe moustache | شارب حدوة |
| `beard_faded` | M | Faded sides, full chin | جوانب خفيفة وذقن كثيف |
| `beard_corporate` | M | Corporate beard | لحية رسمية مرتبة |
| `beard_full_square` | M | Full square beard | لحية كاملة مربعة |
| `beard_tapered` | M | Tapered medium beard | لحية متوسطة متدرجة |
| `beard_ducktail` | M | Ducktail beard | لحية ذيل البطة |
| `beard_pointed` | M | Pointed long beard | لحية طويلة مدبّبة |
| `beard_curly` | M | Natural curly beard | لحية مجعّدة طبيعية |
| `beard_goatee_ext` | M | Extended goatee | سكسوكة ممتدة |
| `beard_disconnected` | M | Moustache and chin, apart | شارب وذقن منفصلان |

### A.11 Outfits (`appearance.clothing.outfit.id`)

| id | bodies | English | Arabic | colour slots | headwear allowed |
|---|---|---|---|---|---|
| `thobe` | M | Thobe | ثوب | `main` default `#f1eee6`, any colour (suggested: #f1eee6 #f4f2ec #e9e2d0 #d5d0c4 #bfc3c7 #8f8a80 #3d3f46 #2f3a4a #4a3b2e) | `ghutra`, `shemagh` |
| `thobe_bisht` | M | Thobe and bisht | ثوب وبشت | `main` default `#f1eee6`, any colour (suggested: #f1eee6 #f4f2ec #e9e2d0 #d5d0c4 #bfc3c7 #8f8a80 #3d3f46 #2f3a4a #4a3b2e)<br>`bisht` default `#17161a`, any colour (suggested: #17161a #3b2a1e #6b5236 #4a4a50 #e9e2d0)<br>`trim` default `#dcbb78`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a) | `ghutra`, `shemagh` |
| `suit_notch` | M | Suit · notch lapel | بدلة · ياقة عادية | `main` default `#1c1c20`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`tie` default `#8c2a2a`, any colour (suggested: #c7a56a #8c2a2a #22304a #2f4a3a #4a2f4a #6a4a2a #1d1d22 #5a2230 #2a4a55 #3c3c44) | `crown_m` |
| `suit_peak` | M | Suit · peak lapel | بدلة · ياقة مدببة | `main` default `#1a2230`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`tie` default `#c7a56a`, any colour (suggested: #c7a56a #8c2a2a #22304a #2f4a3a #4a2f4a #6a4a2a #1d1d22 #5a2230 #2a4a55 #3c3c44) | `crown_m` |
| `tux_peak` | M | Tuxedo | بدلة سهرة | `main` default `#141417`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230 #f1eee6)<br>`shirt` default `#f7f5f0`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b) | `crown_m` |
| `blazer` | M | Blazer, open collar | بليزر بياقة مفتوحة | `main` default `#25252b`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230 #6a4a2a #8f8a80)<br>`trousers` default `#17171b`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b) | `crown_m` |
| `gown` | F | Evening gown | فستان سهرة | `main` default `#18233a`, any colour (suggested: #18233a #5a2230 #243a2e #131315 #4a2f4a #f1eee6 #7a262c #2a4a55 #6a4a2a)<br>`sash` default `#c7a56a`, any colour (suggested: #c7a56a #8c2a2a #22304a #2f4a3a #4a2f4a #6a4a2a #1d1d22 #5a2230 #2a4a55 #3c3c44) | `hijab`, `shayla`, `niqab`, `crown_f` |
| `abaya` | F | Abaya | عباءة | `main` default `#131315`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a #7b5a80 #3f7a88) | `hijab`, `shayla`, `niqab` |
| `blazer_f_shawl` | F | Pantsuit · shawl lapel | بدلة نسائية | `main` default `#1c1c20`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230 #f1eee6 #ece8df #e9e2d0 #d5d0c4 #bfc3c7 #2a4a55)<br>`top` default `#ece8df`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b #7a262c #d9bfb4)<br>`lapel` default `#131315`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #262626 #30282a #22304a #2f4a3a #4a2f4a #5a2230 #d8d2c6) | `hijab`, `shayla`, `niqab` |
| `knight_m` | M | Knight | فارس | `main` default `#8c2a2a`, any colour (suggested: #8c2a2a #1f3a7a #2f4a3a #f1eee6 #131315 #4a2f4a #c7a56a #5a2230)<br>`metal` default `#b9bcc2`, palette only (#b9bcc2 #6e737a #c7a56a #a0703c #2a2a2e)<br>`belt` default `#3b2a1f`, any colour (suggested: #3b2a1f #17161a #6a4a2a #8a5a3c) | `crown_m` |
| `knight_f` | F | Knight | فارس | `main` default `#8c2a2a`, any colour (suggested: #8c2a2a #1f3a7a #2f4a3a #f1eee6 #131315 #4a2f4a #c7a56a #5a2230)<br>`metal` default `#b9bcc2`, palette only (#b9bcc2 #6e737a #c7a56a #a0703c #2a2a2e)<br>`belt` default `#3b2a1f`, any colour (suggested: #3b2a1f #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `crown_f` |
| `wizard_m` | M | Wizard | ساحر | `main` default `#1f3a7a`, any colour (suggested: #1f3a7a #4a2f4a #131315 #2f4a3a #5a2230 #f1eee6 #3b5f9a #6b3e75 #8f8a80)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`sash` default `#4a2f4a`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `hat_wizard_m`, `crown_m` |
| `wizard_f` | F | Wizard | ساحر | `main` default `#1f3a7a`, any colour (suggested: #1f3a7a #4a2f4a #131315 #2f4a3a #5a2230 #f1eee6 #3b5f9a #6b3e75 #8f8a80)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`sash` default `#4a2f4a`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `hijab`, `shayla`, `niqab`, `hat_wizard_f`, `crown_f` |
| `hero_m` | M | Superhero | بطل خارق | `main` default `#1f3a7a`, any colour (suggested: #8b1e2d #1f3a7a #131315 #2f4a3a #4a2f4a #f1eee6 #d9a441 #3b5f9a)<br>`accent` default `#d9a441`, any colour (suggested: #d9a441 #8b1e2d #1f3a7a #131315 #f1eee6 #b9bcc2)<br>`cape` default `#8b1e2d`, any colour (suggested: #8b1e2d #1f3a7a #131315 #2f4a3a #4a2f4a #f1eee6 #d9a441 #3b5f9a) | `crown_m` |
| `hero_f` | F | Superhero | بطل خارق | `main` default `#1f3a7a`, any colour (suggested: #8b1e2d #1f3a7a #131315 #2f4a3a #4a2f4a #f1eee6 #d9a441 #3b5f9a)<br>`accent` default `#d9a441`, any colour (suggested: #d9a441 #8b1e2d #1f3a7a #131315 #f1eee6 #b9bcc2)<br>`cape` default `#8b1e2d`, any colour (suggested: #8b1e2d #1f3a7a #131315 #2f4a3a #4a2f4a #f1eee6 #d9a441 #3b5f9a) | `hijab`, `shayla`, `niqab`, `crown_f` |
| `ninja_m` | M | Ninja | نينجا | `main` default `#131315`, any colour (suggested: #131315 #1a2230 #2f4a3a #5a2230 #f1eee6 #25252b #4a2f4a)<br>`wrap` default `#25252b`, any colour (suggested: #25252b #131315 #8f8a80 #e9e2d0 #5a2230)<br>`sash` default `#8b1e2d`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `ninja_mask` |
| `ninja_f` | F | Ninja | نينجا | `main` default `#131315`, any colour (suggested: #131315 #1a2230 #2f4a3a #5a2230 #f1eee6 #25252b #4a2f4a)<br>`wrap` default `#25252b`, any colour (suggested: #25252b #131315 #8f8a80 #e9e2d0 #5a2230)<br>`sash` default `#8b1e2d`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `hijab`, `shayla`, `niqab` |
| `pirate_m` | M | Pirate captain | قبطان قراصنة | `main` default `#5a2230`, any colour (suggested: #5a2230 #1a2230 #131315 #2f4a3a #3b2a1f #8c2a2a)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`sash` default `#8b1e2d`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `tricorn_m`, `crown_m` |
| `pirate_f` | F | Pirate captain | قبطان قراصنة | `main` default `#5a2230`, any colour (suggested: #5a2230 #1a2230 #131315 #2f4a3a #3b2a1f #8c2a2a)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`sash` default `#8b1e2d`, any colour (suggested: #8b1e2d #131315 #1f3a7a #c7a56a #2f4a3a #4a2f4a) | `hijab`, `shayla`, `niqab`, `tricorn_f`, `crown_f` |
| `space_m` | M | Space suit | رائد فضاء | `main` default `#f1eee6`, any colour (suggested: #f1eee6 #e3d5b8 #bfc3c7 #d96a2a #1f3a7a #131315)<br>`accent` default `#1f3a7a`, any colour (suggested: #1f3a7a #8b1e2d #d9a441 #5f6368 #131315 #d96a2a) | none |
| `space_f` | F | Space suit | رائد فضاء | `main` default `#f1eee6`, any colour (suggested: #f1eee6 #e3d5b8 #bfc3c7 #d96a2a #1f3a7a #131315)<br>`accent` default `#1f3a7a`, any colour (suggested: #1f3a7a #8b1e2d #d9a441 #5f6368 #131315 #d96a2a) | `hijab`, `shayla`, `niqab` |
| `western_rider_m` | M | Trail rider | راكب الدروب | `main` default `#6b5a44`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632)<br>`shirt` default `#d9cdb4`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a)<br>`denim` default `#2c3e5c`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`leather` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `western_rider_f` | F | Trail rider | راكب الدروب | `main` default `#6b5a44`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632)<br>`shirt` default `#d9cdb4`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a)<br>`denim` default `#2c3e5c`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`leather` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `western_gunslinger_m` | M | Gunslinger | رامي الغرب | `shirt` default `#8c2a2a`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a)<br>`yoke` default `#2f2a24`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`denim` default `#22304a`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`leather` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `western_gunslinger_f` | F | Gunslinger | رامي الغرب | `shirt` default `#8c2a2a`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a)<br>`yoke` default `#2f2a24`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`denim` default `#22304a`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`leather` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `western_gambler_m` | M | Saloon gambler | مقامر الصالون | `main` default `#131315`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230)<br>`vest` default `#5a2230`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230 #c7a56a #8c2a2a)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`tie` default `#131315`, any colour (suggested: #c7a56a #8c2a2a #22304a #2f4a3a #4a2f4a #6a4a2a #1d1d22 #5a2230 #2a4a55 #3c3c44) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `western_gambler_f` | F | Saloon gambler | مقامر الصالون | `main` default `#131315`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230)<br>`vest` default `#5a2230`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230 #c7a56a #8c2a2a)<br>`shirt` default `#f2f0ea`, any colour (suggested: #f2f0ea #f7f5f0 #dfe6ee #e9dfd6 #17171b)<br>`tie` default `#131315`, any colour (suggested: #c7a56a #8c2a2a #22304a #2f4a3a #4a2f4a #6a4a2a #1d1d22 #5a2230 #2a4a55 #3c3c44) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `mil_field_m` | M | Field uniform | زي ميداني | `main` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656)<br>`trousers` default `#5a6040`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`leather` default `#2f2a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `mil_field_f` | F | Field uniform | زي ميداني | `main` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656)<br>`trousers` default `#5a6040`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`leather` default `#2f2a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `mil_desert_m` | M | Desert patrol | دورية صحراوية | `shirt` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`trousers` default `#b89870`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`leather` default `#8c7656`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `mil_desert_f` | F | Desert patrol | دورية صحراوية | `shirt` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`trousers` default `#b89870`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`leather` default `#8c7656`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `mil_urban_m` | M | Urban tactical | تكتيكي حضري | `torso` default `#5f6368`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`trousers` default `#3b4045`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`leather` default `#1d2023`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `mil_urban_f` | F | Urban tactical | تكتيكي حضري | `torso` default `#5f6368`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`trousers` default `#3b4045`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`leather` default `#1d2023`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `street_racing_m` | M | Racing jacket | جاكيت سباق | `main` default `#8b1e2d`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`accent` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`rib` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`joggers` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `street_racing_f` | F | Racing jacket | جاكيت سباق | `main` default `#8b1e2d`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`accent` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`rib` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`joggers` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `street_tech_m` | M | Street tech | ستريت تقني | `main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`accent` default `#d96a2a`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`joggers` default `#1d2023`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`shoes` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `street_tech_f` | F | Street tech | ستريت تقني | `main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`accent` default `#d96a2a`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`joggers` default `#1d2023`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`shoes` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |
| `street_action_m` | M | Urban action | بطل المدينة | `jacket` default `#17161a`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #2f3336 #5a2230)<br>`tee` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`denim` default `#22304a`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`belt` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hat_cowboy_trail_m`, `hat_cowboy_flat_m`, `hat_gambler_m`, `cap_patrol_m`, `hat_boonie_m`, `cap_baseball_m`, `beanie_m` |
| `street_action_f` | F | Urban action | بطل المدينة | `jacket` default `#17161a`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #2f3336 #5a2230)<br>`tee` default `#f1eee6`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`denim` default `#22304a`, any colour (suggested: #2c3e5c #22304a #3b4f6e #1d2533 #4a5a6e #2b2b2e)<br>`belt` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) | `hijab`, `shayla`, `niqab`, `hat_cowboy_trail_f`, `hat_cowboy_flat_f`, `hat_gambler_f`, `cap_patrol_f`, `hat_boonie_f`, `cap_baseball_f`, `beanie_f` |

### A.12 Headwear, optional (`appearance.clothing.headwear.id`)

| id | bodies | English | Arabic | colour slots |
|---|---|---|---|---|
| `ghutra` | M | Ghutra | غترة | `main` default `#f4f2ec`, palette only (#f4f2ec #f1eee6 #e9e2d0) |
| `shemagh` | M | Shemagh | شماغ | `main` default `#b3262e`, palette only (#b3262e #1b1b1d #6a2434) |
| `hijab` | F | Hijab | حجاب | `main` default `#d9bfb4`, any colour (suggested: #d9bfb4 #cdb894 #7a262c #131315 #2b2420 #e9e2d0 #4a2f4a #2a4a55 #8f8a80 #f1eee6) |
| `shayla` | F | Shayla | شيلة | `main` default `#131315`, any colour (suggested: #d9bfb4 #cdb894 #7a262c #131315 #2b2420 #e9e2d0 #4a2f4a #2a4a55 #8f8a80 #f1eee6) |
| `niqab` | F | Hijab with niqab | حجاب مع نقاب | `main` default `#131315`, any colour (suggested: #d9bfb4 #cdb894 #7a262c #131315 #2b2420 #e9e2d0 #4a2f4a #2a4a55 #8f8a80 #f1eee6) |
| `hat_wizard_m` | M | Wizard hat | قبعة ساحر | `main` default `#1f3a7a`, any colour (suggested: #1f3a7a #4a2f4a #131315 #2f4a3a #5a2230 #6b3e75 #3b5f9a #8f8a80)<br>`band` default `#c7a56a`, any colour (suggested: #c7a56a #dcbb78 #c9ccd2 #c9977a #131315 #8b1e2d) |
| `crown_m` | M | Crown | تاج | `metal` default `#dcbb78`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`gem` default `#8b1e2d`, palette only (#8b1e2d #1f3a7a #2e6b5e #6b3e75 #f1eee6) |
| `tricorn_m` | M | Pirate hat | قبعة قرصان | `main` default `#131315`, any colour (suggested: #131315 #3b2a1f #5a2230 #1a2230 #2f4a3a)<br>`band` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a) |
| `hat_wizard_f` | F | Wizard hat | قبعة ساحر | `main` default `#1f3a7a`, any colour (suggested: #1f3a7a #4a2f4a #131315 #2f4a3a #5a2230 #6b3e75 #3b5f9a #8f8a80)<br>`band` default `#c7a56a`, any colour (suggested: #c7a56a #dcbb78 #c9ccd2 #c9977a #131315 #8b1e2d) |
| `crown_f` | F | Crown | تاج | `metal` default `#dcbb78`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a)<br>`gem` default `#8b1e2d`, palette only (#8b1e2d #1f3a7a #2e6b5e #6b3e75 #f1eee6) |
| `tricorn_f` | F | Pirate hat | قبعة قرصان | `main` default `#131315`, any colour (suggested: #131315 #3b2a1f #5a2230 #1a2230 #2f4a3a)<br>`band` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a) |
| `hat_cowboy_trail_m` | M | Weathered trail hat | قبعة رعاة بقر مهترئة | `main` default `#6b5a44`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632)<br>`band` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) |
| `hat_cowboy_flat_m` | M | Flat-top cowboy hat | قبعة رعاة بقر مسطحة | `main` default `#2f2a24`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632 #131315 #e9e2d0)<br>`band` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #c7a56a) |
| `hat_gambler_m` | M | Gambler hat | قبعة المقامر | `main` default `#131315`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230)<br>`band` default `#5a2230`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230 #c7a56a) |
| `cap_patrol_m` | M | Patrol cap | قبعة دورية | `main` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`band` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a) |
| `hat_boonie_m` | M | Boonie hat | قبعة صحراوية | `main` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`band` default `#8c7656`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a) |
| `cap_baseball_m` | M | Baseball cap | كاب | `main` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`band` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368) |
| `beanie_m` | M | Beanie | طاقية صوف | `main` default `#2f3336`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`band` default `#2f3336`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) |
| `hat_cowboy_trail_f` | F | Weathered trail hat | قبعة رعاة بقر مهترئة | `main` default `#6b5a44`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632)<br>`band` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) |
| `hat_cowboy_flat_f` | F | Flat-top cowboy hat | قبعة رعاة بقر مسطحة | `main` default `#2f2a24`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632 #131315 #e9e2d0)<br>`band` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #c7a56a) |
| `hat_gambler_f` | F | Gambler hat | قبعة المقامر | `main` default `#131315`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230)<br>`band` default `#5a2230`, any colour (suggested: #131315 #2b2420 #3b2a1f #1a2230 #30282a #4a2f4a #5a2230 #c7a56a) |
| `cap_patrol_f` | F | Patrol cap | قبعة دورية | `main` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`band` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a) |
| `hat_boonie_f` | F | Boonie hat | قبعة صحراوية | `main` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a)<br>`band` default `#8c7656`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a) |
| `cap_baseball_f` | F | Baseball cap | كاب | `main` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`band` default `#131315`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368) |
| `beanie_f` | F | Beanie | طاقية صوف | `main` default `#2f3336`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`band` default `#2f3336`, any colour (suggested: #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) |
| `ninja_mask` | M | Ninja mask | قناع نينجا | `main` default `#131315`, any colour (suggested: #131315 #1a2230 #2f4a3a #5a2230 #f1eee6 #25252b #4a2f4a) |

### A.13 Accessories, optional (`appearance.accessories[].id`)

| id | place | bodies | English | Arabic | colour slots |
|---|---|---|---|---|---|
| `glasses_rect` | eyes | M, F | Glasses · rectangular | نظارة مستطيلة | `frame` default `#18181b`, palette only (#18181b #c7a56a #b9bcc2 #4a3020) |
| `glasses_round` | eyes | M, F | Glasses · round | نظارة دائرية | `frame` default `#18181b`, palette only (#18181b #c7a56a #b9bcc2 #4a3020) |
| `glasses_aviator` | eyes | M, F | Glasses · aviator | نظارة أفياتور | `frame` default `#18181b`, palette only (#18181b #c7a56a #b9bcc2 #4a3020) |
| `niqab_classic` | face | F | Niqab · everyday | نقاب يومي | `main` default `#131315`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #30282a #4a2f4a #5a2230 #2a4a55 #e9e2d0) |
| `niqab_long` | face | F | Niqab · long drape | نقاب طويل منسدل | `main` default `#131315`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #30282a #4a2f4a #5a2230 #2a4a55 #e9e2d0) |
| `niqab_formal` | face | F | Niqab · layered formal | نقاب رسمي بطبقتين | `main` default `#131315`, any colour (suggested: #131315 #1c1c20 #25252b #2b2420 #1a2230 #30282a #4a2f4a #5a2230 #2a4a55 #e9e2d0)<br>`trim` default `#c7a56a`, palette only (#c7a56a #dcbb78 #c9ccd2 #c9977a #131315 #5a2230) |
| `vest_western` | vest | M, F | Western vest | صديري غربي | `main` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632 #131315)<br>`trim` default `#c9ccd2`, any colour (suggested: #c7a56a #dcbb78 #c9ccd2 #c9977a #131315) |
| `vest_tactical` | vest | M, F | Utility vest | سترة تكتيكية | `main` default `#4a5236`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`trim` default `#3b4030`, any colour (suggested: #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) |
| `plate_carrier` | vest | M, F | Plate carrier | سترة واقية | `main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656)<br>`trim` default `#1d2023`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a) |
| `boots_western` | feet | M, F | Western boots | جزمة رعاة بقر | `main` default `#5a3a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #131315 #8c7656)<br>`trim` default `#2f2a24`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) |
| `boots_combat` | feet | M, F | Combat boots | جزمة عسكرية | `main` default `#17161a`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33)<br>`trim` default `#1d2023`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) |
| `boots_desert` | feet | M, F | Desert boots | جزمة صحراوية | `main` default `#b89870`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656)<br>`trim` default `#5a4632`, any colour (suggested: #6b5a44 #8a7356 #4a3b2e #3b3a34 #7a6a52 #a38c6a #2f2a24 #5a4632) |
| `gloves_leather` | hands | M, F | Leather gloves | قفازات جلدية | `main` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c)<br>`trim` default `#3b2a1f`, any colour (suggested: #3b2a1f #5a3a24 #17161a #6a4a2a #8a5a3c) |
| `gloves_tactical` | hands | M, F | Tactical gloves | قفازات تكتيكية | `main` default `#2f3336`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #c2a27c #b89870 #a88b64 #d4bc94 #8c7656)<br>`trim` default `#1d2023`, any colour (suggested: #2f3336 #3b4045 #1d2023 #4a5055 #5f6368 #2a2e33) |
| `neck_bandana` | neck | M, F | Neckerchief | منديل الرقبة | `main` default `#8c2a2a`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a #131315 #f1eee6 #8b1e2d #1f3a7a #d96a2a #2e6b5e #6b3e75 #d9a441 #5f6368)<br>`trim` default `#8c2a2a`, any colour (suggested: #d9cdb4 #e9e2d0 #8c2a2a #3b5f9a #5a6b4a #f2f0ea #2f3a4a #7a5a3a) |
| `neck_scarf` | neck | M, F | Desert scarf | وشاح صحراوي | `main` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656 #4a5236 #5a6040 #3b4030 #6b6a4a #2f3328 #4a4a3a #131315 #e9e2d0)<br>`trim` default `#c2a27c`, any colour (suggested: #c2a27c #b89870 #a88b64 #d4bc94 #8c7656) |

Two accessories with the same "place" cannot be worn together.

### A.14 Default appearances

What the catalog uses for a new character (`defaults.M`, `defaults.F`), in the canonical form the app stores:

`defaults.M`

```json
{"body":"m_average","face":{"head_width":0,"face_length":0,"head_depth":0,"face_oval":0,"face_round":0,"face_square":0,"face_rectangular":0,"face_heart":0,"face_diamond":0,"face_fullness":0,"face_age":0,"forehead_height":0,"jaw_width":0,"jaw_angle":0,"chin_length":0,"chin_forward":0,"chin_pointed":0,"cheek_fullness":0,"cheekbones":0,"brow_height":0,"brow_tilt":0,"brow_depth":0,"eye_size":0,"eye_spacing":0,"eye_height":0,"eye_tilt":0,"eye_openness":0,"eye_inner_corner":0,"eye_depth":0,"eye_bags":0,"nose_width":0,"nose_length":0,"nose_projection":0,"nose_bridge":0,"nose_tip":0,"nostril_width":0,"mouth_width":0,"mouth_height":0,"lip_upper":0,"lip_lower":0,"lip_height":0,"mouth_corners":0,"cupids_bow":0,"ear_size":0,"ear_angle":0,"beard_length":0,"mustache_size":0},"skin":"skin_04","eyes":{"color":"eye_brown"},"brows":{"style":"brow_natural","color":"hc_soft_black"},"hair":{"style":"m_short","color":"hc_soft_black"},"clothing":{"outfit":{"id":"suit_notch","colors":{"main":"#1c1c20","shirt":"#f2f0ea","tie":"#8c2a2a"}}},"accessories":[]}
```

`defaults.F`

```json
{"body":"f_average","face":{"head_width":0,"face_length":0,"head_depth":0,"face_oval":0,"face_round":0,"face_square":0,"face_rectangular":0,"face_heart":0,"face_diamond":0,"face_fullness":0,"face_age":0,"forehead_height":0,"jaw_width":0,"jaw_angle":0,"chin_length":0,"chin_forward":0,"chin_pointed":0,"cheek_fullness":0,"cheekbones":0,"brow_height":0,"brow_tilt":0,"brow_depth":0,"eye_size":0,"eye_spacing":0,"eye_height":0,"eye_tilt":0,"eye_openness":0,"eye_inner_corner":0,"eye_depth":0,"eye_bags":0,"nose_width":0,"nose_length":0,"nose_projection":0,"nose_bridge":0,"nose_tip":0,"nostril_width":0,"mouth_width":0,"mouth_height":0,"lip_upper":0,"lip_lower":0,"lip_height":0,"mouth_corners":0,"cupids_bow":0,"ear_size":0,"ear_angle":0,"beard_length":0,"mustache_size":0},"skin":"skin_04","eyes":{"color":"eye_brown"},"brows":{"style":"brow_soft","color":"hc_dark_brown"},"hair":{"style":"f_long","color":"hc_dark_brown"},"clothing":{"outfit":{"id":"abaya","colors":{"main":"#131315","trim":"#c7a56a"}},"headwear":{"id":"hijab","colors":{"main":"#d9bfb4"}}},"accessories":[]}
```

### A.15 Fixture records (`fixtures/`)

Every file was run through the app's validator when this section was generated; `fixtures/index.json` has the same list with the exact messages (English and Arabic) and, for the repaired cases, the record as the app stores it. All identities are fictional and every fixture envelope carries `"fixture": true`.

| file | the app | codes | what it shows |
|---|---|---|---|
| [`valid_single.json`](fixtures/valid_single.json) | accepted |  | One profile in the envelope: what GET …/avatars/{twitchUserId} returns. |
| [`valid_single_bare.json`](fixtures/valid_single_bare.json) | accepted |  | A bare record (no envelope). The app reads it; the service always uses the envelope. |
| [`valid_batch.json`](fixtures/valid_batch.json) | accepted |  | A batch: what one page of GET …/avatars returns (with "next": null on the last page) and what a portable export file is. |
| [`valid_minimal.json`](fixtures/valid_minimal.json) | accepted |  | Optional parts left out: defaults fill the face morphs and colours. The app stores the full, canonical record. |
| [`warn_clamped_morph.json`](fixtures/warn_clamped_morph.json) | accepted with warnings | `clamped` | A face morph outside its range is clamped (head_width: 5 → 1). |
| [`warn_unknown_fields.json`](fixtures/warn_unknown_fields.json) | accepted with warnings | `unknown-field` | Fields outside the contract are dropped, never stored. |
| [`warn_unknown_morph.json`](fixtures/warn_unknown_morph.json) | accepted with warnings | `unknown-morph` | A morph name the catalog does not have is dropped. |
| [`warn_palette_only_colour.json`](fixtures/warn_palette_only_colour.json) | accepted with warnings | `color-snapped` | A colour outside a palette-only slot (thobe_bisht.trim) is replaced by the nearest palette colour. |
| [`warn_headwear_not_allowed.json`](fixtures/warn_headwear_not_allowed.json) | accepted with warnings | `headwear-not-allowed` | Headwear the outfit does not allow (hat_wizard_m with thobe) is left out, as the Program would. |
| [`invalid_user_id_number.json`](fixtures/invalid_user_id_number.json) | rejected | `user-id-type` | twitchUserId must be a JSON string. |
| [`invalid_user_id_login.json`](fixtures/invalid_user_id_login.json) | rejected | `user-id` | A login is not an identity: twitchUserId must be the numeric Twitch user id. |
| [`invalid_unknown_outfit.json`](fixtures/invalid_unknown_outfit.json) | rejected | `unknown-id` | An id that is not in the catalog. |
| [`invalid_asset_path.json`](fixtures/invalid_asset_path.json) | rejected | `unsafe-id` | Paths, URLs and free text are never accepted where a catalog id is expected. |
| [`invalid_asset_url.json`](fixtures/invalid_asset_url.json) | rejected | `unsafe-id` | A URL is not a catalog id. |
| [`invalid_incompatible_hair.json`](fixtures/invalid_incompatible_hair.json) | rejected | `incompatible` | A catalog id that is not available for the chosen body (f_long on m_average). |
| [`invalid_colour.json`](fixtures/invalid_colour.json) | rejected | `color` | A colour must be "#rrggbb". |
| [`invalid_revision.json`](fixtures/invalid_revision.json) | rejected | `revision` | revision is a whole number from 1 upward. |
| [`invalid_schema_version.json`](fixtures/invalid_schema_version.json) | rejected | `schema-version` | Only schemaVersion 1 is read. |
| [`invalid_wrong_show.json`](fixtures/invalid_wrong_show.json) | rejected | `show-mismatch` | A record of another show inside this show's envelope. |
| [`invalid_missing_hair.json`](fixtures/invalid_missing_hair.json) | rejected | `missing` | A required part is missing. |
| [`invalid_morph_type.json`](fixtures/invalid_morph_type.json) | rejected | `number` | A morph value must be a JSON number. |
| [`invalid_too_many_accessories.json`](fixtures/invalid_too_many_accessories.json) | rejected | `accessory-conflict` | More accessories than the catalog allows (maximum 6), or two in the same place. |
| [`invalid_mixed_batch.json`](fixtures/invalid_mixed_batch.json) | 2 accepted, 1 rejected | `unknown-id` | A batch is judged profile by profile: the valid ones are stored, the invalid one is reported. |
| [`invalid_envelope_format.json`](fixtures/invalid_envelope_format.json) | file refused | `format` | The whole file is refused when "format" is not "awards-avatars". |
| [`invalid_envelope_schema_version.json`](fixtures/invalid_envelope_schema_version.json) | file refused | `schema-version` | The whole file is refused for an envelope schemaVersion the app does not read. |

<!-- END GENERATED -->
