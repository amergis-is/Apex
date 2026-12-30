import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getDesktopOnboardingBridge,
  type DesktopCloneProgressEvent,
  type DesktopOnboardingState,
  type DesktopWorkspaceUpdateStatus,
} from '../utils/desktopHomeChatBridge';

const STATE_KEY = ['desktop-onboarding-state'] as const;
const UPDATE_STATUS_KEY = ['desktop-workspace-update-status'] as const;
const WORKSPACE_KEY = ['desktop-home-chat-workspace'] as const;

/** Fast enough to show an approval soon. Each read asks the Apex server during setup. */
const SETUP_REFRESH_MS = 5_000;
const DOWNLOAD_REFRESH_MS = 2_000;
/** After setup a read stays on this computer. It shows files that a team added. */
const IDLE_REFRESH_MS = 30_000;

/** Electron puts technical text before the message. Users only need the message. */
async function withPlainError<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
  }
}

function stateRefreshMs(state: DesktopOnboardingState | null | undefined): number | false {
  // Without a state the screen shows an error with a "Try again" button.
  if (!state) return false;
  if (state.downloading) return DOWNLOAD_REFRESH_MS;
  return state.step === 'complete' ? IDLE_REFRESH_MS : SETUP_REFRESH_MS;
}

export function useDesktopOnboardingState() {
  const bridge = getDesktopOnboardingBridge();
  return useQuery<DesktopOnboardingState | null>({
    queryKey: STATE_KEY,
    queryFn: async () => {
      if (!bridge?.getOnboardingState) return null;
      return withPlainError(bridge.getOnboardingState());
    },
    enabled: Boolean(bridge?.getOnboardingState),
    staleTime: 30_000,
    refetchInterval: (query) => stateRefreshMs(query.state.data),
  });
}

/** Last download event for each repository. */
export function useDesktopCloneProgressByRepo(): Record<string, DesktopCloneProgressEvent> {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<Record<string, DesktopCloneProgressEvent>>({});

  useEffect(() => {
    const bridge = getDesktopOnboardingBridge();
    if (!bridge?.subscribeCloneProgress) return undefined;
    return bridge.subscribeCloneProgress((event) => {
      const { repoId } = event;
      if (repoId) setProgress((previous) => ({ ...previous, [repoId]: event }));
      if (event.type !== 'progress') {
        void queryClient.invalidateQueries({ queryKey: STATE_KEY });
      }
    });
  }, [queryClient]);

  return progress;
}

function useOnboardingMutation<TInput = void>(
  mutationFn: (input: TInput) => Promise<DesktopOnboardingState>,
) {
  const queryClient = useQueryClient();
  return useMutation<DesktopOnboardingState, Error, TInput>({
    mutationFn: (input) => withPlainError(mutationFn(input)),
    // A slower background read must not replace the newer result.
    onMutate: () => queryClient.cancelQueries({ queryKey: STATE_KEY }),
    onSuccess: (next) => {
      queryClient.setQueryData(STATE_KEY, next);
      void queryClient.invalidateQueries({ queryKey: WORKSPACE_KEY });
    },
  });
}

export function useJoinDesktopTeams() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation<string[]>(async (teamIds) => {
    if (!bridge?.joinTeams) throw new Error('Update Apex Desktop to join a team');
    return bridge.joinTeams(teamIds);
  });
}

export function useCancelDesktopTeamRequest() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation<string>(async (teamId) => {
    if (!bridge?.cancelTeamRequest) throw new Error('Update Apex Desktop to cancel a request');
    return bridge.cancelTeamRequest(teamId);
  });
}

export function useCancelDesktopClone() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.cancelClone) throw new Error('Desktop save is not available');
    return bridge.cancelClone();
  });
}

export function usePickCloneParentDir() {
  const queryClient = useQueryClient();
  const bridge = getDesktopOnboardingBridge();
  return useMutation<string | null, Error, void>({
    mutationFn: async () => {
      if (!bridge?.pickCloneParentDir) throw new Error('Folder picker is not available');
      return withPlainError(bridge.pickCloneParentDir());
    },
    onSuccess: (next) => {
      if (next) {
        void queryClient.invalidateQueries({ queryKey: STATE_KEY });
      }
    },
  });
}

export function useResetDesktopOnboarding() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.resetOnboarding) throw new Error('Desktop reset is not available');
    return bridge.resetOnboarding();
  });
}

export function useStartDesktopWorkspaceSetup() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.startWorkspaceSetup) throw new Error('Workspace setup is not available');
    return bridge.startWorkspaceSetup();
  });
}

export function useSkipDesktopOnboardingForAdmin() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.skipForAdmin) throw new Error('Admin skip is not available');
    return bridge.skipForAdmin();
  });
}

/** Reads the update status while the Workspace panel is open. */
export function useDesktopWorkspaceUpdateStatus(enabled: boolean) {
  const bridge = getDesktopOnboardingBridge();
  return useQuery<DesktopWorkspaceUpdateStatus | null>({
    queryKey: UPDATE_STATUS_KEY,
    queryFn: async () => {
      if (!bridge?.getWorkspaceUpdateStatus) return null;
      return bridge.getWorkspaceUpdateStatus();
    },
    enabled: Boolean(enabled && bridge?.getWorkspaceUpdateStatus),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.updating ? 1_000 : 15_000),
  });
}

export function useUpdateDesktopWorkspaceNow() {
  const queryClient = useQueryClient();
  const bridge = getDesktopOnboardingBridge();
  return useMutation<DesktopWorkspaceUpdateStatus, Error, void>({
    mutationFn: async () => {
      if (!bridge?.updateWorkspaceNow) throw new Error('Updates are not available');
      return bridge.updateWorkspaceNow();
    },
    onSuccess: (next) => {
      queryClient.setQueryData(UPDATE_STATUS_KEY, next);
    },
  });
}

/**
 * Starts the background clone in the main process. The mutation stays
 * pending until the clone ends. Progress arrives through clone events.
 */
export function useStartBackgroundClone() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.startBackgroundClone) throw new Error('Desktop save is not available');
    return bridge.startBackgroundClone();
  });
}
