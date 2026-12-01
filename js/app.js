import {
  initializeApp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

import {
  getDatabase,
  ref,
  set,
  get,
  push,
  onValue,
  remove,
  update,
  serverTimestamp,
  runTransaction,
  onDisconnect
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import {
  firebaseConfig
} from "./firebase-config.js";

import {
  SHOP_ITEMS,
  SHOP_CATEGORIES,
  MAX_ITEM_PRICE,
  SHOP_VERSION,
  ITEM_BY_ID,
  RARITY_LABELS,
  itemsOf,
  readShop,
  migrateProfile,
  applyPurchase,
  applyEquip,
  applyUnequip,
  applyFavorite
} from "./shop-core.js";

import {
  readAccess,
  assistantGate,
  buildAccessPatch,
  buildResetPatch,
  cleanTargetName,
  MAX_DAILY_LIMIT
} from "./access-control.js";


// ============================================================
// Firebase
// ============================================================

const app =
  initializeApp(firebaseConfig);

const auth =
  getAuth(app);

export const db =
  getDatabase(app);

export {
  ref,
  set,
  get,
  onValue,
  remove,
  update,
  serverTimestamp,
  runTransaction,
  onDisconnect,
  push
};


// ============================================================
// احراز هویت
// ============================================================

function usernameToEmail(username) {

  return `${String(username || "")
    .trim()
    .toLowerCase()}@domito.local`;

}

export function getSavedName() {

  return (
    localStorage.getItem(
      "domito_name"
    ) || ""
  );

}

export function saveName(name) {

  localStorage.setItem(
    "domito_name",
    String(name || "").trim()
  );

}


// ============================================================
// پروفایل
// ============================================================

function blankProfile() {

  return {

    wins: 0,

    losses: 0,

    gamesPlayed: 0,

    byGame: {},

    coins: 0,

    purchased: [],

    equippedTheme: "default",

    claimedMissions: [],

    friends: {},

    friendRequests: {},

    lastLogin: 0

  };

}


export function profileRef(
  name,
  path = ""
) {

  const safe =
    encodeURIComponent(
      String(name || "")
    );

  return ref(
    db,
    `profiles/${safe}${path ? "/" + path : ""}`
  );

}


async function ensureProfile(
  username
) {

  const pRef =
    profileRef(username);

  const snap =
    await get(pRef);

  if (!snap.exists()) {

    await set(
      pRef,
      blankProfile()
    );

  }

}


// ============================================================
// لینک مالک
// ============================================================

export async function ensureOwnerLinks(
  username,
  uid
) {

  const ownerRef =
    ref(
      db,
      `profiles/${encodeURIComponent(username)}/ownerUid`
    );

  const snap =
    await get(ownerRef);

  if (!snap.exists()) {

    await set(
      ownerRef,
      uid
    );

  }

  // قانون دیتابیس اجازهٔ بازنویسی uidToName را نمی‌دهد؛ فقط اگر نبود می‌نویسیم
  try {
    const nameSnap = await get(ref(db, `uidToName/${uid}`));
    if (!nameSnap.exists()) {
      await set(ref(db, `uidToName/${uid}`), username);
    }
  } catch (e) {
    console.warn("uidToName:", e);
  }

  await ensureProfile(
    username
  );

}


// ============================================================
// آخرین ورود
// ============================================================

async function updateLastLogin(
  username
) {

  username =
    String(
      username || ""
    ).trim();

  if (!username) {
    return false;
  }

  try {

    const now =
      Date.now();

    await update(
      profileRef(username),
      {
        lastLogin: now
      }
    );

    return true;

  } catch (e) {

    console.error(
      "LAST LOGIN ERROR:",
      e
    );

    return false;

  }

}


// ============================================================
// Presence
// ============================================================

let presenceConnectionRef =
  null;

let presenceConnectionName =
  "";

let presenceConnectedUnsubscribe =
  null;


function presenceRootRef(
  name
) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/presence`
  );

}


function presenceConnectionsRef(
  name
) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/presence/connections`
  );

}


async function cleanupPresenceConnection() {

  if (
    presenceConnectedUnsubscribe
  ) {

    try {

      presenceConnectedUnsubscribe();

    } catch {}

    presenceConnectedUnsubscribe =
      null;

  }

  if (
    presenceConnectionRef
  ) {

    try {

      await remove(
        presenceConnectionRef
      );

    } catch (e) {

      console.warn(
        "Presence cleanup error:",
        e
      );

    }

    presenceConnectionRef =
      null;

    presenceConnectionName =
      "";

  }

}


export async function setPresence(
  name,
  online
) {

  name =
    String(
      name || ""
    ).trim();

  if (!name) {
    return;
  }

  const pRef =
    presenceRootRef(name);


  if (!online) {

    await cleanupPresenceConnection();

    try {

      await update(
        pRef,
        {
          online: false,
          lastSeen:
            serverTimestamp()
        }
      );

    } catch (e) {

      console.error(
        "OFFLINE ERROR:",
        e
      );

    }

    return;

  }


  if (
    presenceConnectionRef &&
    presenceConnectionName === name
  ) {

    return;

  }


  await cleanupPresenceConnection();


  const connectedRef =
    ref(
      db,
      ".info/connected"
    );

  let started =
    false;


  const startConnection =
    async connected => {

      if (!connected) {
        return;
      }

      if (started) {
        return;
      }

      started = true;

      try {

        const connection =
          push(
            presenceConnectionsRef(
              name
            )
          );

        presenceConnectionRef =
          connection;

        presenceConnectionName =
          name;


        await onDisconnect(
          connection
        ).remove();


        await onDisconnect(
          pRef
        ).update({

          online: false,

          lastSeen:
            serverTimestamp()

        });


        await set(
          connection,
          {

            online: true,

            connectedAt:
              serverTimestamp()

          }
        );


        await update(
          pRef,
          {

            online: true,

            lastSeen:
              serverTimestamp()

          }
        );

      } catch (e) {

        console.error(
          "PRESENCE ERROR:",
          e
        );

        started = false;

      }

    };


  presenceConnectedUnsubscribe =
    onValue(
      connectedRef,
      async snap => {

        await startConnection(
          snap.val() === true
        );

      }
    );

}


// ============================================================
// ثبت نام
// ============================================================

export async function registerUser(
  username,
  password
) {

  username =
    String(
      username || ""
    ).trim();

  if (
    !username ||
    !password
  ) {

    throw new Error(
      "invalid-credentials"
    );

  }

  // فقط حرف، عدد، فاصله، _ و - ؛ بدون نویسه‌های HTML و کنترلی
  if (!/^[\p{L}\p{N}_\- ]{2,20}$/u.test(username)) {

    throw new Error(
      "invalid-username"
    );

  }


  const cred =
    await createUserWithEmailAndPassword(
      auth,
      usernameToEmail(username),
      password
    );


  saveName(username);


  await ensureOwnerLinks(
    username,
    cred.user.uid
  );


  await updateLastLogin(
    username
  );


  await setPresence(
    username,
    true
  );


  return cred.user;

}


// ============================================================
// ورود
// ============================================================

export async function loginUser(
  username,
  password
) {

  username =
    String(
      username || ""
    ).trim();

  if (
    !username ||
    !password
  ) {

    throw new Error(
      "invalid-credentials"
    );

  }


  const cred =
    await signInWithEmailAndPassword(
      auth,
      usernameToEmail(username),
      password
    );


  saveName(username);


  await ensureOwnerLinks(
    username,
    cred.user.uid
  );


  await updateLastLogin(
    username
  );


  await setPresence(
    username,
    true
  );


  return cred.user;

}


// ============================================================
// تغییر رمز عبور
// ============================================================

export async function changePassword(newPassword) {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error("not-logged-in");
  if (String(newPassword || "").length < 6) throw new Error("weak-password");
  await updatePassword(user, newPassword);
}


// ============================================================
// خروج
// ============================================================

export async function logoutUser() {

  const name =
    getSavedName();


  if (name) {

    try {

      await setPresence(
        name,
        false
      );

    } catch (e) {

      console.warn(
        "Presence logout error:",
        e
      );

    }

  }


  localStorage.removeItem(
    "domito_name"
  );

  localStorage.removeItem(
    "domito_room"
  );


  await signOut(auth);

}


// ============================================================
// Auto Login
// ============================================================

export function waitForUser() {

  return new Promise(
    resolve => {

      let finished =
        false;


      const unsubscribe =
        onAuthStateChanged(
          auth,
          async user => {

            if (finished) {
              return;
            }

            finished = true;


            try {

              unsubscribe();

            } catch {}


            if (!user) {

              resolve(null);

              return;

            }


            let username =
              getSavedName();


            if (!username) {

              try {

                const snap =
                  await get(
                    ref(
                      db,
                      `uidToName/${user.uid}`
                    )
                  );


                if (
                  snap.exists()
                ) {

                  username =
                    String(
                      snap.val() || ""
                    ).trim();


                  if (username) {
                    saveName(username);
                  }

                }

              } catch (e) {

                console.warn(
                  "USERNAME LOOKUP ERROR:",
                  e
                );

              }

            }


            resolve(user);


            if (username) {

              Promise.resolve()
                .then(
                  async () => {

                    try {

                      await ensureOwnerLinks(
                        username,
                        user.uid
                      );

                    } catch (e) {

                      console.warn(
                        "OWNER LINK ERROR:",
                        e
                      );

                    }


                    try {

                      await setPresence(
                        username,
                        true
                      );

                    } catch (e) {

                      console.warn(
                        "PRESENCE SYNC ERROR:",
                        e
                      );

                    }

                  }
                );

            }

          }
        );

    }
  );

}


export function currentUid() {

  return auth.currentUser
    ? auth.currentUser.uid
    : null;

}


// ============================================================
// اتاق‌ها
// ============================================================

function randomRoomCode() {

  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  let code = "";

  for (
    let i = 0;
    i < 5;
    i++
  ) {

    code +=
      chars[
        Math.floor(
          Math.random() *
          chars.length
        )
      ];

  }

  return code;

}


