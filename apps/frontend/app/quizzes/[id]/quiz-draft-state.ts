import {
  DEFAULT_MARGIN,
  describeLiveEditRounds,
  formatTimecode,
  clipFieldsFor,
  parseFiniteNumber,
  parseTimecode,
  hasNumericAnswerKey,
  resolveAnswerKind,
  type ClipFields,
  type MarginUnit,
  type ImportPreview,
  type ImportQuestionPreview,
  type ImportRoundPreview,
  type LiveEditFrontier,
  type RoundEditingDescription,
  type ScoringMode,
  type QuestionType,
  type QuizDraftSaveRequest,
  type QuizMode,
} from '@campus-pubquiz/types';
import {
  loadAnswerDraft,
  saveAnswerDraft,
} from '@/app/quizzes/[id]/answer-kind-drafts';
import {
  loadGradingDrafts,
  saveGradingDrafts,
} from '@/app/quizzes/[id]/grading-setting-drafts';

interface EditorOption {
  text: string;
  isCorrect: boolean;
}

interface EditorMatchPair {
  left: string;
  right: string;
}

/**
 * One question's editable fields. `options` is only meaningful for
 * `multiple_choice`; `sortItems` (entered in *correct* order) for `sort`;
 * `matchPairs` for `match`; `correctText` holds the answer for the remaining
 * types. Saving shuffles `sortItems`/the right side of `matchPairs` into a
 * fresh display order unless `savedDisplayOrder` still holds the same items
 * — see questionToPreview.
 */
export interface EditorQuestion {
  id: string;
  /** The persisted `Question.id` this editor row was loaded from — undefined for a brand-new question. Distinct from `id` (a client-generated React key); see `ImportQuestionPreview.questionId`. */
  dbId?: number;
  type: QuestionType;
  prompt: string;
  points: number;
  notes: string;
  /** Whether the notes also show on the big screen at the reveal — has no effect while the notes are blank. */
  showNotesAtReveal: boolean;
  options: EditorOption[];
  sortItems: string[];
  matchPairs: EditorMatchPair[];
  /** Sort and match — see ScoringMode. Unset resolves to the type's default. */
  scoringMode: ScoringMode | undefined;
  /** Number only: the margin value as typed, so a half-typed "0." or an emptied field survives; parsed at save. */
  marginValue: string;
  /** Number only — see Margin. */
  marginUnit: MarginUnit;
  correctText: string;
  mediaUrl: string;
  answerMediaUrl: string;
  /** YouTube clip start/end as typed ("55", "1:22"; '' when unset), parsed to seconds at save — see `mediaStartSeconds` on ImportQuestionPreview. */
  clipStart: string;
  clipEnd: string;
  /** Sound only: the YouTube video is covered on the big screen until reveal — see `isVideoHidden` on ImportQuestionPreview. */
  isVideoHidden: boolean;
  /** Reveal clip start/end as typed, same shape as `clipStart` — see `revealStartSeconds` on ImportQuestionPreview. */
  revealStart: string;
  revealEnd: string;
  /** The sort `options` / match `matchTargets` display order as last saved — reused on save while the items are unchanged, so re-saving doesn't reshuffle what players already see (and doesn't trip the live-edit guard on an opened question). */
  savedDisplayOrder?: string[];
}

export interface EditorRound {
  id: string;
  /** The persisted `Round.id` (sent as `roundId`), absent until the round is first saved; distinct from the editor's own `id`. */
  dbId?: number;
  title: string;
  breakAfter: boolean;
  /** Round topic/theme — one of ROUND_CATEGORIES, or '' meaning unset. Picked from a fixed `<select>` in the editor. */
  category: string;
  /** Who wrote this round's questions — optional, blank string means unset. */
  author: string;
  /** What the quiz master says while this round's intro is on air — blank string means no note. */
  note: string;
  /** Whether the note also shows on the big screen — has no effect while the note is blank. */
  showNoteOnScreen: boolean;
  /** Whether no team can double this round (no joker, no extra joker). Hidden, and meaningless, in a quickfire quiz. */
  notDoubled: boolean;
  /** Whether the round is a Speed round. Hidden in a quickfire quiz, and never saved there. */
  speedRound: boolean;
  questions: EditorQuestion[];
}

export function makeOption(text = ''): EditorOption {
  return { text, isCorrect: false };
}

export function makeMatchPair(left = '', right = ''): EditorMatchPair {
  return { left, right };
}

