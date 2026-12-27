const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fresh,
  demo,
  saveItem,
  change,
  isRecent,
  visitLabel,
  pool,
  pending,
  draw,
} = require("../miniprogram/lib/book");

const first = () => 0;
const ids = (rows) => rows.map((x) => x.id);

test("只有打卡才更新用餐时间，编辑、暂停和放回想吃均保留", (t) => {
  let now = new Date(2026, 4, 12, 12).getTime();
  t.mock.method(Date, "now", () => now);
  const start = draw(saveItem(fresh(), { name: "面馆" }), first);
  const id = start.last;
  assert.equal(start.items[0].lastVisitedAt, undefined);
  const eaten = change(start, id, "eaten");
  const at = now;
  assert.equal(eaten.items[0].lastVisitedAt, at);
  assert.equal(visitLabel(eaten.items[0]), "今天吃过");

  now += 86400000;
  const edited = saveItem(eaten, { name: "面馆", note: "少辣" }, id);
  const paused = change(edited, id, "pause");
  const want = change(paused, id, "want");
  for (const b of [edited, paused, want]) {
    assert.equal(b.items[0].lastVisitedAt, at);
    assert.equal(b.items[0].visits, 1);
  }
  const again = change(want, id, "eaten");
  assert.equal(again.items[0].lastVisitedAt, now);
  assert.equal(again.items[0].visits, 2);
  assert.equal(want.items[0].lastVisitedAt, at);
});

test("旧版记录不从创建时间推断打卡日期，默认不过滤近期用餐", () => {
  assert.equal(fresh().avoidRecent, false);
  const legacy = demo();
  delete legacy.avoidRecent;
  legacy.revisit = true;
  const old = legacy.items[3];
  assert.equal(old.visits, 1);
  assert.equal(visitLabel(old), "");
  assert.equal(isRecent(old), false);
  const edited = saveItem(legacy, { ...old, note: "加醋" }, old.id);
  assert.equal(edited.items[3].lastVisitedAt, undefined);
  assert.deepEqual(
    ids(pool({ ...edited, avoidRecent: true })),
    ids(pool(legacy)),
  );
  assert.ok(ids(pool(change(legacy, old.id, "eaten"))).includes(old.id));
});

test("近七天按连续 168 小时计算，含吃过和放回想吃都遵守开关", (t) => {
  let now = new Date(2026, 4, 12, 18).getTime();
  t.mock.method(Date, "now", () => now);
  const eaten = change(
    { ...demo(), budget: 1, type: 2, revisit: true },
    "demo0",
    "eaten",
  );
  assert.deepEqual(ids(pool(eaten)), ["demo0", "demo3"]);
  const filtered = { ...eaten, avoidRecent: true };
  assert.deepEqual(ids(pool(filtered)), ["demo3"]);
  assert.equal(draw(filtered, first).last, "demo3");
  const want = change({ ...filtered, revisit: false }, "demo0", "want");
  assert.deepEqual(pending(want), []);
  assert.throws(() => draw(want), /没有符合条件/);
  assert.equal(draw({ ...want, avoidRecent: false }, first).last, "demo0");

  now += 168 * 3600000 - 1;
  assert.equal(isRecent(want.items[0]), true);
  assert.deepEqual(pool(want), []);
  now++;
  assert.equal(isRecent(want.items[0]), false);
  assert.deepEqual(ids(pending(want)), ["demo0"]);
  assert.equal(draw(want, first).last, "demo0");
});

test("用餐标签按本地日历判断今天、昨天、月日与跨年日期", () => {
  const now = new Date(2026, 4, 14, 0, 1).getTime();
  const label = (...args) =>
    visitLabel({ lastVisitedAt: new Date(...args).getTime() }, now);
  assert.equal(label(2026, 4, 14, 0, 0), "今天吃过");
  assert.equal(label(2026, 4, 13, 23, 59), "昨天吃过");
  assert.equal(label(2026, 4, 12, 23, 59), "5 月 12 日吃过");
  assert.equal(label(2025, 11, 31), "2025 年 12 月 31 日吃过");
  assert.equal(
    visitLabel(
      { lastVisitedAt: new Date(2025, 11, 31, 23, 59).getTime() },
      new Date(2026, 0, 1, 0, 1).getTime(),
    ),
    "昨天吃过",
  );
  for (const lastVisitedAt of [null, 0, "无效", NaN, Infinity, now + 1]) {
    assert.equal(isRecent({ lastVisitedAt }, now), false);
    assert.equal(visitLabel({ lastVisitedAt }, now), "");
  }
});

test("筛选范围内抽完才重开一轮，保留距离以外及近期吃过的抽签记录", () => {
  let b = { ...demo(), revisit: true };
  for (let i = 0; i < 3; i++) b = draw(b, first);
  assert.deepEqual(b.seen, ["demo0", "demo1", "demo2"]);
  b = { ...change(b, "demo1", "eaten"), avoidRecent: true };
  const near = new Set(["demo0", "demo1", "demo3"]);
  assert.deepEqual(ids(pending(b, near)), ["demo3"]);
  b = draw(b, first, near);
  assert.deepEqual(b.seen, ["demo0", "demo1", "demo2", "demo3"]);
  assert.deepEqual(pending(b, near), []);
  const next = draw(b, () => 0.99, near);
  assert.equal(next.last, "demo0");
  assert.deepEqual(next.seen, ["demo1", "demo2", "demo0"]);
  assert.deepEqual(ids(pending({ ...next, avoidRecent: false })), ["demo3"]);
  assert.throws(() => draw(next, first, new Set()), /没有符合条件/);
  const single = draw(next, first, new Set(["demo0"]));
  assert.equal(single.last, "demo0");
  assert.deepEqual(single.seen, next.seen);
});

test("删除只清理该店的已抽、上次抽中和选定记录", () => {
  const b = draw(draw(demo(), first), first);
  const chosen = { ...b, chosen: b.last };
  const other = change(chosen, "demo0", "remove");
  assert.equal(other.last, b.last);
  assert.equal(other.chosen, b.last);
  assert.deepEqual(other.seen, [b.last]);
  const removed = change(chosen, b.last, "remove");
  assert.equal(removed.last, "");
  assert.equal(removed.chosen, "");
  assert.deepEqual(removed.seen, ["demo0"]);
});
