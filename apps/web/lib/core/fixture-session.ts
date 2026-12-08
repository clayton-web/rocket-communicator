import { createHmac, randomBytes } from 'node:crypto';

import type { BrowserObservation, BrowserSession } from './ai-browser-adapter';
import type { PlannerAction, PlannerElement } from '@/lib/core/rules';

export interface FixtureElement extends PlannerElement {}

export interface FixturePage {
  readonly path: string;
  readonly untrustedText: string;
  readonly verificationText: string | null;
  readonly elements: readonly FixtureElement[];
}

/**
 * In-memory fixture. A continuation opens a new session on the same world.
 * Typed text is not retained on the session after the act returns.
 */
export class FixtureWorld {
  readonly origin: string;
  submitCount = 0;
  private path: string;
  private readonly pages: Map<string, FixturePage>;
  private buttonName: string;
  private formValues: { name: string; value: string }[] = [];

  constructor(input: {
    origin: string;
    startPath: string;
    pages: readonly FixturePage[];
    submitName?: string;
  }) {
    this.origin = input.origin;
    this.path = input.startPath;
    this.pages = new Map(input.pages.map((page) => [page.path, page]));
    this.buttonName = input.submitName ?? 'Submit';
  }

  mutateSubmitName(name: string): void {
    this.buttonName = name;
  }

  setFormValues(values: readonly { name: string; value: string }[]): void {
    this.formValues = values.map((item) => ({ name: item.name, value: item.value }));
  }

  trustedOutcome(): string | null {
    return this.pages.get('/done')?.verificationText ?? null;
  }

  open(): BrowserSession {
    const world = this;
    const key = randomBytes(32);
    const conceal = (text: string) =>
      createHmac('sha256', key).update(text).digest('hex').slice(0, 16);
    return {
      origin: world.origin,
      conceal,
      trustedOutcome: () => world.trustedOutcome(),
      async observe(): Promise<BrowserObservation> {
        const page = world.pages.get(world.path);
        const elements = (page?.elements ?? []).map((element) =>
          element.consequential ? { ...element, accessibleName: world.buttonName } : element,
        );
        return {
          url: `${world.origin}${world.path}`,
          path: world.path,
          untrustedText: page?.untrustedText ?? '',
          elements,
          verificationText: page?.verificationText ?? null,
          formValues: world.formValues.map((item) => ({ name: item.name, value: item.value })),
        };
      },
      disarm() {},
      async act(action: PlannerAction): Promise<void> {
        if (action.type === 'navigate') {
          const url = new URL(action.url);
          if (url.origin !== world.origin) {
            throw new Error('origin');
          }
          world.path = url.pathname;
          return;
        }
        if (action.type === 'click') {
          const page = world.pages.get(world.path);
          const element = page?.elements.find((item) => item.selector === action.selector);
          if (element?.consequential) {
            world.submitCount += 1;
            const done = world.pages.get('/done');
            if (done) world.path = '/done';
          } else if (element?.formAction) {
            world.path = new URL(element.formAction, world.origin).pathname;
          }
          return;
        }
        if (action.type === 'read' || action.type === 'type' || action.type === 'select') {
          return;
        }
      },
      async close(): Promise<void> {
        key.fill(0);
      },
    };
  }
}
