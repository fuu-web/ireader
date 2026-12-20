<template>
  <div
    ref="cardEl"
    class="book-card tilt-card"
    :style="coverAccentColor ? { '--cover-accent': coverAccentColor } : undefined"
    @click="$emit('open', book.id)"
  >
    <!-- 封面铺满整卡：没有白色卡壳，封面自己就是卡片 -->
    <div class="cover">
      <!-- crossorigin 与吸色 Image 一致：两者共用同一份 HTTP 缓存，否则每张封面取两遍、解码两遍 -->
      <img
        v-if="book.coverUrl"
        :src="book.coverUrl"
        :alt="book.title"
        crossorigin="anonymous"
        loading="lazy"
        decoding="async"
      />
      <div v-else class="cover-placeholder">
        <!-- 无封面占位：折角书页轮廓（SF Symbols doc 风），比纯文字更精致 -->
        <svg
          class="placeholder-icon"
          width="30"
          height="30"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 3.5h6.5L18 8v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1z" />
          <path d="M13.5 3.5V8H18" />
        </svg>
        <span>{{ t('common.noCover') }}</span>
      </div>

      <!-- 深色主题封面压暗收边层：上/侧轻纱 + 底部暗角，让亮封面与暗界面融合；浅色下隐藏 -->
      <div class="cover-scrim" aria-hidden="true" />

      <!-- 跟随指针的封面高光：纯装饰层，不参与命中 -->
      <div class="cover-glare" aria-hidden="true" />

      <!-- ComicInfo 卷号：同系列的十几卷平铺在书架上时，只靠书名找人极慢 -->
      <span v-if="book.volume" class="badge-volume cover-badge">卷 {{ book.volume }}</span>

      <span v-if="book.missing" class="badge-missing cover-badge">
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 4.6 20.2 19.2a.9.9 0 0 1-.8 1.3H4.6a.9.9 0 0 1-.8-1.3L12 4.6z" />
          <path d="M12 10.2v3.9" />
          <path d="M12 17.3h.01" />
        </svg>
        {{ t('library.book.missingBadge') }}
      </span>

      <!-- 阅读进度圆环：悬浮在封面右上角，hover 时让位给操作按钮 -->
      <div
        v-if="progressPercent !== null"
        class="progress-ring"
        role="img"
        :aria-label="t('library.book.progress', { percent: progressPercent })"
      >
        <svg viewBox="0 0 36 36">
          <circle class="ring-bg" cx="18" cy="18" r="15.5" />
          <circle
            class="ring-fill"
            cx="18"
            cy="18"
            r="15.5"
            :stroke-dasharray="RING_CIRC"
            :stroke-dashoffset="RING_CIRC * (1 - progressPercent / 100)"
          />
        </svg>
        <span class="ring-text">{{ progressPercent }}<i>%</i></span>
      </div>

      <!-- 书名：低饱和毛玻璃小卡片；鼠标移上去整块向上延伸，完整显示作品名 -->
      <div class="tag-wrap">
        <div class="tag" :style="tagTint ? { '--tag-bg': tagTint } : undefined">
          <span class="tag-name">{{ displayTitle(book.title) }}</span>
        </div>
      </div>
    </div>

    <div class="card-actions">
      <!-- 三个操作按钮统一为 SF Symbols 风格描边图标 + 毛玻璃圆钮 -->
      <button
        class="action-btn move-btn"
        :aria-label="MOVE_LABEL"
        @click.stop="$emit('move', book.id)"
        @pointerenter="openActionTip($event, MOVE_LABEL, 'center')"
        @pointerleave="closeTip"
        @focus="openActionTip($event, MOVE_LABEL, 'center')"
        @blur="closeTip"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="M3.5 8A2.5 2.5 0 0 1 6 5.5h3.1c.6 0 1.2.2 1.6.7l1.1 1.1H18A2.5 2.5 0 0 1 20.5 9.8v7.7A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5V8z"
          />
        </svg>
      </button>
      <button
        class="action-btn rename-btn"
        :aria-label="RENAME_LABEL"
        @click.stop="$emit('rename', book.id)"
        @pointerenter="openActionTip($event, RENAME_LABEL, 'center')"
        @pointerleave="closeTip"
        @focus="openActionTip($event, RENAME_LABEL, 'center')"
        @blur="closeTip"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M4 20l.9-3.9L15.8 5.2a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L7.9 19.1 4 20z" />
          <path d="M14.6 6.4l3 3" />
        </svg>
      </button>
      <button
        class="action-btn remove-btn"
        :aria-label="removeText"
        @click.stop="$emit('remove', book.id)"
        @pointerenter="openActionTip($event, removeText, 'right')"
        @pointerleave="closeTip"
        @focus="openActionTip($event, removeText, 'right')"
        @blur="closeTip"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M6.8 6.8l10.4 10.4M17.2 6.8 6.8 17.2" />
        </svg>
      </button>
    </div>
    <!-- 唯一的提示框实例：5 个触发源共用，同一时刻最多一个 -->
    <CardTip
      :visible="tipAnchor !== null"
      :anchor="tipAnchor"
      :text="tipText"
      :meta="tipMeta"
      :placement="tipPlacement"
      :align="tipAlign"
      :max-width="tipMaxWidth"
      @dismiss="closeTip"
    />
  </div>