export function getSavedRoom() {

  return (
    localStorage.getItem(
      "domito_room"
    ) || ""
  );

}


export function saveRoom(
  code
) {

  localStorage.setItem(
    "domito_room",
    String(code || "")
      .trim()
      .toUpperCase()
  );

}


export function clearRoom() {

  localStorage.removeItem(
    "domito_room"
  );

}


export function roomRef(
  code,
  path = ""
) {

  code =
    String(
      code || ""
    )
      .trim()
      .toUpperCase();


  return ref(
    db,
    `rooms/${code}${path ? "/" + path : ""}`
  );

}


// ============================================================
// ساخت اتاق
// ============================================================

export async function createRoom() {

  const uid =
    currentUid();

  const name =
    getSavedName();


  if (
    !uid ||
    !name
  ) {

    throw new Error(
      "not-authenticated"
    );

  }


  let code =
    null;


  for (
    let i = 0;
    i < 10;
    i++
  ) {

    const candidate =
      randomRoomCode();


    const snap =
      await get(
        roomRef(
          candidate,
          "meta"
        )
      );


    if (!snap.exists()) {

      code =
        candidate;

      break;

    }

  }


  if (!code) {

    throw new Error(
      "room-code-generation-failed"
    );

  }


  await set(
    roomRef(
      code,
      "meta"
    ),
    {

      createdAt:
        serverTimestamp(),

      ownerUid:
        uid,

      ownerName:
        name

    }
  );


  saveRoom(code);
  trackRoom(code);


  return code;

}


// ============================================================
// رای‌گیری سرتاسری
// هر ۶۰ ثانیه یک «دور» است و هر دور یک اتاق معمولی با کد GL… دارد.
// همه با ساعت سرور هم‌زمان می‌شوند؛ آخر دور بازی برنده برای همه اجرا می‌شود.
// ============================================================

export const GLOBAL_SLOT_MS = 60000;
export const GLOBAL_MIN_PLAYERS = 2;

let _clockOffset = 0;
let _clockReady = false;
let _clockWaiters = [];

onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
  _clockOffset = Number(snap.val()) || 0;
  _clockReady = true;
  _clockWaiters.forEach((f) => f());
  _clockWaiters = [];
});

export function whenClockReady() {
  if (_clockReady) return Promise.resolve();
  return new Promise((resolve) => {
    _clockWaiters.push(resolve);
    setTimeout(resolve, 4000);
  });
}

export function serverNow() {
  return Date.now() + _clockOffset;
}

export function isGlobalRoom(code) {
  return /^GL[0-9A-Z]{5,}$/.test(String(code || "").trim().toUpperCase());
}

function slotInfo(slot) {
  return {
    slot,
    code: "GL" + slot.toString(36).toUpperCase(),
    startsAt: slot * GLOBAL_SLOT_MS,
    endsAt: (slot + 1) * GLOBAL_SLOT_MS
  };
}

export function globalSlotInfo(now = serverNow()) {
  return slotInfo(Math.floor(now / GLOBAL_SLOT_MS));
}

export function globalSlotFromCode(code) {
  return slotInfo(parseInt(String(code).trim().slice(2), 36));
}

export async function ensureGlobalRoom(code) {
  const snap = await get(roomRef(code, "meta"));
  if (snap.exists()) return;

  try {
    await set(roomRef(code, "meta"), {
      createdAt: serverTimestamp(),
      ownerUid: currentUid(),
      ownerName: getSavedName()
    });
  } catch (error) {
    // شاید همزمان کس دیگری ساخته باشد
    const again = await get(roomRef(code, "meta"));
    if (!again.exists()) throw error;
  }
}

// وارد دور فعلی (یا دور بعد، اگر کمتر از ۶ ثانیه مانده) می‌شود و کدش را ذخیره می‌کند.
export async function enterGlobalRoom() {
  await whenClockReady();

  let info = globalSlotInfo();
  if (info.endsAt - serverNow() < 6000) {
    info = globalSlotInfo(info.endsAt + 1);
  }

  const current = getSavedRoom();
  if (current && !isGlobalRoom(current)) {
    localStorage.setItem("domito_room_private", current);
  }

  await ensureGlobalRoom(info.code);
  saveRoom(info.code);
  trackRoom(info.code);
  return info.code;
}

// بعد از خروج از رای‌گیری سرتاسری، اتاق شخصی قبلی (اگر بود) برمی‌گردد.
export function leaveGlobalRoomState() {
  const priv = localStorage.getItem("domito_room_private");
  localStorage.removeItem("domito_room_private");
  if (priv) saveRoom(priv);
  else clearRoom();
}


// ============================================================
// چه کسی الان چه بازی‌ای می‌کند (برای کارت بزرگ صفحه اصلی)
// مسیر: playing/{gameId}/{uid}
// ============================================================

export async function markPlaying(gameId) {
  const uid = currentUid();
  if (!uid || !gameId) return;

  const r = ref(db, `playing/${gameId}/${uid}`);

  try {
    await set(r, { name: getSavedName(), at: serverTimestamp() });
    await onDisconnect(r).remove();
  } catch (error) {
    console.warn("playing presence failed:", error);
    return;
  }

  window.addEventListener("pagehide", () => { remove(r).catch(() => {}); });
}

export function listenPlayingCounts(callback) {
  return onValue(
    ref(db, "playing"),
    (snap) => {
      const counts = {};
      const val = snap.val() || {};
      Object.keys(val).forEach((gameId) => {
        const n = Object.keys(val[gameId] || {}).length;
        if (n > 0) counts[gameId] = n;
      });
      callback(counts);
    },
    () => callback({})
  );
}


// ============================================================
// اطلاعات اتاق
// ============================================================

export async function getRoomMeta(
  code = getSavedRoom()
) {

  if (!code) {
    return null;
  }


  const snap =
    await get(
      roomRef(
        code,
        "meta"
      )
    );


  return snap.exists()
    ? snap.val()
    : null;

}


export async function isRoomOwner(
  code = getSavedRoom()
) {

  const uid =
    currentUid();


  if (
    !uid ||
    !code
  ) {
    return false;
  }


  const meta =
    await getRoomMeta(code);


  return !!(
    meta &&
    meta.ownerUid === uid
  );

}


// ============================================================
// ورود به اتاق
// ============================================================

export async function joinRoomByCode(
  rawCode
) {

  const code =
    String(
      rawCode || ""
    )
      .trim()
      .toUpperCase();


  if (!code) {

    return {
      ok: false,
      reason: "invalid-code"
    };

  }


  const metaSnap =
    await get(
      roomRef(
        code,
        "meta"
      )
    );


  if (!metaSnap.exists()) {

    return {
      ok: false,
      reason: "not-found"
    };

  }


  const uid =
    currentUid();


  if (uid) {

    const kickedSnap =
      await get(
        roomRef(
          code,
          `kicked/${uid}`
        )
      );


    if (kickedSnap.exists()) {

      return {
        ok: false,
        reason: "kicked"
      };

    }

  }


  saveRoom(code);
  trackRoom(code);


  return {
    ok: true,
    code
  };

}


// ============================================================
// Kick
// ============================================================

export async function checkKicked(
  code = getSavedRoom(),
  uid = currentUid()
) {

  if (
    !code ||
    !uid
  ) {
    return false;
  }


  const snap =
    await get(
      roomRef(
        code,
        `kicked/${uid}`
      )
    );


  return snap.exists();

}


export function listenKickStatus(
  code = getSavedRoom(),
  callback
) {

  const uid =
    currentUid();


  if (
    !code ||
    !uid ||
    typeof callback !== "function"
  ) {

    return () => {};

  }


  return onValue(
    roomRef(
      code,
      `kicked/${uid}`
    ),
    snap => {

      callback(
        snap.exists()
          ? snap.val()
          : null
      );

    }
  );

}


export async function kickMember(
  targetUid
) {

  const code =
    getSavedRoom();

  const uid =
    currentUid();


  targetUid =
    String(
      targetUid || ""
    ).trim();


  if (!code) {
    throw new Error("no-room");
  }

  if (!uid) {
    throw new Error("not-authenticated");
  }

  if (!targetUid) {
    throw new Error("invalid-target");
  }

  if (targetUid === uid) {
    throw new Error("cannot-kick-self");
  }


  const meta =
    await getRoomMeta(code);


  if (!meta) {
    throw new Error("room-not-found");
  }


  if (meta.ownerUid !== uid) {
    throw new Error("not-room-owner");
  }


  const targetSnap =
    await get(
      roomRef(
        code,
        `players/${targetUid}`
      )
    );


  if (!targetSnap.exists()) {
    throw new Error("player-not-found");
  }


  await set(
    roomRef(
      code,
      `kicked/${targetUid}`
    ),
    {

      by: uid,

      byName:
        meta.ownerName ||
        getSavedName(),

      at:
        serverTimestamp()

    }
  );


  await remove(
    roomRef(
      code,
      `players/${targetUid}`
    )
  );


  await remove(
    roomRef(
      code,
      `votes/${targetUid}`
    )
  );


  await remove(
    roomRef(
      code,
      `results/${targetUid}`
    )
  );


  return {
    ok: true,
    uid: targetUid
  };

}


// ============================================================
// Lobby
// ============================================================

export async function joinLobby(
  name
) {

  const code =
    getSavedRoom();

  const uid =
    currentUid();


  name =
    String(
      name || getSavedName()
    ).trim();


  if (!code) {
    throw new Error("no-room");
  }

  if (!uid) {
    throw new Error("not-authenticated");
  }

  if (!name) {
    throw new Error("invalid-name");
  }


  if (
    await checkKicked(
      code,
      uid
    )
  ) {

    throw new Error("kicked");

  }


  const meta =
    await getRoomMeta(code);


  if (!meta) {
    throw new Error("room-not-found");
  }


  await set(
    roomRef(
      code,
      `players/${uid}`
    ),
    {

      name,

      joinedAt:
        serverTimestamp()

    }
  );


  await onDisconnect(
    roomRef(
      code,
      `players/${uid}`
    )
  ).remove();


  await onDisconnect(
    roomRef(
      code,
      `votes/${uid}`
    )
  ).remove();


  await onDisconnect(
    roomRef(
      code,
      `results/${uid}`
    )
  ).remove();


  return uid;

}


