import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { playbookApexEventTypes } from '../../../shared/utils/playbookTriggerMapping';
import { PlaybookTriggersPanel } from '../PlaybookTriggersPanel';

const trigger = {
  id: 'trigger-1',
  name: 'Production issue created',
  enabled: false,
  kind: 'azure_devops',
  scheduleHour: null,
  scheduleMinute: null,
  eventType: null,
  eventFilter: { eventType: 'workitem.created', workItemType: 'Production Bug' },
  publicId: 'public-1',
  versionPolicy: 'current_published',
  pinnedVersionId: null,
  concurrencyPolicy: 'allow',
  dedupeKeyTemplate: '{event.entityId}',
  runInputTemplate: { source: 'ado' },
  inputMapping: [],
};

type FetchCall = { url: string; init?: RequestInit };

function mockFetch(calls: FetchCall[]) {
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (init?.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
    if (init?.method === 'PUT') return { ok: true, status: 200, json: async () => trigger };
    return { ok: true, status: 200, json: async () => ({ triggers: [trigger] }) };
  }) as unknown as typeof fetch;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PlaybookTriggersPanel project="MaxView" definitionId="definition-1" canManage />
    </QueryClientProvider>,
  );
}

describe('PlaybookTriggersPanel', () => {
  it('edits a trigger in place and keeps the settings the form does not show', async () => {
    const calls: FetchCall[] = [];
    mockFetch(calls);
    renderPanel();

    fireEvent.click(await screen.findByTestId('playbook-trigger-edit-trigger-1'));
    expect(screen.getByTestId('playbook-trigger-kind')).toBeDisabled();
    expect(screen.getByTestId('playbook-trigger-work-item-type')).toHaveValue('Production Bug');

    fireEvent.change(screen.getByTestId('playbook-trigger-work-item-type'), { target: { value: 'Production Issue' } });
    fireEvent.click(screen.getByTestId('playbook-trigger-save'));

    await waitFor(() => expect(calls.some((call) => call.init?.method === 'PUT')).toBe(true));
    const put = calls.find((call) => call.init?.method === 'PUT')!;
    expect(put.url).toBe('/api/playbooks/triggers/trigger-1?project=MaxView');
    expect(JSON.parse(String(put.init?.body))).toMatchObject({
      name: 'Production issue created',
      kind: 'azure_devops',
      enabled: false,
      eventFilter: { eventType: 'workitem.created', workItemType: 'Production Issue' },
      concurrencyPolicy: 'allow',
      dedupeKeyTemplate: '{event.entityId}',
      runInputTemplate: { source: 'ado' },
    });
    await waitFor(() => expect(screen.getByTestId('playbook-trigger-form')).toHaveAttribute('data-mode', 'create'));
  });

  it('asks before deleting a trigger', async () => {
    const calls: FetchCall[] = [];
    mockFetch(calls);
    renderPanel();

    fireEvent.click(await screen.findByTestId('playbook-trigger-delete-trigger-1'));
    expect(screen.getByText(/Calls to its URL will be refused/)).toBeInTheDocument();
    expect(calls.some((call) => call.init?.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByTestId('playbook-trigger-delete-confirm-trigger-1'));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'DELETE')).toBe(true));
    expect(calls.find((call) => call.init?.method === 'DELETE')!.url)
      .toBe('/api/playbooks/triggers/trigger-1?project=MaxView');
  });

  it('keeps the trigger when deleting is cancelled', async () => {
    const calls: FetchCall[] = [];
    mockFetch(calls);
    renderPanel();

    fireEvent.click(await screen.findByTestId('playbook-trigger-delete-trigger-1'));
    fireEvent.click(screen.getByTestId('playbook-trigger-delete-cancel-trigger-1'));

    expect(screen.getByTestId('playbook-trigger-edit-trigger-1')).toBeInTheDocument();
    expect(calls.some((call) => call.init?.method === 'DELETE')).toBe(false);
  });
});

