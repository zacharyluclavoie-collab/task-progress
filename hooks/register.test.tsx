import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'task-progress',
  component: 'Pane',
  requestId: 'task-progress',
  props: {
    title: 'Progress',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('the bar follows finished steps and shows an ETA', async ($, on) => {
  let t = 1_000_000
  on('clock.now', () => ({ value: t }))
  on('command.register', () => ({ value: { command: 'task-progress' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let n = 0
  on('tool.call', (_, e) =>
    e.tool === 'TaskCreate'
      ? { result: { task: { id: String(++n), subject: e.subject } } }
      : { result: { success: true } },
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: 'a' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'B', description: 'b' })
  t += 60_000
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /ETA 1m/ })).toBeTruthy()
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`the band draws on ${surface}`, async ($, on) => {
    on('clock.now', () => ({ value: 1_000_000 }))
    const ui = await $.ui.mount({
      plugin: 'task-progress',
      component: 'AbovePrompt',
      surface,
      props: { hasSurvey: false, isCollapsed: false },
    } as any)
    expect(await ui.find({ type: 'Text', text: /Waiting for a task/ })).toBeTruthy()
    await ui.unmount()
  })
}

test('an ETA shows before the first step finishes, and the end says done', async ($, on) => {
  let t = 5_000_000
  on('clock.now', () => ({ value: t }))
  on('command.register', () => ({ value: { command: 'task-progress' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let n = 0
  on('tool.call', (_, e) =>
    e.tool === 'TaskCreate'
      ? { result: { task: { id: String(++n), subject: e.subject } } }
      : { result: { success: true } },
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: 'a' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'B', description: 'b' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
  t += 10_000
  // The live clock tick stands in here: any task event stamps the time.
  await $.tool.call({ tool: 'TaskUpdate', taskId: '2', subject: 'B' })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({
      plugin: 'task-progress',
      component: 'AbovePrompt',
      surface,
      props: { hasSurvey: false, isCollapsed: false },
    } as any)
    expect(await ui.find({ type: 'Text', text: /ETA ~/ })).toBeTruthy()
    await ui.unmount()
  }

  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '2', status: 'completed' })
  const ui = await $.ui.mount({
    plugin: 'task-progress',
    component: 'AbovePrompt',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false },
  } as any)
  expect(await ui.find({ type: 'Text', text: /Done in/ })).toBeTruthy()
  await ui.unmount()
})
