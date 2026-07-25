import { spawn } from "child_process";
import { OrbError } from "./errors";

/** Clipboard tools to try, in order, per platform. */
function candidates(): Array<{ cmd: string; args: string[] }> {
  if (process.platform === "darwin") return [{ cmd: "pbcopy", args: [] }];
  if (process.platform === "win32") return [{ cmd: "clip", args: [] }];
  return [
    { cmd: "wl-copy", args: [] },
    { cmd: "xclip", args: ["-selection", "clipboard"] },
    { cmd: "xsel", args: ["--clipboard", "--input"] },
  ];
}

function pipeTo(cmd: string, args: string[], text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
    child.stdin.on("error", () => {}); // ignore EPIPE if the tool dies early
    child.stdin.end(text);
  });
}

/** Copy text to the system clipboard, trying available tools for the platform. */
export async function copyToClipboard(text: string): Promise<void> {
  let lastErr: unknown;
  for (const c of candidates()) {
    try {
      await pipeTo(c.cmd, c.args, text);
      return;
    } catch (e) {
      lastErr = e;
    }
  }
  const hint =
    process.platform === "linux"
      ? "Install a clipboard tool: wl-clipboard (Wayland), xclip, or xsel (X11)."
      : `Last error: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`;
  throw new OrbError("Couldn't access the system clipboard.", hint);
}
