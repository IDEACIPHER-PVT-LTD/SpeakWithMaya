import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  StyleSheet,
  Platform,
  Animated,
  Easing,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { usePathname } from 'expo-router';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { displayMessage } from '@/utils/user-error';

export type AlertType = 'success' | 'error' | 'warning' | 'info';

export interface ToastConfig {
  id: number;
  visible: boolean;
  type: AlertType;
  message: string;
  durationMs: number;
}

export interface AlertConfig {
  visible: boolean;
  type: AlertType;
  title: string;
  message: string;
  isConfirm: boolean;
  confirmText: string;
  cancelText: string;
  isDestructive?: boolean;
  /** Optional Ionicons name for the popup's icon; defaults to one per type. */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  resolve?: (value: boolean) => void;
}

// Global alert & toast controller listeners
type AlertListener = (config: AlertConfig) => void;
type ToastListener = (toast: ToastConfig) => void;
const alertListeners = new Set<AlertListener>();
const toastListeners = new Set<ToastListener>();

const DEFAULT_CONFIG: AlertConfig = {
  visible: false,
  type: 'info',
  title: '',
  message: '',
  isConfirm: false,
  confirmText: 'Got It',
  cancelText: 'Cancel',
};

let currentConfig: AlertConfig = { ...DEFAULT_CONFIG };
let currentToast: ToastConfig = {
  id: 0,
  visible: false,
  type: 'info',
  message: '',
  durationMs: 4000,
};

/**
 * Programmatic controller to trigger alerts/confirms/toasts anywhere in the application
 */
export const mayaAlert = {
  toast: (message: string, type: AlertType = 'info', durationMs: number = 4000): void => {
    currentToast = {
      id: Date.now() + Math.random(),
      visible: true,
      type,
      message,
      durationMs,
    };
    toastListeners.forEach((l) => l(currentToast));
  },

  alert: (message: string, title?: string, type: AlertType = 'info'): Promise<void> => {
    return new Promise((resolve) => {
      currentConfig = {
        visible: true,
        type,
        title: title || (type === 'error' ? 'Notice' : type === 'success' ? 'Success' : 'Information'),
        message,
        isConfirm: false,
        confirmText: 'Got It',
        cancelText: '',
        resolve: () => resolve(),
      };
      alertListeners.forEach((l) => l(currentConfig));
    });
  },

  success: (message: string, title = 'Success'): Promise<void> => {
    return mayaAlert.alert(message, title, 'success');
  },

  error: (message: string, title = 'Notice'): Promise<void> => {
    return mayaAlert.alert(message, title, 'error');
  },

  warning: (message: string, title = 'Warning'): Promise<void> => {
    return mayaAlert.alert(message, title, 'warning');
  },

  confirm: (options: {
    title?: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    type?: AlertType;
    isDestructive?: boolean;
    icon?: AlertConfig['icon'];
  }): Promise<boolean> => {
    return new Promise((resolve) => {
      currentConfig = {
        visible: true,
        type: options.type || 'info',
        title: options.title || 'Confirm Action',
        message: options.message,
        isConfirm: true,
        confirmText: options.confirmText || 'Confirm',
        cancelText: options.cancelText || 'Cancel',
        isDestructive: options.isDestructive,
        icon: options.icon,
        resolve: (val: boolean) => resolve(val),
      };
      alertListeners.forEach((l) => l(currentConfig));
    });
  },
};

/**
 * Global Host Component that renders the custom alert matching CommonPopup aesthetic.
 * Mount this once in RootLayout (_layout.tsx).
 */
