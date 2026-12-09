<script setup>
import { ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const auth = useAuthStore()
const loadingRole = ref('')
const error = ref('')

const options = [
  { role: 'student', userId: 'student_012', label: '학생으로 둘러보기', mark: 'S', home: '/student/dashboard' },
  { role: 'teacher', userId: 'teacher_kim', label: '교사로 둘러보기', mark: 'T', home: '/teacher/dashboard' },
  { role: 'admin', userId: 'admin', label: '관리자로 둘러보기', mark: 'A', home: '/admin/dashboard' },
]

async function enter(option) {
  loadingRole.value = option.role
  error.value = ''
  try {
    // The demo adapter accepts any password and returns the recorded user.
    await auth.login(option.userId, '', option.role)
    await router.push(option.home)
  } catch {
    error.value = '데모 데이터를 불러오지 못했습니다.'
  } finally {
    loadingRole.value = ''
  }
}
</script>

<template>
  <div class="demo-login">
    <div class="dl-header">
      <h2 class="dl-title">데모 둘러보기</h2>
      <p class="dl-subtitle">비밀번호 없이 역할을 골라 예시 데이터로 체험하세요.</p>
    </div>

    <div v-if="error" class="dl-error">{{ error }}</div>

    <div class="dl-buttons">
      <button
        v-for="option in options"
        :key="option.role"
        class="dl-btn"
        :class="`dl-${option.role}`"
        type="button"
        :disabled="Boolean(loadingRole)"
        @click="enter(option)"
      >
        <span class="dl-mark">{{ option.mark }}</span>
        {{ loadingRole === option.role ? '불러오는 중...' : option.label }}
      </button>
    </div>

    <p class="dl-note">분석 실행(과제 제출, benchmark)은 데모에서 비활성화되어 있습니다.</p>

    <div class="dl-footer">
      <RouterLink to="/">← 홈으로 돌아가기</RouterLink>
    </div>
  </div>
</template>

<style scoped>
.dl-header {
  margin-bottom: var(--space-6);
}

.dl-title {
  color: var(--text-primary);
  font-size: var(--font-size-3xl);
  font-weight: 800;
  line-height: 1.2;
}

.dl-subtitle,
.dl-note {
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  margin-top: var(--space-1);
}

.dl-note {
  font-size: var(--font-size-xs);
  margin: var(--space-4) 0;
}

.dl-error {
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: #fee2e2;
  color: #b91c1c;
  font-size: var(--font-size-sm);
  margin-bottom: var(--space-4);
}

.dl-buttons {
  display: grid;
  gap: var(--space-3);
}

.dl-btn {
  min-height: 48px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-radius: 10px;
  font-size: var(--font-size-md);
  font-weight: 800;
  transition: transform var(--transition-fast), filter var(--transition-fast);
}

.dl-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(0.97);
}

.dl-btn:disabled {
  opacity: 0.68;
  cursor: not-allowed;
}

.dl-mark {
  width: 22px;
  height: 22px;
  display: inline-grid;
  place-items: center;
  border-radius: var(--radius-full);
  color: white;
  font-size: 11px;
}

.dl-student { background: var(--color-pi-pale); color: #1d4ed8; }
.dl-teacher { background: var(--color-ui-pale); color: #c2410c; }
.dl-admin { background: var(--color-gray-100); color: #1e3a5f; }
.dl-student .dl-mark { background: #1d4ed8; }
.dl-teacher .dl-mark { background: #c2410c; }
.dl-admin .dl-mark { background: #1e3a5f; }

.dl-footer {
  text-align: center;
}

.dl-footer a {
  color: var(--color-pi);
  font-size: var(--font-size-sm);
  font-weight: 700;
}
</style>
