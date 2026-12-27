const test = require("node:test");
const assert = require("node:assert/strict");
const { pickShop, locationSettings } = require("../miniprogram/lib/places");
const { locate, distances } = require("../miniprogram/lib/distance");

const shop = {
  type: 2,
  name: " 小面馆 ",
  address: " 西街 4 号 ",
  latitude: 30,
  longitude: 120,
};
const granted = { authSetting: { "scope.userLocation": true } };

function setup(t) {
  const poi = [],
    map = [],
    gps = [],
    settings = [],
    results = [];
  global.wx = {
    choosePoi: (o) => poi.push(o),
    chooseLocation: (o) => map.push(o),
    getLocation: (o) => gps.push(o),
    openSetting: (o) => settings.push(o),
  };
  t.after(() => {
    delete global.wx;
  });
  const page = {
    data: { sample: false },
    setData(patch) {
      Object.assign(this.data, patch);
    },
    pickShop(mapOnly = false) {
      pickShop(this, (x) => results.push(x), { mapOnly });
    },
    locate() {
      locate(this, (x) => results.push(x));
    },
    locationSettings,
  };
  return { page, poi, map, gps, settings, results };
}

test("列表未返回坐标时只收店名地址，不补取当前位置，也不纳入距离筛选", (t) => {
  const { page, poi, map, gps, results } = setup(t);
  page.pickShop();
  poi[0].success({ ...shop, latitude: 0, longitude: 0, city: "某市" });
  assert.deepEqual(results, [
    { name: "小面馆", address: "西街 4 号", point: null },
  ]);
  assert.equal(distances({ items: results }, shop, 1).mapped, 0);
  page.pickShop();
  poi[1].success({ ...shop, name: {} });
  assert.match(page.data.mapError, /店名/);
  assert.equal(results.length, 1);
  assert.equal(map.length + gps.length, 0);
});

test("取消、权限受限、手机定位关闭和未知错误都不触发地图", (t) => {
  const { page, poi, map } = setup(t);
  for (const [error, message, denied = false] of [
    [{ errMsg: "choosePoi:fail cancel" }, /^$/],
    [{ errMsg: "用户取消" }, /^$/],
    [{ errno: 104 }, /隐私/],
    [{ errno: 112 }, /隐私/],
    [{ errMsg: "privacy permission is not authorized" }, /隐私/],
    [{ errMsg: "system permission denied" }, /手机/],
    [{ errMsg: "location service disabled" }, /手机/],
    [{ errMsg: "auth denied" }, /设置/, true],
    [{ errno: 103 }, /设置/, true],
    [{ errMsg: "choosePoi:fail api scope is not declared" }, /手动/],
    [{ errMsg: "choosePoi:fail not found" }, /手动/],
    [{ errMsg: "choosePoi:fail timeout" }, /手动/],
    [undefined, /手动/],
  ]) {
    page.pickShop();
    poi.pop().fail(error);
    assert.equal(page.data.picking, false);
    assert.equal(page.data.denied, denied);
    assert.match(page.data.mapError, message);
    assert.equal(map.length, 0);
  }
});

test("仅在能力缺失时转到地图，过时的列表回调不会覆盖地图结果", (t) => {
  const { page, poi, map, results } = setup(t);
  page.pickShop();
  poi[0].fail({
    errMsg:
      "choosePoi:fail 开发者工具暂时不支持此 API 调试，请使用真机进行开发",
  });
  poi[0].success(shop);
  poi[0].fail({ errMsg: "choosePoi:fail not supported" });
  assert.equal(page.data.picking, true);
  assert.equal(map.length, 1);
  assert.equal(results.length, 0);
  map[0].success(shop);
  map[0].fail({ errMsg: "auth denied" });
  assert.equal(page.data.denied, false);
  assert.equal(results.length, 1);
  wx.canIUse = (name) => name !== "choosePoi";
  page.pickShop();
  assert.equal(poi.length, 1);
  assert.equal(map.length, 2);
  map[1].fail({ errMsg: "not supported" });
  assert.equal(map.length, 2);
  assert.equal(page.data.picking, false);
});

test("手动在地图补坐标时不打开列表，不接受城市、泛称或无效坐标", (t) => {
  const { page, poi, map, results } = setup(t);
  for (const [change, message] of [
    [{ type: 1 }, /城市/],
    [{ name: "当前位置" }, /店名/],
    [{ longitude: undefined }, /坐标/],
    [{ latitude: 0, longitude: 0 }, /坐标/],
  ]) {
    page.pickShop(true);
    map.pop().success({ ...shop, ...change });
    assert.match(page.data.mapError, message);
    assert.equal(results.length, 0);
  }
  page.pickShop(true);
  map.pop().success({ ...shop, type: undefined });
  assert.equal(poi.length, 0);
  assert.deepEqual(results[0].point, { latitude: 30, longitude: 120 });
});