/** A quickfire quiz defaults new questions to 1000 points (Quickfire's own convention); a pub quiz defaults to 1. */
export function makeQuestion(id: string, isQuickfire = false): EditorQuestion {
  return {
    id,
    type: 'multiple_choice',
    prompt: '',
    points: isQuickfire ? 1000 : 1,
    notes: '',
    showNotesAtReveal: false,
    options: [makeOption(), makeOption()],
    sortItems: ['', ''],
    matchPairs: [makeMatchPair(), makeMatchPair()],
    ...GRADING_DRAFT_DEFAULTS,
    correctText: '',
    mediaUrl: '',
    answerMediaUrl: '',
    clipStart: '',
    clipEnd: '',
    isVideoHidden: false,
    revealStart: '',
    revealEnd: '',
  };
}

export function makeRound(id: string, title = ''): EditorRound {
  return {
    id,
    title,
    breakAfter: false,
    category: '',
    author: '',
    note: '',
    showNoteOnScreen: false,
    notDoubled: false,
    speedRound: false,
    questions: [],
  };
}

/** Switches a question's type. Moving to a type with a numeric answer key (Number, Closest guess) keeps the prompt, and the answer only if it reads as a number. */
export function changeQuestionType(
  question: EditorQuestion,
  type: QuestionType,
): EditorQuestion {
  const keepsAnswer =
    !hasNumericAnswerKey(type) ||
    parseFiniteNumber(question.correctText) !== null;
  return {
    ...question,
    type,
    ...(keepsAnswer ? {} : { correctText: '' }),
  };
}

/** Applies an editor patch to a question; a patch that changes the type goes through changeQuestionType, then the rest of the patch lands on top. */
export function patchQuestion(
  question: EditorQuestion,
  patch: Partial<EditorQuestion>,
): EditorQuestion {
  const retyped =
    patch.type !== undefined && patch.type !== question.type
      ? changeQuestionType(question, patch.type)
      : question;
  return { ...retyped, ...patch };
}

function timecodeText(seconds: number | undefined): string {
  return seconds === undefined ? '' : formatTimecode(seconds);
}

/**
 * The seconds a typed time stands for: absent when blank, NaN when it doesn't
 * read as a timecode. NaN is deliberate — it travels to the save as a value
 * the preview schema rejects ("Clip times must be whole seconds"), so a typo
 * is reported instead of silently playing the whole video.
 */
function typedSeconds(typed: string): number | undefined {
  if (typed.trim() === '') return undefined;
  return parseTimecode(typed) ?? Number.NaN;
}

/** The clip fields a preview carries for this draft: what is typed, narrowed by the codec to what the media links allow. */
function clipFieldsFrom(
  question: EditorQuestion,
  links: { mediaUrl?: string; answerMediaUrl?: string },
): ClipFields {
  const candidate: ClipFields = {
    mediaStartSeconds: typedSeconds(question.clipStart),
    mediaEndSeconds: typedSeconds(question.clipEnd),
    isVideoHidden: question.isVideoHidden,
    revealStartSeconds: typedSeconds(question.revealStart),
    revealEndSeconds: typedSeconds(question.revealEnd),
  };
  return clipFieldsFor(links, candidate);
}

/** The grading draft fields of a question that has no stored setting: the one place the editor's defaults are written. */
const GRADING_DRAFT_DEFAULTS = {
  scoringMode: undefined,
  marginValue: String(DEFAULT_MARGIN.value),
  marginUnit: DEFAULT_MARGIN.unit,
} satisfies Pick<EditorQuestion, 'scoringMode' | 'marginValue' | 'marginUnit'>;

/** Converts a saved/imported question into editable state — marks whichever multiple-choice option matches `answer` as correct. */
export function questionFromPreview(
  id: string,
  question: ImportQuestionPreview,
): EditorQuestion {
  return {
    id,
    ...(question.questionId !== undefined ? { dbId: question.questionId } : {}),
    type: question.type,
    prompt: question.prompt,
    points: question.points,
    notes: question.notes ?? '',
    showNotesAtReveal: question.showNotesAtReveal ?? false,
    options: [makeOption(), makeOption()],
    sortItems: ['', ''],
    matchPairs: [makeMatchPair(), makeMatchPair()],
    ...GRADING_DRAFT_DEFAULTS,
    correctText: '',
    mediaUrl: question.mediaUrl ?? '',
    answerMediaUrl: question.answerMediaUrl ?? '',
    clipStart: timecodeText(question.mediaStartSeconds),
    clipEnd: timecodeText(question.mediaEndSeconds),
    isVideoHidden: question.isVideoHidden ?? false,
    revealStart: timecodeText(question.revealStartSeconds),
    revealEnd: timecodeText(question.revealEndSeconds),
    ...loadAnswerDraft(question),
    ...loadGradingDrafts(question),
  };
}

