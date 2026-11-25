import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EdaAdapter } from "../src/connector/adapter.js";
import { validateRequest } from "../src/shared/protocol.js";
const req = (operation: string, params: Record<string, unknown>) =>
  validateRequest({ id: randomUUID(), operation, params });
const base = { operationId: randomUUID(), expectedDocumentUuid: "pcb" };
test("outline uses a closed native Polyline, refuses duplicates and reports failure", async () => {
  let exists = true,
    calls = 0,
    fail = true;
  let source: unknown;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "pcb", documentType: 3 }),
    },
    pcb_PrimitiveLine: {
      getAll: async () => (exists ? [{}] : []),
      create: async () => {
        throw Error("Line API must not draw board outlines");
      },
    },
    pcb_PrimitiveArc: { getAll: async () => [] },
    pcb_MathPolygon: {
      createPolygon: (value: unknown) => {
        source = value;
        return { getSource: () => value };
      },
    },
    pcb_PrimitivePolyline: {
      getAll: async () => [],
      create: async (_net: unknown, layer: unknown, polygon: any) => {
        calls++;
        assert.equal(layer, 11);
        if (fail) throw Error("native failure");
        return {
          getState_PrimitiveId: () => "outline",
          getState_Polygon: () => polygon,
        };
      },
    },
  } as unknown as typeof eda;
  const adapter = new EdaAdapter(api),
    params = { ...base, x: 0, y: 0, width: 100, height: 100 };
  await assert.rejects(
    () => adapter.execute(req("create_pcb_outline", params)),
    (e: any) => e.code === "OUTLINE_EXISTS",
  );
  assert.equal(calls, 0);
  exists = false;
  await assert.rejects(
    () => adapter.execute(req("create_pcb_outline", params)),
    (e: any) => e.code === "OUTLINE_CREATE_FAILED",
  );
  fail = false;
  const result = (await adapter.execute(
    req("create_pcb_outline", params),
  )) as any;
  assert.deepEqual(source, [0, 0, "L", 100, 0, 100, 100, 0, 100, 0, 0]);
  assert.deepEqual(result.created[0].polygon, source);
});

test("clearance tool only increases selected native copper spacing and preserves other rules", async () => {
  const original = {
    Spacing: {
      "Safe Spacing": {
        oneOz: {
          unit: "mm",
          row: ["Track", "SMD Pad", "Text/Image"],
          column: ["Track", "SMD Pad", "Text/Image"],
          tables: {
            "1": {
              status: 1,
              content: [[0.1], [0.15, 0.3], [0.05, 0.05, 0.05]],
            },
          },
        },
      },
    },
    Other: { enabled: true },
  };
  let config = structuredClone(original);
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "pcb", documentType: 3 }),
    },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({ config }),
      overwriteCurrentRuleConfiguration: async (value: any) => {
        config = value;
        return true;
      },
    },
  } as unknown as typeof eda;
  await new EdaAdapter(api).execute(
    req("tighten_pcb_clearance", { ...base, minimumMm: 0.2 }),
  );
  assert.deepEqual(config.Spacing["Safe Spacing"].oneOz.tables["1"].content, [
    [0.2],
    [0.2, 0.3],
    [0.05, 0.05, 0.05],
  ]);
  assert.deepEqual(config.Other, original.Other);
  assert.equal(config.Spacing["Safe Spacing"].oneOz.tables["1"].status, 1);
});
test("document navigation rejects targets outside observed project and verifies actual opened identity", async () => {
  let opens = 0,
    active = "sch";
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: active,
        documentType: active === "pcb" ? 3 : 1,
      }),
    },
    dmt_Project: {
      getCurrentProjectInfo: async () => ({
        uuid: "project",
        data: [{ pcb: { uuid: "pcb" } }],
      }),
    },
    dmt_EditorControl: {
      openDocument: async (id: string) => {
        opens++;
        active = id;
      },
    },
  } as unknown as typeof eda;
  const adapter = new EdaAdapter(api),
    params = {
      ...base,
      expectedDocumentUuid: "sch",
      expectedProjectUuid: "project",
      targetDocumentUuid: "outside",
    };
  await assert.rejects(
    () => adapter.execute(req("open_project_document", params)),
    (e: any) => e.code === "UNKNOWN_DOCUMENT",
  );
  assert.equal(opens, 0);
  const result = (await adapter.execute(
    req("open_project_document", { ...params, targetDocumentUuid: "pcb" }),
  )) as any;
  assert.equal(result.document.uuid, "pcb");
  assert.equal(opens, 1);
});
test("PCB delete requires exact confirmation and unchanged observed net", async () => {
  assert.throws(
    () =>
      req("delete_pcb_primitive", {
        ...base,
        kind: "line",
        primitiveId: "a",
        confirmPrimitiveId: "b",
        expectedNet: "VCC",
      }),
    /confirmPrimitiveId/,
  );
  let deleted = false;
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "pcb", documentType: 3 }),
    },
    pcb_PrimitiveLine: {
      get: async () => ({ getState_Net: () => "GND" }),
      delete: async () => {
        deleted = true;
        return true;
      },
    },
  } as unknown as typeof eda;
  await assert.rejects(
    () =>
      new EdaAdapter(api).execute(
        req("delete_pcb_primitive", {
          ...base,
          kind: "line",
          primitiveId: "a",
          confirmPrimitiveId: "a",
          expectedNet: "VCC",
        }),
      ),
    (e: any) => e.code === "PRIMITIVE_CHANGED",
  );
  assert.equal(deleted, false);
});
