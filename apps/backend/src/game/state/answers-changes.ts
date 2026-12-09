import {
  findQuestionOpenForAnswering,
  NOT_YOUR_TEAM_ANSWER_ERROR,
  type SessionState,
  type SubmitAnswerPayload,
} from '@campus-pubquiz/types';
import { NotFoundError } from '@mikro-orm/core';
import {
  AnswerGradeRefusedError,
  AnswerLockedError,
  AnswerService,
} from '@/answer/answer.service';
import type { BlockGradingService } from '@/game/state/block-grading.service';
import { SessionRefusal } from '@/game/state/errors/session-refusal.error';
import {
  BROADCAST_STATE_OUTCOME,
  connectedTeamIds,
  type SessionOutcome,
  unionTeamIds,
} from '@/game/state/session-outcome';
import type { SessionChange } from '@/game/state/session-write';
import { requireSeat } from '@/game/state/session-updates.util';

/**
 * The answers change module: builds the changes for a team submitting an
 * answer and the quiz master grading one by hand. Composed inside the game
 * state class, which hands each builder to the Session write module. It holds
 * neither, so a change can't run a write or call another event.
 */
export class AnswersChanges {
  constructor(
    private readonly answerService: AnswerService,
    private readonly grading: BlockGradingService,
  ) {}

  /**
   * A team's answer arrived from `socketId`. Refuses it when the question is
   * no longer open or the socket doesn't own the team's seat (both checked
   * before the answer is stored); otherwise measures the response time from
   * when the question first opened, stores the answer and runs the answer refresh, which
   * lists the submitting team so its phones get the saved answer in a team view.
   */
  async submit(
    session: SessionState,
    { teamId, questionId, value }: SubmitAnswerPayload,
    socketId: string,
  ): Promise<SessionChange<SessionOutcome>> {
    const question = findQuestionOpenForAnswering(session, questionId);
    if (question === undefined) {
      throw new SessionRefusal('Answers are locked for this question');
    }
    requireSeat(session, socketId, NOT_YOUR_TEAM_ANSWER_ERROR, teamId);

    const openedAt =
      session.questionOpenedAt[questionId] ?? session.phaseStartedAt;
    const responseMs = openedAt === null ? null : Date.now() - openedAt;
    try {
      await this.answerService.submit(
        session.seededGame.gameSessionId,
        question,
        teamId,
        value,
        responseMs,
        session.highestClueShown[questionId] ?? null,
      );
    } catch (error) {
      if (error instanceof AnswerLockedError) {
        throw new SessionRefusal(error.message);
      }
      throw error;
    }

    const refreshed = await this.refreshAnswers(session, questionId, {
      submitterTeamId: teamId,
    });
    return refreshed;
  }

  /**
   * An admin grades an answer by hand. Refuses what the answer service
   * refuses (an unknown answer, a closest_guess answer); otherwise runs the
   * answer refresh for the answer's question.
   */
  async grade(
    session: SessionState,
    answerId: number,
    pointsAwarded: number,
  ): Promise<SessionChange<SessionOutcome>> {
    const questionId = await this.refusingAnswerErrors(async () => {
      const question = await this.questionOfAnswer(session, answerId);
      await this.answerService.grade(
        session.seededGame.gameSessionId,
        answerId,
        question,
        pointsAwarded,
      );
      return question.id;
    });
    return await this.refreshAnswers(session, questionId, 'hand grade');
  }

  /**
   * The quiz master gives or takes away a right answer's Speed bonus. Refused
   * while the question still takes answers, and for what the answer service
   * refuses (not a speed round question, not a right answer); otherwise runs
   * the answer refresh, as a hand grade does.
   */
  async setSpeedBonus(
    session: SessionState,
    answerId: number,
    speedBonus: boolean,
  ): Promise<SessionChange<SessionOutcome>> {
    const questionId = await this.refusingAnswerErrors(async () => {
      const question = await this.questionOfAnswer(session, answerId);
      if (findQuestionOpenForAnswering(session, question.id)) {
        throw new SessionRefusal(
          'A speed bonus can change once the question is locked',
        );
      }
      await this.answerService.setSpeedBonus(
        session.seededGame.gameSessionId,
        answerId,
        question,
        speedBonus,
      );
      return question.id;
    });
    return await this.refreshAnswers(session, questionId, 'hand grade');
  }

  /** The session's copy of the question a stored answer is to; refuses one outside the session. */
  private async questionOfAnswer(session: SessionState, answerId: number) {
    const { gameSessionId, rounds } = session.seededGame;
    const questionId = await this.answerService.questionIdOf(
      gameSessionId,
      answerId,
    );
    const question = rounds
      .flatMap((round) => round.questions)
      .find(({ id }) => id === questionId);
    if (question === undefined) {
      throw new SessionRefusal(
        'This answer is not to a question in the session',
      );
    }
    return question;
  }

  /** Runs `step`, turning the answer module's own refusals into refusals for the quiz master; anything else (a lost database connection) is logged and answered generically. */
  private async refusingAnswerErrors<T>(step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (
        error instanceof AnswerGradeRefusedError ||
        error instanceof NotFoundError
      ) {
        throw new SessionRefusal(error.message);
      }
      throw error;
    }
  }

  /**
   * The change after an answer was stored or graded: the question's
   * answered-team ids and grading refresh, and the question named for a fresh
   * admin answer list. The only path either event takes to the Grading refresh.
   */
  private async refreshAnswers(
    started: SessionState,
    questionId: number,
    by: { submitterTeamId: number } | 'hand grade',
  ): Promise<SessionChange<SessionOutcome>> {
    const [answers, graded] = await Promise.all([
      this.answerService.listForQuestion(
        started.seededGame.gameSessionId,
        questionId,
      ),
      this.grading.gradesChanged(started, [questionId]),
    ]);
    // While Ask the room is offered an answer may make it ready for any team;
    // each team view carries only its own flag, never how many teams answered.
    const offersRoom =
      started.seededGame.settings.powerUps.ask_the_room.maxUses > 0;
    const answeredTeamIds = answers.map((answer) => answer.teamId);
    // A submitter's own other phones need the new answer even with Ask the room off.
    const roomTeamIds =
      findQuestionOpenForAnswering(graded, questionId) && offersRoom
        ? connectedTeamIds(graded)
        : [];
    // A hand grade changes the answering teams' grades.
    const gradedTeamIds = by === 'hand grade' ? answeredTeamIds : [];
    const changedTeamIds = unionTeamIds(
      roomTeamIds,
      gradedTeamIds,
      by === 'hand grade' ? [] : [by.submitterTeamId],
    );
    return {
      session: {
        ...graded,
        answeredTeamIdsByQuestion: {
          ...graded.answeredTeamIdsByQuestion,
          [questionId]: answeredTeamIds,
        },
      },
      outcome: {
        ...BROADCAST_STATE_OUTCOME,
        answerListQuestionIds: [questionId],
        changedTeamIds,
      },
    };
  }
}