export function roundFromPreview(
  id: string,
  round: ImportRoundPreview,
  makeQuestionId: (questionIndex: number) => string,
): EditorRound {
  return {
    id,
    ...(round.roundId !== undefined ? { dbId: round.roundId } : {}),
    title: round.title,
    breakAfter: round.breakAfter,
    category: round.category ?? '',
    author: round.author ?? '',
    note: round.note ?? '',
    showNoteOnScreen: round.showNoteOnScreen ?? false,
    notDoubled: round.notDoubled ?? false,
    speedRound: round.speedRound ?? false,
    questions: round.questions.map((question, index) =>
      questionFromPreview(makeQuestionId(index), question),
    ),
  };
}

/**
 * Merges an imported CSV/Sheets preview into the rounds already in the editor,
 * rather than replacing them — lets an admin import just a round or a batch of
 * questions to add to a quiz they're already editing. A preview round whose
 * title matches an existing round (case/whitespace-insensitive) has its
 * questions appended to that round; every other preview round is added as a
 * brand-new round at the end. Existing rounds' own settings (breakAfter,
 * category, author) are left untouched by a match.
 */
export function mergeRoundsFromPreview(
  currentRounds: EditorRound[],
  previewRounds: ImportRoundPreview[],
  makeId: () => string,
): EditorRound[] {
  const merged = [...currentRounds];
  for (const previewRound of previewRounds) {
    const matchIndex = merged.findIndex(
      (round) =>
        round.title.trim().toLowerCase() ===
        previewRound.title.trim().toLowerCase(),
    );
    if (matchIndex === -1) {
      merged.push(roundFromPreview(makeId(), previewRound, () => makeId()));
      continue;
    }
    const importedQuestions = previewRound.questions.map((question) =>
      questionFromPreview(makeId(), question),
    );
    merged[matchIndex] = {
      ...merged[matchIndex],
      questions: [...merged[matchIndex].questions, ...importedQuestions],
    };
  }
  return merged;
}

export interface ImportOutcomeInput {
  rounds: EditorRound[];
  title: string;
  preview: ImportPreview;
  /** Add to the current rounds instead of replacing them. */
  shouldAdd: boolean;
  makeId: () => string;
}

export interface ImportOutcome {
  rounds: EditorRound[];
  title: string;
  /** A summary to toast, or an issue message to show as the import error. */
  result: { kind: 'summary' | 'issues'; message: string };
}

/** "1 round" / "2 rounds" — the count with its noun, pluralised. */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** What an import preview does to the draft: the new rounds, the title to use (the current one unless blank), and the message to show. */
export function importOutcome({
  rounds,
  title,
  preview,
  shouldAdd,
  makeId,
}: ImportOutcomeInput): ImportOutcome {
  const newRounds = shouldAdd
    ? mergeRoundsFromPreview(rounds, preview.rounds, makeId)
    : preview.rounds.map((round) =>
        roundFromPreview(makeId(), round, () => makeId()),
      );
  const questionCount = preview.rounds.reduce(
    (total, round) => total + round.questions.length,
    0,
  );
  const newTitle = title.trim() ? title : preview.quizTitle;

  if (preview.issues.length > 0) {
    const listed = preview.issues
      .map(
        (issue) => `row ${issue.rowNumber} (${issue.field}): ${issue.message}`,
      )
      .join('; ');
    return {
      rounds: newRounds,
      title: newTitle,
      result: {
        kind: 'issues',
        message: `Imported with ${preview.issues.length} issue(s) to fix before saving — ${listed}`,
      },
    };
  }
  const message = shouldAdd
    ? `Added ${plural(questionCount, 'question')} from ${plural(preview.rounds.length, 'round')} to the quiz — review and edit below.`
    : `Imported ${plural(newRounds.length, 'round')} and ${plural(questionCount, 'question')} — review and edit below.`;
  return {
    rounds: newRounds,
    title: newTitle,
    result: { kind: 'summary', message },
  };
}

