import type { ContentStudioSettingsSnapshot, StudioDiagnosticEntry } from '../types'
import { Drawer } from './Drawer'

interface DiagnosticsDrawerProps {
  open: boolean
  settings?: ContentStudioSettingsSnapshot
  diagnostics: StudioDiagnosticEntry[]
  onClose: () => void
}

/** 创作工坊诊断抽屉：查看模型通道 Vault 凭据状态与近期调用/连通耗时日志。 */
export function DiagnosticsDrawer({
  open,
  settings,
  diagnostics,
  onClose,
}: DiagnosticsDrawerProps) {
  const channels = settings?.channels ?? []
  return (
    <Drawer open={open} title="创作台运行时诊断与日志" onClose={onClose}>
      <div class="list" style={{ gap: '12px' }} data-testid="content-diagnostics-drawer">
        <div class="card" style={{ padding: '10px 12px' }}>
          <div class="card-head"><h3 class="card-title">{`模型通道与凭据 (${channels.length})`}</h3></div>
          <div class="list" style={{ gap: '6px' }}>
            {channels.map(ch => (
              <div key={ch.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span>{ch.name}</span>
                    <span class={`pill pill-${ch.secretConfigured ? 'ok' : 'warn'}`}>
                      {ch.secretConfigured ? (ch.secretHint || 'Vault 已就绪') : '未配置密钥'}
                    </span>
                  </div>
                  <div class="row-sub mono">{`${ch.baseUrl} · ${ch.model}`}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div class="card" style={{ padding: '10px 12px' }}>
          <div class="card-head"><h3 class="card-title">{`近期诊断事件 (${diagnostics.length})`}</h3></div>
          {diagnostics.length === 0 ? (
            <div class="row-sub">暂无运行时事件，执行连通测试或生成任务后将记录毫秒级日志</div>
          ) : (
            <div class="list" style={{ gap: '6px' }}>
              {diagnostics.map(ev => (
                <div key={ev.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span class={`pill pill-${ev.level === 'error' ? 'error' : ev.level === 'warn' ? 'warn' : 'ok'}`}>{ev.scope}</span>
                      <span>{ev.summary}</span>
                      {ev.latencyMs !== undefined ? <span class="pill pill-neutral num">{`${ev.latencyMs}ms`}</span> : null}
                    </div>
                    {ev.detail ? <div class="row-sub mono">{ev.detail}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Drawer>
  )
}
