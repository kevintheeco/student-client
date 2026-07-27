// geointeract — 기하 상호작용 엔진: 손글씨 스트로크 → 도형 인식 → 정답 모델 비교 (§4)
// 1차: 규칙 기반(오프라인, 즉시) — 검증된 브라우저 PoC 로직 이식. node --test로 단위 테스트.
// 2차: recognizeAI — 스트로크 이미지+지오메트리 요약을 AI 비전에 보내 장면 스크립트로 재구성
//      (ai.js는 함수 안에서 동적 import — 규칙 기반 경로는 브라우저 의존성 0 유지)
import { projectFoot } from "../ui/mathviz/mathcore.js";
import { validateScript, SCENE_SCHEMA_PROMPT } from "../ui/mathviz/scenescript.js";

const dist=(a,b)=>Math.hypot(a[0]-b[0], a[1]-b[1]);

// 점 p에서 직선 ab까지 거리 (PoC distToSeg — 수선의 발 기준, 비클램프)
const distToLine=(p,a,b)=>dist(p, projectFoot(p,a,b));

// Ramer–Douglas–Peucker 단순화 — AI 인식 경로의 지오메트리 요약용(5단계)에도 공용
function rdp(pts, eps=4){
  if(pts.length<3)return pts.slice();
  const a=pts[0], b=pts[pts.length-1];
  let idx=-1, dmax=-1;
  for(let i=1;i<pts.length-1;i++){
    const d=distToLine(pts[i],a,b);
    if(d>dmax){dmax=d;idx=i;}
  }
  if(dmax<=eps)return[a,b];
  const l=rdp(pts.slice(0,idx+1),eps), r=rdp(pts.slice(idx),eps);
  return l.slice(0,-1).concat(r);
}

// convex hull — monotone chain (PoC 이식)
function hull(pts){
  if(pts.length<3)return pts.slice();
  const P=[...pts].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const lo=[],hi=[];
  for(const p of P){while(lo.length>1&&cross(lo[lo.length-2],lo[lo.length-1],p)<=0)lo.pop();lo.push(p);}
  for(const p of P.reverse()){while(hi.length>1&&cross(hi[hi.length-2],hi[hi.length-1],p)<=0)hi.pop();hi.push(p);}
  return lo.slice(0,-1).concat(hi.slice(0,-1));
}

// hull에서 넓이 최대 3점 = 삼각형 꼭짓점 (PoC 이식 — hull이 작아 O(n³) 무해)
function bestTriangle(h){
  let best=null, ba=-1;
  for(let i=0;i<h.length;i++)for(let j=i+1;j<h.length;j++)for(let k=j+1;k<h.length;k++){
    const a=Math.abs((h[j][0]-h[i][0])*(h[k][1]-h[i][1])-(h[k][0]-h[i][0])*(h[j][1]-h[i][1]))/2;
    if(a>ba){ba=a;best=[h[i],h[j],h[k]];}
  }
  return {tri:best, area:ba};
}

// 스트로크 직선성 — 끝점 직선 대비 최대 이탈 < 12%·길이 + 8px (PoC 이식)
function isStraight(s){
  if(!s||s.length<2)return false;
  const a=s[0], b=s[s.length-1], L=dist(a,b);
  if(L<40)return false;
  return s.every(p=>distToLine(p,a,b)<0.12*L+8);
}

// PenPad dump({pages:[[{pts:[{x,y,p}],col,sz}]],w,h}) 또는 [[x,y]...] 배열 → [[[x,y],...],...]
function normalizeStrokes(dump){
  if(Array.isArray(dump))return dump.filter(s=>s&&s.length>1);
  const pg=(dump&&Array.isArray(dump.pages)&&dump.pages[0])||[];
  return pg.map(s=>(s.pts||[]).map(p=>[p.x,p.y])).filter(s=>s.length>1);
}

/* 1차 인식(규칙 기반, 오프라인): 스트로크 → 기하 모델
   삼각형: 전체 점 convex hull → 넓이 최대 3점 = 꼭짓점, 밑변 = 최장변, A = 그 대각.
   보조선(높이): 끝점이 A·H 반경 0.28√area 안에 드는 직선 스트로크가 있으면 drawn. */
