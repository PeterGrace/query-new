import * as React from "react"
import { Search } from "lucide-react"

import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"

// An Input with a leading search glyph. `className` places the wrapper in its
// row (width, flex); the field itself always looks the same. `children` render
// after the field, for a trailing adornment such as a spinner.
function SearchInput({ className, children, ...props }: React.ComponentProps<"input">) {
  return (
    <div data-slot="search-input" className={cn("relative", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input className={cn("pl-9", children != null && "pr-9")} {...props} />
      {children}
    </div>
  )
}

export { SearchInput }
