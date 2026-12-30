/* eslint-disable @typescript-eslint/no-floating-promises */
import { expect } from 'chai';
import { describe, it } from 'node:test';

import { Coordinate } from '../../src/model/coordinate';
import { PlotRow } from '../../src/model/plot-data';
import { ObjectPlotRows } from '../../src/model/plot-rows';
import { PricedValue } from '../../src/model/price-scale';
import { createLineItems, reduceCandlestickItems, reduceHistogramItems } from '../../src/model/series/reduce-items';
import { TimedValue, TimePointIndex } from '../../src/model/time-data';
import { CandlestickItem } from '../../src/renderers/candlesticks-renderer';
import { LineStrokeItem } from '../../src/renderers/line-renderer';

const line = (index: number, color: string): PlotRow => ({ index, value: [0, 0, 0, 0], color }) as unknown as PlotRow;
const reduceLineItems = (rows: PlotRow[], barsPerItem: number): LineStrokeItem[] => createLineItems(new ObjectPlotRows(rows), 0, rows.length, barsPerItem, 'blue');
const column = (price: number, time: number): TimedValue & PricedValue => ({ time: time as TimePointIndex, price: price as PricedValue['price'], x: 0 as Coordinate, y: 0 as Coordinate });
const times = (items: readonly { time: number }[]): number[] => items.map((item: { time: number }) => item.time);
const candle = (time: number, open: number, high: number, low: number, close: number): CandlestickItem =>
	({ time, open, high, low, close, barColor: open <= close ? 'up' : 'down' }) as unknown as CandlestickItem;

describe('reduceItems', () => {
	it('should keep one line point per group and the last one', () => {
		expect(times(reduceLineItems([0, 1, 2, 3, 4, 5, 6].map((time: number) => line(time, 'red')), 4))).to.deep.equal([0, 4, 6]);
	});

	it('should keep both sides of a gap in a line', () => {
		const items = [0, 1, 2, 3, 4, 5, 6, 7].map((time: number) => line(time, time === 5 ? 'transparent' : 'red'));
		expect(times(reduceLineItems(items, 8))).to.deep.equal([0, 4, 5, 6, 7]);
	});

	it('should give the same line points after a pan (groups follow the index, not the array start)', () => {
		const items = [...Array(20).keys()].map((time: number) => line(time, 'red'));
		expect(times(reduceLineItems(items, 4)).slice(1)).to.deep.equal(times(reduceLineItems(items.slice(3), 4)).slice(1));
	});

	it('should join candles into the full range with a matching colour', () => {
		const joined = reduceCandlestickItems([candle(4, 10, 12, 9, 11), candle(5, 11, 15, 10, 14), candle(6, 14, 14, 7, 12), candle(8, 1, 1, 1, 1)], 4);
		expect(joined.length).to.equal(2);
		expect(joined[0]).to.include({ time: 4, open: 10, high: 15, low: 7, close: 12, barColor: 'up' });
		expect(joined[1].time).to.equal(8);
	});

	it('should keep the tallest histogram column of a group', () => {
		const joined = reduceHistogramItems([1, 9, 3].map(column), 4);
		expect(joined).to.deep.equal([column(9, 0)]);
	});
});
