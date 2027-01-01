import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { Playground } from "../e2e/playground.ts";
import { holdAt, squares, filesOnDisk } from "../e2e/dropping.ts";
import { pose } from "../e2e/wheel.ts";
import { CHANNEL, Sheet, scene } from "../e2e/sheet.ts";
import { Footage } from "../e2e/footage.ts";
import { Picture } from "../e2e/picture.ts";
import { DEMOS } from "../../src/demo/demos.ts";

const button = (page, name) => page.getByRole("button", { name, exact:true }).first();
const BOX = 'units("mm")\nplate = box(30, 20, 10)\n';
const keys = async (p,...list) => { for(const key of list) await p.keyboard.press(key) };
const clean = message => message.replace(/https?:\/\/[^\s)]+/g,"(page)").slice(0,300);
const visit = (name, walk) => test(name, async ({page:p, context, browser}, info) => {
  const errors=[];
  const watch = page => {
    page.on("pageerror",e=>errors.push(clean(e.message)));
    page.on("console",m=>{ if(m.type()==="error") errors.push(clean(m.text())) });
  };
  watch(p);
  context.on("page",watch);
  const g = new Playground(p);
  const step = async (title,act,page=p) => {
    const before=info.errors.length;
    try {await act()} catch(e) {expect.soft(clean(e.message),title).toBe("")}
    await page.screenshot({path:info.outputPath(title+".png"),timeout:10000}).catch(e=>console.log("capture",clean(e.message)));
    console.log("VISIT", name,title,info.errors.length===before?"OK":"FAIL");
  };
  try{await walk(p,g,step,browser)} finally {
    console.log("CONSOLE",name,JSON.stringify(errors.slice(0,5)));
    expect.soft(errors).toEqual([]);
  }
});

visit("landing",async (p,g,step) => {
  await p.goto("/about");
  await step("lamp",async()=>{
    await expect(p).toHaveTitle("Alchemesh - 3D models from short scripts");
    await p.locator("section[data-live]").first().waitFor({timeout:30000});
    for(const a of await p.locator("a[data-object]").all()) await a.hover();
  });
  let i=0;
  for(const el of await p.locator("main h2, main footer").all()) await step("section-"+(++i),async()=>{
    await el.scrollIntoViewIfNeeded();await g.cameraStops();
    console.log("heading",(await el.innerText()).slice(0,50));
  });
  const urls=await p.locator('main a[href^="/editor"]').evaluateAll(as=>[...new Set(as.map(a=>a.href))]);
  expect.soft(urls).toHaveLength(9);
  for(const [i,url] of urls.entries()) await step("link-"+i,async()=>{
    const dest=new URL(url);
    expect(dest.origin).toBe(new URL(p.url()).origin);
    if(!i) await p.locator('main a[href="/editor"]').last().click();
    else await p.goto(url);
    await expect(p).toHaveTitle("Alchemesh");
    await g.parts.first().waitFor({timeout:20000});
    if(dest.hash) expect.soft(new URL(p.url()).hash===dest.hash).toBeTruthy();
    if(dest.search) await expect.soft(p.getByText("Scripted demo, not written by Claude")).toBeVisible();
    console.log("link",i,(await g.partNames.allTextContents()).slice(0,4));
  });
});

