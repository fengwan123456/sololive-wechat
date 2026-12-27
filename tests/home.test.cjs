const test = require("node:test");
const assert = require("node:assert/strict");
const { fresh } = require("../miniprogram/lib/book");
const { read, write } = require("../miniprogram/lib/storage");

const origin = { latitude: 30.5, longitude: 120.5 };
const event = (dataset, value) => ({
  currentTarget: { dataset },
  detail: { value },
});
const point = (latitude) => ({ latitude, longitude: origin.longitude });
function shop(id, latitude, fields = {}) {
  return {
    id,
    name: id,
    state: "want",
    address: "",
    note: "",
    type: 0,
    price: 0,
    visits: 0,
    created: Date.now(),
    point: latitude ? point(latitude) : null,
    ...fields,
  };
}
function homePage(t, items, extra = {}) {
  const memory = new Map();
  global.wx = {
    getStorageSync: (key) => structuredClone(memory.get(key) || ""),
    setStorageSync: (key, value) => memory.set(key, structuredClone(value)),
    showToast() {},
  };
  write(false, { ...fresh(), items, ...extra });
  let home;
  global.Page = (spec) => {
    home = {
      ...spec,
      setData(values) {
        Object.assign(this.data, values);
      },
    };
  };
  const path = require.resolve("../miniprogram/pages/index/index");
  delete require.cache[path];
  require(path);
  t.after(() => {
    home.onUnload();
    delete global.wx;
    delete global.Page;
    delete require.cache[path];
  });
  home.onShow();
  return home;
}

test("附近一键抽签只定位一次，等待期间不抽签，成功后直接给出范围内的店", (t) => {
  const home = homePage(t, [
    shop("远", 30.57),
    shop("未知"),
    shop("近", 30.502),
  ]);
  const before = read(false);
  const calls = [];
  wx.getLocation = (opts) => calls.push(opts);
  home.nearbyDraw();
  home.nearbyDraw();
  home.draw();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "gcj02");
  assert.equal(home.data.locating, true);
  assert.equal(home.data.result, null);
  assert.deepEqual(read(false).seen, []);
  calls[0].success(origin);
  assert.equal(home.data.radius, 3);
  assert.equal(home.data.total, 1);
  assert.equal(home.data.left, 0);
  assert.equal(home.data.result.id, "近");
  assert.match(home.data.result.meta, /222 米/);
  assert.deepEqual(read(false), { ...before, seen: ["近"], last: "近" });
});

test("附近定位失败或取消不会退回全范围抽签，旧请求迟到也不会出结果", (t) => {
  const home = homePage(t, [shop("远", 30.57), shop("近", 30.501)]);
  let request;
  wx.getLocation = (o) => {
    request = o;
  };
  for (const reason of ["timeout", "cancel", "privacy permission denied"]) {
    home.nearbyDraw();
    request.fail({ errMsg: "getLocation:fail " + reason });
    request.success(origin);
    assert.equal(home.data.locating, false);
    assert.equal(home.data.result, null);
    assert.deepEqual(read(false).seen, []);
  }
  home.nearbyDraw();
  request.success(point(999));
  assert.equal(home.data.result, null);
  assert.deepEqual(read(false).seen, []);
});

test("拒绝附近定位后不误抽，设置中授权后只重试原来的附近请求", (t) => {
  const home = homePage(t, [shop("远", 30.57), shop("近", 30.501)]);
  wx.getLocation = (o) => o.fail({ errMsg: "getLocation:fail auth deny" });
  home.nearbyDraw();
  assert.equal(home.data.distanceDenied, true);
  assert.equal(home.data.result, null);
  assert.deepEqual(read(false).seen, []);
  wx.openSetting = (o) =>
    o.success({ authSetting: { "scope.userLocation": true } });
  wx.getLocation = (o) => o.success(origin);
  home.distanceSettings();
  assert.equal(home.data.radius, 3);
  assert.equal(home.data.result.id, "近");
  assert.deepEqual(read(false).seen, ["近"]);
});

