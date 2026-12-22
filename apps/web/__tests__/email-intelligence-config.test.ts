// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { asProcessEnv } from './helpers/process-env';
import {
  EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV,
  ENABLE_EMAIL_INTELLIGENCE_ENV,
  ENABLE_EMAIL_INTELLIGENCE_SEND_ENV,
  isEmailIntelligenceEnabled,
  isEmailIntelligenceSendEnabled,
  resolveGmailPersistPolicy,
  resolveEmailIntelligenceAccountingRecipient,
} from '@/lib/gmail/email-intelligence-config';

describe('ENABLE_EMAIL_INTELLIGENCE is opt-in by exact string', () => {
  it('enables Email Intelligence only for "true"', () => {
    expect(
      isEmailIntelligenceEnabled(asProcessEnv({ [ENABLE_EMAIL_INTELLIGENCE_ENV]: 'true' })),
    ).toBe(true);
  });

  it.each(['1', 'TRUE', 'True', 'yes', 'on', ' true', 'true ', '"true"', 'false', ''])(
    'leaves Email Intelligence disabled for %o',
    (value) => {
      expect(
        isEmailIntelligenceEnabled(asProcessEnv({ [ENABLE_EMAIL_INTELLIGENCE_ENV]: value })),
      ).toBe(false);
    },
  );

  it('keeps Inbox-only persist when the flag is off even if an allow-list is present', () => {
    expect(
      resolveGmailPersistPolicy(
        asProcessEnv({
          [EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV]: 'Label_craigslist',
        }),
      ),
    ).toEqual({ additionalLabelIds: [] });
  });

  it('uses the allow-list only when the flag is exactly true', () => {
    expect(
      resolveGmailPersistPolicy(
        asProcessEnv({
          [ENABLE_EMAIL_INTELLIGENCE_ENV]: 'true',
          [EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV]: 'Label_craigslist,Label_realtyninja',
        }),
      ),
    ).toEqual({ additionalLabelIds: ['Label_craigslist', 'Label_realtyninja'] });
  });

  it.each([undefined, 'false', 'TRUE', '1', ' true'] as const)(
    'leaves EI sending disabled unless the send flag is exactly true (%s)',
    (value) => {
      const env = asProcessEnv({
        [ENABLE_EMAIL_INTELLIGENCE_ENV]: 'true',
        ...(value === undefined ? {} : { [ENABLE_EMAIL_INTELLIGENCE_SEND_ENV]: value }),
      });
      expect(isEmailIntelligenceSendEnabled(env)).toBe(false);
    },
  );

  it('enables EI sending only when both flags are exactly true', () => {
    expect(
      isEmailIntelligenceSendEnabled(
        asProcessEnv({
          [ENABLE_EMAIL_INTELLIGENCE_ENV]: 'true',
          [ENABLE_EMAIL_INTELLIGENCE_SEND_ENV]: 'true',
        }),
      ),
    ).toBe(true);
    expect(
      isEmailIntelligenceSendEnabled(
        asProcessEnv({ [ENABLE_EMAIL_INTELLIGENCE_SEND_ENV]: 'true' }),
      ),
    ).toBe(false);
  });

  it('surfaces a configured accounting recipient only when EI is on', () => {
    expect(
      resolveEmailIntelligenceAccountingRecipient(
        asProcessEnv({
          EMAIL_INTELLIGENCE_ACCOUNTING_RECIPIENT: 'books@example.com',
        }),
      ),
    ).toBeNull();
    expect(
      resolveEmailIntelligenceAccountingRecipient(
        asProcessEnv({
          [ENABLE_EMAIL_INTELLIGENCE_ENV]: 'true',
          EMAIL_INTELLIGENCE_ACCOUNTING_RECIPIENT: 'books@example.com',
        }),
      ),
    ).toBe('books@example.com');
  });
});
