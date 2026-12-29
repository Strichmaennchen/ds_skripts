// ==UserScript==
// @name         Karte: DistanceCalculator
// @author       LegendaryB, Strichmaennchen
// @namespace    https://github.com/LegendaryB/tw-userscripts
// @version      1.0.2
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Karte_DistanceCalculator.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Karte_DistanceCalculator.user.js
// @include      https://de*.die-staemme.de/game.php*screen=map*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=die-staemme.de
// @grant        none
// ==/UserScript==

(() => {
    "use strict";

    // =========================
    // Notes
    // - This variant ALWAYS starts in the OFF state (active = false).
    // - The toggle state is NOT persisted. The user must enable it each page load.
    // - The toggle link is inserted after the <h2> inside #content_value, using
    //   polling + MutationObserver fallback so it works on pages that render later.
    // - Copy/paste this full block into your userscript manager.
    // =========================

    // -------------------------
    // UI messages (in-game)
    // -------------------------
    const UI = {
        info: (msg) => window.UI.InfoMessage(msg),
        success: (msg) => window.UI.SuccessMessage(msg),
        error: (msg) => window.UI.ErrorMessage(msg),
    };

    // -------------------------
    // Storage namespace helper (kept only for unitInfo caching)
    // -------------------------
    const NS = `tw-framework_${window.game_data.world}`;
    const storageKey = (k) => `${NS}_${k}`;
    const Storage = {
        getJSON: (k) => {
            const v = localStorage.getItem(storageKey(k));
            return v ? JSON.parse(v) : null;
        },
        setJSON: (k, v) => localStorage.setItem(storageKey(k), JSON.stringify(v)),
        // intentionally no get/set for toggle persistence
    };

    // -------------------------
    // Map references and state
    // -------------------------
    const TW = window.TWMap;
    const MH = TW.mapHandler;

    let active = false; // runtime state — always starts false
    const selection = [];

    // -------------------------
    // Helpers
    // -------------------------
    const byId = (id) => document.getElementById(id);
    const pad2 = (n) => (n < 10 ? `0${n}` : `${n}`);

    // -------------------------
    // Distance / unit info
    // -------------------------
    const euclidFields = (v1, v2) => {
        const a = v1.xy.toString();
        const b = v2.xy.toString();
        const x1 = Number(a.slice(0, 3));
        const y1 = Number(a.slice(3, 6));
        const x2 = Number(b.slice(0, 3));
        const y2 = Number(b.slice(3, 6));
        const dx = x1 - x2;
        const dy = y1 - y2;
        return Math.sqrt(dx * dx + dy * dy);
    };

    const loadUnitInfo = async () => {
        const cached = Storage.getJSON("unitInfo");
        if (cached) return cached;
        const url = `${new URL(window.location.origin)}/interface.php?func=get_unit_info`;
        const res = await fetch(url);
        const txt = await res.text();
        const doc = new DOMParser().parseFromString(txt, "text/xml");
        const config = doc.querySelector("config");
        const map = {};
        for (const node of config.children) {
            const name = node.localName;
            if (node.children.length) {
                map[name] = {};
                for (const child of node.children) {
                    map[name][child.localName] = Number(child.textContent);
                }
            } else {
                map[name] = Number(node.textContent);
            }
        }
        delete map.Militia;
        Storage.setJSON("unitInfo", map);
        return map;
    };

    // -------------------------
    // Selection indicators
    // -------------------------
    const renderIndicator = (village, villageEl) => {
        const id = `SelectionIndicator_${village.id}`;
        if (document.getElementById(id)) return;
        const html = `
      <div class="SelectionIndicator" id="${id}"
           style="outline:2px dashed gold;width:52px;height:37px;
                  position:absolute;z-index:50;left:${villageEl.style.left};top:${villageEl.style.top};">
      </div>`;
        villageEl.insertAdjacentHTML("afterend", html);
    };
    const removeIndicator = (village) => {
        const el = byId(`SelectionIndicator_${village.id}`);
        if (el) el.remove();
    };

    // -------------------------
    // Table rendering
    // -------------------------
    const ensureTable = () => {
        if (byId("VillageDistanceCalculatorTable")) return;
        byId("map_whole").insertAdjacentHTML(
            "afterend",
            `<table id="VillageDistanceCalculatorTable" class="vis"
              style="border-spacing:0;border-collapse:collapse;table-layout:fixed;" width="100%">
         <thead><tr id="VillageDistanceCalculatorHeaders"></tr></thead>
         <tbody><tr id="VillageDistanceCalculatorBody"></tr></tbody>
       </table>`
    );
    };
    const clearTable = () => {
        const el = byId("VillageDistanceCalculatorTable");
        if (el) el.remove();
    };
    const formatHHMMSS = (minutesFloat) => {
        const totalSeconds = Math.round(60 * minutesFloat);
        const ss = totalSeconds % 60;
        const totalMinutes = Math.floor(totalSeconds / 60);
        const mm = totalMinutes % 60;
        const totalHours = Math.floor(totalMinutes / 60);
        const hh = totalHours % 24;
        const days = Math.floor(totalHours / 24);
        const hoursAcc = hh + (days > 0 ? 24 * days : 0);
        return `${pad2(hoursAcc)}:${pad2(mm)}:${pad2(ss)}`;
    };
    const addHeader = (unit) => {
        byId("VillageDistanceCalculatorHeaders").insertAdjacentHTML(
            "beforeend",
            `<th style="text-align:center;">
         <a href="#" class="unit_link">
           <img src="https://dsde.innogamescdn.com/asset/f6f54c14/graphic/unit/unit_${unit.toLowerCase()}.png"/>
         </a>
       </th>`
    );
    };
    const addCell = (unit, text) => {
        byId("VillageDistanceCalculatorBody").insertAdjacentHTML(
            "beforeend",
            `<td style="text-align:center;" data-unit="${unit.toLowerCase()}">${text}</td>`
    );
    };

    const renderTimes = async () => {
        if (selection.length < 2) {
            clearTable();
            return;
        }
        const units = await loadUnitInfo();
        const [from, to] = selection;
        ensureTable();
        const headers = byId("VillageDistanceCalculatorHeaders");
        const body = byId("VillageDistanceCalculatorBody");
        headers.innerHTML = "";
        body.innerHTML = "";
        for (const unitName in units) {
            console.log(euclidFields(from, to), units[unitName]);
            const time = euclidFields(from, to) * (units[unitName].speed ?? units[unitName].Speed); // Wird irgendwie manchmal groß (PC), manchmal klein (Tablet) geschrieben
            console.log(time);
            addHeader(unitName);
            addCell(unitName, formatHHMMSS(time));
        }
    };

    // -------------------------
    // Map hooks (preserve original handlers)
    // -------------------------
    const spawnSectorHook = (sectorX, sectorY) => {
        MH.integratedSpawnSector(sectorX, sectorY);
        for (const v of selection) {
            const el = byId(`map_village_${v.id}`);
            if (el) renderIndicator(v, el);
        }
    };

    // -------------------------
    // Click behaviour
    // -------------------------
    const onClickHook = (x, y) => {
        const v = TW.villages[1000 * x + y];
        if (!v) return false;

        const idx = selection.findIndex((s) => s.id === v.id);

        if (idx !== -1) {
            // deselect
            selection.splice(idx, 1);
            removeIndicator(v);
            UI.info(`Deselected village: ${x}|${y}`);
            renderTimes();
            TW.reload();
            return false;
        }

        if (selection.length < 2) {
            selection.push(v);
            UI.success(`Selected village: ${x}|${y}`);
            const el = byId(`map_village_${v.id}`);
            if (el) renderIndicator(v, el);
            if (selection.length === 2) renderTimes();
            TW.reload();
            return false;
        }

        // already 2 selected
        UI.error("Already 2 villages selected. Deselect one before selecting a new village.");
        return false;
    };

    // -------------------------
    // Reset helpers
    // -------------------------
    const reset = () => {
        for (const v of selection) removeIndicator(v);
        selection.length = 0;
        clearTable();
        TW.reload();
    };

    // -------------------------
    // Activate / Deactivate
    // (NO persistence)
    // -------------------------
    const activate = () => {
        if (active) return;
        UI.info("VillageDistanceCalculator active");
        active = true;
        MH.integratedSpawnSector = MH.spawnSector;
        MH.spawnSector = spawnSectorHook;
        MH.integratedClickFunction = MH.onClick;
        MH.onClick = onClickHook;
        TW.reload();
        updateToggleLinkText();
    };
    const deactivate = () => {
        if (!active) return;
        UI.info("VillageDistanceCalculator inactive");
        active = false;
        MH.spawnSector = MH.integratedSpawnSector;
        MH.onClick = MH.integratedClickFunction;
        reset();
        updateToggleLinkText();
    };

    // -------------------------
    // Robust Toggle Link Management
    // -------------------------
    const TOGGLE_ID = "DistanceCalculator_activation";

    function buildToggleLink() {
        const link = document.createElement("a");
        link.id = TOGGLE_ID;
        link.style.marginLeft = "1em";
        link.href = "#";
        link.setAttribute("role", "button");
        // single click handler
        link.addEventListener("click", (ev) => {
            ev.preventDefault();
            if (active) deactivate();
            else activate();
        });
        return link;
    }

    function tryInsertToggleLink() {
        const container = document.getElementById("content_value");
        if (!container) return null;
        const h2 = container.querySelector("h2");
        if (!h2) return null;

        // return existing if already inserted
        const existing = document.getElementById(TOGGLE_ID);
        if (existing) return existing;

        const link = buildToggleLink();
        h2.insertAdjacentElement("afterend", link);
        updateToggleLinkText(); // set correct text immediately
        return link;
    }

    function ensureToggleLink(timeoutMs = 2000) {
        return new Promise((resolve) => {
            let link = tryInsertToggleLink();
            if (link) return resolve(link);

            const interval = 100;
            let elapsed = 0;
            const t = setInterval(() => {
                elapsed += interval;
                link = tryInsertToggleLink();
                if (link) {
                    clearInterval(t);
                    return resolve(link);
                }
                if (elapsed >= timeoutMs) {
                    clearInterval(t);
                    // Fallback: observe DOM and insert when #content_value/h2 appears
                    const mo = new MutationObserver((mutations, obs) => {
                        if (tryInsertToggleLink()) {
                            obs.disconnect();
                            return resolve(document.getElementById(TOGGLE_ID));
                        }
                    });
                    mo.observe(document.body, { childList: true, subtree: true });
                }
            }, interval);
        });
    }

    async function updateToggleLinkText() {
        // ensure link exists (no-op if present)
        await ensureToggleLink();
        const link = document.getElementById(TOGGLE_ID);
        if (!link) return;
        // show runtime 'active' flag (we always start OFF)
        link.textContent = `DistanceClac ${active ? "on" : "off"}`;
        link.title = active ? "Deaktivieren" : "Aktivieren";
    }

    // -------------------------
    // init: ensure link exists and show defined initial state (always off)
    // -------------------------
    async function init() {
        await ensureToggleLink();
        // Explicitly start OFF. Do not restore any saved state.
        active = false;
        updateToggleLinkText();
        // User must enable manually
    }

    // start
    init();

    // -------------------------
    // Debug API (optional)
    // -------------------------
    window.VillageDistanceCalculator = {
        isActive: () => active,
        activate,
        deactivate,
        reset,
        getSelection: () => selection.slice(),
    };
})();
