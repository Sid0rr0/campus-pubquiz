import { describe, expect, it } from 'vitest';
import type { ImportQuestionPreview, SheetRow } from '../import';
import { QUESTION_KINDS, checkQuestion } from '../question-kind';
import { decodeSheetRow } from '../question-row-schema';
import { QUESTION_TYPES, type QuestionType } from '../question-types';
import { resolveAnswerKind } from '../answer-kind';
import { SCORING_MODES } from '../scoring-mode';
import {
  BATCH_GRADED_TYPES,
  QUICKFIRE_ALLOWED_TYPES,
  hasNumericAnswerKey,
  joinNames,
  quickfireTypeNames,
} from '../scoring';

type Verdict = 'valid' | 'invalid';

interface ParityCase {
  name: string;
  question: ImportQuestionPreview;
  /** Both import and draft save must reach this verdict (the stricter rule where they once disagreed). */
  verdict: Verdict;
}

const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const AUDIO = 'https://example.com/clip.mp3';

function q(
  overrides: Partial<ImportQuestionPreview> &
    Pick<ImportQuestionPreview, 'type'>,
): ImportQuestionPreview {
  return { prompt: 'Q?', answer: 'A', points: 1, ...overrides };
}

/**
 * How the sheet would carry `question` — the import path's input. A match
 * answer is the draft's right-hand list paired up with the left items in order.
 */
function toSheetRow(question: ImportQuestionPreview): SheetRow {
  const isMatch = question.type === 'match';
  const options = question.options ?? [];
  const targets = question.matchTargets ?? [];
  const pairedAnswer = question.answer
    .split('|')
    .map((right, index) => `${options[index] ?? ''}+${right}`)
    .join('|');
  return {
    rowNumber: 2,
    round: 'Round 1',
    type: question.type,
    question: question.prompt,
    options: isMatch
      ? `${options.join('|')}+${targets.join('|')}`
      : options.join('|'),
    answer: isMatch ? pairedAnswer : question.answer,
    points: String(question.points),
    mediaUrl: question.mediaUrl ?? '',
    answerMediaUrl: question.answerMediaUrl ?? '',
    notes: question.notes ?? '',
    breakAfter: '',
    category: '',
    author: '',
    roundNote: '',
    showRoundNote: '',
    notDoubled: '',
    speedRound: '',
    showNote: '',
  };
}

