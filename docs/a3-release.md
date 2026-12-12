# A3 — Embed package release checklist

Goal: ship `@vcc/core` (+ docs) so a cold developer can embed in **&lt; 4 hours**.

## Pre-publish

| Step | Command / check |
|------|-----------------|
| Tests | `pnpm --filter @vcc/core test` |
| Build | `pnpm --filter @vcc/core build` |
| Types | `dist/index.d.ts` present; `exports` in `package.json` |
| Changelog | [CHANGELOG.md](../CHANGELOG.md) — move Unreleased → versioned section |
| Version | Bump `packages/core/package.json` (semver) |
| Licence sample | [licence.example.json](../licence.example.json) ships; no real keys |
| Docs | [quickstart.md](quickstart.md), [embed-api.md](embed-api.md), [catalog-cookbook.md](catalog-cookbook.md) |
| Examples | `pnpm example:vanilla` / `example:php` / `example:react` smoke |

## Cold-dev timer (exit)

1. Fresh clone, no prior VCC knowledge.
2. Follow quickstart only (Autopilot or local signaling).
3. Observer create → View join → Controller `score.updated`.
4. Stop clock — **PASS if &lt; 4 h** including cert accept on phone.

## Publish (when registry credentials available)

```powershell
pnpm --filter @vcc/core build
# npm login  (or CI token)
npm publish --access public --workspace @vcc/core
git tag vX.Y.Z
```

Do **not** publish from this checklist until the product owner confirms registry + version.

## Still open after first publish

- Changelog discipline on every PR
- `@vcc/ui` optional companion package versioning
- Signed provenance / npm OIDC CI
