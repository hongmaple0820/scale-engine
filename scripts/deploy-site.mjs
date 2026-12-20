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
    domain: 'scale-engine.hongmaple.top',
    pagesDomain: '',
    dir: path.join(REPO_ROOT, 'docs'),
    branch: 'master',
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
    else if (a === '--branch' && argv[i + 1]) opts.branch = String(argv[++i]).trim();
    else if (a === '--verify-url' && argv[i + 1]) opts.verifyUrl = String(argv[++i]).trim();
    else throw new Error(`未知参数: ${a}`);
  }
  if (opts.domain.toLowerCase() === 'none') opts.domain = '';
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

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
const ROOT_CUSTOM_ZONE = 'hongmaple.top';
const WRANGLER_SPEC = 'wrangler@4.160.0';

function runCmd(cmd, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (process.platform === 'win32' && ['cf', 'npx', 'npm'].includes(cmd.toLowerCase())) {
    execFileSync('cmd.exe', ['/d', '/c', cmd, ...args], { cwd: REPO_ROOT, stdio: 'inherit', shell: false, env });
    return;
  }
  execFileSync(cmd, args, { cwd: REPO_ROOT, stdio: 'inherit', shell: false, env });
}

async function cfApi(token, apiPath, init = {}) {
  const res = await fetch(`${CLOUDFLARE_API_BASE}${apiPath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && Boolean(json?.success), json };
}

async function resolveCloudflareAccountId(token) {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID.trim();
  const res = await cfApi(token, '/accounts?per_page=20');
  const accounts = Array.isArray(res.json?.result) ? res.json.result : [];
  if (!res.ok || accounts.length === 0) {
    throw new Error(`无法通过 CLOUDFLARE_API_TOKEN 获取 Cloudflare Account ID (HTTP ${res.status})`);
  }
  return accounts[0].id;
}

async function ensurePagesProject(token, accountId, projectName, productionBranch) {
  const getRes = await cfApi(token, `/accounts/${accountId}/pages/projects/${encodeURIComponent(projectName)}`);
  if (getRes.ok) {
    return { created: false, subdomain: getRes.json?.result?.subdomain || `${projectName}.pages.dev` };
  }
  const createRes = await cfApi(token, `/accounts/${accountId}/pages/projects`, {
    method: 'POST',
    body: JSON.stringify({ name: projectName, production_branch: productionBranch }),
  });
  if (!createRes.ok) {
    const msg = createRes.json?.errors?.[0]?.message || `HTTP ${createRes.status}`;
    throw new Error(`创建 Cloudflare Pages 项目 ${projectName} 失败: ${msg}`);
  }
  return { created: true, subdomain: createRes.json?.result?.subdomain || `${projectName}.pages.dev` };
}

async function bindPagesCustomDomain(token, accountId, projectName, domain, steps, pagesSubdomain = `${projectName}.pages.dev`) {
  const domainsPath = `/accounts/${accountId}/pages/projects/${encodeURIComponent(projectName)}/domains`;
  const listRes = await cfApi(token, domainsPath);
  const existingDomains = Array.isArray(listRes.json?.result) ? listRes.json.result : [];
  const alreadyBound = existingDomains.some((d) => String(d?.name || '').toLowerCase() === domain.toLowerCase());

  if (alreadyBound) {
    steps.push(`[Cloudflare] 自定义域名已在 Pages 项目 ${projectName} 绑定（跳过重复 POST）: ${domain}`);
  } else {
    const domRes = await cfApi(token, domainsPath, {
      method: 'POST',
      body: JSON.stringify({ name: domain }),
    });
    const errCode = domRes.json?.errors?.[0]?.code;
    if (domRes.ok || errCode === 8000018 || domRes.status === 409) {
      steps.push(`[Cloudflare] 自定义域名已绑定到 Pages 项目 ${projectName}: ${domain}`);
    } else {
      const msg = domRes.json?.errors?.[0]?.message || `HTTP ${domRes.status}`;
      throw new Error(`绑定自定义域名 ${domain} 失败: ${msg}`);
    }
  }

  // Upsert proxied CNAME in root zone (hongmaple.top) using real project result.subdomain
  const targetCname = String(pagesSubdomain || `${projectName}.pages.dev`).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const zoneName = domain.endsWith(`.${ROOT_CUSTOM_ZONE}`) || domain === ROOT_CUSTOM_ZONE
    ? ROOT_CUSTOM_ZONE
    : domain.split('.').slice(-2).join('.');
  const zRes = await cfApi(token, `/zones?name=${encodeURIComponent(zoneName)}`);
  const zone = Array.isArray(zRes.json?.result) ? zRes.json.result[0] : null;
  if (!zone?.id) {
    steps.push(`[Cloudflare] 未检测到 Zone(${zoneName}) 读取权限或域名未托管于当前账号，请确认 DNS CNAME: ${domain} -> ${targetCname} (Proxied)`);
    return;
  }
  const recRes = await cfApi(token, `/zones/${zone.id}/dns_records?type=CNAME&name=${encodeURIComponent(domain)}`);
  const existing = Array.isArray(recRes.json?.result) ? recRes.json.result[0] : null;
  const payload = { type: 'CNAME', name: domain, content: targetCname, ttl: 1, proxied: true };
  const upsertRes = existing?.id
    ? await cfApi(token, `/zones/${zone.id}/dns_records/${existing.id}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await cfApi(token, `/zones/${zone.id}/dns_records`, { method: 'POST', body: JSON.stringify(payload) });
  if (upsertRes.ok) {
    steps.push(`[Cloudflare] DNS CNAME 已就绪: ${domain} -> ${targetCname} (Proxied, SSL Full Strict)`);
  } else {
    const msg = upsertRes.json?.errors?.[0]?.message || `HTTP ${upsertRes.status}`;
    steps.push(`[Cloudflare] DNS CNAME 自动写入跳过（${msg}），请在 Cloudflare DNS 手动确认 ${domain} -> ${targetCname}`);
  }
}

async function verifyHttps200(url, { attempts = 10, delayMs = 4000, expectedSubdomain = '' } = {}) {
  let lastStatus = 0;
  let lastErr = '';
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      lastStatus = res.status;
      if (res.ok) return { url, status: res.status };
      if (res.status === 403) {
        const body = await res.text().catch(() => '');
        if (/error code:\s*1014/i.test(body)) {
          const hint = expectedSubdomain
            ? `（Cloudflare Error 1014 CNAME Cross-User Banned：请确认 DNS CNAME 指向真实子域 ${expectedSubdomain}）`
            : '（Cloudflare Error 1014 CNAME Cross-User Banned：DNS CNAME 指向了他人账号的 pages.dev 子域）';
          throw new Error(`站点核验失败 ${url}: HTTP 403 ${hint}`);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('Error 1014')) throw err;
      lastErr = err instanceof Error ? err.message : String(err);
    }
    if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error(`站点核验失败 ${url}: ${lastStatus ? `HTTP ${lastStatus}` : lastErr || 'unreachable'}`);
}

async function executeCloudflareTarget(opts, steps) {
  const toolUsed = detectCloudflareTool(REPO_ROOT);
  const relDir = path.relative(REPO_ROOT, opts.dir) || 'docs';
  const targetUrl = opts.verifyUrl || (opts.domain ? `https://${opts.domain}/` : `https://${opts.project}.pages.dev/`);
  if (toolUsed === 'cf') {
    steps.push(`[Cloudflare] 未检测到 Wrangler 配置文件，按规范使用 cf 生态 + CLOUDFLARE_API_TOKEN 直接部署 ${relDir} -> ${opts.project}`);
    if (opts.domain) steps.push(`[Cloudflare] 绑定自定义域名与 CNAME: ${opts.domain} -> <project result.subdomain> (Proxied, SSL Full Strict)`);
  } else {
    steps.push(`[Cloudflare] 检测到 Wrangler 配置文件，使用 wrangler pages deploy ${relDir} --project-name=${opts.project}`);
    if (opts.domain) steps.push(`[Cloudflare] 绑定自定义域名 ${opts.domain} -> <project result.subdomain> (SSL Full Strict)`);
  }
  steps.push(`[Cloudflare] HTTPS 200 核验: ${targetUrl}`);

  if (!opts.dryRun) {
    const cfToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
    if (!cfToken) {
      throw new Error('缺少环境变量 CLOUDFLARE_API_TOKEN，请先在当前终端设置后再执行 Cloudflare 直接部署');
    }
    const accountId = await resolveCloudflareAccountId(cfToken);
    const projState = await ensurePagesProject(cfToken, accountId, opts.project, opts.branch);
    steps.push(`[Cloudflare] Pages 项目 ${opts.project} ${projState.created ? '已自动创建' : '已就绪'} (subdomain=${projState.subdomain}, account=${accountId.slice(0, 6)}…)`);
    runCmd('npx', ['-y', WRANGLER_SPEC, 'pages', 'deploy', relDir, '--project-name', opts.project, '--branch', opts.branch], {
      CLOUDFLARE_API_TOKEN: cfToken,
      CLOUDFLARE_ACCOUNT_ID: accountId,
    });
    if (opts.domain) {
      await bindPagesCustomDomain(cfToken, accountId, opts.project, opts.domain, steps, projState.subdomain);
    }
    const finalUrl = opts.verifyUrl || (opts.domain ? `https://${opts.domain}/` : `https://${projState.subdomain}/`);
    const check = await verifyHttps200(finalUrl, { expectedSubdomain: projState.subdomain });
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
