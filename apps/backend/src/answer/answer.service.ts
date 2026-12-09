import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import type {
  AnswerView,
  PowerUpId,
  ScoredQuestion,
  TeamAnswerView,
  Verdict,
} from '@campus-pubquiz/types';
import {
  clueToRecord,
  clueWorth,
  earnsSpeedBonus,
  fastestFirst,
  QUESTION_KINDS,
} from '@campus-pubquiz/types';
import { speedBonusQuery } from '@/standings/speed-bonus-query';
import { readQuestionPayload } from '@/db/question-payload';
import { Answer } from '@/db/entities/answer.entity';
import { SessionTeamBan } from '@/db/entities/session-team-ban.entity';
import { Team } from '@/db/entities/team.entity';
import { AnswerRepository } from '@/db/repositories/answer.repository';
import { SessionTeamBanRepository } from '@/db/repositories/session-team-ban.repository';
import { TeamRepository } from '@/db/repositories/team.repository';
import { PurchaseService } from '@/purchase/purchase.service';
import {
  type AnswerAdjustments,
  BANNED_GRADE,
  gradeByHand,
  gradeOnKeyFix,
  gradeOnSubmit,
  gradeOnWiderMarginBought,
  gradesAtLock,
  gradingStateOf,
  lockBatchWrites,
  speedScore,
  type GradeWrite,
  type StoredAnswerRow,
} from '@/answer/grading-policy';

export interface SubmittedAnswer {
  answerId: number;
  teamId: number;
  teamName: string;
  value: string;
  pointsAwarded: number;
  gradedAt: string | null;
  verdict: Verdict | null;
  clue: number | null;
  clueValue: number | null;
}

/** A hand grade the Grading policy turns down; its message is for the quiz master. */
export class AnswerGradeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnswerGradeRefusedError';
  }
}

/** A resubmission a Clue question refuses because a new clue has been shown since the answer was locked in; its message is for the team. */
export class AnswerLockedError extends Error {
  constructor() {
    super('Your answer is locked in: a new clue has been shown');
    this.name = 'AnswerLockedError';
  }
}

/** A question as grading sees it: the scoring inputs plus the id its answers hang off. SeededQuestion satisfies it. */
export type GradableQuestion = ScoredQuestion & { id: number };

type MergeField =
  | 'value'
  | 'updatedAt'
  | 'pointsAwarded'
  | 'gradedAt'
  | 'verdict'
  | 'responseMs'
  | 'clue';

const UNGRADED_MERGE_FIELDS: MergeField[] = [
  'value',
  'updatedAt',
  'responseMs',
  'clue',
];
const GRADED_MERGE_FIELDS: MergeField[] = [
  'value',
  'updatedAt',
  'clue',
  'pointsAwarded',
  'gradedAt',
  'verdict',
  'responseMs',
];

/** The grade columns a submit upserts, and the columns a conflict merges, for the policy's grade write. */
function upsertGradeOf(write: GradeWrite, now: Date) {
  switch (write.kind) {
    case 'set':
      return {
        values: {
          pointsAwarded: write.points,
          gradedAt: now,
          verdict: write.verdict,
        },
        mergeFields: GRADED_MERGE_FIELDS,
      };
    case 'clear':
      return {
        values: { pointsAwarded: 0, gradedAt: null, verdict: null },
        mergeFields: GRADED_MERGE_FIELDS,
      };
    case 'keep':
      return {
        // Stryker disable next-line ObjectLiteral: equivalent — the column defaults to 0, so a fresh insert reads the same without it.
        values: { pointsAwarded: 0 },
        mergeFields: UNGRADED_MERGE_FIELDS,
      };
  }
}

@Injectable()
export class AnswerService {
  constructor(
    @InjectRepository(Answer) private readonly answers: AnswerRepository,
    @InjectRepository(Team) private readonly teams: TeamRepository,
    @InjectRepository(SessionTeamBan)
    private readonly bans: SessionTeamBanRepository,
    private readonly purchases: PurchaseService,
  ) {}

