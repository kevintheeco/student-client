// mathcore 단위 테스트 — 교점·극점·변곡점·절편·초점을 알려진 답과 대조 (지시서 §6-1)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findRoots, findIntersections, findExtrema, findInflections,
  xIntercepts, yIntercept, conicFoci, projectFoot,
  circlePoints, tangentPointsFrom, tangentLengthFrom,
} from "../mathcore.js";
import { compileExpr } from "../exprparser.js";

const near=(a,b,eps=1e-6)=>Math.abs(a-b)<eps;

test("근: x²−4 → ±2", () => {
  const r=findRoots((x)=>x*x-4, -5, 5);
  assert.equal(r.length, 2);
  assert.ok(near(r[0], -2) && near(r[1], 2));
});

test("근: NaN 정의역 건너뛰기 — log(x+2)의 근 x=−1", () => {
  const r=findRoots(compileExpr("log(x+2)"), -3, 4.6);
  assert.equal(r.length, 1);
  assert.ok(near(r[0], -1));
});

test("교점: x² ∩ 2x → (0,0), (2,4)", () => {
  const pts=findIntersections((x)=>x*x, (x)=>2*x, -3, 5);
  assert.equal(pts.length, 2);
  assert.ok(near(pts[0][0], 0) && near(pts[0][1], 0));
  assert.ok(near(pts[1][0], 2) && near(pts[1][1], 4));
});

test("교점: 지시서 예시 exp(x)−2 ∩ log(x+2)", () => {
  const pts=findIntersections(compileExpr("exp(x)-2"), compileExpr("log(x+2)"), -1.9, 4.6);
  assert.equal(pts.length, 2);       // y=x 대칭쌍이라 교점 2개
  for(const [x,y] of pts) assert.ok(near(Math.exp(x)-2, y, 1e-5));
});

/* ── 고교수학 확장 커버리지: 접점(중근)·사차함수·삼차∩이차 ── */
test("접점: y=x² 와 y=2x−1 은 (1,1)에서 접함 — 중근도 교점으로 잡는다", () => {
  const pts=findIntersections((x)=>x*x, (x)=>2*x-1, -3, 4);
  assert.equal(pts.length, 1);
  assert.ok(near(pts[0][0], 1, 1e-4) && near(pts[0][1], 1, 1e-4));
});

test("접하는 x절편: y=(x−1)² → x=1 (부호 변화 없음)", () => {
  const xi=xIntercepts(compileExpr("(x-1)^2"), -3, 4);
  assert.equal(xi.length, 1);
  assert.ok(near(xi[0][0], 1, 1e-4));
});

test("근접-접선 오탐 없음: y=x² 와 y=2x−1.01 은 교점 0개", () => {
  assert.equal(findIntersections((x)=>x*x, (x)=>2*x-1.01, -3, 4).length, 0);
});

test("사차함수: x⁴−2x² 극값 3개(−1,0,1)·변곡점 2개(±1/√3)", () => {
  const f=compileExpr("x^4-2x^2");
  const ex=findExtrema(f, -2.5, 2.5);
  assert.equal(ex.length, 3);
  assert.equal(ex.filter(e=>e.kind==="min").length, 2);
  assert.equal(ex.filter(e=>e.kind==="max").length, 1);
  assert.ok(near(ex.find(e=>e.kind==="max").x, 0, 1e-3));
  const inf=findInflections(f, -2.5, 2.5);
  assert.equal(inf.length, 2);
  assert.ok(near(Math.abs(inf[0][0]), 1/Math.sqrt(3), 1e-3));
});

test("삼차∩이차: x³−3x 와 x²−3 → 교점 3개 (1, ±√3)", () => {
  const pts=findIntersections(compileExpr("x^3-3x"), compileExpr("x^2-3"), -3, 3);
  assert.equal(pts.length, 3);
  const xs=pts.map(p=>p[0]);
  assert.ok(near(xs[0], -Math.sqrt(3)) && near(xs[1], 1) && near(xs[2], Math.sqrt(3)));
});

test("극점: x³−3x → 극대(−1,2)·극소(1,−2)", () => {
  const ex=findExtrema((x)=>x*x*x-3*x, -3, 3);
  assert.equal(ex.length, 2);
  const mx=ex.find((e)=>e.kind==="max"), mn=ex.find((e)=>e.kind==="min");
  assert.ok(near(mx.x, -1, 1e-4) && near(mx.y, 2, 1e-4));
  assert.ok(near(mn.x, 1, 1e-4) && near(mn.y, -2, 1e-4));
});

test("변곡점: x³ → (0,0), x⁴ → 없음(부호 변화 없음)", () => {
  const inf=findInflections((x)=>x*x*x, -2, 2);
  assert.equal(inf.length, 1);
  assert.ok(near(inf[0][0], 0, 1e-4) && near(inf[0][1], 0, 1e-4));
  assert.equal(findInflections((x)=>x*x*x*x, -2, 2).length, 0);
});

