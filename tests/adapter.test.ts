import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EdaAdapter, persistenceFingerprint } from "../src/connector/adapter.js";
import { validateRequest } from "../src/shared/protocol.js";

test("reload fingerprint tolerates native four-decimal coordinate serialization", () => {
  const before = { id: "part", x: 5230.956000163996, y: -2134.276899999998 };
  const after = { id: "part", x: 5230.956, y: -2134.2769 };
  assert.equal(persistenceFingerprint(before), persistenceFingerprint(after));
  assert.notEqual(persistenceFingerprint(before), persistenceFingerprint({ ...after, x: 5230.957 }));
  assert.notEqual(persistenceFingerprint(before), persistenceFingerprint({ ...after, id: "other" }));
});

test("PCB reload ignores net ordering and serialized hidden metadata coordinates", async () => {
  let reopened = false;
  const api = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb", tabId: "tab", documentType: 3 }) },
    pcb_Document: { save: async () => true },
    pcb_PrimitiveComponent: { getAll: async () => [] },
    pcb_Net: { getAllNets: async () => reopened ? [{ net: "A", length: 100.0001 }, { net: "B", length: 30 }] : [{ net: "B", length: 30 }, { net: "A", length: 100 }] },
    pcb_Layer: { getTheNumberOfCopperLayers: async () => 2 },
    pcb_PrimitiveLine: { getAll: async () => [] },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitiveArc: { getAll: async () => [] },
    pcb_PrimitivePolyline: { getAll: async () => [] },
    pcb_PrimitiveAttribute: { getAll: async () => [{
      getState_PrimitiveId: () => "hidden-device",
      getState_PrimitiveType: () => "Attribute",
      getState_X: () => reopened ? 0 : 473.255999836,
      getState_Y: () => reopened ? 0 : -3753.96880000003,
      getState_KeyVisible: () => false,
      getState_ValueVisible: () => false,
    }] },
    dmt_EditorControl: {
      closeDocument: async () => true,
      openDocument: async () => { reopened = true; return "tab"; },
      waitForDocumentReady: async () => true,
    },
  } as unknown as typeof eda;
  const result = await new EdaAdapter(api).execute(validateRequest({
    id: randomUUID(), operation: "reload_and_verify",
    params: { operationId: randomUUID(), expectedDocumentUuid: "pcb" },
  })) as { readbackMatched: boolean };
  assert.equal(result.readbackMatched, true);
});

test("PCB import reports a pending native apply instead of claiming completion", async () => {
  const api = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb", documentType: 3 }) },
    pcb_Document: { importChanges: async () => true },
    pcb_PrimitiveComponent: { getAll: async () => [] },
  } as unknown as typeof eda;
  const result = (await new EdaAdapter(api).execute(validateRequest({
    id: randomUUID(),
    operation: "import_schematic_to_pcb",
    params: { operationId: randomUUID(), expectedDocumentUuid: "pcb", schematicUuid: "sch" },
  }))) as Record<string, unknown>;
  assert.equal(result.importCommandAccepted, true);
  assert.equal(result.verified, false);
  assert.deepEqual(result.components, []);
  assert.equal("imported" in result, false);
});

