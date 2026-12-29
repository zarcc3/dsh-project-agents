import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { promises as fs } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../index.js'

const here = dirname(fileURLToPath(import.meta.url))

class FakeResponse extends EventEmitter {
  constructor() {
    super()
    this.statusCode = 0
    this.headers = {}
    this.chunks = []
    this.headersSent = false
    this.writableEnded = false
    this.destroyed = false
  }

  writeHead(status, headers = {}) {
    this.statusCode = status
    this.headers = headers
    this.headersSent = true
  }

  end(chunk) {
    if (chunk !== undefined) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    }
    this.writableEnded = true
  }
}

function samePath(left, right) {
  const normalize = value => {
    const absolute = resolve(value)
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute
  }
  return normalize(left) === normalize(right)
}

class FakeHost {
  constructor(projectPath) {
    this.projectPath = projectPath
    this.workspace = { id: 'w1', title: 'Test project', defaultEnvironmentId: 'env-w1' }
    this.workspaceEnvironments = new Map([['env-w1', projectPath]])
    this.agentsMap = new Map()
    this.listeners = new Map()
    this.routes = new Map()
    this.registeredTools = new Map()
    this.modelCalls = []
    this.sentMessages = []
    this.activationSpecs = []
    this.nameCounter = 0
    this.workspaceRegistry = {
      list: () => [this.workspace],
      environments: {
        mainDirectory: id => this.workspaceEnvironments.get(id),
      },
      resolveByPath: async path => (
        samePath(path, this.workspaceEnvironments.get(this.workspace.defaultEnvironmentId))
          ? this.workspace
          : undefined
      ),
    }
    this.llm = {
      listProviders: () => [{ id: 'deepseek-account', name: 'DeepSeek Account' }],
      listModels: async () => [
        { id: 'deepseek-chat', name: 'DeepSeek Chat' },
        { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
      ],
    }
    this.agentByContext = new WeakMap()
    this.agentBySession = new WeakMap()
    this.coldSessions = new Map()
    this.agentTeamEnabled = new Map()
    this.agentTeamCalls = []
    this.agentPresets = {
      composedPreset: context => this.agentByContext.get(context)?.activePreset,
      presetForSession: session => this.agentBySession.get(session)?.activePreset ?? session?.header?.agentPreset,
    }
    this.agentTeams = {
      isEnabled: agent => this.agentTeamEnabled.get(agent.id) === true,
      setEnabled: async (agent, enabled) => {
        this.agentTeamCalls.push({ agentId: agent.id, enabled })
        this.agentTeamEnabled.set(agent.id, enabled)
      },
    }
    this.ctx = this.makeContext()
  }

  makeContext() {
    const host = this
    return {
      effect(fn) {
        return fn()
      },
      on(event, listener) {
        const list = host.listeners.get(event) ?? []
        list.push(listener)
        host.listeners.set(event, list)
        return () => {
          const current = host.listeners.get(event) ?? []
          host.listeners.set(event, current.filter(item => item !== listener))
        }
      },
      get(name) {
        if (name === 'workspaceRegistry') return host.workspaceRegistry
        if (name === 'llm') return host.llm
        if (name === 'agentPresets') return host.agentPresets
        if (name === 'agentTeams') return host.agentTeams
        if (name === 'sessionQuery') {
          return {
            readSession: async id => {
              const snapshot = host.coldSessions.get(id)
              if (!snapshot) throw new Error(`unknown cold session ${id}`)
              return snapshot
            },
          }
        }
        return undefined
      },
      tools: {
        register(definition) {
          host.registeredTools.set(definition.name, definition)
          return () => host.registeredTools.delete(definition.name)
        },
        getAll(agent) {
          return host.visibleTools(agent).map(name => ({ name, description: '', parameters: {} }))
        },
      },
      agents: {
        get: id => host.agentsMap.get(id),
        list: () => [...host.agentsMap.values()],
      },
      subagents: {
        getProvider: name => (name === 'spawn' ? { name: 'spawn' } : undefined),
        rootOf: agent => (agent.rootId ? host.agentsMap.get(agent.rootId) ?? agent : agent),
        namesOf: agent => ({ self: agent.name || (agent.kind === 'lead' ? 'lead' : agent.id) }),
        resolveName: async (caller, name) => {
          const root = caller.rootId ? host.agentsMap.get(caller.rootId) ?? caller : caller
          if (name === 'lead') return root.id
          for (const agent of host.agentsMap.values()) {
            const agentRoot = agent.rootId ? host.agentsMap.get(agent.rootId) ?? agent : agent
            if (agentRoot.id !== root.id) continue
            if (agent.name === name || agent.id === name) return agent.id
          }
          throw new Error(`agent "${name}" was not found`)
        },
        selectModel: async (childId, selection, authority, signal) => {
          const agent = host.agentsMap.get(childId)
          if (!agent) throw new Error(`agent "${childId}" was not found`)
          const next = { ...selection }
          agent.currentModel = next
          host.modelCalls.push({ childId, selection: next, authority, signal })
          return next
        },
        listDescendants: async (rootId) => [...host.agentsMap.values()]
          .filter(agent => agent.rootId === rootId)
          .map(agent => ({
            kind: 'child',
            id: agent.id,
            name: agent.name,
            path: agent.name,
            label: '',
            activity: agent.status === 'running' ? 'running' : 'inactive',
            hasChildren: false,
            mode: 'continuable',
            parentId: rootId,
            depth: 1,
          })),
        startActivation: async spec => {
          host.activationSpecs.push(spec)
          const name = spec.name || `agent-${++host.nameCounter}`
          const worker = host.addAgent({
            id: spec.childId,
            kind: 'worker',
            preset: spec.agentPreset,
            name,
            parent: spec.parent,
            parentSession: spec.parent.id,
            model: spec.agentOptions ?? spec.parent.currentModel,
          })
          await host.fire('agent/created', { agent: worker, source: 'startup' })
          return {
            childId: worker.id,
            name,
            messageId: 'message-1',
            result: Promise.resolve({ output: [], stopReason: 'completed' }),
            dispose: async () => {},
          }
        },
        sendMessage: async (sender, targetId, content, options) => {
          host.sentMessages.push({
            from: sender.id,
            to: targetId,
            content,
            signal: options?.signal,
          })
          return 'message-1'
        },
      },
      webServer: {
        register(route) {
          host.routes.set(route.path, route.handler)
          return () => host.routes.delete(route.path)
        },
      },
    }
  }

  baseToolsFor(kind) {
    if (kind === 'lead' || kind === 'worker') {
      return [
        'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep',
        'bash', 'pwsh', 'job_list', 'job_output', 'job_kill',
        'skill', 'web_search', 'web_fetch', 'todo_write', 'present',
        'send_message', 'list_agents', 'wait_agent',
        'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
        'ask_user_question',
        'subagent', 'subagent_fork', 'workflow', 'spawn_teammate',
      ]
    }
    return ['read', 'write', 'web_search', 'bash']
  }

  addAgent({ id, kind, preset, activePreset = preset, name, cwd = this.projectPath, parent, parentSession, model }) {
    const agent = {
      id,
      kind,
      name: name || (kind === 'lead' ? 'lead' : id),
      status: 'idle',
      activePreset,
      rootId: parent ? parent.rootId ?? parent.id : undefined,
      parent,
      currentModel: model || { provider: 'deepseek-account', model: 'deepseek-flash' },
      baseTools: this.baseToolsFor(kind),
      restrictions: [],
      sections: new Map(),
      skillRegistry: new Map(),
      session: {
        id,
        activePreset,
        header: {
          cwd,
          agentPreset: preset,
          ...(parentSession ? { parentSession } : {}),
        },
      },
      model: {
        current: () => agent.currentModel,
        select: selection => {
          agent.currentModel = selection
        },
      },
      ctx: {},
    }
    agent.ctx = {
      tools: {
        restrict: filter => {
          const entry = { filter }
          agent.restrictions.push(entry)
          return () => {
            const index = agent.restrictions.indexOf(entry)
            if (index >= 0) agent.restrictions.splice(index, 1)
          }
        },
        getAll: () => this.visibleTools(agent).map(name => ({ name, description: '', parameters: {} })),
      },
      systemPrompt: {
        section: section => {
          agent.sections.set(section.name, section)
          return () => {
            if (agent.sections.get(section.name) === section) agent.sections.delete(section.name)
          }
        },
        getSectionOrder: () => 0,
      },
      inject: (deps, callback) => {
        if (Array.isArray(deps) && deps.includes('skills')) {
          callback({
            skills: {
              register: definition => {
                if (agent.skillRegistry.has(definition.name)) return () => {}
                const stored = { ...definition }
                agent.skillRegistry.set(definition.name, stored)
                return () => {
                  if (agent.skillRegistry.get(definition.name) === stored) {
                    agent.skillRegistry.delete(definition.name)
                  }
                }
              },
            },
          })
        }
        return {
          dispose: async () => {
            agent.skillRegistry.clear()
          },
        }
      },
    }
    this.agentsMap.set(id, agent)
    this.agentByContext.set(agent.ctx, agent)
    this.agentBySession.set(agent.session, agent)
    return agent
  }

  setActivePreset(agent, preset) {
    agent.activePreset = preset
    agent.session.activePreset = preset
  }

  visibleTools(agent) {
    const names = new Set([...agent.baseTools, ...this.registeredTools.keys()])
    for (const { filter } of agent.restrictions) {
      if (filter.allow) {
        for (const name of [...names]) {
          if (!filter.allow.includes(name)) names.delete(name)
        }
      }
      if (filter.deny) {
        for (const name of filter.deny) names.delete(name)
      }
    }
    return [...names]
  }

  sectionText(agent, name) {
    const section = agent.sections.get(name)
    if (!section) return ''
    return typeof section.text === 'function' ? section.text({}) : section.text
  }

  async fire(event, payload) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      await listener(payload)
    }
  }

  async readState() {
    return JSON.parse(await fs.readFile(join(this.projectPath, '.dsh', 'project-agents.json'), 'utf8'))
  }

  async request({ method = 'GET', path, body, query = '' }) {
    const handler = this.routes.get(path)
    assert.ok(handler, `route ${path} was not registered`)
    const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    request.method = method
    request.url = `${path}${query}`
    request.headers = body === undefined ? {} : { 'content-type': 'application/json' }
    const response = new FakeResponse()
    await handler(request, response)
    const text = Buffer.concat(response.chunks).toString('utf8')
    return {
      status: response.statusCode,
      headers: response.headers,
      body: text ? JSON.parse(text) : null,
    }
  }
}

