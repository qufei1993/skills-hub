# Skills Hub v1.2.1

[English](README.md)

已于 2026 年 12 月 20 日发布。[GitHub 发布页](https://github.com/qufei1993/skills-hub/releases/tag/v1.2.1)。

## 功能与优化

| 主题 | 用户可见变化 | 说明与 PR |
| --- | --- | --- |
| Devin 支持 | 内置 Devin 适配器支持使用 Devin Local 的全局和项目 Skill 目录。 | — |
| Git 网页导入 | 支持通过 Gitee 和 GitLab.com 的仓库、目录及 `SKILL.md` 链接导入 Skill，包括中文路径和含斜杠的分支名。 | [#232](https://github.com/qufei1993/skills-hub/pull/232) |

## Bug 修复

| 问题 | Issue | PR | 说明 |
| --- | --- | --- | --- |
| macOS 在之前登录会话仍有进程时也能可靠打开，窗口无响应时可恢复并复用窗口。 | — | [#233](https://github.com/qufei1993/skills-hub/pull/233) | — |
| 定时更新遵循自动更新设置，手动执行不会改变定时计划。 | — | — | — |
| 自动更新进度和阻塞提示显示准确数量、当前 Skill 及更新页入口。 | — | — | — |
| 设备同步失败时提供稳定的诊断代码和更清晰的私钥清理指引。 | — | — | — |

完整变更列表见[中文更新日志](../../CHANGELOG.zh.md#121)。
