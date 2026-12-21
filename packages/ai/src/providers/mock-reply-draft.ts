import { AiProviderError } from '../errors.js';
import type {
  EmailReplyDraftInput,
  EmailReplyDraftProvider,
  EmailReplyDraftResult,
} from '../types.js';
import { DEFAULT_EMAIL_REPLY_DRAFT_POLICY_VERSION } from '../types.js';

export interface MockEmailReplyDraftProviderOptions {
  result?: EmailReplyDraftResult;
  error?: AiProviderError;
  handler?: (
    input: EmailReplyDraftInput,
  ) => Promise<EmailReplyDraftResult> | EmailReplyDraftResult;
}

/** Deterministic test seam for EI reply drafting — no network. */
export class MockEmailReplyDraftProvider implements EmailReplyDraftProvider {
  readonly name = 'mock-reply-draft';
  private readonly options: MockEmailReplyDraftProviderOptions;

  constructor(options: MockEmailReplyDraftProviderOptions = {}) {
    this.options = options;
  }

  async draft(input: EmailReplyDraftInput): Promise<EmailReplyDraftResult> {
    if (this.options.error) {
      throw this.options.error;
    }
    if (this.options.handler) {
      return this.options.handler(input);
    }
    if (this.options.result) {
      return this.options.result;
    }
    return {
      draftBody: `Mock draft for ${input.subject ?? 'message'}`,
      policyVersion: DEFAULT_EMAIL_REPLY_DRAFT_POLICY_VERSION,
      modelVersion: 'mock-reply-draft',
    };
  }
}
