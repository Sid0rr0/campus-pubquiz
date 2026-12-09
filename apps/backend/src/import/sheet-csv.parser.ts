import { parse } from 'csv-parse/sync';
import type { SheetRow } from '@campus-pubquiz/types';

export class SheetFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SheetFormatError';
  }
}

type SheetColumn = Exclude<keyof SheetRow, 'rowNumber'>;

/** Normalized header cell → SheetRow field. Unknown headers are ignored. */
const HEADER_ALIASES: Record<string, SheetColumn> = {
  round: 'round',
  type: 'type',
  question: 'question',
  options: 'options',
  answer: 'answer',
  points: 'points',
  media_url: 'mediaUrl',
  mediaurl: 'mediaUrl',
  answer_media_url: 'answerMediaUrl',
  answermediaurl: 'answerMediaUrl',
  notes: 'notes',
  break_after: 'breakAfter',
  category: 'category',
  author: 'author',
  round_note: 'roundNote',
  show_round_note: 'showRoundNote',
  not_doubled: 'notDoubled',
  speed_round: 'speedRound',
  show_note: 'showNote',
};

const REQUIRED_COLUMNS: SheetColumn[] = ['round', 'type', 'question', 'answer'];

function normalizeHeaderCell(cell: string): string {
  return cell
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function parseRecords(csvText: string): string[][] {
  try {
    return parse(csvText, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: false,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SheetFormatError(
      `Could not parse the CSV file: ${detail}. ` +
        'If a field contains a comma, quote, or line break, wrap the whole ' +
        'field in double quotes and escape internal quotes by doubling ' +
        'them (e.g. "Which band released the album ""Abbey Road""?").',
    );
  }
}

/**
 * Parses a sheet CSV export into raw rows. Row numbers are 1-based CSV
 * records counting the header, matching the row numbers authors see in
 * Google Sheets. Fully empty rows are skipped but keep numbering intact.
 * `break_after` is an optional column; missing or blank cells default to
 * "no break" and are resolved downstream in question-row.schema.ts.
 */
export function parseSheetCsv(csvText: string): SheetRow[] {
  const records = parseRecords(csvText);
  if (records.length === 0) {
    throw new SheetFormatError('The CSV file is empty');
  }

  const [headerCells, ...dataRecords] = records;
  const columns = headerCells.map(
    (cell) => HEADER_ALIASES[normalizeHeaderCell(cell)] ?? null,
  );
  // Stryker disable next-line MethodExpression: equivalent, a null entry for an unknown header is never one of the required columns checked against the set
  const presentColumns = new Set(columns.filter(Boolean));
  const missingColumns = REQUIRED_COLUMNS.filter(
    (column) => !presentColumns.has(column),
  );
  if (missingColumns.length > 0) {
    throw new SheetFormatError(
      `Missing required column(s): ${missingColumns.join(', ')}. ` +
        'Expected headers: round, type, question, options, answer, points, media_url, answer_media_url, notes, break_after, category, author, round_note, show_round_note, not_doubled, speed_round, show_note.',
    );
  }

  return dataRecords.flatMap((record, index) => {
    if (record.every((cell) => cell.trim() === '')) {
      return [];
    }
    const cellFor = (column: SheetColumn): string => {
      const columnIndex = columns.indexOf(column);
      // Stryker disable next-line ConditionalExpression: equivalent, record[-1] is undefined and falls through to the same ''
      return columnIndex === -1 ? '' : (record[columnIndex] ?? '');
    };
    return [
      {
        rowNumber: index + 2,
        round: cellFor('round'),
        type: cellFor('type'),
        question: cellFor('question'),
        options: cellFor('options'),
        answer: cellFor('answer'),
        points: cellFor('points'),
        mediaUrl: cellFor('mediaUrl'),
        answerMediaUrl: cellFor('answerMediaUrl'),
        notes: cellFor('notes'),
        breakAfter: cellFor('breakAfter'),
        category: cellFor('category'),
        author: cellFor('author'),
        roundNote: cellFor('roundNote'),
        showRoundNote: cellFor('showRoundNote'),
        notDoubled: cellFor('notDoubled'),
        speedRound: cellFor('speedRound'),
        showNote: cellFor('showNote'),
      },
    ];
  });
}
