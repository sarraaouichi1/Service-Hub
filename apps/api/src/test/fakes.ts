import net from "node:net";
import http from "node:http";

/**
 * Stand-ins for a mail server and a Teams webhook, so the integration tests
 * drive the real SMTP client and the real webhook post end to end.
 */

export interface ReceivedMail { from: string; to: string[]; data: string; authUser: string | null }

/** A minimal SMTP server: EHLO, optional AUTH, MAIL/RCPT/DATA. No TLS. */
/** `delayMs` holds the greeting back, like a slow relay, to expose ordering bugs. */
export async function startFakeSmtp(options: { auth?: boolean; delayMs?: number } = {}) {
  const messages: ReceivedMail[] = [];
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    let mail: ReceivedMail = { from: "", to: [], data: "", authUser: null };
    let inData = false;
    let authStep: "user" | "pass" | null = null;
    setTimeout(() => socket.write("220 fake.smtp ready\r\n"), options.delayMs ?? 0);
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (inData) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end < 0) return;
        mail.data = buffer.slice(0, end).replace(/^\.\./gm, ".");
        buffer = buffer.slice(end + 5);
        inData = false;
        messages.push(mail);
        mail = { from: "", to: [], data: "", authUser: mail.authUser };
        socket.write("250 queued\r\n");
      }
      let i: number;
      while (!inData && (i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (authStep === "user") { mail.authUser = Buffer.from(line, "base64").toString(); authStep = "pass"; socket.write("334 UGFzc3dvcmQ6\r\n"); continue; }
        if (authStep === "pass") { authStep = null; socket.write("235 ok\r\n"); continue; }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO") socket.write(`250-fake.smtp\r\n${options.auth ? "250-AUTH LOGIN\r\n" : ""}250 8BITMIME\r\n`);
        else if (line.toUpperCase().startsWith("AUTH LOGIN")) { authStep = "user"; socket.write("334 VXNlcm5hbWU6\r\n"); }
        else if (verb === "MAIL") { mail.from = /<([^>]*)>/.exec(line)?.[1] ?? ""; socket.write("250 ok\r\n"); }
        else if (verb === "RCPT") { mail.to.push(/<([^>]*)>/.exec(line)?.[1] ?? ""); socket.write("250 ok\r\n"); }
        else if (verb === "DATA") {
          inData = true; socket.write("354 go ahead\r\n");
          // The message may already be in the buffer.
          if (buffer) socket.emit("data", "");
        }
        else if (verb === "QUIT") { socket.end("221 bye\r\n"); }
        else socket.write("502 not implemented\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    messages,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Decodes the parts of a MIME message the client wrote (base64 text and HTML). */
export function decodeMime(data: string) {
  const header = (name: string) => new RegExp(`^${name}: (.*)$`, "mi").exec(data)?.[1] ?? "";
  const parts = [...data.matchAll(/Content-Type: (text\/\w+); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g)];
  const body = (type: string) => {
    const part = parts.find((p) => p[1] === type);
    return part ? Buffer.from(part[2]!.replace(/\r\n/g, ""), "base64").toString("utf8") : "";
  };
  const subject = header("Subject");
  const decodedSubject = subject.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b64: string) => Buffer.from(b64, "base64").toString("utf8"));
  return { subject: decodedSubject, to: header("To"), from: header("From"), text: body("text/plain"), html: body("text/html") };
}

/** Accepts POSTs like a Teams Workflows webhook (202), or fails on demand. */
export async function startFakeTeams() {
  const posts: unknown[] = [];
  const state = { status: 202 };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { posts.push(JSON.parse(body)); } catch { posts.push(body); }
      res.writeHead(state.status).end(state.status >= 400 ? "Webhook disabled" : "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/workflows/test`,
    posts,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
