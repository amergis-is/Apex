import {
  CloudAdapter,
  ConfigurationBotFrameworkAuthentication,
  ConfigurationServiceClientCredentialFactory,
  TurnContext,
  type ConversationReference,
} from 'botbuilder';
import type { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { teamsConversationReferences } from '../db/schema';
import { getAppSetting } from './appSettingsService';
import type { AppNotification, NotificationType } from '../../shared/types/notification';
import { TEAMS_GOVERNING_TYPE } from '../../shared/types/notification';
import type { NotifyTeamsResult } from '../../shared/types/playbook';
import { isGateCardSubmitValue, type GateCardTokens } from './playbookGateCardToken';

function createBotAdapter(): CloudAdapter {
  const credentialsFactory = new ConfigurationServiceClientCredentialFactory({
    MicrosoftAppId: process.env.TEAMS_BOT_APP_ID ?? '',
    MicrosoftAppPassword: process.env.TEAMS_BOT_APP_PASSWORD ?? '',
    MicrosoftAppType: 'SingleTenant',
    MicrosoftAppTenantId: process.env.AZURE_TENANT_ID ?? '',
  });

  const botAuth = new ConfigurationBotFrameworkAuthentication({}, credentialsFactory);
  return new CloudAdapter(botAuth);
}

let _adapter: CloudAdapter | null = null;

function getAdapter(): CloudAdapter {
  if (!_adapter) {
    _adapter = createBotAdapter();
  }
  return _adapter;
}

export async function handleIncoming(req: Request, res: Response): Promise<void> {
  try {
  await getAdapter().process(req, res, async (context: TurnContext) => {
    const activity = context.activity;

    const userOid = activity.from?.aadObjectId;

    if (activity.type === 'installationUpdate') {
      if (!userOid) return;

      if (activity.action === 'add') {
        const ref = TurnContext.getConversationReference(activity) as ConversationReference;
        await db
          .insert(teamsConversationReferences)
          .values({
            userOid,
            conversationReference: ref,
          })
          .onConflictDoUpdate({
            target: teamsConversationReferences.userOid,
            set: { conversationReference: ref },
          });
      } else if (activity.action === 'remove') {
        await db
          .delete(teamsConversationReferences)
          .where(eq(teamsConversationReferences.userOid, userOid));
      }
    } else if (activity.type === 'message' && isGateCardSubmitValue(activity.value)) {
      // Loaded here, not at the top: the decision service imports the playbook engine, which
      // imports this module's notification path. A load-time import would make a cycle.
      const { handleGateCardSubmit } = await import('./playbookGateCardService');
      await handleGateCardSubmit(context, {
        userId: userOid ?? null,
        value: activity.value,
        ...(activity.replyToId ? { replyToId: activity.replyToId } : {}),
        ...(activity.from?.name ? { displayName: activity.from.name } : {}),
      });
    } else if (activity.type === 'message') {
      if (!userOid) return;
      const ref = TurnContext.getConversationReference(activity) as ConversationReference;
      await db
        .insert(teamsConversationReferences)
        .values({
          userOid,
          conversationReference: ref,
        })
        .onConflictDoUpdate({
          target: teamsConversationReferences.userOid,
          set: { conversationReference: ref },
        });
      if (activity.text?.trim()) {
        // Loaded lazily, as for the gate card. The reply service imports the playbook engine.
        const { handleInteractiveTeamsReply } = await import('./playbookTeamsReplyService');
        await handleInteractiveTeamsReply(context, {
          userOid,
          text: activity.text,
          ...(activity.replyToId ? { replyToId: activity.replyToId } : {}),
        });
      }
    }
  });
  } catch (err) {
    console.error('[teamsBotService] Error handling incoming activity:', err);
    if (!res.headersSent) {
      res.status(200).end();
    }
  }
}

/**
 * Sends one Teams direct message. Never rejects. The result says what happened, so a caller such as
 * the notify step can report a recipient who has no bot installed.
 */
export interface TeamsSentActivity {
  activityId: string;
  conversationId: string;
}

export interface TeamsSendOptions {
  /** Approve and Reject tokens for a Playbook approval card. Omit for a plain notice. */
  gateTokens?: GateCardTokens;
  /**
   * Called with the Teams activity id once the message is sent. Playbook uses it to match a
   * later reply to the step. An error here is logged, and the send still counts as sent.
   */
  onSent?: (sent: TeamsSentActivity) => Promise<void>;
}

/** True when the user's Teams setting allows this governing type. An unset setting allows all. */
async function isTeamsTypeEnabled(governingType: NotificationType): Promise<boolean> {
  const enabledTypesSetting = await getAppSetting('teams_notification_enabled_types');
  if (enabledTypesSetting === null) return true;
  let enabledTypes: NotificationType[];
  try {
    enabledTypes = JSON.parse(enabledTypesSetting) as NotificationType[];
  } catch {
    enabledTypes = ['system', 'ai', 'user-action', 'background'];
  }
  return enabledTypes.includes(governingType);
}

export async function sendTeamsNotification(
  userOid: string,
  notification: AppNotification,
  options?: TeamsSendOptions,
): Promise<NotifyTeamsResult> {
  try {
    const row = await db.query.teamsConversationReferences.findFirst({
      where: eq(teamsConversationReferences.userOid, userOid),
    });

    if (!row) return 'not_installed';

    const governingType = TEAMS_GOVERNING_TYPE[notification.type] ?? notification.type;
    if (!(await isTeamsTypeEnabled(governingType))) return 'type_disabled';

    const ref = row.conversationReference as ConversationReference;

    const card = buildAdaptiveCard(notification, options?.gateTokens);

    await getAdapter().continueConversationAsync(
      process.env.TEAMS_BOT_APP_ID ?? '',
      ref,
      async (context: TurnContext) => {
        const response = await context.sendActivity({
          attachments: [
            {
              contentType: 'application/vnd.microsoft.card.adaptive',
              content: card,
            },
          ],
        });
        if (response?.id && options?.onSent) {
          try {
            await options.onSent({ activityId: response.id, conversationId: ref.conversation?.id ?? '' });
          } catch (err) {
            console.error('[teamsBotService] onSent handler failed:', err);
          }
        }
      },
    );
    return 'sent';
  } catch (err) {
    console.error('[teamsBotService] Failed to send Teams notification:', err);
    return 'failed';
  }
}

/**
 * Sends a plain text message to one user's Teams chat with Apex. Never rejects. It follows the
 * `user-action` Teams setting, because it carries the reply to a step the user is working on.
 */
export async function sendTeamsText(userOid: string, text: string): Promise<NotifyTeamsResult> {
  try {
    const row = await db.query.teamsConversationReferences.findFirst({
      where: eq(teamsConversationReferences.userOid, userOid),
    });
    if (!row) return 'not_installed';
    if (!(await isTeamsTypeEnabled('user-action'))) return 'type_disabled';

    const ref = row.conversationReference as ConversationReference;
    await getAdapter().continueConversationAsync(
      process.env.TEAMS_BOT_APP_ID ?? '',
      ref,
      async (context: TurnContext) => {
        await context.sendActivity(text);
      },
    );
    return 'sent';
  } catch (err) {
    console.error('[teamsBotService] Failed to send Teams text:', err);
    return 'failed';
  }
}

function buildAdaptiveCard(notification: AppNotification, gateTokens?: GateCardTokens): object {
  const body: object[] = [
    {
      type: 'TextBlock',
      text: notification.title,
      weight: 'Bolder',
      size: 'Medium',
    },
  ];

  if (notification.body) {
    body.push({
      type: 'TextBlock',
      text: notification.body,
      wrap: true,
    });
  }

  if (gateTokens) {
    // The decision note goes with the button press as `activity.value.decisionNote`.
    body.push({
      type: 'Input.Text',
      id: 'decisionNote',
      placeholder: 'Optional approval or rejection note…',
      maxLength: 500,
    });
  }

  const actions: object[] = [];
  if (gateTokens) {
    actions.push(
      {
        type: 'Action.Submit',
        title: 'Approve',
        style: 'positive',
        data: { verb: 'playbook_gate_decide', token: gateTokens.approved, decision: 'approved' },
      },
      {
        type: 'Action.Submit',
        title: 'Reject',
        style: 'destructive',
        data: { verb: 'playbook_gate_decide', token: gateTokens.rejected, decision: 'rejected' },
      },
    );
  }
  if (notification.link) {
    const baseUrl = process.env.AZURE_REDIRECT_URL?.replace('/auth/callback', '') || 'https://app-scrum-dev.azurewebsites.net';
    const fullUrl = notification.link.startsWith('http') ? notification.link : `${baseUrl}${notification.link}`;
    actions.push({
      type: 'Action.OpenUrl',
      title: 'View',
      url: fullUrl,
    });
  }

  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body,
    ...(actions.length > 0 ? { actions } : {}),
  };
}
