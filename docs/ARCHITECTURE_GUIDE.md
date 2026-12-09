# 아키텍처 학습 가이드

이 문서는 완성된 시스템을 처음부터 끝까지 다시 이해하기 위한 공부용 안내서입니다. 다른 프로젝트에 재사용할 때와 면접에서 설명할 때 바로 쓸 수 있도록, 모든 설명에 근거 파일을 붙였습니다. 줄 번호는 이 문서를 작성한 시점 기준입니다. 프런트엔드 쪽은 수정이 잦으므로 함수 이름으로 찾는 편이 안전합니다.

기존 문서와의 관계:
- 전체 그림과 발표용 문구: `docs/SYSTEM_ARCHITECTURE.md`, `docs/deployment-architecture.md`
- 테이블 다이어그램: `docs/DB_ERD.md`(운영 MySQL), `docs/warehouse-erd.md`(PostgreSQL)
- ELT 운영 절차: `docs/WAREHOUSE_VALIDATION.md`

이 문서는 위 문서들이 다루지 않는 "코드가 실제로 어떻게 동작하는가"와 "알려진 한계"에 집중합니다.

---

## 1. 한눈에 보기

### 1.1 컨테이너 5개와 보조 컨테이너 2개

| 서비스 | 이미지/빌드 | 컨테이너 내부 포트 | 호스트 노출 | 역할 |
|---|---|---|---|---|
| `frontend` | `frontend/Dockerfile` (Vite 빌드 → nginx) | 80 | 로컬 `80:80` (`docker-compose.override.yml`) | SPA 정적 파일 제공, `/api/` 요청을 backend로 프록시 (`frontend/nginx.conf`) |
| `backend` | `backend/Dockerfile` (FastAPI) | 8000 | 없음 | 인증, 권한, 업무 API, 분석 작업 관리 |
| `pipeline` | `pipeline/Dockerfile` (FastAPI + SBERT) | 9000 | 없음 | 점수 계산 전용 서비스 (`POST /analyze`) |
| `db` | `mysql:8.0` | 3306 | 로컬 `13306` | 운영 데이터. 최초 기동 시 `db/init.sql` 실행 |
| `warehouse` | `postgres:16` | 5432 | 로컬 `5433` | 분석용 raw/stg/mart 테이블 |
| `elt` (보조) | `elt/Dockerfile` | 없음 | 없음 | `profiles: [tools]`라서 `up`으로는 뜨지 않고 `run`으로 한 번 실행 (`docker-compose.yml`의 `elt`) |
| `caddy` (보조, 운영) | `caddy:2-alpine` | 80/443 | `80`, `443` | HTTPS 종단, `frontend:80`으로 리버스 프록시 (`docker-compose.prod.yml`, `Caddyfile`) |

모든 서비스는 하나의 브리지 네트워크 `aic_internal`에 있고 서비스 이름으로 서로를 찾습니다. backend는 `DB_URL=...@db:3306`, `PIPELINE_URL=http://pipeline:9000` 환경변수로 연결됩니다 (`docker-compose.yml`의 `backend.environment`).

### 1.2 누가 누구와 통신하는가

```mermaid
flowchart LR
  B[브라우저] -->|HTTPS 443, 운영| C[caddy]
  B -->|HTTP 80, 로컬| F
  C -->|frontend:80| F[frontend<br/>nginx + Vue SPA]
  F -->|/api/* → backend:8000| BE[backend<br/>FastAPI]
  BE -->|SQLAlchemy async<br/>aiomysql| DB[(db<br/>MySQL 8)]
  BE -->|httpx POST /analyze| P[pipeline<br/>FastAPI + SBERT]
  E[elt<br/>1회 실행] -->|pymysql 읽기| DB
  E -->|psycopg 쓰기| W[(warehouse<br/>PostgreSQL 16)]
```

핵심 포인트:
- 브라우저는 backend나 pipeline에 직접 접근하지 않습니다. 같은 출처(origin)의 `/api/v1/...`만 호출하고, nginx가 `location /api/ { proxy_pass http://backend:8000; }`로 넘깁니다 (`frontend/nginx.conf`). 그래서 운영에서는 CORS 설정(`backend/app/main.py:8-14`)이 실제로는 거의 쓰이지 않습니다.
- pipeline은 DB를 모릅니다. 텍스트를 받아 점수만 돌려주는 순수 계산 서비스입니다 (`pipeline/app/main.py`).
- warehouse는 backend가 읽지 않습니다. 화면에 보이는 모든 수치는 운영 MySQL에서 나옵니다. warehouse는 외부 분석/BI용 사본입니다.

### 1.3 backend 내부 구조

`backend/app/main.py:16-21`에서 라우터 6개를 붙입니다.

| prefix | 파일 | 대상 |
|---|---|---|
| `/api/v1/auth` | `routers/auth.py` | 로그인, 토큰 갱신, 로그아웃 |
| `/api/v1/student` | `routers/student.py` | 학생 대시보드, 과제, 성장, 피드백 |
| `/api/v1/teacher` | `routers/teacher.py` | 교사 대시보드, 위험군, 고급 분석, 통계 검증 |
| `/api/v1` | `routers/submissions.py`, `routers/jobs.py` | 제출과 분석 작업 상태 |
| `/api/v1/admin` | `routers/admin.py` | 관리자 통계, 분석 실행 기록, 벤치마크 |

