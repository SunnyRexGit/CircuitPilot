import { createServer } from "node:http";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  mkdirSync,
  openSync,
  fsyncSync,
  closeSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import {
  failure,
  PilotError,
  validateRequest,
  writes,
  type Request,
  type Reply,
} from "../shared/protocol.js";

type JournalEntry = { key: string; hash: string; reply?: Reply };
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export class BridgeServer {
  private connector?: WebSocket;
  private pending = new Map<
    string,
    { resolve: (r: Reply) => void; timer: NodeJS.Timeout }
  >();
  private ledger = new Map<string, JournalEntry>();
  private inflight = new Map<string, Promise<Reply>>();
  private wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024 * 1024,
  });
  private heartbeat?: NodeJS.Timeout;
  private connectionDiagnostics: {
    attempts: number;
    lastAttempt?: { time: string; origin: string; outcome: string };
    lastConnectedAt?: string;
    lastDisconnectedAt?: string;
  } = { attempts: 0 };
  readonly http = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (
      req.headers.origin ||
      req.headers.authorization !== `Bearer ${this.options.token}`
    ) {
      send(403, {
        ok: false,
        error: {
          code: "FORBIDDEN",
          message: "Authenticated local clients only",
        },
      });
      return;
    }
    if (req.method === "GET" && req.url === "/health") {
      send(200, {
        ok: true,
        connected: this.connector?.readyState === WebSocket.OPEN,
        writesEnabled: !!this.options.allowWrites,
        pid: process.pid,
        diagnostics: this.connectionDiagnostics,
      });
      return;
    }
    if (req.method !== "POST" || req.url !== "/rpc") {
      send(404, {
        ok: false,
        error: { code: "NOT_FOUND", message: "Unknown endpoint" },
      });
      return;
    }
    let requestId = "";
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 256 * 1024)
          throw new PilotError("TOO_LARGE", "Request exceeds 256 KiB");
        chunks.push(chunk);
      }
      const request = validateRequest(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      requestId = request.id;
      send(200, await this.execute(request));
    } catch (e) {
      send(400, { id: requestId, ok: false, error: failure(e) });
    }
  });
  constructor(
    private options: {
      token: string;
      journal: string;
      allowWrites?: boolean;
      timeoutMs?: number;
      heartbeatMs?: number;
    },
  ) {
    if (options.token.length < 32)
      throw new Error("CIRCUITPILOT_TOKEN must contain at least 32 characters");
    mkdirSync(dirname(options.journal), { recursive: true });
    if (existsSync(options.journal))
      for (const line of readFileSync(options.journal, "utf8")
        .split("\n")
        .filter(Boolean)) {
        const entry = JSON.parse(line) as JournalEntry;
        if (!entry.key || !entry.hash)
          throw new Error("Invalid journal; manual reconciliation required");
        this.ledger.set(entry.key, entry);
      }
    this.http.requestTimeout = 40000;
    this.http.headersTimeout = 10000;
    this.http.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const origin = req.headers.origin;
      const reason =
        url.pathname !== "/connector"
          ? "INVALID_PATH"
          : url.searchParams.get("token") !== options.token
            ? "TOKEN_MISMATCH"
            : origin &&
                ![
                  "https://pro.lceda.cn",
                  "https://pro.easyeda.com",
                  "https://eda.lceda.cn",
                  // Observed Origin from the EasyEDA Pro Windows desktop host (v4.1.78).
                  "https://client",
                ].includes(origin)
              ? "ORIGIN_REJECTED"
              : this.connector
                ? "CONNECTOR_ALREADY_ATTACHED"
                : "ACCEPTED";
      const event = {
        time: new Date().toISOString(),
        origin: (origin ?? "(none)").slice(0, 200),
        outcome: reason,
      };
      this.connectionDiagnostics.attempts++;
      this.connectionDiagnostics.lastAttempt = event;
      // Never record request URLs, query parameters, headers or the authentication token.
      appendFileSync(
        join(dirname(this.options.journal), "connection-events.jsonl"),
        JSON.stringify(event) + "\n",
      );
      process.stderr.write(
        JSON.stringify({ event: "connector-upgrade", ...event }) + "\n",
      );
      if (reason !== "ACCEPTED") {
        socket.end(
          `HTTP/1.1 ${reason === "CONNECTOR_ALREADY_ATTACHED" ? "409 Conflict" : "403 Forbidden"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws));
    });
  }
  private persist(entry: JournalEntry) {
    appendFileSync(this.options.journal, `${JSON.stringify(entry)}\n`, {
      mode: 0o600,
    });
    const fd = openSync(this.options.journal, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.ledger.set(entry.key, entry);
  }
  private attach(ws: WebSocket) {
    this.connector = ws;
    this.connectionDiagnostics.lastConnectedAt = new Date().toISOString();
    let alive = true;
    ws.on("pong", () => {
      alive = true;
    });
    this.heartbeat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
      ws.send(JSON.stringify({ kind: "heartbeat" }));
    }, this.options.heartbeatMs ?? 10000);
    ws.on("message", (data) => {
      try {
        const reply = JSON.parse(data.toString()) as Reply;
        if (
          typeof reply.id !== "string" ||
          typeof reply.ok !== "boolean" ||
          (!reply.ok &&
            (!reply.error ||
              typeof reply.error.code !== "string" ||
              typeof reply.error.message !== "string"))
        )
          return;
        const p = this.pending.get(reply.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(reply.id);
        p.resolve(reply);
      } catch {
        /* malformed replies never resolve a request */
      }
    });
    ws.on("error", () => {});
    ws.on("close", () => {
      if (this.connector !== ws) return;
      this.connector = undefined;
      this.connectionDiagnostics.lastDisconnectedAt = new Date().toISOString();
      clearInterval(this.heartbeat);
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.resolve({
          id,
          ok: false,
          error: {
            code: "OUTCOME_UNKNOWN",
            message: "Connector disconnected; read back before retrying writes",
          },
        });
      }
      this.pending.clear();
    });
  }
  private async execute(request: Request): Promise<Reply> {
    const writing = writes.has(request.operation);
    if (writing && !this.options.allowWrites)
      throw new PilotError(
        "WRITES_DISABLED",
        "Start Bridge with CIRCUITPILOT_ALLOW_WRITES=1 after reviewing the design",
      );
    const key = writing ? String(request.params.operationId) : request.id;
    const hash = createHash("sha256")
      .update(
        canonical({ operation: request.operation, params: request.params }),
      )
      .digest("hex");
    if (writing) {
      const old = this.ledger.get(key);
      if (old) {
        if (old.hash !== hash)
          throw new PilotError(
            "IDEMPOTENCY_CONFLICT",
            "operationId is already bound to different parameters",
          );
        const running = this.inflight.get(key);
        if (running) return { ...(await running), id: request.id };
        if (old.reply) return { ...old.reply, id: request.id };
        throw new PilotError(
          "OUTCOME_UNKNOWN",
          "Previously dispatched write has no conclusive response. Reconcile actual EDA state; do not retry with a new key.",
        );
      }
      if (this.ledger.size >= 10000)
        throw new PilotError(
          "JOURNAL_FULL",
          "Archive reconciled journal manually before further writes",
        );
    }
    if (!this.connector || this.connector.readyState !== WebSocket.OPEN)
      throw new PilotError(
        "CONNECTOR_OFFLINE",
        "CircuitPilot EDA Connector is not connected",
      );
    if (this.pending.size >= 100)
      throw new PilotError("BUSY", "Too many pending requests");
    if (this.pending.has(request.id))
      throw new PilotError(
        "DUPLICATE_REQUEST_ID",
        "Request id already pending",
      );
    if (writing) this.persist({ key, hash }); // durable intent BEFORE any execution
    const deadlineMs = request.operation === 'auto_route_pcb' ? 910000 : request.operation === "run_design_checks"
      ? 115000
      : (this.options.timeoutMs ?? 30000);
    request.expiresAt = Date.now() + deadlineMs;
    const promise = new Promise<Reply>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve({
          id: request.id,
          ok: false,
          error: {
            code: "OUTCOME_UNKNOWN",
            message:
              "EDA deadline exceeded; operation may still execute. Reconcile actual state.",
          },
        });
      }, deadlineMs);
      this.pending.set(request.id, { resolve, timer });
      this.connector!.send(JSON.stringify(request), (error) => {
        if (error) {
          clearTimeout(timer);
          this.pending.delete(request.id);
          resolve({
            id: request.id,
            ok: false,
            error: failure(
              new PilotError("OUTCOME_UNKNOWN", "Transport send failed"),
            ),
          });
        }
      });
    });
    const completion = promise.then((rawReply) => {
      let reply = rawReply;
      if (reply.ok && request.operation === "export_artifact") {
        try {
          const artifact = reply.result as {
            kind: string;
            encoding: string;
            data: string;
            size: number;
            name: string;
          };
          if (
            artifact.kind !== request.params.kind ||
            artifact.encoding !== "base64" ||
            typeof artifact.data !== "string" ||
            artifact.data.length > 6 * 1024 * 1024
          )
            throw new PilotError(
              "EXPORT_INVALID",
              "Connector returned invalid bounded artifact",
            );
          const data = Buffer.from(artifact.data, "base64");
          if (
            data.toString("base64") !== artifact.data ||
            data.length !== artifact.size ||
            data.length === 0 ||
            data.length > 4 * 1024 * 1024
          )
            throw new PilotError(
              "EXPORT_INVALID",
              "Artifact encoding or size mismatch",
            );
          const sha256 = createHash("sha256").update(data).digest("hex");
          const extension = (
            {
              project: ".epro2",
              gerber: ".zip",
              dsn: ".dsn",
              bom: ".csv",
              netlist: ".net",
              canvas: ".png",
            } as Record<string, string>
          )[artifact.kind];
          const dir = resolve(dirname(this.options.journal), "exports");
          mkdirSync(dir, { recursive: true });
          const path = join(dir, sha256 + extension);
          writeFileSync(path, data, { mode: 0o600 });
          reply = {
            id: request.id,
            ok: true,
            result: {
              path,
              size: data.length,
              sha256,
              kind: artifact.kind,
              sourceName: artifact.name,
              designVerified: false,
            },
          };
        } catch (e) {
          reply = { id: request.id, ok: false, error: failure(e) };
        }
      }
      if (writing) {
        // An API exception may follow partial mutation, so only successful replies are replayable.
        if (reply.ok) this.persist({ key, hash, reply });
        this.inflight.delete(key);
      }
      process.stderr.write(
        JSON.stringify({
          time: new Date().toISOString(),
          id: request.id,
          operation: request.operation,
          ok: reply.ok,
        }) + "\n",
      );
      return reply;
    });
    if (writing) this.inflight.set(key, completion);
    return completion;
  }
  async listen(port = 48123): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(port, "127.0.0.1", resolve);
    });
    return (this.http.address() as { port: number }).port;
  }
  async close() {
    clearInterval(this.heartbeat);
    this.connector?.terminate();
    this.wss.close();
    this.http.closeAllConnections();
    await new Promise<void>((resolve) => this.http.close(() => resolve()));
  }
}
