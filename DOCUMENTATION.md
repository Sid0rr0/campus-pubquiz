# Campus Pub Quiz — How It Works

A live pub quiz web app for campus events. One machine shows questions on a big
screen, teams answer on their phones, and the quiz master runs the game from a
laptop. This document describes the system as currently built.

## Contents

- [Campus Pub Quiz — How It Works](#campus-pub-quiz--how-it-works)
  - [Contents](#contents)
  - [System Overview](#system-overview)
  - [The Three UIs](#the-three-uis)
  - [Other Routes: Auth, Sessions, and Quiz Authoring](#other-routes-auth-sessions-and-quiz-authoring)
  - [Game Flow: Rounds, Blocks, and the State Machine](#game-flow-rounds-blocks-and-the-state-machine)
    - [Statuses](#statuses)
    - [Admin actions](#admin-actions)
  - [Real-Time Protocol (Socket.IO)](#real-time-protocol-socketio)
    - [The snapshot](#the-snapshot)
    - [Events](#events)
  - [Answer Lifecycle](#answer-lifecycle)
    - [Speed rounds](#speed-rounds)
  - [Teams: Join, Reconnect, Kick and Ban](#teams-join-reconnect-kick-and-ban)
  - [Question Types](#question-types)
  - [Quiz Authoring and CSV Import](#quiz-authoring-and-csv-import)
  - [Persistence and Restart Resilience](#persistence-and-restart-resilience)
  - [Authentication](#authentication)
  - [Sessions: Running Multiple Quizzes at Once](#sessions-running-multiple-quizzes-at-once)
  - [Session Stats](#session-stats)
  - [Leagues](#leagues)
  - [Deploy and CI](#deploy-and-ci)

## System Overview

```
apps/
  frontend/    Next.js 16, React 19, Tailwind 4 — three routes in one app (port 8888)
  backend/     NestJS 11 + Socket.IO — authoritative game state + Postgres (port 3000)
shared/
  types/       @campus-pubquiz/types — game state machine, socket contract, DTOs
```

The backend owns all game state. Clients never advance the game themselves —
they render snapshots the server broadcasts and send intents (join, answer,
grade, advance, kick, award bonus). A single backend instance serves everyone
and can run several game sessions concurrently, each bound to its own join
code and Socket.IO room set; at pub-quiz scale (dozens of teams per session)
this is intentional, so there is no Redis adapter and no horizontal scaling.

Everything important is written to Postgres as it happens; the in-memory state
is a cache that can be rebuilt after a restart.

Diagrams of the module structure, the main event flows, the status machine and
the data model live in [`docs/architecture.md`](docs/architecture.md).

## The Three UIs

| Route      | Who             | What it does                                                                                                                                                                           |
| ---------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/display` | Big screen (TV) | If no session is picked, shows a session picker; otherwise the current status screen (lobby, rules, round intro, question, locking countdown, break intro, reveal, leaderboard, ended) |

The big screen survives a dropped connection. While socket.io retries it keeps
the last frame and shows a small "Reconnecting…" badge in the corner, then
resyncs on its own; it goes back to the picker only when the server refuses the
code (`io server disconnect`). A refusal shows the reason the server sent just
before disconnecting ("Unknown game session code", "Invalid or expired
session"), and `/control` and `/remote` leave for the session picker only on a
refusal, never while socket.io is still retrying. `useGameConnection`
reports this as `connectionIssue`: `reconnecting` or `refused`. The screen
remembers the last code it showed in localStorage (every access wrapped in
try/catch), so a reload or a bare `/display` resumes that session, falling back
to the picker if the code is refused; the lobby has a small "Pick another game"
link to leave it. With storage unavailable the screen still works and just
starts at the picker.
| `/control` | Quiz master's laptop | Bound to one session via `?code=`; state machine controls, grading, teams roster (with kick), bonus awards |
| `/play` | Team phones | Join by name + code (or reconnect via saved token/team code), browse open questions, submit and revise answers, review a running history of every question seen so far |

## Other Routes: Auth, Sessions, and Quiz Authoring

Beyond the three live-game surfaces, the same Next.js app serves the
management and authoring UI:

| Route                   | Who                         | What it does                                                                                   |
| ----------------------- | --------------------------- | ---------------------------------------------------------------------------------------------- |
| `/`                     | Anyone                      | Landing page — team join panel, plus a "Quiz master login" link                                |
| `/login`                | Admin/moderator             | Session login; redirects to `/sessions` on success                                             |
| `/register`             | Prospective admin/moderator | Self-registration; account is `pending` until an existing admin approves it                    |
| `/sessions`             | Admin/moderator (any)       | Lists/starts/closes game sessions; opening one routes to `/control?code=...`                   |
| `/control/users`        | Admin only                  | Approve pending accounts, deactivate active ones                                               |
| `/quizzes/[id]`         | Admin/moderator (any)       | Quiz create/edit page (`id === 'new'` for a blank draft); CSV import lives here                |
| `/quizzes/[id]/preview` | Admin/moderator (any)       | Quiz preview: a saved quiz's big-screen screens in a 16:9 frame, no session (see Quiz preview) |
| `/rules`                | Anyone, any time            | Standalone round/topic/break-structure page, computed from the active quiz                     |
| `/teams/[id]`           | Admin/moderator (any)       | One team's history over its ended sessions, linked from `/teams`                               |
| `/team`                 | Anyone with a team code     | The team page: the team's own history, opened with its team code (see below)                   |
| `/leagues`              | Admin only                  | Create, edit and delete leagues; add or remove ended sessions (see Leagues)                    |
| `/league`               | Anyone                      | The public league tables (see Leagues)                                                         |
| `/how-to-play`          | Anyone                      | Short player explainer: basics, bonuses, joker, power-ups, question types, scoring             |

## Game Flow: Rounds, Blocks, and the State Machine

A quiz is a list of **rounds**, each holding ordered **questions**. Every round
has a `breakAfter` flag. The consecutive rounds between one `breakAfter: true`
round and the next form a **block** — the unit of locking and grading.

### Statuses

One block, forward with `ADVANCE`:

```text
lobby → rules → power_up_overview (optional) → round_overview (optional)
  → joker_pick (only with Jokers on)
  → round_intro → question_open … → locking            answering
  → break_intro  (break review: break ⇄ break_round_intro, via PREVIOUS)
  → reveal_intro → reveal …                            revealing
  → next block's round_intro … → ended
```

With the **Early answer reveal** session setting on, locking goes
`answers_intro → answers … → break_intro` instead (the answers air before the
break, without verdicts), and leaving the break skips the reveal: it goes
straight to the next block's `round_intro` (or `ended` after the last block)
with the leaderboard up, and phones show the block's verdicts under it.

Meanings of these terms (block, break, break review, round title card,
status groups) live in [`GLOSSARY.md`](GLOSSARY.md); this table is the
behaviour of each status.

| Status              | Big screen                                                                                                                                                                                                                                                                                                                    | Phones                                                                                                                                                                                                                                                               | Reached by                                                                                                                                           | `ADVANCE` goes to                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `lobby`             | QR code and join code; joined teams pop into the roster with a chime (at most one per 500 ms; teams present at load stay silent)                                                                                                                                                                                              | "You're in! Look for (the team's name) on the big screen", "Waiting for the quiz to start…" + the player count card + rules link                                                                                                                                     | Session created, or `PREVIOUS` from `rules`                                                                                                          | — (`START_QUIZ` → `rules`)                                                                                             |
| `rules` | Rules: round/topic/break structure + house rules, shown once per quiz; with Jokers on, a last line "Joker: pick one round to score double. You'll choose after the round overview." | The same rules | `START_QUIZ` | `power_up_overview` when power-ups are offered, else `round_overview`, or `round_intro` if the overview is turned off |
| `power_up_overview` | "Power-ups": the coins line (starting coins, the 2 carried coins, earn more with shots and selfies), then every offered power-up (`offeredPowerUps`: power-ups on and `maxUses` above 0, extra joker included) with its label, cost, "up to N×" when `maxUses` is above 1, and its description | The same list, plus "You have N coins" from the team's balance | `ADVANCE` from `rules`, or `PREVIOUS` from `round_overview` (or round 0's `round_intro` with the overview off) — only when power-ups are on and at least one is offered (`GameContext.showPowerUpOverview`); skipped both ways otherwise | `round_overview`, or `round_intro` if the overview is turned off |
| `round_overview` | Every round's title (with category/author), shown once | "Look at the screen — Rounds" | `ADVANCE` from `rules` (or `power_up_overview`) | `joker_pick` when Jokers is on, else the first round's `round_intro` |
| `joker_pick`        | Every round (number, title, category, author) and a 60-second countdown to the pick's deadline; never any team's choice                                                                                                                                                                                                       | A card per round (number, title, category), the same countdown, the team's pick highlighted and "Saved ✓" after each tap; once the pick has closed, "Your joker: Round N — title" ("drawn for you" when it was drawn) and "Look at the screen"                       | `ADVANCE` from `round_overview` when Jokers is on, or `PREVIOUS` from round 0's `round_intro` (reopens it)                                           | First round's `round_intro` — closes the pick                                                                          |
| `round_intro`       | Round title card: "ROUND N — category", title, author, and the round note when shown on screen                                                                                                                                                                                                                                | "Look at the screen" + round title, with a "2× POINTS" joker card played when it is the team's joker round and the intro comes on live; the block browser instead if questions are already open                                                                      | `ADVANCE` from `round_overview` (or `joker_pick`), from a round's last question when the block continues, or from the previous block's last `reveal` | That round's first `question_open`                                                                                     |
| `question_open`     | The current question (prompt + media)                                                                                                                                                                                                                                                                                         | Block browser: every question opened so far in the block, answerable (last write wins)                                                                                                                                                                               | `ADVANCE` from `round_intro` or the previous question                                                                                                | Next question; the next round's `round_intro` if the block continues; `locking` on the block's last question           |
| `locking`           | Countdown on the block's last question                                                                                                                                                                                                                                                                                        | Still answerable, with a thin bar draining to the same lock deadline as the countdown; when the block locks the phone buzzes and stamps "Locked" (live moves only, not on reconnect or Previous)                                                                     | `ADVANCE` from the block's last question                                                                                                             | `break_intro` — the block locks; a quickfire round goes straight to `reveal`                                              |
| `answers_intro`     | Round title card: "ANSWERS · ROUND N", title (Early answer reveal only)                                                                                                                                                                                                                                                       | "Look at the screen" + round title (+ joker badge on the team's joker round)                                                                                                                                                                                         | The block locking, or `ADVANCE` across the start of a round during the early answer reveal                                                           | `answers` on that round's first question                                                                               |
| `answers`           | One question with its correct answer (and `answer_media_url`), Question notes when set to show, power-up use counts, the full closest-guess stepped reveal — but no correct-rate figures (Early answer reveal only)                                                                                                            | Block browser in `answers` mode: the team's own answer beside the correct answer, with no verdict colours, item marks or points ("Follow the screen" tracks the question on air)                                                                                    | `ADVANCE` from `answers_intro` or the previous answer                                                                                                | Next answer; `answers_intro` at a round boundary; `break_intro` after the block's last question                        |
| `break_intro`       | "BREAK N" card, break timer, bonus categories, and "Rate the rounds on your phone ★" when feedback is collected                                                                                                                                                                                                               | Block browser, read-only                                                                                                                                                                                                                                             | The block locking, or (Early answer reveal) `ADVANCE` from the block's last answer                                                                   | `reveal_intro` — refused while any answer in the block is ungraded. With the Early answer reveal: the next block's `round_intro` (or `ended`) with the leaderboard up, same refusal |
| `break`             | One locked question under break review (prompt + media, no answer)                                                                                                                                                                                                                                                            | Block browser, read-only                                                                                                                                                                                                                                             | `PREVIOUS` from `break_intro` (lands on the block's last question; not with the Early answer reveal) or from a later question                                                          | The next question in the block; from the block's last question, `reveal_intro` or (Early answer reveal) the leaving step above (same ungraded check)                   |
| `break_round_intro` | Round title card: "ROUND N", title — no answers implied                                                                                                                                                                                                                                                                       | "Look at the screen" + round title (+ joker badge on the team's joker round)                                                                                                                                                                                         | `PREVIOUS` across the start of a round during break review                                                                                           | Back into `break` on the same question                                                                                 |
| `reveal_intro`      | Round title card: "REVEALING ANSWERS · ROUND N", title                                                                                                                                                                                                                                                                        | "Look at the screen" + round title (+ joker badge on the team's joker round)                                                                                                                                                                                         | Leaving the break, or `ADVANCE` across the start of a round during the reveal                                                                        | `reveal` on that round's first question                                                                                |
| `reveal`            | One question with its correct answer (and `answer_media_url`), and its Question notes when set to show                                                                                                                                                                                                                                                                 | Block browser with the team's answer ("Your answer", coloured by its Verdict: green correct, cyan partial, magenta incorrect or no answer), the correct answer and points; a sort answer is listed item by item, each marked ✓ or ✗ for sitting in its correct slot (not for no answer or "I don't know", and still shown when the moderator overrode the points)                                                                                            | `ADVANCE` from `reveal_intro` or the previous reveal question; `locking` in a quickfire round                                                           | Next reveal question; `reveal_intro` at a round boundary; the next block's `round_intro`; `ended` after the last round |
| `ended`             | Final screen (a podium of the top three in three colours at the top, "Quiz complete!", the other teams with their places in a scrolling row like the lobby roster, and a thank-you — with "Tell us how it went on your phone ★" when feedback is collected), or an active showdown; confetti and a fanfare when the quiz ends live | "Quiz complete!", the team's final placing ("You finished 4th of 12", "Joint 2nd" for a tie; confetti for ranks 1–3), then the final feedback form (pacing and felt difficulty, then every round with its stars) once any showdown is decided; or the showdown guess form / reveal while it is played | `ADVANCE` past the last reveal, or `END_QUIZ`                                                                                                        | —                                                                                                                      |

`joker_pick` belongs to no status group (it is pre-quiz like `round_overview`).
`PREVIOUS` from it goes back to `round_overview`; stepping back onto it from the
first round's intro, and reopening it, come later.

`PREVIOUS` walks the same path backward, symmetrically, including back
across a block boundary into the previous block's `reveal`. During the
break it is how break review starts: from `break_intro` it shows the
block's last question, then steps back one question at a time, stopping on
a `break_round_intro` card at the start of each round (the quiz's first
round included), and from the block's first round card it crosses into the
previous block's `reveal`.

With the Early answer reveal on, `PREVIOUS` walks the early answer reveal
instead of break review: from `break_intro` it shows the block's last
`answers` question (with its answer), then steps back through `answers` and
`answers_intro` mirroring the forward walk. A block's first `answers_intro`
goes back to the previous block's `break_intro` (the quiz's first block goes
to wherever Previous from its first `round_intro` goes), because a locked block
never reopens. A `round_intro` reached from a break goes back to that block's
`break_intro` with the leaderboard hidden and every grade kept; Previous out of
`ended` onto the last break card hides the leaderboard too. The leaderboard
only ever opens on the forward move out of a break.

`break_round_intro` is deliberately a separate status from
`round_intro`/`reveal_intro`, even though all three draw a round title card:
those two treat their round as live (open for answering) or already
revealed — reusing either during break review would reopen a locked round
for answers or leak an unrevealed one.

Grading is not tied to a status. The admin can grade an answer as soon as it
arrives (a team revising an answer into something that doesn't match the key
clears its grade); the break is
where remaining grading must be finished, since Advance out of it is refused
while any answer in the block is ungraded (Previous and End Quiz are never
refused). While one is, /remote's "next" line says
Advance is "Waiting for grading" (the Advance slot still shows Advance); it
switches to the reveal's round title card once the last answer is graded, and
follows a live answer-key fix that makes an answer ungraded or clears the last
one. The press itself re-reads the database, so a stale cache never lets it
through.

For a `closest_guess` question with at least one submitted guess,
`ADVANCE`/`PREVIOUS` in `reveal` first walk a 5-step cumulative reveal on that
one question (smallest guess → highest guess → correct answer → closest
team(s)) before falling through to the normal transition — see
[Question Types](#question-types) below. This sub-walk is a Stepped reveal, as
is the showdown reveal once the quiz has `ended`: both share one ephemeral step
counter on the session (`revealStep`, not part of `GameProgress`; the closest
guess's step is in no room view, the showdown's is sent as
`showdownRevealStep`). The walk keeps its step through the leaderboard (show,
hide, rank reveal), the join overlay and media actions; only a different reveal
question, a status change, a new showdown round or the quiz ending restarts it.
Composing a showdown during a closest-guess reveal leaves that reveal's step
alone.

There is **no per-question locking** — locking is purely a consequence of
finishing a `breakAfter` round. A `locked` status existed in an earlier
version of the schema; it is not part of the live state machine today (that
role is now split across `locking`/`break`). Any database row still carrying
the retired `locked` value is normalized to `question_open` on load — see
[Persistence](#persistence-and-restart-resilience).

The leaderboard and the join overlay are deliberately _not_ statuses:
`isLeaderboardVisible` is a flag the admin can toggle from any status, and
`isJoinOverlayVisible` is a flag the admin can toggle from every status except
`lobby` and `ended`. Hiding either resumes exactly where the game was — the
quiz carries on underneath, timers included, and phones are untouched by the
join overlay. The join overlay shows the QR code, join code and team-size line
(no roster) on the big screen so a late team can join; it is saved with the
session, so it survives a restart, and any transition that lands on `lobby` or
`ended` (including `END_QUIZ`) clears it. The two are never up together:
showing either hides the other (showing the join overlay also resets the
leaderboard's rank reveal). While the join overlay is up, `ADVANCE` or
`PREVIOUS` only hides it (always pressable, even where Previous would otherwise
be refused); the press after that moves the quiz.

### Admin actions

| Action                    | Legal from                              | Effect                                                                                                                                                                                                                         |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `START_QUIZ`              | `lobby`                                 | → `rules`                                                                                                                                                                                                                      |
| `ADVANCE`                 | every status except `lobby` and `ended` | Steps forward per the table above, crossing block boundaries automatically                                                                                                                                                     |
| `PREVIOUS`                | most non-terminal statuses              | Symmetric backward walk, including back across a block boundary into the prior block's `reveal`; from `rules`, back to `lobby`                                                                                                 |
| `END_QUIZ`                | any except `ended`                      | Force-end                                                                                                                                                                                                                      |
| `TOGGLE_LEADERBOARD`      | any                                     | Flips `isLeaderboardVisible`, status untouched                                                                                                                                                                                 |
| `TOGGLE_JOIN_OVERLAY`     | every status except `lobby` and `ended` | Flips `isJoinOverlayVisible`, status untouched; refused as an illegal transition elsewhere                                                                                                                                     |
| `TOGGLE_MEDIA_FULLSCREEN` | any                                     | Flips `isMediaFullscreen`; any other action clears it                                                                                                                                                                          |
| `REPLAY_MEDIA`            | only while video or audio is playing    | Bumps `mediaReplayToken` (the display remounts the YouTube iframe; a video file seeks to its clip start and an audio to its beginning, then plays, no remount) and clears `isMediaPaused`; refused as an illegal transition when no video or audio is on the big screen |
| `TOGGLE_MEDIA_PAUSE`      | only while video or audio is playing    | Flips `isMediaPaused`; status untouched; refused as an illegal transition when no video or audio is on the big screen                                                                                                          |

**Pausing media.** `isMediaPaused` is server-owned game state in `progress`
(so a display that reconnects mid-pause comes back paused). The big screen
applies it in place, without remounting anything: a YouTube embed (loaded with
`enablejsapi=1`) gets an IFrame API `pauseVideo`/`playVideo` `postMessage`
command, and a question `<audio>` or video-file `<video>` element (including a
video-file answer at reveal) is `pause()`d/`play()`ed. Every
action that moves the quiz (`ADVANCE`, `PREVIOUS`, `END_QUIZ`, …) resets it:
to playing, or, with the session's `autoplayMedia` off, to paused, since the
media stands still until the moderator's first Play. `REPLAY_MEDIA` clears it.
The leaderboard and join overlay toggles leave it alone. The flag is not stored: a
restarted backend rebuilds it from the setting, so with `autoplayMedia` off a
clip stays paused until Play, and with it on a clip that was paused comes back
playing. `/control` and
`/remote` show Pause/Play only while media is playing on the big screen: an
open question or a break review question whose media is a video (YouTube or
file) or audio, or a reveal showing answer media of that kind, else the
question's own (the media the reveal shows). A closest-guess reveal plays nothing before the
answer step, so neither button is offered until the walk reaches it. The admin view's `controlAvailability`
(`canReplayMedia`, `canPauseMedia`, plus start/end/close, the join overlay
toggle, answer status and the teams tied for first) is read from the Display
screen on air, so the buttons and `/display` can't disagree. **Unplayable video:**
when the big screen can't play its media (a YouTube embed whose player posts
`onError` 100, 101 or 150 after the `listening` handshake, or a video file's
`error` event), `/display` hides it and sends `REPORT_MEDIA_UNPLAYABLE`
(`{ mediaUrl }`, display room only) once per link. The server adds the link to
the session's `unplayableMediaUrls`. That list is in memory only and capped at
100; a repeat report changes nothing. A big screen connecting (a reload, a
second `/display`) empties it, since that screen tries every link again and
re-reports the ones that still fail: a Wi-Fi blip or a stray display socket
can't leave the buttons off for the rest of the night. While the media on air is a listed link,
`controlAvailability.isMediaUnplayable` is true and `canReplayMedia` /
`canPauseMedia` are false, and the move plan refuses `REPLAY_MEDIA` /
`TOGGLE_MEDIA_PAUSE` the same way. `/control` shows a notice in place of the
media row, and `/remote` shows it under its status bar; both also toast it as
the notice appears. The notice stays up, with no second toast, while the next
screen's media is unplayable too. A restarted backend
forgets the list, so the notice comes back only when `/display` loads the link
again. The quiz preview hides a failed video but reports nothing. On `/remote`, Space pauses/plays while the
button is shown, under the same rules as on `/control` (ignored in form fields,
with modifier keys and for a held key's repeats); it is `/remote`'s only shortcut. Browsers may refuse the
display's `play()` if it has had no user interaction (autoplay
policy); a rejection is ignored and the moderator can press Play again. A
standing pause is re-applied to a video file once it has loaded. "Play again"
(`REPLAY_MEDIA`) is offered whenever the media shown is a video (YouTube or
file) or audio, at reveal too; a YouTube answer replays by remounting its
embed, then sends it `playVideo` once loaded, so it starts even with
`autoplayMedia` off. It seeks a video file to the start of the clip it is showing (the
reveal clip at reveal, a video-file answer included) and an audio to its
beginning.

**Fullscreen at reveal.** `TOGGLE_MEDIA_FULLSCREEN` raises the answer's image or
video when it has one, even when the question image is side by side with it,
and otherwise the question's own. A sound answer beside a question image leaves
fullscreen to the question image, with the sound still playing.

Grading (`GRADE_ANSWER`), kicking a team (`KICK_TEAM`), and awarding bonus
points (`AWARD_BONUS`) are **not** part of this state machine — they are
separate socket events that mutate `Answer`/`Team`/`BonusAward` rows directly
without a status transition.

The pure transition function `getNextGameState` lives in
`shared/types/src/game-state.ts`; illegal transitions throw and are surfaced
to the admin as socket exceptions. A config whose last round has
`breakAfter: false` is rejected outright (its answers could never be
revealed).

What a move between two statuses sets off (the joker pick closing or
reopening, leaving the lobby, start needing every side, leaving the break
needing the block graded, a quickfire question being speed-scored, the block
being graded, grades becoming visible, leaving the break into results, league
tables possibly changing) is decided in one place as named transition facts,
`apps/backend/src/game/state/transition-rules.ts`. The move pipeline, block
grading, the league report and the screen preview read those facts.

## Real-Time Protocol (Socket.IO)

Clients connect with `?role=display|admin|players`; rooms are scoped per game
session (`sessionRoom(joinCode, role)`, e.g. `admin:AB12CD`) so multiple
sessions can run concurrently without cross-talk. Admin connections (both
`admin` and `moderator` roles) must present a valid session cookie, read from
the raw `Cookie` header sent with the socket handshake (the browser attaches
it automatically since the `withCredentials: true` client option is set) —
there is no separate shared handshake password. Every connection immediately
receives a full state snapshot (`STATE_SYNC`) — reconnection is a first-class
feature, since phones sleep and venue Wi-Fi drops: every page that holds a socket
(`/play`, `/display`, `/control`, `/remote`) opens a fresh one when the device
wakes after 5 seconds or more hidden, comes back from the back/forward cache, or
regains its network. If a session expires or is
revoked mid-event, only that one admin socket drops — live game state lives
server-side independent of any admin connection, so `display`/`players`
clients are unaffected; the admin just reconnects with a fresh token.

Every event is declared once, in the protocol map in `shared/types`
(`socket-protocol.ts`), and both the backend gateway and the frontend clients
type their emits and listeners against that map.

Events for one session are applied one at a time: each change to a live
session (an answer, a grade, a bonus, a roster change, a press, a quiz edit)
runs after the previous one for that session has finished, sees the session as
that one left it, and ends by reading fresh standings. An event is checked
against that session and stores nothing when it is refused: a team's last-second
answer is either stored (and seen by the press that follows, so a closest_guess
answer is graded by the break) or refused with "Answers are locked for this
question", never stored unseen. Sessions don't wait for
each other. The final read covers every **live result** (the leaderboard, the
Scoring records, took part and departed teams; see Live results in the glossary). If a read fails,
the write still counts as done (a press has already saved its progress, so
memory must match the database and clients must hear about it): the failure is
logged, that figure keeps its earlier value (the others still update), and the
next write catches it up. A write that moves an
phase timer deadline (the question lock, the quickfire question timer or the joker
pick deadline) reports the new deadlines with its outcome, and the delivery step
re-arms that session's timers from them before anything is emitted, so the timers
follow the session's deadlines after every change. A refused event reports nothing and
leaves the timers as they were. A timer's expiry presses `ADVANCE` only if the session still
holds the deadline that timer was armed to when its turn in the session's write queue comes:
an expiry that lands behind a press which already moved or cleared that deadline is dropped,
so a countdown running out as the quiz master presses Advance never steps past their press.

The **Display screen** (`DisplayScreen`, `shared/types/src/display-screen.ts`) is what
`/display` switches on; the page looks nothing up and works nothing out. Each kind carries
what it draws:

| Kind                                               | Carries                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lobby`, `rules`, `power_up_overview`, `round_overview`, `join_overlay` | Nothing; they draw the shared top-level fields (teams, settings, quiz structure, round lists, league)                                                                                                                                                                                     |
| `joker_pick`                                       | `endsAt` (the pick's deadline, null once closed), `rounds` (every round: `roundId`, `roundNumber`, `title`, `category`, `author`, `canBeJoker`), `pickedTeamIds` (roster teams that chose a joker themselves; the screen ticks their names off and shows "N/M picked"); never which round a team picked |
| `round_title`                                      | `roundNumber`, `title`, `category`, `author`, `note` ('' when the round has none or hides its note)                                                                                                                                                                                       |
| `break_round_title`                                | `roundNumber`, `title`, `note`                                                                                                                                                                                                                                                            |
| `answers_intro`, `reveal_intro`                    | `roundNumber`, `title`                                                                                                                                                                                                                                                                    |
| `question`, `break_review` | The question being drawn |
| `answers`, `reveal` | The question being drawn, `notes` (the Question notes; `''` unless shown at the reveal and the answer is on air). The display view's `teamsCorrect` (correct-rate figures) is null on `answers`; `powerUpCounts` is filled on both |
| `locking`                                          | `lockAt`                                                                                                                                                                                                                                                                                  |
| `break_intro`                                      | `roundNumber`, `breakNumber`, `isFinalBreak` (hides the bonus list), `isFeedbackPromptShown`, `funFacts`, `breakEndsAt`                                                                                                                                                                   |
| `leaderboard`                                      | `board`, `revealCount`, `isFinal` (the quiz has ended, or this is the last break, which crowns the winners)                                                                                                                                                                               |
| `ended`                                            | `isFeedbackPromptShown`, `sideStandings` (Versus only)                                                                                                                                                                                                                                                                |
| `showdown`                                         | `showdown`, `step`                                                                                                                                                                                                                                                                        |
| `blank`                                            | Nothing; sent (and logged) when the server can't find a kind's content                                                                                                                                                                                                                    |

Each room gets **its own view**, built by the screen projection
(`projectScreen`, `shared/types/src/screen-projection.ts`, a pure module the backend calls):
the display view carries the **Display screen** (`screen`: the screen on air with the content it draws, or `blank` when that content can't be found, which the server logs); the admin view names the **On-air screen** (`onAirScreen`) and adds what `/control`
marks as on air plus server-decided Advance/Previous availability and **control availability** (`controlAvailability`: what the quiz master can do right now, built from the same Display screen `/display` is sent, which the admin room itself never receives), and gives each
roster team its player count and over-cap flag; the
players view adds answerability, names the **phone screen** (`phoneScreen`, which `/play` switches on instead of deriving its screen from the game state; its `block` kind carries a mode of `answering`, `locked`, `answers` or `revealing`; under the post-break leaderboard of the Early answer reveal
the phone screen is the just-graded block in `revealing` mode, with that whole block in
`blockQuestions` and `revealQuestions`, instead of the leaderboard), and drops anything teams haven't been shown
yet (a quickfire question hidden behind the leaderboard is removed server-side,
never filtered by the client). In particular it carries only the reveal walk so
far: `revealQuestions` holds the questions before `revealIndex`, plus the one at
`revealIndex` once its `reveal` step is on air. A question the walk hasn't
reached stays in `blockQuestions` without its answer, so the phone shows a
correct answer exactly when one arrives and stepping back with Previous takes it
away again.

**Rank callouts** (`shared/types/src/rank-callouts.ts`, pure; see the glossary) reach only the
quiz master. The admin view carries `liveRankBoard` while the leaderboard on air shows a block's
results: the `current` group (the ranks the latest Advance revealed, ties together) and the `next`
group, each team with its `callouts` lines; between quickfire questions it carries `all` (the top
5 at once) instead. It follows the same reveal count and tie grouping as the big screen. The admin
view also carries `blockBoards`, one board per block (per round in a quickfire quiz) for every
block reached so far, the block in play included as a preview flagged while its grading is
unfinished; blocks not reached yet are listed without teams. A past block's board is the standings
after that block (rounds up to it plus bonus awards stamped with it or an earlier block; unstamped
awards count in the latest board only), with movement measured against the block before. A team
that left (`SessionState.departedTeams`) stays on the boards it took part in, flagged `hasLeft`.
`/control` draws `liveRankBoard` as the on-air leaderboard card (a manual pick still sticks) and
a 🏆 item after each break marker for `blockBoards`. The presenter context carries the same
`liveRankBoard`, which the remote's Notes section draws in place of question or round notes.

Every reveal question carries a **reveal kind** (`revealKind`), decided once by the
projection from the question type registry, and the screens switch on it instead
of re-deriving it from the type. The admin views receive `answer`
(the question with its answer and optional answer media, no closest-guess stats)
or `closest_guess` (the same plus the `closestGuess` stats; the "no submissions"
stats when nobody guessed), always untrimmed. `/display` and the players view
are sent the on-air closest_guess question trimmed to its step by the
Closest-guess reveal module (the same function for both rooms), and can also
receive `closest_guess_pending`: before the answer step (3) it is the block
question view plus the stats lines reached so far, with no answer and no answer
media; from step 3 on it is `closest_guess` with the stats reached so far. The
closest teams (`closestGuesses`) are present only once they are on air. Only the
question at the reveal position is trimmed; earlier reveal questions are sent
whole. A closest_guess question nobody guessed on is sent whole as
`closest_guess`, and so is the `ended` reveal walk. The seeded question has no
reveal kind or stats; they are added when the block's questions are dressed as
reveal views. Both closest-guess kinds draw `ClosestGuessRevealScreen`, which takes
no step: it draws the prompt and whichever stats lines it is sent, so a phone
browsing back to an earlier closest_guess question shows it fully revealed. Only
`closest_guess` passes the correct answer and answer media; the screens' switches
are exhaustive, so a new kind fails typecheck until each handles it. At `ended` the players view keeps the final block's walk as it stood
when the quiz ended (trimmed by `previousStatus`, so a reconnecting phone keeps
its history): the whole block after advancing past the last reveal, the walk so
far if End Quiz was pressed mid-reveal, nothing if it was pressed before the
reveal started. Previous out of `ended` returns to the normal trim.

The frontend never projects a view: pages render the view they are sent, with no fallback for a field the view always carries. Frontend tests get their views from the same projection through the fixture builder (`roomView`, `apps/frontend/test-utils/room-view.ts`), so a test fixture cannot disagree with what the server sends.

The players view also carries a **feedback field** (`feedback`): what the phone
is offered to rate right now, shared by every team's phone. It is
`{ kind, rounds: [{ id, title }] }`, or `null` when nothing is open for rating:

- `kind: 'break_card'` while the session is in a break status (`break_intro`,
  `break`, `break_round_intro`), listing the rounds of the block that just
  locked. Quickfire rounds never reach a break, so they never appear here.
- `kind: 'final_form'` at `ended`, listing **every** round of the quiz, quickfire
  rounds included, once no showdown is still being played (no showdown round, or
  the one created has been decided). A showdown being played keeps the field
  `null` and the phones on the showdown screens; a decided one lets the form
  appear under them.
- `null` in every other status. Previous out of `ended` therefore empties the
  field and the form disappears; the ratings stay, and reaching `ended` again
  lists the rounds filled in from the team's saved ratings.

The field is `null` throughout when the session's **`collectFeedback`** setting is off
(a boolean on the session settings, default `true`, validated by the partial-settings
Zod schema, editable in the lobby only like every other setting; a stored settings JSON
without the field reads as on, so sessions created before it have feedback on). The
`/control` lobby settings panel shows it as the "Collect feedback" switch.

The rule lives in one place (`getFeedbackField`, `shared/types/src/feedback-rounds.ts`, on the
shared `describeFeedback`) and is used both to build the field and to accept a
rating, so the two can't disagree; the phone draws from it and never decides for
itself. Everything the final form sends (the comment and topics, pacing and felt
difficulty) is accepted under `isFinalFormOpen` in the same file: the field's kind is
`final_form`.

The final form opens with two fixed questions, the same every session so nights can be
compared (see `GLOSSARY.md`: **Pacing**, **Felt difficulty**): "How was the pace?"
(Too slow · Just right · Too fast) and "How hard were the questions?" (Too easy ·
Just right · Too hard), each a row of three buttons with the chosen one highlighted,
above the round stars. Nothing is preselected; a tap saves at once (`RATE_SESSION`)
and the row shows "Saved ✓" or "Not saved — tap to retry". An answer can be changed
but not cleared. The break card doesn't ask them. The scale values, in scale order,
are `PACING_VALUES` and `FELT_DIFFICULTY_VALUES` (both under `SESSION_SCALE_VALUES`,
keyed `pacing` / `feltDifficulty`), with the phone's wording in
`SESSION_SCALE_QUESTIONS` and `SESSION_SCALE_VALUE_LABELS`
(`shared/types/src/session-scales.ts`).

The display view's `screen` carries the same setting for the big screen: the
`break_intro` and `ended` screens have an `isFeedbackPromptShown` flag (true when
`collectFeedback` is on). `/display` draws "Rate the rounds on your phone ★" on the
break card and "Tell us how it went on your phone ★" in the final thank-you from it,
and nothing otherwise.
The `ended` screen is not on air while a showdown is being played, so the thank-you
never shows then.

The final placing is drawn from the snapshot's `leaderboard` (the server's
competition ranks): `/display` shows the top three on a podium, and each phone
shows its own team's "You finished 4th of 12" ("Joint 2nd" when `rank` differs
from `rankTo`) between "Quiz complete!" and the feedback form. Because the phone
screen is `ended` only once any showdown is decided, the card waits for the
showdown. Confetti (the big screen always, a phone only for ranks 1–3) and the
fanfare fire through the live-change helper, so never on a reloaded display, a
reconnected phone or Previous.

The big screen's one-off screen sounds follow the Display screen it shows, not
the session's status. When the Screen position grows on a connected display
(a live forward move), `/display` asks one table (`soundFor(previous, next)`)
which sound the move from the previous Display screen to the new one plays:
the round sting onto a round intro (not the break round intro or the reveal
intro), the reveal sting onto each revealed answer (not the steps of a
closest-guess reveal), time-up once when the block locks (not again through the
break) or when the joker pick closes (onto the first round intro, which then
plays no sting), and the fanfare with confetti onto `ended` (skipped when the
final leaderboard already crowned the winner). Because the room can't see a
screen hidden under the join overlay, no screen sound plays for a move made
while an overlay covers the screen (the countdown track, a timer, still does),
and returning to `ended` after an end-of-quiz showdown doesn't replay the
fanfare.

The **Countdown sound** setting (`playLockCountdownSound`, on by default; the
field keeps its name) governs both countdowns: the lock-countdown track, which
plays on `/display` from `questionLockAt` and ends as the block locks (with a lock grace over 60 seconds it waits until 60 seconds remain), and the
same 60-second track from the joker pick's deadline (`jokerPickEndsAt` on the
display view), which plays from the moment the pick opens, ends as it closes,
stops if it closes early and keeps playing under the join overlay. Time-up on
closing the pick is silent with the setting off (the block's time-up is not
governed by it). The big-screen mute silences both.

### The snapshot

`StateSnapshotPayload` is the shared base every room's state view is built
from; each room is sent the base plus the fields only it reads (the Screen
projection adds them, the core snapshot never builds them for the others).
`STATE_SYNC` (resync on connect) and `STATE_UPDATED` (live) carry the same
view for a room.

**Shared base** (every room):

| Field             | Meaning                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `progress`        | Status + round/question indices + leaderboard flag                                                                                     |
| `currentQuestion` | What the big screen shows (only while `question_open`)                                                                                 |
| `blockQuestions`  | Questions open for answering (revealed-so-far during `question_open`; the whole locked block during `break`/`reveal`; empty otherwise) |
| `leaderboard`     | Graded totals, recomputed after every grade or bonus award                                                                             |
| `joinCode`        | Six-character code for this game session                                                                                               |
| `teams`           | Connected/registered teams                                                                                                             |
| `quizMode`        | The session's quiz mode (`pub` or `quickfire`); `/control` asks it which settings to show and send. `isCurrentRoundQuickfire` stays, per round, for `/play` and the big screen |

The base also holds the other fields every room reads (quiz structure,
`questionLockAt`, settings, showdown state, `revealQuestions`). The closest_guess
reveal step is in no view: it stays on the server, which trims the reveal
questions to it.

Browsers block audio until a tap, so `/display` shows an "Enable sound" button
until it is tapped, whenever any display sound can play (that is, unless the
big-screen mute is on), whatever the Countdown sound setting says. The mute also
silences the countdown track, and it silences every question's media as
well (YouTube, audio and video, while the question is asked and at reveal).
Muted media keeps playing, so unmuting brings the sound back where the clip has
got to, and a mute that is already on applies to media that mounts later.

**Fields that belong to one room's view:**

| View                            | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display and admin               | `roundTitles`, `answeredTeamIds` (drives all response indicators), `displayTextScale`, `isDisplaySoundMuted` (the big-screen mute; `/display` hands it to its sound registry and to the question's media)                                                                                                                                                                                                                                                                                                                                               |
| Display (`DisplayStatePayload`) | `screen` (the Display screen), `screenPosition` (the Screen position: grows on every forward move through the quiz, falls on Previous, unmoved by overlays and steps within a screen; the admin and players views don't carry it), `roundCategories`, `roundAuthors`, `quickfireQuestionEndsAt`, `jokerPickEndsAt` (the open pick's deadline, apart from `screen` so the countdown track outlives an overlay), `teamsCorrect`, `leagueTop`. The question, round, leaderboard, fun-fact, break-time and showdown content lives in `screen`, not at the top. |
| Admin (`AdminStatePayload`)     | `onAirScreen`, `breakEndsAt`, `ungradedQuestionIds`, `phaseStartedAt`, `phaseElapsedMs` (read by `/control` and `/remote`); each `teams` entry also carries the team's `joker` (round id, number, title and source, or `null`); `settableJokerRounds` (the rounds with no opened question, once the pick has opened in a session with Jokers, else empty; the `/control` joker list offers them)                                                                                                                                                        |
| Players (`PlayersStatePayload`) | `upcomingQuestions`, `pastRevealedQuestions`, `phoneLeaderboard`, `jokerPick` (while the status is `joker_pick`: the deadline, `null` once closed, and the pickable rounds; never a team's choice), `jokerRounds` (every round's id, number and title once the pick has opened in a session with Jokers, else empty; names the team's own joker on its phone, never any team's choice), `extraJokerOffer` (the round an extra joker can be bought for now: `roundId`, `roundNumber`, `title`, `canBeDoubled`; else `null`), `notDoubledRounds` (every Not-doubled round, by `roundId` and `roundNumber`; the Extra joker card names them), `speedRoundNumbers` (the 1-based numbers of the Speed rounds; the phone tags their title cards and questions)                                                                                                                                                                  |

A field only one room reads is added to that room's view type, not the base.

**The display's leaderboard (`screen.board` on the `leaderboard` Display screen).** The server describes the
board once and `/display` draws it as sent (the Screen projection builds it
from the session, so a reloaded or second big screen draws the same thing):

- `entries` — the standings, already capped: a quickfire round keeps the first
  five by final standing, splitting a tie at the cutoff (the reveal walk's step
  count is taken over the same capped entries).
- `countUpBoard` — present only for the between-questions quickfire board: the
  prior standings of the teams in `entries`, which the board holds, counts up
  from, then reorders into `entries`. Absent everywhere else, and after a
  backend restart until the next block's first question opens (the prior
  standings are ephemeral).
- `trends` — `up` / `down` / `same` per team id, shown once the board settles.
  The basis is the prior standings in every round: the board as it stood
  before the block in play's first question opened (in a quickfire round, before
  the question), kept through every round of the block, its break and its
  reveal. When the prior standings have more than one team all tied (e.g.
  everyone on 0), every team on them is `up`. A team missing from the basis
  (it joined during the block) has no trend, and no team has one when there is
  no basis (after a backend restart, until the next block's first question
  opens). Ranks are compared with the shared ranking rule.
- `jokerTeamIds` — the 2× stamp: the ids of the shown teams whose joker round,
  or a round they bought an extra joker for, has a question in the block just scored, i.e. the block the prior standings
  were taken for (in a quickfire round, each question). The server decides; it is
  present only while the leaderboard is on air (so a pick is never sent early)
  and only when at least one team qualifies, and a team on 0 points is flagged
  all the same. The later blocks' boards do not flag the team. After a backend
  restart, until the next block's first question opens, there are no prior
  standings and so no stamp. `/display` stamps the row as its rank is revealed
  live (the stamp lands, with a spring, beside the team's name; a reload or
  reconnect draws it already in place), and the phone's own-row card carries the
  same stamp.
- `pointsGained` — team id → the team's current total minus its total in the
  prior standings, to the nearest half point (joker doubling and bonuses are in
  the totals, so in the gain; a loss is negative). Present only while the board
  shows a block's results (the results window): from the prior standings' block
  starting its results (its `reveal_intro`, or, with Early answer reveal,
  leaving its break) until the next block's first question opens, so also the
  next block's round intro and any leaderboard toggle in between, plus the final
  board. In a quickfire round: the between-questions count-up board and the
  board after a round's last question (the next round's fresh round intro). A
  leaderboard brought up while a block is answered, locked or in break, or one
  with no prior standings (after a backend restart), carries none. It lists only
  shown (capped) teams and leaves out teams missing from the prior standings and
  teams on exactly 0. `/display` counts a pub quiz row up from `total − gained`
  to its total as the rank is revealed (cut to its end when a newer rank is
  revealed; the final board's list rows too, the podium unchanged) and floats a
  green "+x" / red "−x" outside the row's right border, labelled "gained 3
  points", that fades about 2 s after the row settles. Reduced motion swaps the
  total instantly and keeps the "+x" static apart from the fade.
- `perfectRounds` — team id → how many rounds of the prior standings' block
  (see `GLOSSARY.md`, **Perfect round**) the team has a perfect round in: a
  `correct` verdict on every question of the round whose type has a meaningful
  correct rate (closest guess is left out; a round with no such question is never
  perfect; partial, incorrect and missing answers break it; a correct Clue answer
  on any clue and a slow quickfire answer count). Read from the session's fun fact
  answers by the shared `countPerfectRounds`. Present on the same boards as
  `pointsGained` (the results window) but never on the final board; lists only
  shown (capped) teams and leaves out teams with 0. `/display` draws one flickering
  🔥 per perfect round right of the total, labelled "2 perfect rounds"; static
  under reduced motion.

`leaderboardRevealCount` stays a separate display field: how many ranks,
counting up from last place, are revealed.

On the big screen the ranks reveal one per Advance as always; ranks 1 to 3
come in slower (a drumroll sound on the display, if sound is enabled).
Pressing Advance during an entrance cuts it to its end.
On the last leaderboard (shown once the quiz has ended, or during its last break)
ranks 1 to 3 stand on a coloured podium instead of in rows, one step per Advance;
once the winner's step has landed the display plays the fanfare and shoots
confetti. A reloaded display or a reconnect stays silent, as everywhere else.

**The phone's leaderboard (`phoneLeaderboard`).** The players view carries the
same `leaderboardBoard` description plus the reveal count (`{ board,
revealCount }`). The phone's leaderboard screen shows only the team's own row,
and only once the big screen has revealed that rank, so the phone never gives
away what the big screen is still building up to: "You're 4th", or "Joint 2nd"
for a tie group (from the competition rank). The phone vibrates once when that
row is revealed live and the team's trend is `up`; never on a first snapshot,
reconnect or Previous (the live-change rule), and never for a team with no
trend. A team outside a capped quickfire board has no row.

**The reveal's teams-correct count (`teamsCorrect`).** While a question's
`reveal` step is on air, the display view carries `{ correct, partial,
teamCount }` for that question, and `/display` draws it as a count-up "7 of 12
teams" with "+2 close" when `partial` is above 0. `correct` and `partial` count
the roster teams whose answer has that verdict (see Verdict in the glossary);
`teamCount` is every roster team, so teams that did not answer are in the
total. The counts come from the session's Scoring records (one of its **Live
results**; see the glossary for when they are read), so they follow hand
grades, lock grading and key fixes. It is `null` outside a reveal and on a
question whose type has no correct rate (today only closest_guess, whose
reveal already names the closest teams): no count follows the question type's
correct-rate setting.

**The break's fun facts (`funFacts`).** While the break screen is on air
(`screen.kind === 'break_intro'`; not over the leaderboard, not while
stepping through the block in break review) the Display screen carries
`funFacts: FunFact[]`; no other screen has the field, and the players and
admin views have no such field. Each fact is a typed object, not a sentence:
`/display` words it. The server builds the list in the shared `describeFunFacts`
module, in this order, and skips a fact with no data:

| `kind`                   | Fields                                                 | Meaning                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fastest_correct_answer` | `teamName`, `responseMs`, `question`                   | Quickest `correct` answer to a quickfire question or a speed round question that earns a Speed bonus (response time is a race only there); ties go to the first team in leaderboard name order |
| `toughest_question`      | `correctRate` (0-1), `question`                        | Lowest correct rate above 0 of the revealed questions, never the question `nobody_got_it` names; skipped when none is below 1; never a `closest_guess` question                   |
| `room_split`             | `correctRate` (0-1), `question`                        | Revealed question whose correct rate is closest to one half (strictly between 0 and 1); never a `closest_guess` question                                                          |
| `nobody_got_it`          | `question`                                             | First revealed question with no `correct` answer (a question nobody answered is skipped); never a `closest_guess` question                                                        |
| `clue_cracked_early`     | `teamNames`, `clue`, `question`                        | Clue question: the first revealed one whose earliest `correct` answer came on a clue before the last; names the teams that answered on that clue, in leaderboard name order           |
| `clue_last_gasp`         | `clue`, `question`                                     | Clue question: the first revealed one whose earliest `correct` answer came after clue 1; `clue` is that earliest clue. A Clue question nobody got is `nobody_got_it`'s                  |
| `clean_sweep`            | `teamNames`                                            | Teams that got every question of the last revealed block `correct`, in leaderboard name order; `closest_guess` questions of the block are not counted                             |
| `perfect_rounds`         | `teamCount`, `teamName?`                               | Teams with at least one Perfect round among the fully revealed rounds (a team counted once); `teamName` only when `teamCount` is 1; skipped at 0                                 |
| `joker_favourite_round`  | `roundNumber`, `roundTitle`, `teamCount`               | Jokers on only: the round most teams have as their joker, and how many; a tie goes to the earlier round; names no team                                                            |
| `joker_snubbed_round`    | `roundNumber`, `roundTitle`                            | Jokers on only: the first round no team has as its joker, never a round with a Clue question; skipped when every round is someone's joker; names no team                         |
| `joker_drawn_count`      | `teamCount`                                            | Jokers on only: how many teams got a drawn joker; skipped at 0; names no team                                                                                                     |
| `best_joker`             | `teamName`, `roundNumber`, `roundTitle`, `extraPoints` | Jokers on only: among joker rounds already revealed, the team whose joker added the most points (its raw points in that round); skipped at 0; ties go to leaderboard name order   |
| `joker_backfired`        | `teamName`, `roundNumber`, `roundTitle`                | Jokers on only: among joker rounds already revealed, the first team in leaderboard name order whose joker round, as it counts, scored less than each of its other revealed rounds |
| `bonus_awards_so_far`    | `counts: { category, count }[]`                        | Positive bonus awards per category, in category order (`shot`, `selfie`, `custom`)                                                                                                |
| `power_ups_so_far`       | `counts: { powerUp, count }[]`                         | Question power-ups bought for revealed questions by roster teams, per power-up in power-up order; the extra joker never counts (the joker facts cover it); names no team                         |
| `power_up_paid_off`      | `powerUp`, `hits`, `uses`                              | The question power-up with the best **Power-up hit rate** on revealed questions, among those used at least twice with a hit; a tie goes to more uses, then power-up order          |

`question` is `{ questionId, roundNumber, questionNumberInRound, prompt, answer }`;
`answer` is the current answer key's correct answer worded by `formatAnswer` (a
round can repeat one prompt over different media, so the prompt alone may not
say which question it was). `/display` shows it as an "Answer: …" line under the
prompt, cut off after two lines. The
correct rate is the stats page's definition: `correct` counts fully, `partial`
as its points' share of the question's points, over every roster team. A
`closest_guess` question has a single winner by design (ties aside), so its
correct rate says nothing and it always has a winner: it is left out of
`toughest_question`, `room_split` and `nobody_got_it`, and out of the
`clean_sweep` block (a block of only closest guesses has no sweep).
`fastest_correct_answer` reads only quickfire and speed round questions. The
facts about questions read only the blocks whose results are out, i.e. the
blocks before the block in play; the block in play, or in its break, contributes
nothing. That holds with **Early answer reveal** on too: the block in its break
has aired its answers but not its results, so a fact like `toughest_question`
would leak them.
At the first break nothing is revealed, so only `bonus_awards_so_far` and the
three joker facts that name no team can appear (and the list is `[]` when no
bonus was awarded and Jokers is off). The joker facts that name a team
(`best_joker`, `joker_backfired`) read only joker rounds whose questions are
all revealed, so no pick leaks before its leaderboard; the other three count
the roster's jokers and give no pick away. A bought extra joker counts as a
joker on its round in all five joker facts (a team may hold several). The
session holds the answers, bonus awards and power-up purchases (the Scoring records)
and re-reads them with the standings
at the end of every session write and when a session is placed, so the facts
follow hand grades and key fixes. A bonus award records its block when it is
awarded (the block's first question id): the block in play, else (a fresh round
intro, still showing the previous board) the block played just before it (read
from the progress, so also after a backend restart), else (before the
first block) the quiz's first block. Only awards made before this was recorded are
empty. The bonus awards in
Scoring records carry their team and that block.

The **`funFactsEnabled`** session setting (a boolean, default `true`, validated
by the partial-settings Zod schema, editable in the lobby only like every other
setting; a stored settings JSON without the field reads as on) turns all fun
facts off: the server then sends `funFacts: []` on the break screen too. The
`/control` lobby settings panel shows it as the "Fun facts on the break screen"
switch. There is no per-fact choice.

**Unlisted sessions.** The **`listed`** session setting (a boolean, default
`true`, validated by the partial-settings Zod schema, editable in the lobby only
like every other setting; a stored settings JSON without the field reads as
listed) keeps a session out of the game lists: `GET /sessions/public`, which
feeds the `/display` picker and the `/play` dropdown, leaves it out. Staff
still see it in the `/sessions` list, marked "Unlisted". Joining and
reconnecting by join code are unchanged. The start-session dialog and the
`/control` lobby settings panel show it as the "Show in the game list" switch.

**Power-ups settings.** Three session settings, validated by the partial-settings
Zod schema and editable in the lobby only like every other setting; a stored
settings JSON without them reads as off with the default table.
**`powerUpsEnabled`** (boolean, default `false`) switches power-ups on;
**`startingCoins`** (integer ≥ 0, default 2, `DEFAULT_STARTING_COINS`) is what every team starts with;
**`powerUps`** is a table of `{ cost, maxUses }` (integers ≥ 0) for each of
`fifty_fifty`, `first_letter`, `letter_count`, `pin_one`, `wider_margin`,
`ask_the_room` and `extra_joker`, where `maxUses: 0` means not offered. Defaults:
every power-up costs 2 and may be used once, except letter count (1), ask the room
(3) and the extra joker (6 with `showRoundOverview` on, 5 off; a session created without a table
gets the one matching its overview, and the settings form and a lobby settings
patch that changes only `showRoundOverview` move the cost with the overview while
it is still the default). The start dialog and the `/control` lobby settings
panel show them as a "Power-ups" tab.

**A quickfire session has none of this.** Its jokers, power-ups, coins (starting,
carried, awarded) and leagues are dropped: the start dialog and the lobby settings
panel hide the Jokers switch, the Power-ups tab and the league picker (the
question timer stays, prefilled with 30 seconds; a pub session's forms hide
it instead), and send no coin settings.
The server refuses, with a 400, `POST /sessions` or a settings `PATCH` that
names `jokersEnabled` or `powerUpsEnabled` true, any `startingCoins`, or any
`leagueIds`, and a coin award (`AWARD_BONUS` with `coins`) in such a session.
Only what a request names is checked, so a stored value never blocks an
unrelated edit. With no league a session brings no carried coins. Bonus awards,
the showdown, final-form feedback and the `fastest_correct_answer` fun fact work
as in any session. `ActiveSessionSummary.isQuickfire` makes the session pickers
show a "Quickfire" label.

A team's **coins** come from the Coin ledger (`coin-ledger.ts` in shared types): starting coins (only with
power-ups on) + carried coins + coin awards − purchase costs, never below 0.
Coins are shown (`coinsShown`) when power-ups are on or the team's balance is above 0;
`/play` and `/control` both ask that rule, so the Coins column appears in `/control`'s
Teams table whenever a phone would show coins, including carried coins with power-ups off.
The starting coins, the carried coins, the coin awards and the purchases all count.
The balance is sent as
`coins` in `JOIN_ACCEPTED`'s `teamView` (so a reconnect or backend restart reads it again), in
the team view after a purchase and in each `AdminTeamView`; the phone shows it beside its points on the leaderboard
screen and on the power-up overview, `/control`'s Teams table has a Coins column, the
power-up overview (status `power_up_overview`, see Statuses) opens with "You start with N coins. If your team rated all rounds of the
last pub quiz, you get 2 bonus coins. Earn more with shots and selfies.", and with
power-ups on each shot and selfie bonus rule reads "1 point + 2 coins". With them off, a phone whose
team holds carried coins gets "You have 2 coins for rating every round of your last
league night. Spend them on power-ups." instead (the big screen can't know).

**Carried coins.** A team that rated every round (a round rating from the break or
the final form; other feedback doesn't count) of the last ended session it took
part in that shares a league with this one brings 2 coins (`CARRIED_COINS`); a session in no league
brings none, and with two leagues the last session sharing either counts. It is
decided once, when the quiz leaves the lobby for every team on the roster and at
the join for a team that comes later, and stored in `session_carried_coins`, so
removing the league afterwards, a rejoin or a restart doesn't take it back.
It counts even with power-ups off: the phone then shows the coins (and "Two coins are
yours for rating every round of your last league night", from `hasCarriedCoin` in
`JOIN_ACCEPTED`) only to teams holding one, and the shop uses the session's
power-up table. Merging teams keeps it with the kept team.

**Coin awards.** Stored in `coin_awards` (team, session, `coins`, optional
`reason`, optional `bonus_award_id`). A shot or selfie bonus award with positive points in a session with
power-ups on writes a linked +2 coin award (`SHOT_SELFIE_COINS`) in the same flush; the foreign key
cascades, so deleting the bonus award deletes the coin award (and when the team
has already spent those coins, an unlinked coin award covers them, so the
balance never hides a debt), and editing its
points leaves it alone. Because the coins depend on the sign, an edit that turns a
shot or selfie bonus into a penalty, or the reverse, is refused (delete the award and
give a new one); a custom bonus never carries coins and can change sign. The bonus award form's **coins** field (an integer,
negative takes coins, up to 100 either way) shows the **total** coins the award gives and is
sent as `coins` on `AWARD_BONUS`; it is pre-filled with the 2 a shot or selfie earns, and left
out, `coins` means just what the award earns by itself. The Bonus award policy splits the total:
up to the earned 2 are the linked coin award (so a shot set to 0 coins stores none), the rest
is stored as its own unlinked coin award, with the form's reason if one was typed. With `points` 0 and `coins` set, only the coin award is
stored (no bonus award, no bonus toast, no category limit check). A coins value
in a session without power-ups is refused, and the form hides the field. A take of
more coins than the team has is refused whole, with its points: "That team has only N
coins to take", so a balance never hides a debt. The
session keeps each team's coin award sum in a cache (`SessionState.coinAwards`,
read from the table when the session is placed, so a restart gets it back) so the
snapshot's `coins` stay synchronous. The awarded team's phone hears
`COIN_AWARDED` (`{ coins, reason?, balance }`, a toast: the coins this award gave
in all, with the new balance), beside a fresh team view. The team view alone
(no toast) carries the coins when deleting a bonus award took its coin award with
it, when the quiz leaves the lobby (carried coins were just decided) and when the
lobby settings change. The balance never shows
below 0, even when a removed award's coins were already spent. The quiz master sees a
team's coin awards, oldest first with their reasons, under its bonus awards on
`/control`: `GET /sessions/:joinCode/teams/:teamId/bonus-awards` carries them as
`coinAwards` (`{ id, coins, reason?, createdAt }`). The list is read-only; to undo
one, give the opposite coins.

**Buying a power-up.** A team sends one event, `BUY_POWER_UP`
(`{ powerUp, questionId }`, players only, validated with Zod), for the question it
is answering. The server refuses, before storing anything, when: the question can
no longer be answered (a locked block, or a question not open yet; never a
showdown), the power-up does not work on the question (the type registry's
`powerUps` list, a 50/50 needs more than two options, and no question power-up
works in a quickfire round, where a tap locks the pick), the session does not
offer it (`maxUses: 0`), the team used it `maxUses` times already, it already ran
on this question, or the balance is below the cost. These rules are
`questionPurchaseRefusal` and `extraJokerPurchaseRefusal` (the Power-up offer) in shared types. A purchase works in a session with power-ups off
too, for a team that has coins. It is a row in the `purchases` table (team,
session, power-up, question or round, the cost paid, and the **stored effect** as
JSON, parsed on read by `purchaseEffectSchema`): the effect is drawn once at
purchase and never changes, so a reconnect or backend restart shows the same
thing. The balance subtracts the sum of the `cost` column through the Coin ledger,
nowhere else. The buying team's phones get a team view
(`purchases` and `coins`, the same in `JOIN_ACCEPTED`'s `teamView`); the admin
room is refreshed (the Coins column and the answer list). A later power-up adds a
member to `PurchaseEffect`/`purchaseEffectSchema`, a case to the effect builder in
`purchase-changes.ts` and the id to its question types' `powerUps`.

**Ask the room** (multiple choice) stores the whole-percent split of the other
teams' current answers at the moment of purchase (`askTheRoomSplit`, summing to 100)
as `{ kind: 'ask_the_room', split }`: no team count, right/wrong or names. It is
refused with "Waiting for more answers" (nothing charged) until 3 other teams have a
current answer that matches an option (the server refusal stays as the backstop).
The phone's button is greyed out as "Waiting for more answers" until the server
says it is ready: every time an answer lands on an open question, each connected
team gets a fresh `TEAM_VIEW` (its own phones only) whose
`roomReadyQuestionIds` lists the block in play's questions with the room ready,
ready meaning 3 _other_ teams have a matching answer. The join reply's team
view carries the same list, so a reconnect restores it. Only that flag per
question travels; the phone never learns how many
teams answered. The phone shows the split under the question, with options its
50/50 removed crossed out.

**Pin one** (sort and match) draws one item of the answer key with the injected
random source (`drawPin`) and stores `{ kind: 'pin_one', item, position }`: the item
belongs at `position` of the sort order, or of the match's right-hand column (the
right item beside left item `position`). The phone puts it there (`lockPin`), shows
it with a pin, and locks it: no drag handle or move buttons, and other items move
around it, also after a reconnect. The submitted answer is the phone's order; the
server does not check it against the pin.

**50/50** leaves ⌊n/2⌋ options, never fewer than two, and always the correct one
(`fiftyFiftyLeaveCount`, `drawRemovedOptions`); it is not offered on a two-option
question. Which options go is drawn once with the injected random source and stored
as `{ kind: 'fifty_fifty', removedOptions }`. The phone's power-ups list (a drawer on
mobile, which closes once a purchase goes through; a sidebar on desktop) puts the
power-ups usable right now first, each with its cost and an activate button. An
accepted purchase plays a short stamp naming the power-up and its cost (the team's
own action, so never on a load or reconnect), then the effect arrives: hints and
the room split ease in. The phone greys the removed options out, still in their
place and not selectable (also after a reconnect, from the purchases in
`JOIN_ACCEPTED`). A power-up already used never changes or resubmits the answer
and is never refunded: a key fix after a purchase refunds nothing, and the quiz
master gives the coin back with a coin award. `/control`'s answer list names the
power-ups each answer used (`AnswerView.powerUps`), and the big screen's reveal
shows the **power-up count** per question (`DisplayStatePayload.powerUpCounts`,
only when non-zero, no team names).

**First letter** and **letter count** work on free-text questions. First letter is the
answer key's literal first character; letter count is the key with each letter and
digit as `_`, spaces and punctuation kept (`textHint`). The hint is worked out from
the key at purchase time and stored as `{ kind, hint }`, so a later key fix doesn't
change what the team saw. The phone shows it above the answer box, also after a
reconnect.

**Wider margin** (Number only, not closest guess) grades the buying team against
`widenedMargin` of the question's margin: the value doubled in its unit, or
`DEFAULT_MARGIN` (10%) when the margin is 0 (exact only). It stores just
`{ kind: 'wider_margin' }`: the margin is derived from the question's current one
wherever it is used, so it follows a key fix. `AnswerService` grades that team's
answer with `withWiderMargin` at submit, and on a key fix or quickfire speed score
(`StoredAnswerRow.hasWiderMargin`). The phone shows the doubled margin text instead
of the question's. Buying after already submitting re-grades the team's answer at
once (`AnswerService.regradeForWiderMargin`, which keeps a grade at or above the
new score) and sends the team a fresh team view (`TEAM_VIEW`), so there is
nothing to resubmit. A **pin** bought after answering is different: the order sent
stays as it was until the team submits again, so when the answer given has the pinned item off its place, the phone adds "Submit again to
send the pinned order."

**Jokers.** The **`jokersEnabled`** session setting (a boolean, default `false`,
validated by the partial-settings Zod schema, editable in the lobby only like
every other setting; a stored settings JSON without the field reads as off) turns
on the joker pick. Jokers build on the round overview, so the settings refuse
`jokersEnabled: true` with `showRoundOverview: false` (the schema for a patch
naming both, the lobby settings change for a patch naming one of them against
the other as stored, and `POST /sessions`; each answers 400 "Jokers need the
round overview"). The `/control` lobby settings panel shows it as the "Jokers"
switch: turning it on turns the round overview on and disables that switch while
Jokers is on.

**Versus.** The **`versusEnabled`** switch and **`versusSides`** list (default off
and empty; a stored settings JSON without them reads the same, so no migration)
set up a Versus night (see the glossary). Each side is `{ id, name }`: the id is
generated by the form and stays when the side is renamed; the colour is not
stored, it is the side's position in the list mapped onto the fixed four-colour
palette `VERSUS_SIDE_COLORS`. While Versus is on there must be 2 to 4 sides with
trimmed, non-blank names that are unique ignoring case and unique ids of at most 64
characters (`versusSettingsRefusal`): the schema checks a patch naming both fields,
session creation checks the resolved settings (400, so `versusEnabled: true` with no
sides is refused), the lobby settings change checks the merged settings
(`SessionSettingsInvalidError`, 400). A quickfire quiz's session refuses
`versusEnabled: true` ("A quickfire session can't have Versus"; the forms don't
offer the switch there), and like every setting a Versus change is refused once
the quiz has started. The start dialog and the `/control` lobby settings panel
show the switch, one name field per side with its colour swatch, and add/remove
buttons (add stops at 4, remove at 2).

**Early answer reveal.** The **`earlyAnswerReveal`** switch (default off; a stored
settings JSON without it reads as off, so no migration) is the setting behind the
glossary's "Early answer reveal"; it makes the answers air between the lock and the break and the break lead on to the leaderboard. It is pub-quiz
only: a quickfire quiz's session refuses `earlyAnswerReveal: true` (400 on
`POST /sessions` and on the lobby settings change, "A quickfire session can't
show answers before the break"; `quizModeAllows(mode, 'earlyAnswerReveal')`), and
like every setting it is refused once the quiz has started. The start dialog and
the `/control` lobby settings panel show it as "Show correct answers before
break", for pub quizzes only.

_A team's side._ The side a team picked is a nullable `side_id` on its
`game_session_teams` row (a `VersusSide.id`), cached in
`SessionState.teamSides` (read when the session is placed, updated on a pick, a
kick or leave, and when Versus goes off). The `PICK_SIDE` event is covered under
the client events below. Three settings rules depend on picks: turning Versus
off clears every team's side in the same write (each connected phone gets
a `TEAM_VIEW` with `sideId: null`); a settings change that removes a side
a team is on is refused with "Can't remove a side while a team is on it"
(`SessionSettingsInvalidError`); and turning Versus on in the lobby needs no event,
since a phone with Versus on and no side shows the side picker. **Start quiz** (not End quiz) is
refused with "Every team needs a side before the quiz can start" while Versus is on
and any roster team has no side (the leaderboard lists the roster, so a team that
has not rejoined since a backend restart counts too); `/control` shows it like
other refused presses. A kicked or departed team's roster row, and so its side,
is deleted: if it rejoins it picks again.

With Jokers on, `ADVANCE` from `round_overview` goes to `joker_pick` and `ADVANCE`
from there to the first round's `round_intro`; `PREVIOUS` from `joker_pick` goes
back to `round_overview`. The pick is open exactly while the status is
`joker_pick` and its **joker pick deadline** is armed: the Settle step sets the
deadline to a fixed 60 seconds from the move into the pick (a move that stays on
it, such as showing the join overlay, keeps it; a restart re-arms a full minute,
like the lock countdown), the Session broadcaster arms the third phase timer
from it, and its expiry presses `ADVANCE` through Commit a move. Leaving the pick
by any route closes it: every team on the stored roster without a joker is given
one drawn with equal chance among the rounds with no opened question (the
random source is injected so tests are deterministic), and the connected teams
are told their joker.

`PREVIOUS` from round 0's `round_intro` goes back to `joker_pick` when Jokers is
on (to `round_overview`, `power_up_overview` or `rules` otherwise, as before) and **reopens** the pick with a
fresh 60-second deadline. Entering the pick clears every drawn joker (those
teams get a real chance to choose, and a fresh draw if they still don't) and
tells the connected teams concerned they have none; chosen and quiz-master-set
jokers are kept. A reopened pick lists, on the phones and the big screen, only
the rounds with no opened question, and `PICK_JOKER` for any other round is
refused, so a team cannot double a round whose questions it has seen; draws use
the same rule. A kept joker on a started round stays, but can only be moved to a
pickable round.

**Not-doubled rounds are never doubled.** A round that has a Clue question, or
that the quiz author marked "Can't be doubled" (`Round.notDoubled`, off by
default; an editor checkbox hidden in a quickfire quiz, or the CSV's
`not_doubled` column), is a Not-doubled round (`canBeDoubled`,
`shared/types/src/doubled-rounds.ts`): it can't be a joker round or take an
extra joker. `PICK_JOKER` and `SET_TEAM_JOKER` refuse it ("That round
can't be a joker round"), draws and redraws skip it, and `settableJokerRounds`
leaves it out. The joker pick still lists it, with `canBeJoker: false` on its
`JokerPickRound`: the phone shows it as a disabled card ("Can't be your joker")
and the big screen marks it "Can't be a joker". `BUY_POWER_UP` for an extra
joker refuses it ("Can't be used on this round"; checked after the next-round
refusal). The players view's `notDoubledRounds` (`{ roundId, roundNumber }` for every
Not-doubled round, whatever the status) feeds the phone's Extra joker
card, which says "Can't be used on Round 3 or Round 5" all session. When no
round can be a joker round (`playsJokers` is false), the session plays as if
Jokers were off: `getGameContext` reports `jokersEnabled: false`, so `ADVANCE`
from `round_overview` goes straight to the first round's `round_intro`, and the snapshot's `quizStructure.hasJokerPick`
is false, so the rules screen leaves out the joker line (`settings.jokersEnabled`
stays as stored, for the lobby settings form). It is read from the
quiz as it stands, not stored: a live edit that later makes a round of an
all-Not-doubled quiz eligible lets `PREVIOUS` from round 0's intro open the pick then
(accepted, as the case needs both). A Live edit save that
would make a round a team doubles (its joker round, a choice saved while the
pick is open included, or a round it bought an extra joker for) a Not-doubled
round is refused with a 409 (`findNotDoubledOnDoubledRounds`): a new Clue
question, a question changed to Clue, one moved in, or the round newly marked
"Can't be doubled". Unmarking is always allowed. A round is followed by its questions,
as the jokers are. Jokers and extra jokers already on a Clue round when this
rule shipped, and ended sessions, are left as they were.

While the status is `joker_pick`, the `/control` teams panel shows "N/M picked":
the teams whose joker is `chosen` out of the whole roster (drawn and quiz-master-set
jokers do not count). A team's share of max points on the team pages is capped at
100%, since a joker can take its doubled total past the quiz's raw maximum.

**Known limits.** After a backend restart during the pick, the deadline is
re-armed a full 60 seconds, not restored to the time that was left. The 2× stamp
on the big-screen leaderboard is missing after a restart until the next block's
first question opens, because the prior standings it is derived from live in
memory only; the totals themselves are unaffected.

`PICK_JOKER` — `{ roundId }` (players only) — saves the team's **joker**: the
round whose points will count double. It is accepted only while the pick is open
and for a round with no opened question; the ack is the result, with "The joker
pick is not open", "That round cannot be your joker: it has already started" or
"Join a team before picking a joker" as the reasons. Picking again replaces the
choice (last write wins). One row is kept per (session, team) in
`session_team_jokers` (unique on both, cascading from both and from the round),
with the round and a `source` of `chosen`, `drawn` or `set_by_quiz_master`; it
is not stored on the roster row because a kick deletes that row and the joker
must survive a kick and a rejoin. It goes through the session write as a change
that touches scores. The players room is told nothing, and the big screen is sent
a fresh view of itself with the team added to `pickedTeamIds` (never the round):
the server sends a `TEAM_VIEW` (its `joker` is `{ roundId, source } | null`) to the
team's own connected phones, the join reply's team view carries the team's `joker`
(so a reconnect, a second phone or a rejoin after a kick restores it), and the admin room and the big screen alone get a fresh
`STATE_UPDATED`. A team's joker round is never sent to another team's phone or
the big screen. The service that
reads and writes it is `JokerService` (`apps/backend/src/joker/`), and the pure
rules (pickable rounds, the draw, who may choose) are in
`shared/types/src/joker.ts`. A joker's doubling of points is derived, never
stored on answers (ADR 0004).

**Joker scoring.** A team's answer points in its joker round count double
everywhere scores are summed; bonus awards never do, and an answer's stored
`points_awarded` is never changed. Two places apply it, so every total agrees:
`roundPointsQuery` in `StandingsService` (SQL: an answer whose round is the
team's joker round counts twice) feeds the standings, round points, quiz
points, the Session result, the sessions list's winner total and the league
table and team page, and `countedPoints` doubles the cells of the Scoresheet
and the team's night (`Night` answers carry `isJoker`). Hand grades, key fixes
and joker changes therefore move the totals with no rewrite. Ties, placings and
showdowns are decided on the doubled totals; the showdown guess itself is not a
round and is never doubled. Correct rate, the Question outcome, the fun facts,
the round table's `pointsPercent`, the difficulty label and the session's max
points read the raw stored points, so a bet does not distort how hard the
questions were. Each `roundPoints` entry of a leaderboard row carries `isJoker`,
which `/control` draws as a 🃏 beside the round's (doubled) points.

`SET_TEAM_JOKER` — `{ teamId, roundId }` (admin only) — lets the quiz master give
a team a round as its joker, whatever the team had; the stored `source` becomes
`set_by_quiz_master`. It is accepted when the session plays with Jokers, the pick
has opened (the status is `joker_pick` or later; the pick may since have closed)
and the round has no opened question, so a team can still be moved until its new
round starts. It is refused, storing nothing, for a team not on the roster, a
round that has started or is not in the quiz, a session without Jokers, or a quiz
that has not reached the pick ("That round cannot be the joker: it has already
started, or the joker pick has not opened", "Team N is not in this session"). It
is a session write that touches scores, like `PICK_JOKER`, and is delivered the
same way: a `TEAM_VIEW` to that team's own connected phones and a fresh
`STATE_UPDATED` to the admin room alone. The team can pick again while the pick is
still open, which replaces the quiz master's choice.

**Extra joker.** `BUY_POWER_UP` with `{ powerUp: 'extra_joker', roundId }`
doubles a round for the buying team, with or without Jokers. Only the round
on offer can be bought (`extraJokerRoundId`: the first round with no opened
question whose intro has not been on air: any status after the joker pick has
the current round's intro on air or past, so only later rounds are offered; any
time before that intro from the rules on, mid-block included, but never in the
lobby, where the settings can still turn power-ups off under a purchase, and never a quickfire round: when the next
round is one, nothing is offered); a round that is the team's joker round or already has an
extra joker is refused ("That round is already doubled"), as are the usual
limit and coin refusals. The purchase row stores `roundId` (no `questionId`)
and the effect `{ kind: 'extra_joker' }`. Scoring treats a round as doubled
when the team has a joker row or an extra-joker purchase on it (the same SQL
step as the joker, so no round counts more than double; bonus awards never
double), and the round's cell carries `isJoker`. A joker can't be put on a round
the team holds an extra joker for: `PICK_JOKER` and `SET_TEAM_JOKER` refuse it
and draws skip it, also the redraw after a live edit. The players view carries `extraJokerOffer`
(`{ roundId, roundNumber, title, canBeDoubled }`, title `""` with the round overview off or not yet on air (`lobby`, `rules`; `visibleRoundTitle`), `canBeDoubled` false for a Not-doubled round, or
`null`); the phone's Extra joker card offers "Activate for the next round: _Title_"
(or "Round N" when the title is empty) from it. A bought extra joker gets everything
a joker round gets on that team's phone: the joker line and picker heading, the joker
moment on its intro, the joker border and the extra points on the reveal.

A Live edit save moves an extra joker with its round the way it moves the quiz
master's joker (its **Round identity**: a round is its row, so both stay on it
wherever it moves; the extra jokers are re-pointed before the jokers, inside
the same save). The two differ when the
round is gone: a joker is redrawn because every team must hold one, but an extra
joker is optional, so it is removed and its cost handed back (the balance is
worked out from the purchase rows; the save stores the surviving extra jokers
again from the session's cache of purchases, since the database drops a deleted
round's purchases). Every team that held an extra joker is then sent a team view so its coins
and purchases stay right.

**One joker per team.** In a session with Jokers every team always holds exactly
one joker:

- A team that joins during `joker_pick` gets the picker like everyone else.
- A team that joins after the pick closed (the status is past `joker_pick`) and
  holds no joker is drawn one with equal chance among the rounds with no opened
  question, stored as `drawn`. `JOIN_ACCEPTED` carries the joker the team held
  before the draw (`null`), and a `TEAM_VIEW` with the drawn joker follows, so the
  phone toasts "A joker was drawn for your team". A team that joins before the pick
  opens is drawn one when the pick closes, like the rest.
- A team that is kicked and rejoins with its name and code gets its joker back:
  the joker row is not the roster row.
- A Live edit save keeps jokers on their rounds inside the same save. A round is
  its row, so a round moved by a reorder takes its jokers with it, and a joker
  whose round is deleted is
  redrawn from the rounds with no opened question, stored as `drawn`. Every team
  whose joker moved or was redrawn, and every team holding a joker (its round's
  number or title may have shifted), gets a `TEAM_VIEW`.

The phone shows a toast when a live `TEAM_VIEW` brings a joker the team did not
pick and does not already hold: "Your joker was changed by the quiz master"
(`set_by_quiz_master`) or "A joker was drawn for your team" (`drawn`). The team's
own pick (`chosen`), a joker it already holds (closing the pick re-sends every
joker), and the joker the join reply's team view carries on a reconnect or rejoin
only update the joker line, never toast.

The team view carries the rounds that count double for the team
(`doubledRounds`: the joker round and any extra jokers, by round id, number and
title, in quiz order; `""` for a round bought blind) and, per scored answer in
one of them, the extra points the joker adds (`jokerExtras`, by question id). Both
are worked out on the server; the phone only displays them.

The phone screen for the pick is `{ kind: 'joker_pick', isOpen }`: the picker while
`isOpen`, and the team's joker with "Look at the screen" once the pick has closed.
Every phone whose team has a doubled round (its joker or an extra joker) shows a
**joker line** beside the team name for each ("🃏 Round 4 — Music scores double"),
and the question picker's heading for that round reads "🃏 Music · 2×", shown even
when it is the block's only round. The phone names a joker round from `jokerRounds`
in the players view and an extra joker's from its `PurchaseView.round`, which only
that team's phones get (title `""` with the round overview off or not yet on air: the line then reads
"Round 4 scores double"). Once a doubled round's block has been revealed (a question
of it is among `pastRevealedQuestions`, or the quiz has `ended`) the line reads
"scored double"; the phone derives this from the view, no event carries it.

While the phone shows a question of a doubled round, in every block browser mode
(`answering`, `locked`, `revealing`), the browser wears a **joker border**; other
rounds' questions in the same block never do. The `round_title` phone screen
carries `roundNumber` (the 1-based round it introduces) so the phone can tell
whether the card is its joker round's: on `round_intro` it plays a "2× POINTS" joker
card (a one-off effect: only when the quiz moves forward onto the intro on a
connected phone, never on a load, reconnect or `PREVIOUS`, like the "Locked" stamp;
reduced motion drops the spin and scale), and on `break_round_intro` and
`reveal_intro` it shows a static joker badge.

`/display` (`BreakIntroScreen`, via `FunFactRotator`) first shows the break card
as it was before fun facts; the first fact appears `FUN_FACT_START_DELAY_MS`
(30 s) after the rotator mounts, then it shows one fact at a time under the
BREAK heading and moves to the next every `FUN_FACT_ROTATE_MS` (8 s), fading in
unless the viewer prefers reduced motion. The wait is a client-side timer from
mount, so reloading `/display` during a break restarts it. A single fact stays
put; an empty list draws nothing, leaving the break card as before. The bonus
list sits in its own column on the right, so a long fact grows the main column
and never pushes the bonuses off screen.

**The phone's verdict card.** When the big screen lands on a revealed question
(a live forward move: not on connect or reconnect, not on Previous), every
phone shows a card for about three seconds that never blocks input: "✓ Correct
+2", "Close! +3" (a `partial` verdict, with the actual points), "✗ +0", or
"No answer". It does not depend on the phone's auto-advance setting and is
built from the team's own answer data; only a `correct` verdict vibrates. For a
closest_guess question it appears when the answer step comes on air.

On the phone's block browser, a revealed question's "Your answer" is coloured by
the same Verdict: green for `correct` (even when speed scoring scaled the points
down), cyan for `partial`, magenta for `incorrect`, no answer or not yet graded.
The "n / max points" line is unchanged.

### Events

Every event is declared once, in the **protocol map**
(`shared/types/src/socket-protocol.ts`): its wire name (the `SOCKET_EVENTS`
constants), its payload and, for client → server events, what its
acknowledgement carries. The map is types only. The clients open sockets typed
by it (`socket.io-client`'s generics), so a wrong payload, a wrong
acknowledgement type or a listener typed against the wrong view is a compile
error. `STATE_SYNC` and `STATE_UPDATED` are declared per room, so a socket
connected as `players` receives `PlayersStatePayload` on them and nothing else.

Server → client: `STATE_SYNC`, `STATE_UPDATED` (both per room), `JOIN_ACCEPTED` (the team's identity: `teamId`, `teamToken`, `teamCode`,
`teamName`, plus its `teamView`, and nothing else),
`ANSWERS_UPDATED` (admin only — contains answer values),
`PRESENTER_CONTEXT_UPDATED` (admin only — host notes and next-screen preview;
`currentQuestionNotes`, the **Question notes** of the question the on-air
screen shows (asked, locking, break review or reveal), without the `{…}` settings
group (`questionNotesOf`), and `currentRoundNote`, the **Round note** of the round
whose intro, break round intro or reveal intro is on air; each `null` on every
other screen, decided from the on-air screen in `screen-preview.util.ts`),
`TEAM_VIEW` (the **Team view**, `OwnTeamView`, to a changed team's own socket
only, after the room broadcasts; `JOIN_ACCEPTED` carries the same view as
`teamView`, built by the same projection; it carries everything a team's phones
may know about the team: answers, bonus awards, round ratings, feedback,
session ratings, player count, joker, side, doubled rounds, coins, purchases
and Ask the room readiness; every change lists its team, so a round rating,
a feedback send and a session rating send the rating team's phones a team view
too, and the acknowledgements of those writes (and of the player count and
joker pick) only report success; see Jokers above,
`PICK_SIDE` and Coin awards; a disconnected team catches up on rejoin; the
grades of the block in play stay blank, with no points, verdict or graded time,
until `reveal_intro` or `reveal` (or the quiz has ended), so no answer or grade
change can reveal a verdict early),
`BONUS_AWARDED` (one fresh award: a toast only, the award itself arrives in the
team view sent beside it), `COIN_AWARDED` (a toast only; see Coin awards above),
`SESSION_CLOSED`, `TEAM_KICKED` (no
payload), plus the connection's `exception` message.

Client → server: `ADMIN_ACTION`, `GRADE_ANSWER`, `SET_SPEED_BONUS` (`{ answerId, speedBonus }`; see [Speed rounds](#speed-rounds)), `KICK_TEAM`, `SET_TEAM_PLAYER_COUNT`, `SET_TEAM_JOKER`, `AWARD_BONUS`,
`SET_BREAK_END_TIME`, `SET_DISPLAY_TEXT_SCALE`, `SET_DISPLAY_SOUND_MUTED`
(`{ isDisplaySoundMuted: boolean }`) and `CREATE_SHOWDOWN_ROUND` (admin only); `JOIN_PLAYERS`, `SUBMIT_ANSWER`, `LEAVE_SESSION`, `RATE_ROUND`,
`SEND_FEEDBACK`, `RATE_SESSION`, `SET_PLAYER_COUNT`, `PICK_JOKER`, `PICK_SIDE`, `BUY_POWER_UP` and `SUBMIT_SHOWDOWN_GUESS` (players only); `REPORT_MEDIA_UNPLAYABLE` (`{ mediaUrl }`, display only: see Unplayable video above). Every one is
acknowledged with `AckResult`. Room
membership is checked server-side on every handler; violations raise
`WsException`. Quiz listing/creation and session lifecycle (list, start,
close) now go over REST (`/quizzes`, `/sessions`) rather than sockets — see
[Sessions](#sessions-running-multiple-quizzes-at-once).

Each event's declaration (`socket-event-declarations.ts`) can name the session
change the event makes (`change`) and a `fallbackRefusal`; the gateway's
dispatch step runs a declared change through the session write after
validation, session lookup and room authorization. Every gateway-dispatched
event except `JOIN_PLAYERS` is declared this way (`ADMIN_ACTION`'s change is the
move pipeline's commit); join's handler still calls the game state class,
which writes, then builds the join reply. No protocol change.

**Rate limit.** Every client-to-server event counts against its connection's
window of 60 events per 10 seconds (`event-rate-limit.util.ts`, run first in
`dispatchSocketEvent`, malformed events included); past it the event is
refused with "Too many requests — slow down and try again" and the window
clears 10 seconds after it opened. It is per connection, not per IP, so a
script can still open more connections: the client IP behind the host's proxy
is not trusted here, and limiting a shared address would lock a whole venue out.

`RATE_ROUND` — `{ roundId, stars }`, `stars` 1–5 in half-star steps (Zod-validated) —
saves a team's **round rating** for one round of the break card or the final form. The ack is the
result: `{ success: true }` once saved, or an error with a reason — "Feedback is off
for this session" when `collectFeedback` is off, "This round
can't be rated right now" when the round isn't in the feedback field's list (a
round outside the current block, a status that is neither a break nor `ended`, or a showdown still being played), or a
validation error for stars outside 1–5 or between half stars. The team is the one whose socket sent
it. One rating is kept per (session, round, team); rating again overwrites it
(last write wins). Its check and its store run inside the session write; nothing
is broadcast and no scores change.

`SEND_FEEDBACK` — `{ comment, topics }` — saves the team's "Anything else?" comment
and **topic suggestions** from the final form. `comment` is a string of at most
1000 characters; `topics` is a list of at most 10 strings of at most 60 characters
each. Topics are trimmed and empty or whitespace-only ones dropped _before_ the limits
are checked, then saved; anything over a limit is refused by Zod validation. The
ack is the result: `{ success: true }` once saved, or an error with a reason —
"Feedback is off for this session" when `collectFeedback` is off,
"Feedback can't be sent right now" unless the session is `ended` with the final form
open (so before `ended`, in a break, and while a showdown is still being played are
all refused). One row is kept per (session, team) in `session_feedback` (`comment`
text, `topics` a JSON string array that is parsed with Zod on read, never cast), and
sending again replaces the comment and topics; the row's pacing and felt-difficulty
answers are kept. Like `RATE_ROUND` its check and its store run inside the
session write; nothing is broadcast and no scores change. Stepping back
out of `ended` keeps the row.

`RATE_SESSION` — `{ scale, value }`, `scale` `pacing` or `feltDifficulty` and `value`
one of that scale's three values (`too_slow` / `just_right` / `too_fast`, or
`too_easy` / `just_right` / `too_hard`), Zod-validated by `rateSessionPayloadSchema`
in shared types, so a value from the other scale or `null` is refused — saves the
team's **pacing** or **felt difficulty** answer from the final form. It follows the
final form's accept rule, with `SEND_FEEDBACK`'s reasons: "Feedback is off for this
session" when `collectFeedback` is off, "Feedback can't be sent right now" unless the
final form is open (before `ended`, in a break, a showdown still being played).
Answers are anonymous like round ratings. **Storage:** they live on the team's
`session_feedback` row as two nullable columns, `pacing` and `felt_difficulty` (text
checked against the scale's values), rather than a table of their own, so a team
merge carries them with the rest of the row. Each scale is written on its own
(last write wins) without touching the comment, the topics or the other scale; a row
first created by an answer starts with an empty comment and no topics, which the
stats page's comment list already skips. Answering leaves the row's `updated_at`
alone, since it dates the comment staff see. Like `SEND_FEEDBACK` its check and its
store run inside the session write, nothing is broadcast and no scores change, and stepping back out of `ended` keeps it.

`SET_PLAYER_COUNT` — `{ playerCount }` — saves the team's **player count**: how many
players it brought to this session. `playerCount` must be a whole number from 1 to 20
(Zod-validated, so 0, 21, 2.5 and a string are refused). The ack is the result:
`{ success: true }` once saved, or an error with a reason — "Join a team before
reporting your player count" for a socket with no team link. It is allowed at any
status, in the lobby and mid-quiz alike, and never touches scores. One row is kept per
(session, team) in `session_player_counts` (unique on both, cascading from both);
it is not stored on the roster row because a kick deletes that row and the count must
survive a kick and a rejoin. Setting it again replaces the number (last write wins);
there is no way to clear it back to unknown. It goes through the session write,
declaring that it doesn't change scores, and broadcasts no room view: the display view
and the players view are untouched. Instead the server sends a team view
(`playerCount`) to the team's connected phone only, so a team's count never reaches another team.
The service that reads and writes it is `PlayerCountService`
(`apps/backend/src/player-count/`).

`PICK_SIDE` — `{ sideId }` (players only) — picks or switches the team's own
**side** in a Versus session. Allowed in the lobby, and at any status while the
team has no side (a late join, or Versus just turned on); refused with "Sides are
locked once the quiz has started; ask the quiz master to move you" once the quiz
has started and the team has a side, with "That side is not in this session" for an
unknown id, "This session is not played with Versus" without Versus, and "Join a
team before picking a side" for a socket with no team. It goes through the session
write, declares that it doesn't change scores, and broadcasts a fresh view to all
rooms (the roster shows the side). The team's own connected phones get a
`TEAM_VIEW` carrying `sideId` (`string | null`), and the join reply's team view
carries it too, so a reconnect or rejoin restores it. Only the
admin view's `teams` entries (`AdminTeamView.sideId`) carry a team's side; the
display and players views don't (they carry the side standings, below). The phone shows a side picker (not a
status; it covers that phone only) while Versus is on and the team has no side, a
side badge next to the team name, and in the lobby the badge reopens the picker.

`SET_TEAM_SIDE` — `{ teamId, sideId }` (admin room only, so admins and
moderators; refused with "Only admin clients may move a team to a side" from any
other) — moves a roster team to another side at any status, including mid-quiz,
to fix a team that tapped the wrong side. Refused with "That side is not in this
session" for an unknown id, "This session is not played with Versus" without
Versus, and "Team N is not in this session" for a team not on the roster. It
goes through the session write and changes no scores; the team's phones get a
`TEAM_VIEW` and every room a fresh view, as for `PICK_SIDE`. `/control`
shows a side select on each roster row while Versus is on.

**Side standings** (`describeSideStandings` in `shared/types/src/side-standings.ts`,
pure). From the full leaderboard entries, each team's side and the session's sides it
returns `{ sides, isTied }`: per side in side order `id`, `name`, `colorIndex`,
`teamCount`, `average` (the counted teams' mean total as it is, negative included;
`null` with no counted team), `share` and `isLeading`. A team counts when it is on the
leaderboard (roster teams only, so a kicked or departed team is out) and has a side.
`share` is the average floored at 0 over the sum of floored averages, an equal split
when that sum is 0, and 0 for an empty side once others have scored. `isTied` is true
when more than one side leads. The views carry it computed from session state on every
emit, so a pick or move shows without a scores change: the players view in
`phoneLeaderboard.sideStandings` and the admin view as `sideStandings`; nothing is
sent with Versus off. The phone shows the bar on its leaderboard screen with its own
side highlighted ("No teams" on an empty side), and `/control` shows it above the
Teams table. The same function is run over the prior standings' board for the prior
split. Once the session has ended (status `ended`) a roster team that never **took
part** (no answer or bonus, `session.tookPartTeamIds`, read with the live results from
`EndedSessionsRead.participants`) is left out of its side's average in every view; while
the session runs every roster team counts.

On the big screen (display view, nothing sent with Versus off) the `lobby` screen
carries `sideCounts` (`{ id, name, colorIndex, teamCount }` per side, side order) and the
`leaderboard` screen carries `sideStandings` (current), `priorSideStandings` (only when
there are prior standings, so absent for a screen after a backend restart) and `sideIds`
(shown team id -> side id, for the row's colour dot). `/display` and the phone
leaderboard draw no bar while `revealCount` is below the number of ranks on the board, and
the current split once every rank is revealed (`priorSideStandings` is unused for now).
The `ended` screen carries `sideStandings` too: it shows "`<side>` wins" (the one leading
side) or "It's a tie" (`isTied`) above the bar, under "Quiz complete!"; with no counted
team (`sideStandingsWinner` says `none`) there is no winner line. Nothing is
stored; the standings are recomputed on every emit, so a grade changed after the end
that flips the lead changes the winner shown.

`SET_TEAM_PLAYER_COUNT` — `{ teamId, playerCount }` — lets the quiz master or a
moderator set or correct any team's player count from the Teams panel at any status.
It is admin-room gated like `KICK_TEAM` (so it is allowed for admins and moderators
and refused, with "Only admin clients may set a team’s player count", from any other
room) and uses the same Zod validation as `SET_PLAYER_COUNT` (a whole number from 1
to 20). The ack is the result: `{ success: true }` once saved, or an error with a
reason — "Team N is not in this session" for a team that was never on this session's
roster. A team removed by a kick or leave still counts if it left a record: a reported
number, or graded answers or bonus awards (the standings' record of a departed team).
A team removed before it left any record is not recoverable and is refused. Both
player count events are refused once the session is closed (its state is evicted, so the
write fails with an unknown-session error). It writes the same per-team, per-session row as the
phone's event (last write wins, so the team's later report overwrites the correction
and vice versa) and reaches the team's phones through the same team view; a team with no connected phone gets the number on its next join. The
big screen and the players view are untouched. The admin room alone is sent a fresh
`STATE_UPDATED` (the outcome's `shouldBroadcastAdminState`), after this event and
after a team's own `SET_PLAYER_COUNT`, so an open `/control` shows the new number.

**Player count in the admin view.** Each entry of the admin view's `teams` (an
`AdminTeamView`) carries, besides `teamId`, `teamName` and `isConnected`,
`playerCount` (`number | null`, null until the team or the quiz master has set one) and
`isOverPlayerCap` (`boolean`). The server sets `isOverPlayerCap` when `playerCount`
is above the session's `maxPlayersPerTeam` setting, so changing that setting in the
lobby changes the flag and `/control` doesn't repeat the rule. The display and
players views keep the plain `TeamView` entries without either field. The session
caches the counts (`SessionState.playerCounts`, filled as teams join and as counts
are set) so the view stays synchronous; the database row remains the source of truth.
The flag is information only: no penalty is applied, and the quiz master can still
give the house-rules penalty as a bonus award.

Answer _content_ only ever goes to the admin room and the answering team
itself — the display and other players just see counts.

## Answer Lifecycle

1. **Submit** — a player sends `SUBMIT_ANSWER` for any question in
   `blockQuestions`. The server rejects submissions for questions outside the
   open block ("Answers are locked for this question") — locking is enforced
   server-side, not just hidden in the UI. The answer is graded against the
   question as the session holds it (the same copy the big screen, lock-time
   grading and key fixes use), never re-read from the question table; hand
   grading likewise looks the answer's question up in the session and refuses an
   answer to a question the session doesn't hold.
2. **Upsert** — answers are keyed `(gameSession, question, team)`;
   re-submitting overwrites (last-write-wins is the desired pub-quiz behavior).
   The one exception is the Clue question (`clues`): its answer records the
   clue it was locked in on (`answers.clue`, the highest clue shown when it was
   created or its value last changed), and a resubmission with a different
   value is refused ("Your answer is locked in: a new clue has been shown")
   once that clue is below the highest clue shown. An unchanged resubmission is
   accepted and keeps its clue; answers on the last clue stay changeable until
   the block locks; a team that hasn't answered can still answer later, at the
   highest clue's value. A blank answer or "I don't know" says nothing, so it
   never freezes: the phone's "Clear my answer" button (shown while a clue is
   left to show) submits a blank, and the team can answer again on a later
   clue at that clue's value.
3. **Acknowledge** — the submit acknowledgement settles the phone's pending
   answer (a refused submit shows its reason); the saved answer itself reaches
   every phone of the submitting team, the submitting one included, in the
   `TEAM_VIEW` sent right after, which drives the phone's checkmarks and its
   short "Saved ✓" (an accepted submit only, never a refused one); the admin room gets the full `ANSWERS_UPDATED`
   list; everyone gets a fresh snapshot whose `answeredTeamIds` drives the
   admin's per-team ✓ marks and the display's "X of Y teams answered" counter.
4. **Grade** — the admin can grade an answer as soon as it arrives (0 / half
   / full points, where half is exactly half the question's points: 0.5 on a
   1-point question), and must finish any remaining grading in the `break`:
   leaving it is refused while an answer in the block is ungraded. (A Clue
   answer has no half button: `/control` shows wrong and right, where right is
   the answer's clue value; any other amount goes through Custom, and is judged
   correct at or above that value, partial below it.) If a team
   changes a hand-graded (`free_text`) answer, its grade is cleared,
   since it belonged to the old value. Grades are written to the answer row;
   grading an answer twice is prevented in the UI. Exception: `closest_guess` answers are graded automatically once the
   block locks and reject a manual `GRADE_ANSWER` until then — see
   [Question Types](#question-types).
5. **Bonus points** — separately from per-question grading, the admin can
   award ad-hoc bonus points (`AWARD_BONUS`; categories like `shot`, `selfie`,
   `custom`) to a team at any time, also folded into the leaderboard. The
   awarded team's phone shows a toast for a new award (category, signed points
   and, for `custom`, the reason; about 8 seconds, success-styled for a bonus,
   plain for a penalty) — not for edits, deletions or awards restored on
   rejoin, which only appear in the bonus drawer. In a session with power-ups
   the form also has a coins field, and a shot or selfie comes with +2 coins
   (see Coin awards under the session settings).
   A hand grade (`GRADE_ANSWER`), a bonus and a showdown's points are whole or
   half points: the server refuses any other decimal, because the points
   columns are single-precision and a value like 0.3 would come back in totals
   as float noise.
   The quiz master gets a success toast on `/control` once the server accepts
   the award (e.g. "+1 Selfie → The Quizzly Bears"), whether or not the team's
   phone is connected; a refused award shows only the error toast and the
   dialog stays open.
6. **Leaderboard** — recomputed from graded points plus bonus awards after
   every change and broadcast to all rooms; shown whenever the admin toggles
   it.

### Speed rounds

A round the quiz author marks **Speed round** (`Round.speedRound`, off by
default; an editor checkbox hidden in a quickfire quiz, or the CSV's
`speed_round` column) races its questions: on each one, the three fastest
`correct` answers earn a **Speed bonus** of 0.5 points (`SPEED_BONUS_POINTS`,
`SPEED_BONUS_PLACES` in `shared/types/src/speed-bonus.ts`). Teams tied to the
millisecond on third all earn it; with fewer than three right answers only
those do. A quickfire quiz has none: the draft save refuses the mark there ("A
quickfire quiz has no speed rounds").

- **Which rounds race, per session.** Each session keeps its own copy of the
  quiz's speed rounds (`game_sessions.speed_round_ids`), copied when it is
  created and again on every quiz save while it is unfinished
  (`SeedService.syncSpeedRoundIds`, run inside the Live edit hold before any
  session's standings read). The mark can change on any round, a played one
  too: a lobby or live session follows it at once (its leaderboard, answer
  lists and team views are rescored in the same save), while an ended session
  keeps the speed rounds it was played with, so editing a quiz for its next
  night never moves an earlier night's scores.

- **What races.** Only types whose registry entry has `earnsSpeedBonus`
  (closest-guess and Clue questions don't: closeness or the clue already reward
  it), and never a team banned when the bonus is read.
- **The time.** An answer's `responseMs` runs from when its question first
  opened (`SessionState.questionOpenedAt`, stamped in `settleSession`, kept
  across Previous and persisted as `game_sessions.question_opened_at`) to the
  team's last change of its answer: resending the same value keeps the time, so
  only a correction costs speed. Quickfire speed scoring reads the same time.
- **Where it is decided.** `speedBonusQuery`
  (`apps/backend/src/standings/speed-bonus-query.ts`) is the one place: every
  figure built from answer points (round points, totals, the Scoring records,
  ended-session results and the Night) left-joins it and adds the bonus to the
  answer's points, so a joker or extra joker doubles it. Nothing derived is
  stored: a grade change, key fix or ban moves the bonus with no write of its own.
  `answers.points_awarded` stays the grade alone.
- **The quiz master's override.** `SET_SPEED_BONUS` (admin only) gives or takes
  away a `correct` answer's bonus once its question no longer takes answers
  ("A speed bonus can change once the question is locked"; "Only a right answer
  can have a speed bonus"; "This question earns no speed bonus"). The first
  change makes the question manual: every answer to it stores
  `answers.speed_bonus` as it stands, then the pressed one flips, and from then
  on the stored flags decide, for any number of answers. An answer that stops
  being `correct` loses it. A key fix sets every answer's flag back to null, so
  the question is automatic again.
- **What each room sees.** `ANSWERS_UPDATED` lists a speed round question's
  answers fastest first, each with `responseMs` and `speedBonus` (`null` on a
  question that earns none); `/control` shows `#place · seconds` and a ⚡ button,
  yellow while lit, grey otherwise, disabled on an answer that isn't right. The
  team view's answers carry `speedBonus`, false until the block's results show;
  the phone says "⚡ +0.5 speed bonus" under its points at the reveal. The
  display's `reveal` screen carries `speedBonusTeams` (fastest first, no times),
  drawn under the answer; the early answer reveal (`answers`) has none. The
  display's `round_title` screen carries `isSpeedRound`, and the big screen and
  phones explain the race on the title card (`SPEED_ROUND_EXPLANATION`).

A team's saved answers ride along in `JOIN_ACCEPTED`'s `teamView`, so a phone that
reconnects (or reopens the tab) restores its checkmarks and can still revise
anything in the open block. So do its own round ratings (`roundRatings`, a list
of `{ roundId, stars }`, never another team's): the phone draws its stars from
this, so a rating whose save never reached the server shows as empty again. The
same goes for its comment and topics (`feedback`, `{ comment, topics }`, an empty
comment and no topics when it sent none), which the final form is filled in from;
a phone that reconnects marks them "Sent ✓". Its pacing and felt-difficulty answers
ride along as `sessionRatings` (`{ pacing, feltDifficulty }`, each null until
answered), so a reconnecting phone highlights its choice. The team's **player count** rides along
too (`playerCount`, `number | null`, null until it reported one), so a reconnect, a
second phone or a rejoin after a kick (with the team code) shows it again.

On the phone, the lobby screen keeps "You're in!", "Look for (team name) on the big
screen", the waiting line and the rules link, and adds a **player count card**: "How many players does your team have?" with a − / + stepper
limited to 1–20 and a Send button. Send shows "Saved ✓" once the server acknowledges it, or a
"Not saved — try again" retry when it was refused or failed. Once a count is saved, on this
phone or elsewhere (a teammate's phone, the quiz master), the card slides to the bottom of the
page and folds into "(n) players · edit"; a card this phone is editing stays open. Edit reopens
the card at the bottom of the page. Answering is optional and never blocks the phone. The count
can be changed at any status from the "Players in your team" field of the settings modal
(same stepper and feedback). A team that joins after the lobby with no count gets the
same card once, over whatever screen it lands on, with a Dismiss control; once answered it
stays folded at the bottom of the page for the rest of the session. Dismissing is
remembered on that phone and session in `localStorage` (the card still works when
storage is blocked). A team that already has a count never sees the prompt.

## Teams: Join, Reconnect, Kick and Ban

A `Team` is a **persistent entity independent of any single game session** —
it has a unique name, an opaque `token` (the reconnect credential held in
`localStorage`), and a human-enterable `code` (a recovery code letting a
second device join as the same team without the token); no two teams share a
code (a unique index, and a new team's code is drawn again if it is taken). A team's membership
in one particular game session is tracked separately, in a pure roster join
table (`GameSessionTeam`).

- **New name** → creates a fresh `Team` row with a fresh token and code, and
  adds it to the session roster.
- **Existing name + saved token** → reconnects silently (adding the team to a
  _new_ session's roster still requires that session's join code).
- **Existing name, no token** (e.g. a teammate's phone) → requires the team's
  recovery `code`, since a bare name match isn't proof of identity. Names match
  ignoring letter case ("the quizzards" is "The Quizzards"; an exact match wins
  if two stored names differ only in case), and the refusal tells a team that
  forgot its code to ask the moderator for it.
- **Refused joins** — a socket whose `JOIN_PLAYERS` is refused 5 times (a wrong
  game code or team code, a taken name) is disconnected by the server, so a script
  can't hold up a room's answers or guess team codes. A seat-taken refusal isn't
  counted: it only comes once the join proved which team it is, and the phone
  retries it on its own while its old socket dies.
- **Wrong team codes** — a script can open more sockets, so the server also
  counts wrong team codes per team (not per IP address, which is the proxy's
  behind Azure). After 10 wrong codes for one team within 10 minutes of the
  first, every code for that team is refused, the right one included, until the
  window has passed. A missing code is not a guess, and a phone joining with its
  team token is not affected. The count is in memory, so a restart clears it.
- **Waking a phone** — mobile OSes freeze a backgrounded socket, so `/play`
  opens a fresh connection (`forceReconnect`) when the page turns visible after
  being hidden for at least `HIDDEN_RECONNECT_THRESHOLD_MS` (5 s), when it is
  restored from the back/forward cache (`pageshow` with `persisted`), and when
  the network returns (`online`). The rejoin goes through the normal join path,
  naming the earlier socket as `previousSocketId` so the team keeps its seat. A
  shorter hide changes nothing.
- **Kick** — the admin can remove a team from the _current session's roster_
  (`KICK_TEAM`) without touching the underlying `Team` entity or its answer
  history; a kicked team's persistent identity and past scores survive. The
  Teams panel on `/control` offers Kick for every team, connected or not. A
  connected team's socket gets `TEAM_KICKED` and is closed; its phone then
  forgets its stored token, name and team code, so it can rejoin under the
  same name only with the team's recovery code.
- **Ban** — the Kick dialog's second button, "Kick and ban", sends
  `KICK_TEAM` with `ban: true`. It kicks the team as above, stores a
  `session_team_bans` row and grades every answer of the team in the session
  still without a grade `incorrect` for 0. Answers graded before the ban keep
  their points. From then on the lock batch, a key fix and quickfire speed
  scoring skip the team's answers, so a banned team never wins a closest guess
  and a key fix can't give it points back; a hand grade still works. A closest
  guess waiting for the lock batch is graded `incorrect` for 0 at the lock, not
  at the ban, so a ban lifted before the lock leaves it in the batch (a grade
  stored earlier would make the batch think it had already run). The team stays on the boards
  flagged left, like a kicked team. A banned team's join is refused with
  "The quiz master removed your team from this session" (`TEAM_BANNED_REFUSAL`),
  which doesn't count toward the 5 refused joins. Staff lift a ban from
  `/teams/[id]`'s "Banned from" list (`GET /teams/:id/bans` lists the bans in
  sessions not ended or closed, `DELETE /teams/:id/bans/:gameSessionId` lifts
  one); the team then rejoins on its own, and its zeroed answers stay zeroed.
  A ban covers one `Team` row, so the same people can join under a new name.
  A merge counts and moves bans like every other team table.
- **Reconnecting bar** — while a joined phone's socket is retrying, `/play`
  shows a full-width magenta bar fixed to the top ("Connection lost —
  reconnecting…", `role="alert"`). After `RECONNECT_HELP_DELAY_MS` (10 s)
  without reconnecting it adds a "Tap to reconnect" button that forces a fresh
  connection (`forceReconnect`); the rejoin goes through the normal join path.
  Join refusals and the kick notice keep their inline text. `/control` and
  `/remote` show the same bar while their admin socket retries. While a phone
  isn't linked (socket down, or the seat not yet confirmed) an open question's
  answer form is hidden, typed text kept, and "Waiting for the connection…
  your answer is kept." shows in its place.
- **Offline lock** — while the admin socket is down (retrying or refused),
  `/control` locks everything below the site header and `/remote` its
  Previous/Advance, media and text-size controls (`OfflineLock`: a disabled,
  `inert` fieldset), and their keyboard shortcuts are ignored. A modal already
  open stays clickable; its action fails with the "not connected" toast.

- **Merge** — a team that forgot its code and rejoined under a slightly
  different name is two `Team` rows. Staff (admin or moderator) merge them from
  `/teams/[id]` ("Merge with…": a searchable list of every other team, a choice
  of the two names, and a "This can't be undone" confirm that shows the kept
  team's code). REST on the staff teams controller:
  `GET /teams/:id/merge-preview` (every other team with its sessions played and
  either no refusal or a `shared_session` / `unended_session` reason; with
  `?otherTeamId=` the confirm step's figures) and `POST /teams/:id/merge` with
  `{ otherTeamId, name }`, which returns `{ keptTeamId }`. An invalid body is a
  `400`, an unknown team a `404`, a refusal a `409` with the reason.
  - **Kept team.** The newer row (created later) is kept: it keeps its id, token
    and **code**, takes the chosen name (it must be one of the two current names)
    and the earlier joined date. Phones holding the newer team's token stay
    signed in and receive the current name; a phone holding only the older
    token rejoins with name and code like any phone.
  - **What moves.** In one transaction every reference to the older team
    (roster, answers, bonus awards, round ratings, feedback, jokers, player
    counts, showdown seats and the showdown winner) moves to the kept team, the
    older team is deleted (freeing its name) and the kept team takes the name.
    Every derived read (team history, team page, league table, stats) shows the
    merged team at once, and every live lobby re-reads its league top.
  - **Eligibility**, re-checked inside the transaction (`team-merge.service.ts`,
    shared by both previews): refused, changing nothing, when the two teams are
    the same or either is unknown, when the name is neither team's current name,
    when any session has rows for both teams in any team table (including a stray
    rating or feedback row), or when either team **took part** in a session that
    hasn't ended, lobby included (a kicked team that left answers in a running
    session counts). Three or more duplicates are merged one pair at a time.
  - Nothing about a merge is stored: no record of who merged or the old name,
    and no undo.

**One device per team.** A team's seat (`connectedTeamSockets[teamId]`) is held
by one live socket, and answers are accepted only from it ("You may only submit
answers for your own team" otherwise). A join is refused ("… is already
connected on another device") while a different live socket holds the seat,
unless it names that socket as `previousSocketId`: only the device that held
it knows the id, so a phone reconnecting before the server's ping timeout
(~45 s) noticed its old socket died takes the seat over.

The phone cannot always name the socket that holds the seat (a reload, or a
reply lost on a socket that then died). It treats these as recoverable, never as
a dead end:

- A rejoin refused only because another socket holds the seat is not shown to a
  phone that already proved who it is (it was linked, or holds the team's
  token). The phone asks again every 3 s on the same connection, up to 20 times
  (longer than the ping timeout), then shows the refusal. A second phone with
  only the recovery code still sees the refusal at once.
- The answer form is offered only while the server confirms this connection
  holds the seat (the join was accepted on it), so a reconnecting phone never
  shows a form whose submit would be refused.
- If an answer is refused as "not your own team" anyway, the phone drops its
  link, rejoins by itself and sends the answer again once the join is accepted.
  No error is shown for the seat refusal itself; if the resend is refused for
  another reason (e.g. the block locked meanwhile) the player sees that reason
  as a toast and the answer is dropped.

## Question Types

`QuestionType` is one of `free_text`, `multiple_choice`, `sort`, `match`,
`closest_guess`, `number`, or `clues`. Each has its own submission format and
grading behavior. Media is not a type: any question can carry a
`media_url` and an `answer_media_url` (see [Media on any question](#media-on-any-question)).

- **`free_text`** — any typed answer (`FreeTextAnswer`). An answer matching
  the stored `answer` (trimmed, case-insensitive, so "Paris"/" paris "/"PARIS"
  all match) is graded correct at submit time. Any other answer is left
  ungraded for the admin — a synonym or typo worth accepting, or a plain
  miss. The admin can override any answer, matching or not.
- **`multiple_choice`** — players pick one of `options`. Auto-graded at
  submit time by exact match against the stored `answer`.

  An option, and any item of a `sort` or `match` list, may not contain `|` (the
  sheet's list separator, and what a stored sort or match answer is joined
  with); a `match` item may not contain `+` either. Both the editor save and
  the import refuse it as "Items must not contain …".
- **`sort`** — players drag `options` into what they think is the correct
  order (`SortAnswer`, `apps/frontend/app/play/sort-answer.tsx`); the
  submitted value is the reordered pipe-list. The CSV `answer` cell must
  contain the same items as `options`, just reordered — validated as a
  multiset match at import time, and refused when `options` is already in the
  answer's order (phones would show the answer). The editor never saves such an
  order for a sort or match question. Auto-graded at submit time by the
  question's `scoringMode` (set in the manual editor, or from CSV as
  `scoring: "exact"` / `"per_item"` / `"one_off"` in the notes `{…}` group;
  unset behaves as `one_off`): `exact` gives full points only for the exact
  order; `per_item` gives the points × items in their correct slot ÷ item
  count, rounded to the nearest half point (verdict `partial`, or `incorrect`
  at 0); `one_off` gives half the points when exactly two items are swapped
  and nothing otherwise. Quickfire speed scales the points as usual.
- **`match`** — players pair each left-hand item with a right-hand item
  (`MatchAnswer`, `apps/frontend/app/play/match-answer.tsx`); `QuestionView`
  carries the two lists separately as `options` (left) and `matchTargets`
  (right). In the CSV, both lists are packed into one `options` cell, joined
  by a single `+`: `left1|left2+right1|right2`. The `answer` cell lists
  correct pairs as `left+right`, pipe-separated, in any order (e.g.
  `arthur+excalibur|robin hood+bow`) — import canonicalizes it into `left`'s
  order so it's directly comparable to a submission, which is built the same
  positional way. Auto-graded at submit time by counting correct pairs
  position-by-position. How that count becomes points depends on the
  question's `scoringMode` (set in the manual editor, or from CSV as
  `scoring: "one_off"` / `scoring: "per_item"` in the notes `{…}`
  group — see the notes group under Media; unset behaves as `per_item`): `per_item`
  splits the question's points evenly across pairs and rounds to the nearest
  half point (4 points, 3 pairs, 2 correct → 2.5; 1 point, 2 pairs, 1 correct
  → 0.5); `one_off` gives full points when every
  pair is correct, exactly half the question's points when exactly one is wrong, and zero
  otherwise.
- **`closest_guess`** — a numeric-guess question (CSV `answer` must parse as
  a number); players type a guess in a `type="number"` input. It is
  **auto-graded**, but not at submit time like
  `multiple_choice`/`sort`/`match` — `AnswerService` rejects a manual
  `GRADE_ANSWER` on one of these until the batch has graded it. Once the
  block locks, `BlockGradingService` batch-grades every submission, awarding
  full points to whichever team(s) are numerically closest to the answer
  (ties share full points) and 0 to everyone else, caching the reveal summary
  per question (`closestGuessSummaries`) since it only needs computing once.
  The press that locks the block sends `/control` the graded answer list
  (`ANSWERS_UPDATED`). From then on the admin can override any team's grade
  like any other type. The summary lives in memory only: after a backend
  restart it is rebuilt from the stored guesses without re-scoring, so
  overrides survive; "already graded" is read from the stored answers. The
  reveal's closest team(s) are always the numerically closest guesses, even
  when an override gave another team points. During
  `reveal`, a `closest_guess` question with at least one submission gets a
  5-step cumulative walk instead of the usual single-shot reveal —
  `ADVANCE`/`PREVIOUS` step through smallest guess → highest guess → correct
  answer → closest team(s), each step adding a line without replacing what's
  already shown (`ClosestGuessRevealScreen`, shared by `/display` and
  `/play`). Phones receive each step's data only once it is on air: the
  players view carries the lowest guess from step 1, the highest from step 2,
  the answer (and answer media) from step 3 and the closest teams from step 4,
  and `PREVIOUS` takes the later fields away again. A question with zero
  submissions collapses back to the normal single-shot reveal, since there's
  nothing to walk through, and carries its answer straight away.
- **`number`** — a number graded against a **margin** (ADR 0003). The CSV
  `answer` cell holds the key and must parse as a finite number (same rule and
  message as `closest_guess`); players type on the decimal number keypad. The
  question's `margin` is `{ value, unit }` with `unit` `percent` or `absolute`
  (stored in the payload next to `scoringMode`, set in the manual editor
  or from CSV as `margin: "5%"` / `margin: "2"` in the notes `{…}` group; a
  question with no stored margin gets the default `{ value: 10, unit: 'percent' }`). The value must
  not be negative and a percentage must be at most 100. It is **auto-graded at
  submit**: with `allowed` = the margin value (absolute) or `|key| × value / 100`
  (percent), an answer with `|answer − key| <= allowed` is correct with full
  points (edges included) and anything else, including an answer that isn't a
  finite number, is incorrect. A key of 0 with a percentage margin therefore
  accepts only an exact 0, and a margin of 0 accepts only the exact key. There
  is no partial credit, a Number answer is never ungraded, and the admin can
  override any grade. **Editor:** a Number question shows a margin row next
  to the answer (a number field, decimals allowed, plus a `%` / `absolute`
  toggle, 10% on a new question) and a live hint of the accepted range
  ("Accepts 180–220", "Accepts only 200" at margin 0, or a prompt to enter the
  answer while it isn't a number); a key of 0 with a percentage margin shows an
  advisory hint, not an error. Switching a question's type to Number or
  Closest guess keeps the prompt and keeps the answer only if it parses as a
  number; any other type keeps the answer. **CSV:** there is no
  margin column; the margin rides in the notes `{…}` group as `margin: "5%"`
  (percent) or `margin: "2"` (absolute), so it survives export → re-import.
  A row with no `margin` imports with none stored and grades with the default
  (10%) the Answer key fills in when it is read; export writes the key only
  for a question that has one.
  Changing the margin of an opened question is a grading-input change like a
  key fix and re-scores its answers, discarding manual overrides. So does
  changing the scoring mode of an opened sort or match question.
  Allowed in quickfire rounds, where a correct answer is
  scaled by the speed multiplier. While the question is open, the phone (under
  the prompt) and the big screen show the margin as a sentence ("Answers within 5% of the real number count
  as correct", "Answers within 5 of the real number count as correct", or
  "Exact answer only" when the margin is 0); on reveal both show the key and
  what counts ("200 (anything from 180 to 220 counts)"; just the key when the
  margin is 0). The text comes from one
  shared formatter (`formatMarginText`/`formatNumberReveal` in
  `shared/types/src/margin.ts`), numbers show at most 2 decimals with trailing
  zeros dropped, and grading always uses the exact range. A question view (the
  open question, the block questions and the reveal questions) carries `margin`
  if and only if its type has one, already resolved from the Answer key: a
  Number question with no stored margin is sent with the default, and
  `closest_guess` and every other type are sent without one. The screens show
  margin text from the view alone and never ask the question type registry.
  The staff screens show one line above the key, "Margin: 10% · accepts
  180–220" ("Exact answer only" at 0), from `formatMarginLine`: `/remote` reads
  it off the question view, `/control` off `AdminQuestionContext.margin` (the
  live answer list, so a key fix shows at once) or `QuizSummaryQuestion.margin`
  from `GET /quizzes`, both resolved the same way and present only for Number.
- **`clues`** — the **Clue question** (label "Clue question"): 2 to 8 ordered
  clues and a typed answer. Teams type their answer like `free_text`, with the
  same grading mode (`match-or-human`): an exact match (trimmed,
  case-insensitive) is graded correct at submit for the question's points,
  anything else waits for the quiz master. It is excluded from quickfire, takes
  no power-ups and uses the plain answer reveal. **The clues ride in the
  question's `options`** (the field choice and sort questions use), so the
  stored payload, the preview and the sheet carry them there, in order; the
  registry flag `hasClues` marks the type. **Points are derived**: always
  clues × 0.5 (`cluePoints`, `shared/types/src/clue-value.ts`), whatever the
  sheet's `points` cell or the editor's form says. Import (`parseQuestionRow`)
  and draft save (`previewToStoredFields`) both apply `withDerivedPoints`, and
  the import preview shows the derived value, so `Question.points` is stored as
  a half-point `real` (like `Answer.pointsAwarded`). A right answer on clue `k`
  of `N` is worth `0.5 × (N − k + 1)` (`clueValue`/`clueValues`: 5 clues are
  2.5 · 2 · 1.5 · 1 · 0.5), the value the editor lists next to the clues.
  The preview schema (`cluesPreviewSchema`) refuses fewer than 2 or more than 8
  clues, a clue containing `|` and an empty answer. **Editor:** picking the type
  shows a clue list (add, delete, move up/down) and the per-clue value line in
  place of the points field. **No clue leaves the server before it is shown**:
  `toQuestionView` and the admin question context drop `options` for a
  `hasClues` type (`withoutClues`), and only the reveal views carry them (all
  of them, including clues never shown). The one staff exception is the
  presenter's screen preview (`PRESENTER_CONTEXT_UPDATED`, admin room only),
  which carries every clue so `/remote` can list them ahead; `/control` lists
  them from the quiz summary. Both mark the clues shown from `highestClue`
  and give each clue's value.
  **Showing the clues:** while a Clue question is asked (`question_open` or
  `locking`) the quiz master steps through its clues with Advance and Previous,
  a third kind (`clues`) of the Stepped reveal beside `closest_guess` and
  `showdown`: one step per clue, falling through at both ends, never waiting on
  its first Advance. The question opens on clue 1; Advance shows the next clue
  and, on the last clue, moves to the next question; Previous hides the latest
  clue on screen and, on clue 1, goes back to the question before. The on-screen
  step is the ephemeral `revealStep`; the **highest clue shown** per question
  (`SessionState.highestClueShown`, question id → 1-based clue) only grows,
  Previous never lowers it, and it is saved with the game progress
  (`game_sessions.highest_clue_shown`, written on every clue step too). Landing
  on the question again, forward or by Previous from the question after, and
  restoring after a restart, put the walk on the highest clue shown. **Views:**
  the question views (`currentQuestion`, `blockQuestions`; every room) carry
  `clues` (the clues up to the step on air for the question being asked, up to
  the highest clue shown for any other), `clueCount` and `clueValue` (what a
  right answer is worth from the highest clue shown); `options` stays empty
  until the reveal. The big screen and the phone list `clues` under the prompt,
  growing with each step; `/control` and `/remote` show "Clue N of M".
  **Scoring by clue:** `highestClue` on those views is the highest clue shown.
  An exact match is graded correct at submit with the answer's own clue value
  (`atClue` in `scoring.ts` sets the points to that clue's value for grading);
  anything else waits for the quiz master, whose grade is 0 or that value. A
  key fix re-scores each answer at its own clue value, and a hand grade on a
  non-matching answer survives. A joker doubles the result as usual. **Phone:**
  "Worth N points now"; next to Send, while a clue is left to show, "Once the
  next clue is shown, you can't change this answer."; a frozen answer shows
  read-only as "Locked in on clue N · worth X points"; the reveal adds "You
  answered on clue N". The team's own clue number rides on `TeamAnswerView.clue`
  (and so the team view); `/control`'s `AnswerView.clue` shows
  "Clue N" on each answer. Both also carry `clueValue`, what a right
  answer is worth at that clue (null for other types), so no client recomputes
  it; `/control` grades a Clue answer only 0 or that value (no custom amount).

### Media on any question

There is deliberately no picture, audio or YouTube type: any question can
carry a `media_url` and an `answer_media_url`, and the display works out from
the URL whether it is an image, an `<audio controls>` element (autoplaying)
an embedded YouTube iframe, or a `<video>` for a video file. A question's type
only decides how teams answer and how the answer is graded, so a music
multiple choice is a `multiple_choice` row with an mp3 `media_url`. Media is
never required. (Questions saved as `audio` or `youtube` before this were
re-typed by a migration: `multiple_choice` when they had choices, `free_text`
otherwise.)

**Video files.** A link ending in `.mp4`, `.webm`, `.mov` or `.m4v`
(case-insensitive, a `?query` is fine) is a video file, recognised by
`classifyMediaUrl` in `shared/types/src/media.ts` (the one place that infers
image / audio / YouTube / video file from a link; `isVideoUrl` is "YouTube or
video file"). Hosting pages (Vimeo, Google Drive, Dropbox share links) are not
direct files and are not recognised. On `/display` it is a `<video>` with no
controls, `playsInline` and `autoPlay` from `autoplayMedia`, in the same 16:9
box as YouTube (and the same fullscreen overlay, without remounting). The
reveal rule is worded over video: a video `answer_media_url` (YouTube or file,
either source) replaces the question media at reveal; otherwise the question video plays again. The side-by-side image reveal is unchanged, except for a Short answer (below). If the file
fails to load (`error` event) the display hides the video area for that media
and leaves the prompt and answers, with no retry; `/control` and `/remote` are
told (see Unplayable video under the media controls). Venue
internet carries the video, so link short, compressed clips. Uploading video
is not supported (`POST /media` stays images-only).

**Unplayable videos in the editor.** The quiz editor checks every video link
in the draft (typed or imported, question and answer media) for whether the
big screen will be able to play it. It does this one link at a time with a
hidden player, in `apps/frontend/app/quizzes/[id]/unplayable-videos.tsx`. A
YouTube link loads a hidden embed from the same host `/display` uses
(`youtube-nocookie.com`, `enablejsapi=1`). After the IFrame API's
`listening` handshake (`listenToYoutubePlayer` in
`apps/frontend/app/lib/youtube-player-events.ts`), the player posts
`onError` with 100 (removed or private) or 101/150 (its owner blocks it from
being embedded on this site) right after `onReady`. A YouTube link counts as
playable once it has been ready for 1.5 s without an error. A video file
loads its metadata in a hidden `<video>`; an `error` event makes it
unplayable. A check that hasn't answered after 15 s counts as playable, so a
warning is never a false alarm. An unplayable link gets a warning under its
field and a toast naming its question ("Round 2, Q3"), once per link, with a
Show action. The editor scrolls to the first one it finds, and a banner under
the toolbar counts them and lists each question as a jump to it. None of this blocks saving,
and nothing is stored: results last while the editor is open, keyed by
YouTube video id (so `youtu.be/…` and `watch?v=…` share one check) or by file
link. The check runs in the author's browser, so it reflects the site the
editor is served from: a domain block is only caught when the editor and
`/display` are on the same domain.

**YouTube Shorts.** A `youtube.com/shorts/…` link (`isYoutubeShortUrl` in
`shared/types/src/youtube.ts`) is drawn in an upright 9:16 frame instead of the
16:9 box, so the vertical video fills it without black bars: as tall as the
space beside the text on the big screen (60% of the viewport's height on the
closest-guess reveal), full height in fullscreen. A Short on
the big screen always sits to the right of the prompt and its options or
answer, like a portrait question image, so it never overlaps the text: a
Short question video while asked (and at reveal with no answer media), and a
Short answer video at reveal, which replaces a question image instead of
standing side by side with it. Only the
link says it is a Short: the same video pasted as `youtu.be/…` or
`watch?v=…` plays in the 16:9 box, pillarboxed. A Short's title and channel
show at the top of the embed and again along the bottom, so the question
video masks a band along the bottom (shorter in fullscreen) as well as the
top band; a Short answer video at reveal is shown uncropped.

**YouTube title bars.** YouTube always draws the video's title over the embed,
which can give the answer away, so while a question is asked (and in break
review) a YouTube question video has a black bar over that band. At reveal
the bars come off, Short or 16:9, since the answer is out.

A clip's start/end (seconds
into the video) are real question fields (`mediaStartSeconds`/
`mediaEndSeconds` on the draft, the preview and the JSON `payload`
alongside `mediaUrl`); the editor shows them as the "Clip start"/"Clip end"
inputs for any video `media_url` (YouTube or video file). The clip times
and the hidden-video flag are saved only for a video question media: if the
author switches the media to an image or a sound, they are not sent with the
save (the question record codec's `clipFieldsFor` decides, the editor has no
video rule of its own) but the typed times stay in the form, so switching
back to a video before saving keeps them; the reveal clip is sent when the
question media or the answer media is a video. On the big screen
a YouTube clip is the embed's `start`/`end` params; a video file's clip is a
media fragment on the `<video>` src (`#t=start,end`, either bound optional,
an empty clip leaves the url bare). The `notes` cell of a CSV row carries
them as CSV-only syntax: one `{…}` group anywhere in the notes, e.g.
`{start: "1:22", end: "2:20"}` (`M:SS`, `H:MM:SS`, or plain seconds all
parse; quotes optional; the older `YouTube clip: {…}` line still imports).
It isn't strict JSON: one lenient parser (`parseNotesGroup` in
`shared/types/src/notes-group.ts`) reads the keys `start`, `end`, `revealStart`,
`revealEnd` and `hideVideo: true`, and returns the notes with the group
removed, so notes without that syntax stay a normal free-text note. A
clip time that doesn't parse (e.g. `start: "1:2x"`) is never dropped
silently: a CSV row with one is reported as invalid on its `notes` column,
and in the editor an unreadable "Clip start"/"Reveal end" etc. is rejected at
save ("Clip times must be whole seconds"); a blank one just means the whole
video. CSV import moves the group out of the notes into the fields (only when
`media_url` or `answer_media_url` is a video, YouTube or file, or the type has
grading settings; `start`/`end` only fill the clip when `media_url` is); CSV export writes the fields back as one
canonical group appended to the free notes, leaving empty keys out. Stored
`notes` are free text only: loading a stored question strips any clip group
an older save left there (the payload fields stay the truth), and saving
again cleans the row. The same group carries a question's **grading settings**: `margin: "5%"`
(percent) or `margin: "2"` (absolute) for a Number question, and
`scoring: "exact"`, `"per_item"` or `"one_off"` for a sort question and
`"per_item"` or `"one_off"` for a match question (the old names `partial` and
`all_or_nothing` are still read as `per_item` and `one_off`; a mode the type
doesn't accept, like `exact` on match, is refused at import and save)
(`parseMarginCell` and the scoring modes in `notes-group.ts`). A key the type
doesn't carry is ignored, a value that doesn't read (`margin: "five"`,
`scoring: "half"`) is reported as invalid on the `notes` column, and a
margin outside the question schema's range (negative, or over 100%) is
reported against `notes` too. Export writes a setting only when the question
has one. On a type with grading settings, a `{…}` group that sets any
recognised key is lifted out of the notes even with no video; on other types
without a video, notes are left alone. The **reveal clip** (`revealStartSeconds`/
`revealEndSeconds`, in the notes group as `revealStart`/`revealEnd`) is the
start/end of the one video played at reveal, and applies when either
`media_url` or `answer_media_url` is a video (the editor labels the
inputs "Answer video clip" when `answer_media_url` is a video, otherwise
"Reveal clip (question video)"). At reveal exactly one video plays: a
video `answer_media_url` replaces the question video, clipped by the
reveal clip; otherwise the question video plays again (restarted, unless it
is a hidden video with no clip to play, which just lifts its cover), clipped by the reveal clip,
not the question clip. When reveal start and end are both blank and the reveal
plays the question's own video (no `answer_media_url`, or one linking that same
video: same YouTube id or same file link), it plays the question clip again
(`resolveRevealClip` in `shared/types/src/media.ts`, worked out at reveal, never
stored; the editor shows those times as placeholders); a different answer video
plays whole. A reveal start of `0` plays the question video whole, and either
typed bound stops the fallback, a blank bound then meaning that end of the
video. Reveal views carry the reveal clip (it is on `SeededQuestion`, like
`answerMediaUrl`, never on the pre-reveal `QuestionView`). **Hidden video:**
the "Hide video (sound only)" checkbox (`isVideoHidden` on the draft,
preview, payload and question views; `hideVideo: true` in the CSV notes
group) shows for any video `media_url` (YouTube or file). The big screen keeps
the player (iframe or `<video>`) mounted at full size (a hidden or zero-size player may not autoplay) under an
opaque panel with a 🎵 label, while the question is asked and in break
review; the panel comes off at reveal, and the player restarts only if a clip applies at
reveal (a question or reveal clip), otherwise it carries on. Phones
show "🎧 Listen" in place of "👀 Look at the screen". A stored payload
without the field reads as not hidden.

`multiple_choice`/`sort`/`match`/`number` are auto-graded the instant a team
submits, and the admin can still override any of them per answer;
`free_text` (grading mode `match-or-human`) is graded
correct at submit when the answer matches the key, incorrect (0 points) when
the team answered "I don't know" or sent a blank answer (what taking "I don't
know" back sends), and otherwise left ungraded
for the admin, who can override any of them too. A revision that matches is
graded correct (replacing any earlier grade); a revision that doesn't match
and differs from the previous value goes back to ungraded, even if the admin
had graded the previous value; resubmitting the same value leaves its grade
alone. `closest_guess` is auto-graded
but deferred to a single batch pass once the block locks, and can be
overridden only after that pass; every other type can be overridden at any
time. Which list each type is in (auto-graded, quickfire-allowed) is defined once per type in the question type
registry (`QUESTION_KINDS`, `shared/types/src/question-kind.ts`).

Every answer in the admin answer list (the `ANSWERS_UPDATED` payload and the
REST answer list) carries a **grading state** the Grading policy works out from
the same rule that refuses a hand grade: `graded` (it has a grade), `ungraded`
(no grade yet and the quiz master can grade it now) or `awaiting_batch` (no
grade yet and graded by its question's batch when the block locks, so it can't
be hand-graded before then). `/control` renders the state it is sent and never
asks the question type. The team's own answer view carries no grading state.

Every question also has one **answer kind** — `text`, `number`, `choice`,
`sort` or `match` — resolved from its type alone by `resolveAnswerKind`
(`shared/types/src/answer-kind.ts`): a type's answer kind is its registry
input kind, whatever `options` it carries. A type needs a numeric answer
(`hasNumericAnswerKey`) when its answer kind is `number`: Number and Closest
guess. Each answer kind has one answer format (`ANSWER_FORMATS`) that decodes,
encodes, formats and scores a stored answer, and Scoring takes its base score
from it. `closest_guess` shares the `number` kind but is never scored one
answer at a time: the Grading policy's `gradeAtSubmit` gives a batch type no
grade at submit and the batch grader decides its result. Any type can
carry `media_url`/`answer_media_url` — image vs. audio vs. YouTube is inferred
from the URL, so there is deliberately no picture, audio or YouTube type.

## Quiz Authoring and CSV Import

The `/quizzes/[id]` page is a full quiz editor, not just an import target:

- Start from scratch (one empty round), seed the whole quiz from a CSV
  upload, or paste a Google Sheets link — all three offered on the
  empty-state screen.
- Edit the quiz title; per round, edit its title, toggle `breakAfter`, reorder
  with up/down buttons (no drag-and-drop), delete, or add questions; per
  question, edit type/prompt/options/answer/points/media.
- The **quiz mode** (`QuizDraft.mode`, `QuizSummary.mode`) is chosen on the
  empty-state screen with a Pub / Quickfire radio (default Pub), before starting
  from scratch or importing, and shows read-only in the editor's header ("Pub
  quiz" / "Quickfire quiz"). The Sessions page's quiz list marks a quickfire quiz
  with a "Quickfire" label. `POST /import/preview` and `POST
  /import/preview-from-url` take the same `mode` (`pub` | `quickfire`, default
  `pub`; anything else is a `400`) and the editor sends the draft's. The CSV
  columns and the export are the same in both modes. A quickfire import refuses
  a row whose type is outside the quickfire-allowed list, as a `type` issue with
  the editor's "Quickfire rounds only support …" message, fills a blank `points`
  cell with 1000 (1 in a pub import) and accepts `break_after` but ignores it.
  In a quickfire quiz the
  break-after toggle is hidden (`breakAfter` is ignored there), the type picker
  offers only the quickfire-allowed types, and a new question defaults to 1000
  points (1 in a pub quiz). A save can't change the mode: `POST /quizzes`
  stores the `mode` it carries (absent means pub); `PUT /quizzes/:id` refuses a
  `mode` that differs from the stored one with a `422`, and validates the draft
  against the stored mode, so a quickfire quiz holding a type outside the
  quickfire-allowed list is refused with the usual "Quickfire rounds only
  support …" message.
- Write a round's **Round note** in the round's textarea ("Round note — what
  you say before this round", with a character count). Plain text, line breaks
  kept, trimmed, at most `ROUND_NOTE_MAX_LENGTH` (500) characters, blank saved
  as no note; a longer note is rejected like any other invalid draft. It is
  stored on `Round.note`, seeded onto the session's round, and shown on
  `/remote`'s Notes panel while that round's intro, break round intro or reveal
  intro is on air ("No note for this round." when it has none), and on `/control`
  on the round's title card in the detail column (`QuizSummaryRound.note`), on
  every kind including the reveal intro and a title card browsed with its T
  marker, never in the question browser rows. The reveal intro never shows it
  on the big screen. `GET /quizzes` also gives each round `category` and
  `author` (absent when unset) for that card, and `breakNumber` and
  `isFinalBreak` on block-ending rounds, built with `getQuizStructureSummary`
  / `getBreakNumber`: the last round always ends a block, so it carries them
  even when its stored `breakAfter` is false. A round of a quickfire quiz before
  the last never has a break, so it gets no number even with `breakAfter` set, and the
  breaks, the rules screen and the bonus deadline count only real breaks. The browser shows a B marker
  wherever they are present, and `/control` shows "Break N" ("(final)" on the
  final break) when that break is on air. The round's **Show on
  screen** checkbox (`Round.showNoteOnScreen`, off by default, disabled while the
  note is blank) also puts the note on the big screen's round intro and break
  round intro, drawn as text (line breaks kept, display text scale applied)
  under the title, category and author. The server decides this once, in the
  Display screen's `note` (on the `round_title` and `break_round_title` kinds): the note
  only when the setting is on and the note is non-empty, else `''`.
  Phones and the reveal intro never get it. It can be edited for
  any round while live — `findLiveEditViolations` ignores it, and the live edit
  re-seeds running sessions.
- **Question notes** (`Question.notes`) are what the quiz master reads about a
  question, and stay off every broadcast view unless the question's **Show on
  screen at reveal** checkbox (`Question.showNotesAtReveal`, off by default,
  disabled while the notes are blank, saved as off with no notes) is ticked. Then
  the Display screen's `notes` on the `reveal` kind carries them, drawn under the
  answer (line breaks kept, display text scale applied): straight away on a
  normal reveal, and on a closest-guess reveal only once its answer step is on
  air, so never on `closest_guess_pending`. `checkQuestion` caps ticked notes at
  `REVEAL_NOTES_MAX_LENGTH` (500), and a longer ticked note is rejected like any
  invalid draft. Phones never get them, and the setting and the notes stay
  editable while live. The Quiz preview draws them on the reveal step and drops
  them from its host-only panel there. `/remote` gets them in the presenter
  context for whichever question the on-air screen shows; `/control` reads
  `QuizSummaryQuestion.notes` from `GET /quizzes` (login required) and shows the
  selected question's as one line above its option lists, which carry the big
  screen's labels (A/B/C choices, 1/2/3 sort and match items, a/b/c match
  targets), and its correct answer, which comes last (a choice's names its
  letter, `B · Paris`; `/remote`'s next-question preview draws the same lists
  and answer). Both go through
  `questionNotesOf` (`notes-group.ts`), which drops the `{…}` settings group and
  trims, applied when a session is seeded (`questionNotesById`) and in the quiz
  summary, so quizzes saved before the group moved out of the notes read the
  same.
- Re-import a CSV or re-fetch a Google Sheets link mid-edit at any time — it
  overwrites the current draft.
- Save via `POST /quizzes` or `PUT /quizzes/:id`, both Zod-validated
  server-side, surfacing structured issues per round/question on failure.
- The save body's outer shape (a title, a list of rounds, each with a title and
  a list of questions) is checked at the controller, and a body that is not
  shaped like a draft gets a `422` with a message. Every field inside is
  checked by the draft validation after that.
- **A stale tab can't overwrite a newer save.** `GET /quizzes/:id` returns the
  quiz's `updatedAt`, which every content write moves (the editor's Save and a
  CSV re-import both do, in `syncRoundsAndQuestions`). The editor sends it back
  as `loadedUpdatedAt`, and a `PUT` whose value differs from the stored one is
  refused with a `412` ("changed by someone else since you opened it") before
  anything is written; the editor then needs a reload. The save result returns
  the new `updatedAt`, which the next save sends. A request with no
  `loadedUpdatedAt` (a re-import, an API client) is not checked. With no
  session on the quiz the check and the write are not locked together, so two
  saves in the same instant could both pass.
- Closing or reloading the tab with unsaved changes asks first; there is no
  autosave.
- Export the quiz's questions with **Export CSV** in the header bar.
- **Preview** in the header bar (once the quiz is saved) opens the saved quiz's
  [Quiz preview](#quiz-preview) in a new tab. With unsaved changes the editor
  asks first, because the preview shows the saved quiz, not the draft.
- **Preview from here** on each question (once the quiz is saved) opens the
  preview in a new tab at that question (`?at=`), with the same unsaved-changes
  prompt.

### Quiz preview

A **Quiz preview** shows a saved quiz's big-screen screens without a session:
no `game_sessions` row, no in-memory session, no socket room, nothing written
or counted. It is a read of the quiz.

- **Route** `/quizzes/[id]/preview` (admin or moderator): draws each step with
  the same `DisplayScreenView` as `/display`, in a letterboxed 16:9 frame, with
  Prev/Next buttons and the arrow keys (one step, stopping at both ends), a
  "Block ends here" marker after each block's last answer, and a not-found
  state for an unknown quiz. Media plays as on the night (clip bounds, YouTube,
  `hideVideo`).
- **Jump list and position**: a side list of the rounds and their questions
  moves straight to the chosen one. The position is kept in the URL as
  `?at=` (rounds and questions numbered from 1: `r2` is round 2's title card,
  `r2q3` its third question; a suffix names the other screens that share a
  position: `-answer`, `-reveals`, `-break`, `-overview`, `-jokers`). It is read once on
  load, written while stepping (the first step is left out), and kept when the
  order is switched; a position the order doesn't have opens the first step.
- **Host-only panel and fullscreen**: a panel labelled "Host only" beside the
  frame shows the current step's text the room never sees: the question's
  notes (on its question and answer screens, except an answer screen that draws
  them) and the round note on a round's
  title card when the round doesn't show it on the big screen (a note shown on
  screen is on the card and isn't repeated) and on its reveal intro (in the
  "like the night" order), where the big screen never draws it. The text
  follows the presenter remote's rule for the screen on air. An empty state
  shows when there is none. The Fullscreen button shows the frame alone at full size, hiding the
  panel, jump list and controls; arrow keys still step and Escape leaves.
- **Entry points**: the quiz editor's Preview and "Preview from here", a
  Preview item in each quiz's actions menu on `/sessions`, and a Preview link on
  each session still in the lobby there (it opens that session's quiz).
- **Orders**, switched with a toggle on the page and kept in the URL as
  `?mode=night` (the default is left out, and the choice survives a refresh):
  - `answer_after_question` (the default): each round's title card, then each
    question followed by its revealed answer. Quickfire rounds look the same.
  - `night` ("like the night"): the screens in the order the room sees them:
    the round overview, round title cards, a block's questions, the break
    intro, the reveal intro, then that block's reveals, block after block. The
    order is a dry run of the real press (the Move plan and the Settle step)
    over the team-less session (no grading writes, nothing saved), keeping only `round_overview`,
    `joker_pick` (with jokers),
    `round_title`, `question`, `break_intro`, `reveal_intro` and `reveal`;
    lobby, rules, join overlay, locking, break review, break round title,
    leaderboard, showdown and ended never appear. The break intro has no
    deadline, no feedback prompt and no fun facts. A round with no questions
    (not allowed in a live session, but the preview reads unfinished quizzes)
    can't be walked by the real Advance plan, so the dry run skips it and its
    title card is shown in front of the next round's (or last, when no round
    follows); the other rounds keep their place in the quiz's numbering.
  - **With jokers** (a "With jokers" switch, shown in the `night` order only, off
    by default and kept in the URL as `?jokers=true`; `GET /quizzes/:id/preview`
    takes the same `jokers=true|false` query, any other value is a 400): the
    dry run plays a session with Jokers on, so `joker_pick` is kept after
    `round_overview`. It lists every round of the quiz (a round with no
    questions too), has no teams (so no "picked" ticks) and no deadline
    (`endsAt` is `null`: no countdown runs out). The `answer_after_question`
    order ignores the switch.

  In both, live-only content is empty: no team counts, guesses, fun facts or
  break deadline, and a closest_guess reveal shows just its correct answer.

- **Endpoint** `GET /quizzes/:id/preview?mode=answer_after_question|night` returns a
  `QuizPreviewPayload` (`shared/types/src/quiz-preview.ts`): the quiz-level
  display context (`quiz`) and the ordered `steps`, each with its
  `DisplayScreen`, its `roundIndex` / `questionIndex` (`questionIndex` is
  `null` on a title card), `isBlockEnd` and `hostOnly` (`roundNote` and
  `questionNote`, each `null` when there is none). Same session and role guards as the
  other quiz reads (admin and moderator). An unknown quiz is a `404`, a `mode`
  that isn't a preview mode a `400`; `mode` defaults to `answer_after_question`.
- **How it is built**: `QuizPreviewService` checks the quiz exists, loads its
  seeded rounds (`SeedService.loadQuizRounds`) and hands them to
  `buildQuizPreview`, which puts a team-less, in-memory `SessionState`
  at each screen and takes the `DisplayScreen` from the display projection, so
  the preview can't draw anything `/display` wouldn't.

**Question ids belong to the quiz.** A save naming a `questionId` the quiz does
not hold (every id, for `POST /quizzes`, since a new quiz holds none) is refused with a `422` before anything is written: the id keys the
save's upsert, so an id from another quiz would move that question, with the
answers of every session played on it, into this one.

**Played quizzes.** A save (editor or CSV re-import) that would delete a
question with stored answers from any session, running or ended, is refused with
the same `409`, because deleting a question deletes its answers and so rewrites
past scores, league tables and team pages. Moving an answered question to a
different round is refused the same way: a joker is stored against a round row,
so the move would change which jokers double it. Either refusal is a `409` whose
body carries `reason: 'played_quiz'`, so the editor shows the message itself
instead of the live-session conflict banner and its refresh action. Reordering
whole rounds is allowed: each saved round names its row with `roundId` (from
`GET /quizzes/:id`), and the save keeps that row, so its jokers, extra jokers,
round ratings and Speed round mark follow it in every session. A round without a
`roundId` gets a new row, so a round added in a deleted one's place doesn't
inherit its jokers; a save naming no round at all (a CSV or Sheets re-import)
keeps rows by position. A `roundId` the quiz does not hold, or one named twice,
is refused with a `422`. Past results list rounds in the quiz's current order. Rewording an answered
question is allowed, and so is adding rounds after the played ones. A CSV
or Sheets re-import in the editor replaces every question (it carries no
question ids), so on a played quiz the save is refused with a message saying
so; edit the questions by hand, or start a new quiz for a restructured night.

**Editing a live quiz**: a quiz can be edited at any time, including while a
session on it is running (any status other than `lobby`/`ended`). Five rules
apply while live, enforced by `findLiveEditViolations`
(`apps/backend/src/quiz/live-edit-guard.ts`) as a `409` and mirrored in the
editor's disabled controls:

- **Nothing the sessions have reached moves.** Game progress is
  positional (`roundIndex`/`questionIndex`), so a shift would move the game
  onto a different question, and deleting a question cascades to its teams'
  answers. The line is the **live-edit frontier** (`LiveEditFrontier`,
  `shared/types/src/live-edit-frontier.ts`): the opened questions, the
  current round of the live sessions on the quiz, merged — with two sessions
  at different points the line is the further-on one's current round — and
  whether the current block has started locking (`hasCurrentBlockStartedLocking`:
  status `locking`, or a break or reveal status). Both the guard and the
  editor read it through `getRoundStructureEditing` (`frozen`,
  `after-opened` or `free` per round), and `GET /quizzes/:id` returns it as
  `liveEdit`. The current round and every earlier round keep their place,
  `breakAfter` (`isRoundReached`) and can't be deleted, even
  while only the current round's title card is on screen; a round before the
  current round keeps exactly its questions in their order.
- **The current round keeps its opened questions, nothing else.** Until its
  block starts locking, the questions after the last opened one can be
  added, deleted, reordered and moved to a later round (or in from one);
  the opened questions stay at the start of the round, in order — inserting
  before or between them, or moving one, is refused with a `409`. Teams'
  phones only get questions up to the furthest opened one, so nobody sees the
  change until a question opens, and the next press opens whatever now sits
  after the opened question. Once the block starts locking, and through its
  break and reveal, the round is frozen like an earlier one: adding a
  question then would put the locking countdown on a question that's no
  longer last, or add an unanswerable question to a locked block. The editor
  says so and suggests a later round. A round must keep at least one question
  (the usual empty-round validation). If Previous steps back before the
  furthest opened round, that round stays frozen — its block may already have
  locked.
- **After the current round, rounds are free.** Whole rounds after the
  current round of every live session can be added, deleted and reordered,
  and their `breakAfter` can change (the usual rules still
  apply: the last round always breaks, and a quickfire quiz keeps its
  quickfire-allowed question types — its mode never changes). Turning
  on `breakAfter` for a later round moves where the current block ends, which
  only moves the line across questions nobody has opened. Deleting every round
  after the current one ends the quiz there. A moved round keeps its row (see
  **Played quizzes**), so its jokers and ratings go with it. After the save the sessions' breaks follow the edited
  rounds (the structure is data). Removing, moving or changing the break
  setting of a round at or before the current one is refused with a
  `409`, and the editor disables those controls.
- **After the current round, questions are free.** In any round after the
  current round of every live session, questions can be added, deleted,
  reordered and moved to another such round (the editor's "Move to…" select),
  and the sessions play them in their new places when they reach them. The
  frontier is checked and applied while the live sessions are held: the
  Live edit module (`apps/backend/src/game/live-edit/live-edit.service.ts`)
  holds every unfinished session on the quiz's write queue, decides which are
  running, merges their frontiers, checks the draft, saves, then reloads each
  session (regrading opened questions whose answer or points changed) and
  delivers the outcomes once the hold is released. The game can't move past
  the frontier during a save, so a save either lands with every session still
  behind the frontier it was checked against, or is refused with a `409`
  naming that round when a press opened a question in, or started locking, an
  edited round just before it — and the quiz master reloads (the "Refresh lock
  state" button). A save waits for a press already in flight on a session of
  the quiz; sessions on other quizzes aren't held. The quiz controller only
  maps the module's errors to `409`, `412`, `422` and `404`. Only running sessions
  are checked against the frontier and regraded. Every save, with or without
  a running session, also reloads each session still in the `lobby` and
  broadcasts it to every room, so Start quiz plays exactly what the editor
  shows (corrected answers, added and deleted questions, renamed or
  reordered rounds); a lobby session has opened nothing, so it never causes
  a refusal and needs no regrade. Ended sessions are not reloaded. A re-import
  (CSV or Google Sheets link) onto a quiz another session is playing is
  checked the same way: it saves through the Live edit module, matching each sheet row to
  the stored question at the same round and position, so it is refused with
  a `409` and the same issue list when it would change what that session has
  reached, and otherwise applied under its held writes. The importing
  session's own lobby-or-ended rule stays, and its screens are sent the new
  rounds after the save (a lobby session once, by the general lobby reload;
  an ended session by the re-import's explicit reload).
- **Opened questions keep their type and choices** (`type`, `options`,
  `matchTargets`) — that's what teams answered against, and auto-grading is
  exact-match, so e.g. fixing an option's spelling would zero every team that
  picked it. Their prompt, answer, points, notes, and media stay editable.

A question counts as opened from the moment it first opens in a session and
stays opened for the rest of it, even if Previous steps back before it. Each
session stores its opened question ids (`game_sessions.opened_question_ids`),
added to whenever a press settles, so they survive a backend restart. A
session saved before this existed has none stored and derives them from its
position on restore.

A quickfire question whose reveal has aired stays closed to answers for the rest
of the session: Previous can step back onto its `locking` countdown, but the
answer is already on the big screen, so submitting is refused with "Answers are
locked for this question" and the phone shows no answer input. Each session
stores these ids (`game_sessions.revealed_quickfire_question_ids`, default `[]`),
added to whenever a press settles into `reveal`, so they survive a restart. A
session saved before this existed has none stored; on restore every quickfire
question it has moved past counts as revealed, derived from its position.

After the save, every live session reloads its in-memory quiz and rebroadcasts.
If an opened question's Answer key (its `answer`, `points` and the
`scoringMode` or `margin` its type carries) changed, its existing answers are
re-graded (`BlockGradingService.regradeForKeyFix`): auto-graded types
(`multiple_choice`/`sort`/`match`/`number`) re-score every answer — overwriting any
manual override, e.g. adjusted `per_item` credit on a sort or match question — and re-apply quickfire
speed scaling (kept to the nearest half point, so a half-credit match never
rounds back up to full points) from the response time stored on each answer at submit (so it
survives a backend restart, and a correction made before the question locks is
speed-scaled like any other); an already-graded `closest_guess` re-runs its batch,
overwriting any override like the auto-graded types;
`match-or-human` types (`free_text` and `clues`) grade answers that
match the corrected key correct, keep the admin's grade on a non-matching
answer, and send any other non-matching answer back to ungraded — including
one that was auto-graded correct under the old key (told apart by re-running
the submit-time grade against the key as it stood before the edit). The editor keeps sort/match
display order stable across saves (`savedDisplayOrder`), so a re-save doesn't
reshuffle what players see. The keys are compared with defaults filled in
(`answerKeyOf` / `isSameAnswerKey`), so a setting left unset and one saved as
its type's default are the same (`one_off` for sort, `per_item` for match): a `match` question with no stored scoring
mode (a CSV row with no `scoring` key) saved as `per_item` is not a key fix and keeps its overrides. A setting
the type doesn't carry never counts, and a margin compares by value and unit
whatever the order of its fields.

**CSV export mechanics**: purely client-side — `quizToCsv`
(`apps/frontend/app/lib/quiz-csv-export.ts`) serializes the editor's current
draft (unsaved edits included) into the same 17-column format the importer
reads, so an exported file re-imports as-is. `break_after`, `category`,
`author`, `round_note`, `show_round_note`, `not_doubled` and `speed_round` all
land on each round's last row (`show_round_note`, `not_doubled` and
`speed_round` are blank when the setting is off); `show_note` stays on
its question's own row, blank when off; `match` answers are rebuilt as
`left+right` pairs. Rounds with no questions are omitted, and the quiz mode
has no column, so it isn't exported. A `sort` or `match` question's scoring mode and a
`number` question's margin are exported in the notes cell.

**CSV import mechanics**: the browser reads the uploaded file's text directly
(`file.text()`) and POSTs it to `POST /import/preview`. The parsed
rounds/questions load straight into the in-page editable draft; saving goes
through the normal quiz endpoints above. There is no server-side import that
writes a quiz: the flow is preview → edit → save. JSON request bodies may be up
to 5 MB (`main.ts`), the same cap as a fetched sheet, so a long quiz saves and a
large CSV previews; a bigger body gets a `413`.

**Google Sheets URL import mechanics**: `POST /import/preview-from-url` accepts
a pasted `sheetUrl` instead of `csvText`. An earlier version of this rejected doing this server-side
entirely, over the SSRF risk of fetching a user-supplied URL from the
backend. The mitigation actually shipped: `sheet-url-fetcher.ts` never
fetches the pasted string — it validates the URL is `https://docs.google.com`
with a `/spreadsheets/d/{id}` path, extracts only the id (+ optional `gid`),
and builds the fetch URL itself (`.../export?format=csv`), so the fetch
target's host is always fixed at `docs.google.com` regardless of input.
Google's export endpoint always 307-redirects to a per-request URL on its own
CDN (`*.googleusercontent.com`) — even for a fully public sheet, before any
sharing check runs — so the fetch uses `redirect: 'manual'` and follows
**at most one hop**, only when the redirect target's host is
`docs.google.com` or ends with `.googleusercontent.com`; anything else (a
Google sign-in page for a non-public sheet, or a second redirect from the
CDN itself) is treated as a fetch failure instead of being followed. That
keeps the redirect target either fixed or restricted to Google's own
infrastructure, never attacker-influenced. The fetch also has a request
timeout and a response size cap. The route is gated by the same
`SessionGuard`/`RolesGuard` as the rest of `/import/*` (admin/moderator
only). This only works for sheets shared as "Anyone with the link can view"
(or public) — a private sheet's export endpoint redirects to a Google
sign-in page, which surfaces as a fetch failure with a message telling the
admin to check sharing settings.

**Image uploads**: next to each media URL field in the editor, an upload
button sends the chosen image to `POST /media` (multipart field `file`,
admin/moderator only, 5 MB cap) and fills the field with the returned public
URL — everything downstream still just sees a plain `mediaUrl`. The backend
ignores the uploader's filename and claimed MIME type: `detectImageType`
sniffs the real format from the file's magic bytes (JPEG, PNG, GIF, WebP,
AVIF — SVG is refused, it can carry scripts) and `MediaService` stores it
under `quiz-media/<uuid>.<ext>`, so an answer image's URL can't be guessed
before reveal. Storage sits behind the `MediaStorage` interface
(`apps/backend/src/media/media-storage.ts`); `MEDIA_STORAGE_PROVIDER` picks
the driver in `create-media-storage.ts`. Only `vercel-blob` ships — create a
**public** Blob store and set `BLOB_READ_WRITE_TOKEN`. With no token the app
still boots and uploads answer 503.

To swap in Cloudflare R2 (or any S3-compatible store): add
`r2-media-storage.ts` implementing `MediaStorage.put()` (store `data` at
`key` with `contentType`, return the public URL — R2 speaks S3, so
`@aws-sdk/client-s3` works), add an `'r2'` case in `createMediaStorage`,
and set `MEDIA_STORAGE_PROVIDER=r2` plus that driver's credentials. Nothing
else changes; URLs already stored in quizzes keep working because they are
plain links.

Sheet row format (one row per question):

```
round | type | question | options | answer | points | media_url | answer_media_url | notes | break_after | category | author | round_note | show_round_note | not_doubled | speed_round | show_note
```

`type` is one of the seven [Question Types](#question-types) above — see
that section for what each needs in `options` and `answer`. (A `clues` row
holds its clues in `options` separated by `|`, vaguest first, and the answer in
`answer`; whatever its `points` cell says is replaced by clues × 0.5, and
export writes the derived value, so export → import comes back unchanged.) A row typed
`audio` or `youtube` (an older export) is rejected on its `type` cell with
`Question type "audio" was removed — use free_text (or multiple_choice if the
row has options) and keep the media_url.`; there are no silent aliases.
`media_url` is optional on every type (see
[Media on any question](#media-on-any-question)). `answer_media_url` is
optional on any type (shown alongside the correct answer during reveal).
`break_after` is `''`/`0`/`1`; the **last round's break is always forced on**
regardless of its cells, since the state machine has no other way to ever
reveal it. `category` and `author` are optional, round-level metadata (a
topic/theme and who wrote the round) shown on the big screen's round intro
and round overview — like `break_after`, they're resolved per round rather
than per row: the first non-blank cell seen for a round wins, conventionally
put on its last row. `category` is matched against a fixed list —
General knowledge, History, Geography, Science & nature, Sports, Music,
Film & TV, Literature & books, Art & culture, News, Food & drink, Other
(`ROUND_CATEGORIES` in `shared/types/src/round-category.ts`) —
case-insensitively and normalized to the canonical spelling; a cell that
doesn't match anything in the list is silently left blank rather than
blocking the import (an unrecognized category is a typo, not something
worth stopping an admin's import over). The manual quiz editor offers the
same list as a `<select>`, so it can never produce an invalid value.
`author` stays free text.

`round_note` and `show_round_note` are two more optional, round-level cells
(a sheet without them still imports), resolved like `category` and `author`:
the first non-blank cell seen for a round wins. `round_note` is the round's
[Round note](GLOSSARY.md) — plain text, line breaks kept, trimmed; one over
`ROUND_NOTE_MAX_LENGTH` (500 characters) is an issue on that `round_note`
cell and blocks the import. `show_round_note` is `''`/`0`/`1` (anything else is
an issue on its cell) and turns on the round's "show on screen" setting;
`1` with an empty note is accepted and has no effect.

`not_doubled` is one more optional, round-level cell, resolved the same way
(first non-blank cell for a round wins; a sheet without the column still
imports, unmarked). It is `''`/`0`/`1` (anything else is an issue on its cell)
and `1` marks the round "Can't be doubled" (`Round.notDoubled`): a
[Not-doubled round](GLOSSARY.md). A quickfire import keeps the mark, like
`break_after`; it has no effect there. "Add to quiz instead of replacing"
appends to a round with the same title and keeps that round's own mark, as it
keeps its category, author and note.

`speed_round` is resolved the same way, `''`/`0`/`1`, and `1` marks the round a
[Speed round](#speed-rounds) (`Round.speedRound`). The import keeps the mark
in any quiz, but a quickfire quiz's editor hides it and never sends it, and
the server refuses to save it on a quickfire quiz, so a quickfire quiz has no
speed rounds.

`show_note` is an optional cell for the question on that row, `''`/`0`/`1`
(anything else is an issue on its cell). `1` turns on the question's "Show on
screen at reveal" setting; with no notes left once the `{…}` group is taken out
it is accepted and saves as off. Notes shown this way over
`REVEAL_NOTES_MAX_LENGTH` (500 characters) are an issue on the `notes` cell;
longer notes that stay host-only are fine.

## Persistence and Restart Resilience

Postgres via MikroORM. Two halves of the schema:

- **Authoring time**: `quizzes → rounds → questions`. Questions have a `type`
  (any [question type](#question-types)) plus a JSON
  payload for type-specific data (options, media URL), so new question types
  don't need migrations. A quiz carries its **quiz mode** in `quizzes.mode`
  (`pub` or `quickfire`, default `pub`), chosen at creation and never changed;
  there is no per-round flag. `SeedService.loadQuizRounds` fills each seeded
  round's in-memory `quickfire` flag from the quiz's mode, so the engine still
  reads a per-round flag. The migration that introduced the column made a quiz
  whose rounds were all quickfire (and that had at least one) `quickfire`,
  every other quiz `pub`, and fails on a quiz mixing both kinds of round.
- **Runtime**: `game_sessions → teams → answers`, plus `bonus_awards`,
  `session_team_jokers` and the `game_session_teams` roster join table. A session row stores the join code
  and the live progress columns (`status`, `currentRoundIndex`,
  `currentQuestionIndex`, `isLeaderboardVisible`), updated on **every**
  transition.

Entities live in `apps/backend/src/db/entities/`, one repository per entity in
`apps/backend/src/db/repositories/`, injected via `@InjectRepository`.
Migrations live in `apps/backend/src/db/migrations/` and run via
`pnpm db:migrate` / `pnpm db:migrate:prod`.

On boot the backend seeds the hardcoded demo quiz on an empty database, loads
every persisted session an admin has not closed (`game_sessions.closed_at` is
null; closing a session sets it; an ended session untouched for more than a
day is closed at boot, so forgotten nights don't pile up in the join list), and rehydrates each one's progress — a redeploy mid-quiz
means roughly ten seconds of frozen sockets, then every client resyncs from
its automatic reconnect. Answers, teams, and grades survive because they were
never only in memory.

Placing a session (creating it, or restoring it after a restart) ends with the
same live results read, and the same fallback, as a session write: a failed
read is logged and no longer stops a session being created or restored. That
figure stays at its empty default until the next write (an answer, grade, bonus
or press) catches it up. A new session would have read an empty leaderboard
anyway; a restored one may briefly show empty figures.

`GameProgressRepository.load()` normalizes any row still carrying the
retired `locked` status back to `question_open`, so quiz nights that started
on an older schema version keep working without a data migration.

## Authentication

- **Admin/moderator**: per-user accounts with two roles — `admin` (everything,
  including user management) and `moderator` (everything except user
  management). New accounts self-register as `pending`; an existing admin
  approves them and assigns a role (approve and deny only apply to a still-`pending`
  account: another admin's earlier decision is refused with a 409). Passwords are bcrypt-hashed; login issues
  an opaque, DB-backed session token with sliding expiration (every validated
  request/handshake pushes it forward), delivered as an httpOnly session
  cookie (`campus_pubquiz_session`, set by `POST /auth/login`). REST calls
  send it automatically (`credentials: 'include'`); the Socket.IO handshake
  reads it from the raw `Cookie` header (`extractSessionCookie`), since
  `cookie-parser`'s Express middleware doesn't run on the WS upgrade.
  Deactivating a user revokes all of its sessions immediately (the users page asks
to confirm Deactivate and Deny). The first
  admin account is bootstrapped at startup from
  `BOOTSTRAP_ADMIN_USERNAME`/`BOOTSTRAP_ADMIN_PASSWORD` env vars, since
  self-registration alone can't produce the first approver. An account that
  already holds that username is promoted and gets the env password, so a
  stranger who registered the name first can't sign in to it.
- **Teams**: join with a team name + the session's join code (picked from the
  "Pick the quiz" list, scanned from the QR code on the display, or typed into
  the "Game code" field behind the join form's "Have a game code?" toggle,
  closed by default; a `?code=` missing from the list opens it prefilled; the
  field and the list share one code, so Join sends whichever was used last), or reconnect via a saved token/recovery code — see
  [Teams](#teams-join-reconnect-kick-and-ban). Names are unique per team, not per
  session. The team code also opens the public team page with no login — see
  [Team page](#team-page).

## Sessions: Running Multiple Quizzes at Once

The backend can run several `GameSession`s concurrently, each bound to one
`Quiz` and identified by its own join code. `/sessions` is the authenticated
admin/moderator landing page for managing them:

- `GET /sessions` — list running sessions (auth-gated).
- `POST /sessions` (`{ quizId, name?, settings?, leagueIds? }`) — start a new
  session, producing a fresh join code. `leagueIds` (default none) are the
  leagues the session counts towards (see Leagues). Rounds without questions
  are not allowed: saving a quiz with one is rejected by the editor's
  validation, and `POST /sessions` answers 400 naming the round (for a quiz
  that already holds one) and creates nothing.
- `PATCH /sessions/:joinCode/settings` — settings (lobby only, 409 once
  started; 400 when Jokers would be on with the round overview off) and/or `leagueIds`, which replaces the session's leagues and is
  accepted until the session ends. A body of only `leagueIds` leaves settings
  untouched.
- `DELETE /sessions/:joinCode` — close a session; blocked mid-game (409) via
  a dedicated guard.
- `GET /sessions/public` — **unauthenticated**, so `/display` (venue TV, no
  login) can list/pick a running session without credentials. Lists only
  **listed** sessions (the server filters; `GET /sessions` for staff lists
  every session, each summary carrying `listed`). Exposes only join code,
  title, status, and team count.

Picking or starting a session in `/sessions` routes the admin to
`/control?code=<joinCode>`, which binds that admin tab to one specific session
for the rest of the flow.

## Session Stats

`/stats` lists every **ended** session; `/stats/:id` (`GET /stats/sessions/:id`,
`getSessionDetail`) is the deep dive for one: standings, a rounds table,
a questions table, highlight tiles and the Scoresheet. All of it is computed per request from
the stored rows, never cached.

An admin can delete an ended session from `/stats` (`DELETE /stats/sessions/:id`);
it is refused with 409 while the session is still open on `/control`, so close it first.

There is no fastest-answer or fastest-team highlight (the tiles were dropped):
response times show only as each standing row's average response and each
question row's `fastestResponseMs`.

Each round row carries `avgResponseMs`, the mean `responseMs` over the round's
answers that have one (null when none does); the rounds table shows it as the
**Avg. response** column, "Not recorded" when null. In normal blocks the time
runs to a team's last edit, not their first answer, so it reads as how long the
round took to settle rather than how fast teams answered.

Each question row carries `answer`, the correct answer worded by `formatAnswer`,
since a round can repeat one prompt over different media. The questions table
shows it as the **Answer** column and the **Hardest question** tile as an
"Answer: …" line under the prompt; both cut it off after two lines, with the
full text on hover.

The **Scoresheet** at the bottom of the page is the night in one grid. The
session detail carries `scoresheet: { teamId, questionId, pointsAwarded, isJoker,
verdict, answer }[]`, one cell per stored answer (departed teams' included; `answer` is the
team's answer worded by `formatAnswer`; a cell in the team's joker round shows the
doubled points with `isJoker` set, drawn with a 🃏, so a row adds up to the team's
total), and each question row carries its
`roundId` so the page can group the columns. Rows are the standing rows in their
order (a team that left greyed, ranked "left"); the columns are Rank and Team
(both stay put while the grid scrolls sideways), one column per question grouped
under "Round n" headers (hovering a question's "Qn" shows its prompt and
answer, hovering the round its title), then Bonus and Total. A cell shows the
points earned, green for `correct` and yellow for `partial`; "—" means no answer
and a muted "?" an ungraded one. Hovering a cell shows the team's answer. The
question columns and Total sort on click (a missing answer sorts below every
scored one); otherwise the server's order stands.

**Power-ups** get their own section, between the feedback and the questions.
The session detail carries `powerUps: { rows, totalUses, coinsSpent, mostUsed,
mostEffective }`, `null` when the session had power-ups off and no team bought
anything (carried coins can be spent with power-ups off). It counts the purchases
of every team that took part, departed teams included. `rows` has one row per
power-up offered (power-ups on and `maxUses` above 0) or used, in power-up order:
`uses`, `teamCount` (teams that used it), `coinsSpent`, and either `hits` (a
question power-up: the summed credit of its uses, by the **Power-up hit rate**
rule in `shared/types/src/power-up-hits.ts`) or `pointsGained` (the extra joker:
the buying teams' raw points in the rounds it doubled). `mostUsed` and
`mostEffective` (highest hit rate, question power-ups only, no minimum number
of uses) list every tied power-up and are empty when nothing was used (or, for
`mostEffective`, nothing hit). The page
shows the **Power-ups used**, **Coins spent**, **Most used** and **Most
effective** tiles over the table, whose **Effect** column reads "80% · 4 of 5"
or "+7 points"; "No power-ups used" replaces both when nobody bought anything.

**Player counts** show how many people came. They are read from the
per-session player counts (the table the teams' reports are stored in), joined
through the session and the team and never through the roster, so a team that was
kicked or left keeps its count. A team that reported none is left out of every
total and average, never counted as zero.

- The session detail carries `playerCount: { total, average, reportedTeams }`:
  `total` sums the known counts across every participant (departed teams
  included), `reportedTeams` is how many participants gave a count, and
  `average` is `total ÷ reportedTeams`, `null` when nobody reported. The page
  shows them as the **Total players** tile ("n of m teams reported") and the
  **Avg. team size** tile, both "—" when nobody reported.
- Every standing row, departed rows included, carries `playerCount: number | null`
  (the **Players** column, "—" when unknown).
- Each item of the played-sessions list (`/stats`) carries
  `totalPlayers: number | null`, `null` when nobody in the session reported
  (including every session played before player counts existed); the list shows
  it as the **Players** column, "—" when null. The column is not sortable.

A question's **correct rate** credits each answer by its verdict, never by the
question type: `correct` counts in full (a speed-scaled quickfire answer too),
`partial` counts as its points' share of the question's points (between 0 and 1),
and `incorrect` or ungraded counts nothing. The rate is the summed credit divided
by the participant count, and the hardest and easiest question highlights use it.
A `closest_guess` question has no correct rate (it has one winner by design, so
the rate says nothing): `correctRate` is `null` and the questions table shows
"—", though its answered and correct counts are still listed. It is never the
hardest, easiest, all-correct or none-correct question. The question's correct
count (fully correct answers) and a round's correct rate count only `correct`
verdicts; a round's correct rate leaves its `closest_guess` questions out, and a
round made up only of them has `correctRate: null` ("—") and can't be the
hardest round. A question the session never played (not opened and with no
stored answer; a session saved before opened questions were tracked counts every
question up to the last answered one as played) also has `correctRate: null`,
is never a highlight or in the all-correct or none-correct lists, and is left
out of its round's correct rate and points %; a round with nothing played has
`correctRate: null`. Max points, team shares and the difficulty label still use
the whole quiz. The standings table (placing, left, totals, correct count) and the
questions table's counts and rate come from the Session result module; the trophy
row is the single session winner, never every team tied for first.

The rounds table carries each round's **rating**: `rating: { average, count } | null`
on the session detail's round rows, shown as "★ 4.2 · 9 teams", or "—" when no
team rated the round. It is aggregated in SQL from the round ratings of that one
session (`avg(stars)`, `count(*)` per round), so the response never carries a
team id or name for any rating — ratings are anonymous on this page and in the API.

The session detail also carries a `feedback` section, shown on the page as
the **Rating**, **Pacing** and **Felt difficulty** tiles, **Comments** and
**Topic suggestions**:
`{ collected, comments: [{ text, submittedAt }], topics: [{ topic, count }], rating: { average, count } | null, pacing: { too_slow, just_right, too_fast }, feltDifficulty: { too_easy, just_right, too_hard } }`.

- `collected` is the session's `collectFeedback` setting (a session stored without
  it reads as `true`). When it is `false` the lists are empty, `rating` is `null`,
  the counts are zero, the three tiles read "Feedback was off" and the page shows
  "Feedback was off for this session" instead of the two sections.
- `rating` is the session rating (see `GLOSSARY.md`): the mean of every round
  rating of the session, each counting once, so a round many teams rated weighs
  more than one rated once. It is worked out from the per-round `avg(stars)` and
  `count(*)` above (the averages weighted by their counts), the same figure as
  the Feedback trends page's per-session `rating`. The tile shows "★ 4.2" with
  "37 ratings" below, or "—" when nobody rated (`rating: null`).
- `pacing` and `feltDifficulty` count how many teams gave each answer,
  read from the `pacing` / `felt_difficulty` columns of `session_feedback` and
  aggregated without a team id; teams that gave none are not counted. Each tile
  shows the most common answer ("Mixed" when the top two tie) with all three
  counts in scale order below ("2 too slow · 9 just right · 1 too fast"), or "—"
  when nobody answered. The measured **Difficulty** tile is separate and stays.
- `comments` are the teams' "Anything else" texts, newest first, with empty and
  whitespace-only ones skipped.
- `topics` group suggestions that match after trimming, collapsing inner
  whitespace and ignoring case. A group shows its most common spelling (on a tie,
  the first submitted) and the list is sorted by count, then alphabetically
  ("Geography ×4").
- The team is never selected: no team id or name reaches the response or the page.
  Comment and topic order uses when the team last sent its feedback.

### Night brief

One ended session written up as a single Markdown text for whoever writes the
next quiz (see `GLOSSARY.md`). The app makes no AI calls and adds no preamble:
the brief is data only.

- **Endpoint:** `GET /stats/sessions/:id/brief`, same guards as the other stats
  reads (admin and moderator). Returns `text/markdown`; a running or unknown
  session gets the session detail's 404, a non-numeric id a 400. It is computed
  per request and never cached. An optional `timeZone` query (an IANA zone, a
  400 when unknown; UTC when absent) sets the zone the date is written in; the
  page sends the browser's, so the date matches the one the page shows.
- **Built by one pure calc** (`apps/backend/src/stats/session-brief.calc.ts`)
  from the same rows and the same Question outcome as the session detail, with
  the same team count (departed teams included), so the figures match the page.
- **Contents:** the session name, date and team count; each round with its
  number, title, category, author (line absent when none), round note and a
  quickfire flag; each question with its number, type, prompt, correct answer,
  points, notes (without the `{…}` settings group; blank notes left out), a
  media flag, and answered, correct and partial counts with the correct rate
  (none for `closest_guess`).
- **Session level:** player totals ("7 (2 of 3 teams reported)") and a score
  spread line (top, median and bottom share of max points, across every team
  that took part; a share is capped at 100%, since a joker can take a total past
  the quiz's raw maximum). With feedback on, three more lines follow: the Session
  rating ("Session rating: 4.3 stars (3 ratings)", or "no ratings"), then
  Pacing and Felt difficulty as counts in scale order ("Pacing: too slow 0,
  just right 2, too fast 1", or "no answers"). With `collectFeedback` off the
  three lines are left out and the Feedback section's "Feedback was off."
  covers them. There is no per-round response time. **Standings** list one line per team with placing ("1st",
  "Joint 2nd", or "left" for a departed team), points (bonus awards counted,
  not itemised), share of max points and player count, in the Session result's
  order and ties. **Highlights** name the hardest and easiest question by round
  and question number with its prompt, by the stats page's rules
  (`closest_guess` never counts). A quickfire round is marked with a plain
  "Quickfire round" line.
  Each round carries its star rating (average and count, or "no ratings") and
  its correct rate (absent when the round has no question with a rate).
  **Feedback** lists topic suggestions grouped by `groupTopics` with counts and
  the comments as written, newest first, blanks skipped; with `collectFeedback`
  off it is one line, "Feedback was off."
- **What went wrong on a question**, by type (answers are worded by
  `formatAnswer` and passed through as written):
  - `free_text` and `number`: a "Wrong answers" line with the top 3 incorrect
    answers and counts, grouped like topics (`groupTopics`: trim, collapse
    whitespace, ignore case, most common spelling, ties alphabetical). Partial
    answers are not wrong answers.
  - `multiple_choice`: an "Options" line with every option in stored order, its
    pick count, and the correct one marked `[correct]`.
  - `closest_guess`: a "Guesses" line with the lowest, median and highest guess.
  - `sort` and `match`: nothing added.
  - **Ungraded answers** (only left by a force-end or a live answer-key fix) of
    `free_text` and `number` questions are grouped the same way on their own
    "Ungraded answers" line, never among the wrong answers.
- **Not played:** a question with no stored answers that the session never
  opened reads `(not played)` instead of counts; one that was opened but got no
  answers reads "Answered 0". "Opened" comes from the session row's
  `opened_question_ids`; a session saved before that was tracked (null) falls
  back to "not played" for every question after the last one with an answer.
- **Media** shows its kind (`image`, `audio` or `video`) for the question's
  media and, separately, its answer media. The URL is never written.
- **No team identity:** no team name, code or id appears in the text.
- **On `/stats/:id`** the header's "Night brief" control has **Copy** (writes the
  text to the clipboard and shows a "Copied" toast, or an error toast) and
  **Download** (saves `night-brief-<session-name-slug>-<YYYY-MM-DD>.md`, the
  date being the browser-local day the page shows). The
  `/stats` list does not get it.

### Feedback trends

`/stats/feedback` (linked from `/stats`) reads feedback across many ended sessions
at once: `GET /stats/feedback-trends?from=&to=` (`StatsService.getFeedbackTrends`,
same guards as the other stats endpoints, open to admin and moderator).

- `from` and `to` are optional `YYYY-MM-DD` dates, both inclusive, read as UTC days;
  no range means all time. Anything else, or `from` after `to`, is a 400. The range
  applies to the session's date (when it was created), and it is parsed once by
  `feedbackTrendsQuerySchema` so every section of the page shares it.
- `leagueId` is an optional league id: the endpoint then reads only that league's
  member sessions (still ended, still with feedback on) and ignores `from`/`to`, so
  it wins over the date range. An unknown league id is a 404. The page's "League"
  picker switches between a date range and a league; picking a league disables the
  date inputs, and "Date range" switches back.
- The response is `{ sessions, topics, bestRounds, worstRounds }`, where each session is
  `{ id, name, date, rating: { average, count } | null, pacing, feltDifficulty }`. `sessions` runs oldest to newest. `rating` is the
  average of every round rating the session got and how many ratings that was;
  `null` when nobody rated (the page shows "—", never zero). `pacing` and
  `feltDifficulty` are how many teams gave each answer on the final form's two
  scales (`SessionScaleCounts`, all zero when nobody answered), counted in SQL so
  no team reaches the response. The sessions table shows each as "2 · 7 · 1" in
  scale order (too slow, just right, too fast / too easy, just right, too hard),
  or "—" when nobody answered. The date range and league filters apply unchanged.
- `topics` are the topic suggestions of every session in the range, grouped by the
  same function as a single session's (`groupTopics`: trim, collapse inner whitespace,
  ignore case, most common spelling wins, the first submitted on a tie), sorted by
  count, then alphabetically. The page shows them as "Geography ×4", or "No topic
  suggestions in this range." when there are none.
- `bestRounds` and `worstRounds` are each up to `TREND_ROUNDS_LIMIT` (5) entries of
  `{ sessionId, sessionName, roundTitle, average, count }`: the highest and lowest
  rounds by average rating across the range (a round is one round in one session).
  Only rounds with at least `MIN_RATINGS_FOR_RANKING` (3) ratings count. Ties go to
  the round with more ratings, then to the newer session. The page shows them as two
  short lists, with "Not enough ratings yet" when a list is empty. With fewer than
  10 qualifying rounds the two lists can overlap: a round with at least 3 ratings
  may appear in both.
- Only **ended** sessions appear, and a session with `collectFeedback` off is left
  out (one stored without the setting counts as on), so it does not drag the trend
  down. The page writes out its empty state when no session is in range.
- Everything is aggregated in SQL and no team column is selected: no team id or name
  reaches the response or the page.

### Team stats

`/teams/:id` shows one team's history across its **ended** sessions, from
`GET /teams/:id` (`TeamHistoryService.detail`; same guards as the stats
endpoints, so admins and moderators). An unknown team id is a 404 and a
non-numeric id a 400. The response is `{ id, name, summary, sessions }`:

- `summary`: `sessionsPlayed`, `wins`, `podiums` (placing 1 to 3), `bestPlacing`,
  `averagePlacing` (one decimal), `averageSharePercent`, `averageTotalPoints` and
  `averagePlayerCount`. The placing figures are `null` when the team has no
  placing; the player count average leaves out sessions with no count and is
  `null` when there are none. The share of max points is each session's total
  divided by its max points, averaged per session, not pooled; a session whose
  quiz has no points to win is left out, and the average is `null` when every
  session is.
- `sessions` (newest first): `gameSessionId`, `name`, `playedAt`, `placing`,
  `placingTo`, `teamCount`, `hasLeft`, `totalPoints`, `maxPoints`,
  `correctCount` and `playerCount`.

Placings come from the Standings service for each session, never from SQL ranks,
so the page agrees with each session's standings table; a tie shares the
competition rank ("Joint 2nd"). A **win** is placing 1, ties included: every
team tied for first wins the night, matching the league's nights won. A session the team was kicked from or left is listed
with `hasLeft: true` and no placing: it counts in `sessionsPlayed` but not in
wins, podiums, best or average placing. The response never carries feedback or
the team code; the page's "Show team code" button fetches it on demand from
`GET /teams/:id/code`.

### Team page

`/team` is the public **team page**: a team's own history, opened with its team
code and no login. The page calls `POST /team-page` with `{ teamCode }`
(`TeamPageController`), which returns `{ name, summary, sessions }`: exactly what
`TeamHistoryService.detail` gives staff, without the team `id`. It never carries
feedback or the team code. It also carries `leagues`: the team's position in each
**current** league where it has league points (`LeagueTableService.positionsOf`, built
on the public table so the positions always agree), in the admin's league order, each with
`leagueId`, `leagueName`, `position`, `shared`, `teamCount` and `leaguePoints`. A league
that is not current, or where the team has no points, is left out; the array is empty
when there are none. The page lists them under "Leagues" as "3rd of 18 · 14 pts", or
"Joint 3rd of 18 · 14 pts" when `shared`.

- **The code never goes in a URL or query string**, so it stays out of logs and
  browser history. It travels in the POST body, is validated with Zod (a missing,
  blank or non-string code is a 400) and matched case-insensitively.
- **An unknown code is a generic 404**, "No team with that code", which doesn't
  reveal whether a team name exists.
- **The route is public** (no session cookie, no CSRF header) and uses the
  `ThrottlerGuard` (5 requests per minute per client IP) so team codes can't be
  guessed. The limit is per IP only, with no per-code or per-team counter, so
  phones behind one venue NAT share it; that is accepted at this scale. The
  client IP is `req.ip` with any `:port` a proxy appended removed
  (`config/client-ip.ts`), so a reconnecting script keeps one count.
- On a device that stores a team code (`team-storage.ts`) the page opens
  directly; otherwise it shows a code form. A typed code is saved under the same
  key `/play` uses once the server accepts it, so a laptop or a second phone
  stays signed in; when it differs from the stored code the stored team name is
  cleared too, so the join form never pairs one team's name with another's code.
  "Not your team? Switch" forgets the saved code and name (a live game link is
  kept). A saved code the server no longer knows (404: the team was merged or
  removed) is dropped quietly and the form shows.
- **Links:** the site header shows "My Team" next to "League" for everyone, signed
  in or not (inline on desktop, in the hamburger drawer on mobile; not on
  `/display`), and the `ended` phone screen shows a "My Team" link under the final
  placing, hidden on a phone with no stored team code. All are plain `/team`
  links with no code in the URL.

**A night in detail.** Each listed session is a button; opening it calls
`POST /team-page/sessions/:sessionId` with `{ teamCode }` and shows the night
inside the same `/team` page (nothing in the URL). The response is
`TeamNightDetail`: every question of the session's quiz in order (round by
round) with the round title and number, the question number, text, type and
answer kind, the question's points, the team's own answer (null when it gave
none), its verdict and points earned, and the right answer.

- **Answers are formatted on the server by answer kind** (`formatAnswer`: text,
  number and choice as typed; order as an arrow chain; pairs as `left → right`),
  for the team's answer and the key alike. A missing answer reads "No answer".
  Media questions show their text and answer, not the media.
- **Only the team's own answers are read.** Another team's answers never enter
  the response.
- **Only ended sessions the team took part in** (`StandingsService.hasTakenPart`;
  see **Took part** in the glossary: once a session ends, a roster team with no
  answer and no bonus award did not take part, and is left out of its standings,
  participant count and every correct-rate denominator). A session still
  running, one the team never joined and an unknown session or code all get the
  same generic 404, so a kicked team still sees its answers. Validation and the
  public route are the same as for `POST /team-page`. The throttle is looser
  (30 requests per minute per client IP, counted separately from the history
  call) because a team opens several nights and phones share a venue NAT.

The `/teams` directory (`GET /teams`) shows the same figure: each list item
carries `averagePlacing: number | null`, computed by `averagePlacingOf` over
`TeamHistoryService.resultsForTeams`, so the directory and a team's page always
agree. It is `null` for a team with no placing (shown as "—" in the **Avg.
placing** column). `sortBy=averagePlacing` is a sort column alongside `joinedAt`
and `sessionsJoined`; teams with no placing sort last in both directions.
`sessionsJoined` (the **Sessions played** column) counts the ended sessions the
team took part in and equals the team page's `sessionsPlayed`; a lobby or running
session is not counted until it ends. It is computed in SQL
(`EndedSessionsRead.sessionsPlayedQuery`), so sorting and paging by it stay in the
query. Because
placings are not SQL ranks, this sort loads every team's results and orders and
pages them in memory; the other sorts only compute the figure for the visible page.
The page opens on most sessions played first. An optional `search` narrows the
list and its `total` to teams whose name contains it, ignoring case, under every
sort.

A **quickfire-only team** (see `GLOSSARY.md`) took part in at least one ended
session and every one of them was quickfire. `GET /teams` lists either the other
teams (default) or, with `showQuickfireOnly=true`, only the quickfire-only teams,
in the list and in `total`; a team with no ended session and a team with any pub
session are only in the default list, so no list holds every team. The directory's
"Only quickfire-only teams" checkbox sets it, starts unchecked, is not remembered
and resets the list to page 1; its empty list reads "No quickfire-only teams."
(with no search). A quickfire night counts in **Sessions played** but is
left out of **Wins** and **Average placing** (a `TeamSessionRow` carries
`isQuickfire`; `teamHistoryOf` and `averagePlacingOf` skip it), on the team page,
the staff team page and the directory alike.

## Leagues

A **league** (see `GLOSSARY.md`) is a named competition, such as a semester's, that
ended sessions are added to. This section covers storage, the admin side, league
points, the table and the public page.

- **Storage.** `leagues` (`id`, `name`, `startsOn`, `endsOn`, timestamps; a check
  constraint keeps `endsOn >= startsOn`) and the `league_sessions` join table (league,
  game session; unique pair, `on delete cascade` on both sides). Deleting a league
  removes only its league rows and memberships, never a session, team or answer.
  Deleting a session removes its memberships.
- **Quickfire sessions don't count.** The league table skips any quickfire session in
  the league (sessions of migrated quizzes; a quickfire session can't be added).
- **Dates are a label.** They never decide membership. They decide which leagues are
  **current**: `endsOn` is today or later, where "today" is the date at the venue
  (`Europe/Prague`, `league/venue-date.ts`, since no time-zone setting exists).
- **Admin REST** (`LeaguesController`, `@Roles('admin')`, validated with Zod in
  `league.schema.ts`; a blank name, a malformed date or `endsOn` before `startsOn` is a
  400; a moderator gets 403):
  - `POST /leagues` and `PATCH /leagues/:id` with `{ name, startsOn, endsOn }`
    (the name is trimmed), `DELETE /leagues/:id`;
  - `POST /leagues/:id/move` with `{ direction: 'up' | 'down' }` swaps the league with its
    neighbour in the admin order (`leagues.sort_order`, higher first, ties newest first;
    a new league goes to the top; at either end nothing changes). The staff list and the
    public list both follow it, the public list with current leagues always before ended
    ones;
  - `POST /leagues/:id/sessions` with `{ gameSessionId }` and
    `DELETE /leagues/:id/sessions/:gameSessionId`. Only an **ended** session can be
    added (a lobby or live session is a 409, an unknown league or session a 404),
    and a **quickfire** session never (400: "A quickfire session can't be added to a
    league"). Adding twice changes nothing; removing a session that is not in the league is a
    no-op. Both work for any league, current or not.
- **Staff read** (admin and moderator): `GET /leagues` lists leagues, newest first, each
  with `current` and its `sessions` (id, join code, display name, played-at).
  `GET /leagues?current=true` keeps only current leagues, which feeds the session
  form's checkboxes.
- **Sessions opt in** (admin and moderator, the same roles that create a session):
  `POST /sessions` and `PATCH /sessions/:joinCode/settings` take `leagueIds: number[]`
  (Zod-validated: positive integers). A write replaces the session's whole set of
  memberships; `[]` clears it. Every id must be an existing **current** league, except
  that a league the session is already in may stay after it stops being current;
  otherwise it is a 400 and nothing is written (on create, before the session exists).
  A session that has ended is a 409. The form's checkboxes (session-create dialog and
  the `/control` Session Settings panel) list current leagues, plus any league the
  session is already in; with none to show the section is hidden.
- **`/leagues` page** (admin only, "Leagues" in the account menu): a create form, and
  per league an edit form, delete (behind a confirmation), its sessions each with
  Remove, and "Add a session" choosing from ended sessions not yet in it (the latest
  100). Each list has an empty state. Up/down arrows on each league set the order the
  public `/league` page shows.
- **League points** (pure module `league/league-table.calc.ts`; the scale is
  `LEAGUE_PLACING_POINTS = [5, 4, 3, 2, 1]` and `PARTICIPATION_POINTS = 1`). Per ended
  member session a team earns the points for its Standings **placing** (tied teams each
  get their shared place's full points; nothing below 5th) plus one participation point
  for having answered at least one question. A team that left has no placing, so it gets
  the participation point only. A team that never answered earns nothing and does not
  count as having played the night. Placings come from `StandingsService`, never
  recomputed.
- **League table.** Teams are ranked by league points, then more **nights won** (every
  team whose Standings placing is 1 in a session, so a tie for first credits each tied
  team), then better **average placing** (compared unrounded and shown to one decimal; a
  team with no placing sorts last); teams level on all three
  share the position (1, 1, 3). Each row has `teamId`, `teamName`, `leaguePoints`,
  `nightsPlayed`, `nightsWon`, `averagePlacing` and `position`. Only **ended** member
  sessions count, a session in two leagues counts in both, and non-members never count.
  `LeagueTableService.table(leagueId)` returns a league's table for any caller (the team
  page's position and the lobby's top 5 reuse it).
- **The lobby's league (`leagueTop`).** The display view (and only it) carries
  `leagueTop: { name, rows } | null`: the league the session is in (the one created
  most recently when it is in several; `null` when it is in none) and the first
  `LEAGUE_TOP_SIZE` (5) rows of its table, from `LeagueTableService.topFor`. The
  session being played has not ended, so it is not in the rows. The server keeps it in
  the live session as a cache, read when the session is created or restored after a
  restart and re-read whenever the session's `leagueIds` change (`POST /sessions` and
  `PATCH /sessions/:joinCode/settings` do it inside the session write, in the league
  change module `game/state/league-changes.ts`, which checks every ticked id before it
  writes the settings or the memberships, so a refused PATCH stores nothing) and
  whenever an admin edits or deletes a league or adds or removes one of its sessions
  (`LeaguesController` re-reads every live session, then broadcasts the state of those
  whose league changed) or merges two teams (`TeamsController` does the same after
  `POST /teams/:id/merge`), so a reconnecting or second big screen gets it in its first
  snapshot. It is read at placement and on league changes only, never on score writes
  (an answer, grade or bonus), because a league table counts only ended sessions and so
  can't change from this session's scoring; it is not one of the **Live results**. A failed read is logged and leaves the
  lobby without a league. The lobby screen draws it beside the join details, and nothing when
  it is `null`; a league with no finished night shows "No points yet".
- **Public REST** (`PublicLeaguesController`, no login; no team codes, tokens or feedback
  are exposed):
  - `GET /leagues/public` lists every league (`id`, `name`, `startsOn`, `endsOn`,
    `current`), current ones first, then the rest, each newest first;
  - `GET /leagues/:id/table` returns the league's fields plus `rows` (the table above);
    an unknown league is a 404.
- **`/league` page** (public, no login): current leagues first as buttons, then the
  rest (marked "ended"), and the selected league's table. Empty states for no leagues
  and for a league with no finished night yet. Everyone gets a "League" link to it in the
  site header (inline on desktop, in the hamburger drawer on mobile). A "How league points work" section at the
  bottom states the scale, the participation point and the tie-breaks.

## Deploy and CI

- **Backend** deploys to Azure App Service (Web App `campus-pubquiz-backend`)
  as a Docker image built from `apps/backend/Dockerfile`, as a single
  instance — no horizontal scaling, no Redis adapter (see `CLAUDE.md` → Known
  Tradeoffs). It must never go on Vercel: serverless and Socket.IO are
  incompatible. Deploys are manual: pushing a `v*` tag runs
  `.github/workflows/deploy.yml`, which builds the image, pushes it to GHCR
  and points the Web App at it. The backend reads these env vars:
  `DATABASE_URL` (Postgres), `FRONTEND_ORIGIN` (the one origin CORS allows),
  `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD` (the first admin,
  created at boot) and `BLOB_READ_WRITE_TOKEN` (media uploads; without it the
  app boots and uploads answer 503). `GET /` is the health check.
- **Node version** is pinned to an exact patch release (`node:22.23.4-alpine`
  in the Dockerfile, `node-version: 22.23.4` in CI) so a security fix
  shows up as a commit. Bump both together when Node ships a security
  release, then cut a tag to redeploy.
- **Frontend** deploys separately; its origin is what `FRONTEND_ORIGIN`
  allows through CORS (see `cors.config.spec.ts`). In production it is the only
  origin allowed; localhost and venue-LAN origins are accepted in dev only.
  While it runs on a different site from the backend (`*.vercel.app` vs
  `*.azurewebsites.net`), the session cookie is third-party (`SameSite=None`):
  Safari and every iPhone browser drop it, so staff must use Chrome or
  Firefox, and the login page says so when the cookie is dropped. The fix is
  one shared domain; see [ADR 0007](docs/adr/0007-frontend-and-backend-share-one-site.md).
- **CI** (`.github/workflows/ci.yml`) runs `pnpm build && pnpm lint && pnpm test`
  on every push to `main` and every PR. Build must come first:
  `@campus-pubquiz/types` resolves via its `dist/`, so frontend/backend type
  checking needs it built; `pnpm -r` runs workspaces in topological order, so
  `pnpm build` alone handles that.
- **Browser E2E** (Playwright, `e2e/`) runs locally only (`pnpm e2e`): it is
  not part of CI, `pnpm test` or the pre-commit hook. See the README's
  "Running E2E".
- The backend's Postgres specs share one real `postgres:16-alpine` container
  per test run (`@testcontainers/postgresql`). Jest's global set-up
  (`apps/backend/src/test-db/`) starts it and runs the real migrations on a
  template database once; each Jest worker clones its own database from that
  template, and a spec gets it by calling `useTestDatabase()` inside a
  top-level `describe` (every entity table is emptied after each test). The
  global teardown stops the container. That works on GitHub's `ubuntu-latest`
  runners without a `services:` block, since Docker is preinstalled; with
  Docker stopped the run fails once with "Docker is required". No spec starts
  its own container. A spec that must begin with no tables (the migration
  backfill spec) calls `useUnmigratedTestDatabase()` instead, which makes an
  empty database on the same container and drops it afterwards.
