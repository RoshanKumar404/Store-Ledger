import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { Ionicons } from '@expo/vector-icons';

export default function RootLayout() {
  useFonts(Ionicons.font);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" backgroundColor="#FAF7F2" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#FAF7F2' },
        }}
      />
    </SafeAreaProvider>
  );
}
