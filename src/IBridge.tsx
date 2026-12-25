import { useState } from "react";
import { short } from "./lib/chain";
import { ownNativeAddress } from "./lib/ownAddress";
import { Ico, toast } from "./AppUi";
import { TOKEN } from "./lib/network";

/** Portaldot's own bridge (mainnet only): WPOT on BNB Smart Chain to POT on Portaldot. It takes a 5… address as the recipient. */
const IBRIDGE_URL = "https://bridge.portaldot.dev";

/** The connected wallet's Portaldot receive address, with what to do with it on iBridge. */
export function FundWithIBridge({ account }: { account: string }) {
  const [copied, setCopied] = useState(false);
  const address = ownNativeAddress(account);
  if (!address) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); window.setTimeout(() => setCopied(false), 1300); }
    catch { toast({ kind: "err", title: "Copy failed", detail: address }); }
  };
  return (
    <div className="ibridge">
      <b>Fund with iBridge</b>
      <span className="ibridge-l">Portaldot receive address for <span className="mono">{short(account)}</span></span>
      <div className="ibridge-a">
        <code>{address}</code>
        <button type="button" className="btn sm" aria-label="Copy Portaldot receive address" onClick={() => void copy()}><Ico n={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}</button>
      </div>
      <p>On iBridge, choose BSC → Portaldot and paste this as the receive address. <b>Send a small amount first</b> and check that your {TOKEN} balance here went up before sending more.</p>
      <p>You need WPOT and a little BNB for gas on BNB Smart Chain. iBridge shows its fee before you send, transfers cannot be reversed, and PotKit does not run it.</p>
      <a className="btn sm" href={IBRIDGE_URL} target="_blank" rel="noreferrer">Open iBridge <Ico n="ext" size={13} /></a>
    </div>
  );
}