  /** Stores a team's answer to `question` (the session's copy) and grades it as the Grading policy decides. */
  async submit(
    gameSessionId: number,
    question: GradableQuestion,
    teamId: number,
    value: string,
    responseMs: number | null = null,
    highestClueShown: number | null = null,
  ): Promise<SubmittedAnswer> {
    const questionId = question.id;
    // Whether this submission sets, clears or keeps the stored grade is the
    // Grading policy's call. The admin can grade an answer as soon as it
    // lands, well before the block locks, and a team can then revise it
    // (last-write-wins until lock): the policy decides what survives.
    const existing = await this.answers.findOne(
      { gameSession: gameSessionId, question: questionId, team: teamId },
      // Stryker disable next-line ArrayDeclaration,ObjectLiteral: a column projection; loading every column reads the same two.
      { fields: ['value', 'gradedAt', 'clue', 'responseMs'] },
    );
    const clue = clueToRecord(question, existing, value, highestClueShown);
    if (clue === 'frozen') throw new AnswerLockedError();
    const write = gradeOnSubmit(
      question,
      value,
      await this.adjustmentsFor(gameSessionId, questionId, teamId, clue),
      existing,
    );

    // upsert() bypasses the @Property({ onCreate/onUpdate }) hooks — set the
    // timestamps explicitly (see TeamService.addToRoster for the same fix).
    const now = new Date();
    const grade = upsertGradeOf(write, now);
    const answer = await this.answers.upsert(
      {
        gameSession: gameSessionId,
        question: questionId,
        team: teamId,
        value,
        // An answer's time is its last change: sending it again keeps it.
        responseMs:
          existing?.value === value ? existing.responseMs : responseMs,
        clue,
        ...grade.values,
        createdAt: now,
        updatedAt: now,
      },
      {
        onConflictFields: ['gameSession', 'question', 'team'],
        onConflictAction: 'merge',
        onConflictMergeFields: grade.mergeFields,
      },
    );

    // Stryker disable next-line ObjectLiteral: a column projection; loading every column reads the same name.
    const team = await this.teams.findOneOrFail(teamId, { fields: ['name'] });

    return {
      answerId: answer.id,
      teamId,
      teamName: team.name,
      value: answer.value,
      pointsAwarded: answer.pointsAwarded,
      gradedAt: answer.gradedAt?.toISOString() ?? null,
      verdict: answer.verdict,
      clue: answer.clue,
      clueValue:
        clue === null ? null : clueWorth(question.options?.length ?? 0, clue),
    };
  }

  /** The teams that bought a wider margin on the question: graded against the widened one. */
  private async adjustmentsFor(
    gameSessionId: number,
    questionId: number,
    teamId: number,
    clue: number | null,
  ): Promise<AnswerAdjustments> {
    return {
      clue,
      hasWiderMargin: (
        await this.widerMarginTeamIds(gameSessionId, questionId)
      ).has(teamId),
    };
  }

  private async widerMarginTeamIds(
    gameSessionId: number,
    questionId: number,
  ): Promise<Set<number>> {
    const bought = await this.purchases.listForQuestion(
      gameSessionId,
      questionId,
    );
    return new Set(
      bought
        .filter(({ powerUp }) => powerUp === 'wider_margin')
        .map(({ teamId }) => teamId),
    );
  }

  /** The rows as the policy reads them, each flagged when its team's margin is widened. */
  private async policyRows(
    gameSessionId: number,
    questionId: number,
    rows: readonly Answer[],
  ): Promise<StoredAnswerRow[]> {
    const wider = await this.widerMarginTeamIds(gameSessionId, questionId);
    return rows.map((row) => ({
      value: row.value,
      gradedAt: row.gradedAt,
      responseMs: row.responseMs,
      verdict: row.verdict,
      pointsAwarded: row.pointsAwarded,
      hasWiderMargin: wider.has(row.team.id),
      clue: row.clue,
    }));
  }

  async listForQuestion(
    gameSessionId: number,
    questionId: number,
  ): Promise<AnswerView[]> {
    return await this.viewsOf(
      gameSessionId,
      questionId,
      await this.findForQuestion(gameSessionId, questionId),
    );
  }

  /** `rows` (a question's answers) as admin answer views, each with the power-ups its team used on the question. */
  private async viewsOf(
    gameSessionId: number,
    questionId: number,
    rows: readonly Answer[],
  ): Promise<AnswerView[]> {
    const used = await this.purchases.listForQuestion(
      gameSessionId,
      questionId,
    );
    const isRace =
      rows.length > 0 && (await this.isRace(gameSessionId, rows[0]));
    const lit = isRace
      ? await this.speedBonusAnswerIds({ gameSessionId, questionId })
      : new Set<number>();
    const clueCounts = new Map<number, number>();
    const views = rows.map((row) =>
      toAnswerView(
        row,
        used
          .filter(({ teamId }) => teamId === row.team.id)
          .map((u) => u.powerUp),
        clueCounts,
        isRace ? lit.has(row.id) : null,
      ),
    );
    // A speed round question lists its answers in the order they came in.
    return isRace ? views.sort(fastestFirst) : views;
  }

