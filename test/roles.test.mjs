import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  COLLAB_TOOL_NAMES,
  PROJECT_TOOL_NAMES,
  TOOL_CATALOG,
  WORKER_TOOL_NAMES,
  defaultRoles,
  effectiveToolsForRole,
  initialState,
  leadRoleCatalog,
  normalizeLeadSkillRefs,
  normalizeRoleInstructions,
  normalizeSkillLibrary,
  normalizeRoleInput,
  normalizeState,
  resolveRole,
  roleView,
  workerPrompt,
} from '../roles.js'

const here = dirname(fileURLToPath(import.meta.url))
const clientPath = resolve(here, '..', 'client.js')

test('built-in roles cover a usable range of tool permissions', () => {
  const roles = defaultRoles()
  assert.ok(roles.length >= 5)
  assert.ok(roles.every(role => role.id && role.name && role.instructions))
  assert.ok(roles.some(role => role.allTools === true))
  assert.ok(roles.some(role => role.allTools === false && role.allowedTools.length > 0))
  for (const role of roles) {
    for (const tool of role.allowedTools) {
      assert.ok(WORKER_TOOL_NAMES.includes(tool), `${role.id} references unknown tool ${tool}`)
    }
  }
})

test('role input validation rejects incomplete or unsafe values', () => {
  assert.throws(() => normalizeRoleInput({ name: ' ', instructions: 'x' }), /名称/)
  assert.throws(() => normalizeRoleInput({ name: 'x', instructions: ' ' }), /提示词/)
  assert.throws(() => normalizeRoleInput({ name: 'x', instructions: 'y', allTools: false, allowedTools: [] }), /至少一个工具/)
  assert.throws(() => normalizeRoleInput({ name: 'x', instructions: 'y', allowedTools: ['not_a_tool'] }), /未知的工具/)
  assert.throws(
    () => normalizeRoleInput({ name: 'x'.repeat(81), instructions: 'y', allTools: true }),
    /不能超过 80/,
  )
  assert.throws(
    () => normalizeRoleInput({ name: 'x', description: 'd'.repeat(241), instructions: 'y', allTools: true }),
    /不能超过 240/,
  )
  assert.throws(
    () => normalizeRoleInput({ name: 'x', instructions: 'z'.repeat(20001), allTools: true }),
    /不能超过 20000/,
  )
  assert.throws(
    () => normalizeRoleInput({ name: 'x', instructions: 'y', allTools: true, model: { provider: 'only-provider' } }),
    /provider 和 model/,
  )
  assert.equal(normalizeRoleInstructions('  只报告有证据的问题。  '), '只报告有证据的问题。')
  assert.throws(() => normalizeRoleInstructions(' '), /提示词/)
  assert.throws(() => normalizeRoleInstructions('z'.repeat(20001)), /不能超过 20000/)
  const role = normalizeRoleInput({
    name: '  审查者  ',
    description: '  审查变更  ',
    instructions: '  只报告有证据的问题。  ',
    allTools: false,
    allowedTools: ['read', 'read', 'glob'],
    model: { provider: ' deepseek-account ', model: ' deepseek-chat ' },
  })
  assert.deepEqual(role, {
    id: null,
    name: '审查者',
    description: '审查变更',
    instructions: '只报告有证据的问题。',
    allTools: false,
    allowedTools: ['read', 'glob'],
    model: { provider: 'deepseek-account', model: 'deepseek-chat' },
    skills: [],
  })
})

test('allTools roles get every project worker tool plus mandatory collaboration tools', () => {
  const role = normalizeRoleInput({
    name: 'All',
    instructions: 'Do everything.',
    allTools: true,
    allowedTools: ['read'],
  })
  assert.equal(role.allTools, true)
  assert.deepEqual(role.allowedTools, [])
  const effective = effectiveToolsForRole(role)
  for (const tool of WORKER_TOOL_NAMES) assert.ok(effective.includes(tool))
  for (const tool of COLLAB_TOOL_NAMES) assert.ok(effective.includes(tool))
})

