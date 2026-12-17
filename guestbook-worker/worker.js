/* ============================================================
   bopilpd.com 방명록 서버 (Cloudflare Worker + D1)

   필요한 설정 (Cloudflare 대시보드 → Worker → Settings)
     D1 바인딩     DB              ← 방명록 DB
     비밀값        ADMIN_PASSWORD  ← 마스터 비밀번호 (뭐든 지울 수 있음)
     비밀값        IP_SALT         ← (선택) IP를 해시할 때 쓰는 랜덤 문자열. 없으면 마스터 비번으로 대신함
     비밀값        TURNSTILE_SECRET← Turnstile 비밀 키 (없으면 봇 검사 생략)
   ============================================================ */

/* ✏️ 여기 숫자/목록만 바꿔도 됩니다 */
const ALLOWED_ORIGINS = ["https://bopilpd.com", "https://www.bopilpd.com", "https://bopilpd.github.io"];
const LIMIT = { name: 12, body: 60, pwMin: 4, pwMax: 32 };
const CONSECUTIVE_HOURS = 12;   // 마지막 글이 같은 IP면 못 씀. 단, 이 시간이 지나면 풀림
const DAILY_MAX_PER_IP = 5;     // 같은 IP 하루 최대 글 수
const FAIL_MAX = 8, FAIL_WINDOW_MIN = 10;   // 비밀번호 10분에 8번 틀리면 잠시 막음
const LIST_MAX = 300;           // 사이트에 불러오는 최대 글 수

// 욕설 필터: 띄어쓰기·숫자·특수문자를 빼고 비교 (예: "씨 1 발" → "씨발")
const BAD_WORDS = [
  "씨발","시발","씨빨","시빨","씨팔","시팔","쓰발","쌍년","쌍놈","ㅅㅂ","ㅆㅂ","ㅄ","병신","븅신","빙신","ㅂㅅ",
  "좆","존나","졸라","ㅈㄴ","ㅈ같","개새","개색","개세끼","새끼","색히","쉐끼","ㅅㄲ","지랄","ㅈㄹ","염병","옘병",
  "미친놈","미친년","미친새","또라이","닥쳐","엠창","느금","니애미","니애비","애미뒤","애비뒤","니미",
  "섹스","보짓","자짓","딸딸이","창녀","걸레년","한남충","김치녀","된장녀","틀딱","급식충","맘충","짱깨","쪽바리",
  "fuck","fuk","shit","bitch","asshole","pussy","nigger","nigga","faggot","cunt",
];
// 위 단어가 들어 있어도 괜찮은 말 (먼저 지우고 검사)
const OK_WORDS = ["시발점","시발역","시발택시","새끼손가락","새끼발가락","새끼손톱","새끼발톱","새끼줄"];

