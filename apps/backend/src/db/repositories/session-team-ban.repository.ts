import { EntityRepository } from '@mikro-orm/postgresql';
import type { SessionTeamBan } from '@/db/entities/session-team-ban.entity';

export class SessionTeamBanRepository extends EntityRepository<SessionTeamBan> {
  /** Whether the team is banned from the session. */
  async isBanned(gameSessionId: number, teamId: number): Promise<boolean> {
    return (await this.count({ gameSession: gameSessionId, team: teamId })) > 0;
  }

  /** The ids of the teams banned from the session. */
  async bannedTeamIds(gameSessionId: number): Promise<Set<number>> {
    const bans = await this.find({ gameSession: gameSessionId });
    return new Set(bans.map((ban) => ban.team.id));
  }
}
