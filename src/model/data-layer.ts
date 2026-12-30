/// <reference types="_build-time-constants" />

import { Mutable } from '../helpers/mutable';

import { PackedSeriesData, SeriesDataItemTypeMap } from './data-consumer';
import { getSeriesPlotRowCreator, isSeriesPlotRow, WhitespacePlotRow } from './get-series-plot-row-creator';
import { IHorzScaleBehavior, InternalHorzScaleItem } from './ihorz-scale-behavior';
import { PlotRow, PlotRowValueIndex } from './plot-data';
import { lowerBoundOfNumbers, PackedPlotRows, PlotRowExtras, PlotRowsSource } from './plot-rows';
import { Series, SeriesUpdateInfo } from './series';
import { SeriesPlotRow } from './series-data';
import { SeriesType } from './series-options';
import {
	TickMarkWeightValue,
	TimePointIndex,
	TimeScalePoint,
} from './time-data';

export type TimedData<HorzScaleItem> = Pick<SeriesDataItemTypeMap<HorzScaleItem>[SeriesType], 'time'>;

export interface TimeScaleChanges {
	/**
	 * An index of the first changed time scale point by any type of change (time, weight, etc)
	 */
	firstChangedPointIndex?: TimePointIndex;

	/**
	 * An array of the new time scale points
	 */
	points?: readonly TimeScalePoint[];

	/**
	 * In terms of time scale "base index" means the latest time scale point with data (there might be whitespaces)
	 */
	baseIndex: TimePointIndex | null;
}

export interface SeriesChanges {
	/**
	 * Data to be merged into series' plot list
	 */
	data: PlotRowsSource<SeriesPlotRow<SeriesType>>;
	/**
	 * Additional info about this change
	 */
	info?: SeriesUpdateInfo;
}

export interface DataUpdateResponse {
	/**
	 * Contains updates for all _changed_ series (if series data doesn't changed then it will not be here)
	 */
	series: Map<Series<SeriesType>, SeriesChanges>;

	/**
	 * Contains optional time scale points
	 */
	timeScale: TimeScaleChanges;
}

export type InternalTimeScalePoint = Mutable<TimeScalePoint>;

/**
 * One series of the chart. A time point is held by its rows and by its blanks (whitespace items: a place in time without a value).
 */
interface StoredSeries {
	rows: PackedPlotRows<SeriesPlotRow<SeriesType>>;
	// indexes of the time points where the series has a whitespace item, in order
	blanks: number[];
	// null = everything was popped
	lastTime: InternalHorzScaleItem | null;
}

/**
 * New data of a series, one entry per item, before the items have their indexes.
 */
interface SeriesColumns {
	// time scale keys of the items, in order
	keys: ArrayLike<number>;
	// one or four values per row; whitespace items have no row
	values: Float64Array;
	valuesBorrowed: boolean;
	extras: (PlotRowExtras | undefined)[] | null;
	// which items are whitespace, null = none
	blank: boolean[] | null;
	timeAt: (item: number) => InternalHorzScaleItem;
	originalTimeAt: (item: number) => unknown;
}

function valuesPerRow(seriesType: SeriesType): 1 | 4 {
	return seriesType === 'Line' || seriesType === 'Histogram' || seriesType === 'Area' || seriesType === 'Baseline' ? 1 : 4;
}

function extrasOfRow(row: SeriesPlotRow<SeriesType>): PlotRowExtras | undefined {
	const { index, time, value, originalTime, ...extras } = row as PlotRow;
	return Object.keys(extras).length === 0 ? undefined : extras as PlotRowExtras;
}

function saveOriginalTime<TSeriesType extends SeriesType, HorzScaleItem>(data: SeriesDataItemWithOriginalTime<TSeriesType, HorzScaleItem>): void {
	if (data.originalTime === undefined) {
		data.originalTime = data.time;
	}
}

type SeriesDataItemWithOriginalTime<TSeriesType extends SeriesType, HorzScaleItem> = SeriesDataItemTypeMap<HorzScaleItem>[TSeriesType] & {
	originalTime: HorzScaleItem;
};

