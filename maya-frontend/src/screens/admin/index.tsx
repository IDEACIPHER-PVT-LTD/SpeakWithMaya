import { Redirect } from 'expo-router';

/**
 * Phone apps: the admin panel is web only (index.web.ts), so its routes just open the app.
 * Keep this list the same as index.web.ts.
 */
function NotInApp() {
  return <Redirect href="/" />;
}

export {
  NotInApp as AdminComplaintsScreen,
  NotInApp as AdminDashboardScreen,
  NotInApp as AdminHomeScreen,
  NotInApp as AdminLoginScreen,
  NotInApp as AdminMaintenanceScreen,
  NotInApp as AdminNotificationsScreen,
  NotInApp as AdminPlansScreen,
  NotInApp as AdminPromotionsScreen,
  NotInApp as AdminRoadmapScreen,
  NotInApp as AdminScenariosScreen,
  NotInApp as AdminSettingsScreen,
  NotInApp as AdminSubscriptionsScreen,
  NotInApp as AdminUsageScreen,
  NotInApp as AdminUsersScreen,
};
