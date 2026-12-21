// 静默目录路径归属判定（纯逻辑，可单测）
// 不依赖数据库 / Electron：调用方传入 watch_roots 列表即可判断一个文件/目录属于哪个静默根。

import path from 'node:path'

/** 比较用路径：Windows 下大小写不敏感；统一 resolve 掉 ../ 与分隔符差异 */
export function pathKey(inputPath: string): string {
  const resolved = path.resolve(inputPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** child 是否就是 parent 或在 parent 里面（Windows 大小写不敏感） */
export function isSameOrInside(parent: string, child: string): boolean {
  const rel = path.relative(pathKey(parent), pathKey(child))
  // 只把真正的父目录跳转（".." 或 "../..."）判为外部；名为 "..foo" 的合法子目录
  // 也以 ".." 开头，不能误判成在 root 之外。
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/**
 * 找包含 filePath 的最深静默根（嵌套 root 时取更具体的那一个）。
 * 用于给「手工导入后 watch_root_id 还没被扫描收编」的书补归属、写忽略记录。
 */
export function findContainingRoot<T extends { id: number; path: string }>(
  roots: readonly T[],
  filePath: string
): T | undefined {
  let best: T | undefined
  let bestLen = -1
  for (const root of roots) {
    if (!isSameOrInside(root.path, filePath)) continue
    const len = pathKey(root.path).length
    if (len > bestLen) {
      best = root
      bestLen = len
    }
  }
  return best
}
