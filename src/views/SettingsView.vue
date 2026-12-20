<template>
  <div class="settings-view">
    <header class="page-head">
      <button class="ghost" @click="router.push('/')">{{ t('common.back') }}</button>
      <h1>{{ t('settings.title') }}</h1>
    </header>

    <div class="groups">
      <!-- 1 阅读偏好：常用项前置（默认阅读模式 / 方向 / 缩放 / 预加载 / 封面单页），首屏 5 行可见 -->
      <section id="settings-reading" class="group">
        <h2 class="group-title">{{ t('settings.group.reading') }}</h2>
        <div class="group-card">
          <div class="row">
            <span class="row-label">{{ t('settings.mode.label') }}</span>
            <SelectMenu
              v-model="form.defaultMode"
              :options="MODE_OPTIONS"
              :label="t('settings.mode.label')"
              @change="save"
            />
          </div>
          <div class="row">
            <span class="row-label">{{ t('settings.direction.label') }}</span>
            <SelectMenu
              v-model="directionChoice"
              :options="DIRECTION_OPTIONS"
              :label="t('settings.direction.label')"
              @change="save"
            />
          </div>
          <!-- 默认缩放：只接受四档（不含 custom），未单独设置过缩放的书记住此值 -->
          <div class="row" :title="t('settings.zoom.hint')">
            <span class="row-label">{{ t('settings.zoom.label') }}</span>
            <SelectMenu
              v-model="form.defaultZoomMode"
              :options="ZOOM_OPTIONS"
              :label="t('settings.zoom.label')"
              @change="save"
            />
          </div>
          <label class="row">
            <span class="row-label">{{ t('settings.preload.label') }}</span>
            <input v-model.number="form.preloadSpreads" type="number" min="0" max="4" @change="save" />
          </label>
          <label class="row is-text">
            <span class="row-label">{{ t('settings.coverSingle.label') }}</span>
            <input v-model="form.coverSinglePage" type="checkbox" @change="save" />
          </label>
          <!-- 看完自动隐藏：纯渲染层过滤，切换后立刻生效，不需要重新导入 -->
          <label class="row is-text">
            <span class="row-label">{{ t('settings.hideFinished.label') }}</span>
            <input v-model="form.hideFinished" type="checkbox" @change="save" />
          </label>
        </div>
      </section>

      <!-- 2 外观与语言：语言（低频）并入外观，消灭「通用」单条分组 -->
      <section id="settings-appearance" class="group">
        <h2 class="group-title">{{ t('settings.group.appearanceLanguage') }}</h2>
        <div class="group-card">
          <div class="row">
            <span class="row-label">{{ t('settings.theme.label') }}</span>
            <SelectMenu
              v-model="form.theme"
              :options="THEME_OPTIONS"
              :label="t('settings.theme.label')"
              @change="save"
            />
          </div>
          <div class="row">
            <span class="row-label">{{ t('settings.language.label') }}</span>
            <SelectMenu
              v-model="form.locale"
              :options="LOCALE_OPTIONS"
              :label="t('settings.language.label')"
              @change="save"
            />
          </div>
          <!-- 整窗背景图：选图后复制进 userData/backgrounds，经 ireader://background/{name} 供给 -->
          <div class="row">
            <span class="row-label">{{ t('settings.background.label') }}</span>
            <div class="row-actions">
              <span class="bg-state">
                {{
                  form.background
                    ? t('settings.background.custom')
                    : t('settings.background.default')
                }}
              </span>
              <button @click="chooseBackground">{{ t('settings.background.choose') }}</button>
              <button v-if="form.background" class="ghost" @click="resetBackground">
                {{ t('settings.background.reset') }}
              </button>
            </div>
          </div>
          <!-- 失败反馈：选图/恢复出错时明确告知，不再只写控制台 -->
          <p v-if="bgError" class="bg-error">{{ bgError }}</p>
        </div>
      </section>

      <!-- 3 数据与工具：三个「跳页入口」同类聚合，弱化为导航而非设置项 -->
      <section id="settings-data" class="group">
        <h2 class="group-title">{{ t('settings.group.dataTools') }}</h2>
        <div class="group-card">
          <button class="row row-link" @click="router.push('/stats')">
            <span class="row-label">{{ t('settings.data.stats') }}</span>
            <span class="row-value">
              {{ t('settings.data.statsHint') }}
              <svg class="chevron" width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
                <path
                  d="M1 1 L6 6 L1 11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
          <!-- 漫画批量管理：列表 / 筛选 / 批量删除独立页（specs/漫画批量管理设计方案-20261025.md §9.1） -->
          <button class="row row-link" @click="router.push('/manage')">
            <span class="row-label">{{ t('settings.data.manage') }}</span>
            <span class="row-value">
              {{ t('settings.data.manageHint') }}
              <svg class="chevron" width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
                <path
                  d="M1 1 L6 6 L1 11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
          <!-- AI 功能拓展：模型配置 / 译文语言 / 总开关独立页（specs/20261102-AI框选翻译功能设计方案.md §9.3） -->
          <button class="row row-link" @click="router.push('/ai-config')">
            <span class="row-label">{{ t('settings.data.ai') }}</span>
            <span class="row-value">
              {{ t('settings.data.aiHint') }}
              <svg class="chevron" width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
                <path
                  d="M1 1 L6 6 L1 11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
        </div>
      </section>

      <!-- 更多：低频但比「关于」常用一点，放关于前面 -->
      <section id="settings-more" class="group">
        <h2 class="group-title">{{ t('settings.group.more') }}</h2>
        <div class="group-card">
          <button class="row row-link" @click="router.push('/silent')">
            <span class="row-label">{{ t('settings.silent.entry') }}</span>
            <span class="row-value">
              {{ t('settings.silent.entryHint') }}
              <svg class="chevron" width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
                <path
                  d="M1 1 L6 6 L1 11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
        </div>
      </section>

      <!-- 4 关于：最低频放最后；更新行保留现有 5 种状态 -->
      <section id="settings-about" class="group">
        <h2 class="group-title">{{ t('settings.group.about') }}</h2>
        <div class="group-card">
          <!-- 当前版本 + 软件更新直接外露：版本号在前、检查更新紧随其后 -->
          <UpdatePanel />
          <!-- 入口改成二级页：过滤规则在那一页 -->
          <button class="row row-link" @click="router.push('/title-filter')">
            <span class="row-label">{{ t('settings.more.label') }}</span>
            <span class="row-value">
              {{ t('settings.titleFilter.entryHint') }}
              <svg class="chevron" width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
                <path
                  d="M1 1 L6 6 L1 11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
