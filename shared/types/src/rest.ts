import type { GameStatus } from './game-state';
import type { Margin } from './margin';
import type { QuestionType } from './question-types';
import type { QuizMode } from './quiz-mode';
import type { SessionSettings } from './session-settings';

export interface QuizSummaryQuestion {
  id: number;
  type: QuestionType;
  prompt: string;
  options?: string[];
  matchTargets?: string[];
  answer: string;
  /** See Question notes: the notes without the settings group; absent when there are none. */
  notes?: string;
  /** Number questions only: the margin graded against, the default filled in when unset. */
  margin?: Margin;
}

export interface QuizSummaryRound {
  title: string;
  /** Host-only round note; absent when the round has none. */
  note?: string;
  /** Stored break-after flag; the last round ends a block regardless — see breakNumber. */
  breakAfter: boolean;
  /** Title card category; absent when the round has none. */
  category?: string;
  /** Title card author; absent when the round has none. */
  author?: string;
  /** 1-based break number; present only on block-ending rounds (always the last round). */
  breakNumber?: number;
  /** True on the quiz's final break; present only with breakNumber. */
  isFinalBreak?: boolean;
  questions: QuizSummaryQuestion[];
}

export interface QuizSummary {
  id: number;
  title: string;
  mode: QuizMode;
  /** ISO timestamp of the quiz's last edit, for the /sessions "Edited" column. */
  updatedAt: string;
  rounds: QuizSummaryRound[];
}

export interface QuizzesListedPayload {
  /** The quiz the given joinCode's session is currently running, or null when no joinCode was provided. */
  activeQuizId: number | null;
  quizzes: QuizSummary[];
}

/** Request body for POST /sessions — start a new concurrent GameSession for a quiz. */
export interface CreateSessionPayload {
  quizId: number;
  /** Custom display name for the session. Blank or omitted falls back to the quiz's title. */
  name?: string;
  /** Any fields omitted are filled in from DEFAULT_SESSION_SETTINGS by the server. */
  settings?: Partial<SessionSettings>;
  /** Current leagues the session counts towards. Omitted means none. */
  leagueIds?: number[];
}

/** Request body for PATCH /sessions/:joinCode/settings. `leagueIds` replaces the session's leagues and is accepted until the session ends; the other fields only while it is in the lobby. */
export type UpdateSessionSettingsPayload = Partial<SessionSettings> & {
  leagueIds?: number[];
};

/** One running GameSession, as listed by GET /sessions for the admin session picker. */
export interface ActiveSessionSummary {
  joinCode: string;
  quizId: number;
  quizTitle: string;
  /** The session's display name — a custom name set at creation/rename, or quizTitle when none was set. */
  name: string;
  status: GameStatus;
  teamCount: number;
  /** ISO timestamp the session was created (POST /sessions), for the "Started" display. */
  startedAt: string;
  /** Whether the session is in the public game lists; staff see it either way. */
  listed: boolean;
  /** Whether the session plays a quickfire quiz (the pickers label it). */
  isQuickfire: boolean;
}
