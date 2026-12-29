import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, ExternalLink, ImagePlus, Package, Smartphone, Trash2, Upload } from "lucide-react";
import { api, type Device } from "@/api";
import { invoke } from "@/lib/bridge";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Item = { id: number; title: string; description: string; priceMinor: number; currency: string; condition: string; marketplace: string; transport: string; status: string; serial: string | null; remoteUrl: string | null; error: string | null };
type Op = "prepare" | "resume" | "publish" | "delete";

const MARKETS = [
  { id: "wallapop", label: "Wallapop", live: true },
  { id: "vinted", label: "Vinted", live: false },
  { id: "ebay", label: "eBay", live: false },
  { id: "olx", label: "OLX", live: false },
];
const CONDITIONS: Record<string, string> = { new: "New", like_new: "Like new", good: "Good", fair: "Fair", for_parts: "For parts" };
const STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground" },
  preparing: { label: "Preparing", tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  ready: { label: "Ready to publish", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  publishing: { label: "Publishing", tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  published: { label: "Live", tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  failed: { label: "Failed", tone: "bg-destructive/15 text-destructive" },
  uncertain: { label: "Check Wallapop", tone: "bg-orange-500/15 text-orange-700 dark:text-orange-400" },
  ended: { label: "Removed", tone: "bg-muted text-muted-foreground" },
};
const STEPS = ["Draft", "Prepared", "Live"];
const stepOf = (s: string) => (s === "published" || s === "ended" ? 2 : s === "ready" || s === "publishing" ? 1 : 0);
const field = "block h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const money = (minor: number, cur: string) => new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(minor / 100);

function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return <label className={cn("grid gap-1.5 text-sm font-medium", className)}>
    <span className="flex justify-between">{label}{hint && <span className="font-normal text-muted-foreground">{hint}</span>}</span>
    {children}
  </label>;
}

export default function SellingPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [market, setMarket] = useState("wallapop");
  const [devices, setDevices] = useState<Device[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState("all");

  async function load() {
    const [saved, phones] = await Promise.all([invoke<Item[]>("list_sale_items"), api.listDevices()]);
    setItems(saved); setDevices(phones);
  }
  useEffect(() => { load().catch((e: unknown) => setError(String(e))); }, []);
  useEffect(() => {
    if (!photo) { setPreview(null); return; }
    const url = URL.createObjectURL(photo); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function control(id: number, operation: Op) {
    setBusy(true); setError("");
    try { await invoke("control_sale_listing", { id, operation }); }
    catch (e) { setError(String(e)); }
    finally { await load().catch((e: unknown) => setError(String(e))); setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError("");
    try {
      if (!photo || photo.size > 8 * 1024 * 1024) throw new Error("Choose a PNG photo up to 8 MB");
      const id = await invoke<number>("create_sale_item", { draft: {
        serial: String(data.get("serial")), photoBytes: photo.size,
        title: String(data.get("title")), description: String(data.get("description")),
        priceMinor: Math.round(Number(data.get("price")) * 100), currency: String(data.get("currency")),
        condition: String(data.get("condition")), marketplace: market,
        transport: market === "ebay" ? String(data.get("transport")) : "phone",
      } });
      for (let offset = 0; offset < photo.size; offset += 384 * 1024) {
        const chunk = Array.from(new Uint8Array(await photo.slice(offset, offset + 384 * 1024).arrayBuffer()));
        await invoke("upload_sale_photo", { id, offset, data: chunk });
      }
      form.reset(); setPhoto(null); setTitle(""); await load();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }

  const phones = devices.filter((d) => d.state === "device");
  const titleMax = market === "wallapop" ? 50 : 200;
  const live = items.filter((i) => i.status === "published");
  const shown = items.filter((i) => filter === "all" || (filter === "live" ? i.status === "published" : i.status !== "published" && i.status !== "ended"));

  return <div className="mx-auto max-w-6xl space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Selling</h1>
        <p className="text-sm text-muted-foreground">List items on second-hand marketplaces from your phones.</p>
      </div>
      <div className="flex gap-6 text-sm">
        <Stat label="Listings" value={items.length} />
        <Stat label="Live" value={live.length} />
        <Stat label="Live value" value={live.length ? money(live.reduce((s, i) => s + i.priceMinor, 0), live[0].currency) : "—"} />
      </div>
    </header>

    {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

    <div className="grid items-start gap-6 lg:grid-cols-[400px_1fr]">
      <Card className="lg:sticky lg:top-6">
        <CardHeader><CardTitle>New listing</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={save} className="grid gap-4">
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
              {MARKETS.map((m) => <button key={m.id} type="button" onClick={() => setMarket(m.id)}
                className={cn("rounded-md px-2 py-1.5 text-sm font-medium transition-colors", market === m.id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {m.label}
              </button>)}
            </div>
            {!MARKETS.find((m) => m.id === market)?.live && <p className="text-xs text-muted-foreground">Saved as a draft. Publishing to this marketplace is coming soon.</p>}

            <label className={cn("relative flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 border-dashed text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/50", preview && "border-solid")}>
              {preview ? <img src={preview} alt="" className="absolute inset-0 size-full object-cover" /> : <><ImagePlus className="size-8" /><span>Add a photo</span><span className="text-xs">PNG, up to 8 MB</span></>}
              <input type="file" accept="image/png" required className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            </label>

            <Field label="Title" hint={`${title.length}/${titleMax}`}>
              <Input name="title" required maxLength={titleMax} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Nike Air Max 90, size 42" />
            </Field>
            <div className="grid grid-cols-[1fr_90px] gap-2">
              <Field label="Price"><Input name="price" type="number" min="0.01" step="0.01" required placeholder="0.00" /></Field>
              <Field label="Currency"><select name="currency" className={field}><option>EUR</option>{market !== "wallapop" && <><option>GBP</option><option>USD</option></>}</select></Field>
            </div>
            <Field label="Condition">
              <select name="condition" defaultValue="good" className={field}>{Object.entries(CONDITIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </Field>
            <Field label="Description">
              <textarea name="description" maxLength={market === "wallapop" ? 640 : 20000} placeholder="Size, brand, flaws, what's included…" className={cn(field, "h-auto min-h-24 py-2")} />
            </Field>
            <div className={cn("grid gap-2", market === "ebay" && "grid-cols-2")}>
              <Field label="Phone">
                <select name="serial" required className={field}>
                  <option value="">{phones.length ? "Choose a phone" : "No phone connected"}</option>
                  {phones.map((d) => <option key={d.serial} value={d.serial}>{d.name ?? d.model ?? d.serial}</option>)}
                </select>
              </Field>
              {market === "ebay" && <Field label="Route"><select name="transport" className={field}><option value="phone">Phone</option><option value="api">eBay API</option></select></Field>}
            </div>
            <Button disabled={busy} type="submit" size="lg"><Upload />{busy ? "Saving…" : "Save draft"}</Button>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Your listings</h2>
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
            {[["all", "All"], ["active", "In progress"], ["live", "Live"]].map(([v, l]) => <button key={v} onClick={() => setFilter(v)}
              className={cn("rounded-md px-3 py-1", filter === v ? "bg-background shadow-sm" : "text-muted-foreground")}>{l}</button>)}
          </div>
        </div>
        {shown.length === 0 && <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center text-sm text-muted-foreground">
          <Package className="size-8" />{items.length ? "Nothing here." : "No listings yet. Add your first item on the left."}
        </div>}
        {shown.map((item) => <Listing key={item.id} item={item} busy={busy} phone={devices.find((d) => d.serial === item.serial)} onRun={(op) => control(item.id, op)} />)}
      </section>
    </div>
  </div>;
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div><div className="text-xs text-muted-foreground">{label}</div><div className="text-lg font-semibold tabular-nums">{value}</div></div>;
}

function Listing({ item, busy, phone, onRun }: { item: Item; busy: boolean; phone?: Device; onRun: (op: Op) => void }) {
  const s = STATUS[item.status] ?? { label: item.status, tone: "bg-muted" };
  const step = stepOf(item.status);
  const automated = item.marketplace === "wallapop" && item.transport === "phone";
  const market = MARKETS.find((m) => m.id === item.marketplace)?.label ?? item.marketplace;
  return <Card className="gap-0 py-0">
    <CardContent className="space-y-4 p-4">
      <div className="flex items-start gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted"><Package className="size-6 text-muted-foreground" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-medium">{item.title}</h3>
            <Badge className={cn("border-0", s.tone)}>{s.label}</Badge>
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
            <span>{market}</span><span>{CONDITIONS[item.condition] ?? item.condition}</span>
            {phone && <span className="inline-flex items-center gap-1"><Smartphone className="size-3.5" />{phone.name ?? phone.model}</span>}
          </div>
          {item.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.description}</p>}
        </div>
        <div className="text-lg font-semibold tabular-nums">{money(item.priceMinor, item.currency)}</div>
      </div>

      {automated && item.status !== "ended" && <ol className="flex items-center gap-2 text-xs">
        {STEPS.map((label, i) => <li key={label} className="flex flex-1 items-center gap-2">
          <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border", i < step || (i === step && step === 2) ? "border-primary bg-primary text-primary-foreground" : i === step ? "border-primary text-primary" : "text-muted-foreground")}>
            {i < step || (i === step && step === 2) ? <Check className="size-3" /> : i + 1}
          </span>
          <span className={i <= step ? "font-medium" : "text-muted-foreground"}>{label}</span>
          {i < STEPS.length - 1 && <span className={cn("h-px flex-1", i < step ? "bg-primary" : "bg-border")} />}
        </li>)}
      </ol>}

      {item.error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{item.error}</p>}
      {item.status === "ready" && <p className="rounded-md bg-sky-500/10 px-3 py-2 text-sm">Check the listing on the phone (photo, category, price, account) before publishing. Shipping is off; set your location in Wallapop first.</p>}
      {item.status === "uncertain" && <p className="rounded-md bg-orange-500/10 px-3 py-2 text-sm">Check Wallapop before doing anything else. The last change may have gone through.</p>}

      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        {!automated ? <span className="text-sm text-muted-foreground">Draft only. Publishing to {market} is coming soon.</span> : <>
          {["draft", "failed", "ready"].includes(item.status) && <Button size="sm" variant={item.status === "ready" ? "outline" : "default"} disabled={busy} onClick={() => onRun("prepare")}><Smartphone />{item.status === "draft" ? "Prepare on phone" : "Prepare again"}</Button>}
          {item.status === "failed" && <Button size="sm" variant="outline" disabled={busy} onClick={() => onRun("resume")}>Finish preparation</Button>}
          {item.status === "ready" && <Button size="sm" disabled={busy} onClick={() => onRun("publish")}><Upload />Publish</Button>}
          {item.remoteUrl && <Button size="sm" variant="ghost" render={<a href={item.remoteUrl} target="_blank" rel="noreferrer" />}><ExternalLink />View</Button>}
          {item.remoteUrl && ["published", "uncertain"].includes(item.status) && <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" disabled={busy} onClick={() => onRun("delete")}><Trash2 />Remove</Button>}
        </>}
      </div>
    </CardContent>
  </Card>;
}
