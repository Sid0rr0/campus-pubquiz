# Campus Pub Quiz — Domain Language

A live pub quiz: a quiz master runs the game, a big screen shows it, and teams answer on their phones.

## Quiz structure

**Round**:
A titled group of questions in a quiz, shown to teams under one round intro.

**Block**:
A run of consecutive rounds that is graded and revealed together, ending at a round marked to break after it. The last round always ends a block.
_Avoid_: section, segment, grading group

**Block in play**:
The questions of the current block a session has reached. While answering, those up to the furthest opened one (Previous never hides one); once the block locks, the whole block; at `ended`, the last block played, up to where progress stands. Grading, the answering gate and opened questions all cover the block in play. The **Block module** (`shared/types/src/block-in-play.ts`) answers it for any progress; the reveal views are built from its positions.
_Avoid_: current block, active block

**Quiz mode**:
How a quiz is played, chosen when the quiz is created and never changed: a **pub quiz** (answers stay open until a block locks, then a break, then the reveal) or a **quickfire quiz**. Every round of a quiz plays in its mode; a quiz never mixes the two. A quickfire quiz's sessions have no jokers, power-ups, coins, leagues or Versus.

**Quickfire quiz**:
A quiz where every question is its own block, so each one is locked, scored and revealed before the next, and a faster correct answer scores more.
_Avoid_: kahoot, kahoot round, kahoot mode

**Revealed quickfire question**:
A quickfire question whose reveal has aired. It stays closed to answers for the rest of the session, even when Previous steps back onto its locking countdown, because its answer was on the big screen.

**Locked**:
A question that no longer accepts answers. A block's questions lock together when its break starts; locked is a property of questions, not a status of the game.

**Locking**:
The final countdown on a block's last question; teams can still answer until it runs out and the break starts. Earlier questions in the block stay open until then.
_Avoid_: closing, last call

**Opened question**:
A question the big screen has shown in a session, remembered for the rest of that session even if Previous steps back before it. It keeps its place in the quiz, its type and its choices. Unopened questions can still be added, moved and deleted while the quiz is running, as long as their block hasn't started locking.
_Avoid_: shown question, locked question (locked means no longer accepting answers)

**Live-edit frontier**:
Where the live sessions on a quiz have got to — their opened questions, the current round of the furthest-on one, and whether that round's block has started locking. The rounds after the current round can be added, deleted and reordered, and their break-after can change (which moves where the current block ends); the current round and earlier ones keep their place and break-after. Questions in rounds after the current round can be added, reordered, moved between those rounds and deleted. In the current round the questions after the last opened one can too, until its block starts locking; from then on its rounds are frozen. Rounds before it are always frozen. It is checked and applied while the live sessions are held, so the game can't move past it during a save.

**Round identity**:
A round stays the same round through every edit of the quiz, wherever it moves and whatever questions it gains or loses; it's gone only when the quiz author deletes it. Jokers, extra jokers and round ratings stay with it, in past sessions as well as live ones. A round added in a deleted round's place is a new round. A CSV or Sheets re-import names no rounds, so there the round in each place stays the same round.

**Question type**:
What a question asks teams to do (free text, number, multiple choice, sort, match, closest guess), which fixes how its answers are graded and whether it can appear in a quickfire quiz. Media is not a question type.
_Avoid_: question kind, question format

**Media**:
An image, sound or video that any question can carry, shown on the big screen while the question is asked or when its answer is revealed. A video is either a YouTube link or a link to a video file. Which of these it is follows from the link, not from the question type. A YouTube Short linked as a Short is shown upright.
_Avoid_: audio question, video question, YouTube question, picture question (no such types)

**Clip**:
The part of a question's video that plays while the question is asked, set by a start and end time.

