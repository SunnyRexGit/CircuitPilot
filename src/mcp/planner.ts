import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PilotError } from "../shared/protocol.js";
export async function planLed(
  params: unknown,
  command: "led" | "led-audit" = "led",
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.CIRCUITPILOT_PYTHON ?? "python",
      ["-m", "circuitpilot", command],
      {
        cwd: fileURLToPath(new URL("../../engine/", import.meta.url)),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stdout = "",
      stderr = "",
      size = 0;
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new PilotError("PLANNER_TIMEOUT", "Python planner exceeded 10 seconds"),
      );
    }, 10000);
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2e6) {
        child.kill();
        reject(new Error("Planner output too large"));
      } else stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new PilotError("PLANNER_FAILED", stderr));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(params));
  });
}
