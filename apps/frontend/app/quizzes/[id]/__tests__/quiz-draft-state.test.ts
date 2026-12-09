import { describe, expect, it, vi } from 'vitest';
import {
  QUESTION_KINDS,
  checkQuestion,
  type ImportPreview,
  type ImportQuestionPreview,
  type ImportRoundPreview,
  type LiveEditFrontier,
  type QuestionType,
  type RoundEditingDescription,
} from '@campus-pubquiz/types';
import {
  addRound,
  changeQuestionType,
  deleteRound,
  csvImportTitle,
  describeEditorRounds,
  importOutcome,
  makeMatchPair,
  makeOption,
  makeQuestion,
  makeRound,
  mergeRoundsFromPreview,
  moveQuestionToRound,
  moveRound,
  moveTargetRounds,
  patchQuestion,
  type EditorRound,
  questionFromPreview,
  questionToPreview,
  roundFromPreview,
  structureNoteFor,
  titleAfterImport,
  toSaveRequest,
  updateRound,
  withSyncedQuestionIds,
} from '@/app/quizzes/[id]/quiz-draft-state';

describe('makeQuestion / makeRound', () => {
  it('creates a blank multiple choice question with two empty options', () => {
    const question = makeQuestion('q1');

    expect(question).toEqual({
      id: 'q1',
      type: 'multiple_choice',
      prompt: '',
      points: 1,
      notes: '',
      options: [makeOption(), makeOption()],
      sortItems: ['', ''],
      matchPairs: [makeMatchPair(), makeMatchPair()],
      scoringMode: undefined,
      showNotesAtReveal: false,
      marginValue: '10',
      marginUnit: 'percent',
      correctText: '',
      mediaUrl: '',
      answerMediaUrl: '',
      clipStart: '',
      clipEnd: '',
      isVideoHidden: false,
      revealStart: '',
      revealEnd: '',
    });
  });

  it('defaults a quickfire round question to 1000 points', () => {
    const question = makeQuestion('q1', true);

    expect(question.points).toBe(1000);
  });

  it('creates a blank round with no questions', () => {
    expect(makeRound('r1', 'Round 1')).toEqual({
      id: 'r1',
      title: 'Round 1',
      breakAfter: false,
      category: '',
      author: '',
      note: '',
      showNoteOnScreen: false,
      notDoubled: false,
      speedRound: false,
      questions: [],
    });
  });
});

describe('YouTube clip fields in the editor draft', () => {
  const preview: ImportQuestionPreview = {
    type: 'free_text',
    prompt: 'Which movie?',
    answer: 'Jaws',
    points: 2,
    mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
    mediaStartSeconds: 55,
    mediaEndSeconds: 88,
  };

  it('shows the clip seconds as timecodes and saves them back as seconds', () => {
    const question = questionFromPreview('q1', preview);

    expect([question.clipStart, question.clipEnd]).toEqual(['55', '1:28']);
    expect(questionToPreview(question)).toEqual(preview);
  });

  it('saves a typed timecode and drops an unreadable or emptied one', () => {
    const question = questionFromPreview('q1', preview);

    const saved = questionToPreview({
      ...question,
      clipStart: '1:02:03',
      clipEnd: '',
    });

    expect(saved.mediaStartSeconds).toBe(3723);
    expect(saved).not.toHaveProperty('mediaEndSeconds');
  });

  it('sends a typed time that does not read as a timecode as an invalid value, so the save rejects it', () => {
    const question = questionFromPreview('q1', preview);

    const saved = questionToPreview({
      ...question,
      clipStart: '1:2x',
      revealStart: 'soon',
      revealEnd: '  ',
    });

    expect(saved.mediaStartSeconds).toBeNaN();
    expect(saved.revealStartSeconds).toBeNaN();
    expect(saved).not.toHaveProperty('revealEndSeconds');
    expect(checkQuestion(saved).success).toBe(false);
  });

  it('round-trips a hidden video and saves a visible one without the field', () => {
    const hidden = questionFromPreview('q1', {
      ...preview,
      isVideoHidden: true,
    });

    expect(hidden.isVideoHidden).toBe(true);
    expect(questionToPreview(hidden)).toEqual({
      ...preview,
      isVideoHidden: true,
    });
    expect(
      questionToPreview(questionFromPreview('q1', preview)),
    ).not.toHaveProperty('isVideoHidden');
  });

  it('shows the reveal clip as timecodes and saves it back as seconds', () => {
    const withReveal: ImportQuestionPreview = {
      ...preview,
      revealStartSeconds: 150,
      revealEndSeconds: 165,
    };

    const question = questionFromPreview('q1', withReveal);

    expect([question.revealStart, question.revealEnd]).toEqual([
      '2:30',
      '2:45',
    ]);
    expect(questionToPreview(question)).toEqual(withReveal);
  });

  it('saves the reveal clip for a YouTube answer media over a non-YouTube question media', () => {
    const imageWithAnswerVideo: ImportQuestionPreview = {
      type: 'free_text',
      prompt: 'Q?',
      answer: 'A',
      points: 1,
      mediaUrl: 'https://example.com/a.jpg',
      answerMediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
      revealStartSeconds: 5,
    };

    const question = questionFromPreview('q1', imageWithAnswerVideo);

    expect(questionToPreview(question)).toEqual(imageWithAnswerVideo);
  });

  it.each(['https://example.com/a.jpg', 'https://example.com/a.mp3'])(
    'sends no clip or hidden-video flag for %s media, and keeps the typed times in the draft',
    (mediaUrl) => {
      const draft = {
        ...questionFromPreview('q1', preview),
        mediaUrl,
        isVideoHidden: true,
      };

      const saved = questionToPreview(draft);

      expect(saved).not.toHaveProperty('mediaStartSeconds');
      expect(saved).not.toHaveProperty('mediaEndSeconds');
      expect(saved).not.toHaveProperty('isVideoHidden');
      expect([draft.clipStart, draft.clipEnd]).toEqual(['55', '1:28']);
      expect(
        questionToPreview({
          ...draft,
          mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
        }),
      ).toMatchObject({
        mediaStartSeconds: 55,
        mediaEndSeconds: 88,
        isVideoHidden: true,
      });
    },
  );

  it('drops the reveal clip when neither media is a YouTube link', () => {
    const question = {
      ...questionFromPreview('q1', preview),
      mediaUrl: 'https://example.com/a.jpg',
      revealStart: '0:05',
    };

    expect(questionToPreview(question)).not.toHaveProperty(
      'revealStartSeconds',
    );
  });
});

