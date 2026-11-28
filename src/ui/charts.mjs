export const chartPalette = ["#60e8ba", "#83b9f1", "#f0bd82", "#cfaaed", "#f08e83", "#9ed49b", "#e7d180", "#83cddd"];
const chartValue = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

function compactTick(value) {
  if (Math.abs(value) >= 10000) return chartValue.format(value / 10000) + "万";
  return chartValue.format(value);
}

function gridStep(value, divisions) {
  if (!(value > 0)) return 1;
  const span = value / divisions;
  const magnitude = 10 ** Math.floor(Math.log10(span));
  const factor = span / magnitude;
  return (factor <= 1 ? 1 : factor <= 2 ? 2 : factor <= 2.5 ? 2.5 : factor <= 5 ? 5 : 10) * magnitude;
}

function makeLegend(root, spec, hidden, redraw) {
  const legend = document.createElement("div");
  legend.className = "chart-legend";
  for (const [index, series] of spec.series.entries()) {
    const button = document.createElement("button");
    button.className = "legend-button";
    button.type = "button";
    button.setAttribute("aria-pressed", String(!hidden.has(series.name)));
    const color = document.createElement("i");
    color.className = "legend-dot";
    color.style.setProperty("--swatch", series.color ?? chartPalette[index % chartPalette.length]);
    button.append(color, document.createTextNode(series.name));
    button.addEventListener("click", () => {
      if (hidden.has(series.name)) hidden.delete(series.name);
      else hidden.add(series.name);
      button.setAttribute("aria-pressed", String(!hidden.has(series.name)));
      redraw();
    });
    legend.append(button);
  }
  root.append(legend);
}

