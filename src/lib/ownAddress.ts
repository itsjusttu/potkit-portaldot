// The connected wallet's own 5… address. A Portaldot Wallet knows its account; for MetaMask, OKX and other EVM wallets it
// is the 0x address padded to 32 bytes. "" when it is not certain, and then no address is shown.
import { mappedAddress } from "./chain";
import { portaldotAccount } from "./portaldotWallet";
import { isPortaldot } from "./wallets";

export function ownNativeAddress(account: string): string {
  if (!account) return "";
  if (isPortaldot()) {
    const who = portaldotAccount();
    return who && who.h160.toLowerCase() === account.toLowerCase() ? who.ss58 : "";
  }
  try { return mappedAddress(account); } catch { return ""; }
}