function recognize(strokes,{kind="triangle",minArea=8000}={}){
  if(kind!=="triangle")return{ok:false,reason:"unsupported-kind"};
  const all=strokes.flat();
  if(all.length<6)return{ok:false,reason:"empty"};
  const {tri,area}=bestTriangle(hull(all));
  if(!tri||area<minArea)return{ok:false,reason:"too-small"};
  const sides=[[tri[0],tri[1],tri[2]],[tri[1],tri[2],tri[0]],[tri[2],tri[0],tri[1]]]
    .map(([a,b,c])=>({a,b,c,len:dist(a,b)}));
  const base=sides.reduce((x,y)=>x.len>y.len?x:y);
  const A=base.c, B=base.a, C=base.b;          // A=꼭짓점, BC=밑변
  const H=projectFoot(A,B,C);
  const r=0.28*Math.sqrt(area);
  const near=(p,q)=>dist(p,q)<r;
  const heightDrawn=strokes.some(s=>{
    if(!isStraight(s))return false;
    const e1=s[0], e2=s[s.length-1];
    return (near(e1,A)&&near(e2,H))||(near(e2,A)&&near(e1,H));
  });
  return {
    ok:true, kind:"triangle", area,
    vertices:{A,B,C}, foot:H,
    aux:[{kind:"height", from:"A", to:"H", drawn:heightDrawn}],
  };
}

// hull에서 넓이 최대 4점 = 사각형 꼭짓점 (hull 순서 유지 → 둘레 순서 그대로)
function bestQuad(h){
  if(h.length<4)return{quad:null,area:0};
  const tri=(p,q,r)=>Math.abs((q[0]-p[0])*(r[1]-p[1])-(r[0]-p[0])*(q[1]-p[1]))/2;
  let best=null,ba=-1;
  for(let i=0;i<h.length;i++)for(let j=i+1;j<h.length;j++)
    for(let k=j+1;k<h.length;k++)for(let l=k+1;l<h.length;l++){
      const a=tri(h[i],h[j],h[k])+tri(h[i],h[k],h[l]);
      if(a>ba){ba=a;best=[h[i],h[j],h[k],h[l]];}
    }
  return {quad:best,area:ba};
}

/* 사각형 인식: 꼭짓점 4개(hull 최대넓이) + 보조선(대각선 AC 또는 BD) 작도 여부.
   시나리오: 사각형 넓이 → 대각선을 그어 삼각형 2개로 분할 */
function recognizeQuad(strokes,{minArea=8000}={}){
  const all=strokes.flat();
  if(all.length<8)return{ok:false,reason:"empty"};
  const {quad,area}=bestQuad(hull(all));
  if(!quad||area<minArea)return{ok:false,reason:"too-small"};
  const [A,B,C,D]=quad;
  const r=0.28*Math.sqrt(area);
  const near=(p,q)=>dist(p,q)<r;
  let drawn=false,pair="AC";
  for(const s of strokes){
    if(!isStraight(s))continue;
    const e1=s[0],e2=s[s.length-1];
    if((near(e1,A)&&near(e2,C))||(near(e2,A)&&near(e1,C))){drawn=true;pair="AC";break;}
    if((near(e1,B)&&near(e2,D))||(near(e2,B)&&near(e1,D))){drawn=true;pair="BD";break;}
  }
  return {
    ok:true, kind:"quad", area,
    vertices:{A,B,C,D},
    aux:[{kind:"diagonal", pair, drawn}],
  };
}

/* 원 최소제곱 피팅 (Kåsa): x²+y²+ax+by+c=0 의 a,b,c를 정규방정식으로 풀어
   중심 (-a/2,-b/2), 반지름 √(a²/4+b²/4−c) — 지시서 §4-1 명시 항목 */
