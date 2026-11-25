import test from "node:test";
import assert from "node:assert/strict";
import { parseProtel2 } from "../src/shared/netlist.js";
import { operations } from "../src/shared/protocol.js";
const part = (ref: string) =>
  `[\nDESIGNATOR\n${ref}\nFOOTPRINT\n0805\nPARTTYPE\nfixture\nDescription\n\nName\n灯 / resistor\n\n*\n]\n`;
const native = `PROTEL NETLIST 2.0\n${part("R1")}${part("LED1")}(\nLED_A \nR1-2 fixture-2 Passive \nLED1-1 fixture-A Passive \n)\n`;
test("native Protel2 dialect preserves empty fields and recognizes physical endpoint, not displayed pin name", () => {
  const result = parseProtel2(native.replace(/\n/g, "\r\n"));
  assert.equal(result.components.length, 2);
  assert.deepEqual(result.nets, [
    {
      name: "LED_A",
      pins: [
        { ref: "R1", pin: "2" },
        { ref: "LED1", pin: "1" },
      ],
    },
  ]);
  assert.equal(operations.inspect_nets.parse({}).format, "Protel2");
});
test("unknown format, truncated blocks, unknown ref and multiply connected pins fail closed", () => {
  for (const text of [
    native.replace("PROTEL NETLIST 2.0", "JLCEDA"),
    native.slice(0, native.lastIndexOf(")")),
    native.replace("LED1-1 fixture-A", "UNKNOWN-1 fixture-A"),
    native + "(\nOTHER\nR1-2 fixture Passive\n)\n",
    native + part("R1"),
  ]) {
    assert.throws(
      () => parseProtel2(text),
      (e) => (e as any).code === "NETLIST_PARSE_FAILED",
    );
  }
});
test("components without connected nets remain inventory; empty net block is not accepted", () => {
  assert.equal(
    parseProtel2(`PROTEL NETLIST 2.0\n${part("R1")}`).nets.length,
    0,
  );
  assert.throws(
    () => parseProtel2(`PROTEL NETLIST 2.0\n${part("R1")}(\nEMPTY\n)\n`),
    /no pins/,
  );
});