async function createHarness(t, options = {}) {
  const projectPath = await fs.mkdtemp(join(here, '.work-'))
  t.after(async () => {
    await fs.rm(projectPath, { recursive: true, force: true })
  })
  const centralSkillsFile = join(projectPath, 'central-skills.json')
  if (Array.isArray(options.centralSkills)) {
    await fs.writeFile(centralSkillsFile, `${JSON.stringify({
      version: 1,
      skills: options.centralSkills,
    }, null, 2)}\n`, 'utf8')
  }
  const host = new FakeHost(projectPath)
  await apply(host.ctx, { skillsFile: centralSkillsFile })
  const lead = host.addAgent({ id: 'lead-root', kind: 'lead', preset: 'project', name: 'lead' })
  await host.fire('agent/created', { agent: lead, source: 'startup' })
  return { host, lead, projectPath, centralSkillsFile }
}

test('project tools spawn a role-bound worker, and role edits and reassignment update it live', async (t) => {
  const { host, lead } = await createHarness(t)

  const projects = await host.request({ path: '/plugin-api/project-agents/projects' })
  assert.equal(projects.status, 200)
  const workspaceProject = projects.body.projects.find(project => project.id === 'ws:w1')
  assert.equal(workspaceProject.path, host.projectPath)
  assert.equal(workspaceProject.registered, true)

  assert.match(host.sectionText(lead, 'project:role-catalog'), /`developer`/)
  assert.match(host.sectionText(lead, 'project:lead-progress'), /project_list_agents/)
  assert.match(host.sectionText(lead, 'project:lead-progress'), /wait_agent/)
  assert.match(host.sectionText(lead, 'project:lead-progress'), /60000/)
  assert.match(host.sectionText(lead, 'project:lead-skill-proposals'), /project_list_skill_proposals/)
  assert.match(host.sectionText(lead, 'project:lead-skill-proposals'), /project_resolve_skill_proposal/)
  assert.match(host.sectionText(lead, 'project:lead-skill-proposals'), /project_propose_skill_update/)
  assert.match(host.sectionText(lead, 'project:lead-role-management'), /project_list_roles/)
  assert.match(host.sectionText(lead, 'project:lead-role-management'), /project_create_role/)
  assert.match(host.sectionText(lead, 'project:lead-role-management'), /project_update_role_prompt/)
  assert.match(host.sectionText(lead, 'project:lead-skill-management'), /project_list_skills/)
  assert.match(host.sectionText(lead, 'project:lead-skill-management'), /project_create_skill/)
  assert.match(host.sectionText(lead, 'project:lead-skill-management'), /project_update_skill/)
  assert.ok(host.visibleTools(lead).includes('project_spawn_agent'))
  assert.ok(host.visibleTools(lead).includes('project_list_skill_proposals'))
  assert.ok(host.visibleTools(lead).includes('project_resolve_skill_proposal'))
  assert.ok(host.visibleTools(lead).includes('project_propose_skill_update'))
  assert.ok(host.visibleTools(lead).includes('project_list_roles'))
  assert.ok(host.visibleTools(lead).includes('project_create_role'))
  assert.ok(host.visibleTools(lead).includes('project_update_role_prompt'))
  assert.ok(host.visibleTools(lead).includes('project_list_skills'))
  assert.ok(host.visibleTools(lead).includes('project_create_skill'))
  assert.ok(host.visibleTools(lead).includes('project_update_skill'))
  assert.ok(!host.visibleTools(lead).includes('subagent'))

  const spawn = host.registeredTools.get('project_spawn_agent')
  const spawned = await spawn.execute(
    { role: 'developer', task: '实现功能 X', description: '测试任务' },
    { agent: lead, signal: new AbortController().signal },
  )
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.equal(spawned.role, 'developer')
  const activation = host.activationSpecs.at(-1)
  assert.equal(activation.provider, 'spawn')
  assert.equal(activation.delivery, 'parent')
  assert.equal(activation.parent, lead)
  assert.equal(activation.agentPreset, 'project')
  assert.ok(activation.childId)
  assert.ok(activation.signal)
  assert.equal(worker.session.header.agentPreset, 'project')
  assert.equal(worker.parent.id, lead.id)
  assert.ok(!host.agentTeamCalls.some(call => call.agentId === worker.id))
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /Your current role is “开发实现”/)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /project_propose_skill/)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /project_propose_skill_update/)
  assert.ok(host.visibleTools(worker).includes('write'))
  assert.ok(host.visibleTools(worker).includes('send_message'))
  assert.ok(host.visibleTools(worker).includes('project_propose_skill'))
  assert.ok(host.visibleTools(worker).includes('project_propose_skill_update'))
  assert.ok(!host.visibleTools(worker).includes('project_list_roles'))
  assert.ok(!host.visibleTools(worker).includes('project_create_role'))
  assert.ok(!host.visibleTools(worker).includes('project_update_role_prompt'))
  assert.ok(!host.visibleTools(worker).includes('project_list_skills'))
  assert.ok(!host.visibleTools(worker).includes('project_create_skill'))
  assert.ok(!host.visibleTools(worker).includes('project_update_skill'))
  for (const name of ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update']) {
    assert.ok(host.visibleTools(worker).includes(name), `${name} must stay visible to the Worker`)
  }
  assert.ok(!host.visibleTools(worker).includes('ask_user_question'))
  assert.ok(!host.visibleTools(worker).includes('project_spawn_agent'))
  assert.ok(!host.visibleTools(worker).includes('subagent'))

  let state = await host.readState()
  assert.equal(state.assignments[worker.id].roleId, 'developer')
  assert.equal(state.assignments[worker.id].rootSessionId, lead.id)
  assert.equal(state.assignments[worker.id].task, '实现功能 X')
  assert.match(state.assignments[worker.id].createdAt, /^\d{4}-\d{2}-\d{2}T/)

  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.equal(detail.status, 200)
  assert.equal(detail.body.roles.length, 5)
  const developer = detail.body.roles.find(role => role.id === 'developer')
  const updatedDeveloper = {
    ...developer,
    instructions: '更新后的开发角色提示词。',
    allowedTools: ['read', 'glob', 'web_search'],
    model: { provider: 'deepseek-account', model: 'deepseek-chat' },
  }
  const saved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: updatedDeveloper },
  })
  assert.equal(saved.status, 200)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /更新后的开发角色提示词/)
  assert.deepEqual(new Set(host.visibleTools(worker)), new Set([
    'read', 'glob', 'web_search',
    'send_message', 'list_agents', 'wait_agent',
    'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
    'project_propose_skill', 'project_propose_skill_update',
  ]))
  assert.equal(worker.currentModel.model, 'deepseek-flash', 'role edits do not change an existing worker model')

  const researcher = detail.body.roles.find(role => role.id === 'researcher')
  const updatedResearcher = {
    ...researcher,
    instructions: '更新后的调研角色提示词。',
    model: { provider: 'deepseek-account', model: 'deepseek-chat' },
  }
  const savedResearcher = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: updatedResearcher },
  })
  assert.equal(savedResearcher.status, 200)

  const setRole = host.registeredTools.get('project_set_agent_role')
  const changed = await setRole.execute(
    { agent: worker.name, role: 'researcher' },
    { agent: lead, signal: new AbortController().signal },
  )
  assert.equal(changed.role, 'researcher')
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /更新后的调研角色提示词/)
  assert.ok(host.visibleTools(worker).includes('web_search'))
  assert.ok(!host.visibleTools(worker).includes('write'))
  assert.ok(!host.visibleTools(worker).includes('bash'))
  assert.equal(worker.currentModel.model, 'deepseek-chat')
  assert.equal(host.modelCalls.at(-1).childId, worker.id)
  assert.equal(host.modelCalls.at(-1).selection.model, 'deepseek-chat')
  assert.equal(host.modelCalls.at(-1).authority.kind, 'user')
  assert.ok(host.modelCalls.at(-1).signal)

  state = await host.readState()
  assert.equal(state.assignments[worker.id].roleId, 'researcher')
  assert.equal(state.assignments[worker.id].model.model, 'deepseek-chat')

  const listed = await host.registeredTools.get('project_list_agents').execute(
    {},
    { agent: lead, signal: new AbortController().signal },
  )
  assert.equal(listed.agents.length, 1)
  assert.equal(listed.agents[0].name, worker.name)
  assert.equal(listed.agents[0].roleId, 'researcher')
  assert.equal(listed.agents[0].status, 'idle')
})

