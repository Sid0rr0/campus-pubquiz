import { render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { UnplayableMediaNotice } from '@/app/control/unplayable-media-notice';

vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }));

describe('UnplayableMediaNotice', () => {
  it('says the video is hidden and toasts it once, under one id', () => {
    const { rerender } = render(<UnplayableMediaNotice />);
    rerender(<UnplayableMediaNotice />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Read the question out instead.',
    );
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("The big screen can't play this video"),
      { id: 'unplayable-media' },
    );
  });
});
