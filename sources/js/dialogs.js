// sources/js/dialogs.js
// Кастомные модальные окна вместо нативных alert/confirm/prompt.
// showAlert(message, opts) → Promise<void>
// showConfirm(message, opts) → Promise<boolean>
// showPrompt(message, defaultValue, opts) → Promise<string|null>
// Общая очередь: одновременно открыто не более одного окна.

const DIALOG_ICONS = {
  info: '<i class="ti ti-info-circle"></i>',
  error: '<i class="ti ti-circle-x"></i>',
  warning: '<i class="ti ti-alert-triangle"></i>',
  success: '<i class="ti ti-circle-check"></i>',
  question: '<i class="ti ti-help-hexagon"></i>',
  prompt: '<i class="ti ti-pencil"></i>',
};

const DIALOG_TITLES = {
  info: "Уведомление",
  error: "Ошибка",
  warning: "Внимание",
  success: "Готово",
  question: "Подтверждение",
  prompt: "Ввод",
};

const DIALOG_CLASSES = [
  "dialog-info",
  "dialog-error",
  "dialog-warning",
  "dialog-success",
  "dialog-question",
  "dialog-prompt",
];

const _dialogQueue = [];
let _dialogBusy = false;

function _detectAlertType(msg) {
  const s = String(msg || "").trim();
  if (!s) return "info";
  if (
    /^(Ошибка|ОШИБКА|Error|ERROR|Не удалось|Не получилось|Failed|FAILED)[\s:!.]/i.test(
      s,
    )
  )
    return "error";
  if (
    /\b(ошибка|error|failed|не удалось|не получилось)\b/i.test(s.slice(0, 80))
  )
    return "error";
  if (/^(Внимание|⚠️|Warning|WARNING)/i.test(s)) return "warning";
  if (/^(Готово|Успешно|Сохранено|✓|✅)/i.test(s)) return "success";
  return "info";
}

function _applyDialogType(modal, type) {
  if (!modal) return;
  modal.classList.remove(...DIALOG_CLASSES);
  modal.classList.add("dialog-" + type);
}

function showAlert(message, options = {}) {
  const text = String(message ?? "");
  const type = options.type || _detectAlertType(text);
  const title = options.title || DIALOG_TITLES[type] || "Уведомление";
  const icon = options.icon || DIALOG_ICONS[type] || '<i class="ti ti-info-circle"></i>';
  return new Promise((resolve) => {
    _dialogQueue.push({
      kind: "alert",
      text,
      type,
      title,
      icon,
      options,
      resolve,
    });
    _tryRunNext();
  });
}

function showConfirm(message, options = {}) {
  const text = String(message ?? "");
  const type = options.type || "warning";
  const title = options.title || DIALOG_TITLES[type] || "Подтверждение";
  const icon = options.icon || DIALOG_ICONS[type] || '<i class="ti ti-help-hexagon"></i>';
  return new Promise((resolve) => {
    _dialogQueue.push({
      kind: "confirm",
      text,
      type,
      title,
      icon,
      options,
      resolve,
    });
    _tryRunNext();
  });
}

function showPrompt(message, defaultValue = "", options = {}) {
  const text = String(message ?? "");
  const type = options.type || "prompt";
  const title = options.title || DIALOG_TITLES[type] || "Ввод";
  const icon = options.icon || DIALOG_ICONS[type] || '<i class="ti ti-pencil"></i>';
  return new Promise((resolve) => {
    _dialogQueue.push({
      kind: "prompt",
      text,
      type,
      title,
      icon,
      options,
      defaultValue: String(defaultValue ?? ""),
      resolve,
    });
    _tryRunNext();
  });
}

function _tryRunNext() {
  if (_dialogBusy) return;
  const item = _dialogQueue.shift();
  if (!item) return;
  _dialogBusy = true;
  if (item.kind === "alert") _runAlert(item);
  else if (item.kind === "confirm") _runConfirm(item);
  else if (item.kind === "prompt") _runPrompt(item);
  else {
    _dialogBusy = false;
    item.resolve();
    _tryRunNext();
  }
}

function _finishDialog(modal, cb) {
  if (!modal) {
    _dialogBusy = false;
    cb();
    _tryRunNext();
    return;
  }
  modal.classList.remove("open");
  setTimeout(() => {
    _dialogBusy = false;
    cb();
    _tryRunNext();
  }, 120);
}

