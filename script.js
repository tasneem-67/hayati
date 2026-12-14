/* =========================================================
   حياتي — script.js (النسخة التانية)
   الجديد: تسجيل دخول بالإيميل والباسورد عن طريق Supabase،
   والحفظ بقى على السحابة (جدول days) عشان تلاقي بياناتك
   على الموبايل واللابتوب. المتصفح (localStorage) فضل شغال
   كنسخة احتياطية: أي تعديل بيتحفظ على الجهاز فورًا، وبيترفع
   لوحده أول ما النت يرجع.
   نفس أقسام النسخة الأولى ونفس نتيجة اليوم من 24.
   ========================================================= */

/* ---------- 0) إعدادات Supabase ---------- */

var SUPABASE_URL = "https://jdojoshllrfcgosrakxp.supabase.co";
var SUPABASE_KEY = "sb_publishable_y8JKC_YHRVek0SMbGTs7Pw_BOCtK5BH";
var TABLE = "days";

// اسم الخانة بتاعة النسخة الأولى (بنستوردها أول مرة بس)
var LEGACY_KEY = "hayati_v1";
// خانة كل مستخدمة على الجهاز (منفصلة لكل حساب)
var CACHE_PREFIX = "hayati_v2";

var db = null;              // عميل Supabase
var currentUser = null;     // الحساب المسجل دخوله
var allDays = {};           // { "2026-12-14": { journal, spiritual, habits, sessions }, ... }
var pendingDates = {};      // أيام فيها تعديلات لسه ما اترفعتش للسحابة
var currentDate = todayString();
var currentDay = null;

var pushTimer = null;
var retryTimer = null;
var flushRunning = false;
var flushAgain = false;
var cloudLoaded = false;
var accountLoadFor = null;  // عشان ما نحمّلش نفس الحساب مرتين في نفس اللحظة

/* ---------- 1) دوال مساعدة صغيرة ---------- */

// تاريخ النهارده بصيغة 2026-12-14 (بتوقيت جهازك)
function todayString() {
  var d = new Date();
  var month = String(d.getMonth() + 1).padStart(2, "0");
  var day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

// نزوّد أو ننقص يوم على تاريخ
function shiftDate(dateStr, days) {
  var parts = dateStr.split("-");
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  d.setDate(d.getDate() + days);
  var month = String(d.getMonth() + 1).padStart(2, "0");
  var day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

// يوم فاضي: نفس الحقول اللي في نوشن بس فاضية
function emptyDay() {
  return {
    journal: {
      title: "",
      goal: "",
      priority1: "", done1: false,
      priority2: "", done2: false,
      priority3: "", done3: false,
      feeling: "",
      rest: "",
      reflection: "",
      mood: "",
      sleepQuality: "",
      activity: "",
      // عادات اليوم (داخلة في النتيجة من 24)
      wroteJournal: false,
      wokeOnTime: false,
      sleptOnTime: false,
      read: false,
      solvedProblem: false,
      socialFree: false,
      water: "",
      movement: ""
    },
    spiritual: {
      // الصلوات الخمس
      fajr: "",
      dhuhr: "",
      asr: "",
      maghrib: "",
      isha: "",
      // السنن
      sunnahFajr: "",
      sunnahBeforeDhuhr: "",
      sunnahAfterDhuhr: "",
      sunnahMaghrib: "",
      sunnahIsha: "",
      // أذكار وقرآن
      morningAdhkar: false,
      eveningAdhkar: false,
      quranRead: false,
      quranMemorized: false,
      quranRevised: false,
      wirdRead: "",
      wirdMemorize: "",
      wirdRevise: "",
      religiousFact: "",
      fajrAdhanTime: ""
    },
    habits: {
      englishStudied: false
    },
    sessions: []
  };
}

// جلسة مذاكرة فاضية
function emptySession() {
  return {
    title: "",
    subject: "",
    project: "",
    duration: "",
    studiedWhat: "",
    understood: "",
    toReview: "",
    needsReview: false
  };
}

// ندمج أي يوم جاي من التخزين (جهاز أو سحابة) مع الشكل الأساسي،
// عشان لو ضفنا حقل جديد بعدين، اليوم القديم ميضربش
function mergeDay(saved) {
  var out = emptyDay();
  if (!saved || typeof saved !== "object") return out;

  var base = emptyDay();
  ["journal", "spiritual", "habits"].forEach(function (group) {
    Object.keys(base[group]).forEach(function (key) {
      if (saved[group] && saved[group][key] !== undefined) {
        out[group][key] = saved[group][key];
      }
    });
  });

  out.sessions = Array.isArray(saved.sessions) ? saved.sessions : [];
  return out;
}

/* ---------- 2) التخزين على الجهاز (نسخة احتياطية) ---------- */

function cacheKey() {
  return currentUser ? CACHE_PREFIX + ":" + currentUser.id : null;
}

function pendingKey() {
  return currentUser ? CACHE_PREFIX + ":" + currentUser.id + ":pending" : null;
}

function loadCache() {
  var key = cacheKey();
  if (!key) return {};
  try {
    var raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (err) {
    console.warn("مش قادر أقرأ النسخة المحفوظة", err);
    return {};
  }
}

function saveCache() {
  var key = cacheKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(allDays));
  } catch (err) {
    console.warn("مش قادر أحفظ على الجهاز", err);
  }
}

function loadPending() {
  var key = pendingKey();
  if (!key) return {};
  try {
    var raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (err) {
    return {};
  }
}

function savePending() {
  var key = pendingKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(pendingDates));
  } catch (err) {
    console.warn("مش قادر أحفظ حالة الرفع", err);
  }
}

