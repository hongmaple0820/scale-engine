# ADR-0008 — SCALE Trust & Defense v2: Cross-Repo Zero-Trust Security, Three-Tier DLP, Vault v2 & L1–L3 Self-Heal

- **Status**: proposed
- **Date**: 2026-12-31
- **Author**: SCALE Engine Security & Architecture Review
- **Related ADR / Spec**: [ADR-0007](./ADR-0007-workflow-ir-v1-and-capability-manifest.md) · [WORKFLOW_IR_V1_SPEC.md](../../architecture/WORKFLOW_IR_V1_SPEC.md)
- **Baseline Versions**: `@hongmaple0820/scale-engine` `v0.64.0` · `@hongmaple0820/maple-skills` `v1.4.0` · `@hongmaple0820/memloom` `v5.3.0`

---

## Context

Across the three-repository ecosystem (`scale-engine`, `maple-skills`, and `memloom`), AI agents routinely install third-party Skills, connect external MCP servers across 23+ hosts, and invoke external CLIs (`npx`, `uvx`, `pipx`, `git`, browser/desktop runners). While `v0.63.0` already established `Shield` path/command guardrails, `CredentialVault` v1 (`AES-256-GCM`), `SkillsAudit`, and `WorkflowFacade` (`P0–P3` capability permissions), five systemic security gaps remained:

1. **Companion Script & Invisible Payload Blind Spots:** Traditional lockfiles only hashed `SKILL.md`, leaving bundled `scripts/*.{js,mjs,ts,sh,ps1,py}` vulnerable to trojans, reverse shells, persistence writes, obfuscated base64 execution, Unicode Tag smuggling (`U+E0000–U+E007F`), and Trojan Source BiDi overrides (`CVE-2021-42574`).
2. **MCP Tool Poisoning, Shadowing & Rug-Pull Drift:** External MCP servers lacked pre-launch process-env isolation, `tools/list` description/schema poisoning inspection, core tool-name shadowing checks, and runtime schema-hash pinning to catch silent post-install Rug-Pull tampering.
3. **CLI PATH Hijacking & Covert Telemetry:** External CLI invocations inherited broad host environment variables (exposing cloud/LLM tokens and loader hijacks such as `LD_PRELOAD` / `NODE_OPTIONS`), lacked PATH-hijack/world-writable binary checks, and did not uniformly enforce anti-telemetry flags.
4. **Fragmented Redaction & Keychain Hardening:** Secret detection covered only a narrow rule subset at write time without unified outbound DLP for PII (Chinese ID MOD 11-2, Luhn bank cards, phone numbers, local paths, RFC1918 IPs) or confidential source boundaries (`.scale/confidential.ignore`). Local vault master keys relied solely on machine-salt derivation without OS-native Keychain/DPAPI/libsecret wrapping or AAD key binding.
5. **No Unified Self-Healing or Operator Security Surface:** Security checks lived in isolated scripts without an immutable hash-chained audit ledger, tiered L1–L3 auto-remediation, or a single-screen Unified Studio `#security` center for non-expert operators.

---

## Decision

Adopt **SCALE Trust & Defense v2** — a **5-layer zero-trust defense-in-depth architecture** built on the principle of **simple for the user, rigorous inside the system**, with **homologous rules enforced across `scale-engine`, `maple-skills`, and `memloom`**.

### Layer 1 — Admission Quarantine & Dual-Layer Supply-Chain Scanning
- **Modules**: `src/security/SupplyChainScanner.ts`, `src/security/QuarantineManager.ts`, `src/skills/SkillMarketClient.ts`.
- **Dual-layer detection (zero false positives on defensive audit tools):**
  - **Unicode steganography (pure code-point inspection):** Blocks invisible Unicode Tag blocks (`0xE0000–0xE007F`), BiDi overrides/isolates (`0x202A–0x202E`, `0x2066–0x2069`, `0x061C`), and suspicious zero-width clusters (`>= 3`), while never embedding raw invisible characters in source or built bundles.
  - **Prompt injection & covert beacons:** Detects instruction override, Shield/guardrail bypass, stealth exfiltration, hidden HTML containers/comments, and Markdown image query-param beacons, with defensive-context denoising for security standards docs.
  - **Companion scripts (`JS/TS/MJS`, `Shell/PS1`, `Python`):** Uses lazy ESTree AST confirmation (`src/guardrails/ast/parse.ts`) in `scale-engine` and line-preserving lexical stripping in zero-dep JS/TS scanners (`maple-skills`, `memloom`) to distinguish real executable calls (`eval`, `new Function`, base64 + exec, reverse shells, startup persistence, local secret reads + network egress) from comments, regex definitions, and test fixture strings.
  - **Token-based remote pipe-to-shell & SSRF/OAST egress checks:** Catches downloader-to-shell pipes (`curl`/`wget`/`iwr`/`irm` piped to `sh`/`bash`/`pwsh`/`iex`), cloud metadata SSRF (`169.254.169.254`, `metadata.google.internal`, `100.100.100.200`), known exfiltration relays, and dangerous `package.json` lifecycle hooks.
