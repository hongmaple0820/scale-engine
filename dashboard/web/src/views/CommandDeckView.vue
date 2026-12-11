<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { NAlert, NButton, NCard, NEmpty, NSpace, NStatistic, NTag } from 'naive-ui'
import { apiFetch } from '../composables/useApi'

const emit = defineEmits<{ navigate: [view: string] }>()

interface BroSummary {
  branch: string
  dirtyFilesCount: number
  headline: string
  activeTasks: Array<{ id: string; name: string; phase: string; status: string }>
  blockers: string[]
  decisionsNeeded: Array<{
    id: string
    title: string
    context: string
    optionA: string
    optionB: string
    recommended: 'A' | 'B'
  }>
}

const loading = ref(false)
const error = ref('')
const bro = ref<BroSummary | null>(null)
const rulesTokens = ref<number | null>(null)
const agentSessions = ref(0)

async function loadOverview() {
  loading.value = true
  error.value = ''
  try {
    const [broRes, rulesRes, acRes] = await Promise.allSettled([
      apiFetch<{ summary: BroSummary }>('/api/prompts/bro'),
      apiFetch<{ report: { residentRuleTokens: number } }>('/api/rules/audit'),
      apiFetch<{ summary?: { sessions?: number } }>('/api/agent-control'),
    ])
    if (broRes.status === 'fulfilled') bro.value = broRes.value.summary
    if (rulesRes.status === 'fulfilled') rulesTokens.value = rulesRes.value.report.residentRuleTokens
    if (acRes.status === 'fulfilled') agentSessions.value = acRes.value.summary?.sessions ?? 0
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

onMounted(() => { void loadOverview() })
</script>

<template>
  <div>
    <div class="section-header">
      <div>
        <h2 class="section-title">指挥台 · /bro 30 秒拍板摘要</h2>
        <div class="muted-text">{{ bro?.headline || '正在读取当前分支、活跃任务与门禁状态...' }}</div>
      </div>
      <n-space>
        <n-button size="small" :loading="loading" @click="loadOverview">刷新摘要</n-button>
        <n-button size="small" type="primary" @click="emit('navigate', 'prompts')">去 Prompt Studio 对齐需求</n-button>
      </n-space>
    </div>

    <n-alert v-if="error" type="error" style="margin-bottom: 12px">{{ error }}</n-alert>

    <div class="kpi-grid">
      <n-card size="small"><n-statistic label="当前分支" :value="bro?.branch || '-'" /></n-card>
      <n-card size="small"><n-statistic label="未提交改动" :value="bro?.dirtyFilesCount ?? 0" /></n-card>
      <n-card size="small"><n-statistic label="活跃任务" :value="bro?.activeTasks.length ?? 0" /></n-card>
      <n-card size="small"><n-statistic label="阻断项" :value="bro?.blockers.length ?? 0" /></n-card>
      <n-card size="small"><n-statistic label="Agent 会话" :value="agentSessions" /></n-card>
      <n-card size="small">
        <n-statistic label="常驻规则 Tokens" :value="rulesTokens ?? '-'">
          <template #suffix><span class="muted-text">/ 1500</span></template>
        </n-statistic>
      </n-card>
    </div>

    <div class="surface-card" style="margin-bottom: 16px">
      <div class="section-header">
        <h3 class="section-title">需要你拍板的选项</h3>
        <n-tag size="small" type="info">pstack /bro</n-tag>
      </div>
      <n-empty v-if="!bro?.decisionsNeeded.length" description="暂无待拍板事项" />
      <div v-for="card in bro?.decisionsNeeded" :key="card.id" class="decision-card">
        <div style="font-weight: 600; margin-bottom: 4px">{{ card.title }}</div>
        <div class="muted-text" style="margin-bottom: 8px">{{ card.context }}</div>
        <n-space>
          <n-tag :type="card.recommended === 'A' ? 'success' : 'default'" size="small">
            A: {{ card.optionA }} {{ card.recommended === 'A' ? '(推荐)' : '' }}
          </n-tag>
          <n-tag :type="card.recommended === 'B' ? 'success' : 'default'" size="small">
            B: {{ card.optionB }} {{ card.recommended === 'B' ? '(推荐)' : '' }}
          </n-tag>
        </n-space>
      </div>
    </div>

    <div class="surface-card">
      <div class="section-header">
        <h3 class="section-title">快速工作区直达</h3>
      </div>
      <n-space wrap>
        <n-button @click="emit('navigate', 'prompts')">1. 需求对齐与 /reframe 升维</n-button>
        <n-button @click="emit('navigate', 'agents')">2. Agent SSE 流式执行台</n-button>
        <n-button @click="emit('navigate', 'verify')">3. 实证测试与 Ship 审阅</n-button>
        <n-button @click="emit('navigate', 'cortex')">4. Cortex 本能进化与图谱</n-button>
        <n-button @click="emit('navigate', 'system')">5. 规范 / 生命周期 / Media 工坊</n-button>
      </n-space>
    </div>
  </div>
</template>
