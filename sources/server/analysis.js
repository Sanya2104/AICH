// sources/server/analysis.js
// Быстрый и полный анализ проекта. Использует fs.js и ai.js.
// Финальный ответ (analyzeProject / analyzeProjectFull) поддерживает
// стриминг через options.stream + options.onDelta. Внутренние
// планирование и mapBatch — без стриминга.

import {
  MAX_FILES_IN_MAP,
  MAX_PICKED_FILES,
  MAX_FILE_CONTEXT_CHARS,
  MAX_TOTAL_CONTEXT_CHARS,
  FULL_ANALYSIS_MAX_FILES,
  FULL_ANALYSIS_BATCH_FILES,
  FULL_ANALYSIS_BATCH_CHARS,
  FULL_ANALYSIS_PER_FILE_CHARS,
  FULL_ANALYSIS_FINDING_MAX_CHARS,
  FULL_ANALYSIS_MAX_REDUCE_CHARS,
  FULL_ANALYSIS_CONCURRENCY,
  FULL_ANALYSIS_BATCH_MAX_TOKENS,
  FULL_ANALYSIS_FINAL_MAX_TOKENS,
  SYSTEM_PROMPT,
} from "./config.js";
import { callAI } from "./ai.js";
import { listFiles, readFileInRoot } from "./fs.js";

export function priorityScore(file) {
  const depth = (file.path.match(/\//g) || []).length;
  const name = file.path.split("/").pop().toLowerCase();
  let score = 100 - depth * 5;
  if (/^(index|main|app|server|client|api|route|entry)\./.test(name))
    score += 60;
  if (/\.(test|spec)\./.test(name)) score -= 25;
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(file.path.toLowerCase()))
    score -= 25;
  if (/\.(md|txt)$/i.test(name)) score -= 10;
  if (file.size < 200) score -= 5;
  return score;
}

export function parseFilePaths(text, availablePaths) {
  const available = new Set(availablePaths);
  const picked = [];
  const seen = new Set();
  const tryParse = (s) => {
    try {
      const parsed = JSON.parse(s.trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const p of arr)
        if (typeof p === "string" && !seen.has(p)) {
          seen.add(p);
          picked.push(p);
        }
    } catch {}
  };
  tryParse(text);
  if (!picked.length) {
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) tryParse(m[1]);
  }
  if (!picked.length) {
    for (const mm of text.matchAll(/"([^"]+\.[a-zA-Z0-9]+)"/g)) {
      const p = mm[1];
      if (!seen.has(p)) {
        seen.add(p);
        picked.push(p);
      }
    }
  }
  return picked.filter((p) => available.has(p)).slice(0, MAX_PICKED_FILES);
}

