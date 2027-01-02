import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  programsFrom, remindableSales, reminderChoices, saleCard as cardAt, saleCardStaysFor, saleMoment, zoneLetters, zoneWords,
  type SaleFacts, type SalesFacts,
} from '../sale-words';

const PT = 'America/Los_Angeles';
const NOW = new Date('2027-03-01T17:00:00Z');
const saleCard = (read: SalesFacts, now = NOW) => cardAt(read, now);
const sale = (over: Partial<SaleFacts> = {}): SaleFacts => ({
  id: 'presale', kind: 'presale', name: 'Member presale',
  startsAt: new Date('2027-03-03T18:00:00Z'), endsAt: new Date('2027-03-05T02:00:00Z'),
  state: 'upcoming', localTime: '20:00', timeZone: PT, url: null, movedFrom: null,
  ownProgram: false, reminder: false, minutesBefore: null, ...over,
});
const general = (over: Partial<SaleFacts> = {}) =>
  sale({ id: 'public', kind: 'public', name: null, startsAt: new Date('2027-03-05T18:00:00Z'), endsAt: null, ...over });
const facts = (over: Partial<SalesFacts> = {}): SalesFacts => ({
  sales: [sale(), general()], nextId: 'presale', checkedAt: new Date('2027-03-01T17:00:00Z'), delayed: false,
  offSale: false, officialUrl: 'https://tickets.example/north-coast', canRemind: true, muted: false, pushOn: true, ...over,
});