/* ============================================================ */

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowOrigin = ALLOWED_ORIGINS.includes(origin) ||
      (env.ALLOW_LOCALHOST === "1" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
    const cors = {
      "Access-Control-Allow-Origin": allowOrigin ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), {
      status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    const fail = (msg, status = 400) => json({ error: msg }, status);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    // 다른 사이트에서 몰래 쓰는 것 막기 (주소창에서 GET으로 보는 건 허용)
    if (req.method === "POST" && !allowOrigin) return fail("허용되지 않은 곳에서 보낸 요청이에요.", 403);

    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, "");
    const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";

    try {
      if (!env.DB) return fail("서버 설정이 아직 안 끝났어요 (DB 연결 없음).", 500);
      const ipHash = await hmac(env.IP_SALT || env.ADMIN_PASSWORD || "bopil-guestbook", ip);

      /* ── 글 목록 ── */
      if (req.method === "GET" && (path === "" || path === "/notes")) {
        const mode = await getMode(env);
        const { results } = await env.DB.prepare(
          "SELECT id, name, body, created_at FROM notes WHERE status = 'public' ORDER BY id DESC LIMIT ?").bind(LIST_MAX).all();
        return json({ mode, notes: results });
      }

      if (req.method !== "POST") return fail("없는 주소예요.", 404);
      const body = await readJson(req);
      if (!body) return fail("요청 형식이 올바르지 않아요.");

      /* ── 글 쓰기 ── */
      if (path === "/notes") {
        const name = clean(body.name, LIMIT.name) || "익명";
        const text = clean(body.body, LIMIT.body + 1);
        const pw = typeof body.password === "string" ? body.password : "";
        if (!text) return fail("내용을 적어주세요.");
        if ([...text].length > LIMIT.body) return fail(`내용은 ${LIMIT.body}자까지 쓸 수 있어요.`);
        if (pw.length < LIMIT.pwMin || pw.length > LIMIT.pwMax) return fail(`비밀번호는 ${LIMIT.pwMin}~${LIMIT.pwMax}자로 적어주세요.`);

        // 봇 검사 (Turnstile)
        if (env.TURNSTILE_SECRET) {
          if (!body.token) return fail("봇 확인이 필요해요. 잠시 후 다시 눌러주세요.");
          const ok = await verifyTurnstile(env.TURNSTILE_SECRET, body.token, ip);
          if (!ok) return fail("봇 확인에 실패했어요. 새로고침 후 다시 시도해주세요.", 403);
        }
        // 내용 필터
        const bad = checkText(name + " " + text);
        if (bad) return fail(bad);

        const now = Date.now();
        // 같은 IP 연속 작성 막기
        const last = await env.DB.prepare("SELECT ip_hash, created_at FROM notes ORDER BY id DESC LIMIT 1").first();
        if (last && last.ip_hash === ipHash && now - last.created_at < CONSECUTIVE_HOURS * 3600e3)
          return fail("방금 남겨주셨어요! 다른 분이 남긴 다음에 또 써주세요 :)", 429);
        // 하루 최대 개수
        const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM notes WHERE ip_hash = ? AND created_at > ?")
          .bind(ipHash, now - 86400e3).first();
        if (day && day.n >= DAILY_MAX_PER_IP) return fail("오늘은 충분히 남겨주셨어요. 내일 또 와주세요!", 429);
        // 똑같은 글 반복 막기
        const dup = await env.DB.prepare("SELECT 1 FROM notes WHERE body = ? AND created_at > ? LIMIT 1")
          .bind(text, now - 7 * 86400e3).first();
        if (dup) return fail("같은 내용의 메모가 이미 있어요.");

        const mode = await getMode(env);
        const status = mode === "approval" ? "pending" : "public";
        const salt = randomHex(16), hash = await pbkdf2(pw, salt);
        const r = await env.DB.prepare(
          "INSERT INTO notes (name, body, pw_hash, pw_salt, ip_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(name, text, hash, salt, ipHash, status, now).run();
        return json({ ok: true, status, note: { id: r.meta.last_row_id, name, body: text, created_at: now } });
      }

      /* ── 글 지우기 (작성자 비밀번호 또는 마스터 비밀번호) ── */
      const m = path.match(/^\/notes\/(\d+)\/delete$/);
      if (m) {
        if (await tooManyFails(env, ipHash)) return fail("비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 시도해주세요.", 429);
        const pw = typeof body.password === "string" ? body.password : "";
        const note = await env.DB.prepare("SELECT id, pw_hash, pw_salt FROM notes WHERE id = ?").bind(+m[1]).first();
        if (!note) return fail("이미 지워진 메모예요.", 404);
        const ok = (await isMaster(env, pw)) || (pw && safeEqual(await pbkdf2(pw, note.pw_salt), note.pw_hash));
        if (!ok) { await addFail(env, ipHash); return fail("비밀번호가 맞지 않아요.", 403); }
        await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(note.id).run();
        return json({ ok: true });
      }

      /* ── 관리자 (마스터 비밀번호) ── */
      if (path === "/admin") {
        if (!env.ADMIN_PASSWORD) return fail("ADMIN_PASSWORD가 설정되지 않았어요.", 500);
        if (await tooManyFails(env, ipHash)) return fail("비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 시도해주세요.", 429);
        if (!(await isMaster(env, body.password))) { await addFail(env, ipHash); return fail("마스터 비밀번호가 아니에요.", 403); }
        const act = body.action;
        if (act === "mode") {
          if (!["open", "approval"].includes(body.mode)) return fail("mode는 open 또는 approval");
          await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(body.mode).run();
        } else if (act === "approve") {
          await env.DB.prepare("UPDATE notes SET status = 'public' WHERE id = ?").bind(+body.id).run();
        } else if (act === "approveAll") {
          await env.DB.prepare("UPDATE notes SET status = 'public' WHERE status = 'pending'").run();
        } else if (act === "delete") {
          await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(+body.id).run();
        } else if (act !== "list") return fail("알 수 없는 작업이에요.");
        const mode = await getMode(env);
        const { results } = await env.DB.prepare(
          "SELECT id, name, body, status, created_at FROM notes ORDER BY id DESC LIMIT 1000").all();
        return json({ ok: true, mode, notes: results });
      }

      return fail("없는 주소예요.", 404);
    } catch (e) {
      console.error(e);
      return fail("서버에서 문제가 생겼어요. 잠시 후 다시 시도해주세요.", 500);
    }
  },
};

