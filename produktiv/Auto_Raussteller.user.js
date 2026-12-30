// ==UserScript==
// @name         Auto: Raussteller
// @version      1.6.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Raussteller.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Auto_Raussteller.user.js
// @match        https://*.die-staemme.de/game.php?
// @description  Setzt eingehende Angriffe als Rausstellunterstützung aus und bricht die Unterstützung rechtzeitig ab.
// @include      https://*.die-staemme.de/game.php?*
// @exclude      https://*.die-staemme.de/game.php?*subtype=supports*
// ==/UserScript==

$(function () {
  const DEFAULT_CONFIG = {
    running: "false",
    debug: "false",
    filters: { logic: "and", rules: [] },
    rereadtime: 10,
    frontbuffer: 2,
    cycleIntervalMin: 12,
    cycleIntervalMax: 17,
    autoRename: "false",
    autoRenameMinutes: 5,
    autoRenameRandom: 10,
    templateGroups: [],
  };
  let autoRenameTimer = null;
  let firstTickDone = false;
  const storage = localStorage;
  const storagePrefix = "auto_raussteller";
  let groupCatalogPromise;
  let groupCatalogExpiresAt = 0;
  let villageGroupsPromise;
  let villageGroupsExpiresAt = 0;
  let villageGroupsCacheKey = "";
  let serverClockCache = null;
  const evacuationPreparationTimers = new Map();
  function storageGet(key, defaultValue) {
    var value = storage.getItem(storagePrefix + key);
    return value === undefined || value === null ? defaultValue : value;
  }
  function storageSet(key, val) {
    storage.setItem(storagePrefix + key, val);
  }
  function getServerDateTimeText() {
    const dateElement = $("#serverDate").text().trim();
    const timeElement = $("#serverTime").text().trim();
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dateElement) && /^\d{1,2}:\d{2}:\d{2}$/.test(timeElement)) {
      return { date: dateElement, time: timeElement };
    }

    const bodyText = $("body").text();
    const match = bodyText.match(/Serverzeit:\s*(\d{1,2}:\d{2}:\d{2})\s+(\d{1,2}\/\d{1,2}\/\d{4})/i);
    if (match) return { date: match[2], time: match[1] };

    return { date: "", time: "" };
  }
  function getServerNow() {
    const serverTime = getServerDateTimeText();
    const date = serverTime.date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const time = serverTime.time.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
    if (date && time) {
      const serverWall = Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1]), Number(time[1]), Number(time[2]), Number(time[3]));
      const signature = `${serverTime.date}|${serverTime.time}`;
      if (!serverClockCache || serverClockCache.signature !== signature) {
        serverClockCache = { signature, serverWall, localWall: Date.now() };
      }
      return serverClockCache.serverWall + (Date.now() - serverClockCache.localWall);
    }

    if (typeof window.Timing?.getCurrentServerTime === "function") {
      const now = Number(window.Timing.getCurrentServerTime());
      if (Number.isFinite(now)) return now;
    }

    return Date.now();
  }
  storageSet("target_list", storageGet("target_list", JSON.stringify({ 0: { x: 500, y: 500 } })));
  storageSet("config", storageGet("config", JSON.stringify(DEFAULT_CONFIG)));
  storageSet("timestamp", storageGet("timestamp", JSON.stringify({ 0: 0 })));
  storageSet("incs", storageGet("incs", "{}"));
  storageSet("planned_atts", storageGet("planned_atts", JSON.stringify({
    0: [{ koords: { x: 0, y: 0 }, start: 0, end: 0, inc_id: [0], flag: "unhandled" }],
  })));
  storageSet("template", storageGet("template", ""));

  const config = { ...DEFAULT_CONFIG, ...JSON.parse(storageGet("config")) };
  config.filters = config.filters && Array.isArray(config.filters.rules)
    ? { logic: config.filters.logic === "or" ? "or" : "and", rules: config.filters.rules }
    : {
        logic: "and",
        rules: config.filter_text
          ? [{ field: "text", operator: "contains", value: config.filter_text }]
          : [],
      };
  delete config.filter_text;
  delete config.criticaltime;
  delete config.units;
  delete config.backbuffer;

  if (!Array.isArray(config.templateGroups)) {
    const legacyTemplate = storageGet("template", "");
    config.templateGroups = [];
    if (legacyTemplate) {
      config.templateGroups.push({
        name: "Gruppe 1",
        logic: config.filters?.logic === "or" ? "or" : "and",
        rules: config.filters?.rules || [],
        template: legacyTemplate,
      });
    }
  }
  storageSet("config", JSON.stringify(config));

  async function loadGroupCatalog() {
    if (!groupCatalogPromise || Date.now() >= groupCatalogExpiresAt) {
      groupCatalogPromise = (async () => {
        const url = TribalWars.buildURL("GET", "groups", { ajax: "load_group_menu" });
        const response = await fetch(url, { credentials: "include" });
        if (!response.ok) throw new Error("Gruppenliste konnte nicht geladen werden.");
        const data = await response.json();
        const groups = (data.result || [])
          .filter(group => group.type !== "separator" && group.group_id != null)
          .map(group => ({ id: String(group.group_id), name: group.name, type: group.type }));
        groupCatalogExpiresAt = Date.now() + 5 * 60 * 1000;
        return groups;
      })().catch(error => {
        groupCatalogPromise = null;
        throw error;
      });
    }
    return groupCatalogPromise;
  }

  async function loadVillageGroups(filterRules = []) {
    const selectedGroupIds = [...new Set(filterRules
      .filter(rule => rule.field === "group" && rule.value)
      .map(rule => String(rule.value)))].sort();
    const cacheKey = selectedGroupIds.join(",");
    if (!cacheKey) return { groups: [], groupIdsByVillage: new Map() };

    if (!villageGroupsPromise || Date.now() >= villageGroupsExpiresAt || villageGroupsCacheKey !== cacheKey) {
      villageGroupsCacheKey = cacheKey;
      villageGroupsPromise = (async () => {
        const groups = await loadGroupCatalog();
        const selectedGroups = groups.filter(group => selectedGroupIds.includes(String(group.id)));
        const villageIdsByGroup = new Map();

        for (let index = 0; index < selectedGroups.length; index += 4) {
          await Promise.all(selectedGroups.slice(index, index + 4).map(async group => {
            const url = TribalWars.buildURL("GET", "overview_villages", {
              mode: "combined",
              group: group.id,
            });
            const response = await fetch(url, { credentials: "include" });
            if (!response.ok) throw new Error(`Dörfer der Gruppe „${group.name}“ konnten nicht geladen werden.`);
            const html = await response.text();
            const doc = new DOMParser().parseFromString(html, "text/html");
            villageIdsByGroup.set(group.id, new Set(
              [...doc.querySelectorAll("#combined_table .quickedit-vn[data-id]")]
                .map(element => element.getAttribute("data-id"))
            ));
          }));
        }

        const groupIdsByVillage = new Map();
        for (const group of selectedGroups) {
          for (const villageId of villageIdsByGroup.get(group.id) || []) {
            if (!groupIdsByVillage.has(villageId)) groupIdsByVillage.set(villageId, new Set());
            groupIdsByVillage.get(villageId).add(group.id);
          }
        }

        villageGroupsExpiresAt = Date.now() + 5 * 60 * 1000;
        return { groups: selectedGroups, groupIdsByVillage };
      })().catch(error => {
        villageGroupsPromise = null;
        villageGroupsCacheKey = "";
        throw error;
      });
    }
    return villageGroupsPromise;
  }

  var autoRun = JSON.parse(storageGet("config")).running === "true";
  add_log("Raussteller geladen. Status: " + (autoRun ? "Aktiv." : "Inaktiv."));
  init_UI();
  if (getPageAttribute("screen") === "overview_villages" && getPageAttribute("mode") === "incomings") {
    scheduleAutoRename();
  }
  if (autoRun) {
    const screen = getPageAttribute("screen");
    const runId = getPageAttribute("raus");
    if (
      screen == "overview_villages" &&
      getPageAttribute("mode") == "incomings"
    ) {
      onOverview();
    } else if (
      screen == "place" &&
      getPageAttribute("try") == "confirm"
    ) {
      onConfirm();
    } else if (
      screen == "place" &&
      runId !== "0" &&
      !["sended", "canceled"].includes(getPlannedAttackStatus(runId))
    ) {
      onPlaceSend();
    } else if (
      screen == "info_command" &&
      runId !== "0"
    ) {
      onInfoCommand();
    } else if (screen == "place" && getPageAttribute("mode") !== "templates") {
      onPlaceCancel();
    }
  }
  if (getPageAttribute("screen") === "place" && getPageAttribute("mode") === "templates") {
    onTemplateOverview();
  }
  function onTemplateOverview() {
  }
  function applyTroopSelection(template) {
    if (template) {
      const id = String(template);
      try {
        if (!id || typeof TroopTemplates === "undefined") {
          throw new Error("Die ausgewählte Truppenvorlage ist nicht mehr verfügbar.");
        }

        const templateEntry = $("a.troop_template_selector[data-template-id]").filter(function() {
          return $(this).attr("data-template-id") === id;
        });
        if (!templateEntry.length) {
          throw new Error("Die ausgewählte Truppenvorlage wurde gelöscht oder ist nicht mehr verfügbar.");
        }

        TroopTemplates.useTemplate(id);
        return true;
      } catch (error) {
        UI.ErrorMessage("Raussteller abgebrochen: " + error.message);
        add_log("Raussteller abgebrochen: " + error.message);
        return false;
      }
    }
    $("#command-data-form input[id^='unit_input_'][data-all-count]").each(function() {
      $(this).val($(this).attr("data-all-count"));
    });
    return true;
  }
  function onOverview() {
    const table = $("#incomings_table");
    let current = -1;
    let lastTickError = "";

    (async function tick() {
      if (!autoRun) {
        add_log("Raussteller ist gestoppt");
        return;
      }
      try {
          const config = JSON.parse(storageGet("config"));
          if (!location.pathname.includes("/game.php") || !$("#incomings_table")[0]) {
            add_log("Tick gestoppt: keine aktive Eintreffend-Übersicht.");
            return;
          }
          current = current > 1000 ? 1 : current + 1;
          add_log("Eintreffende Angriffe werden geprüft: Lauf " + current);
          await readNextIncs();
          deleteOldIncs();
          planAtts();
          updateRausstellerTooltips();
          const plannedAttacks = JSON.parse(storageGet("planned_atts"));
          for (const [villageId, attacks] of Object.entries(plannedAttacks)) {
            for (let i = 0; i < attacks.length; i++) {
              const plannedAttack = attacks[i];
              if (["sending"].includes(plannedAttack.flag) &&
                  getServerNow() - plannedAttack.statusAt > 120000) {
                plannedAttack.flag = "unhandled";
                delete plannedAttack.statusAt;
              }

              scheduleEvacuationPreparation(villageId, plannedAttack, config, i);
            }
          }
          storageSet("planned_atts", JSON.stringify(plannedAttacks));
          add_log_object("Geplante Rausstellbefehle aktualisiert", formatPlannedAttacks(plannedAttacks));
          updateRausstellerHeader();
          lastTickError = "";
      } catch (e) {
        add_log("Fehler im Tick: " + e.message);
        console.error("DS_Raussteller tick error:", e);
        if (e.message !== lastTickError) {
          UI.ErrorMessage("Raussteller: " + e.message);
          lastTickError = e.message;
        }
      }

      firstTickDone = true;
      // Neu geplante Rausstellungen können den nächsten Rename verschieben.
      scheduleAutoRename();

      const intervalConfig = JSON.parse(storageGet("config"));
      const minInterval = Number(intervalConfig.cycleIntervalMin);
      const maxInterval = Number(intervalConfig.cycleIntervalMax);
      const validInterval = Number.isInteger(minInterval) && minInterval > 0 &&
        Number.isInteger(maxInterval) && maxInterval >= minInterval;
      setTimeout(function () {
        tick();
      }, validInterval
        ? randomInterval(minInterval, maxInterval) * 1000
        : randomInterval(12, 17) * 1000);
    })();
  }
  function setHeaderStatus(cell, className, text, tooltip) {
    if (!cell.length) return;
    let status = cell.find("." + className);
    if (!status.length) {
      let row = cell.children(".raussteller-header-row");
      if (!row.length) {
        row = $("<div>").addClass("raussteller-header-row")
          .css({ display: "flex", "align-items": "center", "justify-content": "space-between" });
        const content = $("<span>").append(cell.contents());
        row.append(content).appendTo(cell);
      }
      status = $("<span>").addClass(className)
        .css({ "margin-left": "auto", "padding-left": "12px", "white-space": "nowrap" })
        .appendTo(row);
      if (tooltip) {
        status.attr("title", tooltip);
        UI.ToolTip(status);
      }
    }
    status.text(text);
  }
  function updateRausstellerHeader() {
    const serverTime = getServerDateTimeText().time || $("#serverTime").text().trim();
    if (!serverTime) return;
    setHeaderStatus(
      $("#incomings_table input.selectAll").first().closest("th"),
      "raussteller-read-status",
      `Zuletzt eingelesen: ${serverTime}`
    );
  }
  function updateAutoRenameStatus() {
    const format = key => {
      const timestamp = Number(storageGet(key, 0));
      return timestamp ? formatServerTime(timestamp) : "-";
    };
    setHeaderStatus(
      $('#incomings_table input[name="label"]').first().closest("th"),
      "raussteller-rename-status",
      `Rename: ${format("auto_rename_last")} / ${format("auto_rename_next")}`,
      "Letzter / Nächster"
    );
  }
  function getNextAutoRenameAt() {
    const config = JSON.parse(storageGet("config"));
    const interval = Number(config.autoRenameMinutes) * 60;
    const random = Number(config.autoRenameRandom);
    return getServerNow() + Math.max(30, randomInterval(interval - random, interval + random)) * 1000;
  }
  // Das Neuladen beim Umbenennen darf das Öffnen eines Rausstell-Tabs nicht stören.
  function getSafeRenameAt(wantedAt) {
    const config = JSON.parse(storageGet("config"));
    if (config.running !== "true") return wantedAt;

    const blockedRanges = Object.values(JSON.parse(storageGet("planned_atts", "{}"))).flat()
      .filter(attack => !["sending", "sended", "canceled", "blocked"].includes(attack.flag))
      .map(attack => {
        const prepareAt = getAttackSchedule(attack, config).launchAt - 15000;
        return { from: prepareAt - 20000, to: prepareAt + 5000 };
      })
      .sort((a, b) => a.from - b.from);

    return blockedRanges.reduce(
      (renameAt, range) => renameAt >= range.from && renameAt < range.to ? range.to : renameAt,
      wantedAt
    );
  }
  function scheduleAutoRename() {
    clearTimeout(autoRenameTimer);
    if (JSON.parse(storageGet("config")).autoRename !== "true") {
      storage.removeItem(storagePrefix + "auto_rename_next");
      updateAutoRenameStatus();
      return;
    }
    // Der Zeitpunkt wird gespeichert, weil das Umbenennen die Seite neu lädt.
    let nextAt = Number(storageGet("auto_rename_next", 0));
    if (!nextAt) nextAt = getNextAutoRenameAt();
    else if (nextAt < getServerNow()) nextAt = getServerNow() + 2000;
    nextAt = getSafeRenameAt(nextAt);
    storageSet("auto_rename_next", nextAt);
    updateAutoRenameStatus();
    autoRenameTimer = setTimeout(runAutoRename, Math.max(0, nextAt - getServerNow()));
  }
  function runAutoRename() {
    // Ein anderer Tab kann inzwischen umbenannt oder die Option deaktiviert haben.
    if (
      JSON.parse(storageGet("config")).autoRename !== "true" ||
      Number(storageGet("auto_rename_next", 0)) > getServerNow() + 1000
    ) {
      scheduleAutoRename();
      return;
    }
    const now = getServerNow();
    // Nach dem Laden erst umbenennen, wenn die Angriffe einmal eingelesen wurden.
    const safeAt = autoRun && !firstTickDone ? now + 2000 : getSafeRenameAt(now);
    if (safeAt > now) {
      add_log("Auto Rename verschoben, Rausstellen hat Vorrang.");
      storageSet("auto_rename_next", safeAt);
      scheduleAutoRename();
      return;
    }
    storageSet("auto_rename_next", getNextAutoRenameAt());
    const renameButton = $('#incomings_table input[name="label"]').first();
    const checkboxes = $('#incomings_table input[type="checkbox"][name^="id_"]');
    if (!renameButton.length || !checkboxes.length) {
      add_log("Auto Rename übersprungen: keine Angriffe oder kein Umbenennen-Button gefunden.");
      scheduleAutoRename();
      return;
    }
    checkboxes.prop("checked", true);
    storageSet("auto_rename_last", getServerNow());
    scheduleAutoRename();
    add_log("Auto Rename wird ausgeführt.");
    renameButton[0].click();
  }

  function prepareEvacuation(villageId, plannedAttack, config, i) {
    const schedule = getAttackSchedule(plannedAttack, config);
    const runId = plannedAttack.runId ||
      `${villageId}_${plannedAttack.start}_${plannedAttack.inc_id?.[0] || i}`;
    plannedAttack.runId = runId;

    const timestamp = JSON.parse(storageGet("timestamp"));
    timestamp[runId] = {
      villageId,
      koords: { x: plannedAttack.koords.x, y: plannedAttack.koords.y },
      start: schedule.launchAt + config.frontbuffer * 1000,
      cancel: schedule.cancelAt,
      returnAt: schedule.returnAt,
    };
    storageSet("timestamp", JSON.stringify(timestamp));

    let uv = "";
    if (getPageAttribute("t") != "0") {
      uv = "t=" + getPageAttribute("t") + "&";
    }

    const link =
      "/game.php?" + uv +
      "village=" + villageId +
      "&screen=place&x=" + encodeURIComponent(plannedAttack.koords.x) +
      "&y=" + encodeURIComponent(plannedAttack.koords.y) +
      "&raus=" + encodeURIComponent(runId);

    add_log("Rausstellunterstützung wird vorbereitet");
    const win = window.open(link, "_blank");
    if (!win) {
      if (plannedAttack.flag !== "blocked") {
        window.alert("Popup blocked! Could not open tab. Please allow popups for this website.");
      }
      plannedAttack.flag = "blocked";
      plannedAttack.statusAt = getServerNow();
      add_log("Popup blockiert: Platz-Seite wird erneut versucht");
    } else {
      plannedAttack.flag = "sending";
      plannedAttack.statusAt = getServerNow();
      plannedAttack.cancelAt = schedule.cancelAt;
      plannedAttack.returnAt = schedule.returnAt;
    }

    const plannedAttacks = JSON.parse(storageGet("planned_atts") || "{}");
    for (const attacks of Object.values(plannedAttacks)) {
      const storedAttack = attacks.find(attack => attack.runId === runId);
      if (storedAttack) {
        Object.assign(storedAttack, plannedAttack);
        break;
      }
    }
    storageSet("planned_atts", JSON.stringify(plannedAttacks));
  }

  function scheduleEvacuationPreparation(villageId, plannedAttack, config, i) {
    if (["canceled", "sending", "sended"].includes(plannedAttack.flag)) return;

    const schedule = getAttackSchedule(plannedAttack, config);
    const runId = plannedAttack.runId ||
      `${villageId}_${plannedAttack.start}_${plannedAttack.inc_id?.[0] || i}`;
    plannedAttack.runId = runId;

    const timerKey = `${runId}_${schedule.launchAt}_${plannedAttack.koords.x}_${plannedAttack.koords.y}`;
    if (evacuationPreparationTimers.has(timerKey)) return;

    const prepareAt = schedule.launchAt - 15000;
    const delay = prepareAt - getServerNow();

    if (delay <= 0) {
      prepareEvacuation(villageId, plannedAttack, config, i);
      if (plannedAttack.flag === "blocked") {
        const retryDelay = 1000;
        evacuationPreparationTimers.set(timerKey, setTimeout(() => {
          evacuationPreparationTimers.delete(timerKey);
          scheduleEvacuationPreparation(villageId, plannedAttack, config, i);
        }, retryDelay));
      }
      return;
    }

    const timer = setTimeout(() => {
      evacuationPreparationTimers.delete(timerKey);
      const latest = getPlannedAttack(runId);
      if (!latest || ["canceled", "sending", "sended"].includes(latest.flag)) return;
      prepareEvacuation(villageId, latest, config, i);
    }, delay);

    evacuationPreparationTimers.set(timerKey, timer);
  }
  function onPlaceSend() {
    add_log("Rausstellunterstützung wird auf der Platz-Seite vorbereitet");
    // Diese Session-Marker verhindern, dass manuelle Bestätigungsseiten als Rausstellung ausgeführt werden.
    const currentUrl = new URL(window.location.href);
        const runId = currentUrl.searchParams.get("raus");
        if (!runId) {
         add_log("Rausstellunterstützung ignoriert: Run-ID fehlt");
         return;
    }
    const villageId = getPageAttribute("village");
    const timestamps = JSON.parse(storageGet("timestamp"));
    const timestamp = timestamps[runId] || timestamps[villageId];
    if (!timestamp || timestamp.start == null) {
      add_log("Rausstellunterstützung ignoriert: Keine Abschickzeit vorhanden");
      return;
    }

    const config = JSON.parse(storageGet("config"));
    sessionStorage.setItem("auto_raussteller_active_" + runId, "true");
    sessionStorage.setItem("auto_raussteller_active_" + villageId, "true");
    sessionStorage.setItem("auto_raussteller_pending_" + villageId, runId);
    const refreshKey = "auto_raussteller_refreshed_" + runId;
    const prepareAttack = () => {
      const plannedAttacks = JSON.parse(storageGet("planned_atts"));
      const villageAttacks = plannedAttacks[villageId] || [];
      const index = villageAttacks.findIndex(attack => attack.runId === runId);
      if (index < 0) {
        add_log("Rausstellunterstützung ignoriert: Geplanter Befehl nicht mehr vorhanden");
        return;
      }
      const plannedAttack = villageAttacks[index];
      const previous = villageAttacks[index - 1];
      if (previous && sessionStorage.getItem(refreshKey) !== "true") {
        const delay = getAttackSchedule(previous, config).returnAt - getServerNow();
        if (previous.flag !== "canceled" || delay > 0) {
          setTimeout(prepareAttack, delay > 0 ? Math.min(delay, 250) : 250);
          return;
        }
        sessionStorage.setItem(refreshKey, "true");
        window.location.reload();
        return;
      }
      sessionStorage.removeItem(refreshKey);

      const plannedTemplate = plannedAttack?.template || storageGet("template", "");
      if (!applyTroopSelection(plannedTemplate)) {
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.delete("raus");
        window.history.replaceState({}, "", currentUrl);
        return;
      }

      const timestampTarget = JSON.parse(storageGet("timestamp"))[runId];
      const targetCoords = plannedAttack?.koords;
      if (targetCoords?.x != null && targetCoords?.y != null) {
        $("input[name='target_type'][value='coord']").prop("checked", true).trigger("change");
        $("#inputx").val(String(targetCoords.x)).trigger("change");
        $("#inputy").val(String(targetCoords.y)).trigger("change");
        $("input[name='x']").val(String(targetCoords.x));
        $("input[name='y']").val(String(targetCoords.y));
      } else if (timestampTarget?.koords?.x != null && timestampTarget?.koords?.y != null) {
        $("input[name='target_type'][value='coord']").prop("checked", true).trigger("change");
        $("#inputx").val(String(timestampTarget.koords.x)).trigger("change");
        $("#inputy").val(String(timestampTarget.koords.y)).trigger("change");
      }

      updatePlannedAttack(runId, { flag: "sending", statusAt: getServerNow() });
      setTimeout(function () {
        if (!getPlannedAttack(runId)) return;
        const supportButton = $("#target_support");
        if (supportButton.length) {
          supportButton.click();
        } else {
          add_log("Unterstützungsknopf nicht gefunden: Ein erneuter Versuch folgt");
          setTimeout(() => {
            if (getPlannedAttack(runId)) $("#target_support").click();
          }, 1000);
        }
      }, randomInterval(400, 600));
    };
    prepareAttack();
  }
  function onPlaceCancel() {
    add_log("Ausgehende Befehle werden auf Abbruch geprüft");
    var div = $("#commands_outgoings");
    if (div.length > 0) {
      var rows = $("tr.command-row", div).slice(0);
      var row;
      for (var i = 0; i < rows.length; i++) {
        row = rows[i];
        var cell = $("td", row).first();
        var attack_text = $("a span", cell).text();
        const cancelMatch = attack_text.match(/Raus_TS:(\d+)/);
        if (cancelMatch) {
          const runId = getPlannedRunIdByCancel(cancelMatch[1]) || "1";
          location.href = $("a", cell).attr("href") + "&raus=" + encodeURIComponent(runId);
          return;
        }
        const canceledMatch = attack_text.match(/Raus_Canceled_(\d+)/);
        if (
          canceledMatch &&
          getServerNow() - parseInt(canceledMatch[1], 10) < 10000
        ) {
          window.close();
          return;
        }
      }
    }
    add_log("Kein abbrechbarer Rausstellbefehl gefunden");
  }
  function onConfirm() {
    const villageId = getPageAttribute("village");
    const urlRunId = new URLSearchParams(window.location.search).get("raus");
    const pendingKey = "auto_raussteller_pending_" + villageId;
    const runId = urlRunId || sessionStorage.getItem(pendingKey) || "1";
    const runSessionKey = "auto_raussteller_active_" + runId;
    const villageSessionKey = "auto_raussteller_active_" + villageId;
    const isScriptRun = sessionStorage.getItem(runSessionKey) === "true" ||
      sessionStorage.getItem(villageSessionKey) === "true";
    if (!isScriptRun) {
         add_log("Rausstellunterstützung ignoriert: Kein aktiver Rausstellkontext vorhanden");
         return;
    }
    // Session-Marker sofort entfernen, damit manuelle Aktionen in diesem Tab nicht als Rausstellung gelten.
    sessionStorage.removeItem(runSessionKey);
    sessionStorage.removeItem(villageSessionKey);
    sessionStorage.removeItem(pendingKey);

    const config = JSON.parse(storageGet("config"));
    const timestamps = JSON.parse(storageGet("timestamp"));
    const timestamp = timestamps[runId] || timestamps[villageId];
    if (!timestamp || timestamp.start == null || timestamp.cancel == null) {
      add_log("Rausstellunterstützung ignoriert: Keine geplanten Zeitwerte vorhanden");
      return;
    }

    delete timestamps[runId];
    storageSet("timestamp", JSON.stringify(timestamps));
    // Bei verspäteter Ausführung wird die Unterstützung sofort abgeschickt.
    const attackName = "Raus_TS:" + timestamp.cancel;
    const form = $("#command-data-form");
    $("th a", form).first().click();
    $(".rename-icon").click();
    // nur das Umbenennungsfeld setzen, nicht alle Textinputs
    $('input[name="attack_name"]', form).val(attackName);
    $("#attack_name_btn", form).click();

    // Timer UI anzeigen
    $("<div>")
        .attr("class", "error_box")
        .attr("id", "raussteller_timer")
        .text("Rausstellunterstützung wird in Kürze abgeschickt...")
        .insertBefore($("#command-data-form"));

    waitToSend();
    function waitToSend() {
      if (runId !== "1" && !getPlannedAttack(runId)) return;
      var timeLeft = timestamp.start - getServerNow();
      // Der Frontbuffer bestimmt, wie früh vor der geplanten Abschickzeit geklickt wird.
      var timeUntilClick = timeLeft - (config.frontbuffer * 1000);

      if (timeLeft > config.frontbuffer * 1000) {
        var secondsLeft = Math.ceil(timeUntilClick / 1000);
        $("#raussteller_timer").text("Rausstellunterstützung wird in ca. " + secondsLeft + " Sekunden abgeschickt. Fenster nicht schließen!");

        add_log(
          "Rausstellunterstützung wartet: Abschickzeit: " +
            timestamp.start +
            ", dif: " +
            "; verbleibende Zeit: " +
            (timestamp.start - getServerNow())
        );
        setTimeout(function () {
          waitToSend();
        }, Math.min(timeUntilClick, 100));
      } else {
        $("#raussteller_timer").text("Rausstellunterstützung wird jetzt abgeschickt!");
        var btn = $("#troop_confirm_submit");
        const markAsSended = () => updatePlannedAttack(runId, {
          flag: "sended",
          statusAt: getServerNow(),
        });
        if (btn.length > 0) {
            markAsSended();
            btn.click();
        } else {
            add_log("Bestätigungs-Knopf für die Rausstellunterstützung nicht gefunden");
            setTimeout(function() {
              if (runId !== "1" && !getPlannedAttack(runId)) return;
              markAsSended();
              $("#troop_confirm_submit").click();
            }, 500);
        }
      }
    }
  }
  function parseCommandSentAt(arrivalText, durationText, serverDate, serverTime, serverNow) {
    const arrival = arrivalText.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
    const duration = durationText.match(/^(\d+):(\d{2}):(\d{2})$/);
    const date = serverDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const time = serverTime.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
    if (!arrival || !duration || !date || !time || !Number.isFinite(serverNow)) return null;

    const year = Number(arrival[3]) + (arrival[3].length === 2 ? 2000 : 0);
    const arrivalWall = Date.UTC(year, Number(arrival[2]) - 1, Number(arrival[1]), Number(arrival[4]), Number(arrival[5]), Number(arrival[6]));
    const serverWall = Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1]), Number(time[1]), Number(time[2]), Number(time[3]));
    const durationMs = (Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000;
    return arrivalWall - serverWall + Math.floor(serverNow / 1000) * 1000 - durationMs;
  }
  function onInfoCommand() {
    var table = $("#content_value");
    var cancel_link;
    const runId = getPageAttribute("raus");
    $("a", table).each(function () {
      if ($(this).attr("href").indexOf("action=cancel") != -1) {
        cancel_link = $(this).attr("href") + "&raus=" + encodeURIComponent(runId);
      }
    });
    if (cancel_link != undefined) {
      const cancelMatch = $("#command_comment").text().match(/TS:(\d+)/);
      const originalCancelAt = Number(cancelMatch?.[1]);
      if (!Number.isFinite(originalCancelAt)) return;
      const rows = [...table[0].querySelectorAll("tr")];
      const getValue = label => {
        const row = rows.find(item => item.cells[0]?.textContent.trim() === label);
        return row?.cells[row.cells.length - 1]?.textContent.trim() || "";
      };
      const sentAt = parseCommandSentAt(
        getValue("Ankunft:"), getValue("Dauer:"),
        getServerDateTimeText().date, getServerDateTimeText().time, getServerNow()
      );
      if (sentAt === null) {
        UI.ErrorMessage("Raussteller: Abschickzeit der Rausstellunterstützung konnte nicht aus dem Befehl gelesen werden. Bitte manuell abbrechen.");
        return;
      }
      updatePlannedAttack(runId, {
        flag: "sended",
        sentAt,
        confirmedAt: getServerNow(),
        statusAt: getServerNow(),
      });
      planAtts();
      const waitToCancel = () => {
        const attack = getPlannedAttack(runId);
        const config = JSON.parse(storageGet("config"));
        const cancelAt = attack ? getAttackSchedule(attack, config).cancelAt : originalCancelAt;
        const cancelMessage = `Fenster nicht schließen! Diese Rausstellunterstützung wird durch Auto_Raussteller um ${formatServerDateTime(cancelAt)} abgebrochen.`;
        $(".raussteller-cancel-warning").remove();
        table.prepend(
          $("<div>")
            .attr("class", "error_box raussteller-cancel-warning")
            .text(cancelMessage)
        );
        const delay = cancelAt - getServerNow();
        if (delay > 0) {
          setTimeout(waitToCancel, Math.min(delay, 250));
          return;
        }
        const canceledAt = getServerNow();
        updatePlannedAttack(runId, { flag: "canceled", canceledAt });
        $("th a", table).first().click();
        $(".rename-icon").click();
        $('[type="text"]', $("#quickedit-rename")).val("Raus_Canceled_" + canceledAt);
        $(".btn", $("#quickedit-rename")).click();
        location.href = cancel_link;
      };
      waitToCancel();
    } else {
      return;
    }
    const fallbackCancelAt = Number.parseInt(($("#command_comment").text().match(/TS:(\d+)/)?.[1] || "0"), 10);
    if (fallbackCancelAt > 0) {
      table.prepend(
        $("<div>")
          .attr("class", "error_box raussteller-cancel-warning")
          .text(`Fenster nicht schließen! Diese Rausstellunterstützung wird durch Auto_Raussteller um ${formatServerDateTime(fallbackCancelAt)} abgebrochen.`)
      );
    }
  }
  function matchesFilters(attackName, villageId, filterSettings, groupData) {
    const supportedOperators = { text: ["contains", "not_contains"], group: ["in", "not_in"] };
    if ((filterSettings?.rules || []).some(rule => !supportedOperators[rule.field]?.includes(rule.operator))) return false;
    const rules = (filterSettings?.rules || []).filter(rule =>
      String(rule.value || "").trim() !== ""
    );
    if (!rules.length) return true;

    const normalizedName = attackName.trim().toLowerCase();
    const villageGroups = groupData?.groupIdsByVillage.get(String(villageId)) || new Set();
    const results = rules.map(rule => {
      if (rule.field === "text") {
        const value = String(rule.value || "").trim().toLowerCase();
        switch (rule.operator) {
          case "contains": return value !== "" && normalizedName.includes(value);
          case "not_contains": return value !== "" && !normalizedName.includes(value);
          default: return false;
        }
      }

      if (rule.field === "group") {
        if (!groupData) return false;
        switch (rule.operator) {
          case "in": return Boolean(rule.value) && villageGroups.has(String(rule.value));
          case "not_in": return Boolean(rule.value) && !villageGroups.has(String(rule.value));
          default: return false;
        }
      }

      return false;
    });
    return filterSettings.logic === "or" ? results.some(Boolean) : results.every(Boolean);
  }

  function ruleMatchesAttack(rule, attackName, villageId, villageGroups) {
    if (!rule || String(rule.value || "").trim() === "") return false;

    if (rule.field === "text") {
      const value = String(rule.value || "").trim().toLowerCase();
      const normalizedName = String(attackName || "").trim().toLowerCase();
      if (rule.operator === "contains") return normalizedName.includes(value);
      if (rule.operator === "not_contains") return !normalizedName.includes(value);
      return false;
    }

    if (rule.field === "group") {
      if (!villageGroups) return false;
      const villageIsInGroup = villageGroups.has(String(rule.value));
      if (rule.operator === "in") return villageIsInGroup;
      if (rule.operator === "not_in") return !villageIsInGroup;
    }

    return false;
  }

  function groupMatchesAttack(templateGroup, attackName, villageId, villageGroups) {
    const rules = (templateGroup.rules || []).filter(rule =>
      String(rule.value || "").trim() !== ""
    );
    if (!rules.length) return true;

    const results = rules.map(rule => ruleMatchesAttack(rule, attackName, villageId, villageGroups));
    return templateGroup.logic === "or" ? results.some(Boolean) : results.every(Boolean);
  }

  function getIgnoreReason(attackName, villageId, templateGroups, groupData) {
    const villageGroups = groupData?.groupIdsByVillage.get(String(villageId)) || new Set();
    const groups = templateGroups || [];
    const templateMissing = !groups.some(group => group.template) || groups.some(group =>
      !group.template && groupMatchesAttack(group, attackName, villageId, villageGroups)
    );
    return templateMissing
      ? "Keine Vorlage ausgewählt"
      : "Durch Filter ignoriert, wird nicht rausgestellt";
  }

  function resolveTemplateForAttack(attackName, villageId, templateGroups, groupData) {
    const villageGroups = groupData?.groupIdsByVillage.get(String(villageId)) || new Set();

    for (const templateGroup of templateGroups || []) {
      if (!templateGroup.template) continue;
      if (groupMatchesAttack(templateGroup, attackName, villageId, villageGroups)) return templateGroup.template;
    }

    return "";
  }

  async function readNextIncs() {
    const table = $("#incomings_table");
    if (!table[0]) return;

    const rows = $("tr", table).slice(1);
    const headerRow = [...table[0].querySelectorAll("tr")].find(row =>
      [...row.querySelectorAll(":scope > th")].some(header => header.textContent.trim() === "Ankunft")
    );
    const arrivalIndex = headerRow
      ? [...headerRow.querySelectorAll(":scope > th")].findIndex(header => header.textContent.trim() === "Ankunft")
      : -1;
    if (arrivalIndex < 0) throw new Error("Ankunftsspalte nicht gefunden.");
    const config = JSON.parse(storageGet("config"));
    const needsGroups = (config.templateGroups || []).some(templateGroup =>
      (templateGroup.rules || []).some(rule => rule.field === "group")
    );
    let groupData = null;
    const incomingAttacks = [];
    const targetCoordsSeen = [];
    if (needsGroups) {
      try {
        const groupRules = (config.templateGroups || []).flatMap(templateGroup => templateGroup.rules || []);
        groupData = await loadVillageGroups(groupRules);
      } catch (error) {
        add_log("Gruppenfilter konnten nicht ausgewertet werden: " + error.message);
      }
    }

    for (let current = 0; current < rows.length; current++) {
      const row = rows[current];
      if (!row.cells.length || !row.querySelector("td")) continue;
      if (!row.classList.contains("nowrap")) continue;
      const attackName = getAttackName(row);
      const villageId = getVillageID(row);
      const resolvedTemplate = resolveTemplateForAttack(attackName, villageId, config.templateGroups, groupData);
      if (!resolvedTemplate) {
        add_log(`Eingehender Angriff passt zu keiner Vorlagengruppe: ${attackName}`);
        markRausstellerFilterIgnored(row, getIgnoreReason(attackName, villageId, config.templateGroups, groupData));
        continue;
      }

      const timestamp = parseIncomingArrivalAt(
        row.cells[arrivalIndex]?.textContent.trim() || "",
        getServerDateTimeText().date, getServerDateTimeText().time, getServerNow()
      );
      if (timestamp === null) throw new Error("Ankunftszeit konnte nicht gelesen werden.");
      const timeLeft = (timestamp - getServerNow()) / 1000;

      if (timeLeft > config.rereadtime * 60) {
        continue;
      }
      if (getAttackType(row) === "support") continue;

      const villageCoords = getVillageKoords(row);
      if (!villageCoords) {
        add_log("Eingehender Angriff ignoriert: Dorfkoordinaten konnten nicht gelesen werden");
        continue;
      }

      const targetCoords = nearestTarget(villageCoords);
      if (!targetCoords) {
        add_log("Eingehender Angriff ignoriert: Kein gültiges Rausstellziel konfiguriert");
        continue;
      }

      const targetCoordsText = `${targetCoords.x}|${targetCoords.y}`;
      if (!targetCoordsSeen.includes(targetCoordsText)) targetCoordsSeen.push(targetCoordsText);

      incomingAttacks.push({
        row: current,
        attackId: getIncID(row),
        villageId,
        villageCoords: `${villageCoords.x}|${villageCoords.y}`,
        secondsUntilArrival: Math.max(0, Math.ceil(timeLeft)),
        arrivalAt: formatServerDateTime(timestamp),
      });

      const firstCell = $("td", row).first();
      if (firstCell.find(".raussteller-icon").length === 0) {
        const iconContainer = $(".icon-container", firstCell);
        const launchTime = timestamp - (config.frontbuffer * 1000);
        const rausstellerIcon = $('<span class="raussteller-icon" style="font-size: 18px;">🧤</span>');
        setRausstellerTooltip(rausstellerIcon, `Wird um ${formatServerTime(launchTime)} rausgestellt`);
        iconContainer.children().first().after(rausstellerIcon);
      } else {
        const existingIcon = firstCell.find(".raussteller-icon");
        existingIcon
          .removeClass("raussteller-icon-filtered")
          .addClass("raussteller-icon-normal");
        setRausstellerTooltip(
          existingIcon,
          `Wird um ${formatServerTime(timestamp - (config.frontbuffer * 1000))} rausgestellt`
        );
      }


      const incs = JSON.parse(storageGet("incs"));
      incs[getIncID(row)] = {
        village_id: villageId,
        koords: targetCoords,
        template: resolvedTemplate,
        timestamp,
      };
      storageSet("incs", JSON.stringify(incs));
    }
    add_log_object("Eingehende Angriffe ausgewertet", incomingAttacks);
    if (targetCoordsSeen.length) {
      add_log_object("Rausstellziel bestimmt", targetCoordsSeen.length === 1 ? targetCoordsSeen[0] : targetCoordsSeen);
    }
  }
  function parseIncomingArrivalAt(arrivalText, serverDate, serverTime, serverNow) {
    const date = serverDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const time = serverTime.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
    const arrival = arrivalText.match(/^(?:(heute|morgen)\s+um\s+|(?:am\s+)?(\d{1,2})\.(\d{1,2})\.(?:(\d{2}|\d{4}))?\s*(?:um\s+)?)(\d{1,2}):(\d{2}):(\d{2})$/i);
    if (!date || !time || !arrival || !Number.isFinite(serverNow)) return null;

    const serverWall = Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1]), Number(time[1]), Number(time[2]), Number(time[3]));
    let year = Number(date[3]);
    let month = Number(date[2]) - 1;
    let day = Number(date[1]);
    if (arrival[1]) {
      if (arrival[1].toLowerCase() === "morgen") day++;
    } else {
      day = Number(arrival[2]);
      month = Number(arrival[3]) - 1;
      if (arrival[4]) year = Number(arrival[4]) + (arrival[4].length === 2 ? 2000 : 0);
      else if (Date.UTC(year, month, day) < Date.UTC(year, Number(date[2]) - 1, Number(date[1]))) year++;
    }
    const arrivalWall = Date.UTC(year, month, day, Number(arrival[5]), Number(arrival[6]), Number(arrival[7]));
    return arrivalWall - serverWall + Math.floor(serverNow / 1000) * 1000;
  }
  function deleteOldIncs() {
    // Entfernt eingehende Angriffe und geplante Rausstellbefehle nach Ablauf.
    const now = getServerNow();
    const incs = JSON.parse(storageGet("incs"));

    var counter = 0;
    for (const [incId, inc] of Object.entries(incs)) {
      if (inc.timestamp < now) {
        delete incs[incId];
        counter++;
      }
    }
    storageSet("incs", JSON.stringify(incs));
    add_log_object("Veraltete eingehende Angriffe entfernt", String(counter));
    counter = 0;

    const plannedAttacks = JSON.parse(storageGet("planned_atts"));
    const config = JSON.parse(storageGet("config"));
    for (const [villageId, attacks] of Object.entries(plannedAttacks)) {
      plannedAttacks[villageId] = attacks.filter(attack => {
        const schedule = getAttackSchedule(attack, config);
        const isFinished = ["sended", "canceled"].includes(attack.flag);
        const expirationAt = isFinished
          ? (Number.isFinite(Number(attack.returnAt)) ? Number(attack.returnAt) : schedule.returnAt)
          : (Number.isFinite(Number(attack.end)) ? Number(attack.end) : Number(attack.start));
        if (expirationAt + 5000 < now) {
          counter++;
          add_log_object("Veraltete Rausstellunterstützung entfernt", {
            villageId,
            attackIds: attack.inc_id || [],
            status: formatAttackStatus(attack.flag),
            expiredAt: formatServerDateTime(expirationAt),
            reason: isFinished ? "Rückkehrzeit abgelaufen" : "Angriff-Ankunft abgelaufen",
          });
          return false;
        }
        return true;
      });
      if (plannedAttacks[villageId].length === 0) {
        delete plannedAttacks[villageId];
      }
    }
    storageSet("planned_atts", JSON.stringify(plannedAttacks));
    add_log_object("Veraltete geplante Rausstellaktionen entfernt", String(counter));
  }
  function setRausstellerTooltip(icon, text) {
    icon.attr("title", text);
    icon.attr("data-title", text);
    icon.removeAttr("aria-label");
    UI.ToolTip(icon);
  }

  function markRausstellerFilterIgnored(row, reason) {
    const firstCell = $("td", row).first();
    const existingIcon = firstCell.find(".raussteller-icon");
    if (existingIcon.length) {
      existingIcon
        .removeClass("raussteller-icon-normal")
        .addClass("raussteller-icon-filtered")
        .text("🧤")
        .attr("data-ignore-reason", reason);
      setRausstellerTooltip(existingIcon, reason);
      return;
    }

    const iconContainer = $(".icon-container", firstCell);
    if (!iconContainer.length) return;

    const ignoredIcon = $('<span class="raussteller-icon raussteller-icon-filtered" style="font-size: 18px;">🧤</span>');
    ignoredIcon.attr("data-ignore-reason", reason);
    setRausstellerTooltip(ignoredIcon, reason);
    iconContainer.children().first().after(ignoredIcon);
  }
  function formatServerTime(timestamp) {
    if (!Number.isFinite(Number(timestamp))) return "unbekannte Zeit";
    const date = new Date(Number(timestamp));
    const pad = value => String(value).padStart(2, "0");
    return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  }
  function formatServerDateTime(timestamp) {
    if (!Number.isFinite(Number(timestamp))) return "unbekannte Zeit";
    const date = new Date(Number(timestamp));
    const pad = value => String(value).padStart(2, "0");
    return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  }
  function formatAttackStatus(flag) {
    const statusNames = {
      unhandled: "Noch nicht rausgestellt",
      sending: "Wird rausgestellt",
      sended: "Rausgestellt, Abbruch läuft",
      canceled: "Rausgestellt und abgebrochen",
      blocked: "Rausstellung blockiert",
    };
    return statusNames[String(flag)] || `Unbekannter Status: ${String(flag)}`;
  }
  function formatPlannedAttacks(plannedAttacks) {
    const output = [];
    for (const [villageId, attacks] of Object.entries(plannedAttacks || {})) {
      for (const attack of attacks) {
        output.push({
          villageId,
          targetCoords: attack.koords ? `${attack.koords.x}|${attack.koords.y}` : "Nicht verfügbar",
          template: attack.template || "Standardvorlage",
          arrivalAt: Number.isFinite(Number(attack.start)) ? formatServerDateTime(attack.start) : "unbekannte Zeit",
          launchAt: Number.isFinite(Number(attack.launchAt ?? attack.start)) ? formatServerDateTime(attack.launchAt ?? attack.start) : "unbekannte Zeit",
          cancelAt: Number.isFinite(Number(attack.cancelAt)) ? formatServerDateTime(attack.cancelAt) : "unbekannte Zeit",
          returnAt: Number.isFinite(Number(attack.returnAt)) ? formatServerDateTime(attack.returnAt) : "unbekannte Zeit",
          attackIds: attack.inc_id || [],
          status: formatAttackStatus(attack.flag),
          runId: attack.runId || null,
        });
      }
    }
    return output;
  }
  function updateRausstellerTooltips() {
    const config = JSON.parse(storageGet("config") || '{}');
    const plannedAttacks = JSON.parse(storageGet("planned_atts") || '{}');
    const table = $("#incomings_table");
    if (!table[0]) return;

    $("tr.nowrap", table).each(function() {
      const row = this;
      const incId = getIncID(row);
      if (!incId) return;

      let attack = null;
      for (const attacks of Object.values(plannedAttacks)) {
        attack = attacks.find(item => (item.inc_id || []).map(String).includes(String(incId))) || null;
        if (attack) break;
      }

      const icon = $("td", row).first().find(".raussteller-icon");
      if (!icon.length) return;

      if (icon.hasClass("raussteller-icon-filtered")) {
        setRausstellerTooltip(icon, icon.attr("data-ignore-reason"));
        return;
      }

      if (!attack) {
        setRausstellerTooltip(icon, "Wird um unbekannte Zeit rausgestellt");
      } else {
        const schedule = getAttackSchedule(attack, config);
        if (attack.flag === "canceled") {
          const canceledAt = Number.isFinite(Number(attack.canceledAt))
            ? Number(attack.canceledAt)
            : schedule.cancelAt;
          setRausstellerTooltip(icon, `Wurde rausgestellt und abgebrochen — Abbruch um ${formatServerTime(canceledAt)}`);
        } else if (attack.flag === "sended") {
          setRausstellerTooltip(icon, `Wurde rausgestellt, Abbruch um ${formatServerTime(schedule.cancelAt)}`);
        } else if (attack.flag === "sending") {
          setRausstellerTooltip(icon, `Wird um ${formatServerTime(schedule.launchAt)} rausgestellt`);
        } else {
          setRausstellerTooltip(icon, `Wird um ${formatServerTime(schedule.launchAt)} rausgestellt`);
        }
      }
    });
  }
  function getAttackSchedule(attack, config) {
    const puffer = Number(config.frontbuffer) * 1000;
    const launchAt = Number(attack.sentAt ?? attack.launchAt ?? attack.start - puffer);
    const cancelAt = attack.canceledAt != null && Number.isFinite(Number(attack.canceledAt))
      ? Number(attack.canceledAt)
      : launchAt + Math.ceil((Number(attack.end) + 1000 - launchAt) / 2000) * 1000;
    const durationMs = cancelAt - launchAt;
    const returnAt = cancelAt + durationMs;
    return { launchAt, cancelAt, durationMs, returnAt };
  }
  function updatePlannedAttack(runId, updates) {
    if (!runId || runId === "1") return;
    const plannedAttacks = JSON.parse(storageGet("planned_atts"));
    for (const attacks of Object.values(plannedAttacks)) {
      const attack = attacks.find(item => item.runId === runId);
      if (attack) {
        Object.assign(attack, updates);
        storageSet("planned_atts", JSON.stringify(plannedAttacks));
        updateRausstellerTooltips();
        return;
      }
    }
  }
  function getPlannedAttackStatus(runId) {
    const attack = getPlannedAttack(runId);
    return attack ? attack.flag : null;
  }
  function getPlannedAttack(runId) {
    const plannedAttacks = JSON.parse(storageGet("planned_atts"));
    for (const attacks of Object.values(plannedAttacks)) {
      const attack = attacks.find(item => item.runId === runId);
      if (attack) return attack;
    }
    return null;
  }
  function getPlannedRunIdByCancel(cancelAt) {
    const plannedAttacks = JSON.parse(storageGet("planned_atts"));
    for (const attacks of Object.values(plannedAttacks)) {
      const attack = attacks.find(item => Number(item.cancelAt) === Number(cancelAt) && item.runId);
      if (attack) return attack.runId;
    }
    return null;
  }
  function planAtts() {
    const incs = JSON.parse(storageGet("incs"));
    const config = JSON.parse(storageGet("config"));
    const plannedAttacks = JSON.parse(storageGet("planned_atts"));
    const puffer = Number(config.frontbuffer) * 1000;
    const safetyMargin = 5000;

    const activeIncIds = new Set(Object.keys(incs));
    for (const [villageId, attacks] of Object.entries(plannedAttacks)) {
      plannedAttacks[villageId] = attacks.filter(attack => {
        if (["sending", "sended", "canceled", "blocked"].includes(attack.flag)) return true;
        return (attack.inc_id || []).some(incId => activeIncIds.has(String(incId)));
      });
      if (plannedAttacks[villageId].length === 0) delete plannedAttacks[villageId];
    }

    for (const [incId, inc] of Object.entries(incs)) {
      const villageId = String(inc.village_id);
      if (!plannedAttacks[villageId]) plannedAttacks[villageId] = [];
      const villageAttacks = plannedAttacks[villageId];
      if (villageAttacks.some(attack => (attack.inc_id || []).map(String).includes(incId))) continue;

      const alreadyPlannedGlobally = Object.values(plannedAttacks).some(attacks =>
        attacks.some(attack => (attack.inc_id || []).map(String).includes(incId))
      );
      if (alreadyPlannedGlobally) continue;

      villageAttacks.push({
        koords: inc.koords,
        template: inc.template || storageGet("template", ""),
        start: Number(inc.timestamp),
        end: Number(inc.timestamp),
        launchAt: Number(inc.timestamp) - puffer,
        inc_id: [incId],
        flag: "unhandled",
      });
    }

    for (const [villageId, attacks] of Object.entries(plannedAttacks)) {
      const orderedAttacks = attacks.sort((first, second) => first.start - second.start);
      const batches = [];

      for (const attack of orderedAttacks) {
        const previous = batches[batches.length - 1];
        if (!previous) {
          batches.push(attack);
          continue;
        }

        const previousSchedule = getAttackSchedule(previous, config);
        const nextReturnDeadline = attack.start - puffer - safetyMargin;
        if (previousSchedule.returnAt <= nextReturnDeadline ||
          ["canceled", "sended"].includes(attack.flag)) {
          batches.push(attack);
          continue;
        }

        if (previous.flag === "canceled") {
          batches.push(attack);
          continue;
        }

        if (previous.template !== attack.template) {
          batches.push(attack);
          continue;
        }

        previous.end = Math.max(previous.end, attack.end);
        previous.start = Math.min(previous.start, attack.start);
        if (!["sending", "sended"].includes(previous.flag)) {
          previous.launchAt = previous.start - puffer;
        }
        previous.inc_id = [...new Set([...(previous.inc_id || []).map(String), ...(attack.inc_id || []).map(String)])];
      }

      plannedAttacks[villageId] = batches;
    }
    storageSet("planned_atts", JSON.stringify(plannedAttacks));
  }
  function nearestTarget(koords) {
    const targetList = JSON.parse(storageGet("target_list"));
    const villageX = Number(koords.x);
    const villageY = Number(koords.y);
    if (!Number.isFinite(villageX) || !Number.isFinite(villageY)) return null;

    let bestTarget = null;
    let bestDistance = Infinity;
    for (const target of Object.values(targetList || {})) {
      const targetX = Number(target.x);
      const targetY = Number(target.y);
      if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) continue;
      const distance = Math.hypot(villageX - targetX, villageY - targetY);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestTarget = { x: targetX, y: targetY, distance };
      }
    }
    return bestTarget;
  }
  function parseTargetCoordinates(value) {
    const match = String(value).match(/(?:^|\D)(\d{3})\s*\|\s*(\d{3})(?!\d)/);
    return match ? { x: match[1], y: match[2] } : null;
  }
  function getAttackName(row) {
    var cell = $("td", row).eq(0);
    var incName = $(".quickedit-label", cell).first();
    return incName.text().trim();
  }
  function getAttackType(row) {
    const commandType = $(row).find("[data-command-type]").first().attr("data-command-type");
    return commandType ? String(commandType).trim().toLowerCase() : "unknown";
  }
  function getVillageID(row) {
    var cell = $("td", row).eq(1);
    var link = $("a", cell).attr("href");
    var id = parseInt(link.substring(link.indexOf("village=") + 8));

    return id;
  }
  function getVillageKoords(row) {
    var cell = $("td", row).eq(1);
    var text = $("a", cell).text();
    // Koordinaten bevorzugt im Format (XXX|YYY) lesen
    var match = text.match(/\((\d+)\|(\d+)\)/);
    if (match) {
        return { "x": parseInt(match[1]), "y": parseInt(match[2]) };
    }
    // Fallback, falls die sichtbare Koordinatenform anders aufgebaut ist
    var tab = text.match(/\w+/g);
    if (!tab || tab.length < 3) {
        add_log("Dorfkoordinaten konnten nicht gelesen werden: " + text);
        return null;
    }
    var koords = {
      x: Number.parseInt(tab[tab.length - 3], 10),
      y: Number.parseInt(tab[tab.length - 2], 10),
    };
    return Number.isFinite(koords.x) && Number.isFinite(koords.y) ? koords : null;
  }
  function getIncID(row) {

    var cell = $("td", row).eq(0);
    var link = $("a", cell).first().attr("href");
    var id = parseInt(link.substring(link.indexOf("id=") + 3));

    return id;
  }
  function init_UI() {
    // Menüeintrag der Raussteller-Oberfläche
    var option_link = $("<a>")
      .attr("href", "#")
      .attr("id", "option_link")
      .click(function () {
        toggleSettingsVisibility();
      });
    option_link.append(
      $("<span>").attr("title", "Auto_Raussteller Status").attr("id", "status_symbol")
        .attr("class", getSymbolStatus()),
      "Rausstellen / ",
      $("<span>").attr("title", "Auto Rename Status").attr("id", "rename_status_symbol")
        .attr("class", getRenameSymbolStatus()),
      "Rename"
    );
    $("#menu_row").prepend(
      $("<td>").attr("class", "menu-item").append(option_link)
    );

    // Einstellungsdialog
    var settingsDivVisible = false;
    var overlay = $("<div>").addClass("raussteller-overlay")
      .css({
        position: "fixed",
        "z-index": "99999",
        inset: "0",
        "background-color": "rgba(0,0,0,0.55)",
        display: "none",
      })
      .appendTo($("body"));
    var settingsDiv = $("<div>").addClass("raussteller-dialog vis")
      .css({
        position: "fixed",
        "z-index": "100000",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        width: "min(680px, calc(100vw - 24px))",
        "box-sizing": "border-box",
        "max-height": "min(88vh, 760px)",
        overflow: "auto",
        "background-color": "#f4e4bc",
        border: "1px solid #603000",
        "border-radius": "0",
        display: "none",
        padding: "0",
      })
      .appendTo($("body"));
    function toggleSettingsVisibility() {
      if (settingsDivVisible) {
        overlay.hide();
        settingsDiv.hide();
      } else {
        overlay.show();
        settingsDiv.show();
        renderTemplateGroups();
        loadTemplateCatalogForUI();
      }

      settingsDivVisible = !settingsDivVisible;
    }
    overlay.on("click", event => {
      if (event.target === overlay[0]) toggleSettingsVisibility();
    });
    $(document).on("keydown.raussteller", event => {
      if (event.key === "Escape" && settingsDivVisible) toggleSettingsVisibility();
    });
    const header = $("<div>").addClass("raussteller-dialog-header")
      .css({ display: "flex", "align-items": "center", "justify-content": "space-between" });
    const titleBlock = $("<div>");
    $("<h2>").text("Auto: Raussteller").css({ margin: "0", "font-size": "14px", "line-height": "1.2" }).appendTo(titleBlock);
    $("<div>").text("Läuft unter Übersicht -> Eintreffend.").css({ "font-size": "11px", "margin-top": "1px" }).appendTo(titleBlock);
    header.append(titleBlock);
    $("<button>").attr("type", "button").addClass("btn").attr("aria-label", "Schließen")
      .text("×").on("click", toggleSettingsVisibility).appendTo(header);
    settingsDiv.append(header);
    $("<style>").text(`
      .raussteller-dialog .input { max-width: 100%; box-sizing: border-box; }
      .raussteller-dialog-header { min-height: 36px; padding: 6px 10px; box-sizing: border-box; background: #c1a264; border-bottom: 1px solid #603000; }
      .raussteller-dialog .vis td { vertical-align: middle; padding: 2px 4px; }
      .raussteller-dialog .raussteller-section td { padding-top: 7px; padding-bottom: 2px; font-weight: bold; }
      .raussteller-dialog input.input, .raussteller-dialog select.input {
        background: #fff; color: #000; border: 1px solid #c1a264; border-radius: 3px;
        padding: 3px 6px; font: 12px Arial, sans-serif;
      }
      .raussteller-dialog input.input { height: 24px; }
      .raussteller-dialog select.input { height: 28px; }
      .raussteller-filter-editor { display: grid; gap: 6px; }
      .raussteller-filter-editor > :empty { display: none; }
      .raussteller-filter-header, .raussteller-filter-row {
        display: grid; grid-template-columns: minmax(100px, 1fr) minmax(130px, 1.3fr) minmax(120px, 1.2fr) minmax(150px, 1.2fr) 32px;
        gap: 6px; align-items: center; padding: 6px;
      }
      .raussteller-filter-header { font-weight: bold; border-bottom: 1px solid #ad8b60; }
      .raussteller-filter-row { background: rgba(255,255,255,.25); border-bottom: 1px solid rgba(139,90,43,.2); }
      .raussteller-filter-row:nth-child(even) { background: rgba(139,90,43,.08); }
      .raussteller-filter-row .input { width: 100%; min-width: 0; }
      .raussteller-filter-row button { width: 32px; }
      .raussteller-dialog .raussteller-field { width: 254px; max-width: 100%; box-sizing: border-box; }
      .raussteller-interval-range { display: flex; align-items: center; gap: 6px; }
      .raussteller-interval-range > span { width: 28px; flex: none; }
      .raussteller-interval-range .input { flex: 1; width: 0; min-width: 0; }
      .raussteller-rename-range { display: flex; align-items: center; gap: 6px; }
      .raussteller-rename-range input[type="checkbox"] { flex: none; margin: 0; }
      .raussteller-rename-range .input { flex: 1; width: 0; min-width: 0; }
      .raussteller-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 0 8px 8px; }
      .raussteller-template-groups { display: grid; gap: 6px; }
      .raussteller-template-group-card { border: 1px solid #c1a264; background: rgba(255,255,255,.22); padding: 6px; }
      .raussteller-template-group-header { display: grid; grid-template-columns: 82px minmax(100px, 1fr) minmax(150px, 1fr) minmax(150px, 1fr) 32px 32px 32px; gap: 6px; align-items: center; margin-bottom: 6px; }
      .raussteller-template-rules { display: grid; gap: 4px; }
      .raussteller-template-rule { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(130px, 1fr) minmax(150px, 1.2fr) 32px; gap: 6px; align-items: center; }
      .raussteller-template-groups-editor { display: grid; gap: 8px; }
      @media (max-width: 600px) {
        .raussteller-template-group-header { grid-template-columns: 70px minmax(0, 1fr) 32px 32px 32px; }
        .raussteller-template-group-header .raussteller-template-template-select { grid-column: 1 / 4; }
        .raussteller-template-rule { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 32px; }
      }
      .raussteller-icon-filtered { position: relative; display: inline-block; }
      .raussteller-icon-filtered::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        top: 52%;
        height: 2px;
        background: #d32f2f;
        transform: rotate(-45deg);
        transform-origin: center;
        pointer-events: none;
      }
      @media (max-width: 600px) {
        .raussteller-filter-header { display: none; }
        .raussteller-filter-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 32px; }
        .raussteller-filter-row .raussteller-filter-value { grid-column: 1 / 3; }
        .raussteller-filter-row .raussteller-filter-template { grid-column: 1 / 3; }
        .raussteller-filter-row button { grid-column: 3; grid-row: 1 / 3; }
      }
    `).appendTo(document.head);
    // Dialoginhalt
    var settingsTable = $("<table>").addClass("vis").css({ width: "calc(100% - 16px)", margin: "8px" }).appendTo(settingsDiv);
    function addRow(desc, content) {
      $("<tr>")
        .append($("<td>").append(desc))
        .append($("<td>").append(content))
        .appendTo(settingsTable);
    }
    function addSection(title) {
      $("<tr>").addClass("raussteller-section")
        .append($("<td>").attr("colspan", 2).text(title)).appendTo(settingsTable);
    }
    var input_rereadtime = $("<input>")
      .attr("type", "number")
      .attr("min", "1")
      .addClass("input")
      .val(JSON.parse(storageGet("config")).rereadtime)
      .on("input", function () {
        const value = Number.parseInt($(this).val(), 10);
        if (Number.isFinite(value) && value > 0) {
          const currentConfig = JSON.parse(storageGet("config"));
          currentConfig.rereadtime = value;
          storageSet("config", JSON.stringify(currentConfig));
        }
      });
    const intervalConfig = JSON.parse(storageGet("config"));
    const input_cycle_interval_min = $("<input>")
      .attr("type", "number")
      .attr("min", "1")
      .attr("step", "1")
      .attr("aria-label", "Minimale Sekunden für zyklische Auswertung")
      .addClass("input")
      .val(intervalConfig.cycleIntervalMin);
    const input_cycle_interval_max = $("<input>")
      .attr("type", "number")
      .attr("min", "1")
      .attr("step", "1")
      .attr("aria-label", "Maximale Sekunden für zyklische Auswertung")
      .addClass("input")
      .val(intervalConfig.cycleIntervalMax);
    function saveCycleInterval() {
      const minInterval = Number(input_cycle_interval_min.val());
      const maxInterval = Number(input_cycle_interval_max.val());
      const validInterval = Number.isInteger(minInterval) && minInterval > 0 &&
        Number.isInteger(maxInterval) && maxInterval >= minInterval;
      input_cycle_interval_min.attr("aria-invalid", validInterval ? "false" : "true");
      input_cycle_interval_max.attr("aria-invalid", validInterval ? "false" : "true");
      if (!validInterval) return;

      const currentConfig = JSON.parse(storageGet("config"));
      currentConfig.cycleIntervalMin = minInterval;
      currentConfig.cycleIntervalMax = maxInterval;
      storageSet("config", JSON.stringify(currentConfig));
    }
    input_cycle_interval_min.on("input", saveCycleInterval);
    input_cycle_interval_max.on("input", saveCycleInterval);
    var input_buffertime = $("<input>")
      .attr("type", "number")
      .attr("min", "1")
      .addClass("input")
      .val(JSON.parse(storageGet("config")).frontbuffer)
      .on("input", function () {
        if (parseInt($(this).val()) > 0) {
          var config = JSON.parse(storageGet("config"));
          config.frontbuffer = parseInt($(this).val());
          storageSet("config", JSON.stringify(config));
        }
      });
    var select_debug = $("<select>")
      .append($("<option>").text("Aus").attr("value", "false"))
      .append($("<option>").text("An").attr("value", "true"))
      .change(function () {
        var config = JSON.parse(storageGet("config"));
        config.debug = $("option:selected", $(this)).val();
        storageSet("config", JSON.stringify(config));
      });
    const storedTarget = JSON.parse(storageGet("target_list"))["0"];
    const inputTarget = $("<input>").attr("type", "text").addClass("input")
      .attr("aria-label", "Rausstell-Ziel")
      .val(`${storedTarget.x}|${storedTarget.y}`)
      .on("input", function () {
        const target = parseTargetCoordinates($(this).val());
        $(this).attr("aria-invalid", target ? "false" : "true");
        if (!target) return;
        const targetList = JSON.parse(storageGet("target_list"));
        targetList["0"] = target;
        storageSet("target_list", JSON.stringify(targetList));
        $(this).val(`${target.x}|${target.y}`);
      }).on("blur", function () {
        const target = JSON.parse(storageGet("target_list"))["0"];
        $(this).val(`${target.x}|${target.y}`).attr("aria-invalid", "false");
      });
    let templateCatalog = [];
    let templateCatalogLoadPromise = null;
    let templateGroups = JSON.parse(storageGet("config")).templateGroups || [];
    let availableVillageGroups = null;

    function parseTemplateCatalog(sourceDocument) {
      return [...sourceDocument.querySelectorAll("a.troop_template_selector[data-template-id]")]
        .map(link => {
          const id = link.getAttribute("data-template-id") || "";
          const name = link.textContent.trim();
          return id && name ? { id, name } : null;
        })
        .filter(Boolean);
    }

    function setTemplateCatalog(catalog) {
      templateCatalog = catalog;

      const validTemplateIds = new Set(catalog.map(item => item.id));
      let removedTemplates = 0;
      let configChanged = false;
      for (const templateGroup of templateGroups) {
        const configuredTemplate = String(templateGroup.template || "");
        if (!configuredTemplate) continue;
        const id = configuredTemplate.includes("#")
          ? configuredTemplate.slice(configuredTemplate.lastIndexOf("#") + 1)
          : configuredTemplate;
        if (validTemplateIds.has(id)) {
          if (configuredTemplate !== id) {
            templateGroup.template = id;
            configChanged = true;
          }
        } else {
          templateGroup.template = "";
          configChanged = true;
          removedTemplates++;
        }
      }
      if (configChanged) saveTemplateGroups();
      if (removedTemplates) {
        UI.ErrorMessage(`${removedTemplates} gespeicherte Truppenvorlage(n) ist/sind nicht mehr vorhanden. Bitte neu auswählen.`);
      }

      return catalog;
    }

    async function loadTemplateCatalogLive() {
      let sourceDocument = document;
      if (!sourceDocument.querySelector("a.troop_template_selector[data-template-id]")) {
        const url = TribalWars.buildURL("GET", "place", { mode: "command" });
        add_log("Vorlagen von Versandseite laden: " + url);
        const response = await fetch(url, { credentials: "include" });
        if (!response.ok) throw new Error("Truppenvorlagen konnten nicht geladen werden.");

        const html = await response.text();
        sourceDocument = new DOMParser().parseFromString(html, "text/html");
      }

      const catalog = parseTemplateCatalog(sourceDocument);
      add_log_object("Erkannte Truppenvorlagen (ID/Name)", catalog);
      if (!catalog.length) add_log("Keine Vorlagen mit data-template-id gefunden.");
      return setTemplateCatalog(catalog);
    }
    const templateGroupEditor = $("<div>").addClass("raussteller-template-groups");

    function saveTemplateGroups() {
      const currentConfig = JSON.parse(storageGet("config"));
      currentConfig.templateGroups = templateGroups;
      storageSet("config", JSON.stringify(currentConfig));
    }

    function loadAvailableVillageGroups() {
      if (availableVillageGroups) return Promise.resolve(availableVillageGroups);
      return loadGroupCatalog().then(groups => {
        availableVillageGroups = groups.filter(group =>
          !/ungrouped|no group|ohne gruppe|keine gruppe/i.test(`${group.type} ${group.name}`) &&
          !/^(all|alle|all villages|alle dörfer)$/i.test(group.name.trim()) && group.id !== "0"
        );
        return availableVillageGroups;
      });
    }

    function renderTemplateGroups() {
      templateGroupEditor.empty();

      templateGroups.forEach((templateGroup, groupIndex) => {
        templateGroup.rules = templateGroup.rules || [];
        templateGroup.logic = templateGroup.logic === "or" ? "or" : "and";

        const card = $("<div>").addClass("raussteller-template-group-card");
        const header = $("<div>").addClass("raussteller-template-group-header");
        const priority = $("<strong>").text(`${groupIndex + 1}. Gruppe`);

        const nameInput = $("<input>").attr("type", "text").addClass("input").attr("aria-label", "Gruppenname").val(templateGroup.name || `Gruppe ${groupIndex + 1}`)
          .on("input", function() {
            templateGroup.name = $(this).val();
            saveTemplateGroups();
          });

        const logicSelect = $("<select>").addClass("input").attr("aria-label", "Bedingungsverknüpfung").append(
          $("<option>").val("and").text("Alle Bedingungen (UND)"),
          $("<option>").val("or").text("Mindestens eine (ODER)")
        ).val(templateGroup.logic).on("change", function() {
          templateGroup.logic = $(this).val();
          saveTemplateGroups();
        });

        const templateSelect = $("<select>").addClass("input raussteller-template-template-select").attr("aria-label", "Rausstellvorlage");
        templateSelect.append($("<option>").val("").text("Vorlage auswählen"));
        templateCatalog.forEach(item => templateSelect.append($("<option>").val(item.id).text(item.name)));
        templateSelect.val(templateGroup.template || "").on("change", function() {
          templateGroup.template = $(this).val() || "";
          saveTemplateGroups();
        });

        const upButton = $("<button>").attr("type", "button").addClass("btn").text("▲").attr("title", "Priorität erhöhen").on("click", function() {
          if (groupIndex === 0) return;
          [templateGroups[groupIndex - 1], templateGroups[groupIndex]] = [templateGroups[groupIndex], templateGroups[groupIndex - 1]];
          saveTemplateGroups();
          renderTemplateGroups();
        });
        const downButton = $("<button>").attr("type", "button").addClass("btn").text("▼").attr("title", "Priorität verringern").on("click", function() {
          if (groupIndex >= templateGroups.length - 1) return;
          [templateGroups[groupIndex], templateGroups[groupIndex + 1]] = [templateGroups[groupIndex + 1], templateGroups[groupIndex]];
          saveTemplateGroups();
          renderTemplateGroups();
        });
        const removeButton = $("<button>").attr("type", "button").addClass("btn").text("−").attr("title", "Gruppe entfernen").on("click", function() {
          templateGroups.splice(groupIndex, 1);
          saveTemplateGroups();
          renderTemplateGroups();
        });

        header.append(priority, nameInput, logicSelect, templateSelect, upButton, downButton, removeButton).appendTo(card);

        const rulesEditor = $("<div>").addClass("raussteller-template-rules");

        function renderRules() {
          rulesEditor.empty();
          templateGroup.rules.forEach((rule, ruleIndex) => {
            const ruleRow = $("<div>").addClass("raussteller-template-rule");
            const field = $("<select>").addClass("input").append(
              $("<option>").val("text").text("Angriffsname"),
              $("<option>").val("group").text("Dorfgruppe")
            ).val(rule.field || "text");

            const operator = $("<select>").addClass("input");
            const valueControl = $("<span>");

            function renderRuleValue() {
              valueControl.empty();
              if (rule.field === "group") {
                const groupSelect = $("<select>").addClass("input").append($("<option>").val("").text("Gruppe laden…"));
                loadAvailableVillageGroups().then(groups => {
                  groupSelect.empty().append($("<option>").val("").text("Dorfgruppe wählen"));
                  groups.forEach(group => groupSelect.append($("<option>").val(group.id).text(group.name)));
                  groupSelect.val(rule.value || "");
                });
                groupSelect.on("change", function() {
                  rule.value = $(this).val();
                  saveTemplateGroups();
                });
                valueControl.append(groupSelect);
              } else {
                const textInput = $("<input>").attr("type", "text").addClass("input").attr("placeholder", "Text enthält …").val(rule.value || "")
                  .on("input", function() {
                    rule.value = $(this).val();
                    saveTemplateGroups();
                  });
                valueControl.append(textInput);
              }
            }

            operator.empty();
            if (rule.field === "group") {
              operator.append($("<option>").val("in").text("Ist in Gruppe"), $("<option>").val("not_in").text("Ist nicht in Gruppe"));
            } else {
              operator.append($("<option>").val("contains").text("enthält Text"), $("<option>").val("not_contains").text("enthält Text nicht"));
            }
            operator.val(rule.operator || (rule.field === "group" ? "in" : "contains"));

            field.on("change", function() {
              rule.field = $(this).val();
              rule.operator = rule.field === "group" ? "in" : "contains";
              rule.value = "";
              saveTemplateGroups();
              renderRules();
            });
            operator.on("change", function() {
              rule.operator = $(this).val();
              saveTemplateGroups();
            });

            renderRuleValue();

            const removeRule = $("<button>").attr("type", "button").addClass("btn").text("−").attr("title", "Bedingung entfernen").on("click", function() {
              templateGroup.rules.splice(ruleIndex, 1);
              saveTemplateGroups();
              renderRules();
            });

            ruleRow.append(field, operator, valueControl, removeRule).appendTo(rulesEditor);
          });

          if (!templateGroup.rules.length) {
            rulesEditor.append($("<div>").text("Keine Bedingungen: Gruppe passt auf alle Angriffe."));
          }
        }

        renderRules();

        const addRule = $("<button>").attr("type", "button").addClass("btn").text("+ Bedingung").on("click", function() {
          templateGroup.rules.push({ field: "text", operator: "contains", value: "" });
          saveTemplateGroups();
          renderRules();
        });

        card.append(rulesEditor, addRule).appendTo(templateGroupEditor);
      });

      if (!templateGroups.length) {
        templateGroupEditor.append($("<div>").text("Keine Vorlagengruppe vorhanden."));
      }
    }

    const addTemplateGroup = $("<button>").attr("type", "button").addClass("btn").text("+ Gruppe").on("click", function() {
      templateGroups.push({
        name: `Gruppe ${templateGroups.length + 1}`,
        logic: "and",
        rules: [],
        template: "",
      });
      saveTemplateGroups();
      renderTemplateGroups();
    });

    function loadTemplateCatalogForUI() {
      if (templateCatalogLoadPromise) return;
      templateCatalogLoadPromise = loadTemplateCatalogLive().then(() => {
        renderTemplateGroups();
      }).catch(error => {
        add_log("Vorlagenkatalog konnte nicht geladen werden: " + error.message);
        const fallbackCatalog = JSON.parse(storageGet("template_catalog", "[]")).map(item => {
          const legacyValue = String(item.template || "");
          const separatorIndex = legacyValue.lastIndexOf("#");
          return {
            id: item.id || (separatorIndex >= 0 ? legacyValue.slice(separatorIndex + 1) : ""),
            name: item.name || (separatorIndex >= 0 ? legacyValue.slice(0, separatorIndex) : ""),
          };
        }).filter(item => item.id && item.name);
        add_log_object("Vorlagen-Fallback (ID/Name)", fallbackCatalog);
        if (fallbackCatalog.length) setTemplateCatalog(fallbackCatalog);
        else templateCatalog = [];
        renderTemplateGroups();
        UI.ErrorMessage("Raussteller: " + error.message);
        templateCatalogLoadPromise = null;
      });
    }

    const filterEditor = $("<div>").addClass("raussteller-template-groups-editor").append(templateGroupEditor, addTemplateGroup);

    $(
      "option[value=" + JSON.parse(storageGet("config")).debug + "]",
      select_debug
    ).prop("selected", true);

    addSection("Vorlagengruppen nach Priorität");
    $("<tr>").append($("<td>").attr("colspan", 2).append(filterEditor)).appendTo(settingsTable);
    addSection("Zeiten");
    [input_rereadtime, input_buffertime, inputTarget].forEach(input => input.addClass("raussteller-field"));
    select_debug.addClass("input raussteller-field");
    addRow(
      $("<span>").text("Die nächsten X Minuten einlesen: "),
      input_rereadtime
    );
    const cycleIntervalInputs = $("<div>").addClass("raussteller-interval-range raussteller-field")
      .append($("<span>").text("Min"), input_cycle_interval_min,
        $("<span>").text("Max"), input_cycle_interval_max);
    addRow($("<span>").text("Min/Max Sekunden für zyklische Auswertung:"), cycleIntervalInputs);
    addRow($("<span>").text("Angstsekunden/Puffer (>0): "), input_buffertime);
    addSection("Allgemeine Einstellungen");
    addRow($("<span>").text("Rausstell-Ziel:"), inputTarget);
    const chooseTemplate = $("<a>").addClass("btn").attr("target", "_blank").attr("rel", "noopener")
      .attr("href", TribalWars.buildURL("GET", "place", { mode: "templates" })).text("Truppen Vorlagen");
    function onAutoRenameChanged() {
      storage.removeItem(storagePrefix + "auto_rename_next");
      if (getPageAttribute("screen") === "overview_villages" && getPageAttribute("mode") === "incomings") {
        scheduleAutoRename();
      }
    }
    const checkbox_auto_rename = $("<input>")
      .attr("type", "checkbox")
      .attr("aria-label", "Auto Rename aktiv")
      .prop("checked", JSON.parse(storageGet("config")).autoRename === "true")
      .on("change", function () {
        const currentConfig = JSON.parse(storageGet("config"));
        currentConfig.autoRename = String(this.checked);
        storageSet("config", JSON.stringify(currentConfig));
        $("#rename_status_symbol").attr("class", getRenameSymbolStatus());
        onAutoRenameChanged();
      });
    function createAutoRenameInput(key, min, label) {
      return $("<input>")
        .attr({ type: "number", min, step: 1, "aria-label": label })
        .addClass("input")
        .val(JSON.parse(storageGet("config"))[key])
        .on("change", function () {
          const currentConfig = JSON.parse(storageGet("config"));
          const value = Number($(this).val());
          if ($(this).val() === "" || !Number.isInteger(value) || value < min) {
            $(this).val(currentConfig[key]);
            return;
          }
          currentConfig[key] = value;
          storageSet("config", JSON.stringify(currentConfig));
          onAutoRenameChanged();
        });
    }
    const autoRenameLabel = $("<span>").text("Auto Rename alle Xmin?")
      .attr("title", "Benennt jede X Minuten +/- Random die Angriffe um");
    const autoRenameInputs = $("<div>").addClass("raussteller-rename-range raussteller-field").append(
      checkbox_auto_rename,
      $("<span>").text("Intervall"),
      createAutoRenameInput("autoRenameMinutes", 1, "Intervall in Minuten"),
      $("<span>").text("Random").attr("title", "+/- Sekunden"),
      createAutoRenameInput("autoRenameRandom", 0, "Random in Sekunden (+/-)")
    );
    addRow(autoRenameLabel, autoRenameInputs);
    UI.ToolTip(autoRenameLabel);
    addRow($("<span>").text("Debugmodus:"), select_debug);
    // Aktionsleiste
    const actions = $("<div>").addClass("raussteller-actions").appendTo(settingsDiv);
    $("<button>").addClass("btn")
      .text("Start/Stop")
      .click(function () {
        toggleRunning();
      })
      .appendTo(actions);
    $("<button>").addClass("btn")
      .text("Restart")
      .attr("title", "Aktuelle Einstellungen übernehmen und Skript neu starten")
      .click(function () {
        restartScript();
      })
      .appendTo(actions);
    chooseTemplate.appendTo(actions);
    $("<button>").addClass("btn")
      .css({ "margin-left": "auto" })
      .text("Schließen")
      .click(function () {
        toggleSettingsVisibility();
      })
      .appendTo(actions);
  }
  function normalizeAndStoreSettings() {
    const currentConfig = { ...DEFAULT_CONFIG, ...JSON.parse(storageGet("config") || "{}") };
    currentConfig.filters = currentConfig.filters && Array.isArray(currentConfig.filters.rules)
      ? {
          logic: currentConfig.filters.logic === "or" ? "or" : "and",
          rules: currentConfig.filters.rules,
        }
      : { logic: "and", rules: [] };
    delete currentConfig.backbuffer;
    if (!Array.isArray(currentConfig.templateGroups)) currentConfig.templateGroups = [];
    storageSet("config", JSON.stringify(currentConfig));
    return currentConfig;
  }
  function applyCurrentRuntimeSettings(clearIncomingCache) {
    normalizeAndStoreSettings();

    const targetList = JSON.parse(storageGet("target_list") || '{"0":{"x":500,"y":500}}');
    const target = targetList["0"];
    if (target && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y))) {
      targetList["0"] = { x: Number(target.x), y: Number(target.y) };
      storageSet("target_list", JSON.stringify(targetList));

      const plannedAttacks = JSON.parse(storageGet("planned_atts") || "{}");
      for (const attacks of Object.values(plannedAttacks)) {
        for (const attack of attacks) {
          if (!["sended", "canceled", "sending", "blocked"].includes(attack.flag)) {
            attack.koords = { x: Number(target.x), y: Number(target.y), distance: 0 };
          }
        }
      }
      storageSet("planned_atts", JSON.stringify(plannedAttacks));
    }

    if (clearIncomingCache) {
      storageSet("incs", "{}");
      storageSet("planned_atts", "{}");
      storageSet("timestamp", "{}");
    }

    const settings = normalizeAndStoreSettings();
    const template = storageGet("template", "");
    const settingsObject = {
      running: settings.running === "true",
      debug: settings.debug === "true",
      readNextMinutes: settings.rereadtime,
      fearSeconds: settings.frontbuffer,
      targetCoords: target && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y))
        ? `${target.x}|${target.y}`
        : "Nicht konfiguriert",
      filters: settings.filters,
      templateGroups: settings.templateGroups,
    };
    if (settingsObject.debug) {
      console.log("[Auto: Raussteller] Current settings applied", settingsObject);
    }
  }
  function toggleRunning() {
    const config = normalizeAndStoreSettings();
    config.running = config.running === "true" ? "false" : "true";
    storageSet("config", JSON.stringify(config));
    clearRunningState();
    applyCurrentRuntimeSettings(true);
    add_log(config.running === "true"
      ? "Raussteller gestartet. Status: Aktiv."
      : "Raussteller gestoppt. Status: Inaktiv.");
    location.reload();
  }
  function restartScript() {
    const config = normalizeAndStoreSettings();
    config.running = "true";
    storageSet("config", JSON.stringify(config));
    clearRunningState();
    applyCurrentRuntimeSettings(true);
    add_log("Raussteller restartet: Status Aktiv.");
    location.reload();
  }
  function clearRunningState() {
    storageSet("incs", "{}");
    storageSet("planned_atts", "{}");
    storageSet("timestamp", "{}");
  }
  function getSymbolStatus() {
    if (JSON.parse(storageGet("config")).running === "true") {
      return "icon friend online";
    } else {
      return "icon friend offline";
    }
  }
  function getRenameSymbolStatus() {
    return JSON.parse(storageGet("config")).autoRename === "true"
      ? "icon friend online"
      : "icon friend offline";
  }
  function add_log(text) {
    if (JSON.parse(storageGet("config")).debug === "true") {
      const now = new Date();
      const pad = value => String(value).padStart(2, "0");
      const timestamp = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${String(now.getFullYear()).slice(-2)} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      console.log(`[Auto_Raussteller ${timestamp}] ${text}`);
    }
  }
  function add_log_object(message, value) {
    if (JSON.parse(storageGet("config")).debug !== "true") return;
    const now = new Date();
    const pad = valueToPad => String(valueToPad).padStart(2, "0");
    const timestamp = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${String(now.getFullYear()).slice(-2)} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    console.log(`[Auto_Raussteller ${timestamp}] ${message}`, value);
  }
  function timeConverter(timestamp) {
    var a = new Date(timestamp);
    var months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    var year = a.getFullYear();
    var month = months[a.getMonth()];
    var date = a.getDate();
    var hour = a.getHours();
    var min = a.getMinutes();
    var sec = a.getSeconds();
    var time =
      date + " " + month + " " + year + " " + hour + ":" + min + ":" + sec;
    return time;
  }
  function randomInterval(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  function percentage_randomInterval(average, deviation) {
    average = parseInt(average);
    deviation = deviation > 100 ? 1 : deviation / 100;
    return randomInterval(average * (1 + deviation), average * (1 - deviation));
  }
  function getPageAttribute(attribute) {
    const value = new URLSearchParams(window.location.search).get(attribute);
    return value === null ? "0" : value;
  }
});
