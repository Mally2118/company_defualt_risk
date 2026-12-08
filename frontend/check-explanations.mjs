import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import {mkdir} from "node:fs/promises";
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
const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
const out=join(tmpdir(),"bondrisk-explanations");await mkdir(out,{recursive:true});
const base="http://127.0.0.1:"+server.address().port+prefix;
const errors=[];
try{
 const page=await browser.newPage();page.on("pageerror",e=>errors.push(e.message));
 const stories=new Set();
 for(const theme of ["light","dark"]){for(const width of [1440,390,360]){
  await page.setViewportSize({width,height:1000});await page.goto(base);await page.getByText("Данные загружены",{exact:true}).waitFor({state:"attached"});
  await page.evaluate(t=>{document.documentElement.dataset.theme=t;localStorage.setItem("bondrisk-theme",t)},theme);
  for(const id of ["samolet","eurotrans","lsr","baltic","jetlend","etalon"]){
   await page.goto(base+"#/issuer/"+id);
   const trigger=page.locator(".credit-diagnosis").getByRole("button",{name:"Как получен результат?",exact:true}).first();
   await trigger.focus();await page.keyboard.press("Enter");
   const dialog=page.getByRole("dialog",{name:"Кредитный диагностический скоринг",exact:true});
   await dialog.locator(".explanation-overview").waitFor();
   const math=dialog.locator(".explanation-math");assert.equal(await math.getAttribute("open"),null);
   stories.add(await dialog.locator(".explanation-result").innerText());
   assert.match(await dialog.innerText(),/Это не процент вероятности дефолта/);
   const meter=dialog.getByRole("meter");
   if(await meter.count()){const value=Number(await meter.getAttribute("aria-valuenow"));assert.ok(value>=0&&value<=100);assert.ok((await dialog.locator(".explanation-value").innerText()).includes(value+" из 100"));}
   else assert.match(await dialog.locator(".explanation-value").innerText(),/не рассчитана/);
   if(id==="eurotrans"){assert.equal(await meter.count(),0);await dialog.getByText("Документированное событие",{exact:true}).waitFor();}
   const bounds=await dialog.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=1001);
   await page.waitForTimeout(180);await page.screenshot({path:join(out,`${theme}-${width}-${id}.png`)});
   await math.locator("summary").first().click();await math.locator(".katex").first().waitFor();assert.equal(await math.locator(".katex-error").count(),0);
   assert.match(await math.innerText(),/Корректировки/);
   await page.keyboard.press("Escape");await trigger.waitFor();assert.equal(await trigger.evaluate(e=>document.activeElement===e),true);
  }
  await page.goto(base+"#/catalog");await page.getByRole("button",{name:"Недостаточно данных",exact:true}).click();
  await page.locator(".issuer-catalog").getByRole("button",{name:"Как получен результат?",exact:true}).first().click();
  assert.equal(await page.getByRole("dialog").getByRole("meter").count(),0);await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Относительно стабильные",exact:true}).click();
  await page.locator(".issuer-catalog").getByRole("button",{name:"Как получен результат?",exact:true}).first().click();
  const moderate=page.getByRole("dialog");const moderateValue=Number(await moderate.getByRole("meter").getAttribute("aria-valuenow"));
  assert.ok(moderateValue>=20&&moderateValue<40);assert.match(await moderate.locator(".explanation-result").innerText(),/Умеренный риск/);await page.keyboard.press("Escape");
  await page.goto(base+"#/overview");await page.getByRole("button",{name:"Как получен результат?",exact:true}).first().click();
  const mars=page.getByRole("dialog");await mars.locator(".explanation-overview").waitFor();assert.match(await mars.innerText(),/первого входа в биржевой режим/);assert.equal(await mars.locator(".explanation-math").getAttribute("open"),null);
  await mars.locator(".explanation-math>summary").click();await mars.locator(".katex").first().waitFor();assert.equal(await mars.locator(".katex-error").count(),0);await page.keyboard.press("Escape");
  await page.goto(base+"#/issuer/samolet");await page.getByRole("button",{name:/^Формула: Оценка Альтмана/}).first().click();
  const alt=page.getByRole("dialog");await alt.locator(".explanation-overview").waitFor();assert.match(await alt.innerText(),/не процент вероятности дефолта/);await alt.locator(".explanation-math>summary").click();await alt.locator(".katex").first().waitFor();assert.equal(await alt.locator(".katex-error").count(),0);await page.keyboard.press("Escape");
  console.log("Explanations",theme,width);
 }}
 assert.ok(stories.size>=6);assert.deepEqual(errors,[]);console.log("Individual explanations, missing data, documented event, math, keyboard and themes passed:",out);
}finally{await browser.close();await new Promise(r=>server.close(r));}
