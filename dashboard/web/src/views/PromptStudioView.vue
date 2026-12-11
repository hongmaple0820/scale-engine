<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NAlert, NButton, NCard, NEmpty, NInput, NProgress, NSelect, NSpace, NTag } from 'naive-ui'
import { apiFetch } from '../composables/useApi'

interface CatalogTemplate {
  id: string
  kind: 'vibe' | 'phase' | 'pstack'
  title: string
  phase: string
  role: string
  scenario: string
}

interface AlignResult {
  restatement: { goal: string; coreContradiction: string; nonGoals: string }
  ambiguity: { score: number; blocked: boolean; requiresQuestioning: boolean }
  answeredCount: number
  remainingCount: number
  readyToDispatch: boolean
  nextQuestion: {
    id: string
    question: string
    options: Array<{ id: string; label: string; explanation: string; recommended?: boolean }>
  } | null
  proofContract: {
    goal: string
    nonGoals: string[]
    verificationCommands: string[]
    redlines: string[]
  }
  alignedPrompt: string
}

interface ReframeResult {
  detectedDomain: string
  terms: Array<{ term: string; plainExplanation: string; architecturalImpact: string }>
  reframedPrompt: string
}

interface SharpenResult {
  sprawlDetected: boolean
  sprawlSignals: string[]
  antiPatchWarnings: string[]
  primaryBottleneck: string
  sharpenedPrompt: string
}

const search = ref('')
const templates = ref<CatalogTemplate[]>([])
const selectedTemplateId = ref<string>('')
const renderedTemplate = ref<string>('')

const rawPrompt = ref('')
const taskTitle = ref('')
const answers = ref<Record<string, string>>({})
const alignRes = ref<AlignResult | null>(null)
const reframeRes = ref<ReframeResult | null>(null)
const sharpenRes = ref<SharpenResult | null>(null)
const selectedTerms = ref<string[]>([])
const dispatchStatus = ref('')
const busy = ref(false)
const error = ref('')

const filteredTemplates = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return templates.value
  return templates.value.filter(t =>
    t.title.toLowerCase().includes(q)
    || t.id.toLowerCase().includes(q)
    || t.scenario.toLowerCase().includes(q),
  )
})

const ambiguityPercent = computed(() => Math.round((alignRes.value?.ambiguity.score ?? 0) * 100))

