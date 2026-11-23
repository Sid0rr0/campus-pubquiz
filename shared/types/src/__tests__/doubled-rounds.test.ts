import { describe, expect, it } from 'vitest';
import {
  canBeDoubled,
  countedPoints,
  doubledRoundIds,
  doubledRoundIdsOfSession,
  doubledRoundIdsOfTeam,
  playsJokers,
  type DoublingPurchase,
} from '../doubled-rounds';

const extra = (roundId: number | null): DoublingPurchase => ({
  powerUp: 'extra_joker',
  roundId,
});

describe('doubledRoundIds', () => {
  it.each<[string, number | undefined, DoublingPurchase[], number[]]>([
    ['no joker and no purchases', undefined, [], []],
    ['joker only', 1, [], [1]],
    ['extra joker only', undefined, [extra(2)], [2]],
    ['joker and extra joker on different rounds', 1, [extra(2)], [1, 2]],
    ['joker and extra joker on the same round', 1, [extra(1)], [1]],
    ['several extra jokers', undefined, [extra(2), extra(3)], [2, 3]],
    [
      'question power-ups ignored',
      undefined,
      [{ powerUp: 'fifty_fifty', roundId: 4 }],
      [],
    ],
    ['an extra joker with no round ignored', 1, [extra(null)], [1]],
  ])('%s', (_name, jokerRoundId, purchases, expected) => {
    expect(doubledRoundIds(jokerRoundId, purchases)).toEqual(expected);
  });
});

describe('doubledRoundIdsOfTeam', () => {
  it("reads the team's joker and its own purchases only", () => {
    expect(
      doubledRoundIdsOfTeam(
        {
          7: { roundId: 1, source: 'chosen' },
          8: { roundId: 9, source: 'chosen' },
        },
        [
          { teamId: 7, ...extra(2) },
          { teamId: 8, ...extra(3) },
        ],
        7,
      ),
    ).toEqual([1, 2]);
  });

  it('lists only the extra jokers for a team with no joker', () => {
    expect(doubledRoundIdsOfTeam({}, [{ teamId: 7, ...extra(2) }], 7)).toEqual([
      2,
    ]);
  });
});

describe('doubledRoundIdsOfSession', () => {
  const joker = (roundId: number) => ({ roundId, source: 'chosen' as const });

  it.each<
    [
      string,
      Record<number, { roundId: number; source: 'chosen' }>,
      (DoublingPurchase & { teamId: number })[],
      number[],
    ]
  >([
    ['an empty session', {}, [], []],
    ['a joker only', { 7: joker(1) }, [], [1]],
    ['an extra joker only', {}, [{ teamId: 7, ...extra(2) }], [2]],
    [
      'a joker and an extra joker on one round',
      { 7: joker(1) },
      [{ teamId: 7, ...extra(1) }],
      [1],
    ],
    [
      'two teams doubling different rounds',
      { 7: joker(1), 8: joker(3) },
      [{ teamId: 9, ...extra(2) }],
      [1, 3, 2],
    ],
    [
      'a purchase that is not an extra joker',
      {},
      [{ teamId: 7, powerUp: 'fifty_fifty', roundId: 4 }],
      [],
    ],
  ])('%s', (_name, jokers, purchases, expected) => {
    expect(doubledRoundIdsOfSession(jokers, purchases)).toEqual(expected);
  });
});

const plain = { questions: [{ type: 'free_text' as const }] };
const withClue = {
  questions: [{ type: 'free_text' as const }, { type: 'clues' as const }],
};

describe('canBeDoubled', () => {
  it('doubles a round without a Clue question, never one with', () => {
    expect(canBeDoubled(plain)).toBe(true);
    expect(canBeDoubled(withClue)).toBe(false);
  });

  it('never doubles a round the quiz author marked not doubled', () => {
    expect(canBeDoubled({ ...plain, notDoubled: true })).toBe(false);
    expect(canBeDoubled({ ...plain, notDoubled: false })).toBe(true);
  });
});

describe('playsJokers', () => {
  const game = (jokersEnabled: boolean, rounds: (typeof plain)[]) => ({
    settings: { jokersEnabled },
    rounds,
  });

  it('plays with jokers when Jokers is on and some round can be a joker round', () => {
    expect(playsJokers(game(true, [withClue, plain]))).toBe(true);
  });

  it('plays without jokers when Jokers is off, or every round has a Clue question', () => {
    expect(playsJokers(game(false, [plain]))).toBe(false);
    expect(playsJokers(game(true, [withClue, withClue]))).toBe(false);
  });
});

describe('countedPoints', () => {
  it.each([
    [3, true, 6],
    [3, false, 3],
    [0, true, 0],
    [-2, true, -4],
    [-2, false, -2],
  ])('%i points, doubled %s → %i', (points, isDoubled, expected) => {
    expect(countedPoints(points, isDoubled)).toBe(expected);
  });
});
