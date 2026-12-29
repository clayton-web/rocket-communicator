/** Injected by tests only; no live scenario launcher is provided. */
export interface SlotLaunchRequest {
  readonly taskId: string;
  readonly slotIndex: number;
  readonly profileDir: string;
  readonly runDir: string;
  readonly uidStart: number;
  readonly uidCount: number;
  readonly scenario: string | null;
}

export interface SlotLaunchResult {
  readonly ok: boolean;
  readonly effects: number;
}

export interface SlotLauncher {
  launch(request: SlotLaunchRequest): Promise<SlotLaunchResult>;
  /** Ask in-flight scenarios to end. Shutdown calls this before it waits. */
  stop?(): void;
  /** Ask one in-flight scenario to end. Cancel calls this before it records the task. */
  abort?(taskId: string): void;
  /**
   * While true, every in-flight gate refuses consequential forwards. A
   * scenario whose gate cannot be told is aborted.
   */
  pauseForwards?(paused: boolean): void;
}
