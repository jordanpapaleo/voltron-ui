// One `icon()` factory for the inline-SVG icon sets (chat, code): Unicons
// paths (Apache-2.0, IconScout), so no tool depends on an app's icon bundle.
// "uil:angle-down" is the core AngleDownIcon.

export type IconProps = { className?: string };

export function icon(d: string) {
  return function Icon({ className = "h-4 w-4" }: IconProps) {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d={d} />
      </svg>
    );
  };
}

/** uil:angle-right */
export const AngleRightIcon = icon(
  "m14.83 11.29l-4.24-4.24a1 1 0 0 0-1.42 0a1 1 0 0 0 0 1.41L12.71 12l-3.54 3.54a1 1 0 0 0 0 1.41a1 1 0 0 0 .71.29a1 1 0 0 0 .71-.29l4.24-4.24a1 1 0 0 0 0-1.42",
);

/** uil:times */
export const TimesIcon = icon(
  "m13.41 12l4.3-4.29a1 1 0 1 0-1.42-1.42L12 10.59l-4.29-4.3a1 1 0 0 0-1.42 1.42l4.3 4.29l-4.3 4.29a1 1 0 0 0 0 1.42a1 1 0 0 0 1.42 0l4.29-4.3l4.29 4.3a1 1 0 0 0 1.42 0a1 1 0 0 0 0-1.42Z",
);
