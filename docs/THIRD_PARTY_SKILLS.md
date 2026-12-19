# Third-Party Skills and External References

This document records external skill projects that SCALE may learn from, recommend, or integrate with. It is a governance boundary, not a vendoring manifest. The complete cross-repo inventory is maintained in [External Reference Inventory](EXTERNAL_REFERENCES.md).

## Policy

- Do not vendor third-party skill code, images, logos, examples, or marketing copy unless the license review explicitly allows redistribution.
- Preserve upstream license text, copyright notices, NOTICE files, source URL, and source revision before any vendored or modified redistribution.
- Mark modified files and document what changed from upstream.
- Treat optional external services as review-required until privacy, retention, credential, and delete boundaries are reviewed.
- `scale skill doctor --supply-chain` must include license, attribution, script, and pinned-revision checks for third-party skills.
- Community skills start as `review-required`; promotion requires real installation evidence and a recorded safety decision.

## Highlighted External References

| Project | License | Upstream | SCALE usage | Redistribution status |
| --- | --- | --- | --- | --- |
| Planning with Files | MIT | [OthmanAdi/planning-with-files](https://github.com/OthmanAdi/planning-with-files) | Adapt concepts for file-backed plans, findings, progress logs, active-plan routing, and plan attestation. | Not vendored. |
| GBrain | MIT | [garrytan/gbrain](https://github.com/garrytan/gbrain) | Default memory provider route for graph-backed cross-session recall. SCALE verifies that a brain is configured and recall-critical health checks pass; CLI existence alone is not enough. | Not vendored. |
| Feishu/Lark CLI + lark-* skills | review-required | [larksuite/cli](https://github.com/larksuite/cli) | Default-governed communication and knowledge channel provider for IM messages, event streams, Wiki/Docs/Base/Task workflows, project notifications, and mobile remote-control UX. SCALE checks both `lark-cli` and the critical `lark-shared`, `lark-im`, `lark-event`, `lark-wiki`, `lark-doc`, `lark-base`, and `lark-task` skills. | External CLI/skills only; app config and auth stay outside the repo. |
| impeccable | review-required | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | Required UI anti-pattern gate in skill routing and tool policy. Used as a deterministic check before visual acceptance. | External skill reference; not vendored. |
| taste-skill | review-required | [LeonxlnX/taste-skill](https://github.com/LeonxlnX/taste-skill) | Recommended UI direction skill for setting visual language before implementation. | External skill reference; not vendored. |
| awesome-design-md | MIT | [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md) | DESIGN.md catalog for brand, visual language, typography, and design-system direction. `scale setup --pack ui --apply` syncs upstream under `~/.scale/vendor/awesome-design-md` and creates `~/.agents/skills/awesome-design-md/SKILL.md`. | Installed only with explicit setup/apply. |
| ui-ux-pro-max | Upstream project license | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | UX, UI state, accessibility, responsive, and acceptance-review skill. `scale setup --pack ui --apply` syncs upstream under `~/.scale/vendor/ui-ux-pro-max` and creates `~/.agents/skills/ui-ux-pro-max/SKILL.md`. | Installed only with explicit setup/apply. |
| LiteParse | review-required | [run-llama/llamaparse-agent-skills](https://github.com/run-llama/llamaparse-agent-skills) | Recommended document parsing skill for PDF, Office, OCR, screenshots, and batch knowledge ingestion. | External skill reference; not vendored. |
| D2 Diagram | review-required | [terrastruct/d2](https://github.com/terrastruct/d2) | Optional diagram-as-code reference for architecture, flow, sequence, and ER diagrams. | External CLI/skill reference; not vendored. |
| OpenSquilla Harness | review-required | [opensquilla/opensquilla](https://github.com/opensquilla/opensquilla) | Optional orchestration reference for routing, context loading, MetaSkill design, and feedback loops. | External skill reference; not vendored. |
| RTK | Upstream project license | [rtk-ai/rtk](https://github.com/rtk-ai/rtk) | Governed CLI proxy for shell-output compression and token savings. SCALE checks `rtk gain` and hook initialization. | External CLI only. |
| Graphify | Upstream project license | [safishamsi/graphify](https://github.com/safishamsi/graphify) | Knowledge graph artifact provider. SCALE expects `graphify-out/graph.json` and Codex hook/skill freshness before relying on it. | Generated artifacts are project-local. |
| CodeGraph | Upstream project license | [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) | Code structure provider for symbol/context exploration. SCALE expects a project `.codegraph/` index. | External CLI/index only. |
| GitNexus | PolyForm-Noncommercial-1.0.0 | [abhigyanpatwari/GitNexus](https://github.com/abhigyanpatwari/GitNexus) | Optional code intelligence CLI/MCP provider for exploration, process context, and impact analysis. SCALE detects it and records install/init guidance, but does not make it a default required dependency. | External CLI/index only; license review required before commercial default use. |
| WeWrite | MIT | [imraywang/wewrite](https://github.com/imraywang/wewrite) | WeChat Official Account content pipeline: topic research, drafting, review, cover/visual, typesetting, draft-box publishing, cross-platform rewrite, stats, and style learning via the `wewrite` CLI and ten `wewrite*` skills. Routed through the `wechatContent` domain in `.scale/skills.json` and the `wewrite` entry in `.scale/tools.json`. | External CLI/skills only; not vendored. Publishing to the draft box stays explicitly opt-in. |
| huashu-motion | MIT | [alchaincyf/huashu-motion](https://github.com/alchaincyf/huashu-motion) | Motion graphics / launch film skill: code compositions (HTML+GSAP), self-written score, om studio point-to-edit loop, render/export. Routed through the `motionVideo` domain. Installed from a pinned clone (`52467f99c602`, v0.3.1) linked into the global skill roots. | External skill only; not vendored. Rendering/export stays confirm-level. |
| huashu-art-motion | MIT | [alchaincyf/huashu-art-motion](https://github.com/alchaincyf/huashu-art-motion) | Art-style animation skill: 36 styles, 9 explainer grammars, 8 parameterized clips driven by JSON specs, with qa/film_gate quality scripts. Routed through the `motionVideo` domain. Pinned clone (`8a0d7d72ca65`, v1.2.0). | External skill only; not vendored. |
| suno-api | LGPL-3.0 | [gcui-art/suno-api](https://github.com/gcui-art/suno-api) | Experimental music-provider reference for the planned `scale media` engine. Self-hosted HTTP service only; adapter is default-disabled because Suno ToS (eff. 2026-09-03) bans automated data extraction and downloads are watermarked/capped by tier. | External service; not vendored, default-off, removable adapter. |
| dsh-imagegen-video（学习参考） | Apache-2.0 | [q253595422/dsh-imagegen-video](https://github.com/q253595422/dsh-imagegen-video) | Design input for the self-built `scale media` engine: dual generation paths, storyboard/stitch pipeline, canvas UX. Concepts only — no code copied, plugin not installed. | Design reference; not installed, not vendored. |
| dsh-agnes-multimodal（学习参考） | MIT | [xuan0708191-sketch/dsh-agnes-multimodal](https://github.com/xuan0708191-sketch/dsh-agnes-multimodal) | Design input: generate_image/generate_video tool shape and provider config patterns. Concepts only. | Design reference; not installed, not vendored. |
| OpenGame | Apache-2.0 | [nexu-io/opengame](https://github.com/nexu-io/opengame/tree/skills) | Optional browser game, mini-game, and playable-ad production workflow (`opengame`) with headless playtesting, cover/trailer capture, and multi-platform publishing via local OpenGame Studio & OpenDesign Kernel v2 MCP (`opendesign_*`). Routed through `gameDevelopment`. | External skill/Studio reference only; not vendored. Publishing and paid hosted media stay explicitly opt-in. |
| REA (Reverse Engineer Anything) | MIT | [morluto/rea](https://github.com/morluto/rea) | Optional evidence-driven reverse engineering skill (`reverse-engineer-anything`) and `rea` CLI/MCP server for shipped binaries, Electron/JS bundles (ASAR), APKs, firmware, WASM, and live runtime targets with `seen`/`inferred`/`unknowns` provenance. Routed through `reverseEngineering`; skip for ordinary source-repo analysis. | External skill/CLI/MCP reference only; not vendored. |

Other referenced skills, MCP servers, CLIs, discovery candidates, and adapter targets are listed in [External Reference Inventory](EXTERNAL_REFERENCES.md). Unknown licenses stay `review-required`; do not treat a repository link as redistribution permission.

## Acknowledgements

SCALE acknowledges these upstream projects and contributors:

- `OthmanAdi/planning-with-files`, Copyright (c) 2026 Ahmad Adi.
- `garrytan/gbrain` and its upstream contributors.
- All upstream projects listed in [External Reference Inventory](EXTERNAL_REFERENCES.md) according to their licenses and contribution histories.

The current SCALE implementation records these projects as external references or adapted concepts. It does not copy their source code into this repository.

## Vendoring Checklist

If SCALE later vendors or modifies any third-party skill, the change must include:

1. Full upstream license text in the distributed package.
2. Upstream copyright and NOTICE material.
3. Source repository URL and pinned revision.
4. Modification notes for every copied or changed file.
5. Tests or doctor checks proving the attribution metadata is present.
6. README and generated skill repository documentation updates.

## Runtime Boundaries

External memory providers must not be enabled silently. Before use, record:

- provider endpoint and health check evidence
- project data scope
- credential boundary
- retention and deletion policy
- whether data leaves the local machine or team-controlled infrastructure
- whether provider writes are disabled, candidate-only, or explicitly enabled

External planning skills must not replace SCALE task evidence. They can improve the plan artifact shape, but final delivery still requires verification output, changed-file evidence, and explicit unverified-risk notes.

## User-Facing Setup

Use the governed installer instead of asking users to discover every upstream command manually:

```bash
scale setup --pack full
scale setup --pack full --apply --yes
scale setup --pack full --json
```

Default language is Chinese. Running `scale setup` without `--json` starts the interactive wizard: language, dependency pack, memory provider, memory route, and install scope. Use `--lang en` or `SCALE_LANG=en` for English output.

`setup` exposes report-level `runtimeChecks` before any install command runs. Missing `python`, `bun`, `cargo`, `uv/pipx`, or `node/npm/npx` is shown with a targeted install hint, so users can fix the environment before `--yes`/`--apply`.

Memory provider routing is local-first by default. Use `hrain` for dependency-free local memory; opt into `gbrain` only when the project has a local or remote graph memory backend ready:

```bash
scale setup --pack memory --memory-provider hrain --memory-mode local-only --json
scale setup --pack memory --memory-provider hrain --memory-mode local-only --apply --yes
scale setup --verify --pack memory --json
```

Feishu/Lark is included through the default `external-cli`, `knowledge`, and `full` packs:

```bash
scale setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes
lark-cli config init --new --lang zh
lark-cli auth login --recommend --no-wait
lark-cli doctor
scale setup --verify --pack full --json
```

The CLI and skills are governed capabilities, but Feishu is not the long-term memory backend. Keep `hrain` as the default local memory provider; import reviewed Feishu conversation summaries or Wiki/Doc evidence into memory/knowledge only after privacy and retention review. Use `gbrain` as an explicit graph-memory enhancement when its local embedding/database setup is healthy.

Repository maintainers should run the setup smoke before release or after changing installer behavior:

```bash
npm run smoke:setup
make setup-smoke
```

The smoke is intentionally non-destructive: it validates bilingual output, `runtimeChecks`, memory-provider routing writes in a temp `.scale`, and CodeGraph/Graphify status discovery without running third-party installers.

For a real installer smoke in an isolated home directory, verify the required UI gate and any supporting skill adapters you include:

```bash
scale setup --pack ui --apply --yes
npx impeccable --version
test -f ~/.agents/skills/awesome-design-md/SKILL.md
test -d ~/.scale/vendor/awesome-design-md
```

For OS-specific failures, run:

```bash
scale doctor env --json
```

This reports platform, shell discovery, PATH shape, core tools, package managers, and optional third-party runtimes in one machine-readable payload.

`frontend-design` is no longer part of the default UI install path. The default UI routing stack is:

- `impeccable` as the required deterministic UI anti-pattern gate.
- `taste-skill` for product visual direction and aesthetic parameters.
- `awesome-design-md` for brand, visual language, and `DESIGN.md`.
- `ui-ux-pro-max` for UX flow, UI state, accessibility, and responsive acceptance.
- `frontend-design` only when explicitly requested with `--include frontend-design`.