async function loadCatalog() {
  try {
    const res = await apiFetch<{ templates: CatalogTemplate[] }>('/api/prompts/catalog')
    templates.value = res.templates
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function selectTemplate(tpl: CatalogTemplate) {
  selectedTemplateId.value = tpl.id
  try {
    const res = await apiFetch<{ rendered: string }>('/api/prompts/catalog/render', {
      method: 'POST',
      body: JSON.stringify({ id: tpl.id, scenario: rawPrompt.value || tpl.scenario }),
    })
    renderedTemplate.value = res.rendered
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function runAlign() {
  if (!rawPrompt.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const res = await apiFetch<{ result: AlignResult }>('/api/prompts/align', {
      method: 'POST',
      body: JSON.stringify({ rawPrompt: rawPrompt.value, answers: answers.value }),
    })
    alignRes.value = res.result
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function pickOption(questionId: string, optionId: string) {
  answers.value = { ...answers.value, [questionId]: optionId }
  void runAlign()
}

async function runReframeAndSharpen() {
  if (!rawPrompt.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const [r1, r2] = await Promise.all([
      apiFetch<{ result: ReframeResult }>('/api/prompts/reframe', {
        method: 'POST',
        body: JSON.stringify({ rawPrompt: rawPrompt.value, selectedTerms: selectedTerms.value }),
      }),
      apiFetch<{ result: SharpenResult }>('/api/prompts/sharpen', {
        method: 'POST',
        body: JSON.stringify({ rawPrompt: rawPrompt.value }),
      }),
    ])
    reframeRes.value = r1.result
    sharpenRes.value = r2.result
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function toggleTerm(term: string) {
  if (selectedTerms.value.includes(term)) {
    selectedTerms.value = selectedTerms.value.filter(t => t !== term)
  } else {
    selectedTerms.value = [...selectedTerms.value, term]
  }
  void runReframeAndSharpen()
}

async function dispatchToTask(dispatchToSession: boolean) {
  const promptText = [
    alignRes.value?.alignedPrompt,
    reframeRes.value?.reframedPrompt,
    sharpenRes.value?.sharpenedPrompt,
    renderedTemplate.value,
  ].filter(Boolean).join('\n\n') || rawPrompt.value

  if (!promptText.trim()) return
  busy.value = true
  error.value = ''
  dispatchStatus.value = ''
  try {
    const res = await apiFetch<{ task: { taskId?: string; id?: string; name: string } }>('/api/prompts/dispatch', {
      method: 'POST',
      body: JSON.stringify({
        title: taskTitle.value.trim() || rawPrompt.value.slice(0, 48) || 'Prompt Studio Task',
        prompt: promptText,
        proofContract: alignRes.value?.proofContract,
        dispatchToSession,
        sessionId: 'default-agent',
      }),
    })
    dispatchStatus.value = `已创建任务 ${res.task.taskId || res.task.id} (${res.task.name})${dispatchToSession ? ' 并已派发到 Agent 会话' : ''}`
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

onMounted(() => { void loadCatalog() })
</script>

<template>
  <div class="studio-grid">
    <div class="surface-card">
      <div class="section-header">
        <h3 class="section-title">PromptCatalog ({{ filteredTemplates.length }})</h3>
      </div>
      <n-input v-model:value="search" placeholder="搜索模板..." size="small" clearable style="margin-bottom: 10px" />
      <div style="max-height: 62vh; overflow: auto; display: flex; flex-direction: column; gap: 6px">
        <button
          v-for="tpl in filteredTemplates"
          :key="tpl.id"
          type="button"
          class="decision-card"
          style="text-align: left; cursor: pointer"
          :style="selectedTemplateId === tpl.id ? 'border-color: var(--accent-primary);' : ''"
          @click="selectTemplate(tpl)"
        >
          <div style="display: flex; justify-content: space-between; gap: 6px">
            <strong style="font-size: 13px">{{ tpl.title }}</strong>
            <n-tag size="tiny">{{ tpl.kind }}</n-tag>
          </div>
          <div class="muted-text" style="font-size: 11px; margin-top: 2px">{{ tpl.scenario }}</div>
        </button>
      </div>
    </div>

    <div style="display: flex; flex-direction: column; gap: 14px">
      <n-alert v-if="error" type="error">{{ error }}</n-alert>
      <n-alert v-if="dispatchStatus" type="success">{{ dispatchStatus }}</n-alert>

      <div class="surface-card">
        <div class="section-header">
          <h3 class="section-title">Step 1 · 目标输入与模糊度检测 (Align)</h3>
          <n-tag v-if="alignRes" :type="alignRes.ambiguity.blocked ? 'error' : alignRes.ambiguity.requiresQuestioning ? 'warning' : 'success'" size="small">
            模糊度 {{ alignRes.ambiguity.score }}
          </n-tag>
        </div>
        <n-input v-model:value="taskTitle" placeholder="可选任务标题（例如：Dashboard 交互重构）" style="margin-bottom: 8px" />
        <n-input
          v-model:value="rawPrompt"
          type="textarea"
          :rows="3"
          placeholder="输入原始想法（哪怕只有几句话），点击「对齐目标」启动 3 句复述 + 单问决策树..."
        />
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 10px; gap: 12px">
          <n-progress
            v-if="alignRes"
            type="line"
            :percentage="ambiguityPercent"
            :status="alignRes.ambiguity.blocked ? 'error' : alignRes.ambiguity.requiresQuestioning ? 'warning' : 'success'"
            style="max-width: 240px"
          />
          <n-space>
            <n-button type="primary" :loading="busy" @click="runAlign">1. 对齐目标 (Align)</n-button>
            <n-button :loading="busy" @click="runReframeAndSharpen">2. 术语升维 + 纵深打磨</n-button>
          </n-space>
        </div>
      </div>

      <div v-if="alignRes" class="surface-card">
        <h3 class="section-title" style="margin-bottom: 8px">3 句目标复述 & 单问采访</h3>
        <ul style="margin: 0 0 12px 18px; line-height: 1.6">
          <li>{{ alignRes.restatement.goal }}</li>
          <li>{{ alignRes.restatement.coreContradiction }}</li>
          <li>{{ alignRes.restatement.nonGoals }}</li>
        </ul>
        <div v-if="alignRes.nextQuestion" class="decision-card">
          <div style="font-weight: 600; margin-bottom: 8px">{{ alignRes.nextQuestion.question }}</div>
          <n-space vertical>
            <n-button
              v-for="opt in alignRes.nextQuestion.options"
              :key="opt.id"
              :type="opt.recommended ? 'primary' : 'default'"
              size="small"
              @click="pickOption(alignRes.nextQuestion!.id, opt.id)"
            >
              {{ opt.label }} — {{ opt.explanation }}
            </n-button>
          </n-space>
        </div>
        <n-alert v-else type="success">对齐完成！已覆盖所有决策点，可随时派发任务。</n-alert>
      </div>

      <div v-if="reframeRes || sharpenRes" class="surface-card">
        <div class="section-header">
          <h3 class="section-title">Step 3 · /reframe 专业术语锚点 & /sharpen 纵深聚焦</h3>
          <n-tag v-if="reframeRes" size="small" type="info">领域: {{ reframeRes.detectedDomain }}</n-tag>
        </div>
        <div v-if="reframeRes" class="chip-row" style="margin-bottom: 12px">
          <button
            v-for="term in reframeRes.terms"
            :key="term.term"
            type="button"
            class="term-chip"
            :class="{ selected: selectedTerms.includes(term.term) }"
            :title="term.plainExplanation"
            @click="toggleTerm(term.term)"
          >
            {{ term.term }} ({{ term.architecturalImpact }})
          </button>
        </div>
        <n-alert v-if="sharpenRes?.antiPatchWarnings.length" type="warning" style="margin-bottom: 8px">
          {{ sharpenRes.antiPatchWarnings[0] }}
        </n-alert>
        <div v-if="sharpenRes" class="code-block">{{ sharpenRes.sharpenedPrompt }}</div>
      </div>

      <div v-if="renderedTemplate" class="surface-card">
        <h3 class="section-title" style="margin-bottom: 8px">模板预览（已自动注入项目事实）</h3>
        <div class="code-block">{{ renderedTemplate }}</div>
      </div>

      <div class="surface-card">
        <div class="section-header">
          <h3 class="section-title">Step 4 · 一键立项与派发</h3>
          <n-space>
            <n-button :disabled="!rawPrompt.trim() && !renderedTemplate" :loading="busy" @click="dispatchToTask(false)">
              创建 Agent OS 任务
            </n-button>
            <n-button type="primary" :disabled="!rawPrompt.trim() && !renderedTemplate" :loading="busy" @click="dispatchToTask(true)">
              创建并派发到 Agent 执行
            </n-button>
          </n-space>
        </div>
      </div>
    </div>
  </div>
</template>
