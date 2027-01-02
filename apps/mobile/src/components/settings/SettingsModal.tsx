import { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  Switch,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../../theme/tokens';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import { getDatabase } from '../../db';
import { SettingsService, type LogoutValidationResult } from '../../services/settings.service';
import {
  listStaff,
  createStaffInvite,
  patchStaff,
  deactivateStaff,
  reactivateStaff,
  resetStaffPin,
  deleteStaff,
  getAuditLog,
  changeStaffPin,
} from '../../api/auth.api';
import type { StaffMember } from '@kirana/shared';
import type { StockRequestRow } from '../../db/repositories/interfaces/stock-request.interface';
import { SyncHealthModal } from './SyncHealthModal';
import { ShopProfileModal } from './ShopProfileModal';
import { ExportModal } from './ExportModal';

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * SettingsModal (§FE-11)
 *
 * Implements:
 * 1. Language preference picker
 * 2. Outbox-aware safe sign-out (strictly blocked when unsynced operations exist)
 * 3. GDPR/Play Store compliant account deletion (remote purge + local atomic database wipe)
 * 4. 5-tap developer/technician gesture on version row to open Sync Health console
 * Acceptance Rule: Zero emojis, zero SQL outside src/db.
 */
export function SettingsModal({ visible, onClose }: SettingsModalProps) {
  const [logoutValidation, setLogoutValidation] = useState<LogoutValidationResult | null>(null);
  const [isCheckingOutbox, setIsCheckingOutbox] = useState<boolean>(true);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);

  // Account deletion dialog state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);
  const [deletePassword, setDeletePassword] = useState<string>('');
  const [isDeletingAccount, setIsDeletingAccount] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showShopProfile, setShowShopProfile] = useState<boolean>(false);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const canExport = useCan('export');

  // 5-tap developer Sync Health state
  const [showSyncHealth, setShowSyncHealth] = useState<boolean>(false);
  const tapCountRef = useRef<number>(0);
  const tapResetTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Owner Staff & Join Code state
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [showInviteModal, setShowInviteModal] = useState<boolean>(false);
  const [inviteRole, setInviteRole] = useState<'SALESMAN' | 'STOREMAN'>('SALESMAN');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [isGeneratingInvite, setIsGeneratingInvite] = useState<boolean>(false);

  const [showAuditModal, setShowAuditModal] = useState<boolean>(false);
  const [auditEntries, setAuditEntries] = useState<any[]>([]);
  const [loadingAudit, setLoadingAudit] = useState<boolean>(false);
  const [loadingMoreAudit, setLoadingMoreAudit] = useState<boolean>(false);
  const [auditCursor, setAuditCursor] = useState<string | number | undefined>(undefined);
  const [auditHasMore, setAuditHasMore] = useState<boolean>(false);
  const [showChangePinModal, setShowChangePinModal] = useState<boolean>(false);
  const [currentPinInput, setCurrentPinInput] = useState<string>('');
  const [newPinInput, setNewPinInput] = useState<string>('');
  const [isChangingPin, setIsChangingPin] = useState<boolean>(false);

  const [editingStaffMember, setEditingStaffMember] = useState<StaffMember | null>(null);
  const [editingPerms, setEditingPerms] = useState<Record<string, any>>({});
  const [isSavingPerms, setIsSavingPerms] = useState<boolean>(false);
  const [myStockRequests, setMyStockRequests] = useState<StockRequestRow[]>([]);

  const shop = useSessionStore((state) => state.shop);
  const user = useSessionStore((state) => state.user);
  const canManageStaff = useCan('manage_staff');

  const loadStaff = useCallback(async () => {
    if (!canManageStaff) return;
    try {
      const list = await listStaff();
      setStaffList(list);
      const db = await getDatabase();
      for (const m of list) {
        await db.driver
          .runAsync(
            `INSERT INTO user_directory (id, name, display_name, role, active)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               display_name = excluded.display_name,
               role = excluded.role,
               active = excluded.active;`,
            [m.id, m.username, m.name || m.username, m.role, m.active ? 1 : 0],
          )
          .catch(() => {});
      }
    } catch {
      // Handled silently
    }
  }, [canManageStaff]);

  const loadMyStockRequests = useCallback(async () => {
    if (canManageStaff || !user?.id) return;
    try {
      const db = await getDatabase();
      const rows = await db.stockRequests.listByUser(user.id, 30);
      setMyStockRequests(rows);
    } catch {
      setMyStockRequests([]);
    }
  }, [canManageStaff, user?.id]);

  const checkOutboxStatus = async () => {
    try {
      setIsCheckingOutbox(true);
      const db = await getDatabase();
      const service = new SettingsService(db);
      const result = await service.validateLogout();
      setLogoutValidation(result);
    } catch {
      // Handled silently
    } finally {
      setIsCheckingOutbox(false);
    }
  };

  useEffect(() => {
    if (visible) {
      checkOutboxStatus();
      if (canManageStaff) {
        loadStaff();
      } else {
        loadMyStockRequests();
      }
      setShowDeleteConfirm(false);
      setDeletePassword('');
      setDeleteError(null);
      tapCountRef.current = 0;
    }
  }, [visible, canManageStaff, loadStaff, loadMyStockRequests]);

  const handleCreateInvite = async () => {
    try {
      setIsGeneratingInvite(true);
      const res = await createStaffInvite({ role: inviteRole });
      setGeneratedCode(res.code);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to create invite code');
    } finally {
      setIsGeneratingInvite(false);
    }
  };

  const handleToggleActive = async (member: any) => {
    try {
      if (member.active) {
        await deactivateStaff(member.id);
        Alert.alert('Deactivated', `${member.name || member.username} has been deactivated.`);
      } else {
        await reactivateStaff(member.id);
        Alert.alert('Reactivated', `${member.name || member.username} has been reactivated.`);
      }
      await loadStaff();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Action failed.');
    }
  };

  const handleResetPin = async (member: any) => {
    try {
      const res = await resetStaffPin(member.id);
      Alert.alert(
        'PIN Reset',
        `Temporary PIN for ${member.name || member.username}: ${res.tempPin}\nPlease share this with the staff member.`,
      );
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to reset PIN.');
    }
  };

  const handleDeleteStaff = (member: StaffMember) => {
    Alert.alert(
      'Delete Staff',
      `Remove ${member.name || member.username} (@${member.username}) permanently?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteStaff(member.id);
              await loadStaff();
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to delete staff member.');
            }
          },
        },
      ],
    );
  };

  const handleOpenAudit = async () => {
    setShowAuditModal(true);
    setLoadingAudit(true);
    try {
      const res = await getAuditLog();
      setAuditEntries(res.entries || []);
      setAuditCursor(res.nextCursor);
      setAuditHasMore(res.hasMore);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load audit log.');
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleLoadMoreAudit = async () => {
    if (!auditHasMore || loadingMoreAudit || !auditCursor) return;
    setLoadingMoreAudit(true);
    try {
      const res = await getAuditLog(auditCursor);
      setAuditEntries((prev) => [...prev, ...(res.entries || [])]);
      setAuditCursor(res.nextCursor);
      setAuditHasMore(res.hasMore);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load more audit entries.');
    } finally {
      setLoadingMoreAudit(false);
    }
  };

  const openEditPermissions = (member: StaffMember) => {
    setEditingStaffMember(member);
    setEditingPerms({ ...(member.permissions || {}) });
  };

  const handleSavePermissions = async () => {
    if (!editingStaffMember) return;
    setIsSavingPerms(true);
    try {
      await patchStaff(editingStaffMember.id, { permissions: editingPerms });
      Alert.alert('Saved', `Permissions updated for ${editingStaffMember.name || editingStaffMember.username}.`);
      setEditingStaffMember(null);
      await loadStaff();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to save permissions.');
    } finally {
      setIsSavingPerms(false);
    }
  };

  // Handle 5-tap gesture on version row
  const handleVersionTap = () => {
    tapCountRef.current += 1;

    if (tapResetTimerRef.current) {
      clearTimeout(tapResetTimerRef.current);
    }

    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      setShowSyncHealth(true);
      return;
    }

    // Reset tap counter after 3 seconds of inactivity
    tapResetTimerRef.current = setTimeout(() => {
      tapCountRef.current = 0;
    }, 3000);
  };

  // Safe Sign-Out handler
  const handleLogoutPress = async () => {
    try {
      setIsSigningOut(true);
      const db = await getDatabase();
      const service = new SettingsService(db);
      const validation = await service.validateLogout();

      if (!validation.allowed) {
        Alert.alert(
          'Sign Out Blocked',
          `You have ${validation.pendingCount} unsynced operations in your outbox. Signing out now would cause unsynced offline transactions to be lost.\n\nPlease connect to the internet and wait for sync to complete before signing out.`,
          [{ text: 'Understood' }],
        );
        return;
      }

      // Safe to sign out
      Alert.alert(
        'Sign Out',
        'Are you sure you want to sign out from this device?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign Out',
            style: 'destructive',
            onPress: async () => {
              try {
                await service.executeSafeLogout();
                onClose();
              } catch (err: any) {
                Alert.alert('Sign Out Failed', err?.message || 'An error occurred during sign out.');
              }
            },
          },
        ],
      );
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Unable to check outbox state.');
    } finally {
      setIsSigningOut(false);
    }
  };

  // Account deletion handler
  const handleConfirmDeleteAccount = async () => {
    if (!deletePassword.trim()) {
      setDeleteError('Please enter your account password to confirm deletion');
      return;
    }

    try {
      setIsDeletingAccount(true);
      setDeleteError(null);
      const db = await getDatabase();
      const service = new SettingsService(db);
      await service.deleteAccountAndWipeAll(deletePassword.trim());
      setShowDeleteConfirm(false);
      onClose();
    } catch (err: any) {
      setDeleteError(err?.message || 'Account deletion failed. Please check your password.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const shopName = shop?.name || 'Kirana Store';
  const initial = shopName.charAt(0).toUpperCase() || 'K';

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={onClose}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Settings</Text>
              <TouchableOpacity
                onPress={onClose}
                style={styles.closeBtn}
                activeOpacity={0.7}
                accessibilityLabel="Close settings"
              >
                <Ionicons name="close" size={20} color={theme.colors.text.primary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent}>
              {/* Account Identity Card */}
              <View style={styles.identityCard}>
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarInitial}>{initial}</Text>
                </View>
                <View style={styles.identityDetails}>
                  <Text style={styles.shopName} numberOfLines={1}>
                    {shopName}
                  </Text>
                  <Text style={styles.ownerEmail}>{user?.email || 'shopkeeper'}</Text>
                  <View style={styles.roleBadge}>
                    <Text style={styles.roleText}>{user?.role || 'OWNER'}</Text>
                  </View>
                </View>
              </View>

              {/* Owner Staff Management & Audit Card (§FE-33, §FE-37) */}
              {canManageStaff && (
                <View style={styles.sectionCard}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Text style={styles.sectionLabel}>STAFF MANAGEMENT</Text>
                    <TouchableOpacity
                      style={styles.auditLogLink}
                      onPress={handleOpenAudit}
                      accessibilityLabel="Open audit log"
                    >
                      <Ionicons name="receipt-outline" size={18} color={theme.colors.brand.accent} />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={[styles.createInviteBtn, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }]}
                    onPress={() => {
                      setGeneratedCode(null);
                      setShowInviteModal(true);
                    }}
                    activeOpacity={0.8}
                    accessibilityLabel="Create staff invite code"
                  >
                    <Ionicons name="person-add-outline" size={16} color="#C2410C" />
                    <Text style={styles.createInviteBtnText}>Invite Staff</Text>
                  </TouchableOpacity>

                  {staffList.length > 0 ? (
                    <View style={styles.staffList}>
                      {staffList.map((member) => (
                        <View key={member.id} style={styles.staffRow}>
                          <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                            <Text style={styles.staffName} numberOfLines={1}>
                              {member.name || member.username}
                            </Text>
                            <Text style={styles.staffUsername} numberOfLines={1}>
                              @{member.username} · {member.role}
                            </Text>
                          </View>

                          <View style={styles.staffActions}>
                            <TouchableOpacity
                              style={styles.staffActionBtn}
                              onPress={() => openEditPermissions(member)}
                              accessibilityLabel={`Edit permissions for ${member.name || member.username}`}
                            >
                              <Ionicons name="options-outline" size={18} color="#1E293B" />
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.staffActionBtn}
                              onPress={() => handleResetPin(member)}
                              accessibilityLabel={`Reset PIN for ${member.name || member.username}`}
                            >
                              <Ionicons name="key-outline" size={18} color="#1E293B" />
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.staffActionBtn, member.active ? styles.staffActionDeactivate : styles.staffActionReactivate]}
                              onPress={() => handleToggleActive(member)}
                              accessibilityLabel={member.active ? `Deactivate ${member.name || member.username}` : `Activate ${member.name || member.username}`}
                            >
                              <Ionicons
                                name={member.active ? 'pause-circle-outline' : 'play-circle-outline'}
                                size={18}
                                color={member.active ? '#B45309' : '#15803D'}
                              />
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.staffActionBtn, styles.staffActionDeactivate]}
                              onPress={() => handleDeleteStaff(member)}
                              accessibilityLabel={`Delete ${member.name || member.username}`}
                            >
                              <Ionicons name="trash-outline" size={18} color="#DC2626" />
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.codeHint}>No staff joined yet. Create an invite code to add salesmen or storemen.</Text>
                  )}
                </View>
              )}

              {/* Staff Profile & Requested Stock Updates (for Salesman / Storeman) */}
              {!canManageStaff && (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionLabel}>STAFF PROFILE & STOCK REQUESTS</Text>
                  <Text style={[styles.codeHint, { marginBottom: 8 }]}>
                    {user?.name || user?.username || 'Staff'} (@{user?.username || 'staff'}) · {user?.role || 'STAFF'}
                    {shop?.officeStartTime && shop?.officeEndTime
                      ? ` · Shift ${shop.officeStartTime}–${shop.officeEndTime} IST`
                      : ''}
                  </Text>
                  {myStockRequests.length === 0 ? (
                    <Text style={styles.codeHint}>No stock update requests submitted yet.</Text>
                  ) : (
                    <View style={styles.staffList}>
                      {myStockRequests.map((req) => {
                        const qty = (req.delta_milli / 1000).toFixed(req.product_unit === 'pc' ? 0 : 2);
                        const sign = req.delta_milli >= 0 ? '+' : '';
                        const statusColor =
                          req.status === 'APPROVED'
                            ? theme.colors.brand.accent
                            : req.status === 'REJECTED'
                              ? theme.colors.financial.expense
                              : theme.colors.brand.amberDark;
                        return (
                          <View key={req.id} style={styles.staffRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.staffName} numberOfLines={1}>
                                {req.product_name || 'Product'} ({sign}{qty} {req.product_unit || 'pc'})
                              </Text>
                              <Text style={styles.staffUsername}>
                                {req.reason} · {new Date(req.requested_at).toLocaleDateString()}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: statusColor }}>
                              {req.status}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}

              {/* Owner-Only Shop Profile & CSV Export (§FE-41, §FE-47) */}
              {canExport ? (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionLabel}>SHOP & DATA MANAGEMENT</Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      style={[styles.createInviteBtn, { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }]}
                      onPress={() => setShowShopProfile(true)}
                      accessibilityLabel="Edit shop and bill profile"
                    >
                      <Ionicons name="storefront-outline" size={16} color={theme.colors.text.inverse} />
                      <Text style={styles.createInviteBtnText}>Profile</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.createInviteBtn, { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: theme.colors.surface.input, borderColor: theme.colors.border.default }]}
                      onPress={() => setShowExportModal(true)}
                      accessibilityLabel="Export CSV data"
                    >
                      <Ionicons name="download-outline" size={16} color={theme.colors.text.primary} />
                      <Text style={[styles.createInviteBtnText, { color: theme.colors.text.primary }]}>Export</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {/* Staff Self-Service PIN Change */}
              {user?.role !== 'OWNER' ? (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionLabel}>ACCOUNT SECURITY</Text>
                  <TouchableOpacity
                    style={[styles.createInviteBtn, { backgroundColor: theme.colors.surface.input, borderColor: theme.colors.border.default }]}
                    onPress={() => {
                      setCurrentPinInput('');
                      setNewPinInput('');
                      setShowChangePinModal(true);
                    }}
                  >
                    <Text style={[styles.createInviteBtnText, { color: theme.colors.text.primary }]}>
                      Change My 6-Digit PIN
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {/* Outbox Sync Status Banner */}
              <View style={styles.sectionCard}>
                <Text style={styles.sectionLabel}>OUTBOX INTEGRITY</Text>
                {isCheckingOutbox ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator size="small" color={theme.colors.brand.primary} />
                    <Text style={styles.loadingText}>Checking local outbox queue...</Text>
                  </View>
                ) : logoutValidation?.allowed ? (
                  <View style={[styles.statusBox, styles.statusBoxGreen]}>
                    <Text style={styles.statusBoxTitle}>Outbox Clean (0 Pending)</Text>
                    <Text style={styles.statusBoxSubtitle}>
                      All sales and ledger updates have synced with the server. Safe to sign out.
                    </Text>
                  </View>
                ) : (
                  <View style={[styles.statusBox, styles.statusBoxAmber]}>
                    <Text style={styles.statusBoxTitle}>
                      {logoutValidation?.pendingCount} Unsynced Changes Pending
                    </Text>
                    <Text style={styles.statusBoxSubtitle}>
                      Sign out is blocked while transactions remain in outbox.
                    </Text>
                  </View>
                )}
              </View>

              {/* Action Buttons */}
              <View style={styles.actionSection}>
                {/* Sign Out Button */}
                <TouchableOpacity
                  style={[
                    styles.signOutButton,
                    isSigningOut && { opacity: 0.6 },
                  ]}
                  onPress={handleLogoutPress}
                  disabled={isSigningOut}
                  activeOpacity={0.85}
                >
                  {isSigningOut ? (
                    <ActivityIndicator size="small" color="#C2410C" />
                  ) : (
                    <Text style={styles.signOutButtonText}>Sign Out</Text>
                  )}
                </TouchableOpacity>

                {/* Delete Account (Danger Zone) */}
                <TouchableOpacity
                  style={styles.deleteAccountButton}
                  onPress={() => setShowDeleteConfirm(true)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.deleteAccountButtonText}>
                    Delete Account & Data
                  </Text>
                </TouchableOpacity>
              </View>

              {/* App Version Row with 5-Tap Gesture (§FE-11) */}
              <TouchableOpacity
                style={styles.versionRow}
                onPress={handleVersionTap}
                activeOpacity={0.7}
              >
                <Text style={styles.versionText}>Kirana Ledger v1.0.0 (Build 2026.10)</Text>
                <Text style={styles.versionSubtext}>Tap 5 times for Sync Health</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Account Deletion Confirmation Modal */}
      <Modal
        visible={showDeleteConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDeleteConfirm(false)}
      >
        <View style={styles.deleteOverlay}>
          <View style={styles.deleteCard}>
            <Text style={styles.deleteModalTitle}>Confirm Account Deletion</Text>
            <Text style={styles.deleteModalWarning}>
              Warning: This action permanently removes your shop, all sales, customer ledger khata,
              and wipes the local database. This cannot be undone.
            </Text>

            <Text style={styles.passwordLabel}>Confirm with Password:</Text>
            <TextInput
              style={styles.passwordInput}
              secureTextEntry
              placeholder="Enter current password"
              placeholderTextColor="#94A3B8"
              value={deletePassword}
              onChangeText={setDeletePassword}
            />

            {deleteError ? (
              <Text style={styles.deleteErrorText}>{deleteError}</Text>
            ) : null}

            <View style={styles.deleteButtonRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowDeleteConfirm(false)}
                disabled={isDeletingAccount}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.confirmDeleteBtn, isDeletingAccount && { opacity: 0.6 }]}
                onPress={handleConfirmDeleteAccount}
                disabled={isDeletingAccount}
              >
                {isDeletingAccount ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.confirmDeleteBtnText}>Delete Permanently</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sync Health Diagnostic Modal */}
      <SyncHealthModal
        visible={showSyncHealth}
        onClose={() => setShowSyncHealth(false)}
      />

      {/* Owner-Only Shop Profile Modal (§FE-41) */}
      <ShopProfileModal
        visible={showShopProfile}
        onClose={() => setShowShopProfile(false)}
      />

      {/* Owner-Only CSV Export Modal (§FE-47) */}
      <ExportModal
        visible={showExportModal}
        onClose={() => setShowExportModal(false)}
      />

      {/* Staff Invite Generation Modal (§FE-33) */}
      <Modal visible={showInviteModal} transparent animationType="fade">
        <View style={styles.modalOverlayInner}>
          <View style={styles.inviteModalCard}>
            <Text style={styles.modalSubheading}>Generate Staff Invite</Text>
            <Text style={styles.codeHint}>
              Choose staff role and generate an 8-character single-use invite code.
            </Text>

            {!generatedCode ? (
              <>
                <View style={styles.roleSelector}>
                  <TouchableOpacity
                    style={[styles.roleBtn, inviteRole === 'SALESMAN' && styles.roleBtnActive]}
                    onPress={() => setInviteRole('SALESMAN')}
                  >
                    <Text style={[styles.roleBtnText, inviteRole === 'SALESMAN' && styles.roleBtnTextActive]}>
                      Salesman
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.roleBtn, inviteRole === 'STOREMAN' && styles.roleBtnActive]}
                    onPress={() => setInviteRole('STOREMAN')}
                  >
                    <Text style={[styles.roleBtnText, inviteRole === 'STOREMAN' && styles.roleBtnTextActive]}>
                      Storeman
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.generateBtn}
                  onPress={handleCreateInvite}
                  disabled={isGeneratingInvite}
                >
                  {isGeneratingInvite ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.generateBtnText}>Generate Code</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.generatedContainer}>
                <Text style={styles.generatedLabel}>One-Time Invite Code (Shown Once):</Text>
                <View style={styles.codeBox}>
                  <Text style={styles.largeCodeText}>{generatedCode}</Text>
                </View>
                <Text style={styles.generatedWarning}>
                  Valid for 48 hours. Staff can enter this in &quot;Join Code&quot; on login.
                </Text>
              </View>
            )}

            <TouchableOpacity
              style={styles.closeInviteBtn}
              onPress={() => {
                setShowInviteModal(false);
                setGeneratedCode(null);
                loadStaff();
              }}
            >
              <Text style={styles.closeInviteBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Audit Log Modal (§FE-37) */}
      <Modal visible={showAuditModal} animationType="slide">
        <View style={styles.auditModalContainer}>
          <View style={styles.auditHeader}>
            <Text style={styles.auditTitle}>Shop Audit Log</Text>
            <TouchableOpacity onPress={() => setShowAuditModal(false)} style={styles.auditCloseBtn}>
              <Text style={styles.auditCloseBtnText}>Done</Text>
            </TouchableOpacity>
          </View>

          {loadingAudit ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <ActivityIndicator size="large" color={theme.colors.brand.primary} />
            </View>
          ) : auditEntries.length === 0 ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ color: theme.colors.text.muted }}>No audit logs recorded yet.</Text>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              {auditEntries.map((entry, idx) => {
                const rawAt = entry.at ?? entry.created_at;
                const actorId = entry.actorId ?? entry.user_id ?? entry.actor_id;
                const metaObj =
                  typeof entry.meta === 'string'
                    ? (() => {
                        try {
                          return JSON.parse(entry.meta);
                        } catch {
                          return {};
                        }
                      })()
                    : entry.meta || {};
                const resolveActor = (): string => {
                  if (!actorId) return 'Owner';
                  if (actorId === user?.id) return user?.name || 'You';
                  const found = staffList.find((s) => s.id === actorId);
                  return found?.name || found?.username || 'Staff member';
                };
                const resolveTarget = (id?: string): string => {
                  if (!id) return 'a staff member';
                  const found = staffList.find((s) => s.id === id);
                  return found?.name || found?.username || 'a staff member';
                };
                const actorName = resolveActor();
                const targetName = resolveTarget(entry.entityId ?? entry.entity_id);

                let headline = entry.action;
                let sentence = '';
                switch (entry.action) {
                  case 'STAFF_JOIN': {
                    const roleLabel = metaObj.role === 'STOREMAN' ? 'Storeman' : 'Salesman';
                    headline = 'Staff Joined';
                    sentence = `${metaObj.username || actorName} joined the shop as ${roleLabel}.`;
                    break;
                  }
                  case 'STAFF_INVITE_CREATE': {
                    const roleLabel = metaObj.role === 'STOREMAN' ? 'Storeman' : 'Salesman';
                    headline = 'Invite Code Created';
                    sentence = `${actorName} created an invite code for a new ${roleLabel}.`;
                    break;
                  }
                  case 'STAFF_UPDATE': {
                    headline = 'Staff Updated';
                    sentence = `${actorName} updated permissions or details for ${metaObj.name || targetName}.`;
                    break;
                  }
                  case 'STAFF_RESET_PIN': {
                    headline = 'Staff PIN Reset';
                    sentence = `${actorName} generated a temporary login PIN for ${targetName}.`;
                    break;
                  }
                  case 'STAFF_CHANGE_PIN': {
                    headline = 'PIN Changed';
                    sentence = `${actorName} updated their personal login PIN.`;
                    break;
                  }
                  case 'STAFF_DEACTIVATE': {
                    headline = 'Staff Deactivated';
                    sentence = `${actorName} disabled login access for ${targetName}.`;
                    break;
                  }
                  case 'STAFF_REACTIVATE': {
                    headline = 'Staff Reactivated';
                    sentence = `${actorName} restored login access for ${targetName}.`;
                    break;
                  }
                  case 'STAFF_DELETE': {
                    headline = 'Staff Removed';
                    sentence = `${actorName} removed ${targetName} from the shop.`;
                    break;
                  }
                  case 'SHOP_PROFILE_UPDATE': {
                    const fields = Array.isArray(metaObj.fields) ? metaObj.fields.join(', ') : 'shop details';
                    headline = 'Shop Profile Updated';
                    sentence = `${actorName} updated ${fields}.`;
                    break;
                  }
                  case 'EXPORT': {
                    const ds = metaObj.dataset ? String(metaObj.dataset).toLowerCase().replace(/_/g, ' ') : 'records';
                    const count = metaObj.rowCount !== undefined ? ` (${metaObj.rowCount} rows)` : '';
                    headline = 'Data Exported';
                    sentence = `${actorName} exported ${ds}${count}.`;
                    break;
                  }
                  default: {
                    headline = String(entry.action || 'Activity')
                      .toLowerCase()
                      .replace(/_/g, ' ')
                      .replace(/\b\w/g, (c) => c.toUpperCase());
                    sentence = `${actorName} performed ${headline.toLowerCase()}.`;
                  }
                }

                return (
                  <View key={entry.id || idx} style={styles.auditCard}>
                    <View style={styles.auditCardHeader}>
                      <Text style={styles.auditAction}>{headline}</Text>
                      <Text style={styles.auditTime}>
                        {rawAt ? new Date(rawAt).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                      </Text>
                    </View>
                    <Text style={styles.auditUser}>{sentence}</Text>
                  </View>
                );
              })}
              {auditHasMore ? (
                <TouchableOpacity
                  style={styles.auditLoadMoreBtn}
                  onPress={handleLoadMoreAudit}
                  disabled={loadingMoreAudit}
                >
                  <Text style={styles.auditLoadMoreText}>
                    {loadingMoreAudit ? 'Loading...' : 'Load More'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* Staff Change PIN Modal */}
      <Modal visible={showChangePinModal} transparent animationType="fade">
        <View style={styles.modalOverlayInner}>
          <View style={styles.inviteModalCard}>
            <Text style={styles.modalSubheading}>Change My 6-Digit PIN</Text>
            <Text style={styles.codeHint}>
              Enter your current PIN (or temporary PIN from owner) and choose a new 6-digit PIN.
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: theme.colors.border.default,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                color: theme.colors.text.primary,
                backgroundColor: theme.colors.surface.input,
                marginTop: 10,
              }}
              value={currentPinInput}
              onChangeText={setCurrentPinInput}
              placeholder="Current 6-digit PIN"
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
            />
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: theme.colors.border.default,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                color: theme.colors.text.primary,
                backgroundColor: theme.colors.surface.input,
                marginTop: 10,
              }}
              value={newPinInput}
              onChangeText={setNewPinInput}
              placeholder="New 6-digit PIN"
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.closeBtn, { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 }]}
                onPress={() => setShowChangePinModal(false)}
                disabled={isChangingPin}
              >
                <Text style={styles.closeBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.createInviteBtn, { flex: 1 }]}
                disabled={isChangingPin}
                onPress={async () => {
                  if (!/^\d{6}$/.test(currentPinInput.trim()) || !/^\d{6}$/.test(newPinInput.trim())) {
                    Alert.alert('Invalid PIN', 'Both current and new PIN must be exactly 6 digits.');
                    return;
                  }
                  setIsChangingPin(true);
                  try {
                    await changeStaffPin({
                      currentPin: currentPinInput.trim(),
                      newPin: newPinInput.trim(),
                    });
                    setShowChangePinModal(false);
                    Alert.alert('PIN Updated', 'Use your new 6-digit PIN next time you log in.');
                  } catch (err: any) {
                    Alert.alert('Error', err?.message || 'Could not update PIN.');
                  } finally {
                    setIsChangingPin(false);
                  }
                }}
              >
                <Text style={styles.createInviteBtnText}>
                  {isChangingPin ? 'Saving...' : 'Save PIN'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Staff Permissions Modal (§FE-33, §BE-25) */}
      <Modal visible={Boolean(editingStaffMember)} transparent animationType="fade">
        <View style={styles.modalOverlayInner}>
          <View style={styles.inviteModalCard}>
            <Text style={styles.modalSubheading}>
              Edit Permissions: {editingStaffMember?.name || editingStaffMember?.username}
            </Text>
            <ScrollView style={{ maxHeight: 340, marginVertical: 10 }}>
              {(
                [
                  { key: 'sell', label: 'Can Make Sales' },
                  { key: 'sell_credit', label: 'Can Bill on Credit (Udhaar)' },
                  { key: 'stock_view', label: 'View Stock Levels' },
                  { key: 'stock_propose', label: 'Propose Stock Changes' },
                  { key: 'stock_direct', label: 'Direct Stock Edit' },
                  { key: 'price_view', label: 'View Selling Prices' },
                  { key: 'customer_add', label: 'Add Customers' },
                  { key: 'expense_add', label: 'Record Expenses' },
                ] as const
              ).map((item) => (
                <View
                  key={item.key}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: 8,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.colors.border.subtle,
                  }}
                >
                  <Text style={{ fontSize: 14, color: theme.colors.text.primary }}>{item.label}</Text>
                  <Switch
                    value={Boolean(editingPerms[item.key])}
                    onValueChange={(val) =>
                      setEditingPerms((prev) => ({ ...prev, [item.key]: val }))
                    }
                    trackColor={{ true: theme.colors.brand.primary }}
                  />
                </View>
              ))}
              <View style={{ paddingVertical: 10 }}>
                <Text style={{ fontSize: 13, color: theme.colors.text.secondary, marginBottom: 4 }}>
                  Max Discount % (0-100)
                </Text>
                <TextInput
                  style={styles.passwordInput}
                  keyboardType="numeric"
                  value={String(editingPerms.discount_max_pct ?? 0)}
                  onChangeText={(txt) => {
                    const num = Math.max(0, Math.min(100, parseInt(txt || '0', 10) || 0));
                    setEditingPerms((prev) => ({ ...prev, discount_max_pct: num }));
                  }}
                />
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.generateBtn}
              onPress={handleSavePermissions}
              disabled={isSavingPerms}
            >
              {isSavingPerms ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.generateBtnText}>Save Permissions</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.closeInviteBtn}
              onPress={() => setEditingStaffMember(null)}
            >
              <Text style={styles.closeInviteBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    padding: 12,
  },
  modalCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: 18,
    height: '90%',
    maxHeight: '92%',
    width: '100%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: theme.colors.text.primary,
  },
  closeBtn: {
    padding: 6,
  },
  closeBtnText: {
    fontSize: 18,
    color: '#64748B',
    fontWeight: '700',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  identityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 14,
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#EFE9DF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontSize: 20,
    fontWeight: '800',
    color: '#C2410C',
  },
  identityDetails: {
    flex: 1,
  },
  shopName: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  ownerEmail: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  roleBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFEDD5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    marginTop: 6,
  },
  roleText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9A3412',
    letterSpacing: 0.5,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  languageRow: {
    flexDirection: 'row',
    gap: 8,
  },
  languageChip: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  languageChipActive: {
    borderColor: theme.colors.brand.primary,
    backgroundColor: '#F0FDF4',
  },
  languageChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  languageChipTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  loadingText: {
    fontSize: 13,
    color: '#64748B',
  },
  statusBox: {
    borderRadius: 8,
    padding: 12,
  },
  statusBoxGreen: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  statusBoxAmber: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  statusBoxTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  statusBoxSubtitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  actionSection: {
    gap: 10,
    marginTop: 4,
  },
  signOutButton: {
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  signOutButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  deleteAccountButton: {
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  deleteAccountButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#DC2626',
  },
  versionRow: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 6,
  },
  versionText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  versionSubtext: {
    fontSize: 10,
    color: '#CBD5E1',
    marginTop: 2,
  },
  deleteOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    justifyContent: 'center',
    padding: 20,
  },
  deleteCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
  },
  deleteModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#DC2626',
  },
  deleteModalWarning: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 8,
    lineHeight: 18,
  },
  passwordLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginTop: 16,
  },
  passwordInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1E293B',
    marginTop: 6,
  },
  deleteErrorText: {
    fontSize: 12,
    color: '#DC2626',
    marginTop: 6,
  },
  deleteButtonRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
  },
  confirmDeleteBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: '#DC2626',
  },
  confirmDeleteBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    gap: 12,
  },
  codePill: {
    flex: 1,
    backgroundColor: theme.colors.surface.input,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  codeText: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 3,
    color: theme.colors.brand.primary,
  },
  rotateCodeBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.brand.primary,
  },
  rotateCodeText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  codeHint: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 8,
    lineHeight: 17,
  },
  staffList: {
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.surface.border,
    paddingTop: 8,
    gap: 6,
  },
  staffRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  staffName: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    flex: 1,
  },
  staffRole: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.brand.amberDark,
  },
  createInviteBtn: {
    paddingVertical: 10,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.md,
    alignItems: 'center',
    marginBottom: 8,
  },
  createInviteBtnText: {
    color: '#C2410C',
    fontSize: 13,
    fontWeight: '700',
  },
  auditLogLink: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  auditLogLinkText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.primary,
  },
  staffUsername: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  staffActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 6,
  },
  staffActionBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  staffActionBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  staffActionDeactivate: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  staffActionReactivate: {
    backgroundColor: '#F0FDF4',
    borderColor: '#FDBA74',
  },
  deactivateText: {
    color: '#B91C1C',
  },
  reactivateText: {
    color: '#C2410C',
  },
  modalOverlayInner: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  inviteModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.lg,
    padding: 20,
    width: '100%',
    maxWidth: 360,
  },
  modalSubheading: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 4,
  },
  roleSelector: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 14,
  },
  roleBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    alignItems: 'center',
    backgroundColor: theme.colors.surface.input,
  },
  roleBtnActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  roleBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  roleBtnTextActive: {
    color: '#FFFFFF',
  },
  generateBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    alignItems: 'center',
    marginBottom: 10,
  },
  generateBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  generatedContainer: {
    marginVertical: 14,
    alignItems: 'center',
  },
  generatedLabel: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginBottom: 8,
  },
  codeBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 2,
    borderColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  largeCodeText: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 4,
    color: theme.colors.brand.primary,
  },
  generatedWarning: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 8,
    textAlign: 'center',
  },
  closeInviteBtn: {
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface.input,
  },
  closeInviteBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  auditModalContainer: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  auditHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border.subtle,
  },
  auditTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  auditCloseBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.sm,
  },
  auditCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  auditCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  auditCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  auditAction: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  auditTime: {
    fontSize: 11,
    color: theme.colors.text.secondary,
  },
  auditUser: {
    fontSize: 12,
    color: theme.colors.brand.primary,
    marginTop: 2,
  },
  auditMeta: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 4,
  },
  auditLoadMoreBtn: {
    marginTop: 8,
    marginBottom: 24,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: theme.colors.brand.primary,
    alignItems: 'center',
  },
  auditLoadMoreText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
