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
import { toast } from 'sonner';
import { Button } from '@/app/components/button';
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

/** One media link in the draft, with where its question is. */
export interface DraftMediaLink {
  url: string;
  /** "Round 2, Q3" */
  label: string;
  /** The DOM id of its question's card, to scroll to. */
  anchorId: string;
}

interface UnplayableVideos {
  isUnplayable: (url: string) => boolean;
  unplayableLinks: readonly DraftMediaLink[];
}

const UnplayableVideosContext = createContext<UnplayableVideos>({
  isUnplayable: () => false,
  unplayableLinks: [],
});

function scrollToQuestion(anchorId: string): void {
  document
    .getElementById(anchorId)
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * Checks every video link in `links` for whether it will play on the big
 * screen, one at a time through a hidden player, and shares the answers with
 * the warnings below it. Results are kept while the editor is open, so a link
 * is checked once; reopening the quiz checks again.
 */
export function UnplayableVideosCheck({
  links,
  children,
}: {
  links: readonly DraftMediaLink[];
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
  const next = links
    .map((link) => probeTargetOf(link.url))
    .find((target) => target && !results.has(target.key));
  const isUnplayable = (url: string) => {
    const target = probeTargetOf(url);
    return target !== undefined && results.get(target.key) === true;
  };
  const unplayableLinks = links.filter((link) => isUnplayable(link.url));
  useAnnounceUnplayable(unplayableLinks);
  return (
    <UnplayableVideosContext.Provider value={{ isUnplayable, unplayableLinks }}>
      {next && <VideoProbe key={next.key} target={next} onResult={record} />}
      {children}
    </UnplayableVideosContext.Provider>
  );
}

/** Toasts each newly found unplayable link once, and scrolls to the first one the editor finds. */
function useAnnounceUnplayable(unplayableLinks: readonly DraftMediaLink[]) {
  const announcedRef = useRef(new Set<string>());
  useEffect(() => {
    const announced = announcedRef.current;
    const keyOf = (link: DraftMediaLink) => `${link.anchorId} ${link.url}`;
    const fresh = unplayableLinks.filter((link) => !announced.has(keyOf(link)));
    if (fresh.length === 0) return;
    if (announced.size === 0) scrollToQuestion(fresh[0].anchorId);
    for (const link of fresh) {
      announced.add(keyOf(link));
      toast.warning(`${link.label}: the big screen can't play its video`, {
        action: {
          label: 'Show',
          onClick: () => scrollToQuestion(link.anchorId),
        },
      });
    }
  });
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

/** The editor-wide list of questions with a video link that won't play, each a jump to its question, so one far down an imported quiz isn't missed. */
export function UnplayableVideosBanner() {
  const { unplayableLinks } = useContext(UnplayableVideosContext);
  if (unplayableLinks.length === 0) return null;
  const questions = unplayableLinks.filter(
    (link, index) =>
      unplayableLinks.findIndex((other) => other.anchorId === link.anchorId) ===
      index,
  );
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-white px-5 py-3 font-extrabold text-magenta"
    >
      {unplayableLinks.length === 1
        ? "1 video link won't play on the big screen:"
        : `${unplayableLinks.length} video links won't play on the big screen:`}
      {questions.map((link) => (
        <Button
          key={link.anchorId}
          onClick={() => scrollToQuestion(link.anchorId)}
          className="underline underline-offset-2"
        >
          {link.label}
        </Button>
      ))}
    </div>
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
