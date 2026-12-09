import type { ControlAvailability } from './control-availability';
import type { DisplayScreen } from './display-screen';
import type {
  AdminIndicators,
  FeedbackField,
  HeaderContent,
  OnAirScreen,
  PlayersScreenFields,
} from './on-air-screen';
import type { GameProgress, QuizStructureSummary } from './game-state';
import type { Margin } from './margin';
import type {
  AdminTeamJoker,
  JokerPickPlayersView,
  JokerPickRound,
} from './joker';
import type { LeagueTop } from './league';
import type { PowerUpCount } from './power-ups';
import type {
  BlockQuestionView,
  BlockRevealQuestionView,
  PlayersRevealQuestionView,
  QuestionView,
  SeededQuestion,
  UpcomingQuestionPosition,
} from './question-views';
import type { QuestionType } from './question-types';
import type { BlockBoard, LiveRankBoard } from './rank-callouts';
import type { QuizMode } from './quiz-mode';
import type { SessionSettings } from './session-settings';
import type { SideStandings } from './side-standings';
import type { ActiveShowdownView } from './showdown';

export interface RoundPoints {
  roundTitle: string;
  /** Already doubled when this is the team's joker round. */
  points: number;
  /** Whether this is the team's joker round (absent reads as false). Drives the joker mark on the `/control` score table. */
  isJoker?: boolean;
}

export interface LeaderboardEntry {
  teamId: number;
  teamName: string;
  totalPoints: number;
  /** Competition rank (1, 2, 2, 4): the first place of this team's tie group. Decided by the server. */
  rank: number;
  /** The last place this team's tie group spans — equal to `rank` when not tied. */
  rankTo: number;
  /** Sum of this team's bonus awards, already included in totalPoints — shown separately as a badge. */
  bonusPoints: number;
  /** Sum of this team's positive bonus awards only — lets the UI show both a positive and a negative badge at once instead of collapsing to the net. */
  positiveBonusPoints: number;
  /** Sum of this team's negative bonus awards (penalties) only, as a non-positive number. */
  negativeBonusPoints: number;
  /**
   * Points earned per round of the session's active quiz, in round order.
   * Answers graded under a since-replaced quiz's rounds are still folded
   * into totalPoints but won't appear here (their round no longer belongs
   * to the session's current quiz).
   */
  roundPoints: RoundPoints[];
}

/** How a team's rank moved against the prior standings. */
export type RankTrend = 'up' | 'down' | 'same';

/**
 * The leaderboard /display draws, described once by the server (see
 * describeLeaderboardBoard) so every big screen draws the same thing.
 */
export interface LeaderboardBoard {
  /** The standings to draw, already capped (a quickfire round keeps its top five). */
  entries: LeaderboardEntry[];
  /** The board to hold and count up from, then reorder into `entries` — present only for the between-questions quickfire board. */
  countUpBoard?: LeaderboardEntry[];
  /** Rank movement per team id, shown once the board settles; a team missing from the prior standings has none, and every team has none when there are none. */
  trends: Record<number, RankTrend>;
  /** Ids of the shown teams whose joker round has a question in the block just scored: their row gets the 2× stamp, even on 0 points. Present only when there is one (never while the leaderboard is not on air, so a pick is not leaked). */
  jokerTeamIds?: number[];
  /** Points each shown team gained in the block just scored (current total minus its prior-standings total, nearest half point; losses are negative). Leaves out teams missing from the prior standings and teams on exactly 0. Present only while the board shows a block's results. */
  pointsGained?: Record<number, number>;
  /** How many rounds of the block just scored each shown team had a Perfect round in; teams with 0 are left out. Present only while the board shows a block's results, never on the final board. */
  perfectRounds?: Record<number, number>;
}

export interface TeamView {
  teamId: number;
  teamName: string;
  isConnected: boolean;
}

