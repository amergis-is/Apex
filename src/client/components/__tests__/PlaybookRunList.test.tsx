import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PlaybookRunList, initiatorLabel } from '../PlaybookRunList';

jest.mock('../../hooks/usePlaybookRuns', () => ({
  usePlaybookRun: () => ({ isPending: false, isError: false, data: null }),
}));

jest.mock('../SkillRating', () => ({
  SkillRating: () => null,
}));

jest.mock('../PlaybookRunActions', () => ({
  PlaybookRunActions: () => null,
}));

jest.mock('../PlaybookGateReviewPanel', () => ({
  PlaybookGateReviewPanel: () => null,
}));

jest.mock('../PlaybookRunStepList', () => ({
  PlaybookRunStepList: () => null,
}));
import type { PlaybookRunSummary } from '../../../shared/types/playbook';

const BASE: PlaybookRunSummary = {
  runId: 'run-1',
  project: 'Apex',
  definitionId: 'def-1',
  definitionName: 'Demo',
  definitionVersionId: 'ver-1',
  versionNumber: 1,
  status: 'running',
  initiatorUserId: 'oid-abc',
  startedAt: '2026-09-20T10:00:00.000Z',
  completedAt: null,
};

function renderList(
  run: PlaybookRunSummary,
  initiatorDisplayMode: 'you' | 'name' = 'name',
) {
  return render(
    <MemoryRouter>
      <PlaybookRunList runs={[run]} project="Apex" initiatorDisplayMode={initiatorDisplayMode} />
    </MemoryRouter>,
  );
}

describe('PlaybookRunList initiator label (#360)', () => {
  it('shows You in My runs mode', () => {
    renderList({ ...BASE, initiatorName: 'Someone' }, 'you');
    expect(screen.getByTestId('playbook-run-initiator')).toHaveTextContent('by You');
  });

  it('shows display name in Everyone mode', () => {
    renderList({ ...BASE, initiatorName: 'Projection User' }, 'name');
    expect(screen.getByTestId('playbook-run-initiator')).toHaveTextContent('Projection User');
  });

  it('falls back when initiatorName is null', () => {
    renderList({ ...BASE, initiatorName: null }, 'name');
    expect(screen.getByTestId('playbook-run-initiator')).toHaveTextContent('Unknown user');
    expect(screen.getByTestId('playbook-run-initiator')).not.toHaveTextContent('oid-abc');
  });

  it('formats labels through initiatorLabel helper', () => {
    expect(initiatorLabel({ ...BASE, initiatorName: 'Ada' }, 'name')).toBe('Ada');
    expect(initiatorLabel(BASE, 'you')).toBe('You');
    expect(initiatorLabel({ ...BASE, initiatorName: null }, 'name')).toBe('Unknown user');
  });
});