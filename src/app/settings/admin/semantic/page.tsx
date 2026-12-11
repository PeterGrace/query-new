import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SemanticLayerEditor } from '@/components/settings/SemanticLayerEditor';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function SemanticLayerPage() {
  await requireAdminPage('/settings/admin/semantic');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Semantic layer</CardTitle>
        <CardDescription>
          The cubes, metrics, routing rules, glossary, reference queries and prompt wording the agent answers from (semantic.yaml), item by
          item. Each save is checked like an import and applies to the next run.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <SemanticLayerEditor />
      </CardContent>
    </Card>
  );
}
