import { Platform } from 'react-native';

/**
 * In-app purchases / upgrades are only shown on Web.
 * On native mobile apps (iOS & Android), purchase/upgrade/top-up buttons and checkout sheets are hidden.
 */
export const PURCHASES_ENABLED = Platform.OS === 'web';
