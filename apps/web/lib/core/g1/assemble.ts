import type { ContextTurn } from '../ask';
import { assembleAskPrompt } from '../ask';
import { STEP6_OBJECTIVE_CAP } from '../step6-queue';
import { selectInstructions } from './folders';
import { routeTurn, type RouteDecision } from './policy';

/** Server-side G1 flag. Off unless the process explicitly sets CORE_G1_UNIFIED=true. */
export function isG1UnifiedEnabled(): boolean {
  return process.env.CORE_G1_UNIFIED === 'true';
}

/**
 * Most of the fixed 2,000-character objective that folder excerpts may use. The rest stays
 * for earlier conversation, which the same 6-turn limit still governs.
 */
export const G1_INSTRUCTION_BUDGET = 900;

export interface G1AskAssembly {
  readonly prompt: string;
  readonly included: string[];
  readonly decision: RouteDecision;
  readonly sections: readonly string[];
  readonly dropped: readonly string[];
}

/**
 * One shared assistant: route, select folder excerpts, then assemble the ask exactly as the
 * existing path does, with the excerpts placed after the owner's message and before context.
 * The owner's message stays first so the digest-checked recovery in ownerMessageFrom still works.
 */
export function assembleG1AskPrompt(
  message: string,
  recent: readonly ContextTurn[],
): G1AskAssembly {
  const decision = routeTurn(message);
  const folders = decision.route === 'assistant' ? decision.folders : [];
  const headLength = 'Owner:\n'.length + message.length;
  const budget = Math.max(0, Math.min(G1_INSTRUCTION_BUDGET, STEP6_OBJECTIVE_CAP - headLength));
  const selected = selectInstructions(message, decision, folders, budget);
  const assembled = assembleAskPrompt(message, recent, selected.block);
  return {
    prompt: assembled.prompt,
    included: assembled.included,
    decision,
    sections: selected.sections,
    dropped: selected.dropped,
  };
}

/** Audit summary with no owner text: route, folders, capabilities, effort, excerpt ids. */
export function g1AuditNote(a: G1AskAssembly): string {
  const d = a.decision;
  const parts = ['G1 unified: route ' + d.route];
  if (d.route === 'assistant') {
    parts.push('folders ' + (d.folders.join(',') || 'none'));
    parts.push('capabilities ' + d.capabilities.join(','));
    parts.push('effort ' + d.effort);
  } else {
    parts.push('reason ' + d.reason);
  }
  parts.push('excerpts ' + (a.sections.join(',') || 'none'));
  if (a.dropped.length > 0) parts.push('dropped ' + a.dropped.join(','));
  return parts.join('; ') + '.';
}