계층은 `routers/`(HTTP와 권한) → `services/`(업무 로직) → `models/db_models.py`(ORM) 순입니다. DB 세션은 `database.py`의 `get_db()` 의존성으로 요청마다 열립니다.

---

## 2. 요청 하나 따라가기

### 2.1 로그인과 토큰 갱신

1. `LoginView.vue`가 `useAuthStore().login(userId, password, role)`을 호출합니다 (`frontend/src/stores/auth.js`의 `login`). 요청은 `POST /api/v1/auth/login`입니다.
2. backend `login()`(`backend/app/routers/auth.py:20`)이 `users.user_id_str`로 사용자를 찾고 `verify_password()`(`services/auth_service.py:10`, passlib bcrypt)로 비밀번호를 확인합니다. 요청한 `role`과 DB의 role이 다르면 401입니다.
3. 토큰 두 개를 만듭니다. payload는 `{"sub", "role", "id", "name"}`입니다.
   - access token: `create_access_token()`(`auth_service.py:14`), 만료 `ACCESS_TOKEN_EXPIRE_MINUTES=30`(`config.py:19`), `type="access"`
   - refresh token: `create_refresh_token()`(`auth_service.py:22`), 만료 7일, `type="refresh"`
   - 서명은 HS256 + `JWT_SECRET`입니다. `decode_token()`(`auth_service.py:30`)은 `type` 필드까지 확인하므로 refresh token을 access 용도로 쓸 수 없습니다.
4. refresh token은 응답 본문이 아니라 쿠키로 내려갑니다 (`auth.py:54-62`): `httponly=True`, `samesite="lax"`, `path="/api/v1/auth/refresh"`, `secure=settings.COOKIE_SECURE`. path를 좁혀 두었기 때문에 이 쿠키는 갱신 요청에만 실려 갑니다.
5. access token과 사용자 정보는 Pinia 스토어에 저장됩니다. `persist: true`(pinia-plugin-persistedstate, `frontend/src/main.js`)이므로 실제로는 localStorage에 남습니다.
6. 이후 모든 요청은 axios 요청 인터셉터가 `Authorization: Bearer <access>`를 붙입니다 (`frontend/src/api/index.js`의 `api.interceptors.request.use`).
7. backend는 `get_current_user()`(`backend/app/dependencies.py:8`)로 토큰을 검증하고, `require_role("student")` 같은 팩토리(`dependencies.py:19`)로 역할을 검사합니다. 각 라우터 파일 상단에서 `student_only = require_role("student")`처럼 만들어 씁니다.

토큰이 만료됐을 때 (`frontend/src/api/index.js`의 `api.interceptors.response.use`):
- 응답이 401이고 `/auth/*` 요청이 아니면 `auth.refresh()`로 `POST /auth/refresh`를 호출합니다. 쿠키는 브라우저가 자동으로 붙입니다.
- 동시에 여러 요청이 401을 받아도 `refreshPromise` 하나를 공유하므로 갱신 요청은 한 번만 나갑니다.
- 새 토큰으로 원래 요청을 `_retry: true` 표시와 함께 한 번 다시 보냅니다. 재시도도 401이거나 갱신이 실패하면 `endSession()`이 세션을 지우고 `/login`으로 보냅니다.
- `logout()`(`stores/auth.js`)은 로컬 세션을 먼저 지우고 서버에 `/auth/logout`을 보냅니다. 서버는 쿠키만 삭제합니다 (`auth.py:93`).

라우터 가드(`frontend/src/router/index.js`의 `router.beforeEach`)는 `meta.role`과 `auth.user.role`을 비교합니다. 이것은 화면 이동 제어일 뿐이고, 실제 보안 경계는 backend의 `require_role`입니다.

### 2.2 학생 제출 → 분석 → 결과 표시

```mermaid
sequenceDiagram
  autonumber
  participant V as StudentAssignmentDetailView
  participant JP as useJobPoller
  participant BE as backend
  participant DB as MySQL
  participant BG as asyncio 백그라운드 작업
  participant P as pipeline

  V->>BE: POST /api/v1/submissions (chatgpt_before, user_prompt, essay)
  BE->>DB: 과제 존재, 수강 여부 확인 → Submission upsert, commit
  BE->>DB: AnalysisJob(status=pending) 생성, commit
  BE-)BG: asyncio.create_task(_run_pipeline)
  BE-->>V: 202 {submission_id, job_id, status: "pending"}
  V->>JP: startPolling(job_id)
  BG->>DB: AnalysisRun(running) 생성, AnalysisJob → running
  BG->>P: POST /analyze (httpx, timeout 120s)
  P->>P: compute_PI → compute_UI_OI → fit_weights_and_aic
  P-->>BG: pi, ui, oi, aic, topic_score (0~1) + 세부 지표 + 단계별 시간
  BG->>DB: _scale_metrics(×100 반올림) → Metric upsert
  BG->>DB: AnalysisJob → done, AnalysisRun → completed (+품질 정보)
  loop 3초마다
    JP->>BE: GET /api/v1/jobs/{id}/status
    BE->>DB: AnalysisJob + Metric 조회 (소유자 확인)
    BE-->>JP: {status, metrics?, error?}
  end
  JP-->>V: status=done → metrics 표시
```

