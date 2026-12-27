const { fresh, demo, STATES, TYPES, BUDGETS } = require("./book");
const KEY = "sololive.foodbook.v1";
function read(sample) {
  const data = wx.getStorageSync(KEY + (sample ? ".demo" : ""));
  if (data === "" || data === undefined) return sample ? demo() : fresh();
  if (
    !data ||
    !Array.isArray(data.items) ||
    !Array.isArray(data.seen) ||
    !data.items.every(
      (x) =>
        x && x.id && typeof x.name === "string" && STATES.includes(x.state),
    ) ||
    !TYPES[data.type] ||
    BUDGETS[data.budget] === undefined
  )
    throw Error("清单格式异常，请勿清除数据");
  return data;
}
function write(sample, book) {
  try {
    wx.setStorageSync(KEY + (sample ? ".demo" : ""), book);
  } catch (e) {
    throw Error("保存失败，请检查设备存储空间后重试");
  }
}
function toast(title) {
  wx.showToast({ title, icon: "none", duration: 2200 });
}
module.exports = { read, write, toast };
