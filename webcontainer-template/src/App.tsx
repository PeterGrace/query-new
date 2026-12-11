import { Sparkles } from 'lucide-react';
import { Page, Card, useHost } from './qn';

/** Placeholder until the builder writes this workflow's app. */
export default function App() {
  const { workflow } = useHost();
  return (
    <Page title={workflow?.name ?? 'Your app'} subtitle="Live in a WebContainer" icon={<Sparkles className="size-4" />}>
      <Card className="p-10 text-center">
        <div className="space-y-2">
          <p className="text-lg font-semibold tracking-tight">Your app is booting up</p>
          <p className="text-sm text-muted-foreground">
            Describe what you want in the builder chat and it will appear here, live.
          </p>
        </div>
      </Card>
    </Page>
  );
}
