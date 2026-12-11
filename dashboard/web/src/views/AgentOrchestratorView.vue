<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NAlert, NButton, NCard, NEmpty, NInput, NRadioButton, NRadioGroup, NSelect, NSpace, NTag } from 'naive-ui'
import { apiFetch } from '../composables/useApi'
import { useSseStream } from '../composables/useSseStream'

interface SessionSummary {
  sessionId: string
  name: string
  platformId: string
  modelId: string
  status: string
  executor?: string
}

interface DispatchRecord {
  issueId: string
  state: string
  workspaceId: string
  branch: string
  attempts: number
  pid?: number
  exitCode?: number | null
}

const sessions = ref<SessionSummary[]>([])
const selectedSessionId = ref('default-agent')
const promptInput = ref('')
const execMode = ref<'plan-only' | 'agent-cli'>('plan-only')
const orchestratorDispatches = ref<DispatchRecord[]>([])
const runningStatus = ref<{ running: boolean; command?: string; elapsedMs?: number }>({ running: false })
const error = ref('')
const busy = ref(false)
const { connected, logs, connect, disconnect, clear, appendLog } = useSseStream()

const sessionOptions = computed(() =>
  sessions.value.map(s => ({ label: `${s.name} (${s.platformId})`, value: s.sessionId })),
)

async function refresh() {
  try {
    const [ac, orch] = await Promise.all([
      apiFetch<{ sessions: SessionSummary[] }>('/api/agent-control'),
      apiFetch<{ dispatches: DispatchRecord[] }>('/api/orchestrator/status'),
    ])
    sessions.value = ac.sessions
    if (ac.sessions.length > 0 && !ac.sessions.some(s => s.sessionId === selectedSessionId.value)) {
      selectedSessionId.value = ac.sessions[0].sessionId
    }
    orchestratorDispatches.value = orch.dispatches
    const st = await apiFetch<{ running: boolean; command?: string; elapsedMs?: number }>(
      `/api/agents/runs/${encodeURIComponent(selectedSessionId.value)}/status`,
    )
    runningStatus.value = st
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function sendPrompt() {
  if (!promptInput.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    if (execMode.value === 'agent-cli') {
      await apiFetch(`/api/agent-control/sessions/${encodeURIComponent(selectedSessionId.value)}`, {
        method: 'PUT',
        body: JSON.stringify({ executor: 'agent-cli', mode: 'live-guarded', localExecutor: true }),
      })
      connect(`/api/agents/runs/${encodeURIComponent(selectedSessionId.value)}/stream`)
    }
    const res = await apiFetch<{ message: { status: string; responsePreview?: string; text?: string } }>(
      `/api/agent-control/sessions/${encodeURIComponent(selectedSessionId.value)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          text: promptInput.value,
          dryRun: execMode.value === 'plan-only',
        }),
      },
    )
    appendLog('status', `[${execMode.value}] status=${res.message.status} ${res.message.responsePreview || ''}`)
    promptInput.value = ''
    await refresh()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function cancelActiveRun() {
  try {
    await apiFetch(`/api/agents/runs/${encodeURIComponent(selectedSessionId.value)}/cancel`, { method: 'POST' })
    appendLog('status', '已发送取消指令 (SIGTERM)')
    await refresh()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

onMounted(() => { void refresh() })
</script>

<template>
  <div style="display: flex; flex-direction: column; gap: 14px">
    <n-alert v-if="error" type="error">{{ error }}</n-alert>

    <div class="surface-card">
      <div class="section-header">
        <div>
          <h3 class="section-title">Agent 实时流式执行台</h3>
          <div class="muted-text">清晰区分「规划预览 (plan-only)」与「真实 CLI 执行 (agent-cli)」</div>
        </div>
        <n-space>
          <n-tag :type="connected ? 'success' : 'default'" size="small">SSE: {{ connected ? '已连接' : '空闲' }}</n-tag>
          <n-tag v-if="runningStatus.running" type="warning" size="small">
            运行中 ({{ Math.round((runningStatus.elapsedMs ?? 0) / 1000) }}s)
          </n-tag>
          <n-button size="small" @click="refresh">刷新状态</n-button>
        </n-space>
      </div>

      <n-space wrap align="center" style="margin-bottom: 10px">
        <n-select v-model:value="selectedSessionId" :options="sessionOptions" style="min-width: 240px" />
        <n-radio-group v-model:value="execMode" size="small">
          <n-radio-button value="plan-only">仅规划预览 (plan-only)</n-radio-button>
          <n-radio-button value="agent-cli">真实 CLI 执行 (agent-cli)</n-radio-button>
        </n-radio-group>
      </n-space>

      <n-input v-model:value="promptInput" type="textarea" :rows="3" placeholder="输入指令发送到选定 Agent 会话..." />
      <n-space style="margin-top: 10px">
        <n-button type="primary" :loading="busy" @click="sendPrompt">
          {{ execMode === 'agent-cli' ? '派发真实执行' : '生成规划预览' }}
        </n-button>
        <n-button type="error" :disabled="!runningStatus.running" @click="cancelActiveRun">停止当前执行</n-button>
        <n-button @click="connect(`/api/agents/runs/${encodeURIComponent(selectedSessionId)}/stream`)">连接日志流</n-button>
        <n-button @click="disconnect">断开流</n-button>
        <n-button @click="clear">清空终端</n-button>
      </n-space>
    </div>

    <div class="surface-card">
      <div class="section-header">
        <h3 class="section-title">实时输出终端</h3>
      </div>
      <div class="terminal-box">
        <div v-if="!logs.length" class="muted-text">等待 SSE 日志事件...</div>
        <div v-for="entry in logs" :key="entry.id">
          <span style="opacity: 0.6">[{{ entry.type }}]</span> {{ entry.text }}
        </div>
      </div>
    </div>

    <div class="surface-card">
      <div class="section-header">
        <h3 class="section-title">Orchestrator Worktree 调度列表</h3>
      </div>
      <n-empty v-if="!orchestratorDispatches.length" description="暂无正在调度的 Orchestrator worktree" />
      <n-card v-for="rec in orchestratorDispatches" :key="rec.issueId" size="small" style="margin-bottom: 8px">
        <strong>#{{ rec.issueId }}</strong> · {{ rec.state }} · 分支 {{ rec.branch }} · PID {{ rec.pid ?? '-' }} · Exit {{ rec.exitCode ?? '-' }}
      </n-card>
    </div>
  </div>
</template>
