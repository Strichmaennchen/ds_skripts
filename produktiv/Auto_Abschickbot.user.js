// ==UserScript==
// @name         Auto: Abschickbot
// @namespace    auto-abschickbot
// @version      1.0.31
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Abschickbot.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Abschickbot.user.js
// @description  Plant DSU-Befehle und löst die finale Spielbestätigung automatisch aus.
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @match        https://*.die-staemme.de/game.php*
// @run-at       document-end
// @grant        none
// @noframes
// ==/UserScript==

(() => {
	'use strict';

	const TYPE_ACTION_MAP = [
		[['attack', 'angriff', 'offensiv'], 'inc'],
		[['conquest', 'eroberung'], 'inc'],
		[['fake'], 'inc'],
		[['wallbreaker', 'wallbrecher', 'mauerbrecher'], 'inc'],
		[['blue dot', 'blauer punkt'], 'inc'],
		[['green dot', 'grüner punkt'], 'inc'],
		[['red dot', 'roter punkt'], 'inc'],
		[['support', 'unterstützung'], 'ut'],
		[['long-term support (lts)', 'stand unterstützung', 'stand-unterstützung'], 'ut'],
		[['fast support', 'schnelle unterstützung'], 'ut'],
		[['fake support', 'fake unterstützung'], 'ut']
	];

	function getActionForType(type) {
		const typeKey = type.trim().toLowerCase();
		return TYPE_ACTION_MAP.find(([names]) => names.includes(typeKey))?.[1] ?? null;
	}

	const BUILDING_NAMES = {
		main: ['hauptgebäude', 'headquarters', 'village headquarters'],
		barracks: ['kaserne', 'barracks'],
		stable: ['stall', 'stable'],
		garage: ['werkstatt', 'workshop'],
		snob: ['adelshof', 'academy'],
		smith: ['schmiede', 'smithy'],
		place: ['versammlungsplatz', 'rally point'],
		market: ['marktplatz', 'market'],
		wood: ['holzfällerlager', 'holzfäller', 'timber camp'],
		stone: ['lehmgrube', 'clay pit'],
		iron: ['eisenmine', 'iron mine'],
		farm: ['bauernhof', 'farm'],
		storage: ['speicher', 'warehouse'],
		wall: ['wall'],
		hide: ['versteck', 'hiding place'],
		statue: ['statue'],
		church: ['kirche', 'church'],
		church_f: ['erste kirche', 'first church'],
		watchtower: ['wachturm', 'watchtower'],
	};

	function getBuildingTarget(cell) {
		const image = cell?.querySelector('img');
		const src = image?.getAttribute('src') || '';
		const icon = src.match(/\/buildings\/(?:[^/?#]+\/)*([^/?#.]+)\.[^/?#]+/i)?.[1]?.toLowerCase();
		const name = (image?.getAttribute('data-content') || cell?.textContent || '').trim().toLowerCase();
		if (icon && Object.prototype.hasOwnProperty.call(BUILDING_NAMES, icon)) return icon;
		return Object.entries(BUILDING_NAMES).find(([, names]) => names.includes(name))?.[0] || null;
	}

	function isCatapultCell(cell) {
		const image = cell?.querySelector('img');
		const src = image?.getAttribute('src') || '';
		const name = (image?.getAttribute('data-content') || cell?.textContent || '').trim().toLowerCase();
		return /(?:^|\/)(?:unit_)?catapult\.[^/?#]+(?:[?#]|$)/i.test(src) || ['catapult', 'katapult'].includes(name);
	}

	const SETTINGS_KEY = 'auto-abschickbot:settings';
	const RUNNING_STORAGE_PREFIX = 'auto-abschickbot:running:';
	const AUTO_SEND_STORAGE_PREFIX = 'auto-abschickbot:auto-send:';
	const PROCESSED_STORAGE_PREFIX = 'auto-abschickbot:processed:';
	const GAME_COMMAND_KEY = 'auto-abschickbot:game-command';
	const DEFAULTS = { clickBeforeSeconds: 30, dsPageTimeoutSeconds: 5, sendOffsetMs: 50, sendExpired: false, sendCondition: 'unchecked' };
	const PAGE_LOAD_BUFFER_SECONDS = 5;
	const SERVER_CLOCK_RETRY_MS = 250;
	const MAX_SERVER_CLOCK_DISPLAY_DIFFERENCE_MS = 2000;
	const EXPIRED_LAUNCH_INTERVAL_MS = 1000;
	const CLOSE_TAB_DELAY_MS = 3000;

	const readSettings = () => {
		try {
			const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
			return {
				clickBeforeSeconds: clamp(value.clickBeforeSeconds, 0, 3600, DEFAULTS.clickBeforeSeconds),
				dsPageTimeoutSeconds: clamp(value.dsPageTimeoutSeconds, 1, 600, DEFAULTS.dsPageTimeoutSeconds),
				sendOffsetMs: clamp(value.sendOffsetMs, -10000, 10000, DEFAULTS.sendOffsetMs),
				sendExpired: value.sendExpired === true,
				sendCondition: value.sendCondition === 'checked' ? 'checked' : 'unchecked'
			};
		} catch {
			return { ...DEFAULTS };
		}
	};

	function clamp(value, min, max, fallback) {
		const number = Number.parseInt(value, 10);
		return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
	}

	function formatDuration(milliseconds) {
		const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
		const hours = Math.floor(seconds / 3600);
		const minutes = Math.floor(seconds % 3600 / 60);
		return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
	}

	function formatSeconds(milliseconds) {
		const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
		return `${seconds} ${seconds === 1 ? 'Sekunde' : 'Sekunden'}`;
	}

	function wallTime(year, month, day, hour, minute, second, millisecond = 0) {
		const value = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
		const date = new Date(value);
		return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
			date.getUTCDate() === day && date.getUTCHours() === hour &&
			date.getUTCMinutes() === minute && date.getUTCSeconds() === second &&
			date.getUTCMilliseconds() === millisecond ? value : NaN;
	}

	function parsePlanWallTime(value) {
		const match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/);
		return match ? wallTime(Number(match[3]), Number(match[2]), Number(match[1]), Number(match[4]),
			Number(match[5]), Number(match[6] || 0), Number((match[7] || '').padEnd(3, '0'))) : NaN;
	}

	function readServerWallTime() {
		const date = document.getElementById('serverDate')?.textContent.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
		const time = document.getElementById('serverTime')?.textContent.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
		return date && time ? wallTime(Number(date[3]), Number(date[2]), Number(date[1]),
			Number(time[1]), Number(time[2]), Number(time[3])) : NaN;
	}

	function getCommandWallTime(command) {
		if (Number.isFinite(command.sendWallTime)) return command.sendWallTime;
		const date = new Date(command.sendAt);
		return wallTime(date.getFullYear(), date.getMonth() + 1, date.getDate(),
			date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
	}

	function getLaunchAt(sendAt, settings) {
		const leadSeconds = Math.max(
			settings.clickBeforeSeconds,
			2 * settings.dsPageTimeoutSeconds + PAGE_LOAD_BUFFER_SECONDS + Math.max(0, -settings.sendOffsetMs / 1000)
		);
		return sendAt - leadSeconds * 1000;
	}

	function runGamePageHelper() {
		let command;
		try {
			const fragment = new URLSearchParams(location.hash.slice(1));
			const encoded = fragment.get('auto-abschickbot');
			if (encoded) {
				command = JSON.parse(encoded);
				sessionStorage.setItem(GAME_COMMAND_KEY, JSON.stringify(command));
				history.replaceState(null, '', location.pathname + location.search);
			} else {
				command = JSON.parse(sessionStorage.getItem(GAME_COMMAND_KEY) || 'null');
			}
		} catch (error) {
			console.error('Auto Abschickbot: Spielbefehl konnte nicht gelesen oder gespeichert werden.', error);
			return;
		}

		if (command?.sendAttempted === true) {
			const message = document.createElement('div');
			message.setAttribute('role', 'status');
			message.style.cssText = 'position:fixed;top:72px;right:12px;z-index:99999;max-width:350px;padding:14px;background:#f7f8f6;border:1px solid #d6ddd4;border-radius:12px;color:#202a23;font:13px Verdana,sans-serif;';
			message.textContent = 'Versandklick ausgelöst, Versand nicht geprüft. Tab schließt in 3 Sekunden.';
			document.body.appendChild(message);
			setTimeout(() => {
				window.close();
				setTimeout(() => {
					message.textContent = 'Tab konnte nicht geschlossen werden. Versand prüfen und Tab manuell schließen.';
				}, 250);
			}, CLOSE_TAB_DELAY_MS);
			return;
		}

		if (!command || !Number.isFinite(command.sendAt) || !['inc', 'ut'].includes(command.action)) return;
		if (!Number.isFinite(command.dsPageTimeoutSeconds)) {
			console.error('Auto Abschickbot: Ungültiger DS-Seiten-Timeout im Spielbefehl.');
			return;
		}
		const pageTimeoutMs = Math.max(1, command.dsPageTimeoutSeconds) * 1000;
		const form = document.getElementById('command-data-form');
		if (!form) return;

		const pageUrl = new URL(location.href);
		const pageTarget = pageUrl.searchParams.get('target') || form.querySelector('.village_anchor')?.dataset.id;
		const pageVillage = pageUrl.searchParams.get('village') || form.querySelector('input[name="source_village"]')?.value;
		if ((command.targetId && pageTarget && command.targetId !== String(pageTarget)) ||
			(command.sourceVillage && pageVillage && command.sourceVillage !== String(pageVillage))) return;

		const style = document.createElement('style');
		style.textContent = `
			#auto-abschickbot-game-panel {
				position: fixed; top: 72px; right: 12px; z-index: 99999;
				width: min(350px, calc(100vw - 24px)); padding: 14px; box-sizing: border-box;
				background: #f7f8f6; border: 1px solid #d6ddd4; border-radius: 12px;
				box-shadow: 0 8px 28px #17251d30; color: #202a23; font: 13px Verdana, sans-serif;
			}
			#auto-abschickbot-game-panel .header { display: flex; align-items: center; gap: 10px; }
			#auto-abschickbot-game-panel .icon { display: grid; place-items: center; flex: 0 0 34px; width: 34px; height: 34px; border-radius: 9px; background: #e7ece7; color: #286342; font-size: 19px; font-weight: bold; }
			#auto-abschickbot-game-panel .heading { flex: 1; min-width: 0; }
			#auto-abschickbot-game-panel .eyebrow { color: #68756c; font-size: 10px; text-transform: uppercase; }
			#auto-abschickbot-game-panel h3 { margin: 2px 0 0; padding: 0; border: 0; background: none; color: #202a23; font: 700 16px Verdana, sans-serif; }
			#auto-abschickbot-game-panel .badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 20px; background: #dcefe1; color: #17623a; font-size: 11px; font-weight: 700; white-space: nowrap; }
			#auto-abschickbot-game-panel .dot { width: 7px; height: 7px; border-radius: 50%; background: #178044; }
			#auto-abschickbot-game-panel .details { display: grid; gap: 9px; margin-top: 12px; }
			#auto-abschickbot-game-panel .action { overflow-wrap: anywhere; color: #46534a; line-height: 1.4; }
			#auto-abschickbot-game-panel .timing { padding: 8px 9px; border-left: 3px solid #748575; border-radius: 4px; background: #edf0ec; line-height: 1.4; overflow-wrap: anywhere; }
			#auto-abschickbot-game-panel .timing:empty { display: none; }
			#auto-abschickbot-game-panel .note { color: #68756c; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
		`;
		document.head.appendChild(style);

		const panel = document.createElement('aside');
		panel.id = 'auto-abschickbot-game-panel';
		panel.setAttribute('aria-label', 'Abschickbot auf der Spielseite');
		panel.innerHTML = `
			<header class="header">
				<span class="icon" aria-hidden="true">↗</span>
				<div class="heading"><span class="eyebrow">DS Ultimate</span><h3>Abschickbot</h3></div>
				<span class="badge"><span class="dot"></span>Spielseite</span>
			</header>
			<div class="details">
				<div class="action"></div>
				<div class="timing" role="status" aria-live="polite"></div>
				<div class="note"></div>
			</div>
		`;
		const action = panel.querySelector('.action');
		action.textContent = `Typ: ${command.type} → ${command.action === 'inc' ? 'Angriff' : 'Unterstützung'}`;
		const timing = panel.querySelector('.timing');
		const note = panel.querySelector('.note');
		note.textContent = 'Versandklick erfolgt automatisch nach der Wartezeit.';
		document.body.appendChild(panel);

		const isConfirmPage = new URLSearchParams(location.search).get('try') === 'confirm';
		if (isConfirmPage) {
			const submit = document.getElementById('troop_confirm_submit');
			if (!submit) return;

			const selectBuilding = () => {
				if (!command.buildingTarget) return true;
				const select = form.querySelector('#place_confirm_catapult_target select[name="building"]');
				const option = select && [...select.options].find(item => item.value === command.buildingTarget && !item.disabled && !item.parentElement.disabled);
				if (!select || select.disabled || !option || Number(form.querySelector('input[name="catapult"]')?.value) <= 0 ||
					!Number.isFinite(Number(form.querySelector('input[name="catapult"]')?.value))) {
					timing.textContent = `Katapultziel „${command.type}“ oder Katapulte nicht verfügbar. Kein automatischer Versand; bitte prüfen.`;
					console.error('Auto Abschickbot: Katapultziel oder Katapulte auf der Bestätigungsseite nicht verfügbar.', command.buildingTarget);
					return false;
				}
				if (select.value !== option.value) {
					select.value = option.value;
					select.dispatchEvent(new Event('change', { bubbles: true }));
				}
				if (select.value !== option.value) {
					timing.textContent = `Katapultziel „${command.type}“ konnte nicht gesetzt werden. Kein automatischer Versand; bitte prüfen.`;
					console.error('Auto Abschickbot: Katapultziel konnte nicht gesetzt werden.', command.buildingTarget);
					return false;
				}
				return true;
			};
			if (!selectBuilding()) return;
			if (command.buildingTarget) note.textContent += ` Katapultziel: ${command.type}.`;

			const offsetMs = clamp(command.sendOffsetMs, -10000, 10000, DEFAULTS.sendOffsetMs);
			const pageReadyAt = performance.now() + pageTimeoutMs;
			let finished = false;
			let sendAttempted = false;
			let sendTimer;
			let countdownTimer;
			let deadline = null;
			let clockErrorLogged = false;
			const getRemaining = () => {
				let serverNow;
				try {
					const raw = window.Timing?.getCurrentServerTime?.();
					serverNow = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
				} catch (error) {
					if (!clockErrorLogged) console.warn('Auto Abschickbot: Serverzeit konnte nicht gelesen werden.', error);
					clockErrorLogged = true;
					return null;
				}
				const date = new Date(serverNow);
				const clockWallTime = wallTime(date.getFullYear(), date.getMonth() + 1, date.getDate(),
					date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
				const displayedTime = readServerWallTime();
				if (!Number.isFinite(serverNow) || serverNow < 100000000000 ||
					!Number.isFinite(displayedTime) || !Number.isFinite(clockWallTime) ||
					Math.abs(clockWallTime - displayedTime) > MAX_SERVER_CLOCK_DISPLAY_DIFFERENCE_MS) {
					return null;
				}
				clockErrorLogged = false;
				return Math.max(pageReadyAt - performance.now(), command.sendAt - serverNow + offsetMs);
			};
			const finishCommand = () => {
				try {
					sessionStorage.setItem(GAME_COMMAND_KEY, JSON.stringify({ sendAttempted: true }));
				} catch (error) {
					timing.textContent = 'Befehlsstatus konnte nicht gespeichert werden. Kein automatischer Versand; bitte prüfen.';
					console.error('Auto Abschickbot: Spielbefehl konnte nicht abgeschlossen werden.', error);
					return false;
				}
				sendAttempted = true;
				finished = true;
				clearTimeout(sendTimer);
				clearInterval(countdownTimer);
				timing.textContent = 'Versandklick wird ausgelöst. Tab schließt nach dem Seitenwechsel.';
				setTimeout(() => {
					timing.textContent = 'Kein Seitenwechsel. Versand und Fehlermeldungen prüfen.';
				}, CLOSE_TAB_DELAY_MS);
				return true;
			};
			const sendWhenReady = () => {
				if (finished) return;
				const remaining = getRemaining();
				if (remaining === null) {
					deadline = null;
					timing.textContent = 'Serverzeit fehlt oder stimmt nicht mit der Anzeige überein. Kein automatischer Versand; Uhr und Zeitzone prüfen.';
					sendTimer = setTimeout(sendWhenReady, SERVER_CLOCK_RETRY_MS);
					return;
				}
				if (remaining > 0) {
					deadline = performance.now() + remaining;
					timing.textContent = `Abschicken in ${formatSeconds(remaining)} (Serverzeit).`;
					sendTimer = setTimeout(sendWhenReady, Math.min(remaining, 2147483647));
					return;
				}
				if (!submit.isConnected || submit.disabled) {
					finished = true;
					clearInterval(countdownTimer);
					timing.textContent = 'Versandbutton fehlt oder ist deaktiviert. Bitte prüfen.';
					console.error('Auto Abschickbot: Versandbutton nicht verfügbar oder deaktiviert.');
					return;
				}
				if (!selectBuilding()) {
					finished = true;
					clearInterval(countdownTimer);
					return;
				}
				if (!finishCommand()) {
					finished = true;
					clearInterval(countdownTimer);
					return;
				}
				submit.click();
			};
			form.addEventListener('submit', event => {
				const remaining = getRemaining();
				if (!sendAttempted && (remaining === null || remaining > 0)) {
					event.preventDefault();
					event.stopImmediatePropagation();
				} else if (!sendAttempted) {
					if (!finishCommand()) {
						event.preventDefault();
						event.stopImmediatePropagation();
						finished = true;
						clearTimeout(sendTimer);
						clearInterval(countdownTimer);
					}
				}
			}, true);
			countdownTimer = setInterval(() => {
				if (deadline !== null) timing.textContent = `Abschicken in ${formatSeconds(deadline - performance.now())} (Serverzeit).`;
			}, 250);
			sendWhenReady();
			return;
		}

		const isFake = typeof command.type === 'string' && command.type.trim().toLowerCase() === 'fake';
		const applyFakeTemplate = () => {
			const templates = window.TroopTemplates;
			const template = templates?.current?.fake;
			const templateField = form.querySelector('#template_id');
			const unitInputs = [...form.querySelectorAll('input[id^="unit_input_"]')];
			const expectedUnits = new Map();
			if (template && (Array.isArray(template.use_all) || typeof template.use_all === 'string')) {
				for (const input of unitInputs) {
					const unit = input.id.slice('unit_input_'.length);
					if (template[unit] == null) {
						if (input.value.trim() && Number(input.value) !== 0) return 'Zusätzliche Truppen außerhalb der Fake-Vorlage eingetragen.';
						continue;
					}
					const amount = Number(template[unit]);
					const allCount = Number(input.getAttribute('data-all-count'));
					if (!Number.isInteger(amount) ||
						((amount < 0 || template.use_all.includes(unit)) &&
							(!input.hasAttribute('data-all-count') || !Number.isInteger(allCount) || allCount < 0))) {
						return 'Ungültige Truppenwerte in der Fake-Vorlage.';
					}
					expectedUnits.set(input, template.use_all.includes(unit) ? allCount : amount < 0 ? Math.max(0, allCount + amount) : amount);
				}
			}
			if (!templateField || typeof templates?.useTemplate !== 'function' ||
				!unitInputs.length || !expectedUnits.size ||
				![...expectedUnits.values()].some(amount => amount > 0)) {
				return 'Fake-Vorlage oder Truppen noch nicht verfügbar.';
			}
			try {
				templates.useTemplate('fake');
			} catch (error) {
				return `Fake-Vorlage nicht anwendbar: ${error instanceof Error ? error.message : String(error)}.`;
			}
			if (templateField.value !== 'fake' || [...expectedUnits].some(([input, amount]) => Number(input.value) !== amount)) {
				return 'Fake-Vorlage unvollständig gesetzt.';
			}
			return null;
		};

		const pageReadyAt = performance.now() + pageTimeoutMs;
		const serverNow = readServerWallTime();
		if (Number.isFinite(serverNow) && serverNow + 2 * pageTimeoutMs > getCommandWallTime(command)) {
			note.textContent = 'Warnung: Zu wenig Zeit für beide Seiten-Timeouts.';
			console.warn('Auto Abschickbot: Für beide Seiten-Wartezeiten reicht die Zeit bis zur Sendzeit nicht mehr aus.');
		}
		let lastFakeError = null;
		const advanceToConfirmation = () => {
			const fakeError = isFake ? applyFakeTemplate() : null;
			const remaining = pageReadyAt - performance.now();
			if (fakeError) {
				if (fakeError !== lastFakeError) console.warn(`Auto Abschickbot: ${fakeError}`);
				lastFakeError = fakeError;
				const timeoutStatus = remaining > 0 ? ` Timeout: noch ${formatSeconds(remaining)}.` : '';
				const currentServerTime = readServerWallTime();
				const lateWarning = Number.isFinite(currentServerTime) && currentServerTime + pageTimeoutMs > getCommandWallTime(command) ? ' Sendzeit möglicherweise nicht erreichbar.' : '';
				timing.textContent = `${fakeError} Neuer Versuch; kein Versand ohne gültige Vorlage.${timeoutStatus}${lateWarning}`;
				setTimeout(advanceToConfirmation, 250);
				return;
			}
			lastFakeError = null;
			if (remaining > 0) {
				timing.textContent = `Seiten-Timeout: noch ${formatSeconds(remaining)}. Sendzeit: ${new Date(command.sendAt).toLocaleString('de-DE')}.`;
				setTimeout(advanceToConfirmation, Math.min(remaining, 250));
				return;
			}

			const expectedButton = document.getElementById(command.action === 'inc' ? 'target_attack' : 'target_support');
			if (!expectedButton || expectedButton.disabled) {
				timing.textContent = 'Spielbutton fehlt oder ist deaktiviert. Neuer Versuch läuft.';
				setTimeout(advanceToConfirmation, 250);
				return;
			}
			expectedButton.style.outline = '3px solid #526b2d';
			expectedButton.style.outlineOffset = '2px';
			timing.textContent = 'Timeout abgelaufen. Bestätigungsseite wird geöffnet.';
			expectedButton.click();
		};
		advanceToConfirmation();
	}

	function runPlanner() {
		const table = document.getElementById('ap-table');
		if (!table) return;

		const settings = readSettings();
		const plannerId = location.pathname.match(/attackPlanner\/(\d+)/)?.[1] || location.pathname;
		const runningKey = RUNNING_STORAGE_PREFIX + plannerId;
		let queue = [];
		let pendingCommand = null;
		let timer = null;
		let running = false;
		let lastExpiredLaunchAt = -Infinity;
		let planReady = false;
		let storageError = false;
		let notifyingDsu = false;
		let desiredRunning = false;
		let lockController = null;
		let releaseLock = null;
		let lockGeneration = 0;

		const releaseExecution = () => {
			lockGeneration++;
			lockController?.abort();
			lockController = null;
			releaseLock?.();
			releaseLock = null;
		};

		const style = document.createElement('style');
		const styleNonce = document.querySelector('script[nonce]')?.nonce;
		if (styleNonce) style.nonce = styleNonce;
		style.textContent = `
			#auto-abschickbot-panel {
				position: fixed; left: 16px; top: 76px; transform: none; z-index: 99999;
				width: min(350px, calc(100vw - 32px)); padding: 14px; box-sizing: border-box;
				background: #f7f8f6; border: 1px solid #d6ddd4; border-radius: 12px;
				box-shadow: 0 8px 28px #17251d30; color: #202a23; font: 13px Verdana, sans-serif;
				transition: width .18s ease, padding .18s ease;
			}
			#auto-abschickbot-panel .header { display: flex; align-items: center; gap: 10px; }
			#auto-abschickbot-panel .heading { flex: 1; min-width: 0; }
			#auto-abschickbot-panel .eyebrow { color: #68756c; font-size: 10px; text-transform: uppercase; }
			#auto-abschickbot-panel h3 { margin: 2px 0 0; font-size: 16px; }
			#auto-abschickbot-panel .status-badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 20px; background: #e8ebe8; color: #46534a; font-size: 11px; font-weight: 700; white-space: nowrap; }
			#auto-abschickbot-panel .status-dot { width: 7px; height: 7px; border-radius: 50%; background: #68756c; }
			#auto-abschickbot-panel .status-badge[data-running="true"] { background: #dcefe1; color: #17623a; }
			#auto-abschickbot-panel .status-badge[data-running="true"] .status-dot { background: #178044; }
			#auto-abschickbot-toggle { position: relative; display: grid; place-items: center; flex: 0 0 34px; width: 34px; height: 34px; border: 0; border-radius: 9px; background: #e7ece7; color: #304337; cursor: pointer; }
			#auto-abschickbot-toggle:hover { background: #dce5dc; }
			#auto-abschickbot-toggle > i { display: grid; place-items: center; width: 20px; height: 20px; font-size: 0; }
			#auto-abschickbot-toggle > i > svg { display: block; width: 20px; height: 20px; fill: currentColor; }
			#auto-abschickbot-toggle::after { content: ''; position: absolute; right: -2px; bottom: -2px; width: 9px; height: 9px; border: 2px solid #f7f8f6; border-radius: 50%; background: #68756c; }
			#auto-abschickbot-toggle[data-running="true"]::after { background: #178044; }
			#auto-abschickbot-body { margin-top: 12px; }
			#auto-abschickbot-status { min-height: 32px; margin-bottom: 10px; padding: 8px 9px; border-left: 3px solid #748575; border-radius: 4px; background: #edf0ec; line-height: 1.4; }
			#auto-abschickbot-panel .settings { display: grid; grid-template-columns: 1fr 86px; align-items: center; gap: 8px; }
			#auto-abschickbot-panel label { line-height: 1.3; }
			#auto-abschickbot-panel input { width: 100%; padding: 6px 7px; box-sizing: border-box; border: 1px solid #c8d0c8; border-radius: 6px; background: #fff; color: #202a23; font: inherit; }
			#auto-abschickbot-panel input[type="checkbox"] { width: 16px; height: 16px; justify-self: start; accent-color: #286342; }
			#auto-abschickbot-panel select { width: 100%; padding: 6px 7px; box-sizing: border-box; border: 1px solid #c8d0c8; border-radius: 6px; background: #fff; color: #202a23; font: inherit; }
			#auto-abschickbot-panel input:focus { outline: 2px solid #6c9577; outline-offset: 1px; }
			#auto-abschickbot-panel .actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin-top: 12px; }
			#auto-abschickbot-panel .actions button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 34px; padding: 6px 9px; border: 1px solid #cbd4cb; border-radius: 7px; background: #fff; color: #334138; font: 700 12px Verdana, sans-serif; cursor: pointer; }
			#auto-abschickbot-panel .actions button:hover:not(:disabled) { background: #eef2ee; }
			#auto-abschickbot-panel .actions button:disabled { opacity: .42; cursor: not-allowed; }
			#auto-abschickbot-panel #auto-abschickbot-start { border-color: #286342; background: #286342; color: #fff; }
			#auto-abschickbot-panel #auto-abschickbot-start:hover:not(:disabled) { background: #1d5034; }
			#auto-abschickbot-panel #auto-abschickbot-restart { border-color: #9caa9e; }
			#auto-abschickbot-panel #auto-abschickbot-reset { border-color: #a57a43; }
			#auto-abschickbot-panel #auto-abschickbot-open-now { grid-column: span 2; border-color: #286342; }
			#auto-abschickbot-open-now[hidden] { display: none !important; }
			#ap-table th[data-auto-send-header], #ap-table td[data-auto-send-cell] { min-width: 82px; width: 82px; text-align: center; }
			#ap-table td[data-auto-send-cell] input { width: 16px; height: 16px; cursor: pointer; accent-color: #286342; }
			#ap-table td[data-auto-send-cell] .auto-send-status { display: inline-block; margin-left: 8px; font-size: 16px; font-weight: bold; }
			#ap-table td[data-auto-send-cell] .auto-send-status[data-sent="true"] { color: #178044; }
			#ap-table td[data-auto-send-cell] .auto-send-status[data-sent="false"] { color: #c62828; }
			#auto-abschickbot-panel.is-collapsed { width: 50px; padding: 0; border: 0; background: transparent; box-shadow: none; }
			#auto-abschickbot-panel.is-collapsed .header { display: block; }
			#auto-abschickbot-panel.is-collapsed .heading,
			#auto-abschickbot-panel.is-collapsed .status-badge,
			#auto-abschickbot-panel.is-collapsed #auto-abschickbot-body { display: none; }
			#auto-abschickbot-panel.is-collapsed #auto-abschickbot-toggle { width: 46px; height: 46px; border: 1px solid #d6ddd4; border-radius: 50%; background: #f7f8f6; box-shadow: 0 5px 18px #17251d35; }
		`;
		document.head.appendChild(style);

		const panel = document.createElement('section');
		panel.id = 'auto-abschickbot-panel';
		panel.innerHTML = `
			<header class="header">
				<button id="auto-abschickbot-toggle" type="button" aria-label="Abschickbot minimieren" title="Abschickbot minimieren"><i class="fa-solid fa-paper-plane" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"></path></svg></i></button>
				<div class="heading"><span class="eyebrow">DS Ultimate</span><h3>Abschickbot</h3></div>
				<span id="auto-abschickbot-badge" class="status-badge" data-running="false"><span class="status-dot"></span><span id="auto-abschickbot-state">Gestoppt</span></span>
			</header>
			<div id="auto-abschickbot-body">
				<div id="auto-abschickbot-status" role="status" aria-live="polite"></div>
				<div class="settings">
					<label for="auto-abschickbot-before" title="Bei Bedarf früher: zweimal DS-Timeout plus 5 Sekunden Ladepuffer.">Sekunden vor Sendtime öffnen</label>
					<input id="auto-abschickbot-before" type="number" min="0" max="3600" step="1">
					<label for="auto-abschickbot-timeout">Timeout auf DS-Seite (Sekunden)</label>
					<input id="auto-abschickbot-timeout" type="number" min="1" max="600" step="1">
					<label for="auto-abschickbot-offset" title="Wie im Scheduler: positiver Wert verzögert den Klick nach der Sendzeit.">Versatz beim Absenden (ms)</label>
					<input id="auto-abschickbot-offset" type="number" min="-10000" max="10000" step="1">
					<label for="auto-abschickbot-expired" title="Abgelaufene Befehle mit mindestens einer Sekunde Abstand öffnen.">Abgelaufene senden?</label>
					<input id="auto-abschickbot-expired" type="checkbox">
					<label for="auto-abschickbot-condition">Befehle senden, wenn</label>
					<select id="auto-abschickbot-condition">
						<option value="unchecked">unchecked</option>
						<option value="checked">checked</option>
					</select>
				</div>
				<div class="actions">
					<button id="auto-abschickbot-start" type="button"><i class="fas fa-play"></i><span>Start</span></button>
					<button id="auto-abschickbot-stop" type="button"><i class="fas fa-stop"></i><span>Stopp</span></button>
					<button id="auto-abschickbot-restart" type="button"><i class="fas fa-rotate-right"></i><span>Neustart</span></button>
					<button id="auto-abschickbot-reset" type="button"><i class="fas fa-trash-can-arrow-up"></i><span>Zurücksetzen und Beenden</span></button>
					<button id="auto-abschickbot-open-now" type="button" hidden><i class="fas fa-external-link-alt"></i><span>Befehl öffnen</span></button>
				</div>
			</div>
		`;
		document.body.appendChild(panel);

		const beforeInput = panel.querySelector('#auto-abschickbot-before');
		const timeoutInput = panel.querySelector('#auto-abschickbot-timeout');
		const offsetInput = panel.querySelector('#auto-abschickbot-offset');
		const expiredInput = panel.querySelector('#auto-abschickbot-expired');
		const conditionSelect = panel.querySelector('#auto-abschickbot-condition');
		const status = panel.querySelector('#auto-abschickbot-status');
		const openNowButton = panel.querySelector('#auto-abschickbot-open-now');
		const startButton = panel.querySelector('#auto-abschickbot-start');
		const stopButton = panel.querySelector('#auto-abschickbot-stop');
		const restartButton = panel.querySelector('#auto-abschickbot-restart');
		const resetButton = panel.querySelector('#auto-abschickbot-reset');
		const stateLabel = panel.querySelector('#auto-abschickbot-state');
		const stateBadge = panel.querySelector('#auto-abschickbot-badge');
		const toggleButton = panel.querySelector('#auto-abschickbot-toggle');
		let collapsed = false;
		beforeInput.value = String(settings.clickBeforeSeconds);
		timeoutInput.value = String(settings.dsPageTimeoutSeconds);
		offsetInput.value = String(settings.sendOffsetMs);
		expiredInput.checked = settings.sendExpired;
		conditionSelect.value = settings.sendCondition;
		try { collapsed = localStorage.getItem('auto-abschickbot:collapsed') === 'true'; } catch {}
		panel.classList.toggle('is-collapsed', collapsed);
		toggleButton.title = collapsed ? 'Abschickbot öffnen' : 'Abschickbot minimieren';
		toggleButton.setAttribute('aria-label', toggleButton.title);

		const saveSettings = () => {
			settings.clickBeforeSeconds = clamp(beforeInput.value, 0, 3600, DEFAULTS.clickBeforeSeconds);
			settings.dsPageTimeoutSeconds = clamp(timeoutInput.value, 1, 600, DEFAULTS.dsPageTimeoutSeconds);
			settings.sendOffsetMs = clamp(offsetInput.value, -10000, 10000, DEFAULTS.sendOffsetMs);
			settings.sendExpired = expiredInput.checked;
			settings.sendCondition = conditionSelect.value === 'checked' ? 'checked' : 'unchecked';
			beforeInput.value = String(settings.clickBeforeSeconds);
			timeoutInput.value = String(settings.dsPageTimeoutSeconds);
			offsetInput.value = String(settings.sendOffsetMs);
			try {
				localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
				return true;
			} catch (error) {
				reportStorageError(error);
				return false;
			}
		};

		const getRows = () => {
			if (window.jQuery?.fn?.dataTable?.isDataTable?.(table)) {
				return window.jQuery(table).DataTable().rows({ search: 'applied' }).nodes().toArray();
			}
			return [...table.querySelectorAll('tbody tr')];
		};

		const isPlanReady = () => {
			if (table.dataset.tmGlobalFilter === 'loading') return false;
			if (table.dataset.tmGlobalFilter === 'ready' || table.dataset.tmGlobalFilter === 'error') return true;
			if (document.getElementById('tm-attack-filter-toolbar')) return false;
			if (window.jQuery?.fn?.dataTable?.isDataTable?.(table)) {
				return Boolean(window.jQuery(table).DataTable().settings()[0]?._bInitComplete);
			}
			return table.querySelectorAll('tbody tr').length > 0;
		};

		const parseSendTime = value => {
			const match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/);
			if (!match) return NaN;
			return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6] || 0), Number((match[7] || '').padEnd(3, '0'))).getTime();
		};

		const getAutoSendValue = commandId => {
			try { return localStorage.getItem(`${AUTO_SEND_STORAGE_PREFIX}${plannerId}:${commandId}`) === 'true'; } catch { return false; }
		};

		const saveAutoSendValue = (commandId, checked) => {
			try { localStorage.setItem(`${AUTO_SEND_STORAGE_PREFIX}${plannerId}:${commandId}`, String(checked)); } catch {}
		};

		const reportStorageError = error => {
			storageError = true;
			running = false;
			desiredRunning = false;
			clearTimeout(timer);
			releaseExecution();
			console.error('Auto Abschickbot: Statusspeicher nicht verfügbar.', error);
			ensureAutoSendColumn();
			render('Statusspeicher nicht verfügbar. Verarbeitung gestoppt; Spielseiten können bereits geöffnet sein.');
		};

		const isProcessed = attackId => {
			if (!attackId || storageError) return true;
			try {
				return localStorage.getItem(PROCESSED_STORAGE_PREFIX + attackId) === 'true';
			} catch (error) {
				reportStorageError(error);
				return true;
			}
		};

		const markProcessed = attackId => {
			if (!attackId || storageError) return false;
			try {
				localStorage.setItem(PROCESSED_STORAGE_PREFIX + attackId, 'true');
				return true;
			} catch (error) {
				reportStorageError(error);
				return false;
			}
		};

		const getRowIdentity = row => {
			if (!row || !row.matches('tr[data-id], tr[data-edit]')) {
				const fallbackAnchor = row?.querySelector('a[href*="game.php"]');
				if (!fallbackAnchor) return null;
			}
			const anchor = row.querySelector('td.ap-c-los a[href*="game.php"], td.actions a[href*="game.php"], a[href*="game.php"]');
			const icon = anchor?.querySelector('i');
			const id = row.dataset.id || row.querySelector('[data-edit], [data-del]')?.getAttribute('data-edit') ||
				row.querySelector('[data-edit], [data-del]')?.getAttribute('data-del') ||
				(row.querySelector('[onclick*="edit("]')?.getAttribute('onclick') || '').match(/edit\s*\(\s*['"]?(\d+)/)?.[1];
			const dsuId = (icon?.getAttribute('onclick') || anchor?.getAttribute('onclick') || '').match(/sendattack\s*\(\s*['"]?(\d+)/)?.[1] ||
				(anchor?.id || '').match(/(?:ingame|sendattack)[-](\d+)$/)?.[1] || null;
			if (!id && !dsuId && !anchor) return null;
			const idKey = id || dsuId || anchor?.href;
			const attackId = id || dsuId;
			return { idKey, attackId, dsuId, anchor, icon };
		};

		const readCommand = row => {
			const identity = getRowIdentity(row);
			const { anchor, icon } = identity || {};
			const typeCell = row.querySelector('.ap-c-type') || row.cells[6] || row.cells[1];
			const type = (typeCell?.querySelector('[data-content]')?.getAttribute('data-content') ||
				typeCell?.querySelector('.ap-name')?.textContent ||
				typeCell?.querySelector('[title]')?.getAttribute('title') ||
				typeCell?.innerText || '').trim();
			const unitCell = row.querySelector('.ap-c-unit') || row.cells[5];
			const buildingTarget = getBuildingTarget(typeCell) || (isCatapultCell(unitCell) ? getBuildingTarget(typeCell) : null);
			const action = buildingTarget ? 'inc' : getActionForType(type);
			const sendCell = row.querySelector('td[data-l="Abschicken"]') || row.cells[7] || row.cells[5];
			const sendTimeText = sendCell?.innerText || '';
			const sendAt = parseSendTime(sendTimeText);
			const sendWallTime = parsePlanWallTime(sendTimeText);
			if (!anchor || (icon && !(icon.classList.contains('fa-play-circle') || icon.classList.contains('fa-redo'))) || !Number.isFinite(sendAt) || !Number.isFinite(sendWallTime)) return null;

			return { ...identity, type, action, buildingTarget, sendAt, sendWallTime, href: anchor.href, iconClass: icon?.className || '', autoSend: getAutoSendValue(identity.idKey) };
		};

		const ensureAutoSendColumn = () => {
			const thead = table?.querySelector('thead');
			const headerRow = thead?.querySelector('tr');
			if (headerRow && !headerRow.querySelector('th[data-auto-send-header]')) {
				const header = document.createElement('th');
				header.dataset.autoSendHeader = 'true';
				header.textContent = 'Auto Send';
				header.setAttribute('aria-label', 'Auto Send');
				headerRow.appendChild(header);
			}

			for (const row of table?.querySelectorAll('tbody tr[data-id], tbody tr[data-edit]') || []) {
				if (row.querySelector('.dataTables_empty')) continue;
				const identity = getRowIdentity(row);
				if (!identity) continue;

				let cell = row.querySelector('td[data-auto-send-cell]');
				if (!cell) {
					cell = document.createElement('td');
					cell.dataset.autoSendCell = 'true';
					row.appendChild(cell);
				}

				let checkbox = cell.querySelector('input[type="checkbox"]');
				if (!checkbox) {
					checkbox = document.createElement('input');
					checkbox.type = 'checkbox';
					checkbox.addEventListener('click', event => event.stopPropagation());
					checkbox.addEventListener('change', event => {
						event.stopPropagation();
						const currentIdentity = getRowIdentity(row);
						if (currentIdentity) saveAutoSendValue(currentIdentity.idKey, checkbox.checked);
					});
					cell.appendChild(checkbox);
				}
				checkbox.setAttribute('aria-label', `Auto Send für Befehl ${identity.idKey}`);
				checkbox.checked = getAutoSendValue(identity.idKey);

				let indicator = cell.querySelector('.auto-send-status');
				if (!indicator) {
					indicator = document.createElement('span');
					indicator.className = 'auto-send-status';
					cell.appendChild(indicator);
				}
				const sent = identity.attackId ? isProcessed(identity.attackId) : null;
				const label = storageError ? 'Statusspeicher nicht verfügbar' : sent === null ? 'Angriffs-ID nicht erkannt' : sent ? 'Gesendet' : 'Nicht gesendet';
				const symbol = storageError || sent === null ? '?' : sent ? '✓' : '✗';
				if (indicator.textContent !== symbol) indicator.textContent = symbol;
				indicator.dataset.sent = sent === null || storageError ? 'unknown' : String(sent);
				indicator.title = label;
				indicator.setAttribute('aria-label', label);
			}
		};

		let autoSendObserver = null;
		const installAutoSendColumn = () => {
			if (!table) return;
			ensureAutoSendColumn();
			if (window.jQuery?.fn?.dataTable?.isDataTable?.(table) && !table.dataset.autoSendDrawBound) {
				window.jQuery(table).on('draw.dt.autoAbschickbot', ensureAutoSendColumn);
				table.dataset.autoSendDrawBound = 'true';
			}
			if (!autoSendObserver) {
				autoSendObserver = new MutationObserver(() => ensureAutoSendColumn());
				autoSendObserver.observe(table, { childList: true, subtree: true });
			}
		};

		const getScheduledLaunchAt = (command, now) => {
			const launchAt = getLaunchAt(command.sendAt, settings);
			return command.sendAt <= now
				? Math.max(launchAt, lastExpiredLaunchAt + EXPIRED_LAUNCH_INTERVAL_MS)
				: launchAt;
		};

		const render = message => {
			stateLabel.textContent = desiredRunning ? (running ? 'Läuft' : 'Wartet') : 'Gestoppt';
			stateBadge.dataset.running = String(desiredRunning);
			toggleButton.dataset.running = String(desiredRunning);
			startButton.disabled = storageError || desiredRunning || !planReady;
			stopButton.disabled = !desiredRunning;
			restartButton.disabled = storageError;
			openNowButton.hidden = !pendingCommand;
			if (storageError) {
				status.textContent = 'Statusspeicher nicht verfügbar. Verarbeitung gestoppt; gespeicherter Laufstatus möglicherweise unverändert. Geöffnete Spielseiten laufen weiter.';
				return;
			}
			if (pendingCommand) {
				status.textContent = `Popup blockiert. Befehl „${pendingCommand.type}“ manuell öffnen.`;
				return;
			}
			if (message) {
				status.textContent = message;
				return;
			}
			if (desiredRunning && !running) {
				status.textContent = planReady ? 'Wartet auf die Freigabe durch einen anderen Plan-Tab.' : 'Wartet auf die geladenen Planzeilen.';
				return;
			}
			if (running && queue.length) {
				const launchAt = getScheduledLaunchAt(queue[0], Date.now());
				status.textContent = `Nächster Befehl: ${queue[0].type}, Sendzeit ${new Date(queue[0].sendAt).toLocaleTimeString('de-DE')}. Öffnen in ${formatDuration(launchAt - Date.now())}.`;
			} else if (running) {
				status.textContent = 'Läuft. Keine weiteren zukünftigen Befehle im sichtbaren Plan.';
			}
		};

		const getGameUrl = command => {
			const url = new URL(command.href);
			url.hash = new URLSearchParams({
				'auto-abschickbot': JSON.stringify({
					type: command.type,
					action: command.action,
					buildingTarget: command.buildingTarget,
					targetId: url.searchParams.get('target'),
					sourceVillage: url.searchParams.get('village'),
					sendAt: command.sendAt,
					sendWallTime: command.sendWallTime,
					preparedAt: Date.now(),
					sendOffsetMs: settings.sendOffsetMs,
					dsPageTimeoutSeconds: settings.dsPageTimeoutSeconds
				})
			}).toString();
			return url.href;
		};

		const notifyDsuSendButton = command => {
			const row = getRows().find(candidate => readCommand(candidate)?.idKey === command.idKey);
			const anchor = row?.querySelector('td.ap-c-los a[href*="game.php"], td.actions a[href*="game.php"], a[href*="game.php"]');
			if (anchor) {
				const preventDuplicateNavigation = event => {
					if (anchor.contains(event.target)) event.preventDefault();
				};
				document.addEventListener('click', preventDuplicateNavigation, true);
				notifyingDsu = true;
				try { anchor.click(); } finally {
					notifyingDsu = false;
					document.removeEventListener('click', preventDuplicateNavigation, true);
				}
				return;
			}
			if (command.dsuId && typeof window.sendattack === 'function') {
				try { window.sendattack(Number(command.dsuId)); } catch {}
			}
		};

		const completeLaunch = command => {
			if (!markProcessed(command.attackId)) {
				pendingCommand = null;
				return;
			}
			notifyDsuSendButton(command);
			ensureAutoSendColumn();
			if (command.sendAt <= Date.now()) lastExpiredLaunchAt = Date.now();
			queue.shift();
			pendingCommand = null;
			scheduleNext(`Spielseite für „${command.type}“ geöffnet. Der letzte Klick ist automatisch geplant.`);
		};

		const openGamePage = command => {
			try {
				if (localStorage.getItem(runningKey) !== 'true') {
					desiredRunning = false;
					stopLocal();
					render('Gestoppt. Bereits geöffnete Spielseiten bleiben unverändert.');
					return false;
				}
			} catch (error) {
				reportStorageError(error);
				return false;
			}
			if (isProcessed(command.attackId)) {
				if (queue[0]?.idKey === command.idKey) queue.shift();
				pendingCommand = null;
				scheduleNext(`Befehl „${command.type}“ bereits verarbeitet oder Angriffs-ID nicht verfügbar.`);
				return false;
			}
			if (getAutoSendValue(command.idKey) !== (settings.sendCondition === 'checked')) {
				if (queue[0]?.idKey === command.idKey) queue.shift();
				pendingCommand = null;
				scheduleNext(`Befehl „${command.type}“ übersprungen: Auto Send erfüllt die gewählte Bedingung nicht mehr.`);
				return false;
			}
			if (command.sendAt <= Date.now() && !settings.sendExpired) {
				if (queue[0]?.idKey === command.idKey) queue.shift();
				pendingCommand = null;
				scheduleNext(`Befehl „${command.type}“ übersprungen: Sendtime abgelaufen.`);
				return false;
			}
			if (command.sendAt <= Date.now() && Date.now() < lastExpiredLaunchAt + EXPIRED_LAUNCH_INTERVAL_MS) {
				pendingCommand = null;
				scheduleNext();
				return false;
			}
			const gameWindow = window.open(getGameUrl(command), '_blank');
			if (!gameWindow) {
				pendingCommand = command;
				render();
				return false;
			}
			completeLaunch(command);
			return true;
		};

		const launchCommand = command => {
			if (getAutoSendValue(command.idKey) !== (settings.sendCondition === 'checked')) {
				queue.shift();
				scheduleNext(`Befehl „${command.type}“ übersprungen: Auto Send erfüllt die gewählte Bedingung nicht mehr.`);
				return;
			}
			openGamePage(command);
		};

		function scheduleNext(message) {
			clearTimeout(timer);
			if (!running || pendingCommand) {
				render(message);
				return;
			}

			const now = Date.now();
			const expiredCount = settings.sendExpired ? 0 : queue.filter(command => command.sendAt <= now).length;
			queue = queue.filter(command =>
				(settings.sendExpired || command.sendAt > now) && !isProcessed(command.attackId)
			);
			if (storageError) return;
			if (expiredCount) message = `${expiredCount} abgelaufene Befehle übersprungen; „Abgelaufene senden?“ ist ausgeschaltet.`;

			if (!queue.length) {
				render(message || 'Läuft. Keine weiteren zukünftigen Befehle im sichtbaren Plan.');
				return;
			}

			queue.sort((a, b) => getScheduledLaunchAt(a, now) - getScheduledLaunchAt(b, now) || a.sendAt - b.sendAt);
			render(message);
			const launchAt = getScheduledLaunchAt(queue[0], now);
			const delay = Math.max(0, launchAt - Date.now());
			timer = setTimeout(() => {
				if ((!settings.sendExpired && queue[0].sendAt <= Date.now()) ||
					Date.now() < getScheduledLaunchAt(queue[0], Date.now())) {
					scheduleNext();
					return;
				}
				launchCommand(queue[0]);
			}, Math.min(delay, 2147483647));
		}

		const start = () => {
			if (running || storageError) return;
			if (!planReady) {
				render('Warte, bis DS Ultimate die Planzeilen geladen hat.');
				return;
			}

			installAutoSendColumn();
			const rows = getRows();
			const commands = rows.map(readCommand).filter(Boolean);
			const shouldAutoSend = settings.sendCondition === 'checked';
			const matchingCommands = commands.filter(command => command.autoSend === shouldAutoSend);
			const now = Date.now();
			const eligibleCommands = matchingCommands.filter(command => settings.sendExpired || command.sendAt > now);
			const unmappedTypes = [...new Set(eligibleCommands.filter(command => !command.action).map(command => command.type))];
			const missingIds = eligibleCommands.filter(command => command.action && !command.attackId);
			queue = eligibleCommands
				.filter(command => command.action && command.attackId && !isProcessed(command.attackId))
				.sort((a, b) => a.sendAt - b.sendAt);
			if (storageError) return;

			if (!queue.length) {
				let message;
				if (!commands.length) {
					message = `Keine Befehle erkannt (${rows.length} Planzeilen geprüft). Prüfe Sendbutton und Sendtime.`;
				} else if (!matchingCommands.length) {
					message = `${commands.length} Befehle erkannt; keiner erfüllt Auto Send = ${settings.sendCondition}.`;
				} else if (!eligibleCommands.length && !settings.sendExpired) {
					message = `${matchingCommands.length} passende Befehle sind abgelaufen. „Abgelaufene senden?“ ist ausgeschaltet.`;
				} else if (unmappedTypes.length) {
					message = `Typ-Mapping fehlt für passende Befehle: ${unmappedTypes.join(', ')}.`;
				} else if (missingIds.length) {
					message = `Für ${missingIds.length} passende Befehle fehlt die Angriffs-ID.`;
				} else {
					message = `${eligibleCommands.length} passende Befehle erkannt; sie wurden bereits vorbereitet.`;
				}
				running = true;
				render(`Läuft. ${message}`);
				return;
			}

			running = true;
			scheduleNext(`${queue.length} passende Befehle geladen.${missingIds.length ? ` ${missingIds.length} ohne Angriffs-ID übersprungen.` : ''}`);
		};

		const stopLocal = () => {
			running = false;
			pendingCommand = null;
			clearTimeout(timer);
			openNowButton.hidden = true;
			releaseExecution();
		};

		const saveRunning = value => {
			try {
				localStorage.setItem(runningKey, String(value));
				desiredRunning = value;
				return true;
			} catch (error) {
				reportStorageError(error);
				return false;
			}
		};

		const requestExecution = () => {
			if (!desiredRunning || !planReady || storageError || running || lockController || releaseLock) return;
			if (!navigator.locks?.request) {
				desiredRunning = false;
				saveRunning(false);
				render('Tab-Synchronisierung nicht verfügbar. Kein automatischer Start; bitte Browser prüfen.');
				return;
			}
			const controller = new AbortController();
			const generation = ++lockGeneration;
			lockController = controller;
			render('Wartet auf die Freigabe durch einen anderen Plan-Tab.');
			navigator.locks.request(runningKey, { signal: controller.signal }, async () => {
				if (generation !== lockGeneration || !desiredRunning || storageError) return;
				lockController = null;
				try {
					if (localStorage.getItem(runningKey) !== 'true') {
						desiredRunning = false;
						render('Gestoppt.');
						return;
					}
				} catch (error) {
					reportStorageError(error);
					return;
				}
				await new Promise(resolve => {
					releaseLock = resolve;
					start();
				});
			}).catch(error => {
				if (error.name === 'AbortError' || generation !== lockGeneration) return;
				console.error('Auto Abschickbot: Tab-Synchronisierung fehlgeschlagen.', error);
				stopLocal();
				if (saveRunning(false)) render('Tab-Synchronisierung fehlgeschlagen. Verarbeitung gestoppt.');
			});
		};

		const stop = () => {
			stopLocal();
			if (!saveRunning(false)) return false;
			render('Gestoppt. Bereits geöffnete Spielseiten bleiben unverändert.');
			return true;
		};

		startButton.addEventListener('click', () => {
			if (!saveSettings() || !saveRunning(true)) return;
			requestExecution();
		});
		stopButton.addEventListener('click', stop);
		panel.querySelector('#auto-abschickbot-restart').addEventListener('click', () => {
			stopLocal();
			queue = [];
			if (!saveSettings() || !saveRunning(true)) return;
			requestExecution();
		});
		resetButton.addEventListener('click', () => {
			if (!stop()) return;
			try {
				const keys = [];
				for (let index = 0; index < localStorage.length; index++) {
					const key = localStorage.key(index);
					if (key?.startsWith(PROCESSED_STORAGE_PREFIX)) keys.push(key);
				}
				keys.forEach(key => localStorage.removeItem(key));
				storageError = false;
			} catch (error) {
				reportStorageError(error);
				return;
			}
			queue = [];
			ensureAutoSendColumn();
			render('Gestoppt und alle abgearbeiteten Befehle zurückgesetzt. Bereits geöffnete Spielseiten bleiben unverändert.');
		});
		openNowButton.addEventListener('click', () => {
			if (!running || !pendingCommand) return;
			openGamePage(pendingCommand);
		});
		document.addEventListener('click', event => {
			if (notifyingDsu || !event.isTrusted) return;
			const anchor = event.target.closest?.('a[href*="game.php"]');
			const row = anchor?.closest('#ap-table tbody tr[data-id], #ap-table tbody tr[data-edit]');
			if (!row || !anchor.closest('td.ap-c-los, td.actions')) return;
			const identity = getRowIdentity(row);
			if (!identity || identity.anchor !== anchor || (identity.icon &&
				!(identity.icon.classList.contains('fa-play-circle') || identity.icon.classList.contains('fa-redo')))) return;
			if (!identity.attackId) {
				console.error('Auto Abschickbot: Angriffs-ID für angeklickten Befehl nicht erkannt.');
				render('Angeklickter Befehl konnte nicht gespeichert werden: Angriffs-ID fehlt.');
				return;
			}
			if (markProcessed(identity.attackId)) {
				ensureAutoSendColumn();
				if (running) scheduleNext();
			}
		}, true);
		window.addEventListener('storage', event => {
			if (event.key === runningKey || event.key === null) {
				try {
					desiredRunning = localStorage.getItem(runningKey) === 'true';
				} catch (error) {
					reportStorageError(error);
					return;
				}
				if (desiredRunning) requestExecution();
				else {
					stopLocal();
					render('Gestoppt. Bereits geöffnete Spielseiten bleiben unverändert.');
				}
			}
			if (event.key === SETTINGS_KEY || event.key === null) {
				Object.assign(settings, readSettings());
				beforeInput.value = String(settings.clickBeforeSeconds);
				timeoutInput.value = String(settings.dsPageTimeoutSeconds);
				offsetInput.value = String(settings.sendOffsetMs);
				expiredInput.checked = settings.sendExpired;
				conditionSelect.value = settings.sendCondition;
				if (running) {
					running = false;
					pendingCommand = null;
					clearTimeout(timer);
					start();
				}
			}
			if (event.key !== null && !event.key.startsWith(PROCESSED_STORAGE_PREFIX)) return;
			ensureAutoSendColumn();
			if (running) scheduleNext();
		});
		toggleButton.addEventListener('click', () => {
			collapsed = !collapsed;
			panel.classList.toggle('is-collapsed', collapsed);
			toggleButton.title = collapsed ? 'Abschickbot öffnen' : 'Abschickbot minimieren';
			toggleButton.setAttribute('aria-label', toggleButton.title);
			try { localStorage.setItem('auto-abschickbot:collapsed', String(collapsed)); } catch {}
		});
		const saveTimingSettings = () => {
			if (!saveSettings()) return;
			if (running) scheduleNext();
		};
		beforeInput.addEventListener('change', saveTimingSettings);
		timeoutInput.addEventListener('change', saveTimingSettings);
		offsetInput.addEventListener('change', saveTimingSettings);
		expiredInput.addEventListener('change', () => {
			if (!saveSettings()) return;
			if (running) {
				clearTimeout(timer);
				pendingCommand = null;
				running = false;
				start();
			}
		});
		conditionSelect.addEventListener('change', () => {
			if (!saveSettings()) return;
			if (running) {
				clearTimeout(timer);
				pendingCommand = null;
				running = false;
				start();
			}
		});
		setInterval(() => render(), 1000);
		try {
			desiredRunning = localStorage.getItem(runningKey) === 'true';
		} catch (error) {
			reportStorageError(error);
		}
		if (!storageError) render('Warte auf die geladenen Planzeilen.');
		const readinessTimer = setInterval(() => {
			if (!isPlanReady()) return;
			planReady = true;
			clearInterval(readinessTimer);
			installAutoSendColumn();
			if (storageError) return;
			if (desiredRunning) requestExecution();
			else render('Plan geladen. Start ist bereit.');
		}, 250);
	}

	if (location.hostname.endsWith('.die-staemme.de') || location.hostname.endsWith('.tribalwars.net')) {
		runGamePageHelper();
	} else if (location.hostname === 'ds-ultimate.de') {
		runPlanner();
	}
})();
