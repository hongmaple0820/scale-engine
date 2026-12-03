<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  NAlert,
  NButton,
  NCard,
  NCheckbox,
  NEmpty,
  NInput,
  NModal,
  NSelect,
  NSpace,
  NSwitch,
  NTag,
  NText,
} from 'naive-ui'
import { executeConfirmedMutation } from '../composables/useDashboardConfirm'

export interface LifecycleAgentStatus {
  id: string
  displayName: string
  detected: boolean
  detectedDir?: string | null
  installed?: boolean
  globalRulePath: string
  uiPanelMode?: 'antigravity-mcp-app' | 'dsh-toolview' | 'mcp-app-capable' | 'browser-fallback'
  uiPanelLabel?: string
  uiOpenHint?: string
  capabilities?: {
    rules: boolean
    hooks: boolean
    mcp: boolean
    pluginBundle: boolean
    sidecar: boolean
  }
}

export interface LifecycleUpdatePolicy {
  version: 1
  autoCheck: boolean
  autoApply: boolean
  channel: 'stable' | 'beta'
  checkIntervalHours: 6 | 24 | 168
  source?: 'npm' | 'github-release'
  lastCheckedAt?: string
  latestVersion?: string
  releaseUrl?: string
  lastAppliedAt?: string
  lastError?: string
}

export interface LifecycleAuditItem {
  auditId: string
  timestamp: string
  action: string
  target: string
  outcome: 'ok' | 'blocked' | 'error'
  detail: string
}

export interface LifecycleOverviewState {
  currentVersion: string
  installMode: 'npm-global' | 'npm-link-dev' | 'npx-ephemeral'
  updatePolicy: LifecycleUpdatePolicy
  recentAudits: LifecycleAuditItem[]
}

interface UninstallPlanItem {
  agentId: string
  path: string
  action: 'remove' | 'strip'
  summary: string
}

interface UninstallPlanPreview {
  targetAgents: string[]
  removals: UninstallPlanItem[]
  strips: UninstallPlanItem[]
  preservedUserItems: string[]
  postCommands: string[]
  purgeCustom: boolean
}

const props = defineProps<{
  agents: LifecycleAgentStatus[]
  lifecycle: LifecycleOverviewState | null
  busy: boolean
}>()

const emit = defineEmits<{
  refresh: []
  notify: [message: string]
  error: [message: string]
}>()

const filterMode = ref<'all' | 'installed' | 'pending' | 'uninstalled'>('all')
const searchQuery = ref('')
const rowLoadingId = ref<string | null>(null)
const checkingUpdate = ref(false)
const savingPolicy = ref(false)
const applyingUpdate = ref(false)
const updateModalOpen = ref(false)

const uninstallModalOpen = ref(false)
const uninstallLoading = ref(false)
const uninstallExecuting = ref(false)
const uninstallPurgeCustom = ref(false)
const uninstallTargetIds = ref<string[]>([])
const uninstallTargetTitle = ref('')
const uninstallPlan = ref<UninstallPlanPreview | null>(null)

const offlineModalOpen = ref(false)
const offlineArchivePath = ref('')
const offlineExpectedSha = ref('')
const offlineAllAgents = ref(false)
const offlineLoading = ref(false)
const offlineApplying = ref(false)
const offlinePreview = ref<{
  archiveKind: string
  version?: string
  sha256: string
  checksumVerified: boolean
  targetAgents: string[]
} | null>(null)

const sourceOptions = [
  { label: 'npm Registry', value: 'npm' },
  { label: 'GitHub Releases', value: 'github-release' },
]

const channelOptions = [
  { label: '稳定版', value: 'stable' },
  { label: '测试版', value: 'beta' },
]

const intervalOptions = [
  { label: '每 6 小时', value: 6 },
  { label: '每天', value: 24 },
  { label: '每周', value: 168 },
]

const currentVersion = computed(() => props.lifecycle?.currentVersion ?? '0.58.0')
const installMode = computed(() => props.lifecycle?.installMode ?? 'npm-global')
const policy = computed<LifecycleUpdatePolicy>(() => props.lifecycle?.updatePolicy ?? {
  version: 1,
  autoCheck: true,
  autoApply: false,
  channel: 'stable',
  checkIntervalHours: 24,
})

