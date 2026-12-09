import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AnswersUpdatedPayload, TeamView } from '@campus-pubquiz/types';
import { AnswersPanel } from '@/app/control/answers-panel';
import { answerView } from '@/test-utils/answer-view';

const TEAMS: TeamView[] = [
  { teamId: 1, teamName: 'Alpha', isConnected: true },
  { teamId: 2, teamName: 'Bravo', isConnected: true },
  { teamId: 3, teamName: 'Charlie', isConnected: true },
];

/** A speed round question: Bravo answered first and right, Alpha second and wrong, Charlie not yet. The server sends them fastest first. */
const liveAnswers: AnswersUpdatedPayload = {
  questionId: 101,
  question: {
    type: 'free_text',
    prompt: 'Capital of France?',
    points: 1,
    correctAnswer: 'Paris',
    roundTitle: 'Fast fingers',
    roundNumber: 1,
    questionNumberInRound: 1,
    totalQuestionsInRound: 1,
  },
  answers: [
    answerView({
      answerId: 52,
      teamId: 2,
      teamName: 'Bravo',
      verdict: 'correct',
      gradingState: 'graded',
      gradedAt: '2026-12-09T20:00:00.000Z',
      pointsAwarded: 1,
      responseMs: 4_200,
      speedBonus: true,
    }),
    answerView({
      answerId: 51,
      teamId: 1,
      teamName: 'Alpha',
      value: 'Lyon',
      verdict: 'incorrect',
      gradingState: 'graded',
      gradedAt: '2026-12-09T20:00:00.000Z',
      responseMs: 7_400,
      speedBonus: false,
    }),
  ],
};

function renderPanel(onSetSpeedBonus = vi.fn()) {
  render(
    <AnswersPanel
      liveAnswers={liveAnswers}
      teams={TEAMS}
      onGrade={vi.fn()}
      onSetSpeedBonus={onSetSpeedBonus}
    />,
  );
  return onSetSpeedBonus;
}

describe('AnswersPanel — a speed round question', () => {
  it('lists teams in the order their answers came in, each with its place and time', () => {
    renderPanel();

    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Bravo'),
      expect.stringContaining('Alpha'),
      expect.stringContaining('Charlie'),
    ]);
    expect(
      screen.getAllByTestId('answer-speed-place').map((p) => p.textContent),
    ).toEqual(['#1 · 4.2s', '#2 · 7.4s']);
  });

  it('lights the ⚡ of a bonus holder and takes it away on a press', async () => {
    const onSetSpeedBonus = renderPanel();
    const bolt = screen.getByRole('button', { name: 'Speed bonus for Bravo' });

    expect(bolt).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(bolt);

    expect(onSetSpeedBonus).toHaveBeenCalledWith(52, false);
  });

  it('greys out the ⚡ of a wrong answer, and shows none for a team yet to answer', () => {
    renderPanel();

    expect(
      screen.getByRole('button', { name: 'Speed bonus for Alpha' }),
    ).toBeDisabled();
    const charlie = screen.getAllByRole('listitem')[2];
    expect(within(charlie).queryByText('⚡')).toBeNull();
  });
});
