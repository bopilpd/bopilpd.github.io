// 방명록 설정 (index.html 과 gb-admin.html 이 같이 씀)
// 1) Cloudflare에 올린 방명록 Worker 주소 — 비워두면 방명록이 '준비 중'으로 보여요
//    예: "https://bopil-guestbook.내계정.workers.dev"  또는  "https://api.bopilpd.com"
export const GUESTBOOK_API = "https://bopil-guestbook.choivop.workers.dev";
// 2) Turnstile(봇 차단) 사이트 키 — 비워두면 봇 확인 없이 동작
export const TURNSTILE_SITEKEY = "0x4AAAAAAGzx_3-SUrigiskx";