/**
 * Keeps the data of all series on one time scale.
 *
 * Everything is packed: a series is a list of time point indexes + a list of values, a time point is one entry in three parallel
 * lists. No object per series and time point, so a chart with 25 lines pays for its numbers, not for 25 maps and objects per bar.
 */
export class DataLayer<HorzScaleItem> {
	private _series: Map<Series<SeriesType>, StoredSeries> = new Map();

	// the time scale, one entry per time point
	private _points: InternalTimeScalePoint[] = [];
	private _keys: number[] = [];
	// how many items of all series sit at the point; it leaves the time scale at 0
	private _itemCounts: number[] = [];

	private readonly _horzScaleBehavior: IHorzScaleBehavior<HorzScaleItem>;

	public constructor(horzScaleBehavior: IHorzScaleBehavior<HorzScaleItem>) {
		this._horzScaleBehavior = horzScaleBehavior;
	}

	public destroy(): void {
		this._series.clear();
		this._points = [];
		this._keys = [];
		this._itemCounts = [];
	}

	public setSeriesData<TSeriesType extends SeriesType>(series: Series<TSeriesType>, data: SeriesDataItemTypeMap<HorzScaleItem>[TSeriesType][]): DataUpdateResponse {
		return this._setColumns(series, data.length === 0 ? null : this._columnsOfItems(series, data));
	}

	public setPackedSeriesData<TSeriesType extends SeriesType>(series: Series<TSeriesType>, data: PackedSeriesData): DataUpdateResponse {
		return this._setColumns(series, data.time.length === 0 ? null : this._columnsOfPackedData(series, data));
	}

	public removeSeries(series: Series<SeriesType>): DataUpdateResponse {
		return this.setSeriesData(series, []);
	}

	// eslint-disable-next-line complexity
	public updateSeriesData<TSeriesType extends SeriesType>(series: Series<TSeriesType>, data: SeriesDataItemTypeMap<HorzScaleItem>[TSeriesType], historicalUpdate: boolean): DataUpdateResponse {
		// check if conflation is enabled and this is a historical update
		if (historicalUpdate && series.isConflationEnabled()) {
			throw new Error('Historical updates are not supported when conflation is enabled. Conflation requires data to be processed in order.');
		}

		const extendedData = data as SeriesDataItemWithOriginalTime<TSeriesType, HorzScaleItem>;
		saveOriginalTime(extendedData);
		// convertStringToBusinessDay(data);
		this._horzScaleBehavior.preprocessData(data);
		const timeConverter = this._horzScaleBehavior.createConverterToInternalObj([data]);

		const time = timeConverter(data.time);
		const key = this._horzScaleBehavior.key(time) as number;

		let stored = this._series.get(series);
		const lastTime = stored?.lastTime ?? null;
		const lastKey = lastTime === null ? undefined : this._horzScaleBehavior.key(lastTime) as number;
		if (!historicalUpdate && lastKey !== undefined && key < lastKey) {
			// eslint-disable-next-line @typescript-eslint/no-base-to-string
			throw new Error(`Cannot update oldest data, last time=${lastTime}, new time=${time}`);
		}

		const index = lowerBoundOfNumbers(this._keys, this._keys.length, key) as TimePointIndex;
		// if there is no point for the new data item, the time scale changes
		const affectsTimeScale = this._keys[index] !== key;

		if (historicalUpdate && affectsTimeScale) {
			throw new Error('Cannot update non-existing data point when historicalUpdate is true');
		}

		if (affectsTimeScale) {
			this._insertPoint(index, key, { timeWeight: 0 as TickMarkWeightValue, time, originalTime: extendedData.originalTime });
		}

		const plotRow = getSeriesPlotRowCreator<SeriesType, HorzScaleItem>(series.seriesType())(
			time, index, data, extendedData.originalTime, series.customSeriesPlotValuesBuilder(), series.customSeriesWhitespaceCheck<HorzScaleItem>()
		);

		// For efficient conflation updates, check if this is just updating the last bar
		const isLastBarUpdate = !historicalUpdate && !affectsTimeScale && key === lastKey;
		if (isLastBarUpdate && series.isConflationEnabled() && isSeriesPlotRow(plotRow)) {
			series.updateLastConflatedChunk(plotRow as SeriesPlotRow<TSeriesType>);
		}

		if (stored === undefined) {
			stored = { rows: this._emptyRows(series), blanks: [], lastTime: time };
			this._series.set(series, stored);
		} else if (lastKey === undefined || key > lastKey) {
			// the last time counts whitespace, and a historical update before it must not move it back
			stored.lastTime = time;
		}
		this._writeItem(stored, index, plotRow);

		const info: SeriesUpdateInfo = {
			lastBarUpdatedOrNewBarsAddedToTheRight: isSeriesPlotRow(plotRow),
			historicalUpdate,
		};

		// if point already exist on the time scale - we don't need to make a full update and just make an incremental one
		if (!affectsTimeScale) {
			return this._getUpdateResponse(series, -1, info);
		}

		this._horzScaleBehavior.fillWeightsForPoints(this._points, index);

		return this._getUpdateResponse(series, index, info);
	}

