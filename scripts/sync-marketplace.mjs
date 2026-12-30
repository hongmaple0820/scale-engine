#!/usr/bin/env node
/**
 * 单一源 → 多 agent 平台清单 + 双语展示文档生成器（零第三方依赖，三项目共用）。
 *
 * 源头：catalog/source.json —— 作者、star、图片、教程、双语描述只在这里维护。
 * 产物：由 source.platforms 决定，可含
 *   - marketplace.json                （根 / ZCode 通用清单）
 *   - .claude-plugin/marketplace.json （Claude Code 市场）
 *   - .claude-plugin/plugin.json      （Claude Code 单插件元数据）
 *   - .antigravity-plugin/marketplace.json（Antigravity 市场）
 *   - catalog/LISTING.md / LISTING.en.md（双语展示文档，面向商店 / 社区帖）
 *
 * `npm run marketplace:sync` 写盘；`npm run marketplace:check` 逐字校验产物与源一致，
 * 任何平台清单被手工改过都会失败，从机制上根治"多份清单各自漂移、不更新不同步"。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkOnly = process.argv.includes("--check");
const src = JSON.parse(readFileSync(join(ROOT, "catalog", "source.json"), "utf8"));
const P = src.pack;
const plugins = src.plugins || [];
const platforms = src.platforms || [];
const lang = (pair) => `${pair.zh} / ${pair.en}`;
const repoUrl = P.links.repo;
const homepage = P.links.homepage;
const catId = (p) => p.category.id;

function rawUrl(file) {
  if (/^https?:\/\//.test(file)) return file;
  const m = repoUrl.match(/github\.com\/([^/]+)\/([^/]+)/);
  if (!m) return file;
  return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/main/${file.replace(/^\.\//, "")}`;
}
const screenshots = (P.screenshots || []).map((s) => ({ ...s, url: rawUrl(s.file) }));

function rootMarketplace() {
  return {
    name: P.id,
    description: lang(P.tagline),
    author: P.author.name,
    homepage,
    repository: repoUrl,
    license: P.license.label,
    keywords: P.keywords,
    plugins: plugins.map((p) => ({
      name: p.name,
      version: p.version,
      description: lang(p.tagline),
      category: catId(p),
      author: P.author.name,
      homepage,
      keywords: [p.category.id, p.name, ...(p.npm ? [p.npm] : [])],
      source: { source: "directory", path: `./plugins/${p.name}` },
    })),
  };
}

function claudeMarketplace() {
  return {
    name: P.id,
    owner: { name: "hongmaple", displayName: P.author.name, email: P.author.email, url: P.author.website },
    description: lang(P.description),
    homepage,
    repository: repoUrl,
    license: P.license.label,
    keywords: P.keywords,
    plugins: plugins.map((p) => ({
      name: p.name,
      source: `./plugins/${p.name}`,
      description: lang(p.description),
      version: p.version,
      category: catId(p),
      author: { name: "hongmaple", email: P.author.email },
      homepage,
      repository: p.links?.npm || repoUrl,
      keywords: [p.category.id, p.name],
    })),
  };
}

function claudePlugin() {
  // 单插件元数据：若有多个插件，第一个作为主 entry（对齐原 plugin.json 结构）。
  // source.pluginMeta 可覆盖平台专有字段（如 scale-engine 的 provides 清单）。
  const p = plugins[0];
  const meta = src.pluginMeta || {};
  return {
    id: P.id,
    name: P.name.en,
    version: p ? p.version : "0.0.0",
    description: P.tagline.en,
    author: P.author.name,
    repo: repoUrl,
    license: meta.license || "MIT",
    homepage,
    entrypoints: meta.entrypoints || undefined,
    provides: meta.provides || { agents: [], skills: [], workflows: [], detectors: [] },
    compatibleWith: meta.compatibleWith || ["claude-code", "codex", "opencode", "cursor", "gemini"],
    keywords: P.keywords,
    i18n: { zh: { name: P.name.zh, description: P.tagline.zh }, en: { name: P.name.en, description: P.tagline.en } },
  };
}

function antigravityMarketplace() {
  return {
    name: P.id,
    displayName: P.name.en,
    description: lang(P.tagline),
    owner: { name: "hongmaple", displayName: P.author.name, email: P.author.email },
    homepage,
    repository: repoUrl,
    license: P.license.label,
    keywords: P.keywords,
    plugins: plugins.map((p) => ({
      name: p.name,
      displayName: p.displayName.en,
      version: p.version,
      description: lang(p.tagline),
      category: p.category.en,
      source: `./plugins/${p.name}`,
    })),
  };
}

function codexMarketplace() {
  const codex = src.codexMeta || {};
  return {
    name: P.id,
    interface: {
      displayName: codex.displayName || P.name.en,
    },
    plugins: plugins.map((p) => ({
      name: p.name,
      source: {
        source: "local",
        path: codex.sourcePath || "./",
      },
      policy: {
        installation: codex.installation || "AVAILABLE",
        authentication: codex.authentication || "ON_INSTALL",
      },
      category: p.category.en,
    })),
  };
}

function codexPlugin() {
  const p = plugins[0];
  const codex = src.codexMeta || {};
  return {
    name: P.id,
    version: p ? p.version : "0.0.0",
    description: P.tagline.en,
    author: {
      name: P.author.name,
      email: P.author.email,
      url: P.author.website,
    },
    homepage,
    repository: repoUrl,
    license: P.license.label,
    keywords: P.keywords,
    skills: codex.skills || "./.scale/skills/",
    interface: {
      displayName: codex.displayName || P.name.en,
      shortDescription: codex.shortDescription || "Executable AI workflow gates",
      longDescription: P.description.en,
      developerName: "hongmaple",
      category: p ? p.category.en : "Developer Tools",
      capabilities: codex.capabilities || ["Interactive", "Write"],
      websiteURL: codex.websiteURL || "https://scale-engine.hongmaple.top/",
      defaultPrompt: codex.defaultPrompt || [
        "Inspect project governance status and run SCALE preflight checks",
        "Plan and verify a feature using SCALE define-plan-build-verify workflow",
        "Audit repository skills, rules, and engineering standards with SCALE",
      ],
    },
  };
}

const BUILDERS = {
  "marketplace.json": rootMarketplace,
  ".claude-plugin/marketplace.json": claudeMarketplace,
  ".claude-plugin/plugin.json": claudePlugin,
  ".antigravity-plugin/marketplace.json": antigravityMarketplace,
  ".agents/plugins/marketplace.json": codexMarketplace,
  ".codex-plugin/plugin.json": codexPlugin,
};

function badge(label, message, color) {
  const enc = (s) => encodeURIComponent(String(s).replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_"));
  return `https://img.shields.io/badge/${enc(label)}-${enc(message)}-${color}.svg`;
}

// LISTING 位于 catalog/ 下：仓库内相对链接需加 ../ 前缀，绝对 URL 原样保留。
// 这样 scale 的 markdown-link-health 等门禁也能通过。
function docLink(ref) {
  if (/^(https?:|mailto:|#)/i.test(ref)) return ref;
  return `../${ref.replace(/^\.\//, "")}`;
}

function listingDoc(locale) {
  const t = (pair) => (locale === "zh" ? pair.zh : pair.en);
  const L = locale === "zh";
  const lines = [];
  lines.push(`# ${t(P.name)}`);
  lines.push("");
  lines.push(`> ${t(P.tagline)}`);
  lines.push("");
  lines.push(`**${L ? "作者" : "Author"}：** ${P.author.name} · [${P.author.website}](${P.author.website}) · ${P.author.email}`);
  lines.push("");
  lines.push(`[${L ? "简体中文" : "English"}](${L ? "LISTING.md" : "LISTING.en.md"}) · [${L ? "在线文档" : "Docs"}](${P.links.docs}) · [${L ? "使用教程" : "Tutorials"}](${P.links.tutorials}) · [GitHub](${repoUrl})`);
  lines.push("");
  lines.push(`[![License](${badge("License", P.license.label.split("（")[0], "10b981")})](${P.license.url})`);
  lines.push(`[![i18n](${badge("i18n", "zh | en", "0ea5e9")})](${P.links.docs})`);
  lines.push(`[![Node.js](${badge("Node.js", ">= 22", "339933")})](https://nodejs.org/)`);
  lines.push(`[![Star](${badge("GitHub Star", P.id, "f59e0b")})](${P.star.repo})`);
  lines.push("");
  lines.push(`## ${L ? "这是什么" : "What it is"}`);
  lines.push("");
  lines.push(t(P.description));
  lines.push("");
  lines.push(`## ${L ? "为什么用它" : "Why use it"}`);
  lines.push("");
  for (const h of t(P.highlights)) lines.push(`- ${h}`);
  lines.push("");
  if (screenshots.length) {
    lines.push(`## ${L ? "界面预览" : "Screenshots"}`);
    lines.push("");
    for (const s of screenshots) {
      lines.push(`<p align="center"><img src="${s.url}" alt="${t(s.alt)}" width="720"/></p>`);
      lines.push("");
      lines.push(`<sub>${t(s.alt)}</sub>`);
      lines.push("");
    }
  }
  lines.push(`## ${L ? "插件一览" : "Plugins"}`);
  lines.push("");
  for (const p of plugins) {
    lines.push(`### ${t(p.displayName)} \`${p.name}\``);
    lines.push("");
    lines.push(`> ${t(p.tagline)}`);
    lines.push("");
    lines.push(t(p.description));
    lines.push("");
    lines.push(`- **${L ? "能力" : "Features"}**：${t(p.features).join(" · ")}`);
    lines.push(`- **${L ? "规模" : "Scale"}**：${t(p.stats)}`);
    lines.push(`- **${L ? "分类" : "Category"}**：${t(p.category)}`);
    lines.push(`- **npm**：\`${p.npm}\` · [${L ? "文档" : "README"}](${docLink(p.links.readme)})`);
    lines.push("");
    if (p.screenshots?.length) {
      for (const s of p.screenshots) {
        lines.push(`<img src="${rawUrl(s.file)}" alt="${t(s.alt)}" width="360"/>`);
        lines.push("");
      }
    }
  }
  lines.push(`## ${L ? "快速开始" : "Quick start"}`);
  lines.push("");
  lines.push(`1. ${L ? "要求" : "Requirements"}：${P.requirements.join(" / ")}`);
  lines.push(`2. ${L ? "安装" : "Install"}：\`npm i ${plugins[0]?.npm}\` ${L ? "（或按需安装单个插件）" : "(or install individual plugins)"}`);
  lines.push(`3. ${L ? "按" : "Follow the"} [${L ? "教程" : "tutorials"}](${P.links.tutorials}) ${L ? "接入你的 Agent 宿主。" : "to wire up your agent host."}`);
  lines.push("");
  lines.push(`## ${L ? "社区 / Community" : "Community"}`);
  lines.push("");
  lines.push(`- **${L ? "开源协议" : "License"}**：[${P.license.label}](${P.license.url})`);
  lines.push(`- **${L ? "知识库" : "Docs"}**：[${P.links.docs}](${P.links.docs})`);
  lines.push(`- **${L ? "问题反馈" : "Issues"}**：[${P.links.issues}](${P.links.issues})`);
  lines.push(`- **${L ? "微信公众号" : "WeChat Official"}**：${P.author.wechatOfficial} · **${L ? "微信" : "WeChat"}**：${P.author.wechat} · **QQ**：${P.author.qq}（${L ? "群" : "Group"} ${P.author.qqGroup}，${L ? "仅限技术交流" : "tech talks only"}）`);
  lines.push(`- **Bilibili**：${P.author.bilibili} · **X**：${P.author.x}`);
  lines.push("");
  lines.push(`> ⭐ **${t(P.star.message)}**`);
  lines.push("");
  lines.push(`> [⭐ Star ${P.id} on GitHub](${P.star.repo})`);
  lines.push("");
  return lines.join("\n");
}

const all = {};
for (const rel of platforms) {
  const build = BUILDERS[rel];
  if (!build) {
    console.error(`未知平台载体：${rel}（位于 source.platforms）`);
    process.exit(1);
  }
  all[rel] = `${JSON.stringify(build(), null, 2)}\n`;
}
all["catalog/LISTING.md"] = listingDoc("zh");
all["catalog/LISTING.en.md"] = listingDoc("en");

let failed = false;
for (const [rel, content] of Object.entries(all)) {
  const abs = join(ROOT, rel);
  if (checkOnly) {
    const current = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    if (current !== content) {
      console.error(`✗ ${rel} 与 catalog/source.json 不一致，请运行 npm run marketplace:sync`);
      failed = true;
    } else {
      console.log(`✓ ${rel}`);
    }
  } else {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
    console.log(`→ ${rel}`);
  }
}

if (checkOnly) {
  if (failed) process.exit(1);
  console.log(`平台清单与展示文档均与源一致（${Object.keys(all).length} 个产物）`);
} else {
  console.log(`已生成 ${Object.keys(all).length} 个产物（源：catalog/source.json）`);
}
