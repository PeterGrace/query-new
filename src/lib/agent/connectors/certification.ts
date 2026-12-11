import {
  applyCertificationProposalSchema,
  certificationFixTools,
  certificationTools,
  executeApplyCertificationProposal,
  executeSubmitCertificationReview,
  submitCertificationReviewSchema,
} from '../tools/certification';
import { builtinHealth } from './health';
import { unknownTool, type Connector } from './types';

/** Dashboard certification: the reviewer's submit tool and the fix run's apply tool. */
export const certificationConnector: Connector = {
  type: 'certification',
  tools: [...certificationTools, ...certificationFixTools],
  promptSection: () => undefined,
  async execute(name, toolInput, { runId, dashboardId, orgId, connectionId, userId, snowflakeConnection, connections, signal }) {
    switch (name) {
      case 'apply_certification_proposal': {
        const args = applyCertificationProposalSchema.parse(toolInput);
        return { type: 'data', data: await executeApplyCertificationProposal(args, { runId, dashboardId, orgId, connectionId, userId, snowflakeConnection, connections, signal }) };
      }
      case 'submit_certification_review': {
        const args = submitCertificationReviewSchema.parse(toolInput);
        return { type: 'data', data: await executeSubmitCertificationReview(args, { runId, dashboardId, orgId, connectionId, connections }) };
      }
      default:
        return unknownTool(name);
    }
  },
  health: builtinHealth,
};
