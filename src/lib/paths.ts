import os from "os";
import path from "path";

/**
 * The central orb folder. Resolution order:
 *   ORB_CONFIG_HOME  → explicit override (chosen at `orb setup`)
 *   XDG_CONFIG_HOME  → standard XDG base dir
 *   ~/.config        → fallback
 */
export function configDir(): string {
  const base =
    process.env.ORB_CONFIG_HOME ||
    process.env.XDG_CONFIG_HOME ||
    path.join(os.homedir(), ".config");
  // If ORB_CONFIG_HOME is set we treat it as the orb dir itself; otherwise nest.
  return process.env.ORB_CONFIG_HOME ? base : path.join(base, "orb");
}

export const credentialsPath = (): string => path.join(configDir(), "credentials.json");
export const configPath = (): string => path.join(configDir(), "config.json");
