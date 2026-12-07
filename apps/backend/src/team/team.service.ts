import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { UniqueConstraintViolationException } from '@mikro-orm/core';
import {
  TEAM_BANNED_REFUSAL,
  type TeamBan,
  type TeamCodeView,
  type TeamListItem,
  type TeamRosterEntry,
  type TeamsListedPayload,
  type TeamsSortOrder,
} from '@campus-pubquiz/types';
import { GameSession } from '@/db/entities/game-session.entity';
import { GameSessionTeam } from '@/db/entities/game-session-team.entity';
import { SessionTeamBan } from '@/db/entities/session-team-ban.entity';
import { Team } from '@/db/entities/team.entity';
import { GameSessionRepository } from '@/db/repositories/game-session.repository';
import { GameSessionTeamRepository } from '@/db/repositories/game-session-team.repository';
import { SessionTeamBanRepository } from '@/db/repositories/session-team-ban.repository';
import { TeamRepository } from '@/db/repositories/team.repository';
import { generateJoinCode } from '@/db/join-code.util';
import { EndedSessionsRead } from '@/ended-sessions-read/ended-sessions-read';
import { averagePlacingOf } from '@/team/team-history.calc';
import { TeamHistoryService } from '@/team/team-history.service';
import type { TeamsQuery } from '@/team/teams-query.schema';

class TeamNameTakenError extends Error {
  constructor(teamName: string) {
    super(`Team name "${teamName}" is already taken`);
    this.name = 'TeamNameTakenError';
  }
}

export class TeamCodeRequiredError extends Error {
  constructor(teamName: string) {
    super(
      `Team name "${teamName}" is already registered — enter its team code to play as this team, or choose a different name. If you forgot the code, ask the moderator for the team code`,
    );
    this.name = 'TeamCodeRequiredError';
  }
}

export class TeamCodeAttemptsError extends Error {
  constructor() {
    super(
      'Too many wrong team codes for that name — wait ten minutes, or ask the moderator for the team code',
    );
    this.name = 'TeamCodeAttemptsError';
  }
}

/** Draws of a new team code before giving up on finding an unused one. */
const MAX_TEAM_CODE_ATTEMPTS = 5;

/** Wrong team codes allowed per team within one lockout window. */
const MAX_WRONG_TEAM_CODES = 10;
const TEAM_CODE_LOCKOUT_MS = 10 * 60 * 1000;

export class TeamBannedError extends Error {
  constructor() {
    super(TEAM_BANNED_REFUSAL);
    this.name = 'TeamBannedError';
  }
}

export class InvalidJoinCodeError extends Error {
  constructor() {
    super('Invalid game code — check the code on the screen and try again');
    this.name = 'InvalidJoinCodeError';
  }
}

interface TeamListRow {
  id: number;
  name: string;
  code: string;
  joinedAt: string | Date;
  sessionsJoined: string | number;
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/** Orders by average placing in the given direction, teams without one last either way (ties keep their id order). */
function sortByAveragePlacing(
  items: readonly TeamListItem[],
  sortOrder: TeamsSortOrder,
): TeamListItem[] {
  const direction = sortOrder === 'asc' ? 1 : -1;
  const placed = items.filter((item) => item.averagePlacing !== null);
  const unplaced = items.filter((item) => item.averagePlacing === null);
  placed.sort(
    (a, b) => direction * ((a.averagePlacing ?? 0) - (b.averagePlacing ?? 0)),
  );
  return [...placed, ...unplaced];
}

export interface TeamIdentity {
  id: number;
  name: string;
  token: string;
  code: string;
}

export interface JoinOptions {
  teamToken?: string;
  teamCode?: string;
  joinCode?: string;
}

@Injectable()
export class TeamService {
  /** Wrong team codes by team id, in the window that opened with the first one. In memory like every session (one backend), so a restart clears it. */
  private readonly wrongCodes = new Map<
    number,
    { count: number; since: number }
  >();

