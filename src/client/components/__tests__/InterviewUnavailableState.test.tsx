import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewUnavailableState } from '../InterviewUnavailableState';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

describe('InterviewUnavailableState', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('PBI-004 AC-0 VT-13 shows the neutral cannot-open message and no Interview content', () => {
    render(
      <MemoryRouter>
        <InterviewUnavailableState />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('interview-unavailable-state')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "This interview isn't available" })).toBeInTheDocument();
    expect(screen.getByText(/You may not have access, or it may have been deleted/)).toBeInTheDocument();
    expect(screen.getByTestId('interview-unavailable-state').textContent).not.toMatch(/Ryan Miller|owner name|Email Resend/i);
  });

  it('PBI-004 AC-2 VT-15 uses the same message for a deleted Interview', () => {
    render(
      <MemoryRouter>
        <InterviewUnavailableState />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent("This interview isn't available");
    expect(screen.queryByRole('button', { name: /contact owner/i })).not.toBeInTheDocument();
  });

  it('Go to Interviews leaves the unavailable state for the Interview list', () => {
    render(
      <MemoryRouter>
        <InterviewUnavailableState />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('interview-unavailable-back-btn'));
    expect(mockNavigate).toHaveBeenCalledWith('/backlog');
  });
});
