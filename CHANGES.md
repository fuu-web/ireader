# 更新日志与改动说明

本仓库起步于 [hi-done/ireader](https://github.com/hi-done/ireader) v2.0.0，按版本记录每次改动。

- **v2.2.0（相对 v2.1.0）**：一次大版本升级，新增静默目录监视、空间、最近阅读抽屉、智能阅读方向、智能分辨缩放、ComicInfo.xml 元数据、图片型 EPUB 逐页化、整页 AI 翻译、自定义提示词、阅毕自动隐藏、作品名通用过滤等；详见下文。
- **v2.1.0（相对上游 v2.0.0）**：图片文件夹漫画、画廊 `info.json`、自定义背景与界面重做；见文末历史记录。

## v2.2.0（相对 v2.1.0）

> 统计：新增 41 个文件、修改 70 个源码/配置文件；数据库迁移从 v8 推进到 v13；自动化测试 686 个用例 / 45 个测试文件。

### 一、书库与目录

| 功能 | 说明 | 主要文件 |
| --- | --- | --- |
| 静默目录监视 | 启动后静默扫描注册的总文件夹；新增入库、删除移出、改名/移动保留书 id 与进度；`fs.watch` 防抖重扫 + 5 分钟兜底 + 2.2 秒半截拷贝保护；只监视装多本漫画的总文件夹，单本图片文件夹不自动加入；支持「扫一遍 / 全部扫一遍 / 取消静默」 | `electron/services/watchService.ts`、`watchDiff.ts`、`electron/db/repos/watchRootsRepo.ts`、`src/views/SilentView.vue` |
| 空间管理 | 自定义空间；合集与独立文件归属空间；批量分配 / 解除；「全部文件」「已看完」固定项；左侧空间侧栏 | `electron/db/repos/spacesRepo.ts`、`electron/services/spaceService.ts`、`src/components/library/SpaceSidebar.vue`、`SpaceManagePanel.vue` |
| 最近阅读抽屉 | 主页左缘抽屉，显示最近阅读书籍、封面、进度、时间，一键续读 | `src/services/recentReading.ts`、`src/components/library/RecentReadingPanel.vue` |
| 阅毕自动隐藏 | 读到最后一页的书从首页自动收起，搜索仍可见；开启后显示「已看完」入口；可随时关闭恢复 | `src/services/returnAnchor.ts`、`src/stores/library.ts`、`SettingsView.vue` |
| 作品名通用过滤 | 方括号 / 圆括号（含全角）/ 方头括号三段规则独立开关，实时预览；只影响显示，不改库中书名、搜索与排序 | `src/services/titleFilter.ts`、`src/views/TitleFilterView.vue`、`shared/types.ts` |
| ComicInfo.xml | 读取 CBZ 内 ComicInfo.xml（Series / Number / Writer / Summary / PageCount / Manga）；卡片显示卷号、搜索匹配系列；旧库启动每批最多 40 本自动回填 | `electron/services/comicInfo.ts`、`electron/db/repos/booksRepo.ts` |
| 批量管理增强 | 设置 → 数据 → 漫画批量管理：搜索、按位置过滤、批量选择、批量删除（仅记录 / 同时删除文件） | `src/views/LibraryManageView.vue`、`electron/ipc/handlers.ts` |

### 二、阅读体验

| 功能 | 说明 | 主要文件 |
| --- | --- | --- |
| 智能阅读方向 | 新书默认识别页型：长图段纵向滚动、普通页段横向翻页；页型地图写入 DB（仅读图片头）；短于 3 页的段并入邻居防抖；手动选方向后不再自动改写；设置可选智能/左→右/右→左/上→下 | `src/services/layoutPlan.ts`、`src/services/pageKind.ts`、`src/services/pageSize.ts`、`electron/services/pageAspect.ts`、`src/views/ReaderView.vue`、`src/components/reader/VerticalScrollView.vue` |
| 智能分辨缩放 | 默认模式，整页 contain 不裁切；双页每页独立半屏盒；超长条漫退化适宽；纵向固定适宽 | `src/services/smartFit.ts`、`src/services/pageRenderer.ts`、`src/stores/reader.ts` |
| 长图页内续读 | 纵向记录页内偏移 `scrollOffset`，停止滚动约 1 秒落盘，长图多屏也能回到原屏 | `shared/types.ts`、`electron/db/database.ts` v10、`src/stores/reader.ts` |
| 清晰度与大图保护 | 位图比例 / 页面缩放 / 亚像素对齐修复与自检；canvas 单边 16384px 自动降 dpr 防白屏 | `src/services/renderGeometry.ts`、`sharpnessProbe.ts`、`canvasLimits.ts`、`imageHeader.ts` |
| 返回原位 | 记录文库/合集离开时滚动位置，返回恢复；隐藏已看完后卡片顺延 | `src/services/returnAnchor.ts`、`src/views/LibraryView.vue` |
| 图片型 EPUB 页表 | 自动识别图片型 EPUB，扁平化为虚拟页表走 canvas 逐页管线；文字型仍走 epub.js + 字号 | `electron/services/epubPageMap.ts`、`epubArchive.ts`、`src/services/pageKind.ts`、`src/views/EpubReaderView.vue` |

### 三、AI 翻译

| 功能 | 说明 | 主要文件 |
| --- | --- | --- |
| 整页翻译 | 一次请求返回整页最多 40 个文字块及位置/字号比例，自动生成可操作译文框；纵向模式提示切横向 | `shared/aiPrompts.ts`、`electron/services/aiService.ts`、`src/components/reader/AiReaderMenu.vue`、`AiTranslationLayer.vue` |
| 自定义提示词 | 框选 / 整页两套提示词，支持 `{{title}}` `{{lang}}`，可恢复默认，上限 8000 字 | `shared/aiPrompts.ts`、`src/views/AiConfigView.vue`、`electron/services/settingsService.ts` |

### 四、界面、更新与数据库

- 设置页新增「更多」分组（静默 / 作品名通用过滤）；更新面板内嵌到「关于」，支持检查更新、可折叠更新说明、下载进度、重启安装。
- 三语词典（中文 / English / 日本語）同步补齐新增功能文案。
- 数据库迁移：v9 页型与方向策略；v10 纵向页内偏移；v11 ComicInfo 系列/卷号；v12 空间；v13 静默目录（`watch_roots` / `watch_ignores` 及 books 关联列）。
- 质量：测试扩充到 686 个用例、45 个测试文件；新增静默 diff/扫描、EPUB 页表、图片头解析、排版计划、智能缩放、渲染几何、返回锚点、标题过滤、最近阅读等测试。

### 五、文档

- 更新 `readme.md`、`readme.en.md`、`readme.ja.md` 顶部 v2.2.0 更新说明与功能清单；
- 更新本 `CHANGES.md` 与 `UPSTREAM.md` 的版本说明；
- 更新 GitHub Release `v2.2.0` 发布说明。

---

## v2.1.0（相对上游 v2.0.0）

本仓库最初是 [hi-done/ireader](https://github.com/hi-done/ireader) 的 **v2.0.0** 全量文件 + 下列改动，上游作者 **hi-done**，上游项目 <https://github.com/hi-done/ireader>。

### 新增

- **图片文件夹漫画（`dir`）**：一个图片文件夹即一本书，自然序排列图片，分卷子目录上提；`libraryScan.ts` 导入扫描；协议 `ireader://dir/{id}/{page}`。
- **画廊 `info.json`**：读取 `full_title`（中文 > 日文 > 原文）、作者规范化与作者合集、`gallery_id` 去重。
- **自定义背景图**：复制到 `userData/backgrounds`，设置中可选图 / 恢复默认。
- 新增 `dirService.test.ts`、`libraryScan.test.ts`、`galleryInfo.test.ts`。

### 调整

- 导入分为「导入书籍（选文件夹）」与「导入文件」两个入口。
- 界面重做：悬浮胶囊顶栏、书卡整卡玻璃、液态玻璃提示框、设置页右对齐。
- 数据库迁移 v8（作者 / gallery_id）。

### 修复

- 卡片 `overflow: hidden` 触发的 Chromium 网格行高 bug；删书后空作者合集清理。

---

### 代码标记约定

旧版源码里保留 `[FEAT]` / `[MOD]` 文件头标记；v2.2.0 新增文件以文件顶部注释说明职责与对应设计文档。上游原有注释保持原样。
