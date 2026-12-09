import { defineStore } from 'pinia'
import { api } from '@/api'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,        // { id, name, role, class_code }
    accessToken: null,
  }),
  getters: {
    isAuthenticated: (s) => !!s.accessToken,
  },
  actions: {
    async login(userId, password, role) {
      const { data } = await api.post('/auth/login', { user_id: userId, password, role })
      this.accessToken = data.access_token
      this.user = data.user
    },
    async refresh() {
      const { data } = await api.post('/auth/refresh')
      this.accessToken = data.access_token
    },
    async logout() {
      // Clear the local session first; the server call only drops the refresh cookie.
      // The token is passed explicitly because the request interceptor reads the store.
      const token = this.accessToken
      this.clearSession()
      const config = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
      try {
        await api.post('/auth/logout', null, config)
      } catch {}
    },
    clearSession() {
      this.accessToken = null
      this.user = null
    },
  },
  persist: true,
})
