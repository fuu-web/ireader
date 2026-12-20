<template>
  <!-- 当前版本 + 软件更新：IReader vX.Y.Z 在前、检查更新按钮紧随其后 -->
  <div class="row update-row" :class="{ 'update-single': singleLine }">
    <span class="row-label">{{ t('settings.about.version') }}</span>
    <div class="update-body">
      <div class="update-main">
        <span class="version-text">IReader v{{ currentVersion }}</span>
        <span v-if="state === 'checking'" class="update-text">{{ t('settings.update.checking') }}</span>
        <span v-else-if="state === 'notAvailable'" class="update-text">{{ t('settings.update.upToDate') }}</span>
        <span v-else-if="state === 'available'" class="update-text">
          {{ t('settings.update.available', { version: newVersion ?? '' }) }}
        </span>
        <span v-else-if="state === 'ready'" class="update-text">
          {{ t('settings.update.ready', { version: newVersion ?? '' }) }}
        </span>
        <span v-else-if="errorMsg" class="update-text update-error">{{ errorMsg }}</span>

        <div class="update-actions">
          <button v-if="notesText && state === 'available'" class="ghost" @click="showNotes = !showNotes">
            {{ showNotes ? t('settings.update.hideNotes') : t('settings.update.showNotes') }}
          </button>
          <button v-if="state === 'downloading'" disabled>{{ t('settings.update.downloading') }}</button>
          <button v-else-if="state === 'checking'" disabled>{{ t('settings.update.checkingButton') }}</button>
          <button v-else-if="state === 'ready'" class="primary" @click="install">
            {{ t('settings.update.restart') }}
          </button>
          <button v-else-if="state === 'available'" class="primary" @click="downloadOrOpen">
            {{ autoSupported ? t('settings.update.download') : t('settings.update.gotoDownload') }}
          </button>
          <button v-else-if="errorMsg" @click="retry">{{ t('common.retry') }}</button>
          <button v-else @click="check">{{ t('settings.update.check') }}</button>
        </div>
      </div>

      <!-- 下载进度：细进度条 + 数字行 -->
      <div v-if="state === 'downloading'" class="update-progress">
        <div class="progress-track">
          <div class="progress-fill" :style="{ width: `${progressPercent}%` }"></div>
        </div>
        <span class="progress-text">{{ progressText }}</span>
      </div>

      <!-- 更新说明：清洗后的纯文本，可折叠，限高内滚动 -->
      <p v-if="notesVisible" class="update-notes">{{ notesText }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
// 当前版本 + 软件更新面板：设置页「关于」分组内直接展示（原先藏在「作品名的通用过滤」二级页）。
// 状态与主进程 updaterService 同步；离开页面只取消进度订阅，下载继续在后台跑。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { IpcError, ipc } from '../../services/ipc'
import { cleanReleaseNotes, formatBytes, formatSpeed } from '../../services/updateFormat'
import { t } from '../../i18n'
import { localizeError } from '../../i18n/errors'
import type { UpdateProgress } from '../../../shared/types'

type UpdateState = 'idle' | 'checking' | 'available' | 'notAvailable' | 'downloading' | 'ready'

const currentVersion = ref('—')
const autoSupported = ref(true)
const state = ref<UpdateState>('idle')
const newVersion = ref<string | null>(null)
const notesText = ref('')
const showNotes = ref(true)
const progress = ref<UpdateProgress | null>(null)
const errorMsg = ref('')
// 失败重试的动作来源：检查失败重查、下载失败重下
let lastAction: 'check' | 'download' | null = null
// macOS「前往下载」的跳转地址（由主进程拼接并白名单放行，渲染层不拼 URL）
let releaseUrl: string | null = null
let cancelProgress: (() => void) | null = null

const notesVisible = computed(() => state.value === 'available' && showNotes.value && Boolean(notesText.value))
// 单行内容（版本 + 按钮）时标签与内容垂直居中；出现说明 / 进度后标签回顶部对齐
const singleLine = computed(() => state.value === 'idle' && !errorMsg.value)
const progressPercent = computed(() => Math.round(progress.value?.percent ?? 0))
const progressText = computed(() => {
  const p = progress.value
  if (!p) return t('settings.update.preparing')
  return `${progressPercent.value}% · ${formatBytes(p.transferred)} / ${formatBytes(p.total)} · ${formatSpeed(p.bytesPerSecond)}`
})

onMounted(() => {
  // 恢复主进程更新状态（用户可能刚进这一页，下载已在后台继续），并订阅下载进度
  void restoreStatus()
  cancelProgress = ipc.updater.onProgress((p) => {
    progress.value = p
  })
})

onBeforeUnmount(() => {
  cancelProgress?.()
})

async function restoreStatus() {
  try {
    const s = await ipc.updater.status()
    currentVersion.value = s.currentVersion || '—'
    autoSupported.value = s.autoUpdateSupported
    state.value = s.state
    newVersion.value = s.newVersion
    progress.value = s.progress
  } catch {
    // status 为本地 IPC 不应失败；失败保持 idle，用户仍可手动点检查
  }
}

async function check() {
  if (state.value === 'checking' || state.value === 'downloading') return
  state.value = 'checking'
  errorMsg.value = ''
  lastAction = 'check'
  try {
    const result = await ipc.updater.check()
    state.value = result.isUpdateAvailable ? 'available' : 'notAvailable'
    newVersion.value = result.newVersion
    notesText.value = result.releaseNotes ? cleanReleaseNotes(result.releaseNotes) : ''
    showNotes.value = true
    releaseUrl = result.releaseUrl
    autoSupported.value = result.autoUpdateSupported
  } catch (e) {
    // 主进程 message 仅作日志兜底：IpcError 按 code 映射，其余走本地状态文案
    state.value = 'idle'
    errorMsg.value = e instanceof IpcError ? localizeError(e) : t('settings.update.checkFailed')
  }
}

async function download() {
  if (state.value !== 'available') return
  state.value = 'downloading'
  errorMsg.value = ''
  progress.value = null
  lastAction = 'download'
  try {
    await ipc.updater.download()
    state.value = 'ready'
  } catch (e) {
    // 失败回 available：保留「下载更新」按钮供重试
    state.value = 'available'
    errorMsg.value = e instanceof IpcError ? localizeError(e) : t('settings.update.downloadFailed')
  }
}

/** available 态主按钮：Windows 走下载，macOS 跳转浏览器（Release 页，主进程白名单放行） */
async function downloadOrOpen() {
  if (autoSupported.value) {
    await download()
  } else if (releaseUrl) {
    try {
      await ipc.shell.openExternal(releaseUrl)
    } catch {
      // 跳转失败不构成阻塞错误（url 由主进程拼接、白名单必过，仅剩系统层异常）
    }
  }
}

function install() {
  // 安装即退出应用（静默装回原目录并自动重启），返回值无消费方
  ipc.updater.install()
}

function retry() {
  if (lastAction === 'download') void download()
  else void check()
}
</script>

<style scoped>
/* —— 「当前版本 / 软件更新」行：左侧标签，右侧版本号 + 状态 + 按钮一行，说明/进度在下方 —— */
.update-row {
  align-items: flex-start;
  /* 行高归零后，多行态（说明 / 进度）需要自己撑一段上下呼吸位；
     单行态内容仍低于 min-height，垂直居中观感不变 */
  padding: 10px 0;
}

/* 单行态（版本 + 按钮一行）：标签与内容垂直居中，与其他设置行观感一致 */
.update-row.update-single {
  align-items: center;
}

/* 内部元素在子组件作用域内，父页的 scoped .row-label 打不到，这里自备一份与设置页一致的口径 */
.row-label {
  flex: 0 1 220px;
  min-width: 140px;
  font-size: 13.5px;
  color: var(--text-secondary);
  overflow-wrap: break-word;
}

.update-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

/* 主行：版本号在左、状态文案居中、操作按钮在右，整体靠右对齐 */
.update-main {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px 12px;
  width: 100%;
}

.version-text {
  font-size: 13px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.update-text {
  font-size: 13px;
  color: var(--text-secondary);
}

.update-error {
  color: var(--danger);
}

/* 更新说明：清洗后纯文本；全局未设 border-box，这里局部声明防止 padding 撑破容器 */
.update-notes {
  box-sizing: border-box;
  margin: 0;
  width: 100%;
  max-height: 180px;
  overflow-y: auto;
  padding: 10px 12px;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-secondary);
  background: var(--surface-2);
  border-radius: 8px;
}

.update-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 下载进度：细轨道 + 品牌色填充（宽度随广播频率平滑过渡） */
.update-progress {
  width: 100%;
}

.progress-track {
  height: 6px;
  border-radius: 3px;
  background: var(--placeholder);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--brand);
  transition: width 0.2s ease;
}

.progress-text {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-muted);
  text-align: right;
}
</style>
