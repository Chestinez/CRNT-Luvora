const colors = ['#7e3aad', '#087c7a', '#c35027'];
const svg = (tag, attributes, text) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
};

export function mountWeightGraph() {
  const chart = document.getElementById('rank-graph');
  const status = document.getElementById('graph-status');
  const legend = document.getElementById('graph-legend');
  const strategy = document.getElementById('graph-strategy');
  const slider = document.getElementById('graph-weight');
  const output = document.getElementById('graph-weight-value');
  let study, seed, group;
  function render() {
    if (!study || !group) return;
    const series = study.rows.filter(row => row.seed === seed && row.group === group && row.strategy === strategy.value)
      .sort((a, b) => a.weight - b.weight);
    chart.replaceChildren();
    legend.replaceChildren();
    if (!series.length) {
      status.textContent = 'This seed and challenge are absent from the saved weight study.';
      return;
    }
    const current = series[Number(slider.value)];
    output.value = `${Math.round(current.weight * 100)}%`;
    const scorable = `${current.scorable}/${current.eligible} eligible profiles scored`;
    const slot = current.slot && strategy.value === 'category' ? ` · Weight applies inside the ${current.slot} slot` : '';
    status.textContent = `Frozen run ${study.sourceId.slice(0, 8)} · ${scorable}${slot} · rank 1 is best`;
    const x = weight => 54 + weight * 553;
    const y = rank => 19 + (rank - 1) / Math.max(1, current.eligible - 1) * 181;
    for (const rank of [1, Math.round(current.eligible / 2), current.eligible]) {
      chart.append(svg('line', { x1: 54, y1: y(rank), x2: 607, y2: y(rank), stroke: '#ccc' }),
        svg('text', { x: 46, y: y(rank) + 4, 'text-anchor': 'end' }, String(rank)));
    }
    chart.append(svg('line', { x1: x(current.weight), y1: 12, x2: x(current.weight), y2: 208, stroke: '#333', 'stroke-dasharray': '4 4' }));
    for (const row of series) chart.append(svg('text', { x: x(row.weight), y: 228, 'text-anchor': 'middle' }, `${Math.round(row.weight * 100)}%`));
    [...current.candidates].sort((a, b) => a.id.localeCompare(b.id)).forEach((candidate, index) => {
      const color = colors[index % colors.length];
      let segment = '';
      for (const row of series) {
        const rank = row.candidates.find(item => item.id === candidate.id)?.ranks.reciprocal;
        if (rank == null) {
          if (segment) chart.append(svg('path', { d: segment, fill: 'none', stroke: color, 'stroke-width': 2 }));
          segment = '';
          continue;
        }
        segment += `${segment ? ' L' : 'M'}${x(row.weight)} ${y(rank)}`;
      }
      if (segment) chart.append(svg('path', { d: segment, fill: 'none', stroke: color, 'stroke-width': 2 }));
      const rank = candidate.ranks.reciprocal;
      if (rank != null) chart.append(svg('circle', { cx: x(current.weight), cy: y(rank), r: 5, fill: color }));
      const item = document.createElement('li');
      item.style.color = color;
      item.textContent = `${candidate.id} · ${rank == null ? 'unscored' : `rank ${rank}`}`;
      legend.append(item);
    });
  }
  slider.addEventListener('input', render);
  strategy.addEventListener('change', render);
  fetch('/api/lab/weight-study', { cache: 'no-store' }).then(response => {
    if (!response.ok) throw new Error('Run npm run experiment:weights to generate this graph.');
    return response.json();
  }).then(result => { study = result; render(); }).catch(error => { status.textContent = error.message; });
  return (selectedSeed, selectedGroup) => { seed = selectedSeed; group = selectedGroup; render(); };
}