export async function analyzeProject(
  root,
  userPrompt,
  progress,
  signal,
  preferredProvider = null,
  options = {},
) {
  const { thinking = false } = options;
  progress("scan", "Сканирую проект…");
  const files = await listFiles(root);
  if (!files.length) throw new Error("В папке не найдено файлов с кодом");
  const ranked = [...files].sort((a, b) => priorityScore(b) - priorityScore(a));
  const mapFiles = ranked.slice(0, MAX_FILES_IN_MAP);
  progress("plan", `Определяю релевантные файлы (${mapFiles.length} в карте)…`);
  const planSystem =
    "Отвечай ТОЛЬКО валидным JSON-массивом строк-путей. Если ничего не подходит — [].";
  const buildPlanPrompt = (factor) => {
    const n = Math.max(20, Math.floor(mapFiles.length * factor));
    const list = mapFiles
      .slice(0, n)
      .map((f) => f.path)
      .join("\n");
    return `Файлы:\n${list}\n\nЗадача: ${userPrompt}\n\nВыбери до ${MAX_PICKED_FILES} файлов. Формат: ["путь1","путь2"].`;
  };
  let pickedPaths = [];
  for (let i = 0; i < 3; i++) {
    try {
      const r = await callAI(
        planSystem,
        buildPlanPrompt([1, 0.6, 0.3][i]),
        signal,
        preferredProvider,
        {
          disabledProviders: options.disabledProviders,
          providerConfigs: options.providerConfigs,
          operation: "analyze-project",
        },
      );
      pickedPaths = parseFilePaths(
        r.content,
        mapFiles.map((f) => f.path),
      );
      break;
    } catch (e) {
      if (e.isCancelled) throw e;
      if (i < 2) continue;
      break;
    }
  }
  if (!pickedPaths.length)
    pickedPaths = ranked
      .slice(0, Math.min(4, ranked.length))
      .map((f) => f.path);
  progress("read", `Читаю ${pickedPaths.length} файлов…`);
  const fileCache = {};
  for (const p of pickedPaths) {
    try {
      fileCache[p] = await readFileInRoot(root, p);
    } catch {}
  }
  pickedPaths = pickedPaths.filter((p) => fileCache[p] !== undefined);
  if (!pickedPaths.length)
    throw new Error("Не удалось прочитать ни одного файла");
  const buildContext = (factor) => {
    const perFile = Math.floor(MAX_FILE_CONTEXT_CHARS * factor);
    const total = Math.floor(MAX_TOTAL_CONTEXT_CHARS * factor);
    let context = "";
    const used = [];
    for (const p of pickedPaths) {
      const content = fileCache[p];
      const trimmed =
        content.length > perFile
          ? content.slice(0, perFile) + "\n// ..."
          : content;
      const block = `\n\n=== ${p} ===\n${trimmed}`;
      if (context.length + block.length > total) {
        const remaining = total - context.length;
        if (remaining > 400) {
          context += block.slice(0, remaining) + "\n...";
          used.push(p);
        }
        break;
      }
      context += block;
      used.push(p);
    }
    return { context, used };
  };
  progress(
    "answer",
    thinking ? "Формирую ответ (с размышлением)…" : "Формирую ответ…",
  );
  const buildFinalPrompt = (context) =>
    `Задача: ${userPrompt}\n\nФайлы:\n${context}\n\nДай конкретный ответ: что менять / где проблема / как улучшить.`;
  let answer = null;
  let reasoning = "";
  let usedFiles = [];
  let provider = "";
  let providerName = "";
  let model = "";
  for (let i = 0; i < 3; i++) {
    const { context, used } = buildContext([1, 0.5, 0.25][i]);
    if (!context) throw new Error("Контекст пуст");
    try {
      const r = await callAI(
        SYSTEM_PROMPT,
        buildFinalPrompt(context),
        signal,
        preferredProvider,
        {
          thinking,
          disabledProviders: options.disabledProviders,
          providerConfigs: options.providerConfigs,
          operation: "analyze-project",
          stream: options.stream,
          onDelta: options.onDelta,
        },
      );
      answer = r.content;
      reasoning = r.reasoning;
      usedFiles = used;
      provider = r.provider || "";
      providerName = r.providerName || "";
      model = r.model || "";
      break;
    } catch (e) {
      if (e.isCancelled) throw e;
      if (i < 2) continue;
      throw e;
    }
  }
  if (!answer) throw new Error("Не удалось получить ответ");
  progress("done", "Готово");
  return {
    answer,
    reasoning,
    provider,
    providerName,
    model,
    filesUsed: usedFiles,
  };
}

function makeBatches(files) {
  const batches = [];
  let current = { paths: [], chars: 0 };
  for (const f of files) {
    const est = Math.min(f.size, FULL_ANALYSIS_PER_FILE_CHARS);
    if (
      current.paths.length >= FULL_ANALYSIS_BATCH_FILES ||
      (current.chars + est > FULL_ANALYSIS_BATCH_CHARS &&
        current.paths.length > 0)
    ) {
      batches.push(current);
      current = { paths: [], chars: 0 };
    }
    current.paths.push(f.path);
    current.chars += est;
  }
  if (current.paths.length) batches.push(current);
  return batches;
}

