import { readFileSync } from "fs";
import { join } from "path";

let v = "0.0.0";
try {
  v = (JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { version: string }).version;
} catch {
  /* fall back to default */
}
export const version = v;
