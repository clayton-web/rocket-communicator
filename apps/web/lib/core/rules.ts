/**
 * Web consumes the Rocket Core rules. Auth, persistence, transport, and the
 * Playwright adapter stay in apps/web.
 */
export {
  CORE_STATUSES,
  MS_A_BUDGET,
  budgetBreach,
  canTransition,
  injectionSuspected,
  buildCoreReport,
  type BudgetUsage,
  type CoreReport,
  type CoreStatus,
  type ExecutionBudget,
  type MeasurementClass,
  type ReportExecutionRow,
  type ReportUsageRow,
} from '@aicaa/rocket-core';
