-- v5.2 «اختر مقعدك»: a member chooses one seat of the hall; organisers block seats and can lock the choice.
-- (SEATS_CONTRACT.md. Nothing about existing rows changes, except that every live read token that carries
--  'avatars' also gets 'seats': the show application reads the seats with the token it already has.)

-- One booking per seat (first come, first served) and one per member. The primary key is what decides a tie.
CREATE TABLE seat_bookings (
  show_id        TEXT NOT NULL,
  seat_id        TEXT NOT NULL,                     -- 'A2-4' (src/shared/seatPlanPublic.js)
  twitch_user_id TEXT NOT NULL,
  booked_ms      INTEGER NOT NULL,
  PRIMARY KEY (show_id, seat_id),
  UNIQUE (show_id, twitch_user_id)
);

-- Seats an organiser took out of the choice: nominees, guests of the show, or simply closed.
CREATE TABLE seat_blocks (
  show_id    TEXT NOT NULL,
  seat_id    TEXT NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('nominee','vip','closed')),
  blocked_ms INTEGER NOT NULL,
  blocked_by TEXT NOT NULL,                         -- the organiser's Twitch id
  PRIMARY KEY (show_id, seat_id)
);

-- One row per show: the change counter (+1 on every booking / block / lock change) and the lock.
CREATE TABLE seat_meta (
  show_id    TEXT PRIMARY KEY,
  rev        INTEGER NOT NULL DEFAULT 0,
  locked     INTEGER NOT NULL DEFAULT 0,
  updated_ms INTEGER NOT NULL DEFAULT 0
);

-- Token scopes are a space-separated list; 'seats' joins 'avatars', 'answers', 'voices:write'.
-- A token cannot gain a scope on the organisers' page, so the tokens in use get it here.
UPDATE read_tokens SET scope = scope || ' seats'
 WHERE revoked_ms IS NULL
   AND (' ' || replace(scope, ',', ' ') || ' ') LIKE '% avatars %'
   AND (' ' || replace(scope, ',', ' ') || ' ') NOT LIKE '% seats %';
