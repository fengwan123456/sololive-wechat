const test = require("node:test");
const assert = require("node:assert/strict");
const { read } = require("../miniprogram/lib/storage");

function openEdit(t, options = {}) {
  let page;
  const saved = new Map();
  const scrolls = [];
  global.wx = {
    getStorageSync: (key) => saved.get(key),
    setStorageSync: (key, data) => saved.set(key, structuredClone(data)),
    setNavigationBarTitle() {},
    navigateBack() {},
    pageScrollTo: ({ selector }) => scrolls.push(selector),
  };
  global.Page = (spec) => {
    page = {
      ...spec,
      setData(fields, callback) {
        Object.assign(this.data, fields);
        if (callback) callback();
      },
      getOpenerEventChannel() {
        return null;
      },
    };
  };
  const path = require.resolve("../miniprogram/pages/edit/edit");
  delete require.cache[path];
  require(path);
  t.after(() => {
    delete global.Page;
    delete global.wx;
    delete require.cache[path];
  });
  page.onLoad(options);
  const tap = (action, dataset) => page[action]({ currentTarget: { dataset } });
  const input = (field, value) =>
    page.input({
      currentTarget: { dataset: { field } },
      detail: { value },
    });
  return { page, tap, input, scrolls };
}

test("切换模式后分别保留菜名和带位置的店铺草稿，保存时只写当前记录", (t) => {
  const { page, tap, input } = openEdit(t);
  wx.choosePoi = ({ success }) =>
    success({
      name: "面屋",
      address: "西街 3 号",
      latitude: 30,
      longitude: 120,
    });
  page.pickShop();
  page.details();
  tap("choosePrice", { price: "50" });
  tap("category", { type: "2" });
  tap("mode", { mode: "dish" });
  assert.equal(page.data.expanded, false);
  assert.equal(page.data.point, null);
  assert.equal(page.data.price, "");
  input("name", "芋泥麻薯");
  tap("category", { type: 8 });
  tap("mode", { mode: "shop" });
  assert.equal(page.data.name, "面屋");
  assert.equal(page.data.point.latitude, 30);
  assert.equal(page.data.price, "50");
  assert.equal(page.data.type, 2);
  assert.equal(page.data.expanded, true);
  assert.equal(read(false).items.length, 0);
  tap("mode", { mode: "dish" });
  page.submit();
  const [dish] = read(false).items;
  assert.equal(read(false).items.length, 1);
  assert.equal(dish.name, "芋泥麻薯");
  assert.equal(dish.type, 8);
  assert.equal(dish.state, "dish");
  assert.equal(dish.address, "");
  assert.equal(dish.point, null);
});

test("错误跟随字段，选店清空名称错误，收起后再提交会显示人均错误", (t) => {
  const { page, tap, input, scrolls } = openEdit(t, { sample: "1" });
  page.submit();
  assert.equal(page.data.errorField, "name");
  input("name", "南风小馆");
  page.submit();
  assert.match(page.data.errorMessage, /已经/);
  wx.choosePoi = ({ success }) => success({ name: "面屋", address: "西街" });
  page.pickShop();
  assert.equal(page.data.errorField, "");
  assert.equal(page.data.picked, true);
  assert.equal(page.data.point, null);
  page.details();
  input("price", "0");
  page.details();
  page.submit();
  assert.equal(page.data.expanded, true);
  assert.equal(page.data.errorField, "price");
  assert.equal(scrolls.at(-1), "#edit-price");
  tap("choosePrice", { price: 30 });
  assert.equal(page.data.errorField, "");
  tap("choosePrice", { price: 30 });
  assert.equal(page.data.price, "");
  tap("category", { type: 1 });
  tap("category", { type: 1 });
  assert.equal(page.data.type, 0);
  input("price", "42");
  page.submit();
  const [shop] = read(true).items;
  assert.equal(shop.price, 42);
  assert.equal(shop.address, "西街");
  assert.equal(shop.point, null);
});

test("移除提示显示原记录，取消或重复点击不会误删", (t) => {
  const { page, input } = openEdit(t, { sample: "1", id: "demo3" });
  const prompts = [];
  wx.showModal = (o) => prompts.push(o);
  input("name", "尚未保存的新名称");
  page.remove();
  page.remove();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].content, /晴天饺子/);
  prompts[0].success({ confirm: false });
  assert.equal(read(true).items[3].visits, 1);
  page.remove();
  prompts[1].success({ confirm: true });
  assert.equal(
    read(true).items.some((row) => row.id === "demo3"),
    false,
  );
});

test("补店时不能移除原菜名，取消选店保留已输入的内容", (t) => {
  const { page, input } = openEdit(t, { sample: "1", id: "demo5", bind: "1" });
  input("name", "手写的店名");
  wx.choosePoi = ({ fail }) => fail({ errMsg: "choosePoi:fail cancel" });
  page.pickShop();
  page.remove();
  assert.equal(page.data.name, "手写的店名");
  assert.match(page.data.note, /芋泥麻薯/);
  assert.equal(read(true).items[5].state, "dish");
});
