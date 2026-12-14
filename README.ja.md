<div align="center">

<p>
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <strong>日本語</strong>
</p>

<h1>🛡️ invariant-guard</h1>

<p><strong>AI コーディングエージェント向け・決定的 <code>PreToolUse</code> ハードリグレッションブロッカー</strong></p>

<p>
  譲れないエンジニアリング要件を <code>invariants.json</code> に固定。<br/>
  AI による編集・パッチ・シェルコマンドをメモリ上でシミュレートし、<strong>1 バイトもディスクに書き込まれる前に違反を確実にブロック</strong>します。
</p>

<p>
  <a href="https://github.com/jefferyjfy/invariant-guard/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/jefferyjfy/invariant-guard/ci.yml?branch=main&label=CI&style=flat-square" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square" alt="ゼロ依存" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/PRs-welcome-blueviolet?style=flat-square" alt="PRs Welcome" />
</p>

<br/>

<img src="assets/hero-demo.svg" alt="invariant-guard PreToolUse ハードリグレッションブロッカー デモ" width="880" />

</div>

---

## なぜ `invariant-guard` が必要なのか？

> **プロンプトの指示は確率的。`PreToolUse` のメモリ内シミュレーションは決定的。**

**Claude Code**、**OpenAI Codex CLI**、**Cursor**、**Antigravity** を使った開発では、長いセッションの中で次のようなリグレッションが頻繁に起こります：

1. 重要な要件を合意する（例：「Stripe Webhook の署名検証は絶対に外さない」「JWT で `alg: 'none'` を許可しない」）。
2. 数十ターン後のリファクタリングやテスト修正の際、AI が静かにチェックを削除したり、`ignoreExpiration: true` を追加したり、`git commit --no-verify` でフックを回避してしまう。
3. コンテキストが長くなるにつれ、`CLAUDE.md` や `AGENTS.md` のルールは確実に薄れていきます。

**`invariant-guard`** は確定済み要件を**機械検証可能な不変条件（Invariants）**としてロックし、ツール実行境界で決定的に強制します：

- **メモリ内編集シミュレーション**：`Edit`、`MultiEdit`、`Write`、`apply_patch`、`edit_file` の結果をディスク書き込み前にメモリ上で再現（CRLF や末尾スペース差異にも耐性あり）。
- **リグレッション限定差分判定**：現在パスしているルールを新たに壊す変更のみをブロック。既存の技術的負債で無関係な修正が止まりません。
- **`invariants.json` 自己保護**：既存の `INV-*` の削除・無効化・弱体化をブロック（新規ルールの追加や厳格化は許可）。
- **シェル＆Git 回避の阻止**：`git commit --no-verify`、`-n`、`core.hooksPath`、`sed -i`、`rm`、リダイレクト（`>` / `>>`）による保護ファイルへの直接書き込みをブロック。
- **偽装不可能な人間再確認ゲート**：人間ユーザーの現在ターンの入力に `confirm override INV-XXX`（または `確認` フレーズ）が含まれる場合のみ解除。サブエージェントのブリーフ内に埋め込まれた偽装オーバーライドは**常に拒否**されます。

---

## 比較表

| 機能 | `CLAUDE.md` / プロンプト | Bash ブラックリスト Hook | **`invariant-guard`** |
| :--- | :---: | :---: | :---: |
| 強制方式 | 確率的（LLM の注意依存） | Bash 文字列マッチのみ | **決定的 `PreToolUse` メモリ内シミュレーション** |
| `Edit` / `Write` / `MultiEdit` / `apply_patch` のリグレッション検知 | ❌ 長時間セッションで劣化 | ❌ 編集ツールを検査不可 | ✅ **書き込み前に編集後テキストを完全検証** |
| CRLF・末尾空白による回避対策 | 非対応 | ❌ 脆弱 | ✅ **3 段階正規化フォールバック** |
| ルールファイル自体の改ざん防止 | ❌ 自由に書き換え可能 | ❌ 通常未保護 | ✅ **`invariants.json` 構造差分による自己保護** |
| `--no-verify`・`sed -i`・リダイレクト回避の阻止 | ❌ 忘れやすい | ⚠️ 部分的 | ✅ **ステートメント解析 + `INV-GIT` / `INV-REGISTRY`** |
| サブエージェントによる偽装解除の防止 | ❌ 委任プロンプトで突破可能 | ❌ 非対応 | ✅ **サブエージェントブリーフからの解除を常に拒否** |
| 依存関係＆クロスプラットフォーム | なし | Bash/jq 依存が多い | ✅ **npm 依存ゼロ · macOS / Linux / Windows (Node ≥18)** |

