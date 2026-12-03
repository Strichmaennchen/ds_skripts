// ==UserScript==
// @name         UI: BH Anzeige farbig
// @version      2.1.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_BH%20Anzeige%20farbig.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_BH%20Anzeige%20farbig.user.js
// @description  Zeigt die freie Bevölkerung farbig an
// @author       c1aas, Zareko, Strichmaennchen
// @match        https://*.die-staemme.de/game.php?*
// @grant        none
// ==/UserScript==

(() => {
    const current = document.getElementById('pop_current_label');
    const max = document.getElementById('pop_max_label');
    if (!current || !max) return;

    const used = +current.textContent;
    const capacity = +max.textContent;
    const free = capacity - used;
    const [red, orange, green] = [500, 1000, 1500].map((limit, i) => Math.min(limit, capacity * [.05, .10, .15][i]));
    const color = free <= red ? 'red' : free <= orange || free < green ? '#e67e00' : 'green';

    current.insertAdjacentHTML('beforebegin', `<span style="color:${color};white-space:nowrap">(${free})</span>&nbsp;`);
})();
