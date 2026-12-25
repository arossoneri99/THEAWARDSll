# The Awards II — answers and voices contract (website ⇄ show application)

«أسئلة الحفل»: the hosts write and order questions on the website; a member signed in with Twitch picks a voice,
answers some of them in text and may record their own voice. The show application pulls the questions, the answer
sheets and the recordings, makes the audio on the show PC and plays it in the interviews and on stage.

This document is the agreement between the two sides, next to [`AVATAR_CONTRACT.md`](AVATAR_CONTRACT.md) (which it
does not change, except for the one write route of section 7). The text rules live in **one file**,
[`src/shared/answersSchema.js`](src/shared/answersSchema.js): the website is its source, the application keeps a
verbatim copy at `src/shared/answersSchema.js`. When the two disagree with this document, the file is right.

Nothing here carries a roster, a nomination or a result. The website does not know who is nominated or who won.

| Section | |
|---|---|
| 1 | Words and identity |
| 2 | The catalog: ordered questions, voices, settings |
| 3 | The answer sheet (the record) and its tombstone |
| 4 | The envelope `awards-answers` and the export file |
| 5 | Text rules |
| 6 | Recording rules |
| 7 | The API: routes, token scopes, errors, load |
| 8 | Revisions, withdrawal, hiding, locking |
| 9 | What the application does with it (and must not do) |
| 10 | The member and organiser side of the website (for reference) |

---

## 1. Words and identity

* **Member** — a viewer signed in with Twitch. The identity is `twitchUserId` (Twitch's numeric id as a JSON
  **string**), exactly as in `AVATAR_CONTRACT.md` section 2. `twitchLogin` is a label, never an identity: the
  application may use it to *propose* a link to a nominee and nothing more.
* **Question** — written by the hosts. `kind` is `interview` (asked by iisherloock on the red carpet) or `winner`
  (for nominees; generic, never per award). At most one `winner` question carries `stage: true`: its answer is the
  acceptance word played on stage after the reveal.
* **Sheet** — one member's answers for one show: the chosen voice and one answer per question they chose to answer.
  One sheet per (`showId`, `twitchUserId`). `showId` is **`awards2`**.
* **Saving is publishing.** There is no draft and no approval queue. A member may change the sheet until the hosts
  lock it. An organiser can hide a single answer; a hidden answer is simply not in the sheet the application reads.
* **Matching is by `questionId`**, never by understanding text. The hosts' order is the catalog's order; the
  application walks a guest's answers in that order (`orderedAnswers(catalog, sheet)` in `answersSchema.js` is the
  reference).

## 2. The catalog

`GET {base}/v1/shows/{showId}/answers/catalog` returns one document:

```json
{
  "format": "awards-answers-catalog",
  "schemaVersion": 1,
  "showId": "awards2",
  "updatedAt": "2026-12-21T09:00:00Z",
  "questions": [
    { "id": "q_k3x9a1mz0p", "kind": "interview", "stage": false, "text": "…", "hint": "", "maxChars": 220,
      "allowRecording": true, "position": 1, "status": "open", "rev": 1, "updatedAt": "2026-12-21T09:00:00Z" }
  ],
  "voices": [
    { "voiceId": "<ElevenLabs voice id>", "name": "…", "gender": "m", "note": "", "position": 1, "enabled": true,
      "sample": { "sha256": "<64 hex>", "bytes": 51234, "mime": "audio/mpeg" }, "updatedAt": "2026-12-21T09:00:00Z" }
  ],
  "settings": { "locked": false, "deadline": null, "recordingsEnabled": true }
}
```

**Questions**

