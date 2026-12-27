const { TYPES, TABS, STATES, pool, visitLabel, saveItem } = require("./book");
const { pointOf } = require("./places");
const { distanceText } = require("./distance");

const normalize = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/\s+/g, "");

// 未分类时只挑选配图。搜索、筛选和保存仍使用用户填写的口味。
const pictures = [
  [4, /烧烤|烤串|烤肉|烧肉|串吧/],
  [3, /火锅|麻辣烫|涮|冒菜/],
  [2, /面馆|麵|面条|面庄|汤面|拉面|拌面|饺|米粉|馄饨|汤粉/],
  [5, /日料|寿司|刺身|日式|居酒屋|咖喱/],
  [6, /西餐|意面|牛排|披萨|pizza/i],
  [7, /汉堡|快餐|炸鸡|burger/i],
  [9, /茶室|茶馆|咖啡|拿铁|cafe|coffee/i],
  [8, /甜品|甜点|麻薯|点心|甜甜圈|蛋糕|烘焙|冰淇淋|奶茶/],
  [1, /小馆|川菜|湘菜|粤菜|饭庄|炒菜/],
];
function foodPicture(row) {
  if (row.type && TYPES[row.type]) return row.type;
  const found = pictures.find(([, pattern]) => pattern.test(row.name));
  return found ? found[0] : row.state === "dish" ? 0 : 10;
}

function view(row, meters) {
  if (!row) return null;
  const tags = [];
  if (meters !== undefined) tags.push("距你约 " + distanceText(meters));
  if (row.type) tags.push(TYPES[row.type]);
  if (row.price) tags.push("人均 ¥" + row.price);
  if (row.visits) tags.push("吃过 " + row.visits + " 次");
  if (row.state === "dish") tags.push("补上店名再抽");
  const days = Math.floor((Date.now() - row.created) / 86400000);
  return {
    ...row,
    art: foodPicture(row),
    longDetails:
      row.name.length > 15 ||
      (row.note || "").length > 30 ||
      (row.address || "").length > 28,
    point: pointOf(row.point),
    stateName: TABS[STATES.indexOf(row.state)],
    visit: visitLabel(row),
    meta: tags.join(" · "),
    age: days > 0 ? "记下这家店已经 " + days + " 天了" : "今天刚记下的小店",
  };
}

// 搜索仅改变清单显示，不缩小抽签范围。
function listRows(items, tab, query, byId, visible) {
  const term = normalize(query);
  const rows = items.filter((row) =>
    term
      ? [row.name, row.address, row.note, row.type && TYPES[row.type]].some(
          (s) => normalize(s).includes(term),
        )
      : row.state === STATES[tab],
  );
  if (byId.size || (!term && tab === 1)) {
    rows.sort(
      (a, b) =>
        (byId.get(a.id) ?? Infinity) - (byId.get(b.id) ?? Infinity) ||
        (tab === 1 && !term
          ? (b.lastVisitedAt || 0) - (a.lastVisitedAt || 0)
          : 0),
    );
  }
  return {
    searching: Boolean(term),
    matches: rows.length,
    more: rows.length > visible,
    rows: rows.slice(0, visible).map((x) => view(x, byId.get(x.id))),
  };
}

function nextRadius(book, byId, radius, ranges) {
  const candidates = pool(book);
  return (
    ranges.find(
      (km) =>
        km > radius && candidates.some((x) => byId.get(x.id) <= km * 1000),
    ) || 0
  );
}

function matchingUnmapped(book, place) {
  if (!pointOf(place.point)) return null;
  return book.items.find(
    (row) =>
      row.state !== "dish" &&
      !pointOf(row.point) &&
      normalize(row.name) === normalize(place.name) &&
      (!row.address ||
        !place.address ||
        normalize(row.address) === normalize(place.address)),
  );
}

function attachPoint(book, id, place) {
  const row = book.items.find((x) => x.id === id);
  if (!row || row.state === "dish" || pointOf(row.point))
    throw Error("这条记录已经变更，请重新选择");
  const point = pointOf(place.point);
  if (!point) throw Error("这个地点缺少坐标，请重新选店");
  return saveItem(
    book,
    { ...row, address: place.address || row.address, point },
    id,
  );
}

module.exports = { listRows, view, nextRadius, matchingUnmapped, attachPoint };
