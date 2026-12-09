import { cloneElement } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SOCKET_ROOMS } from '@campus-pubquiz/types';
import {
  DisplayScreenView,
  type DisplayLiveContext,
} from '@/app/components/display-screen-view';
import { roomView, type SessionDescription } from '@/test-utils/room-view';

const TEAMS = [
  { teamId: 1, teamName: 'The Quizzards' },
  { teamId: 2, teamName: 'Second Place' },
];

const TWO_ROUNDS = [
  { title: 'General Knowledge', questions: [{ prompt: 'Capital of France?' }] },
  { title: 'Science', questions: [{ prompt: 'Largest planet?' }] },
];

/** A live context with no teams, for screens whose live parts aren't under test. */
const LIVE = {
  teams: [],
  answeredTeamIds: [],
  leaderboard: [],
  leagueTop: null,
  teamsCorrect: null,
  powerUpCounts: [],
  joinCode: 'ABCDEF',
  isConnected: true,
  quickfireQuestionEndsAt: null,
  onPickAnotherGame: () => undefined,
  onWinnerCelebrated: () => undefined,
};

/** Draws the on-air screen of the described session with no live context. */
function drawWithoutLiveContext(description: SessionDescription) {
  const view = roomView(SOCKET_ROOMS.DISPLAY, {
    teams: TEAMS,
    ...description,
  });
  return render(
    <DisplayScreenView
      screen={view.screen}
      quiz={{
        settings: view.settings,
        quizStructure: view.quizStructure,
        roundTitles: view.roundTitles,
        roundCategories: view.roundCategories,
        roundAuthors: view.roundAuthors,
      }}
    />,
  );
}

function expectNoLiveParts() {
  expect(screen.queryByText(/TEAMS ANSWERED/)).not.toBeInTheDocument();
  expect(screen.queryByTestId('teams-correct')).not.toBeInTheDocument();
  expect(screen.queryByText('The Quizzards')).not.toBeInTheDocument();
  expect(screen.queryByText(/fun fact/i)).not.toBeInTheDocument();
}