// بيانات النسخة الأولى (لو موجودة على الجهاز)
function readLegacyDays() {
  try {
    var raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (Object.keys(parsed).length === 0) return null;
    return parsed;
  } catch (err) {
    return null;
  }
}

/* ---------- 3) سطر حالة المزامنة ---------- */

function setStatus(text, kind) {
  var el = document.getElementById("syncStatus");
  if (!el) return;
  el.textContent = text;
  el.className = "sync-status" + (kind ? " is-" + kind : "");
}

/* ---------- 4) السحابة: قراءة وكتابة ---------- */

// نقرأ كل أيام الحساب من Supabase
function fetchCloudDays() {
  return db
    .from(TABLE)
    .select("entry_date,data")
    .then(function (res) {
      if (res.error) throw res.error;
      return res.data || [];
    });
}

// نرفع يوم واحد (insert أو update)
function pushDay(dateStr) {
  var payload = {
    user_id: currentUser.id,
    entry_date: dateStr,
    data: allDays[dateStr],
    updated_at: new Date().toISOString()
  };
  return db
    .from(TABLE)
    .upsert(payload, { onConflict: "user_id,entry_date" })
    .then(function (res) {
      if (res.error) throw res.error;
      return true;
    });
}

// نرفع كل الأيام اللي فيها تعديلات لسه ما اترفعتش
function flushPending() {
  if (!db || !currentUser) return Promise.resolve();
  if (flushRunning) { flushAgain = true; return Promise.resolve(); }

  var dates = Object.keys(pendingDates);
  if (dates.length === 0) {
    if (cloudLoaded) setStatus("كل حاجة متزامنة ✓", "ok");
    return Promise.resolve();
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    setStatus("مفيش نت دلوقتي — تعديلاتك محفوظة على الجهاز وهنرفعها أول ما يرجع.", "offline");
    return Promise.resolve();
  }

  flushRunning = true;
  setStatus("بيتحفظ على السحابة…", "busy");

  var chain = Promise.resolve();
  dates.forEach(function (dateStr) {
    chain = chain.then(function () {
      if (!pendingDates[dateStr]) return null;
      if (!allDays[dateStr]) {
        delete pendingDates[dateStr];
        savePending();
        return null;
      }
      return pushDay(dateStr).then(function () {
        delete pendingDates[dateStr];
        savePending();
      });
    });
  });

  return chain
    .then(function () {
      flushRunning = false;
      if (Object.keys(pendingDates).length === 0) {
        setStatus("كل حاجة متزامنة ✓", "ok");
      } else {
        setStatus("لسه فيه تعديلات مستنية الرفع…", "busy");
      }
      if (flushAgain) {
        flushAgain = false;
        setTimeout(flushPending, 0);
      }
    })
    .catch(function (err) {
      flushRunning = false;
      flushAgain = false;
      console.warn("الرفع للسحابة فشل", err);
      setStatus("مش قادر أوصل للسحابة — تعديلاتك محفوظة على الجهاز وهنحاول تاني لوحدنا.", "offline");
    });
}

// تعديل جديد: نحفظ على الجهاز فورًا، وبعد لحظة نرفع للسحابة
function schedulePush(dateStr) {
  pendingDates[dateStr] = true;
  savePending();
  setStatus("بيتحفظ…", "busy");

  clearTimeout(pushTimer);
  pushTimer = setTimeout(function () { flushPending(); }, 700);
}

