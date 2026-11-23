import { JOKER_MULTIPLIER, type TeamJoker } from './joker';
import type { PowerUpId } from './power-ups';
import { QUESTION_KINDS } from './question-kind';
import type { QuestionType } from './question-types';

/** Whether a round can be doubled, by a joker or an extra joker: never a Not-doubled round (marked by the quiz author, or holding a Clue question). */
export function canBeDoubled(round: {
  notDoubled?: boolean;
  questions: readonly { type: QuestionType }[];
}): boolean {
  return (
    !round.notDoubled &&
    !round.questions.some((question) => QUESTION_KINDS[question.type].hasClues)
  );
}

/** Whether a session plays with jokers: the Jokers setting is on and some round can be a joker round (with none, the joker pick is skipped). */
// shortcut: read from the quiz as it is now, not stored when the pick is skipped, so a live edit that makes an all-Clue quiz's round eligible lets Previous from round 0's intro open a pick late; store the decision if that ever happens on a real night.
export function playsJokers(seededGame: {
  settings: { jokersEnabled: boolean };
  rounds: readonly Parameters<typeof canBeDoubled>[0][];
}): boolean {
  return (
    seededGame.settings.jokersEnabled && seededGame.rounds.some(canBeDoubled)
  );
}

/** A purchase, as far as doubling needs it: round power-ups carry a round id, question power-ups and blind purchases none. */
export interface DoublingPurchase {
  powerUp: PowerUpId;
  roundId: number | null;
}

/** The rounds a team doubles: its joker round and every round it bought an extra joker for, each once (no round counts more than double). */
export function doubledRoundIds(
  jokerRoundId: number | undefined,
  purchases: readonly DoublingPurchase[],
): number[] {
  const ids = purchases.flatMap((purchase) =>
    purchase.powerUp === 'extra_joker' && purchase.roundId !== null
      ? [purchase.roundId]
      : [],
  );
  return [
    ...new Set(jokerRoundId === undefined ? ids : [jokerRoundId, ...ids]),
  ];
}

/** Every round some team doubles, each once: `doubledRoundIdsOfTeam` over every team with a joker or a purchase. */
export function doubledRoundIdsOfSession(
  jokers: Readonly<Record<number, TeamJoker>>,
  purchases: readonly (DoublingPurchase & { teamId: number })[],
): number[] {
  const teamIds = new Set([
    ...Object.keys(jokers).map(Number),
    ...purchases.map((purchase) => purchase.teamId),
  ]);
  return [
    ...new Set(
      [...teamIds].flatMap((teamId) =>
        doubledRoundIdsOfTeam(jokers, purchases, teamId),
      ),
    ),
  ];
}

/** `doubledRoundIds` for one team, from a session's jokers and its purchase list. */
export function doubledRoundIdsOfTeam(
  jokers: Readonly<Record<number, TeamJoker>>,
  purchases: readonly (DoublingPurchase & { teamId: number })[],
  teamId: number,
): number[] {
  return doubledRoundIds(
    jokers[teamId]?.roundId,
    purchases.filter((purchase) => purchase.teamId === teamId),
  );
}

/**
 * An answer's points as they count towards a team's total: the stored points,
 * times `JOKER_MULTIPLIER` when the answer is in a Doubled round (ADR 0004).
 * The standings SQL (`standings.service.ts`) is its set-based twin; the parity
 * spec checks the two agree.
 */
export function countedPoints(
  pointsAwarded: number,
  isDoubled: boolean,
): number {
  return isDoubled ? pointsAwarded * JOKER_MULTIPLIER : pointsAwarded;
}
