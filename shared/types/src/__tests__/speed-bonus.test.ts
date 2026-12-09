import { describe, expect, it } from 'vitest';
import {
  earnsSpeedBonus,
  SPEED_BONUS_TYPES,
  speedBonusTeamNames,
} from '../speed-bonus';

describe('earnsSpeedBonus', () => {
  it('races right answers only in a speed round', () => {
    expect(earnsSpeedBonus({ speedRound: true }, 'free_text')).toBe(true);
    expect(earnsSpeedBonus({ speedRound: false }, 'free_text')).toBe(false);
    expect(earnsSpeedBonus({}, 'multiple_choice')).toBe(false);
  });

  it('leaves out closest-guess and Clue questions, which already reward it', () => {
    expect(earnsSpeedBonus({ speedRound: true }, 'closest_guess')).toBe(false);
    expect(earnsSpeedBonus({ speedRound: true }, 'clues')).toBe(false);
    expect([...SPEED_BONUS_TYPES].sort()).toEqual([
      'free_text',
      'match',
      'multiple_choice',
      'number',
      'sort',
    ]);
  });
});

describe('speedBonusTeamNames', () => {
  const answer = (
    teamName: string,
    questionId: number,
    responseMs: number | null,
    speedBonus?: boolean,
  ) => ({
    questionId,
    teamId: 1,
    teamName,
    verdict: 'correct' as const,
    pointsAwarded: 1,
    responseMs,
    speedBonus,
  });

  it("names the question's bonus holders fastest first", () => {
    expect(
      speedBonusTeamNames(
        [
          answer('Slow', 1, 900, true),
          answer('No bonus', 1, 10, false),
          answer('Untimed', 1, null, true),
          answer('Fast', 1, 100, true),
          answer('Other question', 2, 50, true),
          answer('Absent flag', 1, 20),
        ],
        1,
      ),
    ).toEqual(['Fast', 'Slow', 'Untimed']);
  });
});