/** A roster entry in the quiz master's view: the team's player count and whether it is over the session's max players per team. */
export interface AdminTeamView extends TeamView {
  /** The team's player count this session, or null until it (or the quiz master) has set one. */
  playerCount: number | null;
  /** True when `playerCount` exceeds the session's max players per team, worked out by the server. */
  isOverPlayerCap: boolean;
  /** The team's joker round and how it came to hold it, or null while it has none. The quiz master sees every team's; no other room is sent one. */
  joker: AdminTeamJoker | null;
  /** The team's coins, worked out by the server. */
  coins: number;
  /** The id of the Versus side the team is on, or null (always null without Versus). The quiz master sees every team's; no other room is sent one. */
  sideId: string | null;
}

export interface StateSnapshotPayload {
  progress: GameProgress;
  quizStructure: QuizStructureSummary;
  /** Title of the round at `progress.roundIndex` — shown big on the round_intro screen. */
  roundTitle: string;
  /** The session's quiz mode, fixed at creation: what /control asks to decide which settings to show and send. */
  quizMode: QuizMode;
  /** Whether the round at `progress.roundIndex` has quickfire set. */
  isCurrentRoundQuickfire: boolean;
  currentQuestion: QuestionView | null;
  /**
   * Questions open for (re-)answering: everything revealed so far in the
   * current block while a question is open, or the whole just-locked block
   * during break/reveal (for grading). Empty otherwise.
   */
  blockQuestions: BlockQuestionView[];
  /** The just-finished block's questions with correct answers, shown during reveal. Empty otherwise. The players view carries only the reveal walk so far (see the Screen projection). */
  revealQuestions: BlockRevealQuestionView[];
  leaderboard: LeaderboardEntry[];
  joinCode: string;
  teams: TeamView[];
  /** Epoch-ms deadline when the current (last-of-round) question auto-locks, or null if no lock is armed. */
  questionLockAt: number | null;
  /** This session's configurable settings — see SessionSettings. */
  settings: SessionSettings;
  /**
   * The in-progress/just-resolved showdown tiebreaker round, or null between
   * rounds. Only ever set while progress.status === 'ended' — see
   * ActiveShowdownView. Fields are progressively included based on
   * showdownRevealStep, the same secrecy technique already used for
   * ClosestGuessRevealData.
   */
  activeShowdown: ActiveShowdownView | null;
  /**
   * Showdown reveal sub-step (0-indexed): 0..(participants.length + 1).
   * Ephemeral. Meaningless whenever activeShowdown is null.
   */
  showdownRevealStep: number;
}

/**
 * The fields only the big screen and the quiz master's /control (and /remote)
 * read, added to the display and admin views and kept off the players view.
 */
export interface ScreenOperatorFields {
  /** Title of every round in the quiz, in order — used by the `round_overview` screen and /control's score table. */
  roundTitles: string[];
  /** Teams that have answered the current question. Empty when none is open. */
  answeredTeamIds: number[];
  /**
   * Epoch-ms time the admin expects the break to end, or null when unset —
   * shown as a "back at HH:MM" line on the display's break screen. Ephemeral
   * (not persisted) and admin-editable via SET_BREAK_END_TIME; reset to null
   * whenever a fresh break starts (entering 'break_intro' from 'locking').
   */
  breakEndsAt: number | null;
  /**
   * Text-size multiplier applied to every /display screen except the
   * persistent header, admin-editable via SET_DISPLAY_TEXT_SCALE — see
   * DISPLAY_TEXT_SCALE_STEPS. Ephemeral (not persisted), defaults to
   * DEFAULT_DISPLAY_TEXT_SCALE.
   */
  displayTextScale: number;
  /**
   * Whether the big screen plays no sounds, admin-editable via
   * SET_DISPLAY_SOUND_MUTED. Ephemeral (not persisted), defaults to false.
   */
  isDisplaySoundMuted: boolean;
}

/**
 * What each room receives on STATE_UPDATED / STATE_SYNC. The snapshot above
 * is the shared base of every view; each audience's view is that base with
 * what the audience must not see removed (and, in later tickets, its own
 * computed fields added). Keep them as separate names so a page can only
 * read what its own room is sent.
 */
