import { IPaneRenderer } from '../../renderers/ipane-renderer';
import { IUpdatablePaneView, UpdateType } from '../../views/pane/iupdatable-pane-view';

import { IChartModelBase } from '../chart-model';
import { InternalHitTestCandidate } from '../internal-hit-test';
import { ISeries } from '../iseries';
import { PriceScale } from '../price-scale';
import { RangeImpl } from '../range-impl';
import { SeriesType } from '../series-options';
import { SeriesItemsIndexesRange, TimedValue, TimePointIndex, visibleTimedValues } from '../time-data';
import { ITimeScale } from '../time-scale';

// time points; a power of 2, never smaller than the biggest group of bars that share an item
const ITEMS_STEP = 256;

let panRoomSeed = 0;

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
	// _items exist for these time points only: the view + some room to pan. An item is an object of ~100 bytes, so items for
	// all bars of a deep chart cost more than the data itself, and each new bar built them all again.
	private _itemsFrom: number = 0;
	private _itemsTo: number = -1;
	private readonly _panRoom: number;
	private _reduction: number = 1;

	public constructor(series: ISeries<TSeriesType>, model: IChartModelBase, extendedVisibleRange: boolean) {
		this._series = series;
		this._model = model;
		this._extendedVisibleRange = extendedVisibleRange;
		// 0.5 to 1 screen, another amount for each series: while panning, their items are renewed in different frames
		panRoomSeed = (panRoomSeed + 0.618) % 1;
		this._panRoom = 0.5 + panRoomSeed / 2;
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

	/**
	 * Positions (from, to) of the rows that need an item: those around the view, plus the nearest one on each side.
	 */
	protected _positionsToFill(): [number, number] {
		const bars = this._series.conflatedBars();
		return this._itemsTo === Infinity
			? [0, bars.size()]
			: bars.positionsAround(this._itemsFrom as TimePointIndex, this._itemsTo as TimePointIndex);
	}

	/**
	 * Whether the pane view makes items for all bars, not only around the view.
	 */
	protected _needsAllItems(): boolean {
		return false;
	}

	/**
	 * How many time points share one drawn item, 1 = each bar has its own. The items are grouped in _fillRawPoints.
	 */
	protected _barsPerItem(): number {
		return this._reduction;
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

		const reduction = conflationEnabled ? 1 : this._reductionFactor();
		const visibleBars = timeScale.visibleStrictRange();
		const viewLeftItems = visibleBars !== null && (visibleBars.left() < this._itemsFrom || visibleBars.right() > this._itemsTo);

		if (this._dataInvalidated || this._optionsInvalidated || viewLeftItems || reduction !== this._reduction) {
			this._reduction = reduction;
			this._placeItems(visibleBars, conflationEnabled);
			this._fillRawPoints();
			this._dataInvalidated = false;
			this._optionsInvalidated = false;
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

	private _placeItems(visibleBars: RangeImpl<TimePointIndex> | null, conflationEnabled: boolean): void {
		if (conflationEnabled || this._needsAllItems()) {
			this._itemsFrom = -Infinity;
			this._itemsTo = Infinity;
		} else if (visibleBars === null) {
			this._itemsFrom = 0;
			this._itemsTo = -1;
		} else {
			const room = Math.max(ITEMS_STEP, visibleBars.count() * this._panRoom);
			// whole steps: a group of bars that share an item is never cut in two
			this._itemsFrom = Math.floor((visibleBars.left() - room) / ITEMS_STEP) * ITEMS_STEP;
			this._itemsTo = Math.ceil((visibleBars.right() + room) / ITEMS_STEP) * ITEMS_STEP - 1;
		}
	}

	private _reductionFactor(): number {
		const barsPerItem = this._reductionPixels() / (this._model.timeScale().barSpacing() * (window.devicePixelRatio || 1));
		// powers of 2: a zoom regroups the bars only a few times on its way
		return barsPerItem < 2 ? 1 : Math.min(ITEMS_STEP, Math.pow(2, Math.floor(Math.log2(barsPerItem))));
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
