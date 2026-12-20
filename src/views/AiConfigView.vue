<template>
  <div class="ai-view">
    <header class="page-head">
      <button class="ghost" @click="router.back()">{{ t('common.back') }}</button>
      <h1>{{ t('ai.title') }}</h1>
    </header>

    <div class="groups">
      <div class="ai-col">
      <!-- 总开关与译文语言 -->
      <section class="group">
        <div class="group-card">
          <label class="row">
            <span class="row-label">{{ t('ai.enabled') }}</span>
            <input v-model="enabled" type="checkbox" @change="saveEnabled" />
          </label>
          <div class="row">
            <span class="row-label">{{ t('ai.targetLang') }}</span>
            <SelectMenu
              v-model="targetLang"
              :options="LANG_OPTIONS"
              :label="t('ai.targetLang')"
              @change="saveLang"
            />
          </div>
        </div>
        <p class="group-hint">{{ t('ai.enabled.hint') }}</p>
      </section>

      <!-- 模型服务列表与页内表单 -->
      <section class="group">
        <h2 class="group-title">{{ t('ai.provider.title') }}</h2>
        <div class="group-card provider-card">
          <p v-if="!providers.length && !formOpen" class="provider-empty">{{ t('ai.provider.empty') }}</p>

          <div
            v-for="p in providers"
            :key="p.id"
            class="row provider-row"
            :class="{ current: p.id === activeProviderId }"
          >
            <button
              class="provider-pick"
              :aria-pressed="p.id === activeProviderId"
              @click="useProvider(p)"
            >
              <span class="radio" aria-hidden="true"></span>
              <span class="provider-main">
                <span class="provider-name">
                  {{ p.name || p.model }}
                  <span v-if="p.id === activeProviderId" class="badge">{{ t('ai.provider.current') }}</span>
                </span>
                <span class="provider-meta">
                  {{ p.baseUrl }} · {{ p.model }}
                  <template v-if="p.protocol === 'anthropic'"> · {{ t('ai.provider.protocolTag') }}</template>
                </span>
              </span>
            </button>
            <div class="provider-actions">
              <button class="link" @click="openEdit(p)">{{ t('ai.provider.edit') }}</button>
              <button class="link danger" @click="removeProvider(p)">{{ t('ai.provider.delete') }}</button>
            </div>
          </div>

          <form v-if="formOpen" class="form" @submit.prevent="saveDraft">
            <label class="form-row">
              <span class="form-label">{{ t('ai.provider.name') }}</span>
              <input v-model="draft.name" type="text" :placeholder="t('ai.provider.namePlaceholder')" />
            </label>
            <!-- 预设只填草稿：地址与模型名随服务商迭代，用户仍可改 -->
            <div class="form-row">
              <span class="form-label">{{ t('ai.provider.preset') }}</span>
              <span class="preset-field">
                <button type="button" class="link" @click="applyDeepseekPreset">
                  {{ t('ai.provider.presetDeepseek') }}
                </button>
                <span class="form-hint">{{ t('ai.provider.presetHint') }}</span>
              </span>
            </div>
            <div class="form-row">
              <span class="form-label">{{ t('ai.provider.protocol') }}</span>
              <SelectMenu
                v-model="draft.protocol"
                :options="PROTOCOL_OPTIONS"
                :label="t('ai.provider.protocol')"
                @change="resetFeedback"
              />
            </div>
            <label class="form-row">
              <span class="form-label">{{ t('ai.provider.baseUrl') }}</span>
              <input v-model="draft.baseUrl" type="text" :placeholder="baseUrlPlaceholder" spellcheck="false" />
            </label>
            <label class="form-row">
              <span class="form-label">{{ t('ai.provider.apiKey') }}</span>
              <span class="key-field">
                <input
                  v-model="draft.apiKey"
                  :type="showKey ? 'text' : 'password'"
                  spellcheck="false"
                  autocomplete="off"
                  @input="onApiKeyInput"
                />
                <button type="button" class="link" @click="showKey = !showKey">
                  {{ showKey ? t('ai.provider.hideKey') : t('ai.provider.showKey') }}
                </button>
              </span>
            </label>
            <label class="form-row">
              <span class="form-label">{{ t('ai.provider.model') }}</span>
              <input v-model="draft.model" type="text" placeholder="gpt-4o-mini" spellcheck="false" />
            </label>

            <p v-if="formError" class="form-error">{{ formError }}</p>
            <p v-if="testText" class="form-test" :class="{ ok: testOk }">{{ testText }}</p>

            <div class="form-actions">
              <button type="button" :disabled="testing" @click="testDraft">
                {{ testing ? t('ai.provider.testing') : t('ai.provider.test') }}
              </button>
              <span class="spacer"></span>
              <button type="button" @click="closeForm">{{ t('common.cancel') }}</button>
              <button type="submit" class="primary">{{ t('common.confirm') }}</button>
            </div>
          </form>

          <button v-else class="row row-link add-row" @click="openNew">{{ t('ai.provider.add') }}</button>
        </div>
        <p class="group-hint">{{ t('ai.privacy') }}</p>
      </section>
      </div>

      <div class="ai-col">
      <!-- 提示词：草稿修改只有点击「保存」才生效；「默认」恢复内置原始内容 -->
      <section class="group">
        <h2 class="group-title">{{ t('ai.prompts.title') }}</h2>
        <div class="group-card prompt-card">
          <label class="prompt-field">
            <span class="prompt-label">{{ t('ai.prompts.translate') }}</span>
            <textarea
              v-model="translateDraft"
              class="prompt-textarea"
              rows="10"
              spellcheck="false"
              @input="clearPromptNotice"
            ></textarea>
          </label>
          <label class="prompt-field">
            <span class="prompt-label">{{ t('ai.prompts.page') }}</span>
            <textarea
              v-model="pageDraft"
              class="prompt-textarea"
              rows="10"
              spellcheck="false"
              @input="clearPromptNotice"
            ></textarea>
          </label>
          <div class="prompt-footer">
            <span v-if="promptError" class="prompt-error">{{ promptError }}</span>
            <span v-else-if="promptNotice" class="prompt-notice">{{ promptNotice }}</span>
            <div class="prompt-actions">
              <button type="button" :disabled="savingPrompts" @click="resetPrompts">
                {{ t('ai.prompts.reset') }}
              </button>
              <button
                type="button"
                class="primary"
                :disabled="savingPrompts"
                @click="savePrompts"
              >
                {{ savingPrompts ? t('ai.prompts.saving') : t('ai.prompts.save') }}
              </button>
            </div>
          </div>
        </div>
        <p class="group-hint">{{ t('ai.prompts.hint') }}</p>
      </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// AI 配置页：总开关 / 译文语言 / 多模型配置（OpenAI 兼容接口）