const latestVersion = computed(() => policy.value.latestVersion ?? null)
const hasUpdate = computed(() => {
  const latest = latestVersion.value
  if (!latest) return false
  return compareSemverClient(latest, currentVersion.value) > 0
})

const installModeLabel = computed(() => {
  if (installMode.value === 'npm-link-dev') return '本地源码链接'
  if (installMode.value === 'npx-ephemeral') return '临时运行'
  return '全局安装'
})

const detectedCount = computed(() => props.agents.filter(a => a.detected).length)
const installedCount = computed(() => props.agents.filter(a => a.installed).length)
const pendingInstallCount = computed(() => props.agents.filter(a => a.detected && !a.installed).length)

const filteredAgents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return [...props.agents]
    .sort((a, b) => {
      const rank = (x: LifecycleAgentStatus) => (x.installed ? 0 : x.detected ? 1 : 2)
      return rank(a) - rank(b) || a.displayName.localeCompare(b.displayName)
    })
    .filter((agent) => {
      if (filterMode.value === 'installed' && !agent.installed) return false
      if (filterMode.value === 'pending' && (!agent.detected || agent.installed)) return false
      if (filterMode.value === 'uninstalled' && agent.detected) return false
      if (!q) return true
      return agent.displayName.toLowerCase().includes(q) || agent.id.toLowerCase().includes(q)
    })
})

function compareSemverClient(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = v.trim().replace(/^v/i, '')
    const [core, pre = ''] = clean.split('-', 2)
    const nums = core.split('.').map(n => Number.parseInt(n, 10) || 0)
    return { major: nums[0] ?? 0, minor: nums[1] ?? 0, patch: nums[2] ?? 0, pre }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1
  }
  if (!pa.pre && pb.pre) return 1
  if (pa.pre && !pb.pre) return -1
  return pa.pre === pb.pre ? 0 : pa.pre > pb.pre ? 1 : -1
}

function panelBadgeType(mode?: LifecycleAgentStatus['uiPanelMode']): 'success' | 'info' | 'warning' | 'default' {
  if (mode === 'antigravity-mcp-app') return 'success'
  if (mode === 'mcp-app-capable') return 'info'
  if (mode === 'dsh-toolview') return 'warning'
  return 'default'
}

function capabilityTags(agent: LifecycleAgentStatus): string[] {
  const caps = agent.capabilities
  if (!caps) return []
  const list: string[] = []
  if (caps.rules) list.push('规则')
  if (caps.hooks) list.push('Hooks')
  if (caps.mcp) list.push('MCP')
  if (caps.pluginBundle) list.push('插件包')
  if (caps.sidecar) list.push('Sidecar')
  return list
}

async function installOrSync(agentIds?: string[], all = false): Promise<void> {
  rowLoadingId.value = agentIds?.length === 1 ? agentIds[0]! : all ? '__all__' : '__detected__'
  try {
    const res = await fetch('/api/standards/agents/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(agentIds ? { agents: agentIds } : {}), all }),
    })
    if (!res.ok) throw new Error(await res.text())
    const report = (await res.json()) as { syncedCount?: number }
    const label = agentIds?.length === 1 ? agentIds[0] : `${report.syncedCount ?? 0} 个 Agent`
    emit('notify', `已完成 ${label} 的安装与配置同步`)
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    rowLoadingId.value = null
  }
}

async function openUninstallPreview(agentIds: string[], title: string): Promise<void> {
  uninstallTargetIds.value = agentIds
  uninstallTargetTitle.value = title
  uninstallPurgeCustom.value = false
  uninstallModalOpen.value = true
  await loadUninstallPreview()
}

