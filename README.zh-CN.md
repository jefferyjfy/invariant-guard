<div align="center">

<p>
  <a href="README.md">English</a> | <strong>简体中文</strong> | <a href="README.ja.md">日本語</a>
</p>

<h1>🛡️ invariant-guard</h1>

<p><strong>面向 AI 编程 Agent 的确定性 <code>PreToolUse</code> 硬回归拦截器</strong></p>

<p>
  将你已确认的工程铁律锁定在 <code>invariants.json</code> 中。<br/>
  在任何文件写入磁盘之前，于内存中精确模拟 AI 的每一次修改、补丁或 Shell 命令，<strong>违规即确定性拦截</strong>。
</p>

<p>
  <a href="https://github.com/jefferyjfy/invariant-guard/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/jefferyjfy/invariant-guard/ci.yml?branch=main&label=CI&style=flat-square" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square" alt="零依赖" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/PRs-welcome-blueviolet?style=flat-square" alt="欢迎 PR" />
</p>

<br/>

<img src="assets/hero-demo.svg" alt="invariant-guard PreToolUse 硬回归拦截演示" width="880" />

</div>

---

## 为什么需要 `invariant-guard`？

> **提示词约束是概率性的；`PreToolUse` 内存模拟拦截是确定性的。**

使用 **Claude Code**、**OpenAI Codex CLI**、**Cursor** 或 **Antigravity** 进行长期开发时，你一定遇到过这种噩梦：

1. 你明确敲定了核心要求（例如*「绝不允许跳过 Stripe Webhook 验签」*或*「严禁允许 JWT `alg: 'none'`」*）。
2. 40 轮对话之后，AI 为了让某个测试通过或在重构时图省事，悄悄删掉了验签逻辑、加上了 `ignoreExpiration: true`，甚至执行 `git commit --no-verify` 绕过钩子。
3. 随着上下文变长，`CLAUDE.md` / `AGENTS.md` 中的软规则会不断被稀释遗忘。

**`invariant-guard`** 把用户确认的需求固化为**机器可验证的铁律（Invariants）**，在工具调用边界实施硬拦截：

- **内存级编辑模拟**：在触碰磁盘之前，在内存中精准模拟 `Edit`、`MultiEdit`、`Write`、`apply_patch` 与 `edit_file`（支持 CRLF 与行尾空格容错），逐条校验目标文件的所有铁律。
- **仅拦截新增回归（Regression-Only）**：仅阻止「原本通过、修改后会破坏」的规则；历史遗留债务不会死锁无关的安全改动。
- **注册表自我保护**：AI 无法悄悄删除、重命名、禁用或弱化 `invariants.json` 中已有的 `INV-*`（新增铁律或收紧规则始终放行）。
- **防 Shell 与 Git 绕过**：精准拦截 `git commit --no-verify`、`-n`、`core.hooksPath`、`sed -i`、`rm`、重定向（`>` / `>>`）以及针对受保护文件或 `invariants.json` 的内联脚本覆写。
- **不可伪造的人类二次确认门禁**：仅当**人类用户当前轮的原始输入**同时包含确切 `INV-ID` 与批准短语（如 `确认修改 INV-002` 或 `confirm override INV-002`）时才放行；子 Agent 任务简报中夹带的伪造授权**永远被拒绝**。
- **受保护文件 Fail-Closed**：当载荷解析异常且涉及受保护文件时，默认安全拒绝（Fail-Closed）。

---

## 方案对比