describe('DisplayScreenView — without a live context', () => {
  it('draws the round overview', () => {
    drawWithoutLiveContext({
      rounds: TWO_ROUNDS,
      progress: { status: 'round_overview' },
    });

    expect(screen.getByText('General Knowledge')).toBeInTheDocument();
    expect(screen.getByText('Science')).toBeInTheDocument();
    expectNoLiveParts();
  });

  it('draws the joker pick: every round with its category and author, and the countdown, but no team’s choice', () => {
    drawWithoutLiveContext({
      rounds: [
        {
          title: 'General Knowledge',
          category: 'Trivia',
          author: 'Sam',
          questions: [{ prompt: 'Capital of France?' }],
        },
        { title: 'Science', questions: [{ prompt: 'Largest planet?' }] },
      ],
      progress: { status: 'joker_pick' },
      timers: { jokerPickEndsAt: Date.now() + 42_000 },
      jokers: { 1: { roundId: 2, source: 'chosen' } },
    });

    expect(screen.getByText('Pick your joker')).toBeInTheDocument();
    expect(screen.getByText('General Knowledge')).toBeInTheDocument();
    expect(screen.getByText('Trivia')).toBeInTheDocument();
    expect(screen.getByText('by Sam')).toBeInTheDocument();
    expect(screen.getByText('Science')).toBeInTheDocument();
    expect(
      screen.getByRole('timer', { name: /time left to pick a joker/i }),
    ).toHaveTextContent('0:42');
    expect(screen.getByText('0/0 picked')).toBeInTheDocument();
    expectNoLiveParts();
  });

  it('marks a round with a Clue question on the joker pick as one that can’t be a joker', () => {
    drawWithoutLiveContext({
      rounds: [
        { title: 'Science', questions: [{ prompt: 'Largest planet?' }] },
        {
          title: 'Who am I',
          questions: [{ type: 'clues', options: ['first', 'second'] }],
        },
      ],
      progress: { status: 'joker_pick' },
    });

    const [science, clueRound] = screen.getAllByRole('listitem');
    expect(clueRound).toHaveTextContent("Can't be a joker");
    expect(science).not.toHaveTextContent("Can't be a joker");
  });

  describe('the joker pick with the live teams', () => {
    const LIVE_TEAMS: DisplayLiveContext = {
      teams: [
        { teamId: 1, teamName: 'The Quizzards', isConnected: true },
        { teamId: 2, teamName: 'Second Place', isConnected: true },
        { teamId: 3, teamName: 'Late Comers', isConnected: false },
      ],
      answeredTeamIds: [],
      leaderboard: [],
      leagueTop: null,
      teamsCorrect: null,
      powerUpCounts: [],
      joinCode: 'ABCDEF',
      isConnected: true,
      quickfireQuestionEndsAt: null,
      onPickAnotherGame: () => undefined,
      onWinnerCelebrated: () => undefined,
    };

    function drawPick(jokers: NonNullable<SessionDescription['jokers']>) {
      const view = roomView(SOCKET_ROOMS.DISPLAY, {
        teams: LIVE_TEAMS.teams.map(({ teamId, teamName }) => ({
          teamId,
          teamName,
        })),
        rounds: TWO_ROUNDS,
        progress: { status: 'joker_pick' },
        jokers,
      });
      render(
        <DisplayScreenView
          screen={view.screen}
          quiz={{
            settings: view.settings,
            quizStructure: view.quizStructure,
            roundTitles: view.roundTitles,
            roundCategories: view.roundCategories,
            roundAuthors: view.roundAuthors,
          }}
          live={LIVE_TEAMS}
        />,
      );
    }

    it('ticks off the names of the teams that have picked and counts them, never saying which round', () => {
      drawPick({
        1: { roundId: 2, source: 'chosen' },
        3: { roundId: 1, source: 'chosen' },
      });

      expect(screen.getByText('2/3 picked')).toBeInTheDocument();
      const picked = screen.getByRole('list', { name: /teams that picked/i });
      expect(picked).toHaveTextContent('The Quizzards');
      expect(picked).toHaveTextContent('Late Comers');
      expect(picked).not.toHaveTextContent('Second Place');
    });

    it('counts 0/M with no names before anyone has picked', () => {
      drawPick({});

      expect(screen.getByText('0/3 picked')).toBeInTheDocument();
      expect(
        screen.queryByRole('list', { name: /teams that picked/i }),
      ).not.toBeInTheDocument();
    });
  });

  it('draws the round title', () => {
    drawWithoutLiveContext({
      rounds: TWO_ROUNDS,
      progress: { status: 'round_intro', roundIndex: 1 },
    });

    expect(screen.getByText('Science')).toBeInTheDocument();
    expectNoLiveParts();
  });

  it("explains the race on a speed round's title, and only there", () => {
    drawWithoutLiveContext({
      rounds: [TWO_ROUNDS[0], { ...TWO_ROUNDS[1], speedRound: true }],
      progress: { status: 'round_intro', roundIndex: 1 },
    });

    expect(
      screen.getByText(
        /Speed round: The 3 fastest right answers to each question get \+0\.5/,
      ),
    ).toBeInTheDocument();
  });

  it('draws no speed round line on an ordinary round title', () => {
    drawWithoutLiveContext({
      rounds: TWO_ROUNDS,
      progress: { status: 'round_intro', roundIndex: 1 },
    });

    expect(screen.queryByText(/Speed round/)).not.toBeInTheDocument();
  });

  it('draws an open question and keeps the answered count line in place, empty', () => {
    const { container } = drawWithoutLiveContext({
      rounds: TWO_ROUNDS,
      progress: { status: 'question_open' },
    });

    expect(screen.getByText('Capital of France?')).toBeInTheDocument();
    expectNoLiveParts();
    expect(container.querySelector('p[aria-hidden="true"]')).not.toBeNull();
  });

  it('draws the break intro without fun facts', () => {
    drawWithoutLiveContext({
      rounds: [{ breakAfter: false, questions: [{}] }, { questions: [{}] }],
      progress: { status: 'break_intro', roundIndex: 1 },
    });

    expect(screen.getByText('BREAK 1')).toBeInTheDocument();
    expectNoLiveParts();
  });

  it('draws the reveal intro', () => {
    drawWithoutLiveContext({
      rounds: TWO_ROUNDS,
      progress: {
        status: 'reveal_intro',
        roundIndex: 0,
        questionIndex: 0,
        revealIndex: 0,
      },
    });

    expect(screen.getByText(/REVEALING ANSWERS/)).toBeInTheDocument();
    expectNoLiveParts();
  });

  it('draws a revealed answer without the teams-correct count', () => {
    drawWithoutLiveContext({
      rounds: [
        {
          questions: [
            { type: 'free_text', prompt: 'Largest planet?', answer: 'Jupiter' },
          ],
        },
      ],
      progress: { status: 'reveal', revealIndex: 0 },
      answerVerdicts: { 1: ['correct', 'correct'] },
    });

    expect(screen.getByText('Largest planet?')).toBeInTheDocument();
    expect(screen.getAllByText('Jupiter').length).toBeGreaterThan(0);
    expectNoLiveParts();
  });

  describe('answer media at reveal', () => {
    function drawReveal(live: Partial<DisplayLiveContext>) {
      const view = roomView(SOCKET_ROOMS.DISPLAY, {
        teams: TEAMS,
        rounds: [
          {
            questions: [
              {
                type: 'free_text',
                prompt: 'Name this film.',
                answer: 'Alien',
                answerMediaUrl: 'https://example.com/answer.webm',
              },
            ],
          },
        ],
        progress: { status: 'reveal', revealIndex: 0 },
      });
      const element = (
        <DisplayScreenView
          screen={view.screen}
          quiz={{
            settings: view.settings,
            quizStructure: view.quizStructure,
            roundTitles: view.roundTitles,
            roundCategories: view.roundCategories,
            roundAuthors: view.roundAuthors,
          }}
          live={{ ...LIVE, ...live }}
        />
      );
      return { element, ...render(element) };
    }

    it('pauses and resumes the answer video in place', () => {
      const pause = vi
        .spyOn(HTMLMediaElement.prototype, 'pause')
        .mockImplementation(() => undefined);
      const play = vi
        .spyOn(HTMLMediaElement.prototype, 'play')
        .mockResolvedValue(undefined);
      const { rerender, element } = drawReveal({ isMediaPaused: false });
      const video = screen.getByTestId('reveal-answer-video');

      rerender(
        cloneElement(element, { live: { ...LIVE, isMediaPaused: true } }),
      );
      expect(pause).toHaveBeenCalledTimes(1);

      rerender(
        cloneElement(element, { live: { ...LIVE, isMediaPaused: false } }),
      );
      expect(play).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('reveal-answer-video')).toBe(video);
      vi.restoreAllMocks();
    });

    it('plays the answer video again on REPLAY_MEDIA', () => {
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      const { rerender, element } = drawReveal({ mediaReplayToken: 0 });
      const video = screen.getByTestId(
        'reveal-answer-video',
      ) as HTMLVideoElement;
      video.currentTime = 12;

      rerender(
        cloneElement(element, { live: { ...LIVE, mediaReplayToken: 1 } }),
      );

      expect(video.currentTime).toBe(0);
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
      vi.restoreAllMocks();
    });
  });

  describe('question media in break review', () => {
    function drawBreakReview(
      live: Partial<DisplayLiveContext>,
      mediaUrl = 'https://example.com/tune.mp3',
    ) {
      const view = roomView(SOCKET_ROOMS.DISPLAY, {
        teams: TEAMS,
        rounds: [
          {
            questions: [
              {
                prompt: 'Name this tune.',
                mediaUrl,
              },
              { prompt: 'Name this flag.' },
            ],
          },
        ],
        progress: {
          status: 'break',
          roundIndex: 0,
          questionIndex: 1,
          revealIndex: 0,
        },
      });
      const element = (
        <DisplayScreenView
          screen={view.screen}
          quiz={{
            settings: view.settings,
            quizStructure: view.quizStructure,
            roundTitles: view.roundTitles,
            roundCategories: view.roundCategories,
            roundAuthors: view.roundAuthors,
          }}
          live={{ ...LIVE, ...live }}
        />
      );
      return { element, ...render(element) };
    }

    it('pauses and plays the question audio in place', () => {
      const pause = vi
        .spyOn(HTMLMediaElement.prototype, 'pause')
        .mockImplementation(() => undefined);
      const play = vi
        .spyOn(HTMLMediaElement.prototype, 'play')
        .mockResolvedValue(undefined);
      const { rerender, element } = drawBreakReview({ isMediaPaused: false });
      expect(screen.getByText('Name this tune.')).toBeInTheDocument();

      rerender(
        cloneElement(element, { live: { ...LIVE, isMediaPaused: true } }),
      );
      expect(pause).toHaveBeenCalledTimes(1);

      rerender(
        cloneElement(element, { live: { ...LIVE, isMediaPaused: false } }),
      );
      expect(play).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    });

    it('raises the question image fullscreen', () => {
      drawBreakReview(
        { isMediaFullscreen: true },
        'https://example.com/flag.png',
      );

      expect(
        screen.getByTestId('break-image').closest('.fixed.inset-0'),
      ).not.toBeNull();
    });

    it('plays the question audio again from the top on REPLAY_MEDIA', () => {
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      const { rerender, element } = drawBreakReview({ mediaReplayToken: 0 });
      const audio = screen.getByTestId('break-audio') as HTMLAudioElement;
      audio.currentTime = 12;

      rerender(
        cloneElement(element, { live: { ...LIVE, mediaReplayToken: 1 } }),
      );

      expect(audio.currentTime).toBe(0);
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
      vi.restoreAllMocks();
    });
  });

  it('draws the notes under a revealed answer when the question shows them', () => {
    drawWithoutLiveContext({
      rounds: [
        {
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              note: 'Named after the king of the gods.',
              showNotesAtReveal: true,
            },
          ],
        },
      ],
      progress: { status: 'reveal', revealIndex: 0 },
    });

    expect(
      screen.getByText('Named after the king of the gods.'),
    ).toBeInTheDocument();
  });

  it('draws no notes on a reveal of a question that keeps them host-only', () => {
    drawWithoutLiveContext({
      rounds: [
        {
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              note: 'Accept Zeus.',
            },
          ],
        },
      ],
      progress: { status: 'reveal', revealIndex: 0 },
    });

    expect(screen.queryByText('Accept Zeus.')).not.toBeInTheDocument();
  });

  it('draws the notes of a closest-guess reveal only once its answer is on air', () => {
    const atStep = (closestGuessRevealStep: number) =>
      drawWithoutLiveContext({
        rounds: [
          {
            questions: [
              {
                type: 'closest_guess',
                prompt: 'How tall is the tower?',
                answer: '55',
                note: 'It grows in summer.',
                showNotesAtReveal: true,
                closestGuess: {
                  hasSubmissions: true,
                  minGuess: '10',
                  maxGuess: '90',
                  closestGuesses: [{ teamName: 'Team A', value: '50' }],
                },
              },
            ],
          },
        ],
        progress: { status: 'reveal', revealIndex: 0 },
        closestGuessRevealStep,
      });

    const { unmount } = atStep(2);
    expect(screen.queryByText('It grows in summer.')).not.toBeInTheDocument();
    unmount();

    atStep(3);
    expect(screen.getByText('It grows in summer.')).toBeInTheDocument();
  });

  it('draws a closest-guess reveal', () => {
    drawWithoutLiveContext({
      rounds: [
        {
          questions: [
            {
              type: 'closest_guess',
              prompt: 'How tall is the tower?',
              points: 5,
              answer: '55',
              closestGuess: {
                hasSubmissions: true,
                minGuess: '10',
                maxGuess: '90',
                closestGuesses: [{ teamName: 'Team A', value: '50' }],
              },
            },
          ],
        },
      ],
      progress: { status: 'reveal', revealIndex: 0 },
      closestGuessRevealStep: 2,
    });

    expect(screen.getByText('How tall is the tower?')).toBeInTheDocument();
    expectNoLiveParts();
  });
});