test('the lead can inspect roles, create a role, and update a role prompt safely', async (t) => {
  const { host, lead } = await createHarness(t)
  const listRoles = host.registeredTools.get('project_list_roles')
  const createRole = host.registeredTools.get('project_create_role')
  const updatePrompt = host.registeredTools.get('project_update_role_prompt')
  assert.ok(listRoles && createRole && updatePrompt)

  const initial = await listRoles.execute({}, { agent: lead, signal: new AbortController().signal })
  const developer = initial.roles.find(role => role.id === 'developer')
  assert.ok(developer)
  assert.ok(developer.instructions.length > 0)
  assert.ok(initial.availableTools.includes('read'))
  assert.ok(initial.availableTools.includes('write'))
  assert.ok(!initial.availableTools.includes('send_message'))
  assert.ok(!initial.availableTools.includes('project_create_role'))

  const created = await createRole.execute({
    name: '文档审阅',
    description: '检查文档质量。',
    instructions: '你是文档审阅者。检查结构、事实和措辞，并输出修改清单。',
  }, { agent: lead, signal: new AbortController().signal })
  assert.match(created.role.id, /^role-[a-f0-9]{8}$/)
  assert.equal(created.role.name, '文档审阅')
  assert.equal(created.role.description, '检查文档质量。')
  assert.equal(created.role.allTools, false)
  assert.deepEqual(created.role.allowedTools, ['read', 'glob', 'grep'])
  assert.deepEqual(created.role.skills, [])
  assert.equal(created.role.model, '')
  let state = await host.readState()
  assert.ok(state.roles.some(role => role.id === created.role.id))
  assert.match(host.sectionText(lead, 'project:role-catalog'), new RegExp(created.role.id))

  await assert.rejects(
    () => createRole.execute({
      name: '非法工具',
      instructions: 'x',
      allowedTools: ['not-a-real-tool'],
    }, { agent: lead, signal: new AbortController().signal }),
    /未知的工具/,
  )
  await assert.rejects(
    () => createRole.execute({
      name: '非法工具列表',
      instructions: 'x',
      allowedTools: 'read',
    }, { agent: lead, signal: new AbortController().signal }),
    /数组/,
  )
  await assert.rejects(
    () => createRole.execute({
      name: '缺少提示词',
      instructions: ' ',
    }, { agent: lead, signal: new AbortController().signal }),
    /提示词/,
  )

  const specialist = await createRole.execute({
    name: '发布工程师',
    description: '负责发布与回滚。',
    instructions: '检查发布流程和回滚条件，报告风险后再执行。',
    allowedTools: ['read', 'write', 'job_list', 'job_output', 'job_kill'],
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(specialist.role.allTools, false)
  assert.deepEqual(specialist.role.allowedTools, ['read', 'write', 'job_list', 'job_output', 'job_kill'])
  const allToolsRole = await createRole.execute({
    name: '全栈处理',
    instructions: '按任务需要使用全部 Worker 工具。',
    allTools: true,
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(allToolsRole.role.allTools, true)
  assert.deepEqual(allToolsRole.role.allowedTools, [])

  const spawned = await host.registeredTools.get('project_spawn_agent').execute({
    role: specialist.role.id,
    task: '检查发布流程。',
    name: 'release-worker',
    description: '发布检查',
  }, { agent: lead, signal: new AbortController().signal })
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /检查发布流程和回滚条件/)
  assert.ok(host.visibleTools(worker).includes('write'))
  assert.ok(host.visibleTools(worker).includes('job_list'))
  assert.ok(!host.visibleTools(worker).includes('project_create_role'))

  await assert.rejects(
    () => listRoles.execute({}, { agent: worker, signal: new AbortController().signal }),
    /only available to a Project lead/,
  )
  await assert.rejects(
    () => createRole.execute({
      name: 'Worker 创建的角色',
      instructions: 'x',
    }, { agent: worker, signal: new AbortController().signal }),
    /only available to a Project lead/,
  )

  const updated = await updatePrompt.execute({
    role: specialist.role.id,
    instructions: '更新后的发布提示词：先备份、再发布、最后验证。',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(updated.changed, true)
  assert.equal(updated.role.id, specialist.role.id)
  assert.equal(updated.role.name, '发布工程师')
  assert.equal(updated.role.description, '负责发布与回滚。')
  assert.equal(updated.role.allTools, false)
  assert.deepEqual(updated.role.allowedTools, ['read', 'write', 'job_list', 'job_output', 'job_kill'])
  assert.deepEqual(updated.role.skills, [])
  assert.equal(updated.role.model, '')
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /更新后的发布提示词/)
  assert.doesNotMatch(host.sectionText(worker, 'deployment:persona-prefix'), /检查发布流程和回滚条件/)
  state = await host.readState()
  const savedSpecialist = state.roles.find(role => role.id === specialist.role.id)
  assert.equal(savedSpecialist.instructions, '更新后的发布提示词：先备份、再发布、最后验证。')
  assert.deepEqual(savedSpecialist.allowedTools, ['read', 'write', 'job_list', 'job_output', 'job_kill'])

  const unchanged = await updatePrompt.execute({
    role: specialist.role.id,
    instructions: '更新后的发布提示词：先备份、再发布、最后验证。',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(unchanged.changed, false)
  await assert.rejects(
    () => updatePrompt.execute({
      role: 'missing-role',
      instructions: 'x',
    }, { agent: lead, signal: new AbortController().signal }),
    /不存在/,
  )
  await assert.rejects(
    () => updatePrompt.execute({
      role: specialist.role.id,
      instructions: ' ',
    }, { agent: lead, signal: new AbortController().signal }),
    /提示词/,
  )

  const listed = await listRoles.execute({}, { agent: lead, signal: new AbortController().signal })
  assert.equal(
    listed.roles.find(role => role.id === specialist.role.id).instructions,
    '更新后的发布提示词：先备份、再发布、最后验证。',
  )
  assert.ok(listed.roles.some(role => role.id === created.role.id))
  assert.ok(listed.roles.some(role => role.id === allToolsRole.role.id))
})

test('non-project agents cannot see project tools', async (t) => {
  const { host } = await createHarness(t)
  const standard = host.addAgent({ id: 'standard-1', kind: 'other', preset: 'standard', name: 'standard' })
  await host.fire('agent/created', { agent: standard, source: 'startup' })
  assert.equal(host.sectionText(standard, 'project:lead-progress'), '')
  assert.ok(host.visibleTools(standard).includes('read'))
  assert.ok(!host.visibleTools(standard).includes('project_spawn_agent'))
  assert.ok(!host.visibleTools(standard).includes('project_set_agent_role'))
  assert.ok(!host.visibleTools(standard).includes('project_list_agents'))
  assert.ok(!host.visibleTools(standard).includes('project_propose_skill'))
  assert.ok(!host.visibleTools(standard).includes('project_propose_skill_update'))
  assert.ok(!host.visibleTools(standard).includes('project_list_skill_proposals'))
  assert.ok(!host.visibleTools(standard).includes('project_resolve_skill_proposal'))
  assert.ok(!host.visibleTools(standard).includes('project_list_roles'))
  assert.ok(!host.visibleTools(standard).includes('project_create_role'))
  assert.ok(!host.visibleTools(standard).includes('project_update_role_prompt'))
  assert.ok(!host.visibleTools(standard).includes('project_list_skills'))
  assert.ok(!host.visibleTools(standard).includes('project_create_skill'))
  assert.ok(!host.visibleTools(standard).includes('project_update_skill'))
  assert.equal(host.sectionText(standard, 'project:lead-role-management'), '')
  assert.equal(host.sectionText(standard, 'project:lead-skill-management'), '')
})

test('switching a blank session into Project mode rebinds it as the lead', async (t) => {
  const { host } = await createHarness(t)
  const switched = host.addAgent({ id: 'switched-1', kind: 'lead', preset: 'standard', name: 'switched' })
  await host.fire('agent/created', { agent: switched, source: 'startup' })
  assert.ok(!host.visibleTools(switched).includes('project_spawn_agent'))
  assert.equal(host.sectionText(switched, 'project:role-catalog'), '')
  const before = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=switched-1',
  })
  assert.equal(before.status, 200)
  assert.equal(before.body.notProject, true)

  // The Session was created under the default preset; the lead switches to
  // Project before its first turn. Its creation header never changes.
  host.setActivePreset(switched, 'project')
  await host.fire('agent-preset/selected', switched.id)
  assert.equal(switched.session.header.agentPreset, 'standard')
  assert.match(host.sectionText(switched, 'project:role-catalog'), /`developer`/)
  assert.match(host.sectionText(switched, 'project:lead-progress'), /project_list_agents/)
  assert.ok(host.visibleTools(switched).includes('project_spawn_agent'))
  assert.ok(!host.visibleTools(switched).includes('subagent'))

  const team = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=switched-1',
  })
  assert.equal(team.status, 200)
  assert.equal(team.body.notProject, undefined)
  assert.equal(team.body.lead.id, switched.id)

  host.setActivePreset(switched, 'standard')
  await host.fire('agent-preset/selected', switched.id)
  assert.equal(host.sectionText(switched, 'project:role-catalog'), '')
  assert.equal(host.sectionText(switched, 'project:lead-progress'), '')
  assert.ok(!host.visibleTools(switched).includes('project_spawn_agent'))
  const after = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=switched-1',
  })
  assert.equal(after.body.notProject, true)
})

test('Project mode automatically enables Agent Teams', async (t) => {
  const { host, lead } = await createHarness(t)
  assert.equal(host.agentTeamEnabled.get(lead.id), true)

  const standard = host.addAgent({ id: 'standard-auto', kind: 'other', preset: 'standard', name: 'standard' })
  await host.fire('agent/created', { agent: standard, source: 'startup' })
  assert.equal(host.agentTeamEnabled.get(standard.id), undefined)

  const switched = host.addAgent({ id: 'switched-auto', kind: 'lead', preset: 'standard', name: 'switched' })
  await host.fire('agent/created', { agent: switched, source: 'startup' })
  assert.equal(host.agentTeamEnabled.get(switched.id), undefined)

  host.setActivePreset(switched, 'project')
  await host.fire('agent-preset/selected', switched.id)
  assert.equal(host.agentTeamEnabled.get(switched.id), true)

  host.setActivePreset(switched, 'standard')
  await host.fire('agent-preset/selected', switched.id)
  assert.equal(host.agentTeamEnabled.get(switched.id), true)
  assert.ok(host.agentTeamCalls.every(call => call.enabled === true))
})

