import { describe, it, expect } from 'vitest'
import { classifyDiffRiskTier, scanMultiLangLeftShiftDiffs } from '../../src/workflow/MultiLangLeftShiftGate.js'
import { analyzeReview } from '../../src/workflow/ReviewAnalyzer.js'

describe('MultiLangLeftShiftGate', () => {
  it('classifies docs/styles/tests as T0, standard features as T1, and auth/migrations/large diffs as T2', () => {
    const t0 = classifyDiffRiskTier(['README.md', 'docs/guides/quickstart.md', 'tests/unit/a.test.ts', 'src/styles/app.css'], 40)
    expect(t0.tier).toBe('T0')
    expect(t0.recommendedReview).toBe('skip-llm-review')

    const t1 = classifyDiffRiskTier(['src/workflow/SummaryHelper.ts', 'tests/workflow/summaryHelper.test.ts'], 85)
    expect(t1.tier).toBe('T1')
    expect(t1.recommendedReview).toBe('single-round-lightweight')

    const t2Auth = classifyDiffRiskTier(['src/auth/tokenValidator.ts'], 30)
    expect(t2Auth.tier).toBe('T2')
    expect(t2Auth.recommendedReview).toBe('r1-plus-r2-delta')

    const t2Sql = classifyDiffRiskTier(['migrations/0042_drop_legacy.sql'], 10)
    expect(t2Sql.tier).toBe('T2')

    const t2Large = classifyDiffRiskTier(Array.from({ length: 16 }, (_, i) => `src/mod${i}.ts`), 120)
    expect(t2Large.tier).toBe('T2')
  })

  it('detects deterministic left-shift bugs across Go, TS, Python, Rust, Java, SQL, and CI/Shell', () => {
    const findings = scanMultiLangLeftShiftDiffs([
      {
        file: 'internal/api/handler.go',
        text: [
          '+_ = w.Write(body)',
          '+q := fmt.Sprintf("SELECT * FROM users WHERE id = %s", id)',
          '+client := &http.Client{}',
        ].join('\n'),
      },
      {
        file: 'src/ui/render.ts',
        text: [
          '+const val = input as any',
          '+el.innerHTML = userHtml',
          '+try { run() } catch {}',
        ].join('\n'),
      },
      {
        file: 'worker/jobs.py',
        text: [
          '+except Exception: pass',
          '+subprocess.run(cmd, shell=True)',
          '+data = yaml.load(raw)',
        ].join('\n'),
      },
      {
        file: 'crates/core/src/store.rs',
        text: [
          '+let v = map.get("k").unwrap();',
          '+todo!()',
        ].join('\n'),
      },
      {
        file: 'src/main/java/Repo.java',
        text: [
          '+try { Thread.sleep(50); } catch (Exception e) {}',
          '+String sql = "SELECT * FROM items WHERE name = " + name;',
        ].join('\n'),
      },
      {
        file: 'migrations/005_cleanup.sql',
        text: '+DROP TABLE legacy_tokens;',
      },
      {
        file: 'k8s/deployment.yaml',
        text: [
          '+privileged: true',
          '+image: acme/api:latest',
        ].join('\n'),
      },
      {
        file: 'scripts/deploy.sh',
        text: [
          '+#!/usr/bin/env bash',
          '+echo "deploying"',
        ].join('\n'),
      },
    ])

    const rules = findings.map(f => f.evidence ?? '')
    expect(rules.some(e => e.startsWith('go-ignored-critical-err'))).toBe(true)
    expect(rules.some(e => e.startsWith('go-sql-sprintf'))).toBe(true)
    expect(rules.some(e => e.startsWith('go-http-client-no-timeout'))).toBe(true)
    expect(rules.some(e => e.startsWith('ts-type-escape'))).toBe(true)
    expect(rules.some(e => e.startsWith('ts-unsafe-html'))).toBe(true)
    expect(rules.some(e => e.startsWith('ts-empty-catch'))).toBe(true)
    expect(rules.some(e => e.startsWith('py-bare-except'))).toBe(true)
    expect(rules.some(e => e.startsWith('py-subprocess-shell'))).toBe(true)
    expect(rules.some(e => e.startsWith('py-unsafe-yaml'))).toBe(true)
    expect(rules.some(e => e.startsWith('rs-prod-unwrap'))).toBe(true)
    expect(rules.some(e => e.startsWith('rs-todo-macro'))).toBe(true)
    expect(rules.some(e => e.startsWith('jvm-empty-catch'))).toBe(true)
    expect(rules.some(e => e.startsWith('jvm-thread-sleep'))).toBe(true)
    expect(rules.some(e => e.startsWith('jvm-sql-concat'))).toBe(true)
    expect(rules.some(e => e.startsWith('sql-destructive-ddl'))).toBe(true)
    expect(rules.some(e => e.startsWith('ci-privileged-container'))).toBe(true)
    expect(rules.some(e => e.startsWith('ci-mutable-latest-tag'))).toBe(true)
    expect(rules.some(e => e.startsWith('sh-missing-set-e'))).toBe(true)
  })

  it('integrates multi-lang left-shift checks into ReviewAnalyzer.analyzeReview', () => {
    const result = analyzeReview({
      statusOutput: 'M worker/run.py',
      diffs: [
        {
          file: 'worker/run.py',
          text: '+subprocess.run("ls", shell=True)',
        },
      ],
    })
    expect(result.findings.some(f => f.description.includes('[python]'))).toBe(true)
  })
})
