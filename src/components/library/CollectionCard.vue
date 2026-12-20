<template>
  <div
    ref="cardEl"
    class="collection-card tilt-card"
    :style="coverAccentColor ? { '--cover-accent': coverAccentColor } : undefined"
    @click="$emit('open', collection.id)"
  >
    <!-- 合集 = 三本对角错叠：前排满幅（与单本同尺寸），后两本往左上探进 gap -->
    <div class="stack" :class="{ 'is-empty': !bookCount, swapping }" :data-layers="visibleLayers">
      <template v-if="bookCount">
        <span v-for="i in visibleLayers" :key="i" class="layer" :class="'l' + (i - 1)">
          <img
            v-if="layerBooks[i - 1]?.coverUrl"
            :src="layerBooks[i - 1]?.coverUrl ?? undefined"
            alt=""
            crossorigin="anonymous"
            loading="lazy"
            decoding="async"
          />
          <span v-else class="layer-ph" />
          <span class="cover-scrim" aria-hidden="true" />
        </span>
      </template>

      <!-- 空合集：折角书页占位 -->
      <div v-else class="cover-placeholder">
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
        <span>{{ t('library.collection.emptyCover') }}</span>
      </div>

      <!-- 跟随指针的封面高光：纯装饰层，不参与命中 -->
      <div class="cover-glare" aria-hidden="true" />

      <!-- 左上叠层热区：鼠标移上去就把下一本换到前排（带过渡动画） -->
      <button
        v-if="bookCount > 1"
        class="stack-nav"
        type="button"
        :aria-label="t('library.collection.next')"
        @pointerenter="cycleFront"
        @click.stop="cycleFront"
      />

      <!-- 书名 + 本数：低饱和毛玻璃小卡片；悬停时整块向上延伸，完整显示作品名 -->
      <div class="tag-wrap">
        <div class="tag" :style="tagTint ? { '--tag-bg': tagTint } : undefined">
          <span class="tag-name">{{ displayTitle(collection.title) }}</span>
          <span class="tag-num">{{ tp('common.bookCount', bookCount) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 文库合集卡片：D 对角错叠 + 玻璃书名标签
// 前排满幅 = 单本尺寸；后两本往左上探进网格 gap，露出的是封面自身而非黑缝
// 前排 = 集内名称升序第一本；后两本依次后排，集内不足三本时循环取图
// 倾斜由全局 .tilt-card 承载，书名提示走 CardTip 浮层
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Book, Collection } from '../../../shared/types'
import { appLocale, t, tp } from '../../i18n'
import { compareTitles } from '../../services/libraryList'
import { coverAccent, coverTint } from '../../services/coverTint'
import { attachCardTilt, type CardTiltHandle } from '../../services/cardTilt'
import { useDisplayTitle } from '../../services/titleFilter'

// 书名统一走「作品名的通用过滤」（设置 → 软件更新 → 过滤规则）
const displayTitle = useDisplayTitle()

const props = defineProps<{ collection: Collection; books: Book[] }>()
defineEmits<{ open: [collectionId: number] }>()

const bookCount = computed(() => props.books.length)

/** 后排 → 前排的封面：滚轮式轮转，前排 = 当前焦点那本
 *  两本时：前排 b1 / 中间 b2 / 最后 b1；三本及以上：b1 / b2 / b3，点左侧热区依次轮换 */
const sortedBooks = computed<Book[]>(() =>
  [...props.books].sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
)
/** 实际渲染几本：1 本≈单本卡、2 本两层、3 本及以上三层。
 *  绝不循环补位——同一部漫画的不同卷封面几乎一样，补出来就是三张重复图 */
const visibleLayers = computed(() => Math.min(sortedBooks.value.length, 3))
const frontIndex = ref(0)
const layerBooks = computed<Book[]>(() => {
  const list = sortedBooks.value
  const n = list.length
  if (!n) return []
  const i = frontIndex.value % n
  const count = Math.min(n, 3)
  const out: Book[] = []
  for (let k = count - 1; k >= 0; k--) out.push(list[(i + k) % n])
  return out
})

/** 左侧叠层热区：鼠标移上去把下一本换到前排，带一次过渡动画 */
const swapping = ref(false)
let swapTimer: ReturnType<typeof setTimeout> | null = null

function cycleFront() {
  const n = sortedBooks.value.length
  if (n < 2 || swapping.value) return
  swapping.value = true
  frontIndex.value = (frontIndex.value + 1) % n
  if (swapTimer) clearTimeout(swapTimer)
  swapTimer = setTimeout(() => (swapping.value = false), 360)
}


// —— 封面吸色：用前排封面的主色当玻璃底色；换封面时跟着换 ——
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
/** 视口驱动吸色：与书卡同一策略，没进入视口的合集卡不付解码成本（作者自动合集可能上百个） */
const tintInView = ref(false)
watch(
  // 前排 = 数组最后一项；三本时是 [2]、两本时是 [1]，写死 [2] 会让两本合集吸不到色
  [() => layerBooks.value[layerBooks.value.length - 1]?.coverUrl, tintInView],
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

// —— 3D 倾斜跟随：与书卡片同一套接线，减弱动效 / 触屏下 attach 返回空句柄 ——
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
  cardEl.value.addEventListener('animationend', onEnterAnimEnd)
  // 叠层卡比纯封面多一层纵深，倾角 8°（书卡默认 6°）
  // 合集卡面积大、位移慢：8° 倾角配 0.26 阻尼，才有「厚纸板被推动」的重量感
  // （小书卡不加阻尼——面积小，加了只会显得迟钝）
  tilt = attachCardTilt(cardEl.value, { maxDeg: 8, damping: 0.26 })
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
  if (swapTimer) clearTimeout(swapTimer)
})
</script>