단계별 근거:
- 제출 접수: `create_submission()`(`backend/app/routers/submissions.py:15`). 과제가 없거나 학생이 그 반 수강생이 아니면 똑같이 404를 줍니다(존재 여부를 숨기기 위함). `(assignment_id, student_id)`가 유니크(`db/init.sql`의 `uq_submission`)라서 재제출은 같은 행을 덮어씁니다.
- 작업 생성: `create_and_dispatch_job()`(`backend/app/services/job_service.py:21`). UUID를 만들고 `AnalysisJob`을 커밋한 뒤 `asyncio.create_task(...)`(`:32`)로 백그라운드 실행합니다. 별도 큐(Celery 등)는 없고 backend 프로세스 안의 이벤트 루프에서 돕니다.
- 재시작 복구: backend가 뜰 때 `recover_incomplete_jobs()`(`job_service.py:36`, `main.py:24-29`)가 pending/running 작업을 다시 pending으로 돌리고 재실행합니다.
- 파이프라인 호출: `call_pipeline()`(`backend/app/services/pipeline_client.py`)이 `PIPELINE_CONFIG`(PI 가중치 0.4/0.3/0.3, 비판 키워드 15개, α=β=1)를 함께 보냅니다.
- pipeline 쪽: `analyze()`(`pipeline/app/main.py:21`)가 CPU 작업을 `run_in_executor`로 스레드풀에 넘기고, `run_analysis()`(`pipeline/app/pipeline_runner.py`)가 1행짜리 DataFrame을 만들어 점수를 계산합니다.
- 저장: `_scale_metrics()`(`job_service.py:246`)가 0~1 실수를 `round(x*100)` 정수로 바꿉니다 (`_safe_round`, `:271`). DB 컬럼은 `TINYINT UNSIGNED`입니다.
- 실패 처리: 예외가 나면 `session.rollback()` 후 job을 `failed`로, run을 `failed` + `readiness.status="blocked"`로 기록합니다 (`job_service.py:206-243`).
- 상태 조회: `job_status()`(`backend/app/routers/jobs.py:14`)는 학생이면 본인 제출인지, 교사면 자기 반인지 확인합니다. 아니면 404입니다.
- 폴링: `useJobPoller()`(`frontend/src/composables/useJobPoller.js`)가 3초 간격 `setInterval`로 `getJobStatus()`를 부르고 `done`/`failed`/네트워크 오류에서 멈춥니다.

---

## 3. 점수 알고리즘

모든 수식은 `pipeline/aic_pipeline.py`에 있고, 실시간 단건 분석은 `pipeline/app/pipeline_runner.py`의 `run_analysis()`가 이 함수들을 조합합니다. 입력은 세 텍스트입니다: `chatgpt_before`(AI 초안/응답), `user`(학생 프롬프트), `essay`(최종 글).

### 3.1 PI (Prompt Insight, 화면 표기 기준. 코드 주석에는 Participation Index) — `compute_PI()`, `aic_pipeline.py:302`

학생 프롬프트(`user`)만 봅니다.

```
depth_tokens   = 토큰 수 (\w+ 기준)
critical_ratio = 비판 키워드 토큰 수 / 전체 토큰 수        ← 정규화하지 않음
avg_sent_len   = 토큰 수 / 문장 수
ttr            = 고유 토큰 수 / 전체 토큰 수
complexity     = 0.5 × norm(avg_sent_len) + 0.5 × norm(ttr)
PI             = 0.4 × norm(depth_tokens) + 0.3 × critical_ratio + 0.3 × complexity   (:375)
```

### 3.2 UI, OI, TopicScore — `compute_UI_OI()`, `aic_pipeline.py:383`

```
cos          = cosine(embed(chatgpt_before), embed(essay))
distance     = clip(1 − cos, 0, 2)
newinfo      = essay 토큰 중 chatgpt_before에 없던 토큰의 비율
TopicScore   = clip(cosine(embed(essay), 코스 중심), 0, 1)       (:446-482)
UI_raw       = distance × newinfo × TopicScore^α                  (:486)
OI_raw       = (1 − TopicScore) × TopicScore^β                    (:492)
UI = norm(UI_raw),  OI = norm(OI_raw)
```

코스 중심은 같은 `course`에 속한 `chatgpt_before` 임베딩들의 평균입니다. 표본이 `min_course_samples`보다 적으면 전체 평균을 씁니다.

### 3.3 AIC — `fit_weights_and_aic()`, `aic_pipeline.py:507`

- 단건 분석은 `mode="equal"`로 호출됩니다 (`pipeline_runner.py`의 `weights_cfg`). 따라서 항상 `AIC = (PI + UI + OI) / 3`이고 `weight_pi/ui/oi`는 1/3 고정입니다 (`:526-529`).
- 회귀 기반 가중치(표준화 → `LinearRegression(positive=True)` → K-fold 평균 계수 → 합이 1이 되게 정규화, `:539-578`)는 평점(rating)이 10개 이상 있는 배치 CLI에서만 동작합니다. 웹 서비스 경로에서는 쓰이지 않습니다.

### 3.4 정규화: 단건(saturating ratio)과 배치(min-max)

