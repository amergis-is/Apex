import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  PLAYBOOK_NOTIFICATION_EVENT_KINDS,
  PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS,
  type NotifyChannel,
  type PlaybookNotificationEventKind,
  type PlaybookNotificationRecipientKind,
  type PlaybookNotificationRule,
  type PlaybookNotificationRuleInput,
} from '../../shared/types/playbook';
import {
  usePlaybookNotificationRules,
  useSavePlaybookNotificationRules,
} from '../hooks/usePlaybookCanvas';
import styles from './PlaybookNotificationRulesPanel.module.css';

const MAX_RULES = 50;

const EVENT_LABELS: Record<PlaybookNotificationEventKind, string> = {
  gate_waiting: 'An approval is waiting',
  run_failed: 'The run fails',
  run_expired: 'A step expires',
  run_completed: 'The run completes',
};

const RECIPIENT_LABELS: Record<PlaybookNotificationRecipientKind, string> = {
  initiator: 'The person who started the run',
  owner: 'The Playbook owner',
  specific_user: 'A specific person',
  project_group: 'A project group',
};

const CHANNEL_LABELS: Record<NotifyChannel, string> = { in_app: 'In app', teams: 'Teams' };

interface DraftRule {
  key: string;
  eventKind: PlaybookNotificationEventKind;
  recipientKind: PlaybookNotificationRecipientKind;
  /** Free text while editing. Only used for person and group recipients. */
  recipientTarget: string;
  channels: NotifyChannel[];
  enabled: boolean;
}

let draftCounter = 0;

function nextDraftKey(): string {
  draftCounter += 1;
  return `draft-${draftCounter}`;
}

function needsTarget(kind: PlaybookNotificationRecipientKind): boolean {
  return kind === 'specific_user' || kind === 'project_group';
}

function toDraft(rule: PlaybookNotificationRule): DraftRule {
  return {
    key: nextDraftKey(),
    eventKind: rule.eventKind,
    recipientKind: rule.recipientKind,
    recipientTarget: rule.recipientTarget ?? '',
    channels: [...rule.channels],
    enabled: rule.enabled,
  };
}

function toInput(draft: DraftRule): PlaybookNotificationRuleInput {
  return {
    eventKind: draft.eventKind,
    recipientKind: draft.recipientKind,
    recipientTarget: needsTarget(draft.recipientKind) ? draft.recipientTarget.trim() : null,
    channels: [...draft.channels],
    enabled: draft.enabled,
  };
}

/** A stable text form of a rule list, so unsaved edits can be detected. */
function signature(rules: PlaybookNotificationRuleInput[]): string {
  return JSON.stringify(
    rules.map((rule) => ({
      eventKind: rule.eventKind,
      recipientKind: rule.recipientKind,
      recipientTarget: rule.recipientTarget ?? null,
      channels: [...rule.channels].sort(),
      enabled: rule.enabled,
    })),
  );
}

interface PlaybookNotificationRulesPanelProps {
  project: string;
  definitionId: string;
  canManage: boolean;
  /** False when a surrounding drawer already titles the panel. */
  showHeading?: boolean;
  'data-testid'?: string;
}

export const PlaybookNotificationRulesPanel: React.FC<PlaybookNotificationRulesPanelProps> = ({
  project,
  definitionId,
  canManage,
  showHeading = true,
  'data-testid': testId = 'playbook-notification-rules',
}) => {
  const query = usePlaybookNotificationRules(project, definitionId);

  if (query.isPending) {
    return <p className={styles.note} role="status">Loading notification rules…</p>;
  }
  if (query.isError) {
    return <p className={styles.error} role="alert">{query.error.message}</p>;
  }

  return (
    <RuleEditor
      project={project}
      definitionId={definitionId}
      canManage={canManage}
      showHeading={showHeading}
      testId={testId}
      initialRules={query.data.rules}
    />
  );
};

interface RuleEditorProps {
  project: string;
  definitionId: string;
  canManage: boolean;
  showHeading: boolean;
  testId: string;
  initialRules: PlaybookNotificationRule[];
}

/**
 * Mounted once the saved rules have loaded. Edits stay in local state. A save replaces the drafts
 * with the list the server returns, so a background refetch never wipes an edit in progress.
 */
