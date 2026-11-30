/**
 * Kirana Ledger Theme: Bazaar Saffron & Forest (Theme B)
 * Warm ivory canvas (#FAF7F2), crisp white cards (#FFFFFF),
 * deep forest green (#14532D) primary, and saffron (#D97706) secondary.
 */

export const colors = {
  // Brand & Accent Colors (Bazaar Saffron & Forest)
  brand: {
    primary: '#14532D', // Deep Forest Green
    primaryDark: '#0F3D21', // Darker forest for high-contrast text
    primaryLight: '#E9F5EE', // Soft sage tint
    accent: '#14532D',
    accentLight: '#E9F5EE',
    accentDark: '#0F3D21',
    amber: '#D97706', // Saffron / Marigold
    amberDark: '#B45309', // WCAG AA saffron text on white/cream
    amberLight: '#FEF3C7', // Warm saffron-cream tint
  },

  // Financial & Operational Semantics (WCAG AA on #FFFFFF)
  financial: {
    sales: '#14532D',
    profit: '#15803D',
    expense: '#B91C1C',
    debt: '#B45309',
    creditGiven: '#B45309',
    paymentReceived: '#14532D',
  },

  // Status Dots & Indicators
  status: {
    synced: '#16A34A',
    syncing: '#D97706',
    offline: '#D97706',
    attention: '#D97706',
    error: '#DC2626',
    inStock: '#16A34A',
    lowStock: '#D97706',
    outOfStock: '#DC2626',
  },

  // Surfaces & Backgrounds (Warm Ivory + White Cards)
  surface: {
    background: '#FAF7F2', // Warm ivory canvas
    backgroundBottom: '#FAF7F2',
    card: '#FFFFFF',
    cardWarm: '#FFFFFF',
    cardElevated: '#FFFFFF',
    input: '#F3EDE3', // Warm sand input/raised surface
    border: 'rgba(28, 25, 23, 0.10)',
    borderLight: 'rgba(28, 25, 23, 0.06)',
    divider: 'rgba(28, 25, 23, 0.10)',
    overlay: 'rgba(28, 25, 23, 0.45)',
    tabTrack: '#F3EDE3',
    tabPill: '#FFFFFF',
  },

  // Border shortcut
  border: {
    subtle: 'rgba(28, 25, 23, 0.08)',
    default: 'rgba(28, 25, 23, 0.12)',
  },

  // Bottom Navigation Bar (Forest Green Dock + Saffron-Cream Active Pill)
  dock: {
    background: '#14532D',
    backgroundGradientEnd: '#14532D',
    activePill: '#FEF3C7',
    activeText: '#14532D',
    inactiveText: '#E7E5E4',
  },

  // Text & Typography Contrast (Warm Stone Ink, WCAG AA+)
  text: {
    primary: '#1C1917',
    secondary: '#57534E',
    muted: '#78716C',
    inverse: '#FFFFFF',
    brand: '#14532D',
    accent: '#B45309',
  },
} as const;

export type Colors = typeof colors;