	public popSeriesData<TSeriesType extends SeriesType>(series: Series<TSeriesType>, count: number): [SeriesPlotRow<SeriesType>[], DataUpdateResponse] {
		const stored = this._series.get(series);
		if (stored === undefined || count <= 0) {
			return [[], this._emptyUpdateResponse()];
		}

		const { rows } = stored;
		const poppedData: SeriesPlotRow<SeriesType>[] = [];
		for (count = Math.min(count, rows.length); count > 0; count--) {
			const lastRow = rows.rowAt(rows.length - 1);
			rows.remove(rows.length - 1);
			poppedData.push(lastRow);

			if (--this._itemCounts[lastRow.index] === 0) {
				this._removePoint(lastRow.index);
			}
		}

		stored.lastTime = rows.length === 0 ? null : rows.rowAt(rows.length - 1).time;

		const info: SeriesUpdateInfo = {
			historicalUpdate: false,
			lastBarUpdatedOrNewBarsAddedToTheRight: false,
		};

		return [poppedData, this._getUpdateResponse(series, this._points.length - 1, info)];
	}

	private _emptyRows(series: Series<SeriesType>): StoredSeries['rows'] {
		return new PackedPlotRows<SeriesPlotRow<SeriesType>>(() => this._points, valuesPerRow(series.seriesType()));
	}

	private _columnsOfItems<TSeriesType extends SeriesType>(series: Series<TSeriesType>, data: SeriesDataItemTypeMap<HorzScaleItem>[TSeriesType][]): SeriesColumns {
		const originalTimes = data.map((item: SeriesDataItemTypeMap<HorzScaleItem>[TSeriesType]) => item.time);
		const timeConverter = this._horzScaleBehavior.createConverterToInternalObj(data);
		const createPlotRow = getSeriesPlotRowCreator<TSeriesType, HorzScaleItem>(series.seriesType());
		const dataToPlotRow = series.customSeriesPlotValuesBuilder();
		const customWhitespaceChecker = series.customSeriesWhitespaceCheck<HorzScaleItem>();

		const perRow = valuesPerRow(series.seriesType());
		const keys = new Float64Array(data.length);
		const values = new Float64Array(data.length * perRow);
		let extras: SeriesColumns['extras'] = null;
		let blank: boolean[] | null = null;
		let rowCount = 0;

		for (let item = 0; item < data.length; item++) {
			const time = timeConverter(data[item].time);
			keys[item] = this._horzScaleBehavior.key(time) as number;
			const row = createPlotRow(time, 0 as TimePointIndex, data[item], originalTimes[item], dataToPlotRow, customWhitespaceChecker);
			if (!isSeriesPlotRow(row)) {
				blank = blank ?? new Array<boolean>(data.length).fill(false);
				blank[item] = true;
				continue;
			}
			if (perRow === 1) {
				values[rowCount] = row.value[PlotRowValueIndex.Close];
			} else {
				values.set(row.value, rowCount * 4);
			}
			const rowExtras = extrasOfRow(row);
			if (rowExtras !== undefined) {
				extras = extras ?? new Array<PlotRowExtras | undefined>(data.length).fill(undefined);
				extras[rowCount] = rowExtras;
			}
			rowCount++;
		}

		return {
			keys,
			values,
			valuesBorrowed: false,
			extras,
			blank,
			timeAt: (item: number) => timeConverter(data[item].time),
			originalTimeAt: (item: number) => originalTimes[item],
		};
	}