describe('PlaybookTriggersPanel with a saved event that Apex no longer supports', () => {
  const REMOVED_EVENT = 'design-doc.validation-requested';
  const removedTrigger = {
    ...trigger,
    id: 'trigger-old',
    name: 'Validate on request',
    enabled: true,
    kind: 'apex_event',
    eventType: REMOVED_EVENT,
    eventFilter: null,
    publicId: null,
    dedupeKeyTemplate: '{event.type}:{event.entityId}',
    runInputTemplate: {},
    inputMapping: [{ to: 'documentId', from: { kind: 'event.data', field: 'documentId' } }],
  };

  function mockRemovedTrigger(calls: FetchCall[], save: { status: number; body: unknown } = { status: 200, body: removedTrigger }) {
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
      if (init?.method === 'PUT') return { ok: save.status < 400, status: save.status, json: async () => save.body };
      if (init?.method === 'POST') return { ok: true, status: 201, json: async () => removedTrigger };
      return { ok: true, status: 200, json: async () => ({ triggers: [removedTrigger] }) };
    }) as unknown as typeof fetch;
  }

  const bodyOf = (calls: FetchCall[], method: string) =>
    JSON.parse(String(calls.find((call) => call.init?.method === method)!.init?.body));

  it('offers only supported events for a new trigger and starts on the first one', async () => {
    const calls: FetchCall[] = [];
    mockRemovedTrigger(calls);
    renderPanel();
    await screen.findByTestId('playbook-trigger-row-trigger-old');

    fireEvent.change(screen.getByTestId('playbook-trigger-kind'), { target: { value: 'apex_event' } });
    const select = screen.getByTestId('playbook-trigger-event') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual([...playbookApexEventTypes]);
    expect([...select.options].map((option) => option.value)).not.toContain(REMOVED_EVENT);
    expect(select).toHaveValue('interview.brief-completed');
    expect(select).not.toHaveAccessibleDescription();

    fireEvent.click(screen.getByTestId('playbook-trigger-save'));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'POST')).toBe(true));
    expect(bodyOf(calls, 'POST')).toMatchObject({ eventType: 'interview.brief-completed', inputMapping: [] });
  });

  it('lists the saved trigger and opens it with its own event marked as unsupported', async () => {
    mockRemovedTrigger([]);
    renderPanel();
    expect(await screen.findByTestId('playbook-trigger-row-trigger-old')).toHaveTextContent(REMOVED_EVENT);

    fireEvent.click(screen.getByTestId('playbook-trigger-edit-trigger-old'));

    const select = screen.getByRole('combobox', { name: 'Event' }) as HTMLSelectElement;
    expect(select).toHaveValue(REMOVED_EVENT);
    expect(select.selectedOptions[0]).toBeDisabled();
    expect(select.selectedOptions[0]).toHaveTextContent(`${REMOVED_EVENT} (no longer supported)`);
    expect(select).toHaveAccessibleDescription(/no longer supports this event/);
    expect(screen.getByTestId('playbook-trigger-save')).toBeEnabled();
  });

  it('shows the server refusal when the unsupported event is saved unchanged', async () => {
    const calls: FetchCall[] = [];
    mockRemovedTrigger(calls, { status: 400, body: { error: 'Invalid event type' } });
    renderPanel();
    fireEvent.click(await screen.findByTestId('playbook-trigger-edit-trigger-old'));

    fireEvent.click(screen.getByTestId('playbook-trigger-save'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid event type');
    expect(bodyOf(calls, 'PUT')).toMatchObject({
      eventType: REMOVED_EVENT,
      inputMapping: removedTrigger.inputMapping,
    });
    expect(screen.getByTestId('playbook-trigger-form')).toHaveAttribute('data-mode', 'edit');
    expect(screen.getByTestId('playbook-trigger-event')).toHaveValue(REMOVED_EVENT);
  });

  it('saves a supported event with an empty input mapping and drops the note', async () => {
    const calls: FetchCall[] = [];
    mockRemovedTrigger(calls);
    renderPanel();
    fireEvent.click(await screen.findByTestId('playbook-trigger-edit-trigger-old'));

    const select = screen.getByTestId('playbook-trigger-event');
    fireEvent.change(select, { target: { value: 'interview.brief-completed' } });
    expect(select).not.toHaveAccessibleDescription();
    fireEvent.click(screen.getByTestId('playbook-trigger-save'));

    await waitFor(() => expect(calls.some((call) => call.init?.method === 'PUT')).toBe(true));
    expect(bodyOf(calls, 'PUT')).toMatchObject({ eventType: 'interview.brief-completed', inputMapping: [] });
    await waitFor(() => expect(screen.getByTestId('playbook-trigger-form')).toHaveAttribute('data-mode', 'create'));
  });

  it('deletes the saved trigger', async () => {
    const calls: FetchCall[] = [];
    mockRemovedTrigger(calls);
    renderPanel();
    fireEvent.click(await screen.findByTestId('playbook-trigger-delete-trigger-old'));
    fireEvent.click(screen.getByTestId('playbook-trigger-delete-confirm-trigger-old'));

    await waitFor(() => expect(calls.some((call) => call.init?.method === 'DELETE')).toBe(true));
    expect(calls.find((call) => call.init?.method === 'DELETE')!.url)
      .toBe('/api/playbooks/triggers/trigger-old?project=MaxView');
  });
});
