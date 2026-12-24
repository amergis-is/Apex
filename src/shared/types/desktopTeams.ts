/**
 * Shared shapes for desktop team bundles (Stage B).
 * A Super Admin maps a team display name to one ADO project and the
 * repositories that team needs. The desktop wizard only shows the
 * display name to end users.
 */

export interface DesktopTeamBundle {
  id: string;
  displayName: string;
  adoOrg: string;
  adoProject: string;
  apexProject: string | null;
  repositories: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DesktopTeamBundleInput {
  displayName: string;
  adoOrg: string;
  adoProject: string;
  apexProject?: string | null;
  repositories: string[];
  enabled?: boolean;
}

export interface DesktopTeamBundlesResponse {
  bundles: DesktopTeamBundle[];
}

/** Shape returned to signed-in desktop users. Only enabled bundles. */
export interface DesktopTeamBundleMine {
  id: string;
  displayName: string;
  adoOrg: string;
  adoProject: string;
  repositories: string[];
}

export interface DesktopTeamBundlesMineResponse {
  bundles: DesktopTeamBundleMine[];
  /** Server-verified: the desktop app skips workspace setup for admins. */
  isSuperAdmin: boolean;
}
