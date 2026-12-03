import { Modal, View, Text, TouchableOpacity, StyleSheet, Linking, Platform } from 'react-native';
import { theme } from '../../theme/tokens';

interface UpdateRequiredModalProps {
  visible: boolean;
  pendingOpsCount: number;
  onContinueOffline: () => void;
}

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.storeledger.app';

/**
 * UpdateRequiredModal (§FE-17)
 * Shown when the server rejects sync with HTTP 426 UPGRADE_REQUIRED.
 * Stops syncing without wiping local SQLite data or pending outbox ops.
 */
export function UpdateRequiredModal({
  visible,
  pendingOpsCount,
  onContinueOffline,
}: UpdateRequiredModalProps) {
  const handleOpenStore = async () => {
    try {
      await Linking.openURL(PLAY_STORE_URL);
    } catch {
      // Ignore if store cannot be opened
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent statusBarTranslucent>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>NEW VERSION REQUIRED</Text>
          </View>

          <Text style={styles.title}>Please upgrade Store Ledger</Text>
          <Text style={styles.body}>
            This app version is no longer compatible with the sync server (Protocol 426). Syncing
            has been paused to protect your shop records.
          </Text>

          <View style={styles.safeBox}>
            <Text style={styles.safeTitle}>Your local data is completely safe</Text>
            <Text style={styles.safeBody}>
              Nothing has been deleted.{' '}
              {pendingOpsCount > 0
                ? `${pendingOpsCount} pending change${pendingOpsCount === 1 ? '' : 's'} will sync automatically after you upgrade.`
                : 'All saved bills, stock, and customer balances remain on this phone.'}
            </Text>
          </View>

          {Platform.OS === 'android' ? (
            <TouchableOpacity style={styles.primaryBtn} onPress={handleOpenStore} activeOpacity={0.85}>
              <Text style={styles.primaryBtnText}>Get Latest Version</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity style={styles.secondaryBtn} onPress={onContinueOffline} activeOpacity={0.8}>
            <Text style={styles.secondaryBtnText}>Continue Offline (Sync Paused)</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 12,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: theme.colors.text.secondary,
    marginBottom: 16,
  },
  safeBox: {
    backgroundColor: '#EFE9DF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    marginBottom: 18,
  },
  safeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
    marginBottom: 4,
  },
  safeBody: {
    fontSize: 12,
    lineHeight: 18,
    color: '#9A3412',
  },
  primaryBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
  },
  secondaryBtnText: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
});
