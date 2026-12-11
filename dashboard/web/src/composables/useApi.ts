import { onBeforeUnmount, onMounted, ref } from 'vue'

export const authRequiredState = ref(false)
const TOKEN_STORAGE_KEY = 'scale_dashboard_bearer_token'

export function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token.trim()) localStorage.setItem(TOKEN_STORAGE_KEY, token.trim())
    else localStorage.removeItem(TOKEN_STORAGE_KEY)
  } catch {
    // ignore storage restriction
  }
}

export async function apiFetch<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers ?? {})
  const token = getStoredToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(url, { ...init, headers, credentials: 'same-origin' })
  if (response.status === 401) {
    authRequiredState.value = true
    throw new Error('Authentication required (401)')
  }
  const text = await response.text()
  const parsed = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string })
  if (!response.ok) {
    throw new Error(parsed?.error || `HTTP ${response.status}`)
  }
  authRequiredState.value = false
  return parsed
}

export function useVisibilityPolling(fn: () => void | Promise<void>, intervalMs: number): void {
  let timer: number | undefined

  const handleVisibility = () => {
    if (!document.hidden) {
      void fn()
    }
  }

  onMounted(() => {
    void fn()
    timer = window.setInterval(() => {
      if (!document.hidden) void fn()
    }, intervalMs)
    document.addEventListener('visibilitychange', handleVisibility)
  })

  onBeforeUnmount(() => {
    if (timer) window.clearInterval(timer)
    document.removeEventListener('visibilitychange', handleVisibility)
  })
}
