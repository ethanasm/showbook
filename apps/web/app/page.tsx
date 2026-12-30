import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { Landing } from "./_landing/Landing";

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
export default async function RootPage() {
  if (await auth()) redirect("/home");
  return <Landing />;
}
