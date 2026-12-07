'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/app/components/button';
import { apiErrorMessage } from '@/app/lib/api-error-message';
import { queryKeys } from '@/app/lib/query-keys';
import { fetchTeamBans, TeamsApiError, unbanTeam } from '@/app/lib/teams-api';

interface TeamBansPanelProps {
  teamId: number;
}

/** The running sessions this team is banned from, each with an Unban; nothing when there are none. */
export function TeamBansPanel({ teamId }: TeamBansPanelProps) {
  const queryClient = useQueryClient();
  const bansQuery = useQuery({
    queryKey: queryKeys.teams.bans(teamId),
    queryFn: ({ signal }) => fetchTeamBans(teamId, signal),
  });
  const unbanMutation = useMutation({
    mutationFn: (gameSessionId: number) => unbanTeam(teamId, gameSessionId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.teams.bans(teamId) }),
  });
  const error = apiErrorMessage(
    bansQuery.error ?? unbanMutation.error,
    TeamsApiError,
    'Could not load bans',
  );
  const bans = bansQuery.data ?? [];
  if (bans.length === 0 && !error) return null;

  return (
    <section className="flex max-w-xl flex-col gap-2">
      <h2 className="font-display text-lg">Banned from</h2>
      {error && (
        <p role="alert" className="font-extrabold text-magenta">
          {error}
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {bans.map(({ gameSessionId, sessionName }) => (
          <li key={gameSessionId} className="flex items-center gap-3">
            <span>{sessionName}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Unban from ${sessionName}`}
              disabled={unbanMutation.isPending}
              onClick={() => unbanMutation.mutate(gameSessionId)}
            >
              Unban
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