export async function leaveLobby() {

  const code =
    getSavedRoom();

  const uid =
    currentUid();


  if (
    !code ||
    !uid
  ) {
    return;
  }


  await remove(
    roomRef(
      code,
      `players/${uid}`
    )
  );


  await remove(
    roomRef(
      code,
      `votes/${uid}`
    )
  );


  await remove(
    roomRef(
      code,
      `results/${uid}`
    )
  );

  await deleteRoomIfEmpty(code);

}


// ============================================================
// بازی‌ها
// ============================================================

export const GAMES = [

{
  id:"minecraft",
 name:"ماینکرافت",
 desc:"با دوستات توی یه دنیای مشترک بساز و زنده بمون",
 icon:"⛏️",
 soloThreshold:1 
},
  
  {
    id: "quiz",
    name: "کاشی‌پران",
    desc: "روی کاشی‌ها بپر و تا جایی که می‌تونی جلو برو",
    icon: "⚾️",
    soloThreshold: 30
  },

  {
    id: "reaction",
    name: "اجر شکن",
    desc: "اجر مرحله رو بشکن و برنده شو",
    icon: "🧱",
    soloThreshold: 500
  },

  {
    id: "memory",
    name: "بازی حافظه",
    desc: "دنباله رنگ‌ها رو حفظ کن و تکرار کن",
    icon: "🧠",
    soloThreshold: 3
  },

  {
    id: "math",
    name: "پرش از سکو",
    desc: "بپر برو بالا و برنده شو",
    icon: "⬆️",
    soloThreshold: 40
  },

  {
    id: "scramble",
    name: "ریتم کاشی",
    desc: "با هر پرش، یه نت!",
    icon: "🏐",
    soloThreshold: 30
  },

    {
    id: "thousandfold",
    name: "هزارگونه",
    desc: "کمبو بساز، اسلایم‌ها رو به هوا بفرست و باس تنها رو بشکن",
    icon: "⚔️",
    soloThreshold: 2000
    },

  {
    id: "snake",
    name: "بازی مار",
    desc: "غذا بخور، بزرگ شو، به خودت نخور",
    icon: "🐍",
    soloThreshold: 8
  },

  {
    id: "astra",
    name: "دومیتو استرا",
    desc: "تسخیر تایل‌های فضایی، کمبو بگیر، ربات رو شکست بده",
    icon: "🚀",
    soloThreshold: 1
  },

  {
    id: "cod",
    name: "خط مقدم",
    desc: "سازنده نقشه رو انتخاب می‌کنه؛ یا با هم ربات‌ها رو بکشید یا دوئل و تیمی بجنگید",
    icon: "🎯",
    soloThreshold: 1
  },

  {
    id: "racing",
    name: "اپکس اُوردرایو",
    desc: "ماشین‌سواری سه‌بعدی با ۶ ابرخودرو؛ نفر اول شو و ۱۵ سکه بگیر",
    icon: "🏎️",
    soloThreshold: 1
  },

  {
    id: "skywing",
    name: "آسمان بال",
    desc: "نبرد هوایی با موشک؛ تک‌نفره با پهپادها یا دونفره در اتاق. مراقب آب و موتورت باش",
    icon: "✈️",
    soloThreshold: 1
  },

  {
    id: "lightpuzzle",
    name: "پازل نوری",
    desc: "آینه، لنز و منشور را بچین و نور را به هدف‌ها برسان",
    icon: "💡",
    soloThreshold: 1
  }

];


export function soloWon(
  gameId,
  score
) {

  const game =
    GAMES.find(
      x => x.id === gameId
    );


  return game
    ? score >= game.soloThreshold
    : false;

}


// ============================================================
// پروفایل عمومی
// ============================================================

export async function getPublicProfile(
  name
) {

  const snap =
    await get(
      profileRef(name)
    );


  if (!snap.exists()) {
    return null;
  }


  return snap.val();

}


export function listenProfile(
  name,
  callback
) {

  return onValue(
    profileRef(name),
    snap => {

      callback(
        snap.val()
      );

    }
  );

}


// ============================================================
// حریم دستیار
// profiles/{name}/assistantPrivacy = { share: true/false, coins: true/false }
//   share: دستیار اسم، ظاهر، برد و باخت و آخرین حضور من را فقط به دوستانم بگوید.
//   coins: دستیار موجودی سکه‌ی مرا هم (فقط به دوستانم) بگوید.
// پیش‌فرض هر دو خاموش است. این فقط تنظیم رفتار دستیار است، نه قفل دیتابیس.
// ============================================================

export function readAssistantPrivacy(profile) {

  const raw =
    profile &&
    profile.assistantPrivacy &&
    typeof profile.assistantPrivacy === "object"
      ? profile.assistantPrivacy
      : {};

  return {
    share: raw.share === true,
    coins: raw.coins === true
  };

}


export async function getAssistantPrivacy(
  name = getSavedName()
) {

  if (!name) {
    return readAssistantPrivacy(null);
  }

  const snap =
    await get(
      profileRef(name, "assistantPrivacy")
    );

  return readAssistantPrivacy({
    assistantPrivacy: snap.val()
  });

}


// فقط صاحب حساب برای خودش می‌نویسد؛ فقط کلیدهای share و coins پذیرفته می‌شوند.
export async function setAssistantPrivacy(
  patch
) {

  const name = getSavedName();

  if (!currentUid() || !name) {

    const error =
      new Error(
        "برای تغییر این تنظیم باید وارد حساب دومیتو شوی."
      );

    error.code = "not-authenticated";

    throw error;

  }

  const next = {};

  if (patch && typeof patch.share === "boolean") {
    next.share = patch.share;
  }

  if (patch && typeof patch.coins === "boolean") {
    next.coins = patch.coins;
  }

  if (Object.keys(next).length) {

    await update(
      profileRef(name, "assistantPrivacy"),
      next
    );

  }

  return getAssistantPrivacy(name);

}


// اسم دوستان خود کاربر (برای پیدا کردن اسم دوست داخل پیام به دستیار)
export async function getFriendNames(
  myName = getSavedName()
) {

  if (!myName) {
    return [];
  }

  const snap =
    await get(
      profileRef(myName, "friends")
    );

  const val = snap.val();

  if (!val || typeof val !== "object") {
    return [];
  }

  return Object.keys(val).filter(
    key => val[key]
  );

}


// ============================================================
// نتیجه بازی
// ============================================================

export async function submitResult(
  gameId,
  uid,
  name,
  score
) {

  const code =
    getSavedRoom();


  if (!code) {
    throw new Error("no-room");
  }


  if (!uid) {
    throw new Error("not-authenticated");
  }


  await set(
    roomRef(
      code,
      `results/${uid}`
    ),
    {

      name,
      score,
      gameId

    }
  );

}


export async function resetSessionForNextRound() {

  const code =
    getSavedRoom();


  if (!code) {
    return;
  }


  await set(
    roomRef(
      code,
      "currentGame"
    ),
    null
  );


  await set(
    roomRef(
      code,
      "votes"
    ),
    null
  );


  await set(
    roomRef(
      code,
      "results"
    ),
    null
  );

}


// ============================================================
// تراکنش‌ها
// ============================================================

export async function logTransaction(
  name,
  {
    type,
    amount,
    note
  }
) {

  await push(
    ref(
      db,
      `profiles/${encodeURIComponent(name)}/transactions`
    ),
    {

      type,

      amount:
        Number(amount || 0),

      note:
        String(note || ""),

      at:
        Date.now()

    }
  );

}


export async function getTransactions(
  name,
  limitN = 20
) {

  const snap =
    await get(
      ref(
        db,
        `profiles/${encodeURIComponent(name)}/transactions`
      )
    );


  const val =
    snap.val() || {};


  const list =
    Object.values(val)
      .sort(
        (a, b) =>
          (b.at || 0) -
          (a.at || 0)
      );


  return list.slice(
    0,
    limitN
  );

}


// ============================================================
// پاداش بازی
// ============================================================

const COIN_WIN =
  15;

const COIN_PLAY =
  5;

// بازی‌هایی که پاداش سکه‌شان ثابت است (چه برد چه باخت): «پرش از سکو» (math)
const FIXED_COIN_GAMES = { math: 5 };

function coinRewardFor(gameId, won) {
  if (Object.prototype.hasOwnProperty.call(FIXED_COIN_GAMES, gameId)) {
    return FIXED_COIN_GAMES[gameId];
  }
  return won ? COIN_WIN : COIN_PLAY;
}


export async function recordRoundResult(
  name,
  gameId,
  { won, coins }
) {

  const rewardCoins =
    Number.isFinite(Number(coins)) && coins !== undefined && coins !== null
      ? Math.max(0, Math.min(15, Math.floor(Number(coins))))
      : coinRewardFor(gameId, won);

  await runTransaction(
    profileRef(name),
    curr => {

      curr =
        curr ||
        blankProfile();


      curr.wins =
        curr.wins || 0;

      curr.losses =
        curr.losses || 0;

      curr.gamesPlayed =
        curr.gamesPlayed || 0;

      curr.byGame =
        curr.byGame || {};

      curr.purchased =
        curr.purchased || [];

      curr.equippedTheme =
        curr.equippedTheme ||
        "default";

      curr.claimedMissions =
        curr.claimedMissions || [];

      curr.friends =
        curr.friends || {};

      curr.friendRequests =
        curr.friendRequests || {};

      curr.coins =
        Number(curr.coins || 0);

      curr.lastLogin =
        curr.lastLogin || 0;


      curr.gamesPlayed++;


      if (won) {

        curr.wins++;

      } else {

        curr.losses++;

      }

      curr.coins +=
        rewardCoins;


      const game =
        curr.byGame[gameId] || {

          wins: 0,

          plays: 0

        };


      game.plays++;


      if (won) {
        game.wins++;
      }


      curr.byGame[gameId] =
        game;


      return curr;

    }
  );


  await logTransaction(
    name,
    {

      type:
        won
          ? "win"
          : "play",

      amount:
        rewardCoins,

      note:
        won
          ? "برد در بازی"
          : "شرکت در بازی"

    }
  );


  // پاداش دستیار: برد در بازی تک‌نفره = +۱ سؤال
  if (won) {

    try {

      await maybeAwardSoloBonus(
        gameId
      );

    } catch (err) {

      console.warn(
        "AI bonus:",
        err
      );

    }

  }

}


