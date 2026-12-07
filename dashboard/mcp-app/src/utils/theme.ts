/** Studio v2 主题模式：支持亮色、暗色与跟随系统。 */
export type ThemeMode = 'light' | 'dark' | 'system'

/** 主题偏好持久化键。 */
export const THEME_STORAGE_KEY = 'scale.studio.theme.v2'

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (storage !== undefined) return storage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** 读取持久化的主题偏好，默认返回 system。 */
export function readStoredTheme(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): ThemeMode {
  const target = getStorage(storage)
  if (!target) return 'system'
  try {
    const val = target.getItem(THEME_STORAGE_KEY)
    if (val === 'light' || val === 'dark' || val === 'system') return val
    return 'system'
  } catch {
    return 'system'
  }
}

/** 持久化保存主题偏好并立即同步到文档根元素。 */
export function saveStoredTheme(
  mode: ThemeMode,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  const target = getStorage(storage)
  if (target) {
    try {
      target.setItem(THEME_STORAGE_KEY, mode)
    } catch {
      // ignore storage quota or privacy-mode errors
    }
  }
  applyThemeToDocument(mode)
}

/** 根据模式将 data-theme 与 colorScheme 应用到 documentElement。 */
export function applyThemeToDocument(mode: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-theme', mode)
  if (mode === 'light' || mode === 'dark') {
    root.style.colorScheme = mode
  } else {
    root.style.colorScheme = 'light dark'
  }
}
