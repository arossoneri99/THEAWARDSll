# The Awards II — seat choice contract (website ⇄ show application)

«اختر مقعدك»: a member signed in with Twitch picks **one exact seat** of the hall on the website. On show night, when
that member types `!join`, the show application seats them there — or, when the seat is no longer free in the hall, in
the nearest free one.

This document is the agreement between the two sides, next to [`AVATAR_CONTRACT.md`](AVATAR_CONTRACT.md) and
[`VOICE_CONTRACT.md`](VOICE_CONTRACT.md) (it changes neither, except that the token scope list gains `seats`). The
hall itself — which seats exist and where they are — lives in **one generated file**,
[`src/shared/seatPlanPublic.js`](src/shared/seatPlanPublic.js): the show application generates it
(`tools/v4/make_seats.mjs`) and keeps the same bytes at `src/shared/seatPlanPublic.js`. When the two disagree with
this document, the file is right.

Nothing here carries a roster, a nomination or a result. The website does not know who is nominated: an organiser
blocks seats by hand (section 4), and the application never writes to the website for this feature.

| Section | |
|---|---|
| 1 | Words and identity |
| 2 | The seat plan |
| 3 | The member's side: `/me/seat` |
| 4 | The organisers' side: `/admin/api/seats…` |
| 5 | The API the application reads: `GET /api/v1/shows/{showId}/seats` |
| 6 | Rules: first come, one seat, blocks, the lock, deletion |
| 7 | What the application does with it (and must not do) |
| 8 | Privacy |

---

## 1. Words and identity

* **Member** — a viewer signed in with Twitch. The identity is `twitchUserId` (Twitch's numeric id as a JSON
  **string**), exactly as in `AVATAR_CONTRACT.md` section 2. A login is a label, never an identity.
* **Seat** — one of the 150 seats of the plan, named by its id: `<section><row>-<number>`, for example `A2-4` =
  «القسم A · الصف 2 · المقعد 4». Ids never change.
* **Booking** — one member's choice for one show: (`showId`, `seatId`, `twitchUserId`, time). `showId` is
  **`awards2`**. At most one booking per seat and at most one per member.
* **Block** — a seat an organiser took out of the choice, with a reason: `nominee`, `vip` or `closed`. A blocked
  seat cannot be booked. Members never learn the reason.
* **A booking is a wish, not a ticket.** It does not mean the member attends, is nominated or has won; nobody is
  seated before they type `!join` on the night; and the hall's own reservations (set by the show's operator in the
  application) always come first.

## 2. The seat plan

`src/shared/seatPlanPublic.js` exports one constant:

```js
export const SEAT_PLAN_PUBLIC = {
  "version": 4,
  "sections": [ { "id": "A", "label": "القسم A", "level": "orchestra" }, … ],
  "seats": [ { "id": "A1-1", "section": "A", "row": 1, "number": 1, "x": -1.423, "z": 4.105 }, … ]
};
```

| Field | Rule |
|---|---|
| `version` | the version of the application's seat plan the file was generated from (today `4`) |
| `sections[].id` | `A`…`F` |
| `sections[].label` | the Arabic name the application shows («القسم A») |
| `sections[].level` | `orchestra` (A, B: the floor, 30 seats each) · `tier` (C, D: the raised sides, 15 each) · `balcony` (E, F: upstairs, 30 each) |
| `seats[].id` | the seat id; `section`, `row`, `number` are its parts |
| `seats[].x`, `seats[].z` | the seat's place on the floor in metres. The stage is at **negative z**, the audience at positive z; `x = 0` is the centre aisle. The balcony hangs over the back rows, so a map draws it on its own strip. |

It holds nothing else: no camera rank, no route, no height, no name. The website draws its map from it and refuses
every seat id that is not in it. Both sides must run the **same file**: the application's test compares the two
copies byte for byte.

## 3. The member's side

Session routes (the Twitch sign-in cookie; every write must come from the site itself — `Origin` is checked).

**The map document** — the answer of all three routes:

```json
{ "showId": "awards2", "planVersion": 4, "rev": 17, "locked": false,
  "mine": "A2-4", "taken": ["A1-1", "B3-2"], "blocked": ["A1-2", "A1-3"] }
```

