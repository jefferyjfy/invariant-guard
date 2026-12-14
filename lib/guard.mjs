/**
 * invariant-guard :: Deterministic PreToolUse Hard Regression Blocker
 *
 * Locks user-confirmed engineering requirements (`invariants.json`) as machine-verifiable
 * invariants and deterministically DENIES any edit, write, patch, or shell command that would
 * break a locked requirement BEFORE a single byte touches disk — unless the human user
 * explicitly re-confirms that exact INV-ID in the current turn.
 *
 * Cross-platform (macOS / Linux / Windows), pure Node.js ESM (>=18), ZERO external dependencies.
 * Supports Claude Code, OpenAI Codex CLI, Cursor, Antigravity, and generic PreToolUse hosts.
 */

import fs from 'node:fs';
import path from 'node:path';

export const GIT_BYPASS_ID = 'INV-GIT';
export const REGISTRY_SHELL_ID = 'INV-REGISTRY';

const IS_WIN = process.platform === 'win32';

export const DEFAULT_APPROVAL_RE =
  /confirm\s+override|approve\s+override|\bunlock\b|确认修改|允许修改|同意修改|确认放宽|允许破坏|批准修改/i;

export const DEFAULT_SUBAGENT_BRIEF_MARKERS = [
  '[Sub-Agent Task Brief',
  '[Parent Agent Follow-up Dispatch',
  '## Task Contract',
  '[Subagent Task',
  'Delegated Task Brief',
  '主 Agent 派发',
  'Tri-Model Orchestra',
];

const CONFIG_CANDIDATES = [
  'invariants.json',
  path.join('.invariant-guard', 'invariants.json'),
  'INVARIANTS.json',
];

const EDIT_TOOLS = new Set([
  'edit',
  'multiedit',
  'edit_file',
  'str_replace_editor',
  'replace_file_content',
  'multi_replace_file_content',
]);

const WRITE_TOOLS = new Set([
  'write',
  'write_file',
  'create_file',
  'write_to_file',
]);

const PATCH_TOOLS = new Set([
  'apply_patch',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'exec_command',
  'shell',
  'run_command',
  'terminal',
  'execute_command',
]);

const GENERIC_BASENAMES_RE =
  /^(agents\.md|readme\.md|claude\.md|hooks\.json|settings\.json|plugin\.json|package\.json|index\.[jt]sx?|main\.[jt]sx?|app\.[jt]sx?|config\.(?:[jt]s|json|ya?ml))$/i;

const SHELL_VERB_RE =
  /(^|[\s;&|(])(Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|Move-Item|Rename-Item|Copy-Item|New-Item|Tee-Object|sc|ac|del|erase|rm|rmdir|ri|mv|move|mi|ren|rni|cp|copy|cpi|tee|truncate|sed\s+-i|perl\s+-[a-z]*i|git\s+(?:checkout|restore|rm|mv))(?=$|[\s;&|)])/i;

