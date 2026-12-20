import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dispatchGithubWorkflow,
  encryptSecretWithPyNaCl,
  fetchGithubAdminAndPublicKey,
  parseArgs,
  parseGithubRepoFromRemote,
  putGithubRepoSecret,
  putGithubRepoVariable,
  verifyCloudflareTokenAndAccount,
} from './setup-secrets.mjs';

test('parseArgs handles scale-engine defaults and explicit flags', () => {
  const def = parseArgs([]);
  assert.equal(def.dryRun, false);
  assert.equal(def.prompt, false);
  assert.equal(def.domain, 'scale-engine.hongmaple.top');
  assert.equal(def.workflow, 'deploy-cloudflare-pages.yml');
  assert.equal(def.ref, 'master');

  const custom = parseArgs(['--repo', 'hongmaple0820/scale-engine', '--account-id=acct_1', '--prompt', '--no-domain', '--dry-run', '--json']);
  assert.equal(custom.repo, 'hongmaple0820/scale-engine');
  assert.equal(custom.accountId, 'acct_1');
  assert.equal(custom.prompt, true);
  assert.equal(custom.domain, '');
  assert.equal(custom.dryRun, true);
  assert.equal(custom.json, true);
});

test('parseGithubRepoFromRemote parses HTTPS and SSH remotes cleanly', () => {
  assert.equal(parseGithubRepoFromRemote('https://github.com/hongmaple0820/scale-engine.git'), 'hongmaple0820/scale-engine');
  assert.equal(parseGithubRepoFromRemote('git@github.com:hongmaple0820/scale-engine.git'), 'hongmaple0820/scale-engine');
  assert.throws(() => parseGithubRepoFromRemote('https://gitlab.com/a/b.git'), /无法从 origin 解析 GitHub 仓库/);
});

test('verifyCloudflareTokenAndAccount validates token and resolves single or selected account', async () => {
  const singleFetch = async (url) => {
    if (url.includes('/user/tokens/verify')) {
      return { ok: true, status: 200, json: async () => ({ success: true, result: { status: 'active' } }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, result: [{ id: 'acc_single', name: 'Main' }] }),
    };
  };
  const single = await verifyCloudflareTokenAndAccount({ token: 'cf-mock', fetchImpl: singleFetch });
  assert.equal(single.accountId, 'acc_single');

  const multiFetch = async (url) => {
    if (url.includes('/user/tokens/verify')) {
      return { ok: true, status: 200, json: async () => ({ success: true, result: { status: 'active' } }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        result: [
          { id: 'acc_1', name: 'One' },
          { id: 'acc_2', name: 'Two' },
        ],
      }),
    };
  };
  await assert.rejects(
    () => verifyCloudflareTokenAndAccount({ token: 'cf-mock', fetchImpl: multiFetch }),
    /--account-id/,
  );
  const selected = await verifyCloudflareTokenAndAccount({
    token: 'cf-mock',
    accountId: 'acc_2',
    fetchImpl: multiFetch,
  });
  assert.equal(selected.accountId, 'acc_2');
});

test('fetchGithubAdminAndPublicKey enforces repo admin permission', async () => {
  const nonAdminFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ permissions: { admin: false, push: true } }),
  });
  await assert.rejects(
    () => fetchGithubAdminAndPublicKey({ repo: 'hongmaple0820/scale-engine', ghToken: 'tok', fetchImpl: nonAdminFetch }),
    /缺少 repo admin 权限/,
  );

  const adminFetch = async (url) => {
    if (url.endsWith('/actions/secrets/public-key')) {
      return { ok: true, status: 200, json: async () => ({ key_id: 'kid_1', key: 'cGtfYmFzZTY0' }) };
    }
    return { ok: true, status: 200, json: async () => ({ permissions: { admin: true } }) };
  };
  const out = await fetchGithubAdminAndPublicKey({ repo: 'hongmaple0820/scale-engine', ghToken: 'tok', fetchImpl: adminFetch });
  assert.equal(out.keyId, 'kid_1');
  assert.equal(out.publicKey, 'cGtfYmFzZTY0');
});

test('encryptSecretWithPyNaCl passes input exclusively via stdin JSON and never via argv', () => {
  let capturedArgs = null;
  let capturedInput = '';
  const mockExec = (_cmd, args, opts) => {
    capturedArgs = args;
    capturedInput = opts.input;
    return 'encrypted_b64_payload\n';
  };
  const cipher = encryptSecretWithPyNaCl({
    publicKeyBase64: 'cGtfYmFzZTY0',
    secretValue: 'mock val for stdin check',
    pyCmd: { cmd: 'py', prefixArgs: ['-3.12'] },
    execFileSyncImpl: mockExec,
  });
  assert.equal(cipher, 'encrypted_b64_payload');
  assert.equal(capturedArgs.join(' ').includes('mock val'), false);
  assert.deepEqual(JSON.parse(capturedInput), {
    public_key: 'cGtfYmFzZTY0',
    value: 'mock val for stdin check',
  });
});

test('putGithubRepoSecret and dispatchGithubWorkflow handle success and HTTP failures', async () => {
  const putOk = await putGithubRepoSecret({
    repo: 'hongmaple0820/scale-engine',
    name: 'CLOUDFLARE_API_TOKEN',
    encryptedValue: 'abc',
    keyId: 'kid_1',
    ghToken: 'tok',
    fetchImpl: async () => ({ status: 204 }),
  });
  assert.equal(putOk.stored, true);

  await assert.rejects(
    () =>
      putGithubRepoSecret({
        repo: 'hongmaple0820/scale-engine',
        name: 'CLOUDFLARE_API_TOKEN',
        encryptedValue: 'abc',
        keyId: 'kid_1',
        ghToken: 'tok',
        fetchImpl: async () => ({ status: 403 }),
      }),
    /HTTP 403/,
  );

  const triggered = await dispatchGithubWorkflow({
    repo: 'hongmaple0820/scale-engine',
    workflow: 'deploy-cloudflare-pages.yml',
    ref: 'master',
    ghToken: 'tok',
    fetchImpl: async () => ({ status: 204 }),
  });
  assert.equal(triggered.triggered, true);

  const createdVar = await putGithubRepoVariable({
    repo: 'hongmaple0820/scale-engine',
    name: 'CLOUDFLARE_PAGES_DOMAIN',
    value: 'scale-engine.hongmaple.top',
    ghToken: 'tok',
    fetchImpl: async (_url, init) => ({ status: init.method === 'PATCH' ? 404 : 201 }),
  });
  assert.equal(createdVar.stored, true);
  assert.equal(createdVar.created, true);
});