| Field | Rule |
|---|---|
| `rev` | the change counter of the show's seats (section 6) |
| `locked` | `true`: the organisers closed the choice (section 6) |
| `mine` | the signed-in member's own seat, or `null` |
| `taken` | seat ids booked by **other** members, in the plan's order. **Never who.** |
| `blocked` | seat ids an organiser blocked, in the plan's order. Never the reason. |

| Route | Body | Answer |
|---|---|---|
| `GET /me/seat` | — | `200` the map; `401` `signin` when signed out |
| `PUT /me/seat` | `{ "seatId": "A2-4" }` | `200` the map with `mine` = that seat (also when it already was) · `422` `unknown_seat` · `423` `locked` · `409` `seat_taken` or `seat_blocked` — the body then also carries the fresh map: `{ "error": { "code": "seat_taken", "message": "…" }, "map": { … } }` |
| `DELETE /me/seat` | — | `200` the map with `mine: null`. **Always allowed, also when locked.** |

* `401` `signin` signed out; `403` `origin` for a write from another site; `405` for any other method.
* Picking another seat **moves** the member: the old seat is free in the same step. When the new seat cannot be
  taken (`409`, `422`, `423`) the member **keeps the old one**.
* `DELETE /me` ("delete my data") removes the booking with everything else.

## 4. The organisers' side

Session routes for the Twitch ids in `ADMIN_TWITCH_IDS` (`401` signed out, `403` `forbidden` otherwise; writes are
same-origin only).

| Route | Body | Answer |
|---|---|---|
| `GET /admin/api/seats` | — | `{ showId, planVersion, rev, locked, updatedAt, counts: { seats, booked, blocked, free }, bookings: [ { seatId, twitchUserId, twitchLogin, displayName, bookedAt } ], blocked: [ { seatId, reason, blockedAt } ] }` |
| `POST /admin/api/seats/block` | `{ "seats": ["A1-1", …], "reason": "nominee"\|"vip"\|"closed", "force": false }` | `200` `{ ok, blocked: n, removed: [ { seatId, twitchLogin } ], … the list document }`. A seat somebody booked needs `"force": true`: without it **nothing changes** and the answer is `409` `seats_booked` with `booked: [ { seatId, twitchLogin } ]`. With it the bookings on those seats are deleted in the same step. `422` `unknown_seat` (with `unknown: [ids]`), `422` `bad_reason`, `422` `no_seats`. Blocking a blocked seat again changes its reason. |
| `POST /admin/api/seats/unblock` | `{ "seats": [ … ] }` | `200` (a seat that was not blocked is skipped) |
| `DELETE /admin/api/seats/booking/{twitchUserId}` | — | `200` (also when there was none) |
| `PUT /admin/api/seats/lock` | `{ "locked": true }` | `200` |

**How the website learns which seats are reserved for nominees and guests.** It does not, by itself. In the show
application the operator presses «نسخ مقاعد المحجوزين» — it copies **seat ids only** (the seats the operator gave to
nominees and guests there), no names. On the organisers' page that list is pasted into «لصق قائمة مقاعد» and blocked
with the reason `nominee`. The application pushes nothing.

## 5. The API the application reads

Base URL, transport and tokens as in `AVATAR_CONTRACT.md` section 5 and `VOICE_CONTRACT.md` section 7.1:
`https://<host>/api`, `Authorization: Bearer <token>`, no redirects.

### 5.1 The scope `seats`

A token needs the scope **`seats`**. The application uses the **same token as for the avatars** (the one typed for
`!join`), so:

* migration `0004_seats.sql` adds `seats` to every live token that carries `avatars`;
* a token created without naming scopes is from now on `avatars seats` (it was `avatars`);
* the organisers' token form offers `seats` like the other scopes.

A token without it gets `403` `insufficient_scope` (`WWW-Authenticate: Bearer …, error="insufficient_scope",
scope="seats"`), as in `VOICE_CONTRACT.md` 7.1.

### 5.2 `GET {base}/v1/shows/{showId}/seats`

