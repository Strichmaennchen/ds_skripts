// ==UserScript==
// @name         FA: FarmGod Automation
// @namespace    https://tampermonkey.net/
// @version      1.0.0
// @description  Automatisiert FarmGod, stoppt bei Bot Detection
// @match        *.die-staemme.de/game.php*screen=am_farm*
// ==/UserScript==

(function() {
    'use strict';

    // Debug
    const DEBUG = true;
    const log = (...a) => DEBUG && console.log("[DEBUG]", ...a);

    //
    let interval = null;
    let isRunning = false;
    let isEnded = true
    const enterOpts = {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
    };

    // Helpers
    function randomDelay(min, max) {
        return new Promise(resolve => {
            const t = Math.floor(Math.random() * (max - min + 1)) + min;
            setTimeout(resolve, t);
            log(`Wait ${t}ms`);
        });
    }
    function getFarmGodProgress() {
        const span = document.querySelector("#FarmGodProgessbar .label");
        if (!span) return null;

        const text = span.textContent.trim(); // z.B. "195 / 197"
        const match = text.match(/([\d.]+)\s*\/\s*([\d.]+)/);
        if (!match) return null;

        const current = parseInt(match[1].replace(/\./g, ""), 10);
        const total = parseInt(match[2].replace(/\./g, ""), 10);

        return {
            current,
            total
        };
    }
    function isFarmGodFinished() {
        const p = getFarmGodProgress();
        return p && p.current >= p.total;
    }
    function isFarmGodReset() {
        const p = getFarmGodProgress();
        return p && p.current === 0 && p.total > 0;
    }
    function isFarmGodStopped() {
        const p = getFarmGodProgress();
        return p && p.current < p.total;
    }

    // Start Script and restart every time FarmGod is finished
    async function restartFarmGod(){
        //
        const farmGodAutoBtn = document.querySelector("#farmGodAutoBtn");
        farmGodAutoBtn.textContent = "⏹ End Automation";
        farmGodAutoBtn.style.background = "#d40000";
        farmGodAutoBtn.style.border = "1px solid #7a0000";

        if (!isFarmGodStopped()) {
            // FarmGod Verknüpfung in der SL klicken
            const link = [...document.querySelectorAll("#quickbar_contents a.quickbar_link")].find(a => a.textContent.trim() === "FarmGod");
            if (!link) {
                log("FarmGod Verknüpfung in der Schnellleiste nicht gefunden, return!");
                return;
            }
            link.click();

            // Auf Popup warten
            let popup = null;
            for (let i = 0; i < 50; i++) {
                popup = document.querySelector("#popup_box_FarmGod");
                if (popup) break;
                await randomDelay(300, 400);
            }
            if (!popup) {
                log("FarmGod Popup nicht rechtzeitig gefunden, return!");
                return;
            }

            // Button suchen und klicken
            const btn = popup.querySelector("input.btn.optionButton[value='Plan farms']");
            if (!btn) {
                log("'Plan farms' Button im Popup nicht gefunden, return!");
                return;
            }
            await randomDelay(2000, 3000);
            if (isEnded) return;
            btn.click();

            // Auf Neuberechnung warten
            let newCalc = null;
            for (let i = 0; i < 500; i++) {
                newCalc = isFarmGodReset();
                if (newCalc) break;
                await randomDelay(450, 550);
            }
            if (!newCalc) {
                log("FarmGod Neuberechnung nicht rechtzeitig gefunden, return!");
                return;
            }
            if (isEnded) return;

            //
            await randomDelay(5000, 10000);
            if (isEnded) return;
        }

        //
        if (isEnded) return;
        log("Start Automation...");
        interval = setInterval(automate, 200);
    }

    //
    async function automate() {
        if (isRunning) return;
        isRunning = true;

        try {
            // Botschutz prüfen
            if (document.querySelector("#botprotection_quest") !== null) {
                console.warn("Bot Protection gefunden, stoppe Skript!");
                endAutomate();
                return;
            }
            log("Keine Bot Protection gefunden, drücke Enter");

            // FarmGod Progress checken
            if (isFarmGodFinished()) {
                log("FarmGod ist fertig, stoppe Automation und starte FarmGod neu...");
                clearInterval(interval);
                interval = null;

                const btn = document.querySelector("#farmGodAutoBtn");
                btn.textContent = "⏳ Restarting";

                await randomDelay(2000, 3000);
                if (isEnded) return;
                await restartFarmGod();
                return;
            }

            // Klicken
            const active = document.activeElement || document.body;
            active.dispatchEvent(new KeyboardEvent("keydown", enterOpts));
            active.dispatchEvent(new KeyboardEvent("keypress", enterOpts));
            active.dispatchEvent(new KeyboardEvent("keyup", enterOpts));
        }
        finally {
            isRunning = false;
        }
    }

    // Terminate Script
    function endAutomate() {
        log("End Automation");
        clearInterval(interval);
        interval = null;
        isRunning = false;
        isEnded = true;

        const farmGodAutoBtn = document.querySelector("#farmGodAutoBtn");
        farmGodAutoBtn.textContent = "FarmGod Automation";
        farmGodAutoBtn.style.background = "";
        farmGodAutoBtn.style.border = "";
    }

    // Add Button for UI
    function addButton() {
        const h3 = document.querySelector("#content_value > h3:nth-child(4)");
        if (!h3) {
            log("Konnte H3 nicht finden und daher den Skript Button nicht einfügen, return");
            return;
        }

        const btn = document.createElement("button");
        btn.id = "farmGodAutoBtn";
        btn.type = "button";
        btn.className = "btn"; // TW-Style
        btn.textContent = "FarmGod Automation";
        btn.style.marginLeft = "6px";
        btn.onclick = () => {
            if (isEnded === true) {
                isEnded = false;
                restartFarmGod();
            }
            else endAutomate();
        };

        // Button direkt nach dem modeMenu einfügen
        h3.insertAdjacentElement("afterend", btn);
    }
    addButton();

})();
