import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getDesktopOnboardingBridge,
  type DesktopCloneProgressEvent,
  type DesktopOnboardingState,
  type DesktopOrgTeam,
  type DesktopWorkspaceUpdateStatus,
} from '../utils/desktopHomeChatBridge';

const STATE_KEY = ['desktop-onboarding-state'] as const;
const TEAMS_KEY = ['desktop-onboarding-teams'] as const;
const UPDATE_STATUS_KEY = ['desktop-workspace-update-status'] as const;
const WORKSPACE_KEY = ['desktop-home-chat-workspace'] as const;

export function useDesktopOnboardingState() {
  const bridge = getDesktopOnboardingBridge();
  return useQuery<DesktopOnboardingState | null>({
    queryKey: STATE_KEY,
    queryFn: async () => {
      if (!bridge?.getOnboardingState) return null;
      return bridge.getOnboardingState();
    },
    enabled: Boolean(bridge?.getOnboardingState),
    staleTime: 30_000,
  });
}

export function useDesktopOnboardingTeams(enabled: boolean) {
  const bridge = getDesktopOnboardingBridge();
  return useQuery<DesktopOrgTeam[]>({
    queryKey: TEAMS_KEY,
    queryFn: async () => {
      if (!bridge?.listTeams) return [];
      return bridge.listTeams();
    },
    enabled: Boolean(enabled && bridge?.listTeams),
    staleTime: 60_000,
  });
}

export function useDesktopCloneProgress(): DesktopCloneProgressEvent | null {
  const [lastEvent, setLastEvent] = useState<DesktopCloneProgressEvent | null>(null);

  useEffect(() => {
    const bridge = getDesktopOnboardingBridge();
    if (!bridge?.subscribeCloneProgress) return undefined;
    return bridge.subscribeCloneProgress(setLastEvent);
  }, []);

  return lastEvent;
}

function useOnboardingMutation(mutationFn: () => Promise<DesktopOnboardingState>) {
  const queryClient = useQueryClient();
  return useMutation<DesktopOnboardingState, Error, void>({
    mutationFn,
    onSuccess: (next) => {
      queryClient.setQueryData(STATE_KEY, next);
    },
  });
}

export function useSignInDesktopOnboarding() {
  const bridge = getDesktopOnboardingBridge();
  return useOnboardingMutation(async () => {
    if (!bridge?.signInDemo) throw new Error('Desktop sign-in is not available');
    return bridge.signInDemo();
  });
}

export function useSelectDesktopTeam() {
  const queryClient = useQueryClient();
  const bridge = getDesktopOnboardingBridge();
  return useMutation<DesktopOnboardingState, Error, string>({
    mutationFn: async (teamId) => {
      if (!bridge?.selectTeam) throw new Error('Desktop team picker is not available');
      return bridge.selectTeam(teamId);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(STATE_KEY, next);
    },
  });
}

export function useCloneDesktopRepos() {
  const queryClient = useQueryClient();
  const bridge = getDesktopOnboardingBridge();
  return useMutation<DesktopOnboardingState, Error, void>({
    mutationFn: async () => {
      if (!bridge?.cloneSelectedRepos) throw new Error('Desktop save is not available');
      return bridge.cloneSelectedRepos();
    },
    onSuccess: (next) => {
      queryClient.setQueryData(STATE_KEY, next);
      void queryClient.invalidateQueries({ queryKey: WORKSPACE_KEY });
    },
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
      return bridge.pickCloneParentDir();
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
 * Kicks the background clone in the main process. The mutation stays
 * pending until the clone ends. Progress arrives through clone events.
 */
export function useStartBackgroundClone() {
  const queryClient = useQueryClient();
  const bridge = getDesktopOnboardingBridge();
  return useMutation<DesktopOnboardingState, Error, void>({
    mutationFn: async () => {
      if (!bridge?.startBackgroundClone) throw new Error('Desktop save is not available');
      return bridge.startBackgroundClone();
    },
    onSuccess: (next) => {
      queryClient.setQueryData(STATE_KEY, next);
      void queryClient.invalidateQueries({ queryKey: WORKSPACE_KEY });
    },
  });
}
