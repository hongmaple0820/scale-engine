import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import * as DashboardSecurity from '../../src/dashboard/DashboardSecurity.js'
import { safeRmSync } from '../helpers/fs.js'

const {
  assertDashboardSecurityConfig, computeDashboardActionFingerprint, DASHBOARD_CONFIRMATION_ENDPOINT,
  DASHBOARD_CONFIRMATION_HEADER, DashboardConfirmationStore, DashboardRateLimiter,
  dashboardAuthorizationAllows, hasValidDashboardBearerToken, isDashboardCriticalMutation,
  isDashboardHighRiskOperation, isDashboardLoopbackHost, isDashboardOriginAllowed,
  isDashboardHostAllowed, normalizeDashboardAllowedHosts, normalizeDashboardAllowedOrigins,
  parseDashboardScopedTokens, requiredDashboardScope, resolveDashboardAuthorization,
} = DashboardSecurity

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) safeRmSync(root) })

describe('Dashboard security primitives', () => {
  it('classifies loopback hosts without treating wildcard binds as local', () => {
    expect(isDashboardLoopbackHost('127.0.0.1')).toBe(true)
    expect(isDashboardLoopbackHost('::1')).toBe(true)
    expect(isDashboardLoopbackHost('localhost')).toBe(true)
    expect(isDashboardLoopbackHost('0.0.0.0')).toBe(false)
    expect(isDashboardLoopbackHost('192.168.1.10')).toBe(false)
    expect(isDashboardHostAllowed('attacker.example', '127.0.0.1')).toBe(false)
    expect(isDashboardHostAllowed('localhost:3210', '127.0.0.1')).toBe(true)
    expect(isDashboardHostAllowed('dashboard.example:443', '0.0.0.0', ['dashboard.example'])).toBe(true)
    expect(normalizeDashboardAllowedHosts('[2001:db8::10]')).toEqual(['2001:db8::10'])
    expect(isDashboardHostAllowed('[2001:db8::10]:443', '::', ['2001:db8::10'])).toBe(true)
    expect(isDashboardHostAllowed('[::1]:3210', '::1')).toBe(true)
    expect(isDashboardHostAllowed('trusted.example@attacker.example', '0.0.0.0', ['attacker.example'])).toBe(false)
    expect(isDashboardHostAllowed('dashboard.example/path', '0.0.0.0', ['dashboard.example'])).toBe(false)
    expect(isDashboardHostAllowed(' dashboard.example', '0.0.0.0', ['dashboard.example'])).toBe(false)
  })

  it('allows only same-origin or explicitly configured browser origins', () => {
    expect(isDashboardOriginAllowed('http://127.0.0.1:3210', 'http://127.0.0.1:3210/api/health')).toBe(true)
    expect(isDashboardOriginAllowed('https://evil.example', 'http://127.0.0.1:3210/api/health')).toBe(false)
    expect(isDashboardOriginAllowed('https://console.example', 'https://dashboard.internal/api/health', ['https://console.example'])).toBe(true)
  })

  it('requires explicit host allowlists for non-loopback binds', () => {
    expect(normalizeDashboardAllowedHosts('dashboard.example,localhost')).toEqual(['dashboard.example', 'localhost'])
    expect(normalizeDashboardAllowedHosts('')).toEqual([])
    expect(normalizeDashboardAllowedHosts(undefined)).toEqual([])
    expect(() => normalizeDashboardAllowedHosts('https://dashboard.example')).toThrow('hostnames or IP addresses')
    expect(() => normalizeDashboardAllowedHosts('*.example.com')).toThrow('hostnames or IP addresses')
  })

  it('requires exact HTTP(S) origins in the allowlist', () => {
    expect(normalizeDashboardAllowedOrigins('https://console.example,http://localhost:3210')).toEqual(['https://console.example', 'http://localhost:3210'])
    expect(() => normalizeDashboardAllowedOrigins('https://console.example/path')).toThrow('exact HTTP(S) origins')
  })

  it('allows scoped credentials to satisfy remote binding requirements without an admin token', () => {
    expect(() => assertDashboardSecurityConfig('0.0.0.0', undefined, ['localhost'])).toThrow('SCOPED_TOKENS')
    expect(() => assertDashboardSecurityConfig('0.0.0.0', undefined, ['localhost'], true)).not.toThrow()
    expect(() => assertDashboardSecurityConfig('127.0.0.1', undefined, ['dashboard.example'], true)).not.toThrow()
  })

  it('parses scoped bearer tokens and rejects malformed or duplicate credentials', () => {
    const token = 'a'.repeat(32)
    expect(parseDashboardScopedTokens(JSON.stringify([{ id: 'viewer', token, scopes: ['dashboard:read', 'agent-control:read'] }]))).toEqual([
      { id: 'viewer', token, scopes: ['dashboard:read', 'agent-control:read'] },
    ])
    expect(() => parseDashboardScopedTokens('{broken')).toThrow('JSON array')
    expect(() => parseDashboardScopedTokens(JSON.stringify([{ id: 'viewer', token: 'short', scopes: ['dashboard:read'] }]))).toThrow('at least 32 characters')
    expect(() => parseDashboardScopedTokens(JSON.stringify([
      { id: 'viewer', token, scopes: ['dashboard:read'] },
      { id: 'viewer', token: 'b'.repeat(32), scopes: ['dashboard:read'] },
    ]))).toThrow('unique')
  })

  it('maps Dashboard routes to least-privilege scopes', () => {
    expect(requiredDashboardScope('GET', '/api/health')).toBe('dashboard:read')
    expect(requiredDashboardScope('POST', '/api/agent-control/sessions/s1/messages')).toBe('agent-control:write')
    expect(requiredDashboardScope('GET', '/api/integrations/agent-connect')).toBe('integrations:read')
    expect(requiredDashboardScope('PUT', '/api/integrations/agent-connect')).toBe('integrations:admin')
    expect(requiredDashboardScope('POST', '/api/v1/bridges/register')).toBe('bridge:admin')
    expect(requiredDashboardScope('POST', '/api/v1/restart')).toBe('dashboard:admin')
    expect(requiredDashboardScope('POST', '/api/v1/reload')).toBe('dashboard:admin')
    expect(requiredDashboardScope('POST', '/api/v1/projects/demo/model')).toBe('agent-control:admin')
    expect(requiredDashboardScope('POST', '/api/v1/cron/nightly/exec')).toBe('tasks:admin')
    expect(requiredDashboardScope('POST', '/api/v1/governance/config/policy')).toBe('governance:admin')
    expect(requiredDashboardScope('POST', '/api/lessons/lesson-1/approve')).toBe('governance:admin')
    expect(requiredDashboardScope('POST', '/api/agent-control/sessions/s1/enable-local-executor')).toBe('agent-control:admin')
  })

  it('resolves scoped and admin bearer tokens without widening scoped permissions', () => {
    const adminToken = 'admin'.padEnd(32, 'x')
    const viewerToken = 'viewer'.padEnd(32, 'x')
    const scopedTokens = parseDashboardScopedTokens(JSON.stringify([{ id: 'viewer', token: viewerToken, scopes: ['dashboard:read'] }]))
    const viewer = resolveDashboardAuthorization('Bearer ' + viewerToken, adminToken, scopedTokens)
    const admin = resolveDashboardAuthorization('Bearer ' + adminToken, adminToken, scopedTokens)
    expect(viewer?.kind).toBe('scoped')
    expect(dashboardAuthorizationAllows(viewer!, 'dashboard:read')).toBe(true)
    expect(dashboardAuthorizationAllows(viewer!, 'agent-control:write')).toBe(false)
    expect(dashboardAuthorizationAllows(viewer!, 'agent-control:admin')).toBe(false)
    const agentAdmin = { principal: 'agent-admin', kind: 'scoped' as const, scopes: ['agent-control:admin'] as Array<'agent-control:admin'> }
    expect(dashboardAuthorizationAllows(agentAdmin, 'agent-control:read')).toBe(true)
    expect(dashboardAuthorizationAllows(agentAdmin, 'agent-control:write')).toBe(true)
    expect(dashboardAuthorizationAllows(agentAdmin, 'integrations:write')).toBe(false)
    expect(dashboardAuthorizationAllows(admin!, 'agent-control:write')).toBe(true)
  })

  it('enforces fixed-window request limits and resets expired buckets', () => {
    const limiter = new DashboardRateLimiter(2)
    expect(limiter.consume('principal:read', 2, 1000, 0)).toEqual({ allowed: true, retryAfterSeconds: 0 })
    expect(limiter.consume('principal:read', 2, 1000, 100)).toEqual({ allowed: true, retryAfterSeconds: 0 })
    expect(limiter.consume('principal:read', 2, 1000, 200)).toEqual({ allowed: false, retryAfterSeconds: 1 })
    expect(limiter.consume('principal:read', 2, 1000, 1000)).toEqual({ allowed: true, retryAfterSeconds: 0 })
  })

  it('compares bearer tokens without accepting missing or malformed values', () => {
    expect(hasValidDashboardBearerToken('Bearer abc', 'abc')).toBe(true)
    expect(hasValidDashboardBearerToken('Bearer ab', 'abc')).toBe(false)
    expect(hasValidDashboardBearerToken(undefined, 'abc')).toBe(false)
  })
})