export function drawChart(root, spec, hidden = new Set()) {
  const body = document.createElement("div");
  body.className = "plot-body";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", spec.label);
  const tip = document.createElement("div");
  tip.className = "chart-tooltip";
  body.append(canvas, tip);
  const c = canvas.getContext("2d");
  let active = [];
  let hover = null;
  let cssWidth = 0;
  let cssHeight = 0;
  let scales;
  let rectangles = [];
  const grid = "#2b393c";
  const axis = "#819492";
  const font = '12px "Microsoft YaHei UI", system-ui, sans-serif';
  const finite = series => series.values.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));

  function repaint() {
    if (!cssWidth || !cssHeight || !c) return;
    c.clearRect(0, 0, cssWidth, cssHeight);
    c.font = font;
    active = spec.series.map((series, index) => ({ ...series, color: series.color ?? chartPalette[index % chartPalette.length],
      values: finite(series) })).filter(series => !hidden.has(series.name) && series.values.length);
    tip.style.display = "none";
    rectangles = [];
    if (!active.length) {
      c.fillStyle = axis;
      c.textAlign = "center";
      c.fillText("没有可显示的数据系列", cssWidth / 2, cssHeight / 2);
      return;
    }
    if (spec.bars) renderBars();
    else renderLines();
  }

  function renderLines() {
    const plot = { left: cssWidth < 500 ? 46 : 58, right: cssWidth - 27, top: 22, bottom: cssHeight - 37 };
    const maxX = Math.max(1, ...active.flatMap(series => series.values.map(p => p.x)));
    const maxY = Math.max(1, ...active.flatMap(series => series.values.map(p => p.y)));
    const stepY = gridStep(maxY * 1.06, 5);
    const topValue = stepY * Math.ceil(maxY * 1.06 / stepY);
    const toX = x => plot.left + x / maxX * (plot.right - plot.left);
    const toY = y => plot.bottom - y / topValue * (plot.bottom - plot.top);
    scales = { plot, toX, toY, maxX };
    c.strokeStyle = grid;
    c.lineWidth = 1;
    c.textBaseline = "middle";
    c.textAlign = "right";
    for (let y = 0; y <= topValue + stepY * 0.001; y += stepY) {
      const position = Math.round(toY(y)) + .5;
      c.beginPath();
      c.moveTo(plot.left, position);
      c.lineTo(plot.right, position);
      c.stroke();
      c.fillStyle = axis;
      c.fillText(compactTick(y), plot.left - 8, position);
    }
    c.textAlign = "center";
    const divisions = cssWidth < 440 ? 4 : 7;
    const stepX = gridStep(maxX, divisions);
    for (let x = 0; x <= maxX + stepX * 0.001; x += stepX) {
      const lx = toX(x);
      c.fillStyle = axis;
      c.fillText(compactTick(x), lx, plot.bottom + 15);
      c.strokeStyle = "#243134";
      c.beginPath();
      c.moveTo(lx, plot.top);
      c.lineTo(lx, plot.bottom);
      c.stroke();
    }
    c.textAlign = "left";
    c.fillStyle = axis;
    if (spec.yUnit) c.fillText(spec.yUnit, 3, 10);
    c.textAlign = "right";
    if (spec.xUnit) c.fillText(spec.xUnit, plot.right, cssHeight - 4);
    for (const series of active) {
      const points = series.values;
      const trace = () => {
        c.moveTo(toX(points[0].x), toY(points[0].y));
        for (const point of points.slice(1)) c.lineTo(toX(point.x), toY(point.y));
      };
      if (series.shade) {
        const gradient = c.createLinearGradient(0, plot.top, 0, plot.bottom);
        gradient.addColorStop(0, series.color + "30");
        gradient.addColorStop(1, series.color + "04");
        c.fillStyle = gradient;
        c.beginPath();
        trace();
        c.lineTo(toX(points.at(-1).x), plot.bottom);
        c.lineTo(toX(points[0].x), plot.bottom);
        c.closePath();
        c.fill();
      }
      c.lineJoin = "round";
      c.lineWidth = 2.1;
      c.strokeStyle = series.color;
      c.beginPath();
      trace();
      c.stroke();
      if (points.length <= 16) for (const point of points) {
        c.fillStyle = series.color;
        c.beginPath();
        c.arc(toX(point.x), toY(point.y), 2.65, 0, Math.PI * 2);
        c.fill();
      }
    }
    if (!hover) return;
    const numericX = (hover.x - plot.left) / (plot.right - plot.left) * maxX;
    if (hover.x < plot.left - 4 || hover.x > plot.right + 4 || hover.y > plot.bottom + 5) return;
    const anchor = active[0].values.reduce((best, point) => Math.abs(point.x - numericX) < Math.abs(best.x - numericX) ? point : best);
    const px = toX(anchor.x);
    c.setLineDash([4, 4]);
    c.strokeStyle = "#9bb6b0";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(px, plot.top);
    c.lineTo(px, plot.bottom);
    c.stroke();
    c.setLineDash([]);
    const texts = [];
    for (const series of active) {
      if (anchor.x > series.values.at(-1).x + 0.001) continue;
      const point = series.values.reduce((best, p) => Math.abs(p.x - anchor.x) < Math.abs(best.x - anchor.x) ? p : best);
      c.fillStyle = series.color;
      c.beginPath();
      c.arc(toX(point.x), toY(point.y), 5, 0, Math.PI * 2);
      c.fill();
      texts.push(series.name + "  " + chartValue.format(point.y));
    }
    tooltip(chartValue.format(anchor.x) + (spec.xUnit ? " " + spec.xUnit : ""), texts, px, hover.y);
  }

  function renderBars() {
    const items = active.flatMap(series => series.values.map(point => ({ ...point, color: series.color, name: series.name })));
    const end = Math.max(1, ...items.map(point => point.y));
    const left = Math.min(145, Math.max(87, cssWidth / 3));
    const top = 12;
    const line = Math.min(36, (cssHeight - 31) / items.length);
    const width = cssWidth - left - 74;
    c.textBaseline = "middle";
    for (const [index, point] of items.entries()) {
      const y = top + index * line;
      const w = Math.max(0, point.y / end * width);
      const height = Math.max(3, Math.min(17, line * .62));
      c.fillStyle = grid;
      c.fillRect(left, y, width, height);
      c.fillStyle = point.color;
      c.fillRect(left, y, w, height);
      c.textAlign = "right";
      c.fillStyle = axis;
      c.fillText(point.label ?? point.name, left - 8, y + height / 2, left - 12);
      c.textAlign = "left";
      c.fillStyle = point.color;
      c.fillText(compactTick(point.y), left + width + 8, y + height / 2);
      rectangles.push({ point, left, right: left + width, top: y - 3, bottom: y + height + 3 });
    }
    if (hover) {
      const row = rectangles.find(item => hover.y >= item.top && hover.y <= item.bottom);
      if (row) tooltip(row.point.label ?? row.point.name, [chartValue.format(row.point.y) + (spec.yUnit ? " " + spec.yUnit : "")], hover.x, hover.y);
    }
  }

  function tooltip(title, rows, x, y) {
    tip.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = title;
    tip.append(strong);
    for (const row of rows) {
      const text = document.createElement("div");
      text.textContent = row;
      tip.append(text);
    }
    tip.style.display = "block";
    tip.style.left = Math.max(2, Math.min(x + 12, cssWidth - tip.offsetWidth - 3)) + "px";
    tip.style.top = Math.max(1, Math.min(y - 20, cssHeight - tip.offsetHeight - 3)) + "px";
  }

  function measure() {
    const rect = canvas.getBoundingClientRect();
    if (!c || !rect.width) return;
    cssWidth = rect.width;
    cssHeight = rect.height;
    const resolution = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(cssWidth * resolution);
    canvas.height = Math.ceil(cssHeight * resolution);
    c.setTransform(resolution, 0, 0, resolution, 0, 0);
    repaint();
  }

  canvas.addEventListener("pointermove", event => {
    const rect = canvas.getBoundingClientRect();
    hover = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    repaint();
  });
  canvas.addEventListener("pointerleave", () => { hover = null; repaint(); });
  makeLegend(root, spec, hidden, repaint);
  root.append(body);
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  measure();
  return () => observer.disconnect();
}
