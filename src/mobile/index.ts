import { createApp } from 'vue'
import { lang } from '@/lang'
import MobileApp from './MobileApp.vue'
import './mobile.css'

export const mountMobile = (os: string): void => {
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute(
      'content',
      'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
    )
  createApp(MobileApp, { os }).use(lang).mount('#app')
}
