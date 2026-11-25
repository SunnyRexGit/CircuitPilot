import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { WebSocket } from "ws";
import { BridgeServer } from "../src/bridge/server.js";
const token = "integration-test-token-32-characters-minimum";
test("Windows desktop Origin is accepted with token; foreign Origin and wrong token remain blocked", async () => {
  const f = await fixture();
  const port = new URL(f.url).port;
  try {
    for (const [origin, credential] of [
      ["https://evil.test", token],
      ["https://client", "incorrect-test-token"],
    ]) {
      const rejected = new WebSocket(
        `ws://127.0.0.1:${port}/connector?token=${credential}`,
        { origin },
      );
      await assert.rejects(once(rejected, "open"), /403/);
    }
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/connector?token=${token}`,
      { origin: "https://client" },
    );
    await once(ws, "open");
    const health = (await (
      await fetch(`${f.url}/health`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as any;
    assert.equal(health.connected, true);
    assert.equal(health.diagnostics.lastAttempt.origin, "https://client");
    assert.equal(health.diagnostics.lastAttempt.outcome, "ACCEPTED");
    const events = readFileSync(
      join(f.journal, "../connection-events.jsonl"),
      "utf8",
    );
    assert(!events.includes(token));
    assert(!events.includes("incorrect-test-token"));
    assert(events.includes("ORIGIN_REJECTED"));
    assert(events.includes("TOKEN_MISMATCH"));
  } finally {
    await f.server.close();
  }
});
async function fixture(
  allowWrites = true,
  journal = join(mkdtempSync(join(tmpdir(), "circuitpilot-")), "journal.jsonl"),
) {
  const server = new BridgeServer({
    token,
    journal,
    allowWrites,
    timeoutMs: 80,
    heartbeatMs: 5000,
  });
  const port = await server.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const rpc = async (
    operation: string,
    params: unknown = {},
    requestId = randomUUID(),
  ) => {
    const r = await fetch(`${url}/rpc`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: requestId, operation, params }),
    });
    return r.json() as Promise<any>;
  };
  const attach = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/connector?token=${token}`);
    await once(ws, "open");
    return ws;
  };
  return { server, url, rpc, attach, journal };
}
test("HTTP authentication, browser Origin rejection, unknown tool and invalid parameters", async () => {
  const f = await fixture();
  try {
    assert.equal((await fetch(`${f.url}/health`)).status, 403);
    assert.equal(
      (
        await fetch(`${f.url}/health`, {
          headers: {
            authorization: `Bearer ${token}`,
            origin: "http://evil.test",
          },
        })
      ).status,
      403,
    );
    assert.equal(
      (await f.rpc("eval", { code: "anything" })).error.code,
      "INVALID_PARAMS",
    );
    assert.equal(
      (await f.rpc("place_component", { x: NaN })).error.code,
      "INVALID_PARAMS",
    );
    assert.equal(
      (await f.rpc("list_components")).error.code,
      "CONNECTOR_OFFLINE",
    );
  } finally {
    await f.server.close();
  }
});
test("multiplexed responses correlate by UUID despite reversed completion order", async () => {
  const f = await fixture();
  try {
    const ws = await f.attach();
    let requests: any[] = [];
    ws.on("message", (data) => {
      const r = JSON.parse(String(data));
      if (r.kind) return;
      requests.push(r);
      if (requests.length === 2)
        for (const request of requests.reverse())
          ws.send(
            JSON.stringify({
              id: request.id,
              ok: true,
              result: request.operation,
            }),
          );
    });
    const replies = await Promise.all([
      f.rpc("list_components"),
      f.rpc("get_project_info"),
    ]);
    assert.deepEqual(
      replies.map((r) => r.result),
      ["list_components", "get_project_info"],
    );
  } finally {
    await f.server.close();
  }
});
test("write intent precedes dispatch; concurrent and restarted retries execute once; conflict rejected", async () => {
  const f = await fixture();
  let executions = 0;
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc-A",
    primitiveId: "R1",
    x: 1,
    y: 2,
  };
  try {
    const ws = await f.attach();
    ws.on("message", (data) => {
      const r = JSON.parse(String(data));
      if (r.kind) return;
      executions++;
      assert.match(
        readFileSync(f.journal, "utf8"),
        new RegExp(params.operationId),
      );
      setTimeout(
        () =>
          ws.send(
            JSON.stringify({ id: r.id, ok: true, result: { moved: true } }),
          ),
        10,
      );
    });
    const replies = await Promise.all([
      f.rpc("move_component", params),
      f.rpc("move_component", params),
    ]);
    assert(replies.every((r) => r.ok));
    assert.equal(executions, 1);
    assert.equal(
      (await f.rpc("move_component", { ...params, x: 3 })).error.code,
      "IDEMPOTENCY_CONFLICT",
    );
  } finally {
    await f.server.close();
  }
  const restarted = await fixture(true, f.journal);
  try {
    assert.equal(
      (await restarted.rpc("move_component", params)).result.moved,
      true,
    );
    assert.equal(executions, 1);
  } finally {
    await restarted.server.close();
  }
});
test("timeout is uncertain, survives restart, and never resends the write", async () => {
  const f = await fixture();
  const params = {
    operationId: randomUUID(),
    expectedDocumentUuid: "doc-A",
    primitiveId: "R1",
    x: 1,
    y: 2,
  };
  try {
    await f.attach();
    assert.equal(
      (await f.rpc("move_component", params)).error.code,
      "OUTCOME_UNKNOWN",
    );
    assert.equal(
      (await f.rpc("move_component", params)).error.code,
      "OUTCOME_UNKNOWN",
    );
  } finally {
    await f.server.close();
  }
  const restarted = await fixture(true, f.journal);
  try {
    assert.equal(
      (await restarted.rpc("move_component", params)).error.code,
      "OUTCOME_UNKNOWN",
    );
  } finally {
    await restarted.server.close();
  }
});
test("writes default to protected mode; deletion requires exact primitive confirmation", async () => {
  const f = await fixture(false);
  try {
    const params = {
      operationId: randomUUID(),
      expectedDocumentUuid: "doc-A",
      primitiveId: "R1",
    };
    assert.equal(
      (await f.rpc("delete_component", { ...params, confirmPrimitiveId: "R2" }))
        .error.code,
      "DELETE_CONFIRMATION",
    );
    assert.equal(
      (await f.rpc("delete_component", { ...params, confirmPrimitiveId: "R1" }))
        .error.code,
      "WRITES_DISABLED",
    );
  } finally {
    await f.server.close();
  }
});
test("connector disconnect and malformed response cannot be reported as success", async () => {
  const f = await fixture();
  try {
    const ws = await f.attach();
    ws.on("message", (data) => {
      const r = JSON.parse(String(data));
      if (r.kind) return;
      ws.send(JSON.stringify({ id: r.id, ok: "yes" }));
      ws.close();
    });
    assert.equal(
      (await f.rpc("list_components")).error.code,
      "OUTCOME_UNKNOWN",
    );
  } finally {
    await f.server.close();
  }
});
test("concurrent export retries share finalized local artifact, never raw base64", async () => {
  const f = await fixture();
  let executions = 0;
  try {
    const ws = await f.attach();
    ws.on("message", (data) => {
      const r = JSON.parse(String(data));
      if (r.kind) return;
      executions++;
      setTimeout(
        () =>
          ws.send(
            JSON.stringify({
              id: r.id,
              ok: true,
              result: {
                kind: "bom",
                encoding: "base64",
                data: Buffer.from("ref,value\nR1,390").toString("base64"),
                size: 16,
                name: "../../untrusted.csv",
              },
            }),
          ),
        10,
      );
    });
    const params = {
      operationId: randomUUID(),
      expectedDocumentUuid: "doc",
      kind: "bom",
    };
    const replies = await Promise.all([
      f.rpc("export_artifact", params),
      f.rpc("export_artifact", params),
    ]);
    assert(
      replies.every((r) => r.ok),
      JSON.stringify(replies),
    );
    assert.equal(executions, 1);
    assert.equal(replies[0].result.path, replies[1].result.path);
    assert.equal(replies[1].result.data, undefined);
    assert.equal(
      readFileSync(replies[0].result.path, "utf8"),
      "ref,value\nR1,390",
    );
    assert.match(replies[0].result.path, /[a-f0-9]{64}\.csv$/);
  } finally {
    await f.server.close();
  }
});
