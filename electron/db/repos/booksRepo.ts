// books 表数据访问
// 对应设计文档 §5.1

import { getDatabase } from '../database'

export interface BookRow {
  id: number
  title: string
  file_path: string
  file_size: number
  total_pages: number
  cover_path: string | null
  added_at: number
  last_opened_at: number | null
  collection_id: number | null
  /** 独立文件直接归属的空间；合集成员为 NULL（跟随合集） */
  space_id: number | null
  /** 规范化作者键（画廊格式才有；普通文件为 NULL） */
  author_key: string | null
  /** 作者展示名 */
  author_name: string | null
  /** 画廊 id（info.json 的 id，用于去重） */
  gallery_id: string | null
  /** ComicInfo.xml 的系列名（同系列各卷共用） */
  series: string | null
  /** ComicInfo.xml 的卷号（字符串：可能是 1 / 1.5 / SP） */
  volume: string | null
  /** 归属的静默监视目录（非监视入库为 NULL） */
  watch_root_id: number | null
  /** 文件身份：`${dev}:${ino}`，用于改名/移动配对 */
  file_key: string | null
  /** 上次扫描看到的内容修改时间（ms） */
  file_mtime_ms: number | null
}

export interface NewBookInput {
  title: string
  filePath: string
  fileSize: number
  addedAt: number
  /** 导入时直接归属的合集（可选） */
  collectionId?: number | null
  /** 导入时直接归属的空间（仅独立导入；与 collectionId 互斥） */
  spaceId?: number | null
  /** 导入时已知的总页数（CBZ 按图片条目统计）；缺省 0，由封面提交流程补写 */
  totalPages?: number
  /** 画廊格式的作者键 / 展示名 */
  authorKey?: string | null
  authorName?: string | null
  /** 画廊 id（去重键） */
  galleryId?: string | null
  /** ComicInfo.xml 的系列名 / 卷号 */
  series?: string | null
  volume?: string | null
  /** 静默监视入库：归属目录与文件身份 */
  watchRootId?: number | null
  fileKey?: string | null
  fileMtimeMs?: number | null
}

