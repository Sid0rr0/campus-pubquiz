import type {
  BlockQuestionView,
  BlockRevealQuestionView,
  QuestionType,
  Verdict,
} from '@campus-pubquiz/types';
import type { MyAnswer } from '@/app/lib/team-link';

export interface OpenedQuestionEntry {
  id: number;
  type: QuestionType;
  prompt: string;
  roundTitle: string;
  roundNumber: number;
  questionNumberInRound: number;
  myAnswer: string | null;
  /** Set once this question has been revealed, null otherwise. */
  correctAnswer: string | null;
  /** match only: the left-hand items, so myAnswer/correctAnswer can be paired back to them for display. */
  options?: string[];
  /** This question's max point value. */
  maxPoints: number;
  /** Points awarded for myAnswer, null until this question is revealed (even if it was graded earlier). */
  pointsAwarded: number | null;
  /** The quiz master's verdict on myAnswer, shown with pointsAwarded — null while either is hidden or ungraded. */
  verdict: Verdict | null;
  /** Whether myAnswer holds a Speed bonus; false until this question is revealed. */
  speedBonus: boolean;
}

/** A question not yet revealed carries no reveal kind, and a pending closest-guess one carries no answer yet; naming the optional key lets `revealKind` discriminate the union. */
type SeenQuestion =
  | (BlockQuestionView & { revealKind?: 'closest_guess_pending' })
  | BlockRevealQuestionView;

function isRevealed(
  question: SeenQuestion,
): question is BlockRevealQuestionView {
  return (
    question.revealKind === 'answer' || question.revealKind === 'closest_guess'
  );
}

/** Every question the team has seen open so far, oldest round/position first, paired with the team's own answer (if any), the correct answer (once revealed), and points awarded plus verdict (shown once the question arrives with its answer — 0 for an unanswered question — even if the answer was actually graded earlier). A question counts as revealed when it arrives with an answer: the players view only carries answers the big screen has already shown. Both come from the team's own synced graded answers, closest_guess included. */
export function buildOpenedQuestions(
  seenQuestions: Record<number, SeenQuestion>,
  myAnswers: Record<number, MyAnswer>,
): OpenedQuestionEntry[] {
  return Object.values(seenQuestions)
    .map((question) => toOpenedEntry(question, myAnswers))
    .sort((a, b) =>
      a.roundNumber !== b.roundNumber
        ? a.roundNumber - b.roundNumber
        : a.questionNumberInRound - b.questionNumberInRound,
    );
}

/** Points on a revealed question: the grade's, else 0 for no answer, else null (waiting on the quiz master). */
function revealedPoints(
  grade: MyAnswer['grade'] | undefined,
  myAnswer: string | null,
): number | null {
  return grade?.pointsAwarded ?? (myAnswer === null ? 0 : null);
}

function toOpenedEntry(
  question: SeenQuestion,
  myAnswers: Record<number, MyAnswer>,
): OpenedQuestionEntry {
  const mine = myAnswers[question.id];
  const myAnswer = mine?.value ?? null;
  const revealed = isRevealed(question);
  return {
    id: question.id,
    type: question.type,
    prompt: question.prompt,
    roundTitle: question.roundTitle,
    roundNumber: question.roundNumber,
    questionNumberInRound: question.questionNumberInRound,
    myAnswer,
    correctAnswer: revealed ? question.answer : null,
    options: question.options,
    maxPoints: question.points,
    ...(revealed ? revealedResult(mine?.grade, myAnswer) : HIDDEN_RESULT),
  };
}

const HIDDEN_RESULT = { pointsAwarded: null, verdict: null, speedBonus: false };

/** The team's points, verdict and Speed bonus on a revealed question. */
function revealedResult(
  grade: MyAnswer['grade'] | undefined,
  myAnswer: string | null,
) {
  return {
    pointsAwarded: revealedPoints(grade, myAnswer),
    verdict: grade?.verdict ?? null,
    speedBonus: grade?.speedBonus ?? false,
  };
}
