// ==UserScript==
// @name         Auto: Scheduler
// @version      1.4.2
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Scheduler.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Scheduler.user.js
// @description  Ermöglicht das Versenden eines Befehls auf eine vorher definierte Ankunftszeit (verboten, bannable)
// @author       Orginalversion?, Strichmaennchen
// @match        https://*.die-staemme.de/game.php?*&screen=place*&try=confirm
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
        const body = form.querySelector('tbody');
        const table = body?.closest('table');

        if (table) table.classList.add('CS-scheduler-table');
        const style = document.createElement('style');
        style.textContent = `
            .CS-scheduler-table { width: max-content !important; min-width: 400px !important; table-layout: auto; }
            .CS-scheduler-table tr > td:first-child { width: 1%; white-space: nowrap; padding-right: 8px; }
            .CS-scheduler-row > td:last-child { display: flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
            .CS-scheduler-input { box-sizing: border-box; border: 1px solid #b9a36b; border-radius: 3px; padding: 4px 6px; background: #fffdf5; }
            .CS-scheduler-input:focus { border-color: #4b8f29; outline: 2px solid rgba(75, 143, 41, .2); }
            .CS-scheduler-input:disabled { cursor: not-allowed; opacity: .65; }
            .CS-scheduler-button { min-width: 82px; margin-left: auto; }
            .CS-scheduler-button.selected { border-color: #aaa !important; background: #c3d8b8 !important; box-shadow: none; color: #555; opacity: 1; }
            .CS-scheduler-button.selected:hover:disabled { border-color: #aaa !important; background: #c3d8b8 !important; background-image: none !important; box-shadow: none !important; color: #555 !important; opacity: 1 !important; filter: none !important; }
            .CS-reset-button { margin-left: auto; }
            #CStime, #CStext { flex: 1 1 auto; min-width: 0; }
            #CSoffset { flex: 0 0 100px; }
        `;
        document.head.append(style);

        body.insertAdjacentHTML('beforeend',
            '<tr class="CS-scheduler-row"><td>Ankunft:</td><td><input type="datetime-local" id="CStime" class="CS-scheduler-input" step=".001"> <button type="button" id="CSdateButton" class="btn CS-scheduler-button">Schedule</button></td></tr>' +
            '<tr class="CS-scheduler-row"><td>Freitext:</td><td><input type="text" id="CStext" class="CS-scheduler-input" placeholder="heute um 14:53:35"> <button type="button" id="CStextButton" class="btn CS-scheduler-button">Schedule</button></td></tr>' +
            '<tr class="CS-scheduler-row"><td>Offset:</td><td><input type="number" id="CSoffset" class="CS-scheduler-input"> ms <button type="button" id="CSresetButton" class="btn CS-reset-button">Reset</button></td></tr>'
        );

        const time = form.querySelector('#CStime');
        const text = form.querySelector('#CStext');
        const offset = form.querySelector('#CSoffset');
        const reset = form.querySelector('#CSresetButton');
        const buttons = form.querySelectorAll('#CSdateButton, #CStextButton');
        const confirm = document.querySelector('#troop_confirm_submit');
        const fields = [time, text, offset];
        let scheduleTimer = null;
        const savedOffset = localStorage.getItem('CS.offset');
        offset.value = savedOffset && savedOffset !== '0' ? savedOffset : '50';
        time.value = inputValue(new Date(Date.now() + durationMs));

        const parseText = value => {
            let match = value.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
            if (match) {
                const date = new Date(+match[3], +match[2] - 1, +match[1], +match[4], +match[5], +match[6], +(match[7] || '').padEnd(3, '0'));
                return date.getFullYear() === +match[3] && date.getMonth() === +match[2] - 1 && date.getDate() === +match[1] && date.getHours() === +match[4] && date.getMinutes() === +match[5] && date.getSeconds() === +match[6] ? date : null;
            }

            match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
            if (match) {
                const date = new Date(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6], +(match[7] || '').padEnd(3, '0'));
                return date.getFullYear() === +match[1] && date.getMonth() === +match[2] - 1 && date.getDate() === +match[3] && date.getHours() === +match[4] && date.getMinutes() === +match[5] && date.getSeconds() === +match[6] ? date : null;
            }

            match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
            if (match) {
                const date = new Date();
                date.setHours(+match[1], +match[2], +match[3], +(match[4] || '').padEnd(3, '0'));
                return +match[1] < 24 && +match[2] < 60 && +match[3] < 60 ? date : null;
            }

            match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(?:um|at)\s+(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/i);
            if (match) {
                const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6]), +(match[7] || '').padEnd(3, '0'));
                if (Number(match[4]) < 24 && Number(match[5]) < 60 && Number(match[6]) < 60) return date;
            }

            match = value.trim().toLowerCase().match(/^(heute|morgen|today|tomorrow)\s+(?:um|at)\s+(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
            if (!match) return null;
            const date = new Date();
            if (match[1] === 'morgen' || match[1] === 'tomorrow') date.setDate(date.getDate() + 1);
            date.setHours(+match[2], +match[3], +match[4], +(match[5] || '').padEnd(3, '0'));
            return date;
        };

        const showError = message => {
            if (window.UI?.ErrorMessage) window.UI.ErrorMessage(message);
            else window.alert(message);
        };

        const schedule = (arrival, selectedButton) => {
            if (!arrival || Number.isNaN(arrival.getTime()) || !confirm || !window.Timing || buttons[0].disabled || buttons[1].disabled) return;
            const serverNow = Number(window.Timing.getCurrentServerTime());
            const now = Math.max(
                Date.now(),
                Number.isFinite(serverNow) ? serverNow : 0
            );
            const attack = arrival.getTime() - durationMs;
            if (arrival.getTime() <= now || attack <= now) return showError('Die eingegebene Zeit liegt bereits in der Vergangenheit.');
            const value = Number(offset.value || 50);
            localStorage.setItem('CS.offset', value);
            selectedButton.classList.add('selected');
            buttons.forEach(button => button.disabled = true);
            fields.forEach(field => field.disabled = true);
            confirm.classList.add('btn-disabled');
            const delay = attack - (Number.isFinite(serverNow) ? serverNow : Date.now()) + value;
            scheduleTimer = setTimeout(() => {
                scheduleTimer = null;
                confirm.click();
            }, delay);
        };

        reset.addEventListener('click', () => {
            if (scheduleTimer !== null) {
                clearTimeout(scheduleTimer);
                scheduleTimer = null;
            }
            buttons.forEach(button => {
                button.disabled = false;
                button.classList.remove('selected');
            });
            fields.forEach(field => field.disabled = false);
            confirm?.classList.remove('btn-disabled');
        });

        buttons[0].addEventListener('click', () => schedule(new Date(time.value), buttons[0]));
        buttons[1].addEventListener('click', () => {
            const arrival = parseText(text.value);
            if (arrival) schedule(arrival, buttons[1]);
            else showError('Ungültiges Zeitformat.');
        });
    };

    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init, { once: true }) : init();
})();
