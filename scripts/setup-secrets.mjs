#!/usr/bin/env node
/**
 * Cloudflare Pages GitHub Actions Secrets 一键初始化脚本（零 npm 依赖 ESM，Node >= 18）
 *
 * 自动完成：
 *   1. 从本机 Git Credential Manager（回退 gh auth token）获取 GitHub 授权并核验 repo admin 权限；
 *   2. 终端隐藏输入用户创建的 Cloudflare Custom API Token（无回显，不经 argv 传参）；
 *   3. 校验 Token 并自动获取 Cloudflare Account ID；
 *   4. 拉取仓库 GitHub Actions 公钥 + PyNaCl SealedBox 加密写入：
 *      - CLOUDFLARE_API_TOKEN
 *      - CLOUDFLARE_ACCOUNT_ID
 *   5. 自动触发 Deploy to Cloudflare Pages 工作流（workflow_dispatch）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_WORKFLOW = 'deploy-cloudflare-pages.yml';
const DEFAULT_REF = 'master';
const DEFAULT_DOMAIN = 'scale-engine.hongmaple.top';
const GITHUB_API_BASE = 'https://api.github.com';
const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

const PYNACL_ENCRYPT_PY = [
  'import base64, json, sys',
  'from nacl import encoding, public',
  'payload = json.loads(sys.stdin.read())',
  'pk = public.PublicKey(payload["public_key"].encode("utf-8"), encoding.Base64Encoder())',
  'box = public.SealedBox(pk)',
  'encrypted = box.encrypt(payload["value"].encode("utf-8"))',
  'print(base64.b64encode(encrypted).decode("utf-8"))',
].join('\n');

export function parseArgs(argv) {
  const opts = {
    repo: '',
    workflow: DEFAULT_WORKFLOW,
    ref: DEFAULT_REF,
    accountId: '',
    domain: DEFAULT_DOMAIN,
    prompt: false,
    dryRun: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--prompt') opts.prompt = true;
    else if (a === '--no-domain') opts.domain = '';
    else if (a === '--repo' && argv[i + 1]) opts.repo = String(argv[++i]).trim();
    else if (a.startsWith('--repo=')) opts.repo = a.slice('--repo='.length).trim();
    else if (a === '--workflow' && argv[i + 1]) opts.workflow = String(argv[++i]).trim();
    else if (a.startsWith('--workflow=')) opts.workflow = a.slice('--workflow='.length).trim();
    else if (a === '--ref' && argv[i + 1]) opts.ref = String(argv[++i]).trim();
    else if (a.startsWith('--ref=')) opts.ref = a.slice('--ref='.length).trim();
    else if (a === '--account-id' && argv[i + 1]) opts.accountId = String(argv[++i]).trim();
    else if (a.startsWith('--account-id=')) opts.accountId = a.slice('--account-id='.length).trim();
    else if (a === '--domain' && argv[i + 1]) opts.domain = String(argv[++i]).trim();
    else if (a.startsWith('--domain=')) opts.domain = a.slice('--domain='.length).trim();
    else throw new Error(`未知参数: ${a}`);
  }
  if (opts.domain.toLowerCase() === 'none') opts.domain = '';
  return opts;
}

export function parseGithubRepoFromRemote(remoteUrl) {
  const raw = String(remoteUrl || '').trim();
  if (!raw) throw new Error('git remote origin 为空');
  const httpsMatch = /^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(raw);
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2]}`;
  const sshMatch = /^git@github\.com:([^/]+)\/([^/?#]+?)(?:\.git)?$/i.exec(raw);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`;
  const sshUrlMatch = /^ssh:\/\/git@github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(raw);
  if (sshUrlMatch) return `${sshUrlMatch[1]}/${sshUrlMatch[2]}`;
  throw new Error(`无法从 origin 解析 GitHub 仓库: ${raw}`);
}

export function detectRepo(cwd = REPO_ROOT, execFileSyncImpl = execFileSync) {
  const url = String(
    execFileSyncImpl('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8', shell: false }),
  ).trim();
  return parseGithubRepoFromRemote(url);
}

export function getGithubTokenFromGcm({ cwd = REPO_ROOT, execFileSyncImpl = execFileSync } = {}) {
  try {
    const out = execFileSyncImpl('git', ['credential', 'fill'], {
      cwd,
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
      shell: false,
    });
    for (const line of String(out || '').split(/\r?\n/)) {
      if (line.startsWith('password=')) {
        const val = line.slice('password='.length).trim();
        if (val) return { token: val, source: 'git-credential-manager' };
      }
    }
  } catch {
    // Fallback to gh CLI auth token below
  }
  try {
    const val = String(
      execFileSyncImpl('gh', ['auth', 'token'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
      }),
    ).trim();
    if (val) return { token: val, source: 'gh-cli' };
  } catch {
    // Handled below
  }
  throw new Error('未能从本机 Git Credential Manager 或 gh CLI 获取 GitHub 授权，请先完成 git/gh 登录');
}

export function findPyNaClCommand({ execFileSyncImpl = execFileSync } = {}) {
  const candidates = [
    ['py', ['-3.12']],
    ['py', ['-3']],
    ['python3', []],
    ['python', []],
  ];
  for (const [cmd, prefixArgs] of candidates) {
    try {
      execFileSyncImpl(cmd, [...prefixArgs, '-c', 'import nacl.public'], {
        stdio: 'ignore',
        shell: false,
      });
      return { cmd, prefixArgs };
    } catch {
      // Try next Python candidate
    }
  }
  throw new Error('未找到安装 PyNaCl (nacl.public) 的 Python 解释器；请运行 py -3.12 -m pip install pynacl');
}

export function encryptSecretWithPyNaCl({
  publicKeyBase64,
  secretValue,
  pyCmd,
  execFileSyncImpl = execFileSync,
}) {
  if (!publicKeyBase64) throw new Error('encryptSecretWithPyNaCl requires publicKeyBase64');
  if (!secretValue) throw new Error('encryptSecretWithPyNaCl requires secretValue');
  const resolved = pyCmd || findPyNaClCommand({ execFileSyncImpl });
  const encrypted = execFileSyncImpl(resolved.cmd, [...resolved.prefixArgs, '-c', PYNACL_ENCRYPT_PY], {
    input: JSON.stringify({ public_key: publicKeyBase64, value: secretValue }),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
  });
  const trimmed = String(encrypted || '').trim();
  if (!trimmed) throw new Error('PyNaCl 加密结果为空');
  return trimmed;
}

function githubHeaders(ghToken) {
  return {
    Authorization: `Bearer ${ghToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'scale-engine-setup-secrets',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function fetchGithubAdminAndPublicKey({
  repo,
  ghToken,
  fetchImpl = globalThis.fetch,
}) {
  if (!repo || !repo.includes('/')) throw new Error(`无效 GitHub 仓库: ${repo}`);
  const repoRes = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}`, { headers: githubHeaders(ghToken) });
  if (!repoRes.ok) {
    throw new Error(`查询仓库 ${repo} 失败: HTTP ${repoRes.status}`);
  }
  const repoData = await repoRes.json();
  if (!repoData?.permissions?.admin) {
    throw new Error(`当前 GitHub 授权对 ${repo} 缺少 repo admin 权限，无法写入 Actions Secrets`);
  }

  const keyRes = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/actions/secrets/public-key`, {
    headers: githubHeaders(ghToken),
  });
  if (!keyRes.ok) {
    throw new Error(`获取 ${repo} Actions 公钥失败: HTTP ${keyRes.status}`);
  }
  const keyData = await keyRes.json();
  if (!keyData?.key_id || !keyData?.key) {
    throw new Error('GitHub Actions 公钥响应缺少 key_id 或 key');
  }
  return { keyId: keyData.key_id, publicKey: keyData.key };
}

export async function verifyCloudflareTokenAndAccount({
  token,
  accountId = '',
  fetchImpl = globalThis.fetch,
}) {
  const cleanVal = String(token || '').trim();
  if (!cleanVal) throw new Error('Cloudflare API Token 不能为空');
  const headers = {
    Authorization: `Bearer ${cleanVal}`,
    'Content-Type': 'application/json',
  };

  const verifyRes = await fetchImpl(`${CLOUDFLARE_API_BASE}/user/tokens/verify`, { headers });
  const verifyJson = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok || !verifyJson?.success) {
    throw new Error(`Cloudflare API Token 校验失败: HTTP ${verifyRes.status}`);
  }

  const acctRes = await fetchImpl(`${CLOUDFLARE_API_BASE}/accounts?page=1&per_page=20`, { headers });
  const acctJson = await acctRes.json().catch(() => ({}));
  const accounts = Array.isArray(acctJson?.result) ? acctJson.result : [];
  if (!acctRes.ok || !acctJson?.success || accounts.length === 0) {
    throw new Error(`无法读取 Cloudflare Account 列表（请确认勾选 Account Settings -> Read）: HTTP ${acctRes.status}`);
  }

  if (accountId) {
    const matched = accounts.find((a) => a.id === accountId);
    if (!matched) {
      throw new Error(`指定的 --account-id (${accountId}) 不在当前授权可访问账号列表中`);
    }
    return { accountId: matched.id, accountName: matched.name || '', tokenStatus: verifyJson?.result?.status || 'active' };
  }

  if (accounts.length > 1) {
    const choices = accounts.map((a) => `${a.name || 'unnamed'} (${a.id})`).join(', ');
    throw new Error(`检测到多个 Cloudflare 账号，请通过 --account-id 指定: ${choices}`);
  }

  return {
    accountId: accounts[0].id,
    accountName: accounts[0].name || '',
    tokenStatus: verifyJson?.result?.status || 'active',
  };
}

export async function putGithubRepoSecret({
  repo,
  name,
  encryptedValue,
  keyId,
  ghToken,
  fetchImpl = globalThis.fetch,
}) {
  const res = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/actions/secrets/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { ...githubHeaders(ghToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ encrypted_value: encryptedValue, key_id: keyId }),
  });
  if (res.status !== 201 && res.status !== 204) {
    throw new Error(`写入 Secret ${name} 失败: HTTP ${res.status}`);
  }
  return { name, stored: true, status: res.status };
}

export async function putGithubRepoVariable({
  repo,
  name,
  value,
  ghToken,
  fetchImpl = globalThis.fetch,
}) {
  const patchRes = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/actions/variables/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    headers: { ...githubHeaders(ghToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, value }),
  });
  if (patchRes.status === 204 || patchRes.status === 200) {
    return { name, value, stored: true, status: patchRes.status, updated: true };
  }
  if (patchRes.status !== 404) {
    throw new Error(`更新 Variable ${name} 失败: HTTP ${patchRes.status}`);
  }
  const postRes = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/actions/variables`, {
    method: 'POST',
    headers: { ...githubHeaders(ghToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, value }),
  });
  if (postRes.status !== 201 && postRes.status !== 204) {
    throw new Error(`创建 Variable ${name} 失败: HTTP ${postRes.status}`);
  }
  return { name, value, stored: true, status: postRes.status, created: true };
}

export async function dispatchGithubWorkflow({
  repo,
  workflow = DEFAULT_WORKFLOW,
  ref = DEFAULT_REF,
  ghToken,
  fetchImpl = globalThis.fetch,
}) {
  const res = await fetchImpl(
    `${GITHUB_API_BASE}/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
    {
      method: 'POST',
      headers: { ...githubHeaders(ghToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref }),
    },
  );
  if (res.status !== 204) {
    throw new Error(`触发工作流 ${workflow} 失败: HTTP ${res.status}`);
  }
  return { workflow, ref, triggered: true };
}

export async function readHiddenInput(promptText) {
  if (!process.stdin.isTTY) {
    return new Promise((resolve, reject) => {
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
      });
      process.stdin.on('end', () => resolve(buf.trim()));
      process.stdin.on('error', reject);
    });
  }

  return new Promise((resolve, reject) => {
    process.stdout.write(promptText);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // Ignore rawMode restore errors
      }
      stdin.pause();
    };

    const onData = (ch) => {
      if (ch === '\u0003') {
        cleanup();
        process.stdout.write('\n已取消输入。\n');
        process.exit(130);
      }
      if (ch === '\r' || ch === '\n') {
        cleanup();
        process.stdout.write('\n');
        resolve(value.trim());
        return;
      }
      if (ch === '\u0008' || ch === '\u007f') {
        value = value.slice(0, -1);
        return;
      }
      value += ch;
    };

    stdin.on('data', onData);
    stdin.once('error', (err) => {
      cleanup();
      reject(err);
    });
  });
}

function printTokenGuide() {
  console.log('\n[setup-secrets] Cloudflare Custom API Token 最小权限清单：');
  console.log('  Cloudflare 控制台 -> My Profile -> API Tokens -> Create Token -> Create Custom Token');
  console.log('  - 必需：Account -> Cloudflare Pages -> Edit');
  console.log('  - 必需：Account -> Account Settings -> Read');
  console.log('  - 可选（自动管子域名 DNS / 绑定）：Zone -> DNS -> Edit、Zone -> Zone -> Read');
  console.log('  - Account resources：包含你的目标账号\n');
}

export async function runSetupSecrets(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(
      '用法: node scripts/setup-secrets.mjs [--repo owner/name] [--workflow deploy-cloudflare-pages.yml] [--ref master] [--account-id id] [--domain scale-engine.hongmaple.top|--no-domain] [--prompt] [--dry-run] [--json]',
    );
    return { ok: true, help: true };
  }

  const repo = opts.repo || detectRepo(REPO_ROOT);
  const { token: ghToken, source: ghSource } = getGithubTokenFromGcm({ cwd: REPO_ROOT });
  const pyCmd = findPyNaClCommand();
  const { keyId, publicKey } = await fetchGithubAdminAndPublicKey({ repo, ghToken });

  if (opts.dryRun) {
    const encFirst = encryptSecretWithPyNaCl({
      publicKeyBase64: publicKey,
      secretValue: 'dry run cloudflare api credential placeholder',
      pyCmd,
    });
    const encSecond = encryptSecretWithPyNaCl({
      publicKeyBase64: publicKey,
      secretValue: 'dry run cloudflare account id placeholder',
      pyCmd,
    });
    const summary = {
      ok: true,
      dryRun: true,
      repo,
      ghSource,
      adminVerified: true,
      keyId,
      pythonCommand: `${pyCmd.cmd} ${pyCmd.prefixArgs.join(' ')}`.trim(),
      encryptedLengths: {
        CLOUDFLARE_API_TOKEN: encFirst.length,
        CLOUDFLARE_ACCOUNT_ID: encSecond.length,
      },
      customDomain: opts.domain || null,
      tokenSource: opts.prompt ? 'prompt (--prompt)' : (process.env.CLOUDFLARE_API_TOKEN ? 'env:CLOUDFLARE_API_TOKEN' : 'prompt'),
      uploaded: false,
      workflowTriggered: false,
    };
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(`[setup-secrets] dry-run 通过 (${repo})`);
      console.log(`- GitHub API 可达 · 授权来源=${ghSource} · repo admin 校验通过`);
      console.log(`- Actions 公钥获取成功: key_id=${keyId}`);
      console.log(`- PyNaCl 加密成功 (${summary.pythonCommand}): CLOUDFLARE_API_TOKEN(${encFirst.length}B), CLOUDFLARE_ACCOUNT_ID(${encSecond.length}B)`);
      console.log(`- Token 来源=${summary.tokenSource} · 自定义域名=${opts.domain || '(未启用)'}`);
      console.log('- 未上传任何 Secret，未触发任何 workflow');
    }
    return summary;
  }

  let cfCredential = opts.prompt ? '' : String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const tokenSource = cfCredential ? 'env:CLOUDFLARE_API_TOKEN' : (opts.prompt ? 'prompt (--prompt)' : 'prompt');
  if (cfCredential) {
    console.log('[setup-secrets] 已从当前终端环境变量 CLOUDFLARE_API_TOKEN 读取凭据（不回显明文）');
  } else {
    printTokenGuide();
    cfCredential = await readHiddenInput('请粘贴 Cloudflare API Token（隐藏输入，回车确认）: ');
  }
  const preferredAccountId = opts.accountId || (opts.prompt ? '' : String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim());
  const cfInfo = await verifyCloudflareTokenAndAccount({ token: cfCredential, accountId: preferredAccountId });

  const encFirst = encryptSecretWithPyNaCl({ publicKeyBase64: publicKey, secretValue: cfCredential, pyCmd });
  const encSecond = encryptSecretWithPyNaCl({
    publicKeyBase64: publicKey,
    secretValue: cfInfo.accountId,
    pyCmd,
  });

  await putGithubRepoSecret({ repo, name: 'CLOUDFLARE_API_TOKEN', encryptedValue: encFirst, keyId, ghToken });
  console.log('[setup-secrets] CLOUDFLARE_API_TOKEN: secret stored');
  await putGithubRepoSecret({ repo, name: 'CLOUDFLARE_ACCOUNT_ID', encryptedValue: encSecond, keyId, ghToken });
  console.log('[setup-secrets] CLOUDFLARE_ACCOUNT_ID: secret stored');

  let domainStored = false;
  if (opts.domain) {
    await putGithubRepoVariable({ repo, name: 'CLOUDFLARE_PAGES_DOMAIN', value: opts.domain, ghToken });
    domainStored = true;
    console.log(`[setup-secrets] CLOUDFLARE_PAGES_DOMAIN: variable stored (${opts.domain})`);
  }

  let workflowTriggered = false;
  if (fs.existsSync(path.join(REPO_ROOT, '.github', 'workflows', opts.workflow))) {
    await dispatchGithubWorkflow({ repo, workflow: opts.workflow, ref: opts.ref, ghToken });
    workflowTriggered = true;
    console.log(`[setup-secrets] ${opts.workflow}: workflow triggered (${opts.ref})`);
  } else {
    console.log(`[setup-secrets] 未找到工作流文件 .github/workflows/${opts.workflow}，跳过触发`);
  }

  const out = {
    ok: true,
    dryRun: false,
    repo,
    tokenSource,
    accountId: cfInfo.accountId,
    secretsStored: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    customDomain: opts.domain || null,
    domainStored,
    workflow: opts.workflow,
    workflowTriggered,
  };
  if (opts.json) console.log(JSON.stringify(out, null, 2));
  return out;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runSetupSecrets().catch((err) => {
    console.error(`[setup-secrets] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
