// Node type colors and the theme colors the canvas needs. The page's colors are CSS custom properties
// (styles.css); the WebGL canvas can't read CSS, so it reads them here and again when the theme flips.

export const GHOST_TYPE = '(ghost)';

// Mid-tone hues that hold up on both the light and the dark background. The most common types get the
// first, most distinct ones.
const PALETTE = [
  '#4f7cff', // blue
  '#f0883e', // orange
  '#2fb5a6', // teal
  '#e5534b', // red
  '#a371f7', // violet
  '#57ab5a', // green
  '#d4a72c', // amber
  '#ec6cb9', // pink
  '#6cb6ff', // sky
  '#a07e5e', // brown
  '#c96198', // plum
  '#8ddb8c', // mint
];

const typeColor = new Map<string, string>();
export function colorFor(type: string) {
  if (type === GHOST_TYPE) return theme.ghost;
  if (!typeColor.has(type)) typeColor.set(type, PALETTE[typeColor.size % PALETTE.length]);
  return typeColor.get(type)!;
}

export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  edge: string;
  edgeStrong: string;
  dimNode: string;
  dimLabel: string;
  ghost: string;
}
export let theme: Theme = readTheme();

function readTheme(): Theme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    bg: v('--canvas'),
    surface: v('--surface'),
    fg: v('--fg'),
    muted: v('--fg-muted'),
    edge: v('--edge'),
    edgeStrong: v('--edge-strong'),
    dimNode: v('--dim-node'),
    dimLabel: v('--dim-label'),
    ghost: v('--ghost'),
  };
}

/** Calls `onChange` after the system switches between light and dark. */
export function watchTheme(onChange: () => void) {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    theme = readTheme();
    onChange();
  });
}

/** `color` blended toward `base`: amount 0 is `base`, 1 is `color`. Both are #rrggbb. */
export function mix(color: string, base: string, amount: number) {
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const a = parse(color);
  const b = parse(base);
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return color;
  return `#${a
    .map((c, i) =>
      Math.round(b[i] + (c - b[i]) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
