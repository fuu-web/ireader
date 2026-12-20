// 主题应用：设置 store 的 theme（light/dark/system）解析后写到 documentElement[data-theme]，
// CSS 变量在 style.css 中按属性切换。阅读页恒定纯黑，不受主题影响。
// 深色主题下停用背景图（整窗纯暗底），并同步原生窗口外观。
import { watchEffect } from 'vue'
import { useSettingsStore } from './stores/settings'
import { ipc } from './services/ipc'

export type ResolvedTheme = 'light' | 'dark'

const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function resolve(theme: 'light' | 'dark' | 'system'): ResolvedTheme {
  if (theme === 'system') return systemDark.matches ? 'dark' : 'light'
  return theme
}

/**
 * 整窗背景图：仅浅色自定义图时改写 --page-bg-image（走 ireader:// 协议，渲染层不碰本地路径）。
 * 深色主题或无自定义图时移除内联变量：浅色回落内置 bg001.jpg，深色由 CSS 令牌设为 none。
 */
function applyBackground(name: string | null, resolved: ResolvedTheme): void {
  const root = document.documentElement
  if (!name || resolved === 'dark') {
    root.style.removeProperty('--page-bg-image')
    return
  }
  root.style.setProperty('--page-bg-image', `url("ireader://background/${encodeURIComponent(name)}")`)
}

export function applyTheme(theme: 'light' | 'dark' | 'system'): ResolvedTheme {
  const resolved = resolve(theme)
  document.documentElement.dataset.theme = resolved
  return resolved
}

/** 在 App 挂载后调用一次：同步主题、背景图与原生窗口外观，随后跟随设置与系统变化 */
export function initTheme(): void {
  const settingsStore = useSettingsStore()

  const sync = (): void => {
    const settings = settingsStore.settings
    const resolved = applyTheme(settings.theme)
    applyBackground(settings.background, resolved)
    // 原生标题栏 / 系统菜单 / 滚动条跟随应用主题；IPC 失败不影响页面配色
    void ipc.window.setTheme(resolved).catch(() => undefined)
  }

  // 首次执行即完成初始化（先按系统外观上色，避免设置加载完成前闪错主题）
  watchEffect(() => {
    // 显式读取以建立响应式依赖；sync 内读取同一 store
    void settingsStore.settings.theme
    void settingsStore.settings.background
    sync()
  })

  // 系统深浅切换（theme = system 时实时跟随）
  systemDark.addEventListener('change', () => {
    if (settingsStore.settings.theme === 'system') sync()
  })
}
