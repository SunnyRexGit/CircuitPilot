import { BridgeServer } from "./server.js";
import { localConfig } from "../shared/config.js";
import { join } from "node:path";
const config = localConfig();
const server = new BridgeServer({
  token: config.token,
  journal:
    process.env.CIRCUITPILOT_JOURNAL ??
    join(config.root, "runtime/operations.jsonl"),
  allowWrites: process.env.CIRCUITPILOT_ALLOW_WRITES === "1",
});
await server.listen(config.port);
process.stderr.write("CircuitPilot Bridge listening on 127.0.0.1\n");
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    void server.close().then(() => process.exit());
  });
