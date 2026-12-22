// ==UserScript==
// @name           Urlbar Shortcuts
// @description    Icon-only website shortcuts around Zen's new-tab popup, plus "press new-tab again = real new tab".
// @include        main
// ==/UserScript==

(function () {
  "use strict";

  if (location.href !== "chrome://browser/content/browser.xhtml") return;
  if (window.__zenUrlbarShortcuts) return;
  window.__zenUrlbarShortcuts = true;

  /* ====================================================================
   * Constants
   * ==================================================================== */
  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const PREF_DATA = "zen-urlbar-shortcuts.data";
  const PREF_SECOND = "zen-urlbar-shortcuts.second-press-opens-tab"; // bool, default true
  const PREF_ATTR = "zen-urlbar-shortcuts.newtab-attribute"; // string, default "zen-newtab"
  const PREF_DEBUG = "zen-urlbar-shortcuts.debug"; // bool, default false

  const ZONES = ["top", "bottom", "left", "right"];
  const ZONE_LABELS = { top: "Top", bottom: "Bottom", left: "Left", right: "Right" };
  const ICON_PX = 64; // stored icon size (shown at 28px, so it stays sharp on HiDPI)
  const MAX_ITEMS = 60;
  const MAX_PREF_CHARS = 900000; // Firefox string prefs max out at 1 MB
  const COG = 30;
  const GAP = 12;

  const FEATHER_COG = [
    { t: "circle", cx: 12, cy: 12, r: 3 },
    {
      d:
        "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z",
    },
  ];
  const PLUS = [{ d: "M12 5v14M5 12h14" }];

  /* ====================================================================
   * Small helpers
   * ==================================================================== */
  const dbg = (...args) => {
    try {
      if (Services.prefs.getBoolPref(PREF_DEBUG, false)) console.log("[urlbar-shortcuts]", ...args);
    } catch (e) {
      /* ignore */
    }
  };

  function h(tag, attrs, ...kids) {
    const el = document.createElementNS(HTML_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids) if (kid !== null && kid !== undefined) el.append(kid);
    return el;
  }

  function svgIcon(shapes, size) {
    const s = document.createElementNS(SVG_NS, "svg");
    const set = (el, o) => {
      for (const [k, v] of Object.entries(o)) el.setAttribute(k, String(v));
    };
    set(s, {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    for (const shape of shapes) {
      const { t, ...rest } = shape;
      const el = document.createElementNS(SVG_NS, t || "path");
      set(el, rest);
      s.append(el);
    }
    return s;
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function normalizeUrl(input) {
    let s = String(input === null || input === undefined ? "" : input).trim();
    if (!s || s.length > 2000) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
    let u;
    try {
      u = new URL(s);
    } catch (e) {
      return null;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname;
    if (!host) return null;
    if (!(host.includes(".") || host === "localhost" || host.startsWith("["))) return null;
    return u.href;
  }

  const isSafeIcon = (s) =>
    typeof s === "string" &&
    s.length < 300000 &&
    /^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/.test(s);

  /* ====================================================================
   * Data (one JSON string in a pref, shared by every window)
   * ==================================================================== */
  const emptyData = () => ({
    v: 1,
    zones: { top: false, bottom: false, left: false, right: false },
    items: [],
  });

  function sanitizeData(raw) {
    const d = emptyData();
    if (!raw || typeof raw !== "object") return d;
    for (const z of ZONES) d.zones[z] = !!(raw.zones && raw.zones[z]);
    const seen = new Set();
    const list = Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS) : [];
    for (const it of list) {
      if (!it || typeof it !== "object") continue;
      const url = normalizeUrl(it.url);
      if (!url || !ZONES.includes(it.zone)) continue;
      let id = typeof it.id === "string" && /^[\w-]{1,40}$/.test(it.id) ? it.id : uid();
      if (seen.has(id)) id = uid();
      seen.add(id);
      const icon = isSafeIcon(it.icon) ? it.icon : null;
      d.items.push({ id, url, zone: it.zone, icon, custom: !!(it.custom && icon) });
    }
    return d;
  }

  function loadData() {
    try {
      const raw = Services.prefs.getStringPref(PREF_DATA, "");
      if (!raw) return emptyData();
      return sanitizeData(JSON.parse(raw));
    } catch (e) {
      dbg("loadData failed", e);
      return emptyData();
    }
  }

  function saveData(d) {
    const json = JSON.stringify(d);
    if (json.length > MAX_PREF_CHARS) throw new Error("Too much data to store (too many custom icons).");
    Services.prefs.setStringPref(PREF_DATA, json);
  }

  function mutate(fn) {
    const d = loadData();
    fn(d);
    saveData(d);
  }

  /* ====================================================================
   * State + DOM references
   * ==================================================================== */
  const state = {
    data: emptyData(),
    shown: false,
    editing: false,
    menuFor: null,
    holdUntil: 0, // keeps "editing" alive while a native dialog is open
  };

  let urlbar = null;
  let newtabAttr = "zen-newtab";
  let root, cog, panel, menu;
  const zoneEls = {};
  let raf = 0;
  let mo = null;
  let pollTimer = 0;
  let prefObserver = null;
  const hasPopover = () => !!root && typeof root.showPopover === "function";

  /* ====================================================================
   * Popup detection + geometry
   * ==================================================================== */
  function panelRect() {
    if (!urlbar) return null;
    const cands = [urlbar, document.getElementById("urlbar-background")];
    try {
      if (urlbar.view && urlbar.view.panel) cands.push(urlbar.view.panel);
    } catch (e) {
      /* ignore */
    }
    let l = Infinity,
      t = Infinity,
      r = -Infinity,
      b = -Infinity;
    for (const el of cands) {
      if (!el) continue;
      const rc = el.getBoundingClientRect();
      if (rc.width < 40 || rc.height < 20) continue;
      l = Math.min(l, rc.left);
      t = Math.min(t, rc.top);
      r = Math.max(r, rc.right);
      b = Math.max(b, rc.bottom);
    }
    if (l === Infinity) return null;
    return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
  }

  // True only while Zen's floating *new-tab* popup is visible.
  function popupOpen() {
    if (!urlbar || !urlbar.hasAttribute(newtabAttr)) return false;
    let viewOpen = false;
    try {
      viewOpen = !!(urlbar.view && urlbar.view.isOpen);
    } catch (e) {
      /* ignore */
    }
    const visible =
      urlbar.hasAttribute("breakout-extend") ||
      urlbar.hasAttribute("zen-floating-urlbar") ||
      urlbar.hasAttribute("open") ||
      viewOpen;
    return visible && !!panelRect();
  }

  /* ====================================================================
   * Opening things
   * ==================================================================== */
  function closePopup() {
    try {
      window.gURLBar.view.close();
    } catch (e) {
      /* ignore */
    }
    try {
      window.gURLBar.handleRevert();
    } catch (e) {
      /* ignore */
    }
    try {
      window.gURLBar.blur();
    } catch (e) {
      /* ignore */
    }
  }

  function defaultNewTabURL() {
    try {
      if (typeof window.BROWSER_NEW_TAB_URL === "string" && window.BROWSER_NEW_TAB_URL) {
        return window.BROWSER_NEW_TAB_URL;
      }
    } catch (e) {
      /* ignore */
    }
    try {
      if (window.AboutNewTab && window.AboutNewTab.newTabURL) return window.AboutNewTab.newTabURL;
    } catch (e) {
      /* ignore */
    }
    try {
      const svc = Cc["@mozilla.org/browser/aboutnewtab-service;1"].getService(Ci.nsIAboutNewTabService);
      if (svc.newTabURL) return svc.newTabURL;
    } catch (e) {
      /* ignore */
    }
    return "about:newtab";
  }

  function openUrl(url, where) {
    try {
      window.openTrustedLinkIn(url, where);
      return;
    } catch (e) {
      dbg("openTrustedLinkIn failed", e);
    }
    try {
      const tab = window.gBrowser.addTrustedTab(url);
      if (where !== "tabshifted") window.gBrowser.selectedTab = tab;
    } catch (e) {
      dbg("addTrustedTab failed", e);
    }
  }

  function openDefaultNewTab() {
    const url = defaultNewTabURL();
    dbg("second press -> opening", url);
    closePopup();
    openUrl(url, "tab");
  }

  function openNewTabPopup() {
    try {
      const cmd = document.getElementById("cmd_newNavigatorTabNoEvent");
      if (cmd && typeof cmd.doCommand === "function") {
        cmd.doCommand();
        return true;
      }
    } catch (e) {
      dbg("reopen via command failed", e);
    }
    try {
      if (window.BrowserCommands && window.BrowserCommands.openTab) {
        window.BrowserCommands.openTab();
        return true;
      }
    } catch (e) {
      dbg("reopen via BrowserCommands failed", e);
    }
    return false;
  }

  // Capture-phase hook on the browser's "new tab" commands (Ctrl+T or whatever hotkey
  // Zen has assigned): if the popup is already open, make a real new tab instead.
  function onCommand(e) {
    const id = e.target && e.target.id;
    if (!id) return;
    dbg("command event:", id);
    if (id !== "cmd_newNavigatorTab" && id !== "cmd_newNavigatorTabNoEvent") return;
    let enabled = true;
    try {
      enabled = Services.prefs.getBoolPref(PREF_SECOND, true);
    } catch (err) {
      /* ignore */
    }
    if (!enabled) return;
    const open = popupOpen();
    dbg("new-tab command; popup open:", open);
    if (!open) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    openDefaultNewTab();
  }

  /* ====================================================================
   * Icons: discovery, download, normalisation to a small PNG data URL
   * ==================================================================== */
  async function fetchWithTimeout(url, ms) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), ms);
    try {
      return await fetch(url, { signal: ac.signal, redirect: "follow", credentials: "omit" });
    } finally {
      clearTimeout(timer);
    }
  }

  function guessType(url) {
    const m = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(url);
    const ext = m ? m[1].toLowerCase() : "";
    const map = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      ico: "image/x-icon",
      bmp: "image/bmp",
      avif: "image/avif",
    };
    return map[ext] || "application/octet-stream";
  }

  async function responseToImageBlob(res, url) {
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (ct.startsWith("text/") || ct === "application/json") throw new Error("not an image");
    const buf = await res.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 5000000) throw new Error("empty or too large");
    return new Blob([buf], { type: ct.startsWith("image/") ? ct : guessType(url) });
  }

  async function toIconDataURL(blob) {
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = new window.Image();
      const loaded = new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("image could not be decoded"));
      });
      img.src = objUrl;
      await loaded;
      const w = img.naturalWidth || ICON_PX;
      const hgt = img.naturalHeight || ICON_PX;
      const canvas = h("canvas");
      canvas.width = ICON_PX;
      canvas.height = ICON_PX;
      const g = canvas.getContext("2d");
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      const scale = Math.min(ICON_PX / w, ICON_PX / hgt, 8);
      const dw = w * scale;
      const dh = hgt * scale;
      g.drawImage(img, (ICON_PX - dw) / 2, (ICON_PX - dh) / 2, dw, dh);
      return canvas.toDataURL("image/png");
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  async function discoverIcons(pageUrl) {
    const found = [];
    try {
      const res = await fetchWithTimeout(pageUrl, 8000);
      const ct = res.headers.get("content-type") || "";
      if (res.ok && /html/i.test(ct)) {
        const text = (await res.text()).slice(0, 500000);
        const doc = new DOMParser().parseFromString(text, "text/html");
        const base = res.url || pageUrl;
        for (const link of doc.querySelectorAll("link[rel][href]")) {
          const rel = (link.getAttribute("rel") || "").toLowerCase().split(/\s+/);
          const apple = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
          if (!apple && !rel.includes("icon")) continue;
          let href;
          try {
            href = new URL(link.getAttribute("href"), base).href;
          } catch (e) {
            continue;
          }
          if (!/^(https?:|data:image\/)/i.test(href)) continue;
          let size = 0;
          for (const part of (link.getAttribute("sizes") || "").split(/\s+/)) {
            const m = /^(\d+)x(\d+)$/i.exec(part);
            if (m) size = Math.max(size, Math.min(parseInt(m[1], 10), 512));
          }
          if (!size) size = /\.svg(?:$|\?)/i.test(href) || link.getAttribute("type") === "image/svg+xml" ? 256 : apple ? 180 : 32;
          found.push({ href, score: size + (apple ? 0.5 : 0) });
        }
      }
    } catch (e) {
      dbg("page fetch for icons failed", e && e.message);
    }
    found.sort((a, b) => b.score - a.score);
    const list = found.map((f) => f.href);
    try {
      list.push(new URL(pageUrl).origin + "/favicon.ico");
    } catch (e) {
      /* ignore */
    }
    return [...new Set(list)];
  }

  async function fetchSiteIcon(pageUrl) {
    let candidates = [];
    try {
      candidates = await discoverIcons(pageUrl);
    } catch (e) {
      dbg("discoverIcons failed", e);
    }
    for (const href of candidates.slice(0, 6)) {
      try {
        const res = await fetchWithTimeout(href, 8000);
        if (!res.ok) continue;
        const blob = await responseToImageBlob(res, href);
        return await toIconDataURL(blob);
      } catch (e) {
        dbg("icon candidate failed:", href, e && e.message);
      }
    }
    return null;
  }

  async function iconFromImageUrl(url) {
    const res = await fetchWithTimeout(url, 10000);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return toIconDataURL(await responseToImageBlob(res, url));
  }

  async function iconFromFile(path) {
    const bytes = await IOUtils.read(path);
    if (!bytes.byteLength || bytes.byteLength > 5000000) throw new Error("file is empty or larger than 5 MB");
    return toIconDataURL(new Blob([bytes], { type: guessType(path) }));
  }

  const tileCache = new Map();
  function tileFor(url) {
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch (e) {
      /* ignore */
    }
    if (tileCache.has(host)) return tileCache.get(host);
    let out =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    try {
      const c = h("canvas");
      c.width = ICON_PX;
      c.height = ICON_PX;
      const g = c.getContext("2d");
      let hash = 0;
      for (const ch of host) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      g.fillStyle = "hsl(" + (hash % 360) + " 45% 42%)";
      g.beginPath();
      if (g.roundRect) g.roundRect(0, 0, ICON_PX, ICON_PX, 14);
      else g.rect(0, 0, ICON_PX, ICON_PX);
      g.fill();
      g.fillStyle = "#fff";
      g.font = "600 34px sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText((host[0] || "?").toUpperCase(), ICON_PX / 2, ICON_PX / 2 + 2);
      out = c.toDataURL("image/png");
    } catch (e) {
      dbg("tile failed", e);
    }
    tileCache.set(host, out);
    return out;
  }

  async function refreshIcon(id) {
    const it = loadData().items.find((i) => i.id === id);
    if (!it || it.custom) return;
    const icon = await fetchSiteIcon(it.url);
    if (!icon) return;
    mutate((d) => {
      const t = d.items.find((i) => i.id === id);
      if (t && !t.custom && t.url === it.url) t.icon = icon;
    });
  }

  async function fillMissingIcons() {
    const missing = loadData().items.filter((i) => !i.icon && !i.custom);
    for (const it of missing) {
      try {
        await refreshIcon(it.id);
      } catch (e) {
        dbg("fillMissingIcons error", e);
      }
    }
  }

  /* ====================================================================
   * Native dialogs (these steal focus, so the popup may close; we re-open it)
   * ==================================================================== */
  async function runDialog(fn) {
    const wasEditing = state.editing;
    state.holdUntil = Infinity;
    closeMenu();
    try {
      return await fn();
    } catch (e) {
      dbg("dialog error", e);
      return null;
    } finally {
      state.holdUntil = Date.now() + 1200;
      setTimeout(() => {
        state.editing = wasEditing;
        if (!popupOpen()) openNewTabPopup();
        else render();
      }, 250);
    }
  }

  function alertBox(title, text) {
    try {
      Services.prompt.alert(window, title, text);
    } catch (e) {
      dbg("alert failed", e);
    }
  }

  async function askText(title, text, initial, validate) {
    let value = initial || "";
    for (;;) {
      const input = { value };
      let ok = false;
      try {
        ok = Services.prompt.prompt(window, title, text, input, null, {});
      } catch (e) {
        dbg("prompt failed", e);
        return null;
      }
      if (!ok) return null;
      const result = validate(input.value);
      if (result) return result;
      value = input.value;
      alertBox(title, "That doesn't look valid. Please try again (for example: github.com).");
    }
  }

  async function pickPath(kind, defaultName) {
    const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    const mode = kind === "save" ? Ci.nsIFilePicker.modeSave : Ci.nsIFilePicker.modeOpen;
    const title = kind === "image" ? "Choose an icon image" : kind === "save" ? "Export shortcuts" : "Import shortcuts";
    try {
      fp.init(window.browsingContext, title, mode);
    } catch (e) {
      fp.init(window, title, mode);
    }
    if (kind === "image") fp.appendFilters(Ci.nsIFilePicker.filterImages);
    else fp.appendFilter("JSON", "*.json");
    fp.appendFilters(Ci.nsIFilePicker.filterAll);
    if (defaultName) fp.defaultString = defaultName;
    const rv = await new Promise((resolve) => fp.open(resolve));
    if (rv !== Ci.nsIFilePicker.returnOK && rv !== Ci.nsIFilePicker.returnReplace) return null;
    return fp.file.path;
  }

  /* ====================================================================
   * Actions
   * ==================================================================== */
  function safeMutate(fn) {
    try {
      mutate(fn);
      return true;
    } catch (e) {
      alertBox("Urlbar Shortcuts", String((e && e.message) || e));
      return false;
    }
  }

  async function addShortcut(zone) {
    const url = await runDialog(() => askText("Add shortcut", "Website address:", "", normalizeUrl));
    if (!url) return;
    const id = uid();
    if (!safeMutate((d) => {
      if (d.items.length >= MAX_ITEMS) throw new Error("Shortcut limit reached (" + MAX_ITEMS + ").");
      d.items.push({ id, url, zone, icon: null, custom: false });
    })) return;
    refreshIcon(id).catch((e) => dbg("refreshIcon failed", e));
  }

  async function changeAddress(id) {
    const cur = state.data.items.find((i) => i.id === id);
    if (!cur) return;
    const url = await runDialog(() => askText("Change address", "Website address:", cur.url, normalizeUrl));
    if (!url || url === cur.url) return;
    if (safeMutate((d) => {
      const t = d.items.find((i) => i.id === id);
      if (t) {
        t.url = url;
        if (!t.custom) t.icon = null;
      }
    })) refreshIcon(id).catch((e) => dbg("refreshIcon failed", e));
  }

  async function setIconFromFile(id) {
    const icon = await runDialog(async () => {
      const path = await pickPath("image");
      if (!path) return null;
      try {
        return await iconFromFile(path);
      } catch (e) {
        alertBox("Custom icon", "Couldn't use that image: " + ((e && e.message) || e));
        return null;
      }
    });
    if (icon) safeMutate((d) => {
      const t = d.items.find((i) => i.id === id);
      if (t) {
        t.icon = icon;
        t.custom = true;
      }
    });
  }

  async function setIconFromUrl(id) {
    const icon = await runDialog(async () => {
      const raw = await askText("Custom icon", "Image address (URL):", "", normalizeUrl);
      if (!raw) return null;
      try {
        return await iconFromImageUrl(raw);
      } catch (e) {
        alertBox("Custom icon", "Couldn't download that image: " + ((e && e.message) || e));
        return null;
      }
    });
    if (icon) safeMutate((d) => {
      const t = d.items.find((i) => i.id === id);
      if (t) {
        t.icon = icon;
        t.custom = true;
      }
    });
  }

  function resetIcon(id) {
    if (safeMutate((d) => {
      const t = d.items.find((i) => i.id === id);
      if (t) {
        t.icon = null;
        t.custom = false;
      }
    })) refreshIcon(id).catch((e) => dbg("refreshIcon failed", e));
  }

  function removeShortcut(id) {
    safeMutate((d) => {
      d.items = d.items.filter((i) => i.id !== id);
    });
  }

  function moveShortcut(id, dir) {
    safeMutate((d) => {
      const idx = d.items.findIndex((i) => i.id === id);
      if (idx < 0) return;
      const zone = d.items[idx].zone;
      let j = idx + dir;
      while (j >= 0 && j < d.items.length && d.items[j].zone !== zone) j += dir;
      if (j < 0 || j >= d.items.length) return;
      [d.items[idx], d.items[j]] = [d.items[j], d.items[idx]];
    });
  }

  function toggleZone(zone) {
    safeMutate((d) => {
      d.zones[zone] = !d.zones[zone];
    });
  }

  async function exportShortcuts() {
    await runDialog(async () => {
      const path = await pickPath("save", "zen-urlbar-shortcuts.json");
      if (!path) return;
      const out = /\.json$/i.test(path) ? path : path + ".json";
      const payload = {
        format: "zen-urlbar-shortcuts",
        version: 1,
        exportedAt: new Date().toISOString(),
        zones: state.data.zones,
        items: state.data.items,
      };
      try {
        await IOUtils.writeUTF8(out, JSON.stringify(payload, null, 2));
        alertBox("Urlbar Shortcuts", "Exported " + state.data.items.length + " shortcut(s) to:\n" + out);
      } catch (e) {
        alertBox("Urlbar Shortcuts", "Export failed: " + ((e && e.message) || e));
      }
    });
  }

  async function importShortcuts() {
    await runDialog(async () => {
      const path = await pickPath("open");
      if (!path) return;
      let parsed;
      try {
        parsed = JSON.parse(await IOUtils.readUTF8(path));
      } catch (e) {
        alertBox("Urlbar Shortcuts", "That file isn't valid JSON.");
        return;
      }
      if (!parsed || parsed.format !== "zen-urlbar-shortcuts" || !Array.isArray(parsed.items)) {
        alertBox("Urlbar Shortcuts", "That file doesn't look like a Urlbar Shortcuts backup.");
        return;
      }
      const clean = sanitizeData(parsed);
      const ok = Services.prompt.confirm(
        window,
        "Import shortcuts",
        "Replace your current shortcuts with the " + clean.items.length + " shortcut(s) from this file?"
      );
      if (!ok) return;
      try {
        saveData(clean);
      } catch (e) {
        alertBox("Urlbar Shortcuts", String((e && e.message) || e));
        return;
      }
      fillMissingIcons().catch((e) => dbg("fillMissingIcons failed", e));
    });
  }

  /* ====================================================================
   * Rendering
   * ==================================================================== */
  function makeItem(it) {
    let host = it.url;
    try {
      host = new URL(it.url).hostname.replace(/^www\./, "");
    } catch (e) {
      /* ignore */
    }
    const img = h("img", { src: it.icon || tileFor(it.url), alt: "", draggable: "false" });
    return h("div", { class: "zus-item", role: "button", "data-act": "open", "data-id": it.id, title: host }, img);
  }

  function makeAdd(zone) {
    return h(
      "div",
      { class: "zus-add", role: "button", "data-act": "add", "data-zone": zone, title: "Add a shortcut here" },
      svgIcon(PLUS, 18)
    );
  }

  function renderPanel() {
    panel.replaceChildren();
    panel.append(h("div", { class: "zus-title" }, "Shortcut zones"));
    for (const z of ZONES) {
      panel.append(
        h(
          "div",
          { class: "zus-row", role: "button", "data-act": "zone", "data-zone": z },
          h("span", {}, ZONE_LABELS[z]),
          h("span", { class: "zus-sw", "data-on": state.data.zones[z] })
        )
      );
    }
    const anyZone = ZONES.some((z) => state.data.zones[z]);
    panel.append(
      h(
        "div",
        { class: "zus-hint" },
        anyZone
          ? "Click + to add a site. Right-click an icon to change its icon, move or remove it."
          : "Turn on at least one zone, then click + to add a site."
      )
    );
    panel.append(
      h(
        "div",
        { class: "zus-btns" },
        h("div", { class: "zus-btn", role: "button", "data-act": "export" }, "Export"),
        h("div", { class: "zus-btn", role: "button", "data-act": "import" }, "Import"),
        h("div", { class: "zus-btn primary", role: "button", "data-act": "done" }, "Done")
      )
    );
  }

  function render() {
    if (!root) return;
    for (const z of ZONES) {
      const el = zoneEls[z];
      el.replaceChildren();
      const enabled = state.data.zones[z];
      const items = state.data.items.filter((i) => i.zone === z);
      if (enabled) {
        for (const it of items) el.append(makeItem(it));
        if (state.editing) el.append(makeAdd(z));
      }
      el.hidden = !enabled || (!items.length && !state.editing);
    }
    cog.classList.toggle("zus-active", state.editing);
    panel.hidden = !state.editing;
    if (state.editing) renderPanel();
    layout();
  }

  function put(el, left, top, tx, ty, maxW, maxH) {
    el.style.left = Math.round(left) + "px";
    el.style.top = Math.round(top) + "px";
    el.style.transform = "translate(" + tx + "," + ty + ")";
    el.style.maxWidth = maxW ? Math.round(maxW) + "px" : "";
    el.style.maxHeight = maxH ? Math.round(maxH) + "px" : "";
  }

  function sizeSide(el, maxH, availW) {
    const ITEM = 44;
    const SP = 8;
    const n = el.children.length;
    if (el.hidden || !n) {
      el.style.width = "";
      return;
    }
    const colsFor = (h) => {
      const rows = Math.max(1, Math.floor((h + SP) / (ITEM + SP)));
      return { rows, cols: Math.ceil(n / rows) };
    };
    let { cols } = colsFor(maxH);
    const fit = Math.max(1, Math.floor((availW + SP) / (ITEM + SP)));
    if (cols > fit) {
      // Not enough room sideways: use more of the window height before adding columns.
      const tall = colsFor(Math.max(maxH, window.innerHeight - 40));
      cols = Math.max(tall.cols, 1);
      el.style.maxHeight = Math.round(Math.max(maxH, window.innerHeight - 40)) + "px";
    }
    el.style.width = cols * ITEM + (cols - 1) * SP + "px";
  }

  function layout() {
    if (!state.shown) return;
    const r = panelRect();
    if (!r) return;
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    const maxH = Math.max(120, Math.min(r.height, window.innerHeight - 40));
    const maxW = Math.max(r.width, 320);
    put(zoneEls.top, cx, r.top - GAP, "-50%", "-100%", maxW, null);
    put(zoneEls.bottom, cx, r.bottom + GAP, "-50%", "0", maxW, null);
    put(zoneEls.left, r.left - GAP, cy, "-100%", "-50%", null, maxH);
    put(zoneEls.right, r.right + GAP, cy, "0", "-50%", null, maxH);
    // Side zones: size them explicitly so extra columns always grow AWAY from the urlbar
    // (left zone: towards the left, right zone: towards the right), never over it.
    sizeSide(zoneEls.left, maxH, r.left - GAP - 8);
    sizeSide(zoneEls.right, maxH, window.innerWidth - (r.right + GAP) - 8);

    const ic = document.getElementById("urlbar-input-container");
    let ir = ic ? ic.getBoundingClientRect() : null;
    if (!ir || ir.width < 60 || ir.height < 20) {
      ir = { left: r.left, right: r.right, top: r.top, bottom: r.top + 48, height: 48 };
    }
    // The cog is centred exactly on the popup's top-left corner.
    const cogLeft = Math.round(r.left - COG / 2);
    const cogTop = Math.round(r.top - COG / 2);
    cog.style.left = cogLeft + "px";
    cog.style.top = cogTop + "px";
    // The settings panel opens to the right of the cog, kept fully on screen.
    let pl = cogLeft + COG + 8;
    let pt = cogTop;
    if (!panel.hidden) {
      const pw = panel.offsetWidth;
      const ph = panel.offsetHeight;
      pl = Math.max(8, Math.min(pl, window.innerWidth - pw - 8));
      pt = Math.max(8, Math.min(pt, window.innerHeight - ph - 8));
    }
    panel.style.left = Math.round(pl) + "px";
    panel.style.top = Math.round(pt) + "px";
  }

  /* ====================================================================
   * Context menu (custom, so the urlbar never loses focus)
   * ==================================================================== */
  function closeMenu() {
    if (!menu) return;
    menu.hidden = true;
    state.menuFor = null;
  }

  function openMenu(id, x, y) {
    state.menuFor = id;
    menu.replaceChildren();
    const mi = (act, label, extra) =>
      menu.append(h("div", { class: "zus-mi" + (extra ? " " + extra : ""), role: "button", "data-act": act }, label));
    mi("m-url", "Change address…");
    mi("m-file", "Custom icon from file…");
    mi("m-imgurl", "Custom icon from image URL…");
    mi("m-reset", "Use the website's icon");
    menu.append(h("div", { class: "zus-sep" }));
    mi("m-earlier", "Move earlier");
    mi("m-later", "Move later");
    menu.append(h("div", { class: "zus-sep" }));
    mi("m-remove", "Remove", "danger");
    menu.hidden = false;
    const mr = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - mr.width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - mr.height - 8)) + "px";
  }

  /* ====================================================================
   * Events
   * ==================================================================== */
  function onClick(e) {
    const t = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
    if (!t || !root.contains(t) || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const act = t.getAttribute("data-act");
    const id = t.getAttribute("data-id");
    const menuId = state.menuFor;
    switch (act) {
      case "open": {
        const it = state.data.items.find((i) => i.id === id);
        if (!it) return;
        openUrl(it.url, e.ctrlKey || e.metaKey ? "tabshifted" : "tab");
        closePopup();
        break;
      }
      case "add":
        addShortcut(t.getAttribute("data-zone"));
        break;
      case "cog":
        closeMenu();
        state.editing = !state.editing;
        render();
        break;
      case "done":
        state.editing = false;
        render();
        break;
      case "zone":
        toggleZone(t.getAttribute("data-zone"));
        break;
      case "export":
        exportShortcuts();
        break;
      case "import":
        importShortcuts();
        break;
      case "m-url":
        closeMenu();
        if (menuId) changeAddress(menuId);
        break;
      case "m-file":
        closeMenu();
        if (menuId) setIconFromFile(menuId);
        break;
      case "m-imgurl":
        closeMenu();
        if (menuId) setIconFromUrl(menuId);
        break;
      case "m-reset":
        closeMenu();
        if (menuId) resetIcon(menuId);
        break;
      case "m-earlier":
        closeMenu();
        if (menuId) moveShortcut(menuId, -1);
        break;
      case "m-later":
        closeMenu();
        if (menuId) moveShortcut(menuId, 1);
        break;
      case "m-remove":
        closeMenu();
        if (menuId) removeShortcut(menuId);
        break;
      default:
        break;
    }
  }

  function onAuxClick(e) {
    if (e.button !== 1) return;
    const t = e.target && e.target.closest ? e.target.closest('[data-act="open"]') : null;
    if (!t || !root.contains(t)) return;
    e.preventDefault();
    e.stopPropagation();
    const it = state.data.items.find((i) => i.id === t.getAttribute("data-id"));
    if (!it) return;
    openUrl(it.url, "tabshifted");
    closePopup();
  }

  function onContextMenu(e) {
    e.preventDefault();
    e.stopPropagation();
    const t = e.target && e.target.closest ? e.target.closest('[data-act="open"]') : null;
    if (!t || !root.contains(t)) {
      closeMenu();
      return;
    }
    openMenu(t.getAttribute("data-id"), e.clientX, e.clientY);
  }

  function onWindowMouseDown(e) {
    if (menu && !menu.hidden && !menu.contains(e.target)) closeMenu();
  }

  /* ====================================================================
   * Show / hide / sync loop
   * ==================================================================== */
  function show() {
    state.shown = true;
    state.data = loadData();
    document.documentElement.setAttribute("zus-open", "");
    if (hasPopover()) {
      try {
        if (!root.matches(":popover-open")) root.showPopover();
      } catch (e) {
        dbg("showPopover failed", e);
        root.classList.add("zus-fallback");
      }
    } else {
      root.classList.add("zus-fallback");
    }
    root.hidden = false;
    render();
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function hide() {
    state.shown = false;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    closeMenu();
    document.documentElement.removeAttribute("zus-open");
    if (hasPopover()) {
      try {
        if (root.matches(":popover-open")) root.hidePopover();
      } catch (e) {
        /* ignore */
      }
    }
    root.hidden = true;
    if (Date.now() >= state.holdUntil) state.editing = false;
  }

  function tick() {
    raf = 0;
    if (!state.shown) return;
    if (!popupOpen()) {
      hide();
      return;
    }
    layout();
    raf = requestAnimationFrame(tick);
  }

  function sync() {
    let open = false;
    try {
      open = popupOpen();
    } catch (e) {
      dbg("popupOpen threw", e);
    }
    if (open && !state.shown) show();
    else if (!open && state.shown) hide();
  }

  /* ====================================================================
   * Build + CSS
   * ==================================================================== */
  const CSS = `
.zus-root{position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;color:var(--arrowpanel-color,#fbfbfe);font:menu;font-size:12.5px;animation:zus-fade .14s ease-out;}
.zus-root.zus-fallback{z-index:2147483647;}
.zus-root[hidden]{display:none!important;}
@keyframes zus-fade{from{opacity:0}to{opacity:1}}
.zus-zone{position:absolute;display:flex;gap:8px;align-items:center;justify-content:center;width:max-content;pointer-events:none;}
.zus-zone[data-zone="left"],.zus-zone[data-zone="right"]{flex-direction:column;flex-wrap:wrap;align-content:flex-start;}
.zus-zone[data-zone="left"]{direction:rtl;}
.zus-zone[data-zone="top"],.zus-zone[data-zone="bottom"]{flex-direction:row;flex-wrap:wrap;}
.zus-zone[hidden]{display:none!important;}
.zus-item,.zus-add{box-sizing:border-box;display:flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;margin:0;padding:0;border:1px solid var(--arrowpanel-border-color,rgba(255,255,255,.14));border-radius:14px;background:color-mix(in srgb,var(--arrowpanel-background,#1c1b22) 92%,transparent);color:inherit;cursor:pointer;pointer-events:auto;box-shadow:0 4px 16px rgba(0,0,0,.28);transition:transform .12s ease,border-color .12s ease;user-select:none;}
.zus-item:hover,.zus-add:hover{transform:translateY(-2px) scale(1.06);border-color:var(--zen-primary-color,rgba(255,255,255,.4));}
.zus-item img{width:28px;height:28px;object-fit:contain;border-radius:6px;pointer-events:none;}
.zus-add{border-style:dashed;opacity:.9;}
.zus-cog{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:10px;border:1px solid transparent;color:inherit;opacity:.7;cursor:pointer;pointer-events:auto;transition:opacity .12s ease,background-color .12s ease;user-select:none;}
.zus-cog:hover{opacity:1;background:color-mix(in srgb,currentColor 12%,transparent);}
.zus-cog.zus-active{opacity:1;background:color-mix(in srgb,var(--zen-primary-color,#6aa9ff) 30%,transparent);}
.zus-panel,.zus-menu{position:absolute;box-sizing:border-box;padding:10px;border-radius:14px;background:var(--arrowpanel-background,#1c1b22);color:var(--arrowpanel-color,#fbfbfe);border:1px solid var(--arrowpanel-border-color,rgba(255,255,255,.14));box-shadow:0 10px 30px rgba(0,0,0,.4);pointer-events:auto;user-select:none;}
.zus-panel{width:240px;display:flex;flex-direction:column;gap:4px;}
.zus-panel[hidden],.zus-menu[hidden]{display:none!important;}
.zus-title{font-weight:600;padding:2px 8px 6px;opacity:.9;}
.zus-row{display:flex;align-items:center;justify-content:space-between;padding:7px 8px;border-radius:8px;cursor:pointer;}
.zus-row:hover,.zus-mi:hover,.zus-btn:hover{background:color-mix(in srgb,currentColor 12%,transparent);}
.zus-sw{position:relative;width:28px;height:16px;border-radius:8px;background:color-mix(in srgb,currentColor 25%,transparent);transition:background-color .12s ease;}
.zus-sw::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .12s ease;}
.zus-sw[data-on]{background:var(--zen-primary-color,#6aa9ff);}
.zus-sw[data-on]::after{transform:translateX(12px);}
.zus-hint{padding:6px 8px;font-size:11.5px;opacity:.7;line-height:1.35;}
.zus-btns{display:flex;gap:6px;padding-top:4px;}
.zus-btn{flex:1;text-align:center;padding:7px 8px;border-radius:8px;border:1px solid var(--arrowpanel-border-color,rgba(255,255,255,.14));cursor:pointer;}
.zus-btn.primary{background:var(--zen-primary-color,#6aa9ff);border-color:transparent;color:#fff;}
.zus-btn.primary:hover{filter:brightness(1.1);background:var(--zen-primary-color,#6aa9ff);}
.zus-menu{min-width:200px;padding:6px;}
.zus-mi{padding:7px 10px;border-radius:8px;cursor:pointer;white-space:nowrap;}
.zus-mi.danger{color:#ff8a8a;}
.zus-sep{height:1px;margin:4px 6px;background:var(--arrowpanel-border-color,rgba(255,255,255,.14));}
:root[zus-open] #urlbar-input{padding-inline-end:44px!important;}
`;

  function build() {
    const style = h("style", { id: "zus-style" });
    style.textContent = CSS;
    document.documentElement.append(style);

    root = h("div", { class: "zus-root", id: "zus-root" });
    if (typeof root.showPopover === "function") root.setAttribute("popover", "manual");
    root.hidden = true;
    for (const z of ZONES) {
      zoneEls[z] = h("div", { class: "zus-zone", "data-zone": z, hidden: true });
      root.append(zoneEls[z]);
    }
    cog = h("div", { class: "zus-cog", role: "button", "data-act": "cog", title: "Shortcut settings" }, svgIcon(FEATHER_COG, 16));
    panel = h("div", { class: "zus-panel", hidden: true });
    menu = h("div", { class: "zus-menu", hidden: true });
    root.append(cog, panel, menu);

    // Keep focus inside the urlbar: without this, clicking would blur it and close the popup.
    root.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    root.addEventListener("click", onClick);
    root.addEventListener("auxclick", onAuxClick);
    root.addEventListener("contextmenu", onContextMenu);
    document.documentElement.append(root);
  }

  /* ====================================================================
   * Init / cleanup
   * ==================================================================== */
  function init() {
    urlbar = document.getElementById("urlbar");
    if (!urlbar) {
      console.warn("[urlbar-shortcuts] #urlbar not found; mod inactive.");
      return;
    }
    try {
      newtabAttr = Services.prefs.getStringPref(PREF_ATTR, "zen-newtab") || "zen-newtab";
    } catch (e) {
      /* ignore */
    }
    state.data = loadData();
    build();

    prefObserver = {
      observe() {
        state.data = loadData();
        if (state.shown) render();
      },
    };
    Services.prefs.addObserver(PREF_DATA, prefObserver);

    mo = new MutationObserver(sync);
    mo.observe(urlbar, {
      attributes: true,
      attributeFilter: [newtabAttr, "breakout-extend", "zen-floating-urlbar", "open", "focused"],
    });
    pollTimer = setInterval(sync, 500); // safety net in case an attribute change is missed
    window.addEventListener("resize", layout);
    window.addEventListener("command", onCommand, true);
    window.addEventListener("mousedown", onWindowMouseDown, true);
    window.addEventListener("unload", cleanup, { once: true });

    window.zenUrlbarShortcutsDebug = () => ({
      attributes: urlbar.getAttributeNames(),
      newtabAttr,
      popupOpen: popupOpen(),
      rect: panelRect(),
      newTabURL: defaultNewTabURL(),
      data: state.data,
    });

    setTimeout(() => fillMissingIcons().catch((e) => dbg("fillMissingIcons failed", e)), 4000);
    sync();
    dbg("loaded; newtab attribute =", newtabAttr);
  }

  function cleanup() {
    try {
      if (mo) mo.disconnect();
      if (pollTimer) clearInterval(pollTimer);
      if (raf) cancelAnimationFrame(raf);
      if (prefObserver) Services.prefs.removeObserver(PREF_DATA, prefObserver);
      window.removeEventListener("command", onCommand, true);
      window.removeEventListener("mousedown", onWindowMouseDown, true);
      window.removeEventListener("resize", layout);
    } catch (e) {
      /* ignore */
    }
  }

  if (window.gBrowserInit && window.gBrowserInit.delayedStartupFinished) {
    init();
  } else {
    const obs = {
      observe(subject) {
        if (subject !== window) return;
        Services.obs.removeObserver(obs, "browser-delayed-startup-finished");
        init();
      },
    };
    Services.obs.addObserver(obs, "browser-delayed-startup-finished");
  }
})();
