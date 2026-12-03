// Shared building blocks for the architecture content on the homepage and the protocol spec in /docs.

export type Field = { name: string; value: string; bytes: number };

export const INTENT: Field[] = [
  { name: "Domain tag", value: "ASCII FALQON-INTENT\\0", bytes: 14 },
  { name: "Version", value: "2", bytes: 1 },
  { name: "Instruction", value: "1 · withdraw SOL, 2 · close vault", bytes: 1 },
  { name: "Deployment domain", value: "32 random bytes per deployment", bytes: 32 },
  { name: "Program ID", value: "the invoked program", bytes: 32 },
  { name: "Vault", value: "PDA address", bytes: 32 },
  { name: "Recipient", value: "destination address", bytes: 32 },
  { name: "Asset", value: "0 · native SOL", bytes: 1 },
  { name: "Amount", value: "u64 LE. Exact amount or minimum close proceeds", bytes: 8 },
  { name: "Nonce", value: "u64 LE, must match the vault", bytes: 8 },
  { name: "Last valid slot", value: "u64 LE, ≤ current + 450", bytes: 8 },
  { name: "Fee mode", value: "0 · external fee payer", bytes: 1 },
  { name: "Reimbursement", value: "u64 LE, always 0", bytes: 8 },
];

export const VAULT: Field[] = [
  { name: "Magic", value: "ASCII FALQON02", bytes: 8 },
  { name: "Nonce", value: "u64 LE, strictly increasing", bytes: 8 },
  { name: "Key fingerprint", value: "SHA-256 of the 897 B public key", bytes: 32 },
  { name: "Deployment domain", value: "must equal the program’s domain", bytes: 32 },
  { name: "Prepared public key", value: "Falcon-512 key in verifier form", bytes: 1024 },
];

export const WITHDRAW: Field[] = [
  { name: "Tag", value: "1", bytes: 1 },
  { name: "Amount", value: "u64", bytes: 8 },
  { name: "Nonce", value: "u64", bytes: 8 },
  { name: "Last valid slot", value: "u64", bytes: 8 },
  { name: "Falcon-512 signature", value: "fixed 666 B", bytes: 666 },
];

const total = (fields: Field[]) => fields.reduce((sum, field) => sum + field.bytes, 0);

export function ByteMap({ fields, label }: { fields: Field[]; label: string }) {
  let offset = 0;
  return <figure className="bytemap">
    <div className="bytemap-bar" aria-hidden="true">
      {fields.map((field, i) => <span key={field.name} className={`bytemap-cell bytemap-w${Math.min(6, Math.ceil(Math.log2(field.bytes + 1)))}`} data-tone={i % 2}>
        <b>{String(i + 1).padStart(2, "0")}</b>
      </span>)}
    </div>
    <div className="table-wrap" tabIndex={0} role="region" aria-label={label}>
      <table className="bytemap-table">
        <thead><tr><th scope="col">#</th><th scope="col">Field</th><th scope="col">Offset</th><th scope="col">Bytes</th><th scope="col">Value</th></tr></thead>
        <tbody>{fields.map((field, i) => {
          const row = <tr key={field.name}><td>{String(i + 1).padStart(2, "0")}</td><th scope="row">{field.name}</th><td>{offset}</td><td>{field.bytes}</td><td>{field.value}</td></tr>;
          offset += field.bytes;
          return row;
        })}</tbody>
        <tfoot><tr><td /><th scope="row">Total</th><td /><td>{total(fields).toLocaleString("en-US")}</td><td /></tr></tfoot>
      </table>
    </div>
  </figure>;
}

export function Meter({ label, used, limit, note }: { label: string; used: number; limit: number; note: string }) {
  const steps = Math.round((used / limit) * 40);
  return <div className="meter">
    <div className="meter-head"><span>{label}</span><span>{used.toLocaleString("en-US")} / {limit.toLocaleString("en-US")} B</span></div>
    <div className="meter-track" role="img" aria-label={`${label}: ${used} of ${limit} bytes`}>
      {Array.from({ length: 40 }, (_, i) => <i key={i} data-on={i < steps || undefined} />)}
    </div>
    <p>{note}</p>
  </div>;
}

