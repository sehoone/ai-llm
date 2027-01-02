# ADR-0045: httpOnly 쿠키 기반 인증 (XSS 토큰 탈취 차단)

- 상태: Accepted (구현)
- 날짜: 2027-01-02
- 결정자: sehoon
- 관련: [ADR-0009](0009-self-id-password-auth.md)(자체 ID/PW·JWT), [ADR-0003](0003-single-python-backend.md), [ADR-0020](0020-user-portal-frontend.md)(포털/서버 게이트), [ADR-0037](0037-multi-tenancy.md)(테넌트·act-as)

## Context (맥락)

ADR-0009로 백엔드가 ID/PW를 검증하고 HS256 JWT를 발급한다. 지금까지 그 JWT를 **JS에서 읽는 쿠키**
(`access_token`, httpOnly 아님)에 저장하고, `api/axios.ts`가 `Authorization: Bearer`로 첨부했다.
서버 컴포넌트(`(authenticated)/layout.tsx`)는 같은 쿠키를 `cookies()`로 읽어 인증 게이트로 썼다.

문제: **JS가 읽는 쿠키(또는 localStorage/sessionStorage)는 XSS로 토큰이 탈취된다.** 저장소를 바꾸는
것으로는(세션스토리지 등) XSS 내성이 나아지지 않는다. 진짜 완화는 **토큰을 JS가 못 읽게** 하는 것
— 즉 **httpOnly 쿠키**다.

핵심 통찰: **httpOnly는 `document.cookie`(클라 JS)만 막고, Next 서버 컴포넌트의 `cookies()`는 httpOnly
쿠키도 읽는다.** 따라서 서버 인증 게이트는 그대로 동작하고, 바뀌는 건 "클라가 토큰을 읽던" 경로뿐이다.

## Decision (결정)

**JWT를 `HttpOnly` 쿠키로 발급·전송한다.** 브라우저 인증은 쿠키 자동전송으로, 비브라우저(프로그래매틱·
API 키)는 `Authorization` 헤더로 — **인증원 이원화**. CSRF는 `SameSite=Lax`(+동일출처 커스텀헤더)로
방어한다. 클라이언트는 토큰을 저장·디코드하지 않고, 사용자 정보는 로그인 응답·`/me`에서 얻는다.

### A. 쿠키 속성 (`access_token` 재사용)
```
Set-Cookie: access_token=<jwt>; HttpOnly; SameSite=Lax; Path=/;
            Max-Age=<access_token_expire>; Secure(운영만)
```
- **HttpOnly**: JS 접근 차단(핵심). **Host-only**(Domain 미지정) → localhost(dev)·운영 도메인 공용.
- **Secure**: env-gated(`settings.auth_cookie_secure`) — 운영(https) on, 로컬(http) off(http에서 Secure면 브라우저가 쿠키를 버림).
- **SameSite=Lax**: 크로스사이트 상태변경에 쿠키 미전송(CSRF 기본 차단), 동일출처 SPA는 정상.

### B. 백엔드 (`domains/auth`)
- **login**: `authenticate` 후 `response.set_cookie(...)`로 httpOnly 쿠키 설정. 응답 바디는 `user`만
  (`LoginResponse.access_token`은 **제거** — 클라가 토큰을 손에 쥐지 않게).
- **`_resolve_user`**: `HTTPBearer(auto_error=False)` + `Request` — 토큰 = `Authorization: Bearer`(있으면,
  **API 키 `sk-`·프로그래매틱 JWT**) **또는** `request.cookies["access_token"]`(브라우저). 둘 다 없으면 401.
- **logout**: 토큰(쿠키/헤더)에서 jti 폐기 + `response.delete_cookie("access_token")`(JS가 httpOnly를
  못 지우므로 서버가 제거).
- `create_access_token`·jti 블랙리스트·비번변경은 그대로.

### C. CSRF
- 1차: **SameSite=Lax**. 2차(동일출처 SPA 자연방어): 변경요청은 JSON content-type/커스텀헤더라 크로스
  사이트 단순 폼이 위조 불가. 별도 CSRF 토큰(double-submit)은 **도입하지 않음**(차기 옵션으로 문서화).

