// گفتگوهای دوستان در یک صفحه: لیست (chat.html) و خود گفتگو (chat.html?user=نام).
// پیام‌ها در Firebase: dms/{uid کوچک‌تر}/{uid بزرگ‌تر}
import {
  db, ref, onValue, set, get, push, update, remove, onDisconnect, waitForUser, getSavedName, currentUid, profileRef,
  getFriendStatus, listenFriends, createRoom, getSavedRoom, joinRoomByCode, inviteFriendToRoom,
  getLiveInfo, takeGiftCharge, refundGiftCharge, claimChargeGift, GIFT_OPTIONS, GIFT_MAX
} from "./app.js";
import { dmPath, notifyFriend } from "./dm.js";

const $ = id => document.getElementById(id);
const list = $("list"), input = $("text"), send = $("send");
const fa = n => Number(n).toLocaleString("fa-IR");
const chats = new Map(); // نام دوست ← {uid, msgs, mySeen, hisSeen, ready, error, off, marked}
let user, me, myUid, friends = null, claimed = {};
let current = new URLSearchParams(location.search).get("user") || "";
let shown = null; // گفتگویی که الان روی صفحه کشیده شده
let drawn = ""; // اثر انگشت چیزی که کشیده شده، تا بی‌دلیل دوباره ساخته نشود
let picked = null, editing = null, replying = null;
const EMOJIS = ["❤️", "😂", "👍", "😮", "😢", "🔥"]; // پیامی که منویش باز است / در حال ویرایش است

