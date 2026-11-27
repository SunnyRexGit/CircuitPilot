import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ExecutionGate } from "../src/connector/execution.js";
import { validateRequest, type Operation } from "../src/shared/protocol.js";

function fixture() {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return new ExecutionGate(
    {
      set: (id, ms, callback) => {
        timers.set(id, setTimeout(callback, ms));
        return true;
      },
      clear: (id) => {
        clearTimeout(timers.get(id));
        timers.delete(id);
      },
    },
    10,
  );
}
function request(
  operation: Operation,
  params: Record<string, unknown> = {},
  extra = {},
) {
  return validateRequest({ id: randomUUID(), operation, params, ...extra });
}

test("large native DRC gets a longer deadline than ordinary reads", async () => {
  const seen: number[] = [];
  const gate = new ExecutionGate({
    set: (_id, ms) => { seen.push(ms); return true; },
    clear: () => {},
  });
  await gate.run(request("run_design_checks", { domain: "pcb" }), async () => true, () => "drc");
  await gate.run(request("get_project_info"), async () => true, () => "info");
  assert.deepEqual(seen, [110000, 20000]);
});
test("timed-out native read reports exact stage, allows reconciliation reads and blocks writes until settlement", async () => {
  const gate = fixture();
  let settle!: (value: unknown) => void;
  const unresolved = new Promise((resolve) => {
    settle = resolve;
  });
  await assert.rejects(
    gate.run(
      request("inspect_nets"),
      () => unresolved,
      () => "sch_Netlist.getNetlist(JLCEDA)",
    ),
    (e: any) =>
      e.code === "NATIVE_API_TIMEOUT" &&
      e.details.stage === "sch_Netlist.getNetlist(JLCEDA)" &&
      e.details.mayHaveApplied === false,
  );
  assert.equal(gate.pending.length, 1);
  assert.deepEqual(
    await gate.run(
      request("list_components"),
      async () => ({ observed: true }),
      () => "list",
    ),
    { observed: true },
  );
  let mutationStarted = false;
  const write = request("save_project", {
    operationId: randomUUID(),
    expectedDocumentUuid: "fixture-doc",
  });
  await assert.rejects(
    gate.run(
      write,
      async () => {
        mutationStarted = true;
      },
      () => "save",
    ),
    (e: any) => e.code === "NATIVE_API_BUSY",
  );
  assert.equal(mutationStarted, false);
  settle({ lateResult: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gate.pending.length, 0);
  assert.equal(
    await gate.run(
      write,
      async () => true,
      () => "save",
    ),
    true,
  );
});
test("expired queued request and unavailable timer never start native work", async () => {
  const gate = fixture();
  let started = false;
  await assert.rejects(
    gate.run(
      request("get_project_info", {}, { expiresAt: Date.now() - 1 }),
      async () => {
        started = true;
      },
      () => "start",
    ),
    (e: any) => e.code === "REQUEST_EXPIRED",
  );
  const broken = new ExecutionGate({ set: () => false, clear: () => {} });
  await assert.rejects(
    broken.run(
      request("get_project_info"),
      async () => {
        started = true;
      },
      () => "start",
    ),
    (e: any) => e.code === "NATIVE_TIMER_FAILED",
  );
  assert.equal(started, false);
});
