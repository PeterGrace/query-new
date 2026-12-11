import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  // `touch-manipulation` opts out of double-tap-to-zoom on the element, which is
  // what causes the ~300ms delay between tapping a button and it reacting.
  "inline-flex shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-field text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40",
        outline:
          "border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary-text underline-offset-4 hover:underline",
        // The composer's toolbar buttons: a quiet glyph on a muted hover.
        toolbar: "text-icon hover:bg-muted",
        // The quiet pill under an answer (Copy, Ask Data Team, View SQL Query).
        chip: "rounded-full border border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
      },
      // Every size steps up below `md` and back down at `md`. A 36px `icon`
      // button is comfortable under a mouse and a coin-toss under a thumb, and
      // `sm`/`icon` alone account for most of the buttons in the app — so the
      // touch floor belongs here rather than in ~120 call sites.
      //
      // This is a comfort trade-off, not a conformance fix. Every variant
      // already cleared WCAG 2.5.8 Target Size (Minimum, level AA) at 24x24
      // before the bump, and most still don't reach the 44x44 of 2.5.5 at
      // level AAA (mobile: default 40, sm 36, xs 28, icon 40; only `lg` hits
      // 44). Bigger targets mean fewer mis-taps; they don't move the app from
      // failing to passing.
      size: {
        // `has-[>svg]` assumes the icon leads the label: the narrower side is
        // the left. A trailing-icon or icon-only button evens it out itself.
        default: "h-10 px-3.5 py-2 has-[>svg]:pr-3 has-[>svg]:pl-2.5 md:h-9",
        xs: "h-7 gap-1 px-2 text-xs has-[>svg]:px-1.5 md:h-6 [&_svg:not([class*='size-'])]:size-3",
        // The answer's action pills: 24px from md up, like xs, with more room inside.
        chip: "h-7 gap-1.5 px-2.5 text-xs md:h-6 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-9 px-3 has-[>svg]:px-2.5 md:h-8",
        lg: "h-11 px-6 has-[>svg]:px-4 md:h-10",
        icon: "size-10 rounded-full md:size-9",
        "icon-xs": "size-7 rounded-full md:size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-9 rounded-full md:size-8",
        "icon-lg": "size-11 rounded-full md:size-10",
        // The composer's toolbar (36px) and send/stop (40px): one size at
        // every width, so they don't step down at `md` like the sizes above.
        round: "size-9 rounded-full",
        // Beside a form field (36px, an Input's height), as in a list page's
        // search toolbar: `sm` at every width, so it doesn't step down at `md`.
        field: "h-9 px-3 has-[>svg]:pl-2.5",
        "round-lg": "size-10 rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
