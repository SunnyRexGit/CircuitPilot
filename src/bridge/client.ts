import { randomUUID } from "node:crypto";
import { PilotError, type Operation, type Reply } from "../shared/protocol.js";
export class BridgeClient {
  constructor(
    private url: string,
    private token: string,
  ) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)
    )
      throw new Error("Bridge must be loopback HTTP");
  }
  async call(
    operation: Operation,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/rpc`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ id: randomUUID(), operation, params }),
        signal: AbortSignal.timeout(operation === 'auto_route_pcb' ? 920000 : operation === "run_design_checks" ? 120000 : 35000),
      });
    } catch (e) {
      throw new PilotError(
        "BRIDGE_UNREACHABLE",
        "Bridge unavailable or request timed out. Reconcile writes before retrying.",
        String(e),
      );
    }
    const body = (await response.json()) as Reply;
    if (!body.ok)
      throw new PilotError(
        body.error.code,
        body.error.message,
        body.error.details,
      );
    return body.result;
  }
}
