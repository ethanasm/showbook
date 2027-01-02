"use client";

import { useState } from "react";
import { toast } from "sonner";
import { followLimitOf, followLimitWords } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { askFollowLimit, closeFollowLimit, useFollowLimit, type FollowLimitRequest } from "@/lib/follow-limit";
import "./alerts.css";

/** Which followed artist or venue gives way, when the plan has no room for one more. */
export function FollowLimitDialog() {
  const request = useFollowLimit();
  return request && <Choice key={request.limit.active.map((a) => a.id).join()} request={request} />;
}

function Choice({ request }: { request: FollowLimitRequest }) {
  const { limit, retry, onKept } = request;
  const words = followLimitWords(limit);
  const one = limit.active.length === 1;
  const [chosen, setChosen] = useState(one ? limit.active[0]!.id : null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  function keep() {
    if (pending) return;
    closeFollowLimit();
    onKept?.();
  }

  async function change() {
    if (!chosen || pending) return;
    setPending(true);
    setFailed(false);
    try {
      await retry(chosen);
      toast.success(words.changed);
      closeFollowLimit();
    } catch (err) {
      // Changed on another device meanwhile: ask again about what is there now.
      const now = followLimitOf(err);
      if (now) askFollowLimit({ ...request, limit: now });
      else setFailed(true);
      setPending(false);
    }
  }

  return (
    <Modal title={words.title} size="sm" onClose={keep}>
      <div className="al-form" data-testid="follow-limit">
        <p className="al-line">{words.text}</p>
        {!one && (
          <div role="radiogroup" aria-label={words.change} className="al-picks">
            {limit.active.map((each) => (
              <label key={each.id} className="al-pick">
                <input type="radio" name="replacing" checked={chosen === each.id} onChange={() => setChosen(each.id)} />
                {each.name}
              </label>
            ))}
          </div>
        )}
        {failed && (
          <p className="al-error" role="alert">
            {words.failed}
          </p>
        )}
        <Button variant="accent" className="al-main" disabled={pending || !chosen} onClick={() => void change()}>
          {words.change}
        </Button>
        <Button variant="soft" className="al-main" disabled={pending} onClick={keep}>
          {words.keep}
        </Button>
      </div>
    </Modal>
  );
}
