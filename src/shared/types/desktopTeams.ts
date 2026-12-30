/**
 * Shared shapes for desktop teams.
 * A Super Admin maps a team name to its repositories and rules. Desktop users
 * ask to join a team. After approval the desktop app downloads the
 * repositories through Apex, so users need no Azure DevOps membership.
 */

export interface DesktopTeamBundle {
  id: string;
  displayName: string;
  /** Plain-language text under the team name in the desktop app. */
  description: string;
  adoOrg: string;
  /** Default ADO project for repositories that do not name one. */
  adoProject: string;
  apexProject: string | null;
  /** `Repo`, or `Project/Repo` for a repository in another ADO project. */
  repositories: string[];
  /** Markdown rules that the local agent follows for this team. */
  rules: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DesktopTeamBundleInput {
  displayName: string;
  description?: string;
  adoOrg: string;
  adoProject: string;
  apexProject?: string | null;
  repositories: string[];
  rules?: string;
  enabled?: boolean;
}

export interface DesktopTeamBundlesResponse {
  bundles: DesktopTeamBundle[];
}

export type DesktopTeamMembershipStatus = 'pending' | 'approved' | 'rejected';

/** The signed-in user's relation to a team. `none` means no request exists. */
export type DesktopTeamJoinStatus = 'none' | DesktopTeamMembershipStatus;

export interface DesktopTeamRepository {
  id: string;
  name: string;
  projectName: string;
  remoteUrl: string;
}

export interface DesktopTeamMine {
  id: string;
  name: string;
  description: string;
  status: DesktopTeamJoinStatus;
  /** Shown in the optional details list, also before approval. */
  repositoryNames: string[];
  /** Empty until the user is approved. */
  repositories: DesktopTeamRepository[];
  /** Empty until the user is approved. */
  rules: string;
}

export interface DesktopTeamsMineResponse {
  user: { id: string; displayName: string; email: string };
  /** Server-verified: a Super Admin may skip setup and joins without approval. */
  isSuperAdmin: boolean;
  teams: DesktopTeamMine[];
}

export interface DesktopTeamJoinRequest {
  teamIds: string[];
}

export interface DesktopTeamMember {
  id: string;
  teamId: string;
  teamName: string;
  userId: string;
  displayName: string;
  email: string;
  status: DesktopTeamMembershipStatus;
  requestedAt: string;
}

export interface DesktopTeamMembersResponse {
  members: DesktopTeamMember[];
}

/** `credential` is null when the server has no Cursor key. */
export interface DesktopChatTokenResponse {
  credential: { token: string; expiresAt: string } | null;
}
