// ==UserScript==
// @name         Die Stämme – Zeilennummern Eingehende Angriffe
// @namespace    http://tampermonkey.net/
// @version      4.0.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Die%20St%C3%A4mme%20%E2%80%93%20Zeilennummern%20Eingehende%20Angriffe.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Die%20St%C3%A4mme%20%E2%80%93%20Zeilennummern%20Eingehende%20Angriffe.user.js
// @description  Nummeriert nur Angriffszeilen (attack.webp), Unterstützungen (support.webp) werden übersprungen
// @author       Sven
// @match        https://de*.die-staemme.de/game.php*
// @match        https://*.die-staemme.de/game.php*
// @match        http://*.die-staemme.de/game.php*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    function addNumbers() {
        const checkboxes = document.querySelectorAll('input[type="checkbox"][name^="id_"]');
        if (checkboxes.length === 0) return;

        let counter = 1;

        checkboxes.forEach(cb => {
            const td = cb.closest('td');
            const tr = cb.closest('tr');
            if (!td || !tr) return;

            // Verhindere doppeltes Einfügen
            if (td.querySelector('.ds-nr')) return;

            // Prüfe ob diese Zeile ein Angriff (attack.webp) oder Unterstützung (support.webp) ist
            const imgs = tr.querySelectorAll('img');
            let isAttack = false;
            imgs.forEach(img => {
                if (img.src.includes('attack.webp')) isAttack = true;
            });

            // Unterstützungen überspringen – keine Nummer, Zähler nicht erhöhen
            if (!isAttack) return;

            const numSpan = document.createElement('span');
            numSpan.className = 'ds-nr';
            numSpan.textContent = counter + '.';
            numSpan.style.cssText = `
                display: inline-block;
                min-width: 22px;
                font-weight: bold;
                font-size: 12px;
                color: #5a3000;
                margin-right: 4px;
                text-align: right;
                vertical-align: middle;
            `;

            td.insertBefore(numSpan, cb);
            counter++;
        });
    }

    [500, 1000, 2000, 3500].forEach(delay => setTimeout(addNumbers, delay));

    const observer = new MutationObserver(() => setTimeout(addNumbers, 300));
    observer.observe(document.body, { childList: true, subtree: true });

})();
