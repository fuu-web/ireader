// watch_roots / watch_ignores 表数据访问（设置 → 更多 → 静默）

import { getDatabase } from '../database'

export interface WatchRootRow {
  id: number
  path: string
  collection_id: number | null
  space_id: number | null
  created_at: number
  last_scan_at: number | null
  last_error: string | null
}

export const watchRootsRepo = {
  list(): WatchRootRow[] {
    return getDatabase()
      .prepare('SELECT * FROM watch_roots ORDER BY created_at ASC, id ASC')
      .all() as WatchRootRow[]
  },

  findById(id: number): WatchRootRow | undefined {
    return getDatabase().prepare('SELECT * FROM watch_roots WHERE id = ?').get(id) as
      | WatchRootRow
      | undefined
  },

  findByPath(dirPath: string): WatchRootRow | undefined {
    return getDatabase().prepare('SELECT * FROM watch_roots WHERE path = ?').get(dirPath) as
      | WatchRootRow
      | undefined
  },

  insert(input: {
    path: string
    collectionId: number | null
    spaceId: number | null
    createdAt: number
  }): WatchRootRow {
    const result = getDatabase()
      .prepare(
        `INSERT INTO watch_roots (path, collection_id, space_id, created_at, last_scan_at, last_error)
         VALUES (?, ?, ?, ?, NULL, NULL)`
      )
      .run(input.path, input.collectionId, input.spaceId, input.createdAt)
    return this.findById(Number(result.lastInsertRowid))!
  },

  /** 导入时带入的归属目标变化（仅当传入非空值时更新） */
  updateTargets(id: number, collectionId: number | null, spaceId: number | null): void {
    if (collectionId === null && spaceId === null) return
    getDatabase()
      .prepare('UPDATE watch_roots SET collection_id = ?, space_id = ? WHERE id = ?')
      .run(collectionId, spaceId, id)
  },

  touchScan(id: number, at: number | null, error: string | null): void {
    getDatabase()
      .prepare(
        `UPDATE watch_roots
         SET last_scan_at = COALESCE(?, last_scan_at), last_error = ?
         WHERE id = ?`
      )
      .run(at, error, id)
  },

  remove(id: number): void {
    getDatabase().prepare('DELETE FROM watch_roots WHERE id = ?').run(id)
  },

  // —— 忽略表：用户移除记录但保留文件时不回弹 ——
  listIgnorePaths(rootId: number): string[] {
    const rows = getDatabase()
      .prepare('SELECT file_path FROM watch_ignores WHERE root_id = ?')
      .all(rootId) as Array<{ file_path: string }>
    return rows.map((r) => r.file_path)
  },

  /** 带创建时间的忽略项：文件在「移除」之后又被改过（如下载补全）时忽略要失效 */
  listIgnores(
    rootId: number
  ): Array<{ file_path: string; created_at: number; gallery_id: string | null }> {
    return getDatabase()
      .prepare('SELECT file_path, created_at, gallery_id FROM watch_ignores WHERE root_id = ?')
      .all(rootId) as Array<{ file_path: string; created_at: number; gallery_id: string | null }>
  },

  addIgnore(
    rootId: number,
    filePath: string,
    createdAt: number,
    galleryId: string | null = null
  ): void {
    getDatabase()
      .prepare(
        'INSERT OR IGNORE INTO watch_ignores (root_id, file_path, created_at, gallery_id) VALUES (?, ?, ?, ?)'
      )
      .run(rootId, filePath, createdAt, galleryId)
  },

  removeIgnoreByPath(filePath: string): void {
    getDatabase().prepare('DELETE FROM watch_ignores WHERE file_path = ?').run(filePath)
  },

  /** 手工重新导入某个画廊：清掉该根内针对它所有副本的旧忽略（用户已显式恢复） */
  removeIgnoreByGallery(rootId: number, galleryId: string): void {
    getDatabase()
      .prepare('DELETE FROM watch_ignores WHERE root_id = ? AND gallery_id = ?')
      .run(rootId, galleryId)
  },

  removeIgnore(rootId: number, filePath: string): void {
    getDatabase()
      .prepare('DELETE FROM watch_ignores WHERE root_id = ? AND file_path = ?')
      .run(rootId, filePath)
  },
}