// محاولة رفع كل شوية لو فيه حاجة مستنية
function startRetryLoop() {
  if (retryTimer) return;
  retryTimer = setInterval(function () {
    if (!currentUser) return;
    if (Object.keys(pendingDates).length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    flushPending();
  }, 20000);
}

/* ---------- 5) قراءة وكتابة الحقول ---------- */

// نكتب قيمة في مكانها جوه اليوم، زي journal.mood
function setByPath(obj, path, value) {
  var parts = path.split(".");
  var target = obj;
  for (var i = 0; i < parts.length - 1; i++) {
    if (!target[parts[i]]) target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

// نقرأ قيمة من اليوم، زي journal.mood
function getByPath(obj, path) {
  var parts = path.split(".");
  var target = obj;
  for (var i = 0; i < parts.length; i++) {
    if (target === undefined || target === null) return "";
    target = target[parts[i]];
  }
  return target === undefined || target === null ? "" : target;
}

// نعرض بيانات اليوم على الشاشة (الحقول اللي فيها data-path)
function fillInputs() {
  var fields = document.querySelectorAll("[data-path]");
  fields.forEach(function (el) {
    var value = getByPath(currentDay, el.getAttribute("data-path"));
    if (el.type === "checkbox") {
      el.checked = Boolean(value);
    } else {
      el.value = value;
    }
  });
}

// نقرأ اللي المستخدمة كتبته من الشاشة ونحطه في اليوم
function readInputs() {
  var fields = document.querySelectorAll("[data-path]");
  fields.forEach(function (el) {
    var path = el.getAttribute("data-path");
    if (el.type === "checkbox") {
      setByPath(currentDay, path, el.checked);
    } else {
      setByPath(currentDay, path, el.value);
    }
  });

  // جلسات المذاكرة بتتقرأ من الكروت اللي في الشاشة
  var cards = document.querySelectorAll(".session");
  var sessions = [];
  cards.forEach(function (card) {
    var session = emptySession();
    card.querySelectorAll("[data-key]").forEach(function (el) {
      var key = el.getAttribute("data-key");
      session[key] = el.type === "checkbox" ? el.checked : el.value;
    });
    sessions.push(session);
  });
  currentDay.sessions = sessions;
}

/* ---------- 6) نتيجة اليوم من 24 ---------- */

/*
  دي نفس فورمولا نوشن «⚙️ حساب العادات»:
  فيه 24 بند، كل بند بيتحسب صح أو غلط.
  والفرق الوحيد: كل «عذر شرعي» في الفروض أو السنن
  بيتشال من الأصل (24) عشان مايتحسبش عليكي.
*/
function computeScore(day) {
  var j = day.journal;
  var sp = day.spiritual;
  var h = day.habits;

  // الفرض بيتحسب لو اتسجل، ومش "مفيش"، ومش "عذر شرعي"
  function prayed(value) {
    return value !== "" && value !== "مفيش" && value !== "عذر شرعي";
  }

  // السنة بتتحسب بس لو "صليتها"
  function sunnahDone(value) {
    return value === "صليتها";
  }

  // الـ 24 بند بالترتيب
  var slots = [
    j.wokeOnTime,                        // 1  صحيت في ميعادي
    j.sleptOnTime,                       // 2  نمت في ميعادي
    h.englishStudied,                    // 3  ذاكرت إنجلش
    j.solvedProblem,                     // 4  حل مشكلة
    j.read,                              // 5  قراءة
    j.wroteJournal,                      // 6  كتبت يومياتي
    sp.quranRead,                        // 7  قرأت قرآن
    sp.quranMemorized,                   // 8  حفظت قرآن
    sp.quranRevised,                     // 9  راجعت قرآن
    prayed(sp.fajr),                     // 10 الفجر
    sunnahDone(sp.sunnahFajr),           // 11 سنة الفجر
    prayed(sp.dhuhr),                    // 12 الظهر
    sunnahDone(sp.sunnahBeforeDhuhr),    // 13 سنة قبل الظهر
    sunnahDone(sp.sunnahAfterDhuhr),     // 14 سنة بعد الظهر
    prayed(sp.asr),                      // 15 العصر
    prayed(sp.maghrib),                  // 16 المغرب
    sunnahDone(sp.sunnahMaghrib),        // 17 سنة المغرب
    prayed(sp.isha),                     // 18 العشاء
    sunnahDone(sp.sunnahIsha),           // 19 سنة العشاء
    sp.morningAdhkar,                    // 20 أذكار الصباح
    sp.eveningAdhkar,                    // 21 أذكار المساء
    Number(j.water) >= 8,                // 22 مية 8 كبايات
    Number(j.movement) > 0,              // 23 حركة
    j.socialFree                         // 24 سوشيال فري
  ];

  var done = slots.filter(Boolean).length;

  // عدد الأعذار الشرعية في الفروض والسنن العشرة
  var excuseFields = [
    sp.fajr, sp.sunnahFajr,
    sp.dhuhr, sp.sunnahBeforeDhuhr, sp.sunnahAfterDhuhr,
    sp.asr, sp.maghrib, sp.sunnahMaghrib,
    sp.isha, sp.sunnahIsha
  ];
  var excuses = excuseFields.filter(function (v) {
    return v === "عذر شرعي";
  }).length;

  var total = 24 - excuses;              // الأصل بعد ما نشيل الأعذار
  var percent = total > 0 ? Math.round((done / total) * 100) : 0;

  return { done: done, total: total, percent: percent, excuses: excuses };
}

// نحدّث كارت النتيجة على الشاشة
function updateScore() {
  if (!currentDay) return;
  var score = computeScore(currentDay);

  document.getElementById("scoreDone").textContent = score.done;
  document.getElementById("scoreTotal").textContent = score.total;
  document.getElementById("scoreBar").style.width = score.percent + "%";

  var note = "لسه ما بدأتيش النهارده";
  if (score.done > 0) {
    note = "خلصتي " + score.done + " من " + score.total + " يعني " + score.percent + "%";
  }
  if (score.excuses > 0) {
    note += " (" + score.excuses + " عذر شرعي اتشال من الأصل)";
  }
  document.getElementById("scoreNote").textContent = note;
}

/* ---------- 7) جلسات المذاكرة ---------- */

// نرسم كروت الجلسات
function renderSessions() {
  var list = document.getElementById("sessionsList");
  list.innerHTML = "";

  if (!currentDay || currentDay.sessions.length === 0) {
    list.innerHTML = '<p class="hint">لسه مفيش جلسات النهارده. اضغطي «جلسة جديدة».</p>';
    return;
  }

  currentDay.sessions.forEach(function (session, index) {
    var card = document.createElement("div");
    card.className = "session";

    card.innerHTML =
      '<div class="session-head">' +
        '<span class="session-title">جلسة ' + (index + 1) + "</span>" +
        '<button type="button" class="btn-delete" data-delete="' + index + '">مسح</button>' +
      "</div>" +

      '<label class="field">' +
        '<span class="label">اسم الجلسة</span>' +
        '<input type="text" data-key="title" placeholder="مثلاً: مراجعة Flexbox">' +
      "</label>" +

      '<div class="grid-2">' +
        '<label class="field">' +
          '<span class="label">المادة</span>' +
          '<input type="text" data-key="subject" placeholder="Front End / English / AI">' +
        "</label>" +
        '<label class="field">' +
          '<span class="label">المشروع</span>' +
          '<input type="text" data-key="project" placeholder="اسم المشروع">' +
        "</label>" +
      "</div>" +

      '<label class="field">' +
        '<span class="label">ذاكرت قد إيه</span>' +
        '<input type="text" data-key="duration" placeholder="مثلاً: ساعتين ونص">' +
      "</label>" +

      '<label class="field">' +
        '<span class="label">ذاكرت إيه</span>' +
        '<textarea rows="2" data-key="studiedWhat"></textarea>' +
      "</label>" +

      '<label class="field">' +
        '<span class="label">فهمت إيه</span>' +
        '<textarea rows="2" data-key="understood"></textarea>' +
      "</label>" +

      '<label class="field">' +
        '<span class="label">أراجع إيه</span>' +
        '<textarea rows="2" data-key="toReview"></textarea>' +
      "</label>" +

      '<label class="check">' +
        '<input type="checkbox" data-key="needsReview">' +
        "<span>محتاج مراجعة</span>" +
      "</label>";

    // نحط القيم المحفوظة جوه الكارت
    card.querySelectorAll("[data-key]").forEach(function (el) {
      var key = el.getAttribute("data-key");
      if (el.type === "checkbox") {
        el.checked = Boolean(session[key]);
      } else {
        el.value = session[key] || "";
      }
    });

    list.appendChild(card);
  });
}

/* ---------- 8) رسم اليوم كله ---------- */

function renderDay() {
  document.getElementById("dateInput").value = currentDate;
  fillInputs();
  renderSessions();
  updateScore();
}

// نغيّر اليوم اللي فاتحينه
function goToDate(dateStr) {
  currentDate = dateStr;
  currentDay = mergeDay(allDays[dateStr]);
  renderDay();
}

/* ---------- 9) الأحداث (لما تحصل حاجة) ---------- */

// أي كتابة أو تغيير في أي حقل: نقرأ، نحفظ على الجهاز، ونحدّث النتيجة
function handleEdit(event) {
  var el = event.target;
  var isField = el.hasAttribute && (el.hasAttribute("data-path") || el.hasAttribute("data-key"));
  if (!isField || !currentUser) return;

  readInputs();
  allDays[currentDate] = currentDay;
  saveCache();                          // على الجهاز فورًا
  schedulePush(currentDate);            // وبعد لحظة على السحابة
  updateScore();
}

// التابات (الجورنال / الروحاني / المذاكرة)
function initTabs() {
  var tabs = document.querySelectorAll(".tab");
  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      tabs.forEach(function (t) { t.classList.remove("is-active"); });
      document.querySelectorAll(".panel").forEach(function (p) {
        p.classList.remove("is-active");
      });
      tab.classList.add("is-active");
      document.getElementById("panel-" + tab.getAttribute("data-tab")).classList.add("is-active");
    });
  });
}

