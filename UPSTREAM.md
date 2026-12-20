# 上游来源与改动说明（UPSTREAM）

本仓库是 [hi-done/ireader](https://github.com/hi-done/ireader) 的**修改版**（derivative work），不是上游官方仓库，也不代表原作者的任何背书。

| 项 | 值 |
| --- | --- |
| 上游项目 | https://github.com/hi-done/ireader |
| 上游作者 | hi-done <https://github.com/hi-done> |
| 上游分支 | `main` |
| 初始上游基线 | [`v2.0.0`](https://github.com/hi-done/ireader/releases/tag/v2.0.0)（提交 `7c54341a1be3caf07dacd09023855e350b502efd`） |
| 当前版本 | v2.2.0（在 v2.1.0 基础上进行大规模功能更新，见 [CHANGES.md](./CHANGES.md)） |
| 许可证 | MIT（见 [LICENSE](./LICENSE)、[NOTICE](./NOTICE)） |

## 版本演进

- **v2.1.0**：在 v2.0.0 基础上来加入图片文件夹漫画（`dir`）、画廊 `info.json`、自定义背景图与界面重做。
- **v2.2.0**：继续加入静默目录监视、空间管理、最近阅读抽屉、阅毕自动隐藏、作品名通用过滤；阅读端加入智能方向与智能分辨缩放、长图页内续读、清晰度修复、图片型 EPUB 逐页化、ComicInfo.xml 元数据；AI 翻译加入整页翻译与自定义提示词；数据库迁移推进到 v13。逐项说明见 [CHANGES.md](./CHANGES.md) 与 [readme.md](./readme.md) 顶部。
- 其中「空间 / 最近阅读 / 标题过滤 / 智能排版 / 整页翻译」等能力吸收了上游后续版本的思路与设计，并按本仓库既有结构做了整合与增强；静默目录监视、目录改名保留进度等为本仓库新增。

## 与上游的 git 关系

本仓库的提交是**独立的根提交**（没有 `parent` 指向上游）。原因是发布环境到 GitHub 的 git 协议带宽受限，上游全量历史无法在合理时间内拉全；为保证仓库可正常克隆、可继续维护，首个提交以「上游 v2.0.0 的文件树 + 本地改动」为内容，而不是上游提交的下游提交。

因此：

- 正确看改动：以本仓库的版本标签/Release 之间对比（如 `v2.1.0...v2.2.0`），或把上游 `v2.0.0` tarball 与当前 `main` 对比。
- 需要上游历史时：

```bash
git remote add upstream https://github.com/hi-done/ireader.git
git fetch upstream main --depth=1
git diff upstream/main --stat
```

## 同步上游

上游使用 npm（`package-lock.json`）与 GitHub Actions 双平台构建；本仓库同样保留 `.github/workflows/ci.yml`、`release.yml`，推 `v*` tag 即触发测试、双平台构建与 GitHub Release。

## 许可证与署名要求

上游为 MIT。MIT 允许修改与再分发，但要求**保留原版权声明与许可声明**：

- [LICENSE](./LICENSE)：上游原始许可文本，请勿删除或修改版权行。
- [NOTICE](./NOTICE)：本仓库对上游来源的署名说明。

如果你在本仓库基础上再分发（含打包成安装包），请一并保留这两份文件。
