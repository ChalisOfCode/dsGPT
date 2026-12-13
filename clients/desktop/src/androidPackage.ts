// Read only selected entries; never extract package paths to the host.
const MB = 1048576;
const utf = new TextDecoder("utf-8", {fatal:true});
function check(ok:unknown, error="Malformed or unsupported Android package"): asserts ok {
  if(!ok) throw Error(error);
}
function view(b:Uint8Array) {
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  return [(p:number)=>v.getUint16(p,true),(p:number)=>v.getUint32(p,true)] as const;
}
const crcTable=Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
function crc(bytes:Uint8Array) {
  let n=-1;
  for(const c of bytes)n=(n>>>8)^crcTable[(n^c)&255];
  return (~n)>>>0;
}
type Budget={left:number; entries:number};
function zip(data:Uint8Array,budget:Budget) {
  const [w,u]=view(data);
  let end=data.length-22;
  while(end>=0 && end>=data.length-65557 && (u(end)!==0x06054b50 || end+22+w(end+20)!==data.length))end--;
  check(end>=0 && end>=data.length-65557 && !u(end+4) && w(end+8)===w(end+10),"Use an unencrypted ZIP-based APK or APKM.");
  let p=u(end+16);
  check(p+u(end+12)===end && u(end+12)<=12*MB);
  const files=new Map<string, (max:number)=>Promise<Uint8Array>>();
  for(let i=0;i<w(end+10);i++){
    check(--budget.entries>=0 && u(p)===0x02014b50 && !(w(p+8)&1));
    const method=w(p+10), hash=u(p+16), packed=u(p+20), size=u(p+24), len=w(p+28), off=u(p+42);
    check(len>0 && len<=1024);
    const name=utf.decode(data.subarray(p+46,p+46+len));
    check(!name.startsWith("/")&&!name.includes("\\")&&!name.includes("\0")&&!name.split("/").includes("..")&&!files.has(name),"Unsafe or duplicate ZIP entry.");
    p+=46+len+w(p+30)+w(p+32);
    files.set(name,async max=>{
      check(size<=max && (budget.left-=size)>=0,"Selected contents exceed the Android import limit.");
      check(u(off)===0x04034b50 && w(off+8)===method && w(off+26)===len && utf.decode(data.subarray(off+30,off+30+len))===name);
      const a=off+30+len+w(off+28);
      check(a+packed<=u(end+16));
      const src=data.subarray(a,a+packed);
      let out:Uint8Array;
      if(method===0) out=src;
      else {
        check(method===8);
        const reader=new Blob([src.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        out=new Uint8Array(size);
        let at=0;
        try {
          for(;;){
            const {done,value}=await reader.read();
            if(done) break;
            check(at+value.length<=size);
            out.set(value,at);at+=value.length;
          }
          check(at===size);
        } finally {await reader.cancel();}
      }
      check(out.length===size && crc(out)===hash,"Package entry checksum failed.");
      return out;
    });
  }
  check(p===end);
  return files;
}

function manifest(b:Uint8Array) {
  const [w,u]=view(b);
  check(u(0)===0x80003 && u(4)===b.length,"Expected a compiled Android manifest.");
  const strings:string[]=[];
  let total=0, pkg="",split="",version="",activities=0,services=0;
  const permissions=new Set<string>();
  for(let pos=8;pos<b.length;){
    const kind=w(pos),h=w(pos+2),n=u(pos+4),end=pos+n;
    check(h>=8&&h<=n&&end<=b.length);
    if(kind===1){
      const count=u(pos+8),base=u(pos+20),is8=u(pos+16)&256;
      check(!strings.length&&count<=100000&&h+4*count<=base&&base<=n);
      const decoder=new TextDecoder(is8?"utf-8":"utf-16le");
      for(let i=0;i<count;i++){
        let p=pos+base+u(pos+h+4*i),len;
        if(is8){
          p+=b[p]&128?2:1;
          len=b[p++];
          if(len&128)len=((len&127)<<8)+b[p++];
        }else{
          len=w(p);p+=2;
          if(len&32768){len=(len&32767)*65536+w(p);p+=2;}
          len*=2;
        }
        check(p+len<=end && (total+=len)<=8*MB);
        strings.push(decoder.decode(b.subarray(p,p+len)).slice(0,260));
      }
    }else if(kind===0x102){
      const tag=strings[u(pos+20)],step=w(pos+26),count=w(pos+28);
      let p=pos+16+w(pos+24);
      check(h===16&&tag&&step>=20&&count<=256&&p>=pos+36&&p+step*count<=end);
      const attrs=new Map<string,string>();
      for(let j=0;j<count;j++,p+=step){
        const key=strings[u(p+4)],raw=u(p+8),val=u(p+16),ns=u(p);
        if(ns!==0xffffffff&&strings[ns]!=="http://schemas.android.com/apk/res/android")continue;
        const value=raw!==0xffffffff?strings[raw]:b[p+15]===3?strings[val]:String(val);
        check(key&&value!==undefined);
        attrs.set(key,value);
      }
      if(tag==="manifest"){
        check(!pkg);
        pkg=attrs.get("package")||""; split=attrs.get("split")||""; version=attrs.get("versionCode")||"";
      }
      if(tag.startsWith("uses-permission"))permissions.add(attrs.get("name")||"?");
      if(tag==="activity")activities++;
      if(tag==="service")services++;
    }
    pos=end;
  }
  check(/^[a-zA-Z0-9_.]+$/.test(pkg)&&permissions.size<=2048);
  return {pkg,split,version,activities,services,permissions:[...permissions]};
}

export async function androidImport(data:Uint8Array, bundle:boolean) {
  check(data.length<=256*MB);
  const budget={left:512*MB,entries:120000};
  const parts=[];
  const editable:{name:string;text:string}[]=[];
  let skipped=0;
  async function part(bytes:Uint8Array) {
    const entries=zip(bytes,budget);
    const read=entries.get("AndroidManifest.xml");
    check(read,"An APK is missing AndroidManifest.xml.");
    const m=manifest(await read(6*MB));
    let dex=0,libs=0,resources=0;
    const abis=new Set<string>();
    for(const [name,load] of entries){
      if(/^classes\d*\.dex$/.test(name))dex++;
      if(name.startsWith("res/"))resources++;
      if(/^lib\/[\w-]+\/[^/]+\.so$/.test(name)){libs++;abis.add(name.split("/")[1]);}
      if(/^assets\/(?:[\w.-]+\/)*(?:help|about|credits|readme|welcome|changelog|privacy|license|strings|translations?)(?:[._-][\w-]+)?\.(?:txt|md|json)$/i.test(name)){
        if(editable.length>=24){skipped++;continue;}
        try{
          const text=utf.decode(await load(32768));
          if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)||!text.trim()||name.length>175)throw Error();
          editable.push({name:"copy/"+(m.split||"base")+"/"+name,text});
        }catch{skipped++;}
      }
    }
    check(/^[\w.-]{0,46}$/.test(m.split)&&![".",".."].includes(m.split));
    return {...m,dex,libs,resources,abis:[...abis].slice(0,16)};
  }
  if(bundle){
    const entries=[...zip(data,budget)].filter(([n])=>/\.apk$/i.test(n));
    check(entries.length>0&&entries.length<=128,"Expected 1–128 APK files in the APKM.");
    for(const [,read] of entries)parts.push(await part(await read(256*MB)));
  }else parts.push(await part(data));
  const base=parts.find(m=>!m.split);
  check(base && new Set(parts.map(m=>m.split)).size===parts.length,"Expected one base APK and distinct splits.");
  check(parts.every(m=>m.pkg===base.pkg&&m.version===base.version),"The app IDs or version codes differ.");
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data.buffer instanceof ArrayBuffer && data.byteLength===data.buffer.byteLength?data.buffer:data.slice())),b=>b.toString(16).padStart(2,"0")).join("");
  const report=JSON.stringify({sha256,parts,editable:editable.map(f=>f.name),skipped},null,2);
  check(new TextEncoder().encode(report).length<=65536,"Inventory exceeds 64 KiB.");
  return {report,editable,parts:parts.length,pkg:base.pkg,skipped};
}