| 구분 | 함수 | 식 | 쓰는 곳 |
|---|---|---|---|
| 배치 | `minmax_norm()` (`:59`) | (x − min) / (max − min) | `python aic_pipeline.py --config ...` (`main()`, `:674`) |
| 단건 | `saturating_ratio_norm()` (`:88`) | x / (x + scale) | `/analyze` (`pipeline_runner.py`에서 `normalization="saturating_ratio"`) |

단건은 비교할 다른 표본이 없으므로 min-max를 쓸 수 없습니다(값이 하나면 항상 0). 그래서 고정 scale을 둔 포화 비율을 씁니다. scale 값은 `DEFAULT_SINGLE_ANALYSIS_NORMALIZATION_SCALES`(`:79`)에 있습니다: depth 100, 문장 길이 20, TTR 0.5, UI_raw 0.2, OI_raw 0.125. x가 scale과 같을 때 0.5점이 됩니다. 두 방식의 점수는 서로 비교할 수 없습니다. 배치 점수는 같은 답안이라도 함께 넣은 표본 구성에 따라 달라집니다.

### 3.5 SBERT와 TF-IDF 폴백 — `EmbeddingBackend`, `aic_pipeline.py:161`

- 기본은 SBERT `paraphrase-multilingual-mpnet-base-v2`입니다. 모델은 Docker 빌드 때 미리 받아 둡니다 (`pipeline/Dockerfile`).
- `fit()`(`:191`)에서 SentenceTransformer 로드가 실패하면 예외를 삼키고 TF-IDF(1~2gram, 영어 불용어)로 바꿉니다. 결과의 `embedding_backend` 필드로만 어느 쪽이 쓰였는지 알 수 있습니다.
- 모델은 pipeline 기동 시 `preload_model()`(`pipeline_runner.py`)이 한 번 로드해 모듈 전역 `_backend`에 둡니다. `compute_UI_OI()`는 `reuse_fitted_sbert=True`이면 이미 로드된 SBERT를 다시 fit하지 않습니다 (`:414-419`). 이것이 6장 벤치마크의 최적화 지점입니다.
- `_backend_lock`으로 동시 호출을 직렬화하고, uvicorn worker는 1개입니다 (`pipeline/Dockerfile`의 `--workers 1`).

### 3.6 알려진 한계 (솔직하게)

1. **단건에서 TopicScore는 "주제 적합도"가 아니다.** `run_analysis()`가 `min_course_samples=1`로 1행 DataFrame을 넘기므로 코스 중심이 그 학생 자신의 `chatgpt_before` 임베딩이 됩니다. 결과적으로 `topic_score == ui_cos_similarity`이고, UI와 OI가 모두 같은 변수 c(초안과 최종본의 유사도)의 함수가 됩니다: `OI_raw = (1−c)·c`, `UI_raw = (1−c)·newinfo·c`. 배치(코스별 여러 표본의 중심)와 의미가 다릅니다.
2. **점수 상한이 100보다 낮다.** c(1−c) ≤ 0.25이므로 OI ≤ 0.25/(0.25+0.125) = 0.667(66.7점), UI ≤ 0.25/(0.25+0.2) = 0.556(55.6점)입니다. TTR ≤ 1이므로 `pi_ttr` ≤ 0.667, complexity ≤ 약 0.83입니다. scale 값은 데이터로 보정한 값이 아니라 시작값입니다.
3. 그 결과 교사 통계의 이상 신호 중 `OI ≥ 70`(주제 이탈형 독창성)과 `UI ≥ 70`(무의미한 대량 수정) 규칙(`teacher_analytics_stats.py`의 `_off_topic_originality_signal`, `_low_topic_high_revision_signal`)은 실시간 분석 결과로는 발동할 수 없습니다.
4. `critical_ratio`만 정규화 없이 PI에 들어가므로 가중치 0.3의 실제 영향이 다른 성분보다 작습니다.
5. 빈 텍스트는 `"placeholder"`로 바뀌어(`transform()`, `:254-256`) 둘 다 비면 cos=1이 됩니다. TF-IDF 폴백에서 불용어만 있는 입력은 500 오류가 납니다(`tests/pipeline/test_smoke.py`의 `test_stop_words_only_input_fails`가 이 동작을 고정해 둠). TF-IDF는 한국어 어절을 잘 맞추지 못합니다.
6. `weight_*`는 항상 1/3인데 DB `metrics.weight_*`에 저장되어 학습된 가중치처럼 보일 수 있습니다. `oi_topic_score_raw`도 실제로는 `topic_score`와 같은 값입니다 (`pipeline_runner.py`의 반환 dict).
7. pipeline이 NaN/None을 0.0으로 바꿔 보내므로(`run_analysis()`의 `_f`) backend는 "측정 실패"와 "실제 0점"을 구분하지 못합니다.

---

## 4. 데이터 모델

### 4.1 운영 MySQL (`db/init.sql`, ORM은 `backend/app/models/db_models.py`)

```
users ─┬─< classes (teacher_id)
       └─< class_enrollments >─ classes
classes ─< assignments ─< submissions >─ users(student)
submissions ─1:1─ metrics            (metrics.submission_id UNIQUE)
submissions ─< analysis_jobs         (job_uuid UNIQUE)
submissions ─< analysis_runs         (job_uuid UNIQUE, 작업 1건 = 실행 기록 1건)
benchmark_runs ─< benchmark_run_items >─ submissions
assignments, users ─< teacher_feedback (assignment_id, student_id UNIQUE)
```

