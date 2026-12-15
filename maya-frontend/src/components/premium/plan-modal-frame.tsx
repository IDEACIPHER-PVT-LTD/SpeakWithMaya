import React, { useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Platform,
  Animated,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

/**
 * Shared frame for the plan popups: a bottom sheet on phones, a centred card on tablet/desktop.
 * Tapping the dark backdrop or the ✕ closes it. `header` stays put while the content scrolls.
 */
export function PlanModalFrame({
  visible,
  onClose,
  children,
  maxWidth = 460,
  cardStyle,
  dismissible = true,
  header,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: number;
  cardStyle?: StyleProp<ViewStyle>;
  dismissible?: boolean;
  header?: React.ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isSheet = width < 768;
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        tension: 65,
        friction: 11,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [visible, anim]);

  return (
    <Modal transparent statusBarTranslucent visible={visible} animationType="none" onRequestClose={onClose}>
      <View style={[styles.backdrop, isSheet ? styles.backdropSheet : styles.backdropCenter]}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdropDim,
            {
              opacity: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              }),
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={dismissible ? onClose : undefined}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.card,
            isSheet ? styles.cardSheet : [styles.cardCenter, { maxWidth }],
            { maxHeight: isSheet ? height * 0.94 : Math.min(height - 48, 860) },
            isSheet
              ? {
                  transform: [
                    {
                      translateY: anim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [Math.max(height, 700), 0],
                      }),
                    },
                  ],
                }
              : {
                  opacity: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 1],
                    extrapolate: 'clamp',
                  }),
                  transform: [
                    {
                      scale: anim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.95, 1],
                      }),
                    },
                  ],
                },
            cardStyle,
          ]}
        >
          {isSheet && <View style={styles.handle} />}
          {dismissible && (
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}
            >
              <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
                <Path d="M18 6L6 18M6 6l12 12" stroke="#475569" strokeWidth={2.6} strokeLinecap="round" />
              </Svg>
            </Pressable>
          )}
          {header}
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.scrollContent,
              isSheet && insets.bottom > 0 && { paddingBottom: insets.bottom },
            ]}
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  backdropDim: {
    backgroundColor: 'rgba(8, 15, 35, 0.48)',
  },
  backdropSheet: { justifyContent: 'flex-end' },
  backdropCenter: { justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: {
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  cardSheet: {
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: 'none' } as any)
      : { shadowOpacity: 0, shadowRadius: 0, elevation: 0 }),
  },
  cardCenter: {
    width: '100%',
    borderRadius: 28,
    ...Platform.select({
      web: { boxShadow: '0 24px 64px rgba(15, 23, 42, 0.28)' } as any,
      default: { elevation: 24 },
    }),
  },
  handle: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.65)',
    zIndex: 3,
  },
  close: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 4,
  },
  scrollContent: { flexGrow: 1 },
});
