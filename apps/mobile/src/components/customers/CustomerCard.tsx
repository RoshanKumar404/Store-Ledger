import React from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { theme } from '../../theme/tokens';
import type { CustomerWithBalance } from '../../db/repositories/interfaces/customer.interface';

interface CustomerCardProps {
  customer: CustomerWithBalance;
  onEdit?: (customer: CustomerWithBalance) => void;
  onPress?: (customer: CustomerWithBalance) => void;
  showBalance?: boolean;
}

/**
 * CustomerCard Component
 *
 * Performance Optimized: Wrapped in React.memo with shallow prop comparison
 * to eliminate layout recalculation and re-renders during customer list scrolling.
 * Zero emojis in design.
 */
export const CustomerCard = React.memo(function CustomerCard({
  customer,
  onEdit,
  onPress,
  showBalance = true,
}: CustomerCardProps) {
  const isOwing = customer.owed_paise > 0;
  const balanceRupees = (customer.owed_paise / 100).toFixed(2);
  const initial = customer.name.trim().charAt(0).toUpperCase() || 'C';

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={() => (onPress ? onPress(customer) : onEdit ? onEdit(customer) : undefined)}
      activeOpacity={0.85}
      disabled={!onPress && !onEdit}
    >
      <View style={styles.mainInfo}>
        <View style={styles.avatarPill}>
          <Text style={styles.avatarInitial}>{initial}</Text>
        </View>

        <View style={styles.detailsGroup}>
          <Text style={styles.customerName} numberOfLines={1}>
            {customer.name}
          </Text>

          {customer.phone ? (
            <Text style={styles.phoneText} numberOfLines={1}>
              {customer.phone}
            </Text>
          ) : (
            <Text style={styles.noPhoneText}>No phone recorded</Text>
          )}
        </View>
      </View>

      <View style={styles.balanceSection}>
        {showBalance ? (
          <View style={[styles.balancePill, isOwing ? styles.balancePillDebt : styles.balancePillSettled]}>
            <Text style={[styles.balanceAmount, isOwing ? styles.balanceAmountDebt : styles.balanceAmountSettled]}>
              ₹{balanceRupees}
            </Text>
            <Text style={[styles.balanceLabel, isOwing ? styles.balanceLabelDebt : styles.balanceLabelSettled]}>
              {isOwing ? 'Udhaar Due' : 'Settled'}
            </Text>
          </View>
        ) : null}

        {onPress ? (
          <TouchableOpacity
            style={styles.ledgerButton}
            onPress={() => onPress(customer)}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          >
            <Text style={styles.ledgerButtonText}>
              {isOwing ? 'Receive' : 'History'}
            </Text>
          </TouchableOpacity>
        ) : null}

        {onEdit ? (
          <TouchableOpacity
            style={styles.editButton}
            onPress={() => onEdit(customer)}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.editButtonText}>Edit</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </TouchableOpacity>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    borderCurve: 'continuous',
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...theme.shadows.card,
  },
  mainInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: theme.spacing.md,
  },
  avatarPill: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarInitial: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0369A1',
  },
  detailsGroup: {
    flex: 1,
  },
  customerName: {
    fontFamily: theme.typography.fontFamily.semiBold,
    fontSize: theme.typography.fontSize.body,
    fontWeight: theme.typography.fontWeight.semiBold,
    color: theme.colors.text.primary,
    marginBottom: 2,
  },
  phoneText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    fontFamily: 'monospace',
  },
  noPhoneText: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  balanceSection: {
    alignItems: 'flex-end',
  },
  balancePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.sm,
    borderCurve: 'continuous',
    alignItems: 'flex-end',
    marginBottom: 6,
  },
  balancePillDebt: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  balancePillSettled: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  balanceAmount: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  balanceAmountDebt: {
    color: '#92400E',
  },
  balanceAmountSettled: {
    color: '#065F46',
  },
  balanceLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  balanceLabelDebt: {
    color: '#B45309',
  },
  balanceLabelSettled: {
    color: '#047857',
  },
  ledgerButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.brand.primaryLight,
    borderWidth: 1,
    borderColor: theme.colors.brand.primary,
  },
  ledgerButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
  editButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.sm,
    borderCurve: 'continuous',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  editButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
});
