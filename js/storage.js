const key = "coolerguide-v1";
export const defaults = {
  cpu: "245k",
  board: "",
  boardName: "",
  boardSocket: "",
  casePreset: "",
  ramPreset: "",
  caseHeight: null,
  ramHeight: null,
  radiatorSize: null,
  radiatorMount: "",
  radiatorSpace: null,
  radiatorFit: false,
  headers: false,
  usage: "gaming",
  power: "unknown",
  powerLimit: null,
  measuredPower: null,
  packageTemp: null,
  intelRetention: "unknown",
  silicon: "unknown",
  thermalInterface: "unknown",
  preference: "balanced",
  budget: null,
  benchmarkId: "",
};
export function normalize(raw, catalog) {
  const config = { ...defaults };
  if (catalog.benchmarks?.some((group) => group.id === raw.benchmarkId))
    config.benchmarkId = raw.benchmarkId;
  for (const field of [
    "cpu",
    "board",
    "usage",
    "power",
    "preference",
    "silicon",
    "thermalInterface",
  ]) {
    const allowed = {
      cpu: catalog.cpus.map((c) => c.id),
      board: ["", "custom", ...catalog.boards.map((b) => b.id)],
      usage: ["gaming", "office", "production"],
      power: [
        "unknown",
        "intel",
        "limited",
        "unlimited",
        "overclock",
        "undervolt",
      ],
      silicon: ["unknown", "efficient", "typical", "hot"],
      thermalInterface: [
        "unknown",
        "paste",
        "phase",
        "liquid",
        "sheet",
        "degraded",
        "missing",
      ],
      preference: ["balanced", "quiet", "value", "performance"],
    }[field];
    if (allowed.includes(raw[field])) config[field] = raw[field];
  }
  config.boardName = String(raw.boardName || "").slice(0, 100);
  config.boardSocket = ["LGA1700", "LGA1851", "AM5", "AM4"].includes(
    raw.boardSocket,
  )
    ? raw.boardSocket
    : "";
  config.casePreset = catalog.cases?.some((c) => c.id === raw.casePreset)
    ? raw.casePreset
    : "";
  config.ramPreset = catalog.memories?.some((m) => m.id === raw.ramPreset)
    ? raw.ramPreset
    : "";
  config.radiatorMount = ["", "top", "front-side"].includes(raw.radiatorMount)
    ? raw.radiatorMount
    : "";
  const ranges = {
    caseHeight: [30, 300],
    ramHeight: [15, 100],
    radiatorSpace: [20, 150],
    powerLimit: [35, 500],
    measuredPower: [5, 600],
    packageTemp: [0, 120],
    budget: [1, 20000],
  };
  for (const [field, [min, max]] of Object.entries(ranges)) {
    const input = raw[field];
    const value = typeof input === "number" || (typeof input === "string" && input.trim())
      ? Number(input)
      : NaN;
    config[field] =
      Number.isFinite(value) && value >= min && value <= max ? value : null;
  }
  const cpuSocket = catalog.cpus.find((cpu) => cpu.id === config.cpu)?.socket;
  if (!["AM5", "AM4"].includes(cpuSocket)) config.packageTemp = null;
  const retentions =
    cpuSocket === "LGA1851"
      ? ["unknown", "stock-ilm", "contact-frame", "rl-ilm"]
      : cpuSocket === "LGA1700"
        ? ["unknown", "stock-ilm", "contact-frame"]
        : ["unknown"];
  config.intelRetention = retentions.includes(raw.intelRetention)
    ? raw.intelRetention
    : "unknown";
  config.radiatorSize =
    [0, 240, 280, 360, 420].includes(Number(raw.radiatorSize)) &&
    raw.radiatorSize !== null &&
    raw.radiatorSize !== "" &&
    raw.radiatorSize !== undefined
      ? Number(raw.radiatorSize)
      : null;
  config.radiatorFit = raw.radiatorFit === true;
  config.headers = raw.headers === true;
  if (config.board !== "custom") {
    config.boardSocket = "";
    config.boardName = "";
  }
  return config;
}
export function syncConfigForCpuChange(
  prevConfig,
  nextCpuId,
  catalog,
  { syncSocket = true } = {},
) {
  const prevCpu = catalog.cpus?.find((c) => c.id === prevConfig.cpu);
  const nextCpu = catalog.cpus?.find((c) => c.id === nextCpuId);
  const next = {
    ...prevConfig,
    cpu: nextCpuId,
    measuredPower: null,
    packageTemp: null,
    silicon: "unknown",
    intelRetention: "unknown",
  };
  if (next.benchmarkId) {
    const bm = catalog.benchmarks?.find((g) => g.id === next.benchmarkId);
    if (!bm || bm.cpuId !== nextCpuId) next.benchmarkId = "";
  }
  let clearedBoard = null;
  if (syncSocket && nextCpu) {
    const board = catalog.boards?.find((b) => b.id === prevConfig.board);
    if (board && board.socket !== nextCpu.socket) {
      next.board = "";
      clearedBoard = board;
    } else if (
      prevConfig.board === "custom" &&
      prevConfig.boardSocket &&
      prevConfig.boardSocket !== nextCpu.socket
    ) {
      next.boardSocket = "";
      clearedBoard = {
        name: prevConfig.boardName || "自定义主板",
        socket: prevConfig.boardSocket,
      };
    }
  }
  let adjustedCaseHeight = null;
  if (prevConfig.casePreset && nextCpu) {
    const caseItem = catalog.cases?.find((c) => c.id === prevConfig.casePreset);
    if (caseItem?.amdMaxAirHeight != null) {
      const targetFor = (cpu) =>
        ["AM4", "AM5"].includes(cpu?.socket)
          ? caseItem.amdMaxAirHeight
          : caseItem.maxAirHeight;
      const prevTarget = targetFor(prevCpu);
      const nextTarget = targetFor(nextCpu);
      if (
        nextTarget !== prevTarget &&
        Number(prevConfig.caseHeight) === Number(prevTarget)
      ) {
        next.caseHeight = nextTarget;
        adjustedCaseHeight = nextTarget;
      }
    }
  }
  return { config: normalize(next, catalog), clearedBoard, adjustedCaseHeight };
}

