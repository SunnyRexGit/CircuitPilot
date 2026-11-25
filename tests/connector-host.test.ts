import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const bundle = readFileSync(
  new URL("../artifacts/connector/dist/index.js", import.meta.url),
  "utf8",
);
type Menus = {
  configure: () => void;
  connect: () => void;
  showStatus: () => void;
  stop: () => void;
};
function host(
  options: { permissionDenied?: boolean; saveFailure?: boolean } = {},
) {
  const messages: string[] = [];
  const storage = new Map<string, unknown>();
  let input: ((value: unknown) => void) | undefined;
  let closeCalls = 0,
    registerCalls = 0;
  const context: Record<string, unknown> = { console };
  // Loading must not touch eda, which may not be injected until a menu function runs.
  runInNewContext(bundle, context);
  context.eda = {
    sys_Dialog: {
      showInputDialog: (...args: unknown[]) => {
        input = args[6] as typeof input;
      },
      showInformationMessage: (text: string) => messages.push(text),
    },
    sys_Storage: {
      getExtensionUserConfig: (key: string) => storage.get(key),
      setExtensionUserConfig: async (key: string, value: unknown) => {
        if (options.saveFailure) throw new Error("storage unavailable");
        storage.set(key, value);
        return true;
      },
    },
    sys_Timer: { clearIntervalTimer: () => true, setIntervalTimer: () => true },
    sys_WebSocket: {
      close: () => {
        closeCalls++;
      },
      register: (
        _id: string,
        _url: string,
        _receive: unknown,
        opened: () => void,
      ) => {
        registerCalls++;
        if (options.permissionDenied)
          throw new Error("external interaction permission denied");
        opened();
      },
    },
  };
  return {
    menus: context.edaEsbuildExportName as Menus,
    messages,
    storage,
    submit: (value: unknown) => {
      assert(input);
      input(value);
    },
    counts: () => ({ closeCalls, registerCalls }),
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
test("built bundle loads without eda; saving token confirms readback and connection, without closing nonexistent socket", async () => {
  const h = host();
  h.menus.configure();
  const token = "synthetic-token-for-host-regression-32-characters";
  h.submit(`  ${token}  `);
  await flush();
  assert.equal(h.storage.get("bridgeToken"), token);
  assert(h.messages.some((x) => x.includes("Token 已保存")));
  assert(h.messages.some((x) => x.includes("已连接本机 Bridge")));
  assert.deepEqual(h.counts(), { closeCalls: 0, registerCalls: 1 });
  h.menus.showStatus();
  assert(h.messages.at(-1)?.includes("已配置"));
  assert(h.messages.every((x) => !x.includes(token)));
});
test("permission errors are surfaced after successful token save, without unhandled rejection", async () => {
  const h = host({ permissionDenied: true });
  h.menus.configure();
  h.submit("synthetic-token-for-permission-test-32-characters");
  await flush();
  assert(h.messages.some((x) => x.includes("Token 已保存")));
  assert(h.messages.some((x) => x.includes("permission denied")));
  h.menus.showStatus();
  assert(h.messages.at(-1)?.includes("未连接"));
});
test("storage failure is reported; invalid or cancelled token does not attempt connection", async () => {
  const h = host({ saveFailure: true });
  h.menus.configure();
  h.submit("synthetic-token-for-storage-test-32-characters");
  await flush();
  assert(h.messages.some((x) => x.includes("storage unavailable")));
  assert.equal(h.counts().registerCalls, 0);
  const invalid = host();
  invalid.menus.configure();
  invalid.submit("short");
  invalid.submit(undefined);
  await flush();
  assert(invalid.messages.some((x) => x.includes("Token 未保存")));
  assert.equal(invalid.counts().registerCalls, 0);
});
