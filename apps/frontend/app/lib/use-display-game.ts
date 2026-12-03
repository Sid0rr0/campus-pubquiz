'use client';

import { useCallback } from 'react';
import { SOCKET_EVENTS, type StateViewByRoom } from '@campus-pubquiz/types';
import {
  useGameConnection,
  type ConnectionIssue,
} from '@/app/lib/use-game-connection';

export interface UseDisplayGameResult {
  snapshot: StateViewByRoom['display'] | null;
  /** Only ever a connection problem (refused, lost, reconnecting). */
  connectionError: string | null;
  /** `reconnecting` keeps the screen; only `refused` sends the big screen back to the picker. */
  connectionIssue: ConnectionIssue | null;
  /** Tells the server the big screen couldn't play this media link, so /control and /remote say so. */
  reportMediaUnplayable: (mediaUrl: string) => void;
}

/** The big screen's view of a live session: the snapshot, the connection state and its one report back, media it couldn't play. */
export function useDisplayGame(
  enabled: boolean,
  joinCode: string | undefined,
): UseDisplayGameResult {
  const { snapshot, connectionError, connectionIssue, emitWithAck } =
    useGameConnection('display', enabled, joinCode);
  const reportMediaUnplayable = useCallback(
    (mediaUrl: string) =>
      void emitWithAck(SOCKET_EVENTS.REPORT_MEDIA_UNPLAYABLE, { mediaUrl }),
    [emitWithAck],
  );
  return { snapshot, connectionError, connectionIssue, reportMediaUnplayable };
}
