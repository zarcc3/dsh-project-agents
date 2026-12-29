# 项目子 Agent 调度（dsh-project-agents）

> DeepSeek Harness（DSH）插件 · [GitHub 仓库](https://github.com/zarcc3/dsh-project-agents)

为 DeepSeek Harness（DSH）提供一个**项目粒度**的子 Agent 调度插件，包含：

- **Project 主 Agent 模式**：新建会话时选择 `Project · 主 Agent`，主 Agent 负责和用户沟通、拆分任务、分派和验收。
- **项目角色库**：每个项目维护自己的角色；左侧栏「角色库」主页面可编辑角色名称、说明、提示词、全局 Skill 索引、工具权限和默认模型。
- **主 Agent Skill 配置与继承**：角色库的「主 Agent」页签按项目维护主 Agent 的 Skill 配置（`leadSkills`）。主 Agent 绑定时会注册这些 Skill，所有子 Agent 也会继承；即使子 Agent 角色自身没有开启 `skill` 工具，插件也会为共享的主 Agent Skill 启用加载能力。角色自身的 Skills 仍受该角色 `skill` 工具权限限制。
- **主 Agent 角色库与 Skill 维护**：Project 主 Agent 可以在用户明确要求时读取当前角色库、创建新角色、修改已有角色的提示词；也可以直接查看、新增和修改全局 Skill。它只在明确的用户请求下操作，不主动改动角色或 Skill。新角色不会自动获得 Skill；由主 Agent 新建的 Skill 会自动配置给主 Agent，因此被子 Agent 继承。Worker 的 Skill 提议仍需用户批准。
- **角色感知的委派工具**：主 Agent 通过 `project_spawn_agent` 指定角色启动 Worker，通过 `project_set_agent_role` 给现有 Worker 改派角色。
- **会话标签「当前团队」**：在对话、轨迹旁的会话标签栏中查看主 Agent 和所有 Worker 的当前角色、状态和模型；可以直接改派角色或更换 Worker 的模型。该标签使用全幅页面，不显示底部对话输入框和内容宽度拖拽把手；切回对话后会恢复。Session panel 中另有一个只读概览：像原来一样列出主 Agent 和全部 Worker 及其当前状态，不显示说明文字和配置控件；点击主 Agent 或 Worker 行可展开任务标题列表，默认收起。Worker 的列表包括初始分配和后续通过消息追加的任务标题，主 Agent 的列表汇总全团队任务标题。
- **等待时进度汇报**：主 Agent 等待 Worker 时，按约 60 秒的间隔向用户输出当前子 Agent 的简要进度，不会长时间静默。
- **会话跳转按钮**：Session panel 中每个可打开本地对话的 Worker 行末尾都有一个与点击原生「子智能体」标签一致的“打开对话”按钮，点击后在当前会话页面切换到该 Worker 的对话（不是侧边栏）；Project 会话会自动隐藏原生的「子智能体」分区，避免重复展示。
- **自动开启智能体团队协作**：Project 主 Agent 绑定时会自动开启 DSH 的 Agent Teams；包括新建 Project 会话、首轮开始前从默认模式切到 Project，以及插件重载时为现有 Project 会话补开。
- **插件统一 Skill 库**：Skill 的名称、何时使用和完整指引统一保存在插件自己的 profile 级 Skill 库中，所有项目共享；项目角色和主 Agent 只记录 Skill 名称索引。角色库主页面现在有「角色」「主 Agent」「全局 Skill」三个页签：角色页里的 Skill 默认折叠、只读展示，可编辑全局内容或只从当前角色删除索引；主 Agent 页配置所有子 Agent 都会继承的 Skill；全局 Skill 页列出所有全局 Skill、跨项目引用情况，支持新建、编辑和全局删除。角色页的新增按钮仍由「复制 Skill」替代，弹窗按角色和主 Agent 配置列出全局 Skill（另含当前项目未引用分组），只记录名称索引。
- **Worker 提交 Skill 提议与审批**：Worker 可以用 `project_propose_skill` 总结新增 Skill，或用 `project_propose_skill_update` 提交对已有全局 Skill 的修改提议；两类提议都不会立即生效。主 Agent 会收到汇报，在空闲时检查重名、目标状态和内容变化，再统一询问用户；用户同意后才新增全局 Skill、更新全局内容并同步 Worker。主 Agent 自己响应用户明确请求时，可以直接使用 `project_create_skill` / `project_update_skill`，不经过待审批队列。
- **运行中调整角色**：角色提示词、可见工具集和可选模型可以在会话中调整，不需要重建 Agent，也不改变 Agent 名称或 DSH 预设。

## 安装

本插件以本地目录/源码方式安装，不是 npm 发布包。

1. 克隆本仓库：

   ```bash
   git clone https://github.com/zarcc3/dsh-project-agents.git
   ```

   也可以下载源码 ZIP 后解压。

2. 在 DSH 的 **Plugins** 页面添加该目录；在具有 `plugin_manager` 工具的环境中，也可以对克隆后的绝对路径执行 `install_bundle`。

本插件会注册：

| 类型 | ID |
| --- | --- |
| Host / Client 插件 | `@local/dsh-project-agents` |
| Project 预设 | `project`（`Project · 主 Agent`） |

> Worker 不再注册为独立的 Agent 预设：主 Agent 和它委派的 Worker 共用 `project` 预设。Host 插件会在 Worker 创建时用角色提示词覆盖 Project 的主 Agent persona，并把可见工具限制到该角色允许的集合。因此 Agent 模式选择器中只会出现一个 Project 模式，不会出现内部 Worker 模式。

## 使用

1. 新开一个会话，在模式选择里选择 **Project · 主 Agent**，并像平常一样选择会话模型。
2. 和主 Agent 说明项目目标。主 Agent 会先澄清需求，再把独立任务分派给 Worker。你可以直接请主 Agent 在角色库中新增角色或修改某个角色的提示词（它会先查看当前角色库，并且只在你明确要求时操作）；也可以点左侧栏的 **角色库**（与插件、自动化任务同级）。角色库页面顶部的「全局 Skill」页签可以管理所有项目共享的 Skill；「角色」页签用于编辑角色名称、工具、默认模型，以及把全局 Skill 复制到角色；「主 Agent」页签按项目把全局 Skill 配置给主 Agent，这些 Skill 会自动由所有子 Agent 继承。
3. 在主会话的标签栏中，**对话**、**轨迹**等标签旁会多出 **当前团队** 标签；打开即可看到主 Agent 和所有 Worker。非 Project 会话会显示“当前会话不是 Project 模式”的提示。也可在会话标题栏打开 **Session panel**，其中的 **当前团队** 是只读概览：主 Agent 和全部 Worker 的当前状态都直接显示；点击任一 Agent 行可展开任务标题列表，默认收起。Worker 行列出它的初始分配任务标题和后续 lead 通过消息追加的任务标题，主 Agent 行汇总全团队的任务标题；后续追加任务的标题取自消息开头。列表只显示标题。每个可打开本地对话的 Worker 行末尾有一个“打开对话”按钮，点击后的行为与点击原生「子智能体」分区的标签一致，会在当前会话页面切换到该 Worker；Project 会话中该原生分区会自动隐藏。
4. 任务变化时可以直接在「当前团队」标签中给 Worker 改派角色，也可以让主 Agent 调用 `project_set_agent_role`。Session panel 的只读概览不提供配置。角色提示词、工具权限和角色默认模型按角色定义生效；Agent 名称和 DSH 预设不变。
5. 在主 Agent 的会话中，角色库会以 **Project role catalogue** 段落出现，角色已配置的 Skill 名称也会列出。主 Agent 只能使用其中列出的 role id。配置给主 Agent 的 Skill 会出现在主 Agent 自己的技能目录中，并由所有子 Agent 继承。
6. 你也可以直接请主 Agent 查看、新增或修改全局 Skill：它会在你明确要求时调用 `project_list_skills`、`project_create_skill` 或 `project_update_skill`。新建的 Skill 会自动配置给主 Agent，因此所有子 Agent 继承；修改会更新全局内容并影响所有引用者。Worker 提交的提议仍要走用户批准。
7. 主 Agent 等待 Worker 时，会把 `wait_agent` 的超时设为约 60 秒；每次等待超时后先核对 `project_list_agents`，再用一两句话汇报当前子 Agent 的简要进度，然后继续等待；收到 Worker 完成或求助消息时立即处理并按需汇报。
8. Worker 可以提交新增 Skill 或修改已有 Skill 的提议；提议不会立即生效。主 Agent 收到汇报后，会先检查新增名称是否与全局库或本团队待审批提议重名、修改目标是否存在以及目标内容是否在提议后变化，必要时为新增 Skill 选择不重复名称，然后在空闲且没有运行中的 Worker 时用一次问题统一询问。用户同意后，主 Agent 才批准：新增会写入全局库并记录到目标角色；修改会更新已有全局 Skill 的内容、保留名称和角色引用，并同步所有引用它的主 Agent、角色和 Worker。已有同名新增 Skill 不会被覆盖；过期的修改提议会被拒绝。之后的全局内容可在角色库中编辑，角色引用也可从当前角色删除。

### 项目工具

| 工具 | 作用 |
| --- | --- |
| `project_spawn_agent` | 以指定角色启动一个 Worker；立即返回 Worker 名称，任务完成时收到完成通知。 |
| `project_set_agent_role` | 给现有 Worker 改派角色，不重建 Agent。 |
| `project_list_agents` | 列出当前项目中由角色管理的 Worker、角色和状态。 |
| `project_list_roles` | 主 Agent 只读查看当前项目角色库：每个角色的完整提示词、工具权限、默认模型、Skill 索引，以及创建角色时可用的工具名称。 |
| `project_create_role` | 主 Agent 在角色库中创建新角色。必须提供名称和完整提示词；可指定工具，省略时默认只允许 read、glob、grep。只有用户明确要求时使用。 |
| `project_update_role_prompt` | 主 Agent 修改一个已有角色的提示词（instructions）；保留名称、说明、工具权限、默认模型和 Skill 索引。只有用户明确要求时使用。 |
| `project_list_skills` | 主 Agent 只读查看全部全局 Skill 的完整说明与指引，以及当前项目配置给主 Agent 的 Skill 名称。 |
| `project_create_skill` | 主 Agent 在用户明确要求时直接新增全局 Skill，并自动配置给当前项目主 Agent（所有子 Agent 继承）。名称必须全局唯一。 |
| `project_update_skill` | 主 Agent 在用户明确要求时直接更新已有全局 Skill 的说明和指引；不能改名，更新会影响所有引用它的主 Agent、角色和 Worker。 |
| `project_propose_skill` | Worker 把工作方法总结成待审批 Skill（主 Agent 也可指定 `role` 提议）；不会立即新增或生效。如果名称已在全局库中，结果会提示主 Agent 处理重名。 |
| `project_propose_skill_update` | Worker 为当前角色引用或主 Agent 共享的已有全局 Skill 提交修改提议（主 Agent 可指定 `role`）；不会立即修改全局内容或 Worker。只提交修改后的说明和指引，名称不可变。 |
| `project_list_skill_proposals` | 主 Agent 查看当前团队全部待审批 Skill 提议，同时列出当前全局 Skill 名称；区分新增与修改，标出新增重名、修改目标缺失、内容过期/已应用和多个同名待审批版本。 |
| `project_resolve_skill_proposal` | 主 Agent 在用户明确批准或拒绝后处理提议。新增批准时可传入不重复的最终 `name`，新增全局 Skill 并记录到目标角色；修改批准时更新已有全局 Skill，不能改名，目标缺失或内容过期会拒绝；成功更新会同步所有 Worker。 |

`project_propose_skill` 和 `project_propose_skill_update` 对 Worker 和主 Agent 都可用；其余项目工具面向主 Agent。主 Agent 预设不挂载原生 `subagent`，并会隐藏原生委派/工作流绕行工具；Worker 则只保留角色允许的工具、`send_message`、`list_agents`、`wait_agent`、`project_propose_skill`、`project_propose_skill_update`，以及 Agent Teams 开启时由 DSH 提供的 `team_task_*`。

`project_list_roles`、`project_create_role` 和 `project_update_role_prompt` 只提供给 Project 主 Agent，Worker 和普通会话都不可见。它们用于响应用户明确的角色库维护请求，不会自动执行；主 Agent 的角色管理指引要求它先查看当前角色，并在缺少名称、提示词或工具范围时询问用户。

`project_list_skills`、`project_create_skill` 和 `project_update_skill` 同样只提供给 Project 主 Agent。它们用于响应用户明确的 Skill 维护请求，不会自动执行；`project_create_skill` 会直接写入全局库并把新 Skill 加入当前项目的 `leadSkills`，`project_update_skill` 会直接更新全局内容并同步主 Agent、Worker 的技能注册。Worker 的 Skill 提议仍然必须经过用户批准后由 `project_resolve_skill_proposal` 处理。

进入 Project 模式时会自动开启 DSH 的「智能体团队协作」；原生 `team_task_*` 工具对 lead 和 Worker 都可用。Project 模式的成员仍由主 Agent 通过 `project_spawn_agent` 按项目角色创建，原生 `subagent` / `spawn_teammate` 保持隐藏，避免绕过角色体系。

## 角色如何生效

角色是插件自己的配置，不是 DSH Agent Preset。

**角色提示词**

Worker 的角色提示词写在它自己的 Agent scope 中，覆盖默认 persona。因此 Worker 在下一个模型步会收到新的角色说明和“角色已变更”的替换提示。已完成的对话历史不会被改写。空闲的 Worker 不会因为改角色而自动开始工作；它需要收到下一条消息（例如 lead 的 `send_message`）后才会继续。

**工具权限**

角色只能收窄项目 Worker 的工具集合。`allTools: true` 表示允许全部项目 Worker 工具；否则只允许选中的工具，并始终保留：

- `send_message`
- `list_agents`
- `wait_agent`
- `team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`（仅 Agent Teams 开启时由 DSH 提供）
- `project_propose_skill`
- `project_propose_skill_update`

Worker 的可选工具会与当前运行环境实际提供的工具求交集，例如 Windows 上没有 `bash`，只会有 `pwsh`。工具权限限制在下一次模型步生效；如果某个步骤已经捕获旧工具集，移除的工具可能在该步骤不可用。

**Skills**

Skill 内容由插件统一管理，字段为名称（DSH 的 kebab-case 标识，例如 `release-checklist`）、何时使用和完整指引。全局库不属于任何项目；项目角色只保存 `skills: ["name", ...]`，项目还保存主 Agent 的 `leadSkills: ["name", ...]`。角色库页面中：

- 每条已加入当前角色的 Skill 默认折叠，收起时只显示名称；展开后只读显示“何时使用”和完整指引，没有内联编辑框。提供「编辑」和「删除」按钮。
- 「编辑」打开弹窗，编辑该名称的全局 Skill 内容；名称只读。保存会更新所有项目共享的全局内容；引用它的角色、主 Agent 和 Worker 在下一步使用新内容，不需要重建 Agent。
- 「删除」只从当前角色移除这个名称索引，保存角色后生效；全局 Skill 仍保留在库中。
- 原来的新增按钮已替换为「复制 Skill」。弹窗按当前项目角色和主 Agent 配置列出全局 Skill，并额外显示当前项目角色与主 Agent 都未引用的全局 Skill 分组；选择后只会把名称索引加入当前角色，仍需保存角色。
- 角色库页面顶部的「主 Agent」页签按项目配置 `leadSkills`。列表默认折叠、收起时只显示名称；展开可只读查看说明和完整指引。提供「复制 Skill」加入现有全局 Skill、「编辑」全局内容和「移除」主 Agent 配置；加入或移除会立即保存并同步主 Agent 与子 Agent。所有子 Agent 自动继承的提示会显示在页签标题旁。
- 角色库页面顶部的「全局 Skill」页签用于管理 profile 级的全部全局 Skill，不依赖当前选中的项目。列表同样默认折叠、收起时只显示名称；展开可只读查看说明、完整指引、引用它的已知项目/角色/主 Agent 配置，以及待审批修改提议数量。页面提供「新建 Skill」「编辑」「删除」。
- 「全局 Skill」页的「新建 Skill」创建新的全局内容（名称创建后不可修改）；「编辑」沿用全局内容编辑弹窗。删除前会确认引用数量，列出受影响的角色、配置它的主 Agent 和将被丢弃的待审批修改提议，并说明待审批新增提议不受影响；确认后会从所有已知项目的角色索引和 `leadSkills` 中移除该 Skill 名称、清理针对它的待审批修改提议，移除全局 Skill，并同步受影响的主 Agent 与 Worker。此删除不可撤销。
- Skill 不需要通用，可以只适用于当前项目或这台机器；优先写具体的步骤、路径、命令和用户已经表达的偏好，而不是通用最佳实践。

运行时行为：

- 主 Agent 绑定时，插件解析 `leadSkills` 并把它们注册为主 Agent 的 Agent 作用域运行时 Skill；主 Agent 通过内置 `skill` 工具加载完整指引。同一项目的所有 Project 根会话共享项目状态中的 `leadSkills`。
- Worker 绑定时，插件解析角色 `skills` 与项目 `leadSkills` 的并集。角色启用 `skill` 工具时，角色 Skill 和共享的主 Agent Skill 都会注册；角色未启用 `skill` 工具但项目存在可解析的主 Agent Skill 时，插件会为 Worker 启用 `skill` 工具并只注册共享的主 Agent Skill，角色自身的 Skill 仍不会提供给该 Worker。角色库仍会对“配置了角色 Skill 但没有启用 `skill` 工具”显示警告。
- 注册的 Skill `source` 为 `project-agents`，同名时在该 Agent 中优先于全局或预设层的同名 Skill。
- 全局内容编辑、`leadSkills` 增删、角色引用增删或运行中 Worker 的角色改派都会在受影响的主 Agent/Worker 的下一步生效；已经绑定或在多个根会话中运行的同项目 Agent 都会同步更新，不需要重建 Agent。全局内容编辑还会同步到其他项目中的主 Agent 与 Worker。
- 新 Skill 可以由用户在「全局 Skill」页直接创建，可以由主 Agent 在用户明确要求时用 `project_create_skill` 直接创建并自动配置给主 Agent，也可以由 Worker/主 Agent 用 `project_propose_skill` 总结并提出：通过提议新增时，提议先保存为待审批项，不会立即进入全局库或 Worker 技能目录。主 Agent 在询问提议前需要检查全局名称和待审批名称是否重复，必要时改名；只有用户批准后，主 Agent 才会用 `project_resolve_skill_proposal` 以最终名称新增全局 Skill，并把名称索引记录到目标角色。
- 主 Agent 在用户明确要求时可以用 `project_update_skill` 直接更新已有全局 Skill；它会立即同步所有引用该 Skill 的主 Agent、角色和 Worker。通过 `project_propose_skill_update` 提交的修改提议仍须用户批准。
- 已有全局 Skill 的修改通过 `project_propose_skill_update` 提交：Worker 会自动使用当前角色，且只能修改当前角色引用或主 Agent 配置（并因此继承）的 Skill；主 Agent 调用时必须指定 `role`，可以修改任意已存在的全局 Skill。修改提议只包含新的说明和指引，不能改名；它同样先保存为待审批项，不会立即生效。
- 主 Agent 在询问修改提议前，需要查看目标是否存在、目标内容是否在提议后发生变化（`targetChanged`）或已经与提议一致（`alreadyApplied`）。目标缺失、内容在提议后被其他编辑改变的提议不能被批准；只有用户同意且目标内容仍与提议基线一致时，批准才会更新全局 Skill，并同步所有项目中的所有相关主 Agent 与 Worker。修改不会添加或删除角色 Skill 索引。
- 同名但来自不同 Worker 或内容不同的待审批提议会并存，不会静默覆盖；主 Agent 应说明差异和来源，让用户选择。新增提议批准一个时，其他待审批版本仍然保留；针对同一目标的多个修改提议，批准其中一个后，其余提议会变成过期状态，需要主 Agent 告知用户并拒绝或让 Worker 重新提交。修改提议自身过期时，批准会失败，不能覆盖用户后来的全局编辑。

**模型**

角色可以有默认模型（provider + model）。该模型：

- 在通过 `project_spawn_agent` 新建 Worker 时使用；
- 在通过「当前团队」或 `project_set_agent_role` 把 Worker 改派到该角色时应用；如果目标角色有默认模型，这会覆盖 Worker 当前模型（包括手动选择的模型）；
- 如果目标角色没有默认模型，改派角色不会改变 Worker 当前模型；
- 在角色库页面**编辑**角色默认模型只影响之后的新派发/改派，不会追溯修改已绑定 Worker 的当前模型。

现有 Worker 也可以在「当前团队」中单独更换模型，不改变角色；之后再次把它改派到带默认模型的角色时，角色默认模型仍会生效。模型切换依赖 DSH 当前可用的模型路由和子 Agent 服务。

**角色库维护（主 Agent）**

Project 主 Agent 可以在用户明确要求时维护当前项目的角色库：

- 先用 `project_list_roles` 查看现有角色、完整提示词、工具权限、默认模型、Skill 索引以及可用于新角色的工具名称。
- 用 `project_create_role` 添加角色：必须提供名称和完整提示词；`allowedTools` 省略时默认只允许 `read`、`glob`、`grep`，也可以明确指定工具，或在确实需要全部 Worker 工具时使用 `allTools: true`。新角色不会自动获得 Skill 索引或默认模型，它们仍在角色库页面中配置。
- 用 `project_update_role_prompt` 修改已有角色的提示词：传入角色 id 和完整的新提示词；只会替换 `instructions`，名称、说明、工具权限、默认模型和 Skill 索引保持不变。
- 角色库维护工具只提供给 Project 主 Agent。主 Agent 的角色管理指引要求它只在用户明确要求时操作，先查看当前角色，缺关键信息时先询问用户；它不应因为 Worker 遇到工具或能力问题而擅自改角色。修改提示词会对绑定该角色的现有 Worker 在下一次模型步生效；空闲 Worker 需要收到新消息才会继续，已完成的历史对话不会被改写。工具、默认模型和 Skill 索引的调整仍通过角色库页面完成。

**主 Agent Skill 维护（主 Agent）**

Project 主 Agent 还可以在用户明确要求时直接维护全局 Skill：

- 用 `project_list_skills` 查看全部全局 Skill 的完整说明与指引，以及当前项目的 `leadSkills`。
- 用 `project_create_skill` 新增一个全局 Skill。名称全局唯一；它会直接写入全局库并加入当前项目的 `leadSkills`，因此主 Agent 和所有子 Agent 都会继承。
- 用 `project_update_skill` 修改已有全局 Skill 的说明和指引；不能改名，更新会影响所有引用它的主 Agent、角色与 Worker。更新前先用 `project_list_skills` 查看当前内容；如果存在针对它的待审批修改提议，更新后可能使这些提议过期，需要告知用户。
- 这三个工具只提供给 Project 主 Agent。主 Agent 的 Skill 管理指引要求它只在用户明确要求时操作，需求不明确时先询问用户，不自行覆盖或删除全局 Skill；Worker 提交的 Skill 提议仍须用户批准后由 `project_resolve_skill_proposal` 处理。主 Agent 页的 `leadSkills` 增删由用户在「主 Agent」页签中维护。

角色名称、说明和提示词分别限制为 80、240 和 20000 个字符；Skill 名称、使用场景和指引分别限制为 80、500 和 20000 个字符。名称索引必须是全局库中存在的合法 kebab-case 名称；`leadSkills` 同样只能包含全局库中存在的合法名称。页面提供 `maxlength`，角色提示词和 Skill 指引提供计数；Host 对超长、非法或引用不存在的 Skill 返回 400，不会静默截断。

## 保存位置

角色库、角色 Skill 名称索引、主 Agent Skill 配置（`leadSkills`）和 Worker 角色分配按项目保存在：

```text
<项目目录>/.dsh/project-agents.json
```

文件由 Host 插件原子写入，包含角色、Worker 角色分配、每个角色的 Skill 名称索引、主 Agent 的 Skill 名称索引，以及等待用户审批的 Skill 提议；不包含 Skill 正文。

插件的全局 Skill 库保存在当前 profile 下：

```text
<DSH profile 目录>/project-agents/skills.json
```

较旧的 project-agents 状态文件如果把 Skill 正文直接内联在角色中，插件会在加载时把正文迁移到全局 Skill 库，并把角色改为名称索引；如果全局库已有同名但内容不同的 Skill，会为迁移内容生成不重复的后缀名称，避免覆盖。迁移后的项目文件只保留名称。旧文件没有 `leadSkills` 时按空列表处理，全局库和角色 Skill 的加载不受影响。

请通过页面或工具修改角色和 Skill，不要在其他窗口手动编辑这些文件；外部修改不会完整触发已经运行的 Worker 更新工具限制。删除一个角色时，如果还有其他角色，相关 Worker 的角色分配会改用列表中的第一个剩余角色；最后一个角色不能删除，指向被删除角色的待审批 Skill 提议也会一并清理。删除角色或从角色移除索引不会删除全局 Skill；当前项目没有任何角色或主 Agent 引用的全局 Skill 仍会留在库中，并出现在「复制 Skill」弹窗的「当前项目未引用的 Skill」分组里（它可能只被其他项目引用）；只被主 Agent 引用的 Skill 会出现在弹窗的「主 Agent」分组。要编辑未引用的全局 Skill，可在「全局 Skill」页签中直接编辑；该页签的删除操作会清理所有已知项目的角色索引、`leadSkills` 及相关待审批修改提议。

如果不想把项目角色文件提交到版本库，可以把 `.dsh/` 加入项目的 `.gitignore`。

角色库编辑中的未保存修改会尽力暂存在本机浏览器；切换到其他主面板后再回到角色库会恢复这些修改并给出提示，保存、删除或撤销后清除。浏览器本地存储不可用时，这一恢复能力会失效；关闭或刷新整个页面时浏览器会提示未保存修改。

## 边界

- **角色不是安全沙箱。** 它控制模型可见的工具和提示词；只要角色保留了 shell 或文件工具，它仍可能访问工作区中的其他位置。真正的隔离依赖会话沙箱与审批策略。
- **Agent 名称固定。** 名称在创建时确定，运行中不能重命名。需要改名时请新建替代 Worker、交接任务并停用旧 Worker。
- **DSH 预设固定。** DSH 不允许在会话首轮开始后切换预设；首轮开始前仍可在模式选择器中切换。主 Agent 和 Worker 共用 `project` 预设；插件按会话实际选中的预设计算 Project 身份，并会在首轮前切换到 Project 时重新绑定主 Agent。本插件只更改 Worker 的角色层（persona、角色提示词、工具权限和可选模型）。
- **活着的团队按根会话隔离。** 同一项目的多个会话共享角色库和主 Agent Skill 配置，但不共享同一批活动 Worker。每个根会话有自己的子 Agent 树；`leadSkills` 是项目级配置，同一项目的所有 Project 主 Agent 会话共享它。
- **历史指令不会消失。** 角色变更通过新的系统提示更新表达，旧说明仍保留在会话历史中，但最新角色说明优先。
- **角色编辑的模型默认值不是追溯变更。** 修改角色默认模型只影响之后的派发/改派；已有 Worker 的当前模型保持不变，除非你在「当前团队」手动更换或给它改派角色。
- **主 Agent 创建 Worker 时传递的是完整任务说明。** Worker 看不到主 Agent 的会话；不完整的任务说明会导致 Worker 缺少上下文。
- **管理 API 面向本机 owner。** 插件路由经过 DSH Web 的认证准入和同源保护，但没有额外接入远程共享或会话级授权模型；不要在只读共享或多租户远程部署中暴露这些写操作。
- **Agent Teams 由 Project 模式托管。** Project 主 Agent 绑定时会确保 Team 模式开启，包括新建、切换、恢复会话和插件重载；离开 Project 模式不会自动关闭，若在 Project 会话中手动关闭，下一次绑定会再次开启。
- **角色库维护由主 Agent 按用户请求执行。** `project_list_roles`、`project_create_role` 和 `project_update_role_prompt` 只对 Project 主 Agent 可见，不提供额外审批层；主 Agent 的角色管理指引要求它只在用户明确要求时操作，缺关键信息时先询问用户，并在修改前查看当前角色。创建角色默认只授予 `read`、`glob`、`grep`，主 Agent 必须按职责显式设置工具；修改提示词只替换 `instructions`，不改名称、工具、默认模型和 Skill 索引。
- **主 Agent Skill 维护由主 Agent 按用户请求执行。** `project_list_skills`、`project_create_skill` 和 `project_update_skill` 只对 Project 主 Agent 可见，不提供额外审批层；主 Agent 的 Skill 管理指引要求它只在用户明确要求时操作，不自行创建、覆盖或删除全局 Skill。`project_create_skill` 会直接创建全局 Skill 并加入当前项目的 `leadSkills`；`project_update_skill` 会直接更新全局内容并同步引用者。Worker 的 Skill 提议仍按下一项的审批流程处理，不能用这些直接工具绕过。
- **主 Agent Skill 是所有子 Agent 共享的项目级配置。** 项目 `leadSkills` 会注册到主 Agent，并由所有 Worker 继承。项目存在可解析的主 Agent Skill 时，插件会为 Worker 启用 `skill` 工具加载这些共享 Skill，即使其角色没有单独勾选 `skill`；角色自身的 Skill 仍只有在角色启用 `skill` 工具时才会注册，因此不会把角色特意排除的角色 Skill 暴露给 Worker。此继承会在下一步生效，已捕获旧工具集的步骤可能仍使用旧集合。
- **全局 Skill 的引用与删除范围是当前已知项目。** 引用列表和全局删除会扫描工作区注册表及当前 Project 会话对应的项目；未被 DSH 识别、既不注册工作区也没有活动 Project 会话的目录，不在这两个操作的扫描范围内。要清理这类目录中的引用，需要先让其成为已知项目再刷新全局 Skill 页。全局删除会移除各已知项目角色的名称索引、`leadSkills` 配置和针对该 Skill 的待审批修改提议，但不会删除待审批新增提议。任一已知项目状态读取失败时列表会警告且删除会中止；若清理过程中部分项目已写入但后续失败，接口会明确报告已完成的项目数量和类型并保留全局 Skill，刷新后可重试。
- **Worker 的 Skill 提议必须经用户批准。** Worker 的 `project_propose_skill` 和 `project_propose_skill_update` 都只写入待审批项，不会立即修改全局库、角色或 Worker 技能目录；主 Agent 应只在用户明确同意后调用 `project_resolve_skill_proposal`。用户仍可在角色库中直接编辑全局内容、配置主 Agent Skill，或从角色移除引用。
- **全局 Skill 名称唯一，修改不改名。** 主 Agent 在询问和批准前应检查新增提议的全局重名，并用 `project_resolve_skill_proposal` 的 `name` 指定最终名称；`project_create_skill` 也会拒绝与已有 Skill 重名。修改提议和 `project_update_skill` 只能更新已有 Skill 的说明和指引，宿主会拒绝改名或覆盖用户后来的编辑。Skill 内容可能只适用于本项目或本机，但正文由插件统一保存，不随项目文件分发；同名时会在使用它的主 Agent/Worker 中覆盖全局/预设层的同名 Skill。
- **待审批提议由主 Agent 处理。** 提议按 Project 根会话保存，只向该会话的主 Agent 展示；主 Agent 负责区分新增/修改、检查重名、目标缺失、内容过期和询问用户，角色库不处理待审批提议。主 Agent 是否以及何时询问用户由提示词约束（要求在没有运行中的 Worker 且空闲时统一询问），不是宿主强制调度；如果主 Agent 没有处理，提议会保留在项目文件中，直到主 Agent 处理或目标角色被删除。批准一个提议不会自动清理同名的其他待审批版本。

## 实现结构

| 文件 | 内容 |
| --- | --- |
| `index.js` | Host 插件：角色库、profile 级全局 Skill 库、旧内联 Skill 迁移、主 Agent/Worker 绑定与 Worker 角色层、主 Agent `leadSkills` 与 Worker 继承、运行时 Skill 注册与同步、主 Agent 角色库与 Skill 管理工具、Skill 提议审批工具、项目工具和 HTTP 管理 API。 |
| `roles.js` | 角色/工具目录、主 Agent 与角色 Skill 名称索引规范化、全局库规范化、默认角色、提示词渲染。 |
| `client.js` | Web Client：左侧栏「角色库」主页面（角色/主 Agent/全局 Skill 页签、折叠只读 Skill、主 Agent Skill 配置、全局编辑弹窗、新建/全局删除 Skill、按角色复制 Skill 弹窗）、会话标签和 Session panel 的「当前团队」。 |
| `cordis.patch.yml` | Host/Client 插件行与唯一的 `project` Agent 预设；主 Agent 和 Worker 共用此预设。 |
| `test/roles.test.mjs` | 角色与主 Agent Skill 索引/全局库模型、状态修复、提示词，以及客户端角色库、主 Agent 页、全局 Skill 页及弹窗渲染测试。 |
| `test/host.test.mjs` | Host 规则、主 Agent 角色查看/创建/提示词修改与 Worker 同步、主 Agent Skill 配置与继承、运行时 Skill 注册与全局编辑同步、主 Agent 直接新增/修改 Skill、Skill 新增/修改提议审批、目标过期与已应用处理、旧内联 Skill 迁移、角色改派、预设切换重绑、团队 API 和删除兜底的集成测试。 |

插件不需要 npm 运行时依赖；Host 只使用 Node 内置模块和 DSH 服务。数据交换使用同源的 `/plugin-api/project-agents` 路由，页面沿用 DSH 的主题 token 与语言服务。

Worker 与主 Agent 共用 Project 预设，角色层决定它实际可见的工具；共享预设提供项目执行常用的文件、终端/后台任务、网络、技能、任务清单和交付工具。若项目需要文档渲染、定时任务或 DSH 管理工具，可以在 `cordis.patch.yml` 的 Project 预设中增加对应工具，并在 `roles.js` 的 `TOOL_CATALOG` 中同步登记，角色库页面才会把它们作为可选权限展示。

## 兼容性

兼容性目标见 `package.json` 的 `engines.dsh`（`^0.4.0-rc.1`）；当前已在 DSH `0.4.0-rc.1` 上加载运行。该版本修复了 workspace 环境目录解析与 `conversation.view` 布局，并核对了子 Agent 启动、通信和模型调用契约。Host 使用了 `ctx.tools`、`ctx.skills`、`ctx.subagents`、`ctx.agents`、`ctx.systemPrompt`、`ctx.webServer`、可选的 `ctx.workspaceRegistry`、`ctx.sessionQuery`、`ctx.llm` 和 `ctx.agentTeams` 服务；Web Client 使用了 `uiWorkspace` 服务以及会话面板 section 槽位。

## 开发与测试

本插件没有 npm 运行时依赖；Host 只使用 Node 内置模块和 DSH 公共 API。克隆仓库后可直接运行：

```bash
npm test
npm run check
```

测试使用模拟的 DSH Host/Client 环境，不需要启动 DSH。

## 反馈

问题、建议或兼容性反馈请提交到 [GitHub Issues](https://github.com/zarcc3/dsh-project-agents/issues)。

## 许可证

[MIT](LICENSE) © 2026 zarcc3
