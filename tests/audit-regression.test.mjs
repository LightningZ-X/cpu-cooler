import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluate } from "../js/compatibility.js";
import { benchmarkFilterFor } from "../js/benchmarks.js";
import { recommend } from "../js/recommendation.js";
import { resultView } from "../js/results-view.js";
import { sourceHref } from "../js/source-links.js";
import { applyCasePreset, defaults, normalize } from "../js/storage.js";

const db = JSON.parse(
  await readFile(new URL("../data/catalog.json", import.meta.url)),
);
const benchData = JSON.parse(
  await readFile(new URL("../data/reviews/benchmarks.json", import.meta.url)),
);
const catalogWithBench = { ...db, benchmarks: benchData.groups };
const byId = (id) => db.coolers.find((cooler) => cooler.id === id);

test("冷排尺寸待实物核对时不能进入尺寸匹配统计", () => {
  const config = {
    ...defaults,
    board: "tuf-z890",
    radiatorSize: 360,
    radiatorSpace: 75,
  };
  const cooler = byId("lf3360");
  const unchecked = evaluate(cooler, config, db);
  assert.equal(unchecked.fitStage, "pending");
  const checked = evaluate(cooler, { ...config, radiatorFit: true }, db);
  assert.equal(checked.fitStage, "dimensions-ok");
  assert.equal(checked.status, "pending");
  assert.equal(
    evaluate(cooler, { ...config, radiatorFit: true, radiatorSize: 420 }, db)
      .fitStage,
    "pending",
  );
});

test("标称高度可容纳的风冷仍不计入尺寸匹配", () => {
  const rows = recommend(
    { ...defaults, board: "tuf-z890", caseHeight: 180 },
    db,
  );
  assert.ok(rows.some((item) => item.fitStage === "nominal-ok"));
  assert.ok(
    resultView(rows).ready.every((item) => item.fitStage !== "nominal-ok"),
  );
});

test("关闭参考价后估价变化不能改变推荐分数或顺序", () => {
  const withoutPrices = {
    ...db,
    coolers: db.coolers.map((cooler) => ({ ...cooler, refPrice: null })),
  };
  for (const preference of ["balanced", "value"]) {
    const config = { ...defaults, preference };
    const signature = (catalog) =>
      recommend(config, catalog, {}, { useRefPrice: false }).map(
        ({ id, score }) => [id, score],
      );
    assert.deepEqual(signature(db), signature(withoutPrices));
  }
});

test("外部资料链接只接受 HTTP(S)，并转义属性文本", () => {
  assert.equal(
    sourceHref("https://example.com/?a=1&b=2"),
    "https://example.com/?a=1&amp;b=2",
  );
  for (const value of [
    "",
    "file:///example",
    "data:text/plain,example",
    "/relative",
  ])
    assert.equal(sourceHref(value), "#");
});

test("小数内存高度与机箱限高计算经过修约，不出现浮点长尾", () => {
  const customCooler = {
    ...byId("d15g2"),
    height: 158,
    ramClearance: 40,
    ramLift: true,
    ramOverhang: true,
  };
  const res = evaluate(
    customCooler,
    {
      ...defaults,
      cpu: "245k",
      board: "tuf-z890",
      caseHeight: 165,
      ramHeight: 42.23,
    },
    db,
  );
  assert.equal(res.heightUsed, 160.23);
  assert.equal(res.spaceMargin, 4.77);
  assert.match(
    res.checks.find((c) => c.title === "内存净空").detail,
    /抬高约 2\.23 mm，所需安装高度增至 160\.23 mm/,
  );
  assert.match(
    res.checks.find((c) => c.title === "机箱限高").detail,
    /160\.23 mm ≤ 165 mm，余量 4\.77 mm/,
  );

  const tight = evaluate(
    customCooler,
    {
      ...defaults,
      cpu: "245k",
      board: "tuf-z890",
      caseHeight: 162.5,
      ramHeight: 42.23,
    },
    db,
  );
  assert.equal(tight.spaceMargin, 2.27);
  assert.match(
    tight.checks.find((c) => c.title === "机箱限高").detail,
    /仅余 2\.27 mm/,
  );
});

