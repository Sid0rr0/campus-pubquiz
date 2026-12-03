/** The host every YouTube embed is loaded from; commands go to it and its events come from it. */
export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

// IFrame API error codes about the video itself: removed or private (100), or
// its owner blocks it from playing on this site (101, 150). Others (2 bad
// parameter, 5 HTML5 player) are about the player, not the link.
const UNPLAYABLE_ERROR_CODES = new Set([100, 101, 150]);

interface YoutubePlayerHandlers {
  onReady?: () => void;
  onUnplayable: () => void;
}

/**
 * Subscribes to a loaded YouTube embed (built with `enablejsapi=1`): sends the
 * IFrame API's "listening" handshake, after which the player posts its events
 * to this window. An unplayable video posts `onError` right after `onReady`.
 * Returns the unsubscribe.
 */
export function listenToYoutubePlayer(
  iframe: HTMLIFrameElement,
  { onReady, onUnplayable }: YoutubePlayerHandlers,
): () => void {
  function handleMessage(event: MessageEvent): void {
    if (event.source !== iframe.contentWindow) return;
    const data = parsePlayerMessage(event.data);
    if (data?.event === 'onReady') onReady?.();
    if (
      data?.event === 'onError' &&
      UNPLAYABLE_ERROR_CODES.has(Number(data.info))
    ) {
      onUnplayable();
    }
  }
  window.addEventListener('message', handleMessage);
  iframe.contentWindow?.postMessage(
    JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
    YOUTUBE_EMBED_ORIGIN,
  );
  return () => window.removeEventListener('message', handleMessage);
}

function parsePlayerMessage(
  raw: unknown,
): { event?: unknown; info?: unknown } | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}
