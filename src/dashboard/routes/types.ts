import type { Hono } from 'hono'
import type { AgentControlPlane } from '../AgentControlPlane.js'
import type { DashboardProjectSummary } from '../DashboardServer.js'
import type { ReconciliationLoop } from '../../orchestrator/ReconciliationLoop.js'

export interface DashboardRouteContext {
  app: Hono
  getProjectDir: () => string
  getScaleDir: () => string
  getCurrentProject: () => DashboardProjectSummary
  getAgentControlPlane: () => AgentControlPlane
  getOrchestrator?: () => ReconciliationLoop | null
  getPromptStudioReport?: () => unknown
  invalidateCaches: () => void
  /** Register an active long-lived stream/timer cleanup invoked on DashboardServer.stop() */
  registerCleanup?: (cleanup: () => void) => () => void
  authToken?: string
}
