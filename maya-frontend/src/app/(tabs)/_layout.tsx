import { Tabs } from 'expo-router';
import { MobileBottomTabs, type MobileBottomTabsProps } from '@/components/navigation/mobile-bottom-tabs';

const SCREEN_OPTIONS = {
  headerShown: false,
  animation: 'none' as const,
  // Keep screens unfrozen so Reanimated/Animated nodes never deadlock Android UI thread
  freezeOnBlur: false,
  // Mount each tab on first visit instead of mounting all 4 giant screens at startup
  lazy: true,
};

const renderTabBar = (props: MobileBottomTabsProps) => <MobileBottomTabs {...props} />;

/**
 * Tab navigator layout for the main app screens.
 *
 * With this <Tabs> layout:
 * - All four screens stay mounted in memory after first render
 * - Switching tabs is a 0ms view swap (no React tree destruction)
 * - The custom MobileBottomTabs component provides the tab bar on phone
 * - On desktop (≥768px), the tab bar hides and DesktopSidebar (in each screen) takes over
 */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={SCREEN_OPTIONS}
    >
      <Tabs.Screen
        name="dashboard"
        options={{ title: 'Home · SpeakwithMaya' }}
      />
      <Tabs.Screen
        name="roadmap"
        options={{ title: 'Roleplays · SpeakwithMaya' }}
      />
      <Tabs.Screen
        name="history"
        options={{ title: 'History · SpeakwithMaya' }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: 'Account · SpeakwithMaya' }}
      />
    </Tabs>
  );
}