const CASES: ParityCase[] = [
  // free_text
  {
    name: 'free_text with an answer',
    question: q({ type: 'free_text', answer: 'Paris' }),
    verdict: 'valid',
  },
  {
    name: 'free_text with a blank answer',
    question: q({ type: 'free_text', answer: '' }),
    verdict: 'invalid',
  },
  {
    name: 'free_text with a non-http media url',
    question: q({ type: 'free_text', mediaUrl: 'ftp://example.com/x.png' }),
    verdict: 'invalid',
  },
  {
    name: 'free_text with zero points',
    question: q({ type: 'free_text', points: 0 }),
    verdict: 'invalid',
  },

  // multiple_choice
  {
    name: 'multiple_choice whose answer is an option',
    question: q({
      type: 'multiple_choice',
      options: ['Paris', 'London'],
      answer: 'Paris',
    }),
    verdict: 'valid',
  },
  {
    name: 'multiple_choice with a single option',
    question: q({
      type: 'multiple_choice',
      options: ['Paris'],
      answer: 'Paris',
    }),
    verdict: 'invalid',
  },
  {
    name: 'multiple_choice whose answer is not an option',
    question: q({
      type: 'multiple_choice',
      options: ['Paris', 'London'],
      answer: 'Rome',
    }),
    verdict: 'invalid',
  },
  {
    name: 'multiple_choice with duplicate options (was import-only valid)',
    question: q({
      type: 'multiple_choice',
      options: ['Paris', 'Paris', 'London'],
      answer: 'Paris',
    }),
    verdict: 'invalid',
  },

  // media on any type
  {
    name: 'free_text with an audio url',
    question: q({ type: 'free_text', mediaUrl: AUDIO }),
    verdict: 'valid',
  },
  {
    name: 'multiple_choice with a youtube link',
    question: q({
      type: 'multiple_choice',
      options: ['Paris', 'London'],
      answer: 'Paris',
      mediaUrl: YOUTUBE,
    }),
    verdict: 'valid',
  },

  // closest_guess
  {
    name: 'closest_guess with a numeric answer',
    question: q({ type: 'closest_guess', answer: '42.5' }),
    verdict: 'valid',
  },
  {
    name: 'closest_guess with a non-numeric answer',
    question: q({ type: 'closest_guess', answer: 'lots' }),
    verdict: 'invalid',
  },

  // number
  {
    name: 'number with a numeric answer',
    question: q({ type: 'number', answer: '-3.5' }),
    verdict: 'valid',
  },
  {
    name: 'number with a non-numeric answer',
    question: q({ type: 'number', answer: 'lots' }),
    verdict: 'invalid',
  },

  // clues
  {
    name: 'clues with three clues and an answer',
    question: q({ type: 'clues', options: ['a', 'b', 'c'], answer: 'X' }),
    verdict: 'valid',
  },
  {
    name: 'clues with a single clue',
    question: q({ type: 'clues', options: ['a'], answer: 'X' }),
    verdict: 'invalid',
  },
  {
    name: 'clues with nine clues',
    question: q({
      type: 'clues',
      options: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      answer: 'X',
    }),
    verdict: 'invalid',
  },
  {
    name: 'clues with an empty answer',
    question: q({ type: 'clues', options: ['a', 'b'], answer: '' }),
    verdict: 'invalid',
  },

  // sort
  {
    name: 'sort whose answer reorders the options',
    question: q({ type: 'sort', options: ['a', 'b', 'c'], answer: 'c|a|b' }),
    verdict: 'valid',
  },
  {
    name: 'sort whose answer drops an option',
    question: q({ type: 'sort', options: ['a', 'b', 'c'], answer: 'a|b' }),
    verdict: 'invalid',
  },
  {
    name: 'sort with a single item',
    question: q({ type: 'sort', options: ['a'], answer: 'a' }),
    verdict: 'invalid',
  },

  // match
  {
    name: 'match with a one-to-one pairing',
    question: q({
      type: 'match',
      options: ['a', 'b'],
      matchTargets: ['x', 'y'],
      answer: 'y|x',
    }),
    verdict: 'valid',
  },
  {
    name: 'match with unequal list lengths',
    question: q({
      type: 'match',
      options: ['a', 'b'],
      matchTargets: ['x', 'y', 'z'],
      answer: 'x|y',
    }),
    verdict: 'invalid',
  },
  {
    name: 'match whose answer uses an unknown right item',
    question: q({
      type: 'match',
      options: ['a', 'b'],
      matchTargets: ['x', 'y'],
      answer: 'x|z',
    }),
    verdict: 'invalid',
  },
  {
    name: 'match with a repeated left item (was draft-only valid)',
    question: q({
      type: 'match',
      options: ['a', 'a'],
      matchTargets: ['x', 'y'],
      answer: 'x|y',
    }),
    verdict: 'invalid',
  },
  {
    name: 'match with a repeated right item (was draft-only valid)',
    question: q({
      type: 'match',
      options: ['a', 'b'],
      matchTargets: ['x', 'x'],
      answer: 'x|x',
    }),
    verdict: 'invalid',
  },
];

interface GradingFlags {
  gradingMode: 'auto' | 'batch' | 'match-or-human';
  quickfireAllowed: boolean;
}

const EXPECTED_FLAGS: Record<QuestionType, GradingFlags> = {
  free_text: {
    gradingMode: 'match-or-human',
    quickfireAllowed: false,
  },
  multiple_choice: {
    gradingMode: 'auto',
    quickfireAllowed: true,
  },
  sort: { gradingMode: 'auto', quickfireAllowed: true },
  match: { gradingMode: 'auto', quickfireAllowed: true },
  closest_guess: {
    gradingMode: 'batch',
    quickfireAllowed: false,
  },
  number: { gradingMode: 'auto', quickfireAllowed: true },
  clues: { gradingMode: 'match-or-human', quickfireAllowed: false },
};