<style scoped>
/* 卡壳让位给封面叠层：透明、无边框、无内边距 */
.collection-card {
  position: relative;
  aspect-ratio: 2 / 3;
  padding: 0;
  gap: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  border-radius: var(--card-radius);
  --card-perspective: 760px;
}

/* 卡片本体透明，全局 .tilt-card 的 hover 阴影会画出一个矩形，这里关掉 */
.collection-card.tilt-card:is(:hover, .scroll-hold) {
  box-shadow: none;
}

/* D 对角错叠：前排满幅（和单本封面完全一样大），后两本往左上探进 gap。
   卡片不裁切，阴影挂在每层封面上，探出去的边自己带厚度 */
.stack {
  position: relative;
  height: 100%;
  /* 尺寸容器：书名胶囊的 cqh（容器高百分比）与 @container 查询都以叠层为准。
     高度由卡片 aspect-ratio 经 height:100% 决定，size 约束不改变它自身高度 */
  container: cover / size;
  border-radius: var(--card-radius);
}

/* 每层都是满幅 100%×100%：前排和单本同尺寸，后排靠 transform 探出 */
.layer {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--card-radius);
  overflow: hidden;
  background: var(--placeholder);
  box-shadow:
    0 6px 16px rgba(18, 18, 20, 0.3),
    0 1px 2px rgba(18, 18, 20, 0.2);
  transition: transform 0.38s cubic-bezier(0.22, 0.8, 0.24, 1);
  /* 这里原来常驻 will-change: transform —— 58 个合集 × 3 层 = 174 个合成层一直占显存
     （每层 480×738 约 2.2MB，合计 380MB+）。有层的合集卡滚动时由 compositor 直接平移，
     没层的单本卡每帧都要主线程重新栅格化，两者步调不一致：视觉上「合集跟着走、
     后面的单本整体往下掉」。只在 hover 掀层时才提层（见下方 .stack:hover .layer） */
}

/* 露出的边：一道柔和纸白渐变，圆角处不堆白三角、不加黑描边 */
.layer::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  border-radius: inherit;
  pointer-events: none;
  background:
    linear-gradient(100deg, rgba(255, 255, 255, 0.42), rgba(255, 255, 255, 0) 12%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.24), rgba(255, 255, 255, 0) 10%);
}

/* 后排压暗：原来用 filter: brightness()/saturate()，而 filter 会强制把这一层提升为
   合成层并且逐帧做颜色采样 —— 174 个层一起采样，集显扛不住。换成一层纯色遮罩，
   肉眼等价，普通绘制，不建层、不采样 */
.layer::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: inherit;
  pointer-events: none;
  background: transparent;
}

.layer img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.layer-ph {
  display: block;
  width: 100%;
  height: 100%;
  background: var(--placeholder);
}

/* 前排（最后渲染那张）贴右下、满幅，就是一张完整的单本封面 */
.l2 { z-index: 3; }
.stack[data-layers='2'] .l1 { z-index: 3; }
.stack[data-layers='1'] .l0 { z-index: 3; }