/** What /display renders: the snapshot minus the content the Display screen carries, plus the screen on air with that content, resolved once by the server. */
export interface DisplayStatePayload
  extends
    Omit<
      StateSnapshotPayload,
      | 'revealQuestions'
      | 'currentQuestion'
      | 'blockQuestions'
      | 'activeShowdown'
      | 'showdownRevealStep'
      | 'roundTitle'
    >,
    Omit<ScreenOperatorFields, 'breakEndsAt'> {
  /** The screen on air and the content it draws; `blank` when the server couldn't resolve that content. */
  screen: DisplayScreen;
  /** Transition key — changes only when what's on screen changes. */
  screenKey: string;
  /** Orders the On-air screens: grows on every forward move through the quiz and falls on Previous, unmoved by overlays and steps within a screen. The ended screen is the highest position (`Number.MAX_SAFE_INTEGER`). The key only says the screen changed; this says which way. */
  screenPosition: number;
  /** Header label/title/badge for the screen on air. */
  header: HeaderContent;
  /** Category of every round in the quiz, in order, '' where unset — parallel to `roundTitles`, used by the `round_overview` screen. */
  roundCategories: string[];
  /** Author of every round in the quiz, in order, '' where unset — parallel to `roundTitles`, used by the `round_overview` screen. */
  roundAuthors: string[];
  /** Epoch-ms deadline when the currently-open quickfire question auto-locks, or null when not armed (non-quickfire round, unlimited setting, or a historical question revisited via Previous). */
  quickfireQuestionEndsAt: number | null;
  /** Epoch-ms deadline of the open joker pick, or null when none is open. Carried apart from `screen` so the countdown music keeps playing under the join overlay, like the lock countdown. */
  jokerPickEndsAt: number | null;
  /** The revealed question's teams-correct count; null outside a reveal and on closest_guess, whose reveal names the closest teams. */
  teamsCorrect: TeamsCorrect | null;
  /** The power-ups used on the revealed question, counted without naming a team; empty outside a reveal and when none was used. */
  powerUpCounts: PowerUpCount[];
  /** The session's league for the lobby screen: its name and top rows, or null when the session is in no league. */
  leagueTop: LeagueTop | null;
}

/** How many teams got the revealed question right (`correct`), partly right (`partial`), out of every team in the session (no-answers included). */
export interface TeamsCorrect {
  correct: number;
  partial: number;
  teamCount: number;
}
/** What the admin's Advance slot does on its next press, decided by the server: reveal the next leaderboard rank, hide the leaderboard, advance the quiz (a transition, a showdown or closest_guess step), or nothing. */
export type AdvanceSlotStep =
  | 'reveal_next_rank'
  | 'hide_leaderboard'
  | 'hide_join_overlay'
  | 'advance'
  | 'none';

/** Whether the admin's Previous button works: available, shown greyed out because the leaderboard covers the screen, or unavailable (hidden). */
export type PreviousState =
  | 'available'
  | 'covered_by_leaderboard'
  | 'unavailable';

