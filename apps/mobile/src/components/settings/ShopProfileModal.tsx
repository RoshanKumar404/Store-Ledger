import { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Switch,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { getShopProfileRow, upsertShopProfileRow } from '../../db/v31-queries';
import { useSessionStore } from '../../store/session.store';
import { authenticatedFetch, resolveServerUrl } from '../../api/auth.api';

interface ShopProfileModalProps {
  visible: boolean;
  onClose: () => void;
}

export function ShopProfileModal({ visible, onClose }: ShopProfileModalProps) {
  const isOnline = useSessionStore((s) => s.isOnline);
  const serverUrl = useSessionStore((s) => s.serverUrl);
  const shop = useSessionStore((s) => s.shop);
  const setSessionShopName = useSessionStore((s) => s.setShopName);

  const [name, setName] = useState(shop?.name || '');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [footer, setFooter] = useState('Thank you, visit again!');
  const [showStaff, setShowStaff] = useState(false);
  const [billWidth, setBillWidth] = useState<'MM80' | 'A4'>('MM80');
  const [officeStart, setOfficeStart] = useState('');
  const [officeEnd, setOfficeEnd] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setLoading(true);
    getDatabase()
      .then((db) => getShopProfileRow(db))
      .then((row) => {
        if (row) {
          setName(row.name || shop?.name || '');
          setAddress(row.address || '');
          setPhone(row.phone || '');
          setGstin(row.gstin || '');
          setFooter(row.bill_footer || 'Thank you, visit again!');
          setShowStaff(Boolean(row.bill_show_staff));
          setBillWidth(row.bill_width === 'A4' ? 'A4' : 'MM80');
          setOfficeStart(row.office_start_time || '');
          setOfficeEnd(row.office_end_time || '');
        } else {
          setName(shop?.name || '');
          setOfficeStart(shop?.officeStartTime || '');
          setOfficeEnd(shop?.officeEndTime || '');
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [visible, shop?.name]);

  const handleSave = async () => {
    if (!isOnline) {
      Alert.alert('Offline', 'Shop profile can only be updated while online.');
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      Alert.alert('Required', 'Shop name is required.');
      return;
    }
    const trimmedGstin = gstin.trim().toUpperCase();
    if (trimmedGstin && !/^[0-9A-Z]{15}$/.test(trimmedGstin)) {
      Alert.alert('Invalid GSTIN', 'GSTIN must be 15 uppercase letters and digits.');
      return;
    }
    const startTrim = officeStart.trim();
    const endTrim = officeEnd.trim();
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    if ((startTrim && !endTrim) || (!startTrim && endTrim)) {
      Alert.alert('Office Hours', 'Enter both Start and End time (HH:MM), or leave both blank.');
      return;
    }
    if (startTrim && (!timeRe.test(startTrim) || !timeRe.test(endTrim))) {
      Alert.alert('Office Hours', 'Use 24-hour HH:MM format (e.g. 09:00 and 21:00).');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: trimmedName,
        address: address.trim() || null,
        phone: phone.trim() || null,
        gstin: trimmedGstin || null,
        bill_footer: footer.trim() || null,
        bill_show_staff: showStaff,
        bill_width: billWidth,
        office_start_time: startTrim || null,
        office_end_time: endTrim || null,
      };
      const baseUrl = resolveServerUrl(serverUrl || undefined);
      const res = await authenticatedFetch(`${baseUrl}/shop`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || err?.message || `Unable to save shop profile (${res.status})`);
      }
      const db = await getDatabase();
      const shopId = shop?.id || 'shop';
      await upsertShopProfileRow(db, shopId, payload);
      setSessionShopName?.(payload.name);
      useSessionStore.getState().setOfficeHours(payload.office_start_time, payload.office_end_time);
      Alert.alert('Saved', 'Shop & bill profile updated.');
      onClose();
    } catch (err: any) {
      const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err)) || 'Unable to save shop profile.';
      Alert.alert('Save Failed', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Shop & Bill Profile</Text>
            <TouchableOpacity onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>
          {!isOnline ? (
            <View style={styles.offlineBanner}>
              <Text style={styles.offlineText}>Offline — connect to internet to edit shop profile.</Text>
            </View>
          ) : null}
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={theme.colors.brand.primary} />
            </View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body}>
              <Text style={styles.label}>Shop Name *</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Shop Name" placeholderTextColor="#94A3B8" />

              <Text style={styles.label}>Address (max 200 chars)</Text>
              <TextInput style={styles.input} value={address} onChangeText={setAddress} placeholder="Shop street, city" placeholderTextColor="#94A3B8" maxLength={200} />

              <Text style={styles.label}>Phone</Text>
              <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder="e.g. 9876543210" placeholderTextColor="#94A3B8" keyboardType="phone-pad" maxLength={20} />

              <Text style={styles.label}>GSTIN (15 chars, printed as text only)</Text>
              <TextInput style={styles.input} value={gstin} onChangeText={setGstin} placeholder="Optional 15-char GSTIN" placeholderTextColor="#94A3B8" autoCapitalize="characters" maxLength={15} />

              <Text style={styles.label}>Bill Footer</Text>
              <TextInput style={styles.input} value={footer} onChangeText={setFooter} placeholder="Thank you, visit again!" placeholderTextColor="#94A3B8" maxLength={120} />

              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Show "Served by" staff name on bill</Text>
                <Switch value={showStaff} onValueChange={setShowStaff} trackColor={{ true: theme.colors.brand.primary }} />
              </View>

              <Text style={styles.label}>Bill Paper Width</Text>
              <View style={styles.widthRow}>
                {(['MM80', 'A4'] as const).map((w) => (
                  <TouchableOpacity
                    key={w}
                    style={[styles.widthBtn, billWidth === w && styles.widthBtnActive]}
                    onPress={() => setBillWidth(w)}
                  >
                    <Text style={[styles.widthBtnText, billWidth === w && styles.widthBtnTextActive]}>
                      {w === 'MM80' ? '80 mm Receipt' : 'A4 Invoice'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>Office Hours (Staff Auto-Logout, 24h IST)</Text>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={officeStart}
                  onChangeText={setOfficeStart}
                  placeholder="Start e.g. 09:00"
                  placeholderTextColor="#94A3B8"
                  maxLength={5}
                />
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={officeEnd}
                  onChangeText={setOfficeEnd}
                  placeholder="End e.g. 21:00"
                  placeholderTextColor="#94A3B8"
                  maxLength={5}
                />
                {(officeStart || officeEnd) ? (
                  <TouchableOpacity
                    onPress={() => {
                      setOfficeStart('');
                      setOfficeEnd('');
                    }}
                    style={{ paddingHorizontal: 10, paddingVertical: 8 }}
                  >
                    <Text style={{ color: theme.colors.financial.expense, fontWeight: '600', fontSize: 12 }}>Clear</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <TouchableOpacity
                style={[styles.saveBtn, (!isOnline || saving) && styles.saveBtnDisabled]}
                onPress={handleSave}
                disabled={!isOnline || saving}
              >
                {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.saveBtnText}>Save Profile</Text>}
              </TouchableOpacity>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'center', padding: 14 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, height: '85%', overflow: 'hidden' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  title: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  closeText: { fontSize: 18, fontWeight: '700', color: '#64748B', padding: 4 },
  offlineBanner: { backgroundColor: '#FEF3C7', padding: 10, borderBottomWidth: 1, borderBottomColor: '#FDE68A' },
  offlineText: { fontSize: 12, fontWeight: '600', color: '#92400E', textAlign: 'center' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  body: { padding: 16, gap: 10 },
  label: { fontSize: 12, fontWeight: '600', color: '#475569', marginTop: 4 },
  input: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A' },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  switchLabel: { fontSize: 13, fontWeight: '600', color: '#0F172A', flex: 1, marginRight: 10 },
  widthRow: { flexDirection: 'row', gap: 10 },
  widthBtn: { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center', backgroundColor: '#F8FAFC' },
  widthBtnActive: { backgroundColor: '#EFE9DF', borderColor: theme.colors.brand.primary },
  widthBtnText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  widthBtnTextActive: { color: theme.colors.brand.primaryDark, fontWeight: '700' },
  saveBtn: { backgroundColor: theme.colors.brand.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 14 },
  saveBtnDisabled: { opacity: 0.5 },
  saveBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
