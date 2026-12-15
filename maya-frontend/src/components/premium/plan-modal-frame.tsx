import React from 'react';
import {
  Modal,
  View,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Platform,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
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
  const isSheet = width < 768;

  return (
    <Modal transparent visible={visible} animationType={isSheet ? 'slide' : 'fade'} onRequestClose={onClose}>
      <View style={[styles.backdrop, isSheet ? styles.backdropSheet : styles.backdropCenter]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismissible ? onClose : undefined}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            isSheet ? styles.cardSheet : [styles.cardCenter, { maxWidth }],
            { maxHeight: isSheet ? height * 0.94 : Math.min(height - 48, 860) },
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
            contentContainerStyle={styles.scrollContent}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 15, 35, 0.55)',
  },
  backdropSheet: { justifyContent: 'flex-end' },
  backdropCenter: { justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: {
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 24px 64px rgba(15, 23, 42, 0.28)' } as any,
      default: { elevation: 24 },
    }),
  },
  cardSheet: {
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  cardCenter: {
    width: '100%',
    borderRadius: 28,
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
