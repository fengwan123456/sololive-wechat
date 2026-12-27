const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fresh,
  demo,
  saveItem,
  change,
  pool,
  pending,
  draw,
} = require("../miniprogram/lib/book");
const { read, write } = require("../miniprogram/lib/storage");
test("一轮内不重复，重新开一轮不紧接上一家", () => {
  let b = demo();
  for (let k = 0; k < 30; k++) {
    const ids = new Set();
    for (let i = 0; i < 3; i++) {
      const prev = b.last;
      b = draw(b);
      assert.notEqual(b.last, prev);
      ids.add(b.last);
      assert.equal(pending(b).length, 2 - i);
    }
    assert.deepEqual(ids, new Set(["demo0", "demo1", "demo2"]));
  }
});
test("有预算时排除未知价格，口味、暂不去与吃过可同时生效", () => {
  let b = saveItem(demo(), { name: "未知", type: 2 });
  b = { ...b, budget: 1, type: 2, revisit: true };
  assert.deepEqual(
    pool(b).map((x) => x.name),
    ["巷口汤面 · 东门店", "晴天饺子"],
  );
  b = change(b, "demo0", "pause");
  assert.equal(draw(b).last, "demo3");
  assert.throws(() => draw({ ...b, revisit: false }), /没有/);
});
test("只记菜不参与抽店，补店名后可以打卡、重访、移除", () => {
  let b = saveItem(fresh(), { name: "烤鱼", state: "dish" });
  assert.throws(() => draw(b));
  const id = b.items[0].id;
  b = saveItem(b, { name: "鱼铺", price: 68, note: "烤鱼" }, id);
  assert.equal(draw(b).last, id);
  assert.equal(draw(b).items[0].visits, 0);
  b = change({ ...b, chosen: id }, id, "eaten");
  assert.equal(b.chosen, "");
  assert.equal(b.items[0].visits, 1);
  b = change(b, id, "want");
  assert.equal(pool(b)[0].visits, 1);
  b = change(draw(b), id, "remove");
  assert.equal(b.items.length, 0);
  assert.equal(b.seen.length, 0);
});
test("校验空白、无效价格与同名分店", () => {
  assert.throws(() => saveItem(fresh(), { name: "  " }));
  assert.throws(() => saveItem(fresh(), { name: "a", price: "-2" }));
  let b = saveItem(fresh(), { name: "Cafe B", address: "东门" });
  assert.throws(() => saveItem(b, { name: "cafeB", address: "东门" }));
  assert.equal(saveItem(b, { name: "cafeB", address: "西门" }).items.length, 2);
});
test("编辑及新增不重置已抽记录", () => {
  const b = draw(demo(), () => 0);
  const edit = saveItem(b, { ...b.items[0], note: "点小份" }, b.last);
  const newer = saveItem(edit, { name: "面屋" });
  assert.equal(pending(newer).length, 3);
  assert(!pending(newer).some((x) => x.id === b.last));
});
test("示例与个人存储分开，换页后仍保留候选和选择，写入失败有提示", () => {
  const mem = {};
  global.wx = {
    getStorageSync: (k) => (mem[k] ? JSON.parse(mem[k]) : ""),
    setStorageSync: (k, v) => {
      mem[k] = JSON.stringify(v);
    },
  };
  const b = draw(read(true));
  write(true, { ...b, chosen: b.last });
  assert.equal(read(true).chosen, b.last);
  assert.equal(pending(read(true)).length, 2);
  assert.deepEqual(read(false), fresh());
  global.wx.setStorageSync = () => {
    throw Error("full");
  };
  assert.throws(() => write(false, b), /保存失败/);
  delete global.wx;
});
