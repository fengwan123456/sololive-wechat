// Native pickers and distance filters use GCJ-02. Only a selected shop can enter the book.
function pointOf(value) {
  if (!value) return null;
  const number = (n) => (typeof n === "string" && n.trim() ? Number(n) : n);
  const latitude = number(value.latitude),
    longitude = number(value.longitude);
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0)
  )
    return null;
  return { latitude, longitude };
}

function selectedPlace(value) {
  if (value && Number(value.type) === 1)
    throw Error("请选具体店铺，不能只选城市");
  const name = value && typeof value.name === "string" ? value.name.trim() : "";
  const address =
    value && typeof value.address === "string" ? value.address.trim() : "";
  if (
    !name ||
    /^(我的位置|当前位置|当前定位|地图选点|Current Location|My Location)$/i.test(
      name,
    )
  )
    throw Error("请选一家有店名的店");
  // choosePoi 的经纬度已标为即将废弃。仅有店名和地址也可以收藏。
  return { name, address, point: pointOf(value) };
}

function failureKind(error) {
  const msg = String((error && (error.errMsg || error.message)) || error || "");
  const code = Number(error && error.errno);
  if (/cancel|取消/i.test(msg)) return "cancel";
  if (code === 104 || code === 112 || /privacy|隐私/i.test(msg))
    return "privacy";
  if (
    /system (permission|location|auth)|location service|系统权限|定位服务/i.test(
      msg,
    )
  )
    return "system";
  if (
    code === 103 ||
    /(?:auth|user|permission) (?:deny|denied|forbidden)|authorize:fail|authorize no response|用户拒绝/i.test(
      msg,
    )
  )
    return "denied";
  // 只有客户端明确不支持地点列表时才尝试地图。未知错误、接口未开通都停止。
  if (/auth|scope|permission|权限|授权/i.test(msg)) return "other";
  const reason = msg.replace(/^(?:wx\.)?choosePoi:fail[\s:]*/i, "").trim();
  if (
    /^(?:(?:js)?api )?(?:not support(?:ed)?|unsupported|not implemented)$/i.test(
      reason,
    ) ||
    /^(?:(?:js)?api|function) (?:not found|not exist)$/i.test(reason) ||
    /^(?:wx\.)?choosePoi is not a function$/i.test(reason) ||
    /^(?:开发者工具|当前版本|当前客户端)?(?:暂时)?不支持(?:此|该)?\s*API(?:\s*调试)?(?:[，。]|$)/i.test(
      reason,
    )
  )
    return "unsupported";
  return "other";
}

function busy(page) {
  return (
    page.disposed || page.data.picking || page.data.locating || page.data.saving
  );
}

// 每页只接受当前这一步的第一个回调，包括隐私授权和列表切换到地图。
const pending = new WeakMap();
function callNative(page, flag, invoke, success, fail) {
  const token = {};
  pending.set(page, token);
  const { sample, dish } = page.data;
  const once = (callback) => (value) => {
    if (pending.get(page) !== token) return;
    pending.delete(page);
    if (page.disposed || !page.data[flag]) return;
    if (sample !== page.data.sample || dish !== page.data.dish) {
      page.setData({ [flag]: false });
      return;
    }
    callback(value);
  };
  const options = {
    success: once(success),
    fail: once((error) => fail(failureKind(error))),
  };
  try {
    invoke(options);
  } catch (e) {
    options.fail(e);
  }
}

function requestLocation(page, initial, start, fail) {
  if (busy(page)) return;
  page.setData(initial);
  const flag = initial.locating ? "locating" : "picking";
  const call = (invoke, success, onError = fail) =>
    callNative(page, flag, invoke, success, onError);
  if (typeof wx.requirePrivacyAuthorize !== "function") return start(call);
  call(
    (o) => wx.requirePrivacyAuthorize(o),
    () => start(call),
    (reason) => fail(reason === "cancel" ? "cancel" : "privacy"),
  );
}

const pickErrors = {
  cancel: "",
  privacy: "未获得隐私授权，仍可手动记录。",
  system: "请检查手机定位和微信的位置权限，也可以手动记。",
  denied: "未允许定位，可以手动记，也可以去设置开启。",
};

function pickShop(page, onPicked, { mapOnly = false } = {}) {
  function fail(reason) {
    page.setData({
      picking: false,
      denied: reason === "denied",
      mapError:
        pickErrors[reason] ?? "微信选店暂时不可用，可以稍后重试或手动记。",
    });
  }
  function success(value) {
    page.setData({ picking: false });
    try {
      const place = selectedPlace(value);
      if (mapOnly && !place.point)
        throw Error("没有取得有效坐标，请在地图上重新选店。");
      onPicked(place);
    } catch (e) {
      if (!page.disposed) page.setData({ mapError: e.message });
    }
  }
  function openPicker(call) {
    const useMap = () => call((o) => wx.chooseLocation(o), success);
    if (mapOnly || typeof wx.choosePoi !== "function") return useMap();
    try {
      if (typeof wx.canIUse === "function" && wx.canIUse("choosePoi") === false)
        return useMap();
    } catch (e) {
      return fail("other");
    }
    call(
      (o) => wx.choosePoi(o),
      success,
      (reason) => (reason === "unsupported" ? useMap() : fail(reason)),
    );
  }
  requestLocation(
    page,
    { picking: true, mapError: "", denied: false },
    openPicker,
    fail,
  );
}

function openLocationSettings(page, flag, retry, fail) {
  if (busy(page)) return;
  page.setData({ [flag]: true });
  callNative(
    page,
    flag,
    (o) => wx.openSetting(o),
    (res) => {
      page.setData({ [flag]: false });
      if (
        res &&
        res.authSetting &&
        res.authSetting["scope.userLocation"] === true
      )
        retry();
    },
    () => {
      page.setData({ [flag]: false });
      fail();
    },
  );
}
function locationSettings() {
  openLocationSettings(
    this,
    "picking",
    () => (this.retryPick ? this.retryPick() : this.pickShop()),
    () => this.setData({ mapError: "请在微信小程序设置中检查位置权限。" }),
  );
}
module.exports = {
  openLocationSettings,
  pointOf,
  selectedPlace,
  pickShop,
  locationSettings,
  requestLocation,
};
