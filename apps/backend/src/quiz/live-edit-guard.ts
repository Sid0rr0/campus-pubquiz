import { savedRoundRowIds } from '@/quiz/round-identity';
import {
  OPENED_QUESTION_FIXED_FIELDS,
  QUESTION_KINDS,
  answerKeyOf,
  withDerivedPoints,
  describeLiveEditRounds,
  isSameAnswerKey,
  type ImportQuestionPreview,
  type ImportRoundPreview,
  type LiveEditFrontier,
  type QuizDraftIssue,
  type RoundEditingDescription,
} from '@campus-pubquiz/types';

/** Thrown by `QuizController.update` when a save would violate `findLiveEditViolations` — mapped to 409 Conflict, distinct from `QuizDraftInvalidError`'s 422 for malformed payloads. */
export class QuizLiveEditBlockedError extends Error {
  constructor(
    public readonly issues: QuizDraftIssue[],
    message = `Cannot save — ${issues.length} change(s) conflict with a session played on this quiz`,
  ) {
    super(message);
    this.name = 'QuizLiveEditBlockedError';
  }
}

/** A save refused because past sessions answered what it would drop or move, not because of a live session: refreshing can't help, so the editor shows the reason instead. */
export class QuizPlayedEditBlockedError extends QuizLiveEditBlockedError {
  constructor(issues: QuizDraftIssue[]) {
    super(issues, issues[0].message);
    this.name = 'QuizPlayedEditBlockedError';
  }
}

/** The last round always breaks (QuizService forces it at save), so its stored value never reflects the draft's. */
function effectiveBreakAfter(
  round: ImportRoundPreview,
  roundIndex: number,
  roundCount: number,
): boolean {
  return roundIndex === roundCount - 1 || round.breakAfter;
}

function diffQuestionFields(
  current: ImportQuestionPreview,
  incoming: ImportQuestionPreview,
  fields: readonly (keyof ImportQuestionPreview)[],
): string[] {
  return fields.filter(
    (field) =>
      JSON.stringify(current[field]) !== JSON.stringify(incoming[field]),
  );
}

/** Why a frozen round can't change, for the editor's issue list — the current round only freezes once its block starts locking. */
function frozenReason(round: RoundEditingDescription): string {
  return round.lockReason === 'block-locking'
    ? 'its block has started locking — add the question to a later round instead'
    : 'a live session has already reached it';
}

/**
 * Question-structure issues in one round a session has reached. The questions
 * that must stay put keep their ids and positions: all of them in a `frozen`
 * round, the opened ones at the start in an `after-opened` round (the
 * questions after them can change freely there). Opened questions among them
 * also keep their type and choices.
 */
function findRoundQuestionViolations(
  roundIndex: number,
  currentRound: ImportRoundPreview,
  incomingRound: ImportRoundPreview,
  described: RoundEditingDescription,
  openedIds: ReadonlySet<number>,
): QuizDraftIssue[] {
  const issues: QuizDraftIssue[] = [];
  const isFrozen = described.structureEditing === 'frozen';
  const pinnedCount = described.pinnedQuestionCount;
  const hasLostPinned = isFrozen
    ? incomingRound.questions.length !== pinnedCount
    : incomingRound.questions.length < pinnedCount;
  if (hasLostPinned) {
    issues.push({
      roundIndex,
      questionIndex: null,
      field: 'questions',
      message: isFrozen
        ? `Cannot add or remove questions in this round — ${frozenReason(described)}`
        : 'Cannot remove or move opened questions out of this round',
    });
  }

  const checkedCount = Math.min(pinnedCount, incomingRound.questions.length);
  for (
    let questionIndex = 0;
    questionIndex < checkedCount;
    questionIndex += 1
  ) {
    const currentQuestion = currentRound.questions[questionIndex];
    const incomingQuestion = incomingRound.questions[questionIndex];

    if (currentQuestion.questionId !== incomingQuestion.questionId) {
      issues.push({
        roundIndex,
        questionIndex,
        field: 'questionId',
        message: isFrozen
          ? `Cannot reorder or replace questions in this round — ${frozenReason(described)}`
          : 'Cannot insert a question before, or reorder, opened questions — add it after the last opened one',
      });
      continue;
    }

    if (
      currentQuestion.questionId === undefined ||
      !openedIds.has(currentQuestion.questionId)
    ) {
      continue;
    }
    for (const field of diffQuestionFields(
      currentQuestion,
      incomingQuestion,
      OPENED_QUESTION_FIXED_FIELDS,
    )) {
      issues.push({
        roundIndex,
        questionIndex,
        field,
        message:
          "Cannot change this question's type or choices — it is an opened question that teams may have answered",
      });
    }
  }
  return issues;
}

