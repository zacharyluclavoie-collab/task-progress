import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Board, Step } from '../types'

const PANE = 'task-progress'
const EMPTY: Board = { steps: [], startedAt: 0 }
const board = atom({ plugin: 'task-progress', key: 'board' } as const, EMPTY)
const clockNow = atom({ plugin: 'task-progress', key: 'now' } as const, 0)

const TICK_MS = 100
const CELEBRATE_MS = 4000
const DEFAULT_STEP_MS = 15000

// ---------- small helpers ----------

const allDone = (b: Board) =>
  b.steps.length > 0 && b.steps.every(s => s.status === 'completed')

const hex = (c: string): [number, number, number] => [
  parseInt(c.slice(1, 3), 16),
  parseInt(c.slice(3, 5), 16),
  parseInt(c.slice(5, 7), 16),
]
const mix = (a: string, b: string, t: number): string => {
  const k = Math.min(1, Math.max(0, t))
  const x = hex(a)
  const y = hex(b)
  const c = (i: number) =>
    Math.round((x[i] ?? 0) + ((y[i] ?? 0) - (x[i] ?? 0)) * k)
      .toString(16)
      .padStart(2, '0')
  return `#${c(0)}${c(1)}${c(2)}`
}
// violet -> cyan -> green, by position along the track
const ramp = (t: number): string =>
  t < 0.5
    ? mix('#8b5cf6', '#22d3ee', t * 2)
    : mix('#22d3ee', '#34d399', (t - 0.5) * 2)

