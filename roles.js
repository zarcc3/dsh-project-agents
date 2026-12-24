/**
 * Pure project-role vocabulary shared by the Host plugin and its tests.
 *
 * Roles are plugin-owned profiles, not DSH Agent Presets. A role can change an
 * Agent's prompt, visible tool set, and default model without changing the
 * Agent's name or its composing preset.
 */

export const PROJECT_PRESET = 'project'

/** Host-injected instruction that keeps the Project lead reporting while it waits. */
export const LEAD_PROGRESS_SECTION_TEXT = `## 等待与进度
有 Worker 在运行时，不要长时间静默等待。使用 wait_agent 时把 timeout_ms 设为约 60000；每次等待超时后，先调用 project_list_agents 核对当前状态，再用 1–2 句话向用户汇报当前子 Agent 的简要进度（谁在运行、完成了什么、谁在等待或失败），然后继续等待。收到 Worker 完成或求助消息时应立即处理并按需汇报。不要用更长的超时静默阻塞到所有 Worker 结束。`

/** Host-injected instruction that batches pending skill proposals for user approval. */
export const LEAD_SKILL_SECTION_TEXT = `## 待审批的 Skill 提议
Worker 可以提交两类 Skill 提议：用 project_propose_skill 总结新增 Skill，或用 project_propose_skill_update 请求修改已有全局 Skill。两类提议都不会立即生效，也不会出现在 Worker 的技能目录中；它们会汇报给你，等待用户决定。
- 收到 Skill 提议汇报时，不要立即打断当前工作；不要在仍有 Worker 运行时询问用户，也不要仅因 Worker 提议就自行批准。
- 当你没有运行中的 Worker、已空闲并准备结束当前回复时，先调用 project_list_skill_proposals，一次性查看当前团队的全部待审批提议、当前全局 Skill 名称，以及每项的类型、目标状态和完整内容。
- 对新增提议，全局 Skill 名称必须唯一。先检查 name 是否已在全局 Skill 库中，或与本团队其他待审批新增提议重名；如果重复，请根据角色、项目或用途为它选择一个清晰且不重复的新名称，并在询问用户和批准时使用这个新名称。不要覆盖或替换已有 Skill。
- 对修改提议，不要改名。检查目标全局 Skill 是否存在，并查看 targetChanged 和 alreadyApplied：targetChanged 表示目标内容在提议后已经变化，批准会失败，必须告诉用户并让用户决定是否让 Worker 重新提交；alreadyApplied 表示当前内容已经与提议一致，批准只会关闭待审批项。修改会更新全局 Skill，影响所有引用它的主 Agent、角色和 Worker，但不会改变名称或角色引用。
- 如果有待审批提议，用一次清晰的问题（可使用 ask_user_question）统一询问用户是否应用。尽量合并成一个问题，逐条说明类型（新增或修改）、目标角色、最终 Skill 名称或修改目标、用途或修改摘要；如果新增提议改了名，说明原名和新名；修改提议要说明它是对现有全局内容的一次更新及其影响范围。这些 Skill 可以只适用于本项目或本机，不要求通用；优先说明它是否体现了用户偏好的做法，并让用户选择，不要以通用最佳实践覆盖用户倾向。同一目标有多个待审批版本时，说明差异和来源，让用户选择。
- 只有用户明确同意后才调用 project_resolve_skill_proposal：新增提议用 decision: approve，并用 name 传入最终的不重复名称；修改提议用 decision: approve，不要改名（可省略 name 或传入目标名称）。用户拒绝的调用 reject。不要在用户表态前调用，也不要指望自动替换或自动去重。
- 处理完所有决定后，向用户简短说明哪些 Skill 被新增加入、哪些全局 Skill 被修改、哪些被丢弃；用户之后还可以在角色库中查看、编辑全局内容或从角色移除引用。`

