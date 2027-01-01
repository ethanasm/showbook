/** What both pages that open Stripe's payment page say about it. */

export const STATEMENT_NOTE =
  "Payments are handled by Link, a Stripe company. Your statement will show LINK.COM.";
export const TOO_MANY = "You've opened this page many times. Try again in 10 minutes.";

/** Why it didn't open. */
export function checkoutRefusal(error: { message: string; data?: { code?: string } | null }): string {
  if (error.data?.code === "CONFLICT") return error.message;
  if (error.data?.code === "TOO_MANY_REQUESTS") return TOO_MANY;
  return "Couldn't open the payment page. Nothing was charged. Try again in a minute.";
}