describe('DisplayScreenView — session screens', () => {
  function drawWith(
    description: SessionDescription,
    live?: Partial<DisplayLiveContext>,
  ) {
    const view = roomView(SOCKET_ROOMS.DISPLAY, {
      teams: TEAMS,
      ...description,
    });
    return render(
      <DisplayScreenView
        screen={view.screen}
        quiz={{
          settings: view.settings,
          quizStructure: view.quizStructure,
          roundTitles: view.roundTitles,
          roundCategories: view.roundCategories,
          roundAuthors: view.roundAuthors,
        }}
        live={live && { ...LIVE, ...live }}
      />,
    );
  }

  it('draws the lobby with the join code and the teams', () => {
    drawWith(
      { progress: { status: 'lobby' } },
      { teams: roomView(SOCKET_ROOMS.DISPLAY, { teams: TEAMS }).teams },
    );

    expect(screen.getByText(/Waiting for the teams/)).toBeInTheDocument();
    expect(screen.getByText('The Quizzards')).toBeInTheDocument();
    expect(screen.getByText(/ABCDEF/)).toBeInTheDocument();
  });

  it('draws the join overlay with the join code', () => {
    drawWith({ progress: { isJoinOverlayVisible: true } }, {});

    expect(screen.getByText(/ABCDEF/)).toBeInTheDocument();
  });

  it('draws nothing for the lobby and the join overlay without a live context', () => {
    const lobby = drawWith({ progress: { status: 'lobby' } });
    expect(lobby.container).toBeEmptyDOMElement();
    lobby.unmount();

    const overlay = drawWith({ progress: { isJoinOverlayVisible: true } });
    expect(overlay.container).toBeEmptyDOMElement();
  });

  it('draws the round overview with a live context', () => {
    drawWith(
      { rounds: TWO_ROUNDS, progress: { status: 'round_overview' } },
      {},
    );

    expect(screen.getByText('Science')).toBeInTheDocument();
  });

  it('draws the answered count of an open question with a live context', () => {
    drawWith(
      { rounds: TWO_ROUNDS, progress: { status: 'question_open' } },
      {
        teams: roomView(SOCKET_ROOMS.DISPLAY, { teams: TEAMS }).teams,
        answeredTeamIds: [1],
      },
    );

    expect(screen.getByText('1 OF 2 TEAMS ANSWERED')).toBeInTheDocument();
  });

  it('draws the break intro bonus list, but not on the final break', () => {
    const bonusSettings = {
      settings: { enabledBonusCategories: ['shot' as const] },
    };
    const middle = drawWith({
      ...bonusSettings,
      rounds: [{ breakAfter: true, questions: [{}] }, { questions: [{}] }],
      progress: { status: 'break_intro', roundIndex: 0 },
    });
    expect(middle.container.querySelector('aside')).not.toBeNull();
    middle.unmount();

    const final = drawWith({
      ...bonusSettings,
      rounds: [{ breakAfter: false, questions: [{}] }, { questions: [{}] }],
      progress: { status: 'break_intro', roundIndex: 1 },
    });
    expect(final.container.querySelector('aside')).toBeNull();
  });

  it('draws the ended screen with the final standings', () => {
    const view = roomView(SOCKET_ROOMS.DISPLAY, {
      leaderboard: [
        { teamName: 'Winners', totalPoints: 9 },
        { teamName: 'Runners', totalPoints: 5 },
      ],
      progress: { status: 'ended' },
    });
    drawWith(
      { progress: { status: 'ended' } },
      { leaderboard: view.leaderboard },
    );

    expect(screen.getByText('Quiz complete!')).toBeInTheDocument();
    expect(screen.getByText('Winners')).toBeInTheDocument();
  });

  it('draws the ended screen with an empty leaderboard without a live context', () => {
    drawWith({ progress: { status: 'ended' } });

    expect(screen.getByText('Quiz complete!')).toBeInTheDocument();
    expect(screen.queryByTestId('podium-step')).not.toBeInTheDocument();
  });
});
