import { evaluate } from "./compatibility.js";
import { benchmarkResult, matchingBenchmark } from "./benchmarks.js";
import { stackThickness } from "./benchmarks.js";
import { thermalContext } from "./thermal-context.js";

export const statusText = {
  compatible: "已知检查通过",
  conditional: "有条件兼容",
  pending: "待确认",
  blocked: "不兼容",
};

function buildReasons(cooler, context, config, measured, price, useRefPrice) {
  const reasons = [];
  if (cooler.formFactor === "downdraft") {
    reasons.push(
      context.highDemand
        ? `超薄下压方案（${cooler.height} mm），持续高负载散热余量有限，需搭配限制功耗或强风道`
        : `${cooler.height} mm 超薄下压设计，专用于 A4 / 紧凑 ITX 机箱`,
    );
  } else if (cooler.type === "aio") {
    const total = stackThickness(cooler);
    reasons.push(
      context.highDemand
        ? `${cooler.radiatorSize} mm 水冷（总厚 ${total} mm），请核对持续高负载实测和安装空间`
        : `${cooler.radiatorSize} mm 水冷备选（总厚 ${total} mm），请核对安装空间与实测表现`,
    );
  } else if (context.highDemand) {
    reasons.push(
      `塔式风冷（高 ${cooler.height ?? "待核"} mm），持续高负载下需核对实测表现或设功耗墙`,
    );
  } else if (cooler.height && cooler.height < 150) {
    reasons.push(`${cooler.height} mm 矮塔方案，主要面向限高偏紧的小型机箱`);
  } else if (cooler.tier === "dual" || cooler.tier === "large") {
    reasons.push(
      `塔式风冷（高 ${cooler.height ?? "待核"} mm），按同条件实测考察多核负载表现`,
    );
  } else {
    reasons.push(
      `塔式风冷（高 ${cooler.height ?? "待核"} mm），请核对内存和机箱限高`,
    );
  }

  if (config.preference === "quiet") {
    reasons.push(
      cooler.type === "air"
        ? "风冷结构简洁、无水泵噪声；实际静音表现取决于负载与风扇曲线"
        : "包含水泵运转声源，请结合实测曲线选择",
    );
  }
  if (cooler.ramOverhang === false) {
    reasons.push("默认布局不遮挡内存插槽，适合高马甲灯条");
  } else if (cooler.ramClearance != null) {
    reasons.push(
      `标称内存净空 ${cooler.ramClearance} mm${cooler.ramLift ? "，高条可通过抬高前风扇避让" : "，超限条须核对"}`,
    );
  }
  if (/digital|nyx|cc90/i.test(cooler.name)) {
    reasons.push("自带顶盖数显，需预留主板 USB 2.0 接针");
  }
  if (useRefPrice && cooler.refPrice && !price) {
    reasons.push(
      `参考估价 ¥${cooler.refPrice[0]}–${cooler.refPrice[1]}，实际到手价需另查`,
    );
  }
  if (measured) {
    reasons.unshift(
      `${measured.author} 同 CPU / 功耗参考：${measured.value}${measured.unit}；仅代表该组测试，不预测你的整机温度`,
    );
  }
  return reasons;
}

