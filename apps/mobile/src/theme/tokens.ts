import { colors } from './colors';
import { typography } from './typography';
import { spacing, radii, shadows, hairlines } from './spacing';

export const theme = {
  colors,
  typography,
  spacing,
  radii,
  shadows,
  hairlines,
} as const;

export type Theme = typeof theme;

export * from './colors';
export * from './typography';
export * from './spacing';
