import type { EntityManager } from '@mikro-orm/postgresql';
import { DEFAULT_MARGIN, type ImportRoundPreview } from '@campus-pubquiz/types';
import { Question } from '@/db/entities/question.entity';
import { Quiz } from '@/db/entities/quiz.entity';
import { Round } from '@/db/entities/round.entity';
import { QuestionRepository } from '@/db/repositories/question.repository';
import { QuizRepository } from '@/db/repositories/quiz.repository';
import { RoundRepository } from '@/db/repositories/round.repository';
import {
  QuizDraftInvalidError,
  QuizNotFoundError,
  QuizService,
  QuizStaleSaveError,
} from '@/quiz/quiz.service';
import {
  advanceClockBy,
  freezeClockAt,
  restoreClock,
} from '@/game/__tests__/real-store-test-utils';
import { useTestDatabase } from '@/test-db/test-database';

const FROZEN_NOW = '2024-01-01T00:00:00.000Z';
const CLOCK_STEP_MS = 1_000;

describe('QuizService (Postgres integration)', () => {
  const db = useTestDatabase();
  let em: EntityManager;
  let quizService: QuizService;

  beforeEach(() => {
    em = db.orm.em.fork();
    quizService = new QuizService(
      em.getRepository<Quiz, QuizRepository>(Quiz),
      em.getRepository<Round, RoundRepository>(Round),
      em.getRepository<Question, QuestionRepository>(Question),
    );
  });

  afterEach(() => {
    restoreClock();
  });

  function findQuestionsInOrder(): Promise<Question[]> {
    return em.find(Question, {}, { orderBy: { orderIndex: 'asc' } });
  }

  async function insertQuiz(title: string): Promise<Quiz> {
    const quiz = em.create(Quiz, { title });
    await em.flush();
    return quiz;
  }

  async function insertRound(
    quiz: Quiz,
    title: string,
    orderIndex: number,
    breakAfter = false,
    note?: string,
  ): Promise<Round> {
    const round = em.create(Round, {
      quiz,
      title,
      orderIndex,
      breakAfter,
      note,
    });
    await em.flush();
    return round;
  }

  async function insertQuestion(
    round: Round,
    prompt: string,
    orderIndex: number,
    payload: { options?: string[]; answer?: string; notes?: string } = {},
  ): Promise<Question> {
    const { answer, notes, ...restPayload } = payload;
    const question = em.create(Question, {
      round,
      orderIndex,
      type: payload.options ? 'multiple_choice' : 'free_text',
      prompt,
      answer: answer || 'unknown',
      payload: restPayload,
      points: 1,
      notes,
    });
    await em.flush();
    return question;
  }

  it('lists every quiz with its id, title, and empty rounds when it has none', async () => {
    const quizA = await insertQuiz('Campus Pub Quiz Night');
    const quizB = await insertQuiz('Imported Quiz');

    const quizzes = await quizService.list();

    expect(quizzes).toHaveLength(2);
    expect(quizzes).toEqual(
      expect.arrayContaining([
        {
          id: quizA.id,
          title: 'Campus Pub Quiz Night',
          mode: 'pub',
          updatedAt: expect.any(String) as string,
          rounds: [],
        },
        {
          id: quizB.id,
          title: 'Imported Quiz',
          mode: 'pub',
          updatedAt: expect.any(String) as string,
          rounds: [],
        },
      ]),
    );
  });

  it("includes each quiz's rounds and questions in order", async () => {
    const quiz = await insertQuiz('Campus Pub Quiz Night');
    const round1 = await insertRound(quiz, 'Round 1', 0, true);
    await insertRound(quiz, 'Round 2', 1);
    const q1 = await insertQuestion(round1, 'Name a fruit', 0, {
      answer: 'Banana',
    });
    const q2 = await insertQuestion(round1, 'Name a vegetable', 1, {
      answer: 'Carrot',
    });

    const [listed] = await quizService.list();

    expect(listed.rounds).toEqual([
      {
        title: 'Round 1',
        breakAfter: true,
        breakNumber: 1,
        isFinalBreak: false,
        questions: [
          {
            id: q1.id,
            type: 'free_text',
            prompt: 'Name a fruit',
            answer: 'Banana',
          },
          {
            id: q2.id,
            type: 'free_text',
            prompt: 'Name a vegetable',
            answer: 'Carrot',
          },
        ],
      },
      {
        title: 'Round 2',
        breakAfter: false,
        breakNumber: 2,
        isFinalBreak: true,
        questions: [],
      },
    ]);
  });

  it('gives category and author when set, and break fields only on block-ending rounds (the last round always ends a block)', async () => {
    const quiz = await insertQuiz('Campus Pub Quiz Night');
    const r1 = await insertRound(quiz, 'Round 1', 0);
    r1.category = 'Music';
    r1.author = 'Sam';
    await insertRound(quiz, 'Round 2', 1, true);
    await insertRound(quiz, 'Round 3', 2);
    await em.flush();

    const [listed] = await quizService.list();

    expect(listed.rounds[0]).toMatchObject({
      category: 'Music',
      author: 'Sam',
    });
    expect(listed.rounds[0]).not.toHaveProperty('breakNumber');
    expect(listed.rounds[0]).not.toHaveProperty('isFinalBreak');
    expect(listed.rounds[1]).not.toHaveProperty('category');
    expect(listed.rounds[1]).not.toHaveProperty('author');
    expect(listed.rounds[1]).toMatchObject({
      breakNumber: 1,
      isFinalBreak: false,
    });
    expect(listed.rounds[2]).toMatchObject({
      breakNumber: 2,
      isFinalBreak: true,
    });
  });

  it('numbers no break in a quickfire quiz, which has none, even with breakAfter set', async () => {
    const quiz = await insertQuiz('Campus Pub Quiz Night');
    quiz.mode = 'quickfire';
    await insertRound(quiz, 'Round 1', 0, true);
    await insertRound(quiz, 'Round 2', 1, true);
    await em.flush();

    const [listed] = await quizService.list();

    expect(listed.mode).toBe('quickfire');
    expect(listed.rounds[0]).not.toHaveProperty('breakNumber');
  });

  it("includes each question's options and correct answer", async () => {
    const quiz = await insertQuiz('Campus Pub Quiz Night');
    const round = await insertRound(quiz, 'Round 1', 0);
    const question = await insertQuestion(round, 'Capital of France?', 0, {
      options: ['Paris', 'London', 'Berlin'],
      answer: 'Paris',
    });

    const [listed] = await quizService.list();

    expect(listed.rounds[0].questions).toEqual([
      {
        id: question.id,
        type: 'multiple_choice',
        prompt: 'Capital of France?',
        options: ['Paris', 'London', 'Berlin'],
        answer: 'Paris',
      },
    ]);
  });

  it("includes each round's note and each question's notes without the settings written into them", async () => {
    const quiz = await insertQuiz('Campus Pub Quiz Night');
    const round = await insertRound(
      quiz,
      'Round 1',
      0,
      false,
      'Play the jingle.',
    );
    await insertQuestion(round, 'Band?', 0, {
      answer: 'ABBA',
      notes: 'Accept "Abba".\n{start: "1:00", margin: "5%"}',
    });
    await insertQuestion(round, 'Song?', 1, {
      answer: 'Waterloo',
      notes: '{start: "1:00"}',
    });

    const [listed] = await quizService.list();

    expect(listed.rounds[0].note).toBe('Play the jingle.');
    expect(listed.rounds[0].questions.map((q) => q.notes)).toEqual([
      'Accept "Abba".',
      undefined,
    ]);
  });

  it('returns an empty list when no quizzes exist', async () => {
    await expect(quizService.list()).resolves.toEqual([]);
  });

  const VALID_ROUND: ImportRoundPreview = {
    title: 'History',
    breakAfter: true,
    questions: [
      {
        type: 'free_text',
        prompt: 'Largest planet?',
        answer: 'Jupiter',
        points: 2,
      },
      {
        type: 'multiple_choice',
        prompt: 'Capital of France?',
        answer: 'Paris',
        points: 3,
        options: ['Paris', 'London'],
      },
    ],
  };

  describe('findDraftById', () => {
    it('returns null when the quiz does not exist', async () => {
      await expect(quizService.findDraftById(999_999)).resolves.toBeNull();
    });

    it('returns the full editable draft, including notes and media urls', async () => {
      const created = await quizService.create('Trivia Night', [
        {
          title: 'Music',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this song.',
              answer: 'Bohemian Rhapsody',
              points: 2,
              notes: 'Play only the chorus',
              mediaUrl: 'https://example.com/song.mp3',
              answerMediaUrl: 'https://example.com/cover.jpg',
            },
          ],
        },
      ]);

      const draft = await quizService.findDraftById(created.quizId);

      expect(draft).toEqual({
        id: created.quizId,
        title: 'Trivia Night',
        mode: 'pub',
        updatedAt: created.updatedAt,
        rounds: [
          {
            roundId: expect.any(Number) as number,
            title: 'Music',
            breakAfter: true,
            questions: [
              {
                questionId: expect.any(Number) as number,
                type: 'free_text',
                prompt: 'Name this song.',
                answer: 'Bohemian Rhapsody',
                points: 2,
                notes: 'Play only the chorus',
                mediaUrl: 'https://example.com/song.mp3',
                answerMediaUrl: 'https://example.com/cover.jpg',
              },
            ],
          },
        ],
      });
    });

    it('stores a clue question with its clues in order and half a point per clue, whatever points were sent', async () => {
      const created = await quizService.create('Who am I', [
        {
          title: 'Clues',
          breakAfter: true,
          questions: [
            {
              type: 'clues',
              prompt: 'Who am I?',
              options: ['Vague', 'Sharper', 'Giveaway'],
              answer: 'Einstein',
              points: 7,
            },
          ],
        },
      ]);

      const draft = await quizService.findDraftById(created.quizId);

      expect(draft!.rounds[0].questions[0]).toMatchObject({
        type: 'clues',
        options: ['Vague', 'Sharper', 'Giveaway'],
        answer: 'Einstein',
        points: 1.5,
      });
    });
  });

  describe('create', () => {
    it('refuses a question id, which can only belong to another quiz, and leaves that quiz alone', async () => {
      const other = await quizService.create('Other quiz', [VALID_ROUND]);
      const otherDraft = await quizService.findDraftById(other.quizId);
      const foreign = otherDraft!.rounds[0].questions[0];

      await expect(
        quizService.create('Copy', [{ ...VALID_ROUND, questions: [foreign] }]),
      ).rejects.toBeInstanceOf(QuizDraftInvalidError);

      const after = await quizService.findDraftById(other.quizId);
      expect(after!.rounds[0].questions).toHaveLength(2);
    });

    it('creates a new quiz with its rounds and questions', async () => {
      const result = await quizService.create('Trivia Night', [VALID_ROUND]);

      expect(result.roundCount).toBe(1);
      expect(result.questionCount).toBe(2);
      const quiz = await em.findOneOrFail(Quiz, { id: result.quizId });
      expect(quiz.title).toBe('Trivia Night');
    });

    it('rejects an invalid draft without writing anything', async () => {
      await expect(
        quizService.create('Trivia Night', [{ ...VALID_ROUND, questions: [] }]),
      ).rejects.toThrow(QuizDraftInvalidError);

      await expect(em.find(Quiz, {})).resolves.toEqual([]);
    });

    it("forces the last round's breakAfter to true even when submitted false, leaving earlier rounds as given", async () => {
      const result = await quizService.create('Trivia Night', [
        { ...VALID_ROUND, title: 'Round 1', breakAfter: false },
        { ...VALID_ROUND, title: 'Round 2', breakAfter: false },
      ]);

      const draft = await quizService.findDraftById(result.quizId);
      expect(draft?.rounds.map((round) => round.breakAfter)).toEqual([
        false,
        true,
      ]);
    });

    it('stores the clip fields in the payload and leaves the notes free text', async () => {
      const result = await quizService.create('Trivia Night', [
        {
          title: 'Music Videos',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this music video.',
              answer: 'Never Gonna Give You Up',
              points: 3,
              notes: 'Play the chorus',
              mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
              mediaStartSeconds: 82,
              mediaEndSeconds: 140,
            },
          ],
        },
      ]);

      const [question] = await em.find(Question, {
        round: { quiz: result.quizId },
      });
      expect(question.notes).toBe('Play the chorus');
      expect(question.payload).toMatchObject({
        mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
        mediaStartSeconds: 82,
        mediaEndSeconds: 140,
      });
    });

    it('stores a Number question margin in the payload and reads it back into the draft', async () => {
      const margin = { value: 5, unit: 'absolute' } as const;
      const result = await quizService.create('Trivia Night', [
        {
          title: 'Numbers',
          breakAfter: true,
          questions: [
            {
              type: 'number',
              prompt: 'In what year did the Berlin Wall fall?',
              answer: '1989',
              points: 2,
              margin,
            },
          ],
        },
      ]);

      const [question] = await em.find(Question, {
        round: { quiz: result.quizId },
      });
      expect(question.payload).toMatchObject({ margin });
      const draft = await quizService.findDraftById(result.quizId);
      expect(draft?.rounds[0].questions[0].margin).toEqual(margin);
    });

    it('stores a Number question with no margin as having none', async () => {
      const result = await quizService.create('Trivia Night', [
        {
          title: 'Numbers',
          breakAfter: true,
          questions: [
            {
              type: 'number',
              prompt: 'In what year did the Berlin Wall fall?',
              answer: '1989',
              points: 2,
            },
          ],
        },
      ]);

      const [question] = await em.find(Question, {
        round: { quiz: result.quizId },
      });
      expect(question.payload).not.toHaveProperty('margin');
      const draft = await quizService.findDraftById(result.quizId);
      expect(draft?.rounds[0].questions[0].margin).toBeUndefined();
    });

    it('does not derive a clip range when notes has no clip syntax', async () => {
      const result = await quizService.create('Trivia Night', [
        {
          title: 'Music Videos',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this music video.',
              answer: 'Never Gonna Give You Up',
              points: 3,
              notes: 'Play the whole thing',
              mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
            },
          ],
        },
      ]);

      const [question] = await em.find(Question, {
        round: { quiz: result.quizId },
      });
      expect(question.payload).not.toHaveProperty('mediaStartSeconds');
      expect(question.payload).not.toHaveProperty('mediaEndSeconds');
    });
  });

  describe('update', () => {
    it('renames the quiz and syncs its rounds/questions', async () => {
      const created = await quizService.create('Trivia Night', [VALID_ROUND]);

      const result = await quizService.update(
        created.quizId,
        'Trivia Night 2',
        [
          {
            title: 'History',
            breakAfter: true,
            questions: [
              {
                type: 'free_text',
                prompt: 'Largest planet?',
                answer: 'Jupiter',
                points: 5,
              },
            ],
          },
        ],
      );

      expect(result.questionCount).toBe(1);
      const quiz = await em.findOneOrFail(Quiz, { id: created.quizId });
      expect(quiz.title).toBe('Trivia Night 2');
      const questions = await em.find(Question, {});
      expect(questions).toHaveLength(1);
      expect(questions[0].points).toBe(5);
    });

    it('bumps updatedAt when only a question changes, even if the title is unchanged', async () => {
      freezeClockAt(FROZEN_NOW);
      const created = await quizService.create('Trivia Night', [VALID_ROUND]);
      const quizBefore = await em.findOneOrFail(Quiz, { id: created.quizId });
      const updatedAtBefore = quizBefore.updatedAt.getTime();
      advanceClockBy(CLOCK_STEP_MS);

      await quizService.update(created.quizId, 'Trivia Night', [
        {
          ...VALID_ROUND,
          questions: [{ ...VALID_ROUND.questions[0], prompt: 'Edited prompt' }],
        },
      ]);

      em.clear();
      const quizAfter = await em.findOneOrFail(Quiz, { id: created.quizId });
      expect(quizAfter.updatedAt.getTime()).toBeGreaterThan(updatedAtBefore);
    });

    it('stores the mode a quiz is created with and refuses a save naming another', async () => {
      const mc = {
        type: 'multiple_choice' as const,
        prompt: 'Pick',
        answer: 'A',
        options: ['A', 'B'],
        points: 1000,
      };
      const created = await quizService.create(
        'Quick',
        [{ title: 'R', breakAfter: true, questions: [mc] }],
        'quickfire',
      );
      const quiz = await em.findOneOrFail(Quiz, { id: created.quizId });
      expect(quiz.mode).toBe('quickfire');

      const refusal = await quizService
        .update(
          created.quizId,
          'Quick',
          [{ title: 'R', breakAfter: true, questions: [mc] }],
          'pub',
        )
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(QuizDraftInvalidError);
      expect((refusal as QuizDraftInvalidError).issues).toEqual([
        {
          roundIndex: -1,
          questionIndex: null,
          field: 'mode',
          message: "A quiz's mode can't be changed",
        },
      ]);
      // The stored mode also decides the type rule: free text is refused in a quickfire quiz.
      await expect(
        quizService.update(created.quizId, 'Quick', [VALID_ROUND]),
      ).rejects.toThrow(QuizDraftInvalidError);
      await expect(
        quizService.update(
          created.quizId,
          'Quick',
          [{ title: 'R', breakAfter: true, questions: [mc] }],
          'quickfire',
        ),
      ).resolves.toMatchObject({ quizId: created.quizId });
    });

    it('trims the title on create and on update', async () => {
      const created = await quizService.create('  Padded  ', [VALID_ROUND]);
      expect((await em.findOneOrFail(Quiz, { id: created.quizId })).title).toBe(
        'Padded',
      );
      await quizService.update(created.quizId, '  Again  ', [VALID_ROUND]);
      em.clear();
      expect((await em.findOneOrFail(Quiz, { id: created.quizId })).title).toBe(
        'Again',
      );
    });

    it('rejects updating a quiz that does not exist', async () => {
      await expect(
        quizService.update(999_999, 'Trivia Night', [VALID_ROUND]),
      ).rejects.toThrow(QuizNotFoundError);
    });

    it('rejects an invalid draft without writing anything', async () => {
      const created = await quizService.create('Trivia Night', [VALID_ROUND]);

      await expect(
        quizService.update(created.quizId, '  ', [VALID_ROUND]),
      ).rejects.toThrow(QuizDraftInvalidError);

      const quiz = await em.findOneOrFail(Quiz, { id: created.quizId });
      expect(quiz.title).toBe('Trivia Night');
    });

    it('upserts a question by questionId even after its position changes, preserving its row', async () => {
      const created = await quizService.create('Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: [
            { type: 'free_text', prompt: 'Q1', answer: 'A1', points: 1 },
            { type: 'free_text', prompt: 'Q2', answer: 'A2', points: 1 },
          ],
        },
      ]);
      const draft = await quizService.findDraftById(created.quizId);
      const [q1, q2] = draft!.rounds[0].questions;

      await quizService.update(created.quizId, 'Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: [
            {
              questionId: q2.questionId,
              type: 'free_text',
              prompt: 'Q2',
              answer: 'A2',
              points: 1,
            },
            {
              questionId: q1.questionId,
              type: 'free_text',
              prompt: 'Q1 edited',
              answer: 'A1',
              points: 1,
            },
          ],
        },
      ]);

      const questions = await findQuestionsInOrder();
      expect(questions).toHaveLength(2);
      expect(questions.map((question) => question.id).sort()).toEqual(
        [q1.questionId, q2.questionId].sort(),
      );
      const editedQuestion = await em.findOneOrFail(Question, {
        id: q1.questionId,
      });
      expect(editedQuestion.prompt).toBe('Q1 edited');
      expect(editedQuestion.orderIndex).toBe(1);
    });

    it('creates a fresh row for a question without a questionId, alongside an updated existing one', async () => {
      const created = await quizService.create('Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: [
            { type: 'free_text', prompt: 'Q1', answer: 'A1', points: 1 },
          ],
        },
      ]);
      const draft = await quizService.findDraftById(created.quizId);
      const [q1] = draft!.rounds[0].questions;

      await quizService.update(created.quizId, 'Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: [
            {
              questionId: q1.questionId,
              type: 'free_text',
              prompt: 'Q1',
              answer: 'A1',
              points: 1,
            },
            {
              type: 'free_text',
              prompt: 'Q2 (new)',
              answer: 'A2',
              points: 1,
            },
          ],
        },
      ]);

      const questions = await findQuestionsInOrder();
      expect(questions).toHaveLength(2);
      expect(questions[0].id).toBe(q1.questionId);
      expect(questions[1].prompt).toBe('Q2 (new)');
      expect(questions[1].id).not.toBe(q1.questionId);
    });

    describe.each([
      ['first', 0, ['Q2', 'Q3']],
      ['middle', 1, ['Q1', 'Q3']],
      ['last', 2, ['Q1', 'Q2']],
    ])(
      'dropping the %s question of a round',
      (_label, dropIndex, remainingPrompts) => {
        it('saves, keeping the remaining questions, their ids and closing up their order', async () => {
          const created = await quizService.create('Trivia Night', [
            {
              title: 'Round 1',
              breakAfter: true,
              questions: ['Q1', 'Q2', 'Q3'].map((prompt) => ({
                type: 'free_text' as const,
                prompt,
                answer: `A ${prompt}`,
                points: 1,
              })),
            },
          ]);
          const draft = await quizService.findDraftById(created.quizId);
          const [round] = draft!.rounds;
          const survivors = round.questions.filter((_, i) => i !== dropIndex);

          await quizService.update(created.quizId, 'Trivia Night', [
            { ...round, questions: survivors },
          ]);

          const stored = await findQuestionsInOrder();
          expect(stored.map((question) => question.prompt)).toEqual(
            remainingPrompts,
          );
          expect(stored.map((question) => question.orderIndex)).toEqual([0, 1]);
          expect(stored.map((question) => question.id)).toEqual(
            survivors.map((question) => question.questionId),
          );
        });
      },
    );

    it('keeps a slot-keyed question in its stored row while dropping the rest, mixed with an id-keyed move', async () => {
      const created = await quizService.create('Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: ['Q1', 'Q2', 'Q3'].map((prompt) => ({
            type: 'free_text' as const,
            prompt,
            answer: `A ${prompt}`,
            points: 1,
          })),
        },
      ]);
      const draft = await quizService.findDraftById(created.quizId);
      const [round] = draft!.rounds;
      const [, q2, q3] = round.questions;

      // Q3 moves to the front by id; a slot-keyed (id-less) question takes
      // slot 1 and must merge into Q2's stored row; Q1 is dropped.
      await quizService.syncRoundsAndQuestions(created.quizId, [
        {
          ...round,
          questions: [
            q3,
            {
              type: 'free_text',
              prompt: 'Slot 1 edited',
              answer: 'A new',
              points: 1,
            },
          ],
        },
      ]);

      const stored = await findQuestionsInOrder();
      expect(stored.map((question) => question.prompt)).toEqual([
        'Q3',
        'Slot 1 edited',
      ]);
      expect(stored.map((question) => question.id)).toEqual([
        q3.questionId,
        q2.questionId,
      ]);
    });

    it('rolls back a failed save, leaving the dropped question stored', async () => {
      const created = await quizService.create('Trivia Night', [
        {
          title: 'Round 1',
          breakAfter: true,
          questions: ['Q1', 'Q2', 'Q3'].map((prompt) => ({
            type: 'free_text' as const,
            prompt,
            answer: `A ${prompt}`,
            points: 1,
          })),
        },
      ]);
      const draft = await quizService.findDraftById(created.quizId);
      const [round] = draft!.rounds;
      // A NUL byte is valid input to the draft schema but Postgres rejects it,
      // so the upsert fails after the dropped question was already deleted.
      const unstorable = { ...round.questions[2], prompt: 'Q3\u0000' };

      await expect(
        quizService.update(created.quizId, 'Trivia Night', [
          { ...round, questions: [round.questions[0], unstorable] },
        ]),
      ).rejects.toThrow();

      const stored = await db.orm.em
        .fork()
        .find(Question, {}, { orderBy: { orderIndex: 'asc' } });
      expect(stored.map((question) => question.prompt)).toEqual([
        'Q1',
        'Q2',
        'Q3',
      ]);
    });
  });

  describe('remove', () => {
    it('deletes the quiz and its rounds/questions', async () => {
      const quiz = await insertQuiz('Campus Pub Quiz Night');
      const round = await insertRound(quiz, 'Round 1', 0);
      await insertQuestion(round, 'Name a fruit', 0, { answer: 'Banana' });

      await quizService.remove(quiz.id);

      await expect(em.find(Quiz, {})).resolves.toEqual([]);
      await expect(em.find(Round, {})).resolves.toEqual([]);
      await expect(em.find(Question, {})).resolves.toEqual([]);
    });

    it('throws QuizNotFoundError for a missing quiz', async () => {
      await expect(quizService.remove(999)).rejects.toThrow(QuizNotFoundError);
    });
  });

  describe('what a save leaves alone', () => {
    const LONG_AGO = new Date('2026-01-01T00:00:00Z');
    const two = (prefix: string): ImportRoundPreview[] =>
      [0, 1].map((n) => ({
        title: `${prefix} round ${n}`,
        breakAfter: true,
        category: 'History',
        author: 'Ana',
        questions: [
          {
            type: 'free_text',
            prompt: `${prefix} a${n}`,
            answer: 'x',
            points: 1,
          },
          {
            type: 'free_text',
            prompt: `${prefix} b${n}`,
            answer: 'y',
            points: 1,
          },
        ],
      }));

    it('keeps the other quizzes untouched while one is saved with fewer rounds and a mix of keyed questions', async () => {
      freezeClockAt(FROZEN_NOW);
      const mine = await quizService.create('Mine', two('mine'));
      const other = await quizService.create('Other', two('other'));
      const before = await em
        .fork()
        .find(
          Question,
          { round: { quiz: other.quizId } },
          { orderBy: { id: 'asc' } },
        );
      const otherBefore = await em
        .fork()
        .findOneOrFail(Quiz, { id: other.quizId });
      advanceClockBy(CLOCK_STEP_MS);
      const draft = await quizService.findDraftById(mine.quizId);
      const [first] = draft!.rounds[0].questions;

      await quizService.update(mine.quizId, 'Mine', [
        {
          ...two('mine')[0],
          questions: [
            { ...first, prompt: 'mine kept' },
            { type: 'free_text', prompt: 'mine fresh', answer: 'z', points: 1 },
          ],
        },
      ]);

      const after = await em
        .fork()
        .find(
          Question,
          { round: { quiz: other.quizId } },
          { orderBy: { id: 'asc' } },
        );
      expect(after.map((q) => [q.id, q.orderIndex, q.prompt])).toEqual(
        before.map((q) => [q.id, q.orderIndex, q.prompt]),
      );
      expect(await em.fork().count(Round, { quiz: other.quizId })).toBe(2);
      const otherAfter = await em
        .fork()
        .findOneOrFail(Quiz, { id: other.quizId });
      expect(otherAfter.updatedAt).toEqual(otherBefore.updatedAt);
      expect(await em.fork().count(Round, { quiz: mine.quizId })).toBe(1);
      expect(
        await em.fork().count(Question, { round: { quiz: mine.quizId } }),
      ).toBe(2);
    });

    it('keeps when each round and question was first stored, however it is keyed', async () => {
      const created = await quizService.create('Trivia', two('t').slice(0, 1));
      await em.nativeUpdate(Round, {}, { createdAt: LONG_AGO });
      await em.nativeUpdate(Question, {}, { createdAt: LONG_AGO });
      const draft = await quizService.findDraftById(created.quizId);
      const [idKeyed, slotKeyed] = draft!.rounds[0].questions;

      await quizService.update(created.quizId, 'Trivia', [
        {
          ...draft!.rounds[0],
          questions: [idKeyed, { ...slotKeyed, questionId: undefined }],
        },
      ]);

      const rounds = await em.fork().find(Round, {});
      const questions = await em.fork().find(Question, {});
      expect(rounds.map((r) => r.createdAt)).toEqual([LONG_AGO]);
      expect(questions.map((q) => q.createdAt)).toEqual([LONG_AGO, LONG_AGO]);
    });

    it('stores and reads back a round category, author not-doubled and speed round marks, and nothing for a round without', async () => {
      const created = await quizService.create('Trivia', [
        { ...two('t')[0], notDoubled: true, speedRound: true },
        { ...two('t')[1], category: undefined, author: undefined },
      ]);

      const draft = await quizService.findDraftById(created.quizId);

      expect(draft!.rounds[0]).toMatchObject({
        category: 'History',
        author: 'Ana',
        notDoubled: true,
        speedRound: true,
      });
      expect(draft!.rounds[1]).not.toHaveProperty('speedRound');
      expect(draft!.rounds[1]).not.toHaveProperty('category');
      expect(draft!.rounds[1]).not.toHaveProperty('author');
      expect(draft!.rounds[1]).not.toHaveProperty('notDoubled');
    });
  });

  describe('the quiz list payload', () => {
    it('gives options and match targets only to the questions that have them', async () => {
      const quiz = await insertQuiz('Night');
      const round = await insertRound(quiz, 'Round 1', 0);
      const plain = await insertQuestion(round, 'Plain?', 0);
      const matching = em.create(Question, {
        round,
        orderIndex: 1,
        type: 'match',
        prompt: 'Match',
        answer: 'x',
        payload: {
          options: ['Italy', 'France'],
          matchTargets: ['Rome', 'Paris'],
        },
        points: 1,
      });
      await em.flush();

      const [{ rounds }] = await quizService.list();
      const [plainSummary, matchSummary] = rounds[0].questions;

      expect(plainSummary.id).toBe(plain.id);
      expect(Object.keys(plainSummary)).not.toContain('options');
      expect(Object.keys(plainSummary)).not.toContain('matchTargets');
      expect(matchSummary).toMatchObject({
        id: matching.id,
        options: ['Italy', 'France'],
        matchTargets: ['Rome', 'Paris'],
      });
    });
  });

  describe('the quiz list margin', () => {
    it('gives a Number question its margin, the default when unset, and no other type one', async () => {
      const quiz = await insertQuiz('Night');
      const round = await insertRound(quiz, 'Round 1', 0);
      const plain = await insertQuestion(round, 'Plain?', 0);
      for (const [orderIndex, payload] of [
        [1, { margin: { value: 5, unit: 'absolute' } }],
        [2, {}],
      ] as const) {
        em.create(Question, {
          round,
          orderIndex,
          type: 'number',
          prompt: 'How many?',
          answer: '200',
          payload,
          points: 1,
        });
      }
      await em.flush();

      const [{ rounds }] = await quizService.list();
      const [plainSummary, setMargin, unsetMargin] = rounds[0].questions;

      expect(plainSummary.id).toBe(plain.id);
      expect(plainSummary).not.toHaveProperty('margin');
      expect(setMargin.margin).toStrictEqual({ value: 5, unit: 'absolute' });
      expect(unsetMargin.margin).toStrictEqual(DEFAULT_MARGIN);
    });
  });

  it('knows which quizzes exist', async () => {
    const quiz = await insertQuiz('Night');

    expect(await quizService.exists(quiz.id)).toBe(true);
    expect(await quizService.exists(quiz.id + 1000)).toBe(false);
  });

  it('words its errors for the editor', () => {
    const stale = new QuizStaleSaveError(7);
    expect(stale.name).toBe('QuizStaleSaveError');
    const invalid = new QuizDraftInvalidError([]);
    expect(invalid.name).toBe('QuizDraftInvalidError');
    expect(invalid.message).toBe(
      'The quiz has 0 validation issue(s) — fix them before saving',
    );
    const missing = new QuizNotFoundError(7);
    expect(missing.name).toBe('QuizNotFoundError');
    expect(missing.message).toBe('Quiz 7 does not exist');
  });
});