export function recommend(
  config,
  catalog,
  prices = {},
  { useRefPrice = true } = {},
) {
  const cpu = catalog.cpus.find((c) => c.id === config.cpu);
  const context = thermalContext(config, cpu);
  const group = matchingBenchmark(config, catalog);
  const testedCount =
    group?.results.filter(
      (row) =>
        row.coolerId && catalog.coolers.some((c) => c.id === row.coolerId),
    ).length || 0;
  return catalog.coolers
    .map((cooler) => {
      const fit = evaluate(cooler, config, catalog);
      let score = 0;
      const scoreBreakdown = [];
      const addScore = (points, label, kind) => {
        if (!points) return;
        score += points;
        scoreBreakdown.push({ points, label, kind });
      };
      if (context.highDemand) {
        const tierRule = {
          aio360: [40, "高负载 / 生产力优先 360 水冷"],
          aio240: [25, "高负载 / 生产力考虑 240 水冷"],
          large: [20, "高负载考虑大型双塔风冷"],
          dual: [12, "高负载考察主流双塔风冷"],
          compact: [2, "高负载下紧凑单塔余量有限"],
          lowprofile: [-18, "高负载下超薄下压方案散热余量受限"],
        }[cooler.tier];
        if (tierRule) addScore(tierRule[0], tierRule[1], "spec");
        if (cooler.type === "aio" && cooler.radiatorThickness >= 38)
          addScore(4, "38 mm 以上加厚冷排规格余量", "spec");
        if (config.caseHeight && config.caseHeight <= 110) {
          if (cooler.tier === "lowprofile")
            addScore(35, "超薄 ITX 限高（≤110 mm）刚性空间适配", "fit");
        } else if (
          config.caseHeight &&
          config.caseHeight < 154 &&
          cooler.type === "air" &&
          cooler.height &&
          cooler.height < 150
        ) {
          addScore(14, "紧凑机箱限高（<154 mm）优先矮塔", "fit");
        }
      } else {
        const tierRule = {
          aio360: [10, "日常/均衡负载 360 水冷备选"],
          aio240: [14, "日常/均衡负载 240 水冷备选"],
          large: [22, "日常/均衡负载大型双塔备选"],
          dual: [30, "均衡负载优先主流双塔风冷"],
          compact: [28, "均衡负载优先紧凑主流单塔"],
          lowprofile: [12, "常规负载超薄下压基础分"],
        }[cooler.tier];
        if (tierRule) addScore(tierRule[0], tierRule[1], "spec");
        if (config.caseHeight && config.caseHeight <= 110) {
          if (cooler.tier === "lowprofile")
            addScore(35, "超薄 ITX 限高（≤110 mm）匹配超薄下压", "fit");
        } else if (config.caseHeight && config.caseHeight < 154) {
          if (cooler.type === "air" && cooler.height && cooler.height < 150)
            addScore(14, "紧凑机箱限高（<154 mm）优先矮塔", "fit");
        } else {
          if (cooler.type === "air" && cooler.height >= 150) {
            if (cooler.tier === "dual")
              addScore(8, "标准机箱空间充分，主流双塔规格加分", "fit");
            if (cooler.tier === "compact")
              addScore(
                context.watts <= 140 ? 8 : 3,
                context.watts <= 140
                  ? "中低功耗标准塔式优先紧凑单塔"
                  : "中高功耗单塔常规空间适配",
                "fit",
              );
          } else if (
            cooler.type === "air" &&
            cooler.height &&
            cooler.height < 110
          ) {
            addScore(-12, "标准机箱不建议优先选超薄下压", "fit");
          } else if (
            cooler.type === "air" &&
            cooler.height &&
            cooler.height < 148
          ) {
            addScore(-4, "常规限高下超矮塔散热规模偏小", "fit");
          }
        }
      }
      if (
        config.caseHeight &&
        config.caseHeight <= 110 &&
        cooler.type === "aio" &&
        config.radiatorSize === null
      ) {
        addScore(-28, "超薄 ITX 未确认冷排安装位，待核水冷暂后置", "fit");
      }
      if (config.preference === "quiet" && cooler.type === "air") {
        addScore(15, "安静与低维护偏好：风冷无水泵声源", "preference");
      }
      if (config.preference === "performance") {
        const perfRule = {
          aio360: [18, "持续负载偏好优先 360 大冷排"],
          aio240: [10, "持续负载偏好考虑 240 水冷"],
          large: [12, "持续负载偏好考虑旗舰大型双塔"],
          dual: [6, "持续负载偏好双塔基础加分"],
          lowprofile: [-6, "持续负载偏好不建议超薄下压"],
        }[cooler.tier];
        if (perfRule) addScore(perfRule[0], perfRule[1], "preference");
      }
      if (cooler.ramOverhang === false) {
        addScore(4, "官方规格明确默认不遮挡内存插槽", "fit");
      }
      if (fit.checks.find((k) => k.title === "平台扣具")?.state === "unknown") {
        addScore(-12, "平台扣具支持缺少一手官方确认", "fit");
      }
      if (context.amd && cooler.amdContact?.recommended === false)
        addScore(-12, "厂商明确不推荐该凸度底座用于 AMD（经验权重）", "contact");
      else if (
        context.amd &&
        cpu.ccdCount > 0 &&
        cooler.amdContact &&
        cooler.amdContact.recommended !== false
      )
        addScore(3, "适配 AMD 偏置 CCD 较平整/低凸底座（经验权重）", "contact");
      if (context.intel && cooler.intelContact) {
        const ic = cooler.intelContact;
        const retention = config.intelRetention || "unknown";
        if (ic.recommended === false) {
          addScore(-12, "厂商明确不推荐该平/低凸底座用于 Intel 顶盖（经验权重）", "contact");
        } else if (
          ic.profile === "hbc" &&
          cpu.socket === "LGA1700" &&
          ["unknown", "stock-ilm"].includes(retention)
        ) {
          addScore(4, "LGA1700 原厂 ILM 适配高凸度 HBC 底座（经验权重）", "contact");
        } else if (
          ic.profile === "standard" &&
          (cpu.socket === "LGA1851" || retention === "contact-frame")
        ) {
          addScore(3, "LGA1851 / 防弯框顶盖适配中凸 Standard 底座（经验权重）", "contact");
        } else if (
          ic.profile === "contact-frame" &&
          cpu.socket === "LGA1700" &&
          ["unknown", "stock-ilm"].includes(retention)
        ) {
          addScore(2, "随盒标配 Intel 防弯固定框改善顶盖受力（经验权重）", "contact");
        }
      }
      const price =
        Number(prices[cooler.id]) > 0 ? Number(prices[cooler.id]) : null;
      const midRef =
        Array.isArray(cooler.refPrice) && cooler.refPrice.length >= 2
          ? (cooler.refPrice[0] + cooler.refPrice[1]) / 2
          : null;
      if (config.preference === "value" && price) {
        addScore(
          Math.max(0, 20 - price / 100),
          "控制预算偏好：按实填到手报价从低到高梯度加分",
          "price",
        );
      } else if (useRefPrice && !price && midRef) {
        if (config.preference === "balanced")
          addScore(
            Math.max(0, Math.round(6 - midRef / 140)),
            "均衡偏好：按日常参考价估算区间微调",
            "price",
          );
        if (config.preference === "value")
          addScore(
            Math.max(0, Math.round(18 - midRef / 60)),
            "控制预算偏好：按日常参考价估算区间梯度加分",
            "price",
          );
      }
      const overBudget = Boolean(
        config.budget && price && price > config.budget,
      );
      const overRefBudget = Boolean(
        config.budget &&
          !price &&
          cooler.refPrice &&
          cooler.refPrice[0] > config.budget,
      );
      const measured = benchmarkResult(cooler.id, config, catalog);
      const amdHints = [];
      if (context.amd && fit.status !== "blocked" && cooler.sockets.includes(cpu.socket)) {
        if (cooler.amdContact)
          amdHints.push({
            ...cooler.amdContact,
            title:
              cooler.amdContact.recommended === false
                ? `厂商不推荐用于 ${cpu.socket}`
                : `${cpu.socket} 底座接触`,
          });
        if (cooler.amdOffset && (cpu.ccdCount > 0 || cooler.amdOffset.mode === "built-in"))
          amdHints.push({
            ...cooler.amdOffset,
            title: cooler.amdOffset.mode === "built-in"
              ? `${cpu.socket} 偏移安装`
              : `${cpu.socket} 可选偏移扣具`,
          });
      }
      const intelHints = [];
      if (
        context.intel &&
        fit.status !== "blocked" &&
        cooler.sockets.includes(cpu.socket) &&
        cooler.intelContact
      ) {
        const ic = cooler.intelContact;
        const retention = config.intelRetention || "unknown";
        let title = "Intel 顶盖底座匹配";
        if (ic.recommended === false) {
          title = "厂商不推荐用于 Intel 顶盖";
        } else if (ic.profile === "hbc") {
          title =
            cpu.socket === "LGA1700" && ["unknown", "stock-ilm"].includes(retention)
              ? "高凸度底座（针对 LGA1700 顶盖凹陷）"
              : "高凸度底座（回平/RL-ILM 可优先标准版）";
        } else if (ic.profile === "standard") {
          title =
            cpu.socket === "LGA1851" || retention === "contact-frame"
              ? "中凸度底座（适配 RL-ILM / 防弯框）"
              : "中凸度通用底座";
        } else if (ic.profile === "contact-frame") {
          title = "标配 Intel 防弯固定框（Contact Frame）";
        } else if (ic.profile === "convex") {
          title = "Intel 微凸底座（针对顶盖弯曲）";
        }
        intelHints.push({ ...ic, title });
      }
      const reasons = buildReasons(
        cooler,
        context,
        config,
        measured,
        price,
        useRefPrice,
      );
      const measuredPriority =
        testedCount >= 2 && config.preference !== "value" && !!measured;
      const effectiveOverBudget =
        overBudget || Boolean(useRefPrice && overRefBudget);
      const rankLayer =
        fit.status === "blocked"
          ? "blocked"
          : effectiveOverBudget
            ? "over-budget"
            : measuredPriority
              ? "measured"
              : "heuristic";
      return {
        ...cooler,
        ...fit,
        price,
        refPrice: cooler.refPrice || null,
        effectivePrice: price ?? (midRef ? Math.round(midRef) : null),
        overBudget,
        overRefBudget,
        effectiveOverBudget,
        score,
        scoreBreakdown,
        rankLayer,
        reasons,
        amdHints,
        intelHints,
        measured,
        measuredPriority,
      };
    })
    .sort(
      (a, b) =>
        (a.status === "blocked") - (b.status === "blocked") ||
        Number(a.effectiveOverBudget) - Number(b.effectiveOverBudget) ||
        Number(b.measuredPriority) - Number(a.measuredPriority) ||
        (a.measuredPriority && b.measuredPriority
          ? a.measured.value - b.measured.value
          : 0) ||
        (config.preference === "value" && a.price && b.price
          ? a.price - b.price
          : b.score - a.score),
    );
}