const FOREIGN_QUESTION_MESSAGE =
  'This question does not belong to this quiz — reload the editor and try again.';

/**
 * Issues for incoming questions that name a stored question id the quiz does
 * not hold. An id keys the save's upsert, so one from another quiz would move
 * that question, and the answers of every session played on it, into this one.
 * `current` is the quiz as stored.
 */
export function findForeignQuestionIds(
  current: readonly ImportRoundPreview[],
  incoming: readonly ImportRoundPreview[],
): QuizDraftIssue[] {
  const ownIds = new Set(
    current.flatMap((round) =>
      round.questions.flatMap(({ questionId }) =>
        // Stryker disable next-line ConditionalExpression: equivalent — a Set holding `undefined` is never asked about it; every lookup skips ids that are undefined
        questionId === undefined ? [] : [questionId],
      ),
    ),
  );
  return incoming.flatMap((round, roundIndex) =>
    round.questions.flatMap(({ questionId }, questionIndex) =>
      questionId !== undefined && !ownIds.has(questionId)
        ? [
            {
              roundIndex,
              questionIndex,
              field: 'questionId',
              message: FOREIGN_QUESTION_MESSAGE,
            },
          ]
        : [],
    ),
  );
}

/** The row ids of the quiz's rounds as stored: every round read from the database carries its `roundId`. */
function storedRoundIds(current: readonly ImportRoundPreview[]): number[] {
  return current.map(({ roundId }) => roundId!);
}

const FOREIGN_ROUND_MESSAGE =
  'This round does not belong to this quiz, or is saved twice — reload the editor and try again.';

/**
 * Issues for incoming rounds naming a round id the quiz does not hold, or one
 * another incoming round already names. An id keys the save's round upsert,
 * so one from another quiz would take that round's jokers and ratings with it.
 */
export function findForeignRoundIds(
  current: readonly ImportRoundPreview[],
  incoming: readonly ImportRoundPreview[],
): QuizDraftIssue[] {
  const unclaimed = new Set(current.map(({ roundId }) => roundId));
  return incoming.flatMap(({ roundId }, roundIndex) => {
    if (roundId === undefined || unclaimed.delete(roundId)) return [];
    return [
      {
        roundIndex,
        questionIndex: null,
        field: 'roundId',
        message: FOREIGN_ROUND_MESSAGE,
      },
    ];
  });
}

const DROPPED_ANSWERED_MESSAGE =
  'Cannot delete or replace a question teams have already answered in a played session — it would delete those answers and change past scores. Keep the question (a CSV or Sheets re-import replaces every question), or start a new quiz.';

/**
 * Issues for answered questions a save would drop. Deleting a question deletes
 * its stored answers with it (the database cascades), which rewrites the
 * scores of every session already played on the quiz, whether or not one is
 * running now. `answeredIds` are the stored questions with answers.
 */
export function findDroppedAnsweredQuestions(
  current: readonly ImportRoundPreview[],
  incoming: readonly ImportRoundPreview[],
  answeredIds: ReadonlySet<number>,
): QuizDraftIssue[] {
  const keptIds = new Set(
    incoming.flatMap((round) =>
      round.questions.flatMap(({ questionId }) =>
        // Stryker disable next-line ConditionalExpression: equivalent — a Set holding `undefined` is never asked about it; every lookup skips ids that are undefined
        questionId === undefined ? [] : [questionId],
      ),
    ),
  );
  return current.flatMap((round, roundIndex) =>
    round.questions.flatMap(({ questionId }, questionIndex) =>
      questionId !== undefined &&
      answeredIds.has(questionId) &&
      !keptIds.has(questionId)
        ? [
            {
              roundIndex,
              questionIndex,
              field: 'questionId',
              message: DROPPED_ANSWERED_MESSAGE,
            },
          ]
        : [],
    ),
  );
}

const CLUE_ON_DOUBLED_MESSAGE =
  "Cannot add a Clue question to this round — a team holds a joker or extra joker on it, and a round with a Clue question can't be doubled";

const MARK_DOUBLED_ROUND_MESSAGE =
  'Cannot mark this round as not doubled — a team holds a joker or extra joker on it';

