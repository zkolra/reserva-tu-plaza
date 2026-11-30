const http = require("http");
const crypto = require("crypto");
const SECRET = "shots-secret-shots-secret-shots-secret-123456";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(sub, email) {
  const h = b64({ alg: "HS256", typ: "JWT" });
  const p = b64({ sub, email, role: "authenticated", aud: "authenticated", exp: 4102444800, user_metadata: { has_password: true } });
  const s = crypto.createHmac("sha256", SECRET).update(h + "." + p).digest("base64url");
  return `${h}.${p}.${s}`;
}
module.exports = { jwt };
if (require.main === module) {
  http
    .createServer((req, res) => {
      const cors = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
        "access-control-expose-headers": "*",
      };
      if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
      if (req.url.startsWith("/rest/v1/")) {
        const headers = { ...req.headers, host: "localhost:3001" };
        const auth = headers.authorization || "";
        if (!auth.includes(".")) delete headers.authorization; // clave anónima
        const p = http.request({ host: "localhost", port: 3001, path: req.url.slice(8), method: req.method, headers }, (r) => {
          res.writeHead(r.statusCode, { ...r.headers, ...cors });
          r.pipe(res);
        });
        req.pipe(p);
        return;
      }
      if (req.url.startsWith("/auth/v1/user")) {
        const tok = (req.headers.authorization || "").split(" ")[1] || "";
        try {
          const p = JSON.parse(Buffer.from(tok.split(".")[1], "base64url"));
          return res.writeHead(200, { "content-type": "application/json", ...cors }).end(JSON.stringify({ id: p.sub, email: p.email, user_metadata: p.user_metadata, aud: "authenticated", role: "authenticated" }));
        } catch {
          return res.writeHead(401, cors).end("{}");
        }
      }
      res.writeHead(404, { "content-type": "application/json", ...cors }).end("{}");
    })
    .listen(54321);
}