	private _columnsOfPackedData(series: Series<SeriesType>, data: PackedSeriesData): SeriesColumns {
		const perRow = valuesPerRow(series.seriesType());
		if (data.values.length !== data.time.length * perRow) {
			throw new Error(`Packed data of a ${series.seriesType()} series needs ${perRow} value(s) per time`);
		}
		const timeAt = (item: number) => this._horzScaleBehavior.convertHorzItemToInternal(data.time[item] as unknown as HorzScaleItem);
		if (this._horzScaleBehavior.key(timeAt(0)) as number !== data.time[0]) {
			throw new Error('Packed data needs a horizontal scale with plain numbers');
		}
		// one object per colour, not per point
		const extrasByColor = new Map<string, PlotRowExtras>();
		const extras = data.colors === undefined ? null : data.colors.map((color: string | undefined) => {
			if (color === undefined) {
				return undefined;
			}
			let colorExtras = extrasByColor.get(color);
			if (colorExtras === undefined) {
				colorExtras = { color };
				extrasByColor.set(color, colorExtras);
			}
			return colorExtras;
		});

		return {
			keys: data.time,
			values: data.values,
			valuesBorrowed: true,
			extras,
			blank: null,
			timeAt,
			originalTimeAt: (item: number) => data.time[item],
		};
	}

	private _setColumns(series: Series<SeriesType>, columns: SeriesColumns | null): DataUpdateResponse {
		const previous = this._series.get(series);
		const previousTimes = previous === undefined ? undefined : this._firstAndLastKey(previous);
		if (previous !== undefined) {
			this._countItems(previous, -1);
			this._series.delete(series);
		}

		let firstChangedPointIndex = -1;
		if (columns === null) {
			if (previous !== undefined && this._hasDeadPoint(previous)) {
				firstChangedPointIndex = this._rebuildPoints(null, new Int32Array(0));
			}
			return this._getUpdateResponse(series, firstChangedPointIndex, undefined);
		}

		const itemIndexes = new Int32Array(columns.keys.length);
		const allPointsExist = this._findPoints(columns.keys, itemIndexes);
		if (!allPointsExist || (previous !== undefined && this._hasDeadPoint(previous))) {
			firstChangedPointIndex = this._rebuildPoints(columns, itemIndexes);
		}

		const stored = this._storeColumns(series, columns, itemIndexes);
		const times = this._firstAndLastKey(stored);
		const info = previousTimes === undefined || times === undefined ? undefined : {
			historicalUpdate: false,
			lastBarUpdatedOrNewBarsAddedToTheRight: times.last >= previousTimes.last && times.first >= previousTimes.first,
		};

		return this._getUpdateResponse(series, firstChangedPointIndex, info);
	}

	private _storeColumns(series: Series<SeriesType>, columns: SeriesColumns, itemIndexes: Int32Array): StoredSeries {
		const { blank } = columns;
		let rowIndexes = itemIndexes;
		const blanks: number[] = [];
		if (blank !== null) {
			const rowIndexList: number[] = [];
			for (let item = 0; item < itemIndexes.length; item++) {
				(blank[item] ? blanks : rowIndexList).push(itemIndexes[item]);
			}
			rowIndexes = Int32Array.from(rowIndexList);
		}

		const stored: StoredSeries = {
			rows: new PackedPlotRows<SeriesPlotRow<SeriesType>>(
				() => this._points, valuesPerRow(series.seriesType()), rowIndexes, columns.values, columns.extras, columns.valuesBorrowed
			),
			blanks,
			lastTime: this._points[itemIndexes[itemIndexes.length - 1]].time,
		};
		this._series.set(series, stored);
		return stored;
	}

