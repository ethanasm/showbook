import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  INSPECTOR_FULL_TOP_GAP,
  INSPECTOR_INSET,
  INSPECTOR_MEDIUM_MAX_WIDTH,
  INSPECTOR_PANEL_WIDTH,
  INSPECTOR_PEEK_HEIGHT,
  clampSheetHeight,
  closeOnHardwareBack,
  detentHeight,
  handleLabel,
  initialDetent,
  inspectorShape,
  nextDetent,
  panelMaxHeight,
  sheetAvailableHeight,
  snapDetent,
  stepDetent,
  visitsOrderLabel,
} from '../map-inspector';
import {
  PIN_MAX_DIAMETER,
  PIN_MIN_DIAMETER,
  pinColors,
  pinCountFontSize,
  pinDiameter,
  pinFootprint,
  pinShowsCount,
} from '../map-pin';
import { DARK_COLORS, LIGHT_COLORS, getKindColor } from '../theme-utils';
import { contrastRatio } from '../contrast';
import lightStyle from '../../app/(tabs)/map-style-light.json';
import darkStyle from '../../app/(tabs)/map-style-dark.json';

describe('inspectorShape', () => {
  it('is a full-width sheet on phone', () => {
    assert.deepEqual(inspectorShape('phone', 390), { kind: 'sheet', anchored: 'stretch' });
  });

  it('is a left card capped at 480 on medium', () => {
    assert.deepEqual(inspectorShape('medium', 820), {
      kind: 'sheet',
      anchored: 'left',
      width: INSPECTOR_MEDIUM_MAX_WIDTH,
      inset: INSPECTOR_INSET,
    });
    // Narrow medium windows (Split View at 678 is wide enough; 600 is the floor).
    const narrow = inspectorShape('medium', 500);
    assert.equal(narrow.kind === 'sheet' && narrow.anchored === 'left' && narrow.width, 468);
  });

  it('never goes negative on a zero-width medium map', () => {
    const s = inspectorShape('medium', Number.NaN);
    assert.equal(s.kind === 'sheet' && s.anchored === 'left' && s.width, 0);
  });

  it('is a 360 panel on tablet', () => {
    assert.deepEqual(inspectorShape('tablet', 1366), {
      kind: 'panel',
      width: INSPECTOR_PANEL_WIDTH,
      inset: INSPECTOR_INSET,
    });
  });
});

describe('available heights', () => {
  it('a stretched sheet uses the whole map height', () => {
    assert.equal(sheetAvailableHeight(inspectorShape('phone', 390), 600), 600);
  });

  it('a floating card keeps its inset top and bottom', () => {
    assert.equal(sheetAvailableHeight(inspectorShape('medium', 820), 900), 900 - 32);
    assert.equal(sheetAvailableHeight(inspectorShape('medium', 820), 10), 0);
  });

  it('a tablet panel stops short of the map edges', () => {
    assert.equal(panelMaxHeight(inspectorShape('tablet', 1366), 850), 850 - 32);
    assert.equal(panelMaxHeight(inspectorShape('phone', 390), 600), 600);
    assert.equal(panelMaxHeight(inspectorShape('tablet', 1366), -5), 0);
  });
});

