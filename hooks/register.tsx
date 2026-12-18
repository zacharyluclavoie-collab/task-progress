import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Board, Step } from '../types'

const PANE = 'task-progress'
const EMPTY: Board = { steps: [], startedAt: 0 }
const board = atom({ plugin: 'task-progress', key: 'board' } as const, EMPTY)
const clockNow = atom({ plugin: 'task-progress', key: 'now' } as const, 0)

const allDone = (b: Board) =>
  b.steps.length > 0 && b.steps.every(s => s.status === 'completed')

const fmt = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** Remaining ms, or null while there is nothing to base a guess on. */
const eta = (b: Board, now: number): number | null => {
  const done = b.steps.filter(s => s.status === 'completed')
  const left = b.steps.length - done.length
  if (left === 0) return 0
  if (done.length === 0 || b.startedAt === 0) return null
  const lastDone = Math.max(...done.map(s => s.doneAt))
  const perStep = (lastDone - b.startedAt) / done.length
  const spentOnCurrent = Math.max(0, now - lastDone)
  // The step in progress has already used some of its share.
  return Math.max(0, left * perStep - spentOnCurrent)
}

const statusLine = (b: Board, now: number): string => {
  const total = b.steps.length
  if (total === 0) return 'Task progress: no task yet'
  const done = b.steps.filter(s => s.status === 'completed').length
  const pct = Math.round((done / total) * 100)
  const full = Math.round(pct / 10)
  const bar = '#'.repeat(full) + '-'.repeat(10 - full)
  const r = eta(b, now)
  const note =
    done === total ? 'done'
    : r === null ? 'ETA estimating'
    : r < 1000 ? 'ETA any moment'
    : `ETA ~${fmt(r)}`
  return `[${bar}] ${pct}% (${done}/${total}) - ${note}`
}

const refresh = async ($: any) => {
  const b = await read($, board)
  $.ui.status(statusLine(b, await $.clock.now()))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'task-progress',
      description: 'Show the task progress pane (bar and ETA)',
    })
    await refresh($)
    $.clock.every(1000, async () => {
      const b = await read($, board)
      if (b.steps.length > 0 && !allDone(b)) {
        const t = await $.clock.now()
        await update($, clockNow, () => t)
        await refresh($)
      }
    })

    return next(e)
  })

  on('command.run', { command: 'task-progress' }, async $ => {
    const r = await $.ui.open({ id: PANE, title: 'Progress' })

    return {
      text: r.isPlaced
        ? 'Progress pane opened.'
        : `This screen has no room for a pane (${(r as any).reason}). Progress shows in the status line under the prompt.`,
    }
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    const task = (ran as any).result?.task as
      | { id: string; subject: string }
      | undefined
    if (ran.deny !== undefined || ran.isError || !task) return ran
    const now = await $.clock.now()
    await update($, board, b => {
      // A new task after a finished list starts a fresh one.
      const base = allDone(b) ? EMPTY : b
      const step: Step = {
        id: task.id,
        subject: task.subject,
        status: 'pending',
        doneAt: 0,
      }
      return {
        steps: [...base.steps, step],
        startedAt: base.startedAt || now,
      }
    })
    await update($, clockNow, () => now)
    await refresh($)

    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError) return ran
    const now = await $.clock.now()
    const status = e.status === 'deleted' ? undefined : e.status
    const isDeleted = e.status === 'deleted'
    await update($, board, b => {
      if (isDeleted) {
        return { ...b, steps: b.steps.filter(s => s.id !== e.taskId) }
      }
      return {
        ...b,
        steps: b.steps.map(s =>
          s.id !== e.taskId
            ? s
            : {
                ...s,
                subject: e.subject ?? s.subject,
                status: status ?? s.status,
                doneAt:
                  status === 'completed'
                    ? s.doneAt || now
                    : status
                      ? 0
                      : s.doneAt,
              },
        ),
      }
    })
    await update($, clockNow, () => now)
    await refresh($)

    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError) return ran
    const now = await $.clock.now()
    await update($, board, b => {
      const old = new Map(b.steps.map(s => [s.id, s]))
      const steps: Step[] = e.todos.map(t => {
        const before = old.get(t.content)
        return {
          id: t.content,
          subject: t.content,
          status: t.status,
          doneAt:
            t.status === 'completed' ? (before?.doneAt || now) : 0,
        }
      })
      const fresh = b.steps.length === 0 || allDone(b)
      return { steps, startedAt: fresh ? now : b.startedAt }
    })
    await update($, clockNow, () => now)
    await refresh($)

    return ran
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const b = await read($, board)
    const stored = await read($, clockNow)
    const now = stored || (await $.clock.now())
    const isTerm = e.surface === 'terminal'
    const total = b.steps.length
    const done = b.steps.filter(s => s.status === 'completed').length
    const pct = total === 0 ? 0 : Math.round((done / total) * 100)
    const remaining = total === 0 ? null : eta(b, now)

    let note: string
    if (total === 0) note = 'No task yet'
    else if (done === total) note = 'Done'
    else if (remaining === null) note = 'ETA: estimating...'
    else if (remaining < 1000) note = 'ETA: any moment now'
    else note = `ETA: ~${fmt(remaining)} left`

    return (
      <Box gap="sm" alignItems="center">
        <Text bold>{pct}%</Text>
        <Box
          width={isTerm ? 30 : 40}
          height={isTerm ? 1 : 0.3}
          backgroundColor={isTerm ? 'userMessageBackground' : 'promptBorder'}
        >
          <Box
            width={`${pct}%`}
            height={isTerm ? 1 : 0.3}
            backgroundColor="success"
          />
        </Box>
        <Text dimColor>
          {total > 0 ? `${done}/${total} steps - ` : ''}
          {note}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Progress } = $.ui.resolve(e)
    const b = await read($, board)
    const stored = await read($, clockNow)
    const now = stored || (await $.clock.now())

    if (b.steps.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No task list yet. A bar shows here once Claude makes one.</Text>
        </Box>
      )
    }

    const done = b.steps.filter(s => s.status === 'completed').length
    const total = b.steps.length
    const pct = Math.round((done / total) * 100)
    const remaining = eta(b, now)
    const current = b.steps.find(s => s.status === 'in_progress')

    let etaText: string
    if (done === total) {
      const lastDone = Math.max(...b.steps.map(s => s.doneAt))
      etaText = `Finished in ${fmt(lastDone - b.startedAt)}`
    } else if (remaining === null) {
      etaText = 'ETA: estimating after the first step'
    } else if (remaining < 1000) {
      etaText = 'ETA: any moment now'
    } else {
      etaText = `ETA: about ${fmt(remaining)} left`
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Progress
          label={current ? current.subject : 'Task progress'}
          value={done}
          max={total}
          valueText={`${pct}%  (${done}/${total})`}
        />
        <Text bold>{etaText}</Text>
        <Text dimColor>Elapsed: {fmt(now - b.startedAt)}</Text>
        <Box flexDirection="column">
          {b.steps.map(s => (
            <Text dimColor={s.status === 'completed'}>
              {s.status === 'completed' ? '[x]' : s.status === 'in_progress' ? '[>]' : '[ ]'} {s.subject}
            </Text>
          ))}
        </Box>
      </Box>
    )
  })
}
