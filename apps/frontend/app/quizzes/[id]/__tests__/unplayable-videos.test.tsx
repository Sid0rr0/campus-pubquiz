import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import {
  type DraftMediaLink,
  UnplayableVideoWarning,
  UnplayableVideosBanner,
  UnplayableVideosCheck,
} from '@/app/quizzes/[id]/unplayable-videos';

const BLOCKED = 'https://www.youtube.com/watch?v=rH_Rsl7fjok';
const BLOCKED_SHORT_LINK = 'https://youtu.be/rH_Rsl7fjok';
const PLAYABLE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const FILE = 'https://cdn.example.com/clip.mp4';

vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }));

/** Each url as the media link of its own question, Q1 onwards. */
function linksOf(urls: string[]): DraftMediaLink[] {
  return urls.map((url, index) => ({
    url,
    label: `Round 1, Q${index + 1}`,
    anchorId: `question-${index + 1}`,
  }));
}

function renderCheck(urls: string[]) {
  const links = linksOf(urls);
  render(
    <UnplayableVideosCheck links={links}>
      <UnplayableVideosBanner />
      {links.map(({ url, anchorId }) => (
        <div key={url} id={anchorId} data-testid={`field-${url}`}>
          <UnplayableVideoWarning url={url} />
        </div>
      ))}
    </UnplayableVideosCheck>,
  );
}

/** Which question cards were scrolled to, in order. */
function spyOnScroll(): () => string[] {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  return () =>
    scrollIntoView.mock.contexts.map((element) => (element as Element).id);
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
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(toast.warning).mockClear();
  });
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

  it("toasts each question whose video won't play, with a Show action that scrolls to it", () => {
    const scrolledTo = spyOnScroll();
    renderCheck([PLAYABLE, FILE]);
    playerSays({ event: 'onReady' });
    act(() => vi.advanceTimersByTime(1500));

    fireEvent.error(probe());

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      "Round 1, Q2: the big screen can't play its video",
      { action: { label: 'Show', onClick: expect.any(Function) } },
    );
    const [, options] = vi.mocked(toast.warning).mock.calls[0];
    const action = options?.action as unknown as { onClick: () => void };
    act(() => action.onClick());
    expect(scrolledTo()).toEqual(['question-2', 'question-2']);
  });

  it('scrolls to the first unplayable question found, and only that once', () => {
    const scrolledTo = spyOnScroll();
    renderCheck([BLOCKED, FILE]);

    playerSays({ event: 'onError', info: 150 });
    fireEvent.error(probe());

    expect(scrolledTo()).toEqual(['question-1']);
    expect(toast.warning).toHaveBeenCalledTimes(2);
  });

  it('lists each question in the banner once, as a jump to it', () => {
    const scrolledTo = spyOnScroll();
    renderCheck([BLOCKED, FILE]);
    playerSays({ event: 'onError', info: 150 });
    fireEvent.error(probe());

    fireEvent.click(screen.getByRole('button', { name: 'Round 1, Q2' }));

    expect(screen.getAllByRole('button', { name: /^Round 1, Q/ })).toHaveLength(
      2,
    );
    expect(scrolledTo().at(-1)).toBe('question-2');
  });

  it("names a question once in the banner when both its links won't play", () => {
    const question = { label: 'Round 2, Q1', anchorId: 'question-a' };
    render(
      <UnplayableVideosCheck
        links={[
          { url: BLOCKED, ...question },
          { url: BLOCKED_SHORT_LINK, ...question },
        ]}
      >
        <UnplayableVideosBanner />
      </UnplayableVideosCheck>,
    );

    playerSays({ event: 'onError', info: 150 });

    expect(
      screen.getByText(/2 video links won't play on the big screen/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Round 2, Q1' })).toHaveLength(
      1,
    );
  });
});
