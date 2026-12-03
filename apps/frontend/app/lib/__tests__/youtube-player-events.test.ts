import { describe, expect, it, vi } from 'vitest';
import {
  listenToYoutubePlayer,
  YOUTUBE_EMBED_ORIGIN,
} from '@/app/lib/youtube-player-events';

/** An iframe with a player window of its own (the test DOM gives iframes none). */
function mountIframe(): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  Object.defineProperty(iframe, 'contentWindow', {
    value: { postMessage: vi.fn() },
  });
  return iframe;
}

function postFrom(source: unknown, data: unknown): void {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
}

describe('listenToYoutubePlayer', () => {
  it('sends the listening handshake to the YouTube origin', () => {
    const iframe = mountIframe();
    listenToYoutubePlayer(iframe, { onUnplayable: vi.fn() });

    expect(iframe.contentWindow!.postMessage).toHaveBeenCalledWith(
      JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
      YOUTUBE_EMBED_ORIGIN,
    );
  });

  it.each([100, 101, 150])('reports error %i as unplayable', (code) => {
    const iframe = mountIframe();
    const onUnplayable = vi.fn();
    listenToYoutubePlayer(iframe, { onUnplayable });

    postFrom(
      iframe.contentWindow,
      JSON.stringify({ event: 'onError', info: code }),
    );

    expect(onUnplayable).toHaveBeenCalledOnce();
  });

  it('ignores player errors that are not about the video', () => {
    const iframe = mountIframe();
    const onUnplayable = vi.fn();
    listenToYoutubePlayer(iframe, { onUnplayable });

    postFrom(
      iframe.contentWindow,
      JSON.stringify({ event: 'onError', info: 5 }),
    );

    expect(onUnplayable).not.toHaveBeenCalled();
  });

  it('reports onReady', () => {
    const iframe = mountIframe();
    const onReady = vi.fn();
    listenToYoutubePlayer(iframe, { onReady, onUnplayable: vi.fn() });

    postFrom(iframe.contentWindow, JSON.stringify({ event: 'onReady' }));

    expect(onReady).toHaveBeenCalledOnce();
  });

  it('ignores messages from another frame and messages that are not player JSON', () => {
    const iframe = mountIframe();
    const other = mountIframe();
    const onUnplayable = vi.fn();
    listenToYoutubePlayer(iframe, { onUnplayable });

    postFrom(
      other.contentWindow,
      JSON.stringify({ event: 'onError', info: 150 }),
    );
    postFrom(null, JSON.stringify({ event: 'onError', info: 150 }));
    postFrom(iframe.contentWindow, 'not json');
    postFrom(iframe.contentWindow, 'null');
    postFrom(iframe.contentWindow, { event: 'onError', info: 150 });

    expect(onUnplayable).not.toHaveBeenCalled();
  });

  it('stops listening once unsubscribed', () => {
    const iframe = mountIframe();
    const onUnplayable = vi.fn();
    const unsubscribe = listenToYoutubePlayer(iframe, { onUnplayable });

    unsubscribe();
    postFrom(
      iframe.contentWindow,
      JSON.stringify({ event: 'onError', info: 150 }),
    );

    expect(onUnplayable).not.toHaveBeenCalled();
  });
});
