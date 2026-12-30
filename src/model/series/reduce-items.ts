import { BarPrice } from '../../model/bar';
import { Coordinate } from '../../model/coordinate';
import { PlotRowValueIndex } from '../../model/plot-data';
import { PlotRowsSource } from '../../model/plot-rows';
import { PricedValue } from '../../model/price-scale';
import { TimedValue, TimePointIndex } from '../../model/time-data';
import { CandlestickItem } from '../../renderers/candlesticks-renderer';
import { LineStrokeItem } from '../../renderers/line-renderer';

function groupOf(item: TimedValue, barsPerItem: number): number {
	return Math.floor(item.time / barsPerItem);
}

/**
 * The points of a line that get drawn. When bars share a pixel: one point per group, plus both sides of every colour change,
 * because a transparent point is a gap in the line and must stay one. Reads the packed rows, so a point that is not drawn never
 * becomes an object.
 */
export function createLineItems(rows: PlotRowsSource, from: number, to: number, barsPerItem: number, seriesColor: string): LineStrokeItem[] {
	const colorAt = (position: number) => rows.extrasAt(position)?.color ?? seriesColor;
	const result: LineStrokeItem[] = [];
	let previousGroup = NaN;
	let previousColor = '';
	for (let position = from; position < to; position++) {
		const time = rows.indexAt(position);
		const lineColor = colorAt(position);
		if (barsPerItem > 1) {
			const group = Math.floor(time / barsPerItem);
			const sharesPixel = group === previousGroup && position < rows.length - 1 && lineColor === previousColor && lineColor === colorAt(position + 1);
			previousGroup = group;
			previousColor = lineColor;
			if (sharesPixel) {
				continue;
			}
		}
		result.push({
			time,
			price: rows.valueAt(position, PlotRowValueIndex.Close) as BarPrice,
			x: NaN as Coordinate,
			y: NaN as Coordinate,
			lineColor,
		});
	}
	return result;
}

/**
 * One candle per group: first open, last close, full high-low range, in the colours of a bar that went the same way.
 */
export function reduceCandlestickItems(items: readonly CandlestickItem[], barsPerItem: number): CandlestickItem[] {
	const result: CandlestickItem[] = [];
	for (let start = 0, end = 0; start < items.length; start = end) {
		const group = groupOf(items[start], barsPerItem);
		let high = items[start].high;
		let low = items[start].low;
		for (end = start + 1; end < items.length && groupOf(items[end], barsPerItem) === group; end++) {
			high = items[end].high > high ? items[end].high : high;
			low = items[end].low < low ? items[end].low : low;
		}
		if (end - start === 1) {
			result.push(items[start]);
			continue;
		}
		const open = items[start].open;
		const close = items[end - 1].close;
		let look = end - 1;
		while (look > start && (items[look].open <= items[look].close) !== (open <= close)) {
			look--;
		}
		result.push({ ...items[look], time: (group * barsPerItem) as TimePointIndex, open, high, low, close });
	}
	return result;
}

/**
 * One column per group: the tallest one, which is what the overlapping columns showed.
 */
export function reduceHistogramItems<T extends TimedValue & PricedValue>(items: readonly T[], barsPerItem: number): T[] {
	const result: T[] = [];
	for (let start = 0, end = 0; start < items.length; start = end) {
		const group = groupOf(items[start], barsPerItem);
		let tallest = items[start];
		for (end = start + 1; end < items.length && groupOf(items[end], barsPerItem) === group; end++) {
			if (Math.abs(items[end].price) > Math.abs(tallest.price)) {
				tallest = items[end];
			}
		}
		result.push(end - start === 1 ? tallest : { ...tallest, time: (group * barsPerItem) as TimePointIndex });
	}
	return result;
}
