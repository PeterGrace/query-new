import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { LlmSettings } from '@/components/settings/LlmSettings';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function LlmSettingsPage() {
  await requireAdminPage('/settings/admin/llm');

  return (
    <Card>
      <CardHeader>
        <CardTitle>LLM</CardTitle>
        <CardDescription>
          The provider, API key and models the agent uses. Changes apply to the next run, without a restart.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LlmSettings />
      </CardContent>
    </Card>
  );
}