  /** Whether the answer's question races for a Speed bonus in the session: its round is one of the session's speed rounds and its type earns one. */
  private async isRace(gameSessionId: number, row: Answer): Promise<boolean> {
    // Read past the identity map: SeedService.syncSpeedRoundIds writes the column in SQL.
    const session: { speed_round_ids: number[] } = await this.answers
      .getKnex()('game_sessions')
      .where('id', gameSessionId)
      .first('speed_round_ids');
    const speedRoundIds = session.speed_round_ids;
    return earnsSpeedBonus(
      { speedRound: speedRoundIds.includes(row.question.round.id) },
      row.question.type,
    );
  }

  /** Ids of the answers holding a Speed bonus in the session, narrowed to a question or a team. */
  private async speedBonusAnswerIds({
    gameSessionId,
    questionId,
    teamId,
  }: {
    gameSessionId: number;
    questionId?: number;
    teamId?: number;
  }): Promise<Set<number>> {
    const rows = (await speedBonusQuery(this.answers.getKnex(), {
      gameSessionIds: [gameSessionId],
      questionId,
      teamId,
    })) as { answer_id: number }[];
    return new Set(rows.map((row) => row.answer_id));
  }

  /**
   * IDs among `questionIds` that have at least one submitted answer still
   * missing `gradedAt` — the source of truth behind the "not yet graded"
   * gate/dot. `questionIds` is expected to already exclude closest_guess
   * questions (they grade themselves automatically); this method doesn't
   * care about type, it just reports what's ungraded.
   */
  async listUngradedQuestionIds(
    gameSessionId: number,
    questionIds: number[],
  ): Promise<number[]> {
    // Stryker disable next-line ConditionalExpression: equivalent — an empty `whereIn` below returns no rows, so the result is [] either way.
    if (questionIds.length === 0) return [];
    const knex = this.answers.getKnex();
    const rows = (await knex('answers')
      .where('game_session_id', gameSessionId)
      .whereIn('question_id', questionIds)
      .whereNull('graded_at')
      .distinct('question_id')) as { question_id: number }[];
    return rows.map((row) => row.question_id);
  }

  async listForTeam(
    gameSessionId: number,
    teamId: number,
  ): Promise<TeamAnswerView[]> {
    const [rows, lit] = await Promise.all([
      this.answers.find(
        { gameSession: gameSessionId, team: teamId },
        { populate: ['question'] },
      ),
      this.speedBonusAnswerIds({ gameSessionId, teamId }),
    ]);
    const clueCounts = new Map<number, number>();
    return rows.map((row) => ({
      speedBonus: lit.has(row.id),
      questionId: row.question.id,
      value: row.value,
      pointsAwarded: row.pointsAwarded,
      gradedAt: row.gradedAt?.toISOString() ?? null,
      verdict: row.verdict,
      clue: row.clue,
      clueValue: clueValueOf(row, clueCounts),
    }));
  }

  /** The id of the question a stored answer in this session is for; throws for an unknown answer. */
  async questionIdOf(gameSessionId: number, answerId: number): Promise<number> {
    const answer = await this.answers.findOneOrFail({
      id: answerId,
      gameSession: gameSessionId,
    });
    return answer.question.id;
  }

  /** Hand-grades a stored answer against `question`, the session's copy of the question it answers; throws if the answer is not to that question. */
  async grade(
    gameSessionId: number,
    answerId: number,
    question: GradableQuestion,
    pointsAwarded: number,
  ): Promise<void> {
    const answer = await this.answers.findOneOrFail({
      id: answerId,
      gameSession: gameSessionId,
      question: question.id,
    });
    // Whether this answer may be hand-graded yet, and its verdict, are the
    // Grading policy's call (a batch answer only once its batch has run).
    const write = gradeByHand(
      question,
      {
        gradedAt: answer.gradedAt,
        ...(await this.adjustmentsFor(
          gameSessionId,
          question.id,
          answer.team.id,
          answer.clue,
        )),
      },
      pointsAwarded,
    );
    if (write === 'refused') {
      throw new AnswerGradeRefusedError(
        `${question.type} answers can only be graded by hand once the block locks`,
      );
    }
    await this.applyWrites([answer], [write]);
  }

