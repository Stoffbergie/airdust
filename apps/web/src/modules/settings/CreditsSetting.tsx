// @effect-diagnostics globalFetch:off
import { useState } from "react";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { showFailure } from "../../window/notices.ts";

async function readLicences(): Promise<string> {
  const response = await fetch("/third-party-notices.txt");
  if (!response.ok) throw new Error(`The notices answered ${String(response.status)}`);
  return response.text();
}

/** Who made what Airdust uses, with the licence each of them asks to show. */
export function CreditsSetting() {
  const [licences, setLicences] = useState<string>();
  const toggle = () => {
    if (licences !== undefined) {
      setLicences(undefined);
      return;
    }
    readLicences().then(setLicences, (err: unknown) =>
      showFailure(err, "Could not open the licences"),
    );
  };
  return (
    <SettingGroup heading="Credits">
      <SettingRow
        name="Icons"
        detail="Reicon, with drawings from Solar Icons by 480 Design (CC BY 4.0) and Zappicon. Some are changed."
      >
        <ActionButton tone="soft" aria-expanded={licences !== undefined} onClick={toggle}>
          {licences === undefined ? "Licences" : "Hide licences"}
        </ActionButton>
      </SettingRow>
      {licences !== undefined && (
        <pre className="px-4 py-3 font-sans text-[12.5px] leading-[18px] whitespace-pre-wrap text-ink-secondary">
          {licences}
        </pre>
      )}
    </SettingGroup>
  );
}
