<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import * as echarts from 'echarts/core'
import { GraphChart } from 'echarts/charts'
import { LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { NAlert, NButton, NCard, NEmpty, NSpace, NStatistic, NTag } from 'naive-ui'
import { apiFetch } from '../composables/useApi'

echarts.use([GraphChart, LegendComponent, TooltipComponent, CanvasRenderer])

interface InstinctItem {
  id: string
  trigger: string
  confidence: number
  domain: string
  action: string
  observations: number
  hitRate: number
}

interface GraphData {
  nodes: Array<{ id: string; label: string; group: string }>
  edges: Array<{ source: string; target: string; label?: string }>
}

const instincts = ref<InstinctItem[]>([])
const roi = ref<{ gates?: { passRate?: number; totalRuns?: number }; instincts?: { totalExtracted?: number; hitRate?: number } } | null>(null)
const injectPreview = ref('')
const statusMsg = ref('')
const error = ref('')
const busy = ref(false)
const graphRef = ref<HTMLElement | null>(null)
let chart: echarts.ECharts | null = null

async function loadAll() {
  error.value = ''
  try {
    const [instRes, metricsRes, previewRes, topoRes] = await Promise.allSettled([
      apiFetch<{ instincts: InstinctItem[] }>('/api/cortex/instincts'),
      apiFetch<{ metrics: typeof roi.value }>('/api/cortex/metrics'),
      apiFetch<{ content: string }>('/api/cortex/inject-preview'),
      apiFetch<GraphData>('/api/topology'),
    ])
    if (instRes.status === 'fulfilled') instincts.value = instRes.value.instincts
    if (metricsRes.status === 'fulfilled') roi.value = metricsRes.value.metrics
    if (previewRes.status === 'fulfilled') injectPreview.value = previewRes.value.content
    if (topoRes.status === 'fulfilled') {
      await nextTick()
      renderGraph(topoRes.value)
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function renderGraph(data: GraphData) {
  if (!graphRef.value) return
  if (!chart) chart = echarts.init(graphRef.value)
  const nodes = (data.nodes || []).slice(0, 60).map(n => ({
    id: n.id,
    name: n.label || n.id,
    symbolSize: 16,
    category: n.group || 'module',
  }))
  const nodeIds = new Set(nodes.map(n => n.id))
  const links = (data.edges || [])
    .filter(e => nodeIds.has(e.source) && nodeIds.has(e.target))
    .slice(0, 120)
    .map(e => ({ source: e.source, target: e.target }))

  chart.setOption({
    tooltip: { trigger: 'item' },
    series: [{
      type: 'graph',
      layout: 'force',
      roam: true,
      data: nodes,
      links,
      force: { repulsion: 90, edgeLength: 60 },
      label: { show: nodes.length <= 25, fontSize: 11 },
    }],
  })
}

async function runEvolve() {
  busy.value = true
  statusMsg.value = ''
  try {
    const res = await apiFetch<{ observationsCount: number; extractedCount: number; savedCount: number }>('/api/cortex/evolve', {
      method: 'POST',
    })
    statusMsg.value = `进化完成：扫描 ${res.observationsCount} 条观察 → 提取 ${res.extractedCount} 条 → 保存 ${res.savedCount} 条`
    await loadAll()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function actInstinct(id: string, action: 'approve' | 'reject' | 'promote') {
  busy.value = true
  statusMsg.value = ''
  error.value = ''
  try {
    await apiFetch(`/api/cortex/instincts/${encodeURIComponent(id)}/${action}`, { method: 'POST' })
    statusMsg.value = action === 'promote'
      ? `本能 ${id} 已晋升写入 .scale/policy.yaml Shield 硬门禁`
      : `已完成操作: ${action} (${id})`
    await loadAll()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

onMounted(() => { void loadAll() })
onBeforeUnmount(() => {
  chart?.dispose()
  chart = null
})
</script>

<template>
  <div style="display: flex; flex-direction: column; gap: 14px">
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert v-if="statusMsg" type="success">{{ statusMsg }}</n-alert>

    <div class="kpi-grid">
      <n-card size="small"><n-statistic label="Cortex 本能数" :value="instincts.length" /></n-card>
      <n-card size="small"><n-statistic label="门禁运行数" :value="roi?.gates?.totalRuns ?? 0" /></n-card>
      <n-card size="small"><n-statistic label="门禁通过率" :value="`${Math.round((roi?.gates?.passRate ?? 0) * 100)}%`" /></n-card>
      <n-card size="small"><n-statistic label="本能命中率" :value="`${Math.round((roi?.instincts?.hitRate ?? 0) * 100)}%`" /></n-card>
    </div>

    <div class="surface-card">
      <div class="section-header">
        <div>
          <h3 class="section-title">Cortex 本能管理 & Shield 自动晋升</h3>
          <div class="muted-text">高置信度本能（>= 0.7）可一键晋升为 Shield 拦截规则（纠错倒金字塔底层向上跃迁）</div>
        </div>
        <n-space>
          <n-button size="small" :loading="busy" @click="loadAll">刷新</n-button>
          <n-button size="small" type="primary" :loading="busy" @click="runEvolve">触发 Cortex 进化周期</n-button>
        </n-space>
      </div>

      <n-empty v-if="!instincts.length" description="暂无已提取的 Cortex 本能，可点击上方触发提取" />
      <div v-for="item in instincts" :key="item.id" class="decision-card">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px">
          <div>
            <strong>{{ item.trigger }}</strong>
            <n-tag size="tiny" style="margin-left: 6px">{{ item.domain }}</n-tag>
            <n-tag size="tiny" :type="item.confidence >= 0.7 ? 'success' : 'warning'" style="margin-left: 6px">
              置信度 {{ item.confidence }}
            </n-tag>
          </div>
          <n-space>
            <n-button size="tiny" @click="actInstinct(item.id, 'approve')">强化 (+0.1)</n-button>
            <n-button size="tiny" type="primary" :disabled="item.confidence < 0.7" @click="actInstinct(item.id, 'promote')">晋升 Shield</n-button>
            <n-button size="tiny" type="error" @click="actInstinct(item.id, 'reject')">拒绝</n-button>
          </n-space>
        </div>
        <div class="muted-text" style="margin-top: 4px">{{ item.action }}</div>
      </div>
    </div>

    <div class="surface-card">
      <div class="section-header">
        <h3 class="section-title">仓库拓扑与知识图谱（按需加载 ECharts）</h3>
      </div>
      <div ref="graphRef" class="graph-canvas" />
    </div>

    <div v-if="injectPreview" class="surface-card">
      <h3 class="section-title" style="margin-bottom: 8px">SessionStart 注入预览</h3>
      <div class="code-block" style="max-height: 220px">{{ injectPreview }}</div>
    </div>
  </div>
</template>
