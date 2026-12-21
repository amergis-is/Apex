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

export interface OrgRepo {
  id: string;
  name: string;
  projectId: string;
  defaultBranch?: string;
  remoteUrl?: string;
}

export type OnboardingStep = 'sign-in' | 'select-project' | 'select-repos' | 'complete';

export interface OnboardingState {
  step: OnboardingStep;
  user: DesktopUser | null;
  project: OrgProject | null;
  repos: OrgRepo[];
}
