import { OrbError } from "../lib/errors";

const BASH = `# orb bash completion — add to ~/.bashrc:  eval "$(orb completion bash)"
_orb_completion() {
  local cur prev
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  local cmds="transcribe auth config setup completion help"
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=( $(compgen -W "$cmds" -- "$cur") )
    return
  fi
  case "$prev" in
    auth) COMPREPLY=( $(compgen -W "login logout status list" -- "$cur") );;
    config) COMPREPLY=( $(compgen -W "get set list path" -- "$cur") );;
    -f|--format) COMPREPLY=( $(compgen -W "md txt srt json" -- "$cur") );;
    completion) COMPREPLY=( $(compgen -W "bash zsh fish" -- "$cur") );;
  esac
}
complete -F _orb_completion orb`;

const ZSH = `# orb zsh completion — add to ~/.zshrc:  eval "$(orb completion zsh)"
_orb() {
  local -a cmds
  cmds=(transcribe auth config setup completion help)
  if (( CURRENT == 2 )); then
    compadd -- $cmds
    return
  fi
  case "\${words[2]}" in
    auth) compadd -- login logout status list;;
    config) compadd -- get set list path;;
    completion) compadd -- bash zsh fish;;
  esac
}
compdef _orb orb`;

const FISH = `# orb fish completion — add to ~/.config/fish/config.fish:  orb completion fish | source
complete -c orb -f
complete -c orb -n "__fish_use_subcommand" -a "transcribe auth config setup completion help"
complete -c orb -n "__fish_seen_subcommand_from auth" -a "login logout status list"
complete -c orb -n "__fish_seen_subcommand_from config" -a "get set list path"
complete -c orb -n "__fish_seen_subcommand_from completion" -a "bash zsh fish"`;

export function completionScript(shell: string): string {
  switch (shell) {
    case "bash":
      return BASH;
    case "zsh":
      return ZSH;
    case "fish":
      return FISH;
    default:
      throw new OrbError(`Unsupported shell '${shell}'.`, "Choose: bash, zsh, or fish.");
  }
}