test("定位满五分钟重新请求，失败保留原范围，换位置后按新距离抽签", (t) => {
  let now = 1800000000000;
  t.mock.method(Date, "now", () => now);
  const home = homePage(t, [shop("甲", 30.502), shop("乙", 30.57), shop("丙")]);
  let calls = 0;
  wx.getLocation = (o) => {
    calls++;
    o.success(origin);
  };
  home.distanceFilter(event({ km: 1 }));
  now += 299999;
  home.draw();
  assert.equal(calls, 1);
  assert.equal(home.data.result.id, "甲");
  home.close();
  now++;
  wx.getLocation = (o) => o.fail({ errMsg: "timeout" });
  home.draw();
  assert.ok(home.data.distanceError);
  assert.equal(home.data.radius, 1);
  assert.equal(home.data.needsLocation, true);
  assert.equal(home.data.total, 0);
  assert.equal(home.data.result, null);
  assert.deepEqual(read(false).seen, ["甲"]);
  wx.getLocation = (o) => o.success(point(30.571));
  home.draw();
  assert.equal(home.data.needsLocation, false);
  assert.equal(home.data.result.id, "乙");
  assert.deepEqual(read(false).seen, ["甲", "乙"]);
});

test("附近为空时按预算建议有候选的最小范围，用户扩大后再抽", (t) => {
  const home = homePage(
    t,
    [
      shop("超预算", 30.52, { price: 90 }),
      shop("可选", 30.54, { price: 25 }),
      shop("太远", 30.57, { price: 15 }),
      shop("无坐标", null, { price: 20 }),
    ],
    { budget: 1 },
  );
  let calls = 0;
  wx.getLocation = (o) => {
    calls++;
    o.success(origin);
  };
  home.distanceFilter(event({ km: 1 }));
  assert.equal(home.data.total, 0);
  assert.equal(home.data.wider, 5);
  assert.equal(home.data.result, null);
  assert.deepEqual(read(false).seen, []);
  home.nearbyDraw();
  assert.equal(calls, 1);
  assert.equal(home.data.radius, 5);
  assert.equal(home.data.wider, 0);
  assert.equal(home.data.result.id, "可选");
  home.distanceFilter(event({ km: 0 }));
  assert.equal(home.data.total, 3);
});

test("同名无坐标店先确认关联，取消不写入，确认保留备注、打卡和抽签历史", (t) => {
  const old = shop("老店", null, {
    name: "Cafe B",
    state: "eaten",
    note: "冰美式",
    type: 9,
    visits: 2,
    lastVisitedAt: Date.now() - 86400000,
    price: 29,
  });
  const home = homePage(t, [old], { seen: [old.id], last: old.id });
  const before = read(false);
  let modal;
  wx.showModal = (o) => {
    modal = o;
  };
  wx.choosePoi = (o) =>
    o.success({
      type: 2,
      name: "cafeb",
      address: "西街 10 号",
      ...point(30.51),
    });
  home.pickShop();
  assert.match(modal.content, /Cafe B/);
  assert.deepEqual(read(false), before);
  modal.success({ confirm: false });
  assert.deepEqual(read(false), before);
  home.pickShop();
  modal.success({ confirm: true });
  assert.deepEqual(read(false), {
    ...before,
    items: [{ ...old, address: "西街 10 号", point: point(30.51) }],
  });
  assert.equal(home.data.tab, 1);
  assert.equal(home.data.hasMapped, true);
});

test("跨状态搜索支持店名、地址、备注和口味，搜索不会改变抽签范围", (t) => {
  const home = homePage(t, [
    shop("可抽"),
    shop("Cafe A", null, { state: "eaten", address: "南街" }),
    shop("暂停", null, { state: "pause", note: "南街附近" }),
    shop("咖喱", null, { state: "dish", type: 5 }),
  ]);
  home.toggleSearch();
  home.search(event({}, " cAfEa "));
  assert.equal(home.data.matches, 1);
  assert.equal(home.data.rows[0].stateName, "吃过");
  home.search(event({}, "南 街"));
  assert.equal(home.data.matches, 2);
  assert.deepEqual(
    home.data.rows.map((x) => x.state),
    ["eaten", "pause"],
  );
  home.search(event({}, "日料"));
  assert.equal(home.data.rows[0].state, "dish");
  home.search(event({}, "没有这样的店"));
  assert.equal(home.data.matches, 0);
  assert.equal(home.data.total, 1);
  home.draw();
  assert.equal(home.data.result.id, "可抽");
  home.close();
  home.switchTab(event({ tab: 1 }));
  assert.equal(home.data.searching, false);
  assert.equal(home.data.query, "");
  assert.equal(home.data.rows[0].id, "Cafe A");
});

