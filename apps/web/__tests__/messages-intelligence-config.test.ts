// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { asProcessEnv } from './helpers/process-env';
import {
  ENABLE_MESSAGES_INTELLIGENCE_ENV,
  isMessagesIntelligenceEnabled,
} from '@/lib/messages/intelligence-config';

describe('ENABLE_MESSAGES_INTELLIGENCE is opt-in by exact string', () => {
  it('enables Messages Intelligence only for "true"', () => {
    expect(
      isMessagesIntelligenceEnabled(asProcessEnv({ [ENABLE_MESSAGES_INTELLIGENCE_ENV]: 'true' })),
    ).toBe(true);
  });

  it.each([undefined, '1', 'TRUE', 'True', 'yes', 'on', ' true', 'true ', 'false', ''])(
    'leaves Messages Intelligence disabled for %o',
    (value) => {
      const env =
        value === undefined
          ? asProcessEnv({})
          : asProcessEnv({ [ENABLE_MESSAGES_INTELLIGENCE_ENV]: value });
      expect(isMessagesIntelligenceEnabled(env)).toBe(false);
    },
  );
});
