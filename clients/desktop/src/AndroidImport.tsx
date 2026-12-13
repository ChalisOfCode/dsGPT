import { useRef, useState } from "react";
import { androidImport, sourceZip } from "./androidPackage";
import type { DraftAttachment } from "./Attachments";

export function AndroidImport({busy,add,picking,error}:{
  busy:boolean; add:(file:DraftAttachment)=>void;
  picking:(value:boolean)=>void; error:(message:string)=>void;
}) {
  const input=useRef<HTMLInputElement>(null);
  const [result,setResult]=useState<Awaited<ReturnType<typeof androidImport>>>();
  const [selected,setSelected]=useState<string[]>([]);
  const [loading,setLoading]=useState(false);
  async function read(file:File){
    if(busy||loading)return;
    picking(true);setLoading(true);error("");setResult(undefined);setSelected([]);
    try{
      if(!/\.apkm?$/i.test(file.name)||file.size>268435456)throw Error("Choose an APK or APKM up to 256 MiB.");
      setResult(await androidImport(new Uint8Array(await file.arrayBuffer()),/\.apkm$/i.test(file.name)));
    }catch(e){error(String(e));}
    finally{picking(false);setLoading(false);}
  }
  return <div className="android-import">
    <input type="file" hidden accept=".apk,.apkm" ref={input} onChange={e=>{
      const file=e.target.files?.[0];e.target.value="";if(file)void read(file);
    }}/>
    <button type="button" disabled={busy||loading} onClick={()=>input.current?.click()}>
      {loading?"Reading package…":"Add Android package (.apk / .apkm)"}
    </button>
    {result&&<div>
      <p><strong>{result.pkg}</strong> · {result.parts} APK(s) · {result.editable.length} editable text assets</p>
      <details><summary>Preview inventory</summary><pre style={{maxHeight:230,overflow:"auto"}}>{result.report}</pre></details>
      {result.editable.length===0?<p>Inventory only. For code changes, attach your Android source ZIP under task options.</p>:
        <p>Select text assets to edit in a copy. The original app stays unchanged.</p>}
      {result.editable.map(f=><details key={f.name}>
        <summary><label><input type="checkbox" checked={selected.includes(f.name)} disabled={busy}
          onChange={e=>setSelected(e.target.checked?[...selected,f.name]:selected.filter(n=>n!==f.name))}/>
          {f.name}</label></summary><pre style={{maxHeight:160,overflow:"auto"}}>{f.text}</pre>
      </details>)}
      {!!result.skipped&&<p>{result.skipped} unsupported or oversized text entries skipped.</p>}
      <button type="button" disabled={busy} onClick={()=>{
        try{
          const files=[{name:"android-inventory.json",text:result.report},...result.editable.filter(f=>selected.includes(f.name))];
          add({name:"android-review.zip",text:"",original_base64:sourceZip(files)});
          setResult(undefined);
        }catch(e){error(String(e));}
      }}>Attach inventory{selected.length?" + "+selected.length+" selected":""}</button>
      <button type="button" onClick={()=>setResult(undefined)}>Cancel</button>
    </div>}
  </div>;
}
