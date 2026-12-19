import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { logger } from '../core/logger.js'
import { EventBus } from '../core/eventBus.js'
import { SQLiteArtifactStore } from '../artifact/sqliteStore.js'
import { FSM } from '../artifact/fsm.js'
import { registerAllFSMs } from '../artifact/fsmDefinitions.js'
import { DashboardServer } from '../dashboard/DashboardServer.js'
import { parseDashboardScopedTokens } from '../dashboard/DashboardSecurity.js'
import { scheduleStudioStartupWarmup } from './mcpAppDashboard.js'
import { resolveDashboardLaunchPlan } from './DashboardHttpConfig.js'

function createProjectEngineDeps(scaleDir: string) {
  const bus = new EventBus({ eventsDir: join(scaleDir, 'events') })
  const dbPath = join(scaleDir, 'scale.db')
  if (!existsSync(dbPath)) {
    return { bus, store: undefined, fsm: undefined }
  }
  let store: SQLiteArtifactStore | undefined
  try {
    store = new SQLiteArtifactStore(bus, { dbPath, artifactsDir: join(scaleDir, 'artifacts') })
    const fsm = new FSM(store, bus)
    registerAllFSMs(fsm)
    return { bus, store, fsm }
  } catch (error) {
    if (store) {
      try { store.close() } catch { /* ignore cleanup errors */ }
    }
    logger.warn({ error, dbPath }, 'Failed to open scale.db for Dashboard workflow engine; continuing in read-only mode')
    return { bus, store: undefined, fsm: undefined }
  }
}

async function main(): Promise<void> {
  const plan = await resolveDashboardLaunchPlan(process.env, process.cwd())
  const servers: DashboardServer[] = []
  const stores: SQLiteArtifactStore[] = []
  const scopedTokens = parseDashboardScopedTokens(process.env.SCALE_DASHBOARD_SCOPED_TOKENS)

  const cleanup = () => {
    for (const server of servers) server.stop()
    for (const store of stores) {
      try { store.close() } catch { /* ignore close errors */ }
    }
  }

  try {
    for (const project of plan.projects) {
      const { bus, store, fsm } = createProjectEngineDeps(project.scaleDir)
      if (store) stores.push(store)
      const server = new DashboardServer({
        bus,
        store,
        fsm,
        port: project.port,
        host: project.host,
        authToken: process.env.SCALE_DASHBOARD_TOKEN,
        scopedTokens,
        allowedOrigins: process.env.SCALE_DASHBOARD_ALLOWED_ORIGINS?.split(',').map(origin => origin.trim()).filter(Boolean),
        allowedHosts: process.env.SCALE_DASHBOARD_ALLOWED_HOSTS?.split(',').map(host => host.trim()).filter(Boolean),
        projectDir: project.projectDir,
        scaleDir: project.scaleDir,
        projectName: project.name,
        projectUrl: project.url,
        currentProjectId: project.id,
        projects: plan.projects,
      })
      await server.start()
      servers.push(server)
      scheduleStudioStartupWarmup({ projectDir: project.projectDir, scaleDir: project.scaleDir })
      logger.info({
        project: project.name,
        projectDir: project.projectDir,
        port: project.port,
        url: project.url,
      }, 'Dashboard project started')
    }
  } catch (error) {
    cleanup()
    throw error
  }

  printDashboardUrls(plan.projects)
  const stop = (signal: NodeJS.Signals) => {
    logger.info({ signal }, 'Stopping dashboard server')
    cleanup()
    process.exit(0)
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

main().catch((error) => {
  logger.error({ error }, 'Dashboard server failed')
  process.exit(1)
})

function printDashboardUrls(projects: Array<{ name: string; url: string; projectDir: string }>): void {
  const lines = [
    '',
    'SCALE Dashboard is running:',
    ...projects.flatMap(project => [
      `- ${project.name}: ${project.url}/ (${project.projectDir})`,
    ]),
    '',
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
}