describe('questionFromPreview / questionToPreview round-trip', () => {
  it('marks the matching option correct for a multiple choice question', () => {
    const preview: ImportQuestionPreview = {
      type: 'multiple_choice',
      prompt: 'Capital of France?',
      answer: 'Paris',
      points: 3,
      options: ['Paris', 'London', 'Berlin'],
    };

    const question = questionFromPreview('q1', preview);

    expect(question.options).toEqual([
      { text: 'Paris', isCorrect: true },
      { text: 'London', isCorrect: false },
      { text: 'Berlin', isCorrect: false },
    ]);
    expect(questionToPreview(question)).toEqual(preview);
  });

  it.each([
    ['free_text', 'https://example.com/clip.mp3'],
    ['multiple_choice', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ] as const)(
    'round-trips a %s question that carries media',
    (type, mediaUrl) => {
      const preview: ImportQuestionPreview = {
        type,
        prompt: 'Which one?',
        answer: 'B',
        points: 1,
        mediaUrl,
        ...(type === 'multiple_choice' ? { options: ['A', 'B'] } : {}),
      };

      expect(questionToPreview(questionFromPreview('q1', preview))).toEqual(
        preview,
      );
    },
  );

  it('carries notes and media urls through for a question with an image mediaUrl', () => {
    const preview: ImportQuestionPreview = {
      type: 'free_text',
      prompt: 'Name this landmark.',
      answer: 'Eiffel Tower',
      points: 2,
      notes: 'Zoom in on the top',
      mediaUrl: 'https://example.com/eiffel.jpg',
      answerMediaUrl: 'https://example.com/eiffel-answer.jpg',
    };

    const question = questionFromPreview('q1', preview);

    expect(question.correctText).toBe('Eiffel Tower');
    expect(question.mediaUrl).toBe('https://example.com/eiffel.jpg');
    expect(questionToPreview(question)).toEqual(preview);
  });

  it('derives the answer from whichever option is marked correct', () => {
    const question = makeQuestion('q1');
    question.prompt = 'Capital of France?';
    question.options = [
      { text: 'Paris', isCorrect: false },
      { text: 'London', isCorrect: true },
    ];

    expect(questionToPreview(question).answer).toBe('London');
  });

  it('drops blank options and trims text when converting back to a preview', () => {
    const question = makeQuestion('q1');
    question.prompt = ' Capital of France? ';
    question.options = [
      { text: ' Paris ', isCorrect: true },
      { text: '  ', isCorrect: false },
    ];

    const preview = questionToPreview(question);

    expect(preview.prompt).toBe('Capital of France?');
    expect(preview.options).toEqual(['Paris']);
    expect(preview.answer).toBe('Paris');
  });

  it('reconstructs sortItems in correct order from a saved sort question', () => {
    const preview: ImportQuestionPreview = {
      type: 'sort',
      prompt: 'Order these planets from the sun outward.',
      answer: 'Mercury|Venus|Earth',
      points: 3,
      options: ['Venus', 'Mercury', 'Earth'],
    };

    const question = questionFromPreview('q1', preview);

    expect(question.sortItems).toEqual(['Mercury', 'Venus', 'Earth']);
    expect(question.correctText).toBe('');
  });

  it('re-derives a sort answer from sortItems and keeps the option set unchanged (display order may reshuffle)', () => {
    const question = makeQuestion('q1');
    question.type = 'sort';
    question.prompt = 'Order these planets from the sun outward.';
    question.points = 3;
    question.sortItems = ['Mercury', 'Venus', 'Earth'];

    const preview = questionToPreview(question);

    expect(preview.answer).toBe('Mercury|Venus|Earth');
    expect(preview.options).toBeDefined();
    expect([...(preview.options ?? [])].sort()).toEqual([
      'Earth',
      'Mercury',
      'Venus',
    ]);
  });

  it('reconstructs matchPairs from a saved match question, zipping options with the positional answer', () => {
    const preview: ImportQuestionPreview = {
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield',
      points: 4,
      options: ['arthur', 'captain america'],
      matchTargets: ['shield', 'excalibur'],
    };

    const question = questionFromPreview('q1', preview);

    expect(question.matchPairs).toEqual([
      { left: 'arthur', right: 'excalibur' },
      { left: 'captain america', right: 'shield' },
    ]);
  });

  it('derives a positionally-canonical match answer from matchPairs, keeping options as the entered left order', () => {
    const question = makeQuestion('q1');
    question.type = 'match';
    question.prompt = 'Match the hero to their weapon.';
    question.points = 4;
    question.matchPairs = [
      { left: 'arthur', right: 'excalibur' },
      { left: 'captain america', right: 'shield' },
    ];

    const preview = questionToPreview(question);

    expect(preview.answer).toBe('excalibur|shield');
    expect(preview.options).toEqual(['arthur', 'captain america']);
    expect([...(preview.matchTargets ?? [])].sort()).toEqual([
      'excalibur',
      'shield',
    ]);
  });

  it('keeps a saved sort question’s display order when its items are unchanged, even if the correct order changes', () => {
    const loaded = questionFromPreview('q1', {
      questionId: 7,
      type: 'sort',
      prompt: 'Order these planets from the sun outward.',
      answer: 'Mercury|Venus|Earth',
      points: 3,
      options: ['Venus', 'Earth', 'Mercury'],
    });

    const saved = questionToPreview({
      ...loaded,
      sortItems: ['Venus', 'Mercury', 'Earth'],
    });

    expect(saved.options).toEqual(['Venus', 'Earth', 'Mercury']);
    expect(saved.answer).toBe('Venus|Mercury|Earth');
  });

  it('reshuffles a saved sort question when its display order has become the correct order', () => {
    const loaded = questionFromPreview('q1', {
      type: 'sort',
      prompt: 'Order these planets from the sun outward.',
      answer: 'Mercury|Venus|Earth',
      points: 3,
      options: ['Venus', 'Earth', 'Mercury'],
    });

    const saved = questionToPreview({
      ...loaded,
      sortItems: ['Venus', 'Earth', 'Mercury'],
    });

    expect(saved.options).not.toEqual(['Venus', 'Earth', 'Mercury']);
    expect([...(saved.options ?? [])].sort()).toEqual([
      'Earth',
      'Mercury',
      'Venus',
    ]);
  });

  it('never shows phones a sort question already in the correct order', () => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const question = {
        ...makeQuestion('q1'),
        type: 'sort' as const,
        sortItems: ['a', 'b'],
      };

      expect(questionToPreview(question).options).toEqual(['b', 'a']);
    }
  });

  it('never shows phones a match question with its right items already in pairing order', () => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const question = {
        ...makeQuestion('q1'),
        type: 'match' as const,
        matchPairs: [
          { left: 'arthur', right: 'excalibur' },
          { left: 'robin hood', right: 'bow' },
        ],
      };

      expect(questionToPreview(question).matchTargets).toEqual([
        'bow',
        'excalibur',
      ]);
    }
  });

  it('reshuffles a saved sort question once its item set changes', () => {
    const loaded = questionFromPreview('q1', {
      type: 'sort',
      prompt: 'Order these planets from the sun outward.',
      answer: 'Mercury|Venus|Earth',
      points: 3,
      options: ['Venus', 'Earth', 'Mercury'],
    });

    const saved = questionToPreview({
      ...loaded,
      sortItems: ['Mercury', 'Venus', 'Mars'],
    });

    expect([...(saved.options ?? [])].sort()).toEqual([
      'Mars',
      'Mercury',
      'Venus',
    ]);
  });

  it('leaves scoringMode unset when a saved match question has none', () => {
    const preview: ImportQuestionPreview = {
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield',
      points: 4,
      options: ['arthur', 'captain america'],
      matchTargets: ['shield', 'excalibur'],
    };

    const question = questionFromPreview('q1', preview);

    expect(question.scoringMode).toBeUndefined();
    expect(questionToPreview(question).scoringMode).toBeUndefined();
  });

  it('round-trips a sort scoringMode and drops one the type does not accept', () => {
    const sort: ImportQuestionPreview = {
      type: 'sort',
      prompt: 'Order them.',
      answer: 'a|b|c',
      points: 3,
      options: ['c', 'a', 'b'],
      scoringMode: 'per_item',
    };
    const loaded = questionFromPreview('q1', sort);

    expect(loaded.scoringMode).toBe('per_item');
    expect(questionToPreview(loaded).scoringMode).toBe('per_item');

    const asMatch = {
      ...loaded,
      type: 'match' as const,
      scoringMode: 'exact' as const,
    };
    expect(questionToPreview(asMatch).scoringMode).toBeUndefined();
  });

  it('starts a new Number question at a 10% margin', () => {
    const question = { ...makeQuestion('q1'), type: 'number' as const };

    expect(questionToPreview(question).margin).toEqual({
      value: 10,
      unit: 'percent',
    });
  });

  it('round-trips a stored margin, decimals included, through the editor', () => {
    const preview: ImportQuestionPreview = {
      type: 'number',
      prompt: 'Height in metres?',
      answer: '330',
      points: 2,
      margin: { value: 0.5, unit: 'absolute' },
    };

    const question = questionFromPreview('q1', preview);

    expect(question.marginValue).toBe('0.5');
    expect(question.marginUnit).toBe('absolute');
    expect(questionToPreview(question).margin).toEqual({
      value: 0.5,
      unit: 'absolute',
    });
  });

  it('loads a Number question without a stored margin as 10%', () => {
    const question = questionFromPreview('q1', {
      type: 'number',
      prompt: 'Bones?',
      answer: '206',
      points: 1,
    });

    expect(questionToPreview(question).margin).toEqual({
      value: 10,
      unit: 'percent',
    });
  });

  it('saves a margin of 0 as 0, not as the default', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'number' as const,
      marginValue: '0',
    };

    expect(questionToPreview(question).margin?.value).toBe(0);
  });

  it('saves an emptied margin as not-a-number so the save is refused instead of defaulting', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'number' as const,
      marginValue: '',
    };

    expect(questionToPreview(question).margin?.value).toBeNaN();
  });

  it('saves no margin for any other type', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'closest_guess' as const,
      correctText: '5',
    };

    expect(questionToPreview(question)).not.toHaveProperty('margin');
  });

  it('round-trips an explicit scoringMode through questionFromPreview/questionToPreview', () => {
    const preview: ImportQuestionPreview = {
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield',
      points: 4,
      options: ['arthur', 'captain america'],
      matchTargets: ['shield', 'excalibur'],
      scoringMode: 'one_off',
    };

    const question = questionFromPreview('q1', preview);
    expect(question.scoringMode).toBe('one_off');

    const saved = questionToPreview(question);
    expect(saved.scoringMode).toBe('one_off');
  });

  it('keeps a saved match question’s target order when its right-hand items are unchanged, even if re-paired', () => {
    const loaded = questionFromPreview('q1', {
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield|hammer',
      points: 3,
      options: ['arthur', 'captain america', 'thor'],
      matchTargets: ['hammer', 'excalibur', 'shield'],
    });

    const saved = questionToPreview({
      ...loaded,
      matchPairs: [
        { left: 'arthur', right: 'excalibur' },
        { left: 'captain america', right: 'hammer' },
        { left: 'thor', right: 'shield' },
      ],
    });

    expect(saved.matchTargets).toEqual(['hammer', 'excalibur', 'shield']);
    expect(saved.answer).toBe('excalibur|hammer|shield');
  });

  it('omits notes/mediaUrl/answerMediaUrl when left blank', () => {
    const question = makeQuestion('q1');
    question.prompt = 'Largest planet?';
    question.type = 'free_text';
    question.correctText = 'Jupiter';

    const preview = questionToPreview(question);

    expect(preview).not.toHaveProperty('notes');
    expect(preview).not.toHaveProperty('mediaUrl');
    expect(preview).not.toHaveProperty('answerMediaUrl');
    expect(preview).not.toHaveProperty('options');
  });
});