test("adapter document guard blocks mutation after focus changes", async () => {
  let called = false;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: "different",
        documentType: 1,
      }),
    },
    sch_PrimitiveComponent: {
      modify: async () => {
        called = true;
      },
    },
  } as unknown as typeof eda;
  const adapter = new EdaAdapter(api);
  await assert.rejects(
    () =>
      adapter.execute(
        validateRequest({
          id: randomUUID(),
          operation: "move_component",
          params: {
            operationId: randomUUID(),
            expectedDocumentUuid: "expected",
            primitiveId: "x",
            x: 1,
            y: 1,
          },
        }),
      ),
    /Active document/,
  );
  assert.equal(called, false);
});
test("adapter does not treat save false as persistence proof", async () => {
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_Document: { save: async () => false },
  } as unknown as typeof eda;
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "save_project",
          params: { operationId: randomUUID(), expectedDocumentUuid: "doc" },
        }),
      ),
    /saved:true/,
  );
});
test("connect_pins uses fresh physical pin coordinates and rejects missing pins", async () => {
  let line: number[] = [];
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_PrimitiveComponent: {
      getAllPinsByPrimitiveId: async (id: string) => [
        {
          getState_PinNumber: () => "1",
          getState_NoConnected: () => false,
          getState_X: () => (id === "a" ? 10 : 30),
          getState_Y: () => 20,
        },
      ],
    },
    sch_PrimitiveWire: {
      create: async (points: number[]) => {
        line = points;
        return { getState_PrimitiveId: () => "wire" };
      },
    },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc",
    from: { componentId: "a", pinNumber: "1" },
    to: { componentId: "b", pinNumber: "1" },
    net: "VCC",
  };
  await new EdaAdapter(api).execute(
    validateRequest({ id: randomUUID(), operation: "connect_pins", params }),
  );
  assert.deepEqual(line, [10, 20, 30, 20]);
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "connect_pins",
          params: { ...params, to: { componentId: "b", pinNumber: "2" } },
        }),
      ),
    /one physical pin/,
  );
});
test("reload proves save, reopen, readiness and fresh snapshot agreement", async () => {
  let saved = false,
    closed = false,
    opened = false,
    reads = 0;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: "doc",
        documentType: 1,
        tabId: "tab",
      }),
    },
    sch_Document: {
      save: async () => {
        saved = true;
        return true;
      },
    },
    sch_PrimitiveComponent: {
      getAll: async () => {
        reads++;
        return [{ getState_PrimitiveId: () => "R1", getState_X: () => 10 }];
      },
    },
    sch_Netlist: { getNetlist: async () => "fixture raw netlist" },
    sch_PrimitiveWire: { getAll: async () => [] },
    dmt_EditorControl: {
      closeDocument: async () => {
        assert(saved);
        closed = true;
        return true;
      },
      openDocument: async () => {
        assert(closed);
        opened = true;
        return "newtab";
      },
      waitForDocumentReady: async () => true,
    },
  } as unknown as typeof eda;
  const result = (await new EdaAdapter(api).execute(
    validateRequest({
      id: randomUUID(),
      operation: "reload_and_verify",
      params: { operationId: randomUUID(), expectedDocumentUuid: "doc" },
    }),
  )) as { readbackMatched: boolean };
  assert.equal(opened, true);
  assert.equal(reads, 3);
  assert.equal(result.readbackMatched, true);
});
test("connect_pins normalizes observed rotation noise while preserving nonorthogonal-path rejection", async () => {
  let line: number[] = [];
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_PrimitiveComponent: {
      getAllPinsByPrimitiveId: async (id: string) => [
        {
          getState_PinNumber: () => "1",
          getState_NoConnected: () => false,
          getState_X: () => (id === "a" ? 470 : 529.9999999999999),
          getState_Y: () => (id === "a" ? 500 : 500.00000000000006),
        },
      ],
    },
    sch_PrimitiveWire: {
      create: async (points: number[]) => {
        line = points;
        return { getState_PrimitiveId: () => "fixture-wire" };
      },
    },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc",
    from: { componentId: "a", pinNumber: "1" },
    to: { componentId: "b", pinNumber: "1" },
    net: "fixture-net",
  };
  await new EdaAdapter(api).execute(
    validateRequest({ id: randomUUID(), operation: "connect_pins", params }),
  );
  assert.deepEqual(line, [470, 500, 530, 500]);
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "connect_pins",
          params: { ...params, waypoints: [{ x: 490, y: 510 }] },
        }),
      ),
    /orthogonal/,
  );
});
test("inspect_nets uses explicit supported format and does not chain a second potentially hanging API", async () => {
  let passedFormat: unknown;
  const stages: string[] = [];
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_Netlist: {
      getNetlist: async (format: unknown) => {
        passedFormat = format;
        return "synthetic-netlist";
      },
    },
  } as unknown as typeof eda;
  const result = (await new EdaAdapter(api, (stage) =>
    stages.push(stage),
  ).execute(
    validateRequest({
      id: randomUUID(),
      operation: "inspect_nets",
      params: {},
    }),
  )) as { format: string; verified: boolean };
  assert.equal(passedFormat, "Protel2");
  assert.equal(result.verified, false);
  assert.equal(stages.at(-1), "sch_Netlist.getNetlist(Protel2)");
});
test("wire modification rejects stale net and diagonal path before mutation", async () => {
  let modifications = 0;
  const wire = {
    getState_Net: () => "fixture-net",
    getState_PrimitiveId: () => "wire",
  };
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_PrimitiveWire: {
      get: async () => wire,
      modify: async (_id: unknown, property: { net?: string }) => {
        assert.equal(property.net, "fixture-net");
        modifications++;
        return wire;
      },
    },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc",
    primitiveId: "wire",
    expectedNet: "wrong-net",
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
  };
  const run = (value: typeof params) =>
    new EdaAdapter(api).execute(
      validateRequest({
        id: randomUUID(),
        operation: "modify_schematic_wire",
        params: value,
      }),
    );
  await assert.rejects(
    () => run(params),
    (e: any) => e.code === "WIRE_CHANGED",
  );
  await assert.rejects(
    () =>
      run({
        ...params,
        expectedNet: "fixture-net",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
        ],
      }),
    (e: any) => e.code === "INVALID_WIRE_PATH",
  );
  assert.equal(modifications, 0);
  await run({ ...params, expectedNet: "fixture-net" });
  assert.equal(modifications, 1);
});
test("reload detects changed wire geometry even if components and netlist are unchanged", async () => {
  let reopened = false;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: "doc",
        tabId: "tab",
        documentType: 1,
      }),
    },
    sch_Document: { save: async () => true },
    sch_PrimitiveComponent: { getAll: async () => [] },
    sch_Netlist: { getNetlist: async () => "fixture netlist" },
    sch_PrimitiveWire: {
      getAll: async () => [
        {
          getState_PrimitiveId: () => "wire",
          getState_Line: () => [0, 0, reopened ? 20 : 10, 0],
        },
      ],
    },
    dmt_EditorControl: {
      closeDocument: async () => true,
      openDocument: async () => {
        reopened = true;
        return "tab";
      },
      waitForDocumentReady: async () => true,
    },
  } as unknown as typeof eda;
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "reload_and_verify",
          params: { operationId: randomUUID(), expectedDocumentUuid: "doc" },
        }),
      ),
    (e: any) =>
      e.code === "PERSISTENCE_MISMATCH" && e.details.reloaded === true,
  );
});
test("reload proves fresh data even when optional open return and host readiness signal are absent", async () => {
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: "doc",
        tabId: "actual-tab",
        documentType: 1,
      }),
    },
    sch_Document: { save: async () => true },
    sch_PrimitiveComponent: { getAll: async () => [] },
    sch_Netlist: { getNetlist: async () => "fixture netlist" },
    sch_PrimitiveWire: { getAll: async () => [] },
    dmt_EditorControl: {
      closeDocument: async () => true,
      openDocument: async () => undefined,
      waitForDocumentReady: async (id: string) => {
        assert.equal(id, "actual-tab");
        return false;
      },
    },
  } as unknown as typeof eda;
  const result = (await new EdaAdapter(api).execute(
    validateRequest({
      id: randomUUID(),
      operation: "reload_and_verify",
      params: { operationId: randomUUID(), expectedDocumentUuid: "doc" },
    }),
  )) as {
    saved: boolean;
    reloaded: boolean;
    readbackMatched: boolean;
    hostReadinessReported: boolean;
  };
  assert.deepEqual(
    [result.saved, result.reloaded, result.readbackMatched],
    [true, true, true],
  );
  assert.equal(result.hostReadinessReported, false);
});