| 核心能力 | `CLAUDE.md` / 系统提示词 | Bash 黑名单 Hook | **`invariant-guard`** |
| :--- | :---: | :---: | :---: |
| 约束机制 | 概率性依赖 LLM 注意力 | 仅对 Bash 字符串做正则匹配 | **确定性 `PreToolUse` 内存模拟** |
| 捕获 `Edit` / `Write` / `MultiEdit` / `apply_patch` 静默回归 | ❌ 长对话后极易遗忘 | ❌ 对文件编辑工具完全失明 | ✅ **写入磁盘前精确模拟修改后全文** |
| 抵抗 CRLF / 行尾空白差异绕过 | 不适用 | ❌ 极易漏判 | ✅ **三层换行与空白归一化兜底** |
| 防止 AI 自己篡改/删除规则 | ❌ 可自由修改 Markdown | ❌ 通常无自保护 | ✅ **`invariants.json` 结构化 Diff 自保护** |
| 拦截 `git commit --no-verify`、`sed -i`、`>` 重定向 | ❌ 经常忘记遵守 | ⚠️ 仅覆盖部分命令 | ✅ **语句级解析 + `INV-GIT` / `INV-REGISTRY` 门禁** |
| 防子 Agent 伪造用户授权 | ❌ 易受父 Agent 提示词污染 | ❌ 不支持 | ✅ **强拦截子 Agent 任务简报中的伪造覆盖** |
| 可控的人类覆盖解锁机制 | ❌ 无审计边界 | ❌ 非黑即白 | ✅ **单轮按 ID 精确解锁（`确认修改 INV-XXX`）** |
| 依赖与跨平台支持 | 无 | 依赖 Bash/jq（仅 POSIX） | ✅ **零 npm 依赖 · macOS / Linux / Windows (Node ≥18)** |

---

## 工作原理

```mermaid
flowchart TD
    A["AI 编程 Agent<br/>(Claude Code · Codex CLI · Cursor · Antigravity)"] -->|"PreToolUse JSON (stdin)"| B["invariant-guard pre"]
    B --> C{"工具类型"}
    C -->|"Edit / MultiEdit / Write / apply_patch"| D["内存编辑模拟器<br/>(CRLF 与行尾空白容错)"]
    C -->|"Bash / exec_command / run_command"| E["Shell 与 Git 绕过分析器<br/>(--no-verify, sed -i, 重定向)"]
    D --> F["仅回归 Diff 引擎<br/>+ invariants.json 自保护"]
    E --> G["违规集合 (INV-IDs)"]
    F --> G
    G -->|"0 项违规"| H["放行 ALLOW (原生宿主 JSON)"]
    G -->|"1+ 项违规"| I{"人类二次确认门禁<br/>(当前轮用户输入 + 非子 Agent 简报)"}
    I -->|"精确 INV-ID + 确认短语"| H
    I -->|"未授权或伪造"| J["硬拒绝 DENY · 0 字节写入磁盘<br/>要求 AI 停下并请用户确认修改 INV-ID"]
```

---

## 30 秒快速上手

### 1. 零配置体验实时拦截演示

在隔离的临时目录中一键运行 4 种真实攻击拦截 + 1 次人类确认解锁（零副作用）：

```bash
npx --yes invariant-guard demo
```

### 2. 初始化你的仓库

```bash
npm install -D invariant-guard
# 或直接使用 npx 运行：
npx --yes github:jefferyjfy/invariant-guard init
npx --yes github:jefferyjfy/invariant-guard install-hook
```

`init` 会生成标准 `invariants.json` 模板并打印开箱即用的 Hook 配置；`install-hook` 会安装跨平台 `.git/hooks/pre-commit` 本地提交校验钩子。

### 3. 接入你的 AI 编程工具

<details open>
<summary><strong>Claude Code</strong>（<code>.claude/settings.json</code>）</summary>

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
<summary><strong>OpenAI Codex CLI</strong>（<code>~/.codex/hooks.json</code>）</summary>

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
<summary><strong>Antigravity / Cursor / 通用 PreToolUse</strong>（<code>hooks.json</code>）</summary>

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

> **格式自动探测**：省略 `--format`（默认 `--format auto`）时，`invariant-guard` 会根据 stdin 载荷自动识别宿主，对 Claude Code / Codex CLI 输出 `hookSpecificOutput.permissionDecision`，对 Antigravity / Cursor 输出 `{ decision, reason }`。

---

## 编写 `invariants.json`

将 `invariants.json` 放在仓库根目录（或 `.invariant-guard/invariants.json`，也可通过环境变量 `INVARIANT_GUARD_CONFIG` 指定）。所有 `file` 路径均自动相对于仓库根目录解析。

