import { undefinedIfNull } from '../../helpers/strict-type-checks';

import { IPaneRenderer } from '../../renderers/ipane-renderer';

import { BarPrice } from '../bar';
import { IChartModelBase } from '../chart-model';
import { Coordinate } from '../coordinate';
import { ISeries } from '../iseries';
import { PlotRowValueIndex } from '../plot-data';
import { PricedValue, PriceScale } from '../price-scale';
import { ISeriesBarColorer } from '../series-bar-colorer';
import { SeriesPlotRow } from '../series-data';
import { TimedValue, TimePointIndex } from '../time-data';
import { ITimeScale } from '../time-scale';
import { SeriesPaneViewBase } from './series-pane-view-base';

export abstract class LinePaneViewBase<
	TSeriesType extends 'Line' | 'Area' | 'Baseline' | 'Histogram',
	ItemType extends PricedValue & TimedValue,
	TRenderer extends IPaneRenderer
> extends SeriesPaneViewBase<TSeriesType, ItemType, TRenderer> {
	public constructor(series: ISeries<TSeriesType>, model: IChartModelBase) {
		super(series, model, true);
	}

	protected _convertToCoordinates(priceScale: PriceScale, timeScale: ITimeScale, firstValue: number): void {
		timeScale.indexesToCoordinates(this._items, undefinedIfNull(this._itemsVisibleRange));
		priceScale.pointsArrayToCoordinates(this._items, firstValue, undefinedIfNull(this._itemsVisibleRange));
	}

	protected abstract _createRawItem(time: TimePointIndex, price: BarPrice, colorer: ISeriesBarColorer<TSeriesType>, row: SeriesPlotRow<TSeriesType>): ItemType;

	protected _createRawItemBase(time: TimePointIndex, price: BarPrice): PricedValue & TimedValue {
		return {
			time: time,
			price: price,
			x: NaN as Coordinate,
			y: NaN as Coordinate,
		};
	}

	protected _fillRawPoints(): void {
		const colorer = this._series.barColorer();
		const rows = this._series.conflatedBars().source();
		const [from, to] = this._positionsToFill();
		const items: ItemType[] = [];
		for (let position = from; position < to; position++) {
			const row = rows.rowAt(position);
			items.push(this._createRawItem(row.index, this._priceToDraw(row), colorer, row));
		}
		this._items = this._reduceItems(items, this._barsPerItem());
	}

	/**
	 * Join the bars of each group of `barsPerItem` time points (grouped by index, so panning never regroups them).
	 */
	protected _reduceItems(items: ItemType[], barsPerItem: number): ItemType[] {
		return items;
	}

	private _priceToDraw(row: SeriesPlotRow<TSeriesType>): BarPrice {
		const close = row.value[PlotRowValueIndex.Close];
		if ((row.originalDataCount ?? 1) <= 1) {
			return close as BarPrice;
		}

		const high = row.value[PlotRowValueIndex.High];
		const low = row.value[PlotRowValueIndex.Low];

		// in case of conflation we want to show more extreme price to represent the range
		// and we choose the one which is further from the close price
		return (Math.abs(high - close) > Math.abs(low - close) ? high : low) as BarPrice;
	}
}
