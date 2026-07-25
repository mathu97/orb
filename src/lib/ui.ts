import pc from "picocolors";

/** stderr is used for all human-facing chatter so stdout stays clean for piping. */
const isTTY = Boolean(process.stderr.isTTY) && !process.env.CI;

export function info(msg: string): void {
  console.error(pc.cyan("→ ") + msg);
}
export function success(msg: string): void {
  console.error(pc.green("✓ ") + msg);
}
export function warn(msg: string): void {
  console.error(pc.yellow("! ") + msg);
}
export function errorLine(msg: string): void {
  console.error(pc.red("✗ ") + msg);
}
export function dim(msg: string): void {
  console.error(pc.dim(msg));
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** A tiny dependency-free spinner that degrades to plain log lines when not a TTY. */
export class Spinner {
  private i = 0;
  private timer?: ReturnType<typeof setInterval>;
  private text: string;

  constructor(text: string) {
    this.text = text;
  }

  start(): this {
    if (!isTTY) {
      console.error(pc.cyan("→ ") + this.text);
      return this;
    }
    this.render();
    this.timer = setInterval(() => this.render(), 80);
    return this;
  }

  private render(): void {
    this.i = (this.i + 1) % FRAMES.length;
    process.stderr.write(`\r${pc.cyan(FRAMES[this.i])} ${this.text}   `);
  }

  update(text: string): void {
    this.text = text;
    if (!isTTY) console.error(pc.dim("  " + text));
  }

  private clear(): void {
    if (isTTY) process.stderr.write("\r\x1b[2K");
  }

  stop(symbol = pc.green("✓"), text = this.text): void {
    if (this.timer) clearInterval(this.timer);
    this.clear();
    console.error(`${symbol} ${text}`);
  }

  fail(text = this.text): void {
    this.stop(pc.red("✗"), text);
  }
}