/** A round some team doubles in a live session: its row, those of its questions already Clue questions, and whether it was already marked not doubled. */
export interface DoubledRoundQuestions {
  roundId: number;
  clueQuestionIds: readonly number[];
  notDoubled: boolean;
}

/**
 * Issues for a save that would make a round a team doubles (its joker round or
 * a round it bought an extra joker for) a Not-doubled round: a Clue question
 * added (a new one, a question changed to Clue, or one moved in), or the round
 * newly marked not doubled. A round is its row, as the jokers point at it (see
 * `savedRoundRowIds`). A round that is gone takes its doubling with it.
 */
export function findNotDoubledOnDoubledRounds(
  current: readonly ImportRoundPreview[],
  incoming: readonly ImportRoundPreview[],
  doubledRounds: readonly DoubledRoundQuestions[],
): QuizDraftIssue[] {
  const rowIds = savedRoundRowIds(storedRoundIds(current), incoming);
  const checked = new Set<number>();
  return doubledRounds.flatMap(({ roundId, clueQuestionIds, notDoubled }) => {
    const roundIndex = rowIds.indexOf(roundId);
    if (roundIndex === -1 || checked.has(roundIndex)) return [];
    checked.add(roundIndex);
    const markIssues: QuizDraftIssue[] =
      incoming[roundIndex].notDoubled && !notDoubled
        ? [
            {
              roundIndex,
              questionIndex: null,
              field: 'notDoubled',
              message: MARK_DOUBLED_ROUND_MESSAGE,
            },
          ]
        : [];
    return [
      ...markIssues,
      ...incoming[roundIndex].questions.flatMap(
        ({ type, questionId }, questionIndex) =>
          QUESTION_KINDS[type].hasClues &&
          (questionId === undefined || !clueQuestionIds.includes(questionId))
            ? [
                {
                  roundIndex,
                  questionIndex,
                  field: 'type',
                  message: CLUE_ON_DOUBLED_MESSAGE,
                },
              ]
            : [],
      ),
    ];
  });
}

const MOVED_ANSWERED_MESSAGE =
  'Cannot move a question teams have already answered to another round — it would change which jokers double it in every session played on this quiz. Move it back, or start a new quiz.';

/**
 * Issues for answered questions a save would put in a different round row. A
 * joker or extra joker is stored against a round row, so the row now holding
 * an answered question decides whether its answers count double: moving it
 * rewrites past scores. Reordering whole rounds keeps every question on its
 * row (see `savedRoundRowIds`). Dropped questions are
 * `findDroppedAnsweredQuestions`' concern.
 */
export function findMovedAnsweredQuestions(
  current: readonly ImportRoundPreview[],
  incoming: readonly ImportRoundPreview[],
  answeredIds: ReadonlySet<number>,
): QuizDraftIssue[] {
  const rowIds = savedRoundRowIds(storedRoundIds(current), incoming);
  const rowIdByQuestionId = new Map<number, number | undefined>();
  incoming.forEach((round, roundIndex) => {
    for (const { questionId } of round.questions) {
      if (questionId !== undefined) {
        rowIdByQuestionId.set(questionId, rowIds[roundIndex]);
      }
    }
  });
  return current.flatMap((round, roundIndex) =>
    round.questions.flatMap(({ questionId }, questionIndex) =>
      questionId !== undefined &&
      answeredIds.has(questionId) &&
      rowIdByQuestionId.has(questionId) &&
      rowIdByQuestionId.get(questionId) !== round.roundId
        ? [
            {
              roundIndex,
              questionIndex,
              field: 'questionId',
              message: MOVED_ANSWERED_MESSAGE,
            },
          ]
        : [],
    ),
  );
}

/**
 * Diffs a quiz draft about to be saved against its currently-persisted
 * rounds while a session is live on this quiz. Game progress is positional,
 * so nothing at or before the frontier may shift: the current round and every
 * earlier round stay in place with their breakAfter, a round before
 * the frontier's current round keeps exactly its questions in their order, and
 * so does the current round once its block has started locking (see
 * describeLiveEditRounds). Before that, the current round keeps its opened
 * questions at its start in order, and the questions after them can be
 * added, deleted, reordered and moved. Rounds after the current round are
 * free: they can be added, deleted and reordered, their breakAfter
 * can change, and their questions can move between them — that's why a save
 * made after a session reached an edited round is refused here too.
 * A question in the frontier's `openedQuestionIds` (opened) can still have
 * its prompt/answer/points/notes/media fixed, but not its type or choices
 * (see OPENED_QUESTION_FIXED_FIELDS); an upcoming question can be edited freely.
 * Returns the existing `QuizDraftIssue[]` shape so the editor's existing
 * issue-rendering UI needs no changes; empty when the incoming draft is safe
 * to save as-is.
 */