/** Host-injected instruction for the project lead's role-library management tools. */
export const LEAD_ROLE_MANAGEMENT_SECTION_TEXT = `## 角色库管理
你是 Project 主 Agent；可以在用户明确要求时维护当前项目的角色库。
- 添加角色使用 project_create_role：提供清晰的名称和角色提示词；可先用 project_list_roles 查看现有角色和可配置的工具名称。新角色默认只允许 read、glob、grep；如果职责需要编辑文件、终端、网络等能力，请明确设置 allowedTools，或在确实需要全部 Worker 工具时设 allTools: true。新角色不会自动获得 Skills 或默认模型；这些和现有角色的工具、模型、Skill 调整由用户在角色库中维护。
- 修改角色提示词使用 project_update_role_prompt：传入角色 id 和完整的新提示词。它只修改 instructions，保留角色名称、工具、默认模型和 Skill 索引；修改前先用 project_list_roles 了解当前提示词。
- 不要自行修改角色库，也不要因为 Worker 遇到工具或能力问题就悄悄修改角色；只有用户明确要求时才调用这些工具；如果缺少角色名称、提示词或工具范围等关键信息，先询问用户。
- 创建或修改后告诉用户角色名称/ID、变更内容及影响：绑定该角色的现有 Worker 会在下一次模型步使用新提示词，空闲 Worker 需要收到新消息才会继续；角色提示词不会重写已完成的历史对话。工具权限、默认模型和 Skill 索引请由用户在角色库中调整。`

/** Host-injected instruction for the project lead's direct Skill management tools. */
export const LEAD_SKILL_MANAGEMENT_SECTION_TEXT = `## 主 Agent Skill 管理
当前项目的主 Agent 可以配置自己的 Skill；主 Agent 配置的 Skill 会自动由所有子 Agent 继承，并出现在它们的技能目录中。用户可以在角色库的「主 Agent」页签中查看和维护这些配置。
- 查看可用全局 Skill 与当前主 Agent 配置时使用 project_list_skills。
- 只有用户明确要求新增全局 Skill 时，才使用 project_create_skill：提供全局唯一的 kebab-case name、description 和完整 instructions。它会直接创建全局 Skill 并自动配置给主 Agent，因此当前项目的主 Agent 与所有子 Agent 会在下一步获得该 Skill；不要用它处理 Worker 的待审批提议。
- 只有用户明确要求修改某个全局 Skill 时，才使用 project_update_skill：传入现有 name 和完整的 description、instructions；名称不可修改。它会直接更新全局内容，影响所有引用该 Skill 的主 Agent、角色和 Worker。修改前先用 project_list_skills 查看当前内容；如果存在针对该 Skill 的待审批修改提议，更新后可能让这些提议过期，需告知用户。
- 不要自行创建、修改、覆盖或删除全局 Skill，也不要因为 Worker 遇到能力问题就悄悄修改；需求不明确时先询问用户。Worker 提交的新增/修改提议仍需用户批准，并使用 project_resolve_skill_proposal 处理。`

/** Tools the Host plugin registers globally for Project leads. */
export const PROJECT_TOOL_NAMES = Object.freeze([
  'project_spawn_agent',
  'project_set_agent_role',
  'project_list_agents',
  'project_propose_skill',
  'project_propose_skill_update',
  'project_list_skill_proposals',
  'project_resolve_skill_proposal',
  'project_list_roles',
  'project_create_role',
  'project_update_role_prompt',
  'project_list_skills',
  'project_create_skill',
  'project_update_skill',
])

/**
 * Collaboration tools every project Worker keeps regardless of role policy.
 * The team_task_* tools only exist while DSH Agent Teams is enabled, but they
 * must stay in the allowlist so enabling Team mode makes them visible to Workers.
 */
export const COLLAB_TOOL_NAMES = Object.freeze([
  'send_message',
  'list_agents',
  'wait_agent',
  'team_task_create',
  'team_task_list',
  'team_task_get',
  'team_task_update',
  'project_propose_skill',
  'project_propose_skill_update',
])

