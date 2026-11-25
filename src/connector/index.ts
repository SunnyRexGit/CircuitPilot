import type {} from "@jlceda/pro-api-types";
import { EdaAdapter } from "./adapter.js";
import { validateRequest, failure, type Reply } from "../shared/protocol.js";
import { ExecutionGate } from "./execution.js";

let running = false;
let queue = Promise.resolve();
let lastHeartbeat = 0;
let registered = false;
let connected = false;
let generation = 0;
let lastError = "";
const cache = new Map<string, { fingerprint: string; reply: Reply }>();
const gate = new ExecutionGate({
  set: (id, ms, callback) => eda.sys_Timer.setTimeoutTimer(id, ms, callback),
  clear: (id) => {
    eda.sys_Timer.clearTimeoutTimer(id);
  },
});

function notify(message: string) {
  try {
    const dialog = eda.sys_Dialog ?? eda.sys_MessageBox;
    dialog.showInformationMessage(message, "CircuitPilot 0.1.11");
  } catch {
    console.error("CircuitPilot:", message);
  }
}
function reportError(error: unknown) {
  lastError = (error instanceof Error ? error.message : String(error)).replace(
    /([?&]token=)[^\s"']+/g,
    "$1[redacted]",
  );
  notify(
    `操作失败：${lastError}\n若提示权限不足，请在扩展管理器的列表中启用“允许外部交互”。`,
  );
}

// Use the official extension WebSocket API, not a remote JavaScript executor.
export function connect() {
  startConnection(true);
}
function startConnection(feedback: boolean) {
  try {
    const token: unknown =
      eda.sys_Storage.getExtensionUserConfig("bridgeToken");
    if (typeof token !== "string" || token.length < 32)
      throw new Error(
        "Set bridgeToken in extension user config before connecting",
      );
    disconnect();
    running = true;
    connected = false;
    if (feedback) lastError = "";
    lastHeartbeat = Date.now();
    const currentGeneration = generation;
    eda.sys_WebSocket.register(
      "circuitpilot",
      `ws://127.0.0.1:48123/connector?token=${encodeURIComponent(token)}`,
      (event) => {
        if (!running || generation !== currentGeneration) return;
        let message: unknown;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (
          message &&
          typeof message === "object" &&
          "kind" in message &&
          message.kind === "heartbeat"
        ) {
          lastHeartbeat = Date.now();
          connected = true;
          return;
        }
        queue = queue
          .then(async () => {
            if (!running || generation !== currentGeneration) return;
            let id = "";
            let reply: Reply;
            try {
              const request = validateRequest(JSON.parse(String(event.data)));
              id = request.id;
              const fingerprint = JSON.stringify({
                operation: request.operation,
                params: request.params,
              });
              const old = cache.get(id);
              if (old && old.fingerprint !== fingerprint)
                throw new Error("Request ID collision");
              if (old) reply = old.reply;
              else {
                let stage = "queued";
                const result = await gate.run(
                  request,
                  () =>
                    new EdaAdapter(eda, (value) => {
                      stage = value;
                    }).execute(request),
                  () => stage,
                );
                reply = { id, ok: true, result };
                cache.set(id, { fingerprint, reply });
                if (cache.size > 1000) cache.delete(cache.keys().next().value!);
              }
            } catch (e) {
              reply = { id, ok: false, error: failure(e) };
            }
            if (running && generation === currentGeneration)
              eda.sys_WebSocket.send("circuitpilot", JSON.stringify(reply));
          })
          .catch((e) =>
            console.error("CircuitPilot connector queue error", String(e)),
          );
      },
      () => {
        if (!running || generation !== currentGeneration) return;
        connected = true;
        lastError = "";
        lastHeartbeat = Date.now();
        notify(
          "已连接本机 Bridge（127.0.0.1:48123）。可运行 npm.cmd run test:live 检查工程读取。",
        );
      },
    );
    registered = true;
    if (feedback && !connected)
      notify(
        "正在连接 127.0.0.1:48123。连接成功后会提示；请保持本机 Bridge 运行。",
      );
    eda.sys_Timer.setIntervalTimer("circuitpilot-reconnect", 5000, () => {
      if (running && Date.now() - lastHeartbeat > 25000) {
        if (!lastError)
          notify(
            "尚未收到 Bridge 心跳，正在重连。请检查 Bridge 是否运行及外部交互权限。可用“连接状态”查看结果。",
          );
        lastError = "未收到 Bridge 心跳";
        startConnection(false);
      }
    });
  } catch (error) {
    disconnect();
    reportError(error);
  }
}
function disconnect() {
  running = false;
  connected = false;
  generation++;
  try {
    eda.sys_Timer.clearIntervalTimer("circuitpilot-reconnect");
  } catch {
    /* cleanup must not prevent configuring */
  }
  // Closing a never-registered socket can itself require permission or throw in some hosts.
  if (registered) {
    registered = false;
    try {
      eda.sys_WebSocket.close("circuitpilot");
    } catch {
      /* report errors at the initiating action */
    }
  }
}
export function stop() {
  disconnect();
  notify("已断开 CircuitPilot 连接。");
}
export function configure() {
  try {
    eda.sys_Dialog.showInputDialog(
      "CircuitPilot: paste local Bridge token (32+ characters)",
      undefined,
      "CircuitPilot",
      "password",
      undefined,
      { minlength: 32 },
      (token: unknown) => {
        if (token === undefined || token === null) return;
        if (typeof token !== "string" || token.trim().length < 32) {
          notify(
            "Token 未保存：请输入至少 32 个字符，仅复制值，不含 JSON 双引号。",
          );
          return;
        }
        const value = token.trim();
        void (async () => {
          try {
            const saved = await eda.sys_Storage.setExtensionUserConfig(
              "bridgeToken",
              value,
            );
            if (
              saved === false ||
              eda.sys_Storage.getExtensionUserConfig("bridgeToken") !== value
            )
              throw new Error("Token 保存或回读校验失败");
            notify("Token 已保存并回读确认。接下来连接本机 Bridge。");
            lastError = "";
            startConnection(false);
          } catch (error) {
            reportError(error);
          }
        })();
      },
    );
  } catch (error) {
    reportError(error);
  }
}
export function showStatus() {
  try {
    const token: unknown =
      eda.sys_Storage.getExtensionUserConfig("bridgeToken");
    const configured = typeof token === "string" && token.length >= 32;
    const healthy = connected && running && Date.now() - lastHeartbeat <= 25000;
    notify(
      `版本：0.1.11\nToken：${configured ? "已配置（不显示内容）" : "未配置"}\n连接：${healthy ? "已连接" : running ? "等待连接/心跳" : "未连接"}\n地址：127.0.0.1:48123\n未结束原生调用：${gate.pending.length}${lastError ? `\n最近错误：${lastError}` : ""}`,
    );
  } catch (error) {
    reportError(error);
  }
}
export function activate() {
  /* User explicitly starts a local connection from menu. */
}