describe('changeQuestionType', () => {
  function freeTextQuestion(answer: string) {
    return {
      ...makeQuestion('q1'),
      type: 'free_text' as const,
      prompt: 'How many bones?',
      correctText: answer,
    };
  }

  it('keeps the prompt and a numeric answer when switching Free text to Number', () => {
    const switched = changeQuestionType(freeTextQuestion('206'), 'number');

    expect(switched.type).toBe('number');
    expect(switched.prompt).toBe('How many bones?');
    expect(switched.correctText).toBe('206');
  });

  it('clears an answer that is not a number when switching to Number', () => {
    const switched = changeQuestionType(
      freeTextQuestion('about 200'),
      'number',
    );

    expect(switched.prompt).toBe('How many bones?');
    expect(switched.correctText).toBe('');
  });

  it('clears an answer that is not a number when switching to Closest guess', () => {
    const switched = changeQuestionType(
      freeTextQuestion('Paris'),
      'closest_guess',
    );

    expect(switched.type).toBe('closest_guess');
    expect(switched.prompt).toBe('How many bones?');
    expect(switched.correctText).toBe('');
  });

  it('keeps a numeric answer when switching Free text to Closest guess', () => {
    const switched = changeQuestionType(
      freeTextQuestion('206'),
      'closest_guess',
    );

    expect(switched.correctText).toBe('206');
  });

  it('keeps a numeric answer when switching between Number and Closest guess and back', () => {
    const toClosest = changeQuestionType(
      { ...freeTextQuestion('206'), type: 'number' },
      'closest_guess',
    );
    const backToNumber = changeQuestionType(toClosest, 'number');

    expect(toClosest.correctText).toBe('206');
    expect(backToNumber.correctText).toBe('206');
  });

  it.each(['free_text', 'multiple_choice', 'sort', 'match'] as const)(
    'leaves the answer alone when switching to %s',
    (type) => {
      const switched = changeQuestionType(
        { ...freeTextQuestion('about 200'), type: 'number' },
        type,
      );

      expect(switched.correctText).toBe('about 200');
    },
  );

  it('does not mutate the question it was given', () => {
    const original = freeTextQuestion('about 200');

    changeQuestionType(original, 'number');

    expect(original.type).toBe('free_text');
    expect(original.correctText).toBe('about 200');
  });
});

describe('questionToPreview after a type change', () => {
  function staleQuestion(type: ImportQuestionPreview['type']) {
    const question = makeQuestion('q1');
    question.prompt = 'Anything?';
    question.options = [
      { text: 'Paris', isCorrect: true },
      { text: 'Rome', isCorrect: false },
    ];
    question.sortItems = ['a', 'b'];
    question.matchPairs = [makeMatchPair('x', '1'), makeMatchPair('y', '2')];
    question.correctText = '42';
    question.type = type;
    return questionToPreview(question);
  }

  it.each(['free_text', 'closest_guess'] as const)(
    'drops options and pairs, keeping the typed answer, for %s',
    (type) => {
      const preview = staleQuestion(type);

      expect(preview).not.toHaveProperty('options');
      expect(preview).not.toHaveProperty('matchTargets');
      expect(preview).not.toHaveProperty('scoringMode');
      expect(preview.answer).toBe('42');
    },
  );

  it('keeps only the multiple choice fields for multiple_choice', () => {
    const preview = staleQuestion('multiple_choice');

    expect(preview.options).toEqual(['Paris', 'Rome']);
    expect(preview.answer).toBe('Paris');
    expect(preview).not.toHaveProperty('matchTargets');
  });

  it('keeps only the sort fields for sort', () => {
    const preview = staleQuestion('sort');

    expect([...(preview.options ?? [])].sort()).toEqual(['a', 'b']);
    expect(preview.answer).toBe('a|b');
    expect(preview).not.toHaveProperty('matchTargets');
  });

  it('keeps only the pairing fields for match', () => {
    const preview = staleQuestion('match');

    expect(preview.options).toEqual(['x', 'y']);
    expect(preview.answer).toBe('1|2');
  });
});

