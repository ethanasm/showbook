import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isDemoUserId } from "@showbook/shared";
import { child } from "@showbook/observability";
import { auth } from "@/auth";
import { flattenSearchParams, safeCallbackPath } from "@/lib/mcp-web";
import { signInErrorMessage } from "@/lib/sign-in-error";
import { Landing } from "./_landing/Landing";

const log = child({ component: "web.signin" });

const DESCRIPTION =
  "Showbook keeps track of the concerts, plays, comedy nights and festivals you go to.";

export const metadata: Metadata = {
  title: "Showbook",
  description: DESCRIPTION,
  // These replace the root layout's whole objects, picture included.
  openGraph: {
    title: "Showbook",
    description: DESCRIPTION,
    type: "website",
    siteName: "Showbook",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Showbook" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Showbook",
    description: DESCRIPTION,
    images: ["/og.png"],
  },
};

// Google checks this page before it shows Showbook's name on its sign-in
// screen: it must answer here without a redirect or a login, say what the app
// does and why it asks for Google data, and link to the privacy policy.
// https://support.google.com/cloud/answer/13807376
//
// It is also the sign-in screen: Auth.js sends people here with `?error=`, and
// pages that need an account with `?callbackUrl=`.
export default async function RootPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { error, callbackUrl } = flattenSearchParams(await searchParams);
  const redirectTo = safeCallbackPath(callbackUrl);

  const userId = (await auth())?.user?.id;
  // Connecting an AI assistant sends the demo account here for a real sign-in.
  const demoSigningIn = isDemoUserId(userId) && Boolean(error || callbackUrl);
  if (userId && !demoSigningIn) redirect(redirectTo);

  if (error === "AccessDenied") {
    // Anyone can type this address, so a fake denial is possible: acceptable noise.
    log.warn({ event: "auth.denied" }, "Sign-in denied by allowlist");
  }

  return <Landing redirectTo={redirectTo} errorText={signInErrorMessage(error)} />;
}
