import { PilotError } from "./protocol.js";
export type NetlistPin = { ref: string; pin: string };
/** Strict subset verified against actual EasyEDA Pro PROTEL NETLIST 2.0 output.
 * Blank property values are significant. Unknown/truncated syntax fails closed.
 * Disconnected pins are not exported and require separate physical-pin inventory.
 */
export function parseProtel2(raw: string) {
  const invalid = (message: string): never => {
    throw new PilotError("NETLIST_PARSE_FAILED", message);
  };
  if (raw.length > 4 * 1024 * 1024)
    invalid("Netlist exceeds 4 MiB parser bound");
  const lines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines[0].replace(/^\uFEFF/, "").trim() !== "PROTEL NETLIST 2.0")
    invalid("Expected PROTEL NETLIST 2.0 header");
  const parts = new Map<string, Record<string, string>>();
  const nets: { name: string; pins: NetlistPin[] }[] = [];
  const assigned = new Set<string>();
  const netNames = new Set<string>();
  let i = 1;
  const block = (end: string) => {
    const body: string[] = [];
    while (i < lines.length && lines[i].trim() !== end) body.push(lines[i++]);
    if (i === lines.length) invalid(`Missing closing ${end}`);
    i++;
    return body;
  };
  while (i < lines.length) {
    const line = lines[i++].trim();
    if (!line) continue;
    if (line === "[") {
      const body = block("]");
      const fields: Record<string, string> = Object.create(null);
      let j = 0;
      while (j < body.length) {
        const key = body[j++].trim();
        if (!key) continue;
        if (key === "*") {
          if (body.slice(j).some((v) => v.trim()))
            invalid("Unexpected data after property terminator");
          break;
        }
        if (j >= body.length) invalid("Truncated component property");
        if (Object.hasOwn(fields, key))
          invalid(`Duplicate component property ${key}`);
        fields[key] = body[j++];
      }
      const ref = fields.DESIGNATOR?.trim();
      if (!ref || parts.has(ref)) return invalid("Missing or duplicate DESIGNATOR");
      if (
        !Object.hasOwn(fields, "PARTTYPE") ||
        !Object.hasOwn(fields, "FOOTPRINT")
      )
        invalid("Missing component type/footprint fields");
      parts.set(ref, fields);
    } else if (line === "(") {
      const body = block(")")
        .map((v) => v.trim())
        .filter(Boolean);
      const name = body.shift();
      if (!name || netNames.has(name)) return invalid("Missing or duplicate net name");
      netNames.add(name);
      const pins: NetlistPin[] = [];
      for (const row of body) {
        const endpoint = row.split(/\s+/)[0];
        const matches = [...parts.keys()].filter((ref) =>
          endpoint.startsWith(ref + "-"),
        );
        if (matches.length !== 1)
          invalid(`Ambiguous/unknown endpoint ${endpoint}`);
        const ref = matches[0],
          pin = endpoint.slice(ref.length + 1);
        if (!pin || assigned.has(JSON.stringify([ref, pin])))
          invalid("Missing or multiply assigned physical pin");
        assigned.add(JSON.stringify([ref, pin]));
        pins.push({ ref, pin });
      }
      if (pins.length === 0) invalid("Net block has no pins");
      nets.push({ name, pins });
    } else invalid(`Unrecognized top-level record ${line.slice(0, 80)}`);
  }
  return {
    format: "Protel2" as const,
    parsed: true,
    components: [...parts].map(([ref, properties]) => ({
      ref,
      partType: properties.PARTTYPE,
      footprint: properties.FOOTPRINT,
    })),
    nets,
    coverage:
      "Exported components and connected endpoints only; floating pins need a separate physical-pin inventory. Parsing does not certify electrical correctness.",
  };
}
