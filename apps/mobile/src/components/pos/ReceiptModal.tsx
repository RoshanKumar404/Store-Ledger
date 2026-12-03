import { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  StyleSheet,
  SafeAreaView,
} from 'react-native';
import { formatMoney, formatQty, formatDateTimeIst } from '@kirana/shared';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import {
  buildBillRenderData,
  getLocalShopProfile,
  shareBillPdf,
  printBill,
} from '../../services/bill-export.service';

type BillData = NonNullable<Awaited<ReturnType<typeof buildBillRenderData>>>;
type ShopProfileData = Awaited<ReturnType<typeof getLocalShopProfile>>;

interface ReceiptModalProps {
  visible: boolean;
  saleId: string | null;
  onClose: () => void;
}

/**
 * Post-checkout & standalone Receipt screen (§FE-42, v3.1 §4).
 * Never displays cost, profit, flags, or review status.
 */
export function ReceiptModal({ visible, saleId, onClose }: ReceiptModalProps) {
  const [bill, setBill] = useState<BillData | null>(null);
  const [profile, setProfile] = useState<ShopProfileData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'share' | 'print' | null>(null);

  useEffect(() => {
    if (!visible || !saleId) {
      setBill(null);
      return;
    }
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const db = await getDatabase();
        const [billData, shopProfile] = await Promise.all([
          buildBillRenderData(db, saleId),
          getLocalShopProfile(db),
        ]);
        if (active) {
          setBill(billData);
          setProfile(shopProfile);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, saleId]);

  const handleShare = async () => {
    if (!bill || !profile || busyAction) return;
    setBusyAction('share');
    try {
      await shareBillPdf(bill, profile);
    } catch (err: any) {
      Alert.alert('Share Failed', err?.message || 'Unable to generate bill PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrint = async () => {
    if (!bill || !profile || busyAction) return;
    setBusyAction('print');
    try {
      await printBill(bill, profile);
    } catch (err: any) {
      Alert.alert('Print Failed', err?.message || 'Unable to print bill.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Receipt</Text>
          <TouchableOpacity onPress={onClose} style={styles.doneBtn} activeOpacity={0.8}>
            <Text style={styles.doneBtnText}>Done</Text>
          </TouchableOpacity>
        </View>

        {loading || !bill || !profile ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.receiptCard}>
              {bill.cancelled ? (
                <View style={styles.cancelledBanner}>
                  <Text style={styles.cancelledText}>CANCELLED</Text>
                </View>
              ) : null}

              <Text style={styles.shopName}>{profile.name}</Text>
              {profile.address ? <Text style={styles.shopMeta}>{profile.address}</Text> : null}
              {profile.phone ? <Text style={styles.shopMeta}>Ph: {profile.phone}</Text> : null}
              {profile.gstin ? <Text style={styles.shopMeta}>GSTIN: {profile.gstin}</Text> : null}

              <View style={styles.divider} />

              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Bill No</Text>
                <Text style={styles.metaValue}>{bill.billNo}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Date (IST)</Text>
                <Text style={styles.metaValue}>{formatDateTimeIst(bill.soldAt)}</Text>
              </View>
              {bill.customerName ? (
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Customer</Text>
                  <Text style={styles.metaValue}>
                    {bill.customerName}
                    {bill.customerNo ? ` (${bill.customerNo})` : ''}
                  </Text>
                </View>
              ) : null}
              {bill.customerPhone ? (
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Phone</Text>
                  <Text style={styles.metaValue}>{bill.customerPhone}</Text>
                </View>
              ) : null}

              <View style={styles.divider} />

              {bill.items.map((item, idx) => (
                <View key={`${item.name}-${idx}`} style={styles.itemRow}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <Text style={styles.itemSub}>
                      {formatQty(item.qtyMilli, item.unit)} × {formatMoney(item.unitPricePaise)}
                    </Text>
                  </View>
                  <Text style={styles.itemTotal}>{formatMoney(item.lineTotalPaise)}</Text>
                </View>
              ))}

              <View style={styles.divider} />

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Total</Text>
                <Text style={styles.totalValue}>{formatMoney(bill.totalPaise)}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Payment</Text>
                <Text style={styles.metaValue}>
                  {bill.payment === 'CREDIT'
                    ? `Credit (${formatMoney(bill.totalPaise)} on credit)`
                    : bill.payment}
                </Text>
              </View>
              {profile.bill_show_staff && bill.staffName ? (
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Served by</Text>
                  <Text style={styles.metaValue}>{bill.staffName}</Text>
                </View>
              ) : null}
              {profile.bill_footer ? (
                <Text style={styles.footer}>{profile.bill_footer}</Text>
              ) : null}
            </View>

            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleShare}
                disabled={busyAction !== null}
                activeOpacity={0.85}
              >
                <Text style={styles.primaryBtnText}>
                  {busyAction === 'share' ? 'Preparing PDF...' : 'Share PDF'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={handlePrint}
                disabled={busyAction !== null}
                activeOpacity={0.85}
              >
                <Text style={styles.secondaryBtnText}>
                  {busyAction === 'print' ? 'Printing...' : 'Print'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  doneBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  receiptCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cancelledBanner: {
    alignSelf: 'center',
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 10,
  },
  cancelledText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
  },
  shopName: {
    fontSize: 18,
    fontWeight: '800',
    color: theme.colors.text.primary,
    textAlign: 'center',
  },
  shopMeta: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    marginTop: 2,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: '#CBD5E1',
    borderStyle: 'dashed',
    marginVertical: 12,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  metaLabel: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  itemSub: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  itemTotal: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  totalValue: {
    fontSize: 18,
    fontWeight: '800',
    color: theme.colors.brand.primary,
  },
  footer: {
    marginTop: 14,
    textAlign: 'center',
    fontSize: 12,
    color: theme.colors.text.muted,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: '700',
  },
});
