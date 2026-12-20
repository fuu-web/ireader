// 封面吸色（局部映照版）：
// 不取整张封面「最有代表性的颜色」，而是取书名卡片**周围那一圈**的颜色——
// 也就是封面底部那条带子。这样玻璃底色的色相和它压着的画面是同一块颜色，
// 框看起来像从封面里长出来的，而不是贴在封面上的一块别的颜色。
//
// 明度仍压到 0.3（白字要读得清），但透明度降到 0.46、饱和度收到中段，
// 整体比「主色版」更淡、更服帖。

/** 缩略采样尺寸：只要色相，不需要细节 */
const SAMPLE_W = 24
const SAMPLE_H = 36

/** 只取底部这一条：胶囊压在封面底部约 1/4 处 */
const BAND_TOP = Math.round(SAMPLE_H * 0.74)

const cache = new Map<string, string | null>()
const pending = new Map<string, Promise<string | null>>()

/**
 * 解码并发上限：一屏几十张卡同时进入视口时，若不限流，
 * 几十次 480×738 解码 + getImageData 会一起挤占主线程与解码池，
 * 封面的真正绘制反而被吸色抢在后面。4 路并发足够让色层「跟着滚动长出来」。
 */
const MAX_CONCURRENT = 4
let running = 0
const waiters: Array<() => void> = []

function acquire(): Promise<void> {
  if (running < MAX_CONCURRENT) {
    running++
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    waiters.push(() => {
      running++
      resolve()
    })
  })
}

function release(): void {
  running--
  waiters.shift()?.()
}

type Hsl = { h: number; s: number; l: number }

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
  else if (max === gn) h = ((bn - rn) / d + 2) * 60
  else h = ((rn - gn) / d + 4) * 60
  return { h, s, l }
}

function hslToRgb({ h, s, l }: Hsl): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let r = 0
  let g = 0
  let b = 0
  if (hp < 1) [r, g, b] = [c, x, 0]
  else if (hp < 2) [r, g, b] = [x, c, 0]
  else if (hp < 3) [r, g, b] = [0, c, x]
  else if (hp < 4) [r, g, b] = [0, x, c]
  else if (hp < 5) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const m = l - c / 2
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/**
 * 取「胶囊周围」的颜色：封面底部那条带子的平均色，
 * 保留色相、饱和度收到中段、明度压到 0.3，做成一层淡一点的同色玻璃。
 */
async function extract(url: string): Promise<string | null> {
  if (typeof document === 'undefined') return null

  const img = new Image()
  // 封面色走的是自定义协议：协议端带 Access-Control-Allow-Origin: *，
  // 这里必须显式匿名跨源，否则 canvas 被污染，getImageData 会抛错
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  img.src = url

  try {
    await img.decode()
  } catch {
    return null
  }

  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_W
  canvas.height = SAMPLE_H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H)

  let data: Uint8ClampedArray
  try {
    data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data
  } catch {
    // 跨源污染兜底：宁可退回默认底色，也不让整张卡报错
    return null
  }

  let r = 0
  let g = 0
  let b = 0
  let w = 0

  for (let y = BAND_TOP; y < SAMPLE_H; y++) {
    // 越靠下（越接近胶囊）权重越高
    const rowWeight = 1 + ((y - BAND_TOP) / Math.max(1, SAMPLE_H - 1 - BAND_TOP)) * 0.8
    for (let x = 0; x < SAMPLE_W; x++) {
      const i = (y * SAMPLE_W + x) * 4
      if (data[i + 3] < 128) continue
      const pr = data[i]
      const pg = data[i + 1]
      const pb = data[i + 2]
      const hsl = rgbToHsl(pr, pg, pb)
      // 纯白/纯黑像素会把色相带偏，跳过
      if (hsl.l > 0.93 || hsl.l < 0.05) continue
      r += pr * rowWeight
      g += pg * rowWeight
      b += pb * rowWeight
      w += rowWeight
    }
  }

  if (!w) return null

  const base = rgbToHsl(r / w, g / w, b / w)
  const rgb = hslToRgb({
    h: base.h,
    // 中饱和：贴着画面的颜色走，不刻意提纯，也不让它发灰
    s: Math.min(0.52, Math.max(0.28, base.s)),
    // 明度压到 0.3：白字仍然读得清，但比之前的 0.27 轻一档
    l: 0.3,
  })

  // 透明度 0.46：更淡、更能透出封面，靠周围色相融进去
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.46)`
}

/** 取封面的吸色结果（带缓存；同一封面只算一次） */
export function coverTint(url: string | null | undefined): Promise<string | null> {
  if (!url) return Promise.resolve(null)
  const hit = cache.get(url)
  if (hit !== undefined) return Promise.resolve(hit)
  const running = pending.get(url)
  if (running) return running

  const task = acquire()
    .then(() => extract(url))
    .catch(() => null)
    .then((value) => {
      release()
      cache.set(url, value)
      pending.delete(url)
      return value
    })

  pending.set(url, task)
  return task
}

/**
 * 由吸色结果派生深色主题封面「环境光」主色：
 * 提高彩度/亮度（围绕均值拉开通道差并整体提亮），用于封面外发光与悬停描边，
 * 让黑色界面里每张封面自带一圈与画面同色系的光晕（五彩斑斓的黑）。
 * 输入非法返回 null，调用方退回中性光。
 */
export function coverAccent(color: string | null | undefined): string | null {
  if (!color) return null
  const m = color.match(/rgba?\(([^)]+)\)/i)
  if (!m) return null
  const parts = m[1].split(',').map((v) => Number(v.trim()))
  const [r, g, b] = parts
  if (![r, g, b].every((v) => Number.isFinite(v))) return null
  const avg = (r + g + b) / 3
  const boost = (v: number): number =>
    Math.min(255, Math.max(0, Math.round(avg + (v - avg) * 1.55 + 34)))
  return `rgb(${boost(r)}, ${boost(g)}, ${boost(b)})`
}