- 점수(`aic_score` 등)는 0~100 정수, 세부 지표(`pi_ttr`, `ui_cos_similarity` 등)는 0~1 실수로 `metrics`에 함께 저장됩니다.
- `analysis_runs`와 `benchmark_runs`는 JSON 컬럼(`data_health`, `backend_info`, `pipeline_steps`, `readiness`, `stage_runtime_totals`)을 씁니다.
- 자세한 컬럼과 제약은 `docs/DB_ERD.md`를 보세요.

### 4.2 Warehouse (PostgreSQL, `elt/app/main.py`의 `create_schema()`, `:202`)

| 계층 | 테이블 | 내용 |
|---|---|---|
| raw | `raw_users`, `raw_classes`, `raw_assignments`, `raw_submissions`, `raw_metrics` | 운영 테이블을 컬럼 그대로 복사. PK는 `source_*_id` |
| staging | `stg_submission_metrics` | 제출 + 사용자 + 반 + 과제 + 점수를 한 행으로 조인 |
| mart | `mart_student_assignment_metrics`, `mart_assignment_summary`, `mart_class_summary` | 학생×과제, 과제별, 반별 집계 |
| 이력 | `elt_run_history` | 실행 시각, 상태, 적재 건수, 검증 결과 (`create_run_history_schema()`, `:84`) |

### 4.3 ELT 흐름과 검증 (`elt/app/main.py`의 `main()`, `:912`)

1. `create_schema()`로 테이블이 없으면 만듭니다.
2. `load_raw()`(`:385`)가 MySQL에서 읽어 raw 테이블에 upsert합니다. 소스 연결은 `autocommit=False`(`:41`)라 한 스냅샷에서 읽습니다.
3. `transform()`(`:655`)이 stg와 mart를 다시 채웁니다.
4. `collect_validation_report()`(`elt/app/validation.py:66`)가 다음을 확인합니다.
   - 소스 테이블 행 수 = raw 테이블 행 수 (5개 쌍)
   - `stg_submission_metrics` 행 수 = `raw_submissions` 행 수
   - `mart_student_assignment_metrics` 행 수 = `raw_submissions` 행 수
   - 과제별/반별 mart의 `submission_count` = raw에서 다시 센 값
5. 통과하면 성공 이력을 쓰고 한 번에 커밋합니다. 실패하면 `warehouse.rollback()`(`:934`)으로 raw/stg/mart 변경을 버리고, 별도 트랜잭션으로 실패 이력만 남깁니다 (`record_failed_run_history()`, `:179`).

알려진 한계: 적재가 upsert 방식이라 소스에서 삭제된 행은 warehouse에 남고, 그러면 행 수 검증이 계속 실패합니다. 과제/반 mart 검증은 `JOIN ... USING`이라 raw에 없는 오래된 mart 행은 잡지 못합니다. `users.name/email`은 암호문(`enc:v1:...`) 그대로 복사됩니다.

---

## 5. 교사 통계 검증 (직접 설계한 기능)

엔드포인트: `GET /api/v1/teacher/statistics/validation` (`backend/app/routers/teacher.py:465`). 교사 반의 분석 완료 행을 `get_class_analyzed_metric_rows()`(`services/teacher_service.py:156`)로 읽고 `build_advanced_statistics()`(`services/teacher_analytics_stats.py:35`)에 넘깁니다. 같은 함수가 `/analytics/advanced`(`teacher.py:401`)의 군집, 전략, 노력-성과 상관에도 쓰입니다.

화면: `/teacher/statistics` → `frontend/src/views/teacher/TeacherStatisticalValidationView.vue`. 탭 3개가 아래 세 결과와 1:1로 대응합니다.

### 5.1 공정성 검증: 난이도 보정 AIC

`build_advanced_statistics()` 안의 과제별 반복문 (`teacher_analytics_stats.py:51-96`)

```
overall_mean   = 반 전체 제출의 AIC 평균
offset         = overall_mean − 과제 평균              (양수 = 어려운 과제)
adjusted_aic   = clamp(raw_aic + offset, 0, 100)
assignment_z   = (raw_aic − 과제 평균) / 과제 표본표준편차 (ddof=1)
percentile     = 동점 평균 순위 / n × 100               (_percentile_ranks)
difficulty     = offset ≥ 5 → hard, ≤ −5 → easy, 그 외 normal (_difficulty_label)
```

과제 표본이 5명 미만이면 `reliability_label="unstable"`과 주의 문구(`_assignment_method_note`)를 붙입니다. 학생별 해석 문구는 백분위 구간(75/50/25)과 난이도를 조합해 만듭니다 (`_student_interpretation`).

### 5.2 신뢰성 검증: 평균 AIC의 95% 신뢰구간

`_confidence_interval()` (`teacher_analytics_stats.py:221`). 전체 1개 + 과제별로 계산합니다.

```
margin = t(0.975, n−1) × s / √n,   CI = mean ± margin
```

- t 분위수는 `_t_critical_95()`(`:313`)가 df 1~30은 표에서, df > 30은 Abramowitz & Stegun 26.7.5 급수(`_t_quantile_975_series()`, `:319`)로 계산합니다. scipy 없이 정확도를 확보한 방식입니다.
- 신뢰도 라벨: CI 폭 ≤ 10 → `stable`, ≤ 20 → `caution`, 그 외 `unstable`. n < 2이면 계산하지 않고 `unstable`입니다.
- 한계: 표준편차가 0이면 폭 0인 구간을 그대로 `stable`로 표시합니다(예: n=2, 같은 점수 2개). 응답 문구의 "향후 bootstrap CI로 확장 가능"은 아직 구현되지 않은 계획입니다.