// 对应设计文档《20261102-AI框选翻译功能设计方案》§9.3
// 写入整对象覆盖 `settings.ai`：避免浅合并残留已删除的配置项
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  type AiPromptOverrides,
  type AiProtocol,
  type AiProviderConfig,
  type AiSettings,
  type AiTargetLang,
} from '../../shared/types'
import {
  AI_PROMPT_MAX_LEN,
  DEFAULT_PAGE_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT,
} from '../../shared/aiPrompts'
import { ipc } from '../services/ipc'
import type { SelectOption } from '../services/selectMenu'
import { useSettingsStore } from '../stores/settings'
import { t } from '../i18n'
import { localizeError } from '../i18n/errors'
import SelectMenu from '../components/ui/SelectMenu.vue'

const router = useRouter()
const settingsStore = useSettingsStore()

const enabled = ref(false)
const targetLang = ref<AiTargetLang>('zh-CN')
const providers = ref<AiProviderConfig[]>([])
const activeProviderId = ref<number | null>(null)

// —— 提示词草稿：编辑只留在本地，点「保存」才写入 settings.ai.prompts ——
const translateDraft = ref(DEFAULT_TRANSLATE_PROMPT)
const pageDraft = ref(DEFAULT_PAGE_TRANSLATE_PROMPT)
/** 已保存的覆盖项：其它字段保存时原样带回，避免把自定义提示词冲掉 */
const savedPrompts = ref<AiPromptOverrides>({ translate: null, page: null })
const savingPrompts = ref(false)
const promptNotice = ref('')
const promptError = ref('')

const LANG_OPTIONS = computed<SelectOption<AiTargetLang>[]>(() => [
  { value: 'zh-CN', label: t('ai.langZh') },
  { value: 'en', label: t('ai.langEn') },
  { value: 'ja', label: t('ai.langJa') },
])

const PROTOCOL_OPTIONS = computed<SelectOption<AiProtocol>[]>(() => [
  { value: 'openai', label: t('ai.provider.protocolOpenai') },
  { value: 'anthropic', label: t('ai.provider.protocolAnthropic') },
])