function info(text) {
  const d = document.createElement("div");
  d.id = "info"; d.textContent = text;
  list.replaceChildren(d);
  shown = null; drawn = "";
}
const explain = e => /permission/i.test(String(e && (e.code || e.message)))
  ? "دسترسی داده نشد. قوانین چت (dms و dmInbox) باید در Firebase اضافه شده باشند."
  : "اتصال برقرار نشد؛ اینترنت را بررسی کن.";
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const when = at => new Date(at).toLocaleString("fa-IR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const unreadOf = c => c.msgs.filter(m => m.from === c.uid && m.at > c.mySeen).length;
const ready = () => { const c = chats.get(current); return c && c.ready && !c.error ? c : null; };

// ---------- داده‌ها ----------
async function watch(name) {
  if (chats.has(name)) return;
  const c = { name, uid: null, msgs: [], mySeen: 0, hisSeen: 0, ready: false, error: "", off: null, marked: 0, reacts: {}, hisTyping: undefined, typingUntil: 0, timer: 0 };
  chats.set(name, c);
  // خطای گذرا (قطعی اینترنت و مانند آن): چند ثانیه بعد دوباره وصل می‌شویم
  const fail = (text, e) => {
    c.error = text; c.ready = true; render();
    if (/permission/i.test(String(e && (e.code || e.message)))) return;
    setTimeout(() => {
      if (chats.get(name) !== c) return;
      if (c.off) c.off();
      chats.delete(name); watch(name); render();
    }, 5000);
  };
  try {
    c.uid = (await get(profileRef(name, "ownerUid"))).val();
    if (!c.uid) return fail("حساب این دوست برای چت آماده نیست؛ باید یک بار وارد دومیتو شود.");
    if (chats.get(name) !== c) return;
    c.off = onValue(ref(db, dmPath(myUid, c.uid)), snap => {
      const v = snap.val() || {};
      c.msgs = Object.entries(v.messages || {}).filter(([, m]) => m && m.text)
        .map(([id, m]) => ({ ...m, id })).sort((a, b) => a.at - b.at).slice(-150);
      c.mySeen = Math.max(c.marked, Number((v.seen || {})[myUid]) || 0);
      c.hisSeen = Number((v.seen || {})[c.uid]) || 0;
      c.reacts = v.reactions || {};
      // «در حال نوشتن»: فقط تغییرِ تازه حساب می‌شود، نه مقدار مانده از قبل (ساعت دو گوشی ممکن است فرق کند)
      const t = Number((v.typing || {})[c.uid]) || 0;
      if (c.hisTyping !== undefined && t !== c.hisTyping) {
        c.typingUntil = t ? Date.now() + 6000 : 0;
        clearTimeout(c.timer);
        if (t) c.timer = setTimeout(showTyping, 6100);
      }
      c.hisTyping = t;
      c.ready = true;
      render();
    }, e => fail(explain(e), e));
  } catch (e) { console.error("dm watch:", e); fail(explain(e), e); }
}

// وقتی گفتگو جلوی چشم است، پیام‌های دوست «دیده‌شده» می‌شوند
function markSeen(c) {
  const last = [...c.msgs].reverse().find(m => m.from === c.uid);
  if (document.hidden || !last || last.at <= c.marked) return;
  c.marked = c.mySeen = Math.max(last.at, c.mySeen);
  set(ref(db, `${dmPath(myUid, c.uid)}/seen/${myUid}`), c.marked).catch(() => {});
  get(ref(db, `dmInbox/${myUid}/${c.uid}`))
    .then(s => { if (s.exists()) return update(s.ref, { unread: false }); })
    .catch(() => {});
}

// ---------- نمایش ----------
function render() {
  const inChat = !!current;
  $("form").hidden = $("inviteBtn").hidden = $("giftBtn").hidden = !inChat;
  const title = $("title");
  title.textContent = inChat ? "💬 " + current : "گفتگوها";
  if (inChat) title.href = "./profile.html?user=" + encodeURIComponent(current); else title.removeAttribute("href");
  const open = !!ready();
  input.disabled = send.disabled = $("inviteBtn").disabled = $("giftBtn").disabled = !open;
  document.title = (inChat ? current : "گفتگوها") + " | دومیتو";
  if (inChat) renderChat(); else renderList();
  showTyping();
}
function showTyping() {
  const c = chats.get(current), box = $("typing");
  const on = !!c && c.typingUntil > Date.now();
  if (box.hidden === !on) return;
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  box.hidden = !on; box.textContent = on ? `${current} در حال نوشتن…` : "";
  if (atEnd) list.scrollTop = list.scrollHeight;
}

function renderList() {
  if (!friends) return info("در حال باز کردن…");
  if (!friends.length) return info("هنوز دوستی نداری. از صفحهٔ «دوستان» یکی اضافه کن 🙂");
  const rows = friends.map(f => {
    const c = chats.get(f.name);
    return { f, c, last: c && c.msgs[c.msgs.length - 1], n: c ? unreadOf(c) : 0 };
  }).sort((a, b) => ((b.last && b.last.at) || 0) - ((a.last && a.last.at) || 0) || a.f.name.localeCompare(b.f.name, "fa"));
  const y = list.scrollTop;
  list.replaceChildren(...rows.map(({ f, c, last, n }) => {
    const a = el("a", "conv" + (n ? " new" : ""));
    a.href = "./chat.html?user=" + encodeURIComponent(f.name);
    a.addEventListener("click", e => { e.preventDefault(); go(f.name); });
    const ci = el("div", "ci");
    const preview = c && c.typingUntil > Date.now() ? "در حال نوشتن…" : !c || !c.ready ? "…" : c.error ? c.error : last ? (last.from === myUid ? "تو: " : "") + last.text : "هنوز پیامی نیست";
    ci.append(el("b", "", f.name), el("span", "", preview));
    const side = el("div", "side");
    if (last) side.append(el("div", "", when(last.at)));
    if (n) side.append(el("div", "badge", fa(n)));
    a.append(el("div", "av" + (f.online ? " on" : ""), f.name.trim()[0] || "?"), ci, side);
    return a;
  }));
  list.scrollTop = y;
  shown = null; drawn = "";
}

function renderChat() {
  const c = chats.get(current);
  if (!c || !c.ready) return info("در حال باز کردن گفتگو…");
  if (c.error) return info(c.error);
  markSeen(c);
  if (!c.msgs.length) return info("هنوز پیامی نیست؛ اولین پیام رو تو بفرست 👋");
  // تغییرهای بی‌ربط (مثلاً آنلاین شدن یک دوست) نباید پیام‌ها را از نو بسازند
  const print = JSON.stringify([current, c.hisSeen, c.msgs, claimed, c.reacts]);
  if (shown === current && print === drawn) return;
  const near = shown !== current || list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  const y = list.scrollTop;
  list.replaceChildren(...c.msgs.map(m => bubble(c, m)));
  list.scrollTop = near ? list.scrollHeight : y;
  shown = current; drawn = print;
}

function bubble(c, m) {
  const mine = m.from === myUid;
  const box = el("div", "m " + (mine ? "me" : "him"));
  box.dataset.id = m.id;
  if (m.reply && m.reply.id) {
    const orig = c.msgs.find(x => x.id === m.reply.id);
    const who = m.reply.from === myUid ? "تو" : c.name;
    const q = el("span", "quote", `↩️ ${who}: ${orig ? orig.text : "پیام پاک شده"}`);
    q.addEventListener("click", e => {
      e.stopPropagation();
      const target = [...list.children].find(x => x.dataset.id === m.reply.id);
      if (!target) return;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1500);
    });
    box.append(q);
  }
  box.append(document.createTextNode(m.text));
  if (typeof m.room === "string" && /^[A-Z0-9]{3,16}$/.test(m.room)) {
    const b = el("button", "act", mine ? "رفتن به اتاق" : "ورود به اتاق");
    b.type = "button";
    b.addEventListener("click", () => enterRoom(b, m.room));
    box.append(b);
  }
  if (Number.isInteger(m.gift) && m.gift > 0 && m.gift <= GIFT_MAX && !mine) {
    const id = c.uid + "_" + m.id;
    const b = el("button", "act", claimed[id] ? "✓ دریافت شد" : `دریافت ${fa(m.gift)} شارژ`);
    b.type = "button"; b.disabled = !!claimed[id];
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const r = await claimChargeGift(id, m.gift);
        if (r.ok || r.reason === "claimed") { claimed[id] = true; b.textContent = "✓ دریافت شد"; return; }
        alert(r.reason === "max" ? "شارژت به سقف رسیده؛ بعداً دریافتش کن." : "دریافت هدیه انجام نشد.");
      } catch (e) { console.error("gift claim:", e); alert(explain(e)); }
      b.disabled = false;
    });
    box.append(b);
  }
  const marks = Object.entries(c.reacts[m.id] || {}).filter(([u, e]) => (u === myUid || u === c.uid) && EMOJIS.includes(e));
  if (marks.length) {
    const r = el("div", "reacts");
    r.append(...marks.map(([, e]) => el("i", "", e)));
    box.append(r);
  }
  box.classList.add("tap");
  box.addEventListener("click", e => { if (!e.target.closest("button")) openMenu(c, m); });
  box.append(el("small", "", when(m.at) + (m.edited ? " • ویرایش‌شده" : "") + (mine ? (c.hisSeen >= m.at ? " ✓✓" : " ✓") : "")));
  return box;
}

