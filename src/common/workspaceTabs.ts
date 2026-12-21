// Both clients keep open order separate from focus history.
export type WorkspaceOrder = {
  workspaceIds: string[] | null
  recentWorkspaces: string[]
}

export function openWorkspace(order: WorkspaceOrder, id: string) {
  const ids = order.workspaceIds ?? []
  if (!ids.includes(id))
    order.workspaceIds = [...ids, id]
  focusWorkspace(order, id)
}

export function focusWorkspace(order: WorkspaceOrder, id: string | null) {
  order.recentWorkspaces = id
    ? [
        id,
        ...order.recentWorkspaces.filter(other => other !== id),
      ]
    : []
}

export function closeWorkspace(order: WorkspaceOrder, id: string) {
  const active = order.recentWorkspaces[0] === id
  order.workspaceIds = order.workspaceIds?.filter(other => other !== id) ?? []
  order.recentWorkspaces = order.recentWorkspaces.filter(other => other !== id)
  if (active)
    focusWorkspace(order, order.recentWorkspaces[0] ?? order.workspaceIds[0] ?? null)
}

export function neighborTab<T extends { id: number | string }>(tabs: T[], id: T['id']) {
  const index = tabs.findIndex(tab => tab.id === id)
  return tabs[index - 1] ?? tabs[index + 1]
}