// ============================================================
// فروشگاه
// کاتالوگ و منطق خالص در shop-core.js است؛ اینجا فقط تراکنش‌های Firebase.
// ============================================================

export {
  SHOP_ITEMS,
  SHOP_CATEGORIES,
  MAX_ITEM_PRICE,
  ITEM_BY_ID,
  RARITY_LABELS,
  itemsOf,
  readShop
};


async function shopTransaction(
  name,
  operation
) {

  let result = {
    ok: false,
    reason: "unknown"
  };


  await runTransaction(
    profileRef(name),
    curr => {

      const outcome =
        operation(
          curr || blankProfile()
        );

      result =
        outcome.result;

      return outcome.profile;

    }
  );


  return result;

}


// ---------- مهاجرت داده‌های قدیمی (یک‌بار، بی‌خطر) ----------

export async function migrateShop(
  name
) {

  await runTransaction(
    profileRef(name),
    curr => {

      if (!curr) {
        return curr;
      }

      const before =
        curr.shop &&
        curr.shop.version;

      if (before === SHOP_VERSION) {
        return curr;
      }

      return migrateProfile(curr);

    }
  );

}


// ---------- خرید ----------

export async function buyItem(
  name,
  itemId
) {

  if (name === getSavedName()) {
    try {
      await assertAllowed("buy");
    } catch (e) {
      return { ok: false, reason: "no-access" };
    }
  }

  const result =
    await shopTransaction(
      name,
      curr =>
        applyPurchase(
          curr,
          itemId
        )
    );


  if (result.ok) {

    const item =
      ITEM_BY_ID[itemId];

    try {

      await logTransaction(
        name,
        {
          type:
            "purchase",

          amount:
            -item.price,

          note:
            `خرید ${item.name}`
        }
      );

    } catch (err) {

      // خرید انجام شده؛ ثبت تاریخچه نباید آن را خراب کند.
      console.warn(
        "ثبت تراکنش خرید ناموفق بود:",
        err
      );

    }

  }


  return result;

}


// ---------- فعال‌سازی / غیرفعال‌سازی ----------

export function equipItem(
  name,
  itemId
) {

  return shopTransaction(
    name,
    curr =>
      applyEquip(
        curr,
        itemId
      )
  );

}


export function unequipCategory(
  name,
  categoryId
) {

  return shopTransaction(
    name,
    curr =>
      applyUnequip(
        curr,
        categoryId
      )
  );

}


// سازگاری با نام قدیمی
export function equipTheme(
  name,
  itemId
) {

  return equipItem(
    name,
    itemId
  );

}


// ---------- علاقه‌مندی‌ها ----------

export function toggleFavorite(
  name,
  itemId
) {

  return shopTransaction(
    name,
    curr =>
      applyFavorite(
        curr,
        itemId
      )
  );

}



// ============================================================
// مأموریت‌ها
// ============================================================

export const MISSIONS = [

  {
    id: "m-play3",
    label: "۳ بازی انجام بده",
    reward: 20,
    target: 3,
    statKey: "gamesPlayed"
  },

  {
    id: "m-win1",
    label: "یه برد کسب کن",
    reward: 30,
    target: 1,
    statKey: "wins"
  },

  {
    id: "m-play10",
    label: "۱۰ بازی انجام بده",
    reward: 60,
    target: 10,
    statKey: "gamesPlayed"
  }

];


export async function claimMission(
  name,
  missionId
) {

  const mission =
    MISSIONS.find(
      m => m.id === missionId
    );


  if (!mission) {

    return {
      ok: false,
      reason: "not-found"
    };

  }


  let result = {
    ok: false
  };


  await runTransaction(
    profileRef(name),
    curr => {

      curr =
        curr ||
        blankProfile();


      curr.claimedMissions =
        curr.claimedMissions || [];


      if (
        curr.claimedMissions.includes(
          missionId
        )
      ) {

        result = {

          ok: false,

          reason: "claimed"

        };


        return curr;

      }


      const currentValue =
        Number(
          curr[
            mission.statKey
          ] || 0
        );


      if (
        currentValue <
        mission.target
      ) {

        result = {

          ok: false,

          reason: "incomplete"

        };


        return curr;

      }


      curr.coins =
        Number(
          curr.coins || 0
        ) +
        mission.reward;


      curr.claimedMissions.push(
        missionId
      );


      result = {

        ok: true,

        reward:
          mission.reward

      };


      return curr;

    }
  );


  if (result.ok) {

    await logTransaction(
      name,
      {

        type:
          "mission",

        amount:
          result.reward,

        note:
          `پاداش مأموریت: ${mission.label}`

      }
    );

  }


  return result;

}


// ============================================================
// 💸 سیستم انتقال سکه
// ============================================================

function incomingTransfersRef(name) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/incomingTransfers`
  );

}


function singleIncomingTransferRef(
  name,
  id
) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/incomingTransfers/${id}`
  );

}


