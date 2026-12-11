import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

// The composer's frame, shared by every place you type and send: the chat
// composer (InputArea), its loading skeleton, and the comment box. It sizes
// itself from its own width, not the viewport (`@container`, `@xl:` = 36rem),
// so a narrow panel gets the compact card and the home page the roomy one:
// 16px text, 20px padding, 20px radius and a 40px send when compact; 19px,
// 34px, 24px and 44px when roomy. Toolbar glyphs are 18px at both.

// Padding and min height of the field, so a skeleton can reserve the same box.
export const COMPOSER_FIELD_BOX = 'min-h-12 @xl:min-h-14 px-5 pt-4 pb-1 @xl:px-[34px] @xl:pt-6';
// Glyph size for toolbar buttons. `size-*` rather than `h-* w-*`: button.tsx
// sizes any svg without `size-` in its class to 16px.
export const COMPOSER_ICON = 'size-[18px] stroke-[1.6]';
// Send and stop: 40px, 44px in a roomy composer.
export const COMPOSER_ACTION = '@xl:size-11';

/**
 * The card: border and background, inside its own size container. The field
 * drops its own ring; focus keeps the light border and adds a soft halo in the
 * brand colour instead of a dark outline: the one visible focus cue the field
 * has (WCAG 2.4.7).
 */
export function ComposerShell({
  className,
  children,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div data-slot="composer" className="@container w-full" {...props}>
      <div
        className={cn(
          'rounded-composer @xl:rounded-composer-lg border border-input bg-card shadow-surface transition-[box-shadow] focus-within:ring-4 focus-within:ring-primary/20',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * The bare field. Its top follows the card's inner radius (less the 1px border)
 * so nothing it paints squares off the corners. Never below 16px: under that
 * iOS Safari zooms on focus and never zooms back out. `md:text-base` because
 * the primitive's `md:text-sm` survives tailwind-merge otherwise.
 */
export function ComposerField({ className, ...props }: React.ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      className={cn(
        COMPOSER_FIELD_BOX,
        'max-h-[40vh] resize-none rounded-t-[calc(var(--radius-composer)-1px)] @xl:rounded-t-[calc(var(--radius-composer-lg)-1px)] rounded-b-none border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 text-base md:text-base @xl:text-[19px] leading-[1.4] text-foreground',
        className,
      )}
      {...props}
    />
  );
}

/** The row under the field: secondary controls left, send right. */
export function ComposerToolbar({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex items-center gap-1 px-3 pb-2.5 @xl:gap-1.5 @xl:pl-6 @xl:pr-[22px] @xl:pb-3', className)}
      {...props}
    />
  );
}

/** The round send button: filled once there's something to send. */
export function ComposerSend({ className, children, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      size="round-lg"
      className={cn(
        COMPOSER_ACTION,
        // Dark's --border is a 10% white hairline, too faint for a button fill.
        'hover:bg-primary/85 disabled:opacity-100 disabled:bg-border dark:disabled:bg-input disabled:text-placeholder',
        className,
      )}
      {...props}
    >
      {children ?? <ArrowUpIcon className="size-5" />}
    </Button>
  );
}

function ArrowUpIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  );
}