/** Issue messages the import path produces for `question` (empty when valid). */
function importMessages(question: ImportQuestionPreview): string[] {
  const { question: candidate } = decodeSheetRow(
    toSheetRow(question),
    question.type,
  );
  const checked = checkQuestion(candidate);
  return checked.success ? [] : checked.issues.map((i) => i.message);
}

/** Issue messages draft save produces for `question` (empty when valid). */
function draftMessages(question: ImportQuestionPreview): string[] {
  const checked = checkQuestion(question);
  return checked.success ? [] : checked.issues.map((i) => i.message);
}

const verdictOf = (messages: string[]): Verdict =>
  messages.length === 0 ? 'valid' : 'invalid';

describe('question kind registry', () => {
  it('has exactly one entry per question type', () => {
    expect(Object.keys(QUESTION_KINDS).sort()).toEqual(
      [...QUESTION_TYPES].sort(),
    );
    for (const type of QUESTION_TYPES) {
      expect(QUESTION_KINDS[type].type).toBe(type);
    }
  });

  it('lists the seven known question types once each', () => {
    expect([...QUESTION_TYPES].sort()).toEqual([
      'closest_guess',
      'clues',
      'free_text',
      'match',
      'multiple_choice',
      'number',
      'sort',
    ]);
  });
});

describe('question kind grading flags', () => {
  it.each(QUESTION_TYPES)(
    "%s matches today's grading mode and quickfire-allowed",
    (type) => {
      const { gradingMode, quickfireAllowed } = QUESTION_KINDS[type];
      expect({ gradingMode, quickfireAllowed }).toEqual(EXPECTED_FLAGS[type]);
    },
  );

  it('agrees with the Scoring module lists', () => {
    for (const type of QUESTION_TYPES) {
      const kind = QUESTION_KINDS[type];
      expect(BATCH_GRADED_TYPES.includes(type)).toBe(
        kind.gradingMode === 'batch',
      );
      expect(QUICKFIRE_ALLOWED_TYPES.includes(type)).toBe(
        kind.quickfireAllowed,
      );
    }
  });

  it('has a numeric answer key for exactly the types whose answer kind is a number', () => {
    const numeric = QUESTION_TYPES.filter(hasNumericAnswerKey);
    expect([...numeric].sort()).toEqual(['closest_guess', 'number']);
    for (const type of QUESTION_TYPES) {
      expect(hasNumericAnswerKey(type)).toBe(
        resolveAnswerKind({ type }) === 'number',
      );
    }
  });

  it.each(QUESTION_TYPES)('%s answer kind equals its input kind', (type) => {
    expect(resolveAnswerKind({ type })).toBe(QUESTION_KINDS[type].inputKind);
  });

  it.each(QUESTION_TYPES)('%s declares how it is revealed', (type) => {
    expect(QUESTION_KINDS[type].revealKind).toBe(
      type === 'closest_guess' ? 'closest_guess' : 'answer',
    );
  });

  it('names the quickfire-accepted types by lowercased label, in picker order, with "and" before the last', () => {
    expect(quickfireTypeNames()).toBe(
      'multiple choice, sort / order, match pairs and number',
    );
    const names = QUESTION_TYPES.filter(
      (type) => QUESTION_KINDS[type].quickfireAllowed,
    ).map((type) => QUESTION_KINDS[type].label.toLowerCase());
    expect(quickfireTypeNames()).toBe(
      `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`,
    );
  });

  it.each([
    [[], ''],
    [['number'], 'number'],
    [['sort', 'number'], 'sort and number'],
    [['a', 'b', 'c'], 'a, b and c'],
  ])('joins %j as a sentence list', (names, expected) => {
    expect(joinNames(names)).toBe(expected);
  });

  it('keeps free_text out of quickfire rounds although it grades itself on a match (ADR 0001)', () => {
    expect(QUESTION_KINDS.free_text.gradingMode).toBe('match-or-human');
    expect(QUESTION_KINDS.free_text.quickfireAllowed).toBe(false);
  });
});

