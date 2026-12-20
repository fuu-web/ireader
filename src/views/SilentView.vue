<template>
  <div class="settings-view">
    <header class="page-head">
      <button class="ghost" @click="router.push('/settings')">{{ t('common.back') }}</button>
      <h1>{{ t('silent.title') }}</h1>
    </header>

    <div class="groups">
      <div class="top-actions">
        <button class="btn" :disabled="busy" @click="rescanAll">{{ t('silent.rescanAll') }}</button>
        <button class="btn btn-primary" :disabled="busy" @click="pickAndAdd">
          {{ t('silent.add') }}
        </button>
      </div>

      <p v-if="notice" class="notice" :class="{ 'is-error': notice.error }">{{ notice.text }}</p>

      <section class="group">
        <h2 class="group-title">{{ t('silent.listTitle') }}</h2>
        <div class="group-card">
          <p v-if="!folders.length && !loading" class="empty">{{ t('silent.empty') }}</p>
          <div
            v-for="folder in folders"
            :key="folder.id"
            class="folder-row"
          >
            <div class="folder-main">
              <div class="folder-name">{{ baseName(folder.path) }}</div>
              <div class="folder-path">{{ folder.path }}</div>
              <div class="folder-meta">
                <span>{{ t('silent.booksCount', { count: folder.bookCount }) }}</span>
                <span v-if="folder.scanning">{{ t('silent.scanning') }}</span>
                <span v-else-if="folder.lastError" class="meta-error">{{ folder.lastError }}</span>
                <span v-else-if="!folder.available">{{ t('silent.unavailable') }}</span>
                <span v-else-if="folder.lastScanAt">
                  {{ t('silent.lastScan', { time: formatTime(folder.lastScanAt) }) }}
                </span>
                <span v-else>{{ t('silent.neverScanned') }}</span>
              </div>
            </div>
            <div class="folder-actions">
              <button
                class="btn btn-small"
                :disabled="folder.scanning || busy"
                @click="rescan(folder.id)"
              >
                {{ t('silent.rescan') }}
              </button>
              <button
                class="btn btn-small btn-quiet"
                :disabled="busy"
                @click="removeFolder(folder)"
              >
                {{ t('silent.remove') }}
              </button>
            </div>
          </div>
        </div>
        <p class="group-hint">{{ t('silent.desc') }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
// 「静默」二级页：入口是设置 → 更多 → 静默。
// 管理被自动扫描的书库总文件夹；通过正常「导入文件夹」选中的总文件夹会自动出现在这里。
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { SilentFolder } from '../../shared/types'
import { ipc } from '../services/ipc'
import { t } from '../i18n'

const router = useRouter()
const folders = ref<SilentFolder[]>([])
const loading = ref(true)
const busy = ref(false)
const notice = ref<{ text: string; error: boolean } | null>(null)
let noticeTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribeWatch: (() => void) | null = null
let disposed = false

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || p
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString()
}

function showNotice(text: string, error = false): void {
  notice.value = { text, error }
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = null
    noticeTimer = null
  }, 5000)
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function refresh(): Promise<void> {
  try {
    folders.value = await ipc.watch.list()
  } catch (e) {
    if (!disposed) showNotice(errorText(e), true)
  } finally {
    loading.value = false
  }
}

async function pickAndAdd(): Promise<void> {
  let dirs: string[] | null = null
  try {
    dirs = await ipc.dialog.pickFolder()
  } catch (e) {
    showNotice(errorText(e), true)
    return
  }
  if (!dirs?.length) return
  busy.value = true
  let added = 0
  const errors: string[] = []
  try {
    for (const dir of dirs) {
      try {
        await ipc.watch.add(dir)
        added++
      } catch (e) {
        errors.push(errorText(e))
      }
    }
  } finally {
    busy.value = false
  }
  await refresh()
  if (errors.length) showNotice(errors.join('；'), true)
  else if (added > 0) showNotice(t('silent.added'))
}

async function rescan(id?: number): Promise<string | null> {
  busy.value = true
  try {
    const summary = await ipc.watch.rescan(id)
    await refresh()
    if (
      summary.added ||
      summary.moved ||
      summary.updated ||
      summary.removed
    ) {
      showNotice(
        t('silent.scanResult', {
          added: summary.added,
          moved: summary.moved,
          updated: summary.updated,
          removed: summary.removed,
        })
      )
    } else {
      showNotice(t('silent.scanNoChange'))
    }
    return null
  } catch (e) {
    const text = errorText(e)
    showNotice(text, true)
    return text
  } finally {
    busy.value = false
  }
}

function rescanAll(): void {
  void rescan()
}

async function removeFolder(folder: SilentFolder): Promise<void> {
  if (!window.confirm(t('silent.removeConfirm'))) return
  busy.value = true
  try {
    await ipc.watch.remove(folder.id)
    await refresh()
    showNotice(t('silent.removed'))
  } catch (e) {
    showNotice(errorText(e), true)
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  unsubscribeWatch = ipc.watch.onChanged(() => {
    if (!disposed) void refresh()
  })
  await refresh()
})

onUnmounted(() => {
  disposed = true
  unsubscribeWatch?.()
  unsubscribeWatch = null
  if (noticeTimer) clearTimeout(noticeTimer)
})
</script>

<style scoped>
.settings-view {
  height: 100vh;
  overflow-y: auto;
  background: var(--page-veil), var(--page-bg-image) center / cover no-repeat, var(--bg);
  color: var(--text);
}

.groups {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: 720px;
  margin-inline: auto;
  padding: 24px 40px 56px;
}

.top-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.notice {
  margin: 0;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
  background: var(--surface);
  border: 1px solid var(--border);
  overflow-wrap: anywhere;
}

.notice.is-error {
  color: #e5484d;
  border-color: rgba(229, 72, 77, 0.35);
}

.group-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.02em;
  margin: 0 0 10px;
}

.group-hint {
  margin: 10px 2px 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}

.group-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 4px 16px;
}

.empty {
  margin: 20px 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-muted);
  text-align: center;
}

.folder-row {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 0;
}

.folder-row:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background: var(--border);
}

.folder-main {
  flex: 1;
  min-width: 0;
}

.folder-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}

.folder-path {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}

.folder-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-muted);
}

.meta-error {
  color: #e5484d;
}

.folder-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  flex: none;
}

.btn {
  padding: 7px 14px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, opacity 0.15s ease;
}

.btn:hover:not(:disabled) {
  background: var(--surface-2);
}

.btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.btn-primary {
  background: var(--brand);
  border-color: transparent;
  color: #fff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--brand);
  opacity: 0.88;
}

.btn-small {
  padding: 5px 10px;
  font-size: 12px;
}

.btn-quiet {
  color: var(--text-muted);
}

.btn-quiet:hover:not(:disabled) {
  color: #e5484d;
}
</style>