describe('roundFromPreview', () => {
  it('assigns a generated id to every question via the id factory', () => {
    const round: ImportRoundPreview = {
      title: 'History',
      breakAfter: true,
      questions: [
        { type: 'free_text', prompt: 'Q1', answer: 'A1', points: 1 },
        { type: 'free_text', prompt: 'Q2', answer: 'A2', points: 1 },
      ],
    };

    const editorRound = roundFromPreview(
      'r1',
      round,
      (index) => `r1-q${index}`,
    );

    expect(editorRound.questions.map((question) => question.id)).toEqual([
      'r1-q0',
      'r1-q1',
    ]);
    expect(editorRound.title).toBe('History');
    expect(editorRound.breakAfter).toBe(true);
  });
});

describe('toSaveRequest', () => {
  it('trims the quiz/round titles and converts every question', () => {
    const round = makeRound('r1', ' History ');
    round.questions = [
      {
        ...makeQuestion('q1'),
        type: 'free_text',
        prompt: 'Largest planet?',
        correctText: 'Jupiter',
      },
    ];

    const request = toSaveRequest(' Trivia Night ', [round], 'quickfire');

    expect(request).toEqual({
      title: 'Trivia Night',
      mode: 'quickfire',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 1,
            },
          ],
        },
      ],
    });
  });

  it('forces breakAfter true on the last round even when unset, leaving earlier rounds as authored', () => {
    const first = makeRound('r1', 'Round 1');
    first.breakAfter = false;
    first.questions = [
      { ...makeQuestion('q1'), type: 'free_text', correctText: 'A' },
    ];
    const last = makeRound('r2', 'Round 2');
    last.breakAfter = false;
    last.questions = [
      { ...makeQuestion('q2'), type: 'free_text', correctText: 'B' },
    ];

    const request = toSaveRequest('Trivia Night', [first, last], 'pub');

    expect(request.rounds[0].breakAfter).toBe(false);
    expect(request.rounds[1].breakAfter).toBe(true);
  });
});

describe('mergeRoundsFromPreview', () => {
  it('appends a preview round with a new title as a brand-new round', () => {
    const current = [makeRound('r1', 'History')];
    current[0].questions = [
      { ...makeQuestion('q1'), type: 'free_text', correctText: 'A' },
    ];
    const preview: ImportRoundPreview[] = [
      {
        title: 'Geography',
        breakAfter: true,
        questions: [
          { type: 'free_text', prompt: 'Q2', answer: 'B', points: 1 },
        ],
      },
    ];
    let idCount = 0;
    const makeId = () => `id${idCount++}`;

    const merged = mergeRoundsFromPreview(current, preview, makeId);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(current[0]);
    expect(merged[1].title).toBe('Geography');
    expect(merged[1].questions).toHaveLength(1);
    expect(merged[1].questions[0].prompt).toBe('Q2');
  });

  it('appends questions onto an existing round matched by title, ignoring case and whitespace', () => {
    const current = [makeRound('r1', ' History ')];
    current[0].breakAfter = true;
    current[0].questions = [
      { ...makeQuestion('q1'), type: 'free_text', correctText: 'A' },
    ];
    const preview: ImportRoundPreview[] = [
      {
        title: 'history',
        breakAfter: false,
        notDoubled: true,
        questions: [
          { type: 'free_text', prompt: 'Q2', answer: 'B', points: 2 },
        ],
      },
    ];

    const merged = mergeRoundsFromPreview(current, preview, () =>
      crypto.randomUUID(),
    );

    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe(' History ');
    // Matching round keeps its own settings — the preview's breakAfter and not-doubled mark are ignored.
    expect(merged[0].breakAfter).toBe(true);
    expect(merged[0].notDoubled).toBe(false);
    expect(merged[0].questions).toHaveLength(2);
    expect(merged[0].questions[1].prompt).toBe('Q2');
  });

  it('leaves the current rounds untouched given an empty preview', () => {
    const current = [makeRound('r1', 'History')];

    const merged = mergeRoundsFromPreview(current, [], () =>
      crypto.randomUUID(),
    );

    expect(merged).toEqual(current);
    expect(merged).not.toBe(current);
  });
});

