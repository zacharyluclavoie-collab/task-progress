export type Step = {
  id: string
  subject: string
  status: 'pending' | 'in_progress' | 'completed'
  /** ms since epoch when it was completed, else 0 */
  doneAt: number
}
export type Board = {
  steps: Step[]
  /** ms since epoch when the first step of this task list appeared; 0 if none */
  startedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'task-progress': { board: Board; now: number }
  }
}
