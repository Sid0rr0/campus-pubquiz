import { QUESTION_KINDS } from './question-kind';
import type { ScoringAnswer } from './scoring-records';
import { QUESTION_TYPES, type QuestionType } from './question-types';

/** What a Speed bonus adds to an answer's points. */
export const SPEED_BONUS_POINTS = 0.5;

/** How many of the fastest right answers to a speed round question earn a Speed bonus (more on a tie for the last place). */
export const SPEED_BONUS_PLACES = 3;

/** The one line the big screen and phones show under a speed round's title. */
export const SPEED_ROUND_EXPLANATION = `The ${SPEED_BONUS_PLACES} fastest right answers to each question get +${SPEED_BONUS_POINTS}`;

/** The question types whose right answers can earn a Speed bonus. */
export const SPEED_BONUS_TYPES: readonly QuestionType[] = QUESTION_TYPES.filter(
  (type) => QUESTION_KINDS[type].earnsSpeedBonus,
);

/** Whether right answers to a question of `type` in `round` race for a Speed bonus. */
export function earnsSpeedBonus(
  round: { speedRound?: boolean },
  type: QuestionType,
): boolean {
  return (round.speedRound ?? false) && QUESTION_KINDS[type].earnsSpeedBonus;
}

/** Sort order for answers by response time, fastest first and untimed last. */
export function fastestFirst(
  a: { responseMs?: number | null },
  b: { responseMs?: number | null },
): number {
  return (
    (a.responseMs ?? Number.POSITIVE_INFINITY) -
    (b.responseMs ?? Number.POSITIVE_INFINITY)
  );
}

/** The teams holding a Speed bonus on `questionId`, fastest first. */
export function speedBonusTeamNames(
  answers: readonly ScoringAnswer[],
  questionId: number,
): string[] {
  return answers
    .filter((answer) => answer.questionId === questionId && answer.speedBonus)
    .sort(fastestFirst)
    .map((answer) => answer.teamName);
}
