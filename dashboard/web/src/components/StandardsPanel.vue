<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  NAlert,
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NEmpty,
  NInput,
  NPopconfirm,
  NSelect,
  NSpace,
  NSpin,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  NText,
} from 'naive-ui'
import LifecyclePanel, { type LifecycleAgentStatus, type LifecycleOverviewState } from './LifecyclePanel.vue'

interface BuiltinGateItem {
  id: string
  title: string
  stage: string
  severity: string
  enabled: boolean
}

interface CustomRuleItem {
  id: string
  title: string
  category: string
  severity: 'block' | 'warn' | 'off'
  guidance: string
  pattern?: string
  enabled: boolean
  updatedAt: string
}

interface CandidateItem {
  id: string
  title: string
  category: string
  severity: string
  proposedRuleText: string
  source: string
  evidence: string[]
  hitCount: number
  status: string
  updatedAt: string
  auditId?: string
}

interface AuditItem {
  auditId: string
  timestamp: string
  action: string
  candidateId?: string
  decision?: string
  reviewer: string
  rationale: string
}

interface ModuleItem {
  id: string
  fileName: string
  bytes: number
  content: string
}

const loading = ref(false)
const busy = ref(false)
const notice = ref('')
const errorMsg = ref('')

const constitutionText = ref('')
const modules = ref<ModuleItem[]>([])
const builtinGates = ref<BuiltinGateItem[]>([])
const customRules = ref<CustomRuleItem[]>([])
const localMarkdown = ref('')
const agents = ref<LifecycleAgentStatus[]>([])
const lifecycle = ref<LifecycleOverviewState | null>(null)
const candidates = ref<CandidateItem[]>([])
const audits = ref<AuditItem[]>([])

const newRule = ref({
  id: '',
  title: '',
  category: 'custom',
  severity: 'block' as 'block' | 'warn' | 'off',
  guidance: '',
  pattern: '',
})

const editDrafts = ref<Record<string, string>>({})

const detectedAgentsCount = computed(() => agents.value.filter(a => a.detected).length)
const pendingCandidatesCount = computed(() => candidates.value.filter(c => c.status === 'pending-review').length)

const severityOptions = [
  { label: '拦截 (block)', value: 'block' },
  { label: '告警 (warn)', value: 'warn' },
  { label: '关闭 (off)', value: 'off' },
]

