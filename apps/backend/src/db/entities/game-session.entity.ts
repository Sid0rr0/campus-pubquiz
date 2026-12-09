import { Entity, ManyToOne, OptionalProps, Property } from '@mikro-orm/core';
import {
  DEFAULT_SESSION_SETTINGS,
  type GameStatus,
  type SessionSettings,
} from '@campus-pubquiz/types';
import { BaseEntity } from '@/db/entities/base.entity';
import { Quiz } from '@/db/entities/quiz.entity';
import { GameSessionRepository } from '@/db/repositories/game-session.repository';

@Entity({ tableName: 'game_sessions', repository: () => GameSessionRepository })
export class GameSession extends BaseEntity {
  [OptionalProps]?:
    | 'createdAt'
    | 'updatedAt'
    | 'status'
    | 'currentRoundIndex'
    | 'currentQuestionIndex'
    | 'revealIndex'
    | 'furthestOpenIndex'
    | 'isLeaderboardVisible'
    | 'isJoinOverlayVisible'
    | 'previousStatus'
    | 'settings'
    | 'name'
    | 'livePhaseKey'
    | 'phaseStartedAt'
    | 'phaseElapsedByKey'
    | 'openedQuestionIds'
    | 'revealedQuickfireQuestionIds'
    | 'highestClueShown'
    | 'questionOpenedAt'
    | 'speedRoundIds'
    | 'closedAt';

  @ManyToOne(() => Quiz, { deleteRule: 'cascade' })
  quiz!: Quiz;

  @Property({ type: 'text', unique: true })
  joinCode!: string;

  @Property({ type: 'text' })
  status: GameStatus = 'lobby';

  @Property({ default: 0 })
  currentRoundIndex: number = 0;

  @Property({ default: 0 })
  currentQuestionIndex: number = 0;

  @Property({ default: 0 })
  revealIndex: number = 0;

  @Property({ default: -1 })
  furthestOpenIndex: number = -1;

  @Property({ default: false })
  isLeaderboardVisible: boolean = false;

  @Property({ default: false })
  isJoinOverlayVisible: boolean = false;

  @Property({ type: 'text', nullable: true })
  previousStatus: GameStatus | null = null;

  @Property({ type: 'json' })
  settings: SessionSettings = DEFAULT_SESSION_SETTINGS;

  /** Custom display name set at creation or rename — null falls back to the quiz's own title (resolved by SessionsController/StatsService, not here). */
  @Property({ type: 'text', nullable: true })
  name: string | null = null;

  /** The timed-phase key currently "live" — see SessionState.livePhaseKey. */
  @Property({ type: 'text', nullable: true })
  livePhaseKey: string | null = null;

  /** Epoch-ms livePhaseKey's live segment started, stored as a real timestamp — see SessionState.phaseStartedAt. */
  @Property({ type: 'timestamptz', nullable: true })
  phaseStartedAt: Date | null = null;

  /** Final elapsed-ms for every superseded timed phase key — see SessionState.phaseElapsedByKey. */
  @Property({ type: 'json', default: '{}' })
  phaseElapsedByKey: Record<string, number> = {};

  /** Ids of every question that has opened in this session — see SessionState.openedQuestionIds. Null for a session saved before this was tracked. */
  @Property({ type: 'json', nullable: true })
  openedQuestionIds: number[] | null = null;

  /** Ids of the quickfire questions whose reveal has aired — see SessionState.revealedQuickfireQuestionIds. */
  @Property({ type: 'json', default: '[]' })
  revealedQuickfireQuestionIds: number[] = [];

  /** Question id -> the highest clue shown for a Clue question — see SessionState.highestClueShown. */
  @Property({ type: 'json', default: '{}' })
  highestClueShown: Record<number, number> = {};

  /** Question id -> epoch ms it first opened; see SessionState.questionOpenedAt. */
  @Property({ type: 'json', default: '{}' })
  questionOpenedAt: Record<number, number> = {};

  /**
   * The ids of the quiz's Speed rounds as this session plays them. Copied from
   * the quiz when the session is created and on every quiz save while the
   * session is unfinished (SeedService.syncSpeedRoundIds); an ended session
   * keeps its copy, so a later edit of the quiz never moves its scores.
   */
  @Property({ type: 'json', default: '[]' })
  speedRoundIds: number[] = [];

  /** When an admin closed this session (see GameStateService.closeSession); null while open. Closed sessions are not reloaded on boot. */
  @Property({ type: 'timestamptz', nullable: true })
  closedAt: Date | null = null;
}
