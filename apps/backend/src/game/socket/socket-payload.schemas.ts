import { z } from 'zod';
import { WsException } from '@nestjs/websockets';
import {
  BONUS_CATEGORIES,
  MAX_FEEDBACK_COMMENT_LENGTH,
  MAX_FEEDBACK_TOPICS,
  MAX_FEEDBACK_TOPIC_LENGTH,
  isValidPlayerCount,
  MAX_PLAYER_COUNT,
  MIN_PLAYER_COUNT,
  DISPLAY_TEXT_SCALE_STEPS,
  POWER_UP_IDS,
  type BonusCategory,
  type BuyPowerUpPayload,
  type GameAction,
} from '@campus-pubquiz/types';

// Every socket event declared in socket-event-declarations.ts validates its raw,
// client-controlled payload against one of these before touching game
// state — mirrors the Zod validation already used for CSV import
// (question-row.schema.ts). Without this, a hand-crafted socket.io-client
// (not just the real frontend) could send an unbounded answer string, a
// non-finite points value, or a wrong-shaped payload straight into the DB.

const GAME_ACTIONS: readonly GameAction[] = [
  'START_QUIZ',
  'ADVANCE',
  'PREVIOUS',
  'END_QUIZ',
  'TOGGLE_LEADERBOARD',
  'TOGGLE_JOIN_OVERLAY',
  'TOGGLE_MEDIA_FULLSCREEN',
  'REPLAY_MEDIA',
  'TOGGLE_MEDIA_PAUSE',
];

const ANSWER_VALUE_MAX_LENGTH = 2000;
const TEAM_NAME_MAX_LENGTH = 100;
const JOIN_CREDENTIAL_MAX_LENGTH = 100;
const BONUS_REASON_MAX_LENGTH = 500;
const SHOWDOWN_QUESTION_MAX_LENGTH = 500;
const SHOWDOWN_ANSWER_MAX_LENGTH = 100;
const SHOWDOWN_GUESS_MAX_LENGTH = 100;

const MIN_STARS = 1;
const MAX_STARS = 5;
const STAR_STEP = 0.5;

const positiveInt = z.number().int().positive();
/** The most coins one manual coin award may give or take. */
const MAX_COIN_AWARD = 100;
const finiteNumber = z.number().finite();
// Whole or half points only (see nearestHalfPoint): the points columns are
// single-precision, so any other decimal comes back as float noise in totals.
const halfPointNumber = finiteNumber.multipleOf(0.5, {
  error: 'Points must be a whole or half point',
});

export const adminActionPayloadSchema = z.object({
  action: z.enum(GAME_ACTIONS as [GameAction, ...GameAction[]]),
});

export const joinPlayersPayloadSchema = z.object({
  teamName: z.string().min(1).max(TEAM_NAME_MAX_LENGTH),
  teamToken: z.string().min(1).max(JOIN_CREDENTIAL_MAX_LENGTH).optional(),
  teamCode: z.string().min(1).max(JOIN_CREDENTIAL_MAX_LENGTH).optional(),
  joinCode: z.string().min(1).max(JOIN_CREDENTIAL_MAX_LENGTH).optional(),
  previousSocketId: z
    .string()
    .min(1)
    .max(JOIN_CREDENTIAL_MAX_LENGTH)
    .optional(),
});

export const submitAnswerPayloadSchema = z.object({
  questionId: positiveInt,
  teamId: positiveInt,
  value: z.string().max(ANSWER_VALUE_MAX_LENGTH),
});

export const rateRoundPayloadSchema = z.object({
  roundId: positiveInt,
  stars: z.number().min(MIN_STARS).max(MAX_STARS).multipleOf(STAR_STEP),
});

// Topics are cleaned before their limits are checked, so a line of spaces or
// a stray space after a 60-character topic doesn't count against the team.
const topicsSchema = z
  .array(z.string())
  .transform((topics) => topics.map((topic) => topic.trim()).filter(Boolean))
  .pipe(
    z.array(z.string().max(MAX_FEEDBACK_TOPIC_LENGTH)).max(MAX_FEEDBACK_TOPICS),
  );

