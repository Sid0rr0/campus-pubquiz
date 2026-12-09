import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import {
  DEFAULT_SESSION_SETTINGS,
  DEFAULT_STARTING_COINS,
  defaultPowerUpSettings,
  questionNotesOf,
  type QuizMode,
  rowToSeededQuestion,
  type SeededGame,
  type SeededRound,
  type SessionSettings,
  settingsForMode,
} from '@campus-pubquiz/types';
import { GameSession } from '@/db/entities/game-session.entity';
import { Question } from '@/db/entities/question.entity';
import { Quiz } from '@/db/entities/quiz.entity';
import { Round } from '@/db/entities/round.entity';
import { GameSessionRepository } from '@/db/repositories/game-session.repository';
import { QuestionRepository } from '@/db/repositories/question.repository';
import { QuizRepository } from '@/db/repositories/quiz.repository';
import { RoundRepository } from '@/db/repositories/round.repository';
import { readQuestionPayload } from '@/db/question-payload';
import { generateJoinCode } from '@/db/join-code.util';
import { HARDCODED_QUIZ } from '@/game/fixtures/hardcoded-quiz.fixture';
import type { CreatedGameSession } from '@/db/seed.types';

const STALE_ENDED_SESSION_MS = 24 * 60 * 60 * 1000;
/** What a row stored before "Versus" reads as: off with no sides. */
const VERSUS_OFF = { versusEnabled: false, versusSides: [] };

@Injectable()
export class SeedService {
  constructor(
    @InjectRepository(Quiz) private readonly quizzes: QuizRepository,
    @InjectRepository(Round) private readonly rounds: RoundRepository,
    @InjectRepository(Question)
    private readonly questions: QuestionRepository,
    @InjectRepository(GameSession)
    private readonly gameSessions: GameSessionRepository,
  ) {}

  /** Every session still open, oldest first, after closing ended ones nobody has touched for a day; the demo game on an empty database. */
  async seedOpenGames(): Promise<SeededGame[]> {
    // shortcut: an ended session untouched for a day counts as abandoned, raise it if staff review nights later than that.
    await this.gameSessions.nativeUpdate(
      {
        closedAt: null,
        status: 'ended',
        updatedAt: { $lt: new Date(Date.now() - STALE_ENDED_SESSION_MS) },
      },
      { closedAt: new Date() },
    );
    const open = await this.gameSessions.find(
      { closedAt: null },
      { orderBy: { createdAt: 'asc' } },
    );
    if (open.length === 0) {
      return (await this.gameSessions.count()) === 0
        ? [await this.createSeededGame()]
        : [];
    }
    const games: SeededGame[] = [];
    for (const row of open) {
      games.push(await this.loadGame(row.quiz.id, row.id, row.joinCode));
    }
    return games;
  }

  /** Marks a session closed so it is not reloaded on the next boot. */
  async markClosed(gameSessionId: number): Promise<void> {
    await this.gameSessions.nativeUpdate(
      { id: gameSessionId },
      { closedAt: new Date() },
    );
  }

  async createSession(
    quizId: number,
    settings: SessionSettings = DEFAULT_SESSION_SETTINGS,
    name?: string,
  ): Promise<CreatedGameSession> {
    const session = this.gameSessions.create({
      quiz: quizId,
      joinCode: generateJoinCode(),
      settings,
      name: name?.trim() || null,
    });
    await this.gameSessions.getEntityManager().persistAndFlush(session);
    await this.syncSpeedRoundIds([session.id]);
    return { gameSessionId: session.id, joinCode: session.joinCode };
  }

  /**
   * Copies each session's quiz's Speed rounds as they stand now into the
   * session (`speed_round_ids`). Run at creation and, on a quiz save, for the
   * unfinished sessions only: an ended session keeps the speed rounds it was
   * played with.
   */
  async syncSpeedRoundIds(gameSessionIds: readonly number[]): Promise<void> {
    if (gameSessionIds.length === 0) return;
    await this.gameSessions
      .getKnex()
      .raw(
        `update game_sessions gs set speed_round_ids = coalesce((select jsonb_agg(r.id order by r.order_index) from rounds r where r.quiz_id = gs.quiz_id and r.speed_round), '[]'::jsonb) where gs.id = any(?)`,
        [[...gameSessionIds]],
      );
  }

  /** Merges the given settings into an existing session's row — the lobby-settings-update flow's persistence step. */
  async updateSettings(
    gameSessionId: number,
    settings: SessionSettings,
  ): Promise<void> {
    const gameSessionRow = await this.gameSessions.findOneOrFail(gameSessionId);
    gameSessionRow.settings = settings;
    await this.gameSessions.getEntityManager().persistAndFlush(gameSessionRow);
  }

