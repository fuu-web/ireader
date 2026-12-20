// 文库卡片 3D 倾斜跟随：指针位置 → 倾角 / 高光中心 / 归一化偏移（纯函数）+ 指针生命周期接线（DOM）
// 归一化偏移供视差层使用，见 specs/20261105-合集卡片视差深度美化设计方案.md §4.1
// 对应设计文档 specs/图书卡片交互与图标苹果风美化设计方案-20261021.md §4

export interface CardTiltRect {
  /** 卡片矩形左边界（视口坐标） */
  left: number
  /** 卡片矩形上边界（视口坐标） */
  top: number
  width: number
  height: number
}

export interface CardTiltInput extends CardTiltRect {
  /** 指针视口坐标 */
  clientX: number
  clientY: number
}

export interface CardTilt {
  /** 绕 X 轴旋转角（deg）：指针在卡片上半部为正（卡片上仰） */
  rotateX: number
  /** 绕 Y 轴旋转角（deg）：指针在卡片右半部为正（右侧后仰） */
  rotateY: number
  /** 高光中心横坐标（百分比 0~100） */
  glareX: number
  /** 高光中心纵坐标（百分比 0~100） */
  glareY: number
  /** 指针相对卡片中心的归一化横向偏移（-1~1，右为正）；供视差层换算 px 位移 */
  offsetX: number
  /** 指针相对卡片中心的归一化纵向偏移（-1~1，下为正）；供视差层换算 px 位移 */
  offsetY: number
  /** 指针是否仍在卡片矩形内（越界坐标会被钳制到边缘） */
  inside: boolean
}

export interface CardTiltOptions {
  /** 最大倾角（deg），默认 6 */
  maxDeg?: number
  /**
   * 阻尼系数（0~1，默认 0 = 直连指针）。
   * 直连跟手最准但「轻」；给大卡（合集卡那种面积）加 0.2~0.3 的阻尼会更有实体感。
   * 小卡片不要加：面积小、位移少，加了只会显得迟钝。
   */
  damping?: number
}

export interface CardTiltHandle {
  /** 移除全部监听并取消未执行的 rAF（幂等） */
  detach(): void
}

/** 默认最大倾角：6° 在 160×230 的卡片上边缘位移约 12px，再大标题会明显发虚 */
const DEFAULT_MAX_DEG = 6

/**
 * 全局滚动版本号：滚动会让 getBoundingClientRect 的 left/top 过期，
 * 而 offsetWidth/offsetHeight 不会变，旧实现因此拿旧基准算倾角（指针在左半边、卡片朝右倾）。
 * 用一个全局监听 + 版本号，避免每张卡各挂一个 scroll 监听。
 */
let scrollVersion = 0
let scrollBound = false

function bindScrollWatcher(): void {
  if (scrollBound) return
  window.addEventListener('scroll', () => (scrollVersion += 1), { passive: true, capture: true })
  scrollBound = true
}

/**
 * 窗口失焦回调共享表：每张卡各挂一个 window blur 监听会随卡片数线性增长，
 * 而这类回调的语义本来就是全局的。
 */
const blurHandlers = new Set<() => void>()
let blurBound = false

function fireBlur(): void {
  // 复制后再遍历：回调里可能触发 detach 改动集合
  for (const handler of [...blurHandlers]) handler()
}

function registerBlur(handler: () => void): void {
  blurHandlers.add(handler)
  if (blurBound) return
  window.addEventListener('blur', fireBlur)
  blurBound = true
}

function unregisterBlur(handler: () => void): void {
  blurHandlers.delete(handler)
  if (blurHandlers.size > 0 || !blurBound) return
  window.removeEventListener('blur', fireBlur)
  blurBound = false
}

/** 把比例收敛到 0~1 */
function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * 指针位置 → 倾角与高光中心。
 * 角度是位置的线性函数，平滑交给 CSS transition（跟手 80ms），算法层不再引入滞后。
 * @param input 卡片矩形与指针视口坐标
 * @param maxDeg 最大倾角（deg），默认 6
 */
