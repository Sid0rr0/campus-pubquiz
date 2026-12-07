'use client';

import { Cross2Icon } from '@radix-ui/react-icons';
import type {
  AdminTeamView,
  JokerPickRound,
  JokerSource,
  VersusSide,
} from '@campus-pubquiz/types';
import { SideBadge } from '@/app/play/side-picker';
import { Button } from '@/app/components/button';
import { ConfirmDialog } from '@/app/components/confirm-dialog';
import { PlayerCountEditor } from '@/app/control/player-count-editor';

/** How a team came to hold its joker, as the quiz master reads it. */
const JOKER_SOURCE_LABELS: Record<JokerSource, string> = {
  chosen: 'picked',
  drawn: 'drawn',
  set_by_quiz_master: 'set by you',
};

interface TeamsPanelProps {
  teams: AdminTeamView[];
  showAnswerStatus: boolean;
  answeredTeamIds: number[];
  onKickTeam: (teamId: number, ban: boolean) => void;
  onSetPlayerCount: (teamId: number, playerCount: number) => void;
  /** The rounds a team's joker may be moved to (none: the list is left out). */
  jokerRounds: JokerPickRound[];
  onSetJoker: (teamId: number, roundId: number) => void;
  /** Whether the joker pick is on: the heading then counts the teams that have picked. */
  isJokerPick?: boolean;
  /** The session's Versus sides (empty without Versus), to name each team's side. */
  sides?: VersusSide[];
  /** Moves a team to a side; the move control shows only while there are sides. */
  onSetSide?: (teamId: number, sideId: string) => void;
  className?: string;
}

function roundOptionLabel(roundNumber: number, title: string): string {
  return `Round ${roundNumber} — ${title}`;
}