describe('withSyncedQuestionIds', () => {
  it("backfills a new round's dbId, and the next save names that round", () => {
    const rounds = [makeRound('r1', 'History')];
    const freshRounds: ImportRoundPreview[] = [
      { roundId: 9, title: 'History', breakAfter: true, questions: [] },
    ];

    const synced = withSyncedQuestionIds(rounds, freshRounds);

    expect(toSaveRequest('Quiz', synced, 'pub').rounds[0].roundId).toBe(9);
  });

  it("carries a loaded round's id into the save, wherever the round moves", () => {
    const loaded = (roundId: number, title: string) =>
      roundFromPreview(
        title,
        { roundId, title, breakAfter: true, questions: [] },
        () => 'q',
      );

    const request = toSaveRequest(
      'Quiz',
      [loaded(2, 'Second'), loaded(1, 'First')],
      'pub',
    );

    expect(request.rounds.map((round) => round.roundId)).toEqual([2, 1]);
  });

  it('backfills dbId onto a question that had none, leaving every other field untouched', () => {
    const edited = {
      ...makeQuestion('q1'),
      type: 'free_text' as const,
      prompt: 'edited since saving',
      correctText: 'A',
    };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [edited] }];
    const freshRounds: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 42,
            type: 'free_text',
            prompt: 'edited since saving',
            answer: 'A',
            points: 1000,
          },
        ],
      },
    ];

    const synced = withSyncedQuestionIds(rounds, freshRounds);

    expect(synced[0].questions[0].dbId).toBe(42);
    expect(synced[0].questions[0].prompt).toBe('edited since saving');
    expect(synced[0].questions[0].id).toBe('q1');
  });

  it('leaves an already-known dbId alone even if the fresh round disagrees', () => {
    const question = {
      ...makeQuestion('q1'),
      dbId: 7,
      type: 'free_text' as const,
      correctText: 'A',
    };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [question] }];
    const freshRounds: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 999,
            type: 'free_text',
            prompt: '',
            answer: 'A',
            points: 1000,
          },
        ],
      },
    ];

    const synced = withSyncedQuestionIds(rounds, freshRounds);

    expect(synced[0].questions[0].dbId).toBe(7);
  });

  it('keeps the display order the server stored for a newly saved sort question, so the next save does not reshuffle it', () => {
    const sort = {
      ...makeQuestion('q1'),
      type: 'sort' as const,
      prompt: 'Order these',
      sortItems: ['a', 'b', 'c'],
    };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [sort] }];
    const freshRounds: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 42,
            type: 'sort',
            prompt: 'Order these',
            answer: 'a|b|c',
            options: ['c', 'a', 'b'],
            points: 1,
          },
        ],
      },
    ];

    const [saved] = withSyncedQuestionIds(rounds, freshRounds)[0].questions;

    expect(questionToPreview(saved).options).toEqual(['c', 'a', 'b']);
  });

  it('records the stored display order of a sort question on the question itself', () => {
    const sort = {
      ...makeQuestion('q1'),
      type: 'sort' as const,
      sortItems: ['a', 'b', 'c'],
    };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [sort] }];
    const fresh: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 42,
            type: 'sort',
            prompt: 'Order these',
            answer: 'a|b|c',
            options: ['c', 'a', 'b'],
            points: 1,
          },
        ],
      },
    ];

    const [saved] = withSyncedQuestionIds(rounds, fresh)[0].questions;

    expect(saved.savedDisplayOrder).toEqual(['c', 'a', 'b']);
  });

  it('leaves a question alone when the fresh one at its place is another question, or missing', () => {
    const known = {
      ...makeQuestion('q1'),
      type: 'sort' as const,
      dbId: 7,
      sortItems: ['a', 'b'],
    };
    const unknown = { ...makeQuestion('q2'), type: 'free_text' as const };
    const unmatched = { ...makeQuestion('q3'), dbId: 8 };
    const rounds = [
      { ...makeRound('r1', 'History'), questions: [known, unknown, unmatched] },
    ];
    const other: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 999,
            type: 'sort',
            prompt: 'Order these',
            answer: 'a|b',
            options: ['b', 'a'],
            points: 1,
          },
        ],
      },
    ];

    const [first, second, third] = withSyncedQuestionIds(rounds, other)[0]
      .questions;

    expect(first).toBe(known);
    expect(second).toBe(unknown);
    expect(third).toBe(unmatched);
  });

  it('keeps the stored right-hand order of a newly saved match question', () => {
    const match = {
      ...makeQuestion('q1'),
      type: 'match' as const,
      prompt: 'Pair these',
      matchPairs: [
        { left: 'x', right: '1' },
        { left: 'y', right: '2' },
        { left: 'z', right: '3' },
      ],
    };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [match] }];
    const freshRounds: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [
          {
            questionId: 43,
            type: 'match',
            prompt: 'Pair these',
            answer: '1|2|3',
            options: ['x', 'y', 'z'],
            matchTargets: ['3', '1', '2'],
            points: 1,
          },
        ],
      },
    ];

    const [saved] = withSyncedQuestionIds(rounds, freshRounds)[0].questions;

    expect(questionToPreview(saved).matchTargets).toEqual(['3', '1', '2']);
  });

  it('is a no-op when there is no matching fresh round (e.g. a round added locally after the last save)', () => {
    const question = { ...makeQuestion('q1'), type: 'free_text' as const };
    const rounds = [{ ...makeRound('r1', 'New round'), questions: [question] }];

    const synced = withSyncedQuestionIds(rounds, []);

    expect(synced).toEqual(rounds);
  });
});

describe('moveQuestionToRound', () => {
  const q1 = makeQuestion('q1');
  const q2 = makeQuestion('q2');
  const q3 = makeQuestion('q3');
  const rounds = [
    { ...makeRound('r1', 'One'), questions: [q1, q2] },
    { ...makeRound('r2', 'Two'), questions: [q3] },
  ];

  it('takes the question out of its round and appends it to the target round', () => {
    const moved = moveQuestionToRound(rounds, 'q1', 'r2');

    expect(moved[0].questions).toEqual([q2]);
    expect(moved[1].questions).toEqual([q3, q1]);
  });

  it('leaves the original rounds untouched', () => {
    moveQuestionToRound(rounds, 'q1', 'r2');

    expect(rounds[0].questions).toEqual([q1, q2]);
    expect(rounds[1].questions).toEqual([q3]);
  });

  it('is a no-op for an unknown question or target round, or the same round', () => {
    expect(moveQuestionToRound(rounds, 'nope', 'r2')).toBe(rounds);
    expect(moveQuestionToRound(rounds, 'q1', 'nope')).toBe(rounds);
    expect(moveQuestionToRound(rounds, 'q1', 'r1')).toBe(rounds);
  });
});

describe('describeEditorRounds', () => {
  const round = {
    ...makeRound('r', 'Round'),
    questions: [
      { ...makeQuestion('q1'), dbId: 11 },
      { ...makeQuestion('q2'), dbId: 12 },
      { ...makeQuestion('q3'), dbId: 13 },
      makeQuestion('q4'),
    ],
  };
  const rounds = [round, round, round];
  const frontier = (
    overrides: Partial<LiveEditFrontier> = {},
  ): LiveEditFrontier => ({
    openedQuestionIds: [11, 12],
    currentRoundIndex: 1,
    hasCurrentBlockStartedLocking: false,
    ...overrides,
  });
  const pinnedCounts = (liveEdit: LiveEditFrontier | undefined) =>
    describeEditorRounds(rounds, liveEdit)?.map(
      (described) => described.pinnedQuestionCount,
    );

  it('describes nothing when no session is live', () => {
    expect(describeEditorRounds(rounds, undefined)).toBeUndefined();
  });

  it('pins every question before the current round, the opened ones in it, and nothing after', () => {
    expect(pinnedCounts(frontier())).toEqual([4, 2, 0]);
  });

  it('pins nothing in a current round where nothing has opened', () => {
    expect(pinnedCounts(frontier({ openedQuestionIds: [] }))).toEqual([
      4, 0, 0,
    ]);
  });

  it('pins every question in the current round once its block has started locking', () => {
    expect(
      pinnedCounts(frontier({ hasCurrentBlockStartedLocking: true })),
    ).toEqual([4, 4, 0]);
  });
});

describe('round edits', () => {
  const rounds = [makeRound('a', 'One'), makeRound('b', 'Two'), makeRound('c')];
  const ids = (list: { id: string }[]) => list.map((round) => round.id);

  it('adds a round at the end named after its position', () => {
    const result = addRound(rounds, 'd');

    expect(result.map((round) => round.title)).toEqual([
      'One',
      'Two',
      '',
      'Round 4',
    ]);
    expect(result[3].id).toBe('d');
    expect(rounds).toHaveLength(3);
  });

  it('updates only the round with the given id', () => {
    const result = updateRound(rounds, 'b', {
      title: 'Renamed',
      breakAfter: true,
    });

    expect(result[1]).toMatchObject({
      id: 'b',
      title: 'Renamed',
      breakAfter: true,
    });
    expect(result[0]).toBe(rounds[0]);
    expect(rounds[1].title).toBe('Two');
  });

  it('deletes the round with the given id', () => {
    expect(ids(deleteRound(rounds, 'b'))).toEqual(['a', 'c']);
    expect(rounds).toHaveLength(3);
  });

  it('moves a round up and down one place', () => {
    expect(ids(moveRound(rounds, 'b', -1))).toEqual(['b', 'a', 'c']);
    expect(ids(moveRound(rounds, 'b', 1))).toEqual(['a', 'c', 'b']);
    expect(ids(rounds)).toEqual(['a', 'b', 'c']);
  });

  it('returns the same rounds when moving past either end', () => {
    expect(moveRound(rounds, 'a', -1)).toBe(rounds);
    expect(moveRound(rounds, 'c', 1)).toBe(rounds);
  });

  it('returns the same rounds when the id is unknown', () => {
    expect(moveRound(rounds, 'zzz', 1)).toBe(rounds);
  });
});

