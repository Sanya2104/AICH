// sources/js/editor-preview-xml.js
// XML-preview: Android VectorDrawable → SVG, Android Layout → HTML.
// Открывается/закрывается кнопкой «📐 Preview» для активного .xml файла.
// Не зависит от MD-preview: xmlEscapeHtml / xmlEscapeAttr живут в core.js.

// ============ Состояние ============
let xmlPreviewOpen = false;
let _xmlPreviewDebounce = null;

const ANDROID_NS = "http://schemas.android.com/apk/res/android";
const APP_NS = "http://schemas.android.com/apk/res-auto";

// ============ Атрибуты / значения ============

function xmlGetAttr(el, name) {
  let v = el.getAttributeNS(ANDROID_NS, name);
  if (v != null) return v;
  v = el.getAttributeNS(APP_NS, name);
  if (v != null) return v;
  v = el.getAttribute("android:" + name);
  if (v != null) return v;
  v = el.getAttribute("app:" + name);
  if (v != null) return v;
  v = el.getAttribute("tools:" + name);
  if (v != null) return v;
  return el.getAttribute(name);
}

function xmlGuessDimen(raw) {
  const s = String(raw || "").toLowerCase();
  if (!s.startsWith("@dimen/")) return null;
  const name = s.replace("@dimen/", "").replace("@android:dimen/", "");
  if (name.includes("screen_padding_horizontal")) return 16;
  if (name.includes("fragment_top")) return 16;
  if (name.includes("spacing_xs")) return 4;
  if (name.includes("spacing_s")) return 8;
  if (name.includes("spacing_m")) return 16;
  if (name.includes("spacing_l")) return 24;
  if (name.includes("spacing_xl")) return 32;
  if (name.includes("text_size_h")) return 24;
  if (name.includes("text_size_m")) return 16;
  return 12;
}

function xmlResolveColor(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (s.startsWith("#")) {
    if (/^#[0-9a-fA-F]{8}$/.test(s)) {
      const a = parseInt(s.slice(1, 3), 16) / 255;
      const r = parseInt(s.slice(3, 5), 16);
      const g = parseInt(s.slice(5, 7), 16);
      const b = parseInt(s.slice(7, 9), 16);
      return `rgba(${r},${g},${b},${Math.round(a * 1000) / 1000})`;
    }
    if (/^#[0-9a-fA-F]{4}$/.test(s)) {
      return "#" + s[2] + s[2] + s[3] + s[3] + s[4] + s[4];
    }
    return s;
  }
  if (s.startsWith("@") || s.startsWith("?")) {
    const l = s.toLowerCase();
    if (l.includes("transparent")) return "transparent";
    if (l.includes("colorbackground") || l.includes("colorsurface"))
      return "#FEF7FF";
    if (l.includes("colorsurfacevariant")) return "#E7E0EC";
    if (l.includes("colorprimary")) return "#6750A4";
    if (l.includes("coloronprimary")) return "#FFFFFF";
    // ФИКС: было дублирование `coloronbackground || coloronbackground` —
    //   второй вариант должен быть `coloronsurface` (по аналогии с
    //   Material-палитрой, onSurface = #1C1B1F).
    if (l.includes("coloronbackground") || l.includes("coloronsurface"))
      return "#1C1B1F";
    const stdMap = {
      "color/white": "#FFFFFF",
      "color/black": "#000000",
      "color/red": "#FF0000",
      "color/green": "#00FF00",
      "color/blue": "#0000FF",
      "color/gray": "#888888",
      "color/darkgray": "#444444",
      "color/lightgray": "#CCCCCC",
      "color/cyan": "#00FFFF",
      "color/magenta": "#FF00FF",
      "color/yellow": "#FFFF00",
      "color/darker_gray": "#444444",
      "color/holo_blue_dark": "#0099CC",
      "color/holo_blue_light": "#33B5E5",
      "color/holo_green_dark": "#669900",
      "color/holo_red_dark": "#CC0000",
    };
    for (const k of Object.keys(stdMap)) {
      if (l.includes(k)) return stdMap[k];
    }
    return "#888888";
  }
  return s;
}

function xmlSafeColor(rawColor) {
  if (!rawColor) return null;
  const s = String(rawColor);
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*[\d.]+)?\s*\)$/.test(s))
    return s;
  if (s === "transparent") return s;
  return null;
}

function xmlPreviewValue(val) {
  if (val == null) return null;
  const s = String(val).trim();
  if (!s) return s;
  if (s.startsWith("@+id/") || s.startsWith("@id/")) {
    return s.slice(s.lastIndexOf("/") + 1);
  }
  if (s.startsWith("@string/") || s.startsWith("@android:string/")) {
    return `[${s.slice(s.lastIndexOf("/") + 1)}]`;
  }
  if (s.startsWith("@color/") || s.startsWith("@android:color/")) {
    return s.slice(s.lastIndexOf("/") + 1);
  }
  if (s.startsWith("@dimen/") || s.startsWith("@android:dimen/")) {
    return s.slice(s.lastIndexOf("/") + 1);
  }
  if (s.startsWith("@drawable/") || s.startsWith("@mipmap/")) {
    return "🖼 " + s.slice(s.lastIndexOf("/") + 1);
  }
  return s;
}

