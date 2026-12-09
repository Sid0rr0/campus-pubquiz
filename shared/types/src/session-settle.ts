import { getBlockInPlayIds, getPastBlockIds } from './block-in-play';
import { getTimedPhaseKey } from './game-state-timed-phase';
import { currentQuickfireQuestionId } from './quickfire-visibility';
import type { GameAction, GameContext, GameProgress } from './game-state-types';
import { computeLeaderboardRevealCount } from './leaderboard-reveal';
import { JOKER_PICK_SECONDS } from './joker';
import { computePhaseTimerFields } from './phase-timer';
import { getGameContext, type SessionState } from './session-state';
import { revealStepAfterMove, withClueShown } from './stepped-reveal';

/** The persisted half of the phase timer — what a restart restores exactly. */
export interface SavedPhaseTimer {
  livePhaseKey: string | null;
  phaseStartedAt: number | null;
  phaseElapsedByKey: Record<string, number>;
}

/**
 * What is being settled: one of the Move plan's progress-moving steps with the
 * action it is carried out as, or `place` for creating and restoring a session.
 */
export type SettleStep =
  | { kind: 'place' }
  | {
      kind:
        | 'transition'
        | 'grading_pending'
        | 'leaderboard_reveal'
        | 'leaderboard_hide'
        | 'join_overlay_hide';
      action: GameAction;
    };

export interface SettleInput {
  /** The session as it stands (already graded, when grading applies). */
  session: SessionState;
  /** The progress the session is moving to. */
  progress: GameProgress;
  /** The kind of step that caused the move — `place` for creating and restoring. */
  step: SettleStep;
  /** Epoch-ms the move happens at. */
  now: number;
  /** Restore only: the saved phase timer to resume instead of deriving one. */
  savedPhaseTimer?: SavedPhaseTimer;
}

/**
 * Returns the session with every progress-dependent field consistent with
 * `progress`: the phase timer, the auto-lock, quickfire and joker pick deadlines, the break
 * end time, the leaderboard reveal count and the closest_guess step. The
 * order is fixed — the phase timer first, since the quickfire deadline reads it.
 */
export function settleSession({
  session,
  progress,
  step,
  now,
  savedPhaseTimer,
}: SettleInput): SessionState {
  const context = getGameContext(session);
  const { settings } = session.seededGame;
  const action = step.kind === 'place' ? null : step.action;

  const { livePhaseKey, phaseStartedAt, phaseElapsedByKey } =
    savedPhaseTimer ??
    computePhaseTimerFields(
      progress,
      context,
      session.livePhaseKey,
      session.phaseStartedAt,
      session.phaseElapsedByKey,
      now,
    );

  const opened = openedImpliedAt(session, progress);
  return withClueShown({
    ...session,
    progress,
    openedQuestionIds: growIds(session.openedQuestionIds, opened),
    questionOpenedAt: {
      ...Object.fromEntries(opened.map((id) => [id, now])),
      ...session.questionOpenedAt,
    },
    revealedQuickfireQuestionIds: growIds(
      session.revealedQuickfireQuestionIds,
      revealedQuickfireImpliedAt(session, progress),
    ),
    livePhaseKey,
    phaseStartedAt,
    phaseElapsedByKey,
    // Showing or hiding the join overlay must not hand the room extra time, so
    // a countdown already running keeps its deadline.
    questionLockAt:
      action === 'TOGGLE_JOIN_OVERLAY'
        ? session.questionLockAt
        : computeQuestionLockAt(
            progress,
            settings.lockGraceSeconds * 1000,
            now,
          ),
    quickfireQuestionEndsAt: computeQuickfireQuestionEndsAt(
      progress,
      context,
      settings.quickfireQuestionTimerSeconds,
      livePhaseKey,
      phaseStartedAt,
    ),
    jokerPickEndsAt: computeJokerPickEndsAt(session, progress, now),
    breakEndsAt: computeBreakEndsAt(session, progress, now),
    leaderboardRevealCount: computeLeaderboardRevealCount(
      action,
      session.progress.isLeaderboardVisible,
      progress,
      session.leaderboard,
      session.leaderboardRevealCount,
      // Stryker disable next-line OptionalChaining,BooleanLiteral: equivalent, the progress's round always exists (getPastBlockIds above would throw otherwise) and getGameContext always sets quickfire
      context.rounds[progress.roundIndex]?.quickfire ?? false,
    ),
    revealStep: revealStepAfterMove(session, progress, action),
  });
}