/** The quiz master's view: the snapshot plus the screen on air and what /control's question browser marks as on air. */
export interface AdminStatePayload
  extends
    Omit<StateSnapshotPayload, 'teams'>,
    AdminIndicators,
    ScreenOperatorFields {
  /** The roster, each team with its player count and over-cap flag. */
  teams: AdminTeamView[];
  /** The Versus side standings for /control's bar; absent without Versus. */
  sideStandings?: SideStandings;
  /** The Rank callouts of the leaderboard on air (current and next group); only the admin view carries them, and only while the board shows a block's results. */
  liveRankBoard?: LiveRankBoard;
  /** The 🏆 block boards of the question browser, one per block (per round in a quickfire quiz), with the Rank callouts of every team; blocks not reached yet carry no teams. Admin view only. */
  blockBoards: BlockBoard[];
  /** The rounds the quiz master may give a team as its joker: those with no opened question, once the joker pick has opened in a session with jokers; empty otherwise. */
  settableJokerRounds: JokerPickRound[];
  onAirScreen: OnAirScreen;
  /** What the quiz master can do right now, read from the same Display screen /display is sent. */
  controlAvailability: ControlAvailability;
  /** What a press of the Advance slot does next — the Move plan's step for ADVANCE. */
  advanceStep: AdvanceSlotStep;
  /** Whether PREVIOUS works, is covered by the leaderboard, or is unavailable — the Move plan's verdict for PREVIOUS. */
  previousState: PreviousState;
  /** roundIndex of the first round in the block that is open, locked or under review, per the session's own rounds — where the question browser's active block begins. */
  activeBlockStartIndex: number;
  /** Whether the quiz master may set up the showdown tiebreaker now: the final round is graded (no ungraded questions left, in a graded status). */
  isShowdownEligible: boolean;
  /** Whether a question is open or locking and it is a break point in the session's own round structure. */
  isLastQuestionBeforeBreak: boolean;
  /**
   * IDs of current-block questions (from `blockQuestions`) that still have
   * at least one submitted answer with `gradedAt === null` — closest_guess
   * excluded, since it grades itself automatically and never needs an admin
   * to act. Drives the "not yet graded" dot in the admin question browser;
   * ADVANCE out of the break/grading screens is rejected server-side while
   * this is non-empty.
   */
  ungradedQuestionIds: number[];
  /**
   * Epoch-ms the currently-displayed question/grading block started, or
   * null when it isn't live. There is at most one live timed phase per
   * session (the "frontier" — the most recent genuinely-new question or
   * block to open); Previous, and any detour through an untimed status,
   * never stop it, so it keeps ticking in the background and shows its full
   * elapsed time whenever it's displayed again — undiminished by wherever
   * the admin wandered via Previous in between. Mutually exclusive with
   * phaseElapsedMs: exactly one of the two is non-null whenever the current
   * status is timed at all.
   */
  phaseStartedAt: number | null;
  /**
   * Final, immutable elapsed-ms for the currently-displayed question/
   * grading block, once it's been superseded by a *different* genuinely new
   * phase — null while it's still the live frontier (see phaseStartedAt) or
   * the current status isn't timed at all. Set exactly once and never
   * recomputed, even if displayed again later via Previous.
   */
  phaseElapsedMs: number | null;
}
/** A team phone's view — a quickfire question hidden behind the between-questions leaderboard is removed from `currentQuestion` and `blockQuestions` on the server. */
export interface PlayersStatePayload
  extends Omit<StateSnapshotPayload, 'revealQuestions'>, PlayersScreenFields {
  /** Which rounds the phone offers for rating right now — null when none; the same rule the server accepts a rating by. */
  feedback: FeedbackField;
  /** The reveal walk so far: questions the big screen has shown, plus the closest_guess question mid-walk without its not-yet-shown fields. */
  revealQuestions: PlayersRevealQuestionView[];
  /** Whether the current block can be answered right now — the same rule the answer-submission gate enforces. */
  isAnswerable: boolean;
  /**
   * The joker pick while the status is `joker_pick`: its deadline (null once
   * closed) and the rounds a team may still choose. Never any team's choice —
   * a phone gets its own joker from its team view (`JOIN_ACCEPTED`,
   * `TEAM_VIEW`). Null outside the pick.
   */
  jokerPick: JokerPickPlayersView | null;
  /**
   * Every round of a session played with jokers, by id, number and title, from
   * the joker pick onward (empty before it and without jokers), so a phone can
   * name its joker round ("Round 4 — Music") whatever the status. Never
   * any team's choice.
   */
  jokerRounds: JokerPickRound[];
  /** The 1-based numbers of the quiz's Speed rounds, for the ⚡ tag on their title cards and questions. */
  speedRoundNumbers: number[];
  /**
   * The round an extra joker can be bought for right now (`extraJokerRoundId`),
   * its title left out ("") when the round overview is off so the offer stays
   * blind. Null when there is none.
   */
  extraJokerOffer: {
    roundId: number;
    roundNumber: number;
    title: string;
    /** False for a Not-doubled round (marked, or holding a Clue question). */
    canBeDoubled: boolean;
  } | null;
  /** The Not-doubled rounds (marked, or holding a Clue question), which the extra joker can't double (the phone names them on its card). Every round of the quiz, whatever the status. */
  notDoubledRounds: { roundId: number; roundNumber: number }[];
  /**
   * Positions (and round titles) of the current block's remaining
   * questions — not open yet, shown as disabled slots in the block picker
   * so the whole block's shape is visible up front, spanning every round up
   * to and including the one that ends the block (breakAfter). Empty
   * unless a question is open/locking.
   */
  upcomingQuestions: UpcomingQuestionPosition[];
  /**
   * Every question from blocks that finished before the current one, with
   * correct answers — a block can only be left behind once its own
   * break+reveal has completed, so these are always safe to share. Lets a
   * client that (re)connects mid-game (a phone that slept through a round,
   * a page refresh) rebuild its full answer history across every round
   * played so far, not just the current block.
   */
  pastRevealedQuestions: BlockRevealQuestionView[];
  /**
   * The leaderboard as the big screen draws it, plus how many ranks it has
   * revealed so far, so a phone shows its own team's placing (and trend) only
   * once the big screen has revealed that rank.
   */
  phoneLeaderboard: {
    board: LeaderboardBoard;
    revealCount: number;
    /** The Versus side standings for the bar; absent without Versus. */
    sideStandings?: SideStandings;
  };
}