### 5.3 해석 안정성 검증: 이상 패턴 신호

`_detect_anomalies()` (`teacher_analytics_stats.py:334`)가 제출마다 규칙 5개를 검사합니다.

| 규칙 함수 | 조건 | 심각도 |
|---|---|---|
| `_draft_dependency_signal` | cos ≥ 0.85 그리고 UI < 50 | caution |
| `_off_topic_originality_signal` | OI ≥ 70 그리고 TopicScore < 50 | high |
| `_low_topic_high_revision_signal` | UI ≥ 70 그리고 TopicScore < 50 | caution |
| `_imbalanced_high_score_signal` | 과제 내 z ≥ 2 그리고 max−min(PI,UI,OI) ≥ 40 | high |
| `_overall_low_collaboration_signal` | PI, UI, OI 모두 < 40 | caution |

결과는 "판정"이 아니라 교사가 확인할 항목이라는 문구(`ANOMALY_METHOD_NOTE`)와 함께 내려갑니다. 3.6절에서 말했듯 두 번째와 세 번째 규칙은 실시간 분석 점수로는 조건을 만족할 수 없습니다. 이 통계에는 가설 검정(t-test, p-value, 효과크기)은 없습니다. 면접에서는 "신뢰구간, z-score, 백분위, 규칙 기반 신호"라고 정확히 말하는 것이 좋습니다.

---

## 6. 관리자 화면과 벤치마크

### 6.1 화면과 API

| 화면 | 파일 | 호출 API | 생성 코드 |
|---|---|---|---|
| `/admin/dashboard` | `views/admin/AdminDashboardView.vue`, `stores/admin.js` | `GET /admin/dashboard` | `get_admin_dashboard_stats()` (`services/admin_service.py:18`) |
| `/admin/analysis-quality` | `views/admin/AnalysisQualityView.vue`, `stores/adminAnalysisStore.js`, `api/adminAnalysisApi.js` | `POST/GET /admin/benchmarks`, `GET /admin/benchmarks/compare` | `services/benchmark_service.py` |

분석 실행 기록 API(`/admin/analysis-runs/latest`, `/{run_id}/quality`, `/pipeline-steps`, `/runtime`, `/reprocess`, `routers/admin.py:39-81`)는 backend에 있지만 현재 프런트 화면에서는 호출하지 않습니다. Swagger(`/docs`)나 curl로 확인합니다.

### 6.2 분석 실행 기록(analysis_runs)의 수치 출처

학생 제출 1건마다 `_run_pipeline()`(`job_service.py:98`)이 `analysis_runs` 1행을 씁니다.
- `pipeline_steps`: pipeline이 잰 단계별 시간(`Data Load`, `Preprocess`, `PI`, `Embedding`, `UI/OI`, `AIC fit`, `Validation`)에 backend의 `Save` 시간을 붙인 것 (`_build_pipeline_steps()`, `:365`). `Preprocess`와 `Validation`은 실제 작업이 거의 없어 항상 0초에 가깝습니다.
- `success_rate`: 이 작업 1건이 done이고 지표 4개가 모두 있고 작업 시작 이후 계산된 것이면 100 (`_build_run_quality_counts()`, `:282`).
- `data_health`: 세 텍스트의 누락/길이 이상치로 점수 계산 (`_build_data_health()`, `:335`).
- `readiness`: 성공률 98 미만, rating 보유율 70 미만, TF-IDF 폴백이면 `caution` (`_build_readiness()`, `:393`). **한계**: `ratingCoverage`가 0.0으로 고정(`:347`)이라 성공한 실행도 항상 `caution`입니다.

### 6.3 벤치마크 (baseline 3.825s → optimized 0.178s)

동작 (`benchmark_service.py`):
1. `create_benchmark_run()`(`:24`): 최근 제출 N건(기본 50)을 골라 목록과 해시(`dataset_hash`)를 저장하고, 앞의 `warmup_count`건은 워밍업으로 표시한 뒤 백그라운드 작업을 띄웁니다.
2. `_run_benchmark_item()`(`:213`): 제출마다 실제 `call_pipeline()`을 호출하고 backend에서 HTTP 왕복 포함 시간을 `runtime_sec`로 잽니다. 점수는 DB `metrics`에 쓰지 않고 `metric_snapshot`에만 남깁니다.
3. `_finalize_benchmark_run()`(`:275`): 워밍업을 뺀 완료 항목으로 p50/p95(선형 보간 `_percentile()`, `:398`), 평균, 실패율, 폴백율(TF-IDF 비율), 단계별 시간 합계를 계산합니다.
4. `compare_benchmark_runs()`(`:136`): 두 run의 지표 차이와 변화율(`_compare_metric()`), 같은 데이터셋 여부(`dataset_hash` 비교), 공통 제출별 점수 차이(`_build_score_delta_summary()`, `:496`), 시간 이상치를 돌려줍니다.

기록된 수치의 출처: `db/optional/benchmark_runs.sql`에 두 run이 들어 있습니다.