// Stored UTF-8 source ZIP, consumed by the installed WorkInputs parser.
export function sourceZip(files:{name:string;text:string}[]) {
  const enc=new TextEncoder();
  const entries=files.map(f=>({name:enc.encode(f.name),body:enc.encode(f.text)}));
  const size=22+entries.reduce((s,f)=>s+76+2*f.name.length+f.body.length,0);
  check(size<=524288,"Select fewer assets. Work accepts 512 KiB per source ZIP.");
  const bytes=new Uint8Array(size),v=new DataView(bytes.buffer);
  let p=0;
  const small=(n:number)=>{v.setUint16(p,n,true);p+=2;};
  const big=(n:number)=>{v.setUint32(p,n,true);p+=4;};
  const put=(a:Uint8Array)=>{bytes.set(a,p);p+=a.length;};
  const offsets:number[]=[];
  function records(directory:boolean) {
    entries.forEach(({name,body},i)=>{
      if(!directory)offsets.push(p);
      big(directory?0x02014b50:0x04034b50);
      if(directory)small(20);
      small(20);small(2048);small(0);small(0);small(33);
      big(crc(body));big(body.length);big(body.length);small(name.length);small(0);
      if(directory){small(0);small(0);small(0);big(0);big(offsets[i]);}
      put(name);
      if(!directory)put(body);
    });
  }
  records(false);const start=p;records(true);const length=p-start;
  big(0x06054b50);big(0);small(files.length);small(files.length);big(length);big(start);small(0);
  let raw="";
  for(let i=0;i<size;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
