// SCALE Engine — Unified Adapter Factory
// 统一导出所有 Agent Adapter + createAdapter 工厂函数

import type { IAgentAdapter } from './ClaudeCodeAdapter.js'
import { ClaudeCodeAdapter } from './ClaudeCodeAdapter.js'
import { CodexAdapter } from './CodexAdapter.js'
import { OpenCodeAdapter } from './OpenCodeAdapter.js'
import { ZCodeAdapter } from './ZCodeAdapter.js'
import { DeepSeekTuiAdapter } from './DeepSeekTuiAdapter.js'
import { AiderAdapter } from './AiderAdapter.js'
import { AntigravityAdapter } from './AntigravityAdapter.js'
import {
  CursorAdapter,
  GeminiAdapter,
  OpenClawAdapter,
  HermesAdapter,
  TraeAdapter,
  WorkBuddyAdapter,
  VSCAdapter,
  WarpAdapter,
  QCoderAdapter,
  WindsurfAdapter,
  KimiAdapter,
  DoubaoAdapter,
  KiroAdapter,
  QoderAdapter,
  JCodeAdapter,
  ClineAdapter,
  KiloCodeAdapter,
  DECLARATIVE_ADAPTER_SPECS,
  DECLARATIVE_ADAPTER_MAP,
  type DeclarativeAgentPlatform,
} from './DeclarativeAdapters.js'
import type { AgentPlatform } from '../artifact/types.js'

// Re-export all adapters and shared types
export type { IAgentAdapter, AdapterConfig, InitResult, SettingsJson, HookEntry } from './ClaudeCodeAdapter.js'
export type { DeclarativeAgentPlatform }
export { DECLARATIVE_ADAPTER_SPECS, DECLARATIVE_ADAPTER_MAP }
export { ClaudeCodeAdapter } from './ClaudeCodeAdapter.js'
export { CodexAdapter } from './CodexAdapter.js'
export { OpenCodeAdapter } from './OpenCodeAdapter.js'
export { CursorAdapter }
export { GeminiAdapter }
export { OpenClawAdapter }
export { HermesAdapter }
export { TraeAdapter }
export { WorkBuddyAdapter }
export { ZCodeAdapter } from './ZCodeAdapter.js'
export { VSCAdapter }
export { WarpAdapter }
export { QCoderAdapter }
export { DeepSeekTuiAdapter } from './DeepSeekTuiAdapter.js'
export { AiderAdapter } from './AiderAdapter.js'
export { WindsurfAdapter }
export { KimiAdapter }
export { DoubaoAdapter }
export { KiroAdapter }
export { QoderAdapter }
export { JCodeAdapter }
export { ClineAdapter }
export { KiloCodeAdapter }
export { AntigravityAdapter } from './AntigravityAdapter.js'

// ============================================================================
// Adapter Registry (preserve exact historical platform order)
// ============================================================================

const ADAPTER_MAP: Record<AgentPlatform, new () => IAgentAdapter> = {
  'claude-code': ClaudeCodeAdapter,
  'codex': CodexAdapter,
  'opencode': OpenCodeAdapter,
  'cursor': CursorAdapter,
  'gemini': GeminiAdapter,
  'openclaw': OpenClawAdapter,
  'hermes': HermesAdapter,
  'trae': TraeAdapter,
  'workbuddy': WorkBuddyAdapter,
  'zcode': ZCodeAdapter,
  'vsc': VSCAdapter,
  'qcoder': QCoderAdapter,
  'deepseek-tui': DeepSeekTuiAdapter,
  'aider': AiderAdapter,
  'windsurf': WindsurfAdapter,
  'kimi': KimiAdapter,
  'doubao': DoubaoAdapter,
  'kiro': KiroAdapter,
  'qoder': QoderAdapter,
  'jcode': JCodeAdapter,
  'cline': ClineAdapter,
  'kilocode': KiloCodeAdapter,
  'antigravity': AntigravityAdapter,
  'warp': WarpAdapter,
}

/** All supported agent type identifiers */
export const SUPPORTED_AGENTS = Object.keys(ADAPTER_MAP) as AgentPlatform[]

/**
 * Create an adapter instance for the given agent type.
 * Throws if agent type is not supported.
 */
export function createAdapter(agentType: string): IAgentAdapter {
  const AdapterClass = ADAPTER_MAP[agentType as AgentPlatform]
  if (!AdapterClass) {
    throw new Error(
      `Unsupported agent type: "${agentType}". Supported: ${SUPPORTED_AGENTS.join(', ')}`,
    )
  }
  return new AdapterClass()
}
