import type { MeasurementClass } from './report.js';

/** Usage row plus the attribution that already lives on the Core request. No new column. */
export interface AttributedUsageRow {
  readonly requestId: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly organizationId: string;
  readonly actorId: string;
  readonly kind: string;
  readonly quantity: number | null;
  readonly unit: string;
  readonly costAmount: number | null;
  readonly currency: null;
  readonly pricingVersion: null;
  readonly measurementClass: MeasurementClass;
}

/**
 * One usage set for an execution, including a failed execution.
 * Tokens and cost stay unavailable. Browser time and steps are estimated.
 * Attribution is the request, capability id and version, organization, and actor.
 */
export function buildUsageRows(input: {
  readonly requestId: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly organizationId: string;
  readonly actorId: string;
  readonly durationMs: number;
  readonly steps: number;
}): readonly AttributedUsageRow[] {
  const shared = {
    requestId: input.requestId,
    capabilityId: input.capabilityId,
    capabilityVersion: input.capabilityVersion,
    organizationId: input.organizationId,
    actorId: input.actorId,
    costAmount: null,
    currency: null,
    pricingVersion: null,
  } as const;
  return [
    {
      ...shared,
      kind: 'browser_seconds',
      quantity: input.durationMs / 1000,
      unit: 's',
      measurementClass: 'estimated',
    },
    {
      ...shared,
      kind: 'steps',
      quantity: input.steps,
      unit: 'count',
      measurementClass: 'estimated',
    },
    {
      ...shared,
      kind: 'tokens',
      quantity: null,
      unit: 'token',
      measurementClass: 'unavailable',
    },
    {
      ...shared,
      kind: 'cost',
      quantity: null,
      unit: 'usd',
      measurementClass: 'unavailable',
    },
  ];
}
