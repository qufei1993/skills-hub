# Skills Hub v1.2.2

[English](README.md)

尚未发布，正在准备本版本的发布内容。

## 功能与优化

| 主题 | 用户可见变化 | 说明与 PR |
| --- | --- | --- |
| Rovo CLI | 可将 Skill 全局部署到 `~/.rovo/skills`，不影响 Rovo Dev CLI 原有的 `~/.rovodev/skills` 目录。 | [#237](https://github.com/qufei1993/skills-hub/pull/237) |

## Bug 修复

| 问题 | Issue | PR | 说明 |
| --- | --- | --- | --- |
| Windows 设备同步现已支持 Skill 目录中的长路径，若仍超出文件系统限制，同步页面会提示如何缩短路径。 | [#236](https://github.com/qufei1993/skills-hub/issues/236) | [#238](https://github.com/qufei1993/skills-hub/pull/238) | — |
| 工具页仅在当前平台支持该工具的项目级部署时显示项目目录。 | — | [#237](https://github.com/qufei1993/skills-hub/pull/237) | — |

完整变更列表见[中文更新日志](../../CHANGELOG.zh.md#122)。
