// Static demo backend: serves recorded fixtures through a custom axios adapter.
// Only loaded when import.meta.env.VITE_DEMO === 'true' (see src/main.js).
import { AxiosError } from 'axios'

export const DEMO_BLOCKED_MESSAGE = '데모 모드에서는 분석 실행이 비활성화되어 있습니다'

// One bundle per role, recorded by scripts/record-demo-fixtures.mjs.
const bundleLoaders = {
  student: () => import('./fixtures/student.json'),
  teacher: () => import('./fixtures/teacher.json'),
  admin: () => import('./fixtures/admin.json'),
}
const bundles = {}

async function loadBundle(role) {
  if (!bundleLoaders[role]) return null
  if (!bundles[role]) bundles[role] = (await bundleLoaders[role]()).default
  return bundles[role]
}

// Must stay in sync with fixtureKey() in scripts/record-demo-fixtures.mjs.
function fixtureKey(path, params = {}) {
  const query = Object.keys(params)
    .filter((key) => params[key] !== '' && params[key] !== null && params[key] !== undefined)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
  return `GET ${path}${query ? `?${query}` : ''}`
}

function splitUrl(config) {
  const url = new URL(config.url || '', 'http://demo.local')
  const params = { ...Object.fromEntries(url.searchParams), ...(config.params || {}) }
  return { path: url.pathname.replace(/^\/api\/v1/, '') || '/', params }
}

function parseBody(data) {
  if (!data) return {}
  if (typeof data === 'string') {
    try { return JSON.parse(data) } catch { return {} }
  }
  return data
}

function clone(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value))
}

function respond(config, status, data) {
  const response = { data: clone(data), status, statusText: String(status), headers: {}, config, request: {} }
  if (status >= 200 && status < 300) return response
  const code = status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST
  const message = data?.detail || `Request failed with status code ${status}`
  const error = new AxiosError(message, code, config, response.request, response)
  if (status === 403 && data?.demo) error.isDemoBlocked = true
  return Promise.reject(error)
}

// Teacher list queries with a search term (or any other unrecorded combination)
// are answered from the full class list, mirroring the backend's filtering.
function teacherStudentsFallback(fixtures, params) {
  const all = fixtures[fixtureKey('/teacher/students', { sort: 'aic_desc', page: 1, per_page: 1000 })]
  if (!all) return null
  const search = String(params.search || '').toLowerCase()
  let students = (all.students || []).filter((student) => (
    (!search || student.name.toLowerCase().includes(search) || student.user_id_str.includes(search))
    && (!params.status || student.status === params.status)
  ))
  const sort = String(params.sort || 'aic_desc')
  const key = sort.includes('aic') ? 'aic' : 'name'
  const direction = sort.includes('desc') ? -1 : 1
  students = [...students].sort((a, b) => {
    const left = a[key] ?? 0
    const right = b[key] ?? 0
    return (left > right ? 1 : left < right ? -1 : 0) * direction
  })
  const page = Number(params.page) || 1
  const perPage = Number(params.per_page) || 20
  return { total: students.length, students: students.slice((page - 1) * perPage, page * perPage) }
}

const savedFeedback = {}

async function handleGet(config, path, params) {
  const role = path.split('/')[1]
  const bundle = await loadBundle(role)
  if (!bundle) return respond(config, 404, { detail: 'Not available in demo mode' })
  const key = fixtureKey(path, params)
  if (key in bundle.fixtures) {
    const data = clone(bundle.fixtures[key])
    // Feedback saved during this session shows up on the student detail page.
    const studentMatch = path.match(/^\/teacher\/students\/(\d+)$/)
    if (studentMatch && savedFeedback[studentMatch[1]]) data.teacher_feedback = savedFeedback[studentMatch[1]]
    return respond(config, 200, data)
  }
  if (path === '/teacher/students') {
    const data = teacherStudentsFallback(bundle.fixtures, params)
    if (data) return respond(config, 200, data)
  }
  return respond(config, 404, { detail: 'Not available in demo mode' })
}

let feedbackId = 1000

async function handleWrite(config, method, path) {
  const body = parseBody(config.data)
  if (method === 'post' && path === '/auth/login') {
    const bundle = await loadBundle(body.role)
    if (!bundle) return respond(config, 401, { detail: 'Unknown demo role' })
    return respond(config, 200, {
      access_token: `demo-token-${body.role}`,
      token_type: 'bearer',
      user: bundle.user,
    })
  }
  if (method === 'post' && path === '/auth/refresh') {
    // Keep whatever token the persisted session already has.
    const current = String(config.headers?.Authorization || '').replace(/^Bearer\s+/, '')
    return respond(config, 200, { access_token: current || 'demo-token', token_type: 'bearer' })
  }
  if (method === 'post' && path === '/auth/logout') {
    return respond(config, 200, { ok: true })
  }
  if (method === 'post' && path === '/teacher/feedback') {
    feedbackId += 1
    const now = new Date().toISOString()
    if (body.student_id) {
      savedFeedback[body.student_id] = { content: body.content || '', updated_at: now.slice(0, 10) }
    }
    return respond(config, 200, { id: feedbackId, created_at: now.slice(0, 19) })
  }
  // Submissions, benchmark runs, reprocessing and anything else that would run analysis.
  return respond(config, 403, { detail: DEMO_BLOCKED_MESSAGE, demo: true })
}

export async function demoAdapter(config) {
  const method = (config.method || 'get').toLowerCase()
  const { path, params } = splitUrl(config)
  // A short delay keeps loading states visible, like a real backend would.
  await new Promise((resolve) => setTimeout(resolve, 80))
  if (method === 'get') return handleGet(config, path, params)
  return handleWrite(config, method, path)
}

export function installDemoAdapter(instance) {
  instance.defaults.adapter = demoAdapter
}