/* 三本（实验室 D 的满幅等价版）：后排 -12px、中间 -6px、前排 0，两级对角阶梯。
   探出量取 12px 而不是 17px：网格间距是 32px，32-12=20px 的可见背景缝足以把
   相邻合集分开，而封面尺寸、行内左右对齐完全不受影响（transform 不占布局） */
.stack[data-layers='3'] .l1 {
  transform: translate(-6px, -6px);
  z-index: 2;
}

.stack[data-layers='3'] .l0 {
  transform: translate(-12px, -12px);
  z-index: 1;
}

/* 两本 = 三本去掉中间那一层：后排仍退到最远的 -12px，前排贴右下、满幅不缩。
   错位幅度与三本最外层完全一致，所以看起来仍是「一叠三本」的层次，不会只往上顶一点 */
.stack[data-layers='2'] .l0 {
  transform: translate(-12px, -12px);
  z-index: 2;
}

/* 后排压暗（替代原来的 filter: brightness/saturate），数值按亮度换算：
   brightness(0.88) ≈ 叠 12% 黑，0.80 ≈ 20%，0.72 ≈ 28%，0.84 ≈ 16% */
.stack[data-layers='3'] .l1::after { background: rgba(18, 16, 20, 0.12); }
.stack[data-layers='3'] .l0::after { background: rgba(18, 16, 20, 0.2); }
.stack[data-layers='2'] .l0::after { background: rgba(18, 16, 20, 0.2); }

/* 掀层会跑 0.38s 的 transform 过渡：只在悬停这一张卡时临时提层，
   静止和滚动时全网格零合成层，合集卡与单本卡走同一条渲染路径 */
.stack:hover .layer,
.scroll-hold .layer {
  will-change: transform;
}

/* 悬停：后排再往外 3px，像用手指把一叠掀开（掀开量比常态小的原因：
   常态只露出 12px，再掀 3px 刚好在 20px 的缝里活动，不会压到隔壁合集） */
.stack[data-layers='2']:hover .l0,
.scroll-hold .stack[data-layers='2'] .l0 { transform: translate(-15px, -15px); }
.stack[data-layers='3']:hover .l1,
.scroll-hold .stack[data-layers='3'] .l1 { transform: translate(-9px, -9px); }
.stack[data-layers='3']:hover .l0,
.scroll-hold .stack[data-layers='3'] .l0 { transform: translate(-15px, -15px); }

:root[data-theme='dark'] .layer {
  box-shadow:
    0 8px 22px rgba(0, 0, 0, 0.5),
    0 1px 3px rgba(0, 0, 0, 0.3);
}

:root[data-theme='dark'] .stack[data-layers='2'] .l0::after { background: rgba(0, 0, 0, 0.28); }

:root[data-theme='dark'] .stack[data-layers='3'] .l0::after { background: rgba(0, 0, 0, 0.28); }

:root[data-theme='dark'] .stack[data-layers='3'] .l1::after { background: rgba(0, 0, 0, 0.16); }

/* 换封面时：前排（三本=l2 / 两本=l1）从左侧推入淡入，后排只淡一下，不再硬切 */
.stack.swapping[data-layers='3'] .l2,
.stack.swapping[data-layers='2'] .l1 {
  animation: coverIn 0.34s cubic-bezier(0.22, 0.8, 0.24, 1);
}

.stack.swapping[data-layers='3'] .l0,
.stack.swapping[data-layers='3'] .l1,
.stack.swapping[data-layers='2'] .l0 {
  animation: layerFade 0.34s ease;
}

