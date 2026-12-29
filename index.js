/**
 * Project-scoped subagent roles, role-aware delegation, and the Host API behind
 * the current-team panel and role-library settings page.
 *
 * The plugin only uses public DSH services plus Node built-ins, so the bundle
 * has no runtime npm dependencies. Editable roles are deliberately separate
 * from Agent Presets: a Worker keeps its preset and Agent name for its whole
 * life while its role prompt, visible tools, and optional default model change.
 */

import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  COLLAB_TOOL_NAMES,
  LEAD_PROGRESS_SECTION_TEXT,
  LEAD_ROLE_MANAGEMENT_SECTION_TEXT,
  LEAD_SKILL_SECTION_TEXT,
  LEAD_SKILL_MANAGEMENT_SECTION_TEXT,
  PROJECT_PRESET,
  PROJECT_TOOL_NAMES,
  ROLE_SKILL_LIMITS,
  TOOL_CATALOG,
  effectiveToolsForRole,
  fallbackRole,
  isSkillName,
  isPlainObject,
  leadRoleCatalog,
  normalizeLeadSkillRefs,
  normalizeRoleInstructions,
  normalizeSkillLibrary,
  normalizeSkillInput,
  normalizeRoleInput,
  normalizeState,
  resolveRole,
  roleView,
  workerPrompt,
} from './roles.js'

export const name = 'project-agents'
export const inject = ['tools', 'skills', 'subagents', 'agents', 'agentPresets', 'systemPrompt', 'webServer']

const ROUTE_ROOT = '/plugin-api/project-agents'
const STATE_DIRECTORY = '.dsh'
const STATE_FILE = 'project-agents.json'
const MAX_BODY_BYTES = 1024 * 1024
const MODEL_CACHE_MS = 15_000
const ROLE_CATALOG_SECTION = 'project:role-catalog'
const LEAD_PROGRESS_SECTION = 'project:lead-progress'
const LEAD_SKILL_SECTION = 'project:lead-skill-proposals'
const LEAD_ROLE_MANAGEMENT_SECTION = 'project:lead-role-management'
const LEAD_SKILL_MANAGEMENT_SECTION = 'project:lead-skill-management'
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'
const ROLE_SKILL_PROVIDER = 'project-role-skills'
const CENTRAL_SKILLS_DIRECTORY = 'project-agents'
const CENTRAL_SKILLS_FILE = 'skills.json'
const HOST_TOOL_CATALOG = TOOL_CATALOG
  .map(group => ({
    ...group,
    tools: group.tools.filter(tool => tool.name !== (process.platform === 'win32' ? 'bash' : 'pwsh')),
  }))
  .filter(group => group.tools.length > 0)

/** Native delegation paths that would bypass project role management. */
const BYPASS_DELEGATION_TOOLS = Object.freeze([
  'subagent',
  'subagent_fork',
  'spawn_teammate',
  'workflow',
])

function messageOf(error) {
  if (error && typeof error === 'object') {
    if (typeof error.message === 'string') return error.message
    if (typeof error.code === 'string') return error.code
  }
  return String(error)
}

function nowIso() {
  return new Date().toISOString()
}

function statePath(projectPath) {
  return join(projectPath, STATE_DIRECTORY, STATE_FILE)
}

function defaultCentralSkillsFile() {
  const profileDirectory = process.env.DSH_PROFILE_DIR?.trim()
  if (profileDirectory) return join(profileDirectory, CENTRAL_SKILLS_DIRECTORY, CENTRAL_SKILLS_FILE)
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  const profile = process.env.DSH_PROFILE?.trim() || 'desktop'
  return join(home, 'profiles', profile, CENTRAL_SKILLS_DIRECTORY, CENTRAL_SKILLS_FILE)
}

function comparablePath(value) {
  const absolute = resolve(value)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function samePath(left, right) {
  return comparablePath(left) === comparablePath(right)
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

async function readBody(request) {
  return await new Promise((resolvePromise, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'Request body is too large.'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (chunks.length === 0) {
        resolvePromise({})
        return
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolvePromise(JSON.parse(text))
      } catch {
        reject(new HttpError(400, 'Request body must be valid JSON.'))
      }
    })
    request.on('error', reject)
  })
}

function sendJson(response, status, value) {
  if (response.writableEnded || response.destroyed) return
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(body)
}