// 设置页：阅读偏好 → 外观与语言 → 数据与工具 → 关于（常用前置、单列居中 720px）
// 重排对应 specs/20261117-第二批UI与阅读体验优化-PRD.md §R3；更新功能对应《软件更新功能设计方案》§8；
// 下拉菜单对应《设置页与文库下拉菜单苹果风格美化设计方案》§5.2
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSettingsStore } from '../stores/settings'
import { ipc } from '../services/ipc'
import { t } from '../i18n'
import type { SelectOption } from '../services/selectMenu'
import SelectMenu from '../components/ui/SelectMenu.vue'
import UpdatePanel from '../components/settings/UpdatePanel.vue'
import {
  normalizeZoomMode,
  type Direction,
  type LocalePreference,
  type ReadingMode,
  type ZoomMode,
} from '../../shared/types'

const router = useRouter()
const settingsStore = useSettingsStore()

const form = reactive({ ...settingsStore.settings })

// 下拉选项：value 与 Settings 字段的字面量联合对齐，SelectMenu 泛型据此推断；
// 含文案的选项一律 computed，切换语言时随 t() 重新求值
const LOCALE_OPTIONS = computed<SelectOption<LocalePreference>[]>(() => [
  { value: 'system', label: t('settings.language.system') },
  { value: 'zh-CN', label: '中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
])
const MODE_OPTIONS = computed<SelectOption<ReadingMode>[]>(() => [
  { value: 'single', label: t('settings.mode.single') },
  { value: 'double', label: t('settings.mode.double') },
])
/**
 * 默认方向四档：智能 + 三个具体方向。
 * 用户视角是一档选择，底层是两个字段——选「智能」只改 defaultLayoutPolicy，
 * defaultDirection 保留不动，它继续决定智能模式下普通页段往哪边翻。
 */
type DirectionChoice = Direction | 'auto'

const DIRECTION_OPTIONS = computed<SelectOption<DirectionChoice>[]>(() => [
  { value: 'auto', label: t('settings.direction.auto') },
  { value: 'ltr', label: t('settings.direction.ltr') },
  { value: 'rtl', label: t('settings.direction.rtl') },
  { value: 'ttb', label: t('settings.direction.ttb') },
])

/** 下拉的读写口径：一个值映射到 (defaultLayoutPolicy, defaultDirection) 两个字段 */
const directionChoice = computed<DirectionChoice>({
  get: () => (form.defaultLayoutPolicy === 'auto' ? 'auto' : form.defaultDirection),
  set: (value) => {
    if (value === 'auto') {
      form.defaultLayoutPolicy = 'auto'
      return
    }
    form.defaultLayoutPolicy = 'manual'
    form.defaultDirection = value
  },
})
/** 默认缩放四档：不含 custom——自定义值是「按书记忆」的历史结果，不能作为新书默认 */
const ZOOM_OPTIONS = computed<SelectOption<ZoomMode>[]>(() => [
  { value: 'smart', label: t('reader.smartFit') },
  { value: 'fitWidth', label: t('reader.fitWidth') },
  { value: 'fitHeight', label: t('reader.fitHeight') },
  { value: 'original', label: t('reader.original') },
])
const THEME_OPTIONS = computed<SelectOption<'system' | 'light' | 'dark'>[]>(() => [
  { value: 'system', label: t('settings.theme.system') },
  { value: 'light', label: t('settings.theme.light') },
  { value: 'dark', label: t('settings.theme.dark') },
])

onMounted(async () => {
  if (!settingsStore.loaded) await settingsStore.load()
  Object.assign(form, settingsStore.settings)
  // 脏值兜底：旧库可能没有该字段（或被手改成 "fit" 之类的非法值），下拉框会显示空白
  form.defaultZoomMode = normalizeZoomMode(form.defaultZoomMode)
})

async function save() {
  try {
    await settingsStore.patch({ ...form })
  } catch (e) {
    // 静默保存语义保持不变：失败只记日志（读不到勾选值等问题由「表单未落库」体现），
    // 不弹窗打断设置流程；正常情况下失败仅剩主进程异常
    console.error('[settings] 保存设置失败', e)
  }
}

// —— 背景图片（自定义整窗底图） ——

/** 选图/恢复失败时的行内提示（失败不再只写控制台，用户能看到） */
const bgError = ref<string | null>(null)

/** 选图：主进程复制落盘并返回文件名，写回设置后由 theme.ts 改写 CSS 变量 */
async function chooseBackground() {
  bgError.value = null
  try {
    const name = await ipc.background.choose()
    if (!name) return
    form.background = name
    await save()
  } catch (e) {
    console.error('[settings] 选择背景图失败', e)
    bgError.value = t('settings.background.chooseFailed')
  }
}

/** 恢复默认背景：删除落盘文件并把设置置空 */
async function resetBackground() {
  bgError.value = null
  try {
    await ipc.background.reset()
    form.background = null
    await save()
  } catch (e) {
    console.error('[settings] 恢复默认背景失败', e)
    bgError.value = t('settings.background.resetFailed')
  }
}

// 当前版本与软件更新都由 UpdatePanel 自己从主进程 updater.status 读取并在「关于」行内展示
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
  /* 单列居中：原 margin-left: auto 把整块推到右边（「右侧孤岛」），改为左右自动居中 */
  max-width: 720px;
  margin-inline: auto;
  padding: 24px 40px 56px;
}

