import type { DesktopUser, OrgProject, OrgRepo, OrgTeam } from '../../../shared/onboarding';

/** Source of "which teams does this person belong to, and what repos do they have". */
export interface OrgDirectory {
  /** Teams where the user is a member. Each team belongs to one project. */
  listMyTeams(user: DesktopUser): Promise<OrgTeam[]>;
  listRepos(project: OrgProject): Promise<OrgRepo[]>;
  close(): Promise<void>;
}
