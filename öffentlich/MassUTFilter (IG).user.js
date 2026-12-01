// ==UserScript==
// @name         MassUTFilter (IG)
// @version      1.0.0
// @description  Fuegt eine Filter auf der MassenUT Seite hinzu
// @author       Osse,TheHebel97
// @match        https://*.die-staemme.de/game.php*screen=place*mode=call*
// @match        https://*.staemme.ch/game.php*screen=place*mode=call*
// ==/UserScript==

let win = typeof unsafeWindow != 'undefined' ? unsafeWindow : window;
win.$.ajaxSetup({ cache: true });
win.$.getScript('https://media.innogames.com/com_DS_DE/Scriptdatenbank/userscript_main/610_massenunterstuetzungsfilter_osse.js');
