// sources/server/shell-output.js
// Декодирование вывода shell-команд из Buffer в строку.
//
// Проблема: на Windows cmd.exe, ipconfig, dir и другие системные утилиты
// пишут в OEM-кодировке (CP866 на русской Windows), даже если консоль
// переключена в UTF-8 через `chcp 65001`. Это происходит потому что
// при перенаправлении stdout в pipe утилиты используют ANSI/OEM CP,
// а не console CP. Node читает stdout как Buffer → декодируем эвристически:
//   1) все байты < 0x80 → ASCII
//   2) strict UTF-8 → прошло (значит утилита пишет в UTF-8: node, git, ...)
//   3) на Windows → CP866 (OEM русской Windows)
//   4) если в CP866 мало кириллицы → пробуем CP1251 (ACP русской Windows)
//   5) fallback → latin1 (ничего не теряем)

let _utf8Strict = null;
let _cp866 = null;
let _cp1251 = null;

function _makeUtf8Strict() {
  if (!_utf8Strict) _utf8Strict = new TextDecoder("utf-8", { fatal: true });
  return _utf8Strict;
}
function _makeCp866() {
  if (!_cp866) {
    try {
      _cp866 = new TextDecoder("ibm866");
    } catch {
      _cp866 = null;
    }
  }
  return _cp866;
}
function _makeCp1251() {
  if (!_cp1251) {
    try {
      _cp1251 = new TextDecoder("windows-1251");
    } catch {
      _cp1251 = null;
    }
  }
  return _cp1251;
}

function _isAllAscii(buf) {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] >= 0x80) return false;
  }
  return true;
}

function _cyrRatio(str) {
  if (!str.length) return 0;
  let cyr = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if ((c >= 0x0410 && c <= 0x044f) || c === 0x0401 || c === 0x0451) cyr++;
  }
  return cyr / str.length;
}

export function decodeShellChunk(chunk) {
  if (typeof chunk === "string") chunk = Buffer.from(chunk, "utf-8");
  if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(String(chunk));
  if (!chunk.length) return "";

  if (_isAllAscii(chunk)) return chunk.toString("ascii");

  // 1) Пробуем UTF-8 strict
  try {
    return _makeUtf8Strict().decode(chunk);
  } catch {}

  // 2) На Windows — CP866 (OEM русской Windows)
  if (process.platform === "win32") {
    const cp866 = _makeCp866();
    if (cp866) {
      const str866 = cp866.decode(chunk);
      if (_cyrRatio(str866) > 0.08) return str866;

      // 3) Если CP866 дал мало кириллицы — пробуем CP1251 (ACP русской Windows)
      const cp1251 = _makeCp1251();
      if (cp1251) {
        const str1251 = cp1251.decode(chunk);
        if (_cyrRatio(str1251) > _cyrRatio(str866)) return str1251;
      }
      return str866;
    }
    const cp1251 = _makeCp1251();
    if (cp1251) return cp1251.decode(chunk);
  }

  // 4) Fallback — ничего не теряем
  return chunk.toString("latin1");
}