// ---------- جابه‌جایی بین لیست و گفتگو (بدون عوض شدن صفحه) ----------
function go(name) {
  history.pushState({ fromList: true }, "", "./chat.html?user=" + encodeURIComponent(name));
  show(name);
}
async function show(name) {
  current = name; shown = null; stopTyping(); stopEdit(); closeMenu(); input.value = ""; $("sheet").hidden = true;
  render();
  if (!name || chats.has(name)) return;
  // گفتگویی که با لینک باز شده و هنوز در لیست دوستان نیامده
  try {
    if (name === me || !(await getFriendStatus(me, name)).isFriend) {
      if (current === name) info("فقط با دوستانت می‌تونی چت کنی. اول درخواست دوستی بده.");
      return;
    }
    watch(name);
  } catch (e) { console.error("dm open:", e); if (current === name) info(explain(e)); }
}

// ---------- ویرایش، کپی و پاک کردن ----------
function openMenu(c, m) {
  const mine = m.from === myUid;
  picked = { c, m };
  $("mEdit").hidden = !mine || !!m.gift || !!m.room;
  $("mDel").hidden = !mine || !!m.gift; // پیام هدیه پاک نمی‌شود تا شارژ گم نشود
  const current_ = (c.reacts[m.id] || {})[myUid];
  $("emojis").replaceChildren(...EMOJIS.map(e => {
    const b = el("button", e === current_ ? "on" : "", e);
    b.type = "button";
    b.addEventListener("click", () => react(c, m, e === current_ ? null : e));
    return b;
  }));
  $("menu").hidden = false;
}
async function react(c, m, emoji) {
  closeMenu();
  const r = ref(db, `${dmPath(myUid, c.uid)}/reactions/${m.id}/${myUid}`);
  try { await (emoji ? set(r, emoji) : remove(r)); }
  catch (e) { console.error("dm react:", e); alert(changeError(e)); }
}
const closeMenu = () => { $("menu").hidden = true; };
function stopEdit() {
  if (editing) input.value = "";
  editing = replying = null; $("editing").hidden = true;
}
function bar(text) { $("barText").textContent = text; $("editing").hidden = false; input.focus(); }

