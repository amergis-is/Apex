import React, { useState } from 'react';
import {
  useDesktopCursorAuth,
  useDesktopShellInfo,
  useDesktopWorkspace,
  usePickDesktopWorkspace,
  useSignInDesktopCursor,
} from '../hooks/useDesktopHomeChat';
import { DesktopBenchmarkPanel } from './DesktopBenchmarkPanel';
import styles from './DesktopLocalAgentBar.module.css';

export const DesktopLocalAgentBar: React.FC = () => {
  const { data: workspace } = useDesktopWorkspace();
  const pickWorkspace = usePickDesktopWorkspace();
  const { data: auth } = useDesktopCursorAuth();
  const signInCursor = useSignInDesktopCursor();
  const { data: shellInfo } = useDesktopShellInfo();
  const [benchmarkOpen, setBenchmarkOpen] = useState(false);
  const canBenchmark = shellInfo?.channel === 'dev' && Boolean(auth?.authenticated);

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
        {canBenchmark && (
          <button
            type="button"
            className={styles.benchmarkBtn}
            onClick={() => setBenchmarkOpen(true)}
            {...{ 'data-testid': 'desktop-benchmark-open-btn' }}
          >
            Benchmark
          </button>
        )}
        {auth?.authenticated ? (
          <span className={styles.authOk} {...{ 'data-testid': 'desktop-cursor-auth-ready' }}>
            Cursor ready ({auth.source === 'api-key' ? 'API key' : 'Signed in'})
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
      {benchmarkOpen && <DesktopBenchmarkPanel onClose={() => setBenchmarkOpen(false)} />}
    </div>
  );
};