```json
{ "format": "awards2.seats/1", "showId": "awards2", "planVersion": 4, "rev": 17,
  "updatedAt": "2026-12-21T10:00:00Z", "locked": false,
  "bookings": [ { "twitchUserId": "123456789", "seatId": "A2-4", "bookedAt": "2026-12-21T09:58:11Z" } ],
  "blocked": [ { "seatId": "A1-2", "reason": "nominee" } ] }
```

| Field | Rule |
|---|---|
| `format` | exactly `"awards2.seats/1"` |
| `planVersion` | `version` of the seat plan file the website runs |
| `rev` | whole number from 0; +1 on every change of anything in this document |
| `updatedAt` | server time of the last change, ISO-8601 UTC (`null` before the first one) |
| `locked` | whether members can still change their choice |
| `bookings` | every booking of the show, **in the plan's order of seats** (A1-1, A1-2, … F3-10); at most one per seat and one per `twitchUserId` |
| `blocked` | every blocked seat, in the same order; `reason` is `nominee` \| `vip` \| `closed` |

* The whole show is **one document** — at most 150 bookings, a few KB. There is no paging and no `since`: a full
  snapshot needs no tombstones (a booking that is gone is simply not in it).
* Strong `ETag` that changes exactly when the body does; `If-None-Match` → `304` with no body.
  `Cache-Control: private, no-cache`, `Vary: Authorization`.
* `GET` and `HEAD` only (`405` otherwise). `401` no / wrong token; `403` `forbidden` another show's token; `403`
  `insufficient_scope`; `404` unknown show.
* It carries no login and no name: the application matches a `!join` by the chatter's Twitch user id only.

### 5.3 Load to expect from the application

One request before doors (with the avatar pre-sync) and at most **one a minute** while members join, each with
`If-None-Match` — almost always a `304`.

## 6. Rules

* **First come, first served.** A seat goes to the first member whose `PUT` reaches the database; the database's
  primary key (`show_id`, `seat_id`) is what decides a tie. The loser gets `409` `seat_taken` and the fresh map.
* **One seat per member** (`show_id`, `twitch_user_id` is unique). Choosing again moves.
* **Blocks win over bookings.** A blocked seat cannot be booked (`409` `seat_blocked`). An organiser can block a
  booked seat only with `force`, which deletes that booking; the member is not moved anywhere — they pick again.
* **The lock** (`locked: true`) stops `PUT /me/seat` (`423`). It never stops a member from giving a seat back
  (`DELETE /me/seat`) or from deleting their data, and it does not stop the organisers.
* **`rev`** goes up by one on every booking made, moved or removed, every block or unblock, and every lock change.
  A request that changes nothing (the same seat again, unblocking a free seat) keeps it.
* **Deleting.** "Delete my data" removes the member's booking in the same step as everything else; the seat is free
  at once and the application drops the wish at its next read.

## 7. What the application does with it

* Reads the document with the avatar token, keeps the last good copy on the show PC, and looks a joining viewer up
  in it **by Twitch user id**. A failed read never clears the copy it has.
* Seats a viewer who types `!join`, in this order: a seat the show's operator gave that person in the application
  (nominees and guests) → the booked seat when it is free in the hall → the nearest free seat of the same section →
  the nearest free seat of the open sections → the hall's usual choice.
* While seats are free elsewhere, a viewer **without** a booking is not put on a seat another member booked and has
  not taken yet. When nothing else is free, a booked seat of somebody absent is given away: nobody waits outside
  for a wish.
* Uses `blocked` only to tell the operator how many of the seats reserved in the application are not blocked on
  the website yet, and warns when a member booked one of them. It never unseats anybody because of the website.
* A member who books after having been seated is moved to the booked seat only before the hall opens (during the
  pre-show), or when the operator asks for it. A seat the operator gave is never changed.
* Writes nothing to the website and sends it nothing about the roster, the hall or the results.

## 8. Privacy

Stored: the seat id, the member's Twitch numeric id and the time — nothing else. Seen by: the organisers (with the
account name) and the show application (the numeric id). Other members see only that a seat is taken. Removed by:
the member («إلغاء حجزي», or "delete my data"), or an organiser. The sentence for the privacy page is in
`web/privacy.html`; it is published only after the owner approved it.