describe('detents', () => {
  it('orders peek < half < full on a phone-sized map', () => {
    const peek = detentHeight('peek', 600);
    const half = detentHeight('half', 600);
    const full = detentHeight('full', 600);
    assert.equal(peek, INSPECTOR_PEEK_HEIGHT);
    assert.equal(half, 330);
    assert.equal(full, 600 - INSPECTOR_FULL_TOP_GAP);
    assert.ok(peek < half && half < full);
  });

  it('collapses sensibly on a tiny map', () => {
    assert.equal(detentHeight('peek', 80), 80);
    assert.equal(detentHeight('half', 80), 80);
    assert.equal(detentHeight('full', 80), 80);
    assert.equal(detentHeight('half', Number.NaN), 0);
  });

  it('opens aggregates full and single venues at half', () => {
    assert.equal(initialDetent(true), 'full');
    assert.equal(initialDetent(false), 'half');
  });

  it('cycles half, full, peek on tap', () => {
    assert.equal(nextDetent('half'), 'full');
    assert.equal(nextDetent('full'), 'peek');
    assert.equal(nextDetent('peek'), 'half');
  });

  it('steps one detent and stops at the ends', () => {
    assert.equal(stepDetent('peek', 'up'), 'half');
    assert.equal(stepDetent('half', 'up'), 'full');
    assert.equal(stepDetent('full', 'up'), 'full');
    assert.equal(stepDetent('full', 'down'), 'half');
    assert.equal(stepDetent('peek', 'down'), 'peek');
  });

  it('snaps a slow release to the nearest detent', () => {
    assert.equal(snapDetent(140, 0, 600), 'peek');
    assert.equal(snapDetent(300, 0, 600), 'half');
    assert.equal(snapDetent(520, 0, 600), 'full');
    assert.equal(snapDetent(Number.NaN, Number.NaN, 600), 'half');
  });

  it('snaps a flick one detent in its direction', () => {
    assert.equal(snapDetent(320, 1.2, 600), 'peek');
    assert.equal(snapDetent(340, -1.2, 600), 'full');
    assert.equal(snapDetent(560, 1.2, 600), 'half');
    assert.equal(snapDetent(140, -1.2, 600), 'half');
    assert.equal(snapDetent(100, 1.2, 600), 'peek');
    assert.equal(snapDetent(600, -1.2, 600), 'full');
  });

  it('clamps a live drag to the detent range', () => {
    assert.equal(clampSheetHeight(10, 600), INSPECTOR_PEEK_HEIGHT);
    assert.equal(clampSheetHeight(900, 600), 576);
    assert.equal(clampSheetHeight(400, 600), 400);
    assert.equal(clampSheetHeight(Number.NaN, 600), INSPECTOR_PEEK_HEIGHT);
  });

  it('names the handle for screen readers', () => {
    assert.equal(handleLabel('half'), 'Venue details at half height. Tap to show full height.');
    assert.equal(handleLabel('full'), 'Venue details at full height. Tap to show peek.');
    assert.equal(handleLabel('peek'), 'Venue details at peek. Tap to show half height.');
  });

  it('labels the visit order per layer', () => {
    assert.equal(visitsOrderLabel('past'), 'Newest first');
    assert.equal(visitsOrderLabel('all'), 'Earliest first');
    assert.equal(visitsOrderLabel('upcoming'), 'Earliest first');
    assert.equal(visitsOrderLabel('discoverable'), 'Earliest first');
  });
});

describe('pins', () => {
  it('grows with the count between the min and max diameter', () => {
    assert.equal(pinDiameter(1), PIN_MIN_DIAMETER);
    assert.equal(pinDiameter(6), 34);
    assert.equal(pinDiameter(500), PIN_MAX_DIAMETER);
    assert.equal(pinDiameter(Number.NaN), PIN_MIN_DIAMETER);
    assert.equal(pinDiameter(0), PIN_MIN_DIAMETER);
  });

  it('adds rings to the footprint', () => {
    assert.equal(pinFootprint(1, false), 26);
    assert.equal(pinFootprint(1, true), 34);
  });

  it('labels counts from two up, larger on big pins', () => {
    assert.equal(pinShowsCount(1), false);
    assert.equal(pinShowsCount(2), true);
    assert.equal(pinShowsCount(Number.NaN), false);
    assert.equal(pinCountFontSize(2), 12);
    assert.equal(pinCountFontSize(9), 14);
  });

  for (const [mode, colors] of [
    ['light', LIGHT_COLORS],
    ['dark', DARK_COLORS],
  ] as const) {
    for (const kind of ['concert', 'comedy', 'theatre', 'festival', 'sports', 'film', 'unknown', 'mystery']) {
      it(`${mode} ${kind}: the count clears 4.5:1 on the ink fill`, () => {
        const c = pinColors(kind, mode, colors.bg);
        assert.equal(c.label, colors.bg);
        assert.equal(c.ring, colors.bg);
        assert.ok(contrastRatio(c.label, c.fill) >= 4.5, `${c.label} on ${c.fill}`);
        // And the ring separates the pin from the map land colour.
        assert.ok(contrastRatio(c.fill, colors.surface) >= 3, `${c.fill} on ${colors.surface}`);
      });
    }
  }

  it('the solid kind colours would fail somewhere (why pins use ink)', () => {
    const failures = (['light', 'dark'] as const).flatMap((mode) => {
      const bg = mode === 'light' ? LIGHT_COLORS.bg : DARK_COLORS.bg;
      return ['concert', 'comedy', 'theatre', 'festival'].filter(
        (k) => contrastRatio(bg, getKindColor(k, mode)) < 4.5,
      );
    });
    assert.ok(failures.length > 0);
  });
});

