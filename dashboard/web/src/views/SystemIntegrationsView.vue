<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { NAlert, NButton, NTabPane, NTabs, NTag } from 'naive-ui'
import StandardsPanel from '../components/StandardsPanel.vue'
import LifecyclePanel from '../components/LifecyclePanel.vue'
import MediaStudio from '../components/MediaStudio.vue'
import { apiFetch } from '../composables/useApi'

const activeTab = ref('standards')
const rulesReport = ref<{
  residentRuleTokens: number
  tokenBudget: number
  withinBudget: boolean
  residentFiles: Array<{ path: string; tokens: number; bytes: number }>
  duplicateSkills: Array<{ canonical: string; duplicate: string }>
} | null>(null)
const error = ref('')

async function loadRulesAudit() {
  error.value = ''
  try {
    const res = await apiFetch<{ report: typeof rulesReport.value }>('/api/rules/audit')
    rulesReport.value = res.report
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

onMounted(() => { void loadRulesAudit() })
</script>

<template>
  <div class="surface-card">
    <n-tabs v-model:value="activeTab" type="line">
      <n-tab-pane name="standards" tab="全局规范与门禁">
        <StandardsPanel />
      </n-tab-pane>
      <n-tab-pane name="lifecycle" tab="全生命周期管理">
        <LifecyclePanel />
      </n-tab-pane>
      <n-tab-pane name="media" tab="Media 创作工坊">
        <MediaStudio />
      </n-tab-pane>
      <n-tab-pane name="rules" tab="常驻规则 Token 审计">
        <n-alert v-if="error" type="error" style="margin-bottom: 10px">{{ error }}</n-alert>
        <div v-if="rulesReport">
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px">
            <n-tag :type="rulesReport.withinBudget ? 'success' : 'error'">
              常驻规则: {{ rulesReport.residentRuleTokens }} / {{ rulesReport.tokenBudget }} tokens
            </n-tag>
            <n-tag :type="rulesReport.duplicateSkills.length === 0 ? 'success' : 'warning'">
              重复 Skill 对: {{ rulesReport.duplicateSkills.length }}
            </n-tag>
            <n-button size="small" @click="loadRulesAudit">重新扫描</n-button>
          </div>
          <div v-for="f in rulesReport.residentFiles" :key="f.path" class="decision-card">
            <strong>{{ f.path }}</strong> — {{ f.tokens }} tokens ({{ f.bytes }} bytes)
          </div>
        </div>
      </n-tab-pane>
    </n-tabs>
  </div>
</template>
