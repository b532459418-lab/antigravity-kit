---
name: antigravity-kit
description: Orchestrate installation, updates, configuration sync, diagnostics, and restoration for personal Antigravity setup combining Antigravity-Chinese-Localization and antigravity-codex-theme (--only metrics,suggest).
---

# Agent Operations Guide: antigravity-kit

Use this guide when setting up, updating, diagnosing, or restoring this personal Antigravity enhancement kit.

## Hard Safety Rules

1. **Exact Version Gate for `app.asar`**: Never override `resources/app.asar` if local Antigravity version cannot be confirmed or if `antigravity-cn-community/Antigravity-Chinese-Localization` does not have an exact-matching Release tag. `cli.mjs` enforces this automatically.
2. **Preserve Clean Backup**: Never overwrite an existing clean `resources/app.asar.bak`.
3. **macOS Code Signing Confirmation**: On macOS, explain that replacing `app.asar` invalidates Google's original code signature (and that restoring official signature requires reinstalling the official package) and wait for explicit user confirmation before passing `--confirm-macos-codesign`.
4. **No Dual-i18n Conflict**: Keep `modules.i18n: false` in `config/codex-theme.json` whenever `localization.enabled` is `true` so `antigravity-codex-theme` does not fight the `app.asar` Chinese patch.
5. **Anti-Self-Termination (CDP)**: When `codex-theme` reports `cdpStatus: "missing_opt_in_flag"` and localization did not restart the app, do NOT run `install.mjs relaunch --force` from inside an active Antigravity turn; instruct the user to quit and reopen Antigravity once via shortcut.

## Standard Commands

```bash
# Inspect OS, Antigravity version, localization release match, daemon & CDP
node cli.mjs doctor

# Install both layers (dashboard first, then exact-version localization)
node cli.mjs install

# Check or apply updates from both upstreams independently
node cli.mjs update --check
node cli.mjs update

# Sync personal dashboard config between repo and live ~/.gemini/antigravity/codex-theme/user/
node cli.mjs sync-config
node cli.mjs pull-config

# Restore original app.asar.bak and uninstall codex-theme
node cli.mjs restore
```

## Windows Notes

- `cli.mjs` launches both `scripts/win-apply-asar.ps1` and `AntigravityCodexThemeDaemon.vbs` via Windows Scheduled Tasks with `-AllowStartIfOnBatteries -DontStopIfGoingOnBatteries` so laptop battery power does not leave tasks stuck in `Queued`, and processes survive parent command/job exit.
- After `node cli.mjs install`, confirm `dashboard.codexDoctor.daemon.runningCount === 1` and `localization.state === "up_to_date"` (or exact reason if skipped).
