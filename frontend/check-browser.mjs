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
  await page.getByRole("heading", { name: "Анализ кредитного риска" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await page.getByRole("button", {name:"Переключить тему"}).click();
  await page.reload();
  await page.getByText("Данные загружены", {exact:true}).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.getByRole("button", {name:"Переключить тему"}).click();
  assert.ok(await page.locator(".chart svg path").count());
  for(const name of ["Финансовые показатели и формулы","Структура выборки","Распределение риска","Проверка прогноза"])
    await page.getByRole("heading",{name,exact:true}).waitFor();
  await page.getByRole("button",{name:"Формула: Капитал / активы",exact:true}).click();
  await page.getByRole("dialog",{name:"Капитал / активы",exact:true}).locator(".katex").nth(1).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("combobox",{name:"Показатель графика",exact:true}).selectOption("yield");
  await page.getByRole("heading",{name:"Котировки и кредитный риск",exact:true}).waitFor();
  await page.getByRole("combobox",{name:"Показатель графика",exact:true}).selectOption("price");

  assert.equal(await page.locator("nav a").count(),5);
  assert.equal(await page.getByRole("link",{name:"Калькулятор",exact:true}).count(),0);
  const search=page.getByRole("textbox",{name:"Поиск компании или облигации"});
  await search.fill("Самолет");
  await page.locator(".search-results a").filter({hasText:"ИНН"}).first().click();
  await page.getByRole("heading",{name:"Итог кредитного анализа"}).waitFor();
  await page.goto(base);
  await page.getByRole("textbox",{name:"Поиск компании или облигации"}).fill("RU000A100QA0");
  await page.locator(".search-results a[href*='/issue/']").first().click();
  await page.getByRole("heading",{name:"Кредитное состояние",exact:true}).waitFor();
  const routes = [
    "catalog",
    "issuer/samolet",
    "issuer/eurotrans",
    "issuer/lsr",
    "issuer/baltic",
    "issuer/jetlend",
    "issuer/etalon",
    "issue/RU000A100QA0",
    "models",
    "method",
    "events",
    "bonds",
    "upload",
  ];
  for (const route of routes) {
    await page.goto(base + "#/" + route);
    await page.locator("article .panel").first().waitFor();
    assert.ok(await page.locator("article h2").count(), route);
  }

  await page.goto(base + "#/catalog");
  await page.locator("th").filter({ hasText: "MARS: первый вход" }).waitFor({ state: "attached" });
  const counts=await page.locator(".dataset-grid").first().locator("strong").allTextContents();
  const nums=counts.map(x=>Number(x.replace(/\D/g,"")));
  assert.equal(nums[0],nums.slice(1).reduce((a,b)=>a+b,0));
  await page.getByRole("button",{name:"Всего компаний",exact:true}).click();
  await page.getByRole("combobox", { name: "Сортировка" }).selectOption("risk");
  assert.equal(await page.getByRole("heading",{name:"Сравнение компаний",exact:true}).count(),0);
  const checks=page.locator("input[type=checkbox]");
  await checks.nth(0).check();await checks.nth(1).check();
  await page.getByRole("heading",{name:"Сравнение компаний",exact:true}).waitFor();
  await checks.nth(0).uncheck();await checks.nth(1).uncheck();
  await page.getByRole("button",{name:"Компании под риском",exact:true}).click();
  assert.equal(await page.getByRole("combobox",{name:"Фильтр данных"}).inputValue(),"risk");
  await page.getByRole("button",{name:"Всего компаний",exact:true}).click();
  await page.getByPlaceholder("Название или ИНН").fill("Самолёт");
  const catalogDiagnosis = await page.locator(".credit-badge").first().innerText();
  await page.locator("th").filter({hasText:"Ключевые признаки"}).waitFor();
  const signals=await page.locator(".issuer-catalog .key-signals").first().innerText();
  assert.ok(signals.length>15);
  await page.locator(".issuer-catalog").getByRole("button",{name:"Как получен результат?",exact:true}).first().click();
  const catalogExplain=page.getByRole("dialog",{name:"Кредитный диагностический скоринг",exact:true});
  assert.match(await catalogExplain.innerText(), /Самолёт/);await page.keyboard.press("Escape");

  assert.match(catalogDiagnosis, /риск/);
  assert.equal(await page.locator(".panel").filter({has:page.getByRole("heading",{name:"Компании",exact:true})}).locator("th").count(),7);
  await page.goto(base + "#/issuer/samolet");
  const diagnosis = page.locator(".credit-diagnosis");
  await diagnosis.getByRole("heading", { name: "Итог кредитного анализа" }).waitFor();
  await page.getByRole("heading",{name:"Динамика кредитного риска"}).waitFor();
  await page.getByRole("button",{name:"6М",exact:true}).click();
  await page.getByRole("button",{name:"Вся история",exact:true}).first().click();
  assert.equal(await diagnosis.locator(".credit-badge").innerText(), catalogDiagnosis);
  await diagnosis.getByRole("button", {name:"Как получен результат?",exact:true}).first().click();
  const explanation=page.getByRole("dialog", {name:"Кредитный диагностический скоринг",exact:true});
  assert.equal(await explanation.locator(".explanation-math").getAttribute("open"),null);
  await explanation.getByText("Подробный математический расчёт",{exact:true}).click();
  await explanation.locator(".katex").first().waitFor();
  assert.match(await explanation.innerText(), /Корректировки/);
  await page.keyboard.press("Escape");
  await diagnosis.getByRole("button", { name: "Формула: Диагностический риск-скоринг" }).click();
  await page.getByRole("dialog", { name: "Диагностический риск-скоринг" }).locator(".katex").nth(1).waitFor();
  await page.keyboard.press("Escape");
  await diagnosis.locator("summary").first().click();
  assert.ok(await diagnosis.getByText("Источник", { exact: true }).count());
  await page.goto(base + "#/issue/RU000A100QA0");
  await diagnosis.locator(".credit-badge").waitFor();
  assert.equal(await diagnosis.locator(".credit-badge").innerText(), catalogDiagnosis);
  await page.goto(base + "#/models");
  const studyPanel=page.locator(".panel").filter({has:page.getByRole("heading",{name:"Юридическая PD и независимая проверка",exact:true})});
  await studyPanel.getByRole("heading").first().waitFor();
  assert.match(await studyPanel.innerText(),/отрицательных окон/);
  await studyPanel.getByText("Сравнение MARS и Альтмана по Default_6M",{exact:true}).click();
  assert.match(await studyPanel.innerText(),/Z-score/);
  await studyPanel.getByText("Исследование Recall и порогов режима «Д»",{exact:true}).click();
  assert.match(await studyPanel.innerText(),/Производственный порог сохранён/);
  await page.getByText("Подробные эксперименты, параметры и графики",{exact:true}).click();
  await page.getByRole("heading", { name: "Рыночные сигналы перед подтверждённым дефолтом" }).waitFor();
  const casePanel = page.locator(".panel").filter({ has: page.getByRole("heading", { name: /Ретроспектива.*ЕвроТранс/i }) });
  await casePanel.locator("select").selectOption("confirmed");
  await casePanel.getByText(/Модель юридической PD не обучена/).waitFor();
  await casePanel.locator("summary").first().click();
  await casePanel.locator("th").filter({ hasText: "MARS-C" }).waitFor({ state: "attached" });
  await casePanel.getByRole("cell", { name: "Наступил", exact: true }).first().waitFor();

  await page.goto(base + "#/issuer/etalon");
  await page.getByText("Финансы, выпуски, рейтинги и кредитные события",{exact:true}).click();
  const period = page.getByLabel("Отчёт для коэффициентов и Альтмана");
  const quarterOption = period
    .locator("option")
    .filter({ hasText: /30\.09\.2026.*расчёт отдельного квартала/s });
  await period.selectOption(await quarterOption.getAttribute("value"));
  await page.getByText("Показатели и коэффициенты выбранного отчёта").waitFor();
  await page
    .getByRole("button", {
      name: "Формула: Чистая прибыль · отдельный квартал",
      exact: true,
    })
    .click();
  const quarter = page.getByRole("dialog", {
    name: "Чистая прибыль · отдельный квартал",
    exact: true,
  });
  await quarter.locator(".katex").nth(1).waitFor();
  assert.match(
    (await quarter.locator("p strong").innerText()).replace(/\s/g, ""),
    /2194,847/,
  );
  await page.keyboard.press("Escape");

  await page.goto(base + "#/issue/RU000A100QA0");
  if (process.env.TEST_LIVE_ISS) {
    await page.getByRole("button", { name: "Обновить из MOEX ISS" }).click();
    await page
      .getByText("Ответ ISS получен", { exact: false })
      .waitFor({ timeout: 45000 });
  } else {
    const refresh = page.getByRole("button", { name: "Обновить из MOEX ISS" });
    const issPattern = "https://iss.moex.com/**";
    await page.route(issPattern, (route) => route.abort());
    await refresh.click();
    await page.getByText(/ISS недоступна · показан сохранённый снимок/).waitFor();
    await page.unroute(issPattern);
    let calls = 0;
    await page.route(issPattern, async (route) => {
      calls++;
      const url = new URL(route.request().url()),
        ymd = new Date().toISOString().slice(0, 10);
      let body;
      if (url.pathname.includes("/history/")) {
        const start = Number(url.searchParams.get("start"));
        body = {
          history: {
            columns: [
              "TRADEDATE",
              "NUMTRADES",
              "CLOSE",
              "COUPONPERCENT",
              "FACEVALUE",
              "TRADINGSESSION",
            ],
            data: [[ymd, 12, start ? 81 : 80, 16, 1000, start ? 3 : 2]],
          },
          "history.cursor": {
            columns: ["INDEX", "TOTAL", "PAGESIZE"],
            data: [[start, 2, 1]],
          },
        };
      } else {
        body = {
          description: {
            columns: ["name", "value"],
            data: [["ISIN", "RU000A100QA0"]],
          },
          boards: {
            columns: [
              "boardid",
              "title",
              "engine",
              "market",
              "history_till",
              "is_traded",
            ],
            data: [["TQCB", "Тестовый режим", "stock", "bonds", ymd, 1]],
          },
        };
      }
      await route.fulfill({
        json: body,
        headers: { "access-control-allow-origin": "*" },
      });
    });
    await refresh.click();
    await page.getByText("Ответ ISS получен", { exact: false }).waitFor();
    assert.equal(calls, 3);
    await refresh.click();
    await page.getByText("Ответ ISS получен", { exact: false }).waitFor();
    assert.equal(calls, 3);
    await page
      .getByRole("button", {
        name: "Формула: Текущая купонная доходность",
        exact: true,
      })
      .click();
    const cy = page.getByRole("dialog", {
      name: "Текущая купонная доходность",
      exact: true,
    });
    await cy.locator(".katex").nth(1).waitFor();
    assert.match(await cy.locator("p strong").innerText(), /19,75%/);
    await page.keyboard.press("Escape");
    await page.unroute(issPattern);
  }
  await page.goto(base + "#/issuer/samolet");
  await page
    .getByRole("button", { name: "Как получен результат?", exact: true })
    .last()
    .click();
  const detail = page.getByRole("dialog", {
    name: "Вероятность перехода в биржевой режим «Д» за 6 месяцев",
    exact: true,
  });
  await detail.getByText("Подробный математический расчёт",{exact:true}).click();
  await detail.locator(".katex").nth(1).waitFor();
  await detail.getByText("Границы отсечения", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.goto(base + "#/upload");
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
  await page.getByRole("link",{name:"На главную",exact:true}).click();
  await page.getByRole("heading",{name:"Анализ кредитного риска"}).waitFor();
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
    "Проверены маршруты, PDF, CSV, XLSX, коэффициенты, формулы, поиск, историю диагностики и мобильная навигация.",
  );
} finally {
  try {
    await browser.close();
  } finally {
    server.close();
  }
}
