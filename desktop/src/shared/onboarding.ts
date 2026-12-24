export type DesktopAuthMode = 'demo' | 'sso';

export interface DesktopUser {
  id: string;
  displayName: string;
  email: string;
  orgName: string;
  authMode: DesktopAuthMode;
}

export interface OrgProject {
  id: string;
  name: string;
  description?: string;
}

/** A team the user belongs to. Picking a team picks its project and repos. */
export interface OrgTeam {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  description?: string;
}

/**
 * A team bundle the Super Admin configured in Apex (Platform Admin ->
 * Desktop Teams). Bundles narrow which ADO teams and repositories the
 * wizard shows. Fetched from GET /api/platform-admin/desktop-teams/mine.
 */
export interface OrgTeamBundle {
  id: string;
  displayName: string;
  adoOrg: string;
  adoProject: string;
  repositories: string[];
}

export interface OrgRepo {
  id: string;
  name: string;
  projectId: string;
  defaultBranch?: string;
  remoteUrl?: string;
}

export type OnboardingStep = 'sign-in' | 'select-team' | 'clone' | 'complete';

export type RepoCloneStatus = 'cloned' | 'existing' | 'demo';

export interface RepoCloneRecord {
  repoId: string;
  localPath: string;
  status: RepoCloneStatus;
}

export interface OnboardingState {
  step: OnboardingStep;
  user: DesktopUser | null;
  team: OrgTeam | null;
  repos: OrgRepo[];
  clones: RepoCloneRecord[];
  /** Effective parent folder. Clones live in `<cloneParentDir>/<project>/<repo>`. */
  cloneParentDir: string;
  /**
   * True when a platform admin signed in and chose to skip workspace setup.
   * Step reads `complete` so the app opens with no setup. The admin can
   * start workspace setup later from the Workspace panel.
   */
  skippedForAdmin: boolean;
  /** True when the signed-in web user is a platform (Super) admin. */
  isPlatformAdmin: boolean;
}

export interface RepoUpdateStatus {
  repoId: string;
  state: 'current' | 'updated' | 'paused' | 'failed';
  /** Plain text for the user. Set for `paused` and `failed`. */
  message?: string;
}

export interface WorkspaceUpdateStatus {
  /** False when there is nothing to update, for example in demo mode or during setup. */
  available: boolean;
  updating: boolean;
  /** True while new files wait for a chat reply to end. */
  waitingForChat: boolean;
  /** ISO time of the last check that had no failures. */
  lastUpdatedAt: string | null;
  repos: RepoUpdateStatus[];
}

export type CloneProgressEventType =
  | 'started'
  | 'progress'
  | 'cloned'
  | 'failed'
  | 'cancelled'
  | 'complete';

export interface CloneProgressEvent {
  type: CloneProgressEventType;
  repoId?: string;
  repoName?: string;
  percent?: number;
  localPath?: string;
  status?: RepoCloneStatus;
  error?: string;
}
