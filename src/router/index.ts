import { createRouter, createWebHistory } from 'vue-router'

const routes = [
  {
    path: '/',
    redirect: '/connections',
  },
  {
    path: '/connections',
    name: 'connections',
    meta: { titleKey: 'pages.connections.title' },
    component: () => import('@/pages/ConnectionsPage.vue'),
  },
  {
    path: '/transfer',
    name: 'transfer',
    meta: { titleKey: 'transfer.title' },
    component: () => import('@/pages/TransferPage.vue'),
  },
  {
    path: '/data-studio',
    name: 'data-studio',
    meta: { titleKey: 'dataStudio.title' },
    component: () => import('@/pages/DataStudioPage.vue'),
  },
  {
    path: '/queries',
    name: 'queries',
    meta: { titleKey: 'pages.queries.title' },
    component: () => import('@/pages/QueriesPage.vue'),
  },
  {
    path: '/history',
    name: 'history',
    meta: { titleKey: 'pages.history.title' },
    component: () => import('@/pages/HistoryPage.vue'),
  },
  {
    path: '/settings',
    name: 'settings',
    meta: { titleKey: 'pages.settings.title' },
    component: () => import('@/pages/SettingsPage.vue'),
  },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
})