function outgoingTransfersRef(name) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/outgoingTransfers`
  );

}


function singleOutgoingTransferRef(
  name,
  id
) {

  return ref(
    db,
    `profiles/${encodeURIComponent(name)}/outgoingTransfers/${id}`
  );

}


// ============================================================
// ارسال سکه
// ============================================================

export async function sendCoins(
  senderName,
  receiverName,
  amount
) {

  senderName =
    String(
      senderName || ""
    ).trim();

  receiverName =
    String(
      receiverName || ""
    ).trim();

  amount =
    Number(amount);


  if (
    !senderName ||
    !receiverName
  ) {

    return {
      ok: false,
      reason: "invalid-name"
    };

  }


  if (
    senderName.toLowerCase() ===
    receiverName.toLowerCase()
  ) {

    return {
      ok: false,
      reason: "self-transfer"
    };

  }


  if (
    !Number.isInteger(amount) ||
    amount <= 0
  ) {

    return {
      ok: false,
      reason: "invalid-amount"
    };

  }


  const receiverSnap =
    await get(
      profileRef(
        receiverName
      )
    );


  if (!receiverSnap.exists()) {

    return {
      ok: false,
      reason: "receiver-not-found"
    };

  }


  const senderSnap =
    await get(
      profileRef(
        senderName
      )
    );


  if (!senderSnap.exists()) {

    return {
      ok: false,
      reason: "sender-not-found"
    };

  }


  const transferRef =
    push(
      incomingTransfersRef(
        receiverName
      )
    );


  const transferId =
    transferRef.key;


  if (!transferId) {

    return {
      ok: false,
      reason: "transfer-id-failed"
    };

  }


  const deductResult =
    await runTransaction(
      profileRef(senderName),
      profile => {

        if (!profile) {
          return profile;
        }


        profile.coins =
          Number(
            profile.coins || 0
          );


        if (
          profile.coins <
          amount
        ) {

          return;

        }


        profile.coins -=
          amount;


        return profile;

      }
    );


  if (
    !deductResult.committed
  ) {

    return {
      ok: false,
      reason: "insufficient"
    };

  }


  try {

    await set(
      singleOutgoingTransferRef(
        senderName,
        transferId
      ),
      {

        to:
          receiverName,

        amount:
          amount,

        transferId:
          transferId,

        at:
          Date.now(),

        status:
          "pending"

      }
    );


    await set(
      transferRef,
      {

        from:
          senderName,

        amount:
          amount,

        at:
          Date.now(),

        status:
          "pending"

      }
    );


    await logTransaction(
      senderName,
      {

        type:
          "transfer-send",

        amount:
          -amount,

        note:
          `ارسال ${amount} سکه به ${receiverName}`

      }
    );


    return {

      ok: true,

      transferId,

      amount

    };


  } catch (e) {

    console.error(
      "TRANSFER CREATE ERROR:",
      e
    );


    try {

      await remove(
        singleOutgoingTransferRef(
          senderName,
          transferId
        )
      );

    } catch {}


    try {

      await remove(
        transferRef
      );

    } catch {}


    await runTransaction(
      profileRef(senderName),
      profile => {

        if (!profile) {

          profile =
            blankProfile();

        }


        profile.coins =
          Number(
            profile.coins || 0
          ) +
          amount;


        return profile;

      }
    );


    return {

      ok: false,

      reason:
        "transfer-create-failed"

    };

  }

}


// ============================================================
// شنیدن انتقال‌های دریافتی
// ============================================================

export function listenIncomingTransfers(
  name,
  callback
) {

  return onValue(
    incomingTransfersRef(name),
    snap => {

      const val =
        snap.val() || {};


      const list =
        Object.entries(val)
          .map(
            ([id, value]) => ({

              id,

              ...(value || {})

            })
          )
          .filter(
            x =>
              x.status === "pending"
          )
          .sort(
            (a, b) =>
              (b.at || 0) -
              (a.at || 0)
          );


      callback(list);

    }
  );

}


// ============================================================
// شنیدن انتقال‌های خروجی
// ============================================================

export function listenOutgoingTransfers(
  name,
  callback
) {

  return onValue(
    outgoingTransfersRef(name),
    snap => {

      const val =
        snap.val() || {};


      const list =
        Object.entries(val)
          .map(
            ([id, value]) => ({

              id,

              ...(value || {})

            })
          )
          .sort(
            (a, b) =>
              (b.at || 0) -
              (a.at || 0)
          );


      callback(list);

    }
  );

}


// ============================================================
// پردازش انتقال‌های خروجی
// ============================================================

export async function processOutgoingTransfers(
  senderName
) {

  senderName =
    String(
      senderName || ""
    ).trim();


  if (!senderName) {
    return;
  }


  const snap =
    await get(
      outgoingTransfersRef(
        senderName
      )
    );


  const val =
    snap.val() || {};


  const entries =
    Object.entries(val);


  for (
    const [transferId, outgoing] of entries
  ) {

    if (!outgoing) {
      continue;
    }


    if (
      outgoing.status !==
      "pending"
    ) {

      continue;

    }


    const receiverName =
      String(
        outgoing.to || ""
      ).trim();


    const amount =
      Number(
        outgoing.amount
      );


    if (
      !receiverName ||
      !Number.isInteger(amount) ||
      amount <= 0
    ) {

      continue;

    }


    try {

      const incomingSnap =
        await get(
          singleIncomingTransferRef(
            receiverName,
            transferId
          )
        );


      if (!incomingSnap.exists()) {
        continue;
      }


      const incoming =
        incomingSnap.val() || {};


      if (
        incoming.status ===
        "accepted"
      ) {

        await runTransaction(
          singleOutgoingTransferRef(
            senderName,
            transferId
          ),
          current => {

            if (!current) {
              return current;
            }


            if (
              current.status !==
              "pending"
            ) {

              return current;

            }


            current.status =
              "accepted";

            current.acceptedAt =
              incoming.acceptedAt ||
              Date.now();


            return current;

          }
        );


        continue;

      }


      if (
        incoming.status ===
        "rejected"
      ) {

        const refundTransactionRef =
          push(
            ref(
              db,
              `profiles/${encodeURIComponent(senderName)}/transactions`
            )
          );


        const refundTransactionId =
          refundTransactionRef.key;


        let refunded =
          false;


        await runTransaction(
          profileRef(senderName),
          profile => {

            if (!profile) {
              return profile;
            }


            profile.coins =
              Number(
                profile.coins || 0
              );


            profile.outgoingTransfers =
              profile.outgoingTransfers ||
              {};


            const currentTransfer =
              profile.outgoingTransfers[
                transferId
              ];


            if (!currentTransfer) {
              return profile;
            }


            if (
              currentTransfer.status !==
              "pending"
            ) {

              return profile;

            }


            profile.coins +=
              amount;


            currentTransfer.status =
              "refunded";

            currentTransfer.refundedAt =
              Date.now();


            profile.outgoingTransfers[
              transferId
            ] =
              currentTransfer;


            if (
              refundTransactionId
            ) {

              profile.transactions =
                profile.transactions ||
                {};


              profile.transactions[
                refundTransactionId
              ] = {

                type:
                  "transfer-return",

                amount:
                  amount,

                note:
                  `برگشت ${amount} سکه از ${receiverName}`,

                at:
                  Date.now()

              };

            }


            refunded =
              true;


            return profile;

          }
        );


        if (refunded) {

          console.log(
            `TRANSFER REFUNDED: ${amount} coins from ${receiverName}`
          );

        }

      }

    } catch (e) {

      console.error(
        "PROCESS OUTGOING TRANSFER ERROR:",
        e
      );

    }

  }

}


// ============================================================
// دریافت انتقال
// ============================================================

export async function acceptTransfer(
  receiverName,
  transferId
) {

  receiverName =
    String(
      receiverName || ""
    ).trim();


  if (
    !receiverName ||
    !transferId
  ) {

    return {
      ok: false,
      reason: "invalid"
    };

  }


  const claimResult =
    await runTransaction(
      singleIncomingTransferRef(
        receiverName,
        transferId
      ),
      current => {

        if (!current) {
          return;
        }


        if (
          current.status !==
          "pending"
        ) {

          return;

        }


        current.status =
          "processing";

        current.processingAt =
          Date.now();


        return current;

      }
    );


  if (
    !claimResult.committed
  ) {

    return {

      ok: false,

      reason:
        "already-processed"

    };

  }


  const transfer =
    claimResult.snapshot.val() ||
    {};


  const amount =
    Number(
      transfer.amount
    );


  if (
    !Number.isInteger(amount) ||
    amount <= 0
  ) {

    await update(
      singleIncomingTransferRef(
        receiverName,
        transferId
      ),
      {

        status:
          "pending",

        processingAt:
          null

      }
    );


    return {

      ok: false,

      reason:
        "invalid-amount"

    };

  }


  try {

    const creditResult =
      await runTransaction(
        profileRef(receiverName),
        profile => {

          if (!profile) {

            profile =
              blankProfile();

          }


          profile.coins =
            Number(
              profile.coins || 0
            );


          profile.coins +=
            amount;


          return profile;

        }
      );


    if (
      !creditResult.committed
    ) {

      throw new Error(
        "credit-not-committed"
      );

    }


  } catch (e) {

    console.error(
      "ACCEPT CREDIT ERROR:",
      e
    );


    try {

      await update(
        singleIncomingTransferRef(
          receiverName,
          transferId
        ),
        {

          status:
            "pending",

          processingAt:
            null

        }
      );

    } catch {}


    return {

      ok: false,

      reason:
        "credit-failed"

    };

  }


  try {

    await update(
      singleIncomingTransferRef(
        receiverName,
        transferId
      ),
      {

        status:
          "accepted",

        acceptedAt:
          Date.now(),

        processingAt:
          null

      }
    );


    await logTransaction(
      receiverName,
      {

        type:
          "transfer-receive",

        amount:
          amount,

        note:
          `دریافت ${amount} سکه از ${transfer.from}`

      }
    );


    return {

      ok: true,

      amount

    };


  } catch (e) {

    console.error(
      "ACCEPT STATUS ERROR:",
      e
    );


    return {

      ok: false,

      reason:
        "status-update-failed"

    };

  }

}


// ============================================================
// رد انتقال
// ============================================================

export async function rejectTransfer(
  receiverName,
  transferId
) {

  receiverName =
    String(
      receiverName || ""
    ).trim();


  if (
    !receiverName ||
    !transferId
  ) {

    return {

      ok: false,

      reason:
        "invalid"

    };

  }


  const result =
    await runTransaction(
      singleIncomingTransferRef(
        receiverName,
        transferId
      ),
      current => {

        if (!current) {
          return;
        }


        if (
          current.status !==
          "pending"
        ) {

          return;

        }


        current.status =
          "rejected";

        current.rejectedAt =
          Date.now();


        return current;

      }
    );


  if (
    !result.committed
  ) {

    return {

      ok: false,

      reason:
        "already-processed"

    };

  }


  const transfer =
    result.snapshot.val() ||
    {};


  return {

    ok: true,

    amount:
      Number(
        transfer.amount || 0
      )

  };

}


// ============================================================
// دوستان
// ============================================================

export async function sendFriendRequest(
  myName,
  targetName
) {

  myName =
    String(
      myName || ""
    ).trim();

  targetName =
    String(
      targetName || ""
    ).trim();


  if (
    !targetName ||
    targetName === myName
  ) {

    return {
      ok: false,
      reason: "invalid"
    };

  }


  const targetSnap =
    await get(
      profileRef(
        targetName
      )
    );


  if (!targetSnap.exists()) {

    return {
      ok: false,
      reason: "not-found"
    };

  }


  const targetVal =
    targetSnap.val() || {};


  if (
    targetVal.friends &&
    targetVal.friends[myName]
  ) {

    return {
      ok: false,
      reason:
        "already-friends"
    };

  }


  if (
    targetVal.friendRequests &&
    targetVal.friendRequests[myName]
  ) {

    return {
      ok: false,
      reason:
        "request-pending"
    };

  }


  await update(
    profileRef(
      targetName,
      "friendRequests"
    ),
    {

      [myName]:
        Date.now()

    }
  );


  return {
    ok: true
  };

}


export async function getFriendStatus(
  myName,
  targetName
) {

  myName =
    String(
      myName || ""
    ).trim();

  targetName =
    String(
      targetName || ""
    ).trim();


  if (
    !myName ||
    !targetName
  ) {

    return {

      isFriend: false,

      requestPending: false,

      isSelf: false

    };

  }


  if (
    myName === targetName
  ) {

    return {

      isFriend: false,

      requestPending: false,

      isSelf: true

    };

  }


  const myProfileSnap =
    await get(
      profileRef(
        myName
      )
    );


  const targetProfileSnap =
    await get(
      profileRef(
        targetName
      )
    );


  const myProfile =
    myProfileSnap.val() || {};


  const targetProfile =
    targetProfileSnap.val() || {};


  return {

    isFriend:
      !!(
        myProfile.friends &&
        myProfile.friends[
          targetName
        ]
      ),

    requestPending:
      !!(
        targetProfile.friendRequests &&
        targetProfile.friendRequests[
          myName
        ]
      ),

    isSelf: false

  };

}


export function listenFriendRequests(
  myName,
  callback
) {

  return onValue(
    profileRef(
      myName,
      "friendRequests"
    ),
    snap => {

      const val =
        snap.val() || {};


      callback(
        Object.keys(val)
      );

    }
  );

}


export async function acceptFriendRequest(
  myName,
  fromName
) {

  await update(
    profileRef(
      myName,
      "friends"
    ),
    {
      [fromName]:
        true
    }
  );


  await update(
    profileRef(
      fromName,
      "friends"
    ),
    {
      [myName]:
        true
    }
  );


  await remove(
    profileRef(
      myName,
      `friendRequests/${fromName}`
    )
  );

}


export async function rejectFriendRequest(
  myName,
  fromName
) {

  await remove(
    profileRef(
      myName,
      `friendRequests/${fromName}`
    )
  );

}


export async function removeFriend(
  myName,
  friendName
) {

  myName =
    String(
      myName || ""
    ).trim();

  friendName =
    String(
      friendName || ""
    ).trim();


  if (
    !myName ||
    !friendName ||
    myName === friendName
  ) {

    return {
      ok: false,
      reason: "invalid"
    };

  }


  const myProfileSnap =
    await get(
      profileRef(myName)
    );


  const myProfile =
    myProfileSnap.val() || {};


  if (
    !myProfile.friends ||
    !myProfile.friends[friendName]
  ) {

    return {
      ok: false,
      reason: "not-friend"
    };

  }


  await remove(
    profileRef(
      myName,
      `friends/${friendName}`
    )
  );


  await remove(
    profileRef(
      friendName,
      `friends/${myName}`
    )
  );


  return {
    ok: true
  };

}


export function listenFriends(
  myName,
  callback
) {

  let friendUnsubs = {};

  let latest = {};


  function emit(names) {

    callback(
      names.map(
        n =>
          latest[n] || {

            name: n,

            online: false,

            lastSeen: 0,

            lastLogin: 0

          }
      )
    );

  }


  const mainUnsub =
    onValue(
      profileRef(
        myName,
        "friends"
      ),
      snap => {

        const val =
          snap.val() || {};


        const names =
          Object.keys(val);


        Object.keys(
          friendUnsubs
        ).forEach(
          n => {

            if (
              !names.includes(n)
            ) {

              friendUnsubs[n]();

              delete friendUnsubs[n];

              delete latest[n];

            }

          }
        );


        names.forEach(
          name => {

            if (
              friendUnsubs[name]
            ) {
              return;
            }


            friendUnsubs[name] =
              onValue(
                profileRef(name),
                pSnap => {

                  const profile =
                    pSnap.val() || {};


                  const presence =
                    profile.presence ||
                    {};


                  const connections =
                    presence.connections ||
                    {};


                  const connectionList =
                    Object.values(
                      connections
                    );


                  let online =
                    connectionList.some(
                      x =>
                        x &&
                        x.online === true
                    );


                  if (
                    connectionList.length === 0
                  ) {

                    online =
                      presence.online === true;

                  }


                  latest[name] = {

                    name,

                    online,

                    lastSeen:
                      Number(
                        presence.lastSeen ||
                        0
                      ),

                    lastLogin:
                      Number(
                        profile.lastLogin ||
                        0
                      )

                  };


                  emit(names);

                }
              );

          }
        );


        emit(names);

      }
    );


  return () => {

    mainUnsub();


    Object.values(
      friendUnsubs
    ).forEach(
      unsubscribe => {

        try {
          unsubscribe();
        } catch {}

      }
    );


    friendUnsubs = {};

    latest = {};

  };

}


// ============================================================
// دعوت دوستان
// ============================================================

export async function inviteFriendToRoom(
  myName,
  friendName,
  roomCode
) {

  await push(
    ref(
      db,
      `profiles/${encodeURIComponent(friendName)}/invites`
    ),
    {

      from:
        myName,

      roomCode,

      at:
        Date.now()

    }
  );

}


export function listenInvites(
  myName,
  callback
) {

  return onValue(
    ref(
      db,
      `profiles/${encodeURIComponent(myName)}/invites`
    ),
    snap => {

      const val =
        snap.val() || {};


      const list =
        Object.entries(val)
          .map(
            ([id, value]) => ({

              id,

              ...value

            })
          )
          .sort(
            (a, b) =>
              (b.at || 0) -
              (a.at || 0)
          );


      callback(list);

    }
  );

}


export async function dismissInvite(
  myName,
  inviteId
) {

  await remove(
    ref(
      db,
      `profiles/${encodeURIComponent(myName)}/invites/${inviteId}`
    )
  );

}


// ============================================================
// چت
// ============================================================

export function chatRef(
  code,
  path = ""
) {

  return ref(
    db,
    `rooms/${code}/chat${path ? "/" + path : ""}`
  );

}


export async function sendChatMessage(
  code,
  name,
  text
) {

  const clean =
    String(
      text || ""
    )
      .slice(0, 200)
      .trim();


  if (!clean) {
    return;
  }


  const msgsRef =
    chatRef(
      code,
      "messages"
    );


  await push(
    msgsRef,
    {

      name,

      text: clean,

      at:
        Date.now()

    }
  );


  try {

    const snap =
      await get(
        msgsRef
      );


    const val =
      snap.val() || {};


    const keys =
      Object.keys(val);


    if (
      keys.length > 60
    ) {

      const sorted =
        keys.sort(
          (a, b) =>
            (val[a].at || 0) -
            (val[b].at || 0)
        );


      const oldKeys =
        sorted.slice(
          0,
          keys.length - 60
        );


      for (
        const key of oldKeys
      ) {

        await remove(
          chatRef(
            code,
            `messages/${key}`
          )
        );

      }

    }

  } catch (e) {

    console.warn(
      "CHAT CLEANUP ERROR:",
      e
    );

  }

}


export function listenChat(
  code,
  callback
) {

  return onValue(
    chatRef(
      code,
      "messages"
    ),
    snap => {

      const val =
        snap.val() || {};


      const list =
        Object.entries(val)
          .map(
            ([id, value]) => ({

              id,

              ...value

            })
          )
          .sort(
            (a, b) =>
              (a.at || 0) -
              (b.at || 0)
          );


      callback(list);

    }
  );

}


// ============================================================
// لیدربورد
// ============================================================

export async function getLeaderboard(
  limitN = 5
) {

  const snap =
    await get(
      ref(
        db,
        "profiles"
      )
    );


  const val =
    snap.val() || {};


  const list =
    Object.entries(val)
      .map(
        ([encodedName, profile]) => ({

          name:
            decodeURIComponent(
              encodedName
            ),

          wins:
            profile.wins || 0

        })
      );


  list.sort(
    (a, b) =>
      b.wins -
      a.wins
  );


  return list.slice(
    0,
    limitN
  );

    }



// ============================================================
// سهمیه روزانه دستیار هوشمند
// ============================================================

const AI_DAILY_BASE = 5;
const MAX_GAME_BONUS = 10;   // حداکثر پاداش بازی‌های تک‌نفره در روز
const MAX_COIN_BUY = 5;      // حداکثر سؤالی که در روز با سکه می‌شود خرید
const AI_DAILY_MAX = MAX_DAILY_LIMIT + MAX_GAME_BONUS + MAX_COIN_BUY;
let aiBaseOverride = null; // سهمیه‌ی پایه‌ی این کاربر (از adminAccess)؛ null یعنی پیش‌فرض
export const AI_QUESTION_COIN_PRICE = 25;
export const AI_MAX_COIN_BUY = MAX_COIN_BUY;
const AI_PENDING_TTL_MS = 2 * 60 * 1000;
const AI_DAY_TIME_ZONE = "Asia/Tehran";

// فقط بازی‌های تک‌نفره‌ی پایان‌دار پاداش می‌دهند.
const ELIGIBLE_SOLO_GAMES = Object.freeze({
  reaction:    { minScore: 500 },
  memory:      { minScore: 3 },
  math:        { minScore: 40 },
  typing:      { minScore: 60 },
  astra:       { minScore: 1 },
  lightpuzzle: { minScore: 1 }
});

// شناسه‌ی این بار بازشدن صفحه؛ هر بازی در هر بار باز شدن فقط یک پاداش می‌دهد.
const PAGE_RUN_ID = aiMakeId();

function aiMakeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `q${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

function aiDayKey() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: AI_DAY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}