function xmlGuessStyleHints(styleAttr) {
  const s = String(styleAttr || "").toLowerCase();
  if (!s) return {};
  const hints = {};
  if (s.includes("headlinelarge")) hints.textSize = 32;
  else if (s.includes("headlinemedium")) hints.textSize = 28;
  else if (s.includes("headlinesmall")) hints.textSize = 24;
  else if (s.includes("titlelarge")) hints.textSize = 22;
  else if (s.includes("titlemedium")) hints.textSize = 16;
  else if (s.includes("titlesmall")) hints.textSize = 14;
  else if (s.includes("bodylarge")) hints.textSize = 16;
  else if (s.includes("bodymedium")) hints.textSize = 14;
  else if (s.includes("bodysmall")) hints.textSize = 12;
  else if (s.includes("labellarge")) hints.textSize = 14;
  else if (s.includes("labelmedium")) hints.textSize = 12;
  else if (s.includes("labelsmall")) hints.textSize = 11;

  if (s.includes("materialbutton")) hints.isButton = true;
  if (s.includes("outlinedbutton")) {
    hints.isButton = true;
    hints.outlined = true;
  }
  if (s.includes("textbutton")) {
    hints.isButton = true;
    hints.textOnly = true;
  }
  return hints;
}

// ─── VectorDrawable ───

function xmlParseVector(xmlString) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(xmlString, "application/xml");
  } catch (e) {
    return { ok: false, error: "XML не парсится: " + (e.message || e) };
  }
  const err = doc.querySelector("parsererror");
  if (err) {
    return {
      ok: false,
      error: "Ошибка XML: " + (err.textContent || "parse error").slice(0, 300),
    };
  }
  const vector = doc.documentElement;
  if (!vector || vector.nodeName !== "vector") {
    return {
      ok: false,
      error:
        "Корневой элемент — <" +
        (vector ? vector.nodeName : "?") +
        ">, а не <vector>.\nЭто не Android VectorDrawable.",
    };
  }

  const vw = parseFloat(xmlGetAttr(vector, "viewportWidth") || "0");
  const vh = parseFloat(xmlGetAttr(vector, "viewportHeight") || "0");
  const w = parseFloat(xmlGetAttr(vector, "width") || "0");
  const h = parseFloat(xmlGetAttr(vector, "height") || "0");

  if (!(vw > 0) || !(vh > 0)) {
    return {
      ok: false,
      error:
        "Не заданы viewportWidth / viewportHeight —\nбез них рендер невозможен.",
    };
  }

  const svgParts = [];
  svgParts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${w > 0 ? w : vw}" height="${h > 0 ? h : vh}">`,
  );

  const walk = (node) => {
    for (const child of node.children) {
      if (child.nodeName === "path") {
        const d = xmlGetAttr(child, "pathData") || "";
        if (!d) continue;
        const attrs = [`d="${xmlEscapeAttr(d)}"`];
        // ФИКС: валидация цветов перед вставкой в SVG
        const fill = xmlSafeColor(
          xmlResolveColor(xmlGetAttr(child, "fillColor")),
        );
        const stroke = xmlSafeColor(
          xmlResolveColor(xmlGetAttr(child, "strokeColor")),
        );
        const sw = xmlGetAttr(child, "strokeWidth");
        const fa = xmlGetAttr(child, "fillAlpha");
        const sa = xmlGetAttr(child, "strokeAlpha");
        attrs.push(`fill="${fill || "none"}"`);
        if (stroke) attrs.push(`stroke="${stroke}"`);
        if (sw != null && sw !== "")
          attrs.push(`stroke-width="${parseFloat(sw)}"`);
        if (fa != null && fa !== "")
          attrs.push(`fill-opacity="${parseFloat(fa)}"`);
        if (sa != null && sa !== "")
          attrs.push(`stroke-opacity="${parseFloat(sa)}"`);
        svgParts.push(`<path ${attrs.join(" ")}/>`);
      } else if (child.nodeName === "group") {
        const tx = parseFloat(xmlGetAttr(child, "translateX") || "0");
        const ty = parseFloat(xmlGetAttr(child, "translateY") || "0");
        const sx = parseFloat(xmlGetAttr(child, "scaleX") || "1");
        const sy = parseFloat(xmlGetAttr(child, "scaleY") || "1");
        const rot = parseFloat(xmlGetAttr(child, "rotation") || "0");
        const px = parseFloat(xmlGetAttr(child, "pivotX") || "0");
        const py = parseFloat(xmlGetAttr(child, "pivotY") || "0");

        const parts = [];
        if (tx !== 0 || ty !== 0) parts.push(`translate(${tx} ${ty})`);
        if (rot !== 0) parts.push(`rotate(${rot} ${px} ${py})`);
        if (sx !== 1 || sy !== 1) parts.push(`scale(${sx} ${sy})`);
        const transform = parts.join(" ");
        if (transform) svgParts.push(`<g transform="${transform}">`);
        else svgParts.push(`<g>`);
        walk(child);
        svgParts.push(`</g>`);
      } else if (child.nodeName === "clip-path") {
        // ФИКС: для сложных clip-path в SVG нужен <clipPath>, но для превью
        //    пропускаем, чтобы не ломать рендер.
        continue;
      } else {
        walk(child);
      }
    }
  };

  walk(vector);
  svgParts.push("</svg>");

  return {
    ok: true,
    svg: svgParts.join(""),
    width: w,
    height: h,
    viewportWidth: vw,
    viewportHeight: vh,
  };
}

