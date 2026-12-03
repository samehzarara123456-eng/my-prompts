(() => {
  const STORAGE_KEY = "prompt_notebook_v1";

  const form = document.getElementById("prompt-form");
  const titleInput = document.getElementById("prompt-title");
  const tagInput = document.getElementById("prompt-tag");
  const contentInput = document.getElementById("prompt-content");
  const formError = document.getElementById("form-error");
  const tagSuggestions = document.getElementById("tag-suggestions");

  const controlsBar = document.getElementById("controls-bar");
  const searchInput = document.getElementById("search-input");
  const tagFilters = document.getElementById("tag-filters");
  const promptList = document.getElementById("prompt-list");
  const emptyState = document.getElementById("empty-state");
  const noResults = document.getElementById("no-results");
  const promptCount = document.getElementById("prompt-count");

  const exportBtn = document.getElementById("export-btn");
  const importBtn = document.getElementById("import-btn");
  const importFile = document.getElementById("import-file");
  const toastEl = document.getElementById("toast");

  let prompts = loadPrompts();
  let activeTag = "all";
  let searchQuery = "";
  let editingId = null;
  let confirmingDeleteId = null;
  let expandedIds = new Set();
  let toastTimer = null;

  function loadPrompts() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function savePrompts() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prompts));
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
    }, 2200);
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
    cancelBtn.addEventListener("click", () => {
      editingId = null;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = "حفظ التعديل";

    actions.append(cancelBtn, saveBtn);
    editForm.append(row, contentField, actions);

    editForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const updatedContent = editContent.value.trim();
      if (!updatedContent) {
        editContent.focus();
        showToast("نص البرومت لا يمكن أن يكون فارغًا");
        return;
      }
      item.title = deriveTitle(editTitle.value, updatedContent);
      item.tag = editTag.value.trim();
      item.content = updatedContent;
      item.updatedAt = Date.now();
      editingId = null;
      savePrompts();
      render();
      showToast("تم حفظ التعديل");
    });

    article.appendChild(editForm);
    return article;
  }

  function renderPromptCard(item) {
    if (editingId === item.id) {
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

    const actions = document.createElement("div");
    actions.className = "prompt-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-ghost";
    editBtn.textContent = "تعديل";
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
    deleteBtn.addEventListener("click", () => {
      if (confirmingDeleteId !== item.id) {
        confirmingDeleteId = item.id;
        render();
        return;
      }
      prompts = prompts.filter((p) => p.id !== item.id);
      confirmingDeleteId = null;
      expandedIds.delete(item.id);
      savePrompts();
      render();
      showToast("تم حذف البرومت");
    });

    actions.append(editBtn, deleteBtn);
    foot.append(meta, actions);

    article.append(head, body, foot);
    return article;
  }

  function render() {
    promptCount.textContent = formatCount(prompts.length);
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

  form.addEventListener("submit", (e) => {
    e.preventDefault();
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

    prompts.unshift(newPrompt);
    savePrompts();

    titleInput.value = "";
    tagInput.value = "";
    contentInput.value = "";
    activeTag = "all";
    searchQuery = "";
    searchInput.value = "";
    confirmingDeleteId = null;

    render();
    showToast("تم حفظ البرومت");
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

  exportBtn.addEventListener("click", () => {
    if (prompts.length === 0) {
      showToast("لا توجد برومتات لتصديرها");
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
    showToast("تم تنزيل النسخة الاحتياطية");
  });

  importBtn.addEventListener("click", () => {
    importFile.click();
  });

  importFile.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    importFile.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error("invalid");
      }

      const existingIds = new Set(prompts.map((p) => p.id));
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

        prompts.push({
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

      prompts.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
      savePrompts();
      render();
      showToast(`تم استيراد ${formatCount(added)}`);
    } catch {
      showToast("تعذّر قراءة الملف، تأكد أنه ملف نسخة احتياطية صالح");
    }
  });

  render();
})();
