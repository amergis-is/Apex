import React, { useEffect, useRef, useState } from 'react';
import { ApexLoader } from './ApexLoader';
import { relativeTime } from './playbookStatusFormat';
import {
  useCancelDesktopClone,
  useDesktopOnboardingState,
  useDesktopOnboardingTeams,
  useDesktopWorkspaceUpdateStatus,
  usePickCloneParentDir,
  useResetDesktopOnboarding,
  useSelectDesktopTeam,
  useSkipDesktopOnboardingForAdmin,
  useStartBackgroundClone,
  useStartDesktopWorkspaceSetup,
  useUpdateDesktopWorkspaceNow,
} from '../hooks/useDesktopOnboarding';
import {
  getDesktopOnboardingBridge,
  type DesktopCloneProgressEvent,
  type DesktopOnboardingState,
  type DesktopWorkspaceUpdateStatus,
} from '../utils/desktopHomeChatBridge';
import styles from './DesktopOnboarding.module.css';

interface DesktopOnboardingGateProps {
  children: React.ReactNode;
  isSuperAdmin?: boolean;
}

/**
 * Branded full-screen corporate welcome and automatic setup gate for the
 * desktop app. Renders until onboarding completes, then shows the main app.
 * Platform admins see a "Platform Admin — Skip setup" button to enter Home
 * right away or test onboarding. Browsers never see this gate.
 */