const RuleEditor: React.FC<RuleEditorProps> = ({
  project,
  definitionId,
  canManage,
  showHeading,
  testId,
  initialRules,
}) => {
  const save = useSavePlaybookNotificationRules(project, definitionId);
  const [drafts, setDrafts] = useState<DraftRule[]>(() => initialRules.map(toDraft));
  const [savedSignature, setSavedSignature] = useState(() => signature(initialRules));
  const [localError, setLocalError] = useState<string | null>(null);

  const inputs = drafts.map(toInput);
  const dirty = signature(inputs) !== savedSignature;
  const message = localError ?? (save.isError ? save.error.message : null);

  function updateDraft(key: string, patch: Partial<DraftRule>): void {
    setLocalError(null);
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  }

  function toggleChannel(key: string, channel: NotifyChannel, checked: boolean): void {
    const draft = drafts.find((candidate) => candidate.key === key);
    if (!draft) return;
    const channels = checked
      ? [...new Set([...draft.channels, channel])]
      : draft.channels.filter((existing) => existing !== channel);
    updateDraft(key, { channels });
  }

  function removeDraft(key: string): void {
    setLocalError(null);
    setDrafts((current) => current.filter((draft) => draft.key !== key));
  }

  function addDraft(): void {
    setLocalError(null);
    setDrafts((current) => [
      ...current,
      {
        key: nextDraftKey(),
        eventKind: 'run_failed',
        recipientKind: 'owner',
        recipientTarget: '',
        channels: ['in_app', 'teams'],
        enabled: true,
      },
    ]);
  }

  function onSave(): void {
    const missingTarget = drafts.findIndex(
      (draft) => needsTarget(draft.recipientKind) && draft.recipientTarget.trim() === '',
    );
    if (missingTarget >= 0) {
      setLocalError(`Rule ${missingTarget + 1} needs a name for its recipient.`);
      return;
    }
    const noChannel = drafts.findIndex((draft) => draft.channels.length === 0);
    if (noChannel >= 0) {
      setLocalError(`Rule ${noChannel + 1} needs at least one channel.`);
      return;
    }

    setLocalError(null);
    save.mutate(inputs, {
      onSuccess: (data) => {
        setDrafts(data.rules.map(toDraft));
        setSavedSignature(signature(data.rules));
      },
    });
  }

  return (
    <section className={styles.panel} data-testid={testId}>
      {showHeading ? <h3 className={styles.heading}>Notifications</h3> : null}
      <p className={styles.note}>
        These notices add to the approval and expiry notices. A Playbook with no rules sends nothing new.
      </p>

      {drafts.length === 0 ? (
        <p className={styles.empty} data-testid={`${testId}-empty`}>No rules yet.</p>
      ) : null}

      <ul className={styles.list}>
        {drafts.map((draft, index) => (
          <li key={draft.key} className={styles.row} data-testid={`${testId}-row-${index}`}>
            <select
              aria-label={`Rule ${index + 1} event`}
              className={styles.field}
              value={draft.eventKind}
              disabled={!canManage}
              data-testid={`${testId}-event-${index}`}
              onChange={(event) =>
                updateDraft(draft.key, { eventKind: event.target.value as PlaybookNotificationEventKind })
              }
            >
              {PLAYBOOK_NOTIFICATION_EVENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>{EVENT_LABELS[kind]}</option>
              ))}
            </select>

            <select
              aria-label={`Rule ${index + 1} recipient`}
              className={styles.field}
              value={draft.recipientKind}
              disabled={!canManage}
              data-testid={`${testId}-recipient-${index}`}
              onChange={(event) =>
                updateDraft(draft.key, {
                  recipientKind: event.target.value as PlaybookNotificationRecipientKind,
                })
              }
            >
              {PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>{RECIPIENT_LABELS[kind]}</option>
              ))}
            </select>

            {needsTarget(draft.recipientKind) ? (
              <input
                aria-label={`Rule ${index + 1} recipient name`}
                className={styles.field}
                placeholder={draft.recipientKind === 'specific_user' ? 'User id' : 'Group name'}
                value={draft.recipientTarget}
                disabled={!canManage}
                data-testid={`${testId}-target-${index}`}
                onChange={(event) => updateDraft(draft.key, { recipientTarget: event.target.value })}
              />
            ) : null}

            {(['in_app', 'teams'] as NotifyChannel[]).map((channel) => (
              <label key={channel} className={styles.channel}>
                <input
                  type="checkbox"
                  checked={draft.channels.includes(channel)}
                  disabled={!canManage}
                  data-testid={`${testId}-channel-${channel}-${index}`}
                  onChange={(event) => toggleChannel(draft.key, channel, event.target.checked)}
                />
                {CHANNEL_LABELS[channel]}
              </label>
            ))}

            <label className={styles.channel}>
              <input
                type="checkbox"
                checked={draft.enabled}
                disabled={!canManage}
                data-testid={`${testId}-enabled-${index}`}
                onChange={(event) => updateDraft(draft.key, { enabled: event.target.checked })}
              />
              On
            </label>

            {canManage ? (
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`Remove rule ${index + 1}`}
                data-testid={`${testId}-remove-${index}`}
                onClick={() => removeDraft(draft.key)}
              >
                <Trash2 size={14} aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>

      {canManage ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={addDraft}
            disabled={drafts.length >= MAX_RULES}
            data-testid={`${testId}-add`}
          >
            <Plus size={14} aria-hidden /> Add rule
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={onSave}
            disabled={!dirty || save.isPending}
            data-testid={`${testId}-save`}
          >
            {save.isPending ? 'Saving…' : 'Save rules'}
          </button>
        </div>
      ) : null}

      {message ? (
        <p className={styles.error} role="alert" data-testid={`${testId}-error`}>{message}</p>
      ) : null}
    </section>
  );
};