  constructor(
    @InjectRepository(Team) private readonly teams: TeamRepository,
    @InjectRepository(GameSession)
    private readonly gameSessions: GameSessionRepository,
    @InjectRepository(GameSessionTeam)
    private readonly gameSessionTeams: GameSessionTeamRepository,
    @InjectRepository(SessionTeamBan)
    private readonly bans: SessionTeamBanRepository,
    private readonly teamHistory: TeamHistoryService,
    private readonly endedSessions: EndedSessionsRead,
  ) {}

  async join(
    gameSessionId: number,
    teamName: string,
    options: JoinOptions = {},
  ): Promise<TeamIdentity> {
    const trimmedName = teamName.trim();
    const byToken = options.teamToken
      ? await this.teams.findOne({ token: options.teamToken })
      : null;
    if (byToken) return this.rejoinByToken(gameSessionId, byToken, options);

    await this.assertJoinCodeMatches(gameSessionId, options.joinCode);

    // Exact name first; otherwise case-insensitive, so "the quizzards" returning
    // to "The Quizzards" asks for the code instead of splitting the team. % and
    // _ are escaped so they match literally.
    const existingByName =
      (await this.teams.findOne({ name: trimmedName })) ??
      (await this.teams.findOne({
        name: { $ilike: escapeLike(trimmedName) },
      }));
    return existingByName
      ? this.joinByName(gameSessionId, existingByName, trimmedName, options)
      : this.createAndJoin(gameSessionId, trimmedName);
  }

  private async rejoinByToken(
    gameSessionId: number,
    existing: Team,
    options: JoinOptions,
  ): Promise<TeamIdentity> {
    if (!(await this.isOnRoster(gameSessionId, existing.id))) {
      // The token proves who they are, but entering a *new* event still
      // requires that event's own join code.
      await this.assertJoinCodeMatches(gameSessionId, options.joinCode);
      await this.addToRoster(gameSessionId, existing.id);
    }
    return this.toIdentity(existing);
  }

  private async joinByName(
    gameSessionId: number,
    existing: Team,
    trimmedName: string,
    options: JoinOptions,
  ): Promise<TeamIdentity> {
    const normalizedCode = options.teamCode?.trim().toUpperCase();
    if (normalizedCode) this.assertCodeAttemptsLeft(existing.id);
    if (!normalizedCode || normalizedCode !== existing.code) {
      if (normalizedCode) this.noteWrongCode(existing.id);
      throw new TeamCodeRequiredError(trimmedName);
    }
    this.wrongCodes.delete(existing.id);
    await this.addToRoster(gameSessionId, existing.id);
    return this.toIdentity(existing);
  }

  private async createAndJoin(
    gameSessionId: number,
    trimmedName: string,
  ): Promise<TeamIdentity> {
    try {
      const team = this.teams.create({
        name: trimmedName,
        token: randomUUID(),
        code: await this.unusedTeamCode(),
      });
      await this.teams.getEntityManager().persistAndFlush(team);
      await this.addToRoster(gameSessionId, team.id);
      return this.toIdentity(team);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new TeamNameTakenError(trimmedName);
      }
      throw error;
    }
  }

  async listForSession(gameSessionId: number): Promise<TeamRosterEntry[]> {
    const rows = await this.gameSessionTeams.find(
      { gameSession: gameSessionId },
      { populate: ['team'], orderBy: { createdAt: 'asc' } },
    );
    return rows.map((row) => ({
      teamId: row.team.id,
      teamName: row.team.name,
    }));
  }

  /** teamId -> side id for the roster teams that picked a side in this session. */
  async listSides(gameSessionId: number): Promise<Record<number, string>> {
    const rows = await this.gameSessionTeams.find(
      { gameSession: gameSessionId, sideId: { $ne: null } },
      { populate: ['team'] },
    );
    return Object.fromEntries(
      rows.flatMap((row) => (row.sideId ? [[row.team.id, row.sideId]] : [])),
    );
  }

  /** Stores the side a roster team picked. */
  async setSide(
    gameSessionId: number,
    teamId: number,
    sideId: string,
  ): Promise<void> {
    await this.gameSessionTeams.nativeUpdate(
      { gameSession: gameSessionId, team: teamId },
      { sideId },
    );
  }

