/**
 * Kirana Ledger Theme: Deep Emerald Forest & Warm Gold / Cream
 * Derived from modern financial & store ledger branding.
 * Commanding Deep Emerald (#0D4838) primary, Warm Gold (#D97706 / #EAA827) highlights,
 * crisp off-white canvas (#F4F7F6), and WCAG AA compliant typography.
 */

export const colors = {
  // Brand & Accent Colors (Deep Emerald & Warm Gold)
  brand: {
    primary: '#0D4838', // Deep Emerald Forest Green
    primaryDark: '#062E24', // Deep Obsidian Emerald
    primaryLight: '#E6F4F0', // Soft Ice Emerald tint
    accent: '#059669', // Vivid Emerald Green
    accentLight: '#D1FAE5', // Light Emerald tint
    accentDark: '#047857', // Deep Royal Emerald
    amber: '#D97706', // Warm Ledger Gold / Saffron
    amberDark: '#B45309', // High contrast gold text
    amberLight: '#FEF3C7', // Soft warm gold tint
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
    syncing: '#059669',
    offline: '#F59E0B',
    attention: '#F59E0B',
    error: '#EF4444',
    inStock: '#10B981',
    lowStock: '#F59E0B',
    outOfStock: '#EF4444',
  },

  // Surfaces & Backgrounds (Crisp Warm Canvas + Pure White Cards)
  surface: {
    background: '#F4F7F6', // Off-white warm slate canvas
    backgroundBottom: '#F4F7F6',
    card: '#FFFFFF',
    cardWarm: '#FFFDF7', // Subtle warm cream touch for cards
    cardElevated: '#FFFFFF',
    input: '#F1F5F9', // Slate 100 raised surface
    border: 'rgba(13, 72, 56, 0.10)',
    borderLight: 'rgba(13, 72, 56, 0.05)',
    divider: 'rgba(13, 72, 56, 0.08)',
    overlay: 'rgba(6, 46, 36, 0.55)',
    tabTrack: '#E6F4F0',
    tabPill: '#FFFFFF',
  },

  // Border shortcut
  border: {
    subtle: 'rgba(13, 72, 56, 0.06)',
    default: 'rgba(13, 72, 56, 0.12)',
  },

  // Bottom Navigation Bar (Deep Emerald Dock + Vivid Emerald Active Pill)
  dock: {
    background: '#062E24',
    backgroundGradientEnd: '#062E24',
    activePill: '#059669',
    activeText: '#FFFFFF',
    inactiveText: '#94A3B8',
  },

  // Text & Typography Contrast (WCAG AA+)
  text: {
    primary: '#0F172A',
    secondary: '#334155',
    muted: '#64748B',
    inverse: '#FFFFFF',
    brand: '#0D4838',
    accent: '#059669',
  },
} as const;

export type Colors = typeof colors;