test("隐私授权未通过或同步抛错时不继续，重复点击也只发起一次授权", (t) => {
  const { page, poi, map, gps } = setup(t);
  const privacy = [];
  wx.requirePrivacyAuthorize = (o) => privacy.push(o);
  page.pickShop();
  page.pickShop(true);
  page.locate();
  assert.equal(privacy.length, 1);
  privacy[0].fail();
  assert.match(page.data.mapError, /隐私/);
  page.locate();
  privacy[0].success();
  privacy[1].fail({ errMsg: "auth deny" });
  privacy[1].success();
  assert.match(page.data.distanceError, /隐私/);
  assert.equal(page.data.distanceDenied, false);
  wx.requirePrivacyAuthorize = () => {
    throw Error("not supported");
  };
  page.pickShop();
  page.locate();
  assert.equal(page.data.picking || page.data.locating, false);
  assert.equal(poi.length + map.length + gps.length, 0);
});

test("重复回调只处理一次，重新定位不接收前一个请求的结果", (t) => {
  const { page, gps, results, poi } = setup(t);
  wx.requirePrivacyAuthorize = (o) => {
    o.success();
    o.success();
    o.fail();
  };
  page.locate();
  page.pickShop();
  page.locate();
  assert.equal(gps.length, 1);
  assert.equal(gps[0].type, "gcj02");
  assert.equal(poi.length, 0);
  gps[0].success({ latitude: 0, longitude: 0 });
  assert.match(page.data.distanceError, /坐标/);
  page.locate();
  gps[0].success(shop);
  gps[0].fail({ errMsg: "auth deny" });
  assert.equal(page.data.locating, true);
  assert.equal(results.length, 0);
  gps[1].success(shop);
  gps[1].success(shop);
  assert.deepEqual(results, [{ latitude: 30, longitude: 120 }]);
  assert.equal(page.data.distanceError, "");
  assert.equal(page.data.locating, false);
});

test("定位区分小程序授权、系统权限和取消，原生调用异常不会卡在加载中", (t) => {
  const { page, gps, map } = setup(t);
  page.locate();
  gps.pop().fail({ errMsg: "getLocation:fail auth denied" });
  assert.equal(page.data.distanceDenied, true);
  page.locate();
  gps.pop().fail({ errMsg: "getLocation:fail system permission denied" });
  assert.equal(page.data.distanceDenied, false);
  assert.match(page.data.distanceError, /手机/);
  page.locate();
  gps.pop().fail({ errMsg: "getLocation:fail cancel" });
  assert.equal(page.data.distanceError, "");
  wx.getLocation = wx.choosePoi = () => {
    throw Error("network error");
  };
  page.pickShop();
  page.locate();
  assert.equal(page.data.picking || page.data.locating, false);
  assert.equal(map.length, 0);
  assert.match(page.data.distanceError, /重试/);
});

test("设置明确授权后只重试一次原来的地图操作", (t) => {
  const { page, map, poi, settings } = setup(t);
  page.retryPick = () => page.pickShop(true);
  page.pickShop(true);
  map.pop().fail({ errMsg: "auth deny" });
  page.locationSettings();
  page.locationSettings();
  assert.equal(settings.length, 1);
  settings[0].success({ authSetting: { "scope.userLocation": false } });
  settings[0].success(granted);
  assert.equal(map.length, 0);
  page.locationSettings();
  settings[1].success(granted);
  settings[1].success(granted);
  assert.equal(map.length, 1);
  assert.equal(poi.length, 0);
});

test("页面卸载后忽略授权、列表、地图、定位、设置回调和新请求", (t) => {
  const { page, map, poi, gps, settings, results } = setup(t);
  const privacy = [];
  const pages = Array.from({ length: 5 }, () => ({ ...page, data: {} }));
  pages[0].pickShop();
  pages[1].pickShop(true);
  pages[2].locate();
  pages[3].locationSettings();
  wx.requirePrivacyAuthorize = (o) => privacy.push(o);
  pages[4].pickShop();
  const before = structuredClone(pages.map((p) => p.data));
  for (const p of pages) {
    p.disposed = true;
    p.pickShop();
    p.locate();
    p.locationSettings();
  }
  privacy[0].success();
  poi[0].fail({ errMsg: "choosePoi:fail not supported" });
  map[0].success(shop);
  gps[0].success(shop);
  settings[0].success(granted);
  assert.deepEqual(
    pages.map((p) => p.data),
    before,
  );
  assert.equal(results.length, 0);
  assert.deepEqual(
    [privacy, map, gps, poi, settings].map((x) => x.length),
    [1, 1, 1, 1, 1],
  );
});
