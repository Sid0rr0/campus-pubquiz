import { Answer } from '@/db/entities/answer.entity';
import { SessionTeamBan } from '@/db/entities/session-team-ban.entity';
import { SessionTeamJoker } from '@/db/entities/session-team-joker.entity';
import {
  gradable,
  setupAnswerServiceTest,
} from '@/answer/__tests__/answer-service-test-utils';
import { buildStandingsService } from '@/standings/__tests__/standings-test-utils';
import type { StandingsService } from '@/standings/standings.service';

describe('the Speed bonus (Postgres integration)', () => {
  const { state, insertTeam } = setupAnswerServiceTest();
  let standings: StandingsService;

  beforeEach(async () => {
    standings = buildStandingsService(state.em);
    state.session.speedRoundIds = [state.round.id];
    await state.em.flush();
  });

  /** A team answering the free_text question ('Apple' is right) after `responseMs`. */
  async function answer(name: string, value: string, responseMs: number) {
    const team = await insertTeam(name, `token-${name}`);
    await state.answerService.submit(
      state.session.id,
      gradable(state.question),
      team.id,
      value,
      responseMs,
    );
    return team;
  }

  async function bonusTeams(): Promise<string[]> {
    const { answers } = await standings.scoringRecords(state.session.id);
    return answers
      .filter((a) => a.speedBonus)
      .map((a) => a.teamName)
      .sort();
  }

  it('gives the three fastest right answers +0.5, never a wrong one', async () => {
    await answer('Wrong', 'Pear', 50);
    await answer('A', 'Apple', 400);
    await answer('B', 'Apple', 100);
    await answer('C', 'Apple', 300);
    await answer('D', 'Apple', 200);

    const { answers } = await standings.scoringRecords(state.session.id);

    expect(await bonusTeams()).toEqual(['B', 'C', 'D']);
    expect(answers.find((a) => a.teamName === 'B')?.pointsAwarded).toBe(1.5);
    expect(answers.find((a) => a.teamName === 'A')?.pointsAwarded).toBe(1);
  });

  it('gives every team tied on third place a bonus', async () => {
    await answer('A', 'Apple', 100);
    await answer('B', 'Apple', 200);
    await answer('C', 'Apple', 300);
    await answer('D', 'Apple', 300);

    expect(await bonusTeams()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('passes a banned team over, its place going to the next fastest', async () => {
    const banned = await answer('A', 'Apple', 100);
    await answer('B', 'Apple', 200);
    await answer('C', 'Apple', 300);
    await answer('D', 'Apple', 400);
    state.em.create(SessionTeamBan, {
      gameSession: state.session,
      team: banned,
    });
    await state.em.flush();

    expect(await bonusTeams()).toEqual(['B', 'C', 'D']);
  });

  it('gives nothing outside a speed round, or on a Clue question', async () => {
    await answer('A', 'Apple', 100);
    state.session.speedRoundIds = [];
    await state.em.flush();

    expect(await bonusTeams()).toEqual([]);

    state.session.speedRoundIds = [state.round.id];
    state.question.type = 'clues';
    await state.em.flush();

    expect(await bonusTeams()).toEqual([]);
  });

  it('follows the stored flags once the question is manual, right answers only', async () => {
    await answer('A', 'Apple', 100);
    await answer('B', 'Apple', 200);
    await answer('Wrong', 'Pear', 50);
    const rows = await state.em.find(Answer, {}, { populate: ['team'] });
    for (const row of rows) row.speedBonus = row.team.name !== 'A';
    await state.em.flush();

    expect(await bonusTeams()).toEqual(['B']);
  });

  it('stays manual when the only flagged answer stops being right', async () => {
    await answer('A', 'Apple', 100);
    const rows = await state.em.find(Answer, {}, { populate: ['team'] });
    for (const row of rows) row.speedBonus = true;
    await state.em.flush();
    await answer('B', 'Apple', 200); // arrives after the quiz master took over: no stored flag
    const [rowA] = rows;
    rowA.verdict = 'incorrect';
    await state.em.flush();

    expect(await bonusTeams()).toEqual([]);
  });

  it('counts the bonus in the leaderboard, doubled on a joker round', async () => {
    const team = await answer('A', 'Apple', 100);
    state.em.create(SessionTeamJoker, {
      gameSession: state.session,
      team,
      round: state.round,
      source: 'chosen',
    });
    await state.em.flush();

    const { leaderboard } = await standings.forSession(state.session.id);

    expect(leaderboard[0]).toMatchObject({ teamName: 'A', totalPoints: 3 });
  });
});
