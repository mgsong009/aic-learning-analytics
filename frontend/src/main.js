import { createApp } from 'vue'
import { createPinia } from 'pinia'
import piniaPersistedstate from 'pinia-plugin-persistedstate'
import App from './App.vue'
import router from './router'
import { api, setSessionEndHandler } from './api'
import '@/assets/design-system.css'

const pinia = createPinia()
pinia.use(piniaPersistedstate)

setSessionEndHandler(() => router.push('/login'))

const app = createApp(App)
app.use(pinia)
app.use(router)

if (import.meta.env.VITE_DEMO === 'true') {
  // Static demo: answer API calls from recorded fixtures. Removed from normal builds.
  import('./demo/adapter').then(({ installDemoAdapter }) => {
    installDemoAdapter(api)
    app.mount('#app')
  })
} else {
  app.mount('#app')
}
