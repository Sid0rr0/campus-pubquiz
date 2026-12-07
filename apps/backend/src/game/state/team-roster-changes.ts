import {
  type JoinPlayersPayload,
  type KickTeamPayload,
  SEAT_TAKEN_REFUSAL_MARKER,
  type SessionState,
  SOCKET_EVENTS,
  type TeamJoker,
  type OwnTeamView,
} from '@campus-pubquiz/types';
import type { AnswerService } from '@/answer/answer.service';
import type { CarriedCoinService } from '@/coins/carried-coin.service';
import type { BlockGradingService } from '@/game/state/block-grading.service';
import { PlayerCountService } from '@/player-count/player-count.service';
import { SessionRefusal } from '@/game/state/errors/session-refusal.error';
import { type JokerChanges, withJoker } from '@/game/state/joker-changes';
import {
  BROADCAST_STATE_OUTCOME,
  type SessionOutcome,
} from '@/game/state/session-outcome';
import {
  requireSeat,
  seatOfSocket,
  withPlayerCount,
} from '@/game/state/session-updates.util';
import type { SessionChange } from '@/game/state/session-write';
import { TeamService, type TeamIdentity } from '@/team/team.service';

/** The connected sockets without `teamId`'s seat. */
function withoutSeat(
  session: SessionState,
  teamId: number,
): SessionState['connectedTeamSockets'] {
  return Object.fromEntries(
    Object.entries(session.connectedTeamSockets).filter(
      ([connectedTeamId]) => connectedTeamId !== String(teamId),
    ),
  );
}

/** What a join's write yields: the resolved team, and the outcome to deliver once the reply is built. */
export interface JoinOutcome {
  team: TeamIdentity;
  /** The joker the team held when it joined, before any draw: the reply carries this, so a drawn joker reaches the phone as a change. */
  heldJoker: TeamJoker | null;
  joined: SessionOutcome;
}

/**
 * The team roster change module: builds the changes for a team joining or
 * rejoining, a socket dropping, a team leaving and the quiz master kicking a
 * team. Composed inside the game state class, which hands each builder to the
 * Session write module. Follows the pattern set out on
 * SessionSettingsChanges.
 */
export class TeamRosterChanges {
  constructor(
    private readonly teamService: TeamService,
    private readonly playerCountService: PlayerCountService,
    private readonly jokerChanges: JokerChanges,
    private readonly carriedCoinService: Pick<CarriedCoinService, 'decide'>,
    private readonly answerService: Pick<AnswerService, 'zeroUngradedForTeam'>,
    private readonly grading: Pick<BlockGradingService, 'gradesChanged'>,
  ) {}

  /**
   * A team joins (or rejoins) from `socketId`. The team service resolves the
   * team inside the write, so a leave or kick for the same team lands either
   * wholly before or wholly after this join. Then the seat takeover rule
   * applies: a live socket already holding the seat refuses the join, unless
   * the request names that socket as its previous one — then it is listed to
   * close. A takeover is the same device auto-reconnecting on a fresh socket
   * before the ping timeout noticed its old one died; socket ids are random
   * and never shared, so only that device can name it. Records the connection
   * and the roster together. `isSocketLive` comes from the socket layer.
   */
  async join(
    session: SessionState,
    input: {
      request: JoinPlayersPayload;
      socketId: string;
      isSocketLive: (socketId: string) => boolean;
    },
  ): Promise<SessionChange<JoinOutcome>> {
    const { request, socketId, isSocketLive } = input;
    const { gameSessionId } = session.seededGame;
    const team = await this.teamService.join(gameSessionId, request.teamName, {
      teamToken: request.teamToken,
      teamCode: request.teamCode,
      joinCode: request.joinCode,
    });
    const heldBy = session.connectedTeamSockets[team.id];
    const takenOver =
      heldBy && heldBy !== socketId && isSocketLive(heldBy) ? heldBy : null;
    if (takenOver && request.previousSocketId !== takenOver) {
      throw new SessionRefusal(
        `"${team.name}" ${SEAT_TAKEN_REFUSAL_MARKER} — ask the quiz master to remove it, then try again.`,
      );
    }
    const playerCount = await this.playerCountService.getForTeam(
      gameSessionId,
      team.id,
    );
    const heldJoker = await this.jokerChanges.loadForTeam(
      gameSessionId,
      team.id,
    );
    // A team joining after the pick closed is drawn a joker, which its phone
    // hears as a change (a toast) right after the reply.
    const drawnJoker = await this.jokerChanges.drawForLateJoiner(
      session,
      team.id,
      heldJoker,
    );
    // A team joining after the start has its carried coin decided now; in the lobby it is decided at the start.
    const carriedCoins =
      session.progress.status === 'lobby'
        ? session.carriedCoins
        : await this.carriedCoinService.decide(gameSessionId, [team.id]);
    const joined = {
      ...withJoker(
        withPlayerCount(
          {
            ...session,
            carriedCoins,
            connectedTeamSockets: {
              ...session.connectedTeamSockets,
              [team.id]: socketId,
            },
          },
          team.id,
          playerCount,
        ),
        team.id,
        drawnJoker ?? heldJoker,
      ),
      teams: await this.teamService.listForSession(gameSessionId),
    };
    return {
      session: joined,
      outcome: {
        team,
        heldJoker,
        joined: {
          ...BROADCAST_STATE_OUTCOME,
          socketsToClose: takenOver ? [takenOver] : [],
          // A joker drawn for a late joiner reaches its phone as a team view after the reply.
          changedTeamIds: drawnJoker ? [team.id] : [],
        },
      },
    };
  }