// ---------- «در حال نوشتن» ----------
let typingRef = null, typingAt = 0, typingTimer = 0;
function stopTyping() {
  clearTimeout(typingTimer); typingAt = 0;
  if (typingRef) remove(typingRef).catch(() => {});
  typingRef = null;
}
input.addEventListener("input", () => {
  const c = ready();
  if (!c || editing || !input.value.trim()) return stopTyping();
  clearTimeout(typingTimer); typingTimer = setTimeout(stopTyping, 4000);
  if (Date.now() - typingAt < 2500) return;
  typingAt = Date.now();
  typingRef = ref(db, `${dmPath(myUid, c.uid)}/typing/${myUid}`);
  onDisconnect(typingRef).remove().catch(() => {});
  set(typingRef, typingAt).catch(() => {}); // بدون قوانین تازه فقط این نشانه کار نمی‌کند
});
addEventListener("pagehide", stopTyping);
const msgRef = (c, m) => ref(db, `${dmPath(myUid, c.uid)}/messages/${m.id}`);
// اگر همان پیام هنوز در صندوق خبر دوست است، متن آنجا هم عوض می‌شود
async function syncInbox(c, m, text) {
  try {
    const s = await get(ref(db, `dmInbox/${c.uid}/${myUid}`));
    if (s.exists() && s.val().at === m.at) await update(ref(db, `dmInbox/${c.uid}/${myUid}`), { text: text.slice(0, 160) });
  } catch (e) { console.warn("dm inbox sync:", e); }
}
const changeError = e => /permission/i.test(String(e && (e.code || e.message)))
  ? "این کار به قوانین جدید Firebase احتیاج دارد."
  : explain(e);

$("mClose").addEventListener("click", closeMenu);
$("menu").addEventListener("click", e => { if (e.target === $("menu")) closeMenu(); });
$("mCopy").addEventListener("click", () => {
  closeMenu();
  navigator.clipboard.writeText(picked.m.text).catch(() => alert("کپی نشد."));
});
$("mEdit").addEventListener("click", () => {
  closeMenu();
  stopEdit(); stopTyping();
  editing = picked; input.value = editing.m.text;
  bar("✏️ در حال ویرایش پیام");
});
$("editCancel").addEventListener("click", stopEdit);
$("mReply").addEventListener("click", () => {
  closeMenu();
  if (editing) stopEdit();
  replying = picked;
  bar(`↩️ پاسخ به ${replying.m.from === myUid ? "خودت" : replying.c.name}: ${replying.m.text}`);
});
$("mDel").addEventListener("click", async () => {
  const { c, m } = picked;
  closeMenu();
  if (!confirm("این پیام برای هر دو نفر پاک شود؟")) return;
  try {
    await remove(msgRef(c, m));
    if (editing && editing.m.id === m.id) stopEdit();
    syncInbox(c, m, "پیام پاک شد");
  } catch (e) { console.error("dm delete:", e); alert(changeError(e)); }
});

async function saveEdit(text) {
  const { c, m } = editing;
  if (text !== m.text) {
    await update(msgRef(c, m), { text, edited: true });
    syncInbox(c, m, text);
  }
  stopEdit();
}

// ---------- فرستادن ----------
async function post(c, text, extra) {
  const at = Date.now();
  await push(ref(db, dmPath(myUid, c.uid) + "/messages"), { from: myUid, text, at, ...extra });
  // خبر دادن به دوست؛ اگر نشد، خود پیام فرستاده شده است
  set(ref(db, `dmInbox/${c.uid}/${myUid}`), { name: me, text: text.slice(0, 160), at, unread: true })
    .then(() => notifyFriend(user, c.name))
    .catch(e => console.warn("dm inbox:", e));
  if (current === c.name) list.scrollTop = list.scrollHeight;
}

async function enterRoom(button, code) {
  button.disabled = true;
  try {
    const r = await joinRoomByCode(code);
    if (r.ok) { location.href = "./lobby.html"; return; }
    alert(r.reason === "kicked" ? "از این اتاق اخراج شده‌ای." : "این اتاق دیگر وجود ندارد.");
  } catch (e) { console.error("room:", e); alert("ورود به اتاق انجام نشد."); }
  button.disabled = false;
}

$("inviteBtn").addEventListener("click", async () => {
  const c = ready(), b = $("inviteBtn");
  if (!c || b.dataset.busy) return;
  b.dataset.busy = "1"; b.textContent = "⏳";
  try {
    // اگر همین حالا اتاقی داری و هنوز هست، همان؛ وگرنه اتاق تازه
    let code = getSavedRoom();
    if (!code || code.startsWith("GL") || !(await joinRoomByCode(code)).ok) code = await createRoom();
    await inviteFriendToRoom(me, c.name, code);
    await post(c, `🎮 بیا بازی! کد اتاق: ${code}`, { room: code });
  } catch (e) { console.error("invite:", e); alert("دعوت فرستاده نشد؛ دوباره امتحان کن."); }
  delete b.dataset.busy; b.textContent = "🎮";
});

