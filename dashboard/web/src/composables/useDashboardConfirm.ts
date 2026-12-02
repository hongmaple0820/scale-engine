/**
 * 执行受高风险二次确认保护的控制面变更请求：
 * 先向 `/api/v1/security/confirmations` 申请绑定具体路径与载荷的一次回执令牌，再携令牌提交。
 */
export async function executeConfirmedMutation<T = Record<string, unknown>>(
  path: string,
  payload: Record<string, unknown> = {},
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST',
): Promise<T> {
  const serializedBody = JSON.stringify(payload)
  const challengeRes = await fetch('/api/v1/security/confirmations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      method,
      path,
      body: serializedBody,
    }),
  })
  if (!challengeRes.ok) {
    const errText = await challengeRes.text().catch(() => '')
    throw new Error(errText || `确认授权申请失败 (${challengeRes.status})`)
  }
  const challenge = (await challengeRes.json()) as { confirmationToken?: string }
  if (!challenge.confirmationToken) {
    throw new Error('未获取到有效确认令牌')
  }

  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Scale-Confirm-Token': challenge.confirmationToken,
    },
    body: serializedBody,
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(errText || `操作执行失败 (${res.status})`)
  }
  return (await res.json()) as T
}
