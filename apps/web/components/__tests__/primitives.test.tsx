import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Button } from '../design-system/Button';
import { Chip } from '../design-system/Chip';
import { Tag } from '../design-system/Tag';
import { Card } from '../design-system/Card';
import { Field, FieldInput } from '../design-system/Field';
import { DateTile } from '../design-system/DateTile';
import { KindTile } from '../design-system/KindTile';
import { Ticket } from '../design-system/Ticket';

afterEach(() => cleanup());

const css = readFileSync(
  path.resolve(__dirname, '..', 'design-system', 'datebook.css'),
  'utf8',
);

describe('Button', () => {
  it('renders a button with variant and size classes', () => {
    const { getByRole } = render(
      <Button variant="accent" size="sm">
        Add
      </Button>,
    );
    const el = getByRole('button', { name: 'Add' });
    assert.equal(el.getAttribute('type'), 'button');
    assert.match(el.className, /dbk-btn--accent/);
    assert.match(el.className, /dbk-btn--sm/);
  });

  it('defaults to the ink variant at md', () => {
    const { getByRole } = render(<Button>Go</Button>);
    assert.match(getByRole('button').className, /dbk-btn--ink/);
    assert.match(getByRole('button').className, /dbk-btn--md/);
  });

  it('renders a link when href is given', () => {
    const { getByRole } = render(
      <Button href="/add" variant="soft">
        Add a show
      </Button>,
    );
    assert.equal(getByRole('link', { name: 'Add a show' }).getAttribute('href'), '/add');
  });

  it('passes aria-label, data-testid, target, rel and onClick through to the link', () => {
    let clicks = 0;
    const { getByTestId } = render(
      <Button
        href="/x"
        aria-label="Open x"
        data-testid="lnk"
        target="_blank"
        rel="noopener"
        onClick={() => clicks++}
      >
        X
      </Button>,
    );
    const el = getByTestId('lnk');
    assert.equal(el.getAttribute('aria-label'), 'Open x');
    assert.equal(el.getAttribute('target'), '_blank');
    assert.equal(el.getAttribute('rel'), 'noopener');
    fireEvent.click(el);
    assert.equal(clicks, 1);
  });

  it('a disabled link is aria-disabled and does not fire onClick', () => {
    let clicks = 0;
    const { getByRole } = render(
      <Button href="/x" disabled onClick={() => clicks++}>
        X
      </Button>,
    );
    const el = getByRole('link');
    assert.equal(el.getAttribute('aria-disabled'), 'true');
    fireEvent.click(el);
    assert.equal(clicks, 0);
  });

  it('renders the icon before the label and forwards clicks', () => {
    let clicks = 0;
    const { getByRole } = render(
      <Button variant="danger" icon={<svg data-testid="ic" />} onClick={() => clicks++}>
        Delete
      </Button>,
    );
    const el = getByRole('button', { name: 'Delete' });
    assert.equal(el.firstElementChild?.getAttribute('data-testid'), 'ic');
    fireEvent.click(el);
    assert.equal(clicks, 1);
  });

  it('honours disabled', () => {
    let clicks = 0;
    const { getByRole } = render(
      <Button disabled onClick={() => clicks++}>
        No
      </Button>,
    );
    fireEvent.click(getByRole('button'));
    assert.equal(clicks, 0);
  });
});

describe('Chip', () => {
  it('reflects selected via aria-pressed and class, and shows a count', () => {
    let clicks = 0;
    const { getByRole, rerender } = render(
      <Chip selected={false} count={4} onClick={() => clicks++}>
        Concerts
      </Chip>,
    );
    const el = getByRole('button', { name: /Concerts/ });
    assert.equal(el.getAttribute('aria-pressed'), 'false');
    assert.match(el.textContent ?? '', /4/);
    fireEvent.click(el);
    assert.equal(clicks, 1);
    rerender(
      <Chip selected onClick={() => clicks++}>
        Concerts
      </Chip>,
    );
    assert.equal(getByRole('button').getAttribute('aria-pressed'), 'true');
    assert.match(getByRole('button').className, /dbk-chip--on/);
  });
});

