import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamBansPanel } from '@/app/teams/[id]/team-bans-panel';
import { renderWithQuery } from '@/test-utils/query';

const { mockBans, mockUnban } = vi.hoisted(() => ({
  mockBans: vi.fn(),
  mockUnban: vi.fn(),
}));

vi.mock('@/app/lib/teams-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/lib/teams-api')>();
  return { ...actual, fetchTeamBans: mockBans, unbanTeam: mockUnban };
});

describe('TeamBansPanel', () => {
  beforeEach(() => {
    mockBans.mockReset();
    mockUnban.mockReset();
  });

  it('shows nothing when the team is banned from no running session', async () => {
    mockBans.mockResolvedValue([]);
    const { container } = renderWithQuery(<TeamBansPanel teamId={7} />);

    await waitFor(() => expect(mockBans).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each session the team is banned from and lifts a ban', async () => {
    mockBans
      .mockResolvedValueOnce([
        { gameSessionId: 3, sessionName: 'Freshers night' },
        { gameSessionId: 4, sessionName: 'Quiz 4' },
      ])
      .mockResolvedValue([{ gameSessionId: 4, sessionName: 'Quiz 4' }]);
    mockUnban.mockResolvedValue(undefined);
    renderWithQuery(<TeamBansPanel teamId={7} />);

    expect(
      await screen.findByRole('heading', { name: /banned from/i }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: /unban from freshers night/i }),
    );

    expect(mockUnban).toHaveBeenCalledWith(7, 3);
    await waitFor(() =>
      expect(screen.queryByText('Freshers night')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Quiz 4')).toBeInTheDocument();
  });
});
