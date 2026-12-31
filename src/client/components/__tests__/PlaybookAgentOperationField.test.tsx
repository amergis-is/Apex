import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlaybookStepInspector } from '../PlaybookStepInspector';

jest.mock('../../hooks/useProjectSkillConfig', () => ({ useAvailableModels: () => ({ data: [], isPending: false }) }));
jest.mock('../../hooks/usePlaybookCanvas', () => ({
  ...jest.requireActual('../../hooks/usePlaybookCanvas'),
  usePlaybookSkills: () => ({ data: { skills: [] }, isPending: false }),
  usePlaybookAssignees: () => ({ data: { assignees: [] }, isPending: false }),
}));

const onChange = jest.fn();
function Inspector({ stepType = 'cursor-agent', initial = {} }: { stepType?: string; initial?: Record<string, unknown> }) {
  const [config, setConfig] = useState<Record<string, unknown>>({ prompt: 'Review.', ...initial });
  const node = { id: 'review', stepType, config };
  return (
    <PlaybookStepInspector project="Apex" node={node} paletteItem={undefined} otherNodeIds={[]}
      priorNodeIds={[]} allNodes={[node]} paletteItems={[]} canAuthor
      onChange={(next: Record<string, unknown>) => { onChange(next); setConfig(next); }}
      onDelete={jest.fn()} onClose={jest.fn()} />
  );
}
const last = () => onChange.mock.calls[onChange.mock.calls.length - 1][0];

beforeEach(() => { onChange.mockClear(); });

it('adds and removes the action of an agent step', () => {
  render(<Inspector />);
  const toggle = screen.getByTestId('playbook-inspector-field-connectorOperation');
  expect(screen.queryByTestId('playbook-inspector-field-integration')).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(last().connectorOperation).toMatchObject({ integration: expect.any(String), operation: expect.any(String) });
  expect(screen.getByTestId('playbook-inspector-field-integration')).toBeInTheDocument();
  fireEvent.click(toggle);
  expect(last().connectorOperation).toBeUndefined();
});

it('replaces a typed code version with the commit in the response', () => {
  const read = { integration: 'github', operation: 'get-pull-request-review-input', parameters: { pullRequestUrl: 'u' } };
  render(<Inspector initial={{ repositoryRef: 'main', connectorOperation: read }} />);
  fireEvent.click(screen.getByTestId('playbook-inspector-field-readHeadCommit'));
  expect(last().connectorOperation).toEqual({ ...read, readHeadCommit: true });
  expect(last()).not.toHaveProperty('repositoryRef');
});

it('offers the commit only when the action returns one, and no action on a chat step', () => {
  const write = { integration: 'github', operation: 'create-issue-set', parameters: { proposal: 'p' } };
  const { unmount } = render(<Inspector initial={{ connectorOperation: write }} />);
  expect(screen.getByTestId('playbook-inspector-field-proposal')).toBeInTheDocument();
  expect(screen.queryByTestId('playbook-inspector-field-readHeadCommit')).not.toBeInTheDocument();
  unmount();
  render(<Inspector stepType="interactive-agent" />);
  expect(screen.queryByTestId('playbook-inspector-field-connectorOperation')).not.toBeInTheDocument();
});
