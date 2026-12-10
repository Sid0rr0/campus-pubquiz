import { screen } from '@testing-library/react';
import { renderWithQuery } from '@/test-utils/query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCKET_ROOMS } from '@campus-pubquiz/types';
import PlayPage from '@/app/play/page';
import { roomView, type SessionDescription } from '@/test-utils/room-view';
import { teamLinkResult } from '@/app/play/__tests__/test-utils';

const { mockUseTeamLink } = vi.hoisted(() => ({
  mockUseTeamLink: vi.fn(),
}));

vi.mock('@/app/lib/use-team-link', () => ({
  useTeamLink: mockUseTeamLink,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const TEAM = {
  teamId: 'team-1',
  teamName: 'Returning Team',
  teamToken: 'team-token-1',
};

const OPEN_QUESTION: SessionDescription = {
  rounds: [
    { questions: [{ type: 'free_text', prompt: 'Name a fruit', points: 1 }] },
  ],
  progress: { status: 'question_open' },
};

/** The phone as the Team link draws it while unlinked: the open question isn't answerable until the seat is confirmed. */
function unlinkedPhone(session: SessionDescription) {
  return teamLinkResult({
    session,
    join: { team: TEAM, isReconnecting: true },
    game: {
      view: {
        ...roomView(SOCKET_ROOMS.PLAYERS, session),
        isAnswerable: false,
      },
      isAwaitingLink: true,
    },
  });
}

describe('PlayPage — waiting for the connection', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('campus-pubquiz-team-name', 'Returning Team');
  });

  it('says the phone is waiting for the connection where the answer form was', () => {
    mockUseTeamLink.mockReturnValue(unlinkedPhone(OPEN_QUESTION));
    renderWithQuery(<PlayPage />);

    expect(screen.getByText('Name a fruit')).toBeInTheDocument();
    expect(
      screen.getByText(/waiting for the connection… your answer is kept/i),
    ).toBeVisible();
    expect(screen.getByLabelText('Your answer')).not.toBeVisible();
  });

  it('shows no waiting note once linked', () => {
    mockUseTeamLink.mockReturnValue(
      teamLinkResult({ session: OPEN_QUESTION, join: { team: TEAM } }),
    );
    renderWithQuery(<PlayPage />);

    expect(screen.getByLabelText('Your answer')).toBeVisible();
    expect(
      screen.queryByText(/waiting for the connection/i),
    ).not.toBeInTheDocument();
  });
});
