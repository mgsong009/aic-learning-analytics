<script setup>
const REPO_URL = 'https://github.com/mgsong009/aic-learning-analytics#readme'
</script>

<template>
  <div class="demo-banner" role="status">
    <span>데모 모드 · 예시 데이터로 동작합니다 (백엔드 없음)</span>
    <a :href="REPO_URL" target="_blank" rel="noopener noreferrer">README 보기 ↗</a>
  </div>
</template>

<style>
:root {
  --demo-banner-height: 28px;
}

body {
  padding-top: var(--demo-banner-height);
}

/* Push the fixed/sticky layout chrome below the banner. */
.app-sidebar {
  top: var(--demo-banner-height) !important;
  min-height: calc(100vh - var(--demo-banner-height)) !important;
}

.app-header {
  top: var(--demo-banner-height) !important;
}
</style>

<style scoped>
.demo-banner {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 1000;
  height: var(--demo-banner-height);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 0 12px;
  background: #1e3a5f;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
}

.demo-banner span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.demo-banner a {
  color: #93c5fd;
  text-decoration: underline;
}
</style>
