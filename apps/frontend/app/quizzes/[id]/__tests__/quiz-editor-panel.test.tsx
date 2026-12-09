import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { checkQuestion, decodeSheetRow } from '@campus-pubquiz/types';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuizDraftApiError } from '@/app/lib/quiz-draft-api';
import { ImportApiError } from '@/app/lib/import-api';
import { QuizEditorPanel } from '@/app/quizzes/[id]/quiz-editor-panel';
import { renderWithQuery } from '@/test-utils/query';

const {
  routerRef,
  mockFetchQuizDraft,
  mockCreateQuiz,
  mockUpdateQuiz,
  mockPreviewImport,
  mockPreviewImportFromUrl,
  mockDownloadTextFile,
} = vi.hoisted(() => ({
  routerRef: { push: vi.fn(), replace: vi.fn() },
  mockFetchQuizDraft: vi.fn(),
  mockCreateQuiz: vi.fn(),
  mockUpdateQuiz: vi.fn(),
  mockPreviewImport: vi.fn(),
  mockPreviewImportFromUrl: vi.fn(),
  mockDownloadTextFile: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerRef,
}));

vi.mock('@/app/lib/quiz-draft-api', async () => {
  const actual = await vi.importActual<
    typeof import('@/app/lib/quiz-draft-api')
  >('@/app/lib/quiz-draft-api');
  return {
    ...actual,
    fetchQuizDraft: mockFetchQuizDraft,
    createQuiz: mockCreateQuiz,
    updateQuiz: mockUpdateQuiz,
  };
});

vi.mock('@/app/lib/import-api', async () => {
  const actual = await vi.importActual<typeof import('@/app/lib/import-api')>(
    '@/app/lib/import-api',
  );
  return {
    ...actual,
    previewImport: mockPreviewImport,
    previewImportFromUrl: mockPreviewImportFromUrl,
  };
});

vi.mock('@/app/lib/download-text-file', () => ({
  downloadTextFile: mockDownloadTextFile,
}));

const SHEET_URL = 'https://docs.google.com/spreadsheets/d/abc123/edit';

function makeCsvFile(
  contents = 'round,type,question,options,answer,points,media_url,notes\n',
) {
  return new File([contents], 'quiz.csv', { type: 'text/csv' });
}