/** DSH Skill identifier format and editable field limits shared by roles and proposals. */
export const ROLE_SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const ROLE_SKILL_LIMITS = Object.freeze({
  name: 80,
  description: 500,
  instructions: 20000,
})

/**
 * Every tool a project Worker can be allowed to use, grouped for the settings
 * page. A role may only narrow this catalogue.
 */
export const TOOL_CATALOG = Object.freeze([
  {
    id: 'files',
    title: { zh: '文件', en: 'Files' },
    tools: [
      { name: 'read', label: { zh: '读取文件', en: 'Read files' } },
      { name: 'read_image', label: { zh: '读取图片', en: 'Read images' } },
      { name: 'write', label: { zh: '写入文件', en: 'Write files' } },
      { name: 'edit', label: { zh: '编辑文件', en: 'Edit files' } },
      { name: 'apply_patch', label: { zh: '应用补丁', en: 'Apply patches' } },
    ],
  },
  {
    id: 'search',
    title: { zh: '搜索', en: 'Search' },
    tools: [
      { name: 'glob', label: { zh: '查找文件', en: 'Find files' } },
      { name: 'grep', label: { zh: '搜索内容', en: 'Search contents' } },
    ],
  },
  {
    id: 'shell',
    title: { zh: '终端与后台任务', en: 'Shell and jobs' },
    tools: [
      { name: 'bash', label: { zh: 'bash（Unix）', en: 'bash (Unix)' } },
      { name: 'pwsh', label: { zh: 'pwsh（Windows）', en: 'pwsh (Windows)' } },
      { name: 'job_list', label: { zh: '列出后台任务', en: 'List background jobs' } },
      { name: 'job_output', label: { zh: '读取后台任务输出', en: 'Read job output' } },
      { name: 'job_kill', label: { zh: '停止后台任务', en: 'Stop background jobs' } },
    ],
  },
  {
    id: 'web',
    title: { zh: '网络', en: 'Web' },
    tools: [
      { name: 'web_search', label: { zh: '网页搜索', en: 'Web search' } },
      { name: 'web_fetch', label: { zh: '读取网页', en: 'Fetch web pages' } },
    ],
  },
  {
    id: 'skills',
    title: { zh: '技能', en: 'Skills' },
    tools: [
      { name: 'skill', label: { zh: '加载项目技能', en: 'Load skills' } },
    ],
  },
  {
    id: 'work',
    title: { zh: '任务与交付', en: 'Work and delivery' },
    tools: [
      { name: 'todo_write', label: { zh: '维护任务清单', en: 'Maintain a task list' } },
      { name: 'present', label: { zh: '标记交付文件', en: 'Present deliverables' } },
    ],
  },
  {
    id: 'collaboration',
    title: { zh: '协作（始终启用）', en: 'Collaboration (always on)' },
    fixed: true,
    tools: [
      { name: 'send_message', label: { zh: '给 lead 发消息', en: 'Message the lead' } },
      { name: 'list_agents', label: { zh: '查看团队成员', en: 'List team members' } },
      { name: 'wait_agent', label: { zh: '等待团队消息', en: 'Wait for team messages' } },
      { name: 'team_task_create', label: { zh: '创建团队任务', en: 'Create team tasks' } },
      { name: 'team_task_list', label: { zh: '查看团队任务', en: 'List team tasks' } },
      { name: 'team_task_get', label: { zh: '读取团队任务', en: 'Read a team task' } },
      { name: 'team_task_update', label: { zh: '更新团队任务', en: 'Update team tasks' } },
      { name: 'project_propose_skill', label: { zh: '提议新 Skill', en: 'Propose a new skill' } },
      { name: 'project_propose_skill_update', label: { zh: '提议修改 Skill', en: 'Propose a skill update' } },
    ],
  },
])

/** Configurable non-collaboration worker tool names. */
export const WORKER_TOOL_NAMES = Object.freeze(
  TOOL_CATALOG
    .filter(group => group.fixed !== true)
    .flatMap(group => group.tools.map(tool => tool.name)),
)

