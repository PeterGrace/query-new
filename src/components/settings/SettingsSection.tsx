import { cn } from '@/lib/utils';

interface SettingsSectionProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** One control (a link button, Sign Out) set beside the header, at the width every action shares. */
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

/**
 * One group of settings in a Settings tab: flat, with a divider between it and
 * the next (the tab panel draws it). The first section's top padding lines its
 * title up with the first tab of the menu beside it.
 */
export function SettingsSection({ title, description, action, children, className }: SettingsSectionProps) {
  return (
    <section className={cn('flex flex-col gap-6 py-8 first:pt-2.5', className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="leading-none font-semibold">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0 *:w-34">{action}</div>}
      </div>
      {children}
    </section>
  );
}
