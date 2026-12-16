import { createTransport } from 'nodemailer';

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export type SendEmail = (email: Email) => Promise<void>;

export function createMailer(smtpUrl: string, from: string): SendEmail {
  const transport = createTransport(smtpUrl);
  return async (email) => {
    await transport.sendMail({ from, ...email });
  };
}