</template>

<script setup lang="ts">
// 文库书卡片：封面（2:3）+ 底部磨砂玻璃书名标签 / 进度环 / 缺失徽章 / 三个操作按钮
// 卡壳由封面自己承担（无白色底座），倾斜仍由全局 .tilt-card 承载
// 书名标签同时是 CardTip 的锚点，提示框见 specs/图书卡片提示框苹果风美化设计方案-20261021.md §5.5
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Book } from '../../../shared/types'
import { t } from '../../i18n'
import { attachCardTilt, type CardTiltHandle } from '../../services/cardTilt'
import { progressPercentOf } from '../../services/bookProgress'
import { coverAccent, coverTint } from '../../services/coverTint'
import type { TipAlign, TipPlacement } from '../../services/cardTip'
import CardTip from '../ui/CardTip.vue'
import { useDisplayTitle } from '../../services/titleFilter'

// 书名统一走「作品名的通用过滤」（设置 → 软件更新 → 过滤规则）
const displayTitle = useDisplayTitle()

const props = defineProps<{ book: Book; /** 合集视图内 × 的语义变为移出合集 */ removeLabel?: string }>()
defineEmits<{ open: [bookId: number]; remove: [bookId: number]; rename: [bookId: number]; move: [bookId: number] }>()

/** 操作按钮文案：aria-label（读屏）与提示框文本共用，避免两处漂移；均在模板渲染时读取语言 */
const MOVE_LABEL = computed(() => t('library.book.move'))
const RENAME_LABEL = computed(() => t('library.book.rename'))
/** × 按钮语义：合集视图传入「移出合集」，主页缺省为「从文库移除」 */
const removeText = computed(() => props.removeLabel ?? t('library.book.remove'))

/** 进度口径与侧栏内页共用 bookProgress.progressPercentOf，避免两处漂移 */
const progressPercent = computed(() => progressPercentOf(props.book))

/** 进度圆环周长（r=15.5） */
const RING_CIRC = 2 * Math.PI * 15.5

// —— 悬停提示框：浮层 Teleport 到 body，避开卡片 3D 倾斜造成的文字重采样 ——
const tipAnchor = ref<HTMLElement | null>(null)
const tipText = ref('')
const tipMeta = ref('')
const tipPlacement = ref<TipPlacement>('below')
const tipAlign = ref<TipAlign>('center')
const tipMaxWidth = ref<number | undefined>()

/** 写入提示状态；同一时刻只允许一个浮层，直接整体覆盖 */
function openTip(
  anchor: HTMLElement,
  options: { text: string; meta?: string; placement: TipPlacement; align: TipAlign; maxWidth?: number }
) {
  tipAnchor.value = anchor
  tipText.value = options.text
  tipMeta.value = options.meta ?? ''
  tipPlacement.value = options.placement
  tipAlign.value = options.align
  tipMaxWidth.value = options.maxWidth
}

