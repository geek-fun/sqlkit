import { createRouter, createWebHistory } from 'vue-router'
import { appRoutes } from './routes'

export const router = createRouter({
  history: createWebHistory(),
  routes: appRoutes({
    'connections': () => import('@/pages/ConnectionsPage.vue'),
    'transfer': () => import('@/pages/TransferPage.vue'),
    'data-studio': () => import('@/pages/DataStudioPage.vue'),
    'queries': () => import('@/pages/QueriesPage.vue'),
    'history': () => import('@/pages/HistoryPage.vue'),
    'settings': () => import('@/pages/SettingsPage.vue'),
  }),
})
