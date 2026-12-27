const test = require("node:test");
const assert = require("node:assert/strict");
const { pointOf, selectedPlace } = require("../miniprogram/lib/places");
const { read } = require("../miniprogram/lib/storage");
const { draw } = require("../miniprogram/lib/book");
test("微信列表优先，选城市不会误存为店，字符串坐标正常读取", (t) => {
  const home = page(t);
  let maps = 0;
  wx.chooseLocation = () => {
    maps++;
  };
  wx.choosePoi = (o) => o.success({ type: 1, name: "上海市" });
  home.pickShop();
  assert.match(home.data.mapError, /城市/);
  assert.equal(read(false).items.length, 0);
  wx.choosePoi = (o) =>
    o.success({ ...response, type: 2, latitude: "30.5", longitude: "120.5" });
  home.pickShop();
  assert.equal(read(false).items[0].point.latitude, 30.5);
  assert.equal(maps, 0);
});
test("微信列表拒绝和取消都不会再拉起地图，不支持列表时回退地图", (t) => {
  const home = page(t);
  let maps = 0;
  wx.chooseLocation = (o) => {
    maps++;
    o.success(response);
  };
  for (const reason of [
    "auth deny",
    "cancel",
    "privacy permission is not authorized",
  ]) {
    wx.choosePoi = (o) => o.fail({ errMsg: "choosePoi:fail " + reason });
    home.pickShop();
  }
  assert.equal(maps, 0);
  wx.choosePoi = (o) => o.fail({ errMsg: "choosePoi:fail not supported" });
  home.pickShop();
  assert.equal(maps, 1);
  assert.equal(read(false).items.length, 1);
});
test("限定半径才请求 GCJ-02，按距离抽签，当前位置不落盘", (t) => {
  const home = page(t);
  let count = 0,
    mode;
  wx.getLocation = (o) => {
    count++;
    mode = o.type;
    o.success({ latitude: 30.51, longitude: 120.5 });
  };
  for (const [name, latitude] of [
    ["近", 30.512],
    ["远", 30.55],
    ["未知", undefined],
  ]) {
    wx.choosePoi = (o) => o.success({ ...response, type: 2, name, latitude });
    home.pickShop();
  }
  assert.equal(count, 0);
  const setRange = (km) =>
    home.distanceFilter({ currentTarget: { dataset: { km } } });
  setRange(1);
  assert.equal(home.data.total, 1);
  assert.equal(home.data.rows[0].name, "近");
  assert.match(home.data.rows[0].meta, /222 米/);
  home.draw();
  assert.equal(home.data.result.name, "近");
  home.close();
  setRange(3);
  assert.equal(home.data.total, 1);
  setRange(5);
  assert.equal(home.data.total, 2);
  assert.equal(count, 1);
  assert.equal(mode, "gcj02");
  assert.equal(JSON.stringify(read(false)).includes("30.51,"), false);
  setRange(0);
  assert.equal(home.origin, null);
  assert.equal(home.data.total, 3);
  assert.equal(home.data.rows[0].meta, "");
});
test("拒绝位置后保留普通抽签，微信设置允许后恢复原来所选距离", (t) => {
  const home = page(t);
  wx.choosePoi = (o) => o.success(response);
  home.pickShop();
  wx.getLocation = (o) => o.fail({ errMsg: "getLocation:fail auth deny" });
  home.distanceFilter({ currentTarget: { dataset: { km: 5 } } });
  assert.equal(home.data.distanceDenied, true);
  assert.equal(home.data.radius, 0);
  assert.equal(home.data.total, 1);
  wx.openSetting = (o) =>
    o.success({ authSetting: { "scope.userLocation": true } });
  wx.getLocation = (o) => o.success(response);
  home.distanceSettings();
  assert.equal(home.data.radius, 5);
  assert.equal(home.data.distanceDenied, false);
});
const response = {
  name: " 南街面馆 ",
  address: " 玉兰路 9 号 ",
  latitude: 30.5,
  longitude: 120.5,
  accuracy: 24,
  other: "discard",
};
function page(t, name = "index", opts = {}) {
  const mem = new Map();
  global.wx = {
    getStorageSync: (k) => mem.get(k) || "",
    setStorageSync: (k, v) => mem.set(k, structuredClone(v)),
    setNavigationBarTitle() {},
    showToast() {},
    navigateBack() {},
  };
  let instance;
  global.Page = (spec) =>
    (instance = {
      ...spec,
      setData(extra) {
        Object.assign(this.data, extra);
      },
      getOpenerEventChannel() {
        return null;
      },
    });
  const path = require.resolve("../miniprogram/pages/" + name + "/" + name);
  delete require.cache[path];
  require(path);
  t.after(() => {
    delete global.Page;
    delete global.wx;
  });
  if (name === "index") instance.onShow();
  else instance.onLoad(opts);
  return instance;
}
test("只接收选中店铺的资料，忽略无效坐标与泛称", () => {
  assert.deepEqual(selectedPlace(response), {
    name: "南街面馆",
    address: "玉兰路 9 号",
    point: { latitude: 30.5, longitude: 120.5 },
  });
  assert.throws(() => selectedPlace({ name: "我的位置" }));
  assert.throws(() => selectedPlace({ name: " " }));
  assert.equal(pointOf({ latitude: 0, longitude: 0 }), null);
  assert.equal(pointOf({ latitude: 100, longitude: 120 }), null);
});
test("点击后才请求隐私授权，地图确认直接入库并支持查看，同店不重复", (t) => {
  const home = page(t);
  let privacy, picker, opened;
  wx.requirePrivacyAuthorize = (opts) => (privacy = opts);
  wx.chooseLocation = (opts) => (picker = opts);
  wx.openLocation = (opts) => (opened = opts);
  home.onShow();
  assert.equal(privacy, undefined);
  home.pickShop();
  assert.equal(picker, undefined);
  privacy.success();
  assert.equal(picker.latitude, undefined);
  picker.success(response);
  const book = read(false);
  assert.equal(book.items.length, 1);
  const shop = book.items[0];
  assert.equal(draw(book).last, shop.id);
  home.showPlace({ currentTarget: { dataset: { id: shop.id } } });
  assert.equal(opened.latitude, response.latitude);
  assert.equal(opened.longitude, response.longitude);
  home.pickShop();
  privacy.success();
  picker.success(response);
  assert.match(home.data.mapError, /已经有/);
  assert.equal(read(false).items.length, 1);
});
test("拒绝隐私、拒绝定位、取消都不新增记录，主动打开设置授权后再选", (t) => {
  const home = page(t);
  let calls = 0;
  wx.requirePrivacyAuthorize = (o) => o.fail();
  wx.chooseLocation = (o) => {
    calls++;
    o.fail({ errMsg: "chooseLocation:fail auth deny" });
  };
  home.pickShop();
  assert.equal(calls, 0);
  assert.match(home.data.mapError, /隐私/);
  wx.requirePrivacyAuthorize = (o) => o.success();
  home.pickShop();
  assert.equal(home.data.denied, true);
  wx.openSetting = (o) =>
    o.success({ authSetting: { "scope.userLocation": true } });
  wx.chooseLocation = (o) => {
    calls++;
    o.fail({ errMsg: "chooseLocation:fail cancel" });
  };
  home.locationSettings();
  assert.equal(calls, 2);
  assert.equal(home.data.picking, false);
  assert.equal(home.data.mapError, "");
  assert.equal(read(false).items.length, 0);
});
test("选店过程中防止重复唤起，示例与个人记录隔离", (t) => {
  const home = page(t);
  home.toggleSample();
  let calls = 0,
    picker;
  wx.chooseLocation = (o) => {
    calls++;
    picker = o;
  };
  home.pickShop();
  home.pickShop();
  assert.equal(calls, 1);
  picker.success(response);
  assert.equal(read(true).items[0].name, "南街面馆");
  assert.equal(read(false).items.length, 0);
});
test("编辑页补店保留菜名，未确认不会写入，改地址解除旧坐标", (t) => {
  const edit = page(t, "edit", { id: "demo5", sample: "1", bind: "1" });
  wx.chooseLocation = (o) => o.success(response);
  edit.pickShop();
  assert.equal(edit.data.note.includes("芋泥麻薯"), true);
  assert.equal(edit.data.point.latitude, 30.5);
  assert.equal(read(true).items[5].state, "dish");
  edit.input({
    currentTarget: { dataset: { field: "address" } },
    detail: { value: "另一条路" },
  });
  edit.submit();
  assert.equal(read(true).items[5].state, "want");
  assert.equal(read(true).items[5].point, null);
  assert.equal(read(true).items[5].address, "另一条路");
});
