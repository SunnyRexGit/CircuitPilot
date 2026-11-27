import { parseProtel2, type NetlistPin } from "./netlist.js";

type Net = { name: string; pins: NetlistPin[] };
type Finding = { code: string; severity: "blocker" | "review"; evidence: string };

/** Checks observed physical-pin connections. It does not infer component behavior from labels. */
export function auditBoostNetlist(raw: string) {
  const graph = parseProtel2(raw);
  const at = (ref: string, pin: string) =>
    graph.nets.find((net: Net) => net.pins.some((p) => p.ref === ref && p.pin === pin));
  const same = (a: [string, string], b: [string, string]) => {
    const net = at(...a);
    return net && net === at(...b) ? net.name : undefined;
  };
  const findings: Finding[] = [];
  const directOutput = same(["R1", "2"], ["J2", "1"]);
  if (directOutput)
    findings.push({
      code: "OUTPUT_DISCONNECT_MISSING",
      severity: "blocker",
      evidence: `R1-2 and J2-1 share ${directOutput}; the load terminal has no series disconnect after the shunt.`,
    });
  else
    findings.push({
      code: "OUTPUT_ISOLATION_REQUIRES_PIN_REVIEW",
      severity: "review",
      evidence: "J2-1 is separate from R1-2; verify the intervening switch's actual IN/OUT pins, ratings and control state.",
    });
  const boostPath = [
    same(["J1", "1"], ["F1", "1"]),
    same(["F1", "2"], ["L1", "1"]),
    same(["L1", "2"], ["D1", "2"]),
    same(["D1", "1"], ["R1", "1"]),
    directOutput,
  ];
  if (boostPath.every(Boolean))
    findings.push({
      code: "PWM_OFF_CANNOT_ISOLATE_LOAD",
      severity: "blocker",
      evidence: `Passive input-to-load path J1→F1→L1→D1→R1→J2 through ${boostPath.join(", ")}.`,
    });
  const shuntSense = same(["R1", "1"], ["U3", "3"]) && same(["R1", "2"], ["U3", "4"]);
  if (!shuntSense)
    findings.push({
      code: "SHUNT_SENSE_UNVERIFIED",
      severity: "review",
      evidence: "Expected R1-1/U3-3 and R1-2/U3-4 physical-pin pairs were not both found.",
    });
  return {
    status: findings.some((f) => f.severity === "blocker") ? "blocked" : "review-required",
    scope: "Observed Protel2 connected pins; no firmware, PCB, electrical ratings or hardware performance proof.",
    componentCount: graph.components.length,
    netCount: graph.nets.length,
    findings,
  };
}