function methodNotAllowed(response, allowed) {
  if (response.headersSent) return
  response.writeHead(405, {
    allow: allowed.join(', '),
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify({
    ok: false,
    error: { message: `Method not allowed. Use ${allowed.join(' or ')}.` },
  }))
}

export async function apply(ctx, config = {}) {
  /** project path -> in-memory role-library state (the durable copy is on disk). */
  const stateCache = new Map()
  /** project path -> serialized mutation tail. */
  const stateLocks = new Map()
  /** child session id -> role reservation made before the child is published. */
  const pendingRoles = new Map()
  /** agent id -> runtime bindings owned by this plugin instance. */
  const bindings = new Map()
  /** Cache the expensive cold-session read, keeping both its header and selected preset. */
  const sessionInfoCache = new Map()
  /** Worker session id -> assigned task titles read from its lead messages. */
  const taskTitleCache = new Map()
  let modelCache = { at: 0, value: [] }
  /** Plugin-wide Skill library stored outside any project directory. */
  const centralSkillsFile = typeof config?.skillsFile === 'string' && config.skillsFile.trim()
    ? resolve(config.skillsFile.trim())
    : defaultCentralSkillsFile()
  let centralSkills = []
  let centralSkillsByName = new Map()
  let centralSkillsLock = Promise.resolve()

  function rebuildCentralSkillMap() {
    centralSkillsByName = new Map(centralSkills.map(skill => [skill.name, skill]))
  }

  function withCentralSkillsLock(task) {
    const current = centralSkillsLock.catch(() => {}).then(task)
    centralSkillsLock = current.catch(() => {})
    return current
  }

  async function persistCentralSkills() {
    const temporary = `${centralSkillsFile}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    await fs.mkdir(dirname(centralSkillsFile), { recursive: true })
    await fs.writeFile(temporary, `${JSON.stringify({ version: 1, skills: centralSkills }, null, 2)}\n`, 'utf8')
    try {
      await fs.rename(temporary, centralSkillsFile)
    } catch (error) {
      await fs.unlink(temporary).catch(() => {})
      throw error
    }
  }

  async function loadCentralSkills() {
    try {
      const raw = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
      centralSkills = normalizeSkillLibrary(raw)
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`[project-agents] Could not read ${centralSkillsFile}: ${messageOf(error)}`)
      }
      centralSkills = []
    }
    rebuildCentralSkillMap()
  }

  function uniqueCentralSkillName(base) {
    for (let index = 2; index < 1000; index += 1) {
      const suffix = `-${index}`
      const head = base
        .slice(0, Math.max(1, ROLE_SKILL_LIMITS.name - suffix.length))
        .replace(/-+$/u, '')
      const candidate = `${head}${suffix}`
      if (isSkillName(candidate) && !centralSkillsByName.has(candidate)) return candidate
    }
    throw new Error(`Could not build a unique name for skill "${base}".`)
  }

  function sameSkillContent(left, right) {
    return left?.description === right?.description
      && left?.instructions === right?.instructions
  }

  async function importLegacyCentralSkill(skill) {
    const normalized = normalizeSkillInput(skill)
    return await withCentralSkillsLock(async () => {
      const sameName = centralSkillsByName.get(normalized.name)
      if (sameName && sameSkillContent(sameName, normalized)) return sameName.name
      const sameContent = centralSkills.find(item => sameSkillContent(item, normalized))
      if (sameContent) return sameContent.name
      const name = sameName ? uniqueCentralSkillName(normalized.name) : normalized.name
      const previous = centralSkills
      centralSkills = [...centralSkills, { ...normalized, name }]
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previous
        rebuildCentralSkillMap()
        throw error
      }
      return name
    })
  }

  async function addCentralSkill(skill) {
    const normalized = normalizeSkillInput(skill)
    return await withCentralSkillsLock(async () => {
      if (centralSkillsByName.has(normalized.name)) {
        throw new Error(`全局 Skill "${normalized.name}" 已存在；请换一个不重复的名称。`)
      }
      const previous = centralSkills
      centralSkills = [...centralSkills, normalized]
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previous
        rebuildCentralSkillMap()
        throw error
      }
      return normalized
    })
  }

  async function editCentralSkill(skill) {
    const normalized = normalizeSkillInput(skill)
    return await withCentralSkillsLock(async () => {
      const index = centralSkills.findIndex(item => item.name === normalized.name)
      if (index < 0) throw new Error(`全局 Skill "${normalized.name}" 不存在。`)
      const previous = centralSkills
      const next = [...centralSkills]
      next[index] = normalized
      centralSkills = next
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previous
        rebuildCentralSkillMap()
        throw error
      }
      return normalized
    })
  }

  async function applyCentralSkillUpdate(skill, base) {
    const normalized = normalizeSkillInput(skill)
    return await withCentralSkillsLock(async () => {
      const current = centralSkillsByName.get(normalized.name)
      if (!current) throw new Error(`全局 Skill "${normalized.name}" 不存在，无法应用修改。`)
      if (sameSkillContent(current, normalized)) {
        return { skill: current, changed: false, previous: current }
      }
      const baseContent = {
        description: typeof base?.description === 'string' ? base.description : '',
        instructions: typeof base?.instructions === 'string' ? base.instructions : '',
      }
      if (!sameSkillContent(current, baseContent)) {
        throw new Error(`全局 Skill "${normalized.name}" 的内容在提议后已改变；请重新询问用户，或让 Worker 重新提交修改提议。`)
      }
      const previousList = centralSkills
      const previousSkill = current
      centralSkills = centralSkills.map(item => (
        item.name === normalized.name ? normalized : item
      ))
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previousList
        rebuildCentralSkillMap()
        throw error
      }
      return { skill: normalized, changed: true, previous: previousSkill }
    })
  }

  async function revertCentralSkillUpdate(name, expectedSkill, previousSkill) {
    if (!previousSkill) return false
    return await withCentralSkillsLock(async () => {
      const current = centralSkillsByName.get(name)
      if (!current || !sameSkillContent(current, expectedSkill)) return false
      const previousList = centralSkills
      centralSkills = centralSkills.map(item => (
        item.name === name ? { ...previousSkill, name } : item
      ))
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previousList
        rebuildCentralSkillMap()
        throw error
      }
      return true
    })
  }

  async function removeCentralSkill(name) {
    return await withCentralSkillsLock(async () => {
      if (!centralSkillsByName.has(name)) return false
      const previous = centralSkills
      centralSkills = centralSkills.filter(skill => skill.name !== name)
      rebuildCentralSkillMap()
      try {
        await persistCentralSkills()
      } catch (error) {
        centralSkills = previous
        rebuildCentralSkillMap()
        throw error
      }
      return true
    })
  }

  async function loadKnownProjectStates({ strict = false } = {}) {
    const loaded = []
    const unavailable = []
    for (const project of await listProjects()) {
      try {
        loaded.push({
          project,
          state: await loadProjectState(project.path, { fresh: true }),
        })
      } catch (error) {
        if (strict) throw error
        unavailable.push({ projectId: project.id, projectTitle: project.title })
        console.warn(`[project-agents] Could not inspect project ${project.id} for skill usage: ${messageOf(error)}`)
      }
    }
    return { loaded, unavailable }
  }

  function skillUsageEntries(loaded) {
    const usage = new Map()
    for (const { project, state } of loaded) {
      for (const role of state.roles ?? []) {
        const seen = new Set()
        for (const ref of role.skills ?? []) {
          const name = typeof ref === 'string' ? ref : ref?.name
          if (typeof name !== 'string' || !name || seen.has(name)) continue
          seen.add(name)
          const entries = usage.get(name) ?? []
          entries.push({
            projectId: project.id,
            projectTitle: project.title,
            roleId: role.id,
            roleName: role.name,
          })
          usage.set(name, entries)
        }
      }
    }
    return usage
  }

  function skillModificationEntries(loaded) {
    const modifications = new Map()
    for (const { project, state } of loaded) {
      for (const proposal of state.skillProposals ?? []) {
        if (proposal.kind !== 'update') continue
        const role = (state.roles ?? []).find(item => item.id === proposal.roleId)
        const entries = modifications.get(proposal.name) ?? []
        entries.push({
          projectId: project.id,
          projectTitle: project.title,
          roleId: proposal.roleId,
          roleName: role?.name ?? proposal.roleId,
          proposalId: proposal.id,
          sourceName: proposal.sourceName || '',
        })
        modifications.set(proposal.name, entries)
      }
    }
    return modifications
  }

  function leadSkillUsageEntries(loaded) {
    const usage = new Map()
    for (const { project, state } of loaded) {
      const seen = new Set()
      for (const ref of state.leadSkills ?? []) {
        if (typeof ref !== 'string' || !ref || seen.has(ref)) continue
        seen.add(ref)
        const entries = usage.get(ref) ?? []
        entries.push({
          projectId: project.id,
          projectTitle: project.title,
        })
        usage.set(ref, entries)
      }
    }
    return usage
  }

  async function collectSkillImpact() {
    const { loaded, unavailable } = await loadKnownProjectStates({ strict: false })
    return {
      usage: skillUsageEntries(loaded),
      leadUsage: leadSkillUsageEntries(loaded),
      modifications: skillModificationEntries(loaded),
      incomplete: unavailable.length > 0,
    }
  }

  async function removeGlobalSkill(name) {
    if (!centralSkillsByName.has(name)) throw new HttpError(404, `全局 Skill "${name}" 不存在。`)
    const { loaded } = await loadKnownProjectStates({ strict: true })
    const affected = []
    for (const { project, state } of loaded) {
      const roleCount = (state.roles ?? []).filter(role => (
        (role.skills ?? []).some(ref => (typeof ref === 'string' ? ref : ref?.name) === name)
      )).length
      const proposalCount = (state.skillProposals ?? []).filter(proposal => (
        proposal.kind === 'update' && proposal.name === name
      )).length
      const leadCount = (state.leadSkills ?? []).includes(name) ? 1 : 0
      if (roleCount > 0 || proposalCount > 0 || leadCount > 0) {
        affected.push({ project, roleCount, proposalCount, leadCount })
      }
    }
    let cleanedProjects = 0
    let cleanedRoles = 0
    let cleanedProposals = 0
    let cleanedLeadReferences = 0
    try {
      for (const item of affected) {
        await mutateProjectState(item.project.path, (state) => {
          for (const role of state.roles ?? []) {
            if (!Array.isArray(role.skills)) continue
            role.skills = role.skills.filter(ref => (
              (typeof ref === 'string' ? ref : ref?.name) !== name
            ))
          }
          state.skillProposals = (state.skillProposals ?? []).filter(proposal => !(
            proposal.kind === 'update' && proposal.name === name
          ))
          state.leadSkills = (state.leadSkills ?? []).filter(ref => ref !== name)
          return null
        })
        cleanedProjects += 1
        cleanedRoles += item.roleCount
        cleanedProposals += item.proposalCount
        cleanedLeadReferences += item.leadCount
        reconcileProjectAgentSkills(item.project.path)
      }
      const removed = await removeCentralSkill(name)
      if (!removed) throw new Error(`全局 Skill "${name}" 已不存在。`)
    } catch (error) {
      const message = cleanedProjects > 0
        ? `删除全局 Skill "${name}" 未完全完成：已清理 ${cleanedProjects} 个项目（${cleanedRoles} 个角色引用、${cleanedLeadReferences} 个主 Agent 配置、${cleanedProposals} 条待审批修改提议），但全局 Skill 仍保留。请刷新后重试。`
        : `删除全局 Skill "${name}" 失败：${messageOf(error)}`
      console.warn(`[project-agents] Global skill deletion failed: ${messageOf(error)}`)
      throw new HttpError(409, message)
    }
    reconcileAllAgentSkills()
    return {
      removedFromProjects: affected.length,
      removedFromRoles: cleanedRoles,
      removedLeadReferences: cleanedLeadReferences,
      removedModificationProposals: cleanedProposals,
    }
  }

  function resolveSkillDefinitions(refs) {
    const definitions = []
    const seen = new Set()
    for (const ref of Array.isArray(refs) ? refs : []) {
      const name = typeof ref === 'string' ? ref : ref?.name
      if (typeof name !== 'string' || seen.has(name)) continue
      const skill = centralSkillsByName.get(name)
      if (!skill) continue
      seen.add(name)
      definitions.push(skill)
    }
    return definitions
  }

  function resolveRoleSkillDefinitions(role) {
    return resolveSkillDefinitions(role?.skills)
  }

  function resolveLeadSkillDefinitions(state) {
    return resolveSkillDefinitions(state?.leadSkills)
  }

  function workerSkillResolution(role, state) {
    const roleCanLoad = effectiveToolsForRole(role).includes('skill')
    const definitions = []
    const seen = new Set()
    const candidates = [
      ...(roleCanLoad ? resolveRoleSkillDefinitions(role) : []),
      ...resolveLeadSkillDefinitions(state),
    ]
    for (const skill of candidates) {
      if (seen.has(skill.name)) continue
      seen.add(skill.name)
      definitions.push(skill)
    }
    return {
      definitions,
      signature: JSON.stringify({ definitions }),
    }
  }

  function centralSkillSummaries() {
    return centralSkills.map(skill => ({ name: skill.name, description: skill.description }))
  }

  function roleDetailSchema() {
    return {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        instructions: { type: 'string' },
        allTools: { type: 'boolean' },
        allowedTools: { type: 'array', items: { type: 'string' } },
        model: { type: 'string' },
        skills: { type: 'array', items: { type: 'string' } },
      },
      required: ['id', 'name', 'description', 'instructions', 'allTools', 'allowedTools', 'model', 'skills'],
    }
  }

  function roleLibraryRole(role) {
    return {
      id: role.id,
      name: role.name,
      description: role.description || '',
      instructions: role.instructions,
      allTools: role.allTools === true,
      allowedTools: Array.isArray(role.allowedTools) ? [...role.allowedTools] : [],
      model: role.model ? `${role.model.provider}/${role.model.model}` : '',
      skills: Array.isArray(role.skills) ? [...role.skills] : [],
    }
  }

  function skillDetailSchema() {
    return {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        instructions: { type: 'string' },
      },
      required: ['name', 'description', 'instructions'],
    }
  }

  function configurableWorkerToolNames() {
    return HOST_TOOL_CATALOG
      .filter(group => group.fixed !== true)
      .flatMap(group => group.tools.map(tool => tool.name))
  }

  function defaultWorkerRoleTools() {
    const available = configurableWorkerToolNames()
    return ['read', 'glob', 'grep'].filter(name => available.includes(name))
  }

  function selectedPresetForSession(session, header) {
    const registry = ctx.get('agentPresets')
    if (session && typeof registry?.presetForSession === 'function') {
      try {
        const recorded = registry.presetForSession(session)
        if (typeof recorded === 'string' && recorded.length > 0) return recorded
      } catch {
        // Fall back to the creation header when the projection is unavailable.
      }
    }
    return header?.agentPreset
  }

  function presetOf(agent) {
    const registry = ctx.get('agentPresets')
    if (agent?.ctx && typeof registry?.composedPreset === 'function') {
      try {
        const composed = registry.composedPreset(agent.ctx)
        if (typeof composed === 'string' && composed.length > 0) return composed
      } catch {
        // Fall back to the recorded session selection.
      }
    }
    return selectedPresetForSession(agent?.session, agent?.session?.header)
  }

  function snapshotPreset(snapshot) {
    let preset = snapshot?.session?.agentPreset
    for (const event of snapshot?.events ?? []) {
      if (event?.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string') {
        preset = event.data.agentPreset
      }
    }
    return preset
  }

  function isProjectLead(agent) {
    return isProjectRoot(agent)
  }

  function isProjectWorker(agent) {
    const header = sessionHeaderFor(agent)
    return pendingRoles.has(agent.id)
      || (presetOf(agent) === PROJECT_PRESET && isSubagentHeader(header))
  }

  function isSubagentHeader(header) {
    return header?.origin === 'subagent' || Boolean(header?.parentSession)
  }

  function isProjectRoot(agent) {
    const header = sessionHeaderFor(agent)
    return presetOf(agent) === PROJECT_PRESET
      && !isSubagentHeader(header)
      && !pendingRoles.has(agent.id)
  }

  function sessionHeaderFor(agent) {
    return agent?.session?.header
  }

  function sessionCwd(headerOrSession) {
    const cwd = headerOrSession?.header?.cwd ?? headerOrSession?.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd()
  }

  async function canonicalProjectPath(cwd) {
    const absolute = resolve(cwd)
    try {
      return await fs.realpath(absolute)
    } catch {
      return absolute
    }
  }

  function workspaceMainDirectory(registry, workspace) {
    if (!workspace) return null
    try {
      if (workspace.defaultEnvironmentId && typeof registry?.environments?.mainDirectory === 'function') {
        const directory = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
        if (typeof directory === 'string' && directory.length > 0) return directory
      }
    } catch {
      // Older registry projections expose the directory directly on the Workspace.
    }
    return typeof workspace.path === 'string' && workspace.path.length > 0 ? workspace.path : null
  }

  async function projectPathForCwd(cwd) {
    const registry = ctx.get('workspaceRegistry')
    if (registry) {
      try {
        const workspace = await registry.resolveByPath(cwd)
        const directory = workspaceMainDirectory(registry, workspace)
        if (directory) return directory
      } catch {
        // A missing or unmodeled directory still gets a project-local store.
      }
    }
    return await canonicalProjectPath(cwd)
  }

  async function migrateLegacyProjectSkills(raw) {
    if (!isPlainObject(raw) || !Array.isArray(raw.roles)) return false
    const imported = new Map()
    let changed = false
    for (const role of raw.roles) {
      if (!isPlainObject(role) || !Array.isArray(role.skills)) continue
      let roleChanged = false
      const nextRefs = []
      for (const entry of role.skills) {
        if (typeof entry === 'string') {
          nextRefs.push(entry)
          continue
        }
        if (!isPlainObject(entry)) continue
        let normalized
        try {
          normalized = normalizeSkillInput(entry)
        } catch {
          continue
        }
        const cacheKey = `${normalized.name}\u0000${normalized.description}\u0000${normalized.instructions}`
        let name = imported.get(cacheKey)
        if (name === undefined) {
          try {
            name = await importLegacyCentralSkill(normalized)
          } catch (error) {
            console.warn(`[project-agents] Could not migrate skill "${normalized.name}": ${messageOf(error)}`)
            continue
          }
          imported.set(cacheKey, name)
        }
        nextRefs.push(name)
        roleChanged = true
      }
      if (roleChanged) {
        role.skills = [...new Set(nextRefs)]
        changed = true
      }
    }
    return changed
  }

  async function loadProjectState(projectPath, options = {}) {
    if (!options.fresh && stateCache.has(projectPath)) return stateCache.get(projectPath)
    if (!options.locked) {
      return await withStateLock(projectPath, () => loadProjectState(projectPath, { ...options, locked: true }))
    }
    let raw = null
    try {
      raw = JSON.parse(await fs.readFile(statePath(projectPath), 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`[project-agents] Could not read ${statePath(projectPath)}: ${messageOf(error)}`)
      }
    }
    const migrated = await migrateLegacyProjectSkills(raw)
    const state = normalizeState(raw)
    if (migrated) await persistProjectState(projectPath, state)
    stateCache.set(projectPath, state)
    return state
  }

  async function persistProjectState(projectPath, state) {
    const directory = join(projectPath, STATE_DIRECTORY)
    const target = statePath(projectPath)
    const temporary = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    try {
      await fs.rename(temporary, target)
    } catch (error) {
      await fs.unlink(temporary).catch(() => {})
      throw error
    }
  }

  function withStateLock(projectPath, task) {
    const previous = stateLocks.get(projectPath) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(task)
    const settled = current.catch(() => {})
    stateLocks.set(projectPath, settled)
    void settled.finally(() => {
      if (stateLocks.get(projectPath) === settled) stateLocks.delete(projectPath)
    })
    return current
  }

  async function mutateProjectState(projectPath, mutate) {
    return await withStateLock(projectPath, async () => {
      const state = await loadProjectState(projectPath, { fresh: true, locked: true })
      const result = await mutate(state)
      const next = normalizeState(state)
      await persistProjectState(projectPath, next)
      stateCache.set(projectPath, next)
      return { state: next, result }
    })
  }

  async function readSessionInfo(sessionId) {
    const liveAgent = ctx.agents.get(sessionId)
    if (liveAgent) {
      sessionInfoCache.delete(sessionId)
      return { header: sessionHeaderFor(liveAgent), preset: presetOf(liveAgent) }
    }
    const sessions = ctx.get('sessions')
    if (sessions?.get) {
      const session = sessions.get(sessionId)
      if (session) {
        sessionInfoCache.delete(sessionId)
        return { header: session.header, preset: selectedPresetForSession(session, session.header) }
      }
    }
    const query = ctx.get('sessionQuery')
    if (query?.readSession) {
      const cached = sessionInfoCache.get(sessionId)
      if (cached) return cached
      try {
        const snapshot = await query.readSession(sessionId)
        if (snapshot?.session) {
          const info = { header: snapshot.session, preset: snapshotPreset(snapshot) }
          sessionInfoCache.set(sessionId, info)
          return info
        }
      } catch {
        // The panel simply stays empty for an unreadable Session.
      }
    }
    return null
  }

  async function readSessionHeader(sessionId) {
    return (await readSessionInfo(sessionId))?.header ?? null
  }

  function messageTextFromContent(content) {
    const parts = Array.isArray(content) ? content : []
    const texts = parts
      .filter(part => part?.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
    if (texts.length === 0) return ''
    if (texts.length > 1 && /^Agent .+ sent a message:\s*$/.test(texts[0].trim())) {
      return texts[1].trim()
    }
    return texts.join('\n').replace(/^Agent [^\n]+ sent a message:\s*/, '').trim()
  }

  function taskTitleFromMessage(text) {
    const line = String(text || '')
      .split(/\r?\n/)
      .map(part => part.trim())
      .find(Boolean) ?? ''
    if (!line) return ''
    const colon = line.search(/[：:]/)
    const terminator = line.search(/[。！？]|[.!?](?=\s|$)/)
    if (colon > 0 && colon <= 60 && (terminator < 0 || colon < terminator)) {
      return line.slice(0, colon).trim()
    }
    let sentence = line.match(/^.*?[。！？]/)?.[0]?.trim()
      || line.match(/^.*?[.!?](?:\s|$)/)?.[0]?.trim()
      || line
    sentence = sentence.replace(/[。.!！？?]+$/, '')
    return sentence.length > 80 ? `${sentence.slice(0, 80).trim()}…` : sentence
  }

  /**
   * All task titles assigned to one Project Worker: its initial spawn label
   * followed by every later lead message in the Worker's own session log.
   */
  async function taskTitlesFor(agentId, assignment) {
    const label = typeof assignment?.label === 'string' ? assignment.label.trim() : ''
    const fallback = label ? [label] : []
    if (taskTitleCache.has(agentId)) return taskTitleCache.get(agentId)
    const query = ctx.get('sessionQuery')
    if (!query?.readSession) return fallback
    try {
      const snapshot = await query.readSession(agentId)
      const events = Array.isArray(snapshot?.events) ? snapshot.events : []
      const sender = assignment?.parentSessionId || assignment?.rootSessionId
      const leadMessages = []
      for (const event of events) {
        if (event?.type !== 'user/message') continue
        const data = event.data
        if (data?.source?.kind !== 'agent-message') continue
        if (sender && data.source.senderSessionId !== sender) continue
        leadMessages.push(data)
      }
      const titles = []
      for (const [index, message] of leadMessages.entries()) {
        if (index === 0 && label) {
          titles.push(label)
          continue
        }
        const title = taskTitleFromMessage(messageTextFromContent(message.content))
        if (title) titles.push(title)
      }
      if (titles.length === 0) titles.push(...fallback)
      taskTitleCache.set(agentId, titles)
      return titles
    } catch {
      return fallback
    }
  }

  /**
   * Project references the Settings page may edit. Workspaces are the durable
   * authority; live Project sessions can add an unregistered directory for the
   * duration of that session.
   */
  async function listProjects() {
    const projects = []
    const registry = ctx.get('workspaceRegistry')
    if (registry) {
      for (const workspace of registry.list()) {
        const directory = workspaceMainDirectory(registry, workspace)
        if (!directory) continue
        projects.push({
          id: `ws:${workspace.id}`,
          title: workspace.title,
          path: directory,
          registered: true,
        })
      }
    }
    for (const agent of ctx.agents.list()) {
      if (!isProjectLead(agent) && !isProjectWorker(agent)) continue
      const path = await projectPathForCwd(sessionCwd(sessionHeaderFor(agent)))
      if (!projects.some(project => samePath(project.path, path))) {
        projects.push({
          id: `dir:${Buffer.from(path, 'utf8').toString('base64url')}`,
          title: basename(path) || path,
          path,
          registered: false,
        })
      }
    }
    return projects
  }

  async function resolveProject(projectId) {
    if (typeof projectId !== 'string' || projectId.length === 0) {
      throw new HttpError(400, 'projectId is required.')
    }
    const projects = await listProjects()
    const project = projects.find(item => item.id === projectId)
    if (!project) throw new HttpError(404, 'The requested project is not available.')
    return project
  }

  async function projectRefForPath(path) {
    const projects = await listProjects()
    return projects.find(project => samePath(project.path, path)) ?? null
  }

  async function knownProjectPaths() {
    return (await listProjects()).map(project => project.path)
  }

  async function modelCatalog(force = false) {
    if (!force && Date.now() - modelCache.at < MODEL_CACHE_MS) return modelCache.value
    const llm = ctx.get('llm')
    if (!llm) {
      modelCache = { at: Date.now(), value: [] }
      return []
    }
    let providers = []
    try {
      providers = llm.listProviders()
    } catch {
      providers = []
    }
    const catalog = await Promise.all(providers.map(async (provider) => {
      try {
        const models = await llm.listModels(provider.id)
        return {
          provider: provider.id,
          name: provider.name || provider.id,
          models: models.map(model => ({
            id: model.id,
            name: model.name || model.id,
            description: model.description || '',
          })),
        }
      } catch (error) {
        console.warn(`[project-agents] Could not list models for ${provider.id}: ${messageOf(error)}`)
        return {
          provider: provider.id,
          name: provider.name || provider.id,
          models: [],
          error: messageOf(error),
        }
      }
    }))
    modelCache = { at: Date.now(), value: catalog }
    return catalog
  }

  function roleById(state, roleId) {
    return state.roles.find(role => role.id === roleId)
  }

  function selfNameOf(agent) {
    try {
      return ctx.subagents.namesOf(agent).self || agent?.name || agent?.id || ''
    } catch {
      return agent?.name || agent?.id || ''
    }
  }

  function requireLead(agent, toolName) {
    if (!agent) throw new Error(`${toolName} requires a calling Agent.`)
    if (!isProjectLead(agent)) {
      throw new Error(`${toolName} is only available to a Project lead.`)
    }
    let rootId = agent.id
    try {
      rootId = ctx.subagents.rootOf(agent).id
    } catch {
      // A root Project session is its own tree root even when no manager record exists.
    }
    if (rootId !== agent.id) {
      throw new Error(`${toolName} must be called by the root lead of the subagent tree.`)
    }
    return agent
  }

  function requireRole(state, roleId) {
    const value = typeof roleId === 'string' ? roleId.trim() : ''
    if (!value) throw new Error('A role id is required.')
    const role = roleById(state, value)
    if (!role) {
      throw new Error(`Role "${value}" does not exist. Available roles: ${state.roles.map(item => item.id).join(', ') || '(none)'}.`)
    }
    return role
  }

  function leadSkillSignatureFor(state) {
    return JSON.stringify({ skills: resolveLeadSkillDefinitions(state) })
  }

  function ensureAgentSkillScope(binding) {
    if (binding.skillScope || binding.skillScopeFiber) return
    try {
      binding.skillScopeFiber = binding.agent.ctx.inject(['skills'], (scope) => {
        binding.skillScope = scope
        binding.skillSignature = null
        for (const dispose of binding.skillDisposers ?? []) {
          try {
            dispose()
          } catch {
            // A previous injection scope already disposed its registrations.
          }
        }
        binding.skillDisposers = []
        const state = stateCache.get(binding.projectPath)
        if (!state) return
        if (binding.kind === 'lead') {
          applyLeadSkills(binding, state)
          return
        }
        const role = resolveRole(state.roles, binding.roleId)
        if (role) applyWorkerSkills(binding, role, state)
      })
    } catch (error) {
      console.warn(`[project-agents] Could not prepare skills for ${binding.agent.id}: ${messageOf(error)}`)
    }
  }

  function applyBindingSkills(binding, signature, skills) {
    if (!binding.skillScope) {
      ensureAgentSkillScope(binding)
      if (!binding.skillScope) return
    }
    if (binding.skillSignature === signature) return
    for (const dispose of binding.skillDisposers ?? []) {
      try {
        dispose()
      } catch {
        // The injection scope may already have unloaded the registration.
      }
    }
    binding.skillDisposers = []
    binding.skillSignature = signature
    for (const skill of skills) {
      try {
        const dispose = binding.skillScope.skills.register({
          name: skill.name,
          description: skill.description,
          content: skill.instructions,
          source: 'project-agents',
          provider: ROLE_SKILL_PROVIDER,
        })
        if (typeof dispose === 'function') binding.skillDisposers.push(dispose)
      } catch (error) {
        console.warn(`[project-agents] Could not register skill "${skill.name}" for ${binding.agent.id}: ${messageOf(error)}`)
      }
    }
  }

  function applyWorkerSkills(binding, role, state = stateCache.get(binding.projectPath)) {
    const resolution = workerSkillResolution(role, state)
    applyBindingSkills(binding, resolution.signature, resolution.definitions)
  }

  function applyLeadSkills(binding, state = stateCache.get(binding.projectPath)) {
    const skills = resolveLeadSkillDefinitions(state)
    applyBindingSkills(binding, leadSkillSignatureFor(state), skills)
  }

  function applyWorkerRestriction(binding) {
    const state = stateCache.get(binding.projectPath)
    if (!state) return
    const fallback = fallbackRole(state.roles)
    if (!state.roles.some(role => role.id === binding.roleId)) {
      binding.roleId = fallback?.id ?? binding.roleId
    }
    const role = resolveRole(state.roles, binding.roleId)
    if (!role) return
    applyWorkerSkills(binding, role, state)
    try {
      binding.restrictionDispose?.()
    } catch {
      // A disposed Agent scope may have removed the restriction already.
    }
    binding.restrictionDispose = null
    let baseline = []
    try {
      baseline = ctx.tools.getAll(binding.agent).map(tool => tool.name)
    } catch (error) {
      console.warn(`[project-agents] Could not read tools for ${binding.agent.id}: ${messageOf(error)}`)
    }
    const available = new Set(baseline)
    const allowed = effectiveToolsForRole(role).filter(name => available.has(name))
    if (resolveLeadSkillDefinitions(state).length > 0 && available.has('skill') && !allowed.includes('skill')) {
      allowed.push('skill')
    }
    try {
      binding.restrictionDispose = binding.agent.ctx.tools.restrict({ allow: allowed })
    } catch (error) {
      console.warn(`[project-agents] Could not restrict tools for ${binding.agent.id}: ${messageOf(error)}`)
      try {
        const collaboration = COLLAB_TOOL_NAMES.filter(name => available.has(name))
        binding.restrictionDispose = binding.agent.ctx.tools.restrict({ allow: collaboration })
      } catch {
        try {
          binding.restrictionDispose = binding.agent.ctx.tools.restrict({ allow: [] })
        } catch (emptyError) {
          console.warn(`[project-agents] Could not install an empty tool restriction for ${binding.agent.id}: ${messageOf(emptyError)}`)
        }
      }
      if (binding.restrictionDispose) return
      try {
        const known = TOOL_CATALOG.flatMap(group => group.tools.map(tool => tool.name))
        binding.restrictionDispose = binding.agent.ctx.tools.restrict({
          deny: [...new Set([...PROJECT_TOOL_NAMES, ...BYPASS_DELEGATION_TOOLS, ...known])],
        })
      } catch (fallbackError) {
        console.warn(`[project-agents] Could not install fallback tool restriction for ${binding.agent.id}: ${messageOf(fallbackError)}`)
      }
    }
  }

  function disposeBinding(binding) {
    for (const key of ['sectionDispose', 'progressSectionDispose', 'skillSectionDispose', 'roleSectionDispose', 'skillManagementSectionDispose', 'restrictionDispose', 'denyDispose']) {
      try {
        binding[key]?.()
      } catch {
        // Scope teardown may already have disposed it.
      }
    }
    for (const dispose of binding.skillDisposers ?? []) {
      try {
        dispose()
      } catch {
        // The injection scope may already have unloaded the registration.
      }
    }
    binding.skillDisposers = []
    try {
      const pending = binding.skillScopeFiber?.dispose?.()
      if (pending && typeof pending.catch === 'function') void pending.catch(() => {})
    } catch {
      // A disposed Agent scope may already have removed the injection fiber.
    }
    binding.skillScope = null
    binding.skillScopeFiber = null
    binding.skillSignature = null
    binding.sectionDispose = null
    binding.progressSectionDispose = null
    binding.skillSectionDispose = null
    binding.roleSectionDispose = null
    binding.skillManagementSectionDispose = null
    binding.restrictionDispose = null
    binding.denyDispose = null
    bindings.delete(binding.agent.id)
  }

  function reconcileProjectWorkers(projectPath) {
    const state = stateCache.get(projectPath)
    if (!state) return
    for (const binding of [...bindings.values()]) {
      if (binding.kind !== 'worker' || binding.projectPath !== projectPath) continue
      const assignment = state.assignments[binding.agent.id]
      if (assignment) binding.roleId = assignment.roleId
      const fallback = fallbackRole(state.roles)
      if (!state.roles.some(role => role.id === binding.roleId)) {
        binding.roleId = fallback?.id ?? null
      }
      applyWorkerRestriction(binding)
    }
  }

  function reconcileBindingSkillsForProject(binding, state) {
    if (binding.kind === 'lead') {
      applyLeadSkills(binding, state)
      return
    }
    if (binding.kind !== 'worker') return
    applyWorkerRestriction(binding)
  }

  function reconcileProjectAgentSkills(projectPath) {
    const state = stateCache.get(projectPath)
    if (!state) return
    for (const binding of [...bindings.values()]) {
      if (binding.projectPath !== projectPath) continue
      reconcileBindingSkillsForProject(binding, state)
    }
  }

  function reconcileAllAgentSkills() {
    for (const binding of [...bindings.values()]) {
      const state = stateCache.get(binding.projectPath)
      if (!state) continue
      reconcileBindingSkillsForProject(binding, state)
    }
  }

  async function bindOtherAgent(agent) {
    if (bindings.has(agent.id)) return
    const binding = { agent, kind: 'other', projectPath: null, roleId: null }
    bindings.set(agent.id, binding)
    try {
      binding.denyDispose = agent.ctx.tools.restrict({ deny: PROJECT_TOOL_NAMES })
    } catch (error) {
      console.warn(`[project-agents] Could not hide project tools from ${agent.id}: ${messageOf(error)}`)
      bindings.delete(agent.id)
    }
  }

  async function bindAgent(agent) {
    if (bindings.has(agent.id)) return
    const pending = pendingRoles.get(agent.id)
    if (isProjectWorker(agent) || pending !== undefined) {
      const projectPath = pending?.projectPath ?? await projectPathForCwd(sessionCwd(sessionHeaderFor(agent)))
      const state = await loadProjectState(projectPath, { fresh: true })
      let roleId = pending?.roleId ?? state.assignments[agent.id]?.roleId
      if (!roleId || !roleById(state, roleId)) roleId = fallbackRole(state.roles)?.id ?? null
      const binding = {
        agent,
        kind: 'worker',
        projectPath,
        roleId,
        restrictionDispose: null,
        sectionDispose: null,
        skillScope: null,
        skillScopeFiber: null,
        skillDisposers: [],
        skillSignature: null,
      }
      bindings.set(agent.id, binding)
      try {
        binding.sectionDispose = agent.ctx.systemPrompt.section({
          name: PERSONA_PREFIX_SECTION,
          order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
          text: () => {
            const current = stateCache.get(projectPath) ?? state
            const role = resolveRole(current.roles, binding.roleId)
            return role
              ? workerPrompt(role, {
                hasSharedLeadSkills: resolveLeadSkillDefinitions(current).length > 0,
              })
              : ''
          },
          interpolate: false,
          replacement: 'This project Worker has a new role. The role instructions below supersede earlier role instructions.',
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install role prompt for ${agent.id}: ${messageOf(error)}`)
      }
      applyWorkerRestriction(binding)
      if (binding.skillScopeFiber && typeof binding.skillScopeFiber.then === 'function') {
        try {
          await binding.skillScopeFiber
        } catch (error) {
          console.warn(`[project-agents] Could not load skills for ${agent.id}: ${messageOf(error)}`)
        }
      }
      return
    }
    if (isProjectLead(agent)) {
      const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(agent)))
      const state = await loadProjectState(projectPath, { fresh: true })
      const binding = {
        agent,
        kind: 'lead',
        projectPath,
        roleId: null,
        restrictionDispose: null,
        denyDispose: null,
        sectionDispose: null,
        progressSectionDispose: null,
        skillSectionDispose: null,
        roleSectionDispose: null,
        skillManagementSectionDispose: null,
        skillScope: null,
        skillScopeFiber: null,
        skillDisposers: [],
        skillSignature: null,
      }
      bindings.set(agent.id, binding)
      try {
        binding.sectionDispose = agent.ctx.systemPrompt.section({
          name: ROLE_CATALOG_SECTION,
          order: 700,
          text: () => leadRoleCatalog(stateCache.get(projectPath)?.roles ?? state.roles, centralSkills),
          interpolate: false,
          replacement: 'The project role catalogue has been updated.',
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install role catalogue for ${agent.id}: ${messageOf(error)}`)
      }
      try {
        binding.progressSectionDispose = agent.ctx.systemPrompt.section({
          name: LEAD_PROGRESS_SECTION,
          order: 710,
          text: LEAD_PROGRESS_SECTION_TEXT,
          interpolate: false,
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install waiting progress guidance for ${agent.id}: ${messageOf(error)}`)
      }
      try {
        binding.skillSectionDispose = agent.ctx.systemPrompt.section({
          name: LEAD_SKILL_SECTION,
          order: 720,
          text: LEAD_SKILL_SECTION_TEXT,
          interpolate: false,
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install skill proposal guidance for ${agent.id}: ${messageOf(error)}`)
      }
      try {
        binding.roleSectionDispose = agent.ctx.systemPrompt.section({
          name: LEAD_ROLE_MANAGEMENT_SECTION,
          order: 730,
          text: LEAD_ROLE_MANAGEMENT_SECTION_TEXT,
          interpolate: false,
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install role management guidance for ${agent.id}: ${messageOf(error)}`)
      }
      try {
        binding.skillManagementSectionDispose = agent.ctx.systemPrompt.section({
          name: LEAD_SKILL_MANAGEMENT_SECTION,
          order: 740,
          text: LEAD_SKILL_MANAGEMENT_SECTION_TEXT,
          interpolate: false,
        })
      } catch (error) {
        console.warn(`[project-agents] Could not install main-agent skill guidance for ${agent.id}: ${messageOf(error)}`)
      }
      try {
        binding.denyDispose = agent.ctx.tools.restrict({ deny: BYPASS_DELEGATION_TOOLS })
      } catch (error) {
        console.warn(`[project-agents] Could not hide bypass delegation tools for ${agent.id}: ${messageOf(error)}`)
      }
      applyLeadSkills(binding, state)
      if (binding.skillScopeFiber && typeof binding.skillScopeFiber.then === 'function') {
        try {
          await binding.skillScopeFiber
        } catch (error) {
          console.warn(`[project-agents] Could not load skills for ${agent.id}: ${messageOf(error)}`)
        }
      }
      await enableAgentTeams(agent)
      return
    }
    await bindOtherAgent(agent)
  }

  async function bindAgentSafely(agent) {
    try {
      await bindAgent(agent)
    } catch (error) {
      console.warn(`[project-agents] Could not initialize Agent ${agent.id}: ${messageOf(error)}`)
    }
  }

  async function enableAgentTeams(agent) {
    if (!isProjectLead(agent)) return
    const teams = ctx.get('agentTeams')
    if (typeof teams?.setEnabled !== 'function') return
    try {
      await teams.setEnabled(agent, true)
    } catch (error) {
      console.warn(`[project-agents] Could not enable Agent Teams for ${agent.id}: ${messageOf(error)}`)
    }
  }

  async function findAssignment(sessionId) {
    const live = ctx.agents.get(sessionId)
    if (live) {
      const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(live)))
      const state = await loadProjectState(projectPath, { fresh: true })
      if (state.assignments[sessionId]) return { projectPath, state, assignment: state.assignments[sessionId] }
    }
    const header = await readSessionHeader(sessionId)
    if (header) {
      const projectPath = await projectPathForCwd(sessionCwd(header))
      const state = await loadProjectState(projectPath, { fresh: true })
      if (state.assignments[sessionId]) return { projectPath, state, assignment: state.assignments[sessionId] }
    }
    for (const projectPath of await knownProjectPaths()) {
      const state = await loadProjectState(projectPath, { fresh: true })
      if (state.assignments[sessionId]) return { projectPath, state, assignment: state.assignments[sessionId] }
    }
    return null
  }

  async function applyRoleModel(sessionId, role, signal) {
    if (!role.model) return undefined
    try {
      await ctx.subagents.selectModel(
        sessionId,
        { provider: role.model.provider, model: role.model.model },
        { kind: 'user' },
        signal,
      )
      return undefined
    } catch (error) {
      return `角色已更新，但模型切换失败：${messageOf(error)}`
    }
  }

  function teamMember(agentId, assignment, entry, roles) {
    const live = ctx.agents.get(agentId)
    const roleId = assignment?.roleId ?? null
    const role = roleId ? roles.find(item => item.id === roleId) : null
    let liveName = null
    if (live) {
      try {
        liveName = ctx.subagents.namesOf(live).self
      } catch {
        liveName = null
      }
    }
    const entryName = entry?.path ?? entry?.name ?? null
    return {
      id: agentId,
      isLead: false,
      name: entryName ?? liveName ?? assignment?.name ?? agentId,
      label: entry?.label ?? assignment?.label ?? '',
      task: assignment?.task ?? '',
      roleId,
      roleName: role?.name ?? roleId,
      status: live?.status ?? (entry?.activity === 'running' ? 'running' : 'inactive'),
      model: live?.model?.current?.() ?? assignment?.model ?? role?.model ?? null,
      tasks: assignment?.label ? [assignment.label] : [],
      parentSessionId: entry?.parentId ?? assignment?.parentSessionId ?? '',
      mode: entry?.mode ?? (assignment ? 'continuable' : 'external'),
      createdAt: assignment?.createdAt ?? assignment?.updatedAt ?? '',
      updatedAt: assignment?.updatedAt ?? '',
      canAssign: Boolean(assignment),
    }
  }

  async function buildTeam(sessionId, signal) {
    const sessionInfo = await readSessionInfo(sessionId)
    if (!sessionInfo) return null
    const header = sessionInfo.header
    const activePreset = sessionInfo.preset
    const currentProjectPath = await projectPathForCwd(sessionCwd(header))
    let rootSessionId = null
    let rootHeader = null
    let rootPreset = undefined
    let projectPath = currentProjectPath

    const stateAtCurrent = await loadProjectState(currentProjectPath, { fresh: true })
    const currentAssignment = stateAtCurrent.assignments[sessionId]
    if (
      activePreset === PROJECT_PRESET
      && !isSubagentHeader(header)
      && currentAssignment === undefined
    ) {
      rootSessionId = sessionId
      rootHeader = header
      rootPreset = activePreset
    } else if (currentAssignment) {
      rootSessionId = currentAssignment.rootSessionId
    } else if (header.parentSession) {
      rootSessionId = header.parentSession
    } else {
      return null
    }

    if (rootSessionId !== sessionId) {
      const rootInfo = await readSessionInfo(rootSessionId)
      rootHeader = rootInfo?.header ?? null
      rootPreset = rootInfo?.preset
    }
    if (rootHeader?.cwd) {
      projectPath = await projectPathForCwd(rootHeader.cwd)
    } else if (header.cwd) {
      projectPath = currentProjectPath
    }
    if (rootHeader && rootPreset !== PROJECT_PRESET) {
      return null
    }

    const state = await loadProjectState(projectPath, { fresh: true })
    if (rootSessionId !== sessionId && !rootHeader) {
      const known = Object.values(state.assignments).some(assignment => assignment.rootSessionId === rootSessionId)
      if (!known) return null
    }
    const rootAgent = ctx.agents.get(rootSessionId)
    const children = new Map()

    if (rootAgent) {
      try {
        const entries = await ctx.subagents.listDescendants(rootSessionId, signal)
        for (const entry of entries) {
          if (entry.kind !== 'child') continue
          children.set(entry.id, teamMember(entry.id, state.assignments[entry.id], entry, state.roles))
        }
      } catch (error) {
        console.warn(`[project-agents] Could not list descendants of ${rootSessionId}: ${messageOf(error)}`)
      }
    }
    for (const [agentId, assignment] of Object.entries(state.assignments)) {
      if (assignment.rootSessionId !== rootSessionId || children.has(agentId)) continue
      children.set(agentId, teamMember(agentId, assignment, null, state.roles))
    }
    const workers = [...children.values()].sort((left, right) => (
      left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
    ))
    await Promise.all(workers.map(async worker => {
      const assignment = state.assignments[worker.id]
      worker.tasks = assignment ? await taskTitlesFor(worker.id, assignment) : []
    }))
    const leadTasks = workers.flatMap(worker => Array.isArray(worker.tasks) ? worker.tasks : [])
    const lead = {
      id: rootSessionId,
      isLead: true,
      name: rootAgent ? ctx.subagents.namesOf(rootAgent).self : 'lead',
      label: '',
      roleId: null,
      roleName: null,
      status: rootAgent?.status ?? 'inactive',
      model: rootAgent?.model?.current?.() ?? null,
      tasks: leadTasks,
      canAssign: false,
    }
    const project = await projectRefForPath(projectPath)
    return {
      project,
      rootSessionId,
      isLeadView: sessionId === rootSessionId,
      lead,
      workers,
      roles: state.roles.map(roleView),
      models: await modelCatalog(),
    }
  }

  /**
   * Build the role assignment used by the model-facing tool. This lives in the
   * same Host method path as the UI's assignment endpoint.
   */
  async function assignRole(sessionId, roleId, options = {}) {
    const signal = options.signal ?? new AbortController().signal
    const found = await findAssignment(sessionId)
    if (!found) throw new HttpError(404, 'This Session is not a role-managed project Worker.')
    const { projectPath } = found
    let role = null
    let mutation
    try {
      mutation = await mutateProjectState(projectPath, (state) => {
        role = requireRole(state, roleId)
        const assignment = state.assignments[sessionId]
        if (!assignment) throw new HttpError(404, 'This Session is not a role-managed project Worker.')
        assignment.roleId = role.id
        assignment.updatedAt = nowIso()
        return null
      })
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(400, messageOf(error))
    }
    reconcileProjectWorkers(projectPath)
    const warning = await applyRoleModel(sessionId, role, signal)
    if (!warning && role.model) {
      await mutateProjectState(projectPath, (state) => {
        const assignment = state.assignments[sessionId]
        if (assignment) {
          assignment.model = { provider: role.model.provider, model: role.model.model }
          assignment.updatedAt = nowIso()
        }
        return null
      })
    }
    return {
      role,
      warning,
      modelApplied: Boolean(role.model) && !warning,
      assignment: mutation.state.assignments[sessionId] ?? null,
    }
  }

  async function changeWorkerModel(sessionId, selection, signal) {
    const found = await findAssignment(sessionId)
    if (!found) throw new HttpError(404, 'This Session is not a role-managed project Worker.')
    const selected = await ctx.subagents.selectModel(
      sessionId,
      selection,
      { kind: 'user' },
      signal,
    )
    await mutateProjectState(found.projectPath, (state) => {
      const assignment = state.assignments[sessionId]
      if (assignment) {
        assignment.model = { provider: selected.provider, model: selected.model }
        assignment.updatedAt = nowIso()
      }
      return null
    })
    return selected
  }

  function spawnToolDefinition() {
    return {
      name: 'project_spawn_agent',
      host: 'independent',
      description:
        '在当前项目里启动一个带角色的 Worker 子 Agent。role 必须是 Project role catalogue 中的 role id。'
        + '子 Agent 看不到本会话，task 必须是完整、自包含的任务说明。工具立即返回 worker 名称，完成后会收到完成通知。'
        + '相互独立的任务可以在同一个助手回合中并行发起。任务变化时用 project_set_agent_role 给现有 worker 改派角色，不要为了换角色重建 Agent。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          role: {
            type: 'string',
            description: '当前项目角色库中的 role id，例如 general、developer。',
          },
          task: {
            type: 'string',
            description: '完整、自包含的任务说明：目标、范围、验收标准、相关文件或路径、已知约束和期望产物。',
          },
          name: {
            type: 'string',
            description: '可选的 worker 名称：小写字母、数字、连字符，1-32 个字符，不能是 lead。省略时自动使用 agent-N。Agent 名称创建后不可更改。',
          },
          description: {
            type: 'string',
            description: '可选的简短任务标签，用于当前团队和会话目录展示。',
          },
        },
        required: ['role', 'task'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            sessionId: { type: 'string' },
            role: { type: 'string' },
            roleName: { type: 'string' },
            warning: { type: 'string' },
          },
          required: ['name', 'sessionId', 'role', 'roleName'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `已启动项目 Worker ${value.name}，角色：${value.roleName}（${value.role}）。`
            + (value.warning ? ` ${value.warning}` : ''),
        }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_spawn_agent')
        if (ctx.subagents.getProvider('spawn') === undefined) {
          throw new Error('当前环境没有注册 in-process spawn 子 Agent 后端，无法启动项目 Worker。')
        }
        const roleId = typeof args?.role === 'string' ? args.role.trim() : ''
        const task = typeof args?.task === 'string' ? args.task.trim() : ''
        if (!task) throw new Error('task 不能为空。')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const state = await loadProjectState(projectPath, { fresh: true })
        const role = requireRole(state, roleId)
        const childId = randomUUID()
        const requestedName = typeof args?.name === 'string' && args.name.trim() ? args.name.trim() : undefined
        const label = typeof args?.description === 'string' && args.description.trim()
          ? args.description.trim().slice(0, 240)
          : role.name
        pendingRoles.set(childId, {
          roleId: role.id,
          projectPath,
          rootSessionId: caller.id,
          parentSessionId: caller.id,
          label,
          name: requestedName ?? '',
          model: role.model,
        })
        let started
        try {
          started = await ctx.subagents.startActivation({
            provider: 'spawn',
            childId,
            ...(requestedName ? { name: requestedName } : {}),
            label,
            prompt: [{ type: 'text', text: task }],
            parent: caller,
            agentPreset: PROJECT_PRESET,
            ...(role.model ? { agentOptions: { ...role.model } } : {}),
            maxDepth: 1,
            signal: exec.signal,
            delivery: 'parent',
          })
        } catch (error) {
          pendingRoles.delete(childId)
          throw error
        }
        let warning
        try {
          await mutateProjectState(projectPath, (current) => {
            current.assignments[childId] = {
              roleId: role.id,
              rootSessionId: caller.id,
              parentSessionId: caller.id,
              name: started.name,
              label,
              task: task.slice(0, 20000),
              model: role.model,
              createdAt: nowIso(),
              updatedAt: nowIso(),
            }
            return null
          })
        } catch (error) {
          warning = `Worker 已启动，但角色分配保存失败：${messageOf(error)}`
          console.warn(`[project-agents] Could not save assignment for ${childId}: ${messageOf(error)}`)
        } finally {
          pendingRoles.delete(childId)
        }
        return {
          name: started.name,
          sessionId: started.childId,
          role: role.id,
          roleName: role.name,
          ...(warning ? { warning } : {}),
        }
      },
    }
  }

  function setRoleToolDefinition() {
    return {
      name: 'project_set_agent_role',
      host: 'independent',
      description:
        '给当前项目团队中的现有 Worker 改派角色。只改变角色提示词、工具权限和角色默认模型；worker 的名称和 DSH 预设不变。'
        + '改派在下一次模型步生效，不会改写该 worker 已完成的对话。改派后请用 send_message 告知它新的任务。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          agent: {
            type: 'string',
            description: 'worker 的名称（来自 project_spawn_agent 或 project_list_agents）或 Session id。',
          },
          role: {
            type: 'string',
            description: '新的 role id，必须是当前项目角色库中的角色。',
          },
        },
        required: ['agent', 'role'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            sessionId: { type: 'string' },
            role: { type: 'string' },
            roleName: { type: 'string' },
            warning: { type: 'string' },
          },
          required: ['name', 'sessionId', 'role', 'roleName'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `已把 ${value.name} 改派为 ${value.roleName}（${value.role}）。`
            + (value.warning ? ` ${value.warning}` : ''),
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_set_agent_role')
        const roleId = typeof args?.role === 'string' ? args.role.trim() : ''
        const target = typeof args?.agent === 'string' ? args.agent.trim() : ''
        if (!target) throw new Error('agent 不能为空。')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        let state = await loadProjectState(projectPath, { fresh: true })
        const role = requireRole(state, roleId)
        const targetId = await ctx.subagents.resolveName(caller, target, exec.signal)
        if (targetId === caller.id) throw new Error('不能给主 Agent 改派角色。')
        const assignment = state.assignments[targetId]
        if (!assignment || assignment.rootSessionId !== caller.id) {
          throw new Error(`"${target}" 不是本项目的角色管理 Worker。`)
        }
        const targetName = assignment.name || (ctx.agents.get(targetId)
          ? ctx.subagents.namesOf(ctx.agents.get(targetId)).self
          : target)
        await mutateProjectState(projectPath, (current) => {
          const currentRole = requireRole(current, role.id)
          const currentAssignment = current.assignments[targetId]
          if (!currentAssignment || currentAssignment.rootSessionId !== caller.id) {
            throw new Error('目标 Worker 不在当前项目团队中。')
          }
          currentAssignment.roleId = currentRole.id
          currentAssignment.updatedAt = nowIso()
          return null
        })
        reconcileProjectWorkers(projectPath)
        const warning = await applyRoleModel(targetId, role, exec.signal)
        if (!warning && role.model) {
          await mutateProjectState(projectPath, (current) => {
            const currentAssignment = current.assignments[targetId]
            if (currentAssignment) {
              currentAssignment.model = { provider: role.model.provider, model: role.model.model }
              currentAssignment.updatedAt = nowIso()
            }
            return null
          })
        }
        return {
          name: targetName,
          sessionId: targetId,
          role: role.id,
          roleName: role.name,
          ...(warning ? { warning } : {}),
        }
      },
    }
  }

  async function submitSkillProposal(kind, args, exec) {
    const isUpdate = kind === 'update'
    const toolName = isUpdate ? 'project_propose_skill_update' : 'project_propose_skill'
    const caller = exec.agent
    if (!caller) throw new Error(`${toolName} requires a calling Agent.`)
    const isLead = isProjectLead(caller)
    const isWorker = isProjectWorker(caller)
    if (!isLead && !isWorker) {
      throw new Error(`${toolName} is only available to Project agents.`)
    }
    const binding = bindings.get(caller.id)
    const projectPath = binding?.projectPath
      ?? await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
    const state = await loadProjectState(projectPath, { fresh: true })
    const assignment = state.assignments[caller.id]
    const requestedRole = typeof args?.role === 'string' ? args.role.trim() : ''
    let roleId
    if (isWorker) {
      roleId = (assignment?.roleId ?? binding?.roleId ?? '').trim()
      if (requestedRole && requestedRole !== roleId) {
        throw new Error(isUpdate
          ? 'Worker 只能为当前角色提议修改 Skill。'
          : 'Worker 只能为当前角色提议 Skill。')
      }
    } else {
      roleId = requestedRole
      if (!roleId) throw new Error('主 Agent 调用时必须指定 role。')
    }
    if (!roleId) throw new Error('无法确定目标角色。')
    const role = roleById(state, roleId)
    if (!role) throw new Error(`角色 "${roleId}" 不存在。`)
    const skill = normalizeSkillInput(args)
    let target = null
    if (isUpdate) {
      target = centralSkillsByName.get(skill.name)
      if (!target) throw new Error(`全局 Skill "${skill.name}" 不存在，无法提交修改提议。`)
      if (isWorker) {
        const roleSkills = Array.isArray(role.skills) ? role.skills : []
        const roleIncludesTarget = roleSkills.some(ref => (
          (typeof ref === 'string' ? ref : ref?.name) === skill.name
        ))
        const leadIncludesTarget = Array.isArray(state.leadSkills)
          && state.leadSkills.includes(skill.name)
        if (!roleIncludesTarget && !leadIncludesTarget) {
          throw new Error(`Worker 只能修改当前角色引用的 Skill，或主 Agent 配置的 Skill；角色 ${role.name} 未引用且主 Agent 未配置 "${skill.name}"。`)
        }
      }
    }
    let rootId = caller.id
    try {
      rootId = ctx.subagents.rootOf(caller).id
    } catch {
      // The fallback assignment records the durable root for a worker.
    }
    if (rootId === caller.id && assignment?.rootSessionId) rootId = assignment.rootSessionId
    if (!rootId) throw new Error('无法确定当前团队根会话。')
    const sourceName = (isWorker ? assignment?.name : '') || selfNameOf(caller) || caller.id
    const base = isUpdate
      ? { description: target.description, instructions: target.instructions }
      : null

    const mutation = await mutateProjectState(projectPath, (current) => {
      const currentRole = roleById(current, roleId)
      if (!currentRole) throw new Error(`角色 "${roleId}" 不存在。`)
      const proposals = Array.isArray(current.skillProposals) ? current.skillProposals : []
      const sameTarget = proposals.filter(proposal => (
        proposal.rootSessionId === rootId
        && proposal.roleId === roleId
        && proposal.name === skill.name
        && (proposal.kind === 'update' ? 'update' : 'create') === kind
      ))
      const own = sameTarget.find(proposal => proposal.sourceSessionId === caller.id)
      if (own) {
        const changed = own.description !== skill.description
          || own.instructions !== skill.instructions
        if (changed) {
          own.description = skill.description
          own.instructions = skill.instructions
          own.sourceName = sourceName
          current.skillProposals = proposals
        }
        return { proposal: { ...own }, created: false, changed, updated: changed }
      }
      const identical = sameTarget.find(proposal => (
        proposal.description === skill.description
        && proposal.instructions === skill.instructions
        && (!isUpdate || (
          proposal.baseDescription === base.description
          && proposal.baseInstructions === base.instructions
        ))
      ))
      if (identical) {
        return { proposal: { ...identical }, created: false, changed: false, updated: false }
      }
      const proposal = {
        id: `skillreq-${randomUUID().slice(0, 8)}`,
        rootSessionId: rootId,
        roleId,
        kind,
        ...skill,
        ...(isUpdate ? {
          baseDescription: base.description,
          baseInstructions: base.instructions,
        } : {}),
        sourceSessionId: caller.id,
        sourceName,
        createdAt: nowIso(),
      }
      current.skillProposals = [...proposals, proposal]
      return { proposal, created: true, changed: true, updated: false }
    })

    const proposal = mutation.result.proposal
    let reported = false
    let warning
    const existsGlobally = centralSkillsByName.has(skill.name)
    if (mutation.result.changed && isWorker) {
      try {
        const signal = exec.signal ?? new AbortController().signal
        const verb = mutation.result.updated ? '更新了' : '提交了'
        const message = isUpdate
          ? `[待审批 Skill 修改提议] ${sourceName}（角色：${role.name}）${verb}修改全局 Skill “${skill.name}”（ID: ${proposal.id}）：${skill.description}\n`
            + '该修改尚未生效。请用 project_list_skill_proposals 查看目标是否存在、内容是否在提议后发生变化，并在空闲时统一询问用户；不要自动批准。'
          : `[待审批 Skill 提议] ${sourceName}（角色：${role.name}）${verb} Skill “${skill.name}”（ID: ${proposal.id}）：${skill.description}\n`
            + (existsGlobally
              ? '注意：全局 Skill 库已有同名 Skill；请在询问用户时改用不重复的名称。\n'
              : '')
            + '该 Skill 尚未生效。请不要在仍有 Worker 运行时打断当前工作；在你空闲时用 project_list_skill_proposals 统一查看待审批项，并按用户决定处理。'
        await ctx.subagents.sendMessage(caller, rootId, [{
          type: 'text',
          text: message,
        }], { signal })
        reported = true
      } catch (error) {
        warning = `提议已记录，但汇报主 Agent 失败：${messageOf(error)}。主 Agent 仍可通过 project_list_skill_proposals 查看。`
      }
    }
    if (isLead && (mutation.result.created || mutation.result.updated)) {
      warning = '你是主 Agent；请在空闲时统一询问用户后再处理，不要自动批准。'
    }
    return {
      id: proposal.id,
      kind,
      name: proposal.name,
      roleId: role.id,
      roleName: role.name,
      pending: true,
      reported,
      created: mutation.result.created,
      updated: mutation.result.updated,
      existsGlobally,
      ...(warning ? { warning } : {}),
    }
  }

  function proposeSkillToolDefinition() {
    return {
      name: 'project_propose_skill',
      host: 'independent',
      description:
        '把一个可复用的本机/本项目工作方法总结为 Skill 提议。提议不会立即新增到全局 Skill 库或角色，也不会立刻对 Worker 生效；'
        + '它会保存为待审批项并汇报给主 Agent，由主 Agent 在空闲时统一询问用户。用户批准后，主 Agent 才会新增全局 Skill 并记录到目标角色。'
        + 'Skill 名称需要全局唯一；如果重复，主 Agent 会在询问和批准时改用不重复的名称。'
        + '要直接更新已有全局 Skill，主 Agent 可在用户明确要求时使用 project_update_skill；Worker 或需要用户审批的修改提议使用 project_propose_skill_update。'
        + 'Worker 调用时目标角色自动取其当前角色；主 Agent 调用时必须指定 role。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            description: 'Skill 名称，kebab-case（小写字母、数字和连字符），例如 release-checklist。',
          },
          description: {
            type: 'string',
            description: '简短说明何时使用这个 Skill。',
          },
          instructions: {
            type: 'string',
            description: '具体指引：步骤、路径、命令、约束和用户偏好的做法；可以只适用于本项目或本机。',
          },
          role: {
            type: 'string',
            description: '目标角色 id。Worker 可省略并自动使用当前角色；主 Agent 必须指定。',
          },
        },
        required: ['name', 'description', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            kind: { type: 'string', enum: ['create'] },
            name: { type: 'string' },
            roleId: { type: 'string' },
            roleName: { type: 'string' },
            pending: { type: 'boolean' },
            reported: { type: 'boolean' },
            created: { type: 'boolean' },
            updated: { type: 'boolean' },
            existsGlobally: { type: 'boolean' },
            warning: { type: 'string' },
          },
          required: ['id', 'kind', 'name', 'roleId', 'roleName', 'pending', 'reported', 'created', 'updated', 'existsGlobally'],
        },
        render: (_args, value) => {
          const base = value.created
            ? `已记录待审批 Skill 提议“${value.name}”（目标角色：${value.roleName}）。它尚未生效。`
              + (value.reported
                ? ' 已汇报给主 Agent；主 Agent 会在空闲时统一询问用户是否新增。'
                : value.warning ? ` ${value.warning}` : '')
            : value.updated
              ? `已更新待审批 Skill 提议“${value.name}”（目标角色：${value.roleName}）；内容已更新，但尚未生效。`
                + (value.reported
                  ? ' 已汇报给主 Agent；主 Agent 会在空闲时统一询问用户是否新增。'
                  : value.warning ? ` ${value.warning}` : '')
              : `待审批 Skill 提议“${value.name}”已存在（目标角色：${value.roleName}），内容未变化；它尚未生效。`
                + (value.warning ? ` ${value.warning}` : '')
          return [{
            type: 'text',
            text: base + (value.existsGlobally
              ? ' 注意：全局库已有同名 Skill，主 Agent 会改用不重复的名称。'
              : ''),
          }]
        },
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        return await submitSkillProposal('create', args, exec)
      },
    }
  }

  function proposeSkillUpdateToolDefinition() {
    return {
      name: 'project_propose_skill_update',
      host: 'independent',
      description:
        '为已存在的全局 Skill 提交内容修改提议；不能修改名称。提议不会立即修改全局库、角色或 Worker，也不会出现在 Worker 的技能目录中；'
        + '主 Agent 在用户明确要求时可直接使用 project_update_skill 更新全局内容；本工具用于提交待审批的修改提议。'
        + '它会保存为待审批项并汇报给主 Agent，由主 Agent 在空闲时统一询问用户。用户批准后，主 Agent 才会更新该全局 Skill 的内容，'
        + '所有引用它的主 Agent、角色和 Worker 会在下一步使用新内容。Worker 调用时自动使用当前角色，且只能修改当前角色引用或主 Agent 配置的 Skill；主 Agent 调用时必须指定 role。'
        + '只提交修改后的 description 和 instructions。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            description: '要修改的现有全局 Skill 名称，kebab-case；名称不能被修改。',
          },
          description: {
            type: 'string',
            description: '修改后的简短说明（何时使用这个 Skill）。',
          },
          instructions: {
            type: 'string',
            description: '修改后的完整指引：步骤、路径、命令、约束和用户偏好的做法。',
          },
          role: {
            type: 'string',
            description: '相关角色 id（用于来源和审批上下文）。Worker 可省略并自动使用当前角色；主 Agent 必须指定。',
          },
        },
        required: ['name', 'description', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            kind: { type: 'string', enum: ['update'] },
            name: { type: 'string' },
            roleId: { type: 'string' },
            roleName: { type: 'string' },
            pending: { type: 'boolean' },
            reported: { type: 'boolean' },
            created: { type: 'boolean' },
            updated: { type: 'boolean' },
            existsGlobally: { type: 'boolean' },
            warning: { type: 'string' },
          },
          required: ['id', 'kind', 'name', 'roleId', 'roleName', 'pending', 'reported', 'created', 'updated', 'existsGlobally'],
        },
        render: (_args, value) => {
          const base = value.created
            ? `已记录待审批 Skill 修改提议“${value.name}”（目标角色：${value.roleName}）。它尚未生效。`
              + (value.reported
                ? ' 已汇报给主 Agent；主 Agent 会在空闲时查看目标内容并统一询问用户。'
                : value.warning ? ` ${value.warning}` : '')
            : value.updated
              ? `已更新待审批 Skill 修改提议“${value.name}”（目标角色：${value.roleName}）；内容已更新，但尚未生效。`
                + (value.reported
                  ? ' 已汇报给主 Agent；主 Agent 会在空闲时查看目标内容并统一询问用户。'
                  : value.warning ? ` ${value.warning}` : '')
              : `待审批 Skill 修改提议“${value.name}”已存在（目标角色：${value.roleName}），内容未变化；它尚未生效。`
                + (value.warning ? ` ${value.warning}` : '')
          return [{
            type: 'text',
            text: base + (value.existsGlobally
              ? ''
              : ' 注意：目标全局 Skill 当前不存在，主 Agent 会处理。'),
          }]
        },
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        return await submitSkillProposal('update', args, exec)
      },
    }
  }

  function listSkillProposalsToolDefinition() {
    return {
      name: 'project_list_skill_proposals',
      host: 'independent',
      description:
        '列出当前主 Agent 团队中所有待审批的 Skill 提议（新增和修改），以及当前全局 Skill 名称；'
        + '包含类型、目标角色、来源、名称、说明和完整指引；对修改提议还返回目标是否存在、目标内容是否在提议后变化或已经与提议一致，以及当前内容。'
        + '这些提议尚未生效；请在 Worker 空闲且准备统一询问用户时使用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            proposals: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string' },
                  roleId: { type: 'string' },
                  roleName: { type: 'string' },
                  kind: { type: 'string', enum: ['create', 'update'] },
                  name: { type: 'string' },
                  description: { type: 'string' },
                  instructions: { type: 'string' },
                  sourceSessionId: { type: 'string' },
                  sourceName: { type: 'string' },
                  existsGlobally: { type: 'boolean' },
                  targetChanged: { type: 'boolean' },
                  alreadyApplied: { type: 'boolean' },
                  currentDescription: { type: 'string' },
                  currentInstructions: { type: 'string' },
                  duplicatePending: { type: 'boolean' },
                  createdAt: { type: 'string' },
                },
                required: [
                  'id', 'roleId', 'roleName', 'kind', 'name', 'description', 'instructions',
                  'sourceSessionId', 'sourceName', 'existsGlobally', 'targetChanged',
                  'alreadyApplied', 'currentDescription', 'currentInstructions',
                  'duplicatePending', 'createdAt',
                ],
              },
            },
            globalSkills: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  name: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['name', 'description'],
              },
            },
          },
          required: ['proposals', 'globalSkills'],
        },
        render: (_args, value) => {
          const globalText = value.globalSkills.length === 0
            ? '全局 Skill 库当前为空。'
            : [
              '当前全局 Skill（名称必须唯一）：',
              ...value.globalSkills.map(skill => `- ${skill.name}: ${skill.description}`),
            ].join('\n')
          const proposalsText = value.proposals.length === 0
            ? '当前没有待审批的 Skill 提议。'
            : value.proposals.map((proposal, index) => {
              const isUpdate = proposal.kind === 'update'
              const warnings = []
              if (isUpdate) {
                if (!proposal.existsGlobally) warnings.push('目标全局 Skill 不存在，不能批准')
                if (proposal.targetChanged) warnings.push('目标内容在提议后已改变，批准会失败；需让用户决定是否重新提交')
                if (proposal.alreadyApplied) warnings.push('当前内容已与提议一致，批准只会关闭此待审批项')
              } else if (proposal.existsGlobally) {
                warnings.push('全局库已有同名 Skill，需要由主 Agent 改名避免重复')
              }
              if (proposal.duplicatePending) {
                warnings.push(isUpdate
                  ? '存在多个针对同一 Skill 的待审批修改版本，需要让用户选择'
                  : '存在多个同名待审批版本，需要让用户选择或改名')
              }
              const lines = [
                `${index + 1}. ${isUpdate ? '修改现有 Skill' : '新增 Skill'}｜角色 ${proposal.roleName}（${proposal.roleId}）｜${proposal.name}`
                  + warnings.map(warning => `｜注意：${warning}`).join(''),
                `来源：${proposal.sourceName || proposal.sourceSessionId || '未知'}`,
              ]
              if (isUpdate && proposal.existsGlobally) {
                lines.push(`当前说明：${proposal.currentDescription}`)
                lines.push('当前指引：')
                lines.push(proposal.currentInstructions)
              }
              lines.push(`提议说明：${proposal.description}`)
              lines.push('提议指引：')
              lines.push(proposal.instructions)
              return lines.join('\n')
            }).join('\n\n')
          return [{ type: 'text', text: `${globalText}\n\n${proposalsText}` }]
        },
      },
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const caller = requireLead(exec.agent, 'project_list_skill_proposals')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const state = await loadProjectState(projectPath, { fresh: true })
        const scoped = (state.skillProposals ?? [])
          .filter(proposal => proposal.rootSessionId === caller.id)
        const pendingCounts = new Map()
        for (const proposal of scoped) {
          const kind = proposal.kind === 'update' ? 'update' : 'create'
          const key = `${kind}\u0000${proposal.name}`
          pendingCounts.set(key, (pendingCounts.get(key) ?? 0) + 1)
        }
        const proposals = scoped
          .map(proposal => {
            const role = roleById(state, proposal.roleId)
            const kind = proposal.kind === 'update' ? 'update' : 'create'
            const target = centralSkillsByName.get(proposal.name)
            const currentDescription = kind === 'update' && target ? target.description : ''
            const currentInstructions = kind === 'update' && target ? target.instructions : ''
            const matchesProposed = kind === 'update' && Boolean(target)
              && currentDescription === proposal.description
              && currentInstructions === proposal.instructions
            const matchesBase = kind === 'update' && Boolean(target)
              && currentDescription === (typeof proposal.baseDescription === 'string' ? proposal.baseDescription : '')
              && currentInstructions === (typeof proposal.baseInstructions === 'string' ? proposal.baseInstructions : '')
            const targetChanged = kind === 'update' && Boolean(target)
              && !matchesProposed && !matchesBase
            const existsGlobally = kind === 'update'
              ? Boolean(target)
              : centralSkillsByName.has(proposal.name)
            return {
              id: proposal.id,
              roleId: proposal.roleId,
              roleName: role?.name ?? proposal.roleId,
              kind,
              name: proposal.name,
              description: proposal.description,
              instructions: proposal.instructions,
              sourceSessionId: proposal.sourceSessionId || '',
              sourceName: proposal.sourceName || '',
              existsGlobally,
              targetChanged,
              alreadyApplied: matchesProposed,
              currentDescription,
              currentInstructions,
              duplicatePending: (pendingCounts.get(`${kind}\u0000${proposal.name}`) ?? 0) > 1,
              createdAt: proposal.createdAt || '',
            }
          })
          .sort((left, right) => (
            (left.createdAt || '').localeCompare(right.createdAt || '')
            || left.name.localeCompare(right.name)
          ))
        return { proposals, globalSkills: centralSkillSummaries() }
      },
    }
  }

  function resolveSkillProposalToolDefinition() {
    return {
      name: 'project_resolve_skill_proposal',
      host: 'independent',
      description:
        '在用户明确批准或拒绝后处理一个待审批 Skill 提议。对于新增提议，approve 会用 name 选择最终名称，加入全局 Skill 库并把名称索引记录到目标角色；'
        + '最终名称必须全局唯一，如果原名重复，请先用 name 指定不重复的名称。对于修改提议，approve 会用提议内容更新已有全局 Skill，不能改名；'
        + '目标不存在或内容在提议后被改动时会拒绝，成功后会同步所有引用它的主 Agent 与 Worker。reject 会丢弃该提议。不要在用户表态前调用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: {
            type: 'string',
            description: '待审批 Skill 提议的 ID（来自 project_list_skill_proposals）。',
          },
          decision: {
            type: 'string',
            enum: ['approve', 'reject'],
            description: '用户的选择：approve 新增或修改；reject 丢弃。',
          },
          name: {
            type: 'string',
            description: '仅新增提议使用：批准时写入全局库的最终 Skill 名称；省略则使用提议原名称，必须全局唯一。修改提议不能改名，可省略或传入目标名称。',
          },
        },
        required: ['id', 'decision'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            decision: { type: 'string', enum: ['approve', 'reject'] },
            kind: { type: 'string', enum: ['create', 'update'] },
            name: { type: 'string' },
            roleId: { type: 'string' },
            roleName: { type: 'string' },
            changed: { type: 'boolean' },
          },
          required: ['id', 'decision', 'kind', 'name', 'roleId', 'roleName', 'changed'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.decision === 'reject'
            ? `已丢弃待审批 Skill ${value.kind === 'update' ? '修改' : '新增'}提议“${value.name}”（角色 ${value.roleName}）；内容未被应用。`
            : value.kind === 'update'
              ? value.changed
                ? `已批准修改全局 Skill“${value.name}”；引用它的主 Agent 与 Worker 将在下一次模型步使用新内容。`
                : `已批准 Skill 修改提议“${value.name}”；当前全局内容已与提议一致，待审批项已关闭。`
              : `已批准 Skill“${value.name}”并加入全局 Skill 库，同时记录到角色 ${value.roleName}（${value.roleId}）；同角色 Worker 将在下一次模型步看到更新。`,
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_resolve_skill_proposal')
        const id = typeof args?.id === 'string' ? args.id.trim() : ''
        if (!id) throw new Error('id 不能为空。')
        const decision = args?.decision
        if (decision !== 'approve' && decision !== 'reject') {
          throw new Error('decision 必须是 approve 或 reject。')
        }
        const requestedName = typeof args?.name === 'string' ? args.name.trim() : ''
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const stateBefore = await loadProjectState(projectPath, { fresh: true })
        const proposal = (stateBefore.skillProposals ?? []).find(candidate => (
          candidate.id === id && candidate.rootSessionId === caller.id
        ))
        if (!proposal) throw new Error('待审批 Skill 提议不存在，或不属于当前主 Agent。')
        const kind = proposal.kind === 'update' ? 'update' : 'create'
        const roleBefore = roleById(stateBefore, proposal.roleId)
        if (decision === 'reject') {
          await mutateProjectState(projectPath, (state) => {
            state.skillProposals = (state.skillProposals ?? []).filter(candidate => !(
              candidate.id === id && candidate.rootSessionId === caller.id
            ))
          })
          return {
            id: proposal.id,
            decision,
            kind,
            name: proposal.name,
            roleId: proposal.roleId,
            roleName: roleBefore?.name ?? proposal.roleId,
            changed: false,
          }
        }
        if (!roleBefore) throw new Error(`目标角色 "${proposal.roleId}" 不存在，无法处理 Skill 提议。`)
        if (kind === 'update') {
          if (requestedName && requestedName !== proposal.name) {
            throw new Error('修改提议不能改名；name 必须是目标 Skill 名称或省略。')
          }
          const proposed = normalizeSkillInput({
            name: proposal.name,
            description: proposal.description,
            instructions: proposal.instructions,
          })
          const update = await applyCentralSkillUpdate(proposed, {
            description: proposal.baseDescription,
            instructions: proposal.baseInstructions,
          })
          try {
            await mutateProjectState(projectPath, (state) => {
              const currentProposal = (state.skillProposals ?? []).find(candidate => (
                candidate.id === id && candidate.rootSessionId === caller.id
              ))
              if (!currentProposal) throw new Error('待审批 Skill 提议在批准过程中已不存在。')
              state.skillProposals = (state.skillProposals ?? []).filter(candidate => !(
                candidate.id === id && candidate.rootSessionId === caller.id
              ))
            })
          } catch (error) {
            if (update.changed) {
              try {
                const reverted = await revertCentralSkillUpdate(proposed.name, update.skill, update.previous)
                if (!reverted) {
                  console.warn(`[project-agents] Could not roll back Skill "${proposed.name}"; content changed concurrently.`)
                }
              } catch (rollbackError) {
                console.warn(`[project-agents] Could not roll back Skill "${proposed.name}": ${messageOf(rollbackError)}`)
              }
            }
            throw error
          }
          if (update.changed) reconcileAllAgentSkills()
          return {
            id: proposal.id,
            decision,
            kind,
            name: proposed.name,
            roleId: roleBefore.id,
            roleName: roleBefore.name,
            changed: update.changed,
          }
        }
        const finalName = requestedName || proposal.name
        if (!isSkillName(finalName) || finalName.length > ROLE_SKILL_LIMITS.name) {
          throw new Error(`Skill 名称不合法：${finalName}。`)
        }
        let skill
        try {
          skill = normalizeSkillInput({
            name: finalName,
            description: proposal.description,
            instructions: proposal.instructions,
          })
        } catch (error) {
          throw new Error(messageOf(error))
        }
        await addCentralSkill(skill)
        try {
          await mutateProjectState(projectPath, (state) => {
            const currentProposal = (state.skillProposals ?? []).find(candidate => (
              candidate.id === id && candidate.rootSessionId === caller.id
            ))
            if (!currentProposal) throw new Error('待审批 Skill 提议在批准过程中已不存在。')
            const role = roleById(state, currentProposal.roleId)
            if (!role) throw new Error(`目标角色 "${currentProposal.roleId}" 不存在，无法添加 Skill。`)
            const skills = Array.isArray(role.skills) ? role.skills : []
            if (!skills.includes(finalName)) role.skills = [...skills, finalName]
            state.skillProposals = (state.skillProposals ?? []).filter(candidate => !(
              candidate.id === id && candidate.rootSessionId === caller.id
            ))
          })
        } catch (error) {
          try {
            await removeCentralSkill(finalName)
          } catch (rollbackError) {
            console.warn(`[project-agents] Could not roll back Skill "${finalName}": ${messageOf(rollbackError)}`)
          }
          throw error
        }
        reconcileProjectWorkers(projectPath)
        return {
          id: proposal.id,
          decision,
          kind,
          name: finalName,
          roleId: roleBefore.id,
          roleName: roleBefore.name,
          changed: true,
        }
      },
    }
  }

  function listAgentsToolDefinition() {
    return {
      name: 'project_list_agents',
      host: 'independent',
      description: '列出当前项目团队中由角色管理的 Worker、它们的角色和运行状态。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            agents: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  name: { type: 'string' },
                  sessionId: { type: 'string' },
                  roleId: { type: 'string' },
                  roleName: { type: 'string' },
                  status: { type: 'string' },
                },
                required: ['name', 'sessionId', 'roleId', 'roleName', 'status'],
              },
            },
          },
          required: ['agents'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.agents.length === 0
            ? '当前项目还没有由角色管理的 Worker。'
            : value.agents.map(agent => (
              `${agent.name} — ${agent.roleName}（${agent.roleId}），${agent.status}`
            )).join('\n'),
        }],
      },
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const caller = requireLead(exec.agent, 'project_list_agents')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const state = await loadProjectState(projectPath, { fresh: true })
        const agents = []
        for (const [agentId, assignment] of Object.entries(state.assignments)) {
          if (assignment.rootSessionId !== caller.id) continue
          const live = ctx.agents.get(agentId)
          const role = resolveRole(state.roles, assignment.roleId)
          let name = assignment.name
          if (live) {
            try {
              name = ctx.subagents.namesOf(live).self
            } catch {
              // Keep the recorded creation name.
            }
          }
          agents.push({
            name: name || agentId,
            sessionId: agentId,
            roleId: role?.id ?? assignment.roleId,
            roleName: role?.name ?? assignment.roleId,
            status: live?.status ?? 'inactive',
          })
        }
        agents.sort((left, right) => left.name.localeCompare(right.name) || left.sessionId.localeCompare(right.sessionId))
        return { agents }
      },
    }
  }

  function listRolesToolDefinition() {
    return {
      name: 'project_list_roles',
      host: 'independent',
      description:
        '只读列出当前项目角色库的全部角色定义：名称、说明、完整角色提示词、工具权限、默认模型和 Skill 索引，'
        + '并返回可用于新角色的可配置工具名称。用于在添加角色或修改角色提示词前查看当前角色。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            roles: { type: 'array', items: roleDetailSchema() },
            availableTools: { type: 'array', items: { type: 'string' } },
          },
          required: ['roles', 'availableTools'],
        },
        render: (_args, value) => {
          const available = value.availableTools.length > 0
            ? value.availableTools.join(', ')
            : '无'
          const rolesText = value.roles.length === 0
            ? '当前项目角色库为空。'
            : value.roles.map(role => [
              `${role.id} — ${role.name}${role.description ? `：${role.description}` : ''}`,
              `工具：${role.allTools ? '全部 Worker 工具' : (role.allowedTools.length > 0 ? role.allowedTools.join(', ') : '无')}`,
              `默认模型：${role.model || '继承主 Agent'}`,
              `Skills：${role.skills.length > 0 ? role.skills.join(', ') : '无'}`,
              '角色提示词：',
              role.instructions,
            ].join('\n')).join('\n\n')
          return [{
            type: 'text',
            text: `当前角色库：\n\n${rolesText}\n\n可用于新角色的可配置工具：${available}`,
          }]
        },
      },
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const caller = requireLead(exec.agent, 'project_list_roles')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const state = await loadProjectState(projectPath, { fresh: true })
        return {
          roles: state.roles.map(roleLibraryRole),
          availableTools: configurableWorkerToolNames(),
        }
      },
    }
  }

  function createRoleToolDefinition() {
    return {
      name: 'project_create_role',
      host: 'independent',
      description:
        '在当前项目角色库中新建一个角色并设置其提示词和工具权限。只有用户明确要求添加角色时使用。'
        + '必须提供 name 和 instructions；allowedTools 省略时默认只允许 read、glob、grep，'
        + '需要其他能力时明确传入 allowedTools，或在确实需要全部 Worker 工具时设 allTools: true。'
        + '新角色不会自动获得 Skills 或默认模型，由用户在角色库中继续配置。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            description: '新角色名称，最多 80 个字符。',
          },
          description: {
            type: 'string',
            description: '可选的角色说明，最多 240 个字符。',
          },
          instructions: {
            type: 'string',
            description: '完整的角色提示词：职责、工作方式、约束和交付标准，最多 20000 个字符。',
          },
          allTools: {
            type: 'boolean',
            description: '是否允许全部 Worker 工具。默认 false；仅在确实需要全部工具时设为 true。',
          },
          allowedTools: {
            type: 'array',
            items: { type: 'string' },
            description: '允许的工具名称。allTools 为 false 且省略时默认 read、glob、grep。',
          },
        },
        required: ['name', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            role: roleDetailSchema(),
          },
          required: ['role'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `已创建角色“${value.role.name}”（${value.role.id}）。\n`
            + `工具：${value.role.allTools ? '全部 Worker 工具' : (value.role.allowedTools.length > 0 ? value.role.allowedTools.join(', ') : '无')}\n`
            + `默认模型：${value.role.model || '继承主 Agent'}\n`
            + `Skills：${value.role.skills.length > 0 ? value.role.skills.join(', ') : '无'}\n`
            + '新角色尚未分配给 Worker；需要时可用 project_spawn_agent 指定该角色启动 Worker。',
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_create_role')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const allTools = args?.allTools === true
        if (!allTools && args?.allowedTools !== undefined && !Array.isArray(args.allowedTools)) {
          throw new Error('allowedTools 必须是工具名称数组。')
        }
        const allowedTools = allTools
          ? []
          : args?.allowedTools !== undefined ? args.allowedTools : defaultWorkerRoleTools()
        let input
        try {
          input = normalizeRoleInput({
            name: args?.name,
            description: args?.description ?? '',
            instructions: args?.instructions,
            allTools,
            allowedTools,
            model: null,
            skills: [],
          })
        } catch (error) {
          throw new Error(messageOf(error))
        }
        let savedRole
        await mutateProjectState(projectPath, (state) => {
          let id = `role-${randomUUID().slice(0, 8)}`
          while (state.roles.some(role => role.id === id)) {
            id = `role-${randomUUID().slice(0, 8)}`
          }
          savedRole = { ...input, id }
          state.roles.push(savedRole)
          return savedRole
        })
        return { role: roleLibraryRole(savedRole) }
      },
    }
  }

  function updateRolePromptToolDefinition() {
    return {
      name: 'project_update_role_prompt',
      host: 'independent',
      description:
        '只修改当前项目某个角色的 instructions（角色提示词），保留名称、说明、工具权限、默认模型和 Skill 索引。'
        + 'role 参数是角色 id。只有用户明确要求修改角色提示词时使用；先用 project_list_roles 查看当前提示词。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          role: {
            type: 'string',
            description: '要修改的角色 id（来自 project_list_roles 或 Project role catalogue）。',
          },
          instructions: {
            type: 'string',
            description: '完整的新角色提示词，会替换旧提示词，最多 20000 个字符。',
          },
        },
        required: ['role', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            role: roleDetailSchema(),
            changed: { type: 'boolean' },
          },
          required: ['role', 'changed'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.changed
            ? `已更新角色“${value.role.name}”（${value.role.id}）的角色提示词。`
              + '绑定该角色的现有 Worker 将在下一次模型步使用新提示词；空闲 Worker 需要收到新消息才会继续。'
            : `角色“${value.role.name}”（${value.role.id}）的角色提示词没有变化。`,
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_update_role_prompt')
        const roleId = typeof args?.role === 'string' ? args.role.trim() : ''
        if (!roleId) throw new Error('role 不能为空。')
        let instructions
        try {
          instructions = normalizeRoleInstructions(args?.instructions)
        } catch (error) {
          throw new Error(messageOf(error))
        }
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        let updatedRole
        let changed = false
        await mutateProjectState(projectPath, (state) => {
          const index = state.roles.findIndex(role => role.id === roleId)
          if (index < 0) throw new Error(`角色 "${roleId}" 不存在。`)
          const current = state.roles[index]
          changed = current.instructions !== instructions
          if (changed) {
            state.roles[index] = { ...current, instructions }
          }
          updatedRole = state.roles[index]
          return updatedRole
        })
        if (changed) reconcileProjectWorkers(projectPath)
        return { role: roleLibraryRole(updatedRole), changed }
      },
    }
  }

  function listSkillsToolDefinition() {
    return {
      name: 'project_list_skills',
      host: 'independent',
      description:
        '只读列出全局 Skill 库的全部 Skill（名称、说明、完整指引）以及当前项目主 Agent 已配置的 Skill 名称。'
        + '用于在新增或修改全局 Skill 前查看现有内容。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            skills: { type: 'array', items: skillDetailSchema() },
            leadSkills: { type: 'array', items: { type: 'string' } },
          },
          required: ['skills', 'leadSkills'],
        },
        render: (_args, value) => {
          const skillsText = value.skills.length === 0
            ? '全局 Skill 库为空。'
            : value.skills.map(skill => [
              `## ${skill.name}`,
              `说明：${skill.description}`,
              '指引：',
              skill.instructions,
            ].join('\n')).join('\n\n')
          return [{
            type: 'text',
            text: `主 Agent 已配置的 Skill：${value.leadSkills.length > 0 ? value.leadSkills.join(', ') : '无'}\n\n全局 Skill 库：\n\n${skillsText}`,
          }]
        },
      },
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const caller = requireLead(exec.agent, 'project_list_skills')
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        const state = await loadProjectState(projectPath, { fresh: true })
        return {
          skills: centralSkills.map(skill => ({
            name: skill.name,
            description: skill.description,
            instructions: skill.instructions,
          })),
          leadSkills: Array.isArray(state.leadSkills) ? [...state.leadSkills] : [],
        }
      },
    }
  }

  function createSkillToolDefinition() {
    return {
      name: 'project_create_skill',
      host: 'independent',
      description:
        '为用户明确要求新增的全局 Skill 创建内容，并自动配置给当前项目主 Agent；主 Agent 配置的 Skill 会由所有子 Agent 自动继承。'
        + 'name 必须全局唯一且采用 kebab-case；description 和 instructions 必填。'
        + '它会直接写入全局 Skill 库，不经过待审批流程，因此只有用户明确要求新增时才使用；'
        + 'Worker 提交的新增提议仍须用户批准后通过 project_resolve_skill_proposal 处理。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            description: '全局唯一的 Skill 名称，kebab-case（小写字母、数字和连字符），例如 release-checklist。',
          },
          description: {
            type: 'string',
            description: '简短说明何时使用这个 Skill。',
          },
          instructions: {
            type: 'string',
            description: '具体指引：步骤、路径、命令、约束和用户偏好的做法。',
          },
        },
        required: ['name', 'description', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            skill: skillDetailSchema(),
            assignedToLead: { type: 'boolean' },
            leadSkills: { type: 'array', items: { type: 'string' } },
          },
          required: ['skill', 'assignedToLead', 'leadSkills'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `已创建全局 Skill“${value.skill.name}”并配置给主 Agent。`
            + '当前项目的主 Agent 与所有子 Agent 将在下一步获得该 Skill；正在执行的步骤可能仍使用旧技能目录。',
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const caller = requireLead(exec.agent, 'project_create_skill')
        let skill
        try {
          skill = normalizeSkillInput({
            name: args?.name,
            description: args?.description,
            instructions: args?.instructions,
          })
        } catch (error) {
          throw new Error(messageOf(error))
        }
        if (centralSkillsByName.has(skill.name)) {
          throw new Error(`全局 Skill "${skill.name}" 已存在；请使用 project_update_skill 修改，或换一个名称。`)
        }
        const projectPath = await projectPathForCwd(sessionCwd(sessionHeaderFor(caller)))
        await addCentralSkill(skill)
        let mutation
        try {
          mutation = await mutateProjectState(projectPath, (state) => {
            const current = Array.isArray(state.leadSkills) ? state.leadSkills : []
            state.leadSkills = current.includes(skill.name) ? current : [...current, skill.name]
            return null
          })
        } catch (error) {
          const current = centralSkillsByName.get(skill.name)
          if (current && sameSkillContent(current, skill)) {
            try {
              await removeCentralSkill(skill.name)
            } catch (rollbackError) {
              console.warn(`[project-agents] Could not roll back global skill "${skill.name}": ${messageOf(rollbackError)}`)
            }
          }
          throw error
        }
        reconcileProjectAgentSkills(projectPath)
        return {
          skill,
          assignedToLead: true,
          leadSkills: mutation.state.leadSkills,
        }
      },
    }
  }

  function updateSkillToolDefinition() {
    return {
      name: 'project_update_skill',
      host: 'independent',
      description:
        '为用户明确要求修改的现有全局 Skill 直接更新内容，名称不可修改。'
        + 'description 和 instructions 是完整的新内容；它会立即影响所有引用该 Skill 的主 Agent、角色和 Worker（下一步生效），不经过待审批流程。'
        + '只有用户明确要求修改全局 Skill 时才使用；Worker 提交的修改提议仍须用户批准后通过 project_resolve_skill_proposal 处理。'
        + '修改前先用 project_list_skills 查看当前内容；若存在待审批修改提议，更新后可能使它们过期。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            description: '要修改的现有全局 Skill 名称，kebab-case；不能改名。',
          },
          description: {
            type: 'string',
            description: '修改后的简短说明（何时使用这个 Skill）。',
          },
          instructions: {
            type: 'string',
            description: '修改后的完整指引：步骤、路径、命令、约束和用户偏好的做法。',
          },
        },
        required: ['name', 'description', 'instructions'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            skill: skillDetailSchema(),
            changed: { type: 'boolean' },
          },
          required: ['skill', 'changed'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.changed
            ? `已更新全局 Skill“${value.skill.name}”。引用它的主 Agent、角色和 Worker 将在下一步使用新内容。`
            : `全局 Skill“${value.skill.name}”的内容没有变化。`,
        }],
      },
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        requireLead(exec.agent, 'project_update_skill')
        let skill
        try {
          skill = normalizeSkillInput({
            name: args?.name,
            description: args?.description,
            instructions: args?.instructions,
          })
        } catch (error) {
          throw new Error(messageOf(error))
        }
        const current = centralSkillsByName.get(skill.name)
        if (!current) throw new Error(`全局 Skill "${skill.name}" 不存在。`)
        const changed = !sameSkillContent(current, skill)
        if (changed) {
          await editCentralSkill(skill)
          reconcileAllAgentSkills()
        }
        return { skill, changed }
      },
    }
  }

  await loadCentralSkills()

  ctx.effect(() => {
    const disposers = [
      ctx.tools.register(spawnToolDefinition()),
      ctx.tools.register(setRoleToolDefinition()),
      ctx.tools.register(listAgentsToolDefinition()),
      ctx.tools.register(proposeSkillToolDefinition()),
      ctx.tools.register(proposeSkillUpdateToolDefinition()),
      ctx.tools.register(listSkillProposalsToolDefinition()),
      ctx.tools.register(resolveSkillProposalToolDefinition()),
      ctx.tools.register(listRolesToolDefinition()),
      ctx.tools.register(createRoleToolDefinition()),
      ctx.tools.register(updateRolePromptToolDefinition()),
      ctx.tools.register(listSkillsToolDefinition()),
      ctx.tools.register(createSkillToolDefinition()),
      ctx.tools.register(updateSkillToolDefinition()),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'project-agents: project tools')

  ctx.on('agent/created', async ({ agent }) => {
    try {
      sessionInfoCache.delete(agent.id)
      await bindAgent(agent)
    } catch (error) {
      console.warn(`[project-agents] Could not initialize Agent ${agent.id}: ${messageOf(error)}`)
    }
  })

  // A blank Session may be created under the default preset and switched to
  // Project before its first turn. The creation header keeps that first value
  // as a fact; the selected preset and the Agent's live composition move on.
  // Rebind so the lead's role catalogue and project tool gate follow the switch.
  ctx.on('agent-preset/selected', async (sessionId) => {
    const agent = ctx.agents.get(sessionId)
    if (!agent) return
    sessionInfoCache.delete(sessionId)
    const binding = bindings.get(agent.id)
    if (binding) disposeBinding(binding)
    await bindAgentSafely(agent)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    const binding = bindings.get(agent.id)
    if (binding) disposeBinding(binding)
    pendingRoles.delete(agent.id)
  })

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'user/message') return
    if (event.data?.source?.kind !== 'agent-message') return
    if (session?.id) taskTitleCache.delete(session.id)
  })

  for (const agent of ctx.agents.list()) {
    if (isProjectLead(agent) || isProjectWorker(agent)) void bindAgentSafely(agent)
    else void bindOtherAgent(agent)
  }

  ctx.effect(() => () => {
    for (const binding of [...bindings.values()]) disposeBinding(binding)
    pendingRoles.clear()
  }, 'project-agents: Agent bindings')

  function guarded(handler) {
    return async (request, response) => {
      try {
        await handler(request, response)
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        if (status >= 500) {
          console.error(`[project-agents] ${request.method} ${request.url} failed: ${messageOf(error)}`)
        }
        if (!response.headersSent) {
          sendJson(response, status, {
            ok: false,
            error: {
              message: status >= 500 ? 'The project agents request failed.' : messageOf(error),
              ...(status < 500 ? {} : { detail: messageOf(error) }),
            },
          })
        } else {
          response.end()
        }
      }
    }
  }

  function requireJsonContent(request) {
    const contentType = String(request.headers['content-type'] ?? '').toLowerCase()
    if (!contentType.startsWith('application/json')) {
      throw new HttpError(415, 'Use Content-Type: application/json for mutations.')
    }
  }

  function requestUrl(request) {
    return new URL(request.url ?? '/', 'http://localhost')
  }

  const handlers = {
    projects: guarded(async (request, response) => {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      sendJson(response, 200, { ok: true, projects: await listProjects() })
    }),
    state: guarded(async (request, response) => {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const url = requestUrl(request)
      const project = await resolveProject(url.searchParams.get('projectId'))
      const state = await loadProjectState(project.path, { fresh: true })
      sendJson(response, 200, {
        ok: true,
        project,
        roles: state.roles,
        leadSkills: state.leadSkills,
        skillLibrary: centralSkills,
        toolCatalog: HOST_TOOL_CATALOG,
        collaborationTools: COLLAB_TOOL_NAMES,
        models: await modelCatalog(),
      })
    }),
    'lead-skills': guarded(async (request, response) => {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      requireJsonContent(request)
      const body = await readBody(request)
      if (!isPlainObject(body)) throw new HttpError(400, 'Invalid main-agent skill request.')
      if (!Array.isArray(body.leadSkills)) {
        throw new HttpError(400, 'leadSkills 必须是 Skill 名称数组。')
      }
      const project = await resolveProject(body.projectId)
      let leadSkills
      try {
        leadSkills = normalizeLeadSkillRefs(body.leadSkills)
      } catch (error) {
        throw new HttpError(400, messageOf(error))
      }
      const missingSkills = leadSkills.filter(name => !centralSkillsByName.has(name))
      if (missingSkills.length > 0) {
        throw new HttpError(400, `未知的 Skill：${missingSkills.join(', ')}。`)
      }
      const mutation = await mutateProjectState(project.path, (state) => {
        state.leadSkills = leadSkills
        return null
      })
      reconcileProjectAgentSkills(project.path)
      sendJson(response, 200, {
        ok: true,
        leadSkills: mutation.state.leadSkills,
        skills: centralSkills,
      })
    }),
    roles: guarded(async (request, response) => {
      if (request.method === 'POST') {
        requireJsonContent(request)
        const body = await readBody(request)
        if (!isPlainObject(body)) throw new HttpError(400, 'Invalid role request.')
        const project = await resolveProject(body.projectId)
        const hasSkills = isPlainObject(body.role) && Object.hasOwn(body.role, 'skills')
        let input
        try {
          input = normalizeRoleInput(body.role)
        } catch (error) {
          throw new HttpError(400, messageOf(error))
        }
        const missingSkills = input.skills.filter(name => !centralSkillsByName.has(name))
        if (missingSkills.length > 0) {
          throw new HttpError(400, `未知的 Skill：${missingSkills.join(', ')}。`)
        }
        const action = input.id ? 'update' : 'create'
        let savedRole
        const mutation = await mutateProjectState(project.path, (state) => {
          if (input.id) {
            const index = state.roles.findIndex(role => role.id === input.id)
            if (index < 0) throw new HttpError(404, 'Role not found. Omit its id to create a new role.')
            if (!hasSkills) {
              input = {
                ...input,
                skills: Array.isArray(state.roles[index].skills) ? state.roles[index].skills : [],
              }
            }
            state.roles[index] = { ...input, id: input.id }
            savedRole = state.roles[index]
          } else {
            let id = `role-${randomUUID().slice(0, 8)}`
            while (state.roles.some(role => role.id === id)) id = `role-${randomUUID().slice(0, 8)}`
            savedRole = { ...input, id }
            state.roles.push(savedRole)
          }
          return savedRole
        })
        reconcileProjectWorkers(project.path)
        sendJson(response, 200, { ok: true, action, role: savedRole, roles: mutation.state.roles })
        return
      }
      if (request.method === 'DELETE') {
        const url = requestUrl(request)
        const project = await resolveProject(url.searchParams.get('projectId'))
        const roleId = url.searchParams.get('roleId')
        if (!roleId) throw new HttpError(400, 'roleId is required.')
        let removed
        let reassigned = 0
        const mutation = await mutateProjectState(project.path, (state) => {
          if (state.roles.length <= 1) {
            throw new HttpError(409, '至少需要保留一个项目角色。')
          }
          const index = state.roles.findIndex(role => role.id === roleId)
          if (index < 0) throw new HttpError(404, 'Role not found.')
          state.roles.splice(index, 1)
          state.skillProposals = (state.skillProposals || []).filter(proposal => proposal.roleId !== roleId)
          removed = roleId
          const fallback = fallbackRole(state.roles)
          for (const assignment of Object.values(state.assignments)) {
            if (assignment.roleId === roleId) {
              assignment.roleId = fallback.id
              assignment.updatedAt = nowIso()
              reassigned += 1
            }
          }
          return null
        })
        reconcileProjectWorkers(project.path)
        sendJson(response, 200, {
          ok: true,
          removedRoleId: removed,
          fallbackRoleId: fallbackRole(mutation.state.roles)?.id ?? null,
          reassigned,
          roles: mutation.state.roles,
        })
        return
      }
      return methodNotAllowed(response, ['POST', 'DELETE'])
    }),
    skills: guarded(async (request, response) => {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      requireJsonContent(request)
      const body = await readBody(request)
      if (!isPlainObject(body)) throw new HttpError(400, 'Invalid skill request.')
      let normalized
      try {
        normalized = normalizeSkillInput({
          name: body.name,
          description: body.description,
          instructions: body.instructions,
        })
      } catch (error) {
        throw new HttpError(400, messageOf(error))
      }
      if (!centralSkillsByName.has(normalized.name)) {
        throw new HttpError(404, `Skill "${normalized.name}" not found.`)
      }
      const skill = await editCentralSkill(normalized)
      reconcileAllAgentSkills()
      sendJson(response, 200, { ok: true, skill, skills: centralSkills })
    }),
    'skill-library': guarded(async (request, response) => {
      if (request.method === 'GET') {
        const impact = await collectSkillImpact()
        sendJson(response, 200, {
          ok: true,
          incomplete: impact.incomplete,
          skills: centralSkills.map(skill => ({
            ...skill,
            usedBy: impact.usage.get(skill.name) ?? [],
            leadUsedBy: impact.leadUsage.get(skill.name) ?? [],
            modificationProposals: impact.modifications.get(skill.name) ?? [],
          })),
        })
        return
      }
      if (request.method === 'POST') {
        requireJsonContent(request)
        const body = await readBody(request)
        if (!isPlainObject(body)) throw new HttpError(400, 'Invalid skill request.')
        let normalized
        try {
          normalized = normalizeSkillInput({
            name: body.name,
            description: body.description,
            instructions: body.instructions,
          })
        } catch (error) {
          throw new HttpError(400, messageOf(error))
        }
        if (centralSkillsByName.has(normalized.name)) {
          throw new HttpError(409, `全局 Skill "${normalized.name}" 已存在。`)
        }
        try {
          await addCentralSkill(normalized)
        } catch (error) {
          if (centralSkillsByName.has(normalized.name)) {
            throw new HttpError(409, `全局 Skill "${normalized.name}" 已存在。`)
          }
          throw error
        }
        sendJson(response, 200, { ok: true, skill: normalized, skills: centralSkills })
        return
      }
      if (request.method === 'DELETE') {
        const name = requestUrl(request).searchParams.get('name')?.trim() ?? ''
        if (!isSkillName(name) || name.length > ROLE_SKILL_LIMITS.name) {
          throw new HttpError(400, 'Invalid skill name.')
        }
        if (!centralSkillsByName.has(name)) throw new HttpError(404, `全局 Skill "${name}" 不存在。`)
        const result = await removeGlobalSkill(name)
        sendJson(response, 200, {
          ok: true,
          removedName: name,
          ...result,
          skills: centralSkills,
        })
        return
      }
      return methodNotAllowed(response, ['GET', 'POST', 'DELETE'])
    }),
    team: guarded(async (request, response) => {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const sessionId = requestUrl(request).searchParams.get('sessionId')
      if (!sessionId) throw new HttpError(400, 'sessionId is required.')
      const controller = new AbortController()
      const abort = () => controller.abort()
      response.on('close', abort)
      try {
        const team = await buildTeam(sessionId, controller.signal)
        if (!team) {
          sendJson(response, 200, { ok: true, notProject: true })
          return
        }
        sendJson(response, 200, { ok: true, ...team })
      } finally {
        response.off('close', abort)
      }
    }),
    assign: guarded(async (request, response) => {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      requireJsonContent(request)
      const body = await readBody(request)
      if (!isPlainObject(body)) throw new HttpError(400, 'Invalid assignment request.')
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      const roleId = typeof body.roleId === 'string' ? body.roleId.trim() : ''
      if (!sessionId || !roleId) throw new HttpError(400, 'sessionId and roleId are required.')
      const controller = new AbortController()
      const abort = () => controller.abort()
      response.on('close', abort)
      try {
        let result
        try {
          result = await assignRole(sessionId, roleId, { signal: controller.signal })
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new HttpError(400, messageOf(error))
        }
        sendJson(response, 200, {
          ok: true,
          role: { id: result.role.id, name: result.role.name },
          modelChanged: Boolean(result.modelApplied),
          warning: result.warning,
        })
      } finally {
        response.off('close', abort)
      }
    }),
    model: guarded(async (request, response) => {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      requireJsonContent(request)
      const body = await readBody(request)
      if (!isPlainObject(body)) throw new HttpError(400, 'Invalid model request.')
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
      const model = typeof body.model === 'string' ? body.model.trim() : ''
      if (!sessionId || !provider || !model) {
        throw new HttpError(400, 'sessionId, provider, and model are required.')
      }
      const controller = new AbortController()
      const abort = () => controller.abort()
      response.on('close', abort)
      try {
        let selected
        try {
          selected = await changeWorkerModel(
            sessionId,
            {
              provider,
              model,
              ...(typeof body.reasoningEffort === 'string' && body.reasoningEffort
                ? { reasoningEffort: body.reasoningEffort }
                : {}),
            },
            controller.signal,
          )
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new HttpError(400, messageOf(error))
        }
        sendJson(response, 200, {
          ok: true,
          selected: { provider: selected.provider, model: selected.model },
        })
      } finally {
        response.off('close', abort)
      }
    }),
    models: guarded(async (request, response) => {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      sendJson(response, 200, { ok: true, models: await modelCatalog() })
    }),
  }

  ctx.effect(() => {
    const disposers = Object.entries(handlers).map(([name, handler]) => ctx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_ROOT}/${name}`,
      auth: 'required',
      handler,
    }))
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'project-agents: management API')
}