// زرار جلسة جديدة
function initAddSession() {
  document.getElementById("addSessionBtn").addEventListener("click", function () {
    if (!currentDay) return;
    currentDay.sessions.push(emptySession());
    allDays[currentDate] = currentDay;
    saveCache();
    schedulePush(currentDate);
    renderSessions();
    updateScore();
  });
}

// زرار مسح جلسة
function initDeleteSession() {
  document.getElementById("sessionsList").addEventListener("click", function (event) {
    var btn = event.target.closest("[data-delete]");
    if (!btn || !currentDay) return;
    var index = Number(btn.getAttribute("data-delete"));
    currentDay.sessions.splice(index, 1);
    allDays[currentDate] = currentDay;
    saveCache();
    schedulePush(currentDate);
    renderSessions();
    updateScore();
  });
}

// التنقل بين الأيام
function initDateNav() {
  document.getElementById("dateInput").addEventListener("change", function (event) {
    if (event.target.value) goToDate(event.target.value);
  });

  document.getElementById("prevDayBtn").addEventListener("click", function () {
    goToDate(shiftDate(currentDate, -1));
  });

  document.getElementById("nextDayBtn").addEventListener("click", function () {
    goToDate(shiftDate(currentDate, 1));
  });

  document.getElementById("todayBtn").addEventListener("click", function () {
    goToDate(todayString());
  });
}

/* ---------- 10) شاشة الدخول ---------- */

var authMode = "signin";