@keyframes coverIn {
  from {
    opacity: 0.35;
    transform: translate(-5px, -5px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes layerFade {
  from {
    opacity: 0.5;
  }
  to {
    opacity: 1;
  }
}

/* 空合集：占满整卡的中点提示 */
.stack.is-empty {
  background: var(--placeholder);
  border: 1px solid var(--border);
  border-radius: var(--card-radius);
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

/* 左上叠层热区：盖住探出的两条边，移上去就换下一本。
   -12px / calc(100% + 12px) 必须与上面 .l0 的 translate(-12px,-12px) 对齐，
   否则热区会偏出封面一格，点不到探出来的那条边 */
.stack-nav {
  position: absolute;
  z-index: 4;
  left: -12px;
  top: -12px;
  width: 22px;
  height: calc(100% + 12px);
  padding: 0;
  border: 0;
  border-radius: var(--card-radius) 0 0 var(--card-radius);
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.stack-nav::before {
  content: '';
  position: absolute;
  left: 12px;
  top: 0;
  width: 140px;
  max-width: calc(100vw - 40px);
  height: 20px;
}

.stack-nav:hover {
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0));
}

.stack-nav:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

/* —— 书名：00 那颗拟态玻璃小胶囊（999 药丸、宽度随字、悬停长开）——
   三层照 00 的做法：① 白 30% 纱 + blur 吸背后画面 ② 封面色只留一层薄色相
   ③ 1px 白边 + 顶部内高光。宽度不再满宽，而是收紧到书名本身。 */
/* 胶囊离封面三个边各 12px：比原来的 8px 多留一圈呼吸位，
   原因是合集卡下沿还压着后排探出的封面边，8px 时胶囊看着贴死封边 */
.tag-wrap {
  position: absolute;
  z-index: 5;
  left: 12px;
  right: 12px;
  bottom: 12px;
  display: flex;
  /* 合集从右边起：胶囊贴住右下角，向左随字收 */
  justify-content: flex-end;
}

.tag {
  display: flex;
  align-items: center;
  /* 内边距与内部 gap 同步放大 1px：胶囊变宽变高，但圆角/悬停长开/过渡全部不变 */
  gap: 8px;
  /* 关键：收紧到内容宽度，长书名靠 max-width 兜住 */
  width: fit-content;
  min-width: 0;
  max-width: 100%;
  padding: 6px 11px;
  /* 收起态是正胶囊：15px 正好是收起高（6+6+2+15.525 ≈ 29.5）的一半，等价于 999px。
     不写 999px 是因为它到 20px 的过渡要等半径降到 h/2 以下才动（97.8% 的时间不动，
     最后 6ms 猛跳），展开会看到「长完了突然收角」 */
  border-radius: 15px;
  border: 1px solid rgba(255, 255, 255, 0.45);
  /* 与书卡同一策略：收起态不开背景模糊（白纱略厚一档补对比度），悬停展开才开 blur */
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
   合集卡底距是 12px，故上限为 40cqh - 12px（顶边仍 ≥ 0.6H）。
   圆角必须从 999px 收到 20px：999px 在四行高度下会被压成半径 ≈42px 的半圆，
   首行与末行左右各被圆弧吃掉约 10px，字就缺角了。20px + 11px 内边距余量够，四角都不切。
   底色与收起态完全一致（不改 background-color / background-image），只把模糊提到 18px */
.tag-wrap:hover .tag,
.scroll-hold .tag-wrap .tag {
  max-height: calc(40cqh - 12px);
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

.tag-num {
  flex: none;
  font-size: 10.5px;
  line-height: 1.35;
  color: rgba(255, 255, 255, 0.85);
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
}

/* 封面高光在叠层之上、标签之下 */
.stack :deep(.cover-glare) {
  z-index: 3;
  border-radius: var(--card-radius);
}

/* 深色：叠层纸白高光收弱、左上热区改白透明、书名胶囊改深色玻璃 */
:root[data-theme='dark'] .layer::before {
  background:
    linear-gradient(100deg, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0) 12%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0) 10%);
}

:root[data-theme='dark'] .stack-nav:hover {
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0));
}

:root[data-theme='dark'] .tag {
  border-color: rgba(255, 255, 255, 0.16);
  background-color: rgba(15, 16, 20, 0.68);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 4px 14px rgba(0, 0, 0, 0.45);
}


/* 深色主题：叠层封面压暗、底部暗角与彩色环境光（取当前封面主色）；前后排一起融进黑底 */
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

:root[data-theme='dark'] .collection-card {
  --cover-accent: rgba(122, 142, 196, 0.38);
}

:root[data-theme='dark'] .cover-scrim {
  opacity: 1;
}

:root[data-theme='dark'] .layer img {
  filter: brightness(0.86) saturate(0.96);
  transition: filter 0.28s ease;
}

:root[data-theme='dark'] .collection-card:is(:hover, .scroll-hold) .layer img {
  filter: brightness(1.0) saturate(1.03);
}

:root[data-theme='dark'] .layer {
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.06),
    0 10px 26px -10px var(--cover-accent),
    0 8px 22px rgba(0, 0, 0, 0.5),
    0 1px 3px rgba(0, 0, 0, 0.3);
}

:root[data-theme='dark'] .collection-card:is(:hover, .scroll-hold) .layer {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--cover-accent) 58%, transparent),
    0 18px 42px -12px var(--cover-accent),
    0 14px 34px rgba(0, 0, 0, 0.56);
}
</style>
