// `React` stays in scope for tsx's runtime transpiler; see DailyDigest.tsx.
import * as React from 'react';
export type _JsxAnchor = React.CSSProperties;
import { Body, Container, Head, Heading, Html, Link, Preview, Text } from '@react-email/components';

export interface RenewalProps {
  isTrial: boolean;
  /** Days, such as "Jan 13, 2027". */
  chargedOn: string;
  nextOn: string;
  /** Such as "£24.99", or "$24.99 plus tax". */
  price: string;
  /** Tax comes on top of the price, so the total isn't known yet. */
  plusTax: boolean;
  /** What was paid last time, with its tax. Only used when `plusTax`. */
  lastPaid: string | null;
  /** Against the last payment. Null when they can't be compared. */
  change: { before: string; by: string; up: boolean } | 'none' | null;
  manageUrl: string;
  accountEmail: string;
  contactEmail: string | null;
}

// Datebook light tokens (docs/specs/design-system.md), as in the other emails.
const text = { color: '#14151A', fontSize: '15px', lineHeight: '23px' };

function past({ isTrial, plusTax, lastPaid, change }: RenewalProps): string {
  if (isTrial) return 'You have paid nothing so far.';
  if (plusTax) return lastPaid ? `Your last payment was ${lastPaid}, tax included.` : '';
  if (change === 'none') return 'The price has not changed.';
  if (!change) return '';
  return `Your last payment was ${change.before}, so this is ${change.by} ${change.up ? 'more' : 'less'}.`;
}

/** Reminds a yearly subscriber of the next payment, and of how to stop it. */
export function Renewal(props: RenewalProps) {
  const { isTrial, chargedOn, nextOn, price, plusTax, manageUrl, accountEmail, contactEmail } = props;
  const title = isTrial
    ? `Your free trial ends and you pay ${price} on ${chargedOn}, unless you cancel`
    : `Your subscription renews and you pay ${price} on ${chargedOn}, unless you cancel`;
  return (
    <Html lang="en">
      <Head />
      <Preview>{`Cancel before ${chargedOn} and you pay nothing${isTrial ? '' : ' more'}.`}</Preview>
      <Body style={{ backgroundColor: '#F6F7F9', fontFamily: 'Helvetica, Arial, sans-serif' }}>
        <Container style={{ backgroundColor: '#FFFFFF', padding: '24px', maxWidth: '560px' }}>
          <Heading as="h1" style={{ ...text, fontSize: '22px', lineHeight: '28px' }}>
            {title}
          </Heading>
          <Text style={text}>
            {`That is ${price}${plusTax ? '' : ' in all'} for the next 12 months of Showbook, for the account ${accountEmail}. `}
            {past(props)}
            {` The payment after that is on ${nextOn}.`}
          </Text>
          <Text style={text}>
            {`To stop it, cancel before ${chargedOn}: `}
            <Link href={manageUrl}>open your subscription in Showbook</Link>
            {', then choose Manage subscription. You can use Showbook until that day, and your shows are kept.'}
          </Text>
          <Text style={text}>If you want to go on, you do not have to do anything.</Text>
          {contactEmail && <Text style={text}>{`Questions? Write to ${contactEmail}.`}</Text>}
        </Container>
      </Body>
    </Html>
  );
}
