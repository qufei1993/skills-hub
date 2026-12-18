# Skills Hub v1.2.0

[English](README.md)

已于 2026 年 11 月 29 日发布。[GitHub 发布页](https://github.com/qufei1993/skills-hub/releases/tag/v1.2.0)。

> **已知问题** 在 v1.2.0 中，立即执行一次更新可能留下定时任务，即使开关显示关闭也会按计划运行。检查尚未完成时，已检查数量可能显示为本轮总数。

## 功能与优化

| 主题 | 用户可见变化 | 说明与 PR |
| --- | --- | --- |
| 设备同步范围 | 每台电脑可选择全部同步、排除所选或仅同步所选，排除后本机和仓库都保留已有副本。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 切换模式 | 每台电脑分别记住包含和排除清单，切换模式时会保留勾选。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 同步设置 | 面板可展开至整个窗口，支持组合使用搜索词和多个标签筛选 Skill。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 冲突处理 | 可批量选择保留本机版本或使用仓库版本。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 工具适配 | 新增 18 个内置工具及图标，内置工具总数达到 66。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 工具管理 | 默认显示已启用的工具，可筛选列表并展开查看目录。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 标签 | 点击标签的 Skill 数量，即可在「我的 Skills」查看对应条目。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| 回收站 | 清空回收站时可复制确认词。 | [#223](https://github.com/qufei1993/skills-hub/pull/223) |

## Bug 修复

| 问题 | Issue | PR | 说明 |
| --- | --- | --- | --- |
| 两台电脑分别安装同一个本地 Skill 后，同步可合并重复副本，并保留原安装目录和工具绑定。 | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| 来自不同 Git 仓库或子目录的 Skill，即使文件相同，也可分别设置同步范围。 | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| 处理最后一个冲突后会继续完成待上传和下载的变更。 | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| 来自不同仓库的同名 Skill 可分别安装，在技能库中可查看原名和来源。 | — | [#222](https://github.com/qufei1993/skills-hub/pull/222) | — |
| Linux x64 和 ARM64 的 AppImage 和按需下载的 CLI 现可在 Ubuntu 22.04（glibc 2.35）上运行。安装 `.deb` 包仍需 Ubuntu 24.04 或兼容发行版。 | — | [#225](https://github.com/qufei1993/skills-hub/pull/225) | — |
| 桌面图标的透明边距已统一。 | — | [#221](https://github.com/qufei1993/skills-hub/pull/221) | — |

完整变更列表见[中文更新日志](../../CHANGELOG.zh.md#120)。
