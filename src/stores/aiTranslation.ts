// AI 框选翻译状态：本书记录、在途临时框、选词态、全部隐藏与批量版式操作
// 对应设计文档《20261102-AI框选翻译功能设计方案》§8.3
// 记录来自 SQLite（ai:list / ai:save），pending 只活在会话里：兜底与错误态一律不落库

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AiRect, AiTranslationRecord } from '../../shared/types'
import { ipc } from '../services/ipc'
import { cropPageToJpegBase64 } from '../services/aiCrop'
import { localizeError } from '../i18n/errors'

/** 整页翻译导出的长边上限：比框选的 1024 大一档，整页缩小后仍要能看清小字 */
const PAGE_TRANSLATE_MAX_SIDE = 1600

/** 在途 / 未识别 / 失败 的临时框：不落库，切页或重开书即消失 */
export interface AiPendingBox {
  key: string
  page: number
  rect: AiRect
  status: 'queued' | 'loading' | 'empty' | 'error'
  /** 错误态文案（已本地化） */
  message?: string
}

export const useAiTranslationStore = defineStore('aiTranslation', () => {
  /** 当前书的已落库记录（按 page、createdAt、id 升序，后建的渲染在上层） */
  const records = ref<AiTranslationRecord[]>([])
  const pending = ref<AiPendingBox[]>([])
  /** 选词模式：为真时阅读页禁用热区翻页 / 拖拽平移 / 滚轮翻页 */
  const selecting = ref(false)
  /** 全部隐藏只作用于当前阅读会话，不落库 */
  const hiddenAll = ref(false)
  const activeBookId = ref<number | null>(null)

  /** 整页翻译正在处理的页码（null = 空闲）；按钮据此显示进行中 */
  const pageBusy = ref<number | null>(null)

  let pendingSeq = 0

  /**
   * 同时在飞的翻译请求上限。
   * 连续框选意味着一页可能有七八个框，全部并发既会撞上接口超时（单次实测 1–5 秒），
   * 也会把 token 费用成倍放大。第 4 个起排队，pending 显示为 queued。
   */
  const MAX_CONCURRENT_TRANSLATIONS = 3
  let runningTranslations = 0
  const translationQueue: Array<() => void> = []

  /** 取一个并发槽；满了就排队，被唤醒时槽位由释放方直接转交 */
  async function acquireSlot(onQueued: () => void): Promise<void> {
    if (runningTranslations < MAX_CONCURRENT_TRANSLATIONS) {
      runningTranslations += 1
      return
    }
    onQueued()
    await new Promise<void>((resolve) => translationQueue.push(resolve))
  }

  /** 释放并发槽：有人排队就把槽交出去（running 不变），没人排队才真正归还 */
  function releaseSlot(): void {
    const next = translationQueue.shift()
    if (next) {
      next()
      return
    }
    runningTranslations = Math.max(0, runningTranslations - 1)
  }

  /** 载入某书全部译文；期间换书则丢弃本次结果 */
  async function load(bookId: number): Promise<void> {
    activeBookId.value = bookId
    records.value = []
    pending.value = []
    hiddenAll.value = false
    selecting.value = false
    const list = await ipc.ai.list(bookId)
    if (activeBookId.value !== bookId) return
    records.value = list
  }

  function beginSelect(): void {
    selecting.value = true
    hiddenAll.value = false // 选词前先恢复显示，否则新框出现时看不到
  }

  function endSelect(): void {
    selecting.value = false
  }

  function findRecord(id: number): AiTranslationRecord | undefined {
    return records.value.find((r) => r.id === id)
  }

  function replaceRecord(saved: AiTranslationRecord): void {
    const index = records.value.findIndex((r) => r.id === saved.id)
    if (index >= 0) records.value[index] = saved
  }

  function insertRecord(saved: AiTranslationRecord): void {
    records.value.push(saved)
    records.value.sort(
      (a, b) => a.page - b.page || a.createdAt - b.createdAt || a.id - b.id
    )
  }

  /** 落库载荷：ai:save 是整行覆盖语义，未改动的字段也要带上 */
  function fieldsOf(rec: AiTranslationRecord) {
    const { id, bookId, page, rect, text, fontRatio, collapsed } = rec
    // rect 必须深拷贝：records 里的对象是 Vue reactive 代理，直接过 IPC 会 clone 失败
    return { id, bookId, page, rect: { ...rect }, text, fontRatio, collapsed }
  }

  /**
   * 整页批量翻译：一次请求拿回「多处文字 + 各自位置」，再逐条落库。
   * 与逐框点选的区别只在请求形态；落库仍走同一条 ai:save，覆盖层不需要区分来源。
   * 语义是「重译这一页」：先清掉本页旧记录，避免重复点击后译文叠在一起。
   * @returns empty=true 表示模型判定整页无字（合法结果，不报错）
   */
  async function translateWholePage(args: {
    page: number
    canvas: HTMLCanvasElement
    bookTitle: string
  }): Promise<{ saved: number; empty: boolean }> {
    const bookId = activeBookId.value
    if (bookId == null) return { saved: 0, empty: false }
    // 整页导出比框选需要更大分辨率：长边给到 1600，否则对白字会被压糊
    const imageBase64 = cropPageToJpegBase64(
      args.canvas,
      { x: 0, y: 0, w: 1, h: 1 },
      PAGE_TRANSLATE_MAX_SIDE
    )
    if (!imageBase64) return { saved: 0, empty: false }

    pageBusy.value = args.page
    try {
      const reply = await ipc.ai.translatePage({
        bookId,
        page: args.page,
        bookTitle: args.bookTitle,
        imageBase64,
      })
      if (activeBookId.value !== bookId) return { saved: 0, empty: false }
      if (reply.blocks.length === 0) return { saved: 0, empty: true }

      // 重译语义：本页旧记录先清掉（整页翻译的结果覆盖手动框选的结果）
      const stale = records.value.filter((r) => r.page === args.page)
      for (const rec of stale) {
        await ipc.ai.remove(rec.id).catch(() => undefined)
      }
      if (activeBookId.value !== bookId) return { saved: 0, empty: false }
      const staleIds = new Set(stale.map((r) => r.id))
      records.value = records.value.filter((r) => !staleIds.has(r.id))

      let saved = 0
      for (const block of reply.blocks) {
        if (activeBookId.value !== bookId) break
        try {
          const rec = await ipc.ai.save({
            bookId,
            page: args.page,
            rect: { x: block.x, y: block.y, w: block.w, h: block.h },
            text: block.text,
            fontRatio: block.fontRatio,
            collapsed: false,
          })
          insertRecord(rec)
          saved += 1
        } catch (e) {
          // 单块落库失败不中断其余块：宁可少一条译文，也不要整页白跑
          console.warn('[ai] 整页翻译单块落库失败', e)
        }
      }
      return { saved, empty: false }
    } finally {
      if (pageBusy.value === args.page) pageBusy.value = null
    }
  }

  /**
   * 框选 → 裁图 → 请求翻译 → 落库。
   *
   * 三条与旧实现的差别，都为了「连续框选 + 允许翻页」这个组合：
   * 1. 不再因翻页作废结果。旧实现要求 pending 里还有这个 key，而翻页会 prune 掉它，
   *    于是一次已经付过费的翻译被白白丢弃。现在只认「还在同一本书」，翻页照常落库。
   * 2. 并发上限 3，超出的排到 queued，避免一页七八个框一起打接口。
   * 3. pending 框在落库后才移除（无论当前停在哪一页），切回上一页即可看到译文。
   */
  async function selectRect(args: {
    page: number
    rect: AiRect
    canvas: HTMLCanvasElement
    bookTitle: string
  }): Promise<void> {
    const bookId = activeBookId.value
    if (bookId == null) return
    const imageBase64 = cropPageToJpegBase64(args.canvas, args.rect)
    if (!imageBase64) return // canvas 尚未绘制或裁切区域为空：不产生空请求

    const key = `p${args.page}-${++pendingSeq}`
    pending.value.push({ key, page: args.page, rect: args.rect, status: 'loading' })

    await acquireSlot(() => {
      const box = pending.value.find((p) => p.key === key)
      if (box) box.status = 'queued'
    })

    try {
      // 排队期间换了书：这本书的记录已经整体作废，链接口都不必调
      if (activeBookId.value !== bookId) return
      const box = pending.value.find((p) => p.key === key)
      if (box) box.status = 'loading'

      const reply = await ipc.ai.translate({
        bookId,
        page: args.page,
        bookTitle: args.bookTitle,
        imageBase64,
      })
      // 换书才丢弃；翻页不丢——records 自带 page，切回去就能看到
      if (activeBookId.value !== bookId) return
      // 图内无文字是合法结果：留灰色兜底框，不落库
      if (!reply.text) {
        const empty = pending.value.find((p) => p.key === key)
        if (empty) empty.status = 'empty'
        return
      }
      const saved = await ipc.ai.save({
        bookId,
        page: args.page,
        rect: args.rect,
        text: reply.text,
        fontRatio: reply.fontRatio,
        collapsed: false,
      })
      if (activeBookId.value !== bookId) return
      pending.value = pending.value.filter((p) => p.key !== key)
      insertRecord(saved)
    } catch (e) {
      if (activeBookId.value !== bookId) return
      const box = pending.value.find((p) => p.key === key)
      if (box) {
        box.status = 'error'
        box.message = localizeError(e)
      }
    } finally {
      releaseSlot()
    }
  }

  /** 折叠 / 展开：先改本地再落库，失败回滚（版式操作不阻断阅读） */
  async function setCollapsed(rec: AiTranslationRecord, collapsed: boolean): Promise<void> {
    const target = findRecord(rec.id)
    if (!target || target.collapsed === collapsed) return
    const before = target.collapsed
    target.collapsed = collapsed
    try {
      replaceRecord(await ipc.ai.save({ ...fieldsOf(target), collapsed }))
    } catch (e) {
      const rollback = findRecord(rec.id)
      if (rollback) rollback.collapsed = before
      console.warn('[ai] 折叠状态保存失败', e)
    }
  }

  /**
   * 矩形落库：本地先行 → ai:save 整行覆盖 → 失败回滚（缩放与拖动共用）。
   * 入参来自组件内的响应式预览对象：先转纯对象，赋值与落库都用副本。
   */
  async function commitRect(
    rec: AiTranslationRecord,
    rect: AiRect,
    failMessage: string
  ): Promise<void> {
    const target = findRecord(rec.id)
    if (!target) return
    const next = { ...rect }
    const before = { ...target.rect }
    target.rect = next
    try {
      replaceRecord(await ipc.ai.save({ ...fieldsOf(target), rect: next }))
    } catch (e) {
      const rollback = findRecord(rec.id)
      if (rollback) rollback.rect = before
      console.warn(failMessage, e)
    }
  }

  /** 右下角拖拽松手后落库一次（拖动过程只改本地样式） */
  async function applyResize(rec: AiTranslationRecord, rect: AiRect): Promise<void> {
    await commitRect(rec, rect, '[ai] 译文框尺寸保存失败')
  }

  /** 框体整体拖动松手后落库一次（只换 x/y，宽高由 moveRect 原样带回） */
  async function applyMove(rec: AiTranslationRecord, rect: AiRect): Promise<void> {
    await commitRect(rec, rect, '[ai] 译文框位置保存失败')
  }

  async function remove(rec: AiTranslationRecord): Promise<void> {
    records.value = records.value.filter((r) => r.id !== rec.id)
    try {
      await ipc.ai.remove(rec.id)
    } catch (e) {
      // 本地已移除：失败也不回填，下次开书以库为准
      console.warn('[ai] 译文删除失败', e)
    }
  }

  function removePending(key: string): void {
    pending.value = pending.value.filter((p) => p.key !== key)
  }

  /**
   * 丢弃不在当前显示页上的临时框：兜底 / 错误框不应「翻页再回来又出现」，
   * 在途请求因 key 失效自然被丢弃（不再落库）。
   */
  function prunePending(pages: number[]): void {
    if (!pending.value.length) return
    const visible = new Set(pages)
    pending.value = pending.value.filter((p) => visible.has(p.page))
  }

  /** 批量折叠 / 展开：先退出「全部隐藏」——隐藏态下这两个动作就是显示对应状态 */
  async function setAllCollapsed(collapsed: boolean): Promise<void> {
    hiddenAll.value = false
    const targets = records.value.filter((r) => r.collapsed !== collapsed)
    if (!targets.length) return
    for (const rec of targets) rec.collapsed = collapsed
    await Promise.all(
      targets.map(async (rec) => {
        try {
          replaceRecord(await ipc.ai.save({ ...fieldsOf(rec), collapsed }))
        } catch (e) {
          console.warn('[ai] 批量折叠保存失败', e)
        }
      })
    )
  }

  function collapseAll(): Promise<void> {
    return setAllCollapsed(true)
  }

  function expandAll(): Promise<void> {
    return setAllCollapsed(false)
  }

  function hideAll(): void {
    hiddenAll.value = true
  }

  /** 某页的记录与临时框（覆盖层按页码取，单双页/方向切换后自然命中） */
  function byPage(page: number): {
    records: AiTranslationRecord[]
    pending: AiPendingBox[]
  } {
    return {
      records: records.value.filter((r) => r.page === page),
      pending: pending.value.filter((p) => p.page === page),
    }
  }

  /** 换书 / 离开阅读页：清空并作废在途请求（activeBookId 置空后迟到的结果一律丢弃） */
  function reset(bookId: number | null): void {
    activeBookId.value = bookId
    records.value = []
    pending.value = []
    selecting.value = false
    hiddenAll.value = false
    pageBusy.value = null
  }

  return {
    records,
    pending,
    selecting,
    hiddenAll,
    activeBookId,
    pageBusy,
    load,
    beginSelect,
    endSelect,
    selectRect,
    translateWholePage,
    setCollapsed,
    applyResize,
    applyMove,
    remove,
    removePending,
    prunePending,
    collapseAll,
    expandAll,
    hideAll,
    byPage,
    reset,
  }
})
