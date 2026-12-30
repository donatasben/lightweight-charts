// Scroll-back model: 27 series (candles + volume + 25 lines), each chunk PREPENDS `CHUNK` bars and every
// series is setData'd again with the old item objects kept (like the app). Reports setData time + GC time.
import { PerformanceObserver, performance } from 'node:perf_hooks';
import { DataLayer } from '../src/model/data-layer';
import { HorzScaleBehaviorTime } from '../src/model/horz-scale-behavior-time/horz-scale-behavior-time';
import { PlotList } from '../src/model/plot-list';
import { Series } from '../src/model/series';
import { SeriesType } from '../src/model/series-options';

const mock = (t: SeriesType) => ({ bars: () => new PlotList(), conflatedBars: () => new PlotList(), seriesType: () => t,
	customSeriesPlotValuesBuilder: () => {}, customSeriesWhitespaceCheck: () => {}, isConflationEnabled: () => false,
	updateLastConflatedChunk: () => {}, model: () => ({ timeScale: () => ({ options: () => ({ enableConflation: false }), conflationFactor: () => 1 }) }) }) as unknown as Series<SeriesType>;

const CHUNKS = +(process.argv[2] || 6), CHUNK = +(process.argv[3] || 12000), LINES = 25;
let gcMs = 0, gcN = 0;
new PerformanceObserver((l) => l.getEntries().forEach((e) => { gcMs += e.duration; gcN++; })).observe({ entryTypes: ['gc'] });

const dl = new DataLayer(new HorzScaleBehaviorTime());
const cand = mock('Candlestick'), vol = mock('Histogram'), lines = [...Array(LINES)].map(() => mock('Line'));
let t0 = 1.7e9, candles: any[] = [], lineData: any[][] = lines.map(() => []);
const mk = (n: number) => { const cs = []; let px = 10; for (let i = 0; i < n; i++) { t0 -= 60; px *= 1 + (Math.random() - 0.5) * 0.01; cs.push({ time: t0, open: px, high: px * 1.01, low: px * 0.99, close: px }); } return cs.reverse(); };
const rows: string[] = [];
let totSet = 0, totGc = 0;
(async () => {
	for (let k = 0; k <= CHUNKS; k++) {
		const add = mk(CHUNK);
		candles = add.concat(candles);
		lineData = lineData.map((ld, j) => add.map((c) => ({ time: c.time, value: c.close * (1 + j / 100) })).concat(ld));
		const vd = candles.map((c) => ({ time: c.time, value: 1000 })); // the app rebuilds volume points every merge
		await new Promise((r) => setTimeout(r, 50));
		const g0 = gcMs, n0 = gcN, t = performance.now();
		dl.setSeriesData(cand as any, candles); dl.setSeriesData(vol as any, vd);
		lines.forEach((s, j) => dl.setSeriesData(s as any, lineData[j]));
		const set = performance.now() - t;
		await new Promise((r) => setTimeout(r, 200)); // let pending GC entries land
		if (k) { totSet += set; totGc += gcMs - g0; }
		rows.push(`bars ${candles.length}\tsetData ${set.toFixed(0)}ms\tgc ${(gcMs - g0).toFixed(0)}ms (${gcN - n0}x)\theap ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)}MB`);
	}
	console.log(rows.join('\n'));
	console.log(`TOTAL (chunks 1..${CHUNKS}): setData ${totSet.toFixed(0)}ms, gc ${totGc.toFixed(0)}ms`);
})();
