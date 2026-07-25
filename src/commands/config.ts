import { configPath, configDir } from "../lib/paths";
import { getConfigValue, loadConfig, setConfigValue } from "../lib/config";
import { info } from "../lib/ui";
import { OrbError } from "../lib/errors";

export function configPathCommand(): void {
  console.log(configPath());
}

export function configListCommand(): void {
  info(`Config file: ${configPath()}`);
  console.log(JSON.stringify(loadConfig(), null, 2));
}

export function configGetCommand(key: string): void {
  const v = getConfigValue(key);
  if (v === undefined) throw new OrbError(`No config value for '${key}'.`);
  console.log(typeof v === "object" ? JSON.stringify(v, null, 2) : String(v));
}

export function configSetCommand(key: string, value: string): void {
  setConfigValue(key, value);
  info(`Set ${key} = ${value}`);
  info(`Central orb folder: ${configDir()}`);
}