.group-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.02em;
  /* 标题属「标签」不属「内容」：与卡片的 10px 小于组间 32px */
  margin: 0 0 10px;
}

.group-card {
  background: var(--surface);
  border: 1px solid var(--border);
  /* 与全局卡片圆角 12px 对齐（原 10px） */
  border-radius: 12px;
  /* 上下 4px 是给 .row-link 内嵌浮层（inset: 0 4px）留的呼吸位，横向 16px 与分割线内缩对齐 */
  padding: 4px 16px;
}

.row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  /* 行高改由 min-height 负责，padding 归零（原 60px 行高 + 26px padding 造成表格感） */
  padding: 0;
  /* 全局未设 border-box，这里须显式声明让 min-height 含 padding；软件更新行多行态自然撑开 */
  box-sizing: border-box;
  min-height: 56px;
}

/* 纯文本行 / 开关行去掉表单控件后 48px 足够 */
.row.is-text {
  min-height: 48px;
}

/* 分割线：左右各内缩 16px、不接到卡片边框（原为通栏 border-bottom） */
.row:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 1px;
  background: var(--border);
}

/* 标签左对齐、弹性宽度：英文长标签允许换行，控件优先 */
.row-label {
  flex: 0 1 220px;
  min-width: 140px;
  font-size: 13.5px;
  color: var(--text-secondary);
  overflow-wrap: break-word;
}

