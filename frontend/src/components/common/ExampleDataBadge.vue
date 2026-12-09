<script setup>
// Marks values that come from built-in example/reference data or fixed demo
// numbers rather than from the API, so they are never mistaken for real results.
defineProps({
  title: { type: String, default: '실제 분석 결과가 아닌 예시 데이터입니다.' },
})
</script>

<template>
  <span class="example-data-badge" :title="title">예시 데이터</span>
</template>

<style scoped>
.example-data-badge {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 2px var(--space-2);
  border: 1px dashed var(--color-warning);
  border-radius: var(--radius-full);
  background: var(--color-ui-pale);
  color: var(--color-gray-700);
  font-size: var(--font-size-xs);
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  vertical-align: middle;
}
</style>
