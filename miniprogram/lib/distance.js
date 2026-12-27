const { pointOf, requestLocation } = require("./places");

// Great-circle distance, not a walking route.
function meters(from, to) {
  if (!from || !to) return Infinity;
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.latitude - from.latitude) * rad) / 2) ** 2 +
    Math.cos(from.latitude * rad) *
      Math.cos(to.latitude * rad) *
      Math.sin(((to.longitude - from.longitude) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function distances(book, origin, radius) {
  const byId = new Map();
  const allowed = origin ? new Set() : null;
  let mapped = 0;
  for (const row of book.items) {
    const point = pointOf(row.point);
    if (!point || row.state === "dish") continue;
    mapped++;
    if (!origin) continue;
    const distance = meters(origin, point);
    byId.set(row.id, distance);
    if (distance <= radius * 1000) allowed.add(row.id);
  }
  return { byId, allowed, mapped };
}

function distanceText(m) {
  if (!Number.isFinite(m) || m < 0) return "";
  return m < 1000 ? Math.round(m) + " 米" : (m / 1000).toFixed(1) + " 公里";
}

const locateErrors = {
  cancel: "",
  privacy: "未获得隐私授权，仍可不限距离抽签。",
  denied: "未允许定位，仍可不限距离抽签。",
  system: "请检查手机定位和微信的位置权限，仍可不限距离抽签。",
  invalid: "没有取得有效坐标，请重新定位。",
};

function locate(page, success) {
  function fail(reason) {
    page.setData({
      locating: false,
      distanceDenied: reason === "denied",
      distanceError: locateErrors[reason] ?? "暂时无法定位，请稍后重试。",
    });
  }
  function start(call) {
    call(
      (o) => wx.getLocation({ ...o, type: "gcj02" }),
      (res) => {
        const point = pointOf(res);
        if (!point) return fail("invalid");
        page.setData({ locating: false });
        success(point);
      },
    );
  }
  requestLocation(
    page,
    { locating: true, distanceError: "", distanceDenied: false },
    start,
    fail,
  );
}
module.exports = { meters, distances, distanceText, locate };