const fmt = (ms: number): string => {
  const s = Math.max(0, ms) / 1000
  if (s < 10) return `${s.toFixed(1)}s`
  if (s < 60) return `${Math.round(s)}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(Math.round(s % 60)).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

// ---------- the numbers ----------

type View = {
  total: number
  done: number
  current: Step | undefined
  /** where the bar wants to be, 0..1, creeping inside the current step */
  target: number
  /** ms left; null when nothing is known yet */
  etaMs: number | null
  /** true when the ETA is a first guess (no step finished yet) */
  isGuess: boolean
  elapsed: number
  finishedAt: number
}

const lastDoneAt = (b: Board) =>
  Math.max(0, ...b.steps.filter(s => s.status === 'completed').map(s => s.doneAt))

const view = (b: Board, now: number): View => {
  const total = b.steps.length
  const done = b.steps.filter(s => s.status === 'completed').length
  const current = b.steps.find(s => s.status === 'in_progress')
  const lastDone = lastDoneAt(b)
  const elapsed = b.startedAt ? Math.max(0, now - b.startedAt) : 0
  const finishedAt = done === total && total > 0 ? lastDone : 0

  if (total === 0) {
    return { total, done, current, target: 0, etaMs: null, isGuess: false, elapsed, finishedAt }
  }
  if (done === total) {
    return { total, done, current, target: 1, etaMs: 0, isGuess: false, elapsed: lastDone - b.startedAt, finishedAt }
  }

  const stepStart = Math.max(lastDone, b.startedAt)
  const inStep = Math.max(0, now - stepStart)
  const left = total - done
  let avg = DEFAULT_STEP_MS
  let etaMs: number | null = null
  let isGuess = false

  if (done > 0) {
    avg = Math.max(500, (lastDone - b.startedAt) / done)
    etaMs = Math.max(avg * 0.2, left * avg - inStep)
  } else if (current && elapsed > 400) {
    // Nothing finished yet: assume the running step is about half done.
    avg = Math.max(2000, elapsed * 2)
    etaMs = Math.max(avg * 0.2, total * avg - elapsed)
    isGuess = true
  }

  const creep = current ? 0.9 * (1 - Math.exp(-inStep / avg)) : 0
  const target = Math.min(0.999, (done + creep) / total)

  return { total, done, current, target, etaMs, isGuess, elapsed, finishedAt }
}

// The bar's drawn position eases toward its target on every tick.
let shown = 0
let hasTicked = false

const etaLabel = (v: View, now: number): string => {
  if (v.total === 0) return 'Waiting for a task'
  if (v.done === v.total) return `Done in ${fmt(v.elapsed)}`
  if (v.etaMs === null) {
    const dots = '.'.repeat(1 + (Math.floor(now / 300) % 3))
    return `ETA calculating${dots}`
  }
  return `ETA ${v.isGuess ? '~' : ''}${fmt(v.etaMs)}`
}

const statusLine = (b: Board, now: number): string => {
  const v = view(b, now)
  if (v.total === 0) return 'Task progress: no task yet'
  const pct = Math.round((v.done / v.total) * 100)
  const full = Math.round(pct / 10)
  return `[${'#'.repeat(full)}${'-'.repeat(10 - full)}] ${pct}% (${v.done}/${v.total}) - ${etaLabel(v, now)}`
}

const refresh = async ($: any) => {
  const b = await read($, board)
  $.ui.status(statusLine(b, await $.clock.now()))
}

// ---------- drawing ----------

const SPARKS = ['✦', '✧', '·', '•', '*', '✶']
const SPARK_COLORS = ['#fbbf24', '#22d3ee', '#a78bfa', '#34d399', '#f472b6']
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

const sparkRow = (els: any, now: number, since: number, n: number) => {
  const { Box, Text } = els
  const age = now - since
  if (age > CELEBRATE_MS) return null
  const fade = age > CELEBRATE_MS - 1000
  const frame = Math.floor(now / 120)
  const items = []
  for (let i = 0; i < n; i++) {
    const roll = (frame * 7 + i * 13 + ((i * i) % 5)) % 11
    const glyph = roll < 6 ? SPARKS[(roll + i) % SPARKS.length] : ' '
    items.push(
      <Text color={SPARK_COLORS[(i + frame) % SPARK_COLORS.length]} dimColor={fade}>
        {glyph}
      </Text>,
    )
  }
  return <Box gap={0}>{items}</Box>
}

const Meter = (els: any, surface: string, v: View, now: number, cells: number) => {
  const { Box } = els
  const isTerm = surface === 'terminal'
  const glow = surface === 'desktop'
  const H = isTerm ? 1 : 0.55
  const frac = hasTicked ? shown : v.target
  const fillW = Math.max(0, Math.min(cells, cells * frac))
  const isDone = v.total > 0 && v.done === v.total
  const pulse = 0.5 + 0.5 * Math.sin(now / 260)
  const flash = isDone ? Math.min(1, (now - v.finishedAt) / 1200) : 0
  const track = isTerm ? 'userMessageBackground' : '#262633'

  const SEG = 14
  const segW = cells / SEG
  const segs = []
  for (let i = 0; i < SEG; i++) {
    const start = i * segW
    if (start >= fillW) break
    const w = Math.min(segW, fillW - start)
    const base = ramp((i + 0.5) / SEG)
    const color = isDone ? mix('#fbbf24', '#34d399', flash) : base
    segs.push(<Box width={w} height={H} backgroundColor={color} />)
  }

  const tip = isDone
    ? mix('#fde68a', '#34d399', flash)
    : mix(ramp(frac), '#ffffff', 0.35 + 0.35 * pulse)
  const shimmerW = 3
  const sweep = ((now % 1500) / 1500) * (fillW + shimmerW) - shimmerW
  const shimmerLeft = Math.max(0, Math.min(fillW - shimmerW, sweep))
  const mainColor = isDone ? mix('#fbbf24', '#34d399', flash) : ramp(frac)

  return (
    <Box mono width={cells} height={H} position="relative">
      {glow && fillW > 0 && (
        <Box
          position="absolute"
          top={0}
          left={0}
          width={fillW}
          height={H}
          blur={1.4 + 0.8 * pulse}
          backgroundColor={mainColor}
        />
      )}
      <Box position="absolute" top={0} left={0} width={cells} height={H} backgroundColor={track} />
      {fillW > 0 && (
        <Box position="absolute" top={0} left={0} width={fillW} height={H} flexDirection="row">
          {segs}
        </Box>
      )}
      {fillW > shimmerW && !isDone && (
        <Box
          position="absolute"
          top={0}
          left={shimmerLeft}
          width={shimmerW}
          height={H}
          backgroundColor={mix(mainColor, '#ffffff', 0.55)}
        />
      )}
      {fillW > 0.4 && (
        <Box
          position="absolute"
          top={0}
          left={Math.max(0, fillW - 0.6)}
          width={0.6}
          height={H}
          backgroundColor={tip}
        />
      )}
    </Box>
  )
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// ---------- the mod ----------

export const register: Register = on => {
  let inTick = false
  let tickCount = 0

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'task-progress',
      description: 'Show the task progress pane (bar and ETA)',
    })
    await refresh($)
    $.clock.every(TICK_MS, async () => {
      if (inTick) return
      inTick = true
      try {
        const b = await read($, board)
        const now = await $.clock.now()
        const v = view(b, now)
        const isRunning = v.total > 0 && v.done < v.total
        const isCelebrating = v.total > 0 && v.done === v.total && now - v.finishedAt < CELEBRATE_MS + 300
        if (v.total === 0) shown = 0
        if (isRunning || isCelebrating) {
          const diff = v.target - shown
          shown = Math.abs(diff) < 0.0005 ? v.target : shown + diff * 0.25
          hasTicked = true
          await update($, clockNow, () => now)
          tickCount += 1
          if (tickCount % 10 === 0) await refresh($)
        } else if (v.total > 0 && shown !== 1) {
          shown = 1
          await update($, clockNow, () => now)
          await refresh($)
        }
      } finally {
        inTick = false
      }
    })

    return next(e)
  })

  on('command.run', { command: 'task-progress' }, async $ => {
    const r = await $.ui.open({ id: PANE, title: 'Progress' })

    return {
      text: r.isPlaced
        ? 'Progress pane opened.'
        : `This screen has no room for a pane (${(r as any).reason}). Progress shows above the prompt and in the status line.`,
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
      if (base === EMPTY) shown = 0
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
          doneAt: t.status === 'completed' ? before?.doneAt || now : 0,
        }
      })
      const fresh = b.steps.length === 0 || allDone(b)
      if (fresh) shown = 0
      return { steps, startedAt: fresh ? now : b.startedAt }
    })
    await update($, clockNow, () => now)
    await refresh($)

    return ran
  })

  // The always-on row above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const b = await read($, board)
    const stored = await read($, clockNow)
    const now = stored || (await $.clock.now())
    const v = view(b, now)
    const surface = e.surface as string
    const isDone = v.total > 0 && v.done === v.total
    const frac = hasTicked ? shown : v.target
    const pct = v.total === 0 ? 0 : Math.round(frac * 100)
    const accent = isDone ? '#34d399' : v.total === 0 ? '#6b7280' : ramp(frac)
    const cells = surface === 'mobile' ? 20 : 44

    const sub =
      v.total === 0
        ? 'Starts when Claude makes a task list'
        : isDone
          ? `${v.total} of ${v.total} steps`
          : `${v.done}/${v.total} - ${v.current ? short(v.current.subject, 30) : 'next step'}`

    return (
      <Box gap="md" alignItems="center">
        <Box minWidth={5}>
          <Text bold color={accent}>
            {pct}%
          </Text>
        </Box>
        {Meter(els, surface, v, now, cells)}
        <Box flexDirection="column">
          <Box gap="sm" alignItems="center">
            <Text bold color={isDone ? '#34d399' : undefined}>
              {isDone ? '✓ ' : ''}
              {etaLabel(v, now)}
            </Text>
            {isDone && sparkRow(els, now, v.finishedAt, 10)}
          </Box>
          <Text dimColor>{sub}</Text>
        </Box>
      </Box>
    )
  })

  // The same thing, bigger, with every step, when a pane is opened.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const b = await read($, board)
    const stored = await read($, clockNow)
    const now = stored || (await $.clock.now())
    const v = view(b, now)
    const surface = e.surface as string

    if (v.total === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No task list yet. A bar shows here once Claude makes one.</Text>
        </Box>
      )
    }

    const isDone = v.done === v.total
    const frac = hasTicked ? shown : v.target
    const accent = isDone ? '#34d399' : ramp(frac)
    const spin = SPIN[Math.floor(now / 100) % SPIN.length]

    return (
      <Box flexDirection="column" gap={1}>
        <Box gap="md" alignItems="center">
          <Text bold size="heading" color={accent}>
            {Math.round(frac * 100)}%
          </Text>
          <Text bold>{etaLabel(v, now)}</Text>
          {isDone && sparkRow(els, now, v.finishedAt, 12)}
        </Box>
        {Meter(els, surface, v, now, Math.max(20, Math.min(60, (e.props.bodyColumns ?? 40) - 2)))}
        <Text dimColor>
          {v.done}/{v.total} steps - elapsed {fmt(v.elapsed)}
        </Text>
        <Box flexDirection="column">
          {b.steps.map(s => (
            <Text
              dimColor={s.status === 'completed'}
              color={s.status === 'in_progress' ? accent : undefined}
            >
              {s.status === 'completed' ? '✓' : s.status === 'in_progress' ? spin : '○'} {s.subject}
            </Text>
          ))}
        </Box>
      </Box>
    )
  })
}