/* ── 도우미 ── */
async function readJson(req) {
  const len = +(req.headers.get("Content-Length") || 0);
  if (len > 4096) return null;
  try { const t = await req.text(); if (t.length > 4096) return null; const v = JSON.parse(t); return v && typeof v === "object" ? v : null; }
  catch { return null; }
}
// 제어문자·줄바꿈 제거, 공백 정리, 길이 자르기
function clean(v, max) {
  if (typeof v !== "string") return "";
  const s = v.normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  return [...s].slice(0, max).join("");
}
function checkText(s) {
  if (/(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|kr|io|me|co|ly|gg|xyz|site|link|shop)\b|t\.me\/|discord\.gg)/i.test(s)) return "링크는 남길 수 없어요.";
  if (/(01[016789]|0\d{1,2})[-. ]?\d{3,4}[-. ]?\d{4}/.test(s)) return "전화번호는 남길 수 없어요.";
  let t = s.normalize("NFKC").toLowerCase();
  for (const w of OK_WORDS) t = t.split(w).join("");
  const squeezed = t.replace(/[^a-z가-힣ㄱ-ㅎㅏ-ㅣ]/g, "");
  if (BAD_WORDS.some(w => squeezed.includes(w))) return "고운 말로 남겨주세요 🙏";
  return null;
}
async function getMode(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mode'").first();
  return r?.value === "approval" ? "approval" : "open";
}
async function tooManyFails(env, ipHash) {
  const since = Date.now() - FAIL_WINDOW_MIN * 60e3;
  if (Math.random() < .1) await env.DB.prepare("DELETE FROM fails WHERE ts < ?").bind(since).run();
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM fails WHERE ip_hash = ? AND ts > ?").bind(ipHash, since).first();
  return (r?.n || 0) >= FAIL_MAX;
}
const addFail = (env, ipHash) => env.DB.prepare("INSERT INTO fails (ip_hash, ts) VALUES (?, ?)").bind(ipHash, Date.now()).run();

async function isMaster(env, pw) {
  if (!env.ADMIN_PASSWORD || typeof pw !== "string" || !pw) return false;
  const [a, b] = await Promise.all([sha256(pw), sha256(env.ADMIN_PASSWORD)]);
  return safeEqual(a, b);
}
async function verifyTurnstile(secret, token, ip) {
  const form = new FormData(); form.append("secret", secret); form.append("response", String(token).slice(0, 2048)); form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const d = await r.json().catch(() => ({}));
  return d.success === true;
}

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
function randomHex(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a); }
async function sha256(s) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
async function pbkdf2(pw, saltHex) {
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, k, 256));
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
