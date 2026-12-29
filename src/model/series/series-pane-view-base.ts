import { IPaneRenderer } from '../../renderers/ipane-renderer';
import { IUpdatablePaneView, UpdateType } from '../../views/pane/iupdatable-pane-view';

import { IChartModelBase } from '../chart-model';
import { InternalHitTestCandidate } from '../internal-hit-test';
import { ISeries } from '../iseries';
import { PriceScale } from '../price-scale';
import { SeriesType } from '../series-options';
import { SeriesItemsIndexesRange, TimedValue, visibleTimedValues } from '../time-data';
import { ITimeScale } from '../time-scale';

export abstract class SeriesPaneViewBase<TSeriesType extends SeriesType, ItemType extends TimedValue, TRenderer extends IPaneRenderer> implements IUpdatablePaneView {
	protected readonly _series: ISeries<TSeriesType>;
	protected readonly _model: IChartModelBase;
	protected _invalidated: boolean = true;
	protected _dataInvalidated: boolean = true;
	protected _optionsInvalidated: boolean = true;
	protected _items: ItemType[] = [];
	protected _itemsVisibleRange: SeriesItemsIndexesRange | null = null;
	protected readonly abstract _renderer: TRenderer;
	private readonly _extendedVisibleRange: boolean;
	private _lastConflationKey: number = -1;
	// every bar; _items is what gets drawn: the same array, or fewer items while several bars share a pixel
	private _fullItems: ItemType[] = [];
	private _reduction: number = 1;

	public constructor(series: ISeries<TSeriesType>, model: IChartModelBase, extendedVisibleRange: boolean) {
		this._series = series;
		this._model = model;
		this._extendedVisibleRange = extendedVisibleRange;
	}

	public update(updateType?: UpdateType): void {
		this._invalidated = true;
		if (updateType === 'data') {
			this._dataInvalidated = true;
		}
		if (updateType === 'options') {
			this._optionsInvalidated = true;
		}
	}

	public renderer(): IPaneRenderer | null {
		if (!this._series.visible()) {
			return null;
		}

		this._makeValid();

		return this._itemsVisibleRange === null ? null : this._renderer;
	}

	public hitTest(x: number, y: number): InternalHitTestCandidate | null {
		if (!this._series.visible()) {
			return null;
		}

		this._makeValid();
		if (this._itemsVisibleRange === null) {
			return null;
		}

		return this._hitTestImpl(x, y);
	}

	protected abstract _fillRawPoints(): void;
	protected _hitTestImpl(x: number, y: number): InternalHitTestCandidate | null {
		return null;
	}

	protected _updateOptions(): void {
		this._items = this._items.map((item: ItemType) => ({
			...item,
			...this._series.barColorer().barStyle(item.time),
		}));
	}

	protected abstract _convertToCoordinates(priceScale: PriceScale, timeScale: ITimeScale, firstValue: number): void;

	protected _clearVisibleRange(): void {
		this._itemsVisibleRange = null;
	}

	protected abstract _prepareRendererData(): void;

	protected _makeValid(): void {
		// If the conflation setting or factor changed (due to zoom/barSpacing),
		// we must rebuild raw items from series data.
		const timeScale = this._model.timeScale();
		const conflationEnabled = timeScale.options().enableConflation;
		const currentConflationKey = conflationEnabled ? timeScale.conflationFactor() : 0;
		if (currentConflationKey !== this._lastConflationKey) {
			this._dataInvalidated = true;
			this._lastConflationKey = currentConflationKey;
		}

		const itemsChanged = this._dataInvalidated || this._optionsInvalidated;
		if (itemsChanged) {
			this._items = this._fullItems;
		}

		if (this._dataInvalidated) {
			this._fillRawPoints();
			this._dataInvalidated = false;
		}

		if (this._optionsInvalidated) {
			this._updateOptions();
			this._optionsInvalidated = false;
		}

		const reduction = conflationEnabled ? 1 : this._reductionFactor();
		if (itemsChanged || reduction !== this._reduction) {
			if (itemsChanged) {
				this._fullItems = this._items;
			}
			this._items = reduction === 1 ? this._fullItems : this._reduceItems(this._fullItems, reduction);
			this._reduction = reduction;
			this._invalidated = true;
		}

		if (this._invalidated) {
			this._makeValidImpl();
			this._invalidated = false;
		}
	}

	/**
	 * Width in device pixels that one drawn item may cover when zoomed out. 0 = always draw every bar.
	 */
	protected _reductionPixels(): number {
		return 0;
	}

	/**
	 * Join the bars of each group of `barsPerItem` time points (grouped by index, so panning never regroups them).
	 */
	protected _reduceItems(items: ItemType[], barsPerItem: number): ItemType[] {
		return items;
	}

	private _reductionFactor(): number {
		const barsPerItem = this._reductionPixels() / (this._model.timeScale().barSpacing() * (window.devicePixelRatio || 1));
		// powers of 2: a zoom regroups the bars only a few times on its way
		return barsPerItem < 2 ? 1 : Math.pow(2, Math.floor(Math.log2(barsPerItem)));
	}

	private _makeValidImpl(): void {
		const priceScale = this._series.priceScale();
		const timeScale = this._model.timeScale();

		this._clearVisibleRange();

		if (timeScale.isEmpty() || priceScale.isEmpty()) {
			return;
		}

		const visibleBars = timeScale.visibleStrictRange();
		if (visibleBars === null) {
			return;
		}

		if (this._series.bars().size() === 0) {
			return;
		}

		const firstValue = this._series.firstValue();
		if (firstValue === null) {
			return;
		}

		this._itemsVisibleRange = visibleTimedValues(this._items, visibleBars, this._extendedVisibleRange);
		this._convertToCoordinates(priceScale, timeScale, firstValue.value);

		this._prepareRendererData();
	}
}
