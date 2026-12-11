import type { Metadata } from 'next';
import { MarketingPage } from '@/components/marketing/MarketingPage';

export const metadata: Metadata = {
  title: 'query.new: ask your data anything',
  description: 'Query.new is the data agent your whole company shares.',
};

// The product marketing page. Reachable signed out (src/proxy.ts) and without
// the history panel (src/lib/sidebar.ts). Static: it reads no data.
export default function Page() {
  return <MarketingPage />;
}
