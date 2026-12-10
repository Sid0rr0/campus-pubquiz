'use client';

import { Suspense } from 'react';
import {
  DEFAULT_DISPLAY_TEXT_SCALE,
  isRoundNoteScreen,
  type PresenterContextPayload,
  type SeededQuestion,
  type ScreenPreview,
  formatMarginLine,
} from '@campus-pubquiz/types';
import { useAdminSession } from '@/app/lib/use-admin-session';
import { NavigationButtons } from '@/app/control/navigation-buttons';
import { ReconnectingBar } from '@/app/components/reconnecting-bar';
import { OfflineLock } from '@/app/components/offline-lock';
import { MediaFullscreenToggle } from '@/app/control/media-fullscreen-toggle';
import { MediaPauseButton } from '@/app/control/media-pause-button';
import { ReplayMediaButton } from '@/app/control/replay-media-button';
import { UnplayableMediaNotice } from '@/app/control/unplayable-media-notice';
import {
  OptionsSection,
  formatCorrectAnswer,
} from '@/app/control/question-detail';
import { ClueStatus } from '@/app/control/clue-status';
import { LeaderboardCard } from '@/app/control/leaderboard-card';
import { PhaseTimer } from '@/app/control/phase-timer';
import { DisplayTextScaleControl } from '@/app/control/display-text-scale-control';
import { useAdminMediaPauseShortcut } from '@/app/control/use-admin-keyboard-shortcuts';
import { countCorrectAnswers } from '@/app/lib/count-correct-answers';
import { useAnswerList } from '@/app/lib/use-answer-list';

function NextQuestionPreview({
  question,
  highestClue,
}: {
  question: SeededQuestion;
  highestClue?: number;
}) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-bold">{question.prompt}</p>
      {question.options && question.options.length > 0 && (
        <OptionsSection
          type={question.type}
          options={question.options}
          matchTargets={question.matchTargets}
          correctAnswer={question.answer}
          highestClue={highestClue}
        />
      )}
      {question.mediaUrl && (
        <p className="text-xs break-all text-foreground/70">
          Media: {question.mediaUrl}
        </p>
      )}
      {question.margin && (
        <p className="text-sm text-foreground/70">
          {formatMarginLine(question.answer, question.margin)}
        </p>
      )}
      <p className="text-xs text-foreground/70">
        Answer:{' '}
        <span className="font-bold">
          {formatCorrectAnswer(
            question.answer,
            question.type,
            question.options,
          )}
        </span>
      </p>
    </div>
  );
}

// The heading (e.g. "R1 Q2") and, when the screen is a question, its type +
// points — pulled out of the card body so it can sit on the same line as
// the section's own "On display"/"Up next" label instead of its own row.
function ScreenSummaryLine({ screen }: { screen: ScreenPreview }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-sm font-bold">{screen.heading}</span>
      {screen.question && (
        <span className="text-xs font-extrabold tracking-wide text-magenta uppercase">
          {screen.question.type.replace(/_/g, ' ')} — {screen.question.points}{' '}
          pt
          {screen.question.points === 1 ? '' : 's'}
        </span>
      )}
    </div>
  );
}

function ScreenPreviewCard({
  screen,
  highestClue,
}: {
  screen: ScreenPreview;
  highestClue?: number;
}) {
  return screen.question ? (
    <NextQuestionPreview question={screen.question} highestClue={highestClue} />
  ) : (
    screen.body && <p className="text-sm text-foreground/70">{screen.body}</p>
  );
}

/** Question notes when a question is on the big screen, the round note on a round intro, break round intro or reveal intro, else the empty state. */
function NotesBody({
  presenterContext,
  isRoundNoteOnAir,
}: {
  presenterContext: PresenterContextPayload | null;
  isRoundNoteOnAir: boolean;
}) {
  if (presenterContext?.liveRankBoard) {
    return <LeaderboardCard board={presenterContext.liveRankBoard} />;
  }
  const roundNote = presenterContext?.currentRoundNote;
  if (roundNote) {
    return <p className="text-sm whitespace-pre-line">{roundNote}</p>;
  }
  if (isRoundNoteOnAir) {
    return (
      <p className="text-sm text-foreground/50">No note for this round.</p>
    );
  }
  if (presenterContext?.currentQuestionNotes) {
    return <p className="text-sm">{presenterContext.currentQuestionNotes}</p>;
  }
  return (
    <p className="text-sm text-foreground/50">No notes for this question.</p>
  );
}