function aiNewQuota(day) {
  return { day, used: 0, bonus: 0, bought: 0, rewards: {}, pending: {} };
}

function aiSafeInt(value, min = 0, max = 1000000) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function aiCleanQuota(raw, day, now) {
  if (!raw || typeof raw !== "object" || raw.day !== day) {
    return aiNewQuota(day);
  }

  const quota = {
    day,
    used: aiSafeInt(raw.used, 0, AI_DAILY_MAX),
    bonus: aiSafeInt(raw.bonus, 0, MAX_GAME_BONUS),
    bought: aiSafeInt(raw.bought, 0, MAX_COIN_BUY),
    rewards: raw.rewards && typeof raw.rewards === "object" ? { ...raw.rewards } : {},
    pending: raw.pending && typeof raw.pending === "object" ? { ...raw.pending } : {}
  };

  // رزروهای رهاشده (مثلاً تب بسته‌شده) پاک می‌شوند.
  for (const [id, createdAt] of Object.entries(quota.pending)) {
    const ts = Number(createdAt);
    if (!Number.isFinite(ts) || now - ts > AI_PENDING_TTL_MS || ts > now + 30000) {
      delete quota.pending[id];
    }
  }

  return quota;
}

function aiLimit(quota) {
  return Math.min(
    AI_DAILY_MAX,
    (aiBaseOverride === null ? AI_DAILY_BASE : aiBaseOverride) +
      aiSafeInt(quota.bonus, 0, MAX_GAME_BONUS) + aiSafeInt(quota.bought, 0, MAX_COIN_BUY)
  );
}

// هزینه‌ی هر سؤال داخل شناسه‌ی رزرو ذخیره می‌شود (k3_...) تا ساختار دیتابیس عوض نشود.
// حالت کم = ۱، متوسط = ۳، حداکثر = ۵.
const AI_MAX_COST = 5;

function aiCostFromId(id) {
  const m = /^k([1-9])_/.exec(String(id || ""));
  return m ? Math.min(AI_MAX_COST, Number(m[1])) : 1;
}

function aiPendingCost(quota) {
  return Object.keys(quota.pending || {}).reduce((sum, id) => sum + aiCostFromId(id), 0);
}

