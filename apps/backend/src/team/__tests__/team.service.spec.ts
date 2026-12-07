import type { EntityManager } from '@mikro-orm/postgresql';
import type { TeamsSortColumn } from '@campus-pubquiz/types';
import { Answer } from '@/db/entities/answer.entity';
import { GameSession } from '@/db/entities/game-session.entity';
import { BonusAward } from '@/db/entities/bonus-award.entity';
import { GameSessionTeam } from '@/db/entities/game-session-team.entity';
import { Question } from '@/db/entities/question.entity';
import { Quiz } from '@/db/entities/quiz.entity';
import { Round } from '@/db/entities/round.entity';
import { SessionTeamBan } from '@/db/entities/session-team-ban.entity';
import { Team } from '@/db/entities/team.entity';
import { SessionPlayerCount } from '@/db/entities/session-player-count.entity';
import { SessionPlayerCountRepository } from '@/db/repositories/session-player-count.repository';
import { PlayerCountService } from '@/player-count/player-count.service';
import { buildEndedSessionsRead } from '@/ended-sessions-read/__tests__/ended-sessions-read-test-utils';
import { buildStandingsService } from '@/standings/__tests__/standings-test-utils';
import { TeamHistoryService } from '@/team/team-history.service';
import { GameSessionRepository } from '@/db/repositories/game-session.repository';
import { GameSessionTeamRepository } from '@/db/repositories/game-session-team.repository';
import { TeamRepository } from '@/db/repositories/team.repository';
import {
  InvalidJoinCodeError,
  TeamCodeRequiredError,
  TeamCodeAttemptsError,
  TeamService,
} from '@/team/team.service';
import { generateJoinCode } from '@/db/join-code.util';
import { useTestDatabase } from '@/test-db/test-database';

// Real codes unless a test queues one.
jest.mock('@/db/join-code.util', () => {
  const actual = jest.requireActual<typeof import('@/db/join-code.util')>(
    '@/db/join-code.util',
  );
  return { ...actual, generateJoinCode: jest.fn(actual.generateJoinCode) };
});

