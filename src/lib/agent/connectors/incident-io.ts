import {
  incidentIoTools,
  executeListIncidents,
  executeGetIncident,
  executeGetIncidentUpdates,
  executeGetIncidentStats,
  listIncidentsSchema,
  getIncidentSchema,
  getIncidentUpdatesSchema,
  getIncidentStatsSchema,
} from '../tools/incident-io';
import { configOrEnvHealth, unsetEnv } from './health';
import { connectorSettings } from './settings';
import { unknownTool, type Connector } from './types';

export const incidentIoConnector: Connector = {
  type: 'incident-io',
  tools: incidentIoTools,
  concurrencySafe: ['list_incidents', 'get_incident', 'get_incident_updates', 'get_incident_stats'],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors }) {
    const settings = connectorSettings(connectors, 'incidentIo');
    switch (name) {
      case 'list_incidents':
        return { type: 'data', data: await executeListIncidents(listIncidentsSchema.parse(toolInput), settings) };
      case 'get_incident':
        return { type: 'data', data: await executeGetIncident(getIncidentSchema.parse(toolInput), settings) };
      case 'get_incident_updates':
        return { type: 'data', data: await executeGetIncidentUpdates(getIncidentUpdatesSchema.parse(toolInput), settings) };
      case 'get_incident_stats':
        return { type: 'data', data: await executeGetIncidentStats(getIncidentStatsSchema.parse(toolInput), settings) };
      default:
        return unknownTool(name);
    }
  },
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'incidentIo', () => unsetEnv('INCIDENT_IO_API_KEY'), deploymentEnv),
};