test('cold sessions read the recorded preset instead of their creation header', async (t) => {
  const { host } = await createHarness(t)
  host.coldSessions.set('cold-project', {
    session: { id: 'cold-project', cwd: host.projectPath, agentPreset: 'standard' },
    events: [{ type: 'agent-preset/selected', data: { agentPreset: 'project' } }],
  })
  const team = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=cold-project',
  })
  assert.equal(team.status, 200)
  assert.equal(team.body.notProject, undefined)
  assert.equal(team.body.lead.id, 'cold-project')

  host.coldSessions.set('cold-standard', {
    session: { id: 'cold-standard', cwd: host.projectPath, agentPreset: 'standard' },
    events: [],
  })
  const noTeam = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=cold-standard',
  })
  assert.equal(noTeam.status, 200)
  assert.equal(noTeam.body.notProject, true)
})

test('role settings reject invalid input and deleting the last role is refused', async (t) => {
  const { host } = await createHarness(t)
  const invalid = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: { name: '', instructions: '', allTools: false, allowedTools: [] },
    },
  })
  assert.equal(invalid.status, 400)
  assert.match(invalid.body.error.message, /名称/)

  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  let roles = detail.body.roles
  for (const role of roles.slice(0, -1)) {
    const removed = await host.request({
      method: 'DELETE',
      path: '/plugin-api/project-agents/roles',
      query: `?projectId=ws%3Aw1&roleId=${encodeURIComponent(role.id)}`,
    })
    assert.equal(removed.status, 200)
    roles = removed.body.roles
  }
  const lastId = roles[0].id
  const refused = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/roles',
    query: `?projectId=ws%3Aw1&roleId=${encodeURIComponent(lastId)}`,
  })
  assert.equal(refused.status, 409)
})

test('current-team API exposes the team and applies role and model changes', async (t) => {
  const { host, lead } = await createHarness(t)
  const spawned = await host.registeredTools.get('project_spawn_agent').execute(
    { role: 'developer', task: '实现功能 Y', name: 'coder' },
    { agent: lead, signal: new AbortController().signal },
  )
  const worker = host.agentsMap.get(spawned.sessionId)

  const team = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=lead-root',
  })
  assert.equal(team.status, 200)
  assert.equal(team.body.ok, true)
  assert.equal(team.body.lead.name, 'lead')
  assert.equal(team.body.lead.isLead, true)
  assert.equal(team.body.workers.length, 1)
  assert.equal(team.body.workers[0].id, worker.id)
  assert.equal(team.body.workers[0].roleId, 'developer')
  assert.equal(team.body.workers[0].name, 'coder')
  assert.equal(team.body.workers[0].task, '实现功能 Y')
  assert.equal(typeof team.body.workers[0].updatedAt, 'string')
  assert.equal(team.body.workers[0].canAssign, true)
  assert.ok(team.body.roles.some(role => role.id === 'reviewer'))
  assert.ok(team.body.models.length > 0)

  const childView = await host.request({
    path: '/plugin-api/project-agents/team',
    query: `?sessionId=${encodeURIComponent(worker.id)}`,
  })
  assert.equal(childView.status, 200)
  assert.equal(childView.body.rootSessionId, 'lead-root')
  assert.equal(childView.body.isLeadView, false)
  assert.equal(childView.body.workers[0].id, worker.id)

  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  const researcher = detail.body.roles.find(role => role.id === 'researcher')
  const savedResearcher = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...researcher,
        instructions: '带默认模型的调研角色。',
        model: { provider: 'deepseek-account', model: 'deepseek-chat' },
      },
    },
  })
  assert.equal(savedResearcher.status, 200)

  const assigned = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/assign',
    body: { sessionId: worker.id, roleId: 'researcher' },
  })
  assert.equal(assigned.status, 200)
  assert.equal(assigned.body.role.id, 'researcher')
  assert.equal(assigned.body.modelChanged, true)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /调研分析/)
  assert.ok(host.visibleTools(worker).includes('web_search'))
  assert.ok(!host.visibleTools(worker).includes('write'))
  assert.equal(worker.currentModel.model, 'deepseek-chat')

  const changedModel = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/model',
    body: { sessionId: worker.id, provider: 'deepseek-account', model: 'deepseek-reasoner' },
  })
  assert.equal(changedModel.status, 200)
  assert.equal(changedModel.body.selected.model, 'deepseek-reasoner')
  assert.equal(worker.currentModel.model, 'deepseek-reasoner')
  const state = await host.readState()
  assert.equal(state.assignments[worker.id].model.model, 'deepseek-reasoner')

  const standard = host.addAgent({ id: 'standard-2', kind: 'other', preset: 'standard', name: 'standard' })
  await host.fire('agent/created', { agent: standard, source: 'startup' })
  const noTeam = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=standard-2',
  })
  assert.equal(noTeam.status, 200)
  assert.equal(noTeam.body.notProject, true)
})

test('current-team history lists every task title for each agent', async (t) => {
  const { host, lead } = await createHarness(t)
  const spawn = host.registeredTools.get('project_spawn_agent')
  const engine = await spawn.execute(
    {
      role: 'developer',
      task: '实现数独引擎与测试。',
      name: 'engine-dev',
      description: '实现数独引擎与单元测试',
    },
    { agent: lead, signal: new AbortController().signal },
  )
  const reviewer = await spawn.execute(
    {
      role: 'reviewer',
      task: '独立审查代码与质量。',
      name: 'reviewer',
      description: '独立审查与质量验证',
    },
    { agent: lead, signal: new AbortController().signal },
  )
  const message = (text, sender = lead.id, kind = 'agent-message') => ({
    type: 'user/message',
    data: {
      role: 'user',
      content: [
        { type: 'text', text: 'Agent lead sent a message: ' },
        { type: 'text', text },
      ],
      source: { kind, form: 'relay', senderSessionId: sender },
    },
  })
  host.coldSessions.set(engine.sessionId, {
    session: { id: engine.sessionId },
    events: [
      message('你是 engine-dev，负责实现数独引擎与测试。'),
      message('补充一个测试接口（不改变已有契约）：请暴露 get_cell_center。'),
      message('进度确认：目前还没有看到文件。请优先完成首版。'),
      message('第二轮任务（供 lead 与用户观察行为）。身份：请继续。'),
      message('other agent message', 'another-agent'),
      message('runtime context', lead.id, 'runtime-context'),
    ],
  })
  host.coldSessions.set(reviewer.sessionId, {
    session: { id: reviewer.sessionId },
    events: [
      message('你是 reviewer，负责独立审查。'),
      message('同步进展：ui-dev 已修复界面问题，请以最新文件为准继续审查。'),
    ],
  })

  const team = await host.request({
    path: '/plugin-api/project-agents/team',
    query: '?sessionId=lead-root',
  })
  assert.equal(team.status, 200)
  const byName = Object.fromEntries(team.body.workers.map(worker => [worker.name, worker]))
  assert.deepEqual(byName['engine-dev'].tasks, [
    '实现数独引擎与单元测试',
    '补充一个测试接口（不改变已有契约）',
    '进度确认',
    '第二轮任务（供 lead 与用户观察行为）',
  ])
  assert.deepEqual(byName.reviewer.tasks, [
    '独立审查与质量验证',
    '同步进展',
  ])
  assert.deepEqual(team.body.lead.tasks, [
    '实现数独引擎与单元测试',
    '补充一个测试接口（不改变已有契约）',
    '进度确认',
    '第二轮任务（供 lead 与用户观察行为）',
    '独立审查与质量验证',
    '同步进展',
  ])
  for (const name of ['engine-dev', 'reviewer']) {
    assert.equal(byName[name].parentSessionId, lead.id)
    assert.equal(byName[name].mode, 'continuable')
  }
})