describe('moveTargetRounds', () => {
  const rounds = [
    makeRound('a', 'One'),
    makeRound('b', '  '),
    makeRound('c', 'Three'),
  ];
  const described = (canTake: boolean): RoundEditingDescription => ({
    isReached: false,
    structureEditing: canTake ? 'free' : 'frozen',
    pinnedQuestionCount: 0,
    canTakeMovedQuestion: canTake,
    lockReason: null,
  });

  it('offers every other round when nothing is live', () => {
    expect(moveTargetRounds(rounds, 0, undefined)).toEqual([
      { id: 'b', label: '2. Untitled round' },
      { id: 'c', label: '3. Three' },
    ]);
  });

  it('labels a blank-titled round "Untitled round" with its number', () => {
    const labels = moveTargetRounds(rounds, 0, undefined).map(
      (target) => target.label,
    );

    expect(labels[0]).toBe('2. Untitled round');
  });

  it('leaves out the round itself', () => {
    expect(
      moveTargetRounds(rounds, 2, undefined).map((target) => target.id),
    ).toEqual(['a', 'b']);
  });

  it('leaves out rounds that cannot take a moved question', () => {
    const result = moveTargetRounds(rounds, 0, [
      described(true),
      described(false),
      described(true),
    ]);

    expect(result.map((target) => target.id)).toEqual(['c']);
  });
});

describe('structureNoteFor', () => {
  const base: RoundEditingDescription = {
    isReached: false,
    structureEditing: 'free',
    pinnedQuestionCount: 0,
    canTakeMovedQuestion: true,
    lockReason: null,
  };

  it('has no note for a free round', () => {
    expect(structureNoteFor(base)).toBeUndefined();
  });

  it('has no note when nothing is pinned yet', () => {
    expect(
      structureNoteFor({ ...base, structureEditing: 'after-opened' }),
    ).toBeUndefined();
  });

  it('explains pinned opened questions', () => {
    expect(
      structureNoteFor({
        ...base,
        structureEditing: 'after-opened',
        pinnedQuestionCount: 2,
      }),
    ).toBe(
      'The opened questions stay at the start of this round. The questions after them can still be added, reordered, deleted or moved to a later round.',
    );
  });

  it('explains a block that has started locking', () => {
    expect(
      structureNoteFor({
        ...base,
        structureEditing: 'frozen',
        lockReason: 'block-locking',
      }),
    ).toBe(
      "This round's block has started locking, so its questions can't be added, removed or reordered until the quiz moves on. Add new questions to a later round instead.",
    );
  });

  it('explains a round a session has reached', () => {
    expect(
      structureNoteFor({
        ...base,
        structureEditing: 'frozen',
        lockReason: 'reached',
      }),
    ).toBe(
      "A live session has already reached this round, so its questions can't be added, removed or reordered.",
    );
  });
});

describe('importOutcome', () => {
  const ids = () => {
    let next = 0;
    return () => `id-${next++}`;
  };
  const previewQuestion = (prompt: string): ImportQuestionPreview => ({
    type: 'free_text',
    prompt,
    points: 1,
    answer: 'a',
  });
  const previewRound = (
    title: string,
    prompts: string[],
  ): ImportRoundPreview => ({
    title,
    breakAfter: false,
    questions: prompts.map(previewQuestion),
  });
  const preview = (
    rounds: ImportRoundPreview[],
    overrides: Partial<ImportPreview> = {},
  ): ImportPreview => ({
    quizTitle: 'From file',
    rounds,
    issues: [],
    isImportable: true,
    ...overrides,
  });
  const input = (overrides: Partial<Parameters<typeof importOutcome>[0]>) => ({
    rounds: [] as ReturnType<typeof makeRound>[],
    title: '',
    preview: preview([previewRound('A', ['q1'])]),
    shouldAdd: false,
    makeId: ids(),
    ...overrides,
  });

  it('replaces the current rounds with the preview rounds', () => {
    const outcome = importOutcome(
      input({
        rounds: [makeRound('old', 'Old')],
        preview: preview([
          previewRound('A', ['q1']),
          previewRound('B', ['q2']),
        ]),
      }),
    );

    expect(outcome.rounds.map((round) => round.title)).toEqual(['A', 'B']);
  });

  it('adds a preview round with a new title after the current rounds', () => {
    const outcome = importOutcome(
      input({
        rounds: [makeRound('old', 'Old')],
        shouldAdd: true,
      }),
    );

    expect(outcome.rounds.map((round) => round.title)).toEqual(['Old', 'A']);
  });

  it('merges into a current round with the same title when adding', () => {
    const existing = {
      ...makeRound('old', ' a '),
      questions: [makeQuestion('q0')],
    };
    const outcome = importOutcome(
      input({
        rounds: [existing],
        shouldAdd: true,
        preview: preview([previewRound('A', ['q1', 'q2'])]),
      }),
    );

    expect(outcome.rounds).toHaveLength(1);
    expect(outcome.rounds[0].questions).toHaveLength(3);
  });

  it('keeps the current title when there is one', () => {
    expect(importOutcome(input({ title: 'Mine' })).title).toBe('Mine');
  });

  it('takes the preview title when the current title is blank', () => {
    expect(importOutcome(input({ title: '  ' })).title).toBe('From file');
  });

  it('summarises a replace with singular wording', () => {
    expect(importOutcome(input({})).result).toEqual({
      kind: 'summary',
      message: 'Imported 1 round and 1 question — review and edit below.',
    });
  });

  it('summarises a replace with plural wording', () => {
    const outcome = importOutcome(
      input({
        preview: preview([
          previewRound('A', ['q1', 'q2']),
          previewRound('B', []),
        ]),
      }),
    );

    expect(outcome.result).toEqual({
      kind: 'summary',
      message: 'Imported 2 rounds and 2 questions — review and edit below.',
    });
  });

  it('summarises an add with singular wording', () => {
    expect(importOutcome(input({ shouldAdd: true })).result).toEqual({
      kind: 'summary',
      message:
        'Added 1 question from 1 round to the quiz — review and edit below.',
    });
  });

  it('summarises an add with plural wording', () => {
    const outcome = importOutcome(
      input({
        shouldAdd: true,
        preview: preview([
          previewRound('A', ['q1', 'q2']),
          previewRound('B', []),
        ]),
      }),
    );

    expect(outcome.result).toEqual({
      kind: 'summary',
      message:
        'Added 2 questions from 2 rounds to the quiz — review and edit below.',
    });
  });

  it('lists each issue by row and field instead of a summary', () => {
    const outcome = importOutcome(
      input({
        preview: preview([previewRound('A', ['q1'])], {
          issues: [
            { rowNumber: 2, field: 'answer', message: 'missing' },
            { rowNumber: 5, field: 'points', message: 'bad' },
          ],
        }),
      }),
    );

    expect(outcome.result).toEqual({
      kind: 'issues',
      message:
        'Imported with 2 issue(s) to fix before saving — row 2 (answer): missing; row 5 (points): bad',
    });
  });
});

