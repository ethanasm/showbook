"use client";

import { useRouter } from "next/navigation";
import { Smartphone } from "lucide-react";
import { IMPORT_LIST, WALLET_WORDS } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { backToForm, backToImports, fromImportList } from "@/lib/add-steps";
import { ImportFrame, Source } from "./ImportParts";

/** A browser can't open a Wallet pass, so this says how the phone app gets one. */
export function WalletGuidePage() {
  const router = useRouter();
  return (
    <ImportFrame
      testId="wallet-guide"
      title={WALLET_WORDS.title}
      intro={WALLET_WORDS.intro}
      back="Back"
      onBack={() => backToImports(router)}
      onClose={() => backToForm(router)}
      side={<Source icon={<Smartphone size={21} aria-hidden="true" />} title={WALLET_WORDS.source}>{WALLET_WORDS.sourceText}</Source>}
    >
      <h2 className="imp-choices__title">{WALLET_WORDS.share}</h2>
      <ol className="imp-steps">
        {WALLET_WORDS.steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      <hr className="imp-rule" />
      <p className="imp-small">{WALLET_WORDS.hidden}</p>
      <div className="imp-actions">
        <Button variant="soft" onClick={() => backToForm(router)}>{IMPORT_LIST.byHand}</Button>
        <Button variant="soft" onClick={() => router.replace(fromImportList("/add/email"))}>{WALLET_WORDS.email}</Button>
      </div>
    </ImportFrame>
  );
}
