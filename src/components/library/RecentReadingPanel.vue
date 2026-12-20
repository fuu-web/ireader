<template>
  <aside
    id="library-recent"
    class="recent-drawer"
    :class="{ open }"
    :inert="!open"
    :aria-hidden="!open"
    :aria-label="t('recent.title')"
  >
    <header class="recent-head">
      <h2 class="recent-title">{{ t('recent.title') }}</h2>
      <button
        type="button"
        class="recent-close"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="$emit('close')"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="m14 6-6 6 6 6"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </header>

    <p v-if="!recentBooks.length" class="recent-empty">{{ t('recent.empty') }}</p>

    <div v-else class="recent-list">
      <button
        v-for="(book, index) in recentBooks"
        :key="book.id"
        type="button"
        class="recent-item"
        :class="{ hot: index === 0 }"
        :style="paletteStyle(index)"
        :aria-label="displayTitle(book.title)"
        @click="$emit('open-book', book.id)"
      >
        <span class="recent-cover" aria-hidden="true">
          <img
            v-if="book.coverUrl"
            :src="book.coverUrl"
            alt=""
            loading="lazy"
            draggable="false"
          />
          <span v-else class="recent-cover-ph">{{ firstGlyph(book) }}</span>
        </span>
        <span class="recent-info">
          <span class="recent-name">{{ displayTitle(book.title) }}</span>
          <span class="recent-meta">
            <span v-if="index === 0" class="recent-continue">{{ t('recent.continue') }}</span>
            <span class="recent-time">{{ timeLabel(book) }}</span>
          </span>
          <span class="recent-bar" aria-hidden="true">
            <i :style="{ width: `${percentOf(book) ?? 0}%` }"></i>
          </span>
          <span class="recent-submeta">
            <span>{{ pageLabel(book) }}</span>
            <b>{{ percentText(book) }}</b>
          </span>
        </span>
      </button>
    </div>

  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Book } from '../../../shared/types'
import { t } from '../../i18n'
import { formatRelativeTime } from '../../i18n/format'
import { useDisplayTitle } from '../../services/titleFilter'
import { listRecentBooks, recentTimestampOf } from '../../services/recentReading'
import { progressPercentOf } from '../../services/bookProgress'

const props = defineProps<{
  open: boolean
  /** 全库快照（library.books）：组件内部按最近时间派生列表，不落库、不改归属 */
  books: Book[]
}>()

const emit = defineEmits<{ close: []; 'open-book': [bookId: number] }>()

const displayTitle = useDisplayTitle()

/** 打开时刷新一次当前时间，并每分钟更新，避免停留很久后「3 分钟前」不再变化 */
const now = ref(Date.now())
let clockTimer: ReturnType<typeof setInterval> | null = null
function stopClock(): void {
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = null
  }
}
function startClock(): void {
  stopClock()
  now.value = Date.now()
  clockTimer = setInterval(() => {
    now.value = Date.now()
  }, 60_000)
}
watch(
  () => props.open,
  (open) => {
    if (open) startClock()
    else stopClock()
  },
  { immediate: true }
)

const recentBooks = computed(() => listRecentBooks(props.books))

/** 无封面时的占位配色：与原型一致的 5 组书封渐变，按条目循环 */
const PALETTE = [
  { a: '#3347a8', b: '#7a5cff', glow: 'rgba(124, 106, 255, 0.45)' },
  { a: '#7a4a22', b: '#e3a95d', glow: 'rgba(255, 184, 92, 0.42)' },
  { a: '#0e3a3d', b: '#1f8f88', glow: 'rgba(56, 214, 196, 0.4)' },
  { a: '#5b4b8a', b: '#9e8be0', glow: 'rgba(168, 230, 207, 0.36)' },
  { a: '#3b0d16', b: '#b32446', glow: 'rgba(255, 77, 109, 0.42)' },
] as const

function paletteStyle(index: number): Record<string, string> {
  const p = PALETTE[index % PALETTE.length]
  return { '--a': p.a, '--b': p.b, '--glow': p.glow }
}

function percentOf(book: Book): number | null {
  return progressPercentOf(book)
}

function percentText(book: Book): string {
  const percent = percentOf(book)
  return percent == null ? t('recent.notStarted') : `${percent}%`
}

function pageLabel(book: Book): string {
  if (!book.progress) return ''
  if (book.progress.percentage != null) return t('recent.epubLabel')
  const total = book.totalPages > 0 ? Math.floor(book.totalPages) : 0
  if (!total) return ''
  const raw = Number.isFinite(book.progress.page) ? Math.floor(book.progress.page) : 1
  const page = Math.min(Math.max(1, raw), total)
  return t('recent.pageLabel', { page, total })
}

function timeLabel(book: Book): string {
  const at = recentTimestampOf(book)
  return at == null ? '' : formatRelativeTime(at, now.value)
}

