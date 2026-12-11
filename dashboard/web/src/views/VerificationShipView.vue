<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { NAlert, NButton, NCard, NEmpty, NSpace, NTabPane, NTabs, NTag } from 'naive-ui'
import { apiFetch } from '../composables/useApi'

interface VerifyResult {
  ok: boolean
  profile: string
  exitCode: number
  durationMs: number
  stdout: string
  stderr: string
}

const activeTab = ref('verify')
const busy = ref(false)
const error = ref('')
const verifyResult = ref<VerifyResult | null>(null)
const evidenceRecords = ref<Array<{ id: string; title: string; status: string; summary?: string }>>([])
const gitDiff = ref<{ branch: string; changedCount: number; changedFiles: string[]; diffPreview: string } | null>(null)
const shipChecks = ref<Array<{ id: string; label: string; passed: boolean; detail: string }>>([])

async function loadAll() {
  error.value = ''
  try {
    const [ev, gd, sc] = await Promise.all([
      apiFetch<{ records: Array<{ id: string; title: string; status: string; summary?: string }> }>('/api/evidence/summary'),
      apiFetch<{ branch: string; changedCount: number; changedFiles: string[]; diffPreview: string }>('/api/git/diff'),
      apiFetch<{ checks: Array<{ id: string; label: string; passed: boolean; detail: string }> }>('/api/ship/checklist'),
    ])
    evidenceRecords.value = ev.records
    gitDiff.value = gd
    shipChecks.value = sc.checks
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function runVerify(profile: string) {
  busy.value = true
  error.value = ''
  try {
    verifyResult.value = await apiFetch<VerifyResult>('/api/evidence/verify', {
      method: 'POST',
      body: JSON.stringify({ profile }),
    })
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

onMounted(() => { void loadAll() })
</script>

<template>
  <div style="display: flex; flex-direction: column; gap: 14px">
    <n-alert v-if="error" type="error">{{ error }}</n-alert>

    <div class="surface-card">
      <div class="section-header">
        <div>
          <h3 class="section-title">实证与门禁实验室 (Verification & Ship)</h3>
          <div class="muted-text">实测命令退出码、常驻规则审计、Git Diff 审查与发版前检查清单</div>
        </div>
        <n-button size="small" @click="loadAll">刷新数据</n-button>
      </div>

      <n-tabs v-model:value="activeTab" type="line">
        <n-tab-pane name="verify" tab="实证命令运行">
          <n-space wrap style="margin-bottom: 12px">
            <n-button size="small" type="primary" :loading="busy" @click="runVerify('rules-audit')">Rules Audit (<=1500)</n-button>
            <n-button size="small" :loading="busy" @click="runVerify('typecheck')">TypeScript Typecheck</n-button>
            <n-button size="small" :loading="busy" @click="runVerify('lint')">ESLint</n-button>
            <n-button size="small" :loading="busy" @click="runVerify('docs-health')">Docs Health</n-button>
            <n-button size="small" :loading="busy" @click="runVerify('learning-health')">Learning Health</n-button>
            <n-button size="small" :loading="busy" @click="runVerify('test-prompts')">Prompt Tests</n-button>
          </n-space>
          <div v-if="verifyResult" style="margin-bottom: 12px">
            <n-space align="center" style="margin-bottom: 6px">
              <n-tag :type="verifyResult.ok ? 'success' : 'error'">
                {{ verifyResult.ok ? 'PASS' : 'FAIL' }} · exit={{ verifyResult.exitCode }}
              </n-tag>
              <span class="muted-text">{{ verifyResult.profile }} · {{ verifyResult.durationMs }}ms</span>
            </n-space>
            <div class="terminal-box">{{ verifyResult.stdout || verifyResult.stderr || '(no output)' }}</div>
          </div>
          <n-empty v-if="!evidenceRecords.length && !verifyResult" description="暂无运行记录，请点击上方按钮实测" />
          <n-card v-for="rec in evidenceRecords.slice(0, 10)" :key="rec.id" size="small" style="margin-bottom: 6px">
            <n-space justify="space-between">
              <span><strong>{{ rec.title }}</strong> — {{ rec.summary || '' }}</span>
              <n-tag :type="rec.status === 'passed' ? 'success' : 'warning'" size="small">{{ rec.status }}</n-tag>
            </n-space>
          </n-card>
        </n-tab-pane>

        <n-tab-pane name="diff" tab="Git Diff 审阅">
          <div v-if="gitDiff">
            <div class="muted-text" style="margin-bottom: 8px">
              分支: {{ gitDiff.branch }} · 改动文件: {{ gitDiff.changedCount }}
            </div>
            <div class="code-block" style="max-height: 420px">{{ gitDiff.diffPreview || '工作区干净，无未提交 diff。' }}</div>
          </div>
        </n-tab-pane>

        <n-tab-pane name="ship" tab="Ship 门禁清单">
          <n-card v-for="chk in shipChecks" :key="chk.id" size="small" style="margin-bottom: 8px">
            <n-space justify="space-between" align="center">
              <span>{{ chk.label }} <span class="muted-text">({{ chk.detail }})</span></span>
              <n-tag :type="chk.passed ? 'success' : 'warning'" size="small">{{ chk.passed ? 'READY' : 'PENDING' }}</n-tag>
            </n-space>
          </n-card>
        </n-tab-pane>
      </n-tabs>
    </div>
  </div>
</template>