function fitCircle(pts){
  const n=pts.length;
  if(n<6)return null;
  let sx=0,sy=0,sxx=0,syy=0,sxy=0,sxz=0,syz=0,sz=0;
  for(const [x,y] of pts){
    const z=x*x+y*y;
    sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;sxz+=x*z;syz+=y*z;sz+=z;
  }
  // [sxx sxy sx][a]   [-sxz]
  // [sxy syy sy][b] = [-syz]
  // [sx  sy  n ][c]   [-sz ]
  const det3=(m)=>m[0]*(m[4]*m[8]-m[5]*m[7])-m[1]*(m[3]*m[8]-m[5]*m[6])+m[2]*(m[3]*m[7]-m[4]*m[6]);
  const M=[sxx,sxy,sx, sxy,syy,sy, sx,sy,n], D=det3(M);
  if(Math.abs(D)<1e-9)return null;
  const a=det3([-sxz,sxy,sx, -syz,syy,sy, -sz,sy,n])/D;
  const b=det3([sxx,-sxz,sx, sxy,-syz,sy, sx,-sz,n])/D;
  const c=det3([sxx,sxy,-sxz, sxy,syy,-syz, sx,sy,-sz])/D;
  const r2=(a*a+b*b)/4-c;
  if(!(r2>0))return null;
  return {center:[-a/2,-b/2], r:Math.sqrt(r2)};
}

/* 원 인식: 곡선 획들을 피팅 → 잔차·각도 커버리지 게이트 → 반지름/지름 작도 여부.
   시나리오: 원의 넓이·둘레 → 반지름(또는 지름)을 표시해야 식으로 간다 */
function recognizeCircle(strokes,{minR=45}={}){
  const curved=strokes.filter(s=>s.length>=8&&!isStraight(s));
  const pts=curved.flat();
  if(pts.length<12)return{ok:false,reason:"no-curve"};
  const fit=fitCircle(pts);
  if(!fit||fit.r<minR)return{ok:false,reason:"too-small"};
  const {center,r}=fit;
  // 잔차: 손떨림 허용치 안에서 원 위에 있어야 (rms 12%·r)
  let se=0;
  for(const p of pts){const e=dist(p,center)-r;se+=e*e;}
  if(Math.sqrt(se/pts.length)>0.12*r)return{ok:false,reason:"not-round"};
  // 각도 커버리지: 24칸 중 20칸 이상 (호 조각만 그린 건 원이 아님)
  const bins=new Array(24).fill(false);
  for(const p of pts){
    const a=Math.atan2(p[1]-center[1],p[0]-center[0]);
    bins[Math.floor(((a+Math.PI)/(2*Math.PI))*24)%24]=true;
  }
  if(bins.filter(Boolean).length<20)return{ok:false,reason:"open-arc"};
  // 반지름/지름 작도: 직선 획이 중심~둘레(반지름) 또는 둘레~둘레·중심 통과(지름)
  let drawn=false, radEnd=null;
  for(const s of strokes){
    if(!isStraight(s))continue;
    const e1=s[0],e2=s[s.length-1];
    const onCirc=(p)=>Math.abs(dist(p,center)-r)<0.2*r;
    const nearCen=(p)=>dist(p,center)<0.25*r;
    if((nearCen(e1)&&onCirc(e2))||(nearCen(e2)&&onCirc(e1))){drawn=true;radEnd=onCirc(e2)?e2:e1;break;}
    if(onCirc(e1)&&onCirc(e2)&&distToLine(center,e1,e2)<0.15*r){drawn=true;radEnd=e1;break;}   // 지름
  }
  return {ok:true, kind:"circle", center, r, area:Math.PI*r*r,
    aux:[{kind:"radius", drawn, end:radEnd}]};
}

/* 다각형 변 커버리지 (0~1, 최소 변 기준) — 글씨 hull 가짜 도형 차단 게이트 공용 */
function polygonCoverage(strokes, pts, tol=16, n=14){
  if(!pts||pts.length<3)return 0;
  const all=strokes.flat();
  let worst=1;
  for(let i=0;i<pts.length;i++){
    const p=pts[i], q=pts[(i+1)%pts.length];
    let hit=0;
    for(let k=0;k<=n;k++){
      const s=[p[0]+(q[0]-p[0])*k/n, p[1]+(q[1]-p[1])*k/n];
      if(all.some(pt=>dist(pt,s)<tol))hit++;
    }
    worst=Math.min(worst,hit/(n+1));
  }
  return worst;
}

