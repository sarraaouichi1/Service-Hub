import net from "node:net";
import tls from "node:tls";
import { randomBytes } from "node:crypto";

/**
 * A small SMTP client: EHLO, STARTTLS when the server offers it, AUTH LOGIN or
 * PLAIN, one message, QUIT. Enough for an Exchange / Microsoft 365 relay or a
 * company smart host, without a mail library in the API's dependencies.
 *
 * It refuses to send credentials over a connection that isn't encrypted: if a
 * server on a plain port doesn't offer STARTTLS, a configured password is not
 * used and the send fails with a message saying so.
 */

export interface SmtpSettings {
  host: string;
  port: number;
  /** TLS from the first byte (port 465) rather than STARTTLS. */
  secure: boolean;
  user?: string;
  pass?: string;
}

export interface MailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

const TIMEOUT_MS = 20_000;

/** "Name <a@b>" or "a@b" → the bare address. */
export function addressOf(mailbox: string): string {
  const match = /<([^>]+)>/.exec(mailbox);
  return (match ? match[1]! : mailbox).trim();
}

/** Header values can't carry line breaks — they would start a new header. */
const headerSafe = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

/** RFC 2047 encoded-word, so non-ASCII subjects and names survive. */
function encodeWord(value: string): string {
  const safe = headerSafe(value);
  return /^[\x20-\x7e]*$/.test(safe) ? safe : `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

function encodeMailbox(mailbox: string): string {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(mailbox);
  if (!match || !match[1]) return headerSafe(addressOf(mailbox));
  return `${encodeWord(match[1])} <${headerSafe(match[2]!)}>`;
}

const base64Lines = (text: string) => Buffer.from(text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");

/** The message as it goes over the wire — also what the .eml download serves. */
export function buildMime(message: MailMessage, date = new Date()): string {
  const boundary = `sh-${randomBytes(12).toString("hex")}`;
  const domain = addressOf(message.from).split("@")[1] ?? "localhost";
  return [
    `From: ${encodeMailbox(message.from)}`,
    `To: ${message.to.map(encodeMailbox).join(", ")}`,
    `Subject: ${encodeWord(message.subject)}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(16).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

interface Reply { code: number; lines: string[] }

/** Reads SMTP replies (including multi-line "250-…" ones) off a socket that may be swapped for TLS. */
class Connection {
  private socket: net.Socket;
  private buffer = "";
  private pending: string[] = [];
  private replies: Reply[] = [];
  private waiting: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  private readonly onData = (chunk: string) => this.receive(chunk);
  private readonly onError = (error: Error) => this.fail(error);
  private readonly onClose = () => this.fail(new Error("The mail server closed the connection"));

  constructor(socket: net.Socket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: net.Socket) {
    socket.setEncoding("utf8");
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error("The mail server did not answer in time")));
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  private detach(socket: net.Socket) {
    socket.off("data", this.onData);
    socket.off("error", this.onError);
    socket.off("close", this.onClose);
    socket.setTimeout(0);
  }

  private receive(chunk: string) {
    this.buffer += chunk;
    let end: number;
    while ((end = this.buffer.indexOf("\r\n")) >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      this.pending.push(line.slice(4));
      // "250-…" continues the reply; "250 …" (or a bare "250") ends it.
      if (/^\d{3}(?: |$)/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), lines: this.pending };
        this.pending = [];
        if (this.waiting) { const w = this.waiting; this.waiting = null; w.resolve(reply); }
        else this.replies.push(reply);
      }
    }
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    if (this.waiting) { const w = this.waiting; this.waiting = null; w.reject(error); }
  }

  read(): Promise<Reply> {
    const ready = this.replies.shift();
    if (ready) return Promise.resolve(ready);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; });
  }

  async expect(codes: number[], line?: string, shown = line): Promise<Reply> {
    if (line !== undefined) this.socket.write(`${line}\r\n`);
    const reply = await this.read();
    if (!codes.includes(reply.code)) {
      throw new Error(`The mail server refused ${shown ? `"${shown}"` : "the connection"}: ${reply.code} ${reply.lines.join(" ")}`.trim());
    }
    return reply;
  }

  /** Swap the plain socket for TLS after STARTTLS, verifying the server's certificate. */
  async upgrade(host: string) {
    this.detach(this.socket);
    const secure = tls.connect({ socket: this.socket, servername: host });
    await new Promise<void>((resolve, reject) => {
      secure.once("secureConnect", resolve);
      secure.once("error", reject);
    });
    this.socket = secure;
    this.attach(secure);
  }

  get encrypted() { return this.socket instanceof tls.TLSSocket; }

  write(data: string) { this.socket.write(data); }

  close() { this.detach(this.socket); this.socket.end(); }
}

function connect(settings: SmtpSettings): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = settings.secure
      ? tls.connect({ host: settings.host, port: settings.port, servername: settings.host })
      : net.connect({ host: settings.host, port: settings.port });
    const timer = setTimeout(() => socket.destroy(new Error(`Could not reach the mail server ${settings.host}:${settings.port}`)), TIMEOUT_MS);
    socket.once(settings.secure ? "secureConnect" : "connect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

/** Sends one message. Resolves once the server has accepted it for delivery. */
export async function sendSmtp(settings: SmtpSettings, message: MailMessage): Promise<void> {
  const conn = new Connection(await connect(settings));
  try {
    await conn.expect([220]);
    const helo = "service-hub.local";
    let ehlo = await conn.expect([250], `EHLO ${helo}`);
    const offers = (word: string) => ehlo.lines.some((l) => l.toUpperCase().startsWith(word));

    if (!conn.encrypted && offers("STARTTLS")) {
      await conn.expect([220], "STARTTLS");
      await conn.upgrade(settings.host);
      ehlo = await conn.expect([250], `EHLO ${helo}`);
    }

    if (settings.user) {
      if (!conn.encrypted) {
        throw new Error("The mail server offers no encryption, so the SMTP password was not sent. Use port 587 with STARTTLS or 465 with SMTP_SECURE=true");
      }
      const auth = ehlo.lines.find((l) => l.toUpperCase().startsWith("AUTH"))?.toUpperCase() ?? "";
      const pass = settings.pass ?? "";
      if (/\bPLAIN\b/.test(auth)) {
        await conn.expect([235], `AUTH PLAIN ${Buffer.from(`\0${settings.user}\0${pass}`).toString("base64")}`, "AUTH PLAIN");
      } else {
        await conn.expect([334], "AUTH LOGIN");
        await conn.expect([334], Buffer.from(settings.user).toString("base64"), "the SMTP user name");
        await conn.expect([235], Buffer.from(pass).toString("base64"), "the SMTP password");
      }
    }

    await conn.expect([250], `MAIL FROM:<${addressOf(message.from)}>`);
    for (const to of message.to) await conn.expect([250, 251], `RCPT TO:<${addressOf(to)}>`);
    await conn.expect([354], "DATA");
    // A line that starts with "." is doubled, or the server would read it as the end.
    const body = buildMime(message).replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    conn.write(`${body}\r\n.\r\n`);
    await conn.expect([250]);
    await conn.expect([221], "QUIT").catch(() => undefined);
  } finally {
    conn.close();
  }
}