test("wire rename accepts an observed empty net and passes the explicit new name", async () => {
  let passed: unknown;
  const wire = { getState_Net: () => "", getState_PrimitiveId: () => "wire" };
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_PrimitiveWire: {
      get: async () => wire,
      modify: async (_id: unknown, properties: unknown) => {
        passed = properties;
        return wire;
      },
    },
  } as unknown as typeof eda;
  await new EdaAdapter(api).execute(
    validateRequest({
      id: randomUUID(),
      operation: "modify_schematic_wire",
      params: {
        operationId: randomUUID(),
        expectedDocumentUuid: "doc",
        primitiveId: "wire",
        expectedNet: "",
        net: "VCC",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      },
    }),
  );
  assert.equal((passed as { net: string }).net, "VCC");
});
test("create page returns created identity on partial rename failure and rejects project mismatch", async () => {
  let creates = 0;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: "project" }) },
    dmt_Schematic: {
      getSchematicInfo: async () => ({
        parentProjectUuid: "project",
        page: [],
      }),
      createSchematicPage: async () => {
        creates++;
        return "created-page";
      },
      modifySchematicPageName: async () => false,
    },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc",
    expectedProjectUuid: "other",
    schematicUuid: "schematic",
    name: "fixture-page",
  };
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "create_schematic_page",
          params,
        }),
      ),
    (e: any) => e.code === "PROJECT_CHANGED",
  );
  assert.equal(creates, 0);
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        validateRequest({
          id: randomUUID(),
          operation: "create_schematic_page",
          params: { ...params, expectedProjectUuid: "project" },
        }),
      ),
    (e: any) =>
      e.code === "RENAME_PAGE_FAILED" &&
      e.details.createdPageUuid === "created-page",
  );
  assert.equal(creates, 1);
});

