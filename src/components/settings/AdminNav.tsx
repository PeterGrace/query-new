'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { settingsHref } from '@/app/settings/tabs';

export interface AdminNavLink {
  href: string;
  label: string;
}

/** Settings → Admin's left nav. The server passes only the entries the viewer's role sees. */
export function AdminNav({ items }: { items: readonly AdminNavLink[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="w-full @3xl:w-52 @3xl:shrink-0 space-y-1">
      <Link
        href={settingsHref('organization')}
        className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Settings
      </Link>
      <ul className="flex flex-wrap gap-1 @3xl:flex-col">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'block rounded-md px-3 py-2 text-sm hover:bg-muted',
                  active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