// ─── Layout ───

const NON_LAYOUT_ROOTS = new Set([
  "manifest",
  "resources",
  "selector",
  "shape",
  "layer-list",
  "ripple",
  "animated-vector",
  "animation-list",
  "menu",
  "drawable",
  "preference-screen",
  "font-family",
  "network-security-config",
  "paths",
]);

function isNonLayoutRoot(tag) {
  if (!tag) return true;
  const short = tag.split(".").pop().toLowerCase();
  return NON_LAYOUT_ROOTS.has(short);
}

function isLinearLike(tag) {
  const short = tag.split(".").pop();
  return (
    short === "LinearLayout" ||
    short === "TableLayout" ||
    short === "TableRow" ||
    short === "GridLayout" ||
    short === "ScrollView" ||
    short === "HorizontalScrollView" ||
    short === "NestedScrollView"
  );
}

function isFrameLike(tag) {
  // ФИКС: поддержка пакетных префиксов (android.widget.FrameLayout)
  return /FrameLayout$/.test(tag.split(".").pop());
}

function isRelativeLike(tag) {
  return /RelativeLayout$/.test(tag.split(".").pop());
}

function isConstraintLike(tag) {
  return /ConstraintLayout$/.test(tag.split(".").pop());
}

function xmlLayoutGravityToAlignSelf(val, parentOrientation) {
  const s = String(val || "");
  if (!s) return null;
  if (s.includes("center")) return "center";
  if (s.includes("center_vertical")) {
    return parentOrientation === "horizontal" ? "center" : "flex-start";
  }
  if (s.includes("center_horizontal")) {
    return parentOrientation === "vertical" ? "center" : "flex-start";
  }
  if (s.includes("bottom")) return "flex-end";
  if (s.includes("right") || s.includes("end")) return "flex-end";
  if (s.includes("top") || s.includes("left") || s.includes("start"))
    return "flex-start";
  return null;
}

function xmlLayoutGravityToAbsPosition(gravity) {
  const g = String(gravity || "").trim();
  if (!g) return "top: 0; left: 0;";

  const parts = new Set();
  for (const raw of g.split("|").map((s) => s.trim())) {
    if (!raw) continue;
    if (raw === "start") parts.add("left");
    else if (raw === "end") parts.add("right");
    else parts.add(raw);
  }

  const has = (x) => parts.has(x);
  const centerV = has("center") || has("center_vertical");
  const centerH = has("center") || has("center_horizontal");
  const bottom = has("bottom");
  const right = has("right");
  const fill = has("fill");
  const fillV = fill || has("fill_vertical");
  const fillH = fill || has("fill_horizontal");

  const css = [];
  let transformX = false;
  let transformY = false;

  if (fillV) css.push("top: 0", "bottom: 0");
  else if (centerV) {
    css.push("top: 50%");
    transformY = true;
  } else if (bottom) css.push("bottom: 0");
  else css.push("top: 0");

  if (fillH) css.push("left: 0", "right: 0");
  else if (centerH) {
    css.push("left: 50%");
    transformX = true;
  } else if (right) css.push("right: 0");
  else css.push("left: 0");

  if (transformX || transformY) {
    const tx = transformX ? "-50%" : "0";
    const ty = transformY ? "-50%" : "0";
    css.push(`transform: translate(${tx}, ${ty})`);
  }

  return css.join("; ") + ";";
}