export function findLiveEditViolations(
  currentRounds: ImportRoundPreview[],
  incomingRounds: ImportRoundPreview[],
  frontier: LiveEditFrontier,
): QuizDraftIssue[] {
  const issues: QuizDraftIssue[] = [];
  const openedIds = new Set(frontier.openedQuestionIds);

  const described = describeLiveEditRounds(
    frontier,
    currentRounds.map((round) => ({
      questionIds: round.questions.map((question) => question.questionId),
    })),
  );
  const reachedRoundCount = described.filter((round) => round.isReached).length;
  if (incomingRounds.length < reachedRoundCount) {
    issues.push({
      roundIndex: -1,
      questionIndex: null,
      field: 'rounds',
      message:
        'Cannot remove a round a live session has reached — only later rounds can be removed',
    });
  }

  // Rounds after the current round have no progress to preserve: they can be
  // added, deleted and reordered, and their breakAfter can change.
  const roundCount = Math.min(reachedRoundCount, incomingRounds.length);
  for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
    const currentRound = currentRounds[roundIndex];
    const incomingRound = incomingRounds[roundIndex];

    issues.push(
      ...findBlockShapeViolations(
        roundIndex,
        currentRound,
        incomingRound,
        currentRounds.length,
        incomingRounds.length,
      ),
    );

    const roundDescription = described[roundIndex];
    // Stryker disable next-line ConditionalExpression: equivalent, this loop only visits reached rounds, which are never 'free' (a free round pins no questions, so skipping it changes nothing)
    if (roundDescription.structureEditing === 'free') continue;

    issues.push(
      ...findRoundQuestionViolations(
        roundIndex,
        currentRound,
        incomingRound,
        roundDescription,
        openedIds,
      ),
    );
  }

  return issues;
}

/**
 * Game progress is positional over blocks, which breakAfter shapes —
 * changing it on a round a session has reached shifts what saved positions
 * point at.
 */
function findBlockShapeViolations(
  roundIndex: number,
  currentRound: ImportRoundPreview,
  incomingRound: ImportRoundPreview,
  currentRoundCount: number,
  incomingRoundCount: number,
): QuizDraftIssue[] {
  // A round that becomes the last one (its later rounds were deleted) is
  // forced to break at save, which is the quiz ending there, not an edit.
  const isIncomingLast = roundIndex === incomingRoundCount - 1;
  const hasBreakAfterChanged =
    !isIncomingLast &&
    effectiveBreakAfter(currentRound, roundIndex, currentRoundCount) !==
      incomingRound.breakAfter;
  return hasBreakAfterChanged
    ? [
        {
          roundIndex,
          questionIndex: null,
          field: 'breakAfter',
          message:
            'Cannot change the breakAfter of a round a live session has reached',
        },
      ]
    : [];
}

/**
 * Ids of opened questions whose Answer key
 * (answer, points and grading settings, defaults filled in) differs between the persisted and incoming drafts — their existing answers
 * need re-grading once the save lands. Pairs questions by position, which is
 * only meaningful once findLiveEditViolations has confirmed the structure is
 * unchanged; the questionId check below keeps it safe regardless.
 */
export function findRegradeQuestionIds(
  currentRounds: ImportRoundPreview[],
  incomingRounds: ImportRoundPreview[],
  openedQuestionIds: readonly number[],
): number[] {
  const openedIds = new Set(openedQuestionIds);
  return currentRounds.flatMap((currentRound, roundIndex) =>
    currentRound.questions.flatMap((currentQuestion, questionIndex) => {
      const incomingQuestion =
        incomingRounds[roundIndex]?.questions[questionIndex];
      const { questionId } = currentQuestion;
      const needsRegrade =
        questionId !== undefined &&
        openedIds.has(questionId) &&
        incomingQuestion?.questionId === questionId &&
        // Compared as saved: a Clue question's points are derived, not as entered.
        !isSameAnswerKey(
          answerKeyOf(currentQuestion),
          answerKeyOf(withDerivedPoints(incomingQuestion)),
        );
      return needsRegrade ? [questionId] : [];
    }),
  );
}