describe('DashboardServer security middleware', () => {
  it('rejects foreign origins and audits mutations without logging request bodies', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-security-'))
    roots.push(projectDir)
    const scaleDir = join(projectDir, '.scale')
    const auditPath = join(scaleDir, 'audit', 'dashboard-security.jsonl')
    const app = new DashboardServer({ projectDir, scaleDir, auditPath }).getApp()
    const rebound = await app.request('/api/health', { headers: { Host: 'attacker.example', Origin: 'https://attacker.example' } })
    expect(rebound.status).toBe(403)
    const blocked = await app.request('/api/knowledge-base/documents/import', {
      method: 'POST',
      headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x', content: 'sensitive payload' }),
    })
    expect(blocked.status).toBe(403)
    const accepted = await app.request('/api/knowledge-base/documents/import', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'security-test', content: 'safe' }),
    })
    expect(accepted.status).toBe(200)
    const audit = readFileSync(auditPath, 'utf8')
    expect(audit).toContain('request.started')
    expect(audit).toContain('request.completed')
    expect(audit).toContain('/api/knowledge-base/documents/import')
    await app.request('/api/integrations/agent-connect')
    await app.request('/bridge/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const expandedAudit = readFileSync(auditPath, 'utf8')
    expect(expandedAudit).toContain('GET')
    expect(expandedAudit).toContain('/api/integrations/agent-connect')
    expect(expandedAudit).toContain('/bridge/events')
    expect(expandedAudit).not.toContain('sensitive payload')
  })

  it('fails closed when the mutation audit cannot be written', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-audit-fail-'))
    roots.push(projectDir)
    const blocker = join(projectDir, 'audit-parent')
    writeFileSync(blocker, 'not a directory')
    const app = new DashboardServer({ projectDir, auditPath: join(blocker, 'audit.jsonl') }).getApp()
    const response = await app.request('/api/knowledge-base/documents/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'must-not-write', content: 'no side effect' }),
    })
    expect(response.status).toBe(503)
  })

  it('allows an allowlisted preflight but still requires a bearer token for the actual request', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-preflight-'))
    roots.push(projectDir)
    const token = '0123456789abcdef0123456789abcdef'
    const app = new DashboardServer({ projectDir, host: '0.0.0.0', authToken: token, allowedHosts: ['localhost'], allowedOrigins: ['https://console.example'] }).getApp()
    const preflight = await app.request('/api/health', { method: 'OPTIONS', headers: { Origin: 'https://console.example', 'Access-Control-Request-Method': 'GET' } })
    expect(preflight.status).toBe(204)
    const unauthorized = await app.request('/api/health', { headers: { Origin: 'https://console.example' } })
    expect(unauthorized.status).toBe(401)
  })

  it('rate limits repeated remote authentication failures and returns Retry-After', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-auth-rate-limit-'))
    roots.push(projectDir)
    const token = '0123456789abcdef0123456789abcdef'
    const app = new DashboardServer({ host: '0.0.0.0', authToken: token, allowedHosts: ['localhost'], allowedOrigins: ['https://console.example'] }).getApp()
    const headers = { Origin: 'https://console.example' }
    const paths = ['/api/health', '/health', '/api/project', '/api/projects', '/api/state']
    for (let index = 0; index < 10; index += 1) {
      expect((await app.request(paths[index % paths.length]!, { headers })).status).toBe(401)
    }
    const limited = await app.request('/api/health', { headers })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
  })

  it('allows scoped remote tokens only the configured read permissions', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-scoped-auth-'))
    roots.push(projectDir)
    const adminToken = 'admin'.padEnd(32, 'x')
    const viewerToken = 'viewer'.padEnd(32, 'x')
    const app = new DashboardServer({
      projectDir,
      host: '0.0.0.0',
      authToken: adminToken,
      scopedTokens: [{ id: 'viewer', token: viewerToken, scopes: ['dashboard:read', 'integrations:read'] }],
      allowedHosts: ['localhost'],
    }).getApp()
    const headers = { Authorization: 'Bearer ' + viewerToken }
    expect((await app.request('/api/health', { headers })).status).toBe(200)
    expect((await app.request('/api/integrations/agent-connect', { headers })).status).toBe(200)
    const audit = readFileSync(join(projectDir, '.scale', 'audit', 'dashboard-security.jsonl'), 'utf8')
    expect(audit).toContain('scoped-token')
    expect(audit).not.toContain(viewerToken)
    const denied = await app.request('/api/agent-control/sessions/s1/messages', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'not allowed' }),
    })
    expect(denied.status).toBe(403)
    expect(await denied.text()).toContain('required scope')
  })

  it('supports scoped-only authentication on non-loopback bindings', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-scoped-only-'))
    roots.push(projectDir)
    const viewerToken = 'viewer'.padEnd(32, 'x')
    const app = new DashboardServer({
      projectDir,
      host: '0.0.0.0',
      scopedTokens: [{ id: 'viewer', token: viewerToken, scopes: ['dashboard:read'] }],
      allowedHosts: ['localhost'],
    }).getApp()
    expect((await app.request('/api/health')).status).toBe(401)
    expect((await app.request('/api/health', { headers: { Authorization: 'Bearer ' + viewerToken } })).status).toBe(200)
    const denied = await app.request('/api/agent-control/sessions/s1/messages', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + viewerToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'not allowed' }),
    })
    expect(denied.status).toBe(403)
  })

  it('requires a valid bearer token for non-loopback bindings', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-remote-'))
    roots.push(projectDir)
    const token = '0123456789abcdef0123456789abcdef'
    const app = new DashboardServer({ projectDir, host: '0.0.0.0', authToken: token, allowedHosts: ['localhost'] }).getApp()
    expect((await app.request('/api/health')).status).toBe(401)
    expect((await app.request('/api/health', { headers: { Authorization: 'Bearer ' + token } })).status).toBe(200)
  })

  it('rejects non-loopback bindings without an operator token', () => {
    expect(() => new DashboardServer({ host: '0.0.0.0' })).toThrow('Non-loopback Dashboard binding requires SCALE_DASHBOARD_TOKEN or at least one SCALE_DASHBOARD_SCOPED_TOKENS entry')
  })
})

