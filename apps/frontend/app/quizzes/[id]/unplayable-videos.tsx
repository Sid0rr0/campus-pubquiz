'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { classifyMediaUrl, extractYoutubeVideoId } from '@campus-pubquiz/types';
import {
  listenToYoutubePlayer,
  YOUTUBE_EMBED_ORIGIN,
} from '@/app/lib/youtube-player-events';

// An unplayable YouTube video posts onError within milliseconds of onReady.
const READY_GRACE_MS = 1500;
// A check that never answers (offline, an ad blocker) counts as playable: a
// warning must never be a false alarm.
const PROBE_TIMEOUT_MS = 15_000;

interface ProbeTarget {
  /** The YouTube video id, or the video file's link: two links to one YouTube video share a check. */
  key: string;
  kind: 'youtube' | 'video-file';
}

function probeTargetOf(url: string): ProbeTarget | undefined {
  const kind = classifyMediaUrl(url);
  if (kind === 'video-file') return { key: url, kind };
  const videoId = kind === 'youtube' ? extractYoutubeVideoId(url) : undefined;
  return videoId ? { key: videoId, kind: 'youtube' } : undefined;
}

interface UnplayableVideos {
  isUnplayable: (url: string) => boolean;
  unplayableCount: number;
}

const UnplayableVideosContext = createContext<UnplayableVideos>({
  isUnplayable: () => false,
  unplayableCount: 0,
});

/**
 * Checks every video link in `urls` for whether it will play on the big
 * screen, one at a time through a hidden player, and shares the answers with
 * the warnings below it. Results are kept while the editor is open, so a link
 * is checked once; reopening the quiz checks again.
 */
export function UnplayableVideosCheck({
  urls,
  children,
}: {
  urls: readonly string[];
  children: ReactNode;
}) {
  const [results, setResults] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const record = useCallback(
    (key: string, unplayable: boolean) =>
      setResults((current) => new Map(current).set(key, unplayable)),
    [],
  );
  const next = urls
    .map(probeTargetOf)
    .find((target) => target && !results.has(target.key));
  const isUnplayable = (url: string) => {
    const target = probeTargetOf(url);
    return target !== undefined && results.get(target.key) === true;
  };
  return (
    <UnplayableVideosContext.Provider
      value={{
        isUnplayable,
        unplayableCount: urls.filter(isUnplayable).length,
      }}
    >
      {next && <VideoProbe key={next.key} target={next} onResult={record} />}
      {children}
    </UnplayableVideosContext.Provider>
  );
}

/** The warning under a media link the big screen won't be able to play; saving is still allowed. */
export function UnplayableVideoWarning({ url }: { url: string }) {
  const { isUnplayable } = useContext(UnplayableVideosContext);
  if (!isUnplayable(url)) return null;
  return (
    <p role="status" className="text-xs font-extrabold text-magenta">
      {classifyMediaUrl(url) === 'youtube'
        ? "YouTube won't play this video on this site (removed, private or blocked by its owner) — find another upload."
        : "This video file doesn't load — check the link."}
    </p>
  );
}

/** The editor-wide count of video links that won't play, so one far down an imported quiz isn't missed. */
export function UnplayableVideosBanner() {
  const { unplayableCount } = useContext(UnplayableVideosContext);
  if (unplayableCount === 0) return null;
  return (
    <p role="status" className="bg-white px-5 py-3 font-extrabold text-magenta">
      {unplayableCount === 1
        ? "1 video link won't play on the big screen"
        : `${unplayableCount} video links won't play on the big screen`}
      : see the warnings under the links.
    </p>
  );
}

const HIDDEN_PLAYER_CLASS =
  'pointer-events-none fixed -left-[9999px] top-0 h-[180px] w-[320px]';

/** A hidden player that loads one video and reports whether it is unplayable. */
function VideoProbe({
  target,
  onResult,
}: {
  target: ProbeTarget;
  onResult: (key: string, unplayable: boolean) => void;
}) {
  const report = (unplayable: boolean) => onResult(target.key, unplayable);
  const cleanupsRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    const cleanups = cleanupsRef.current;
    const timeout = setTimeout(
      () => onResult(target.key, false),
      PROBE_TIMEOUT_MS,
    );
    return () => {
      clearTimeout(timeout);
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [onResult, target.key]);

  if (target.kind === 'video-file') {
    return (
      <video
        aria-hidden
        data-testid="video-probe"
        src={target.key}
        preload="metadata"
        muted
        onLoadedMetadata={() => report(false)}
        onError={() => report(true)}
        className={HIDDEN_PLAYER_CLASS}
      />
    );
  }
  return (
    <iframe
      aria-hidden
      tabIndex={-1}
      title="Video check"
      data-testid="video-probe"
      src={`${YOUTUBE_EMBED_ORIGIN}/embed/${target.key}?enablejsapi=1&autoplay=0`}
      onLoad={(event) => {
        cleanupsRef.current.push(
          listenToYoutubePlayer(event.currentTarget, {
            onReady: () => {
              const grace = setTimeout(() => report(false), READY_GRACE_MS);
              cleanupsRef.current.push(() => clearTimeout(grace));
            },
            onUnplayable: () => report(true),
          }),
        );
      }}
      className={HIDDEN_PLAYER_CLASS}
    />
  );
}
