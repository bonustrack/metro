import { applicationId } from 'expo-application';

const DEV_CLIENT_ID = 'box.metro.dev';

export const isDevClient = (): boolean => applicationId === DEV_CLIENT_ID;

export const appScheme = (): string => (isDevClient() ? 'metro-dev' : 'metro');
