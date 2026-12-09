import { asSocket } from '@/game/__tests__/test-utils';
import {
  setupRealStoreGatewayTest,
  type RealStoreGateway,
} from '@/game/__tests__/real-store-test-utils';

describe('GameGateway — the quiz master changes a speed bonus', () => {
  const harness = setupRealStoreGatewayTest();
  let game: RealStoreGateway;
  let questionId: number;

  beforeEach(async () => {
    game = await harness.createGateway({
      teamNames: ['The Quizzards'],
      rounds: [
        {
          title: 'Fast fingers',
          breakAfter: true,
          speedRound: true,
          questions: [
            { type: 'free_text', prompt: 'Name a band', answer: 'Queen' },
          ],
        },
      ],
    });
    questionId = game.rounds[0].questionIds[0];
    for (const action of ['START_QUIZ', 'ADVANCE', 'ADVANCE'] as const) {
      await game.act(action);
    }
    const [{ socket, teamId }] = game.teams;
    await game.gateway.handleSubmitAnswer(asSocket(socket), {
      questionId,
      teamId,
      value: 'Queen',
    });
  });

  async function storedAnswer() {
    const [answer] = await game.inRequestContext(() =>
      game.answerService.listForQuestion(game.gameSessionId, questionId),
    );
    return answer;
  }

  async function takeBonus() {
    const admin = await game.connectAdmin();
    return game.gateway.handleSetSpeedBonus(asSocket(admin), {
      answerId: (await storedAnswer()).answerId,
      speedBonus: false,
    });
  }

  it('refuses while the question still takes answers', async () => {
    expect(await takeBonus()).toMatchObject({ success: false });
    expect(await storedAnswer()).toMatchObject({ speedBonus: true });
  });

  it('takes a bonus away once the block has locked', async () => {
    for (const action of ['ADVANCE', 'ADVANCE'] as const) {
      await game.act(action);
    }

    expect(await takeBonus()).toMatchObject({ success: true });
    expect(await storedAnswer()).toMatchObject({ speedBonus: false });
  });
});

describe('Live edit — ticking or unticking a Speed round', () => {
  const harness = setupRealStoreGatewayTest();
  let game: RealStoreGateway;
  let questionId: number;

  beforeEach(async () => {
    game = await harness.createGateway({
      teamNames: ['The Quizzards'],
      rounds: [
        {
          title: 'Fast fingers',
          breakAfter: true,
          speedRound: true,
          questions: [
            { type: 'free_text', prompt: 'Name a band', answer: 'Queen' },
          ],
        },
      ],
    });
    questionId = game.rounds[0].questionIds[0];
    for (const action of ['START_QUIZ', 'ADVANCE', 'ADVANCE'] as const) {
      await game.act(action);
    }
    const [{ socket, teamId }] = game.teams;
    await game.gateway.handleSubmitAnswer(asSocket(socket), {
      questionId,
      teamId,
      value: 'Queen',
    });
    for (const action of ['ADVANCE', 'ADVANCE'] as const) {
      await game.act(action); // the block locks
    }
  });

  const markSpeedRound = (speedRound: boolean) =>
    game.saveQuizEdit((rounds) =>
      rounds.map((round) => ({ ...round, speedRound })),
    );

  async function hasBonus(): Promise<boolean | null> {
    const [answer] = await game.inRequestContext(() =>
      game.answerService.listForQuestion(game.gameSessionId, questionId),
    );
    return answer.speedBonus;
  }

  it('rescores a live session on a round it has played', async () => {
    await markSpeedRound(false);

    expect(await hasBonus()).toBeNull();
    expect((await game.snapshot()).leaderboard[0].totalPoints).toBe(1);

    await markSpeedRound(true);

    expect(await hasBonus()).toBe(true);
    expect((await game.snapshot()).leaderboard[0].totalPoints).toBe(1.5);
  });

  it('leaves an ended session with the speed rounds it was played with', async () => {
    for (let i = 0; i < 20; i += 1) {
      if ((await game.snapshot()).progress.status === 'ended') break;
      await game.act('ADVANCE');
    }
    expect((await game.snapshot()).progress.status).toBe('ended');

    await markSpeedRound(false);

    expect(await hasBonus()).toBe(true);
  });
});

describe('GameGateway — an answer is timed from its own question opening', () => {
  const harness = setupRealStoreGatewayTest();

  afterEach(() => jest.restoreAllMocks());

  it('times an answer to an earlier question from that question, not the latest one', async () => {
    const game = await harness.createGateway({
      teamNames: ['The Quizzards'],
      rounds: [
        {
          title: 'Fast fingers',
          breakAfter: true,
          speedRound: true,
          questions: [
            { type: 'free_text', prompt: 'Name a band', answer: 'Queen' },
            { type: 'free_text', prompt: 'Name a river', answer: 'Nile' },
          ],
        },
      ],
    });
    const [firstId] = game.rounds[0].questionIds;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    for (const action of ['START_QUIZ', 'ADVANCE', 'ADVANCE'] as const) {
      await game.act(action);
    }
    clock.mockReturnValue(1_005_000);
    await game.act('ADVANCE'); // the second question opens
    clock.mockReturnValue(1_008_000);
    const [{ socket, teamId }] = game.teams;
    await game.gateway.handleSubmitAnswer(asSocket(socket), {
      questionId: firstId,
      teamId,
      value: 'Queen',
    });

    const [answer] = await game.inRequestContext(() =>
      game.answerService.listForQuestion(game.gameSessionId, firstId),
    );
    expect(answer.responseMs).toBe(8_000);
  });
});
