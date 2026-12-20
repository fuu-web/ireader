// 画布物理像素上限（渲染层共用）：Chromium 的 canvas 单边超过 16384px 后返回空白，
// 且不抛异常、不打日志——超长条漫按「适宽」渲染时极易踩到（视口宽 1440、dpr 2、高宽比 6 就是 17280px）。
// 唯一可靠的兜底是提前降 dpr：宁可糊一点，也不能白屏。

/**
 * Chromium canvas 单边硬上限。
 * 取 16384 而不是各平台理论值：这是最大的公共安全线，跨 Windows/macOS/Linux 都成立。
 */
export const MAX_CANVAS_EDGE = 16384

/**
 * 按 CSS 尺寸反推安全 dpr。
 * 长边超过上限时按比例降采样，下限 1（再低就是主动牺牲清晰度，不如让用户换布局）。
 * @param cssWidth 显示宽度（CSS px）
 * @param cssHeight 显示高度（CSS px）
 * @param dpr 设备像素比
 */
export function safeDpr(cssWidth: number, cssHeight: number, dpr: number): number {
  if (!(dpr > 0)) return 1
  const longestEdge = Math.max(cssWidth, cssHeight)
  if (!(longestEdge > 0)) return dpr
  if (longestEdge * dpr <= MAX_CANVAS_EDGE) return dpr
  return Math.max(1, MAX_CANVAS_EDGE / longestEdge)
}