export const booksRepo = {
  findByPath(filePath: string): BookRow | undefined {
    return getDatabase()
      .prepare('SELECT * FROM books WHERE file_path = ?')
      .get(filePath) as BookRow | undefined
  },

  findById(id: number): BookRow | undefined {
    return getDatabase().prepare('SELECT * FROM books WHERE id = ?').get(id) as
      | BookRow
      | undefined
  },

  /** 按画廊 id 查（同一本重复导入时用于去重） */
  findByGalleryId(galleryId: string): BookRow | undefined {
    return getDatabase()
      .prepare('SELECT * FROM books WHERE gallery_id = ?')
      .get(galleryId) as BookRow | undefined
  },

  /** 同一作者的全部书（作者归组用；作者键已规范化） */
  listByAuthorKey(authorKey: string): BookRow[] {
    return getDatabase()
      .prepare('SELECT * FROM books WHERE author_key = ? ORDER BY added_at DESC')
      .all(authorKey) as BookRow[]
  },

  insert(input: NewBookInput): BookRow {
    const result = getDatabase()
      .prepare(
        `INSERT INTO books
           (title, file_path, file_size, total_pages, cover_path, added_at, last_opened_at,
            collection_id, space_id, author_key, author_name, gallery_id, series, volume,
            watch_root_id, file_key, file_mtime_ms)
         VALUES
           (@title, @filePath, @fileSize, @totalPages, NULL, @addedAt, NULL,
            @collectionId, @spaceId, @authorKey, @authorName, @galleryId, @series, @volume,
            @watchRootId, @fileKey, @fileMtimeMs)`
      )
      .run({
        totalPages: 0,
        collectionId: null,
        spaceId: null,
        authorKey: null,
        authorName: null,
        galleryId: null,
        series: null,
        volume: null,
        watchRootId: null,
        fileKey: null,
        fileMtimeMs: null,
        ...input,
      })
    return this.findById(Number(result.lastInsertRowid))!
  },

  /** 某合集内的书数量（清理空合集用） */
  countByCollection(collectionId: number): number {
    const row = getDatabase()
      .prepare('SELECT COUNT(*) AS count FROM books WHERE collection_id = ?')
      .get(collectionId) as { count: number }
    return row.count
  },

  listAll(): BookRow[] {
    return getDatabase()
      .prepare('SELECT * FROM books ORDER BY last_opened_at DESC NULLS LAST, added_at DESC')
      .all() as BookRow[]
  },

  /** 由静默监视目录管理的全部书（跨所有 root） */
  listManaged(): BookRow[] {
    return getDatabase()
      .prepare('SELECT * FROM books WHERE watch_root_id IS NOT NULL')
      .all() as BookRow[]
  },

  countByWatchRoot(rootId: number): number {
    const row = getDatabase()
      .prepare('SELECT COUNT(*) AS count FROM books WHERE watch_root_id = ?')
      .get(rootId) as { count: number }
    return row.count
  },

  findByFileKey(fileKey: string): BookRow | undefined {
    return getDatabase()
      .prepare('SELECT * FROM books WHERE file_key = ? ORDER BY id LIMIT 1')
      .get(fileKey) as BookRow | undefined
  },

  /** 收编已存在同路径的书：补写归属目录与文件身份 */
  adoptWatched(id: number, rootId: number, fileKey: string | null, fileMtimeMs: number | null): void {
    getDatabase()
      .prepare('UPDATE books SET watch_root_id = ?, file_key = ?, file_mtime_ms = ? WHERE id = ?')
      .run(rootId, fileKey, fileMtimeMs, id)
  },

  /** 手工导入后立即补静默归属；文件身份（file_key / mtime）留给随后的扫描补齐 */
  assignWatchRoot(id: number, rootId: number): void {
    getDatabase().prepare('UPDATE books SET watch_root_id = ? WHERE id = ?').run(rootId, id)
  },

  /** 仅补写文件身份（老库升级 / 已有记录缺 file_key） */
  setFileIdentity(id: number, fileKey: string | null, fileMtimeMs: number | null): void {
    getDatabase()
      .prepare('UPDATE books SET file_key = ?, file_mtime_ms = ? WHERE id = ?')
      .run(fileKey, fileMtimeMs, id)
  },

  /**
   * 改名/移动后更新路径与身份，可选同时改标题或清封面/页型（内容也变了时）。
   * 不动 id，进度 / 统计 / 译文 / 封面自然保留。
   */
  updateAfterMove(
    id: number,
    input: {
      filePath: string
      fileSize: number
      fileKey: string | null
      fileMtimeMs: number | null
      watchRootId: number
      title?: string
      content?: { totalPages: number; series: string | null; volume: string | null }
    }
  ): void {
    const sets = [
      'file_path = @filePath',
      'file_size = @fileSize',
      'file_key = @fileKey',
      'file_mtime_ms = @fileMtimeMs',
      'watch_root_id = @watchRootId',
    ]
    if (input.title !== undefined) sets.push('title = @title')
    if (input.content) {
      sets.push(
        'total_pages = @totalPages',
        'series = @series',
        'volume = @volume',
        'cover_path = NULL',
        'aspect_map = NULL',
        'aspect_key = NULL'
      )
    }
    getDatabase()
      .prepare(`UPDATE books SET ${sets.join(', ')} WHERE id = @id`)
      .run({
        id,
        filePath: input.filePath,
        fileSize: input.fileSize,
        fileKey: input.fileKey,
        fileMtimeMs: input.fileMtimeMs,
        watchRootId: input.watchRootId,
        title: input.title ?? null,
        totalPages: input.content?.totalPages ?? 0,
        series: input.content?.series ?? null,
        volume: input.content?.volume ?? null,
      })
  },

  /** 原路径文件内容被替换：更新大小/身份/页数/元数据，并让旧封面与页型失效 */
  applyContentUpdate(
    id: number,
    input: {
      fileSize: number
      fileKey: string | null
      fileMtimeMs: number | null
      totalPages: number
      series: string | null
      volume: string | null
    }
  ): void {
    getDatabase()
      .prepare(
        `UPDATE books SET
           file_size = @fileSize, file_key = @fileKey, file_mtime_ms = @fileMtimeMs,
           total_pages = @totalPages, series = @series, volume = @volume,
           cover_path = NULL, aspect_map = NULL, aspect_key = NULL
         WHERE id = @id`
      )
      .run({ id, ...input })
  },

  /** 取消静默目录时解除书与目录的归属（书保留） */
  detachWatchRoot(rootId: number): void {
    getDatabase().prepare('UPDATE books SET watch_root_id = NULL WHERE watch_root_id = ?').run(rootId)
  },

  updateCover(id: number, coverPath: string, totalPages: number): void {
    getDatabase()
      .prepare('UPDATE books SET cover_path = ?, total_pages = ? WHERE id = ?')
      .run(coverPath, totalPages, id)
  },

  updateLastOpened(id: number, timestamp: number): void {
    getDatabase().prepare('UPDATE books SET last_opened_at = ? WHERE id = ?').run(timestamp, id)
  },

  rename(id: number, title: string): void {
    getDatabase().prepare('UPDATE books SET title = ? WHERE id = ?').run(title, id)
  },

  updatePath(id: number, filePath: string, fileSize: number): void {
    getDatabase()
      .prepare('UPDATE books SET file_path = ?, file_size = ? WHERE id = ?')
      .run(filePath, fileSize, id)
  },

  /** 页型地图（逗号分隔的比值串 + 版本键）；未算过返回 null */
  findAspectMap(id: number): { aspectMap: string | null; aspectKey: string | null } | null {
    const row = getDatabase()
      .prepare('SELECT aspect_map AS aspectMap, aspect_key AS aspectKey FROM books WHERE id = ?')
      .get(id) as { aspectMap: string | null; aspectKey: string | null } | undefined
    return row ?? null
  },

  /** 回填 ComicInfo 元数据（老库导入时没有这套字段） */
  updateSeries(id: number, series: string | null, volume: string | null): void {
    getDatabase()
      .prepare('UPDATE books SET series = ?, volume = ? WHERE id = ?')
      .run(series, volume, id)
  },

  /** 列出还没有系列信息、且是 CBZ 的书（元数据回填用；限制条数避免一次扫全库） */
  listCbzWithoutSeries(limit: number): Array<{ id: number; file_path: string }> {
    return getDatabase()
      .prepare(
        `SELECT id, file_path FROM books
         WHERE series IS NULL AND lower(file_path) LIKE '%.cbz'
         ORDER BY id LIMIT ?`
      )
      .all(limit) as Array<{ id: number; file_path: string }>
  },

  saveAspectMap(id: number, aspectMap: string, aspectKey: string): void {
    getDatabase()
      .prepare('UPDATE books SET aspect_map = ?, aspect_key = ? WHERE id = ?')
      .run(aspectMap, aspectKey, id)
  },

  remove(id: number): void {
    getDatabase().prepare('DELETE FROM books WHERE id = ?').run(id)
  },

  /** 批量删除书行（单事务；阅读进度 / 统计由外键 ON DELETE CASCADE 清理） */
  removeMany(ids: number[]): void {
    const stmt = getDatabase().prepare('DELETE FROM books WHERE id = ?')
    const tx = getDatabase().transaction(() => {
      for (const id of ids) stmt.run(id)
    })
    tx()
  },

  /** 设置独立文件的空间归属；合集成员（collection_id 非空）不可直接分配，返回 false */
  setSpace(id: number, spaceId: number | null): boolean {
    return (
      getDatabase()
        .prepare('UPDATE books SET space_id = ? WHERE id = ? AND collection_id IS NULL')
        .run(spaceId, id).changes > 0
    )
  },

  /**
   * 批量移动书至合集（collectionId = NULL 表示移回未分组）。
   * 归属随动在同一事务/同一语句内完成：
   * - 移入合集：清掉独立空间（归属改由合集决定）；
   * - 移出合集：继承移出时所在合集当前的空间（无空间则 NULL）；
   * - 已在未分组又移回未分组：保留文件当前空间。
   */
  moveToCollection(ids: number[], collectionId: number | null): void {
    const db = getDatabase()
    const stmt = db.prepare(`
      UPDATE books SET collection_id = @collectionId,
        space_id = CASE WHEN @collectionId IS NULL
          THEN (SELECT space_id FROM collections WHERE id = books.collection_id)
          ELSE NULL END
      WHERE id = @id AND collection_id IS NOT @collectionId
    `)
    const tx = db.transaction(() => {
      for (const id of ids) stmt.run({ collectionId, id })
    })
    tx()
  },
}
