import { onBeforeUnmount, ref } from 'vue'

export interface SseLogEntry {
  id: number
  type: string
  timestamp: number
  text: string
}

export function useSseStream() {
  const connected = ref(false)
  const logs = ref<SseLogEntry[]>([])
  let source: EventSource | null = null
  let seq = 0

  function appendLog(type: string, text: string, timestamp = Date.now()) {
    logs.value.push({ id: ++seq, type, timestamp, text })
    if (logs.value.length > 300) {
      logs.value.splice(0, logs.value.length - 300)
    }
  }

  function disconnect() {
    if (source) {
      source.close()
      source = null
    }
    connected.value = false
  }

  function connect(url: string) {
    disconnect()
    const es = new EventSource(url, { withCredentials: true })
    source = es
    es.onopen = () => {
      connected.value = true
    }
    es.onerror = () => {
      connected.value = false
    }
    for (const evtName of ['init', 'status', 'stdout', 'stderr', 'metrics', 'done', 'heartbeat']) {
      es.addEventListener(evtName, (evt: MessageEvent) => {
        try {
          const data = JSON.parse(String(evt.data || '{}')) as { text?: string; status?: string; timestamp?: number; command?: string; running?: boolean }
          if (evtName === 'heartbeat') return
          const msg = data.text ?? (data.status ? `[${evtName}] status=${data.status}` : JSON.stringify(data))
          appendLog(evtName, msg, data.timestamp ?? Date.now())
          if (evtName === 'done') disconnect()
        } catch {
          appendLog(evtName, String(evt.data || ''))
        }
      })
    }
  }

  function clear() {
    logs.value = []
  }

  onBeforeUnmount(() => disconnect())

  return { connected, logs, connect, disconnect, clear, appendLog }
}
