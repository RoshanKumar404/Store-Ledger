import { theme } from '../theme/tokens';

export interface StatusChipProps {
  label: string;
  count?: number;
  isActive?: boolean;
  variant?: 'neutral' | 'inStock' | 'lowStock' | 'outOfStock' | 'sync';
  onPress?: () => void;
}

export interface StatusChipStyleDescriptor {
  container: Record<string, unknown>;
  labelText: Record<string, unknown>;
}

/**
 * Filter Chip & Status Pill Component Descriptor
 * Inspired by screenshot 3 filter chips (All, In stock, Low, Out of stock).
 */
export function getStatusChipStyles(
  isActive = false,
  variant: StatusChipProps['variant'] = 'neutral',
): StatusChipStyleDescriptor {
  let backgroundColor: string = isActive ? theme.colors.brand.primary : theme.colors.surface.card;
  let textColor: string = isActive ? theme.colors.text.inverse : theme.colors.text.secondary;
  let borderColor: string = isActive ? theme.colors.brand.primary : theme.colors.surface.border;

  if (variant === 'inStock') {
    backgroundColor = isActive ? theme.colors.status.inStock : '#ECFDF5';
    textColor = isActive ? theme.colors.text.primary : '#047857';
    borderColor = isActive ? theme.colors.status.inStock : theme.colors.surface.border;
  } else if (variant === 'lowStock') {
    backgroundColor = isActive ? theme.colors.status.lowStock : theme.colors.brand.amberLight;
    textColor = isActive ? theme.colors.text.primary : theme.colors.brand.amberDark;
    borderColor = isActive ? theme.colors.status.lowStock : theme.colors.surface.border;
  } else if (variant === 'outOfStock') {
    backgroundColor = isActive ? theme.colors.status.outOfStock : '#FEF2F2';
    textColor = isActive ? theme.colors.text.inverse : '#B91C1C';
    borderColor = isActive ? theme.colors.status.outOfStock : theme.colors.surface.border;
  }

  return {
    container: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: theme.spacing.xs,
      paddingHorizontal: theme.spacing.md,
      borderRadius: theme.radii.sm,
      backgroundColor,
      borderWidth: 1,
      borderColor,
      marginRight: theme.spacing.sm,
    },
    labelText: {
      fontFamily: isActive
        ? theme.typography.fontFamily.semiBold
        : theme.typography.fontFamily.medium,
      fontSize: theme.typography.fontSize.callout,
      fontWeight: isActive
        ? theme.typography.fontWeight.semiBold
        : theme.typography.fontWeight.medium,
      color: textColor,
    },
  };
}