function closeTip() {
  tipAnchor.value = null
}

/** 操作按钮提示：向下展开；触屏无 hover 语义，鼠标点击不产生 focus-visible，两处都要过滤 */
function openActionTip(event: PointerEvent | FocusEvent, text: string, align: TipAlign) {
  if (event instanceof PointerEvent && event.pointerType === 'touch') return
  const el = event.currentTarget as HTMLElement
  if (event.type === 'focus' && !el.matches(':focus-visible')) return
  openTip(el, { text, placement: 'below', align })
}


// —— 封面吸色：书名玻璃的底色取自封面主色（压暗 + 中饱和），白字就总是读得清 ——
/** 00 的底是白纱，封面色只做一层薄色相：把吸色结果的透明度压到 45% */
function tintLayer(color: string): string {
  const m = color.match(/rgba?\(([^)]+)\)/i)
  if (!m) return color
  const parts = m[1].split(',').map((s) => Number(s.trim()))
  const [r, g, b, a = 1] = parts
  return `rgba(${r}, ${g}, ${b}, ${(a * 0.45).toFixed(3)})`
}

const tagTint = ref<string | undefined>(undefined)
/** 深色主题封面环境光主色（由同一份吸色结果派生，不额外解码） */
const coverAccentColor = ref<string | undefined>(undefined)
/**
 * 视口驱动吸色：只有进入视口（含 400px 预读）的卡才取色。
 * 原实现挂载即算，七百张卡 = 七百次解码 + canvas 回读同时挤占主线程，
 * 文库首屏要等好几秒；吸色只是装饰层，没看到的卡不值得付这个成本。
 */
const tintInView = ref(false)
watch(
  [() => props.book.coverUrl, tintInView],
  ([url, visible], _prev, onCleanup) => {
    if (!url || !visible) return
    let alive = true
    onCleanup(() => {
      alive = false
    })
    void coverTint(url).then((color) => {
      if (!alive || !color) return
      tagTint.value = tintLayer(color)
      coverAccentColor.value = coverAccent(color) ?? undefined
    })
  },
  { immediate: true }
)

// —— 3D 倾斜跟随：指针位置写 CSS 变量，减弱动效 / 触屏下 attach 返回空句柄 ——
const cardEl = ref<HTMLElement | null>(null)
let tilt: CardTiltHandle | null = null
let tintObserver: IntersectionObserver | null = null

/** 入场动画播完即永久关闭（.entered）：DOM 节点被移动会重播 CSS 动画，
 *  表现为加载期整卡连标题闪一下。只认根元素自己的 card-enter，子层动画不算 */
function onEnterAnimEnd(e: AnimationEvent): void {
  if (e.target !== cardEl.value || e.animationName !== 'card-enter') return
  cardEl.value?.classList.add('entered')
  cardEl.value?.removeEventListener('animationend', onEnterAnimEnd)
}

onMounted(() => {
  if (!cardEl.value) return
  tilt = attachCardTilt(cardEl.value)
  cardEl.value.addEventListener('animationend', onEnterAnimEnd)
  // 进入过一次就断开：色层算好后不再关心可见性（结果在 coverTint 缓存里，切页回来也不重算）
  tintObserver = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      tintObserver?.disconnect()
      tintObserver = null
      tintInView.value = true
    },
    { rootMargin: '400px' }
  )
  tintObserver.observe(cardEl.value)
})

onBeforeUnmount(() => {
  cardEl.value?.removeEventListener('animationend', onEnterAnimEnd)
  tintObserver?.disconnect()
  tintObserver = null
  tilt?.detach()
  tilt = null
})
</script>

<style scoped>
/* 卡壳让位给封面：透明、无边框、无内边距，阴影只挂在封面上 */
.book-card {
  position: relative;
  /* 宽高比放在卡片本体上：网格行高按 item 的比例算，比让子元素撑高稳 */
  aspect-ratio: 2 / 3;
  /* 不用 content-visibility：它会把屏外卡片的内容整体锁住，锁里的 loading="lazy"
     封面不再提前预取（实测预取距离从 ~1250px 缩到 ~600px），滚动到眼前才开始
     走 ireader:// 协议取图+解码，表现为「滑动时封面空白、字慢半拍才出来」。
     改为挂载时一次渲染全部内容，滚动期靠 lazy 预取 + 无合成层/无毛玻璃保流畅 */
  padding: 0;
  gap: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  border-radius: var(--card-radius);
}