/* 변 커버리지: 인식된 삼각형의 세 변이 실제 획으로 얼마나 덮였는지 (0~1, 최소값).
   일반 풀이 패드의 '글씨' hull에서 나오는 가짜 삼각형을 걸러낸다 —
   글씨 뭉치는 hull 가장자리를 획이 따라가지 않으므로 커버리지가 낮다. */
function triangleCoverage(strokes, model, tol=16, n=14){
  if(!model||!model.ok)return 0;
  const all=strokes.flat();
  const {A,B,C}=model.vertices;
  let worst=1;
  for(const [p,q] of [[A,B],[B,C],[C,A]]){
    let hit=0;
    for(let k=0;k<=n;k++){
      const s=[p[0]+(q[0]-p[0])*k/n, p[1]+(q[1]-p[1])*k/n];
      if(all.some(pt=>dist(pt,s)<tol))hit++;
    }
    worst=Math.min(worst,hit/(n+1));
  }
  return worst;
}

/* 비교(diff): 학생 모델 vs 요구사항 → {correct, missing, wrong, extra}
   requirements.aux: 필요한 보조선 목록 (기본: 높이). 5단계 기출은행 정답 모델도 이 계약 사용 */
const AUX_LABEL={height:"높이 AH", diagonal:"대각선", radius:"반지름 r"};
const DEFAULT_AUX={triangle:"height", quad:"diagonal", circle:"radius"};
function compare(model, requirements){
  const kind=(model&&model.kind)||"triangle";
  const req=requirements||{aux:[DEFAULT_AUX[kind]||"height"]};
  const out={correct:[], missing:[], wrong:[], extra:[]};
  if(!model||!model.ok){
    out.missing.push({kind:"shape",label:kind==="quad"?"사각형":kind==="circle"?"원":"삼각형"});
    return out;
  }
  if(kind==="circle"){
    out.correct.push({kind:"shape",label:"원"});
  }else{
    const verts=kind==="quad"?["A","B","C","D"]:["A","B","C"];
    const sides=kind==="quad"?["AB","BC","CD","DA"]:["AB","BC","CA"];
    for(const v of verts)out.correct.push({kind:"vertex",label:v});
    for(const s of sides)out.correct.push({kind:"side",label:s});
  }
  for(const auxKind of (req.aux||[])){
    const found=(model.aux||[]).find(a=>a.kind===auxKind);
    const item={kind:"auxline",label:AUX_LABEL[auxKind]||auxKind,aux:auxKind};
    if(found&&found.drawn)out.correct.push(item);
    else out.missing.push(item);
  }
  return out;
}

/* ── 2차 인식: AI 비전 (§4-1-2) ──
   스트로크를 RDP로 요약한 지오메트리 텍스트 + (선택) 렌더 이미지로 AI에 보내
   장면 스크립트 JSON을 받는다. 실패·형식 불일치면 null — 호출부는 규칙 기반으로 폴백. */
/* 획 하나의 모양 특징 — 함수 그래프 복원용(대표 지시 2026-07-27: 학생이 그린
   삼차·이차 그래프를 읽어 다시 구성해야 한다). 좌표는 화면 픽셀(y가 아래로 증가)이라
   극값은 수학 좌표 기준으로 뒤집어 적는다. 극값 0개=단조 / 1개=이차꼴 / 2개=삼차꼴. */