async function loadUninstallPreview(): Promise<void> {
  uninstallLoading.value = true
  try {
    const res = await fetch('/api/standards/agents/uninstall-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agents: uninstallTargetIds.value.length > 0 ? uninstallTargetIds.value : undefined,
        all: uninstallTargetIds.value.length === 0,
        purgeCustom: uninstallPurgeCustom.value,
      }),
    })
    if (!res.ok) throw new Error(await res.text())
    uninstallPlan.value = (await res.json()) as UninstallPlanPreview
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    uninstallLoading.value = false
  }
}

async function confirmUninstall(): Promise<void> {
  uninstallExecuting.value = true
  try {
    const res = await executeConfirmedMutation<{ ok?: boolean; appliedCount?: number }>(
      '/api/standards/agents/uninstall',
      {
        agents: uninstallTargetIds.value.length > 0 ? uninstallTargetIds.value : undefined,
        all: uninstallTargetIds.value.length === 0,
        purgeCustom: uninstallPurgeCustom.value,
      },
    )
    uninstallModalOpen.value = false
    emit('notify', `已完成卸载（安全处理 ${res.appliedCount ?? 0} 项，自有配置已保留）`)
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    uninstallExecuting.value = false
  }
}

async function checkUpdates(): Promise<void> {
  checkingUpdate.value = true
  try {
    const res = await fetch('/api/standards/update/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: policy.value.channel,
        source: policy.value.source ?? 'npm',
        force: true,
      }),
    })
    const data = (await res.json()) as {
      offline?: boolean
      reason?: string
      updateAvailable?: boolean
      latestVersion?: string | null
    }
    if (data.offline) {
      emit('error', data.reason || '检查更新失败')
    } else if (data.updateAvailable && data.latestVersion) {
      emit('notify', `发现新版本 v${data.latestVersion}`)
    } else {
      emit('notify', `当前已是最新版本 v${currentVersion.value}`)
    }
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    checkingUpdate.value = false
  }
}

async function patchPolicy(patch: Partial<LifecycleUpdatePolicy>): Promise<void> {
  savingPolicy.value = true
  try {
    const res = await fetch('/api/standards/update/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) throw new Error(await res.text())
    emit('notify', '更新策略已保存')
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    savingPolicy.value = false
  }
}

async function confirmApplyUpdate(): Promise<void> {
  applyingUpdate.value = true
  try {
    const res = await executeConfirmedMutation<{
      ok?: boolean
      applied?: boolean
      blockedByDevLink?: boolean
      targetVersion?: string | null
      reason?: string
    }>('/api/standards/update/apply', {
      channel: policy.value.channel,
      source: policy.value.source ?? 'npm',
      dryRun: false,
    })
    updateModalOpen.value = false
    if (res.blockedByDevLink) {
      emit('error', res.reason || '当前为本地源码模式，未执行覆盖更新')
    } else if (res.applied) {
      emit('notify', `已更新至 v${res.targetVersion} 并完成全量 Agent 同步`)
    } else {
      emit('notify', res.reason || '无需更新')
    }
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    applyingUpdate.value = false
  }
}

async function previewOfflineArchive(): Promise<void> {
  if (!offlineArchivePath.value.trim()) {
    emit('error', '请填写离线包 .zip 本地路径')
    return
  }
  offlineLoading.value = true
  try {
    const res = await fetch('/api/standards/offline/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archivePath: offlineArchivePath.value.trim(),
        expectedSha256: offlineExpectedSha.value.trim() || undefined,
        all: offlineAllAgents.value,
        dryRun: true,
      }),
    })
    const data = (await res.json()) as {
      error?: string
      archiveKind: string
      version?: string
      sha256: string
      checksumVerified: boolean
      targetAgents: string[]
    }
    if (!res.ok) throw new Error(data.error || '预览离线包失败')
    offlinePreview.value = data
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    offlineLoading.value = false
  }
}