export function applyCasePreset(prevConfig, caseId, catalog) {
  const item = catalog.cases?.find((c) => c.id === caseId);
  if (!item) {
    return {
      config: normalize({ ...prevConfig, casePreset: "" }, catalog),
      resetRadiatorFit: false,
    };
  }
  const cpu = catalog.cpus?.find((c) => c.id === prevConfig.cpu);
  const caseHeight =
    ["AM4", "AM5"].includes(cpu?.socket) && item.amdMaxAirHeight != null
      ? item.amdMaxAirHeight
      : item.maxAirHeight;
  const radiatorSize =
    item.radiatorSize !== undefined && item.radiatorSize !== null
      ? item.radiatorSize
      : null;
  const radiatorMount = item.radiatorMount || "";
  const radiatorSpace = item.radiatorSpace != null ? item.radiatorSpace : null;
  const changed =
    prevConfig.casePreset !== item.id ||
    prevConfig.radiatorSize !== radiatorSize ||
    prevConfig.radiatorMount !== radiatorMount ||
    prevConfig.radiatorSpace !== radiatorSpace;
  const resetRadiatorFit = Boolean(prevConfig.radiatorFit && changed);
  return {
    config: normalize(
      {
        ...prevConfig,
        casePreset: item.id,
        caseHeight,
        radiatorSize,
        radiatorMount,
        radiatorSpace,
        radiatorFit: resetRadiatorFit ? false : prevConfig.radiatorFit,
      },
      catalog,
    ),
    resetRadiatorFit,
  };
}

export function load() {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}
export function save(value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