/* 控件列：右对齐并保证最小宽度，三语文案长度差异下控件左沿仍对齐 */
.row > :last-child {
  min-width: 160px;
  justify-content: flex-end;
}

/* 数字输入 / 开关不参与上面的最小宽度（否则会被拉成一根长条） */
.row input[type='number'] {
  min-width: 0;
  width: 88px;
  flex: none;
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

/* 行内右侧动作组（背景图：状态文字 + 选择 / 恢复默认） */
.row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.bg-state {
  font-size: 12.5px;
  color: var(--text-muted);
}

/* 背景图操作失败的行内提示：右对齐到操作区下方 */
.bg-error {
  margin: 6px 0 0 auto;
  max-width: 460px;
  font-size: 12.5px;
  color: var(--danger);
  text-align: right;
}

/* 「数据与工具」分组入口行：整行可点，负边距撑满卡片宽度（点击热区覆盖卡片内边距） */
.row-link {
  position: relative;
  /* 建立独立层叠上下文：悬停浮层靠 z-index:-1 垫到文字下方，
     否则会下沉到卡片背景之下或（无此声明时）盖到文字之上 */
  isolation: isolate;
  /* 与 .group-card 的横向 padding（16px）严格同步：卡片 padding 一变这里必须跟着变 */
  width: calc(100% + 32px);
  margin: 0 -16px;
  padding: 0 16px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

/* 悬停灰底改由内嵌浮层绘制：左右各内缩 4px，上下由卡片 4px 内边距提供，
   使高亮距卡片边框四周等距；直接给按钮上底色会左右贴边、与上下留白不对称 */
.row-link::before {
  content: '';
  position: absolute;
  inset: 0 4px;
  border-radius: 8px;
  background: transparent;
  /* 置于本行文字之下（按钮已 isolation，不会继续下沉） */
  z-index: -1;
  transition: background-color 0.15s ease;
  pointer-events: none;
}

/* 分割线两侧再让出 4px：相邻行的高亮不贴线，形成独立圆角胶囊
   （上方有线的行让 top，下方有线的行让 bottom，末行首行自然只剩卡片内边距） */
.row-link:not(:first-child)::before {
  top: 4px;
}

.row-link:not(:last-child)::before {
  bottom: 4px;
}

/* 非末行不用按钮自带下边框：全宽按钮的 1px 边框会通栏贴到卡片边框，且两端随
   border-radius 起翘；分割线统一由 .row:not(:last-child)::after 的 16px 内缩细线绘制 */
.row-link:not(:last-child) {
  border-bottom: none;
}

/* 覆盖全局 button:hover 的整块底色，只保留内缩浮层 */
.row-link:hover {
  background: transparent;
}

.row-link:hover::before {
  background: var(--surface-2);
}

.row-value {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-muted);
  transition: color 0.15s ease;
}

.row-link:hover .row-value {
  color: var(--brand);
}

.chevron {
  color: var(--text-faint);
  transition: color 0.15s ease;
}

/* hover 时箭头与文字同步变品牌色（此前箭头恒为灰色，与文字变色脱节） */
.row-link:hover .chevron {
  color: var(--brand);
}
</style>