/** The title after an import lands: the latest title if it isn't blank, otherwise the import's. Decided against the latest state so an edit made during an in-flight fetch isn't overwritten. */
export function titleAfterImport(
  currentTitle: string,
  importedTitle: string,
): string {
  return currentTitle.trim() ? currentTitle : importedTitle;
}

/** The title to send with a CSV import: the current title, or the file name without ".csv" when the title is blank. */
export function csvImportTitle(title: string, fileName: string): string {
  return title.trim() || fileName.replace(/\.csv$/i, '');
}

/** Converts editable state back into the API shape — derives `answer` from whichever option is marked correct, trims text, and drops blank optional fields. */
export function questionToPreview(
  question: EditorQuestion,
): ImportQuestionPreview {
  const notes = question.notes.trim();
  const mediaUrl = question.mediaUrl.trim();
  const answerMediaUrl = question.answerMediaUrl.trim();

  return {
    ...(question.dbId !== undefined ? { questionId: question.dbId } : {}),
    type: question.type,
    prompt: question.prompt.trim(),
    points: question.points,
    ...(notes ? { notes } : {}),
    ...(notes && question.showNotesAtReveal ? { showNotesAtReveal: true } : {}),
    ...saveAnswerDraft(question),
    ...saveGradingDrafts(question),
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(answerMediaUrl ? { answerMediaUrl } : {}),
    ...clipFieldsFrom(question, { mediaUrl, answerMediaUrl }),
  };
}

/** What the live sessions allow for each editor round, or undefined when nothing is live — the one description the panel and the outline read. */
export function describeEditorRounds(
  rounds: readonly EditorRound[],
  liveEdit: LiveEditFrontier | undefined,
): RoundEditingDescription[] | undefined {
  if (!liveEdit) return undefined;
  return describeLiveEditRounds(
    liveEdit,
    rounds.map((round) => ({
      questionIds: round.questions.map((question) => question.dbId),
    })),
  );
}

/** A round another round's question may move to, numbered by its place in the quiz. */
export interface MoveTargetRound {
  id: string;
  label: string;
}

/** The rounds a question in round `fromIndex` may move to: every other round that can take a moved question. */
export function moveTargetRounds(
  rounds: readonly EditorRound[],
  fromIndex: number,
  described: readonly RoundEditingDescription[] | undefined,
): MoveTargetRound[] {
  return rounds.flatMap((round, index) =>
    index === fromIndex || described?.[index].canTakeMovedQuestion === false
      ? []
      : [
          {
            id: round.id,
            label: `${index + 1}. ${round.title.trim() || 'Untitled round'}`,
          },
        ],
  );
}

/** Tells the editor why a round's questions are restricted while a session is live — and what to do instead — or nothing when they aren't. */
export function structureNoteFor(
  round: RoundEditingDescription,
): string | undefined {
  switch (round.structureEditing) {
    case 'free':
      return undefined;
    case 'after-opened':
      return round.pinnedQuestionCount > 0
        ? 'The opened questions stay at the start of this round. The questions after them can still be added, reordered, deleted or moved to a later round.'
        : undefined;
    case 'frozen':
      return round.lockReason === 'block-locking'
        ? "This round's block has started locking, so its questions can't be added, removed or reordered until the quiz moves on. Add new questions to a later round instead."
        : "A live session has already reached this round, so its questions can't be added, removed or reordered.";
  }
}

/** Adds a round at the end, titled "Round N" for the new count. */
export function addRound(
  rounds: readonly EditorRound[],
  id: string,
): EditorRound[] {
  return [...rounds, makeRound(id, `Round ${rounds.length + 1}`)];
}

/** Applies a partial patch to the round with this id. */
export function updateRound(
  rounds: readonly EditorRound[],
  roundId: string,
  patch: Partial<EditorRound>,
): EditorRound[] {
  return rounds.map((round) =>
    round.id === roundId ? { ...round, ...patch } : round,
  );
}

/** Removes the round with this id. */
export function deleteRound(
  rounds: readonly EditorRound[],
  roundId: string,
): EditorRound[] {
  return rounds.filter((round) => round.id !== roundId);
}

/** Moves a round one place up (-1) or down (1). Returns `rounds` itself at either end or for an unknown id. */
export function moveRound<Rounds extends readonly EditorRound[]>(
  rounds: Rounds,
  roundId: string,
  direction: -1 | 1,
): Rounds | EditorRound[] {
  const index = rounds.findIndex((round) => round.id === roundId);
  const targetIndex = index + direction;
  if (index === -1 || targetIndex < 0 || targetIndex >= rounds.length)
    return rounds;
  const copy = rounds.slice();
  [copy[index], copy[targetIndex]] = [copy[targetIndex], copy[index]];
  return copy;
}