function xmlParseLayout(xmlString) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(xmlString, "application/xml");
  } catch (e) {
    return { ok: false, error: "XML не парсится: " + (e.message || e) };
  }
  const err = doc.querySelector("parsererror");
  if (err) {
    return {
      ok: false,
      error: "Ошибка XML: " + (err.textContent || "parse error").slice(0, 300),
    };
  }
  let root = doc.documentElement;
  if (!root) return { ok: false, error: "Пустой XML" };

  if (root.nodeName === "layout") {
    let found = null;
    for (const child of root.children) {
      const t = child.nodeName;
      if (t === "data" || t === "variable" || t === "import") continue;
      found = child;
      break;
    }
    if (!found) {
      return {
        ok: false,
        error: "<layout> без корневого View — рендерить нечего.",
      };
    }
    root = found;
  }

  if (isNonLayoutRoot(root.nodeName)) {
    return {
      ok: false,
      error: `Корневой элемент <${root.nodeName}> является ресурсным XML, а не Layout.`,
    };
  }

  const ctx = { depth: 0, warnings: new Set() };
  const html = xmlRenderLayoutNode(root, ctx);

  return {
    ok: true,
    html,
    rootTag: root.nodeName,
    warnings: [...ctx.warnings],
  };
}

let ctxGlobal = { depth: 0, warnings: new Set() };

