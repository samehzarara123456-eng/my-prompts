(() => {
  const REPO_OWNER = "samehzarara123456-eng";
  const REPO_NAME = "my-prompts";
  const BRANCH = "main";
  const DATA_PATH = "prompts.json";
  const VAULT_PATH = "vault.json";
  const API_FILE_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${DATA_PATH}`;
  const API_REPO_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
  const TOKEN_KEY = "prompt_notebook_gh_token";

  const adminToggleBtn = document.getElementById("admin-toggle-btn");
  const adminAuthPanel = document.getElementById("admin-auth-panel");
  const closeAuthBtn = document.getElementById("close-auth-btn");
  const authForm = document.getElementById("auth-form");
  const passwordInput = document.getElementById("password-input");
  const rememberMeInput = document.getElementById("remember-me");
  const authSubmitBtn = document.getElementById("auth-submit-btn");
  const authError = document.getElementById("auth-error");

  const composerSection = document.getElementById("composer-section");
  const logoutBtn = document.getElementById("logout-btn");
  const form = document.getElementById("prompt-form");
  const titleInput = document.getElementById("prompt-title");
  const tagInput = document.getElementById("prompt-tag");
  const primaryVersionMeta = document.getElementById("primary-version-meta");
  const primaryVersionLabelInput = document.getElementById("prompt-version-label");
  const primaryVersionNoteInput = document.getElementById("prompt-version-note");
  const primaryContentLabel = document.getElementById("primary-content-label");
  const addComposerVersionBtn = document.getElementById("add-composer-version-btn");
  const contentInput = document.getElementById("prompt-content");
  const extraVersionsList = document.getElementById("extra-versions-list");
  const formError = document.getElementById("form-error");
  const publishBtn = document.getElementById("publish-btn");
  const tagSuggestions = document.getElementById("tag-suggestions");

  const controlsBar = document.getElementById("controls-bar");
  const searchInput = document.getElementById("search-input");
  const tagFilters = document.getElementById("tag-filters");
  const promptList = document.getElementById("prompt-list");
  const loadingState = document.getElementById("loading-state");
  const loadError = document.getElementById("load-error");
  const retryBtn = document.getElementById("retry-btn");
  const emptyState = document.getElementById("empty-state");
  const noResults = document.getElementById("no-results");
  const promptCount = document.getElementById("prompt-count");

  const exportBtn = document.getElementById("export-btn");
  const importBtn = document.getElementById("import-btn");
  const importFile = document.getElementById("import-file");
  const toastEl = document.getElementById("toast");

  let prompts = [];
  let fileSha = null;
  let ghToken = loadToken();
  let isLoading = true;
  let hasLoadError = false;
  let isSaving = false;
  let activeTag = "all";
  let searchQuery = "";
  let selectedVersionIds = new Map();
  let editingId = null;
  let editDraft = null;
  let addingVersionForId = null;
  let confirmingDeleteId = null;
  let confirmingDeleteVersionId = null;
  let expandedKeys = new Set();
  let composerExtraVersions = [];
  let toastTimer = null;

  function loadToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  }

  function saveToken(token, remember) {
    ghToken = token;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
      if (token) {
        if (remember) {
          localStorage.setItem(TOKEN_KEY, token);
        } else {
          sessionStorage.setItem(TOKEN_KEY, token);
        }
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  function isAdmin() {
    return Boolean(ghToken);
  }

  function base64ToBytes(base64) {
    const clean = base64.replace(/\s+/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(base64) {
    return new TextDecoder("utf-8").decode(base64ToBytes(base64));
  }

  async function unlockVaultWithPassword(password) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("NO_CRYPTO");
    }

    const res = await fetch(`./${VAULT_PATH}?t=${Date.now()}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error("VAULT_MISSING");
    }

    const vault = await res.json();
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );

    const aesKey = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: base64ToBytes(vault.salt),
        iterations: Number(vault.iterations) || 600000,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );

    try {
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: base64ToBytes(vault.iv) },
        aesKey,
        base64ToBytes(vault.ct)
      );
      return new TextDecoder("utf-8").decode(plainBuf);
    } catch {
      throw new Error("WRONG_PASSWORD");
    }
  }

  function apiHeaders(token) {
    const headers = {
      Accept: "application/vnd.github+json",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  function createId(prefix = "p") {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function defaultVersionLabel(index) {
    return `الإصدار ${index + 1}`;
  }

  function normalizePromptItem(item, forcedId) {
    if (!item || typeof item !== "object") return null;

    const id = forcedId || (typeof item.id === "string" && item.id.trim() ? item.id.trim() : createId());
    const itemCreatedAt = Number(item.createdAt) || Date.now();
    const itemUpdatedAt = Number(item.updatedAt) || itemCreatedAt;

    let versions = [];
    if (Array.isArray(item.versions)) {
      const seenVersionIds = new Set();
      for (const rawVersion of item.versions) {
        if (!rawVersion || typeof rawVersion.content !== "string" || !rawVersion.content.trim()) {
          continue;
        }
        const vCreated = Number(rawVersion.createdAt) || itemCreatedAt;
        const vUpdated = Number(rawVersion.updatedAt) || vCreated;
        let vId = typeof rawVersion.id === "string" && rawVersion.id.trim() ? rawVersion.id.trim() : createId("v");
        if (seenVersionIds.has(vId)) {
          vId = createId("v");
        }
        seenVersionIds.add(vId);

        versions.push({
          id: vId,
          label:
            typeof rawVersion.label === "string" && rawVersion.label.trim()
              ? rawVersion.label.trim()
              : defaultVersionLabel(versions.length),
          note: typeof rawVersion.note === "string" ? rawVersion.note.trim() : "",
          content: rawVersion.content.trim(),
          createdAt: vCreated,
          updatedAt: vUpdated,
        });
      }
    }

    if (versions.length === 0) {
      if (typeof item.content !== "string" || !item.content.trim()) {
        return null;
      }
      versions = [
        {
          id: `${id}_v1`,
          label: defaultVersionLabel(0),
          note: "",
          content: item.content.trim(),
          createdAt: itemCreatedAt,
          updatedAt: itemUpdatedAt,
        },
      ];
    }

    const latestVersion = versions[versions.length - 1];
    const maxUpdated = Math.max(
      itemUpdatedAt,
      ...versions.map((v) => v.updatedAt || v.createdAt || 0)
    );

    return {
      id,
      title: deriveTitle(typeof item.title === "string" ? item.title : "", latestVersion.content),
      tag: typeof item.tag === "string" ? item.tag.trim() : "",
      content: latestVersion.content,
      versions,
      createdAt: itemCreatedAt,
      updatedAt: maxUpdated,
    };
  }

  function normalizePrompts(raw) {
    if (!Array.isArray(raw)) return [];
    const result = [];
    for (const item of raw) {
      const normalized = normalizePromptItem(item);
      if (normalized) {
        result.push(normalized);
      }
    }
    return result;
  }

  async function fetchRemotePrompts() {
    try {
      const res = await fetch(`${API_FILE_URL}?ref=${BRANCH}&t=${Date.now()}`, {
        headers: apiHeaders(ghToken),
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        fileSha = data.sha || null;
        const decoded = decodeBase64Utf8(data.content || "");
        return normalizePrompts(JSON.parse(decoded));
      }

      if (res.status === 404) {
        fileSha = null;
        return [];
      }
    } catch {
      // Fall through to static file fallback
    }

    const fallbackRes = await fetch(`./${DATA_PATH}?t=${Date.now()}`, {
      cache: "no-store",
    });
    if (!fallbackRes.ok) {
      throw new Error(`HTTP ${fallbackRes.status}`);
    }
    const data = await fallbackRes.json();
    return normalizePrompts(data);
  }

  async function refreshFileSha() {
    const res = await fetch(`${API_FILE_URL}?ref=${BRANCH}&t=${Date.now()}`, {
      headers: apiHeaders(ghToken),
      cache: "no-store",
    });
    if (res.status === 404) {
      fileSha = null;
      return null;
    }
    if (!res.ok) {
      throw new Error(`GitHub status ${res.status}`);
    }
    const data = await res.json();
    fileSha = data.sha || null;
    return fileSha;
  }

  async function commitPrompts(nextPrompts, commitMessage) {
    if (!ghToken) {
      throw new Error("NO_TOKEN");
    }

    await refreshFileSha();

    const body = {
      message: commitMessage,
      content: encodeBase64Utf8(JSON.stringify(nextPrompts, null, 2) + "\n"),
      branch: BRANCH,
    };
    if (fileSha) {
      body.sha = fileSha;
    }

    const res = await fetch(API_FILE_URL, {
      method: "PUT",
      headers: {
        ...apiHeaders(ghToken),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error("AUTH_ERROR");
    }
    if (!res.ok) {
      throw new Error(`SAVE_FAILED_${res.status}`);
    }

    const result = await res.json();
    if (result && result.content && result.content.sha) {
      fileSha = result.content.sha;
    }
  }

  async function verifyToken(token) {
    const res = await fetch(API_REPO_URL, {
      headers: apiHeaders(token),
      cache: "no-store",
    });

    if (res.status === 401) {
      return { ok: false, reason: "مفتاح النشر منتهي الصلاحية أو تم إلغاؤه." };
    }
    if (!res.ok) {
      return { ok: false, reason: "تعذّر الاتصال بـ GitHub، حاول مرة أخرى." };
    }

    const repo = await res.json();
    if (!repo.permissions || !repo.permissions.push) {
      return {
        ok: false,
        reason: "صلاحية الكتابة غير متوفرة على المستودع.",
      };
    }

    return { ok: true };
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  }

  function deriveTitle(title, content) {
    const cleanTitle = title.trim();
    if (cleanTitle) return cleanTitle;
    const firstLine = content.trim().split(/\r?\n/)[0] || "برومت بدون عنوان";
    return firstLine.length > 60 ? firstLine.slice(0, 60) + "..." : firstLine;
  }

  function formatCount(n) {
    if (n === 0) return "0 برومت";
    if (n === 1) return "برومت واحد";
    if (n === 2) return "برومتان";
    if (n >= 3 && n <= 10) return `${n} برومتات`;
    return `${n} برومت`;
  }

  function formatVersionCount(n) {
    if (n === 1) return "إصدار واحد";
    if (n === 2) return "إصداران";
    if (n >= 3 && n <= 10) return `${n} إصدارات`;
    return `${n} إصدار`;
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat("ar", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(timestamp));
    } catch {
      return "";
    }
  }

  function getUniqueTags() {
    const tags = new Set();
    for (const item of prompts) {
      if (item.tag && item.tag.trim()) {
        tags.add(item.tag.trim());
      }
    }
    return Array.from(tags);
  }

  function versionMatchesQuery(version, q) {
    return (
      version.content.toLowerCase().includes(q) ||
      (version.label && version.label.toLowerCase().includes(q)) ||
      (version.note && version.note.toLowerCase().includes(q))
    );
  }

  function getActiveVersion(item) {
    const selectedId = selectedVersionIds.get(item.id);
    if (selectedId) {
      const found = item.versions.find((v) => v.id === selectedId);
      if (found) return found;
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const latest = item.versions[item.versions.length - 1];
      const matchesMeta =
        item.title.toLowerCase().includes(q) ||
        (item.tag && item.tag.toLowerCase().includes(q));
      if (!matchesMeta && !versionMatchesQuery(latest, q)) {
        const matched = item.versions.find((v) => versionMatchesQuery(v, q));
        if (matched) return matched;
      }
    }

    return item.versions[item.versions.length - 1];
  }

  function shouldShowVersionBar(item) {
    if (item.versions.length > 1) return true;
    const only = item.versions[0];
    if (!only) return false;
    return only.label !== defaultVersionLabel(0) || Boolean(only.note);
  }

  function getFilteredPrompts() {
    const q = searchQuery.trim().toLowerCase();
    return prompts.filter((item) => {
      const matchesTag = activeTag === "all" || item.tag === activeTag;
      if (!matchesTag) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.tag && item.tag.toLowerCase().includes(q)) ||
        item.versions.some((v) => versionMatchesQuery(v, q))
      );
    });
  }

  async function copyText(text, buttonEl, labelSuffix) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        document.body.removeChild(helper);
      }

      if (buttonEl) {
        const original = buttonEl.textContent;
        buttonEl.textContent = "تم النسخ";
        buttonEl.classList.add("is-copied");
        setTimeout(() => {
          buttonEl.textContent = original;
          buttonEl.classList.remove("is-copied");
        }, 1600);
      }
      showToast(labelSuffix ? `تم نسخ البرومت (${labelSuffix})` : "تم نسخ البرومت");
    } catch {
      showToast("تعذّر النسخ تلقائيًا، انسخ النص يدويًا");
    }
  }

  function syncAdminUI() {
    const admin = isAdmin();
    composerSection.hidden = !admin;
    adminToggleBtn.hidden = admin;
    if (admin) {
      adminAuthPanel.hidden = true;
    }
    publishBtn.disabled = isSaving;
    publishBtn.textContent = isSaving ? "جارٍ النشر..." : "نشر البرومت";
    addComposerVersionBtn.disabled = isSaving;
  }

  function renderComposerExtraVersions() {
    const hasExtras = composerExtraVersions.length > 0;
    primaryVersionMeta.hidden = !hasExtras;
    primaryContentLabel.textContent = hasExtras ? "نص الإصدار 1" : "نص البرومت";
    extraVersionsList.hidden = !hasExtras;
    extraVersionsList.innerHTML = "";

    composerExtraVersions.forEach((draft, idx) => {
      const versionNum = idx + 2;
      const box = document.createElement("div");
      box.className = "composer-version-item";

      const head = document.createElement("div");
      head.className = "composer-version-head";

      const title = document.createElement("span");
      title.className = "composer-version-title";
      title.textContent = `الإصدار ${versionNum}`;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "link-btn link-danger";
      removeBtn.textContent = "حذف الإصدار";
      removeBtn.disabled = isSaving;
      removeBtn.addEventListener("click", () => {
        composerExtraVersions = composerExtraVersions.filter((v) => v.id !== draft.id);
        renderComposerExtraVersions();
      });

      head.append(title, removeBtn);

      const metaRow = document.createElement("div");
      metaRow.className = "version-meta-row";

      const labelField = document.createElement("div");
      labelField.className = "field";
      const labelEl = document.createElement("label");
      labelEl.innerHTML = `اسم الإصدار ${versionNum} <span class="optional">(اختياري)</span>`;
      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.dir = "auto";
      labelInput.maxLength = 60;
      labelInput.placeholder = `مثال: الإصدار ${versionNum}، نسخة تفصيلية`;
      labelInput.value = draft.label;
      labelInput.addEventListener("input", (e) => {
        draft.label = e.target.value;
      });
      labelField.append(labelEl, labelInput);

      const noteField = document.createElement("div");
      noteField.className = "field";
      const noteEl = document.createElement("label");
      noteEl.innerHTML = `ملاحظة <span class="optional">(اختياري)</span>`;
      const noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.dir = "auto";
      noteInput.maxLength = 120;
      noteInput.placeholder = "مثال: أسلوب مختلف أو مختصر";
      noteInput.value = draft.note;
      noteInput.addEventListener("input", (e) => {
        draft.note = e.target.value;
      });
      noteField.append(noteEl, noteInput);

      metaRow.append(labelField, noteField);

      const contentField = document.createElement("div");
      contentField.className = "field";
      const contentLabel = document.createElement("label");
      contentLabel.textContent = `نص الإصدار ${versionNum}`;
      const textarea = document.createElement("textarea");
      textarea.rows = 4;
      textarea.dir = "auto";
      textarea.placeholder = `اكتب نص الإصدار ${versionNum} هنا...`;
      textarea.value = draft.content;
      textarea.dataset.extraVersionId = draft.id;
      textarea.addEventListener("input", (e) => {
        draft.content = e.target.value;
        if (formError.textContent && e.target.value.trim()) {
          formError.textContent = "";
        }
      });
      textarea.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          form.requestSubmit();
        }
      });
      contentField.append(contentLabel, textarea);

      box.append(head, metaRow, contentField);
      extraVersionsList.appendChild(box);
    });
  }

  function renderTagControls() {
    const tags = getUniqueTags();

    tagSuggestions.innerHTML = "";
    for (const tag of tags) {
      const opt = document.createElement("option");
      opt.value = tag;
      tagSuggestions.appendChild(opt);
    }

    if (activeTag !== "all" && !tags.includes(activeTag)) {
      activeTag = "all";
    }

    tagFilters.innerHTML = "";
    if (tags.length === 0) {
      tagFilters.hidden = true;
      return;
    }

    tagFilters.hidden = false;

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "tag-pill" + (activeTag === "all" ? " is-active" : "");
    allBtn.textContent = "الكل";
    allBtn.addEventListener("click", () => {
      activeTag = "all";
      render();
    });
    tagFilters.appendChild(allBtn);

    for (const tag of tags) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tag-pill" + (activeTag === tag ? " is-active" : "");
      btn.textContent = tag;
      btn.addEventListener("click", () => {
        activeTag = tag;
        render();
      });
      tagFilters.appendChild(btn);
    }
  }

  function handleCommitError(err) {
    if (err && err.message === "AUTH_ERROR") {
      showToast("انتهت صلاحية الجلسة، أعد الدخول بكلمة السر");
    } else {
      showToast("تعذّر النشر حاليًا، حاول مرة أخرى");
    }
  }

  function renderAddVersionPanel(item, currentVersion) {
    const panel = document.createElement("div");
    panel.className = "add-version-panel";

    const head = document.createElement("div");
    head.className = "add-version-head";

    const title = document.createElement("h3");
    title.textContent = `إضافة إصدار جديد (${defaultVersionLabel(item.versions.length)})`;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn-ghost";
    closeBtn.textContent = "إغلاق";
    closeBtn.disabled = isSaving;
    closeBtn.addEventListener("click", () => {
      addingVersionForId = null;
      render();
    });

    head.append(title, closeBtn);

    const addForm = document.createElement("form");
    addForm.className = "edit-form";
    addForm.noValidate = true;

    const metaRow = document.createElement("div");
    metaRow.className = "version-meta-row";

    const labelField = document.createElement("div");
    labelField.className = "field";
    const labelEl = document.createElement("label");
    labelEl.innerHTML = `اسم الإصدار <span class="optional">(اختياري)</span>`;
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.dir = "auto";
    labelInput.maxLength = 60;
    labelInput.placeholder = `مثال: ${defaultVersionLabel(item.versions.length)}، نسخة مختصرة`;
    labelField.append(labelEl, labelInput);

    const noteField = document.createElement("div");
    noteField.className = "field";
    const noteEl = document.createElement("label");
    noteEl.innerHTML = `ملاحظة <span class="optional">(اختياري)</span>`;
    const noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.dir = "auto";
    noteInput.maxLength = 120;
    noteInput.placeholder = "مثال: أكثر تفصيلًا أو أسرع";
    noteField.append(noteEl, noteInput);

    metaRow.append(labelField, noteField);

    const contentField = document.createElement("div");
    contentField.className = "field";

    const contentHead = document.createElement("div");
    contentHead.className = "field-head";

    const contentLabel = document.createElement("label");
    contentLabel.textContent = "نص الإصدار الجديد";

    const cloneBtn = document.createElement("button");
    cloneBtn.type = "button";
    cloneBtn.className = "link-btn link-accent";
    cloneBtn.textContent = "استنساخ نص الإصدار الحالي للتعديل عليه";
    cloneBtn.disabled = isSaving;

    contentHead.append(contentLabel, cloneBtn);

    const contentArea = document.createElement("textarea");
    contentArea.rows = 5;
    contentArea.dir = "auto";
    contentArea.placeholder = "اكتب نص الإصدار الجديد هنا...";

    cloneBtn.addEventListener("click", () => {
      contentArea.value = currentVersion.content;
      contentArea.focus();
      showToast("تم نسخ نص الإصدار الحالي");
    });

    contentArea.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        addForm.requestSubmit();
      }
    });

    contentField.append(contentHead, contentArea);

    const actions = document.createElement("div");
    actions.className = "edit-actions";

    const errMsg = document.createElement("span");
    errMsg.className = "form-error";
    errMsg.setAttribute("role", "alert");

    const endActions = document.createElement("div");
    endActions.className = "edit-actions-end";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-ghost";
    cancelBtn.textContent = "إلغاء";
    cancelBtn.disabled = isSaving;
    cancelBtn.addEventListener("click", () => {
      addingVersionForId = null;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.disabled = isSaving;
    saveBtn.textContent = isSaving ? "جارٍ النشر..." : "حفظ ونشر الإصدار";

    endActions.append(cancelBtn, saveBtn);
    actions.append(errMsg, endActions);

    addForm.append(metaRow, contentField, actions);

    addForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (isSaving) return;

      const newContent = contentArea.value.trim();
      if (!newContent) {
        errMsg.textContent = "اكتب نص الإصدار الجديد أولًا.";
        contentArea.focus();
        return;
      }

      errMsg.textContent = "";
      const now = Date.now();
      const newVersion = {
        id: createId("v"),
        label: labelInput.value.trim() || defaultVersionLabel(item.versions.length),
        note: noteInput.value.trim(),
        content: newContent,
        createdAt: now,
        updatedAt: now,
      };

      const nextPrompts = prompts.map((p) => {
        if (p.id !== item.id) return p;
        const nextVersions = [...p.versions, newVersion];
        return {
          ...p,
          content: newVersion.content,
          versions: nextVersions,
          updatedAt: now,
        };
      });

      isSaving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      closeBtn.disabled = true;
      cloneBtn.disabled = true;
      saveBtn.textContent = "جارٍ النشر...";
      syncAdminUI();

      try {
        await commitPrompts(nextPrompts, `Add version (${newVersion.label}) to prompt: ${item.title}`);
        prompts = nextPrompts;
        selectedVersionIds.set(item.id, newVersion.id);
        addingVersionForId = null;
        isSaving = false;
        render();
        showToast(`تم نشر ${newVersion.label} للجميع`);
      } catch (err) {
        isSaving = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        closeBtn.disabled = false;
        cloneBtn.disabled = false;
        saveBtn.textContent = "حفظ ونشر الإصدار";
        syncAdminUI();
        handleCommitError(err);
      }
    });

    panel.append(head, addForm);
    return panel;
  }

  function renderEditCard(item) {
    if (!editDraft || editDraft.id !== item.id) {
      const active = getActiveVersion(item);
      editDraft = {
        id: item.id,
        title: item.title,
        tag: item.tag || "",
        versions: item.versions.map((v) => ({ ...v })),
        activeVersionId: active.id,
      };
    }

    let activeDraftVersion =
      editDraft.versions.find((v) => v.id === editDraft.activeVersionId) ||
      editDraft.versions[editDraft.versions.length - 1];
    editDraft.activeVersionId = activeDraftVersion.id;

    const article = document.createElement("article");
    article.className = "prompt-card";

    const editForm = document.createElement("form");
    editForm.className = "edit-form";
    editForm.noValidate = true;

    const row = document.createElement("div");
    row.className = "form-row";

    const titleField = document.createElement("div");
    titleField.className = "field";
    const titleLabel = document.createElement("label");
    titleLabel.textContent = "العنوان";
    const editTitle = document.createElement("input");
    editTitle.type = "text";
    editTitle.dir = "auto";
    editTitle.maxLength = 120;
    editTitle.value = editDraft.title;
    editTitle.addEventListener("input", (e) => {
      editDraft.title = e.target.value;
    });
    titleField.append(titleLabel, editTitle);

    const tagField = document.createElement("div");
    tagField.className = "field";
    const tagLabel = document.createElement("label");
    tagLabel.textContent = "التصنيف";
    const editTag = document.createElement("input");
    editTag.type = "text";
    editTag.dir = "auto";
    editTag.maxLength = 40;
    editTag.value = editDraft.tag;
    editTag.setAttribute("list", "tag-suggestions");
    editTag.addEventListener("input", (e) => {
      editDraft.tag = e.target.value;
    });
    tagField.append(tagLabel, editTag);

    row.append(titleField, tagField);

    const versionBox = document.createElement("div");
    versionBox.className = "edit-version-box";

    const tabButtonsById = new Map();

    if (editDraft.versions.length > 1) {
      const vHead = document.createElement("div");
      vHead.className = "edit-version-head";

      const caption = document.createElement("span");
      caption.className = "edit-version-caption";
      caption.textContent = "اختر الإصدار للتعديل:";

      const vBar = document.createElement("div");
      vBar.className = "version-bar";
      vBar.setAttribute("role", "tablist");
      vBar.style.marginBottom = "0";

      editDraft.versions.forEach((v, idx) => {
        const tabBtn = document.createElement("button");
        tabBtn.type = "button";
        tabBtn.setAttribute("role", "tab");
        const isCurrent = v.id === activeDraftVersion.id;
        tabBtn.setAttribute("aria-selected", String(isCurrent));
        tabBtn.className = "version-tab" + (isCurrent ? " is-active" : "");
        tabBtn.dir = "auto";
        tabBtn.textContent = v.label.trim() || defaultVersionLabel(idx);
        tabBtn.disabled = isSaving;
        tabBtn.addEventListener("click", () => {
          confirmingDeleteVersionId = null;
          editDraft.activeVersionId = v.id;
          render();
        });
        tabButtonsById.set(v.id, tabBtn);
        vBar.appendChild(tabBtn);
      });

      vHead.append(caption, vBar);
      versionBox.appendChild(vHead);
    }

    const activeIdx = editDraft.versions.findIndex((v) => v.id === activeDraftVersion.id);

    const metaRow = document.createElement("div");
    metaRow.className = "version-meta-row";
    metaRow.style.marginBottom = "0";

    const vLabelField = document.createElement("div");
    vLabelField.className = "field";
    const vLabelEl = document.createElement("label");
    vLabelEl.innerHTML = `اسم الإصدار <span class="optional">(اختياري)</span>`;
    const editVersionLabel = document.createElement("input");
    editVersionLabel.type = "text";
    editVersionLabel.dir = "auto";
    editVersionLabel.maxLength = 60;
    editVersionLabel.placeholder = defaultVersionLabel(activeIdx);
    editVersionLabel.value = activeDraftVersion.label;
    editVersionLabel.addEventListener("input", (e) => {
      activeDraftVersion.label = e.target.value;
      const tabBtn = tabButtonsById.get(activeDraftVersion.id);
      if (tabBtn) {
        tabBtn.textContent = e.target.value.trim() || defaultVersionLabel(activeIdx);
      }
    });
    vLabelField.append(vLabelEl, editVersionLabel);

    const vNoteField = document.createElement("div");
    vNoteField.className = "field";
    const vNoteEl = document.createElement("label");
    vNoteEl.innerHTML = `ملاحظة الإصدار <span class="optional">(اختياري)</span>`;
    const editVersionNote = document.createElement("input");
    editVersionNote.type = "text";
    editVersionNote.dir = "auto";
    editVersionNote.maxLength = 120;
    editVersionNote.placeholder = "مثال: نسخة مختصرة أو مفصلة";
    editVersionNote.value = activeDraftVersion.note || "";
    editVersionNote.addEventListener("input", (e) => {
      activeDraftVersion.note = e.target.value;
    });
    vNoteField.append(vNoteEl, editVersionNote);

    metaRow.append(vLabelField, vNoteField);

    const contentField = document.createElement("div");
    contentField.className = "field";
    const contentLabel = document.createElement("label");
    contentLabel.textContent = editDraft.versions.length > 1 ? "نص هذا الإصدار" : "نص البرومت";
    const editContent = document.createElement("textarea");
    editContent.rows = 5;
    editContent.dir = "auto";
    editContent.value = activeDraftVersion.content;
    editContent.addEventListener("input", (e) => {
      activeDraftVersion.content = e.target.value;
    });
    contentField.append(contentLabel, editContent);

    versionBox.append(metaRow, contentField);

    const actions = document.createElement("div");
    actions.className = "edit-actions";

    if (editDraft.versions.length > 1) {
      const deleteVersionBtn = document.createElement("button");
      deleteVersionBtn.type = "button";
      const isConfirmingVer = confirmingDeleteVersionId === activeDraftVersion.id;
      deleteVersionBtn.className =
        "btn btn-danger-ghost" + (isConfirmingVer ? " is-confirming" : "");
      deleteVersionBtn.textContent = isConfirmingVer ? "تأكيد حذف هذا الإصدار؟" : "حذف هذا الإصدار";
      deleteVersionBtn.disabled = isSaving;
      deleteVersionBtn.addEventListener("click", () => {
        if (isSaving) return;
        if (confirmingDeleteVersionId !== activeDraftVersion.id) {
          confirmingDeleteVersionId = activeDraftVersion.id;
          render();
          return;
        }
        const removedIdx = editDraft.versions.findIndex((v) => v.id === activeDraftVersion.id);
        editDraft.versions = editDraft.versions.filter((v) => v.id !== activeDraftVersion.id);
        const nextIdx = Math.max(0, Math.min(removedIdx, editDraft.versions.length - 1));
        editDraft.activeVersionId = editDraft.versions[nextIdx].id;
        confirmingDeleteVersionId = null;
        render();
        showToast("تمت إزالة الإصدار — اضغط «حفظ ونشر» لتأكيد التغيير");
      });
      actions.appendChild(deleteVersionBtn);
    }

    const endActions = document.createElement("div");
    endActions.className = "edit-actions-end";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-ghost";
    cancelBtn.textContent = "إلغاء";
    cancelBtn.disabled = isSaving;
    cancelBtn.addEventListener("click", () => {
      editingId = null;
      editDraft = null;
      confirmingDeleteVersionId = null;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.disabled = isSaving;
    saveBtn.textContent = isSaving ? "جارٍ الحفظ..." : "حفظ ونشر";

    endActions.append(cancelBtn, saveBtn);
    actions.appendChild(endActions);

    editForm.append(row, versionBox, actions);

    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (isSaving) return;

      const emptyVersion = editDraft.versions.find((v) => !v.content.trim());
      if (emptyVersion) {
        editDraft.activeVersionId = emptyVersion.id;
        render();
        showToast("نص الإصدار لا يمكن أن يكون فارغًا");
        return;
      }

      const now = Date.now();
      const origById = new Map(item.versions.map((v) => [v.id, v]));
      const cleanedVersions = editDraft.versions.map((v, idx) => {
        const cleanLabel = v.label.trim() || defaultVersionLabel(idx);
        const cleanNote = (v.note || "").trim();
        const cleanContent = v.content.trim();
        const orig = origById.get(v.id);
        const changed =
          !orig ||
          orig.label !== cleanLabel ||
          (orig.note || "") !== cleanNote ||
          orig.content !== cleanContent;
        return {
          id: v.id,
          label: cleanLabel,
          note: cleanNote,
          content: cleanContent,
          createdAt: v.createdAt || now,
          updatedAt: changed ? now : v.updatedAt || v.createdAt || now,
        };
      });

      const latestVersion = cleanedVersions[cleanedVersions.length - 1];
      const finalTitle = deriveTitle(editDraft.title, latestVersion.content);
      const finalTag = editDraft.tag.trim();

      const nextPrompts = prompts.map((p) =>
        p.id === item.id
          ? {
              ...p,
              title: finalTitle,
              tag: finalTag,
              content: latestVersion.content,
              versions: cleanedVersions,
              updatedAt: now,
            }
          : p
      );

      isSaving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      saveBtn.textContent = "جارٍ الحفظ...";
      syncAdminUI();

      try {
        await commitPrompts(nextPrompts, `Update prompt: ${finalTitle}`);
        prompts = nextPrompts;
        selectedVersionIds.set(item.id, editDraft.activeVersionId);
        editingId = null;
        editDraft = null;
        confirmingDeleteVersionId = null;
        isSaving = false;
        render();
        showToast("تم حفظ التعديل ونشره للجميع");
      } catch (err) {
        isSaving = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        saveBtn.textContent = "حفظ ونشر";
        syncAdminUI();
        handleCommitError(err);
      }
    });

    article.appendChild(editForm);
    return article;
  }

  function renderPromptCard(item) {
    if (isAdmin() && editingId === item.id) {
      return renderEditCard(item);
    }

    const activeVersion = getActiveVersion(item);
    const hasMultipleVersions = item.versions.length > 1;

    const article = document.createElement("article");
    article.className = "prompt-card";

    const head = document.createElement("div");
    head.className = "prompt-card-head";

    const titleGroup = document.createElement("div");
    titleGroup.className = "prompt-title-group";

    const heading = document.createElement("h2");
    heading.className = "prompt-title";
    heading.dir = "auto";
    heading.textContent = item.title;
    titleGroup.appendChild(heading);

    if (item.tag) {
      const tagBadge = document.createElement("span");
      tagBadge.className = "prompt-tag";
      tagBadge.dir = "auto";
      tagBadge.textContent = item.tag;
      titleGroup.appendChild(tagBadge);
    }

    if (hasMultipleVersions) {
      const countBadge = document.createElement("span");
      countBadge.className = "prompt-version-count";
      countBadge.textContent = formatVersionCount(item.versions.length);
      titleGroup.appendChild(countBadge);
    }

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-copy";
    copyBtn.textContent = "نسخ";
    copyBtn.addEventListener("click", () =>
      copyText(activeVersion.content, copyBtn, hasMultipleVersions ? activeVersion.label : "")
    );

    head.append(titleGroup, copyBtn);
    article.appendChild(head);

    if (shouldShowVersionBar(item)) {
      const versionBar = document.createElement("div");
      versionBar.className = "version-bar";
      versionBar.setAttribute("role", "tablist");
      versionBar.setAttribute("aria-label", "إصدارات البرومت");

      item.versions.forEach((version, idx) => {
        const tabBtn = document.createElement("button");
        tabBtn.type = "button";
        tabBtn.setAttribute("role", "tab");
        const isCurrent = version.id === activeVersion.id;
        tabBtn.setAttribute("aria-selected", String(isCurrent));
        tabBtn.className = "version-tab" + (isCurrent ? " is-active" : "");
        tabBtn.dir = "auto";
        tabBtn.textContent = version.label;

        if (hasMultipleVersions && idx === item.versions.length - 1) {
          tabBtn.title = "أحدث إصدار";
        }

        tabBtn.addEventListener("click", () => {
          selectedVersionIds.set(item.id, version.id);
          render();
        });

        versionBar.appendChild(tabBtn);
      });

      article.appendChild(versionBar);
    }

    if (activeVersion.note) {
      const noteEl = document.createElement("p");
      noteEl.className = "version-note";
      noteEl.dir = "auto";
      noteEl.textContent = activeVersion.note;
      article.appendChild(noteEl);
    }

    const expandKey = `${item.id}:${activeVersion.id}`;
    const isLong =
      activeVersion.content.length > 280 || activeVersion.content.split(/\r?\n/).length > 5;
    const isExpanded = expandedKeys.has(expandKey);

    const body = document.createElement("p");
    body.className = "prompt-body" + (isLong && !isExpanded ? " is-clamped" : "");
    body.dir = "auto";
    body.textContent = activeVersion.content;
    article.appendChild(body);

    const foot = document.createElement("div");
    foot.className = "prompt-card-foot";

    const meta = document.createElement("div");
    meta.className = "prompt-meta";

    const dateSpan = document.createElement("span");
    dateSpan.textContent = formatDate(activeVersion.updatedAt || activeVersion.createdAt);
    meta.appendChild(dateSpan);

    if (isLong) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "link-btn";
      toggleBtn.textContent = isExpanded ? "عرض أقل" : "عرض كامل النص";
      toggleBtn.addEventListener("click", () => {
        if (isExpanded) {
          expandedKeys.delete(expandKey);
        } else {
          expandedKeys.add(expandKey);
        }
        render();
      });
      meta.appendChild(toggleBtn);
    }

    foot.appendChild(meta);

    if (isAdmin()) {
      const actions = document.createElement("div");
      actions.className = "prompt-actions";

      const addVersionBtn = document.createElement("button");
      addVersionBtn.type = "button";
      addVersionBtn.className = "btn btn-version-add";
      addVersionBtn.textContent = addingVersionForId === item.id ? "إغلاق الإصدار" : "+ إصدار جديد";
      addVersionBtn.disabled = isSaving;
      addVersionBtn.addEventListener("click", () => {
        confirmingDeleteId = null;
        editingId = null;
        editDraft = null;
        addingVersionForId = addingVersionForId === item.id ? null : item.id;
        render();
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-ghost";
      editBtn.textContent = "تعديل";
      editBtn.disabled = isSaving;
      editBtn.addEventListener("click", () => {
        confirmingDeleteId = null;
        confirmingDeleteVersionId = null;
        addingVersionForId = null;
        editingId = item.id;
        editDraft = {
          id: item.id,
          title: item.title,
          tag: item.tag || "",
          versions: item.versions.map((v) => ({ ...v })),
          activeVersionId: activeVersion.id,
        };
        render();
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      const isConfirming = confirmingDeleteId === item.id;
      deleteBtn.className = "btn btn-danger-ghost" + (isConfirming ? " is-confirming" : "");
      deleteBtn.textContent = isConfirming
        ? hasMultipleVersions
          ? `تأكيد حذف الكل (${formatVersionCount(item.versions.length)})؟`
          : "تأكيد الحذف؟"
        : "حذف";
      deleteBtn.disabled = isSaving;
      deleteBtn.addEventListener("click", async () => {
        if (isSaving) return;
        if (confirmingDeleteId !== item.id) {
          confirmingDeleteId = item.id;
          addingVersionForId = null;
          render();
          return;
        }

        const nextPrompts = prompts.filter((p) => p.id !== item.id);
        isSaving = true;
        render();

        try {
          await commitPrompts(nextPrompts, `Delete prompt: ${item.title}`);
          prompts = nextPrompts;
          confirmingDeleteId = null;
          selectedVersionIds.delete(item.id);
          for (const key of Array.from(expandedKeys)) {
            if (key.startsWith(`${item.id}:`)) {
              expandedKeys.delete(key);
            }
          }
          showToast("تم حذف البرومت");
        } catch (err) {
          handleCommitError(err);
        } finally {
          isSaving = false;
          render();
        }
      });

      actions.append(addVersionBtn, editBtn, deleteBtn);
      foot.appendChild(actions);
    }

    article.appendChild(foot);

    if (isAdmin() && addingVersionForId === item.id) {
      article.appendChild(renderAddVersionPanel(item, activeVersion));
    }

    return article;
  }

  function render() {
    syncAdminUI();
    promptCount.textContent = formatCount(prompts.length);

    loadingState.hidden = !isLoading;
    loadError.hidden = isLoading || !hasLoadError;

    if (isLoading || hasLoadError) {
      controlsBar.hidden = true;
      promptList.innerHTML = "";
      emptyState.hidden = true;
      noResults.hidden = true;
      return;
    }

    controlsBar.hidden = prompts.length === 0;
    renderTagControls();

    const filtered = getFilteredPrompts();
    promptList.innerHTML = "";

    if (prompts.length === 0) {
      emptyState.hidden = false;
      noResults.hidden = true;
      return;
    }

    emptyState.hidden = true;
    noResults.hidden = filtered.length > 0;

    for (const item of filtered) {
      promptList.appendChild(renderPromptCard(item));
    }
  }

  async function initLoad() {
    isLoading = true;
    hasLoadError = false;
    render();

    try {
      prompts = await fetchRemotePrompts();
    } catch {
      hasLoadError = true;
    } finally {
      isLoading = false;
      render();
    }
  }

  adminToggleBtn.addEventListener("click", () => {
    adminAuthPanel.hidden = !adminAuthPanel.hidden;
    authError.textContent = "";
    if (!adminAuthPanel.hidden) {
      passwordInput.focus();
    }
  });

  closeAuthBtn.addEventListener("click", () => {
    adminAuthPanel.hidden = true;
    authError.textContent = "";
  });

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = passwordInput.value;
    if (!password) {
      authError.textContent = "أدخل كلمة السر أولًا.";
      passwordInput.focus();
      return;
    }

    authError.textContent = "";
    authSubmitBtn.disabled = true;
    authSubmitBtn.textContent = "جارٍ التحقق...";

    try {
      const token = await unlockVaultWithPassword(password);
      const check = await verifyToken(token);
      if (!check.ok) {
        authError.textContent = check.reason;
        return;
      }
      saveToken(token, rememberMeInput.checked);
      passwordInput.value = "";
      adminAuthPanel.hidden = true;
      showToast("تم الدخول إلى وضع الإدارة");
      await initLoad();
    } catch (err) {
      if (err && err.message === "WRONG_PASSWORD") {
        authError.textContent = "كلمة السر غير صحيحة.";
        passwordInput.select();
      } else if (err && err.message === "NO_CRYPTO") {
        authError.textContent = "افتح الموقع عبر رابط HTTPS الآمن لتفعيل وضع الإدارة.";
      } else {
        authError.textContent = "تعذّر التحقق، تأكد من اتصالك بالإنترنت ثم حاول مجددًا.";
      }
    } finally {
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = "دخول";
    }
  });

  logoutBtn.addEventListener("click", () => {
    saveToken("", false);
    editingId = null;
    editDraft = null;
    addingVersionForId = null;
    confirmingDeleteId = null;
    confirmingDeleteVersionId = null;
    render();
    showToast("تم الخروج من وضع الإدارة");
  });

  addComposerVersionBtn.addEventListener("click", () => {
    if (isSaving) return;
    const nextDraft = {
      id: createId("cv"),
      label: "",
      note: "",
      content: "",
    };
    composerExtraVersions.push(nextDraft);
    renderComposerExtraVersions();
    const addedTextarea = extraVersionsList.querySelector(
      `textarea[data-extra-version-id="${nextDraft.id}"]`
    );
    if (addedTextarea) {
      addedTextarea.focus();
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSaving) return;

    const firstContent = contentInput.value.trim();
    if (!firstContent) {
      formError.textContent =
        composerExtraVersions.length > 0 ? "اكتب نص الإصدار 1 أولًا." : "اكتب نص البرومت أولًا.";
      contentInput.focus();
      return;
    }

    for (let i = 0; i < composerExtraVersions.length; i++) {
      if (!composerExtraVersions[i].content.trim()) {
        formError.textContent = `اكتب نص الإصدار ${i + 2} أو احذفه قبل النشر.`;
        const emptyArea = extraVersionsList.querySelector(
          `textarea[data-extra-version-id="${composerExtraVersions[i].id}"]`
        );
        if (emptyArea) emptyArea.focus();
        return;
      }
    }

    formError.textContent = "";
    const now = Date.now();
    const versions = [
      {
        id: createId("v"),
        label: primaryVersionLabelInput.value.trim() || defaultVersionLabel(0),
        note: primaryVersionNoteInput.value.trim(),
        content: firstContent,
        createdAt: now,
        updatedAt: now,
      },
      ...composerExtraVersions.map((draft, idx) => ({
        id: createId("v"),
        label: draft.label.trim() || defaultVersionLabel(idx + 1),
        note: draft.note.trim(),
        content: draft.content.trim(),
        createdAt: now + idx + 1,
        updatedAt: now + idx + 1,
      })),
    ];

    const latestVersion = versions[versions.length - 1];
    const newPrompt = {
      id: createId(),
      title: deriveTitle(titleInput.value, versions[0].content),
      tag: tagInput.value.trim(),
      content: latestVersion.content,
      versions,
      createdAt: now,
      updatedAt: now,
    };

    const nextPrompts = [newPrompt, ...prompts];
    isSaving = true;
    render();

    try {
      await commitPrompts(nextPrompts, `Add prompt: ${newPrompt.title}`);
      prompts = nextPrompts;
      titleInput.value = "";
      tagInput.value = "";
      primaryVersionLabelInput.value = "";
      primaryVersionNoteInput.value = "";
      contentInput.value = "";
      composerExtraVersions = [];
      renderComposerExtraVersions();
      activeTag = "all";
      searchQuery = "";
      searchInput.value = "";
      confirmingDeleteId = null;
      showToast(
        versions.length > 1
          ? `تم نشر البرومت مع ${formatVersionCount(versions.length)}`
          : "تم نشر البرومت للجميع"
      );
    } catch (err) {
      handleCommitError(err);
    } finally {
      isSaving = false;
      render();
    }
  });

  contentInput.addEventListener("input", () => {
    if (formError.textContent && contentInput.value.trim()) {
      formError.textContent = "";
    }
  });

  contentInput.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    confirmingDeleteId = null;
    render();
  });

  retryBtn.addEventListener("click", () => {
    initLoad();
  });

  exportBtn.addEventListener("click", () => {
    if (prompts.length === 0) {
      showToast("لا توجد برومتات لتنزيلها");
      return;
    }
    const blob = new Blob([JSON.stringify(prompts, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "prompts-backup.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("تم تنزيل ملف البرومتات");
  });

  importBtn.addEventListener("click", () => {
    if (!isSaving) {
      importFile.click();
    }
  });

  importFile.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    importFile.value = "";
    if (!file || isSaving) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error("invalid");
      }

      const existingIds = new Set(prompts.map((p) => p.id));
      const merged = [...prompts];
      let added = 0;

      for (const item of parsed) {
        const candidateId =
          item && typeof item.id === "string" && item.id.trim() && !existingIds.has(item.id.trim())
            ? item.id.trim()
            : createId();
        const normalized = normalizePromptItem(item, candidateId);
        if (!normalized) continue;
        existingIds.add(normalized.id);
        merged.push(normalized);
        added++;
      }

      if (added === 0) {
        showToast("الملف لا يحتوي على برومتات صالحة");
        return;
      }

      merged.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

      isSaving = true;
      render();
      await commitPrompts(merged, `Import ${added} prompt(s)`);
      prompts = merged;
      showToast(`تم استيراد ونشر ${formatCount(added)}`);
    } catch (err) {
      if (err && (err.message === "AUTH_ERROR" || String(err.message).startsWith("SAVE_FAILED"))) {
        handleCommitError(err);
      } else {
        showToast("تعذّر قراءة الملف، تأكد أنه ملف JSON صالح");
      }
    } finally {
      isSaving = false;
      render();
    }
  });

  initLoad();
})();
