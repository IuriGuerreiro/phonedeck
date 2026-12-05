import { useEffect, useState, type FormEvent } from "react";
import { api, type Device } from "@/api";
import { invoke } from "@/lib/bridge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Item = { id: number; title: string; description: string; priceMinor: number; currency: string; condition: string; marketplace: string; transport: string; status: string; serial: string | null; remoteUrl: string | null; error: string | null };

export default function SellingPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [market, setMarket] = useState("wallapop");
  const [devices, setDevices] = useState<Device[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  async function load() {
    const [saved, phones] = await Promise.all([invoke<Item[]>("list_sale_items"), api.listDevices()]);
    setItems(saved); setDevices(phones);
  }
  async function control(id: number, operation: "prepare" | "resume" | "publish" | "delete") {
    setBusy(true); setError("");
    try { await invoke("control_sale_listing", { id, operation }); }
    catch (e) { setError(String(e)); }
    finally { await load().catch((e: unknown) => setError(String(e))); setBusy(false); }
  }
  useEffect(() => { load().catch((e: unknown) => setError(String(e))); }, []);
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
        const data = Array.from(new Uint8Array(await photo.slice(offset, offset + 384 * 1024).arrayBuffer()));
        await invoke("upload_sale_photo", { id, offset, data });
      }
      form.reset(); setPhoto(null); await load();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold">Selling</h1><p className="text-muted-foreground">Create a draft, prepare it on your phone, review it, then publish. Wallapop phone automation is available in Portuguese and English. Use the Wallapop account already signed in on your phone.</p></div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <Card><CardHeader><CardTitle>Add an item</CardTitle></CardHeader><CardContent>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <label>Title<Input name="title" required maxLength={market === "wallapop" ? 50 : 200} /></label>
        <label>Phone<select name="serial" required className="block w-full rounded border p-2"><option value="">Choose a connected phone</option>{devices.filter(d => d.state === "device").map(d => <option key={d.serial} value={d.serial}>{d.name ?? d.model ?? d.serial}</option>)}</select></label>
        <label>Photo<Input type="file" accept="image/png" required onChange={e => setPhoto(e.target.files?.[0] ?? null)} /></label>
        <label>Price<Input name="price" type="number" min="0.01" step="0.01" required /></label>
        <label>Currency<select name="currency" className="block w-full rounded border p-2"><option>EUR</option>{market !== "wallapop" && <><option>GBP</option><option>USD</option></>}</select></label>
        <label>Condition<select name="condition" className="block w-full rounded border p-2"><option value="good">Good</option><option value="new">New</option><option value="like_new">Like new</option><option value="fair">Fair</option><option value="for_parts">For parts</option></select></label>
        <label>Marketplace<select value={market} onChange={e => setMarket(e.target.value)} className="block w-full rounded border p-2"><option value="ebay">eBay</option><option value="vinted">Vinted</option><option value="wallapop">Wallapop</option><option value="olx">OLX</option></select></label>
        <label>Publishing route<select name="transport" className="block w-full rounded border p-2"><option value="phone">Phone automation</option>{market === "ebay" && <option value="api">eBay API</option>}</select></label>
        <label className="sm:col-span-2">Description<textarea name="description" maxLength={market === "wallapop" ? 640 : 20000} className="block min-h-24 w-full rounded border p-2" /></label>
        <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save draft"}</Button>
      </form>
    </CardContent></Card>
    <div className="space-y-3">{items.length === 0 && <p>No items yet. Add your first item above.</p>}{items.map(item => <Card key={item.id}><CardContent className="pt-6"><h2 className="font-medium">{item.title}</h2><p>{new Intl.NumberFormat(undefined, { style: "currency", currency: item.currency }).format(item.priceMinor / 100)} · {item.marketplace} · {item.transport} · {item.status}</p><p className="whitespace-pre-wrap text-muted-foreground">{item.description}</p>
        {item.error && <p className="text-destructive">{item.error}</p>}
        {item.remoteUrl && <p className="break-all text-sm">{item.remoteUrl}</p>}
        {item.marketplace === "wallapop" && item.transport === "phone" ? <div className="mt-4 flex flex-wrap gap-2">
          <Button disabled={busy || !["draft", "failed", "ready"].includes(item.status)} onClick={() => control(item.id, "prepare")}>Prepare on phone</Button>
          {item.status === "failed" && <Button disabled={busy} onClick={() => control(item.id, "resume")}>Finish preparation</Button>}
          <Button disabled={busy || item.status !== "ready"} onClick={() => control(item.id, "publish")}>Publish listing</Button>
          <Button variant="destructive" disabled={busy || !item.remoteUrl || !["published", "uncertain"].includes(item.status)} onClick={() => control(item.id, "delete")}>Delete from Wallapop</Button>
        </div> : <p className="mt-2 text-sm text-muted-foreground">Draft only. Publishing for this marketplace is not connected yet.</p>}
        {item.status === "ready" && <p className="mt-2 text-sm">Review the photo, title, category, condition, price and account on the phone before publishing. Shipping will be off. Set your location in Wallapop first.</p>}
        {item.status === "published" && <p className="mt-2 text-sm">Submitted to Wallapop. It may still be under review.</p>}
        {item.status === "uncertain" && <p className="mt-2 text-sm">Check Wallapop before doing anything else. The last change may have succeeded.</p>}</CardContent></Card>)}</div>
  </div>;
}
