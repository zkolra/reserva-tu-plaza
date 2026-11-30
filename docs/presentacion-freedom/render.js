const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto("file://./presentacion.html", { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: "./Reserva_tu_plaza_Freedom.pdf", format: "A4", printBackground: true, preferCSSPageSize: true });
  // previews
  await p.setViewportSize({ width: 794, height: 1123 });
  const n = await p.evaluate(() => document.querySelectorAll(".page").length);
  for (let i = 0; i < n; i++) {
    const el = (await p.$$(".page"))[i];
    await el.screenshot({ path: `./prev_${String(i + 1).padStart(2, "0")}.png` });
  }
  await b.close();
})();