| 항목 | baseline (`baseline-normalized-no-sbert-cache`) | optimized (`optimized-normalized-sbert-cache`) |
|---|---|---|
| avg | 3.825s | 0.178s |
| p50 | 3.782s | 0.165s |
| p95 | 4.242s | 0.237s |
| `Embedding` 단계 합계 (50건) | 186.483s | 7.83s |
| 실패율 / 폴백율 | 0 / 0 | 0 / 0 |

차이의 원인: baseline은 요청마다 `backend.fit(corpus)`를 호출해 SentenceTransformer를 다시 만들었습니다. optimized는 기동 때 로드한 모델을 재사용합니다 (`compute_UI_OI()`의 `reuse_fitted_sbert`, `aic_pipeline.py:414-419`). SBERT는 사전학습 모델이라 fit할 것이 없으므로 점수는 변하지 않아야 하고, 비교의 `score_delta`가 이를 확인하는 장치입니다.

주의: 현재 코드는 `reuse_fitted_sbert=True`가 고정(`pipeline_runner.py`)이라 baseline 조건을 다시 재현하려면 이 값을 잠시 False로 바꿔 pipeline을 다시 빌드해야 합니다. 두 run은 SQL 파일로 가져온 기록입니다.

---

## 7. 보안 요소

| 요소 | 구현 위치 | 내용 |
|---|---|---|
| 비밀번호 | `services/auth_service.py:7-11` | passlib `CryptContext(schemes=["bcrypt"])`. seed 해시는 `$2b$12$` |
| JWT | `auth_service.py:14-37` | HS256, access 30분 / refresh 7일, `type` 클레임으로 용도 구분 |
| refresh 쿠키 | `routers/auth.py:54-62` | HttpOnly, SameSite=Lax, path를 `/api/v1/auth/refresh`로 제한 |
| 설정 검증 | `config.py:24-46` | `JWT_SECRET` 32자 미만이나 `change_`, `example` 같은 예시 문구면 기동 실패. `ENCRYPTION_KEY`는 유효한 Fernet 키여야 함 |
| PII 암호화 | `security.py:10-41` | `EncryptedText` 타입이 저장 시 Fernet 암호화 후 `enc:v1:` 접두어를 붙이고, 읽을 때 복호화. 접두어가 없으면 평문으로 통과(기존 데이터와 공존) |
| 암호화 대상 | `models/db_models.py:29-30, 296` | `users.name`, `users.email`, `teacher_feedback.content` |
| 기존 데이터 변환 | `backend/scripts/encrypt_existing_pii.py`, `elt/scripts/prepare_warehouse_for_encrypted_pii.py` | 평문 행 일괄 암호화, warehouse 컬럼 타입 정리 |
| 역할 검사 | `dependencies.py:19` `require_role` | 라우터마다 `student_only`, `teacher_only`, `admin_only` |
| 리소스 소유 검사 | `routers/jobs.py:30-38`, `routers/submissions.py:25-32`, `routers/student.py:157-166` | 남의 작업/과제는 404로 숨김 |

알려진 빈틈:
1. refresh token은 회전(rotation)도 폐기(revocation)도 없습니다. 로그아웃은 쿠키만 지우므로 탈취된 refresh token은 7일간 유효합니다. 갱신 시 사용자 존재 여부나 역할 변경도 다시 확인하지 않습니다 (`auth.py:71`).
2. `COOKIE_SECURE` 기본값이 False(`config.py`)이고 `docker-compose.prod.yml`에서도 설정하지 않으므로 HTTPS 운영에서도 Secure 플래그가 빠집니다.
3. JWT payload에 복호화된 이름(`name`)이 들어갑니다. DB에서는 암호화한 PII가 토큰에서는 base64 평문입니다.
4. access token이 localStorage에 저장됩니다(`persist: true`). XSS가 생기면 토큰이 노출됩니다.
5. 로그인 시도 횟수 제한이 없습니다.
6. seed 계정 비밀번호가 공개되어 있습니다(`README.md`의 `admin / admin1234`, 학생/교사 공통 seed 비밀번호). 데모 전용입니다.
7. PII 암호화 키는 하나이고 키 교체 절차가 없습니다. warehouse에는 암호문이 그대로 가므로 warehouse에서 이름으로 분석할 수 없습니다.
8. 백그라운드 작업은 `asyncio.create_task()` 결과를 참조로 보관하지 않습니다(`job_service.py:32`). 보안 문제는 아니지만 신뢰성 면에서 알아 둘 점입니다.

---

## 8. 코드 읽는 순서 추천

1. `docker-compose.yml`, `docker-compose.override.yml`, `frontend/nginx.conf` — 무엇이 어디로 연결되는지.
2. `backend/app/main.py`, `config.py`, `database.py` — 앱 조립, 설정 검증, 세션.
3. `backend/app/services/auth_service.py` → `routers/auth.py` → `dependencies.py` — 인증 전체.
4. `frontend/src/api/index.js`(인터셉터) → `stores/auth.js` → `router/index.js` — 프런트의 인증 처리.
5. `backend/app/routers/submissions.py` → `services/job_service.py` → `services/pipeline_client.py` — 제출에서 점수 저장까지.
6. `pipeline/app/main.py` → `pipeline/app/pipeline_runner.py` — 단건 분석 조립과 모델 재사용.
7. `pipeline/aic_pipeline.py`의 `compute_PI` → `compute_UI_OI` → `fit_weights_and_aic` → 정규화 함수 — 수식.
8. `frontend/src/composables/useJobPoller.js`, `views/student/StudentAssignmentDetailView.vue` — 결과를 받는 쪽.
9. `backend/app/services/teacher_analytics_stats.py` → `views/teacher/TeacherStatisticalValidationView.vue` — 통계 검증.
10. `elt/app/main.py`의 `main()` → `validation.py`, 그리고 `services/benchmark_service.py` — 데이터 파이프라인과 성능 측정.