type Rule = { featureType?: string; elementType?: string; stylers: { color?: string }[] };

function colorOf(style: Rule[], featureType: string | undefined, elementType: string): string | undefined {
  return style.find((r) => r.featureType === featureType && r.elementType === elementType)?.stylers[0]
    ?.color;
}

describe('map styles follow the Datebook tokens', () => {
  for (const [name, style, colors] of [
    ['light', lightStyle as Rule[], LIGHT_COLORS],
    ['dark', darkStyle as Rule[], DARK_COLORS],
  ] as const) {
    it(`${name}: land is surface, roads are the page bg`, () => {
      assert.equal(colorOf(style, undefined, 'geometry'), colors.surface);
      assert.equal(colorOf(style, undefined, 'labels.text.stroke'), colors.surface);
      assert.equal(colorOf(style, undefined, 'labels.text.fill'), colors.muted);
      assert.equal(colorOf(style, 'road', 'geometry'), colors.bg);
      assert.equal(colorOf(style, 'road.highway', 'geometry'), colors.ruleStrong);
      assert.equal(colorOf(style, 'administrative', 'geometry.stroke'), colors.ruleStrong);
      assert.equal(colorOf(style, 'water', 'labels.text.fill'), colors.faint);
    });

    it(`${name}: place labels stay readable on the land`, () => {
      const fill = colorOf(style, undefined, 'labels.text.fill')!;
      const land = colorOf(style, undefined, 'geometry')!;
      assert.ok(contrastRatio(fill, land) >= 4.5);
    });
  }

  it('water reads apart from land in both themes', () => {
    assert.equal(colorOf(lightStyle as Rule[], 'water', 'geometry'), LIGHT_COLORS.surfaceHover);
    assert.equal(colorOf(darkStyle as Rule[], 'water', 'geometry'), DARK_COLORS.bg);
  });
});

describe('closeOnHardwareBack', () => {
  function fakeBackHandler() {
    const handlers: Array<() => boolean | null | undefined> = [];
    return {
      handlers,
      addEventListener(_event: 'hardwareBackPress', handler: () => boolean | null | undefined) {
        handlers.push(handler);
        return {
          remove() {
            handlers.splice(handlers.indexOf(handler), 1);
          },
        };
      },
    };
  }

  it('closes the inspector and consumes the press on Android', () => {
    const back = fakeBackHandler();
    let closed = 0;
    const cleanup = closeOnHardwareBack('android', back, () => {
      closed += 1;
    });
    assert.equal(back.handlers.length, 1);
    assert.equal(back.handlers[0]!(), true);
    assert.equal(closed, 1);
    assert.equal(typeof cleanup, 'function');
  });

  it('stops listening when the screen blurs', () => {
    const back = fakeBackHandler();
    const cleanup = closeOnHardwareBack('android', back, () => {});
    cleanup!();
    assert.equal(back.handlers.length, 0);
  });

  it('does nothing off Android', () => {
    for (const os of ['ios', 'web']) {
      const back = fakeBackHandler();
      assert.equal(closeOnHardwareBack(os, back, () => {}), undefined);
      assert.equal(back.handlers.length, 0);
    }
  });
});