test("撤销打卡恢复原状态、次数、上次日期和本次选择，重复撤销无效", (t) => {
  const row = shop("面馆", null, {
    visits: 3,
    lastVisitedAt: Date.now() - 86400000,
  });
  const home = homePage(t, [row], {
    chosen: row.id,
    seen: [row.id],
    last: row.id,
  });
  const before = read(false);
  home.changeState(event({ id: row.id, to: "eaten" }));
  assert.equal(home.data.undoName, row.name);
  assert.equal(home.data.chosen, null);
  assert.equal(read(false).items[0].visits, 4);
  home.undoVisit();
  home.undoVisit();
  assert.equal(home.data.undoName, "");
  assert.equal(home.data.chosen.id, row.id);
  assert.deepEqual(read(false), before);
});

test("打卡后另选一家，撤销不覆盖新选择，超时也不能再撤销", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const home = homePage(t, [shop("甲"), shop("乙")], { chosen: "甲" });
  home.changeState(event({ id: "甲", to: "eaten" }));
  home.draw();
  home.accept();
  home.undoVisit();
  assert.equal(read(false).chosen, "乙");
  assert.equal(read(false).items[0].lastVisitedAt, undefined);
  home.changeState(event({ id: "乙", to: "eaten" }));
  t.mock.timers.tick(6000);
  home.undoVisit();
  assert.equal(home.data.undoName, "");
  assert.equal(read(false).items[1].visits, 1);
  assert.equal(read(false).chosen, "");
});

test("打卡后再补位置，撤销打卡保留刚确认的地址和坐标", (t) => {
  const row = shop("面馆");
  const home = homePage(t, [row], { chosen: row.id });
  home.changeState(event({ id: row.id, to: "eaten" }));
  let listCalls = 0;
  wx.choosePoi = () => {
    listCalls++;
  };
  wx.chooseLocation = (o) =>
    o.success({ name: "南街面馆", address: "南街", ...point(30.502) });
  wx.showModal = (o) => o.success({ confirm: true });
  home.addPoint(event({ id: row.id }));
  assert.equal(listCalls, 0);
  assert.equal(read(false).items[0].address, "南街");
  home.undoVisit();
  assert.equal(read(false).chosen, row.id);
  assert.deepEqual(read(false).items, [
    { ...row, address: "南街", point: point(30.502) },
  ]);
});

test("地图选点和补位置拒绝后，从设置回来仍走地图，绝不误开地点列表", (t) => {
  const home = homePage(t, [shop("待关联")]);
  let maps = 0,
    lists = 0,
    approve = false;
  wx.choosePoi = () => {
    lists++;
  };
  wx.chooseLocation = (o) => {
    maps++;
    if (!approve) o.fail({ errMsg: "chooseLocation:fail auth deny" });
    else o.success({ ...point(30.51), name: "江南店", address: "桥头" });
  };
  wx.openSetting = (o) =>
    o.success({ authSetting: { "scope.userLocation": true } });
  wx.showModal = (o) => o.success({ confirm: true });
  home.addPoint(event({ id: "待关联" }));
  assert.equal(home.data.denied, true);
  approve = true;
  home.locationSettings();
  assert.deepEqual(read(false).items[0].point, point(30.51));
  assert.equal(read(false).items[0].name, "待关联");
  assert.equal(read(false).items.length, 1);
  assert.equal(maps, 2);
  assert.equal(lists, 0);
});

test("打开微信设置期间不允许其他定位调用，重复的设置回调不会多抽", (t) => {
  const home = homePage(t, [shop("近", 30.505)]);
  let options,
    settings = 0,
    locations = 0;
  wx.getLocation = (o) => o.fail({ errMsg: "auth deny" });
  home.nearbyDraw();
  wx.openSetting = (o) => {
    settings++;
    options = o;
  };
  wx.getLocation = (o) => {
    locations++;
    o.success(origin);
  };
  home.distanceSettings();
  home.distanceSettings();
  home.nearbyDraw();
  assert.equal(settings, 1);
  assert.equal(locations, 0);
  options.success({ authSetting: { "scope.userLocation": true } });
  options.success({ authSetting: { "scope.userLocation": true } });
  assert.equal(locations, 1);
  assert.equal(home.data.result.id, "近");
});