	/**
	 * Look the keys up on the time scale (both are in order) and count the items that found their point.
	 */
	private _findPoints(keys: ArrayLike<number>, itemIndexes: Int32Array): boolean {
		let allFound = true;
		let index = lowerBoundOfNumbers(this._keys, this._keys.length, keys[0]);
		for (let item = 0; item < keys.length; item++) {
			while (index < this._keys.length && this._keys[index] < keys[item]) {
				index++;
			}
			if (this._keys[index] === keys[item]) {
				itemIndexes[item] = index;
				this._itemCounts[index]++;
			} else {
				allFound = false;
			}
		}
		return allFound;
	}

	/**
	 * Drop the points nobody uses, add the ones `columns` brings, and give every item its new index.
	 *
	 * @returns The index of the first changed point.
	 */
	// eslint-disable-next-line complexity
	private _rebuildPoints(columns: SeriesColumns | null, itemIndexes: Int32Array): number {
		const oldKeys = this._keys;
		const newIndexes = new Int32Array(oldKeys.length);
		const keys: number[] = [];
		const points: InternalTimeScalePoint[] = [];
		const itemCounts: number[] = [];
		const itemKeys = columns === null ? [] : columns.keys;
		let item = 0;

		for (let oldIndex = 0; oldIndex <= oldKeys.length; oldIndex++) {
			const oldKey = oldIndex < oldKeys.length ? oldKeys[oldIndex] : Infinity;
			while (columns !== null && item < itemKeys.length && itemKeys[item] < oldKey) {
				const key = itemKeys[item];
				points.push({ timeWeight: 0 as TickMarkWeightValue, time: columns.timeAt(item), originalTime: columns.originalTimeAt(item) });
				keys.push(key);
				const firstItem = item;
				while (item < itemKeys.length && itemKeys[item] === key) {
					itemIndexes[item++] = keys.length - 1;
				}
				itemCounts.push(item - firstItem);
			}
			if (oldIndex < oldKeys.length && this._itemCounts[oldIndex] !== 0) {
				while (item < itemKeys.length && itemKeys[item] === oldKey) {
					itemIndexes[item++] = keys.length;
				}
				newIndexes[oldIndex] = keys.length;
				keys.push(oldKey);
				points.push(this._points[oldIndex]);
				itemCounts.push(this._itemCounts[oldIndex]);
			}
		}

		let firstChanged = 0;
		while (firstChanged < keys.length && firstChanged < oldKeys.length && keys[firstChanged] === oldKeys[firstChanged]) {
			firstChanged++;
		}
		for (let index = firstChanged; index < points.length; index++) {
			points[index].timeWeight = 0 as TickMarkWeightValue;
		}

		this._keys = keys;
		this._points = points;
		this._itemCounts = itemCounts;
		this._series.forEach((stored: StoredSeries) => {
			stored.rows.reindex(newIndexes);
			stored.blanks = stored.blanks.map((index: number) => newIndexes[index]);
		});
		this._horzScaleBehavior.fillWeightsForPoints(points, firstChanged);

		return firstChanged;
	}

	private _countItems(stored: StoredSeries, by: 1 | -1): void {
		for (let position = 0; position < stored.rows.length; position++) {
			this._itemCounts[stored.rows.indexAt(position)] += by;
		}
		for (const index of stored.blanks) {
			this._itemCounts[index] += by;
		}
	}

	private _hasDeadPoint(removed: StoredSeries): boolean {
		for (let position = 0; position < removed.rows.length; position++) {
			if (this._itemCounts[removed.rows.indexAt(position)] === 0) {
				return true;
			}
		}
		return removed.blanks.some((index: number) => this._itemCounts[index] === 0);
	}

