import { Entity, ManyToOne, OptionalProps, Unique } from '@mikro-orm/core';
import { BaseEntity } from '@/db/entities/base.entity';
import { GameSession } from '@/db/entities/game-session.entity';
import { Team } from '@/db/entities/team.entity';
import { SessionTeamBanRepository } from '@/db/repositories/session-team-ban.repository';

/**
 * A team banned from one session: it can't rejoin until staff lift the ban,
 * and automatic re-grading leaves its answers alone. Kept apart from the
 * roster row, which the ban's kick deletes.
 */
@Entity({
  tableName: 'session_team_bans',
  repository: () => SessionTeamBanRepository,
})
@Unique({ properties: ['gameSession', 'team'] })
export class SessionTeamBan extends BaseEntity {
  [OptionalProps]?: 'createdAt' | 'updatedAt';

  @ManyToOne(() => GameSession, { deleteRule: 'cascade' })
  gameSession!: GameSession;

  @ManyToOne(() => Team, { deleteRule: 'cascade' })
  team!: Team;
}
