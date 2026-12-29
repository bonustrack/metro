import { TERMS } from './terms.js';
import { PRIVACY } from './privacy.js';
import { DELETE_ACCOUNT } from './delete-account.js';

export const LEGAL_PAGES = {
  'terms-of-use': { title: 'Terms of use', text: TERMS },
  'privacy-policy': { title: 'Privacy policy', text: PRIVACY },
  'delete-account': { title: 'Delete your account', text: DELETE_ACCOUNT },
} as const;