visit("view",async (p,g,step) => {
  await step("open",async()=>{await g.open();await expect(g.parts).toHaveCount(5);await g.cameraStops()});
  let last;
  for (const name of ["Material","Wireframe","Solid"]) await step(name,async()=>{
    const mode=p.getByRole("radio",{name,exact:true});await mode.click();await expect(mode).toBeChecked();
    await g.cameraStops();const now=await Picture.take(p);
    if(last) expect.soft(now.apart(last,10)).toBeGreaterThan(1);
    last=now;
  });
  await g.work(BOX,"plate");
  const {x,y}=await g.middle();
  let prev=await pose(p);
  for(const kind of ["orbit","pan","lines","pixels","pinch","native"]) await step(kind,async()=>{
    await p.mouse.move(x,y);
    if(["orbit","pan"].includes(kind)){
      if(kind==="pan")await p.keyboard.down("Shift");
      await p.mouse.down({button:"middle"});await p.mouse.move(x+68,y+38,{steps:5});await p.mouse.up({button:"middle"});
      if(kind==="pan")await p.keyboard.up("Shift");
    } else if(kind==="native")await p.mouse.wheel(0,100);
    else await p.evaluate(({x,y,kind})=>{
      const e=new WheelEvent("wheel",{clientX:x,clientY:y,bubbles:true,cancelable:true,deltaMode:kind==="lines"?1:0,deltaY:kind==="lines"?3:kind==="pixels"?-100:-12,ctrlKey:kind==="pinch"});
      // The old property cannot be set in the constructor in Firefox.
      Object.defineProperty(e,"wheelDeltaY",{value:kind==="lines"?-120:120});
      document.elementFromPoint(x,y).dispatchEvent(e);
    },{x,y,kind});
    await g.cameraStops();
    const now=await pose(p);
    const factor=now.distance/prev.distance;
    console.log(kind,JSON.stringify(now),factor);
    if(kind==="orbit")expect.soft(now.yaw).not.toEqual(prev.yaw);
    else if(kind==="pan")expect.soft(now.target).not.toEqual(prev.target);
    else if(kind!=="native")expect.soft(factor).toBeCloseTo(kind==="lines"?1.2:kind==="pixels"?1/1.2:Math.exp(-12*.012),3);
    prev=now;
  });
});

