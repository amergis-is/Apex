import React from 'react';
import type {
  PlaybookDefinitionDetail,
  PlaybookGraph,
} from '../../shared/types/playbook';
import styles from './PlaybookConnectorDraftBanner.module.css';

/** Counts the retired `connector` steps that a draft graph still holds. */
export function countConnectorSteps(graph: PlaybookGraph): number {
  return graph.nodes.filter((node) => node.stepType === 'connector').length;
}

interface PlaybookConnectorDraftBannerProps {
  detail: PlaybookDefinitionDetail;
  'data-testid'?: string;
}

/**
 * Tells authors that a draft still holds connector steps. Those steps keep running, and Agent
 * steps now provide the same external access. Renders nothing when the draft has no connectors.
 */
export const PlaybookConnectorDraftBanner: React.FC<
  PlaybookConnectorDraftBannerProps
> = ({ detail, 'data-testid': testId = 'playbook-connector-draft-banner' }) => {
  const count = countConnectorSteps(detail.draft.graph);
  if (count === 0) return null;

  return (
    <section className={styles.banner} role="status" data-testid={testId}>
      <h2>External reads and writes are now built into Agent steps</h2>
      <p>
        This draft has {count} connector {count === 1 ? 'step' : 'steps'}.
        Connector steps still run, and published versions do not change. For new
        external access, add a cursor-agent step instead.
      </p>
    </section>
  );
};
