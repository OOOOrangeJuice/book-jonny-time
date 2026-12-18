import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const demo = !SUPABASE_URL.trim() && !SUPABASE_ANON_KEY.trim();
const periods = [
  { key: "noon", label: "中午", start: "12:00", end: "15:00" },
  { key: "pm", label: "下午", start: "15:00", end: "18:00" },
  { key: "eve", label: "晚上", start: "18:00", end: "21:00" },
];
const holidays = { "2026-12-24": "平安夜", "2026-12-25": "圣诞节", "2027-01-01": "元旦" };
const formatter = new Intl.DateTimeFormat("zh-CN", {
  weekday: "long", timeZone: "Asia/Shanghai",
});
const storageKey = "book-jonny-time-demo-2026-v2";
const $ = (id) => document.getElementById(id);
const dialog = $("booking");
const form = $("booking-form");
const submit = $("submit");
const fields = [$("name"), $("note")];
const slots = new Map();
let booked = new Set();
let available = false;
let subscribed = false;
let client;
let selected;
let pending;
let sending = false;
let refreshNeeded = false;
let refreshing = false;
let revision = 0;
let demoChannel;

function elem(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

for (let offset = 0; offset < 12; offset++) {
  const date = new Date(Date.UTC(2026, 11, 23 + offset));
  const day = date.toISOString().slice(0, 10);
  const card = elem("article", "", "day");
  const heading = elem("h3", day.slice(5).replace("-", "/"));
  heading.append(elem("span", formatter.format(date)));
  if (holidays[day]) heading.append(elem("span", holidays[day], "holiday"));
  const actions = elem("div", "", "day-slots");
  for (const { key, label, start, end } of periods) {
    const id = `${day}-${key}`;
    const startsAt = `${day}T${start}:00+08:00`;
    const hours = `${start}–${end}`;
    const button = elem("button", "", "slot");
    button.type = "button";
    button.dataset.slotId = id;
    const time = elem("time", hours);
    time.dateTime = startsAt;
    const status = elem("span", "", "slot-state");
    button.append(elem("span", label), time, status);
    const summary = `${day} ${label} ${hours}（广州时间）`;
    slots.set(id, { button, status, summary, start: Date.parse(startsAt) });
    button.addEventListener("click", () => openBooking(id));
    actions.append(button);
  }
  card.append(heading, actions);
  $("schedule").append(card);
}

function render() {
  const now = Date.now();
  for (const [id, slot] of slots) {
    const expired = slot.start <= now;
    const taken = booked.has(id);
    const canBook = available && !expired && !taken;
    const text = expired ? "已过期" : taken ? "已约" : available ? "空闲" : "待确认";
    slot.button.disabled = !canBook;
    slot.button.dataset.state = canBook ? "open" : expired ? "expired" : taken ? "taken" : "closed";
    slot.button.setAttribute("aria-label", `${slot.summary}，${text}`);
    slot.status.textContent = text;
  }
}

function message(id, text, attention = false) {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
  node.dataset.tone = attention ? "attention" : "normal";
}

function liveStatus() {
  message("connection", !available
    ? "暂时无法确认最新时段，已暂停新预约。页面会自动重试。"
    : subscribed
      ? "实时日程 · 已预约的时段会自动更新。"
      : "正在连接实时日程 · 页面会定时刷新，请以预约结果为准。", !available);
}

function openBooking(id) {
  if (slots.get(id).button.disabled) return;
  if (pending) {
    dialog.showModal();
    return;
  }
  selected = id;
  form.reset();
  message("form-status", "");
  $("selected-slot").textContent = slots.get(id).summary;
  submit.disabled = false;
  dialog.showModal();
}

function closeBooking() {
  if (!sending) dialog.close();
}
$("close").addEventListener("click", closeBooking);
$("resume").addEventListener("click", () => { if (pending) dialog.showModal(); });
dialog.addEventListener("cancel", (event) => {
  if (sending) event.preventDefault();
});
dialog.addEventListener("close", () => {
  if (pending) $("resume").focus();
});

function setFormState() {
  submit.disabled = sending;
  $("close").disabled = sending;
  for (const field of fields) field.readOnly = sending || !!pending;
  $("resume").hidden = !pending;
  submit.textContent = sending ? "正在确认…" : pending ? "重试确认" : demo ? "模拟预约" : "确认预约";
}

// Only slot IDs are stored locally; demo data never reaches the network.
function readDemo() {
  const ids = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(ids) || !ids.every((id) => slots.has(id))) {
    throw new Error("Invalid demo availability");
  }
  return new Set(ids);
}

function syncDemo() {
  try {
    booked = readDemo();
    available = !!navigator.locks;
    message("connection", available
      ? "DEMO · 尚未连接真实数据库。模拟预约只在此浏览器同步，不会为你留位。"
      : "DEMO · 尚未连接真实数据库。此浏览器不支持跨标签页预约锁，仅可预览。", true);
  } catch (error) {
    console.warn("Demo availability unavailable:", error);
    available = false;
    message("connection", "DEMO · 无法读取本地模拟日程，预约已暂停。", true);
  }
  render();
}

