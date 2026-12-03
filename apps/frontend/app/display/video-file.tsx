import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Ref,
} from 'react';
import { listenToYoutubePlayer } from '@/app/lib/youtube-player-events';

/** A video file's src with its clip as a media fragment (`#t=start,end`, either bound optional); an empty clip leaves the url as it is. */
function buildVideoFileSrc(
  url: string,
  startSeconds?: number,
  endSeconds?: number,
): string {
  if (startSeconds === undefined && endSeconds === undefined) return url;
  const [baseUrl] = url.split('#');
  const range =
    endSeconds === undefined
      ? `${startSeconds}`
      : `${startSeconds ?? ''},${endSeconds}`;
  return `${baseUrl}#t=${range}`;
}

/** Where the big screen reports a media link it couldn't play; only the live /display provides one (the quiz preview reports nothing). */
export const MediaFailureReport = createContext<(mediaUrl: string) => void>(
  () => undefined,
);

/**
 * Tracks a video that won't play, by url, so the caller can drop it and keep
 * the rest of the screen: a video file that failed to load (`onError`) or a
 * YouTube video its player refused (`watchYoutube`, on the iframe's load). The
 * first failure of a url is reported through MediaFailureReport. A new url is
 * treated as not failed.
 */
export function useVideoLoadFailure(url: string | undefined): {
  isFailed: boolean;
  onError: () => void;
  watchYoutube: (iframe: HTMLIFrameElement) => void;
} {
  const [failedUrl, setFailedUrl] = useState<string | undefined>();
  const report = useContext(MediaFailureReport);
  const unsubscribeRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => unsubscribeRef.current?.(), []);
  const isFailed = url !== undefined && failedUrl === url;
  const onError = () => {
    if (url === undefined || isFailed) return;
    setFailedUrl(url);
    report(url);
  };
  return {
    isFailed,
    onError,
    watchYoutube: (iframe) => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = listenToYoutubePlayer(iframe, {
        onUnplayable: onError,
      });
    },
  };
}

interface VideoFileProps {
  url: string;
  startSeconds?: number;
  endSeconds?: number;
  autoPlay: boolean;
  testId: string;
  className: string;
  onError: () => void;
  videoRef?: Ref<HTMLVideoElement>;
  onLoadedMetadata?: () => void;
}

/** The big screen's controls-free `<video>` for a video file, carrying its clip as a media fragment. */
export function VideoFile({
  url,
  startSeconds,
  endSeconds,
  autoPlay,
  testId,
  className,
  onError,
  videoRef,
  onLoadedMetadata,
}: VideoFileProps) {
  return (
    <video
      ref={videoRef}
      data-testid={testId}
      src={buildVideoFileSrc(url, startSeconds, endSeconds)}
      autoPlay={autoPlay}
      playsInline
      onLoadedMetadata={onLoadedMetadata}
      onError={onError}
      className={className}
    />
  );
}
