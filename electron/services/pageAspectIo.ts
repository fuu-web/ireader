// 页型量取的共用 IO 工具（主进程）：分级窗口 + 预读块 + 事件循环让出
// 从 cbzService 抽出：四个格式（cbz / mobi / dir / epub）都要量整本页尺寸，
// 各自复制一份参数必然漂移（曾经 cbz 是 8K 起、dir 与 epub 固定 128K、mobi 全量读）。
// 对应评审报告 A3 / C2。

import type fs from 'node:fs'

/**
 * 每页读取窗口（字节），逐级放大。
 * 绝大多数漫画页的 SOF 在前 8KB 内，第一级即命中；带大 EXIF 的图退到第二级；
 * 仍失败才整页读（极少见）。单级固定 128KB 时 400 页要解压约 51MB（实测 940ms），
 * 分级后降到个位数 MB（实测 213ms）。
 */
export const HEAD_WINDOWS = [8 * 1024, 64 * 1024, 0] as const

/**
 * 预读块大小：漫画条目通常几百 KB，4MB 能覆盖十几个条目头，
 * 把上千次小 read 压成几十次（Windows 上每次 fs.read 约 0.5ms，这项省得最多）。
 */
export const PRELOAD_CHUNK = 4 * 1024 * 1024

/** 每处理这么多页让出一次事件循环：整本量尺寸期间主进程不能被独占，否则用户翻页取图全排队 */
export const YIELD_EVERY = 24

export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export interface BlockReader {
  readAt(offset: number, length: number): Promise<Buffer>
}

/**
 * 带预读块的顺序读取器。
 * 命中当前块时零系统调用；未命中时从该偏移重读一整块，后续相邻条目大概率都在块内。
 */
export function createBlockReader(handle: fs.promises.FileHandle, fileSize: number): BlockReader {
  let blockStart = -1
  let block: Buffer = Buffer.alloc(0)

  return {
    async readAt(offset: number, length: number): Promise<Buffer> {
      if (length <= 0 || offset < 0 || offset >= fileSize) return Buffer.alloc(0)
      if (blockStart >= 0 && offset >= blockStart && offset + length <= blockStart + block.length) {
        const from = offset - blockStart
        return block.subarray(from, from + length)
      }
      const remaining = fileSize - offset
      // 至少读到请求长度，否则超大条目永远拼不齐
      const want = Math.min(Math.max(PRELOAD_CHUNK, length), remaining)
      const buf = Buffer.alloc(want)
      const { bytesRead } = await handle.read(buf, 0, want, offset)
      block = buf.subarray(0, bytesRead)
      blockStart = offset
      return block.subarray(0, Math.min(length, block.length))
    },
  }
}