function curveFeatures(s){
  const p=rdp(s,4);
  if(p.length<2)return null;   // 직선은 2점으로 줄어든다 — 축 판별에 꼭 필요하니 버리면 안 된다
  const xs=p.map(q=>q[0]), ys=p.map(q=>q[1]);
  const bbox=[Math.round(Math.min(...xs)),Math.round(Math.min(...ys)),
              Math.round(Math.max(...xs)),Math.round(Math.max(...ys))];
  const w=bbox[2]-bbox[0], h=bbox[3]-bbox[1];
  let axis=null;                                   // 축 후보: 곧으면서 거의 수평/수직
  if(isStraight(s)){
    if(h<=Math.max(6,w*0.08))axis="h";
    else if(w<=Math.max(6,h*0.08))axis="v";
  }
  let inc=0,dec=0;                                 // x가 한 방향이면 y=f(x) 그래프로 볼 수 있다
  for(let i=1;i<p.length;i++){const d=p[i][0]-p[i-1][0];if(d>1)inc++;else if(d<-1)dec++;}
  const monotoneX=(inc===0||dec===0)&&(inc+dec)>0;
  const turns=[];                                  // 극값 후보: y 진행 방향이 바뀌는 지점
  const minStep=Math.max(3,h*0.06);
  let dir=0,lastIdx=0,segStart=0;
  for(let i=1;i<p.length;i++){
    const dy=p[i][1]-p[lastIdx][1];
    if(Math.abs(dy)<minStep)continue;
    const nd=dy>0?1:-1;
    if(dir!==0&&nd!==dir){
      // 전환이 감지된 지점이 아니라 구간의 실제 꼭짓점을 보고한다(단순화 때문에 한 칸씩 밀렸다)
      let b=segStart;
      for(let k=segStart;k<=i;k++)if(dir>0?p[k][1]>p[b][1]:p[k][1]<p[b][1])b=k;
      // 픽셀에서 아래로 가다 위로 꺾임 = 수학 극소
      turns.push({at:[Math.round(p[b][0]),Math.round(p[b][1])],kind:dir>0?"min":"max"});
      segStart=b;
    }
    dir=nd;lastIdx=i;
  }
  let bend=0,prevSign=0;                           // 변곡 후보: 굽는 방향이 바뀐 횟수
  for(let i=1;i<p.length-1;i++){
    const cr=(p[i][0]-p[i-1][0])*(p[i+1][1]-p[i][1])-(p[i][1]-p[i-1][1])*(p[i+1][0]-p[i][0]);
    if(Math.abs(cr)<1)continue;
    const sg=cr>0?1:-1;
    if(prevSign&&sg!==prevSign)bend++;
    prevSign=sg;
  }
  return {bbox,axis,monotoneX,turns,bendChanges:bend};
}

/* 축 두 획에서 좌표계를 정한다 — 원점(픽셀)과 한 칸 크기.
   눈금 표시는 손그림에 거의 없으므로, 곡선이 대략 ±4칸에 담기도록 한 칸을 잡는다.
   이걸 코드가 계산해 줘야 AI가 픽셀값을 그대로 뱉지 않는다(실측: 프롬프트로만 시키면 계속 픽셀로 냈다). */
function frameFromAxes(feats){
  const hi=feats.findIndex(f=>f&&f.axis==="h"), vi=feats.findIndex(f=>f&&f.axis==="v");
  if(hi<0||vi<0)return null;
  const hb=feats[hi].bbox, vb=feats[vi].bbox;
  const ox=(vb[0]+vb[2])/2, oy=(hb[1]+hb[3])/2;   // 세로축의 x, 가로축의 y = 원점
  let maxr=0;
  feats.forEach((f,i)=>{
    if(!f||i===hi||i===vi)return;
    maxr=Math.max(maxr,Math.abs(f.bbox[0]-ox),Math.abs(f.bbox[2]-ox),
                       Math.abs(f.bbox[1]-oy),Math.abs(f.bbox[3]-oy));
  });
  const unit=maxr>20?maxr/4:50;
  return {origin:[Math.round(ox),Math.round(oy)],unit:Math.round(unit)};
}

/* 점열에 deg차 다항식 최소제곱 피팅 (정규방정식 + 가우스 소거).
   AI에게 "차수를 세어 계수를 맞춰라"라고 시키면 부호를 자주 뒤집는다 — 코드가 구해서 넘긴다. */
