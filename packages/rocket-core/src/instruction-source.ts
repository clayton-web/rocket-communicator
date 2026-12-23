import {
  CANCEL_CAPABILITY,
  CONTACT_INTELLIGENCE_LOOKUP_INSTRUCTIONS,
  REPORT_CAPABILITY,
  SYNTHETIC_AI_BROWSE_INSTRUCTIONS,
  SYNTHETIC_PAGE_READ_CAPABILITY,
} from './capability.js';

/**
 * SHA-256 of the canonical instruction text extracted from its home.
 * The text is not copied here. A mismatch means the home drifted or the
 * text offered to the planner is not the extracted source.
 */
export const INSTRUCTION_SOURCE_PINS = {
  'PS-R': '9af83d07e7ac0b6094cb6a873caa20abb90162bb5a7ff88883cbdd5fd442a7c6',
  'CA-0': '5865ea7929e50cb8b77343f04ec3b3668e2afc33db6c33fa24437a88a588e07a',
  'synthetic-page-read': 'f7dda84263c1bd96b229f2fbb54c41192385f932e0593051b8b44d577bbd10cc',
  report: '8c56fc06199a849c662dad2c16d7867e2c6ea1a911b55dfb683fc2751b8b2c1c',
  cancel: '69e1ecf6ffb52947373408063808bcadf154bdfdb985b6be5c595b7426429e64',
  'synthetic-ai-browse': 'c1f6841f656d59d7db9903dee57885b550b71257cba374762bf35bec2d2c080e',
  'contact-intelligence-lookup': 'b536a008180b5b9a0c91a40125126d2bb7087df6c54d135c01aacf87d1675835',
} as const;

export type InstructionSourceId = keyof typeof INSTRUCTION_SOURCE_PINS;

export const INSTRUCTION_SOURCE_HOMES: Record<InstructionSourceId, string> = {
  'PS-R': 'docs/rocket-core/DECISION_REGISTER.md',
  'CA-0': 'docs/rocket-core/DECISION_REGISTER.md',
  'synthetic-page-read': 'packages/rocket-core/src/capability.ts',
  report: 'packages/rocket-core/src/capability.ts',
  cancel: 'packages/rocket-core/src/capability.ts',
  'synthetic-ai-browse': 'packages/rocket-core/src/capability.ts',
  'contact-intelligence-lookup': 'packages/rocket-core/src/capability.ts',
};

const CAPABILITY_TEXT: Record<string, string> = {
  'synthetic-page-read': SYNTHETIC_PAGE_READ_CAPABILITY.instructions,
  report: REPORT_CAPABILITY.instructions,
  cancel: CANCEL_CAPABILITY.instructions,
  'synthetic-ai-browse': SYNTHETIC_AI_BROWSE_INSTRUCTIONS,
  'contact-intelligence-lookup': CONTACT_INTELLIGENCE_LOOKUP_INSTRUCTIONS,
};

/** Pull one decision-register bullet. Returns null when the home has no such line. */
export function extractRegisterInstruction(markdown: string, id: 'PS-R' | 'CA-0'): string | null {
  const needle = `- ${id}: `;
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith(needle)) {
      const text = trimmed.slice(needle.length).trim();
      return text.length > 0 ? text : null;
    }
  }
  return null;
}

export function capabilityInstructionText(id: string): string | null {
  return CAPABILITY_TEXT[id] ?? null;
}

export function instructionContentRevision(
  home: string,
  text: string,
  digest: (value: string) => string,
): string {
  return digest(`${home}\n${text}`);
}

export type SourceCheck =
  | { readonly ok: true; readonly pin: string; readonly revision: string; readonly text: string }
  | {
      readonly ok: false;
      readonly failure: 'missing' | 'tampered';
      readonly instructionId: string;
    };

/**
 * Compare extracted text with the source pin. The planner may receive the text
 * only when this returns ok. A missing or different text fails closed.
 */
export function verifyExtractedInstruction(input: {
  readonly id: InstructionSourceId;
  readonly text: string | null;
  readonly digest: (value: string) => string;
}): SourceCheck {
  if (input.text === null || input.text.trim() === '') {
    return { ok: false, failure: 'missing', instructionId: input.id };
  }
  const pin = input.digest(input.text);
  if (pin !== INSTRUCTION_SOURCE_PINS[input.id]) {
    return { ok: false, failure: 'tampered', instructionId: input.id };
  }
  return {
    ok: true,
    pin,
    revision: instructionContentRevision(
      INSTRUCTION_SOURCE_HOMES[input.id],
      input.text,
      input.digest,
    ),
    text: input.text,
  };
}
