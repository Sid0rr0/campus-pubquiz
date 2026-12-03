import { getPlayingMediaUrl, type DisplayScreen } from './display-screen';
import {
  isJoinOverlayAllowedStatus,
  isQuestionOnAirStatus,
} from './game-state-groups';
import type { GameProgress } from './game-state-types';
import { getTiedForFirst } from './leaderboard-tiebreak';
import { isPausableMediaUrl } from './media';
import type { LeaderboardEntry } from './room-views';

/** What the quiz master can do right now, decided by the server for /control and /remote. */
export interface ControlAvailability {
  canStartQuiz: boolean;
  canEndQuiz: boolean;
  canCloseSession: boolean;
  /** Not in the lobby (it already shows the QR code) or once the quiz has ended. */
  canToggleJoinOverlay: boolean;
  /** The big screen is playing a video it can play. */
  canReplayMedia: boolean;
  /** The big screen is playing a video or audio it can play. */
  canPauseMedia: boolean;
  /** The big screen reported it can't play the media on it, and hid it. */
  isMediaUnplayable: boolean;
  /** Whether the teams-answered status is shown: only while a question is on air. */
  showAnswerStatus: boolean;
  /** The teams tied for first, empty unless two or more are. */
  tiedTeamNames: string[];
}

export interface ControlAvailabilityInput {
  progress: GameProgress;
  leaderboard: LeaderboardEntry[];
  /** The Display screen /display is sent. */
  displayScreen: DisplayScreen;
  /** Media links the big screen reported it couldn't play. */
  unplayableMediaUrls: readonly string[];
}

/** The media buttons' availability for the media link the big screen is playing. The Move plan refuses the same actions from this, so button and refusal can't disagree. */
export function describeMediaControls(
  playingMediaUrl: string | undefined,
  unplayableMediaUrls: readonly string[],
): Pick<
  ControlAvailability,
  'canReplayMedia' | 'canPauseMedia' | 'isMediaUnplayable'
> {
  const isMediaUnplayable =
    playingMediaUrl !== undefined &&
    unplayableMediaUrls.includes(playingMediaUrl);
  const isPlayable = isPausableMediaUrl(playingMediaUrl) && !isMediaUnplayable;
  return {
    canReplayMedia: isPlayable,
    canPauseMedia: isPlayable,
    isMediaUnplayable,
  };
}

export function describeControlAvailability({
  progress,
  leaderboard,
  displayScreen,
  unplayableMediaUrls,
}: ControlAvailabilityInput): ControlAvailability {
  const { status } = progress;
  const playingMediaUrl = getPlayingMediaUrl(displayScreen);
  return {
    canStartQuiz: status === 'lobby',
    canEndQuiz: status !== 'ended',
    canCloseSession: status === 'ended',
    canToggleJoinOverlay: isJoinOverlayAllowedStatus(status),
    ...describeMediaControls(playingMediaUrl, unplayableMediaUrls),
    showAnswerStatus: isQuestionOnAirStatus(status),
    tiedTeamNames: getTiedForFirst(leaderboard).map((entry) => entry.teamName),
  };
}
