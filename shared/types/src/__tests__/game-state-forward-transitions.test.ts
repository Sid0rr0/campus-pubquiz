import { describe, expect, it } from 'vitest';
import {
  getNextGameState,
  type GameContext,
  type GameProgress,
} from '../game-state';
import {
  quickfireRoundAfterNormalRound,
  quickfireRoundBeforeNormalRound,
  lobby,
  twoRoundsWithBreakAfterSecond,
} from './game-state-fixtures';

describe('getNextGameState — forward (ADVANCE) transitions', () => {
  it('starts the quiz into the rules screen before any question opens', () => {
    const next = getNextGameState(
      lobby,
      'START_QUIZ',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'rules',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it("shows round 0's intro card when advancing past the rules screen (showRoundOverview off/undefined)", () => {
    const rules: GameProgress = { ...lobby, status: 'rules' };
    const next = getNextGameState(
      rules,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'round_intro',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it('shows the round_overview screen when advancing past rules with showRoundOverview enabled', () => {
    const rules: GameProgress = { ...lobby, status: 'rules' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showRoundOverview: true,
    };
    const next = getNextGameState(rules, 'ADVANCE', context);
    expect(next).toEqual({
      status: 'round_overview',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it('shows the power-up overview between the rules and the round overview when power-ups are offered', () => {
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showPowerUpOverview: true,
      showRoundOverview: true,
    };
    const rules: GameProgress = { ...lobby, status: 'rules' };
    const overview = getNextGameState(rules, 'ADVANCE', context);
    expect(overview).toMatchObject({
      status: 'power_up_overview',
      roundIndex: 0,
      questionIndex: 0,
    });
    expect(getNextGameState(overview, 'ADVANCE', context).status).toBe(
      'round_overview',
    );
  });

  it("goes from the power-up overview straight to round 0's intro with the round overview off", () => {
    const powerUps: GameProgress = { ...lobby, status: 'power_up_overview' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showPowerUpOverview: true,
    };
    expect(getNextGameState(powerUps, 'ADVANCE', context).status).toBe(
      'round_intro',
    );
  });

  it("shows round 0's intro card when advancing past round_overview", () => {
    const roundOverview: GameProgress = { ...lobby, status: 'round_overview' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showRoundOverview: true,
    };
    const next = getNextGameState(roundOverview, 'ADVANCE', context);
    expect(next).toEqual({
      status: 'round_intro',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it('moves from round_overview to the joker pick when jokers are on', () => {
    const roundOverview: GameProgress = { ...lobby, status: 'round_overview' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showRoundOverview: true,
      jokersEnabled: true,
    };
    const next = getNextGameState(roundOverview, 'ADVANCE', context);
    expect(next).toMatchObject({
      status: 'joker_pick',
      roundIndex: 0,
      questionIndex: 0,
      revealIndex: 0,
    });
  });

  it("moves from the joker pick to round 0's intro card", () => {
    const jokerPick: GameProgress = { ...lobby, status: 'joker_pick' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showRoundOverview: true,
      jokersEnabled: true,
    };
    const next = getNextGameState(jokerPick, 'ADVANCE', context);
    expect(next).toMatchObject({
      status: 'round_intro',
      roundIndex: 0,
      questionIndex: 0,
      revealIndex: 0,
    });
  });

  it('takes the unchanged path past round_overview when jokers are off', () => {
    const roundOverview: GameProgress = { ...lobby, status: 'round_overview' };
    const context: GameContext = {
      ...twoRoundsWithBreakAfterSecond,
      showRoundOverview: true,
      jokersEnabled: false,
    };
    expect(getNextGameState(roundOverview, 'ADVANCE', context).status).toBe(
      'round_intro',
    );
  });

  it('opens the first question of the round when advancing past its intro card', () => {
    const roundIntro: GameProgress = { ...lobby, status: 'round_intro' };
    const next = getNextGameState(
      roundIntro,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'question_open',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it('advances to the next question within the same round while answers stay open', () => {
    const open: GameProgress = {
      status: 'question_open',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      open,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'question_open',
      roundIndex: 0,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 0,
      // Just opened for the first time — furthestOpenIndex tracks forward
      // with it, block position 1 (round 0's second question).
      furthestOpenIndex: 1,
    });
  });

  it("shows the next round's intro card when the finished round has breakAfter: false", () => {
    const open: GameProgress = {
      status: 'question_open',
      roundIndex: 0,
      questionIndex: 1, // last question of round 0 (questionCount: 2)
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      open,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'round_intro',
      roundIndex: 1,
      questionIndex: 0,
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    });
  });

  it('enters the locking countdown when the finished round has breakAfter: true', () => {
    const open: GameProgress = {
      status: 'question_open',
      roundIndex: 1,
      questionIndex: 1, // last question of round 1 (breakAfter: true)
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      open,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next.status).toBe('locking');
    expect(next.roundIndex).toBe(1);
    expect(next.questionIndex).toBe(1);
  });

  it("enters break_intro once the locking countdown is advanced past, pinned to the block's last question", () => {
    const locking: GameProgress = {
      status: 'locking',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      locking,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({ ...locking, status: 'break_intro', revealIndex: 3 }); // last of 4 questions in the 2-round block
  });

  it('skips straight to reveal_intro when Advance is pressed from break_intro, already pinned to the last question', () => {
    const breakIntro: GameProgress = {
      status: 'break_intro',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 3,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      breakIntro,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      ...breakIntro,
      status: 'reveal_intro',
      revealIndex: 0,
    });
  });

  it('steps forward one question at a time from break, mirroring Previous, instead of leaving straight to reveal', () => {
    // Browsed back (via Previous) to the block's first question — advancing
    // from here should return to the next question in the same block, not
    // re-attempt to leave the whole block into reveal.
    const grading: GameProgress = {
      status: 'break',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      grading,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({ ...grading, revealIndex: 1 });
  });

  it('pauses on the next round title card when stepping forward from break crosses a round boundary', () => {
    // revealIndex 1 is round 0's last question; the next position (2) is
    // round 1's first — mirroring how advanceFromReveal pauses on
    // reveal_intro at the same crossing.
    const grading: GameProgress = {
      status: 'break',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 1,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      grading,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      ...grading,
      status: 'break_round_intro',
      revealIndex: 2,
    });
  });

  it("moves from break to a reveal round intro card once Advance is pressed from the block's last question, before any answer is shown", () => {
    const grading: GameProgress = {
      status: 'break',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 3,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      grading,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next.status).toBe('reveal_intro');
    expect(next.revealIndex).toBe(0);
  });

  it('does not trip the ungraded-answers gate by walking Previous then Advance back to the same break position', () => {
    // Regression for the bug where browsing backward with Previous and then
    // pressing Advance re-attempted the full "leave break" transition on
    // every click, permanently blocking on ungraded answers even though the
    // admin never intended to leave the block. revealIndex 1 (round 0's
    // second question) isn't the first question of its round, so Previous
    // just decrements and Advance should land right back where it started.
    const grading: GameProgress = {
      status: 'break',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 1,
      furthestOpenIndex: 0,
    };
    const afterPrevious = getNextGameState(
      grading,
      'PREVIOUS',
      twoRoundsWithBreakAfterSecond,
    );
    expect(afterPrevious).toEqual({ ...grading, revealIndex: 0 });

    const afterAdvance = getNextGameState(
      afterPrevious,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(afterAdvance).toEqual(grading);
  });

  it('moves from a reveal round intro card into reveal once Advance is pressed again, same position', () => {
    const revealIntro: GameProgress = {
      status: 'reveal_intro',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      revealIntro,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({ ...revealIntro, status: 'reveal' });
  });

  it('steps to the next question within reveal while staying in the same round', () => {
    const revealing: GameProgress = {
      status: 'reveal',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 2, // round 1's first question within the 2-round block
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      revealing,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'reveal',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 3,
      furthestOpenIndex: 0,
    });
  });

  it("shows the next round's own intro card when reveal crosses a round boundary within the same block", () => {
    const revealing: GameProgress = {
      status: 'reveal',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 1, // round 0's last question within the 2-round block
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      revealing,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next).toEqual({
      status: 'reveal_intro',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 2, // round 1's first question
      furthestOpenIndex: 0,
    });
  });

  it('ends the quiz from reveal once the last question of the last block has been shown', () => {
    const revealing: GameProgress = {
      status: 'reveal',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 3, // last of 4 questions in the 2-round block
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      revealing,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next.status).toBe('ended');
    // revealIndex is left untouched (not reset to 0) so PREVIOUS can restore
    // this exact 'reveal' position without recomputation.
    expect(next.revealIndex).toBe(3);
    expect(next.previousStatus).toBe('reveal');
  });

  it('shows the leaderboard immediately when advancing past the last reveal question ends the quiz', () => {
    const revealing: GameProgress = {
      status: 'reveal',
      roundIndex: 1,
      questionIndex: 1,
      isLeaderboardVisible: false,
      revealIndex: 3, // last of 4 questions in the 2-round block
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(
      revealing,
      'ADVANCE',
      twoRoundsWithBreakAfterSecond,
    );
    expect(next.isLeaderboardVisible).toBe(true);
  });

  it("shows the next round's intro card from reveal once the last question of the finished block has been shown, with the leaderboard up first", () => {
    const threeRounds: GameContext = {
      rounds: [
        { questionCount: 1, breakAfter: true },
        { questionCount: 1, breakAfter: false },
        { questionCount: 1, breakAfter: true },
      ],
    };
    const revealing: GameProgress = {
      status: 'reveal',
      roundIndex: 0,
      questionIndex: 0,
      isLeaderboardVisible: false,
      revealIndex: 0, // round 0 alone is a 1-question block
      furthestOpenIndex: 0,
    };
    const next = getNextGameState(revealing, 'ADVANCE', threeRounds);
    expect(next).toEqual({
      status: 'round_intro',
      roundIndex: 1,
      questionIndex: 0,
      // Standings show first, same as the final leaderboard on 'ended' —
      // TOGGLE_LEADERBOARD reveals the round_intro card underneath.
      isLeaderboardVisible: true,
      revealIndex: 0,
      furthestOpenIndex: -1,
    });
  });

  describe('quickfire rounds', () => {
    it('locks a quickfire question immediately, even mid-round', () => {
      const open: GameProgress = {
        status: 'question_open',
        roundIndex: 1,
        questionIndex: 1,
        isLeaderboardVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 1,
      };
      const next = getNextGameState(
        open,
        'ADVANCE',
        quickfireRoundAfterNormalRound,
      );
      expect(next).toEqual({ ...open, status: 'locking' });
    });

    it('collapses locking straight to reveal, skipping break/reveal_intro entirely', () => {
      const locking: GameProgress = {
        status: 'locking',
        roundIndex: 1,
        questionIndex: 0,
        isLeaderboardVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 0,
      };
      const next = getNextGameState(
        locking,
        'ADVANCE',
        quickfireRoundAfterNormalRound,
      );
      expect(next).toEqual({ ...locking, status: 'reveal', revealIndex: 0 });
    });

    it('advances from a mid-round reveal straight into the next question behind the leaderboard, no round_intro', () => {
      const revealing: GameProgress = {
        status: 'reveal',
        roundIndex: 1,
        questionIndex: 0,
        isLeaderboardVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 0,
      };
      const next = getNextGameState(
        revealing,
        'ADVANCE',
        quickfireRoundAfterNormalRound,
      );
      expect(next).toEqual({
        status: 'question_open',
        roundIndex: 1,
        questionIndex: 1,
        // The next question is already open underneath, but the leaderboard
        // (top 5, shown fully at once) covers it until TOGGLE_LEADERBOARD.
        isLeaderboardVisible: true,
        revealIndex: 0,
        // Each quickfire question is its own one-question block, so its
        // block-relative position is always 0, not the flat quiz position.
        furthestOpenIndex: 0,
      });
    });

    it("moves to the next round's intro once the quickfire round's last question is revealed", () => {
      const revealing: GameProgress = {
        status: 'reveal',
        roundIndex: 0,
        questionIndex: 1,
        isLeaderboardVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 1,
      };
      const next = getNextGameState(
        revealing,
        'ADVANCE',
        quickfireRoundBeforeNormalRound,
      );
      expect(next).toEqual({
        status: 'round_intro',
        roundIndex: 1,
        questionIndex: 0,
        isLeaderboardVisible: true,
        revealIndex: 0,
        furthestOpenIndex: -1,
      });
    });

    it('ends the quiz once the last quickfire round question of the last round is revealed', () => {
      const revealing: GameProgress = {
        status: 'reveal',
        roundIndex: 1,
        questionIndex: 2,
        isLeaderboardVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 2,
      };
      const next = getNextGameState(
        revealing,
        'ADVANCE',
        quickfireRoundAfterNormalRound,
      );
      expect(next.status).toBe('ended');
      expect(next.previousStatus).toBe('reveal');
      expect(next.isLeaderboardVisible).toBe(true);
    });
  });
});
