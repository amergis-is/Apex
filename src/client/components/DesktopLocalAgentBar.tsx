import React from 'react';
import {
  useDesktopCursorAuth,
  useDesktopWorkspace,
  usePickDesktopWorkspace,
  useSignInDesktopCursor,
} from '../hooks/useDesktopHomeChat';
import { DesktopOnboardingStatus } from './DesktopOnboarding';
import styles from './DesktopLocalAgentBar.module.css';

export const DesktopLocalAgentBar: React.FC = () => {
  const { data: workspace } = useDesktopWorkspace();
  const pickWorkspace = usePickDesktopWorkspace();
  const { data: auth } = useDesktopCursorAuth();
  const signInCursor = useSignInDesktopCursor();

  const folderLabel = workspace
    ? workspace.isDefaultScratch
      ? 'Scratch workspace (click to choose local repo)'
      : workspace.workspaceDir
    : 'Loading workspace…';

  return (
    <div className={styles.bar} {...{ 'data-testid': 'desktop-local-agent-bar' }}>
      <div className={styles.left}>
        <span className={styles.badge}>Local Agent</span>
        <button
          type="button"
          className={styles.workspaceBtn}
          onClick={() => pickWorkspace.mutate()}
          disabled={pickWorkspace.isPending}
          title={workspace?.workspaceDir ?? 'Select local repository folder'}
          {...{ 'data-testid': 'desktop-pick-workspace-btn' }}
        >
          <span className={styles.workspacePath}>{folderLabel}</span>
        </button>
      </div>
      <div className={styles.right}>
        <DesktopOnboardingStatus />
        {auth?.authenticated ? (
          <span className={styles.authOk} {...{ 'data-testid': 'desktop-cursor-auth-ready' }}>
            {auth.source === 'apex'
              ? 'Chat ready'
              : `Cursor ready (${auth.source === 'api-key' ? 'API key' : 'Signed in'})`}
          </span>
        ) : auth?.source === 'apex' ? (
          <span
            className={styles.authWarn}
            title="Send a message to see why."
            {...{ 'data-testid': 'desktop-chat-not-ready' }}
          >
            Chat is not ready
          </span>
        ) : (
          <button
            type="button"
            className={styles.signInBtn}
            onClick={() => signInCursor.mutate()}
            disabled={signInCursor.isPending}
            {...{ 'data-testid': 'desktop-cursor-signin-btn' }}
          >
            {signInCursor.isPending ? 'Signing in…' : 'Sign in to Cursor'}
          </button>
        )}
      </div>
    </div>
  );
};
