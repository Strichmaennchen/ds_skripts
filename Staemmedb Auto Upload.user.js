// ==UserScript==
// @name         Staemmedb Auto Upload
// @namespace    https://staemmedb.de/
// @version      2.0.7
// @description  Lädt Berichte zu Truppen, Gebäuden und SOS automatisch im Hintergrund zu staemmedb.de hoch.
// @include      *://*.die-staemme.de/*
// @match        *://*.die-staemme.de/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      *
// ==/UserScript==

// ==Anforderungen==
// Premium Account notwendig
// Anzahl angezeigter Bericht auf min. 100 setzen
// Anzahl angezeigter Dörfer für Truppen und Gebäude auf min. 100 setzen

(function () {
  "use strict";

  // Guard gegen Doppelstart
  if (typeof window !== "undefined") {
    if (window.__UAD_STAEMMEDB_AUTO_UPLOAD_ACTIVE) return;
    window.__UAD_STAEMMEDB_AUTO_UPLOAD_ACTIVE = true;
  }

  const uw =
    typeof unsafeWindow !== "undefined" && unsafeWindow ? unsafeWindow : window;

  const MODULE_ID = "staemmedb-auto-upload";
  var DEFAULT_SOS_RENAME_ENABLED = true;

  // ====== Debugoptions ======
  if (typeof window.__STAEMMEDB_DEBUG === "undefined")
    window.__STAEMMEDB_DEBUG = true;
  if (typeof window.__STAEMMEDB_TIMER_DEBUG === "undefined")
    window.__STAEMMEDB_TIMER_DEBUG = false; // sekündliches Print an/aus
  if (typeof window.__STAEMMEDB_DEBUG_PANEL === "undefined")
    window.__STAEMMEDB_DEBUG_PANEL = false;
  // ====== Config / Keys ======
  var hostNs = location.hostname.replace(/\./g, "_");
  var LAST_UPLOAD_TROOPS_KEY = "staemmedb.troops.lastUpload." + hostNs;
  var LAST_UPLOAD_BUILDINGS_KEY = "staemmedb.buildings.lastUpload." + hostNs;
  var TDB_OK_KEY = "staemmedb.troops.lastOk." + hostNs;
  var GDB_OK_KEY = "staemmedb.buildings.lastOk." + hostNs;
  var B_OK_KEY = "staemmedb.b.lastOk." + hostNs;
  var S_OK_KEY = "staemmedb.s.lastOk." + hostNs;
  var TDB_ERR_KEY = "staemmedb.troops.lastErr." + hostNs;
  var GDB_ERR_KEY = "staemmedb.buildings.lastErr." + hostNs;
  var B_ERR_KEY = "staemmedb.b.lastErr." + hostNs;
  var S_ERR_KEY = "staemmedb.s.lastErr." + hostNs;
  // Gemeinsamer "letzter Auto-Run" (fallback: nutzt TDB/GDB-Timestamps, falls neu)
  var LAST_AUTO_RUN_KEY = "staemmedb.auto.lastRun." + hostNs;
  // --- Village-Coords Storage ---
  var VILLAGE_COORDS_KEY = "staemmedb.villages.coords." + hostNs;

  var API_BASE_URL = "https://staemmedb.de";
  var API_VALIDATE_URL = API_BASE_URL + "/api/v1/tribalwars/settings";
  var API_UPLOAD_URL = API_BASE_URL + "/api/v1/input";
  var STANDALONE_SETTING_PREFIX = "staemmedb.settings." + hostNs + ".";

  function standaloneSettingKey(key) {
    return STANDALONE_SETTING_PREFIX + key;
  }

  function getStandaloneSetting(key, fallback) {
    try {
      const value = GM_getValue(standaloneSettingKey(key));
      if (typeof value === "undefined") return fallback;
      if (key === "sosRename" && typeof value === "string") {
        if (value === "true") return true;
        if (value === "false") return false;
      }
      return value;
    } catch (_) {
      return fallback;
    }
  }

  function setStandaloneSetting(key, value) {
    GM_setValue(standaloneSettingKey(key), value);
  }

  function deleteStandaloneSetting(key) {
    try {
      GM_deleteValue(standaloneSettingKey(key));
    } catch (_) {}
  }

  function hasUadSettings() {
    try {
      return !!(
        uw &&
        uw.__UAD &&
        typeof uw.__UAD.getModuleSetting === "function"
      );
    } catch (_) {
      return false;
    }
  }

  // ====== Modul-Settings (Ups & Downs Manager) ======
  try {
    if (
      uw &&
      uw.__UAD &&
      typeof uw.__UAD.registerModuleSettings === "function"
    ) {
      uw.__UAD.registerModuleSettings({
        moduleId: MODULE_ID,
        title: "Staemmedb Auto Upload",
        fields: [
          {
            key: "apiToken",
            type: "text",
            label: "Staemmedb API-Key",
            default: "",
            placeholder: "API-Key",
            saveMode: "button",
            saveLabel: "SPEICHERN",
            help: "Wird gegen staemmedb.de geprüft und nur bei Erfolg gespeichert.",
            validate: (value) => {
              const v = String(value || "").trim();
              if (!v) return "API-Key darf nicht leer sein.";
              return null;
            },
            actions: [
              {
                id: "openDb",
                label: "zu DB",
                run: async () => {
                  try {
                    (uw || window).open(
                      "https://staemmedb.de",
                      "_blank",
                      "noopener,noreferrer",
                    );
                  } catch (e) {
                    window.open("https://staemmedb.de", "_blank");
                  }
                  return { ok: true, message: "staemmedb.de geöffnet" };
                },
              },
            ],
            onSave: async (value, ctx) => {
              const token = String(value || "").trim();
              const res = await ctx.httpRequest({
                method: "POST",
                url: API_VALIDATE_URL,
                headers: {
                  Accept: "application/json",
                  "Content-Type": "application/json",
                },
                data: JSON.stringify({ api_token: token }),
                timeout: 15000,
              });
              const result = parseTokenValidationResponse(res);
              if (result.ok) {
                return { ok: true, message: "Erfolgreich gespeichert" };
              }
              throw new Error(result.message);
            },
          },
          {
            key: "sosRename",
            type: "checkbox",
            label: "SOS: Umbenennen-Schritt ausführen",
            default: DEFAULT_SOS_RENAME_ENABLED,
            help: "Wenn aktiv, wird vor dem ReqDef-POST der Umbenennen-Schritt ausgeführt (Default: an).",
          },
        ],
      });
    }
  } catch (e) {
    // Nicht blockieren, falls __UAD noch nicht verfügbar ist
    console.warn("[staemmedb-auto-upload] registerModuleSettings failed", e);
  }

  function getSetting(key, fallback) {
    try {
      if (hasUadSettings()) {
        const value = uw.__UAD.getModuleSetting(MODULE_ID, key, fallback);
        if (key === "apiToken" && !String(value || "").trim()) {
          return getStandaloneSetting(key, fallback);
        }
        return value;
      }
    } catch (_) {}
    return getStandaloneSetting(key, fallback);
  }

  function isSosRenameEnabled() {
    const value = getSetting("sosRename", DEFAULT_SOS_RENAME_ENABLED);
    if (value == null || value === "") return DEFAULT_SOS_RENAME_ENABLED;
    if (typeof value === "string") {
      if (value === "true") return true;
      if (value === "false") return false;
    }
    return Boolean(value);
  }

  // === Dedup-Setup (Hashes speichern) ====================================// ===== Incomings-Cache (S) – GLOBAL pro Welt =======================
  const INCOMINGS_CACHE_KEY = "staemmedb.incomings.cache." + hostNs;
  const INCOMINGS_MAX = 10000;
  // Keys/Limit
  var HOST_NS =
    (typeof hostNs !== "undefined" && hostNs) ||
    location.hostname.replace(/\./g, "_");
  var IDS_KEY = "staemmedb.reports.ids." + HOST_NS;
  var MAX_IDS = 5000;

  // ID-Storage (statt Hash)
  function loadIdList() {
    try {
      return JSON.parse(GM_getValue(IDS_KEY, "[]")) || [];
    } catch {
      return [];
    }
  }
  function saveIdList(list) {
    if (list.length > MAX_IDS) list = list.slice(-MAX_IDS);
    GM_setValue(IDS_KEY, JSON.stringify(list));
    return list;
  }
  function hasId(list, id) {
    return list.indexOf(id) !== -1;
  }

  // Pending-IDs (persistente "in Bearbeitung/versucht"-Liste) zur Vermeidung von Doppel-Uploads
  // (z. B. bei Netzwerkfehlern oder Tab-Wechsel). Pending läuft nach TTL automatisch ab.
  var PENDING_KEY = "staemmedb.reports.pending." + HOST_NS;
  var PENDING_TTL_MS = 12 * 60 * 60 * 1000; // 12 Stunden

  function loadPendingMap() {
    try {
      return JSON.parse(GM_getValue(PENDING_KEY, "{}")) || {};
    } catch {
      return {};
    }
  }
  function savePendingMap(map) {
    const now = Date.now();
    try {
      // TTL-Purge
      for (const id in map) {
        const ts = map[id];
        if (!ts || now - ts > PENDING_TTL_MS) delete map[id];
      }

      // Größenlimit wie bei MAX_IDS: älteste Einträge entfernen
      const entries = Object.entries(map);
      if (entries.length > MAX_IDS) {
        entries.sort((a, b) => (a[1] || 0) - (b[1] || 0)); // älteste zuerst
        const removeCount = entries.length - MAX_IDS;
        for (let i = 0; i < removeCount; i++) delete map[entries[i][0]];
      }
    } catch {
      // ignore
    }
    GM_setValue(PENDING_KEY, JSON.stringify(map));
    return map;
  }
  function isPendingRecent(map, id) {
    const ts = map && map[id];
    return !!ts && Date.now() - ts <= PENDING_TTL_MS;
  }
  function markPending(map, ids) {
    const now = Date.now();
    for (const id of ids) map[id] = now;
    return savePendingMap(map);
  }
  function clearPending(map, ids) {
    for (const id of ids) delete map[id];
    return savePendingMap(map);
  }
  // Report-ID aus Checkbox ableiten (numerisch bevorzugt)
  function getReportIdFromCb(cb) {
    const name = (cb && cb.name) || "";
    const m = name.match(/^id_(\d+)/);
    return m ? m[1] : name; // "5613861" oder Fallback: "id_5613861"
  }

  var AUTO_UPLOAD_MIN = 15;
  if (typeof window.__STAEMMEDB_UPLOAD_INTERVAL_MS === "undefined")
    window.__STAEMMEDB_UPLOAD_INTERVAL_MS = AUTO_UPLOAD_MIN * 60 * 1000;

  const PREFIX = "[staemmedb]";
  const COLOR_GREEN = "#2ecc71";
  const COLOR_RED = "#e74c3c";
  const COLOR_YELLOW = "#f1c40f";

  const BTN_STYLE = {
    height: "26px",
    width: "12px",
    minWidth: "8px",
    position: "relative",
    margin: "0 2px",
    padding: "0",
    border: "0",
    borderRadius: "0",
    cursor: "pointer",
    background: "transparent",
    display: "inline-flex",
    alignItems: "stretch",
    justifyContent: "center",
  };

  function styleBtn(el, extra = {}) {
    Object.assign(el.style, BTN_STYLE, extra);
  }

  function setupSlit(el) {
    if (!el) return;
    // Inhalt entfernen (nur Anzeige), Listener bleiben erhalten
    while (el.firstChild) el.removeChild(el.firstChild);

    // Schlitz
    var slit = document.createElement("span");
    slit.className = "staemmedb-slit";
    Object.assign(slit.style, {
      display: "block",
      width: "16px",
      height: "100%",
      borderRadius: "3px",
      background: "#ccc",
    });
    el.appendChild(slit);

    // Keine Buchstaben anzeigen
    el.style.fontSize = "0";
    el.style.lineHeight = "0";
  }

  function log(...args) {
    if (!window.__STAEMMEDB_DEBUG) return;
    console.log(PREFIX, ...args);
  }

  function errorLog(...args) {
    console.error(`${PREFIX}[ERROR]`, ...args);
  }

  const DEFAULT_HEADERS = {
    "Content-Type": "application/x-www-form-urlencoded",
  };

  function toFormBody(obj) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(obj || {}))
      sp.append(k, v == null ? "" : String(v));
    return sp.toString();
  }

  function truncateApiText(text, maxLen) {
    const s = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    const limit = maxLen || 1000;
    return s.length > limit ? s.slice(0, limit) + "…" : s;
  }

  function stringifyApiErrorValue(value) {
    if (value == null || value === false) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean")
      return String(value);
    if (Array.isArray(value)) {
      return value.map(stringifyApiErrorValue).filter(Boolean).join("; ");
    }
    if (typeof value === "object") {
      const parts = Object.entries(value)
        .map(([key, val]) => {
          const text = stringifyApiErrorValue(val);
          return text ? key + ": " + text : "";
        })
        .filter(Boolean);
      if (parts.length) return parts.join("; ");
      try {
        return truncateApiText(JSON.stringify(value), 1000);
      } catch (_) {
        return "";
      }
    }
    return "";
  }

  function apiMessageFromJson(json) {
    if (!json || typeof json !== "object") return "";
    const data = json.data && typeof json.data === "object" ? json.data : null;
    const details =
      data && data.details && typeof data.details === "object"
        ? data.details
        : null;
    const candidates = [
      json.error,
      json.message,
      json.errors,
      data && data.error,
      data && data.message,
      data && data.errors,
      details && details.error,
      details && details.message,
      details && details.errors,
    ];
    for (const value of candidates) {
      const text = stringifyApiErrorValue(value);
      if (text) return text;
    }
    return "";
  }

  function parseApiJsonResponse(res) {
    const status = Number((res && res.status) || 0);
    const responseText = String((res && res.responseText) || "");
    let json = null;
    let parseError = null;
    try {
      json = JSON.parse(responseText || "{}");
    } catch (err) {
      parseError = err;
    }

    const httpOk = status >= 200 && status < 300;
    const apiOk = !!(json && json.success === true && json.ok !== false);
    const message = apiMessageFromJson(json);
    const rawSnippet = truncateApiText(responseText, 1000);
    let error = "";
    if (!httpOk) {
      error = message || rawSnippet || "HTTP " + status;
      if (message) error += " (HTTP " + status + ")";
    } else if (!json) {
      error = rawSnippet
        ? "Ungültige API-Antwort: " + rawSnippet
        : "Ungültige API-Antwort";
    } else if (!apiOk) {
      error = message || rawSnippet || "Unbekannter API-Fehler";
    }

    return {
      ok: httpOk && apiOk,
      status,
      json,
      message,
      error,
      parseError,
      responseText,
      rawSnippet,
    };
  }

  function parseTokenValidationResponse(res) {
    const parsed = parseApiJsonResponse(res);
    const data =
      parsed.json && parsed.json.data && typeof parsed.json.data === "object"
        ? parsed.json.data
        : null;
    const tokenValid = !!(data && data.api_token_valid === true);
    const ok = parsed.ok && tokenValid;
    let message = "";
    if (ok) message = parsed.message || "";
    else if (parsed.ok) message = "API-Token ungültig";
    else message = parsed.error || parsed.message || "API-Token ungültig";
    return {
      ok,
      info: parsed.json || parsed.error,
      message,
      parsed,
    };
  }

  // ====== gm-Helper ======

  function gmRequest({
    method = "GET",
    url,
    headers = {},
    data,
    timeout = 30000,
  }) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url,
        headers: { ...DEFAULT_HEADERS, ...headers },
        data,
        timeout,
        onload: (res) => resolve(res), // <- beibehaltenes Verhalten
        onerror: (err) => reject(err),
        ontimeout: () => reject(new Error("timeout")),
      });
    });
  }

  function gmPost(url, bodyObj) {
    const body = toFormBody(bodyObj);

    return gmRequest({ method: "POST", url, data: body });
  }

  function apiDebugPayloadPreview(bodyObj) {
    const data = String((bodyObj && bodyObj.data) || "");
    return {
      api_token: maskToken((bodyObj && bodyObj.api_token) || ""),
      type: String((bodyObj && bodyObj.type) || ""),
      data_length: data.length,
      data_preview: data.slice(0, 500),
    };
  }

  function gmApiPostJson(url, bodyObj) {
    const body = JSON.stringify(bodyObj || {});
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };

    if (window.__STAEMMEDB_DEBUG && url === API_UPLOAD_URL) {
      const type = String((bodyObj && bodyObj.type) || "");
      console.log("[staemmedb][API][POST] url:", url);
      console.log("[staemmedb][API][POST] headers:", headers);
      console.log(
        "[staemmedb][API][POST] payload:",
        apiDebugPayloadPreview(bodyObj),
      );
      if (type === "troops" || type === "buildings") {
        console.log(
          "[staemmedb][API][POST] data sample:\n" +
            String((bodyObj && bodyObj.data) || "").slice(0, 2000),
        );
      }
    }

    return gmRequest({ method: "POST", url, headers, data: body });
  }

  function gmGet(url) {
    return gmRequest({ method: "GET", url, headers: {} });
  } // ====== Token helpers (aus Modul-Settings) ======
  function getTokenSync() {
    const t = String(getSetting("apiToken", "") || "").trim();
    return t || null;
  }

  function getToken() {
    return Promise.resolve(getTokenSync());
  }

  function hasValidToken() {
    return Promise.resolve(!!getTokenSync());
  }

  // ====== Validation helpers ======
  async function validateTokenOnce(token) {
    return gmApiPostJson(API_VALIDATE_URL, { api_token: token })
      .then(function (res) {
        return parseTokenValidationResponse(res);
      })
      .catch(function (err) {
        errorLog("validateTokenOnce failed", err);
        const message = err && err.message ? err.message : String(err);
        return {
          ok: false,
          info: message,
          message,
        };
      });
  }

  function registerStandaloneMenuCommands() {
    if (typeof GM_registerMenuCommand !== "function") return;

    GM_registerMenuCommand("Staemmedb: API-Key setzen", async () => {
      const current = String(getStandaloneSetting("apiToken", "") || "");
      const token = String(
        window.prompt("Staemmedb API-Key eingeben:", current) || "",
      ).trim();
      if (!token) return;

      const result = await validateTokenOnce(token);
      if (!result.ok) {
        const msg = String(
          result.message ||
            apiMessageFromJson(result.info) ||
            result.info ||
            "unbekannter Fehler",
        );
        window.alert("Staemmedb API-Key ungültig: " + msg);
        return;
      }

      setStandaloneSetting("apiToken", token);
      window.alert("Staemmedb API-Key gespeichert.");
      try {
        init();
      } catch (_) {}
    });

    GM_registerMenuCommand("Staemmedb: API-Key löschen", () => {
      deleteStandaloneSetting("apiToken");
      stopLeaderElection?.();
      stopAutoUploads?.();
      removeButtons?.();
      window.alert("Staemmedb API-Key gelöscht.");
    });

    GM_registerMenuCommand("Staemmedb: API-Key prüfen", async () => {
      const token = getTokenSync();
      if (!token) {
        window.alert("Kein Staemmedb API-Key gespeichert.");
        return;
      }

      const result = await validateTokenOnce(token);
      if (result.ok) {
        window.alert(
          hasUadSettings()
            ? "Staemmedb API-Key ist gültig (Ups & Downs Manager)."
            : "Staemmedb API-Key ist gültig.",
        );
        return;
      }

      const msg = String(
        result.message ||
          apiMessageFromJson(result.info) ||
          result.info ||
          "unbekannter Fehler",
      );
      window.alert("Staemmedb API-Key ungültig: " + msg);
    });
  }

  registerStandaloneMenuCommands();

  function loadVillageCoords() {
    try {
      return JSON.parse(GM_getValue(VILLAGE_COORDS_KEY, "[]")) || [];
    } catch {
      return [];
    }
  }
  function saveVillageCoords(list) {
    try {
      const deduped = Array.from(
        new Set((list || []).map((s) => String(s).trim()).filter(Boolean)),
      );
      GM_setValue(VILLAGE_COORDS_KEY, JSON.stringify(deduped));
      log("[villages] coords gespeichert:", deduped.length);
    } catch (e) {
      errorLog("saveVillageCoords", e);
    }
  }
  function extractVillageCoords(txt) {
    // findet "560|578" (typisch 3-stellig)
    const m = String(txt || "").match(/\b(\d{3}\|\d{3})\b/);
    return m ? m[1] : null;
  }
  function persistVillageCoordsFromTable(table) {
    try {
      const body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
      const rows = [].slice.call(body.querySelectorAll("tr"));
      const coords = [];
      for (let r = 0; r < rows.length; r++) {
        const cells = [].slice.call(rows[r].cells || []);
        for (let ci = 0; ci < cells.length; ci++) {
          const txt = (cells[ci].textContent || "")
            .replace(/\u00A0/g, " ")
            .trim();
          const c = extractVillageCoords(txt);
          if (c) {
            coords.push(c);
            break;
          }
        }
      }
      if (coords.length) {
        const merged = Array.from(new Set(loadVillageCoords().concat(coords)));
        saveVillageCoords(merged);
      }
    } catch (e) {
      errorLog("persistVillageCoordsFromTable", e);
    }
  }

  function ensureAfterSettingsHost() {
    try {
      const row = document.getElementById("menu_row");
      if (!row) return null;
      const settingsLink = row.querySelector(
        'td.menu-item a[href*="screen=settings"]',
      );
      if (!settingsLink) return null;
      const settingsTd =
        settingsLink.closest("td.menu-item") || settingsLink.parentElement;

      // Falls bereits vorhanden, zurückgeben
      let host = row.querySelector("#staemmedb-after-settings");
      if (host) return host;

      // Neues Zellen-Element direkt rechts neben "Einstellungen"
      host = document.createElement("td");
      host.id = "staemmedb-after-settings";
      settingsTd.insertAdjacentElement("afterend", host);
      return host;
    } catch (e) {
      return null;
    }
  }

  // ===== Incomings-Cache (S) =========================================

  function _normalizeIncomingsEntry(v) {
    if (v == null) return null;
    if (typeof v === "number") {
      const ts = Number(v) || 0;
      return ts > 0 ? { firstSeenAt: ts } : null;
    }
    if (typeof v === "object") {
      const firstSeenAt = Number(v.firstSeenAt || v.uploadedAt || 0) || 0;
      const uploadedAt = Number(v.uploadedAt || 0) || 0;
      const out = {};
      if (firstSeenAt > 0) out.firstSeenAt = firstSeenAt;
      if (uploadedAt > 0) out.uploadedAt = uploadedAt;
      return Object.keys(out).length ? out : null;
    }
    return null;
  }

  function loadIncomingsCache() {
    // Speicherformat: map { [attackId]: { firstSeenAt, uploadedAt? } }
    let parsed = {};
    try {
      const raw = GM_getValue(INCOMINGS_CACHE_KEY, "{}");
      parsed = JSON.parse(raw || "{}") || {};
      // Migration aus altem Format { entries, lastRenameAt }
      if (parsed && typeof parsed === "object" && parsed.entries)
        parsed = parsed.entries || {};
    } catch {
      parsed = {};
    }

    // Wenn noch alte Dorf-Keys existieren, einmalig zusammenführen (best effort)
    try {
      if (
        typeof GM_listValues === "function" &&
        typeof GM_getValue === "function"
      ) {
        const oldPrefix = "staemmedb.incomings.cache." + hostNs + ".";
        const merged = { ...parsed };
        for (const k of GM_listValues() || []) {
          if (!k.startsWith(oldPrefix)) continue;
          try {
            const obj = JSON.parse(GM_getValue(k, "{}") || "{}") || {};
            const ents = obj.entries || obj || {};
            for (const id in ents) {
              const e = _normalizeIncomingsEntry(ents[id]);
              if (!e) continue;
              // ältestes firstSeenAt behalten
              const cur = _normalizeIncomingsEntry(merged[id]);
              if (!cur) {
                merged[id] = e;
              } else {
                const a = Number(cur.firstSeenAt || 0) || 0;
                const b = Number(e.firstSeenAt || 0) || 0;
                if (b && (!a || b < a)) cur.firstSeenAt = b;
                if (
                  e.uploadedAt &&
                  (!cur.uploadedAt || e.uploadedAt > cur.uploadedAt)
                )
                  cur.uploadedAt = e.uploadedAt;
                merged[id] = cur;
              }
            }
          } catch {}
        }
        // persist merged (und optional alte Keys entfernen)
        try {
          GM_setValue(INCOMINGS_CACHE_KEY, JSON.stringify(merged));
          if (typeof GM_deleteValue === "function") {
            for (const k of GM_listValues() || []) {
              if (k.startsWith(oldPrefix)) GM_deleteValue(k);
            }
          }
        } catch {}
        parsed = merged;
      }
    } catch (e) {
      if (typeof errorLog === "function")
        errorLog("[S] migrateIncomingsCache", e);
    }

    const norm = {};
    try {
      for (const id in parsed || {}) {
        const e = _normalizeIncomingsEntry(parsed[id]);
        if (e) norm[id] = e;
      }
    } catch {}
    return norm;
  }

  function _incomingSortTs(entry) {
    if (!entry || typeof entry !== "object") return 0;
    return Number(entry.uploadedAt || entry.firstSeenAt || 0) || 0;
  }

  function saveIncomingsCache(map) {
    try {
      map = map && typeof map === "object" ? map : {};

      // Hard-Cap wie bei Report-IDs
      const keys = Object.keys(map);
      if (keys.length > INCOMINGS_MAX) {
        const arr = keys
          .map((id) => [id, _incomingSortTs(map[id])])
          .sort((a, b) => (a[1] || 0) - (b[1] || 0)); // älteste zuerst
        const removeCount = arr.length - INCOMINGS_MAX;
        for (let i = 0; i < removeCount; i++) delete map[arr[i][0]];
      }

      GM_setValue(INCOMINGS_CACHE_KEY, JSON.stringify(map || {}));
    } catch (e) {
      if (typeof errorLog === "function") errorLog("[S] saveIncomingsCache", e);
    }
    return map;
  }

  function markIncomingsUploaded(ids) {
    try {
      if (!ids || !ids.length) return;
      const now = Date.now();
      const map = loadIncomingsCache();
      for (const id of ids) {
        if (!id) continue;
        const cur = map[id];
        if (!cur || typeof cur !== "object") {
          map[id] = { firstSeenAt: now, uploadedAt: now };
        } else {
          if (!cur.firstSeenAt) cur.firstSeenAt = now;
          cur.uploadedAt = now;
          map[id] = cur;
        }
      }
      saveIncomingsCache(map);

      // UI aktualisieren, falls wir gerade auf incomings sind
      if (typeof isOnIncoming === "function" && isOnIncoming()) {
        try {
          ensureIncomingsArrivalDecor(document);
        } catch {}
      }
    } catch (e) {
      if (typeof errorLog === "function")
        errorLog("[S] markIncomingsUploaded", e);
    }
  }

  // Holt ausschließlich ANGRIFFS-IDs aus der Seite (robust via data-command-id; Fallback: Checkbox-Namen)
  function extractAttackCommandIdsFromDoc(doc) {
    const ids = new Set();

    // Primär: .command_hover_details mit data-command-type="attack" und data-command-id
    (
      doc.querySelectorAll(
        '.command_hover_details[data-command-type="attack"][data-command-id]',
      ) || []
    ).forEach((el) => {
      const id = String(el.getAttribute("data-command-id") || "").trim();
      if (id) ids.add(id);
    });

    // Zusätzlich: Checkboxen id_123 in #incomings_form (union, damit nichts verloren geht)
    const form = doc.querySelector("#incomings_form");
    if (form) {
      form
        .querySelectorAll('input[type="checkbox"][name^="id_"]')
        .forEach((cb) => {
          const m = (cb.name || "").match(/^id_(\d+)/);
          if (m && m[1]) ids.add(m[1]);
        });
    }

    return Array.from(ids);
  }

  function syncAfterRenameFromDoc(doc) {
    try {
      const now = Date.now();
      const map = loadIncomingsCache(); // { id: { firstSeenAt, uploadedAt? } }
      const visibleIds = new Set(extractAttackCommandIdsFromDoc(doc));

      // neu sehen → firstSeen setzen (nie überschreiben)
      for (const id of visibleIds) {
        if (!(id in map)) map[id] = { firstSeenAt: now };
        else if (!map[id] || typeof map[id] !== "object")
          map[id] = { firstSeenAt: now };
        else if (!map[id].firstSeenAt) map[id].firstSeenAt = now;
      }

      saveIncomingsCache(map);

      if (window.__STAEMMEDB_DEBUG) {
        const keys = Object.keys(map);
        log(
          `[S] Incomings-Cache (global) – ${keys.length} Angriffe (Key: ${INCOMINGS_CACHE_KEY})`,
        );
      }

      return Array.from(visibleIds);
    } catch (e) {
      if (typeof errorLog === "function")
        errorLog("[S] syncAfterRenameFromDoc", e);
      return [];
    }
  }

  // ====== popup ======
  function popup(msg, ok) {
    if (ok === void 0) ok = true;
    var div = document.createElement("div");
    div.textContent = msg;
    Object.assign(div.style, {
      position: "fixed",
      bottom: "20px",
      right: "20px",
      background: ok ? COLOR_GREEN : COLOR_RED,
      color: "#000",
      padding: "8px 12px",
      borderRadius: "6px",
      zIndex: 9999,
      fontSize: "13px",
      boxShadow: "0 0 4px rgba(0,0,0,0.3)",
    });
    document.body.appendChild(div);
    setTimeout(function () {
      try {
        div.remove();
      } catch (e) {}
    }, 4000);
  }

  function startTimerPrint() {
    stopTimerPrint(); // doppelte Printer vermeiden
    if (!window.__STAEMMEDB_TIMER_DEBUG) return;

    window.__STAEMMEDB_TIMER_PRINT = setInterval(() => {
      const nextTs = window.__STAEMMEDB_NEXT_TS || Date.now();
      const remain = Math.max(0, nextTs - Date.now());
      const s = Math.ceil(remain / 1000);
      // Optional hübscher: mm:ss
      const mm = Math.floor(s / 60)
        .toString()
        .padStart(2, "0");
      const ss = (s % 60).toString().padStart(2, "0");
      console.log(`[staemmedb] next upload in ${mm}:${ss}`);
    }, 1000);
  }

  function stopTimerPrint() {
    if (window.__STAEMMEDB_TIMER_PRINT) {
      clearInterval(window.__STAEMMEDB_TIMER_PRINT);
      window.__STAEMMEDB_TIMER_PRINT = null;
    }
  }

  // --- Report-Filter: Schlüsselwörter ---
  var REPORT_KEYWORD_RE = /\b(greift|späht|erobert)\b/i;

  // nutzt die zuvor implementierten Koordinaten (loadVillageCoords)
  function titleHasAnyVillageCoord(title) {
    const coords = loadVillageCoords();
    const t = String(title || "");
    if (!coords || !coords.length) return false; // kein Fallback, strikt über gespeicherte Liste
    for (let i = 0; i < coords.length; i++) {
      if (t.indexOf(coords[i]) !== -1) return true; // "560|578" als Substring reicht
    }
    return false;
  }

  function shouldUploadReportByTitle(title) {
    return REPORT_KEYWORD_RE.test(title) && titleHasAnyVillageCoord(title);
  }

  // ====== URL helpers ======
  function currentVillage() {
    var m = location.href.match(/(?:\?|&)village=(\d+)/) || [];
    return m[1] || "";
  }

  function buildUnitsUrl() {
    var base = "https://" + location.host + "/game.php";
    var v = currentVillage();
    var qs = new URLSearchParams();
    if (v) qs.set("village", v);
    qs.set("screen", "overview_villages");
    qs.set("mode", "units");
    qs.set("type", "complete");
    qs.set("group", "0");
    return base + "?" + qs.toString();
  }

  function buildBuildingsUrl() {
    var base = "https://" + location.host + "/game.php";
    var v = currentVillage();
    var qs = new URLSearchParams();
    if (v) qs.set("village", v);
    qs.set("screen", "overview_villages");
    qs.set("mode", "buildings");
    qs.set("group", "0");
    return base + "?" + qs.toString();
  }

  function buildReportUrl() {
    var base = "https://" + location.host + "/game.php";
    var v = currentVillage();
    var qs = new URLSearchParams();
    if (v) qs.set("village", v);
    qs.set("screen", "report");
    return base + "?" + qs.toString();
  }

  function buildIncomingsUrl() {
    var base = "https://" + location.host + "/game.php";
    var v = currentVillage();
    var qs = new URLSearchParams();
    if (v) qs.set("village", v);
    qs.set("screen", "overview_villages");
    qs.set("mode", "incomings");
    qs.set("type", "all");
    qs.set("subtype", "attacks");
    qs.set("group", "0");
    return base + "?" + qs.toString();
  }

  // Klickt "Alle auswählen" im selben Formular (falls vorhanden). Sonst no-op/Fallback.

  async function postSelectAll(doc, refererUrl) {
    // In der HTML nur clientseitig (Checkbox-Toggle); kein eigener Submit.
    // Wir wählen serverseitig, indem wir bei den nachfolgenden POSTs alle id_* setzen.
    log(
      "[S] select-all: (clientseitig) – IDs werden im nächsten POST erzwungen.",
    );
    return doc;
  }

  function findIncomingsForm(doc) {
    return doc.querySelector("#incomings_form"); // genauer als “irgendein form mit id_*”
  }

  async function postUmbenennen(doc, refererUrl) {
    const { form, ids, hasAny } = extractIncomingsIds(doc);
    if (!hasAny) return doc; // nichts zu tun
    let p = serializeFormToParams(form);
    ensureIdsChecked(p, ids);
    if (!p.has("h")) {
      const h = extractCsrfFallback(doc, refererUrl);
      if (h) p.set("h", h);
    }
    p.set("label", "Umbenennen");
    const action = absUrl(form.getAttribute("action") || refererUrl);
    const res = await gmRequest({
      method: "POST",
      url: action,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        ...(refererUrl ? { Referer: refererUrl } : {}),
      },
      data: p.toString(),
    });
    return parseHTML(res.responseText || "");
  }

  async function postToReqdefViaIncomings(doc, refererUrl) {
    const { form, ids, hasAny } = extractIncomingsIds(doc);
    if (!hasAny) return doc; // nichts zu tun
    let p = serializeFormToParams(form);
    ensureIdsChecked(p, ids);
    if (!p.has("h")) {
      const h = extractCsrfFallback(doc, refererUrl);
      if (h) p.set("h", h);
    }

    const reqdefUrl = new URL("/game.php", location.origin);
    const v = currentVillage();
    if (v) reqdefUrl.searchParams.set("village", v);
    reqdefUrl.searchParams.set("screen", "reqdef");

    const res = await gmRequest({
      method: "POST",
      url: reqdefUrl.toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        ...(refererUrl ? { Referer: refererUrl } : {}),
      },
      data: p.toString(),
    });
    return parseHTML(res.responseText || "");
  }

  // --- Helper (falls noch nicht drin) ---
  function findSimpleMessageTextarea(doc) {
    return doc.querySelector("textarea#simple_message");
  }
  function findLinkByText(doc, re) {
    return Array.from(doc.querySelectorAll("a")).find((a) =>
      re.test((a.textContent || "").trim()),
    );
  }
  function collectIds(form) {
    const ids = [];
    form
      .querySelectorAll('input[type="checkbox"][name^="id_"]')
      .forEach((cb) => {
        const m = (cb.name || "").match(/^id_(\d+)/);
        ids.push(m ? m[1] : cb.name);
      });
    return ids;
  }
  function findSubmitByValue(form, re) {
    const c = Array.from(
      form.querySelectorAll(
        'input[type="submit"], button[type="submit"], button',
      ),
    );
    return c.find((el) =>
      re.test(String(el.value || el.textContent || "").trim()),
    );
  }
  function serializeFormToParams(form) {
    const p = new URLSearchParams();
    const add = (n, v) => {
      if (n) p.append(n, v == null ? "" : String(v));
    };
    form.querySelectorAll("input[name]").forEach((inp) => {
      if (inp.disabled) return;
      const t = (inp.type || "").toLowerCase();
      if (t === "checkbox") {
        if (inp.checked) add(inp.name, inp.value || "on");
      } else if (t === "radio") {
        if (inp.checked) add(inp.name, inp.value);
      } else if (
        t === "submit" ||
        t === "button" ||
        t === "image" ||
        t === "file"
      ) {
        /*skip*/
      } else {
        add(inp.name, inp.value);
      }
    });
    form.querySelectorAll("select[name]").forEach((sel) => {
      if (sel.disabled) return;
      if (sel.multiple)
        Array.from(sel.options).forEach(
          (o) => o.selected && add(sel.name, o.value),
        );
      else add(sel.name, sel.value);
    });
    form.querySelectorAll("textarea[name]").forEach((t) => {
      if (!t.disabled) add(t.name, t.value);
    });
    return p;
  }
  function ensureIdsChecked(p, ids) {
    (ids || []).forEach((id) => p.set("id_" + id, "on"));
    return p;
  }
  function absUrl(action) {
    return /^https?:/i.test(action) ? action : location.origin + action;
  }

  // Ergebnis: { text: string|null, hasIncomings: boolean|null }
  // hasIncomings === false  -> keine Angriffe
  // hasIncomings === true   -> Angriffe vorhanden (text gefüllt, sonst Fehler)
  // hasIncomings === null   -> Fehler/Unklar
  async function runSFlow() {
    try {
      // NICHT grün setzen – Entscheidung trifft autoUploadS/upload()
      // optional: kein rotes Blinken am Start
      // await setSStatus(false);

      const url = buildIncomingsUrl();
      const res = await gmGet(url);
      if (res.status !== 200) {
        log("[S] → HTTP " + res.status);
        return { text: null, hasIncomings: null, ids: [] };
      }
      let doc = parseHTML(res.responseText || "");
      if (!doc) {
        log("[S] → Dokument konnte nicht geparst werden.");
        return { text: null, hasIncomings: null, ids: [] };
      }

      // 0) Früh prüfen
      if (!ensureHasIncomingsOrLog(doc)) {
        // "Keine eingehenden Angriffe"
        return { text: null, hasIncomings: false, ids: [] };
      }

      // 1) Alle auswählen (clientseitig; wir erzwingen IDs im POST)
      log("[S] Alle auswählen (1) …");
      doc = (await postSelectAll(doc, url)) || doc;

      // 2) Umbenennen (optional)
      if (isSosRenameEnabled()) {
        log("[S] Umbenennen …");
        doc = (await postUmbenennen(doc, url)) || doc;
      } else {
        log("[S] Umbenennen übersprungen (sosRename=false)");
      }

      const idsAfterRename = syncAfterRenameFromDoc(doc);

      // 3) Nach Umbenennen erneut checken
      if (!ensureHasIncomingsOrLog(doc)) {
        return { text: null, hasIncomings: false, ids: [] };
      }

      // 4) Wieder alle auswählen
      log("[S] Alle auswählen (2) …");
      doc = (await postSelectAll(doc, url)) || doc;

      // 5) Unterstützung anfordern (Form an reqdef posten)
      log("[S] Unterstützung anfordern …");
      doc = (await postToReqdefViaIncomings(doc, url)) || doc;
      if (!doc) {
        log("[S] → Keine Antwort nach reqdef.");
        return { text: null, hasIncomings: null, ids: [] };
      }

      // 6) Text auslesen
      const ta = doc.querySelector("textarea#simple_message");
      if (!ta) {
        log("[S] → textarea#simple_message nicht gefunden.");
        return { text: null, hasIncomings: null, ids: [] };
      }

      const text = (ta.value ?? ta.textContent ?? "").trim();
      if (!text) {
        log("[S] → simple_message ist leer.");
        return {
          text: null,
          hasIncomings: true,
          ids: typeof idsAfterRename !== "undefined" ? idsAfterRename : [],
        }; // Angriffe da, aber Text leer => Fehler
      }

      if (window.__STAEMMEDB_DEBUG) {
        log("----- S simple_message BEGIN -----");
        log(text);
        log("----- S simple_message END -----");
      }

      return {
        text,
        hasIncomings: true,
        ids: typeof idsAfterRename !== "undefined" ? idsAfterRename : [],
      };
    } catch (e) {
      errorLog("[S] Fehler:", e);
      return { text: null, hasIncomings: null, ids: [] };
    }
  }

  function isOnUnitsCompleteAll() {
    var u = new URL(location.href);
    return (
      u.searchParams.get("screen") === "overview_villages" &&
      u.searchParams.get("mode") === "units" &&
      u.searchParams.get("type") === "complete" &&
      u.searchParams.get("group") === "0"
    );
  }
  function isOnBuildings() {
    var u = new URL(location.href);
    return (
      u.searchParams.get("screen") === "overview_villages" &&
      u.searchParams.get("mode") === "buildings" &&
      (u.searchParams.get("group") || "0") === "0"
    );
  }

  function isOnReport() {
    var u = new URL(location.href);
    return u.searchParams.get("screen") === "report";
  }

  function isOnIncoming() {
    var u = new URL(location.href);
    return u.searchParams.get("mode") === "incomings";
  }

  // ====== Background fetchers for TDB/GDB ======
  function parseHTML(html) {
    var parser = new DOMParser();
    return parser.parseFromString(html, "text/html");
  }

  function normalizeTableText(value) {
    return String(value || "")
      .replace(/\u00A0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cellVisibleText(el) {
    return normalizeTableText(el && el.textContent);
  }

  function cellAttrText(el, name) {
    try {
      return normalizeTableText(el && el.getAttribute && el.getAttribute(name));
    } catch {
      return "";
    }
  }

  function tableHeaderCellText(el) {
    if (!el) return "";
    var img = el.querySelector && el.querySelector("img");
    var a = el.querySelector && el.querySelector("a");
    return (
      cellAttrText(el, "title") ||
      cellAttrText(el, "data-title") ||
      (img &&
        (cellAttrText(img, "data-title") ||
          cellAttrText(img, "title") ||
          cellAttrText(img, "alt"))) ||
      cellVisibleText(el) ||
      (a && cellVisibleText(a)) ||
      ""
    );
  }

  function tableDataCellText(el) {
    if (!el) return "";
    var img = el.querySelector && el.querySelector("img");
    var a = el.querySelector && el.querySelector("a");
    return (
      cellVisibleText(el) ||
      (a && cellVisibleText(a)) ||
      (img &&
        (cellAttrText(img, "alt") ||
          cellAttrText(img, "data-title") ||
          cellAttrText(img, "title"))) ||
      cellAttrText(el, "title") ||
      cellAttrText(el, "data-title") ||
      ""
    );
  }

  function tableRowsToGrid(rows, textFn) {
    var grid = [];
    var spans = [];

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var out = [];
      var col = 0;
      var cells = [].slice.call(row.cells || []);

      function consumeRowSpans() {
        while (spans[col] && spans[col].remaining > 0) {
          out[col] = spans[col].text;
          spans[col].remaining -= 1;
          col += 1;
        }
      }

      for (var ci = 0; ci < cells.length; ci++) {
        consumeRowSpans();

        var cell = cells[ci];
        var text = textFn(cell);
        var colspan = Math.max(1, Number(cell.colSpan || 1) || 1);
        var rowspan = Math.max(1, Number(cell.rowSpan || 1) || 1);

        for (var c = 0; c < colspan; c++) {
          out[col] = text;
          if (rowspan > 1) {
            spans[col] = { remaining: rowspan - 1, text: text };
          }
          col += 1;
        }
      }

      consumeRowSpans();
      grid.push(out);
    }

    return grid;
  }

  function tableHeaderFromTable(table) {
    var headerRows =
      table.tHead && table.tHead.rows && table.tHead.rows.length
        ? [].slice.call(table.tHead.rows)
        : [].slice.call(table.querySelectorAll("tr")).filter(function (row) {
            return row.querySelector("th");
          });

    if (!headerRows.length) return [];

    var grid = tableRowsToGrid(headerRows, tableHeaderCellText);
    var width = grid.reduce(function (max, row) {
      return Math.max(max, row.length);
    }, 0);
    var headers = [];

    for (var col = 0; col < width; col++) {
      for (var r = grid.length - 1; r >= 0; r--) {
        var text = normalizeTableText(grid[r][col]);
        if (text) {
          headers[col] = text;
          break;
        }
      }
    }

    return headers;
  }

  function tableBodyRowsFromTable(table) {
    var hasExplicitBodies = !!(table.tBodies && table.tBodies.length);
    var bodies = hasExplicitBodies ? [].slice.call(table.tBodies) : [table];
    var rows = [];

    for (var b = 0; b < bodies.length; b++) {
      var bodyRows = [].slice.call(bodies[b].rows || []);
      if (!hasExplicitBodies) {
        bodyRows = bodyRows.filter(function (row) {
          return !row.querySelector("th");
        });
      }
      rows = rows.concat(tableRowsToGrid(bodyRows, tableDataCellText));
    }

    return rows.filter(function (row) {
      return row.map(normalizeTableText).join("").trim();
    });
  }

  function padTsvRows(headers, rows) {
    var width = Math.max(
      headers.length,
      rows.reduce(function (max, row) {
        return Math.max(max, row.length);
      }, 0),
    );

    var paddedHeaders = headers.slice(0, width);
    for (var h = 0; h < width; h++) {
      if (!paddedHeaders[h]) paddedHeaders[h] = "Spalte " + (h + 1);
    }

    var paddedRows = rows.map(function (row) {
      var out = row.slice(0, width);
      while (out.length < width) out.push("");
      return out;
    });

    return { headers: paddedHeaders, rows: paddedRows };
  }

  function toTsvLine(values) {
    return values.map(normalizeTableText).join("\t");
  }

  function rowHasVillageCoord(row) {
    return row.some(function (value) {
      return /\b\d{3}\|\d{3}\b/.test(String(value || ""));
    });
  }

  function countMatches(values, re) {
    return values.reduce(function (count, value) {
      return re.test(String(value || "")) ? count + 1 : count;
    }, 0);
  }

  function hasNumericValueAfterCoord(row) {
    var idx = row.findIndex(function (value) {
      return /\b\d{3}\|\d{3}\b/.test(String(value || ""));
    });
    if (idx < 0 || idx + 1 >= row.length) return false;
    return /^\d[\d.,]*$/.test(normalizeTableText(row[idx + 1]));
  }

  function logTableExportDebug(kind, headers, rows, data) {
    if (!window.__STAEMMEDB_DEBUG) return;
    log(
      `[${kind}] Export: rows=${rows.length}, headers=${headers.length}, data.length=${String(data || "").length}`,
    );
    log(`[${kind}] Header:`, toTsvLine(headers));
    if (rows.length) log(`[${kind}] Erste Datenzeile:`, toTsvLine(rows[0]));
  }

  function gdbTSVFromTable(table) {
    var headers = tableHeaderFromTable(table);
    var rows = tableBodyRowsFromTable(table).filter(rowHasVillageCoord);
    var buildingHeaderRe =
      /(Hauptgebäude|Kaserne|Stall|Werkstatt|Adelshof|Schmiede|Versammlungsplatz|Marktplatz|Holzfäller|Lehmgrube|Eisenmine|Bauernhof|Speicher|Versteck|Wall|Statue|main|barracks|stable|garage|snob|smith|place|market|wood|stone|iron|farm|storage|hide|wall|statue)/i;
    var buildingHeaders = countMatches(headers, buildingHeaderRe);
    var buildingCells = table.querySelectorAll(
      "td.upgrade_building, [data-building]",
    ).length;
    var hasPoints =
      headers.some(function (header) {
        return /punkte/i.test(header);
      }) || rows.some(hasNumericValueAfterCoord);

    if (!rows.length) throw new Error("GDB: Keine Dorfzeilen gefunden");
    if (!headers.length) throw new Error("GDB: Headerzeile nicht gefunden");
    if (!hasPoints) throw new Error("GDB: Punkte-Spalte nicht erkannt");
    if (buildingHeaders < 2 && buildingCells < 2) {
      throw new Error("GDB: Gebäudespalten nicht erkannt");
    }

    var padded = padTsvRows(headers, rows);
    var data = [padded.headers].concat(padded.rows).map(toTsvLine).join("\n");
    logTableExportDebug("GDB", padded.headers, padded.rows, data);
    return data;
  }

  function tdbUnitsTSVFromTable(table) {
    var headers = tableHeaderFromTable(table);
    var rows = tableBodyRowsFromTable(table).filter(function (row) {
      return row.map(normalizeTableText).join("").trim().length >= 2;
    });
    var unitHeaderRe =
      /(Speer|Schwert|Axt|Bogen|Späh|Spähtrupp|Leichte|Beritten|Schwere|Ramme|Rammbock|Katapult|Paladin|Adels|spear|sword|axe|archer|spy|light|marcher|heavy|ram|catapult|knight|snob)/i;
    var unitHeaders = countMatches(headers, unitHeaderRe);
    var unitImgs = table.querySelectorAll(
      'thead img[src*="unit_"], thead img[class*="unit"], thead img[alt]',
    ).length;
    var hasVillage = rows.some(rowHasVillageCoord);

    if (!rows.length) throw new Error("TDB: Keine Truppenzeilen gefunden");
    if (!headers.length) throw new Error("TDB: Headerzeile nicht gefunden");
    if (!hasVillage) {
      throw new Error("TDB: Keine Dorfzeile mit Koordinate gefunden");
    }
    if (unitHeaders < 3 && unitImgs < 3) {
      throw new Error("TDB: Einheitenspalten nicht erkannt");
    }

    var padded = padTsvRows(headers, rows);
    var data = [padded.headers].concat(padded.rows).map(toTsvLine).join("\n");
    logTableExportDebug("TDB", padded.headers, padded.rows, data);
    return data;
  }

  function findBuildingsTableInDoc(doc) {
    var table = doc.querySelector("#buildings_table");
    if (table) return table;
    var keywords = [
      "Hauptgebäude",
      "Schmiede",
      "Kaserne",
      "Stall",
      "Werkstatt",
      "Adelshof",
      "Marktplatz",
      "Versammlungsplatz",
      "Speicher",
      "Wall",
      "Holzfäller",
      "Lehmgrube",
      "Eisenmine",
      "Bauernhof",
      "Statue",
    ];
    var tables = [].slice.call(
      doc.querySelectorAll("#content_value table, table.vis"),
    );
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      var head =
        (t.querySelector("thead")
          ? t.querySelector("thead").innerText
          : t.rows && t.rows[0]
            ? t.rows[0].innerText
            : "") || "";
      var low = head.toLowerCase(),
        hits = 0;
      for (var k = 0; k < keywords.length; k++)
        if (low.indexOf(keywords[k].toLowerCase()) !== -1) hits++;
      if (hits >= 2) return t;
    }
    return null;
  }

  function gdbPreviewTSVFromHTML(html, maxRows) {
    if (maxRows === void 0) maxRows = 3;
    var doc = parseHTML(html);
    var table = findBuildingsTableInDoc(doc);
    if (!table) return "GDB: Tabelle nicht gefunden";

    function cellText(el) {
      var img = el.querySelector("img[alt]");
      var link = el.querySelector("a");
      var t =
        (el.getAttribute && el.getAttribute("title")) ||
        (img ? img.getAttribute("alt") : "") ||
        (link ? link.textContent : "") ||
        el.textContent ||
        "";
      return t.replace(/\s+/g, " ").trim();
    }

    var headRow =
      table.tHead && table.tHead.rows.length
        ? table.tHead.rows[table.tHead.rows.length - 1]
        : null;
    var headers = headRow ? [].slice.call(headRow.cells).map(cellText) : [];

    var body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
    var rows = [].slice.call(body.rows || []);
    var out = [];
    for (var i = 0; i < rows.length && out.length < maxRows; i++) {
      var tds = [].slice.call(rows[i].cells || []);
      if (!tds.length) continue;
      var row = tds.map(cellText);
      if (row.join("").length < 2) continue;
      out.push(row.join("\t"));
    }
    var head = headers.length ? headers.join("\t") + "\n" : "";
    return head + out.join("\n");
  }

  async function fetchUnitsDataText() {
    var url = buildUnitsUrl(); // ...screen=overview_villages&type=complete&mode=units&group=0
    return gmGet(url).then(function (res) {
      if (res.status !== 200)
        throw new Error("HTTP " + res.status + " bei Units");
      var doc = parseHTML(res.responseText || "");
      var table = doc.querySelector("#units_table");
      if (!table) throw new Error("Units-Tabelle nicht gefunden");
      // NEU: Tab-getrennter Export wie im Beispiel
      return tdbUnitsTSVFromTable(table);
    });
  }

  async function fetchBuildingsDataText() {
    var url = buildBuildingsUrl();
    return gmGet(url).then(function (res) {
      if (res.status !== 200)
        throw new Error("HTTP " + res.status + " bei Buildings");
      var doc = parseHTML(res.responseText || "");
      var table = doc.querySelector("#buildings_table");
      if (!table) table = findBuildingsTableInDoc(doc);
      if (!table) throw new Error("Buildings-Tabelle nicht gefunden");
      persistVillageCoordsFromTable(table);
      return gdbTSVFromTable(table);
    });
  }

  function maskToken(t) {
    if (!t) return "";
    return t.length <= 8 ? "***" : t.slice(0, 4) + "…" + t.slice(-4);
  }

  function showAutoUploadDebug(kind, token, data) {
    var lines = (data || "").split("\n");

    if (window.__STAEMMEDB_DEBUG_PANEL) {
      var diag = {
        request: {
          url: API_UPLOAD_URL,
          method: "POST",
          keys: ["api_token", "type", "data"],
          type: kind,
          token_preview: maskToken(token),
          lines: lines.length,
        },
        payload_sample: lines.slice(0, 50).join("\n"),
      };
      var label =
        kind === "troops" ? "TDB" : kind === "buildings" ? "GDB" : "BDB";
      showResponsePanel(
        label + " Auto-Upload – Vorschau",
        JSON.stringify(diag, null, 2),
      );
    }
  }

  const S_UPLOAD_CFG = {
    key: "s",
    type: "sos",
    label: "SOS",
    lastUploadKey: "staemmedb.s.lastUpload." + hostNs,
    setStatus: setSStatus,
    errorContext: "sosUpload",
  };

  // ====== Background auto-uploaders ======
  const AUTO_UPLOAD_TARGETS = {
    tdb: {
      key: "tdb",
      type: "troops",
      label: "TDB",
      lastUploadKey: LAST_UPLOAD_TROOPS_KEY,
      setStatus: setTdbStatus,
      fetchData: fetchUnitsDataText,
      errorContext: "autoUploadTDB",
      async debug(token, data) {
        showAutoUploadDebug("troops", token, data);
        if (window.__STAEMMEDB_DEBUG_PANEL) {
          showResponsePanel(
            "TDB Auto-Upload – JSON-Payload (gekürzt, Token maskiert)",
            JSON.stringify(
              apiDebugPayloadPreview({
                api_token: token,
                type: "troops",
                data: data,
              }),
              null,
              2,
            ),
          );

          try {
            var pageUrl = buildUnitsUrl();
            var res = await gmGet(pageUrl);
            var html = res.responseText || "";
            showResponsePanel(
              "TDB Auto-Upload – HTML (#units_table, gekürzt)",
              html.slice(0, 20000),
            );
          } catch (err) {
            errorLog("autoUploadTDB.preview", err);
          }
        }
      },
    },
    gdb: {
      key: "gdb",
      type: "buildings",
      label: "GDB",
      lastUploadKey: LAST_UPLOAD_BUILDINGS_KEY,
      setStatus: setGdbStatus,
      fetchData: fetchBuildingsDataText,
      errorContext: "autoUploadGDB",
      async debug(token, data) {
        showAutoUploadDebug("buildings", token, data);
        try {
          var res = await gmGet(buildBuildingsUrl());
          var tsv = gdbPreviewTSVFromHTML(res.responseText, 3);
          if (window.__STAEMMEDB_DEBUG_PANEL) {
            showResponsePanel("GDB Auto-Upload – TSV-Vorschau", tsv);
          }
        } catch (err) {
          errorLog("autoUploadGDB.preview", err);
        }
      },
    },
  };

  function _errKeyFor(btnKey) {
    if (btnKey === "tdb") return TDB_ERR_KEY;
    if (btnKey === "gdb") return GDB_ERR_KEY;
    if (btnKey === "b") return B_ERR_KEY;
    if (btnKey === "s") return S_ERR_KEY;
    return null;
  }

  function setLastErrorByKey(btnKey, message) {
    var k = _errKeyFor(btnKey);
    if (!k) return;
    var msg = String(message || "").trim();
    if (!msg) msg = "Unbekannter Fehler";
    try {
      GM_setValue(k, JSON.stringify({ at: Date.now(), message: msg }));
    } catch {
      // ignore
    }
  }

  function clearLastErrorByKey(btnKey) {
    var k = _errKeyFor(btnKey);
    if (!k) return;
    try {
      GM_deleteValue(k);
    } catch {
      // ignore
    }
  }

  function getLastErrorByKey(btnKey) {
    var k = _errKeyFor(btnKey);
    if (!k) return null;
    try {
      var raw = GM_getValue(k, "");
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || !obj.message) return null;
      return { at: Number(obj.at || 0), message: String(obj.message || "") };
    } catch {
      return null;
    }
  }

  function _formatMmSs(ms) {
    var mm = Math.floor(ms / 60000);
    var ss = Math.floor((ms % 60000) / 1000);
    var ssStr = String(ss).padStart(2, "0");
    return String(mm) + ":" + ssStr;
  }

  function getNextUploadInfo() {
    var override = Number(window.__STAEMMEDB_UPLOAD_INTERVAL_MS);
    var periodMs =
      Number.isFinite(override) && override > 0
        ? override
        : AUTO_UPLOAD_MIN * 60 * 1000;

    var lastCombined = GM_getValue(LAST_AUTO_RUN_KEY, 0);
    var lastTdb = GM_getValue(LAST_UPLOAD_TROOPS_KEY, 0);
    var lastGdb = GM_getValue(LAST_UPLOAD_BUILDINGS_KEY, 0);
    var lastTs = Math.max(lastCombined || 0, lastTdb || 0, lastGdb || 0);

    var now = Date.now();
    var computedNextAt = (lastTs ? lastTs : now) + periodMs;
    var nextAt =
      typeof window.__STAEMMEDB_NEXT_TS === "number" &&
      window.__STAEMMEDB_NEXT_TS > 0
        ? window.__STAEMMEDB_NEXT_TS
        : computedNextAt;
    var remainMs = Math.max(0, nextAt - now);
    return { nextAt: nextAt, remainMs: remainMs };
  }

  function buildBtnTitle(typeLabel, btnKey, ok) {
    var info = getNextUploadInfo();
    var dt = new Date(info.nextAt);
    var timeStr = dt.toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

    var title =
      typeLabel +
      "\nNächster Upload: " +
      timeStr +
      " Uhr - in " +
      _formatMmSs(info.remainMs) +
      " min";

    if (!ok) {
      var err = getLastErrorByKey(btnKey);
      if (err && err.message) {
        var errTime = err.at
          ? new Date(err.at).toLocaleTimeString("de-DE", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: false,
            })
          : "";
        title +=
          "\nLetzter Fehler: " +
          err.message +
          (errTime ? " (" + errTime + " Uhr)" : "");
      }
    }

    return title;
  }

  function ensureSlit(el) {
    if (!el) return null;
    var slit = el.querySelector(".staemmedb-slit");
    if (!slit) {
      setupSlit(el);
      slit = el.querySelector(".staemmedb-slit");
    }
    return slit;
  }

  function setButtonSlit(el, state) {
    var slit = ensureSlit(el);

    // Backward-compat: boolean => ok/fail
    var mode = state;
    if (typeof state === "boolean") mode = state ? "ok" : "fail";

    if (slit) {
      if (mode === "running") slit.style.background = COLOR_YELLOW;
      else if (mode === "ok") slit.style.background = COLOR_GREEN;
      else slit.style.background = COLOR_RED;
    }

    // Button selbst neutral lassen
    el.style.background = "transparent";
    el.style.color = "transparent";
  }

  async function confirmAndRunUpload(btnKey, label, fn) {
    if (!confirm(label + ": wirklich jetzt hochladen?")) return false;

    if (typeof iAmLeader === "function" && !iAmLeader()) {
      if (!confirm("Dieser Tab ist nicht Leader. Trotzdem jetzt hochladen?")) {
        return false;
      }
    }

    popup(label + ": Upload startet …");
    var ok = false;
    try {
      ok = await fn();
    } catch (e) {
      ok = false;
      setLastErrorByKey(btnKey, e && e.message ? e.message : String(e));
    }

    // Tooltip sofort aktualisieren
    try {
      var b = StaemmeButton.get(btnKey);
      if (b) await b.updateVisual();
    } catch {}

    return ok;
  }

  async function submitInput(token, type, data) {
    const res = await gmApiPostJson(API_UPLOAD_URL, {
      api_token: token,
      type: type,
      data: data,
    });
    return parseApiJsonResponse(res);
  }

  function logApiUploadFailure(label, token, type, data, result) {
    const payload = apiDebugPayloadPreview({ api_token: token, type, data });
    const status = result && result.status;
    const error = (result && result.error) || "Unbekannter API-Fehler";
    errorLog(
      `${label || type || "API"} Upload fehlgeschlagen`,
      "status=" + status,
      error,
      payload,
    );
    if (window.__STAEMMEDB_DEBUG_PANEL && result) {
      const body =
        (result.responseText && String(result.responseText)) ||
        (result.json ? JSON.stringify(result.json, null, 2) : "");
      if (body) {
        showResponsePanel(
          `${label || type || "API"} Upload Fehler – Response`,
          body,
        );
      }
    }
  }

  function logTroopsUploadResponse(result) {
    if (!window.__STAEMMEDB_DEBUG || !result) return;

    const raw = String(result.responseText || "");
    console.log("[staemmedb][TDB][RESPONSE] status:", result.status);
    if (result.message) {
      console.log("[staemmedb][TDB][RESPONSE] message:", result.message);
    }
    if (result.error) {
      console.log("[staemmedb][TDB][RESPONSE] error:", result.error);
    }
    if (result.json) {
      console.log("[staemmedb][TDB][RESPONSE] json:", result.json);
    }
    console.log(
      "[staemmedb][TDB][RESPONSE] raw:\n" +
        (raw ? raw.slice(0, 5000) : "<empty>"),
    );
  }

  async function upload(config, token, data) {
    try {
      var result = await submitInput(token, config.type, data);
      log(`[auto] ${config.label} Upload Antwort`, result.status);
      if (config.type === "troops") logTroopsUploadResponse(result);
      if (result.ok) {
        GM_setValue(config.lastUploadKey, Date.now());
        clearLastErrorByKey(config.key);
        await config.setStatus(true);
        popup(`${config.label}: Auto-Upload OK`);
        return true;
      }
      var msg = result.error || "Unbekannter API-Fehler";
      logApiUploadFailure(config.label, token, config.type, data, result);
      setLastErrorByKey(config.key, msg);
      await config.setStatus(false);
      popup(`${config.label}: Auto-Upload Fehler ${msg}`, false);
      return false;
    } catch (err) {
      errorLog(config.errorContext || "autoUpload", err);
      setLastErrorByKey(
        config.key,
        err && err.message ? err.message : String(err),
      );
      await config.setStatus(false);
      return false;
    }
  }

  async function autoUpload(config) {
    await setBtnRunning(config.key, true);
    try {
      const valid = await hasValidToken();
      if (!valid) {
        setLastErrorByKey(config.key, "Kein gültiger Token");
        await config.setStatus(false);
        return false;
      }

      const token = await getToken();
      if (!token) {
        setLastErrorByKey(config.key, "API-Token fehlt");
        await config.setStatus(false);
        return false;
      }

      let data;
      try {
        data = await config.fetchData();
      } catch (err) {
        errorLog(`${config.errorContext || "autoUpload"}.fetch`, err);
        setLastErrorByKey(
          config.key,
          err && err.message ? err.message : String(err),
        );
        await config.setStatus(false);
        return false;
      }
      if (!data) {
        setLastErrorByKey(config.key, "Keine Daten (leer)");
        await config.setStatus(false);
        return false;
      }

      if (typeof config.debug === "function") {
        try {
          await config.debug(token, data);
        } catch (err) {
          errorLog(`${config.errorContext || "autoUpload"}.debug`, err);
        }
      }

      return upload(config, token, data);
    } finally {
      await setBtnRunning(config.key, false);
    }
  }

  async function autoUploadTDB() {
    return autoUpload(AUTO_UPLOAD_TARGETS.tdb);
  }
  async function autoUploadGDB() {
    return autoUpload(AUTO_UPLOAD_TARGETS.gdb);
  }

  // Auto-Upload für B (Reports). Nutzt deine bestehende publishAndForwardByPlayerUpload()
  // und setzt/liest den B-Status. Gibt true/false zurück.
  async function autoUploadB() {
    await setBtnRunning("b", true);
    try {
      try {
        const valid = await hasValidToken?.();
        if (!valid) {
          await setBStatus?.(false);
          setLastErrorByKey("b", "Kein gültiger Token");
          log("--------------- notvalid ---------------");
          return false;
        }

        log("[auto][B] starte Hintergrund-Upload …");
        const a = await publishAndForwardByPlayerUpload(); // setzt intern setBStatus(true/false)

        // Ergebnis aus dem gespeicherten Status ableiten (falls vorhanden)
        try {
          const ok =
            typeof GM_getValue === "function"
              ? !!GM_getValue(B_OK_KEY, false)
              : true;
          log("[auto][B] fertig – ok=" + ok);
          return ok;
        } catch {
          return true; // Fallback: kein gespeicherter Status -> als erfolgreich werten
        }
      } catch (err) {
        errorLog?.("autoUploadB", err);
        await setBStatus?.(false);
        return false;
      }
    } finally {
      await setBtnRunning("b", false);
    }
  }

  async function autoUploadS() {
    await setBtnRunning("s", true);
    try {
      try {
        const { text, hasIncomings, ids } = await runSFlow();

        if (hasIncomings === false) {
          // Keine Incomings => GRÜN, kein Upload nötig
          await setSStatus(true);
          clearLastErrorByKey("s");
          if (window.__STAEMMEDB_DEBUG)
            log("[auto][S] keine Incomings → OK (grün), kein Upload");
          return true;
        }

        if (!text) {
          // Fehler/unklar/leer -> ROT, kein Upload
          await setSStatus(false);
          setLastErrorByKey("s", "Kein Text/Fehler im SOS-Flow");
          if (window.__STAEMMEDB_DEBUG) log("[auto][S] kein Text/Fehler → rot");
          return false;
        }

        // Hier gibt es Incomings + Text -> Upload
        if (!(await hasValidToken())) {
          await setSStatus(false);
          setLastErrorByKey("s", "Kein gültiger Token");
          log("[auto][S] kein gültiger Token → rot");
          return false;
        }
        const token = await getToken();
        const ok = await upload(S_UPLOAD_CFG, token, text); // setzt grün NUR bei Erfolg
        if (ok) markIncomingsUploaded(ids || []);
        return ok;
      } catch (e) {
        errorLog("[auto][S]", e);
        await setSStatus(false);
        setLastErrorByKey("s", e && e.message ? e.message : String(e));
        return false;
      }
    } finally {
      await setBtnRunning("s", false);
    }
  }

  function showResponsePanel(title, content) {
    var overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(0,0,0,0.45)",
      zIndex: 999999,
    });
    var box = document.createElement("div");
    Object.assign(box.style, {
      position: "absolute",
      left: "50%",
      top: "50%",
      transform: "translate(-50%,-50%)",
      width: "min(900px,96vw)",
      height: "min(70vh,800px)",
      background: "#fff",
      borderRadius: "8px",
      boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
      display: "flex",
      flexDirection: "column",
    });
    var head = document.createElement("div");
    head.textContent = title;
    Object.assign(head.style, {
      padding: "10px 12px",
      fontWeight: "bold",
      background: "#f6f8fa",
      borderBottom: "1px solid #e1e4e8",
    });
    var ta = document.createElement("textarea");
    ta.value = content;
    ta.readOnly = true;
    Object.assign(ta.style, {
      flex: "1",
      margin: "10px",
      padding: "10px",
      fontFamily: "monospace",
      fontSize: "12px",
    });
    var bar = document.createElement("div");
    Object.assign(bar.style, {
      display: "flex",
      gap: "8px",
      justifyContent: "flex-end",
      padding: "8px 10px",
      borderTop: "1px solid #e1e4e8",
      background: "#fafbfc",
    });
    var copyBtn = document.createElement("button");
    copyBtn.textContent = "Kopieren";
    Object.assign(copyBtn.style, { padding: "6px 10px", cursor: "pointer" });
    var closeBtn = document.createElement("button");
    closeBtn.textContent = "Schließen";
    Object.assign(closeBtn.style, { padding: "6px 10px", cursor: "pointer" });
    copyBtn.onclick = function () {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard
            .writeText(ta.value)
            .then(function () {
              popup("In Zwischenablage kopiert");
            })
            .catch(function (e) {
              popup(
                "Kopieren fehlgeschlagen: " +
                  (e && e.message ? e.message : String(e)),
                false,
              );
            });
        } else {
          ta.select();
          document.execCommand("copy");
          popup("Kopiert (execCommand)");
        }
      } catch (e) {
        popup(
          "Kopieren fehlgeschlagen: " +
            (e && e.message ? e.message : String(e)),
          false,
        );
      }
    };
    closeBtn.onclick = function () {
      try {
        overlay.remove();
      } catch (e) {}
    };
    bar.appendChild(copyBtn);
    bar.appendChild(closeBtn);
    box.appendChild(head);
    box.appendChild(ta);
    box.appendChild(bar);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  function extractIncomingsIds(doc) {
    if (!doc) return { form: null, ids: [], hasAny: false };
    const form = doc.querySelector("#incomings_form");
    if (!form) return { form: null, ids: [], hasAny: false };
    const ids = Array.from(
      form.querySelectorAll('input[type="checkbox"][name^="id_"]'),
    )
      .map((cb) => (cb.name || "").replace(/^id_/, ""))
      .filter(Boolean);
    return { form, ids, hasAny: ids.length > 0 };
  }

  function ensureHasIncomingsOrLog(doc) {
    const { hasAny } = extractIncomingsIds(doc);
    if (!hasAny) log("Keine eingehenden Angriffe");
    return hasAny;
  }

  function extractCsrfFallback() {
    const h1 = (window.game_data && window.game_data.csrf) || "";
    if (h1) return h1;
    try {
      const gd =
        window.TribalWars && typeof window.TribalWars.getGameData === "function"
          ? window.TribalWars.getGameData()
          : null;
      if (gd && gd.csrf) return gd.csrf;
    } catch {}
    const tw = readTWDataFromScript();
    return (tw && tw.csrf) || "";
  }

  function readTWDataFromScript() {
    const marker = "TribalWars.updateGameData(";
    for (const s of document.scripts) {
      const txt = s.textContent || "";
      const idx = txt.indexOf(marker);
      if (idx === -1) continue;
      let i = idx + marker.length;
      while (i < txt.length && txt[i] !== "{") i++;
      if (i >= txt.length) continue;
      let j = i,
        depth = 0,
        inStr = false,
        esc = false;
      for (; j < txt.length; j++) {
        const ch = txt[j];
        if (inStr) {
          if (esc) {
            esc = false;
            continue;
          }
          if (ch === "\\") {
            esc = true;
            continue;
          }
          if (ch === '"') inStr = false;
        } else {
          if (ch === '"') inStr = true;
          else if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) {
              j++;
              break;
            }
          }
        }
      }
      try {
        return JSON.parse(txt.slice(i, j));
      } catch {}
    }
    return null;
  }

  // === Hauptfunktion mit Dedup ================================================
  async function publishAndForwardByPlayerUpload() {
    try {
      const norm = (s) =>
        String(s || "")
          .replace(/\u00A0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const parseHTML = (s) => new DOMParser().parseFromString(s, "text/html");
      const mask = (t) =>
        !t ? "" : t.length <= 6 ? "***" : t.slice(0, 3) + "…" + t.slice(-3);

      const bFail = (msg) => {
        log("→ " + msg);
        try {
          setBStatus(false);
        } catch {}
        try {
          setLastErrorByKey("b", msg);
        } catch {}
        return false;
      };

      function httpGet(url) {
        return new Promise((resolve, reject) => {
          GM_xmlhttpRequest({
            method: "GET",
            url,
            onload: (r) => resolve(r.responseText),
            onerror: reject,
          });
        });
      }
      function httpPost(url, body, referer) {
        return new Promise((resolve, reject) => {
          GM_xmlhttpRequest({
            method: "POST",
            url,
            headers: {
              "Content-Type":
                "application/x-www-form-urlencoded; charset=UTF-8",
              ...(referer ? { Referer: referer } : {}),
            },
            data: body,
            onload: (r) => resolve(r.responseText),
            onerror: reject,
          });
        });
      }
      function serializeForm(formEl) {
        const p = new URLSearchParams();
        formEl.querySelectorAll("input[name]").forEach((el) => {
          const t = (el.type || "").toLowerCase();
          if ((t === "checkbox" || t === "radio") && !el.checked) return;
          p.append(el.name, el.value || (t === "checkbox" ? "on" : ""));
        });
        formEl.querySelectorAll("select[name]").forEach((el) => {
          if (el.multiple)
            Array.from(el.options).forEach(
              (o) => o.selected && p.append(el.name, o.value),
            );
          else p.append(el.name, el.value);
        });
        formEl
          .querySelectorAll("textarea[name]")
          .forEach((el) => p.append(el.name, el.value || el.textContent || ""));
        return p;
      }

      function extractPlayerName() {
        const n1 = norm(
          (window.game_data &&
            window.game_data.player &&
            window.game_data.player.name) ||
            "",
        );
        if (n1) return n1;
        try {
          const gd =
            window.TribalWars &&
            typeof window.TribalWars.getGameData === "function"
              ? window.TribalWars.getGameData()
              : null;
          const n2 = norm(
            gd && gd.player && gd.player.name ? gd.player.name : "",
          );
          if (n2) return n2;
        } catch {}
        const tw = readTWDataFromScript();
        return norm(tw && tw.player && tw.player.name ? tw.player.name : "");
      }

      // 1) Spielername
      log("Schritt 1/8: Spielername ermitteln …");
      const playerName = extractPlayerName();
      if (!playerName) {
        return bFail("Kein Spielername gefunden");
      }
      log("→ Spieler: " + playerName);

      // 2) Reportliste
      log("Schritt 2/8: Reportliste laden …");
      const base =
        typeof buildReportUrl === "function"
          ? buildReportUrl()
          : "https://" + location.host + "/game.php?screen=report";
      const reportListUrl =
        base + (base.includes("?") ? "&" : "?") + "mode=all";
      const listHtml = await httpGet(reportListUrl);
      const listDoc = parseHTML(listHtml);
      const labels = listDoc.querySelectorAll("#report_list .quickedit-label");
      log("→ Labels gesamt: " + labels.length);

      // ===== Schritt 3/8: Reports filtern & Deduplizieren (per Report-ID) =====
      log("Schritt 3/8: Reports filtern & Deduplizieren (per Report-ID) …");

      const savedIds = loadIdList(); // bereits persistierte IDs
      let pendingMap = savePendingMap(loadPendingMap()); // persistente Pending-IDs (inkl. TTL-Purge)
      const pendingSet = new Set(); // IDs in diesem Lauf
      const selectedIds = []; // IDs, die wir weiterverarbeiten

      labels.forEach((lbl) => {
        const title = norm(lbl.textContent);
        if (!shouldUploadReportByTitle(title)) return;

        const tr = lbl.closest("tr");
        if (!tr) return;

        const cb = tr.querySelector('input[type="checkbox"][name^="id_"]');
        if (!cb || !cb.name) return;

        const id = getReportIdFromCb(cb); // z. B. "5613861"
        if (hasId(savedIds, id)) return; // schon hochgeladen
        if (isPendingRecent(pendingMap, id)) return; // kürzlich bereits versucht (Pending)
        if (pendingSet.has(id)) return; // in diesem Lauf bereits markiert

        pendingSet.add(id);
        selectedIds.push(id);
      });

      if (!selectedIds.length) {
        if (typeof setBStatus === "function") setBStatus(true);
        clearLastErrorByKey("b");
        log("[auto][B] keine neuen Reports – ok=true");
        return true;
      }

      log(
        `→ Ausgewählt (neu): ${selectedIds.length} | Gespeicherte IDs: ${savedIds.length}`,
      );

      // Persistente Pending-Markierung setzen (verhindert Doppel-Uploads bei Netz-/Tab-Problemen)
      pendingMap = markPending(pendingMap, selectedIds);

      // 4) CSRF / process_reports
      log("Schritt 4/8: CSRF-Token & process_reports …");
      const processForm = listDoc.querySelector(
        'form[action*="mode=process_reports"], form[action*="process_reports"]',
      );
      if (!processForm) {
        return bFail("process_reports-Form nicht gefunden");
      }
      const action = processForm.getAttribute("action") || "";
      const postUrl = action.startsWith("http")
        ? action
        : location.origin + action;
      let h =
        (processForm.querySelector('input[name="h"]') || {}).value ||
        extractCsrfFallback();
      if (!h) {
        return bFail("CSRF-Token fehlt");
      }
      log("→ h=" + mask(h));

      // 5) Veröffentlichen
      log("Schritt 5/8: Veröffentlichen …");
      const p1 = new URLSearchParams();
      selectedIds.forEach((id) => p1.set("id_" + id, "on"));
      p1.set("forward", "Veröffentlichen");
      p1.set("h", h);
      const publishHtml = await httpPost(postUrl, p1.toString(), reportListUrl);
      const publishDoc = parseHTML(publishHtml);
      const pubForm = publishDoc.querySelector(
        'form[action*="publish_and_forward"], form[action*="forward"], form',
      );
      if (!pubForm) {
        return bFail("Weiterleitungs-Form nach Veröffentlichen nicht gefunden");
      }
      log("→ Veröffentlichen OK.");

      // 6) Weiterleiten -> #message
      log("Schritt 6/8: Weiterleiten & #message extrahieren …");
      const pubAction = pubForm.getAttribute("action") || "";
      const pubUrl = pubAction.startsWith("http")
        ? pubAction
        : location.origin + pubAction;
      const p2 = serializeForm(pubForm);
      const realForwardBtn = pubForm.querySelector(
        'input[name="real_forward"]',
      );
      p2.set(
        "real_forward",
        realForwardBtn
          ? realForwardBtn.value || "Weiterleiten"
          : "Weiterleiten",
      );
      const forwardHtml = await httpPost(pubUrl, p2.toString(), base);
      const forwardDoc = parseHTML(forwardHtml);
      const textarea = forwardDoc.querySelector("#message");
      if (!textarea) {
        return bFail("Textarea #message nicht gefunden");
      }
      const text = (
        textarea.value != null ? textarea.value : textarea.textContent || ""
      ).trim();
      if (!text) {
        return bFail("#message ist leer");
      }

      // 7) Upload
      log("Schritt 7/8: Upload vorbereiten …");
      const valid = await hasValidToken?.();
      if (!valid) {
        return bFail("Kein gültiger API-Token hinterlegt");
      }
      const token = await getToken?.();
      if (!token) {
        return bFail("API-Token fehlt");
      }

      log("→ Upload-Vorschau: " + text.length + " Zeichen");
      log("----- UPLOAD PAYLOAD BEGIN -----");
      log(text);
      log("----- UPLOAD PAYLOAD END -----");

      const result = await submitInput(token, "report", text);
      const ok = !!result.ok;
      log(
        ok
          ? "Upload OK: " + (result.message || "Erfolgreich.")
          : "Upload FEHLER: " + (result.error || "Unbekannter Fehler"),
      );
      if (typeof setBStatus === "function") setBStatus(ok);
      if (ok) clearLastErrorByKey("b");
      else {
        logApiUploadFailure("Berichte", token, "report", text, result);
        setLastErrorByKey("b", result.error || "Unbekannter Fehler");
      }

      if (ok) {
        log("Schritt 8/8: ID-Liste aktualisieren …");
        let list = loadIdList();
        for (const id of selectedIds) {
          if (!hasId(list, id)) list.push(id);
        }
        list = saveIdList(list);
        log("→ Gespeicherte IDs: " + list.length);
        // Pending nach erfolgreichem Upload entfernen
        pendingMap = clearPending(pendingMap, selectedIds);
      }
    } catch (err) {
      var emsg = err && err.message ? err.message : String(err);
      log("Fehler (publish+forward upload + dedup): " + emsg);
      if (typeof setBStatus === "function") setBStatus(false);
      setLastErrorByKey("b", emsg);
    }
  }

  function resetReportIdList(silent = false) {
    let before = 0;
    try {
      before = (JSON.parse(GM_getValue(IDS_KEY, "[]")) || []).length;
    } catch {}
    GM_deleteValue(IDS_KEY);
    if (!silent && typeof log === "function")
      log(`ID-Liste zurückgesetzt (entfernt: ${before})`);
    return true;
  }

  // ====== Buttons ======

  class StaemmeButton {
    static DEFAULTS = {
      gdb: {
        id: "staemmedb-gdb-btn",
        element: {
          tagName: "button",
          textContent: "",
          attributes: { type: "button" },
          setup(el) {
            styleBtn(el);
            setupSlit(el);
          },
          onClick(event) {
            if (event) event.preventDefault();
            confirmAndRunUpload("gdb", "Gebäude (GDB)", autoUploadGDB);
          },
        },
      },
      tdb: {
        id: "staemmedb-tdb-btn",
        element: {
          tagName: "button",
          textContent: "",
          attributes: { type: "button" },
          setup(el) {
            styleBtn(el);
            setupSlit(el);
          },
          onClick(event) {
            if (event) event.preventDefault();
            confirmAndRunUpload("tdb", "Truppen (TDB)", autoUploadTDB);
          },
        },
      },
      b: {
        id: "staemmedb-b-btn",
        element: {
          tagName: "button",
          textContent: "",
          attributes: { type: "button" },
          setup(el) {
            styleBtn(el);
            setupSlit(el);
          },
          onClick(event) {
            if (event) event.preventDefault();
            confirmAndRunUpload("b", "Berichte (B)", autoUploadB);
          },
        },
      },
      s: {
        id: "staemmedb-s-btn",
        element: {
          tagName: "button",
          textContent: "",
          attributes: { type: "button" },
          setup(el) {
            styleBtn(el);
            setupSlit(el);
          },
          onClick(event) {
            if (event) event.preventDefault();
            confirmAndRunUpload("s", "SOS (S)", autoUploadS);
          },
        },
      },
    };

    static REGISTRY = Object.create(null);

    static defaultIdFor(key) {
      return `staemmedb-${key}-btn`;
    }

    static get(key) {
      return StaemmeButton.REGISTRY[key];
    }

    static getId(key) {
      const existing = StaemmeButton.get(key);
      if (existing) return existing.id;
      const defaults = StaemmeButton.DEFAULTS[key];
      return (defaults && defaults.id) || StaemmeButton.defaultIdFor(key);
    }

    static getElement(key) {
      const btn = StaemmeButton.get(key);
      if (btn) return btn.element;
      const id = StaemmeButton.getId(key);
      return document.getElementById(id);
    }

    constructor({
      name,
      key,
      id,
      hostSelector,
      createElement,
      updateVisual,
      requiresValidToken = true,
      element = {},
    }) {
      const defaults = StaemmeButton.DEFAULTS[key] || {};
      const elementDefaults = defaults.element || {};

      this.name = name;
      this.key = key;
      this.id = id || defaults.id || StaemmeButton.defaultIdFor(key);
      this.hostSelector = hostSelector;
      this.createElementFn = createElement;
      this.updateVisualFn = updateVisual;
      this.requiresValidToken = requiresValidToken;
      this.isActive = false;
      this.success = false;

      this.elementConfig = {
        tagName:
          element.tagName ||
          element.tag ||
          elementDefaults.tagName ||
          elementDefaults.tag ||
          "button",
        textContent:
          element.textContent ??
          elementDefaults.textContent ??
          name ??
          key.toUpperCase(),
        title: element.title ?? elementDefaults.title,
        className: element.className ?? elementDefaults.className,
        attributes: {
          ...(elementDefaults.attributes || {}),
          ...(element.attributes || {}),
        },
        style: {
          ...(elementDefaults.style || {}),
          ...(element.style || {}),
        },
        onClick: element.onClick || elementDefaults.onClick || null,
        setup: element.setup || elementDefaults.setup || null,
      };

      if (!this.elementConfig.attributes.id) {
        this.elementConfig.attributes.id = this.id;
      }

      StaemmeButton.REGISTRY[this.key] = this;
    }

    get element() {
      return document.getElementById(this.id);
    }

    createDefaultElement() {
      const el = document.createElement(this.elementConfig.tagName || "button");
      this.applyElementConfig(el);
      return el;
    }

    applyElementConfig(el) {
      el.id = this.id;
      if (this.elementConfig.className != null) {
        el.className = this.elementConfig.className;
      }
      if (this.elementConfig.textContent != null) {
        const value =
          typeof this.elementConfig.textContent === "function"
            ? this.elementConfig.textContent(this)
            : this.elementConfig.textContent;
        el.textContent = value;
      }
      if (this.elementConfig.title != null) {
        const titleValue =
          typeof this.elementConfig.title === "function"
            ? this.elementConfig.title(this)
            : this.elementConfig.title;
        if (titleValue != null) {
          el.title = titleValue;
        }
      }
      const attrs = this.elementConfig.attributes || {};
      for (const [attr, value] of Object.entries(attrs)) {
        if (attr === "id" || value == null) continue;
        if (attr === "class" && this.elementConfig.className != null) continue;
        if (attr in el) {
          try {
            el[attr] = value;
            continue;
          } catch (e) {}
        }
        el.setAttribute(attr, value);
      }
      if (
        this.elementConfig.style &&
        Object.keys(this.elementConfig.style).length
      ) {
        Object.assign(el.style, this.elementConfig.style);
      }
      if (typeof this.elementConfig.onClick === "function") {
        el.addEventListener("click", (event) =>
          this.elementConfig.onClick.call(el, event, this),
        );
      }
      if (typeof this.elementConfig.setup === "function") {
        this.elementConfig.setup(el, this);
      }
    }

    ensureInserted() {
      var host = document.querySelector(this.hostSelector);
      if (!host) {
        return { element: null, created: false };
      }
      var el = this.element;
      var created = false;
      if (!el) {
        el = this.createElementFn
          ? this.createElementFn(this)
          : this.createDefaultElement();
        host.appendChild(el);
        created = true;
      }
      this.isActive = true;
      return { element: el, created: created };
    }

    async updateVisual() {
      if (!this.updateVisualFn) {
        return;
      }
      var el = this.element;
      const val = await this.updateVisualFn(el, this);
      if (typeof val === "boolean") {
        this.success = val;
      } else if (val && typeof val === "object" && "success" in val) {
        this.success = !!val.success;
      }
      return val;
    }

    remove() {
      var el = this.element;
      this.isActive = false;
      this.success = false;
      if (el && el.parentNode) {
        el.parentNode.removeChild(el);
        return true;
      }
      return false;
    }
  }

  // ====== Status helpers ======

  const RUNNING_HEARTBEAT_MS = 10 * 1000;
  const RUNNING_STALE_MS = 60 * 1000;

  const __RUNNING_OWNER = Object.create(null);
  const __RUNNING_BEATS = Object.create(null);

  function runningKey(btnKey) {
    return "staemmedb." + btnKey + ".running." + hostNs;
  }

  function _parseRunningState(raw) {
    // Legacy: boolean / "true" / "false"
    if (raw === true || raw === false) {
      return { running: raw, at: 0, legacy: true };
    }
    if (raw == null) {
      return { running: false, at: 0, legacy: false };
    }
    if (typeof raw === "string") {
      const s = raw.trim();
      if (s === "true") return { running: true, at: 0, legacy: true };
      if (s === "false") return { running: false, at: 0, legacy: true };
      try {
        const obj = JSON.parse(s);
        if (obj && typeof obj === "object") {
          const at = Number(obj.at || obj.ts || 0) || 0;
          return { running: !!obj.running, at: at, legacy: false };
        }
      } catch {}
      return { running: !!s, at: 0, legacy: true };
    }
    if (typeof raw === "object") {
      const at = Number(raw.at || raw.ts || 0) || 0;
      return { running: !!raw.running, at: at, legacy: false };
    }
    if (typeof raw === "number") {
      // best-effort: treat as timestamp-like
      return { running: raw > 0, at: raw > 0 ? raw : 0, legacy: false };
    }
    return { running: false, at: 0, legacy: false };
  }

  function _readRunningState(btnKey) {
    try {
      const raw = GM_getValue(runningKey(btnKey), null);
      return _parseRunningState(raw);
    } catch {
      return { running: false, at: 0, legacy: false };
    }
  }

  function _writeRunningState(btnKey, running, at) {
    try {
      if (!running) {
        GM_setValue(runningKey(btnKey), false);
        return;
      }
      GM_setValue(
        runningKey(btnKey),
        JSON.stringify({ running: true, at: at || Date.now() }),
      );
    } catch {}
  }

  function _startRunningHeartbeat(btnKey) {
    try {
      _stopRunningHeartbeat(btnKey);
      __RUNNING_OWNER[btnKey] = true;
      __RUNNING_BEATS[btnKey] = setInterval(() => {
        if (!__RUNNING_OWNER[btnKey]) return;
        _writeRunningState(btnKey, true, Date.now());
      }, RUNNING_HEARTBEAT_MS);
    } catch {}
  }

  function _stopRunningHeartbeat(btnKey) {
    try {
      __RUNNING_OWNER[btnKey] = false;
      const h = __RUNNING_BEATS[btnKey];
      if (h) clearInterval(h);
      delete __RUNNING_BEATS[btnKey];
    } catch {}
  }

  (function attachRunningCleanupOnce() {
    if (window.__STAEMMEDB_RUNNING_CLEANUP_ATTACHED) return;
    window.__STAEMMEDB_RUNNING_CLEANUP_ATTACHED = true;

    // Beim Verlassen der Seite: Running-Flags dieser Tab-Instanz bereinigen,
    // damit Buttons beim nächsten Seitenaufruf nicht "hängen bleiben".
    window.addEventListener("beforeunload", () => {
      try {
        for (const k of ["gdb", "tdb", "b", "s"]) {
          if (__RUNNING_OWNER[k]) {
            _stopRunningHeartbeat(k);
            _writeRunningState(k, false);
          }
        }
      } catch {}
    });
  })();

  function cleanupStaleRunningFlags() {
    try {
      const now = Date.now();
      for (const k of ["gdb", "tdb", "b", "s"]) {
        const st = _readRunningState(k);
        if (!st.running) continue;

        // Legacy "running=true" ohne Timestamp -> sofort bereinigen
        if (!st.at) {
          _writeRunningState(k, false);
          continue;
        }

        if (now - st.at > RUNNING_STALE_MS) {
          _writeRunningState(k, false);
        }
      }
    } catch {}
  }

  function isBtnRunning(btnKey) {
    try {
      const st = _readRunningState(btnKey);
      if (!st.running) return false;

      // Legacy ohne Timestamp: nicht dauerhaft anzeigen
      if (!st.at) {
        _writeRunningState(btnKey, false);
        return false;
      }

      if (Date.now() - st.at > RUNNING_STALE_MS) {
        _writeRunningState(btnKey, false);
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  async function setBtnRunning(btnKey, running) {
    try {
      if (running) {
        _writeRunningState(btnKey, true, Date.now());
        _startRunningHeartbeat(btnKey);
      } else {
        _stopRunningHeartbeat(btnKey);
        _writeRunningState(btnKey, false);
      }
    } catch {}

    // Sofort visuell aktualisieren
    try {
      var b = StaemmeButton.get(btnKey);
      if (b) await b.updateVisual();
    } catch {}
  }

  function setTdbStatus(ok) {
    GM_setValue(TDB_OK_KEY, !!ok);
    return updateTdbButtonVisual();
  }
  function setGdbStatus(ok) {
    GM_setValue(GDB_OK_KEY, !!ok);
    return updateGdbButtonVisual();
  }
  function setBStatus(ok) {
    GM_setValue(B_OK_KEY, !!ok);
    return updateBButtonVisual();
  }
  function setSStatus(ok) {
    GM_setValue(S_OK_KEY, !!ok);
    return updateSButtonVisual();
  }
  async function updateTdbButtonVisual() {
    var btn = StaemmeButton.getElement("tdb");
    if (!btn) return;
    var lastOk = GM_getValue(TDB_OK_KEY, false);
    var running = isBtnRunning("tdb");
    setButtonSlit(btn, running ? "running" : !!lastOk ? "ok" : "fail");
    btn.title = buildBtnTitle("Truppen", "tdb", !!lastOk);
    return !!lastOk;
  }
  async function updateGdbButtonVisual() {
    var btn = StaemmeButton.getElement("gdb");
    if (!btn) return;
    var lastOk = GM_getValue(GDB_OK_KEY, false);
    var running = isBtnRunning("gdb");
    setButtonSlit(btn, running ? "running" : !!lastOk ? "ok" : "fail");
    btn.title = buildBtnTitle("Gebäude", "gdb", !!lastOk);
    return !!lastOk;
  }
  async function updateBButtonVisual() {
    var btn = StaemmeButton.getElement("b");
    if (!btn) return;
    var lastOk = GM_getValue(B_OK_KEY, false);
    var running = isBtnRunning("b");
    setButtonSlit(btn, running ? "running" : !!lastOk ? "ok" : "fail");
    btn.title = buildBtnTitle("Berichte", "b", !!lastOk);
    return !!lastOk;
  }
  async function updateSButtonVisual() {
    var btn = StaemmeButton.getElement("s");
    if (!btn) return;
    var lastOk = GM_getValue(S_OK_KEY, false);
    var running = isBtnRunning("s");
    setButtonSlit(btn, running ? "running" : !!lastOk ? "ok" : "fail");
    btn.title = buildBtnTitle("SOS", "s", !!lastOk);
    return !!lastOk;
  }

  function ensureButtonOrder() {
    const host = document.querySelector(HOST_CELL_SELECTOR);
    if (!host) return;

    const desiredIds = BUTTON_ORDER.map((k) => StaemmeButton.getId(k));

    // aktuelle Reihenfolge nur unserer Buttons
    const currentIds = Array.from(host.children)
      .map((n) => n && n.id)
      .filter((id) => desiredIds.includes(id));

    // wenn schon korrekt: nichts anfassen -> keine Mutation -> kein Loop
    if (currentIds.join("|") === desiredIds.join("|")) return;

    for (const id of desiredIds) {
      const el = document.getElementById(id);
      if (el && el.parentNode === host) host.appendChild(el);
    }
  }

  function removeButtons(keys) {
    var defaultKeys = BUTTON_LIST.filter(function (btn) {
      return btn.requiresValidToken;
    }).map(function (btn) {
      return btn.key;
    });
    var targetKeys = Array.isArray(keys) ? keys : defaultKeys;
    var removedAny = false;
    for (const k of targetKeys) {
      const btn = StaemmeButton.get(k);
      if (!btn) continue;
      removedAny = btn.remove() || removedAny;
    }
    if (removedAny) {
      log("Buttons ausgeblendet – kein gültiger Api-Zugriffsschlüssel");
    }
  }

  const HOST_CELL_SELECTOR = "#staemmedb-after-settings";
  const BUTTON_ORDER = ["gdb", "tdb", "b", "s"];

  const BUTTON_LIST = [
    new StaemmeButton({
      name: "G",
      key: "gdb",
      hostSelector: HOST_CELL_SELECTOR,
      updateVisual: function () {
        return updateGdbButtonVisual();
      },
    }),
    new StaemmeButton({
      name: "T",
      key: "tdb",
      hostSelector: HOST_CELL_SELECTOR,
      updateVisual: function () {
        return updateTdbButtonVisual();
      },
    }),
    new StaemmeButton({
      name: "B",
      key: "b",
      hostSelector: HOST_CELL_SELECTOR,
      updateVisual: function () {
        return updateBButtonVisual();
      },
    }),
    new StaemmeButton({
      name: "S",
      key: "s",
      hostSelector: HOST_CELL_SELECTOR,
      updateVisual: function () {
        return updateSButtonVisual();
      },
    }),
  ];

  async function ensureButtonInserted(key) {
    const btn = StaemmeButton.get(key);
    if (!btn) return;

    if (btn.requiresValidToken) {
      const ok = await hasValidToken();
      if (!ok) {
        removeButtons();
        return;
      }
    }

    if (btn.hostSelector === HOST_CELL_SELECTOR) {
      ensureAfterSettingsHost();
    }

    const result = btn.ensureInserted();
    if (!result.element) return;
    if (result.created) {
      log(btn.name + " button inserted");
    }
    await btn.updateVisual();
    if (btn.hostSelector === HOST_CELL_SELECTOR && result.created) {
      ensureButtonOrder();
    }
  }

  async function ensureAllButtonsInserted() {
    for (const key of BUTTON_ORDER) {
      await ensureButtonInserted(key);
    }
  }

  // ===== Debounce (Kontext & Args bleiben erhalten) =====
  function debounce(fn, ms) {
    let t = null;
    return function debounced(...args) {
      const ctx = this;
      clearTimeout(t);
      t = setTimeout(() => fn.apply(ctx, args), ms);
    };
  }

  // ===== Init =====
  async function init() {
    try {
      cleanupStaleRunningFlags();
    } catch {}
    try {
      await printNextUploadOnce();
    } catch (e) {
      log(
        "Nächster Upload: – (Fehler beim Berechnen)",
        e && e.message ? e.message : String(e),
      );
    }

    const valid = await hasValidToken();
    ensureAfterSettingsHost();

    if (valid) {
      await ensureAllButtonsInserted();
      startLeaderElection();
    } else {
      stopLeaderElection();
      removeButtons();
    }

    // ===== MutationObserver (debounced + Guard) =====
    let _obsBusy = false;

    const onMut = debounce(async () => {
      if (_obsBusy) return;
      _obsBusy = true;
      try {
        ensureAfterSettingsHost();

        const ok = await hasValidToken();
        if (ok) {
          await ensureAllButtonsInserted();
          startLeaderElection();
        } else {
          // Bei fehlendem Token stoppen
          stopAutoUploads?.();
          removeButtons();
        }
      } finally {
        _obsBusy = false;
      }
    }, 50);

    const obs = new MutationObserver(onMut);
    obs.observe(document.body, { childList: true, subtree: true });
  }

  function startAutoUploadsEvery5Min() {
    // Läuft schon? -> keine Doppelstarts, kein Erst-Upload
    if (window.__STAEMMEDB_AUTO_TIMER || window.__STAEMMEDB_AUTO_TIMEOUT) {
      startTimerPrint(); // nur sicherstellen, dass Print läuft (falls gewünscht)
      return false;
    }

    const override = Number(window.__STAEMMEDB_UPLOAD_INTERVAL_MS);
    const periodMs =
      Number.isFinite(override) && override > 0
        ? override
        : AUTO_UPLOAD_MIN * 60 * 1000;

    // kombinierten "letzten Upload" bestimmen (eigener Key + TDB/GDB-Fallbacks)
    const lastCombined = GM_getValue(LAST_AUTO_RUN_KEY, 0);
    const lastTdb = GM_getValue(LAST_UPLOAD_TROOPS_KEY, 0);
    const lastGdb = GM_getValue(LAST_UPLOAD_BUILDINGS_KEY, 0);
    const lastTs = Math.max(lastCombined || 0, lastTdb || 0, lastGdb || 0);

    // Nächsten Auslösezeitpunkt (für Countdown & Sperre)
    const now = Date.now();
    const nextAt = (lastTs ? lastTs : now) + periodMs;
    const remainMs = Math.max(0, nextAt - now);
    window.__STAEMMEDB_NEXT_TS = nextAt;

    const run = async () => {
      // Wenn dieser Tab nicht (mehr) Leader ist: keine Uploads ausführen
      if (typeof iAmLeader === "function" && !iAmLeader()) {
        log("[auto] Nicht (mehr) Leader -> stoppe lokale Timer, kein Upload.");
        stopAutoUploads();
        return false;
      }

      if (startAutoUploadsEvery5Min._busy) return false;
      startAutoUploadsEvery5Min._busy = true;
      try {
        console.log("upload");
        const tdbOk = await safeCall(autoUploadTDB);
        const gdbOk = await safeCall(autoUploadGDB);
        await safeCall(autoUploadB);
        await safeCall(autoUploadS);
        GM_setValue(LAST_AUTO_RUN_KEY, Date.now());
        // nächsten Termin setzen (Countdown nutzt diese Zeit)
        window.__STAEMMEDB_NEXT_TS = Date.now() + periodMs;
        console.log(`[staemmedb] upload result: TDB=${tdbOk} GDB=${gdbOk}`);
        return tdbOk && gdbOk;
      } finally {
        startAutoUploadsEvery5Min._busy = false;
      }
    };

    // Countdown-Print (sekündlich) optional starten
    startTimerPrint();

    if (remainMs > 0) {
      // Erst-Upload nach Restzeit
      window.__STAEMMEDB_AUTO_TIMEOUT = setTimeout(async () => {
        window.__STAEMMEDB_AUTO_TIMEOUT = null;
        await run();
        window.__STAEMMEDB_AUTO_TIMER = setInterval(run, periodMs);
      }, remainMs);
    } else {
      // sofort und dann strikt alle N Minuten
      run();
      window.__STAEMMEDB_AUTO_TIMER = setInterval(run, periodMs);
    }
    return true;
  }

  function stopAutoUploads() {
    if (window.__STAEMMEDB_AUTO_TIMER) {
      clearInterval(window.__STAEMMEDB_AUTO_TIMER);
      window.__STAEMMEDB_AUTO_TIMER = null;
    }
    if (window.__STAEMMEDB_AUTO_TIMEOUT) {
      clearTimeout(window.__STAEMMEDB_AUTO_TIMEOUT);
      window.__STAEMMEDB_AUTO_TIMEOUT = null;
    }
    stopTimerPrint();
  }

  async function safeCall(fn) {
    try {
      const r = fn ? fn() : undefined;
      if (r instanceof Promise) {
        await r;
        return true;
      }
      return r === undefined ? true : !!r;
    } catch {
      return false;
    }
  }

  const TAB_ID = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const LEASE_KEY = "__STAEMMEDB_AUTO_LEASE";
  const LEASE_MS = 2 * 60 * 1000; // Lease-Gültigkeit
  const RENEW_MS = 20 * 1000; // Erneuerungsfrequenz

  let __leaseListenerId = null;
  let __leaseRenewTimer = null;
  let __leaseWatchTimer = null;

  function readLease() {
    try {
      return GM_getValue(LEASE_KEY, null);
    } catch {
      return null;
    }
  }
  function writeLease(obj) {
    try {
      GM_setValue(LEASE_KEY, obj);
    } catch {}
  }
  function leaseExpired(lease) {
    return !lease || !lease.expiresAt || lease.expiresAt <= Date.now();
  }
  function iAmLeader() {
    const l = readLease();
    return !!l && l.tabId === TAB_ID && !leaseExpired(l);
  }
  function acquireLeaseIfFree() {
    const l = readLease();
    if (!l || leaseExpired(l)) {
      writeLease({ tabId: TAB_ID, expiresAt: Date.now() + LEASE_MS });
    }
  }
  function renewLeaseIfLeader() {
    if (iAmLeader()) {
      writeLease({ tabId: TAB_ID, expiresAt: Date.now() + LEASE_MS });
    }
  }

  function onLeaderGained() {
    startAutoUploadsEvery5Min();

    if (!__leaseRenewTimer) {
      __leaseRenewTimer = setInterval(renewLeaseIfLeader, RENEW_MS);
    }
  }
  function onLeaderLost() {
    stopAutoUploads();
    if (__leaseRenewTimer) {
      clearInterval(__leaseRenewTimer);
      __leaseRenewTimer = null;
    }
  }

  function startLeaderElection() {
    stopLeaderElection(); // sauber starten
    acquireLeaseIfFree(); // versuchen, Leader zu werden

    // Änderungen aus anderen Tabs beobachten
    if (typeof GM_addValueChangeListener === "function") {
      __leaseListenerId = GM_addValueChangeListener(
        LEASE_KEY,
        (name, oldV, newV, remote) => {
          if (!remote) return; // eigener write
          const wasMe = oldV && oldV.tabId === TAB_ID;
          const isMe = newV && newV.tabId === TAB_ID && !leaseExpired(newV);
          if (!wasMe && isMe) onLeaderGained();
          else if (wasMe && !isMe) onLeaderLost();
        },
      );
    }

    // Fallback-Watcher: übernimmt, wenn Lease ausläuft (z.B. Leader-Tab geschlossen)
    __leaseWatchTimer = setInterval(() => {
      const l = readLease();
      if (leaseExpired(l)) {
        acquireLeaseIfFree();
        if (iAmLeader()) onLeaderGained();
      }
    }, 5000);

    // Anfangsrolle bestimmen
    if (iAmLeader()) onLeaderGained();
    else onLeaderLost();

    // Lease beim Schließen freigeben (damit andere schneller übernehmen)
    window.addEventListener("beforeunload", () => {
      if (iAmLeader()) writeLease({ tabId: null, expiresAt: 0 });
    });
  }

  function stopLeaderElection() {
    if (__leaseListenerId != null) {
      if (typeof GM_removeValueChangeListener === "function") {
        GM_removeValueChangeListener(__leaseListenerId);
      }
      __leaseListenerId = null;
    }
    if (__leaseWatchTimer) {
      clearInterval(__leaseWatchTimer);
      __leaseWatchTimer = null;
    }
    if (__leaseRenewTimer) {
      clearInterval(__leaseRenewTimer);
      __leaseRenewTimer = null;
    }
    stopAutoUploads();
  }

  // Beim Laden einmalig die nächste Uploadzeit in die Konsole schreiben
  async function printNextUploadOnce() {
    // Ohne gültigen Token keine Auto-Uploads → kurze Info
    const valid = await hasValidToken();
    if (!valid) {
      log("Nächster Upload: – (kein Staemmedb API-Key gespeichert)");
      return;
    }

    // Intervall bestimmen (Override respektieren)
    const override = Number(window.__STAEMMEDB_UPLOAD_INTERVAL_MS);
    const periodMs =
      Number.isFinite(override) && override > 0
        ? override
        : AUTO_UPLOAD_MIN * 60 * 1000;

    // Letzten kombinierten Upload-Zeitpunkt ermitteln (Fallbacks wie im Scheduler)
    const lastCombined = GM_getValue(LAST_AUTO_RUN_KEY, 0);
    const lastTdb = GM_getValue(LAST_UPLOAD_TROOPS_KEY, 0);
    const lastGdb = GM_getValue(LAST_UPLOAD_BUILDINGS_KEY, 0);
    const lastTs = Math.max(lastCombined || 0, lastTdb || 0, lastGdb || 0);

    const now = Date.now();
    const nextAt = (lastTs ? lastTs : now) + periodMs;
    const remainMs = Math.max(0, nextAt - now);

    // Zeitformat DE (HH:MM:SS Uhr)
    const dt = new Date(nextAt);
    const timeStr = dt.toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

    // Rest in m:ss min
    const mm = Math.floor(remainMs / 60000);
    const ss = Math.floor((remainMs % 60000) / 1000)
      .toString()
      .padStart(2, "0");

    log(`Nächster Upload: ${timeStr} Uhr - in ${mm}:${ss} min`);
  }

  (function exposeStaemmedb() {
    // staemmedb.resetReportIdList();
    // staemmedb.loadReportIdList().length

    // Scheduler starten (respektiert Intervall):
    // staemmedb.startAutoUploadsEvery5Min();

    // Scheduler stoppen:
    // staemmedb.stopAutoUploads();

    // Einmal JETZT alles ausführen (ohne warten):
    // staemmedb.runAutoOnce();

    // Nur B jetzt ausführen:
    // staemmedb.autoUploadB();

    // Scheduler „neu anstoßen“:
    // staemmedb.restartAuto();

    const root = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    root.staemmedb = root.staemmedb || {};

    const api = {
      // Timer / Leader
      startAutoUploadsEvery5Min,
      stopAutoUploads,
      startLeaderElection,
      stopLeaderElection,

      // Einzelläufe
      autoUploadTDB,
      autoUploadGDB,
      autoUploadB,

      // Sofortlauf
      runAutoOnce: async () => {
        const tdb = await safeCall(autoUploadTDB);
        const gdb = await safeCall(autoUploadGDB);
        const b = await safeCall(autoUploadB);
        const s = await safeCall(autoUploadS);
        log(`[manual] run once: TDB=${tdb} GDB=${gdb} B=${b}`);
        return { tdb, gdb, b, s };
      },

      // Neustart Scheduler
      restartAuto: () => {
        stopAutoUploads();
        startAutoUploadsEvery5Min();
      },

      // ID-Liste (statt Hash)
      resetReportIdList,
      loadReportIdList: loadIdList,
      saveReportIdList: saveIdList,
      hasReportId: hasId,
    };

    // Zusammenführen (nichts überschreiben, falls schon vorhanden)
    Object.assign(root.staemmedb, api);

    // Kompatibilitäts-Aliase für alte Namen
    root.staemmedb.resetReportHashList = api.resetReportIdList;
    root.staemmedb.loadReportHashList = api.loadReportIdList;
    root.staemmedb.saveReportHashList = api.saveReportIdList;
    root.staemmedb.hasReportHash = api.hasReportId;

    if (typeof GM_registerMenuCommand === "function") {
      GM_registerMenuCommand("Staemmedb: ID-Liste zurücksetzen", () =>
        api.resetReportIdList(false),
      );
    }
  })();

  // === Anzeige: Upload-Icon in Spalte "Entfernung" (incomings) ===
  function formatTsShort(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return "";
    try {
      return new Date(ts).toLocaleString("de-DE");
    } catch {
      return String(ts);
    }
  }

  function extractAttackIdFromRow(tr) {
    const det = tr.querySelector(".command_hover_details[data-command-id]");
    if (det && det.getAttribute("data-command-id"))
      return det.getAttribute("data-command-id").trim();
    const cb = tr.querySelector('input[type="checkbox"][name^="id_"]');
    if (cb && cb.name) {
      const m = cb.name.match(/^id_(\d+)/);
      if (m && m[1]) return m[1];
    }
    return null;
  }

  function findIncomingsTableInDoc(doc) {
    return (
      doc.querySelector("#incomings_table") ||
      doc.querySelector("#incomings_form table")
    );
  }

  function findArrivalColIndex(table) {
    try {
      const headRow =
        table.tHead && table.tHead.rows && table.tHead.rows.length
          ? table.tHead.rows[table.tHead.rows.length - 1]
          : table.querySelector("tr");
      if (!headRow) return -1;
      const ths = Array.from(headRow.cells || []);
      for (let i = 0; i < ths.length; i++) {
        const t = (ths[i].textContent || "").replace(/\u00A0/g, " ").trim();
        if (/^Entfernung$/i.test(t)) return i;
      }
    } catch {}
    return -1;
  }

  function removeLastUploadColumnIfPresent(table) {
    try {
      const headRow =
        table.tHead && table.tHead.rows && table.tHead.rows.length
          ? table.tHead.rows[table.tHead.rows.length - 1]
          : null;
      if (!headRow) return;
      const ths = Array.from(headRow.cells || []);
      const idx = ths.findIndex((th) =>
        /^Letzter\s+Upload$/i.test((th.textContent || "").trim()),
      );
      if (idx === -1) return;

      headRow.deleteCell(idx);

      const body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
      Array.from(body.rows || []).forEach((tr) => {
        if (tr.cells && tr.cells.length > idx) tr.deleteCell(idx);
      });
    } catch {}
  }

  function injectIncomingsUploadStylesOnce(doc) {
    try {
      if (doc.getElementById("staemmedb-incomings-upload-style")) return;
      const style = doc.createElement("style");
      style.id = "staemmedb-incomings-upload-style";
      style.textContent = `
        td.staemmedb-arrival-cell {
          position: relative;
          text-align: right !important;
          white-space: nowrap;
          /* reserved space for the icon (keeps values aligned) */
          padding-right: 16px !important;
        }
        td.staemmedb-arrival-cell .staemmedb-upload-icon-wrap {
          position: absolute;
          right: 2px;
          top: 50%;
          transform: translateY(-50%);
          width: 12px;
          height: 12px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: default;
        }
        td.staemmedb-arrival-cell .staemmedb-upload-icon-wrap svg {
          width: 12px;
          height: 12px;
          fill: ${COLOR_GREEN};
          display: block;
        }
      `;
      doc.head.appendChild(style);
    } catch {}
  }

  // Material Icon: file_upload (wie in der Referenzdatei)
  function _ensureUploadIconWrap(rootDoc, cell) {
    let iconWrap = cell.querySelector("span.staemmedb-upload-icon-wrap");
    if (iconWrap) return iconWrap;

    iconWrap = rootDoc.createElement("span");
    iconWrap.className = "staemmedb-upload-icon-wrap";

    // SVG per DOM erzeugen (vermeidet Layout/Inline-SVG Quirks)
    const ns = "http://www.w3.org/2000/svg";
    const svg = rootDoc.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "12");
    svg.setAttribute("height", "12");
    Object.assign(svg.style, { fill: COLOR_GREEN, display: "block" });
    const path = rootDoc.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      "M5 20h14v-2H5v2zm7-18L5.33 9h3.84v6h5.66V9h3.84L12 2z",
    );
    svg.appendChild(path);
    iconWrap.appendChild(svg);

    cell.appendChild(iconWrap);
    return iconWrap;
  }

  function ensureIncomingsArrivalDecor(rootDoc = document) {
    try {
      const table = findIncomingsTableInDoc(rootDoc);
      if (!table) return;

      removeLastUploadColumnIfPresent(table);
      injectIncomingsUploadStylesOnce(rootDoc);

      const colIdx = findArrivalColIndex(table);
      if (colIdx < 0) return;

      const cache = loadIncomingsCache();
      const body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
      const rows = Array.from(body.rows || []);

      for (const tr of rows) {
        const isAttack =
          !!tr.querySelector(
            '.command_hover_details[data-command-type="attack"]',
          ) || !!tr.querySelector('img[src*="attack"]');
        if (!isAttack) continue;

        const td =
          tr.cells && tr.cells.length > colIdx ? tr.cells[colIdx] : null;
        if (!td) continue;
        td.classList.add("staemmedb-arrival-cell");

        // WICHTIG: inline setzen, damit es nicht von Spiel-CSS überstimmt wird
        // (sonst kann das Icon "über" dem Timer landen).
        td.style.textAlign = "right";
        td.style.whiteSpace = "nowrap";
        td.style.position = "relative";
        td.style.paddingRight = "16px";

        const id = extractAttackIdFromRow(tr);
        const entry = id ? cache[id] : null;
        const uploadedAt =
          entry && typeof entry === "object"
            ? Number(entry.uploadedAt || 0)
            : 0;

        let iconWrap = td.querySelector("span.staemmedb-upload-icon-wrap");
        if (uploadedAt > 0) {
          if (!iconWrap) iconWrap = _ensureUploadIconWrap(rootDoc, td);
          iconWrap.title = "Hochgeladen: " + formatTsShort(uploadedAt);
        } else {
          if (iconWrap) iconWrap.remove();
        }
      }
    } catch (e) {
      if (typeof errorLog === "function")
        errorLog("[S] ensureIncomingsArrivalDecor", e);
    }
  }

  (function initIncomingsArrivalDecorOnPageLoad() {
    try {
      const start = () => {
        if (typeof isOnIncoming === "function" && isOnIncoming()) {
          ensureIncomingsArrivalDecor(document);
        }
      };
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start, { once: true });
      } else {
        start();
      }
    } catch {}
  })();

  try {
    init();
  } catch (e) {
    errorLog("startup failed", e);
  }
})();
