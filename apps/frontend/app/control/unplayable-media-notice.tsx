'use client';

import { useEffect } from 'react';
import { toast } from 'sonner';

const MESSAGE =
  "The big screen can't play this video (or its sound), so it's hidden. Read the question out instead.";

/** Shown on /control and /remote when the big screen reported it can't play its video, and hid it; it also toasts as it appears, in case the quiz master is looking elsewhere on the page. */
export function UnplayableMediaNotice() {
  useEffect(() => {
    // One id: a second notice on the page (or a Strict Mode re-run) updates the toast instead of stacking another.
    toast.warning(MESSAGE, { id: 'unplayable-media' });
  }, []);
  return (
    <p
      role="status"
      className="rounded-lg bg-magenta/10 px-3 py-2 text-sm font-extrabold text-magenta"
    >
      {MESSAGE}
    </p>
  );
}