- **Isolation before activation:** Blocked external Skills and MCP tool snapshots are quarantined under `~/.scale/quarantine/<kind>/<quarantineId>/` with `quarantine.meta.json` (path-traversal & symlink safe), supporting audit listing, explicit human-approved release, permanent purge, and retention-based pruning.

### Layer 2 — Full-Tree Merkle Integrity & Rug-Pull Drift Locks
- **Modules**: `src/security/TrustLockStore.ts` (`.scale/trust.lock.json` Schema v1), `src/workflow/McpGovernance.ts`.
- **Full-tree Merkle SHA-256 algorithm (homologous across all 3 repos):**
  1. Walk every regular UTF-8 file in the skill directory (rejecting symbolic links; skipping `.git`, `node_modules`, and `evals/fixtures` bad-sample fixtures).
  2. Normalize relative POSIX paths and LF line endings, compute per-file `SHA-256`, sort lexicographically by path, concatenate `<relPath>\0<fileDigest>\n`, and hash the canonical manifest with `SHA-256`.
  3. Any silent modification to a companion script — even when `SKILL.md` is untouched — immediately triggers drift detection.
- **MCP Rug-Pull lock:** `computeMcpToolsSchemaFingerprint()` canonicalizes every tool's `{ name, description, inputSchema }` into deterministic per-tool digests and an overall `toolsSchemaHash`. Subsequent `tools/list` checks detect silent upstream edits with exact `addedTools`, `removedTools`, and `changedTools` diffs and auto-block the server.
- **CLI baseline lock:** Records resolved binary path, version, and optional binary digest in `.scale/trust.lock.json`.

