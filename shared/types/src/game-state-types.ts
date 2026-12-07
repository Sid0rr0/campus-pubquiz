export type GameStatus =
  | 'lobby'
  | 'rules'
  | 'power_up_overview'
  | 'round_overview'
  | 'joker_pick'
  | 'round_intro'
  | 'question_open'
  | 'locking'
  | 'break_intro'
  | 'break'
  | 'break_round_intro'
  | 'answers_intro'
  | 'answers'
  | 'reveal_intro'
  | 'reveal'
  | 'ended';

export type GameAction =
  | 'START_QUIZ'
  | 'ADVANCE'
  | 'PREVIOUS'
  | 'END_QUIZ'
  | 'TOGGLE_LEADERBOARD'
  | 'TOGGLE_JOIN_OVERLAY'
  | 'TOGGLE_MEDIA_FULLSCREEN'
  | 'REPLAY_MEDIA'
  | 'TOGGLE_MEDIA_PAUSE';

export interface RoundConfig {
  questionCount: number;
  /**
   * Whether a grading break follows this round. Questions stay open for
   * (re-)answering until the block ends: advancing past the last question of a
   * breakAfter round locks every question since the previous breakAfter round.
   */
  breakAfter: boolean;
  /**
   * Quickfire mode: every question in this round is its own one-question block —
   * it locks, scores by answer speed, and reveals immediately, then the next
   * question opens directly (no round_intro/break in between). Optional, like
   * GameProgress.isMediaFullscreen, so the many existing RoundConfig literals
   * across the test suite don't all need updating; undefined behaves as false.
   */
  quickfire?: boolean;
}

export interface GameContext {
  rounds: RoundConfig[];
  /**
   * Whether ADVANCE from 'rules' stops on a 'round_overview' screen (listing
   * every round's title) before entering round 0's own 'round_intro' — the
   * session-configurable "spoil the round lineup up front" toggle. Optional,
   * like GameProgress.isMediaFullscreen, so existing GameContext literals
   * across the codebase don't all need updating; undefined behaves as false
   * (today's direct rules -> round_intro jump).
   */
  showRoundOverview?: boolean;
  /**
   * Whether ADVANCE from 'rules' first stops on a 'power_up_overview' screen
   * (every power-up the session offers): power-ups on with at least one
   * offered. Optional; undefined behaves as false.
   */
  showPowerUpOverview?: boolean;
  /**
   * Whether ADVANCE from 'round_overview' stops on a 'joker_pick' screen
   * (every team picks its joker round) before round 0's own 'round_intro' —
   * the session's Jokers setting. Only meaningful with showRoundOverview on
   * (the settings refuse one without the other). Optional, like
   * showRoundOverview; undefined behaves as false.
   */
  jokersEnabled?: boolean;
  /**
   * The session's Autoplay media setting. Off, every move lands with
   * isMediaPaused set, so the media's first Play starts it. Optional;
   * undefined behaves as true (autoplay).
   */
  autoplayMedia?: boolean;
  /**
   * The session's Early answer reveal setting: locking a block goes through
   * 'answers_intro'/'answers' before the break. Optional; undefined behaves
   * as false (the usual break-then-reveal flow).
   */
  earlyAnswerReveal?: boolean;
}

export interface GameProgress {
  status: GameStatus;
  roundIndex: number;
  questionIndex: number;
  isLeaderboardVisible: boolean;
  /**
   * Whether the join overlay (QR code, join code, team-size line) covers the
   * big screen — toggled by TOGGLE_JOIN_OVERLAY, legal in every status but
   * lobby and ended, and cleared by any transition that lands on either. Like
   * the leaderboard it is not a status: the quiz carries on underneath.
   */
  isJoinOverlayVisible: boolean;
  /**
   * Whether the current question's media (image or YouTube) is shown
   * full-viewport on /display — toggled by TOGGLE_MEDIA_FULLSCREEN and
   * cleared automatically by every other action, since the enlarged view is
   * tied to whatever's currently on screen. Optional (unlike
   * isLeaderboardVisible) so the many existing GameProgress literals across
   * the codebase don't all need updating; undefined behaves as false.
   */
  isMediaFullscreen?: boolean;
  /**
   * Bumped by REPLAY_MEDIA — /display remounts the current question's
   * YouTube iframe whenever this changes, restarting playback from the
   * beginning. Just a monotonic counter, not a boolean, so repeated replays
   * (same value would otherwise no-op) always trigger a remount. Optional,
   * like isMediaFullscreen, so existing GameProgress literals don't all need
   * updating; undefined behaves as 0.
   */
  mediaReplayToken?: number;
  /**
   * Whether /display has the current question's playing media (YouTube or
   * audio) paused — toggled by TOGGLE_MEDIA_PAUSE. Server-owned so a display
   * that reconnects mid-pause comes back paused. Every action that moves the
   * quiz resets it, to false, or to true when GameContext.autoplayMedia is
   * off; REPLAY_MEDIA clears it; only the leaderboard/join overlays leave it.
   * Optional, like isMediaFullscreen; undefined behaves as false.
   */
  isMediaPaused?: boolean;
  /**
   * Position within the just-finished block's flattened question list,
   * shown one at a time (same layout as question_open) during reveal, or
   * browsed backward via Previous during break for review. Set to the
   * block's last question on entering 'break', and to a question's position
   * on entering 'reveal_intro' (carried unchanged into 'reveal'). Meaningless
   * outside 'break'/'reveal_intro'/'reveal'.
   */
  revealIndex: number;
  /**
   * Furthest position (block-relative, same numbering as revealIndex)
   * reached via ADVANCE while the current block's questions are open —
   * monotonic within a block, so stepping back with Previous never makes an
   * already-shown question unanswerable again. -1 means no question in the
   * current block has ever been opened yet (distinct from 0, a real opened
   * first question) — reset to -1 whenever a new block starts. Relevant
   * during 'question_open'/'locking', and during 'round_intro' to tell a
   * fresh round (nothing open yet, show the intro card) from Previous
   * stepping back into a round whose questions are already open (keep them
   * answerable underneath the card).
   */
  furthestOpenIndex: number;
  /**
   * The status that was active immediately before the quiz entered 'ended'
   * (via END_QUIZ or the natural end of the last reveal) — lets PREVIOUS
   * undo into it. Meaningless outside 'status === "ended"'; null/undefined
   * there means there's nowhere for PREVIOUS to go (e.g. a session that
   * reached 'ended' before this field existed).
   */
  previousStatus?: GameStatus | null;
}

export class IllegalGameTransitionError extends Error {
  constructor(
    public readonly status: GameStatus,
    public readonly action: GameAction,
  ) {
    // Stryker disable next-line StringLiteral: accepted, an error message is a constant (CODING_STANDARDS "Tests")
    super(`Cannot apply action "${action}" from state "${status}"`);
    // Stryker disable next-line StringLiteral: accepted, an error class name is a constant (CODING_STANDARDS "Tests")
    this.name = 'IllegalGameTransitionError';
  }
}

export class InvalidQuizConfigError extends Error {
  constructor(message: string) {
    super(message);
    // Stryker disable next-line StringLiteral: accepted, an error class name is a constant (CODING_STANDARDS "Tests")
    this.name = 'InvalidQuizConfigError';
  }
}

export function illegal(status: GameStatus, action: GameAction): never {
  throw new IllegalGameTransitionError(status, action);
}
