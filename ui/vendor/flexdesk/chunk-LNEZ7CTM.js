import {
  DataTable
} from "./chunk-7LVLQAO3.js";
import {
  createRafResizeObserver
} from "./chunk-XZLKJH3O.js";
import {
  ManagedWindow
} from "./chunk-BLZHOZTV.js";
import {
  flatChoices,
  selectBox
} from "./chunk-6S5I7LMA.js";

// ../../../../../../../../repos/FlexDesk/src/charts/plotly_wrapper.js
var _plotlySrc = null;
function setPlotlySource(src) {
  if (typeof src === "string" && src) _plotlySrc = src;
}
var _plotlyLoadPromise = null;
var _plotlyPatchesInstalled = false;
function _installPlotlyPatches() {
  if (_plotlyPatchesInstalled) return;
  _plotlyPatchesInstalled = true;
  const targetDesc = Object.getOwnPropertyDescriptor(Event.prototype, "target");
  if (targetDesc && targetDesc.get && !targetDesc.set) {
    const origGetter = targetDesc.get;
    Object.defineProperty(Event.prototype, "target", {
      configurable: true,
      enumerable: true,
      get() {
        return this._plotlyTarget ?? origGetter.call(this);
      },
      set(v) {
        this._plotlyTarget = v;
      }
    });
  }
  const _origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    if (type === "2d") {
      attrs = Object.assign({ willReadFrequently: true }, attrs);
    }
    return _origGetContext.call(this, type, attrs);
  };
}
if (typeof HTMLCanvasElement !== "undefined") {
  _installPlotlyPatches();
}
var DARK_THEME_LAYOUT = {
  paper_bgcolor: "transparent",
  plot_bgcolor: "transparent",
  font: {
    family: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
    size: 11,
    color: "#cccccc"
  },
  margin: { l: 50, r: 20, t: 30, b: 40 },
  legend: {
    bgcolor: "rgba(0,0,0,0)",
    font: { color: "#cccccc" }
  },
  // An axis grows its margin for long tick labels and titles instead of
  // cutting them off. themedLayout keeps this in a caller's own axis.
  xaxis: {
    gridcolor: "#333333",
    linecolor: "#444444",
    tickcolor: "#666666",
    zerolinecolor: "#444444",
    automargin: true
  },
  yaxis: {
    gridcolor: "#333333",
    linecolor: "#444444",
    tickcolor: "#666666",
    zerolinecolor: "#444444",
    automargin: true
  },
  // Hover tooltip styling for dark theme
  hoverlabel: {
    bgcolor: "#1e2228",
    bordercolor: "#444444",
    font: {
      family: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
      size: 12,
      color: "#e0e0e0"
    }
  },
  // 3D scene defaults
  scene: {
    xaxis: {
      gridcolor: "#333333",
      linecolor: "#444444",
      backgroundcolor: "rgba(0,0,0,0)"
    },
    yaxis: {
      gridcolor: "#333333",
      linecolor: "#444444",
      backgroundcolor: "rgba(0,0,0,0)"
    },
    zaxis: {
      gridcolor: "#333333",
      linecolor: "#444444",
      backgroundcolor: "rgba(0,0,0,0)"
    },
    bgcolor: "rgba(0,0,0,0)"
  }
};
function themedLayout(layout) {
  return {
    ...DARK_THEME_LAYOUT,
    ...layout,
    xaxis: { ...DARK_THEME_LAYOUT.xaxis, ...layout.xaxis },
    yaxis: { ...DARK_THEME_LAYOUT.yaxis, ...layout.yaxis }
  };
}
var DEFAULT_CHART_EXPORT_FILENAME = "chart";
var DEFAULT_CONFIG = {
  responsive: true,
  displaylogo: false,
  displayModeBar: false,
  // Hide modebar completely
  scrollZoom: true,
  // Allow zoom with scroll wheel instead
  toImageButtonOptions: {
    format: "png",
    filename: DEFAULT_CHART_EXPORT_FILENAME,
    scale: 2
  }
};
function setChartExportFilename(filename = DEFAULT_CHART_EXPORT_FILENAME) {
  DEFAULT_CONFIG.toImageButtonOptions.filename = typeof filename === "string" && filename ? filename : DEFAULT_CHART_EXPORT_FILENAME;
}
function getChartExportFilename() {
  return DEFAULT_CONFIG.toImageButtonOptions.filename;
}
async function ensurePlotly() {
  if (typeof Plotly !== "undefined") {
    return Plotly;
  }
  if (_plotlyLoadPromise) {
    return _plotlyLoadPromise;
  }
  if (!_plotlySrc) {
    throw new Error(
      '[twm/charts] Plotly is not loaded and no source is configured. Either load Plotly yourself (a <script> tag that sets window.Plotly), or call setPlotlySource("/path/to/plotly.min.js") before rendering a chart.'
    );
  }
  _plotlyLoadPromise = (async () => {
    let code;
    try {
      const response = await fetch(_plotlySrc, { credentials: "same-origin" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      code = await response.text();
    } catch (err) {
      return loadThroughMaskedDefine();
    }
    return evaluateWithoutAmd(code, _plotlySrc);
  })();
  return _plotlyLoadPromise;
}
function evaluateWithoutAmd(code, src) {
  const run = new Function(
    "define",
    "module",
    "exports",
    `${code}
//# sourceURL=${src}`
  );
  run(void 0, void 0, void 0);
  if (typeof Plotly === "undefined") {
    throw new Error(`Plotly.js was evaluated from ${src} but did not define a Plotly global \u2014 the file may not be a Plotly UMD bundle.`);
  }
  return Plotly;
}
function loadThroughMaskedDefine() {
  return new Promise((resolve, reject) => {
    const hadDefine = "define" in window;
    const savedDefine = window.define;
    let arrivedDefine;
    let arrived = false;
    let guarded = false;
    const maskAmd = (value) => {
      if (typeof value !== "function") return void 0;
      const masked = function define(...args) {
        return value.apply(this, args);
      };
      for (const key of Object.getOwnPropertyNames(value)) {
        if (key === "amd" || key === "length" || key === "name") continue;
        try {
          masked[key] = value[key];
        } catch {
        }
      }
      masked.amd = void 0;
      return masked;
    };
    try {
      Object.defineProperty(window, "define", {
        configurable: true,
        enumerable: true,
        get: () => maskAmd(arrived ? arrivedDefine : savedDefine),
        set: (value) => {
          arrivedDefine = value;
          arrived = true;
        }
      });
      guarded = true;
    } catch {
      window.define = void 0;
    }
    const release = () => {
      const value = arrived ? arrivedDefine : savedDefine;
      if (guarded) {
        delete window.define;
        guarded = false;
      }
      if (arrived || hadDefine) window.define = value;
    };
    const script = document.createElement("script");
    script.src = _plotlySrc;
    script.async = true;
    script.onload = () => {
      release();
      if (typeof Plotly !== "undefined") {
        resolve(Plotly);
      } else {
        reject(new Error("Plotly.js loaded but Plotly global not found. Something defined an AMD loader while it was loading, so Plotly registered as a module instead of a global."));
      }
    };
    script.onerror = () => {
      release();
      reject(new Error(`Failed to load Plotly.js from ${_plotlySrc} \u2014 call setPlotlySource() with the path to your copy.`));
    };
    document.head.appendChild(script);
  });
}
async function createChart(container, data, layout = {}, config = {}) {
  const Plotly2 = await ensurePlotly();
  const mergedLayout = themedLayout(layout);
  const mergedConfig = {
    ...DEFAULT_CONFIG,
    ...config
  };
  return Plotly2.newPlot(container, data, mergedLayout, mergedConfig);
}
async function updateChart(container, data, layout = {}) {
  const Plotly2 = await ensurePlotly();
  const mergedLayout = themedLayout(layout);
  return Plotly2.react(container, data, mergedLayout);
}
async function extendTraces(container, update, traceIndices, maxPoints = null) {
  const Plotly2 = await ensurePlotly();
  if (maxPoints) {
    return Plotly2.extendTraces(container, update, traceIndices, maxPoints);
  }
  return Plotly2.extendTraces(container, update, traceIndices);
}
async function relayout(container, layoutUpdate) {
  const Plotly2 = await ensurePlotly();
  return Plotly2.relayout(container, layoutUpdate);
}
async function restyle(container, styleUpdate, traceIndices) {
  const Plotly2 = await ensurePlotly();
  return Plotly2.restyle(container, styleUpdate, traceIndices);
}
async function purge(container) {
  const Plotly2 = await ensurePlotly();
  return Plotly2.purge(container);
}
function hasPlot(container) {
  return container && container._fullLayout !== void 0;
}
async function resize(container) {
  const Plotly2 = await ensurePlotly();
  return Plotly2.Plots.resize(container);
}
function hexToRgba(hex, alpha = 1) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return hex;
  const r = parseInt(result[1], 16);
  const g = parseInt(result[2], 16);
  const b = parseInt(result[3], 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
var COLOR_PALETTE = [
  "#268bd2",
  // Solarized Blue
  "#d33682",
  // Solarized Magenta
  "#cb4b16",
  // Solarized Orange
  "#2aa198",
  // Solarized Cyan
  "#6a5acd",
  // SlateBlue/Purple
  "#7a7d80",
  // Gray
  "#9fb6cf"
  // Gray-Blue
];
function getSeriesColor(index) {
  return COLOR_PALETTE[index % COLOR_PALETTE.length];
}
async function createChartDeferred(container, traces, layout = {}, config = {}) {
  const Plotly2 = await ensurePlotly();
  const mergedLayout = themedLayout(layout);
  const mergedConfig = {
    ...DEFAULT_CONFIG,
    ...config
  };
  const w = container.offsetWidth;
  const h = container.offsetHeight;
  let resizeObserver = null;
  const cleanup = () => {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  };
  if (w > 0 && h > 0) {
    await Plotly2.newPlot(container, traces, mergedLayout, mergedConfig);
    resizeObserver = createRafResizeObserver(() => {
      if (hasPlot(container)) {
        Plotly2.Plots.resize(container).catch(() => {
        });
      }
    });
    resizeObserver.observe(container);
    return { element: container, cleanup };
  }
  return new Promise((resolve) => {
    let rendered = false;
    resizeObserver = createRafResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          if (!rendered) {
            rendered = true;
            Plotly2.newPlot(container, traces, mergedLayout, mergedConfig).then(() => {
              resolve({ element: container, cleanup });
            }).catch(() => {
              resolve({ element: container, cleanup });
            });
          } else if (hasPlot(container)) {
            Plotly2.Plots.resize(container).catch(() => {
            });
          }
        }
      }
    });
    resizeObserver.observe(container);
  });
}

