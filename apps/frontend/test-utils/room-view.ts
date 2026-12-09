/**
 * Fixture builder for page tests: describe a small quiz and where the session
 * is, get back exactly the view a room would be sent.
 *
 *   const view = roomView(SOCKET_ROOMS.PLAYERS, {
 *     rounds: [{ questions: [{ prompt: 'Capital of France?' }] }],
 *     progress: { status: 'question_open' },
 *   });
 *
 * Everything is optional. Rounds default to one small round (two free_text
 * questions, break after); progress defaults to the lobby; every other field
 * comes from the shared fresh-session factory. The builder only produces
 * session state (`buildSessionState`); `roomView` runs the shared projection
 * (`projectScreen`) over it, so a view field is never set here by hand. Test
 * support only: production code never projects a view.
 */
import {
  freshSessionState,
  getGameContext,
  getTimedPhaseKey,
  JOKER_PICK_SECONDS,
  LOBBY_PROGRESS,
  projectScreen,
  DEFAULT_SESSION_SETTINGS,
  type ActiveShowdownRoundState,
  type ClosestGuessRevealData,
  type ScoringAnswer,
  type GameProgress,
  type LeaderboardEntry,
  type SeededQuestion,
  type SeededRound,
  type SessionSettings,
  type SessionState,
  type SocketRoomName,
  type StateViewByRoom,
  type TeamJoker,
  type TeamRosterEntry,
} from '@campus-pubquiz/types';

export interface QuestionDescription extends Partial<SeededQuestion> {
  /** The closest-guess stats the reveal of a closest_guess question walks through; the session caches them as that question's summary. */
  closestGuess?: ClosestGuessRevealData;
  /** This question's notes (reach a view only on the display's reveal, with showNotesAtReveal). */
  note?: string | null;
  /** Also shows the note on the big screen at this question's reveal. */
  showNotesAtReveal?: boolean;
}

export interface RoundDescription {
  title?: string;
  breakAfter?: boolean;
  quickfire?: boolean;
  category?: string;
  author?: string;
  /** Host-only round note; reaches the display view only with showNoteOnScreen. */
  note?: string;
  showNoteOnScreen?: boolean;
  speedRound?: boolean;
  questions?: QuestionDescription[];
}

/** A leaderboard row; rank is the position and the points split is zero unless given. */
export type LeaderboardDescription = Pick<
  LeaderboardEntry,
  'teamName' | 'totalPoints'
> &
  Partial<LeaderboardEntry>;

export interface SessionDescription {
  joinCode?: string;
  displayTextScale?: number;
  isDisplaySoundMuted?: boolean;
  /** Ids of teams whose phone is connected (the roster's `isConnected`). */
  connectedTeamIds?: number[];
  rounds?: RoundDescription[];
  progress?: Partial<GameProgress>;
  teams?: TeamRosterEntry[];
  /**
   * The timed phase on screen: live since `startedAt`, or finished after
   * `elapsedMs`. Ignored when the status isn't timed.
   */
  phaseTimer?: { startedAt: number } | { elapsedMs: number };
  /** Ids of block questions that still have an ungraded answer. */
  ungradedQuestionIds?: number[];
  /** Team ids that have answered, keyed by question id. */
  answeredTeams?: Record<number, number[]>;
  /** Defaults the roster from its rows when `teams` is left out. */
  leaderboard?: LeaderboardDescription[];
  leaderboardRevealCount?: number;
  /** The standings before the latest scoring; omit for none (the board counts up from 0). */
  priorStandings?: LeaderboardDescription[];
  /** The closest_guess reveal sub-step on air (0-indexed); the phone is sent each step's stats and answer only once it is reached. */
  closestGuessRevealStep?: number;
  /** The clue on air of a Clue question being asked (0-indexed: 0 is clue 1). */
  clueStep?: number;
  /** The highest clue shown (1-based) by question id; defaults to none. */
  highestClueShown?: Record<number, number>;
  /** The verdict of each team's answer, by question id (the teams-correct count of the reveal reads them from the Scoring records). */
  answerVerdicts?: Record<number, ScoringAnswer['verdict'][]>;
  /** The teams holding a Speed bonus, fastest first, by question id: each a right answer in the Scoring records. */
  speedBonusTeams?: Record<number, string[]>;
  /** `jokerPickEndsAt` defaults to a minute from now while the status is `joker_pick` (an open pick); pass `null` for a closed one. */
  timers?: Partial<
    Pick<
      SessionState,
      | 'questionLockAt'
      | 'quickfireQuestionEndsAt'
      | 'jokerPickEndsAt'
      | 'breakEndsAt'
    >
  >;
  /** Each team's joker by team id (the quiz master's view lists them; no other view carries one). */
  jokers?: Record<number, TeamJoker>;
  showdown?: { round: ActiveShowdownRoundState; revealStep?: number };
  settings?: Partial<SessionSettings>;
  /** The Versus side each team is on, by team id (with `settings.versusEnabled` and `versusSides`). */
  teamSides?: Record<number, string>;
  /** Team ids that took part (an ended session's side standings count only these). */
  tookPartTeamIds?: number[];
  /** Coins brought from the last league night, by team id (what the quiz master's Coins column shows with power-ups off). */
  carriedCoins?: Record<number, number>;
  /** The league the lobby shows beside the roster; omit for a session in no league. */
  leagueTop?: SessionState['leagueTop'];
}

