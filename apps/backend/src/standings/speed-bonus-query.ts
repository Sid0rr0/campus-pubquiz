import {
  SPEED_BONUS_PLACES,
  SPEED_BONUS_POINTS,
  SPEED_BONUS_TYPES,
} from '@campus-pubquiz/types';
import type { GameSessionTeamRepository } from '@/db/repositories/game-session-team.repository';

type Knex = ReturnType<GameSessionTeamRepository['getKnex']>;

/**
 * The one place the Speed bonus is decided: rows of `answer_id`,
 * `game_session_id`, `team_id` and `question_id` for every answer holding one.
 * Only `correct` answers, of a type that earns it, in one of the session's
 * speed rounds (`game_sessions.speed_round_ids`), of a team
 * not banned from the session, take part. While no answer to a question holds
 * a stored `speed_bonus` the question is automatic: the fastest
 * `SPEED_BONUS_PLACES` by response time (ties on the last place all count).
 * Once the quiz master changed one, the stored flags decide. Nothing derived
 * is stored, so every grade change moves the bonus with no write of its own.
 */
export function speedBonusQuery(
  knex: Knex,
  {
    gameSessionIds,
    questionId,
    teamId,
  }: {
    gameSessionIds?: readonly number[];
    questionId?: number;
    teamId?: number;
  } = {},
) {
  // Every answer to the question decides `is_manual` (a stored flag on an answer
  // that is no longer correct still makes it manual); only racers are ranked.
  const isRacer = knex.raw(
    "a.verdict = 'correct' and not exists (select 1 from session_team_bans b where b.game_session_id = a.game_session_id and b.team_id = a.team_id)",
  );
  let racing = knex('answers as a')
    .join('questions as q', 'q.id', 'a.question_id')
    .join('game_sessions as gs', 'gs.id', 'a.game_session_id')
    // The session's own copy of the Speed rounds, so editing the quiz after
    // the night never moves an ended session's scores.
    .whereRaw('gs.speed_round_ids @> to_jsonb(q.round_id)')
    .whereIn('q.type', [...SPEED_BONUS_TYPES])
    .select(
      'a.id as answer_id',
      'a.game_session_id as game_session_id',
      'a.team_id as team_id',
      'a.question_id as question_id',
      'a.speed_bonus as speed_bonus',
      'a.response_ms as response_ms',
    )
    .select(knex.raw('(?) as is_racer', [isRacer]))
    .select(
      knex.raw(
        'bool_or(a.speed_bonus is not null) over (partition by a.game_session_id, a.question_id) as is_manual',
      ),
    )
    .select(
      knex.raw(
        'rank() over (partition by a.game_session_id, a.question_id, (?) order by a.response_ms) as place',
        [isRacer],
      ),
    );
  if (gameSessionIds) {
    racing = racing.whereIn('a.game_session_id', [...gameSessionIds]);
  }
  // Narrowing by question keeps the ranking whole (it is per question); a team
  // narrowing is applied outside, so the other teams still take their places.
  if (questionId !== undefined) {
    racing = racing.where('a.question_id', questionId);
  }
  let query = knex
    .from(racing.as('sb'))
    .whereRaw(
      'sb.is_racer and ((sb.is_manual and sb.speed_bonus) or (not sb.is_manual and sb.response_ms is not null and sb.place <= ?))',
      [SPEED_BONUS_PLACES],
    )
    .select(
      'sb.answer_id',
      'sb.game_session_id',
      'sb.team_id',
      'sb.question_id',
    );
  if (teamId !== undefined) query = query.where('sb.team_id', teamId);
  return query;
}

/** SQL for the points an answer counts for, given `a` (answers) left-joined to `speedBonusQuery` as `sb`. */
export const COUNTED_ANSWER_POINTS_SQL = `(a.points_awarded + case when sb.answer_id is null then 0 else ${SPEED_BONUS_POINTS} end)`;
