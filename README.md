# task-progress

A Claude Code mod that shows how far along your current task is. It reads Claude's task list (TaskCreate, TaskUpdate and TodoWrite) and draws a 0-100% bar from the steps finished, with an ETA for when the task will finish.

It shows up as a row directly above the prompt box, as a text line in the status line, and as a side pane you can open with `/task-progress`. The ETA is the average time per finished step times the steps left, so it gets better as steps finish.

## Install

At the prompt of a terminal session:

```
/plugin install task-progress --marketplace zacharyluclavoie-collab/task-progress
```

From a shell:

```
claude plugin install task-progress --marketplace zacharyluclavoie-collab/task-progress
```

Answer `y` to add the marketplace, then pick a scope.
