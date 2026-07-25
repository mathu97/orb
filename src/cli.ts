#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { version } from "./version";
import { OrbError } from "./lib/errors";
import { errorLine, dim } from "./lib/ui";
import { transcribeCommand } from "./commands/transcribe";
import { loginCommand, logoutCommand, statusCommand, listCommand } from "./commands/auth";
import {
  configGetCommand,
  configListCommand,
  configPathCommand,
  configSetCommand,
} from "./commands/config";
import { completionScript } from "./commands/completion";
import { setupCommand } from "./commands/setup";
import { depsCheckCommand, depsInstallCommand } from "./commands/deps";
import {
  transcriptsListCommand,
  transcriptsShowCommand,
  transcriptsCopyCommand,
  transcriptsRmCommand,
  transcriptsPathCommand,
} from "./commands/transcripts";

function handleError(e: unknown): never {
  if (e instanceof OrbError) {
    errorLine(e.message);
    if (e.hint) dim("  " + e.hint);
  } else {
    errorLine(e instanceof Error ? e.message : String(e));
    if (process.env.ORB_DEBUG) console.error(e);
  }
  process.exit(1);
}

const program = new Command();

program
  .name("orb")
  .description("orb — Mathu's personal CLI toolbox")
  .version(version, "-v, --version", "output the version number")
  .configureHelp({ sortSubcommands: true })
  .showSuggestionAfterError()
  .addHelpText(
    "after",
    `
${pc.bold("Examples:")}
  $ orb setup                              ${pc.dim("# one-time onboarding")}
  $ orb transcribe https://youtu.be/xyz    ${pc.dim("# print a markdown transcript")}
  $ orb transcribe <url> -f srt -o out.srt ${pc.dim("# save subtitles")}
  $ orb transcribe <url> --no-enhance      ${pc.dim("# raw diarized transcript, no LLM")}
  $ orb auth login openai --oauth          ${pc.dim("# reuse your ChatGPT subscription")}

${pc.dim("Config lives in the central orb folder (see `orb config path`).")}`,
  );

program
  .command("transcribe")
  .alias("t")
  .argument("<url>", "YouTube video URL")
  .description("Generate a speaker-attributed transcript from a YouTube video")
  .option("--dg-model <model>", "Deepgram model (default: nova-3)")
  .option("--llm <model>", "LiteLLM model for enhancement (default: claude-opus-4-8)")
  .option("-f, --format <fmt>", "output format: md | txt | srt | json")
  .option("-o, --out <file>", "write to a file instead of stdout")
  .option("-l, --language <code>", "force language (e.g. en); default auto-detect")
  .option("--speakers <names>", "comma-separated speaker names, in diarization order")
  .option("--no-enhance", "skip the LLM cleanup / speaker-identification pass")
  .option("--no-diarize", "disable speaker diarization")
  .option("--keep-audio", "keep the downloaded audio file")
  .option("--no-save", "don't save to the local transcript library")
  .action(async (url: string, opts) => {
    await transcribeCommand(url, {
      dgModel: opts.dgModel,
      llm: opts.llm,
      format: opts.format,
      language: opts.language,
      out: opts.out,
      speakers: opts.speakers,
      enhance: opts.enhance,
      diarize: opts.diarize,
      keepAudio: opts.keepAudio,
      save: opts.save,
    });
  });

program.command("setup").description("Interactive first-time setup (central folder, deps, credentials)").action(setupCommand);

const deps = program.command("deps").description("Check or install external dependencies (yt-dlp)");
deps.command("check", { isDefault: true }).description("Report dependency status").action(depsCheckCommand);
deps.command("install").description("Install missing dependencies (self-contained yt-dlp)").action(depsInstallCommand);

const transcripts = program
  .command("transcripts")
  .alias("ls")
  .description("Browse your saved transcriptions");
transcripts.command("list", { isDefault: true }).alias("ls").description("List saved transcriptions").action(transcriptsListCommand);
transcripts
  .command("show <id>")
  .description("Print a saved transcription (by id, url, or title)")
  .option("-f, --format <fmt>", "output format: md | txt | srt | json")
  .option("-o, --out <file>", "write to a file instead of stdout")
  .action((id: string, opts) => transcriptsShowCommand(id, opts));
transcripts
  .command("copy <id>")
  .description("Copy a saved transcription to the clipboard")
  .option("-f, --format <fmt>", "output format: md | txt | srt | json")
  .action(async (id: string, opts) => {
    await transcriptsCopyCommand(id, opts);
  });
transcripts.command("rm <id>").description("Delete a saved transcription").action(transcriptsRmCommand);
transcripts.command("path").description("Print the transcripts folder path").action(transcriptsPathCommand);

const auth = program.command("auth").description("Manage provider credentials");
auth
  .command("login <provider>")
  .description("Store credentials for a provider (deepgram, anthropic, openai, …)")
  .option("--oauth", "use ChatGPT subscription OAuth (openai only)")
  .option("--stdin", "read the API key from stdin (non-interactive)")
  .action((provider: string, opts) => loginCommand(provider, opts));
auth.command("logout <provider>").description("Remove stored credentials for a provider").action(logoutCommand);
auth.command("status").description("Show credential status for all providers").action(statusCommand);
auth.command("list").description("List stored credentials").action(listCommand);

const config = program.command("config").description("Read/write orb configuration defaults");
config.command("path").description("Print the config file path").action(configPathCommand);
config.command("list").description("Print the full config").action(configListCommand);
config.command("get <key>").description("Get a config value (dot notation)").action(configGetCommand);
config
  .command("set <key> <value>")
  .description("Set a config value, e.g. transcribe.format srt")
  .action(configSetCommand);

program
  .command("completion <shell>")
  .description("Print a shell completion script (bash | zsh | fish)")
  .action((shell: string) => {
    process.stdout.write(completionScript(shell) + "\n");
  });

program
  .parseAsync(process.argv)
  .then(() => {
    // An interactive readline prompt leaves stdin resumed, which keeps the event
    // loop alive after the command is done. Release it so the process exits.
    try {
      process.stdin.pause();
      process.stdin.unref?.();
    } catch {
      /* ignore */
    }
  })
  .catch(handleError);
