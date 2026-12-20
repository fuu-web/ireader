// 渲染几何与清晰度判定单测：像素对齐、容器实测、dpr 键、诊断结论分支
import { describe, expect, it } from 'vitest'
import {
  dprKey,
  fitCssSize,
  fitRenderBox,
  type RenderTarget,
} from './renderGeometry'
import { evaluateSharpness, verdictNote, type SharpnessInput } from './sharpnessProbe'

function base(over: Partial<SharpnessInput> = {}): SharpnessInput {
  return {
    fullscreen: false,
    zoomMode: 'fitHeight',
    doublePage: false,
    dpr: 1,
    innerWidth: 1280,
    innerHeight: 800,
    visualScale: 1,
    visualWidth: 1280,
    containerWidth: 1280,
    containerHeight: 800,
    expected: { axis: 'height', value: 800 },
    canvases: [
      { index: 0, pixelWidth: 1280, pixelHeight: 800, cssWidth: 1280, cssHeight: 800, offsetX: 0, offsetY: 0 },
    ],
    suspiciousAncestors: [],
    ...over,
  }
}

describe('fitRenderBox - 像素对齐', () => {
  it.each([1, 1.25, 1.5, 1.75, 2])('dpr=%s 时后备像素/显示尺寸/dpr 严格为 1', (dpr) => {
    for (const target of [
      { targetWidth: 641 },
      { targetHeight: 777 },
      { fitBox: { width: 1280, height: 800 } },
    ] satisfies RenderTarget[]) {
      const box = fitRenderBox(737, 1051, target, dpr)
      expect(box.pixelWidth / box.cssWidth / dpr).toBeCloseTo(1, 6)
      expect(box.pixelHeight / box.cssHeight / dpr).toBeCloseTo(1, 6)
      expect(Number.isInteger(box.pixelWidth)).toBe(true)
      expect(Number.isInteger(box.pixelHeight)).toBe(true)
    }
  })

  it('fitBox 取 contain：至少一维贴边且不裁切', () => {
    const css = fitCssSize(1000, 500, { fitBox: { width: 800, height: 800 } })
    expect(css.width).toBe(800)
    expect(css.height).toBe(400)
  })

  it('fitBox 对超长条按高度贴合', () => {
    const css = fitCssSize(100, 1000, { fitBox: { width: 800, height: 800 } })
    expect(css.height).toBeCloseTo(800)
    expect(css.width).toBeCloseTo(80)
  })

  it('适宽 / 适高精确等于目标值', () => {
    expect(fitCssSize(1000, 1500, { targetWidth: 500 }).width).toBe(500)
    expect(fitCssSize(1000, 1500, { targetHeight: 600 }).height).toBe(600)
    expect(fitCssSize(1000, 1500, {})).toEqual({ width: 1000, height: 1500 })
  })

  it('非法 dpr 按 1 处理', () => {
    expect(fitRenderBox(100, 100, {}, Number.NaN)).toMatchObject({ pixelWidth: 100, cssWidth: 100 })
  })
})

describe('dprKey', () => {
  it('保留两位小数并消除浮点噪声', () => {
    expect(dprKey(1.25)).toBe('1.25')
    expect(dprKey(1.5)).toBe('1.5')
    expect(dprKey(1.33333)).toBe('1.33')
  })
})

describe('evaluateSharpness - 清晰度判定', () => {
  it('位图比例严格为 1 → sharp', () => {
    expect(evaluateSharpness(base()).verdict).toBe('sharp')
  })

  it('visualViewport 被缩放 → page-scaled（最先判定）', () => {
    expect(evaluateSharpness(base({ visualScale: 1.25 })).verdict).toBe('page-scaled')
    expect(evaluateSharpness(base({ visualWidth: 1000 })).verdict).toBe('page-scaled')
  })

  it('canvas 后备像素与显示比例不符 → canvas-resample', () => {
    const r = evaluateSharpness(
      base({
        canvases: [
          { index: 0, pixelWidth: 1280, pixelHeight: 800, cssWidth: 1000, cssHeight: 625, offsetX: 0, offsetY: 0 },
        ],
      })
    )
    expect(r.verdict).toBe('canvas-resample')
    expect(r.detail).toContain('ratio=1.280')
  })

  it('无 canvas → no-canvas', () => {
    expect(evaluateSharpness(base({ canvases: [] })).verdict).toBe('no-canvas')
  })

  it('显示尺寸偏离预期目标 → container-mismatch', () => {
    const r = evaluateSharpness(
      base({
        expected: { axis: 'height', value: 700 },
      })
    )
    expect(r.verdict).toBe('container-mismatch')
  })

  it('亚像素起点偏移 → subpixel-offset', () => {
    const r = evaluateSharpness(
      base({
        canvases: [
          { index: 0, pixelWidth: 1280, pixelHeight: 800, cssWidth: 1280, cssHeight: 800, offsetX: 0.3, offsetY: 0 },
        ],
      })
    )
    expect(r.verdict).toBe('subpixel-offset')
  })

  it('比例与尺寸都合格但祖先有可疑合成样式 → layer-suspect', () => {
    const r = evaluateSharpness(base({ suspiciousAncestors: ['div.page-area(will-change:transform)'] }))
    expect(r.verdict).toBe('layer-suspect')
    expect(r.detail).toContain('page-area')
  })

  it('每种结论都有对应说明文案', () => {
    for (const v of [
      'sharp',
      'no-canvas',
      'canvas-resample',
      'page-scaled',
      'container-mismatch',
      'subpixel-offset',
      'layer-suspect',
    ] as const) {
      expect(verdictNote(v).length).toBeGreaterThan(0)
    }
  })
})