/** The Answer list of the question on air, or null when there is none. */
function useOnAirAnswerList(
  snapshot: { joinCode: string; currentQuestion: { id: number } | null } | null,
) {
  return useAnswerList(
    snapshot?.joinCode,
    snapshot?.currentQuestion?.id ?? null,
  );
}

function RemotePageContent() {
  const {
    snapshot,
    connectionError,
    connectionIssue,
    forceReconnect,
    sendAction,
    presenterContext,
    setDisplayTextScale,
    isLoading,
  } = useAdminSession('/remote');
  const answerList = useOnAirAnswerList(snapshot);
  const canPauseMedia = snapshot?.controlAvailability.canPauseMedia ?? false;
  const isConnected = connectionIssue === null;
  useAdminMediaPauseShortcut({
    canPauseMedia: canPauseMedia && isConnected,
    sendAction,
  });

  if (isLoading || !snapshot) {
    return (
      <RemoteNotReady isLoading={isLoading} connectionError={connectionError} />
    );
  }

  const { onAirScreen, displayTextScale = DEFAULT_DISPLAY_TEXT_SCALE } =
    snapshot;
  const { canReplayMedia } = snapshot.controlAvailability;
  const hasMediaRow = canReplayMedia || canPauseMedia;

  return (
    <main
      className={`flex min-h-screen flex-col gap-2 bg-background p-2 pt-0 text-foreground ${
        hasMediaRow ? 'pb-40' : 'pb-28'
      }`}
    >
      <ConnectionNotice
        connectionIssue={connectionIssue}
        connectionError={connectionError}
        onReconnect={forceReconnect}
      />
      <RemoteStatusBar snapshot={snapshot} answerList={answerList} />
      {snapshot.controlAvailability.isMediaUnplayable && (
        <UnplayableMediaNotice />
      )}
      <OnDisplaySection
        presenterContext={presenterContext}
        currentQuestion={snapshot.currentQuestion}
      />

      <section
        aria-labelledby="remote-notes"
        className="flex flex-col gap-2 rounded-lg border-2 border-foreground/10 p-3"
      >
        <h2
          id="remote-notes"
          className="text-xs font-extrabold tracking-wide text-magenta uppercase"
        >
          Notes
        </h2>
        <NotesBody
          presenterContext={presenterContext}
          isRoundNoteOnAir={isRoundNoteScreen(onAirScreen)}
        />
      </section>

      <UpNextSection presenterContext={presenterContext} />
      <OfflineLock isLocked={!isConnected}>
        <DisplayTextScaleControl
          displayTextScale={displayTextScale}
          onSetDisplayTextScale={setDisplayTextScale}
        />

        <RemoteControls
          snapshot={snapshot}
          hasMediaRow={hasMediaRow}
          canPauseMedia={canPauseMedia}
          sendAction={sendAction}
        />
      </OfflineLock>
    </main>
  );
}

/** The reconnecting bar while socket.io retries; otherwise any other connection error, inline. */
function ConnectionNotice({
  connectionIssue,
  connectionError,
  onReconnect,
}: Pick<RemoteSession, 'connectionIssue' | 'connectionError'> & {
  onReconnect: () => void;
}) {
  if (connectionIssue === 'reconnecting') {
    return <ReconnectingBar onReconnect={onReconnect} />;
  }
  if (!connectionError) return null;
  return (
    <p role="alert" className="font-extrabold text-magenta">
      {connectionError}
    </p>
  );
}

type RemoteSession = ReturnType<typeof useAdminSession>;
type RemoteSnapshot = NonNullable<RemoteSession['snapshot']>;
type PresenterContext = RemoteSession['presenterContext'];

function RemoteNotReady({
  isLoading,
  connectionError,
}: {
  isLoading: boolean;
  connectionError: string | null;
}) {
  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background text-foreground">
        <p className="font-display text-xl">Loading…</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background text-foreground">
      {connectionError && (
        <p role="alert" className="font-extrabold text-magenta">
          {connectionError}
        </p>
      )}
      <p className="font-display text-xl">Connecting…</p>
    </main>
  );
}

