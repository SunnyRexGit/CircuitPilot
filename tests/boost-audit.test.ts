import test from "node:test";
import assert from "node:assert/strict";
import { auditBoostNetlist } from "../src/shared/boost-audit.js";

const refs = ["J1", "F1", "L1", "D1", "R1", "J2", "U3"];
const part = (ref: string) => `[\nDESIGNATOR\n${ref}\nFOOTPRINT\nfixture\nPARTTYPE\nfixture\n*\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.map((pin) => `${pin} fixture Passive`).join("\n")}\n)\n`;
const preamble = `PROTEL NETLIST 2.0\n${refs.map(part).join("")}`;
const common = net("VIN_IN", "J1-1", "F1-1") + net("VIN5", "F1-2", "L1-1") +
  net("SW", "L1-2", "D1-2") + net("VOUT_RAW", "D1-1", "R1-1", "U3-3");

test("live-style physical pin graph exposes the passive output path", () => {
  const result = auditBoostNetlist(preamble + common + net("VOUT", "R1-2", "J2-1", "U3-4"));
  assert.equal(result.status, "blocked");
  assert.deepEqual(result.findings.map((f) => f.code), [
    "OUTPUT_DISCONNECT_MISSING", "PWM_OFF_CANNOT_ISOLATE_LOAD",
  ]);
});

test("separate output net removes direct-path findings", () => {
  const result = auditBoostNetlist(preamble + common + net("SHUNT_OUT", "R1-2", "U3-4") + net("LOAD_PLUS", "J2-1"));
  assert.equal(result.status, "review-required");
  assert.deepEqual(result.findings.map((f) => f.code), ["OUTPUT_ISOLATION_REQUIRES_PIN_REVIEW"]);
});

test("reversed or absent current sensing requires review", () => {
  const result = auditBoostNetlist(preamble + common.replace("U3-3", "U3-4") +
    net("VOUT", "R1-2", "J2-1", "U3-3"));
  assert.ok(result.findings.some((f) => f.code === "SHUNT_SENSE_UNVERIFIED"));
});