각 단계를 읽은 뒤 `tests/pipeline/test_smoke.py`와 `tests/elt/test_elt_units.py`의 테스트 이름을 보면, 어떤 동작이 고정(golden)되어 있는지 확인할 수 있습니다.

### 확장 아이디어 5개

1. **saturating scale 보정**: seed 또는 실제 제출로 배치 min-max 점수를 구한 뒤, 단건 점수와 순위 상관이 최대가 되도록 `DEFAULT_SINGLE_ANALYSIS_NORMALIZATION_SCALES`를 맞춥니다. 상한 문제(UI 55.6, OI 66.7)는 원점수를 이론상 최대값(0.25)으로 나눈 뒤 정규화하는 방식으로 함께 해결할 수 있습니다.
2. **TopicScore를 과제 기준으로 바꾸기**: 과제 설명문 임베딩이나 같은 과제의 과거 제출 중심을 pipeline에 함께 보내면 단건에서도 "주제 적합도" 의미를 되살릴 수 있습니다. 변경 지점은 `pipeline_client.py`의 payload와 `compute_UI_OI()`의 중심 계산입니다.
3. **작업 큐 분리**: `asyncio.create_task`를 Redis + RQ/Celery(또는 MySQL 기반 작업 테이블 폴링 워커)로 옮기면 backend 재시작이나 다중 워커에서도 작업이 안전합니다. `analysis_jobs` 테이블이 이미 상태 머신 역할을 하므로 워커만 추가하면 됩니다. 폴링은 SSE로 바꿀 수 있습니다.
4. **refresh token 회전과 폐기**: refresh token에 `jti`를 넣고 DB/Redis에 저장해, 갱신할 때마다 새 토큰을 발급하고 이전 것을 폐기합니다. 로그아웃 시 폐기 목록에 넣고, 운영 compose에 `COOKIE_SECURE=true`를 추가합니다. JWT payload에서 `name`도 뺍니다.
5. **ELT 증분 적재와 삭제 반영**: `updated_at` 기준 증분 추출, 소스에 없는 키를 raw에서 지우는 단계, mart 검증을 `FULL OUTER JOIN`으로 바꾸기. 그 다음 dbt로 stg/mart SQL을 옮기면 테스트와 문서를 함께 얻을 수 있습니다.

---

## 9. 자주 쓰는 명령

```bash
# 0) 환경 파일 준비 (예시 값은 일부러 무효라서 그대로 쓰면 backend가 뜨지 않음)
cp .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"                               # JWT_SECRET
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"  # ENCRYPTION_KEY
python scripts/check_env.py   # MYSQL_ROOT_PASSWORD, MYSQL_PASSWORD, JWT_SECRET만 확인함

# 1) 로컬 실행 (override가 자동 적용되어 80, 13306, 5433 포트 노출)
docker compose up --build
docker compose logs -f backend pipeline

# 2) 운영 실행 (Caddy HTTPS 포함)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d

# 3) ELT 실행과 검증
docker compose run --rm elt                          # 적재 + 변환 + 검증 (실패 시 롤백)
docker compose run --rm elt python -m app.validate   # 적재 없이 현재 상태만 검증 (실패 시 exit 1)
scripts/run_elt_once.sh                              # 로그 파일을 남기며 1회 실행 (logs/elt/)
scripts/check_elt_health.sh                          # elt_run_history 최신 성공 시각 점검

# 4) DB 접속
docker compose exec db mysql -u aic_user -p aic_db
docker compose exec warehouse psql -U warehouse_user -d aic_warehouse

# 5) 테스트 (Python 3.11, DB/Docker/SBERT 불필요, TF-IDF로 고정)
pip install -r pipeline/requirements.txt -r elt/requirements.txt pytest
pytest tests/pipeline
pytest tests/elt          # 두 서비스 모두 최상위 app 패키지를 쓰므로 따로 실행

# 6) 프런트 빌드
cd frontend && npm ci && npm run build

# 7) 단건 분석 직접 호출 (pipeline 컨테이너 내부, 표준 라이브러리만 사용)
docker compose exec pipeline python -c "import json,urllib.request as u; b=json.dumps({'job_id':'t','submission':{'sample_id':'s','course':'c','student_id':'x','chatgpt_before':'AI draft text','user':'Why does this work? Compare it.','essay':'My own revised essay text'}}).encode(); print(u.urlopen(u.Request('http://localhost:9000/analyze',b,{'Content-Type':'application/json'})).read().decode())"
```

ELT 주기 실행(cron)과 실패 알림은 `docs/WAREHOUSE_VALIDATION.md`의 "호스트 Cron 주기 실행", "ELT Health Check" 절과 `scripts/check_elt_health_and_notify.sh`를 참고하세요.
