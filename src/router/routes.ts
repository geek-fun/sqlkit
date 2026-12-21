import type { RouteRecordRaw } from 'vue-router'

const titles = {
  'connections': 'pages.connections.title',
  'transfer': 'transfer.title',
  'data-studio': 'dataStudio.title',
  'queries': 'pages.queries.title',
  'history': 'pages.history.title',
  'settings': 'pages.settings.title',
}

export type AppPage = keyof typeof titles

export const appRoutes = (views: Partial<Record<AppPage, NonNullable<RouteRecordRaw['component']>>>): RouteRecordRaw[] => [
  { path: '/', redirect: '/connections' },
  ...Object.entries(views).map(([name, component]) => ({
    path: `/${name}`,
    name,
    meta: { titleKey: titles[name as AppPage] },
    component,
  })),
]
