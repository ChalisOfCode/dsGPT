import { expect, it } from "vitest";
import { androidImport, sourceZip } from "./androidPackage";
const bytes=(n:string)=>Uint8Array.from(atob(sourceZip([{name:n,text:"not an APK"}])),c=>c.charCodeAt(0));
it("rejects traversal before reading a bundle member",async()=>{
  await expect(androidImport(bytes("../base.apk"),true)).rejects.toThrow(/Unsafe/);
});
it("requires a compiled manifest for a standalone app",async()=>{
  await expect(androidImport(bytes("assets/help.txt"),false)).rejects.toThrow(/missing AndroidManifest/);
});
it("requires an APK inside a bundle",async()=>{
  await expect(androidImport(bytes("info.json"),true)).rejects.toThrow(/128 APK/);
});
it("enforces Work source size before export",()=>{
  expect(()=>sourceZip([{name:"x",text:"a".repeat(524288)}])).toThrow(/512 KiB/);
});
