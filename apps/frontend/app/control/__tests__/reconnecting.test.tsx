import { renderWithQuery } from '@/test-utils/query';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPage from '@/app/control/page';
import { act, fireEvent, screen } from '@testing-library/react';
import { RECONNECT_HELP_DELAY_MS } from '@/app/components/reconnecting-bar';
import { RECONNECTING_MESSAGE } from '@/app/lib/connection-messages';
import {
  authenticatedAuthResult,
  getDesktopButton,
} from '@/app/control/__tests__/test-utils';

const { mockUseAdminGame, mockFetchQuizzes, mockUseAuth, searchParamsRef } =
  vi.hoisted(() => ({
    mockUseAdminGame: vi.fn(),
    mockFetchQuizzes: vi.fn(),
    mockUseAuth: vi.fn(),
    searchParamsRef: { current: new URLSearchParams('code=TESTCODE') },
  }));

vi.mock('@/app/lib/use-admin-game', async () => {
  const { adminGameResult } =
    await import('@/app/control/__tests__/test-utils');
  return {
    useAdminGame: (...args: unknown[]) =>
      adminGameResult(mockUseAdminGame(...args)),
  };
});

vi.mock('@/app/lib/quiz-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/lib/quiz-api')>();
  return { ...actual, fetchQuizzes: mockFetchQuizzes };
});

vi.mock('@/app/lib/answer-api', async () =>
  (await import('@/test-utils/answer-api-offline')).createOfflineAnswerApi(),
);

vi.mock('@/app/lib/use-auth', () => ({ useAuth: mockUseAuth }));

vi.mock('@/app/lib/leagues-api', () => ({
  fetchLeagues: () => Promise.resolve({ items: [] }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsRef.current,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const OPEN_QUESTION = { progress: { status: 'question_open' as const } };

describe('AdminPage — while the connection is down', () => {
  beforeEach(() => {
    searchParamsRef.current = new URLSearchParams('code=TESTCODE');
    mockUseAdminGame.mockReset();
    mockUseAuth.mockReturnValue(authenticatedAuthResult());
    mockFetchQuizzes.mockResolvedValue({ activeQuizId: null, quizzes: [] });
  });

  it('shows the reconnecting bar and locks the controls while reconnecting', () => {
    mockUseAdminGame.mockReturnValue({
      session: OPEN_QUESTION,
      connectionError: RECONNECTING_MESSAGE,
      connectionIssue: 'reconnecting',
    });
    renderWithQuery(<AdminPage />);

    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
      RECONNECTING_MESSAGE,
    );
    expect(getDesktopButton(/advance/i)).toBeDisabled();
  });

  it('offers a manual reconnect after a while', () => {
    vi.useFakeTimers();
    const forceReconnect = vi.fn();
    mockUseAdminGame.mockReturnValue({
      session: OPEN_QUESTION,
      connectionError: RECONNECTING_MESSAGE,
      connectionIssue: 'reconnecting',
      forceReconnect,
    });
    renderWithQuery(<AdminPage />);
    act(() => vi.advanceTimersByTime(RECONNECT_HELP_DELAY_MS));
    vi.useRealTimers();

    fireEvent.click(screen.getByRole('button', { name: /tap to reconnect/i }));

    expect(forceReconnect).toHaveBeenCalled();
  });

  it('locks the controls without the bar when the server refused the connection', () => {
    mockUseAdminGame.mockReturnValue({
      session: OPEN_QUESTION,
      connectionError: 'Invalid or expired session',
      connectionIssue: 'refused',
    });
    renderWithQuery(<AdminPage />);

    expect(screen.queryByText(RECONNECTING_MESSAGE)).not.toBeInTheDocument();
    expect(getDesktopButton(/advance/i)).toBeDisabled();
  });

  it('ignores the keyboard shortcuts', async () => {
    const sendAction = vi.fn();
    const setDisplaySoundMuted = vi.fn();
    mockUseAdminGame.mockReturnValue({
      session: OPEN_QUESTION,
      connectionIssue: 'reconnecting',
      sendAction,
      setDisplaySoundMuted,
    });
    renderWithQuery(<AdminPage />);

    await userEvent.keyboard('{ArrowRight}fm');

    expect(sendAction).not.toHaveBeenCalled();
    expect(setDisplaySoundMuted).not.toHaveBeenCalled();
  });

  it('unlocks the controls once connected', () => {
    mockUseAdminGame.mockReturnValue({ session: OPEN_QUESTION });
    renderWithQuery(<AdminPage />);

    expect(getDesktopButton(/advance/i)).toBeEnabled();
  });
});