export const DesktopOnboardingGate: React.FC<DesktopOnboardingGateProps> = ({
  children,
  isSuperAdmin = false,
}) => {
  const bridge = getDesktopOnboardingBridge();
  const stateQuery = useDesktopOnboardingState();

  if (!bridge) return <>{children}</>;

  if (stateQuery.isLoading) {
    return (
      <div className={styles.welcomeShell} {...{ 'data-testid': 'desktop-onboarding-loading' }}>
        <ApexLoader size={80} />
      </div>
    );
  }

  if (stateQuery.isError || !stateQuery.data) {
    return (
      <div className={styles.welcomeShell}>
        <div className={styles.welcomeCard} {...{ 'data-testid': 'desktop-onboarding-error-state' }}>
          <h1 className={styles.welcomeTitle}>Apex could not load setup</h1>
          <p className={styles.errorText}>
            {stateQuery.error?.message ?? 'Setup state is not available.'}
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => void stateQuery.refetch()}
              {...{ 'data-testid': 'desktop-onboarding-retry-btn' }}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (stateQuery.data.step === 'complete') return <>{children}</>;

  return (
    <DesktopWelcomeScreen
      state={stateQuery.data}
      showAdminSkip={Boolean(stateQuery.data.isPlatformAdmin || isSuperAdmin)}
    />
  );
};

interface DesktopWelcomeScreenProps {
  state: DesktopOnboardingState;
  showAdminSkip: boolean;
}

const DesktopWelcomeScreen: React.FC<DesktopWelcomeScreenProps> = ({
  state,
  showAdminSkip,
}) => {
  const [progressByRepo, setProgressByRepo] = useState<
    Record<string, DesktopCloneProgressEvent>
  >({});

  const selectTeamMutation = useSelectDesktopTeam();
  const startCloneMutation = useStartBackgroundClone();
  const cancelCloneMutation = useCancelDesktopClone();
  const skipForAdminMutation = useSkipDesktopOnboardingForAdmin();
  const teamsQuery = useDesktopOnboardingTeams(state.step === 'select-team');
  const cloning = startCloneMutation.isPending;

  useEffect(() => {
    const bridge = getDesktopOnboardingBridge();
    if (!bridge?.subscribeCloneProgress) return undefined;
    return bridge.subscribeCloneProgress((event) => {
      if (event.repoId) {
        setProgressByRepo((previous) => ({ ...previous, [event.repoId as string]: event }));
      }
    });
  }, []);

  const kickKey =
    state.step === 'clone' && state.team
      ? `${state.team.id}|${state.repos.map((repo) => repo.id).join(',')}`
      : null;
  const kickedRef = useRef<string | null>(null);
  const startCloneRef = useRef(startCloneMutation.mutate);
  useEffect(() => {
    startCloneRef.current = startCloneMutation.mutate;
  });
  useEffect(() => {
    if (!kickKey || kickedRef.current === kickKey) return;
    kickedRef.current = kickKey;
    startCloneRef.current();
  }, [kickKey]);

  const greetingName = state.user?.displayName ? `, ${state.user.displayName}` : '';

  return (
    <div className={styles.welcomeShell}>
      <div className={styles.welcomeCard} {...{ 'data-testid': 'desktop-onboarding' }}>
        <div className={styles.welcomeBrand}>
          <span className={styles.welcomeBadge}>Apex Desktop</span>
        </div>
        <h1 className={styles.welcomeTitle}>Welcome to Apex{greetingName}</h1>
        <p className={styles.welcomeSubtitle}>
          {state.step === 'select-team'
            ? 'Choose your team so Apex can prepare your workspace automatically.'
            : 'Apex is setting up your workspace on this computer. Home will open automatically when ready.'}
        </p>

        {state.step === 'select-team' && (
          <div {...{ 'data-testid': 'desktop-onboarding-team-step' }}>
            {teamsQuery.isError && (
              <p className={styles.errorText} role="alert">
                {teamsQuery.error.message}
              </p>
            )}
            {selectTeamMutation.isError && (
              <p className={styles.errorText} role="alert">
                {selectTeamMutation.error.message}
              </p>
            )}
            {teamsQuery.isLoading ? (
              <p className={styles.muted}>Loading your teams…</p>
            ) : (
              <div className={styles.optionList} {...{ 'data-testid': 'desktop-onboarding-teams' }}>
                {teamsQuery.data?.map((team) => (
                  <button
                    key={team.id}
                    type="button"
                    className={styles.optionBtn}
                    onClick={() => selectTeamMutation.mutate(team.id)}
                    disabled={selectTeamMutation.isPending}
                    {...{ 'data-testid': `desktop-onboarding-team-${team.id}` }}
                  >
                    <span className={styles.optionName}>{team.name}</span>
                    <span className={styles.optionDescription}>{team.projectName}</span>
                    {team.description && (
                      <span className={styles.optionDescription}>{team.description}</span>
                    )}
                  </button>
                ))}
                {teamsQuery.data?.length === 0 && (
                  <p className={styles.muted}>
                    No teams are assigned to this account yet. Ask an admin for help.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {state.step === 'clone' && (
          <div {...{ 'data-testid': 'desktop-onboarding-clone-step' }}>
            <div className={styles.optionList}>
              {state.repos.map((repo) => {
                const record = state.clones.find((clone) => clone.repoId === repo.id);
                const progress = progressByRepo[repo.id];
                const percent = record ? 100 : progress?.percent ?? 0;
                const statusText = record
                  ? 'Ready'
                  : progress?.type === 'failed'
                    ? 'Failed'
                    : cloning
                      ? 'Preparing…'
                      : 'Waiting';
                return (
                  <div
                    key={repo.id}
                    className={styles.cloneRow}
                    {...{ 'data-testid': `desktop-onboarding-clone-repo-${repo.id}` }}
                  >
                    <div className={styles.cloneRowTop}>
                      <span className={styles.repoName}>{repo.name}</span>
                      <span className={styles.cloneStatus}>{statusText}</span>
                    </div>
                    <div className={styles.progressTrack}>
                      <div
                        className={styles.progressFill}
                        style={{ width: `${percent}%` }}
                        {...{ 'data-testid': `desktop-onboarding-clone-progress-${repo.id}` }}
                      />
                    </div>
                    {!record && progress?.type === 'failed' && progress.error && (
                      <div className={styles.errorText} style={{ marginTop: 8, marginBottom: 0 }}>
                        {progress.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className={styles.actions}>
              {!cloning && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => startCloneMutation.mutate()}
                  disabled={state.repos.length === 0}
                  {...{ 'data-testid': 'desktop-onboarding-retry-clone-btn' }}
                >
                  Try again
                </button>
              )}
              {cloning && (
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => cancelCloneMutation.mutate()}
                  disabled={cancelCloneMutation.isPending}
                  {...{ 'data-testid': 'desktop-onboarding-cancel-clone-btn' }}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {showAdminSkip && (
          <div className={styles.welcomeAdminBar}>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => skipForAdminMutation.mutate()}
              disabled={skipForAdminMutation.isPending}
              {...{ 'data-testid': 'desktop-onboarding-admin-skip-btn' }}
            >
              {skipForAdminMutation.isPending ? 'Opening Home…' : 'Platform Admin — Skip setup'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface DesktopOnboardingStatusProps {
  children?: React.ReactNode;
}

/**
 * Zero-touch first run for the desktop app. Renders a compact Workspace
 * button in the top bar that carries save status. Its dropdown panel
 * holds the team choice, the save folder, per-file progress, and the
 * admin setup button. Clones start in the background on their own.
 * Browsers never see this because the desktop bridge is absent there.
 */
export const DesktopOnboardingStatus: React.FC<DesktopOnboardingStatusProps> = ({ children }) => {
  const bridge = getDesktopOnboardingBridge();
  const stateQuery = useDesktopOnboardingState();

  if (!bridge) return children ? <>{children}</> : null;

  return (
    <>
      {children}
      {stateQuery.data && <WorkspacePanel state={stateQuery.data} />}
      {stateQuery.isError && (
        <div className={styles.root}>
          <button
            type="button"
            className={styles.pill}
            onClick={() => void stateQuery.refetch()}
            {...{ 'data-testid': 'desktop-workspace-state-retry' }}
          >
            Workspace unavailable — Try again
          </button>
        </div>
      )}
    </>
  );
};

function updateStatusText(status: DesktopWorkspaceUpdateStatus, now: Date): string {
  if (status.updating) {
    return status.waitingForChat ? 'Waiting for the chat reply to end…' : 'Updating…';
  }
  if (!status.lastUpdatedAt) return 'Not updated yet';
  return `Updated ${relativeTime(status.lastUpdatedAt, now)}`;
}

interface WorkspacePanelProps {
  state: DesktopOnboardingState;
}

const WorkspacePanel: React.FC<WorkspacePanelProps> = ({ state }) => {
  const [panelOpen, setPanelOpen] = useState(false);
  const [dismissedChoice, setDismissedChoice] = useState(false);
  const [progressByRepo, setProgressByRepo] = useState<
    Record<string, DesktopCloneProgressEvent>
  >({});
  const [lastProgressEvent, setLastProgressEvent] = useState<DesktopCloneProgressEvent | null>(
    null,
  );

  const stateQuery = useDesktopOnboardingState();
  const startCloneMutation = useStartBackgroundClone();
  const cancelCloneMutation = useCancelDesktopClone();
  const selectTeamMutation = useSelectDesktopTeam();
  const pickParentMutation = usePickCloneParentDir();
  const resetMutation = useResetDesktopOnboarding();
  const startSetupMutation = useStartDesktopWorkspaceSetup();
  const updateNowMutation = useUpdateDesktopWorkspaceNow();

  const needsChoice = state.step === 'select-team' && !state.skippedForAdmin;
  // The panel opens on its own while a team choice is pending, unless the
  // user dismissed it this session. The pill can always reopen it.
  const panelVisible = panelOpen || (needsChoice && !dismissedChoice);
  const teamsQuery = useDesktopOnboardingTeams(panelVisible || needsChoice);
  const updateStatusQuery = useDesktopWorkspaceUpdateStatus(
    panelVisible && state.step === 'complete' && !state.skippedForAdmin,
  );
  const updateStatus = updateStatusQuery.data?.available ? updateStatusQuery.data : null;
  const cloning = startCloneMutation.isPending;

  useEffect(() => {
    const bridge = getDesktopOnboardingBridge();
    if (!bridge?.subscribeCloneProgress) return undefined;
    return bridge.subscribeCloneProgress((event) => {
      setLastProgressEvent(event);
      if (event.repoId) {
        setProgressByRepo((previous) => ({ ...previous, [event.repoId as string]: event }));
      }
    });
  }, []);

  // Start the background clone once per team and repo set. A manual
  // retry bypasses this guard by calling the mutation directly.
  const kickKey =
    state.step === 'clone' && state.team
      ? `${state.team.id}|${state.repos.map((repo) => repo.id).join(',')}`
      : null;
  const kickedRef = useRef<string | null>(null);
  const startCloneRef = useRef(startCloneMutation.mutate);
  useEffect(() => {
    startCloneRef.current = startCloneMutation.mutate;
  });
  useEffect(() => {
    if (!kickKey || kickedRef.current === kickKey) return;
    kickedRef.current = kickKey;
    startCloneRef.current();
  }, [kickKey]);

  const closePanel = (): void => {
    setPanelOpen(false);
    if (needsChoice) setDismissedChoice(true);
  };

  const handleReset = (): void => {
    void resetMutation
      .mutateAsync()
      .then(() => stateQuery.refetch())
      .catch(() => undefined);
  };

  let pillLabel = 'Workspace';
  if (state.skippedForAdmin) {
    pillLabel = 'Workspace';
  } else if (needsChoice) {
    pillLabel = 'Choose team files';
  } else if (state.step === 'clone') {
    if (cloning) {
      pillLabel =
        lastProgressEvent?.percent != null
          ? `Saving files… ${lastProgressEvent.percent}%`
          : 'Saving files…';
    } else if (lastProgressEvent?.type === 'failed') {
      pillLabel = 'Save failed';
    } else if (lastProgressEvent?.type === 'cancelled') {
      pillLabel = 'Save stopped';
    } else {
      pillLabel = 'Files not saved';
    }
  } else if (state.step === 'complete' && state.clones.length > 0) {
    pillLabel = 'Files saved';
  }

  const attention = needsChoice || (state.step === 'clone' && !cloning);

  return (
    <div className={styles.root}>
      {panelVisible && (
        <section
          className={styles.panel}
          aria-label="Workspace"
          {...{ 'data-testid': 'desktop-workspace-panel' }}
        >
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Workspace</h2>
            <button
              type="button"
              className={styles.closeBtn}
              onClick={closePanel}
              aria-label="Close workspace panel"
              {...{ 'data-testid': 'desktop-workspace-close' }}
            >
              ×
            </button>
          </div>

          {state.skippedForAdmin ? (
            <div>
              <p className={styles.muted}>
                You are signed in as a platform admin. Apex skipped workspace setup, so no
                project files are saved on this computer.
              </p>
              {startSetupMutation.isError && (
                <p className={styles.errorText} role="alert">
                  {startSetupMutation.error.message}
                </p>
              )}
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => startSetupMutation.mutate()}
                disabled={startSetupMutation.isPending}
                {...{ 'data-testid': 'desktop-workspace-admin-setup' }}
              >
                {startSetupMutation.isPending ? 'Setting up…' : 'Set up my workspace'}
              </button>
            </div>
          ) : (
            <>
              <p className={styles.sectionLabel}>Team</p>
              {teamsQuery.isError && (
                <>
                  <p className={styles.errorText} role="alert">
                    {teamsQuery.error.message}
                  </p>
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => {
                      void teamsQuery.refetch();
                      void stateQuery.refetch();
                    }}
                    {...{ 'data-testid': 'desktop-workspace-teams-retry' }}
                  >
                    Try again
                  </button>
                </>
              )}
              {selectTeamMutation.isError && (
                <p className={styles.errorText} role="alert">
                  {selectTeamMutation.error.message}
                </p>
              )}
              {teamsQuery.isLoading ? (
                <p className={styles.muted}>Loading your teams…</p>
              ) : (
                <div className={styles.optionList}>
                  {teamsQuery.data?.map((team) => {
                    const current = state.team?.id === team.id;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        className={styles.optionBtn}
                        onClick={() => selectTeamMutation.mutate(team.id)}
                        disabled={current || cloning || selectTeamMutation.isPending}
                        aria-current={current || undefined}
                        {...{ 'data-testid': `desktop-workspace-team-${team.id}` }}
                      >
                        <span className={styles.optionName}>
                          {team.name}
                          {current && <span className={styles.currentBadge}>Current</span>}
                        </span>
                        <span className={styles.optionDescription}>{team.projectName}</span>
                        {team.description && (
                          <span className={styles.optionDescription}>{team.description}</span>
                        )}
                      </button>
                    );
                  })}
                  {teamsQuery.data?.length === 0 && (
                    <p className={styles.muted}>
                      No team files are configured for this account. Ask an admin for help.
                    </p>
                  )}
                </div>
              )}

              <p className={styles.sectionLabel}>Save folder</p>
              <div className={styles.parentRow}>
                <div className={styles.parentPath} {...{ 'data-testid': 'desktop-workspace-parent' }}>
                  {state.cloneParentDir}
                </div>
                {state.step !== 'complete' && (
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => pickParentMutation.mutate()}
                    disabled={cloning || pickParentMutation.isPending}
                    {...{ 'data-testid': 'desktop-workspace-pick-parent' }}
                  >
                    Change folder
                  </button>
                )}
              </div>
              {state.step === 'complete' && (
                <p className={styles.muted}>Start over to change the folder.</p>
              )}

              {state.repos.length > 0 && (
                <>
                  <p className={styles.sectionLabel}>Project files</p>
                  {state.step === 'complete' && updateStatus && (
                    <div className={styles.updateRow}>
                      <span
                        className={styles.updateText}
                        role="status"
                        {...{ 'data-testid': 'desktop-workspace-update-status' }}
                      >
                        {updateStatusText(updateStatus, new Date(updateStatusQuery.dataUpdatedAt))}
                      </span>
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() => updateNowMutation.mutate()}
                        disabled={updateStatus.updating || updateNowMutation.isPending}
                        {...{ 'data-testid': 'desktop-workspace-update-now' }}
                      >
                        Update now
                      </button>
                    </div>
                  )}
                  {updateNowMutation.isError && (
                    <p className={styles.errorText} role="alert">
                      {updateNowMutation.error.message}
                    </p>
                  )}
                  <div className={styles.optionList}>
                    {state.repos.map((repo) => {
                      const record = state.clones.find((clone) => clone.repoId === repo.id);
                      const progress = progressByRepo[repo.id];
                      const percent = record ? 100 : progress?.percent ?? 0;
                      const updateMessage = updateStatus?.repos.find(
                        (entry) => entry.repoId === repo.id,
                      )?.message;
                      const statusText = record
                        ? 'Saved'
                        : progress?.type === 'failed'
                          ? 'Failed'
                          : cloning && progress
                            ? 'Saving…'
                            : 'Waiting';
                      return (
                        <div
                          key={repo.id}
                          className={styles.cloneRow}
                          {...{ 'data-testid': `desktop-workspace-repo-${repo.id}` }}
                        >
                          <div className={styles.cloneRowTop}>
                            <span className={styles.repoName}>{repo.name}</span>
                            <span className={styles.cloneStatus}>{statusText}</span>
                          </div>
                          <div className={styles.progressTrack}>
                            <div
                              className={styles.progressFill}
                              style={{ width: `${percent}%` }}
                              {...{
                                'data-testid': `desktop-workspace-repo-progress-${repo.id}`,
                              }}
                            />
                          </div>
                          {record && <div className={styles.clonePath}>{record.localPath}</div>}
                          {record && updateMessage && (
                            <div
                              className={styles.updateMessage}
                              {...{ 'data-testid': `desktop-workspace-repo-update-${repo.id}` }}
                            >
                              {updateMessage}
                            </div>
                          )}
                          {!record && progress?.type === 'failed' && progress.error && (
                            <div className={styles.errorText} style={{ marginTop: 8, marginBottom: 0 }}>
                              {progress.error}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {startCloneMutation.isError && (
                <p className={styles.errorText} role="alert">
                  {startCloneMutation.error.message}
                </p>
              )}
              {cancelCloneMutation.isError && (
                <p className={styles.errorText} role="alert">
                  {cancelCloneMutation.error.message}
                </p>
              )}
              <div className={styles.actions}>
                {state.step === 'clone' && !cloning && (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => startCloneMutation.mutate()}
                    disabled={state.repos.length === 0}
                    {...{ 'data-testid': 'desktop-workspace-save-btn' }}
                  >
                    {state.clones.length > 0 ? 'Try again' : 'Save files'}
                  </button>
                )}
                {cloning && (
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => cancelCloneMutation.mutate()}
                    disabled={cancelCloneMutation.isPending}
                    {...{ 'data-testid': 'desktop-workspace-cancel-btn' }}
                  >
                    Cancel save
                  </button>
                )}
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={handleReset}
                  disabled={cloning || resetMutation.isPending}
                  {...{ 'data-testid': 'desktop-workspace-reset-btn' }}
                >
                  Start over
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <button
        type="button"
        className={`${styles.pill} ${attention ? styles.pillAttention : ''}`}
        onClick={() => (panelVisible ? closePanel() : setPanelOpen(true))}
        aria-expanded={panelVisible}
        {...{ 'data-testid': 'desktop-workspace-button' }}
      >
        {cloning && <span className={styles.spinner} aria-hidden="true" />}
        {pillLabel}
      </button>
    </div>
  );
};
