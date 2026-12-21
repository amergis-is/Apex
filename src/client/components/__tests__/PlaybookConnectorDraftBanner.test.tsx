import { render, screen } from '@testing-library/react';
import type { PlaybookDefinitionDetail } from '../../../shared/types/playbook';
import {
  countConnectorSteps,
  PlaybookConnectorDraftBanner,
} from '../PlaybookConnectorDraftBanner';

function detailWithNodes(
  nodes: Array<{ id: string; stepType: string }>
): PlaybookDefinitionDetail {
  return {
    definition: {
      id: 'def-1',
      name: 'Release checks',
      description: null,
      templateKey: null,
      templateVersion: null,
    },
    draft: {
      id: 'draft-1',
      definitionId: 'def-1',
      nextVersionNumber: 1,
      graph: { nodes, edges: [] },
      updatedAt: '2026-12-08T10:00:00.000Z',
    },
    versions: [],
    currentPublishedVersionId: null,
  } as unknown as PlaybookDefinitionDetail;
}

describe('countConnectorSteps', () => {
  it('counts only connector nodes', () => {
    expect(
      countConnectorSteps({
        nodes: [
          { id: 'a', stepType: 'connector' },
          { id: 'b', stepType: 'cursor-agent' },
          { id: 'c', stepType: 'connector' },
        ] as never,
        edges: [],
      })
    ).toBe(2);
  });
});

describe('PlaybookConnectorDraftBanner', () => {
  it('renders nothing when the draft has no connector steps', () => {
    const { container } = render(
      <PlaybookConnectorDraftBanner
        detail={detailWithNodes([{ id: 'a', stepType: 'cursor-agent' }])}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('announces the change and counts the connector steps in the draft', () => {
    render(
      <PlaybookConnectorDraftBanner
        detail={detailWithNodes([
          { id: 'a', stepType: 'connector' },
          { id: 'b', stepType: 'connector' },
        ])}
      />
    );

    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(
      'External reads and writes are now built into Agent steps'
    );
    expect(banner).toHaveTextContent('This draft has 2 connector steps.');
    expect(banner).toHaveTextContent('published versions do not change');
  });

  it('uses the singular form for one connector step', () => {
    render(
      <PlaybookConnectorDraftBanner
        detail={detailWithNodes([{ id: 'a', stepType: 'connector' }])}
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'This draft has 1 connector step.'
    );
  });
});
