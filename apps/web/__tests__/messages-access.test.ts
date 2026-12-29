// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { messagesAccessForOwner } from '@/lib/core/messages-access';

describe('MI-003 queue-only owner access', () => {
  const env = {
    CORE_MESSAGES_WEB_ENABLED: 'true',
    CORE_ISOLATED_DEV_HOST: 'true',
    OWNER_USER_ID: 'owner',
    OWNER_ORGANIZATION_ID: 'org',
  };
  it('requires both exact flags and the configured owner and organization', () => {
    expect(messagesAccessForOwner('owner', 'org', env)).toBe(true);
    expect(messagesAccessForOwner('owner', 'org', {})).toBe(false);
    expect(
      messagesAccessForOwner('owner', 'org', { ...env, CORE_ISOLATED_DEV_HOST: 'false' }),
    ).toBe(false);
    expect(
      messagesAccessForOwner('owner', 'org', { ...env, CORE_MESSAGES_WEB_ENABLED: 'false' }),
    ).toBe(false);
    expect(messagesAccessForOwner('other', 'org', env)).toBe(false);
    expect(messagesAccessForOwner('owner', 'other', env)).toBe(false);
    expect(
      messagesAccessForOwner('', '', { ...env, OWNER_USER_ID: '', OWNER_ORGANIZATION_ID: '' }),
    ).toBe(false);
  });
});
