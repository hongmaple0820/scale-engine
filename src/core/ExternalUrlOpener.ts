// SCALE Engine — Safe External URL Validator & Cross-Platform Browser Opener
// 安全打开官方控制台、OAuth 授权页、App Manifest 与 Key 申请链接（Windows 下避免 cmd /c 截断 & 参数）。

import { execFile } from 'node:child_process'
import { isWslEnvironment } from '../capabilities/OsPlatformProfile.js'
import { externalCommandExists } from './ExternalCommand.js'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** 安全外部链接打开结果。 */
export interface OpenExternalUrlResult {
  ok: boolean
  url: string
  opened: boolean
  message: string
}

/**
 * 校验外部链接安全性：仅允许 HTTPS 或本机回环 HTTP，禁止控制字符与云元数据内网地址。
 */
export function validateSafeExternalUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed || /[\r\n\t\0]/.test(trimmed)) {
    throw new Error('外部链接包含非法空值或控制字符')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`无效的外部链接格式: ${trimmed}`)
  }
  const host = parsed.hostname.toLowerCase()
  const isLoopback = LOOPBACK_HOSTS.has(host)
  if (parsed.protocol === 'http:' && !isLoopback) {
    throw new Error('安全策略仅允许打开 HTTPS 外部链接（HTTP 仅限本机回环调试）')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`不允许打开非常规协议: ${parsed.protocol}`)
  }
  if (host === '169.254.169.254' || host.endsWith('.internal') || host === 'metadata.google.internal') {
    throw new Error(`禁止访问受限内网元数据主机: ${host}`)
  }
  return parsed
}

/**
 * 使用系统默认浏览器安全打开外部 URL（Windows 使用 rundll32 url.dll,FileProtocolHandler 防止 & 被截断）。
 */
export async function openSafeExternalUrl(
  rawUrl: string,
  deps: {
    execFileFn?: typeof execFile
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    osRelease?: string
    commandExists?: (cmd: string) => boolean
  } = {},
): Promise<OpenExternalUrlResult> {
  const parsed = validateSafeExternalUrl(rawUrl)
  const targetUrl = parsed.toString()
  const platform = deps.platform ?? process.platform
  const execFn = deps.execFileFn ?? execFile
  const cmdExists = deps.commandExists ?? externalCommandExists

  let cmd: string
  let args: string[]
  if (platform === 'win32') {
    cmd = 'rundll32.exe'
    args = ['url.dll,FileProtocolHandler', targetUrl]
  } else if (platform === 'darwin') {
    cmd = 'open'
    args = [targetUrl]
  } else if (isWslEnvironment(platform, deps.env, deps.osRelease) && cmdExists('wslview')) {
    cmd = 'wslview'
    args = [targetUrl]
  } else {
    cmd = 'xdg-open'
    args = [targetUrl]
  }

  return new Promise(resolve => {
    try {
      execFn(cmd, args, { windowsHide: true }, err => {
        if (err) {
          resolve({ ok: false, url: targetUrl, opened: false, message: err.message })
          return
        }
        resolve({ ok: true, url: targetUrl, opened: true, message: `已在系统浏览器中打开 ${parsed.hostname}` })
      })
    } catch (error) {
      resolve({
        ok: false,
        url: targetUrl,
        opened: false,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  })
}
