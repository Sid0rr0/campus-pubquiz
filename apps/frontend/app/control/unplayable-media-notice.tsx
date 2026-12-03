/** Shown on /control and /remote when the big screen reported it can't play its video, and hid it. */
export function UnplayableMediaNotice() {
  return (
    <p
      role="status"
      className="rounded-lg bg-magenta/10 px-3 py-2 text-sm font-extrabold text-magenta"
    >
      The big screen can&apos;t play this video (or its sound), so it&apos;s
      hidden. Read the question out instead.
    </p>
  );
}
