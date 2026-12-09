// Shared score helpers. Thresholds are kept exactly as each screen used them.

/** Convert an API value to a finite number, or null when it is not numeric. */
export function toScore(value) {
  // Number(null) and Number('') are 0; a missing score means "not analyzed", not 0.
  if (value == null || value === '') return null
  const next = Number(value)
  return Number.isFinite(next) ? next : null
}

/** Integer scores as-is, fractional scores with one decimal, fallback when missing. */
export function formatScore(value, fallback = '-') {
  const next = toScore(value)
  return next == null ? fallback : Number.isInteger(next) ? next : next.toFixed(1)
}

/** Grade tone used by teacher screens and StatusBadge (80 / 65 / 50). */
export function scoreTone(score) {
  if (score == null) return 'pending'
  if (score >= 80) return 'excellent'
  if (score >= 65) return 'good'
  if (score >= 50) return 'average'
  return 'risk'
}

export function scoreColor(score) {
  const tone = scoreTone(score)
  return {
    excellent: 'var(--color-oi)',
    good: 'var(--color-pi)',
    average: 'var(--color-ui)',
    risk: 'var(--color-danger)',
    pending: 'var(--text-muted)',
  }[tone]
}

/** Student hero grade (85 / 70 / 55). Differs from scoreTone; see README limitations. */
export function studentGrade(value) {
  const score = toScore(value)
  if (score == null) return { label: 'Pending', className: 'status-pending' }
  if (score >= 85) return { label: 'Excellent', className: 'status-excellent' }
  if (score >= 70) return { label: 'Good', className: 'status-good' }
  if (score >= 55) return { label: 'Average', className: 'status-average' }
  return { label: 'Needs Work', className: 'status-risk' }
}