$("giftBtn").addEventListener("click", async () => {
  const c = ready();
  if (!c) return;
  const text = $("giftInfo"), box = $("amounts");
  box.replaceChildren(); text.textContent = "در حال خواندن شارژت…"; $("sheet").hidden = false;
  try {
    const live = await getLiveInfo();
    text.textContent = `🎁 هدیه‌ی شارژ به ${c.name}\n` + (live.unlimited ? "شارژ تو نامحدود است." : `شارژ خریده‌شده‌ی تو: ${fa(live.charge)} (هدیه‌ی روزانه قابل فرستادن نیست)`);
    text.style.whiteSpace = "pre-line";
    box.replaceChildren(...GIFT_OPTIONS.map(n => {
      const b = el("button", "", fa(n));
      b.type = "button"; b.disabled = !live.unlimited && live.charge < n;
      b.addEventListener("click", () => gift(c, n));
      return b;
    }));
  } catch (e) { console.error("gift info:", e); text.textContent = explain(e); }
});
$("giftClose").addEventListener("click", () => { $("sheet").hidden = true; });

let gifting = false;
async function gift(c, n) {
  if (gifting || !confirm(`${fa(n)} شارژ برای ${c.name} فرستاده شود؟`)) return;
  gifting = true; $("sheet").hidden = true;
  let taken = 0;
  try {
    const r = await takeGiftCharge(n);
    if (!r.ok) alert("شارژ خریده‌شده‌ات کافی نیست.");
    else {
      taken = r.taken;
      await post(c, `🎁 ${fa(n)} شارژ هدیه`, { gift: n });
    }
  } catch (e) {
    console.error("gift:", e);
    if (taken) await refundGiftCharge(taken).catch(err => console.error("gift refund:", err));
    alert("هدیه فرستاده نشد. " + explain(e));
  }
  gifting = false;
}

let sending = false;
$("form").addEventListener("submit", async e => {
  e.preventDefault();
  const c = ready(), text = input.value.trim().slice(0, 500);
  if (!c || !text || sending) return;
  sending = true;
  if (editing) {
    try { await saveEdit(text); }
    catch (err) { console.error("dm edit:", err); alert(changeError(err)); }
    sending = false;
    return;
  }
  const answer = replying;
  const extra = answer ? { reply: { id: answer.m.id, from: answer.m.from } } : undefined;
  input.value = ""; input.focus(); stopTyping(); stopEdit();
  try { await post(c, text, extra); }
  catch (err) {
    if (answer && current === c.name) { replying = answer; bar(`↩️ پاسخ به: ${answer.m.text}`); }
    console.error("dm send:", err);
    if (current === c.name) input.value = text;
    alert(explain(err));
  }
  sending = false;
});
input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey && window.innerWidth > 700) { e.preventDefault(); $("form").requestSubmit(); }
});

// قد صفحه همیشه به اندازهٔ قسمت دیده‌شدهٔ گوشی است (با کیبورد باز هم)، تا کادر پیام و عنوان بیرون نروند
function fit() {
  const vv = window.visualViewport;
  const h = Math.min(window.innerHeight || 1e9, vv ? vv.height : 1e9);
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  const root = document.documentElement.style;
  if (h > 0 && h < 1e9) root.setProperty("--app-h", Math.round(h) + "px");
  root.setProperty("--app-top", Math.round(vv ? vv.offsetTop : 0) + "px");
  if (current && atEnd) list.scrollTop = list.scrollHeight;
}
fit();
addEventListener("resize", fit);
addEventListener("orientationchange", () => setTimeout(fit, 250));
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", fit);
  window.visualViewport.addEventListener("scroll", fit);
}
input.addEventListener("focus", () => setTimeout(fit, 300));

async function start() {
  user = await waitForUser();
  me = getSavedName(); myUid = currentUid();
  if (!user || !me || !myUid) return info("اول وارد حساب دومیتو شو.");
  $("back").addEventListener("click", e => {
    if (!current) return;
    e.preventDefault();
    if (history.state && history.state.fromList) history.back();
    else { history.replaceState(null, "", "./chat.html"); show(""); }
  });
  addEventListener("popstate", () => show(new URLSearchParams(location.search).get("user") || ""));
  document.addEventListener("visibilitychange", () => { const c = ready(); if (c) markSeen(c); });
  onValue(profileRef(me, "dmGifts"), s => { claimed = s.val() || {}; if (current) render(); }, () => {});
  listenFriends(me, items => {
    friends = items;
    const names = new Set(items.map(f => f.name));
    for (const [name, c] of chats) if (!names.has(name) && name !== current) { if (c.off) c.off(); chats.delete(name); }
    items.forEach(f => watch(f.name));
    if (!current) render();
  });
  show(current);
}

start().catch(e => { console.error("dm:", e); info(explain(e)); });
