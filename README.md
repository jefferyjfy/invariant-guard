<div align="center">

<p>
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a>
</p>

<h1>🛡️ invariant-guard</h1>

<p><strong>Stop AI coding agents from quietly breaking rules you already confirmed.</strong></p>

<p>
  Put your must-keep rules in <code>invariants.json</code>.<br/>
  Every edit or shell command from Claude Code, Codex, or Cursor is checked <strong>before it saves to disk</strong> — bad changes get blocked on the spot unless <em>you</em> explicitly approve them.
</p>

<p>
  <a href="https://github.com/jefferyjfy/invariant-guard/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/jefferyjfy/invariant-guard/ci.yml?branch=main&label=CI&style=flat-square" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square" alt="Zero Dependencies" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/PRs-welcome-blueviolet?style=flat-square" alt="PRs Welcome" />
</p>

<br/>

<img src="assets/hero-demo.svg" alt="invariant-guard PreToolUse Hard Regression Blocker Demo" width="880" />

</div>

---

## Why `invariant-guard`?

> **Prompt instructions are probabilistic. `PreToolUse` simulation is deterministic.**

If you code with **Claude Code**, **OpenAI Codex CLI**, **Cursor**, or **Antigravity**, you have seen this happen:

1. You confirm a hard requirement (*"Never disable Stripe webhook signature verification"* or *"Never allow JWT `alg: 'none'`"*).
2. 40 turns later, while refactoring or fixing a test, the agent quietly removes the check, adds `ignoreExpiration: true`, or runs `git commit --no-verify` to make tests green.
3. `CLAUDE.md` / `AGENTS.md` rules fade as context grows.

**`invariant-guard`** turns confirmed requirements into **machine-verifiable invariants** enforced at the tool boundary:

- **In-Memory Edit Simulation**: Simulates `Edit`, `MultiEdit`, `Write`, `apply_patch`, and `edit_file` in memory (with CRLF & trailing-whitespace resilience) and verifies every invariant **before disk writes happen**.
- **Regression-Only Diffing**: Blocks only rules that currently pass and would break after the edit — pre-existing debt never deadlocks unrelated fixes.
- **Registry Self-Protection**: AI cannot quietly delete, rename, disable, or weaken an existing `INV-*` inside `invariants.json` (adding new invariants or stricter rules is always allowed).
- **Shell & Git Bypass Prevention**: Blocks `git commit --no-verify`, `-n`, `core.hooksPath`, `sed -i`, `rm`, shell redirections (`>` / `>>`), and inline `node -e` / `python -c` writes targeting protected files or `invariants.json`.
- **Unforgeable Human Re-Confirmation Gate**: Only unlocks a specific `INV-ID` when the **human user's current-turn prompt** contains an explicit approval phrase (e.g. `confirm override INV-002` or `确认修改 INV-002`). Sub-agent briefs trying to spoof an override are **always rejected**.
- **Fail-Closed on Protected Files**: Malformed payloads referencing protected files fail closed (deny).

---

## Comparison

| Capability | `CLAUDE.md` / System Prompts | Bash Blacklist Hooks | **`invariant-guard`** |
| :--- | :---: | :---: | :---: |
| Enforcement mechanism | Probabilistic LLM attention | String matching on bash commands | **Deterministic `PreToolUse` in-memory simulation** |
| Catches silent regressions in `Edit` / `Write` / `MultiEdit` / `apply_patch` | ❌ Decays over long sessions | ❌ Blind to file edit tools | ✅ **Simulates exact post-edit file before disk write** |
| Handles CRLF & trailing-space mismatches | N/A | ❌ Fragile | ✅ **3-tier normalization fallback** |
| Stops AI from editing/deleting its own rules | ❌ Can edit markdown freely | ❌ Usually unprotected | ✅ **Structural diff self-protection on `invariants.json`** |
| Blocks `git commit --no-verify`, `sed -i`, `>` redirection | ❌ Easily forgotten | ⚠️ Partial | ✅ **Statement-aware parser + `INV-GIT` / `INV-REGISTRY` gates** |
| Anti-subagent spoofed override | ❌ Vulnerable to delegated prompts | ❌ Not supported | ✅ **Rejects overrides inside sub-agent task briefs** |
| Safe human override workflow | ❌ No audit trail | ❌ All-or-nothing | ✅ **Per-ID single-turn `confirm override INV-XXX`** |
| Dependencies & Portability | Zero | Usually Bash/jq (POSIX-only) | ✅ **0 npm deps · macOS / Linux / Windows (Node ≥18)** |