/** DeepSeek 预设：仅作初值；OpenAI 兼容端点下 deepseek-flash 才支持图像理解 */
const DEEPSEEK_PRESET = {
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  protocol: 'openai' as AiProtocol,
}

/** 页内表单态：editingId 为空表示新增 */
const formOpen = ref(false)
const editingId = ref<number | null>(null)
const draft = reactive({
  name: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  protocol: 'openai' as AiProtocol,
})
/** 地址占位随协议切换：两种协议的根地址形态不同 */
const baseUrlPlaceholder = computed(() =>
  draft.protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'
)
const showKey = ref(false)

/**
 * 从 key 前缀推断协议，省掉「先选协议」这一步。
 * 只有两种协议，且 key 前缀区分度足够：sk-ant- 一定是 Anthropic。
 * 推断不出时不动用户已选的值——猜错比不猜更烦人。
 */
function onApiKeyInput(): void {
  const key = draft.apiKey.trim()
  const inferred: AiProtocol | null = key.startsWith('sk-ant-') ? 'anthropic' : null
  if (!inferred || inferred === draft.protocol) return
  draft.protocol = inferred
  // 地址还空着才补默认值：用户自己填过的地址（自建网关 / 中转）不能被覆盖
  if (!draft.baseUrl.trim()) draft.baseUrl = 'https://api.anthropic.com'
}
const testing = ref(false)
const formError = ref('')
const testText = ref('')
const testOk = ref(false)

onMounted(async () => {
  if (!settingsStore.loaded) await settingsStore.load()
  syncFromStore()
  syncPromptsFromStore()
})

function syncFromStore(): void {
  const ai = settingsStore.settings.ai
  enabled.value = ai.enabled
  targetLang.value = ai.targetLang
  providers.value = ai.providers.map((p) => ({ ...p }))
  activeProviderId.value = ai.activeProviderId
}

async function persist(): Promise<void> {
  const ai: AiSettings = {
    enabled: enabled.value,
    targetLang: targetLang.value,
    activeProviderId: activeProviderId.value,
    providers: providers.value.map((p) => ({ ...p })),
    prompts: { ...savedPrompts.value },
  }
  await settingsStore.patch({ ai })
  // 主进程归一化可能改写 activeProviderId（指向已删除配置时置空），回读校准
  syncFromStore()
}

/** 从已保存设置回填提示词草稿（进页 / 保存提示词后调用，不覆盖未保存草稿） */
function syncPromptsFromStore(): void {
  const prompts = settingsStore.settings.ai.prompts ?? { translate: null, page: null }
  savedPrompts.value = { ...prompts }
  translateDraft.value = prompts.translate ?? DEFAULT_TRANSLATE_PROMPT
  pageDraft.value = prompts.page ?? DEFAULT_PAGE_TRANSLATE_PROMPT
}

/** 草稿归一为覆盖值：空白或与默认模板一致 → null（使用内置默认，便于默认模板后续升级） */
function toPromptOverride(draft: string, defaultTemplate: string): string | null {
  const trimmed = draft.trim()
  if (!trimmed || trimmed === defaultTemplate.trim()) return null
  return trimmed
}

function clearPromptNotice(): void {
  promptNotice.value = ''
  promptError.value = ''
}

/** 保存提示词：写回 settings.ai.prompts，其它 AI 字段原样保留 */
async function savePrompts(): Promise<void> {
  if (savingPrompts.value) return
  promptNotice.value = ''
  promptError.value = ''
  const prompts: AiPromptOverrides = {
    translate: toPromptOverride(translateDraft.value, DEFAULT_TRANSLATE_PROMPT),
    page: toPromptOverride(pageDraft.value, DEFAULT_PAGE_TRANSLATE_PROMPT),
  }
  if (
    (prompts.translate?.length ?? 0) > AI_PROMPT_MAX_LEN ||
    (prompts.page?.length ?? 0) > AI_PROMPT_MAX_LEN
  ) {
    promptError.value = t('ai.prompts.tooLong', { max: AI_PROMPT_MAX_LEN })
    return
  }
  savingPrompts.value = true
  try {
    const ai: AiSettings = {
      enabled: enabled.value,
      targetLang: targetLang.value,
      activeProviderId: activeProviderId.value,
      providers: providers.value.map((p) => ({ ...p })),
      prompts,
    }
    await settingsStore.patch({ ai })
    syncFromStore()
    syncPromptsFromStore()
    promptNotice.value = t('ai.prompts.saved')
  } catch (e) {
    console.error('[ai-config] 保存提示词失败', e)
    promptError.value = t('ai.prompts.saveFailed')
  } finally {
    savingPrompts.value = false
  }
}