	/**
	 * Put a row or a whitespace item at a time point, instead of whatever the series has there.
	 */
	private _writeItem(stored: StoredSeries, index: TimePointIndex, plotRow: SeriesPlotRow<SeriesType> | WhitespacePlotRow): void {
		const { rows, blanks } = stored;
		const position = rows.positionOf(index);
		const rowExists = position < rows.length && rows.indexAt(position) === index;
		const blankPosition = lowerBoundOfNumbers(blanks, blanks.length, index);
		const blankExists = blanks[blankPosition] === index;

		if (!rowExists && !blankExists) {
			this._itemCounts[index]++;
		}

		if (isSeriesPlotRow(plotRow)) {
			if (blankExists) {
				blanks.splice(blankPosition, 1);
			}
			if (rowExists) {
				rows.set(position, plotRow.value, extrasOfRow(plotRow));
			} else {
				rows.insert(position, index, plotRow.value, extrasOfRow(plotRow));
			}
		} else {
			if (rowExists) {
				rows.remove(position);
			}
			if (!blankExists) {
				blanks.splice(blankPosition, 0, index);
			}
		}
	}

	private _insertPoint(index: TimePointIndex, key: number, point: InternalTimeScalePoint): void {
		const isLast = index === this._points.length;
		this._points.splice(index, 0, point);
		this._keys.splice(index, 0, key);
		this._itemCounts.splice(index, 0, 0);
		if (!isLast) {
			this._shiftIndexes(index, 1);
		}
	}

	private _removePoint(index: TimePointIndex): void {
		this._points.splice(index, 1);
		this._keys.splice(index, 1);
		this._itemCounts.splice(index, 1);
		this._shiftIndexes(index, -1);
	}

	private _shiftIndexes(from: TimePointIndex, by: 1 | -1): void {
		this._series.forEach((stored: StoredSeries) => {
			stored.rows.shiftIndexes(from, by);
			stored.blanks = stored.blanks.map((index: number) => index >= from ? index + by : index);
		});
	}

	private _firstAndLastKey({ rows }: StoredSeries): { first: number; last: number } | undefined {
		return rows.length === 0 ? undefined : { first: this._keys[rows.indexAt(0)], last: this._keys[rows.indexAt(rows.length - 1)] };
	}

	private _getBaseIndex(): TimePointIndex | null {
		if (this._series.size === 0) {
			// if we have no data then 'reset' the base index to null
			return null;
		}

		let baseIndex = 0 as TimePointIndex;

		this._series.forEach(({ rows }: StoredSeries) => {
			if (rows.length !== 0) {
				baseIndex = Math.max(baseIndex, rows.indexAt(rows.length - 1)) as TimePointIndex;
			}
		});

		return baseIndex;
	}

	private _getUpdateResponse(updatedSeries: Series<SeriesType>, firstChangedPointIndex: number, info?: SeriesUpdateInfo): DataUpdateResponse {
		const dataUpdateResponse: DataUpdateResponse = this._emptyUpdateResponse();
		// a series that was set to [] (or removed) has nothing stored any more
		const updated = this._series.get(updatedSeries);

		if (firstChangedPointIndex !== -1) {
			this._series.forEach((stored: StoredSeries, series: Series<SeriesType>) => {
				dataUpdateResponse.series.set(series, { data: stored.rows, info: stored === updated ? info : undefined });
			});

			dataUpdateResponse.timeScale.points = this._points;
			dataUpdateResponse.timeScale.firstChangedPointIndex = firstChangedPointIndex as TimePointIndex;
		}

		if (updated === undefined || firstChangedPointIndex === -1) {
			dataUpdateResponse.series.set(updatedSeries, { data: updated?.rows ?? this._emptyRows(updatedSeries), info });
		}

		return dataUpdateResponse;
	}

	private _emptyUpdateResponse(): DataUpdateResponse {
		return {
			series: new Map(),
			timeScale: {
				baseIndex: this._getBaseIndex(),
			},
		};
	}
}
