/**
 * The warning and checkbox every save path shows before allowing a consumer
 * email domain (gmail.com, ...): the server refuses one unless the request
 * confirms it (src/lib/auth/consumer-email-domains.ts).
 */
export function ConsumerDomainConfirm({
  domains,
  checked,
  onCheckedChange,
}: {
  domains: string[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  if (domains.length === 0) return null;
  const list = domains.join(', ');
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p>
        {list} {domains.length > 1 ? 'are consumer email domains' : 'is a consumer email domain'}: anyone with an address
        there could sign in, not only your company.
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} className="h-4 w-4" />
        Allow anyone with an address on {list} to sign in
      </label>
    </div>
  );
}
