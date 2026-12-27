const { BUDGETS, TYPES, saveItem, change } = require("../../lib/book");
const { read, write, toast } = require("../../lib/storage");
const { pickShop, locationSettings, pointOf } = require("../../lib/places");
Page({
  data: {
    sample: false,
    id: "",
    originalName: "",
    bind: false,
    dish: false,
    name: "",
    address: "",
    note: "",
    price: "",
    prices: BUDGETS.slice(1, 5),
    type: 0,
    types: TYPES.slice(1),
    err: "",
    errorField: "",
    errorMessage: "",
    saving: false,
    point: null,
    picked: false,
    picking: false,
    mapError: "",
    denied: false,
    expanded: false,
  },
  onLoad(options) {
    const sample = options.sample === "1",
      id = options.id || "";
    try {
      const row = read(sample).items.find((x) => x.id === id);
      if (id && !row) throw Error("找不到这条记录，请返回清单重试");
      const bind = options.bind === "1" && row && row.state === "dish";
      const dish = row ? row.state === "dish" && !bind : options.dish === "1";
      const title = bind ? "补上店名" : row ? "编辑记录" : "记一笔";
      wx.setNavigationBarTitle({ title });
      this.setData({
        id,
        originalName: row ? row.name : "",
        sample,
        dish,
        bind: !!bind,
        point: pointOf(row && row.point),
        expanded: !!row && !bind,
        name: !row || bind ? "" : row.name,
        note: bind
          ? [row.name, row.note].filter(Boolean).join(" · ")
          : row
            ? row.note
            : "",
        price: row && row.price ? String(row.price) : "",
        address: row ? row.address : "",
        type: row && TYPES[row.type] ? Number(row.type) : 0,
      });
    } catch (e) {
      this.setData({ err: "读取失败，请返回清单重试" });
    }
  },
  onUnload() {
    this.disposed = true;
  },
  pickShop() {
    if (this.data.dish) return;
    pickShop(this, (place) => {
      const patch = { ...place, picked: true };
      if (["name", "address"].includes(this.data.errorField)) {
        patch.errorField = "";
        patch.errorMessage = "";
      }
      this.setData(patch);
    });
  },
  locationSettings,
  details() {
    this.setData({ expanded: !this.data.expanded });
  },
  mode(e) {
    if (this.data.id || this.data.picking || this.data.saving) return;
    const dish = e.currentTarget.dataset.mode === "dish";
    if (dish === this.data.dish) return;
    const { name, address, note, price, type, point, picked, expanded } =
      this.data;
    const prev = this.otherDraft || {
      name: "",
      address: "",
      note: "",
      price: "",
      type: 0,
      point: null,
      picked: false,
      expanded: false,
    };
    this.otherDraft = {
      name,
      address,
      note,
      price,
      type,
      point,
      picked,
      expanded,
    };
    this.setData({
      ...prev,
      dish,
      mapError: "",
      denied: false,
      errorField: "",
      errorMessage: "",
    });
  },
  input(e) {
    this.updateField(e.currentTarget.dataset.field, e.detail.value);
  },
  updateField(field, value) {
    const patch = { [field]: value };
    if (this.data.errorField === field) {
      patch.errorField = "";
      patch.errorMessage = "";
    }
    if (
      (this.data.point || this.data.picked) &&
      (field === "address" || field === "name") &&
      this.data[field] !== value
    ) {
      patch.point = null;
      patch.picked = false;
    }
    this.setData(patch);
  },
  choosePrice(e) {
    const price = String(e.currentTarget.dataset.price);
    this.updateField("price", this.data.price === price ? "" : price);
  },
  category(e) {
    const type = Number(e.currentTarget.dataset.type);
    this.setData({ type: this.data.type === type ? 0 : type });
  },
  showError(message) {
    const { name, address, dish } = this.data;
    let field = "";
    if (/人均/.test(message)) field = "price";
    else if (/店名|菜名|已经/.test(message)) field = "name";
    else if (/内容太长/.test(message)) {
      if (name.trim().length > (dish ? 48 : 120)) field = "name";
      else if (address.trim().length > 240) field = "address";
      else field = "note";
    }
    if (!field) return toast(message);
    this.setData(
      {
        expanded: field !== "name" || this.data.expanded,
        errorField: field,
        errorMessage: message,
      },
      () => {
        if (wx.pageScrollTo)
          wx.pageScrollTo({ selector: "#edit-" + field, duration: 180 });
      },
    );
  },
  done(state) {
    const channel = this.getOpenerEventChannel();
    if (channel && channel.emit) channel.emit("saved", { state });
    wx.navigateBack({ delta: 1 });
  },
  submit() {
    const f = this.data;
    if (
      this.disposed ||
      this.confirmingRemoval ||
      f.saving ||
      f.picking ||
      f.err
    )
      return;
    try {
      const book = saveItem(
        read(f.sample),
        {
          name: f.name,
          point: f.point,
          note: f.note,
          address: f.address,
          price: f.price,
          type: f.type,
          state: f.dish ? "dish" : "want",
        },
        f.id,
      );
      write(f.sample, book);
      this.setData({ saving: true });
      this.done(
        f.dish
          ? "dish"
          : f.id
            ? book.items.find((x) => x.id === f.id).state
            : "want",
      );
    } catch (e) {
      this.showError(e.message);
    }
  },
  remove() {
    const { id, sample, bind, dish, originalName, picking, saving } = this.data;
    if (
      !id ||
      bind ||
      picking ||
      saving ||
      this.disposed ||
      this.confirmingRemoval
    )
      return;
    this.confirmingRemoval = true;
    wx.showModal({
      title: "移除这条记录？",
      content:
        "「" +
        originalName +
        "」和" +
        (dish ? "备注" : "备注、打卡记录") +
        "将一并移除，无法恢复。",
      cancelText: "取消",
      confirmText: "移除",
      confirmColor: "#ad4220",
      fail: () => {
        this.confirmingRemoval = false;
      },
      success: (res) => {
        this.confirmingRemoval = false;
        if (
          !res.confirm ||
          this.disposed ||
          this.data.saving ||
          this.data.picking
        )
          return;
        try {
          const book = read(sample);
          const row = book.items.find((x) => x.id === id);
          write(sample, change(book, id, "remove"));
          this.setData({ saving: true });
          this.done(row.state);
        } catch (e) {
          toast(e.message);
        }
      },
    });
  },
});
