import * as React from 'react';
import Link from 'next/link';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * The rows of the history panel's menu (New chat, Search, Notifications,
 * Dashboards, Apps) and its footer: a 16px glyph and a label, on the same
 * columns as the brand mark and name above and the section headers below.
 * Collapsed to the icon rail, only the glyph shows; the label stays for screen
 * readers and a tooltip names it for the mouse and keyboard focus. The glyph's
 * centre is 20px into the row both ways (12px padding + 8px, or centred in
 * 40px), so opening and closing the panel never moves it.
 *
 * 40px tall below md, where the panel is a touch overlay; 36px from md up.
 */
function rowClass(collapsed: boolean, className?: string) {
  return cn(
    'relative flex h-10 shrink-0 items-center gap-2.5 rounded-lg text-sm font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent md:h-9 [&_svg]:size-4 [&_svg]:shrink-0',
    collapsed ? 'w-10 justify-center' : 'w-full px-3',
    className,
  );
}

interface RowContentProps {
  icon: React.ReactNode;
  label: string;
  collapsed?: boolean;
  /** After the label, e.g. a count. Absolutely placed ones (a dot) suit the rail. */
  children?: React.ReactNode;
}

function RowContent({ icon, label, collapsed = false, children }: RowContentProps) {
  return (
    <>
      {icon}
      <span className={collapsed ? 'sr-only' : 'truncate'}>{label}</span>
      {children}
    </>
  );
}

/**
 * In the rail, names the row beside it; expanded, the label is already there,
 * so it never opens. Always rendered, so toggling the rail keeps the same
 * element tree and a focused row keeps its focus.
 */
function RailTooltip({ label, collapsed, children }: { label: string; collapsed: boolean; children: React.ReactElement }) {
  const [open, setOpen] = React.useState(false);
  // Radix swallows a close that matches the held-closed prop, so while
  // expanded the state must never go true, or the rail would open it stale.
  if (!collapsed && open) setOpen(false);
  return (
    <Tooltip open={collapsed && open} onOpenChange={(next) => setOpen(collapsed && next)}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function SidebarNavLink({
  href,
  icon,
  label,
  collapsed = false,
  className,
  children,
  ...props
}: RowContentProps & Omit<React.ComponentProps<typeof Link>, 'children'>) {
  return (
    <RailTooltip label={label} collapsed={collapsed}>
      <Link href={href} className={rowClass(collapsed, className)} {...props}>
        <RowContent icon={icon} label={label} collapsed={collapsed}>
          {children}
        </RowContent>
      </Link>
    </RailTooltip>
  );
}

/** A button row; spreads its props, so it works as a Radix `asChild` trigger. */
export function SidebarNavButton({
  icon,
  label,
  collapsed = false,
  className,
  children,
  ...props
}: RowContentProps & Omit<React.ComponentProps<'button'>, 'children'>) {
  return (
    <RailTooltip label={label} collapsed={collapsed}>
      <button type="button" className={rowClass(collapsed, className)} {...props}>
        <RowContent icon={icon} label={label} collapsed={collapsed}>
          {children}
        </RowContent>
      </button>
    </RailTooltip>
  );
}
