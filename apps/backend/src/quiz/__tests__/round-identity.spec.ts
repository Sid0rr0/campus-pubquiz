import { savedRoundRowIds } from '@/quiz/round-identity';

describe('savedRoundRowIds — which stored round row each saved round lands on', () => {
  it('keeps each named row wherever the round moved', () => {
    expect(
      savedRoundRowIds([10, 20, 30], [{ roundId: 30 }, { roundId: 10 }]),
    ).toEqual([30, 10]);
  });

  it('gives an unnamed round a new row when the save names rows, even in a deleted round’s place', () => {
    expect(savedRoundRowIds([10, 20], [{ roundId: 10 }, {}])).toEqual([
      10,
      undefined,
    ]);
  });

  it('lands each round on the row at its position when the save names none, as a CSV re-import does', () => {
    expect(savedRoundRowIds([10, 20], [{}, {}, {}])).toEqual([
      10,
      20,
      undefined,
    ]);
  });
});