// نترجم رسايل Supabase لرسايل مفهومة
function arabicAuthError(error) {
  var msg = (error && error.message) || "";
  var code = (error && (error.code || error.error_code)) || "";

  if (/invalid login credentials/i.test(msg)) return "الإيميل أو الباسورد غلط. جرّبي تاني.";
  if (/email not confirmed/i.test(msg)) return "لازم تأكدي الإيميل الأول من اللينك اللي بعتناه على بريدك، وبعدها سجّلي دخول.";
  if (/user already registered/i.test(msg)) return "الإيميل ده معمول بيه حساب قبل كده. روحي على «تسجيل الدخول».";
  if (/password should be at least/i.test(msg)) return "الباسورد لازم ٦ حروف أو أرقام على الأقل.";
  if (/unable to validate email|invalid email/i.test(msg)) return "الإيميل ده شكله مش مظبوط، راجعيه.";
  if (/rate limit|too many/i.test(msg)) return "حاولتي كتير في وقت قصير. استني شوية وجرّبي تاني.";
  if (/signups? (are )?not allowed|signup is disabled/i.test(msg)) return "التسجيل مقفول على المشروع دلوقتي.";
  if (/failed to fetch|network|load failed|fetch/i.test(msg)) return "مش قادر أوصل للسيرفر. اتأكدي إن النت شغال وجرّبي تاني.";
  if (code) return "حصلت مشكلة: " + msg;
  return msg || "حصلت مشكلة، جرّبي تاني.";
}

function setAuthMsg(text, ok) {
  var el = document.getElementById("authMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "auth-msg" + (ok ? " is-ok" : "");
}

function setAuthBusy(busy) {
  var btn = document.getElementById("authSubmit");
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? "لحظة…" : (authMode === "signup" ? "أعملي حساب" : "دخول");
}

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll(".auth-tab").forEach(function (tab) {
    tab.classList.toggle("is-active", tab.getAttribute("data-auth-tab") === mode);
  });
  document.getElementById("authSubmit").textContent = mode === "signup" ? "أعملي حساب" : "دخول";
  document.getElementById("authHint").textContent = mode === "signup"
    ? "اختاري إيميل وباسورد (٦ حروف على الأقل). هتلاقي كل حاجة محفوظة باسمك."
    : "لو عندك حساب بالفعل، اكتبي إيميلك والباسورد واضغطي «دخول».";
  setAuthMsg("");
}

function initAuth() {
  document.querySelectorAll(".auth-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      setAuthMode(tab.getAttribute("data-auth-tab"));
    });
  });

  document.getElementById("authForm").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!db) {
      setAuthMsg("الصفحة لسه بتحمّل، استني لحظة وجرّبي تاني.");
      return;
    }

    var email = (document.getElementById("authEmail").value || "").trim();
    var password = document.getElementById("authPassword").value || "";

    if (!email || !password) {
      setAuthMsg("اكتبي الإيميل والباسورد.");
      return;
    }
    if (password.length < 6) {
      setAuthMsg("الباسورد لازم ٦ حروف أو أرقام على الأقل.");
      return;
    }

    setAuthBusy(true);
    setAuthMsg("");

    var request = authMode === "signup"
      ? db.auth.signUp({ email: email, password: password })
      : db.auth.signInWithPassword({ email: email, password: password });

    request
      .then(function (res) {
        if (res.error) {
          setAuthBusy(false);
          setAuthMsg(arabicAuthError(res.error));
          return;
        }
        // حساب جديد ومحتاج تأكيد إيميل: مفيش session لسه
        if (authMode === "signup" && !(res.data && res.data.session)) {
          setAuthBusy(false);
          setAuthMode("signin");
          setAuthMsg("بعتنالك إيميل تأكيد على " + email + ". افتحي الإيميل واضغطي على اللينك، وبعدها سجّلي دخول من هنا.", true);
          return;
        }
        // نجح: onAuthStateChange هو اللي هيفتح التطبيق
        setAuthBusy(false);
      })
      .catch(function (err) {
        setAuthBusy(false);
        setAuthMsg(arabicAuthError(err));
      });
  });

  document.getElementById("signOutBtn").addEventListener("click", function () {
    if (!db) return;
    flushPending().then(function () {
      return db.auth.signOut();
    }).then(function () {
      signOutLocal();
    }).catch(function () {
      signOutLocal();
    });
  });
}

function signOutLocal() {
  accountLoadFor = null;
  currentUser = null;
  allDays = {};
  pendingDates = {};
  currentDay = null;
  cloudLoaded = false;
  document.getElementById("authPassword").value = "";
  setAuthMsg("");
  document.body.classList.add("auth-mode");
}

/* ---------- 11) فتح الجلسة وتحميل البيانات ---------- */

function showApp() {
  document.body.classList.remove("auth-mode");
}

