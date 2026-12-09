import { z } from 'zod';
import type {
  ImportQuestionPreview,
  ImportRoundPreview,
  SheetRow,
} from './import';
import { QUESTION_KINDS, type QuestionIssue } from './question-kind';
import type { QuestionType } from './question-types';
import type { QuizMode } from './quiz-mode';
import { ROUND_CATEGORIES } from './round-category';
import { ROUND_NOTE_MAX_LENGTH } from './round-note';
import { hasVideoMedia } from './media';
import {
  clipFieldsFromNotes,
  clipNotesFieldsFor,
  gradingSettingsFor,
} from './question-record-codec';
import {
  MARGIN_NOTES_KEY,
  SCORING_NOTES_KEY,
  parseNotesGroup,
  questionNotesOf,
  writeNotesGroup,
  type NotesGroupFields,
} from './notes-group';

/**
 * Sheet-row half of the CSV format, both directions. The question's own
 * options/answer cells are each kind's `csv` codec
 * (`QUESTION_KINDS[type].csv`), and the decoded question is validated by the
 * kind's schema; this file owns the columns every type shares, what only a
 * sheet row has (round name, break_after, category, author, round_note, show_round_note, not_doubled, speed_round) and the mapping
 * of issue paths back to sheet column names.
 */

// A blank points cell falls back to the quiz mode's default: a quickfire
// quiz scores in the thousands, a pub quiz in ones.
const DEFAULT_POINTS: Record<QuizMode, number> = { pub: 1, quickfire: 1000 };

// Case-insensitive lookup so "science & nature" in a sheet still resolves to
// the canonical "Science & nature" — authors shouldn't have to match casing
// exactly.
const ROUND_CATEGORY_BY_LOWERCASE = new Map(
  ROUND_CATEGORIES.map((category) => [category.toLowerCase(), category]),
);

/** Resolves a raw category cell to its canonical casing, or '' if it's blank or doesn't match any known category — an unrecognized category is left blank rather than blocking the import. */
function resolveCategoryCell(rawCategory: string): string {
  const trimmed = rawCategory.trim();
  // Stryker disable next-line ConditionalExpression,StringLiteral: a blank cell finds no category and falls to the same ''
  if (trimmed === '') return trimmed;
  return ROUND_CATEGORY_BY_LOWERCASE.get(trimmed.toLowerCase()) ?? '';
}

/** Round-level cells of a sheet row, keyed by sheet column name so issue paths are the field the author sees. */
export const sheetRowMetaSchema = z.object({
  round: z.string().min(1, 'Missing round name'),
  break_after: z.enum(['', '0', '1'], {
    error: 'break_after must be "1", "0", or blank',
  }),
  // Always '' or a canonical ROUND_CATEGORIES value by the time it reaches
  // here — resolveCategoryCell already blanked out anything unrecognized.
  category: z.string(),
  author: z.string().optional(),
  round_note: z
    .string()
    .max(
      ROUND_NOTE_MAX_LENGTH,
      `Round note is over ${ROUND_NOTE_MAX_LENGTH} characters`,
    )
    .optional(),
  show_round_note: z.enum(['', '0', '1'], {
    error: 'show_round_note must be "1", "0", or blank',
  }),
  not_doubled: z.enum(['', '0', '1'], {
    error: 'not_doubled must be "1", "0", or blank',
  }),
  speed_round: z.enum(['', '0', '1'], {
    error: 'speed_round must be "1", "0", or blank',
  }),
  // Stryker disable next-line StringLiteral: emptying the first member leaves the enum identical
  show_note: z.enum(['', '0', '1'], {
    error: 'show_note must be "1", "0", or blank',
  }),
});

export type SheetRowMeta = z.infer<typeof sheetRowMetaSchema>;

// The question schemas speak ImportQuestionPreview field names; sheet authors
// know the column names.
const SHEET_COLUMN_BY_QUESTION_FIELD: Record<string, string> = {
  prompt: 'question',
  mediaUrl: 'media_url',
  answerMediaUrl: 'answer_media_url',
  matchTargets: 'match_right',
  margin: 'notes',
  scoringMode: 'notes',
};

/**
 * The sheet column an issue from a question schema belongs to. The one
 * cross-field issue on `matchTargets` is "left and right lists differ in
 * length", which the sheet reports against the shared `options` cell.
 */
export function sheetFieldForIssue(issue: QuestionIssue): string {
  const field = String(issue.path[0] ?? 'row');
  if (field === 'matchTargets' && issue.code === 'custom') return 'options';
  return SHEET_COLUMN_BY_QUESTION_FIELD[field] ?? field;
}

