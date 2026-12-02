import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";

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
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
  channel: process.env.BROWSER_PATH ? undefined : "msedge",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const base =
    process.env.TEST_URL ||
    "http://127.0.0.1:" + server.address().port + prefix;
  await page.goto(base);
  await page.getByText("Данные загружены", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Структура выборки" }).waitFor();
  assert.ok(await page.locator(".chart svg path").count());
  const routes = [
    "catalog",
    "issuer/samolet",
    "issuer/eurotrans",
    "issue/RU000A100QA0",
    "models",
    "method",
    "events",
    "bonds",
    "calculator",
    "upload",
  ];
  for (const route of routes) {
    await page.goto(base + "#/" + route);
    await page.locator("article .panel").first().waitFor();
    assert.ok(await page.locator("article h2").count(), route);
  }
  const doc = await browser.newPage();
  await doc.setContent(
    "<html><body><p>assets: 200</p><p>equity: 50</p></body></html>",
  );
  const pdf = await doc.pdf();
  await doc.close();
  const picker = page.locator("input[type=file]");
  await picker.setInputFiles({
    name: "test.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await page.getByText(/Распознано полей: 2/).waitFor();
  assert.equal(
    await page.getByLabel("Активы", { exact: true }).inputValue(),
    "200",
  );
  await picker.setInputFiles({
    name: "test.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Показатель;Значение\r\nВыручка;123,5\r\n", "utf8"),
  });
  await page.getByText(/Распознано полей: 1\./).waitFor();
  assert.equal(
    await page.getByLabel("Выручка", { exact: true }).inputValue(),
    "123.5",
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Показатель", "Значение"],
      ["Активы", 100],
      ["Оборотные активы", 50],
      ["Краткосрочные обязательства", 25],
      ["Нераспределённая прибыль", 12],
      ["EBIT", 10],
      ["Собственный капитал", 40],
      ["Обязательства", 60],
    ]),
    "Отчёт",
  );
  await page.locator("input[type=file]").setInputFiles({
    name: "test.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(wb, { type: "buffer", bookType: "xlsx" }),
  });
  await page.getByText(/Распознано полей: 7/).waitFor();
  await page.getByLabel("Конец отчётного периода").fill("2024-12-31");
  await page.getByLabel("Дата публикации").fill("2025-04-10");
  await page.getByRole("button", { name: "Подтвердить и рассчитать" }).click();
  await page.getByRole("heading", { name: "Результат анализа" }).waitFor();
  assert.ok((await page.locator("article").innerText()).includes("3,403"));
  await page
    .getByRole("button", { name: "Формула: Текущая ликвидность", exact: true })
    .click();
  const formula = page.getByRole("dialog", {
    name: "Текущая ликвидность",
    exact: true,
  });
  await formula.waitFor();
  await formula.locator(".katex").nth(1).waitFor();
  assert.equal(await formula.locator(".katex").count(), 2);
  assert.match(await formula.innerText(), /50/);
  assert.match(await formula.innerText(), /25/);
  assert.equal(await formula.locator("p strong").innerText(), "2");
  await page.keyboard.press("Escape");
  assert.ok(!(await formula.isVisible()));
  await page.goto(base + "#/calculator");
  await page.getByLabel("Добавить облигацию").selectOption({ index: 1 });
  await page.getByLabel("Сценарная PD при отсутствии прогноза, %").fill("5");
  assert.ok(
    (await page.locator("article").innerText())
      .replace(/\s/g, "")
      .includes("30000"),
  );
  await page
    .getByRole("button", {
      name: "Формула: Ожидаемый убыток портфеля",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog", { name: "Ожидаемый убыток портфеля", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Закрыть формулу", exact: true })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "#/overview");
  await page.getByRole("button", { name: "Открыть навигацию" }).click();
  await page.locator("nav").getByText("Эмитенты").click();
  await page.getByPlaceholder("Название или ИНН").fill("9731004688");
  assert.equal(await page.locator("tbody tr").count(), 1);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Проверены маршруты, PDF, CSV, XLSX, коэффициенты, формулы, калькулятор и мобильная навигация.",
  );
} finally {
  try {
    await browser.close();
  } finally {
    server.close();
  }
}