  /** Clears every roster team's side (Versus turned off). */
  async clearSides(gameSessionId: number): Promise<void> {
    await this.gameSessionTeams.nativeUpdate(
      { gameSession: gameSessionId },
      { sideId: null },
    );
  }

  /** Every team that has ever registered, paginated and sorted server-side — the team directory, not scoped to one session. */
  async listAll({
    page,
    pageSize,
    sortBy,
    sortOrder,
    search,
    showQuickfireOnly = false,
  }: Omit<TeamsQuery, 'showQuickfireOnly'> & {
    showQuickfireOnly?: boolean;
  }): Promise<TeamsListedPayload> {
    const knex = this.gameSessionTeams.getKnex();
    const offset = (page - 1) * pageSize;
    const namePattern = `%${escapeLike(search ?? '')}%`;

    const sessionsPlayed = this.endedSessions.sessionsPlayedQuery();

    // A quickfire-only team has ended sessions, all of them quickfire.
    const matching = () => {
      const query = knex('teams as t')
        .leftJoin(sessionsPlayed.as('sp'), 'sp.team_id', 't.id')
        .where('t.name', 'ilike', namePattern);
      return showQuickfireOnly
        ? query.whereRaw('sp.sessions_played = sp.quickfire_played')
        : query.whereRaw(
            '(sp.team_id is null or sp.sessions_played <> sp.quickfire_played)',
          );
    };
    const teamRows = matching()
      .select('t.id', 't.name', 't.code', 't.created_at as joinedAt')
      .select(knex.raw('coalesce(sp.sessions_played, 0) as "sessionsJoined"'));

    // Placings come from the Standings per session, never from SQL, so the
    // average-placing order can't be done in the query: load every team,
    // sort in memory and slice the page.
    if (sortBy === 'averagePlacing') {
      const allRows = (await teamRows.orderBy('t.id', 'asc')) as TeamListRow[];
      const items = await this.withAveragePlacing(allRows);
      return {
        items: sortByAveragePlacing(items, sortOrder).slice(
          offset,
          offset + pageSize,
        ),
        total: items.length,
        page,
        pageSize,
      };
    }

    const orderColumn =
      sortBy === 'sessionsJoined'
        ? knex.raw('coalesce(sp.sessions_played, 0)')
        : 't.created_at';

    const [rows, [{ count: total }]] = await Promise.all([
      teamRows
        .orderBy(orderColumn, sortOrder)
        .orderBy('t.id', 'asc')
        .limit(pageSize)
        .offset(offset) as Promise<TeamListRow[]>,
      matching().count({ count: '*' }),
    ]);

    return {
      items: await this.withAveragePlacing(rows),
      total: Number(total),
      page,
      pageSize,
    };
  }

