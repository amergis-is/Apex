/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { PlaybookSpotlightBanner } from '../PlaybookSpotlightBanner';

const mockUsePlaybookShowcase = jest.fn();

jest.mock('../../hooks/usePlaybookShowcase', () => ({
  usePlaybookShowcase: (...args: unknown[]) => mockUsePlaybookShowcase(...args),
}));

beforeEach(() => {
  window.localStorage.clear();
  mockUsePlaybookShowcase.mockReset();
  mockUsePlaybookShowcase.mockReturnValue({
    isPending: false,
    isError: false,
    data: [
      {
        templateKey: 'shared:tpl-1',
        name: 'Incident Triage & Auto-PR',
        tagline: 'Triages alerts and opens a draft PR.',
        summary: 'Triages alerts and opens a draft PR.',
        moduleTags: ['prod-support'],
        stepCount: 4,
        capabilityChips: ['AI Agent', '1 Approval Gate'],
        projectsUsingCount: 3,
        runsLast30Days: 64,
        successRate30d: 94,
        medianDurationSeconds: 95,
      },
    ],
  });
});

describe('PlaybookSpotlightBanner', () => {
  it('renders the top showcase item and opens the showcase modal on click', () => {
    render(<PlaybookSpotlightBanner userId="user-1" />);

    expect(screen.getByTestId('playbook-spotlight-banner')).toHaveTextContent(
      'Used by 3 teams · 64 runs this month — Incident Triage & Auto-PR',
    );

    fireEvent.click(screen.getByTestId('playbook-spotlight-open'));
    expect(screen.getByTestId('playbook-showcase-modal')).toBeTruthy();
    expect(screen.getByTestId('playbook-showcase-card-shared:tpl-1')).toBeTruthy();
  });

  it('persists dismissal per user in localStorage', () => {
    render(<PlaybookSpotlightBanner userId="user-2" />);

    fireEvent.click(screen.getByTestId('playbook-spotlight-dismiss'));
    expect(screen.queryByTestId('playbook-spotlight-banner')).toBeNull();
    expect(window.localStorage.getItem('apex:playbook-spotlight-dismissed:user-2')).toBe('1');
  });
});