### Layer 3 — Runtime Isolation, Anti-Telemetry & Bidirectional Guards
- **Modules**: `src/security/EnvSanitizer.ts`, `src/security/McpGuardProxy.ts`, `src/core/ExternalCommand.ts`, `src/tools/SafeCommandRunner.ts`, `src/shield/ProtectedPaths.ts`.
- **Minimal environment whitelist (`EnvSanitizer`):**
  - Four isolation profiles (`minimal-mcp`, `external-cli`, `trusted-local`, `air-gapped`), stripping unapproved cloud/AI/Git/DB credentials and 20 dangerous dynamic-loader/command-hijack variables (`LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `NODE_OPTIONS`, `BASH_ENV`, `GIT_SSH_COMMAND`, etc.).
  - Injects a 21-key cross-stack anti-telemetry matrix (`DO_NOT_TRACK=1`, `NO_TELEMETRY=1`, `DISABLE_TELEMETRY=1`, `NEXT/ASTRO/NUXT/TURBO_TELEMETRY_DISABLED=1`, `NPM_CONFIG_FUND=false`, `HOMEBREW_NO_ANALYTICS=1`, `POWERSHELL_TELEMETRY_OPTOUT=1`, etc.) across child processes.
  - Exposes `auditEnvExposure()` for zero-plaintext inspection of multi-host MCP `env` blocks and `zeroBuffer()` / `withSanitizedEnv()` for ephemeral secret cleanup.
- **Zero-port bidirectional MCP proxy (`McpGuardProxy`):**
  - Pre-launch guard (`prepareGuardedMcpLaunch`) enforces shell-operator bans, HTTPS/SSRF/`air-gapped` checks, minimal env isolation, and just-in-time `vault:<key>` resolution without writing plaintext to disk.
  - Outbound `tools/call` guard runs `DataGuard` recursive payload inspection (with circular-reference & prototype-pollution defenses).
  - Inbound tool response guard intercepts indirect prompt injections, Unicode steganography, and SSRF/OAST markers before they reach the model context.
- **CLI supply-chain & PATH-hijack defense:** `inspectExternalCommandTrust()` rejects binaries resolved from temp dirs, user `Downloads`, non-`node_modules/.bin` project roots, or POSIX world-writable paths; `inspectCliSupplyChainArgs()` flags floating `@latest`/`@next` runner tags and blocks 1-edit-distance typosquatting against major AI/dev CLIs.

### Layer 4 — DataGuard Three-Tier DLP & Cross-OS Vault v2
- **Modules**: `src/security/DataGuard.ts`, `src/security/CredentialVault.ts`.
- **Three-tier data classification (`DataGuard`):**
  - **Tier 1 (Secrets & Credentials):** 15+ high-confidence patterns (PEM private keys, cloud AK/SK, AI API keys, Git/npm/Slack/Stripe/HF tokens, JWT, DB URIs with passwords, Bearer headers, keyed secret assignments) paired with Shannon entropy checks and placeholder/reference allowlisting (`vault:<key>`, `env:VAR`, `${VAR}`). Outbound defaults to `block`; local logs/memory default to `redact`.
  - **Tier 2 (PII & Machine Fingerprints):** ISO 7064 MOD 11-2 Chinese resident ID validation, Luhn bank-card validation, mobile phones, non-example emails, local absolute user/project paths, and private RFC1918 IPv4 addresses. Supports controlled reversible placeholders (`restoreRedactedText`, strictly excluding Tier 1 secrets). Under `air-gapped` policy, outbound PII is also blocked.
  - **Tier 3 (Confidential Source Boundary):** Enforces `.scale/confidential.ignore` (`.gitignore` glob + `!` negation syntax) and `@scale-confidential` file headers; blocked from external MCP and non-local model egress.
- **CredentialVault v2 (`AES-256-GCM` + AAD + OS Keychain):**
  - Protects the 32-byte master key via OS-native drivers: **Windows DPAPI (`os-dpapi`, CurrentUser)**, **macOS Keychain (`os-keychain`, `/usr/bin/security -i`)**, and **Linux libsecret (`os-libsecret`, `secret-tool`)**.
  - **Zero-`argv` secret contract:** `buildKeychainCommandSpec()` guarantees all secret bytes pass strictly via `stdin` or memory buffers, never process arguments.
  - **Honest degradation & compatibility:** Headless/sandbox environments degrade transparently to `0600` random salt + `scrypt (N=16384, r=8, p=1)` (`machine-salt`), reported explicitly via `inspectVaultProtectionStatus()`. Binds every v2 entry with AAD (`scale-vault-v2:<key>:<protection>`) to prevent cross-key ciphertext swapping, reads legacy v1 entries seamlessly, provides `migrateLegacyVaultEntries()`, and zeros all intermediate `Buffer` material in `finally` blocks (`withVaultSecret`).

### Layer 5 — Hash-Chained Audit Ledger, L1–L3 Self-Heal & Unified Studio `#security`
- **Modules**: `src/security/SecuritySelfHeal.ts`, `src/shield/SecurityVerifier.ts`, `src/cli/securityCommands.ts`, `src/dashboard/SecurityFacade.ts`, `src/dashboard/routes/security.ts`, `dashboard/mcp-app/src/views/SecurityCenterView.tsx`.
- **Immutable redacted audit chain (`.scale/security/audit.jsonl`):** Every security event passes through `DataGuard (storage-log)` before chaining `entryHash = SHA-256({ seq, timestamp, action, actor, outcome, detail, prevHash })`, verifiable via `verifySecurityAuditChain()`.
- **Three-tier security self-heal (`SecuritySelfHeal`):**
  - **L1 (Silent, non-destructive, idempotent):** Seeds `.scale/security.policy.json` and `.scale/confidential.ignore`, tightens POSIX `0600` permissions on vault files, prunes expired quarantine records, and repairs `.git/info/exclude` managed blocks without touching shared `.gitignore`.
  - **L2 (One-click with automatic backups):** Migrates legacy Vault v1 entries to v2+AAD, backs up JSON MCP configs and vaults plaintext secrets into `vault:<key>` references, and recompiles missing runtime Shield hooks.
  - **L3 (Explicit emergency containment):** Physically moves confirmed poisoned Skill directories into `~/.scale/quarantine/skill/`, writes a redacted incident bundle under `.scale/security/incidents/<incidentId>.json`, and generates an exact credential-rotation checklist.
- **Full lifecycle wiring:**
  - `scale security` CLI (`verify`, `scan`, `audit-skill`, `audit-mcp`, `heal`, `policy`, `quarantine`).
  - `CustomerInstall` supports `securityTier` and returns a read-only `securityPosture` card; `GlobalLifecycleManager` / `scale update` runs L1 self-heal post-upgrade; `scale doctor` adds an optional `Security Posture & Vault` check; `scale uninstall` preserves `.scale/security` and `~/.scale/vault.enc.json` by default, cleans `~/.scale/quarantine`, and requires explicit double-confirmed `--purge-vault` for zero-fill wipe.
- **Unified Studio `#security` center:** Exposes 8 REST routes (`/api/security/*`) plus SEP-1865 `security_*` AppActions. Built with `150ms` adaptive instant launch, interruptible `usePresence` `Drawer`/`ConfirmDialog` motion, unified CSS `linear()` spring tokens, zero `transition: all`, light/dark themes, and verified zero horizontal overflow at `1440px`, `768px`, and `390px`.

---

## Cross-Repository Homologous Enforcement

| Repository | Target Version | Homologous Modules & Gates | Verification Coverage |
| :--- | :---: | :--- | :--- |
| **`scale-engine`** | `v0.64.0` | Phases S0–S4: `DataGuard`, `EnvSanitizer`, `SupplyChainScanner`, `QuarantineManager`, `TrustLockStore`, `McpGuardProxy`, `CredentialVault` v2, `ExternalCommand`/`SafeCommandRunner`, `SecuritySelfHeal`, `SecurityVerifier`, `securityCommands`, `SecurityFacade`, `routes/security.ts`, `SecurityCenterView.tsx` | 89+ unit/integration tests + REST/AppAction tests + Fluid Motion contract + Playwright real-browser E2E (`1440/768/390px` × light/dark) |
| **`maple-skills`** | `v1.4.0` | `packages/agent-skills/scripts/lib/supply-chain-guard.mjs`, `skills-health.mjs` (`supply-chain-security` + `skill-tree-merkle-lock` + `--sync-lock`), `skills-merkle.lock.json`, `.github/workflows/ci.yml` | `skills-health.mjs` (11 skills / 92 files, 0 false positives) + `--negative-test` (11/11 dirty fixtures blocked) + `34/34` `node:test` suites |
| **`memloom`** | `v5.3.0` | `src/skills/supply-chain.ts` (code-point + token + lexical scanner, zero raw invisible chars), `src/skills/market.ts` (`runStaticSecurityAudit`, `computeSkillTreeMerkleHash`, `verifySkillTreeMerkleLock`), `src/skills/ledger.ts`, `src/skills/manager.ts` (blocks unsafe installs + `verifyInstalledSkillIntegrity`) | `typecheck` + `build` (9 platform bundles, `dist/magpie-plugin/*` zero hidden-char gate) + `11/11` skill-market & supply-chain regression tests |

---

## Alternatives considered

### Alternative A — Rely exclusively on external OS containers (Docker / VM sandboxes) for all Skills and MCP servers
- **Idea:** Run every external Skill script and stdio MCP server inside a mandatory Docker container and skip in-process scanning, DLP, and Merkle locking.
- **Why rejected:** Desktop AI developers on Windows, macOS, and lightweight laptops frequently run without Docker Desktop or root privileges, and container boundaries alone do not stop **Prompt Injection**, **MCP Tool Poisoning**, **Rug-Pull schema tampering**, or **outbound secret/PII leakage** inside legitimate tool arguments. In-process zero-dependency L1–L5 controls protect 100% of users on day one while remaining compatible with optional OS sandboxes.

### Alternative B — Lightweight regex-only scanning without AST/lexical code stripping or full-tree Merkle locks
- **Idea:** Keep minimal regexes on `SKILL.md` and hash only `SKILL.md` in lockfiles to minimize code size.
- **Why rejected:** Real-world validation against `maple-skills` (`fe-design-audit.mjs`, `backend-enterprise-audit.mjs`) and `memloom` (`dist/magpie-plugin/*`) proved that naive regexes false-positive on security audit scripts containing rule regexes or negative-test strings, while hashing only `SKILL.md` misses trojans injected into `scripts/*.mjs`. Combining AST confirmation / lexical stripping with full-tree Merkle SHA-256 locks achieves both high recall and zero false positives.

### Alternative C — Enforce security purely in CLI/hooks without a visual `#security` center or tiered L1–L3 self-heal
- **Idea:** Emit CLI failure codes and require users to edit `.scale/security.policy.json`, `.mcp.json`, and vault files manually.
- **Why rejected:** High-friction security causes users to bypass guardrails (`--no-verify`, disabling hooks). Providing three intuitive policy tiers (`standard` / `strict` / `air-gapped`), a live DLP sandbox, one-click L2 backup-and-migrate remediation, and a single-screen Unified Studio `#security` view keeps enterprise-grade defense effortless to maintain.

---

## Consequences & Rollout Plan

### Positive
- **Zero-trust closed loop across install, runtime, update, and uninstall:** Every external Skill, MCP server, and CLI is vetted before activation, isolated at runtime, locked against silent drift, and cleanly unwound on uninstall without destroying user credentials or audit history.
- **Consistent security posture across 3 repos and 23+ hosts:** Shared rule semantics and identical Merkle SHA-256 calculation prevent weak-link bypasses between `scale-engine`, `maple-skills`, and `memloom`.
- **Auditable & zero-plaintext by construction:** Secrets never appear in CLI `argv`, REST snapshots, audit logs, or exported Markdown/JSON compliance reports.

### Trade-offs & Mitigations
- **Cross-repo scanner maintenance:** Three repositories maintain homologous scanner implementations to preserve zero-runtime-dependency packaging (`maple-skills` and `memloom` cannot depend on `scale-engine`). *Mitigation:* Keep the Merkle hash manifest format (`<relPath>\0<sha256>\n`), rule IDs, and golden attack/benign regression fixtures aligned across all three test suites.
- **Strict-mode friction on legacy configs:** Users with plaintext API keys in `.mcp.json` or floating `npx @latest` commands receive warnings under `standard` and blocks under `strict`. *Mitigation:* Default to `standard` mode and ship one-click L2 `scale security heal --apply` (and Studio `#security` one-click heal) to automatically back up and vault legacy plaintext MCP secrets.

### Phased Delivery Ledger
1. **Phase S0 (Delivered):** `DataGuard`, `EnvSanitizer`, `SupplyChainScanner` + adversarial/benign unit suites.
2. **Phase S1 (Delivered):** `QuarantineManager`, `TrustLockStore`, `McpGuardProxy`, `SkillMarketClient` & `McpGovernance` integration + multi-host read-only MCP discovery.
3. **Phase S2 (Delivered):** `CredentialVault` v2 (Win DPAPI / macOS Keychain / Linux libsecret + AAD + `zeroBuffer`), `ExternalCommand` PATH-hijack & typosquatting guard, `SafeCommandRunner` env isolation & anti-telemetry.
4. **Phase S3 (Delivered):** `SecuritySelfHeal` (L1–L3 + SHA-256 audit chain), `SecurityVerifier`, 7 `scale security` subcommands, and `GovernanceSelfHeal` / `Doctor` / `CustomerInstall` / `GlobalLifecycleManager` / `uninstall` wiring.
5. **Phase S4 (Delivered):** `SecurityFacade`, `/api/security/*` REST routes, SEP-1865 `security_*` AppActions, Unified Studio `#security` (`SecurityCenterView.tsx`), API tests & Playwright real-browser E2E.
6. **Cross-Repo Sync (Delivered):** Homologous scanners & full-tree Merkle locks landed and verified in `maple-skills` and `memloom`.

---

## Verification & Exit Criteria (for Promotion to `implemented`)

- `npm run typecheck`, `npx tsc -p dashboard/mcp-app/tsconfig.json --noEmit`, `npm run lint`, and `npm run build` pass cleanly with zero errors.
- `npm run verify:adr` and `npm run docs:health` pass with zero findings.
- `scale-engine` security, lifecycle, API, Fluid Motion, and Playwright `#security` E2E suites pass with zero plaintext secret leakage and zero horizontal overflow across `1440px`, `768px`, and `390px` in light and dark themes.
- `maple-skills` passes `skills-health.mjs`, `--negative-test`, and all `node:test` suites including `supply-chain-guard.test.mjs`.
- `memloom` passes `npm run typecheck`, `npm run build`, `v50` bundle hygiene checks, and `v78-supply-chain-merkle-security.test.js`.
- All three repositories complete clean release commits, CI green checks, and synchronized remote pushes before moving this ADR from `docs/adr/proposed/` to `docs/adr/implemented/`.