/** 「默认」：把两个输入框恢复为内置原始内容（仍需点「保存」才会生效） */
function resetPrompts(): void {
  translateDraft.value = DEFAULT_TRANSLATE_PROMPT
  pageDraft.value = DEFAULT_PAGE_TRANSLATE_PROMPT
  promptError.value = ''
  promptNotice.value = t('ai.prompts.resetNotice')
}

function saveEnabled(): void {
  void persist()
}

function saveLang(): void {
  void persist()
}

function useProvider(p: AiProviderConfig): void {
  if (activeProviderId.value === p.id) return
  activeProviderId.value = p.id
  void persist()
}

function removeProvider(p: AiProviderConfig): void {
  if (!window.confirm(t('ai.provider.deleteConfirm'))) return
  providers.value = providers.value.filter((x) => x.id !== p.id)
  if (activeProviderId.value === p.id) activeProviderId.value = null
  void persist()
}

function resetFeedback(): void {
  formError.value = ''
  testText.value = ''
  testOk.value = false
}

function openNew(): void {
  formOpen.value = true
  editingId.value = null
  Object.assign(draft, { name: '', baseUrl: '', apiKey: '', model: '', protocol: 'openai' as AiProtocol })
  showKey.value = false
  resetFeedback()
}

function openEdit(p: AiProviderConfig): void {
  formOpen.value = true
  editingId.value = p.id
  Object.assign(draft, {
    name: p.name,
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    model: p.model,
    protocol: p.protocol,
  })
  showKey.value = false
  resetFeedback()
}

/** 填入 DeepSeek 预设：只改地址/模型/协议，保留已填的名称与 API Key */
function applyDeepseekPreset(): void {
  draft.baseUrl = DEEPSEEK_PRESET.baseUrl
  draft.model = DEEPSEEK_PRESET.model
  draft.protocol = DEEPSEEK_PRESET.protocol
  if (!draft.name.trim()) draft.name = DEEPSEEK_PRESET.name
  resetFeedback()
}

function closeForm(): void {
  formOpen.value = false
  resetFeedback()
}

/** 新增配置的 id：时间戳与现有 id 冲撞时顺延，保证列表选中态不串行 */
function nextProviderId(): number {
  let id = Date.now()
  while (providers.value.some((p) => p.id === id)) id++
  return id
}

function draftProvider(): AiProviderConfig {
  return {
    id: editingId.value ?? nextProviderId(),
    name: draft.name.trim(),
    // 尾部斜杠去掉：请求侧按协议拼 /chat/completions 或 /v1/messages，避免出现双斜杠
    baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''),
    apiKey: draft.apiKey.trim(),
    model: draft.model.trim(),
    protocol: draft.protocol,
  }
}

/** 表单校验：名称与模型必填，地址必须带协议；密钥允许为空（本地服务常不校验） */
function validate(p: AiProviderConfig): string {
  if (!p.name) return `${t('ai.provider.name')} · ${t('ai.provider.required')}`
  if (!/^https?:\/\//.test(p.baseUrl)) return t('ai.provider.invalidUrl')
  if (!p.model) return `${t('ai.provider.model')} · ${t('ai.provider.required')}`
  return ''
}

async function saveDraft(): Promise<void> {
  const p = draftProvider()
  const error = validate(p)
  if (error) {
    formError.value = error
    return
  }
  const index = providers.value.findIndex((x) => x.id === p.id)
  if (index >= 0) {
    providers.value[index] = p
  } else {
    providers.value = [...providers.value, p]
    // 首个配置自动设为当前使用，省去用户再点一次
    if (activeProviderId.value === null) activeProviderId.value = p.id
  }
  await persist()
  closeForm()
}

async function testDraft(): Promise<void> {
  const p = draftProvider()
  const error = validate(p)
  if (error) {
    formError.value = error
    return
  }
  formError.value = ''
  testText.value = ''
  testing.value = true
  try {
    const result = await ipc.ai.test(p)
    testOk.value = true
    testText.value = t('ai.provider.testOk', { model: result.model, ms: result.latencyMs })
  } catch (e) {
    testOk.value = false
    testText.value = localizeError(e)
  } finally {
    testing.value = false
  }
}
</script>

<style scoped>
/* 背景与页头复用设置页规格 */
.ai-view {
  height: 100vh;
  overflow-y: auto;
  background: var(--page-veil), var(--page-bg-image) center / cover no-repeat, var(--bg);
  color: var(--text);
}

.groups {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
  gap: 32px;
  max-width: 1180px;
  margin-inline: auto;
  padding: 20px 40px 48px;
}

/* 两列各自纵向堆叠：左列总开关/语言/模型配置保持原样，右列提示词编辑 */
.ai-col {
  display: flex;
  flex-direction: column;
  gap: 28px;
  min-width: 0;
}

.group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  margin: 0 0 8px;
}

