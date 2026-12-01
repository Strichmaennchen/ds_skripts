// ==UserScript==
// @name         FA: Result Parser
// @namespace    https://die-staemme.de/
// @version      1.0.0
// @description  Kategorisiert die Einträge im FA nach grün, gelb, rot und blau und gibt die jeweiligen Koordinaten zurück
// @match        *.die-staemme.de/game.php*screen=am_farm*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // Debug
    const DEBUG = true;
    const log = (...a) => DEBUG && console.log("[DEBUG]", ...a);

    // Hilfsfunktionen
    function parseRow(row) {
        // 2. Spalte: Ergebnisfarbe + data-title
        const resultCell = row.children[1];
        const img = resultCell.querySelector("img");

        const dataTitle = img?.getAttribute("data-title") || "";
        const src = img?.getAttribute("src") || "";

        // Farbe extrahieren (green/yellow/red)
        const color = src.includes("green") ? "green"
        : src.includes("yellow") ? "yellow"
        : src.includes("red") ? "red"
        : src.includes("blue") ? "blue"
        : "unknown";

        // 4. Spalte: Koordinaten extrahieren
        const coordCell = row.children[3];
        const coordText = coordCell.innerText;
        const match = coordText.match(/\d+\|\d+/);
        const coords = match ? match[0] : null;

        return { coords, color, dataTitle };
    }
    function showResultsOverlay(results) {
        const overlay = document.createElement("div");
        overlay.id = "farmResultOverlay";
        overlay.style = `
        position: fixed;
        top: 100px;
        left: 50%;
        transform: translateX(-50%);
        width: 500px;
        max-height: 600px;
        overflow-y: auto;
        background: #f4e4bc;
        border: 2px solid #804000;
        padding: 15px;
        z-index: 99999;
        font-size: 14px;
    `;

        const header = document.createElement("h2");
        header.textContent = "Farmziele nach Kategorien";
        header.style = `
        margin-top: 0;
        text-align: center;
        font-size: 18px;
        color: #5a2a00;
    `;
        overlay.appendChild(header);

        // Jede Kategorie einzeln rendern
        Object.entries(results).forEach(([color, coords]) => {
            const section = document.createElement("div");
            section.style = `
            margin-bottom: 20px;
            padding: 10px;
            border: 1px solid #a67c52;
            background: #f8eac7;
        `;

            const title = document.createElement("h3");
            title.textContent = `${color.toUpperCase()} (${coords.length})`;
            title.style = `
            margin: 0 0 8px 0;
            font-size: 16px;
            color: #5a2a00;
        `;
            section.appendChild(title);

            const textarea = document.createElement("textarea");
            textarea.style = `
            width: 100%;
            height: 120px;
            font-size: 13px;
            padding: 5px;
        `;
            textarea.value = coords.join(" ");
            section.appendChild(textarea);

            const copyBtn = document.createElement("button");
            copyBtn.textContent = `${color} kopieren`;
            copyBtn.style = `
            margin-top: 8px;
            width: 100%;
            padding: 8px;
            background: #cfa;
            border: 1px solid #080;
            cursor: pointer;
            font-weight: bold;
        `;
            copyBtn.onclick = () => {
                textarea.select();
                document.execCommand("copy");
            };
            section.appendChild(copyBtn);

            overlay.appendChild(section);
        });

        const closeBtn = document.createElement("button");
        closeBtn.textContent = "Schließen";
        closeBtn.style = `
        margin-top: 10px;
        width: 100%;
        padding: 8px;
        background: #fbb;
        border: 1px solid #800;
        cursor: pointer;
        font-weight: bold;
    `;
        closeBtn.onclick = () => overlay.remove();
        overlay.appendChild(closeBtn);

        document.body.appendChild(overlay);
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
    async function runFAResultParser() {
        log("Starte Result Parser...");

        // Starte Ladeanzeige
        showLoadingOverlay();

        //
        const pageLinks = [...document.querySelectorAll("#plunder_list_nav a.paged-nav-item")];
        const lastUrl = pageLinks.at(-1).href;
        const match = lastUrl.match(/Farm_page=(\d+)/);
        const max = match ? Number(match[1]) : 0;

        //
        const results = {
            green: [],
            yellow: [],
            red: [],
            blue: [],
            unknown: []
        };

        //
        for (let page = 0; page <= max; page++) {
            //
            const url = TribalWars.buildURL("GET", "am_farm", { Farm_page: page });
            const html = await fetch(url, { credentials: "include" }).then(r => r.text());
            const doc = new DOMParser().parseFromString(html, "text/html");

            //
            const rows = [...doc.querySelectorAll("#plunder_list tr[id^='village_']")];

            for (const row of rows) {
                const { coords, color } = parseRow(row);
                if (!coords) continue;
                results[color].push(coords);
                log(`${coords} hinzugefügt zu ${color}`);
            }
        }

        // Beende Ladeanzeige
        hideLoadingOverlay();
        log("Fertig! Berichte wurden markiert.");

        //
        showResultsOverlay(results);
    }

    // Button einfügen
    function addButton() {
        const h3 = document.querySelector("#content_value > h3:nth-child(4)");
        if (!h3) {
            log("Konnte H3 nicht finden und daher den Skript Button nicht einfügen, return");
            return;
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn"; // TW-Style
        btn.textContent = "Result Parser";
        btn.style.marginLeft = "6px";
        btn.onclick = runFAResultParser;

        // Button direkt nach dem modeMenu einfügen
        h3.insertAdjacentElement("afterend", btn);
    }
    addButton();

})();