// نحمّل بيانات الحساب: السحابة هي الأصل، والنسخة المحلية بتغلب في الأيام اللي لسه ما اترفعتش
function loadAccount(session) {
  if (accountLoadFor === session.user.id) return Promise.resolve();
  accountLoadFor = session.user.id;

  currentUser = session.user;
  document.getElementById("userEmail").textContent = currentUser.email || "";
  document.getElementById("userEmail").title = currentUser.email || "";

  allDays = loadCache();
  pendingDates = loadPending();

  setStatus("بنحمّل بياناتك…", "busy");

  return fetchCloudDays()
    .then(function (rows) {
      var cloud = {};
      rows.forEach(function (row) {
        if (row && row.entry_date) {
          cloud[row.entry_date] = mergeDay(row.data);
        }
      });

      var merged = {};
      Object.keys(cloud).forEach(function (d) {
        merged[d] = cloud[d];
      });

      // أيام على الجهاز: اللي مستنية رفع تفضل زي ما هي،
      // واللي مش موجودة في السحابة خالص (رفع فشل قبل كده) نرفعها برضه
      Object.keys(allDays).forEach(function (d) {
        if (pendingDates[d] || !cloud[d]) {
          merged[d] = mergeDay(allDays[d]);
          pendingDates[d] = true;
        }
      });

      allDays = merged;
      cloudLoaded = true;

      // أول مرة تسجل دخول: نستورد بيانات النسخة الأولى لو السحابة فاضية
      var legacy = Object.keys(cloud).length === 0 ? readLegacyDays() : null;
      if (legacy) {
        Object.keys(legacy).forEach(function (d) {
          if (!allDays[d]) allDays[d] = mergeDay(legacy[d]);
          pendingDates[d] = true;
        });
        try { localStorage.removeItem(LEGACY_KEY); } catch (err) {}
      }

      saveCache();
      savePending();

      currentDay = mergeDay(allDays[currentDate]);
      renderDay();
      showApp();

      if (Object.keys(pendingDates).length > 0) {
        setStatus("بنرفع اللي لسه ما اترفعش…", "busy");
        flushPending();
      } else {
        setStatus("كل حاجة متزامنة ✓", "ok");
      }
      accountLoadFor = null;
    })
    .catch(function (err) {
      console.warn("تحميل البيانات من السحابة فشل", err);
      cloudLoaded = false;
      // بنكمل بالنسخة اللي على الجهاز، ومفيش حاجة بتضيع
      currentDay = mergeDay(allDays[currentDate]);
      renderDay();
      showApp();
      setStatus("مفيش نت دلوقتي — بتشوفي النسخة اللي على الجهاز، وأي تعديل هيتحفظ هنا ويتزامن أول ما النت يرجع.", "offline");
      accountLoadFor = null;
      startRetryLoop();
    });
}

// لو رجعت من لينك فيه مشكلة (تأكيد إيميل قديم مثلًا)
function showUrlAuthError() {
  var search = window.location.search || "";
  var hash = window.location.hash || "";
  var text = "";

  if (search.indexOf("error_description=") !== -1) {
    text = decodeURIComponent(search.split("error_description=")[1].split("&")[0]).replace(/\+/g, " ");
  } else if (hash.indexOf("error_description=") !== -1) {
    text = decodeURIComponent(hash.split("error_description=")[1].split("&")[0]).replace(/\+/g, " ");
  }

  if (text) setAuthMsg("لينك التأكيد مش شغال: " + text);
}

/* ---------- 12) البداية ---------- */

function init() {
  initTabs();
  initAddSession();
  initDeleteSession();
  initDateNav();
  initAuth();

  // أي كتابة أو تغيير في الصفحة كلها
  document.addEventListener("input", handleEdit);
  document.addEventListener("change", handleEdit);

  window.addEventListener("online", function () {
    if (currentUser) {
      setStatus("النت رجع — بنزامن…", "busy");
      flushPending();
    }
  });

  window.addEventListener("offline", function () {
    if (currentUser) setStatus("النت قطع — تعديلاتك بتتحفظ على الجهاز، وهنرفعها أول ما يرجع.", "offline");
  });

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    setAuthMsg("مكتبة Supabase ماحملتش. اتأكدي إن النت شغال واعملي تحديث للصفحة.");
    return;
  }

  db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  showUrlAuthError();

  // أول ما الصفحة تفتح: نشوف فيه جلسة محفوظة ولا لأ
  db.auth.getSession()
    .then(function (res) {
      var session = res && res.data ? res.data.session : null;
      if (session && session.user) {
        return loadAccount(session);
      }
      document.body.classList.add("auth-mode");
      return null;
    })
    .catch(function (err) {
      console.warn("قراءة الجلسة فشلت", err);
      document.body.classList.add("auth-mode");
    });

  // أي تغيير في حالة الدخول (دخول / خروج / تجديد الجلسة)
  db.auth.onAuthStateChange(function (event, session) {
    // بنأجل الشغل شوية لأن Supabase ماينفعش نستدعيه جوه الكول باك نفسه
    setTimeout(function () {
      if (session && session.user) {
        if (!currentUser || currentUser.id !== session.user.id) {
          loadAccount(session);
        }
      } else if (currentUser) {
        signOutLocal();
      }
    }, 0);
  });

  startRetryLoop();
}

init();

/* =========================================================
   إضافات التصميم الجديد — عنوان الصفحة ولوحة «الرئيسية»
   ---------------------------------------------------------
   كل اللي تحت ده قراءة بس. بيقرأ من نفس currentDay ونفس
   computeScore اللي فوق. مفيش أي تغيير في: الحفظ، الرفع
   للسحابة، الدخول، الفورمولا من 24، ولا أي خانة من الخانات.
   ========================================================= */

var OWNER_NAME = "تسنيم";