.group-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px 20px;
}

.group-hint {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 0;
  box-sizing: border-box;
  min-height: 60px;
}

.row:not(:last-child) {
  border-bottom: 1px solid var(--border);
}

.row-label {
  flex: 0 1 200px;
  min-width: 140px;
  font-size: 13.5px;
  color: var(--text-secondary);
  overflow-wrap: break-word;
}

/* —— 模型列表行 —— */
.provider-card {
  padding-bottom: 4px;
}

.provider-empty {
  margin: 16px 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-muted);
}

.provider-row {
  align-items: center;
  gap: 12px;
}

/* 整块可点的「选中该配置」区域：按钮去边框，点击面覆盖名字与地址 */
.provider-pick {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
}

.provider-pick:hover:not(:disabled) {
  background: transparent;
}

.radio {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  border: 1px solid var(--text-faint);
  border-radius: 50%;
  box-sizing: border-box;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.provider-row.current .radio {
  border-color: var(--brand);
  /* 内圈实心：品牌色圆点 + 白环 */
  box-shadow: inset 0 0 0 3px var(--surface), inset 0 0 0 8px var(--brand);
}

.provider-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.provider-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  color: var(--text);
}

.provider-meta {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.badge {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--brand-soft);
  color: var(--brand);
  font-size: 11px;
  font-weight: 600;
}

.provider-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
}

/* 文字按钮：无边框、小内边距，危险项悬停变红 */
.link {
  padding: 3px 6px;
  border: none;
  background: transparent;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.link:hover:not(:disabled) {
  background: transparent;
  color: var(--brand);
}

.link.danger:hover:not(:disabled) {
  color: var(--danger);
}

/* —— 新增 / 编辑表单 —— */
.add-row {
  justify-content: flex-start;
  width: calc(100% + 40px);
  margin: 0 -20px;
  padding: 13px 20px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--brand);
  font-size: 13.5px;
  text-align: left;
}

.add-row:hover:not(:disabled) {
  background: var(--surface-2);
}

.form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 0 16px;
}

.form-row {
  display: flex;
  align-items: center;
  gap: 16px;
}

.form-label {
  flex: 0 1 200px;
  min-width: 140px;
  font-size: 13.5px;
  color: var(--text-secondary);
}

.form-row input {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
}

.key-field {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* 协议下拉占满值列：与输入框同宽 */
.form-row .select-menu {
  flex: 1 1 auto;
  min-width: 0;
}

.preset-field {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
}

/* 按钮内边距清零：与输入框左边缘对齐 */
.preset-field .link {
  padding: 3px 0;
}

.form-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}

.form-error {
  margin: 0;
  font-size: 12.5px;
  color: var(--danger);
}

.form-test {
  margin: 0;
  font-size: 12.5px;
  color: var(--danger);
}

.form-test.ok {
  color: var(--brand);
}

.form-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

.spacer {
  flex: 1 1 auto;
}

/* —— 提示词编辑区 —— */
.prompt-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 20px 16px;
}

.prompt-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.prompt-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
}

.prompt-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 150px;
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  outline: none;
  resize: vertical;
}

.prompt-textarea:focus {
  border-color: var(--brand);
  box-shadow: 0 0 0 2px var(--brand-soft);
}

.prompt-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 32px;
}

.prompt-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: 0 0 auto;
}

.prompt-notice {
  font-size: 12.5px;
  color: var(--text-muted);
}

.prompt-error {
  font-size: 12.5px;
  color: var(--danger);
}

@media (max-width: 900px) {
  .groups {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .groups {
    padding: 16px 20px 40px;
  }

  .form-row {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }

  .form-label,
  .row-label {
    flex: 0 0 auto;
  }
}
</style>
