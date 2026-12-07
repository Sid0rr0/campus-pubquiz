import { Answer } from '@/db/entities/answer.entity';
import { SessionTeamBan } from '@/db/entities/session-team-ban.entity';
import { Team } from '@/db/entities/team.entity';
import { Purchase } from '@/db/entities/purchase.entity';
import { PurchaseService } from '@/purchase/purchase.service';
import type { PurchaseRepository } from '@/db/repositories/purchase.repository';
import { AnswerService } from '@/answer/answer.service';
import type { AnswerRepository } from '@/db/repositories/answer.repository';
import type { TeamRepository } from '@/db/repositories/team.repository';
import { Question } from '@/db/entities/question.entity';
import { GameSession } from '@/db/entities/game-session.entity';
import {
  gradable,
  regradeAuto,
  regradeBatch,
  regradeMatchOrHuman,
  setupAnswerServiceTest,
} from '@/answer/__tests__/answer-service-test-utils';

describe('AnswerService (Postgres integration) - manual and closest-guess grading', () => {
  const { state, insertTeam } = setupAnswerServiceTest();

  it('names the question a stored answer is for', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    const questionId = await state.answerService.questionIdOf(
      state.session.id,
      submitted.answerId,
    );

    expect(questionId).toBe(state.question.id);
  });

  it('refuses to name the question of an answer from another game session', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    const otherSession = state.em.create(GameSession, {
      quiz: state.session.quiz,
      joinCode: 'YYYYYY',
    });
    await state.em.flush();

    await expect(
      state.answerService.questionIdOf(otherSession.id, submitted.answerId),
    ).rejects.toThrow();
  });

  it('refuses to grade an answer against a question it is not to', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    const elsewhere = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'free_text',
      prompt: 'Name a vegetable',
      answer: 'Leek',
      points: 1,
    });
    await state.em.flush();

    await expect(
      state.answerService.grade(
        state.session.id,
        submitted.answerId,
        gradable(elsewhere),
        1,
      ),
    ).rejects.toThrow();
  });

  it('grades an answer against the given question', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      2,
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.pointsAwarded).toBe(2);
    expect(answer.gradedAt).not.toBeNull();
  });

  it('rejects grading an answer that belongs to a different game session', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    const otherSession = state.em.create(GameSession, {
      quiz: state.session.quiz,
      joinCode: 'ZZZZZZ',
    });
    await state.em.flush();

    await expect(
      state.answerService.grade(
        otherSession.id,
        submitted.answerId,
        gradable(state.question),
        2,
      ),
    ).rejects.toThrow();

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.pointsAwarded).toBe(0);
    expect(answer.gradedAt).toBeNull();
  });

  it('grades an answer with half points', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      0.5,
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.pointsAwarded).toBe(0.5);
  });

  it('re-grading an already-graded answer overwrites the previous points and gradedAt', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      2,
    );
    const [firstGrade] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );

    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      0,
    );
    const [secondGrade] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );

    expect(secondGrade.pointsAwarded).toBe(0);
    expect(secondGrade.gradedAt).not.toBe(firstGrade.gradedAt);
  });

  it('resets points and gradedAt when a team changes an already-graded audio answer', async () => {
    const audioQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'free_text',
      prompt: 'Name that tune',
      answer: 'Reference answer',
      points: 1,
    });
    await state.em.flush();
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(audioQuestion),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(audioQuestion),
      1,
    );

    await state.answerService.submit(
      state.session.id,
      gradable(audioQuestion),
      team.id,
      'Mango',
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      audioQuestion.id,
    );
    expect(answer.value).toBe('Mango');
    expect(answer.pointsAwarded).toBe(0);
    expect(answer.gradedAt).toBeNull();
  });

  it('keeps an already-graded audio answer intact when resubmitted with the same value', async () => {
    const audioQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'free_text',
      prompt: 'Name that tune',
      answer: 'Reference answer',
      points: 1,
    });
    await state.em.flush();
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(audioQuestion),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(audioQuestion),
      1,
    );

    await state.answerService.submit(
      state.session.id,
      gradable(audioQuestion),
      team.id,
      'Banana',
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      audioQuestion.id,
    );
    expect(answer.pointsAwarded).toBe(1);
    expect(answer.gradedAt).not.toBeNull();
  });

  it('keeps a moderator-graded free_text answer intact when resubmitted with the same value', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      1,
    );

    const ack = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    expect(ack.pointsAwarded).toBe(1);
    expect(ack.gradedAt).not.toBeNull();
    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.pointsAwarded).toBe(1);
    expect(answer.gradedAt).not.toBeNull();
  });

  it('keeps the original creation time when a same-value resubmit keeps the grade', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      1,
    );
    const created = new Date('2026-01-01T00:00:00Z');
    await state.em.nativeUpdate(
      Answer,
      { id: submitted.answerId },
      { createdAt: created },
    );

    await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );

    const stored = await state.em
      .fork()
      .findOneOrFail(Answer, { id: submitted.answerId });
    expect(stored.createdAt).toEqual(created);
  });

  it('resets a moderator-graded free_text answer to ungraded when the team changes it to another non-match', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      1,
    );

    await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Mango',
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.value).toBe('Mango');
    expect(answer.pointsAwarded).toBe(0);
    expect(answer.gradedAt).toBeNull();
    expect(answer.verdict).toBeNull();
  });

  it('auto-grades a free_text answer correct when the team revises it into a match after manual grading', async () => {
    const team = await insertTeam('The Quizzards', 'token-1');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Banana',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(state.question),
      0,
    );

    await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      'Apple',
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    expect(answer.value).toBe('Apple');
    expect(answer.pointsAwarded).toBe(1);
    expect(answer.verdict).toBe('correct');
    expect(answer.gradedAt).not.toBeNull();
  });

  it('grades a matching audio answer correct at submit', async () => {
    const audioQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'free_text',
      prompt: 'Name that tune',
      answer: 'Queen',
      points: 2,
    });
    await state.em.flush();
    const team = await insertTeam('The Quizzards', 'token-1');

    await state.answerService.submit(
      state.session.id,
      gradable(audioQuestion),
      team.id,
      ' queen ',
    );

    const [answer] = await state.answerService.listForQuestion(
      state.session.id,
      audioQuestion.id,
    );
    expect(answer.pointsAwarded).toBe(2);
    expect(answer.verdict).toBe('correct');
    expect(answer.gradedAt).not.toBeNull();
  });

  it('gradeClosestGuess awards full points to the single closest guess', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many students attend this university?',
      answer: '1000',
      points: 5,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    const teamB = await insertTeam('Team B', 'token-b');
    const teamC = await insertTeam('Team C', 'token-c');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      '900',
    );
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamB.id,
      '950',
    );
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamC.id,
      '2000',
    );

    const graded = await regradeBatch(
      state.answerService,
      state.session.id,
      guessQuestion,
    );

    expect(graded.find((a) => a.teamId === teamB.id)?.pointsAwarded).toBe(5);
    expect(graded.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(0);
    expect(graded.find((a) => a.teamId === teamC.id)?.pointsAwarded).toBe(0);
    expect(graded.every((a) => a.gradedAt !== null)).toBe(true);
  });

  it('gradeClosestGuess awards full (unsplit) points to every team tied for closest', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'What year was this built?',
      answer: '1000',
      points: 10,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    const teamB = await insertTeam('Team B', 'token-b');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      '990',
    );
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamB.id,
      '1010',
    );

    const graded = await regradeBatch(
      state.answerService,
      state.session.id,
      guessQuestion,
    );

    expect(graded.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(10);
    expect(graded.find((a) => a.teamId === teamB.id)?.pointsAwarded).toBe(10);
  });

  it('gradeClosestGuess returns an empty list when nobody answered', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 5,
    });
    await state.em.flush();

    const graded = await regradeBatch(
      state.answerService,
      state.session.id,
      guessQuestion,
    );

    expect(graded).toEqual([]);
  });

  it('gradeClosestGuess treats an unparseable guess as never winning', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 5,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    const teamB = await insertTeam('Team B', 'token-b');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      'not a number',
    );
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamB.id,
      '900',
    );

    const graded = await regradeBatch(
      state.answerService,
      state.session.id,
      guessQuestion,
    );

    expect(graded.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(0);
    expect(graded.find((a) => a.teamId === teamB.id)?.pointsAwarded).toBe(5);
  });

  it('gradeClosestGuess is idempotent when called again after the guesses are unchanged', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 5,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      '900',
    );

    await regradeBatch(state.answerService, state.session.id, guessQuestion);
    const second = await regradeBatch(
      state.answerService,
      state.session.id,
      guessQuestion,
    );

    expect(second.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(5);
  });

  it('refuses grading a closest_guess answer by hand before its batch has graded it', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 5,
    });
    await state.em.flush();
    const team = await insertTeam('Team A', 'token-a');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      team.id,
      '900',
    );

    await expect(
      state.answerService.grade(
        state.session.id,
        submitted.answerId,
        gradable(guessQuestion),
        5,
      ),
    ).rejects.toThrow(
      'closest_guess answers can only be graded by hand once the block locks',
    );
  });

  it('lets the admin override a batch-graded closest_guess answer via grade()', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 4,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    const teamB = await insertTeam('Team B', 'token-b');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      '990',
    );
    const far = await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamB.id,
      '1200',
    );
    await regradeBatch(state.answerService, state.session.id, guessQuestion);

    await state.answerService.grade(
      state.session.id,
      far.answerId,
      gradable(guessQuestion),
      2,
    );

    const answers = await state.answerService.listForQuestion(
      state.session.id,
      guessQuestion.id,
    );
    expect(answers.find((a) => a.teamId === teamB.id)).toMatchObject({
      pointsAwarded: 2,
      verdict: 'partial',
    });
    expect(answers.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(4);
  });

  it('gradeAtLock keeps the stored grades of an already-graded closest_guess question', async () => {
    const guessQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'closest_guess',
      prompt: 'How many?',
      answer: '1000',
      points: 4,
    });
    await state.em.flush();
    const teamA = await insertTeam('Team A', 'token-a');
    const teamB = await insertTeam('Team B', 'token-b');
    await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamA.id,
      '990',
    );
    const far = await state.answerService.submit(
      state.session.id,
      gradable(guessQuestion),
      teamB.id,
      '1200',
    );
    await state.answerService.gradeAtLock(state.session.id, guessQuestion);
    await state.answerService.grade(
      state.session.id,
      far.answerId,
      gradable(guessQuestion),
      4,
    );

    const again = await state.answerService.gradeAtLock(
      state.session.id,
      guessQuestion,
    );

    expect(again.find((a) => a.teamId === teamB.id)?.pointsAwarded).toBe(4);
    expect(again.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(4);
  });

  it('lets the admin override the auto-graded points of a match answer via grade()', async () => {
    const matchQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield',
      points: 4,
      payload: {
        options: ['arthur', 'captain america'],
        matchTargets: ['shield', 'excalibur'],
      },
    });
    await state.em.flush();
    const team = await insertTeam('Team A', 'token-a');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(matchQuestion),
      team.id,
      'excalibur|shield',
    );

    // Submitted answer is fully correct (4/4), auto-graded at submit time;
    // the quiz master then knocks it down to 3.
    expect(submitted.pointsAwarded).toBe(4);
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(matchQuestion),
      3,
    );

    const answers = await state.answerService.listForQuestion(
      state.session.id,
      matchQuestion.id,
    );
    expect(answers.find((a) => a.teamId === team.id)?.pointsAwarded).toBe(3);
  });

  it('rescores a hand-overridden match answer when the team resubmits the same value (override lost)', async () => {
    const matchQuestion = state.em.create(Question, {
      round: state.round,
      orderIndex: 1,
      type: 'match',
      prompt: 'Match the hero to their weapon.',
      answer: 'excalibur|shield',
      points: 4,
      payload: {
        options: ['arthur', 'captain america'],
        matchTargets: ['shield', 'excalibur'],
      },
    });
    await state.em.flush();
    const team = await insertTeam('Team A', 'token-a');
    const submitted = await state.answerService.submit(
      state.session.id,
      gradable(matchQuestion),
      team.id,
      'excalibur|shield',
    );
    await state.answerService.grade(
      state.session.id,
      submitted.answerId,
      gradable(matchQuestion),
      3,
    );

    const resubmitted = await state.answerService.submit(
      state.session.id,
      gradable(matchQuestion),
      team.id,
      'excalibur|shield',
    );

    expect(resubmitted.pointsAwarded).toBe(4);
    expect(resubmitted.gradedAt).not.toBeNull();
  });

  describe('regradeAutoGraded', () => {
    it('re-scores every multiple_choice answer against a corrected answer key', async () => {
      const mcQuestion = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'multiple_choice',
        prompt: 'Capital of France?',
        answer: 'London',
        points: 2,
        payload: { options: ['Paris', 'London'] },
      });
      await state.em.flush();
      const teamA = await insertTeam('Team A', 'token-a');
      const teamB = await insertTeam('Team B', 'token-b');
      await state.answerService.submit(
        state.session.id,
        gradable(mcQuestion),
        teamA.id,
        'Paris',
      );
      await state.answerService.submit(
        state.session.id,
        gradable(mcQuestion),
        teamB.id,
        'London',
      );

      await regradeAuto(state.answerService, state.session.id, {
        id: mcQuestion.id,
        type: 'multiple_choice',
        answer: 'Paris',
        points: 2,
      });

      const answers = await state.answerService.listForQuestion(
        state.session.id,
        mcQuestion.id,
      );
      expect(answers.find((a) => a.teamId === teamA.id)?.pointsAwarded).toBe(2);
      expect(answers.find((a) => a.teamId === teamB.id)?.pointsAwarded).toBe(0);
      expect(answers.every((a) => a.gradedAt !== null)).toBe(true);
    });

    it('leaves a banned team’s answers alone: its score is frozen against key fixes', async () => {
      const mcQuestion = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'multiple_choice',
        prompt: 'Capital of France?',
        answer: 'London',
        points: 2,
        payload: { options: ['Paris', 'London'] },
      });
      await state.em.flush();
      const banned = await insertTeam('Banned', 'token-banned');
      const fair = await insertTeam('Fair', 'token-fair');
      for (const team of [banned, fair]) {
        await state.answerService.submit(
          state.session.id,
          gradable(mcQuestion),
          team.id,
          'Paris',
        );
      }
      state.em.create(SessionTeamBan, {
        gameSession: state.session,
        team: banned,
      });
      await state.em.flush();

      await regradeAuto(state.answerService, state.session.id, {
        id: mcQuestion.id,
        type: 'multiple_choice',
        answer: 'Paris',
        points: 2,
      });

      const answers = await state.answerService.listForQuestion(
        state.session.id,
        mcQuestion.id,
      );
      expect(answers.find((a) => a.teamId === banned.id)?.pointsAwarded).toBe(
        0,
      );
      expect(answers.find((a) => a.teamId === fair.id)?.pointsAwarded).toBe(2);
    });

    it('leaves closest_guess answers alone: only the batch grades them', async () => {
      const guessQuestion = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'closest_guess',
        prompt: 'How many students attend?',
        answer: '1000',
        points: 5,
      });
      await state.em.flush();
      const team = await insertTeam('Team A', 'token-a');
      await state.answerService.submit(
        state.session.id,
        gradable(guessQuestion),
        team.id,
        '1000',
      );

      await regradeAuto(state.answerService, state.session.id, {
        id: guessQuestion.id,
        type: 'closest_guess',
        answer: '1000',
        points: 5,
      });

      const [answer] = await state.answerService.listForQuestion(
        state.session.id,
        guessQuestion.id,
      );
      expect(answer.gradedAt).toBeNull();
      expect(answer.pointsAwarded).toBe(0);
    });

    it('re-scores match partial credit against new points, replacing a manual override', async () => {
      const matchQuestion = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'match',
        prompt: 'Match the hero to their weapon.',
        answer: 'excalibur|shield',
        points: 4,
        payload: {
          options: ['arthur', 'captain america'],
          matchTargets: ['shield', 'excalibur'],
        },
      });
      await state.em.flush();
      const team = await insertTeam('Team A', 'token-a');
      const submitted = await state.answerService.submit(
        state.session.id,
        gradable(matchQuestion),
        team.id,
        'excalibur|excalibur',
      );
      await state.answerService.grade(
        state.session.id,
        submitted.answerId,
        gradable(matchQuestion),
        4,
      );

      await regradeAuto(state.answerService, state.session.id, {
        id: matchQuestion.id,
        type: 'match',
        answer: 'excalibur|shield',
        points: 6,
      });

      const [answer] = await state.answerService.listForQuestion(
        state.session.id,
        matchQuestion.id,
      );
      expect(answer.pointsAwarded).toBe(3);
    });

    it('re-scores a match answer under one_off scoring when the answer key is corrected', async () => {
      const matchQuestion = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'match',
        prompt: 'Match the hero to their weapon.',
        answer: 'excalibur|shield|web|hammer',
        points: 4,
        payload: {
          options: ['arthur', 'captain america', 'spiderman', 'thor'],
          matchTargets: ['shield', 'excalibur', 'web', 'hammer'],
          scoringMode: 'one_off',
        },
      });
      await state.em.flush();
      const team = await insertTeam('Team A', 'token-a');
      // Submitted against the original key: 3 of 4 correct (hammer wrong).
      await state.answerService.submit(
        state.session.id,
        gradable(matchQuestion),
        team.id,
        'excalibur|shield|web|web',
      );

      // Corrected key makes the submission fully correct.
      await regradeAuto(state.answerService, state.session.id, {
        id: matchQuestion.id,
        type: 'match',
        answer: 'excalibur|shield|web|web',
        points: 4,
        scoringMode: 'one_off',
      });

      const [answer] = await state.answerService.listForQuestion(
        state.session.id,
        matchQuestion.id,
      );
      expect(answer.pointsAwarded).toBe(4);
    });
  });

  describe('regradeMatchOrHuman', () => {
    const previous = { type: 'free_text', answer: 'Apple', points: 1 } as const;

    async function submitAs(teamName: string, value: string) {
      const team = await insertTeam(teamName, `token-${teamName}`);
      const submitted = await state.answerService.submit(
        state.session.id,
        gradable(state.question),
        team.id,
        value,
      );
      return { team, submitted };
    }

    async function byTeam() {
      const answers = await state.answerService.listForQuestion(
        state.session.id,
        state.question.id,
      );
      return new Map(answers.map((a) => [a.teamName, a]));
    }

    it('grades a newly matching answer correct, case-insensitively', async () => {
      await submitAs('A', 'APPLE');
      await submitAs('B', 'pear');

      await regradeMatchOrHuman(
        state.answerService,
        state.session.id,
        { id: state.question.id, type: 'free_text', answer: 'Pear', points: 1 },
        previous,
      );

      const answers = await byTeam();
      expect(answers.get('B')).toMatchObject({
        pointsAwarded: 1,
        verdict: 'correct',
      });
      expect(answers.get('B')?.gradedAt).not.toBeNull();
    });

    it('sends an answer that was auto-graded correct under the old key back to ungraded', async () => {
      await submitAs('A', 'Apple');

      await regradeMatchOrHuman(
        state.answerService,
        state.session.id,
        { id: state.question.id, type: 'free_text', answer: 'Pear', points: 1 },
        previous,
      );

      expect((await byTeam()).get('A')).toMatchObject({
        pointsAwarded: 0,
        verdict: null,
        gradedAt: null,
      });
    });

    it("keeps the moderator's grade on an answer that matches neither key", async () => {
      const { submitted } = await submitAs('A', 'Banana');
      await state.answerService.grade(
        state.session.id,
        submitted.answerId,
        gradable(state.question),
        1,
      );

      await regradeMatchOrHuman(
        state.answerService,
        state.session.id,
        { id: state.question.id, type: 'free_text', answer: 'Pear', points: 1 },
        previous,
      );

      expect((await byTeam()).get('A')).toMatchObject({
        pointsAwarded: 1,
        verdict: 'correct',
      });
    });

    it("keeps a moderator's zero on an answer the old key matched", async () => {
      const { submitted } = await submitAs('A', 'Apple');
      await state.answerService.grade(
        state.session.id,
        submitted.answerId,
        gradable(state.question),
        0,
      );

      await regradeMatchOrHuman(
        state.answerService,
        state.session.id,
        { id: state.question.id, type: 'free_text', answer: 'Pear', points: 1 },
        previous,
      );

      expect((await byTeam()).get('A')).toMatchObject({
        pointsAwarded: 0,
        verdict: 'incorrect',
      });
    });

    it('leaves an ungraded non-matching answer ungraded', async () => {
      await submitAs('A', 'Banana');

      await regradeMatchOrHuman(
        state.answerService,
        state.session.id,
        { id: state.question.id, type: 'free_text', answer: 'Pear', points: 1 },
        previous,
      );

      expect((await byTeam()).get('A')?.gradedAt).toBeNull();
    });
  });

  describe('quickfire speed scoring (from stored response time)', () => {
    const TIMER_SECONDS = 10;

    async function createQuestion(
      overrides: Partial<{
        type: 'multiple_choice' | 'match';
        answer: string;
        points: number;
        payload: Record<string, unknown>;
      }> = {},
    ): Promise<Question> {
      const question = state.em.create(Question, {
        round: state.round,
        orderIndex: 1,
        type: 'multiple_choice',
        prompt: 'Capital of France?',
        answer: 'Paris',
        points: 10,
        payload: { options: ['Paris', 'London'] },
        ...overrides,
      });
      await state.em.flush();
      return question;
    }

    async function pointsByTeam(
      questionId: number,
    ): Promise<Record<number, number>> {
      const answers = await state.answerService.listForQuestion(
        state.session.id,
        questionId,
      );
      return Object.fromEntries(
        answers.map((a) => [a.teamId, a.pointsAwarded]),
      );
    }

    it('gives full points to an instant answer and the 50% floor to one right at the timer', async () => {
      const question = await createQuestion();
      const fast = await insertTeam('Fast Team', 'token-fast');
      const slow = await insertTeam('Slow Team', 'token-slow');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        fast.id,
        'Paris',
        0,
      );
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        slow.id,
        'Paris',
        TIMER_SECONDS * 1000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({
        [fast.id]: 10,
        [slow.id]: 5,
      });
    });

    it('stores the speed-scaled points and leaves the answers graded', async () => {
      const question = await createQuestion();
      const team = await insertTeam('Mid Team', 'token-mid');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'Paris',
        5_000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      const [answer] = await state.answerService.listForQuestion(
        state.session.id,
        question.id,
      );
      expect(answer.pointsAwarded).toBe(7.5);
      expect(answer.gradedAt).not.toBeNull();
    });

    it('times a team that resubmits before lock from its last submission', async () => {
      const question = await createQuestion();
      const team = await insertTeam('Reviser', 'token-rev');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'London',
        500,
      );
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'Paris',
        10_000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [team.id]: 5 });
    });

    it('scores against the answer key it is given, so a correction made before lock counts', async () => {
      const question = await createQuestion({ answer: 'London' });
      const team = await insertTeam('Fast Team', 'token-fast');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'Paris',
        0,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        {
          id: question.id,
          type: 'multiple_choice',
          answer: 'Paris',
          points: 10,
        },
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [team.id]: 10 });
    });

    it('keeps full points when no question timer is configured (unlimited)', async () => {
      const question = await createQuestion();
      const slow = await insertTeam('Slow Team', 'token-slow');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        slow.id,
        'Paris',
        9_000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        null,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [slow.id]: 10 });
    });

    it('applies no scaling to an answer with no stored response time', async () => {
      const question = await createQuestion();
      const legacy = await insertTeam('Legacy Team', 'token-legacy');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        legacy.id,
        'Paris',
        null,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [legacy.id]: 10 });
    });

    it('leaves a wrong answer at zero regardless of speed', async () => {
      const question = await createQuestion();
      const wrong = await insertTeam('Wrong Team', 'token-wrong');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        wrong.id,
        'London',
        0,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [wrong.id]: 0 });
    });

    it('scales a partially correct match answer from its pre-speed-scaling partial credit, not full points', async () => {
      const question = await createQuestion({
        type: 'match',
        answer: 'excalibur|shield|web|hammer',
        points: 4,
        payload: {
          options: ['arthur', 'captain america', 'spiderman', 'thor'],
          matchTargets: ['shield', 'excalibur', 'web', 'hammer'],
        },
      });
      const team = await insertTeam('The Quizzards', 'token-1');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'excalibur|shield|excalibur|excalibur',
        TIMER_SECONDS * 1000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        question,
        TIMER_SECONDS,
      );

      // Two of four pairs right -> base 2, at the timer -> 50% floor -> 1.
      expect(await pointsByTeam(question.id)).toEqual({ [team.id]: 1 });
    });

    it('scales a one_off match answer from its pre-speed-scaling half credit, not full points', async () => {
      const question = await createQuestion({
        type: 'match',
        answer: 'excalibur|shield|web|hammer',
        points: 4,
        payload: {
          options: ['arthur', 'captain america', 'spiderman', 'thor'],
          matchTargets: ['shield', 'excalibur', 'web', 'hammer'],
          scoringMode: 'one_off',
        },
      });
      const team = await insertTeam('The Quizzards', 'token-1');
      // Exactly one pair wrong (hammer) -> 2 points base (round(4 / 2)).
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'excalibur|shield|web|web',
        TIMER_SECONDS * 1000,
      );

      await state.answerService.speedScoreAtLock(
        state.session.id,
        {
          id: question.id,
          type: 'match',
          answer: question.answer,
          points: question.points,
          scoringMode: 'one_off',
        },
        TIMER_SECONDS,
      );

      // Base 2, at the timer -> 50% floor -> round(2 * 0.5) = 1.
      expect(await pointsByTeam(question.id)).toEqual({ [team.id]: 1 });
    });

    it('re-scales after an answer-key correction to the same points with or without a restart', async () => {
      const question = await createQuestion({ answer: 'London' });
      const fast = await insertTeam('Fast Team', 'token-fast');
      const slow = await insertTeam('Slow Team', 'token-slow');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        fast.id,
        'Paris',
        0,
      );
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        slow.id,
        'Paris',
        7_000,
      );
      const corrected = {
        id: question.id,
        type: 'multiple_choice' as const,
        answer: 'Paris',
        points: 10,
      };

      await state.answerService.speedScoreAtLock(
        state.session.id,
        corrected,
        TIMER_SECONDS,
      );
      const withoutRestart = await pointsByTeam(question.id);

      // A restart drops everything in memory: a fresh service on a fresh
      // entity manager sees only what Postgres stored.
      const freshEm = state.em.fork();
      const freshService = new AnswerService(
        freshEm.getRepository<Answer, AnswerRepository>(Answer),
        freshEm.getRepository<Team, TeamRepository>(Team),
        freshEm.getRepository(SessionTeamBan),
        new PurchaseService(
          freshEm.getRepository<Purchase, PurchaseRepository>(Purchase),
        ),
      );
      await regradeAuto(
        freshService,
        state.session.id,
        corrected,
        TIMER_SECONDS,
      );
      const afterRestart = Object.fromEntries(
        (await freshService.listForQuestion(state.session.id, question.id)).map(
          (a) => [a.teamId, a.pointsAwarded],
        ),
      );

      expect(withoutRestart).toEqual({ [fast.id]: 10, [slow.id]: 6.5 });
      expect(afterRestart).toEqual(withoutRestart);
    });

    it('regrades a quickfire question that was never speed-scored, scaling by stored response time', async () => {
      const question = await createQuestion({ answer: 'London' });
      const team = await insertTeam('Team', 'token-1');
      await state.answerService.submit(
        state.session.id,
        gradable(question),
        team.id,
        'Paris',
        TIMER_SECONDS * 1000,
      );

      await regradeAuto(
        state.answerService,
        state.session.id,
        {
          id: question.id,
          type: 'multiple_choice',
          answer: 'Paris',
          points: 10,
        },
        TIMER_SECONDS,
      );

      expect(await pointsByTeam(question.id)).toEqual({ [team.id]: 5 });
    });
  });
});