function xmlRenderLayoutNode(el, ctx) {
  if (!el) return "";
  if (ctx.depth > 30) {
    ctx.warnings.add("вложенность > 30 — обрезано");
    return `<div class="xml-placeholder-box">…слишком глубокая вложенность…</div>`;
  }
  ctx.depth++;
  ctxGlobal = ctx;

  try {
    const tag = el.nodeName;
    const short = tag.split(".").pop();

    if (short === "data" || short === "variable" || short === "import") {
      return "";
    }

    const styleAttr = xmlGetAttr(el, "style");
    const styleHints = xmlGuessStyleHints(styleAttr);

    const style = [];
    const px = (v) => {
      if (v == null || v === "") return null;
      const s = String(v).trim();
      if (s === "match_parent" || s === "fill_parent") return "100%";
      if (s === "wrap_content") return "auto";

      const guessed = xmlGuessDimen(s);
      if (guessed != null) return guessed + "px";

      const m = s.match(/^(-?\d+(?:\.\d+)?)(dp|dip|px|sp)?$/);
      if (m) return parseFloat(m[1]) + "px";
      return null;
    };

    const lw = xmlGetAttr(el, "layout_width");
    const lh = xmlGetAttr(el, "layout_height");
    const weight = parseFloat(xmlGetAttr(el, "layout_weight") || "0");
    const wpx = px(lw);
    const hpx = px(lh);

    if (wpx === "0px" && weight > 0) {
      style.push("width: 0", "flex: 1 1 0", "min-width: 0");
    } else if (wpx) {
      style.push(`width: ${wpx}`, "flex-shrink: 0");
    } else {
      style.push("flex-shrink: 0");
    }

    if (hpx === "0px" && weight > 0) {
      style.push("height: 0", "flex: 1 1 0", "min-height: 0");
    } else if (hpx) {
      style.push(`height: ${hpx}`);
    }
    if (weight > 0 && !wpx && !hpx) {
      style.push(`flex-grow: ${weight}`, "flex-shrink: 0");
    }

    const marginAttrs = {
      layout_margin: "margin",
      layout_marginTop: "margin-top",
      layout_marginBottom: "margin-bottom",
      layout_marginStart: "margin-left",
      layout_marginLeft: "margin-left",
      layout_marginEnd: "margin-right",
      layout_marginRight: "margin-right",
    };
    for (const [a, prop] of Object.entries(marginAttrs)) {
      const v = px(xmlGetAttr(el, a));
      if (v && v !== "auto") style.push(`${prop}: ${v}`);
    }
    const padAttrs = {
      padding: "padding",
      paddingTop: "padding-top",
      paddingBottom: "padding-bottom",
      paddingStart: "padding-left",
      paddingLeft: "padding-left",
      paddingEnd: "padding-right",
      paddingRight: "padding-right",
    };
    for (const [a, prop] of Object.entries(padAttrs)) {
      const v = px(xmlGetAttr(el, a));
      if (v && v !== "auto") style.push(`${prop}: ${v}`);
    }

    const minW = px(xmlGetAttr(el, "minWidth"));
    const minH = px(xmlGetAttr(el, "minHeight"));
    if (minW && minW !== "auto") style.push(`min-width: ${minW}`);
    if (minH && minH !== "auto") style.push(`min-height: ${minH}`);

    const bgRaw = xmlGetAttr(el, "background");
    const bgTint = xmlGetAttr(el, "backgroundTint");
    const bgSafe =
      xmlSafeColor(xmlResolveColor(bgTint)) ||
      xmlSafeColor(xmlResolveColor(bgRaw));
    if (bgSafe) {
      style.push(`background-color: ${bgSafe}`);
    } else if (bgRaw) {
      style.push("background-color: rgba(255,255,255,0.04)");
      style.push("outline: 1px dashed #3a3a3a");
    }

    const elevation = px(xmlGetAttr(el, "elevation"));
    if (elevation && elevation !== "auto") {
      style.push(
        `box-shadow: 0 1px 3px rgba(0,0,0,0.18), 0 2px 6px rgba(0,0,0,0.12)`,
      );
    }

    const cornerRadius = px(xmlGetAttr(el, "cornerRadius"));
    if (cornerRadius && cornerRadius !== "auto") {
      style.push(`border-radius: ${cornerRadius}`);
    }

    const vis = xmlGetAttr(el, "visibility");
    if (vis === "gone") style.push("display: none");
    else if (vis === "invisible") style.push("visibility: hidden");

    const orientation = xmlGetAttr(el, "orientation") || "vertical";
    const gravity = xmlGetAttr(el, "gravity") || "";
    const layoutGravity = xmlGetAttr(el, "layout_gravity") || "";
    if (layoutGravity) {
      const align = xmlLayoutGravityToAlignSelf(layoutGravity, "vertical");
      if (align) style.push(`align-self: ${align}`);
    }

    const nodeClass = `xml-layout-node xml-layout-${short.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    if (short === "merge") {
      let inner = "";
      for (const c of el.children) inner += xmlRenderLayoutNode(c, ctx);
      return inner;
    }

    if (isLinearLike(short)) {
      let dir;
      const extra = [];
      let extraWarn = null;

      if (short === "HorizontalScrollView") {
        dir = "row";
        extra.push("overflow-x: auto", "overflow-y: hidden", "max-width: 100%");
      } else if (short === "ScrollView" || short === "NestedScrollView") {
        dir = "column";
        extra.push(
          "overflow-y: auto",
          "overflow-x: hidden",
          "max-height: 100%",
        );
      } else if (short === "TableRow") {
        dir = "row";
      } else if (short === "GridLayout") {
        dir = "column";
        extraWarn =
          "GridLayout — упрощённо (column, сетка не рассчитана без solver)";
      } else {
        dir = orientation === "horizontal" ? "row" : "column";
      }

      if (extraWarn) ctx.warnings.add(extraWarn);

      const containerStyle = [
        "display: flex",
        `flex-direction: ${dir}`,
        ...extra,
      ];
      if (gravity.includes("center")) {
        containerStyle.push("align-items: center", "justify-content: center");
      } else if (gravity.includes("center_vertical")) {
        containerStyle.push("align-items: center");
      } else if (gravity.includes("center_horizontal")) {
        containerStyle.push("justify-content: center");
      } else if (gravity.includes("bottom")) {
        containerStyle.push(
          dir === "row" ? "align-items: flex-end" : "justify-content: flex-end",
        );
      } else if (gravity.includes("right") || gravity.includes("end")) {
        containerStyle.push(
          dir === "row" ? "justify-content: flex-end" : "align-items: flex-end",
        );
      } else if (dir === "row") {
        containerStyle.push("align-items: center");
      }
      const merged = containerStyle.concat(style);
      let inner = "";
      for (const c of el.children) inner += xmlRenderLayoutNode(c, ctx);
      return `<div class="${nodeClass}" style="${merged.join("; ")}">${inner || xmlEmptyContainerHint(short)}</div>`;
    }

    if (
      isFrameLike(short) ||
      isRelativeLike(short) ||
      isConstraintLike(short)
    ) {
      if (isRelativeLike(short)) {
        ctx.warnings.add(
          "RelativeLayout — упрощённо (layout_below/toRightOf/align* не поддержаны)",
        );
      }
      if (isConstraintLike(short)) {
        ctx.warnings.add(
          "ConstraintLayout — упрощённо (constraint-констрейнты к parent, без solver)",
        );
      }

      if (isFrameLike(short)) {
        const hasExplicitHeight =
          hpx === "100%" || /^\d+(\.\d+)?px$/.test(hpx || "");

        if (hasExplicitHeight) {
          const stackStyle = [
            "display: block",
            "position: relative",
            "min-height: 60px",
          ].concat(style);
          let inner = "";
          for (const c of el.children) {
            inner += xmlRenderFrameChild(c, ctx);
          }
          return `<div class="${nodeClass}" style="${stackStyle.join("; ")}">${
            inner || xmlEmptyContainerHint(short)
          }</div>`;
        }

        if (el.children.length > 1) {
          ctx.warnings.add(
            "FrameLayout с wrap_content — column (стек не рассчитан без явной высоты)",
          );
        }
      }

      const containerStyle = [
        "display: flex",
        "flex-direction: column",
        "position: relative",
      ];
      const merged = containerStyle.concat(style);
      let inner = "";
      for (const c of el.children) {
        inner += xmlRenderLayoutNodeWithFrameGravity(c, ctx, short);
      }
      return `<div class="${nodeClass}" style="${merged.join("; ")}">${inner || xmlEmptyContainerHint(short)}</div>`;
    }

    return xmlRenderSimpleView(el, short, style, styleHints);
  } finally {
    ctx.depth--;
  }
}

function xmlRenderFrameChild(el, ctx) {
  if (!el) return "";
  const inner = xmlRenderLayoutNode(el, ctx);
  if (!inner) return "";
  const gravity = xmlGetAttr(el, "layout_gravity") || "";
  const posStyle = xmlLayoutGravityToAbsPosition(gravity);
  return `<div style="position: absolute; ${posStyle}">${inner}</div>`;
}

function xmlRenderLayoutNodeWithFrameGravity(el, ctx, parentShort) {
  if (!el) return "";
  const short = el.nodeName.split(".").pop();
  if (
    isLinearLike(short) ||
    isFrameLike(short) ||
    isRelativeLike(short) ||
    isConstraintLike(short) ||
    short === "merge"
  ) {
    return xmlRenderLayoutNode(el, ctx);
  }
  const gravity = xmlGetAttr(el, "layout_gravity") || "";
  const align = xmlLayoutGravityToAlignSelf(gravity, "vertical");
  const inner = xmlRenderLayoutNode(el, ctx);
  if (!align) return inner;
  return `<div style="align-self: ${align}; width: 100%; display: flex; flex-direction: column; align-items: ${align === "center" ? "center" : align === "flex-end" ? "flex-end" : "flex-start"};">${inner}</div>`;
}

function xmlEmptyContainerHint(tag) {
  return `<div class="xml-placeholder-box">${xmlEscapeHtml(tag)} (пусто)</div>`;
}

function xmlRenderSimpleView(el, short, style, styleHints) {
  styleHints = styleHints || {};

  const textAttr = xmlGetAttr(el, "text");
  const hintAttr = xmlGetAttr(el, "hint");
  const srcAttr =
    xmlGetAttr(el, "src") ||
    xmlGetAttr(el, "srcCompat") ||
    xmlGetAttr(el, "app:srcCompat");
  const textSize = xmlGetAttr(el, "textSize");
  const textColor = xmlGetAttr(el, "textColor");
  const textStyleAttr = xmlGetAttr(el, "textStyle");
  const textAlignment = xmlGetAttr(el, "textAlignment");
  const textAllCaps = xmlGetAttr(el, "textAllCaps");

  if (textSize) {
    const m = String(textSize).match(/^(-?\d+(?:\.\d+)?)(sp|dp|px)?$/);
    if (m) style.push(`font-size: ${parseFloat(m[1])}px`);
  } else if (styleHints.textSize) {
    style.push(`font-size: ${styleHints.textSize}px`);
  }

  if (textColor) {
    const c = xmlSafeColor(xmlResolveColor(textColor));
    if (c) style.push(`color: ${c}`);
  } else if (
    !style.some((s) => s.startsWith("color:")) &&
    (short === "Button" || styleHints.isButton)
  ) {
    style.push("color: #FFFFFF");
  }

  if (textStyleAttr) {
    if (String(textStyleAttr).includes("bold")) style.push("font-weight: 600");
    if (String(textStyleAttr).includes("italic"))
      style.push("font-style: italic");
  }

  if (textAlignment) {
    if (textAlignment === "center" || textAlignment === "center_horizontal")
      style.push("text-align: center");
    else if (textAlignment === "viewEnd" || textAlignment === "textEnd")
      style.push("text-align: right");
  }

  if (
    String(textAllCaps || "").toLowerCase() === "true" ||
    styleHints.isButton
  ) {
    style.push("text-transform: uppercase");
  }

  const styleStr = style.length ? ` style="${style.join("; ")}"` : "";
  const viewClass = `xml-view-node xml-view-${short.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const textHtml = (val) => {
    if (!val) return "";
    const v = xmlPreviewValue(val);
    if (v == null || v === "") return "";
    if (/^\[.+\]$/.test(v) || String(v).startsWith("🖼 ")) {
      return `<span class="xml-placeholder" title="${xmlEscapeAttr(String(val))}">${xmlEscapeHtml(v)}</span>`;
    }
    return xmlEscapeHtml(String(v));
  };

  if (short === "TextView") {
    const c =
      textHtml(textAttr) || `<span class="xml-placeholder">[TextView]</span>`;
    return `<div class="${viewClass} xml-view-text"${styleStr}>${c}</div>`;
  }

  if (
    short === "Button" ||
    short === "MaterialButton" ||
    short === "ToggleButton" ||
    styleHints.isButton
  ) {
    const c =
      textHtml(textAttr) || `<span class="xml-placeholder">[${short}]</span>`;
    let cls = "xml-view-button";
    if (styleHints.outlined) cls += " xml-view-button-outlined";
    if (styleHints.textOnly) cls += " xml-view-button-text";
    return `<div class="${viewClass} ${cls}"${styleStr}>${c}</div>`;
  }

  if (
    short === "EditText" ||
    short === "TextInputEditText" ||
    short === "TextInputLayout" ||
    short === "TextInputEditTextOutlined"
  ) {
    const h = hintAttr ? xmlPreviewValue(hintAttr) : "EditText…";
    return `<div class="${viewClass} xml-view-edittext"${styleStr}><span class="xml-hint">${xmlEscapeHtml(String(h ?? ""))}</span></div>`;
  }

  if (
    short === "CheckBox" ||
    short === "RadioButton" ||
    short === "Switch" ||
    short === "SwitchCompat"
  ) {
    const c =
      textHtml(textAttr) || `<span class="xml-placeholder">[${short}]</span>`;
    let marker = "◻";
    if (short === "RadioButton") marker = "◯";
    else if (short === "Switch" || short === "SwitchCompat") marker = "⬭";
    return `<div class="${viewClass} xml-view-checkable"${styleStr}><span class="xml-bullet">${marker}</span> ${c}</div>`;
  }

  if (short === "Chip" || short === "MaterialChip") {
    const c =
      textHtml(textAttr) || `<span class="xml-placeholder">[Chip]</span>`;
    return `<div class="${viewClass} xml-view-chip"${styleStr}>${c}</div>`;
  }

  if (
    short === "ImageView" ||
    short === "ImageButton" ||
    short === "MaterialImageView" ||
    short === "AppCompatImageView"
  ) {
    const s = srcAttr ? String(srcAttr) : "";
    const label = s
      ? s.startsWith("@")
        ? s.slice(s.lastIndexOf("/") + 1)
        : s
      : "image";
    const hasWidth = style.some(
      (s) => s.includes("width:") && !s.includes("100%"),
    );
    if (!hasWidth) style.push("width: 24px", "height: 24px");
    return `<div class="${viewClass} xml-view-image"${styleStr}>🖼<div class="xml-image-label">${xmlEscapeHtml(label)}</div></div>`;
  }

  if (short === "ProgressBar" || short === "CircularProgressIndicator") {
    return `<div class="${viewClass}"${styleStr}><div class="xml-spinner"></div></div>`;
  }

  if (
    short === "RecyclerView" ||
    short === "ListView" ||
    short === "GridView" ||
    short === "ViewPager" ||
    short === "ViewPager2" ||
    short === "NavHostFragment"
  ) {
    return `<div class="${viewClass}"${styleStr}><div class="xml-placeholder-box">📋 ${xmlEscapeHtml(short)} (данные не загружены)</div></div>`;
  }

  if (short === "CardView" || short === "MaterialCardView") {
    const radius = 12;
    style.push(`border-radius: ${radius}px`);
    style.push(
      "box-shadow: 0 1px 3px rgba(0,0,0,0.12), 0 2px 6px rgba(0,0,0,0.08)",
    );
    if (!style.some((s) => s.startsWith("background-color:"))) {
      style.push("background-color: #F7F2FA");
    }
    const merged = style.slice();
    let inner = "";
    for (const c of el.children) inner += xmlRenderLayoutNode(c, ctxGlobal);
    return `<div class="${viewClass} xml-view-card" style="${merged.join("; ")}">${inner || xmlEmptyContainerHint(short)}</div>`;
  }

  if (
    short === "Toolbar" ||
    short === "MaterialToolbar" ||
    short === "AppBarLayout"
  ) {
    return `<div class="${viewClass} xml-view-toolbar"${styleStr}>${xmlEscapeHtml(textAttr || "Toolbar")}</div>`;
  }

  if (
    short === "FloatingActionButton" ||
    short === "ExtendedFloatingActionButton"
  ) {
    return `<div class="${viewClass} xml-view-fab"${styleStr}>＋</div>`;
  }

  if (short === "BottomNavigationView") {
    return `<div class="${viewClass} xml-view-bottomnav"${styleStr}>▤ Bottom Navigation</div>`;
  }

  if (short === "TabLayout") {
    return `<div class="${viewClass} xml-view-tabs"${styleStr}>Tab 1 &nbsp;|&nbsp; Tab 2 &nbsp;|&nbsp; Tab 3</div>`;
  }

  if (short === "include") {
    const layout = xmlGetAttr(el, "layout") || "";
    return `<div class="${viewClass}"${styleStr}><div class="xml-placeholder-box">📎 include ${xmlEscapeHtml(layout)}</div></div>`;
  }
  if (short === "fragment") {
    const name = xmlGetAttr(el, "name") || "fragment";
    return `<div class="${viewClass}"${styleStr}><div class="xml-placeholder-box">🧩 ${xmlEscapeHtml(name)}</div></div>`;
  }
  if (short === "ViewStub") {
    return `<div class="${viewClass}"${styleStr}><div class="xml-placeholder-box">ViewStub</div></div>`;
  }
  if (short === "View" || short === "Space") {
    return `<div class="${viewClass}"${styleStr}></div>`;
  }

  if (el.children.length === 0) {
    const c =
      textHtml(textAttr) ||
      `<div class="xml-placeholder-box">${xmlEscapeHtml(short)}</div>`;
    return `<div class="${viewClass}"${styleStr}>${c}</div>`;
  }
  let inner = "";
  for (const c of el.children) inner += xmlRenderLayoutNode(c, ctxGlobal);
  return `<div class="${viewClass}"${styleStr}>${inner}</div>`;
}

// ─── Единая точка входа ───

function xmlParseXml(xmlString) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(xmlString, "application/xml");
  } catch (e) {
    return { ok: false, error: "XML не парсится: " + (e.message || e) };
  }
  const err = doc.querySelector("parsererror");
  if (err) {
    return {
      ok: false,
      error: "Ошибка XML: " + (err.textContent || "parse error").slice(0, 300),
    };
  }
  const root = doc.documentElement;
  if (!root) return { ok: false, error: "Пустой XML" };

  if (root.nodeName === "vector") {
    const v = xmlParseVector(xmlString);
    if (!v.ok) return v;
    return { ...v, kind: "vector" };
  }

  const l = xmlParseLayout(xmlString);
  if (!l.ok) return l;
  return { ...l, kind: "layout" };
}

