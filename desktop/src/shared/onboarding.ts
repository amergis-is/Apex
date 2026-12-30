export type DesktopAuthMode = 'demo' | 'sso';

export interface DesktopUser {
  id: string;
  displayName: string;
  email: string;
  orgName: string;
  authMode: DesktopAuthMode;
}

export interface OrgRepo {
  id: string;
  name: string;
  projectName: string;
  defaultBranch?: string;
  remoteUrl?: string;
}

/** The user's place in a team. `none` means the user has not asked to join. */
export type TeamJoinStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** A team that a Super Admin set up in Apex (Platform Admin -> Desktop Teams). */
export interface OrgTeam {
  id: string;
  name: string;
  status: TeamJoinStatus;
  /** Shown in the optional details list, also before approval. */
  repositoryNames: string[];
  /** Empty until the user is approved. */
  repos: OrgRepo[];
  /** Plain-language text that says who the team is for. Can be empty. */
  description: string;
  /** Markdown rules for the local agent. Empty until the user is approved. */
  rules: string;
}

export type OnboardingStep = 'sign-in' | 'select-team' | 'waiting' | 'clone' | 'complete';

export type RepoCloneStatus = 'cloned' | 'existing' | 'demo';

export interface RepoCloneRecord {
  repoId: string;
  localPath: string;
  status: RepoCloneStatus;
}

export interface OnboardingState {
  step: OnboardingStep;
  user: DesktopUser | null;
  /** Every enabled team, with the user's status in each one. */
  teams: OrgTeam[];
  /** Repositories of the approved teams, without duplicates. */
  repos: OrgRepo[];
  clones: RepoCloneRecord[];
  /** Effective parent folder. Clones live in `<cloneParentDir>/<project>/<repo>`. */
  cloneParentDir: string;
  /** True while files download, also after the first setup. */
  downloading: boolean;
  /**
   * True when a platform admin signed in and chose to skip workspace setup.
   * Step reads `complete` so the app opens with no setup. The admin can
   * start workspace setup later from the Workspace panel.
   */
  skippedForAdmin: boolean;
  /** True after the user pressed Stop, until a download starts again. */
  downloadStopped?: boolean;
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
  /** What the download does now, for example the size and speed. */
  detail?: string;
  localPath?: string;
  status?: RepoCloneStatus;
  error?: string;
}
