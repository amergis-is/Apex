import React, { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PlaybookSpotlightBanner } from './PlaybookSpotlightBanner';
import styles from './AgentHome.module.css';

export type HomeView = 'chat' | 'status';

interface AgentHomeProps {
  selectedProject: string;
  isActive?: boolean;
  onHomeViewChange?: (view: HomeView) => void;
  onRestoreThread?: (threadId: string) => void;
}

export const AgentHome: React.FC<AgentHomeProps> = ({
  selectedProject,
  isActive = true,
  onHomeViewChange,
  onRestoreThread,
}) => {
  const restoredProjectRef = useRef<string | null>(null);
  const restoredUrlThreadRef = useRef<string | null>(null);
  const onRestoreThreadRef = useRef(onRestoreThread);
  onRestoreThreadRef.current = onRestoreThread;
  const [searchParams] = useSearchParams();
  const threadFromUrl = searchParams.get('thread');

  useEffect(() => {
    if (!isActive) return;
    onHomeViewChange?.('chat');
  }, [isActive, onHomeViewChange, selectedProject]);

  useEffect(() => {
    if (!isActive) {
      restoredUrlThreadRef.current = null;
      return;
    }
    if (threadFromUrl) {
      if (
        restoredUrlThreadRef.current === threadFromUrl
        && restoredProjectRef.current === selectedProject
      ) {
        return;
      }
      restoredUrlThreadRef.current = threadFromUrl;
      restoredProjectRef.current = selectedProject;
      onRestoreThreadRef.current?.(threadFromUrl);
      return;
    }

    restoredUrlThreadRef.current = null;
    if (restoredProjectRef.current === selectedProject) return;
    restoredProjectRef.current = selectedProject;
    const storedThreadId = sessionStorage.getItem(`agentHomeThreadId:${selectedProject}`);
    if (storedThreadId) onRestoreThreadRef.current?.(storedThreadId);
  }, [isActive, selectedProject, threadFromUrl]);

  return (
    <main className={styles.dashboardPage} {...{ 'data-testid': 'agent-home-dashboard' }}>
      <div className={styles.tabStrip} role="tablist" aria-label="Home view">
        <button
          type="button"
          role="tab"
          aria-selected
          className={`${styles.tab} ${styles.activeTab}`}
          onClick={() => onHomeViewChange?.('chat')}
          {...{ 'data-testid': 'home-view-chat' }}
        >
          Chat
        </button>
      </div>
      <PlaybookSpotlightBanner {...{ 'data-testid': 'agent-home-playbook-spotlight' }} />
    </main>
  );
};