// ../../../../../../../../repos/FlexDesk/src/charts/chart_types.js
var CHART_TYPES_2D = Object.freeze([
  { value: "line", label: "Line" },
  { value: "bar", label: "Bar" },
  { value: "scatter", label: "Scatter" },
  { value: "area", label: "Area" },
  { value: "area-stacked", label: "Area (Stacked %)" },
  { value: "phase", label: "Phase" },
  // Categorical part-of-whole. They belong in this list because the list is
  // what a consumer renders as its chart-type dropdown — but they are NOT
  // (x[], y[]) charts, and `buildTrace` leaves for them before the switch:
  // read the early return there before adding a fourth. `indicator` is
  // deliberately NOT here, because it takes a SCALAR — a dropdown offering it
  // beside these would offer a rendering of data the chart is not bound to.
  { value: "pie", label: "Pie" },
  { value: "donut", label: "Donut" },
  { value: "funnel", label: "Funnel" }
]);
var CHART_TYPES_3D = Object.freeze([
  { value: "scatter3d", label: "3D Scatter" },
  { value: "line3d", label: "3D Line" },
  { value: "surface", label: "3D Surface" }
]);
var ALL_CHART_TYPES = Object.freeze([...CHART_TYPES_2D, ...CHART_TYPES_3D]);
function is3DChart(chartType) {
  return ["scatter3d", "line3d", "surface"].includes(chartType);
}
var LINE_DASH_MAP = {
  solid: "solid",
  dashed: "dash",
  dotted: "dot"
};
var INTERPOLATION_MAP = {
  linear: "linear",
  step: "hv",
  // horizontal-vertical step
  cubic: "spline",
  // smooth spline
  auto: "linear"
};
function buildTrace(options) {
  const {
    chartType = "line",
    x = [],
    y = [],
    z = null,
    name = "Series",
    color = null,
    lineWidth = 2,
    lineStyle = "solid",
    interpolation = "linear",
    yAxisId = "y",
    showMarkers = false,
    seriesIndex = 0,
    stackGroup = null,
    colors = null
  } = options;
  const seriesColor = color || getSeriesColor(seriesIndex);
  if (chartType === "pie" || chartType === "donut" || chartType === "funnel") {
    const sliceColors = Array.isArray(colors) && colors.length ? colors : y.map((_, i) => getSeriesColor(i));
    if (chartType === "funnel") {
      return {
        type: "funnel",
        name,
        y: x,
        // stages read down the categorical axis
        x: y,
        // ...and the measure runs across
        marker: { color: sliceColors },
        textinfo: "value+percent initial"
      };
    }
    return {
      type: "pie",
      name,
      labels: x,
      values: y,
      marker: { colors: sliceColors },
      // Plotly sorts slices descending by default. The caller has
      // already ordered its rows — a dashboard binding carries its own
      // `sort` — and a second, invisible reordering here makes the chart
      // disagree with the table beside it and with the config that
      // produced both.
      sort: false,
      ...chartType === "donut" ? { hole: 0.55 } : {}
    };
  }
  let plotlyType, mode;
  switch (chartType) {
    case "line":
      plotlyType = "scatter";
      mode = showMarkers ? "lines+markers" : "lines";
      break;
    case "scatter":
      plotlyType = "scatter";
      mode = "markers";
      break;
    case "area":
    case "area-stacked":
      plotlyType = "scatter";
      mode = showMarkers ? "lines+markers" : "lines";
      break;
    case "phase":
      plotlyType = "scatter";
      mode = "lines+markers";
      break;
    case "bar":
      plotlyType = "bar";
      mode = void 0;
      break;
    case "scatter3d":
      plotlyType = "scatter3d";
      mode = "markers";
      break;
    case "line3d":
      plotlyType = "scatter3d";
      mode = showMarkers ? "lines+markers" : "lines";
      break;
    case "surface":
      plotlyType = "surface";
      mode = void 0;
      break;
    default:
      plotlyType = "scatter";
      mode = showMarkers ? "lines+markers" : "lines";
  }
  const trace = {
    type: plotlyType,
    name,
    x,
    y
  };
  if (mode) {
    trace.mode = mode;
  }
  if (z && is3DChart(chartType)) {
    if (chartType === "surface") {
      const zIs2D = Array.isArray(z) && z.length > 0 && Array.isArray(z[0]);
      if (zIs2D) {
        trace.z = z;
      } else {
        console.info("[chart_types] Surface chart with 1D z data - using mesh3d with Delaunay triangulation");
        trace.type = "mesh3d";
        trace.x = x;
        trace.y = y;
        trace.z = z;
        trace.alphahull = 0;
        trace.opacity = 0.8;
        trace.color = seriesColor;
        trace.flatshading = true;
        trace.lighting = {
          ambient: 0.6,
          diffuse: 0.5,
          specular: 0.2
        };
        return trace;
      }
    } else {
      trace.z = z;
    }
  }
  if (chartType === "phase") {
    trace.line = {
      color: seriesColor,
      width: lineWidth,
      dash: LINE_DASH_MAP[lineStyle] || "solid"
    };
    trace.marker = {
      color: seriesColor,
      size: 3
    };
    return trace;
  }
  if (["line", "area", "area-stacked", "line3d"].includes(chartType)) {
    trace.line = {
      color: seriesColor,
      width: lineWidth,
      dash: LINE_DASH_MAP[lineStyle] || "solid",
      shape: INTERPOLATION_MAP[interpolation] || "linear"
    };
  }
  if (["scatter", "scatter3d"].includes(chartType) || showMarkers) {
    trace.marker = {
      color: seriesColor,
      size: chartType === "scatter3d" ? 4 : 6
    };
  }
  if (chartType === "area-stacked") {
    trace.stackgroup = yAxisId;
    trace.groupnorm = "fraction";
    trace.fillcolor = hexToRgba(seriesColor, 0.5);
    trace.line = { ...trace.line || {}, width: 0.5, color: seriesColor };
    trace.mode = "lines";
  } else if (chartType === "area" && !stackGroup) {
    trace.fill = "tozeroy";
    trace.fillcolor = hexToRgba(seriesColor, 0.3);
  } else if (stackGroup) {
    trace.stackgroup = stackGroup;
    trace.fillcolor = hexToRgba(seriesColor, 0.5);
    trace.line = { ...trace.line || {}, width: 0.5, color: seriesColor };
    trace.mode = "lines";
  }
  if (chartType === "bar") {
    trace.marker = {
      color: seriesColor
    };
  }
  if (chartType === "surface") {
    trace.colorscale = "Viridis";
    trace.showscale = true;
  }
  if (!is3DChart(chartType) && yAxisId && yAxisId !== "y") {
    trace.yaxis = yAxisId;
  }
  return trace;
}
function buildYAxisLayout(options) {
  const {
    axisId = "yaxis",
    title = "",
    position = "left",
    scaleType = "linear",
    min = null,
    max = null,
    step = null,
    showGrid = true,
    axisPosition = null
  } = options;
  const layout = {
    title: { text: title },
    type: scaleType === "log" ? "log" : "linear",
    side: position,
    gridcolor: "rgba(255,255,255,0.05)",
    linecolor: "rgba(255,255,255,0.08)",
    tickcolor: "rgba(255,255,255,0.3)",
    zerolinecolor: "rgba(255,255,255,0.06)",
    showgrid: showGrid,
    automargin: true
    // Auto-expand margin for tick labels
  };
  if (min !== null && max !== null) {
    layout.autorange = false;
    layout.range = [min, max];
  } else if (min !== null || max !== null) {
    layout.autorange = true;
    layout.autorangeoptions = {};
    if (min !== null) layout.autorangeoptions.minallowed = min;
    if (max !== null) layout.autorangeoptions.maxallowed = max;
  }
  if (step !== null && step > 0) {
    layout.dtick = step;
  }
  if (axisId !== "yaxis") {
    layout.overlaying = "y";
    layout.anchor = "free";
    if (axisPosition !== null) {
      layout.position = axisPosition;
    } else {
      layout.position = position === "left" ? 0 : 1;
    }
  }
  return layout;
}
function buildXAxisLayout(options) {
  const {
    title = "Time",
    scaleType = "linear",
    min = null,
    max = null
  } = options;
  const layout = {
    title: { text: title },
    type: scaleType === "log" ? "log" : "linear",
    gridcolor: "rgba(255,255,255,0.05)",
    linecolor: "rgba(255,255,255,0.08)",
    tickcolor: "rgba(255,255,255,0.3)",
    zerolinecolor: "rgba(255,255,255,0.06)",
    automargin: true
  };
  if (min !== null || max !== null) {
    layout.range = [min, max];
  }
  return layout;
}
function build3DSceneLayout(options) {
  const {
    xTitle = "X",
    yTitle = "Y",
    zTitle = "Z",
    zScale = "linear",
    zMin = null,
    zMax = null,
    zStep = null
  } = options;
  const zaxis = {
    title: { text: zTitle },
    type: zScale === "log" ? "log" : "linear",
    gridcolor: "rgba(255,255,255,0.05)",
    linecolor: "rgba(255,255,255,0.08)",
    backgroundcolor: "rgba(0,0,0,0)"
  };
  if (zMin !== null || zMax !== null) {
    zaxis.range = [zMin, zMax];
  }
  if (zStep !== null && zStep > 0) {
    zaxis.dtick = zStep;
  }
  return {
    xaxis: {
      title: { text: xTitle },
      gridcolor: "rgba(255,255,255,0.05)",
      linecolor: "rgba(255,255,255,0.08)",
      backgroundcolor: "rgba(0,0,0,0)"
    },
    yaxis: {
      title: { text: yTitle },
      gridcolor: "rgba(255,255,255,0.05)",
      linecolor: "rgba(255,255,255,0.08)",
      backgroundcolor: "rgba(0,0,0,0)"
    },
    zaxis,
    bgcolor: "rgba(0,0,0,0)"
  };
}
var LINE_BREAK = /<br\s*\/?>/i;
var visibleLength = (text) => text.replace(/<[^>]*>/g, "").length;
function wrapChartLabel(text, maxChars) {
  const lines = [];
  for (const part of String(text ?? "").split(LINE_BREAK)) {
    let line = "";
    for (const word of part.split(/\s+/).filter(Boolean)) {
      if (line && visibleLength(line) + 1 + visibleLength(word) > maxChars) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(line);
  }
  return lines.join("<br>");
}
function longestChartLine(labels) {
  let longest = 0;
  for (const label of labels) {
    for (const line of String(label ?? "").split(LINE_BREAK)) {
      longest = Math.max(longest, visibleLength(line));
    }
  }
  return longest;
}
function buildLegendLayout(position) {
  if (position === "hidden") {
    return { showlegend: false };
  }
  const baseLayout = {
    showlegend: true,
    bgcolor: "rgba(0,0,0,0)",
    font: { color: "#cccccc" }
  };
  switch (position) {
    case "top":
      return {
        ...baseLayout,
        legend: {
          ...baseLayout,
          orientation: "h",
          y: 1.1,
          yanchor: "bottom",
          x: 0.5,
          xanchor: "center"
        }
      };
    case "bottom":
      return {
        ...baseLayout,
        legend: {
          ...baseLayout,
          orientation: "h",
          y: -0.15,
          yanchor: "top",
          x: 0.5,
          xanchor: "center"
        }
      };
    case "left":
      return {
        ...baseLayout,
        legend: {
          ...baseLayout,
          orientation: "v",
          x: -0.15,
          xanchor: "right",
          y: 0.5,
          yanchor: "middle"
        }
      };
    case "right":
    default:
      return {
        ...baseLayout,
        legend: {
          ...baseLayout,
          orientation: "v",
          x: 1.02,
          xanchor: "left",
          y: 0.5,
          yanchor: "middle"
        }
      };
  }
}
function buildOverlayShapes(opts = {}) {
  const { referenceLines = [], shadedBands = [], verticalLines = [], yRefByAxisId = {} } = opts;
  const shapes = [];
  const annotations = [];
  const dashMap = { solid: "solid", dashed: "dash", dotted: "dot", dashdot: "dashdot" };
  for (const band of shadedBands) {
    if (band.x0 == null || band.x1 == null) continue;
    shapes.push({
      type: "rect",
      xref: "x",
      yref: "paper",
      x0: band.x0,
      x1: band.x1,
      y0: 0,
      y1: 1,
      fillcolor: band.color || "rgba(255, 200, 0, 0.08)",
      line: { width: 0 },
      opacity: band.opacity ?? 1,
      layer: "below"
    });
    if (band.label) {
      annotations.push({
        x: (band.x0 + band.x1) / 2,
        y: band.labelY ?? 1,
        xref: "x",
        yref: "paper",
        text: band.label,
        showarrow: false,
        font: { size: 9, color: band.labelColor || "rgba(255,255,255,0.55)" },
        xanchor: "center",
        yanchor: "bottom"
      });
    }
  }
  const firstYRef = Object.values(yRefByAxisId)[0] || "y";
  for (const ref of referenceLines) {
    if (ref.value == null || !Number.isFinite(ref.value)) continue;
    const yRef = ref.yAxisId && yRefByAxisId[ref.yAxisId] || firstYRef;
    const color = ref.color || "rgba(255, 120, 120, 0.75)";
    shapes.push({
      type: "line",
      xref: "paper",
      yref: yRef,
      x0: 0,
      x1: 1,
      y0: ref.value,
      y1: ref.value,
      line: {
        color,
        width: ref.lineWidth ?? 1.5,
        dash: dashMap[ref.lineStyle || "dashed"] || "dash"
      },
      layer: "above"
    });
    if (ref.label) {
      annotations.push({
        x: ref.labelX ?? 0.015,
        y: ref.value,
        xref: "paper",
        yref: yRef,
        text: ref.label,
        showarrow: false,
        font: { size: 10, color },
        xanchor: "left",
        yanchor: "bottom",
        bgcolor: "rgba(20,22,26,0.6)",
        borderpad: 2
      });
    }
  }
  for (const mark of verticalLines) {
    if (mark == null || mark.x == null || typeof mark.x === "number" && !Number.isFinite(mark.x)) continue;
    const color = mark.color || "rgba(255, 200, 0, 0.75)";
    shapes.push({
      type: "line",
      xref: "x",
      yref: "paper",
      x0: mark.x,
      x1: mark.x,
      y0: 0,
      y1: 1,
      line: {
        color,
        width: mark.lineWidth ?? 1.5,
        dash: dashMap[mark.lineStyle || "dashed"] || "dash"
      },
      layer: "above"
    });
    if (mark.label) {
      annotations.push({
        x: mark.x,
        y: mark.labelY ?? 1,
        xref: "x",
        yref: "paper",
        text: mark.label,
        showarrow: false,
        font: { size: 10, color },
        xanchor: "left",
        yanchor: "bottom"
      });
    }
  }
  return { shapes, annotations };
}
function buildFanBandTraces(options) {
  const { x, upper, lower, color, opacity = 0.2, name = "" } = options;
  const lowerTrace = {
    type: "scatter",
    x,
    y: lower,
    mode: "lines",
    line: { width: 0 },
    showlegend: false,
    hoverinfo: "skip"
  };
  const upperTrace = {
    type: "scatter",
    x,
    y: upper,
    mode: "lines",
    line: { width: 0 },
    fill: "tonexty",
    fillcolor: hexToRgba(color, opacity),
    name: name || `${(opacity * 100).toFixed(0)}% Band`,
    showlegend: !!name
  };
  return [lowerTrace, upperTrace];
}
function buildHistogramTrace(options) {
  const { x, nbins = 20, color, name = "Distribution" } = options;
  return {
    type: "histogram",
    x,
    nbinsx: nbins,
    marker: { color },
    name
  };
}
function buildBoxTrace(options) {
  const { y, x = null, color, name = "" } = options;
  const trace = {
    type: "box",
    y,
    marker: { color },
    name,
    boxpoints: false
    // Don't show individual points
  };
  if (x !== null) {
    trace.x = Array.isArray(x) ? x : [x];
  }
  return trace;
}
function buildHeatmapTrace(options) {
  const { z, x = null, y = null, colorscale = "RdBu" } = options;
  const trace = {
    type: "heatmap",
    z,
    colorscale,
    showscale: true
  };
  if (x) trace.x = x;
  if (y) trace.y = y;
  return trace;
}
var DELTA_UP = "#859900";
var DELTA_DOWN = "#dc322f";
function buildIndicatorTrace(options) {
  const {
    value,
    min = 0,
    max = null,
    title = "",
    steps = null,
    threshold = null,
    color = null,
    seriesIndex = 0,
    delta = null
  } = options;
  const hasGauge = typeof max === "number" && Number.isFinite(max);
  const deltaSpec = typeof delta === "number" ? { reference: delta } : delta && typeof delta === "object" ? delta : null;
  const parts = ["number"];
  if (hasGauge) parts.unshift("gauge");
  if (deltaSpec) parts.push("delta");
  const trace = {
    type: "indicator",
    mode: parts.join("+"),
    value
  };
  if (title) trace.title = { text: title };
  if (deltaSpec) {
    trace.delta = {
      reference: deltaSpec.reference,
      relative: deltaSpec.relative === true,
      increasing: { color: deltaSpec.increasing || DELTA_UP },
      decreasing: { color: deltaSpec.decreasing || DELTA_DOWN }
    };
  }
  if (hasGauge) {
    trace.gauge = {
      axis: { range: [min, max] },
      bar: { color: color || getSeriesColor(seriesIndex) }
    };
    if (Array.isArray(steps) && steps.length) trace.gauge.steps = steps;
    if (threshold !== null && threshold !== void 0) {
      const t = typeof threshold === "number" ? { value: threshold } : threshold;
      trace.gauge.threshold = {
        line: { color: t.color || DELTA_DOWN, width: t.width ?? 3 },
        thickness: t.thickness ?? 0.9,
        value: t.value
      };
    }
  }
  return trace;
}

// ../../../../../../../../repos/FlexDesk/src/charts/downsample.js
function strideIndices(n, targetPoints) {
  if (!Number.isFinite(n) || n <= 0) return null;
  const target = Math.max(2, Math.floor(targetPoints) || 0);
  if (n <= target) return null;
  const step = (n - 1) / (target - 1);
  const idx = new Array(target);
  for (let i = 0; i < target; i++) idx[i] = Math.round(i * step);
  idx[target - 1] = n - 1;
  let w = 0;
  for (let r = 0; r < idx.length; r++) {
    if (w === 0 || idx[r] > idx[w - 1]) idx[w++] = idx[r];
  }
  idx.length = w;
  return idx;
}
function strideDownsampleShared(time, series, targetPoints) {
  const idx = strideIndices(time?.length ?? 0, targetPoints);
  if (!idx) return { time, series };
  const dsTime = idx.map((i) => time[i]);
  const dsSeries = {};
  for (const [name, arr] of Object.entries(series || {})) {
    if (!Array.isArray(arr)) {
      dsSeries[name] = arr;
      continue;
    }
    dsSeries[name] = idx.map((i) => i < arr.length ? arr[i] : null);
  }
  return { time: dsTime, series: dsSeries };
}
function lttb(x, y, threshold) {
  const n = Math.min(x?.length ?? 0, y?.length ?? 0);
  const target = Math.floor(threshold) || 0;
  if (target <= 0 || target >= n) return { x: x.slice(0, n), y: y.slice(0, n) };
  if (target < 3) return { x: [x[0], x[n - 1]], y: [y[0], y[n - 1]] };
  const num = (v) => Number.isFinite(v) ? v : 0;
  const outX = [x[0]];
  const outY = [y[0]];
  const bucketSize = (n - 2) / (target - 2);
  let a = 0;
  for (let i = 0; i < target - 2; i++) {
    let nextStart = Math.floor((i + 1) * bucketSize) + 1;
    let nextEnd = Math.min(Math.floor((i + 2) * bucketSize) + 1, n);
    if (nextEnd <= nextStart) nextEnd = Math.min(nextStart + 1, n);
    let avgX = 0, avgY = 0;
    const count = nextEnd - nextStart;
    for (let j = nextStart; j < nextEnd; j++) {
      avgX += x[j];
      avgY += num(y[j]);
    }
    avgX /= count;
    avgY /= count;
    const curStart = Math.floor(i * bucketSize) + 1;
    const curEnd = Math.min(Math.floor((i + 1) * bucketSize) + 1, n);
    const ax = x[a], ay = num(y[a]);
    let maxArea = -1, chosen = curStart;
    for (let j = curStart; j < curEnd; j++) {
      const area = Math.abs((ax - avgX) * (num(y[j]) - ay) - (ax - x[j]) * (avgY - ay));
      if (area > maxArea) {
        maxArea = area;
        chosen = j;
      }
    }
    outX.push(x[chosen]);
    outY.push(y[chosen]);
    a = chosen;
  }
  outX.push(x[n - 1]);
  outY.push(y[n - 1]);
  return { x: outX, y: outY };
}

// ../../../../../../../../repos/FlexDesk/src/charts/plot_config.js
var _uid = 0;
function uid(prefix = "p") {
  return `${prefix}-${++_uid}-${Date.now().toString(36)}`;
}
function applyNanHandling(data, strategy, xData) {
  const isMissing = (v) => v === null || v === void 0 || typeof v === "number" && !Number.isFinite(v);
  if (strategy === "zero") return data.map((v) => isMissing(v) ? 0 : v);
  if (strategy === "hold") {
    const result = [];
    let last = null;
    for (const v of data) {
      if (isMissing(v)) result.push(last);
      else {
        last = v;
        result.push(v);
      }
    }
    return result;
  }
  if (strategy === "interpolate") {
    const result = [...data];
    for (let i = 0; i < result.length; i++) {
      if (!isMissing(result[i])) continue;
      let left = -1, right = -1;
      for (let j = i - 1; j >= 0; j--) {
        if (!isMissing(result[j])) {
          left = j;
          break;
        }
      }
      for (let j = i + 1; j < result.length; j++) {
        if (!isMissing(result[j])) {
          right = j;
          break;
        }
      }
      if (left >= 0 && right >= 0 && xData) {
        const frac = (xData[i] - xData[left]) / (xData[right] - xData[left]);
        result[i] = result[left] + frac * (result[right] - result[left]);
      } else if (left >= 0) {
        result[i] = result[left];
      } else if (right >= 0) {
        result[i] = result[right];
      } else {
        result[i] = null;
      }
    }
    return result;
  }
  return data.map((v) => isMissing(v) ? null : v);
}
var PLOT_LAYOUTS = Object.freeze({
  "1x1": { label: "Single", slots: 1, grid: { columns: "1fr", rows: "1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }] },
  "1x2": { label: "Side by side", slots: 2, grid: { columns: "1fr 1fr", rows: "1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }, { slot: 1, gridArea: "1/2/2/3" }] },
  "2x1": { label: "Stacked", slots: 2, grid: { columns: "1fr", rows: "1fr 1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }, { slot: 1, gridArea: "2/1/3/2" }] },
  "2x2": { label: "2\xD72 Grid", slots: 4, grid: { columns: "1fr 1fr", rows: "1fr 1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }, { slot: 1, gridArea: "1/2/2/3" }, { slot: 2, gridArea: "2/1/3/2" }, { slot: 3, gridArea: "2/2/3/3" }] },
  "1x3": { label: "Three columns", slots: 3, grid: { columns: "1fr 1fr 1fr", rows: "1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }, { slot: 1, gridArea: "1/2/2/3" }, { slot: 2, gridArea: "1/3/2/4" }] },
  "wide-top": { label: "1 + 2", slots: 3, grid: { columns: "1fr 1fr", rows: "1fr 1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/3" }, { slot: 1, gridArea: "2/1/3/2" }, { slot: 2, gridArea: "2/2/3/3" }] },
  "wide-bottom": { label: "2 + 1", slots: 3, grid: { columns: "1fr 1fr", rows: "1fr 1fr" }, areas: [{ slot: 0, gridArea: "1/1/2/2" }, { slot: 1, gridArea: "1/2/2/3" }, { slot: 2, gridArea: "2/1/3/3" }] }
});
function makeDefaultYAxis(index = 0) {
  return {
    id: uid("y"),
    label: "",
    scale: "linear",
    position: index % 2 === 0 ? "left" : "right",
    min: null,
    max: null,
    step: null,
    series: []
  };
}
function makeDefaultSeries(index = 0) {
  return {
    id: uid("s"),
    variable: "",
    label: "",
    color: getSeriesColor(index),
    lineWidth: 2,
    lineStyle: "solid",
    stackGroup: null
  };
}
function makeDefaultSubplot(index) {
  return {
    id: uid("sp"),
    displayName: "",
    chartType: "line",
    legendPosition: "hidden",
    interpolation: "linear",
    nanHandling: "gap",
    showDataPoints: false,
    xAxis: { useTime: true, variable: "" },
    zAxis: null,
    yAxes: [makeDefaultYAxis(0)]
  };
}
function migrateData(data) {
  if (data?.layout && Array.isArray(data?.subplots)) {
    if ("caption" in data && !("description" in data)) {
      data.description = data.caption;
      data.caption = "";
    }
    return data;
  }
  const legacySingle = migrateSingleChart(data);
  return {
    layout: "1x1",
    subplots: [{ id: uid("sp"), ...legacySingle }],
    caption: "",
    description: data?.caption ?? data?.description ?? "",
    doc: data?.doc ?? ""
  };
}
function migrateSingleChart(data) {
  if (data?.yAxes) {
    return {
      displayName: data.displayName ?? "",
      chartType: data.chartType ?? "line",
      legendPosition: data.legendPosition ?? "hidden",
      interpolation: data.interpolation ?? "linear",
      nanHandling: data.nanHandling ?? "gap",
      showDataPoints: data.showDataPoints ?? false,
      yAxes: data.yAxes
    };
  }
  const series = data?.series ?? data?.variables?.map((v, i) => ({
    variable: v,
    label: "",
    color: getSeriesColor(i)
  })) ?? [];
  return {
    displayName: data?.title ?? data?.displayName ?? "",
    chartType: data?.chartType ?? data?.widgetType ?? "line",
    legendPosition: data?.legendPosition ?? "hidden",
    interpolation: data?.interpolation ?? "linear",
    nanHandling: data?.nanHandling ?? "gap",
    showDataPoints: data?.showDataPoints ?? false,
    yAxes: [{
      ...makeDefaultYAxis(0),
      label: data?.yLabel ?? "",
      series: series.map((s, i) => {
        const d = makeDefaultSeries(i);
        return {
          id: s.id ?? d.id,
          variable: s.variable ?? d.variable,
          label: s.label ?? d.label,
          color: s.color ?? d.color,
          lineWidth: s.lineWidth ?? d.lineWidth,
          lineStyle: s.lineStyle ?? d.lineStyle,
          stackGroup: s.stackGroup ?? d.stackGroup,
          ...s.overlay ? { overlay: s.overlay } : {}
        };
      })
    }]
  };
}

// ../../../../../../../../repos/FlexDesk/src/charts/series_transforms.js
var isChoice = (spec) => spec?.type === "choice";
function choiceOptions(spec, subplot) {
  const options = typeof spec.options === "function" ? spec.options(subplot) : spec.options;
  return Array.isArray(options) ? options : [];
}
function firstChoice(spec, subplot) {
  const flat = flatChoices(choiceOptions(spec, subplot));
  return (flat.find((o) => !o.disabled) ?? flat[0])?.value;
}
function resolveParams(transform, state, subplot) {
  const saved = state?.params ?? {};
  const params = {};
  for (const [name, spec] of Object.entries(transform.params ?? {})) {
    params[name] = spec?.default;
    if (isChoice(spec) && spec.default === void 0 && saved[name] === void 0) {
      params[name] = firstChoice(spec, subplot);
    }
  }
  return { ...params, ...saved };
}
function enabledOutputs(transform, state) {
  return Object.keys(transform.outputs ?? {}).filter((name) => state?.outputs?.[name] === true);
}
function isEligible(trace) {
  const type = trace.type ?? "scatter";
  return (type === "scatter" || type === "scattergl") && Array.isArray(trace.y);
}
async function deriveSeriesTraces(traces, subplot, seriesTransforms, { onError, seriesOf, results, resolveSeries } = {}) {
  const derived = [];
  if (!seriesTransforms) return derived;
  const sources = traces.filter(isEligible).map((trace) => ({ trace, series: typeof seriesOf === "function" ? seriesOf(trace) ?? null : null }));
  for (const [transformId, transform] of Object.entries(seriesTransforms)) {
    const state = subplot?.transforms?.[transformId];
    const outputs = enabledOutputs(transform, state);
    if (!outputs.length || typeof transform?.run !== "function") continue;
    const params = resolveParams(transform, state, subplot);
    for (const { trace: source, series } of sources) {
      const context = { series, subplot, results: results ?? null, resolveSeries: resolveSeries ?? null };
      let result;
      try {
        result = await transform.run(source.y, params, context);
      } catch (error) {
        onError?.({ transformId, traceName: source.name, error });
        continue;
      }
      if (!result || typeof result !== "object") {
        onError?.({
          transformId,
          traceName: source.name,
          error: new Error(`transform "${transformId}" resolved no outputs`)
        });
        continue;
      }
      const color = source.line?.color || source.marker?.color;
      for (const name of outputs) {
        const y = result[name];
        if (!Array.isArray(y)) continue;
        const spec = transform.outputs[name];
        derived.push({
          ...buildTrace({
            chartType: "line",
            x: source.x,
            y,
            name: `${source.name}${spec.suffix ?? ` (${spec.label ?? name})`}`,
            color,
            lineWidth: spec.lineWidth ?? 2,
            lineStyle: spec.lineStyle ?? "solid",
            yAxisId: source.yaxis || "y"
          }),
          showlegend: true
        });
      }
    }
  }
  return derived;
}
function renderSeriesTransformControls(container, subplot, seriesTransforms, { onChange } = {}) {
  const entries = Object.entries(seriesTransforms ?? {});
  if (!entries.length) return { dispose() {
  } };
  const root = document.createElement("div");
  root.className = "twm-series-transforms";
  const stateOf = (transformId) => {
    subplot.transforms ??= {};
    subplot.transforms[transformId] ??= {};
    return subplot.transforms[transformId];
  };
  for (const [transformId, transform] of entries) {
    const group = document.createElement("fieldset");
    group.className = "twm-series-transforms__group";
    const legend = document.createElement("legend");
    legend.className = "twm-series-transforms__label";
    legend.textContent = transform.label ?? transformId;
    group.appendChild(legend);
    const paramInputs = [];
    const syncDisabled = () => {
      const on = enabledOutputs(transform, subplot.transforms?.[transformId]).length > 0;
      for (const input of paramInputs) input.disabled = !on;
    };
    for (const [name, spec] of Object.entries(transform.outputs ?? {})) {
      const row = document.createElement("label");
      row.className = "twm-series-transforms__row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = subplot.transforms?.[transformId]?.outputs?.[name] === true;
      box.addEventListener("change", () => {
        const state = stateOf(transformId);
        state.outputs = { ...state.outputs ?? {}, [name]: box.checked };
        syncDisabled();
        onChange?.();
      });
      const text = document.createElement("span");
      text.textContent = spec?.label ?? name;
      row.append(box, text);
      group.appendChild(row);
    }
    for (const [name, spec] of Object.entries(transform.params ?? {})) {
      const row = document.createElement("label");
      row.className = "twm-series-transforms__row";
      const text = document.createElement("span");
      text.textContent = spec?.label ?? name;
      const writeParam = (value) => {
        const state = stateOf(transformId);
        const params = { ...state.params ?? {} };
        if (value === void 0) delete params[name];
        else params[name] = value;
        state.params = params;
        onChange?.();
      };
      const saved = subplot.transforms?.[transformId]?.params?.[name];
      if (isChoice(spec)) {
        const current2 = saved ?? spec.default ?? firstChoice(spec, subplot);
        const choice = selectBox(choiceOptions(spec, subplot), current2, {
          label: spec?.label ?? name,
          valueAttr: "value",
          className: "twm-series-transforms__param twm-series-transforms__select"
        });
        choice.box.addEventListener("change", () => {
          const value = choice.valueOf();
          choice.setOptions(choiceOptions(spec, subplot), value);
          writeParam(value);
        });
        paramInputs.push(choice.box);
        row.append(text, choice.box);
        group.appendChild(row);
        continue;
      }
      const input = document.createElement("input");
      input.type = "number";
      input.className = "twm-series-transforms__param";
      for (const attr of ["min", "max", "step"]) {
        if (spec?.[attr] != null) input[attr] = String(spec[attr]);
      }
      const current = saved ?? spec?.default;
      input.value = current == null ? "" : String(current);
      input.addEventListener("change", () => {
        const value = parseFloat(input.value);
        writeParam(Number.isFinite(value) ? value : void 0);
      });
      paramInputs.push(input);
      row.append(text, input);
      group.appendChild(row);
    }
    syncDisabled();
    root.appendChild(group);
  }
  container.appendChild(root);
  return { dispose() {
    root.remove();
  } };
}

// ../../../../../../../../repos/FlexDesk/src/charts/plot_grid.js
var PLOT_GRID_THEME = Object.freeze({
  fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
  fontColor: "#cccccc",
  fontSize: 11,
  paperBackground: "transparent",
  plotBackground: "transparent",
  gridColor: "rgba(255,255,255,0.05)",
  lineColor: "rgba(255,255,255,0.08)",
  tickColor: "rgba(255,255,255,0.3)",
  zeroLineColor: "rgba(255,255,255,0.06)",
  hoverBackground: "#1e2228",
  hoverBorder: "#444444"
});
var OVERLAY_DASH = { dashed: "dash", dotted: "dot", solid: "solid" };
var CHAR_EM = 0.6;
var LEGEND_ENTRY_PX = 50;
var LEGEND_SIDE_SHARE = 1 / 3;
var LEGEND_MIN_CHARS = 12;
var AXIS_ALLOWANCE_PX = 24;
var LABEL_MIN_CHARS = 8;
var HOVER_VALUE = { x: "%{y}", "x unified": "%{y}", y: "%{x}", "y unified": "%{x}" };
var HOVER_3D = /* @__PURE__ */ new Set(["scatter3d", "mesh3d", "surface"]);
function legendCharBudget(width, layout) {
  if (!layout.showlegend || !(width > 0)) return Infinity;
  const room = layout.legend?.orientation === "h" ? width - (layout.margin?.l ?? 80) - (layout.margin?.r ?? 80) - AXIS_ALLOWANCE_PX : width * LEGEND_SIDE_SHARE;
  return Math.max(LEGEND_MIN_CHARS, Math.floor((room - LEGEND_ENTRY_PX) / (legendFontSize(layout) * CHAR_EM)));
}
function legendFontSize(layout) {
  return layout.legend?.font?.size ?? layout.font?.size ?? 12;
}
function annotationRoom(a, width, layout) {
  const ml = layout.margin?.l ?? 80;
  const mr = layout.margin?.r ?? 80;
  const plot = Math.max(0, width - ml - mr - AXIS_ALLOWANCE_PX);
  let f = null;
  if (a.xref === "paper") {
    f = a.x ?? 0.5;
  } else {
    const range = layout.xaxis?.range;
    if (typeof a.x === "number" && range && range[1] !== range[0]) f = (a.x - range[0]) / (range[1] - range[0]);
  }
  if (f === null || !Number.isFinite(f)) return plot;
  f = Math.min(1, Math.max(0, f));
  const left = f * plot + ml;
  const right = (1 - f) * plot + mr;
  if (a.xanchor === "left") return right;
  if (a.xanchor === "right") return left;
  return 2 * Math.min(left, right);
}
function fitAnnotations(annotations, width, layout) {
  return annotations.map((a) => {
    if (typeof a?.text !== "string" || a.showarrow !== false) return a;
    const size = a.font?.size ?? layout.font?.size ?? 12;
    const pad = 2 * ((a.borderpad ?? 1) + (a.borderwidth ?? 1));
    const maxChars = Math.max(
      LABEL_MIN_CHARS,
      Math.floor((annotationRoom(a, width, layout) - pad) / (size * CHAR_EM))
    );
    return longestChartLine([a.text]) <= maxChars ? a : { ...a, text: wrapChartLabel(a.text, maxChars) };
  });
}
function fitFigure(figure, width) {
  let layout = figure.layout;
  const legend = layout.legend;
  if (layout.showlegend && legend?.orientation === "v" && width > 0 && (width * LEGEND_SIDE_SHARE - LEGEND_ENTRY_PX) / (legendFontSize(layout) * CHAR_EM) < LEGEND_MIN_CHARS) {
    layout = { ...layout, legend: { ...legend, ...buildLegendLayout("top").legend, font: legend.font } };
  }
  const traces = fitLegendNames(figure.traces, legendCharBudget(width, layout), layout);
  const annotations = Array.isArray(layout.annotations) && width > 0 ? fitAnnotations(layout.annotations, width, layout) : null;
  if (annotations) layout = { ...layout, annotations };
  const key = [layout.legend?.orientation, ...traces.map((t) => t.name), ...(annotations ?? []).map((a) => a?.text)].join("\0");
  return { traces, layout, key };
}
function fitLegendNames(traces, maxChars, layout) {
  if (!Number.isFinite(maxChars)) return traces;
  const value = HOVER_VALUE[layout.hovermode] ?? "(%{x}, %{y})";
  return traces.map((trace) => {
    const name = trace.name;
    if (typeof name !== "string" || trace.showlegend === false || trace.type === "pie") return trace;
    if (longestChartLine([name]) <= maxChars) return trace;
    const fitted = { ...trace, name: wrapChartLabel(name, maxChars) };
    if (trace.hovertemplate === void 0 && trace.hoverinfo === void 0) {
      const shown = HOVER_3D.has(trace.type) ? "(%{x}, %{y}, %{z})" : value;
      fitted.hovertemplate = `${shown}<extra>${name}</extra>`;
    }
    return fitted;
  });
}
function resolveSeriesData(series, results) {
  const table = results?.series;
  const variable = series?.variable;
  if (!table || !variable) return null;
  let y = table[series._resultKey ?? variable];
  if (!y && series._resultKey) y = table[variable];
  if (!y) {
    const dot = variable.indexOf(".");
    if (dot >= 0) y = table[variable.slice(dot + 1)];
  }
  if (!y) return null;
  return series._resultTime ? { y, x: series._resultTime } : { y };
}
function emptyMessageFor(message, subplot, results, index) {
  return typeof message === "function" ? message(subplot, results, index) : message;
}
function renderPlotGrid(container, plotConfig, results, options = {}) {
  const opts = {
    resolveSeries: resolveSeriesData,
    overlays: null,
    seriesTransforms: null,
    onTransformError: null,
    derivedTraces: null,
    hiddenSeries: null,
    theme: null,
    alwaysShowLegend: false,
    layout: null,
    emptyMessage: "No data yet.",
    noSubplotMessage: "No subplot configured.",
    onError: null,
    ...options
  };
  let config = plotConfig;
  let data = results;
  let disposed = false;
  let cells = [];
  let cellsLayout = null;
  let tokens = [];
  let lastToken = 0;
  const deferred = /* @__PURE__ */ new Set();
  const grid = document.createElement("div");
  grid.className = "twm-plot-grid";
  container.appendChild(grid);
  const observer = createRafResizeObserver(() => resize2());
  observer.observe(grid);
  const plotted = /* @__PURE__ */ new Set();
  const drawn = /* @__PURE__ */ new Set();
  const painted = /* @__PURE__ */ new Map();
  const hasPlot2 = (cell) => plotted.has(cell);
  const purgeCell = (cell) => {
    drawn.delete(cell);
    painted.delete(cell);
    if (!plotted.delete(cell)) return;
    try {
      globalThis.Plotly?.purge(cell);
    } catch (_) {
    }
  };
  function buildCells() {
    for (const cell of cells) purgeCell(cell);
    grid.replaceChildren();
    const tmpl = PLOT_LAYOUTS[config?.layout] || PLOT_LAYOUTS["1x1"];
    grid.style.gridTemplateColumns = tmpl.grid.columns;
    grid.style.gridTemplateRows = tmpl.grid.rows;
    cells = tmpl.areas.map(({ gridArea }) => {
      const cell = document.createElement("div");
      cell.className = "twm-plot-grid__cell";
      cell.style.gridArea = gridArea;
      grid.appendChild(cell);
      return cell;
    });
    cellsLayout = config?.layout;
    tokens = cells.map(() => 0);
    deferred.clear();
  }
  function showEmpty(cell, index) {
    showMessage(cell, emptyMessageFor(opts.emptyMessage, config?.subplots?.[index] ?? null, data, index));
  }
  function showMessage(cell, text) {
    purgeCell(cell);
    const msg = document.createElement("div");
    msg.className = "twm-plot-no-data";
    msg.textContent = text;
    cell.replaceChildren(msg);
  }
  const theme = () => ({ ...PLOT_GRID_THEME, ...opts.theme ?? {} });
  const isHidden = (name) => {
    const h = opts.hiddenSeries;
    if (!h) return false;
    return typeof h.has === "function" ? h.has(name) : h.includes(name);
  };
  const axisColours = (t) => ({
    gridcolor: t.gridColor,
    linecolor: t.lineColor,
    tickcolor: t.tickColor,
    zerolinecolor: t.zeroLineColor
  });
  async function buildFigure(sp, index) {
    if (!data) return null;
    const t = theme();
    const time = data.time ?? [];
    const traces = [];
    const layoutAxes = {};
    const yRefByAxisId = {};
    let ownCount = 0;
    let hiddenCount = 0;
    let overlayExtent = null;
    const seriesByTrace = /* @__PURE__ */ new Map();
    const useX = sp.xAxis && sp.xAxis.useTime === false && sp.xAxis.variable;
    const xData = useX ? opts.resolveSeries({ variable: sp.xAxis.variable }, data, sp)?.y ?? time : time;
    const yAxes = sp.yAxes ?? [];
    yAxes.forEach((axis, a) => {
      const n = a + 1;
      const yAxisKey = n === 1 ? "yaxis" : `yaxis${n}`;
      const yRef = n === 1 ? "y" : `y${n}`;
      if (axis.id) yRefByAxisId[axis.id] = yRef;
      layoutAxes[yAxisKey] = {
        ...buildYAxisLayout({
          axisId: yAxisKey,
          title: axis.label || "",
          position: axis.position || "left",
          scaleType: axis.scale || "linear",
          min: axis.min ?? null,
          max: axis.max ?? null,
          step: axis.step ?? null,
          showGrid: yAxes.length === 1,
          axisPosition: n > 1 ? axis.position === "right" ? 1 : 0 : null
        }),
        ...axisColours(t)
      };
      for (const s of axis.series ?? []) {
        if (!s.variable) continue;
        const label = s.label || s.variable;
        ownCount++;
        if (isHidden(label)) {
          hiddenCount++;
          continue;
        }
        const resolved = opts.resolveSeries(s, data, sp);
        if (!resolved?.y) continue;
        const x = resolved.x ?? xData;
        const y = Array.isArray(resolved.y) ? applyNanHandling(resolved.y, sp.nanHandling ?? "gap", x) : resolved.y;
        const trace = buildTrace({
          chartType: sp.chartType || "line",
          x,
          y,
          name: label,
          color: s.color,
          lineWidth: s.lineWidth ?? 2,
          lineStyle: s.lineStyle ?? "solid",
          interpolation: sp.interpolation ?? "linear",
          yAxisId: yRef,
          showMarkers: sp.showDataPoints ?? false,
          stackGroup: s.stackGroup ?? null
        });
        traces.push(trace);
        seriesByTrace.set(trace, s);
        const overlay = s.overlay ? opts.overlays?.[s.id] : null;
        if (!overlay?.years?.length) continue;
        const ov = s.overlay;
        const ovLabel = ov.label || `${label} (actual)`;
        if (isHidden(ovLabel)) continue;
        const ovTrace = {
          type: "scatter",
          mode: ov.mode || "markers+lines",
          x: overlay.years,
          y: overlay.values,
          name: ovLabel,
          yaxis: yRef === "y" ? void 0 : yRef,
          line: {
            color: ov.color || s.color,
            width: ov.lineWidth ?? 2,
            dash: OVERLAY_DASH[ov.lineStyle] || "dash"
          },
          marker: { color: ov.color || s.color, size: 4, symbol: "circle" },
          showlegend: true
        };
        if ((sp.chartType || "line") === "area-stacked") {
          ovTrace.stackgroup = `overlay-${yRef}`;
          ovTrace.groupnorm = "fraction";
          ovTrace.fill = "none";
          ovTrace.mode = "lines";
        }
        traces.push(ovTrace);
        for (const yr of overlay.years) {
          if (typeof yr !== "number" || !Number.isFinite(yr)) continue;
          overlayExtent = overlayExtent ? [Math.min(overlayExtent[0], yr), Math.max(overlayExtent[1], yr)] : [yr, yr];
        }
      }
    });
    traces.push(...await deriveSeriesTraces(traces, sp, opts.seriesTransforms, {
      onError: opts.onTransformError ?? void 0,
      seriesOf: (trace) => seriesByTrace.get(trace) ?? null,
      results: data,
      resolveSeries: opts.resolveSeries
    }));
    if (opts.derivedTraces) {
      const extra = await opts.derivedTraces(traces, sp, { results: data, index });
      if (Array.isArray(extra)) traces.push(...extra);
    }
    if (traces.length === 0 && !(ownCount > 0 && hiddenCount === ownCount)) return null;
    const legendPos = opts.alwaysShowLegend && (sp.legendPosition ?? "hidden") === "hidden" ? "top" : sp.legendPosition ?? "hidden";
    let xRange = !useX && time.length >= 2 ? [time[0], time[time.length - 1]] : void 0;
    if (xRange && overlayExtent) {
      xRange = [Math.min(xRange[0], overlayExtent[0]), Math.max(xRange[1], overlayExtent[1])];
    }
    const { shapes, annotations } = buildOverlayShapes({
      referenceLines: (sp.referenceLines ?? []).map((line) => typeof line.value === "string" ? { ...line, value: opts.resolveConstant?.(line.value) } : line),
      shadedBands: sp.shadedBands,
      yRefByAxisId
    });
    const font = { family: t.fontFamily, color: t.fontColor };
    const layout = {
      ...layoutAxes,
      ...shapes.length ? { shapes } : {},
      ...annotations.length ? { annotations } : {},
      xaxis: {
        ...useX ? { title: { text: sp.xAxis.label || sp.xAxis.variable, font: { size: t.fontSize } } } : {},
        ...axisColours(t),
        automargin: true,
        ...xRange ? { range: xRange } : {}
      },
      ...buildLegendLayout(legendPos),
      paper_bgcolor: t.paperBackground,
      plot_bgcolor: t.plotBackground,
      font: { ...font, size: t.fontSize },
      margin: { t: 10, r: 20, b: 40, l: 50 },
      hoverlabel: { bgcolor: t.hoverBackground, bordercolor: t.hoverBorder, font },
      ...opts.layout ?? {}
    };
    return { traces, layout };
  }
  const hasSize = (cell) => cell.isConnected && cell.offsetWidth > 0 && cell.offsetHeight > 0;
  async function drawCell(index) {
    const cell = cells[index];
    const token = ++lastToken;
    tokens[index] = token;
    const current = () => !disposed && cells[index] === cell && tokens[index] === token;
    const sp = config?.subplots?.[index];
    if (!sp) {
      showMessage(cell, opts.noSubplotMessage);
      deferred.delete(index);
      return false;
    }
    const figure = await buildFigure(sp, index);
    if (!current()) return false;
    if (!figure) {
      showEmpty(cell, index);
      deferred.delete(index);
      return false;
    }
    if (!hasSize(cell)) {
      deferred.add(index);
      return false;
    }
    deferred.delete(index);
    return paint(index, figure, token);
  }
  async function paint(index, figure, token) {
    const cell = cells[index];
    const current = () => !disposed && cells[index] === cell && tokens[index] === token;
    const Plotly2 = await ensurePlotly();
    if (!current()) return false;
    if (!hasPlot2(cell)) cell.replaceChildren();
    plotted.add(cell);
    const fitted = fitFigure(figure, cell.offsetWidth);
    painted.set(cell, { figure, key: fitted.key, token });
    try {
      await Plotly2.react(cell, fitted.traces, fitted.layout, { responsive: true, displayModeBar: false });
      if (plotted.has(cell)) drawn.add(cell);
      return true;
    } catch (_) {
      drawn.delete(cell);
      return false;
    }
  }
  function refit(index) {
    const shown = painted.get(cells[index]);
    if (!shown || shown.token !== tokens[index]) return;
    const token = ++lastToken;
    tokens[index] = token;
    paint(index, shown.figure, token).catch(() => {
    });
  }
  function drawCellOrFail(index) {
    const cell = cells[index];
    const pending = drawCell(index);
    const token = tokens[index];
    return pending.catch((error) => {
      if (disposed) return false;
      if (cells[index] === cell && tokens[index] === token) {
        deferred.delete(index);
        showEmpty(cell, index);
      }
      opts.onError?.({ index, error });
      return false;
    });
  }
  async function drawAll() {
    if (disposed) return false;
    if (cellsLayout !== config?.layout || !cells.length) buildCells();
    const results2 = await Promise.all(cells.map((_, i) => drawCellOrFail(i)));
    return results2.some(Boolean);
  }
  function update(patch = {}) {
    if (disposed) return Promise.resolve(false);
    if ("plotConfig" in patch) config = patch.plotConfig;
    if ("results" in patch) data = patch.results;
    if ("overlays" in patch) opts.overlays = patch.overlays;
    if ("hiddenSeries" in patch) opts.hiddenSeries = patch.hiddenSeries;
    return drawAll();
  }
  function resize2() {
    if (disposed) return;
    for (const index of [...deferred]) {
      if (!hasSize(cells[index])) continue;
      drawCellOrFail(index);
    }
    const Plotly2 = globalThis.Plotly;
    cells.forEach((cell, index) => {
      if (!hasPlot2(cell) || !hasSize(cell)) return;
      const shown = painted.get(cell);
      if (shown && fitFigure(shown.figure, cell.offsetWidth).key !== shown.key) {
        refit(index);
      } else if (Plotly2?.Plots?.resize) {
        Promise.resolve().then(() => Plotly2.Plots.resize(cell)).catch(() => {
        });
      }
    });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    for (const cell of cells) purgeCell(cell);
    cells = [];
    deferred.clear();
    grid.remove();
  }
  drawAll();
  return {
    update,
    resize: resize2,
    dispose,
    /** The cells, one per grid slot, in layout order. */
    get charts() {
      return [...cells];
    },
    /**
     * The cells that show a figure now, in layout order — however it got
     * there: an update, or a deferred draw on a resize.
     */
    get plotted() {
      return cells.filter((cell) => drawn.has(cell));
    }
  };
}

// ../../../../../../../../repos/FlexDesk/src/charts/plot_popout_window.js
var PlotPopoutWindow = class {
  /**
   * @param {Object} options
   * @param {string} options.id - Unique window identifier
   * @param {string} options.title - Window title
   * @param {Object} options.plotConfig - PlotCell format: { layout, subplots }
   * @param {Function} options.getResults - Returns { time: number[], series: { [key]: number[] } }
   * @param {Object} options.services - { eventBus, logger }
   * @param {Object} [options.host] - A Host (ui/js/host/host.js). Its `dialogs`
   *        capability backs Export PNG/CSV; absent => Blob download fallback.
   * @param {Function} [options.onClose] - Called when window closes
   * @param {Object} [options.actuals] - ETL overlay data { seriesId: { years, values } }
   * @param {Function} [options.configRenderer] - `(container) => { dispose() } | void` —
   *        renders the Config tab. What it returns is disposed (`dispose()`) when the
   *        window closes, so an editor drawn there (renderPlotConfigEditor) goes with it.
   * @param {Object} [options.seriesTransforms] - `{ [id]: transform }` (series_transforms.js);
   *        absent => no derived series are drawn. Each runs as
   *        `run(y, params, { series, subplot, results, resolveSeries })` (renderPlotGrid).
   * @param {string} [options.refreshEvent='data:changed'] - Bus event after which the
   *        window re-reads `getResults()` and redraws.
   * @param {{delta?: string|null, complete?: string|null}} [options.streamEvents] - Bus
   *        events a live data source emits while it runs (`delta`) and when it ends
   *        (`complete`); the window redraws on each while live update is on.
   *        There are no default names: without `streamEvents` (or with a name
   *        left out or given as null) nothing is listened for, and the window
   *        updates through `refreshEvent` and explicit calls only.
   * @param {Function} [options.resolveSeries] - `(series, results, subplot) => { y, x? } | null`
   *        (plot_grid.js); used by the chart and the data table. Default resolveSeriesData.
   * @param {string|Function} [options.emptyMessage='No data yet.'] - What a chart
   *        cell with nothing to draw says: a string, or `(subplot, results, index) =>
   *        string`, called on every redraw that leaves the cell empty (renderPlotGrid).
   * @param {string} [options.tableEmptyMessage='No data yet.'] - What the Data tab
   *        says with no rows.
   */
  constructor({
    id,
    title,
    plotConfig,
    getResults,
    services,
    host,
    onClose,
    actuals,
    configRenderer,
    seriesTransforms,
    resolveSeries = resolveSeriesData,
    // The window used to listen for 'simulation:run:completed' and tell
    // the user to "run simulation first". A chart window does not know
    // that its data comes from a simulation; the app that opens it does.
    refreshEvent = "data:changed",
    streamEvents = {},
    emptyMessage = "No data yet.",
    tableEmptyMessage = "No data yet."
  }) {
    this._id = id;
    this._title = title || "Plot";
    this._plotConfig = migrateData(plotConfig);
    this._getResults = getResults;
    this._services = services;
    this._host = host || null;
    this._onClose = onClose ?? (() => {
    });
    this._actuals = actuals ?? null;
    this._configRenderer = configRenderer ?? null;
    this._seriesTransforms = seriesTransforms ?? null;
    this._resolveSeries = resolveSeries;
    this.refreshEvent = refreshEvent;
    this.streamEvents = Object.freeze({
      delta: streamEvents?.delta ?? null,
      complete: streamEvents?.complete ?? null
    });
    this.emptyMessage = emptyMessage;
    this.tableEmptyMessage = tableEmptyMessage;
    this._window = null;
    this._contentEl = null;
    this._grid = null;
    this._gridEl = null;
    this._activeTab = "plot";
    this._eventDisposers = [];
    this._lastResults = null;
    this._dataTable = null;
    this._dataTableContainer = null;
    this._tableHeaders = [];
    this._tableRows = [];
    this._plotTab = null;
    this._dataTab = null;
    this._configTab = null;
    this._plotContent = null;
    this._dataContent = null;
    this._configContent = null;
    this._configHandle = null;
    this._toolbarActions = null;
    this._zoomBtn = null;
    this._panBtn = null;
    this._hiddenSeries = /* @__PURE__ */ new Set();
    this._allSeriesInfo = [];
    this._allSeriesLabels = [];
    this._seriesToggleBtn = null;
    this._seriesTogglePanel = null;
    this._seriesTogglePanelVisible = false;
    this._lastTogglePanelSignature = null;
    this._outsideClickHandler = null;
    this._renderPending = false;
    this._configChanged = false;
    this._liveUpdate = true;
    this._liveBtn = null;
  }
  get isVisible() {
    return this._window?.isVisible ?? false;
  }
  async show() {
    if (this._window?.isVisible) {
      this._window.bringToFront();
      return;
    }
    await ensurePlotly();
    this.#createWindow();
    this.#subscribeEvents();
    await this.#render();
  }
  bringToFront() {
    this._window?.bringToFront?.();
  }
  close() {
    this._window?.close?.();
  }
  /** Update plot config and re-render. */
  updateConfig(plotConfig) {
    this._plotConfig = migrateData(plotConfig);
    this._configChanged = true;
    this.#scheduleRender();
  }
  /** Update actuals overlay data and re-render. */
  setActuals(actuals) {
    this._actuals = actuals;
    this.#scheduleRender();
  }
  // ── Window creation ─────────────────────────────────────────────────
  #createWindow() {
    this._contentEl = this.#buildContent();
    this._window = new ManagedWindow({
      id: `plot-window-${this._id}`,
      title: this._title,
      icon: "monitoring",
      content: this._contentEl,
      minWidth: 500,
      minHeight: 400,
      defaultWidth: 800,
      defaultHeight: 600,
      canMinimize: true,
      canMaximize: true,
      canResize: true,
      canDrag: true,
      onClose: () => {
        this.#dispose();
        this._onClose();
      }
    });
    this._window.show();
  }
  #buildContent() {
    const container = document.createElement("div");
    container.className = "twm-plot-window-container";
    const tabHeader = document.createElement("div");
    tabHeader.className = "twm-code-tabs-header";
    const tabs = document.createElement("div");
    tabs.className = "tabs twm-code-tabs";
    this._plotTab = document.createElement("button");
    this._plotTab.className = "twm-code-tab active";
    this._plotTab.type = "button";
    this._plotTab.textContent = "Plot";
    this._plotTab.addEventListener("click", () => this.#switchTab("plot"));
    this._dataTab = document.createElement("button");
    this._dataTab.className = "twm-code-tab";
    this._dataTab.type = "button";
    this._dataTab.textContent = "Data";
    this._dataTab.addEventListener("click", () => this.#switchTab("data"));
    tabs.appendChild(this._plotTab);
    tabs.appendChild(this._dataTab);
    if (this._configRenderer) {
      this._configTab = document.createElement("button");
      this._configTab.className = "twm-code-tab";
      this._configTab.type = "button";
      this._configTab.textContent = "Config";
      this._configTab.addEventListener("click", () => this.#switchTab("config"));
      tabs.appendChild(this._configTab);
    }
    this._toolbarActions = document.createElement("div");
    this._toolbarActions.className = "twm-plot-window-toolbar";
    const dragGroup = this.#toolbarGroup();
    this._zoomBtn = this.#toolbarBtn("search", "Zoom", () => this.#setDragMode("zoom"));
    this._zoomBtn.classList.add("twm-is-active");
    this._panBtn = this.#toolbarBtn("pan_tool", "Pan", () => this.#setDragMode("pan"));
    dragGroup.appendChild(this._zoomBtn);
    dragGroup.appendChild(this._panBtn);
    this._toolbarActions.appendChild(dragGroup);
    const zoomGroup = this.#toolbarGroup();
    zoomGroup.appendChild(this.#toolbarBtn("zoom_in", "Zoom in", () => this.#zoom(0.5)));
    zoomGroup.appendChild(this.#toolbarBtn("zoom_out", "Zoom out", () => this.#zoom(2)));
    zoomGroup.appendChild(this.#toolbarBtn("zoom_out_map", "Autoscale", () => this.#autoscale()));
    zoomGroup.appendChild(this.#toolbarBtn("home", "Reset axes", () => this.#autoscale()));
    this._toolbarActions.appendChild(zoomGroup);
    const spacer = document.createElement("div");
    spacer.style.flex = "1";
    this._toolbarActions.appendChild(spacer);
    const actionsGroup = this.#toolbarGroup();
    this._liveBtn = this.#toolbarBtn("stream", "Live update \u2014 click to lock", () => this.#toggleLiveUpdate());
    this._liveBtn.classList.add("twm-is-active");
    actionsGroup.appendChild(this._liveBtn);
    const toggleSeriesBtn = this.#toolbarBtn("visibility", "Toggle series visibility", () => this.#toggleSeriesPanel());
    this._seriesToggleBtn = toggleSeriesBtn;
    actionsGroup.appendChild(toggleSeriesBtn);
    actionsGroup.appendChild(this.#toolbarBtn("image", "Download plot as PNG", () => this.#downloadPNG()));
    actionsGroup.appendChild(this.#toolbarBtn("download", "Download data as CSV", () => this.#downloadCSV()));
    this._toolbarActions.appendChild(actionsGroup);
    tabHeader.appendChild(tabs);
    tabHeader.appendChild(this._toolbarActions);
    const content = document.createElement("div");
    content.className = "twm-plot-window-content";
    this._plotContent = document.createElement("div");
    this._plotContent.className = "twm-plot-tab-content active";
    this._plotContent.setAttribute("data-tab", "plot");
    this._plotContent.style.cssText = "display:flex; flex-direction:column;";
    this._gridEl = document.createElement("div");
    this._gridEl.className = "twm-plot-window-chart";
    this._plotContent.appendChild(this._gridEl);
    this._grid = renderPlotGrid(this._gridEl, this._plotConfig, null, {
      resolveSeries: this._resolveSeries,
      overlays: this._actuals,
      hiddenSeries: this._hiddenSeries,
      seriesTransforms: this._seriesTransforms,
      onTransformError: ({ transformId, traceName, error }) => this._services?.logger?.warn?.(
        `[PlotPopoutWindow] transform "${transformId}" failed on "${traceName}"`,
        error
      ),
      // Popout windows have space — always show the legend.
      alwaysShowLegend: true,
      layout: { autosize: true, hovermode: "x unified" },
      emptyMessage: this.emptyMessage,
      onError: ({ index, error }) => this._services?.logger?.warn?.(
        `[PlotPopoutWindow] subplot ${index + 1} failed to draw`,
        error
      )
    });
    this._dataContent = document.createElement("div");
    this._dataContent.className = "twm-plot-tab-content";
    this._dataContent.setAttribute("data-tab", "data");
    this._dataContent.style.cssText = "display:none; flex-direction:column;";
    this._dataTableContainer = document.createElement("div");
    this._dataTableContainer.style.cssText = "flex:1; min-height:0; display:flex; flex-direction:column;";
    this._dataContent.appendChild(this._dataTableContainer);
    content.appendChild(this._plotContent);
    content.appendChild(this._dataContent);
    if (this._configRenderer) {
      this._configContent = document.createElement("div");
      this._configContent.className = "twm-plot-tab-content";
      this._configContent.setAttribute("data-tab", "config");
      this._configContent.style.cssText = "display:none; flex-direction:column; overflow:auto; padding:8px 12px;";
      this._configHandle = this._configRenderer(this._configContent) ?? null;
      content.appendChild(this._configContent);
    }
    this._seriesTogglePanel = document.createElement("div");
    this._seriesTogglePanel.className = "twm-plot-series-toggle-panel";
    this._seriesTogglePanel.style.display = "none";
    container.appendChild(tabHeader);
    container.appendChild(content);
    container.appendChild(this._seriesTogglePanel);
    return container;
  }
  // ── Toolbar helpers ─────────────────────────────────────────────────
  #toolbarGroup() {
    const g = document.createElement("div");
    g.className = "twm-plot-window-toolbar__group";
    return g;
  }
  #toolbarBtn(icon, tooltip, onClick) {
    const btn = document.createElement("button");
    btn.className = "twm-btn-icon twm-has-tooltip";
    btn.type = "button";
    btn.setAttribute("data-tooltip", tooltip);
    btn.innerHTML = `<span class="material-symbols-outlined">${icon}</span>`;
    if (onClick) btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }
  // ── Plotly toolbar actions ───────────────────────────────────────────
  get #charts() {
    return this._grid?.charts ?? [];
  }
  /** The subplots that show a figure — the grid knows, however it drew them. */
  get #plottedCharts() {
    return this._grid?.plotted ?? [];
  }
  #setDragMode(mode) {
    if (!this.#plottedCharts.length) return;
    for (const div of this.#charts) {
      if (div._fullLayout) {
        window.Plotly.relayout(div, { dragmode: mode }).catch(() => {
        });
      }
    }
    this._zoomBtn?.classList.toggle("twm-is-active", mode === "zoom");
    this._panBtn?.classList.toggle("twm-is-active", mode === "pan");
  }
  #zoom(factor) {
    for (const div of this.#charts) {
      if (!div._fullLayout) continue;
      const xa = div._fullLayout.xaxis;
      const ya = div._fullLayout.yaxis;
      if (!xa || !ya) continue;
      const xr = xa.range;
      const yr = ya.range;
      const xMid = (xr[0] + xr[1]) / 2;
      const yMid = (yr[0] + yr[1]) / 2;
      const xHalf = (xr[1] - xr[0]) / 2 * factor;
      const yHalf = (yr[1] - yr[0]) / 2 * factor;
      window.Plotly.relayout(div, {
        "xaxis.range": [xMid - xHalf, xMid + xHalf],
        "yaxis.range": [yMid - yHalf, yMid + yHalf]
      }).catch(() => {
      });
    }
  }
  #autoscale() {
    for (const div of this.#charts) {
      if (!div._fullLayout) continue;
      window.Plotly.relayout(div, {
        "xaxis.autorange": true,
        "yaxis.autorange": true
      }).catch(() => {
      });
    }
  }
  #switchTab(tabName) {
    this._activeTab = tabName;
    this._plotTab.classList.toggle("active", tabName === "plot");
    this._dataTab.classList.toggle("active", tabName === "data");
    this._configTab?.classList.toggle("active", tabName === "config");
    if (this._toolbarActions) {
      this._toolbarActions.style.display = tabName === "plot" ? "" : "none";
    }
    this._plotContent.style.display = tabName === "plot" ? "flex" : "none";
    this._dataContent.style.display = tabName === "data" ? "flex" : "none";
    if (this._configContent) {
      this._configContent.style.display = tabName === "config" ? "flex" : "none";
    }
    if (tabName === "plot") this._grid?.resize();
    if (tabName === "data") {
      this.#renderDataTable();
    }
  }
  // ── Series visibility toggle ────────────────────────────────────────
  #toggleSeriesPanel() {
    if (this._seriesTogglePanelVisible) {
      this.#hideSeriesPanel();
    } else {
      this.#showSeriesPanel();
    }
  }
  #showSeriesPanel() {
    if (!this._seriesTogglePanel || !this._seriesToggleBtn) return;
    const btnRect = this._seriesToggleBtn.getBoundingClientRect();
    const containerRect = this._contentEl.getBoundingClientRect();
    this._seriesTogglePanel.style.top = `${btnRect.bottom - containerRect.top + 4}px`;
    this._seriesTogglePanel.style.right = `${containerRect.right - btnRect.right}px`;
    this._seriesTogglePanel.style.display = "";
    this._seriesTogglePanelVisible = true;
    this._seriesToggleBtn.classList.add("twm-is-active");
    this.#rebuildSeriesToggleList();
    this._outsideClickHandler = (e) => {
      if (!this._seriesTogglePanel.contains(e.target) && !this._seriesToggleBtn.contains(e.target)) {
        this.#hideSeriesPanel();
      }
    };
    requestAnimationFrame(() => {
      document.addEventListener("pointerdown", this._outsideClickHandler, true);
    });
  }
  #hideSeriesPanel() {
    if (this._seriesTogglePanel) {
      this._seriesTogglePanel.style.display = "none";
    }
    this._seriesTogglePanelVisible = false;
    this._lastTogglePanelSignature = null;
    this._seriesToggleBtn?.classList.remove("twm-is-active");
    if (this._outsideClickHandler) {
      document.removeEventListener("pointerdown", this._outsideClickHandler, true);
      this._outsideClickHandler = null;
    }
  }
  #rebuildSeriesToggleList() {
    const panel = this._seriesTogglePanel;
    if (!panel) return;
    panel.innerHTML = "";
    const header = document.createElement("div");
    header.className = "twm-plot-series-toggle-panel__header";
    const title = document.createElement("span");
    title.className = "twm-plot-series-toggle-panel__title";
    title.textContent = "Series";
    header.appendChild(title);
    const headerActions = document.createElement("div");
    headerActions.className = "twm-plot-series-toggle-panel__header-actions";
    const showAllBtn = document.createElement("button");
    showAllBtn.className = "twm-plot-series-toggle-panel__action";
    showAllBtn.type = "button";
    showAllBtn.textContent = "All";
    showAllBtn.addEventListener("click", () => {
      this._hiddenSeries.clear();
      this.#rebuildSeriesToggleList();
      this.#scheduleRender();
    });
    const hideAllBtn = document.createElement("button");
    hideAllBtn.className = "twm-plot-series-toggle-panel__action";
    hideAllBtn.type = "button";
    hideAllBtn.textContent = "None";
    hideAllBtn.addEventListener("click", () => {
      for (const label of this._allSeriesLabels) {
        this._hiddenSeries.add(label);
      }
      this.#rebuildSeriesToggleList();
      this.#scheduleRender();
    });
    headerActions.appendChild(showAllBtn);
    headerActions.appendChild(hideAllBtn);
    header.appendChild(headerActions);
    panel.appendChild(header);
    const modelSeries = this._allSeriesInfo.filter((s) => !s.isOverlay);
    const overlaySeries = this._allSeriesInfo.filter((s) => s.isOverlay);
    const buildItem = ({ label, color, lineStyle }) => {
      const item = document.createElement("label");
      item.className = "twm-plot-series-toggle-panel__item";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !this._hiddenSeries.has(label);
      cb.addEventListener("change", () => {
        if (cb.checked) this._hiddenSeries.delete(label);
        else this._hiddenSeries.add(label);
        this.#scheduleRender();
      });
      const dashMap = { solid: "", dashed: "4,2", dotted: "1,2" };
      const indicator = document.createElement("div");
      indicator.className = "twm-plot-series-toggle-panel__line-indicator";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 28 14");
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", "3");
      line.setAttribute("y1", "7");
      line.setAttribute("x2", "25");
      line.setAttribute("y2", "7");
      line.setAttribute("stroke", color || "#888");
      line.setAttribute("stroke-width", "2");
      line.setAttribute("stroke-linecap", "round");
      const dash = dashMap[lineStyle] || "";
      if (dash) line.setAttribute("stroke-dasharray", dash);
      svg.appendChild(line);
      indicator.appendChild(svg);
      const text = document.createElement("span");
      text.className = "twm-plot-series-toggle-panel__label";
      text.textContent = label;
      text.title = label;
      item.appendChild(cb);
      item.appendChild(indicator);
      item.appendChild(text);
      return item;
    };
    const list = document.createElement("div");
    list.className = "twm-plot-series-toggle-panel__list";
    const subplotGroups = /* @__PURE__ */ new Map();
    for (const info of modelSeries) {
      if (!subplotGroups.has(info.subplotIndex)) {
        subplotGroups.set(info.subplotIndex, []);
      }
      subplotGroups.get(info.subplotIndex).push(info);
    }
    const multipleSubplots = subplotGroups.size > 1;
    for (const [spIdx, seriesList] of subplotGroups) {
      if (multipleSubplots) {
        const spName = seriesList[0]?.subplotName || `Subplot ${spIdx + 1}`;
        const spHeader = document.createElement("div");
        spHeader.className = "twm-plot-series-toggle-panel__axis-label";
        spHeader.textContent = spName;
        list.appendChild(spHeader);
      }
      for (const info of seriesList) {
        list.appendChild(buildItem(info));
      }
    }
    panel.appendChild(list);
    if (overlaySeries.length > 0) {
      const ovList = document.createElement("div");
      ovList.className = "twm-plot-series-toggle-panel__list";
      const ovHeader = document.createElement("div");
      ovHeader.className = "twm-plot-series-toggle-panel__axis-label";
      ovHeader.textContent = "Overlays";
      ovList.appendChild(ovHeader);
      for (const info of overlaySeries) {
        ovList.appendChild(buildItem(info));
      }
      panel.appendChild(ovList);
    }
  }
  // ── Event subscriptions ─────────────────────────────────────────────
  #subscribeEvents() {
    const { eventBus } = this._services;
    if (!eventBus) return;
    const { delta, complete } = this.streamEvents;
    for (const name of /* @__PURE__ */ new Set([delta, complete])) {
      if (!name) continue;
      this._eventDisposers.push(
        eventBus.on(name, () => {
          if (this._liveUpdate) this.#scheduleRender();
        })
      );
    }
    this._eventDisposers.push(
      eventBus.on(this.refreshEvent, () => {
        if (this._liveUpdate) this.#scheduleRender();
      })
    );
  }
  #toggleLiveUpdate() {
    this._liveUpdate = !this._liveUpdate;
    if (this._liveBtn) {
      this._liveBtn.classList.toggle("twm-is-active", this._liveUpdate);
      const icon = this._liveBtn.querySelector(".material-symbols-outlined");
      if (icon) icon.textContent = this._liveUpdate ? "stream" : "lock";
      this._liveBtn.title = this._liveUpdate ? "Live update \u2014 click to lock" : "Locked \u2014 click for live update";
    }
    if (this._liveUpdate) this.#scheduleRender();
  }
  #scheduleRender() {
    if (this._renderPending) return;
    this._renderPending = true;
    requestAnimationFrame(() => {
      this._renderPending = false;
      this.#render();
    });
  }
  // ── Rendering ───────────────────────────────────────────────────────
  async #render() {
    if (!this._window?.isVisible) return;
    const results = this._getResults?.();
    const configChanged = this._configChanged;
    this._configChanged = false;
    if (!results) {
      if (configChanged) {
        await this._grid.update({
          plotConfig: this._plotConfig,
          results: null,
          overlays: this._actuals,
          hiddenSeries: this._hiddenSeries
        });
      }
      return;
    }
    this._lastResults = results;
    this.#collectSeriesInfo();
    await this._grid.update({
      plotConfig: this._plotConfig,
      results,
      overlays: this._actuals,
      hiddenSeries: this._hiddenSeries
    });
    if (!this._window) return;
    this.#updateTableData(results);
    if (this._activeTab === "data") {
      this.#renderDataTable();
    }
  }
  #collectSeriesInfo() {
    this._allSeriesInfo = [];
    this._allSeriesLabels = [];
    const subplots = this._plotConfig.subplots ?? [];
    for (let spIdx = 0; spIdx < subplots.length; spIdx++) {
      const sp = subplots[spIdx];
      for (const axis of sp.yAxes ?? []) {
        for (const s of axis.series ?? []) {
          const label = s.label || s.variable || "Series";
          this._allSeriesInfo.push({
            label,
            color: s.color || getSeriesColor(this._allSeriesInfo.length),
            lineStyle: s.lineStyle || "solid",
            subplotIndex: spIdx,
            subplotName: sp.displayName || `Subplot ${spIdx + 1}`
          });
          this._allSeriesLabels.push(label);
          if (s.overlay) {
            const ovLabel = s.overlay.label || `${label} (actual)`;
            this._allSeriesInfo.push({
              label: ovLabel,
              color: s.overlay.color || s.color || getSeriesColor(this._allSeriesInfo.length),
              lineStyle: s.overlay.lineStyle || "dashed",
              subplotIndex: spIdx,
              subplotName: sp.displayName || `Subplot ${spIdx + 1}`,
              isOverlay: true
            });
            this._allSeriesLabels.push(ovLabel);
          }
        }
      }
    }
    for (const label of this._hiddenSeries) {
      if (!this._allSeriesLabels.includes(label)) {
        this._hiddenSeries.delete(label);
      }
    }
    if (this._seriesTogglePanelVisible) {
      const newSig = this._allSeriesInfo.map((s) => `${s.subplotIndex}|${s.label}|${s.lineStyle}`).join("\0");
      if (newSig !== this._lastTogglePanelSignature) {
        this._lastTogglePanelSignature = newSig;
        this.#rebuildSeriesToggleList();
      }
    }
    if (this._seriesToggleBtn) {
      const icon = this._seriesToggleBtn.querySelector(".material-symbols-outlined");
      if (icon) {
        icon.textContent = this._hiddenSeries.size > 0 ? "visibility_off" : "visibility";
      }
    }
  }
  // ── Data table ──────────────────────────────────────────────────────
  #updateTableData(results) {
    if (!results) {
      this._tableHeaders = [];
      this._tableRows = [];
      return;
    }
    const headers = ["Time"];
    const seriesColumns = [];
    const { time } = results;
    const subplots = this._plotConfig.subplots ?? [];
    for (const sp of subplots) {
      for (const axis of sp.yAxes ?? []) {
        for (const s of axis.series ?? []) {
          if (!s.variable) continue;
          const label = s.label || s.variable;
          const rawY = this._resolveSeries(s, results, sp)?.y;
          if (!rawY) continue;
          headers.push(label);
          seriesColumns.push(rawY);
        }
      }
    }
    const rows = [];
    for (let i = 0; i < time.length; i++) {
      const row = [time[i]];
      for (const col of seriesColumns) {
        row.push(Array.isArray(col) ? col[i] : null);
      }
      rows.push(row);
    }
    this._tableHeaders = headers;
    this._tableRows = rows;
  }
  #renderDataTable() {
    if (!this._dataTableContainer) return;
    if (!this._dataTable) {
      this._dataTable = new DataTable(this._dataTableContainer, {
        headers: this._tableHeaders,
        rows: this._tableRows,
        pageSize: 100,
        pagination: true,
        selectable: true,
        copyable: true,
        sortable: true,
        filterable: true,
        readonly: false,
        emptyMessage: this.tableEmptyMessage,
        services: this._services,
        host: this._host
      });
      this._dataTable.render();
    } else {
      this._dataTable.setData({
        headers: this._tableHeaders,
        rows: this._tableRows
      });
    }
  }
  // ── Downloads ────────────────────────────────────────────────────────
  async #downloadCSV() {
    if (this._tableRows.length === 0) {
      this.#notify("Download", "No data available to download.", "warn");
      return;
    }
    const filename = `${this._title.replace(/[^a-z0-9]/gi, "_")}_data.csv`;
    const lines = [this._tableHeaders.join(",")];
    for (const row of this._tableRows) {
      lines.push(row.map((val) => this.#csvEscape(val)).join(","));
    }
    const csv = lines.join("\n");
    const dialogs = this._host?.dialogs;
    let result = null;
    if (dialogs) {
      try {
        result = await dialogs.saveFile({ data: csv, filename, kind: "csv" });
      } catch (err) {
        console.error("[PlotPopoutWindow] CSV download failed:", err);
        this.#notify("Download", "Failed to save file", "error");
        return;
      }
    }
    if (result) {
      if (result.ok) {
        this.#notify("Download", `Saved ${this._tableRows.length} rows to ${result.path}`, "success");
      } else if (!result.cancelled) {
        this.#notify("Download", result.error || "Failed to save file", "error");
      }
      return;
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    this.#notify("Download", "Download started", "info");
  }
  #csvEscape(value) {
    if (value == null) return "";
    const str = String(value);
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }
  async #downloadPNG() {
    const targetDiv = this.#plottedCharts[0];
    if (!targetDiv || !window.Plotly) {
      this.#notify("Download", "Plot not ready", "warn");
      return;
    }
    const filename = `${this._title.replace(/[^a-z0-9]/gi, "_")}.png`;
    try {
      const pngDataUrl = await window.Plotly.toImage(targetDiv, {
        format: "png",
        width: 1920,
        height: 1080,
        scale: 2
      });
      const dialogs = this._host?.dialogs;
      const result = dialogs ? await dialogs.saveFile({ data: pngDataUrl.split(",")[1], filename, kind: "png" }) : null;
      if (result) {
        if (result.ok) {
          this.#notify("Download", `Plot saved to ${result.path}`, "success");
        } else if (!result.cancelled) {
          this.#notify("Download", result.error || "Failed to save image", "error");
        }
      } else {
        const link = document.createElement("a");
        link.href = pngDataUrl;
        link.download = filename;
        link.click();
        this.#notify("Download", "PNG download started", "info");
      }
    } catch (err) {
      this._services.logger?.warn?.("[PlotPopoutWindow] PNG download failed", err);
      this.#notify("Download", "Failed to generate PNG", "error");
    }
  }
  // ── Utilities ───────────────────────────────────────────────────────
  #notify(title, message, severity = "info") {
    this._services.eventBus?.emit?.("toast:show", {
      title,
      message,
      type: severity
    });
  }
  // ── Cleanup ─────────────────────────────────────────────────────────
  #dispose() {
    if (this._dataTable) {
      this._dataTable.dispose();
      this._dataTable = null;
    }
    this.#hideSeriesPanel();
    for (const disposer of this._eventDisposers) {
      try {
        disposer?.dispose?.();
      } catch (_) {
      }
    }
    this._eventDisposers = [];
    try {
      this._configHandle?.dispose?.();
    } catch (error) {
      this._services?.logger?.warn?.("[PlotPopoutWindow] the config panel failed to dispose", error);
    }
    this._configHandle = null;
    this._grid?.dispose();
    this._grid = null;
    this._window = null;
    this._contentEl = null;
    this._gridEl = null;
    this._plotTab = null;
    this._dataTab = null;
    this._plotContent = null;
    this._dataContent = null;
    this._dataTableContainer = null;
    this._toolbarActions = null;
    this._zoomBtn = null;
    this._panBtn = null;
    this._seriesToggleBtn = null;
    this._seriesTogglePanel = null;
    this._lastTogglePanelSignature = null;
    this._hiddenSeries = null;
    this._allSeriesInfo = null;
    this._allSeriesLabels = null;
    this._lastResults = null;
  }
};
var _openWindows = /* @__PURE__ */ new Map();
async function openPlotPopoutWindow(options) {
  const { id } = options;
  let win = _openWindows.get(id);
  if (win?.isVisible) {
    win.bringToFront();
    return win;
  }
  win = new PlotPopoutWindow({
    ...options,
    onClose: () => _openWindows.delete(id)
  });
  _openWindows.set(id, win);
  await win.show();
  return win;
}
async function openRawTracesWindow({ id, title, traces, layout, frames, tableHeaders, tableRows, services, host }) {
  const existing = _openWindows.get(id);
  if (existing?.isVisible) {
    existing.bringToFront();
    return existing;
  }
  await ensurePlotly();
  let chartDiv = null;
  let chartCreated = false;
  let resizeObserver = null;
  let dataTable = null;
  let managedWindow = null;
  const container = document.createElement("div");
  container.className = "twm-plot-window-container";
  const tabHeader = document.createElement("div");
  tabHeader.className = "twm-code-tabs-header";
  const tabs = document.createElement("div");
  tabs.className = "tabs twm-code-tabs";
  const plotTab = document.createElement("button");
  plotTab.className = "twm-code-tab active";
  plotTab.type = "button";
  plotTab.textContent = "Plot";
  const dataTab = document.createElement("button");
  dataTab.className = "twm-code-tab";
  dataTab.type = "button";
  dataTab.textContent = "Data";
  tabs.appendChild(plotTab);
  tabs.appendChild(dataTab);
  const toolbar = document.createElement("div");
  toolbar.className = "twm-plot-window-toolbar";
  const spacer = document.createElement("div");
  spacer.style.flex = "1";
  toolbar.appendChild(spacer);
  const actionsGroup = document.createElement("div");
  actionsGroup.className = "twm-plot-window-toolbar__group";
  const mkBtn = (icon, tooltip, onClick) => {
    const btn = document.createElement("button");
    btn.className = "twm-btn-icon twm-has-tooltip";
    btn.type = "button";
    btn.setAttribute("data-tooltip", tooltip);
    btn.innerHTML = `<span class="material-symbols-outlined">${icon}</span>`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  };
  actionsGroup.appendChild(mkBtn("image", "Download plot as PNG", downloadPNG));
  actionsGroup.appendChild(mkBtn("download", "Download data as CSV", downloadCSV));
  toolbar.appendChild(actionsGroup);
  tabHeader.appendChild(tabs);
  tabHeader.appendChild(toolbar);
  const content = document.createElement("div");
  content.className = "twm-plot-window-content";
  const plotContent = document.createElement("div");
  plotContent.className = "twm-plot-tab-content active";
  plotContent.setAttribute("data-tab", "plot");
  plotContent.style.cssText = "display:flex; flex-direction:column;";
  chartDiv = document.createElement("div");
  chartDiv.className = "twm-plot-window-chart";
  plotContent.appendChild(chartDiv);
  const dataContent = document.createElement("div");
  dataContent.className = "twm-plot-tab-content";
  dataContent.setAttribute("data-tab", "data");
  dataContent.style.cssText = "display:none; flex-direction:column;";
  const dataTableContainer = document.createElement("div");
  dataTableContainer.style.cssText = "flex:1; min-height:0; display:flex; flex-direction:column;";
  dataContent.appendChild(dataTableContainer);
  content.appendChild(plotContent);
  content.appendChild(dataContent);
  container.appendChild(tabHeader);
  container.appendChild(content);
  plotTab.addEventListener("click", () => {
    plotTab.classList.add("active");
    dataTab.classList.remove("active");
    toolbar.style.display = "";
    plotContent.style.display = "flex";
    dataContent.style.display = "none";
    if (chartCreated && window.Plotly && chartDiv) {
      try {
        window.Plotly.Plots.resize(chartDiv);
      } catch (_) {
      }
    }
  });
  dataTab.addEventListener("click", () => {
    dataTab.classList.add("active");
    plotTab.classList.remove("active");
    toolbar.style.display = "none";
    plotContent.style.display = "none";
    dataContent.style.display = "flex";
    if (!dataTable && tableHeaders?.length) {
      dataTable = new DataTable(dataTableContainer, {
        headers: tableHeaders,
        rows: tableRows || [],
        pagination: true,
        pageSize: 100,
        selectable: true,
        copyable: true,
        sortable: true,
        filterable: true,
        readonly: true,
        emptyMessage: "No data available",
        services,
        host
      });
      dataTable.render();
    }
  });
  function dispose() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (dataTable) {
      dataTable.dispose();
      dataTable = null;
    }
    if (chartDiv && window.Plotly) {
      try {
        purge(chartDiv);
      } catch (_) {
      }
    }
    chartDiv = null;
    chartCreated = false;
    managedWindow = null;
    _openWindows.delete(id);
  }
  managedWindow = new ManagedWindow({
    id: `raw-plot-${id}`,
    title: title || "Chart",
    icon: "monitoring",
    content: container,
    minWidth: 500,
    minHeight: 400,
    defaultWidth: 800,
    defaultHeight: 600,
    canMinimize: true,
    canMaximize: true,
    canResize: true,
    canDrag: true,
    onClose: dispose
  });
  const handle = {
    get isVisible() {
      return managedWindow?.isVisible ?? false;
    },
    bringToFront() {
      managedWindow?.bringToFront?.();
    },
    close() {
      managedWindow?.close?.();
    }
  };
  _openWindows.set(id, handle);
  managedWindow.show();
  const defaultMargin = { l: 60, r: 30, t: 40, b: 60 };
  const plotLayout = {
    paper_bgcolor: "transparent",
    plot_bgcolor: "transparent",
    font: { family: "Inter, -apple-system, BlinkMacSystemFont, sans-serif", color: "#cccccc", size: 11 },
    hoverlabel: {
      bgcolor: "#1e2228",
      bordercolor: "#444444",
      font: { family: "Inter, -apple-system, BlinkMacSystemFont, sans-serif", color: "#cccccc" }
    },
    autosize: true,
    hovermode: "x unified",
    ...layout,
    margin: { ...defaultMargin, ...layout?.margin || {} }
  };
  await window.Plotly.newPlot(chartDiv, traces, plotLayout, {
    responsive: true,
    displayModeBar: true,
    displaylogo: false,
    modeBarButtonsToRemove: ["lasso2d", "select2d", "toImage"]
  });
  if (Array.isArray(frames) && frames.length) {
    try {
      await window.Plotly.addFrames(chartDiv, frames);
    } catch (err) {
      console.warn("[openRawTracesWindow] addFrames failed:", err);
    }
  }
  chartCreated = true;
  resizeObserver = createRafResizeObserver(() => {
    if (chartDiv && chartCreated && window.Plotly) {
      try {
        window.Plotly.Plots.resize(chartDiv);
      } catch (_) {
      }
    }
  });
  resizeObserver.observe(plotContent);
  function notify(ntitle, message, severity = "info") {
    services?.eventBus?.emit?.("toast:show", { title: ntitle, message, type: severity });
  }
  async function downloadPNG() {
    if (!chartDiv || !chartCreated || !window.Plotly) {
      notify("Download", "Plot not ready", "warn");
      return;
    }
    const filename = `${(title || "chart").replace(/[^a-z0-9]/gi, "_")}.png`;
    try {
      const dataUrl = await window.Plotly.toImage(chartDiv, {
        format: "png",
        width: 1920,
        height: 1080,
        scale: 2
      });
      const dialogs = host?.dialogs;
      const result = dialogs ? await dialogs.saveFile({ data: dataUrl.split(",")[1], filename, kind: "png" }) : null;
      if (result) {
        if (result.ok) notify("Download", `Plot saved to ${result.path}`, "success");
        else if (!result.cancelled) notify("Download", result.error || "Failed to save image", "error");
      } else {
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = filename;
        link.click();
        notify("Download", "PNG download started", "info");
      }
    } catch (err) {
      console.error("[openRawTracesWindow] PNG download failed:", err);
      notify("Download", "Failed to generate PNG", "error");
    }
  }
  async function downloadCSV() {
    if (!tableRows?.length) {
      notify("Download", "No data available to download", "warn");
      return;
    }
    const filename = `${(title || "data").replace(/[^a-z0-9]/gi, "_")}_data.csv`;
    const csvEscape = (val) => {
      if (val == null) return "";
      const str = String(val);
      return str.includes(",") || str.includes('"') || str.includes("\n") ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const lines = [(tableHeaders || []).join(",")];
    for (const row of tableRows) lines.push(row.map(csvEscape).join(","));
    const csv = lines.join("\n");
    const dialogs = host?.dialogs;
    let result = null;
    if (dialogs) {
      try {
        result = await dialogs.saveFile({ data: csv, filename, kind: "csv" });
      } catch (err) {
        console.error("[openRawTracesWindow] CSV download failed:", err);
        notify("Download", "Failed to save file", "error");
        return;
      }
    }
    if (result) {
      if (result.ok) notify("Download", `Saved ${tableRows.length} rows to ${result.path}`, "success");
      else if (!result.cancelled) notify("Download", result.error || "Failed to save file", "error");
    } else {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
      notify("Download", "Download started", "info");
    }
  }
  return handle;
}