test("切换机箱预设会同步清空缺失冷排项并重置旧的冷排周边空间确认", () => {
  const start = normalize(
    {
      ...defaults,
      cpu: "9800x3d",
      casePreset: "lianli-a3",
      caseHeight: 165,
      radiatorSize: 360,
      radiatorMount: "top",
      radiatorSpace: 65,
      radiatorFit: true,
    },
    db,
  );
  const toZ20 = applyCasePreset(start, "jonsbo-z20", db);
  assert.equal(toZ20.resetRadiatorFit, true);
  assert.equal(toZ20.config.caseHeight, 163);
  assert.equal(toZ20.config.radiatorSize, 240);
  assert.equal(toZ20.config.radiatorSpace, 60);
  assert.equal(toZ20.config.radiatorFit, false);

  const toTerra = applyCasePreset(
    { ...toZ20.config, radiatorFit: true },
    "fractal-terra",
    db,
  );
  assert.equal(toTerra.resetRadiatorFit, true);
  assert.equal(toTerra.config.radiatorSize, 0);
  assert.equal(toTerra.config.radiatorMount, "");
  assert.equal(toTerra.config.radiatorSpace, null);
  assert.equal(toTerra.config.radiatorFit, false);

  const nullRadCatalog = {
    ...db,
    cases: [
      ...db.cases,
      {
        id: "no-rad-spec",
        name: "Test Case",
        maxAirHeight: 160,
        radiatorSize: null,
        radiatorMount: "",
        radiatorSpace: null,
      },
    ],
  };
  const toUnknownRad = applyCasePreset(start, "no-rad-spec", nullRadCatalog);
  assert.equal(toUnknownRad.config.radiatorSize, null);
  assert.equal(toUnknownRad.config.radiatorFit, false);

  const cleared = applyCasePreset(start, "", db);
  assert.equal(cleared.config.casePreset, "");
  assert.equal(cleared.config.caseHeight, 165);
  assert.equal(cleared.config.radiatorFit, true);
});

test("载入实测组时若当前类型筛选不兼容则自动切回全部方案", () => {
  const mixed = catalogWithBench.benchmarks.find(
    (g) => g.id === "gn-9800x3d-157-25dba",
  );
  const airOnly = catalogWithBench.benchmarks.find(
    (g) => g.id === "51972-single-265k-250",
  );
  const aioOnly = catalogWithBench.benchmarks.find(
    (g) => g.id === "51972-aio-270kplus-310-38dba",
  );
  assert.equal(benchmarkFilterFor(mixed, catalogWithBench, "air"), "all");
  assert.equal(benchmarkFilterFor(mixed, catalogWithBench, "aio"), "all");
  assert.equal(benchmarkFilterFor(airOnly, catalogWithBench, "air"), "air");
  assert.equal(benchmarkFilterFor(airOnly, catalogWithBench, "aio"), "all");
  assert.equal(benchmarkFilterFor(aioOnly, catalogWithBench, "aio"), "aio");
  assert.equal(benchmarkFilterFor(aioOnly, catalogWithBench, "air"), "all");
});

test("构建产物遵循系统减动效聚光灯检查并统一顶栏候选统计口径", async () => {
  const appBundle = await readFile(
    new URL("../js/generated/app.js", import.meta.url),
    "utf8",
  );
  const reviewsBundle = await readFile(
    new URL("../js/generated/reviews.js", import.meta.url),
    "utf8",
  );
  for (const [name, code] of [
    ["app.js", appBundle],
    ["reviews.js", reviewsBundle],
  ]) {
    assert.doesNotMatch(
      code,
      /motionPreference === "reduce"\s*\|\|\s*root\.dataset\.lightEffects === "off"/,
      name,
    );
    assert.match(
      code,
      /reduced\.matches\s*\|\|\s*root\.dataset\.lightEffects === "off"/,
      name,
    );
  }
  assert.match(
    appBundle,
    /#answer-value"\)[\s\S]{0,60}view\.eligible\.length/,
  );
  assert.match(appBundle, /benchmarkFilterFor\(group,\s*catalog,\s*filter\)/);
});
