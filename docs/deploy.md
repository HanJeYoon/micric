# 온라인 공개 (nyttaseoul.com)

## 호스팅: Render (싱가포르)

결제 승인과 관리자 화면 때문에 Node 서버가 계속 돌아야 하고, 예약·가격 기록(`data/`)이 지워지지 않는 디스크에 있어야 합니다.
Render는 GitHub 저장소를 연결하면 자동으로 배포되고, 한국과 가까운 싱가포르 지역이 있으며, 도메인 연결과 HTTPS 인증서가 포함됩니다.

- 서버: Starter 월 $7 (무료 플랜은 디스크를 붙일 수 없음)
- 디스크 1GB: 월 $0.25
- 합계 약 월 $7.25 (카드 등록 필요)

설정은 저장소 루트의 `render.yaml`에 들어 있습니다.

## 배포 순서

1. https://render.com 에서 GitHub 계정으로 가입하고 결제 카드를 등록합니다.
2. 대시보드 → **New → Blueprint** → 저장소 `HanJeYoon/micric` 선택 → `render.yaml`을 읽어 서비스가 만들어집니다.
3. 입력 칸이 나오면:
   - `ADMIN_KEY`: 관리자 화면 비밀번호(길게, 남에게 알리지 않기)
   - `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`: 토스 라이브 키를 받기 전에는 비워 둡니다(테스트 결제로 동작).
4. 배포가 끝나면 `https://nytta-xxxx.onrender.com` 같은 주소에서 사이트가 열립니다.

## 도메인 연결

Render 서비스 → **Settings → Custom Domains**에 `nyttaseoul.com`, `www.nyttaseoul.com`이 보입니다(없으면 추가). Render가 보여 주는 값대로 도메인을 산 곳의 DNS 설정에 넣습니다.

| 이름(호스트) | 종류 | 값 |
|---|---|---|
| `@` (nyttaseoul.com) | A | Render 화면에 표시된 IP |
| `www` | CNAME | `nytta-xxxx.onrender.com` (내 서비스 주소) |

- 기존에 있던 `@`·`www`의 A/AAAA/CNAME 기록(주차 페이지 등)은 지웁니다.
- 반영까지 몇 분~몇 시간 걸립니다. Render에서 **Verify**를 누르면 HTTPS 인증서가 자동으로 발급됩니다.

## 카페24에서 DNS 넣기 (nyttaseoul.com)

Render에서 서비스를 먼저 만든 뒤 진행합니다. `nytta-xxxx.onrender.com` 주소가 필요해요.

1. 카페24 로그인 → **나의서비스관리 → 도메인 관리**(또는 https://hosting.cafe24.com/?controller=myservice_domain_vservice&method=dns ) → `nyttaseoul.com`의 **DNS 관리**
2. **A레코드 관리**: `nyttaseoul.com`(호스트 `@` 또는 빈칸)에 기존 IP가 있으면 지우고 **`216.24.57.1`** 추가 (Render 공식 값)
3. **별칭(CNAME) 관리 → CNAME 추가**: 별칭 `www`, 실제 도메인 **`nytta-xxxx.onrender.com`** (내 Render 주소)
4. AAAA(IPv6) 레코드, 도메인 포워딩, 주차 페이지 연결이 있으면 해제합니다. Render는 IPv4만 씁니다.
5. Render → Settings → Custom Domains에서 두 도메인 옆 **Verify**. 반영까지 몇 분~몇 시간 걸리고, 확인되면 HTTPS가 자동으로 켜집니다.

루트(@)에 A레코드를 넣을 수 없다고 나오면 카페24 고객센터(도메인 > DNS 관리)에 "루트 도메인 A레코드 216.24.57.1 추가"를 요청하세요.

## 공개 후 할 일

- `/admin`에서 실제 요금 입력
- 토스 라이브 키를 받으면 Render → Environment에 넣고 재배포
- 토스 결제위젯 어드민에 사이트 주소(https://nyttaseoul.com) 등록
