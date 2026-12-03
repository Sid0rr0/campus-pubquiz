'use client';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeOpenIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  QUESTION_KINDS,
  QUESTION_TYPES,
  isQuickfireAllowedType,
  isVideoUrl,
  revealPlaysQuestionVideo,
  type QuestionType,
  type QuizDraftIssue,
  questionNotesOf,
} from '@campus-pubquiz/types';
import { Button } from '@/app/components/button';
import { FieldErrors, fieldIssues } from '@/app/quizzes/[id]/field-errors';
import { MediaUrlField } from '@/app/quizzes/[id]/media-url-field';
import {
  AnswerSection,
  isFixedOnOpened,
} from '@/app/quizzes/[id]/answer-kind-fields';
import { type EditorQuestion } from '@/app/quizzes/[id]/quiz-draft-state';
import { UnplayableVideoWarning } from '@/app/quizzes/[id]/unplayable-videos';

/** Whether notes hold anything to show: the same reading the save makes. */
function hasNotesToShow(notes: string): boolean {
  return questionNotesOf(notes) !== null;
}

/** DOM id for the question's card, so the outline can scroll it into view — see quiz-outline.tsx's jump-to-question button. */
export function questionAnchorId(questionId: string): string {
  return `question-${questionId}`;
}

interface QuizQuestionEditorProps {
  question: EditorQuestion;
  index: number;
  /** Nothing movable sits above this question — the first one, or the one right after the opened questions a live session pins at the round's start. */
  isFirstMovable: boolean;
  isLast: boolean;
  /** A live session pins this question where it is (it is opened, or its block is locking) — moving, deleting and sending it to another round are disabled. */
  isPinned: boolean;
  /** Rounds this question could move to, already narrowed to those it may enter — the mover is hidden when empty. */
  moveTargets: MoveTarget[];
  /** This specific question is opened in a live session — its type and choices (what teams answered against) are disabled; prompt/answer/points/media/notes stay editable (see live-edit-guard.ts). */
  isOpened: boolean;
  /** The quiz is in quickfire mode, so the type picker offers only the quickfire-allowed types (Scoring's list). */
  isQuickfireRound: boolean;
  /** Validation issues from the last rejected save that apply to this question, shown next to the field each one names. */
  issues: QuizDraftIssue[];
  onChange: (patch: Partial<EditorQuestion>) => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onMoveToRound: (roundId: string) => void;
  /** Opens the quiz preview at this question; absent when there is no saved quiz to preview. */
  onPreviewFromHere?: () => void;
}

export interface MoveTarget {
  roundId: string;
  label: string;
}

/** Fields rendered with their own inline `FieldErrors` below — anything else lands in the catch-all at the bottom of the card so an issue never goes unseen. */
const PLACED_ISSUE_FIELDS = new Set([
  'prompt',
  'points',
  'answer',
  'options',
  'matchTargets',
  'scoringMode',
  'margin',
  'mediaUrl',
  'answerMediaUrl',
  'type',
]);

const QUESTION_TYPE_OPTIONS = QUESTION_TYPES.map((value) => ({
  value,
  label: QUESTION_KINDS[value].label,
}));

function typeButtonClass(isActive: boolean): string {
  return isActive
    ? 'px-3 py-2 text-xs font-extrabold bg-cyan text-white'
    : 'px-3 py-2 text-xs font-extrabold bg-white text-foreground';
}

/** The types this question's picker offers: all of them, or in a quickfire round only the quickfire-allowed ones — plus the question's current type, so a disallowed one that arrived with a loaded quiz stays visible (and is flagged by save validation) instead of vanishing. */
function pickerTypes(
  isQuickfireRound: boolean,
  currentType: QuestionType,
): { value: QuestionType; label: string }[] {
  if (!isQuickfireRound) return QUESTION_TYPE_OPTIONS;
  return QUESTION_TYPE_OPTIONS.filter(
    (option) =>
      isQuickfireAllowedType(option.value) || option.value === currentType,
  );
}

