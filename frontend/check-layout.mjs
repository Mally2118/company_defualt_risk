import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";

// Exercise a Pages-style repository subpath without an application server.
const root = fileURLToPath(new URL("./dist", import.meta.url));
const prefix = "/bondrisk-test/";
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const file = resolve(
    root,
    decodeURIComponent(url.pathname.slice(prefix.length)) || "index.html",
  );
  if (!url.pathname.startsWith(prefix) || !file.startsWith(root + sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const bytes = await readFile(file);
    res
      .writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
      })
      .end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const phase=process.env.AUDIT_PHASE || "after";
const out=join(tmpdir(),"bondrisk-layout-audit",phase);await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
const widths=[1920,1440,1280,1024,768,390,360];
const routes=["overview","catalog","issuer/samolet","bonds","issue/RU000A100QA0","models","upload","method"];
const errors=[],results=[];
try {
 const page=await browser.newPage({ignoreHTTPSErrors:true});
 page.on("pageerror",e=>errors.push(e.message));
 if(phase==="before"){
  try {await page.goto("https://bondrisk.2-27-32-143.sslip.io/",{waitUntil:"networkidle",timeout:45000});
  for(const w of [1440,390]){await page.setViewportSize({width:w,height:1000});await page.screenshot({path:join(out,`reference-${w}.png`),fullPage:true});}
  await writeFile(join(out,"reference.txt"),await page.locator("body").innerText());console.log("Reference captured");
  }catch(e){await writeFile(join(out,"reference-error.txt"),String(e));console.log("Reference unavailable:",e.message);}
 }
 await page.goto("http://127.0.0.1:"+server.address().port+prefix);
 await page.getByText("Данные загружены",{exact:true}).waitFor();
 for(const theme of ["light","dark"]){
  await page.evaluate(t=>{document.documentElement.dataset.theme=t;localStorage.setItem("bondrisk-theme",t)},theme);
  for(const width of widths){
   await page.setViewportSize({width,height:1000});
   for(const route of routes){
    await page.goto("http://127.0.0.1:"+server.address().port+prefix+"#/"+route);
    await page.locator("article .panel").first().waitFor();
    await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(70);
    const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,crushedCells:[...document.querySelectorAll("article td,article th")].filter(e=>e.getBoundingClientRect().width<48&&e.textContent.trim().length>12).map(e=>e.textContent.slice(0,50)),offenders:[...document.querySelectorAll("article *, .topbar")].filter(e=>{const r=e.getBoundingClientRect();return r.width && (r.right>innerWidth+2||r.left< -2) && !e.closest(".tablewrap,.formula-math,select,svg")}).slice(0,8).map(e=>({tag:e.tagName,cls:e.className,text:e.textContent.slice(0,65)}))}));
    results.push({theme,width,route,...overflow});
    await page.screenshot({path:join(out,`${theme}-${width}-${route.replaceAll("/","-")}.png`),fullPage:true});
   }
   await page.goto("http://127.0.0.1:"+server.address().port+prefix+"#/issuer/samolet");
   await page.getByRole("button",{name:"Как получен результат?",exact:true}).first().click();
   const modal=page.getByRole("dialog",{name:"Кредитный диагностический скоринг",exact:true});await modal.locator(".explanation-overview").waitFor();await page.waitForTimeout(180);
   const bounds=await modal.boundingBox();results.push({theme,width,route:"modal",bounds});
   await page.screenshot({path:join(out,`${theme}-${width}-modal.png`)});await page.keyboard.press("Escape");
   for(const kind of ["MARS","Altman"]){
    const trigger=kind==="MARS"?page.getByRole("button",{name:"Как получен результат?",exact:true}).last():page.getByRole("button",{name:/^Формула: Оценка Альтмана/}).first();
    if(!await trigger.count())continue;
    await trigger.click();const d=page.getByRole("dialog");await d.locator(".explanation-overview").waitFor();await page.waitForTimeout(180);
    const bounds=await d.boundingBox();results.push({theme,width,route:"modal-"+kind,bounds});
    await page.screenshot({path:join(out,`${theme}-${width}-modal-${kind}.png`)});
    await page.keyboard.press("Escape");
   }
   console.log(phase,theme,width);
  }
 }
 await writeFile(join(out,"results.json"),JSON.stringify({results,errors},null,2));
 const bad=results.filter(r=>(r.crushedCells?.length||0)>0 || r.scroll>r.width+2 || r.bounds&&(r.bounds.x<0||r.bounds.x+r.bounds.width>r.width+2||r.bounds.y<0||r.bounds.y+r.bounds.height>1002));
 console.log(JSON.stringify({out,errors,overflow:bad},null,2));
 if(phase==="after"){assert.deepEqual(errors,[]);assert.equal(bad.length,0);}
}finally{await browser.close();await new Promise(r=>server.close(r));}
