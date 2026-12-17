/* امکانات لپتاپ: میانبر کیبورد، جست‌وجوی بازی، تمام‌صفحه و نصب. روی گوشی (لمسی) فقط service worker ثبت می‌شود. */
(function () {
  if (window.__domitoPc) return;
  window.__domitoPc = true;
  const base = new URL("../", document.currentScript.src);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register(new URL("sw.js", base)).catch(() => {});
  if (!matchMedia("(pointer:fine)").matches) return;

  const path = location.pathname;
  const inGame = /\/games\//.test(path);
  const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const css = "font:700 13px Vazirmatn,Tahoma,sans-serif;color:#fff;border:1px solid rgba(255,255,255,.25);background:rgba(20,15,55,.75);cursor:pointer;box-shadow:none;";
  function button(text, style) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = text; b.style.cssText = css + style;
    document.body.appendChild(b);
    return b;
  }
  const toggleFull = () => {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    if (p) p.catch(() => {});
  };

  if (inGame && !/(minecraft|astra)\.html$/.test(path)) {
    // در cod و minecraft و skywing کلید F کار دیگری دارد (شلیک)
    const free = !/(cod|minecraft|skywing)\.html$/.test(path);
    const b = button(free ? "⛶ تمام‌صفحه (F)" : "⛶ تمام‌صفحه", "position:fixed;left:10px;bottom:10px;z-index:99998;width:auto;height:auto;padding:7px 12px;border-radius:12px;opacity:.6;");
    b.tabIndex = -1;
    b.addEventListener("click", (e) => { e.stopPropagation(); b.blur(); toggleFull(); });
    ["pointerdown", "mousedown"].forEach((ev) => b.addEventListener(ev, (e) => e.stopPropagation()));
    if (free) document.addEventListener("keydown", (e) => {
      if (e.code === "KeyF" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) toggleFull();
    });
  }
  if (inGame) return;

  // ---------- جست‌وجوی بازی در صفحهٔ اصلی ----------
  let search = null;
  const grid = document.getElementById("gameGrid");
  const chips = document.getElementById("catChips");
  if (grid && chips) {
    search = document.createElement("input");
    search.type = "text"; search.placeholder = "جست‌وجوی بازی…  ( / )"; search.setAttribute("aria-label", "جست‌وجوی بازی");
    search.style.cssText = "margin-top:20px;max-width:420px;";
    chips.before(search);
    const norm = (s) => String(s).replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/‌/g, " ").toLowerCase().trim();
    const filter = () => {
      const q = norm(search.value);
      grid.querySelectorAll(".pv-gcard").forEach((c) => { c.style.display = !q || norm(c.querySelector(".nm")?.textContent || "").includes(q) ? "" : "none"; });
    };
    search.addEventListener("input", filter);
    search.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const first = [...grid.querySelectorAll(".pv-gcard")].find((c) => c.style.display !== "none");
      if (first && search.value.trim()) first.click();
    });
    new MutationObserver(filter).observe(grid, { childList: true });
  }

  // ---------- میانبرها ----------
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      if (search && e.target === search) { search.value = ""; search.dispatchEvent(new Event("input")); search.blur(); return; }
      const close = [...document.querySelectorAll("#closeJoinRoom,#closeInviteBtn,#giftClose,.room-close")].find((x) => x.offsetParent || x.getClientRects().length);
      if (close) close.click();
      return;
    }
    if (typing(e.target)) return;
    if ((e.key === "/" || e.code === "Slash") && search && search.getClientRects().length) { e.preventDefault(); search.focus(); return; }
    const m = /^(Digit|Numpad)([1-5])$/.exec(e.code);
    const nav = document.getElementById("dnNav");
    if (m && nav && nav.getClientRects().length) nav.querySelectorAll("a")[m[2] - 1]?.click();
  });
  document.querySelectorAll("#dnNav a").forEach((a, i) => { a.title = a.getAttribute("aria-label") + " (کلید " + (i + 1) + ")"; });

  // ---------- نصب روی ویندوز ----------
  if (/(\/|index\.html)$/.test(path)) {
    let install = null;
    addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      if (install) install.remove();
      install = button("⬇ نصب دومیتو روی لپتاپ", "position:fixed;left:18px;bottom:18px;z-index:9001;width:auto;height:auto;padding:11px 16px;border-radius:16px;");
      install.addEventListener("click", async () => { install.remove(); await e.prompt(); });
    });
    addEventListener("appinstalled", () => install && install.remove());
  }
})();
