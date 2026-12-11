import {
  frontTools,
  executeListRecentConversations,
  executeGetConversation,
  executeGetConversationMessages,
  executeGetConversationComments,
  executeGetContactByEmail,
  executeListTeammates,
  listRecentConversationsSchema,
  getConversationSchema,
  getConversationMessagesSchema,
  getConversationCommentsSchema,
  getContactByEmailSchema,
  listTeammatesSchema,
} from '../tools/front';
import { columnsFromObjects } from '@/lib/dashboards/data-sources/adapter';
import { configOrEnvHealth, unsetEnv } from './health';
import { connectorSettings, declaredPackSettings } from './settings';
import { unknownTool, type Connector } from './types';

/** Flatten a Front conversation into a single tabular row. */
function frontConversationRow(c: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
      row[k] = v;
    }
  }
  const assignee = c.assignee as Record<string, unknown> | null;
  if (assignee) {
    const name = [assignee.first_name, assignee.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    row.assignee = name || (assignee.id ?? null);
  } else {
    row.assignee = null;
  }
  row.tag_count = Array.isArray(c.tags) ? (c.tags as unknown[]).length : 0;
  return row;
}

// No tool is concurrency-safe: fanning out would defeat the 1.2s request
// spacing that keeps Front under its rate limit.
export const frontConnector: Connector = {
  type: 'front',
  tools: frontTools,
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors }) {
    const settings = connectorSettings(connectors, 'front');
    switch (name) {
      case 'list_recent_conversations':
        return { type: 'data', data: await executeListRecentConversations(listRecentConversationsSchema.parse(toolInput), settings) };
      case 'get_conversation':
        return { type: 'data', data: await executeGetConversation(getConversationSchema.parse(toolInput), settings) };
      case 'get_conversation_messages':
        return { type: 'data', data: await executeGetConversationMessages(getConversationMessagesSchema.parse(toolInput), settings) };
      case 'get_conversation_comments':
        return { type: 'data', data: await executeGetConversationComments(getConversationCommentsSchema.parse(toolInput), settings) };
      case 'get_contact_by_email':
        return { type: 'data', data: await executeGetContactByEmail(getContactByEmailSchema.parse(toolInput), settings) };
      case 'list_teammates':
        return { type: 'data', data: await executeListTeammates(listTeammatesSchema.parse(toolInput), settings) };
      default:
        return unknownTool(name);
    }
  },
  dataSources: [
    {
      tool: 'list_recent_conversations',
      execute: (args, connectors) => executeListRecentConversations(listRecentConversationsSchema.parse(args), connectorSettings(connectors, 'front')),
      normalize: (raw) => {
        const r = raw as { conversations?: Record<string, unknown>[] };
        const rows = (r.conversations ?? []).map(frontConversationRow);
        return { columns: columnsFromObjects(rows), rows };
      },
      pushDown: { statuses: 'array' },
      rateLimited: true,
    },
  ],
  // With no stored config the inboxes come from the declared pack (tools/front.ts: frontInboxIds).
  health: async (stored, deploymentEnv) =>
    configOrEnvHealth(
      stored,
      'front',
      () => [
        ...unsetEnv('FRONT_TOOL_CALL_TOKEN'),
        ...(declaredPackSettings('front')?.inboxIds.length ? [] : ['integrations.front.inboxIds (ORG_CONFIG_PACK)']),
      ],
      deploymentEnv,
    ),
};
