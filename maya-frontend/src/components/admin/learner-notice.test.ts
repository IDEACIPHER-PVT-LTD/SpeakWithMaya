import { describe, expect, it, vi } from 'vitest';
vi.mock('react-native', () => ({ StyleSheet: { create: (s: unknown) => s }, View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' }));
vi.mock('@/theme/fonts', () => ({ fontStyle: () => ({}) }));
vi.mock('@/hooks/useLiveCall', () => ({ getBackendBaseUrl: () => '' }));
vi.mock('@/services/store/admin-auth-store', () => ({ AdminAuthStore: { getToken: () => '' } }));
vi.mock('@/components/ui/alert-modal', () => ({ mayaAlert: {} }));
import { colomboIso } from './LearnerNoticeCard';

describe('colomboIso', () => {
  it('turns Sri Lanka time into ISO with +05:30', () => expect(colomboIso('2026-12-14 01:00')).toBe('2026-12-14T01:00:00+05:30'));
  it('refuses other shapes', () => {
    expect(colomboIso('14/12/2026 1am')).toBeNull();
    expect(colomboIso('2026-13-40 25:00')).toBeNull();
  });
});
