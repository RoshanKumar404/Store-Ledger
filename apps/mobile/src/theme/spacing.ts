/**
 * Kirana Ledger Theme: 4px Spacing Grid, Nested Radii, and Quiet Hairline Depth
 */

export const spacing = {
  xxs: 4,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  dockHeight: 64,
  dockMarginBottom: 16,
  headerHeight: 60,
} as const;

export const radii = {
  none: 0,
  xs: 4,
  sm: 6,
  md: 10, // Controls, inputs, buttons
  lg: 12, // Cards
  xl: 16, // Panels, sheets
  card: 14, // Standard card border radius
  pill: 10, // Controls follow control radius (nested radius rule; not everything is a pill)
} as const;

export const shadows = {
  none: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  card: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  cardHover: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  button: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  buttonPrimary: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  dock: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 4,
  },
} as const;

/**
 * Quiet hairline borders (8% ink opacity)
 */
export const hairlines = {
  card: {
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.08)',
  },
  button: {
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.10)',
  },
  buttonPrimary: {
    borderWidth: 0,
  },
} as const;

export type Spacing = typeof spacing;
export type Radii = typeof radii;
export type Shadows = typeof shadows;