describe('csvImportTitle', () => {
  it('returns the current title when there is one', () => {
    expect(csvImportTitle('  Mine ', 'quiz.csv')).toBe('Mine');
  });

  it('returns the file name without .csv when the title is blank', () => {
    expect(csvImportTitle('  ', 'Pub Night.CSV')).toBe('Pub Night');
  });
});

describe('titleAfterImport', () => {
  it('keeps a title typed while the import was in flight', () => {
    expect(titleAfterImport('Typed meanwhile', 'From sheet')).toBe(
      'Typed meanwhile',
    );
  });

  it('takes the import title when the current title is blank', () => {
    expect(titleAfterImport('   ', 'From sheet')).toBe('From sheet');
  });
});

describe('grading settings round-trip through the editor, per question type', () => {
  const stored: Pick<ImportQuestionPreview, 'scoringMode' | 'margin'> = {
    scoringMode: 'one_off',
    margin: { value: 2.5, unit: 'absolute' },
  };

  function previewOf(type: QuestionType): ImportQuestionPreview {
    const base = { type, prompt: 'Q?', points: 1 };
    if (type === 'match') {
      return {
        ...base,
        answer: 'b|a',
        options: ['x', 'y'],
        matchTargets: ['a', 'b'],
        ...stored,
      };
    }
    return { ...base, answer: '7', ...stored };
  }

  it.each(Object.keys(QUESTION_KINDS) as QuestionType[])(
    'keeps exactly the %s type settings from preview to editor and back',
    (type) => {
      const listed = QUESTION_KINDS[type].gradingSettings;

      const saved = questionToPreview(
        questionFromPreview('q1', previewOf(type)),
      );

      expect('scoringMode' in saved).toBe(listed.includes('scoringMode'));
      expect('margin' in saved).toBe(listed.includes('margin'));
      if (listed.includes('scoringMode')) {
        expect(saved.scoringMode).toBe('one_off');
      }
      if (listed.includes('margin')) {
        expect(saved.margin).toEqual({ value: 2.5, unit: 'absolute' });
      }
    },
  );

  it('still saves an unreadable margin as not-a-number', () => {
    const question = {
      ...questionFromPreview('q1', previewOf('number')),
      marginValue: 'abc',
    };

    expect(questionToPreview(question).margin?.value).toBeNaN();
  });
});

describe('blank editor building blocks', () => {
  it('makes an option that is blank and not marked correct', () => {
    expect(makeOption()).toStrictEqual({ text: '', isCorrect: false });
    expect(makeOption('Paris')).toStrictEqual({
      text: 'Paris',
      isCorrect: false,
    });
  });

  it('makes a blank match pair', () => {
    expect(makeMatchPair()).toStrictEqual({ left: '', right: '' });
    expect(makeMatchPair('a', 'b')).toStrictEqual({ left: 'a', right: 'b' });
  });
});

describe('patchQuestion', () => {
  const number = {
    ...makeQuestion('q1'),
    type: 'number' as const,
    correctText: 'about 200',
  };

  it('clears a non-numeric answer when the patch moves the type to Number', () => {
    const patched = patchQuestion(
      { ...number, type: 'free_text' },
      { type: 'number' },
    );

    expect(patched.type).toBe('number');
    expect(patched.correctText).toBe('');
  });

  it('leaves the answer alone when the patch repeats the current type', () => {
    expect(patchQuestion(number, { type: 'number' }).correctText).toBe(
      'about 200',
    );
  });

  it('leaves the answer alone when the patch carries no type', () => {
    const patched = patchQuestion(number, { prompt: 'New prompt' });

    expect(patched.prompt).toBe('New prompt');
    expect(patched.correctText).toBe('about 200');
  });

  it('lets the rest of the patch land on top of the retyped question', () => {
    const patched = patchQuestion(
      { ...number, type: 'free_text' },
      { type: 'number', correctText: '7' },
    );

    expect(patched.correctText).toBe('7');
  });
});

describe('a loaded question that has no stored answer shape of another kind', () => {
  const free: ImportQuestionPreview = {
    type: 'free_text',
    prompt: 'Q?',
    answer: 'A',
    points: 1,
  };

  it('starts with the persisted id only when the preview carries one', () => {
    expect(questionFromPreview('q1', free)).not.toHaveProperty('dbId');
    expect(questionFromPreview('q1', { ...free, questionId: 9 }).dbId).toBe(9);
  });

  it('keeps two blank options, sort items and match pairs ready to switch type', () => {
    const question = questionFromPreview('q1', free);

    expect(question.options).toStrictEqual([
      { text: '', isCorrect: false },
      { text: '', isCorrect: false },
    ]);
    expect(question.sortItems).toStrictEqual(['', '']);
    expect(question.matchPairs).toStrictEqual([
      { left: '', right: '' },
      { left: '', right: '' },
    ]);
  });

  it('keeps the blank sort items when a sort question stores no answer', () => {
    const question = questionFromPreview('q1', {
      ...free,
      type: 'sort',
      answer: '',
    });

    expect(question.sortItems).toStrictEqual(['', '']);
  });

  it('keeps the blank pairs when a match question stores no options', () => {
    const question = questionFromPreview('q1', {
      ...free,
      type: 'match',
      answer: '',
    });

    expect(question.matchPairs).toStrictEqual([
      { left: '', right: '' },
      { left: '', right: '' },
    ]);
  });

  it('leaves a match pair’s right side blank when the answer has fewer items than options', () => {
    const question = questionFromPreview('q1', {
      ...free,
      type: 'match',
      answer: 'shield',
      options: ['arthur', 'captain america'],
      matchTargets: ['shield'],
    });

    expect(question.matchPairs).toStrictEqual([
      { left: 'arthur', right: 'shield' },
      { left: 'captain america', right: '' },
    ]);
  });

  it('loads a multiple choice question with no stored options as no options', () => {
    const question = questionFromPreview('q1', {
      ...free,
      type: 'multiple_choice',
    });

    expect(question.options).toStrictEqual([]);
  });
});