const WORKER_TOOL_SET = new Set(WORKER_TOOL_NAMES)

const DEFAULT_ROLE_DEFINITIONS = [
  {
    id: 'general',
    name: '通用执行',
    description: '可靠执行任意分派任务，按需使用全部 Worker 工具。',
    instructions: [
      '你是可靠的通用执行者。拿到任务后先确认目标、范围与验收标准，再直接动手完成。',
      '优先查看项目中的现有代码、约定和文档，做最小但完整的改动；不要修改与本任务无关的内容。',
      '完成后说明你做了什么、产物路径、如何验证以及剩余风险。',
    ].join('\n'),
    allTools: true,
    allowedTools: [],
    model: null,
  },
  {
    id: 'developer',
    name: '开发实现',
    description: '负责代码实现、修复和重构，读写文件并运行验证。',
    instructions: [
      '你负责代码实现、缺陷修复和重构。开始前先读相关代码、测试和项目约定，理解调用链后再修改。',
      '做范围最小但完整的实现，保持现有风格；运行与改动相关的测试、类型检查或构建。',
      '如果任务涉及多个模块，先给出简短计划，再逐步实现并验证。不要提交或回滚不属于本任务的改动。',
      '完成后报告：改动摘要、关键文件、运行的检查及结果、仍存在的问题。',
    ].join('\n'),
    allTools: false,
    allowedTools: [
      'read', 'read_image', 'write', 'edit', 'apply_patch',
      'glob', 'grep',
      'bash', 'pwsh', 'job_list', 'job_output', 'job_kill',
      'web_search', 'web_fetch', 'skill', 'todo_write', 'present',
    ],
    model: null,
  },
  {
    id: 'reviewer',
    name: '代码审查',
    description: '独立审查改动，查找缺陷、回归风险与验证缺口，不直接改代码。',
    instructions: [
      '你是独立代码审查者。先理解目标、约束和实际 diff，再检查正确性、边界情况、兼容性、安全性与测试覆盖。',
      '不要修改代码，也不要只凭实现者的说明下结论；需要时运行只读检查或测试来验证。',
      '只报告有证据的问题，按严重程度排序，明确区分必须修复的问题、建议改进和已确认无问题的部分。',
      '完成后给出结论与关键证据（文件、行号、命令或日志）。',
    ].join('\n'),
    allTools: false,
    allowedTools: [
      'read', 'read_image', 'glob', 'grep',
      'bash', 'pwsh', 'job_list', 'job_output', 'job_kill',
      'web_search', 'web_fetch', 'skill', 'present',
    ],
    model: null,
  },
  {
    id: 'researcher',
    name: '调研分析',
    description: '调研技术方案、库和事实，产出带来源的结论，不写业务代码。',
    instructions: [
      '你负责技术调研和事实核查。先明确要回答的问题与判断标准，再阅读项目文件、文档和可靠的网络来源。',
      '优先使用一手资料；区分已验证事实、推断和未知。不要修改业务代码，除非任务明确要求。',
      '比较可选方案时列出成本、风险、兼容性和维护负担，并给出有条件的推荐。',
      '完成后给出结论、证据来源链接或文件路径、假设与未验证事项。',
    ].join('\n'),
    allTools: false,
    allowedTools: [
      'read', 'read_image', 'glob', 'grep',
      'web_search', 'web_fetch', 'skill', 'present',
    ],
    model: null,
  },
  {
    id: 'designer',
    name: '设计 / 图像',
    description: '负责界面设计、图片生成与视觉素材；出图时按项目技能调用本机工具。',
    instructions: [
      '你负责界面设计、图像生成和视觉素材。先确认目标、尺寸、风格、参考素材和输出目录。',
      '涉及图片生成时先加载项目提供的相关技能，严格按技能里的工具与流程执行，不要伪造图片或用其他方式假装生成。',
      '把产物保存到任务指定目录；完成后报告使用的提示词或参数、文件路径、尺寸或格式验证结果与剩余问题。',
      '如果依赖的工具或服务不可用，立即报告 lead，不要静默改用不可靠的替代方案。',
    ].join('\n'),
    allTools: false,
    allowedTools: [
      'read', 'read_image', 'write', 'edit', 'glob', 'grep',
      'bash', 'pwsh', 'job_list', 'job_output', 'job_kill',
      'skill', 'present',
    ],
    model: null,
  },
]

