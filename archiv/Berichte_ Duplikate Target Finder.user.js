// ==UserScript==
// @name         Berichte: Duplikate Target Finder
// @version      1.0.0
// @description  Markiert alle Berichte auf ein Zielforf bis auf den neusten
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
    function extractTargetCoord(title) {
        const coords = [...title.matchAll(/(\d{3}\|\d{3})/g)].map(m => m[1]);
        return coords[1] ?? null; // zweite Koordinate
    };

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
    async function runDuplikateTargetFinder() {
        console.clear();
        log("Starte Duplikate Finder...");

        //
        showLoadingOverlay();

        //
        const rows = await loadAllReports();
        log("Berichte geladen, Anzahl:", rows.length);

        //
        const seen = new Set();

        for (const row of rows) {
            const title = row.querySelector(".quickedit-label")?.innerText.replace(/\s+/g, " ").trim() ?? "";
            const targetCoord = extractTargetCoord(title);
            if (!targetCoord) continue;

            // Älterer Bericht gefunden. Diesen markieren.
            if (seen.has(targetCoord)) {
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
            // Neuster Bericht gefunden. Diesen ins Set übernehmen.
            else {
                seen.add(targetCoord);
            }
        }

        //
        hideLoadingOverlay();
        log("Fertig! Berichte wurden markiert.");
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
        btn.textContent = "Dup. Target";
        btn.style.marginTop = "6px";
        btn.style.width = "100px";
        btn.onclick = runDuplikateTargetFinder;

        // Button direkt nach dem modeMenu einfügen
        modeMenu.insertAdjacentElement("afterend", btn);
    }
    addButton();
})();
