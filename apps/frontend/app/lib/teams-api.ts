import type {
  TeamBan,
  TeamCodeView,
  TeamDetail,
  TeamMergeCandidatesPayload,
  TeamMergePairPreview,
  TeamMergeRequest,
  TeamMergedPayload,
  TeamNightDetail,
  TeamPageHistory,
  TeamsListedPayload,
  TeamsSortColumn,
  TeamsSortOrder,
} from '@campus-pubquiz/types';
import { getBackendUrl } from '@/app/lib/backend-url';
import { CSRF_HEADERS } from '@/app/lib/csrf-headers';
import { ApiError, apiErrorThrower } from '@/app/lib/api-error';

export class TeamsApiError extends ApiError {}

const throwApiError = apiErrorThrower(TeamsApiError);

interface FetchTeamsParams {
  page: number;
  pageSize: number;
  sortBy: TeamsSortColumn;
  sortOrder: TeamsSortOrder;
  search?: string;
  showQuickfireOnly?: boolean;
}

export async function fetchTeams(
  params: FetchTeamsParams,
  signal?: AbortSignal,
): Promise<TeamsListedPayload> {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
  });
  if (params.search) query.set('search', params.search);
  if (params.showQuickfireOnly) query.set('showQuickfireOnly', 'true');
  const response = await fetch(`${getBackendUrl()}/teams?${query}`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) return throwApiError(response, 'Could not load teams');
  return (await response.json()) as TeamsListedPayload;
}

export async function fetchTeamDetail(
  teamId: number,
  signal?: AbortSignal,
): Promise<TeamDetail> {
  const response = await fetch(`${getBackendUrl()}/teams/${teamId}`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) return throwApiError(response, 'Could not load team');
  return (await response.json()) as TeamDetail;
}

/** POSTs a team code to the public team page. The code goes in the body, never a URL, and no cookie is sent. */
async function postTeamCode<T>(
  path: string,
  teamCode: string,
  fallback: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${getBackendUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teamCode }),
    signal,
  });
  if (!response.ok) return throwApiError(response, fallback);
  return (await response.json()) as T;
}

/** The public team page's history. */
export function fetchTeamPage(
  teamCode: string,
  signal?: AbortSignal,
): Promise<TeamPageHistory> {
  return postTeamCode(
    '/team-page',
    teamCode,
    'Could not load team page',
    signal,
  );
}

/** One ended night of the public team page. */
export function fetchTeamNight(
  teamCode: string,
  gameSessionId: number,
  signal?: AbortSignal,
): Promise<TeamNightDetail> {
  return postTeamCode(
    `/team-page/sessions/${gameSessionId}`,
    teamCode,
    'Could not load this night',
    signal,
  );
}

/** Every other team for the merge picker, mergeable or refused with a reason. */
export async function fetchMergeCandidates(
  teamId: number,
  signal?: AbortSignal,
): Promise<TeamMergeCandidatesPayload> {
  const response = await fetch(
    `${getBackendUrl()}/teams/${teamId}/merge-preview`,
    { credentials: 'include', signal },
  );
  if (!response.ok) {
    return throwApiError(response, 'Could not load the other teams');
  }
  return (await response.json()) as TeamMergeCandidatesPayload;
}

/** The confirm step's figures for merging two teams. */
export async function fetchMergePair(
  teamId: number,
  otherTeamId: number,
  signal?: AbortSignal,
): Promise<TeamMergePairPreview> {
  const response = await fetch(
    `${getBackendUrl()}/teams/${teamId}/merge-preview?otherTeamId=${otherTeamId}`,
    { credentials: 'include', signal },
  );
  if (!response.ok) {
    return throwApiError(response, 'Could not preview the merge');
  }
  return (await response.json()) as TeamMergePairPreview;
}

/** Merges the other team into this one; the reply names the team that was kept. */
export async function mergeTeams(
  teamId: number,
  request: TeamMergeRequest,
): Promise<TeamMergedPayload> {
  const response = await fetch(`${getBackendUrl()}/teams/${teamId}/merge`, {
    method: 'POST',
    credentials: 'include',
    headers: { ...CSRF_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) return throwApiError(response, 'Could not merge the teams');
  return (await response.json()) as TeamMergedPayload;
}

export async function fetchTeamCode(
  teamId: number,
  signal?: AbortSignal,
): Promise<TeamCodeView> {
  const response = await fetch(`${getBackendUrl()}/teams/${teamId}/code`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) {
    return throwApiError(response, 'Could not load team code');
  }
  return (await response.json()) as TeamCodeView;
}

/** The running sessions the team is banned from. */
export async function fetchTeamBans(
  teamId: number,
  signal?: AbortSignal,
): Promise<TeamBan[]> {
  const response = await fetch(`${getBackendUrl()}/teams/${teamId}/bans`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) return throwApiError(response, 'Could not load bans');
  return (await response.json()) as TeamBan[];
}

/** Lifts the team's ban from one session; the team rejoins on its own. */
export async function unbanTeam(
  teamId: number,
  gameSessionId: number,
): Promise<void> {
  const response = await fetch(
    `${getBackendUrl()}/teams/${teamId}/bans/${gameSessionId}`,
    { method: 'DELETE', credentials: 'include', headers: CSRF_HEADERS },
  );
  if (!response.ok) return throwApiError(response, 'Could not unban the team');
}