describe('saving answers', () => {
  it('trims a typed answer', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'free_text' as const,
      correctText: '  Jupiter ',
    };

    expect(questionToPreview(question).answer).toBe('Jupiter');
  });

  it('saves a blank answer when no multiple choice option is marked correct', () => {
    const question = {
      ...makeQuestion('q1'),
      options: [makeOption('Paris'), makeOption('Rome')],
    };

    expect(questionToPreview(question).answer).toBe('');
  });

  it('trims match pairs and drops any pair missing a side', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'match' as const,
      matchPairs: [
        makeMatchPair(' arthur ', ' excalibur '),
        makeMatchPair('thor', ''),
        makeMatchPair('', 'hammer'),
        makeMatchPair('  ', '  '),
      ],
    };

    const saved = questionToPreview(question);

    expect(saved.options).toStrictEqual(['arthur']);
    expect(saved.answer).toBe('excalibur');
    expect(saved.matchTargets).toStrictEqual(['excalibur']);
  });

  it('gives a new sort question a shuffled display order', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const question = {
      ...makeQuestion('q1'),
      type: 'sort' as const,
      sortItems: ['a', 'b', 'c', 'd'],
    };

    const saved = questionToPreview(question);
    random.mockRestore();

    expect(saved.answer).toBe('a|b|c|d');
    expect(saved.options).toStrictEqual(['a', 'd', 'b', 'c']);
  });

  it('reshuffles when the saved display order has more items than the question', () => {
    const question = {
      ...makeQuestion('q1'),
      type: 'sort' as const,
      sortItems: ['a', 'b'],
      savedDisplayOrder: ['a', 'b', 'c'],
    };

    expect([...(questionToPreview(question).options ?? [])].sort()).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('questionToPreview optional fields', () => {
  const free = {
    ...makeQuestion('q1'),
    type: 'free_text' as const,
    correctText: 'A',
  };

  it('trims notes and both media links', () => {
    const saved = questionToPreview({
      ...free,
      notes: ' hint ',
      mediaUrl: ' https://example.com/a.jpg ',
      answerMediaUrl: ' https://example.com/b.jpg ',
    });

    expect(saved).toMatchObject({
      notes: 'hint',
      mediaUrl: 'https://example.com/a.jpg',
      answerMediaUrl: 'https://example.com/b.jpg',
    });
  });

  it('drops notes and media links that are only whitespace', () => {
    const saved = questionToPreview({
      ...free,
      notes: '  ',
      mediaUrl: '  ',
      answerMediaUrl: '  ',
    });

    expect(saved).not.toHaveProperty('notes');
    expect(saved).not.toHaveProperty('mediaUrl');
    expect(saved).not.toHaveProperty('answerMediaUrl');
  });

  it('carries the persisted id only when the draft has one', () => {
    expect(questionToPreview(free)).not.toHaveProperty('questionId');
    expect(questionToPreview({ ...free, dbId: 5 }).questionId).toBe(5);
  });
});

describe('round settings in the editor draft', () => {
  const bare: ImportRoundPreview = {
    title: 'R',
    breakAfter: false,
    questions: [],
  };

  it('defaults the round settings a preview leaves out', () => {
    expect(roundFromPreview('r1', bare, () => 'q')).toStrictEqual({
      id: 'r1',
      title: 'R',
      breakAfter: false,
      category: '',
      author: '',
      note: '',
      showNoteOnScreen: false,
      notDoubled: false,
      speedRound: false,
      questions: [],
    });
  });

  it('carries the round settings a preview has', () => {
    const round = roundFromPreview(
      'r1',
      {
        ...bare,
        category: 'History',
        author: 'Sam',
        note: 'Say hi',
        showNoteOnScreen: true,
        notDoubled: true,
        speedRound: true,
      },
      () => 'q',
    );

    expect(round).toMatchObject({
      category: 'History',
      author: 'Sam',
      note: 'Say hi',
      showNoteOnScreen: true,
      notDoubled: true,
      speedRound: true,
    });
  });

  it('matches an existing round by title ignoring surrounding whitespace on the imported title', () => {
    const current = [makeRound('r1', 'History')];

    const merged = mergeRoundsFromPreview(
      current,
      [{ ...bare, title: '  history  ' }],
      () => 'x',
    );

    expect(merged).toHaveLength(1);
  });

  it('strips only a trailing .csv from the file name', () => {
    expect(csvImportTitle('', 'my.csv.notes.csv')).toBe('my.csv.notes');
  });

  it('saves the round settings trimmed, and leaves out blank ones', () => {
    const settled: EditorRound = {
      ...makeRound('r1', 'R'),
      category: ' History ',
      author: ' Sam ',
      note: ' Say hi ',
      showNoteOnScreen: true,
      notDoubled: true,
    };
    const blank: EditorRound = {
      ...makeRound('r2', 'S'),
      category: '  ',
      author: '  ',
      note: '  ',
      showNoteOnScreen: true,
    };

    const [first, second] = toSaveRequest('T', [settled, blank], 'pub').rounds;

    expect(first).toStrictEqual({
      title: 'R',
      breakAfter: false,
      category: 'History',
      author: 'Sam',
      note: 'Say hi',
      showNoteOnScreen: true,
      notDoubled: true,
      questions: [],
    });
    expect(second).toStrictEqual({
      title: 'S',
      breakAfter: true,
      questions: [],
    });
  });

  it('saves the speed round mark in a pub quiz only', () => {
    const round: EditorRound = { ...makeRound('r1', 'R'), speedRound: true };

    expect(toSaveRequest('T', [round], 'pub').rounds[0].speedRound).toBe(true);
    expect(
      toSaveRequest('T', [round], 'quickfire').rounds[0],
    ).not.toHaveProperty('speedRound');
  });

  it('leaves the on-screen flag out of a saved note that is not shown', () => {
    const round: EditorRound = { ...makeRound('r1', 'R'), note: 'Say hi' };

    expect(toSaveRequest('T', [round], 'pub').rounds[0]).not.toHaveProperty(
      'showNoteOnScreen',
    );
  });
});

describe('draft edits that the earlier specs left open', () => {
  it('has no structure note for a free round even when questions are pinned', () => {
    expect(
      structureNoteFor({
        isReached: false,
        structureEditing: 'free',
        pinnedQuestionCount: 3,
        canTakeMovedQuestion: true,
        lockReason: null,
      }),
    ).toBeUndefined();
  });

  it('moves the question asked for, not the first one in its round', () => {
    const q1 = makeQuestion('q1');
    const q2 = makeQuestion('q2');
    const rounds = [
      { ...makeRound('r1', 'One'), questions: [q1, q2] },
      makeRound('r2', 'Two'),
    ];

    const moved = moveQuestionToRound(rounds, 'q2', 'r2');

    expect(moved[0].questions).toEqual([q1]);
    expect(moved[1].questions).toEqual([q2]);
  });

  it('keeps a new question without a dbId when the reload has no id for it', () => {
    const question = { ...makeQuestion('q1'), type: 'free_text' as const };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [question] }];
    const fresh: ImportRoundPreview[] = [
      {
        title: 'History',
        breakAfter: true,
        questions: [{ type: 'free_text', prompt: '', answer: 'A', points: 1 }],
      },
    ];

    expect(withSyncedQuestionIds(rounds, fresh)[0].questions[0]).toStrictEqual(
      question,
    );
  });

  it('keeps a question the reload has no counterpart for', () => {
    const question = { ...makeQuestion('q1'), type: 'free_text' as const };
    const rounds = [{ ...makeRound('r1', 'History'), questions: [question] }];

    const synced = withSyncedQuestionIds(rounds, [
      { title: 'History', breakAfter: true, questions: [] },
    ]);

    expect(synced[0].questions[0]).toStrictEqual(question);
  });
});

describe('questionToPreview, notes at reveal', () => {
  const draft = (notes: string, showNotesAtReveal: boolean) => ({
    ...makeQuestion('q'),
    prompt: 'Q?',
    notes,
    showNotesAtReveal,
  });

  it('carries the setting when ticked', () => {
    expect(questionToPreview(draft('The story', true)).showNotesAtReveal).toBe(
      true,
    );
  });

  it('leaves it out when off, or when the notes were blanked after ticking', () => {
    expect(questionToPreview(draft('The story', false))).not.toHaveProperty(
      'showNotesAtReveal',
    );
    expect(questionToPreview(draft('  ', true))).not.toHaveProperty(
      'showNotesAtReveal',
    );
  });

  it('loads the setting back', () => {
    expect(
      questionFromPreview('q', questionToPreview(draft('The story', true)))
        .showNotesAtReveal,
    ).toBe(true);
  });
});