/** The quiz master's list for moving one team's joker to a round that has not started. */
function JokerRoundSelect({
  team,
  jokerRounds,
  onSetJoker,
}: {
  team: AdminTeamView;
  jokerRounds: JokerPickRound[];
  onSetJoker: (teamId: number, roundId: number) => void;
}) {
  const current = team.joker;
  const isCurrentListed = jokerRounds.some(
    (round) => round.roundId === current?.roundId,
  );
  return (
    <label className="ml-5 flex items-center gap-1.5 text-xs font-bold text-background/70">
      <span className="sr-only">Joker round for {team.teamName}</span>
      <select
        value={current ? String(current.roundId) : ''}
        onChange={(event) =>
          onSetJoker(team.teamId, Number(event.target.value))
        }
        className="max-w-full rounded border border-background/30 bg-foreground px-1 py-0.5 text-xs text-background"
      >
        {!current && (
          <option value="" disabled>
            No joker yet
          </option>
        )}
        {current && !isCurrentListed && (
          <option value={current.roundId} disabled>
            {roundOptionLabel(current.roundNumber, current.roundTitle)}{' '}
            (started)
          </option>
        )}
        {jokerRounds.map((round) => (
          <option key={round.roundId} value={round.roundId}>
            {roundOptionLabel(round.roundNumber, round.title)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The quiz master's list for moving one team to a Versus side. */
function SideSelect({
  team,
  sides,
  onSetSide,
}: {
  team: AdminTeamView;
  sides: VersusSide[];
  onSetSide: (teamId: number, sideId: string) => void;
}) {
  if (sides.length === 0) return null;
  return (
    <label className="ml-5 flex items-center gap-1.5 text-xs font-bold text-background/70">
      <span className="sr-only">Side for {team.teamName}</span>
      <select
        value={team.sideId ?? ''}
        onChange={(event) => onSetSide(team.teamId, event.target.value)}
        className="max-w-full rounded border border-background/30 bg-foreground px-1 py-0.5 text-xs text-background"
      >
        {team.sideId === null && (
          <option value="" disabled>
            No side yet
          </option>
        )}
        {sides.map((side) => (
          <option key={side.id} value={side.id}>
            {side.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TeamsPanel({
  teams,
  showAnswerStatus,
  answeredTeamIds,
  onKickTeam,
  onSetPlayerCount,
  jokerRounds,
  onSetJoker,
  isJokerPick = false,
  sides = [],
  onSetSide = () => {},
  className = '',
}: TeamsPanelProps) {
  if (teams.length === 0) {
    return (
      <section className={`flex flex-col gap-2 ${className}`}>
        <h2 className="text-xs font-extrabold tracking-wide text-background/60">
          Teams (0)
        </h2>
        <p className="text-sm font-bold text-background/50">
          No teams have joined yet.
        </p>
      </section>
    );
  }

  return (
    <section className={`flex flex-col gap-2 ${className}`}>
      <h2 className="text-xs font-extrabold tracking-wide text-background/60">
        Teams ({teams.length})
      </h2>
      {isJokerPick && (
        <p className="text-xs font-bold text-background/70">
          {teams.filter((team) => team.joker?.source === 'chosen').length}/
          {teams.length} picked
        </p>
      )}
      <ul className="flex flex-col gap-1.5">
        {teams.map((team) => (
          <TeamRow
            key={team.teamId}
            team={team}
            showAnswerStatus={showAnswerStatus}
            answeredTeamIds={answeredTeamIds}
            onKickTeam={onKickTeam}
            onSetPlayerCount={onSetPlayerCount}
            jokerRounds={jokerRounds}
            onSetJoker={onSetJoker}
            sides={sides}
            onSetSide={onSetSide}
          />
        ))}
      </ul>
    </section>
  );
}

function TeamRow({
  team,
  showAnswerStatus,
  answeredTeamIds,
  onKickTeam,
  onSetPlayerCount,
  jokerRounds,
  onSetJoker,
  onSetSide,
  sides,
}: Pick<
  TeamsPanelProps,
  | 'showAnswerStatus'
  | 'answeredTeamIds'
  | 'onKickTeam'
  | 'onSetPlayerCount'
  | 'jokerRounds'
  | 'onSetJoker'
> & {
  team: TeamsPanelProps['teams'][number];
  sides: VersusSide[];
  onSetSide: (teamId: number, sideId: string) => void;
}) {
  const hasAnswered = showAnswerStatus && answeredTeamIds.includes(team.teamId);
  return (
    <li
      aria-label={
        showAnswerStatus
          ? `${team.teamName} ${hasAnswered ? 'has answered' : 'has not answered yet'}`
          : undefined
      }
    >
      <div className="flex items-center gap-1.5 text-sm font-bold">
        <span
          aria-hidden="true"
          className={team.isConnected ? 'text-green' : 'text-background/30'}
        >
          ●
        </span>
        <span className="sr-only">
          {team.isConnected ? 'Connected' : 'Disconnected'}
        </span>
        {team.teamName}
        {team.sideId !== null && (
          <SideBadge sides={sides} sideId={team.sideId} />
        )}
        {hasAnswered && (
          <span aria-hidden="true" className="ml-1 text-cyan">
            ✓
          </span>
        )}
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              className="ml-auto flex items-center gap-1 text-xs font-extrabold text-magenta underline"
            >
              <Cross2Icon aria-hidden="true" />
              Kick
            </Button>
          }
          title={`Kick ${team.teamName}?`}
          description="Kick removes them from the session; they can rejoin with the join code. Kick and ban keeps them out until you unban them on their team page, and their ungraded answers score 0."
          confirmLabel="Kick"
          onConfirm={() => onKickTeam(team.teamId, false)}
          extraAction={{
            label: 'Kick and ban',
            onConfirm: () => onKickTeam(team.teamId, true),
          }}
        />
      </div>
      {team.joker && (
        <p className="ml-5 text-xs font-bold text-background/70">
          🃏 Round {team.joker.roundNumber} — {team.joker.roundTitle}{' '}
          <span className="font-normal text-background/50">
            ({JOKER_SOURCE_LABELS[team.joker.source]})
          </span>
        </p>
      )}
      <SideSelect team={team} sides={sides} onSetSide={onSetSide} />
      {jokerRounds.length > 0 && (
        <JokerRoundSelect
          team={team}
          jokerRounds={jokerRounds}
          onSetJoker={onSetJoker}
        />
      )}
      <PlayerCountEditor team={team} onSetPlayerCount={onSetPlayerCount} />
    </li>
  );
}
