// ==UserScript==
// @name         Berichte: Datumsfilter
// @version      1.0.0
// @description  Markiert Berichte anhand ihres Datums
// @author       Strichmaennchen
// @match        https://*.die-staemme.de/*screen=report*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // Debug
    const DEBUG = true;
    const log = (...a) => DEBUG && console.log("[DEBUG]", ...a);

    // Hilfsfunktionen
    function showDialog(onStart) {
        const old = document.getElementById("twDateFilterDialog");
        if (old) old.remove();

        const overlay = document.createElement("div");
        overlay.id = "twDateFilterDialog";
        overlay.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.55);
        z-index: 999999;
        display: flex;
        align-items: center;
        justify-content: center;
    `;

        const box = document.createElement("div");
        box.style.cssText = `
        background: #f4e4bc;
        border: 3px solid #8b5a2b;
        border-radius: 8px;
        padding: 20px 25px;
        width: 420px;
        font-family: Verdana, sans-serif;
        color: #3c2f1e;
    `;

        box.innerHTML = `
        <h2 style="margin-top:0; text-align:center;">Berichte nach Datum filtern</h2>

        <label><b>Filtermodus:</b></label><br>
        <select id="twMode" style="width:100%; padding:4px; margin-bottom:15px;">
            <option value="before">Vor Datum</option>
            <option value="after">Nach Datum</option>
            <option value="between">Zwischen zwei Daten</option>
            <option value="outside">Außerhalb zweier Daten</option>
        </select>

        <label><b>Datum & Uhrzeit 1:</b></label><br>
        <div style="display:flex; gap:10px; margin-bottom:15px;">
            <input id="twDate1" type="date" style="flex:1; padding:4px;">
            <input id="twTime1" type="time" value="00:00" style="width:110px; padding:4px;">
        </div>

        <div id="twRangeBlock" style="display:none;">
            <label><b>Datum & Uhrzeit 2:</b></label><br>
            <div style="display:flex; gap:10px; margin-bottom:15px;">
                <input id="twDate2" type="date" style="flex:1; padding:4px;">
                <input id="twTime2" type="time" value="23:59" style="width:110px; padding:4px;">
            </div>
        </div>

        <div style="text-align:center; margin-top:20px;">
            <button id="twStartBtn" style="padding:6px 12px; margin-right:10px;">Start</button>
            <button id="twCancelBtn" style="padding:6px 12px;">Abbrechen</button>
        </div>
    `;

        overlay.appendChild(box);
        document.body.appendChild(overlay);

        // Dynamisches Ein-/Ausblenden von Datum 2 und Zeit 2
        const modeSelect = document.getElementById("twMode");
        const rangeBlock = document.getElementById("twRangeBlock");

        function updateVisibility() {
            const mode = modeSelect.value;
            if (mode === "between" || mode === "outside") {
                rangeBlock.style.display = "block";
            } else {
                rangeBlock.style.display = "none";
            }
        }

        modeSelect.addEventListener("change", updateVisibility);
        updateVisibility();

        // Buttons
        document.getElementById("twCancelBtn").onclick = () => overlay.remove();

        document.getElementById("twStartBtn").onclick = () => {
            const mode = document.getElementById("twMode").value;
            const d1 = document.getElementById("twDate1").value;
            const t1 = document.getElementById("twTime1").value;

            const d2 = document.getElementById("twDate2").value;
            const t2 = document.getElementById("twTime2").value;

            overlay.remove();
            onStart({ mode, d1, t1, d2, t2 });
        };
    }
    function makeLocalDateTime(dateStr, timeStr) {
        const [yyyy, mm, dd] = dateStr.split("-");
        const [hh, mi] = timeStr.split(":");

        return new Date(
            Number(yyyy),
            Number(mm) - 1,
            Number(dd),
            Number(hh),
            Number(mi),
            0,
            0
        );
    }

    async function loadAllReports() {
        //
        const pageLinks = [...document.querySelectorAll("a.paged-nav-item")];
        const lastUrl = pageLinks?.at(-1)?.href;
        const match = lastUrl?.match(/from=(\d+)/);
        const max = match ? Number(match[1]) : 0;

        //
        const steps = Number(document.querySelector('input[name="page_size"]')?.value) || 0;

        //
        const allRows = [];
        for (let page = 0; page <= max; page += steps) {
            const url = TribalWars.buildURL("GET", "report", { mode: "all", from: page });
            const html = await fetch(url, { credentials: "include" }).then(r => r.text());
            const doc = new DOMParser().parseFromString(html, "text/html");

            const rows = [...doc.querySelectorAll("#report_list tr[class*='report-']")];
            allRows.push(...rows);
        }

        return allRows;
    }
    function parseReportDate(str) {
        // Format: 08.05.26 11:34
        const m = str.match(/(\d{2})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2})/);
        if (!m) return null;

        const [_, dd, mm, yy, hh, mi] = m;
        const fullYear = 2000 + Number(yy);

        return new Date(fullYear, Number(mm) - 1, Number(dd), Number(hh), Number(mi));
    }

    // Ladeanzeige
    function showLoadingOverlay() {
        const old = document.getElementById("twLoadingOverlay");
        if (old) old.remove();

        const overlay = document.createElement("div");
        overlay.id = "twLoadingOverlay";
        overlay.style.cssText = `
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.55);
            z-index: 999999;
            display: flex;
            align-items: center;
            justify-content: center;
        `;

        const box = document.createElement("div");
        box.style.cssText = `
            background: #f4e4bc;
            border: 3px solid #8b5a2b;
            border-radius: 8px;
            padding: 25px 35px;
            text-align: center;
            font-family: Verdana, sans-serif;
            color: #3c2f1e;
            box-shadow: 0 0 20px rgba(0,0,0,0.5);
            width: 300px;
        `;

        const spinner = document.createElement("div");
        spinner.style.cssText = `
            border: 6px solid #e8d8b8;
            border-top: 6px solid #8b5a2b;
            border-radius: 50%;
            width: 50px;
            height: 50px;
            margin: 0 auto 15px auto;
            animation: twSpin 1s linear infinite;
        `;

        const style = document.createElement("style");
        style.textContent = `
            @keyframes twSpin {
                0% { transform: rotate(0deg); }
                100% { transform: rotate(360deg); }
            }
        `;
        document.head.appendChild(style);

        const text = document.createElement("div");
        text.textContent = "Skript läuft… bitte warten";
        text.style.fontSize = "16px";
        text.style.fontWeight = "bold";

        box.appendChild(spinner);
        box.appendChild(text);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
    }
    function hideLoadingOverlay() {
        const overlay = document.getElementById("twLoadingOverlay");
        if (overlay) overlay.remove();
    }

    // Hauptfunktion
    async function runDateFilter() {
        console.clear();
        log("Starte Datumsfilter...");

        showDialog(async ({ mode, d1, t1, d2, t2 }) => {
            // Datum 1 prüfen
            if (!d1) {
                log("Kein Datum 1 angegeben, return");
                return;
            }
            // Bei between/outside muss auch Datum 2 geprüft werden
            if ((mode === "between" || mode === "outside") && !d2) {
                log("Datum 2 fehlt bei Modus " + mode + ", return");
                return;
            }

            //
            const date1 = makeLocalDateTime(d1, t1);
            const date2 = (d2 && t2) ? makeLocalDateTime(d2, t2) : null;
            log("Verwendete Einstellungen:", { mode, d1, t1, d2, t2 });

            //
            showLoadingOverlay();

            //
            const rows = await loadAllReports();
            log("Berichte geladen, Anzahl:", rows.length);

            //
            for (const row of rows) {
                const dateCell = row.querySelector("td.nowrap")?.innerText.trim();
                if (!dateCell) continue;

                const reportDate = parseReportDate(dateCell);
                if (!reportDate) continue;

                let hit = false;

                if (mode === "before") hit = reportDate < date1;
                if (mode === "after") hit = reportDate > date1;
                if (mode === "between" && date2) hit = reportDate >= date1 && reportDate <= date2;
                if (mode === "outside" && date2) hit = reportDate < date1 || reportDate > date2;

                if (hit) {
                    const id = row.className.match(/report-(\d+)/)?.[1];
                    if (id) {
                        const checkbox = document.querySelector(`input[name="id_${id}"]`);
                        if (checkbox) {
                            checkbox.checked = true;
                            log(`Checkbox markiert bei Report-ID ${id}`);
                        }
                        else {
                            log(`Keine Checkbox gefunden bei Report-ID ${id}, skip`);
                        }
                    }
                    else {
                        log("Keine Report-ID gefunden, skip");
                    }
                }
            }

            //
            hideLoadingOverlay();
            log("Fertig! Berichte wurden markiert.");
        });
    }

    // Button einfügen
    function addButton() {
        const modeMenu = document.querySelector("table.vis.modemenu");
        if (!modeMenu) {
            log("Konnte modeMenu nicht finden und daher den Skript Button nicht einfügen, return");
            return;
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn"; // TW-Style
        btn.textContent = "Datumsfilter";
        btn.style.marginTop = "6px";
        btn.style.width = "100px";
        btn.onclick = runDateFilter;

        modeMenu.insertAdjacentElement("afterend", btn);
    }
    addButton();
})();