describe('Tag', () => {
  it('uses the neutral tone by default', () => {
    const { getByText } = render(<Tag>Ticketed</Tag>);
    assert.match(getByText('Ticketed').className, /dbk-tag--neutral/);
  });

  it('supports positive and kind tones', () => {
    const { getByText } = render(
      <>
        <Tag tone="positive">Went</Tag>
        <Tag tone="comedy">Comedy</Tag>
      </>,
    );
    assert.match(getByText('Went').className, /dbk-tag--positive/);
    assert.match(getByText('Comedy').className, /dbk-tag--comedy/);
  });
});

describe('Card', () => {
  it('renders its children in a filled surface', () => {
    const { getByText } = render(<Card>Body</Card>);
    assert.match(getByText('Body').className, /dbk-card/);
  });
});

describe('Field', () => {
  it('labels the control and shows hint and error text', () => {
    const { getByLabelText, getByText } = render(
      <Field label="Seat" hint="Row and number" error="Required">
        <FieldInput />
      </Field>,
    );
    const input = getByLabelText('Seat');
    assert.equal(input.tagName, 'INPUT');
    assert.ok(getByText('Row and number'));
    assert.equal(getByText('Required').getAttribute('role'), 'alert');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
  });
});

describe('DateTile', () => {
  it('renders the month and day from an ISO date', () => {
    const { container } = render(<DateTile date="2026-01-24" kind="comedy" />);
    assert.equal(container.querySelector('.dbk-date__top')?.textContent, 'Jan');
    assert.equal(container.querySelector('.dbk-date__bottom')?.textContent, '24');
    assert.match(container.firstElementChild?.className ?? '', /dbk-tile--comedy/);
  });

  it('renders TBD and ? when the date is not set', () => {
    const { container, getByLabelText } = render(<DateTile date={null} kind="concert" tbd />);
    assert.equal(container.querySelector('.dbk-date__top')?.textContent, 'TBD');
    assert.equal(container.querySelector('.dbk-date__bottom')?.textContent, '?');
    assert.ok(getByLabelText('Date to be announced'));
  });

  it('supports the sm size', () => {
    const { container } = render(<DateTile date="2026-02-07" kind="concert" size="sm" />);
    assert.match(container.firstElementChild?.className ?? '', /dbk-tile--sm/);
  });
});

describe('KindTile', () => {
  it('shows the kind label in kind tint classes', () => {
    const { getByText } = render(<KindTile kind="theatre" size="md" />);
    const el = getByText('Theatre');
    assert.match(el.className, /dbk-tile--theatre/);
  });
});

describe('Ticket', () => {
  it('renders stub and body', () => {
    const { getByText } = render(
      <Ticket stub={<span>JAN 24</span>}>
        <p>Jeff Arcuri</p>
      </Ticket>,
    );
    assert.ok(getByText('JAN 24'));
    assert.ok(getByText('Jeff Arcuri'));
  });

  it('applies the stub width as a custom property', () => {
    const { container } = render(
      <Ticket stub="x" stubWidth={200}>
        y
      </Ticket>,
    );
    assert.match(
      (container.firstElementChild as HTMLElement).getAttribute('style') ?? '',
      /--ticket-stub-w:\s*200px/,
    );
  });

  it('keeps the accent fill under data-theme="dark"', () => {
    const { container } = render(
      <div data-theme="dark">
        <Ticket stub="a">b</Ticket>
      </div>,
    );
    assert.match(container.querySelector('.dbk-ticket')?.className ?? '', /dbk-ticket/);
    const rule = /\.dbk-ticket\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(rule, /background:\s*var\(--accent\)/);
    assert.match(rule, /color:\s*var\(--accent-text\)/);
    // No theme selector may repaint the ticket.
    assert.doesNotMatch(css, /\[data-theme[^\]]*\][^{]*\.dbk-ticket[^{]*\{/);
  });

  it('stacks below 600 of its own width via a container query', () => {
    assert.match(css, /container-type:\s*inline-size/);
    assert.match(css, /@container[^{]*\(max-width:\s*599px\)/);
  });
});

describe('datebook.css', () => {
  it('never hard-codes colours', () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(stripped, /#[0-9a-fA-F]{3,8}\b/);
  });
});