describe('the sale card', () => {
  it('leads with the next sale and folds the others away', () => {
    assert.deepEqual(saleCard(facts()), {
      title: 'Next sale',
      when: 'Mar 3 · 10 AM PT',
      lines: ['Member presale · Ends Mar 4 at 6 PM PT'],
      notes: [],
      main: 'remind',
      mainLabel: 'Remind me',
      resale: false,
      windows: [{ id: 'public', label: 'General sale', value: 'Mar 5 · 10 AM PT' }],
      windowsNote: 'All dates in 2027.',
    });
  });

  it('names a possible member match, and says who decides', () => {
    assert.ok(saleCard(facts({ sales: [sale({ ownProgram: true })] }))!.lines.includes(
      'Possible member match. The issuer checks eligibility.'));
  });

  it('gives a sale without an end its year', () => {
    assert.deepEqual(saleCard(facts({ nextId: 'public' }))!.lines, ['General sale · 2027']);
  });

  it('says a reminder is on, also for another of the sales', () => {
    for (const sales of [[sale({ reminder: true }), general()], [sale(), general({ reminder: true })]]) {
      const card = saleCard(facts({ sales }))!;
      assert.deepEqual([card.main, card.mainLabel], ['edit', 'Reminder on · Edit']);
    }
  });

  it('does not count a reminder that has been sent already', () => {
    const card = saleCard(facts({
      sales: [sale({ state: 'open', startsAt: '2027-02-28T18:00:00Z', reminder: true }), general()], nextId: 'public',
    }))!;
    assert.deepEqual([card.main, card.mainLabel], ['remind', 'Remind me']);
  });

  it('says when a reminder will not arrive, and why', () => {
    const notes = (over: Partial<SalesFacts>) => saleCard(facts({ sales: [sale({ reminder: true })], ...over }))!.notes;
    assert.deepEqual(notes({ muted: true }), [
      { kind: 'silent', title: 'Your reminder won’t arrive', text: 'This show is muted.' },
    ]);
    assert.match(notes({ pushOn: false })[0]!.text, /alert preferences/);
    assert.deepEqual(saleCard(facts({ muted: true }))!.notes, []);
  });

  it('moves on by itself when a sale opens or ends', () => {
    const read = facts({ sales: [sale({ movedFrom: '2027-03-02T18:00:00Z' }), general()] });
    assert.equal(saleCard(read, new Date('2027-03-03T17:59:00Z'))!.notes[0]!.kind, 'moved');
    const opened = saleCard(read, new Date('2027-03-03T18:00:00Z'))!;
    assert.deepEqual([opened.when, opened.notes, opened.windows[0]!.value], ['Mar 5 · 10 AM PT', [], 'Open until Mar 4 · 6 PM PT']);
    assert.equal(saleCard(read, new Date('2027-03-05T18:00:00Z'))!.title, 'Your watch');
    const gone = saleCard(facts({ sales: [sale()] }), new Date('2027-03-05T02:00:00Z'))!;
    assert.deepEqual([gone.title, gone.lines], ['Your watch', []]);

    assert.equal(saleCardStaysFor(read, new Date('2027-03-03T17:59:00Z')), 61_000);
    assert.equal(saleCardStaysFor(read, NOW), 86_401_000);
    assert.equal(saleCardStaysFor(read, new Date('2028-01-01T00:00:00Z')), false);
    assert.equal(saleCardStaysFor(undefined), false);
  });

  it('says when a sale moved, and that the reminder went with it', () => {
    const movedFrom = new Date('2027-03-03T18:00:00Z');
    const moved = (reminder: boolean) =>
      saleCard(facts({ sales: [sale({ startsAt: new Date('2027-03-03T20:00:00Z'), movedFrom, reminder })] }))!;
    assert.equal(moved(true).when, 'Mar 3 · 12 PM PT');
    assert.deepEqual(moved(true).notes, [
      { kind: 'moved', title: 'Sale moved from Mar 3 · 10 AM PT', text: 'Your reminder now follows the new time.' },
    ]);
    assert.doesNotMatch(moved(false).notes[0]!.text, /reminder/);
  });

  it('keeps what it knew when the source stops answering', () => {
    const card = saleCard(facts({ delayed: true }))!;
    assert.equal(card.when, 'Mar 3 · 10 AM PT');
    assert.deepEqual(card.notes, [{
      kind: 'delayed', title: 'Updates delayed',
      text: 'Last successful check · Mar 1, 9 AM PT. Your watch stays in place.',
    }]);
  });

  it('does not call an off-sale listing sold out', () => {
    const card = saleCard(facts({ sales: [], nextId: null, offSale: true }))!;
    assert.deepEqual([card.title, card.main, card.mainLabel], ['Currently off sale', 'official', 'Check official seller']);
    assert.doesNotMatch(JSON.stringify(card), /sold out/i);
    assert.equal(card.resale, false, 'it may never have been on sale');
    const ended = general({ state: 'ended', startsAt: '2027-02-01T18:00:00Z' });
    assert.equal(saleCard(facts({ sales: [ended], nextId: null, offSale: true }))!.resale, true);
    assert.equal(saleCard(facts({ sales: [], nextId: null, offSale: true, officialUrl: null }))!.main, null);
  });

  it('believes an off-sale listing over its published times, but not over a sale still to come', () => {
    const open = general({ state: 'open', startsAt: '2027-02-01T18:00:00Z' });
    const card = saleCard(facts({ sales: [open], nextId: 'public', offSale: true }))!;
    assert.deepEqual([card.title, card.windows, card.resale], ['Currently off sale', [], true]);
    assert.equal(saleCard(facts({ sales: [open, sale()], offSale: true }))!.title, 'Next sale');
    assert.equal(saleCard(facts({ sales: [open, sale()], offSale: true }))!.resale, false);
  });

  it('leads to the seller once a sale is open, or when no reminder can be set', () => {
    const open = saleCard(facts({ sales: [general({ state: 'open' })], nextId: 'public' }))!;
    assert.deepEqual([open.title, open.when, open.lines, open.main], ['Your watch', null, ['General sale open'], 'official']);
    assert.equal(saleCard(facts({ canRemind: false }))!.main, 'official');
    assert.equal(saleCard(facts({ sales: [], nextId: null }))!.title, 'Your watch');
    assert.equal(saleCard(facts({ canRemind: false, officialUrl: null }))!.main, null);
  });

  it('invents no time for a sale without one', () => {
    const card = saleCard(facts({ sales: [general({ startsAt: null, state: 'unknown' })], nextId: 'public' }))!;
    assert.equal(card.when, null);
    assert.deepEqual(card.lines, ['General sale · Time not announced']);
    assert.equal(card.main, 'remind');
  });

  it('describes the other sales as they are, and leaves out the ones that ended', () => {
    const { windows, windowsNote } = saleCard(facts({
      sales: [
        sale(),
        sale({ id: 'a', name: null, state: 'open' }),
        sale({ id: 'b', state: 'open', endsAt: null }),
        general({ id: 'c', startsAt: null, state: 'unknown' }),
        general({ id: 'd', startsAt: '2028-01-05T18:30:00Z' }),
        general({ id: 'e', state: 'ended' }),
      ],
    }))!;
    assert.deepEqual(windows.map((w) => `${w.label}: ${w.value}`), [
      'Presale: Open until Mar 4 · 6 PM PT', 'Member presale: Open now',
      'General sale: Time not announced', 'General sale: Jan 5 · 10:30 AM PT',
    ]);
    assert.equal(windowsNote, null);
  });

  it('is not shown when nothing is known', () => {
    assert.equal(saleCard(facts({ sales: [], nextId: null, officialUrl: null })), null);
  });
});

