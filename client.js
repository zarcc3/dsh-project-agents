/**
 * Web Client half: the “当前团队” session tab, its Session panel section, and
 * the “角色库” top-level sidebar panel. Data comes from the Host plugin's
 * same-origin management API; no Harness Client package is imported.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-project-agents',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      useCallback,
      useEffect,
      useId,
      useRef,
      useState,
    } = React

    const NS = 'project-agents'
    const API = '/plugin-api/project-agents'
    const ROLE_PANEL_ID = 'project-roles'
    const NEW_ROLE = '__new__'
    const PROJECT_STORAGE_KEY = 'dsh-project-agents:selected-project'
    const DRAFT_STORAGE_KEY = 'dsh-project-agents:draft:v1'

    const zh = {
      'team.nav': '当前团队',
      'team.pageTitle': '当前团队',
      'team.pageSubtitle': '查看主 Agent 与 Worker；改派角色或切换模型。角色在侧边栏「角色库」中维护。',
      'team.notProject': '当前会话不是 Project 模式，没有项目团队。新建会话请选择“Project · 主 Agent”。',
      'team.role': '角色',
      'team.model': '模型',
      'team.lead': '主 Agent',
      'team.empty': '还没有子 Agent。主 Agent 会在需要时创建项目 Worker。',
      'team.hint': '每个 Worker 的左侧下拉用于改派角色，右侧下拉用于设置模型。改派到带默认模型的角色时会同时切换模型；Agent 名称和 DSH 预设保持不变。',
      'team.applyHint': '改动在 Worker 的下一次模型步生效；空闲的 Worker 需要收到新消息后才会继续。角色提示词和工具权限在侧边栏「角色库」中修改。',
      'team.unassigned': '未分配',
      'team.noModel': '未记录模型',
      'team.running': '运行中',
      'team.idle': '空闲',
      'team.inactive': '未运行',
      'team.roleChanged': '已将 {name} 改派为 {role}。',
      'team.roleAndModelChanged': '已将 {name} 改派为 {role}，并切换了角色默认模型。',
      'team.modelChanged': '已更新 {name} 的模型。',
      'team.updatingRole': '正在改派角色…',
      'team.updatingModel': '正在切换模型…',
      'team.retry': '重试',
      'team.error': '无法加载当前团队：{message}',
      'team.unassignedHint': '这个 Worker 没有角色分配记录，无法在这里改派。',
      'team.openConversation': '打开对话',
      'team.openConversationAria': '打开 {name} 的对话',

      'roles.nav': '角色库',
      'roles.title': '角色库',
      'roles.subtitle': '管理项目角色、主 Agent Skill 配置和所有项目共享的全局 Skill 库。',
      'roles.project': '项目',
      'roles.projectsEmpty': '还没有可管理的项目。请先在侧边栏打开或创建一个工作区。',
      'roles.refreshProjects': '刷新项目',
      'roles.refresh': '刷新',
      'roles.loading': '正在加载角色库…',
      'roles.loadError': '加载角色库失败：{message}',
      'roles.retry': '重试',
      'roles.listTitle': '角色',
      'roles.new': '新建角色',
      'roles.newTitle': '新角色',
      'roles.newItemDesc': '填写名称、提示词和能力',
      'roles.roleId': '角色 ID',
      'roles.roleIdNew': '保存时生成',
      'roles.name': '名称',
      'roles.namePlaceholder': '例如：后端开发',
      'roles.description': '说明',
      'roles.descriptionPlaceholder': '这个角色适合什么任务？',
      'roles.instructions': '角色提示词',
      'roles.instructionsPlaceholder': '描述这个角色的职责、工作方式、约束和交付标准。',
      'roles.skills': 'Skills',
      'roles.skillsCopy': '复制 Skill',
      'roles.skillsNeedSkillTool': '当前角色没有启用 `skill` 工具；该角色自身的这些 Skill 不会提供给 Worker。请在“工具权限”中勾选 `skill`。',
      'roles.skillsCopyTitle': '复制 Skill 到当前角色',
      'roles.skillsCopyHint': '按角色和主 Agent 配置列出全局 Skill。选择后只会在当前角色记录名称索引，保存角色后生效；不会复制或修改全局内容。',
      'roles.skillsCopyConfirm': '添加所选',
      'roles.skillsCopyEmpty': '全局 Skill 库还没有可用 Skill。',
      'roles.skillsUnassigned': '当前项目未引用的 Skill',
      'roles.skillInRole': '已在当前角色',
      'roles.currentRole': '当前角色',
      'roles.skillEdit': '编辑',
      'roles.skillEditAria': '编辑全局 Skill {name}',
      'roles.skillEditTitle': '编辑全局 Skill',
      'roles.skillEditHint': '这里修改的是该名称的全局 Skill 内容；保存后所有引用它的角色、主 Agent 和 Worker 都会使用新内容，Worker 在下一步生效。',
      'roles.skillRemove': '删除',
      'roles.skillRemoveAria': '从当前角色移除 Skill {name}',
      'roles.skillRemoveHint': '从当前角色移除；保存角色后生效。',
      'roles.skillMissing': '全局 Skill 库中找不到这个 Skill。',
      'roles.skillSaved': 'Skill 全局内容已更新。',
      'roles.skillName': 'Skill 名称',
      'roles.skillDescription': '何时使用',
      'roles.skillDescriptionPlaceholder': '一句话说明这个 Skill 的适用场景。',
      'roles.skillInstructions': 'Skill 指引',
      'roles.skillInstructionsPlaceholder': '写下可执行的步骤、路径、命令、约束和用户偏好的做法。可以只适用于本机或本项目。',
      'roles.skillInstructionsHint': 'Worker 加载后会按这段指引执行；只写这个 Skill 的具体做法，不要重复角色提示词。',
      'roles.skillNameEmpty': '第 {index} 个 Skill 需要填写名称。',
      'roles.skillNameInvalid': '第 {index} 个 Skill 的名称只能包含小写字母、数字和连字符（kebab-case）。',
      'roles.skillNameLong': '第 {index} 个 Skill 的名称不能超过 {max} 个字符。',
      'roles.skillNameDuplicate': 'Skill 名称不能重复：{name}。',
      'roles.skillDescriptionRequired': 'Skill 需要填写使用场景。',
      'roles.skillDescriptionLong': 'Skill 的使用场景不能超过 {max} 个字符。',
      'roles.skillInstructionsRequired': 'Skill 需要填写指引。',
      'roles.skillInstructionsLong': 'Skill 的指引不能超过 {max} 个字符。',
      'roles.closeModal': '关闭',
      'roles.tabsLabel': '角色库页面',
      'roles.tabRoles': '角色',
      'roles.tabLead': '主 Agent',
      'roles.tabLibrary': '全局 Skill',
      'roles.leadTitle': '主 Agent Skills',
      'roles.leadInheritBadge': '所有子 Agent 自动继承',
      'roles.leadCopyTitle': '把 Skill 配置给主 Agent',
      'roles.leadCopyHint': '选择要加入主 Agent 的全局 Skill；所有子 Agent 会自动继承这些 Skill。',
      'roles.leadInLead': '已在主 Agent',
      'roles.leadRemove': '移除',
      'roles.leadRemoveAria': '从主 Agent 移除 Skill {name}',
      'roles.leadRemoveHint': '从主 Agent 移除；其子 Agent 也不再继承。',
      'roles.leadSaved': '主 Agent 的 Skills 已更新。',
      'roles.leadSaveError': '更新主 Agent Skills 失败：{message}',
      'roles.globalTitle': '全局 Skill 库',
      'roles.globalHint': '所有项目共享的 Skill 内容。编辑会更新全局内容；删除会从所有已知项目的角色和主 Agent 配置中移除引用，并同步受影响的主 Agent 与 Worker。',
      'roles.globalEmpty': '全局 Skill 库还没有 Skill。',
      'roles.globalLoading': '正在加载全局 Skill 库…',
      'roles.globalLoadError': '加载全局 Skill 库失败：{message}',
      'roles.globalIncomplete': '部分已知项目的状态读取失败，引用和待审批提议列表可能不完整；删除时如果仍无法读取，操作会中止。请修复后刷新重试。',
      'roles.skillNew': '新建 Skill',
      'roles.skillCreateTitle': '新建全局 Skill',
      'roles.skillCreateHint': '名称创建后不可修改；Skill 保存在全局库中，所有项目共享。',
      'roles.skillNameExample': '例如 release-checklist',
      'roles.skillCreateNameRequired': '请填写 Skill 名称。',
      'roles.skillCreateNameInvalid': 'Skill 名称只能包含小写字母、数字和连字符（kebab-case），最多 {max} 个字符。',
      'roles.skillCreated': 'Skill 已创建。',
      'roles.skillDeleted': 'Skill 已删除。',
      'roles.skillDeletedSummary': '已删除 Skill“{name}”。已清理 {projects} 个项目、{roles} 个角色引用、{leads} 个主 Agent 配置和 {proposals} 条待审批修改提议。',
      'roles.skillDeleteGlobalAria': '从全局库删除 Skill {name}',
      'roles.skillDeleteGlobalAction': '删除全局',
      'roles.skillDeleteGlobalTitle': '删除全局 Skill',
      'roles.skillDeleteGlobalConfirm': '删除全局 Skill',
      'roles.skillDeleteGlobalBody': '将从全局 Skill 库删除“{name}”。确认后会清理所有已知项目中的角色引用、主 Agent 配置和待审批修改提议，并同步受影响的主 Agent 与 Worker。此操作不可撤销。',
      'roles.skillDeleteGlobalUsedTitle': '引用它的角色（{count}）：',
      'roles.skillDeleteGlobalLeadTitle': '配置它的主 Agent（{count}）：',
      'roles.skillDeleteGlobalLeadNote': '移除后，这些主 Agent 对应的子 Agent 也不再继承该 Skill。',
      'roles.skillDeleteGlobalProposalsIntro': '将同时丢弃 {count} 条待审批的修改提议：',
      'roles.skillDeleteGlobalCreateNote': '待审批的新增 Skill 提议不受影响。',
      'roles.skillUsedBy': '{count} 个角色引用',
      'roles.skillLeadUsedBy': '主 Agent 在 {count} 个项目中配置',
      'roles.skillUnused': '当前没有被已知项目角色或主 Agent 引用',
      'roles.skillPendingModifications': '有 {count} 条待审批修改提议',
      'roles.skillDeleteError': '删除 Skill 失败：{message}',
      'roles.tools': '工具权限',
      'roles.allTools': '全部可用工具',
      'roles.allToolsHint': '勾选后可使用项目 Worker 的全部工具。',
      'roles.toolsSummaryAll': '全部',
      'roles.toolsSummaryCount': '已选 {count} 项',
      'roles.toolsAllOffHint': '取消勾选后可逐项选择工具。',
      'roles.toolsAlways': '始终启用',
      'roles.toolsAlwaysHint': '协作工具 send_message、list_agents、wait_agent、team_task_*、project_propose_skill 和 project_propose_skill_update 始终启用，不随角色移除。',
      'roles.model': '默认模型',
      'roles.modelInherit': '不指定（继承主 Agent）',
      'roles.modelHint': '新建 Worker 或把 Worker 改派到此角色时使用；修改这里不会追溯已绑定的 Worker。',
      'roles.modelUnavailable': '当前没有发现可用模型；仍可编辑角色提示词和工具权限。',
      'roles.save': '保存',
      'roles.saving': '保存中…',
      'roles.deleting': '删除中…',
      'roles.reset': '撤销修改',
      'roles.cancelNew': '取消新建',
      'roles.delete': '删除角色',
      'roles.deleteLast': '至少保留一个角色。',
      'roles.confirmDelete': '删除后，绑定该角色的 Worker 会改用“{role}”。确定删除？',
      'roles.confirmDeleteButton': '确认删除',
      'roles.confirmCancel': '取消',
      'roles.saved': '角色已保存。',
      'roles.created': '角色已创建。',
      'roles.deleted': '角色已删除。',
      'roles.deletedReassigned': '角色已删除，{count} 条 Worker 角色分配已改用备用角色。',
      'roles.saveError': '保存失败：{message}',
      'roles.deleteError': '删除失败：{message}',
      'roles.validationName': '请填写角色名称。',
      'roles.validationNameLong': '角色名称不能超过 {max} 个字符。',
      'roles.validationDescriptionLong': '角色说明不能超过 {max} 个字符。',
      'roles.validationInstructions': '请填写角色提示词。',
      'roles.validationInstructionsLong': '角色提示词不能超过 {max} 个字符。',
      'roles.validationTools': '请至少选择一个工具，或勾选“全部工具”。',
      'roles.unsavedHint': '有未保存的修改。请先保存或撤销，再切换角色、项目或页面。',
      'roles.unsaved': '未保存',
      'roles.draftRestored': '已恢复上次未保存的修改。',
      'roles.noRoles': '这个项目还没有角色。',
    }

    const en = {
      'team.nav': 'Current team',
      'team.pageTitle': 'Current team',
      'team.pageSubtitle': 'View the lead and its workers; reassign roles or switch models. Maintain roles in the Role library sidebar entry.',
      'team.notProject': 'This session is not in Project mode and has no project team. Start a new session with “Project · 主 Agent”.',
      'team.role': 'Role',
      'team.model': 'Model',
      'team.lead': 'Lead',
      'team.empty': 'No subagents yet. The lead creates project workers when needed.',
      'team.hint': 'On each worker, the left dropdown changes its role and the right one sets its model. Assigning a role with a default model also switches the model; the agent name and DSH preset stay the same.',
      'team.applyHint': 'Changes apply at the worker\'s next model step; an idle worker continues only after it receives a new message. Edit role prompts and tool access in the Role library sidebar entry.',
      'team.unassigned': 'Unassigned',
      'team.noModel': 'No model recorded',
      'team.running': 'Running',
      'team.idle': 'Idle',
      'team.inactive': 'Inactive',
      'team.roleChanged': 'Changed {name} to {role}.',
      'team.roleAndModelChanged': 'Changed {name} to {role} and switched to the role\'s default model.',
      'team.modelChanged': 'Updated the model for {name}.',
      'team.updatingRole': 'Changing role…',
      'team.updatingModel': 'Switching model…',
      'team.retry': 'Retry',
      'team.error': 'Could not load the current team: {message}',
      'team.unassignedHint': 'This worker has no role assignment record and cannot be reassigned here.',
      'team.openConversation': 'Open conversation',
      'team.openConversationAria': 'Open conversation with {name}',

      'roles.nav': 'Role library',
      'roles.title': 'Role library',
      'roles.subtitle': 'Manage project roles, main-Agent skills, and the global skill library shared by all projects.',
      'roles.project': 'Project',
      'roles.projectsEmpty': 'No projects yet. Open or create a workspace in the sidebar first.',
      'roles.refreshProjects': 'Refresh projects',
      'roles.refresh': 'Refresh',
      'roles.loading': 'Loading the role library…',
      'roles.loadError': 'Could not load the role library: {message}',
      'roles.retry': 'Retry',
      'roles.listTitle': 'Roles',
      'roles.new': 'New role',
      'roles.newTitle': 'New role',
      'roles.newItemDesc': 'Set name, prompt, and capabilities',
      'roles.roleId': 'Role ID',
      'roles.roleIdNew': 'Generated on save',
      'roles.name': 'Name',
      'roles.namePlaceholder': 'For example: Backend developer',
      'roles.description': 'Description',
      'roles.descriptionPlaceholder': 'What kind of work is this role for?',
      'roles.instructions': 'Role instructions',
      'roles.instructionsPlaceholder': 'Describe this role\'s responsibilities, working style, constraints, and definition of done.',
      'roles.skills': 'Skills',
      'roles.skillsCopy': 'Copy skills',
      'roles.skillsNeedSkillTool': 'This role does not allow the `skill` tool, so its own skills are not exposed to Workers. Enable `skill` under Tool access.',
      'roles.skillsCopyTitle': 'Copy skills into this role',
      'roles.skillsCopyHint': 'Global skills are grouped by role and main-Agent configuration. Selecting one only records its name index in the current role; save the role to apply. It does not copy or modify the global content.',
      'roles.skillsCopyConfirm': 'Add selected',
      'roles.skillsCopyEmpty': 'The global skill library is empty.',
      'roles.skillsUnassigned': 'Skills not referenced in this project',
      'roles.skillInRole': 'Already in this role',
      'roles.currentRole': 'current role',
      'roles.skillEdit': 'Edit',
      'roles.skillEditAria': 'Edit global skill {name}',
      'roles.skillEditTitle': 'Edit global skill',
      'roles.skillEditHint': 'This edits the global content for this skill name. After saving, every role, main Agent, and Worker referencing it uses the new content; Workers receive it at their next step.',
      'roles.skillRemove': 'Delete',
      'roles.skillRemoveAria': 'Remove skill {name} from the current role',
      'roles.skillRemoveHint': 'Remove from the current role; save the role to apply.',
      'roles.skillMissing': 'This skill is missing from the global library.',
      'roles.skillSaved': 'Global skill content updated.',
      'roles.skillName': 'Skill name',
      'roles.skillDescription': 'When to use',
      'roles.skillDescriptionPlaceholder': 'One sentence describing when this skill applies.',
      'roles.skillInstructions': 'Skill instructions',
      'roles.skillInstructionsPlaceholder': 'Describe concrete steps, paths, commands, constraints, and the user’s preferred approach. It can be specific to this machine or project.',
      'roles.skillInstructionsHint': 'Workers follow this text after loading the skill; include concrete steps and do not repeat the role prompt.',
      'roles.skillNameEmpty': 'Skill {index} needs a name.',
      'roles.skillNameInvalid': 'Skill {index} name must use lowercase letters, digits, and hyphens (kebab-case).',
      'roles.skillNameLong': 'Skill {index} name must be at most {max} characters.',
      'roles.skillNameDuplicate': 'Skill names must be unique: {name}.',
      'roles.skillDescriptionRequired': 'Enter a “when to use” description for this skill.',
      'roles.skillDescriptionLong': 'Skill description must be at most {max} characters.',
      'roles.skillInstructionsRequired': 'Enter instructions for this skill.',
      'roles.skillInstructionsLong': 'Skill instructions must be at most {max} characters.',
      'roles.closeModal': 'Close',
      'roles.tabsLabel': 'Role library pages',
      'roles.tabRoles': 'Roles',
      'roles.tabLead': 'Main agent',
      'roles.tabLibrary': 'Global skills',
      'roles.leadTitle': 'Main Agent skills',
      'roles.leadInheritBadge': 'All sub-agents inherit these',
      'roles.leadCopyTitle': 'Add skills to the main Agent',
      'roles.leadCopyHint': 'Choose global skills for the main Agent; all sub-agents inherit them automatically.',
      'roles.leadInLead': 'Already in the main Agent',
      'roles.leadRemove': 'Remove',
      'roles.leadRemoveAria': 'Remove skill {name} from the main Agent',
      'roles.leadRemoveHint': 'Remove from the main Agent; its sub-agents stop inheriting it.',
      'roles.leadSaved': 'Main Agent skills updated.',
      'roles.leadSaveError': 'Failed to update main Agent skills: {message}',
      'roles.globalTitle': 'Global skill library',
      'roles.globalHint': 'Skills shared by all projects. Editing updates the global content; deleting removes the reference from roles and main-Agent configurations in every known project and syncs affected main Agents and Workers.',
      'roles.globalEmpty': 'The global skill library has no skills yet.',
      'roles.globalLoading': 'Loading the global skill library…',
      'roles.globalLoadError': 'Failed to load the global skill library: {message}',
      'roles.globalIncomplete': 'Some known projects could not be read, so references and pending proposals may be incomplete. Deletion aborts if a project is still unreadable. Fix the issue and refresh to retry.',
      'roles.skillNew': 'New skill',
      'roles.skillCreateTitle': 'New global skill',
      'roles.skillCreateHint': 'The name cannot be changed after creation. The skill is stored in the global library and shared by all projects.',
      'roles.skillNameExample': 'e.g. release-checklist',
      'roles.skillCreateNameRequired': 'Enter a skill name.',
      'roles.skillCreateNameInvalid': 'Skill name must use lowercase letters, digits, and hyphens (kebab-case), at most {max} characters.',
      'roles.skillCreated': 'Skill created.',
      'roles.skillDeleted': 'Skill deleted.',
      'roles.skillDeletedSummary': 'Deleted “{name}”. Removed {projects} project(s), {roles} role reference(s), {leads} main-Agent configuration(s), and {proposals} pending modification proposal(s).',
      'roles.skillDeleteGlobalAria': 'Delete skill {name} from the global library',
      'roles.skillDeleteGlobalAction': 'Delete globally',
      'roles.skillDeleteGlobalTitle': 'Delete global skill',
      'roles.skillDeleteGlobalConfirm': 'Delete global skill',
      'roles.skillDeleteGlobalBody': 'This will delete “{name}” from the global skill library, remove role references and main-Agent configurations across all known projects, discard pending modification proposals, and sync affected main Agents and Workers. This cannot be undone.',
      'roles.skillDeleteGlobalUsedTitle': 'Referenced by ({count}):',
      'roles.skillDeleteGlobalLeadTitle': 'Main Agents using it ({count}):',
      'roles.skillDeleteGlobalLeadNote': 'After removal, sub-agents of these main Agents no longer inherit this skill.',
      'roles.skillDeleteGlobalProposalsIntro': 'This will also discard {count} pending modification proposal(s):',
      'roles.skillDeleteGlobalCreateNote': 'Pending new-skill proposals are not affected.',
      'roles.skillUsedBy': 'Used by {count} roles',
      'roles.skillLeadUsedBy': 'Configured for the main Agent in {count} project(s)',
      'roles.skillUnused': 'Not referenced by any known project role or main Agent',
      'roles.skillPendingModifications': '{count} pending modification proposal(s)',
      'roles.skillDeleteError': 'Failed to delete skill: {message}',
      'roles.tools': 'Tool access',
      'roles.allTools': 'All available tools',
      'roles.allToolsHint': 'Allow every project worker tool.',
      'roles.toolsSummaryAll': 'All',
      'roles.toolsSummaryCount': '{count} selected',
      'roles.toolsAllOffHint': 'Uncheck to choose tools individually.',
      'roles.toolsAlways': 'Always on',
      'roles.toolsAlwaysHint': 'The collaboration tools send_message, list_agents, wait_agent, team_task_*, project_propose_skill, and project_propose_skill_update are always available and cannot be removed by a role.',
      'roles.model': 'Default model',
      'roles.modelInherit': 'None (inherit from lead)',
      'roles.modelHint': 'Used when creating a worker or reassigning one to this role; changing it here does not retroactively update bound workers.',
      'roles.modelUnavailable': 'No models are available right now; role prompts and tool access can still be edited.',
      'roles.save': 'Save',
      'roles.saving': 'Saving…',
      'roles.deleting': 'Deleting…',
      'roles.reset': 'Reset',
      'roles.cancelNew': 'Cancel new role',
      'roles.delete': 'Delete role',
      'roles.deleteLast': 'At least one role must remain.',
      'roles.confirmDelete': 'Deleting this role moves workers bound to it to “{role}”. Delete it?',
      'roles.confirmDeleteButton': 'Delete',
      'roles.confirmCancel': 'Cancel',
      'roles.saved': 'Role saved.',
      'roles.created': 'Role created.',
      'roles.deleted': 'Role deleted.',
      'roles.deletedReassigned': 'Role deleted; {count} worker role assignments now use the fallback role.',
      'roles.saveError': 'Could not save: {message}',
      'roles.deleteError': 'Could not delete: {message}',
      'roles.validationName': 'Enter a role name.',
      'roles.validationNameLong': 'The role name must be at most {max} characters.',
      'roles.validationDescriptionLong': 'The description must be at most {max} characters.',
      'roles.validationInstructions': 'Enter role instructions.',
      'roles.validationInstructionsLong': 'Role instructions must be at most {max} characters.',
      'roles.validationTools': 'Select at least one tool, or check “All available tools”.',
      'roles.unsavedHint': 'There are unsaved changes. Save or reset them before switching roles, projects, or pages.',
      'roles.unsaved': 'Unsaved',
      'roles.draftRestored': 'Restored unsaved changes from your last visit.',
      'roles.noRoles': 'This project has no roles yet.',
    }

    const CSS = [
      '.pa-main{box-sizing:border-box;width:100%;height:100%;overflow:auto;padding:24px 28px 36px}',
      '.pa-page{display:flex;flex-direction:column;gap:16px;width:100%;max-width:1040px;margin:0 auto;container-type:inline-size;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.pa-rolesHeader{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}',
      '.pa-rolesHeaderText{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}',
      '.pa-rolesHeaderActions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}',
      '.pa-pageTabs{display:flex;align-items:center;gap:4px;padding:4px;width:fit-content;max-width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
      '.pa-pageTab{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);padding:6px 12px;font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}',
      '.pa-pageTab:hover{color:var(--dsw-alias-label-primary)}',
      '.pa-pageTab.is-active{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-weight:600}',
      '.pa-pageTab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.pa-libraryPage{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.pa-libraryToolbar{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;min-width:0;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}',
        '.pa-libraryHeading{display:flex;flex-direction:column;gap:4px;min-width:0}',
        '.pa-leadTitleRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}',
        '.pa-libraryTitle{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.pa-libraryActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.pa-skillUsage{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.pa-usageList{margin:0;padding-left:18px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.pa-projectPicker{display:flex;align-items:center;gap:6px;min-width:0}',
      '.pa-projectPicker .pa-label{flex:none}',
      '.pa-projectPicker .pa-select{width:auto;min-width:210px;max-width:320px}',
      '.pa-view{position:relative;isolation:isolate;z-index:1;display:flex;flex-direction:column;flex:1 1 0;box-sizing:border-box;width:100%;min-height:0;margin-block:1px calc(-1 * var(--dsh-composer-height, 152px));overflow:hidden;background:var(--dsw-alias-bg-base)}',
      '.pa-viewScroll{flex:1 1 auto;min-height:0;box-sizing:border-box;overflow:auto;padding:18px 20px 28px}',
      '.pa-viewInner{display:flex;flex-direction:column;gap:12px;width:100%;max-width:860px;margin:0 auto;min-width:0}',
      '[data-conversation-scroll]:has([data-project-team-view]) > [data-composer-seat]{display:none!important}',
      '.pa-title{margin:0;font-size:20px;font-weight:500;line-height:28px}',
      '.pa-subtitle{margin:0;max-width:760px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.pa-card{display:flex;flex-direction:column;gap:14px;padding:18px 20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);min-width:0}',
      '.pa-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.pa-fieldRow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:12px}',
      '.pa-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pa-input,.pa-select,.pa-textarea{box-sizing:border-box;width:100%;min-width:0;min-height:32px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;outline:none}',
      '.pa-textarea{resize:vertical;min-height:160px;line-height:19px}',
      '.pa-roleInstructions{min-height:100px}',
      '.pa-input:focus,.pa-select:focus,.pa-textarea:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.pa-input:focus-visible,.pa-select:focus-visible,.pa-textarea:focus-visible,.pa-btn:focus-visible,.pa-roleItem:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.pa-input:disabled,.pa-select:disabled,.pa-textarea:disabled{opacity:.58}',
      '.pa-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pa-hint.is-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.pa-hintRow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.pa-counter{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;font-variant-numeric:tabular-nums}',
      '.pa-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all;user-select:text}',
      '.pa-layout{display:grid;grid-template-columns:minmax(190px,230px) minmax(0,1fr);gap:16px;align-items:start}',
      '.pa-sidebar{display:flex;flex-direction:column;gap:10px;min-width:0}',
      '.pa-listHeading{display:flex;align-items:center;gap:6px;padding:0 2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-weight:600}',
      '.pa-countBadge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500}',
      '.pa-roleList{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.pa-roleItem{display:flex;flex-direction:column;gap:2px;width:100%;padding:8px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;min-width:0}',
      '.pa-roleItem:not(.is-static):hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.pa-roleItem:disabled{opacity:.55;cursor:default}',
      '.pa-roleItem.is-selected{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
      '.pa-roleItem.is-static{cursor:default}',
      '.pa-roleItemName{font-size:12px;line-height:18px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pa-roleItemDesc{display:-webkit-box;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;-webkit-line-clamp:1;-webkit-box-orient:vertical}',
      '.pa-badge{display:inline-flex;align-items:center;min-height:18px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;white-space:nowrap}',
      '.pa-editorHeader{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.pa-editorTitle{margin:0;font-size:15px;line-height:22px;font-weight:600}',
      '.pa-editorBadge{margin-left:8px;vertical-align:middle}',
      '.pa-roleId{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
      '.pa-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
      '.pa-btn{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);padding:4px 12px;font:inherit;font-size:12px;line-height:20px;cursor:pointer;white-space:nowrap}',
      '.pa-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)}',
      '.pa-btn:disabled{opacity:.5;cursor:default}',
      '.pa-btnPrimary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      '.pa-btnPrimary:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);filter:brightness(.96)}',
      '.pa-btnDanger{color:var(--dsw-alias-state-error-primary)}',
      '.pa-btnDanger:hover:not(:disabled){border-color:var(--dsw-alias-state-error-primary)}',
      '.pa-btnGhost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary)}',
      '.pa-btnGhost:hover:not(:disabled){border-color:transparent;color:var(--dsw-alias-label-primary)}',
      '.pa-btnGhost.pa-btnDanger{color:var(--dsw-alias-state-error-primary)}',
      '.pa-btnGhost.pa-btnDanger:hover:not(:disabled){border-color:transparent;color:var(--dsw-alias-state-error-primary)}',
      '.pa-pushRight{margin-left:auto}',
      '.pa-modelField{max-width:420px}',
      '.pa-fold{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base);min-width:0}',
      '.pa-foldSummary{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;cursor:pointer;list-style:none;outline:none}',
      '.pa-foldSummary::-webkit-details-marker{display:none}',
      '.pa-foldSummary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.pa-foldSummary:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.pa-foldTitle{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.pa-foldMeta{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;white-space:nowrap}',
      '.pa-foldChevron{flex:none;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:16px;transition:transform .15s}',
      '.pa-fold[open] .pa-foldChevron{transform:rotate(90deg)}',
      '.pa-foldBody{display:flex;flex-direction:column;gap:8px;padding:10px;border-top:1px solid var(--dsw-alias-border-l1);min-width:0}',
      '.pa-notice{padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;font-size:12px;line-height:18px;word-break:break-word}',
      '.pa-notice.is-error{color:var(--dsw-alias-state-error-primary)}',
      '.pa-notice.is-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.pa-notice.is-success{color:var(--dsw-alias-state-success-primary)}',
      '.pa-checks{display:flex;flex-direction:column;gap:7px;min-width:0}',
      '.pa-check{display:flex;align-items:flex-start;gap:7px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0}',
      '.pa-check input{flex:none;width:14px;height:14px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}',
      '.pa-check.is-disabled{color:var(--dsw-alias-label-secondary)}',
      '.pa-check.is-disabled input{cursor:default}',
      '.pa-toolGroups{display:flex;flex-direction:column;gap:10px;padding-top:2px}',
      '.pa-toolGroup{display:flex;flex-direction:column;gap:5px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);min-width:0}',
      '.pa-toolGroupTitle{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.pa-toolGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px}',
      '.pa-skillsHead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.pa-skillList{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.pa-skillRow{display:flex;align-items:flex-start;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}',
      '.pa-skillDetails{flex:1;min-width:0}',
      '.pa-skillSummary{display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:pointer;list-style:none;outline:none}',
      '.pa-skillSummary::-webkit-details-marker{display:none}',
      '.pa-skillSummary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.pa-skillSummary:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.pa-skillChevron{flex:none;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:16px;transition:transform .15s}',
      '.pa-skillDetails[open] .pa-skillChevron{transform:rotate(90deg)}',
      '.pa-skillName{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.pa-skillBody{display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pa-skillDescriptionText{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.pa-skillInstructions{margin:0;padding:8px;border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto}',
      '.pa-skillInstructions:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.pa-skillActions{flex:none;display:flex;align-items:flex-start;gap:2px;padding:4px 4px 0 0}',
      '.pa-skillActions .pa-btn{padding:2px 6px;line-height:18px}',
      '.pa-skillDescription{min-height:64px;line-height:18px}',
      '.pa-skillTextarea{min-height:96px}',
      '.pa-copyGroup{display:flex;flex-direction:column;gap:5px;min-width:0;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pa-copyGroupTitle{display:flex;align-items:center;gap:6px;font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.pa-copyGroupItems{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.pa-copySkillText{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.pa-copySkillName{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.pa-copySkillDesc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.pa-modalRoot{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}',
      '.pa-modalMask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}',
      '.pa-modal{position:relative;z-index:1;display:flex;flex-direction:column;width:min(720px,100%);max-height:min(82vh,780px);overflow:hidden;border:0;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);outline:none}',
      '.pa-modalHead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px 8px}',
      '.pa-modalTitle{margin:0;font-size:16px;line-height:22px;font-weight:600}',
      '.pa-modalClose{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:20px;line-height:1;cursor:pointer}',
      '.pa-modalClose:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.pa-modalClose:disabled{opacity:.4;cursor:default}',
      '.pa-modalClose:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.pa-modalBody{display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;padding:8px 18px 14px}',
      '.pa-modalFooter{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 18px 16px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pa-modalCode{display:inline-block;align-self:flex-start;padding:3px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.pa-confirm{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px}',
      '.pa-divider{height:1px;margin:2px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pa-empty{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:16px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.pa-team{display:flex;flex-direction:column;gap:6px;min-width:0;color:var(--dsw-alias-label-primary);font-size:12px}',
      '.pa-teamLead{display:flex;align-items:center;gap:6px;min-width:0;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}',
      '.pa-member{display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
      '.pa-memberHead{display:flex;align-items:center;gap:6px;min-width:0}',
      '.pa-memberLabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-dot{flex:none;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-state-idle-primary)}',
      '.pa-dot.is-running{background:var(--dsw-alias-state-success-primary)}',
      '.pa-dot.is-idle{background:var(--dsw-alias-state-idle-primary)}',
      '.pa-dot.is-inactive{background:var(--dsw-alias-state-idle-primary)}',
      '.pa-memberName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;font-weight:600}',
      '.pa-statusText{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;white-space:nowrap}',
      '.pa-statusText.is-busy{color:var(--dsw-alias-brand-primary)}',
      '.pa-statusList{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.pa-statusRole{flex:none;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-agentRow{display:flex;align-items:flex-start;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}',
      '.pa-agentDetails{flex:1;min-width:0}',
      '.pa-agentStatic{display:flex;align-items:center;gap:6px;flex:1;min-width:0;padding:6px 8px}',
      '.pa-agentSummary{display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:pointer;list-style:none;outline:none}',
      '.pa-agentSummary::-webkit-details-marker{display:none}',
      '.pa-agentSummary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.pa-agentSummary:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.pa-agentChevron{flex:none;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:16px;transition:transform .15s}',
      '.pa-agentDetails[open] .pa-agentChevron{transform:rotate(90deg)}',
      '.pa-agentBody{display:flex;flex-direction:column;gap:5px;min-width:0;padding:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pa-agentOpen{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin:4px 4px 0 0;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.pa-agentOpen:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.pa-agentOpen:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      'aside[data-session-panel]:has([data-project-team-section]) > [data-session-panel-section="subagents"]{display:none!important}',
      '.pa-taskTitleList{display:flex;flex-direction:column;gap:4px;margin:0;padding:0 0 0 16px;list-style:disc;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}',
      '.pa-taskTitle{overflow-wrap:anywhere}',
      '.pa-modelText{flex:none;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-memberControls{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px;min-width:0}',
      '.pa-memberControls .pa-select{min-height:28px;padding:2px 6px;font-size:11px;line-height:18px;border-radius:7px}',
      '.pa-teamHint{margin:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-teamEmpty{margin:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-teamLoading{margin:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.pa-teamNotice{padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;font-size:11px;line-height:16px;word-break:break-word}',
      '.pa-teamNotice.is-error{color:var(--dsw-alias-state-error-primary)}',
      '.pa-teamNotice.is-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.pa-teamNotice.is-success{color:var(--dsw-alias-state-success-primary)}',
      '@container (max-width:700px){.pa-layout{grid-template-columns:minmax(0,1fr)}.pa-fieldRow{grid-template-columns:minmax(0,1fr)}.pa-toolGrid{grid-template-columns:minmax(0,1fr)}}',
      '@media (max-width:760px){.pa-main{padding:16px 14px 24px}.pa-layout{grid-template-columns:minmax(0,1fr)}.pa-fieldRow{grid-template-columns:minmax(0,1fr)}.pa-toolGrid{grid-template-columns:minmax(0,1fr)}.pa-rolesHeaderActions{justify-content:flex-start}.pa-projectPicker{flex:1;min-width:180px}.pa-projectPicker .pa-select{flex:1;min-width:0;max-width:none}}',
    ].join('')

    function currentLang(ctx) {
      const active = String(ctx.locale.getLocale()?.active ?? 'zh')
      return active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }

    function useLocaleRevision(ctx) {
      const [, setRevision] = useState(0)
      useEffect(() => {
        let active = true
        const dispose = ctx.locale.subscribe(() => {
          if (active) setRevision(value => value + 1)
        })
        return () => {
          active = false
          dispose()
        }
      }, [ctx])
    }

    function pickLabel(value, lang) {
      if (!value) return ''
      if (typeof value === 'string') return value
      return value[lang] || value.en || value.zh || ''
    }

    function allConfigurableToolNames(catalog) {
      return (catalog || [])
        .filter(group => group.fixed !== true)
        .flatMap(group => (group.tools || []).map(tool => tool.name))
    }

    function modelKey(model) {
      return model?.provider && model?.model ? `${model.provider}::${model.model}` : ''
    }

    function parseModelKey(value) {
      const separator = value.indexOf('::')
      if (separator < 0) return null
      return {
        provider: value.slice(0, separator),
        model: value.slice(separator + 2),
      }
    }

    function modelLabel(model, groups, lang, noneLabel) {
      if (!model) return noneLabel
      for (const group of groups || []) {
        if (group.provider !== model.provider) continue
        const found = (group.models || []).find(item => item.id === model.model)
        if (found) return `${group.name || group.provider} / ${found.name || found.id}`
      }
      return `${model.provider} / ${model.model}`
    }

    async function request(path, options = {}) {
      const response = await fetch(API + path, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...options,
      })
      if (response.status === 401) {
        throw new Error('登录状态已失效，请刷新页面后重试。 / Sign-in required; refresh the page and try again.')
      }
      const contentType = String(response.headers.get('content-type') || '').toLowerCase()
      const isJson = contentType.includes('application/json')
      let payload = null
      if (isJson) {
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
      }
      if (!response.ok) {
        const message = payload?.error?.message || `Request failed (${response.status})`
        const detail = payload?.error?.detail
        throw new Error(detail ? `${message} (${detail})` : message)
      }
      if (!isJson || !payload || payload.ok !== true) {
        throw new Error('项目服务返回了意外响应，请刷新页面后重试。 / Unexpected response from the project agents service. Refresh the page and try again.')
      }
      return payload
    }

    function postJson(path, body) {
      return request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      })
    }

    function statusLabel(status, t) {
      if (status === 'running') return t('team.running')
      if (status === 'idle') return t('team.idle')
      return t('team.inactive')
    }

    function skillRefsFrom(input) {
      if (!Array.isArray(input)) return []
      const refs = []
      const seen = new Set()
      for (const item of input) {
        const name = typeof item === 'string'
          ? item.trim()
          : item && typeof item.name === 'string' ? item.name.trim() : ''
        if (!name || seen.has(name)) continue
        seen.add(name)
        refs.push(name)
      }
      return refs
    }

    function toDraft(role) {
      return {
        id: role.id,
        name: role.name,
        description: role.description || '',
        instructions: role.instructions || '',
        allTools: role.allTools === true,
        allowedTools: Array.isArray(role.allowedTools) ? [...role.allowedTools] : [],
        model: role.model ? { provider: role.model.provider, model: role.model.model } : null,
        skills: skillRefsFrom(role.skills),
      }
    }

    function newRoleDraft(catalog) {
      const all = allConfigurableToolNames(catalog)
      const preferred = ['read', 'glob', 'grep'].filter(name => all.includes(name))
      return {
        id: null,
        name: '',
        description: '',
        instructions: '',
        allTools: false,
        allowedTools: preferred,
        model: null,
        skills: [],
      }
    }

    function sanitizeDraft(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return null
      return {
        id: typeof input.id === 'string' && input.id ? input.id : null,
        name: typeof input.name === 'string' ? input.name : '',
        description: typeof input.description === 'string' ? input.description : '',
        instructions: typeof input.instructions === 'string' ? input.instructions : '',
        allTools: input.allTools === true,
        allowedTools: Array.isArray(input.allowedTools)
          ? input.allowedTools.filter(value => typeof value === 'string')
          : [],
        model: input.model && typeof input.model.provider === 'string' && typeof input.model.model === 'string'
          ? { provider: input.model.provider, model: input.model.model }
          : null,
        skills: skillRefsFrom(input.skills),
      }
    }

    function readSavedDraft() {
      try {
        const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        if (typeof parsed.projectId !== 'string' || !parsed.projectId) return null
        if (typeof parsed.selectedId !== 'string' || !parsed.selectedId) return null
        const draft = sanitizeDraft(parsed.draft)
        if (!draft) return null
        draft.id = parsed.selectedId === NEW_ROLE ? null : parsed.selectedId
        return { projectId: parsed.projectId, selectedId: parsed.selectedId, draft }
      } catch {
        return null
      }
    }

    function writeSavedDraft(record) {
      try {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(record))
      } catch {
        // Draft preservation is best-effort; the editor still works without storage.
      }
    }

    function clearSavedDraft() {
      try {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY)
      } catch {
        // Ignore unavailable browser storage.
      }
    }

    function validationMessage(draft, t) {
      if (!draft) return ''
      if (!draft.name || !draft.name.trim()) return t('roles.validationName')
      if (draft.name.length > 80) return t('roles.validationNameLong', { max: 80 })
      if ((draft.description || '').length > 240) {
        return t('roles.validationDescriptionLong', { max: 240 })
      }
      if (!draft.instructions || !draft.instructions.trim()) return t('roles.validationInstructions')
      if (draft.instructions.length > 20000) {
        return t('roles.validationInstructionsLong', { max: 20000 })
      }
      const skills = Array.isArray(draft.skills) ? draft.skills : []
      const skillNames = new Set()
      for (let index = 0; index < skills.length; index += 1) {
        const skill = skills[index]
        const position = index + 1
        const name = typeof skill === 'string'
          ? skill.trim()
          : skill && typeof skill.name === 'string' ? skill.name.trim() : ''
        if (!name) return t('roles.skillNameEmpty', { index: position })
        if (name.length > 80) return t('roles.skillNameLong', { index: position, max: 80 })
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
          return t('roles.skillNameInvalid', { index: position })
        }
        if (skillNames.has(name)) return t('roles.skillNameDuplicate', { name })
        skillNames.add(name)
      }
      if (!draft.allTools && (!Array.isArray(draft.allowedTools) || draft.allowedTools.length === 0)) {
        return t('roles.validationTools')
      }
      return ''
    }

    function Notice({ notice, className }) {
      if (!notice) return null
      return h('div', {
        className: `${className || 'pa-notice'} is-${notice.kind}`,
        role: notice.kind === 'error' ? 'alert' : 'status',
      }, notice.text)
    }

    function AppModal({ title, closeLabel, onClose, closeDisabled = false, children, footer }) {
      const titleId = useId()
      const dialogRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = closeDisabled ? () => {} : onClose
      useEffect(() => {
        const previous = typeof document !== 'undefined' ? document.activeElement : null
        const previousOverflow = typeof document !== 'undefined' ? document.body.style.overflow : ''
        if (typeof document !== 'undefined') document.body.style.overflow = 'hidden'
        const dialog = dialogRef.current
        const initial = dialog?.querySelector?.('[data-modal-autofocus]') || dialog
        initial?.focus?.()
        const onKeyDown = (event) => {
          if (event.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape') {
            event.stopPropagation()
            closeRef.current?.()
            return
          }
          if (event.key !== 'Tab' || !dialog || typeof document === 'undefined') return
          const focusable = dialog.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          )
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document?.addEventListener?.('keydown', onKeyDown, true)
        return () => {
          document?.removeEventListener?.('keydown', onKeyDown, true)
          if (typeof document !== 'undefined') document.body.style.overflow = previousOverflow
          if (previous && typeof previous.focus === 'function') previous.focus()
        }
      }, [])
      return h('div', { className: 'pa-modalRoot', role: 'presentation' },
        h('div', {
          className: 'pa-modalMask',
          'aria-hidden': true,
          onClick: () => closeRef.current?.(),
        }),
        h('div', {
          className: 'pa-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          tabIndex: -1,
          ref: dialogRef,
        },
          h('div', { className: 'pa-modalHead' },
            h('h2', { id: titleId, className: 'pa-modalTitle' }, title),
            h('button', {
              type: 'button',
              className: 'pa-modalClose',
              'aria-label': closeLabel,
              disabled: closeDisabled,
              onClick: () => closeRef.current?.(),
            }, '×'),
          ),
          h('div', { className: 'pa-modalBody' }, children),
          footer ? h('div', { className: 'pa-modalFooter' }, footer) : null,
        ),
      )
    }

    function ModelSelectOptions({ groups, current, lang, t, noneLabel }) {
      const children = []
      children.push(h('option', { key: '__empty', value: '' }, noneLabel || t('roles.modelInherit')))
      const seen = new Set()
      for (const group of groups || []) {
        if (!group.models || group.models.length === 0) continue
        children.push(h('optgroup', { key: group.provider, label: group.name || group.provider },
          group.models.map(model => {
            const key = `${group.provider}::${model.id}`
            seen.add(key)
            return h('option', { key, value: key }, model.name || model.id)
          }),
        ))
      }
      if (current && !seen.has(modelKey(current))) {
        children.push(h('option', { key: '__current', value: modelKey(current) },
          `${current.provider} / ${current.model}`,
        ))
      }
      return children
    }

    function CurrentTeamSectionFactory(t, ctx) {
      function openSubagentConversation(member) {
        const parent = member?.parentSessionId
        const mode = member?.mode
        if (!parent || !mode || mode === 'external') return
        ctx.uiWorkspace?.openSession?.({
          parentSessionId: parent,
          childSessionId: member.id,
          mode,
        })
      }

      return function CurrentTeamSection(props) {
        useLocaleRevision(ctx)
        const lang = currentLang(ctx)
        const sessionId = props.sessionId
        const [state, setState] = useState({ loading: true, data: null, error: '' })
        const [busy, setBusy] = useState('')
        const [notice, setNotice] = useState(null)
        const mounted = useRef(true)
        const busyRef = useRef(false)
        const inflight = useRef(null)

        useEffect(() => {
          busyRef.current = busy !== ''
        }, [busy])

        const loadTeam = useCallback(async () => {
          if (!sessionId) return
          inflight.current?.abort()
          const controller = new AbortController()
          inflight.current = controller
          try {
            const response = await request(`/team?sessionId=${encodeURIComponent(sessionId)}`, {
              signal: controller.signal,
            })
            if (!mounted.current || controller.signal.aborted) return
            if (response.notProject) {
              setState({ loading: false, data: null, error: '' })
            } else {
              if (!response.lead || !Array.isArray(response.workers) || !Array.isArray(response.roles)) {
                throw new Error('项目团队返回了不完整的数据。 / The team response is incomplete.')
              }
              setState(previous => {
                if (previous.data && JSON.stringify(previous.data) === JSON.stringify(response)) {
                  return previous.error ? { ...previous, error: '' } : previous
                }
                return { loading: false, data: response, error: '' }
              })
            }
          } catch (error) {
            if (controller.signal.aborted || error?.name === 'AbortError' || !mounted.current) return
            setState(previous => ({ ...previous, loading: false, error: error.message || String(error) }))
          }
        }, [sessionId])

        useEffect(() => {
          mounted.current = true
          loadTeam()
          const timer = setInterval(() => {
            if (!busyRef.current) void loadTeam()
          }, 5000)
          return () => {
            mounted.current = false
            clearInterval(timer)
            inflight.current?.abort()
          }
        }, [loadTeam])

        const data = state.data
        if (!data) {
          if (!state.error) {
            if (props.asTab && !state.loading) {
              return h('div', { className: 'pa-team' },
                h('style', null, CSS),
                h('p', { className: 'pa-teamEmpty' }, t('team.notProject')),
              )
            }
            return null
          }
          return h('div', { className: 'pa-team' },
            h('style', null, CSS),
            h('div', { className: 'pa-teamNotice is-error', role: 'alert' },
              t('team.error', { message: state.error }),
            ),
            h('div', { className: 'pa-actions' },
              h('button', {
                type: 'button',
                className: 'pa-btn',
                onClick: () => void loadTeam(),
              }, t('team.retry')),
            ),
          )
        }

        if (props.readOnly) {
          const summaryParts = (member, isLead) => [
            h('span', { className: `pa-dot is-${member.status}`, 'aria-hidden': true }),
            h('span', { className: 'pa-memberName', title: member.name }, member.name),
            isLead
              ? h('span', { className: 'pa-badge' }, t('team.lead'))
              : h('span', { className: 'pa-statusRole', title: member.roleName || '' },
                member.roleName || t('team.unassigned')),
            h('span', { className: 'pa-statusText' }, statusLabel(member.status, t)),
          ]
          const conversationButton = (member) => {
            if (!member?.parentSessionId || !member?.mode || member.mode === 'external') return null
            return h('button', {
              type: 'button',
              className: 'pa-agentOpen',
              'data-project-agent-open': '',
              title: t('team.openConversation'),
              'aria-label': t('team.openConversationAria', { name: member.name }),
              onClick: (event) => {
                event?.preventDefault?.()
                event?.stopPropagation?.()
                openSubagentConversation(member)
                props.dismissOverlay?.()
              },
            },
              h('svg', {
                width: 14,
                height: 14,
                viewBox: '0 0 24 24',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.8,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                'aria-hidden': 'true',
              }, h('path', { d: 'M9 6l6 6-6 6' })),
            )
          }
          const agentRow = (member, isLead = false) => {
            const key = isLead ? `lead:${member.id}` : member.id
            const rawTasks = Array.isArray(member.tasks) ? member.tasks : []
            const tasks = rawTasks.filter(title => typeof title === 'string' && title.trim() !== '')
            if (tasks.length === 0 && member.label) tasks.push(member.label)
            const open = conversationButton(member)
            if (tasks.length === 0) {
              return h('div', { className: 'pa-agentRow', key },
                h('div', { className: 'pa-agentStatic' }, ...summaryParts(member, isLead)),
                open,
              )
            }
            return h('div', { className: 'pa-agentRow', key },
              h('details', { className: 'pa-agentDetails' },
                h('summary', { className: 'pa-agentSummary' },
                  h('span', { className: 'pa-agentChevron', 'aria-hidden': true }, '›'),
                  ...summaryParts(member, isLead),
                ),
                h('div', { className: 'pa-agentBody' },
                  h('ul', { className: 'pa-taskTitleList' },
                    tasks.map((title, index) => h('li', { className: 'pa-taskTitle', key: index }, title)),
                  ),
                ),
              ),
              open,
            )
          }
          return h('div', { className: 'pa-team', 'data-project-team-section': '' },
            h('style', null, CSS),
            state.error
              ? h('div', { className: 'pa-teamNotice is-error', role: 'alert' },
                t('team.error', { message: state.error }),
              )
              : null,
            h('div', { className: 'pa-statusList' },
              agentRow(data.lead, true),
              ...data.workers.map(worker => agentRow(worker)),
            ),
          )
        }

        const roleOptionsFor = (member) => {
          const roles = [...(data.roles || [])]
          if (!member.roleId) {
            return [h('option', { key: '__unassigned', value: '', disabled: true }, t('team.unassigned'))]
          }
          if (!roles.some(role => role.id === member.roleId)) {
            roles.push({ id: member.roleId, name: member.roleName || member.roleId })
          }
          return roles.map(role => h('option', {
            key: role.id,
            value: role.id,
            disabled: !member.canAssign,
          }, role.id ? `${role.name} (${role.id})` : role.name))
        }

        const modelOptionsFor = (member) => {
          const groups = data.models || []
          const current = member.model
          const seen = new Set()
          const children = [
            h('option', { key: '__none', value: '', disabled: true }, t('team.noModel')),
          ]
          for (const group of groups) {
            if (!group.models || group.models.length === 0) continue
            children.push(h('optgroup', { key: group.provider, label: group.name || group.provider },
              group.models.map(model => {
                const key = `${group.provider}::${model.id}`
                seen.add(key)
                return h('option', { key, value: key }, model.name || model.id)
              }),
            ))
          }
          if (current && !seen.has(modelKey(current))) {
            children.push(h('option', { key: '__current', value: modelKey(current) },
              `${current.provider} / ${current.model}`,
            ))
          }
          return children
        }

        const assignRole = async (member, roleId) => {
          if (!roleId || roleId === member.roleId) return
          const role = (data.roles || []).find(item => item.id === roleId)
          const roleModel = role?.model ?? null
          setBusy(`${member.id}:role`)
          setNotice(null)
          setState(previous => previous.data ? {
            ...previous,
            data: {
              ...previous.data,
              workers: previous.data.workers.map(worker => worker.id === member.id
                ? {
                    ...worker,
                    roleId,
                    roleName: role?.name || roleId,
                    model: roleModel ?? worker.model,
                  }
                : worker),
            },
          } : previous)
          try {
            const response = await postJson('/assign', { sessionId: member.id, roleId })
            if (response.warning) {
              setNotice({ kind: 'warn', text: response.warning, memberId: member.id })
            } else {
              setNotice({
                kind: 'success',
                memberId: member.id,
                text: t(response.modelChanged ? 'team.roleAndModelChanged' : 'team.roleChanged', {
                  name: member.name,
                  role: role?.name || roleId,
                }),
              })
            }
          } catch (error) {
            setNotice({ kind: 'error', text: error.message || String(error), memberId: member.id })
          } finally {
            setBusy('')
            void loadTeam()
          }
        }

        const assignModel = async (member, value) => {
          const selection = parseModelKey(value)
          if (!selection) return
          setBusy(`${member.id}:model`)
          setNotice(null)
          setState(previous => previous.data ? {
            ...previous,
            data: {
              ...previous.data,
              workers: previous.data.workers.map(worker => worker.id === member.id
                ? { ...worker, model: { ...selection } }
                : worker),
            },
          } : previous)
          try {
            await postJson('/model', {
              sessionId: member.id,
              provider: selection.provider,
              model: selection.model,
            })
            setNotice({
              kind: 'success',
              text: t('team.modelChanged', { name: member.name }),
              memberId: member.id,
            })
          } catch (error) {
            setNotice({ kind: 'error', text: error.message || String(error), memberId: member.id })
          } finally {
            setBusy('')
            void loadTeam()
          }
        }

        const generalNotice = notice && !notice.memberId ? notice : null
        const leadModel = modelLabel(data.lead.model, data.models, lang, t('team.noModel'))
        return h('div', { className: 'pa-team' },
          h('style', null, CSS),
          h('div', { className: 'pa-teamLead' },
            h('span', { className: `pa-dot is-${data.lead.status}`, 'aria-hidden': true }),
            h('span', { className: 'pa-memberName' }, data.lead.name || 'lead'),
            h('span', { className: 'pa-badge' }, t('team.lead')),
            h('span', { className: 'pa-modelText', title: leadModel }, leadModel),
          ),
          state.error
            ? h('div', { className: 'pa-teamNotice is-error', role: 'alert' },
              t('team.error', { message: state.error }),
            )
            : null,
          h(Notice, { notice: generalNotice, className: 'pa-teamNotice' }),
          data.workers.length === 0
            ? h('p', { className: 'pa-teamEmpty' }, t('team.empty'))
            : data.workers.map(member => {
              const busyHere = busy.startsWith(`${member.id}:`)
              const busyText = busy === `${member.id}:role`
                ? t('team.updatingRole')
                : t('team.updatingModel')
              const memberNotice = notice && notice.memberId === member.id ? notice : null
              return h('div', { className: 'pa-member', key: member.id },
                h('div', { className: 'pa-memberHead' },
                  h('span', { className: `pa-dot is-${member.status}`, 'aria-hidden': true }),
                  h('span', { className: 'pa-memberName', title: member.label || member.name }, member.name),
                  h('span', { className: `pa-statusText${busyHere ? ' is-busy' : ''}` },
                    busyHere ? busyText : statusLabel(member.status, t),
                  ),
                ),
                member.label
                  ? h('div', { className: 'pa-memberLabel', title: member.label }, member.label)
                  : null,
                member.canAssign
                  ? h('div', { className: 'pa-memberControls' },
                    h('select', {
                      className: 'pa-select',
                      'aria-label': `${t('team.role')}: ${member.name}`,
                      title: t('team.role'),
                      value: member.roleId || '',
                      disabled: busy !== '',
                      onChange: (event) => void assignRole(member, event.target.value),
                    }, roleOptionsFor(member)),
                    h('select', {
                      className: 'pa-select',
                      'aria-label': `${t('team.model')}: ${member.name}`,
                      title: t('team.model'),
                      value: modelKey(member.model),
                      disabled: busy !== '',
                      onChange: (event) => void assignModel(member, event.target.value),
                    }, modelOptionsFor(member)),
                  )
                  : h('p', { className: 'pa-teamHint' }, t('team.unassignedHint')),
                h(Notice, { notice: memberNotice, className: 'pa-teamNotice' }),
              )
            }),
          h('p', { className: 'pa-teamHint' }, t('team.hint')),
          h('p', { className: 'pa-teamHint' }, t('team.applyHint')),
        )
      }
    }

    function RoleLibraryPageFactory(t, ctx) {
      function GlobalSkillLibraryPage({ t: translate, portal }) {
        const ids = useId()
        const [skills, setSkills] = useState(null)
        const [loading, setLoading] = useState(true)
        const [error, setError] = useState('')
        const [tick, setTick] = useState(0)
        const [notice, setNotice] = useState(null)
        const [editor, setEditor] = useState(null)
        const [deleting, setDeleting] = useState(null)
        const [incomplete, setIncomplete] = useState(false)

        useEffect(() => {
          let cancelled = false
          setLoading(true)
          setError('')
          setIncomplete(false)
          ;(async () => {
            try {
              const response = await request('/skill-library')
              if (cancelled) return
              if (!Array.isArray(response.skills)) {
                throw new Error('全局 Skill 库响应不完整。 / The global skill library response is incomplete.')
              }
              setSkills(response.skills)
              setIncomplete(response.incomplete === true)
            } catch (failure) {
              if (cancelled) return
              setError(failure.message || String(failure))
            } finally {
              if (!cancelled) setLoading(false)
            }
          })()
          return () => {
            cancelled = true
          }
        }, [tick])

        const refresh = () => setTick(value => value + 1)
        const openNew = () => {
          setNotice(null)
          setEditor({
            mode: 'create',
            name: '',
            description: '',
            instructions: '',
            busy: false,
            error: '',
          })
        }
        const openEdit = (skill) => {
          setNotice(null)
          setEditor({
            mode: 'edit',
            name: skill.name,
            description: skill.description || '',
            instructions: skill.instructions || '',
            busy: false,
            error: '',
          })
        }
        const closeEditor = () => {
          if (editor?.busy) return
          setEditor(null)
        }
        const saveEditor = async () => {
          if (!editor || editor.busy) return
          const isCreate = editor.mode === 'create'
          const name = isCreate ? editor.name.trim() : editor.name
          const description = editor.description.trim()
          const instructions = editor.instructions.trim()
          if (isCreate) {
            if (!name) {
              setEditor(previous => previous ? { ...previous, error: translate('roles.skillCreateNameRequired') } : previous)
              return
            }
            if (name.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
              setEditor(previous => previous ? {
                ...previous,
                error: translate('roles.skillCreateNameInvalid', { max: 80 }),
              } : previous)
              return
            }
          }
          if (!description) {
            setEditor(previous => previous ? { ...previous, error: translate('roles.skillDescriptionRequired') } : previous)
            return
          }
          if (description.length > 500) {
            setEditor(previous => previous ? {
              ...previous,
              error: translate('roles.skillDescriptionLong', { max: 500 }),
            } : previous)
            return
          }
          if (!instructions) {
            setEditor(previous => previous ? { ...previous, error: translate('roles.skillInstructionsRequired') } : previous)
            return
          }
          if (instructions.length > 20000) {
            setEditor(previous => previous ? {
              ...previous,
              error: translate('roles.skillInstructionsLong', { max: 20000 }),
            } : previous)
            return
          }
          setEditor(previous => previous ? { ...previous, busy: true, error: '' } : previous)
          try {
            const response = await postJson(isCreate ? '/skill-library' : '/skills', {
              name,
              description,
              instructions,
            })
            if (!Array.isArray(response.skills)) {
              throw new Error('Skill 响应不完整。 / The skill response is incomplete.')
            }
            setSkills(previous => {
              const usageByName = new Map(
                (Array.isArray(previous) ? previous : [])
                  .map(skill => [skill.name, Array.isArray(skill.usedBy) ? skill.usedBy : []]),
              )
              const proposalsByName = new Map(
                (Array.isArray(previous) ? previous : [])
                  .map(skill => [skill.name, Array.isArray(skill.modificationProposals) ? skill.modificationProposals : []]),
              )
              const leadUsageByName = new Map(
                (Array.isArray(previous) ? previous : [])
                  .map(skill => [skill.name, Array.isArray(skill.leadUsedBy) ? skill.leadUsedBy : []]),
              )
              return response.skills.map(skill => ({
                ...skill,
                usedBy: usageByName.get(skill.name) || [],
                leadUsedBy: leadUsageByName.get(skill.name) || [],
                modificationProposals: proposalsByName.get(skill.name) || [],
              }))
            })
            setEditor(null)
            setNotice({
              kind: 'success',
              text: translate(isCreate ? 'roles.skillCreated' : 'roles.skillSaved'),
            })
            setTick(value => value + 1)
          } catch (failure) {
            setEditor(previous => previous ? {
              ...previous,
              busy: false,
              error: failure.message || String(failure),
            } : previous)
          }
        }
        const askDelete = (skill) => {
          setNotice(null)
          setDeleting({
            name: skill.name,
            usedBy: Array.isArray(skill.usedBy) ? skill.usedBy : [],
            leadUsedBy: Array.isArray(skill.leadUsedBy) ? skill.leadUsedBy : [],
            modificationProposals: Array.isArray(skill.modificationProposals) ? skill.modificationProposals : [],
            busy: false,
            error: '',
          })
        }
        const closeDelete = () => {
          if (deleting?.busy) return
          setDeleting(null)
        }
        const confirmDelete = async () => {
          if (!deleting || deleting.busy) return
          setDeleting(previous => previous ? { ...previous, busy: true, error: '' } : previous)
          try {
            const response = await request(`/skill-library?name=${encodeURIComponent(deleting.name)}`, {
              method: 'DELETE',
            })
            if (!Array.isArray(response.skills)) {
              throw new Error('Skill 响应不完整。 / The skill response is incomplete.')
            }
            setSkills(previous => (Array.isArray(previous)
              ? previous.filter(skill => skill.name !== deleting.name)
              : response.skills))
            setDeleting(null)
            const projects = Number(response.removedFromProjects) || 0
            const roles = Number(response.removedFromRoles) || 0
            const leads = Number(response.removedLeadReferences) || 0
            const proposals = Number(response.removedModificationProposals) || 0
            setNotice({
              kind: 'success',
              text: projects > 0 || roles > 0 || leads > 0 || proposals > 0
                ? translate('roles.skillDeletedSummary', {
                  name: response.removedName || deleting.name,
                  projects,
                  roles,
                  leads,
                  proposals,
                })
                : translate('roles.skillDeleted'),
            })
            setTick(value => value + 1)
          } catch (failure) {
            setDeleting(previous => previous ? {
              ...previous,
              busy: false,
              error: failure.message || String(failure),
            } : previous)
            setTick(value => value + 1)
          }
        }
        const wrapModal = (content) => (portal ? h(portal, null, content) : content)

        let modal = null
        if (editor) {
          const isCreate = editor.mode === 'create'
          const editModal = h(AppModal, {
            title: translate(isCreate ? 'roles.skillCreateTitle' : 'roles.skillEditTitle'),
            closeLabel: translate('roles.closeModal'),
            onClose: closeEditor,
            closeDisabled: editor.busy,
            footer: h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: 'pa-btn',
                disabled: editor.busy,
                onClick: closeEditor,
              }, translate('roles.confirmCancel')),
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnPrimary',
                disabled: editor.busy,
                onClick: () => void saveEditor(),
              }, editor.busy ? translate('roles.saving') : translate('roles.save')),
            ),
          },
            h('p', { className: 'pa-hint' }, translate(isCreate ? 'roles.skillCreateHint' : 'roles.skillEditHint')),
            h('div', { className: 'pa-field' },
              isCreate
                ? h('label', {
                  className: 'pa-label',
                  htmlFor: `${ids}-global-skill-name`,
                }, translate('roles.skillName'))
                : h('span', { className: 'pa-label' }, translate('roles.skillName')),
              isCreate
                ? h('input', {
                  id: `${ids}-global-skill-name`,
                  className: 'pa-input',
                  value: editor.name,
                  placeholder: translate('roles.skillNameExample'),
                  maxLength: 80,
                  disabled: editor.busy,
                  spellCheck: false,
                  'data-modal-autofocus': '',
                  onChange: (event) => setEditor(previous => previous ? {
                    ...previous,
                    name: event.target.value,
                    error: '',
                  } : previous),
                })
                : h('code', { className: 'pa-modalCode' }, editor.name),
            ),
            h('div', { className: 'pa-field' },
              h('label', {
                className: 'pa-label',
                htmlFor: `${ids}-global-skill-description`,
              }, translate('roles.skillDescription')),
              h('textarea', {
                id: `${ids}-global-skill-description`,
                className: 'pa-textarea pa-skillDescription',
                value: editor.description,
                placeholder: translate('roles.skillDescriptionPlaceholder'),
                maxLength: 500,
                disabled: editor.busy,
                spellCheck: false,
                'data-modal-autofocus': isCreate ? undefined : '',
                onChange: (event) => setEditor(previous => previous ? {
                  ...previous,
                  description: event.target.value,
                  error: '',
                } : previous),
              }),
            ),
            h('div', { className: 'pa-field' },
              h('label', {
                className: 'pa-label',
                htmlFor: `${ids}-global-skill-instructions`,
              }, translate('roles.skillInstructions')),
              h('textarea', {
                id: `${ids}-global-skill-instructions`,
                className: 'pa-textarea pa-skillTextarea',
                value: editor.instructions,
                placeholder: translate('roles.skillInstructionsPlaceholder'),
                maxLength: 20000,
                disabled: editor.busy,
                spellCheck: false,
                onChange: (event) => setEditor(previous => previous ? {
                  ...previous,
                  instructions: event.target.value,
                  error: '',
                } : previous),
              }),
              h('div', { className: 'pa-hintRow' },
                h('p', { className: 'pa-hint' }, translate('roles.skillInstructionsHint')),
                h('span', { className: 'pa-counter' }, `${(editor.instructions || '').length} / 20000`),
              ),
            ),
            editor.error
              ? h('div', { className: 'pa-notice is-error', role: 'alert' }, editor.error)
              : null,
          )
          modal = wrapModal(editModal)
        } else if (deleting) {
          const usedBy = Array.isArray(deleting.usedBy) ? deleting.usedBy : []
          const leadUsedBy = Array.isArray(deleting.leadUsedBy) ? deleting.leadUsedBy : []
          const modificationProposals = Array.isArray(deleting.modificationProposals)
            ? deleting.modificationProposals
            : []
          const deleteModal = h(AppModal, {
            title: translate('roles.skillDeleteGlobalTitle'),
            closeLabel: translate('roles.closeModal'),
            onClose: closeDelete,
            closeDisabled: deleting.busy,
            footer: h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: 'pa-btn',
                disabled: deleting.busy,
                onClick: closeDelete,
              }, translate('roles.confirmCancel')),
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnDanger',
                disabled: deleting.busy,
                onClick: () => void confirmDelete(),
              }, deleting.busy ? translate('roles.deleting') : translate('roles.skillDeleteGlobalConfirm')),
            ),
          },
            h('p', { className: 'pa-hint' }, translate('roles.skillDeleteGlobalBody', {
              name: deleting.name,
            })),
            usedBy.length > 0
              ? h(React.Fragment, null,
                h('p', { className: 'pa-label' }, translate('roles.skillDeleteGlobalUsedTitle', {
                  count: usedBy.length,
                })),
                h('ul', { className: 'pa-usageList' }, usedBy.map((entry, index) => h('li', {
                  key: `${entry.projectId}:${entry.roleId}:${index}`,
                }, `${entry.projectTitle || entry.projectId} / ${entry.roleName || entry.roleId}`))),
              )
              : null,
            leadUsedBy.length > 0
              ? h(React.Fragment, null,
                h('p', { className: 'pa-label' }, translate('roles.skillDeleteGlobalLeadTitle', {
                  count: leadUsedBy.length,
                })),
                h('ul', { className: 'pa-usageList' }, leadUsedBy.map((entry, index) => h('li', {
                  key: `${entry.projectId}:lead:${index}`,
                }, entry.projectTitle || entry.projectId))),
                h('p', { className: 'pa-hint' }, translate('roles.skillDeleteGlobalLeadNote')),
              )
              : null,
            modificationProposals.length > 0
              ? h(React.Fragment, null,
                h('p', { className: 'pa-label' }, translate('roles.skillDeleteGlobalProposalsIntro', {
                  count: modificationProposals.length,
                })),
                h('ul', { className: 'pa-usageList' }, modificationProposals.map((entry, index) => h('li', {
                  key: `${entry.projectId}:${entry.roleId}:${entry.proposalId}:${index}`,
                }, `${entry.projectTitle || entry.projectId} / ${entry.roleName || entry.roleId}${entry.sourceName ? ` · ${entry.sourceName}` : ''}`))),
              )
              : null,
            h('p', { className: 'pa-hint' }, translate('roles.skillDeleteGlobalCreateNote')),
            incomplete
              ? h('div', { className: 'pa-notice is-warn' }, translate('roles.globalIncomplete'))
              : null,
            deleting.error
              ? h('div', {
                className: 'pa-notice is-error',
                role: 'alert',
              }, translate('roles.skillDeleteError', { message: deleting.error }))
              : null,
          )
          modal = wrapModal(deleteModal)
        }

        const usageText = (skill) => {
          const usedBy = Array.isArray(skill.usedBy) ? skill.usedBy : []
          const leadUsedBy = Array.isArray(skill.leadUsedBy) ? skill.leadUsedBy : []
          const parts = []
          if (usedBy.length > 0) parts.push(translate('roles.skillUsedBy', { count: usedBy.length }))
          if (leadUsedBy.length > 0) parts.push(translate('roles.skillLeadUsedBy', { count: leadUsedBy.length }))
          return parts.length > 0 ? parts.join(' · ') : translate('roles.skillUnused')
        }
        const skillList = Array.isArray(skills) ? skills : []
        const loadingFirst = loading && skills === null
        const failedWithoutData = Boolean(error) && skills === null
        return h(React.Fragment, null,
          h(Notice, { notice }),
          h('div', { className: 'pa-libraryPage' },
            h('div', { className: 'pa-libraryToolbar' },
              h('div', { className: 'pa-libraryHeading' },
                h('h2', { className: 'pa-libraryTitle' }, translate('roles.globalTitle')),
                h('p', { className: 'pa-hint' }, translate('roles.globalHint')),
              ),
              h('div', { className: 'pa-libraryActions' },
                h('button', {
                  type: 'button',
                  className: 'pa-btn',
                  disabled: loading,
                  onClick: refresh,
                }, translate('roles.refresh')),
                h('button', {
                  type: 'button',
                  className: 'pa-btn pa-btnPrimary',
                  disabled: skills === null,
                  onClick: openNew,
                }, `+ ${translate('roles.skillNew')}`),
              ),
            ),
            error
              ? h('div', {
                className: 'pa-notice is-error',
                role: 'alert',
              },
                h('div', null, translate('roles.globalLoadError', { message: error })),
                h('div', { className: 'pa-actions' }, h('button', {
                  type: 'button',
                  className: 'pa-btn',
                  disabled: loading,
                  onClick: refresh,
                }, translate('roles.retry'))),
              )
              : null,
            incomplete
              ? h('div', { className: 'pa-notice is-warn', role: 'status' }, translate('roles.globalIncomplete'))
              : null,
            failedWithoutData
              ? null
              : loadingFirst
                ? h('div', { className: 'pa-card' }, h('p', { className: 'pa-hint' }, translate('roles.globalLoading')))
                : skillList.length === 0
                ? h('div', { className: 'pa-empty' },
                    h('div', null, translate('roles.globalEmpty')),
                  )
                  : h('div', { className: 'pa-skillList' }, skillList.map(skill => {
                    const usedBy = Array.isArray(skill.usedBy) ? skill.usedBy : []
                    const leadUsedBy = Array.isArray(skill.leadUsedBy) ? skill.leadUsedBy : []
                    const modificationProposals = Array.isArray(skill.modificationProposals)
                      ? skill.modificationProposals
                      : []
                    return h('div', { className: 'pa-skillRow', key: skill.name },
                      h('details', { className: 'pa-skillDetails' },
                        h('summary', { className: 'pa-skillSummary' },
                          h('span', { className: 'pa-skillChevron', 'aria-hidden': true }, '›'),
                          h('span', { className: 'pa-skillName' }, skill.name),
                        ),
                        h('div', { className: 'pa-skillBody' },
                          h('p', { className: 'pa-skillDescriptionText' }, skill.description),
                          h('pre', {
                            className: 'pa-skillInstructions',
                            tabIndex: 0,
                            'aria-label': `${translate('roles.skillInstructions')}: ${skill.name}`,
                          }, skill.instructions),
                          h('p', { className: 'pa-skillUsage' }, usageText(skill)),
                          modificationProposals.length > 0
                            ? h('p', { className: 'pa-skillUsage' }, translate('roles.skillPendingModifications', {
                              count: modificationProposals.length,
                            }))
                            : null,
                          usedBy.length > 0
                            ? h('ul', { className: 'pa-usageList' }, usedBy.map((entry, index) => h('li', {
                              key: `${entry.projectId}:${entry.roleId}:${index}`,
                            }, `${entry.projectTitle || entry.projectId} / ${entry.roleName || entry.roleId}`)))
                            : null,
                          leadUsedBy.length > 0
                            ? h('ul', { className: 'pa-usageList' }, leadUsedBy.map((entry, index) => h('li', {
                              key: `${entry.projectId}:lead:${index}`,
                            }, `${entry.projectTitle || entry.projectId} / ${translate('roles.tabLead')}`)))
                            : null,
                        ),
                      ),
                      h('div', { className: 'pa-skillActions' },
                        h('button', {
                          type: 'button',
                          className: 'pa-btn pa-btnGhost',
                          'aria-label': translate('roles.skillEditAria', { name: skill.name }),
                          onClick: () => openEdit(skill),
                        }, translate('roles.skillEdit')),
                        h('button', {
                          type: 'button',
                          className: 'pa-btn pa-btnGhost pa-btnDanger',
                          'aria-label': translate('roles.skillDeleteGlobalAria', { name: skill.name }),
                          title: translate('roles.skillDeleteGlobalTitle'),
                          onClick: () => askDelete(skill),
                        }, translate('roles.skillDeleteGlobalAction')),
                      ),
                    )
                  })),
          ),
          modal,
        )
      }

    function LeadSkillsPage({
      t: translate,
      portal,
      projectId,
      leadSkills,
      skillLibrary,
      onLeadSkillsChange,
      onEditSkill,
    }) {
      const [notice, setNotice] = useState(null)
      const [copyPicker, setCopyPicker] = useState(null)
      const [busy, setBusy] = useState('')
      const library = Array.isArray(skillLibrary) ? skillLibrary : []
      const skillsByName = new Map(library.map(skill => [skill.name, skill]))
      const currentNames = [...new Set(
        (Array.isArray(leadSkills) ? leadSkills : []).filter(name => typeof name === 'string' && name),
      )]
      const currentSet = new Set(currentNames)

      const submitLeadSkills = async (nextSkills, options = {}) => {
        if (busy) return
        const { modal = false, successText } = options
        setBusy('save')
        setNotice(null)
        if (modal) {
          setCopyPicker(previous => previous ? { ...previous, busy: true, error: '' } : previous)
        }
        try {
          const response = await postJson('/lead-skills', {
            projectId,
            leadSkills: nextSkills,
          })
          if (!Array.isArray(response.leadSkills)) {
            throw new Error('主 Agent Skills 响应不完整。 / The main Agent skills response is incomplete.')
          }
          if (typeof onLeadSkillsChange === 'function') onLeadSkillsChange(response.leadSkills)
          setCopyPicker(null)
          setNotice({ kind: 'success', text: successText || translate('roles.leadSaved') })
        } catch (error) {
          const message = error.message || String(error)
          if (modal) {
            setCopyPicker(previous => previous ? {
              ...previous,
              busy: false,
              error: translate('roles.leadSaveError', { message }),
            } : previous)
          } else {
            setNotice({ kind: 'error', text: translate('roles.leadSaveError', { message }) })
          }
        } finally {
          setBusy('')
        }
      }

      const removeLeadSkill = async (name) => {
        if (busy) return
        const next = currentNames.filter(item => item !== name && skillsByName.has(item))
        await submitLeadSkills(next)
      }

      const openCopyPicker = () => {
        if (busy) return
        setNotice(null)
        setCopyPicker({ selected: [], busy: false, error: '' })
      }

      const toggleCopySkill = (name, checked) => {
        setCopyPicker(previous => {
          if (!previous) return previous
          const selected = new Set(previous.selected || [])
          if (checked) selected.add(name)
          else selected.delete(name)
          return { ...previous, selected: [...selected], error: '' }
        })
      }

      const confirmCopyPicker = () => {
        if (!copyPicker || copyPicker.busy || busy) return
        const selected = (copyPicker.selected || []).filter(name => (
          skillsByName.has(name) && !currentSet.has(name)
        ))
        if (selected.length === 0) {
          setCopyPicker(null)
          return
        }
        const next = [...new Set([
          ...currentNames.filter(name => skillsByName.has(name)),
          ...selected,
        ])]
        void submitLeadSkills(next, { modal: true })
      }

      let modal = null
      if (copyPicker) {
        const selectedNames = new Set(copyPicker.selected || [])
        const copyModal = h(AppModal, {
          title: translate('roles.leadCopyTitle'),
          closeLabel: translate('roles.closeModal'),
          onClose: () => {
            if (!copyPicker.busy) setCopyPicker(null)
          },
          closeDisabled: copyPicker.busy,
          footer: h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'pa-btn',
              disabled: copyPicker.busy,
              onClick: () => setCopyPicker(null),
            }, translate('roles.confirmCancel')),
            h('button', {
              type: 'button',
              className: 'pa-btn pa-btnPrimary',
              disabled: copyPicker.busy || selectedNames.size === 0,
              onClick: confirmCopyPicker,
            }, copyPicker.busy ? translate('roles.saving') : translate('roles.skillsCopyConfirm')),
          ),
        },
          h('p', { className: 'pa-hint' }, translate('roles.leadCopyHint')),
          library.length === 0
            ? h('p', { className: 'pa-hint' }, translate('roles.skillsCopyEmpty'))
            : h('div', { className: 'pa-copyGroup' },
              h('div', { className: 'pa-copyGroupTitle' }, translate('roles.tabLibrary')),
              h('div', { className: 'pa-copyGroupItems' }, library.map(skill => {
                const already = currentSet.has(skill.name)
                const checked = already || selectedNames.has(skill.name)
                return h('label', {
                  className: `pa-check${already ? ' is-disabled' : ''}`,
                  key: skill.name,
                },
                  h('input', {
                    type: 'checkbox',
                    checked,
                    disabled: already || copyPicker.busy,
                    onChange: event => toggleCopySkill(skill.name, event.target.checked),
                  }),
                  h('span', { className: 'pa-copySkillText' },
                    h('span', { className: 'pa-copySkillName' },
                      skill.name,
                      already
                        ? h('span', { className: 'pa-badge' }, translate('roles.leadInLead'))
                        : null,
                    ),
                    h('span', { className: 'pa-copySkillDesc' }, skill.description),
                  ),
                )
              })),
            ),
          copyPicker.error
            ? h('div', { className: 'pa-notice is-error', role: 'alert' }, copyPicker.error)
            : null,
        )
        modal = portal ? h(portal, null, copyModal) : copyModal
      }

      return h(React.Fragment, null,
        h(Notice, { notice }),
        h('div', { className: 'pa-libraryPage' },
          h('div', { className: 'pa-libraryToolbar' },
            h('div', { className: 'pa-libraryHeading' },
              h('div', { className: 'pa-leadTitleRow' },
                h('h2', { className: 'pa-libraryTitle' }, translate('roles.leadTitle')),
                h('span', { className: 'pa-badge' }, translate('roles.leadInheritBadge')),
              ),
            ),
            h('div', { className: 'pa-libraryActions' },
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnPrimary',
                disabled: busy !== '' || library.length === 0,
                onClick: openCopyPicker,
              }, translate('roles.skillsCopy')),
            ),
          ),
          currentNames.length > 0
            ? h('div', { className: 'pa-skillList' }, currentNames.map(name => {
              const skill = skillsByName.get(name)
              return h('div', { className: 'pa-skillRow', key: name },
                h('details', { className: 'pa-skillDetails' },
                  h('summary', { className: 'pa-skillSummary' },
                    h('span', { className: 'pa-skillChevron', 'aria-hidden': true }, '›'),
                    h('span', { className: 'pa-skillName' }, name),
                  ),
                  h('div', { className: 'pa-skillBody' },
                    skill
                      ? h(React.Fragment, null,
                        h('p', { className: 'pa-skillDescriptionText' }, skill.description),
                        h('pre', {
                          className: 'pa-skillInstructions',
                          tabIndex: 0,
                          'aria-label': `${translate('roles.skillInstructions')}: ${name}`,
                        }, skill.instructions),
                      )
                      : h('p', { className: 'pa-hint is-warn' }, translate('roles.skillMissing')),
                  ),
                ),
                h('div', { className: 'pa-skillActions' },
                  h('button', {
                    type: 'button',
                    className: 'pa-btn pa-btnGhost',
                    disabled: busy !== '' || !skill,
                    'aria-label': translate('roles.skillEditAria', { name }),
                    onClick: () => onEditSkill(name),
                  }, translate('roles.skillEdit')),
                  h('button', {
                    type: 'button',
                    className: 'pa-btn pa-btnGhost pa-btnDanger',
                    disabled: busy !== '',
                    'aria-label': translate('roles.leadRemoveAria', { name }),
                    title: translate('roles.leadRemoveHint'),
                    onClick: () => void removeLeadSkill(name),
                  }, translate('roles.leadRemove')),
                ),
              )
            }))
            : null,
        ),
        modal,
      )
    }

      return function RoleLibraryPage(props) {
        useLocaleRevision(ctx)
        const lang = currentLang(ctx)
        const ids = useId()
        const Portal = typeof props?.useDocumentPortal === 'function' ? props.useDocumentPortal() : null
        const [projects, setProjects] = useState(null)
        const [projectId, setProjectId] = useState('')
        const [data, setData] = useState(null)
        const [projectError, setProjectError] = useState('')
        const [stateError, setStateError] = useState('')
        const [loadingProjects, setLoadingProjects] = useState(true)
        const [loadingState, setLoadingState] = useState(false)
        const [projectsTick, setProjectsTick] = useState(0)
        const [stateTick, setStateTick] = useState(0)
        const [selectedId, setSelectedId] = useState(null)
        const [draft, setDraft] = useState(null)
        const [dirty, setDirty] = useState(false)
        const [busy, setBusy] = useState('')
        const [notice, setNotice] = useState(null)
        const [confirmDelete, setConfirmDelete] = useState(false)
        const [skillEditor, setSkillEditor] = useState(null)
        const [copyPicker, setCopyPicker] = useState(null)
        const [activeView, setActiveView] = useState('roles')
        const confirmDeleteRef = useRef(null)
        const deleteButtonRef = useRef(null)
        const preserveRoleSelectionRef = useRef(false)

        useEffect(() => {
          let cancelled = false
          setLoadingProjects(true)
          setProjectError('')
          ;(async () => {
            try {
              const response = await request('/projects')
              if (cancelled) return
              if (!Array.isArray(response.projects)) {
                throw new Error('项目列表响应不完整。 / The project list response is incomplete.')
              }
              setProjects(response.projects)
              let stored = ''
              try {
                stored = window.localStorage.getItem(PROJECT_STORAGE_KEY) || ''
              } catch {
                stored = ''
              }
              const savedDraft = readSavedDraft()
              const preferred = savedDraft && response.projects.some(project => project.id === savedDraft.projectId)
                ? savedDraft.projectId
                : stored
              const nextId = response.projects.some(project => project.id === preferred)
                ? preferred
                : response.projects[0]?.id || ''
              setProjectId(nextId)
            } catch (error) {
              if (!cancelled) setProjectError(error.message || String(error))
            } finally {
              if (!cancelled) setLoadingProjects(false)
            }
          })()
          return () => {
            cancelled = true
          }
        }, [projectsTick])

        useEffect(() => {
          if (!projectId) {
            preserveRoleSelectionRef.current = false
            setData(null)
            setLoadingState(false)
            return undefined
          }
          const preserveSelection = preserveRoleSelectionRef.current
          preserveRoleSelectionRef.current = false
          const controller = new AbortController()
          setLoadingState(true)
          setStateError('')
          setNotice(null)
          setConfirmDelete(false)
          setData(null)
          setSelectedId(null)
          setDraft(null)
          setDirty(false)
          setSkillEditor(null)
          setCopyPicker(null)
          ;(async () => {
            try {
              const response = await request(`/state?projectId=${encodeURIComponent(projectId)}`, {
                signal: controller.signal,
              })
              if (controller.signal.aborted) return
              if (!response || !Array.isArray(response.roles) || !response.project) {
                throw new Error('角色库响应不完整。 / The role library response is incomplete.')
              }
              setData({
                ...response,
                leadSkills: Array.isArray(response.leadSkills) ? response.leadSkills : [],
                skillLibrary: Array.isArray(response.skillLibrary) ? response.skillLibrary : [],
              })
              const savedDraft = readSavedDraft()
              const canRestore = savedDraft
                && savedDraft.projectId === projectId
                && (
                  savedDraft.selectedId === NEW_ROLE
                  || response.roles.some(role => role.id === savedDraft.selectedId)
                )
              if (canRestore) {
                setSelectedId(savedDraft.selectedId)
                setDraft(savedDraft.draft)
                setDirty(true)
                setNotice({ kind: 'warn', text: t('roles.draftRestored') })
              } else {
                if (savedDraft && savedDraft.projectId === projectId) clearSavedDraft()
                const first = response.roles[0] || null
                const preserved = preserveSelection && selectedId && selectedId !== NEW_ROLE
                  ? response.roles.find(role => role.id === selectedId) || null
                  : null
                const chosen = preserved || first
                setSelectedId(chosen?.id ?? null)
                setDraft(chosen ? toDraft(chosen) : null)
                setDirty(false)
              }
              try {
                window.localStorage.setItem(PROJECT_STORAGE_KEY, projectId)
              } catch {
                // Private or embedded webviews may not persist browser storage.
              }
            } catch (error) {
              if (error?.name === 'AbortError' || controller.signal.aborted) return
              setStateError(error.message || String(error))
            } finally {
              if (!controller.signal.aborted) setLoadingState(false)
            }
          })()
          return () => controller.abort()
        }, [projectId, stateTick])

        useEffect(() => {
          if (!data || loadingState) return
          if (!dirty || !draft || !selectedId) {
            clearSavedDraft()
            return
          }
          writeSavedDraft({ projectId, selectedId, draft })
        }, [data, dirty, draft, selectedId, projectId, loadingState])

        useEffect(() => {
          if (!dirty) return undefined
          const handleBeforeUnload = (event) => {
            event.preventDefault()
            event.returnValue = ''
          }
          window.addEventListener('beforeunload', handleBeforeUnload)
          return () => window.removeEventListener('beforeunload', handleBeforeUnload)
        }, [dirty])

        useEffect(() => {
          if (confirmDelete) confirmDeleteRef.current?.focus()
        }, [confirmDelete])

        const projectPicker = (onChange) => {
          if (!Array.isArray(projects) || projects.length === 0) return null
          const current = projects.find(item => item.id === projectId)
          return h('div', { className: 'pa-projectPicker' },
            h('label', { className: 'pa-label', htmlFor: `${ids}-project` }, t('roles.project')),
            h('select', {
              id: `${ids}-project`,
              className: 'pa-select',
              value: projectId,
              disabled: busy !== '',
              title: current?.path || '',
              onChange,
            }, projects.map(item => h('option', {
              key: item.id,
              value: item.id,
              title: item.path || '',
            }, item.title || item.path || item.id))),
            h('button', {
              type: 'button',
              className: 'pa-btn pa-btnGhost',
              disabled: busy !== '' || dirty,
              title: dirty ? t('roles.unsavedHint') : undefined,
              onClick: () => setProjectsTick(value => value + 1),
            }, t('roles.refresh')),
          )
        }

        const shell = (content, controls) => h('div', { className: 'pa-main' },
          h('style', null, CSS),
          h('div', { className: 'pa-page' },
            h('header', { className: 'pa-rolesHeader' },
              h('div', { className: 'pa-rolesHeaderText' },
                h('h1', { className: 'pa-title' }, t('roles.title')),
                h('p', { className: 'pa-subtitle' }, t('roles.subtitle')),
              ),
              controls ? h('div', { className: 'pa-rolesHeaderActions' }, controls) : null,
            ),
            content,
          ),
        )

        const switchView = (view) => {
          if (view === activeView) return
          if (busy !== '') return
          if (view !== 'roles' && dirty) {
            setNotice({ kind: 'warn', text: t('roles.unsavedHint'), anchor: 'top' })
            return
          }
          setNotice(null)
          setSkillEditor(null)
          setCopyPicker(null)
          setActiveView(view)
          if (view === 'roles' || view === 'lead') {
            preserveRoleSelectionRef.current = Boolean(projectId)
            setStateTick(value => value + 1)
          }
        }
        const tabs = h('div', {
          className: 'pa-pageTabs',
          role: 'group',
          'aria-label': t('roles.tabsLabel'),
        },
          h('button', {
            type: 'button',
            'aria-pressed': activeView === 'roles',
            className: `pa-pageTab${activeView === 'roles' ? ' is-active' : ''}`,
            onClick: () => switchView('roles'),
          }, t('roles.tabRoles')),
          h('button', {
            type: 'button',
            'aria-pressed': activeView === 'lead',
            className: `pa-pageTab${activeView === 'lead' ? ' is-active' : ''}`,
            onClick: () => switchView('lead'),
          }, t('roles.tabLead')),
          h('button', {
            type: 'button',
            'aria-pressed': activeView === 'library',
            className: `pa-pageTab${activeView === 'library' ? ' is-active' : ''}`,
            onClick: () => switchView('library'),
          }, t('roles.tabLibrary')),
        )

        if (activeView === 'library') {
          return shell(h(React.Fragment, null,
            tabs,
            h(GlobalSkillLibraryPage, { t, portal: Portal }),
          ))
        }

        const changeProjectEarly = (event) => {
          const next = event.target.value
          if (next) setProjectId(next)
        }

        if (loadingProjects) {
          return shell(h(React.Fragment, null,
            tabs,
            h('div', { className: 'pa-card' },
              h('p', { className: 'pa-hint' }, t('roles.loading')),
            ),
          ))
        }

        if (projectError) {
          return shell(h(React.Fragment, null,
            tabs,
            h('div', { className: 'pa-notice is-error', role: 'alert' }, t('roles.loadError', { message: projectError })),
            h('div', { className: 'pa-actions' }, h('button', {
              type: 'button',
              className: 'pa-btn',
              onClick: () => setProjectsTick(value => value + 1),
            }, t('roles.retry'))),
          ))
        }

        if (!projects || projects.length === 0) {
          return shell(h(React.Fragment, null,
            tabs,
            h('div', { className: 'pa-empty' },
              h('div', null, t('roles.projectsEmpty')),
              h('button', {
                type: 'button',
                className: 'pa-btn',
                onClick: () => setProjectsTick(value => value + 1),
              }, t('roles.refreshProjects')),
            ),
          ))
        }

        const stateLoading = loadingState && !data

        if (stateLoading) {
          return shell(
            h(React.Fragment, null,
              tabs,
              h('div', { className: 'pa-card' }, h('p', { className: 'pa-hint' }, t('roles.loading'))),
            ),
            projectPicker(changeProjectEarly),
          )
        }

        if (stateError && !data) {
          return shell(h(React.Fragment, null,
            tabs,
            h('div', { className: 'pa-notice is-error', role: 'alert' }, t('roles.loadError', { message: stateError })),
            h('div', { className: 'pa-actions' }, h('button', {
              type: 'button',
              className: 'pa-btn',
              onClick: () => setStateTick(value => value + 1),
            }, t('roles.retry'))),
          ), projectPicker(changeProjectEarly))
        }

        if (!data) return null

        const roles = data.roles || []
        const editingNew = selectedId === NEW_ROLE
        const savedRole = editingNew ? null : roles.find(role => role.id === selectedId) || null
        const validation = validationMessage(draft, t)
        const selectableTools = allConfigurableToolNames(data.toolCatalog)
        const hasModels = (data.models || []).some(group => Array.isArray(group.models) && group.models.length > 0)
        const topNotice = notice && notice.anchor !== 'actions' ? notice : null
        const actionNotice = notice && notice.anchor === 'actions' ? notice : null
        const deleteFallback = savedRole ? roles.find(role => role.id !== savedRole.id) || null : null

        const switchBlocked = () => {
          if (!dirty) return false
          setNotice({ kind: 'warn', text: t('roles.unsavedHint'), anchor: 'top' })
          return true
        }

        const selectRole = (id) => {
          if (id === selectedId) return
          if (busy !== '') return
          if (switchBlocked()) return
          clearSavedDraft()
          setNotice(null)
          setConfirmDelete(false)
          setSkillEditor(null)
          setCopyPicker(null)
          const role = roles.find(item => item.id === id) || null
          setSelectedId(id)
          setDraft(role ? toDraft(role) : newRoleDraft(data.toolCatalog))
          setDirty(false)
        }

        const startNew = () => {
          if (switchBlocked()) return
          clearSavedDraft()
          setNotice(null)
          setConfirmDelete(false)
          setSkillEditor(null)
          setCopyPicker(null)
          setSelectedId(NEW_ROLE)
          setDraft(newRoleDraft(data.toolCatalog))
          setDirty(false)
        }

        const changeProject = (event) => {
          const next = event.target.value
          if (next === projectId) return
          if (switchBlocked()) return
          clearSavedDraft()
          setSkillEditor(null)
          setCopyPicker(null)
          setProjectId(next)
        }

        const updateDraft = (patch) => {
          setDraft(previous => previous ? { ...previous, ...patch } : previous)
          setDirty(true)
          setNotice(null)
          setConfirmDelete(false)
        }

        const removeRoleSkill = (name) => {
          if (!draft) return
          updateDraft({
            skills: (draft.skills || []).filter(item => item !== name),
          })
        }

        const openEditSkill = (name) => {
          const skill = (data.skillLibrary || []).find(item => item.name === name)
          if (!skill) {
            setNotice({ kind: 'error', text: t('roles.skillMissing'), anchor: 'top' })
            return
          }
          setSkillEditor({
            name: skill.name,
            description: skill.description || '',
            instructions: skill.instructions || '',
            busy: false,
            error: '',
          })
        }

        const closeSkillEditor = () => {
          if (skillEditor?.busy) return
          setSkillEditor(null)
        }

        const saveSkillEditor = async () => {
          if (!skillEditor || skillEditor.busy) return
          const description = skillEditor.description.trim()
          const instructions = skillEditor.instructions.trim()
          if (!description) {
            setSkillEditor(previous => previous ? { ...previous, error: t('roles.skillDescriptionRequired') } : previous)
            return
          }
          if (description.length > 500) {
            setSkillEditor(previous => previous ? { ...previous, error: t('roles.skillDescriptionLong', { max: 500 }) } : previous)
            return
          }
          if (!instructions) {
            setSkillEditor(previous => previous ? { ...previous, error: t('roles.skillInstructionsRequired') } : previous)
            return
          }
          if (instructions.length > 20000) {
            setSkillEditor(previous => previous ? { ...previous, error: t('roles.skillInstructionsLong', { max: 20000 }) } : previous)
            return
          }
          setSkillEditor(previous => previous ? { ...previous, busy: true, error: '' } : previous)
          try {
            const response = await postJson('/skills', {
              name: skillEditor.name,
              description,
              instructions,
            })
            if (!Array.isArray(response.skills)) {
              throw new Error('Skill 响应不完整。 / The skill response is incomplete.')
            }
            setData(previous => previous ? { ...previous, skillLibrary: response.skills } : previous)
            setSkillEditor(null)
            setNotice({
              kind: 'success',
              text: t('roles.skillSaved'),
              anchor: activeView === 'roles' ? 'actions' : 'top',
            })
          } catch (error) {
            setSkillEditor(previous => previous ? {
              ...previous,
              busy: false,
              error: error.message || String(error),
            } : previous)
          }
        }

        const openCopyPicker = () => {
          if (!draft) return
          setCopyPicker({ selected: [] })
        }

        const toggleCopySkill = (name, checked) => {
          setCopyPicker(previous => {
            if (!previous) return previous
            const selected = new Set(previous.selected || [])
            if (checked) selected.add(name)
            else selected.delete(name)
            return { ...previous, selected: [...selected] }
          })
        }

        const confirmCopyPicker = () => {
          if (!draft || !copyPicker) return
          const current = Array.isArray(draft.skills) ? draft.skills : []
          const additions = (copyPicker.selected || [])
            .filter(name => typeof name === 'string' && !current.includes(name))
          if (additions.length > 0) {
            updateDraft({ skills: [...new Set([...current, ...additions])] })
          }
          setCopyPicker(null)
        }

        const cancelDelete = () => {
          setConfirmDelete(false)
          setTimeout(() => deleteButtonRef.current?.focus(), 0)
        }

        const resetDraft = () => {
          if (editingNew) {
            const first = roles[0] || null
            setSelectedId(first?.id ?? null)
            setDraft(first ? toDraft(first) : null)
            setDirty(false)
            setNotice(null)
            setConfirmDelete(false)
            clearSavedDraft()
            return
          }
          if (!savedRole) return
          setDraft(toDraft(savedRole))
          setDirty(false)
          setNotice(null)
          setConfirmDelete(false)
          clearSavedDraft()
        }

        const saveRole = async () => {
          if (!draft || validation || busy !== '') return
          const wasNew = editingNew
          setBusy('save')
          setNotice(null)
          try {
            const payload = {
              projectId,
              role: {
                ...(draft.id ? { id: draft.id } : {}),
                name: draft.name,
                description: draft.description,
                instructions: draft.instructions,
                allTools: draft.allTools,
                allowedTools: draft.allTools ? [] : draft.allowedTools,
                model: draft.model,
                skills: [...(draft.skills || [])],
              },
            }
            const response = await postJson('/roles', payload)
            if (!response.role || !Array.isArray(response.roles)) {
              throw new Error('角色响应不完整。 / The role response is incomplete.')
            }
            setData(previous => previous ? { ...previous, roles: response.roles } : previous)
            setSelectedId(response.role.id)
            setDraft(toDraft(response.role))
            setDirty(false)
            setConfirmDelete(false)
            clearSavedDraft()
            setNotice({
              kind: 'success',
              text: t(wasNew ? 'roles.created' : 'roles.saved'),
              anchor: 'actions',
            })
          } catch (error) {
            setNotice({
              kind: 'error',
              text: t('roles.saveError', { message: error.message || String(error) }),
              anchor: 'actions',
            })
          } finally {
            setBusy('')
          }
        }

        const deleteRole = async () => {
          if (editingNew || !savedRole || busy !== '' || roles.length <= 1 || dirty) return
          setBusy('delete')
          setNotice(null)
          try {
            const search = new URLSearchParams({ projectId, roleId: savedRole.id })
            const response = await request(`/roles?${search.toString()}`, {
              method: 'DELETE',
              signal: AbortSignal.timeout(60_000),
            })
            if (!Array.isArray(response.roles)) {
              throw new Error('删除角色的响应不完整。 / The delete response is incomplete.')
            }
            const nextRoles = response.roles
            const fallbackId = response.fallbackRoleId || nextRoles[0]?.id || null
            const fallbackRole = nextRoles.find(role => role.id === fallbackId) || nextRoles[0] || null
            setData(previous => previous ? { ...previous, roles: nextRoles } : previous)
            setSelectedId(fallbackRole?.id ?? null)
            setDraft(fallbackRole ? toDraft(fallbackRole) : null)
            setDirty(false)
            setConfirmDelete(false)
            clearSavedDraft()
            setNotice({
              kind: 'success',
              text: response.reassigned > 0
                ? t('roles.deletedReassigned', { count: response.reassigned })
                : t('roles.deleted'),
              anchor: 'actions',
            })
          } catch (error) {
            setNotice({
              kind: 'error',
              text: t('roles.deleteError', { message: error.message || String(error) }),
              anchor: 'actions',
            })
          } finally {
            setBusy('')
          }
        }

        const toggleAllTools = (checked) => {
          if (checked) {
            updateDraft({ allTools: true })
          } else {
            const current = draft.allowedTools.length > 0 ? draft.allowedTools : selectableTools
            updateDraft({ allTools: false, allowedTools: current })
          }
        }

        const toggleTool = (name, checked) => {
          const next = checked
            ? [...new Set([...(draft.allowedTools || []), name])]
            : (draft.allowedTools || []).filter(value => value !== name)
          updateDraft({ allowedTools: next })
        }

        const setModel = (value) => {
          updateDraft({ model: parseModelKey(value) })
        }

        const renderToolGroups = () => (data.toolCatalog || []).map(group => h('div', {
          className: 'pa-toolGroup',
          key: group.id,
        },
          h('div', { className: 'pa-toolGroupTitle' },
            group.fixed === true
              ? (pickLabel(group.title, lang) || t('roles.toolsAlways'))
              : pickLabel(group.title, lang),
          ),
          h('div', group.fixed === true ? 'pa-checks' : 'pa-toolGrid',
            (group.tools || []).map(tool => {
              const isFixed = group.fixed === true
              const checked = isFixed || draft.allTools || (draft.allowedTools || []).includes(tool.name)
              const disabled = busy !== '' || isFixed || draft.allTools
              return h('label', {
                className: `pa-check${disabled ? ' is-disabled' : ''}`,
                key: tool.name,
              },
                h('input', {
                  type: 'checkbox',
                  checked,
                  disabled,
                  onChange: isFixed ? undefined : (event) => toggleTool(tool.name, event.target.checked),
                }),
                h('span', null, pickLabel(tool.label, lang) || tool.name),
              )
            }),
          ),
          group.fixed === true
            ? h('p', { className: 'pa-hint' }, t('roles.toolsAlwaysHint'))
            : null,
        ))

        const roleItems = []
        if (editingNew) {
          roleItems.push(h('div', {
            className: 'pa-roleItem is-selected is-static',
            key: NEW_ROLE,
            'aria-current': 'true',
          },
            h('span', { className: 'pa-roleItemName' }, t('roles.newTitle')),
            h('span', { className: 'pa-roleItemDesc' }, t('roles.newItemDesc')),
          ))
        }
        for (const role of roles) {
          roleItems.push(h('button', {
            type: 'button',
            className: `pa-roleItem${role.id === selectedId ? ' is-selected' : ''}`,
            key: role.id,
            disabled: busy !== '',
            'aria-current': role.id === selectedId ? 'true' : undefined,
            onClick: () => selectRole(role.id),
          },
            h('span', { className: 'pa-roleItemName' }, role.name),
            h('span', { className: 'pa-roleItemDesc' }, role.description || role.id),
          ))
        }

        const editorDisabled = busy !== ''
        const selectedToolCount = draft
          ? (draft.allTools
            ? selectableTools.length
            : (draft.allowedTools || []).filter(name => selectableTools.includes(name)).length)
          : 0
        const toolsSummary = draft && draft.allTools
          ? t('roles.toolsSummaryAll')
          : t('roles.toolsSummaryCount', { count: selectedToolCount })
        const skillLibrary = Array.isArray(data.skillLibrary) ? data.skillLibrary : []
        const skillsByName = new Map(skillLibrary.map(skill => [skill.name, skill]))
        const draftSkills = Array.isArray(draft?.skills) ? draft.skills : []
        const skillToolAvailable = Boolean(draft && (
          draft.allTools || (draft.allowedTools || []).includes('skill')
        ))
        const renderSkills = () => h('div', { className: 'pa-field' },
          h('div', { className: 'pa-skillsHead' },
            h('span', { className: 'pa-label' }, t('roles.skills')),
            h('button', {
              type: 'button',
              className: 'pa-btn',
              disabled: editorDisabled,
              onClick: openCopyPicker,
            }, t('roles.skillsCopy')),
          ),
          draftSkills.length > 0 && !skillToolAvailable
            ? h('p', { className: 'pa-hint is-warn' }, t('roles.skillsNeedSkillTool'))
            : null,
          draftSkills.length > 0
            ? h('div', { className: 'pa-skillList' }, draftSkills.map(name => {
              const skill = skillsByName.get(name)
              return h('div', { className: 'pa-skillRow', key: name },
                h('details', { className: 'pa-skillDetails' },
                  h('summary', { className: 'pa-skillSummary' },
                    h('span', { className: 'pa-skillChevron', 'aria-hidden': true }, '›'),
                    h('span', { className: 'pa-skillName' }, name),
                  ),
                  h('div', { className: 'pa-skillBody' },
                    skill
                      ? h(React.Fragment, null,
                        h('p', { className: 'pa-skillDescriptionText' }, skill.description),
                        h('pre', {
                          className: 'pa-skillInstructions',
                          tabIndex: 0,
                          'aria-label': `${t('roles.skillInstructions')}: ${name}`,
                        }, skill.instructions),
                      )
                      : h('p', { className: 'pa-hint is-warn' }, t('roles.skillMissing')),
                  ),
                ),
                h('div', { className: 'pa-skillActions' },
                  h('button', {
                    type: 'button',
                    className: 'pa-btn pa-btnGhost',
                    'aria-label': t('roles.skillEditAria', { name }),
                    disabled: editorDisabled || !skill,
                    onClick: () => openEditSkill(name),
                  }, t('roles.skillEdit')),
                  h('button', {
                    type: 'button',
                    className: 'pa-btn pa-btnGhost pa-btnDanger',
                    'aria-label': t('roles.skillRemoveAria', { name }),
                    title: t('roles.skillRemoveHint'),
                    disabled: editorDisabled,
                    onClick: () => removeRoleSkill(name),
                  }, t('roles.skillRemove')),
                ),
              )
            }))
            : null,
        )
        const editorTitle = editingNew
          ? t('roles.newTitle')
          : ((draft?.name || '').trim() || savedRole?.name || draft?.id || t('roles.roleId'))
        const editor = draft
          ? h('section', { className: 'pa-card' },
            h('div', { className: 'pa-editorHeader' },
              h('div', null,
                h('h2', { className: 'pa-editorTitle' },
                  editorTitle,
                  dirty ? h('span', { className: 'pa-badge pa-editorBadge' }, t('roles.unsaved')) : null,
                ),
                h('div', { className: 'pa-roleId' },
                  h('span', { className: 'pa-label' }, t('roles.roleId')),
                  h('code', { className: 'pa-mono' }, draft.id || t('roles.roleIdNew')),
                ),
              ),
            ),
            h('div', { className: 'pa-fieldRow' },
              h('div', { className: 'pa-field' },
                h('label', { className: 'pa-label', htmlFor: `${ids}-name` }, t('roles.name')),
                h('input', {
                  id: `${ids}-name`,
                  className: 'pa-input',
                  value: draft.name,
                  placeholder: t('roles.namePlaceholder'),
                  maxLength: 80,
                  disabled: editorDisabled,
                  onChange: (event) => updateDraft({ name: event.target.value }),
                }),
              ),
              h('div', { className: 'pa-field' },
                h('label', { className: 'pa-label', htmlFor: `${ids}-description` }, t('roles.description')),
                h('input', {
                  id: `${ids}-description`,
                  className: 'pa-input',
                  value: draft.description,
                  placeholder: t('roles.descriptionPlaceholder'),
                  maxLength: 240,
                  disabled: editorDisabled,
                  onChange: (event) => updateDraft({ description: event.target.value }),
                }),
              ),
            ),
            h('div', { className: 'pa-field' },
              h('label', { className: 'pa-label', htmlFor: `${ids}-instructions` }, t('roles.instructions')),
              h('textarea', {
                id: `${ids}-instructions`,
                className: 'pa-textarea pa-roleInstructions',
                value: draft.instructions,
                placeholder: t('roles.instructionsPlaceholder'),
                maxLength: 20000,
                disabled: editorDisabled,
                spellCheck: false,
                onChange: (event) => updateDraft({ instructions: event.target.value }),
              }),
              h('div', { className: 'pa-hintRow' },
                h('span', { className: 'pa-counter pa-pushRight' }, `${draft.instructions.length} / 20000`),
              ),
            ),
            renderSkills(),
            h('div', { className: 'pa-divider' }),
            h('div', { className: 'pa-field pa-modelField' },
              h('label', { className: 'pa-label', htmlFor: `${ids}-model` }, t('roles.model')),
              h('select', {
                id: `${ids}-model`,
                className: 'pa-select',
                value: modelKey(draft.model),
                disabled: editorDisabled,
                onChange: (event) => setModel(event.target.value),
              }, h(ModelSelectOptions, {
                groups: data.models || [],
                current: draft.model,
                lang,
                t,
                noneLabel: t('roles.modelInherit'),
              })),
              h('p', { className: 'pa-hint' },
                hasModels ? t('roles.modelHint') : t('roles.modelUnavailable'),
              ),
            ),
            h('details', { className: 'pa-fold' },
              h('summary', { className: 'pa-foldSummary' },
                h('span', { className: 'pa-foldTitle' }, t('roles.tools')),
                h('span', { className: 'pa-foldMeta' }, toolsSummary),
                h('span', { className: 'pa-foldChevron', 'aria-hidden': 'true' }, '›'),
              ),
              h('div', { className: 'pa-foldBody' },
                h('label', { className: 'pa-check' + (editorDisabled ? ' is-disabled' : '') },
                  h('input', {
                    type: 'checkbox',
                    checked: draft.allTools,
                    disabled: editorDisabled,
                    onChange: (event) => toggleAllTools(event.target.checked),
                  }),
                  h('span', null, t('roles.allTools')),
                ),
                h('p', { className: 'pa-hint' }, draft.allTools ? t('roles.toolsAllOffHint') : t('roles.allToolsHint')),
                draft.allTools ? null : h('div', { className: 'pa-toolGroups' }, renderToolGroups()),
              ),
            ),
            validation && dirty
              ? h('div', { className: 'pa-notice is-warn' }, validation)
              : null,
            confirmDelete
              ? h('div', {
                className: 'pa-confirm',
                onKeyDown: (event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    cancelDelete()
                  }
                },
              },
                h('div', null, t('roles.confirmDelete', { role: deleteFallback?.name || '—' })),
                h('div', { className: 'pa-actions' },
                  h('button', {
                    type: 'button',
                    ref: confirmDeleteRef,
                    className: 'pa-btn pa-btnDanger',
                    disabled: busy !== '',
                    onClick: () => void deleteRole(),
                  }, busy === 'delete' ? t('roles.deleting') : t('roles.confirmDeleteButton')),
                  h('button', {
                    type: 'button',
                    className: 'pa-btn',
                    disabled: busy !== '',
                    onClick: cancelDelete,
                  }, t('roles.confirmCancel')),
                ),
              )
              : null,
            h(Notice, { notice: actionNotice }),
            h('div', { className: 'pa-divider' }),
            h('div', { className: 'pa-actions' },
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnPrimary',
                disabled: editorDisabled || !dirty || Boolean(validation),
                onClick: () => void saveRole(),
              }, busy === 'save' ? t('roles.saving') : t('roles.save')),
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnGhost',
                disabled: editorDisabled || (!editingNew && !dirty),
                onClick: resetDraft,
              }, editingNew ? t('roles.cancelNew') : t('roles.reset')),
              !editingNew
                ? h('button', {
                  type: 'button',
                  ref: deleteButtonRef,
                  className: 'pa-btn pa-btnGhost pa-btnDanger pa-pushRight',
                  disabled: editorDisabled || roles.length <= 1 || !savedRole || dirty,
                  title: dirty ? t('roles.unsavedHint') : undefined,
                  onClick: () => setConfirmDelete(true),
                }, t('roles.delete'))
                : null,
            ),
            !editingNew && roles.length <= 1
              ? h('p', { className: 'pa-hint' }, t('roles.deleteLast'))
              : null,
          )
          : h('div', { className: 'pa-card' }, h('p', { className: 'pa-hint' }, t('roles.noRoles')))

        const headerControls = activeView === 'lead'
          ? projectPicker(changeProject)
          : h(React.Fragment, null,
            projectPicker(changeProject),
            h('button', {
              type: 'button',
              className: 'pa-btn pa-btnPrimary',
              disabled: busy !== '' || editingNew,
              onClick: startNew,
            }, `+ ${t('roles.new')}`),
          )

        let modal = null
        if (skillEditor) {
          const editModal = h(AppModal, {
            title: t('roles.skillEditTitle'),
            closeLabel: t('roles.closeModal'),
            onClose: closeSkillEditor,
            closeDisabled: skillEditor.busy,
            footer: h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: 'pa-btn',
                disabled: skillEditor.busy,
                onClick: closeSkillEditor,
              }, t('roles.confirmCancel')),
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnPrimary',
                disabled: skillEditor.busy,
                onClick: () => void saveSkillEditor(),
              }, skillEditor.busy ? t('roles.saving') : t('roles.save')),
            ),
          },
            h('p', { className: 'pa-hint' }, t('roles.skillEditHint')),
            h('div', { className: 'pa-field' },
              h('span', { className: 'pa-label' }, t('roles.skillName')),
              h('code', { className: 'pa-modalCode' }, skillEditor.name),
            ),
            h('div', { className: 'pa-field' },
              h('label', {
                className: 'pa-label',
                htmlFor: `${ids}-skill-edit-description`,
              }, t('roles.skillDescription')),
              h('textarea', {
                id: `${ids}-skill-edit-description`,
                className: 'pa-textarea pa-skillDescription',
                value: skillEditor.description,
                placeholder: t('roles.skillDescriptionPlaceholder'),
                maxLength: 500,
                disabled: skillEditor.busy,
                spellCheck: false,
                'data-modal-autofocus': '',
                onChange: (event) => setSkillEditor(previous => previous ? {
                  ...previous,
                  description: event.target.value,
                  error: '',
                } : previous),
              }),
            ),
            h('div', { className: 'pa-field' },
              h('label', {
                className: 'pa-label',
                htmlFor: `${ids}-skill-edit-instructions`,
              }, t('roles.skillInstructions')),
              h('textarea', {
                id: `${ids}-skill-edit-instructions`,
                className: 'pa-textarea pa-skillTextarea',
                value: skillEditor.instructions,
                placeholder: t('roles.skillInstructionsPlaceholder'),
                maxLength: 20000,
                disabled: skillEditor.busy,
                spellCheck: false,
                onChange: (event) => setSkillEditor(previous => previous ? {
                  ...previous,
                  instructions: event.target.value,
                  error: '',
                } : previous),
              }),
              h('div', { className: 'pa-hintRow' },
                h('p', { className: 'pa-hint' }, t('roles.skillInstructionsHint')),
                h('span', { className: 'pa-counter' }, `${(skillEditor.instructions || '').length} / 20000`),
              ),
            ),
            skillEditor.error
              ? h('div', { className: 'pa-notice is-error', role: 'alert' }, skillEditor.error)
              : null,
          )
          modal = Portal ? h(Portal, null, editModal) : editModal
        } else if (copyPicker) {
          const currentNames = new Set(
            (draft?.skills || []).filter(name => typeof name === 'string'),
          )
          const namesFor = (refs) => {
            const names = []
            for (const ref of refs || []) {
              const name = typeof ref === 'string' ? ref : ref?.name
              if (typeof name === 'string' && skillsByName.has(name)) names.push(name)
            }
            return names
          }
          const groups = []
          const referenced = new Set()
          for (const role of data.roles || []) {
            const isCurrent = Boolean(draft?.id && role.id === draft.id)
            const names = [...new Set(namesFor(isCurrent ? (draft?.skills || []) : (role.skills || [])))]
            if (names.length === 0) continue
            for (const name of names) referenced.add(name)
            groups.push({
              key: role.id,
              title: isCurrent ? `${role.name} (${t('roles.currentRole')})` : role.name,
              names,
            })
          }
          if (!draft?.id) {
            const names = [...new Set(namesFor(draft?.skills || []))]
            if (names.length > 0) {
              for (const name of names) referenced.add(name)
              groups.unshift({
                key: '__current__',
                title: t('roles.currentRole'),
                names,
              })
            }
          }
          const leadSkillNames = [...new Set(namesFor(data.leadSkills || []))]
          if (leadSkillNames.length > 0) {
            for (const name of leadSkillNames) referenced.add(name)
            groups.push({
              key: '__lead__',
              title: t('roles.tabLead'),
              names: leadSkillNames,
            })
          }
          const unassigned = skillLibrary
            .map(skill => skill.name)
            .filter(name => !referenced.has(name))
          if (unassigned.length > 0) {
            groups.push({
              key: '__unassigned__',
              title: t('roles.skillsUnassigned'),
              names: unassigned,
            })
          }
          const selectedNames = new Set(copyPicker.selected || [])
          const copyModal = h(AppModal, {
            title: t('roles.skillsCopyTitle'),
            closeLabel: t('roles.closeModal'),
            onClose: () => setCopyPicker(null),
            footer: h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: 'pa-btn',
                onClick: () => setCopyPicker(null),
              }, t('roles.confirmCancel')),
              h('button', {
                type: 'button',
                className: 'pa-btn pa-btnPrimary',
                disabled: selectedNames.size === 0,
                onClick: confirmCopyPicker,
              }, t('roles.skillsCopyConfirm')),
            ),
          },
            h('p', { className: 'pa-hint' }, t('roles.skillsCopyHint')),
            skillLibrary.length === 0
              ? h('p', { className: 'pa-hint' }, t('roles.skillsCopyEmpty'))
              : groups.map((group, groupIndex) => {
                const groupTitleId = `${ids}-copy-group-${groupIndex}`
                return h('div', {
                  className: 'pa-copyGroup',
                  key: group.key,
                  role: 'group',
                  'aria-labelledby': groupTitleId,
                },
                  h('div', { id: groupTitleId, className: 'pa-copyGroupTitle' }, group.title),
                  h('div', { className: 'pa-copyGroupItems' }, group.names.map(name => {
                    const skill = skillsByName.get(name)
                    const already = currentNames.has(name)
                    const checked = already || selectedNames.has(name)
                    return h('label', {
                      className: `pa-check${already ? ' is-disabled' : ''}`,
                      key: `${group.key}:${name}`,
                    },
                      h('input', {
                        type: 'checkbox',
                        checked,
                        disabled: already,
                        onChange: (event) => toggleCopySkill(name, event.target.checked),
                      }),
                      h('span', { className: 'pa-copySkillText' },
                        h('span', { className: 'pa-copySkillName' },
                          name,
                          already
                            ? h('span', { className: 'pa-badge' }, t('roles.skillInRole'))
                            : null,
                        ),
                        skill
                          ? h('span', { className: 'pa-copySkillDesc' }, skill.description)
                          : null,
                      ),
                    )
                  })),
                )
              }),
          )
          modal = Portal ? h(Portal, null, copyModal) : copyModal
        }

        if (activeView === 'lead') {
          return shell(
            h(React.Fragment, null,
              tabs,
              h(Notice, { notice: topNotice }),
              stateError
                ? h('div', { className: 'pa-actions' },
                  h('div', { className: 'pa-notice is-error', role: 'alert' },
                    t('roles.loadError', { message: stateError }),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'pa-btn',
                    onClick: () => setStateTick(value => value + 1),
                  }, t('roles.retry')),
                )
                : null,
              h(LeadSkillsPage, {
                key: projectId,
                t,
                portal: Portal,
                projectId,
                leadSkills: data.leadSkills,
                skillLibrary,
                onLeadSkillsChange: (next) => setData(previous => (
                  previous && previous.project?.id === projectId
                    ? { ...previous, leadSkills: next }
                    : previous
                )),
                onEditSkill: openEditSkill,
              }),
              modal,
            ),
            projectPicker(changeProject),
          )
        }

        return shell(
          h(React.Fragment, null,
            tabs,
            h(Notice, { notice: topNotice }),
            stateError
              ? h('div', { className: 'pa-actions' },
                h('div', { className: 'pa-notice is-error', role: 'alert' },
                  t('roles.loadError', { message: stateError }),
                ),
                !dirty ? h('button', {
                  type: 'button',
                  className: 'pa-btn',
                  onClick: () => setStateTick(value => value + 1),
                }, t('roles.retry')) : null,
              )
              : null,
            h('div', { className: 'pa-layout' },
              h('div', { className: 'pa-sidebar' },
                h('div', { className: 'pa-listHeading' },
                  t('roles.listTitle'),
                  h('span', { className: 'pa-countBadge' }, String(roles.length)),
                ),
                h('div', { className: 'pa-roleList' }, roleItems),
              ),
              editor,
            ),
            modal,
          ),
          headerControls,
        )
      }
    }

    function RoleLibraryIcon({ size = 18 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }),
        h('circle', { cx: 9, cy: 7, r: 4 }),
        h('path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }),
        h('path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }),
      )
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'project-agents: dictionaries')
        const t = ctx.locale.bind(NS)
        const CurrentTeamSection = CurrentTeamSectionFactory(t, ctx)
        const RoleLibraryPage = RoleLibraryPageFactory(t, ctx)
        const SessionTeamSection = function SessionTeamSection(props) {
          return h(CurrentTeamSection, { ...props, readOnly: true })
        }
        const ProjectTeamTab = function ProjectTeamTab(props) {
          return h('div', {
            className: 'pa-view',
            'data-project-team-view': '',
          },
            h('style', null, CSS),
            h('div', { className: 'pa-viewScroll' },
              h('div', { className: 'pa-viewInner' },
                h('h2', { className: 'pa-title' }, t('team.pageTitle')),
                h('p', { className: 'pa-subtitle' }, t('team.pageSubtitle')),
                h(CurrentTeamSection, { ...props, asTab: true }),
              ),
            ),
          )
        }

        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({
            name: 'main',
            key: ROLE_PANEL_ID,
            locale: NS,
          }, RoleLibraryPage)
        })

        ctx.slots.inject('sidebar.panellist', function* () {
          yield ctx.slots.register({
            name: 'sidebar.panellist',
            id: ROLE_PANEL_ID,
            order: 20,
            locale: NS,
            label: () => t('roles.nav'),
          }, RoleLibraryIcon)
        })

        ctx.slots.inject('conversation.session.panel.section', function* () {
          yield ctx.slots.register({
            name: 'conversation.session.panel.section',
            id: 'project-team',
            order: 10,
            label: () => t('team.nav'),
          }, SessionTeamSection)
        })

        ctx.slots.inject('conversation.view', function* () {
          yield ctx.slots.register({
            name: 'conversation.view',
            id: 'project-team',
            order: 30,
            label: () => t('team.nav'),
          }, ProjectTeamTab)
        })
      },
    }
  },
})
