import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EdaAdapter } from "../src/connector/adapter.js";
import { validateRequest } from "../src/shared/protocol.js";
test("NC tool verifies fresh number/name, refuses connected pins and confirms native readback", async () => {
  let nc = false,
    netlist = "PROTEL NETLIST 2.0\n(\nSIGNAL\nU1-2 fixture-2 Passive\n)";
  const pin = {
    getState_PinNumber: () => "2",
    getState_PinName: () => "PC13",
    getState_NoConnected: () => nc,
    toAsync() {
      return {
        setState_NoConnected: (v: boolean) => {
          nc = v;
        },
        done: async () => pin,
      };
    },
  };
  const api = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ uuid: "doc", documentType: 1 }),
    },
    sch_PrimitiveComponent: {
      get: async () => ({ getState_Designator: () => "U1" }),
      getAllPinsByPrimitiveId: async () => [pin],
    },
    sch_Netlist: { getNetlist: async () => netlist },
    sch_PrimitivePin: { modify: async (target: unknown, props: {noConnected: boolean}) => {
      assert.equal(target, pin);
      nc = props.noConnected;
      return pin;
    } },
  } as unknown as typeof eda;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc",
    primitiveId: "u1",
    pinNumber: "2",
    expectedPinName: "PC13",
    noConnected: true,
  };
  const run = (p = params) =>
    new EdaAdapter(api).execute(
      validateRequest({
        id: randomUUID(),
        operation: "set_component_pin_nc",
        params: p,
      }),
    );
  await assert.rejects(
    () => run(),
    (e: any) => e.code === "PIN_CONNECTED",
  );
  assert.equal(nc, false);
  await assert.rejects(
    () => run({ ...params, expectedPinName: "WRONG" }),
    (e: any) => e.code === "PIN_CHANGED",
  );
  netlist = "PROTEL NETLIST 2.0\n";
  const result = (await run()) as any;
  assert.equal(result.noConnected, true);
  assert.equal(nc, true);
});
