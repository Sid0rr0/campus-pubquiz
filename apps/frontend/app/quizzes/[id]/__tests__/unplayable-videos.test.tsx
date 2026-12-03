import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UnplayableVideoWarning,
  UnplayableVideosBanner,
  UnplayableVideosCheck,
} from '@/app/quizzes/[id]/unplayable-videos';

const BLOCKED = 'https://www.youtube.com/watch?v=rH_Rsl7fjok';
const BLOCKED_SHORT_LINK = 'https://youtu.be/rH_Rsl7fjok';
const PLAYABLE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const FILE = 'https://cdn.example.com/clip.mp4';

function renderCheck(urls: string[]) {
  render(
    <UnplayableVideosCheck urls={urls}>
      <UnplayableVideosBanner />
      {urls.map((url) => (
        <div key={url} data-testid={`field-${url}`}>
          <UnplayableVideoWarning url={url} />
        </div>
      ))}
    </UnplayableVideosCheck>,
  );
}

function probe(): HTMLElement {
  return screen.getByTestId('video-probe');
}

/** Loads the probe's YouTube embed and has its player post `event` (the test DOM gives iframes no window, so it gets a stand-in). */
function playerSays(event: Record<string, unknown>): void {
  const iframe = probe() as HTMLIFrameElement;
  const player = { postMessage: vi.fn() };
  Object.defineProperty(iframe, 'contentWindow', {
    value: player,
    configurable: true,
  });
  fireEvent.load(iframe);
  const message = new MessageEvent('message', {
    data: JSON.stringify(event),
  });
  Object.defineProperty(message, 'source', { value: player });
  act(() => {
    window.dispatchEvent(message);
  });
}

describe('UnplayableVideosCheck', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('warns under every link to a YouTube video the player refuses, and counts them', () => {
    renderCheck([BLOCKED, BLOCKED_SHORT_LINK]);

    expect(probe()).toHaveAttribute(
      'src',
      expect.stringContaining('/embed/rH_Rsl7fjok?enablejsapi=1'),
    );
    playerSays({ event: 'onReady' });
    playerSays({ event: 'onError', info: 150 });

    expect(screen.getByTestId(`field-${BLOCKED}`)).toHaveTextContent(
      "YouTube won't play this video on this site",
    );
    expect(screen.getByTestId(`field-${BLOCKED_SHORT_LINK}`)).toHaveTextContent(
      "YouTube won't play this video on this site",
    );
    expect(
      screen.getByText(/2 video links won't play on the big screen/),
    ).toBeInTheDocument();
    // One video id, one check: nothing left to probe.
    expect(screen.queryByTestId('video-probe')).not.toBeInTheDocument();
  });

  it('checks links one at a time, passing a ready video after its grace period', () => {
    renderCheck([PLAYABLE, FILE]);

    expect(screen.getAllByTestId('video-probe')).toHaveLength(1);
    playerSays({ event: 'onReady' });
    act(() => vi.advanceTimersByTime(1500));

    expect(screen.getByTestId(`field-${PLAYABLE}`)).toBeEmptyDOMElement();
    expect(probe().tagName).toBe('VIDEO');
    fireEvent.error(probe());

    expect(screen.getByTestId(`field-${FILE}`)).toHaveTextContent(
      "This video file doesn't load",
    );
    expect(
      screen.getByText(/1 video link won't play on the big screen/),
    ).toBeInTheDocument();
  });

  it('passes a video file that loads', () => {
    renderCheck([FILE]);

    fireEvent.loadedMetadata(probe());

    expect(screen.getByTestId(`field-${FILE}`)).toBeEmptyDOMElement();
    expect(screen.queryByTestId('video-probe')).not.toBeInTheDocument();
  });

  it('counts a check that never answers as playable', () => {
    renderCheck([PLAYABLE]);

    act(() => vi.advanceTimersByTime(15_000));

    expect(screen.getByTestId(`field-${PLAYABLE}`)).toBeEmptyDOMElement();
    expect(screen.queryByTestId('video-probe')).not.toBeInTheDocument();
  });

  it('checks neither images nor sounds', () => {
    renderCheck([
      'https://cdn.example.com/photo.png',
      'https://cdn.example.com/song.mp3',
    ]);

    expect(screen.queryByTestId('video-probe')).not.toBeInTheDocument();
  });
});