  private async withAveragePlacing(
    rows: readonly TeamListRow[],
  ): Promise<TeamListItem[]> {
    const results = await this.teamHistory.resultsForTeams(
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      joinedAt: new Date(row.joinedAt).toISOString(),
      sessionsJoined: Number(row.sessionsJoined),
      averagePlacing: averagePlacingOf(results.get(row.id) ?? []),
    }));
  }

  /** Looks up one team's persistent join code on demand — used by the "Show team code" admin action rather than being carried on every roster/game-state broadcast. */
  async getTeamCode(teamId: number): Promise<TeamCodeView | null> {
    const team = await this.teams.findOne({ id: teamId });
    if (!team) return null;
    return { teamId: team.id, teamName: team.name, code: team.code };
  }

  /** Removes a team from this session's roster (kick) — the Team entity itself, and its history, are untouched. */
  async removeFromRoster(gameSessionId: number, teamId: number): Promise<void> {
    await this.gameSessionTeams.nativeDelete({
      gameSession: gameSessionId,
      team: teamId,
    });
  }

  /** Bans a team from the session; banning it again changes nothing. */
  async ban(gameSessionId: number, teamId: number): Promise<void> {
    const now = new Date();
    await this.bans.upsert(
      {
        gameSession: gameSessionId,
        team: teamId,
        createdAt: now,
        updatedAt: now,
      },
      { onConflictFields: ['gameSession', 'team'], onConflictAction: 'ignore' },
    );
  }

  /** Lifts a team's ban from the session; the team rejoins on its own. */
  async unban(gameSessionId: number, teamId: number): Promise<void> {
    await this.bans.nativeDelete({ gameSession: gameSessionId, team: teamId });
  }

  /** The sessions a team is banned from that haven't ended or been closed, oldest ban first. */
  async bansOf(teamId: number): Promise<TeamBan[]> {
    const bans = await this.bans.find(
      {
        team: teamId,
        gameSession: { status: { $ne: 'ended' }, closedAt: null },
      },
      { populate: ['gameSession.quiz'], orderBy: { id: 'asc' } },
    );
    return bans.map(({ gameSession }) => ({
      gameSessionId: gameSession.id,
      sessionName: gameSession.name ?? gameSession.quiz.title,
    }));
  }

  private async isOnRoster(
    gameSessionId: number,
    teamId: number,
  ): Promise<boolean> {
    const row = await this.gameSessionTeams.findOne({
      gameSession: gameSessionId,
      team: teamId,
    });
    return Boolean(row);
  }

  /** Refuses a code guess for a team that already had its wrong ones this window, even a right guess: otherwise the lockout would still let a script keep trying. */
  private assertCodeAttemptsLeft(teamId: number): void {
    const entry = this.wrongCodes.get(teamId);
    if (!entry) return;
    if (Date.now() - entry.since >= TEAM_CODE_LOCKOUT_MS) {
      this.wrongCodes.delete(teamId);
    } else if (entry.count >= MAX_WRONG_TEAM_CODES) {
      throw new TeamCodeAttemptsError();
    }
  }

  private noteWrongCode(teamId: number): void {
    const entry = this.wrongCodes.get(teamId);
    this.wrongCodes.set(teamId, {
      count: (entry?.count ?? 0) + 1,
      since: entry?.since ?? Date.now(),
    });
  }

  /** A team code no team holds yet; the codes are random, so a repeat is rare and a few draws are plenty. */
  private async unusedTeamCode(): Promise<string> {
    for (let attempt = 0; attempt < MAX_TEAM_CODE_ATTEMPTS; attempt += 1) {
      const code = generateJoinCode();
      if (!(await this.teams.findOne({ code }))) return code;
    }
    throw new Error('Could not find an unused team code');
  }

  /** Adds a team to the roster; refused while the team is banned from the session. */
  private async addToRoster(
    gameSessionId: number,
    teamId: number,
  ): Promise<void> {
    if (await this.bans.isBanned(gameSessionId, teamId)) {
      throw new TeamBannedError();
    }
    // upsert() issues a raw INSERT ... ON CONFLICT, bypassing the
    // @Property({ onCreate/onUpdate }) hooks on TimestampedEntity — set the
    // timestamps explicitly or the not-null columns get sent as null.
    const now = new Date();
    await this.gameSessionTeams.upsert(
      {
        gameSession: gameSessionId,
        team: teamId,
        createdAt: now,
        updatedAt: now,
      },
      // Stryker disable next-line ArrayDeclaration: equivalent, without conflict fields the upsert falls back to the table's composite primary key, the same two columns.
      { onConflictFields: ['gameSession', 'team'], onConflictAction: 'ignore' },
    );
  }

  private toIdentity(team: Team): TeamIdentity {
    return { id: team.id, name: team.name, token: team.token, code: team.code };
  }

  private async assertJoinCodeMatches(
    gameSessionId: number,
    joinCode: string | undefined,
  ): Promise<void> {
    const normalized = joinCode?.trim().toUpperCase();
    // Stryker disable BlockStatement,CallExpression,ConditionalExpression: equivalent, no code at all fails the comparison below with the same error.
    if (!normalized) {
      throw new InvalidJoinCodeError();
    }
    // Stryker restore BlockStatement,CallExpression,ConditionalExpression
    // Stryker disable next-line ObjectLiteral,ArrayDeclaration: equivalent, a projection only loads less.
    const session = await this.gameSessions.findOne(gameSessionId, {
      fields: ['joinCode'],
    });
    if (!session || session.joinCode !== normalized) {
      throw new InvalidJoinCodeError();
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof UniqueConstraintViolationException;
  }
}
