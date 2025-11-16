const nodemailer = require('nodemailer');
const pino = require('pino');

const logger = pino();

let transporter;

function getTransporter() {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'localhost',
    port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 1025,
    secure: process.env.SMTP_SECURE === 'true' || false,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

async function sendEmail({ to, subject, text, html }) {
  const t = getTransporter();
  const msg = {
    from: process.env.SMTP_FROM || 'no-reply@example.com',
    to,
    subject,
    text,
    html,
  };
  logger.info({ to, subject }, 'sending email');
  const info = await t.sendMail(msg);
  logger.info({ id: info.messageId }, 'email sent');
  return info;
}

module.exports = { sendEmail };