/** Decodes a raw sheet row into its round-level cells and the question candidate the kind's schema validates. */
export function decodeSheetRow(
  row: SheetRow,
  type: QuestionType,
  mode: QuizMode = 'pub',
): {
  meta: unknown;
  question: { type: QuestionType } & Record<string, unknown>;
  /** Set when a match answer isn't written as `left+right` pairs — the question schema alone can't see that, as a bare right-hand list is a valid draft answer. */
  sheetAnswerIssue?: QuestionIssue;
  /** One issue per clip time in the notes group that isn't a timecode — the question schema can't see it, as the bad value was never turned into a field. */
  clipIssues: QuestionIssue[];
} {
  const trimmedPoints = row.points.trim();
  const mediaUrl = blankToUndefined(row.mediaUrl);
  const answerMediaUrl = blankToUndefined(row.answerMediaUrl);
  // The notes group is CSV-only syntax: pulled out of the notes into fields, when either media is a video (YouTube or file) or the type has grading settings.
  const { freeNotes, clip, invalidKeys } =
    hasVideoMedia({ mediaUrl, answerMediaUrl }) ||
    QUESTION_KINDS[type].gradingSettings.length > 0
      ? parseNotesGroup(row.notes)
      : {
          freeNotes: row.notes,
          clip: {} as NotesGroupFields,
          invalidKeys: [] as string[],
        };
  const { answerIssue, ...choices } = QUESTION_KINDS[type].csv.decode({
    options: row.options,
    answer: row.answer,
  });
  return {
    sheetAnswerIssue: answerIssue,
    clipIssues: invalidKeys.map((key) => ({
      path: ['notes'],
      code: 'custom',
      message: invalidKeyMessage(key, type),
    })),
    meta: {
      round: row.round.trim(),
      break_after: row.breakAfter.trim(),
      category: resolveCategoryCell(row.category),
      author: blankToUndefined(row.author),
      round_note: blankToUndefined(row.roundNote),
      show_round_note: row.showRoundNote.trim(),
      not_doubled: row.notDoubled.trim(),
      speed_round: row.speedRound.trim(),
      show_note: row.showNote.trim(),
    },
    question: {
      type,
      prompt: row.question.trim(),
      ...choices,
      notes: blankToUndefined(freeNotes),
      ...(row.showNote.trim() === '1' && questionNotesOf(freeNotes) !== null
        ? { showNotesAtReveal: true }
        : {}),
      points:
        trimmedPoints === '' ? DEFAULT_POINTS[mode] : Number(trimmedPoints),
      mediaUrl,
      answerMediaUrl,
      ...clipFieldsFromNotes({ mediaUrl, answerMediaUrl }, clip),
      ...gradingSettingsFor(type, clip),
    },
  };
}

function invalidKeyMessage(key: string, type: QuestionType): string {
  if (key === MARGIN_NOTES_KEY) {
    return `Margin "${key}" is not a number — write 5% for a percentage or 2 for a plain distance`;
  }
  if (key === SCORING_NOTES_KEY) {
    const modes = QUESTION_KINDS[type].scoringModes;
    return modes.length === 0
      ? `Scoring "${key}" is not used by this question type — remove it`
      : `Scoring "${key}" is not a scoring mode — use ${modes.join(', ')}`;
  }
  return `Clip time "${key}" is not a timecode — use seconds, M:SS or H:MM:SS`;
}

/**
 * Encodes one question of `round` as the sheet row `decodeSheetRow` reads
 * back as the same question. Round-level cells (break_after, category,
 * author, round_note, show_round_note, not_doubled, speed_round) are written only on the round's last row — the importer lets any
 * row carry them, and the last is where authors conventionally put them.
 * Fields with no column (questionId, round quickfire) are not written; the
 * margin and match scoring mode travel in the notes group.
 */
export function encodeSheetRow(
  round: Pick<
    ImportRoundPreview,
    | 'title'
    | 'breakAfter'
    | 'category'
    | 'author'
    | 'note'
    | 'showNoteOnScreen'
    | 'notDoubled'
    | 'speedRound'
  >,
  question: ImportQuestionPreview,
  isLastInRound: boolean,
): Omit<SheetRow, 'rowNumber'> {
  const { options, answer } =
    QUESTION_KINDS[question.type].csv.encode(question);
  return {
    round: round.title,
    type: question.type,
    question: question.prompt,
    options,
    answer,
    points: String(question.points),
    mediaUrl: question.mediaUrl ?? '',
    answerMediaUrl: question.answerMediaUrl ?? '',
    notes: writeNotesGroup(question.notes ?? '', {
      ...clipNotesFieldsFor(question),
      ...gradingSettingsFor(question.type, question),
    }),
    ...(isLastInRound ? roundCells(round) : NO_ROUND_CELLS),
    showNote: question.showNotesAtReveal ? '1' : '',
  };
}

const NO_ROUND_CELLS = {
  breakAfter: '',
  category: '',
  author: '',
  roundNote: '',
  showRoundNote: '',
  notDoubled: '',
  speedRound: '',
};

/** The round's own cells, written on its last question's row only. */
function roundCells(
  round: Pick<
    ImportRoundPreview,
    | 'breakAfter'
    | 'category'
    | 'author'
    | 'note'
    | 'showNoteOnScreen'
    | 'notDoubled'
    | 'speedRound'
  >,
): typeof NO_ROUND_CELLS {
  return {
    breakAfter: round.breakAfter ? '1' : '',
    category: round.category ?? '',
    author: round.author ?? '',
    roundNote: round.note ?? '',
    showRoundNote: round.showNoteOnScreen ? '1' : '',
    notDoubled: round.notDoubled ? '1' : '',
    speedRound: round.speedRound ? '1' : '',
  };
}

function blankToUndefined(cell: string): string | undefined {
  const trimmed = cell.trim();
  return trimmed === '' ? undefined : trimmed;
}
