import type { QuizMode } from './quiz-mode';

/**
 * One data row of the imported sheet, raw cell strings as exported by the
 * Google Sheets CSV endpoint. `rowNumber` is 1-based and counts the header,
 * so the first data row is row 2 — matching what authors see in Sheets.
 */
export interface SheetRow {
  rowNumber: number;
  round: string;
  type: string;
  question: string;
  options: string;
  answer: string;
  points: string;
  mediaUrl: string;
  answerMediaUrl: string;
  notes: string;
  breakAfter: string;
  category: string;
  author: string;
  /** Round-level, like category and author: the `round_note` cell. */
  roundNote: string;
  /** Round-level: the `show_round_note` cell, '' / '0' / '1'. */
  showRoundNote: string;
  /** Round-level: the `not_doubled` cell, '' / '0' / '1'. */
  notDoubled: string;
  /** Round-level: the `speed_round` cell, '' / '0' / '1'. */
  speedRound: string;
  /** The `show_note` cell, '' / '0' / '1': whether this question's notes show on the big screen at its reveal. */
  showNote: string;
}

export interface ImportRowIssue {
  rowNumber: number;
  field: string;
  message: string;
}

/**
 * What the quiz editor and import work with, inferred from the per-type
 * preview schemas' input shape (see `question-preview-schema.ts`); the field
 * docs live there. Re-exported here under its long-standing name.
 */
export type { ImportQuestionPreview } from './question-preview-schema';
import type { ImportQuestionPreview } from './question-preview-schema';

export interface ImportRoundPreview {
  /** The persisted `Round.id`, absent for CSV import previews and brand-new rounds. A save keeps the row it names, so the round's jokers and ratings follow it wherever it moves. */
  roundId?: number;
  title: string;
  breakAfter: boolean;
  /** Round topic/theme — one of ROUND_CATEGORIES, or unset. Shown on the big screen's round_intro/round_overview alongside the title. */
  category?: string;
  /** Who wrote this round's questions — optional, shown on the big screen's round_intro/round_overview alongside the title. */
  author?: string;
  /** What the quiz master says while this round's intro is on air — see Round.note. Blank is never stored: it is absent. */
  note?: string;
  /** Whether the note also shows on the big screen — see Round.showNoteOnScreen. Absent means off. */
  showNoteOnScreen?: boolean;
  /** Whether no team can double this round — see Round.notDoubled. Absent means it can be doubled. */
  notDoubled?: boolean;
  /** Whether the round is a Speed round — see Round.speedRound. Absent means it isn't. */
  speedRound?: boolean;
  questions: ImportQuestionPreview[];
}

export interface ImportPreview {
  quizTitle: string;
  rounds: ImportRoundPreview[];
  issues: ImportRowIssue[];
  isImportable: boolean;
}

/**
 * Request body of POST /import/preview. `csvText` is the content of an
 * uploaded CSV file (e.g. a Google Sheets "File → Download → CSV" export),
 * read client-side and sent as text.
 */
export interface ImportRequest {
  csvText: string;
  quizTitle?: string;
  /** The mode of the quiz being imported into; absent means pub. */
  mode?: QuizMode;
}

/**
 * Request body of POST /import/preview-from-url. `sheetUrl` is a pasted
 * Google Sheets link (e.g. `https://docs.google.com/spreadsheets/d/{id}/edit`)
 * fetched server-side — see `sheet-url-fetcher.ts` for the SSRF-safe fetch.
 */
export interface ImportFromUrlRequest {
  sheetUrl: string;
  quizTitle?: string;
  /** The mode of the quiz being imported into; absent means pub. */
  mode?: QuizMode;
}

export function createImportPreview(
  quizTitle: string,
  rounds: ImportRoundPreview[],
  issues: ImportRowIssue[],
): ImportPreview {
  const questionCount = rounds.reduce(
    (total, round) => total + round.questions.length,
    0,
  );
  return {
    quizTitle,
    rounds,
    issues,
    isImportable: issues.length === 0 && questionCount > 0,
  };
}
