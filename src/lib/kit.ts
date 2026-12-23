// Is the loaded contract the one PotKit published? Pure, so it can be unit tested.
// "?kit=0x…" opens any contract that runs PotKit's code, but whoever deploys such a contract can write its storage and events in
// the constructor: issuers, paid invoices and listings can all be invented, and the code still matches byte for byte. Only the
// address tells them apart.

const same = (a: string, b: string) => a !== "" && a.trim().toLowerCase() === b.trim().toLowerCase();

/** `recorded` is the network table's address, `built` the one this build was made for (VITE_KIT) and `own` a contract this
 *  browser deployed itself with Issue → Deploy (nothing else writes it). */
export const isTrustedKit = (kit: string, known: { recorded: string; built: string; own: string }) =>
  same(kit, known.recorded) || same(kit, known.built) || same(kit, known.own);

export const NOT_OFFICIAL = "This is not the official PotKit contract, so buying and paying are switched off here.";
