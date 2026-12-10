import type { ReactNode } from 'react';

/**
 * Locks every control inside while the socket is down: `disabled` stops native
 * buttons and inputs, `inert` stops links and keyboard focus, and the dim tells
 * the quiz master why. `contents` keeps the wrapped layout as it was.
 */
export function OfflineLock({
  isLocked,
  children,
}: {
  isLocked: boolean;
  children: ReactNode;
}) {
  return (
    <fieldset
      disabled={isLocked}
      inert={isLocked}
      className="contents [&:disabled_:is(button,input,a)]:opacity-40"
    >
      {children}
    </fieldset>
  );
}