test('role skill indices reference the central library, and global edits update Workers', async (t) => {
  const skill = {
    name: 'ui-check',
    description: 'Verify the interface when UI files change.',
    instructions: 'Open scripts/ui.gd and run the project UI check before reporting.',
  }
  const { host, lead, centralSkillsFile } = await createHarness(t, { centralSkills: [skill] })
  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  const developer = detail.body.roles.find(role => role.id === 'developer')
  assert.deepEqual(developer.skills, [])
  assert.deepEqual(detail.body.skillLibrary, [skill])
  const saved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: { ...developer, skills: ['ui-check'] } },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.role.skills, ['ui-check'])

  const withoutSkills = { ...saved.body.role }
  delete withoutSkills.skills
  const preserved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: withoutSkills },
  })
  assert.equal(preserved.status, 200)
  assert.deepEqual(preserved.body.role.skills, ['ui-check'], 'an update that omits skills keeps the existing references')

  const invalid = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...developer,
        skills: ['Not A Valid Name'],
      },
    },
  })
  assert.equal(invalid.status, 400)
  assert.match(invalid.body.error.message, /kebab-case/)

  const unknown = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: { ...developer, skills: ['not-in-library'] } },
  })
  assert.equal(unknown.status, 400)
  assert.match(unknown.body.error.message, /未知的 Skill/)

  const spawn = host.registeredTools.get('project_spawn_agent')
  const spawned = await spawn.execute({
    role: 'developer',
    task: 'Verify the interface.',
    name: 'ui-worker',
    description: 'UI verification',
  }, { agent: lead, signal: new AbortController().signal })
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.deepEqual([...worker.skillRegistry.keys()], ['ui-check'])
  assert.equal(worker.skillRegistry.get('ui-check').content, skill.instructions)
  assert.equal(worker.skillRegistry.get('ui-check').source, 'project-agents')
  const secondSpawn = await spawn.execute({
    role: 'developer',
    task: 'Verify the interface again.',
    name: 'ui-worker-2',
    description: 'Second UI verification',
  }, { agent: lead, signal: new AbortController().signal })
  const secondWorker = host.agentsMap.get(secondSpawn.sessionId)

  const edited = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: {
      name: 'ui-check',
      description: 'Updated guidance.',
      instructions: 'Updated steps.',
    },
  })
  assert.equal(edited.status, 200)
  assert.equal(edited.body.skills.find(item => item.name === 'ui-check').description, 'Updated guidance.')
  assert.equal(worker.skillRegistry.size, 1)
  assert.equal(worker.skillRegistry.get('ui-check').description, 'Updated guidance.')
  assert.equal(worker.skillRegistry.get('ui-check').content, 'Updated steps.')
  assert.equal(secondWorker.skillRegistry.get('ui-check').content, 'Updated steps.')
  const stateAfterEdit = await host.readState()
  assert.deepEqual(
    stateAfterEdit.roles.find(role => role.id === 'developer').skills,
    ['ui-check'],
    'the project file stores only skill names',
  )
  const central = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.equal(central.skills.find(item => item.name === 'ui-check').instructions, 'Updated steps.')
  const detailAfterEdit = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.equal(
    detailAfterEdit.body.skillLibrary.find(item => item.name === 'ui-check').description,
    'Updated guidance.',
  )

  const badEdit = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: { name: 'ui-check', description: '', instructions: 'x' },
  })
  assert.equal(badEdit.status, 400)
  const missingSkill = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: { name: 'not-in-library', description: 'x', instructions: 'y' },
  })
  assert.equal(missingSkill.status, 404)

  const disabledTool = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...preserved.body.role,
        allowedTools: preserved.body.role.allowedTools.filter(name => name !== 'skill'),
      },
    },
  })
  assert.equal(disabledTool.status, 200)
  assert.equal(worker.skillRegistry.size, 0, 'role skills are not registered when the skill tool is withheld')
  assert.equal(secondWorker.skillRegistry.size, 0)

  const enabledTool = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...disabledTool.body.role,
        allowedTools: [...disabledTool.body.role.allowedTools, 'skill'],
      },
    },
  })
  assert.equal(enabledTool.status, 200)
  assert.equal(worker.skillRegistry.size, 1)
  assert.equal(worker.skillRegistry.get('ui-check').content, 'Updated steps.')
  assert.equal(secondWorker.skillRegistry.size, 1)

  const cleared = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: { ...enabledTool.body.role, skills: [] },
    },
  })
  assert.equal(cleared.status, 200)
  assert.equal(worker.skillRegistry.size, 0)
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /project_propose_skill/)
})

test('the global skill library API reports usage, creates skills, and deletes across projects', async (t) => {
  const skill = {
    name: 'ui-check',
    description: 'Original UI check.',
    instructions: 'Original UI steps.',
  }
  const { host, lead, projectPath } = await createHarness(t, {
    centralSkills: [skill],
  })
  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  const developer = detail.body.roles.find(role => role.id === 'developer')
  const saved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...developer,
        skills: ['ui-check'],
        allowedTools: [...new Set([...(developer.allowedTools || []), 'skill'])],
      },
    },
  })
  assert.equal(saved.status, 200)
  const spawned = await host.registeredTools.get('project_spawn_agent').execute({
    role: 'developer',
    task: 'Verify the UI check.',
    name: 'global-skill-worker',
    description: 'Global skill worker',
  }, { agent: lead, signal: new AbortController().signal })
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.ok(worker.skillRegistry.has('ui-check'))

  const secondPath = join(projectPath, 'second-project')
  await fs.mkdir(join(secondPath, '.dsh'), { recursive: true })
  await fs.writeFile(join(secondPath, '.dsh', 'project-agents.json'), `${JSON.stringify({
    roles: [
      {
        id: 'general',
        name: 'Second general',
        instructions: 'Second project general role.',
        allTools: false,
        allowedTools: ['read', 'skill'],
        skills: ['ui-check'],
      },
      {
        id: 'reviewer',
        name: 'Second reviewer',
        instructions: 'Second project reviewer role.',
        allTools: true,
        skills: [],
      },
    ],
    assignments: {},
    skillProposals: [
      {
        id: 'second-update',
        rootSessionId: 'second-root',
        roleId: 'general',
        kind: 'update',
        name: 'ui-check',
        description: 'Second project update.',
        instructions: 'Second project updated steps.',
        baseDescription: 'Old description.',
        baseInstructions: 'Old steps.',
        sourceSessionId: 'second-worker',
        sourceName: 'second-worker',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'second-create',
        rootSessionId: 'second-root',
        roleId: 'reviewer',
        kind: 'create',
        name: 'future-skill',
        description: 'Future skill.',
        instructions: 'Future steps.',
        sourceSessionId: 'second-worker',
        sourceName: 'second-worker',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  }, null, 2)}\n`, 'utf8')
  const secondWorkspace = { id: 'w2', title: 'Second project', defaultEnvironmentId: 'env-w2' }
  host.workspaceEnvironments.set('env-w2', secondPath)
  host.workspaceRegistry.list = () => [host.workspace, secondWorkspace]
  host.workspaceRegistry.resolveByPath = async path => (
    [host.workspace, secondWorkspace].find(item => (
      samePath(host.workspaceEnvironments.get(item.defaultEnvironmentId), path)
    ))
  )

  const library = await host.request({ path: '/plugin-api/project-agents/skill-library' })
  assert.equal(library.status, 200)
  assert.equal(library.body.incomplete, false)
  const listed = library.body.skills.find(item => item.name === 'ui-check')
  assert.ok(listed)
  assert.equal(listed.instructions, skill.instructions)
  assert.equal(listed.usedBy.length, 2)
  assert.ok(listed.usedBy.some(item => item.projectId === 'ws:w1' && item.roleId === 'developer'))
  assert.ok(listed.usedBy.some(item => item.projectId === 'ws:w2' && item.roleId === 'general'))
  assert.equal(listed.modificationProposals.length, 1)
  assert.ok(listed.modificationProposals.some(item => (
    item.projectId === 'ws:w2' && item.proposalId === 'second-update' && item.roleId === 'general'
  )))

  const newSkill = {
    name: 'release-notes',
    description: 'Write release notes.',
    instructions: 'Collect merged changes and write concise release notes.',
  }
  const created = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skill-library',
    body: newSkill,
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.skill.name, 'release-notes')
  assert.ok(created.body.skills.some(item => item.name === 'release-notes'))
  const duplicate = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skill-library',
    body: newSkill,
  })
  assert.equal(duplicate.status, 409)
  const invalid = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skill-library',
    body: { name: 'Bad Name', description: 'x', instructions: 'y' },
  })
  assert.equal(invalid.status, 400)

  await host.registeredTools.get('project_propose_skill_update').execute({
    name: 'ui-check',
    description: 'Main project update.',
    instructions: 'Main project updated steps.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(
    (await host.readState()).skillProposals.filter(proposal => proposal.kind === 'update').length,
    1,
  )

  const deleted = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/skill-library',
    query: '?name=ui-check',
  })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.removedName, 'ui-check')
  assert.equal(deleted.body.removedFromProjects, 2)
  assert.equal(deleted.body.removedFromRoles, 2)
  assert.equal(deleted.body.removedModificationProposals, 2)
  assert.equal(deleted.body.skills.some(item => item.name === 'ui-check'), false)
  assert.equal(worker.skillRegistry.size, 0)
  const mainState = await host.readState()
  assert.deepEqual(mainState.roles.find(role => role.id === 'developer').skills, [])
  assert.equal(mainState.skillProposals.length, 0)
  const secondState = JSON.parse(await fs.readFile(
    join(secondPath, '.dsh', 'project-agents.json'),
    'utf8',
  ))
  assert.deepEqual(secondState.roles.find(role => role.id === 'general').skills, [])
  assert.equal(
    secondState.skillProposals.some(proposal => proposal.kind === 'update' && proposal.name === 'ui-check'),
    false,
  )
  assert.ok(
    secondState.skillProposals.some(proposal => proposal.kind === 'create' && proposal.name === 'future-skill'),
    'pending new-skill proposals survive a global skill deletion',
  )
  const afterDelete = await host.request({ path: '/plugin-api/project-agents/skill-library' })
  assert.equal(afterDelete.body.skills.some(item => item.name === 'ui-check'), false)
  assert.ok(afterDelete.body.skills.some(item => item.name === 'release-notes'))
  const missing = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/skill-library',
    query: '?name=ui-check',
  })
  assert.equal(missing.status, 404)
})

