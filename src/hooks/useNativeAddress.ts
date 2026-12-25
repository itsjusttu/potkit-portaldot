import { useEffect, useState } from "react";
import { transactionCount } from "../lib/chain";
import { nativeAddressOf } from "../lib/nodeRpc";

/** Someone else's 5… address, asked from the chain: undefined while reading, null when it is not certain. */
export function useNativeAddress(h160: string): string | null | undefined {
  const [found, setFound] = useState<{ of: string; address: string | null }>();
  useEffect(() => {
    if (!h160) return;
    let live = true;
    nativeAddressOf(h160, transactionCount).catch(() => null).then((address) => { if (live) setFound({ of: h160, address }); });
    return () => { live = false; };
  }, [h160]);
  return found && found.of === h160 ? found.address : undefined;
}