visit("hands",async (p,g,step)=>{
  await g.open();
  await g.work(BOX,"plate");
  for(const [key,n,pattern] of [["g","3",/move\(/],["r","9",/rot\(/],["s","2",/20 × 20|30 × 20 × 20/]]) await step(key,async()=>{
    await keys(p,key,"z",n,"Enter");
    await expect.soft(key==="s"?g.properties:g.script).toContainText(pattern);
    await keys(p,"Control+z");await expect.soft(g.script).toContainText("plate = box(30, 20, 10)");
  });
  await step("move",async()=>{
    await g.fit("1");const {x,y,height}=await g.middle();
    await p.mouse.move(x+height*.12,y);await p.mouse.down();await p.mouse.move(x+height*.12+40,y+25,{steps:5});await p.mouse.up();
    await expect(g.script).toContainText(/move\(/);await keys(p,"Control+z");
  });
  await step("rotate-scale",async()=>{
    await g.work(BOX.trimEnd()+" | move(0, 0, 5)\n","plate");await g.fit("7");const {x,y}=await g.middle();
    const a=await p.locator(".pull").boundingBox(),dx=a.x+a.width/2-x,dy=a.y+a.height/2-y;
    await p.mouse.move(x+dx,y+dy);await p.mouse.down();
    await p.mouse.move(x+(dx+dy)*1.5/Math.SQRT2,y+(dy-dx)*1.5/Math.SQRT2,{steps:6});await p.mouse.up();
    await expect.soft(g.script).toContainText(/box\(45, 30, 15\).*rot\(0, 0, 45\)/);
    await keys(p,"Control+z","Control+Shift+z");await expect.soft(g.script).toContainText("rot(");await keys(p,"Control+z");
  });
  await step("side",async()=>{
    await g.work('units("mm")\nblock = box(60, 40, 10, z0=0)\n',"block");await g.fit("7");
    const {x,y}=await g.middle();await p.mouse.click(x+70,y+45);await g.properties.getByLabel("Pull",{exact:true}).waitFor();await g.fit("1");
    const a=await p.locator(".side-arrow").boundingBox();await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();await p.mouse.move(a.x+30,a.y-90,{steps:6});await p.mouse.up();
    await expect(g.script).not.toContainText("40, 10,");
  });
  await step("edge",async()=>{
    await g.work('units("mm")\nrim = box(60, 40, 10) | cut(cyl(8, 20) | move(15, 0, 0))\n',"rim");await g.fit("7");
    const {x,y}=await g.middle();const scale=(await p.locator(".viewport canvas").boundingBox()).width*.896/60;
    await p.mouse.click(x+15*scale,y-8.3*scale);
    await expect(g.properties.getByRole("heading")).toHaveText("rim cut edge");
    await g.properties.getByLabel("Chamfer",{exact:true}).fill("1");await keys(p,"Enter");await expect(g.script).toContainText("bevel(");
  });
});

visit("edits",async (p,g,step) => {
  await g.open();
  await g.replaceScript('units("mm")\nwide = 30\nblock = box(wide, 20, 10)\n');await expect(g.partNames).toHaveText(["block"]);
  await step("number",async()=>{
    await button(p,"Numbers").click();const f=await p.getByRole("textbox",{name:"wide",exact:true}).boundingBox();
    await p.mouse.move(f.x+15,f.y+8);await p.mouse.down();await p.mouse.move(f.x+45,f.y+8,{steps:5});await p.mouse.up();
    await expect(g.script).toContainText("wide = 40");
  });
  for(const what of ["plain","face","glass"])await step(what,async()=>{
    await g.work('units("mm")\n'+what+' = box(60, 40, 10)'+(what==="glass"?' | mat("glass")':'')+'\n',what);await g.fit("7");
    if(what==="face"){const {x,y}=await g.middle();await p.mouse.click(x+60,y+40)}
    await g.properties.getByLabel("Color",{exact:true}).evaluate(async input=>{
      const {set}=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");
      for(const value of ["#ff0000","#009088","#336699"]){
        set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));await new Promise(requestAnimationFrame);
      }
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    console.log("colour",what,await g.script.innerText());
    await expect(g.script).toContainText("0.2, 0.4, 0.6");
  });
  await step("keys",async()=>{
    await g.replaceScript(scene());const sheet=await Sheet.open(g,p);await sheet.drag(CHANNEL,60,90);await p.mouse.up();
    await sheet.expectKeys("[(0, 1), (3, 9), (4, 9)]");
  });
});

visit("text",async (p,g,step,browser)=>{
  await g.open();
  const line='plate = box(30, 20, 10) | mat("oak", color=(1, 0, 0))';
  await step("quotes",async()=>{
    await g.replaceScript("plate = box(30, 20, 10)");await expect(g.partNames).toHaveText(["plate"]);
    await keys(p,"Control+End");await p.keyboard.type(' | mat("oak", color=(1, 0, 0))');
    await expect(g.script).toHaveText(line);
  });
  await step("paste-undo",async()=>{
    await keys(p,"Control+a","Control+c","Control+End","Enter","Control+v");
    await expect.soft(g.script.locator(".cm-line")).toHaveText([line,line]);
    await keys(p,"Control+z");await expect.soft(g.script).toHaveText(line);
    await keys(p,"Control+End");await p.keyboard.insertText(" # ação");
  });
  await step("error",async()=>{
    await keys(p,"Enter");await p.keyboard.type("broken = foo(4)");
    await expect.soft(g.scriptError).toContainText("unknown function");await expect.soft(g.partNames).toHaveText(["plate"]);
  });
  await g.replaceScript(line+" # ação");await expect(g.scriptError).toBeHidden();
  await step("copy",async()=>{
    await button(p,"Copy link").click();await expect(p).toHaveURL(/#s=.+&view=/);
    await expect.soft(button(p,"Copied")).toBeVisible({timeout:2500});
    await g.message.click();await keys(p,"Control+v");
    console.log("clipboard",await g.message.inputValue()===p.url());
    expect.soft(await g.message.inputValue()===p.url()).toBeTruthy();await g.message.fill("");
  });
  const c=await browser.newContext({viewport:{width:1280,height:800}});
  try{
    const other=await c.newPage();const guest=new Playground(other);
    await step("open-copy",async()=>{
      await other.goto(p.url());await expect(guest.partNames).toHaveText(["plate"]);
      if(!await guest.script.isVisible())await keys(other,"Control+b");
      await expect(guest.script).toContainText("# ação");
    },other);
  } finally{await c.close()}
});

visit("projects",async (p,g,step)=>{
  await g.open();
  const list=p.getByRole("dialog",{name:"Projects"});
  const open=async()=>{await p.getByRole("button",{name:/^Projects: /}).click();await button(p,"New project").waitFor()};
  await step("first",async()=>{
    await g.replaceScript(BOX);await expect(g.partNames).toHaveText(["plate"]);await open();
    const field=list.getByRole("textbox",{name:"Name"}).first();await field.fill("Plate");await field.press("Enter");
    await expect(list.getByRole("listitem",{name:"Plate"})).toBeVisible();
  });
  await step("second",async()=>{
    await button(p,"New project").click();await g.replaceScript("cup = cyl(4, 8)");await expect(g.partNames).toHaveText(["cup"]);
    await open();await expect(list.getByRole("listitem")).toHaveCount(2);
  });
  await step("reload",async()=>{
    await list.getByRole("listitem",{name:"Plate"}).getByRole("button",{name:"Open"}).click();
    await expect(g.partNames).toHaveText(["plate"]);await p.reload();await expect(g.partNames).toHaveText(["plate"]);
    await open();await expect(list.getByRole("listitem")).toHaveCount(2);
  });
});

visit("files",async(p,g,step)=>{
  await g.open();await g.work(BOX,"plate");const files={};
  for(const [kind,header] of [["glb","glTF"],["flat","PK"],["3mf","PK"],["stl",""],["step","ISO-10303-21"]])await step("download-"+kind,async()=>{
    await button(p,"Download").click();
    const [dl]=await Promise.all([p.waitForEvent("download",{timeout:18000}),p.locator("#formats [data-command=download-"+kind+"]").click()]);
    const body=await readFile(await dl.path());files[kind]=body;
    console.log("file",dl.suggestedFilename(),body.length,body.subarray(0,8).toString("hex"));
    expect.soft(body.length).toBeGreaterThan(100);expect.soft(body.toString("latin1",0,header.length)).toBe(header);
    if(kind==="stl")expect.soft(body.readUInt32LE(80)).toBe(12);
  });
  for(const kind of ["png","jpg","glb","stl"])await step("drop-"+kind,async()=>{
    const body=kind==="jpg"?await p.screenshot({type:"jpeg",clip:{x:100,y:120,width:80,height:50}}):kind==="png"?squares():files[kind];
    const name="item_"+kind+"."+kind;
    await (await holdAt(p,await g.middle(),{name,body}))();
    await expect(g.script).toContainText(name);await g.cameraStops();
  });
  await step("reload",async()=>{
    await p.reload();await expect.soft(g.partNames).toHaveText(["item_glb","item_stl","plate"]);
    console.log("stored",await filesOnDisk(p));
    await expect.soft(g.scriptError).toBeHidden();
  });
  await step("paste-image",async()=>{
    await g.message.click();
    await g.message.evaluate((field,body)=>{
      const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(body),x=>x.charCodeAt(0))],"image.png",{type:"image/png"}));
      field.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
    },squares().toString("base64"));
    await expect(p.getByRole("list",{name:"Pictures for this message"}).getByRole("img")).toHaveCount(1);
  });
});

