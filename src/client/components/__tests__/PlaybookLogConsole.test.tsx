import { fireEvent, render, screen } from '@testing-library/react';
import { LogConsole } from '../PlaybookStepDetailDrawer';
import type { PlaybookStepActivityEntry } from '../../../shared/types/playbook';

jest.mock('../MarkdownWithMermaid', () => ({
  MarkdownWithMermaid: ({ content }: { content: string }) => <div>{content}</div>,
}));

const entry = (id: string, detail = 'x'): PlaybookStepActivityEntry => ({ id, kind: 'message', title: 'Reply', detail, at: '' });

/** jsdom has no layout, so the test sets the heights the browser would report. */
function setHeights(log: HTMLElement, scrollHeight: number) {
  Object.defineProperty(log, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 });
}

describe('LogConsole follow', () => {
  const view = (entries: PlaybookStepActivityEntry[]) => <LogConsole entries={entries} live startedAt={null} />;

  it('stays on when the log grows and follows a row that gets longer', () => {
    const { rerender } = render(view([entry('a')]));
    const log = screen.getByTestId('playbook-step-log');
    setHeights(log, 500);
    rerender(view([entry('a', 'longer')]));
    expect(log.scrollTop).toBe(500);

    // The scroll event for the last position arrives after more text made the log taller.
    setHeights(log, 900);
    fireEvent.scroll(log);
    expect(screen.getByTestId('playbook-step-log-follow')).toBeChecked();
  });

  it('turns off when a person scrolls up and on again at the end', () => {
    render(view([entry('a')]));
    const log = screen.getByTestId('playbook-step-log');
    setHeights(log, 500);
    log.scrollTop = 400;
    fireEvent.scroll(log);
    log.scrollTop = 150;
    fireEvent.scroll(log);
    expect(screen.getByTestId('playbook-step-log-follow')).not.toBeChecked();

    log.scrollTop = 400;
    fireEvent.scroll(log);
    expect(screen.getByTestId('playbook-step-log-follow')).toBeChecked();
  });
});