export {
  setPlotlySource,
  DARK_THEME_LAYOUT,
  DEFAULT_CHART_EXPORT_FILENAME,
  DEFAULT_CONFIG,
  setChartExportFilename,
  getChartExportFilename,
  ensurePlotly,
  createChart,
  updateChart,
  extendTraces,
  relayout,
  restyle,
  purge,
  hasPlot,
  resize,
  hexToRgba,
  COLOR_PALETTE,
  getSeriesColor,
  createChartDeferred,
  CHART_TYPES_2D,
  CHART_TYPES_3D,
  ALL_CHART_TYPES,
  is3DChart,
  buildTrace,
  buildYAxisLayout,
  buildXAxisLayout,
  build3DSceneLayout,
  wrapChartLabel,
  longestChartLine,
  buildLegendLayout,
  buildOverlayShapes,
  buildFanBandTraces,
  buildHistogramTrace,
  buildBoxTrace,
  buildHeatmapTrace,
  buildIndicatorTrace,
  strideIndices,
  strideDownsampleShared,
  lttb,
  uid,
  applyNanHandling,
  PLOT_LAYOUTS,
  makeDefaultYAxis,
  makeDefaultSeries,
  makeDefaultSubplot,
  migrateData,
  migrateSingleChart,
  deriveSeriesTraces,
  renderSeriesTransformControls,
  PLOT_GRID_THEME,
  resolveSeriesData,
  renderPlotGrid,
  PlotPopoutWindow,
  openPlotPopoutWindow,
  openRawTracesWindow
};
//# sourceMappingURL=chunk-LNEZ7CTM.js.map