  /**
   * Regrade for a key fix: re-grades the stored answers to an already-shown
   * question after a live edit corrected its key, as the Grading policy
   * decides (auto rescores every answer, quickfire speed-scaled when
   * `quickfireTimerSeconds` is given; match-or-human grades new matches correct
   * and clears only automatic grades; batch re-runs only when
   * `hasBatchRun`). `previous` is the question as it stood before the edit.
   * Returns whether the question was rescored at all, and its answers (a
   * banned team's left out, so the closest-guess reveal never names it).
   */
  async regradeForKeyFix(
    gameSessionId: number,
    question: GradableQuestion,
    previous: ScoredQuestion,
    quickfireTimerSeconds: number | null,
    hasBatchRun: boolean,
  ): Promise<{ rescored: boolean; answers: AnswerView[] }> {
    const rows = await this.findForQuestion(gameSessionId, question.id);
    // A key fix puts the question's speed bonuses back to automatic.
    for (const row of rows) row.speedBonus = null;
    const gradable = await this.withoutBanned(gameSessionId, rows);
    const { rescored, writes } = gradeOnKeyFix({
      question,
      previous,
      rows: await this.policyRows(gameSessionId, question.id, gradable),
      quickfireTimerSeconds,
      hasBatchRun,
    });
    await this.applyWrites(gradable, writes);
    await this.answers.getEntityManager().flush();
    return {
      rescored,
      answers: await this.viewsOf(gameSessionId, question.id, gradable),
    };
  }

  /**
   * A team just bought a wider margin on `question`: grades its answer already
   * given against the widened margin. The widening only ever adds points, so a
   * grade at or above the new score (a moderator's higher mark) is kept.
   */
  async regradeForWiderMargin(
    gameSessionId: number,
    question: GradableQuestion,
    teamId: number,
  ): Promise<void> {
    const row = await this.answers.findOne({
      gameSession: gameSessionId,
      question: question.id,
      team: teamId,
    });
    if (!row) return;
    await this.applyWrites([row], [gradeOnWiderMarginBought(question, row)]);
  }

  /**
   * The quiz master gives or takes away a right answer's Speed bonus. The
   * first change makes the question manual: every answer to it stores whether
   * it holds one now, then this answer takes `speedBonus`. Throws for an
   * answer not to `question`, a question that earns no speed bonus, or an
   * answer that isn't right.
   */
  async setSpeedBonus(
    gameSessionId: number,
    answerId: number,
    question: GradableQuestion,
    speedBonus: boolean,
  ): Promise<void> {
    const rows = await this.findForQuestion(gameSessionId, question.id);
    const target = rows.find((row) => row.id === answerId);
    if (target === undefined) {
      throw new AnswerGradeRefusedError('This answer is not to that question');
    }
    if (!(await this.isRace(gameSessionId, target))) {
      throw new AnswerGradeRefusedError('This question earns no speed bonus');
    }
    if (target.verdict !== 'correct') {
      throw new AnswerGradeRefusedError(
        'Only a right answer can have a speed bonus',
      );
    }
    if (rows.every((row) => row.speedBonus === null)) {
      const lit = await this.speedBonusAnswerIds({
        gameSessionId,
        questionId: question.id,
      });
      for (const row of rows) row.speedBonus = lit.has(row.id);
    }
    target.speedBonus = speedBonus;
    await this.answers.getEntityManager().flush();
  }

  /** Applies the policy's grade writes (one per row), stamping one grading time per flush; keep is a no-op. */
  private async applyWrites(
    rows: readonly Answer[],
    writes: readonly GradeWrite[],
  ): Promise<void> {
    const now = new Date();
    // Stryker disable next-line BooleanLiteral: equivalent — flushing with nothing changed is a no-op.
    let isChanged = false;
    rows.forEach((row, index) => {
      const write = writes[index];
      if (write === undefined || write.kind === 'keep') return;
      isChanged = true;
      if (write.kind === 'set') {
        row.pointsAwarded = write.points;
        row.verdict = write.verdict;
        row.gradedAt = now;
      } else {
        row.pointsAwarded = 0;
        row.verdict = null;
        row.gradedAt = null;
      }
    });
    // Stryker disable next-line ConditionalExpression: equivalent — flushing with nothing changed is a no-op.
    if (isChanged) await this.answers.getEntityManager().flush();
  }

  /**
   * Grade at the lock: applies the Grading policy's batch for a question
   * graded when its block locks (the policy writes nothing once the stored
   * answers show the batch already ran, so a backend restart, which forgets
   * the in-memory summaries, never wipes the quiz master's overrides).
   * A team still banned at the lock has its answer graded incorrect for 0,
   * outside the batch. Returns the answers either way, a banned team's left out.
   */
  async gradeAtLock(
    gameSessionId: number,
    question: GradableQuestion,
  ): Promise<AnswerView[]> {
    const rows = await this.findForQuestion(gameSessionId, question.id);
    const banned = await this.bans.bannedTeamIds(gameSessionId);
    const gradable = rows.filter((row) => !banned.has(row.team.id));
    const bannedUngraded = rows.filter(
      (row) => banned.has(row.team.id) && row.gradedAt === null,
    );
    await this.applyWrites(gradable, lockBatchWrites(question, gradable));
    await this.applyWrites(
      bannedUngraded,
      bannedUngraded.map(() => BANNED_GRADE),
    );
    return await this.viewsOf(gameSessionId, question.id, gradable);
  }

