// ==UserScript==
// @name        Berichteübersicht - Buttons oberhalb anzeigen
// @version		1.0
// @description Zeigt die Buttons, die unterhalb der Berichteübersicht sind, auch oberhalb an.
// @author		Jummox
// @match		https://*.die-staemme.de/game.php?*screen=report*
// ==/UserScript==

let win = typeof unsafeWindow != 'undefined' ? unsafeWindow : window;
win.$.ajaxSetup({ cache: true });
win.$.getScript('https://media.innogames.com/com_DS_DE/Scriptdatenbank/userscript_main/580_berichteuebersicht_buttons_oberhalb_anzeigen_jummox.js');