// ============ UI ============

function isActiveTabXml() {
  const t = getActiveTab();
  if (!t || t.kind !== "text") return false;
  return getExt(t.path) === ".xml";
}

function updateXmlPreviewButton() {
  if (!xmlPreviewBtn) return;
  const isXml = isActiveTabXml();
  xmlPreviewBtn.style.display = isXml ? "" : "none";
  xmlPreviewBtn.classList.toggle("active", isXml && xmlPreviewOpen);
}

function toggleXmlPreview() {
  if (!isActiveTabXml()) return;
  xmlPreviewOpen = !xmlPreviewOpen;
  if (xmlPreviewOpen && mdPreviewOpen) {
    mdPreviewOpen = false;
    if (mdPreviewPanel) mdPreviewPanel.style.display = "none";
    if (mdPreviewBtn) mdPreviewBtn.classList.remove("active");
  }
  if (xmlPreviewPanel) {
    xmlPreviewPanel.style.display = xmlPreviewOpen ? "" : "none";
  }
  if (xmlPreviewBtn) {
    xmlPreviewBtn.classList.toggle("active", xmlPreviewOpen);
  }
  if (xmlPreviewOpen) renderXmlPreview();
  saveState();
}

function renderXmlPreview() {
  if (!xmlPreviewPanel || !isActiveTabXml()) return;
  const bodyEl = document.getElementById("xmlPreviewBody");
  const infoEl = document.getElementById("xmlPreviewInfo");
  if (!bodyEl) return;

  const xml = getEditorValue();
  if (!xml || !xml.trim()) {
    if (infoEl) {
      infoEl.textContent = "";
      infoEl.title = "";
    }
    bodyEl.innerHTML = '<div class="xml-preview-empty">Файл пуст</div>';
    return;
  }

  const res = xmlParseXml(xml);
  if (!res.ok) {
    if (infoEl) {
      infoEl.textContent = "";
      infoEl.title = "";
    }
    bodyEl.innerHTML =
      '<div class="xml-preview-error">' +
      xmlEscapeHtml(res.error || "Ошибка") +
      "</div>";
    return;
  }

  if (res.kind === "vector") {
    if (infoEl) {
      const dims =
        res.width > 0 && res.height > 0
          ? `${res.width}×${res.height}dp`
          : `${res.viewportWidth}×${res.viewportHeight}`;
      infoEl.textContent = `Vector · viewport ${res.viewportWidth}×${res.viewportHeight} · ${dims}`;
      infoEl.title = "";
    }
    bodyEl.innerHTML = `<div class="xml-preview-svg-wrap">${res.svg}</div>`;
    return;
  }

  if (res.kind === "layout") {
    if (infoEl) {
      const warnSuffix = res.warnings.length
        ? ` · ⚠️ ${res.warnings.length} упрощ.`
        : "";
      infoEl.textContent = `Layout · ${res.rootTag}${warnSuffix}`;
      infoEl.title = res.warnings.join("\n");
    }
    bodyEl.innerHTML = `<div class="xml-device-frame"><div class="xml-layout-preview">${res.html}</div></div>`;
    return;
  }

  bodyEl.innerHTML = '<div class="xml-preview-error">Неизвестный тип XML</div>';
}

function scheduleXmlPreviewRender() {
  if (!xmlPreviewOpen || !isActiveTabXml()) return;
  if (_xmlPreviewDebounce) clearTimeout(_xmlPreviewDebounce);
  _xmlPreviewDebounce = setTimeout(() => {
    _xmlPreviewDebounce = null;
    renderXmlPreview();
  }, 400);
}
