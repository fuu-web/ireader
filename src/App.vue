<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { initTheme } from './theme'
import { exitFullscreen, isFullscreen } from './services/fullscreen'
import { isFullscreenOutsideReader } from './services/fullscreenRoute'
import { useLibraryStore } from './stores/library'

const route = useRoute()
const library = useLibraryStore()
// 书库变更订阅是所有页面共享的应用级能力：只归 App 生命周期所有，并在子页面挂载前就建立，
// 避免启动扫描 / 首次刷新期间的事件丢失。不能让某个页面（如批量管理）卸载时顺手 unsubscribe，
// 否则 KeepAlive 的文库页不会重挂载，会丢掉后续所有封面就绪/书库变更事件。
library.subscribeChanges()

/**
 * 非阅读页的 Esc 兜底：全屏只属于阅读页，其它页面若因系统级原因停在全屏，
 * 这里给一个键盘出口。非全屏时完全不拦截，不影响下拉 / 弹窗 / 表单的既有 Esc 语义；
 * 阅读页的 Esc 由 resolveReaderEsc 在视图内消费，判定时按路由名让位。
 */
function onGlobalEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return
  if (!isFullscreenOutsideReader(route.name, isFullscreen.value)) return
  void exitFullscreen()
}

onMounted(() => {
  // macOS 无标题栏窗口：红绿灯悬浮在内容左上，全局样式按平台做顶部控件避让
  document.documentElement.classList.add(
    window.ireader.platform === 'darwin' ? 'platform-mac' : 'platform-other'
  )
  initTheme()
  window.addEventListener('keydown', onGlobalEscape)
})

onBeforeUnmount(() => {
  library.unsubscribeChanges()
  window.removeEventListener('keydown', onGlobalEscape)
})
</script>

<template>
  <!-- 文库页保活：从阅读器 / 设置返回主页时不重新挂载 900+ 卡片，避免返回瞬间整页卡一下；
       只有 LibraryView 被缓存，其余路由（阅读器、设置等）照常销毁重建 -->
  <RouterView v-slot="{ Component }">
    <KeepAlive include="LibraryView">
      <component :is="Component" />
    </KeepAlive>
  </RouterView>
</template>
