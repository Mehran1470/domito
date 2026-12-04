// ساخت عکس با هوش مصنوعی: تشخیص درخواست + نگه‌داری عکس‌ها روی خود گوشی (IndexedDB)

const NOUN = "(?:عکس|تصویر|نقاشی|لوگو|والپیپر|پوستر|آواتار|استیکر)";
const VERB = "(?:بساز(?:ید|ی|ش)?|می ?سازی|درست (?:کن(?:ید)?|می ?کنی)|بکش(?:ید|ی|ش)?|می ?کشی|طراحی (?:کن(?:ید)?|می ?کنی)|تولید (?:کن(?:ید)?|می ?کنی)|ایجاد (?:کن(?:ید)?|می ?کنی))";
const END = "(?=$|[\\s.!؟?،,:؛])";
const START = "(?:^|[\\s.!؟?،,:؛])";
const HAS_NOUN = new RegExp(START + NOUN);
const HAS_VERB = new RegExp(START + VERB + END);
const DRAW_ONLY = new RegExp(START + "نقاشی(?:ش)? (?:کن(?:ید)?|می ?کنی)" + END);
const NOT_IMAGE = /(چطور|چجوری|چه ?جوری|چگونه|کد |اسکریپت|برنامه ?ای|html|python|پایتون)/i;
const EN = /\b(generate|create|make|draw|paint|design)\b[^.?!]{0,60}\b(image|picture|photo|drawing|logo|wallpaper|poster|avatar)\b|^\s*(draw|paint)\s+(me\s+)?(a|an)\s+/i;

export function detectImageRequest(text){
  const t = String(text || "").replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/‌/g, " ").replace(/\s+/g, " ").trim();
  if(!t || t.length > 600 || NOT_IMAGE.test(t)) return false;
  if(EN.test(t)) return true;
  return DRAW_ONLY.test(t) || (HAS_NOUN.test(t) && HAS_VERB.test(t));
}

const KEEP = 40;
const memory = new Map();

function openDb(){
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("domito-ai-images", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("img");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

// شناسه‌ها با زمان شروع می‌شوند؛ قدیمی‌ترها پاک می‌شوند تا حافظه‌ی گوشی پر نشود.
export async function saveImage(dataUrl){
  const id = "g" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
  memory.set(id, dataUrl);
  try{
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("img", "readwrite");
      const store = tx.objectStore("img");
      store.put(dataUrl, id);
      const keys = store.getAllKeys();
      keys.onsuccess = () => keys.result.slice(0, Math.max(0, keys.result.length - KEEP)).forEach(k => store.delete(k));
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }catch(e){ console.warn("save image:", e); }
  return id;
}

export async function loadImage(id){
  if(memory.has(id)) return memory.get(id);
  try{
    const db = await openDb();
    return await new Promise(resolve => {
      const q = db.transaction("img").objectStore("img").get(id);
      q.onsuccess = () => resolve(q.result || null);
      q.onerror = () => resolve(null);
    });
  }catch(e){ return null; }
}

export async function deleteImage(id){
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("img", "readwrite");
    tx.objectStore("img").delete(id);
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  memory.delete(id);
}