function RemoteStatusBar({
  snapshot,
  answerList,
}: {
  snapshot: RemoteSnapshot;
  answerList: ReturnType<typeof useAnswerList>;
}) {
  const {
    teams = [],
    answeredTeamIds = [],
    phaseStartedAt = null,
    phaseElapsedMs = null,
  } = snapshot;
  const { showAnswerStatus } = snapshot.controlAvailability;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-4 items-center justify-between">
        {showAnswerStatus && (
          <p className="text-sm font-bold text-cyan">
            {answeredTeamIds.length}/{teams.length} teams answered
          </p>
        )}
        <ClueStatus question={snapshot.currentQuestion} />
        {answerList && (
          <p className="text-sm font-bold text-cyan">
            {countCorrectAnswers(answerList)} correct
          </p>
        )}
        <PhaseTimer
          phaseStartedAt={phaseStartedAt}
          phaseElapsedMs={phaseElapsedMs}
        />
      </div>
    </div>
  );
}

function OnDisplaySection({
  presenterContext,
  currentQuestion,
}: {
  presenterContext: PresenterContext;
  currentQuestion: RemoteSnapshot['currentQuestion'];
}) {
  const onAirId = presenterContext?.currentScreen.question?.id;
  return (
    <section
      aria-labelledby="remote-on-display"
      className="flex flex-col gap-2 rounded-lg border-2 border-foreground/10 p-3"
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          id="remote-on-display"
          className="text-xs font-extrabold tracking-wide text-magenta uppercase"
        >
          On display
        </h2>
        {presenterContext && (
          <ScreenSummaryLine screen={presenterContext.currentScreen} />
        )}
      </div>
      {presenterContext ? (
        <ScreenPreviewCard
          screen={presenterContext.currentScreen}
          highestClue={
            currentQuestion && currentQuestion.id === onAirId
              ? currentQuestion.highestClue
              : undefined
          }
        />
      ) : (
        <p className="text-sm text-foreground/50">Loading…</p>
      )}
    </section>
  );
}

function UpNextSection({
  presenterContext,
}: {
  presenterContext: PresenterContext;
}) {
  const nextScreen = presenterContext?.nextScreen;
  return (
    <section
      aria-labelledby="remote-up-next"
      className="flex flex-col gap-2 rounded-lg border-2 border-foreground/10 p-3"
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          id="remote-up-next"
          className="text-xs font-extrabold tracking-wide text-magenta uppercase"
        >
          Up next
        </h2>
        {nextScreen && <ScreenSummaryLine screen={nextScreen} />}
      </div>
      {nextScreen ? (
        <ScreenPreviewCard screen={nextScreen} />
      ) : (
        <p className="text-sm text-foreground/50">Nothing queued yet.</p>
      )}
    </section>
  );
}

/** The fixed bar: media replay and pause when there is media, then Previous / Advance and fullscreen. */
function RemoteControls({
  snapshot,
  hasMediaRow,
  canPauseMedia,
  sendAction,
}: {
  snapshot: RemoteSnapshot;
  hasMediaRow: boolean;
  canPauseMedia: boolean;
  sendAction: RemoteSession['sendAction'];
}) {
  const { progress } = snapshot;
  const { canReplayMedia } = snapshot.controlAvailability;
  // What Advance and Previous do is announced by the server (the admin view),
  // so the presenter's phone shows the buttons exactly as the admin console.
  const { advanceStep, previousState } = snapshot;
  return (
    <div className="fixed inset-x-0 bottom-0 flex flex-col gap-2 border-t-2 border-foreground/10 bg-background p-3">
      {hasMediaRow && (
        <div className="flex gap-2">
          <ReplayMediaButton canReplay={canReplayMedia} onAction={sendAction} />
          <MediaPauseButton
            canPause={canPauseMedia}
            isPaused={progress.isMediaPaused ?? false}
            onAction={sendAction}
          />
        </div>
      )}
      <NavigationButtons
        progressStatus={progress.status}
        advanceStep={advanceStep}
        previousState={previousState}
        onAction={sendAction}
      >
        <MediaFullscreenToggle
          isMediaFullscreen={progress.isMediaFullscreen ?? false}
          onAction={sendAction}
        />
      </NavigationButtons>
    </div>
  );
}

export default function RemotePage() {
  // useSearchParams requires a Suspense boundary during static prerendering.
  return (
    <Suspense fallback={null}>
      <RemotePageContent />
    </Suspense>
  );
}
