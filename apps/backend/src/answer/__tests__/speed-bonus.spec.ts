import {
  gradable,
  regradeMatchOrHuman,
  setupAnswerServiceTest,
} from '@/answer/__tests__/answer-service-test-utils';

describe('AnswerService — Speed bonus (Postgres integration)', () => {
  const { state, insertTeam } = setupAnswerServiceTest();

  beforeEach(async () => {
    state.session.speedRoundIds = [state.round.id];
    await state.em.flush();
  });

  /** A team answering the free_text question ('Apple' is right) after `responseMs`; returns its answer id. */
  async function answer(name: string, value: string, responseMs: number) {
    const team = await insertTeam(name, `token-${name}`);
    const { answerId } = await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      value,
      responseMs,
    );
    return { teamId: team.id, answerId };
  }

  async function listed() {
    const views = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );
    return views.map((view) => [view.teamName, view.speedBonus]);
  }

  it('lists a speed round question fastest first, each answer with its time and bonus', async () => {
    await answer('Slow', 'Apple', 900);
    await answer('Wrong', 'Pear', 50);
    await answer('Fast', 'Apple', 100);

    const views = await state.answerService.listForQuestion(
      state.session.id,
      state.question.id,
    );

    expect(views.map((v) => [v.teamName, v.responseMs, v.speedBonus])).toEqual([
      ['Wrong', 50, false],
      ['Fast', 100, true],
      ['Slow', 900, true],
    ]);
  });

  it('lists no bonus, by team name, outside a speed round', async () => {
    await answer('B', 'Apple', 100);
    await answer('A', 'Apple', 900);
    state.session.speedRoundIds = [];
    await state.em.flush();

    expect(await listed()).toEqual([
      ['A', null],
      ['B', null],
    ]);
  });

  it('makes the question manual on the first change, so a later grade no longer moves it', async () => {
    const a = await answer('A', 'Apple', 100);
    await answer('B', 'Apple', 200);
    await answer('C', 'Apple', 300);
    const d = await answer('D', 'Apple', 400);

    await state.answerService.setSpeedBonus(
      state.session.id,
      d.answerId,
      gradable(state.question),
      true,
    );
    await state.answerService.grade(
      state.session.id,
      a.answerId,
      gradable(state.question),
      0,
    );

    expect(await listed()).toEqual([
      ['A', false],
      ['B', true],
      ['C', true],
      ['D', true],
    ]);
  });

  it('refuses a bonus on an answer that is not right, or outside a speed round', async () => {
    const wrong = await answer('Wrong', 'Pear', 50);
    const right = await answer('Right', 'Apple', 60);

    await expect(
      state.answerService.setSpeedBonus(
        state.session.id,
        wrong.answerId,
        gradable(state.question),
        true,
      ),
    ).rejects.toThrow('Only a right answer can have a speed bonus');

    state.session.speedRoundIds = [];
    await state.em.flush();
    await expect(
      state.answerService.setSpeedBonus(
        state.session.id,
        right.answerId,
        gradable(state.question),
        true,
      ),
    ).rejects.toThrow('This question earns no speed bonus');
  });

  it('puts the question back to automatic on a key fix', async () => {
    const a = await answer('A', 'Apple', 100);
    await state.answerService.setSpeedBonus(
      state.session.id,
      a.answerId,
      gradable(state.question),
      false,
    );

    await regradeMatchOrHuman(
      state.answerService,
      state.session.id,
      { ...gradable(state.question), answer: 'Apple' },
      gradable(state.question),
    );

    expect(await listed()).toEqual([['A', true]]);
  });

  it('tells a team which of its answers hold a bonus', async () => {
    const team = await answer('A', 'Apple', 100);

    const answers = await state.answerService.listForTeam(
      state.session.id,
      team.teamId,
    );

    expect(answers.map((a) => a.speedBonus)).toEqual([true]);
  });
});
