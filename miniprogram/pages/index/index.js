const {
  saveItem,
  TABS,
  TYPES,
  STATES,
  BUDGETS,
  change,
  pool,
  draw,
} = require("../../lib/book");
const { read, write, toast } = require("../../lib/storage");
const {
  pickShop,
  locationSettings,
  openLocationSettings,
  pointOf,
} = require("../../lib/places");
const { distances, locate } = require("../../lib/distance");
const {
  listRows,
  view,
  nextRadius,
  matchingUnmapped,
  attachPoint,
} = require("../../lib/list");

const FRESH_MS = 5 * 60 * 1000;
const NEAR_KM = 3;
const resetSearch = { searchOpen: false, query: "", visible: 20 };
function shortDate() {
  const today = new Date();
  return (
    today.getMonth() +
    1 +
    " 月 " +
    today.getDate() +
    " 日   星期" +
    "日一二三四五六"[today.getDay()]
  );
}

function filterSummary(book, radius) {
  return [
    book.budget && "¥" + BUDGETS[book.budget] + " 内",
    book.type && TYPES[book.type],
    radius && radius + " km 内",
    book.revisit && "含吃过",
    book.avoidRecent && "避开近 7 天",
  ]
    .filter(Boolean)
    .join(" / ");
}

const cleanErrors = {
  distanceError: "",
  distanceDenied: false,
  mapError: "",
  denied: false,
};

