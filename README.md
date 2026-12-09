# AIC Index · 생성형 AI 협업 역량 분석 웹 서비스

학생이 ChatGPT와 함께 쓴 글을 분석해 **AI를 얼마나 잘 활용했는지**를 PI·UI·OI·AIC 네 가지 점수로 보여 주는 교육용 웹 서비스입니다. Vue 3, FastAPI, MySQL, PostgreSQL로 구성한 3인 팀 프로젝트입니다.

**[라이브 데모 (GitHub Pages)](https://mgsong009.github.io/aic-learning-analytics/)** · 백엔드 없이 녹화한 예시 데이터로 동작합니다. 학생, 교사, 관리자 중 하나를 골라 둘러볼 수 있습니다.

![교사 대시보드](docs/images/teacher-dashboard.png)

## 문제

생성형 AI가 과제에 쓰이면서 교사는 결과물만 보고는 학생이 AI 초안을 그대로 냈는지, 비판적으로 질문하고 고쳐 썼는지 알기 어렵습니다. 이 프로젝트는 **충북 인공지능 아이디어 공모전**에서 한국교육과정평가원이 제시한 주제를 바탕으로, 이 과정을 수치로 보여 주는 **AIC(AI Collaboration) Index**를 고안한 데서 시작했습니다. 이 아이디어로 공모전 **대상**을 받았고, 이후 실제로 쓸 수 있는 웹 시스템으로 발전시켰습니다.

## 방법

### 지표

학생 한 명의 제출은 세 텍스트로 이루어집니다: AI 초안(`chatgpt_before`), 학생 프롬프트(`user`), 최종 글(`essay`).

| 지표 | 의미 | 계산 근거 |
|---|---|---|
| **PI** Prompt Insight | 질문의 깊이·비판성·복잡도 | 프롬프트의 토큰 수, 비판 키워드 비율, 문장 길이, 어휘 다양도 |
| **UI** User Intervention | AI 초안을 의미 있게 고친 정도 | 초안과 최종 글의 임베딩 거리 × 새 정보 비율 |
| **OI** Originality Index | 자기 관점이 드러난 정도 | 코스 중심 주제와의 거리 |
| **AIC** | 종합 점수 | PI·UI·OI 가중 평균 (웹 단건 분석은 1/3씩) |

임베딩은 SBERT(`paraphrase-multilingual-mpnet-base-v2`)를 쓰고, 모델을 불러오지 못하면 TF-IDF로 대체합니다. 수식은 [구조 해설 문서](docs/ARCHITECTURE_GUIDE.md#3-점수-알고리즘)에 정리했습니다.

### 시스템 구조

![시스템 구조](docs/images/architecture.png)

- **frontend**: Vue 3 SPA (학생·교사·관리자 화면), nginx가 정적 파일을 서빙하고 `/api`를 프록시
- **backend**: FastAPI. JWT 인증(access 30분 + refresh 쿠키), 역할별 API, 개인정보 Fernet 암호화, 분석 작업을 비동기로 실행하고 상태를 폴링
- **pipeline**: 점수 계산 전용 FastAPI 서비스. 외부에 노출하지 않고 backend만 호출
- **elt**: 운영 MySQL을 PostgreSQL 웨어하우스(raw → staging → mart)로 옮기고 row 수와 집계 정합성을 검증. 검증에 실패하면 적재를 되돌림
- 운영 배포는 Caddy(HTTPS) + Docker Compose로 EC2 한 대에 올렸습니다 (현재 서버는 종료).

## 결과

| 화면 | |
|---|---|
| ![학생 과제 상세](docs/images/student-assignment.png) | ![교사 통계 검증](docs/images/teacher-statistics.png) |
| 학생: 과제별 점수, AI 대비 기여도, 개선 가이드 | 교사: 과제 난이도 보정, 신뢰구간, 해석 안정성 검증 |

- **분석 속도 95% 단축**: SBERT 모델을 요청마다 다시 만들지 않고 재사용하도록 바꿔, 제출 50건 기준 평균 분석 시간이 **3.825초 → 0.178초**(p95 4.242초 → 0.237초)가 되었고, 공통 49건의 점수 변화는 0점이었습니다. 수치는 관리자 화면의 벤치마크 기록(`db/optional/benchmark_runs.sql`)에서 가져왔습니다.

  ![관리자 분석 품질](docs/images/admin-analysis-quality.png)
- **데이터 검증**: ELT가 사용자 62 / 수업 1 / 과제 5 / 제출 256 / 점수 256행을 웨어하우스로 옮기고 원본과 일치하는지 확인합니다.
- 시드 데이터: 실제 학생–ChatGPT 대화 데이터셋 RECIPE4U의 글 250건으로 가상 학생 60명의 제출을 만들었습니다.

## 팀과 내 역할

| 단계 | 참여 | 내용 |
|---|---|---|
| 아이디어 (공모전 대상) | **송무근** ([@mgsong009](https://github.com/mgsong009)), 김민재 | AIC Index 개념과 지표 설계 |
| 웹 시스템 | **송무근** | 전체 기획, 서비스 구조와 구현 틀(백엔드 API, 학생·교사 화면, 분석 파이프라인 연동), 시드 데이터 생성기, 교사 통계 검증, 관리자 페이지, 최종 발표 |
| | WooHyun Kim ([@KWH9788](https://github.com/KWH9788)) | 시스템 완성: 화면 디자인 정리, ELT·웨어하우스, EC2 자동 배포, 분석 품질 벤치마크와 속도 개선, 아키텍처·ERD 문서 |
| | 경복현 | 발표 자료 제작 |

송무근이 작성한 대표 커밋 (원본 저장소):
- [초기 구조와 구현 틀](https://github.com/mgsong009/Aic-WebArchitecture/commit/721db57e6e13218f43782e2a801053ba02df0d11)
- [시드 데이터 생성기](https://github.com/mgsong009/Aic-WebArchitecture/commit/66bdb63aa9305714edc758f27318cd205c011bbd)
- [교사 통계 검증 (난이도 보정, 신뢰구간)](https://github.com/mgsong009/Aic-WebArchitecture/commit/653fb81b1af5132980bcf3162953327deb914aea)
- [관리자 페이지](https://github.com/mgsong009/Aic-WebArchitecture/commit/4eb7a236c8614feb88b2c8850f338721f157cd8e)

이 저장소는 원본을 포트폴리오용으로 정리한 사본입니다. 불필요한 파일을 빼고, 동작은 그대로 둔 채 코드를 정리했으며, 확인된 버그를 고쳤습니다.

## 기술 스택

Vue 3 · Pinia · Vue Router · Chart.js · Vite / FastAPI · SQLAlchemy(async) · Pydantic · JWT · bcrypt · Fernet / sentence-transformers · scikit-learn · pandas / MySQL 8 · PostgreSQL 16 / Docker Compose · nginx · Caddy · GitHub Actions

## 실행 방법

Docker와 Docker Compose가 필요합니다.

```bash
cp .env.example .env
# .env의 비밀번호 3개를 바꾸고, 아래 두 값을 생성해 붙여 넣습니다.
python -c "import secrets; print('JWT_SECRET=' + secrets.token_hex(32))"
python -c "from cryptography.fernet import Fernet; print('ENCRYPTION_KEY=' + Fernet.generate_key().decode())"

docker compose up --build        # http://localhost
docker compose run --rm elt      # (선택) 웨어하우스 적재와 검증
```

- 첫 빌드 때 SBERT 모델을 내려받으므로 시간이 걸립니다.
- 데모 계정: `student_012`, `teacher_kim` (비밀번호 `password123`), `admin` (`admin1234`). 시드 데이터용 계정이므로 실제 배포에서는 바꿔야 합니다.
- 관리자 벤치마크 기록을 보려면: `docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" aic_db' < db/optional/benchmark_runs.sql`
- 백엔드 없는 데모: `cd frontend && npm ci && npm run dev:demo`
- 테스트: [tests/README.md](tests/README.md)

## 폴더 구조

```
frontend/   Vue 3 SPA (src/demo: GitHub Pages용 데모 모드)
backend/    FastAPI API 서버 (routers, services, models, schemas)
pipeline/   점수 분석 서비스 (aic_pipeline.py + FastAPI 래퍼)
elt/        MySQL → PostgreSQL 웨어하우스 ELT와 검증
db/         init.sql (스키마 + 시드), optional/ (벤치마크 기록)
scripts/    환경 점검, 시드 생성, ELT 주기 실행·헬스체크
tests/      파이프라인·ELT 스모크 테스트
docs/       구조 해설, ERD, 웨어하우스 검증, 배포 구조
```

## 한계와 배운 점

- **예시 데이터**: 일부 교사 화면은 API가 아직 제공하지 않는 값(증감 수치, 최근 활동, 과제 비교 통계 등)을 예시 값으로 채웁니다. 이런 곳에는 화면에 `예시 데이터` 표시가 붙습니다.
- **점수 보정**: 단건 분석의 정규화 상수는 보정 전 초깃값이라 UI는 55.6점, OI는 66.7점을 넘지 못하고, 단건 분석에서는 주제 점수가 초안–최종 글 유사도와 같아집니다. 실제 교사 평가와 맞춰 보정하는 것이 다음 과제입니다.
- **통계**: 학생 수가 적은 반에서는 신뢰구간이 넓어 해석에 주의가 필요하고, 일부 화면 지표(학생 목록 요약, 등급 기준, 레이더 축)는 화면마다 기준이 조금씩 다릅니다.
- **ELT**: 원본에서 삭제된 행은 웨어하우스에 반영되지 않습니다.
- **보안**: refresh token 회전, 로그인 시도 제한, 운영용 `COOKIE_SECURE` 기본값이 남은 과제입니다.
- 서비스를 나누고 비동기 작업과 폴링으로 연결하면서, 느린 분석 작업이 웹 요청을 막지 않게 하는 구조와, "측정값"과 "예시 값"을 화면에서 구분해야 하는 이유를 배웠습니다.

자세한 목록과 근거는 [구조 해설 문서](docs/ARCHITECTURE_GUIDE.md)에 있습니다.

## 데이터 출처

시드 데이터의 글은 RECIPE4U 데이터셋에서 가져왔으며, 논문 저자의 허락을 받아 사용했습니다. 원본 데이터 파일은 이 저장소에 포함하지 않았습니다.

> *RECIPE4U: Student-ChatGPT Interaction Dataset in EFL Writing Education.* LREC-COLING 2024. [ACL Anthology](https://aclanthology.org/2024.lrec-main.1193/)

## License

[MIT](LICENSE)
