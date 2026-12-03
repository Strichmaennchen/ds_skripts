// ==UserScript==
// @name         Auto: Scheduler
// @version      1.1.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Scheduler.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Scheduler.user.js
// @match        *://*.die-staemme.de/game.php?*&screen=place*&try=confirm
// @grant        none
// ==/UserScript==

(() => {
    const init = () => {
        const form = document.querySelector('#command-data-form');
        if (!form || form.querySelector('#CStime')) return;

        const duration = [...form.querySelectorAll('td')]
            .find(td => td.textContent.includes('Dauer:'))?.nextElementSibling?.textContent.trim()
            .split(':').map(Number) || [0, 0, 0];
        const durationMs = (duration[0] * 3600 + duration[1] * 60 + duration[2]) * 1000;
        const pad = (value, length = 2) => String(value).padStart(length, '0');
        const inputValue = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;

        form.querySelector('tbody').insertAdjacentHTML('beforeend',
            '<tr><td>Arrival:</td><td><input type="datetime-local" id="CStime" step=".001"> <button type="button" id="popupBtn" class="btn">Popup</button></td></tr>' +
            '<tr><td>Offset:</td><td><input type="number" id="CSoffset"> <button type="button" id="CSbutton" class="btn">Schedule</button></td></tr>'
        );

        const time = form.querySelector('#CStime');
        const offset = form.querySelector('#CSoffset');
        const schedule = form.querySelector('#CSbutton');
        const confirm = document.querySelector('#troop_confirm_submit');
        offset.value = localStorage.getItem('CS.offset') ?? '50';
        time.value = inputValue(new Date(Date.now() + durationMs));

        const scheduleCommand = () => {
            if (!confirm || !window.Timing) return;
            localStorage.setItem('CS.offset', offset.value || '50');
            confirm.classList.add('btn-disabled');
            schedule.disabled = true;
            const attack = new Date(time.value).getTime() - durationMs;
            const delay = Math.max(0, attack - Timing.getCurrentServerTime() + Number(offset.value || 0));
            setTimeout(() => confirm.click(), delay);
        };

        schedule.addEventListener('click', scheduleCommand);
        form.querySelector('#popupBtn').addEventListener('click', () => {
            const value = window.prompt('Ziel-Uhrzeit (HH:MM:SS oder HH:MM:SS.sss):', time.value.slice(11));
            if (value === null) return;
            const match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
            if (!match || +match[1] > 23 || +match[2] > 59 || +match[3] > 59) return window.alert('Bitte eine gültige Uhrzeit eingeben.');
            const target = new Date(time.value);
            target.setHours(+match[1], +match[2], +match[3], +(match[4] || '').padEnd(3, '0'));
            time.value = inputValue(target);
            scheduleCommand();
        });
    };

    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init, { once: true }) : init();
})();