test("절편: log(x+2)의 x절편 −1 / log(x)의 y절편 null", () => {
  const xi=xIntercepts(compileExpr("log(x+2)"), -1.9, 4.6);
  assert.equal(xi.length, 1);
  assert.ok(near(xi[0][0], -1) && xi[0][1]===0);
  assert.equal(yIntercept(compileExpr("log(x)")), null);
  const yi=yIntercept(compileExpr("exp(x)-2"));
  assert.ok(near(yi[0], 0) && near(yi[1], -1));
});

test("초점: 타원 a=5,b=3 → ±4 / 쌍곡선 a=2,b=√2 → ±√6 / 포물선 p=2 → (2,0)", () => {
  const e=conicFoci("ellipse", 5, 3);
  assert.ok(near(e[0][0], 4) && near(e[1][0], -4));
  const h=conicFoci("hyperbola", 2, Math.sqrt(2));
  assert.ok(near(h[0][0], Math.sqrt(6)) && near(h[1][0], -Math.sqrt(6)));
  const p=conicFoci("parabola", 0, 0, 2);
  assert.ok(near(p[0][0], 2) && near(p[0][1], 0));
  assert.throws(()=>conicFoci("circle", 1, 1));
});

test("수선의 발: A(3,4)에서 BC(0,0)-(10,0) → (3,0)", () => {
  const H=projectFoot([3,4],[0,0],[10,0]);
  assert.ok(near(H[0], 3) && near(H[1], 0));
  // 퇴화(B=C)여도 터지지 않음
  const D=projectFoot([1,1],[2,2],[2,2]);
  assert.ok(near(D[0], 2) && near(D[1], 2));
});

test("원 점열: 중심 이동 (3,−2), r=5 → 모든 점이 원 위", () => {
  const pts=circlePoints(3,-2,5,40);
  assert.equal(pts.length, 41);
  for(const [x,y] of pts) assert.ok(near(Math.hypot(x-3,y+2), 5, 1e-9));
  assert.ok(near(pts[0][0], 8) && near(pts[0][1], -2));   // t=0 → 오른쪽 끝
});

test("접점: (0,0) 중심 r=3, 외부 점 (5,0) → 대칭인 두 접점 / 내부·경계 처리", () => {
  const T=tangentPointsFrom(0,0,3,5,0);
  assert.equal(T.length, 2);
  for(const [x,y] of T){
    assert.ok(near(Math.hypot(x,y), 3));                    // 원 위
    assert.ok(near((x-5)*x+y*y, 0, 1e-9));                  // PT⊥CT (접선 조건)
  }
  assert.ok(near(T[0][0], T[1][0]) && near(T[0][1], -T[1][1]));
  assert.equal(tangentPointsFrom(0,0,3,1,0).length, 0);     // 내부 → 접선 없음
  assert.equal(tangentPointsFrom(0,0,3,3,0).length, 1);     // 원 위 → 자기 자신
  assert.ok(near(tangentLengthFrom(0,0,3,5,0), 4));         // 3-4-5
});

/* 수능 기하 26번 역검증 — 타원 x²/64+y²/16=1, 두 초점에서 그은 두 직선에 접하고
   중심이 y축 음수부에 있는 원 C. 풀이가 낸 A·B·r이 실제로 접선 조건을 만족하는지 */
test("기하 26번: A(√37, 3√3/2)·B(0,−9√3/2)·r=9의 접점이 직선 AF·AF′ 위에 있다", () => {
  const A=[Math.sqrt(37), 3*Math.sqrt(3)/2], B=[0, -9*Math.sqrt(3)/2], r=9;
  const c=4*Math.sqrt(3), F=[c,0], Fp=[-c,0];
  // A는 타원 위, 초점거리 합 = 2a = 16
  assert.ok(near(A[0]**2/64 + A[1]**2/16, 1, 1e-9));
  assert.ok(near(Math.hypot(A[0]-F[0],A[1])+Math.hypot(A[0]-Fp[0],A[1]), 16, 1e-9));
  // 접점 두 개가 각각 직선 AF′·AF 위 (외적 = 0)
  const onLine=(P,Q,T)=>(Q[0]-P[0])*(T[1]-P[1])-(Q[1]-P[1])*(T[0]-P[0]);
  const T=tangentPointsFrom(B[0],B[1],r,A[0],A[1]);
  assert.equal(T.length, 2);
  assert.ok(near(onLine(A,Fp,T[0]), 0, 1e-8));
  assert.ok(near(onLine(A,F, T[1]), 0, 1e-8));
  // 접선 길이 = 8 = a, 사각형 AFBF′ 넓이 = ½r(AF+AF′) = 8r = 72
  assert.ok(near(tangentLengthFrom(B[0],B[1],r,A[0],A[1]), 8, 1e-9));
  assert.ok(near(8*r, 72));
  // 대각선 분할로 잰 넓이도 72 — ½·FF′·(y_A + |y_B|)
  assert.ok(near(0.5*(2*c)*(A[1]-B[1]), 72, 1e-9));
});