function _runAlert(item) {
  const modal = document.getElementById("alertModal");
  if (!modal) {
    try {
      window.alert(item.text);
    } catch {}
    _dialogBusy = false;
    item.resolve();
    _tryRunNext();
    return;
  }
  const iconEl = document.getElementById("alertModalIcon");
  const titleEl = document.getElementById("alertModalTitle");
  const textEl = document.getElementById("alertModalText");
  const okBtn = document.getElementById("alertModalOk");
  const copyBtn = document.getElementById("alertModalCopy");

  if (iconEl) iconEl.innerHTML = item.icon;
  if (titleEl) titleEl.textContent = item.title;
  if (textEl) textEl.textContent = item.text;

  _applyDialogType(modal, item.type);

  if (copyBtn) {
    const needCopy = item.text.length > 40;
    copyBtn.style.display = needCopy ? "" : "none";
    copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(item.text);
        copyBtn.innerHTML = '<i class="ti ti-check"></i> Скопировано';
      } catch {
        try {
          const ta = document.createElement("textarea");
          ta.value = item.text;
          ta.style.position = "fixed";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          copyBtn.innerHTML = '<i class="ti ti-check"></i> Скопировано';
        } catch {
          copyBtn.innerHTML = '<i class="ti ti-x"></i> Не удалось';
        }
      }
      setTimeout(() => {
        if (copyBtn) copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
      }, 1400);
    };
  }

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    document.removeEventListener("keydown", onKey, true);
    _finishDialog(modal, () => item.resolve());
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish();
      return;
    }
    if (e.key === "Enter") {
      if (document.activeElement === copyBtn) return;
      e.preventDefault();
      e.stopPropagation();
      finish();
    }
  };

  if (okBtn) okBtn.onclick = finish;
  modal.onclick = (e) => {
    if (e.target === modal) finish();
  };
  document.addEventListener("keydown", onKey, true);
  modal.classList.add("open");
  setTimeout(() => {
    try {
      okBtn && okBtn.focus();
    } catch {}
  }, 50);
}

function _runConfirm(item) {
  const modal = document.getElementById("confirmModal");
  if (!modal) {
    let res = false;
    try {
      res = window.confirm(item.text);
    } catch {}
    _dialogBusy = false;
    item.resolve(res);
    _tryRunNext();
    return;
  }
  const iconEl = document.getElementById("confirmModalIcon");
  const titleEl = document.getElementById("confirmModalTitle");
  const textEl = document.getElementById("confirmModalText");
  const okBtn = document.getElementById("confirmModalOk");
  const cancelBtn = document.getElementById("confirmModalCancel");

  if (iconEl) iconEl.innerHTML = item.icon;
  if (titleEl) titleEl.textContent = item.title;
  if (textEl) textEl.textContent = item.text;
  if (okBtn) okBtn.textContent = item.options.okText || "OK";
  if (cancelBtn) cancelBtn.textContent = item.options.cancelText || "Отмена";

  _applyDialogType(modal, item.type);

  let done = false;
  const finish = (val) => {
    if (done) return;
    done = true;
    document.removeEventListener("keydown", onKey, true);
    _finishDialog(modal, () => item.resolve(val));
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
      return;
    }
    if (e.key === "Enter") {
      if (document.activeElement === cancelBtn) {
        finish(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      finish(true);
    }
  };

  if (okBtn) okBtn.onclick = () => finish(true);
  if (cancelBtn) cancelBtn.onclick = () => finish(false);
  modal.onclick = (e) => {
    if (e.target === modal) finish(false);
  };
  document.addEventListener("keydown", onKey, true);
  modal.classList.add("open");
  setTimeout(() => {
    try {
      okBtn && okBtn.focus();
    } catch {}
  }, 50);
}

function _runPrompt(item) {
  const modal = document.getElementById("promptModal");
  if (!modal) {
    let res = null;
    try {
      res = window.prompt(item.text, item.defaultValue);
    } catch {}
    _dialogBusy = false;
    item.resolve(res);
    _tryRunNext();
    return;
  }
  const iconEl = document.getElementById("promptModalIcon");
  const titleEl = document.getElementById("promptModalTitle");
  const textEl = document.getElementById("promptModalText");
  const inputEl = document.getElementById("promptModalInput");
  const okBtn = document.getElementById("promptModalOk");
  const cancelBtn = document.getElementById("promptModalCancel");

  if (iconEl) iconEl.innerHTML = item.icon;
  if (titleEl) titleEl.textContent = item.title;
  if (textEl) textEl.textContent = item.text;
  if (inputEl) {
    inputEl.value = item.defaultValue;
    inputEl.placeholder = item.options.placeholder || "";
  }
  if (okBtn) okBtn.textContent = item.options.okText || "OK";
  if (cancelBtn) cancelBtn.textContent = item.options.cancelText || "Отмена";

  _applyDialogType(modal, item.type);

  let done = false;
  const finish = (val) => {
    if (done) return;
    done = true;
    document.removeEventListener("keydown", onKey, true);
    _finishDialog(modal, () => item.resolve(val));
  };
  const submit = () => finish(inputEl ? inputEl.value : "");
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(null);
      return;
    }
    if (e.key === "Enter" && document.activeElement !== cancelBtn) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };

  if (okBtn) okBtn.onclick = submit;
  if (cancelBtn) cancelBtn.onclick = () => finish(null);
  modal.onclick = (e) => {
    if (e.target === modal) finish(null);
  };
  document.addEventListener("keydown", onKey, true);
  modal.classList.add("open");
  setTimeout(() => {
    try {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    } catch {}
  }, 50);
}

window.showAlert = showAlert;
window.showConfirm = showConfirm;
window.showPrompt = showPrompt;
window.showError = (msg, opts = {}) =>
  showAlert(msg, { ...opts, type: "error" });
window.showWarning = (msg, opts = {}) =>
  showAlert(msg, { ...opts, type: "warning" });
window.showSuccess = (msg, opts = {}) =>
  showAlert(msg, { ...opts, type: "success" });
