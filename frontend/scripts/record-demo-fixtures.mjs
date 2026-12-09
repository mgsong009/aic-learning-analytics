#!/usr/bin/env node
/**
 * Record the JSON fixtures that power the static demo build (VITE_DEMO=true).
 *
 * It logs in as one student, one teacher and the admin, issues every GET the
 * frontend can make for those roles, and writes one bundle per role to
 * src/demo/fixtures/{student,teacher,admin}.json. Only GET requests are sent
 * (plus the three logins); nothing is written to the backend.
 *
 * Requirements: a running stack with the seeded demo database, e.g.
 *   docker compose up -d   (nginx on http://localhost, /api/* -> FastAPI)
 *
 * Usage (from frontend/):
 *   node scripts/record-demo-fixtures.mjs
 *   DEMO_API_BASE=http://localhost:8000/api/v1 node scripts/record-demo-fixtures.mjs
 *
 * Optional env: DEMO_API_BASE (default http://localhost/api/v1),
 *   DEMO_STUDENT / DEMO_TEACHER / DEMO_ADMIN as "user_id:password"
 *   (defaults: the seeded student_012, teacher_kim and admin accounts).
 *
 * Fixture keys are "GET <path>[?<sorted non-empty params>]", matching
 * src/demo/adapter.js. Tokens are never stored; the script fails if a
 * response contains an e-mail address outside the fake seed domains.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = (process.env.DEMO_API_BASE || 'http://localhost/api/v1').replace(/\/$/, '')
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'demo', 'fixtures')

function account(envName, fallback) {
  const [userId, ...rest] = (process.env[envName] || fallback).split(':')
  return { userId, password: rest.join(':') }
}

const ACCOUNTS = {
  student: account('DEMO_STUDENT', 'student_012:password123'),
  teacher: account('DEMO_TEACHER', 'teacher_kim:password123'),
  admin: account('DEMO_ADMIN', 'admin:admin1234'),
}

const ASSIGNMENT_IDS = [1, 2, 3, 4, 5]
const STUDENT_PAGE_SIZE = 15 // TeacherStudentsView perPage
const STUDENT_STATUSES = ['', 'excellent', 'good', 'average', 'risk']
const STUDENT_SORTS = ['aic_desc', 'aic_asc']
const BENCHMARK_LIST_LIMIT = 30 // adminAnalysisStore.fetchRuns

// Must stay in sync with fixtureKey() in src/demo/adapter.js.
export function fixtureKey(path, params = {}) {
  const query = Object.keys(params)
    .filter((key) => params[key] !== '' && params[key] !== null && params[key] !== undefined)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
  return `GET ${path}${query ? `?${query}` : ''}`
}

async function login(role) {
  const { userId, password } = ACCOUNTS[role]
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user_id: userId, password, role }),
  })
  if (!res.ok) throw new Error(`login ${role} failed: HTTP ${res.status}`)
  const data = await res.json()
  return { token: data.access_token, user: data.user }
}

function recorder(token) {
  const fixtures = {}
  async function get(path, params = {}, { optional = false } = {}) {
    const url = new URL(`${API}${path}`)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) {
      if (optional) {
        console.warn(`  skip ${fixtureKey(path, params)} (HTTP ${res.status})`)
        return null
      }
      throw new Error(`${fixtureKey(path, params)} failed: HTTP ${res.status}`)
    }
    const data = await res.json()
    fixtures[fixtureKey(path, params)] = data
    return data
  }
  return { fixtures, get }
}

async function recordStudent() {
  const { token, user } = await login('student')
  const { fixtures, get } = recorder(token)
  await get('/student/dashboard')
  await get('/student/assignments')
  await get('/student/growth')
  for (const id of ASSIGNMENT_IDS) {
    await get(`/student/assignments/${id}`, {}, { optional: true })
    await get(`/student/feedback/${id}`, {}, { optional: true })
  }
  return { user, fixtures }
}

async function recordTeacher() {
  const { token, user } = await login('teacher')
  const { fixtures, get } = recorder(token)
  await get('/teacher/dashboard')
  await get('/teacher/assignments')
  await get('/teacher/risk-students')
  await get('/teacher/analytics/advanced')
  await get('/teacher/statistics/validation')
  for (const id of ASSIGNMENT_IDS) {
    await get(`/teacher/analytics/assignment/${id}`, {}, { optional: true })
  }

  // Every list variant the students view can request without a search term.
  for (const status of STUDENT_STATUSES) {
    for (const sort of STUDENT_SORTS) {
      let page = 1
      let pages = 1
      do {
        const data = await get('/teacher/students', {
          search: '', status, sort, page, per_page: STUDENT_PAGE_SIZE,
        })
        pages = Math.max(1, Math.ceil((data.total || 0) / STUDENT_PAGE_SIZE))
        page += 1
      } while (page <= pages)
    }
  }
  // The unfiltered class list: the adapter filters it client-side for searches,
  // and it gives every student id for the detail pages.
  const all = await get('/teacher/students', { sort: 'aic_desc', page: 1, per_page: 1000 })
  for (const student of all.students || []) {
    await get(`/teacher/students/${student.id}`, {}, { optional: true })
  }
  return { user, fixtures }
}

async function recordAdmin() {
  const { token, user } = await login('admin')
  const { fixtures, get } = recorder(token)
  await get('/admin/dashboard')

  const latest = await get('/admin/analysis-runs/latest', {}, { optional: true })
  const runId = latest?.runId || latest?.run_id
  if (runId) {
    for (const part of ['quality', 'pipeline-steps', 'runtime']) {
      await get(`/admin/analysis-runs/${runId}/${part}`, {}, { optional: true })
    }
  }

  const list = await get('/admin/benchmarks', { limit: BENCHMARK_LIST_LIMIT })
  const runs = list.runs || []
  for (const run of runs) await get(`/admin/benchmarks/${run.run_id}`, {}, { optional: true })
  // The view defaults to baseline = 2nd newest completed, optimized = newest.
  const completed = runs.filter((run) => run.status === 'completed').map((run) => run.run_id)
  for (let i = 0; i < completed.length; i += 1) {
    for (let j = 0; j < completed.length; j += 1) {
      if (i === j) continue
      await get('/admin/benchmarks/compare', {
        baselineRunId: completed[i], optimizedRunId: completed[j],
      }, { optional: true })
    }
  }
  return { user, fixtures }
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const ALLOWED_EMAIL_DOMAINS = ['aic.edu', 'aic.local']

function assertSafe(role, text) {
  if (/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(text)) {
    throw new Error(`${role} fixtures contain something that looks like a JWT`)
  }
  for (const email of text.match(EMAIL_RE) || []) {
    const domain = email.split('@')[1].toLowerCase()
    if (!ALLOWED_EMAIL_DOMAINS.some((ok) => domain === ok || domain.endsWith(`.${ok}`))) {
      throw new Error(`${role} fixtures contain a non-seed e-mail address: ${email}`)
    }
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const recorders = { student: recordStudent, teacher: recordTeacher, admin: recordAdmin }
  let total = 0
  for (const [role, record] of Object.entries(recorders)) {
    console.log(`Recording ${role} fixtures from ${API} ...`)
    const bundle = await record()
    const text = `${JSON.stringify({ recorded_at: new Date().toISOString(), ...bundle })}\n`
    assertSafe(role, text)
    await writeFile(join(OUT_DIR, `${role}.json`), text)
    total += Buffer.byteLength(text)
    console.log(`  ${Object.keys(bundle.fixtures).length} responses, ${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB`)
  }
  console.log(`Done: ${(total / 1024).toFixed(1)} KiB in ${OUT_DIR}`)
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})
