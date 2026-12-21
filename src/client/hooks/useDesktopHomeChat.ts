import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getDesktopHomeChatBridge,
  type DesktopCursorAuthStatus,
  type DesktopModelOption,
  type DesktopShellInfo,
  type DesktopWorkspaceState,
} from '../utils/desktopHomeChatBridge';

export function useDesktopShellInfo() {
  const bridge = getDesktopHomeChatBridge();
  return useQuery<DesktopShellInfo | null>({
    queryKey: ['desktop-shell-info'],
    queryFn: async () => {
      if (!bridge?.getInfo) return null;
      return bridge.getInfo();
    },
    enabled: Boolean(bridge?.getInfo),
    staleTime: Infinity,
  });
}

export function useDesktopModels(enabled: boolean) {
  const bridge = getDesktopHomeChatBridge();
  return useQuery<DesktopModelOption[]>({
    queryKey: ['desktop-home-chat-models'],
    queryFn: async () => {
      if (!bridge?.listHomeChatModels) return [];
      return bridge.listHomeChatModels();
    },
    enabled: enabled && Boolean(bridge?.listHomeChatModels),
    staleTime: 5 * 60_000,
  });
}

export function useDesktopWorkspace() {
  const bridge = getDesktopHomeChatBridge();
  return useQuery<DesktopWorkspaceState | null>({
    queryKey: ['desktop-home-chat-workspace'],
    queryFn: async () => {
      if (!bridge?.getHomeChatWorkspace) return null;
      return bridge.getHomeChatWorkspace();
    },
    enabled: Boolean(bridge?.getHomeChatWorkspace),
    staleTime: 60_000,
  });
}

export function usePickDesktopWorkspace() {
  const queryClient = useQueryClient();
  const bridge = getDesktopHomeChatBridge();
  return useMutation<DesktopWorkspaceState | null, Error, void>({
    mutationFn: async () => {
      if (!bridge?.pickHomeChatWorkspace) return null;
      return bridge.pickHomeChatWorkspace();
    },
    onSuccess: (next) => {
      if (next) {
        queryClient.setQueryData(['desktop-home-chat-workspace'], next);
      }
    },
  });
}

export function useDesktopCursorAuth() {
  const bridge = getDesktopHomeChatBridge();
  return useQuery<DesktopCursorAuthStatus | null>({
    queryKey: ['desktop-home-chat-cursor-auth'],
    queryFn: async () => {
      if (!bridge?.getHomeChatCursorAuth) return null;
      return bridge.getHomeChatCursorAuth();
    },
    enabled: Boolean(bridge?.getHomeChatCursorAuth),
    staleTime: 30_000,
  });
}

export function useSignInDesktopCursor() {
  const queryClient = useQueryClient();
  const bridge = getDesktopHomeChatBridge();
  return useMutation<DesktopCursorAuthStatus | null, Error, void>({
    mutationFn: async () => {
      if (!bridge?.signInHomeChatCursor) return null;
      return bridge.signInHomeChatCursor();
    },
    onSuccess: (next) => {
      if (next) {
        queryClient.setQueryData(['desktop-home-chat-cursor-auth'], next);
      }
    },
  });
}