### D. 프론트 (admin·portal 공통)
- `api/axios.ts`: 자체 JWT용 `Authorization` 첨부 **제거** + `withCredentials: true`(쿠키 자동전송).
  `X-Act-As-Tenant`(admin)는 유지. 401 인터셉터는 유지.
- `stores/auth-store.ts`: 토큰 저장·디코드 제거. `user`는 **로그인 응답의 `user`**로 보관(`setUser`).
  `accessToken`/`idToken`/`setSession` 제거. `reset()`은 클라 상태만 비움.
- `(authenticated)/layout.tsx`: **변경 없음** — `cookies().get('access_token')`는 httpOnly도 서버에서
  읽히고, `isTokenExpired`/`tokenHasAdminRole`(서명검증 아닌 claim 디코드)도 서버에서 그대로.
- `login/page.tsx`: 토큰 처리 제거 — 성공 시 `setUser(res.user)` → `/me` → 리다이렉트(쿠키는 Set-Cookie).
- `lib/sse.ts`: 수동 `Authorization` 제거 — 동일출처 fetch가 쿠키 자동전송(`credentials:'same-origin'`).
- **TokenExpiryGuard 제거**: 토큰을 못 읽으므로 클라 만료 워처를 없애고 **401 인터셉터 + 서버 게이트**에
  의존한다. (선제 리다이렉트 UX가 꼭 필요하면 exp만 담은 비-httpOnly 힌트 쿠키는 차기 옵션.)
- **로그아웃**: `/auth/logout` 호출(서버가 쿠키 제거) → `auth.reset()` → 로그인으로.

### E. API 키·프로그래매틱
`Authorization: Bearer (sk-… / JWT)` 경로 **유지**. 브라우저=쿠키, 비브라우저=헤더.

### F. 로컬 dev / 프록시
- Set-Cookie(:8000) → Next rewrite → 브라우저(origin :3000)에 host-only 설정. API 호출 시 Next가 Cookie
  헤더를 :8000로 전달. **Secure는 로컬 off**(http), SameSite=Lax는 localhost 정상.

## Alternatives considered (대안)

| 대안 | 판정 |
|------|------|
| 현행(JS 쿠키 + Bearer) | XSS로 토큰 노출 — 개선 대상 |
| sessionStorage/localStorage + 헤더 | XSS 내성 이득 없음(JS 접근 가능). 인증엔 부적합 |
| **httpOnly 쿠키(채택)** | XSS 토큰 탈취 차단 + 서버 게이트 유지. CSRF만 처리 |
| 서버측 불투명 세션(session id + 세션 테이블) | 즉시 폐기·토큰 완전 비노출까지 가능하나 변경 큼 — 차기 |

## Consequences (결과)

**긍정**
- **XSS가 JWT를 읽거나 탈취할 수 없다**(본 결정의 목적). 서버 게이트 무변경, 로그아웃 견고(서버가 쿠키 제거).
- 토큰이 바디·JS 저장소에서 사라져 노출면 축소. act-as(헤더·sessionStorage)·멀티테넌시 영향 없음.

**부정 / 리스크**
- **CSRF 처리 필요** — SameSite=Lax + 동일출처 커스텀헤더로 방어(별도 토큰은 차기).
- 클라가 토큰을 introspection 못 함 → 사용자 정보는 `/me`·로그인 응답 사용. 클라 만료 워처 제거(401 의존).
- 로그아웃/회전에 서버 왕복 필요. Secure/SameSite **env 분기** 필요(dev http vs 운영 https).
- 동일출처 전제 강화(이미 nginx/next rewrite로 동일출처) — 교차출처 배치 시 CORS+credentials 설정 필요.

## 적용 / 검증 (구현 시)
- 새 설정 `AUTH_COOKIE_SECURE`(api.env: 로컬 false, 운영 true). 계약 변경(LoginResponse) → `task gen-types`.
- 검증: 로그인 시 `Set-Cookie: access_token=…; HttpOnly` 수신 / 응답 바디에 토큰 없음 / `document.cookie`에
  access_token 안 보임 / 이후 API가 쿠키로 인증(헤더 없이 200) / 로그아웃 시 쿠키 삭제 / API 키 Bearer 정상 /
  backend `pytest`·양 앱 `tsc`.