async function bookDemo(id) {
  return navigator.locks.request(storageKey, () => {
    const current = readDemo();
    if (current.has(id)) return "taken";
    if (slots.get(id).start <= Date.now()) return "expired";
    current.add(id);
    localStorage.setItem(storageKey, JSON.stringify([...current]));
    return "confirmed";
  });
}

async function refreshLive() {
  if (!client) return;
  refreshNeeded = true;
  if (refreshing) return;
  refreshing = true;
  while (refreshNeeded) {
    refreshNeeded = false;
    const startedRevision = revision;
    try {
      const { data, error } = await client.from("jonny_slots").select("slot_id,booked")
        .abortSignal(AbortSignal.timeout(8000));
      if (error) throw error;
      if (data.length !== slots.size || new Set(data.map((row) => row.slot_id)).size !== slots.size
        || data.some(({ slot_id, booked }) => !slots.has(slot_id) || typeof booked !== "boolean")) {
        throw new Error("Availability does not match the configured schedule");
      }
      if (startedRevision !== revision) continue;
      booked = new Set(data.filter((row) => row.booked).map((row) => row.slot_id));
      available = true;
    } catch (error) {
      console.warn("Live availability unavailable:", error);
      available = false;
    }
    liveStatus();
    render();
  }
  refreshing = false;
}

async function startLive() {
  if (!SUPABASE_URL.trim() || !SUPABASE_ANON_KEY.trim()) {
    message("connection", "真实预约尚未配置完整，暂时无法预约。", true);
    return;
  }
  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.89.0/+esm");
    client = createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    client.channel("jonny-availability")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "jonny_slots" }, refreshLive)
      .subscribe((status) => {
        subscribed = status === "SUBSCRIBED";
        liveStatus();
        void refreshLive();
      });
    void refreshLive();
    setInterval(() => { if (!document.hidden) void refreshLive(); }, 15000);
  } catch (error) {
    console.warn("Could not start the booking service:", error);
    message("connection", "暂时无法加载真实预约服务，请检查网络后重新打开页面。", true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || !selected) return;
  const name = $("name").value.trim();
  const note = $("note").value.trim();
  const website = $("website").value;
  if (!name || website) {
    message("form-status", "请输入有效的名字，其他字段可以留空。");
    return;
  }
  if (!pending && !available) {
    message("form-status", "暂时无法确认日程，请稍后再试。");
    return;
  }
  sending = true;
  setFormState();
  message("form-status", "");
  try {
    let result;
    if (demo) {
      result = await bookDemo(selected);
      syncDemo();
      if (result === "confirmed") demoChannel?.postMessage("refresh");
    } else {
      if (!pending) pending = crypto.randomUUID();
      const { data, error } = await client.rpc("book_jonny_slot", {
        p_slot_id: selected, p_request_id: pending, p_name: name, p_note: note, p_website: website,
      }).abortSignal(AbortSignal.timeout(10000));
      if (error) throw error;
      result = data;
      if (!["confirmed", "taken", "expired", "invalid", "invalid_slot"].includes(result)) {
        throw new Error("Unknown booking result");
      }
      if (result === "confirmed" || result === "taken") {
        revision++;
        booked.add(selected);
        render();
      }
      void refreshLive();
    }
    pending = undefined;
    if (result === "confirmed") {
      dialog.close();
      const summary = slots.get(selected).summary;
      message("feedback", demo
        ? `模拟预约成功：${summary}。未提交真实预约。`
        : `预约成功：${summary}。广州见！`);
      form.reset();
    } else {
      const errors = {
        taken: "这个时段刚被别人约走了，请关闭后另选一个。",
        expired: "这个时段已开始，不能再预约。",
        invalid: "预约信息未通过检查，请核对后重试。",
        invalid_slot: "这个时段无效，请刷新页面后再试。",
      };
      message("form-status", errors[result]);
    }
  } catch (error) {
    console.warn("Booking could not be verified:", error);
    message("form-status", demo
      ? "无法完成模拟预约，请检查浏览器存储设置。"
      : pending
        ? "暂未收到确认，预约可能已提交。请在此重试确认，不要另选时段。"
        : "无法启动预约请求，请使用 HTTPS 打开页面后再试。");
    if (!demo) void refreshLive();
  } finally {
    sending = false;
    setFormState();
  }
});

function resync() {
  if (demo) syncDemo();
  else void refreshLive();
}

window.addEventListener("online", resync);
document.addEventListener("visibilitychange", () => { if (!document.hidden) resync(); });
setInterval(render, 15000);
render();
if (demo) {
  $("privacy").textContent = "模拟模式不会保存或发送你填写的名字和备注。";
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) syncDemo();
  });
  if ("BroadcastChannel" in window) {
    demoChannel = new BroadcastChannel(storageKey);
    demoChannel.addEventListener("message", syncDemo);
  }
  setFormState();
  syncDemo();
} else {
  void startLive();
}
