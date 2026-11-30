/**
 * Kirana Ledger Theme: Midnight Sapphire & Vivid Emerald
 * Clean slate-50 canvas (#F8FAFC), crisp pure white cards (#FFFFFF),
 * commanding midnight slate (#0F172A) brand primary, and vibrant cobalt & emerald accents.
 */

export const colors = {
  // Brand & Accent Colors (Midnight Slate & Royal Cobalt)
  brand: {
    primary: '#0F172A', // Midnight Slate Ink
    primaryDark: '#020617', // Deep Obsidian
    primaryLight: '#EFF6FF', // Soft Ice Blue tint
    accent: '#2563EB', // Royal Cobalt Blue
    accentLight: '#DBEAFE', // Light Cobalt tint
    accentDark: '#1D4ED8', // Deep Royal Blue
    amber: '#D97706', // Warm Amber / Saffron
    amberDark: '#B45309', // High contrast amber text
    amberLight: '#FEF3C7', // Soft warm amber tint
  },

  // Financial & Operational Semantics (WCAG AA on #FFFFFF)
  financial: {
    sales: '#059669', // Vivid Emerald Green
    profit: '#059669',
    expense: '#E11D48', // Rose Crimson
    debt: '#D97706', // Amber Gold
    creditGiven: '#D97706',
    paymentReceived: '#059669',
  },

  // Status Dots & Indicators
  status: {
    synced: '#10B981',
    syncing: '#2563EB',
    offline: '#F59E0B',
    attention: '#F59E0B',
    error: '#EF4444',
    inStock: '#10B981',
    lowStock: '#F59E0B',
    outOfStock: '#EF4444',
  },

  // Surfaces & Backgrounds (Crisp Slate Canvas + Pure White Cards)
  surface: {
    background: '#F8FAFC', // Slate 50 canvas
    backgroundBottom: '#F8FAFC',
    card: '#FFFFFF',
    cardWarm: '#FFFFFF',
    cardElevated: '#FFFFFF',
    input: '#F1F5F9', // Slate 100 raised surface
    border: 'rgba(15, 23, 42, 0.08)',
    borderLight: 'rgba(15, 23, 42, 0.05)',
    divider: 'rgba(15, 23, 42, 0.08)',
    overlay: 'rgba(15, 23, 42, 0.50)',
    tabTrack: '#F1F5F9',
    tabPill: '#FFFFFF',
  },

  // Border shortcut
  border: {
    subtle: 'rgba(15, 23, 42, 0.06)',
    default: 'rgba(15, 23, 42, 0.10)',
  },

  // Bottom Navigation Bar (Midnight Slate Dock + Royal Blue Active Pill)
  dock: {
    background: '#0F172A',
    backgroundGradientEnd: '#0F172A',
    activePill: '#2563EB',
    activeText: '#FFFFFF',
    inactiveText: '#94A3B8',
  },

  // Text & Typography Contrast (WCAG AA+)
  text: {
    primary: '#0F172A',
    secondary: '#475569',
    muted: '#94A3B8',
    inverse: '#FFFFFF',
    brand: '#0F172A',
    accent: '#2563EB',
  },
} as const;

export type Colors = typeof colors;
