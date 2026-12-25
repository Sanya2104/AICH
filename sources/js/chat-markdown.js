// sources/js/chat-markdown.js
// Markdown-рендер для чата и MD-preview.
// Использует утилиты из Utils (utils.js): escapeHtmlFull, escapeAttr,
// escapeHtml, safeMarkdownUrl.

function renderMarkdown(text) {
  if (!text) return "";

  const codeBlocks = [];
  let src = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const l = lang.toLowerCase();
    let highlighted = Utils.escapeHtmlFull(code);
    if (l && hljs.getLanguage(l)) {
      try {
        highlighted = hljs.highlight(code, { language: l }).value;
      } catch {}
    }
    const cls = l ? `hljs language-${l}` : "hljs";
    const inner = `<pre><code class="${cls}">${highlighted}</code></pre>`;
    const idx = codeBlocks.length;
    codeBlocks.push(inner);
    return `\x00CODE${idx}\x00`;
  });

  src = Utils.escapeHtmlFull(src);
  // Inline-code выносим в плейсхолдеры ДО обработки bold/em,
  // чтобы **жирный** внутри `...` не оборачивался в <strong>.
  const inlineCodes = [];
  src = src.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="inline-code">${code}</code>`);
    return `\x00IC${idx}\x00`;
  });

  const lines = src.split("\n");
  const out = [];
  let listMode = null;
  let quoteBuf = [];
  let tableRows = [];
  const flushTable = () => {
    if (tableRows.length === 0) return;
    let html = "<table>";
    const headerCells = tableRows[0];
    html += "<thead><tr>";
    for (const c of headerCells) html += `<th>${c}</th>`;
    html += "</tr></thead>";
    if (tableRows.length > 1) {
      html += "<tbody>";
      for (let i = 1; i < tableRows.length; i++) {
        html += "<tr>";
        for (const c of tableRows[i]) html += `<td>${c}</td>`;
        html += "</tr>";
      }
      html += "</tbody>";
    }
    html += "</table>";
    out.push(html);
    tableRows = [];
  };

  const closeList = () => {
    if (listMode) {
      out.push(`</${listMode}>`);
      listMode = null;
    }
  };
  const flushQuote = () => {
    if (quoteBuf.length) {
      out.push(`<blockquote>${quoteBuf.join("<br>")}</blockquote>`);
      quoteBuf = [];
    }
  };

  for (const line of lines) {
    if (/^\s*(\x00CODE\d+\x00\s*)+$/.test(line)) {
      closeList();
      flushQuote();
      flushTable();
      out.push(line);
      continue;
    }
    const bq = line.match(/^&gt;\s?(.*)$/);
    if (bq) {
      closeList();
      flushTable();
      quoteBuf.push(bq[1]);
      continue;
    }
    flushQuote();
    // Markdown table detection
    const tLine = line.trim();
    if (tLine.startsWith("|")) {
      let parts = tLine.split("|");
      if (parts[0].trim() === "") parts = parts.slice(1);
      if (parts.length > 0 && parts[parts.length - 1].trim() === "") parts = parts.slice(0, -1);
      const cells = parts.map(c => c.trim());
      if (cells.length > 0) {
        if (cells.every(c => /^:?-+:?$/.test(c))) continue;
        tableRows.push(cells);
        closeList();
        continue;
      }
    }
    if (tLine === "" && tableRows.length > 0) continue;
    flushTable();
    if (/^---+$/.test(tLine)) {
      closeList();
      out.push("<hr>");
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${h[2]}</h${lvl}>`);
      continue;
    }
    const ul = line.match(/^[-*+]\s+(.+)$/);
    if (ul) {
      if (listMode !== "ul") {
        closeList();
        out.push("<ul>");
        listMode = "ul";
      }
      out.push(`<li>${ul[1]}</li>`);
      continue;
    }
    const ol = line.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      if (listMode !== "ol") {
        closeList();
        out.push("<ol>");
        listMode = "ol";
      }
      out.push(`<li>${ol[1]}</li>`);
      continue;
    }
    closeList();
    if (line.trim() === "") continue;
    out.push(`<p>${line}</p>`);
  }
  closeList();
  flushQuote();
  flushTable();

  src = out.join("\n");
  src = src.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  src = src.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  src = src.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "<em>$1</em>");

  src = src.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, altText, rawUrl) => {
    const safe = Utils.safeMarkdownUrl(rawUrl);
    if (!safe)
      return `<span class="xml-placeholder" title="${Utils.escapeAttr(rawUrl)}">[img: ${Utils.escapeHtml(altText || "no alt")}]</span>`;
    return `<img src="${safe}" alt="${Utils.escapeAttr(altText)}" style="max-width: 100%; border-radius: 4px; margin: 8px 0; display: block;">`;
  });

  src = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, linkText, rawUrl) => {
    const safe = Utils.safeMarkdownUrl(rawUrl);
    if (!safe) return `[${linkText}](${rawUrl})`;
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${linkText}</a>`;
  });

  for (let i = 0; i < codeBlocks.length; i++) {
    const block = codeBlocks[i];
    src = src.replace(`\x00CODE${i}\x00`, () => block);
  }

  // Возвращаем inline-code плейсхолдеры (после bold/em/ссылок).
  for (let i = 0; i < inlineCodes.length; i++) {
    src = src.replace(`\x00IC${i}\x00`, () => inlineCodes[i]);
  }

  return src;
}

function enhanceCodeBlocks(container) {
  if (!container) return;
  container.querySelectorAll("pre").forEach((pre) => {
    if (pre.parentElement?.classList.contains("code-block-inner")) return;
    const code = pre.querySelector("code");
    if (!code) return;

    let lang = "code";
    const m = code.className.match(/language-([a-z0-9_+-]+)/i);
    if (m) lang = m[1].toLowerCase();

    const lineCount = code.textContent.split("\n").length;

    const inner = document.createElement("div");
    inner.className = "code-block-inner";

    const head = document.createElement("div");
    head.className = "code-block-head";

    const langEl = document.createElement("span");
    langEl.className = "cb-lang";
    langEl.textContent = `${lang}${lineCount > 1 ? " · " + lineCount + " стр." : ""}`;

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cb-copy";
    copyBtn.textContent = "Копировать";
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(code.textContent);
        copyBtn.innerHTML = '<i class="ti ti-check"></i> Скопировано';
        setTimeout(() => {
          copyBtn.textContent = "Копировать";
        }, 1500);
      } catch {
        try {
          const ta = document.createElement("textarea");
          ta.value = code.textContent;
          ta.style.position = "fixed";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          copyBtn.innerHTML = '<i class="ti ti-check"></i> Скопировано';
          setTimeout(() => {
            copyBtn.textContent = "Копировать";
          }, 1500);
        } catch {
          copyBtn.innerHTML = '<i class="ti ti-x"></i> Ошибка';
          setTimeout(() => {
            copyBtn.textContent = "Копировать";
          }, 1500);
        }
      }
    };

    head.appendChild(langEl);
    head.appendChild(copyBtn);
    inner.appendChild(head);

    pre.parentNode.insertBefore(inner, pre);
    inner.appendChild(pre);
  });
}