async function confirmOfflineInstall(): Promise<void> {
  if (!offlineArchivePath.value.trim()) return
  offlineApplying.value = true
  try {
    const res = await fetch('/api/standards/offline/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archivePath: offlineArchivePath.value.trim(),
        expectedSha256: offlineExpectedSha.value.trim() || undefined,
        all: offlineAllAgents.value,
        dryRun: false,
      }),
    })
    const data = (await res.json()) as { error?: string; installedFiles?: number; targetAgents?: string[] }
    if (!res.ok) throw new Error(data.error || '离线安装失败')
    offlineModalOpen.value = false
    offlinePreview.value = null
    emit('notify', `离线包安装完成（${(data.targetAgents ?? []).join(', ')}，写入 ${data.installedFiles ?? 0} 个文件）`)
    emit('refresh')
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err))
  } finally {
    offlineApplying.value = false
  }
}
</script>

<template>
  <div class="lifecycle-shell">
    <!-- 版本与更新卡片 -->
    <n-card size="small" class="lifecycle-card">
      <div class="lifecycle-hero">
        <div class="lifecycle-hero-left">
          <div class="lifecycle-title-row">
            <span class="lifecycle-title">SCALE Engine 版本管理</span>
            <n-tag size="small" type="success" round>v{{ currentVersion }}</n-tag>
            <n-tag size="small" :type="installMode === 'npm-link-dev' ? 'warning' : 'info'">
              {{ installModeLabel }}
            </n-tag>
            <n-tag v-if="hasUpdate && latestVersion" size="small" type="warning">
              可更新至 v{{ latestVersion }}
            </n-tag>
            <n-tag v-else-if="latestVersion" size="small" type="default">已是最新</n-tag>
          </div>
          <div class="lifecycle-meta-row">
            <span v-if="policy.lastCheckedAt">上次检查：{{ policy.lastCheckedAt.slice(0, 19).replace('T', ' ') }}</span>
            <span v-else>尚未检查远程版本</span>
            <span v-if="policy.lastAppliedAt"> · 上次更新：{{ policy.lastAppliedAt.slice(0, 19).replace('T', ' ') }}</span>
          </div>
        </div>
        <n-space align="center">
          <n-button size="small" :disabled="busy" @click="offlineModalOpen = true">
            离线包安装
          </n-button>
          <n-button size="small" :loading="checkingUpdate" :disabled="busy" @click="checkUpdates">
            检查更新
          </n-button>
          <n-button
            size="small"
            type="primary"
            :disabled="busy || ((policy.source ?? 'npm') === 'npm' && installMode === 'npm-link-dev') || !hasUpdate"
            @click="updateModalOpen = true"
          >
            {{ (policy.source ?? 'npm') === 'npm' && installMode === 'npm-link-dev' ? '源码模式免覆盖' : hasUpdate ? `更新至 v${latestVersion}` : '已是最新' }}
          </n-button>
        </n-space>
      </div>

      <div class="policy-grid">
        <div class="policy-cell">
          <span class="policy-label">自动检查新版本</span>
          <n-switch
            size="small"
            :value="policy.autoCheck"
            :disabled="savingPolicy"
            @update:value="(v: boolean) => patchPolicy({ autoCheck: v })"
          />
        </div>
        <div class="policy-cell">
          <span class="policy-label">发现更新后自动升级</span>
          <n-switch
            size="small"
            :value="policy.autoApply"
            :disabled="savingPolicy || installMode === 'npm-link-dev'"
            @update:value="(v: boolean) => patchPolicy({ autoApply: v })"
          />
        </div>
        <div class="policy-cell">
          <span class="policy-label">更新来源</span>
          <n-select
            size="tiny"
            :value="policy.source ?? 'npm'"
            :options="sourceOptions"
            :disabled="savingPolicy"
            style="width: 132px"
            @update:value="(v: 'npm' | 'github-release') => patchPolicy({ source: v })"
          />
        </div>
        <div class="policy-cell">
          <span class="policy-label">发布通道</span>
          <n-select
            size="tiny"
            :value="policy.channel"
            :options="channelOptions"
            :disabled="savingPolicy"
            style="width: 112px"
            @update:value="(v: 'stable' | 'beta') => patchPolicy({ channel: v })"
          />
        </div>
        <div class="policy-cell">
          <span class="policy-label">检查频率</span>
          <n-select
            size="tiny"
            :value="policy.checkIntervalHours"
            :options="intervalOptions"
            :disabled="savingPolicy || !policy.autoCheck"
            style="width: 118px"
            @update:value="(v: 6 | 24 | 168) => patchPolicy({ checkIntervalHours: v })"
          />
        </div>
      </div>
    </n-card>

    <!-- 多宿主安装 / 更新 / 卸载面板 -->
    <n-card size="small" class="lifecycle-card">
      <div class="agents-toolbar">
        <div class="agents-stats">
          <span class="lifecycle-title">Agent 安装与接入矩阵</span>
          <n-tag size="small" type="success">已接入 {{ installedCount }}</n-tag>
          <n-tag v-if="pendingInstallCount > 0" size="small" type="warning">待接入 {{ pendingInstallCount }}</n-tag>
          <n-tag size="small" type="default">总计 {{ agents.length }}</n-tag>
        </div>
        <n-space align="center" wrap>
          <n-button
            size="small"
            type="primary"
            :loading="rowLoadingId === '__detected__'"
            :disabled="busy || detectedCount === 0"
            @click="installOrSync(undefined, false)"
          >
            一键同步已检出 ({{ detectedCount }})
          </n-button>
          <n-button
            size="small"
            :loading="rowLoadingId === '__all__'"
            :disabled="busy"
            @click="installOrSync(undefined, true)"
          >
            全量写入 ({{ agents.length }})
          </n-button>
        </n-space>
      </div>

      <div class="agents-filter-bar">
        <n-space size="small">
          <n-button size="tiny" :type="filterMode === 'all' ? 'primary' : 'default'" @click="filterMode = 'all'">
            全部 ({{ agents.length }})
          </n-button>
          <n-button size="tiny" :type="filterMode === 'installed' ? 'primary' : 'default'" @click="filterMode = 'installed'">
            已接入 ({{ installedCount }})
          </n-button>
          <n-button size="tiny" :type="filterMode === 'pending' ? 'primary' : 'default'" @click="filterMode = 'pending'">
            已检出待接入 ({{ pendingInstallCount }})
          </n-button>
          <n-button size="tiny" :type="filterMode === 'uninstalled' ? 'primary' : 'default'" @click="filterMode = 'uninstalled'">
            未检出
          </n-button>
        </n-space>
        <n-input
          v-model:value="searchQuery"
          size="small"
          clearable
          placeholder="搜索 Agent 名称或标识…"
          style="max-width: 240px"
        />
      </div>

      <n-empty v-if="filteredAgents.length === 0" description="没有匹配的 Agent" style="padding: 24px 0" />

      <div v-else class="agent-list">
        <div v-for="agent in filteredAgents" :key="agent.id" class="agent-row">
          <div class="agent-main">
            <div class="agent-header">
              <span :class="['status-dot', agent.installed ? 'dot-active' : agent.detected ? 'dot-ready' : 'dot-idle']" />
              <n-text strong>{{ agent.displayName }}</n-text>
              <n-tag size="tiny" :type="agent.installed ? 'success' : agent.detected ? 'warning' : 'default'">
                {{ agent.installed ? '已接入' : agent.detected ? '已检出未接入' : '未安装' }}
              </n-tag>
              <n-tag v-if="agent.uiPanelLabel" size="tiny" :type="panelBadgeType(agent.uiPanelMode)">
                {{ agent.uiPanelLabel }}
              </n-tag>
            </div>
            <div class="agent-sub">
              <span class="agent-path">{{ agent.globalRulePath }}</span>
              <n-space v-if="capabilityTags(agent).length > 0" :size="4">
                <n-tag v-for="cap in capabilityTags(agent)" :key="cap" size="tiny" :bordered="false" type="info">
                  {{ cap }}
                </n-tag>
              </n-space>
            </div>
          </div>
          <n-space size="small" align="center">
            <n-button
              v-if="!agent.installed"
              size="tiny"
              type="primary"
              :loading="rowLoadingId === agent.id"
              :disabled="busy"
              @click="installOrSync([agent.id], false)"
            >
              安装
            </n-button>
            <template v-else>
              <n-button
                size="tiny"
                :loading="rowLoadingId === agent.id"
                :disabled="busy"
                @click="installOrSync([agent.id], false)"
              >
                更新同步
              </n-button>
              <n-button
                size="tiny"
                type="error"
                ghost
                :disabled="busy"
                @click="openUninstallPreview([agent.id], agent.displayName)"
              >
                卸载
              </n-button>
            </template>
          </n-space>
        </div>
      </div>
    </n-card>

    <!-- 生命周期审计记录 -->
    <n-card v-if="lifecycle?.recentAudits?.length" title="近期生命周期操作记录" size="small" class="lifecycle-card">
      <div v-for="item in lifecycle.recentAudits" :key="item.auditId" class="audit-row">
        <n-space align="center" size="small">
          <n-tag size="tiny" :type="item.outcome === 'ok' ? 'success' : item.outcome === 'blocked' ? 'warning' : 'error'">
            {{ item.action }}
          </n-tag>
          <n-text strong>{{ item.target }}</n-text>
          <n-text depth="3">{{ item.detail }}</n-text>
        </n-space>
        <n-text depth="3" style="font-size: 12px">{{ item.timestamp.slice(0, 19).replace('T', ' ') }}</n-text>
      </div>
    </n-card>

    <!-- 卸载确认弹窗 -->
    <n-modal v-model:show="uninstallModalOpen" preset="card" :title="`确认卸载 · ${uninstallTargetTitle}`" style="max-width: 620px">
      <div v-if="uninstallLoading" style="padding: 18px 0">正在分析安全卸载影响范围…</div>
      <div v-else-if="uninstallPlan" class="modal-body">
        <n-alert type="warning" :bordered="false" style="margin-bottom: 12px">
          仅移除 SCALE 写入的规则片段、MCP 挂载项和插件目录，绝不删除你原有的 Agent 主配置与其他插件。
        </n-alert>

        <div v-if="uninstallPlan.removals.length > 0" class="plan-block">
          <div class="plan-title">将移除的文件与目录 ({{ uninstallPlan.removals.length }})</div>
          <div v-for="item in uninstallPlan.removals" :key="item.path + item.summary" class="plan-item">
            <span>{{ item.summary }}</span>
            <code>{{ item.path }}</code>
          </div>
        </div>

        <div v-if="uninstallPlan.strips.length > 0" class="plan-block">
          <div class="plan-title">将精准摘除的配置片段 ({{ uninstallPlan.strips.length }})</div>
          <div v-for="item in uninstallPlan.strips" :key="item.path + item.summary" class="plan-item">
            <span>{{ item.summary }}</span>
            <code>{{ item.path }}</code>
          </div>
        </div>

        <div v-if="uninstallPlan.preservedUserItems.length > 0" class="plan-block">
          <div class="plan-title safe-title">将完整保留的自有配置</div>
          <div v-for="kept in uninstallPlan.preservedUserItems" :key="kept" class="plan-kept">{{ kept }}</div>
        </div>

        <div v-if="uninstallPlan.postCommands.length > 0" class="plan-block">
          <div class="plan-title">可选后续命令</div>
          <code v-for="cmd in uninstallPlan.postCommands" :key="cmd" class="plan-cmd">{{ cmd }}</code>
        </div>

        <div style="margin-top: 12px">
          <n-checkbox v-model:checked="uninstallPurgeCustom" @update:checked="loadUninstallPreview">
            同时清除个人自定义规范目录
          </n-checkbox>
        </div>
      </div>

      <template #footer>
        <n-space justify="end">
          <n-button size="small" :disabled="uninstallExecuting" @click="uninstallModalOpen = false">取消</n-button>
          <n-button size="small" type="error" :loading="uninstallExecuting" @click="confirmUninstall">
            确认卸载
          </n-button>
        </n-space>
      </template>
    </n-modal>

    <!-- 更新确认弹窗 -->
    <n-modal v-model:show="updateModalOpen" preset="card" title="确认升级 SCALE Engine" style="max-width: 520px">
      <div class="modal-body">
        <p style="margin: 0 0 10px">
          将从 <strong>v{{ currentVersion }}</strong> 升级至 <strong>v{{ latestVersion }}</strong>（通道：{{ policy.channel === 'beta' ? '测试版' : '稳定版' }}）。
        </p>
        <n-alert type="info" :bordered="false">
          升级完成后将自动重新同步所有已检出的 Agent 规则、Hooks 与插件包，你的自定义规范会自动保留。
        </n-alert>
      </div>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" :disabled="applyingUpdate" @click="updateModalOpen = false">取消</n-button>
          <n-button size="small" type="primary" :loading="applyingUpdate" @click="confirmApplyUpdate">
            立即升级并同步
          </n-button>
        </n-space>
      </template>
    </n-modal>

    <!-- GitHub Releases / 本地离线压缩包安装弹窗 -->
    <n-modal v-model:show="offlineModalOpen" preset="card" title="GitHub Releases / 离线包安装" style="max-width: 560px">
      <n-space vertical :size="10">
        <n-input
          v-model:value="offlineArchivePath"
          size="small"
          placeholder="例如 D:\Downloads\scale-engine-v0.58.0-all-agents-offline.zip"
        />
        <n-input
          v-model:value="offlineExpectedSha"
          size="small"
          placeholder="可选：SHA-256 校验值（留空则自动读取同目录 SHA256SUMS.txt）"
        />
        <n-checkbox v-model:checked="offlineAllAgents">写入全部支持宿主（包括未检出宿主）</n-checkbox>
        <div v-if="offlinePreview" class="plan-block">
          <div class="plan-title">压缩包检查结果</div>
          <div class="plan-item">
            <span>类型：{{ offlinePreview.archiveKind }} {{ offlinePreview.version ? `v${offlinePreview.version}` : '' }}</span>
            <span>校验：{{ offlinePreview.checksumVerified ? 'SHA-256 已验证' : '未提供签名清单' }}</span>
            <span>目标宿主：{{ offlinePreview.targetAgents.join(', ') || '无' }}</span>
          </div>
        </div>
      </n-space>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" :disabled="offlineApplying" @click="offlineModalOpen = false">取消</n-button>
          <n-button size="small" :loading="offlineLoading" :disabled="offlineApplying" @click="previewOfflineArchive">
            检查压缩包
          </n-button>
          <n-button size="small" type="primary" :loading="offlineApplying" :disabled="!offlinePreview" @click="confirmOfflineInstall">
            确认安装
          </n-button>
        </n-space>
      </template>
    </n-modal>
  </div>
