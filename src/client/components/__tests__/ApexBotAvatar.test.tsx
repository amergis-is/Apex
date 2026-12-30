import { render, screen } from '@testing-library/react';
import { ApexBotAvatar } from '../ApexBotAvatar';
import { AgentLiveWorkBox } from '../agentChat';

it('is hidden from screen readers, because the status text says what happens', () => {
  render(<ApexBotAvatar testId="bot" />);
  expect(screen.getByTestId('bot')).toHaveAttribute('aria-hidden', 'true');
});

it('shows before the live status of a chat turn', () => {
  render(<AgentLiveWorkBox activity={[]} progressLabel="Reading files" />);
  const avatar = screen.getByTestId('agent-busy');
  expect(avatar.tagName.toLowerCase()).toBe('svg');
  expect(avatar.parentElement).toHaveTextContent('Reading files');
  expect(avatar.parentElement?.firstElementChild).toBe(avatar);
});
