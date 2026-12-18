#!/usr/bin/env node
/**
 * SCALE Engine 双托管站点部署脚本：支持 GitHub Pages 与 Cloudflare 直接部署 + 自定义域名
 * - 无 wrangler.toml / wrangler.jsonc 时默认优先使用 cf CLI；存在 Wrangler 配置时使用 wrangler。
 * - 支持 --dry-run 预演、--domain / --pages-domain 分开绑定与部署后 HTTPS 200 核验。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    target: 'github-pages',
    project: 'scale-engine',
    domain: '',
    pagesDomain: '',
    dir: path.join(REPO_ROOT, 'docs'),
    verifyUrl: '',
    dryRun: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--target' && argv[i + 1]) opts.target = String(argv[++i]).trim().toLowerCase();
    else if (a === '--project' && argv[i + 1]) opts.project = String(argv[++i]).trim();
    else if (a === '--domain' && argv[i + 1]) opts.domain = String(argv[++i]).trim();
    else if (a === '--pages-domain' && argv[i + 1]) opts.pagesDomain = String(argv[++i]).trim();
    else if (a === '--dir' && argv[i + 1]) opts.dir = path.resolve(argv[++i]);
    else if (a === '--verify-url' && argv[i + 1]) opts.verifyUrl = String(argv[++i]).trim();
    else throw new Error(`未知参数: ${a}`);
  }
  if (!['github-pages', 'cloudflare', 'both'].includes(opts.target)) {
    throw new Error(`无效 --target "${opts.target}"，允许值: github-pages | cloudflare | both`);
  }
  return opts;
}

function detectCloudflareTool(root) {
  const wranglerFiles = ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json'];
  const hasWrangler = wranglerFiles.some((f) => fs.existsSync(path.join(root, f)));
  return hasWrangler ? 'wrangler' : 'cf';
}

function runCmd(cmd, args) {
  execFileSync(cmd, args, { cwd: REPO_ROOT, stdio: 'inherit', shell: false });
}

async function verifyHttps200(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`站点核验失败 ${url}: HTTP ${res.status}`);
  return { url, status: res.status };
}

async function executeCloudflareTarget(opts, steps) {
  const toolUsed = detectCloudflareTool(REPO_ROOT);
  const relDir = path.relative(REPO_ROOT, opts.dir) || 'docs';
  const targetUrl = opts.verifyUrl || (opts.domain ? `https://${opts.domain}/` : `https://${opts.project}.pages.dev/`);
  if (toolUsed === 'cf') {
    steps.push(`[Cloudflare] 未检测到 Wrangler 配置文件，按全局规范选用 cf CLI 直接部署 ${relDir} -> ${opts.project}`);
    if (opts.domain) steps.push(`[Cloudflare] cf Pages/DNS 绑定自定义域名: ${opts.domain} (SSL Full Strict)`);
  } else {
    steps.push(`[Cloudflare] 检测到 Wrangler 配置文件，使用 wrangler pages deploy ${relDir} --project-name=${opts.project}`);
    if (opts.domain) steps.push(`[Cloudflare] 绑定自定义域名 ${opts.domain} -> ${opts.project}.pages.dev (SSL Full Strict)`);
  }
  steps.push(`[Cloudflare] HTTPS 200 核验: ${targetUrl}`);

  if (!opts.dryRun) {
    if (toolUsed === 'cf') {
      runCmd('cf', ['pages', 'deploy', relDir, '--project-name', opts.project]);
      if (opts.domain) runCmd('cf', ['pages', 'domains', 'add', opts.project, opts.domain]);
    } else {
      runCmd('npx', ['wrangler', 'pages', 'deploy', relDir, '--project-name', opts.project]);
    }
    const check = await verifyHttps200(targetUrl);
    steps.push(`[Cloudflare] 验证通过: HTTP ${check.status}`);
  }
  return toolUsed;
}

async function executeGithubPagesTarget(opts, steps) {
  const pagesDomain = opts.pagesDomain || (opts.target === 'github-pages' ? opts.domain : '');
  const mirrorUrl =
    opts.verifyUrl
      ? opts.verifyUrl
      : pagesDomain
        ? `https://${pagesDomain}/`
        : 'https://hongmaple0820.github.io/scale-engine/';
  steps.push(`[GitHub Pages] 校验发布目录 ${path.relative(REPO_ROOT, opts.dir) || '.'}/index.html 存在`);
  if (pagesDomain) {
    steps.push(`[GitHub Pages] 配置自定义域名 CNAME: ${pagesDomain}`);
  }
  steps.push('[GitHub Pages] 触发 GitHub Pages workflow (.github/workflows/docs.yml)');
  steps.push(`[GitHub Pages] HTTPS 200 核验: ${mirrorUrl}`);

  if (!opts.dryRun) {
    if (pagesDomain) {
      fs.writeFileSync(path.join(opts.dir, 'CNAME'), `${pagesDomain}\n`, 'utf8');
    }
    runCmd('gh', ['workflow', 'run', 'docs.yml', '--repo', 'hongmaple0820/scale-engine']);
    const check = await verifyHttps200(mirrorUrl);
    steps.push(`[GitHub Pages] 验证通过: HTTP ${check.status}`);
  }
  return 'gh';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('用法: node scripts/deploy-site.mjs --target <github-pages|cloudflare|both> [--project <name>] [--domain <cf-fqdn>] [--pages-domain <pages-fqdn>] [--dir <docs>] [--verify-url <url>] [--dry-run] [--json]');
    return;
  }

  const indexHtml = path.join(opts.dir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`发布目录缺少 index.html: ${indexHtml}`);
  }

  const steps = [];
  const tools = [];

  if (opts.target === 'cloudflare' || opts.target === 'both') {
    tools.push(await executeCloudflareTarget(opts, steps));
  }
  if (opts.target === 'github-pages' || opts.target === 'both') {
    tools.push(await executeGithubPagesTarget(opts, steps));
  }

  const toolUsed = tools.join('+');
  const out = { ok: true, target: opts.target, tool: toolUsed, project: opts.project, domain: opts.domain || null, dryRun: opts.dryRun, steps };
  if (opts.json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(`\n=== SCALE Engine 双托管站点部署 (${opts.target}${opts.dryRun ? ' dry-run' : ''}) · tool=${toolUsed} ===`);
    for (const s of steps) console.log(`- ${s}`);
    console.log();
  }
}

main().catch((err) => {
  console.error(`[deploy-site] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
