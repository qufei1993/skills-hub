# 工具适配清单对照

2026 年 11 月 26 日核对了 Skills Hub 原有的 48 个内置工具、桌面端 [Skills Manager 的注册表](https://github.com/xingkongliang/skills-manager/blob/8bce085df8c209923a1dd79dc5777d5ca8a1cf5d/src-tauri/src/core/tool_adapters.rs) 和 [Vercel Skills 的适配表](https://github.com/vercel-labs/skills/blob/57217cf86ba38148a57af9e90d14a4c049558330/docs/agents.md)。比较范围是把目录型 Skill 部署到本机用户目录或项目目录。一个工具支持多个模型，不增加工具计数。

按产品匹配名称别名（例如 OMP Agent 对应 Oh My Pi）后，Skills Manager 的 56 项中，Skills Hub 原来覆盖 42 项，本次补齐 9 项，达到 51 项。Vercel 的 79 个注册项中包含 Universal 等通用目标，本次补充的 18 个工具中有 16 个在该表中。其余两项是 GitLab Duo CLI 和 Oh My Pi。两份清单有重叠。

## 本次补充的 18 个工具

下表给出内置适配器在默认配置下实际写入的位置。全局目录中的 `~` 代表当前用户，项目目录相对于所选项目根目录。使用其他配置目录或命名配置档时，可在「工具」页添加自定义目录。

| 工具 | 全局目录 | 项目目录 | 路径依据 | 图标来源 |
| --- | --- | --- | --- | --- |
| AiderDesk | `~/.aider-desk/skills` | `.aider-desk/skills` | [官方文档或实现](https://github.com/hotovo/aider-desk/blob/main/docs-site/docs/agent-mode/skills.md) | [产品标识](https://github.com/hotovo/aider-desk/blob/main/build/icon.png) |
| Autohand Code CLI | `~/.autohand/skills` | `.autohand/skills` | [官方文档或实现](https://docs.autohand.ai/working-with-autohand-code/skills) | [产品标识](https://github.com/agentclientprotocol/registry/blob/main/autohand/icon.svg) |
| CodeArts Agent | `~/.codeartsdoer/skills` | `.codeartsdoer/skills` | [官方文档或实现](https://support.huaweicloud.com/usermanual-cli/codeartsagent_cli_0019.html) | [产品标识](https://marketplace.visualstudio.com/items?itemName=HuaweiCloud.vscode-codebot) |
| Cortex Code | `~/.snowflake/cortex/skills` | `.cortex/skills` | [官方文档或实现](https://docs.snowflake.com/en/user-guide/cortex-code/extensibility) | [产品标识](https://github.com/agentclientprotocol/registry/blob/main/cortex-code/icon.svg) |
| Deep Agents | `~/.deepagents/agent/skills` | `.deepagents/skills` | [官方文档或实现](https://github.com/langchain-ai/deepagents/blob/main/libs/code/deepagents_code/skills/load.py) | [产品标识](https://github.com/agentclientprotocol/registry/blob/main/deepagents/icon.svg) |
| Firebender | `~/.firebender/skills` | `.firebender/skills` | [官方文档或实现](https://docs.firebender.com/multi-agent/skills) | [产品标识](https://firebender.com/icon.svg) |
| ForgeCode | `~/forge/skills` | `.forge/skills` | [官方文档或实现](https://github.com/antinomyhq/forge/blob/main/crates/forge_repo/src/skill.rs) | [产品标识](https://forgecode.dev/shared/brand/favicon-light.svg) |
| GitLab Duo CLI | `~/.agents/skills` | `.agents/skills` | [官方文档或实现](https://docs.gitlab.com/user/duo_agent_platform/customize/agent_skills/) | [产品标识](https://unpkg.com/@gitlab/svgs@3.175.0/dist/illustrations/tanuki-ai-sm.svg) |
| Grok Build | `~/.grok/skills` | `.grok/skills` | [官方文档或实现](https://docs.x.ai/build/features/skills-plugins-marketplaces) | [产品标识](https://lobehub.com/icons/grok) |
| IBM Bob | `~/.bob/skills` | `.bob/skills` | [官方文档或实现](https://bob.ibm.com/docs/shell/features/skills) | [产品标识](https://bob.ibm.com/icon.svg) |
| Lingma | `~/.lingma/skills` | `.lingma/skills` | [官方文档或实现](https://help.aliyun.com/zh/lingma/guide-for-using-skills) | [产品标识](https://marketplace.visualstudio.com/items?itemName=Alibaba-Cloud.tongyi-lingma) |
| MiniMax Code | `~/.agents/skills` | `.minimax/skills` | [官方文档或实现](https://github.com/MiniMax-AI/mcode-stack#how-it-works) | [产品标识](https://lobehub.com/icons/minimax) |
| Oh My Pi | `~/.omp/agent/skills` | `.omp/skills` | [官方文档或实现](https://github.com/can1357/oh-my-pi/blob/main/docs/config-usage.md) | [产品标识](https://omp.sh/favicon.svg) |
| Posit Assistant | `~/.posit/assistant/skills` | `.posit/assistant/skills` | [官方文档或实现](https://assistant.posit.co/docs/reference/config-file/) | [产品标识](https://assistant.posit.co/favicon.svg) |
| Qoder CN | `~/.qoder-cn/skills` | `.qoder/skills` | [官方文档或实现](https://help.aliyun.com/zh/lingma/qoder-skills) | [产品标识](https://lobehub.com/icons/qoder) |
| Rovo Dev CLI | `~/.rovodev/skills` | `.rovodev/skills` | [官方文档或实现](https://support.atlassian.com/rovo/docs/extend-rovo-dev-cli-with-agent-skills/) | [产品标识](https://unpkg.com/@atlaskit/logo@23.3.3/dist/esm/artifacts/logo-components/rovo-dev/icon.js) |
| Warp | `~/.warp/skills` | `.warp/skills` | [官方文档或实现](https://docs.warp.dev/agents/capabilities/skills) | [产品标识](https://www.warp.dev/favicon-128x128.png) |
| Zed | `~/.agents/skills` | `.agents/skills` | [官方文档或实现](https://zed.dev/docs/ai/skills) | [产品标识](https://zed.dev/favicon_black_64.png) |

GitLab Duo 的用户级 Skill 适用于 Duo CLI，GitLab 19.0 将其列为实验功能。MiniMax Code、GitLab Duo CLI、Zed 使用通用的用户目录，其他兼容客户端也可能读取同一个文件。Firebender 和 Warp 支持自己的专属目录。Qoder CN 与国际版的用户目录独立，项目目录共用。Deep Agents 的全局目录对应默认的 `agent` 配置档。

## 其余差异

| 候选 | 调研结论 |
| --- | --- |
| Replit、Eve、PromptScript | Replit 官方指引安装到 Replit 项目；Vercel 将后两项标为仅项目级。现有内置适配器都需要本机全局目录。[Replit 文档](https://docs.replit.com/replitai/skills) · [Vercel 支持表](https://github.com/vercel-labs/skills/blob/57217cf86ba38148a57af9e90d14a4c049558330/docs/agents.md) |
| Antigravity CLI、Zenflow、Universal | 前两项在 Vercel 注册表中与已有的 Antigravity、Zencoder 共享两级目录。Universal 是通用安装目标。[Vercel 支持表](https://github.com/vercel-labs/skills/blob/57217cf86ba38148a57af9e90d14a4c049558330/docs/agents.md) |
| QClaw、EasyClaw、AutoClaw、WorkBuddy AI | 桌面竞品有独立适配，本次尚未从对应产品确认可供用户直接写入的稳定目录。现有 WorkBuddy 仍按原路径管理。[Skills Manager 注册表](https://github.com/xingkongliang/skills-manager/blob/8bce085df8c209923a1dd79dc5777d5ca8a1cf5d/src-tauri/src/core/tool_adapters.rs) |
| AstrBot、Codemaker、Code Studio、Devin for Terminal、Dexto、fx、inference.sh、Jazz、Kimchi、Loaf、Moxby、Ona、Reasonix、Sarvam Code、Tabnine CLI、Terramind、Tinycloud | 在 Vercel 表中有条目，本次尚未逐一验证产品自身的目录约定和安装检测。这些是本轮调研留下的候选。[Vercel 支持表](https://github.com/vercel-labs/skills/blob/57217cf86ba38148a57af9e90d14a4c049558330/docs/agents.md) |