/* 卡片本体透明，全局 .tilt-card 的 hover 阴影会画出一个矩形，这里关掉，只留封面自己的阴影 */
.book-card.tilt-card:is(:hover, .scroll-hold) {
  box-shadow: none;
}

.cover {
  position: relative;
  height: 100%;
  /* 尺寸容器：书名胶囊的 cqh（容器高百分比）与 @container 查询都以封面为准。
     封面高度由卡片 aspect-ratio 决定，size 约束不会改变它自身的高度 */
  container: cover / size;
  border-radius: var(--card-radius);
  overflow: hidden;
  background: var(--placeholder);
  box-shadow:
    0 9px 24px rgba(28, 28, 26, 0.18),
    0 2px 5px rgba(28, 28, 26, 0.1);
  transition: box-shadow 0.25s ease;
}

.book-card:is(:hover, .scroll-hold) .cover {
  box-shadow:
    0 20px 44px rgba(28, 28, 26, 0.26),
    0 4px 10px rgba(28, 28, 26, 0.12);
}

:root[data-theme='dark'] .cover {
  box-shadow:
    0 8px 22px rgba(0, 0, 0, 0.5),
    0 1px 3px rgba(0, 0, 0, 0.3);
}

:root[data-theme='dark'] .book-card:is(:hover, .scroll-hold) .cover {
  box-shadow:
    0 16px 38px rgba(0, 0, 0, 0.62),
    0 3px 8px rgba(0, 0, 0, 0.4);
}

.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 11px;
}

.cover-placeholder svg {
  color: var(--text-faint);
}

.badge-missing {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 3;
}

/* 卷号徽标：右上角，与左上角的缺失徽标错开 */
.badge-volume {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.6;
  color: #fff;
  /* 纯色半透明底：徽标只有几十像素，blur 带来的质感差异肉眼不可辨，
     但每个 backdrop-filter 都是一个独立的背景模糊面，几百张卡时是纯粹的浪费 */
  background: rgba(0, 0, 0, 0.55);
}

/* 警告图标取 iOS 深色系统黄，红色语义不再占用整块底色 */
.badge-missing svg {
  color: #ffd60a;
}

/* —— 书名：00 那颗拟态玻璃小胶囊（999 药丸、宽度随字、悬停长开）——
   三层照 00 的做法：① 白 30% 纱 + blur 吸背后画面 ② 封面色只留一层薄色相
   ③ 1px 白边 + 顶部内高光。宽度不再满宽，而是收紧到书名本身。 */
.tag-wrap {
  position: absolute;
  z-index: 5;
  left: 8px;
  right: 8px;
  bottom: 8px;
  display: flex;
}