---

## Architecture

```mermaid
flowchart TD
    A["AI Coding Agent<br/>(Claude Code · Codex CLI · Cursor · Antigravity)"] -->|"PreToolUse JSON (stdin)"| B["invariant-guard pre"]
    B --> C{"Tool Category"}
    C -->|"Edit / MultiEdit / Write / apply_patch"| D["In-Memory Edit Simulator<br/>(CRLF & whitespace resilient)"]
    C -->|"Bash / exec_command / run_command"| E["Shell & Git Bypass Analyzer<br/>(--no-verify, sed -i, redirects)"]
    D --> F["Regression-Only Diff Engine<br/>+ invariants.json Self-Protection"]
    E --> G["Violation Set (INV-IDs)"]
    F --> G
    G -->|"0 violations"| H["ALLOW (native host JSON)"]
    G -->|"1+ violations"| I{"Human Override Gate<br/>(Current turn + Not sub-agent brief)"}
    I -->|"Exact INV-ID + Approval Phrase"| H
    I -->|"Missing / Spoofed"| J["HARD DENY · 0 Bytes Written<br/>Ask human to confirm override INV-ID"]
```

---

## 30-Second Quickstart

### 1. Try the Zero-Setup Live Demo

See 4 real attack vectors blocked and 1 human unlock verified right in your terminal (uses an isolated temp directory, zero side effects):

```bash
npx --yes invariant-guard demo
```

### 2. Initialize Your Repository

```bash
npm install -D invariant-guard
# or run directly via npx:
npx --yes github:jefferyjfy/invariant-guard init
npx --yes github:jefferyjfy/invariant-guard install-hook
```

`init` creates a starter `invariants.json` and prints ready-to-paste hook configs. `install-hook` adds a cross-platform `.git/hooks/pre-commit` gate.

### 3. Connect Your AI Coding Agent

<details open>
<summary><strong>Claude Code</strong> (<code>.claude/settings.json</code>)</summary>

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|MultiEdit|Write|Bash",
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes invariant-guard pre --format claude"
          }
        ]
      }
    ]
  }
}
```
</details>

<details>
<summary><strong>OpenAI Codex CLI</strong> (<code>~/.codex/hooks.json</code>)</summary>

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "edit_file|write_file|apply_patch|exec_command",
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes invariant-guard pre --format codex"
          }
        ]
      }
    ]
  }
}
```
</details>

<details>
<summary><strong>Antigravity / Cursor / Generic PreToolUse</strong> (<code>hooks.json</code>)</summary>

```json
{
  "PreToolUse": [
    {
      "command": "npx --yes invariant-guard pre --format antigravity"
    }
  ]
}
```
</details>

> **Auto-Format Detection**: You can also omit `--format` (defaults to `--format auto`). `invariant-guard` inspects the incoming stdin payload and automatically outputs `{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny"|"allow", ... } }` for Claude Code / Codex CLI, or `{ decision: "deny"|"allow", reason }` for Antigravity / Cursor.

---

## Writing `invariants.json`

Place `invariants.json` at your repository root (or `.invariant-guard/invariants.json`, or point `INVARIANT_GUARD_CONFIG` to any path). All `file` paths are resolved relative to the repository root.

