/**
 * Kirana Ledger Theme: Warm Paper & Ink (Unslop Direction)
 * Calm, exact, warm — inspired by paper khata ledgers, wooden shop counters, and thermal bills.
 * Warm ledger paper canvas (#F7F4EE), off-white cards (#FDFBF7), deep ink (#1F1B16),
 * and a single Ledger Terracotta accent (#C2410C) with WCAG AA+ contrast.
 */

export const colors = {
  // Brand & Accent Colors (Ink & Ledger Terracotta)
  brand: {
    primary: '#1F1B16', // Deep Ledger Ink
    primaryDark: '#12100D', // Deepest Ink
    primaryLight: '#EFE9DF', // Raised Warm Paper tint
    accent: '#C2410C', // Ledger Terracotta (5.2:1 contrast with white)
    accentLight: '#FFEDD5', // Soft Terracotta tint
    accentDark: '#9A3412', // Deep Terracotta
    amber: '#B45309', // Warm Udhaar Amber
    amberDark: '#92400E', // High contrast amber text
    amberLight: '#FEF3C7', // Soft amber tint
  },

  // Financial & Operational Semantics (WCAG AA on #FDFBF7)
  financial: {
    sales: '#EA580C', // Muted Positive Green
    profit: '#EA580C',
    expense: '#DC2626', // Crisp Crimson
    debt: '#B45309', // Udhaar Amber
    creditGiven: '#B45309',
    paymentReceived: '#EA580C',
  },

  // Status Dots & Indicators
  status: {
    synced: '#EA580C',
    syncing: '#C2410C',
    offline: '#B45309',
    attention: '#B45309',
    error: '#DC2626',
    inStock: '#EA580C',
    lowStock: '#B45309',
    outOfStock: '#DC2626',
    positive: '#15803D',
    positiveLight: '#DCFCE7',
    dangerLight: '#FEE2E2',
  },

  // Surfaces & Backgrounds (Warm Paper Ramp)
  surface: {
    background: '#F7F4EE', // Warm ledger paper
    backgroundBottom: '#F7F4EE',
    card: '#FDFBF7', // Crisp warm paper card
    cardWarm: '#FDFBF7',
    cardElevated: '#FFFFFF',
    input: '#EFE9DF', // Raised warm surface
    chartFill: 'rgba(194, 65, 12, 0.11)',
    border: 'rgba(31, 27, 22, 0.08)',
    borderLight: 'rgba(31, 27, 22, 0.05)',
    divider: 'rgba(31, 27, 22, 0.08)',
    overlay: 'rgba(18, 16, 13, 0.55)',
    tabTrack: '#EFE9DF',
    tabPill: '#FDFBF7',
  },

  // Border shortcut (8% ink hairline)
  border: {
    subtle: 'rgba(31, 27, 22, 0.06)',
    default: 'rgba(31, 27, 22, 0.10)',
  },

  // Bottom Navigation Bar (Quiet Ink Dock + Terracotta Active Pill)
  dock: {
    background: '#1F1B16',
    backgroundGradientEnd: '#1F1B16',
    activePill: '#C2410C',
    activeText: '#FDFBF7',
    inactiveText: '#AAA398',
  },

  // Text & Typography Contrast (3-role Warm Ink Ramp)
  text: {
    primary: '#1F1B16',
    secondary: '#5E554A',
    muted: '#7B7266',
    inverse: '#FDFBF7',
    brand: '#1F1B16',
    accent: '#C2410C',
  },
} as const;

export type Colors = typeof colors;
