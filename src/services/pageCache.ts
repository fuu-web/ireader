// 页面位图 LRU 缓存：渲染好的整页位图（离屏 canvas）
// 对应设计文档 §4.2「渲染与预加载」
// 淘汰口径是「条数 + 像素预算」双闸：
//   只按条数会在长条页上失控——一张「适宽」渲染的条漫页可达 2880×17000 ≈ 198MB，
//   12 条全命中就是 2GB 级占用，渲染进程会被直接 OOM 杀掉（表现为软件突然闪退）。

/** 条数上限：防止大量小图把 Map 撑得过大 */
const MAX_ENTRIES = 12

/**
 * 总像素预算（约 120MB @ RGBA）。
 * 取 30M 像素：约等于 3 张普通漫画页，或 1 张中等长度的条漫页。
 */
const MAX_PIXELS = 30_000_000

const cache = new Map<string, HTMLCanvasElement>()
/** key → 像素数：淘汰时用来扣减预算，避免每次重算 canvas.width * height */
const pixelSizes = new Map<string, number>()
let usedPixels = 0

/** 缓存 key：书 id + 页码 + 渲染签名 */
function cacheKey(bookId: number, page: number, signature: string): string {
  return `${bookId}:${page}:${signature}`
}

/** 移除单条并同步扣减预算；不存在时是空操作 */
function evictKey(key: string): void {
  if (!cache.has(key)) return
  cache.delete(key)
  const pixels = pixelSizes.get(key)
  if (pixels !== undefined) {
    usedPixels -= pixels
    pixelSizes.delete(key)
  }
}

export function getFromCache(
  bookId: number,
  page: number,
  signature: string
): HTMLCanvasElement | null {
  const key = cacheKey(bookId, page, signature)
  const canvas = cache.get(key)
  if (!canvas) return null
  // 刷新为最近使用（Map 迭代按插入序，删后重插即移到末尾）
  cache.delete(key)
  cache.set(key, canvas)
  return canvas
}

export function putToCache(
  bookId: number,
  page: number,
  signature: string,
  canvas: HTMLCanvasElement
): void {
  const key = cacheKey(bookId, page, signature)
  evictKey(key)

  const pixels = canvas.width * canvas.height
  // 单张就超预算（超长条漫的适宽渲染）：不入缓存。
  // 它一旦进来会把别的页全挤出去，而它自己下次翻到还要重渲——收益是负的
  if (!Number.isFinite(pixels) || pixels <= 0 || pixels > MAX_PIXELS) return

  cache.set(key, canvas)
  pixelSizes.set(key, pixels)
  usedPixels += pixels

  // 双闸任意一个超限就淘汰最旧的；至少留一条，避免刚存进去就被自己挤掉
  while ((cache.size > MAX_ENTRIES || usedPixels > MAX_PIXELS) && cache.size > 1) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    evictKey(oldest)
  }
}

/**
 * 删除某页的全部缓存（各签名一起删）：单页渲染失败后「重试」用，
 * 失败通常没写缓存，但同一页可能残留旧签名的位图，一并清掉才能保证重试真的重渲。
 */
export function removeFromCache(bookId: number, page: number): void {
  const prefix = `${bookId}:${page}:`
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) evictKey(key)
  }
}

export function cacheSize(): number {
  return cache.size
}

/** 当前占用像素数（调试 / 性能面板用） */
export function cachePixels(): number {
  return usedPixels
}

/** 换书时清空，避免上一本的位图占着容量等 LRU 淘汰 */
export function clearCache(): void {
  cache.clear()
  pixelSizes.clear()
  usedPixels = 0
}