| Field | Rule |
|---|---|
| `id` | `q_` + 4…24 lower-case letters / digits (`QUESTION_ID_RE`). Made by the website, never re-used, never changes. |
| `kind` | `interview` \| `winner` |
| `stage` | `true` on at most one question, and only on a `winner` question |
| `text` | the question in Arabic, cleaned by the text rules, 1…200 characters |
| `hint` | optional help line for the member, 0…200 characters (`""` when none) |
| `maxChars` | the answer limit of this question, a whole number 20…400 (default 220) |
| `allowRecording` | whether a member may record their own voice for it |
| `position` | 1…n inside its `kind` — **the hosts' order** |
| `status` | `open` (members answer) or `closed` (answers stay, no more edits). `draft` and `archived` questions never leave the website. |
| `rev` | starts at 1, +1 every time `text` changes |
| `updatedAt` | when the hosts last changed it |

* The list is ordered: all `interview` questions by `position`, then all `winner` questions by `position`
  (`compareQuestions`).
* A question that disappears from the catalog (archived, or back to draft) takes its answers off the air: an answer
  whose `questionId` is not in the catalog is ignored. The sheets themselves do not change when the hosts edit,
  reorder, close or archive questions — only the catalog does.

**Voices** — the voices a member may pick. The table starts empty; the application fills it (section 7.5), an
organiser can also add one by hand.

| Field | Rule |
|---|---|
| `voiceId` | the ElevenLabs voice id, 8…64 letters / digits (`VOICE_ID_RE`). Not a secret. |
| `name` | what the member sees, 1…40 characters |
| `gender` | `m` \| `f` \| `n` \| `null` (a label for the page, nothing else) |
| `note` | optional second line, 0…120 characters |
| `position` | order on the page |
| `enabled` | `false`: kept in the list but not offered to members. The catalog carries disabled voices too, so the application can manage them. |
| `sample` | `null`, or the reference of the sample the page plays: `sha256`, `bytes`, `mime` |

**Settings**

| Field | Rule |
|---|---|
| `locked` | `true`: the hosts closed the sheets. No member can change anything (deleting their data still works). |
| `deadline` | `null` or an ISO-8601 time: from that moment the sheets are locked by themselves (`isLocked(settings)`) |
| `recordingsEnabled` | `false`: own-voice recording is switched off for everybody (existing recordings stay) |

`updatedAt` of the catalog is the latest change of anything in it (`null` before anything was set up). The body is
the same for the same content, and the `ETag` changes exactly when the body does.

## 3. The answer sheet

```json
{
  "schemaVersion": 1,
  "showId": "awards2",
  "twitchUserId": "123456789",
  "twitchLogin": "viewer_07",
  "revision": 4,
  "updatedAt": "2026-12-21T10:00:00Z",
  "voiceId": "<voice id>",
  "answers": [
    { "questionId": "q_k3x9a1mz0p", "questionRev": 1, "text": "…", "updatedAt": "2026-12-21T10:00:00Z",
      "recording": { "sha256": "<64 hex>", "bytes": 123456, "mime": "audio/webm", "durationMs": 14200 } }
  ]
}
```

