import type { DesktopUser, OrgTeam } from '../../../shared/onboarding';

export interface OrgSnapshot {
  user: DesktopUser;
  /** Server-verified Super Admin status. */
  isPlatformAdmin: boolean;
  teams: OrgTeam[];
}

/** Source of the signed-in user, the teams, and the user's place in each team. */
export interface OrgDirectory {
  load(): Promise<OrgSnapshot>;
  requestToJoin(teamIds: string[]): Promise<OrgSnapshot>;
  cancelRequest(teamId: string): Promise<OrgSnapshot>;
}