function fitPolynomial(pts, deg){
  const n=deg+1;
  if(!pts||pts.length<n)return null;
  const A=Array.from({length:n},()=>new Array(n+1).fill(0));
  for(const [x,y] of pts){
    const pw=new Array(2*deg+1);pw[0]=1;
    for(let k=1;k<=2*deg;k++)pw[k]=pw[k-1]*x;
    for(let i=0;i<n;i++){
      for(let j=0;j<n;j++)A[i][j]+=pw[i+j];
      A[i][n]+=pw[i]*y;
    }
  }
  for(let c=0;c<n;c++){                       // 부분 피벗 가우스 소거
    let piv=c;
    for(let r=c+1;r<n;r++)if(Math.abs(A[r][c])>Math.abs(A[piv][c]))piv=r;
    if(Math.abs(A[piv][c])<1e-12)return null;
    [A[c],A[piv]]=[A[piv],A[c]];
    for(let r=0;r<n;r++){
      if(r===c)continue;
      const f=A[r][c]/A[c][c];
      for(let k=c;k<=n;k++)A[r][k]-=f*A[c][k];
    }
  }
  return A.map((row,i)=>row[n]/A[i][i]);      // [a0, a1, …, adeg]
}
// 계수 → expr 문자열 (렌더러가 파싱할 수 있는 형태)
function polyExpr(co,{eps=0.05}={}){
  const t=[];
  for(let k=co.length-1;k>=0;k--){
    let c=co[k];
    if(Math.abs(c)<eps)continue;
    c=+c.toFixed(2);
    const mag=Math.abs(c)===1&&k>0?"":String(Math.abs(c));
    const v=k===0?"":(k===1?"x":"x^"+k);
    t.push((c<0?"-":t.length?"+":"")+mag+v);
  }
  return t.length?t.join(""):"0";
}
// 획 하나 → 복원 후보식. 차수는 극값 개수로 정한다(0→1차, 1→2차, 2→3차)
function fitCurveExpr(mathPts, turnCount){
  const deg=Math.min(3,Math.max(1,(turnCount|0)+1));
  const co=fitPolynomial(mathPts,deg);
  if(!co)return null;
  // 잔차(rms) — 크면 다항식이 아닐 수 있으니 AI가 참고만 하도록 함께 준다
  let se=0;
  for(const [x,y] of mathPts){
    let v=0,p=1;
    for(let k=0;k<co.length;k++){v+=co[k]*p;p*=x;}
    se+=(v-y)*(v-y);
  }
  return {degree:deg, expr:polyExpr(co), rms:+Math.sqrt(se/mathPts.length).toFixed(3)};
}

function strokeSummary(strokes){
  const all=strokes.flat();
  const h=hull(all).map(p=>[Math.round(p[0]),Math.round(p[1])]);
  const {area}=h.length>=3?bestTriangle(h):{area:0};
  const feats=strokes.map(curveFeatures);
  const frame=frameFromAxes(feats);
  // 픽셀 → 수학 좌표 (원점 기준, y는 위가 +)
  const toMath=(p)=>[+((p[0]-frame.origin[0])/frame.unit).toFixed(2),
                     +((frame.origin[1]-p[1])/frame.unit).toFixed(2)];
  return JSON.stringify({
    strokeCount:strokes.length,
    strokes:strokes.map((s,i)=>({
      points:s.length,
      simplified:rdp(s,6).map(p=>[Math.round(p[0]),Math.round(p[1])]),
      straight:isStraight(s),
      ...(feats[i]||{}),
      // frame이 있으면 수학 좌표 + 코드가 최소제곱으로 구한 후보식까지 준다
      ...(frame?(()=>{
        const mp=rdp(s,6).map(toMath);
        const isAxis=feats[i]&&feats[i].axis;
        return {math:mp,
          mathTurns:(feats[i]?.turns||[]).map(t=>({at:toMath(t.at),kind:t.kind})),
          ...(isAxis?{}:{fit:fitCurveExpr(mp,(feats[i]?.turns||[]).length)})};
      })():{}),
    })),
    convexHull:h,
    maxTriangleArea:Math.round(area||0),
    // 축으로 보이는 획이 있으면 원점·눈금을 잡을 근거가 된다(없으면 -1)
    axes:{h:feats.findIndex(f=>f&&f.axis==="h"),v:feats.findIndex(f=>f&&f.axis==="v")},
    frame,   // null이면 축을 못 찾은 것 — 이때만 AI가 좌표계를 스스로 정한다
  });
}