/** Armed only while in the 'locking' countdown, so a gateway timer can advance into the break without the admin clicking Advance. */
function computeQuestionLockAt(
  progress: GameProgress,
  lockDurationMs: number,
  now: number,
): number | null {
  return progress.status === 'locking' ? now + lockDurationMs : null;
}

/**
 * Armed only while `question_open` IS the live frontier phase (not a
 * Previous-revisited historical question) in a quickfire round with a
 * per-session timer configured. Anchored to phaseStartedAt, the moment this
 * question genuinely opened, so it stays accurate across a backend restart.
 */
function computeQuickfireQuestionEndsAt(
  progress: GameProgress,
  context: GameContext,
  quickfireQuestionTimerSeconds: number | null,
  livePhaseKey: string | null,
  phaseStartedAt: number | null,
): number | null {
  if (progress.status !== 'question_open') return null;
  if (quickfireQuestionTimerSeconds === null) return null;
  // Stryker disable next-line OptionalChaining: equivalent, a question_open progress always points at an existing round
  if (!context.rounds[progress.roundIndex]?.quickfire) return null;
  if (phaseStartedAt === null) return null;
  if (getTimedPhaseKey(progress, context) !== livePhaseKey) return null;
  return phaseStartedAt + quickfireQuestionTimerSeconds * 1000;
}

/**
 * Armed only while the joker pick is the status, a fixed minute from the move
 * into it (a restart re-arms a full minute, like the lock countdown). A move
 * that stays on the pick (the leaderboard or join overlay) keeps the deadline
 * it had, so showing an overlay never hands the teams extra time.
 */
function computeJokerPickEndsAt(
  session: SessionState,
  progress: GameProgress,
  now: number,
): number | null {
  if (progress.status !== 'joker_pick') return null;
  if (
    session.progress.status === 'joker_pick' &&
    session.jokerPickEndsAt !== null
  ) {
    return session.jokerPickEndsAt;
  }
  return now + JOKER_PICK_SECONDS * 1000;
}

/**
 * A fresh break starting (the only path into 'break_intro') clears a *stale*
 * end-time left over from a previous break, so the display never shows a
 * past time. It does NOT clear one the admin set in advance while still on
 * the block's last question — that value is still in the future, so it's
 * kept. Navigating within the same break always leaves it untouched.
 */
function computeBreakEndsAt(
  session: SessionState,
  progress: GameProgress,
  now: number,
): number | null {
  const isStale =
    (session.progress.status === 'locking' ||
      session.progress.status === 'answers') &&
    progress.status === 'break_intro' &&
    session.breakEndsAt !== null &&
    session.breakEndsAt <= now;
  return isStale ? null : session.breakEndsAt;
}

/**
 * The one step that grows every remembered id list: the stored ids plus those
 * the new position implies, de-duplicated in first-seen order. Only ever grows,
 * so Previous stepping back keeps earlier ids. A new list supplies only its
 * "implied" rule. Deriving the implied ids also covers a session saved before
 * the list was stored.
 */
function growIds(stored: number[], implied: number[]): number[] {
  return [...new Set([...stored, ...implied])];
}

/** Every past block's questions and the block in play for `progress`. */
function openedImpliedAt(
  session: SessionState,
  progress: GameProgress,
): number[] {
  const { rounds } = session.seededGame;
  return [
    ...getPastBlockIds(rounds, progress),
    ...getBlockInPlayIds(rounds, progress),
  ];
}

/**
 * The quickfire questions `progress` has moved past (earlier rounds, and earlier
 * questions of its own quickfire round, each of which was revealed to get past)
 * and the one it is revealing now.
 */
function revealedQuickfireImpliedAt(
  session: SessionState,
  progress: GameProgress,
): number[] {
  const { rounds } = session.seededGame;
  const passed = rounds.flatMap((round, roundIndex) =>
    round.quickfire && roundIndex <= progress.roundIndex
      ? round.questions
          .slice(
            0,
            roundIndex < progress.roundIndex
              ? undefined
              : progress.questionIndex,
          )
          .map((question) => question.id)
      : [],
  );
  const questionId = currentQuickfireQuestionId(rounds, progress);
  const revealing =
    progress.status === 'reveal' && questionId !== undefined
      ? [questionId]
      : [];
  return [...passed, ...revealing];
}