test("直接地图选店不会在失败时误存，也不会跳去地点列表", (t) => {
  const home = homePage(t, []);
  let lists = 0;
  wx.choosePoi = () => lists++;
  wx.chooseLocation = (o) => o.success({ name: "缺少坐标" });
  home.pickMap();
  assert.match(home.data.mapError, /坐标/);
  assert.equal(read(false).items.length, 0);
  wx.chooseLocation = (o) =>
    o.success({ name: "广场店", address: "银杏路", ...point(30.501) });
  home.pickMap();
  assert.equal(lists, 0);
  assert.equal(home.data.rows[0].name, "广场店");
  assert.equal(home.data.hasMapped, true);
});

test("收起偏好显示当前条件，恢复默认清除定位并保留抽签进度", (t) => {
  const home = homePage(
    t,
    [shop("小面", 30.502, { price: 23, type: 2 }), shop("远", 30.55)],
    { seen: ["小面"], last: "小面" },
  );
  wx.getLocation = ({ success }) => success(origin);
  home.toggleFilters();
  home.filter(event({ key: "type" }, "2"));
  home.filter(event({ key: "budget" }, "1"));
  home.filter(event({ key: "revisit" }));
  home.distanceFilter(event({ km: 3 }));
  home.toggleFilters();
  assert.equal(home.data.filtersOpen, false);
  assert.equal(home.data.summary, "¥30 内 / 面点 / 3 km 内 / 含吃过");
  assert.equal(home.data.total, 1);
  home.resetFilters();
  assert.equal(home.data.summary, "");
  assert.equal(home.origin, null);
  assert.equal(home.data.total, 2);
  assert.equal(home.data.left, 1);
  assert.deepEqual(read(false).seen, ["小面"]);
  assert.equal(read(false).last, "小面");
});

test("从清单打开详情时自动配图，关闭、暂停和清空搜索不会误改口味", (t) => {
  const home = homePage(t, [shop("茶室"), shop("面馆", null, { type: 4 })]);
  home.toggleSearch();
  home.search(event({}, "茶"));
  home.openRow(event({ id: "茶室" }));
  assert.equal(home.data.sheet.art, 9);
  assert.equal(home.data.sheet.type, 0);
  home.dismiss();
  assert.equal(home.data.sheet, null);
  home.clearQuery();
  assert.equal(home.data.searchOpen, true);
  assert.equal(home.data.matches, 2);
  home.openRow(event({ id: "面馆" }));
  assert.equal(home.data.sheet.art, 4);
  home.changeState(event({ id: "面馆", to: "pause" }));
  assert.equal(home.data.sheet, null);
  assert.equal(home.data.total, 1);
  assert.equal(read(false).items[0].type, 0);
  assert.equal(read(false).items[1].state, "pause");
});

test("更多添加入口按用户选择进入菜名或店名模式，不受当前标签影响", (t) => {
  const home = homePage(t, [shop("面馆")]);
  let url;
  wx.navigateTo = (o) => {
    url = o.url;
  };
  home.toggleAdd();
  home.edit(event({ mode: "dish" }));
  assert.equal(home.data.addMore, false);
  assert.match(url, /dish=1/);
  home.switchTab(event({ tab: 3 }));
  home.toggleAdd();
  home.edit(event({ mode: "shop" }));
  assert.equal(home.data.addMore, false);
  assert.match(url, /dish=0/);
});

test("饭签支持展开长信息，下一张自动恢复紧凑布局", (t) => {
  const note = "推荐的菜品和路线".repeat(12);
  const home = homePage(t, [
    shop("面馆", null, { note }),
    shop("寿司", null, { note }),
  ]);
  home.toggleFilters();
  home.draw();
  const first = home.data.result.id;
  assert.equal(home.data.filtersOpen, false);
  assert.equal(home.data.result.longDetails, true);
  home.toggleFull();
  assert.equal(home.data.showFull, true);
  home.draw();
  assert.notEqual(home.data.result.id, first);
  assert.equal(home.data.showFull, false);
  assert.equal(home.data.result.note, note);
});
