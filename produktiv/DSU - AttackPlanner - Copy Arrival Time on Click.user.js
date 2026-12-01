// ==UserScript==
// @name         DSU - AttackPlanner - Copy Arrival Time on Click
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU%20-%20AttackPlanner%20-%20Copy%20Arrival%20Time%20on%20Click.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU%20-%20AttackPlanner%20-%20Copy%20Arrival%20Time%20on%20Click.user.js
// @description  Kopiert beim Klick auf den Abschicken-Button die Ankunftszeit (HH:MM:SS) in die Zwischenablage
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const copy = async (text) => {
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {}
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    };

    const extractHHMMSS = (s) => {
        const m = (s || '').match(/(\d{2}:\d{2}:\d{2})/);
        return m ? m[1] : null;
    };

    document.addEventListener('click', (e) => {
        const trigger = e.target.closest('a.text-success, i.fa-play-circle, a[href*="screen=place"][href*="target="]');
        if (!trigger) return;
        const tr = trigger.closest('tr');
        if (!tr) return;
        const td = tr.querySelectorAll('td')[8]; // feste Spalte: Ankunftszeit (Index 8)
        const time = extractHHMMSS(td?.innerText || td?.textContent || '');
        if (time) copy(time);
    }, true);
})();