export function AlertHost() {
  const [config, setConfig] = useState<AlertConfig>(currentConfig);
  const [toast, setToast] = useState<ToastConfig>(currentToast);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTranslateY = useRef(new Animated.Value(-24)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const useNative = Platform.OS !== 'web';
  const { width: windowWidth } = useWindowDimensions();
  const isPhone = windowWidth < 768;
  const isAdminRoute = (usePathname() || '').startsWith('/admin');
  const [cardScale] = useState(() => new Animated.Value(1));
  const [cardOpacity] = useState(() => new Animated.Value(1));

  // Card opens with a quick, gentle scale-up.
  useEffect(() => {
    if (!config.visible) return;
    cardScale.setValue(0.96);
    cardOpacity.setValue(0);
    Animated.parallel([
      Animated.spring(cardScale, { toValue: 1, tension: 160, friction: 14, useNativeDriver: useNative }),
      Animated.timing(cardOpacity, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: useNative }),
    ]).start();
  }, [config.visible, config.title, config.message, cardScale, cardOpacity, useNative]);

  useEffect(() => {
    const listener: AlertListener = (newConfig) => {
      setConfig({ ...newConfig });
    };
    alertListeners.add(listener);

    // If an alert was requested before this component finished mounting, render it immediately
    if (currentConfig.visible) {
      setConfig({ ...currentConfig });
    }

    return () => {
      alertListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    const dismissToast = () => {
      Animated.parallel([
        Animated.timing(toastOpacity, {
          toValue: 0,
          duration: 200,
          easing: Easing.in(Easing.quad),
          useNativeDriver: useNative,
        }),
        Animated.timing(toastTranslateY, {
          toValue: -20,
          duration: 200,
          easing: Easing.in(Easing.quad),
          useNativeDriver: useNative,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          currentToast = { ...currentToast, visible: false };
          setToast((prev) => ({ ...prev, visible: false }));
        }
      });
    };

    const listener: ToastListener = (newToast) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      setToast({ ...newToast });
      toastOpacity.setValue(0);
      toastTranslateY.setValue(-24);

      Animated.parallel([
        Animated.timing(toastOpacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.spring(toastTranslateY, {
          toValue: 0,
          tension: 90,
          friction: 9,
          useNativeDriver: useNative,
        }),
      ]).start();

      toastTimerRef.current = setTimeout(dismissToast, newToast.durationMs || 4000);
    };

    toastListeners.add(listener);
    return () => {
      toastListeners.delete(listener);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, [toastOpacity, toastTranslateY, useNative]);

  const toastPalette =
    toast.type === 'error'
      ? {
          bg: '#FFF1F2',
          border: '#FECDD3',
          iconBg: '#FFE4E6',
          iconColor: '#DC2626',
          textColor: '#991B1B',
          closeColor: '#E11D48',
          iconName: 'alert-circle' as const,
        }
      : toast.type === 'success'
      ? {
          bg: '#F0FDF4',
          border: '#BBF7D0',
          iconBg: '#DCFCE7',
          iconColor: '#16A34A',
          textColor: '#166534',
          closeColor: '#15803D',
          iconName: 'checkmark-circle' as const,
        }
      : toast.type === 'warning'
      ? {
          bg: '#FFF7ED',
          border: '#FED7AA',
          iconBg: '#FFEDD5',
          iconColor: '#EA580C',
          textColor: '#9A3412',
          closeColor: '#C2410C',
          iconName: 'warning' as const,
        }
      : {
          bg: '#EFF6FF',
          border: '#BFDBFE',
          iconBg: '#DBEAFE',
          iconColor: '#2563EB',
          textColor: '#1E3A8A',
          closeColor: '#3B82F6',
          iconName: 'information-circle' as const,
        };

  const toastElement = toast.visible ? (
    <View pointerEvents="box-none" style={styles.toastViewport}>
      <Animated.View
        style={[
          styles.toastBanner,
          {
            backgroundColor: toastPalette.bg,
            borderColor: toastPalette.border,
            opacity: toastOpacity,
            transform: [{ translateY: toastTranslateY }],
          },
        ]}
      >
        <View style={[styles.toastIconBadge, { backgroundColor: toastPalette.iconBg }]}>
          <Ionicons
            name={toastPalette.iconName}
            size={18}
            color={toastPalette.iconColor}
          />
        </View>
        <Text style={[styles.toastText, { color: toastPalette.textColor }]}>
          {displayMessage(toast.message, toast.type, isAdminRoute)}
        </Text>
        <Pressable
          onPress={() => {
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
            currentToast = { ...currentToast, visible: false };
            setToast((prev) => ({ ...prev, visible: false }));
          }}
          hitSlop={10}
          style={styles.toastCloseBtn}
        >
          <Ionicons name="close" size={16} color={toastPalette.closeColor} />
        </Pressable>
      </Animated.View>
    </View>
  ) : null;

  if (!config.visible) return toastElement;

  const handleConfirm = () => {
    const res = config.resolve;
    setConfig((prev) => ({ ...prev, visible: false }));
    if (res) res(true);
  };

  const handleCancel = () => {
    const res = config.resolve;
    setConfig((prev) => ({ ...prev, visible: false }));
    if (res) res(false);
  };

  // Colour follows the action: destructive confirms are red whatever their type.
  const tone = config.isDestructive ? 'error' : config.type;
  const TONES: Record<AlertType, { bg: string; fg: string; icon: AlertConfig['icon'] }> = {
    success: { bg: '#DCFCE7', fg: '#16A34A', icon: 'checkmark-circle-outline' },
    warning: { bg: '#FEF3C7', fg: '#D97706', icon: 'alert-circle-outline' },
    error: { bg: '#FEE2E2', fg: '#DC2626', icon: config.isDestructive ? 'alert-circle-outline' : 'close-circle-outline' },
    info: { bg: '#EAF0FF', fg: '#2B5BFF', icon: 'information-circle-outline' },
  };
  const palette = TONES[tone] ?? TONES.info;

  // Normal actions use the app's main button; red (destructive) actions stay a plain
  // red button, since the main button's blue glow and shimmer would not fit "Log Out" or "Delete".
  const useRedButton = config.isDestructive || (!config.isConfirm && config.type === 'error');
  const primaryButton = useRedButton ? (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        isPhone ? styles.buttonPhone : styles.buttonDesktop,
        { backgroundColor: '#DC2626' },
        pressed && styles.buttonPressed,
      ]}
      onPress={handleConfirm}
      accessibilityRole="button"
      accessibilityLabel={config.confirmText}
    >
      <Text style={styles.primaryButtonText}>{config.confirmText}</Text>
    </Pressable>
  ) : (
    <MayaPrimaryButton
      label={config.confirmText}
      onPress={handleConfirm}
      showArrow={false}
      height={isPhone ? 46 : 42}
      borderRadius={12}
      style={isPhone ? undefined : styles.mainButtonDesktop}
      textStyle={styles.mainButtonText}
    />
  );

  const cancelButton = config.isConfirm ? (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        isPhone ? styles.buttonPhone : styles.buttonDesktop,
        styles.cancelButton,
        pressed && styles.buttonPressed,
      ]}
      onPress={handleCancel}
      accessibilityRole="button"
      accessibilityLabel={config.cancelText}
    >
      <Text style={styles.cancelButtonText}>{config.cancelText}</Text>
    </Pressable>
  ) : null;

  return (
    <>
      {toastElement}
      <Modal
        transparent
        visible={config.visible}
        animationType="fade"
        onRequestClose={handleCancel}
      >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropTouch}
          onPress={config.isConfirm ? handleCancel : handleConfirm}
          accessibilityLabel="Dismiss modal"
        />

        <Animated.View
          style={[styles.card, { opacity: cardOpacity, transform: [{ scale: cardScale }] }]}
          accessibilityRole="alert"
        >
          <View style={styles.headerRow}>
            <View style={[styles.iconBox, { backgroundColor: palette.bg }]}>
              <Ionicons name={config.icon ?? palette.icon} size={22} color={palette.fg} />
            </View>
            <Text style={styles.titleText}>{config.title}</Text>
          </View>

          <Text style={styles.messageText}>{displayMessage(config.message, config.type, isAdminRoute)}</Text>

          {/* Desktop: small buttons on the right, main action last.
              Phone: full width, stacked, main action at the bottom. */}
          <View style={isPhone ? styles.buttonsPhone : styles.buttonsDesktop}>
            {cancelButton}
            {primaryButton}
          </View>
        </Animated.View>
      </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  toastViewport: {
    position: 'absolute',
    top: Platform.OS === 'web' ? 18 : 50,
    left: 20,
    right: 20,
    zIndex: 99999,
    alignItems: 'center',
  },
  toastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 18,
    maxWidth: 420,
    width: '100%',
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    ...Platform.select({
      web: {
        boxShadow: '0 8px 24px rgba(37, 99, 235, 0.12), 0 2px 8px rgba(15, 23, 42, 0.05)',
      } as any,
      default: {
        elevation: 5,
        shadowColor: '#1E3A8A',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.1,
        shadowRadius: 12,
      },
    }),
  },
  toastIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.75,
  },
  toastText: {
    flex: 1,
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 13.5,
    lineHeight: 19,
    letterSpacing: -0.1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    ...Platform.select({
      web: {
        backdropFilter: 'blur(8px)',
      } as any,
    }),
  },
  backdropTouch: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    width: '100%',
    maxWidth: 400,
    ...Platform.select({
      web: {
        boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.25), 0 2px 6px rgba(15, 23, 42, 0.06)',
      } as any,
      default: {
        elevation: 8,
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.16,
        shadowRadius: 24,
      },
    }),
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: {
    flex: 1,
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  messageText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#475569',
    lineHeight: 21,
    marginBottom: 22,
  },
  buttonsDesktop: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  buttonsPhone: {
    flexDirection: 'column',
    gap: 8,
  },
  button: {
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      web: {
        cursor: 'pointer',
      } as any,
    }),
  },
  buttonDesktop: {
    minWidth: 104,
    paddingHorizontal: 18,
  },
  buttonPhone: {
    width: '100%',
    height: 46,
  },
  cancelButton: {
    backgroundColor: '#F1F5F9',
  },
  mainButtonDesktop: {
    width: 'auto',
    minWidth: 104,
  },
  mainButtonText: {
    fontSize: 15,
  },
  cancelButtonText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 14,
    color: '#334155',
  },
  primaryButtonText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 14,
    color: '#FFFFFF',
  },
  buttonPressed: {
    opacity: 0.85,
  },
});