**Reveal clip**:
The part of a video that plays when a question's answer is revealed: either the question's own video or a separate answer video, set by a start and end time. With neither time set, the question's own video plays the same part as its Clip (also when the answer video is a link to that same video), and a different answer video plays whole.
_Avoid_: answer clip (could be read as a team's answer)

**Hidden video**:
A video played as sound only, covered on the big screen until the question's answer is revealed.
_Avoid_: audio-only (a question's media can itself be plain sound)

**Unplayable video**:
A question's video that won't play on the big screen: the YouTube video was removed, made private, or its owner blocks it from being shown on this site, or the video file doesn't load. The quiz author is warned about it while writing the quiz, but can still save. If it turns up only during the quiz, the big screen hides it and staff are told.
_Avoid_: broken link (the link itself may be fine), blocked video (only one of the causes)

**Answer kind**:
How a question is answered: typed text, a number, picking a choice, putting items in order, or pairing items up. Question type says what a question asks teams to do; answer kind says how they enter the answer, and it is worked out from the type. Branch on this, not on the type, when behaviour differs by how a question is answered.
_Avoid_: input kind (the registry field that is its default)

**Clue question**:
A question type where the quiz master shows clues to the whole room one at a time, and teams type their answer. A right answer is worth half a point for every clue the room had not yet seen when the team answered, counting the latest clue shown, so on a five-clue question 2.5 on the first clue down to 0.5 on the last; the clues set the question's points, and the quiz master's grade buttons are wrong or right (any other amount goes through Custom). Once another clue is shown, a team's answer can no longer be changed. A round that has a Clue question is a **Not-doubled round**, and no question power-up works on a Clue question.
_Avoid_: help points, hint question

**Clue**:
One line of a clue question, shown to the room by the quiz master. Showing the next clue is not a reveal: a reveal shows answers.
_Avoid_: hint (that's what a free-text power-up gives one team)

**Showdown**:
A tiebreak played between teams tied on the leaderboard, in which every tied team guesses at once and the guesses are then revealed one by one in a fixed seat order, then the answer and the winner. A **Stepped reveal** that holds at both ends, and whose first Advance waits until every team has guessed. The winner's points are stored as a custom bonus award that ignores the session's bonus categories and caps, so a showdown always pays out.
_Avoid_: tiebreaker round, sudden death

**Grading**:
The quiz master marking a team's answer. It can happen as soon as an answer arrives; if the team then revises an answer into something that doesn't match the key, its mark is cleared and must be given again. A free text answer that matches the key is graded correct automatically; only the others wait for the quiz master.
_Avoid_: scoring, marking

**Answer list**:
One question's answers from every team with their grades, as staff see them on `/control` and `/remote`. It is read when a question is picked and kept current by the live answers broadcast.
_Avoid_: live answers, answers slot

**Answer key**:
What an answer is graded against: the correct answer, the points, and the question type's grading settings (a sort or match question's scoring mode, a Number question's margin), with any setting left unset filled in with its default. A key fix is a change to an opened question's answer key.
_Avoid_: grading fields, key fields

**Scoring mode**:
A grading setting on sort and match questions that says how a part-right answer turns into points. There are three modes: **exact**, where only a fully right answer scores (sort only); **per item**, where each item in its right place or paired right earns its share of the points (match's default); and **one off**, which gives half points to an answer one mistake away from right (two sort items swapped, or one match pair wrong); sort's default.
_Avoid_: sort scoring, match scoring, all or nothing, partial (as a mode name), grading mode (that is the Grading policy's split by how a type is graded)

**Question record codec**:
The one place a question is converted between its stored row (columns plus a parsed payload), its preview (the shape the quiz editor and import work with), the seeded question a session holds, and the CSV sheet row. One field table decides when each shape carries a field: options, match targets, media, clip bounds, and grading settings (the ones the question type registry lists for the type). Any other field is dropped. The editor asks the same table for the media and clip rule. Unset stays unset; the Answer key owns defaults.
_Avoid_: question mapper, payload mapper

**Grading policy**:
The one rule set for what each grading mode does on each grading event: submit, hand grade, lock, quickfire speed scoring, key fix. It also decides what a client may grade now: it works out each answer's grading state, and the clients are sent the result.
_Avoid_: grading rules, grading service

**Grading state**:
A property of an answer in the admin answer list: `graded` (it has a grade), `ungraded` (no grade yet and the quiz master can grade it now) or `awaiting_batch` (no grade yet; its question's batch grades it when the block locks, so it can't be hand-graded until then). Worked out by the Grading policy; /control renders it and never asks the question type. Not the same as **Ungraded**, but they agree: an `ungraded` answer is one of those, an `awaiting_batch` answer is not.
_Avoid_: grade status

**Verdict**:
How one graded answer was judged: `correct`, `partial` or `incorrect`. It is separate from the points the answer earned, which speed scoring and rounding can scale, so a correct answer can earn less than full points. Teams see their own verdicts on their phones during the reveal.
_Avoid_: result, mark, outcome

**Perfect round**:
A round in which a team has a `correct` verdict on every question. A `partial` or an unanswered question breaks it; how fast the answer came or on which clue does not matter. Closest-guess questions are left out, so a round of only closest-guess questions is never perfect. The leaderboard marks it with a 🔥 per perfect round. Not the same as the **clean sweep** fun fact, which is about a whole block.
_Avoid_: clean round, full marks

**Half points**:
Exactly half a question's points, so half of a 1-point question is 0.5 and half of 3 is 1.5. Points the app works out itself (a part-right match, a quickfire speed score) are kept to the nearest half point.
_Avoid_: partial points (a partial answer can earn any share, not just half)

**Speed round**:
A pub quiz round the quiz author marks as a race: on each of its questions, the three fastest `correct` answers earn a **Speed bonus**. An answer's time runs from the question first being opened to the team's last change of its answer, so a correction costs the team its speed. Closest-guess and Clue questions in a speed round earn no speed bonus, and neither does a team banned when the speed bonuses are decided. A quickfire quiz has no speed rounds.
_Avoid_: fast round, quickfire round (quickfire scales every answer's points by speed; that's **speed scoring**)

**Speed bonus**:
The 0.5 points added to one of the three fastest `correct` answers to a question in a **Speed round** (more than three when teams tie to the millisecond on third). It is part of the answer's points, so a doubled round doubles it. A question's speed bonuses follow the current verdicts until the quiz master hands one out or takes one away. From then on that question is **manual**: the quiz master decides which `correct` answers have one, any number of them, until a key fix makes it automatic again. An answer that stops being `correct` loses its speed bonus.
_Avoid_: bonus (on its own; that's a **Bonus award**), speed points

**Margin**:
How far a Number question's answer may be from the key and still be correct, either as a percentage of the key or as an absolute amount; both ends count. A margin of 0 means only the exact key is correct.
_Avoid_: tolerance, error margin, range

**Accepted range**:
The lowest to highest answer a Number question's margin counts as correct, for the current answer key. With a margin of 0 it is the key alone.
_Avoid_: margin (the margin is the allowed distance; the accepted range is the answers it lets through)

**Ungraded**:
An answer still waiting for the quiz master to grade it, and a question with at least one such answer. closest*guess is never ungraded: it is graded in one batch at the lock.
\_Avoid*: unmarked, pending

**Break**:
The pause after a block locks, in which the quiz master finishes any grading still open. The quiz cannot leave the break while an answer is ungraded.

**Fun fact**:
A line of trivia about the session so far, shown on the big screen during a break. It is drawn only from blocks already revealed, or from figures that give no answer away, so it never hints at the block in play. It appears about 30 seconds into the break, and the quiz master can switch all fun facts off for a session.
_Avoid_: stat, highlight (that's a stats-page tile)

**Rank callout**:
What the quiz master can say about a team as the leaderboard reveals its rank, worked out from the night's results rather than written by anyone: its perfect rounds by name, points gained in the block, rank movement, joker, bonus or penalty, the gap to the next place, and the block's biggest gain. The admin console and the presenter remote show the callout for the rank just revealed beside the dimmed next rank to come (a tied group's header names every place it fills, e.g. "3rd - 2nd"), and the question browser's 🏆 marker after each block's break previews any reached block's whole board (tagged "grading not finished" while answers are ungraded; a team that left shows as "left"); teams and the big screen never see it.
_Avoid_: leaderboard notes (notes are written by the quiz author), talking points

**Break review**:
Stepping back through a block's locked questions during its break, with answers still hidden, e.g. to show a question to the room again. A session with **Early answer reveal** has none: stepping back from its break walks the early answer reveal instead.

**Early answer reveal**:
A pub quiz session setting under which a block's correct answers are shown as soon as it locks, before its break, while grading is still open. Teams see their own answers beside the correct ones but no verdicts or points. The block's results (verdicts and the leaderboard) follow the break, and there is no separate reveal after it. Off by default.
_Avoid_: early reveal (a reveal shows results too), answers first

**Round title card**:
A screen showing a round's name before its content: the round intro before its questions, the break round intro when break review steps across it, and the reveal intro before its answers are revealed.

**Round note**:
What the quiz master says when a round's intro is on air, written on the round. It is always shown on the presenter remote while the round intro, the break round intro or the reveal intro is on air, and on the admin console with the round's title card; on the big screen too when the round is set to show it, though never on the reveal intro; never on phones. The Quiz preview's host-only panel shows it on the round intro (when the round doesn't show it on screen) and on the reveal intro. Not the same as **Question notes**, which are written on a question and reach the big screen only during its reveal.
_Avoid_: title card note, intro text, round description

**Question notes**:
What the quiz master needs to know about a question, written on the question: grading hints, pronunciation, the story behind the answer. The quiz master sees them on the presenter remote whenever that question is on the big screen (asked, reviewed in the break or revealed), and on the admin console with the question. The big screen shows them only during that question's reveal, once its answer is on air, and only when the question is set to; phones never do. Settings written into the notes in braces (a video's start and end, a margin, a scoring mode) are settings, not notes, and are never shown as notes.
_Avoid_: host notes, question note

**Display screen**:
The screen the big screen draws, named by the server in the display view as `screen` with a kind and the content that kind draws (the question, the round's title, category, author and note, the break number, the leaderboard board and whether it is final, the active showdown). `/display` switches on the kind and looks nothing up. Its kinds are the On-air screen's plus `blank`, which the server sends (and logs) when it can't find a screen's content, so the big screen is never silently empty. Not the same as the On-air screen, which only names the screen (with ids and indexes) for the admin room, the presenter preview and the round note rule.
_Avoid_: display state, big-screen view

**Control availability**:
What the quiz master can do right now, carried in the admin view as `controlAvailability`: start, end, close the session, toggle the join overlay, replay media, pause media, whether the media on the big screen is an Unplayable video, whether answer status is shown, and the teams tied for first. The server builds it from the same Display screen `/display` is sent, so the media buttons follow exactly the media the big screen is playing; `/control` and `/remote` render it and work out nothing themselves.
_Avoid_: admin controls, button flags

**Screen position**:
The number the server sends in the display view (`screenPosition`) that orders the On-air screens of a quiz: it grows on every forward move through the quiz (start, Advance, end), falls on Previous, and stays put for overlays, leaderboard rank reveals, showdown and closest-guess steps, and media actions. `/display` feeds it to the live-change helper so a one-off effect can tell a forward move from a Previous. Not the same as the screen key, which only says the screen changed and not which way.
_Avoid_: revealPosition, quiz position

**Big-screen mute**:
The quiz master's switch that silences everything the big screen plays: the quiz's own sounds and every question's media. Media keeps playing while muted, just without sound. It belongs to the session, so a reloaded big screen comes back muted.
_Avoid_: display sound (sounds like only the quiz's own effects), media pause (stops the picture too)

**Quiz preview**:
A saved quiz's display screens, stepped through by staff without a session, to check its content before the night. Nothing is played, stored or counted, and no team can join. Its "like the night" order is walked by the same dry-run press as the presenter preview (see **Commit a move**). Its host-only panel follows the same rule as the presenter remote, minus what the frame already shows. Not the same as the presenter preview, which describes the next press in a live session.
_Avoid_: rehearsal, test session, dry run

**Phone screen**:
The screen a team's phone shows, named by the server in the players view as a `phoneScreen` with a kind (`leaderboard`, `block`, `lobby`, `rules`, `power_up_overview`, `round_overview`, `joker_pick`, `round_title`, `ended`, `showdown_guessing`, `showdown_reveal`). `/play` draws by that kind rather than working it out from the game state. The `block` kind is the block browser, shown while the block is answerable and through break and reveal, and carries its mode (`answering` while the block is answerable, `locked` in break and break review, `revealing` from the reveal intro through reveal) and the question the big screen is revealing; the block browser draws from the mode alone. It does not say which team a phone belongs to: on `showdown_guessing` the phone picks the guess form or the "Tiebreaker in progress" message from its own team id.

**Reveal kind**:
How the screens reveal a revealed question: `answer` (the question with its correct answer, laid out by its answer kind), `closest_guess` (the step-by-step closest-guess reveal) or `closest_guess_pending` (display and players views: a `closest_guess` question whose answer step isn't on air yet, so no answer). Decided once by the Screen projection from the question type registry.
_Avoid_: reveal type, reveal mode

**Closest-guess reveal**:
The step-by-step reveal of a closest_guess question: the question; then the smallest guess, the highest guess, the correct answer and the closest teams, one more line per Advance (one step when nobody guessed). A **Stepped reveal** that falls through to the next screen at both ends. Its disclosure is sent to each screen already trimmed to the step on air, so the reveal screen draws what it is sent and never sees a step number.

**Stepped reveal**:
The walk one line per Advance, and back one per Previous, that the **Closest-guess reveal** and the **Showdown** share, and that a **Clue question** uses to show its clues (not a reveal, but the same walk). One module owns it: it knows which stepped reveal is on air, keeps the session's single ephemeral step counter (`revealStep`), and decides what a press does (a new step, a hold at an end, a fall-through to the next screen, or a wait). Each reveal only supplies its step count, what happens at its ends, a guard on the first Advance and its own lines. The step survives every action that leaves the reveal on air, including the leaderboard and the join overlay; only a different reveal restarts it. The clue walk is the exception to the usual start step: landing on a Clue question, forward or by Previous, puts it on the **highest clue shown** for that question (session state that only grows; the first clue on first opening). Read a reveal's step through the module, never the raw counter, so composing a showdown during another reveal disturbs neither.

**Auto-advance**:
A phone setting, on by default and remembered on that phone. On, the block browser follows the big screen's current question and reveal step; off, the team browses the block freely with previous/next.

## Bonuses

**Bonus award**:
Points the quiz master gives a team outside question grading, under one bonus category. The points can be negative, as a penalty. "Bonus points" means the points a bonus award carries.
_Avoid_: bonus (on its own), extra points

**Bonus award policy**:
The pure rules for whether the quiz master may give a bonus award (and the coin award given with it) or edit one, and what is then stored: the category and points, the reason, the block, and the coins given in the same step, split into the award's own shot/selfie coins and any coins beyond them. The bonus service only stores what it allows.

**Bonus category**:
What a bonus award was given for: shot, selfie, or custom. A custom award carries a reason the quiz master writes.

## Jokers

**Joker**:
A team's one chance per session to score double on a round it chooses, in a session played with jokers. A **Not-doubled round** can't be a joker round. A team "plays its joker" on a round.
_Avoid_: double points (that's the effect), 2× round, power-up (that's bought with coins; see **Extra joker**)

**Joker round**:
The round a team played its joker on: the team's points from its answers to that round's questions count double, while bonus awards never do. Once the joker pick closes every team has exactly one, chosen or drawn at random, and the quiz master can change it until that round starts.
_Avoid_: double round, doubled round (a joker round is one kind of **Doubled round**)

**Doubled round**:
A round that counts double for a team in a session: its **Joker round**, or a round it bought an **Extra joker** for. No round counts more than double, so a round that is both is doubled once. A round stays doubled when the quiz author reorders the rounds, in past sessions as well as live ones: a round is the same round wherever it moves.

**Not-doubled round**:
A round no team can double, neither with its **Joker** nor with an **Extra joker**: one the quiz author marks "Can't be doubled", or one that has a **Clue question**. Marking a round doesn't change rounds already doubled in past sessions, and a live session refuses the mark on a round a team already doubles.
_Avoid_: clue round (a Clue question is only one reason), joker-free round

**Joker pick**:
The timed window after the round overview in which teams choose their joker round on their phones. It closes when its minute runs out or the quiz master moves on, and stepping back onto it reopens it with a fresh minute. A team that hasn't chosen when it closes gets a random round. It is the `joker_pick` status, switched on by the Jokers session setting, which needs the round overview.
_Avoid_: joker vote, joker selection

## Power-ups

**Power-up**:
A one-off help a team buys with coins, in a session played with power-ups. Most act on one question and can be used once per question while it can still be answered: **50/50**, **first letter** and **letter count** (free text: the key's first letter, or its letters as blanks), **pin one** (sort or match: one item's right place or one right pair, locked in) and **wider margin**. The extra joker acts on a round. Showdowns take no power-ups. The quiz master chooses which power-ups a session offers, what each costs and how many times a team may use each in the session. A used power-up is never refunded. What a team can buy right now is the **Power-up offer**.
_Avoid_: lifeline, boost, cheat

**Power-up offer**:
What a team can buy right now and, for each power-up it can't, why not: bought now, held back only by coins or Ask the room's readiness, or not available now. One shared module answers it for both the phone's power-ups list and the server's refusal of a buy, so the two never disagree. It covers the question power-ups and the extra joker.
_Avoid_: shop, power-up rules

**Power-up overview**:
The screen after the rules that lists every power-up the session offers, with what it does and what it costs, plus how coins are started, carried and earned. The big screen and the phones both show it; a phone also shows its team's coins. It appears only in a session played with power-ups that offers at least one, and Advance and Previous skip it otherwise. It is the `power_up_overview` status.
_Avoid_: power-ups slide, shop

**Coin**:
What a team spends on power-ups. Coins are never points: they count towards no score, placing or league. A team starts a session played with power-ups with the session's starting coins, plus any carried coins, and earns more from coin awards; coins left at the end of the session are lost. A team's coins never go below zero. A team's balance comes from the **Coin ledger**.
_Avoid_: points, credits, token (that's the team's reconnect credential)

**Coin ledger**:
The one module that answers a team's **Coin** balance from the session's cached state: starting coins (only with power-ups on) + carried coins + coin awards − purchase costs, never below zero, and the debt that floor hides. The purchase costs come only from the session's **Scoring records**: a write that holds fresher stored purchases puts them there (and adds a purchase it stores) before asking the ledger, so the control panel and every team's phone show the same coins.

**Coin award**:
Coins the quiz master gives or takes from a team during a session, separate from any bonus award even when given in the same step. A shot or selfie bonus award with positive points comes with two coins in a session played with power-ups, unless the quiz master gives fewer in the same step; any coins given beyond those are a separate coin award.
_Avoid_: bonus coins, coin bonus

**Carried coins**:
The two coins a team brings into a session for having rated every round of its last ended session that shares a league with it. They are decided when the quiz starts (or when the team joins, if later) and can be spent even in a session played without power-ups. A session in no league brings no carried coins.
_Avoid_: carried coin, rating coin, loyalty coin

**50/50**:
A power-up on a multiple-choice question that removes options for one team, leaving half of them (rounded down, never fewer than two) with the right one always among them. Not offered on a two-option question.
_Avoid_: fifty-fifty hint, option removal

**Ask the room**:
A power-up on a multiple-choice question that shows one team how the other teams' answers split across the options, as percentages taken at the moment it is bought. It needs at least three other teams' answers and never names a team or says which option is right.
_Avoid_: poll, ask the audience

**Wider margin**:
A power-up on a Number question that doubles its margin for one team; on a question with no margin it gives the default margin instead.

**Extra joker**:
A power-up that doubles the next round for a team, on top of its joker if the session has jokers, bought before that round's intro. It can't be bought for a round already doubled, so no round counts more than double, or for a **Not-doubled round**. Without the round overview the team buys it blind, knowing only the round's number.
_Avoid_: second joker, double joker

**Power-up count**:
How many times each power-up was used on a question, shown on the big screen when that question is revealed. It never names a team.

**Power-up hit rate**:
How often a question power-up paid off: the share of its uses where the team then got that question right, with partial answers credited the same way as in the **Correct rate**. A blank or missing answer counts as a miss, and two power-ups on one question each count as a use. The most effective power-up is the one with the highest hit rate. The extra joker has no hit rate: its effect is the points it added, which are the team's points in that round.
_Avoid_: success rate, effectiveness score

## Team link

**Player count**:
How many people a team says are playing in one session: one number per team per session, shared by all the team's phones. The team gives it from its phone and can change it at any time during the session; the quiz master can correct it. It may be unknown, and it is for stats only: the team-size rule in the house rules is not enforced from it.
_Avoid_: team size (that's the cap in the house rules), headcount, members

**Placing**:
Where a team finished in one ended session, with tied teams sharing a place (joint 2nd counts as 2nd). A team that left the session (kicked, or left on its own) has no placing in it.
_Avoid_: position, rank (on its own)

**Average placing**:
The mean of a team's placings across the ended sessions it played, leaving out the sessions it left. A team with no placing has no average placing. The team page averages every pub quiz night the team has a placing for (quickfire nights are listed but not averaged); the league averages only the nights that count towards the league (the team answered at least one question).
_Avoid_: average position, average rank

**Took part**:
A team took part in a session if it has an answer or bonus award stored for it. While the session is still running, a team on the roster counts too (the lobby and live leaderboard list quiet teams); once it has ended, a roster team with no answer and no bonus did not take part, so it is left out of the final board, the stats and sessions played. A team that was kicked, banned or departed counts the same way. Used by every screen about a session.

**Sessions played**:
The ended sessions a team took part in. Shown the same in the team directory and on the team page. Quickfire nights count.

**Quickfire-only team**:
A team that took part in at least one ended session, all of them quickfire quizzes. A team with no ended session yet, or with any pub quiz night, is not one. The team directory lists either the other teams or, when asked, only the quickfire-only teams; it never lists both at once.

**Ban**:
Keeping a team out of one session: the team is kicked, can't rejoin that session until staff lift the ban, and every answer of its still waiting for a grade is graded incorrect for 0 (a closest guess at the lock, if the team is still banned then). Answers graded before the ban keep their points, and a key fix no longer changes any of its answers. A ban covers one team, so the same people can still join under a new team name.
_Avoid_: block, blacklist, kick (a kicked team can rejoin at once)

**Merge**:
Making two teams that are the same real team into one, after the team joined a later night under another name. The **kept team** carries on with both teams' sessions and either team's name; the **duplicate team** stops existing. Two teams that took part in the same session can't be merged, and a merge can't be undone.
_Avoid_: combine, link, alias

**Session result**:
What one ended session's results mean, computed by a pure module beside Standings from the session's Standings and its stored questions and answers. Per team: placing, whether it left, totals, whether it answered, its correct count, whether it won the night and whether it is the session winner. Per question: how many teams answered, how many were correct and its correct rate. For the session: the participant count and the max points. It never ranks or re-sums; placing, ties and participation stay with Standings.

**Night won**:
Placing 1st in an ended session. Every team tied for first wins the night, and a team that left never does. The league's nights won and the team page's Wins both count it, and only in pub quiz sessions.
_Avoid_: win (on its own; see **Session winner**)

**Session winner**:
The single team Standings picks as winner of an ended session, by showdown or else name order. It is the trophy row on the stats page. It is not the same as a **night won**: a team tied for first wins the night without being the session winner.

**Correct rate**:
How much of a question the room got right: the summed credit of its answers (a correct answer counts 1, a partial answer its share of the question's points) divided by the team count of the **Question outcome**. "No correct rate" is a registry setting (`hasCorrectRate: false`): a closest_guess question has one winner by design, so it is left out of every rate-based figure.

**Question outcome**:
How one question went: its answered, correct and partial counts and its correct rate. One pure module works it out from the question's answers and a team count chosen by the caller (the live views pass the roster, the stats page passes every team that took part).

**Scoresheet**:
An ended session's points per team per question, on the stats page: one row per team that took part, one column per question, each cell the points that team earned on that question and its verdict. Teams that left are on it too.
_Avoid_: answer grid, results matrix, standings (that's the ranked totals)

**Night brief**:
One ended session written up as a single text for whoever writes the next quiz (a person or an AI chat it's pasted into): every question with its answer, notes and how it went, including its most common wrong answers, plus the rounds' ratings, the feedback and the standings. It is read by staff and never names a team.
_Avoid_: stats export, AI export, session report

**Team page**:
A team's own public page at `/team`, opened with its team code instead of a login. It shows the team's history across ended sessions (the same figures staff see on the team stats page, minus anything staff-only), and for each ended session every question with the team's own answer, its verdict and the right answer. It never shows other teams' answers or feedback.
_Avoid_: team profile, team stats page (that is the staff page at `/teams/[id]`)

**Team link**:
A phone's link to its team in a live session: who the team is, whether the server has this connection registered as the team's, and the team's own answers, grades, bonus awards, ratings and joker. The team's own bonus awards are kept current live, not only at join: a fresh award is appended with a toast, while an edited or deleted one replaces the whole list silently. It's made by a join, remade after every reconnect and after a session restart, and ended by a kick, the session closing or logging out. A phone is linked only while the server confirms this connection holds the team's seat; until then it offers no answer form, and a rejoin refused because an older socket still holds the seat is retried quietly rather than shown.

**Team view**:
The server-built picture of one team's own state (its answers and grades, bonus awards, ratings, feedback, player count, joker, side, coins, purchases, Ask the room readiness and the rounds that count double for it), sent to that team's phones on join and on every change to it. The phone replaces its team data with each one and never sends it to another team.
_Avoid_: team sync, team state (the room views are the shared picture; this one is private to the team)

**Reconnecting bar**:
The full-width bar fixed to the top of a phone, the control page or the remote while its connection is down and retrying. After 10 seconds it offers "Tap to reconnect", which forces a fresh connection (on a phone, that remakes the Team link). A phone that isn't linked says it is waiting for the connection where an open question's answer form would be, and the control page and the remote lock their controls while their connection is down.

## Feedback

**Feedback**:
What a team tells the quiz master about a session from its phone: round ratings, pacing, felt difficulty, an "anything else" comment and topic suggestions. Always optional, and given by the team, not by individual players. Staff never see which team gave it.
_Avoid_: survey, review

**Round rating**:
A team's score for one round, from 1 to 5 stars in half-star steps (1, 1½ … 5). Asked in the break for the rounds of the block that just locked, and again on the final feedback form, where an earlier rating can be changed. A quickfire quiz has no breaks, so its rounds are rated only on the final form.
_Avoid_: round score (that's points)

**Pacing**:
A team's view of how fast the whole session moved: too slow, just right or too fast. Asked once, on the final feedback form, and the same every session so nights can be compared.
_Avoid_: speed rating, feedback question (a question is something the quiz asks)

**Felt difficulty**:
A team's view of how hard the whole session's questions were: too easy, just right or too hard. Asked once, on the final feedback form, and the same every session so nights can be compared. Not the session's difficulty, which is measured from the scores.
_Avoid_: difficulty (that's measured from scores), difficulty rating

**Session rating**:
The average of every round rating a session got, each rating counting once (not the average of the rounds' averages), shown with how many ratings it is made of.
_Avoid_: overall rating, night rating

**Topic suggestion**:
One topic a team would like as a round in a future session, entered as its own short line so suggestions from different teams can be counted together.

## League

**League**:
A named competition, such as a semester's, over which teams are ranked across sessions. A session counts towards a league only once it has been added to that league and has ended. Only pub quiz sessions can be added; a quickfire quiz never counts towards a league.
_Avoid_: season, championship, all teams ever (that's the team directory)

**League points**:
What a team earns towards a league from one session: 5, 4, 3, 2 or 1 for placing 1st to 5th (tied teams each get their shared place's full points) and nothing below 5th, plus one participation point for having answered at least one question. A team that left the session has no placing, so it gets the participation point only. A team that answered nothing earns nothing, whatever its placing.
_Avoid_: season points, ranking points

**League table**:
The teams of a league ranked by league points; teams level on points are split by more nights won (see **Night won**), then by better average placing (compared unrounded), and otherwise share the position.
_Avoid_: league leaderboard, standings (that's one session)

**League top**:
The name and top five rows of the league table of a session's league (the most recently created one if it is in several), shown on the big screen lobby. Sent to the display only, and `null` when the session is in no league. Redrawn when the league table may have changed: another session ended or its scores changed after it ended, the league was edited, or two teams were merged.

## Versus

**Versus**:
A session setting under which every team fights for one of the session's **Sides**, and the leaderboard shows which side is ahead. Only for pub quiz sessions. A side belongs to its session alone: it never reaches the team page, the league or the stats.
_Avoid_: versus mode (a **Quiz mode** is something else), side war

**Side**:
One of the two to four named camps the quiz master sets for a session played with Versus, such as "Engineering" and "Law". Every team in such a session is on exactly one side: it picks when it joins and can switch until the quiz starts, after which only the quiz master can move it. A side's strength is the average leaderboard total of its teams that took part and haven't left, and the bar shows each side's share of those averages (a negative average counts as none). The side that is ahead when the session ends wins the night's Versus, and nothing records it.
_Avoid_: faction, camp, house, team (a team is on a side)

## Game status

**Status groups**:
The game is always in exactly one status, but most of the app only needs a yes/no answer to a question about it. Each status group is the fixed answer to one such question, so the phones, the big screen and the backend can never disagree.

One block, in order:

```text
lobby → rules → power_up_overview (only with power-ups offered) → round_overview
  → joker_pick (only with Jokers on)
  → round_intro → question_open … → locking        ← answering
  → answers_intro → answers (only with Early answer reveal)  ← revealing, not graded
  → break_intro (+ break, break_round_intro in break review)  ← in the break
  → reveal_intro → reveal (not with Early answer reveal)  ← revealing
  → (next block) … → ended
```

- **answering** — can teams submit or change answers? (question_open, locking, round_intro)
- **question on air** — is a question showing on the big screen? (question_open, locking)
- **break** — is the block in its break? (break_intro, break, break_round_intro)
- **graded** — is grading finished, so scores can be trusted and shown? (the break statuses, reveal_intro, reveal, ended)
- **revealing** — are correct answers being shown? (answers_intro, answers, reveal_intro, reveal)
- **block started** — do the current block's questions exist for teams yet? (answering plus graded)

`joker_pick`, like `lobby`, `rules`, `power_up_overview` and `round_overview`, is in no group: it comes before any block exists.

## Moving through the quiz

**Transition fact**:
A named consequence of a move between two statuses (for example "grades become visible", "leaves the lobby", "joker pick closes"), decided in one place from the session before the move, the status after it and the press. A fact says only that something must happen; the module that owns the effect carries it out.

**Move plan**:
What one press of an admin action does right now. Advance and Previous: reveal the next leaderboard rank, hide the leaderboard, take a step of the **Stepped reveal** on air (the showdown or a closest-guess reveal), move the quiz to its next status, wait for grading (Advance out of the break while an answer is ungraded — pressable, but refused with the ungraded questions), or nothing. Any other action (Start quiz in the lobby, Toggle leaderboard, …) is a plain transition, or blocked when illegal. The Move plan also owns "the next press": Start quiz in the lobby, Advance everywhere else. While the leaderboard is up, a press only works the leaderboard; while the join overlay is up, Advance or Previous only hides it. Neither ever moves the quiz underneath. Previous on the rules goes back to the lobby.
\_Avoid\*: next step, action result

**Join overlay**:
The join code and QR code shown over the big screen once the quiz has started, so late teams can join without the quiz moving. Like the leaderboard it is not a status: the quiz carries on underneath, timers included, and phones are untouched. Only one of the two is up at a time, and it can't be up in the lobby or once the quiz has ended.
_Avoid_: QR screen, lobby overlay

**Unlisted session**:
A live session left out of the game lists teams and the big screen pick from; sessions are listed by default. Teams still join it with its join code or QR code, and once it ends it counts like any other session.
_Avoid_: private session, hidden session

**Settle step**:
Bringing a session's timers, deadlines and reveal step into line with the point in the quiz it is moving to. Every way a session reaches a new point (starting, restoring after a restart, Advance, Previous) goes through it.

**Phase timers**:
The three timers every live session can have: the question lock (the last question of a block has been open for the lock grace period), the quickfire question timer (a quickfire question's time ran out) and the joker pick deadline (the **Joker pick**'s fixed minute ran out). Armed from the session's deadlines, re-armed whenever a write moves one, cleared when it goes away, restored for every session after a restart. An expiry presses Advance exactly as the admin would.

**Session broadcaster**:
Everything the backend pushes to connected clients, through one delivery step for every outcome: the replies to the sender, the room broadcasts, the admin answer lists, the team syncs (a team's graded answers, its player count, its joker and its bonus awards, the last when an award is edited or deleted) and any socket closes, in a fixed order, after re-arming the phase timers from the outcome's deadline change. A socket event, a phase-timer expiry, a Live edit save and a REST change all end here, so none of them knows about Socket.IO. It also sends the out-of-band notices (a session was closed, a deactivated user's sockets are dropped) and owns the phase timers. The gateway only receives events and hands each outcome over.

**Commit a move**:
Carrying out one planned press from start to finish: plan it, grade what it implies (refused while anything is ungraded when leaving a break for the reveal), settle the session, save its progress. An admin press and every phase timer expiry go through it. The session only moves once its progress is saved, so a press that can't be saved is refused and nothing changes. Session creation and restart restore reach their starting point through the same module, without a save. The presenter preview and the Quiz preview's "like the night" order are both dry-run commits through the same dry-run press: the same plan and Settle step, with no grading writes, no showdown resolve and nothing saved, so /remote's "next" line describes the session as the press would leave it.
\_Avoid\*: apply action

**Session write**:
Every change to a live session: one at a time per session, ending with fresh **Live results**. Writes to different sessions run in parallel. A write whose change fails stores nothing and doesn't block the next one. If a final read fails, the change's work is already done (a press has saved its progress), so the write counts as done: the failure is logged, the session is stored with that figure's earlier value and clients are told as usual; the next write reads again. An event is checked against the session as the previous write left it, and stores nothing when refused: its allowed-check, its database writes and its session change all happen inside the write. Each change says whether it touched scores (wrote answers, grades, bonus awards or the roster), the type checker requires it, and the standings are read only when it did. The write also reports any change to the phase timer deadlines (the question lock, the quickfire question deadline and the joker pick deadline) in its outcome, which the delivery step re-arms before any emit. In the same way, from a before/after comparison of the stored session, it flags in the outcome when league tables may have changed (the status entered or left `ended`, or the session was `ended` before and after and the change touched scores); the delivery step then re-reads the league top of every other live session and redraws the lobbies where it changed. No event sets either by hand. Every event reaches a live session this way; session creation and restart restore place a session through the same last step, so a restored session has its leaderboard in the first snapshot. The Session write module owns the in-memory sessions, so a session is never stored any other way.

**Live results**:
The leaderboard, the **Scoring records**, took part and departed teams a live session holds. They are derived from the session's stored answers, bonus awards, power-up purchases and roster, and are re-read together after every write that touches scores and when the session is placed (creation, restart). A failed read is logged and that figure keeps its earlier value, which for a fresh or just-restored session is the empty default. The league top is not one of them: a league table counts only ended sessions, so this session's scoring can't change it, and reading it costs a full league table. It is read at placement, on league changes, and when another session's league table may have changed (it ended, was un-ended, or its scores changed after it ended).
_Avoid_: standings cache

**Scoring records**:
The session's stored answers (roster teams only), bonus awards and power-up purchases (kept in purchase order per team; a write may put a team's rows after other teams' until the next read), in the shape the live views read. One of the session's **Live results**: re-read with them and kept at its earlier value when the read fails. Read by fun facts, doubled rounds, the leaderboard board, rank callouts, the reveal's teams-correct and power-up counts, the **Coin ledger**, the live edit and the extra-joker rebuild. Fun facts are one reader of it, not its owner.
_Avoid_: fun fact data

**Prior standings**:
The standings as they stood before the latest scoring the leaderboard should show: the only basis for trends in every round, and what the big screen counts up from between quickfire questions. They are taken once per block (once per question in a quickfire quiz) and kept for the rest of the block, by a rule in shared types that the Session write applies to every write: the write that first puts the block in play's first question in front of the teams (on air, leaderboard hidden, from anything that wasn't, and not by stepping back out of a graded status) makes the leaderboard it started from the prior standings, tagged with that block (its first question id); every other write carries them over. In a quickfire quiz every question is its own block, so that is once per question. A later round of the same block, Previous then Advance back into the block's first question, and toggling the leaderboard or join overlay take nothing. Answers scored on air (auto-graded at submit), a bonus or grading during the block are therefore movement on the board that follows, not part of the prior. The display view's leaderboard description is built from them (its count-up board and trends), so a reloaded or reconnected big screen draws the same board. A team missing from them (it joined during the block) has no trend. Ephemeral like the reveal counters: a restored session after a backend restart has none (empty) until the next block's first question opens, so boards before then have no trends and no count-up board.

**Grading refresh**:
The one step every change to grades ends through: given the questions whose grades just changed, it works out which of them are ungraded, and the session takes that in a single update. Standings are left to the Session write.