/** 拉取三层规范、Agent 探测状态、自定义规则与进化候选队列 */
async function loadOverview() {
  loading.value = true
  errorMsg.value = ''
  try {
    const res = await fetch('/api/standards/overview')
    const data = await res.json()
    constitutionText.value = data.constitution?.content || ''
    modules.value = data.modules || []
    builtinGates.value = data.builtinGates || []
    customRules.value = data.custom?.customRules || []
    localMarkdown.value = data.custom?.localMarkdown || ''
    agents.value = data.agents || []
    lifecycle.value = data.lifecycle || null
    candidates.value = data.candidates || []
    audits.value = data.audits || []
    for (const c of candidates.value) {
      if (!(c.id in editDrafts.value)) editDrafts.value[c.id] = c.proposedRuleText
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

async function runSync(all = false) {
  busy.value = true
  notice.value = ''
  errorMsg.value = ''
  try {
    const res = await fetch('/api/standards/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all }),
    })
    if (!res.ok) throw new Error(await res.text())
    const report = await res.json()
    notice.value = `已同步 ${report.syncedCount ?? 0} 个 Agent 的全局规范与技能`
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function toggleRule(id: string, enabled: boolean) {
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch('/api/standards/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, enabled }),
    })
    if (!res.ok) throw new Error(await res.text())
    notice.value = `规则 ${id} 已${enabled ? '启用' : '关闭'}并同步`
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function createCustomRule() {
  if (!newRule.value.id.trim() || !newRule.value.title.trim() || !newRule.value.guidance.trim()) {
    errorMsg.value = '请填写规则 ID、标题与规范要求'
    return
  }
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch('/api/standards/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newRule.value),
    })
    if (!res.ok) throw new Error(await res.text())
    newRule.value = { id: '', title: '', category: 'custom', severity: 'block', guidance: '', pattern: '' }
    notice.value = '自定义规则已保存并同步到全部已安装 Agent'
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function saveLocalMarkdown() {
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch('/api/standards/custom/markdown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: localMarkdown.value }),
    })
    if (!res.ok) throw new Error(await res.text())
    notice.value = '自定义 Markdown 规范已保存并同步'
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function removeCustomRule(id: string) {
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch(`/api/standards/custom/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.ok) throw new Error(await res.text())
    notice.value = `已删除自定义规则 ${id} 并同步`
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function handleReview(id: string, decision: 'approve' | 'edit-approve' | 'shadow' | 'reject') {
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch(`/api/standards/candidates/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision,
        editedText: decision === 'edit-approve' ? editDrafts.value[id] : undefined,
        rationale: `Dashboard ${decision}`,
      }),
    })
    if (!res.ok) throw new Error(await res.text())
    notice.value = `候选 ${id} 已处理（${decision}）`
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function handleRollback(auditId: string) {
  busy.value = true
  errorMsg.value = ''
  try {
    const res = await fetch(`/api/standards/rollback/${encodeURIComponent(auditId)}`, { method: 'POST' })
    if (!res.ok) throw new Error(await res.text())
    notice.value = `已回滚到审计点 ${auditId} 之前并全量同步`
    await loadOverview()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  void loadOverview()
})
</script>

<template>
  <n-spin :show="loading">
    <n-space vertical :size="16">
      <n-alert v-if="notice" type="success" closable @close="notice = ''">{{ notice }}</n-alert>
      <n-alert v-if="errorMsg" type="error" closable @close="errorMsg = ''">{{ errorMsg }}</n-alert>

      <n-card title="全局工程规范与进化总览">
        <template #header-extra>
          <n-space>
            <n-button size="small" :loading="busy" @click="runSync(false)">同步已检测 Agent ({{ detectedAgentsCount }})</n-button>
            <n-button size="small" type="primary" :loading="busy" @click="runSync(true)">全量写入 ({{ agents.length }})</n-button>
          </n-space>
        </template>
        <n-descriptions :column="4" bordered size="small">
          <n-descriptions-item label="当前版本">v{{ lifecycle?.currentVersion ?? '0.58.0' }}</n-descriptions-item>
          <n-descriptions-item label="细分模块">{{ modules.length }} 个</n-descriptions-item>
          <n-descriptions-item label="自定义规则">{{ customRules.length }} 条</n-descriptions-item>
          <n-descriptions-item label="待审核进化">{{ pendingCandidatesCount }} 条</n-descriptions-item>
        </n-descriptions>
      </n-card>

      <n-tabs type="line" animated default-value="lifecycle">
        <n-tab-pane name="lifecycle" tab="安装、更新与卸载">
          <LifecyclePanel
            :agents="agents"
            :lifecycle="lifecycle"
            :busy="busy"
            @refresh="loadOverview"
            @notify="(m: string) => { errorMsg = ''; notice = m }"
            @error="(m: string) => { notice = ''; errorMsg = m }"
          />
        </n-tab-pane>

        <n-tab-pane name="gates" tab="拦截规则与自定义">
          <n-space vertical :size="16">
            <n-card title="内置 CraftsmanshipGate 拦截开关" size="small">
              <n-space vertical :size="8">
                <div
                  v-for="g in builtinGates"
                  :key="g.id"
                  style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06)"
                >
                  <n-space align="center">
                    <n-tag size="small" type="info">{{ g.stage }}</n-tag>
                    <n-text strong>{{ g.id }}</n-text>
                    <n-text depth="3">{{ g.title }}</n-text>
                  </n-space>
                  <n-switch :value="g.enabled" :disabled="busy" @update:value="(v: boolean) => toggleRule(g.id, v)" />
                </div>
              </n-space>
            </n-card>

            <n-card title="新增自定义规范规则" size="small">
              <n-space vertical :size="10">
                <n-space>
                  <n-input v-model:value="newRule.id" placeholder="规则 ID（如 no-console-log）" style="width:200px" />
                  <n-input v-model:value="newRule.title" placeholder="标题" style="width:200px" />
                  <n-input v-model:value="newRule.category" placeholder="分类（ui/java/vue）" style="width:140px" />
                  <n-select v-model:value="newRule.severity" :options="severityOptions" style="width:140px" />
                </n-space>
                <n-input v-model:value="newRule.guidance" placeholder="规范描述（Agent 必读）" />
                <n-input v-model:value="newRule.pattern" placeholder="可选：正则拦截表达式（留空则只作文字规范）" />
                <n-button type="primary" size="small" :loading="busy" @click="createCustomRule">保存并同步全 Agent</n-button>
              </n-space>
            </n-card>

            <n-card title="自定义规则列表与 Markdown 覆盖层" size="small">
              <n-space vertical :size="12">
                <div
                  v-for="r in customRules"
                  :key="r.id"
                  style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06)"
                >
                  <n-space vertical :size="2">
                    <n-space align="center">
                      <n-tag size="small" :type="r.severity === 'block' ? 'error' : 'warning'">{{ r.severity }}</n-tag>
                      <n-text strong>{{ r.id }}</n-text>
                      <n-text>{{ r.title }}</n-text>
                    </n-space>
                    <n-text depth="3">{{ r.guidance }}</n-text>
                  </n-space>
                  <n-space>
                    <n-switch :value="r.enabled" :disabled="busy" @update:value="(v: boolean) => toggleRule(r.id, v)" />
                    <n-popconfirm @positive-click="removeCustomRule(r.id)">
                      <template #trigger>
                        <n-button size="tiny" type="error" ghost>删除</n-button>
                      </template>
                      确认删除自定义规则 {{ r.id }}？
                    </n-popconfirm>
                  </n-space>
                </div>

                <n-input v-model:value="localMarkdown" type="textarea" :rows="6" placeholder="~/.scale/custom-standards/rules.local.md" />
                <n-button size="small" :loading="busy" @click="saveLocalMarkdown">保存 Markdown 并同步</n-button>
              </n-space>
            </n-card>
          </n-space>
        </n-tab-pane>

        <n-tab-pane name="evolution" :tab="`进化审核 (${pendingCandidatesCount})`">
          <n-space vertical :size="12">
            <n-empty v-if="candidates.length === 0" description="暂无进化候选规则" />
            <n-card v-for="c in candidates" :key="c.id" size="small" :title="`[${c.status}] ${c.title}`">
              <template #header-extra>
                <n-tag size="small">{{ c.source }} · hits={{ c.hitCount }}</n-tag>
              </template>
              <n-space vertical :size="8">
                <n-input v-model:value="editDrafts[c.id]" type="textarea" :rows="2" />
                <n-text depth="3">证据：{{ c.evidence.join(' | ') || '无' }}</n-text>
                <n-space v-if="c.status === 'pending-review' || c.status === 'shadow'">
                  <n-button size="tiny" type="primary" :loading="busy" @click="handleReview(c.id, 'approve')">直接批准</n-button>
                  <n-button size="tiny" type="info" :loading="busy" @click="handleReview(c.id, 'edit-approve')">编辑后批准</n-button>
                  <n-button size="tiny" :loading="busy" @click="handleReview(c.id, 'shadow')">Shadow 观察</n-button>
                  <n-button size="tiny" type="error" ghost :loading="busy" @click="handleReview(c.id, 'reject')">拒绝</n-button>
                </n-space>
              </n-space>
            </n-card>

            <n-card title="审核审计与回滚" size="small">
              <n-empty v-if="audits.length === 0" description="暂无审核记录" />
              <div
                v-for="a in audits"
                :key="a.auditId"
                style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06)"
              >
                <n-text>{{ a.timestamp.slice(0, 19) }} · {{ a.action }} {{ a.candidateId || '' }} ({{ a.decision || a.rolledBackFromAuditId }}) — {{ a.rationale }}</n-text>
                <n-button v-if="a.action === 'review' && (a.decision === 'approve' || a.decision === 'edit-approve')" size="tiny" @click="handleRollback(a.auditId)">
                  回滚此变更
                </n-button>
              </div>
            </n-card>
          </n-space>
        </n-tab-pane>

        <n-tab-pane name="docs" tab="三层规范原文">
          <n-space vertical :size="12">
            <n-card title="Layer 1 · 核心宪法 (always_on)" size="small">
              <pre style="white-space:pre-wrap;font-size:12px">{{ constitutionText }}</pre>
            </n-card>
            <n-card v-for="m in modules" :key="m.id" :title="`Layer 2 · ${m.fileName} (${m.bytes} B)`" size="small">
              <pre style="white-space:pre-wrap;font-size:12px">{{ m.content }}</pre>
            </n-card>
          </n-space>
        </n-tab-pane>
      </n-tabs>
    </n-space>
  </n-spin>
</template>
