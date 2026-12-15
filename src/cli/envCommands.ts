import { defineCommand } from 'citty'
import { resolve } from 'node:path'
import { PROJECT_DIR, isTruthyFlag } from './engineBootstrap.js'
import { inspectEnvironment, renderEnvironmentDoctor } from '../env/EnvironmentDoctor.js'
import { checkEnvParity, runCleanIsolatedCommand } from '../env/EnvBridge.js'

export const envDoctorCommand = defineCommand({
  meta: { name: 'doctor', description: 'Inspect local Node, shell, Git, and runtime toolchain health' },
  args: {
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const report = inspectEnvironment()
    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(renderEnvironmentDoctor(report))
    }
    process.exitCode = report.ok ? 0 : 1
  },
})

export const envCleanRunCommand = defineCommand({
  meta: { name: 'clean-run', description: 'Run a local command with ambient PG*/KUBECONFIG/*_SECRET env vars stripped' },
  args: {
    cmd: { type: 'string', required: true, description: 'Command to execute in isolated environment' },
    dir: { type: 'string', default: PROJECT_DIR, description: 'Working directory' },
    allow: { type: 'string', description: 'Comma-separated env var names to keep' },
    timeout: { type: 'string', default: '180000', description: 'Timeout in ms' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const allowVars = args.allow ? String(args.allow).split(',').map(s => s.trim()).filter(Boolean) : []
    const result = await runCleanIsolatedCommand(String(args.cmd), {
      cwd: resolve(String(args.dir ?? PROJECT_DIR)),
      allowVars,
      timeoutMs: Number.parseInt(String(args.timeout ?? '180000'), 10) || 180_000,
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log(`[env clean-run] stripped=${result.strippedKeys.length} added=${result.addedKeys.join(',') || 'none'} exit=${result.exitCode}`)
      if (result.stdout) console.log(result.stdout.trimEnd())
      if (result.stderr) console.error(result.stderr.trimEnd())
    }
    if (result.exitCode !== 0) process.exitCode = result.exitCode
  },
})

export const envParityCommand = defineCommand({
  meta: { name: 'parity', description: 'Check local-vs-runtime env contract, base64/double_base64 drift, and migration skew' },
  args: {
    contract: { type: 'string', required: true, description: 'Path to env.contract.json' },
    'runtime-env-file': { type: 'string', description: 'Path to runtime env file (evaluated in memory, never echoed)' },
    dir: { type: 'string', default: PROJECT_DIR, description: 'Repository directory' },
    'scan-source': { type: 'boolean', default: false, description: 'Scan source files for undocumented env reads' },
    'expected-migration': { type: 'string', description: 'Expected migration head id' },
    'runtime-migration': { type: 'string', description: 'Runtime migration head id' },
    'expected-commit': { type: 'string', description: 'Expected git commit SHA' },
    'runtime-commit': { type: 'string', description: 'Runtime git commit SHA' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const report = checkEnvParity({
      repoDir: resolve(String(args.dir ?? PROJECT_DIR)),
      contractPath: String(args.contract),
      runtimeEnvFile: args['runtime-env-file'] ? String(args['runtime-env-file']) : undefined,
      scanSource: isTruthyFlag(args['scan-source']),
      expectedMigration: args['expected-migration'] ? String(args['expected-migration']) : undefined,
      runtimeMigration: args['runtime-migration'] ? String(args['runtime-migration']) : undefined,
      expectedCommit: args['expected-commit'] ? String(args['expected-commit']) : undefined,
      runtimeCommit: args['runtime-commit'] ? String(args['runtime-commit']) : undefined,
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(`\nSCALE Env Parity: ${report.status.toUpperCase()} — ${report.summary}`)
      if (report.missingRequired.length > 0) console.log(`  Missing required: ${report.missingRequired.join(', ')}`)
      for (const m of report.encodingMismatches) console.log(`  Encoding mismatch: ${m.reason}`)
      for (const u of report.undocumentedReads) console.log(`  Undocumented read: ${u.varName} (${u.file}:${u.line})`)
      for (const g of report.metadataGaps) console.log(`  Metadata gap (${g.field}): expected=${g.expected}, actual=${g.actual}`)
    }
    if (!report.ok) process.exitCode = 1
  },
})

export const envCommand = defineCommand({
  meta: {
    name: 'env',
    description: 'Environment doctor, isolated clean-run execution, and local-vs-runtime parity checks',
  },
  subCommands: {
    doctor: envDoctorCommand,
    'clean-run': envCleanRunCommand,
    parity: envParityCommand,
  },
})
