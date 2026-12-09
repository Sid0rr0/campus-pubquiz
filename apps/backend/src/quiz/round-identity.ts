/**
 * The stored round row each round of a save lands on. A round is its row: a
 * save that names rows (the editor's, via `roundId`) keeps each named row and
 * gives every unnamed round a new one, so a round added by hand never takes
 * over a deleted round's jokers and ratings. A save that names none (a CSV
 * re-import) lands each round on the row at its position. `storedIds` is the
 * quiz's round ids in stored order.
 */
export function savedRoundRowIds(
  storedIds: readonly number[],
  incoming: readonly { roundId?: number }[],
): (number | undefined)[] {
  const namesRows = incoming.some(({ roundId }) => roundId !== undefined);
  return incoming.map(({ roundId }, position) =>
    namesRows ? roundId : storedIds[position],
  );
}