/** Fresh built-in roles for a project that has no role file yet. */
export function defaultRoles() {
  return structuredClone(DEFAULT_ROLE_DEFINITIONS).map(role => ({ ...role, skills: [] }))
}

/** Fresh role-library state with built-in roles and no assignments. */
export function initialState() {
  return { version: 1, roles: defaultRoles(), assignments: {}, leadSkills: [], skillProposals: [] }
}

/** Whether a value is a plain JSON object. */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function requiredBoundedText(value, max, label) {
  if (typeof value !== 'string') throw new Error(`${label}不能为空。`)
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`${label}不能为空。`)
  if (trimmed.length > max) throw new Error(`${label}不能超过 ${max} 个字符。`)
  return trimmed
}

function optionalBoundedText(value, max, label) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`${label}格式无效。`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw new Error(`${label}不能超过 ${max} 个字符。`)
  return trimmed
}

/** Validate and normalize a user-editable model route. */
export function normalizeModel(input) {
  if (!isPlainObject(input)) return null
  const provider = text(input.provider, 128)
  const model = text(input.model, 256)
  return provider && model ? { provider, model } : null
}

/** Validate a role id accepted by the management API and assignment store. */
export function isValidRoleId(value) {
  return typeof value === 'string'
    && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)
}

/** Whether a name can be registered as a DSH Skill identifier. */
export function isSkillName(value) {
  return typeof value === 'string' && ROLE_SKILL_NAME_PATTERN.test(value)
}

/** Validate one editable role Skill or Worker proposal content. */
export function normalizeSkillInput(input) {
  if (!isPlainObject(input)) throw new Error('Skill 数据格式无效。')
  const name = requiredBoundedText(input.name, ROLE_SKILL_LIMITS.name, 'Skill 名称')
  if (!ROLE_SKILL_NAME_PATTERN.test(name)) {
    throw new Error('Skill 名称只能包含小写字母、数字和连字符（kebab-case）。')
  }
  const description = requiredBoundedText(input.description, ROLE_SKILL_LIMITS.description, 'Skill 说明')
  const instructions = requiredBoundedText(
    input.instructions,
    ROLE_SKILL_LIMITS.instructions,
    'Skill 指引',
  )
  return { name, description, instructions }
}

function normalizeSkillRefs(input) {
  if (input === undefined) return []
  if (!Array.isArray(input)) throw new Error('Skill 列表格式无效。')
  const refs = []
  const names = new Set()
  for (const item of input) {
    const name = typeof item === 'string' ? item.trim() : ''
    if (!name) throw new Error('Skill 名称不能为空。')
    if (!ROLE_SKILL_NAME_PATTERN.test(name) || name.length > ROLE_SKILL_LIMITS.name) {
      throw new Error(`Skill 名称不合法：${name}；只能包含小写字母、数字和连字符（kebab-case）。`)
    }
    if (names.has(name)) throw new Error(`Skill 名称不能重复：${name}。`)
    names.add(name)
    refs.push(name)
  }
  return refs
}

function normalizeStoredSkill(input) {
  if (!isPlainObject(input)) return null
  const name = text(input.name, ROLE_SKILL_LIMITS.name)
  if (!name || !ROLE_SKILL_NAME_PATTERN.test(name)) return null
  const description = text(input.description, ROLE_SKILL_LIMITS.description)
  if (!description) return null
  const instructions = typeof input.instructions === 'string'
    ? input.instructions.trim().slice(0, ROLE_SKILL_LIMITS.instructions)
    : ''
  if (!instructions) return null
  return { name, description, instructions }
}

