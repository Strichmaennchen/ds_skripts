// ==UserScript==
// @name         Smart Attack Organizer (refactored)
// @version      1.4.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Smart%20Attack%20Organizer%20(refactored).user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Smart%20Attack%20Organizer%20(refactored).user.js
// @author       Faze & Jay + refactor
// @include      https://*.die-staemme.de/**&screen=overview
// @include      https://*.die-staemme.de/**&mode=incomings*
// @include      https://*.die-staemme.de/**&screen=info_village&*
// @include      https://*.die-staemme.de/**&screen=place*
// @include      https://*.die-staemme.de/**?screen=place&t=*&village=*
// @include      https://*.die-staemme.de/**?screen=place&village=*
// @include      https://*.die-staemme.de/**?screen=overview&village=*
// @include      https://*.die-staemme.de/**?village=*&screen=overview*
// @include      https://*.die-staemme.de/**?t=*&village=*&screen=overview*
// @grant        none
// ==/UserScript==

(() => {
    "use strict";

    const $ = window.jQuery;
    if (!$) return console.warn('SAO: jQuery required');

    /* CONFIG */
    const font_size = 8;
    const attack_layout = "column"; // 'column' | 'line' | 'nothing'

    const SETTINGS = [
        // Typ of Inc
        [" | ???", "???", "white", "black" ],
        [" | [mögl.Off]", "mögl.O", "red", "white"],
        [" | [DeffDorf]", "DD", "pink", "white"],
        [" | [Fake]", "Fake", "purple", "white"],
        // Off
        [" | [unb]", "unb", "red", "white"],
        [" | [1/4]", "1/4", "red", "white"],
        [" | [1/2]", "1/2", "red", "white"],
        [" | [3/4]", "3/4", "red", "white"],
        [" | [voll]", "voll", "red", "white"],
        // Action to take
        [" | [Raus]", "Raus", "gray", "white"],
        [" | [Tabben]", "Tab", "lightblue", "black"],
        [" | [Deffen]", "Def", "blue", "white"],
        [" | [Readeln]", "Readeln", "orange", "white"],
        //
        [" | [DONE]", "DONE", "green", "white"]
    ];

    const COLORS = {
        white:  ['#ffffff','#dbdbdb'],
        black:  ['#000000','#2b2b2b'],
        red:    ['#ff0000','#ff0000'],
        pink:   ['#ff69b4','#ff69b4'],
        purple: ['#8000ff', '#9b30ff'],
        gray:   ['#adb6c6','#828891'],
        lightblue:  ['#22e5db','#0cd3c9'],
        blue:   ['#0d83dd','#0860a3'],
        orange: ['#ef8b10', '#b86105'],        
        green:  ['#31c908','#228c05'],
        // UT
        yellow: ['#ffd91c','#e8c30d'],
    };

    /* Replacement rules (tokens to remove before appending) */
    const REPLACEMENT_RULES = {
        " | ???":    [" | [mögl.Off]", " | [DeffDorf]", " | [Fake]", " | [unb]", " | [1/4]", " | [1/2]", " | [3/4]", " | [voll]"],
        " | [mögl.Off]":    [" | ???", " | [DeffDorf]", " | [Fake]"],
        " | [DeffDorf]":    [" | ???", " | [mögl.Off]", " | [Fake]", " | [unb]", " | [1/4]", " | [1/2]", " | [3/4]", " | [voll]"],
        " | [Fake]":    [" | ???", " | [mögl.Off]", " | [DeffDorf]", " | [unb]", " | [1/4]", " | [1/2]", " | [3/4]", " | [voll]"],
        //
        " | [unb]":    [" | [1/4]", " | [1/2]", " | [3/4]", " | [voll]"],
        " | [1/4]":    [" | [unb]", " | [1/2]", " | [3/4]", " | [voll]"],
        " | [1/2]":    [" | [unb]", " | [1/4]", " | [3/4]", " | [voll]"],
        " | [3/4]":    [" | [unb]", " | [1/4]", " | [1/2]", " | [voll]"],
        " | [voll]":    [" | [unb]", " | [1/4]", " | [1/2]", " | [3/4]"],
        //
        " | [Raus]":    [" | [Tabben]", " | [Deffen]", " | [Readeln]"],
        " | [Tabben]":    [" | [Raus]", " | [Deffen]", " | [Readeln]"],
        " | [Deffen]":    [" | [Raus]", " | [Tabben]", " | [Readeln]"],
        " | [Readeln]":    [" | [Raus]", " | [Tabben]", " | [Deffen]"],
        //
        " | [DONE]":    [],
    };

    /* Helpers */
    const getTop = idx => COLORS[ SETTINGS[idx][2] ]?.[0] || '#b69471';
    const getBot = idx => COLORS[ SETTINGS[idx][2] ]?.[1] || '#6c4d2d';
    const getFontColor = idx => COLORS[ SETTINGS[idx][3] ]?.[0] || '#ffffff';
    const getSize = () => font_size || 12;
    const pad = (n) => (n < 10 ? `0${n}` : `${n}`);

    function buildButtonsHtml(rowIdx) {
        return SETTINGS.map((s, idx) => {
            const icon = s[1];
            const title = s[0];
            const style = `color:${getFontColor(idx)}; font-size:${getSize()}px !important; background: linear-gradient(to bottom, ${getTop(idx)} 30%, ${getBot(idx)} 10%)`;
            // data attributes used for delegation: data-sao-row, data-sao-num
            return `<button type="button" class="sao-btn btn" data-sao-row="${rowIdx}" data-sao-num="${idx}" title="${title}" style="${style}">${icon}</button>`;
        }).join('');
    }

    function injectButtonsIntoLine(nr, lineElement) {
        const $line = $(lineElement);
        // remove previous span if present
        $line.find('.sao-button-span').remove();

        const buttonsHtml = `<span class="sao-button-span" style="float:right;">${buildButtonsHtml(nr)}</span>`;
        const quickedit = $line.find('.quickedit-content');
        if (quickedit.length) {
            quickedit.append(buttonsHtml);
        } else {
            // fallback append to the line
            $line.append(`<td class="sao-fallback">${buttonsHtml}</td>`);
        }
    }

    function isSupport(line) {
        const src = $(line).find('img:eq(0)').attr('src') || '';
        return src.indexOf('support') >= 0;
    }

    function computeSettingIndexFromName(name) {
        const words = name.trim().split(/\s+/);
        const lastWord = words[words.length - 1] || '';
        const buttonNames = SETTINGS.map(x => x[0].replace('| ','').replace(' ',''));
        const idx = buttonNames.indexOf(lastWord);
        return idx !== -1 ? idx : false;
    }

    function applyRowColor($line, settingIndex) {
        const colorCode = settingIndex !== false ? SETTINGS[settingIndex][2] : 'black';
        const color = COLORS[colorCode]?.[1] || '#6c4d2d';
        if (attack_layout === 'line') {
            $line.find('td').attr('style', `background: ${color} !important;`);
            $line.find('a:eq(0)').css({ color: 'white', textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' });
        } else if (attack_layout === 'column') {
            $line.find('td:eq(0)').attr('style', `background: ${color} !important;`);
            $line.find('a:eq(0)').css({ color: 'white', textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' });
        }
    }

    /* Wait for quickedit input to appear (polling) */
    function waitForQuickeditInput($line, timeout = 1000) {
        return new Promise((resolve, reject) => {
            const start = Date.now();
            const check = () => {
                const $input = $line.find('input[type="text"]');
                if ($input.length) return resolve($input);
                if (Date.now() - start > timeout) return reject(new Error('quickedit input not found'));
                setTimeout(check, 30);
            };
            check();
        });
    }

    /* Perform rename using robust sequence:
     1) click rename-icon
     2) wait for quickedit input
     3) set value according to rules
     4) click confirm button (input[type=button]) or send Enter
  */
    async function performRenameForLine($line, nameToAppend) {
        // trigger edit UI
        const $rename = $line.find('.rename-icon');
        if (!$rename.length) return Promise.reject(new Error('rename-icon not found'));
        $rename.click();

        try {
            const $input = await waitForQuickeditInput($line, 1200);
            const cur = $input.val() || '';
            // If token is pipe-style, apply replacement rules
            if (nameToAppend.trim().startsWith('|') || nameToAppend.startsWith(' |')) {
                const ruleList = REPLACEMENT_RULES[nameToAppend] || [];
                let replaced = cur;
                for (const token of ruleList) replaced = replaced.replace(token, '');
                replaced = replaced.replace(nameToAppend, '');
                $input.val(replaced + nameToAppend);
            } else {
                // standard: keep first word then append tag
                const base = cur.split(' ')[0] || cur;
                $input.val(base + ' ' + nameToAppend);
            }

            // confirm
            const $btn = $line.find('input[type="button"]');
            if ($btn.length) {
                $btn.click();
            } else {
                // fallback: send Enter key event
                $input.trigger($.Event('keydown', { key: 'Enter', which: 13 }));
            }

            // wait a short while for DOM to update then return
            await new Promise(res => setTimeout(res, 150));
            return true;
        } catch (err) {
            console.warn('SAO rename failed', err);
            return false;
        }
    }

    /* Event delegation handler for injected buttons
     We use a single delegated listener on document to survive DOM replacements.
  */
    $(document).on('click', '.sao-btn', async function (ev) {
        ev.preventDefault();
        const $btn = $(this);
        const rowIdx = $btn.attr('data-sao-row');
        const num = Number($btn.attr('data-sao-num'));
        const $line = $(`[data-id="${rowIdx}"]`).closest('.command-row, tr'); // try to find original line by data-id or fallback
        // Fallback: if we can't find by data-id, derive the .sao-button-span ancestor's quickedit container
        let $targetLine = $line;
        if (!$targetLine.length) {
            const $span = $btn.closest('.sao-button-span');
            $targetLine = $span.closest('.command-row, tr, .quickedit');
        }
        if (!$targetLine.length) return console.warn('SAO: target line not found for button');

        const nameToAppend = SETTINGS[num][0];

        // perform robust rename sequence
        const ok = await performRenameForLine($targetLine, nameToAppend);
        // reinject buttons because quickedit may have replaced DOM
        // use a small timeout to let the UI settle
        setTimeout(() => {
            // try to determine an index for reinjection: prefer data-id attribute (the command id)
            let idxKey = $targetLine.find('.quickedit').attr('data-id') || rowIdx || Date.now();
            injectButtonsIntoLine(idxKey, $targetLine[0]);
        }, 200);
    });

    /* Process rows - two flows: overview (command-list) and incomings table */
    function processOverviewRows() {
        $('#commands_incomings .command-row').each(function(nr, line) {
            if (isSupport(line)) return;
            injectButtonsIntoLine(nr, line);
            const name = $.trim($(line).find('.quickedit-label').text() || '');
            const settingIndex = computeSettingIndexFromName(name);
            applyRowColor($(line), settingIndex);
        });
    }

    function processIncomingsTable() {
        const table = document.querySelector("#incomings_table");
        if (!table) return;
        // preserve original behavior: clone last row to top if existed previously
        const lastRow = table.rows[table.rows.length - 1];
        if (lastRow) {
            const newRow = document.createElement("tr");
            newRow.innerHTML = lastRow.innerHTML;
            table.insertBefore(newRow, table.firstChild);
        }

        $('#incomings_table tr.nowrap').each(function(nr, line) {
            if (isSupport(line)) {
                // color support rows specially
                const $line = $(line);
                const color = COLORS['yellow']?.[1] || '#e8c30d';
                if (attack_layout === 'line') $line.find('td').attr('style', `background: ${color} !important;`);
                else $line.find('td:eq(0)').attr('style', `background: ${color} !important;`);
                $line.find('a:eq(0)').css({ color: 'white', textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' });
                return;
            }

            injectButtonsIntoLine(nr, line);
            const name = $.trim($(line).find('.quickedit-label').text() || '');
            const settingIndex = computeSettingIndexFromName(name);
            applyRowColor($(line), settingIndex);
        });
    }

    function init() {
        ['red','yellow','white','black'].forEach(c => {
            if (!COLORS[c]) {
                console.error('SAO: missing color', c);
                throw new Error('missing color: ' + c);
            }
        });

        if (location.href.indexOf("screen=overview_villages") === -1 &&
            location.href.indexOf("mode=incomings&subtype=attacks") === -1) {
            processOverviewRows();
        } else {
            processIncomingsTable();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // small API for debug
    window.SAO = {
        injectIntoLine: injectButtonsIntoLine,
        rebuild: init
    };

})();