/** The view type each socket room is sent. */
export interface StateViewByRoom {
  display: DisplayStatePayload;
  admin: AdminStatePayload;
  players: PlayersStatePayload;
}

/**
 * Question context for the admin grading view — includes the correct answer
 * and round position. Only ever sent over ANSWERS_UPDATED, which is emitted
 * to the admin room alone; players and the display must never receive it.
 */
export interface AdminQuestionContext {
  type: QuestionType;
  prompt: string;
  options?: string[];
  matchTargets?: string[];
  mediaUrl?: string;
  points: number;
  correctAnswer: string;
  /** Number questions only: the margin graded against, the default filled in when unset. */
  margin?: Margin;
  roundTitle: string;
  /** 1-based position of this question's round within the quiz. */
  roundNumber: number;
  /** 1-based position of this question within its round. */
  questionNumberInRound: number;
  totalQuestionsInRound: number;
}

/**
 * Presenter-remote-only context (host notes + a preview of the next
 * question): only ever sent over PRESENTER_CONTEXT_UPDATED, emitted to the
 * admin room alone. Must NEVER be folded into StateSnapshotPayload/
 * broadcastGameState's tri-room emit — players and the display must never
 * receive next-question content, nor notes this way (a question set to show
 * its notes reaches the display through the Display screen's `reveal` kind).
 */
/** A short description of one /display screen, as shown on /remote. */
export interface ScreenPreview {
  heading: string;
  body?: string;
  /** Full question content (including the correct answer, and every clue of a Clue question, shown or not) when the screen is an open question. */
  question?: SeededQuestion;
}

export interface PresenterContextPayload {
  /** Host-only notes for the currently open question, or null when none is open or none were authored. */
  currentQuestionNotes: string | null;
  /** The note of the round whose intro or break round intro is on air, or null on any other screen (the reveal intro included) or when that round has no note. */
  currentRoundNote: string | null;
  /** What /display is showing right now. */
  currentScreen: ScreenPreview;
  /** What /display will show after the remote's Advance button is pressed, or null when Advance has nowhere left to go. */
  nextScreen: ScreenPreview | null;
  /** The leaderboard's rank callouts while it is up (admin-only), else null. */
  liveRankBoard: LiveRankBoard | null;
}
