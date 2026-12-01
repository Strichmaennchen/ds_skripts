// ==UserScript==
// @name         Bevölkerungsanzeige farbig
// @version      2.0.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Bev%C3%B6lkerungsanzeige%20farbig.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Bev%C3%B6lkerungsanzeige%20farbig.user.js
// @description  Zeigt freie Bevölkerung farbig an -> Funktioniert mit TKK Build Bot
// @author       Strichmaennchen (ursprünglich c1aas, Zareko)
// @match        https://*.die-staemme.de/game.php?*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    /********************************************************************
     * 1) KONFIGURATION
     ********************************************************************/
    const COLOR_ABOVE_1500 = 'green';
    const COLOR_BELOW_1500 = '#e67e00';
    const COLOR_BELOW_1000 = 'red';

    /********************************************************************
     * 2) FARM-LINK-FÄRBUNG
     *    Färbt Farm-Links rot, wenn die Zahl ohne Klammern <= 500 ist.
     ********************************************************************/
    function colorFarmLinks() {
        const farmLinks = document.querySelectorAll('td a[href*="screen=farm"]');

        farmLinks.forEach(link => {
            const match = link.textContent.match(/^(\d+)\s+\((\d+)\)$/);
            if (!match) return;

            const numberWithoutBrackets = parseInt(match[1], 10);
            const numberInBrackets = match[2];

            if (numberWithoutBrackets <= 500) {
                link.innerHTML = `<span style="color: red;">${numberWithoutBrackets} (${numberInBrackets})</span>`;
            } else {
                link.innerHTML = `${numberWithoutBrackets} (${numberInBrackets})`;
            }
        });
    }

    // Alle 1s aktualisieren
    setInterval(colorFarmLinks, 1000);


    /********************************************************************
     * 3) BEVÖLKERUNGSANZEIGE
     *    Fügt einen eigenen <span id="pop_left_label"> ein, der die
     *    freie Bevölkerung zeigt. NICHT in bestehende Spans einfügen!
     ********************************************************************/

    function insertPopulationLabel() {
        const currentEl = document.getElementById('pop_current_label');
        const maxEl = document.getElementById('pop_max_label');

        if (!currentEl || !maxEl) return;

        // Prüfen, ob wir bereits eingefügt haben
        if (document.getElementById('pop_left_label')) return;

        const current = parseInt(currentEl.textContent.trim(), 10);
        const max = parseInt(maxEl.textContent.trim(), 10);
        if (!isFinite(current) || !isFinite(max)) return;

        const free = max - current;

        // Farbe bestimmen
        let color = COLOR_ABOVE_1500;
        if (free <= 1000) color = COLOR_BELOW_1000;
        else if (free <= 1500) color = COLOR_BELOW_1500;

        // Neuen Span erstellen
        const freeSpan = document.createElement('span');
        freeSpan.id = 'pop_left_label';
        freeSpan.style.color = color;
        freeSpan.textContent = `(${free})`;

        // Einfügen direkt vor pop_current_label
        currentEl.insertAdjacentElement('beforebegin', freeSpan);
    }

    // MutationObserver, falls das Spiel die Kopfzeile aktualisiert
    function observePopulationChanges() {
        const maxEl = document.getElementById('pop_max_label');
        if (!maxEl) return;

        const parent = maxEl.parentElement;
        if (!parent) return;

        const observer = new MutationObserver(() => insertPopulationLabel());
        observer.observe(parent, { childList: true, subtree: true, characterData: true });
    }

    // Initial ausführen
    insertPopulationLabel();
    observePopulationChanges();

})();
