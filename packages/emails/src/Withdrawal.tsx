// `React` stays in scope for tsx's runtime transpiler; see DailyDigest.tsx.
import * as React from 'react';
export type _JsxAnchor = React.CSSProperties;
import { Body, Container, Head, Heading, Html, Preview, Text } from '@react-email/components';

export interface WithdrawalProps {
  at: Date;
  /** Such as "€3.49". Null when nothing had been paid. */
  refund: string | null;
  accountEmail: string;
  /** Where to ask about it. */
  contactEmail: string | null;
}

// Datebook light tokens (docs/specs/design-system.md), as in the other emails.
const text = { color: '#14151A', fontSize: '15px', lineHeight: '23px' };

/** "Jan 13, 2027 at 9:05 AM UTC" */
function moment(at: Date): string {
  const day = at.toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
  const time = at.toLocaleTimeString('en-US', { timeStyle: 'short', timeZone: 'UTC' });
  return `${day} at ${time} UTC`;
}

/** Confirms that someone withdrew from their subscription. */
export function Withdrawal({ at, refund, accountEmail, contactEmail }: WithdrawalProps) {
  return (
    <Html lang="en">
      <Head />
      <Preview>You withdrew from your Showbook subscription.</Preview>
      <Body style={{ backgroundColor: '#F6F7F9', fontFamily: 'Helvetica, Arial, sans-serif' }}>
        <Container style={{ backgroundColor: '#FFFFFF', padding: '24px', maxWidth: '560px' }}>
          <Heading as="h1" style={{ ...text, fontSize: '22px', lineHeight: '28px' }}>
            You withdrew from your Showbook subscription
          </Heading>
          <Text style={text}>
            {`We received your withdrawal on ${moment(at)}, for the account ${accountEmail}. The subscription ended then, and nothing more will be charged.`}
          </Text>
          <Text style={text}>
            {refund
              ? `We refunded your last payment of ${refund} to the way you paid. It can take 5 to 10 business days to arrive.`
              : 'You had not been charged anything, so there is nothing to refund.'}
          </Text>
          <Text style={text}>Your shows are kept, and are back if you subscribe again.</Text>
          {contactEmail && <Text style={text}>{`Questions? Write to ${contactEmail}.`}</Text>}
        </Container>
      </Body>
    </Html>
  );
}
