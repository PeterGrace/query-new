// Names the alert offer shares between the chat prompt and the
// create_scheduled_query tool (tools/scheduled-query.ts). Import-free, so the
// prompt modules don't load the tool's database code.

export const CREATE_SCHEDULED_QUERY_TOOL_NAME = 'create_scheduled_query';

/** The ask_user question id the confirmation must come from. */
export const ALERT_QUESTION_ID = 'create_alert';
/** The option that confirms; its description carries the proposal line. */
export const ALERT_YES = 'Create the alert';
export const ALERT_NO = 'Not now';
