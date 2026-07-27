/* 니가교수 #vizdemo 기출 풀이 화면 녹화 — IR용 16:9 영상 + 웹 삽입용 GIF 원본
   사람이 만든 영상이 아니라 "제품이 실시간으로 그리는 화면"이라는 게 이 영상의 값어치다.

   쓰는 법
     1) npx vite build && npx vite preview --port 4187 --strictPort
     2) playwright가 필요하다(이 저장소 의존성엔 없음 — 녹화할 때만 임시 폴더에 깔아 쓴다):
        mkdir rec && cd rec && npm init -y && npm i playwright
     3) BASE_URL=http://localhost:4187 node <이 파일 경로> ./out

   결과물 만들기 (ffmpeg)
     IR용 MP4 : ffmpeg -i out/vizdemo-raw.webm -c:v libx264 -pix_fmt yuv420p -crf 20 \
                  -preset slow -movflags +faststart 기출풀이-IR.mp4
     웹용 GIF : 그림판만 잘라 키운다 — 화면 전체를 담으면 글씨가 안 읽힌다
                ffmpeg -ss <시작> -t <길이> -i out/vizdemo-raw.webm \
                  -vf "crop=980:1080:470:0,fps=9,scale=660:-1:flags=lanczos,palettegen=stats_mode=diff" p.png
                ffmpeg -ss <시작> -t <길이> -i out/vizdemo-raw.webm -i p.png \
                  -lavfi "crop=980:1080:470:0,fps=9,scale=660:-1:flags=lanczos[x];[x][1:v]paletteuse" 장면.gif */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.argv[2] || "./out");
const BASE = process.env.BASE_URL || "http://localhost:4180";
const W = 1920, H = 1080;              // 16:9 — IR 슬라이드에 그대로 얹는다
// 녹화는 CSS 픽셀 기준이라 뷰포트와 크기를 맞춰야 회색 여백이 안 생긴다.
// 콘텐츠(640px 카드)가 1080p에서 너무 작아 보이므로 페이지 자체를 확대한다.
const ZOOM = 1.7;

// [버튼 이름 정규식, 이 장면을 몇 초 보여줄지] — 스텝 수 × 약 1.4초 + 여유
const SCENES = [
  [/미적분 30번/, 30],
  [/기하 26번/, 25],
  [/포물선 준선/, 19],
  [/벡터의 크기/, 19],
];

fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  recordVideo: { dir: OUT, size: { width: W, height: H } },
  reducedMotion: "no-preference",      // 애니메이션이 주인공 — 끄면 안 된다
});
const page = await ctx.newPage();

const hideChrome = `
  ::-webkit-scrollbar{width:0;height:0}
  html{scrollbar-width:none}
  *{cursor:none !important}
`;
await page.addStyleTag({ content: hideChrome }).catch(() => {});
await page.goto(`${BASE}/#vizdemo`, { waitUntil: "networkidle" });
await page.addStyleTag({ content: hideChrome });
await page.addStyleTag({ content: `body{zoom:${ZOOM}}` });
await page.waitForSelector(".mathviz", { timeout: 20000 });

// 그림판이 화면 한가운데 오게. 그림판이 화면보다 짧으면 문제 카드까지 함께 잡는다.
const center = async () => {
  await page.evaluate(() => {
    const board = document.querySelector(".mathviz");
    if (!board) return;
    const card = document.querySelector(".card");
    const short = board.getBoundingClientRect().height < window.innerHeight * 0.8;
    const el = short && card ? card : board;
    el.scrollIntoView({ block: short ? "start" : "center", behavior: "instant" });
    if (short) window.scrollBy(0, -30);
  });
};
await sleep(700);

// 그림판이 화면보다 길어 결론 수식이 밖으로 밀리는 장면(기하 26번 등)은
// 후반부에 수식 쪽으로 천천히 내려 준다 — 답이 안 보이는 영상이 되면 안 된다.
const revealCaption = () => page.evaluate(() => {
  const board = document.querySelector(".mathviz");
  const cap = document.querySelector(".viz-caption");
  if (!board || !cap) return false;
  const total = board.getBoundingClientRect().height;
  if (total < window.innerHeight * 0.95) return false;      // 이미 다 보인다
  cap.scrollIntoView({ block: "end", behavior: "smooth" });
  return true;
});

for (const [re, secs] of SCENES) {
  const btn = page.getByRole("button", { name: re });
  if (!(await btn.count())) { console.log(`  ⚠ 버튼 못 찾음: ${re}`); continue; }
  await btn.first().click();
  await sleep(400);
  await center();
  console.log(`  ▶ ${re.source} — ${secs}초`);
  await sleep(secs * 0.58 * 1000);
  const moved = await revealCaption();
  if (moved) console.log("     ↓ 결론 수식으로 이동");
  await sleep(secs * 0.30 * 1000);
  await revealCaption();          // 마지막 결론이 뒤늦게 붙으면서 화면 밖으로 밀리는 것 보정
  await sleep(secs * 0.12 * 1000);
}
await sleep(900);

await ctx.close();                     // 이 시점에 영상 파일이 확정된다
await browser.close();

const vids = fs.readdirSync(OUT)
  .filter(f => f.endsWith(".webm") && !f.startsWith("vizdemo-"))
  .map(f => ({ f, t: fs.statSync(path.join(OUT, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);
if (!vids.length) { console.error("영상 파일이 안 만들어졌다"); process.exit(1); }
const named = path.join(OUT, "vizdemo-raw.webm");
fs.renameSync(path.join(OUT, vids[0].f), named);
console.log(`녹화 완료: ${named} (${(fs.statSync(named).size / 1048576).toFixed(1)}MB)`);