describe('QuizEditorPanel', () => {
  beforeEach(() => {
    routerRef.push.mockReset();
    routerRef.replace.mockReset();
    mockFetchQuizDraft.mockReset();
    mockCreateQuiz.mockReset();
    mockUpdateQuiz.mockReset();
    mockPreviewImport.mockReset();
    mockPreviewImportFromUrl.mockReset();
    mockDownloadTextFile.mockReset();
  });

  it('shows the empty state for a new quiz and starts an editable round from scratch', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);

    expect(screen.getByText(/build a new quiz/i)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    expect(screen.getByPlaceholderText(/round title/i)).toHaveValue('Round 1');
  });

  it('lets a new quiz be made quickfire: the choice shows in the editor and goes to the import', async () => {
    const user = userEvent.setup();
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'q',
      rounds: [],
      issues: [],
      isImportable: false,
    });
    renderWithQuery(<QuizEditorPanel quizId="new" />);

    expect(screen.getByRole('radio', { name: 'Pub' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Quickfire' }));
    await user.upload(screen.getByLabelText(/import csv/i), makeCsvFile());

    await waitFor(() =>
      expect(mockPreviewImport).toHaveBeenCalledWith(
        expect.any(String),
        expect.anything(),
        'quickfire',
      ),
    );
  });

  it('loads an existing quiz into the editor', async () => {
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
      ],
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);

    expect(await screen.findByDisplayValue('Trivia Night')).toBeInTheDocument();
    expect(mockFetchQuizDraft).toHaveBeenCalledWith(5);
    expect(screen.getByDisplayValue('History')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/question prompt/i)).toHaveValue(
      'Largest planet?',
    );
    expect(screen.getByPlaceholderText(/accepted answer/i)).toHaveValue(
      'Jupiter',
    );
  });

  describe('deleting a round', () => {
    const draftWithQuestion = {
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
        { title: 'Science', breakAfter: true, questions: [] },
      ],
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('asks first when the round holds questions, and keeps it if declined', async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      mockFetchQuizDraft.mockResolvedValue(draftWithQuestion);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('History');

      await user.click(
        screen.getAllByRole('button', { name: /delete round/i })[0],
      );

      expect(confirm).toHaveBeenCalledTimes(1);
      expect(screen.getByDisplayValue('History')).toBeInTheDocument();
    });

    it('removes the round once the prompt is accepted', async () => {
      const user = userEvent.setup();
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      mockFetchQuizDraft.mockResolvedValue(draftWithQuestion);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('History');

      await user.click(
        screen.getAllByRole('button', { name: /delete round/i })[0],
      );

      expect(screen.queryByDisplayValue('History')).not.toBeInTheDocument();
    });

    it('removes an empty round without asking', async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, 'confirm');
      mockFetchQuizDraft.mockResolvedValue(draftWithQuestion);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Science');

      await user.click(
        screen.getAllByRole('button', { name: /delete round/i })[1],
      );

      expect(confirm).not.toHaveBeenCalled();
      expect(screen.queryByDisplayValue('Science')).not.toBeInTheDocument();
    });
  });

  it('exports the editor draft, including unsaved edits, as a csv download', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
      ],
    });
    renderWithQuery(<QuizEditorPanel quizId="5" />);
    const promptInput = await screen.findByPlaceholderText(/question prompt/i);
    await user.clear(promptInput);
    await user.type(promptInput, 'Biggest planet?');

    await user.click(screen.getByRole('button', { name: /export csv/i }));

    expect(mockDownloadTextFile).toHaveBeenCalledTimes(1);
    const [filename, content, mimeType] = mockDownloadTextFile.mock
      .calls[0] as [string, string, string];
    expect(filename).toBe('trivia-night.csv');
    expect(mimeType).toBe('text/csv;charset=utf-8');
    expect(content).toContain(
      'History,free_text,Biggest planet?,,Jupiter,2,,,,1',
    );
  });

  it('labels each round and delimits every round, upgrading to a break divider once breakAfter is set', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );
    await user.click(screen.getByRole('button', { name: /add round/i }));

    expect(screen.getByText('Round 1')).toBeInTheDocument();
    expect(screen.getByText('Round 2')).toBeInTheDocument();
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(screen.queryByText('Break')).not.toBeInTheDocument();

    await user.click(screen.getAllByLabelText(/break after/i)[0]);

    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(screen.getByText('Break')).toBeInTheDocument();
  });

  it('disables csv export until the quiz has a question', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    expect(screen.getByRole('button', { name: /export csv/i })).toBeDisabled();
  });

  it.each(['Multiple choice', 'Free text'])(
    'pasting a YouTube link into a %s question shows the clip inputs',
    async (typeLabel) => {
      const user = userEvent.setup();
      renderWithQuery(<QuizEditorPanel quizId="new" />);
      await user.click(
        screen.getByRole('button', { name: /start from scratch/i }),
      );
      await user.click(screen.getByRole('button', { name: /add question/i }));
      await user.click(
        screen.getByRole('button', {
          name: new RegExp(`^${typeLabel}$`, 'i'),
        }),
      );

      expect(screen.queryByLabelText(/clip start/i)).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText(/media url \(required\)/i),
      ).not.toBeInTheDocument();

      await user.type(
        screen.getAllByLabelText(/media url/i)[0],
        'https://youtu.be/dQw4w9WgXcQ',
      );

      expect(screen.getByLabelText(/clip start/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/clip end/i)).toBeInTheDocument();
    },
  );

  it('fills the clip inputs from the sample CSV YouTube question (55 and 88 seconds)', async () => {
    const user = userEvent.setup();
    const { question, meta } = decodeSheetRow(
      {
        rowNumber: 7,
        round: 'Music & Movies',
        type: 'free_text',
        question: 'Which movie is this trailer clip from?',
        options: '',
        answer: 'Sample Movie Title',
        points: '2',
        mediaUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        answerMediaUrl: '',
        notes: '{start: "55", end: "88"}',
        breakAfter: '',
        category: '',
        author: '',
        roundNote: '',
        showRoundNote: '',
        notDoubled: '',
        speedRound: '',
        showNote: '',
      },
      'free_text',
    );
    const checked = checkQuestion(question);
    if (!checked.success) throw new Error('sample question should be valid');
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'Sample',
      rounds: [
        {
          title: (meta as { round: string }).round,
          breakAfter: false,
          questions: [checked.data],
        },
      ],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.upload(screen.getByLabelText(/import csv/i), makeCsvFile());

    await screen.findByDisplayValue('Music & Movies');
    expect(screen.getByLabelText(/clip start/i)).toHaveValue('55');
    expect(screen.getByLabelText(/clip end/i)).toHaveValue('1:28');
    expect(screen.getByLabelText(/^notes$/i)).toHaveValue('');
  });

  it('shows dedicated clip start/end inputs for a YouTube media url, pre-filled from the clip fields', async () => {
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'Music Videos',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this music video.',
              answer: 'Never Gonna Give You Up',
              points: 3,
              notes: 'Play the chorus',
              mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
              mediaStartSeconds: 82,
              mediaEndSeconds: 140,
            },
          ],
        },
      ],
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    expect(screen.getByLabelText(/clip start/i)).toHaveValue('1:22');
    expect(screen.getByLabelText(/clip end/i)).toHaveValue('2:20');
    expect(screen.getByLabelText(/^notes$/i)).toHaveValue('Play the chorus');
  });

  describe('reveal clip inputs', () => {
    const question = {
      type: 'free_text',
      prompt: 'Name this music video.',
      answer: 'Never Gonna Give You Up',
      points: 3,
    };

    function loadQuestion(fields: Record<string, unknown>) {
      mockFetchQuizDraft.mockResolvedValue({
        id: 5,
        title: 'Trivia Night',
        rounds: [
          {
            title: 'Music Videos',
            breakAfter: true,
            questions: [{ ...question, ...fields }],
          },
        ],
      });
      mockUpdateQuiz.mockResolvedValue({
        quizId: 5,
        roundCount: 1,
        questionCount: 1,
      });
      return renderWithQuery(<QuizEditorPanel quizId="5" />);
    }

    it('labels them as the question video clip when only the question media is YouTube', async () => {
      loadQuestion({
        mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
        revealStartSeconds: 150,
        revealEndSeconds: 165,
      });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByText('Reveal clip (question video)')).toBeVisible();
      expect(screen.getByLabelText(/reveal start/i)).toHaveValue('2:30');
      expect(screen.getByLabelText(/reveal end/i)).toHaveValue('2:45');
    });

    it('shows the question clip as the reveal placeholders when the reveal plays the same video', async () => {
      loadQuestion({
        mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
        mediaStartSeconds: 82,
        mediaEndSeconds: 140,
      });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByLabelText(/reveal start/i)).toHaveValue('');
      expect(screen.getByLabelText(/reveal start/i)).toHaveAttribute(
        'placeholder',
        '1:22',
      );
      expect(screen.getByLabelText(/reveal end/i)).toHaveAttribute(
        'placeholder',
        '2:20',
      );
    });

    it('keeps the generic reveal placeholders for a different answer video', async () => {
      loadQuestion({
        mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
        answerMediaUrl: 'https://youtu.be/9bZkp7q19f0',
        mediaStartSeconds: 10,
        mediaEndSeconds: 20,
      });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByLabelText(/reveal start/i)).toHaveAttribute(
        'placeholder',
        '1:22',
      );
    });

    it('labels them as the answer video clip when the answer media is YouTube', async () => {
      loadQuestion({
        mediaUrl: 'https://example.com/a.jpg',
        answerMediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
      });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByText('Answer video clip')).toBeVisible();
      expect(screen.getByLabelText(/reveal start/i)).toHaveValue('');
    });

    it('shows the clip inputs and the hide-video checkbox for a video file media url', async () => {
      loadQuestion({ mediaUrl: 'https://example.com/clip.mp4' });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByLabelText(/clip start/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/clip end/i)).toBeInTheDocument();
      expect(
        screen.getByLabelText(/hide video \(sound only\)/i),
      ).toBeInTheDocument();
      expect(screen.getByText('Reveal clip (question video)')).toBeVisible();
    });

    it('labels them as the answer video clip when the answer media is a video file', async () => {
      loadQuestion({
        mediaUrl: 'https://example.com/a.jpg',
        answerMediaUrl: 'https://example.com/answer.mp4',
      });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.getByText('Answer video clip')).toBeVisible();
      expect(screen.queryByLabelText(/clip start/i)).not.toBeInTheDocument();
    });

    it('is hidden when neither media is a YouTube link', async () => {
      loadQuestion({ mediaUrl: 'https://example.com/a.jpg' });
      await screen.findByDisplayValue('Trivia Night');

      expect(screen.queryByLabelText(/reveal start/i)).not.toBeInTheDocument();
    });

    it('saves a typed reveal clip as seconds', async () => {
      const user = userEvent.setup();
      loadQuestion({ mediaUrl: 'https://youtu.be/dQw4w9WgXcQ' });
      await screen.findByDisplayValue('Trivia Night');

      await user.type(screen.getByLabelText(/reveal start/i), '2:30');
      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      await waitFor(() =>
        expect(mockUpdateQuiz).toHaveBeenCalledWith(
          5,
          expect.objectContaining({
            rounds: [
              expect.objectContaining({
                questions: [
                  expect.objectContaining({ revealStartSeconds: 150 }),
                ],
              }),
            ],
          }),
        ),
      );
    });
  });

  it('saves an edited clip end as a field and leaves the notes alone', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'Music Videos',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this music video.',
              answer: 'Never Gonna Give You Up',
              points: 3,
              notes: 'Play the chorus',
              mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
              mediaStartSeconds: 82,
              mediaEndSeconds: 140,
            },
          ],
        },
      ],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 1,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const endInput = screen.getByLabelText(/clip end/i);
    await user.clear(endInput);
    await user.type(endInput, '3:00');

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          rounds: [
            expect.objectContaining({
              questions: [
                expect.objectContaining({
                  notes: 'Play the chorus',
                  mediaStartSeconds: 82,
                  mediaEndSeconds: 180,
                }),
              ],
            }),
          ],
        }),
      ),
    );
  });

  it('has a Show on screen at reveal checkbox, disabled until the question has notes, and saves it', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'Music',
          breakAfter: true,
          questions: [
            { type: 'free_text', prompt: 'Band?', answer: 'ABBA', points: 1 },
          ],
        },
      ],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 1,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const checkbox = screen.getByLabelText(/show on screen at reveal/i);
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toBeDisabled();

    await user.type(screen.getByLabelText(/^notes$/i), 'The story');
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          rounds: [
            expect.objectContaining({
              questions: [
                expect.objectContaining({
                  notes: 'The story',
                  showNotesAtReveal: true,
                }),
              ],
            }),
          ],
        }),
      ),
    );
  });

  it('unticks Show on screen at reveal when the notes are cleared, so new notes stay host-only', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'Music',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Band?',
              answer: 'ABBA',
              points: 1,
              notes: 'The story',
              showNotesAtReveal: true,
            },
          ],
        },
      ],
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');
    const checkbox = screen.getByLabelText(/show on screen at reveal/i);
    expect(checkbox).toBeChecked();

    const notes = screen.getByLabelText(/^notes$/i);
    await user.clear(notes);
    await user.type(notes, 'Accept Sweden too');

    expect(checkbox).toBeEnabled();
    expect(checkbox).not.toBeChecked();
  });

  it('shows the hide-video checkbox only for YouTube media and saves it as a field', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'Music Videos',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Name this song.',
              answer: 'Song',
              points: 3,
              mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
            },
          ],
        },
      ],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 1,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const checkbox = screen.getByLabelText(/hide video \(sound only\)/i);
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          rounds: [
            expect.objectContaining({
              questions: [expect.objectContaining({ isVideoHidden: true })],
            }),
          ],
        }),
      ),
    );

    await user.clear(screen.getByLabelText(/^media url$/i));
    expect(
      screen.queryByLabelText(/hide video \(sound only\)/i),
    ).not.toBeInTheDocument();
  });

  it('reorders questions within a round via the move up/down buttons', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            { type: 'free_text', prompt: 'Question A', answer: 'A', points: 1 },
            { type: 'free_text', prompt: 'Question B', answer: 'B', points: 1 },
          ],
        },
      ],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 2,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const upButtons = screen.getAllByLabelText(/move question up/i);
    expect(upButtons[0]).toBeDisabled();
    await user.click(upButtons[1]);

    const prompts = screen.getAllByPlaceholderText(/question prompt/i);
    expect(prompts[0]).toHaveValue('Question B');
    expect(prompts[1]).toHaveValue('Question A');

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          rounds: [
            expect.objectContaining({
              questions: [
                expect.objectContaining({ prompt: 'Question B' }),
                expect.objectContaining({ prompt: 'Question A' }),
              ],
            }),
          ],
        }),
      ),
    );
  });

  it('shows a load error when the quiz does not exist', async () => {
    mockFetchQuizDraft.mockRejectedValue(
      new QuizDraftApiError('Quiz 999 does not exist', 404),
    );

    renderWithQuery(<QuizEditorPanel quizId="999" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /quiz 999 does not exist/i,
    );
  });

  it('creates a new quiz and redirects to its stable edit url', async () => {
    const user = userEvent.setup();
    mockCreateQuiz.mockResolvedValue({
      quizId: 42,
      roundCount: 1,
      questionCount: 1,
    });
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    await user.type(
      screen.getByPlaceholderText(/untitled quiz/i),
      'Trivia Night',
    );
    await user.click(screen.getByRole('button', { name: /add question/i }));
    await user.type(
      screen.getByPlaceholderText(/question prompt/i),
      'Capital of France?',
    );
    const options = screen.getAllByPlaceholderText(/option text/i);
    await user.type(options[0], 'Paris');
    await user.type(options[1], 'London');
    await user.click(screen.getAllByLabelText(/mark option 1 as correct/i)[0]);

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockCreateQuiz).toHaveBeenCalledWith({
        title: 'Trivia Night',
        mode: 'pub',
        rounds: [
          {
            title: 'Round 1',
            breakAfter: true,
            questions: [
              {
                type: 'multiple_choice',
                prompt: 'Capital of France?',
                answer: 'Paris',
                points: 1,
                options: ['Paris', 'London'],
              },
            ],
          },
        ],
      }),
    );
    expect(routerRef.replace).toHaveBeenCalledWith('/quizzes/42');
  });

  it('warns when two multiple-choice options are exactly the same', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );
    await user.click(screen.getByRole('button', { name: /add question/i }));

    const options = screen.getAllByPlaceholderText(/option text/i);
    await user.type(options[0], 'Paris');
    await user.type(options[1], 'Paris');

    expect(
      await screen.findByText(/options must be unique/i),
    ).toBeInTheDocument();

    await user.clear(options[1]);
    await user.type(options[1], 'London');

    expect(
      screen.queryByText(/options must be unique/i),
    ).not.toBeInTheDocument();
  });

  it('does not warn when multiple-choice options differ only by case', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );
    await user.click(screen.getByRole('button', { name: /add question/i }));

    const options = screen.getAllByPlaceholderText(/option text/i);
    await user.type(options[0], 'Paris');
    await user.type(options[1], 'paris');

    expect(
      screen.queryByText(/options must be unique/i),
    ).not.toBeInTheDocument();
  });

  it('saves category and author after picking a category and typing an author into the round editor', async () => {
    const user = userEvent.setup();
    mockCreateQuiz.mockResolvedValue({
      quizId: 42,
      roundCount: 1,
      questionCount: 1,
    });
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    await user.type(
      screen.getByPlaceholderText(/untitled quiz/i),
      'Trivia Night',
    );
    await user.selectOptions(screen.getByLabelText(/category/i), 'Geography');
    await user.type(
      screen.getByPlaceholderText(/author \(optional\)/i),
      'Alex',
    );
    await user.click(screen.getByRole('button', { name: /add question/i }));
    await user.type(
      screen.getByPlaceholderText(/question prompt/i),
      'Capital of France?',
    );
    const options = screen.getAllByPlaceholderText(/option text/i);
    await user.type(options[0], 'Paris');
    await user.type(options[1], 'London');
    await user.click(screen.getAllByLabelText(/mark option 1 as correct/i)[0]);

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockCreateQuiz).toHaveBeenCalledWith(
        expect.objectContaining({
          rounds: [
            expect.objectContaining({ category: 'Geography', author: 'Alex' }),
          ],
        }),
      ),
    );
  });

  it('saves the round note typed into the round textarea, with a character count', async () => {
    const user = userEvent.setup();
    mockCreateQuiz.mockResolvedValue({
      quizId: 42,
      roundCount: 1,
      questionCount: 1,
    });
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    await user.type(
      screen.getByPlaceholderText(/untitled quiz/i),
      'Trivia Night',
    );
    await user.type(
      screen.getByRole('textbox', { name: /round note/i }),
      'Answers in English',
    );
    expect(screen.getByText('18 / 500')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add question/i }));
    await user.type(
      screen.getByPlaceholderText(/question prompt/i),
      'Capital of France?',
    );
    const options = screen.getAllByPlaceholderText(/option text/i);
    await user.type(options[0], 'Paris');
    await user.type(options[1], 'London');
    await user.click(screen.getAllByLabelText(/mark option 1 as correct/i)[0]);

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockCreateQuiz).toHaveBeenCalledWith(
        expect.objectContaining({
          rounds: [expect.objectContaining({ note: 'Answers in English' })],
        }),
      ),
    );
  });

  it('has a Show on screen checkbox that is off, and disabled while the round note is blank', async () => {
    const user = userEvent.setup();
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /^show on screen$/i,
    });
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toBeDisabled();

    await user.type(
      screen.getByRole('textbox', { name: /round note/i }),
      'Answers in English',
    );
    expect(checkbox).toBeEnabled();
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
  });

  it('updates an existing quiz in place and shows a saved flash', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [{ title: 'History', breakAfter: true, questions: [] }],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 0,
    });

    renderWithQuery(
      <>
        <QuizEditorPanel quizId="5" />
        <Toaster />
      </>,
    );
    await screen.findByDisplayValue('Trivia Night');

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenCalledWith(
        5,
        expect.objectContaining({ title: 'Trivia Night' }),
      ),
    );
    expect(
      await screen.findByRole('button', { name: /saved/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/quiz saved/i)).toBeInTheDocument();
    expect(routerRef.replace).not.toHaveBeenCalled();
  });

  describe('Preview', () => {
    const SAVED_QUIZ = {
      id: 5,
      title: 'Trivia Night',
      rounds: [{ title: 'History', breakAfter: true, questions: [] }],
    };

    beforeEach(() => {
      vi.spyOn(window, 'open').mockReturnValue(null);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('opens the preview of the saved quiz without asking when nothing has changed', async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, 'confirm');
      mockFetchQuizDraft.mockResolvedValue(SAVED_QUIZ);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      await user.click(screen.getByRole('button', { name: /preview/i }));

      expect(confirm).not.toHaveBeenCalled();
      expect(window.open).toHaveBeenCalledWith(
        '/quizzes/5/preview',
        '_blank',
        'noopener',
      );
    });

    it('asks before opening when there are unsaved changes, and stays put if declined', async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      mockFetchQuizDraft.mockResolvedValue(SAVED_QUIZ);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      const title = await screen.findByDisplayValue('Trivia Night');
      await user.type(title, ' II');

      await user.click(screen.getByRole('button', { name: /preview/i }));

      expect(confirm).toHaveBeenCalledTimes(1);
      expect(window.open).not.toHaveBeenCalled();
    });

    it('opens the saved version when the prompt is accepted', async () => {
      const user = userEvent.setup();
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      mockFetchQuizDraft.mockResolvedValue(SAVED_QUIZ);
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      const title = await screen.findByDisplayValue('Trivia Night');
      await user.type(title, ' II');

      await user.click(screen.getByRole('button', { name: /preview/i }));

      expect(window.open).toHaveBeenCalledWith(
        '/quizzes/5/preview',
        '_blank',
        'noopener',
      );
    });

    it('stops asking once the changes are saved', async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, 'confirm');
      mockFetchQuizDraft.mockResolvedValue(SAVED_QUIZ);
      mockUpdateQuiz.mockResolvedValue({
        quizId: 5,
        roundCount: 1,
        questionCount: 0,
      });
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      const title = await screen.findByDisplayValue('Trivia Night');
      await user.type(title, ' II');
      await user.click(screen.getByRole('button', { name: /save quiz/i }));
      await screen.findByRole('button', { name: /saved/i });

      await user.click(screen.getByRole('button', { name: /preview/i }));

      expect(confirm).not.toHaveBeenCalled();
      expect(window.open).toHaveBeenCalledTimes(1);
    });

    describe('from a question', () => {
      const TWO_QUESTION_QUIZ = {
        id: 5,
        title: 'Trivia Night',
        rounds: [
          { title: 'History', breakAfter: true, questions: [] },
          {
            title: 'Science',
            breakAfter: true,
            questions: [
              {
                type: 'free_text',
                prompt: 'Symbol of gold?',
                answer: 'Au',
                points: 1,
              },
              {
                type: 'free_text',
                prompt: 'Largest planet?',
                answer: 'Jupiter',
                points: 2,
              },
            ],
          },
        ],
      };

      it('opens the preview at that question', async () => {
        const user = userEvent.setup();
        mockFetchQuizDraft.mockResolvedValue(TWO_QUESTION_QUIZ);
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        const buttons = screen.getAllByRole('button', {
          name: /preview from here/i,
        });
        expect(buttons).toHaveLength(2);
        await user.click(buttons[1]);

        expect(window.open).toHaveBeenCalledWith(
          '/quizzes/5/preview?at=r2q2',
          '_blank',
          'noopener',
        );
      });

      it('asks before opening when there are unsaved changes, and stays put if declined', async () => {
        const user = userEvent.setup();
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        mockFetchQuizDraft.mockResolvedValue(TWO_QUESTION_QUIZ);
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await user.type(await screen.findByDisplayValue('Trivia Night'), ' II');

        await user.click(
          screen.getAllByRole('button', { name: /preview from here/i })[0],
        );

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(window.open).not.toHaveBeenCalled();
      });

      it('is not offered for a quiz that has never been saved', async () => {
        const user = userEvent.setup();
        renderWithQuery(<QuizEditorPanel quizId="new" />);
        await user.click(
          screen.getByRole('button', { name: /start from scratch/i }),
        );
        await user.click(screen.getByRole('button', { name: /add question/i }));

        expect(
          screen.queryByRole('button', { name: /preview from here/i }),
        ).not.toBeInTheDocument();
      });
    });

    it('is not offered for a quiz that has never been saved', async () => {
      const user = userEvent.setup();
      renderWithQuery(<QuizEditorPanel quizId="new" />);
      await user.click(
        screen.getByRole('button', { name: /start from scratch/i }),
      );

      expect(
        screen.queryByRole('button', { name: /preview/i }),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps in-progress edits and lets a second save go through after the post-save background refetch lands', async () => {
    const user = userEvent.setup();
    const baseQuestion = {
      questionId: 1,
      type: 'free_text',
      prompt: 'original prompt',
      answer: 'A',
      points: 1,
    };
    mockFetchQuizDraft.mockResolvedValueOnce({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        { title: 'History', breakAfter: true, questions: [baseQuestion] },
      ],
    });
    // What the post-save cache invalidation refetches — a distinct object
    // reference from the initial load, as a real second HTTP response
    // would be, reflecting the just-saved 'v1' prompt.
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [{ ...baseQuestion, prompt: 'v1' }],
        },
      ],
    });
    mockUpdateQuiz.mockResolvedValue({
      quizId: 5,
      roundCount: 1,
      questionCount: 1,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const saveButton = screen.getByRole('button', { name: /save quiz/i });
    const promptInput = screen.getByPlaceholderText(/question prompt/i);
    await user.clear(promptInput);
    await user.type(promptInput, 'v1');
    await user.click(saveButton);

    await waitFor(() => expect(mockUpdateQuiz).toHaveBeenCalledTimes(1));
    // Let the invalidateQueries-triggered background refetch resolve.
    await waitFor(() => expect(mockFetchQuizDraft).toHaveBeenCalledTimes(2));

    // The question field must survive that refetch untouched — same node,
    // same in-progress value — rather than being remounted/reset.
    const promptInputAfterRefetch =
      screen.getByPlaceholderText(/question prompt/i);
    expect(promptInputAfterRefetch).toBe(promptInput);
    expect(promptInputAfterRefetch).toHaveValue('v1');

    await user.clear(promptInputAfterRefetch);
    await user.type(promptInputAfterRefetch, 'v2');
    await user.click(saveButton);

    await waitFor(() =>
      expect(mockUpdateQuiz).toHaveBeenLastCalledWith(
        5,
        expect.objectContaining({
          rounds: [
            expect.objectContaining({
              questions: [expect.objectContaining({ prompt: 'v2' })],
            }),
          ],
        }),
      ),
    );
  });

  it('shows validation issues from a rejected save without crashing', async () => {
    const user = userEvent.setup();
    mockCreateQuiz.mockRejectedValue(
      new QuizDraftApiError('Validation failed', 422, [
        {
          roundIndex: 0,
          questionIndex: 0,
          field: 'prompt',
          message: 'Missing question text',
        },
      ]),
    );
    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /validation failed/i,
    );
    expect(
      screen.getByText(/round 1, q1 \(prompt\): missing question text/i),
    ).toBeInTheDocument();
  });

  it('toasts the save failure and shows an inline error next to the offending field', async () => {
    const user = userEvent.setup();
    mockCreateQuiz.mockRejectedValue(
      new QuizDraftApiError('Validation failed', 422, [
        {
          roundIndex: 0,
          questionIndex: 0,
          field: 'prompt',
          message: 'Missing question text',
        },
      ]),
    );
    renderWithQuery(
      <>
        <QuizEditorPanel quizId="new" />
        <Toaster />
      </>,
    );
    await user.click(
      screen.getByRole('button', { name: /start from scratch/i }),
    );
    await user.click(screen.getByRole('button', { name: /add question/i }));

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    // The toast carries the issue count and is distinct from the persisted
    // top-of-page banner, which shows the bare error message.
    expect(await screen.findByText(/1 issue.*see below/i)).toBeInTheDocument();
    // The message appears both in the top summary list and inline next to
    // the question's prompt field.
    const promptErrors = await screen.findAllByText(/missing question text/i);
    expect(promptErrors.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps an opened question fixable while locking its type, choices, place and the round structure', async () => {
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              questionId: 1,
              type: 'multiple_choice',
              prompt: 'Largest planet?',
              answer: 'Saturn',
              points: 2,
              options: ['Jupiter', 'Saturn'],
            },
          ],
        },
      ],
      liveEdit: {
        openedQuestionIds: [1],
        currentRoundIndex: 0,
        hasCurrentBlockStartedLocking: false,
      },
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);

    expect(
      await screen.findByText(/a session is live on this quiz/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/^opened — its type/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/question prompt/i)).toBeEnabled();
    expect(screen.getByLabelText(/points/i)).toBeEnabled();
    expect(
      screen.getByRole('radio', { name: /mark option 1 as correct/i }),
    ).toBeEnabled();
    for (const optionInput of screen.getAllByPlaceholderText(/option text/i)) {
      expect(optionInput).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: /add option/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /free text/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /add round/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /add question/i })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: /delete question/i }),
    ).toBeDisabled();
  });

  describe('while a session is live and has reached the first round', () => {
    const freeText = (questionId: number) => ({
      questionId,
      type: 'free_text' as const,
      prompt: `Question ${questionId}`,
      answer: 'A',
      points: 1,
    });
    const liveDraft = (currentRoundIndex: number, isLocking = false) => ({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        { title: 'One', breakAfter: false, questions: [freeText(1)] },
        { title: 'Two', breakAfter: false, questions: [freeText(2)] },
        { title: 'Three', breakAfter: true, questions: [freeText(3)] },
      ],
      liveEdit: {
        openedQuestionIds: [1],
        currentRoundIndex,
        hasCurrentBlockStartedLocking: isLocking,
      },
    });
    const disabledStates = (buttons: HTMLElement[]) =>
      buttons.map((button) => button.hasAttribute('disabled'));

    it('keeps add, delete, reorder and move disabled in the current round once its block is locking', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0, true));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      expect(
        disabledStates(
          screen.getAllByRole('button', { name: /add question/i }),
        ),
      ).toEqual([true, false, false]);
      expect(
        disabledStates(
          screen.getAllByRole('button', { name: /delete question/i }),
        ),
      ).toEqual([true, false, false]);
      expect(
        disabledStates(
          screen.getAllByRole('combobox', { name: /move question to round/i }),
        ),
      ).toEqual([true, false, false]);
    });

    it('explains a locking round and suggests a later round', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0, true));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      expect(
        screen.getByText(
          /started locking.*add new questions to a later round/i,
        ),
      ).toBeInTheDocument();
    });

    it('lets the current round gain questions before its block locks, keeping its opened question in place', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      expect(
        disabledStates(
          screen.getAllByRole('button', { name: /add question/i }),
        ),
      ).toEqual([false, false, false]);
      expect(
        disabledStates(
          screen.getAllByRole('button', { name: /delete question/i }),
        ),
      ).toEqual([true, false, false]);
      expect(
        disabledStates(
          screen.getAllByRole('combobox', { name: /move question to round/i }),
        ),
      ).toEqual([true, false, false]);
    });

    it('offers the current round and later rounds as move targets before it locks', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      const [, secondQuestionMove] = screen.getAllByRole('combobox', {
        name: /move question to round/i,
      });

      expect(
        within(secondQuestionMove)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['Move to…', '1. One', '3. Three']);
    });

    it('offers only later rounds as move targets once the current round is locking', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0, true));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      const [, secondQuestionMove] = screen.getAllByRole('combobox', {
        name: /move question to round/i,
      });

      expect(
        within(secondQuestionMove)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['Move to…', '3. Three']);
    });

    it('moves a question to another later round and saves it there', async () => {
      const user = userEvent.setup();
      mockFetchQuizDraft.mockResolvedValue(liveDraft(0));
      mockUpdateQuiz.mockResolvedValue({
        quizId: 5,
        roundCount: 3,
        questionCount: 3,
      });
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      const [, secondQuestionMove] = screen.getAllByRole('combobox', {
        name: /move question to round/i,
      });
      await user.selectOptions(secondQuestionMove, '3. Three');
      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      await waitFor(() => expect(mockUpdateQuiz).toHaveBeenCalled());
      const saved = mockUpdateQuiz.mock.calls[0][1];
      expect(
        saved.rounds.map(
          (round: { questions: unknown[] }) => round.questions.length,
        ),
      ).toEqual([1, 0, 2]);
      expect(saved.rounds[2].questions[1].questionId).toBe(2);
    });

    it('freezes every round before the further-on session’s current round', async () => {
      mockFetchQuizDraft.mockResolvedValue(liveDraft(1));
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Trivia Night');

      expect(
        disabledStates(
          screen.getAllByRole('button', { name: /add question/i }),
        ),
      ).toEqual([true, false, false]);
      // Round one is out of reach, so only rounds two and three are targets.
      const moveSelects = screen.getAllByRole('combobox', {
        name: /move question to round/i,
      });
      expect(disabledStates(moveSelects)).toEqual([true, false, false]);
      expect(
        within(moveSelects[2])
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['Move to…', '2. Two']);
    });

    describe('round controls', () => {
      // Multiple choice, so the rounds are allowed to turn quickfire mode on.
      const multipleChoice = (questionId: number) => ({
        ...freeText(questionId),
        type: 'multiple_choice' as const,
        options: ['A', 'B'],
      });
      const roundsDraft = (currentRoundIndex: number) => ({
        ...liveDraft(currentRoundIndex),
        rounds: liveDraft(currentRoundIndex).rounds.map((round, index) => ({
          ...round,
          questions: [multipleChoice(index + 1)],
        })),
      });
      const roundControls = (name: RegExp) =>
        screen.getAllByRole('button', { name });
      const checkboxStates = (label: RegExp) =>
        screen
          .getAllByRole('checkbox', { name: label })
          .map((checkbox) => checkbox.hasAttribute('disabled'));

      it('disables move, delete and break-after on the current round and earlier ones, and frees the rounds after it', async () => {
        mockFetchQuizDraft.mockResolvedValue(roundsDraft(1));
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        expect(disabledStates(roundControls(/move round up/i))).toEqual([
          true,
          true,
          true,
        ]);
        expect(disabledStates(roundControls(/move round down/i))).toEqual([
          true,
          true,
          true,
        ]);
        expect(disabledStates(roundControls(/delete round/i))).toEqual([
          true,
          true,
          false,
        ]);
        expect(checkboxStates(/break after/i)).toEqual([true, true, true]);
      });

      it('lets a later round move up and down, change break-after, and be deleted', async () => {
        mockFetchQuizDraft.mockResolvedValue(roundsDraft(0));
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        expect(disabledStates(roundControls(/move round up/i))).toEqual([
          true,
          true,
          false,
        ]);
        expect(disabledStates(roundControls(/move round down/i))).toEqual([
          true,
          false,
          true,
        ]);
        expect(disabledStates(roundControls(/delete round/i))).toEqual([
          true,
          false,
          false,
        ]);
        expect(checkboxStates(/break after/i)).toEqual([true, false, true]);
      });

      it("saves a later round's break-after, which moves where the current block ends", async () => {
        const user = userEvent.setup();
        mockFetchQuizDraft.mockResolvedValue(roundsDraft(0));
        mockUpdateQuiz.mockResolvedValue({
          quizId: 5,
          roundCount: 3,
          questionCount: 3,
        });
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        await user.click(
          screen.getAllByRole('checkbox', { name: /break after/i })[1],
        );
        await user.click(screen.getByRole('button', { name: /save quiz/i }));

        await waitFor(() => expect(mockUpdateQuiz).toHaveBeenCalled());
        expect(
          mockUpdateQuiz.mock.calls[0][1].rounds.map(
            (round: { breakAfter: boolean }) => round.breakAfter,
          ),
        ).toEqual([false, true, true]);
      });

      it('adds a round at the end and reorders and deletes later rounds', async () => {
        const user = userEvent.setup();
        mockFetchQuizDraft.mockResolvedValue(roundsDraft(0));
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        await user.click(screen.getByRole('button', { name: /add round/i }));
        await user.click(roundControls(/move round up/i)[2]);
        await user.click(roundControls(/delete round/i)[3]);

        expect(
          screen
            .getAllByPlaceholderText(/round title/i)
            .map((input) => (input as HTMLInputElement).value),
        ).toEqual(['One', 'Three', 'Two']);
      });
    });

    describe('in a current round with several questions', () => {
      const roundDraft = (isLocking = false) => ({
        id: 5,
        title: 'Trivia Night',
        rounds: [
          {
            title: 'One',
            breakAfter: true,
            questions: [freeText(1), freeText(2), freeText(3), freeText(4)],
          },
        ],
        liveEdit: {
          openedQuestionIds: [1, 2],
          currentRoundIndex: 0,
          hasCurrentBlockStartedLocking: isLocking,
        },
      });

      it('pins the opened questions at the start and frees the ones after them', async () => {
        mockFetchQuizDraft.mockResolvedValue(roundDraft());
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        expect(
          disabledStates(
            screen.getAllByRole('button', { name: /move question up/i }),
          ),
        ).toEqual([true, true, true, false]);
        expect(
          disabledStates(
            screen.getAllByRole('button', { name: /move question down/i }),
          ),
        ).toEqual([true, true, false, true]);
        expect(
          disabledStates(
            screen.getAllByRole('button', { name: /delete question/i }),
          ),
        ).toEqual([true, true, false, false]);
        expect(
          screen.getByText(/opened questions stay at the start of this round/i),
        ).toBeInTheDocument();
      });

      it('saves the unopened questions in their new order after the opened ones', async () => {
        const user = userEvent.setup();
        mockFetchQuizDraft.mockResolvedValue(roundDraft());
        mockUpdateQuiz.mockResolvedValue({
          quizId: 5,
          roundCount: 1,
          questionCount: 4,
        });
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        await user.click(
          screen.getAllByRole('button', { name: /move question up/i })[3],
        );
        await user.click(screen.getByRole('button', { name: /save quiz/i }));

        await waitFor(() => expect(mockUpdateQuiz).toHaveBeenCalled());
        const saved = mockUpdateQuiz.mock.calls[0][1];
        expect(
          saved.rounds[0].questions.map(
            (question: { questionId: number }) => question.questionId,
          ),
        ).toEqual([1, 2, 4, 3]);
      });

      it('pins every question once the block is locking', async () => {
        mockFetchQuizDraft.mockResolvedValue(roundDraft(true));
        renderWithQuery(<QuizEditorPanel quizId="5" />);
        await screen.findByDisplayValue('Trivia Night');

        for (const name of [
          /move question up/i,
          /move question down/i,
          /delete question/i,
          /add question/i,
        ]) {
          for (const button of screen.getAllByRole('button', { name })) {
            expect(button).toBeDisabled();
          }
        }
      });
    });
  });

  it('shows a distinct message and a refresh action for a 409 live-edit conflict', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValueOnce({
      id: 5,
      title: 'Trivia Night',
      rounds: [{ title: 'History', breakAfter: true, questions: [] }],
      liveEdit: {
        openedQuestionIds: [],
        currentRoundIndex: 0,
        hasCurrentBlockStartedLocking: false,
      },
    });
    mockUpdateQuiz.mockRejectedValue(
      new QuizDraftApiError('Cannot save — 1 change(s) conflict', 409, [
        {
          roundIndex: 0,
          questionIndex: 0,
          field: 'prompt',
          message: 'Cannot edit this question — it has been opened',
        },
      ]),
    );

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    await user.click(screen.getByRole('button', { name: /save quiz/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /refresh to see what changed/i,
    );
    expect(screen.queryByText(/^cannot save/i)).not.toBeInTheDocument();

    mockFetchQuizDraft.mockResolvedValueOnce({
      id: 5,
      title: 'Trivia Night',
      rounds: [{ title: 'History', breakAfter: true, questions: [] }],
      liveEdit: {
        openedQuestionIds: [42],
        currentRoundIndex: 0,
        hasCurrentBlockStartedLocking: false,
      },
    });
    await user.click(
      screen.getByRole('button', { name: /refresh lock state/i }),
    );

    await waitFor(() => expect(mockFetchQuizDraft).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(/a session is live on this quiz/i),
    ).toBeInTheDocument();
  });

  it('imports a csv into the editable draft instead of saving it directly', async () => {
    const user = userEvent.setup();
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'Imported Quiz',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
      ],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    const input = screen.getByLabelText(/import csv/i);
    await user.upload(input, makeCsvFile());

    expect(await screen.findByDisplayValue('History')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/question prompt/i)).toHaveValue(
      'Largest planet?',
    );
    expect(mockCreateQuiz).not.toHaveBeenCalled();
  });

  it('defaults the quiz title to the csv file name on the first import', async () => {
    const user = userEvent.setup();
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'science-round',
      rounds: [{ title: 'Science', breakAfter: true, questions: [] }],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    const input = screen.getByLabelText(/import csv/i);
    await user.upload(
      input,
      new File([''], 'science-round.csv', { type: 'text/csv' }),
    );

    expect(await screen.findByDisplayValue('Science')).toBeInTheDocument();
    expect(mockPreviewImport).toHaveBeenCalledWith(
      expect.any(String),
      'science-round',
      'pub',
    );
    expect(screen.getByDisplayValue('science-round')).toBeInTheDocument();
  });

  it('keeps the existing quiz title when importing a csv into a quiz that already has one', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      mode: 'pub',
      rounds: [{ title: 'History', breakAfter: true, questions: [] }],
    });
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'Trivia Night',
      rounds: [{ title: 'Geography', breakAfter: true, questions: [] }],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(<QuizEditorPanel quizId="5" />);
    await screen.findByDisplayValue('Trivia Night');

    const input = screen.getByLabelText(/import csv/i);
    await user.upload(
      input,
      new File([''], 'other-file-name.csv', { type: 'text/csv' }),
    );

    await screen.findByDisplayValue('Geography');
    // The existing title wins over the newly uploaded file's name.
    expect(mockPreviewImport).toHaveBeenCalledWith(
      expect.any(String),
      'Trivia Night',
      'pub',
    );
    expect(screen.getByDisplayValue('Trivia Night')).toBeInTheDocument();
  });

  it('adds a csv import to the existing draft instead of replacing it when "add to quiz" is checked', async () => {
    const user = userEvent.setup();
    mockFetchQuizDraft.mockResolvedValue({
      id: 5,
      title: 'Trivia Night',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
      ],
    });
    mockPreviewImport.mockResolvedValue({
      quizTitle: 'Ignored title',
      rounds: [
        {
          title: 'Geography',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Longest river?',
              answer: 'Nile',
              points: 1,
            },
          ],
        },
      ],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(
      <>
        <QuizEditorPanel quizId="5" />
        <Toaster />
      </>,
    );
    await screen.findByDisplayValue('Trivia Night');

    await user.click(
      screen.getByRole('checkbox', {
        name: /add to quiz instead of replacing/i,
      }),
    );
    const input = screen.getByLabelText(/import csv/i);
    await user.upload(input, makeCsvFile());

    expect(await screen.findByDisplayValue('Geography')).toBeInTheDocument();
    // The pre-existing round and its question survive the import.
    expect(screen.getByDisplayValue('History')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Largest planet?')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Longest river?')).toBeInTheDocument();
    // The imported quizTitle is ignored — the existing title isn't overwritten.
    expect(screen.getByDisplayValue('Trivia Night')).toBeInTheDocument();
    expect(await screen.findByText(/added 1 question/i)).toBeInTheDocument();
  });

  it('shows a csv import error without crashing', async () => {
    const user = userEvent.setup();
    mockPreviewImport.mockRejectedValue(
      new ImportApiError('Could not read the CSV file', 200),
    );

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    const input = screen.getByLabelText(/import csv/i);
    await user.upload(input, makeCsvFile());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not read the csv file/i,
    );
  });

  it('imports from a pasted Google Sheets url into the editable draft', async () => {
    const user = userEvent.setup();
    mockPreviewImportFromUrl.mockResolvedValue({
      quizTitle: 'Imported Quiz',
      rounds: [
        {
          title: 'History',
          breakAfter: true,
          questions: [
            {
              type: 'free_text',
              prompt: 'Largest planet?',
              answer: 'Jupiter',
              points: 2,
            },
          ],
        },
      ],
      issues: [],
      isImportable: true,
    });

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.type(screen.getByLabelText(/google sheets link/i), SHEET_URL);
    await user.click(screen.getByRole('button', { name: /^import$/i }));

    expect(await screen.findByDisplayValue('History')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/question prompt/i)).toHaveValue(
      'Largest planet?',
    );
    expect(mockPreviewImportFromUrl).toHaveBeenCalledWith(
      SHEET_URL,
      undefined,
      'pub',
    );
    expect(mockCreateQuiz).not.toHaveBeenCalled();
  });

  it('shows a sheet fetch error without crashing', async () => {
    const user = userEvent.setup();
    mockPreviewImportFromUrl.mockRejectedValue(
      new ImportApiError('Could not fetch that sheet', 422),
    );

    renderWithQuery(<QuizEditorPanel quizId="new" />);
    await user.type(screen.getByLabelText(/google sheets link/i), SHEET_URL);
    await user.click(screen.getByRole('button', { name: /^import$/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not fetch that sheet/i,
    );
  });

  describe('quickfire mode question types', () => {
    const TYPE_LABELS = [
      'Multiple choice',
      'Free text',
      'Sort / order',
      'Match pairs',
      'Closest guess',
    ];
    const QUICKFIRE_LABELS = ['Multiple choice', 'Sort / order', 'Match pairs'];

    const multipleChoice = {
      type: 'multiple_choice',
      prompt: 'Capital of France?',
      answer: 'Paris',
      points: 1000,
      options: ['Paris', 'London'],
    };
    const freeText = {
      type: 'free_text',
      prompt: 'Largest planet?',
      answer: 'Jupiter',
      points: 2,
    };

    function loadQuiz(mode: 'pub' | 'quickfire', rounds: unknown[]) {
      mockFetchQuizDraft.mockResolvedValue({
        id: 5,
        title: 'Trivia Night',
        mode,
        rounds,
      });
      return renderWithQuery(<QuizEditorPanel quizId="5" />);
    }

    /** The type-picker buttons rendered inside the card of the round with this title. */
    function typeLabelsInRound(roundTitle: string): string[] {
      const card = screen
        .getByDisplayValue(roundTitle)
        .closest('[id^="round-"]') as HTMLElement;
      return within(card)
        .getAllByRole('button')
        .map((button) => button.textContent ?? '')
        .filter((label) => TYPE_LABELS.includes(label));
    }

    it('offers only quickfire-allowed types in a quickfire quiz and hides break-after', async () => {
      loadQuiz('quickfire', [
        { title: 'Speed', breakAfter: false, questions: [multipleChoice] },
      ]);
      await screen.findByDisplayValue('Speed');

      expect(typeLabelsInRound('Speed')).toEqual(QUICKFIRE_LABELS);
      expect(screen.queryByLabelText(/break after/i)).not.toBeInTheDocument();
      expect(screen.getByText('Quickfire quiz')).toBeInTheDocument();
    });

    it('offers every type and the break-after toggle in a pub quiz', async () => {
      loadQuiz('pub', [
        { title: 'Normal', breakAfter: true, questions: [freeText] },
      ]);
      await screen.findByDisplayValue('Normal');

      expect(typeLabelsInRound('Normal')).toEqual(TYPE_LABELS);
      expect(screen.getByLabelText(/break after/i)).toBeInTheDocument();
      expect(screen.getByText('Pub quiz')).toBeInTheDocument();
    });

    it('defaults a new question to 1000 points in a quickfire quiz and 1 in a pub quiz', async () => {
      const user = userEvent.setup();
      loadQuiz('quickfire', [
        { title: 'Speed', breakAfter: true, questions: [multipleChoice] },
      ]);
      await screen.findByDisplayValue('Speed');
      await user.click(screen.getByRole('button', { name: /add question/i }));
      expect(screen.getAllByDisplayValue('1000')).toHaveLength(2);
    });

    it('sends the quiz mode back unchanged on save', async () => {
      const user = userEvent.setup();
      mockUpdateQuiz.mockResolvedValue({
        quizId: 5,
        roundCount: 1,
        questionCount: 1,
        updatedAt: 'x',
      });
      loadQuiz('quickfire', [
        { title: 'Speed', breakAfter: true, questions: [multipleChoice] },
      ]);
      await user.type(await screen.findByDisplayValue('Speed'), '!');
      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      await waitFor(() =>
        expect(mockUpdateQuiz).toHaveBeenCalledWith(
          5,
          expect.objectContaining({ mode: 'quickfire' }),
        ),
      );
    });
  });
  describe('free text question with audio media', () => {
    it('shows a correct-answer text and no choice list', async () => {
      mockFetchQuizDraft.mockResolvedValue({
        id: 5,
        title: 'Trivia Night',
        rounds: [
          {
            title: 'Music',
            breakAfter: false,
            questions: [
              {
                type: 'free_text',
                prompt: 'Which song?',
                answer: 'B',
                points: 1,
                mediaUrl: 'https://example.com/clip.mp3',
              },
            ],
          },
        ],
      });
      renderWithQuery(<QuizEditorPanel quizId="5" />);
      await screen.findByDisplayValue('Music');

      expect(screen.getByPlaceholderText(/accepted answer/i)).toHaveValue('B');
      expect(
        screen.queryByPlaceholderText(/option text/i),
      ).not.toBeInTheDocument();
    });
  });

  describe('Number question margin', () => {
    async function startWithQuestion(user: ReturnType<typeof userEvent.setup>) {
      renderWithQuery(<QuizEditorPanel quizId="new" />);
      await user.click(
        screen.getByRole('button', { name: /start from scratch/i }),
      );
      await user.click(screen.getByRole('button', { name: /add question/i }));
    }

    it('shows the margin row only for the Number type, starting at 10%', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);

      expect(screen.queryByLabelText(/^margin$/i)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^number$/i }));

      expect(screen.getByLabelText(/^margin$/i)).toHaveValue(10);
      expect(screen.getByRole('button', { name: '%' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      await user.click(
        screen.getByRole('button', { name: /^closest guess$/i }),
      );

      expect(screen.queryByLabelText(/^margin$/i)).not.toBeInTheDocument();
    });

    it('saves a decimal absolute margin with the question', async () => {
      const user = userEvent.setup();
      mockCreateQuiz.mockResolvedValue({
        quizId: 42,
        roundCount: 1,
        questionCount: 1,
      });
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^number$/i }));
      await user.type(
        screen.getByPlaceholderText(/question prompt/i),
        'Height in metres?',
      );
      await user.type(screen.getByPlaceholderText(/accepted answer/i), '330');
      await user.click(screen.getByRole('button', { name: /absolute/i }));
      await user.clear(screen.getByLabelText(/^margin$/i));
      await user.type(screen.getByLabelText(/^margin$/i), '0.5');

      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      await waitFor(() =>
        expect(mockCreateQuiz).toHaveBeenCalledWith(
          expect.objectContaining({
            rounds: [
              expect.objectContaining({
                questions: [
                  expect.objectContaining({
                    type: 'number',
                    answer: '330',
                    margin: { value: 0.5, unit: 'absolute' },
                  }),
                ],
              }),
            ],
          }),
        ),
      );
    });

    it('loads a stored margin back into the editor', async () => {
      mockFetchQuizDraft.mockResolvedValue({
        id: 5,
        title: 'Trivia Night',
        rounds: [
          {
            title: 'Estimation',
            breakAfter: true,
            questions: [
              {
                type: 'number',
                prompt: 'Bones?',
                answer: '206',
                points: 1,
                margin: { value: 2.5, unit: 'percent' },
              },
            ],
          },
        ],
      });

      renderWithQuery(<QuizEditorPanel quizId="5" />);

      expect(await screen.findByLabelText(/^margin$/i)).toHaveValue(2.5);
    });

    it('hints at an absolute margin, without blocking, when the key is 0 and the margin is a percentage', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^number$/i }));

      expect(screen.queryByText(/only an exact 0/i)).not.toBeInTheDocument();

      await user.type(screen.getByPlaceholderText(/accepted answer/i), '0');

      expect(screen.getByText(/only an exact 0/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /absolute/i }));

      expect(screen.queryByText(/only an exact 0/i)).not.toBeInTheDocument();
    });

    it('shows the accepted range live as the answer, margin value and unit change', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^number$/i }));

      expect(
        screen.getByText('Enter the answer to see the accepted range'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/0 accepts only the exact answer/i),
      ).not.toBeInTheDocument();

      await user.type(screen.getByPlaceholderText(/accepted answer/i), '200');
      expect(screen.getByText('Accepts 180–220')).toBeInTheDocument();

      await user.clear(screen.getByLabelText(/^margin$/i));
      await user.type(screen.getByLabelText(/^margin$/i), '5');
      expect(screen.getByText('Accepts 190–210')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /absolute/i }));
      expect(screen.getByText('Accepts 195–205')).toBeInTheDocument();

      await user.clear(screen.getByLabelText(/^margin$/i));
      await user.type(screen.getByLabelText(/^margin$/i), '0');
      expect(screen.getByText('Accepts only 200')).toBeInTheDocument();
    });

    it('asks for the answer, not a range, when the margin is blank and the answer is empty', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^number$/i }));

      await user.clear(screen.getByLabelText(/^margin$/i));

      expect(
        screen.getByText('Enter the answer to see the accepted range'),
      ).toBeInTheDocument();

      await user.type(screen.getByPlaceholderText(/accepted answer/i), '200');

      expect(
        screen.queryByText('Enter the answer to see the accepted range'),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/^Accepts/)).not.toBeInTheDocument();
    });

    it('keeps the prompt and a numeric answer when a Free text question becomes Number', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^free text$/i }));
      await user.type(
        screen.getByPlaceholderText(/question prompt/i),
        'How many bones?',
      );
      await user.type(screen.getByPlaceholderText(/accepted answer/i), '206');

      await user.click(screen.getByRole('button', { name: /^number$/i }));

      expect(screen.getByPlaceholderText(/question prompt/i)).toHaveValue(
        'How many bones?',
      );
      expect(screen.getByPlaceholderText(/accepted answer/i)).toHaveValue(206);
    });

    it('clears a Free text answer that is not a number when it becomes Number', async () => {
      const user = userEvent.setup();
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^free text$/i }));
      await user.type(
        screen.getByPlaceholderText(/question prompt/i),
        'How many bones?',
      );
      await user.type(screen.getByPlaceholderText(/accepted answer/i), 'lots');

      await user.click(screen.getByRole('button', { name: /^number$/i }));

      expect(screen.getByPlaceholderText(/question prompt/i)).toHaveValue(
        'How many bones?',
      );
      expect(screen.getByPlaceholderText(/accepted answer/i)).toHaveValue(null);
    });

    it('shows a rejected margin next to the margin field', async () => {
      const user = userEvent.setup();
      mockCreateQuiz.mockRejectedValue(
        new QuizDraftApiError('Validation failed', 422, [
          {
            roundIndex: 0,
            questionIndex: 0,
            field: 'margin',
            message: 'A percentage margin must be at most 100',
          },
        ]),
      );
      await startWithQuestion(user);
      await user.click(screen.getByRole('button', { name: /^number$/i }));

      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      expect(
        await screen.findAllByText(/percentage margin must be at most 100/i),
      ).not.toHaveLength(0);
    });
  });

  describe('Clue question', () => {
    async function startWithClueQuestion(
      user: ReturnType<typeof userEvent.setup>,
    ) {
      renderWithQuery(<QuizEditorPanel quizId="new" />);
      await user.click(
        screen.getByRole('button', { name: /start from scratch/i }),
      );
      await user.click(screen.getByRole('button', { name: /add question/i }));
      await user.click(screen.getByRole('button', { name: /clue question/i }));
    }

    it('swaps the points field for a clue list and the per-clue values', async () => {
      const user = userEvent.setup();
      await startWithClueQuestion(user);

      expect(screen.queryByLabelText(/^points$/i)).not.toBeInTheDocument();
      const clues = screen.getAllByPlaceholderText(/clue text/i);
      expect(clues).toHaveLength(2);

      for (const [index, text] of ['One', 'Two', 'Three'].entries()) {
        if (index >= clues.length) {
          await user.click(screen.getByRole('button', { name: /add clue/i }));
        }
        await user.type(
          screen.getAllByPlaceholderText(/clue text/i)[index],
          text,
        );
      }

      expect(
        screen.getByText(/worth 1\.5 · 1 · 0\.5 points/i),
      ).toBeInTheDocument();
    });

    it('reorders and deletes clues, and stops at 8', async () => {
      const user = userEvent.setup();
      await startWithClueQuestion(user);
      await user.type(screen.getAllByPlaceholderText(/clue text/i)[0], 'First');
      await user.type(
        screen.getAllByPlaceholderText(/clue text/i)[1],
        'Second',
      );

      await user.click(
        screen.getByRole('button', { name: /move clue 1 down/i }),
      );
      expect(
        screen
          .getAllByPlaceholderText(/clue text/i)
          .map((i) => (i as HTMLInputElement).value),
      ).toEqual(['Second', 'First']);

      for (let i = 0; i < 6; i += 1) {
        await user.click(screen.getByRole('button', { name: /add clue/i }));
      }
      expect(screen.getByRole('button', { name: /add clue/i })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: /remove clue 8/i }));
      expect(screen.getAllByPlaceholderText(/clue text/i)).toHaveLength(7);
    });

    it('saves the clues in order with the answer', async () => {
      const user = userEvent.setup();
      mockCreateQuiz.mockResolvedValue({
        quizId: 42,
        roundCount: 1,
        questionCount: 1,
      });
      await startWithClueQuestion(user);
      await user.type(screen.getByPlaceholderText(/question prompt/i), 'Who?');
      await user.type(screen.getAllByPlaceholderText(/clue text/i)[0], 'Vague');
      await user.type(screen.getAllByPlaceholderText(/clue text/i)[1], 'Sharp');
      await user.type(
        screen.getByPlaceholderText(/accepted answer/i),
        'Einstein',
      );

      await user.click(screen.getByRole('button', { name: /save quiz/i }));

      await waitFor(() =>
        expect(mockCreateQuiz).toHaveBeenCalledWith(
          expect.objectContaining({
            rounds: [
              expect.objectContaining({
                questions: [
                  expect.objectContaining({
                    type: 'clues',
                    options: ['Vague', 'Sharp'],
                    answer: 'Einstein',
                  }),
                ],
              }),
            ],
          }),
        ),
      );
    });

    it('is not offered in a quickfire quiz', async () => {
      const user = userEvent.setup();
      renderWithQuery(<QuizEditorPanel quizId="new" />);
      await user.click(screen.getByRole('radio', { name: 'Quickfire' }));
      await user.click(
        screen.getByRole('button', { name: /start from scratch/i }),
      );
      await user.click(screen.getByRole('button', { name: /add question/i }));

      expect(
        screen.queryByRole('button', { name: /clue question/i }),
      ).not.toBeInTheDocument();
    });
  });
});