function firstGlyph(book: Book): string {
  return Array.from(displayTitle(book.title).trim())[0] ?? '·'
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  stopClock()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
/* 左缘最近阅读抽屉：浅色优先的白玻璃 + 细边 + 柔和阴影；深色切到深色玻璃令牌。
   浮在网格上方，不参与 .library-view 流式布局，开关只动 transform / opacity。 */
.recent-drawer {
  position: absolute;
  z-index: 22;
  top: 74px;
  left: 28px;
  bottom: 16px;
  width: 280px;
  display: flex;
  flex-direction: column;
  padding: 14px 10px 10px;
  box-sizing: border-box;
  border-radius: 20px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.97), rgba(255, 255, 255, 0.91));
  -webkit-backdrop-filter: blur(34px) saturate(180%);
  backdrop-filter: blur(34px) saturate(180%);
  box-shadow:
    0 24px 60px rgba(31, 41, 81, 0.18),
    0 4px 14px rgba(31, 41, 81, 0.07),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
  color: var(--text);
  opacity: 0;
  visibility: hidden;
  transform: translateX(-26px);
  pointer-events: none;
  transition:
    opacity 0.24s ease,
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0.24s;
}

.recent-drawer.open {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  pointer-events: auto;
}

:root[data-theme='dark'] .recent-drawer {
  border-color: var(--glass-border);
  background: var(--glass-panel-bg);
  box-shadow: var(--glass-shadow-strong);
}

.recent-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px 8px 8px;
}

.recent-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.01em;
  line-height: 1.3;
  color: var(--text);
}

.recent-close {
  appearance: none;
  flex: none;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.recent-close svg {
  width: 15px;
  height: 15px;
  display: block;
}

.recent-close:hover {
  color: var(--brand);
  background: var(--brand-soft);
}

.recent-close:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.recent-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px;
}

.recent-list::-webkit-scrollbar {
  display: none;
}

.recent-item {
  appearance: none;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 8px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    box-shadow 0.15s ease;
}

.recent-item:hover {
  background: rgba(28, 28, 30, 0.055);
}

.recent-item.hot {
  background:
    linear-gradient(110deg, color-mix(in srgb, var(--brand) 10%, transparent), transparent 72%),
    rgba(28, 28, 30, 0.045);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand) 26%, transparent);
}

.recent-item.hot:hover {
  background:
    linear-gradient(110deg, color-mix(in srgb, var(--brand) 13%, transparent), transparent 72%),
    rgba(28, 28, 30, 0.065);
}

.recent-item:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

:root[data-theme='dark'] .recent-item:hover {
  background: var(--hover-overlay);
}

:root[data-theme='dark'] .recent-item.hot,
:root[data-theme='dark'] .recent-item.hot:hover {
  background:
    linear-gradient(110deg, color-mix(in srgb, var(--brand) 18%, transparent), transparent 72%),
    var(--hover-overlay);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand) 34%, transparent);
}

.recent-cover {
  position: relative;
  flex: none;
  width: 40px;
  aspect-ratio: 2 / 3;
  border-radius: 7px;
  overflow: hidden;
  isolation: isolate;
  background:
    radial-gradient(120% 92% at 18% 10%, var(--a), transparent 56%),
    linear-gradient(158deg, var(--a) 0%, var(--b) 52%, #08080d 120%);
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.35),
    0 5px 12px -5px var(--glow),
    0 3px 8px rgba(28, 28, 30, 0.16);
}

:root[data-theme='dark'] .recent-cover {
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.07),
    0 6px 14px -6px var(--glow),
    0 3px 8px rgba(0, 0, 0, 0.4);
}

.recent-cover img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.recent-cover-ph {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: 'Songti SC', 'Hiragino Mincho ProN', 'Noto Serif SC', serif;
  font-size: 17px;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.92);
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
}

.recent-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.recent-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 15px;
  margin: 3px 0 7px;
}

.recent-continue {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--brand-soft);
  color: var(--brand);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.recent-time {
  min-width: 0;
  font-size: 10.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-bar {
  display: block;
  height: 4px;
  border-radius: 999px;
  background: rgba(29, 29, 31, 0.1);
  overflow: hidden;
}

:root[data-theme='dark'] .recent-bar {
  background: rgba(255, 255, 255, 0.14);
}

.recent-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, color-mix(in srgb, var(--brand) 72%, #fff 10%), var(--brand));
}

.recent-submeta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 5px;
  font-size: 10.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.recent-submeta b {
  font-weight: 600;
  color: var(--text-secondary);
}

.recent-empty {
  flex: 1;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 24px 16px;
  font-size: 12.5px;
  color: var(--text-muted);
  text-align: center;
}

@media (max-width: 860px) {
  .recent-drawer {
    left: 12px;
    width: min(280px, calc(100% - 24px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .recent-drawer {
    transition: none;
  }
}
</style>