.tag {
  display: flex;
  align-items: center;
  gap: 7px;
  /* 关键：收紧到内容宽度，长书名靠 max-width 兜住 */
  width: fit-content;
  min-width: 0;
  max-width: 100%;
  padding: 5px 10px;
  /* 收起态是正胶囊：14px 正好是收起高（5+5+2+15.525 ≈ 27.5）的一半，等价于 999px。
     不写 999px 是因为它到 20px 的过渡要等半径降到 h/2 以下才动（97.8% 的时间不动，
     最后 6ms 猛跳），展开会看到「长完了突然收角」 */
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.45);
  /* 收起态不开背景模糊：blur 只在悬停展开那一下开（见 .tag-wrap:hover .tag）。
     静止可读性由白纱 + 吸色层 + 文字投影承担，白纱比原先略厚一档补上没有 blur 的对比度 */
  background-color: rgba(255, 255, 255, 0.36);
  /* 上层：00 的白纱高光；下层：封面底部那条带的色相（α 已由 JS 压到 45%） */
  background-image:
    linear-gradient(180deg, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0.02) 62%),
    linear-gradient(var(--tag-bg, transparent), var(--tag-bg, transparent));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.45),
    0 4px 14px rgba(0, 0, 0, 0.14);
  max-height: 2.7em;
  overflow: hidden;
  /* 只允许「高度 / 圆角 / 底色 / 模糊」参与过渡：任何 transform / scale / 位移都会产生形变感。
     圆角必须一起过渡，否则展开那一瞬会从胶囊直接跳成圆角矩形 */
  transition:
    max-height 0.24s cubic-bezier(0.22, 0.8, 0.24, 1),
    border-radius 0.24s cubic-bezier(0.22, 0.8, 0.24, 1),
    background-color 0.24s cubic-bezier(0.22, 0.8, 0.24, 1),
    -webkit-backdrop-filter 0.24s cubic-bezier(0.22, 0.8, 0.24, 1),
    backdrop-filter 0.24s cubic-bezier(0.22, 0.8, 0.24, 1);
  /* 收起方向延时 200ms：指针离开后先等 200ms 再收缩，220ms 内重返即取消收起 */
  transition-delay: 200ms;
}

/* 悬停长开：只在封面下半部向上生长。
   向上空间上限 = 封面高 40% - 底距 8px，保证胶囊顶边 y ≥ 0.6H（封面顶部 60% 不被遮挡）。
   圆角必须从 999px 收到 20px：999px 在四行高度下会被压成半径 ≈42px 的半圆，
   首行与末行左右各被圆弧吃掉约 10px，字就缺角了。20px + 10px 内边距余量 3px，四角都不切。
   底色与收起态完全一致（不改 background-color / background-image），只把模糊提到 18px */
.tag-wrap:hover .tag,
.scroll-hold .tag-wrap .tag {
  max-height: calc(40cqh - 8px);
  align-items: flex-start;
  border-radius: 20px;
  -webkit-backdrop-filter: blur(18px) saturate(170%);
  backdrop-filter: blur(18px) saturate(170%);
  /* 展开方向零延时：重返即立刻长开 */
  transition-delay: 0ms;
}

.tag-name {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: 0.01em;
  color: #fff;
  text-shadow:
    0 1px 2px rgba(0, 0, 0, 0.32),
    0 0 10px rgba(0, 0, 0, 0.2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  /* 字号与行高随展开一起过渡（与胶囊同一时序），避免「框已长大、字还没跟上」的错拍 */
  transition:
    font-size 0.24s cubic-bezier(0.22, 0.8, 0.24, 1),
    line-height 0.24s cubic-bezier(0.22, 0.8, 0.24, 1);
  transition-delay: 200ms;
}

/* 展开态文字：提一档字号、放开行高、最多 4 行（窄卡 3 行），末尾自动省略号 */
.tag-wrap:hover .tag-name,
.scroll-hold .tag-wrap .tag-name {
  font-size: 12.5px;
  line-height: 1.45;
  white-space: normal;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  transition-delay: 0ms;
}

@container cover (max-width: 159px) {
  .tag-wrap:hover .tag-name,
  .scroll-hold .tag-wrap .tag-name {
    -webkit-line-clamp: 3;
  }
}

/* —— 阅读进度圆环（封面右上角悬浮）—— */
.progress-ring {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  box-sizing: border-box;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  /* 纯色底替代毛玻璃：36px 的圆环上 blur 不可辨，却要为每张卡多付一个背景模糊面 */
  background: rgba(0, 0, 0, 0.46);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.18s ease;
}

.progress-ring svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  /* 从 12 点方向顺时针起始 */
  transform: rotate(-90deg);
}

.ring-bg {
  fill: none;
  stroke: rgba(255, 255, 255, 0.24);
  stroke-width: 3;
}

.ring-fill {
  fill: none;
  stroke: var(--brand);
  stroke-width: 3;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.3s ease;
}

.ring-text {
  position: relative;
  color: #fff;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
}

.ring-text i {
  font-style: normal;
  font-size: 8px;
}

