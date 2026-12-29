import { PricedValue } from '../../model/price-scale';
import { TimedValue, TimePointIndex } from '../../model/time-data';
import { CandlestickItem } from '../../renderers/candlesticks-renderer';

function groupOf(item: TimedValue, barsPerItem: number): number {
	return Math.floor(item.time / barsPerItem);
}

/**
 * One point per group, plus both sides of every colour change: a transparent point is a gap in the line and must stay one.
 */
export function reduceLineItems<T extends TimedValue & { lineColor: string }>(items: readonly T[], barsPerItem: number): T[] {
	const result: T[] = [];
	const last = items.length - 1;
	let previousGroup = NaN;
	for (let i = 0; i <= last; i++) {
		const item = items[i];
		const group = groupOf(item, barsPerItem);
		if (group !== previousGroup || i === last || item.lineColor !== items[i - 1].lineColor || item.lineColor !== items[i + 1].lineColor) {
			result.push(item);
		}
		previousGroup = group;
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