export function QuizQuestionEditor({
  question,
  index,
  isFirstMovable,
  isLast,
  isPinned,
  moveTargets,
  isOpened,
  isQuickfireRound,
  issues,
  onChange,
  onDelete,
  onMoveUp,
  onMoveDown,
  onMoveToRound,
  onPreviewFromHere,
}: QuizQuestionEditorProps) {
  const otherIssues = issues.filter(
    (issue) => !PLACED_ISSUE_FIELDS.has(issue.field),
  );
  const isVideoMedia = isVideoUrl(question.mediaUrl);
  const isVideoAnswerMedia = isVideoUrl(question.answerMediaUrl);
  const revealPlaceholder = revealPlaceholderOf(question);

  return (
    <div
      id={questionAnchorId(question.id)}
      className="scroll-mt-28 flex flex-col gap-3 rounded-2xl border border-foreground/10 p-4"
    >
      <div className="flex items-start gap-3">
        <span className="mt-1 flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-cyan text-xs font-extrabold text-white">
          {index + 1}
        </span>
        <textarea
          value={question.prompt}
          onChange={(event) => onChange({ prompt: event.target.value })}
          placeholder="Question prompt"
          rows={2}
          className="min-w-0 flex-1 resize-y rounded-lg border-2 border-foreground/25 px-3 py-2 text-sm font-bold text-foreground disabled:opacity-50"
        />
        <QuestionMoveControls
          isFirstMovable={isFirstMovable}
          isLast={isLast}
          isPinned={isPinned}
          moveTargets={moveTargets}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          onMoveToRound={onMoveToRound}
          onPreviewFromHere={onPreviewFromHere}
          onDelete={onDelete}
        />
      </div>
      <FieldErrors issues={fieldIssues(issues, 'prompt')} />

      {isOpened && (
        <p className="text-xs font-extrabold text-magenta">
          Opened — its type and choices are fixed; changing the answer, points
          or scoring re-scores auto-graded answers
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex overflow-hidden rounded-lg border-2 border-foreground/20">
          {pickerTypes(isQuickfireRound, question.type).map((option) => (
            <Button
              key={option.value}
              type="button"
              onClick={() => onChange({ type: option.value })}
              disabled={isFixedOnOpened(isOpened, 'type')}
              className={typeButtonClass(question.type === option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {!QUESTION_KINDS[question.type].hasClues && (
          <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
            Points
            <input
              type="number"
              value={question.points}
              onChange={(event) =>
                onChange({ points: Number(event.target.value) || 0 })
              }
              className="w-16 rounded-lg border-2 border-foreground/25 px-2 py-1 text-sm font-extrabold text-foreground disabled:opacity-50"
            />
          </label>
        )}
      </div>
      <FieldErrors issues={fieldIssues(issues, 'type')} />
      <FieldErrors issues={fieldIssues(issues, 'points')} />

      <AnswerSection
        question={question}
        issues={issues}
        isOpened={isOpened}
        onChange={onChange}
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <MediaUrlField
            label="Media URL"
            value={question.mediaUrl}
            onChange={(mediaUrl) => onChange({ mediaUrl })}
            placeholder="https://…"
          />
          <FieldErrors issues={fieldIssues(issues, 'mediaUrl')} />
          <UnplayableVideoWarning url={question.mediaUrl} />
        </div>
        <div className="flex flex-col gap-1">
          <MediaUrlField
            label="Answer media URL"
            value={question.answerMediaUrl}
            onChange={(answerMediaUrl) => onChange({ answerMediaUrl })}
            placeholder="https://…"
          />
          <FieldErrors issues={fieldIssues(issues, 'answerMediaUrl')} />
          <UnplayableVideoWarning url={question.answerMediaUrl} />
        </div>
      </div>

      {isVideoMedia && (
        <div className="grid grid-cols-2 gap-2 sm:max-w-xs">
          <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
            Clip start
            <input
              value={question.clipStart}
              onChange={(event) => onChange({ clipStart: event.target.value })}
              placeholder="1:22"
              className="min-w-0 flex-1 rounded-lg border-2 border-foreground/20 px-3 py-1.5 text-sm font-bold text-foreground disabled:opacity-50"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
            Clip end
            <input
              value={question.clipEnd}
              onChange={(event) => onChange({ clipEnd: event.target.value })}
              placeholder="2:20"
              className="min-w-0 flex-1 rounded-lg border-2 border-foreground/20 px-3 py-1.5 text-sm font-bold text-foreground disabled:opacity-50"
            />
          </label>
          <label className="col-span-2 flex items-center gap-2 text-xs font-extrabold text-foreground/60">
            <input
              type="checkbox"
              checked={question.isVideoHidden}
              onChange={(event) =>
                onChange({ isVideoHidden: event.target.checked })
              }
            />
            Hide video (sound only)
          </label>
        </div>
      )}

      {isVideoMedia || isVideoAnswerMedia ? (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-extrabold text-foreground/60">
            {isVideoAnswerMedia
              ? 'Answer video clip'
              : 'Reveal clip (question video)'}
          </span>
          <div className="grid grid-cols-2 gap-2 sm:max-w-xs">
            <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
              Reveal start
              <input
                value={question.revealStart}
                onChange={(event) =>
                  onChange({ revealStart: event.target.value })
                }
                placeholder={revealPlaceholder.start}
                className="min-w-0 flex-1 rounded-lg border-2 border-foreground/20 px-3 py-1.5 text-sm font-bold text-foreground disabled:opacity-50"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
              Reveal end
              <input
                value={question.revealEnd}
                onChange={(event) =>
                  onChange({ revealEnd: event.target.value })
                }
                placeholder={revealPlaceholder.end}
                className="min-w-0 flex-1 rounded-lg border-2 border-foreground/20 px-3 py-1.5 text-sm font-bold text-foreground disabled:opacity-50"
              />
            </label>
          </div>
        </div>
      ) : null}

      <label className="flex flex-col gap-1 text-xs font-extrabold text-foreground/60">
        Notes
        <textarea
          value={question.notes}
          onChange={(event) =>
            onChange({
              notes: event.target.value,
              // Unticks with the notes gone, so notes typed later never reach the big screen unasked.
              ...(hasNotesToShow(event.target.value)
                ? {}
                : { showNotesAtReveal: false }),
            })
          }
          rows={1}
          className="resize-y rounded-lg border-2 border-foreground/20 px-3 py-1.5 text-sm font-bold text-foreground disabled:opacity-50"
        />
      </label>
      <label className="flex items-center gap-2 text-xs font-extrabold text-foreground/60">
        <input
          type="checkbox"
          checked={question.showNotesAtReveal}
          disabled={!hasNotesToShow(question.notes)}
          onChange={(event) =>
            onChange({ showNotesAtReveal: event.target.checked })
          }
        />
        Show on screen at reveal
      </label>
      <FieldErrors issues={otherIssues} />
    </div>
  );
}

/** Blank reveal times fall back to the question clip: show that, not the generic example. */
function revealPlaceholderOf(question: QuizQuestionEditorProps['question']) {
  return revealPlaysQuestionVideo(question) &&
    (question.clipStart.trim() !== '' || question.clipEnd.trim() !== '')
    ? { start: question.clipStart, end: question.clipEnd }
    : { start: '1:22', end: '2:20' };
}

function QuestionMoveControls({
  isFirstMovable,
  isLast,
  isPinned,
  moveTargets,
  onMoveUp,
  onMoveDown,
  onMoveToRound,
  onPreviewFromHere,
  onDelete,
}: Pick<
  QuizQuestionEditorProps,
  | 'isFirstMovable'
  | 'isLast'
  | 'isPinned'
  | 'moveTargets'
  | 'onMoveUp'
  | 'onMoveDown'
  | 'onMoveToRound'
  | 'onPreviewFromHere'
  | 'onDelete'
>) {
  return (
    <>
      <Button
        type="button"
        onClick={onMoveUp}
        disabled={isFirstMovable || isPinned}
        variant="icon"
        size="icon-sm"
        aria-label="Move question up"
        className="mt-1"
      >
        <ArrowUpIcon aria-hidden="true" />
      </Button>
      <Button
        type="button"
        onClick={onMoveDown}
        disabled={isLast || isPinned}
        variant="icon"
        size="icon-sm"
        aria-label="Move question down"
        className="mt-1"
      >
        <ArrowDownIcon aria-hidden="true" />
      </Button>
      {moveTargets.length > 0 && (
        <select
          value=""
          onChange={(event) => onMoveToRound(event.target.value)}
          disabled={isPinned}
          aria-label="Move question to round"
          className="mt-1 h-8 max-w-32 rounded-lg border-2 border-foreground/15 px-2 text-xs font-bold text-foreground disabled:opacity-50"
        >
          <option value="" disabled>
            Move to…
          </option>
          {moveTargets.map((target) => (
            <option key={target.roundId} value={target.roundId}>
              {target.label}
            </option>
          ))}
        </select>
      )}
      {onPreviewFromHere && (
        <Button
          type="button"
          onClick={onPreviewFromHere}
          variant="icon"
          size="icon-sm"
          aria-label="Preview from here"
          title="Preview from here"
          className="mt-1"
        >
          <EyeOpenIcon aria-hidden="true" />
        </Button>
      )}
      <Button
        type="button"
        onClick={onDelete}
        disabled={isPinned}
        variant="icon-danger"
        size="icon-sm"
        aria-label="Delete question"
        className="mt-1"
      >
        <TrashIcon aria-hidden="true" />
      </Button>
    </>
  );
}
