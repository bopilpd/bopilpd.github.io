# 방명록 서버 설정 (Cloudflare, 약 10분)

책상 위 포스트잇 방명록이 쓰는 서버입니다. 무료 요금제 안에서 돌아가요.
Cloudflare 대시보드 메뉴 이름은 조금씩 바뀔 수 있어요.

## 1. DB 만들기 (D1)
1. Cloudflare 대시보드 → **Storage & Databases → D1** → **Create**
2. 이름: `bopil-guestbook`
3. 만든 DB → **Console** 탭 → `schema.sql` 내용을 전부 붙여넣고 **Execute**

## 2. Worker 만들기
1. **Workers & Pages → Create → Worker**(Hello World로 시작) → 이름 `bopil-guestbook` → **Deploy**
2. **Edit code** → 원래 코드를 지우고 `worker.js` 내용 전부 붙여넣기 → **Deploy**
3. Worker → **Settings → Bindings → Add → D1 database**
   - Variable name: `DB` / Database: `bopil-guestbook`
4. Worker → **Settings → Variables and Secrets** → 아래를 **Secret**으로 추가
   - `ADMIN_PASSWORD`: 마스터 비밀번호 (뭐든 지울 수 있고, 관리 페이지에 들어갈 때 씀)
   - `IP_SALT`: 아무 긴 랜덤 문자열 (예: 키보드 막 두드린 40자). 한 번 정하면 바꾸지 마세요.

## 3. 봇 차단 (Turnstile)
1. 대시보드 → **Turnstile → Add widget**
2. 호스트 이름: `bopilpd.com`, `bopilpd.github.io` / 모드: **Managed**
3. 나온 **Secret key** → Worker Secret `TURNSTILE_SECRET` 으로 추가
4. 나온 **Site key** → 사이트의 `guestbook.config.js` 의 `TURNSTILE_SITEKEY` 에 넣기

## 4. 사이트에 연결
`guestbook.config.js` 의 `GUESTBOOK_API` 에 Worker 주소를 넣고 커밋하면 끝이에요.
- 예: `https://bopil-guestbook.내계정.workers.dev`
- `api.bopilpd.com` 처럼 내 도메인으로 쓰려면 Worker → Settings → Domains & Routes → Custom domain

## 관리
- 관리 페이지: `https://bopilpd.com/gb-admin.html` (마스터 비밀번호로 들어감)
  - 공개 방식 스위치(바로 공개 ↔ 승인 후 공개), 대기 글 승인, 삭제
- 사이트 서랍 창에서도 아무 메모의 [지우기]에 마스터 비밀번호를 넣으면 지워져요.

## 바꿀 수 있는 숫자 (`worker.js` 맨 위)
| 설정 | 기본값 | 뜻 |
|---|---|---|
| `LIMIT.body` | 60 | 내용 최대 글자 수 |
| `CONSECUTIVE_HOURS` | 12 | 마지막 글이 같은 IP면 못 씀. 이 시간이 지나면 풀림 |
| `DAILY_MAX_PER_IP` | 5 | 같은 IP 하루 최대 글 수 |
| `FAIL_MAX` | 8 | 비밀번호 10분에 8번 틀리면 잠시 막음 |
| `BAD_WORDS` / `OK_WORDS` | | 욕설 목록 / 예외 단어 |

링크와 전화번호는 자동으로 막혀요. 비밀번호와 IP는 원문을 저장하지 않고 해시로만 저장합니다.