/* hover 时圆环让位给右上角的操作按钮 */
.book-card:is(:hover, .scroll-hold) .progress-ring {
  opacity: 0;
}

/* —— 操作按钮组：封面右上角内缩 8px，毛玻璃圆钮逐个错峰淡入 —— */
.card-actions {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 4;
  display: flex;
  gap: 6px;
}

.action-btn {
  /* 覆盖全局 button 的尺寸 / 边框 / 底色，视觉尺寸 26px 含 1px 描边 */
  box-sizing: border-box;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.22);
  /* 纯色底替代毛玻璃：按钮 opacity:0 时模糊面照样参与合成，等于为看不见的东西付全价 */
  background-color: rgba(0, 0, 0, 0.55);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
  /* 隐藏态：略上移待淡入；pointer-events 关掉，避免截获封面点击 */
  opacity: 0;
  transform: translateY(-4px);
  pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.22, 0.8, 0.24, 1),
    background-color 0.15s ease, border-color 0.15s ease;
}

/* 第 2、3 个按钮依次延后 20ms，形成轻微错峰 */
.card-actions .action-btn:nth-child(2) {
  transition-delay: 20ms;
}

.card-actions .action-btn:nth-child(3) {
  transition-delay: 40ms;
}

/* hover 或键盘聚焦到按钮时显示（display 常驻才能保留焦点可达性） */
.book-card:is(:hover, .scroll-hold) .action-btn,
.book-card:focus-within .action-btn {
  opacity: 1;
  transform: none;
  pointer-events: auto;
}

/* 悬停规则必须带 :not(:disabled)，否则会被全局 button:hover 的 --surface-2 底刷掉 */
.action-btn:hover:not(:disabled) {
  background-color: rgba(0, 0, 0, 0.62);
  border-color: rgba(255, 255, 255, 0.42);
}

/* 移除 / 移出合集属破坏性操作：悬停转危险色 */
.action-btn.remove-btn:hover:not(:disabled) {
  background-color: var(--danger);
  border-color: transparent;
}

.action-btn:active:not(:disabled) {
  transform: scale(0.94);
}

/* 深色：封面书名胶囊改为深色玻璃，白字仍靠高光/投影保持可读，不再出现白胶囊刺眼 */
:root[data-theme='dark'] .tag {
  border-color: rgba(255, 255, 255, 0.16);
  background-color: rgba(15, 16, 20, 0.68);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 4px 14px rgba(0, 0, 0, 0.45);
}


/* 深色主题：封面即卡片——压暗亮部、底部暗角融入黑底、外圈一圈取自主色的彩色光晕（五彩斑斓的黑） */
.cover-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: inherit;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.3s ease;
  background:
    linear-gradient(180deg, rgba(8, 9, 12, 0.06) 0%, rgba(8, 9, 12, 0) 36%, rgba(8, 9, 12, 0.34) 78%, rgba(8, 9, 12, 0.62) 100%),
    linear-gradient(90deg, rgba(8, 9, 12, 0.2), rgba(8, 9, 12, 0) 16%, rgba(8, 9, 12, 0) 84%, rgba(8, 9, 12, 0.2));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.05);
}

:root[data-theme='dark'] .book-card {
  --cover-accent: rgba(122, 142, 196, 0.38);
}

:root[data-theme='dark'] .cover-scrim {
  opacity: 1;
}

:root[data-theme='dark'] .cover img {
  filter: brightness(0.86) saturate(0.96);
  transition: filter 0.28s ease;
}

:root[data-theme='dark'] .book-card:is(:hover, .scroll-hold) .cover img {
  filter: brightness(1.02) saturate(1.04);
}

:root[data-theme='dark'] .cover-glare {
  z-index: 2;
}

:root[data-theme='dark'] .cover {
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.06),
    0 10px 26px -10px var(--cover-accent),
    0 10px 24px rgba(0, 0, 0, 0.5);
}

:root[data-theme='dark'] .book-card:is(:hover, .scroll-hold) .cover {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--cover-accent) 58%, transparent),
    0 18px 42px -12px var(--cover-accent),
    0 16px 38px rgba(0, 0, 0, 0.58);
}
</style>
