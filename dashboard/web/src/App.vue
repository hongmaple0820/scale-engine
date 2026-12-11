<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  darkTheme,
  NAlert,
  NButton,
  NConfigProvider,
  NInput,
  NLayout,
  NLayoutContent,
  NLayoutHeader,
  NLayoutSider,
  NMenu,
  NModal,
  NSpace,
  NSpin,
  NTag,
  zhCN,
} from 'naive-ui'
import { authRequiredState, apiFetch, getStoredToken, setStoredToken } from './composables/useApi'

type WorkspaceKey = 'deck' | 'prompts' | 'agents' | 'verify' | 'cortex' | 'system'

const CommandDeckView = defineAsyncComponent(() => import('./views/CommandDeckView.vue'))
const PromptStudioView = defineAsyncComponent(() => import('./views/PromptStudioView.vue'))
const AgentOrchestratorView = defineAsyncComponent(() => import('./views/AgentOrchestratorView.vue'))
const VerificationShipView = defineAsyncComponent(() => import('./views/VerificationShipView.vue'))
const CortexKnowledgeView = defineAsyncComponent(() => import('./views/CortexKnowledgeView.vue'))
const SystemIntegrationsView = defineAsyncComponent(() => import('./views/SystemIntegrationsView.vue'))

const VIEW_MAP: Record<WorkspaceKey, ReturnType<typeof defineAsyncComponent>> = {
  deck: CommandDeckView,
  prompts: PromptStudioView,
  agents: AgentOrchestratorView,
  verify: VerificationShipView,
  cortex: CortexKnowledgeView,
  system: SystemIntegrationsView,
}

const MENU_OPTIONS = [
  { label: '指挥台 /bro', key: 'deck' },
  { label: 'Prompt Studio', key: 'prompts' },
  { label: 'Agent & Orchestrator', key: 'agents' },
  { label: '实证与 Ship', key: 'verify' },
  { label: 'Cortex & 图谱', key: 'cortex' },
  { label: '系统 / 规范 / Media', key: 'system' },
]

const themeMode = ref<'dark' | 'light'>(
  (typeof localStorage !== 'undefined' && localStorage.getItem('scale-dashboard-theme') === 'light') ? 'light' : 'dark',
)
const activeKey = ref<WorkspaceKey>('deck')
const paletteOpen = ref(false)
const paletteQuery = ref('')
const tokenInput = ref(getStoredToken())
const loginError = ref('')
const loggingIn = ref(false)

const naiveTheme = computed(() => (themeMode.value === 'dark' ? darkTheme : null))
const activeComponent = computed(() => VIEW_MAP[activeKey.value])

const filteredMenu = computed(() => {
  const q = paletteQuery.value.trim().toLowerCase()
  if (!q) return MENU_OPTIONS
  return MENU_OPTIONS.filter(item => item.label.toLowerCase().includes(q) || item.key.includes(q))
})

function applyTheme(mode: 'dark' | 'light') {
  themeMode.value = mode
  document.documentElement.dataset.theme = mode
  try { localStorage.setItem('scale-dashboard-theme', mode) } catch { /* ignore */ }
}

function toggleTheme() {
  applyTheme(themeMode.value === 'dark' ? 'light' : 'dark')
}

function navigate(key: string) {
  if (key in VIEW_MAP) activeKey.value = key as WorkspaceKey
  paletteOpen.value = false
}

async function submitLogin() {
  loggingIn.value = true
  loginError.value = ''
  try {
    await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ token: tokenInput.value }),
    })
    setStoredToken(tokenInput.value)
    authRequiredState.value = false
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loggingIn.value = false
  }
}

function onGlobalKeydown(evt: KeyboardEvent) {
  if ((evt.metaKey || evt.ctrlKey) && evt.key.toLowerCase() === 'k') {
    evt.preventDefault()
    paletteOpen.value = !paletteOpen.value
  }
}

onMounted(() => {
  applyTheme(themeMode.value)
  const bootstrap = (window as unknown as { __SCALE_DASHBOARD_BOOTSTRAP__?: { authRequired?: boolean } }).__SCALE_DASHBOARD_BOOTSTRAP__
  if (bootstrap?.authRequired) {
    authRequiredState.value = true
  }
  window.addEventListener('keydown', onGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <n-config-provider :theme="naiveTheme" :locale="zhCN">
    <div class="app-shell">
      <n-layout has-sider class="layout">
        <n-layout-sider bordered :width="220" class="sider">
          <div class="brand">
            <span class="brand-mark">S</span>
            <div>
              <div class="brand-title">SCALE Engine</div>
              <div class="brand-sub">pstack Workbench</div>
            </div>
          </div>
          <n-menu
            :value="activeKey"
            :options="MENU_OPTIONS"
            @update:value="navigate"
          />
        </n-layout-sider>

        <n-layout class="main-layout">
          <n-layout-header class="topbar">
            <n-space align="center">
              <strong style="font-size: 14px">{{ MENU_OPTIONS.find(m => m.key === activeKey)?.label }}</strong>
              <n-tag size="small" type="success">6 Workspaces</n-tag>
            </n-space>
            <n-space align="center">
              <n-button size="small" @click="paletteOpen = true">Cmd/Ctrl + K</n-button>
              <n-button size="small" @click="toggleTheme">
                {{ themeMode === 'dark' ? '浅色主题' : '深色主题' }}
              </n-button>
            </n-space>
          </n-layout-header>

          <n-layout-content class="workspace-scroll">
            <Suspense>
              <component :is="activeComponent" @navigate="navigate" />
              <template #fallback>
                <div style="display: flex; justify-content: center; padding: 48px">
                  <n-spin size="medium" />
                </div>
              </template>
            </Suspense>
          </n-layout-content>
        </n-layout>
      </n-layout>

      <n-modal v-model:show="paletteOpen" preset="card" title="快速跳转 (Cmd/Ctrl + K)" style="max-width: 460px">
        <n-input v-model:value="paletteQuery" placeholder="输入工作区名称..." autofocus style="margin-bottom: 10px" />
        <n-space vertical>
          <n-button v-for="opt in filteredMenu" :key="opt.key" block @click="navigate(opt.key)">
            {{ opt.label }}
          </n-button>
        </n-space>
      </n-modal>

      <n-modal :show="authRequiredState" :mask-closable="false" preset="card" title="Dashboard 访问鉴权" style="max-width: 420px">
        <n-alert v-if="loginError" type="error" style="margin-bottom: 10px">{{ loginError }}</n-alert>
        <n-input v-model:value="tokenInput" type="password" show-password-on="click" placeholder="输入 SCALE_DASHBOARD_TOKEN" style="margin-bottom: 12px" />
        <n-button type="primary" block :loading="loggingIn" @click="submitLogin">验证并解锁</n-button>
      </n-modal>
    </div>
  </n-config-provider>
</template>
