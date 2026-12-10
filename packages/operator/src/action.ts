import type { AiProviderErrorCode } from '@aicaa/ai';

/** Providers with a recorded computer-use or function-tool wire format. */
export const COMPUTER_PROVIDERS = ['openai', 'anthropic', 'gemini', 'grok'] as const;

export type ComputerProvider = (typeof COMPUTER_PROVIDERS)[number];

export type Point = {
  readonly kind: 'point';
  readonly x: number;
  readonly y: number;
  readonly space: 'pixels' | 'normalized-1000';
};

export type Target = Point | { readonly kind: 'ref'; readonly ref: string };

/**
 * Provider-neutral computer action.
 * Coordinates stay in the provider's space. The browser scales them.
 */
export type ComputerAction =
  | {
      readonly kind: 'click';
      readonly target: Target;
      readonly button: 'left' | 'right' | 'middle';
      readonly clicks: 1 | 2 | 3;
      readonly modified: boolean;
    }
  | {
      readonly kind: 'type';
      readonly text: string;
      readonly target: Point | null;
      readonly submit: boolean;
      readonly clear: boolean;
    }
  | {
      readonly kind: 'scroll';
      readonly target: Point | null;
      readonly dx: number;
      readonly dy: number;
      readonly unit: 'pixels' | 'notches';
    }
  | { readonly kind: 'key'; readonly keys: readonly string[] }
  | { readonly kind: 'navigate'; readonly url: string }
  | { readonly kind: 'screenshot' };

/** The HTTP effect a consequential action would send. Bytes are exact. */
export interface HttpEffect {
  readonly method: string;
  readonly url: string;
  readonly body: Buffer;
  readonly contentType: string;
  readonly cookie: string;
}

export type ActionPreview =
  | { readonly class: 'read_only' }
  | { readonly class: 'consequential'; readonly effect: HttpEffect }
  | { readonly class: 'ambiguous' };

/**
 * Sandboxed browser. Step 1's Chrome implements this.
 * `preview` is trusted code. The model does not supply the class or the effect.
 * `dispatch` is only for an S2 gate after a matching owner ticket.
 */
export interface ComputerBrowser {
  preview(action: ComputerAction): Promise<ActionPreview>;
  performReadOnly(action: ComputerAction): Promise<void>;
  dispatch(effect: HttpEffect): Promise<void>;
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Provider-reported money, when the payload has a cost field. Null when absent. */
  readonly reportedCost: string | null;
}

export type ParseFailure = AiProviderErrorCode | 'safety-check' | 'injection_suspected';

export type ParseResult =
  | {
      readonly ok: true;
      readonly actions: readonly ComputerAction[];
      readonly usage: TokenUsage;
      readonly prose: readonly string[];
    }
  | { readonly ok: false; readonly reason: ParseFailure };