var PAGE_META = {
  dashboard: ["الرئيسية", "ملخص يومك في نظرة"],
  journal: ["الجورنال", "إحساسك وأولوياتك وعاداتك"],
  spiritual: ["الروحاني", "الصلوات والسنن والأذكار والقرآن"],
  study: ["المذاكرة", "جلسات المذاكرة وتفاصيلها"]
};

var PRAYER_NAMES = ["الفجر", "الظهر", "العصر", "المغرب", "العشاء"];

var HABIT_NAMES = [
  "صحيت في ميعادي",
  "نمت في ميعادي",
  "قراءة",
  "حل مشكلة",
  "كتبت يومياتي",
  "سوشيال فري",
  "ذاكرت إنجلش",
  "مية 8 كبايات",
  "حركة"
];

function setText(id, text) {
  var el = document.getElementById(id);
  if (el) el.textContent = text;
}

function updatePageTitle(tabName) {
  var meta = PAGE_META[tabName] || PAGE_META.dashboard;
  setText("pageTitle", meta[0]);
  setText("pageSubtitle", meta[1]);
}

// «الاثنين 14 ديسمبر 2026» — بأرقام لاتينية عشان تبقى زي نتيجة اليوم
function dashboardDateLabel(dateStr) {
  var parts = String(dateStr || "").split("-");
  if (parts.length !== 3) return "";
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    }).format(d);
  } catch (err) {
    return String(dateStr);
  }
}

function greetingWord() {
  var h = new Date().getHours();
  return h < 12 ? "صباح الخير" : "مساء الخير";
}

// نضبط البيل والشرطة والنوتة بتاعة كارت في الداشبورد
function setDashCard(prefix, done, total, note) {
  var pill = document.getElementById(prefix + "Pill");
  var bar = document.getElementById(prefix + "Bar");
  var noteEl = document.getElementById(prefix + "Note");

  if (pill) pill.textContent = String(done) + "/" + String(total);
  if (bar) bar.style.width = (total > 0 ? Math.round((done / total) * 100) : 0) + "%";
  if (noteEl) noteEl.textContent = note;
}

function renderDashPriorities(day) {
  var list = document.getElementById("dashPriorities");
  if (!list) return;

  list.innerHTML = "";

  var journal = day && day.journal ? day.journal : null;
  var items = [];

  if (journal) {
    [1, 2, 3].forEach(function (i) {
      var text = String(journal["priority" + i] || "").trim();
      if (text) items.push({ text: text, done: Boolean(journal["done" + i]) });
    });
  }

  if (items.length === 0) {
    var empty = document.createElement("li");
    empty.className = "dash-empty";
    empty.textContent = "لسه مفيش أولويات مكتوبة النهارده — اكتبي أهم 3 حاجات.";
    list.appendChild(empty);
    return;
  }

  items.forEach(function (item) {
    var li = document.createElement("li");
    if (item.done) li.className = "is-done";

    var box = document.createElement("span");
    box.className = "dash-pri-box";
    box.setAttribute("aria-hidden", "true");
    box.textContent = "✓";

    var text = document.createElement("span");
    text.className = "dash-pri-text";
    text.textContent = item.text;

    li.appendChild(box);
    li.appendChild(text);
    list.appendChild(li);
  });
}

// نفس منطق الفورمولا بالظبط، بس للعرض في الداشبورد
function dashboardCounts(day) {
  var j = day.journal || {};
  var sp = day.spiritual || {};
  var h = day.habits || {};

  function prayed(v) {
    return v !== "" && v !== "مفيش" && v !== "عذر شرعي";
  }

  function sunnahDone(v) {
    return v === "صليتها";
  }

  var habitSlots = [
    j.wokeOnTime, j.sleptOnTime, j.read, j.solvedProblem,
    j.wroteJournal, j.socialFree, h.englishStudied,
    Number(j.water) >= 8, Number(j.movement) > 0
  ];

  var prayers = [sp.fajr, sp.dhuhr, sp.asr, sp.maghrib, sp.isha];
  var sunnahs = [
    sp.sunnahFajr, sp.sunnahBeforeDhuhr, sp.sunnahAfterDhuhr,
    sp.sunnahMaghrib, sp.sunnahIsha
  ];
  var adhkar = [
    sp.morningAdhkar, sp.eveningAdhkar,
    sp.quranRead, sp.quranMemorized, sp.quranRevised
  ];

  var missingHabits = [];
  habitSlots.forEach(function (value, i) {
    if (!value) missingHabits.push(HABIT_NAMES[i]);
  });

  var remainingPrayers = [];
  prayers.forEach(function (value, i) {
    if (!prayed(value) && value !== "عذر شرعي") remainingPrayers.push(PRAYER_NAMES[i]);
  });

  var prayersDone = prayers.filter(prayed).length;
  var sunnahsDone = sunnahs.filter(sunnahDone).length;
  var adhkarDone = adhkar.filter(Boolean).length;
  var excuses = prayers.concat(sunnahs).filter(function (v) {
    return v === "عذر شرعي";
  }).length;

  var sessions = Array.isArray(day.sessions) ? day.sessions : [];
  var needsReview = sessions.filter(function (s) {
    return s && s.needsReview;
  }).length;

  return {
    habitsDone: habitSlots.filter(Boolean).length,
    habitsTotal: habitSlots.length,
    missingHabits: missingHabits,
    prayersDone: prayersDone,
    sunnahsDone: sunnahsDone,
    adhkarDone: adhkarDone,
    remainingPrayers: remainingPrayers,
    spiritualDone: prayersDone + sunnahsDone + adhkarDone,
    spiritualTotal: 15 - excuses,
    excuses: excuses,
    sessions: sessions,
    needsReview: needsReview
  };
}

