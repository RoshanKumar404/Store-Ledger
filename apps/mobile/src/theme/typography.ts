/**
 * Kirana Ledger Theme: Typography System
 * DM Sans scale with weights 400 and 500 (600 for rare emphasis).
 * Hierarchy comes from size and color, not heavy bolding.
 */

export const typography = {
  fontFamily: {
    regular: 'DMSans-Regular, Inter, system-ui, sans-serif',
    medium: 'DMSans-Medium, Inter-Medium, system-ui, sans-serif',
    semiBold: 'DMSans-SemiBold, Inter-SemiBold, system-ui, sans-serif',
    bold: 'DMSans-Bold, Inter-Bold, system-ui, sans-serif',
  },

  fontSize: {
    hero: 32, // Large KPI numbers
    title: 22, // Screen titles, section headers
    subtitle: 16, // Card titles, modal headers
    body: 15, // Standard input text, list rows
    callout: 14, // Secondary details, button text
    caption: 12, // Subtitles, timestamps, unit labels
    overline: 11, // Small labels
  },

  fontWeight: {
    regular: '400',
    medium: '500',
    semiBold: '600',
    bold: '700',
  },

  lineHeight: {
    hero: 36,
    title: 28,
    subtitle: 22,
    body: 22,
    callout: 20,
    caption: 16,
    overline: 16,
  },
} as const;

export type Typography = typeof typography;
