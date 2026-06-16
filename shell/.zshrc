# ============================================
# .zshrc — ganttbookM5 Interactive Shell Config
# ============================================

# ============================================
# Completions
# ============================================
autoload -Uz compinit
compinit -C

# ============================================
# Ghostty Integration
# ============================================
if [ -n "${GHOSTTY_RESOURCES_DIR}" ]; then
    builtin source "${GHOSTTY_RESOURCES_DIR}/shell-integration/zsh/ghostty-integration"
fi

if [ -f "$HOME/.ghostty-theme-integration.zsh" ]; then
    source "$HOME/.ghostty-theme-integration.zsh"
fi

# ============================================
# Editor Aliases
# ============================================
# code: system symlink at /opt/homebrew/bin/code already works
alias zed='/Applications/Zed.app/Contents/MacOS/cli'
alias zsh-config="code ~/.zshrc"

# ============================================
# Helper Aliases
# ============================================
alias check-env="brew doctor"
alias ds="dev status"

# ============================================
# Bookmark Navigation
# ============================================
cd() {
    if [ $# -eq 1 ]; then
        case "$1" in
            -|~*|/*|.*)
                builtin cd "$@"
                return
                ;;
        esac

        local project_path
        project_path=$(command grep "^$1=" ~/.project-bookmarks 2>/dev/null | cut -d'=' -f2-)

        if [ -n "$project_path" ]; then
            if [ ! -d "$project_path" ]; then
                echo "Warning: Bookmarked path no longer exists: $project_path"
                return 1
            fi
            builtin cd "$project_path"
            return
        fi
    fi

    builtin cd "$@"
}

# ============================================
# Prompt — hostname prefix distinguishes M1 vs M5
# ============================================
autoload -Uz vcs_info
precmd() { vcs_info }

zstyle ':vcs_info:*' enable git
zstyle ':vcs_info:git:*' check-for-changes true
zstyle ':vcs_info:git:*' stagedstr '%F{yellow}+%f'
zstyle ':vcs_info:git:*' unstagedstr '%F{red}*%f'
zstyle ':vcs_info:git:*' formats '%F{green}  %b%f%c%u'
zstyle ':vcs_info:git:*' actionformats '%F{green}  %b%f %F{yellow}(%a)%f'

setopt PROMPT_SUBST

PROMPT='%F{cyan}%m%f %F{blue}%3~%f ${vcs_info_msg_0_}
%(?.%F{green}.%F{red})>%f '

# ============================================
# Tab Completions (bookmark-aware)
# ============================================
BOOKMARKS_FILE="$HOME/.project-bookmarks"

_get_bookmarks() {
    if [ -f "$BOOKMARKS_FILE" ]; then
        cut -d'=' -f1 "$BOOKMARKS_FILE"
    fi
}

_bookmark_completion() {
    local -a subcmds
    subcmds=('list:list all bookmarks' 'ls:list all bookmarks' 'rm:remove a bookmark' 'edit:edit bookmarks file' 'validate:check if paths exist' 'help:show help')

    if (( CURRENT == 2 )); then
        _alternative \
            'commands:subcommands:_describe "bookmark commands" subcmds' \
            'bookmarks:bookmarks:compadd $(_get_bookmarks)'
    elif (( CURRENT == 3 )) && [[ "${words[2]}" == "rm" ]]; then
        _values 'bookmarks' $(_get_bookmarks)
    fi
}

compdef _bookmark_completion bookmark

_project_completion() {
    local -a projects
    projects=($(_get_bookmarks))
    _arguments '*:project:compadd -a projects'
}

compdef _project_completion code
compdef _project_completion zed

_bookmark_cd_completion() {
    if (( CURRENT == 2 )); then
        local -a projects
        projects=($(_get_bookmarks))
        compadd -a projects
        return
    fi
    _cd
}

compdef _bookmark_cd_completion cd

# ============================================
# Environment Variables
# ============================================

# SurrealDB — standalone service, app-agnostic (port 6000)
export SURREAL_URL=ws://127.0.0.1:6000/rpc
export SURREAL_USER=root
export SURREAL_PASS=surreal

# Ollama
export OLLAMA_URL=http://127.0.0.1:11434

# Perplexity
export PERPLEXITY_API_KEY="PPLX_KEY_MOVED_TO_ZSHRC_SECRETS"

# Telemetry
export RTK_TELEMETRY_DISABLED=1

# ============================================
# PATH
# ============================================
export PATH="$HOME/.local/bin:$PATH"
export PATH="$HOME/.cargo/bin:$PATH"
export PATH="$HOME/.bun/bin:$PATH"

export PATH="$HOME/bin:$PATH"

[[ ":$PATH:" != *":$HOME/.config/kaku/zsh/bin:"* ]] && export PATH="$HOME/.config/kaku/zsh/bin:$PATH" # Kaku PATH Integration
[[ -f "$HOME/.config/kaku/zsh/kaku.zsh" ]] && source "$HOME/.config/kaku/zsh/kaku.zsh" # Kaku Shell Integration

# bun completions
[ -s "/Users/jrg/.bun/_bun" ] && source "/Users/jrg/.bun/_bun"

# gh CLI auto-switch (personal ↔ Infinity) based on repo owner
[ -r "$HOME/dotfiles/shell/gh-auto-switch.zsh" ] && source "$HOME/dotfiles/shell/gh-auto-switch.zsh"