function normalizeStoredSkillRefs(input) {
  if (!Array.isArray(input)) return []
  const refs = []
  const names = new Set()
  for (const raw of input) {
    const name = typeof raw === 'string' ? raw.trim() : isPlainObject(raw) ? text(raw.name, ROLE_SKILL_LIMITS.name) : ''
    if (!name || !ROLE_SKILL_NAME_PATTERN.test(name) || names.has(name)) continue
    names.add(name)
    refs.push(name)
  }
  return refs
}

/** Validate a user-provided list of Skill names, rejecting invalid or duplicate names. */
export function normalizeLeadSkillRefs(input) {
  return normalizeSkillRefs(input)
}

/** Normalize a stored plugin-wide Skill library, dropping unusable or duplicate entries. */
export function normalizeSkillLibrary(input) {
  const rawSkills = Array.isArray(input)
    ? input
    : isPlainObject(input) && Array.isArray(input.skills) ? input.skills : []
  const skills = []
  const names = new Set()
  for (const raw of rawSkills) {
    const skill = normalizeStoredSkill(raw)
    if (!skill || names.has(skill.name)) continue
    names.add(skill.name)
    skills.push(skill)
  }
  return skills
}

function normalizeStoredSkillProposals(input, roleIds) {
  if (!Array.isArray(input)) return []
  const proposals = []
  const ids = new Set()
  for (const raw of input) {
    if (!isPlainObject(raw)) continue
    const id = text(raw.id, 80)
    const rootSessionId = text(raw.rootSessionId, 256)
    const roleId = text(raw.roleId, 64)
    if (!id || !rootSessionId || !roleId || !roleIds.has(roleId) || ids.has(id)) continue
    const skill = normalizeStoredSkill(raw)
    if (!skill) continue
    ids.add(id)
    const kind = raw.kind === 'update' ? 'update' : 'create'
    const proposal = {
      id,
      rootSessionId,
      roleId,
      kind,
      ...skill,
      sourceSessionId: text(raw.sourceSessionId, 256),
      sourceName: text(raw.sourceName, 256),
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    }
    if (kind === 'update') {
      proposal.baseDescription = text(raw.baseDescription, ROLE_SKILL_LIMITS.description)
      proposal.baseInstructions = typeof raw.baseInstructions === 'string'
        ? raw.baseInstructions.trim().slice(0, ROLE_SKILL_LIMITS.instructions)
        : ''
    }
    proposals.push(proposal)
  }
  return proposals
}

/** Normalize one editable role input, or throw a user-facing error. */
export function normalizeRoleInput(input) {
  if (!isPlainObject(input)) throw new Error('角色数据格式无效。')
  const id = input.id === undefined || input.id === null || input.id === '' ? null : input.id
  if (id !== null && !isValidRoleId(id)) {
    throw new Error('角色 ID 只能包含小写字母、数字、连字符或下划线，且以字母或数字开头。')
  }
  const name = requiredBoundedText(input.name, 80, '角色名称')
  const description = optionalBoundedText(input.description, 240, '角色说明')
  const instructions = requiredBoundedText(input.instructions, 20000, '角色提示词')
  const allTools = input.allTools === true
  const rawTools = allTools ? [] : Array.isArray(input.allowedTools) ? input.allowedTools : []
  const allowed = []
  const unknown = []
  for (const value of rawTools) {
    if (typeof value !== 'string' || allowed.includes(value)) continue
    if (WORKER_TOOL_SET.has(value)) allowed.push(value)
    else unknown.push(value)
  }
  if (unknown.length > 0) {
    throw new Error(`未知的工具：${unknown.join(', ')}。`)
  }
  if (!allTools && allowed.length === 0) {
    throw new Error('请为角色选择至少一个工具，或选择“全部工具”。')
  }
  const normalizedModel = normalizeModel(input.model)
  if (input.model !== undefined && input.model !== null && normalizedModel === null) {
    throw new Error('默认模型需要同时指定 provider 和 model，或留空表示跟随主 Agent。')
  }
  const skills = normalizeSkillRefs(input.skills)
  return {
    id,
    name,
    description,
    instructions,
    allTools,
    allowedTools: allowed,
    model: normalizedModel,
    skills,
  }
}