async function mapBatch(
  batch,
  userPrompt,
  signal,
  preferredProvider,
  options = {},
) {
  let context = "";
  const filesRead = [];
  for (const p of batch.paths) {
    try {
      const content = await readFileInRoot(batch.root, p);
      const trimmed =
        content.length > FULL_ANALYSIS_PER_FILE_CHARS
          ? content.slice(0, FULL_ANALYSIS_PER_FILE_CHARS) + "\n// ..."
          : content;
      context += `\n\n=== ${p} ===\n${trimmed}`;
      filesRead.push(p);
    } catch {}
  }
  if (!context) return { findings: "", filesRead: [] };

  const prompt = `Задача: ${userPrompt}\n\nПроведи аудит этих файлов. Найди: синтаксические ошибки, баги, проблемы архитектуры, дублирование, потенциальные уязвимости (SQL-инъекции, XSS, path traversal), утечки памяти/ресурсов, отсутствие обработки ошибок.\n\nФормат: путь:строка → проблема (кратко). Если файл чистый — не упоминай. Уложись в ${FULL_ANALYSIS_FINDING_MAX_CHARS} символов.\n\nФайлы:\n${context}`;

  try {
    const r = await callAI(SYSTEM_PROMPT, prompt, signal, preferredProvider, {
      disabledProviders: options.disabledProviders,
      providerConfigs: options.providerConfigs,
      operation: "analyze-project-full",
      // При think=on модель тратит БЮДЖЕТ max_tokens на размышление:
      // дефолтные 8192 кончались до ответа (finish_reason=length,
      // responseChars=0 — находки пачки терялись молча). Поднимаем лимит
      // для операции анализа и явно помечаем её как «структурную» ниже.
      max_tokens: FULL_ANALYSIS_BATCH_MAX_TOKENS,
    });
    const trimmed = (r.content || "").trim();
    // finishReason доступен из callAI в meta; если ответ обрезан по лимиту
    // и находок нет — помечаем пачку как «не обработана» (не молчим).
    if (!trimmed && r.finishReason === "length") {
      return {
        findings: `(пачка не обработана: ответ обрезан по лимиту токенов)`,
        filesRead: [],
      };
    }
    if (/^NOTHING$/i.test(trimmed)) return { findings: "", filesRead };
    return {
      findings: trimmed.slice(0, FULL_ANALYSIS_FINDING_MAX_CHARS),
      filesRead,
    };
  } catch (e) {
    if (e.isCancelled) throw e;
    if (batch.paths.length > 1) {
      const half = Math.ceil(batch.paths.length / 2);
      const first = batch.paths.slice(0, half);
      const second = batch.paths.slice(half);
      const results = [];
      for (const part of [first, second]) {
        if (!part.length) continue;
        try {
          const r = await mapBatch(
            { paths: part, root: batch.root },
            userPrompt,
            signal,
            preferredProvider,
            options,
          );
          results.push(r);
        } catch (e2) {
          if (e2.isCancelled || (signal && signal.aborted)) throw e2;
          // filesRead НЕ засчитываем: файлы этой части не были проанализированы.
          results.push({
            findings: `(часть пачки: ошибка ${e2.message.slice(0, 120)})`,
            filesRead: [],
          });
        }
      }
      return {
        findings: results
          .map((r) => r.findings)
          .filter(Boolean)
          .join("\n\n"),
        filesRead: [...new Set(results.flatMap((r) => r.filesRead))],
      };
    }
    throw e;
  }
}