for(const id of ["bearing-holder","shop-sign"])visit("demo-"+id,async(p,g,step)=>{
  await g.open();
  await step("start",async()=>{
    await button(p,"More demos").click();await p.getByRole("button",{name:DEMOS.find(d=>d.id===id).ask}).click();
    await expect(g.conversation).toContainText("Wrote the script",{timeout:45000});
  });
  await step("finish",async()=>{
    await expect(g.send).toBeVisible({timeout:90000});
    await expect.soft(g.scriptError).toBeHidden();
    console.log("demo",id,await g.partNames.allTextContents());
    await expect.soft(g.conversation.locator('.step[data-state="failed"]')).toHaveCount(0);
    if(id==="bearing-holder")await expect.soft(g.partNames).toHaveText(["balls","bearing","holder","shaft"]);
  });
});

visit("video",async(p,g,step)=>{
  await g.open();
  await step("play",async()=>{
    await g.replaceScript("t = animate(0, 1, seconds=0.5)\nball = sphere(2) | move(t*6, 0, 0)\n");await expect(g.partNames).toHaveText(["ball"]);
    const time=p.getByRole("slider",{name:"Time"});const first=await time.inputValue();
    await expect.poll(()=>time.inputValue()).not.toBe(first);await button(p,"Pause").click();
  });
  const panel=p.getByRole("region",{name:"Video"});const alert=panel.getByRole("alert"),make=button(p,"Make video");
  await step("panel",async()=>{
    await button(p,"Download").click();await p.getByRole("menuitem",{name:"Video"}).click();
    await Promise.race([alert.waitFor(),panel.locator("button.primary:enabled").waitFor()]);
    console.log("video",await panel.innerText());
  });
  await step("save",async()=>{
    if(await alert.isVisible()){
      await expect.soft(make).toBeDisabled();
      await expect.soft(alert).toHaveText("This browser cannot make H.264 video.");
      return;
    }
    const dl=p.waitForEvent("download",{timeout:65000});await make.click();
    const result=await Promise.race([dl,alert.waitFor({timeout:65000}).then(()=>null)]);
    if(!result)throw new Error(await alert.innerText());
    console.log("video file",result.suggestedFilename(),(await readFile(await result.path())).length);
    await result.saveAs(test.info().outputPath("video.mp4"));
    if(process.env.CI){
      const movie=await Footage.open(await result.path());console.log("decoded",movie.facts);
      expect.soft(Number(movie.facts.nb_read_frames)).toBeGreaterThan(10);
    }
  });
});