async function recognizeAI(strokes, pngBase64, opts={}, signal){
  const { callAI }=await import("./ai.js");   // 동적 import — 순수 함수 경로와 분리
  const sys="너는 학생이 손으로 그린 수학 그림(그래프·도형)을 벡터 장면 스크립트로 재구성하는 도구야. "+
    "지오메트리 요약의 좌표(픽셀, y는 아래로 증가)를 근거로 하되 손떨림은 정규화하고, 실제로 그려진 요소만 옮겨. "+
    "view는 그림 전체가 들어가게 잡아. 반드시 JSON만 출력해(코드블록·설명 금지).\n"+
    "[함수 그래프를 그린 경우 — 순서대로]\n"+
    "★ 좌표계: 요약에 frame이 있으면 각 획의 math(그리고 mathTurns)가 이미 수학 좌표로 환산된 값이다. "+
    "그 값만 쓰고 simplified(픽셀)는 참고만 해라. frame이 null일 때만 네가 원점·한 칸을 정해 환산해라. "+
    "최종 JSON의 view·domain·at·center·from·to는 전부 수학 좌표여야 한다 — 픽셀값(세 자리 수)이 남아 있으면 틀린 것이다.\n"+
    "② 곡선 획은 반드시 plot의 expr로 복원해라(점열을 segment로 흉내 내지 마라). "+
    "★ 획에 fit이 있으면 그건 코드가 최소제곱으로 이미 구한 식이다(fit.expr, fit.degree, fit.rms). "+
    "그 식을 그대로 써라 — 차수도 부호도 계수도 네가 다시 추정하지 마라. "+
    "계수를 보기 좋게 다듬는 것만 허용한다(1.04x^3-3.07x → x^3-3x 처럼, 0.1 이내 반올림이고 모양이 안 바뀔 때만). "+
    "fit.rms가 0.3보다 크면 다항식이 아닐 수 있으니 그때만 모양을 보고 직접 판단해라.\n"+
    "fit이 없을 때만 극값 개수로 차수를 정해라 — turns 0개=단조 / 1개=이차 / 2개=삼차.\n"+
    "③ 극값의 위치·y값과 x축을 지나는 지점이 학생 그림과 최대한 맞도록 계수를 정해라. 정확히 안 맞으면 모양(극값 개수·오목볼록·절편 부호)이 같은 쪽을 택해라.\n"+
    "★ 부호 규칙(자주 뒤집는다 — 반드시 지켜라). mathTurns는 왼쪽부터 순서대로이고 kind는 수학 좌표 기준이다. "+
    "삼차: 왼쪽 극값이 max(극대)면 최고차항 계수는 양수, min(극소)면 음수다. "+
    "이차: 극값이 min이면 계수 양수(아래로 볼록), max면 음수. "+
    "식을 세운 뒤 그 x에서 실제로 극대/극소가 맞는지 미분해서 검산하고, 어긋나면 부호를 뒤집어라.\n"+
    "④ 곡선이 둘 이상이면 각각 다른 id를 주고, 교점 좌표는 직접 쓰지 말고 intersections 스텝으로 계산시켜라.\n"+
    "⑤ 학생이 실제로 안 그린 축·눈금·라벨을 지어내 넣지 마라.\n"+SCENE_SCHEMA_PROMPT;
  const blocks=[];
  if(pngBase64)blocks.push({type:"image",source:{type:"base64",media_type:"image/png",data:pngBase64}});
  blocks.push({type:"text",text:"[스트로크 지오메트리 요약]\n"+strokeSummary(strokes)+
    "\n\n학생이 그린 도형을 장면 스크립트 JSON으로 재구성해."+(opts.hint?"\n[문항 맥락] "+opts.hint:"")});
  try{
    const r=await callAI(sys,blocks,true,{maxTok:2600},signal);   // 곡선 여러 개 + plot 식 복원은 1600으로 잘렸다
    return validateScript(r).ok?r:null;
  }catch(e){
    if(e&&e.name!=="AbortError")console.warn("[geointeract] AI 인식 실패 — 규칙 기반 폴백",e);
    return null;
  }
}

export {
  dist, distToLine, rdp, hull, bestTriangle, bestQuad, isStraight,
  normalizeStrokes, recognize, recognizeQuad, fitCircle, recognizeCircle, compare, curveFeatures,
  triangleCoverage, polygonCoverage, strokeSummary, recognizeAI,
};