/** Normalize a role prompt for a targeted prompt-only update. */
export function normalizeRoleInstructions(input) {
  return requiredBoundedText(input, 20000, '角色提示词')
}

function normalizeStoredRole(input, fallbackId) {
  if (!isPlainObject(input)) return null
  const id = isValidRoleId(input.id) ? input.id : fallbackId
  if (!id) return null
  const name = text(input.name, 80)
  if (!name) return null
  const allTools = input.allTools === true
  const allowed = []
  if (!allTools && Array.isArray(input.allowedTools)) {
    for (const value of input.allowedTools) {
      if (typeof value === 'string' && WORKER_TOOL_SET.has(value) && !allowed.includes(value)) {
        allowed.push(value)
      }
    }
  }
  return {
    id,
    name,
    description: text(input.description, 240),
    instructions: typeof input.instructions === 'string'
      ? input.instructions.trim().slice(0, 20000)
      : '',
    allTools,
    allowedTools: allTools ? [] : allowed,
    model: normalizeModel(input.model),
    skills: normalizeStoredSkillRefs(input.skills),
  }
}

function normalizeAssignments(input, roleIds) {
  const assignments = {}
  if (!isPlainObject(input)) return assignments
  const fallback = roleIds.values().next().value
  for (const [agentId, raw] of Object.entries(input)) {
    if (!agentId || !isPlainObject(raw)) continue
    const rootSessionId = text(raw.rootSessionId, 256)
    const parentSessionId = text(raw.parentSessionId, 256)
    const roleId = text(raw.roleId, 64)
    if (!roleId) continue
    assignments[agentId] = {
      roleId: roleIds.has(roleId) ? roleId : fallback,
      rootSessionId: rootSessionId || parentSessionId || agentId,
      parentSessionId: parentSessionId || rootSessionId || agentId,
      name: text(raw.name, 256),
      label: text(raw.label, 240),
      task: text(raw.task, 20000),
      model: normalizeModel(raw.model),
      createdAt: typeof raw.createdAt === 'string'
        ? raw.createdAt
        : (typeof raw.updatedAt === 'string' ? raw.updatedAt : ''),
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    }
  }
  return assignments
}

/**
 * Normalize a stored project file. Missing or unusable roles fall back to the
 * built-in library; assignments are repaired to the first surviving role.
 */
export function normalizeState(input) {
  if (!isPlainObject(input)) return initialState()
  const rawRoles = Array.isArray(input.roles) ? input.roles : []
  const roles = []
  const seen = new Set()
  for (const raw of rawRoles) {
    const role = normalizeStoredRole(raw)
    if (!role || seen.has(role.id)) continue
    seen.add(role.id)
    roles.push(role)
  }
  const finalRoles = roles.length > 0 ? roles : defaultRoles()
  const roleIds = new Set(finalRoles.map(role => role.id))
  return {
    version: 1,
    roles: finalRoles,
    assignments: normalizeAssignments(input.assignments, roleIds),
    leadSkills: normalizeStoredSkillRefs(input.leadSkills),
    skillProposals: normalizeStoredSkillProposals(input.skillProposals, roleIds),
  }
}

/** The role a worker should use when its recorded role no longer exists. */
export function fallbackRole(roles) {
  return roles[0]
}

/** Resolve one role by id, falling back to the first role in the library. */
export function resolveRole(roles, roleId) {
  return roles.find(role => role.id === roleId) ?? fallbackRole(roles)
}

/**
 * Effective tools for a role: the selected role tools plus mandatory
 * collaboration tools. `allTools` selects every configurable worker tool.
 */
export function effectiveToolsForRole(role) {
  const tools = role?.allTools === true
    ? [...WORKER_TOOL_NAMES]
    : Array.isArray(role?.allowedTools) ? [...role.allowedTools] : []
  return [...new Set([...tools, ...COLLAB_TOOL_NAMES])]
}

