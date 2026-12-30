import { BarPrice } from '../../model/bar';
import { ISeriesBarColorer } from '../../model/series-bar-colorer';
import { SeriesPlotRow } from '../../model/series-data';
import { TimePointIndex } from '../../model/time-data';
import { LineStrokeItem, PaneRendererLine, PaneRendererLineData } from '../../renderers/line-renderer';

import { LineHitTestPaneViewBase } from './line-hit-test-pane-view-base';
import { createLineItems } from './reduce-items';

export class SeriesLinePaneView extends LineHitTestPaneViewBase<'Line', LineStrokeItem, PaneRendererLine> {
	protected readonly _renderer: PaneRendererLine = new PaneRendererLine();

	protected _createRawItem(time: TimePointIndex, price: BarPrice, colorer: ISeriesBarColorer<'Line'>, row: SeriesPlotRow<'Line'>): LineStrokeItem {
		return {
			...this._createRawItemBase(time, price),
			...colorer.barStyle(time, { value: row }),
		};
	}

	protected override _fillRawPoints(): void {
		if (this._model.timeScale().options().enableConflation) {
			super._fillRawPoints();
			return;
		}

		const [from, to] = this._positionsToFill();
		this._items = createLineItems(this._series.bars().source(), from, to, this._barsPerItem(), this._series.options().color);
	}

	protected override _reductionPixels(): number {
		return this._series.options().pointMarkersVisible ? 0 : 2;
	}

	protected _prepareRendererData(): void {
		const options = this._series.options();

		const data: PaneRendererLineData = {
			items: this._items,
			lineStyle: options.lineStyle,
			lineType: options.lineVisible ? options.lineType : undefined,
			lineWidth: options.lineWidth,
			pointMarkersRadius: options.pointMarkersVisible ? (options.pointMarkersRadius || options.lineWidth / 2 + 2) : undefined,
			visibleRange: this._itemsVisibleRange,
			barWidth: this._model.timeScale().barSpacing(),
		};

		this._renderer.setData(data);
	}
}