describe('import and draft validation parity', () => {
  it('covers valid and invalid cases for every type', () => {
    for (const type of QUESTION_TYPES) {
      const verdicts = CASES.filter((c) => c.question.type === type).map(
        (c) => c.verdict,
      );
      expect(verdicts, type).toContain('valid');
      expect(verdicts, type).toContain('invalid');
    }
  });

  it.each(CASES)('$name: import and draft agree', (testCase) => {
    const fromImport = importMessages(testCase.question);
    const fromDraft = draftMessages(testCase.question);
    expect(verdictOf(fromImport)).toBe(testCase.verdict);
    expect(verdictOf(fromDraft)).toBe(testCase.verdict);
    expect(fromImport).toEqual(fromDraft);
  });

  // A valid question per type that lists modes; a new such type needs one here.
  const MODE_QUESTIONS: Partial<Record<QuestionType, ImportQuestionPreview>> = {
    sort: q({ type: 'sort', options: ['a', 'b', 'c'], answer: 'c|a|b' }),
    match: q({
      type: 'match',
      options: ['a', 'b'],
      matchTargets: ['x', 'y'],
      answer: 'y|x',
    }),
  };
  const typesWithScoringModes = QUESTION_TYPES.filter(
    (type) => QUESTION_KINDS[type].scoringModes.length > 0,
  );
  const modeQuestion = (type: QuestionType): ImportQuestionPreview => {
    const base = MODE_QUESTIONS[type];
    if (!base) throw new Error(`Add a MODE_QUESTIONS fixture for ${type}`);
    return base;
  };

  it('has a mode fixture for every type that lists modes', () => {
    for (const type of typesWithScoringModes) modeQuestion(type);
  });

  it.each(
    typesWithScoringModes.flatMap((type) =>
      SCORING_MODES.map((scoringMode) => ({
        type,
        scoringMode,
        listed: (
          QUESTION_KINDS[type].scoringModes as readonly string[]
        ).includes(scoringMode),
      })),
    ),
  )(
    '$type with mode $scoringMode: both paths agree (accepted: $listed)',
    ({ type, scoringMode, listed }) => {
      const base = modeQuestion(type);
      const expected = listed ? 'valid' : 'invalid';
      const { question: fromSheet } = decodeSheetRow(
        { ...toSheetRow(base), notes: `{scoring: "${scoringMode}"}` },
        type,
      );
      const imported = checkQuestion(fromSheet);
      expect(imported.success ? 'valid' : 'invalid').toBe(expected);
      expect(verdictOf(draftMessages({ ...base, scoringMode }))).toBe(expected);
    },
  );

  it('a bad scoring on a type with no scoring modes says the type takes none', () => {
    const { clipIssues } = decodeSheetRow(
      {
        ...toSheetRow(q({ type: 'number', answer: '5' })),
        notes: '{scoring: "bogus"}',
      },
      'number',
    );
    expect(clipIssues.map((i) => i.message)).toEqual([
      'Scoring "scoring" is not used by this question type — remove it',
    ]);
  });

  it.each([
    ['sort', 'one_off, exact, per_item'],
    ['match', 'per_item, one_off'],
  ] as const)(
    'a bad scoring on a %s row names its modes only',
    (type, modes) => {
      const { clipIssues } = decodeSheetRow(
        {
          ...toSheetRow(modeQuestion(type)),
          notes: '{scoring: "bogus"}',
        },
        type,
      );
      expect(clipIssues.map((i) => i.message)).toEqual([
        `Scoring "scoring" is not a scoring mode — use ${modes}`,
      ]);
    },
  );

  it('reports an unknown type as an issue on type instead of throwing', () => {
    const checked = checkQuestion({ type: 'picture' });
    expect(checked).toMatchObject({
      success: false,
      issues: [{ path: ['type'] }],
    });
  });
});
