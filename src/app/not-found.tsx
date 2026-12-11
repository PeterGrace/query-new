import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <AppShell>
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <h1 className="text-3xl font-bold">Page not found</h1>
          <p className="text-muted-foreground">This page doesn&apos;t exist, or it has moved.</p>
          <Button asChild>
            <Link href="/">Go home</Link>
          </Button>
        </div>
      </div>
    </AppShell>
  );
}
