import { expect, test } from "@playwright/test";
import { Playground } from "../e2e/playground.ts";
import { drop, LOGO, squares, filesOnDisk } from "../e2e/dropping.ts";
import { fromHash } from "../../src/studio/share.ts";

test("diagnosis of storage, the wheel and pasting from the OS",async({page},info)=>{
  const g=new Playground(page);
  const say=async title=>page.screenshot({path:info.outputPath(title+".png")});
  page.on("console",m=>{
    if(m.type()==="log")console.log("browser",m.text().slice(0,350));
    if(m.type()==="error")console.log("error",m.text().replaceAll(/https?:\/\/[^/]+\//g,"/").slice(-140));
  });
  await page.addInitScript(()=>{
    document.addEventListener("securitypolicyviolation",e=>console.log("policy",e.blockedURI,e.sourceFile.split("/").at(-1),e.lineNumber,e.columnNumber));
    document.addEventListener("wheel",e=>console.log("wheel",e.deltaMode,e.deltaY,e.wheelDeltaY,e.isTrusted),true);
    document.addEventListener("paste",e=>console.log("paste",e.isTrusted,e.clipboardData.types,e.clipboardData.files.length,e.clipboardData.items.length),true);
    const {put}=IDBObjectStore.prototype;
    IDBObjectStore.prototype.put=function(...args){
      try{
        const r=put.apply(this,args);
        r.addEventListener("error",()=>console.log("request",this.name,r.error?.name,r.error?.message));
        this.transaction.addEventListener("abort",()=>console.log("abort",this.name,this.transaction.error?.name,this.transaction.error?.message));
        return r;
      }catch(e){console.log("throw",this.name,e.name,e.message);throw e}
    };
  });
  await page.goto("/about");await page.locator("section[data-live]").first().waitFor();
  await expect.poll(()=>page.locator('main a[href^="/editor#s="]').count()).toBe(10);
  const hashes=await page.locator('main a[href^="/editor#s="]').evaluateAll(as=>as.map(a=>a.hash));
  const scripts=await Promise.all(hashes.map(async hash=>(await fromHash(hash)).script));
  console.log("distinct links",new Set(hashes).size,"scripts",new Set(scripts).size);
  await say("home");
  await g.open();await g.replaceScript("stool = cyl(150, 20)\n");await expect(g.partNames).toHaveText(["stool"]);
  const {x,y}=await g.middle();await page.mouse.move(x,y);await page.mouse.wheel(0,100);
  await drop(page,{name:"logo.svg",body:LOGO});
  await expect(g.partNames).toHaveText(["logo","stool"]);await g.cameraStops();await say("drop");
  console.log("files",await filesOnDisk(page));
  await page.getByRole("button",{name:/^Projects: /}).click();
  const list=page.getByRole("dialog",{name:"Projects"});
  await expect.soft(list.locator("img").first()).toBeVisible({timeout:5000});await say("projects");
  await list.getByRole("tab",{name:"Versions"}).click();await list.getByRole("listitem").first().waitFor();
  await expect.soft(list.locator("img").first()).toBeVisible({timeout:5000});await say("versions");
  await page.keyboard.press("Escape");
  await page.reload();await expect.soft(g.partNames).toHaveText(["logo","stool"],{timeout:5000});await say("reload");
  await g.message.waitFor();
  await g.message.evaluate((field,png)=>{
    const file=new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],"p.png",{type:"image/png"});
    const dt=new DataTransfer();dt.items.add(file);
    const data=new ClipboardEvent("paste",{clipboardData:dt}).clipboardData;
    console.log("simulated paste",dt.files.length,data.files.length,data.items.length);
    window.write=new Promise(resolve=>field.addEventListener("click",()=>navigator.clipboard.write([new ClipboardItem({"image/png":file})]).then(()=>resolve("ready"),e=>resolve(e.message)),{once:true}));
  },squares().toString("base64"));
  await g.message.click();console.log("clipboard",await page.evaluate(()=>window.write));
  await page.keyboard.press("Control+v");
  await expect.soft(page.getByRole("list",{name:"Pictures for this message"}).getByRole("img")).toHaveCount(1,{timeout:6000});
  await say("paste");
});