/** Moves a question to the end of another round — the draft's way of changing which round a question plays in. Returns `rounds` itself when there is nothing to move. */
export function moveQuestionToRound(
  rounds: EditorRound[],
  questionId: string,
  targetRoundId: string,
): EditorRound[] {
  const source = rounds.find((round) =>
    round.questions.some((question) => question.id === questionId),
  );
  const target = rounds.find((round) => round.id === targetRoundId);
  if (!source || !target || source.id === target.id) return rounds;

  const question = source.questions.find((q) => q.id === questionId)!;
  return rounds.map((round) => {
    if (round.id === source.id) {
      return {
        ...round,
        questions: round.questions.filter((q) => q.id !== questionId),
      };
    }
    if (round.id === target.id) {
      return { ...round, questions: [...round.questions, question] };
    }
    return round;
  });
}

/** The display order the server stored for a sort question's `options` or a match question's `matchTargets`. */
function storedDisplayOrder(
  question: ImportQuestionPreview,
): string[] | undefined {
  switch (resolveAnswerKind(question)) {
    case 'sort':
      return question.options;
    case 'match':
      return question.matchTargets;
    // Stryker disable next-line ConditionalExpression: equivalent — without the clause the switch falls out of the end and returns undefined all the same
    default:
      return undefined;
  }
}

/**
 * Backfills server-assigned `dbId`s onto whichever rounds and questions were brand-new
 * as of the last save, matching `freshRounds` (the draft as reloaded right
 * after that save) to `rounds` by position, and keeps the display order the
 * server stored for sort and match questions so the next save sends the same
 * order instead of shuffling again. Deliberately touches nothing else — a
 * wholesale state replace here would discard whatever the admin typed in the
 * moment between clicking Save and this reload landing, which is what
 * previously made a second save look like it silently did nothing.
 */
export function withSyncedQuestionIds(
  rounds: EditorRound[],
  freshRounds: ImportRoundPreview[],
): EditorRound[] {
  return rounds.map((round, roundIndex) => {
    const freshRound = freshRounds[roundIndex];
    if (!freshRound) return round;
    const dbId = round.dbId ?? freshRound.roundId;
    return {
      ...round,
      ...(dbId !== undefined ? { dbId } : {}),
      questions: round.questions.map((question, questionIndex) =>
        withSyncedQuestion(question, freshRound.questions[questionIndex]),
      ),
    };
  });
}

/** One question's half of `withSyncedQuestionIds`: its dbId and stored display order, when `fresh` is the same question. */
function withSyncedQuestion(
  question: EditorQuestion,
  fresh: ImportQuestionPreview | undefined,
): EditorQuestion {
  const dbId = question.dbId ?? fresh?.questionId;
  if (dbId === undefined || fresh?.questionId !== dbId) return question;
  const savedDisplayOrder = storedDisplayOrder(fresh);
  return {
    ...question,
    dbId,
    ...(savedDisplayOrder ? { savedDisplayOrder } : {}),
  };
}

export function toSaveRequest(
  title: string,
  rounds: EditorRound[],
  mode: QuizMode,
): QuizDraftSaveRequest {
  return {
    title: title.trim(),
    mode,
    rounds: rounds.map((round, index) => ({
      ...(round.dbId !== undefined ? { roundId: round.dbId } : {}),
      title: round.title.trim(),
      // The state machine has no way to reveal answers otherwise, so the
      // last round's break is always forced on — see quiz.service.ts's
      // forceLastRoundBreak, which enforces this again server-side.
      breakAfter: index === rounds.length - 1 ? true : round.breakAfter,
      ...(round.category.trim() ? { category: round.category.trim() } : {}),
      ...(round.author.trim() ? { author: round.author.trim() } : {}),
      ...(round.note.trim()
        ? {
            note: round.note.trim(),
            ...(round.showNoteOnScreen ? { showNoteOnScreen: true } : {}),
          }
        : {}),
      ...(round.notDoubled ? { notDoubled: true } : {}),
      // A CSV can carry the mark into a quickfire quiz, whose editor hides it.
      ...(round.speedRound && mode === 'pub' ? { speedRound: true } : {}),
      questions: round.questions.map(questionToPreview),
    })),
  };
}
