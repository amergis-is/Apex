import React, { useEffect, useRef, useState } from 'react';
import { ApexLoader } from './ApexLoader';
import { relativeTime } from './playbookStatusFormat';
import {
  useCancelDesktopClone,
  useCancelDesktopTeamRequest,
  useDesktopCloneProgressByRepo,
  useDesktopOnboardingState,
  useDesktopWorkspaceUpdateStatus,
  useJoinDesktopTeams,
  usePickCloneParentDir,
  useResetDesktopOnboarding,
  useSkipDesktopOnboardingForAdmin,
  useStartBackgroundClone,
  useStartDesktopWorkspaceSetup,
  useUpdateDesktopWorkspaceNow,
} from '../hooks/useDesktopOnboarding';
import {
  getDesktopOnboardingBridge,
  type DesktopCloneProgressEvent,
  type DesktopOnboardingState,
  type DesktopOrgTeam,
  type DesktopWorkspaceUpdateStatus,
} from '../utils/desktopHomeChatBridge';
import styles from './DesktopOnboarding.module.css';

/** Git reports about once a second, so this is a real pause. */
const QUIET_AFTER_MS = 15_000;

type ProgressByRepo = Record<string, DesktopCloneProgressEvent>;

function repoPercent(
  state: DesktopOnboardingState,
  progress: ProgressByRepo,
  repoId: string,
): number {
  if (state.clones.some((clone) => clone.repoId === repoId)) return 100;
  return progress[repoId]?.percent ?? 0;
}

function overallPercent(state: DesktopOnboardingState, progress: ProgressByRepo): number {
  if (state.repos.length === 0) return 0;
  const total = state.repos.reduce((sum, repo) => sum + repoPercent(state, progress, repo.id), 0);
  return Math.floor(total / state.repos.length);
}

interface DesktopOnboardingGateProps {
  children: React.ReactNode;
  /** Sends a starter question to the chat when the user picks one. */
  onStartChat?: (message: string) => void;
}

/**
 * Full-screen setup for the desktop app: choose teams, wait for approval, and
 * watch one progress bar. Shows the main app after setup. Platform admins can
 * skip. Browsers never see this screen.
 */