---

## アーキテクチャ

```mermaid
flowchart TD
    A["AI コーディングエージェント<br/>(Claude Code · Codex CLI · Cursor · Antigravity)"] -->|"PreToolUse JSON (stdin)"| B["invariant-guard pre"]
    B --> C{"ツール種別"}
    C -->|"Edit / MultiEdit / Write / apply_patch"| D["メモリ内編集シミュレータ<br/>(CRLF・空白耐性)"]
    C -->|"Bash / exec_command / run_command"| E["シェル＆Git 回避解析<br/>(--no-verify, sed -i, リダイレクト)"]
    D --> F["リグレッション限定差分エンジン<br/>+ invariants.json 自己保護"]
    E --> G["違反リスト (INV-IDs)"]
    F --> G
    G -->|"違反 0 件"| H["ALLOW (ホストネイティブ JSON)"]
    G -->|"違反 1 件以上"| I{"人間再確認ゲート<br/>(現在ターン + サブエージェント除外)"}
    I -->|"正確な INV-ID + 承認フレーズ"| H
    I -->|"未承認または偽装"| J["HARD DENY · 0 バイト書き込み<br/>人間に confirm override INV-ID を確認依頼"]
```

---

## 30 秒クイックスタート

### 1. セットアップ不要のライブデモを実行

一時ディレクトリ上で 4 つの攻撃ブロックと 1 つの人間確認アンロックを即座に体験できます：

```bash
npx --yes invariant-guard demo
```

### 2. リポジトリを初期化

```bash
npm install -D invariant-guard
npx --yes github:jefferyjfy/invariant-guard init
npx --yes github:jefferyjfy/invariant-guard install-hook
```

### 3. エージェントの `PreToolUse` フックを設定

**Claude Code (`.claude/settings.json`)**:
```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|MultiEdit|Write|Bash",
        "hooks": [
          { "type": "command", "command": "npx --yes invariant-guard pre --format claude" }
        ]
      }
    ]
  }
}
```

**OpenAI Codex CLI (`~/.codex/hooks.json`)**:
```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "edit_file|write_file|apply_patch|exec_command",
        "hooks": [
          { "type": "command", "command": "npx --yes invariant-guard pre --format codex" }
        ]
      }
    ]
  }
}
```

**Antigravity / Cursor (`hooks.json`)**:
```json
{
  "PreToolUse": [
    { "command": "npx --yes invariant-guard pre --format antigravity" }
  ]
}
```

---

## 主な CLI コマンド

- `invariant-guard pre [--format auto|claude|codex|antigravity]` — `stdin` の `PreToolUse` ペイロードを評価し、許可/拒否 JSON を出力。
- `invariant-guard verify [--quiet] [--no-git] [--json]` — ディスク上の全ファイルを `invariants.json` と照合検証。
- `invariant-guard init` — テンプレート `invariants.json` と各エージェント向け設定スニペットを生成。
- `invariant-guard install-hook` — クロスプラットフォームな `.git/hooks/pre-commit` を導入。
- `invariant-guard commit -m "<msg>"` — `verify` 通過時のみ安全にコミット。
- `invariant-guard rollback <commit>` — 未保存変更を自動退避（stash）し、対象コミットを不変条件検証付きで非破壊ロールバック。
- `invariant-guard demo` — 5 シナリオの自己完結型デモを実行。

---

## エコシステム

- **[`codex-guard-mcp`](https://github.com/jefferyjfy/codex-guard-mcp)** — ChatGPT Plus サブスクリプション枠のみを安全に利用し、API 従量課金を 3 重ロックで防止するローカル Codex 連携 MCP ブリッジ。

---

## ライセンス

[MIT](LICENSE) © 2026 [jefferyjfy](https://github.com/jefferyjfy)
