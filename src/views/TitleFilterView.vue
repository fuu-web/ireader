<template>
  <div class="settings-view">
    <header class="page-head">
      <button class="ghost" @click="router.push('/settings')">{{ t('common.back') }}</button>
      <h1>{{ t('settings.titleFilter.title') }}</h1>
    </header>

    <div class="groups">
      <!-- 1 过滤规则：三类括号各一个开关，下面一行实时看效果 -->
      <section class="group">
        <h2 class="group-title">{{ t('settings.titleFilter.rules') }}</h2>
        <div class="group-card">
          <label class="row is-text">
            <span class="row-label">
              {{ t('settings.titleFilter.square') }}
              <code class="rule-sample">[ ]</code>
            </span>
            <input v-model="rules.square" type="checkbox" @change="save" />
          </label>
          <label class="row is-text">
            <span class="row-label">
              {{ t('settings.titleFilter.paren') }}
              <code class="rule-sample">( )</code>
            </span>
            <input v-model="rules.paren" type="checkbox" @change="save" />
          </label>
          <label class="row is-text">
            <span class="row-label">
              {{ t('settings.titleFilter.lenticular') }}
              <code class="rule-sample">【 】</code>
            </span>
            <input v-model="rules.lenticular" type="checkbox" @change="save" />
          </label>
          <div class="row is-text preview-row">
            <span class="row-label">{{ t('settings.titleFilter.preview') }}</span>
            <span class="preview-value">
              <span class="preview-raw">{{ sample }}</span>
              <span class="preview-arrow">→</span>
              <span class="preview-out">{{ preview }}</span>
            </span>
          </div>
        </div>
        <p class="group-hint">{{ t('settings.titleFilter.hint') }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
// 「作品名的通用过滤」二级页：入口是设置 → 关于 → 作品名的通用过滤。
// 过滤只作用于显示层（见 services/titleFilter.ts），库里的 title、搜索、排序都不动。
// 软件更新已挪回设置页「当前版本」行内直接展示，本页只负责过滤规则。
import { computed, onMounted, reactive } from 'vue'
import { useRouter } from 'vue-router'
import { useSettingsStore } from '../stores/settings'
import { normalizeTitleFilter } from '../../shared/types'
import { stripBracketSegments } from '../services/titleFilter'
import { t } from '../i18n'

const router = useRouter()
const settingsStore = useSettingsStore()

const rules = reactive(normalizeTitleFilter(settingsStore.settings.titleFilter))

/** 固定示例：三类括号全带上，开关一勾就能看到结果 */
const sample = computed(() => t('settings.titleFilter.sample'))
const preview = computed(() => stripBracketSegments(sample.value, rules))

onMounted(async () => {
  if (!settingsStore.loaded) await settingsStore.load()
  Object.assign(rules, normalizeTitleFilter(settingsStore.settings.titleFilter))
})

async function save() {
  try {
    await settingsStore.patch({ titleFilter: normalizeTitleFilter({ ...rules }) })
  } catch (e) {
    // 与设置页一致：失败只记日志，不弹窗打断
    console.error('[titleFilter] 保存失败', e)
  }
}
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
  gap: 32px;
  max-width: 720px;
  margin-inline: auto;
  padding: 24px 40px 56px;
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

.row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0;
  box-sizing: border-box;
  min-height: 56px;
}

.row.is-text {
  min-height: 48px;
}

.row:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 1px;
  background: var(--border);
}

.row-label {
  flex: 0 1 220px;
  min-width: 140px;
  font-size: 13.5px;
  color: var(--text-secondary);
  overflow-wrap: break-word;
}

.row input[type='checkbox'] {
  min-width: 0;
  width: 16px;
  height: 16px;
  margin: 0;
  padding: 0;
  flex: none;
  accent-color: var(--brand);
}

/* 括号样式化成代码块，让「[] / () / 【】」在三种语言下都是同一串字符 */
.rule-sample {
  margin-left: 8px;
  padding: 1px 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 5px;
}

/* 预览行：原文划掉、右边给结果；窄屏时换行不挤压 */
.preview-row {
  align-items: flex-start;
  padding: 12px 0;
}

.preview-value {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
  flex: 1;
  min-width: 0;
  font-size: 13px;
}

.preview-raw {
  color: var(--text-faint);
  text-decoration: line-through;
  overflow-wrap: break-word;
}

.preview-arrow {
  color: var(--text-faint);
}

.preview-out {
  color: var(--text);
  font-weight: 500;
  overflow-wrap: break-word;
}
</style>
