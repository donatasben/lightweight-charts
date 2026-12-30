/* eslint-disable @typescript-eslint/no-floating-promises */
import { expect } from 'chai';
import { describe, it } from 'node:test';

import { layoutOptionsDefaults } from '../../src/api/options/layout-options-defaults';
import { priceScaleOptionsDefaults } from '../../src/api/options/price-scale-options-defaults';
import { PriceFormatter } from '../../src/formatters/price-formatter';
import { ensureNotNull } from '../../src/helpers/assertions';
import { AutoscaleInfoImpl } from '../../src/model/autoscale-info-impl';
import { ColorParser } from '../../src/model/colors';
import { Time } from '../../src/model/horz-scale-behavior-time/types';
import { IPriceDataSource } from '../../src/model/iprice-data-source';
import { LocalizationOptions } from '../../src/model/localization-options';
import { PriceRangeImpl } from '../../src/model/price-range-impl';
import { PriceScale, PriceScaleMode } from '../../src/model/price-scale';
import { RangeImpl } from '../../src/model/range-impl';
import { TimePointIndex } from '../../src/model/time-data';

describe('PriceScale glide', () => {
	const setup = (mode: PriceScaleMode = PriceScaleMode.Normal) => {
		let range: PriceRangeImpl | null = new PriceRangeImpl(1, 2);
		const priceScale = new PriceScale('0', { ...priceScaleOptionsDefaults, mode }, layoutOptionsDefaults, {} as unknown as LocalizationOptions<Time>, new ColorParser([], new Map()));
		priceScale.setHeight(400);
		priceScale.addDataSource({
			visible: () => true,
			firstValue: () => ({ value: 1, timePoint: 0 }),
			autoscaleInfo: () => new AutoscaleInfoImpl(range, null),
			base: () => 100,
			zorder: () => 0,
			formatter: () => new PriceFormatter(100, 1),
		} as unknown as IPriceDataSource);
		const invalidate = () => priceScale.recalculatePriceRange(new RangeImpl(0 as TimePointIndex, 10 as TimePointIndex));
		const max = () => ensureNotNull(priceScale.priceRange()).maxValue();
		return {
			priceScale,
			max,
			setRange: (from: number, to: number) => {
				range = new PriceRangeImpl(from, to);
				invalidate();
			},
			clear: () => {
				range = null;
				invalidate();
			},
			frame: (time: number) => {
				priceScale.startGlideFrame(time);
				invalidate();
				max();
				// a second recalculation in the same frame does not move it further
				invalidate();
				const drawn = max();
				return { drawn, isGliding: priceScale.endGlideFrame() };
			},
		};
	};

	it('draws the first picture at its final range', () => {
		expect(setup().frame(0)).to.deep.equal({ drawn: 2, isGliding: false });
	});

	it('glides to a new range and ends exactly on it', () => {
		const { frame, setRange, max } = setup();
		frame(0);
		setRange(1, 4);
		expect(max()).to.be.equal(2, 'a read between frames gives what is on the screen');
		let time = 1000;
		let last = 2;
		let step = frame(time);
		while (step.isGliding && time < 3000) {
			expect(step.drawn).to.be.greaterThan(last);
			expect(step.drawn).to.be.lessThan(4);
			last = step.drawn;
			step = frame(time += 1000 / 60);
		}
		expect(step.drawn).to.be.equal(4);
		expect(time).to.be.within(1150, 1350);
	});

	it('takes the same time at any frame rate', () => {
		const drawnAfter100ms = (fps: number) => {
			const { frame, setRange } = setup();
			frame(0);
			setRange(1, 4);
			let drawn = 0;
			// the first step always counts as one 60 fps frame
			for (let i = 0; i <= fps / 10; i++) {
				drawn = frame(1000 + i * 1000 / fps).drawn;
			}
			return drawn;
		};
		expect(drawnAfter100ms(120)).to.be.closeTo(drawnAfter100ms(60), 1e-9);
	});

	it('jumps when the glide is skipped, by hand and in a changed log formula', () => {
		const { frame, setRange, priceScale } = setup();
		frame(0);
		setRange(1, 4);
		priceScale.skipGlide();
		expect(frame(1000)).to.deep.equal({ drawn: 4, isGliding: false });

		const log = setup(PriceScaleMode.Logarithmic);
		log.frame(0);
		log.setRange(0.00001, 0.00002);
		expect(log.frame(1000).isGliding).to.be.equal(false);
	});

	it('never asks for frames without an end', () => {
		const off = setup();
		off.frame(0);
		off.setRange(1, 4);
		expect(off.frame(1000).isGliding).to.be.equal(true);
		off.priceScale.setMode({ autoScale: false });
		off.priceScale.setPriceRange(new PriceRangeImpl(5, 6));
		off.priceScale.startGlideFrame(1016);
		expect(off.max()).to.be.equal(6);
		expect(off.priceScale.endGlideFrame()).to.be.equal(false);

		const cleared = setup();
		cleared.frame(0);
		cleared.setRange(1, 4);
		cleared.frame(1000);
		cleared.clear();
		expect(cleared.frame(1016).isGliding).to.be.equal(false);
	});
});
