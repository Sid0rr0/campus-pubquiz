import { TEAM_BANNED_REFUSAL } from '@campus-pubquiz/types';
import { asSocket, type MockSocket } from '@/game/__tests__/test-utils';
import {
  setupRealStoreGatewayTest,
  type QuizRoundSpec,
  type RealStoreGateway,
} from '@/game/__tests__/real-store-test-utils';

const TEAM_NAMES = ['Banned Team', 'Fair Team'];

const ROUNDS: QuizRoundSpec[] = [
  {
    title: 'Round 1',
    breakAfter: true,
    questions: [
      {
        type: 'closest_guess',
        prompt: 'How many students attend this university?',
        points: 5,
        answer: '1000',
      },
      {
        type: 'free_text',
        prompt: 'Name a fruit',
        points: 1,
        answer: 'Apple',
      },
    ],
  },
];

describe('GameGateway — banning a team from the session', () => {
  const harness = setupRealStoreGatewayTest();
  let game: RealStoreGateway;
  let closestGuessId: number;
  let freeTextId: number;

  beforeEach(async () => {
    game = await harness.createGateway({
      rounds: ROUNDS,
      teamNames: TEAM_NAMES,
    });
    [closestGuessId, freeTextId] = game.rounds[0].questionIds;
    await game.act('START_QUIZ');
    await game.act('ADVANCE'); // -> round_intro
    await game.act('ADVANCE'); // -> q1 (closest_guess)
  });

  function submit(teamIndex: number, questionId: number, value: string) {
    const { socket, teamId } = game.teams[teamIndex];
    return game.gateway.handleSubmitAnswer(asSocket(socket), {
      questionId,
      teamId,
      value,
    });
  }

  async function kick(teamIndex: number, ban: boolean) {
    const admin = await game.connectAdmin();
    return game.gateway.handleKickTeam(asSocket(admin), {
      teamId: game.teams[teamIndex].teamId,
      ban,
    });
  }

  async function rejoin(teamIndex: number) {
    const phone = await game.connectPlayer();
    return { phone, ack: await joinFrom(phone, teamIndex) };
  }

  function joinFrom(phone: MockSocket, teamIndex: number) {
    return game.gateway.handleJoinPlayers(asSocket(phone), {
      teamName: TEAM_NAMES[teamIndex],
      joinCode: game.joinCode,
      teamCode: game.teams[teamIndex].teamCode,
    });
  }

  async function answerOf(questionId: number, teamIndex: number) {
    const answers = await game.inRequestContext(() =>
      game.answerService.listForQuestion(game.gameSessionId, questionId),
    );
    return answers.find(
      (answer) => answer.teamId === game.teams[teamIndex].teamId,
    );
  }

  it('grades the banned team’s answer that waits for the quiz master incorrect for 0', async () => {
    await game.act('ADVANCE'); // -> q2 (free_text)
    await submit(0, freeTextId, 'Banana');

    await expect(kick(0, true)).resolves.toEqual({ success: true });

    expect(await answerOf(freeTextId, 0)).toMatchObject({
      pointsAwarded: 0,
      verdict: 'incorrect',
      gradingState: 'graded',
    });
  });

  it('keeps the banned team’s closest guess out of the lock batch, so the next closest team wins', async () => {
    await submit(0, closestGuessId, '1000');
    await submit(1, closestGuessId, '1500');
    await kick(0, true);

    await game.act('ADVANCE'); // -> q2
    await game.act('ADVANCE'); // -> locking
    await game.act('ADVANCE'); // -> break_intro, the batch runs

    expect(await answerOf(closestGuessId, 0)).toMatchObject({
      pointsAwarded: 0,
      verdict: 'incorrect',
    });
    expect(await answerOf(closestGuessId, 1)).toMatchObject({
      pointsAwarded: 5,
      verdict: 'correct',
    });
    // The big screen's reveal names the team that won, not the banned one.
    expect(
      game.sessionWrite.read(game.joinCode).closestGuessSummaries[
        closestGuessId
      ]?.closestGuesses,
    ).toEqual([{ teamName: 'Fair Team', value: '1500' }]);
  });

  it('still runs the lock batch for every team when a ban is lifted before the lock', async () => {
    await submit(0, closestGuessId, '1000');
    await submit(1, closestGuessId, '1500');
    await kick(0, true);
    await game.inRequestContext(() =>
      game.teamService.unban(game.gameSessionId, game.teams[0].teamId),
    );

    await game.act('ADVANCE'); // -> q2
    await game.act('ADVANCE'); // -> locking
    await game.act('ADVANCE'); // -> break_intro, the batch runs

    expect(await answerOf(closestGuessId, 0)).toMatchObject({
      pointsAwarded: 5,
      verdict: 'correct',
    });
    expect(await answerOf(closestGuessId, 1)).toMatchObject({
      pointsAwarded: 0,
      verdict: 'incorrect',
    });
  });

  it('refuses the banned team’s rejoin with the ban text, without counting it toward the disconnect', async () => {
    await kick(0, true);

    const { phone, ack } = await rejoin(0);
    expect(ack).toEqual({ success: false, error: TEAM_BANNED_REFUSAL });
    for (let attempt = 0; attempt < 6; attempt++) await joinFrom(phone, 0);
    expect(phone.disconnect).not.toHaveBeenCalled();
  });

  it('lets the team rejoin once the ban is lifted', async () => {
    await kick(0, true);
    await game.inRequestContext(() =>
      game.teamService.unban(game.gameSessionId, game.teams[0].teamId),
    );

    await expect(rejoin(0)).resolves.toMatchObject({
      ack: { success: true },
    });
  });

  it('leaves a plain kick free to rejoin, with its ungraded answer still ungraded', async () => {
    await game.act('ADVANCE'); // -> q2 (free_text)
    await submit(0, freeTextId, 'Banana');
    await kick(0, false);

    await expect(rejoin(0)).resolves.toMatchObject({
      ack: { success: true },
    });
    expect(await answerOf(freeTextId, 0)).toMatchObject({
      gradingState: 'ungraded',
    });
  });
});
