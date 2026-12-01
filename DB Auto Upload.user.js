// ==UserScript==
// @name         DB Auto Upload
// @namespace    http://tampermonkey.net/
// @version      1.2.2
// @description  Hintergrund-Auto-Upload für staemmedb.de mit 15 min-Limit.
// @author       Laslo
// @match        *://*.die-staemme.de/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      staemmedb.de
// @connect      *.die-staemme.de
// ==/UserScript==

(function () {
    "use strict";

    // ====== Debugoptions ======
    if (typeof window.__STAEMMEDB_DEBUG === "undefined")
        window.__STAEMMEDB_DEBUG = false;
    if (typeof window.__STAEMMEDB_TIMER_DEBUG === "undefined")
        window.__STAEMMEDB_TIMER_DEBUG = false; // sekündliches Print an/aus
    if (typeof window.__STAEMMEDB_DEBUG_PANEL === "undefined")
        window.__STAEMMEDB_DEBUG_PANEL = false;

    // ====== Config / Keys ======
    var hostNs = location.hostname.replace(/\./g, "_");

    var TOKEN_KEY = "staemmedb.token." + hostNs;
    var VALID_KEY = "staemmedb.valid." + hostNs;
    var LAST_UPLOAD_TROOPS_KEY = "staemmedb.troops.lastUpload." + hostNs;
    var LAST_UPLOAD_BUILDINGS_KEY = "staemmedb.buildings.lastUpload." + hostNs;
    var TDB_OK_KEY = "staemmedb.troops.lastOk." + hostNs;
    var GDB_OK_KEY = "staemmedb.buildings.lastOk." + hostNs;
    var B_OK_KEY = "staemmedb.b.lastOk." + hostNs;
    var S_OK_KEY = "staemmedb.s.lastOk." + hostNs;
    // Gemeinsamer "letzter Auto-Run" (fallback: nutzt TDB/GDB-Timestamps, falls neu)
    var LAST_AUTO_RUN_KEY = "staemmedb.auto.lastRun." + hostNs;
    // --- Village-Coords Storage ---
    var VILLAGE_COORDS_KEY = "staemmedb.villages.coords." + hostNs;

    // OLD
    //var API_VALIDATE_URL = "https://staemmedb.de/api.php?action=get_reports";
    //var API_UPLOAD_URL = "https://staemmedb.de/api?action=submit_input";

    var API_VALIDATE_URL = "https://staemmedb.de/api/v1/tribalwars/settings";
    var API_UPLOAD_URL = "https://staemmedb.de/api/v1/input";
    var STANDALONE_SETTING_PREFIX = "staemmedb.settings." + hostNs + ".";

    // === Dedup-Setup (Hashes speichern) ====================================// ===== Incomings-Cache (S) – GLOBAL pro Welt =======================
    const INCOMINGS_CACHE_KEY = "staemmedb.incomings.cache." + hostNs;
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

    const BTN_STYLE = {
        height: "26px",
        position: "relative",
        margin: "0 4px",
        padding: "2px 8px",
        border: "1px solid rgba(0,0,0,0.25)",
        borderRadius: "4px",
        cursor: "pointer",
    };

    function styleBtn(el, extra = {}) {
        Object.assign(el.style, BTN_STYLE, extra);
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

        // Optionales, sicheres Debug (nur wenn Flag)
        if (window.__STAEMMEDB_DEBUG) {
            const isGdb =
                  /action=submit_input/.test(url) &&
                  ((bodyObj && String(bodyObj.type).toLowerCase() === "buildings") ||
                   /(^|&)type=buildings(&|$)/i.test(body));
            if (isGdb) {
                console.log("[staemmedb][GDB][POST] url:", url);
                console.log("[staemmedb][GDB][POST] headers:", DEFAULT_HEADERS);
                console.log("[staemmedb][GDB][POST] body (raw):", body);

                const parsed = Object.fromEntries(new URLSearchParams(body).entries());
                console.log("[staemmedb][GDB][POST] parsed:", parsed);
                console.log(
                    "[staemmedb][GDB][POST] data (TSV):\n" + (parsed.data || "")
                );
            }
        }

        return gmRequest({ method: "POST", url, data: body });
    }

    function gmGet(url) {
        return gmRequest({ method: "GET", url, headers: {} });
    }

    // ====== Token helpers ======
    function getToken() {
        return Promise.resolve(GM_getValue(TOKEN_KEY, null));
    }

    function setToken(v) {
        GM_setValue(TOKEN_KEY, v);
        return Promise.resolve();
    }

    function deleteToken() {
        GM_deleteValue(TOKEN_KEY);
        GM_deleteValue(VALID_KEY);
        return Promise.resolve();
    }

    function hasValidToken() {
        return Promise.resolve(
            !!(GM_getValue(TOKEN_KEY, null) && GM_getValue(VALID_KEY, false))
        );
    }
    // ====== Validation helpers ======

    function setValidated(v) {
        GM_setValue(VALID_KEY, !!v);
        return Promise.resolve();
    }
    async function validateTokenOnce(token) {
        return gmPost(API_VALIDATE_URL, { api_token: token, limit: 1 })
            .then(function (res) {
            console.log(res);
            if (res.status === 200) {
                var json = {};
                try {
                    json = JSON.parse(res.responseText || "{}");
                } catch (e) {}
                return { ok: !!json.success, info: json };
            }
            return { ok: false, info: "HTTP " + res.status };
        })
            .catch(function (err) {
            errorLog("validateTokenOnce failed", err);
            return {
                ok: false,
                info: err && err.message ? err.message : String(err),
            };
        });
    }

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
                new Set((list || []).map((s) => String(s).trim()).filter(Boolean))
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
                'td.menu-item a[href*="screen=settings"]'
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

    function loadIncomingsCache() {
        // Neuer Speicher: plain map { [attackId]: timestamp }
        try {
            const raw = GM_getValue(INCOMINGS_CACHE_KEY, "{}");
            const parsed = JSON.parse(raw || "{}") || {};
            // Falls bereits im neuen Format: einfach zurück
            if (parsed && typeof parsed === "object" && !("entries" in parsed)) {
                return parsed; // map
            }
            // Migration aus altem Format { entries, lastRenameAt }
            if (parsed && typeof parsed === "object" && parsed.entries) {
                return parsed.entries || {};
            }
        } catch {}

        // Wenn noch nichts im neuen Key liegt: alte Dorf-Keys einmalig zusammenführen
        try {
            if (
                typeof GM_listValues === "function" &&
                typeof GM_getValue === "function"
            ) {
                const oldPrefix = "staemmedb.incomings.cache." + hostNs + ".";
                const merged = {};
                for (const k of GM_listValues() || []) {
                    if (!k.startsWith(oldPrefix)) continue;
                    try {
                        const obj = JSON.parse(GM_getValue(k, "{}") || "{}") || {};
                        const ents = obj.entries || obj || {};
                        for (const id in ents) {
                            const val =
                                  typeof ents[id] === "number"
                            ? ents[id]
                            : Number(
                                ents[id]?.firstSeenAt || ents[id]?.uploadedAt || 0
                            ) || 0;
                            if (!val) continue;
                            merged[id] = Math.min(merged[id] ?? Infinity, val);
                        }
                    } catch {}
                }
                GM_setValue(INCOMINGS_CACHE_KEY, JSON.stringify(merged));
                // optional: alte Dorf-Keys aufräumen
                if (typeof GM_deleteValue === "function") {
                    for (const k of GM_listValues() || []) {
                        if (k.startsWith(oldPrefix)) GM_deleteValue(k);
                    }
                }
                return merged;
            }
        } catch (e) {
            errorLog && errorLog("[S] migrateIncomingsCache", e);
        }
        return {}; // leer
    }

    function saveIncomingsCache(map) {
        try {
            GM_setValue(INCOMINGS_CACHE_KEY, JSON.stringify(map || {}));
        } catch (e) {
            errorLog && errorLog("[S] saveIncomingsCache", e);
        }
        return map;
    }

    // Holt ausschließlich ANGRIFFS-IDs aus der Seite (robust via data-command-id; Fallback: Checkbox-Namen)
    function extractAttackCommandIdsFromDoc(doc) {
        const ids = new Set();

        // Primär: .command_hover_details mit data-command-type="attack" und data-command-id
        (
            doc.querySelectorAll(
                '.command_hover_details[data-command-type="attack"][data-command-id]'
            ) || []
        ).forEach((el) => {
            const id = String(el.getAttribute("data-command-id") || "").trim();
            if (id) ids.add(id);
        });

        // Fallback: Checkboxen id_123 in #incomings_form
        if (!ids.size) {
            const form = doc.querySelector("#incomings_form");
            if (form) {
                form
                    .querySelectorAll('input[type="checkbox"][name^="id_"]')
                    .forEach((cb) => {
                    const m = (cb.name || "").match(/^id_(\d+)/);
                    if (m && m[1]) ids.add(m[1]);
                });
            }
        }
        return Array.from(ids);
    }

    function syncAfterRenameFromDoc(doc) {
        try {
            const now = Date.now();
            const map = loadIncomingsCache(); // { id: ts }
            const visibleIds = new Set(extractAttackCommandIdsFromDoc(doc));

            // neu sehen → firstSeen setzen (nie überschreiben)
            for (const id of visibleIds) {
                if (!(id in map)) map[id] = now;
            }
            // nicht mehr sichtbar → löschen
            for (const id of Object.keys(map)) {
                if (!visibleIds.has(id)) delete map[id];
            }
            saveIncomingsCache(map);

            if (window.__STAEMMEDB_DEBUG) {
                const keys = Object.keys(map);
                log(
                    `[S] Incomings-Cache (global) – ${keys.length} Angriffe (Key: ${INCOMINGS_CACHE_KEY})`
        );
                const preview = keys
                .slice(0, 50)
                .map((id) => {
                    const ts = map[id];
                    const dt = ts ? new Date(ts).toLocaleString("de-DE") : "-";
                    return `${id}: ${dt}`;
                })
                .join(", ");
                if (preview) log(preview);
                if (keys.length > 50) log(`… +${keys.length - 50} weitere`);
            }
        } catch (e) {
            errorLog && errorLog("[S] syncAfterRenameFromDoc", e);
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
        qs.set("subtype", "all");
        qs.set("mode", "incomings");
        qs.set("group", "0");
        return base + "?" + qs.toString();
    }

    // Klickt "Alle auswählen" im selben Formular (falls vorhanden). Sonst no-op/Fallback.

    async function postSelectAll(doc, refererUrl) {
        // In der HTML nur clientseitig (Checkbox-Toggle); kein eigener Submit.
        // Wir wählen serverseitig, indem wir bei den nachfolgenden POSTs alle id_* setzen.
        log(
            "[S] select-all: (clientseitig) – IDs werden im nächsten POST erzwungen."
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
                                                          re.test((a.textContent || "").trim())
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
                'input[type="submit"], button[type="submit"], button'
            )
        );
        return c.find((el) =>
                      re.test(String(el.value || el.textContent || "").trim())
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
                    (o) => o.selected && add(sel.name, o.value)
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
                return { text: null, hasIncomings: null };
            }
            let doc = parseHTML(res.responseText || "");
            if (!doc) {
                log("[S] → Dokument konnte nicht geparst werden.");
                return { text: null, hasIncomings: null };
            }

            // 0) Früh prüfen
            if (!ensureHasIncomingsOrLog(doc)) {
                // "Keine eingehenden Angriffe"
                return { text: null, hasIncomings: false };
            }

            // 1) Alle auswählen (clientseitig; wir erzwingen IDs im POST)
            log("[S] Alle auswählen (1) …");
            doc = (await postSelectAll(doc, url)) || doc;

            // 2) Umbenennen
            log("[S] Umbenennen …");
            doc = (await postUmbenennen(doc, url)) || doc;

            syncAfterRenameFromDoc(doc);

            // 3) Nach Umbenennen erneut checken
            if (!ensureHasIncomingsOrLog(doc)) {
                return { text: null, hasIncomings: false };
            }

            // 4) Wieder alle auswählen
            log("[S] Alle auswählen (2) …");
            doc = (await postSelectAll(doc, url)) || doc;

            // 5) Unterstützung anfordern (Form an reqdef posten)
            log("[S] Unterstützung anfordern …");
            doc = (await postToReqdefViaIncomings(doc, url)) || doc;
            if (!doc) {
                log("[S] → Keine Antwort nach reqdef.");
                return { text: null, hasIncomings: null };
            }

            // 6) Text auslesen
            const ta = doc.querySelector("textarea#simple_message");
            if (!ta) {
                log("[S] → textarea#simple_message nicht gefunden.");
                return { text: null, hasIncomings: null };
            }

            const text = (ta.value ?? ta.textContent ?? "").trim();
            if (!text) {
                log("[S] → simple_message ist leer.");
                return { text: null, hasIncomings: true }; // Angriffe da, aber Text leer => Fehler
            }

            if (window.__STAEMMEDB_DEBUG) {
                log("----- S simple_message BEGIN -----");
                log(text);
                log("----- S simple_message END -----");
            }

            return { text, hasIncomings: true };
        } catch (e) {
            errorLog("[S] Fehler:", e);
            return { text: null, hasIncomings: null };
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

    function gdbTSVFromTable(table) {
        function cellText(el) {
            if (!el) return "";
            var img = el.querySelector && el.querySelector("img");
            var a = el.querySelector && el.querySelector("a");
            var t =
                (el.getAttribute && el.getAttribute("title")) ||
                (img && (img.getAttribute("data-title") || img.getAttribute("alt"))) ||
                (a ? a.textContent : "") ||
                el.textContent ||
                "";
            return String(t).replace(/\s+/g, " ").trim();
        }

        function onlyDigits(s) {
            s = (s || "").replace(/\D+/g, "");
            return s;
        }

        var body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
        var rows = [].slice.call(body.querySelectorAll("#villages > tr, tr"));
        var out = [];

        var thead =
            table.tHead && table.tHead.rows.length
        ? table.tHead.rows[table.tHead.rows.length - 1]
        : null;
        var headers = thead ? [].slice.call(thead.cells).map(cellText) : [];

        for (var r = 0; r < rows.length; r++) {
            var row = rows[r];
            var cells = [].slice.call(row.cells || []);
            if (!cells.length) continue;

            // Dorf in beliebiger Zelle finden (z. B. "0001 (560|578) K55")
            var village = null,
                idxVillage = -1;
            for (var ci = 0; ci < cells.length; ci++) {
                var txt = cellText(cells[ci]).replace(/\u00A0/g, " ");
                if (/\(\d{3}\|\d{3}\)\s*K?\d{2}/.test(txt)) {
                    village = txt;
                    idxVillage = ci;
                    break;
                }
            }
            if (!village) continue;

            // Punkte = Zelle rechts neben dem Dorf (laut HTML-Struktur)
            var points = cellText(cells[idxVillage + 1] || null);

            // Alle Gebäudelevel aus den Spalten mit td.upgrade_building einsammeln
            var bCells = [].slice.call(row.querySelectorAll("td.upgrade_building"));
            // (enthält u. a. b_main, b_barracks, b_stable, …; "Konstruktion" ist KEIN upgrade_building)
            var levels = bCells.map(function (td) {
                var v = onlyDigits(cellText(td));
                return v === "" ? "0" : v;
            });

            out.push([village, points].concat(levels).join("\t"));
        }

        console.log("[staemmedb][GDB] rows:", rows.length, "matched:", out.length);
        return out.join("\n");
    }

    function tdbUnitsTSVFromTable(table) {
        // holt die sichtbaren Zelltexte robust (Titel, Linktext, Alt-Text, Plaintext)
        function cellText(el) {
            var img = el.querySelector && el.querySelector("img[alt]");
            var a = el.querySelector && el.querySelector("a");
            var t =
                (el.getAttribute && el.getAttribute("title")) ||
                (img ? img.getAttribute("alt") : "") ||
                (a ? a.textContent : "") ||
                el.textContent ||
                "";
            return t.replace(/\s+/g, " ").trim();
        }

        const bodies =
              table.tBodies && table.tBodies.length ? [...table.tBodies] : [table];
        const out = [];

        for (const tb of bodies) {
            const rows = [...(tb.rows || [])];
            for (const row of rows) {
                const cells = [...row.querySelectorAll("th,td")];
                const vals = cells.map(cellText);
                if (vals.join("").trim().length < 2) continue;
                out.push(vals.join("\t"));
            }
        }
        return out.join("\n");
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
            doc.querySelectorAll("#content_value table, table.vis")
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
                JSON.stringify(diag, null, 2)
            );
        }
    }

    const S_UPLOAD_CFG = {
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
                    var bodyPreview =
                        "api_token=" +
                        maskToken(token) +
                        "&type=troops&data=" +
                        encodeURIComponent(data).slice(0, 5000);
                    showResponsePanel(
                        "TDB Auto-Upload – POST-Body (gekürzt, Token maskiert)",
                        bodyPreview
                    );

                    try {
                        var pageUrl = buildUnitsUrl();
                        var res = await gmGet(pageUrl);
                        var html = res.responseText || "";
                        showResponsePanel(
                            "TDB Auto-Upload – HTML (#units_table, gekürzt)",
                            html.slice(0, 20000)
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

    async function upload(config, token, data) {
        try {
            var res = await gmPost(API_UPLOAD_URL, {
                api_token: token,
                type: config.type,
                data: data,
            });
            log(`[auto] ${config.label} Upload Antwort`, res.status);
            if (res.status === 200) {
                var json = {};
                try {
                    json = JSON.parse(res.responseText || "{}");
                } catch (e) {}
                if (json.success) {
                    GM_setValue(config.lastUploadKey, Date.now());
                    await config.setStatus(true);
                    popup(`${config.label}: Auto-Upload OK`);
                    return true;
                }
                await config.setStatus(false);
                popup(
                    `${config.label}: Auto-Upload Fehler ${
            json.error || json.message || "?"
                    }`,
                    false
                );
                return false;
            }
            await config.setStatus(false);
            popup(`${config.label}: HTTP ${res.status}`, false);
            return false;
        } catch (err) {
            errorLog(config.errorContext || "autoUpload", err);
            await config.setStatus(false);
            return false;
        }
    }

    async function autoUpload(config) {
        const valid = await hasValidToken();
        if (!valid) return false;

        const token = await getToken();
        if (!token) {
            await config.setStatus(false);
            return false;
        }

        let data;
        try {
            data = await config.fetchData();
        } catch (err) {
            errorLog(`${config.errorContext || "autoUpload"}.fetch`, err);
            await config.setStatus(false);
            return false;
        }
        if (!data) {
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
        try {
            const valid = await hasValidToken?.();
            if (!valid) {
                await setBStatus?.(false);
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
    }

    async function autoUploadS() {
        try {
            const { text, hasIncomings } = await runSFlow();

            if (hasIncomings === false) {
                // Keine Incomings => GRÜN, kein Upload nötig
                await setSStatus(true);
                if (window.__STAEMMEDB_DEBUG)
                    log("[auto][S] keine Incomings → OK (grün), kein Upload");
                return true;
            }

            if (!text) {
                // Fehler/unklar/leer -> ROT, kein Upload
                await setSStatus(false);
                if (window.__STAEMMEDB_DEBUG) log("[auto][S] kein Text/Fehler → rot");
                return false;
            }

            // Hier gibt es Incomings + Text -> Upload
            if (!(await hasValidToken())) {
                await setSStatus(false);
                log("[auto][S] kein gültiger Token → rot");
                return false;
            }
            const token = await getToken();
            const ok = await upload(S_UPLOAD_CFG, token, text); // setzt grün NUR bei Erfolg
            return ok;
        } catch (e) {
            errorLog("[auto][S]", e);
            await setSStatus(false);
            return false;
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
                            false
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
                    false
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
            form.querySelectorAll('input[type="checkbox"][name^="id_"]')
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
            function apiPost(url, obj) {
                const sp = new URLSearchParams();
                for (const [k, v] of Object.entries(obj || {}))
                    sp.append(k, v == null ? "" : String(v));
                return httpPost(url, sp.toString());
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
                            (o) => o.selected && p.append(el.name, o.value)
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
                    ""
                );
                if (n1) return n1;
                try {
                    const gd =
                          window.TribalWars &&
                          typeof window.TribalWars.getGameData === "function"
                    ? window.TribalWars.getGameData()
                    : null;
                    const n2 = norm(
                        gd && gd.player && gd.player.name ? gd.player.name : ""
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
                log("→ Kein Spielername gefunden.");
                return;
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
                if (pendingSet.has(id)) return; // in diesem Lauf bereits markiert

                pendingSet.add(id);
                selectedIds.push(id);
            });

            if (!selectedIds.length) {
                if (typeof setBStatus === "function") setBStatus(true);
                +log("[auto][B] keine neuen Reports – ok=true");
                return;
            }

            log(
                `→ Ausgewählt (neu): ${selectedIds.length} | Gespeicherte IDs: ${savedIds.length}`
      );

            // 4) CSRF / process_reports
            log("Schritt 4/8: CSRF-Token & process_reports …");
            const processForm = listDoc.querySelector(
                'form[action*="mode=process_reports"], form[action*="process_reports"]'
            );
            if (!processForm) {
                log("→ process_reports-Form nicht gefunden.");
                return;
            }
            const action = processForm.getAttribute("action") || "";
            const postUrl = action.startsWith("http")
            ? action
            : location.origin + action;
            let h =
                (processForm.querySelector('input[name="h"]') || {}).value ||
                extractCsrfFallback();
            if (!h) {
                log("→ CSRF-Token fehlt.");
                return;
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
                'form[action*="publish_and_forward"], form[action*="forward"], form'
            );
            if (!pubForm) {
                log("→ Weiterleitungs-Form nach Veröffentlichen nicht gefunden.");
                return;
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
                'input[name="real_forward"]'
            );
            p2.set(
                "real_forward",
                realForwardBtn ? realForwardBtn.value || "Weiterleiten" : "Weiterleiten"
            );
            const forwardHtml = await httpPost(pubUrl, p2.toString(), base);
            const forwardDoc = parseHTML(forwardHtml);
            const textarea = forwardDoc.querySelector("#message");
            if (!textarea) {
                log("→ Textarea #message nicht gefunden.");
                return;
            }
            const text = (
                textarea.value != null ? textarea.value : textarea.textContent || ""
            ).trim();
            if (!text) {
                log("→ #message ist leer.");
                return;
            }

            // 7) Upload
            log("Schritt 7/8: Upload vorbereiten …");
            const valid = await hasValidToken?.();
            if (!valid) {
                log("→ Kein gültiger API-Token hinterlegt.");
                return;
            }
            const token = await getToken?.();
            if (!token) {
                log("→ API-Token fehlt.");
                return;
            }
            const API_URL =
                  (typeof API_UPLOAD_URL === "string" && API_UPLOAD_URL) ||
                  "https://staemmedb.de/api/v1/input";

            log("→ Upload-Vorschau: " + text.length + " Zeichen");
            log("----- UPLOAD PAYLOAD BEGIN -----");
            log(text);
            log("----- UPLOAD PAYLOAD END -----");

            const respText = await apiPost(API_URL, {
                api_token: token,
                type: "report",
                data: text,
            });

            let json = null;
            try {
                json = JSON.parse(respText || "{}");
            } catch {
                log("B FEHLER:");
                log(json);
            }
            const ok = !!(json && json.success);
            log(
                ok
                ? "Upload OK: " + (json.message || "Erfolgreich.")
                : "Upload FEHLER: " +
                ((json && (json.error || json.message)) || "Unbekannter Fehler")
            );
            if (typeof setBStatus === "function") setBStatus(ok);

            if (ok) {
                log("Schritt 8/8: ID-Liste aktualisieren …");
                let list = loadIdList();
                for (const id of selectedIds) {
                    if (!hasId(list, id)) list.push(id);
                }
                list = saveIdList(list);
                log("→ Gespeicherte IDs: " + list.length);
            }
        } catch (err) {
            log(
                "Fehler (publish+forward upload + dedup): " +
                (err && err.message ? err.message : String(err))
            );
            if (typeof setBStatus === "function") setBStatus(false);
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
    function updateTopButton(a) {
        var token = GM_getValue(TOKEN_KEY, null),
            valid = GM_getValue(VALID_KEY, false);
        a.style.background = token ? (valid ? COLOR_GREEN : "#f39c12") : "#7a2f0c";
        return Promise.resolve(!!valid);
    }

    function onTopButtonClick(btn) {
        var token = GM_getValue(TOKEN_KEY, null);
        var valid = GM_getValue(VALID_KEY, false);

        if (token && valid) {
            if (confirm("Token löschen?")) {
                deleteToken().then(function () {
                    updateTopButton(btn);
                    removeButtons();
                    alert("Token gelöscht.");
                });
            }
            return;
        }

        var t = prompt("API-Token:", token || "");
        if (!t) return;
        t = t.trim();

        validateTokenOnce(t).then(function (res) {
            setToken(t).then(function () {
                setValidated(res.ok).then(function () {
                    updateTopButton(btn).then(function () {
                        console.log(res);
                        if (res.ok) {
                            ensureAllButtonsInserted();
                            startLeaderElection();

                            // Sofort einmal hochladen (ohne 5 Minuten zu warten)
                            var immediate =
                                typeof runAutoOnce === "function"
                            ? runAutoOnce()
                            : Promise.all([
                                typeof autoUploadTDB === "function"
                                ? autoUploadTDB()
                                : Promise.resolve(true),
                                typeof autoUploadGDB === "function"
                                ? autoUploadGDB()
                                : Promise.resolve(true),
                                typeof autoUploadB === "function"
                                ? autoUploadB()
                                : Promise.resolve(true),
                                typeof autoUploadS === "function"
                                ? autoUploadS()
                                : Promise.resolve(true),
                            ]);

                            immediate.finally(function () {
                                alert("Token gespeichert");
                            });
                        } else {
                            removeButtons();
                            alert("Token ungültig");
                        }
                    });
                });
            });
        });
    }

    class StaemmeButton {
        static DEFAULTS = {
            db: {
                id: "staemmedb-token-topbtn",
                element: {
                    tagName: "a",
                    textContent: "DB",
                    title: "Staemmedb Token",
                    className: "header_link",
                    attributes: { href: "#" },
                    style: {
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        position: "relative",
                        top: "0px",
                        margin: "0 6px",
                        padding: "0px 8px",
                        borderRadius: "4px",
                        background: "#7a2f0c",
                        color: "#000",
                        fontWeight: "bold",
                        fontSize: "14px",
                        textDecoration: "none",
                    },
                    onClick(event) {
                        event.preventDefault();
                        onTopButtonClick(this);
                    },
                },
            },
            gdb: {
                id: "staemmedb-gdb-btn",
                element: {
                    tagName: "button",
                    textContent: "G",
                    attributes: { type: "button" },
                    setup(el) {
                        styleBtn(el);
                    },
                    onClick() {
                        if (isOnBuildings()) {
                            return;
                        }
                        location.href = buildBuildingsUrl(); // buildReportUrl
                    },
                },
            },
            tdb: {
                id: "staemmedb-tdb-btn",
                element: {
                    tagName: "button",
                    textContent: "T",
                    attributes: { type: "button" },
                    setup(el) {
                        styleBtn(el);
                    },
                    onClick() {
                        if (isOnUnitsCompleteAll()) {
                            return;
                        }
                        location.href = buildUnitsUrl();
                    },
                },
            },
            b: {
                id: "staemmedb-b-btn",
                element: {
                    tagName: "button",
                    textContent: "B",
                    attributes: { type: "button" },
                    setup(el) {
                        styleBtn(el);
                    },
                    onClick() {
                        if (isOnReport()) {
                            return;
                        }
                        location.href = buildReportUrl();
                    },
                },
            },
            s: {
                id: "staemmedb-s-btn",
                element: {
                    tagName: "button",
                    textContent: "S",
                    attributes: { type: "button" },
                    setup(el) {
                        styleBtn(el);
                    },
                    onClick() {
                        if (isOnIncoming()) {
                            return;
                        }
                        location.href = buildIncomingsUrl();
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
                                    this.elementConfig.onClick.call(el, event, this)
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
        btn.style.background = lastOk ? COLOR_GREEN : COLOR_RED;
        btn.style.color = lastOk ? "#000" : "#fff";
        btn.title = "Truppen";
        return !!lastOk;
    }

    async function updateGdbButtonVisual() {
        var btn = StaemmeButton.getElement("gdb");
        if (!btn) return;
        var lastOk = GM_getValue(GDB_OK_KEY, false);
        btn.style.background = lastOk ? COLOR_GREEN : COLOR_RED;
        btn.style.color = lastOk ? "#000" : "#fff";
        btn.title = "Gebäude";
        return !!lastOk;
    }

    async function updateBButtonVisual() {
        var btn = StaemmeButton.getElement("b");
        if (!btn) return;
        var lastOk = GM_getValue(B_OK_KEY, false);
        btn.style.background = lastOk ? COLOR_GREEN : COLOR_RED;
        btn.style.color = lastOk ? "#000" : "#fff";
        btn.title = "Berichte";
        return !!lastOk;
    }

    async function updateSButtonVisual() {
        var btn = StaemmeButton.getElement("s");
        if (!btn) return;
        var lastOk = GM_getValue(S_OK_KEY, false);
        btn.style.background = lastOk ? COLOR_GREEN : COLOR_RED;
        btn.style.color = lastOk ? "#000" : "#fff";
        btn.title = "SOS";
        return !!lastOk;
    }

    function ensureButtonOrder() {
        var host = document.querySelector(HOST_CELL_SELECTOR);
        if (!host) return;
        for (const key of BUTTON_ORDER) {
            var btn = StaemmeButton.get(key);
            if (!btn || btn.hostSelector !== HOST_CELL_SELECTOR) continue;
            var el = btn.element;
            if (el) host.appendChild(el);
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
            log("Buttons ausgeblendet – kein gültiger Token");
        }
    }

    const HOST_CELL_SELECTOR = "#staemmedb-after-settings";
    const BUTTON_ORDER = ["gdb", "tdb", "b", "s"];

    const BUTTON_LIST = [
        new StaemmeButton({
            name: "DB",
            key: "db",
            hostSelector: "#menu_row > td.menu-side, #menu_row > td.menu_side",
            updateVisual: function (el) {
                return updateTopButton(el);
            },
            requiresValidToken: false,
        }),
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
        if (btn.hostSelector === HOST_CELL_SELECTOR) {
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
        // Top-DB-Button sicherstellen
        try {
            await printNextUploadOnce();
        } catch (e) {
            // still: keine harten Abbrüche
            log(
                "Nächster Upload: – (Fehler beim Berechnen)",
                e && e.message ? e.message : String(e)
            );
        }
        const valid = await hasValidToken();
        await ensureButtonInserted("db");
        if (valid) {
            ensureAfterSettingsHost();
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
                const topBtn = StaemmeButton.get("db");
                if (!topBtn || !topBtn.element) {
                    await ensureButtonInserted("db");
                }

                const ok = await hasValidToken();
                if (ok) {
                    await ensureAllButtonsInserted();
                    startLeaderElection();
                } else {
                    // Bei ungültigem Token stoppen & (optional) rot färben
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
            if (startAutoUploadsEvery5Min._busy) return false;
            startAutoUploadsEvery5Min._busy = true;
            try {
                console.log("upload");
                const tdbOk = await safeCall(autoUploadTDB);
                const gdbOk = await safeCall(autoUploadGDB);
                await autoUploadB();
                await autoUploadS();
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
        __leaseListenerId = GM_addValueChangeListener(
            LEASE_KEY,
            (name, oldV, newV, remote) => {
                if (!remote) return; // eigener write
                const wasMe = oldV && oldV.tabId === TAB_ID;
                const isMe = newV && newV.tabId === TAB_ID && !leaseExpired(newV);
                if (!wasMe && isMe) onLeaderGained();
                else if (wasMe && !isMe) onLeaderLost();
            }
        );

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
            GM_removeValueChangeListener?.(__leaseListenerId);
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
            log("Nächster Upload: – (kein gültiger Token)");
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
                                   api.resetReportIdList(false)
                                  );
        }
    })();

    // === Extra-Spalte "Letzter Upload" – nur beim Seitenaufruf, kein Observer ===
    function getTsForDisplay(entry) {
        if (entry == null) return 0;
        if (typeof entry === "number") return entry; // Legacy: firstSeenAt als Zahl
        if (typeof entry === "object") {
            const t = Number(entry.uploadedAt || entry.firstSeenAt || 0);
            return Number.isFinite(t) && t > 0 ? t : 0;
        }
        return 0;
    }

    function formatTs(ts) {
        if (!Number.isFinite(ts) || ts <= 0) return "X";
        try {
            return new Date(ts).toLocaleString("de-DE");
        } catch {
            return "X";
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

    // Fallback, falls loadIncomingsCache noch nicht existiert (nimmt leeren Cache)
    const __loadIncomingsCache =
          typeof loadIncomingsCache === "function"
    ? loadIncomingsCache
    : () => ({ entries: {}, lastRenameAt: 0 });

    function findIncomingsTableInDoc(doc) {
        return (
            doc.querySelector("#incomings_table") ||
            doc.querySelector("#incomings_form table")
        );
    }

    function loadIncomingsCacheForDisplay() {
        try {
            const map = loadIncomingsCache(); // { id: ts }
            return { entries: map };
        } catch {
            return { entries: {} };
        }
    }

    // Einmalige Initialisierung & Befüllung
    function addLastUploadColumnOnce(rootDoc = document) {
        try {
            const table = findIncomingsTableInDoc(rootDoc);
            if (!table) return;

            // Kopfzeile nur einmal erweitern (idempotent)
            if (table.dataset.staemmedbUploadCol !== "1") {
                table.dataset.staemmedbUploadCol = "1";
                const headRow =
                      table.tHead && table.tHead.rows && table.tHead.rows.length
                ? table.tHead.rows[table.tHead.rows.length - 1]
                : table.querySelector("tr");
                if (headRow) {
                    const th = rootDoc.createElement("th");
                    th.textContent = "Letzter Upload";
                    th.style.whiteSpace = "nowrap";
                    th.style.textAlign = "center";
                    headRow.appendChild(th);
                }
            }

            // Zeilen einmalig mit Zelle bestücken und Werte setzen
            const cache = loadIncomingsCacheForDisplay() || { entries: {} };
            const body = table.tBodies && table.tBodies[0] ? table.tBodies[0] : table;
            const rows = Array.from(body.rows);

            for (const tr of rows) {
                // Zielzelle idempotent anhängen
                let td = tr.querySelector('td[data-staemmedb-upload="1"]');
                if (!td) {
                    td = rootDoc.createElement("td");
                    td.dataset.staemmedbUpload = "1";
                    td.style.textAlign = "center";
                    td.style.fontSize = "11px";
                    tr.appendChild(td);
                }

                // Nur Angriffe befüllen; andere Zeilen leer lassen
                const isAttack =
                      !!tr.querySelector(
                          '.command_hover_details[data-command-type="attack"]'
                      ) || !!tr.querySelector('img[src*="attack"]');
                if (!isAttack) {
                    td.textContent = "";
                    td.removeAttribute("title");
                    continue;
                }

                const id = extractAttackIdFromRow(tr);
                const entry = id && cache.entries ? cache.entries[id] : null;
                const ts = getTsForDisplay(entry);
                const text = formatTs(ts);

                td.textContent = text; // zeigt Timestamp oder "X"
                td.style.opacity = text === "X" ? "0.7" : "1";
                td.title =
                    text === "X" ? "Noch nicht hochgeladen" : `Letzter Upload: ${text}`;
            }
        } catch (e) {
            if (typeof errorLog === "function")
                errorLog("[S] addLastUploadColumnOnce", e);
        }
    }

    // Page-Load Hook – nur auf „Eintreffend“ aktivieren
    (function initIncomingsUploadColumnOnPageLoad() {
        try {
            const start = () => {
                if (typeof isOnIncoming === "function" && isOnIncoming()) {
                    addLastUploadColumnOnce(document);
                }
            };
            if (document.readyState === "loading") {
                document.addEventListener("DOMContentLoaded", start, { once: true });
            } else {
                start();
            }
        } catch (e) {}
    })();

    try {
        init();
    } catch (e) {
        errorLog("startup failed", e);
    }
})();