Page({
  data: {
    ...resetSearch,
    ...cleanErrors,
    dateLabel: "",
    showFull: false,
    filtersOpen: false,
    summary: "",
    sheet: null,
    addMore: false,
    sample: false,
    radius: 0,
    ranges: [1, 3, 5],
    locating: false,
    picking: false,
    hasMapped: false,
    needsLocation: false,
    tab: 0,
    tabs: [],
    rows: [],
    result: null,
    chosen: null,
    hasItems: false,
    budgetNames: BUDGETS.map((n) => (n ? "¥" + n + " 以内" : "不限预算")),
    types: TYPES,
    budget: 0,
    type: 0,
    revisit: false,
    avoidRecent: false,
    total: 0,
    left: 0,
    err: "",
    undoName: "",
    empties: [
      "想吃的小店会收在这里",
      "吃完打个卡，记住喜欢的味道",
      "暂时不想吃的可以放在这里",
      "先记菜名，找到店后再补上",
    ],
  },
  onUnload() {
    this.origin = null;
    this.disposed = true;
    this.request = null;
    this.retryPick = null;
    this.clearUndo();
  },
  onShow() {
    try {
      const saved = this.nextTab !== undefined;
      this.refresh(
        read(this.data.sample),
        saved ? this.nextTab : this.data.tab,
        saved ? { ...resetSearch, result: null } : {},
      );
      this.nextTab = undefined;
    } catch (e) {
      this.setData({ err: "清单暂时无法读取。请重试，原记录会保留。" });
    }
  },
  freshLocation() {
    const age = Date.now() - this.locatedAt;
    return this.origin && age >= 0 && age < FRESH_MS;
  },
  refresh(book, tab, patch = {}) {
    this.book = book;
    const state = { ...this.data, ...patch };
    if (!state.radius || !this.freshLocation()) this.origin = null;
    const nearby = distances(book, this.origin, state.radius);
    if (!nearby.mapped) this.origin = null;
    const radius = nearby.mapped ? state.radius : 0;
    const needsLocation = !!radius && !this.origin;
    // 位置失效时不放开范围，只有明确选择「不限」才恢复全量抽签。
    this.allowed = needsLocation ? new Set() : nearby.allowed;
    this.byId = nearby.byId;
    const tabs = TABS.map((name, index) => ({
      name,
      index,
      count: book.items.filter((x) => x.state === STATES[index]).length,
    }));
    const candidates = pool(book, this.allowed);
    const sheetRow =
      state.sheet && book.items.find((x) => x.id === state.sheet.id);
    const seen = new Set(book.seen);
    const result =
      state.result && candidates.find((x) => x.id === state.result.id);
    const hasRecent = book.items.some((x) => x.lastVisitedAt);
    this.setData({
      ...patch,
      sheet: view(sheetRow, sheetRow && this.byId.get(sheetRow.id)),
      dateLabel: shortDate(),
      summary: filterSummary(book, radius),
      hasMapped: nearby.mapped > 0,
      recover:
        book.type ||
        book.budget ||
        book.avoidRecent ||
        (!book.revisit && tabs[1].count)
          ? 1
          : tabs[2].count
            ? 2
            : 3,
      err: "",
      tab,
      tabs,
      hasItems: book.items.length > 0,
      ...listRows(book.items, tab, state.query, this.byId, state.visible),
      chosen: view(
        book.items.find((x) => x.id === book.chosen),
        this.byId.get(book.chosen),
      ),
      result: view(result, result && this.byId.get(result.id)),
      budget: book.budget,
      type: book.type,
      revisit: !!book.revisit,
      avoidRecent: !!book.avoidRecent,
      hasRecent,
      total: candidates.length,
      left: candidates.filter((x) => !seen.has(x.id)).length,
      radius,
      needsLocation,
      wider:
        radius && !needsLocation && !candidates.length
          ? nextRadius(book, this.byId, radius, this.data.ranges)
          : 0,
    });
  },
  commit(book, patch = {}, tab = this.data.tab) {
    try {
      write(this.data.sample, book);
      this.refresh(book, tab, patch);
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    }
  },
  distanceFilter(e) {
    if (this.data.locating || this.data.picking) return;
    const km = Number(e.currentTarget.dataset.km);
    this.request = null;
    if (!km || this.freshLocation()) {
      return this.refresh(this.book, this.data.tab, {
        radius: km,
        distanceError: "",
        distanceDenied: false,
      });
    }
    this.locateNearby(km);
  },
  locateNearby(km, drawAfter = false) {
    if (
      this.data.locating ||
      this.data.picking ||
      this.disposed ||
      !this.data.hasMapped
    )
      return;
    const request = { km, drawAfter, sample: this.data.sample };
    this.request = request;
    this.origin = null;
    this.refresh(this.book, this.data.tab, { result: null });
    locate(this, (point) => {
      if (
        this.disposed ||
        request !== this.request ||
        request.sample !== this.data.sample
      )
        return;
      this.origin = point;
      this.locatedAt = Date.now();
      this.request = null;
      this.refresh(this.book, this.data.tab, { radius: km });
      if (drawAfter && this.data.radius === km && this.data.total) this.draw();
    });
  },
  refreshPosition() {
    this.locateNearby(this.data.radius || NEAR_KM);
  },
  nearbyDraw() {
    if (this.data.locating || this.data.picking) return;
    const km = this.data.wider || this.data.radius || NEAR_KM;
    if (!this.freshLocation()) return this.locateNearby(km, true);
    this.refresh(this.book, this.data.tab, { radius: km });
    if (this.data.total) this.draw();
  },
  distanceSettings() {
    const request = this.request;
    if (!request || !this.data.distanceDenied) return;
    openLocationSettings(
      this,
      "locating",
      () => {
        if (this.request === request)
          this.locateNearby(request.km, request.drawAfter);
      },
      () => toast("请在微信小程序设置中允许定位"),
    );
  },
  toggleSample() {
    if (this.data.locating || this.data.picking) return;
    const sample = !this.data.sample;
    try {
      const book = read(sample);
      this.request = null;
      this.retryPick = null;
      this.clearUndo();
      this.refresh(book, 0, {
        ...resetSearch,
        ...cleanErrors,
        sample,
        filtersOpen: false,
        sheet: null,
        addMore: false,
        showFull: false,
        result: null,
        radius: 0,
        undoName: "",
      });
    } catch (e) {
      toast("暂时无法读取清单");
    }
  },
  toggleFull() {
    this.setData({ showFull: !this.data.showFull });
  },
  toggleFilters() {
    this.setData({ filtersOpen: !this.data.filtersOpen });
  },
  resetFilters() {
    if (this.data.locating || this.data.picking) return;
    if (
      this.commit(
        {
          ...this.book,
          type: 0,
          budget: 0,
          avoidRecent: false,
          revisit: false,
        },
        { radius: 0, distanceDenied: false, distanceError: "" },
      )
    )
      this.request = null;
  },
  toggleAdd() {
    this.setData({ addMore: !this.data.addMore, sheet: null });
  },
  openRow(e) {
    const id = e.currentTarget.dataset.id;
    const row = this.book.items.find((x) => x.id === id);
    if (row)
      this.setData({ sheet: view(row, this.byId.get(id)), addMore: false });
  },
  dismiss() {
    if (this.data.sheet || this.data.addMore)
      this.setData({ sheet: null, addMore: false });
  },
  toggleSearch() {
    this.refresh(this.book, this.data.tab, {
      ...resetSearch,
      searchOpen: !this.data.searchOpen,
    });
    if (typeof wx.pageScrollTo === "function")
      wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  clearQuery() {
    this.search({ detail: { value: "" } });
  },
  search(e) {
    const query = e.detail.value;
    this.setData({
      query,
      visible: 20,
      ...listRows(this.book.items, this.data.tab, query, this.byId, 20),
    });
  },
  switchTab(e) {
    this.refresh(this.book, Number(e.currentTarget.dataset.tab), resetSearch);
  },
  moreRows() {
    this.refresh(this.book, this.data.tab, { visible: this.data.visible + 20 });
  },
  filter(e) {
    const key = e.currentTarget.dataset.key;
    const value =
      key === "revisit" || key === "avoidRecent"
        ? !this.book[key]
        : Number(e.detail.value);
    this.commit({ ...this.book, [key]: value });
  },
  clearFilters() {
    this.commit({
      ...this.book,
      type: 0,
      budget: 0,
      revisit: true,
      avoidRecent: false,
    });
  },
  goDish() {
    this.refresh(this.book, 3, resetSearch);
  },
  locationSettings,
  pickShop() {
    this.openPicker("");
  },
  addPoint(e) {
    this.dismiss();
    this.openPicker(e.currentTarget.dataset.id);
  },
  pickMap() {
    this.dismiss();
    this.openPicker("", true);
  },
  openPicker(id, mapOnly = !!id) {
    if (this.data.picking || this.data.locating || this.disposed) return;
    const sample = this.data.sample;
    this.retryPick = () => {
      if (sample === this.data.sample) this.openPicker(id, mapOnly);
    };
    pickShop(
      this,
      (place) => {
        if (sample !== this.data.sample || this.disposed) return;
        const book = read(sample);
        const existing = id
          ? book.items.find((x) => x.id === id)
          : matchingUnmapped(book, place);
        if (id && !existing) throw Error("找不到这条记录");
        if (existing) return this.confirmPoint(existing, place, sample);
        const updated = saveItem(book, place);
        if (this.commit(updated, resetSearch, 0)) {
          toast(
            !place.point
              ? "已收藏，可点补位置参与附近抽签"
              : updated.budget || updated.type || this.origin
                ? "已收藏，当前抽签有筛选条件"
                : "已加入「想吃」",
          );
        }
      },
      { mapOnly },
    );
  },
  confirmPoint(row, place, sample) {
    wx.showModal({
      title: "给这家店补上位置？",
      content:
        "为「" +
        row.name +
        "」关联微信地图中的「" +
        place.name +
        "」" +
        (place.address ? "，地址更新为" + place.address : "") +
        "。保留原店名、备注和打卡记录。",
      confirmText: "确认关联",
      success: ({ confirm }) => {
        if (!confirm || this.disposed || this.data.sample !== sample) return;
        try {
          const next = attachPoint(read(sample), row.id, place);
          if (this.commit(next, resetSearch, STATES.indexOf(row.state)))
            toast("已补上店铺位置");
        } catch (e) {
          toast(e.message);
        }
      },
    });
  },
  showPlace(e) {
    const row = this.book.items.find(
      (x) => x.id === e.currentTarget.dataset.id,
    );
    const point = pointOf(row && row.point);
    if (!point) return toast("没有可用的店铺坐标");
    wx.openLocation({
      ...point,
      name: row.name,
      address: row.address,
      scale: 17,
      fail: (err) => {
        if (!/cancel/i.test(err.errMsg || ""))
          toast("地图打开失败，请稍后重试");
      },
    });
  },
  edit(e) {
    if (this.data.picking || this.data.locating) return;
    this.clearUndo();
    this.setData({ mapError: "", denied: false, undoName: "" });
    this.dismiss();
    const { id, bind, mode } = e.currentTarget.dataset;
    const sample = this.data.sample;
    wx.navigateTo({
      url:
        "/pages/edit/edit?sample=" +
        (sample ? 1 : 0) +
        "&id=" +
        (id || "") +
        "&bind=" +
        (bind ? 1 : 0) +
        "&dish=" +
        (!id &&
        (mode ? mode === "dish" : this.data.tab === 3 && !this.data.searching)
          ? 1
          : 0),
      events: {
        saved: ({ state }) => {
          this.nextTab = STATES.indexOf(state);
        },
      },
    });
  },
  draw() {
    try {
      if (this.data.locating || this.data.picking) return;
      if (this.data.radius && !this.freshLocation())
        return this.locateNearby(this.data.radius, true);
      const next = draw(this.book, Math.random, this.allowed);
      this.commit(next, {
        result: { id: next.last },
        filtersOpen: false,
        showFull: false,
      });
    } catch (e) {
      toast(e.message);
    }
  },
  close() {
    this.setData({ result: null, showFull: false });
  },
  accept() {
    if (!this.data.result) return;
    if (
      this.commit(
        { ...this.book, chosen: this.data.result.id },
        { result: null },
      )
    )
      toast("选好了，吃完记得打卡");
  },
  cancelChoice() {
    this.commit({ ...this.book, chosen: "" }, { showFull: false });
  },
  clearUndo() {
    clearTimeout(this.undoTimer);
    this.undo = null;
  },
  undoVisit() {
    if (!this.undo) return;
    const { row, chosen } = this.undo;
    const current = this.book.items.find((x) => x.id === row.id);
    if (!current || current.state !== "eaten") return;
    const restored = { ...current, state: row.state, visits: row.visits };
    if (Number.isFinite(row.lastVisitedAt))
      restored.lastVisitedAt = row.lastVisitedAt;
    else delete restored.lastVisitedAt;
    const items = this.book.items.map((x) => (x.id === row.id ? restored : x));
    const next = { ...this.book, items, chosen: this.book.chosen || chosen };
    if (this.commit(next, { undoName: "" }, STATES.indexOf(row.state)))
      this.clearUndo();
  },
  changeState(e) {
    const { id, to } = e.currentTarget.dataset;
    try {
      const row = this.book.items.find((x) => x.id === id);
      const chosen = this.book.chosen === id ? id : "";
      const next = change(this.book, id, to);
      if (
        !this.commit(
          next,
          {
            result: null,
            sheet: null,
            showFull: false,
            undoName: to === "eaten" ? row.name : "",
          },
          to === "want" ? 0 : this.data.tab,
        )
      )
        return;
      this.clearUndo();
      if (to === "eaten") {
        this.undo = { row, chosen };
        this.undoTimer = setTimeout(() => {
          if (!this.disposed) this.setData({ undoName: "" });
          this.undo = null;
        }, 6000);
      } else toast(to === "pause" ? "已放入「暂不去」" : "已放回「想吃」");
    } catch (err) {
      toast(err.message);
    }
  },
  copy(e) {
    wx.setClipboardData({ data: e.currentTarget.dataset.address });
  },
  noop() {},
});