export function computeCardTilt(input: CardTiltInput, maxDeg = DEFAULT_MAX_DEG): CardTilt {
  const { left, top, width, height, clientX, clientY } = input
  // 隐藏 / 尚未布局的卡片：不倾斜，高光居中
  if (width <= 0 || height <= 0) {
    return { rotateX: 0, rotateY: 0, glareX: 50, glareY: 50, offsetX: 0, offsetY: 0, inside: false }
  }
  const rawX = (clientX - left) / width
  const rawY = (clientY - top) / height
  const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1
  const ratioX = clamp01(rawX)
  const ratioY = clamp01(rawY)
  // 归一化偏移是倾角与视差的共同源头：rotateY = offsetX * maxDeg、rotateX = -offsetY * maxDeg
  const offsetX = ratioX * 2 - 1
  const offsetY = ratioY * 2 - 1
  return {
    rotateY: offsetX * maxDeg,
    // 指针在上半部应上仰，故 Y 轴反向映射；写成 `0 -` 而非取负，
    // 是为避免正中位置算出 -0（Object.is(-0, 0) 为 false，会污染数值断言）
    rotateX: 0 - offsetY * maxDeg,
    glareX: ratioX * 100,
    glareY: ratioY * 100,
    offsetX,
    offsetY,
    inside,
  }
}

