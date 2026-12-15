import { describe, expect, it } from 'vitest'
import {
  CodexAdapter,
  CursorAdapter,
  HermesAdapter,
  OpenCodeAdapter,
  QoderAdapter,
  WindsurfAdapter,
} from '../../src/adapters/index.js'

describe('Wave 4 Adapter mergeSettings hook preservation', () => {
  it('retains existing custom hooks AND keeps both Bash and Edit|Write SCALE hooks without dropping the 2nd hook', () => {
    for (const adapter of [new CursorAdapter(), new WindsurfAdapter(), new HermesAdapter(), new OpenCodeAdapter()]) {
      const existing = {
        hooks: {
          'pre-exec': [
            { matcher: '', command: 'custom-precheck' },
            { matcher: 'Bash', command: 'scale gate pre-tool Bash --args-json "$ARGS" --session-id "$SESSION_ID"' },
          ],
        },
        permissions: { allow: ['custom:read'] },
      }

      const merged = adapter.mergeSettings(existing)
      const preExec = merged.hooks?.['pre-exec'] ?? []
      expect(preExec.some(e => e.command === 'custom-precheck')).toBe(true)
      expect(preExec.some(e => e.command?.includes('scale gate pre-tool Bash'))).toBe(true)
      expect(preExec.some(e => e.command?.includes('scale gate pre-tool Edit'))).toBe(true)

      const doubleMerged = adapter.mergeSettings(merged)
      expect(doubleMerged.hooks?.['pre-exec']?.length).toBe(preExec.length)
      expect(doubleMerged.permissions?.allow).toContain('custom:read')
      expect(doubleMerged.permissions?.allow).toContain('scale:*')
    }
  })

  it('merges CodexAdapter and QoderAdapter hooks idempotently', () => {
    const codex = new CodexAdapter()
    const codexOnce = codex.mergeSettings({ hooks: { 'pre-exec': [{ matcher: '', command: 'echo ok' }] } })
    const codexTwice = codex.mergeSettings(codexOnce)
    expect(codexTwice.hooks?.['pre-exec']?.length).toBe(2)

    const qoder = new QoderAdapter()
    const qoderOnce = qoder.mergeSettings({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', command: '', hooks: [{ matcher: '', type: 'command', command: 'scale gate pre-tool Bash --args-json "$ARGS" --session-id "$SESSION_ID"' }] },
        ],
      },
    })
    expect(qoderOnce.hooks?.PreToolUse?.length).toBe(2)
  })
})
