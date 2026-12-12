export interface UsageEntry {
  readonly taskId: string;
  readonly callSequence: number;
  readonly state: string;
  readonly costNano: number;
  readonly provider: string;
  readonly model: string;
  readonly capability: string;
  readonly inputTokens: number;
  /** Null when the provider did not report cached input. Zero is a reported zero. */
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number;
  readonly providerReportedUsd: number | null;
  readonly measurement: 'actual' | 'estimated';
  readonly pricingVersion: string;
}

export interface UsageRecorder {
  record(entry: UsageEntry): Promise<void>;
  entries(): readonly UsageEntry[];
}

export function createMemoryUsage(): UsageRecorder {
  const rows: UsageEntry[] = [];
  return {
    entries: () => rows,
    async record(entry) {
      if (!Number.isFinite(entry.costNano) || entry.costNano < 0) throw new Error('usage_cost');
      const index = rows.findIndex(
        (row) => row.taskId === entry.taskId && row.callSequence === entry.callSequence,
      );
      if (index >= 0) rows[index] = entry;
      else rows.push(entry);
    },
  };
}
