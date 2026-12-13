// Silence the native-module warnings jest-expo cannot resolve for pure-logic tests.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edition: 'subscriber', apiBaseUrl: 'https://example.test' } } },
}));
