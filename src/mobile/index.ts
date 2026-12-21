import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { lang } from '@/lang'
import { appRoutes } from '@/router/routes'
import MobileApp from './MobileApp.vue'
import './mobile.css'

export const mountMobile = (os: string): void => {
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute(
      'content',
      'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
    )
  const router = createRouter({
    history: createMemoryHistory(),
    routes: appRoutes({
      'connections': () => import('./MobileConnections.vue'),
      'queries': () => import('./QueryLanding.vue'),
      'data-studio': () => import('./StudioAvailability.vue'),
      'history': () => import('./MobileHistory.vue'),
      'settings': () => import('./MobileSettings.vue'),
    }),
  })
  // Only allowlisted preferences and connection metadata survive a mobile session.
  createApp(MobileApp, { os }).use(lang).use(createPinia()).use(router).mount('#app')
}
