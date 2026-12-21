import type { DesktopUser } from '../../../shared/onboarding';

export interface IdentityProvider {
  signIn(): Promise<DesktopUser>;
}

/**
 * Stand-in for SSO until Entra sign-in is set up for the desktop app.
 * Replace this class with an Entra provider that returns the same DesktopUser shape.
 */
export class DemoIdentityProvider implements IdentityProvider {
  async signIn(): Promise<DesktopUser> {
    return {
      id: 'demo-user',
      displayName: 'Demo User',
      email: 'demo.user@amergis.com',
      orgName: 'Amergis',
      authMode: 'demo',
    };
  }
}
