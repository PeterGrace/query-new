import type { ActivityLabel, ConnectorType } from './types';

// Activity-list labels for each connector's tools, and their only source: not
// a Connector field, because the browser renders them (src/lib/tool-activity.ts)
// and the connectors import their tools' server code. A tool with no label
// shows "Running <tool>".
export const CONNECTOR_ACTIVITY_LABELS: { readonly [K in ConnectorType]?: Readonly<Record<string, ActivityLabel>> } = {
  snowflake: {
    // `connection` is only set in an org with two or more (W.9): the label then names it.
    list_tables: (toolInput) => (toolInput?.connection ? `Listing tables in ${toolInput.connection}` : 'Listing available tables'),
    describe_table: (toolInput) => `Describing table ${toolInput?.table ?? ''}${toolInput?.connection ? ` in ${toolInput.connection}` : ''}`.trim(),
    run_sql: (toolInput) => {
      const sql = String(toolInput?.sql ?? '').slice(0, 80);
      return `Running query${toolInput?.connection ? ` on ${toolInput.connection}:` : ''} ${sql}${String(toolInput?.sql ?? '').length > 80 ? '...' : ''}`;
    },
  },
  charts: {
    generate_chart: (toolInput) => `Generating ${toolInput?.chart_type ?? ''} chart`.trim(),
  },
  python: {
    execute_python: () => 'Executing Python',
  },
  dbt: {
    get_dbt_file: (toolInput) => `Reading dbt file ${toolInput?.path ?? ''}`.trim(),
    search_dbt_code: (toolInput) => `Searching dbt code: ${toolInput?.query ?? ''}`.trim(),
  },
  'dbt-lineage': {
    get_model_lineage: (toolInput) => `Tracing dbt lineage of ${toolInput?.model ?? ''}`.trim(),
  },
  github: {
    get_github_file: (toolInput) => `Reading ${toolInput?.repo ?? 'GitHub'} file ${toolInput?.path ?? ''}`.trim(),
    search_github_code: (toolInput) => `Searching ${toolInput?.repo ?? 'GitHub'} code: ${toolInput?.query ?? ''}`.trim(),
  },
  research: {
    review_analysis: () => 'Reviewing analysis completeness',
    deep_research: () => 'Exploring additional research directions',
  },
  web: {
    fetch_url: (toolInput) => `Fetching ${toolInput?.url ?? 'URL'}`,
  },
  front: {
    list_recent_conversations: () => 'Listing recent Front conversations',
    get_conversation: (toolInput) => `Fetching Front conversation ${toolInput?.conversation_id ?? ''}`.trim(),
    get_conversation_messages: (toolInput) => `Fetching messages for ${toolInput?.conversation_id ?? 'conversation'}`,
    get_conversation_comments: (toolInput) => `Fetching comments for ${toolInput?.conversation_id ?? 'conversation'}`,
    get_contact_by_email: (toolInput) => `Looking up Front contact ${toolInput?.email ?? ''}`.trim(),
    // Not a tool since 82ed3bb6 (Front tools scoped to the support inbox).
    get_contact_conversations: (toolInput) => `Listing conversations for contact ${toolInput?.contact_id ?? ''}`.trim(),
    list_teammates: () => 'Listing Front teammates',
  },
  mintlify: {
    mintlify_get_assistant_conversations: () => 'Fetching Mintlify AI assistant conversations',
    mintlify_get_assistant_caller_stats: () => 'Fetching Mintlify assistant caller stats',
    mintlify_get_page_views: () => 'Fetching Mintlify page views',
    mintlify_get_unique_visitors: () => 'Fetching Mintlify unique visitors',
    mintlify_get_search_queries: () => 'Fetching Mintlify search queries',
    mintlify_get_feedback: () => 'Fetching Mintlify feedback',
    mintlify_get_feedback_by_page: () => 'Fetching Mintlify feedback by page',
  },
  stripe: {
    list_stripe_coupons: () => 'Listing Stripe coupons',
    get_stripe_coupon: (toolInput) => `Fetching Stripe coupon ${toolInput?.coupon ?? ''}`.trim(),
    list_stripe_discounts: () => 'Listing Stripe discounts',
  },
  paper: {
    list_papers: () => 'Looking through papers',
    read_paper: () => 'Reading the paper',
    create_paper: (toolInput) => `Creating paper ${toolInput?.title ? `"${String(toolInput.title).slice(0, 60)}"` : ''}`.trim(),
    edit_paper: () => 'Suggesting edits',
    insert_paper_block: (toolInput) => `Adding ${toolInput?.kind === 'image' ? 'an image' : toolInput?.kind === 'story' ? 'a story block' : 'a chart'} to the paper`,
    comment_on_paper: (toolInput) => (toolInput?.thread_id ? 'Replying to a comment' : 'Commenting on the paper'),
    save_chat_as_paper: () => 'Turning this conversation into a paper',
  },
  dashboard: {
    add_dashboard_widget: (toolInput) => `Adding ${toolInput?.type ?? ''} widget: ${toolInput?.title ?? ''}`.trim(),
    update_dashboard_widget: () => 'Updating dashboard widget',
    remove_dashboard_widget: () => 'Removing dashboard widget',
    validate_dashboard_widgets: () => 'Validating dashboard widgets',
  },
  certification: {
    submit_certification_review: () => 'Submitting certification review',
    apply_certification_proposal: () => 'Applying the reviewer\'s fix',
  },
  'workflow-builder': {
    create_workflow: (toolInput) => `Creating workflow "${toolInput?.name ?? ''}"`.trim(),
    update_workflow: () => 'Updating workflow',
    list_available_tools: () => 'Listing available tools',
    write_app_files: (toolInput) => {
      const files = Array.isArray(toolInput?.files) ? (toolInput.files as Array<{ path?: string }>) : [];
      const names = files.map((f) => String(f.path ?? '').split('/').pop()).filter(Boolean);
      if (names.length === 0) return 'Updating app files';
      return `Writing ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3} more` : ''}`;
    },
    read_app_files: () => 'Reading app files',
    save_app_query: (toolInput) => `Saving query ${toolInput?.name ?? ''}`.trim(),
    delete_app_query: (toolInput) => `Removing query ${toolInput?.name ?? ''}`.trim(),
  },
};