test('role skill references, the central skill library, and pending proposals are normalized', () => {
  const skill = {
    name: 'ui-check',
    description: 'Check the UI after visual changes.',
    instructions: 'Open the notes panel and verify the overlay.',
  }
  const role = normalizeRoleInput({
    name: 'UI reviewer',
    instructions: 'Check UI changes.',
    allTools: true,
    skills: ['ui-check'],
  })
  assert.deepEqual(role.skills, ['ui-check'])
  assert.ok(defaultRoles().every(item => Array.isArray(item.skills)))
  assert.throws(
    () => normalizeRoleInput({
      name: 'Duplicate',
      instructions: 'Check UI changes.',
      allTools: true,
      skills: ['ui-check', 'ui-check'],
    }),
    /不能重复/,
  )
  assert.throws(
    () => normalizeRoleInput({
      name: 'Bad name',
      instructions: 'Check UI changes.',
      allTools: true,
      skills: ['Bad Name'],
    }),
    /kebab-case/,
  )
  const state = normalizeState({
    roles: [{
      id: 'developer',
      name: 'Developer',
      instructions: 'Build it.',
      skills: [skill, { ...skill, name: 'bad name' }],
    }],
    assignments: {},
    leadSkills: ['ui-check', 'ui-check', 'bad name', 'role-check'],
    skillProposals: [
      {
        id: 'req-1',
        rootSessionId: 'root',
        roleId: 'developer',
        ...skill,
        sourceSessionId: 'worker-1',
        sourceName: 'worker-1',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'req-missing-role',
        rootSessionId: 'root',
        roleId: 'missing',
        ...skill,
      },
      {
        id: 'req-duplicate-name',
        rootSessionId: 'root',
        roleId: 'developer',
        ...skill,
      },
      {
        id: 'req-1',
        rootSessionId: 'root',
        roleId: 'developer',
        ...skill,
        sourceSessionId: 'duplicate-id',
      },
      {
        id: 'req-update',
        rootSessionId: 'root',
        roleId: 'developer',
        kind: 'update',
        name: 'ui-check',
        description: 'Updated check.',
        instructions: 'Use the updated check.',
        baseDescription: 'Old check.',
        baseInstructions: 'Old steps.',
        sourceSessionId: 'worker-2',
        sourceName: 'worker-2',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ],
  })
  assert.deepEqual(state.roles[0].skills, ['ui-check'], 'legacy inline skill objects become name references')
  assert.deepEqual(state.leadSkills, ['ui-check', 'role-check'], 'main Agent skill refs are normalized and deduplicated')
  assert.deepEqual(normalizeLeadSkillRefs([' ui-check ']), ['ui-check'])
  assert.throws(() => normalizeLeadSkillRefs(['ui-check', 'ui-check']), /不能重复/)
  assert.deepEqual(
    normalizeSkillLibrary({ skills: [skill, skill, { ...skill, name: 'Bad Name' }] }),
    [skill],
    'the plugin-wide library validates and de-duplicates skill content',
  )
  assert.equal(state.skillProposals.length, 3, 'different pending variants with the same name stay separate')
  assert.equal(state.skillProposals.filter(proposal => proposal.name === 'ui-check').length, 3)
  assert.equal(state.skillProposals[0].rootSessionId, 'root')
  assert.equal(state.skillProposals[0].sourceName, 'worker-1')
  assert.equal(state.skillProposals[0].instructions, skill.instructions)
  assert.equal(state.skillProposals[0].kind, 'create')
  const update = state.skillProposals.find(proposal => proposal.id === 'req-update')
  assert.equal(update.kind, 'update')
  assert.equal(update.baseDescription, 'Old check.')
  assert.equal(update.baseInstructions, 'Old steps.')
  assert.deepEqual(initialState().skillProposals, [])
  assert.deepEqual(initialState().leadSkills, [])
  for (const name of [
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
  ]) {
    assert.ok(PROJECT_TOOL_NAMES.includes(name))
  }
  assert.ok(COLLAB_TOOL_NAMES.includes('project_propose_skill'))
  assert.ok(COLLAB_TOOL_NAMES.includes('project_propose_skill_update'))
})

test('Agent Teams task tools stay available to every Worker', () => {
  const teamTools = ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update']
  const collaboration = TOOL_CATALOG.find(group => group.id === 'collaboration')
  const reviewer = defaultRoles().find(role => role.id === 'reviewer')
  const effective = effectiveToolsForRole(reviewer)
  for (const tool of teamTools) {
    assert.ok(COLLAB_TOOL_NAMES.includes(tool), `${tool} must be a mandatory collaboration tool`)
    assert.ok(collaboration.tools.some(entry => entry.name === tool), `${tool} must appear in the collaboration catalogue`)
    assert.ok(effective.includes(tool), `${tool} must be visible to restricted roles`)
  }
})

test('normalizeState repairs missing assignments and missing roles', () => {
  const state = normalizeState({
    roles: [
      { id: 'reviewer', name: 'Reviewer', instructions: 'Review.' },
      { id: 'reviewer', name: 'Duplicate', instructions: 'Dropped.' },
    ],
    assignments: {
      child: {
        roleId: 'missing',
        rootSessionId: 'root',
        parentSessionId: 'root',
        name: 'child-1',
        task: '检查实现。',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    },
  })
  assert.equal(state.roles.length, 1)
  assert.equal(state.roles[0].id, 'reviewer')
  assert.equal(state.assignments.child.roleId, 'reviewer')
  assert.equal(state.assignments.child.rootSessionId, 'root')
  assert.equal(state.assignments.child.task, '检查实现。')
  assert.equal(state.assignments.child.createdAt, '2026-01-01T00:00:00.000Z')
})

test('normalizeState falls back to the built-in library for an empty file', () => {
  const state = normalizeState({ roles: [], assignments: {} })
  assert.deepEqual(state.roles, defaultRoles())
  assert.deepEqual(initialState().assignments, {})
})

test('role prompt and lead catalogue expose the active role identity', () => {
  const role = defaultRoles().find(item => item.id === 'reviewer')
  const prompt = workerPrompt(role)
  assert.match(prompt, /reviewer/)
  assert.match(prompt, /代码审查/)
  assert.match(prompt, /send_message/)
  assert.match(prompt, /project_propose_skill/)
  assert.match(prompt, /project_propose_skill_update/)
  assert.match(prompt, /shared with all sub-Agents by the project main Agent/)
  const withoutSkillTool = { ...role, allowedTools: role.allowedTools.filter(name => name !== 'skill') }
  assert.doesNotMatch(workerPrompt(withoutSkillTool), /session skill catalog/)
  assert.match(
    workerPrompt(withoutSkillTool, { hasSharedLeadSkills: true }),
    /session skill catalog includes skills shared with all sub-Agents by the project main Agent/,
  )
  const catalogue = leadRoleCatalog(defaultRoles())
  assert.match(catalogue, /`general`/)
  assert.match(catalogue, /`developer`/)
  assert.match(catalogue, /project_spawn_agent/)
  assert.match(catalogue, /project_set_agent_role/)
  assert.match(
    leadRoleCatalog([{ ...role, model: { provider: 'deepseek-account', model: 'deepseek-chat' } }]),
    /default model: deepseek-account\/deepseek-chat/,
  )
  assert.match(
    leadRoleCatalog([{
      ...role,
      skills: ['ui-check'],
    }], [{ name: 'ui-check', description: 'Check UI.', instructions: 'Check it.' }]),
    /Skills: ui-check/,
  )
  assert.equal(resolveRole(defaultRoles(), 'missing').id, 'general')
  assert.deepEqual(roleView(role).tools, effectiveToolsForRole(role))
})

test('client module registers the role-library, sidebar, and current-team slots', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile(clientPath, 'utf8'))
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        loaded = spec
      },
    },
  }
  await import(`${pathToFileURL(clientPath).href}?test=${Date.now()}`)
  assert.equal(loaded.id, '@local/dsh-project-agents')
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState: () => [undefined, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useId: () => 'test',
    useRef: value => ({ current: value }),
  }
  const plugin = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected require ${name}`)
  })
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'uiWorkspace'])
  const injected = []
  let teamViewComponent
  plugin.apply({
    effect(fn) {
      return fn()
    },
    locale: {
      register: () => () => {},
      bind: () => key => key,
    },
    slots: {
      register(options, component) {
        if (options.name === 'conversation.view') teamViewComponent = component
        return options
      },
      inject(name, callback) {
        injected.push(name)
        const iterator = callback()
        iterator.next()
      },
    },
  })
  assert.deepEqual(injected.sort(), [
    'conversation.session.panel.section',
    'conversation.view',
    'main',
    'sidebar.panellist',
  ])
  const teamView = teamViewComponent({ sessionId: 'session-1' })
  assert.ok(!('data-conversation-composer-overlay' in teamView.props), 'the removed composer-overlay marker must not be used')
  assert.equal(teamView.props['data-project-team-view'], '')
  assert.ok(
    teamView.children.some(child => child?.props?.className === 'pa-viewScroll'),
    'the team view must use its own scroll container',
  )
  const teamStyle = teamView.children.find(child => child.type === 'style')
  assert.ok(teamStyle, 'the team view must carry its CSS')
  const teamCss = teamStyle.children.join('')
  assert.match(teamCss, /\.pa-view\{[^}]*flex:1 1 0[^}]*margin-block:1px calc\(-1 \* var\(--dsh-composer-height, 152px\)\)/)
  assert.match(teamCss, /\.pa-viewScroll\{[^}]*overflow:auto/)
  assert.match(teamCss, /\[data-conversation-scroll\]:has\(\[data-project-team-view\]\) > \[data-composer-seat\]\{display:none!important\}/)
  assert.match(source, /const zh = \{/)
  assert.match(source, /const en = \{/)
})

test('role-library page renders as a top-level sidebar panel', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        loaded = spec
      },
    },
  }
  let stateQueue = []
  let stateIndex = 0
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const value = stateIndex < stateQueue.length ? stateQueue[stateIndex] : initial
      stateIndex += 1
      return [value, () => {}]
    },
    useEffect() {},
    useRef(initial) {
      return { current: initial }
    },
    useId() {
      return 'test'
    },
    useCallback(fn) {
      return fn
    },
  }
  await import(`${pathToFileURL(clientPath).href}?render=${Date.now()}`)
  const plugin = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected require ${name}`)
  })
  let mainRegistration
  plugin.apply({
    effect(fn) {
      return fn()
    },
    locale: {
      register: () => () => {},
      bind: () => key => key,
      getLocale: () => ({ active: 'zh' }),
      subscribe: () => () => {},
    },
    slots: {
      register(options, component) {
        if (options.name === 'main') mainRegistration = { options, component }
        return options
      },
      inject(_name, callback) {
        const iterator = callback()
        iterator.next()
      },
    },
  })
  assert.ok(mainRegistration, 'main slot registration is missing')
  assert.equal(mainRegistration.options.key, 'project-roles')

  const baseRole = defaultRoles().find(item => item.id === 'reviewer')
  const skill = {
    name: 'ui-check',
    description: 'Check the UI after visual changes.',
    instructions: 'Open the notes panel and verify the overlay.',
  }
  const role = {
    ...baseRole,
    allowedTools: baseRole.allowedTools.filter(name => name !== 'skill'),
    skills: ['ui-check'],
  }
  const data = {
    project: { id: 'p1', path: 'C:\\demo' },
    roles: [role],
    skillLibrary: [skill],
    toolCatalog: TOOL_CATALOG,
    models: [{
      provider: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    }],
  }
  const draft = {
    id: role.id,
    name: role.name,
    description: role.description || '',
    instructions: role.instructions,
    allTools: role.allTools === true,
    allowedTools: [...(role.allowedTools || [])],
    model: role.model ? { ...role.model } : null,
    skills: [...role.skills],
  }
  stateQueue = [
    0,
    [{ id: 'p1', title: 'Demo', path: 'C:\\demo' }],
    'p1',
    data,
    '',
    '',
    false,
    false,
    0,
    0,
    role.id,
    draft,
    false,
    '',
    null,
    false,
  ]
  stateIndex = 0
  const tree = mainRegistration.component({})
  const classes = new Set()
  const tags = new Set()
  const components = new Set()
  const texts = []
  const inputValues = []
  let skillDetailsNode = null
  let skillInstructionsNode = null
  const copyGroups = []
  const disabledCheckboxes = []
  const dialogNodes = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node))
      return
    }
    if (typeof node !== 'object') return
    if (node.props?.className) classes.add(node.props.className)
    if (node.props?.className === 'pa-skillDetails') skillDetailsNode = node
    if (node.props?.className === 'pa-skillInstructions') skillInstructionsNode = node
    if (node.props?.className === 'pa-copyGroup') copyGroups.push(node)
    if (node.props?.role === 'dialog') dialogNodes.push(node)
    if (node.type === 'input' && node.props?.type === 'checkbox' && node.props?.disabled === true) {
      disabledCheckboxes.push(node)
    }
    if (typeof node.type === 'string') tags.add(node.type)
    if (typeof node.type === 'function') {
      components.add(node.type.name || 'anonymous')
      walk(node.type({ ...node.props, children: node.children }))
      return
    }
    if ((node.type === 'input' || node.type === 'textarea') && node.props?.value !== undefined) {
      inputValues.push(String(node.props.value))
    }
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  const classList = [...classes].flatMap(value => value.split(' '))
  for (const className of ['pa-main', 'pa-rolesHeader', 'pa-rolesHeaderActions', 'pa-layout', 'pa-fold', 'pa-card', 'pa-roleInstructions']) {
    assert.ok(classList.includes(className), `missing rendered class ${className}`)
  }
  assert.ok(classList.includes('pa-pageTabs'), 'the role library page tabs are missing')
  assert.ok(texts.includes('roles.tabRoles'), 'the roles tab is missing')
  assert.ok(texts.includes('roles.tabLibrary'), 'the global skill tab is missing')
  assert.ok(components.has('Notice'), 'the editor notice component is missing')
  assert.ok(tags.has('details') && tags.has('summary'), 'the tool permissions fold is missing')
  assert.ok(tags.has('select') && tags.has('textarea'), 'form controls are missing')
  assert.ok(classList.includes('pa-skillRow'), 'the skill row is missing')
  assert.ok(classList.includes('pa-skillActions'), 'the skill actions are missing')
  assert.ok(skillDetailsNode, 'the skill details fold is missing')
  assert.equal(skillDetailsNode.props.open, undefined, 'skill content must be collapsed by default')
  assert.ok(skillInstructionsNode, 'the read-only skill instructions are missing')
  assert.equal(skillInstructionsNode.props.tabIndex, 0, 'long skill instructions must be keyboard-focusable')
  assert.ok(texts.includes('ui-check'), 'the configured skill name is missing')
  assert.ok(texts.includes(skill.description), 'the read-only skill description is missing')
  assert.ok(texts.includes(skill.instructions), 'the read-only skill instructions are missing')
  assert.ok(
    !inputValues.includes(skill.name) && !inputValues.includes(skill.description) && !inputValues.includes(skill.instructions),
    'skill content must not be editable inline',
  )
  assert.ok(texts.includes('roles.skillsCopy'), 'the copy-skill action is missing')
  assert.ok(!texts.includes('roles.skillsAdd'), 'the removed add-skill action must not be rendered')
  assert.ok(texts.includes('roles.skillEdit'), 'the edit-skill action is missing')
  assert.ok(texts.includes('roles.skillRemove'), 'the delete-skill action is missing')
  assert.ok(texts.includes('roles.skillsNeedSkillTool'), 'the missing skill-tool warning is missing')
  assert.ok(texts.length > 0)

  const textFrom = (node) => {
    if (node === null || node === undefined || node === false) return ''
    if (Array.isArray(node)) return node.map(textFrom).join('')
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (typeof node !== 'object') return ''
    return (node.children || []).map(textFrom).join('')
  }
  const resetCollected = () => {
    classes.clear()
    tags.clear()
    components.clear()
    texts.length = 0
    inputValues.length = 0
    copyGroups.length = 0
    disabledCheckboxes.length = 0
    dialogNodes.length = 0
    skillDetailsNode = null
    skillInstructionsNode = null
  }
  const releaseSkill = {
    name: 'release-check',
    description: 'Check a release.',
    instructions: 'Run the release checklist.',
  }
  const orphanSkill = {
    name: 'orphan-skill',
    description: 'Not referenced by any role.',
    instructions: 'Orphan instructions.',
  }
  const developerRole = {
    ...defaultRoles().find(item => item.id === 'developer'),
    skills: ['release-check'],
  }
  const copyData = {
    ...data,
    roles: [role, developerRole],
    leadSkills: ['release-check'],
    skillLibrary: [skill, releaseSkill, orphanSkill],
  }
  resetCollected()
  stateQueue = [
    0,
    [{ id: 'p1', title: 'Demo', path: 'C:\\demo' }],
    'p1',
    copyData,
    '',
    '',
    false,
    false,
    0,
    0,
    role.id,
    draft,
    false,
    '',
    null,
    false,
    null,
    { selected: [] },
  ]
  stateIndex = 0
  walk(mainRegistration.component({}))
  const copyClassList = [...classes].flatMap(value => value.split(' '))
  assert.ok(copyClassList.includes('pa-modal'), 'the copy-skill dialog is missing')
  assert.ok(texts.includes('roles.skillsCopyTitle'), 'the copy-skill modal title is missing')
  assert.equal(copyGroups.length, 4, 'skills are grouped by role, the main Agent, and skills not referenced in this project')
  assert.ok(
    copyGroups.every(group => group.props?.role === 'group' && typeof group.props?.['aria-labelledby'] === 'string'),
    'each copy group must expose a labelled group for assistive technology',
  )
  assert.ok(texts.includes('roles.skillInRole'), 'skills already in the current role must be marked')
  const groupTexts = copyGroups.map(textFrom)
  assert.ok(
    groupTexts.some(value => value.includes(role.name) && value.includes('roles.currentRole') && value.includes('ui-check')),
    'the current role group is missing',
  )
  assert.ok(
    groupTexts.some(value => value.includes(developerRole.name) && value.includes('release-check')),
    'the other role group is missing',
  )
  assert.ok(
    groupTexts.some(value => value.includes('roles.tabLead') && value.includes('release-check')),
    'the main Agent group is missing',
  )
  assert.ok(
    groupTexts.some(value => value.includes('roles.skillsUnassigned') && value.includes('orphan-skill')),
    'the unassigned skills group is missing',
  )
  assert.ok(
    disabledCheckboxes.some(input => input.props?.checked === true),
    'skills already in the current role are checked and disabled',
  )

  resetCollected()
  stateQueue = [
    0,
    [{ id: 'p1', title: 'Demo', path: 'C:\\demo' }],
    'p1',
    data,
    '',
    '',
    false,
    false,
    0,
    0,
    role.id,
    draft,
    false,
    '',
    null,
    false,
    {
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      busy: false,
      error: '',
    },
    null,
  ]
  stateIndex = 0
  walk(mainRegistration.component({}))
  assert.equal(dialogNodes.length, 1, 'the global skill editor dialog is missing')
  assert.ok(texts.includes('roles.skillEditTitle'), 'the global skill editor title is missing')
  assert.ok(texts.includes('roles.skillEditHint'), 'the global skill editor hint is missing')
  assert.ok(inputValues.includes(skill.description), 'the global description is not editable')
  assert.ok(inputValues.includes(skill.instructions), 'the global instructions are not editable')
  assert.ok(!inputValues.includes(skill.name), 'the global skill name must be read-only in the editor')

  const librarySkills = [
    {
      ...skill,
      usedBy: [{
        projectId: 'ws:w1',
        projectTitle: 'Demo',
        roleId: 'developer',
        roleName: '开发实现',
      }],
      modificationProposals: [{
        projectId: 'ws:w2',
        projectTitle: 'Second project',
        roleId: 'general',
        roleName: 'General',
        proposalId: 'second-update',
        sourceName: 'second-worker',
      }],
      leadUsedBy: [{
        projectId: 'ws:w1',
        projectTitle: 'Demo',
      }],
    },
    { ...releaseSkill, usedBy: [] },
    { ...orphanSkill, usedBy: [] },
  ]
  const libraryViewQueue = (globalStates) => [
    0,
    [{ id: 'p1', title: 'Demo', path: 'C:\\demo' }],
    'p1',
    data,
    '',
    '',
    false,
    false,
    0,
    0,
    role.id,
    draft,
    false,
    '',
    null,
    false,
    null,
    null,
    'library',
    ...globalStates,
  ]
  resetCollected()
  stateQueue = libraryViewQueue([librarySkills, false, '', 0, null, null, null, true])
  stateIndex = 0
  walk(mainRegistration.component({}))
  const libraryClassList = [...classes].flatMap(value => value.split(' '))
  assert.ok(libraryClassList.includes('pa-pageTabs'), 'the page tabs are missing in the global skill view')
  assert.ok(libraryClassList.includes('pa-libraryPage'), 'the global skill page is missing')
  assert.ok(libraryClassList.includes('pa-libraryToolbar'), 'the global skill toolbar is missing')
  assert.ok(texts.includes('roles.globalTitle'), 'the global skill page title is missing')
  assert.ok(texts.includes('roles.globalHint'), 'the global skill page hint is missing')
  assert.ok(texts.includes('roles.tabLibrary'), 'the active global skill tab is missing')
  assert.ok(texts.includes('ui-check'), 'the global skill is not listed')
  assert.ok(texts.includes('release-check'), 'the second global skill is not listed')
  assert.ok(texts.includes('orphan-skill'), 'the unused global skill is not listed')
  assert.ok(texts.some(value => value.includes('roles.skillNew')), 'the new-skill action is missing')
  assert.ok(texts.includes('roles.skillEdit'), 'the global skill edit action is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalAction'), 'the global skill delete action is missing')
  assert.ok(texts.some(value => value.includes('roles.skillUsedBy')), 'global skill usage is missing')
  assert.ok(texts.some(value => value.includes('roles.skillLeadUsedBy')), 'global main-agent usage is missing')
  assert.ok(texts.includes('roles.skillUnused'), 'global unused-skill state is missing')
  assert.ok(texts.includes('roles.skillPendingModifications'), 'pending modification proposals are missing')
  assert.ok(texts.includes('roles.globalIncomplete'), 'the incomplete usage warning is missing')

  resetCollected()
  stateQueue = libraryViewQueue([
    librarySkills,
    false,
    '',
    0,
    null,
    {
      mode: 'create',
      name: 'new-skill',
      description: 'A new global skill.',
      instructions: 'Use the new global skill.',
      busy: false,
      error: '',
    },
    null,
    false,
  ])
  stateIndex = 0
  walk(mainRegistration.component({}))
  assert.equal(dialogNodes.length, 1, 'the new global skill dialog is missing')
  assert.ok(texts.includes('roles.skillCreateTitle'), 'the new global skill title is missing')
  assert.ok(texts.includes('roles.skillCreateHint'), 'the new global skill hint is missing')
  assert.ok(inputValues.includes('new-skill'), 'the new global skill name input is missing')
  assert.ok(inputValues.includes('A new global skill.'), 'the new global skill description input is missing')

  resetCollected()
  stateQueue = libraryViewQueue([
    librarySkills,
    false,
    '',
    0,
    null,
    null,
    {
      name: 'ui-check',
      usedBy: [{
        projectId: 'ws:w2',
        projectTitle: 'Second project',
        roleId: 'general',
        roleName: 'General',
      }],
      modificationProposals: [{
        projectId: 'ws:w2',
        projectTitle: 'Second project',
        roleId: 'general',
        roleName: 'General',
        sourceName: 'second-worker',
        proposalId: 'second-update',
      }],
      leadUsedBy: [{
        projectId: 'ws:w1',
        projectTitle: 'Demo',
      }],
      busy: false,
      error: '',
    },
    false,
  ])
  stateIndex = 0
  walk(mainRegistration.component({}))
  assert.equal(dialogNodes.length, 1, 'the global skill delete confirmation is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalTitle'), 'the delete confirmation title is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalBody'), 'the delete impact warning is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalLeadTitle'), 'the main-agent usage warning is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalLeadNote'), 'the inherited skill warning is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalProposalsIntro'), 'the pending modification proposal warning is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalCreateNote'), 'the pending new-skill note is missing')
  assert.ok(texts.includes('roles.skillDeleteGlobalConfirm'), 'the delete confirmation action is missing')

  const leadData = {
    ...data,
    leadSkills: ['ui-check'],
    skillLibrary: [skill, releaseSkill, orphanSkill],
  }
  const leadViewQueue = (leadStates) => [
    0,
    [{ id: 'p1', title: 'Demo', path: 'C:\\demo' }],
    'p1',
    leadData,
    '',
    '',
    false,
    false,
    0,
    0,
    role.id,
    draft,
    false,
    '',
    null,
    false,
    null,
    null,
    'lead',
    ...leadStates,
  ]

  resetCollected()
  stateQueue = leadViewQueue([null, null, ''])
  stateIndex = 0
  walk(mainRegistration.component({}))
  const leadClassList = [...classes].flatMap(value => value.split(' '))
  assert.ok(leadClassList.includes('pa-libraryPage'), 'the main Agent skill page is missing')
  assert.ok(texts.includes('roles.tabLead'), 'the main Agent tab is missing')
  assert.ok(texts.includes('roles.leadTitle'), 'the main Agent skill page title is missing')
  assert.ok(texts.includes('roles.leadInheritBadge'), 'the sub-agent inheritance badge is missing')
  assert.ok(texts.includes('roles.skillsCopy'), 'the main Agent add-skill action is missing')
  assert.ok(texts.includes('ui-check'), 'the main Agent skill is not listed')
  assert.ok(texts.includes('roles.skillEdit'), 'the main Agent skill edit action is missing')
  assert.ok(texts.includes('roles.leadRemove'), 'the main Agent skill remove action is missing')
  assert.ok(!texts.includes('roles.new'), 'the role creation action must not appear on the main Agent page')

  resetCollected()
  stateQueue = leadViewQueue([null, { selected: [], busy: false, error: '' }, ''])
  stateIndex = 0
  walk(mainRegistration.component({}))
  assert.equal(dialogNodes.length, 1, 'the main Agent skill picker dialog is missing')
  assert.ok(texts.includes('roles.leadCopyTitle'), 'the main Agent skill picker title is missing')
  assert.ok(texts.includes('roles.leadCopyHint'), 'the main Agent skill picker hint is missing')
  assert.ok(texts.includes('roles.leadInLead'), 'the already-configured skill badge is missing')
  assert.ok(disabledCheckboxes.length >= 1, 'the already-configured skill must be disabled in the picker')
})