function renderDashboard() {
  if (!document.getElementById("dashDate")) return;

  var day = (typeof currentDay !== "undefined" && currentDay) ? currentDay : null;
  var dateStr = (typeof currentDate !== "undefined" && currentDate) ? currentDate : "";

  setText("dashDate", dashboardDateLabel(dateStr));
  setText("dashGreeting", greetingWord() + " يا " + OWNER_NAME);

  if (!day) {
    setText("dashSummary", "لسه ما بدأتيش النهارده — أول خطوة صغيرة وتبدأي ♡");
    renderDashPriorities(null);
    setDashCard("dashHabits", 0, 9, "لسه مفيش حاجة مسجلة النهارده.");
    setDashCard("dashSpiritual", 0, 15, "لسه مفيش صلوات متسجلة النهارده.");
    setDashCard("dashStudy", 0, 0, "لسه مفيش جلسات مذاكرة النهارده.");
    return;
  }

  // 1) جملة الملخص جنب الترحيب
  var score = computeScore(day);
  var summary;
  if (score.done === 0) {
    summary = "لسه ما بدأتيش النهارده — أول خطوة صغيرة وتبدأي ♡";
  } else {
    summary = "خلصتي " + score.done + " من " + score.total + " بنود النهارده (" + score.percent + "%)";
    if (score.excuses > 0) summary += " بعد ما اتشال " + score.excuses + " عذر شرعي";
  }
  setText("dashSummary", summary);

  // 2) أولويات اليوم
  renderDashPriorities(day);

  var counts = dashboardCounts(day);

  // 3) عادات اليوم
  var habitsNote;
  if (counts.habitsDone === counts.habitsTotal) {
    habitsNote = "كل عادات اليوم خلصت ♡";
  } else if (counts.habitsDone === 0) {
    habitsNote = "لسه مفيش عادات متسجلة النهارده.";
  } else {
    habitsNote = "فاضل " + (counts.habitsTotal - counts.habitsDone) + ": " +
      counts.missingHabits.slice(0, 3).join("، ") +
      (counts.missingHabits.length > 3 ? " وكمان " + (counts.missingHabits.length - 3) : "");
  }
  setDashCard("dashHabits", counts.habitsDone, counts.habitsTotal, habitsNote);

  // 4) الروحاني
  var spiritualNote = "صلوات " + counts.prayersDone + " · سنن " + counts.sunnahsDone +
    " · أذكار وقرآن " + counts.adhkarDone;
  if (counts.remainingPrayers.length > 0) {
    spiritualNote += " — فاضل: " + counts.remainingPrayers.join("، ");
  } else if (counts.prayersDone > 0) {
    spiritualNote += " — الصلوات كاملة ♡";
  }
  if (counts.excuses > 0) {
    spiritualNote += " (من غير " + counts.excuses + " عذر شرعي)";
  }
  setDashCard("dashSpiritual", counts.spiritualDone, counts.spiritualTotal, spiritualNote);

  // 5) المذاكرة
  var studyNote;
  if (counts.sessions.length === 0) {
    studyNote = "لسه مفيش جلسات النهارده — اضغطي «جلسة مذاكرة» وابدأي.";
  } else {
    var subjects = [];
    counts.sessions.forEach(function (s) {
      var subject = s && s.subject ? String(s.subject).trim() : "";
      if (subject && subjects.indexOf(subject) === -1) subjects.push(subject);
    });
    studyNote = counts.sessions.length + (counts.sessions.length === 1 ? " جلسة" : " جلسات");
    if (subjects.length > 0) studyNote += " · " + subjects.slice(0, 3).join("، ");
    if (counts.needsReview > 0) studyNote += " · " + counts.needsReview + " محتاجة مراجعة";
  }
  setDashCard("dashStudy", counts.sessions.length, 0, studyNote);
  var studyPill = document.getElementById("dashStudyPill");
  if (studyPill) studyPill.textContent = String(counts.sessions.length);
}

function initDashboard() {
  // كل زرار قسم: نغيّر عنوان الصفحة ونحدّث الداشبورد
  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      updatePageTitle(tab.getAttribute("data-tab"));
      setTimeout(renderDashboard, 0);
    });
  });

  // أزرار الشورت كت: بتضغط على تاب القسم نفسه
  document.querySelectorAll("[data-goto]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = document.querySelector('.tab[data-tab="' + btn.getAttribute("data-goto") + '"]');
      if (target) target.click();
    });
  });

  // أي تعديل في أي خانة: نحدّث أرقام الداشبورد
  document.addEventListener("input", renderDashboard);
  document.addEventListener("change", renderDashboard);

  renderDashboard();
}

// نلفّ renderDay عشان الداشبورد يتحدّث مع تغيير اليوم أو تحميل البيانات
if (typeof renderDay === "function") {
  var baseRenderDay = renderDay;
  renderDay = function () {
    baseRenderDay();
    renderDashboard();
  };
}

initDashboard();
