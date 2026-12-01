// ==UserScript==
// @name         Berichte: Multisearch
// @version      1.0.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Berichte_%20Multisearch.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Berichte_%20Multisearch.user.js
// @description  Markiert Berichte, die einen der Suchbegriffe enthalten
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
        const old = document.getElementById("twMultiSearchDialog");
        if (old) old.remove();

        const overlay = document.createElement("div");
        overlay.id = "twMultiSearchDialog";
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
        <h2 style="margin-top:0; text-align:center;">Berichte filtern</h2>

        <label><b>Trennzeichen:</b></label><br>
        <select id="twDelimiter" style="width:100%; padding:4px; margin-bottom:15px;">
            <option value=" ">Leerzeichen</option>
            <option value=",">Komma</option>
            <option value=";">Semikolon</option>
            <option value="|">Pipe</option>
            <option value="\\n">Zeilenumbruch</option>
        </select>

        <label><b>Suchbegriffe:</b></label><br>
        <textarea id="twSearchInput" style="width:100%; height:80px;"></textarea><br><br>

        <label><b>Verknüpfung:</b></label><br>
        <label><input type="radio" name="twMode" value="OR" checked> ODER (mind. ein Treffer)</label><br>
        <label><input type="radio" name="twMode" value="AND"> UND (alle müssen passen)</label><br><br>

        <label>
            <input type="checkbox" id="twInvert">
            Ergebnis invertieren (NICHT passend markieren)
        </label>

        <div style="text-align:center; margin-top:20px;">
            <button id="twStartBtn" style="padding:6px 12px; margin-right:10px;">Start</button>
            <button id="twCancelBtn" style="padding:6px 12px;">Abbrechen</button>
        </div>
    `;

        overlay.appendChild(box);
        document.body.appendChild(overlay);

        document.getElementById("twCancelBtn").onclick = () => overlay.remove();
        document.getElementById("twStartBtn").onclick = () => {
            const raw = document.getElementById("twSearchInput").value.trim();
            const delim = document.getElementById("twDelimiter").value;
            const mode = document.querySelector("input[name='twMode']:checked").value;
            const invert = document.getElementById("twInvert").checked;

            let delimiter = delim === "\\n" ? "\n" : delim;
            const terms = raw.split(delimiter).map(s => s.trim()).filter(Boolean);

            overlay.remove();
            onStart({ terms, mode, invert });
        };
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
    function matches(title, terms, mode) {
        if (terms.length === 0) return false;

        if (mode === "OR") {
            return terms.some(t => title.includes(t));
        }

        if (mode === "AND") {
            return terms.every(t => title.includes(t));
        }

        return false;
    }

    // Ladeanzeige
    function showLoadingOverlay() {
        // Falls schon vorhanden → löschen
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

        // Lade-Kreis (CSS Animation)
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

        // Animation definieren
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
    async function runMultisearch() {
        console.clear();
        log("Starte Multisearch...");

        showDialog(async (settings) => {
            //
            const { terms, mode, invert } = settings;
            if (terms.length === 0) {
                log("Keine Suchkriterien angegeben, return");
                return;
            }
            log("Verwendete Einstellungen:", settings);

            //
            showLoadingOverlay();

            //
            const rows = await loadAllReports();
            log("Berichte geladen, Anzahl:", rows.length);

            //
            for (const row of rows) {
                const title = row.querySelector(".quickedit-label")?.innerText.replace(/\s+/g, " ").trim() ?? "";

                const hit = matches(title, terms, mode);
                const finalHit = invert ? !hit : hit;

                if (finalHit) {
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
        btn.textContent = "Multisearch";
        btn.style.marginTop = "6px";
        btn.style.width = "100px";
        btn.onclick = runMultisearch;

        // Button direkt nach dem modeMenu einfügen
        modeMenu.insertAdjacentElement("afterend", btn);
    }
    addButton();
})();
