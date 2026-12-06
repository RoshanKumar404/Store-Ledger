import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Stack, SplashScreen } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Font from 'expo-font';
import { Ionicons } from '@expo/vector-icons';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsReady, setFontsReady] = useState(() => Font.isLoaded('ionicons'));

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (!Font.isLoaded('ionicons')) {
          await Font.loadAsync(
            Platform.OS === 'android'
              ? { ionicons: 'asset:///fonts/Ionicons.ttf' }
              : Ionicons.font,
          );
        }
      } catch {
        await Font.loadAsync(Ionicons.font).catch(() => {});
      } finally {
        if (active) setFontsReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!fontsReady) return;
    const timer = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [fontsReady]);

  if (!fontsReady) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" backgroundColor="#F7F4EE" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#F7F4EE' },
        }}
      />
    </SafeAreaProvider>
  );
}
