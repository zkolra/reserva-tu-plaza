const { chromium, devices } = require("playwright");
const { jwt } = require("./proxy.js");
const BASE = "http://localhost:3100";
const users = {
  staff: { id: "11111111-1111-1111-1111-111111111111", email: "zkolra@gmail.com" },
  gabriel: { id: "66666666-6666-6666-6666-666666666666", email: "gabriel@freedom.es" },
  lucia: { id: "55555555-5555-5555-5555-555555555555", email: "lucia.martin@gmail.com" },
};
async function ctx(browser, who, opts) {
  const c = await browser.newContext({ ...opts, locale: "es-ES", timezoneId: "Europe/Madrid" });
  if (who) {
    const u = users[who];
    const session = { access_token: jwt(u.id, u.email), token_type: "bearer", expires_in: 3600 * 24 * 365, expires_at: 4102444800, refresh_token: "x", user: { id: u.id, email: u.email, aud: "authenticated", role: "authenticated", user_metadata: { has_password: true } } };
    await c.addInitScript((s) => { try { localStorage.setItem("sb-localhost-auth-token", s); } catch {} }, JSON.stringify(session));
  }
  return c;
}
const shots = JSON.parse(process.argv[2]);
(async () => {
  const browser = await chromium.launch();
  for (const s of shots) {
    const opts = s.mobile ? { ...devices["iPhone 13"] } : { viewport: { width: s.w || 1440, height: s.h || 900 }, deviceScaleFactor: s.dpr || 2 };
    const c = await ctx(browser, s.who, opts);
    const p = await c.newPage();
    await p.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ status: 200, contentType: "text/css", body: require("fs").readFileSync(__dirname + "/fonts.css", "utf8") }));
    await p.route("https://fonts.gstatic.com/**", (r) => r.abort());
    p.on("pageerror", (e) => console.log("pageerror", s.name, e.message));
    await p.goto(BASE + s.url, { waitUntil: "networkidle" });
    for (const a of s.actions || []) {
      if (a.click) await p.getByText(a.click, { exact: !!a.exact }).first().click();
      if (a.role) await p.getByRole(a.role, { name: a.name, exact: !!a.exact }).first().click();
      if (a.wait) await p.waitForTimeout(a.wait);
      if (a.scroll) await p.mouse.wheel(0, a.scroll);
      if (a.eval) await p.evaluate(a.eval);
      if (a.loc) await p.locator(a.loc).first().click();
      if (a.fill) await p.locator(a.fill).fill(a.value);
    }
    await p.waitForTimeout(s.delay || 1200);
    if (s.el) await p.locator(s.el).first().screenshot({ path: `${s.name}.png` });
    else await p.screenshot({ path: `${s.name}.png`, fullPage: !!s.full });
    console.log("ok", s.name);
    await c.close();
  }
  await browser.close();
})();