| Field | Rule |
|---|---|
| `schemaVersion` | `1` |
| `showId`, `twitchUserId`, `twitchLogin` | as in the avatar record. `twitchLogin` is the login at the time of the last save. |
| `revision` | whole number from 1, **+1 on every change of the sheet** (section 8) |
| `updatedAt` | server time of that change, ISO-8601 UTC, whole seconds |
| `voiceId` | the voice the member picked, or `null` (no choice: the application uses its default voice). It may name a voice that has since been disabled or removed: the application then falls back to its default. |
| `answers` | 0…200 answers, **sorted by `questionId`** (not by the hosts' order: the order lives in the catalog) |
| `answers[].questionId` | the question it answers |
| `answers[].questionRev` | the question's `rev` the member was looking at when they last wrote, recorded or confirmed this answer. Lower than the catalog's `rev` ⇒ "the question changed after this answer" |
| `answers[].text` | the typed answer after the text rules, 0…`maxChars` characters, one line. `""` when the member only recorded. |
| `answers[].updatedAt` | when this answer's text or recording last changed |
| `answers[].recording` | present only when the member saved an own-voice recording for this question (section 6). The bytes are fetched separately (7.4). |

* Key order is fixed and the text is canonical: `JSON.stringify(validateSheet(sheet).sheet)` is byte for byte the
  text the website stores and serves (API and export file alike).
* An answer always has a text, a recording, or both. An answer the member cleared is not in the list.
* A sheet exists only after the member ticked the one-time consent on the page (that their answers and recording
  may be played on the stream, and that the typed text is sent to ElevenLabs to make the audio).
* A sheet may be **empty** (`"answers": []`): the member removed everything, or everything is hidden. It stays an
  ordinary sheet.

**The tombstone.** When a member deletes their data, the sheet is replaced by:

```json
{ "schemaVersion": 1, "showId": "awards2", "twitchUserId": "123456789", "twitchLogin": "", "revision": 5,
  "updatedAt": "2026-12-22T08:00:00Z", "withdrawn": true, "voiceId": null, "answers": [] }
```

It keeps the numeric id and the revision counter — no login, no voice, no text, no recording — so that the removal
reaches the application and a later sheet can never re-use an old revision. If the member comes back and saves again,
the sheet continues at the next revision without `withdrawn`.

## 4. The envelope and the export file

```json
{ "format": "awards-answers", "schemaVersion": 1, "showId": "awards2", "exportedAt": "2026-12-21T10:05:00Z",
  "sheets": [ { "…one sheet…": "…" } ], "next": null }
```

| Field | Rule |
|---|---|
| `format` | exactly `"awards-answers"` |
| `schemaVersion` | `1` |
| `showId` | the show every sheet in `sheets` belongs to |
| `exportedAt` | server time when the response / file was produced |
| `sheets` | 0…5000 sheets, tombstones included |
| `next` | opaque cursor of the next page, or `null`. Always `null` in a file and for a single sheet. |
| `catalog` | **only in the export file**: the catalog document of section 2 |
| `fixture` | optional, `true` only for test data (then non-numeric ids such as `sim-sim_001` are accepted). Never on production data. |

* The single-sheet route returns this envelope with one sheet; the batch route one page; the **export file** (the
  organisers' page → «تنزيل ملف الإجابات») is the same envelope with every sheet, `"next": null` and `"catalog"`.
* API and file carry byte-for-byte the same sheets for the same revision.
* **Limitation of the file:** it carries the text and the recording *references*, not the audio. Own-voice
  recordings can only be fetched through the API (7.4).

## 5. Text rules

Implemented once, in `answersSchema.js` (`cleanText`, `hasLink`, `checkText`); the website's server and page and the
application all call that file.

1. **NFC.** The text is normalised to Unicode NFC.
2. **Invisible characters are removed:** control characters (C0 except tab / line feed / carriage return, DEL, C1),
   the bidirectional controls — embeddings and overrides U+202A…U+202E, isolates U+2066…U+2069, the marks U+200E,
   U+200F and U+061C — zero-width space U+200B, word joiner and the other format characters U+2060…U+206F, soft
   hyphen, BOM, the private-use area, tag characters, and unpaired surrogates. ZWNJ (U+200C) and ZWJ (U+200D) stay.
3. **White space is folded:** every run of white space, line breaks and tabs included, becomes one space; nothing
   leads or trails. An answer is one line.
4. **Links are refused** — the save fails, nothing is cut out: `scheme://`, `www.`, a name ending in a common
   domain ending (`name.com`, `twitch.tv/x`, an e-mail address), a dotted IPv4 address. Ordinary dotted words
   («Mr.Beast», «3.5») pass.
5. **Length** is counted in Unicode code points after 1–3 and must not exceed the question's `maxChars`; no
   question may set more than **400**.

Emoji and Latin text are kept as typed. The rules make a text safe to store and show; they do **not** judge its
content. That is what «إخفاء» on the website, the lock, and the operator reading the text before anything plays are
for.

## 6. Recording rules

| Rule | Value |
|---|---|
| Who | the member, for an `open` question with `allowRecording`, while `recordingsEnabled` and not locked |
| How many | one per question; a new upload replaces the old one |
| Container | `audio/webm`, `audio/ogg` or `audio/mp4` — the `Content-Type` must be one of them **and** the first bytes must say the same (`sniffAudio`) |
| Size | 2 KB … 400 KB |
| Length | the page records at most 30 s at 32 kbit/s; a claimed `durationMs` above 31 500 is refused |
| `durationMs` | **the page's own measurement, not verified by the server** (it may be `null`). The application must measure the file itself. |
| `sha256`, `bytes` | of the stored bytes, computed by the server |
| Storage | Workers KV (binding `MEDIA`), the reference in D1 |
| All recordings of a show | at most 400 MB |
| Uploads per day | 12 per member, 800 for everybody (KV's free plan allows 1 000 writes a day). Past that the upload answers `429` / `503`; the typed answer still saves. |

The website only **stores** a recording. Whether it is ever played is decided in the application: a member's
recording goes on air only after a host listened to it there (`afterListen`); until then the typed answer is spoken
with the generated voice.

## 7. The API

Base URL and transport as in `AVATAR_CONTRACT.md` section 5: `https://<host>/api`, HTTPS only,
`Authorization: Bearer <token>` on every request, never in a URL, no redirects.

### 7.1 Tokens and scopes

A token carries one or more **scopes**:

| Scope | Allows |
|---|---|
| `avatars` | the two avatar routes of `AVATAR_CONTRACT.md` (every token made before this feature has exactly this scope) |
| `answers` | 7.2, 7.3, 7.4 — read only |
| `voices:write` | 7.5 — the one write exception |

The show uses **two tokens**: the existing avatar token (`avatars`, used on every `!join`), and a second one with
`answers voices:write` for the answers panel. They are created on the organisers' page; a token is shown once.

* No / unknown token → `401`. A token of another show → `403` `forbidden`. A token without the scope the route
  needs → `403` `insufficient_scope` (`WWW-Authenticate: Bearer …, error="insufficient_scope", scope="<needed>"`).
  The application stops at once on any of them.

### 7.2 `GET {base}/v1/shows/{showId}/answers/catalog` — scope `answers`

* `200` → the catalog document of section 2. Strong `ETag`; `If-None-Match` → `304`. `Cache-Control: private, no-cache`.

### 7.3 Sheets — scope `answers`

**`GET {base}/v1/shows/{showId}/answers?limit=&cursor=&since=`** — all sheets, paginated.

| Parameter | Rule |
|---|---|
| `limit` | 1…200, default 50 |
| `cursor` | the `next` of the previous page, unchanged (opaque, at most 512 characters) |
| `since` | optional ISO-8601 time: only sheets with `updatedAt >= since` (inclusive) |

* `200` → the envelope. Order is stable: by `updatedAt`, then `twitchUserId`. **Tombstones are part of the feed.**
* A page never exceeds about 1 MB, so it may hold **fewer than `limit` sheets**: only `"next": null` means the end.
* `exportedAt` of the first page is what to send as `since` next time (same clock and grain as `updatedAt`). Move
  that mark only after a complete run.
* `Cache-Control: private, no-store`.

**`GET {base}/v1/shows/{showId}/answers/{twitchUserId}`** — one sheet.

* `200` → the envelope with exactly that member's sheet — **also when it is a tombstone**. `ETag` / `304` as for the
  catalog.
* `404` → this member never saved a sheet for this show (also for an unknown show).

### 7.4 `GET {base}/v1/shows/{showId}/recordings/{twitchUserId}/{questionId}` — scope `answers`

* `200` → the bytes of the recording. `Content-Type` is the stored container (`audio/webm` \| `audio/ogg` \|
  `audio/mp4`), `Content-Length` the stored size, `ETag: "<sha256>"`. `If-None-Match` → `304`.
* `404` → no recording there (never made, removed, hidden by an organiser, or the member withdrew).
* The application verifies `sha256` and `bytes` against the sheet before using the file. A mismatch can happen for a
  moment while the member replaces a recording: fetch the sheet again.
* Response headers on every audio response of the site: `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`.
  A `Range: bytes=a-b` request gets `206` (browsers ask for it); the application should ask for the whole file.

### 7.5 Voices — scope `voices:write` (the one write exception)

`AVATAR_CONTRACT.md` says the application never writes to the website. This is the single exception, by the owner's
decision: the application resolves a voice link, checks the voice works on the account, makes an Arabic sample and
publishes the voice so members can pick it. Nothing else is writable with any token.

| Route | Body | Answer |
|---|---|---|
| `PUT {base}/v1/shows/{showId}/voices/{voiceId}` | JSON `{ "name": "…", "gender": "m"\|"f"\|"n"\|null, "note": "…", "enabled": true, "position": 3 }` — `name` is required; the rest is optional (`enabled` defaults to `true` for a new voice and to its current value otherwise; `position` to the end of the list / its current place) | `201` (new) or `200` → `{ "voice": { …as in the catalog… } }` |
| `PUT {base}/v1/shows/{showId}/voices/{voiceId}/sample` | the raw audio bytes; `Content-Type` one of `audio/mpeg`, `audio/mp4`, `audio/ogg`, `audio/webm`, `audio/wav`, confirmed by the first bytes; 1 KB … 1 MB | `200` → `{ "voice": {…} }`; `404` when the voice does not exist yet |
| `DELETE {base}/v1/shows/{showId}/voices/{voiceId}/sample` | — | `204` |
| `DELETE {base}/v1/shows/{showId}/voices/{voiceId}` | — | `204` (also when it was not there). Sheets that picked it keep the id; the application falls back to its default voice. |

* `name` and `note` go through the text rules (cleaned; a link is refused). At most 24 voices (`409` `too_many_voices`).
* The page plays a sample from `GET https://<host>/pub/voices/{voiceId}/sample` (public, no token, only for an
  enabled voice). The site's Content-Security-Policy allows media from its own origin only, so a sample must be
  pushed here: an ElevenLabs `preview_url` cannot be played on the page.

### 7.6 Errors

Body of every error: `{ "error": { "code": "<machine_code>", "message": "<for humans>" } }`.

| Status | `code` | When |
|---|---|---|
| `400` | `bad_limit`, `bad_cursor`, `bad_since`, `bad_request` | a parameter or an id in the path is not valid |
| `401` | `unauthorized` | token missing or wrong |
| `403` | `forbidden`, `insufficient_scope` | another show's token; the token lacks the scope |
| `404` | `not_found` | no such sheet / recording / voice / show / route |
| `405` | `method` | the route does not take this method |
| `409` | `too_many_voices` | the voice list is full |
| `413` | `too_large` | body larger than allowed |
| `415` | `content_type` | not JSON where JSON is expected; not an allowed audio type |
| `422` | `invalid_voice`, `bad_audio`, `too_short` | the voice fields break the rules; the bytes are not the declared audio type; under the minimum size |
| `429` | — | rate limit, with `Retry-After` (seconds) |
| `503` | `storage_busy` | the media store refused the write (daily limit); try again later |
| `5xx` | `internal` | the website is in trouble: retry with back-off, then give up |

No failure ever removes something the application already has.

### 7.7 Load to expect from the application

* Catalog: one small request before each pull (use `If-None-Match`).
* Sheets: one pass over the batch route before doors (`limit=100`, pages one after another), again with `since`
  while members still edit; at most one single-sheet request per joining member per minute during the show.
* Recordings: one download per new `sha256`, at most 2 in flight. KV's free plan allows 100 000 reads a day; a full
  pull of 150 members is a few hundred.

## 8. Revisions, withdrawal, hiding, locking

* `revision` goes up by one on **every** change of the sheet the application can see: a text, the voice, a
  recording added / replaced / removed, a re-confirmed `questionRev`, the login, an organiser hiding or showing an
  answer, the withdrawal, and the return after a withdrawal. Saving the same content again keeps the revision.
* The application keeps, per member, the highest revision it has seen — the same table as `AVATAR_CONTRACT.md`
  section 6 (higher replaces, equal is nothing, lower is ignored, invalid is rejected and the cached sheet stays).
* **Withdrawal** ("delete my data" on the website): the sheet becomes a tombstone with the next revision, the
  recordings are deleted from the store, their route answers `404`. At its next sync the application must remove
  the member's cached sheet, the downloaded recordings and every audio file it generated from that sheet.
  (An avatar keeps its last look when a profile disappears; an answer must not.)
* **Hiding:** an organiser can hide one answer on the website. The sheet is saved again without that answer (next
  revision), and its recording route answers `404`. Showing it again is one more revision.
* **Locking:** `settings.locked` or a passed `deadline` stops every member change. The hosts lock the sheets before
  the audio is generated, so that no edit is paid for twice. A lock changes the catalog, not the sheets.
* **Questions changing:** rewording a question raises its `rev`; the answers keep their `questionRev`, which is how
  "the question changed after this answer" is known. Reordering, closing, archiving never touch a sheet.

## 9. What the application does with it

* Pulls the catalog and the sheets with the `answers` token, caches them per `twitchUserId`, downloads recordings by
  `sha256`.
* Sends to ElevenLabs **only** the answer text (plus a voice id, a model id and voice settings) at the owner's press
  of «توليد». Never a Twitch id or login, a question id, an award, a show id, a recording, or anything about results.
* Plays, in this order of preference: the member's own recording once a host has listened to it → the generated
  file → the local Windows voice → the text for iisherloock to read.
* Applies a nominee's `winner` answers to every award they are nominated in; shows `winner` items only after that
  award's reveal. The website cannot help with either: it holds no roster and no result.
* Writes nothing to the website except the voice list (7.5).

## 10. The website's own side (for reference; not used by the application)

Session routes (Twitch sign-in cookie, same-origin for every write):

| Route | Purpose |
|---|---|
| `GET /me/answers` | the open / closed questions in order, the enabled voices, the limits, the lock state, and — signed in — the member's own sheet (hidden answers marked) |
| `PUT /me/answers` | whole-sheet save: `{ "consent": true, "voiceId": "…"\|null, "answers": [ { "questionId", "text", "questionRev" } ] }`. `422` `consent_required` / `invalid_answers` (with `errors[]`, each `{ questionId, code, en, ar }`) / `unknown_voice`; `423` `locked` |
| `PUT /me/answers/{questionId}/recording` | raw audio body, `Content-Type` of section 6, optional header `X-Duration-Ms`. `409` `consent_required`, `403` `recordings_off`, `413`, `415`, `422`, `423`, `429`, `503`, `507` `storage_full` |
| `GET` / `DELETE /me/answers/{questionId}/recording` | listen to / remove one's own recording |
| `DELETE /me` | "delete my data": the avatar as before, plus the tombstone and the recordings |
| `GET /pub/voices/{voiceId}/sample` | the sample of an enabled voice (public) |
| `/admin/api/questions…`, `/admin/api/voices…`, `/admin/api/answers…`, `/admin/api/settings` | the organisers' page: write and **order** the questions, manage voices, see counts, hide / listen, lock, export |
| `POST /admin/api/voices/{voiceId}/sample/eleven` | the organisers' page: take the preview clip ElevenLabs itself publishes for the voice as its sample. Body `{ key? }`: the organiser's ElevenLabs key, used for this request only (the page keeps it in the organiser's browser; the secret `ELEVEN_API_KEY` stands in when there is no body key). The site sends ElevenLabs the key and the voice id, nothing else; it generates no speech. The key is never stored, logged or returned. The Arabic preview is preferred (`arabic: true` in the answer) |
| `POST /admin/api/voices/{voiceId}/try` | «تجربة الصوت» on the organisers' page: one sentence said by one voice, performances included (§11). Body `{ text, model?, key? }`; `model` is one of `AUDIO_TAG_MODELS` (default the first). The text passes the text rules of §5, its tags are rewritten by `toEleven`, and it is sent to ElevenLabs' `POST /v1/text-to-speech/{voiceId}` as `{ text, model_id }`. The answer is the MP3 itself (`Cache-Control: private, no-store`; `X-Sent-Text`: the exact text sent, URL-encoded; `X-Audio-Model`). Nothing is stored. The key is handled as in the row above. Every call spends the organiser's ElevenLabs credits |
| `PUT /admin/api/settings` `{ tagsEnabled }` | shows or hides the «الأداء الصوتي» button beside members' answer fields (default: hidden). `GET /me/answers` carries `tagsEnabled`; the application's catalog does not |

Pages: `/answers` (members) and `/admin-questions` (organisers). The microphone is allowed on `/answers` only
(`Permissions-Policy: microphone=(self)` there, `microphone=()` everywhere else).

## 11. Performances — «الأداء الصوتي» (ElevenLabs audio tags)

A text may carry performances in square brackets: `يا معاذ، [ضحكة] للحين ما فتحت الظرف؟`. They are stored **as written
in Arabic, inside the text** — the sheet, the catalog and the envelope do not change shape, and a tag counts toward
`maxChars` like any other characters. The rules live in one file, `src/shared/audioTags.js` (pure, no imports; the
application copies it verbatim, as it does `answersSchema.js`):

| Written (any of) | Stored / shown | Sent to ElevenLabs | Heard |
|---|---|---|---|
| `[ضحكة]` `[ضحك]` `[laughs]` `[laugh]` `[laughing]` | `[ضحكة]` | `[laughs]` | a laugh in the speaker's own voice at that point, then the sentence goes on |
| `[بهمس]` `[همس]` `[whispers]` `[whisper]` | `[بهمس]` | `[whispers]` | what follows is whispered |
| `[بهدوء]` `[هدوء]` `[calm]` `[calmly]` | `[بهدوء]` | `[calm]` | what follows is said in a calm tone, clearly |

- **Near misses are recognised:** one typing slip in a short name, two in a name of six letters or more, two
  neighbouring letters swapped counting as one; a wrong bracket on either side (`[laguth[`) when the inside is a known
  tag. So `[laguth[` is «ضحكة».
- **A properly bracketed piece that is no known tag** (`[موسيقى]`) is "unknown": the page warns, `toEleven` takes it
  out, nothing speaks it.
- `toEleven(text)` → `{ text, used, unknown }` is what goes to a model that follows audio tags
  (`AUDIO_TAG_MODELS`: `eleven_v4`, then `eleven_v3`). `stripTags(text)` is the words only.

**What the application must do** with a text that may carry tags:

1. Generating speech with a model of `AUDIO_TAG_MODELS`: send `toEleven(text).text`.
2. Generating with any other model, or with the Windows voice: send `stripTags(text)` — otherwise the word «ضحكة»
   itself is read aloud.
3. Captions, the operator's list, lip sync text: `stripTags(text)`.
4. A member's own recording is not affected: tags concern generated speech only.

Until the application does this, leave `tagsEnabled` off: organisers can still hear any sentence with its
performances through «تجربة الصوت».

`[calm]` is a free direction: ElevenLabs' documentation (read 2026-12-25) lists `[laughs]` and `[whispers]` among its
examples and says similar delivery directions work, but does not list `[calm]` by name. How far a `[whispers]` or
`[calm]` reaches into the following text is the model's own decision.