describe('TeamService (Postgres integration)', () => {
  const db = useTestDatabase();
  let em: EntityManager;
  let teamService: TeamService;
  let sessionId: number;

  beforeEach(async () => {
    em = db.orm.em.fork();
    const gameSessionTeams = em.getRepository<
      GameSessionTeam,
      GameSessionTeamRepository
    >(GameSessionTeam);
    const teams = em.getRepository<Team, TeamRepository>(Team);
    teamService = new TeamService(
      teams,
      em.getRepository<GameSession, GameSessionRepository>(GameSession),
      gameSessionTeams,
      em.getRepository(SessionTeamBan),
      buildHistory(),
      buildEndedSessionsRead(em),
    );
    const quiz = em.create(Quiz, { title: 'Team Test Quiz' });
    const session = em.create(GameSession, { quiz, joinCode: 'ABCDEF' });
    await em.flush();
    sessionId = session.id;
  });

  function buildHistory(): TeamHistoryService {
    return new TeamHistoryService(
      em.getRepository<Team, TeamRepository>(Team),
      buildStandingsService(em),
      new PlayerCountService(
        em.getRepository<SessionPlayerCount, SessionPlayerCountRepository>(
          SessionPlayerCount,
        ),
      ),
      buildEndedSessionsRead(em),
    );
  }

  /** A question in the quiz of the given session. */
  async function seedQuestion(forSessionId: number): Promise<Question> {
    const session = await em.findOneOrFail(GameSession, forSessionId);
    const round = em.create(Round, {
      quiz: session.quiz,
      title: 'Round 1',
      orderIndex: 0,
    });
    const question = em.create(Question, {
      round,
      orderIndex: 0,
      type: 'free_text',
      prompt: 'Q',
      answer: 'a',
      points: 10,
    });
    await em.flush();
    return question;
  }

  async function createSecondSession(
    joinCode: string,
    mode: 'pub' | 'quickfire' = 'pub',
  ): Promise<number> {
    const quiz = em.create(Quiz, { title: 'Second Quiz', mode });
    const session = em.create(GameSession, { quiz, joinCode });
    await em.flush();
    return session.id;
  }

  describe('bans', () => {
    it('lists the sessions a team is banned from that are still running, by session name or quiz title', async () => {
      const team = await teamService.join(sessionId, 'Rowdies', {
        joinCode: 'ABCDEF',
      });
      const renamedId = await createSecondSession('RENAME');
      const endedId = await createSecondSession('ENDEDS');
      const closedId = await createSecondSession('CLOSED');
      const renamed = await em.findOneOrFail(GameSession, renamedId);
      renamed.name = 'Freshers night';
      (await em.findOneOrFail(GameSession, endedId)).status = 'ended';
      (await em.findOneOrFail(GameSession, closedId)).closedAt = new Date();
      await em.flush();
      for (const id of [sessionId, renamedId, endedId, closedId]) {
        await teamService.ban(id, team.id);
      }
      await teamService.ban(sessionId, team.id);

      await expect(teamService.bansOf(team.id)).resolves.toEqual([
        { gameSessionId: sessionId, sessionName: 'Team Test Quiz' },
        { gameSessionId: renamedId, sessionName: 'Freshers night' },
      ]);

      await teamService.unban(sessionId, team.id);
      await expect(teamService.bansOf(team.id)).resolves.toEqual([
        { gameSessionId: renamedId, sessionName: 'Freshers night' },
      ]);
    });
  });

  describe('creating a team', () => {
    it('refuses a name another phone registered between the lookup and the insert', async () => {
      await teamService.join(sessionId, 'Racers', { joinCode: 'ABCDEF' });
      const lookup = jest
        .spyOn(em.getRepository<Team, TeamRepository>(Team), 'findOne')
        .mockResolvedValue(null);

      await expect(
        teamService.join(sessionId, 'Racers', { joinCode: 'ABCDEF' }),
      ).rejects.toMatchObject({
        name: 'TeamNameTakenError',
        message: 'Team name "Racers" is already taken',
      });
      lookup.mockRestore();
    });

    it('passes on a failed insert that is not a taken name', async () => {
      const flush = jest
        .spyOn(em, 'persistAndFlush')
        .mockRejectedValue(new Error('connection lost'));

      await expect(
        teamService.join(sessionId, 'Unlucky', { joinCode: 'ABCDEF' }),
      ).rejects.toThrow('connection lost');
      flush.mockRestore();
    });
  });

  it('creates a new team with a generated token and code when the join code matches', async () => {
    const team = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });

    expect(team.name).toBe('The Quizzards');
    expect(team.token).toEqual(expect.any(String));
    expect(team.token.length).toBeGreaterThan(10);
    expect(team.code).toMatch(/^[A-Z]+-[A-Z]+-[A-Z]+$/);
  });

  it('gives a new team a team code no other team holds', async () => {
    const first = await teamService.join(sessionId, 'First', {
      joinCode: 'ABCDEF',
    });
    jest
      .mocked(generateJoinCode)
      .mockReturnValueOnce(first.code)
      .mockReturnValueOnce('FRESH-CODE-FOX');

    const second = await teamService.join(sessionId, 'Second', {
      joinCode: 'ABCDEF',
    });

    expect(second.code).toBe('FRESH-CODE-FOX');
  });

  it('gives up after five codes that are all taken', async () => {
    const first = await teamService.join(sessionId, 'First', {
      joinCode: 'ABCDEF',
    });
    const draw: jest.MockedFunction<typeof generateJoinCode> =
      jest.mocked(generateJoinCode);
    draw.mockClear();
    for (let draws = 0; draws < 5; draws += 1) {
      draw.mockReturnValueOnce(first.code);
    }

    await expect(
      teamService.join(sessionId, 'Second', { joinCode: 'ABCDEF' }),
    ).rejects.toThrow('Could not find an unused team code');
    expect(draw).toHaveBeenCalledTimes(5);
  });

  it('words its errors', () => {
    const required = new TeamCodeRequiredError('Quizzards');
    expect(required.name).toBe('TeamCodeRequiredError');
    expect(required.message).toContain(
      'Team name "Quizzards" is already registered',
    );
    expect(new TeamCodeAttemptsError()).toMatchObject({
      name: 'TeamCodeAttemptsError',
      message:
        'Too many wrong team codes for that name — wait ten minutes, or ask the moderator for the team code',
    });
    expect(new InvalidJoinCodeError()).toMatchObject({
      name: 'InvalidJoinCodeError',
      message: 'Invalid game code — check the code on the screen and try again',
    });
  });

  it('accepts a join code regardless of casing and surrounding whitespace', async () => {
    const team = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: '  abcdef ',
    });

    expect(team.name).toBe('The Quizzards');
  });

  it('rejects a new registration with a wrong join code', async () => {
    await expect(
      teamService.join(sessionId, 'The Quizzards', { joinCode: 'WRONG1' }),
    ).rejects.toThrow(InvalidJoinCodeError);

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(0);
  });

  it('rejects a new registration with no join code at all', async () => {
    await expect(
      teamService.join(sessionId, 'The Quizzards', {}),
    ).rejects.toThrow(InvalidJoinCodeError);
  });

  it('restores the same team when rejoining with a valid token and no join code', async () => {
    const created = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const rejoined = await teamService.join(sessionId, 'ignored name', {
      teamToken: created.token,
    });

    expect(rejoined.id).toBe(created.id);
    expect(rejoined.name).toBe('The Quizzards');

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(1);
  });

  it('requires the team code to join under an existing name', async () => {
    await teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' });

    await expect(
      teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' }),
    ).rejects.toThrow(TeamCodeRequiredError);

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(1);
  });

  describe('guessing a team code', () => {
    const MAX_WRONG_CODES = 10;
    const LOCKOUT_MS = 10 * 60 * 1000;

    async function guessWrong(name: string, times: number): Promise<void> {
      for (let i = 0; i < times; i += 1) {
        await expect(
          teamService.join(sessionId, name, {
            joinCode: 'ABCDEF',
            teamCode: `WRONG-${i}`,
          }),
        ).rejects.toThrow(TeamCodeRequiredError);
      }
    }

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('refuses further codes for a team after ten wrong ones, even the right one', async () => {
      const created = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES);

      await expect(
        teamService.join(sessionId, 'The Quizzards', {
          joinCode: 'ABCDEF',
          teamCode: created.code,
        }),
      ).rejects.toThrow(TeamCodeAttemptsError);
      await expect(
        teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' }),
      ).rejects.toThrow(TeamCodeRequiredError);
    });

    it('allows codes again once the lockout window has passed', async () => {
      const start = Date.now();
      const now = jest.spyOn(Date, 'now').mockReturnValue(start);
      const created = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES);

      now.mockReturnValue(start + LOCKOUT_MS + 1000);

      const rejoined = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
        teamCode: created.code,
      });
      expect(rejoined.id).toBe(created.id);
    });

    it('does not count a missing code, nor a wrong code for another team', async () => {
      const quizzards = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      const other = await teamService.join(sessionId, 'Saturn Fans', {
        joinCode: 'ABCDEF',
      });
      for (let i = 0; i < MAX_WRONG_CODES + 1; i += 1) {
        await expect(
          teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' }),
        ).rejects.toThrow(TeamCodeRequiredError);
      }
      await guessWrong('The Quizzards', MAX_WRONG_CODES - 1);

      const rejoined = await teamService.join(sessionId, 'Saturn Fans', {
        joinCode: 'ABCDEF',
        teamCode: other.code,
      });
      expect(rejoined.id).toBe(other.id);
      const own = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
        teamCode: quizzards.code,
      });
      expect(own.id).toBe(quizzards.id);
    });

    it('starts the count again after a right code', async () => {
      const created = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES - 1);
      await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
        teamCode: created.code,
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES - 1);

      const again = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
        teamCode: created.code,
      });
      expect(again.id).toBe(created.id);
    });

    it('opens the window again at exactly ten minutes, and counts afresh from then', async () => {
      const start = Date.now();
      const now = jest.spyOn(Date, 'now').mockReturnValue(start);
      const created = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES);

      now.mockReturnValue(start + LOCKOUT_MS - 1);
      await expect(
        teamService.join(sessionId, 'The Quizzards', {
          joinCode: 'ABCDEF',
          teamCode: created.code,
        }),
      ).rejects.toThrow(TeamCodeAttemptsError);

      now.mockReturnValue(start + LOCKOUT_MS);
      await guessWrong('The Quizzards', MAX_WRONG_CODES);
      await expect(
        teamService.join(sessionId, 'The Quizzards', {
          joinCode: 'ABCDEF',
          teamCode: created.code,
        }),
      ).rejects.toThrow(TeamCodeAttemptsError);
    });

    it('lets a phone with its team token in whatever the lockout', async () => {
      const created = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });
      await guessWrong('The Quizzards', MAX_WRONG_CODES);

      const rejoined = await teamService.join(sessionId, 'The Quizzards', {
        teamToken: created.token,
      });
      expect(rejoined.id).toBe(created.id);
    });
  });

  it('treats a name that differs only in letter case as the existing team', async () => {
    await teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' });

    await expect(
      teamService.join(sessionId, 'the quizzards', { joinCode: 'ABCDEF' }),
    ).rejects.toThrow(TeamCodeRequiredError);

    expect(await em.find(Team, {})).toHaveLength(1);
  });

  it('lets a team rejoin with its code under a differently cased name, keeping the stored name', async () => {
    const created = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const session2Id = await createSecondSession('GHIJKL');

    const rejoined = await teamService.join(session2Id, 'THE QUIZZARDS', {
      joinCode: 'GHIJKL',
      teamCode: created.code,
    });

    expect(rejoined.id).toBe(created.id);
    expect(rejoined.name).toBe('The Quizzards');
  });

  it('tells a team that forgot its code to get it from the moderator', async () => {
    await teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' });

    await expect(
      teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' }),
    ).rejects.toThrow(/ask the moderator for the team code/i);
  });

  it('prefers the exact name when two existing teams differ only in letter case', async () => {
    const exact = em.create(Team, {
      name: 'Aces',
      token: 'token-1',
      code: 'AAA-111',
    });
    em.create(Team, { name: 'aces', token: 'token-2', code: 'BBB-222' });
    await em.flush();

    const joined = await teamService.join(sessionId, 'Aces', {
      joinCode: 'ABCDEF',
      teamCode: 'AAA-111',
    });

    expect(joined.id).toBe(exact.id);
  });

  it('does not treat % or _ in a team name as a wildcard', async () => {
    await teamService.join(sessionId, 'Team A', { joinCode: 'ABCDEF' });

    await expect(
      teamService.join(sessionId, 'Team _', { joinCode: 'ABCDEF' }),
    ).resolves.toMatchObject({ name: 'Team _' });
  });

  it('lets a second device join the same team in the same session given the correct team code', async () => {
    const created = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });

    const secondDevice = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
      teamCode: created.code,
    });

    expect(secondDevice.id).toBe(created.id);
    expect(secondDevice.token).toBe(created.token);

    const rows = await em.find(GameSessionTeam, {});
    expect(rows).toHaveLength(1);
  });

  it('keeps when a team first joined the session when a second device joins', async () => {
    const created = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const longAgo = new Date('2026-01-01T00:00:00Z');
    await em.nativeUpdate(
      GameSessionTeam,
      { team: created.id },
      { createdAt: longAgo },
    );

    await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
      teamCode: created.code,
    });

    const [row] = await em.fork().find(GameSessionTeam, { team: created.id });
    expect(row.createdAt).toEqual(longAgo);
  });

  it('reuses the same team across sessions when the token is valid and the new session join code matches', async () => {
    const original = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const session2Id = await createSecondSession('GHIJKL');

    const rejoined = await teamService.join(session2Id, 'The Quizzards', {
      teamToken: original.token,
      joinCode: 'GHIJKL',
    });

    expect(rejoined.id).toBe(original.id);
    expect(rejoined.token).toBe(original.token);

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(1);

    const roster = await em.find(GameSessionTeam, {});
    expect(roster).toHaveLength(2);
  });

  it('reuses the same team across sessions when the correct team code is given', async () => {
    const original = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const session2Id = await createSecondSession('GHIJKL');

    const rejoined = await teamService.join(session2Id, 'The Quizzards', {
      joinCode: 'GHIJKL',
      teamCode: original.code,
    });

    expect(rejoined.id).toBe(original.id);

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(1);
  });

  it('rejects a stale token from another session when the join code is also stale', async () => {
    const original = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });
    const session2Id = await createSecondSession('GHIJKL');

    await expect(
      teamService.join(session2Id, 'The Quizzards', {
        teamToken: original.token,
        joinCode: 'ABCDEF',
      }),
    ).rejects.toThrow(InvalidJoinCodeError);
  });

  it('rejects a duplicate team name in a different session without the team code', async () => {
    const session2Id = await createSecondSession('GHIJKL');

    await teamService.join(sessionId, 'The Quizzards', { joinCode: 'ABCDEF' });

    await expect(
      teamService.join(session2Id, 'The Quizzards', { joinCode: 'GHIJKL' }),
    ).rejects.toThrow(TeamCodeRequiredError);

    const rows = await em.find(Team, {});
    expect(rows).toHaveLength(1);
  });

  it('lists only the teams of the given session in join order', async () => {
    const session2Id = await createSecondSession('GHIJKL');
    const first = await teamService.join(sessionId, 'First Team', {
      joinCode: 'ABCDEF',
    });
    const second = await teamService.join(sessionId, 'Second Team', {
      joinCode: 'ABCDEF',
    });
    await teamService.join(session2Id, 'Other Session Team', {
      joinCode: 'GHIJKL',
    });

    const teams = await teamService.listForSession(sessionId);

    expect(teams).toEqual([
      { teamId: first.id, teamName: 'First Team' },
      { teamId: second.id, teamName: 'Second Team' },
    ]);
  });

  it('removes a team from the session roster on kick, connected or not', async () => {
    const team = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });

    await teamService.removeFromRoster(sessionId, team.id);

    expect(await teamService.listForSession(sessionId)).toEqual([]);
  });

  it('leaves the Team entity intact so a kicked team can still join another session', async () => {
    const session2Id = await createSecondSession('GHIJKL');
    const team = await teamService.join(sessionId, 'The Quizzards', {
      joinCode: 'ABCDEF',
    });

    await teamService.removeFromRoster(sessionId, team.id);
    const rejoined = await teamService.join(session2Id, 'The Quizzards', {
      teamToken: team.token,
      joinCode: 'GHIJKL',
    });

    expect(rejoined.id).toBe(team.id);
    expect(await teamService.listForSession(session2Id)).toEqual([
      { teamId: team.id, teamName: 'The Quizzards' },
    ]);
  });

  describe('getTeamCode', () => {
    it('returns the team id, name, and persistent join code', async () => {
      const team = await teamService.join(sessionId, 'The Quizzards', {
        joinCode: 'ABCDEF',
      });

      await expect(teamService.getTeamCode(team.id)).resolves.toEqual({
        teamId: team.id,
        teamName: 'The Quizzards',
        code: team.code,
      });
    });

    it('returns null for an unknown team id', async () => {
      await expect(teamService.getTeamCode(-1)).resolves.toBeNull();
    });
  });

  describe('listAll', () => {
    async function createBareTeam(name: string): Promise<Team> {
      const team = em.create(Team, {
        name,
        token: `${name}-token`,
        code: `${name}-code`,
      });
      await em.flush();
      return team;
    }

    /** A bonus award, so the team counts as having taken part once the session ends. */
    async function markPlayed(id: number, teamId: number): Promise<void> {
      em.create(BonusAward, {
        gameSession: em.getReference(GameSession, id),
        team: em.getReference(Team, teamId),
        category: 'custom',
        reason: 'Because',
        points: 1,
      });
      await em.flush();
    }

    async function endSession(id: number): Promise<void> {
      await em.nativeUpdate(GameSession, { id }, { status: 'ended' });
    }

    it('returns every team with its ended sessions played, including teams with none', async () => {
      const session2Id = await createSecondSession('GHIJKL');
      const soloTeam = await teamService.join(sessionId, 'Solo Team', {
        joinCode: 'ABCDEF',
      });
      const multiTeam = await teamService.join(sessionId, 'Multi Team', {
        joinCode: 'ABCDEF',
      });
      await teamService.join(session2Id, 'ignored', {
        teamToken: multiTeam.token,
        joinCode: 'GHIJKL',
      });
      const bareTeam = await createBareTeam('Bare Team');
      await markPlayed(sessionId, soloTeam.id);
      await markPlayed(sessionId, multiTeam.id);
      await markPlayed(session2Id, multiTeam.id);
      await endSession(sessionId);
      await endSession(session2Id);

      const result = await teamService.listAll({
        page: 1,
        pageSize: 20,
        sortBy: 'joinedAt',
        sortOrder: 'asc',
      });

      expect(result.total).toBe(3);
      expect(result.items).toEqual([
        expect.objectContaining({ id: soloTeam.id, sessionsJoined: 1 }),
        expect.objectContaining({ id: multiTeam.id, sessionsJoined: 2 }),
        expect.objectContaining({ id: bareTeam.id, sessionsJoined: 0 }),
      ]);
    });

    describe('quickfire-only teams', () => {
      const names = async (showQuickfireOnly?: boolean) =>
        (
          await teamService.listAll({
            page: 1,
            pageSize: 20,
            sortBy: 'joinedAt',
            sortOrder: 'asc',
            showQuickfireOnly,
          })
        ).items.map((item) => item.name);

      it('lists either the other teams or, when asked, only the teams whose every ended session was quickfire, and counts only the shown ones', async () => {
        const quickfireId = await createSecondSession('QFIRE1', 'quickfire');
        const quickfireOnly = await teamService.join(quickfireId, 'Fast Only', {
          joinCode: 'QFIRE1',
        });
        const mixed = await teamService.join(sessionId, 'Mixed', {
          joinCode: 'ABCDEF',
        });
        await teamService.join(quickfireId, 'ignored', {
          teamToken: mixed.token,
          joinCode: 'QFIRE1',
        });
        await createBareTeam('Never Played');
        await markPlayed(quickfireId, quickfireOnly.id);
        await markPlayed(quickfireId, mixed.id);
        await markPlayed(sessionId, mixed.id);
        await endSession(quickfireId);
        await endSession(sessionId);

        expect(await names()).toEqual(['Mixed', 'Never Played']);
        expect(await names(true)).toEqual(['Fast Only']);
        const total = async (showQuickfireOnly?: boolean) =>
          (
            await teamService.listAll({
              page: 1,
              pageSize: 20,
              sortBy: 'joinedAt',
              sortOrder: 'asc',
              showQuickfireOnly,
            })
          ).total;
        expect(await total()).toBe(2);
        expect(await total(true)).toBe(1);
        const searched = await teamService.listAll({
          page: 1,
          pageSize: 20,
          sortBy: 'joinedAt',
          sortOrder: 'asc',
          search: 'never',
        });
        expect(searched.items.map((item) => item.name)).toEqual([
          'Never Played',
        ]);
        expect(searched.total).toBe(1);
      });

      it('counts quickfire nights in sessions played but leaves them out of the average placing', async () => {
        const quickfireId = await createSecondSession('QFIRE1', 'quickfire');
        const mixed = await teamService.join(sessionId, 'Mixed', {
          joinCode: 'ABCDEF',
        });
        await teamService.join(quickfireId, 'ignored', {
          teamToken: mixed.token,
          joinCode: 'QFIRE1',
        });
        await markPlayed(sessionId, mixed.id);
        await markPlayed(quickfireId, mixed.id);
        await endSession(sessionId);
        await endSession(quickfireId);

        const { items } = await teamService.listAll({
          page: 1,
          pageSize: 20,
          sortBy: 'joinedAt',
          sortOrder: 'asc',
        });

        expect(items).toEqual([
          expect.objectContaining({
            sessionsJoined: 2,
            averagePlacing: 1,
          }),
        ]);
      });
    });

    it('does not count a lobby or running session until it ends', async () => {
      const team = await teamService.join(sessionId, 'Lobby Team', {
        joinCode: 'ABCDEF',
      });
      const items = async () =>
        (
          await teamService.listAll({
            page: 1,
            pageSize: 20,
            sortBy: 'joinedAt',
            sortOrder: 'asc',
          })
        ).items;

      expect(await items()).toEqual([
        expect.objectContaining({ id: team.id, sessionsJoined: 0 }),
      ]);

      await markPlayed(sessionId, team.id);
      await endSession(sessionId);

      expect(await items()).toEqual([
        expect.objectContaining({ id: team.id, sessionsJoined: 1 }),
      ]);
    });

    it('shows the same sessions played as the team history summary, for a kicked team and a lobby team', async () => {
      const session2Id = await createSecondSession('GHIJKL');
      const kicked = await teamService.join(sessionId, 'Kicked Team', {
        joinCode: 'ABCDEF',
      });
      const lobby = await teamService.join(session2Id, 'Lobby Team', {
        joinCode: 'GHIJKL',
      });
      const question = await seedQuestion(sessionId);
      em.create(Answer, {
        gameSession: em.getReference(GameSession, sessionId),
        question,
        team: em.getReference(Team, kicked.id),
        value: 'v',
        pointsAwarded: 5,
        gradedAt: new Date(),
        verdict: 'correct',
      });
      await em.flush();
      await teamService.removeFromRoster(sessionId, kicked.id);
      await endSession(sessionId);

      const { items } = await teamService.listAll({
        page: 1,
        pageSize: 20,
        sortBy: 'joinedAt',
        sortOrder: 'asc',
      });
      const history = buildHistory();

      for (const team of [kicked, lobby]) {
        const detail = await history.detail(team.id);
        expect(items.find((item) => item.id === team.id)?.sessionsJoined).toBe(
          detail!.summary.sessionsPlayed,
        );
      }
      expect(items.find((item) => item.id === kicked.id)?.sessionsJoined).toBe(
        1,
      );
      expect(items.find((item) => item.id === lobby.id)?.sessionsJoined).toBe(
        0,
      );
    });

    it('paginates: page 2 returns the next slice, with a stable total across pages', async () => {
      await teamService.join(sessionId, 'Team A', { joinCode: 'ABCDEF' });
      await teamService.join(sessionId, 'Team B', { joinCode: 'ABCDEF' });
      await teamService.join(sessionId, 'Team C', { joinCode: 'ABCDEF' });

      const page1 = await teamService.listAll({
        page: 1,
        pageSize: 2,
        sortBy: 'joinedAt',
        sortOrder: 'asc',
      });
      const page2 = await teamService.listAll({
        page: 2,
        pageSize: 2,
        sortBy: 'joinedAt',
        sortOrder: 'asc',
      });

      expect(page1.items.map((item) => item.name)).toEqual([
        'Team A',
        'Team B',
      ]);
      expect(page2.items.map((item) => item.name)).toEqual(['Team C']);
      expect(page1.total).toBe(3);
      expect(page2.total).toBe(3);
    });

    it('sorts by sessions played ascending, fewer ended sessions first', async () => {
      const session2Id = await createSecondSession('GHIJKL');
      const more = await teamService.join(sessionId, 'More Sessions', {
        joinCode: 'ABCDEF',
      });
      const fewer = await teamService.join(sessionId, 'Fewer Sessions', {
        joinCode: 'ABCDEF',
      });
      await teamService.join(session2Id, 'ignored', {
        teamToken: more.token,
        joinCode: 'GHIJKL',
      });
      await markPlayed(sessionId, more.id);
      await markPlayed(session2Id, more.id);
      await markPlayed(sessionId, fewer.id);
      await endSession(sessionId);
      await endSession(session2Id);

      const result = await teamService.listAll({
        page: 1,
        pageSize: 20,
        sortBy: 'sessionsJoined',
        sortOrder: 'asc',
      });

      expect(result.items.map((item) => item.id)).toEqual([fewer.id, more.id]);
    });

    describe('averagePlacing', () => {
      /** Plays an ended session where each named team is seated and scores the given points. */
      async function playEndedSession(
        scores: Record<string, number>,
        options: { leavers?: string[] } = {},
      ): Promise<void> {
        const quiz = em.create(Quiz, { title: 'Played Quiz' });
        const round = em.create(Round, {
          quiz,
          title: 'Round 1',
          orderIndex: 0,
        });
        const question = em.create(Question, {
          round,
          orderIndex: 0,
          type: 'free_text',
          prompt: 'Q',
          answer: 'a',
          points: 10,
        });
        playedSessions += 1;
        const session = em.create(GameSession, {
          quiz,
          joinCode: `PLAY${playedSessions}`,
          status: 'ended',
        });
        await em.flush();
        for (const [name, points] of Object.entries(scores)) {
          const team =
            (await em.findOne(Team, { name })) ??
            em.create(Team, {
              name,
              token: `${name}-token`,
              code: `${name}-code`,
            });
          if (!options.leavers?.includes(name)) {
            em.create(GameSessionTeam, { gameSession: session, team });
          }
          em.create(Answer, {
            gameSession: session,
            question,
            team,
            value: 'v',
            pointsAwarded: points,
            gradedAt: new Date(),
            verdict: points > 0 ? 'correct' : 'incorrect',
          });
          await em.flush();
        }
      }
      let playedSessions = 0;

      async function listByAveragePlacing(
        sortOrder: 'asc' | 'desc',
      ): Promise<Array<{ name: string; averagePlacing: number | null }>> {
        const result = await teamService.listAll({
          page: 1,
          pageSize: 20,
          sortBy: 'averagePlacing',
          sortOrder,
        });
        return result.items.map(({ name, averagePlacing }) => ({
          name,
          averagePlacing,
        }));
      }

      it('averages placings to one decimal, counts ties at the shared placing and leaves out left sessions', async () => {
        await playEndedSession({ Ace: 30, Bee: 20, Cat: 10 });
        await playEndedSession({ Ace: 20, Bee: 20, Cat: 10 });
        await playEndedSession({ Bee: 5, Ace: 1 }, { leavers: ['Ace'] });

        const items = await listByAveragePlacing('asc');

        // Ace: 1st, tied 1st (left session ignored) = 1.0; Bee: 2nd, tied 1st, 1st = 1.3; Cat: 3rd, 3rd = 3.0
        expect(items).toEqual([
          { name: 'Ace', averagePlacing: 1 },
          { name: 'Bee', averagePlacing: 1.3 },
          { name: 'Cat', averagePlacing: 3 },
        ]);
      });

      it('puts teams with no placing last when sorting ascending and descending', async () => {
        await playEndedSession({ Ace: 20, Bee: 10 });
        await createBareTeam('Bare');

        const asc = await listByAveragePlacing('asc');
        const desc = await listByAveragePlacing('desc');

        expect(asc.map((item) => item.name)).toEqual(['Ace', 'Bee', 'Bare']);
        expect(desc.map((item) => item.name)).toEqual(['Bee', 'Ace', 'Bare']);
        expect(asc[2].averagePlacing).toBeNull();
      });

      it('orders by placing, not by id, and keeps tied teams in id order', async () => {
        await playEndedSession({ Bee: 20, Ace: 30, Cat: 10, Dan: 10 });

        const asc = await listByAveragePlacing('asc');
        const desc = await listByAveragePlacing('desc');

        expect(asc.map((item) => item.name)).toEqual([
          'Ace',
          'Bee',
          'Cat',
          'Dan',
        ]);
        expect(desc.map((item) => item.name)).toEqual([
          'Cat',
          'Dan',
          'Bee',
          'Ace',
        ]);
      });

      it('orders teams with no placing by id after the placed ones, however they were created', async () => {
        await createBareTeam('Bare1');
        await playEndedSession({ Ace: 20, Bee: 10, Cat: 5 });
        await createBareTeam('Bare2');

        const asc = await listByAveragePlacing('asc');
        const desc = await listByAveragePlacing('desc');

        expect(asc.map((item) => item.name)).toEqual([
          'Ace',
          'Bee',
          'Cat',
          'Bare1',
          'Bare2',
        ]);
        expect(desc.map((item) => item.name)).toEqual([
          'Cat',
          'Bee',
          'Ace',
          'Bare1',
          'Bare2',
        ]);
      });

      it('paginates over the placing order', async () => {
        await playEndedSession({ Ace: 30, Bee: 20, Cat: 10 });

        const page2 = await teamService.listAll({
          page: 2,
          pageSize: 2,
          sortBy: 'averagePlacing',
          sortOrder: 'asc',
        });

        expect(page2.items.map((item) => item.name)).toEqual(['Cat']);
        expect(page2.total).toBe(3);
      });

      it('reports averagePlacing on the default sort too', async () => {
        await playEndedSession({ Ace: 20, Bee: 10 });

        const result = await teamService.listAll({
          page: 1,
          pageSize: 20,
          sortBy: 'joinedAt',
          sortOrder: 'asc',
        });

        expect(result.items.map((item) => item.averagePlacing)).toEqual([1, 2]);
      });
    });

    it('sorts by joinedAt ascending, oldest team first', async () => {
      await teamService.join(sessionId, 'Older Team', { joinCode: 'ABCDEF' });
      await teamService.join(sessionId, 'Newer Team', { joinCode: 'ABCDEF' });

      const result = await teamService.listAll({
        page: 1,
        pageSize: 20,
        sortBy: 'joinedAt',
        sortOrder: 'asc',
      });

      expect(result.items.map((item) => item.name)).toEqual([
        'Older Team',
        'Newer Team',
      ]);
    });

    describe('with a search', () => {
      const search = (term: string, sortBy: TeamsSortColumn = 'joinedAt') =>
        teamService.listAll({
          page: 1,
          pageSize: 1,
          sortBy,
          sortOrder: 'asc',
          search: term,
        });

      beforeEach(async () => {
        await createBareTeam('The Quizzards');
        await createBareTeam('quiz_masters');
        await createBareTeam('Trivia Newtons');
      });

      it('matches part of the name in any case and counts only the matches', async () => {
        const result = await search('QUIZ');

        expect(result.total).toBe(2);
        expect(result.items.map((item) => item.name)).toEqual([
          'The Quizzards',
        ]);
      });

      it('takes % and _ literally', async () => {
        expect((await search('quiz_')).total).toBe(1);
        expect((await search('%')).total).toBe(0);
      });

      it('filters the average-placing sort too', async () => {
        const result = await search('trivia', 'averagePlacing');

        expect(result.total).toBe(1);
        expect(result.items.map((item) => item.name)).toEqual([
          'Trivia Newtons',
        ]);
      });
    });
  });
});
