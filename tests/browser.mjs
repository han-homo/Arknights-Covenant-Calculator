import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as pause } from "node:timers/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const artifacts = resolve(root, ".cache", "qa");
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(join(artifacts, "edge-"));
const downloads = join(profile, "downloads");
await mkdir(downloads);
const browser = process.env.BROWSER_EXE || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
await access(browser);
const child = spawn(browser, ["--headless=new", "--no-first-run", "--disable-background-networking",
  "--disable-component-update", "--disable-extensions", "--disable-sync", "--no-default-browser-check",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { windowsHide: true, stdio: "ignore" });

async function poll(probe, description, attempts = 160) {
  for (let i = 0; i < attempts; i++) {
    try {
      const value = await probe();
      if (value) return value;
    } catch { /* The browser and DOM initialize asynchronously. */ }
    await pause(60);
  }
  throw new Error("Timed out while checking " + description);
}

class DevTools {
  constructor(url) {
    this.pending = new Map();
    this.events = new Map();
    this.sequence = 0;
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const waiting = this.pending.get(message.id);
        if (waiting) {
          this.pending.delete(message.id);
          clearTimeout(waiting.timer);
          if (message.error) waiting.reject(new Error(message.error.message));
          else waiting.resolve(message.result);
        }
      } else {
        for (const callback of this.events.get(message.method) ?? []) callback(message.params);
      }
    });
  }
  on(type, callback) {
    this.events.set(type, [...this.events.get(type) ?? [], callback]);
  }
  async call(method, params = {}) {
    await this.ready;
    const id = ++this.sequence;
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + " timed out"));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
    });
    this.ws.send(JSON.stringify({ id, method, params }));
    return response;
  }
  async evaluate(expression) {
    const r = await this.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  close() { this.ws.close(); }
}