function aiPublicQuota(quota) {
  const pendingCost = aiPendingCost(quota);
  const limit = aiLimit(quota);
  const used = aiSafeInt(quota.used, 0, AI_DAILY_MAX);
  return {
    day: quota.day,
    used,
    bonus: aiSafeInt(quota.bonus, 0, MAX_GAME_BONUS),
    bought: aiSafeInt(quota.bought, 0, MAX_COIN_BUY),
    limit,
    pending: pendingCost,
    remaining: Math.max(0, limit - used - pendingCost)
  };
}

function aiQuotaRef() {
  const uid = currentUid();
  const username = getSavedName();
  if (!uid || !username) {
    const error = new Error("برای استفاده از دستیار باید وارد حساب دومیتو شوی.");
    error.code = "not-authenticated";
    throw error;
  }
  return profileRef(username, "aiQuota");
}

// حساب‌های بدون محدودیت: فقط uid هایی که در Firebase زیر admins/{uid} = true هستند.
// این مسیر را فقط از کنسول Firebase می‌شود نوشت (قوانین دیتابیس باید نوشتن را ببندند).
let aiUnlimitedCache = { uid: null, value: false, at: 0 };
function adminValueOk(v) {
  // فقط از کنسول Firebase نوشته می‌شود؛ true واقعی یا رشته‌ی "true" پذیرفته می‌شود.
  return v === true || v === "true";
}
async function aiIsUnlimited() {
  const uid = currentUid();
  if (!uid) return false;
  // ادمین‌بودن تا پایان نشست می‌ماند؛ «ادمین نیست» یا خطا فقط ۳۰ ثانیه نگه داشته می‌شود
  // تا یک خطای لحظه‌ای یا تغییر در Firebase همیشگی نشود.
  if (aiUnlimitedCache.uid === uid) {
    if (aiUnlimitedCache.value) return true;
    if (Date.now() - aiUnlimitedCache.at < 30000) return false;
  }
  let value = false;
  try {
    value = adminValueOk((await get(ref(db, `admins/${uid}`))).val());
  } catch (e) {
    value = false; // اگر خواندن ممنوع بود، محدودیت عادی اعمال می‌شود
  }
  aiUnlimitedCache = { uid, value, at: Date.now() };
  return value;
}

// تشخیص برای خود کاربر: uid حساب فعلی و مقداری که Firebase زیر admins/{uid} می‌دهد.
export async function adminDiagnose() {
  const uid = currentUid();
  const out = { uid: uid || "", name: getSavedName(), exists: false, type: "", error: "", admin: false };
  if (!uid) { out.error = "no-auth"; return out; }
  try {
    const snap = await get(ref(db, `admins/${uid}`));
    out.exists = snap.exists();
    const v = snap.val();
    out.type = v === null ? "null" : typeof v;
    out.admin = adminValueOk(v);
    aiUnlimitedCache = { uid, value: out.admin, at: Date.now() };
  } catch (e) {
    out.error = String((e && (e.code || e.message)) || e);
  }
  return out;
}
// ادمین بودن حساب فعلی (همان چک سؤال نامحدود). اگر خواندن ممنوع یا ناموفق باشد، false برمی‌گردد.
export async function isAdminUser() {
  return aiIsUnlimited();
}

// ============================================================
// کنترل دسترسی کاربران: adminAccess/{نام}
// خواندن برای هر کاربر واردشده، نوشتن فقط برای ادمین (قوانین Firebase باید همین را اعمال کنند).
// توجه: بدون قوانین Firebase این یک کنترل سمت برنامه است، نه قفل واقعی.
// اگر خواندن ناموفق باشد، دسترسی پیش‌فرض (آزاد) برمی‌گردد تا خطا کسی را قفل نکند.
// ============================================================

function accessRef(name) {
  return ref(db, `adminAccess/${encodeURIComponent(String(name || ""))}`);
}

let myAccessCache = { uid: "", at: 0, value: readAccess(null) };

export async function getUserAccess(name) {
  const clean = cleanTargetName(name);
  if (!clean) return readAccess(null);
  const snap = await get(accessRef(clean));
  return readAccess(snap.val());
}

export async function getMyAccess(force = false) {
  const uid = currentUid();
  const name = getSavedName();
  if (!uid || !name) return readAccess(null);
  const fresh = myAccessCache.uid === uid && Date.now() - myAccessCache.at < 20000;
  if (fresh && !force) return readAccess(myAccessCache.raw);
  let raw = null;
  try {
    raw = (await get(accessRef(name))).val();
  } catch (e) {
    raw = null; // خواندن ممنوع یا ناموفق: پیش‌فرض
  }
  myAccessCache = { uid, at: Date.now(), raw };
  const access = readAccess(raw);
  aiBaseOverride = access.dailyLimit;
  return access;
}

function accessError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// فقط ادمین؛ فقط کلیدهای مجاز؛ روی حساب خود ادمین قفل «دستیار» و «مسدودی» پذیرفته نمی‌شود.
export async function setUserAccess(targetName, key, value) {
  if (!(await isAdminUser())) throw accessError("not-admin", "فقط ادمین اجازه‌ی این کار را دارد.");
  const name = cleanTargetName(targetName);
  if (!name) return { ok: false, reason: "bad-name" };
  if (name === getSavedName() && (key === "assistant" || key === "block")) {
    return { ok: false, reason: "self" };
  }
  if (!(await get(profileRef(name))).exists()) return { ok: false, reason: "no-user" };
  await update(accessRef(name), buildAccessPatch(key, value, Date.now(), getSavedName()));
  if (name === getSavedName()) myAccessCache.at = 0;
  return { ok: true, name, access: await getUserAccess(name) };
}

export async function resetUserAccess(targetName) {
  if (!(await isAdminUser())) throw accessError("not-admin", "فقط ادمین اجازه‌ی این کار را دارد.");
  const name = cleanTargetName(targetName);
  if (!name) return { ok: false, reason: "bad-name" };
  if (!(await get(profileRef(name))).exists()) return { ok: false, reason: "no-user" };
  await update(accessRef(name), buildResetPatch(Date.now(), getSavedName()));
  if (name === getSavedName()) myAccessCache.at = 0;
  return { ok: true, name, access: await getUserAccess(name) };
}

// برای قفل خرید و دستیار در خود تابع‌ها
async function assertAllowed(what) {
  if (await aiIsUnlimited()) return; // ادمین هیچ‌وقت قفل نمی‌شود
  const access = await getMyAccess();
  if (what === "buy" && (!access.buy || access.blocked)) {
    throw accessError("ACCESS_DENIED", "خرید برای حساب تو بسته شده است.");
  }
  if (what === "assistant" && !assistantGate(access).open) {
    throw accessError("ACCESS_DENIED", "دستیار برای حساب تو بسته شده است.");
  }
}

function aiUnlimitedQuota() {
  return { day: aiDayKey(), used: 0, bonus: 0, limit: 999999, pending: 0, remaining: 999999, unlimited: true };
}

export async function getAIQuota() {
  if (await aiIsUnlimited()) return aiUnlimitedQuota();
  await getMyAccess(); // سهمیه‌ی پایه‌ی این کاربر
  const day = aiDayKey();
  const now = Date.now();
  const result = await runTransaction(aiQuotaRef(), cur => aiCleanQuota(cur, day, now));
  if (!result.committed) throw new Error("خواندن سهمیه انجام نشد.");
  return aiPublicQuota(result.snapshot.val() || aiNewQuota(day));
}

// اطلاعات فروشگاه سؤال: موجودی سکه و تعداد خرید امروز.
export async function getAIShopInfo() {
  const username = getSavedName();
  const base = { coins: 0, bought: 0, price: AI_QUESTION_COIN_PRICE, max: MAX_COIN_BUY };
  if (!currentUid() || !username) return base;
  // موجودی سکه مستقل از سهمیه خوانده می‌شود تا خطای سهمیه جلوی نمایش سکه‌ها را نگیرد.
  const [coinsSnap, quota] = await Promise.all([
    get(profileRef(username, "coins")),
    getAIQuota().catch((e) => { console.warn("AI quota read failed:", e); return null; })
  ]);
  return {
    ...base,
    coins: Math.max(0, Math.floor(Number(coinsSnap.val()) || 0)),
    bought: quota ? aiSafeInt(quota.bought, 0, MAX_COIN_BUY) : 0,
    quotaOk: !!quota
  };
}

// خرید یک سؤال با سکه. کم‌شدن سکه و اضافه‌شدن سؤال در یک تراکنش روی پروفایل انجام می‌شود،
// پس یا هر دو اتفاق می‌افتند یا هیچ‌کدام.
export async function buyAIQuestionWithCoins() {
  if (await aiIsUnlimited()) return { ok: false, reason: "unlimited", quota: aiUnlimitedQuota() };
  try { await assertAllowed("buy"); } catch (e) { return { ok: false, reason: "no-access", quota: await getAIQuota() }; }
  aiQuotaRef(); // اگر وارد نشده باشد خطا می‌دهد
  const username = getSavedName();
  const day = aiDayKey();
  const now = Date.now();
  let result = { ok: false, reason: "unknown" };

  const tx = await runTransaction(profileRef(username), cur => {
    if (!cur || typeof cur !== "object") {
      result = { ok: false, reason: "no-profile" };
      return cur;
    }
    const quota = aiCleanQuota(cur.aiQuota, day, now);
    const coins = Number(cur.coins || 0);
    if (quota.bought >= MAX_COIN_BUY) {
      result = { ok: false, reason: "daily-cap" };
      return cur;
    }
    if (!Number.isFinite(coins) || coins < AI_QUESTION_COIN_PRICE) {
      result = { ok: false, reason: "insufficient" };
      return cur;
    }
    cur.coins = coins - AI_QUESTION_COIN_PRICE;
    quota.bought += 1;
    cur.aiQuota = quota;
    result = { ok: true, reason: "bought" };
    return cur;
  });

  if (!tx.committed) throw new Error("خرید انجام نشد.");
  const val = tx.snapshot.val() || {};
  return {
    ...result,
    coins: Math.max(0, Math.floor(Number(val.coins) || 0)),
    quota: aiPublicQuota(aiCleanQuota(val.aiQuota, day, now))
  };
}