test("schematic wire deletion requires exact observed identity, net and geometry, then reads absence", async () => {
  let exists = true;
  let deletes = 0;
  const wire = {
    getState_PrimitiveId: () => "wire-1",
    getState_Net: () => "VOUT",
    getState_Line: () => [10, 20, 30, 20],
  };
  const api = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }) },
    sch_PrimitiveWire: {
      get: async () => exists ? wire : undefined,
      delete: async () => { deletes++; exists = false; return true; },
    },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(), expectedDocumentUuid: "doc", primitiveId: "wire-1",
    confirmPrimitiveId: "wire-1", expectedNet: "VOUT", expectedLine: [10, 20, 30, 20],
  };
  const run = (p: typeof params) => new EdaAdapter(api).execute(validateRequest({
    id: randomUUID(), operation: "delete_schematic_wire", params: p,
  }));
  await assert.rejects(() => run({ ...params, confirmPrimitiveId: "other" }), (e: any) => e.code === "DELETE_CONFIRMATION");
  await assert.rejects(() => run({ ...params, expectedNet: "OTHER" }), (e: any) => e.code === "WIRE_CHANGED");
  await assert.rejects(() => run({ ...params, expectedLine: [10, 20, 31, 20] }), (e: any) => e.code === "WIRE_CHANGED");
  assert.equal(deletes, 0);
  const result = await run(params) as { deleted: boolean; before: { primitiveId: string } };
  assert.equal(result.deleted, true);
  assert.equal(result.before.primitiveId, "wire-1");
  assert.equal(deletes, 1);
});

test("schematic wire deletion does not claim success when native readback still contains it", async () => {
  const wire = {
    getState_PrimitiveId: () => "wire-1",
    getState_Net: () => "VOUT",
    getState_Line: () => [10, 20, 30, 20],
  };
  const api = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }) },
    sch_PrimitiveWire: { get: async () => wire, delete: async () => true },
  } as unknown as typeof eda;
  await assert.rejects(() => new EdaAdapter(api).execute(validateRequest({
    id: randomUUID(), operation: "delete_schematic_wire",
    params: { operationId: randomUUID(), expectedDocumentUuid: "doc", primitiveId: "wire-1",
      confirmPrimitiveId: "wire-1", expectedNet: "VOUT", expectedLine: [10, 20, 30, 20] },
  })), (e: any) => e.code === "DELETE_READBACK_MISMATCH");
});
