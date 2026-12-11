import type { SVGProps } from 'react';
import { ICON_PATHS, type IconName } from './paths.generated';

export type { IconName };

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children' | 'name'> & {
  name: IconName;
  /** Drawn on a 24px grid. Use 16, 20 or 24 in UI and 48 for display; avoid 32 and anything under 16. */
  size?: number;
  /** Accessible name. Leave it out when the icon sits next to text that already says what it is. */
  title?: string;
};

/**
 * Query's icon set. Icons are filled shapes, not strokes, so color them with
 * `color` / `currentColor`; `stroke` and `strokeWidth` have no effect.
 * Source and rules: design/icons/.
 */
export function Icon({ name, size = 16, title, ...rest }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      focusable="false"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <path fillRule="evenodd" d={ICON_PATHS[name]} />
    </svg>
  );
}