</template>

<style scoped>
.lifecycle-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.lifecycle-card {
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
}

.lifecycle-hero {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.lifecycle-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.lifecycle-title {
  font-size: 14px;
  font-weight: 600;
}

.lifecycle-meta-row {
  margin-top: 4px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.55);
}

.policy-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  padding-top: 12px;
}

.policy-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.05);
}

.policy-label {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.8);
}

.agents-toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.agents-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.agents-filter-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.agent-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agent-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.06);
}

.agent-row:hover {
  border-color: rgba(24, 160, 88, 0.35);
}

.agent-main {
  min-width: 0;
  flex: 1;
}

.agent-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dot-active {
  background: #18a058;
  box-shadow: 0 0 0 3px rgba(24, 160, 88, 0.2);
}

.dot-ready {
  background: #f0a020;
}

.dot-idle {
  background: rgba(255, 255, 255, 0.28);
}

.agent-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.agent-path {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.5);
  word-break: break-all;
}

.audit-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.modal-body {
  font-size: 13px;
  line-height: 1.5;
}

.plan-block {
  margin-top: 10px;
}

.plan-title {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}

.safe-title {
  color: #63e2b7;
}

.plan-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  margin-bottom: 4px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.03);
  font-size: 12px;
}

.plan-item code,
.plan-cmd {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.65);
  word-break: break-all;
}

.plan-kept {
  font-size: 12px;
  color: rgba(99, 226, 183, 0.9);
  padding: 2px 0;
}
</style>
