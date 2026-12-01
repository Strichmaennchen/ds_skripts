// ==UserScript==
// @name         Auto Recruit Units (TKK Dynamic Final + Logging)
// @namespace    http://tampermonkey.net/
// @version      3.1.0
// @description  Dynamische Rekrutierung mit UI, Start/Stop, persistenter Konfiguration, Intervallberechnung und erweitertem Logging.
// @match        https://*.die-staemme.de/game.php?*screen=train*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // -------------------------------------------------------------
    // 1) KONSTANTEN & GLOBALER STATE
    // -------------------------------------------------------------

    const UI_ID = "tkk-auto-recruit-ui";
    const STORAGE_KEY = "tkk-auto-recruit-config";
    const MIN_BASE_WINDOW = 1800; // Mindestfenster 30 Minuten

    const UNIT_GROUPS = {
        barracks: ["spear", "sword", "axe", "archer"],
        stable: ["spy", "light", "heavy", "marcher"],
        workshop: ["ram", "catapult"]
    };

    let botRunning = false;
    let botTimeout = null;
    let unitsOnPage = null;

    // -------------------------------------------------------------
    // 2) LOGGING
    // -------------------------------------------------------------

    function log(msg) {
        const ts = new Date().toLocaleString();
        console.log(`[AutoRecruit ${ts}] ${msg}`);
    }

    // -------------------------------------------------------------
    // 3) HILFSFUNKTIONEN
    // -------------------------------------------------------------

    function parseTimeToSeconds(str) {
        const parts = str.trim().split(":").map(Number);
        let sec = 0;

        if (parts.length === 3) sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
        else if (parts.length === 2) sec = parts[0] * 60 + parts[1];

        log(`parseTimeToSeconds("${str}") → ${sec}s`);
        return sec;
    }

    function getUnitGroup(unit) {
        for (const [group, list] of Object.entries(UNIT_GROUPS)) {
            if (list.includes(unit)) {
                log(`getUnitGroup(${unit}) → ${group}`);
                return group;
            }
        }
        log(`getUnitGroup(${unit}) → other`);
        return "other";
    }

    // -------------------------------------------------------------
    // 4) EINHEITEN AUS DOM LESEN
    // -------------------------------------------------------------

    function scanUnits() {
        log("scanUnits(): Starte DOM-Scan…");

        const links = document.querySelectorAll("a.unit_link[data-unit]");
        const result = {};

        links.forEach(link => {
            const unit = link.dataset.unit;
            const row = link.closest("tr");
            if (!row) return;

            const timeSpan = row.querySelector(`span[id^="${unit}_"][id$="_cost_time"]`);
            const input = row.querySelector(`input.recruit_unit[name="${unit}"]`);
            if (!timeSpan || !input) return;

            const timeStr = timeSpan.textContent.trim();
            const timeSec = parseTimeToSeconds(timeStr);

            result[unit] = {
                unit,
                row,
                input,
                timeStr,
                timeSec,
                group: getUnitGroup(unit)
            };
        });

        log("scanUnits(): Gefundene Einheiten:");
        for (const u of Object.values(result)) {
            log(` - ${u.unit}: time=${u.timeSec}s, group=${u.group}`);
        }

        return result;
    }

    // -------------------------------------------------------------
    // 5) UI ERSTELLEN
    // -------------------------------------------------------------

    function buildUI() {
        log("buildUI(): Baue UI…");

        const old = document.getElementById(UI_ID);
        if (old) {
            log("buildUI(): Alte UI gefunden → entferne");
            old.remove();
        }

        const container = document.createElement("div");
        container.id = UI_ID;
        container.style.border = "1px solid #999";
        container.style.padding = "10px";
        container.style.marginBottom = "10px";
        container.style.background = "#f4f4f4";

        const title = document.createElement("div");
        title.textContent = "Auto Recruit – TKK";
        title.style.fontWeight = "bold";
        title.style.marginBottom = "6px";
        container.appendChild(title);

        const table = document.createElement("table");
        table.style.width = "100%";
        table.style.borderCollapse = "collapse";

        const header = document.createElement("tr");
        header.innerHTML = `
        <th>Einheit</th>
        <th>Aktiv</th>
        <th>Anzahl (leer = auto)</th>
        <th>Bauzeit</th>
        <th>Gebäude</th>
    `;
        table.appendChild(header);

        const saved = loadConfig();

        Object.values(unitsOnPage).forEach(u => {
            const tr = document.createElement("tr");
            tr.style.borderTop = "1px solid #ccc";

            const cfg = saved[u.unit] || { active: false, amount: "" };

            tr.innerHTML = `
            <td>${u.unit}</td>
            <td style="text-align:center;">
                <input type="checkbox" class="tkk-active" data-unit="${u.unit}" ${cfg.active ? "checked" : ""}>
            </td>
            <td style="text-align:center;">
                <input type="text" class="tkk-amount" data-unit="${u.unit}" value="${cfg.amount}" style="width:80px;">
            </td>
            <td style="text-align:center;">${u.timeStr}</td>
            <td style="text-align:center;">${u.group}</td>
        `;

            table.appendChild(tr);
        });

        container.appendChild(table);

        // Start/Stop Button
        const btn = document.createElement("button");
        btn.id = "tkk-start-btn";
        btn.textContent = botRunning ? "Läuft…" : "Starten";
        btn.style.marginTop = "10px";
        btn.style.marginRight = "8px";
        btn.style.padding = "6px 12px";
        btn.style.fontWeight = "bold";
        btn.style.cursor = "pointer";

        btn.addEventListener("click", () => {
            if (!botRunning) {
                botRunning = true;
                btn.textContent = "Läuft…";
                log("Start-Button: Bot gestartet");
                scheduleNextCycle();
            } else {
                botRunning = false;
                btn.textContent = "Starten";
                log("Start-Button: Bot gestoppt");
                if (botTimeout) clearTimeout(botTimeout);
            }
        });

        container.appendChild(btn);

        // DEBUG-BUTTON: schreibt 1 in jedes Recruit-Input
        const debugBtn = document.createElement("button");
        debugBtn.id = "tkk-debug-fill-ones";
        debugBtn.textContent = "Alle auf 1 setzen";
        debugBtn.style.marginTop = "10px";
        debugBtn.style.padding = "6px 12px";
        debugBtn.style.fontWeight = "bold";
        debugBtn.style.cursor = "pointer";

        debugBtn.addEventListener("click", () => {
            log("Debug-Button: Setze alle Recruit-Inputs auf 1");
            if (!unitsOnPage || Object.keys(unitsOnPage).length === 0) {
                log("Debug-Button: unitsOnPage leer oder undefined");
                return;
            }

            for (const u of Object.values(unitsOnPage)) {
                if (!u.input) {
                    log(`Debug-Button: Kein Input für ${u.unit} gefunden`);
                    continue;
                }
                u.input.value = 1;
                log(`Debug-Button: Setze ${u.unit} = 1`);
            }
        });

        container.appendChild(debugBtn);

        // Debug-Button 2: Plan anzeigen
        const debugPlanBtn = document.createElement("button");
        debugPlanBtn.id = "tkk-debug-plan";
        debugPlanBtn.textContent = "Plan anzeigen";
        debugPlanBtn.style.marginTop = "10px";
        debugPlanBtn.style.marginLeft = "8px";
        debugPlanBtn.style.padding = "6px 12px";
        debugPlanBtn.style.fontWeight = "bold";
        debugPlanBtn.style.cursor = "pointer";

        debugPlanBtn.addEventListener("click", () => {
            log("Debug-Plan: computePlan() wird ausgeführt…");
            const plan = computePlan();

            if (!plan) {
                log("Debug-Plan: computePlan() → NULL");
                return;
            }

            log("Debug-Plan: perUnitCounts:");
            for (const [unit, count] of Object.entries(plan.perUnitCounts)) {
                log(` - ${unit}: ${count}`);
            }

            log(`Debug-Plan: Intervall = ${plan.intervalMin}s – ${plan.intervalMax}s`);
        });

        container.appendChild(debugPlanBtn);


        const trainForm = document.querySelector("#train_form") || document.body;
        trainForm.parentNode.insertBefore(container, trainForm);

        log("buildUI(): UI erfolgreich aufgebaut");
    }


    // -------------------------------------------------------------
    // 6) KONFIGURATION SPEICHERN / LADEN
    // -------------------------------------------------------------

    function loadConfig() {
        let result = {};
        try {
            result = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
        } catch {
            result = {};
        }

        log("loadConfig(): Geladene Konfiguration:");
        for (const [unit, cfg] of Object.entries(result)) {
            log(` - ${unit}: active=${cfg.active}, amount="${cfg.amount}"`);
        }

        return result;
    }

    function saveConfig() {
        const cfg = {};
        document.querySelectorAll(".tkk-active").forEach(cb => {
            const unit = cb.dataset.unit;
            const amount = document.querySelector(`.tkk-amount[data-unit="${unit}"]`).value;
            cfg[unit] = {
                active: cb.checked,
                amount: amount.trim()
            };
        });

        localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
        log("saveConfig(): Konfiguration gespeichert");
    }

    // -------------------------------------------------------------
    // 7) PLAN BERECHNEN
    // -------------------------------------------------------------

    function computePlan() {
        log("computePlan(): Starte Planberechnung…");

        saveConfig();
        const cfg = loadConfig();

        const activeUnits = [];

        for (const u of Object.values(unitsOnPage)) {
            const c = cfg[u.unit];
            if (!c || !c.active) continue;

            const amount = c.amount.trim();

            activeUnits.push({
                ...u,
                fixed: amount !== "" && !isNaN(amount),
                fixedAmount: amount === "" ? null : parseInt(amount, 10)
            });
        }

        log("computePlan(): Aktive Einheiten:");
        activeUnits.forEach(u => {
            log(` - ${u.unit}: fixed=${u.fixed}, fixedAmount=${u.fixedAmount}, time=${u.timeSec}s`);
        });

        if (activeUnits.length === 0) {
            log("computePlan(): Keine aktiven Einheiten → Abbruch");
            return null;
        }

        const longest = Math.max(...activeUnits.map(u => u.timeSec));
        const baseWindow = Math.max(longest, MIN_BASE_WINDOW);

        log(`computePlan(): baseWindow=${baseWindow}s (longest=${longest}s)`);

        const perUnitCounts = {};
        const groupTotals = {};

        for (const u of activeUnits) {
            let n;

            if (u.fixed) {
                n = Math.max(0, u.fixedAmount);
            } else {
                const raw = baseWindow / u.timeSec;
                const floor = Math.floor(raw);
                const ceil = Math.ceil(raw);
                n = Math.abs(floor * u.timeSec - baseWindow) <= Math.abs(ceil * u.timeSec - baseWindow)
                    ? floor : ceil;
                n = Math.max(1, n);
            }

            perUnitCounts[u.unit] = n;

            const total = n * u.timeSec;
            if (!groupTotals[u.group]) groupTotals[u.group] = 0;
            groupTotals[u.group] += total;

            log(`computePlan(): ${u.unit}: n=${n}, total=${total}s`);
        }

        log("computePlan(): Gruppenzeiten:");
        for (const [group, total] of Object.entries(groupTotals)) {
            log(` - ${group}: ${total}s`);
        }

        const totals = Object.values(groupTotals);
        const minTotal = Math.min(...totals);
        const maxTotal = Math.max(...totals);

        log(`computePlan(): Intervall = ${minTotal}s bis ${maxTotal}s`);

        return {
            perUnitCounts,
            intervalMin: minTotal,
            intervalMax: maxTotal
        };
    }

    // -------------------------------------------------------------
    // 8) REKRUTIERUNG AUSFÜHREN
    // -------------------------------------------------------------

    function applyRecruitment(plan) {
        log("applyRecruitment(): Starte Rekrutierung…");

        const btn = document.querySelector('.btn-recruit[value="Rekrutieren"]');
        if (!btn) {
            log("applyRecruitment(): Rekrutierungsbutton nicht gefunden");
            return;
        }

        let sum = 0;

        for (const u of Object.values(unitsOnPage)) {
            let count = 0;

            if (plan.perUnitCounts[u.unit] !== undefined) {
                count = plan.perUnitCounts[u.unit];
            }

            u.input.value = count;
            sum += count;

            log(`applyRecruitment(): Setze ${u.unit} = ${count}`);
        }

        if (sum === 0) {
            log("applyRecruitment(): Abbruch — sum=0, DS würde Fehler werfen");
            return;
        }

        setTimeout(() => {
            log("applyRecruitment(): Verzögerter Klick nach 1 Sekunde");
            btn.click();
        }, 1000);
    }

    // -------------------------------------------------------------
    // 9) ZYKLUS PLANEN
    // -------------------------------------------------------------

    function scheduleNextCycle() {
        log("scheduleNextCycle(): Starte Zyklusplanung…");

        if (!botRunning) {
            log("scheduleNextCycle(): Bot läuft nicht → Abbruch");
            return;
        }

        const plan = computePlan();
        if (!plan) {
            log("scheduleNextCycle(): Kein Plan → Abbruch");
            return;
        }

        const sec = Math.floor(Math.random() * (plan.intervalMax - plan.intervalMin + 1) + plan.intervalMin);
        const ms = sec * 1000;

        log(`scheduleNextCycle(): Nächster Zyklus in ${sec}s (${(sec / 60).toFixed(2)}min)`);

        botTimeout = setTimeout(() => {
            if (!botRunning) {
                log("scheduleNextCycle(): Bot gestoppt → Zyklus abgebrochen");
                return;
            }

            log("scheduleNextCycle(): Zyklus startet jetzt");
            applyRecruitment(plan);
            scheduleNextCycle();
        }, ms);
    }

    // -------------------------------------------------------------
    // 10) UI ALLE 2 SEKUNDEN SICHERN
    // -------------------------------------------------------------

    function ensureUI() {
        if (!document.getElementById(UI_ID)) {
            log("ensureUI(): UI fehlte → neu aufgebaut");
            buildUI();
        }
    }

    // -------------------------------------------------------------
    // 11) INITIALISIERUNG
    // -------------------------------------------------------------

    function init() {
        log("init(): Initialisierung gestartet");

        unitsOnPage = scanUnits();
        if (Object.keys(unitsOnPage).length === 0) {
            log("init(): Keine Einheiten gefunden → Abbruch");
            return;
        }

        buildUI();
        setInterval(ensureUI, 2000);

        log("init(): Auto Recruit bereit. Warte auf Start.");
    }

    window.addEventListener("load", () => setTimeout(init, 500));

})();