export async function analyzeProjectFull(
  root,
  userPrompt,
  progress,
  signal,
  preferredProvider = null,
  options = {},
) {
  const { thinking = false } = options;

  progress("scan", "Сканирую проект…");
  const files = await listFiles(root);
  if (!files.length) throw new Error("В папке не найдено файлов с кодом");
  const ranked = [...files].sort((a, b) => priorityScore(b) - priorityScore(a));
  const toAnalyze = ranked.slice(0, FULL_ANALYSIS_MAX_FILES);
  const skipped = Math.max(0, files.length - toAnalyze.length);

  const batches = makeBatches(toAnalyze).map((b) => ({ ...b, root }));
  const total = batches.length;

  progress(
    "plan",
    `Файлов: ${toAnalyze.length}, пачек: ${total}${skipped ? ` (ещё ${skipped} не влезли)` : ""}`,
  );

  const results = new Array(total);
  let nextIdx = 0,
    completed = 0,
    processed = 0;

  const worker = async () => {
    while (true) {
      if (signal && signal.aborted) return;
      const i = nextIdx++;
      if (i >= total) return;
      const batch = batches[i];

      progress(
        "batch",
        `[${completed + 1}/${total}] ${batch.paths[0]}${batch.paths.length > 1 ? " … " + batch.paths[batch.paths.length - 1] : ""}`,
      );

      try {
        const r = await mapBatch(
          batch,
          userPrompt,
          signal,
          preferredProvider,
          options,
        );
        results[i] = r;
        processed += r.filesRead.length;
      } catch (e) {
        if (e.isCancelled || (signal && signal.aborted)) return;
        // filesRead НЕ засчитываем в processed/filesUsed: пачка с ошибкой
        // не была реально обработана.
        results[i] = {
          findings: `(пачка ${i + 1}: ошибка ${e.message.slice(0, 120)})`,
          filesRead: [],
        };
      } finally {
        completed++;
        if (completed < total && !(signal && signal.aborted)) {
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(FULL_ANALYSIS_CONCURRENCY, total) }, worker),
  );
  if (signal && signal.aborted) {
    const err = new Error("ОТМЕНЕНО пользователем");
    err.isCancelled = true;
    throw err;
  }

  const allFindings = [];
  const filesWithFindings = new Set();
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r) continue;
    if (r.findings) {
      allFindings.push(`### Пачка ${i + 1}\n${r.findings}`);
      for (const p of r.filesRead) filesWithFindings.add(p);
    }
  }
  if (!allFindings.length)
    throw new Error("AI не нашёл ничего релевантного ни в одном файле");

  progress(
    "reduce",
    thinking
      ? `Пачки завершены (${total}/${total}). Формирую итоговый ответ (с размышлением)…`
      : `Пачки завершены (${total}/${total}). Формирую итоговый ответ…`,
  );

  let combined = allFindings.join("\n\n");
  if (combined.length > FULL_ANALYSIS_MAX_REDUCE_CHARS)
    combined = combined.slice(0, FULL_ANALYSIS_MAX_REDUCE_CHARS) + "\n\n...";

  const finalPrompt = `Задача: ${userPrompt}\n\nНаходки:\n${combined}\n\nСформулируй единый ответ: где проблема, в каких файлах, что менять. Ссылайся на файлы. Markdown. Будь кратким, не дублируй код без необходимости.`;

  let answer = null;
  let reasoning = "";
  let provider = "";
  let providerName = "";
  let model = "";

  try {
    const r = await callAI(
      SYSTEM_PROMPT,
      finalPrompt,
      signal,
      preferredProvider,
      {
        thinking,
        // Финальный ответ с размышлением: те же 8192 дефолта кончались
        // reasoning'ом до ответа. Отдельный, более высокий лимит.
        max_tokens: FULL_ANALYSIS_FINAL_MAX_TOKENS,
        disabledProviders: options.disabledProviders,
        providerConfigs: options.providerConfigs,
        operation: "analyze-project-full",
        stream: options.stream,
        onDelta: options.onDelta,
      },
    );
    answer = r.content;
    reasoning = r.reasoning;
    provider = r.provider || "";
    providerName = r.providerName || "";
    model = r.model || "";
  } catch (e) {
    if (e.isCancelled) throw e;

    console.warn("Финальный запрос упал, используем fallback:", e.message);

    answer =
      "⚠️ **Не удалось сгенерировать красивый итоговый ответ из-за лимитов API.**\n\n" +
      "Но аудит файлов прошел успешно! Вот список найденных проблем:\n\n" +
      combined;
    reasoning = "";
  }

  progress("done", `Готово — обработано ${processed} файлов, пачек: ${total}`);
  return {
    answer,
    reasoning,
    provider,
    providerName,
    model,
    filesUsed: [...filesWithFindings],
    filesProcessed: processed,
    filesSkipped: skipped,
  };
}
