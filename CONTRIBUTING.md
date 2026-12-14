# Contributing to `invariant-guard`

Thank you for considering contributing to **invariant-guard**! Forks, Pull Requests, new agent adapters, and example rule packs are all welcome.

## Design Principles

1. **Zero Runtime Dependencies**: Keep `lib/` and `bin/` pure Node.js built-ins (`node:fs`, `node:path`, `node:child_process`, `node:url`, `node:os`).
2. **Cross-Platform First**: Every feature and test must pass on Ubuntu, macOS, and Windows (Node.js 20 & 22).
3. **Fail-Closed Safety**: Never silently allow a malformed edit or weaken existing invariant protection.

## Local Development

```bash
git clone https://github.com/jefferyjfy/invariant-guard.git
cd invariant-guard
npm test
npm run demo
```

## Great First PRs (`good first issue` ideas)

- **New Coding-Agent Adapters**: Add payload adapters for Windsurf, Zed, Aider, Cline, or Roo Code in `lib/guard.mjs`.
- **Community Invariant Rule Packs**: Contribute reusable `examples/` rule packs (e.g., Next.js security invariants, Terraform prod safety, Django/FastAPI auth locks).
- **Custom Override Phrase Locales**: Add presets for additional languages (e.g., Japanese, Korean, German, French, Spanish).
- **JSON Schema & IDE Autocomplete**: Add a `schema/invariants.schema.json` file so editors autocomplete `invariants.json`.

## Pull Request Checklist

- [ ] `npm test` passes locally with zero failures.
- [ ] No external runtime dependencies added to `package.json`.
- [ ] New behavior is covered by unit/integration tests in `test/`.
- [ ] Documentation updated in `README.md` (and `README.zh-CN.md` / `README.ja.md` if applicable).