let client;
const requests = [];
const errors = [];
try {
  const port = await poll(async () => (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\s+/)[0], "Edge startup");
  const page = await poll(async () => (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find(d => d.type === "page"), "DevTools connection");
  client = new DevTools(page.webSocketDebuggerUrl);
  client.on("Network.requestWillBeSent", entry => requests.push(entry.request.url));
  client.on("Runtime.exceptionThrown", entry => errors.push(entry.exceptionDetails.exception?.description || entry.exceptionDetails.text));
  client.on("Runtime.consoleAPICalled", entry => {
    if (entry.type === "error") errors.push(entry.args.map(arg => arg.description ?? arg.value).join(" "));
  });
  for (const method of ["Page.enable", "Runtime.enable", "Network.enable", "DOM.enable"]) await client.call(method);
  await client.call("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await client.call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const location = pathToFileURL(join(root, "dist", "index.html")).href;
  const navigate = async () => {
    await client.call("Page.navigate", { url: location });
    await poll(() => client.evaluate('document.querySelectorAll(".kpi").length > 0'), "offline KPI render");
  };
  const query = selector => "document.querySelector(" + JSON.stringify(selector) + ")";
  const click = selector => client.evaluate(query(selector) + ".click()");
  const readText = selector => client.evaluate(query(selector) + ".textContent");
  const valueOf = selector => client.evaluate(query(selector) + ".value");
  const field = (path, next) => client.evaluate(
    "(()=>{const e=" + query('[data-path="' + path + '"]') + "; e.value=" + JSON.stringify(next) +
    '; e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true})); return true;})()');
  const route = key => click('nav [data-value="' + key + '"]');
  const capture = async name => {
    const shot = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    await writeFile(join(artifacts, name), Buffer.from(shot.data, "base64"));
  };
  await navigate();
  assert.equal(await client.evaluate("location.protocol"), "file:");
  assert.equal(await client.evaluate("navigator.onLine"), false);
  assert.equal(await readText(".hero-name"), "灰喉");
  assert.equal(await readText(".kpi b"), "882");
  assert.equal(await client.evaluate("document.querySelectorAll('canvas').length"), 1);
  assert.ok(await client.evaluate('document.querySelector(\'[data-path="config.operator"]\').querySelectorAll(\'optgroup[label^="自选候选"] option\').length > 10'));
  assert.ok((await readText(".metrics")).includes("15 帧"));
  const readSkillHit = () => client.evaluate(`[...document.querySelectorAll(".metrics .metric")]
    .find(item => item.querySelector("span")?.textContent === "技能期间单次伤害").querySelector("b").textContent`);
  const summarySkillHit = () => readText("#output table tbody tr:nth-child(2) td:nth-child(2)");
  assert.equal(await readSkillHit(), "1,877.4");
  assert.equal(await readSkillHit(), await summarySkillHit());
  await field("config.skill", "none");
  assert.equal(await readSkillHit(), "—");
  await field("config.skill", "default");
  assert.equal(await readSkillHit(), "1,877.4");
  const normalDps = () => client.evaluate('document.querySelectorAll(".kpi b")[1].textContent');
  assert.equal(await normalDps(), "756");
  await field("config.normalFrames", 16);
  await poll(async () => (await normalDps()) === "708.75", "measured animation cycle");
  assert.ok((await readText(".metrics")).includes("16 帧"));
  await route("details");
  for (const term of ["攻击帧数", "未取整帧", "实测覆盖", "每秒次数"]) assert.ok((await readText("#output")).includes(term));
  await route("single");
  await field("env.assumptions.fps", "30");
  await poll(async () => (await readText(".metrics")).includes("24 帧"), "preserve measured time in training mode");
  assert.equal(await normalDps(), "708.75");
  await field("config.normalFrames", 0);
  await poll(async () => (await normalDps()) === "773.18", "training frame alignment");
  await field("env.assumptions.fps", "20");
  await poll(async () => (await normalDps()) === "756", "leader frame alignment");
  await capture("desktop.png");
  console.log("PASS 20 Hz leader grid, 30 Hz training grid, and measured override");
  console.log("PASS desktop file URL with network offline; Graythroat ATK 882 and canvas visible");

  await field("env.bonds.preciShip.permanent", 0);
  await poll(async () => (await readText(".kpi b")) !== "882", "live covenant edit");
  const zero = await readText(".kpi b");
  await field("env.bonds.preciShip.count", 1);
  await poll(async () => (await readText(".kpi b")) !== zero, "zero layer inactive differs");
  await field("env.bonds.preciShip.permanent", 75);
  await field("env.bonds.preciShip.count", 3);
  await poll(async () => (await readText(".kpi b")) === "882", "restore initial case");

  await client.evaluate('(()=>{const c=document.querySelector("canvas"),r=c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent("pointermove",{clientX:r.left+200,clientY:r.top+90}));})()');
  assert.ok((await readText(".chart-tooltip")).includes("DPS"));
  await click(".legend-button");
  assert.equal(await client.evaluate('document.querySelector(".legend-button").getAttribute("aria-pressed")'), "false");
  await click('[data-set="graph"][data-value="res"]');
  assert.equal(await client.evaluate('document.querySelector("canvas").getAttribute("aria-label")'), "法抗—DPS");
  await click('[data-set="graph"][data-value="time"]');
  await click('[data-set="env.analysisMode"][data-value="timeline"]');
  assert.ok((await readText(".hero-title .badge")).includes("估算"));
  await route("details");
  assert.ok((await readText("#output")).includes("事件时间轴"));
  assert.ok((await readText("#output")).includes("逻辑帧"));
  console.log("PASS layer/person edits, tooltip, legend, resistance and timeline charts, event detail");

  await route("single");
  await field("config.operator", "char_140_whitew");
  assert.equal(await readText(".hero-name"), "拉普兰德");
  await click('[data-set="config.state"][data-value="elite"]');
  assert.ok((await readText(".hero-label")).includes("精锐"));
  await field("env.enemyId", "enemy_9013_acstmk:0");
  assert.equal(await valueOf('[data-path="env.enemy.def"]'), "1000");
  await click('[data-set="env.bondMode"][data-value="lineup"]');
  await click('[data-action="add-lineup"]');
  assert.equal(await client.evaluate('document.querySelectorAll(".config-row").length'), 1);
  await click('[data-set="env.bondMode"][data-value="manual"]');
  await field("env.enemyId", "");
  await field("env.enemy.def", 450);
  await field("env.enemy.res", 30);
  await click('[data-set="env.analysisMode"][data-value="static"]');
  await route("rank");
  assert.ok(await client.evaluate('document.querySelectorAll("#output tbody tr").length >= 1'));
  await click('#output [data-set="rank.metric"][data-value="skill"]');
  assert.equal(await valueOf('[data-path="rank.metric"]'), "skill");
  await field("rank.profession", "医疗");
  assert.ok((await readText("#output")).includes("没有可排名"));
  await field("rank.profession", "狙击");
  assert.ok(await client.evaluate('document.querySelectorAll("#output tbody tr").length >= 1'));
  console.log("PASS operator, promotion, boss preset, formation, ranking sort and profession filter");

  await route("compare");
  assert.equal(await client.evaluate('document.querySelectorAll("#output canvas").length'), 2);
  await click('[data-path="compare.rows.0.own"]');
  assert.ok(await client.evaluate('!!document.querySelector(\'[data-path="compare.rows.0.env.enemy.def"]\')'));
  await field("compare.rows.0.env.enemy.def", 900);
  await click('[data-set="compare.series"][data-value="dps"]');
  assert.ok((await readText("#output")).includes("平均 DPS"));
  await route("equipment");
  assert.equal(await client.evaluate('document.querySelectorAll("#output tbody tr").length'), 3);
  await field("loadouts.1.0", "chess_item_6_01_e_a");
  await field("loadouts.1.1", "chess_item_5_05_e_a");
  assert.ok((await readText("#output")).includes("天马之耀"));
  console.log("PASS standalone environment per comparison row, bars, equipment fusion and uplift table");

  await route("data");
  assert.ok((await readText("#output")).includes("211 / 211"));
  assert.ok((await readText("#output")).includes("V3_1_1"));
  await field("dataView.group", "bonds");
  await field("dataView.query", "奥术");
  await poll(async () => (await readText("#output")).includes("共 1 条"), "data library search");
  await click('[data-action="export-data-example"]');
  const dataFile = await poll(async () => (await readdir(downloads)).find(name => name.endsWith("资料样例.json")), "data sample download");
  const setFile = async (selector, filename) => {
    const { root: doc } = await client.call("DOM.getDocument");
    const { nodeId } = await client.call("DOM.querySelector", { nodeId: doc.nodeId, selector });
    await client.call("DOM.setFileInputFiles", { nodeId, files: [filename] });
  };
  await setFile("#data-file", join(downloads, dataFile));
  await poll(async () => (await readText("#toast")).includes("资料已导入"), "data import");
  await click('[data-action="reset-data"]');
  console.log("PASS data coverage, searchable library and validated local data import");

  await route("single");
  await field("config.normalFrames", 34);
  await click("#save");
  assert.ok((await readText("#toast")).includes("本设备"));
  await click(".export-button");
  await click('[data-action="export-config"]');
  const configFile = await poll(async () => (await readdir(downloads)).find(name => name.endsWith("配置.json")), "configuration download");
  const cfg = JSON.parse(await readFile(join(downloads, configFile), "utf8"));
  assert.equal(cfg.season, "V3_1_1");
  assert.equal(cfg.state.config.operator, "char_140_whitew");
  assert.equal(cfg.state.config.normalFrames, 34);
  const preset = { ...cfg, season: "V3_1", state: { ...cfg.state, tab: "single", config: { ...cfg.state.config,
    operator: "char_367_swllow", state: "initial", skill: "default", normalFrames: 0 } } };
  const edited = join(profile, "import.json");
  await writeFile(edited, JSON.stringify(preset), "utf8");
  await setFile("#config-file", edited);
  await poll(async () => (await readText(".hero-name")) === "灰喉", "configuration import");
  assert.ok((await readText("#toast")).includes("旧配置已迁移"));
  await click(".export-button");
  await click('[data-action="export-csv"]');
  const csvFile = await poll(async () => (await readdir(downloads)).find(name => name.endsWith(".csv")), "CSV download");
  const csv = await readFile(join(downloads, csvFile), "utf8");
  assert.ok(csv.startsWith("\ufeff") && csv.includes("灰喉"));
  await setFile("#csv-file", join(downloads, csvFile));
  await poll(async () => (await readText("#output")).includes("已导入的历史结果"), "CSV results import");
  await click('[data-action="clear-csv"]');
  await route("single");
  await client.call("Page.reload");
  await poll(async () => (await readText(".hero-name")) === "灰喉", "localStorage after reload");
  assert.ok(await client.evaluate('localStorage.getItem("regulation-dps-workbench-v1").length > 40'));
  console.log("PASS configuration JSON export/import, result CSV export, file-origin localStorage reload");

  const focused = [
    ["char_618_acrbot", "skchr_acrbot_1"], ["char_4133_logos", "skchr_logos_2"],
    ["diy5.char_1035_wisdel", "skchr_wisdel_3"], ["char_180_amgoat", "skchr_amgoat_3"],
    ["char_332_archet", "skchr_archet_2"], ["char_4064_mlynar", "skchr_mlynar_2"],
    ["diy5.char_1050_chen3", "skchr_chen3_3"], ["char_4247_oxi", "skchr_oxi_3"],
  ];
  await click('[data-set="config.state"][data-value="elite"]');
  for (const [operator, skill] of focused) {
    await field("config.operator", operator);
    await field("config.skill", skill);
    await poll(async () => await valueOf('[data-path="config.skill"]') === skill, "priority skill switch " + skill);
    const metrics = await client.evaluate(`Array.from(document.querySelectorAll(".kpi b"))
      .slice(2).map(e => Number(e.textContent.replace(/,/g, "")))`);
    assert.equal(metrics.length, 2);
    assert.ok(metrics.every(value => Number.isFinite(value) && value > 0), skill + " metrics " + metrics);
    if (operator === "char_618_acrbot") {
      assert.ok(await client.evaluate('!!document.querySelector(\'[data-path="config.equipment.5"]\')'));
    }
  }
  const baseWaveDps = await client.evaluate('document.querySelectorAll(".kpi b")[2].textContent');
  await field("env.assumptions.waveHits", 2);
  await poll(async () => (await client.evaluate('document.querySelectorAll(".kpi b")[2].textContent')) !== baseWaveDps,
    "Talulah wave hits live update");
  await capture("priority-talulah.png");
  await route("details");
  const phaseTiming = await client.evaluate(`[...document.querySelectorAll("#output table tbody tr")]
    .filter(row => ["技能前段", "过载"].includes(row.cells[0]?.textContent) && row.cells[1]?.textContent === "固定节奏")
    .map(row => row.cells[5]?.textContent)`);
  assert.deepEqual(phaseTiming, ["53", "40"]);
  await route("single");
  await field("config.operator", "diy5.char_1035_wisdel");
  await field("config.skill", "skchr_wisdel_3");
  const beforeSummons = await client.evaluate('document.querySelectorAll(".kpi b")[3].textContent');
  await field("env.assumptions.wisdelSummons", 3);
  await poll(async () => (await client.evaluate('document.querySelectorAll(".kpi b")[3].textContent')) !== beforeSummons,
    "summon limit live update");
  await click('[data-set="env.analysisMode"][data-value="timeline"]');
  await route("details");
  assert.ok((await readText("#output")).includes("魂灵之影"));
  assert.ok((await readText("#output")).includes("计划攻击／波数"));
  await route("single");
  await click('[data-set="env.analysisMode"][data-value="static"]');
  await field("config.operator", "char_367_swllow");
  await click('[data-set="config.state"][data-value="initial"]');
  console.log("PASS eight priority operators, six elite equipment slots, live wave/summon settings, and skill detail");
  const expanded = [
    ["char_129_bluep", "蓝毒"], ["char_4226_veen", "维伊"], ["char_4037_demetr", "贝洛内"],
    ["char_1040_blaze2", "烛煌"], ["char_4082_qiubai", "仇白"], ["char_4058_pepe", "佩佩"],
    ["char_4204_mantra", "真言"], ["char_1046_sbell2", "圣聆初雪"], ["char_1038_whitw2", "荒芜拉普兰德"],
    ["char_4211_snhunt", "雪猎"], ["char_1019_siege2", "维娜·维多利亚"], ["char_4245_alga", "奥尔佳"],
    ["char_4046_ebnhlz", "黑键"], ["char_4055_bgsnow", "鸿雪"], ["char_1045_svash2", "凛御银灰"],
  ];
  const readKpi = index => client.evaluate("document.querySelectorAll('.kpi b')[" + index + "].textContent");
  for (const state of ["initial", "elite"]) {
    await click('[data-set="config.state"][data-value="' + state + '"]');
    for (const [operator, name] of expanded) {
      await field("config.operator", operator);
      await field("config.skill", "default");
      await poll(async () => (await readText(".hero-name")) === name, "expanded operator " + name + "/" + state);
      assert.ok(Number((await readKpi(3)).replace(/,/g, "")) > 0, name + " cycle DPS");
      if (["雪猎", "黑键", "鸿雪"].includes(name)) assert.equal(await readKpi(2), "—");
      else assert.ok(Number((await readKpi(2)).replace(/,/g, "")) > 0, name + " skill DPS");
    }
  }
  await field("config.operator", "char_4211_snhunt");
  const instantSkillHit = await readSkillHit();
  assert.ok(Number(instantSkillHit.replace(/,/g, "")) > 0);
  assert.equal(instantSkillHit, await summarySkillHit());
  await field("config.skillFrames", 30);
  await poll(async () => Number((await readKpi(2)).replace(/,/g, "")) > 0, "measured instant skill window");
  assert.equal(await readSkillHit(), instantSkillHit);
  await field("config.skillFrames", 0);
  console.log("PASS skill hit for multi-hit, instant and no-skill cases");
  await field("config.operator", "char_4226_veen");
  await click('[data-set="env.analysisMode"][data-value="timeline"]');
  await field("env.assumptions.seconds", 160);
  await route("details");
  assert.ok((await readText("#output")).includes("发射存能并扣除弹药"));
  await capture("season-veen.png");
  await route("single");
  await click('[data-set="env.analysisMode"][data-value="static"]');
  await field("env.assumptions.seconds", 60);
  await field("config.operator", "char_367_swllow");
  await click('[data-set="config.state"][data-value="initial"]');
  console.log("PASS 15 additional presets in both states, measured instant-skill DPS, and Veen resource timeline");

  await field("env.addBond", "victoriaShip");
  await field("env.bonds.victoriaShip.count", 3);
  await field("config.equipment.0", "chess_item_1_01_e_a");
  await field("config.equipment.1", "");
  await poll(async () => (await readText('[data-bond="victoriaShip"] .small-muted')) === "已激活", "manual Victoria threshold");
  const damageWithoutMorph = await readKpi(1);
  await field("config.equipment.1", "chess_item_6_03_e_a");
  assert.ok((await readText(".equipment-bonds")).includes("维多利亚（已激活）"));
  assert.ok(Number((await readKpi(1)).replace(/,/g, "")) > Number(damageWithoutMorph.replace(/,/g, "")));

  await click('[data-set="env.bondMode"][data-value="lineup"]');
  await field("env.lineup.0.operator", "char_185_frncat");
  await click('[data-action="add-lineup"]');
  await field("env.lineup.1.operator", "char_4177_brigid");
  await click('[data-action="add-lineup"]');
  await field("env.lineup.2.operator", "char_367_swllow");
  await field("env.lineup.2.state", "initial");
  const victoria = '[data-bond="victoriaShip"]';
  assert.equal(await readText(victoria + " .nums"), "3");
  assert.ok((await readText(".equipment-bonds")).includes("维多利亚（已激活）"));
  await field("config.equipment.1", "");
  assert.equal(await readText(victoria + " .nums"), "2");
  assert.equal(await readText(victoria + " .small-muted"), "未激活");
  assert.ok(await client.evaluate("document.querySelector('.equipment-bonds') === null"));
  await click('[data-set="env.bondMode"][data-value="manual"]');
  console.log("PASS Shapeshifter conversion updates damage and the explicit lineup's covenant membership");

  const specialistExamples = [
    ["diy5.char_4182_oblvns", "丰川祥子"], ["diy6.char_1041_angel2", "新约能天使"], ["diy5.char_1044_hsgma2", "斩业星熊"],
    ["diy6.char_2024_chyue", "重岳"], ["diy5.char_103_angel", "能天使"], ["char_4231_clemnt", "克莱门莎"],
  ];
  for (const [operator, name] of specialistExamples) {
    await field("config.operator", operator);
    await poll(async () => (await readText(".hero-name")) === name, "specialist " + name);
    const skillLabel = await readText('[data-path="config.skill"] option[value="default"]');
    assert.match(skillLabel, operator.startsWith("diy") ? /^推荐计算/ : /赛季预设.*风暴潮/);
    assert.ok(Number((await readSkillHit()).replace(/,/g, "")) > 0, name + " skill hit");
    assert.ok(Number((await readKpi(3)).replace(/,/g, "")) > 0, name + " cycle DPS");
    if (name === "重岳") {
      assert.equal(await readKpi(2), "—");
      await field("config.skillFrames", 30);
      await poll(async () => Number((await readKpi(2)).replace(/,/g, "")) > 0, "Chongyue measured skill window");
    } else assert.ok(Number((await readKpi(2)).replace(/,/g, "")) > 0, name + " skill DPS");
  }
  const dryVortex = await readKpi(2);
  await field("env.assumptions.clemVortexAt", 2.5);
  await poll(async () => Number((await readKpi(2)).replace(/,/g, "")) > Number(dryVortex.replace(/,/g, "")), "Clemensia live vortex DPS");
  await field("config.skill", "skchr_clemnt_3");
  await field("env.assumptions.seconds", 220);
  await click('[data-set="env.analysisMode"][data-value="timeline"]');
  await route("details");
  const clemDetails = await readText("#output");
  assert.ok(clemDetails.includes("与海为敌 · 剩余弹药"));
  assert.ok(clemDetails.includes("与海为敌 · 侵蚀齐射"));
  await capture("specialist-clemensia.png");
  await route("single");
  await click('[data-set="env.analysisMode"][data-value="static"]');
  await field("env.assumptions.seconds", 60);
  await field("env.assumptions.clemVortexAt", -1);
  console.log("PASS six additional operators, recommended candidate skills, cast frame input and corrosion ammo timeline");

  for (const tier of ["diy5", "diy6"]) {
    await field("config.operator", tier + ".char_4152_morphs");
    await poll(async () => (await readText(".hero-name")) === "莫菲丝", "Morphis in " + tier);
    assert.match(await readText('[data-path="config.skill"] option[value="default"]'), /推荐计算.*美梦无尽时/);
    assert.ok(Number((await readKpi(3)).replace(/,/g, "")) > 0);
  }
  await click('[data-set="config.state"][data-value="elite"]');
  await field("config.module", "uniequip_002_morphs");
  await field("env.assumptions.kaltonWaltz", 15);
  await field("config.skill", "skchr_morphs_1");
  assert.equal(await readKpi(2), "—");
  await field("config.skillFrames", 30);
  await poll(async () => Number((await readKpi(2)).replace(/,/g, "")) > 0, "Morphis measured S1");
  await field("config.skillFrames", 0);
  await field("config.skill", "skchr_morphs_2");
  await field("env.enemy.hp", 9000);
  await field("env.assumptions.kaltonStarting", 1);
  await click('[data-set="env.analysisMode"][data-value="timeline"]');
  await route("details");
  assert.ok((await readText("#output")).includes("闹钟静悄悄 · 惊醒"));
  await capture("morphis-nightmare.png");
  await route("single");
  await click('[data-set="env.analysisMode"][data-value="static"]');
  await click('[data-set="config.state"][data-value="initial"]');
  console.log("PASS Morphis both DIY tiers, module, measured S1 and nightmare timeline");

  await field("config.skill", "skchr_morphs_3");
  await field("env.enemy.targets", 3);
  await field("env.assumptions.kaltonContact", 0);
  await field("env.assumptions.splashLayout", "spread");
  const separated = Number((await readSkillHit()).replace(/,/g, ""));
  await field("env.assumptions.splashPositions", "0,0 / 1,0 / 2,0");
  await poll(async () => Number((await readSkillHit()).replace(/,/g, "")) > separated, "partial spatial overlap");
  const overlapped = Number((await readSkillHit()).replace(/,/g, ""));
  await field("env.assumptions.sariaLevel", "7");
  await field("env.assumptions.silverState", "elite");
  await poll(async () => Math.abs(Number((await readSkillHit()).replace(/,/g, "")) / overlapped - 1.75) < .002, "stacked arts and generic vulnerability");
  await route("details");
  assert.match(await readText("#output"), /钙质化.*法术伤害 ×1\.4/s);
  assert.match(await readText("#output"), /胜利的远景.*脆弱 25%/s);
  await route("single");
  await field("config.operator", "diy5.char_1035_wisdel");
  await field("config.skill", "skchr_wisdel_2");
  await route("details");
  assert.ok((await readText("#output")).includes("过载 · 四发期望"));
  await capture("splash-support.png");
  await route("single");
  await field("env.assumptions.sariaLevel", "0");
  await field("env.assumptions.silverState", "");
  await field("env.assumptions.splashLayout", "default");
  await field("env.assumptions.splashPositions", "");
  await field("env.assumptions.kaltonContact", 1);
  await field("env.enemy.targets", 1);
  console.log("PASS splash positioning, Wisdel phases and target-based ally amplifiers");

  for (const [id, name] of [
    ["char_4116_blkkgt", "锏"], ["diy5.char_1043_leizi2", "司霆惊蛰"],
    ["diy6.char_1015_aglna2", "予愿安洁莉娜"],
  ]) {
    await field("config.operator", id);
    await poll(async () => (await readText(".hero-name")) === name, "current regulation operator " + name);
    assert.ok(Number((await readKpi(2)).replace(/,/g, "")) > 0, name + " skill damage");
    assert.ok(Number((await readKpi(3)).replace(/,/g, "")) > 0, name + " cycle damage");
  }
  await field("config.skill", "skchr_aglna2_2");
  await route("details");
  assert.match(await readText("#output"), /重力自定义/);
  assert.match(await readText("#output"), /每秒次数为 20/);
  await capture("regulation-20fps.png");
  await route("single");
  console.log("PASS Degenbrecher, Leizi the Thunderbringer and Angelina at 20 Hz");

  const skillPresetExamples = [
    ["char_4009_irene", "艾丽妮"], ["char_4026_vulpis", "忍冬"], ["char_4098_vvana", "薇薇安娜"],
    ["char_1014_nearl2", "耀骑士临光"], ["char_291_aglina", "安洁莉娜"], ["char_4088_hodrer", "赫德雷"],
  ];
  for (const [operator, name] of skillPresetExamples) {
    await field("config.operator", operator);
    await poll(async () => (await readText(".hero-name")) === name, "new operator " + name);
    assert.ok(Number((await readKpi(2)).replace(/,/g, "")) > 0, name + " skill DPS");
    assert.ok(Number((await readSkillHit()).replace(/,/g, "")) > 0, name + " projected hit");
  }
  await field("config.operator", "char_367_swllow");
  assert.equal(await valueOf('[data-path="env.assumptions.agileNear"]'), "1");
  const withoutAgile = await normalDps();
  await field("env.addBond", "skillfulShip");
  await field("env.bonds.skillfulShip.count", 2);
  await poll(async () => Number((await normalDps()).replace(/,/g, "")) > Number(withoutAgile.replace(/,/g, "")), "default Agile aura");
  await field("env.assumptions.agileNear", "0");
  await poll(async () => (await normalDps()) === withoutAgile, "explicit exclusion from Agile coverage");
  await field("env.assumptions.agileNear", "1");
  console.log("PASS new seasonal output presets and default Agile coverage");
  await route("stacks");
  await field("stackView.query", "m3");
  await poll(async () => (await readText("#output")).includes("Mon3tr"), "stack catalogue search");
  await field("config.operator", "char_4116_blkkgt");
  await field("config.state", "elite");
  await field("env.addBond", "kjeragShip");
  await field("env.bonds.kjeragShip.count", 3);
  await field("env.bonds.kjeragShip.permanent", 5);
  await field("env.stackPlan.lead.stackPos", "0,0");
  await field("stackView.query", "华法琳");
  await field("stackView.phase", "elite");
  await click('[data-action="stack-add"][data-value="char_171_bldsk"]');
  const warfarinIndex = await client.evaluate('[...document.querySelectorAll("[data-path^=\\"env.lineup.\\"][data-path$=\\".operator\\"]")].find(e=>e.value==="char_171_bldsk").dataset.path.split(".")[2]');
  await field("env.lineup." + warfarinIndex + ".stackPos", "0,-1");
  await field("env.lineup." + warfarinIndex + ".stackFacing", "down");
  await field("env.stackPlan.lead.stackEvents.casts", 10);
  const endLayers = () => client.evaluate('[...document.querySelectorAll("#output table tbody tr")].find(row=>row.cells[0].textContent==="谢拉格")?.lastElementChild?.textContent');
  await poll(async () => (await endLayers()) === "35", "Warfarin layer cap, forward position, and same-bond totals");
  await click('[data-path="env.stackPlan.apply"]');
  await route("details");
  assert.ok((await readText("#output")).includes("当前层数来自盟约叠层快照"));
  await route("stacks");
  await capture("stack-calculator.png");
  await click('[data-path="env.stackPlan.apply"]');
  await route("single");
  await field("config.operator", "char_367_swllow");
  console.log("PASS stack catalogue, per-unit positions, cap math and applied damage snapshot");

  await route("stacks");
  const tile = cell => '[data-action="stack-board-tile"][data-value="' + cell + '"]';
  const place = cell => click(tile(cell));
  const stackCell = (bond, column) => client.evaluate(
    '[...document.querySelectorAll("#output table tbody tr")].find(row=>row.cells[0].textContent===' +
    JSON.stringify(bond) + ")?.cells[" + column + "]?.textContent");
  const convert = id => '[data-action="stack-board-convert"][data-value="' + id + '"]';
  const boardGain = (id, metric = "maximum") => readText('[data-board-bond="' + id + '"] [data-board-gain="' + metric + '"]');
  assert.equal(await client.evaluate('document.querySelectorAll(".board-tile").length'), 35);
  await field("stackView.boardPhase", "elite");
  await field("stackView.boardOperator", "char_332_archet");
  await place("0,0");
  await field("stackView.boardFacing", "left");
  await place("1,0");
  assert.match(await readText(tile("0,0")), /空弦/);
  assert.match(await readText(tile("1,0")), /空弦/);
  assert.equal(await stackCell("精准", 1), "1");
  await field("stackView.boardOperator", "char_367_swllow");
  await place("-2,0");
  assert.equal(await stackCell("精准", 5), "+24");
  assert.equal(await stackCell("精准", 6), "+38");
  await place("0,-1");
  assert.equal(await client.evaluate(query(tile("0,0")) + '.classList.contains("facing")'), true);
  await field("env.lineup." + warfarinIndex + ".stackFacing", "right");
  assert.equal(await stackCell("精准", 6), "+24");
  await field("env.lineup." + warfarinIndex + ".stackFacing", "down");
  await field("stackView.boardOperator", "char_4027_heyak");
  await place("0,1");
  await place("0,1");
  await place("0,0");
  assert.match(await readText(tile("0,0")), /霍尔海雅/);
  assert.match(await readText(tile("0,1")), /空弦/);
  assert.match(await readText(tile("0,0")), /←/);
  assert.match(await readText(tile("0,1")), /→/);
  assert.equal(await client.evaluate('document.querySelectorAll("[data-action=stack-board-convert]").length'), 18);
  assert.equal(await client.evaluate(query(convert("preciShip")) + ".disabled"), true);
  await click(convert("skillfulShip"));
  assert.ok((await readText(".board-editor")).includes("奥术 · 精准 · 灵巧"));
  assert.equal(await stackCell("灵巧", 1), "2");
  assert.equal(await stackCell("灵巧", 6), "+36"); // +30 from battle, +6 from the facing Archetto.
  assert.equal(await boardGain("skillfulShip"), "+36");
  assert.equal(await boardGain("skillfulShip", "current"), "+6");
  await click(convert("victoriaShip"));
  assert.ok((await readText(".board-editor")).includes("奥术 · 精准 · 维多利亚"));
  assert.equal(await client.evaluate('!!document.querySelector("[data-board-bond=skillfulShip]")'), false);
  await click(convert("skillfulShip"));
  await field("stackView.bond", "arcaneShip");
  assert.equal(await boardGain("skillfulShip"), "+36");
  await field("stackView.bond", "");
  await click('[data-action="stack-board-new"]');
  await place("1,0");
  await place("2,0");
  assert.equal(await stackCell("灵巧", 6), "+30");
  assert.equal(await readText('[data-stack-total="maximum"]'), "+72");
  const heyakIndex = await client.evaluate('[...document.querySelectorAll(".side select")].find(e=>e.value==="char_4027_heyak").dataset.path.split(".")[2]');
  const limit = "env.lineup." + heyakIndex + ".stackLimits.casts";
  await field(limit, 2);
  await poll(async () => (await stackCell("灵巧", 6)) === "+20", "shared activation count budget");
  assert.equal(await boardGain("skillfulShip"), "+20");
  assert.equal(await readText('[data-stack-total="maximum"]'), "+52");
  await field("env.lineup." + heyakIndex + ".stackEvents.casts", 1);
  await poll(async () => (await boardGain("skillfulShip", "current")) === "+10", "board current gains");
  await field(limit, "");
  await poll(async () => (await stackCell("灵巧", 6)) === "+30", "clear budget for automatic cap");
  await field("env.stackPlan.basis", "maximum");
  assert.equal(await stackCell("灵巧", 9), "30");
  assert.equal(await boardGain("skillfulShip", "settled"), "30");
  await capture("stack-board.png");
  await client.call("Page.reload");
  await poll(async () => (await stackCell("灵巧", 9)) === "30", "persist board gear, positions and max snapshot");
  assert.equal(await client.evaluate(query(tile("2,0")) + '.getAttribute("aria-pressed")'), "true");
  console.log("PASS stack board, duplicate Archetto, facing, swaps, transformed Heyak and round maximum");

  await client.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
  await route("stacks");
  assert.ok(await client.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"));
  assert.ok(await client.evaluate(query(".stack-board") + '.getBoundingClientRect().top < ' + query(".side") + ".getBoundingClientRect().top"));
  await capture("stack-board-mobile.png");
  await client.evaluate(query(".board-conversions") + '.scrollIntoView({block:"center"})');
  await capture("stack-board-controls-mobile.png");
  await click('[data-action="stack-board-remove"]');
  assert.equal(await client.evaluate(query(tile("2,0")) + '.classList.contains("occupied")'), false);
  assert.equal(await boardGain("preciShip"), "+36");
  await place("0,1");
  await click('[data-action="stack-board-reserve"]');
  const resetAction = '[data-action="stack-board-reset"]';
  let resetDialog;
  client.on("Page.javascriptDialogOpening", entry => { resetDialog = entry; });
  async function replyToBoardReset(accept) {
    resetDialog = null;
    const pending = click(resetAction);
    await poll(() => resetDialog, "board reset confirmation");
    assert.equal(resetDialog.type, "confirm");
    await client.call("Page.handleJavaScriptDialog", { accept });
    await pending;
  }
  const stationed = () => client.evaluate('document.querySelectorAll(".board-tile.occupied").length');
  await replyToBoardReset(false);
  assert.equal(await stationed(), 3);
  await replyToBoardReset(true);
  assert.equal(await stationed(), 0);
  assert.match(await readText(".board-footer"), /1 整备/);
  assert.equal(await valueOf('[data-path="env.bonds.kjeragShip.permanent"]'), "5");
  await client.call("Page.reload");
  await poll(async () => (await readText(".board-footer")).includes("1 整备"), "board reset persistence");
  assert.equal(await stationed(), 0);
  console.log("PASS per-covenant board gains, all conversion buttons, remove, and reset preserving bench and baselines");
  await route("single");
  await click('[data-set="graph"][data-value="bondDps"]');
  assert.ok(await client.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"));
  assert.equal(await readSkillHit(), await summarySkillHit());
  await capture("mobile.png");
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.filter(url => /^https?:/.test(url)), []);
  console.log("PASS mobile viewport; no page errors; zero HTTP(S) requests");
  await writeFile(join(artifacts, "browser-result.json"), JSON.stringify({ offline: true, desktop: [1440, 1000],
    mobile: [390, 900], priorityOperators: focused.length, expandedOperators: expanded.length, externalRequests: 0, pageErrors: errors, fileLoads: requests.filter(u => u.startsWith("file:")).length }, null, 2));
} finally {
  if (client) {
    try { await client.call("Browser.close"); }
    catch { /* Fall back to the owned browser process. */ }
    client.close();
  }
  if (!child.killed) child.kill();
}