test('session-panel team view is read-only and keeps history collapsed', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        loaded = spec
      },
    },
  }
  let stateQueue = []
  let stateIndex = 0
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const value = stateIndex < stateQueue.length ? stateQueue[stateIndex] : initial
      stateIndex += 1
      return [value, () => {}]
    },
    useEffect() {},
    useRef(initial) {
      return { current: initial }
    },
    useId() {
      return 'test'
    },
    useCallback(fn) {
      return fn
    },
  }
  await import(`${pathToFileURL(clientPath).href}?readonly=${Date.now()}`)
  const plugin = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected require ${name}`)
  })
  let sectionComponent
  const openCalls = []
  plugin.apply({
    effect(fn) {
      return fn()
    },
    locale: {
      register: () => () => {},
      bind: () => key => key,
      getLocale: () => ({ active: 'zh' }),
      subscribe: () => () => {},
    },
    uiWorkspace: {
      openSession(address) {
        openCalls.push(address)
      },
    },
    slots: {
      register(options, component) {
        if (options.name === 'conversation.session.panel.section') sectionComponent = component
        return options
      },
      inject(_name, callback) {
        const iterator = callback()
        iterator.next()
      },
    },
  })
  assert.ok(sectionComponent, 'session panel section is missing')
  let dismissedOverlay = 0
  const wrapper = sectionComponent({
    sessionId: 'root-session',
    dismissOverlay: () => { dismissedOverlay += 1 },
  })
  assert.equal(wrapper.props.readOnly, true)

  const teamState = {
    loading: false,
    error: '',
    data: {
      lead: {
        id: 'root-session',
        isLead: true,
        name: 'lead',
        status: 'idle',
        model: null,
        tasks: ['实现功能 A', '补充测试接口', '审查工作 B'],
      },
      workers: [
        {
          id: 'running-1',
          name: 'runner',
          label: '实现功能 A',
          task: '完整任务 A',
          roleId: 'developer',
          roleName: '开发实现',
          status: 'running',
          tasks: ['实现功能 A', '补充测试接口'],
          parentSessionId: 'root-session',
          mode: 'continuable',
          createdAt: '2026-12-21T15:40:00.000Z',
          updatedAt: '2026-12-21T15:40:00.000Z',
        },
        {
          id: 'done-1',
          name: 'reviewer',
          label: '审查工作 B',
          task: '完整任务 B',
          roleId: 'reviewer',
          roleName: '代码审查',
          status: 'idle',
          tasks: ['审查工作 B'],
          parentSessionId: 'root-session',
          mode: 'continuable',
          createdAt: '2026-12-21T15:30:00.000Z',
          updatedAt: '2026-12-21T15:45:00.000Z',
        },
      ],
      roles: [],
      models: [],
    },
  }
  stateQueue = [0, teamState, '', null]
  stateIndex = 0
  const tree = wrapper.type(wrapper.props)
  const classes = new Set()
  const tags = new Set()
  const texts = []
  const details = []
  let agentRowCount = 0
  const taskTitles = []
  const buttons = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node))
      return
    }
    if (typeof node !== 'object') return
    if (node.props?.className) {
      classes.add(node.props.className)
      if (node.props.className.split(' ').includes('pa-agentRow')) agentRowCount += 1
    }
    if (typeof node.type === 'string') tags.add(node.type)
    if (node.type === 'details') details.push(node)
    if (node.type === 'button') buttons.push(node)
    if (node.type === 'li' && node.props?.className === 'pa-taskTitle') taskTitles.push(textOf(node))
    for (const child of node.children || []) walk(child)
  }
  const textOf = (node) => {
    if (node === null || node === undefined || node === false) return ''
    if (Array.isArray(node)) return node.map(textOf).join('')
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (typeof node !== 'object') return ''
    return (node.children || []).map(textOf).join('')
  }
  walk(tree)
  const classList = [...classes].flatMap(value => value.split(' '))
  assert.equal(agentRowCount, 3)
  assert.equal(details.length, 3, 'the lead and every worker stay listed and expandable')
  for (const detail of details) {
    assert.equal(detail.props.open, undefined, 'task title lists must start collapsed')
  }
  assert.deepEqual(taskTitles, [
    '实现功能 A',
    '补充测试接口',
    '审查工作 B',
    '实现功能 A',
    '补充测试接口',
    '审查工作 B',
  ])
  assert.ok(tags.has('ul') && tags.has('li'), 'expanded history must be a title list')
  assert.ok(texts.includes('lead') && texts.includes('runner') && texts.includes('reviewer'))
  assert.ok(!texts.includes('完整任务 A') && !texts.includes('完整任务 B'))
  assert.ok(!tags.has('select'), 'read-only team view must not render role/model selectors')
  assert.equal(buttons.length, 2, 'each non-lead Worker must have one conversation action')
  assert.ok(buttons.every(button => button.props['data-project-agent-open'] === ''))
  assert.equal(tree.props['data-project-team-section'], '')
  assert.match(texts.join('\n'), /aside\[data-session-panel\]:has\(\[data-project-team-section\]\) > \[data-session-panel-section="subagents"\]/)
  buttons[0].props.onClick({
    preventDefault() {},
    stopPropagation() {},
  })
  assert.equal(openCalls.length, 1)
  assert.equal(dismissedOverlay, 1, 'opening a Worker chat dismisses the Session panel overlay')
  assert.deepEqual(openCalls[0], {
    parentSessionId: 'root-session',
    childSessionId: 'running-1',
    mode: 'continuable',
  })
  for (const forbidden of ['pa-memberControls', 'pa-teamHint', 'pa-teamEmpty', 'pa-select']) {
    assert.ok(!classList.includes(forbidden), `unexpected configuration or hint class ${forbidden}`)
  }
  assert.ok(!texts.includes('team.hint'))
  assert.ok(!texts.includes('team.applyHint'))
})

test('client locale dictionaries define every literal translate key', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile(clientPath, 'utf8'))
  const used = new Set([...source.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]))
  const zhBlock = source.match(/const zh = \{([\s\S]*?)\n    \}\n\n    const en = \{([\s\S]*?)\n    \}\n\n    const CSS/)?.[1] ?? ''
  const enBlock = source.match(/const zh = \{([\s\S]*?)\n    \}\n\n    const en = \{([\s\S]*?)\n    \}\n\n    const CSS/)?.[2] ?? ''
  const keysOf = block => new Set([...block.matchAll(/^\s*'([^']+)':/gm)].map(match => match[1]))
  const zhKeys = keysOf(zhBlock)
  const enKeys = keysOf(enBlock)
  for (const key of used) {
    assert.ok(zhKeys.has(key), `missing zh key: ${key}`)
    assert.ok(enKeys.has(key), `missing en key: ${key}`)
  }
})
