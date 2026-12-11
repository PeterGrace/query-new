import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EvalsWorkspace } from '@/components/settings/EvalsWorkspace';
import { deploymentRepoCatalog } from '@/lib/evals/repo-cases';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

/** Whether the org sees the deployment pack's repo eval cases; an unreadable catalog shows the tab, with the API's error. */
function hasRepoCases(orgId: string): boolean {
  try {
    return deploymentRepoCatalog(orgId) !== null;
  } catch {
    return true;
  }
}

export default async function EvalsPage() {
  const { orgId } = await requireAdminPage('/settings/admin/evals');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Evals</CardTitle>
        <CardDescription>
          Run the questions in evals.yaml against your warehouse and LLM, and see which answers pass their checks and why. Compare a run with
          the one before it to catch a config change that broke an answer.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <EvalsWorkspace repoCases={hasRepoCases(orgId)} />
      </CardContent>
    </Card>
  );
}
