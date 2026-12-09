import { screen } from '@testing-library/react';
import { renderWithQuery } from '@/test-utils/query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PlayPage from '@/app/play/page';
import type { SessionDescription } from '@/test-utils/room-view';
import { myAnswer, seenQuestionsOf, teamLinkResult } from './test-utils';

const { mockUseTeamLink, searchParamsRef } = vi.hoisted(() => ({
  mockUseTeamLink: vi.fn(),
  searchParamsRef: { current: new URLSearchParams() },
}));

vi.mock('@/app/lib/use-team-link', () => ({
  useTeamLink: mockUseTeamLink,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsRef.current,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const JOINED_TEAM = {
  teamId: 1,
  teamName: 'The Quizzards',
  teamToken: 'token-1',
  teamCode: 'CODE',
};

const EXPLANATION = /The 3 fastest right answers to each question get \+0\.5/;

/** Round 1 is ordinary, round 2 a speed round. */
function night(
  overrides: Partial<SessionDescription> = {},
): SessionDescription {
  return {
    rounds: [
      { title: 'Warm up', questions: [{}] },
      { title: 'Fast fingers', speedRound: true, questions: [{}] },
    ],
    ...overrides,
  };
}

function renderPhone(
  session: SessionDescription,
  game: NonNullable<Parameters<typeof teamLinkResult>[0]>['game'] = {},
) {
  window.localStorage.setItem('campus-pubquiz-team-name', 'The Quizzards');
  mockUseTeamLink.mockReturnValue(
    teamLinkResult({ session, join: { team: JOINED_TEAM }, game }),
  );
  renderWithQuery(<PlayPage />);
}

describe('PlayPage — a speed round', () => {
  beforeEach(() => {
    window.localStorage.clear();
    searchParamsRef.current = new URLSearchParams();
  });

  it('explains the race on its title card, not on an ordinary one', () => {
    renderPhone(night({ progress: { status: 'round_intro', roundIndex: 1 } }));
    expect(screen.getByText(EXPLANATION)).toBeInTheDocument();
  });

  it('draws no explanation on an ordinary round title card', () => {
    renderPhone(night({ progress: { status: 'round_intro', roundIndex: 0 } }));
    expect(screen.queryByText(EXPLANATION)).not.toBeInTheDocument();
  });

  it('tags its question while answering', () => {
    renderPhone(
      night({ progress: { status: 'question_open', roundIndex: 1 } }),
    );
    expect(screen.getByText(EXPLANATION)).toBeInTheDocument();
  });

  it('shows the speed bonus under the points at the reveal', () => {
    const session = night({
      progress: { status: 'reveal', roundIndex: 1, revealIndex: 0 },
    });
    renderPhone(session, {
      myAnswers: {
        2: myAnswer('Paris', {
          grade: { pointsAwarded: 1, verdict: 'correct', speedBonus: true },
        }),
      },
      seenQuestions: seenQuestionsOf(session),
    });

    expect(screen.getByText('⚡ +0.5 speed bonus')).toBeInTheDocument();
  });

  it('shows no speed bonus line on a right answer without one', () => {
    const session = night({
      progress: { status: 'reveal', roundIndex: 1, revealIndex: 0 },
    });
    renderPhone(session, {
      myAnswers: {
        2: myAnswer('Paris', {
          grade: { pointsAwarded: 1, verdict: 'correct' },
        }),
      },
      seenQuestions: seenQuestionsOf(session),
    });

    expect(screen.queryByText(/speed bonus/)).not.toBeInTheDocument();
  });
});
