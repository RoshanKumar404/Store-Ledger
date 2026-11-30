import { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { theme } from '../theme/tokens';
import { login, register, joinStaff, staffLogin, AuthError } from '../api/auth.api';
import { useSessionStore } from '../store/session.store';
import { TactilePressable } from '../components/common/TactilePressable';

interface AuthScreenProps {
  initialMode?: 'owner_login' | 'staff_login' | 'staff_join' | 'register';
  onSuccess?: () => void;
}

export function AuthScreen({ initialMode = 'owner_login', onSuccess }: AuthScreenProps) {
  const router = useRouter();
  const [mode, setMode] = useState<'owner_login' | 'staff_login' | 'staff_join' | 'register'>(
    initialMode === ('login' as any) ? 'owner_login' : initialMode,
  );

  // Form States
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [shopName, setShopName] = useState('');

  // Staff States
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [staffDisplayName, setStaffDisplayName] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Server URL configuration
  const currentServerUrl = useSessionStore((state) => state.serverUrl);
  const setServerUrl = useSessionStore((state) => state.setServerUrl);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [customUrl, setCustomUrl] = useState(currentServerUrl);

  const handleSubmit = async () => {
    setErrorMessage(null);

    if (mode === 'staff_login') {
      const u = staffUsername.trim().toLowerCase();
      const p = staffPin.trim();
      if (!u) {
        setErrorMessage('Please enter your staff username');
        return;
      }
      if (p.length !== 6 || !/^\d{6}$/.test(p)) {
        setErrorMessage('PIN must be exactly 6 digits');
        return;
      }

      setLoading(true);
      try {
        await staffLogin({ username: u, pin: p });
        if (onSuccess) onSuccess();
      } catch (err: any) {
        setErrorMessage(err.message || 'Staff login failed');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'staff_join') {
      const code = inviteCode.trim().toUpperCase();
      const name = staffDisplayName.trim();
      const p = staffPin.trim();

      if (code.length < 8) {
        setErrorMessage('Please enter the 8-character invite code');
        return;
      }
      if (!name) {
        setErrorMessage('Please enter your name');
        return;
      }
      if (p.length !== 6 || !/^\d{6}$/.test(p)) {
        setErrorMessage('PIN must be exactly 6 digits');
        return;
      }

      setLoading(true);
      try {
        await joinStaff({ code, name, pin: p });
        if (onSuccess) onSuccess();
      } catch (err: any) {
        setErrorMessage(err.message || 'Staff join failed');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Owner Login or Register
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      setErrorMessage('Please enter your email address');
      return;
    }
    if (!password || password.length < 8) {
      setErrorMessage('Password must be at least 8 characters');
      return;
    }

    if (mode === 'register') {
      const trimmedShop = shopName.trim();
      if (!trimmedShop) {
        setErrorMessage('Please enter your shop name');
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'owner_login') {
        await login({ email: trimmedEmail, password });
      } else {
        await register({
          email: trimmedEmail,
          password,
          shopName: shopName.trim(),
        });
      }
      if (onSuccess) {
        onSuccess();
      } else {
        router.replace('/');
      }
    } catch (err: any) {
      if (err instanceof AuthError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err?.message || 'Authentication failed. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSaveServerUrl = () => {
    if (customUrl.trim()) {
      setServerUrl(customUrl.trim());
      setShowServerConfig(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardView}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Banner */}
          <View style={styles.header}>
            <View style={styles.brandIconContainer}>
              <Text style={styles.brandIconText}>₹</Text>
            </View>
            <Text style={styles.appTitle}>Kirana Ledger</Text>
            <Text style={styles.appSubtitle}>किराना लेजर · Fast & Offline-First POS</Text>
          </View>

          {/* Mode Switcher Tabs */}
          <View style={styles.tabTrack}>
            <TouchableOpacity
              style={[styles.tabButton, mode === 'owner_login' && styles.tabButtonActive]}
              onPress={() => {
                setMode('owner_login');
                setErrorMessage(null);
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, mode === 'owner_login' && styles.tabTextActive]}>
                Owner Login
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, mode === 'staff_login' && styles.tabButtonActive]}
              onPress={() => {
                setMode('staff_login');
                setErrorMessage(null);
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, mode === 'staff_login' && styles.tabTextActive]}>
                Staff PIN
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, mode === 'staff_join' && styles.tabButtonActive]}
              onPress={() => {
                setMode('staff_join');
                setErrorMessage(null);
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, mode === 'staff_join' && styles.tabTextActive]}>
                Join Code
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, mode === 'register' && styles.tabButtonActive]}
              onPress={() => {
                setMode('register');
                setErrorMessage(null);
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, mode === 'register' && styles.tabTextActive]}>
                New Shop
              </Text>
            </TouchableOpacity>
          </View>

          {/* Error Banner */}
          {errorMessage ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          {/* Form Card */}
          <View style={styles.card}>
            {mode === 'register' && (
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Shop Name / दुकान का नाम</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Gupta Wholesale Traders"
                  placeholderTextColor={theme.colors.text.muted}
                  value={shopName}
                  onChangeText={setShopName}
                  autoCapitalize="words"
                  autoCorrect={false}
                  editable={!loading}
                />
              </View>
            )}

            {mode === 'staff_join' && (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Invite Code / आमंत्रण कोड (8 characters)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 7X9K2P4M"
                    placeholderTextColor={theme.colors.text.muted}
                    value={inviteCode}
                    onChangeText={(text) => setInviteCode(text.toUpperCase())}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={8}
                    editable={!loading}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Your Name / आपका नाम</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Ramesh Kumar"
                    placeholderTextColor={theme.colors.text.muted}
                    value={staffDisplayName}
                    onChangeText={setStaffDisplayName}
                    autoCapitalize="words"
                    autoCorrect={false}
                    editable={!loading}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Choose 6-Digit PIN / 6 अंकों का पिन</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="••••••"
                    placeholderTextColor={theme.colors.text.muted}
                    value={staffPin}
                    onChangeText={setStaffPin}
                    keyboardType="number-pad"
                    maxLength={6}
                    secureTextEntry
                    editable={!loading}
                  />
                </View>
              </>
            )}

            {mode === 'staff_login' && (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Staff Username / यूज़रनेम</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. ramu_4k7q"
                    placeholderTextColor={theme.colors.text.muted}
                    value={staffUsername}
                    onChangeText={setStaffUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!loading}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>6-Digit PIN / 6 अंकों का पिन</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="••••••"
                    placeholderTextColor={theme.colors.text.muted}
                    value={staffPin}
                    onChangeText={setStaffPin}
                    keyboardType="number-pad"
                    maxLength={6}
                    secureTextEntry
                    editable={!loading}
                  />
                </View>
              </>
            )}

            {(mode === 'owner_login' || mode === 'register') && (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Email Address / ईमेल</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="shopkeeper@example.com"
                    placeholderTextColor={theme.colors.text.muted}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!loading}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Password / पासवर्ड (min 8 characters)</Text>
                  <View style={styles.passwordContainer}>
                    <TextInput
                      style={styles.passwordInput}
                      placeholder="••••••••"
                      placeholderTextColor={theme.colors.text.muted}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!loading}
                    />
                    <TouchableOpacity
                      style={styles.eyeButton}
                      onPress={() => setShowPassword((prev) => !prev)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                      <Text style={styles.eyeText}>{showPassword ? 'Hide' : 'Show'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </>
            )}

            {/* Submit Action */}
            <TactilePressable
              deformMode="button"
              accessibilityLabel={mode === 'owner_login' ? 'Sign In' : 'Submit'}
              style={[styles.submitButton, loading && styles.submitButtonDisabled]}
              onPress={handleSubmit}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={theme.colors.text.inverse} size="small" />
              ) : (
                <Text style={styles.submitButtonText}>
                  {mode === 'owner_login'
                    ? 'Owner Login · लॉगिन'
                    : mode === 'staff_login'
                      ? 'Staff PIN Login · लॉगिन'
                      : mode === 'staff_join'
                        ? 'Join with Code · जुड़ें'
                        : 'Create Shop · खाता बनाएं'}
                </Text>
              )}
            </TactilePressable>
          </View>

          {/* Server Config Toggle (for testbeds / LAN / emulator) */}
          <View style={styles.serverConfigContainer}>
            <TouchableOpacity
              onPress={() => setShowServerConfig((prev) => !prev)}
              style={styles.serverConfigToggle}
            >
              <Text style={styles.serverConfigToggleText}>
                {showServerConfig ? 'Hide Server Settings' : 'Server Connection URL'}
              </Text>
            </TouchableOpacity>

            {showServerConfig && (
              <View style={styles.serverConfigBox}>
                <Text style={styles.serverConfigLabel}>Backend API Endpoint:</Text>
                <TextInput
                  style={styles.serverConfigInput}
                  value={customUrl}
                  onChangeText={setCustomUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity style={styles.serverConfigSaveBtn} onPress={handleSaveServerUrl}>
                  <Text style={styles.serverConfigSaveBtnText}>Save URL</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 40,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 28,
  },
  brandIconContainer: {
    width: 64,
    height: 64,
    borderRadius: theme.radii.xl,
    backgroundColor: theme.colors.brand.primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  brandIconText: {
    fontSize: 32,
    color: theme.colors.text.inverse,
    fontWeight: '600',
  },
  appTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  appSubtitle: {
    fontSize: 14,
    color: theme.colors.text.secondary,
    marginTop: 4,
  },
  tabTrack: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface.tabTrack,
    borderRadius: theme.radii.md,
    padding: 4,
    marginBottom: 20,
    ...theme.hairlines.card,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: theme.radii.sm,
  },
  tabButtonActive: {
    backgroundColor: theme.colors.surface.tabPill,
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '400',
    color: theme.colors.text.secondary,
  },
  tabTextActive: {
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  errorBanner: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#F87171',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 16,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  card: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: 20,
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  input: {
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: theme.colors.text.primary,
  },
  passwordContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: 10,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: theme.colors.text.primary,
  },
  eyeButton: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  eyeText: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  submitButton: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingVertical: 12,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: {
    opacity: 0.7,
  },
  submitButtonText: {
    color: theme.colors.text.inverse,
    fontSize: 15,
    fontWeight: '500',
  },
  serverConfigContainer: {
    marginTop: 28,
    alignItems: 'center',
  },
  serverConfigToggle: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  serverConfigToggleText: {
    fontSize: 12,
    color: theme.colors.text.muted,
    fontWeight: '500',
  },
  serverConfigBox: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    marginTop: 8,
  },
  serverConfigLabel: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginBottom: 4,
    fontWeight: '600',
  },
  serverConfigInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    marginBottom: 8,
  },
  serverConfigSaveBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingVertical: 8,
    alignItems: 'center',
  },
  serverConfigSaveBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 12,
    fontWeight: '500',
  },
});