export const DesktopOnboardingGate: React.FC<DesktopOnboardingGateProps> = ({
  children,
  onStartChat,
}) => {
  const bridge = getDesktopOnboardingBridge();
  const stateQuery = useDesktopOnboardingState();
  // True when this launch showed setup, so the ending screen appears only then.
  const [setupShown, setSetupShown] = useState(false);
  const step = stateQuery.data?.step;
  if (step && step !== 'complete' && !setupShown) setSetupShown(true);

  if (!bridge) return <>{children}</>;

  if (stateQuery.isLoading) {
    return (
      <div className={styles.welcomeShell} {...{ 'data-testid': 'desktop-onboarding-loading' }}>
        <ApexLoader size={80} />
      </div>
    );
  }

  // A failed refresh keeps the last good state on screen.
  if (!stateQuery.data) {
    return (
      <div className={styles.welcomeShell}>
        <div className={styles.welcomeCard} {...{ 'data-testid': 'desktop-onboarding-error-state' }}>
          <h1 className={styles.welcomeTitle}>Apex could not load setup</h1>
          <p className={styles.errorText} role="alert">
            {stateQuery.error?.message ?? 'Setup state is not available.'}
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => void stateQuery.refetch()}
              disabled={stateQuery.isFetching}
              {...{ 'data-testid': 'desktop-onboarding-retry-btn' }}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (stateQuery.data.step === 'complete') {
    if (!setupShown || stateQuery.data.skippedForAdmin) return <>{children}</>;
    return (
      <AllSetScreen
        state={stateQuery.data}
        onDone={(question) => {
          setSetupShown(false);
          if (question) onStartChat?.(question);
        }}
      />
    );
  }

  return <DesktopWelcomeScreen state={stateQuery.data} />;
};

const STARTER_QUESTIONS = [
  'What does my team work on?',
  'What can you help me do here?',
  'Where should I start?',
];

/** Ends setup: what the user joined, and what to do first. */
const AllSetScreen: React.FC<{
  state: DesktopOnboardingState;
  onDone: (question?: string) => void;
}> = ({ state, onDone }) => {
  const teams = state.teams.filter((team) => team.status === 'approved');
  const teamNames = teams.map((team) => team.name).join(' and ');
  const greetingName = state.user?.displayName ? `, ${state.user.displayName}` : '';

  return (
    <div className={styles.welcomeShell}>
      <div className={styles.welcomeCard} {...{ 'data-testid': 'desktop-onboarding-all-set' }}>
        <div className={styles.welcomeBrand}>
          <span className={styles.welcomeBadge}>Apex Desktop</span>
        </div>
        <h1 className={styles.welcomeTitle}>You are all set{greetingName}</h1>
        <p className={styles.welcomeSubtitle}>
          You joined {teamNames}. The AI chat can now answer questions about your team&apos;s work.
        </p>
        <div className={styles.optionList}>
          {teams.map((team) => (
            <div key={team.id} className={styles.teamRow}>
              <span className={styles.teamRowText}>
                <span className={styles.optionName}>{team.name}</span>
                {team.description && (
                  <span className={styles.teamDescription}>{team.description}</span>
                )}
              </span>
            </div>
          ))}
        </div>
        <h2 className={styles.starterTitle}>Try the AI chat</h2>
        <p className={styles.starterHint}>
          The chat is where you ask Apex for help. Click a question to send it, and watch Apex
          work on the answer.
        </p>
        <div className={styles.optionList}>
          {STARTER_QUESTIONS.map((question, index) => (
            <button
              key={question}
              type="button"
              className={styles.starterBtn}
              onClick={() => onDone(`I just joined ${teamNames}. ${question} Use plain language.`)}
              {...{ 'data-testid': `desktop-onboarding-starter-${index}` }}
            >
              <span>{question}</span>
              <span className={styles.starterAction}>Ask in chat →</span>
            </button>
          ))}
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={() => onDone()}
            {...{ 'data-testid': 'desktop-onboarding-go-home' }}
          >
            I will ask my own question
          </button>
        </div>
      </div>
    </div>
  );
};

const WELCOME_TEXT: Record<Exclude<DesktopOnboardingState['step'], 'complete'>, string> = {
  'sign-in': 'Apex is checking your sign-in.',
  'select-team': 'Choose one or more teams. An admin approves your request.',
  waiting: 'Your request is in. An admin needs to approve it, so this can take a while.',
  clone: 'Apex is setting up your workspace. This screen moves on when it is ready.',
};

const DesktopWelcomeScreen: React.FC<{ state: DesktopOnboardingState }> = ({ state }) => {
  const skipForAdminMutation = useSkipDesktopOnboardingForAdmin();
  const greetingName = state.user?.displayName ? `, ${state.user.displayName}` : '';

  return (
    <div className={styles.welcomeShell}>
      <div className={styles.welcomeCard} {...{ 'data-testid': 'desktop-onboarding' }}>
        <div className={styles.welcomeBrand}>
          <span className={styles.welcomeBadge}>Apex Desktop</span>
        </div>
        <h1 className={styles.welcomeTitle}>Welcome to Apex{greetingName}</h1>
        <p className={styles.welcomeSubtitle}>
          {state.step === 'complete' ? '' : WELCOME_TEXT[state.step]}
        </p>

        {state.step === 'select-team' && <TeamStep teams={state.teams} />}
        {state.step === 'waiting' && <WaitingStep teams={state.teams} />}
        {state.step === 'clone' && <SetupStep state={state} />}

        {state.isPlatformAdmin && (
          <div className={styles.welcomeAdminBar}>
            {skipForAdminMutation.isError && (
              <p className={styles.errorText} role="alert">
                {skipForAdminMutation.error.message}
              </p>
            )}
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

/** What a team includes. Closed by default, so most users never need it. */
const TeamDetails: React.FC<{ team: DesktopOrgTeam }> = ({ team }) => (
  <details
    className={styles.details}
    {...{ 'data-testid': `desktop-onboarding-team-details-${team.id}` }}
  >
    <summary>What does this team include?</summary>
    <p className={styles.detailsLabel}>Code repositories</p>
    <p className={styles.detailsHint}>
      Apex saves a copy on your computer so the AI can answer questions about them. You do not
      need to open them.
    </p>
    <ul className={styles.detailsList}>
      {team.repositoryNames.map((name) => (
        <li key={name}>{name}</li>
      ))}
    </ul>
    {team.rules && (
      <>
        <p className={styles.detailsLabel}>Team rules</p>
        <p className={styles.detailsRules}>{team.rules}</p>
      </>
    )}
  </details>
);

const TeamStep: React.FC<{ teams: DesktopOrgTeam[] }> = ({ teams }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const joinMutation = useJoinDesktopTeams();
  // A team can disappear from the list while this screen is open.
  const selected = selectedIds.filter((id) => teams.some((team) => team.id === id));

  const toggle = (teamId: string, checked: boolean): void => {
    setSelectedIds((previous) =>
      checked ? [...previous, teamId] : previous.filter((id) => id !== teamId),
    );
  };

  if (teams.length === 0) {
    return (
      <p className={styles.muted} {...{ 'data-testid': 'desktop-onboarding-no-teams' }}>
        No teams are ready yet. Ask an admin to add your team.
      </p>
    );
  }

  return (
    <div {...{ 'data-testid': 'desktop-onboarding-team-step' }}>
      {joinMutation.isError && (
        <p className={styles.errorText} role="alert">
          {joinMutation.error.message}
        </p>
      )}
      <div className={styles.optionList}>
        {teams.map((team) => (
          <div key={team.id} className={styles.teamCard}>
            <label className={styles.teamChoice}>
              <input
                type="checkbox"
                checked={selected.includes(team.id)}
                onChange={(event) => toggle(team.id, event.target.checked)}
                disabled={joinMutation.isPending}
                {...{ 'data-testid': `desktop-onboarding-team-${team.id}` }}
              />
              <span className={styles.teamRowText}>
                <span className={styles.optionName}>{team.name}</span>
                {team.description && (
                  <span className={styles.teamDescription}>{team.description}</span>
                )}
                {team.status === 'rejected' && (
                  <span className={styles.optionDescription}>Last request declined</span>
                )}
              </span>
            </label>
            <TeamDetails team={team} />
          </div>
        ))}
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.primaryBtn}
          onClick={() => joinMutation.mutate(selected)}
          disabled={selected.length === 0 || joinMutation.isPending}
          {...{ 'data-testid': 'desktop-onboarding-join-btn' }}
        >
          {joinMutation.isPending ? 'Sending…' : 'Request to join'}
        </button>
      </div>
    </div>
  );
};

/** Approval waits for a person, so this shows steps and not a loading spinner. */
const RequestSteps: React.FC = () => (
  <ol className={styles.steps} aria-label="Request progress">
    <li className={`${styles.stepItem} ${styles.stepDone}`}>
      <span className={styles.stepMarker} aria-hidden="true">✓</span>
      <span className={styles.teamRowText}>
        <span className={styles.optionName}>Request sent</span>
        <span className={styles.optionDescription}>Done. Apex told the admins.</span>
      </span>
    </li>
    <li className={`${styles.stepItem} ${styles.stepCurrent}`} aria-current="step">
      <span className={styles.stepMarker} aria-hidden="true" />
      <span className={styles.teamRowText}>
        <span className={styles.optionName}>Admin review</span>
        <span className={styles.optionDescription}>
          Waiting for an admin. The time depends on when they are available.
        </span>
      </span>
    </li>
    <li className={styles.stepItem}>
      <span className={styles.stepMarker} aria-hidden="true" />
      <span className={styles.teamRowText}>
        <span className={styles.optionName}>Workspace setup</span>
        <span className={styles.optionDescription}>Starts on its own after approval.</span>
      </span>
    </li>
  </ol>
);

const WaitingStep: React.FC<{ teams: DesktopOrgTeam[] }> = ({ teams }) => {
  const cancelMutation = useCancelDesktopTeamRequest();
  return (
    <div {...{ 'data-testid': 'desktop-onboarding-waiting-step' }}>
      {cancelMutation.isError && (
        <p className={styles.errorText} role="alert">
          {cancelMutation.error.message}
        </p>
      )}
      <RequestSteps />
      <p className={styles.detailsLabel}>Teams you asked to join</p>
      <div className={styles.optionList}>
        {teams
          .filter((team) => team.status === 'pending')
          .map((team) => (
            <div key={team.id} className={styles.teamRow}>
              <span className={styles.teamRowText}>
                <span className={styles.optionName}>{team.name}</span>
              </span>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => cancelMutation.mutate(team.id)}
                disabled={cancelMutation.isPending}
                aria-label={`Cancel request for ${team.name}`}
                {...{ 'data-testid': `desktop-onboarding-cancel-request-${team.id}` }}
              >
                Cancel request
              </button>
            </div>
          ))}
      </div>
      <p className={styles.waitingNote}>
        <strong>You do not need to wait here.</strong> You can close Apex and come back later. Your
        request stays open.
      </p>
    </div>
  );
};

/** Shows live download text. Says so when no new data arrives for a while. */
const DownloadDetail: React.FC<{ name: string; detail?: string }> = ({ name, detail }) => {
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(true), QUIET_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p className={styles.downloadDetail} {...{ 'data-testid': 'desktop-onboarding-download-detail' }}>
      {name}: {detail ?? 'Connecting…'}
      {quiet && ' (waiting for more data)'}
    </p>
  );
};

const SetupStep: React.FC<{ state: DesktopOnboardingState }> = ({ state }) => {
  const progress = useDesktopCloneProgressByRepo();
  const startCloneMutation = useStartBackgroundClone();
  const cancelCloneMutation = useCancelDesktopClone();
  const pickParentMutation = usePickCloneParentDir();
  const downloading = startCloneMutation.isPending || state.downloading;
  // A stopped or failed download keeps nothing, so its old percent does not count.
  const liveProgress = downloading ? progress : {};
  const percent = overallPercent(state, liveProgress);
  // "Try again" still holds the old stopped flag until the next read, so ask for both.
  const stopping =
    downloading && (cancelCloneMutation.isPending || (state.downloading && !!state.downloadStopped));
  const activeRepo = state.repos.find((repo) =>
    ['started', 'progress'].includes(progress[repo.id]?.type ?? ''),
  );
  const activeDetail = activeRepo && progress[activeRepo.id]?.detail;
  const errors = downloading
    ? []
    : state.repos.flatMap((repo) => {
        const event = progress[repo.id];
        return event?.type === 'failed' && event.error ? [event.error] : [];
      });

  // Start once for each set of files. "Try again" starts it by hand.
  const kickKey = state.repos.map((repo) => repo.id).join(',');
  const kickedRef = useRef<string | null>(null);
  const startCloneRef = useRef(startCloneMutation.mutate);
  useEffect(() => {
    startCloneRef.current = startCloneMutation.mutate;
  });
  useEffect(() => {
    if (kickedRef.current === kickKey) return;
    kickedRef.current = kickKey;
    if (!state.downloadStopped) startCloneRef.current();
  }, [kickKey, state.downloadStopped]);

  return (
    <div {...{ 'data-testid': 'desktop-onboarding-clone-step' }}>
      <div className={styles.cloneRowTop}>
        <span className={styles.repoName}>
          {stopping ? 'Stopping…' : downloading ? 'Setting up your workspace…' : 'Setup stopped'}
        </span>
        <span className={styles.cloneStatus}>{percent}%</span>
      </div>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label="Workspace setup"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        {...{ 'data-testid': 'desktop-onboarding-progress' }}
      >
        <div className={styles.progressFill} style={{ width: `${percent}%` }} />
      </div>
      {!downloading && state.downloadStopped && (
        <p className={styles.downloadDetail}>
          You stopped the download. Apex removed the unfinished files.
        </p>
      )}
      {downloading && !stopping && activeRepo && (
        <DownloadDetail
          key={`${activeRepo.id}:${activeDetail ?? ''}`}
          name={activeRepo.name}
          detail={activeDetail}
        />
      )}
      {errors.map((message) => (
        <p key={message} className={styles.setupError} role="alert">
          {message}
        </p>
      ))}
      <details className={styles.details} {...{ 'data-testid': 'desktop-onboarding-setup-details' }}>
        <summary>View details</summary>
        <p className={styles.detailsLabel}>Save folder</p>
        <p className={styles.parentPath}>{state.cloneParentDir}</p>
        <p className={styles.detailsLabel}>Code repositories</p>
        <ul className={styles.detailsList}>
          {state.repos.map((repo) => (
            <li key={repo.id}>
              {repo.name}: {repoPercent(state, liveProgress, repo.id)}%
            </li>
          ))}
        </ul>
      </details>
      <div className={styles.actions}>
        {downloading ? (
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={() => cancelCloneMutation.mutate()}
            disabled={stopping}
            {...{ 'data-testid': 'desktop-onboarding-cancel-clone-btn' }}
          >
            Stop
          </button>
        ) : (
          <>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => startCloneMutation.mutate()}
              {...{ 'data-testid': 'desktop-onboarding-retry-clone-btn' }}
            >
              Try again
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => pickParentMutation.mutate()}
              disabled={pickParentMutation.isPending}
              {...{ 'data-testid': 'desktop-onboarding-pick-parent-btn' }}
            >
              Change folder
            </button>
          </>
        )}
      </div>
    </div>
  );
};

