const { pointOf } = require("./places");
const BUDGETS = [0, 30, 50, 80, 100, 150, 200];
const TYPES = [
  "不限口味",
  "中餐",
  "面点",
  "火锅",
  "烧烤",
  "日料",
  "西餐",
  "快餐",
  "甜品",
  "咖啡",
  "其他",
];
const TABS = ["想吃", "吃过", "暂不去", "只记菜"];
const STATES = ["want", "eaten", "pause", "dish"];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const fresh = () => ({
  items: [],
  seen: [],
  last: "",
  chosen: "",
  budget: 0,
  type: 0,
  revisit: false,
  avoidRecent: false,
});
function demo() {
  const book = fresh();
  const data = [
    ["巷口汤面 · 东门店", "小黄鱼面要加一份雪菜", 28, 2],
    ["南风小馆", "想尝尝这里的砂锅豆腐", 48, 1],
    ["枝间食堂", "下雨天来一份热咖喱饭", 56, 5],
    ["晴天饺子", "上次的虾仁水饺很好吃", 24, 2],
    ["柚子烧肉", "等朋友来了一起去", 96, 4],
    ["芋泥麻薯", "周末找一家试试", 0, 8],
  ];
  book.items = data.map((v, i) => ({
    id: "demo" + i,
    name: v[0],
    note: v[1],
    price: v[2],
    type: v[3],
    address: "",
    state: ["want", "want", "want", "eaten", "pause", "dish"][i],
    visits: i === 3 ? 1 : 0,
    created: Date.now() - 86400000 * (i + 2),
  }));
  return book;
}
function clean(s) {
  return String(s || "").trim();
}
function key(s) {
  return clean(s).toLowerCase().replace(/\s+/g, "");
}
function saveItem(book, fields, id) {
  const existing = book.items.find((x) => x.id === id);
  if (id && !existing) throw Error("找不到这条记录");
  const dish = fields.state === "dish";
  const name = clean(fields.name),
    note = clean(fields.note),
    address = dish ? "" : clean(fields.address);
  const price = Number(fields.price || 0);
  if (!name) throw Error(dish ? "写下想吃的菜名" : "请填写店名");
  if (
    name.length > (dish ? 48 : 120) ||
    address.length > 240 ||
    note.length > (dish ? 160 : 220)
  )
    throw Error("内容太长，请缩短后再保存");
  if (
    !dish &&
    clean(fields.price) &&
    (!Number.isInteger(price) || price < 1 || price > 9999)
  )
    throw Error("人均请输入 1 到 9999 的整数");
  if (
    book.items.some(
      (x) =>
        x.id !== id &&
        (x.state === "dish") === dish &&
        key(x.name) === key(name) &&
        (!x.address || !address || key(x.address) === key(address)),
    )
  )
    throw Error(
      dish ? "这道菜已经记过了" : "已经有这家店了，分店请加上店名后缀",
    );
  const row = {
    id:
      id ||
      Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9),
    name,
    note,
    address,
    point: dish ? null : pointOf(fields.point),
    price: dish ? 0 : price,
    type: TYPES[fields.type] ? Number(fields.type) : 0,
    state: dish
      ? "dish"
      : existing && existing.state !== "dish"
        ? existing.state
        : "want",
    created: existing ? existing.created : Date.now(),
    visits: existing ? existing.visits : 0,
  };
  if (existing && Number.isFinite(existing.lastVisitedAt))
    row.lastVisitedAt = existing.lastVisitedAt;
  const items = existing
    ? book.items.map((x) => (x.id === id ? row : x))
    : [row, ...book.items];
  return {
    ...book,
    items,
    chosen: dish && book.chosen === row.id ? "" : book.chosen,
  };
}
function change(book, id, action) {
  const old = book.items.find((x) => x.id === id);
  if (!old) throw Error("找不到这条记录");
  if (action === "remove")
    return {
      ...book,
      items: book.items.filter((x) => x.id !== id),
      seen: book.seen.filter((v) => v !== id),
      last: book.last === id ? "" : book.last,
      chosen: book.chosen === id ? "" : book.chosen,
    };
  if (old.state === "dish" || !["eaten", "pause", "want"].includes(action))
    throw Error("请先补充店名");
  const row = {
    ...old,
    state: action,
    visits: (old.visits || 0) + (action === "eaten" ? 1 : 0),
  };
  if (action === "eaten") row.lastVisitedAt = Date.now();
  return {
    ...book,
    items: book.items.map((x) => (x.id === id ? row : x)),
    chosen: book.chosen === id ? "" : book.chosen,
  };
}
function hasVisit(row, now) {
  const at = row && row.lastVisitedAt;
  return Number.isFinite(at) && at > 0 && at <= now;
}
function isRecent(row, now = Date.now()) {
  return hasVisit(row, now) && now - row.lastVisitedAt < WEEK_MS;
}
function visitLabel(row, now = Date.now()) {
  if (!hasVisit(row, now)) return "";
  const visit = new Date(row.lastVisitedAt);
  const today = new Date(now);
  if (visit.toDateString() === today.toDateString()) return "今天吃过";
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (visit.toDateString() === yesterday.toDateString()) return "昨天吃过";
  const year = visit.getFullYear();
  const prefix = year === today.getFullYear() ? "" : year + " 年 ";
  return prefix + (visit.getMonth() + 1) + " 月 " + visit.getDate() + " 日吃过";
}
function pool(book, allowed) {
  const now = Date.now();
  return book.items.filter(
    (x) =>
      (!allowed || allowed.has(x.id)) &&
      (x.state === "want" || (book.revisit && x.state === "eaten")) &&
      (!book.avoidRecent || !isRecent(x, now)) &&
      (!book.type || x.type === book.type) &&
      (!book.budget || (x.price > 0 && x.price <= BUDGETS[book.budget])),
  );
}
function unseen(rows, seen) {
  const drawn = new Set(seen);
  return rows.filter((x) => !drawn.has(x.id));
}
function pending(book, allowed) {
  return unseen(pool(book, allowed), book.seen);
}
function draw(book, random = Math.random, allowed) {
  const eligible = pool(book, allowed);
  if (!eligible.length) throw Error("还没有符合条件的店");
  let seen = book.seen;
  let candidates = unseen(eligible, seen);
  if (!candidates.length) {
    // 只重开当前筛选范围，放宽条件后仍记得筛选外已抽过的店。
    const ids = new Set(eligible.map((x) => x.id));
    seen = seen.filter((id) => !ids.has(id));
    candidates =
      eligible.length === 1 ? eligible : eligible.filter((x) => x.id !== book.last);
  }
  const row = candidates[Math.floor(random() * candidates.length)];
  return { ...book, last: row.id, seen: [...seen, row.id] };
}
module.exports = {
  fresh,
  demo,
  saveItem,
  change,
  isRecent,
  visitLabel,
  draw,
  pool,
  pending,
  BUDGETS,
  TYPES,
  TABS,
  STATES,
};
