import {
  Entity,
  Index,
  ManyToOne,
  OptionalProps,
  Property,
  Unique,
} from '@mikro-orm/core';
import type { Verdict } from '@campus-pubquiz/types';
import { BaseEntity } from '@/db/entities/base.entity';
import { GameSession } from '@/db/entities/game-session.entity';
import { Question } from '@/db/entities/question.entity';
import { Team } from '@/db/entities/team.entity';
import { AnswerRepository } from '@/db/repositories/answer.repository';

@Entity({ tableName: 'answers', repository: () => AnswerRepository })
@Unique({ properties: ['gameSession', 'question', 'team'] })
// listForTeam() (answer.service.ts) filters by (gameSession, team), which
// isn't a usable prefix of the unique index above (team is its 3rd column).
@Index({ properties: ['gameSession', 'team'] })
export class Answer extends BaseEntity {
  [OptionalProps]?:
    | 'createdAt'
    | 'updatedAt'
    | 'pointsAwarded'
    | 'gradedAt'
    | 'verdict'
    | 'responseMs'
    | 'clue'
    | 'speedBonus';

  @ManyToOne(() => GameSession, { deleteRule: 'cascade' })
  gameSession!: GameSession;

  @ManyToOne(() => Question, { deleteRule: 'cascade' })
  question!: Question;

  @ManyToOne(() => Team, { deleteRule: 'cascade' })
  team!: Team;

  @Property({ type: 'text' })
  value!: string;

  // Defaults to 0 (not graded yet, not "graded zero") — gradedAt below is
  // the authoritative "is this graded" signal, not this being non-zero.
  // 'float' not 'double': MikroORM v6.6's DoubleType.convertToJSValue does
  // `+value`, which is harmless here but 'float' avoids it on principle.
  @Property({ type: 'float', default: 0 })
  pointsAwarded: number = 0;

  @Property({ type: 'timestamptz', nullable: true })
  gradedAt: Date | null = null;

  // Written together with pointsAwarded and gradedAt on every grading path
  // (see Scoring's Verdict) — null exactly while gradedAt is.
  @Property({ type: 'text', nullable: true })
  verdict: Verdict | null = null;

  // When the team last changed its answer minus when the question first opened
  // (SessionState.questionOpenedAt) — null for answers submitted before
  // this column existed, or when the question had no tracked open time.
  @Property({ type: 'integer', nullable: true })
  responseMs: number | null = null;

  // Clue question only: the highest clue shown when the answer was created or
  // its value last changed (1-based); null for every other type.
  @Property({ type: 'integer', nullable: true })
  clue: number | null = null;

  // Speed round only: null while the question's speed bonuses are automatic
  // (worked out from the verdicts by speedBonusQuery); once the quiz master
  // changes one, every answer to the question holds whether it has one.
  @Property({ type: 'boolean', nullable: true })
  speedBonus: boolean | null = null;
}
