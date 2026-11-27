import {
  PilotError,
  writes,
  type Operation,
  type Request,
} from "../shared/protocol.js";

export type NativeTimers = {
  set: (id: string, milliseconds: number, callback: () => void) => boolean;
  clear: (id: string) => void;
};

/** Timeout does not cancel EDA APIs. Reads may reconcile; writes wait for all native calls to settle. */
export class ExecutionGate {
  private active = new Map<string, Operation>();
  constructor(
    private timers: NativeTimers,
    private timeoutMs = 20000,
  ) {}
  get pending() {
    return [...this.active].map(([requestId, operation]) => ({
      requestId,
      operation,
    }));
  }
  run(
    request: Request,
    work: () => Promise<unknown>,
    stage: () => string,
  ): Promise<unknown> {
    if (request.expiresAt && Date.now() >= request.expiresAt)
      return Promise.reject(
        new PilotError(
          "REQUEST_EXPIRED",
          "Request expired before execution; no EDA call was started",
        ),
      );
    if (writes.has(request.operation) && this.active.size)
      return Promise.reject(
        new PilotError(
          "NATIVE_API_BUSY",
          "Earlier native calls have not settled; read back before further writes",
          this.pending,
        ),
      );
    if (this.active.size >= 8)
      return Promise.reject(
        new PilotError(
          "NATIVE_API_BUSY",
          "Too many unresolved native reads; restart/reconcile EDA before continuing",
          this.pending,
        ),
      );
    const timerId = `circuitpilot-request-${request.id}`;
    const deadlineMs = request.operation === 'auto_route_pcb' ? 905000 : request.operation === "run_design_checks" ? 110000 : this.timeoutMs;
    return new Promise((resolve, reject) => {
      const scheduled = this.timers.set(timerId, deadlineMs, () => {
        reject(
          new PilotError(
            "NATIVE_API_TIMEOUT",
            "Native EDA call timed out; cancellation is not guaranteed",
            {
              operation: request.operation,
              stage: stage(),
              timeoutMs: deadlineMs,
              mayHaveApplied: writes.has(request.operation),
            },
          ),
        );
      });
      if (!scheduled) {
        reject(
          new PilotError(
            "NATIVE_TIMER_FAILED",
            "Could not start native deadline; no EDA call was started",
          ),
        );
        return;
      }
      this.active.set(request.id, request.operation);
      const finish = () => {
        try {
          this.timers.clear(timerId);
        } catch {
          /* deadline cleanup must not hide the native result */
        }
        this.active.delete(request.id);
      };
      Promise.resolve()
        .then(work)
        .then(
          (value) => {
            finish();
            resolve(value);
          },
          (error) => {
            finish();
            reject(error);
          },
        );
    });
  }
}