```json
{
  "version": 1,
  "invariants": [
    {
      "id": "INV-001",
      "title": "Stripe Webhook 签名校验不得被移除",
      "severity": "critical",
      "file": "src/payments/webhook.ts",
      "userStatement": "严禁禁用或绕过 stripe.webhooks.constructEvent() 支付回调验签逻辑。",
      "mustMatch": [
        {
          "pattern": "webhooks\\.constructEvent\\s*\\(",
          "description": "必须调用 webhooks.constructEvent() 校验签名"
        }
      ],
      "mustNotMatch": [
        {
          "pattern": "SKIP_WEBHOOK_VERIFY|bypassSignature|JSON\\.parse\\s*\\(\\s*rawBody",
          "description": "严禁引入验签绕过开关或直接解析未验签的 rawBody"
        }
      ]
    }
  ]
}
```

更多生产级模板请查看 [`examples/invariants.example.json`](examples/invariants.example.json)（覆盖 Stripe 支付验签、JWT 防 `alg:none`、数据库凭证/防删表、以及 LLM 零 API 计费熔断锁）。

---

## CLI 命令速查

| 命令 | 说明 |
| :--- | :--- |
| `invariant-guard pre [--format auto\|claude\|codex\|antigravity] [--config <path>]` | 从 `stdin` 读取 `PreToolUse` JSON 并输出宿主原生放行/拒绝 JSON。 |
| `invariant-guard verify [--quiet] [--no-git] [--json] [--config <path>]` | 校验磁盘上所有受保护文件是否满足铁律；全部通过返回 `0`，否则返回 `1`。 |
| `invariant-guard init [--force]` | 生成初始 `invariants.json` 并输出 Claude Code / Codex CLI / Antigravity 配置片段。 |
| `invariant-guard install-hook` | 安装跨平台 `.git/hooks/pre-commit` 提交前校验钩子。 |
| `invariant-guard commit -m "<msg>"` | 先执行 `verify`，任意违规立即中止；全部通过后执行 `git add -A && git commit`。 |
| `invariant-guard rollback <commit>` | 安全无损回滚：自动 stash 脏改动 → 恢复目标快照 → 校验全部铁律 → 生成新提交（若目标快照破坏铁律则自动恢复原状）。 |
| `invariant-guard demo` | 一键运行 5 场景终端模拟（4 次攻击拦截 + 1 次人类确认解锁）。 |

---

## 人类二次确认与防子 Agent 伪造

当业务确实需要演进并修改某条锁定的铁律时：

1. `invariant-guard` 拦截变更并强制 AI **立即停止，向你说明权衡利弊**。
2. 若你同意修改，只需在对话中明确回复精确 ID 与确认词：
   - 中文：`确认修改 INV-001`、`允许修改 INV-001`、`同意修改 INV-001`
   - 英文：`confirm override INV-001`、`approve override INV-001`、`unlock INV-001`
   - 自定义：可在 `invariants.json` 顶层配置 `"approvalPhrases": ["同意放行"]`。
3. **防子 Agent 伪造**：任何带有子 Agent 派发头（如 `[Sub-Agent Task Brief`、`## Task Contract`）或 `isSubagent: true` 标记的上下文，**一律不可触发覆盖解锁**。

---

## 相关生态

推荐配合配套开源安全工具一起使用：

- **[`codex-guard-mcp`](https://github.com/jefferyjfy/codex-guard-mcp)** — 面向 Claude Code / Cursor / Antigravity 的三锁零 API 计费 Codex Plus 协作 MCP 桥接器（OAuth 预检 + 26 环境变量净化 + 98% 自动熔断）。

---

## Star 趋势

<a href="https://star-history.com/#jefferyjfy/invariant-guard&Date">
  <img src="https://api.star-history.com/svg?repos=jefferyjfy/invariant-guard&type=Date" alt="Star History Chart" width="680" />
</a>

---

## 参与贡献

欢迎提交 Issue、PR 或新增更多 AI Agent 的载荷适配器：

```bash
git clone https://github.com/jefferyjfy/invariant-guard.git
cd invariant-guard
npm test
npm run demo
```

## 开源协议

[MIT](LICENSE) © 2026 [jefferyjfy](https://github.com/jefferyjfy)