interface DesktopOnboardingStatusProps {
  children?: React.ReactNode;
}

/**
 * Compact Workspace button for the desktop top bar. Its panel holds the teams,
 * the save folder, file status, and the admin setup button. Browsers never see
 * it because the desktop bridge is absent there.
 */
export const DesktopOnboardingStatus: React.FC<DesktopOnboardingStatusProps> = ({ children }) => {
  const bridge = getDesktopOnboardingBridge();
  const stateQuery = useDesktopOnboardingState();

  if (!bridge) return children ? <>{children}</> : null;

  return (
    <>
      {children}
      {stateQuery.data && <WorkspacePanel state={stateQuery.data} />}
      {!stateQuery.data && stateQuery.isError && (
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

const TEAM_STATUS_TEXT: Record<DesktopOrgTeam['status'], string> = {
  none: 'Not joined',
  pending: 'Waiting for approval',
  approved: 'Joined',
  rejected: 'Last request declined',
};

const WorkspacePanel: React.FC<{ state: DesktopOnboardingState }> = ({ state }) => {
  const [panelOpen, setPanelOpen] = useState(false);
  const progress = useDesktopCloneProgressByRepo();

  const startCloneMutation = useStartBackgroundClone();
  const cancelCloneMutation = useCancelDesktopClone();
  const joinMutation = useJoinDesktopTeams();
  const cancelRequestMutation = useCancelDesktopTeamRequest();
  const pickParentMutation = usePickCloneParentDir();
  const resetMutation = useResetDesktopOnboarding();
  const startSetupMutation = useStartDesktopWorkspaceSetup();
  const updateNowMutation = useUpdateDesktopWorkspaceNow();

  const updateStatusQuery = useDesktopWorkspaceUpdateStatus(panelOpen && !state.skippedForAdmin);
  const updateStatus = updateStatusQuery.data?.available ? updateStatusQuery.data : null;
  const downloading = startCloneMutation.isPending || state.downloading;
  const missingFiles = state.repos.some(
    (repo) => !state.clones.some((clone) => clone.repoId === repo.id),
  );
  const actionError =
    joinMutation.error ??
    cancelRequestMutation.error ??
    pickParentMutation.error ??
    startCloneMutation.error ??
    cancelCloneMutation.error ??
    updateNowMutation.error ??
    resetMutation.error;

  let pillLabel = 'Workspace';
  if (!state.skippedForAdmin && state.repos.length > 0) {
    if (downloading) pillLabel = `Saving files… ${overallPercent(state, progress)}%`;
    else pillLabel = missingFiles ? 'Files not saved' : 'Files saved';
  }
  const attention = !state.skippedForAdmin && missingFiles && !downloading;

  return (
    <div className={styles.root}>
      {panelOpen && (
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
              onClick={() => setPanelOpen(false)}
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
                code repositories are saved on this computer.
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
              {actionError && (
                <p className={styles.errorText} role="alert">
                  {actionError.message}
                </p>
              )}
              <p className={styles.sectionLabel}>Teams</p>
              <div className={styles.optionList}>
                {state.teams.map((team) => (
                  <div
                    key={team.id}
                    className={styles.teamRow}
                    {...{ 'data-testid': `desktop-workspace-team-${team.id}` }}
                  >
                    <span className={styles.teamRowText}>
                      <span className={styles.optionName}>{team.name}</span>
                      <span className={styles.optionDescription}>
                        {TEAM_STATUS_TEXT[team.status]}
                      </span>
                    </span>
                    {(team.status === 'none' || team.status === 'rejected') && (
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() => joinMutation.mutate([team.id])}
                        disabled={joinMutation.isPending}
                        aria-label={`Request to join ${team.name}`}
                        {...{ 'data-testid': `desktop-workspace-join-${team.id}` }}
                      >
                        Request to join
                      </button>
                    )}
                    {team.status === 'pending' && (
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => cancelRequestMutation.mutate(team.id)}
                        disabled={cancelRequestMutation.isPending}
                        aria-label={`Cancel request for ${team.name}`}
                        {...{ 'data-testid': `desktop-workspace-cancel-request-${team.id}` }}
                      >
                        Cancel request
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <p className={styles.sectionLabel}>Save folder</p>
              <div className={styles.parentRow}>
                <div className={styles.parentPath} {...{ 'data-testid': 'desktop-workspace-parent' }}>
                  {state.cloneParentDir}
                </div>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => pickParentMutation.mutate()}
                  disabled={downloading || pickParentMutation.isPending}
                  {...{ 'data-testid': 'desktop-workspace-pick-parent' }}
                >
                  Change folder
                </button>
              </div>

              <p className={styles.sectionLabel}>Code repositories</p>
              {updateStatus && (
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
              <div className={styles.optionList}>
                {state.repos.map((repo) => {
                  const record = state.clones.find((clone) => clone.repoId === repo.id);
                  const event = progress[repo.id];
                  const failed = !record && !downloading && event?.type === 'failed';
                  const updateMessage = updateStatus?.repos.find(
                    (entry) => entry.repoId === repo.id,
                  )?.message;
                  let statusText = 'Waiting';
                  if (record) statusText = 'Saved';
                  else if (failed) statusText = 'Failed';
                  else if (downloading && event) statusText = 'Saving…';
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
                          style={{
                            width: `${repoPercent(state, downloading ? progress : {}, repo.id)}%`,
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
                      {failed && event.error && (
                        <p className={styles.setupError} role="alert">
                          {event.error}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className={styles.actions}>
                {missingFiles && !downloading && (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => startCloneMutation.mutate()}
                    {...{ 'data-testid': 'desktop-workspace-save-btn' }}
                  >
                    Save files
                  </button>
                )}
                {downloading && (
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
                  onClick={() => resetMutation.mutate()}
                  disabled={downloading || resetMutation.isPending}
                  {...{ 'data-testid': 'desktop-workspace-reset-btn' }}
                >
                  Run setup again
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <button
        type="button"
        className={`${styles.pill} ${attention ? styles.pillAttention : ''}`}
        onClick={() => setPanelOpen((open) => !open)}
        aria-expanded={panelOpen}
        {...{ 'data-testid': 'desktop-workspace-button' }}
      >
        {downloading && <span className={styles.spinner} aria-hidden="true" />}
        {pillLabel}
      </button>
    </div>
  );
};