describe('Dashboard high-risk operation confirmation & audit', () => {
  it('computes canonical action fingerprints independent of JSON key order', () => {
    const a = computeDashboardActionFingerprint('post', '/api/v1/governance/config/thresholds', JSON.stringify({ b: 2, a: { y: 9, x: 1 } }))
    const b = computeDashboardActionFingerprint('POST', '/api/v1/governance/config/thresholds', JSON.stringify({ a: { x: 1, y: 9 }, b: 2 }))
    const c = computeDashboardActionFingerprint('POST', '/api/v1/governance/config/thresholds', JSON.stringify({ a: { x: 2, y: 9 }, b: 2 }))
    const d = computeDashboardActionFingerprint('POST', '/api/v1/restart', JSON.stringify({ a: { x: 1, y: 9 }, b: 2 }))
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
    expect(isDashboardHighRiskOperation('POST', '/api/v1/restart')).toBe(true)
    expect(isDashboardHighRiskOperation('POST', DASHBOARD_CONFIRMATION_ENDPOINT)).toBe(false)
    expect(isDashboardHighRiskOperation('POST', '/api/agent-control/sessions/s1/messages')).toBe(false)
    expect(isDashboardCriticalMutation('PUT', '/api/v1/governance/config/policy')).toBe(true)
  })

  it('enforces operator binding, action binding, TTL, and single-use replay protection in DashboardConfirmationStore', () => {
    const store = new DashboardConfirmationStore({ defaultTtlMs: 2000 })
    const challenge = store.issue({
      principal: 'op-a',
      method: 'POST',
      path: '/api/v1/restart',
      body: '{}',
      now: 10_000,
    })

    expect(store.verifyAndConsume({ token: undefined, principal: 'op-a', method: 'POST', path: '/api/v1/restart', body: '{}', now: 10_100 }).ok).toBe(false)
    expect(store.verifyAndConsume({ token: challenge.confirmationToken, principal: 'op-b', method: 'POST', path: '/api/v1/restart', body: '{}', now: 10_100 })).toMatchObject({ ok: false, reason: 'principal_mismatch' })
    expect(store.verifyAndConsume({ token: challenge.confirmationToken, principal: 'op-a', method: 'POST', path: '/api/v1/reload', body: '{}', now: 10_100 })).toMatchObject({ ok: false, reason: 'operation_mismatch' })
    expect(store.verifyAndConsume({ token: challenge.confirmationToken, principal: 'op-a', method: 'POST', path: '/api/v1/restart', body: '{}', now: 12_000 })).toMatchObject({ ok: false, reason: 'expired' })

    const fresh = store.issue({ principal: 'op-a', method: 'POST', path: '/api/v1/restart', body: '{}', now: 20_000 })
    expect(store.verifyAndConsume({ token: fresh.confirmationToken, principal: 'op-a', method: 'POST', path: '/api/v1/restart', body: '{}', now: 20_100 })).toMatchObject({ ok: true, confirmationId: fresh.confirmationId })
    expect(store.verifyAndConsume({ token: fresh.confirmationToken, principal: 'op-a', method: 'POST', path: '/api/v1/restart', body: '{}', now: 20_200 })).toMatchObject({ ok: false, reason: 'replayed' })
  })

  it('blocks unconfirmed critical operations and enforces challenge binding, concurrency replay, and credential-free audit', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-confirm-'))
    roots.push(projectDir)
    const scaleDir = join(projectDir, '.scale')
    const auditPath = join(scaleDir, 'audit', 'dashboard-security.jsonl')
    const adminToken = 'admin-secret-token-0123456789abcdef'
    const govToken = 'gov-admin-token-0123456789abcdefg'
    const viewerToken = 'viewer-only-token-0123456789abcde'

    const app = new DashboardServer({
      projectDir,
      scaleDir,
      auditPath,
      host: '0.0.0.0',
      authToken: adminToken,
      scopedTokens: [
        { id: 'gov-admin', token: govToken, scopes: ['governance:admin'] },
        { id: 'viewer', token: viewerToken, scopes: ['dashboard:read'] },
      ],
      allowedHosts: ['localhost'],
      confirmationTtlMs: 5000,
    }).getApp()

    const govHeaders = { Authorization: `Bearer ${govToken}`, 'Content-Type': 'application/json' }
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }
    const viewerHeaders = { Authorization: `Bearer ${viewerToken}`, 'Content-Type': 'application/json' }

    // 1. Missing confirmation header -> 428
    const missingRes = await app.request('/api/v1/governance/config/thresholds', {
      method: 'PUT',
      headers: govHeaders,
      body: JSON.stringify({ coverage: 85 }),
    })
    expect(missingRes.status).toBe(428)
    expect(await missingRes.json()).toMatchObject({ code: 'confirmation_required', challengeEndpoint: DASHBOARD_CONFIRMATION_ENDPOINT })

    // 2. Scoped viewer cannot issue confirmation for restart -> 403
    const deniedIssue = await app.request(DASHBOARD_CONFIRMATION_ENDPOINT, {
      method: 'POST',
      headers: viewerHeaders,
      body: JSON.stringify({ method: 'POST', path: '/api/v1/restart', body: {} }),
    })
    expect(deniedIssue.status).toBe(403)

    // 3. gov-admin issues confirmation for op A (thresholds with coverage=85)
    const bodyA = JSON.stringify({ coverage: 85 })
    const issueA = await app.request(DASHBOARD_CONFIRMATION_ENDPOINT, {
      method: 'POST',
      headers: govHeaders,
      body: JSON.stringify({ method: 'PUT', path: '/api/v1/governance/config/thresholds', body: { coverage: 85 } }),
    })
    expect(issueA.status).toBe(201)
    const challengeA = await issueA.json() as { confirmationId: string; confirmationToken: string }

    // 4. Cannot reuse op A token for different payload B or different path
    const mismatchPayload = await app.request('/api/v1/governance/config/thresholds', {
      method: 'PUT',
      headers: { ...govHeaders, [DASHBOARD_CONFIRMATION_HEADER]: challengeA.confirmationToken },
      body: JSON.stringify({ coverage: 10 }),
    })
    expect(mismatchPayload.status).toBe(403)
    expect(await mismatchPayload.json()).toMatchObject({ code: 'confirmation_operation_mismatch' })

    const mismatchPrincipal = await app.request('/api/v1/governance/config/thresholds', {
      method: 'PUT',
      headers: { ...adminHeaders, [DASHBOARD_CONFIRMATION_HEADER]: challengeA.confirmationToken },
      body: bodyA,
    })
    expect(mismatchPrincipal.status).toBe(403)
    expect(await mismatchPrincipal.json()).toMatchObject({ code: 'confirmation_principal_mismatch' })

    // 5. Concurrent duplicate submission allows strictly 1 execution and rejects the replay (409)
    const [r1, r2] = await Promise.all([
      app.request('/api/v1/governance/config/thresholds', {
        method: 'PUT',
        headers: { ...govHeaders, [DASHBOARD_CONFIRMATION_HEADER]: challengeA.confirmationToken },
        body: bodyA,
      }),
      app.request('/api/v1/governance/config/thresholds', {
        method: 'PUT',
        headers: { ...govHeaders, [DASHBOARD_CONFIRMATION_HEADER]: challengeA.confirmationToken },
        body: bodyA,
      }),
    ])
    expect([r1.status, r2.status].sort((x, y) => x - y)).toEqual([200, 409])

    // 6. Verify audit log recorded all outcomes and NEVER logged any credentials or confirmationToken
    const auditLog = readFileSync(auditPath, 'utf8')
    expect(auditLog).toContain('confirmation.issued')
    expect(auditLog).toContain('confirmation.verified')
    expect(auditLog).toContain('confirmation.rejected')
    expect(auditLog).toContain('request.denied')
    expect(auditLog).toContain(challengeA.confirmationId)
    expect(auditLog).not.toContain(adminToken)
    expect(auditLog).not.toContain(govToken)
    expect(auditLog).not.toContain(viewerToken)
    expect(auditLog).not.toContain(challengeA.confirmationToken)
  })

  it('rejects expired confirmation tokens with 410', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-confirm-ttl-'))
    roots.push(projectDir)
    const scaleDir = join(projectDir, '.scale')
    const auditPath = join(scaleDir, 'audit', 'dashboard-security.jsonl')
    const app = new DashboardServer({
      projectDir,
      scaleDir,
      auditPath,
      confirmationTtlMs: 1000,
    }).getApp()

    const issueRes = await app.request(DASHBOARD_CONFIRMATION_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'POST', path: '/api/v1/reload', body: {} }),
    })
    expect(issueRes.status).toBe(201)
    const challenge = await issueRes.json() as { confirmationToken: string }

    await new Promise(resolveDelay => setTimeout(resolveDelay, 1050))
    const expiredRes = await app.request('/api/v1/reload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DASHBOARD_CONFIRMATION_HEADER]: challenge.confirmationToken },
      body: '{}',
    })
    expect(expiredRes.status).toBe(410)
    expect(await expiredRes.json()).toMatchObject({ code: 'confirmation_expired' })
  })

  it('attaches defensive HTTP security headers to API and HTML responses', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-dashboard-headers-'))
    roots.push(projectDir)
    const scaleDir = join(projectDir, '.scale')
    const app = new DashboardServer({ projectDir, scaleDir }).getApp()

    const apiRes = await app.request('/api/health')
    expect(apiRes.status).toBe(200)
    expect(apiRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(apiRes.headers.get('referrer-policy')).toBe('no-referrer')
    expect(apiRes.headers.get('permissions-policy')).toContain('camera=()')
    expect(apiRes.headers.get('x-scale-request-id')).toMatch(/^[a-f0-9]{16}$/)

    const htmlRes = await app.request('/')
    if ((htmlRes.headers.get('content-type') ?? '').includes('text/html')) {
      const csp = htmlRes.headers.get('content-security-policy') ?? ''
      expect(csp).toContain("object-src 'none'")
      expect(csp).toContain("base-uri 'self'")
    }
  })
})
