// ابزارهای مشترک چت دوستان
const PUSH_URL = "https://domito-push.mhranzary40.workers.dev";

export const dmPath = (a, b) => "dms/" + [a, b].sort().join("/");

// نوتیفیکیشن روی گوشی دوست (حتی وقتی دومیتو بسته است). اگر نشد، خود پیام سر جایش هست.
export async function notifyFriend(user, to) {
  try {
    const idToken = await user.getIdToken();
    await fetch(PUSH_URL + "/dm/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken, to }) });
  } catch (e) { console.warn("dm notify:", e); }
}
