import {
  defaultExtraJokerCost,
  hasJokersWithoutOverview,
  JOKERS_NEED_OVERVIEW_MESSAGE,
  SIDE_REMOVAL_REFUSED_MESSAGE,
  type SessionSettings,
  type SessionState,
  versusSettingsRefusal,
} from '@campus-pubquiz/types';
import { SeedService } from '@/db/seed.service';
import type { TeamService } from '@/team/team.service';
import { SessionSettingsInvalidError } from '@/game/state/errors/session-settings-invalid.error';
import { SessionSettingsUpdateBlockedError } from '@/game/state/errors/session-settings-update-blocked.error';
import type { SessionChange } from '@/game/state/session-write';
import {
  BROADCAST_STATE_OUTCOME,
  NOTHING_TO_PUSH_OUTCOME,
  type SessionOutcome,
} from '@/game/state/session-outcome';

/** Caps what a misbehaving big screen can make the session hold; a quiz night has far fewer video links. */
const MAX_UNPLAYABLE_MEDIA_URLS = 100;

/**
 * The session settings change module: builds the changes for the quiz
 * master's session-value events (break end time, display text size, lobby
 * settings). Composed inside the game state class, which hands each builder
 * to the Session write module.
 *
 * The pattern every domain change module follows:
 * - a plain class, not a Nest provider, taking only the services its domain uses;
 * - no reference to the Session write module or the game state class, so a
 *   change can't run a write, call another event or store a session;
 * - each builder takes the session as the previous write left it plus the
 *   event's input, and either throws its refusal or returns the new session
 *   with its outcome (a SessionChange).
 */
export class SessionSettingsChanges {
  constructor(
    private readonly seedService: SeedService,
    private readonly teamService: Pick<TeamService, 'clearSides'>,
  ) {}

  /** Sets or clears the epoch-ms time the break is expected to end. */
  breakEndTime(
    session: SessionState,
    breakEndsAt: number | null,
  ): Promise<SessionChange<SessionOutcome>> {
    return Promise.resolve({
      session: { ...session, breakEndsAt },
      outcome: BROADCAST_STATE_OUTCOME,
    });
  }

  /** Sets the text-size multiplier for every /display screen except the header. */
  displayTextScale(
    session: SessionState,
    displayTextScale: number,
  ): Promise<SessionChange<SessionOutcome>> {
    return Promise.resolve({
      session: { ...session, displayTextScale },
      outcome: BROADCAST_STATE_OUTCOME,
    });
  }

  /** Mutes or unmutes the big screen's sounds. */
  displaySoundMuted(
    session: SessionState,
    isDisplaySoundMuted: boolean,
  ): Promise<SessionChange<SessionOutcome>> {
    return Promise.resolve({
      session: { ...session, isDisplaySoundMuted },
      outcome: BROADCAST_STATE_OUTCOME,
    });
  }

  /** Records a media link the big screen couldn't play, so /control and /remote say so; a repeat report changes nothing. */
  mediaUnplayable(
    session: SessionState,
    mediaUrl: string,
  ): Promise<SessionChange<SessionOutcome>> {
    if (session.unplayableMediaUrls.includes(mediaUrl)) {
      return Promise.resolve({ session, outcome: NOTHING_TO_PUSH_OUTCOME });
    }
    return Promise.resolve({
      session: {
        ...session,
        unplayableMediaUrls: [...session.unplayableMediaUrls, mediaUrl].slice(
          -MAX_UNPLAYABLE_MEDIA_URLS,
        ),
      },
      outcome: BROADCAST_STATE_OUTCOME,
    });
  }

  /** A big screen connected: forgets the media links reported unplayable, since a reloaded big screen tries them again and reports the ones that still fail. */
  displayConnected(
    session: SessionState,
  ): Promise<SessionChange<SessionOutcome>> {
    if (session.unplayableMediaUrls.length === 0) {
      return Promise.resolve({ session, outcome: NOTHING_TO_PUSH_OUTCOME });
    }
    return Promise.resolve({
      session: { ...session, unplayableMediaUrls: [] },
      outcome: BROADCAST_STATE_OUTCOME,
    });
  }

  /** Sets or clears (null) the held session's custom name, after the stats page renamed the ended session's row. */
  customName(
    session: SessionState,
    customName: string | null,
  ): Promise<SessionChange<void>> {
    return Promise.resolve({
      session: {
        ...session,
        seededGame: { ...session.seededGame, customName },
      },
      outcome: undefined,
    });
  }

  /**
   * Merges `partial` over the session's settings and persists them,
   * lobby-only: refused once the quiz has started, so the values in effect
   * stop moving under the game. The lobby check runs before the database write.
   */
  async lobbySettings(
    session: SessionState,
    partial: Partial<SessionSettings>,
  ): Promise<SessionChange<void>> {
    if (session.progress.status !== 'lobby') {
      throw new SessionSettingsUpdateBlockedError(
        session.seededGame.joinCode,
        `already started (status: "${session.progress.status}")`,
      );
    }
    const stored = session.seededGame.settings;
    const settings = { ...stored, ...partial };
    // The extra joker's cost follows the overview while it is still the default.
    if (
      partial.powerUps === undefined &&
      // Stryker disable next-line ConditionalExpression: equivalent, with the overview unchanged the default cost it recomputes is the stored one.
      partial.showRoundOverview !== undefined &&
      stored.powerUps.extra_joker.cost ===
        defaultExtraJokerCost(stored.showRoundOverview)
    ) {
      settings.powerUps = {
        ...stored.powerUps,
        extra_joker: {
          ...stored.powerUps.extra_joker,
          cost: defaultExtraJokerCost(settings.showRoundOverview),
        },
      };
    }
    // A patch naming only one of the pair is checked against the other as stored.
    if (hasJokersWithoutOverview(settings)) {
      throw new SessionSettingsInvalidError(JOKERS_NEED_OVERVIEW_MESSAGE);
    }
    const versusRefusal = versusSettingsRefusal(settings);
    if (versusRefusal) throw new SessionSettingsInvalidError(versusRefusal);
    assertNoTeamLosesItsSide(session.teamSides, settings);
    const { gameSessionId } = session.seededGame;
    // Clear first, so a failed clear can't leave old picks to resurface under Versus-off settings. If the save then fails, the DB picks stay gone while memory keeps them until restart (teams re-pick): rare, accepted.
    const teamSides = await this.sidesAfter(session, settings);
    await this.seedService.updateSettings(gameSessionId, settings);
    return {
      session: {
        ...session,
        teamSides,
        seededGame: { ...session.seededGame, settings },
      },
      outcome: undefined,
    };
  }

  /** The picked sides once `settings` are in force: without Versus no team is on a side, so they are cleared (stored too). */
  private async sidesAfter(
    session: SessionState,
    settings: SessionSettings,
  ): Promise<Record<number, string>> {
    if (settings.versusEnabled || Object.keys(session.teamSides).length === 0) {
      return session.teamSides;
    }
    await this.teamService.clearSides(session.seededGame.gameSessionId);
    return {};
  }
}

/** Refuses settings with Versus on that drop a side a roster team is on. */
function assertNoTeamLosesItsSide(
  teamSides: Record<number, string>,
  settings: SessionSettings,
): void {
  if (!settings.versusEnabled) return;
  const kept = new Set(settings.versusSides.map((side) => side.id));
  if (Object.values(teamSides).some((sideId) => !kept.has(sideId))) {
    throw new SessionSettingsInvalidError(SIDE_REMOVAL_REFUSED_MESSAGE);
  }
}
