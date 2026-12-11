import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A page's link up to its parent. A fixed href rather than history.back(), so
 * it goes to the same place from a deep link or a new tab.
 */
export function BackLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn('inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground', className)}
    >
      <ArrowLeft className="size-4 shrink-0" />
      {children}
    </Link>
  );
}