  /** The JOIN_ACCEPTED reply for a joined team: its identity plus its team view. */
  joinReply(
    team: TeamIdentity,
    teamView: OwnTeamView,
  ): SessionOutcome['replies'][number] {
    return {
      event: SOCKET_EVENTS.JOIN_ACCEPTED,
      payload: {
        teamId: team.id,
        teamName: team.name,
        teamToken: team.token,
        teamCode: team.code,
        teamView,
      },
    };
  }

  /** A socket dropped: frees its team, if it held one. A socket that held no team yields a null outcome — nothing to push. */
  disconnect(
    session: SessionState,
    socketId: string,
  ): Promise<SessionChange<SessionOutcome | null>> {
    const teamId = seatOfSocket(session, socketId);
    return Promise.resolve(
      teamId === null
        ? { session, outcome: null }
        : {
            session: {
              ...session,
              connectedTeamSockets: withoutSeat(session, teamId),
            },
            outcome: BROADCAST_STATE_OUTCOME,
          },
    );
  }

  /**
   * A team leaves from `socketId`. Refused unless that socket owns the team's
   * seat, checked against the session as the previous write left it, so a
   * leave from a socket that just lost the seat to a rejoin is refused.
   */
  async leave(
    session: SessionState,
    input: { teamId: number; socketId: string },
  ): Promise<SessionChange<SessionOutcome>> {
    requireSeat(
      session,
      input.socketId,
      'Can only leave the session as your own team',
      input.teamId,
    );
    return await this.teamRemoved(session, input.teamId, 'left');
  }

  /**
   * The quiz master kicks a team, even one with no socket. A ban also keeps
   * it out of the session and grades its ungraded answers 0, so the grading
   * refresh and the admin answer lists of those questions follow.
   */
  async kick(
    session: SessionState,
    { teamId, ban }: KickTeamPayload,
  ): Promise<SessionChange<SessionOutcome>> {
    if (!ban) return this.teamRemoved(session, teamId, 'kicked');
    const { gameSessionId } = session.seededGame;
    await this.teamService.ban(gameSessionId, teamId);
    const zeroedQuestionIds = await this.answerService.zeroUngradedForTeam(
      gameSessionId,
      teamId,
    );
    const kicked = await this.teamRemoved(session, teamId, 'kicked');
    return {
      session: await this.grading.gradesChanged(
        kicked.session,
        zeroedQuestionIds,
      ),
      outcome: { ...kicked.outcome, answerListQuestionIds: zeroedQuestionIds },
    };
  }

  /**
   * The change a team's removal makes: removes the team from the roster, then
   * drops its connection and swaps in the roster after its removal, so the
   * next snapshot never has one without the other. A kick also carries
   * TEAM_KICKED for the socket the team held, if any, then closes that socket.
   */
  private async teamRemoved(
    session: SessionState,
    teamId: number,
    reason: 'kicked' | 'left',
  ): Promise<SessionChange<SessionOutcome>> {
    const { gameSessionId } = session.seededGame;
    await this.teamService.removeFromRoster(gameSessionId, teamId);
    const socketId = session.connectedTeamSockets[teamId];
    const notices =
      reason === 'kicked' && socketId
        ? [
            {
              socketId,
              event: SOCKET_EVENTS.TEAM_KICKED,
              payload: undefined,
            },
          ]
        : [];
    // The roster row went with the team's side.
    const teamSides = { ...session.teamSides };
    delete teamSides[teamId];
    return {
      session: {
        ...session,
        connectedTeamSockets: withoutSeat(session, teamId),
        teamSides,
        teams: await this.teamService.listForSession(gameSessionId),
      },
      outcome: {
        ...BROADCAST_STATE_OUTCOME,
        notices,
        socketsToClose: notices.map((notice) => notice.socketId),
      },
    };
  }
}
