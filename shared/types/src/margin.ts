/**
 * Number questions only: how far an answer may be from the key and still be
 * correct. `percent` is a share of the key's magnitude, `absolute` a plain
 * distance. Both ends count as correct; a value of 0 accepts the exact key
 * only.
 */
export type MarginUnit = 'percent' | 'absolute';

export interface Margin {
  value: number;
  unit: MarginUnit;
}

export const MARGIN_UNITS = ['percent', 'absolute'] as const;

/** The margin a Number question without a stored one gets. */
export const DEFAULT_MARGIN: Margin = { value: 10, unit: 'percent' };

/** The wider-margin power-up's margin: the value doubled in its unit; `DEFAULT_MARGIN` when it is 0 (exact only). Read the question's margin through the Answer key first. */
export function widenedMargin(margin: Margin): Margin {
  return margin.value === 0
    ? { ...DEFAULT_MARGIN }
    : { value: margin.value * 2, unit: margin.unit };
}

const PERCENT_DIVISOR = 100;

/** The furthest an answer may be from `key` and still be inside `margin`. */
export function allowedDistance(key: number, margin: Margin): number {
  return margin.unit === 'absolute'
    ? margin.value
    : (Math.abs(key) * margin.value) / PERCENT_DIVISOR;
}

const ROUNDING_ERROR_ULPS = 16;

/**
 * Whether `answer` is inside `margin` of `key`, edges included. A few ulps of
 * slack keep an answer exactly on the edge correct despite binary floating
 * point (0.55 - 0.5 is 0.05000000000000004, not 0.05).
 */
export function isWithinMargin(
  key: number,
  answer: number,
  margin: Margin,
): boolean {
  const allowed = allowedDistance(key, margin);
  // A margin of 0 means the exact key only, so it gets no slack.
  const slack =
    allowed > 0
      ? Number.EPSILON *
        ROUNDING_ERROR_ULPS *
        Math.max(Math.abs(key), Math.abs(answer), 1)
      : 0;
  return Math.abs(answer - key) <= allowed + slack;
}

/** Parses a typed number: a non-blank string that reads as a finite number, otherwise null. */
export function parseFiniteNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

const DISPLAY_DECIMALS = 2;

/** At most 2 decimal places, trailing zeros dropped. Display only: grading uses the exact range. */
function formatNumber(value: number): string {
  return String(Number(value.toFixed(DISPLAY_DECIMALS)));
}

/** What teams are told while a Number question is open: "Answers within 5% of the real number count as correct", or "Exact answer only" for margin 0. */
export function formatMarginText(margin: Margin): string {
  if (margin.value === 0) return 'Exact answer only';
  const suffix = margin.unit === 'percent' ? '%' : '';
  return `Answers within ${formatNumber(margin.value)}${suffix} of the real number count as correct`;
}

/** The accepted bounds of `key` within `margin`, rounded for display. */
function formatAcceptedBounds(
  key: number,
  margin: Margin,
): { low: string; high: string } {
  const distance = allowedDistance(key, margin);
  return {
    low: formatNumber(key - distance),
    high: formatNumber(key + distance),
  };
}

/** The accepted range as "low–high", or the single value when both ends display the same. */
export function formatAcceptedRange(key: number, margin: Margin): string {
  const { low, high } = formatAcceptedBounds(key, margin);
  return low === high ? low : `${low}–${high}`;
}

/** The quiz form's live hint: the accepted range for the typed answer and margin. */
export function formatMarginHint(answer: string, margin: Margin): string {
  const key = parseFiniteNumber(answer);
  if (key === null) return 'Enter the answer to see the accepted range';
  const range = formatAcceptedRange(key, margin);
  return margin.value === 0 ? `Accepts only ${range}` : `Accepts ${range}`;
}

/** The staff screens' line under the key: "Margin: 10% · accepts 180–220", or "Exact answer only" for margin 0. */
export function formatMarginLine(answer: string, margin: Margin): string {
  if (margin.value === 0) return 'Exact answer only';
  const suffix = margin.unit === 'percent' ? '%' : '';
  const line = `Margin: ${formatNumber(margin.value)}${suffix}`;
  const key = parseFiniteNumber(answer);
  return key === null
    ? line
    : `${line} · accepts ${formatAcceptedRange(key, margin)}`;
}

/** The reveal line: the key followed by what counts, e.g. "200 (anything from 180 to 220 counts)"; just the key when the margin is 0. */
export function formatNumberReveal(answer: string, margin: Margin): string {
  const key = parseFiniteNumber(answer);
  if (key === null) return answer;
  if (margin.value === 0) return formatNumber(key);
  const { low, high } = formatAcceptedBounds(key, margin);
  return `${formatNumber(key)} (anything from ${low} to ${high} counts)`;
}
