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
  const contentInput = document.getElementById("prompt-content");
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
  let editingId = null;
  let confirmingDeleteId = null;
  let expandedIds = new Set();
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

  function normalizePrompts(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.content === "string" && item.content.trim())
      .map((item) => ({
        id: typeof item.id === "string" ? item.id : createId(),
        title: deriveTitle(typeof item.title === "string" ? item.title : "", item.content),
        tag: typeof item.tag === "string" ? item.tag.trim() : "",
        content: item.content.trim(),
        createdAt: Number(item.createdAt) || Date.now(),
        updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
      }));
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

  function createId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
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

  function getFilteredPrompts() {
    const q = searchQuery.trim().toLowerCase();
    return prompts.filter((item) => {
      const matchesTag = activeTag === "all" || item.tag === activeTag;
      if (!matchesTag) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        (item.tag && item.tag.toLowerCase().includes(q))
      );
    });
  }

  async function copyText(text, buttonEl) {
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
      showToast("تم نسخ البرومت");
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

  function renderEditCard(item) {
    const article = document.createElement("article");
    article.className = "prompt-card";

    const editForm = document.createElement("form");
    editForm.className = "edit-form";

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
    editTitle.value = item.title;
    titleField.append(titleLabel, editTitle);

    const tagField = document.createElement("div");
    tagField.className = "field";
    const tagLabel = document.createElement("label");
    tagLabel.textContent = "التصنيف";
    const editTag = document.createElement("input");
    editTag.type = "text";
    editTag.dir = "auto";
    editTag.maxLength = 40;
    editTag.value = item.tag || "";
    editTag.setAttribute("list", "tag-suggestions");
    tagField.append(tagLabel, editTag);

    row.append(titleField, tagField);

    const contentField = document.createElement("div");
    contentField.className = "field";
    const contentLabel = document.createElement("label");
    contentLabel.textContent = "نص البرومت";
    const editContent = document.createElement("textarea");
    editContent.rows = 5;
    editContent.dir = "auto";
    editContent.value = item.content;
    contentField.append(contentLabel, editContent);

    const actions = document.createElement("div");
    actions.className = "edit-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-ghost";
    cancelBtn.textContent = "إلغاء";
    cancelBtn.disabled = isSaving;
    cancelBtn.addEventListener("click", () => {
      editingId = null;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.disabled = isSaving;
    saveBtn.textContent = isSaving ? "جارٍ الحفظ..." : "حفظ ونشر";

    actions.append(cancelBtn, saveBtn);
    editForm.append(row, contentField, actions);

    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (isSaving) return;

      const updatedContent = editContent.value.trim();
      if (!updatedContent) {
        editContent.focus();
        showToast("نص البرومت لا يمكن أن يكون فارغًا");
        return;
      }

      const nextPrompts = prompts.map((p) =>
        p.id === item.id
          ? {
              ...p,
              title: deriveTitle(editTitle.value, updatedContent),
              tag: editTag.value.trim(),
              content: updatedContent,
              updatedAt: Date.now(),
            }
          : p
      );

      isSaving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      saveBtn.textContent = "جارٍ الحفظ...";
      syncAdminUI();

      try {
        await commitPrompts(nextPrompts, `Update prompt: ${deriveTitle(editTitle.value, updatedContent)}`);
        prompts = nextPrompts;
        editingId = null;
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

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-copy";
    copyBtn.textContent = "نسخ";
    copyBtn.addEventListener("click", () => copyText(item.content, copyBtn));

    head.append(titleGroup, copyBtn);

    const isLong = item.content.length > 280 || item.content.split(/\r?\n/).length > 5;
    const isExpanded = expandedIds.has(item.id);

    const body = document.createElement("p");
    body.className = "prompt-body" + (isLong && !isExpanded ? " is-clamped" : "");
    body.dir = "auto";
    body.textContent = item.content;

    const foot = document.createElement("div");
    foot.className = "prompt-card-foot";

    const meta = document.createElement("div");
    meta.className = "prompt-meta";

    const dateSpan = document.createElement("span");
    dateSpan.textContent = formatDate(item.updatedAt || item.createdAt);
    meta.appendChild(dateSpan);

    if (isLong) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "link-btn";
      toggleBtn.textContent = isExpanded ? "عرض أقل" : "عرض كامل النص";
      toggleBtn.addEventListener("click", () => {
        if (isExpanded) {
          expandedIds.delete(item.id);
        } else {
          expandedIds.add(item.id);
        }
        render();
      });
      meta.appendChild(toggleBtn);
    }

    foot.appendChild(meta);

    if (isAdmin()) {
      const actions = document.createElement("div");
      actions.className = "prompt-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-ghost";
      editBtn.textContent = "تعديل";
      editBtn.disabled = isSaving;
      editBtn.addEventListener("click", () => {
        confirmingDeleteId = null;
        editingId = item.id;
        render();
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      const isConfirming = confirmingDeleteId === item.id;
      deleteBtn.className = "btn btn-danger-ghost" + (isConfirming ? " is-confirming" : "");
      deleteBtn.textContent = isConfirming ? "تأكيد الحذف؟" : "حذف";
      deleteBtn.disabled = isSaving;
      deleteBtn.addEventListener("click", async () => {
        if (isSaving) return;
        if (confirmingDeleteId !== item.id) {
          confirmingDeleteId = item.id;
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
          expandedIds.delete(item.id);
          showToast("تم حذف البرومت");
        } catch (err) {
          handleCommitError(err);
        } finally {
          isSaving = false;
          render();
        }
      });

      actions.append(editBtn, deleteBtn);
      foot.appendChild(actions);
    }

    article.append(head, body, foot);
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
    confirmingDeleteId = null;
    render();
    showToast("تم الخروج من وضع الإدارة");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSaving) return;

    const content = contentInput.value.trim();
    if (!content) {
      formError.textContent = "اكتب نص البرومت أولًا.";
      contentInput.focus();
      return;
    }

    formError.textContent = "";
    const now = Date.now();
    const newPrompt = {
      id: createId(),
      title: deriveTitle(titleInput.value, content),
      tag: tagInput.value.trim(),
      content,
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
      contentInput.value = "";
      activeTag = "all";
      searchQuery = "";
      searchInput.value = "";
      confirmingDeleteId = null;
      showToast("تم نشر البرومت للجميع");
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
        if (!item || typeof item.content !== "string" || !item.content.trim()) {
          continue;
        }
        const id =
          typeof item.id === "string" && !existingIds.has(item.id)
            ? item.id
            : createId();
        existingIds.add(id);

        merged.push({
          id,
          title: deriveTitle(typeof item.title === "string" ? item.title : "", item.content),
          tag: typeof item.tag === "string" ? item.tag.trim() : "",
          content: item.content.trim(),
          createdAt: Number(item.createdAt) || Date.now(),
          updatedAt: Number(item.updatedAt) || Date.now(),
        });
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