```json
{
  "version": 1,
  "invariants": [
    {
      "id": "INV-001",
      "title": "Stripe webhook signature verification must remain enforced",
      "severity": "critical",
      "file": "src/payments/webhook.ts",
      "userStatement": "Never disable or bypass stripe.webhooks.constructEvent() signature verification.",
      "mustMatch": [
        {
          "pattern": "webhooks\\.constructEvent\\s*\\(",
          "description": "Must verify incoming Stripe webhook signatures via webhooks.constructEvent()"
        }
      ],
      "mustNotMatch": [
        {
          "pattern": "SKIP_WEBHOOK_VERIFY|bypassSignature|JSON\\.parse\\s*\\(\\s*rawBody",
          "description": "Must never bypass webhook signature verification"
        }
      ]
    }
  ]
}
```

See [`examples/invariants.example.json`](examples/invariants.example.json) for 4 production-ready templates (Stripe webhooks, JWT `alg:none` protection, DB credential/DDL guard, and LLM zero-API-billing circuit breaker).

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `invariant-guard pre [--format auto\|claude\|codex\|antigravity] [--config <path>]` | Evaluates a `PreToolUse` JSON payload from `stdin` and writes the host-native allow/deny JSON to `stdout`. |
| `invariant-guard verify [--quiet] [--no-git] [--json] [--config <path>]` | Verifies every locked invariant against files currently on disk. Exits `0` if all pass, `1` otherwise. |
| `invariant-guard init [--force]` | Scaffolds a starter `invariants.json` and prints ready-to-paste hook snippets for Claude Code, Codex CLI, and Antigravity/Cursor. |
| `invariant-guard install-hook` | Installs a cross-platform POSIX `.git/hooks/pre-commit` script invoking `invariant-guard verify --quiet --no-git`. |
| `invariant-guard commit -m "<msg>"` | Runs `verify` first; aborts immediately on any violation, otherwise runs `git add -A && git commit -m "<msg>"`. |
| `invariant-guard rollback <commit>` | Non-destructive rollback: safely stashes dirty files, restores `<commit>`'s snapshot, verifies all invariants, and commits the restored snapshot (aborts and restores `HEAD` if the old commit violates invariants). |
| `invariant-guard demo` | Runs a self-contained 5-scene terminal simulation (4 attacks blocked + 1 real human unlock). |

---

## Human Re-Confirmation & Anti-Spoof Gate

When a locked invariant genuinely needs to evolve:

1. The guard blocks the edit and instructs the AI to **stop and explain the tradeoff**.
2. If you agree, reply with an explicit approval phrase and exact ID:
   - English: `confirm override INV-001`, `approve override INV-001`, or `unlock INV-001`
   - Chinese: `确认修改 INV-001` or `允许修改 INV-001`
   - Custom: add `"approvalPhrases": ["ship override"]` at the top level of `invariants.json`.
3. **Anti-Subagent-Spoof**: Any prompt carrying sub-agent delegation headers (such as `[Sub-Agent Task Brief`, `## Task Contract`, `Delegated Task Brief`) or `isSubagent: true` can **never** trigger an override.

---

## Ecosystem

Pair `invariant-guard` with our companion open-source safety tool:

- **[`codex-guard-mcp`](https://github.com/jefferyjfy/codex-guard-mcp)** — Triple-Lock Zero-API-Billing MCP bridge for collaborating with local OpenAI Codex Plus safely inside Claude Code, Cursor, and Antigravity (OAuth pre-flight + 26-var env sanitization + 98% auto circuit breaker).

---

## Star History

<a href="https://star-history.com/#jefferyjfy/invariant-guard&Date">
  <img src="https://api.star-history.com/svg?repos=jefferyjfy/invariant-guard&type=Date" alt="Star History Chart" width="680" />
</a>

---

## Contributing

Contributions, bug reports, and new agent payload adapters are warmly welcome!

```bash
git clone https://github.com/jefferyjfy/invariant-guard.git
cd invariant-guard
npm test
npm run demo
```

## License

[MIT](LICENSE) © 2026 [jefferyjfy](https://github.com/jefferyjfy)