test.describe("phone",()=>{
  test.use({viewport:{width:390,height:844},hasTouch:true});
  visit("portrait",async(p,g,step)=>{
    await p.goto("/");
    await step("script",async()=>{
      await button(p,"Top view").waitFor();await p.getByRole("tab",{name:"Script",exact:true}).tap();
      await g.replaceScript(BOX);await expect(g.script).toContainText("plate = box");
    });
    await step("part",async()=>{
      await p.getByRole("tab",{name:"Parts",exact:true}).tap();await expect(g.partNames).toHaveText(["plate"]);await g.cameraStops();
      const {x,y}=await g.middle();await p.touchscreen.tap(x,y);await g.properties.waitFor();
      expect.soft(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    });
    await step("playback",async()=>{
      await p.getByRole("tab",{name:"Script",exact:true}).tap();await g.replaceScript(scene());await button(p,"Pause").tap();
      const time=p.getByRole("slider",{name:"Time"});const {x,y,width,height}=await time.boundingBox();
      await p.touchscreen.tap(x+width/2,y+height/2);expect.soft(Number(await time.inputValue())).toBeCloseTo(2,0);
      await button(p,"Play").tap();await expect(button(p,"Pause")).toBeVisible();
    });
  });
});

test("persistent profile",async({playwright,browserName,baseURL},info)=>{
  const profile=await playwright[browserName].launchPersistentContext("",{baseURL,channel:browserName==="chromium"?"chromium":undefined,viewport:{width:1280,height:800}});
  const p=profile.pages()[0],g=new Playground(p);
  p.on("console",m=>{if(m.type()==="error")console.log("CONSOLE profile",clean(m.text()))});
  p.on("pageerror",e=>console.log("ERROR profile",clean(e.message)));
  try{
    await g.open();await g.replaceScript(BOX);await expect(g.partNames).toHaveText(["plate"]);
    await p.screenshot({path:info.outputPath("created.png")});
    await p.reload();await expect.soft(g.partNames).toHaveText(["plate"]);
    await p.screenshot({path:info.outputPath("reopened.png")});
    for(const what of ["Download a picture","Download a picture without background"]){
      await keys(p,"Control+k");await p.keyboard.type(what);
      const [file]=await Promise.all([p.waitForEvent("download",{timeout:45000}),p.getByRole("option",{name:what,exact:true}).click()]);
      const bytes=await readFile(await file.path());
      console.log("VISIT",what,bytes.length,bytes.readUInt32BE(16),bytes.readUInt32BE(20));
      expect.soft(Math.max(bytes.readUInt32BE(16),bytes.readUInt32BE(20))).toBe(3840);
      await file.saveAs(info.outputPath(what+".png"));
    }
  }finally{await profile.close()}
});
