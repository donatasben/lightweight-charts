import { SeriesBarColorer } from '../../model/series-bar-colorer';
import { SeriesPlotRow } from '../../model/series-data';
import { TimePointIndex } from '../../model/time-data';
import {
	CandlestickItem,
	PaneRendererCandlesticks,
} from '../../renderers/candlesticks-renderer';

import { BarsPaneViewBase } from './bars-pane-view-base';
import { reduceCandlestickItems } from './reduce-items';

export class SeriesCandlesticksPaneView extends BarsPaneViewBase<'Candlestick', CandlestickItem, PaneRendererCandlesticks> {
	protected readonly _renderer: PaneRendererCandlesticks = new PaneRendererCandlesticks();

	protected _createRawItem(time: TimePointIndex, bar: SeriesPlotRow<'Candlestick'>, colorer: SeriesBarColorer<'Candlestick'>): CandlestickItem {
		return {
			...this._createDefaultItem(time, bar, colorer),
			...colorer.barStyle(time, { value: bar }),
		};
	}

	protected override _reductionPixels(): number {
		return 1;
	}

	protected override _reduceItems(items: CandlestickItem[], barsPerItem: number): CandlestickItem[] {
		return barsPerItem === 1 ? items : reduceCandlestickItems(items, barsPerItem);
	}

	protected _prepareRendererData(): void {
		const candlestickStyleProps = this._series.options();

		this._renderer.setData({
			bars: this._items,
			barSpacing: this._model.timeScale().barSpacing(),
			wickVisible: candlestickStyleProps.wickVisible,
			borderVisible: candlestickStyleProps.borderVisible,
			visibleRange: this._itemsVisibleRange,
		});
	}
}
