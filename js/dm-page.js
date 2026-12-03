// صفحهٔ گفتگوی دونفرهٔ دوستان. پیام‌ها در Firebase: dms/{uid کوچک‌تر}/{uid بزرگ‌تر}
import { db, ref, onValue, set, get, push, update, waitForUser, getSavedName, currentUid, profileRef, getFriendStatus } from "./app.js";
import { dmPath, notifyFriend } from "./dm.js";

const $ = id => document.getElementById(id);
const list = $("list"), input = $("text"), send = $("send");
const friend = new URLSearchParams(location.search).get("user") || "";

function info(text) {
  const d = document.createElement("div");
  d.id = "info"; d.textContent = text;
  list.replaceChildren(d);
}
const explain = e => /permission/i.test(String(e && (e.code || e.message)))
  ? "دسترسی داده نشد. قوانین چت (dms و dmInbox) باید در Firebase اضافه شده باشند."
  : "اتصال برقرار نشد؛ اینترنت را بررسی کن.";

async function start() {
  const user = await waitForUser();
  const me = getSavedName(), myUid = currentUid();
  if (!user || !me || !myUid) return info("اول وارد حساب دومیتو شو.");
  if (!friend || friend === me) return info("دوستی برای گفتگو انتخاب نشده.");
  $("title").textContent = "💬 " + friend;
  $("title").href = $("back").href = "./profile.html?user=" + encodeURIComponent(friend);

  if (!(await getFriendStatus(me, friend)).isFriend) return info("فقط با دوستانت می‌تونی چت کنی. اول درخواست دوستی بده.");
  const uid = (await get(profileRef(friend, "ownerUid"))).val();
  if (!uid) return info("حساب این دوست برای چت آماده نیست؛ باید یک بار وارد دومیتو شود.");

  const base = dmPath(myUid, uid);
  let msgs = [], seenByFriend = 0;

  function render() {
    if (!msgs.length) return info("هنوز پیامی نیست؛ اولین پیام رو تو بفرست 👋");
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 140 || !!$("info");
    list.replaceChildren(...msgs.map(m => {
      const mine = m.from === myUid;
      const box = document.createElement("div");
      box.className = "m " + (mine ? "me" : "him");
      box.textContent = m.text;
      const t = document.createElement("small");
      t.textContent = new Date(m.at).toLocaleString("fa-IR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) +
        (mine ? (seenByFriend >= m.at ? " ✓✓" : " ✓") : "");
      box.appendChild(t);
      return box;
    }));
    if (near) list.scrollTop = list.scrollHeight;
  }

  // وقتی گفتگو جلوی چشم است، پیام‌های دوست «دیده‌شده» می‌شوند
  let marked = 0;
  function markSeen() {
    const last = [...msgs].reverse().find(m => m.from === uid);
    if (document.hidden || !last || last.at <= marked) return;
    marked = last.at;
    set(ref(db, `${base}/seen/${myUid}`), last.at).catch(() => {});
    get(ref(db, `dmInbox/${myUid}/${uid}`))
      .then(s => { if (s.exists()) return update(s.ref, { unread: false }); })
      .catch(() => {});
  }
  document.addEventListener("visibilitychange", markSeen);

  onValue(ref(db, base + "/messages"), snap => {
    msgs = Object.values(snap.val() || {}).filter(m => m && m.text).sort((a, b) => a.at - b.at).slice(-150);
    input.disabled = send.disabled = false;
    render(); markSeen();
  }, e => info(explain(e)));
  onValue(ref(db, `${base}/seen/${uid}`), snap => { seenByFriend = Number(snap.val()) || 0; if (msgs.length) render(); }, () => {});

  let sending = false;
  $("form").addEventListener("submit", async e => {
    e.preventDefault();
    const text = input.value.trim().slice(0, 500);
    if (!text || sending) return;
    sending = true; input.value = ""; input.focus();
    try {
      const at = Date.now();
      await push(ref(db, base + "/messages"), { from: myUid, text, at });
      list.scrollTop = list.scrollHeight;
      await set(ref(db, `dmInbox/${uid}/${myUid}`), { name: me, text: text.slice(0, 160), at, unread: true });
      notifyFriend(user, friend);
    } catch (err) {
      console.error("dm send:", err);
      input.value = text;
      alert(explain(err));
    }
    sending = false;
  });
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && window.innerWidth > 700) { e.preventDefault(); $("form").requestSubmit(); }
  });
}

start().catch(e => { console.error("dm:", e); info(explain(e)); });