/** 判定当前环境是否启用倾斜：减弱动效或粗指针（触屏）设备不启用 */
function shouldEnableTilt(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  // 与 StatCard / ReaderView / SelectMenu 一致：挂载时判定一次，不监听媒体变化
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

/**
 * 给卡片挂载 3D 倾斜跟随（写 CSS 变量，不触碰 Vue 响应式状态）。
 * 减弱动效 / 触屏环境下返回空句柄，卡片只保留阴影过渡。
 * @param el 卡片根元素（需同时带 .tilt-card 类以消费变量）
 * @param options 最大倾角等参数
 */
export function attachCardTilt(el: HTMLElement, options: CardTiltOptions = {}): CardTiltHandle {
  const maxDeg = options.maxDeg ?? DEFAULT_MAX_DEG
  const damping = clamp01(options.damping ?? 0)
  const noop: CardTiltHandle = { detach: () => undefined }
  if (!shouldEnableTilt()) return noop

  let rect: CardTiltRect = { left: 0, top: 0, width: 0, height: 0 }
  // 布局尺寸（offsetWidth / offsetHeight）不受 transform 影响，用作「布局是否变化」的判据
  let layoutWidth = 0
  let layoutHeight = 0
  let pointerX = 0
  let pointerY = 0
  let frame = 0
  /** 上次读取的滚动版本：与全局版本不一致说明卡片在视口里的位置变了，基准必须重测 */
  let seenScrollVersion = -1
  /** 指针速度调制：快速划过时压低倾角，避免「被扇一下」的观感 */
  let lastPointerX = 0
  let lastPointerY = 0
  let lastPointerAt = 0
  /** 阻尼状态（damping > 0 时逐帧逼近目标角度） */
  let dampedX = 0
  let dampedY = 0

  bindScrollWatcher()

  /** 重测基准矩形：rotate 会改变 getBoundingClientRect 的 left/top，故只在布局或滚动变化时调用 */
  function remeasure(): void {
    const box = el.getBoundingClientRect()
    rect = { left: box.left, top: box.top, width: box.width, height: box.height }
    layoutWidth = el.offsetWidth
    layoutHeight = el.offsetHeight
    seenScrollVersion = scrollVersion
  }

  /**
   * 速度衰减：慢速探索时给满倾角，快速划过时压到 40%。
   * 按 px/ms 线性插值，0.3 以下视为慢速，1.5 以上视为快速。
   */
  function speedAttenuation(now: number, x: number, y: number): number {
    if (lastPointerAt === 0) {
      lastPointerX = x
      lastPointerY = y
      lastPointerAt = now
      return 1
    }
    const dt = Math.max(8, now - lastPointerAt)
    const distance = Math.hypot(x - lastPointerX, y - lastPointerY)
    lastPointerX = x
    lastPointerY = y
    lastPointerAt = now
    const speed = distance / dt
    return Math.min(1, Math.max(0.4, 1 - (speed - 0.3) / 2))
  }

  function writeFrame(rotateX: number, rotateY: number, glareX: number, glareY: number, ox: number, oy: number): void {
    el.style.setProperty('--tilt-x', `${rotateX.toFixed(2)}deg`)
    el.style.setProperty('--tilt-y', `${rotateY.toFixed(2)}deg`)
    el.style.setProperty('--glare-x', `${glareX.toFixed(1)}%`)
    el.style.setProperty('--glare-y', `${glareY.toFixed(1)}%`)
    // 无量纲偏移：视差层在 CSS 侧各自乘 px 系数（合集卡封面媒体 / 纸页缘消费）
    el.style.setProperty('--par-x', ox.toFixed(3))
    el.style.setProperty('--par-y', oy.toFixed(3))
  }

  /** 写入一帧倾斜：只在指针仍在卡片内时写，越界帧交给 pointerleave 复位 */
  function applyFrame(): void {
    frame = 0
    const scale = speedAttenuation(performance.now(), pointerX, pointerY)
    const tilt = computeCardTilt({ ...rect, clientX: pointerX, clientY: pointerY }, maxDeg * scale)
    if (!tilt.inside) return

    if (damping <= 0) {
      dampedX = tilt.rotateX
      dampedY = tilt.rotateY
      writeFrame(tilt.rotateX, tilt.rotateY, tilt.glareX, tilt.glareY, tilt.offsetX, tilt.offsetY)
      return
    }

    // 阻尼：逐帧逼近目标角，收敛后停帧（不收敛就继续，否则会停在半路）
    dampedX += (tilt.rotateX - dampedX) * damping
    dampedY += (tilt.rotateY - dampedY) * damping
    const settled = Math.abs(tilt.rotateX - dampedX) < 0.05 && Math.abs(tilt.rotateY - dampedY) < 0.05
    if (settled) {
      dampedX = tilt.rotateX
      dampedY = tilt.rotateY
    }
    writeFrame(dampedX, dampedY, tilt.glareX, tilt.glareY, tilt.offsetX, tilt.offsetY)
    if (!settled && !frame) frame = requestAnimationFrame(applyFrame)
  }

  /** 复位：取消未执行的帧，移除内联变量让样式表默认值（0deg / 50%）接管，由 CSS 缓出回正 */
  function reset(): void {
    if (frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
    dampedX = 0
    dampedY = 0
    lastPointerAt = 0
    el.classList.remove('is-tilting')
    el.style.removeProperty('--tilt-x')
    el.style.removeProperty('--tilt-y')
    el.style.removeProperty('--glare-x')
    el.style.removeProperty('--glare-y')
    el.style.removeProperty('--par-x')
    el.style.removeProperty('--par-y')
  }

  function onEnter(event: PointerEvent): void {
    // 触屏没有 hover 语义，直接忽略
    if (event.pointerType === 'touch') return
    remeasure()
    el.classList.add('is-tilting')
    // 进入即按当前指针位置算一帧，避免「进入后不动」时卡片不自正
    pointerX = event.clientX
    pointerY = event.clientY
    lastPointerAt = 0
    if (!frame) frame = requestAnimationFrame(applyFrame)
  }

  function onMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    pointerX = event.clientX
    pointerY = event.clientY
    // 滚动过、或布局尺寸变化 → 基准矩形已过期。
    // 逐帧重测会读到自身 rotate 后的矩形形成自激抖动，所以只在必要时测
    if (seenScrollVersion !== scrollVersion || el.offsetWidth !== layoutWidth || el.offsetHeight !== layoutHeight) {
      remeasure()
    }
    if (!frame) frame = requestAnimationFrame(applyFrame)
  }

  el.addEventListener('pointerenter', onEnter)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerleave', reset)
  el.addEventListener('pointercancel', reset)
  // 切走应用时复位，避免回到窗口时卡片停在倾斜态；回调全局共享，不随卡片数增长
  registerBlur(reset)

  return {
    detach() {
      el.removeEventListener('pointerenter', onEnter)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', reset)
      el.removeEventListener('pointercancel', reset)
      unregisterBlur(reset)
      reset()
    },
  }
}