describe('zones', () => {
  it('says PT the year round, and keeps what it cannot shorten', () => {
    assert.equal(zoneLetters(new Date('2027-01-01T00:00:00Z'), PT), 'PT');
    assert.equal(zoneLetters(new Date('2027-07-01T00:00:00Z'), 'America/New_York'), 'ET');
    assert.equal(zoneLetters(new Date('2027-07-01T00:00:00Z'), 'Etc/UTC'), 'UTC');
    assert.equal(zoneWords(PT), 'Pacific time');
    // An hour off Denver in summer.
    assert.equal(zoneLetters(new Date('2027-07-01T00:00:00Z'), 'America/Phoenix'), 'MST');
    assert.equal(zoneLetters(new Date('2027-07-01T00:00:00Z'), 'America/Denver'), 'MT');
    assert.equal(zoneWords('America/Phoenix'), 'Mountain Standard Time');
    // Summer time is longer than half a year.
    for (const month of ['03-20', '04-15', '10-01', '10-30']) assert.equal(zoneLetters(new Date(`2027-${month}T12:00:00Z`), PT), 'PT', month);
    assert.equal(zoneWords(PT, new Date('2027-04-15T12:00:00Z')), 'Pacific time');
    assert.match(saleMoment('2027-03-03T18:00:00Z', 'Not/AZone'), /^Mar \d · /);
  });
});

describe('setting a reminder', () => {
  const now = new Date('2027-03-03T17:30:00Z');
  it('offers only what is still ahead, and what is already set', () => {
    const choice = (over: Partial<SaleFacts>, at = now) => {
      const { options, selected } = reminderChoices(sale(over), at);
      return [options.map((o) => o.value), selected];
    };
    assert.deepEqual(choice({}), [[15], 15]);
    assert.deepEqual(choice({ minutesBefore: 1440 }), [[15, 1440], 1440]);
    assert.deepEqual(choice({}, new Date('2027-03-01T00:00:00Z')), [[15, 60, 1440], 60]);
    assert.deepEqual(choice({ startsAt: null }), [[15, 60, 1440], 60]);
    assert.deepEqual(choice({}, new Date('2027-03-03T17:50:00Z')), [[15], 15]);
  });

  it('only for sales that have not opened', () => {
    const sales = [sale(), general({ state: 'open' }), general({ id: 'x', state: 'unknown' }), general({ id: 'y', state: 'ended' })];
    assert.deepEqual(remindableSales(sales).map((s) => s.id), ['presale', 'x']);
  });

  it('reads program names from one line', () => {
    assert.deepEqual(programsFrom(' Member  Club, , Card X,member club '), ['Member Club', 'Card X']);
    assert.deepEqual(programsFrom(''), []);
  });
});
