import { notFound } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { CustomerDocMarkdown } from '@/components/settings/CustomerDocMarkdown';
import { readCustomerDoc } from '@/lib/docs/customer-docs';
import { requireAdminPage } from '../../access';

export const dynamic = 'force-dynamic';

// The org config docs, for whoever may edit the config files (any admin).
export default async function CustomerDocPage({ params }: { params: Promise<{ doc: string }> }) {
  await requireAdminPage();
  const markdown = await readCustomerDoc((await params).doc);
  if (markdown === null) notFound();

  return (
    <Card>
      <CardContent className="pt-6">
        <CustomerDocMarkdown markdown={markdown} />
      </CardContent>
    </Card>
  );
}
