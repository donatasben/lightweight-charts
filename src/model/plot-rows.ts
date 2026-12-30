import { PlotRow, PlotRowValue, PlotRowValueIndex } from './plot-data';
import { LinePlotRow } from './series-data';
import { TimePointIndex, TimeScalePoint } from './time-data';

/**
 * What a row holds besides its index, time and values: colours, customValues, the item of a custom series.
 * Typed, not a plain record: the release build renames the fields of internal types.
 */
export type PlotRowExtras = Partial<Omit<LinePlotRow, keyof Omit<PlotRow, 'customValues'>>>;

/**
 * The rows of one series, read by position. A row object is made only when somebody asks for one.
 */
export interface PlotRowsSource<TRow extends PlotRow = PlotRow> {
	readonly length: number;
	indexAt(position: number): TimePointIndex;
	valueAt(position: number, plot: PlotRowValueIndex): number;
	extrasAt(position: number): PlotRowExtras | undefined;
	rowAt(position: number): TRow;
	toArray(): readonly TRow[];
}

/**
 * Rows that already are objects (conflated data).
 */
export class ObjectPlotRows<TRow extends PlotRow> implements PlotRowsSource<TRow> {
	private readonly _rows: readonly TRow[];

	public constructor(rows: readonly TRow[]) {
		this._rows = rows;
	}

	public get length(): number {
		return this._rows.length;
	}

	public indexAt(position: number): TimePointIndex {
		return this._rows[position].index;
	}

	public valueAt(position: number, plot: PlotRowValueIndex): number {
		return this._rows[position].value[plot];
	}

	public extrasAt(position: number): PlotRowExtras | undefined {
		return this._rows[position] as PlotRowExtras;
	}

	public rowAt(position: number): TRow {
		return this._rows[position];
	}

	public toArray(): readonly TRow[] {
		return this._rows;
	}
}

/**
 * Rows as packed columns. A line point costs 4 bytes (its index) + 8 (its value, none when the caller's own array is used),
 * instead of ~230 as a row object + its entry in a map per time point.
 */
export class PackedPlotRows<TRow extends PlotRow = PlotRow> implements PlotRowsSource<TRow> {
	private _length: number;
	private _indexes: Int32Array;
	private _values: Float64Array;
	// 1 = one value per row (lines, histograms), 4 = open, high, low, close
	private readonly _valuesPerRow: 1 | 4;
	private _extras: (PlotRowExtras | undefined)[] | null;
	private readonly _points: () => readonly TimeScalePoint[];
	// the values belong to the caller of setPackedData: copied before the first write
	private _valuesBorrowed: boolean;

	public constructor(
		points: () => readonly TimeScalePoint[],
		valuesPerRow: 1 | 4,
		indexes: Int32Array = new Int32Array(0),
		values: Float64Array = new Float64Array(0),
		extras: (PlotRowExtras | undefined)[] | null = null,
		valuesBorrowed: boolean = false
	) {
		this._points = points;
		this._valuesPerRow = valuesPerRow;
		this._length = indexes.length;
		this._indexes = indexes;
		this._values = values;
		this._extras = extras;
		this._valuesBorrowed = valuesBorrowed;
	}

	public get length(): number {
		return this._length;
	}

	public indexAt(position: number): TimePointIndex {
		return this._indexes[position] as TimePointIndex;
	}

	public valueAt(position: number, plot: PlotRowValueIndex): number {
		return this._valuesPerRow === 1 ? this._values[position] : this._values[position * 4 + plot];
	}

	public extrasAt(position: number): PlotRowExtras | undefined {
		return this._extras === null ? undefined : this._extras[position];
	}

	public rowAt(position: number): TRow {
		const index = this._indexes[position] as TimePointIndex;
		const point = this._points()[index];
		const values = this._values;
		const start = position * this._valuesPerRow;
		const value: PlotRowValue = this._valuesPerRow === 1
			? [values[start], values[start], values[start], values[start]]
			: [values[start], values[start + 1], values[start + 2], values[start + 3]];
		const row: PlotRow = { index, time: point.time, value, originalTime: point.originalTime };
		const extras = this.extrasAt(position);
		return (extras === undefined ? row : Object.assign(row, extras)) as TRow;
	}

	public toArray(): readonly TRow[] {
		const result: TRow[] = new Array(this._length);
		for (let position = 0; position < this._length; position++) {
			result[position] = this.rowAt(position);
		}
		return result;
	}

	/**
	 * Position of the first row at or after the time point.
	 */
	public positionOf(index: TimePointIndex): number {
		return lowerBoundOfNumbers(this._indexes, this._length, index);
	}

	public set(position: number, value: PlotRowValue, extras: PlotRowExtras | undefined): void {
		this._ownValues();
		if (this._valuesPerRow === 1) {
			this._values[position] = value[PlotRowValueIndex.Close];
		} else {
			this._values.set(value, position * 4);
		}
		if (extras !== undefined && this._extras === null) {
			this._extras = new Array<PlotRowExtras | undefined>(this._length).fill(undefined);
		}
		if (this._extras !== null) {
			this._extras[position] = extras;
		}
	}

	public insert(position: number, index: TimePointIndex, value: PlotRowValue, extras: PlotRowExtras | undefined): void {
		this._reserve(this._length + 1);
		this._indexes.copyWithin(position + 1, position, this._length);
		this._values.copyWithin((position + 1) * this._valuesPerRow, position * this._valuesPerRow, this._length * this._valuesPerRow);
		if (this._extras !== null) {
			this._extras.splice(position, 0, undefined);
		}
		this._length++;
		this._indexes[position] = index;
		this.set(position, value, extras);
	}

	public remove(position: number): void {
		this._ownValues();
		this._indexes.copyWithin(position, position + 1, this._length);
		this._values.copyWithin(position * this._valuesPerRow, (position + 1) * this._valuesPerRow, this._length * this._valuesPerRow);
		if (this._extras !== null) {
			this._extras.splice(position, 1);
		}
		this._length--;
	}

	/**
	 * Follow the time points to their new indexes.
	 */
	public reindex(newIndexes: Int32Array): void {
		for (let position = 0; position < this._length; position++) {
			this._indexes[position] = newIndexes[this._indexes[position]];
		}
	}

	/**
	 * One time point came (+1) or went (-1) at `from`: move every index from there on.
	 */
	public shiftIndexes(from: TimePointIndex, by: 1 | -1): void {
		for (let position = this.positionOf(from); position < this._length; position++) {
			this._indexes[position] += by;
		}
	}

	private _ownValues(): void {
		if (this._valuesBorrowed) {
			this._values = this._values.slice();
			this._valuesBorrowed = false;
		}
	}

	private _reserve(length: number): void {
		if (length <= this._indexes.length && !this._valuesBorrowed) {
			return;
		}
		// live bars are appended one by one: some room, so not every new minute copies the whole series
		const capacity = Math.max(length, this._length + Math.max(64, this._length >> 4));
		const indexes = new Int32Array(capacity);
		indexes.set(this._indexes.subarray(0, this._length));
		const values = new Float64Array(capacity * this._valuesPerRow);
		values.set(this._values.subarray(0, this._length * this._valuesPerRow));
		this._indexes = indexes;
		this._values = values;
		this._valuesBorrowed = false;
	}
}

export function lowerBoundOfNumbers(sorted: ArrayLike<number>, length: number, value: number): number {
	let from = 0;
	let to = length;
	while (from < to) {
		const middle = (from + to) >> 1;
		if (sorted[middle] < value) {
			from = middle + 1;
		} else {
			to = middle;
		}
	}
	return from;
}