test('Workers propose skills, and the lead resolves them with unique names only after approval', async (t) => {
  const { host, lead, centralSkillsFile } = await createHarness(t)
  const spawn = host.registeredTools.get('project_spawn_agent')
  const spawned = await spawn.execute({
    role: 'developer',
    task: 'Write the notes workflow.',
    name: 'notes-worker',
    description: 'Notes workflow',
  }, { agent: lead, signal: new AbortController().signal })
  const worker = host.agentsMap.get(spawned.sessionId)
  const propose = host.registeredTools.get('project_propose_skill')
  const list = host.registeredTools.get('project_list_skill_proposals')
  const resolve = host.registeredTools.get('project_resolve_skill_proposal')
  assert.ok(propose && list && resolve)
  assert.equal(host.sentMessages.length, 0)

  const first = await propose.execute({
    name: 'notes-workflow',
    description: 'Use the project notes workflow.',
    instructions: 'Open the notes panel, add a note, and verify it stays inside the grid.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(first.pending, true)
  assert.equal(first.reported, true)
  assert.equal(first.created, true)
  assert.equal(first.updated, false)
  assert.equal(first.existsGlobally, false)
  assert.equal(first.roleId, 'developer')
  let state = await host.readState()
  assert.equal(state.skillProposals.length, 1)
  assert.equal(state.skillProposals[0].rootSessionId, lead.id)
  assert.equal(state.skillProposals[0].roleId, 'developer')
  assert.equal(state.roles.find(role => role.id === 'developer').skills.length, 0)
  assert.equal(worker.skillRegistry.has('notes-workflow'), false)
  assert.equal(host.sentMessages.length, 1)
  assert.equal(host.sentMessages[0].from, worker.id)
  assert.equal(host.sentMessages[0].to, lead.id)
  assert.ok(host.sentMessages[0].signal)
  const report = host.sentMessages[0].content.map(block => block.text).join('')
  assert.match(report, /待审批 Skill 提议/)
  assert.match(report, /notes-workflow/)
  assert.match(report, /project_list_skill_proposals/)

  const listed = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  assert.equal(listed.proposals.length, 1)
  assert.equal(listed.proposals[0].name, 'notes-workflow')
  assert.equal(listed.proposals[0].existsGlobally, false)
  assert.equal(listed.proposals[0].duplicatePending, false)
  assert.deepEqual(listed.globalSkills, [])
  assert.match(listed.proposals[0].instructions, /notes panel/)
  await assert.rejects(
    () => list.execute({}, { agent: worker, signal: new AbortController().signal }),
    /only available to a Project lead/,
  )

  const otherLead = host.addAgent({ id: 'other-lead', kind: 'lead', preset: 'project', name: 'other-lead' })
  await host.fire('agent/created', { agent: otherLead, source: 'startup' })
  const otherList = await list.execute({}, { agent: otherLead, signal: new AbortController().signal })
  assert.equal(otherList.proposals.length, 0, 'pending proposals are scoped to their root team')
  await assert.rejects(
    () => resolve.execute(
      { id: first.id, decision: 'approve' },
      { agent: otherLead, signal: new AbortController().signal },
    ),
    /not.*current lead|不存在/,
  )

  const rejected = await resolve.execute({
    id: first.id,
    decision: 'reject',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(rejected.decision, 'reject')
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.equal(state.roles.find(role => role.id === 'developer').skills.length, 0)

  const second = await propose.execute({
    name: 'notes-workflow',
    description: 'Use the project notes workflow.',
    instructions: 'Open the notes panel, add a note, and verify it stays inside the grid.',
  }, { agent: worker, signal: new AbortController().signal })
  const approved = await resolve.execute({
    id: second.id,
    decision: 'approve',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(approved.decision, 'approve')
  assert.equal(approved.name, 'notes-workflow')
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.deepEqual(state.roles.find(role => role.id === 'developer').skills, ['notes-workflow'])
  assert.equal(
    worker.skillRegistry.get('notes-workflow').content,
    'Open the notes panel, add a note, and verify it stays inside the grid.',
  )
  assert.match(host.sectionText(lead, 'project:role-catalog'), /Skills: notes-workflow/)

  const replacement = await propose.execute({
    name: 'notes-workflow',
    description: 'Use the project notes workflow.',
    instructions: 'Open the notes panel and use the pen tool to add the note.',
  }, { agent: worker, signal: new AbortController().signal })
  const conflictList = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  assert.equal(conflictList.proposals.length, 1)
  assert.equal(conflictList.proposals[0].existsGlobally, true)
  assert.equal(conflictList.proposals[0].duplicatePending, false)
  assert.ok(conflictList.globalSkills.some(item => item.name === 'notes-workflow'))
  await assert.rejects(
    () => resolve.execute(
      { id: replacement.id, decision: 'approve' },
      { agent: lead, signal: new AbortController().signal },
    ),
    /已存在/,
  )
  state = await host.readState()
  assert.equal(state.skillProposals.length, 1)
  assert.deepEqual(state.roles.find(role => role.id === 'developer').skills, ['notes-workflow'])
  assert.equal(
    worker.skillRegistry.get('notes-workflow').content,
    'Open the notes panel, add a note, and verify it stays inside the grid.',
  )
  const renamed = await resolve.execute({
    id: replacement.id,
    decision: 'approve',
    name: 'notes-workflow-v2',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(renamed.name, 'notes-workflow-v2')
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.deepEqual(
    state.roles.find(role => role.id === 'developer').skills,
    ['notes-workflow', 'notes-workflow-v2'],
  )
  assert.equal(
    worker.skillRegistry.get('notes-workflow').content,
    'Open the notes panel, add a note, and verify it stays inside the grid.',
  )
  assert.equal(
    worker.skillRegistry.get('notes-workflow-v2').content,
    'Open the notes panel and use the pen tool to add the note.',
  )
  assert.match(host.sectionText(lead, 'project:role-catalog'), /Skills: notes-workflow, notes-workflow-v2/)

  const secondSpawn = await spawn.execute({
    role: 'developer',
    task: 'Try a second notes workflow.',
    name: 'notes-worker-2',
    description: 'Second notes workflow',
  }, { agent: lead, signal: new AbortController().signal })
  const secondWorker = host.agentsMap.get(secondSpawn.sessionId)
  const variantA = await propose.execute({
    name: 'notes-variants',
    description: 'First workflow variant.',
    instructions: 'Variant A steps.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(variantA.created, true)
  const variantRevision = await propose.execute({
    name: 'notes-variants',
    description: 'First workflow variant.',
    instructions: 'Variant A revised steps.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(variantRevision.created, false)
  assert.equal(variantRevision.updated, true)
  assert.equal(variantRevision.reported, true)
  const variantB = await propose.execute({
    name: 'notes-variants',
    description: 'Second workflow variant.',
    instructions: 'Variant B steps.',
  }, { agent: secondWorker, signal: new AbortController().signal })
  assert.equal(variantB.created, true)
  state = await host.readState()
  assert.equal(state.skillProposals.filter(proposal => proposal.name === 'notes-variants').length, 2)
  const variantsList = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  assert.equal(variantsList.proposals.length, 2)
  assert.ok(variantsList.proposals.every(proposal => proposal.duplicatePending))
  assert.ok(variantsList.globalSkills.some(item => item.name === 'notes-workflow-v2'))
  assert.ok(!variantsList.globalSkills.some(item => item.name === 'notes-variants'))
  const chosen = await resolve.execute({
    id: variantB.id,
    decision: 'approve',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(chosen.decision, 'approve')
  assert.equal(chosen.name, 'notes-variants')
  state = await host.readState()
  assert.equal(state.skillProposals.length, 1, 'approving one variant keeps the other pending')
  assert.deepEqual(
    state.roles.find(role => role.id === 'developer').skills,
    ['notes-workflow', 'notes-workflow-v2', 'notes-variants'],
  )
  assert.equal(worker.skillRegistry.get('notes-variants').content, 'Variant B steps.')
  assert.equal(secondWorker.skillRegistry.get('notes-variants').content, 'Variant B steps.')
  const afterChosen = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  assert.equal(afterChosen.proposals.length, 1)
  assert.equal(afterChosen.proposals[0].name, 'notes-variants')
  assert.equal(afterChosen.proposals[0].existsGlobally, true)
  assert.equal(afterChosen.proposals[0].duplicatePending, false)
  await assert.rejects(
    () => resolve.execute(
      { id: variantA.id, decision: 'approve' },
      { agent: lead, signal: new AbortController().signal },
    ),
    /已存在/,
  )
  const variantRenamed = await resolve.execute({
    id: variantA.id,
    decision: 'approve',
    name: 'notes-variants-alt',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(variantRenamed.name, 'notes-variants-alt')
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.deepEqual(
    state.roles.find(role => role.id === 'developer').skills,
    ['notes-workflow', 'notes-workflow-v2', 'notes-variants', 'notes-variants-alt'],
  )
  assert.equal(worker.skillRegistry.get('notes-variants-alt').content, 'Variant A revised steps.')
  assert.equal(secondWorker.skillRegistry.get('notes-variants-alt').content, 'Variant A revised steps.')

  const beforeDelete = await propose.execute({
    name: 'delete-target',
    description: 'A skill for a role that will be removed.',
    instructions: 'This proposal should disappear with its role.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(beforeDelete.pending, true)
  assert.equal((await host.readState()).skillProposals.length, 1)
  const deleted = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/roles',
    query: '?projectId=ws%3Aw1&roleId=developer',
  })
  assert.equal(deleted.status, 200)
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.equal(state.roles.some(role => role.id === 'developer'), false)
  assert.equal(state.assignments[worker.id].roleId, 'general')
  assert.equal(state.assignments[secondWorker.id].roleId, 'general')
  assert.equal(worker.skillRegistry.size, 0)
  assert.equal(secondWorker.skillRegistry.size, 0)
  const centralAfterDelete = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  for (const name of ['notes-workflow', 'notes-workflow-v2', 'notes-variants', 'notes-variants-alt']) {
    assert.ok(centralAfterDelete.skills.some(item => item.name === name), `${name} stays in the global library`)
  }
  assert.equal(centralAfterDelete.skills.some(item => item.name === 'delete-target'), false)
})

test('Workers propose Skill updates, and the lead applies them only after approval', async (t) => {
  const original = {
    name: 'ui-check',
    description: 'Original UI check.',
    instructions: 'Original UI steps.',
  }
  const { host, lead, centralSkillsFile } = await createHarness(t, {
    centralSkills: [original],
  })
  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  const developer = detail.body.roles.find(role => role.id === 'developer')
  const saved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        ...developer,
        skills: ['ui-check'],
        allowedTools: [...new Set([...(developer.allowedTools || []), 'skill'])],
      },
    },
  })
  assert.equal(saved.status, 200)
  const spawn = host.registeredTools.get('project_spawn_agent')
  const firstSpawn = await spawn.execute({
    role: 'developer',
    task: 'Improve the UI check skill.',
    name: 'ui-updater',
    description: 'UI updater',
  }, { agent: lead, signal: new AbortController().signal })
  const worker = host.agentsMap.get(firstSpawn.sessionId)
  const secondSpawn = await spawn.execute({
    role: 'developer',
    task: 'Verify the UI check skill.',
    name: 'ui-updater-2',
    description: 'Second UI updater',
  }, { agent: lead, signal: new AbortController().signal })
  const secondWorker = host.agentsMap.get(secondSpawn.sessionId)
  assert.equal(worker.skillRegistry.get('ui-check').content, original.instructions)
  assert.equal(secondWorker.skillRegistry.get('ui-check').content, original.instructions)

  const update = host.registeredTools.get('project_propose_skill_update')
  const list = host.registeredTools.get('project_list_skill_proposals')
  const resolve = host.registeredTools.get('project_resolve_skill_proposal')
  assert.ok(update && list && resolve)

  const first = await update.execute({
    name: 'ui-check',
    description: 'Updated UI check.',
    instructions: 'Updated UI steps.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(first.kind, 'update')
  assert.equal(first.created, true)
  assert.equal(first.reported, true)
  assert.equal(first.existsGlobally, true)
  let state = await host.readState()
  assert.equal(state.skillProposals.length, 1)
  assert.equal(state.skillProposals[0].kind, 'update')
  assert.equal(state.skillProposals[0].roleId, 'developer')
  assert.equal(state.skillProposals[0].baseDescription, original.description)
  assert.equal(state.skillProposals[0].baseInstructions, original.instructions)
  assert.deepEqual(state.roles.find(role => role.id === 'developer').skills, ['ui-check'])
  assert.equal(worker.skillRegistry.get('ui-check').content, original.instructions)
  assert.equal(secondWorker.skillRegistry.get('ui-check').content, original.instructions)
  const centralBefore = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.equal(centralBefore.skills.find(item => item.name === 'ui-check').instructions, original.instructions)
  assert.equal(host.sentMessages.length, 1)
  const report = host.sentMessages[0].content.map(block => block.text).join('')
  assert.match(report, /待审批 Skill 修改提议/)
  assert.match(report, /ui-check/)
  assert.match(report, /project_list_skill_proposals/)

  const listed = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  let pending = listed.proposals.find(proposal => proposal.id === first.id)
  assert.ok(pending)
  assert.equal(pending.kind, 'update')
  assert.equal(pending.name, 'ui-check')
  assert.equal(pending.existsGlobally, true)
  assert.equal(pending.targetChanged, false)
  assert.equal(pending.alreadyApplied, false)
  assert.equal(pending.duplicatePending, false)
  assert.equal(pending.currentDescription, original.description)
  assert.equal(pending.currentInstructions, original.instructions)
  assert.equal(pending.description, 'Updated UI check.')
  assert.equal(pending.instructions, 'Updated UI steps.')

  await assert.rejects(
    () => resolve.execute(
      { id: first.id, decision: 'approve', name: 'ui-check-renamed' },
      { agent: lead, signal: new AbortController().signal },
    ),
    /不能改名/,
  )
  assert.equal((await host.readState()).skillProposals.length, 1)

  const approved = await resolve.execute({
    id: first.id,
    decision: 'approve',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(approved.kind, 'update')
  assert.equal(approved.name, 'ui-check')
  assert.equal(approved.changed, true)
  state = await host.readState()
  assert.equal(state.skillProposals.length, 0)
  assert.deepEqual(state.roles.find(role => role.id === 'developer').skills, ['ui-check'])
  const centralAfterApproval = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.equal(
    centralAfterApproval.skills.find(item => item.name === 'ui-check').instructions,
    'Updated UI steps.',
  )
  assert.equal(worker.skillRegistry.get('ui-check').content, 'Updated UI steps.')
  assert.equal(secondWorker.skillRegistry.get('ui-check').content, 'Updated UI steps.')

  const staleProposal = await update.execute({
    name: 'ui-check',
    description: 'Stale proposal description.',
    instructions: 'Stale proposal steps.',
  }, { agent: worker, signal: new AbortController().signal })
  const userEdit = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: {
      name: 'ui-check',
      description: 'User edited description.',
      instructions: 'User edited steps.',
    },
  })
  assert.equal(userEdit.status, 200)
  const afterUserEdit = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  pending = afterUserEdit.proposals.find(proposal => proposal.id === staleProposal.id)
  assert.ok(pending)
  assert.equal(pending.kind, 'update')
  assert.equal(pending.targetChanged, true)
  assert.equal(pending.alreadyApplied, false)
  assert.equal(pending.currentInstructions, 'User edited steps.')
  await assert.rejects(
    () => resolve.execute(
      { id: staleProposal.id, decision: 'approve' },
      { agent: lead, signal: new AbortController().signal },
    ),
    /已改变/,
  )
  state = await host.readState()
  assert.equal(state.skillProposals.length, 1)
  assert.equal(
    JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
      .skills.find(item => item.name === 'ui-check').instructions,
    'User edited steps.',
  )
  const rejected = await resolve.execute({
    id: staleProposal.id,
    decision: 'reject',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(rejected.kind, 'update')
  assert.equal(rejected.changed, false)
  assert.equal((await host.readState()).skillProposals.length, 0)

  const alreadyProposal = await update.execute({
    name: 'ui-check',
    description: 'Already applied description.',
    instructions: 'Already applied steps.',
  }, { agent: worker, signal: new AbortController().signal })
  const alreadyAppliedEdit = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: {
      name: 'ui-check',
      description: 'Already applied description.',
      instructions: 'Already applied steps.',
    },
  })
  assert.equal(alreadyAppliedEdit.status, 200)
  const afterAlreadyApplied = await list.execute({}, { agent: lead, signal: new AbortController().signal })
  pending = afterAlreadyApplied.proposals.find(proposal => proposal.id === alreadyProposal.id)
  assert.ok(pending)
  assert.equal(pending.targetChanged, false)
  assert.equal(pending.alreadyApplied, true)
  const closed = await resolve.execute({
    id: alreadyProposal.id,
    decision: 'approve',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(closed.kind, 'update')
  assert.equal(closed.changed, false)
  assert.equal((await host.readState()).skillProposals.length, 0)

  const generalSpawn = await spawn.execute({
    role: 'general',
    task: 'Check role scoping.',
    name: 'general-worker',
    description: 'General worker',
  }, { agent: lead, signal: new AbortController().signal })
  const generalWorker = host.agentsMap.get(generalSpawn.sessionId)
  await assert.rejects(
    () => update.execute({
      name: 'ui-check',
      description: 'Not in my role.',
      instructions: 'Should not be accepted.',
    }, { agent: generalWorker, signal: new AbortController().signal }),
    /只能修改当前角色引用的 Skill/,
  )
  await assert.rejects(
    () => update.execute({
      name: 'missing-skill',
      description: 'Missing target.',
      instructions: 'Should not be accepted.',
    }, { agent: worker, signal: new AbortController().signal }),
    /不存在/,
  )
})

test('legacy inline role skills migrate into the plugin-wide library', async (t) => {
  const { host, lead, projectPath, centralSkillsFile } = await createHarness(t)
  const legacySkill = {
    name: 'local-comfyui-image-generation',
    description: 'Generate local images with ComfyUI.',
    instructions: 'Load the ComfyUI skill and use the local workflow before reporting.',
  }
  await fs.mkdir(join(projectPath, '.dsh'), { recursive: true })
  await fs.writeFile(join(projectPath, '.dsh', 'project-agents.json'), `${JSON.stringify({
    roles: [
      {
        id: 'designer',
        name: 'Designer',
        description: 'Visual design.',
        instructions: 'Generate and inspect images.',
        allTools: false,
        allowedTools: ['read', 'skill'],
        skills: [legacySkill],
      },
    ],
    assignments: {},
    skillProposals: [],
  }, null, 2)}\n`, 'utf8')

  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.equal(detail.status, 200)
  assert.deepEqual(detail.body.roles.find(role => role.id === 'designer').skills, [legacySkill.name])
  assert.deepEqual(detail.body.skillLibrary, [legacySkill])
  const state = await host.readState()
  assert.deepEqual(
    state.roles.find(role => role.id === 'designer').skills,
    [legacySkill.name],
    'the migrated project file stores a skill name, not inline content',
  )
  const central = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.deepEqual(central.skills, [legacySkill])
  assert.match(host.sectionText(lead, 'project:role-catalog'), /Skills: local-comfyui-image-generation/)
})

test('legacy skills with a global name conflict are migrated under a unique name', async (t) => {
  const centralSkill = {
    name: 'shared-skill',
    description: 'Central version.',
    instructions: 'Central steps.',
  }
  const legacySkill = {
    name: 'shared-skill',
    description: 'Legacy version.',
    instructions: 'Legacy steps.',
  }
  const { host, projectPath, centralSkillsFile } = await createHarness(t, {
    centralSkills: [centralSkill],
  })
  await fs.mkdir(join(projectPath, '.dsh'), { recursive: true })
  await fs.writeFile(join(projectPath, '.dsh', 'project-agents.json'), `${JSON.stringify({
    roles: [{
      id: 'designer',
      name: 'Designer',
      instructions: 'Use shared methods.',
      allTools: true,
      skills: [legacySkill],
    }],
    assignments: {},
    skillProposals: [],
  }, null, 2)}\n`, 'utf8')

  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.equal(detail.status, 200)
  assert.deepEqual(
    detail.body.roles.find(role => role.id === 'designer').skills,
    ['shared-skill-2'],
    'the legacy inline content gets a unique reference instead of overwriting the global skill',
  )
  const central = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.deepEqual(central.skills, [centralSkill, { ...legacySkill, name: 'shared-skill-2' }])
  const repeated = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.deepEqual(
    repeated.body.roles.find(role => role.id === 'designer').skills,
    ['shared-skill-2'],
  )
  const centralAgain = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.deepEqual(centralAgain.skills, [centralSkill, { ...legacySkill, name: 'shared-skill-2' }])
})

test('deleting a role moves assigned workers to the first remaining role', async (t) => {
  const { host, lead } = await createHarness(t)
  const spawned = await host.registeredTools.get('project_spawn_agent').execute(
    { role: 'developer', task: '实现功能 Z' },
    { agent: lead, signal: new AbortController().signal },
  )
  const worker = host.agentsMap.get(spawned.sessionId)
  const deleted = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/roles',
    query: '?projectId=ws%3Aw1&roleId=developer',
  })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.removedRoleId, 'developer')
  assert.equal(deleted.body.reassigned, 1)
  assert.equal(deleted.body.fallbackRoleId, 'general')

  const state = await host.readState()
  assert.equal(state.assignments[worker.id].roleId, 'general')
  assert.match(host.sectionText(worker, 'deployment:persona-prefix'), /通用执行/)
  assert.ok(host.visibleTools(worker).includes('write'))
  assert.ok(!host.visibleTools(worker).includes('project_spawn_agent'))
})

test('main Agent skills are configured for the lead and inherited by Workers', async (t) => {
  const mainSkill = {
    name: 'shared-check',
    description: 'Shared main-agent check.',
    instructions: 'Use the shared check v1.',
  }
  const roleSkill = {
    name: 'role-check',
    description: 'Role-specific check.',
    instructions: 'Use the role check.',
  }
  const { host, lead } = await createHarness(t, {
    centralSkills: [mainSkill, roleSkill],
  })
  const detail = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.equal(detail.status, 200)
  assert.deepEqual(detail.body.leadSkills, [])

  const developer = detail.body.roles.find(role => role.id === 'developer')
  const saved = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: { projectId: 'ws:w1', role: { ...developer, skills: ['role-check'] } },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.role.skills, ['role-check'])
  const noSkillRole = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/roles',
    body: {
      projectId: 'ws:w1',
      role: {
        name: '只读无技能角色',
        description: 'No skill tool.',
        instructions: '读取文件并报告。',
        allTools: false,
        allowedTools: ['read'],
        skills: ['role-check'],
      },
    },
  })
  assert.equal(noSkillRole.status, 200)
  const noSkillRoleId = noSkillRole.body.role.id

  const configured = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/lead-skills',
    body: { projectId: 'ws:w1', leadSkills: ['shared-check'] },
  })
  assert.equal(configured.status, 200)
  assert.deepEqual(configured.body.leadSkills, ['shared-check'])
  assert.deepEqual([...lead.skillRegistry.keys()], ['shared-check'])
  const detailAgain = await host.request({
    path: '/plugin-api/project-agents/state',
    query: '?projectId=ws%3Aw1',
  })
  assert.deepEqual(detailAgain.body.leadSkills, ['shared-check'])
  const library = await host.request({
    path: '/plugin-api/project-agents/skill-library',
  })
  assert.equal(library.status, 200)
  const listedShared = library.body.skills.find(skill => skill.name === 'shared-check')
  assert.deepEqual(listedShared.leadUsedBy, [{ projectId: 'ws:w1', projectTitle: 'Test project' }])

  const unknown = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/lead-skills',
    body: { projectId: 'ws:w1', leadSkills: ['missing-skill'] },
  })
  assert.equal(unknown.status, 400)
  const duplicate = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/lead-skills',
    body: { projectId: 'ws:w1', leadSkills: ['shared-check', 'shared-check'] },
  })
  assert.equal(duplicate.status, 400)

  const spawned = await host.registeredTools.get('project_spawn_agent').execute(
    { role: 'developer', task: '验证主 Agent Skill 继承' },
    { agent: lead, signal: new AbortController().signal },
  )
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.deepEqual([...worker.skillRegistry.keys()].sort(), ['role-check', 'shared-check'])
  const spawnedNoSkill = await host.registeredTools.get('project_spawn_agent').execute(
    { role: noSkillRoleId, task: '检查共享 Skill 的工具权限' },
    { agent: lead, signal: new AbortController().signal },
  )
  const noSkillWorker = host.agentsMap.get(spawnedNoSkill.sessionId)
  assert.ok(host.visibleTools(noSkillWorker).includes('skill'), 'lead skills make the skill tool available to every Worker')
  assert.deepEqual([...noSkillWorker.skillRegistry.keys()], ['shared-check'])
  assert.match(
    host.sectionText(noSkillWorker, 'deployment:persona-prefix'),
    /shared with all sub-Agents by the project main Agent/,
  )
  assert.doesNotMatch(
    host.sectionText(noSkillWorker, 'deployment:persona-prefix'),
    /skills configured for your role/,
  )

  const edited = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/skills',
    body: {
      name: 'shared-check',
      description: 'Shared main-agent check v2.',
      instructions: 'Use the shared check v2.',
    },
  })
  assert.equal(edited.status, 200)
  assert.equal(lead.skillRegistry.get('shared-check').content, 'Use the shared check v2.')
  assert.equal(worker.skillRegistry.get('shared-check').content, 'Use the shared check v2.')
  const proposal = await host.registeredTools.get('project_propose_skill_update').execute({
    name: 'shared-check',
    description: 'Shared main-agent check v3.',
    instructions: 'Use the shared check v3.',
  }, { agent: worker, signal: new AbortController().signal })
  assert.equal(proposal.pending, true)
  assert.equal(proposal.created, true)
  const approved = await host.registeredTools.get('project_resolve_skill_proposal').execute({
    id: proposal.id,
    decision: 'approve',
  }, { agent: lead, signal: new AbortController().signal })
  assert.equal(approved.changed, true)
  assert.equal(lead.skillRegistry.get('shared-check').content, 'Use the shared check v3.')
  assert.equal(worker.skillRegistry.get('shared-check').content, 'Use the shared check v3.')

  const cleared = await host.request({
    method: 'POST',
    path: '/plugin-api/project-agents/lead-skills',
    body: { projectId: 'ws:w1', leadSkills: [] },
  })
  assert.equal(cleared.status, 200)
  assert.deepEqual(cleared.body.leadSkills, [])
  assert.equal(lead.skillRegistry.size, 0)
  assert.deepEqual([...worker.skillRegistry.keys()], ['role-check'])
  assert.ok(!host.visibleTools(noSkillWorker).includes('skill'))
  assert.equal(noSkillWorker.skillRegistry.size, 0)
  const stored = await host.readState()
  assert.deepEqual(stored.leadSkills, [])
})

test('the lead directly adds and updates global skills, and global deletion clears lead usage', async (t) => {
  const { host, lead, centralSkillsFile } = await createHarness(t)
  const list = host.registeredTools.get('project_list_skills')
  const create = host.registeredTools.get('project_create_skill')
  const update = host.registeredTools.get('project_update_skill')
  assert.ok(list && create && update)
  const signal = new AbortController().signal

  const initial = await list.execute({}, { agent: lead, signal })
  assert.deepEqual(initial, { skills: [], leadSkills: [] })

  const created = await create.execute({
    name: 'lead-skill',
    description: 'Lead skill.',
    instructions: 'Lead instructions v1.',
  }, { agent: lead, signal })
  assert.equal(created.assignedToLead, true)
  assert.deepEqual(created.leadSkills, ['lead-skill'])
  assert.equal(lead.skillRegistry.get('lead-skill').content, 'Lead instructions v1.')
  const stateAfterCreate = await host.readState()
  assert.deepEqual(stateAfterCreate.leadSkills, ['lead-skill'])
  const central = JSON.parse(await fs.readFile(centralSkillsFile, 'utf8'))
  assert.deepEqual(central.skills, [{
    name: 'lead-skill',
    description: 'Lead skill.',
    instructions: 'Lead instructions v1.',
  }])

  await assert.rejects(
    () => create.execute({
      name: 'lead-skill',
      description: 'Duplicate.',
      instructions: 'Should not replace.',
    }, { agent: lead, signal }),
    /已存在/,
  )

  const spawned = await host.registeredTools.get('project_spawn_agent').execute(
    { role: 'developer', task: '使用主 Agent Skill' },
    { agent: lead, signal },
  )
  const worker = host.agentsMap.get(spawned.sessionId)
  assert.ok(worker.skillRegistry.has('lead-skill'))

  const listed = await list.execute({}, { agent: lead, signal })
  assert.deepEqual(listed.leadSkills, ['lead-skill'])
  assert.equal(listed.skills.length, 1)
  assert.equal(listed.skills[0].instructions, 'Lead instructions v1.')

  const updated = await update.execute({
    name: 'lead-skill',
    description: 'Lead skill v2.',
    instructions: 'Lead instructions v2.',
  }, { agent: lead, signal })
  assert.equal(updated.changed, true)
  assert.equal(lead.skillRegistry.get('lead-skill').content, 'Lead instructions v2.')
  assert.equal(worker.skillRegistry.get('lead-skill').content, 'Lead instructions v2.')
  const unchanged = await update.execute({
    name: 'lead-skill',
    description: 'Lead skill v2.',
    instructions: 'Lead instructions v2.',
  }, { agent: lead, signal })
  assert.equal(unchanged.changed, false)
  await assert.rejects(
    () => update.execute({
      name: 'missing-skill',
      description: 'Missing.',
      instructions: 'Missing.',
    }, { agent: lead, signal }),
    /不存在/,
  )

  await assert.rejects(
    () => list.execute({}, { agent: worker, signal }),
    /only available to a Project lead/,
  )
  await assert.rejects(
    () => create.execute({
      name: 'worker-skill',
      description: 'Worker attempt.',
      instructions: 'Should fail.',
    }, { agent: worker, signal }),
    /only available to a Project lead/,
  )

  const deleted = await host.request({
    method: 'DELETE',
    path: '/plugin-api/project-agents/skill-library',
    query: '?name=lead-skill',
  })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.removedLeadReferences, 1)
  assert.equal(deleted.body.removedFromRoles, 0)
  assert.equal(deleted.body.removedFromProjects, 1)
  assert.deepEqual((await host.readState()).leadSkills, [])
  assert.equal(lead.skillRegistry.size, 0)
  assert.equal(worker.skillRegistry.size, 0)
})
