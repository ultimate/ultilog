import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";

const mailbox = ".data/playwright-mail";

// Loopback SMTP fixture for Nodemailer's plain test transport.
function serveConnection(socket) {
  socket.setEncoding("utf8");
  socket.on("error", () => socket.destroy());
  socket.write("220 localhost test SMTP\r\n");
  let pending = "";
  let recipient = "";
  let message;
  socket.on("data", chunk => {
    pending += chunk;
    let end;
    while ((end = pending.indexOf("\r\n")) >= 0) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 2);
      if (message !== undefined) {
        if (line !== ".") {
          message.push(line.startsWith("..") ? line.slice(1) : line);
          continue;
        }
        const contents = message.join("\n");
        message = undefined;
        void writeFile(`${mailbox}/${recipient}.eml`, contents, { mode: 0o600 })
          .then(() => socket.write("250 stored\r\n"), () => socket.write("451 storage error\r\n"));
      } else if (/^(EHLO|HELO|MAIL FROM:)/i.test(line)) {
        socket.write("250 localhost\r\n");
      } else if (/^RCPT TO:/i.test(line)) {
        recipient = /^RCPT TO:<([a-z0-9@._+-]+)>$/i.exec(line)?.[1] ?? "";
        socket.write(recipient.endsWith("@example.test") ? "250 OK\r\n" : "550 test recipients only\r\n");
      } else if (line === "DATA" && recipient.endsWith("@example.test")) {
        message = [];
        socket.write("354 send data\r\n");
      } else if (line === "QUIT") {
        socket.end("221 bye\r\n");
      } else {
        socket.write("500 unsupported command\r\n");
      }
    }
  });
}

export default async function setupMailbox() {
  await mkdir(mailbox, { recursive: true });
  const server = createServer(serveConnection);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(2525, "127.0.0.1", resolve);
  });
  return () => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}