  /**
   * A team was banned: grades every answer of its in the session still
   * without a grade incorrect for 0. Returns the questions it graded. Answers
   * waiting for the lock batch are left for gradeAtLock, which zeroes them
   * only if the team is still banned then: a grade here would make the batch
   * think it already ran once the ban is lifted.
   */
  async zeroUngradedForTeam(
    gameSessionId: number,
    teamId: number,
  ): Promise<number[]> {
    const rows = (
      await this.answers.find(
        { gameSession: gameSessionId, team: teamId, gradedAt: null },
        { populate: ['question'] },
      )
    ).filter((row) => !gradesAtLock(row.question));
    await this.applyWrites(
      rows,
      rows.map(() => BANNED_GRADE),
    );
    return rows.map((row) => row.question.id);
  }

  /** `rows` without a banned team's: automatic grading (lock batch, key fix, speed score) leaves those alone. */
  private async withoutBanned(
    gameSessionId: number,
    rows: Answer[],
  ): Promise<Answer[]> {
    const banned = await this.bans.bannedTeamIds(gameSessionId);
    return rows.filter((row) => !banned.has(row.team.id));
  }

  /** Every answer to one question, with its team and the question (one extra query, not one per answer), ordered by team name. */
  private findForQuestion(
    gameSessionId: number,
    questionId: number,
  ): Promise<Answer[]> {
    return this.answers.find(
      { gameSession: gameSessionId, question: questionId },
      {
        populate: ['team', 'question'],
        orderBy: { team: { name: 'asc' } },
      },
    );
  }

  /**
   * Scales a quickfire question's points by answer speed once it locks (the
   * formula lives in Scoring's speedMultiplier), reading each answer's
   * response time as stored at submit — measured from when the question first
   * opened and overwritten on every changed resubmission, so a team that
   * revises before lock is timed from its last change. `questionTimerSeconds` is the session's
   * configured `quickfireQuestionTimerSeconds` (the real, fixed timer), not
   * however long the question actually stayed open — so a manual early lock
   * doesn't distort the ratio; null (unlimited) means no scaling. Re-scores
   * every row against `question`, so a key corrected before lock counts —
   * wrong answers stay at 0 regardless of speed. Idempotent: scores are
   * recomputed from the stored value and response time, never from the
   * current pointsAwarded, so a redundant re-run can't compound the scaling.
   */
  async speedScoreAtLock(
    gameSessionId: number,
    question: GradableQuestion,
    questionTimerSeconds: number | null,
  ): Promise<void> {
    const rows = await this.withoutBanned(
      gameSessionId,
      await this.findForQuestion(gameSessionId, question.id),
    );
    await this.applyWrites(
      rows,
      speedScore(
        question,
        await this.policyRows(gameSessionId, question.id, rows),
        questionTimerSeconds,
      ),
    );
  }
}

/** An answer row as the admin's answer list shows it; the one place a stored answer becomes an admin answer view, its grading state asked of the Grading policy. */
function toAnswerView(
  row: Answer,
  powerUps: PowerUpId[],
  clueCounts: Map<number, number>,
  speedBonus: boolean | null,
): AnswerView {
  return {
    powerUps,
    speedBonus,
    responseMs: row.responseMs,
    answerId: row.id,
    teamId: row.team.id,
    teamName: row.team.name,
    value: row.value,
    pointsAwarded: row.pointsAwarded,
    gradingState: gradingStateOf(row.question, row),
    gradedAt: row.gradedAt?.toISOString() ?? null,
    verdict: row.verdict,
    clue: row.clue,
    clueValue: clueValueOf(row, clueCounts),
  };
}

/** What a right answer is worth at the clue the row was locked in on, from its question's clue count (parsed once per question into `clueCounts`); null for any other type. */
function clueValueOf(
  row: Answer,
  clueCounts: Map<number, number>,
): number | null {
  if (!QUESTION_KINDS[row.question.type].hasClues || row.clue === null) {
    return null;
  }
  let count = clueCounts.get(row.question.id);
  if (count === undefined) {
    count = readQuestionPayload(row.question).options?.length ?? 0;
    clueCounts.set(row.question.id, count);
  }
  return clueWorth(count, row.clue);
}
