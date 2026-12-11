import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// The theme's named radii and shadows (globals.css). Without them tailwind-merge
// can't tell `rounded-field` and `rounded-full` are the same property, so a
// caller's override wouldn't replace the primitive's class.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ["field", "menu", "surface", "composer", "composer-lg"],
      shadow: ["surface", "surface-focus"],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
