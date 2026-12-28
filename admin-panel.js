(() => {
  if (new URLSearchParams(window.location.search).get("admin") !== "1") return;

  const API_BASE = "https://anaswah20011.pythonanywhere.com";
  const KEY_STORAGE = "cr_admin_key";
  let pollTimer = null;
  let expectedAfterMs = 0;
  let waitStartedMs = 0;

  const style = document.createElement("style");
  style.textContent = `
    #cr-admin-panel {
      position: fixed; bottom: 16px; left: 16px; z-index: 99999;
      width: min(370px, calc(100vw - 32px));
      background: #0f172a; color: #e2e8f0; border: 1px solid #334155;
      border-radius: 12px; padding: 14px; font-family: system-ui, sans-serif;
      font-size: 13px; box-shadow: 0 18px 40px rgba(0,0,0,0.45);
      direction: rtl; text-align: right;
    }
    #cr-admin-panel * { box-sizing: border-box; }
    #cr-admin-panel .cr-hd {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 10px; font-weight: 700; font-size: 14px;
    }
    #cr-admin-panel button, #cr-admin-panel input[type="password"] {
      border-radius: 8px; border: 1px solid #475569; font: inherit;
    }
    #cr-admin-panel input[type="password"] {
      width: 100%; padding: 7px 10px; background: #1e293b; color: #f8fafc;
      margin-bottom: 8px;
    }
    #cr-admin-panel .cr-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
    #cr-admin-panel button {
      padding: 7px 11px; cursor: pointer; background: #1e293b; color: #f8fafc;
    }
    #cr-admin-panel button.cr-primary {
      background: #2563eb; border-color: #2563eb; font-weight: 600; flex: 1;
    }
    #cr-admin-panel button.cr-close {
      padding: 2px 8px; background: transparent; border-color: #334155;
    }
    #cr-admin-panel button:disabled { opacity: 0.55; cursor: not-allowed; }
    #cr-admin-panel label.cr-chk {
      display: flex; align-items: center; gap: 6px; margin-bottom: 10px;
      font-size: 12px; color: #cbd5e1; cursor: pointer;
    }
    #cr-admin-panel .cr-log {
      background: #020617; border: 1px solid #1e293b; border-radius: 8px;
      padding: 9px; font-size: 12px; line-height: 1.55; white-space: pre-wrap;
      max-height: 220px; overflow: auto;
    }
    #cr-admin-panel a { color: #60a5fa; text-decoration: none; }
  `;
  document.head.appendChild(style);

  const panel = document.createElement("div");
  panel.id = "cr-admin-panel";

  const hd = document.createElement("div");
  hd.className = "cr-hd";
  const title = document.createElement("span");
  title.textContent = "لوحة تحديث البيانات (أدمن)";
  const closeBtn = document.createElement("button");
  closeBtn.className = "cr-close";
  closeBtn.textContent = "×";
  closeBtn.onclick = () => { stopPolling(); panel.remove(); };
  hd.append(title, closeBtn);

  const keyInput = document.createElement("input");
  keyInput.type = "password";
  keyInput.placeholder = "أدخل ADMIN_KEY";
  keyInput.value = localStorage.getItem(KEY_STORAGE) || "";

  const keyRow = document.createElement("div");
  keyRow.className = "cr-row";
  const saveKeyBtn = document.createElement("button");
  saveKeyBtn.textContent = "حفظ المفتاح";
  const clearKeyBtn = document.createElement("button");
  clearKeyBtn.textContent = "مسح";
  const statusBtn = document.createElement("button");
  statusBtn.textContent = "فحص الحالة";
  keyRow.append(saveKeyBtn, clearKeyBtn, statusBtn);

  const chkLabel = document.createElement("label");
  chkLabel.className = "cr-chk";
  const forceChk = document.createElement("input");
  forceChk.type = "checkbox";
  const chkText = document.createElement("span");
  chkText.textContent = "إعادة فحص الإكسير لكل البطاقات من جديد";
  chkLabel.append(forceChk, chkText);

  const actionRow = document.createElement("div");
  actionRow.className = "cr-row";
  const syncBtn = document.createElement("button");
  syncBtn.className = "cr-primary";
  syncBtn.textContent = "تحديث بيانات الموقع الآن";
  actionRow.append(syncBtn);

  const logBox = document.createElement("div");
  logBox.className = "cr-log";
  logBox.textContent = keyInput.value ? "جاهز. اضغط فحص الحالة أو تحديث الآن." : "أدخل ADMIN_KEY واحفظه أولًا.";

  const linkWrap = document.createElement("div");
  linkWrap.style.marginTop = "6px";
  linkWrap.style.fontSize = "12px";

  panel.append(hd, keyInput, keyRow, chkLabel, actionRow, logBox, linkWrap);
  document.body.appendChild(panel);

  function getKey() {
    return (localStorage.getItem(KEY_STORAGE) || keyInput.value || "").trim();
  }

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function schedulePoll(ms = 6000) {
    stopPolling();
    pollTimer = setTimeout(() => fetchStatus(), ms);
  }

  function setRunLink(url) {
    linkWrap.textContent = "";
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "فتح سجل العملية على GitHub ↗";
    linkWrap.appendChild(a);
  }

  function formatReport(report) {
    if (!report) return "التقرير: غير متاح بعد.";
    const lines = [];
    lines.push(`آخر تقرير محفوظ: ${report.status || "-"} (${report.updatedAt || "-"})`);
    if (report.counts) {
      const c = report.counts;
      lines.push(`البطاقات: ${c.baseCards} | Evo: ${c.evos} | Hero: ${c.heroes} | خصائص: ${c.properties} | أعلام: ${c.flags}`);
    }
    if (typeof report.elixirResolved === "number") {
      lines.push(`إكسير محلول: ${report.elixirResolved} | ناقص: ${report.elixirMissingCount ?? 0}`);
    }
    if (report.diff && !report.diff.isInitial) {
      const d = report.diff;
      const summary = [
        d.addedCards?.length ? `+بطاقات: ${d.addedCards.join(", ")}` : "",
        d.removedCards?.length ? `-بطاقات: ${d.removedCards.join(", ")}` : "",
        d.addedEvos?.length ? `+Evo: ${d.addedEvos.join(", ")}` : "",
        d.addedHeroes?.length ? `+Hero: ${d.addedHeroes.join(", ")}` : "",
        d.elixirChanges?.length ? `تغيير إكسير: ${d.elixirChanges.map(x => `${x.card} ${x.from}→${x.to}`).join(", ")}` : "",
      ].filter(Boolean);
      lines.push(summary.length ? `التغييرات:\n${summary.join("\n")}` : "التغييرات: لا يوجد فرق عن النسخة السابقة.");
    }
    if (report.error) lines.push(`الخطأ: ${report.error}`);
    return lines.join("\n");
  }

  async function fetchStatus() {
    const key = getKey();
    if (!key) {
      logBox.textContent = "أدخل ADMIN_KEY أولًا.";
      return;
    }
    try {
      const resp = await fetch(`${API_BASE}/api/admin/sync-status`, {
        headers: { "X-Admin-Key": key },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        stopPolling();
        logBox.textContent = "ADMIN_KEY غير صحيح.";
        return;
      }
      if (!resp.ok) {
        logBox.textContent = `خطأ أثناء فحص الحالة: HTTP ${resp.status}`;
        return;
      }

      const run = data.run;
      setRunLink(run?.runUrl);

      if (expectedAfterMs > 0) {
        const createdMs = run?.createdAt ? Date.parse(run.createdAt) : 0;
        const timedOut = Date.now() - waitStartedMs > 45000;
        if (createdMs < expectedAfterMs && !timedOut) {
          logBox.textContent = "تم إرسال الطلب — بانتظار بدء العملية على GitHub...";
          schedulePoll(5000);
          return;
        }
        expectedAfterMs = 0;
      }

      const header = [];
      if (run) {
        const stateText = run.status === "completed" ? `مكتمل (${run.conclusion || "-"})` : run.status;
        header.push(`حالة GitHub: ${stateText} | المصدر: ${run.event || "-"}`);
      } else if (data.runError) {
        header.push(`تعذّر قراءة حالة GitHub: ${data.runError}`);
      }
      header.push(formatReport(data.report));
      if (run && (run.status === "queued" || run.status === "in_progress")) {
        header.push("\nجاري التحديث بالخلفية... سيتجدد تلقائيًا كل 6 ثوانٍ.");
        schedulePoll(6000);
      } else {
        stopPolling();
      }
      logBox.textContent = header.join("\n");
    } catch (err) {
      logBox.textContent = `خطأ اتصال: ${err.message}`;
    }
  }

  saveKeyBtn.onclick = () => {
    const val = keyInput.value.trim();
    if (!val) return;
    localStorage.setItem(KEY_STORAGE, val);
    logBox.textContent = "تم حفظ المفتاح في هذا المتصفح فقط.";
    fetchStatus();
  };

  clearKeyBtn.onclick = () => {
    stopPolling();
    localStorage.removeItem(KEY_STORAGE);
    keyInput.value = "";
    setRunLink(null);
    logBox.textContent = "تم مسح المفتاح.";
  };

  statusBtn.onclick = () => fetchStatus();

  syncBtn.onclick = async () => {
    const key = getKey();
    if (!key) {
      logBox.textContent = "أدخل ADMIN_KEY واحفظه أولًا.";
      return;
    }
    syncBtn.disabled = true;
    try {
      const resp = await fetch(`${API_BASE}/api/admin/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Key": key,
        },
        body: JSON.stringify({ force_full_refresh: forceChk.checked }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        logBox.textContent = "ADMIN_KEY غير صحيح.";
      } else if (resp.status === 429) {
        logBox.textContent = `انتظر ${data.retryAfterSec || 60} ثانية قبل إعادة التشغيل.`;
      } else if (!resp.ok) {
        logBox.textContent = `فشل إطلاق التحديث: ${data.error || resp.status} ${data.detail || ""}`;
      } else {
        expectedAfterMs = Date.now() - 5000;
        waitStartedMs = Date.now();
        logBox.textContent = "تم إرسال أمر التحديث إلى GitHub Actions — جاري المتابعة...";
        schedulePoll(4000);
      }
    } catch (err) {
      logBox.textContent = `خطأ اتصال: ${err.message}`;
    } finally {
      syncBtn.disabled = false;
    }
  };

  if (keyInput.value) fetchStatus();
})();
