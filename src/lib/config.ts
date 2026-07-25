import fs from "fs";
import { configDir, configPath } from "./paths";

export interface OrbConfig {
  transcribe?: {
    dgModel?: string;
    llm?: string;
    format?: string;
    language?: string;
    enhance?: boolean;
    diarize?: boolean;
  };
}

export function loadConfig(): OrbConfig {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8")) as OrbConfig;
  } catch {
    return {};
  }
}

export function saveConfig(cfg: OrbConfig): void {
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + "\n");
}

function coerce(value: string): string | number | boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

export function setConfigValue(dotKey: string, value: string): void {
  const cfg = loadConfig() as Record<string, unknown>;
  const parts = dotKey.split(".");
  let node = cfg;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof node[parts[i]] !== "object" || node[parts[i]] === null) node[parts[i]] = {};
    node = node[parts[i]] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]] = coerce(value);
  saveConfig(cfg as OrbConfig);
}

export function getConfigValue(dotKey: string): unknown {
  let node: unknown = loadConfig();
  for (const p of dotKey.split(".")) {
    if (node == null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[p];
  }
  return node;
}
