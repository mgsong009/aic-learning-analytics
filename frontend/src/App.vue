<script setup>
import { defineAsyncComponent } from 'vue'

// Only the demo build (VITE_DEMO=true) ships the banner; normal builds drop it.
const DemoBanner = import.meta.env.VITE_DEMO === 'true'
  ? defineAsyncComponent(() => import('@/demo/DemoBanner.vue'))
  : null
</script>

<template>
  <component :is="DemoBanner" v-if="DemoBanner" />
  <RouterView />
</template>
