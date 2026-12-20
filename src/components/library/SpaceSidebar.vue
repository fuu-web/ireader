<template>
  <aside id="library-spaces" class="space-sidebar" :aria-label="t('space.title')">
    <header>
      <h2>{{ t('space.title') }}</h2>
      <button
        type="button"
        class="collapse"
        :aria-label="t('space.collapse')"
        :title="t('space.collapse')"
        @click="$emit('close')"
      >
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="m12 5-5 5 5 5"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </header>
    <nav :aria-label="t('space.title')">
      <button
        type="button"
        :aria-current="activeId === null"
        :title="t('space.all')"
        @click="$emit('select', null)"
      >
        <span>{{ t('space.all') }}</span>
        <span v-if="activeId === null" class="selected-mark" aria-hidden="true"></span>
      </button>
      <button
        v-for="space in spaces"
        :key="space.id"
        type="button"
        :aria-current="activeId === space.id"
        :title="space.title"
        @click="$emit('select', space.id)"
      >
        <span>{{ space.title }}</span>
        <span v-if="activeId === space.id" class="selected-mark" aria-hidden="true"></span>
      </button>
      <!-- 「已看完」固定项：仅在「看完自动隐藏」开启时出现（隐藏内容的去处） -->
      <button
        v-if="showFinished"
        type="button"
        class="finished-item"
        :aria-current="activeId === 'finished'"
        :title="t('space.finished')"
        @click="$emit('select', 'finished')"
      >
        <span>{{ t('space.finished') }}</span>
        <span v-if="activeId === 'finished'" class="selected-mark" aria-hidden="true"></span>
      </button>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import type { Space, SpaceSelection } from '../../../shared/types'
import { t } from '../../i18n'

defineProps<{
  spaces: Space[]
  activeId: SpaceSelection
  /** 「看完自动隐藏」开启时才显示「已看完」入口 */
  showFinished: boolean
}>()
defineEmits<{ close: []; select: [id: SpaceSelection] }>()
</script>

<style scoped>
/* 与主页工具栏同材质的玻璃侧栏：左侧滑出占宽，网格随之右移重排 */
.space-sidebar {
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  box-sizing: border-box;
  /* 把自身重排/绘制影响圈在侧栏内部，展开时不让外部重新计算 */
  contain: layout paint;
  padding: 12px 10px;
  border: 1px solid var(--glass-border);
  border-radius: 22px;
  corner-shape: squircle;
  background: var(--glass-panel-bg);
  -webkit-backdrop-filter: blur(36px) saturate(200%);
  backdrop-filter: blur(36px) saturate(200%);
  box-shadow: var(--glass-shadow), inset 0 1px 0 var(--glass-highlight);
}

header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  padding-inline: 4px;
  margin-bottom: 10px;
}

h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
  letter-spacing: 0.5px;
  color: var(--text-secondary);
}

.collapse {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text-secondary);
}

.collapse svg {
  width: 15px;
  height: 15px;
}

nav {
  display: grid;
  align-content: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 5px;
  padding: 2px;
  overflow: auto;
}

nav button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 11px;
  text-align: start;
  background: transparent;
  color: var(--text);
  font-size: 13.5px;
  cursor: pointer;
}

nav button span:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.collapse:hover,
nav button:hover {
  background: var(--hover-overlay);
  border-color: var(--hover-border);
}

nav button[aria-current='true'],
nav button[aria-current='true']:hover {
  background: var(--active-overlay);
  border-color: var(--active-border);
  font-weight: 650;
}

.collapse:focus-visible,
nav button:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

.selected-mark {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--brand);
}

/* 「已看完」与自定义空间之间用细线隔开，表明它是固定分区而非用户空间 */
.finished-item {
  margin-top: 6px;
  position: relative;
}

.finished-item::before {
  content: '';
  position: absolute;
  left: 4px;
  right: 4px;
  top: -6px;
  height: 1px;
  background: var(--hairline);
}
</style>