const DEFAULT_ROUNDS: RoundDescription[] = [{ questions: [{}, {}] }];

function describeQuestions(rounds: RoundDescription[]): {
  questions: SeededQuestion[];
  notes: Record<number, string | null>;
  notesAtReveal: number[];
}[] {
  let nextId = 1;
  return rounds.map((round) => {
    const notes: Record<number, string | null> = {};
    const notesAtReveal: number[] = [];
    const questions = (round.questions ?? []).map((description) => {
      const {
        note,
        showNotesAtReveal,
        // The stats become the session's summary (closestGuessSummariesOf), not a seeded field.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        closestGuess: _stats,
        ...view
      } = description;
      const id = view.id ?? nextId;
      nextId = Math.max(nextId, id) + 1;
      if (note !== undefined) notes[id] = note;
      if (showNotesAtReveal) notesAtReveal.push(id);
      return {
        type: 'free_text',
        prompt: `Question ${id}`,
        answer: `Answer ${id}`,
        points: 1,
        ...view,
        id,
      } satisfies SeededQuestion;
    });
    return { questions, notes, notesAtReveal };
  });
}

/** Drops undefined entries so optional SeededRound fields stay absent rather than present-but-undefined. */
function definedOnly<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

function buildRounds(descriptions: RoundDescription[]): SeededRound[] {
  const built = describeQuestions(descriptions);
  return descriptions.map((round, index) => ({
    id: index + 1,
    title: round.title ?? `Round ${index + 1}`,
    breakAfter: round.breakAfter ?? true,
    ...definedOnly({
      quickfire: round.quickfire,
      category: round.category,
      author: round.author,
      note: round.note,
      showNoteOnScreen: round.showNoteOnScreen,
      speedRound: round.speedRound,
    }),
    questions: built[index].questions,
    questionNotesById: built[index].notes,
    questionIdsWithNotesAtReveal: built[index].notesAtReveal,
  }));
}

function buildProgress(overrides: Partial<GameProgress> = {}): GameProgress {
  const questionIndex = overrides.questionIndex ?? 0;
  const isOpen =
    overrides.status === 'question_open' || overrides.status === 'locking';
  return {
    ...LOBBY_PROGRESS,
    questionIndex,
    // An open question has been opened, so it stays answerable.
    furthestOpenIndex: isOpen
      ? questionIndex
      : LOBBY_PROGRESS.furthestOpenIndex,
    ...overrides,
  };
}

function buildLeaderboard(rows: LeaderboardDescription[]): LeaderboardEntry[] {
  return rows.map((row, index) => ({
    teamId: index + 1,
    rank: index + 1,
    rankTo: index + 1,
    bonusPoints: 0,
    positiveBonusPoints: 0,
    negativeBonusPoints: 0,
    roundPoints: [],
    ...row,
  }));
}

/** A closest_guess question's `closestGuess` stats are what its reveal walks through, so the session keeps them as its summary for that question. */
function closestGuessSummariesOf(
  descriptions: RoundDescription[],
  rounds: SeededRound[],
) {
  return Object.fromEntries(
    descriptions.flatMap((round, roundIndex) =>
      (round.questions ?? []).flatMap(({ closestGuess }, questionIndex) =>
        closestGuess
          ? [[rounds[roundIndex].questions[questionIndex].id, closestGuess]]
          : [],
      ),
    ),
  );
}

function buildPhaseTimer(
  state: SessionState,
  phaseTimer: SessionDescription['phaseTimer'],
): Pick<SessionState, 'livePhaseKey' | 'phaseStartedAt' | 'phaseElapsedByKey'> {
  const key = getTimedPhaseKey(state.progress, getGameContext(state));
  if (phaseTimer === undefined || key === null) {
    return {
      livePhaseKey: state.livePhaseKey,
      phaseStartedAt: state.phaseStartedAt,
      phaseElapsedByKey: state.phaseElapsedByKey,
    };
  }
  if ('startedAt' in phaseTimer) {
    return {
      livePhaseKey: key,
      phaseStartedAt: phaseTimer.startedAt,
      phaseElapsedByKey: {},
    };
  }
  return {
    livePhaseKey: null,
    phaseStartedAt: null,
    phaseElapsedByKey: { [key]: phaseTimer.elapsedMs },
  };
}

