import { useEffect, useState } from "react";
import { parseUnits } from "viem";
import { deployKit, fmt, issueInvoice, KINDS, MAX_SHARES, PAY_SYMBOL, short } from "../lib/chain";
import { fmtShares, shareUnit } from "../lib/shares";
import { Addr, Empty, Ico } from "../AppUi";
import { issuedSupply, type Ctx } from "./ctx";
import { day, fmtDate, SettleBadge, Term } from "./shared";
import { TOKEN } from "../lib/network";

const WKEY = "potkit.v18.wizard";

export function Issue({ c }: { c: Ctx }) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(WKEY) ?? "{}"); } catch { return {}; } })();
  const [kind, setKind] = useState<number>(0);
  const [note, setNote] = useState<string>(saved.note ?? "Invoice 042: content delivery");
  const [face, setFace] = useState<string>(saved.face ?? "1");
  const [due, setDue] = useState<string>(saved.due ?? new Date(Date.now() + 60 * 86400e3).toISOString().slice(0, 10));
  const [supply, setSupply] = useState<string>(saved.supply ?? "100");
  const [newId, setNewId] = useState(0); // the invoice this form just created
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => { localStorage.setItem(WKEY, JSON.stringify({ note, face, due, supply })); }, [note, face, due, supply]);

  const me = c.account.toLowerCase();
  const created = c.account ? c.rows.find((r) => r.id === newId && r.depositor.toLowerCase() === me) : undefined;
  const stepIdx = created ? 2 : reviewed ? 1 : 0; // Details → Review → Created
  const mine = c.account ? c.rows.filter((r) => r.depositor.toLowerCase() === me) : [];
  const needSetup = !c.addrs;
  const noteOk = note.trim().length > 0 && [...note.trim()].length <= 140;
  const faceOk = (() => { try { return /^\d+(\.\d+)?$/.test(face.trim()) && parseUnits(face.trim(), 18) > 0n; } catch { return false; } })();
  const supplyOk = /^\d+$/.test(supply.trim()) && BigInt(supply.trim()) >= 1n && BigInt(supply.trim()) <= MAX_SHARES;
  const dueOk = !due || new Date(`${due}T23:59:59`).getTime() > Date.now();
  const formOk = noteOk && faceOk && supplyOk && dueOk;
  const formError = !noteOk ? "Enter a short public note (1–140 characters)." : !supplyOk ? "Enter a whole number of shares from 1 to 1,000,000,000,000." : !faceOk ? `Enter a positive face value in ${TOKEN}.` : !dueOk ? "Choose a future due date." : "";
  const dueText = dueOk && due ? fmtDate(new Date(`${due}T12:00:00`)) : "";

  const restart = () => { setNewId(0); setReviewed(false); };
  const summary = <dl className="issue-summary"><div><dt>Face value</dt><dd>{faceOk ? `${face} ${PAY_SYMBOL}` : "—"}</dd></div><div><dt>Shares</dt><dd>{supplyOk ? supply : "—"}</dd></div><div><dt>Due</dt><dd>{dueText || "No due date"}</dd></div></dl>;

  return (
    <div className="issue">
      <section className="issue-intro"><div><p className="kicker">Stage 01 · Create</p><h1>Issue an invoice</h1><p>Describe the invoice, check it, and record it on-chain with its shares in one transaction.</p></div><span className="issue-chain-pill"><i /> Portaldot V3</span></section>
      {c.evmOnly && <p className="banner" role="status">Issuing is off for Portaldot Wallet. {c.evmOnly}.</p>}
      {needSetup && (
        <section className="card setup-card">
          <h2>Set up the contract</h2>
          <p className="muted">PotKit is one contract: invoice records, shares, settlement pool and market. One click, one transaction, once per deployment. Payments use native {TOKEN}, so there is no token to deploy.</p>
          <ol className="setup-steps">
            <li><span className="box">1</span><span>PotKit</span>
              <button className="btn sm primary" disabled={Boolean(c.busy) || Boolean(c.evmOnly)} title={c.evmOnly || undefined} onClick={() => { if (!c.account) { c.connect(); return; } if (c.gated) { c.switchNetwork(); return; } void c.run("deploy", async () => {
                const d = await deployKit(c.ready(), c.saveStep); c.note("Contract deployed", `PotKit ${short(d.kit)}`, d.hash);
              }); }}>{c.busy === "deploy" ? "Confirm in wallet…" : !c.account ? "Connect wallet" : c.gated ? "Switch network" : "Deploy"}</button></li>
          </ol>
        </section>
      )}

      <ol className="issue-steps" aria-label="Issue steps">{([["Details", "Note, face value, due date, shares · no signing"], ["Review", "Create it · 1 transaction"], ["Live", "Sell shares or send the pay link"]] as const).map(([t, d], i) => <li key={t} className={i === stepIdx ? "active" : i < stepIdx ? "done" : ""} aria-current={i === stepIdx ? "step" : undefined}><span className="issue-step-n">{i < stepIdx ? <Ico n="check" size={14} /> : i + 1}</span><span><b>{t}</b><small>{d}</small></span></li>)}</ol>
      <section className="wizard wizard-2" id="wizard">
        <div className="card wiz-main">
          {stepIdx === 0 && (
            <div className="wiz-pane">
              <h2>1 · Details</h2>
              <p className="issue-privacy"><b>Public on-chain record.</b> Anyone can read these details and see your address as the issuer. Do not include names, account numbers, invoice files or other sensitive personal data. PotKit records what you enter; it does not verify the underlying invoice.</p>
              <div className="row fields">
                <div><label htmlFor="w-kind">Kind</label><select id="w-kind" value={kind} onChange={(e) => setKind(Number(e.target.value))}>{KINDS.map((k, i) => <option key={k} value={i}>{k}</option>)}</select></div>
                <div className="field-grow"><label htmlFor="w-note">Note (1–140 chars)</label><input id="w-note" maxLength={140} value={note} aria-invalid={!noteOk} aria-describedby={!noteOk ? "w-note-error" : undefined} onChange={(e) => setNote(e.target.value)} />{!noteOk && <small id="w-note-error" className="field-error" role="alert">Enter a short public note (1–140 characters).</small>}</div>
              </div>
              <div className="row fields">
                <div><span className="lbl"><label htmlFor="w-face">Face value ({PAY_SYMBOL})</label><Term k="face" /></span><input id="w-face" inputMode="decimal" value={face} aria-invalid={!faceOk} aria-describedby={!faceOk ? "w-face-error" : undefined} onChange={(e) => setFace(e.target.value)} />{!faceOk && <small id="w-face-error" className="field-error" role="alert">Enter a positive face value in {TOKEN}, with at most 18 decimal places.</small>}</div>
                <div><label htmlFor="w-due">Due date</label><input id="w-due" type="date" value={due} aria-invalid={!dueOk} aria-describedby={!dueOk ? "w-due-error" : undefined} onChange={(e) => setDue(e.target.value)} />{!dueOk && <small id="w-due-error" className="field-error" role="alert">Choose a future due date, or leave it blank.</small>}</div>
                <div><span className="lbl"><label htmlFor="w-sup">Whole shares</label><Term k="share" /></span><input id="w-sup" inputMode="numeric" value={supply} aria-invalid={!supplyOk} aria-describedby={!supplyOk ? "w-sup-error" : undefined} onChange={(e) => setSupply(e.target.value)} />{!supplyOk && <small id="w-sup-error" className="field-error" role="alert">Use a whole number from 1 to 1,000,000,000,000.</small>}</div>
              </div>
              <div className="wiz-nav">
                <span className={formOk ? "issue-ready-mint" : "field-error"} role="status">{formOk ? <><i />Looks good</> : formError}</span>
                <button className="btn primary" disabled={!formOk} title={!formOk ? formError : undefined} onClick={() => setReviewed(true)}>Review <Ico n="arrow" /></button></div>
            </div>
          )}
          {stepIdx === 1 && (
            <div className="wiz-pane">
              <h2>2 · Review &amp; create</h2>
              <p className="muted">One transaction records the invoice and gives you all {supplyOk ? supply : ""} shares. After that anyone can pay it by sending exactly the face value.</p>
              <p className="irreversible" role="note"><b>Check before you create.</b> The note, face value, due date and number of shares cannot be changed afterwards. You can only remove the invoice (redeem it) while you hold every share, or after it is paid and every share is claimed.</p>
              <p className="muted">{note.trim()}</p>
              {summary}
              <div className="wiz-nav"><button className="btn" onClick={() => setReviewed(false)}>Back</button>
                <span className={formOk && !c.evmOnly ? "issue-ready-mint" : "field-error"} role="status">{c.evmOnly ? c.evmOnly : !c.addrs ? "Set up a PotKit deployment first." : formOk ? <><i />Ready to create</> : formError}</span>
                <button className="btn primary" disabled={Boolean(c.busy) || Boolean(c.evmOnly) || !formOk || (Boolean(c.account) && !c.addrs)} title={c.evmOnly || undefined} onClick={() => { if (!c.account) { c.connect(); return; } if (c.gated) { c.switchNetwork(); return; } void c.run("issue", async () => {
                  const d = due ? new Date(`${due}T23:59:59`) : undefined;
                  const out = await issueInvoice(c.ready(), c.addrs!.vault, { shares: supply, face, due: d, kind, note });
                  setNewId(out.id); setReviewed(false);
                  c.note("Invoice created", `#${out.id} · ${supply} shares · ${face} ${PAY_SYMBOL}${d ? ` due ${fmtDate(d)}` : ""}`, out.hash);
                }); }}>{c.busy === "issue" ? "Confirm in wallet…" : !c.account ? "Connect wallet" : c.gated ? "Switch network" : "Create invoice"}</button></div>
            </div>
          )}
          {stepIdx === 2 && created && (
            <div className="wiz-pane wiz-done">
              <span className="done-ico"><Ico n="check" size={22} /></span>
              <h2>Invoice #{created.id} is live</h2>
              <p className="muted">{fmtShares(created.supply)} {shareUnit(created.supply)}, {fmt(created.settle.faceValue, created.settle.decimals)} {created.settle.symbol} due{created.dueDate ? ` ${day(created.dueDate)}` : ""}. Sell shares for cash today, or send the debtor the pay link.</p>
              <div className="row">
                <button className="btn primary" onClick={() => c.setTab("trade", { sell: String(created.id) })}>List these shares on Trade <Ico n="arrow" /></button>
                <button className="btn" onClick={() => c.setTab("verify", { id: String(created.id) })}><Ico n="shield" /> Verify</button>
                <button className="btn" onClick={restart}><Ico n="mint" /> Issue another</button>
              </div>
            </div>
          )}
        </div>
        <aside className={`wiz-preview wiz-stage-${created ? "live" : "draft"}`} aria-label="Invoice preview" aria-live="polite">
          <header className="wiz-preview-head"><div><p className="kicker">Live preview</p><b>{created ? "Invoice is live on Portaldot" : "Your invoice"}</b></div><span className="wiz-preview-state"><i />{created ? "ON-CHAIN" : "DRAFT"}</span></header>
          <div className="issue-receipt" aria-label="Live invoice preview">
            <div className="ir-corner ir-tl" /><div className="ir-corner ir-tr" /><div className="ir-corner ir-bl" /><div className="ir-corner ir-br" />
            <div className="ir-meta"><span>POTKIT INVOICE · {KINDS[created?.kind ?? kind].toUpperCase()}</span><span>{created ? `#${created.id}` : "PREVIEW"}</span></div>
            <h2 className="h-sub">{created?.note || note || "Your invoice title"}</h2>
            <p className="ir-sub">Issuer-provided invoice record · Portaldot V3</p>
            <div className="ir-face"><strong>{created ? fmt(created.settle.faceValue, created.settle.decimals) : face || "—"}<i> {TOKEN}</i></strong><small>FACE VALUE</small></div>
            <dl className="ir-facts"><div><dt>DUE DATE</dt><dd>{created ? (created.dueDate ? day(created.dueDate) : "—") : dueText || "—"}</dd></div><div><dt>SHARES</dt><dd>{created ? fmtShares(issuedSupply(created)) : supply || "—"}</dd></div></dl>
            <div className="ir-foot"><span>{c.account ? short(c.account) : "ISSUER WALLET NOT CONNECTED"}</span><span className="ir-state"><i />{created ? "LIVE" : c.account ? "READY" : "DRAFT"}</span></div>
          </div>
        </aside>
      </section>

      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row" style={{ justifyContent: "space-between" }}><h2>My issued invoices <span className="muted">{mine.length}</span></h2><button className="btn sm" disabled={c.loading} onClick={() => void c.refresh()}>{c.loading ? "Refreshing…" : "Refresh"}</button></div>
        {!c.account ? <Empty icon="▤" title="Connect to see your invoices" body="Connect a wallet to view the invoices you issued." /> : c.loading && !mine.length ? <p className="muted" role="status">Loading your invoices…</p> : !mine.length ? <Empty icon="▤" title="No invoices yet" body="Use the form above to create your first invoice." /> : (
          <table className="rtable">
            <thead><tr><th scope="col">Invoice</th><th scope="col">Status</th><th scope="col" className="num">Face value</th><th scope="col" className="num">No longer yours</th><th scope="col">Next</th></tr></thead>
            <tbody>
              {mine.map((r) => {
                const bal = c.held.get(r.id) ?? 0n;
                const total = issuedSupply(r);
                const out = r.redeemed || total === 0n ? 0 : Number(((total - bal) * 1000n) / total) / 10;
                const next = r.redeemed ? "view" : r.settle.settled ? "done" : "live";
                return (
                  <tr key={r.id}>
                    <td data-label="Invoice"><b>#{r.id} · {KINDS[r.kind]}</b><span className="muted r-note">{r.note}</span></td>
                    <td data-label="Status"><div className="tags"><SettleBadge r={r} terms={false} /></div></td>
                    <td data-label="Face value" className="num">{r.settle.faceValue > 0n ? `${fmt(r.settle.faceValue, r.settle.decimals)} ${r.settle.symbol}` : <span className="muted">—</span>}</td>
                    <td data-label="No longer yours" className="num">{r.redeemed ? <span className="muted">—</span> : <><b>{out}%</b><span className="muted"> of {fmtShares(total)}</span></>}</td>
                    <td data-label="Next" className="acts"><div className="row">
                      {next === "view" && <button className="btn sm" onClick={() => c.setTab("verify", { id: String(r.id) })}>View <Ico n="arrow" /></button>}
                      {next === "live" && bal > 0n && <button className="btn sm" onClick={() => c.setTab("trade", { sell: String(r.id) })}>Sell</button>}
                      {next === "live" && <button className="btn sm" onClick={() => c.openPay(r.id)}>Settle</button>}
                      {next === "done" && ((c.claims.get(r.id) ?? 0n) > 0n ? <button className="btn sm" onClick={() => c.setTab("portfolio")}>Claim {fmt(c.claims.get(r.id) ?? 0n, 18)} {TOKEN}</button> : <button className="btn sm" onClick={() => c.setTab("portfolio")}>{r.supply === 0n ? "Redeem" : "Waiting for holders"}</button>)}
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