  async loadGame(
    quizId: number,
    gameSessionId: number,
    joinCode: string,
  ): Promise<SeededGame> {
    const gameSessionRow = await this.gameSessions.findOneOrFail(gameSessionId);
    const quiz = await this.quizzes.findOneOrFail(quizId);
    const rounds = await this.loadQuizRounds(quizId);

    return {
      quizId,
      gameSessionId,
      joinCode,
      quizTitle: quiz.title,
      quizMode: quiz.mode,
      customName: gameSessionRow.name,
      startedAt: gameSessionRow.createdAt,
      rounds,
      // Sessions stored before the "Collect feedback" / "Fun facts" settings have no such field: they count as on.
      // The quiz's mode then switches off what it disallows, whatever the stored row says.
      settings: settingsForMode(quiz.mode, {
        // Before "Versus", a stored row has neither field: it reads as off with no sides.
        ...(VERSUS_OFF as Partial<SessionSettings>),
        ...gameSessionRow.settings,
        collectFeedback: gameSessionRow.settings.collectFeedback ?? true,
        funFactsEnabled: gameSessionRow.settings.funFactsEnabled ?? true,
        // ...and before the "Jokers" setting, jokers are off.
        jokersEnabled: gameSessionRow.settings.jokersEnabled ?? false,
        // ...and before "Show in the game list", the session is listed.
        listed: gameSessionRow.settings.listed ?? true,
        // ...and before power-ups, they are off with the default table.
        powerUpsEnabled: gameSessionRow.settings.powerUpsEnabled ?? false,
        startingCoins:
          gameSessionRow.settings.startingCoins ?? DEFAULT_STARTING_COINS,
        powerUps:
          gameSessionRow.settings.powerUps ??
          defaultPowerUpSettings(gameSessionRow.settings.showRoundOverview),
      }),
    };
  }

  async quizMode(quizId: number): Promise<QuizMode> {
    return (await this.quizzes.findOneOrFail(quizId)).mode;
  }

  /** A quiz's rounds as a session's seeded game holds them — read-only and needing no session row, so a quiz preview and a session can't hold the quiz differently. */
  async loadQuizRounds(quizId: number): Promise<SeededRound[]> {
    const { mode } = await this.quizzes.findOneOrFail(quizId);
    const roundRows = await this.rounds.find(
      { quiz: quizId },
      { orderBy: { orderIndex: 'asc' } },
    );

    const rounds: SeededRound[] = [];
    for (const roundRow of roundRows) {
      const questionRows = await this.questions.find(
        { round: roundRow.id },
        { orderBy: { orderIndex: 'asc' } },
      );

      rounds.push({
        id: roundRow.id,
        title: roundRow.title,
        breakAfter: roundRow.breakAfter,
        quickfire: mode === 'quickfire',
        category: roundRow.category ?? undefined,
        author: roundRow.author ?? undefined,
        note: roundRow.note ?? undefined,
        showNoteOnScreen: roundRow.showNoteOnScreen,
        notDoubled: roundRow.notDoubled,
        speedRound: roundRow.speedRound,
        questions: questionRows.map((row) =>
          rowToSeededQuestion(row, readQuestionPayload(row)),
        ),
        questionNotesById: Object.fromEntries(
          questionRows.map((row) => [row.id, questionNotesOf(row.notes)]),
        ),
        questionIdsWithNotesAtReveal: questionRows
          .filter((row) => row.showNotesAtReveal)
          .map((row) => row.id),
      });
    }

    return rounds;
  }

  private async createSeededGame(): Promise<SeededGame> {
    const quiz = this.quizzes.create({ title: HARDCODED_QUIZ.title });
    await this.quizzes.getEntityManager().persistAndFlush(quiz);

    const rounds: SeededRound[] = [];
    for (const [roundIndex, round] of HARDCODED_QUIZ.rounds.entries()) {
      const roundRow = this.rounds.create({
        quiz,
        title: round.title,
        orderIndex: roundIndex,
        breakAfter: round.breakAfter,
      });
      await this.rounds.getEntityManager().persistAndFlush(roundRow);

      const questions: SeededRound['questions'] = [];
      for (const [questionIndex, question] of round.questions.entries()) {
        const questionRow = this.questions.create({
          round: roundRow,
          orderIndex: questionIndex,
          type: question.type,
          prompt: question.prompt,
          answer: question.answer,
          payload: {
            options: question.options,
            matchTargets: question.matchTargets,
            mediaUrl: question.mediaUrl,
            answerMediaUrl: question.answerMediaUrl,
          },
          points: question.points,
        });
        await this.questions.getEntityManager().persistAndFlush(questionRow);

        questions.push(
          rowToSeededQuestion(questionRow, readQuestionPayload(questionRow)),
        );
      }

      rounds.push({
        id: roundRow.id,
        title: roundRow.title,
        breakAfter: roundRow.breakAfter,
        quickfire: quiz.mode === 'quickfire',
        showNoteOnScreen: roundRow.showNoteOnScreen,
        notDoubled: roundRow.notDoubled,
        speedRound: roundRow.speedRound,
        questions,
        // The hardcoded fixture carries no notes — matches what a subsequent
        // loadGame() would read back (Question.notes defaults to null),
        // so seed()'s result stays identical whether it just created this
        // game or is resuming an already-seeded one.
        questionNotesById: Object.fromEntries(
          questions.map((question) => [question.id, null]),
        ),
        questionIdsWithNotesAtReveal: [],
      });
    }

    const session = await this.createSession(quiz.id);
    const sessionRow = await this.gameSessions.findOneOrFail(
      session.gameSessionId,
    );

    return {
      quizId: quiz.id,
      gameSessionId: session.gameSessionId,
      joinCode: session.joinCode,
      quizTitle: quiz.title,
      quizMode: quiz.mode,
      customName: sessionRow.name,
      startedAt: sessionRow.createdAt,
      rounds,
      settings: DEFAULT_SESSION_SETTINGS,
    };
  }
}