export const sendFeedbackPayloadSchema = z.object({
  comment: z.string().max(MAX_FEEDBACK_COMMENT_LENGTH),
  topics: topicsSchema,
});

// The scale values live in shared types with their own spec, so the phone's
// buttons and this check can't disagree.
export { rateSessionPayloadSchema } from '@campus-pubquiz/types';

export const setPlayerCountPayloadSchema = z.object({
  playerCount: z.number().refine(isValidPlayerCount, {
    message: `Must be a whole number from ${MIN_PLAYER_COUNT} to ${MAX_PLAYER_COUNT}`,
  }),
});

export const setTeamPlayerCountPayloadSchema =
  setPlayerCountPayloadSchema.extend({ teamId: positiveInt });

export const pickJokerPayloadSchema = z.object({
  roundId: positiveInt,
});

export const pickSidePayloadSchema = z.object({
  sideId: z.string().min(1),
});

export const setTeamSidePayloadSchema = pickSidePayloadSchema.extend({
  teamId: positiveInt,
});

export const setTeamJokerPayloadSchema = z.object({
  teamId: positiveInt,
  roundId: positiveInt,
});

export const buyPowerUpPayloadSchema = z.union([
  z.object({ powerUp: z.enum(POWER_UP_IDS), questionId: positiveInt }),
  z.object({ powerUp: z.literal('extra_joker'), roundId: positiveInt }),
]) satisfies z.ZodType<BuyPowerUpPayload>;

export const gradeAnswerPayloadSchema = z.object({
  answerId: positiveInt,
  pointsAwarded: halfPointNumber,
});

export const setSpeedBonusPayloadSchema = z.object({
  answerId: positiveInt,
  speedBonus: z.boolean(),
});

export const kickTeamPayloadSchema = z.object({
  teamId: positiveInt,
  ban: z.boolean().optional(),
});

export const leaveSessionPayloadSchema = z.object({
  teamId: positiveInt,
});

export const setBreakEndTimePayloadSchema = z.object({
  breakEndsAt: finiteNumber.nullable(),
});

export const setDisplayTextScalePayloadSchema = z.object({
  displayTextScale: finiteNumber.refine(
    (value) => (DISPLAY_TEXT_SCALE_STEPS as readonly number[]).includes(value),
    { message: 'displayTextScale must be one of DISPLAY_TEXT_SCALE_STEPS' },
  ),
});

export const setDisplaySoundMutedPayloadSchema = z.object({
  isDisplaySoundMuted: z.boolean(),
});

export const reportMediaUnplayablePayloadSchema = z.object({
  mediaUrl: z.string().min(1).max(2048),
});

export const awardBonusPayloadSchema = z.object({
  teamId: positiveInt,
  category: z.enum(BONUS_CATEGORIES as [BonusCategory, ...BonusCategory[]]),
  reason: z.string().max(BONUS_REASON_MAX_LENGTH).optional(),
  points: halfPointNumber,
  coins: z.number().int().min(-MAX_COIN_AWARD).max(MAX_COIN_AWARD).optional(),
});

export const createShowdownRoundPayloadSchema = z.object({
  question: z.string().min(1).max(SHOWDOWN_QUESTION_MAX_LENGTH),
  answer: z.string().min(1).max(SHOWDOWN_ANSWER_MAX_LENGTH),
  points: halfPointNumber,
});

export const submitShowdownGuessPayloadSchema = z.object({
  showdownRoundId: positiveInt,
  teamId: positiveInt,
  value: z.string().max(SHOWDOWN_GUESS_MAX_LENGTH),
});

/** Parses a raw socket payload against `schema`, or throws a client-safe WsException. */
export function parseSocketPayload<S extends z.ZodType>(
  schema: S,
  raw: unknown,
): z.infer<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.');
    throw new WsException(
      field ? `Invalid ${field}: ${issue.message}` : 'Invalid payload',
    );
  }
  return result.data;
}