// پیش از صدا زدن Worker یک سؤال رزرو می‌شود تا دو تب هم‌زمان یک سؤال را خرج نکنند.
export async function reserveAIQuestion(cost = 1) {
  if (await aiIsUnlimited()) return { id: "unlimited_" + aiMakeId(), quota: aiUnlimitedQuota() };
  await assertAllowed("assistant"); // مسدود یا بسته: خطای ACCESS_DENIED
  await getMyAccess(); // سهمیه‌ی پایه‌ی این کاربر را به‌روز می‌کند
  const day = aiDayKey();
  const now = Date.now();
  const safeCost = aiSafeInt(cost, 1, AI_MAX_COST);
  const reservationId = `k${safeCost}_${aiMakeId()}`;
  const result = await runTransaction(aiQuotaRef(), cur => {
    const quota = aiCleanQuota(cur, day, now);
    if (quota.used + aiPendingCost(quota) + safeCost > aiLimit(quota)) return;
    quota.pending[reservationId] = now;
    return quota;
  });

  if (!result.committed) {
    const error = new Error("سهمیه امروزت تمام شده است.");
    error.code = "AI_QUOTA_EXHAUSTED";
    throw error;
  }

  return { id: reservationId, quota: aiPublicQuota(result.snapshot.val()) };
}

// success=true سؤال را مصرف می‌کند؛ false رزرو را آزاد می‌کند.
export async function finishAIQuestion(reservationId, success) {
  if (!reservationId) return getAIQuota();
  if (String(reservationId).startsWith("unlimited_")) return aiUnlimitedQuota();
  const day = aiDayKey();
  const now = Date.now();
  const result = await runTransaction(aiQuotaRef(), cur => {
    const quota = aiCleanQuota(cur, day, now);
    if (!Object.prototype.hasOwnProperty.call(quota.pending, reservationId)) return quota;
    delete quota.pending[reservationId];
    if (success) quota.used = Math.min(aiLimit(quota), quota.used + aiCostFromId(reservationId));
    return quota;
  });
  if (!result.committed) throw new Error("ثبت مصرف سهمیه انجام نشد.");
  return aiPublicQuota(result.snapshot.val());
}

// فراخوانی از مسیر پایان موفق بازی تک‌نفره؛ runId تکرار را بی‌اثر می‌کند.
export async function awardAIQuestionForSoloGame(gameId, score, runId) {
  const rule = ELIGIBLE_SOLO_GAMES[String(gameId || "")];
  const numericScore = Number(score);
  if (!rule || !Number.isFinite(numericScore) || numericScore < rule.minScore) {
    return { awarded: false, reason: "not-eligible", quota: await getAIQuota() };
  }

  const day = aiDayKey();
  const now = Date.now();
  const safeRunId = String(runId || aiMakeId()).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || aiMakeId();
  const rewardKey = `${gameId}_${safeRunId}`;
  let granted = false;

  const result = await runTransaction(aiQuotaRef(), cur => {
    const quota = aiCleanQuota(cur, day, now);
    granted = false;
    if (Object.prototype.hasOwnProperty.call(quota.rewards, rewardKey)) return quota;
    if (quota.bonus >= MAX_GAME_BONUS) return quota;
    quota.bonus += 1;
    quota.rewards[rewardKey] = now;
    granted = true;
    return quota;
  });

  if (!result.committed) throw new Error("ثبت پاداش بازی انجام نشد.");
  return {
    awarded: granted,
    reason: granted ? "awarded" : "already-claimed-or-daily-cap",
    quota: aiPublicQuota(result.snapshot.val())
  };
}

// از recordRoundResult صدا زده می‌شود: فقط وقتی صفحه با ?solo باز شده باشد.
async function maybeAwardSoloBonus(gameId) {
  if (!new URLSearchParams(location.search).has("solo")) return;
  const rule = ELIGIBLE_SOLO_GAMES[String(gameId || "")];
  if (!rule) return;
  if (!currentUid() || !getSavedName()) return;
  await awardAIQuestionForSoloGame(gameId, rule.minScore, PAGE_RUN_ID);
}

// ============================================================
// شارژ لایو (مکالمه‌ی صوتی دستیار): هر ۱ سکه = ۳ شارژ، و هر کلمه‌ای که در مکالمه گفته یا خوانده می‌شود ۱ شارژ مصرف می‌کند.
// profiles/{نام}/liveCharge = شارژ باقی‌مانده. ادمین (نامحدود) شارژ لازم ندارد.
// ============================================================

export const LIVE_CHARGE_PER_COIN = 3;
export const LIVE_MAX_CHARGE = 30000;
export const LIVE_BUY_OPTIONS = [10, 30, 50, 100, 200]; // مقدار سکه‌ی قابل خرید در هر بار

function liveSafeCharge(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(LIVE_MAX_CHARGE, n) : 0;
}

export async function getLiveInfo() {
  const base = { charge: 0, coins: 0, perCoin: LIVE_CHARGE_PER_COIN, max: LIVE_MAX_CHARGE, options: LIVE_BUY_OPTIONS, unlimited: false };
  const username = getSavedName();
  if (!currentUid() || !username) return base;
  if (await aiIsUnlimited()) return { ...base, unlimited: true };
  const snap = await get(profileRef(username));
  const val = snap.val() || {};
  return {
    ...base,
    charge: liveSafeCharge(val.liveCharge),
    coins: Math.max(0, Math.floor(Number(val.coins) || 0))
  };
}

// خرید شارژ: coinsToSpend سکه کم می‌شود و ۳ برابرش شارژ اضافه می‌شود (در یک تراکنش).
export async function buyLiveCharge(coinsToSpend) {
  if (await aiIsUnlimited()) return { ok: false, reason: "unlimited" };
  try { await assertAllowed("buy"); } catch (e) { return { ok: false, reason: "no-access" }; }
  const spend = Math.floor(Number(coinsToSpend));
  if (!LIVE_BUY_OPTIONS.includes(spend)) return { ok: false, reason: "bad-amount" };
  const username = getSavedName();
  if (!currentUid() || !username) throw new Error("وارد نشده‌ای.");
  let result = { ok: false, reason: "unknown" };
  const tx = await runTransaction(profileRef(username), cur => {
    if (!cur || typeof cur !== "object") { result = { ok: false, reason: "no-profile" }; return cur; }
    const coins = Number(cur.coins || 0);
    const have = liveSafeCharge(cur.liveCharge);
    const add = spend * LIVE_CHARGE_PER_COIN;
    if (have + add > LIVE_MAX_CHARGE) { result = { ok: false, reason: "max" }; return cur; }
    if (!Number.isFinite(coins) || coins < spend) { result = { ok: false, reason: "insufficient" }; return cur; }
    cur.coins = coins - spend;
    cur.liveCharge = have + add;
    result = { ok: true, reason: "bought" };
    return cur;
  });
  if (!tx.committed) throw new Error("خرید انجام نشد.");
  if (result.ok) {
    try { await logTransaction(username, { type: "purchase", amount: -spend, note: "خرید شارژ لایو" }); } catch (e) { /* ثبت تاریخچه اختیاری است */ }
  }
  const val = tx.snapshot.val() || {};
  return { ...result, coins: Math.max(0, Math.floor(Number(val.coins) || 0)), charge: liveSafeCharge(val.liveCharge) };
}

// مصرف شارژ (تعداد کلمه). موجودی باقی‌مانده را برمی‌گرداند (ادمین: null = نامحدود).
export async function spendLiveCharge(words) {
  if (await aiIsUnlimited()) return null;
  const username = getSavedName();
  if (!currentUid() || !username) return 0;
  const spend = Math.max(0, Math.min(5000, Math.floor(Number(words) || 0)));
  const tx = await runTransaction(profileRef(username, "liveCharge"), cur => Math.max(0, liveSafeCharge(cur) - spend));
  return liveSafeCharge(tx.snapshot.val());
}


// ============================================================
// پاک‌سازی خودکار اتاق‌ها (از طرف کلاینت)
// اتاق فقط وقتی پاک می‌شود که هیچ بازیکنی در آن نباشد؛
// قانون دیتابیس هم همین را تضمین می‌کند، پس رقابت دو نفره بی‌خطر است.
// ============================================================

const MY_ROOMS_KEY = "domito_my_rooms";

function readMyRooms() {
  try { return JSON.parse(localStorage.getItem(MY_ROOMS_KEY) || "[]"); }
  catch (e) { return []; }
}

export function trackRoom(code) {
  code = String(code || "").trim().toUpperCase();
  if (!code) return;
  const list = readMyRooms().filter((c) => c !== code);
  list.push(code);
  try { localStorage.setItem(MY_ROOMS_KEY, JSON.stringify(list.slice(-30))); } catch (e) {}
}

function untrackRoom(code) {
  code = String(code || "").trim().toUpperCase();
  try {
    localStorage.setItem(MY_ROOMS_KEY, JSON.stringify(readMyRooms().filter((c) => c !== code)));
  } catch (e) {}
}

export async function deleteRoomIfEmpty(code) {
  code = String(code || "").trim().toUpperCase();
  if (!code || !currentUid()) return false;
  try {
    const snap = await get(roomRef(code, "players"));
    if (snap.exists() && snap.numChildren() > 0) return false;
    await remove(roomRef(code));
    untrackRoom(code);
    return true;
  } catch (e) {
    // اتاق از قبل پاک شده، یا قانون اجازه نداد (کسی داخل آن است)
    return false;
  }
}

// اتاق‌هایی که این دستگاه ساخته یا واردشان شده و خالی مانده‌اند را پاک می‌کند.
export async function sweepMyRooms() {
  const keep = getSavedRoom();
  const priv = localStorage.getItem("domito_room_private");
  for (const code of readMyRooms()) {
    if (code === keep || code === priv) continue;
    await deleteRoomIfEmpty(code);
  }
}
