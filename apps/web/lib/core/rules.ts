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
  buildUsageRows,
  canonicalCoordinatorDecision,
  coordinate,
  judgeVerification,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  toWorkflowDefinition,
  type AgentCapability,
  type AttributedUsageRow,
  type BudgetUsage,
  type CoordinatorResult,
  type CoreReport,
  type CoreStatus,
  type ExecutionBudget,
  type ExecutionRecord,
  type ExecutorObservation,
  type MeasurementClass,
  type ReportExecutionRow,
  type ReportUsageRow,
  type VerifierObservation,
  type WorkflowDefinition,
} from '@aicaa/rocket-core';
