import { describe, expect, it } from 'vitest';
import { ALL_CONNECTOR_TYPES, builderTools, chatTools, dashboardTools } from './connectors/registry';
import { snowflakeConnector } from './connectors/snowflake';
import { withoutWarehouseTools } from './warehouse-tools';

const SQL_TOOLS = snowflakeConnector.tools.map((t) => t.name);

describe('withoutWarehouseTools', () => {
  it.each([
    ['chat', chatTools(ALL_CONNECTOR_TYPES)],
    ['dashboard', dashboardTools(ALL_CONNECTOR_TYPES)],
    ['builder', builderTools(ALL_CONNECTOR_TYPES)],
  ])('drops exactly the SQL tools from the %s tools', (_mode, tools) => {
    expect(SQL_TOOLS).toEqual(['list_tables', 'describe_table', 'run_sql']);
    const kept = withoutWarehouseTools(tools).map((t) => t.name);
    expect(kept).toEqual(tools.map((t) => t.name).filter((name) => !SQL_TOOLS.includes(name)));
    expect(kept.length).toBeGreaterThan(0);
  });
});