/** The joker pick's deadline: what the description says (null for a closed pick), else a minute from now while the status is `joker_pick`. */
function describeJokerPickEndsAt(
  description: SessionDescription,
): number | null {
  if (description.timers && 'jokerPickEndsAt' in description.timers) {
    return description.timers.jokerPickEndsAt ?? null;
  }
  return description.progress?.status === 'joker_pick'
    ? Date.now() + JOKER_PICK_SECONDS * 1000
    : null;
}

/** Full session state for a partial description. */
export function buildSessionState(
  description: SessionDescription = {},
): SessionState {
  const roundDescriptions = description.rounds ?? DEFAULT_ROUNDS;
  const rounds = buildRounds(roundDescriptions);
  const leaderboard = buildLeaderboard(description.leaderboard ?? []);
  const teams =
    description.teams ??
    leaderboard.map(({ teamId, teamName }) => ({ teamId, teamName }));
  const state: SessionState = {
    ...freshSessionState(
      {
        quizId: 1,
        gameSessionId: 1,
        joinCode: description.joinCode ?? 'ABCDEF',
        quizTitle: 'Test Quiz',
        quizMode: 'pub',
        customName: null,
        startedAt: new Date('2026-09-16T12:00:00.000Z'),
        rounds,
        settings: { ...DEFAULT_SESSION_SETTINGS, ...description.settings },
      },
      buildProgress(description.progress),
    ),
    ...description.timers,
    jokerPickEndsAt: describeJokerPickEndsAt(description),
    jokers: description.jokers ?? {},
    carriedCoins: description.carriedCoins ?? {},
    teamSides: description.teamSides ?? {},
    tookPartTeamIds: description.tookPartTeamIds ?? [],
    ...(description.displayTextScale === undefined
      ? {}
      : { displayTextScale: description.displayTextScale }),
    ...(description.isDisplaySoundMuted === undefined
      ? {}
      : { isDisplaySoundMuted: description.isDisplaySoundMuted }),
    connectedTeamSockets: Object.fromEntries(
      (description.connectedTeamIds ?? []).map((id) => [id, `socket-${id}`]),
    ),
    ungradedQuestionIds: description.ungradedQuestionIds ?? [],
    teams,
    leaderboard,
    leaderboardRevealCount: description.leaderboardRevealCount ?? 0,
    priorStandings:
      description.priorStandings === undefined
        ? null
        : {
            board: buildLeaderboard(description.priorStandings),
            blockFirstQuestionId: rounds[0].questions[0].id,
          },
    revealStep:
      description.showdown?.revealStep ??
      description.closestGuessRevealStep ??
      description.clueStep ??
      0,
    highestClueShown: description.highestClueShown ?? {},
    scoringRecords: {
      powerUps: [],
      answers: Object.entries(description.answerVerdicts ?? {})
        .flatMap(([questionId, verdicts]): ScoringAnswer[] =>
          verdicts.map((verdict, index) => ({
            questionId: Number(questionId),
            teamId: index + 1,
            teamName: `Team ${index + 1}`,
            verdict,
            pointsAwarded: verdict === 'correct' ? 1 : 0,
            responseMs: null,
          })),
        )
        .concat(
          Object.entries(description.speedBonusTeams ?? {}).flatMap(
            ([questionId, teamNames]) =>
              teamNames.map((teamName, index) => ({
                questionId: Number(questionId),
                teamId: 100 + index,
                teamName,
                verdict: 'correct' as const,
                pointsAwarded: 1.5,
                responseMs: (index + 1) * 1000,
                speedBonus: true,
              })),
          ),
        ),
      bonusAwards: [],
    },
    closestGuessSummaries: closestGuessSummariesOf(roundDescriptions, rounds),
    answeredTeamIdsByQuestion: description.answeredTeams ?? {},
    activeShowdownRound: description.showdown?.round ?? null,
    leagueTop: description.leagueTop ?? null,
  };
  return { ...state, ...buildPhaseTimer(state, description.phaseTimer) };
}

/** The view `room` is sent for the described session — the shared projection, nothing hand-made. */
export function roomView<Room extends SocketRoomName>(
  room: Room,
  description: SessionDescription = {},
): StateViewByRoom[Room] {
  return projectScreen(buildSessionState(description), room);
}
