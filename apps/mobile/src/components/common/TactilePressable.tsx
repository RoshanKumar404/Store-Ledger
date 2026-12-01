import React, { useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { useReducedMotion } from '../../hooks/useReducedMotion';

export interface TactilePressableProps extends Omit<PressableProps, 'style'> {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  deformMode?: 'card' | 'button';
  accessibilityLabel?: string;
}

const EASE_OUT = Easing.out(Easing.cubic);

/**
 * Quiet pressable wrapper: subtle ease-out scale down (0.985) on press,
 * visible focus ring, and prefers-reduced-motion support. No bouncy springs.
 */
export function TactilePressable({
  children,
  style,
  containerStyle,
  deformMode = 'button',
  disabled,
  onPressIn,
  onPressOut,
  onFocus,
  onBlur,
  accessibilityLabel,
  accessibilityRole = 'button',
  ...rest
}: TactilePressableProps) {
  const reduceMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [isFocused, setIsFocused] = useState(false);

  const handlePressIn: PressableProps['onPressIn'] = (e) => {
    if (!reduceMotion && !disabled) {
      Animated.parallel([
        Animated.timing(scale, {
          toValue: deformMode === 'card' ? 0.99 : 0.982,
          duration: 90,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.88,
          duration: 90,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
      ]).start();
    }
    onPressIn?.(e);
  };

  const handlePressOut: PressableProps['onPressOut'] = (e) => {
    if (!reduceMotion && !disabled) {
      Animated.parallel([
        Animated.timing(scale, {
          toValue: 1,
          duration: 140,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 140,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      scale.setValue(1);
      opacity.setValue(1);
    }
    onPressOut?.(e);
  };

  return (
    <Pressable
      style={containerStyle}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onFocus={(e) => {
        setIsFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setIsFocused(false);
        onBlur?.(e);
      }}
      {...rest}
    >
      <Animated.View
        style={[
          style,
          isFocused && styles.focusRing,
          !reduceMotion && { opacity, transform: [{ scale }] },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

export interface ClayCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}

/**
 * Clean ledger card: 14px radius, 20px padding, quiet 8% ink hairline.
 */
export function ClayCard({ children, style, onPress, accessibilityLabel }: ClayCardProps) {
  if (onPress) {
    return (
      <TactilePressable
        deformMode="card"
        onPress={onPress}
        accessibilityLabel={accessibilityLabel}
        style={[styles.card, style]}
      >
        {children}
      </TactilePressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export type JellyButtonVariant = 'default' | 'primary';

export interface JellyButtonProps extends Omit<PressableProps, 'style'> {
  label: string;
  variant?: JellyButtonVariant;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  icon?: React.ReactNode;
}

/**
 * Ledger action button: 10px control radius, 44px touch height,
 * single Kirana Green accent on primary, warm raised surface on secondary.
 */
export function JellyButton({
  label,
  variant = 'default',
  style,
  textStyle,
  icon,
  disabled,
  accessibilityLabel,
  ...rest
}: JellyButtonProps) {
  const isPrimary = variant === 'primary';

  return (
    <TactilePressable
      deformMode="button"
      disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? label}
      style={[
        styles.buttonBase,
        isPrimary ? styles.buttonPrimary : styles.buttonSecondary,
        disabled && styles.disabled,
        style,
      ]}
      {...rest}
    >
      <View style={styles.buttonContent}>
        {icon}
        <Text
          style={[
            styles.buttonText,
            isPrimary ? styles.buttonTextPrimary : styles.buttonTextSecondary,
            textStyle,
          ]}
        >
          {label}
        </Text>
      </View>
    </TactilePressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    borderCurve: 'continuous',
    padding: theme.spacing.xl,
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  buttonBase: {
    borderRadius: theme.radii.md,
    borderCurve: 'continuous',
    minHeight: 44,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: {
    backgroundColor: theme.colors.brand.primary,
  },
  buttonSecondary: {
    backgroundColor: theme.colors.surface.input,
    ...theme.hairlines.button,
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
  },
  buttonText: {
    fontFamily: theme.typography.fontFamily.medium,
    fontSize: theme.typography.fontSize.callout,
    fontWeight: '500',
  },
  buttonTextPrimary: {
    color: theme.colors.text.inverse,
  },
  buttonTextSecondary: {
    color: theme.colors.text.primary,
  },
  focusRing: {
    borderWidth: 2,
    borderColor: theme.colors.text.primary,
  },
  disabled: {
    opacity: 0.5,
  },
});