/** Render the complete, self-contained persona for a project Worker. */
export function workerPrompt(role, options = {}) {
  const canUseSkills = effectiveToolsForRole(role).includes('skill')
  const hasSharedLeadSkills = options?.hasSharedLeadSkills === true
  return [
    `You are a project Worker agent in DeepSeek Harness. Your current role is “${role.name}” (role id: ${role.id}).`,
    '',
    role.instructions,
    '',
    '## Project team rules',
    '- The root agent “lead” manages this project and assigns your work. Stay within the task scope you were given.',
    '- You do not see the lead’s conversation. Ask the lead through `send_message` when a key fact is missing or you are blocked.',
    '- Coordinate through the lead. If you message another worker directly, keep the lead informed of decisions and blockers.',
    '- Keep working with the tools your current role allows. If the role lacks a tool you need, tell the lead instead of trying to bypass the restriction.',
    ...(canUseSkills
      ? ['- Your session skill catalog may include skills configured for your role and skills shared with all sub-Agents by the project main Agent. When a skill matches the task, call `skill` with its exact name and follow it before acting.']
      : hasSharedLeadSkills
        ? ['- Your session skill catalog includes skills shared with all sub-Agents by the project main Agent. When a skill matches the task, call `skill` with its exact name and follow it before acting.']
        : []),
    '- If your work produces a durable local method or a procedure the user prefers that would guide later Workers in this role, you may summarize it as a proposal with `project_propose_skill`. Skills may be specific to this project or machine and do not need to be general; prefer concrete, user-preferred steps over generic best practices. A proposal is not active until the user approves it; the lead will ask when it is idle and no Worker is running. Mention any skill proposal in your final report.',
    '- If an existing Skill available to you (from your role or shared by the project main Agent) has a concrete gap or outdated step, you may request an update with `project_propose_skill_update`: send the existing Skill name and the revised description and instructions. An existing Skill cannot be renamed. Like a new-skill proposal, it is not active until the user approves it; mention it in your final report.',
    '- When you finish, report what you did, the files or artifacts you produced, how you verified them, and any remaining risks or open questions.',
    '- Your role can change during the session. Follow the latest role instructions in this prompt.',
  ].join('\n')
}

/** Render the live role catalogue that the project lead reads before choosing a role. */
export function leadRoleCatalog(roles, skillLibrary = []) {
  const skillsByName = new Map(
    (Array.isArray(skillLibrary) ? skillLibrary : []).map(skill => [skill.name, skill]),
  )
  const lines = [
    '## Project role catalogue',
    'The following roles are available in this project. Use the role id with `project_spawn_agent` or `project_set_agent_role`. The catalogue is maintained by the user in the Role library sidebar page.',
    '',
  ]
  if (!roles || roles.length === 0) {
    lines.push('No roles are defined yet. Ask the user to create one in the Role library sidebar page before delegating.')
  } else {
    for (const role of roles) {
      const detail = role.description ? ` — ${role.description}` : ''
      const modelNote = role.model
        ? ` [default model: ${role.model.provider}/${role.model.model}]`
        : ''
      lines.push(`- \`${role.id}\` (${role.name})${detail}${modelNote}`)
      const skills = effectiveToolsForRole(role).includes('skill') && Array.isArray(role.skills)
        ? role.skills.map(skill => {
          if (typeof skill === 'string') return skillsByName.get(skill)?.name ?? skill
          return skill?.name ?? ''
        }).filter(Boolean)
        : []
      if (skills.length > 0) lines.push(`  Skills: ${skills.join(', ')}`)
    }
  }
  return lines.join('\n')
}

/** Compact role view used by the team page and the model-facing list tool. */
export function roleView(role) {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    allTools: role.allTools,
    allowedTools: role.allowedTools,
    tools: effectiveToolsForRole(role),
    model: role.model,
  }
}