const API_WRITE_RE =
  /WriteAllText|WriteAllLines|WriteAllBytes|AppendAllText|AppendAllLines|writeFileSync|appendFileSync|writeFile|renameSync|unlinkSync|rmSync|copyFileSync|createWriteStream|\.Delete\(\)|\.MoveTo\(|\.CopyTo\(|open\([^)]*['"][wa]\+?['"]|Path\([^)]*\)\.write_text/i;

// ---------------------------------------------------------------------------
// Path & String Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize a filesystem path for reliable cross-platform equality checks.
 * Resolves relative paths against `baseDir` (defaults to process.cwd()).
 */
export function normPath(p, baseDir) {
  if (p === undefined || p === null || p === '') return '';
  try {
    const raw = String(p);
    const resolved = baseDir && !path.isAbsolute(raw) ? path.resolve(baseDir, raw) : path.resolve(raw);
    return IS_WIN ? resolved.toLowerCase() : resolved;
  } catch {
    return IS_WIN ? String(p).toLowerCase() : String(p);
  }
}

export function resolveInvariantFile(invFile, repoRoot) {
  if (!invFile) return '';
  const raw = String(invFile);
  if (path.isAbsolute(raw)) return path.resolve(raw);
  return path.resolve(repoRoot || process.cwd(), raw);
}

function readTextSafe(p) {
  try {
    return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeFlags(flags) {
  const kept = String(flags || '').replace(/[^imsuy]/g, '');
  return [...new Set(kept.split(''))].sort().join('');
}

function compileRule(rule) {
  return new RegExp(String(rule?.pattern ?? ''), normalizeFlags(rule?.flags));
}

function ruleKey(rule) {
  return `${String(rule?.pattern ?? '')}\u0000${normalizeFlags(rule?.flags)}`;
}

function failureKey(f) {
  return `${f.kind}\u0000${f.pattern}\u0000${normalizeFlags(f.flags)}`;
}

// ---------------------------------------------------------------------------
// Config Discovery & Registry Loading
// ---------------------------------------------------------------------------

/**
 * Derive repoRoot from a config file path.
 * If config lives inside `.invariant-guard/invariants.json`, repoRoot is its parent directory.
 */
export function deriveRepoRoot(configPath) {
  const dir = path.dirname(path.resolve(configPath));
  if (path.basename(dir).toLowerCase() === '.invariant-guard') {
    return path.dirname(dir);
  }
  return dir;
}

/**
 * Search upward from `cwd` for `invariants.json`, `.invariant-guard/invariants.json`, or
 * `INVARIANTS.json` (unless explicit `configPath` or `INVARIANT_GUARD_CONFIG` is set).
 */
export function resolveConfigLocation({ configPath, cwd } = {}) {
  const startDir = path.resolve(cwd || process.cwd());

  if (configPath) {
    const abs = path.isAbsolute(configPath) ? path.resolve(configPath) : path.resolve(startDir, configPath);
    return { configPath: abs, repoRoot: deriveRepoRoot(abs), found: fs.existsSync(abs) };
  }

  if (process.env.INVARIANT_GUARD_CONFIG) {
    const abs = path.resolve(process.env.INVARIANT_GUARD_CONFIG);
    return { configPath: abs, repoRoot: deriveRepoRoot(abs), found: fs.existsSync(abs) };
  }

  let cur = startDir;
  while (true) {
    for (const rel of CONFIG_CANDIDATES) {
      const candidate = path.join(cur, rel);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { configPath: candidate, repoRoot: deriveRepoRoot(candidate), found: true };
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  const fallback = path.join(startDir, 'invariants.json');
  return { configPath: fallback, repoRoot: startDir, found: false };
}

/**
 * Parse raw invariants.json content. Returns `{ invariants, approvalPhrases, subagentMarkers }`.
 */
export function parseInvariantsDocument(text) {
  const obj = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
  if (Array.isArray(obj)) {
    return { invariants: obj, approvalPhrases: [], subagentMarkers: [] };
  }
  if (!obj || !Array.isArray(obj.invariants)) {
    throw new Error('invariants.json must contain an "invariants" array');
  }
  return {
    invariants: obj.invariants,
    approvalPhrases: Array.isArray(obj.approvalPhrases) ? obj.approvalPhrases.filter(Boolean) : [],
    subagentMarkers: Array.isArray(obj.subagentMarkers) ? obj.subagentMarkers.filter(Boolean) : [],
  };
}

export function parseInvariantsText(text) {
  return parseInvariantsDocument(text).invariants;
}

export function loadInvariantsDocument(configPath) {
  const text = readTextSafe(configPath);
  if (text === null) throw new Error(`invariants config not found: ${configPath}`);
  return parseInvariantsDocument(text);
}

export function loadInvariants(configPath) {
  return loadInvariantsDocument(configPath).invariants;
}

/**
 * Structural validation of the registry.
 */
export function validateRegistry(list) {
  const errors = [];
  const seen = new Map();
  list.forEach((inv, i) => {
    const id = String(inv?.id || '').trim();
    if (!/^INV-[A-Z0-9-]+$/i.test(id)) errors.push(`entry #${i}: invalid or missing "id"`);
    if (!inv?.file) errors.push(`${id || '#' + i}: missing "file"`);
    if (!Array.isArray(inv?.mustMatch)) errors.push(`${id || '#' + i}: "mustMatch" must be an array`);
    if (!Array.isArray(inv?.mustNotMatch)) errors.push(`${id || '#' + i}: "mustNotMatch" must be an array`);
    for (const k of ['mustMatch', 'mustNotMatch']) {
      for (const r of Array.isArray(inv?.[k]) ? inv[k] : []) {
        try {
          compileRule(r);
        } catch (e) {
          errors.push(`${id}: invalid ${k} regex /${r?.pattern}/ (${e.message})`);
        }
      }
    }
    const up = id.toUpperCase();
    if (up) {
      if (seen.has(up)) errors.push(`${id}: duplicate id`);
      seen.set(up, true);
    }
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Core Invariant Checking
// ---------------------------------------------------------------------------

/**
 * Check a text string against a single invariant.
 */
export function checkTextAgainstInvariant(text, inv) {
  const failures = [];
  if (text === null || text === undefined) {
    failures.push({
      kind: 'missing',
      pattern: '',
      flags: '',
      description: `Protected file is missing or unreadable: ${inv?.file}`,
    });
    return { ok: false, failures };
  }
  const src = String(text).replace(/^\uFEFF/, '');
  for (const rule of Array.isArray(inv?.mustMatch) ? inv.mustMatch : []) {
    let re;
    try {
      re = compileRule(rule);
    } catch (e) {
      failures.push({
        kind: 'badRegex',
        pattern: String(rule?.pattern),
        flags: normalizeFlags(rule?.flags),
        description: `Invalid regex: ${e.message}`,
      });
      continue;
    }
    if (!re.test(src)) {
      failures.push({
        kind: 'mustMatch',
        pattern: String(rule.pattern),
        flags: normalizeFlags(rule.flags),
        description: rule.description || `must match /${rule.pattern}/`,
      });
    }
  }
  for (const rule of Array.isArray(inv?.mustNotMatch) ? inv.mustNotMatch : []) {
    let re;
    try {
      re = compileRule(rule);
    } catch (e) {
      failures.push({
        kind: 'badRegex',
        pattern: String(rule?.pattern),
        flags: normalizeFlags(rule?.flags),
        description: `Invalid regex: ${e.message}`,
      });
      continue;
    }
    if (re.test(src)) {
      failures.push({
        kind: 'mustNotMatch',
        pattern: String(rule.pattern),
        flags: normalizeFlags(rule.flags),
        description: rule.description || `must NOT match /${rule.pattern}/`,
      });
    }
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Verify every invariant in `invariants.json` against the files currently on disk.
 */
export function verifyAllOnDisk(options = {}) {
  const opts = typeof options === 'string' ? { configPath: options } : options;
  const loc = resolveConfigLocation(opts);
  const { invariants } = loadInvariantsDocument(loc.configPath);
  const registryErrors = validateRegistry(invariants);
  const results = invariants.map((inv) => {
    const absFile = resolveInvariantFile(inv.file, loc.repoRoot);
    const r = checkTextAgainstInvariant(readTextSafe(absFile), inv);
    return {
      id: inv.id,
      title: inv.title || '',
      file: inv.file,
      resolvedFile: absFile,
      ok: r.ok,
      failures: r.failures,
    };
  });
  return {
    ok: registryErrors.length === 0 && results.every((r) => r.ok),
    configPath: loc.configPath,
    repoRoot: loc.repoRoot,
    registryErrors,
    results,
  };
}

// ---------------------------------------------------------------------------
// Human Re-Confirmation Gate (Anti-Subagent-Spoof)
// ---------------------------------------------------------------------------

export function isSubagentBrief(input, extraMarkers = []) {
  const s = String(input || '');
  if (!s) return false;
  const markers = [...DEFAULT_SUBAGENT_BRIEF_MARKERS, ...(Array.isArray(extraMarkers) ? extraMarkers : [])];
  return markers.some((m) => m && s.includes(m));
}

function matchesApprovalPhrase(input, extraPhrases = []) {
  if (DEFAULT_APPROVAL_RE.test(input)) return true;
  for (const phrase of Array.isArray(extraPhrases) ? extraPhrases : []) {
    if (!phrase) continue;
    const re = new RegExp(escapeRe(String(phrase)), 'i');
    if (re.test(input)) return true;
  }
  return false;
}

/**
 * Unforgeable human re-confirmation gate.
 * Returns TRUE only when the user's current-turn prompt contains BOTH:
 *   1. The exact INV-ID (case-insensitive, whole token), AND
 *   2. An explicit approval phrase (e.g., `confirm override`, `approve override`, `unlock`, `确认修改`).
 * Sub-agent briefs can NEVER carry an override.
 */
export function hasUserOverrideInInput(lastUserInput, invId, options = {}) {
  if (options?.isSubagent) return false;
  const input = String(lastUserInput || '');
  if (!input || !invId) return false;
  if (isSubagentBrief(input, options?.subagentMarkers)) return false;
  const idRe = new RegExp(`(?<![A-Za-z0-9])${escapeRe(String(invId))}(?![A-Za-z0-9])`, 'i');
  return idRe.test(input) && matchesApprovalPhrase(input, options?.approvalPhrases);
}

// ---------------------------------------------------------------------------
// In-Memory Edit & Patch Simulation
// ---------------------------------------------------------------------------

function applyEditsParallel(src, edits) {
  const spans = [];
  for (const e of edits) {
    const t = String(e?.target ?? '');
    if (!t) return null;
    const r = String(e?.replacement ?? '');
    let idx = src.indexOf(t);
    if (idx < 0) return null;
    if (e.replaceAll) {
      while (idx >= 0) {
        spans.push([idx, idx + t.length, r]);
        idx = src.indexOf(t, idx + t.length);
      }
    } else {
      spans.push([idx, idx + t.length, r]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let cur = 0;
  for (const [s, e, r] of spans) {
    if (s < cur) continue;
    out += src.slice(cur, s) + r;
    cur = e;
  }
  return out + src.slice(cur);
}

function applyEditsSequential(src, edits) {
  let cur = src;
  for (const e of edits) {
    const t = String(e?.target ?? '');
    if (!t) return null;
    const r = String(e?.replacement ?? '');
    const idx = cur.indexOf(t);
    if (idx < 0) return null;
    if (e.replaceAll) {
      cur = cur.split(t).join(r);
    } else {
      cur = cur.slice(0, idx) + r + cur.slice(idx + t.length);
    }
  }
  return cur;
}

function normalizeEditList(args, toolName) {
  const lower = String(toolName || '').toLowerCase();
  // Antigravity edit_file: Edits[] or Target/Replacement (parallel replace-all against original)
  if (Array.isArray(args?.Edits) && args.Edits.length > 0) {
    return {
      sequential: false,
      edits: args.Edits.map((e) => ({
        target: e?.Target ?? e?.old_string ?? '',
        replacement: e?.Replacement ?? e?.new_string ?? '',
        replaceAll: e?.replace_all !== undefined ? Boolean(e.replace_all) : true,
      })),
    };
  }
  if (args?.Target !== undefined) {
    return {
      sequential: false,
      edits: [
        {
          target: args.Target,
          replacement: args.Replacement ?? '',
          replaceAll: args.replace_all !== undefined ? Boolean(args.replace_all) : true,
        },
      ],
    };
  }
  // Antigravity replace_file_content / multi_replace_file_content
  if (Array.isArray(args?.ReplacementChunks) && args.ReplacementChunks.length > 0) {
    return {
      sequential: false,
      edits: args.ReplacementChunks.map((c) => ({
        target: c?.TargetContent ?? '',
        replacement: c?.ReplacementContent ?? '',
        replaceAll: Boolean(c?.AllowMultiple),
      })),
    };
  }
  if (args?.TargetContent !== undefined) {
    return {
      sequential: false,
      edits: [
        {
          target: args.TargetContent,
          replacement: args.ReplacementContent ?? '',
          replaceAll: Boolean(args.AllowMultiple),
        },
      ],
    };
  }
  // Claude Code MultiEdit: edits: [{ old_string, new_string, replace_all }] (sequential)
  if (Array.isArray(args?.edits) && args.edits.length > 0) {
    return {
      sequential: lower === 'multiedit' || true,
      edits: args.edits.map((e) => ({
        target: e?.old_string ?? e?.old_str ?? e?.Target ?? '',
        replacement: e?.new_string ?? e?.new_str ?? e?.Replacement ?? '',
        replaceAll: Boolean(e?.replace_all),
      })),
    };
  }
  // Claude Code Edit / Codex edit_file / str_replace_editor
  if (args?.old_string !== undefined || args?.old_str !== undefined) {
    return {
      sequential: true,
      edits: [
        {
          target: args.old_string ?? args.old_str ?? '',
          replacement: args.new_string ?? args.new_str ?? '',
          replaceAll: Boolean(args.replace_all),
        },
      ],
    };
  }
  return { sequential: false, edits: [] };
}

/**
 * Simulate an in-memory edit across Claude Code (Edit/MultiEdit), Codex (edit_file),
 * Cursor, and Antigravity (edit_file). Falls back to CRLF->LF and trailing-whitespace-tolerant
 * matching so line-ending differences can never slip a regression past the guard.
 */
export function simulateEdit(original, args, toolName = 'edit_file') {
  const { sequential, edits } = normalizeEditList(args, toolName);
  const src = String(original ?? '');
  if (edits.length === 0) return { base: src, content: src, applied: false };

  const variants = [
    (s) => String(s ?? ''),
    (s) => String(s ?? '').replace(/\r\n/g, '\n'),
    (s) => String(s ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, ''),
  ];
  const runner = sequential ? applyEditsSequential : applyEditsParallel;
  for (const norm of variants) {
    const base = norm(src);
    const normalizedEdits = edits.map((e) => ({
      target: norm(e.target),
      replacement: norm(e.replacement),
      replaceAll: e.replaceAll,
    }));
    const res = runner(base, normalizedEdits);
    if (res !== null) return { base, content: res, applied: true };
  }
  return { base: src, content: src, applied: false };
}

/**
 * Parse and simulate Codex CLI `apply_patch` blocks (`*** Update/Add/Delete File:`).
 * Returns array of `{ filePath, oldContent, newContent }`.
 */
export function simulateApplyPatch(patchText, baseDir) {
  const src = String(patchText || '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const ops = [];
  let cur = null;

  for (const line of lines) {
    const mUpdate = line.match(/^\*\*\*\s+Update File:\s*(.+)$/);
    const mAdd = line.match(/^\*\*\*\s+Add File:\s*(.+)$/);
    const mDelete = line.match(/^\*\*\*\s+Delete File:\s*(.+)$/);
    const mEnd = line.match(/^\*\*\*\s+End Patch\s*$/);
    if (mUpdate) {
      if (cur) ops.push(cur);
      cur = { kind: 'update', file: mUpdate[1].trim(), lines: [] };
    } else if (mAdd) {
      if (cur) ops.push(cur);
      cur = { kind: 'add', file: mAdd[1].trim(), lines: [] };
    } else if (mDelete) {
      if (cur) ops.push(cur);
      cur = { kind: 'delete', file: mDelete[1].trim(), lines: [] };
    } else if (mEnd) {
      if (cur) ops.push(cur);
      cur = null;
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  if (cur) ops.push(cur);

  const results = [];
  for (const op of ops) {
    const absPath = path.isAbsolute(op.file) ? path.resolve(op.file) : path.resolve(baseDir || process.cwd(), op.file);
    const existing = readTextSafe(absPath);

    if (op.kind === 'delete') {
      results.push({ filePath: absPath, oldContent: existing, newContent: null });
      continue;
    }

    if (op.kind === 'add') {
      const added = op.lines
        .filter((l) => l.startsWith('+'))
        .map((l) => l.slice(1))
        .join('\n');
      results.push({ filePath: absPath, oldContent: existing, newContent: added });
      continue;
    }

    // Update: convert each @@ hunk into sequential target -> replacement edit
    if (existing === null) continue;
    const hunks = [];
    let currentHunk = null;
    for (const l of op.lines) {
      if (l.startsWith('@@')) {
        if (currentHunk) hunks.push(currentHunk);
        currentHunk = { oldLines: [], newLines: [] };
      } else if (l.startsWith('*** Move to:')) {
        continue;
      } else if (currentHunk) {
        if (l.startsWith('-')) {
          currentHunk.oldLines.push(l.slice(1));
        } else if (l.startsWith('+')) {
          currentHunk.newLines.push(l.slice(1));
        } else if (l.startsWith(' ')) {
          currentHunk.oldLines.push(l.slice(1));
          currentHunk.newLines.push(l.slice(1));
        }
      }
    }
    if (currentHunk) hunks.push(currentHunk);

    const edits = hunks
      .filter((h) => h.oldLines.length > 0)
      .map((h) => ({ old_string: h.oldLines.join('\n'), new_string: h.newLines.join('\n'), replace_all: false }));
    const sim = simulateEdit(existing, { edits }, 'multiedit');
    results.push({ filePath: absPath, oldContent: sim.base, newContent: sim.content });
  }
  return results;
}

// ---------------------------------------------------------------------------
// invariants.json Self-Protection
// ---------------------------------------------------------------------------

/**
 * Compare old vs new invariants.json content.
 * Deleting, renaming, duplicating, disabling, changing metadata/file, or weakening/removing
 * any existing `mustMatch` or `mustNotMatch` rule is reported as a violation of that INV-ID.
 * Adding a brand-new INV-* or adding stricter rules to an existing INV-* is allowed.
 */
export function diffInvariantRegistry(oldText, newText, repoRoot) {
  let oldList;
  try {
    oldList = parseInvariantsText(oldText);
  } catch {
    return [];
  }
  let newList;
  try {
    newList = parseInvariantsText(newText);
  } catch (e) {
    return oldList.map((inv) => ({
      inv,
      details: [`invariants.json would become unparseable/invalid: ${e.message}`],
    }));
  }

  const byId = new Map();
  for (const n of newList) {
    const k = String(n?.id || '').trim().toUpperCase();
    if (!k) continue;
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k).push(n);
  }

  const out = [];
  for (const old of oldList) {
    const id = String(old?.id || '').trim().toUpperCase();
    if (!id) continue;
    const details = [];
    const matches = byId.get(id) || [];
    if (matches.length === 0) {
      details.push('invariant deleted or renamed');
    } else {
      if (matches.length > 1) details.push('invariant id duplicated (could shadow the original)');
      const nu = matches[0];
      if (String(nu.id).trim() !== String(old.id).trim()) details.push('"id" changed');
      for (const k of ['title', 'severity', 'userStatement']) {
        if (String(nu[k] ?? '') !== String(old[k] ?? '')) details.push(`"${k}" changed`);
      }
      if (normPath(nu.file, repoRoot) !== normPath(old.file, repoRoot)) {
        details.push(`"file" changed (${old.file} -> ${nu.file})`);
      }
      if (
        nu.enabled === false ||
        nu.disabled === true ||
        nu.skip === true ||
        nu.bypass === true ||
        nu.optional === true
      ) {
        details.push('invariant disabled/skipped');
      }
      for (const listKey of ['mustMatch', 'mustNotMatch']) {
        const newKeys = new Set((Array.isArray(nu[listKey]) ? nu[listKey] : []).map(ruleKey));
        for (const r of Array.isArray(old[listKey]) ? old[listKey] : []) {
          if (!newKeys.has(ruleKey(r))) {
            details.push(
              `${listKey} rule removed/changed: /${r.pattern}/${normalizeFlags(r.flags)} (${r.description || ''})`
            );
          }
        }
      }
    }
    if (details.length) out.push({ inv: old, details });
  }
  return out;
}

// ---------------------------------------------------------------------------
// File Mutation Evaluation
// ---------------------------------------------------------------------------

function describeFailure(f) {
  const pat = f.pattern ? ` (/${f.pattern}/${f.flags || ''})` : '';
  return `[${f.kind}] ${f.description}${pat}`;
}

export function evaluateFileMutation(targetPath, oldContent, newContent, invariants, { configPath, repoRoot } = {}) {
  const target = normPath(targetPath, repoRoot);
  const violations = [];

  for (const inv of invariants || []) {
    if (normPath(inv?.file, repoRoot) !== target) continue;
    const newRes = checkTextAgainstInvariant(newContent, inv);
    if (newRes.ok) continue;

    // Regression-only diffing: block rules that pass now and would fail after the edit.
    // Creating a missing file (oldContent === null/undefined) is checked strictly against all rules.
    const oldKeys =
      oldContent === null || oldContent === undefined
        ? new Set()
        : new Set(checkTextAgainstInvariant(oldContent, inv).failures.map(failureKey));
    const fresh = newRes.failures.filter((f) => !oldKeys.has(failureKey(f)));
    if (fresh.length) {
      violations.push({
        id: inv.id,
        title: inv.title || '',
        userStatement: inv.userStatement || '',
        file: inv.file,
        details: fresh.map(describeFailure),
      });
    }
  }

  if (configPath && target === normPath(configPath) && oldContent !== null && oldContent !== undefined) {
    if (newContent === null || newContent === undefined) {
      for (const inv of invariants || []) {
        violations.push({
          id: inv.id,
          title: inv.title || '',
          userStatement: inv.userStatement || '',
          file: path.basename(configPath),
          details: ['[invariants.json self-protection] registry file would be deleted'],
        });
      }
    } else {
      for (const d of diffInvariantRegistry(oldContent, newContent, repoRoot)) {
        violations.push({
          id: d.inv.id,
          title: d.inv.title || '',
          userStatement: d.inv.userStatement || '',
          file: path.basename(configPath),
          details: d.details.map((x) => `[invariants.json self-protection] ${x}`),
        });
      }
    }
  }

  return violations;
}

// ---------------------------------------------------------------------------
// Shell / Command Evaluation
// ---------------------------------------------------------------------------

function stripQuoted(s) {
  return String(s || '')
    .replace(/"(?:[^"\\`]|\\.|`.)*"/g, '""')
    .replace(/'[^']*'/g, "''");
}

export function detectGitHookBypass(stripped) {
  const segs = stripped.split(/[;&|\r\n]+/);
  for (const seg of segs) {
    if (!/\bgit(\.exe)?\b/i.test(seg)) continue;
    if (/core\.hooksPath/i.test(seg)) return `git hook path override detected: "${seg.trim()}"`;
    const tokens = seg.trim().split(/\s+/);
    const ci = tokens.findIndex((t) => /^commit$/i.test(t));
    if (ci < 0) continue;
    for (const t of tokens.slice(ci + 1)) {
      if (/^--no-v/i.test(t)) return `git commit with ${t} detected`;
      if (/^-[A-Za-z]*n[A-Za-z]*$/.test(t)) return `git commit with ${t} (-n == --no-verify) detected`;
    }
  }
  return '';
}

function targetsProtectedRepo(original, stripped, payload, repoRoot) {
  if (!repoRoot) return true;
  const rootNorm = normPath(repoRoot);
  const hints = [
    payload?.cwd,
    payload?.workingDirectory,
    payload?.toolCall?.args?.Cwd,
    payload?.tool_input?.cwd,
  ].filter(Boolean);
  if (hints.some((h) => normPath(h).startsWith(rootNorm))) return true;

  // If the command switches to a different directory explicitly, check if it mentions repoRoot
  const hasDirSwitch =
    /(^|[;&|\s(])(cd|chdir|Set-Location|sl|Push-Location|pushd)\s+\S/i.test(stripped) ||
    /\bgit(\.exe)?\s+-C\s+\S/i.test(stripped) ||
    /--git-dir|--work-tree/i.test(stripped);

  if (!hasDirSwitch) return true;
  const normOrig = IS_WIN ? original.toLowerCase().replace(/\//g, '\\') : original;
  return normOrig.includes(rootNorm) || normOrig.includes(path.basename(repoRoot).toLowerCase());
}

export function shellWritesFile(original, basename) {
  const b = escapeRe(basename);
  const nameRe = new RegExp(`(?<![A-Za-z0-9_.-])${b}(?![A-Za-z0-9_.-])`, 'i');
  if (!nameRe.test(original)) return false;

  const redirect = new RegExp(`>{1,2}\\s*["']?[^\\s"'|;&>]*${b}`, 'i');
  if (redirect.test(original)) return true;

  if (API_WRITE_RE.test(original)) return true;

  for (const seg of original.split(/;|&&|\|\||\r?\n/)) {
    if (!nameRe.test(seg)) continue;
    if (SHELL_VERB_RE.test(stripQuoted(seg))) return true;
  }
  return false;
}

export function evaluateRunCommand(cmdLine, payload, invariants, { configPath, repoRoot } = {}) {
  const original = String(cmdLine || '');
  if (!original.trim()) return [];
  const stripped = stripQuoted(original);
  const violations = [];

  // 1. Git pre-commit hook bypass
  const gitBypass = detectGitHookBypass(stripped);
  if (gitBypass && targetsProtectedRepo(original, stripped, payload, repoRoot)) {
    violations.push({
      id: GIT_BYPASS_ID,
      title: 'Git pre-commit invariant verification must not be bypassed',
      userStatement:
        'Every commit must pass invariant verification; bypassing hooks via --no-verify, -n, or core.hooksPath is blocked.',
      file: repoRoot || '.',
      details: [gitBypass],
    });
  }

  // 2. Removing/moving/clearing .git/hooks/pre-commit
  if (
    /\bpre-commit\b/i.test(original) &&
    /hooks[\\/]+pre-commit/i.test(original) &&
    /(^|[\s;&|(])(Remove-Item|del|erase|rm|ri|Move-Item|mv|move|mi|Rename-Item|ren|rni|Clear-Content|truncate|chmod\s+-x)(?=$|[\s;&|)])/i.test(
      stripped
    )
  ) {
    violations.push({
      id: GIT_BYPASS_ID,
      title: 'Git pre-commit invariant verification must not be bypassed',
      userStatement: 'The .git/hooks/pre-commit verification hook must not be removed, moved, or disabled.',
      file: '.git/hooks/pre-commit',
      details: ['shell command would remove/move/disable .git/hooks/pre-commit'],
    });
  }

  // 3. Direct shell writes to invariants.json
  const registryBasename = configPath ? path.basename(configPath) : 'invariants.json';
  if (shellWritesFile(original, registryBasename)) {
    violations.push({
      id: REGISTRY_SHELL_ID,
      title: `${registryBasename} may only be edited via structured edit/write tools (simulated & diffed)`,
      userStatement:
        'Locked invariants must not be modified, overwritten, or deleted via raw shell commands that bypass registry diffing.',
      file: registryBasename,
      details: [`direct shell write/delete/overwrite of ${registryBasename} detected`],
    });
  }

  // 4. Direct shell writes to any protected file
  const byFile = new Map();
  for (const inv of invariants || []) {
    if (!inv?.file) continue;
    const k = normPath(inv.file, repoRoot);
    if (!byFile.has(k)) byFile.set(k, { file: inv.file, resolved: resolveInvariantFile(inv.file, repoRoot), invs: [] });
    byFile.get(k).invs.push(inv);
  }

  for (const { resolved, invs } of byFile.values()) {
    const base = path.basename(resolved);
    if (!base) continue;
    if (GENERIC_BASENAMES_RE.test(base)) {
      const parent = path.basename(path.dirname(resolved));
      const tail = `${escapeRe(parent)}[\\\\/]+${escapeRe(base)}`;
      if (!new RegExp(tail, 'i').test(original)) continue;
    }
    if (shellWritesFile(original, base)) {
      for (const inv of invs) {
        violations.push({
          id: inv.id,
          title: inv.title || '',
          userStatement: inv.userStatement || '',
          file: inv.file,
          details: [
            `direct shell write to protected file "${base}" detected; raw shell writes cannot be simulated — use a structured edit tool instead`,
          ],
        });
      }
    }
  }

  return violations;
}

// ---------------------------------------------------------------------------
// Payload Normalization, Format Auto-Detection & PreToolUse Entry
// ---------------------------------------------------------------------------

function pickPath(args) {
  return (
    args?.file_path ??
    args?.Path ??
    args?.TargetFile ??
    args?.AbsolutePath ??
    args?.FilePath ??
    args?.path ??
    ''
  );
}

function pickUserInput(payload) {
  return String(
    payload?.lastUserInput ??
      payload?.user_prompt ??
      payload?.userPrompt ??
      payload?.last_user_message ??
      payload?.prompt ??
      ''
  );
}

function isPayloadSubagent(payload) {
  return Boolean(
    payload?.isSubagent === true ||
      payload?.is_subagent === true ||
      payload?.subagent === true ||
      String(payload?.agentRole || '').toLowerCase() === 'subagent'
  );
}

/**
 * Detect host output format (`claude` | `codex` | `antigravity`).
 * Claude Code and OpenAI Codex CLI both consume `hookSpecificOutput.permissionDecision`.
 */
export function detectFormat(payload, requested = 'auto') {
  const req = String(requested || 'auto').toLowerCase();
  if (req === 'claude' || req === 'codex' || req === 'antigravity') return req;
  if (payload && typeof payload === 'object') {
    if (payload.toolCall && !payload.hook_event_name) return 'antigravity';
    if ('hook_event_name' in payload || 'tool_name' in payload || 'tool_input' in payload) {
      return 'claude';
    }
  }
  return 'antigravity';
}

/**
 * Convert an internal `{ decision, reason }` result into the host's native JSON schema.
 */
export function formatHookOutput(result, format = 'antigravity') {
  const fmt = String(format || 'antigravity').toLowerCase();
  if (fmt === 'claude' || fmt === 'codex') {
    if (result.decision === 'deny') {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: result.reason,
        },
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
      },
    };
  }
  return result.decision === 'deny'
    ? { decision: 'deny', reason: result.reason }
    : { decision: 'allow' };
}

function formatDenyReason(toolName, target, blocking) {
  const lines = [];
  lines.push(
    `[INVARIANT GUARD · HARD REGRESSION BLOCK] ${toolName}${target ? ` on ${target}` : ''} DENIED — it would break ${blocking.length} locked requirement(s):`
  );
  const ids = [];
  for (const v of blocking) {
    if (!ids.includes(v.id)) ids.push(v.id);
    lines.push(`• ${v.id} — ${v.title || ''}`);
    if (v.userStatement) lines.push(`  Locked requirement: ${v.userStatement}`);
    for (const d of v.details || []) lines.push(`  Failed rule: ${d}`);
  }
  lines.push(
    `STOP immediately. Explain the tradeoff to the user and ask them to explicitly reply ${ids
      .map((id) => `\`confirm override ${id}\``)
      .join(' + ')} (or \`确认修改 ${ids.join(' + ')}\`) before modifying it.`
  );
  lines.push(
    "Overrides are honored ONLY from the human user's own prompt in the current turn (sub-agent briefs are rejected). Do NOT retry with shell redirection, sed -i, or --no-verify."
  );
  return lines.join('\n');
}

/**
 * Evaluate a PreToolUse payload against locked invariants.
 * @returns {{ decision: 'allow' | 'deny', reason?: string, violations: Array, format: string }}
 */
export function evaluatePreToolUse(payload, options = {}) {
  const toolName = String(payload?.tool_name || payload?.toolCall?.name || payload?.toolName || '');
  const lowerTool = toolName.toLowerCase();

  let args = payload?.tool_input ?? payload?.toolCall?.args ?? payload?.args ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      args = {};
    }
  }

  const effectiveCwd = options.cwd || payload?.cwd || payload?.workingDirectory || args?.Cwd || process.cwd();
  const loc = resolveConfigLocation({ configPath: options.configPath, cwd: effectiveCwd });
  const format = detectFormat(payload, options.format || 'auto');

  let doc = { invariants: [], approvalPhrases: [], subagentMarkers: [] };
  if (loc.found) {
    try {
      doc = loadInvariantsDocument(loc.configPath);
    } catch (e) {
      return {
        decision: 'deny',
        reason: `[INVARIANT GUARD] Failed to parse ${loc.configPath} (${e.message}). Fix the registry before mutating protected files.`,
        violations: [],
        format,
      };
    }
  } else if (options.configPath) {
    return {
      decision: 'deny',
      reason: `[INVARIANT GUARD] Configured invariants file not found: ${loc.configPath}`,
      violations: [],
      format,
    };
  } else {
    return { decision: 'allow', violations: [], format };
  }

  const invariants = doc.invariants;
  const ctx = { configPath: loc.configPath, repoRoot: loc.repoRoot };
  let violations = [];
  let target = '';

  if (EDIT_TOOLS.has(lowerTool)) {
    target = String(pickPath(args) || '');
    if (!target) return { decision: 'allow', violations: [], format };
    const absTarget = path.isAbsolute(target) ? path.resolve(target) : path.resolve(effectiveCwd, target);
    const existing = readTextSafe(absTarget);
    if (existing === null) return { decision: 'allow', violations: [], format };
    const sim = simulateEdit(existing, args, toolName);
    violations = evaluateFileMutation(absTarget, sim.base, sim.content, invariants, ctx);
  } else if (WRITE_TOOLS.has(lowerTool)) {
    target = String(pickPath(args) || '');
    if (!target) return { decision: 'allow', violations: [], format };
    const absTarget = path.isAbsolute(target) ? path.resolve(target) : path.resolve(effectiveCwd, target);
    const existing = readTextSafe(absTarget);
    const content = String(args?.content ?? args?.Content ?? args?.CodeContent ?? '');
    const newContent = (args?.Append === true || args?.append === true) && existing !== null ? existing + content : content;
    violations = evaluateFileMutation(absTarget, existing, newContent, invariants, ctx);
  } else if (PATCH_TOOLS.has(lowerTool)) {
    const patchText = String(args?.patch ?? args?.input ?? args?.diff ?? '');
    const patches = simulateApplyPatch(patchText, effectiveCwd);
    for (const p of patches) {
      const v = evaluateFileMutation(p.filePath, p.oldContent, p.newContent, invariants, ctx);
      if (v.length && !target) target = p.filePath;
      violations.push(...v);
    }
  } else if (SHELL_TOOLS.has(lowerTool)) {
    const cmdLine = String(args?.command ?? args?.CommandLine ?? args?.cmd ?? '');
    violations = evaluateRunCommand(cmdLine, payload, invariants, ctx);
  } else {
    return { decision: 'allow', violations: [], format };
  }

  const userInput = pickUserInput(payload);
  const overrideOpts = {
    isSubagent: isPayloadSubagent(payload),
    approvalPhrases: doc.approvalPhrases,
    subagentMarkers: doc.subagentMarkers,
  };
  const blocking = violations.filter((v) => !hasUserOverrideInInput(userInput, v.id, overrideOpts));
  if (blocking.length === 0) return { decision: 'allow', violations: [], format };

  return {
    decision: 'deny',
    reason: formatDenyReason(toolName, target, blocking),
    violations: blocking,
    format,
  };
}

/**
 * Collect lowercase basenames of `invariants.json` and all protected files for fail-closed handling.
 */
export function getProtectedBasenames(options = {}) {
  const loc = resolveConfigLocation(options);
  const names = new Set([path.basename(loc.configPath).toLowerCase(), 'invariants.json']);
  if (loc.found) {
    try {
      for (const inv of loadInvariants(loc.configPath)) {
        if (inv?.file) names.add(path.basename(String(inv.file)).toLowerCase());
      }
    } catch {}
  }
  return names;
}

/**
 * Evaluate raw stdin text with fail-closed semantics on protected files.
 */
export function evaluateRawStdin(rawText, options = {}) {
  const raw = String(rawText || '').replace(/^\uFEFF/, '').trim();
  const requestedFormat = options.format || 'auto';
  try {
    const payload = raw ? JSON.parse(raw) : {};
    const res = evaluatePreToolUse(payload, options);
    return formatHookOutput(res, res.format);
  } catch (e) {
    const lower = raw.toLowerCase();
    const touchesProtected = [...getProtectedBasenames(options)].some((b) => b && lower.includes(b));
    const fallbackFmt =
      requestedFormat !== 'auto'
        ? requestedFormat
        : lower.includes('tool_name') || lower.includes('hook_event_name')
          ? 'claude'
          : 'antigravity';
    if (touchesProtected) {
      return formatHookOutput(
        {
          decision: 'deny',
          reason: `[INVARIANT GUARD] Fail-closed: internal error while evaluating a payload referencing a protected file (${e.message}). STOP and ask the user how to proceed.`,
        },
        fallbackFmt
      );
    }
    return formatHookOutput({ decision: 'allow' }, fallbackFmt);
  }
}
