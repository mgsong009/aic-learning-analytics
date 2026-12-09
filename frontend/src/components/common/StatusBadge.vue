<script setup>
import { scoreTone } from '@/utils/score'

defineProps({ score: { type: Number, default: null } })

const labels = { pending: '대기', excellent: 'Excellent', good: 'Good', average: 'Average', risk: 'Risk' }
</script>

<template>
  <span class="status-badge" :class="`status-${scoreTone(score)}`">
    {{ labels[scoreTone(score)] }}
  </span>
</template>
